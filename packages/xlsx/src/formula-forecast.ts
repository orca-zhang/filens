import { excelDateParts, excelSerialFromTimestamp, isExcelDateSerial } from './excel-calendar';
import { FormulaCalculationLimit, FormulaError, generatedArrayPositions, MAX_DENSE_ARRAY_SCAN, type FormulaArray } from './formula-array';

export const maxForecastPeriod = 8_760;

export interface Observation {
  time: number;
  value: number;
}

export function forecastObservations(values: FormulaArray, timeline: FormulaArray): Observation[] {
  if (values.rows !== timeline.rows || values.columns !== timeline.columns) throw new FormulaError('#N/A');
  const observations: Observation[] = [];
  for (const index of generatedArrayPositions(values.rows * values.columns)) {
    const time = timeline.read(index), value = values.read(index);
    if (typeof time !== 'number' || (typeof value !== 'number' && value !== null)) throw new FormulaError('#VALUE!');
    if (!Number.isFinite(time) || (value !== null && !Number.isFinite(value))) throw new FormulaError('#NUM!');
    if (value !== null) observations.push({ time, value });
  }
  return observations.sort((left, right) => left.time - right.time);
}

function combine(points: Observation[], first: number, end: number, mode: number): number {
  const count = end - first;
  if (count === 1) return points[first].value;
  if (mode === 2 || mode === 3) return count;
  if (mode === 5) {
    const sorted = points.slice(first, end).map(point => point.value).sort((a, b) => a - b);
    return sorted[(count - 1) >> 1] / 2 + sorted[count >> 1] / 2;
  }
  let result = points[first].value;
  if (mode === 1) result /= count;
  for (let index = first + 1; index < end; index++) {
    const value = points[index].value;
    if (mode === 4) result = Math.max(result, value);
    else if (mode === 6) result = Math.min(result, value);
    else result += mode === 1 ? value / count : value;
  }
  return result;
}

function regularGrid(times: number[]) {
  let step = Infinity;
  for (let index = 1; index < times.length; index++) step = Math.min(step, times[index] - times[index - 1]);
  if (!(step > 0) || !Number.isFinite(step)) return;
  const origin = times[0];
  const positions = times.map(time => Math.round((time - origin) / step));
  const last = positions[positions.length - 1];
  if (!Number.isSafeInteger(last) || last < 1) return;
  // Derive the cadence over the full span so a rounded subday interval cannot drift.
  step = (times[times.length - 1] - origin) / last;
  for (let index = 1; index < times.length; index++) {
    const time = times[index], position = positions[index];
    const tolerance = Math.min(step / 4, 8 * Number.EPSILON * Math.max(Math.abs(time), Math.abs(origin), step * position));
    if (!Number.isSafeInteger(position) || position <= positions[index - 1]
      || Math.abs(time - origin - position * step) > tolerance) return;
  }
  return { step, positions, size: last + 1,
    position: (time: number) => time === times[times.length - 1] ? last : (time - origin) / step };
}

function monthlyGrid(times: number[], date1904?: boolean) {
  if (times.length < 3 || times.some(time => !Number.isInteger(time) || !isExcelDateSerial(time, date1904))) return;
  const dates = times.map(time => excelDateParts(time, date1904));
  const day = dates[0].day;
  const monthEnd = times.every(time => excelDateParts(time + 1, date1904).day === 1);
  if (!monthEnd && !dates.every(date => date.day === day)) return;
  const grid = regularGrid(dates.map(({ year, month }) => year * 12 + month - 1));
  if (!grid) return;
  const serial = (index: number) => {
    const year = Math.floor(index / 12), month = index % 12;
    if (!date1904 && year === 1900 && month === 1 && (monthEnd || day >= 29)) return 60;
    const end = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return excelSerialFromTimestamp(Date.UTC(year, month, monthEnd ? end : Math.min(day, end)), date1904);
  };
  return { ...grid, position(time: number) {
    if (!isExcelDateSerial(time, date1904)) return NaN;
    const { year, month } = excelDateParts(Math.floor(time), date1904);
    let index = year * 12 + month - 1;
    if (time < serial(index)) index--;
    const start = serial(index);
    return grid.position(index) + (time - start) / (serial(index + 1) - start) / grid.step;
  } };
}

