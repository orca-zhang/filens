import { evaluateSavedWorksheetFormula, evaluateWorksheetFormula, forEachWorksheetRangeValue, pendingWorksheetFormula, resolvedCellScalar } from './cell-value';
import { deviationMatcher, exactDeviationMatcher, type DeviationMatcher } from './conditional-deviation';
import { selectNumericRanks } from './formula-array';
import { memoizeWithFormulaTime } from './formula-clock';
import type { Scalar } from './formula-reader';
import type { ParsedCell, ParsedCondition, ParsedMerge, ParsedSheet } from './types';
import { wildcardMatcher, wildcardSyntax } from './wildcard-matcher';

type RankCondition = Extract<ParsedCondition, { type: 'top10' }>;
type FrequencyKey = string | number | boolean;

export interface ConditionalRangeValues {
  min: number;
  max: number;
  percentiles: ReadonlyMap<number, number>;
  percentileParameters?: ReadonlyMap<string, number>;
  pendingPercentileParameters?: ReadonlySet<string>;
  ranks: ReadonlyMap<RankCondition, number>;
  average: { center: number; scale: number; mean: number; deviation: number };
  matchesDeviation?: DeviationMatcher;
  frequency: (cell: ParsedCell) => number;
}

export function numericCellValue(sheet: ParsedSheet, cell?: ParsedCell): number | undefined {
  const value = cell && resolvedCellScalar(sheet, cell);
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function createRangeValueReader(sheet: ParsedSheet, ranges: readonly ParsedMerge[], conditions: readonly ParsedCondition[],
  savedValuesOnly = false, evaluate = savedValuesOnly ? evaluateSavedWorksheetFormula : evaluateWorksheetFormula) {
  const percentiles = new Set<number>();
  const rankRules: RankCondition[] = [];
  let percentileFormulas: Set<string> | undefined;
  let extrema = false, average = false, needsDeviation = false, frequency = false;
  for (const condition of conditions) {
    if ('thresholds' in condition) {
      for (const threshold of condition.thresholds) {
        if (threshold.type === 'percentile') {
          if ('value' in threshold) percentiles.add(threshold.value);
          else (percentileFormulas ??= new Set()).add(threshold.formula);
        } else if (threshold.type !== 'num' && threshold.type !== 'formula') extrema = true;
      }
    } else if (condition.type === 'top10' && condition.rank) rankRules.push(condition);
    else if (condition.type === 'aboveAverage') {
      average = true;
      needsDeviation ||= !condition.equal && condition.deviations !== 0;
    } else if (condition.type === 'duplicateValues' || condition.type === 'uniqueValues') frequency = true;
  }
  const needsRankSample = rankRules.some(rule => rule.percent || rule.rank > 32);
  const needsRange = extrema || average || percentiles.size > 0 || rankRules.length > 0;
  if (!needsRange && !frequency && !percentileFormulas) return undefined;
  let bottom = 0, top = 0;
  if (!needsRankSample) for (const rule of rankRules) {
    if (rule.bottom) bottom = Math.max(bottom, rule.rank);
    else top = Math.max(top, rule.rank);
  }
  const scan = (visit: (value: Scalar, weight: number) => void) => {
    let complete = true;
    visitDisjointAreas(ranges, range => { if (complete) complete = forEachWorksheetRangeValue(sheet, range, visit, savedValuesOnly); });
    return complete;
  };
  const exact = needsDeviation ? memoizeWithFormulaTime(sheet, () => exactDeviationMatcher(add =>
    scan((value, weight) => { if (typeof value === 'number' && Number.isFinite(value)) add(value, weight); }))) : undefined;
  return memoizeWithFormulaTime(sheet, (): ConditionalRangeValues | undefined => {
    let requested = percentiles;
    let percentileParameters: Map<string, number> | undefined;
    let pendingPercentileParameters: Set<string> | undefined;
    if (percentileFormulas) {
      const position = { row: Infinity, column: Infinity };
      for (const range of ranges) {
        position.row = Math.min(position.row, range.firstRow);
        position.column = Math.min(position.column, range.firstColumn);
      }
      for (const formula of percentileFormulas) {
        try {
          const value = evaluate(sheet, formula, position);
          if (typeof value === 'number' && value >= 0 && value <= 100) (percentileParameters ??= new Map()).set(formula, value);
        } catch (error) {
          if (error !== pendingWorksheetFormula) throw error;
          (pendingPercentileParameters ??= new Set()).add(formula);
        }
      }
      if (percentileParameters) requested = new Set([...percentiles, ...percentileParameters.values()]);
    }
    const interior = [...requested].filter(percentile => percentile > 0 && percentile < 100);
    const needsSample = needsRankSample || interior.length > 0;
    const needsNumbers = needsRange || percentileParameters !== undefined;
    if (!needsNumbers && !frequency) return undefined;
    let min = Infinity, max = -Infinity, count = 0;
    let scale = 0, center = 0, sum = 0, correction = 0, mean = 0, squaredDistance = 0;
    let values = needsSample ? new Float64Array(256) : undefined;
    const smallest = !needsSample && bottom ? new Float64Array(bottom).fill(Infinity) : undefined;
    const largest = !needsSample && top ? new Float64Array(top).fill(Infinity) : undefined;
    let stored = 0;
    const repeated = needsSample ? new Map<number, number>() : undefined;
    const counts = frequency ? new Map<FrequencyKey, number>() : undefined;
    const visit = (value: Scalar, weight: number) => {
      if (counts) {
        const key = frequencyKey(value);
        if (key !== undefined) counts.set(key, Math.min(2, (counts.get(key) ?? 0) + weight));
      }
      if (!needsNumbers || typeof value !== 'number' || !Number.isFinite(value)) return;
      if (value < min) min = value;
      if (value > max) max = value;
      if (smallest) addRankValue(smallest, value, weight);
      if (largest) addRankValue(largest, -value, weight);
      if (values && repeated) {
        if (weight > 1) repeated.set(value, (repeated.get(value) ?? 0) + weight);
        else {
          if (stored === values.length) {
            const next = new Float64Array(values.length * 2);
            next.set(values);
            values = next;
          }
          values[stored++] = value;
        }
      }
      count += weight;
      if (average) {
        // Center and scale the running statistics to preserve small differences and keep the variance finite.
        const magnitude = Math.abs(value);
        if (magnitude && (!scale || magnitude / 2 >= scale)) {
          const next = 2 ** Math.min(1023, Math.floor(Math.log2(magnitude)));
          const factor = scale / next;
          center *= factor;
          sum *= factor;
          correction *= factor;
          mean *= factor;
          squaredDistance *= factor * factor;
          scale = next;
        }
        const normalized = scale ? value / scale : 0;
        if (count === weight) center = normalized;
        const shifted = normalized - center;
        // Compensated summation keeps cells at the mean eligible for inclusive rules.
        const adjusted = shifted * weight - correction, next = sum + adjusted;
        correction = (next - sum) - adjusted;
        sum = next;
        if (needsDeviation) {
          const nextMean = sum / count;
          squaredDistance += weight * (shifted - mean) * (shifted - nextMean);
          mean = nextMean;
        }
      }
    };
    if (!scan(visit)) return undefined;
    const percentileValues = new Map<number, number>();
    const ranks = new Map<RankCondition, number>();
    if (count) {
      if (requested.has(0)) percentileValues.set(0, min);
      if (requested.has(100)) percentileValues.set(100, max);
      const rankPositions = new Map<RankCondition, number>();
      for (const rule of rankRules) {
        // Match Calc's whole-cell rounding for percentage ranks.
        const limit = rule.percent ? Math.floor(count * rule.rank / 100) : Math.min(count, rule.rank);
        if (!limit) continue;
        if (values) rankPositions.set(rule, rule.bottom ? limit - 1 : count - limit);
        else ranks.set(rule, rule.bottom ? smallest![limit - 1] : -largest![limit - 1]);
      }
      if (values && repeated) {
        const positions = interior.map(percentile => ({ percentile, position: percentile / 100 * (count - 1) }));
        const selected = selectNumericRanks(values.subarray(0, stored), repeated,
          [...rankPositions.values(), ...positions.flatMap(({ position }) => [Math.floor(position), Math.ceil(position)])]);
        for (const [rule, position] of rankPositions) ranks.set(rule, selected.get(position)!);
        for (const { percentile, position } of positions) {
          const lower = Math.floor(position);
          percentileValues.set(percentile, interpolate(selected.get(lower)!, selected.get(Math.ceil(position))!, position - lower));
        }
      }
    }
    const stats = { center, scale: scale || 1, mean: count ? sum / count : 0,
      deviation: needsDeviation && count ? Math.sqrt(Math.max(0, squaredDistance / count)) : 0 };
    const matchesDeviation = exact && deviationMatcher(stats, count ? max / stats.scale - min / stats.scale : 0, count, exact);
    // Keep the requested order statistics and release the numeric buffer.
    return { min, max, percentiles: percentileValues, percentileParameters, pendingPercentileParameters, ranks, frequency: frequencyReader(sheet, counts),
      average: stats, matchesDeviation };
  });
}

function addRankValue(tail: Float64Array, value: number, weight: number): void {
  let start = tail.length - 1;
  if (value >= tail[start]) return;
  while (start > 0 && value < tail[start - 1]) start--;
  const end = Math.min(tail.length, start + weight);
  // A repeated spill can fill the remaining slots in one operation.
  tail.copyWithin(end, start);
  tail.fill(value, start, end);
}

function frequencyKey(value: Scalar | undefined): FrequencyKey | undefined {
  if (value == null || value === '') return undefined;
  return typeof value === 'string' ? value.toLowerCase() : value;
}

function frequencyReader(sheet: ParsedSheet, counts?: ReadonlyMap<FrequencyKey, number>) {
  const wildcardCounts = new Map<string, number>();
  let prefixScans = 0;
  let sortedText: string[] | undefined;
  return (cell: ParsedCell) => {
    const key = frequencyKey(resolvedCellScalar(sheet, cell));
    if (key === undefined || !counts) return 0;
    if (typeof key !== 'string') return counts.get(key) ?? 0;
    const syntax = key.search(wildcardSyntax);
    if (syntax < 0) return counts.get(key) ?? 0;
    const cached = wildcardCounts.get(key);
    if (cached !== undefined) return cached;
    const prefix = key.slice(0, syntax);
    const matches = wildcardMatcher(key);
    let total = 0;
    // A few short searches are cheaper than building an index for the whole range.
    if (prefix && counts.size >= 1024 && prefixScans >= 4 * counts.size) {
      if (!sortedText) {
        sortedText = [];
        for (const value of counts.keys()) if (typeof value === 'string') sortedText.push(value);
        sortedText.sort();
      }
      let first = 0, last = sortedText.length;
      while (first < last) {
        const middle = (first + last) >>> 1;
        if (sortedText[middle] < prefix) first = middle + 1;
        else last = middle;
      }
      for (let index = first; index < sortedText.length && sortedText[index].startsWith(prefix); index++) {
        const value = sortedText[index];
        if (matches(value)) total += counts.get(value)!;
        if (total > 1) break;
      }
    } else {
      let visited = 0;
      for (const [value, count] of counts) {
        visited++;
        if (typeof value === 'string' && value.startsWith(prefix) && matches(value)) total += count;
        if (total > 1) break;
      }
      if (prefix) prefixScans += visited;
    }
    total = Math.min(2, total);
    wildcardCounts.set(key, total);
    return total;
  };
}

export function interpolate(min: number, max: number, fraction: number): number {
  return min * (1 - fraction) + max * fraction;
}

function visitDisjointAreas(ranges: readonly ParsedMerge[], visit: (range: ParsedMerge) => void): void {
  if (!ranges.length) return;
  if (ranges.length === 1) { visit(ranges[0]); return; }
  const columnEdges = new Set<number>();
  const stride = ranges.length * 2;
  const events = new Float64Array(stride);
  for (let index = 0; index < ranges.length; index++) {
    const range = ranges[index], start = index * 2;
    columnEdges.add(range.firstColumn);
    columnEdges.add(range.lastColumn + 1);
    // The low part preserves source order for edges at the same row.
    events[start] = range.firstRow * stride + start;
    events[start + 1] = (range.lastRow + 1) * stride + start + 1;
  }
  events.sort();
  const columns = [...columnEdges].sort((a, b) => a - b);
  const boundaries = new Map(columns.map((column, index) => [column, index]));
  const width = columns.length - 1;
  const covers = new Int32Array(width * 4), covered = new Uint16Array(width * 4);
  // Track the union at column boundaries so dense overlaps update only the affected branches.
  function update(node: number, begin: number, end: number, first: number, last: number, delta: number): void {
    if (first <= begin && end <= last) covers[node] += delta;
    else {
      const middle = (begin + end) >>> 1;
      if (first < middle) update(node * 2, begin, middle, first, last, delta);
      if (last > middle) update(node * 2 + 1, middle, end, first, last, delta);
    }
    const length = end - begin;
    covered[node] = covers[node] ? length : length === 1 ? 0 : covered[node * 2] + covered[node * 2 + 1];
  }
  let top = Math.floor(events[0] / stride), bottom = top, left = -1, right = -1;
  function emit(): void {
    if (left >= 0) visit({ firstRow: top, lastRow: bottom, firstColumn: columns[left], lastColumn: columns[right] - 1 });
  }
  function visitColumns(node: number, begin: number, end: number): void {
    if (!covered[node]) return;
    if (covered[node] === end - begin) {
      if (begin !== right) { emit(); left = begin; }
      right = end;
    } else {
      const middle = (begin + end) >>> 1;
      visitColumns(node * 2, begin, middle);
      visitColumns(node * 2 + 1, middle, end);
    }
  }
  for (const event of events) {
    const row = Math.floor(event / stride), index = event - row * stride;
    if (top < row && covered[1]) {
      bottom = row - 1;
      left = right = -1;
      visitColumns(1, 0, width);
      emit();
    }
    const range = ranges[Math.floor(index / 2)];
    update(1, 0, width, boundaries.get(range.firstColumn)!, boundaries.get(range.lastColumn + 1)!, index % 2 ? -1 : 1);
    top = row;
  }
}