export function forecastTimeline(observations: Observation[], completion: number, aggregation: number, date1904?: boolean) {
  const times: number[] = [], starts: number[] = [];
  for (let first = 0; first < observations.length;) {
    let end = first + 1;
    const { time } = observations[first];
    while (end < observations.length && observations[end].time === time) end++;
    times.push(time);
    starts.push(first);
    first = end;
  }
  const grid = regularGrid(times) ?? monthlyGrid(times, date1904);
  if (!grid || grid.size - times.length > 0.3 * grid.size) throw new FormulaError('#NUM!');
  const { positions, size } = grid;
  let series: Float64Array | undefined, detected: number | undefined;
  const fitted = new Map<number, (position: number) => number>();
  let budget = MAX_DENSE_ARRAY_SCAN * 64;
  const history = () => series ??= completeForecastSeries(observations, starts, positions, size, completion, aggregation);
  const detect = () => detected ??= seasonalPeriod(history(), size === starts.length);
  return { step: grid.step, last: size - 1, position: grid.position, seasonality: detect, fit(seasonality: number) {
    const period = Math.max(1, seasonality === 1 ? detect() : seasonality);
    let project = fitted.get(period);
    if (!project) {
      if ((budget -= size) < 0) throw new FormulaCalculationLimit('Forecast fitting exceeds the preview scan limit.');
      project = exactProjection(history(), period);
      fitted.set(period, project);
    }
    return project;
  } };
}

function completeForecastSeries(observations: Observation[], starts: number[], positions: number[], size: number,
  completion: number, aggregation: number) {
  if (size > MAX_DENSE_ARRAY_SCAN) throw new FormulaCalculationLimit('Completed forecast history exceeds the preview scan limit.');
  const series = new Float64Array(size);
  for (let index = 0; index < starts.length; index++) {
    const value = combine(observations, starts[index], starts[index + 1] ?? observations.length, aggregation);
    if (!Number.isFinite(value)) throw new FormulaError('#NUM!');
    const position = positions[index];
    series[position] = value;
    if (!completion || !index) continue;
    const previous = positions[index - 1], width = position - previous;
    for (let offset = 1; offset < width; offset++) {
      const fraction = offset / width;
      series[previous + offset] = series[previous] * (1 - fraction) + value * fraction;
    }
  }
  return series;
}

function exactProjection(series: Float64Array, period: number): (position: number) => number {
  if (series.length < 2 * period) throw new FormulaError('#NUM!');
  const start = series.length - period;
  const change = series[start] - series[start - period];
  if (!Number.isFinite(change)) throw new FormulaError('#NUM!');
  // A constant change between corresponding phases gives an additive model with zero innovations.
  for (let index = period; index < series.length; index++) {
    const current = series[index], previous = series[index - period];
    const tolerance = 8 * Number.EPSILON * Math.max(Math.abs(current), Math.abs(previous), Math.abs(change));
    if (Math.abs((current - previous) - change) > tolerance) {
      throw new Error('Unsupported ETS fit for a series with residuals.');
    }
  }
  const point = (index: number): number => {
    if (index < 0) return 0;
    if (index < series.length) return series[index];
    const phase = start + (index - start) % period;
    return series[phase] + change * ((index - phase) / period);
  };
  return position => {
    const index = Math.floor(position), fraction = position - index;
    if (fraction === 0) return point(index);
    return point(index) * (1 - fraction) + point(index + 1) * fraction;
  };
}

function seasonalPeriod(series: Float64Array, fullyObserved: boolean): number {
  if (series.length < 4) return 0;
  const changes = new Float64Array(series.length - 1);
  let scale = 0;
  for (let index = 0; index < changes.length; index++) {
    changes[index] = series[index + 1] - series[index];
    scale = Math.max(scale, Math.abs(changes[index]));
  }
  if (!Number.isFinite(scale)) throw new FormulaError('#NUM!');
  if (!scale) return 0;
  const mean = changes.reduce((sum, change) => sum + change / scale, 0) / changes.length;
  let energy = 0;
  for (let index = 0; index < changes.length; index++) {
    changes[index] = changes[index] / scale - mean;
    energy += changes[index] ** 2;
  }
  const noise = 8 * Number.EPSILON;
  if (energy <= changes.length * noise ** 2) return 0;
  const maxPeriod = Math.min(Math.floor(series.length / 2), maxForecastPeriod);
  // Score first differences so growth alone cannot be mistaken for seasonality.
  // The significance threshold rejects weak matches, including lags with little overlap.
  let bestScore = 2 / Math.sqrt(changes.length), period = 0, budget = MAX_DENSE_ARRAY_SCAN * 64;
  for (let lag = 2; lag <= maxPeriod; lag++) {
    if ((budget -= changes.length - lag) < 0) throw new FormulaCalculationLimit('Forecast seasonality exceeds the preview scan limit.');
    let correlation = 0, repeated = true;
    for (let index = lag; index < changes.length; index++) {
      correlation += changes[index] * changes[index - lag];
      repeated &&= Math.abs(changes[index] - changes[index - lag]) <= noise;
    }
    if (fullyObserved && repeated) return lag;
    const score = correlation / energy;
    if (score > bestScore) {
      bestScore = score;
      period = lag;
    }
  }
  return period;
}
