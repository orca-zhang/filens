import { captureError, FormulaCalculationLimit, FormulaError, generatedArrayPositions, MAX_DENSE_ARRAY_SCAN,
  mergeOccupiedPositions, type FormulaArray } from './formula-array';

type SeriesScale = { unit: number; origin: number; offset: number };

function regressionNumber(array: FormulaArray, position?: number): number {
  const value = captureError(() => array.read(position));
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new FormulaError('#VALUE!');
  return value;
}

function validatePrediction(array: FormulaArray) {
  const size = array.rows * array.columns;
  const positions = array.dense ? generatedArrayPositions(size) : mergeOccupiedPositions(array.occupied);
  let next = 0, validatedDefault = false;
  for (const position of positions) {
    if (position > next && !validatedDefault) {
      regressionNumber(array);
      validatedDefault = true;
    }
    regressionNumber(array, position);
    next = position + 1;
  }
  if (next < size && !validatedDefault) regressionNumber(array);
}

function normalize(values: Float64Array, intercept: boolean): SeriesScale {
  let peak = 0;
  for (const value of values) peak = Math.max(peak, Math.abs(value));
  const unit = peak ? 2 ** Math.min(1023, Math.floor(Math.log2(peak))) : 1;
  const origin = intercept ? values[0] / unit : 0;
  let offset = 0;
  for (let row = 0; row < values.length; row++) {
    values[row] = values[row] / unit - origin;
    offset += values[row];
  }
  offset = intercept ? offset / values.length : 0;
  for (let row = 0; row < values.length; row++) values[row] -= offset;
  return { unit, origin, offset };
}

function norm(values: Float64Array, first = 0): number {
  let sum = 0;
  for (let row = first; row < values.length; row++) sum += values[row] ** 2;
  return Math.sqrt(sum);
}

function arrayShape(rows: number, columns: number, read: (position: number) => number): FormulaArray {
  return { rows, columns, dense: true, implicitFirst: true, occupied: [], read: position => {
    if (position === undefined) return null;
    const value = read(position);
    if (!Number.isFinite(value)) throw new FormulaError('#NUM!');
    return value;
  } };
}

export function regressionArray(y: FormulaArray, x: FormulaArray | undefined,
  { prediction, predict, exponential, intercept, statistics }: {
    prediction?: FormulaArray; predict: boolean; exponential: boolean; intercept: boolean; statistics: boolean;
  }): FormulaArray {
  const observations = y.rows * y.columns;
  const single = !x || (y.rows === x.rows && y.columns === x.columns);
  const byColumn = y.columns === 1;
  if (!single && (byColumn ? y.rows !== x.rows : y.rows !== 1 || y.columns !== x.columns)) throw new FormulaError('#REF!');
  const variables = single ? 1 : byColumn ? x.columns : x.rows;
  const next = prediction ?? x;
  if (predict && !single && (byColumn ? next!.columns : next!.rows) !== variables) throw new FormulaError('#REF!');
  if (observations < variables + Number(intercept)) throw new FormulaError('#NUM!');
  if (observations * (variables + 1) > MAX_DENSE_ARRAY_SCAN * 4 || observations * variables ** 2 > MAX_DENSE_ARRAY_SCAN * 64) {
    throw new FormulaCalculationLimit('Regression exceeds the preview matrix work limit.');
  }

  const dependent = Float64Array.from({ length: observations }, (_, row) => {
    const value = regressionNumber(y, row);
    if (!exponential) return value;
    if (value <= 0) throw new FormulaError('#NUM!');
    return Math.log(value);
  });
  const target = normalize(dependent, intercept);
  const position = (row: number, variable: number, data: FormulaArray) =>
    single ? row : byColumn ? row * data.columns + variable : variable * data.columns + row;
  const predictors = Array.from({ length: variables }, (_, index) => {
    const values = Float64Array.from({ length: observations }, (_, row) => x ? regressionNumber(x, position(row, index, x)) : row + 1);
    const scale = normalize(values, intercept), length = norm(values);
    if (length) for (let row = 0; row < observations; row++) values[row] /= length;
    return { index, values, ...scale, length };
  });

  // Pivoted Householder QR keeps the fit stable without forming the normal equations.
  const tolerance = Number.EPSILON * Math.max(observations, variables);
  let rank = 0;
  for (; rank < variables; rank++) {
    let pivot = rank, length = norm(predictors[rank].values, rank);
    for (let column = rank + 1; column < variables; column++) {
      const candidate = norm(predictors[column].values, rank);
      if (candidate > length * (1 + tolerance)) { length = candidate; pivot = column; }
    }
    if (length <= tolerance) break;
    [predictors[rank], predictors[pivot]] = [predictors[pivot], predictors[rank]];
    const reflection = predictors[rank].values, first = reflection[rank];
    const diagonal = first < 0 ? length : -length;
    reflection[rank] -= diagonal;
    const weight = -1 / (diagonal * reflection[rank]);
    for (let column = rank + 1; column <= variables; column++) {
      const values = column === variables ? dependent : predictors[column].values;
      let projection = 0;
      for (let row = rank; row < observations; row++) projection += reflection[row] * values[row];
      projection *= weight;
      for (let row = rank; row < observations; row++) values[row] -= projection * reflection[row];
    }
    reflection[rank] = diagonal;
  }

  const coefficients = new Float64Array(variables);
  for (let column = rank - 1; column >= 0; column--) {
    let value = dependent[column];
    for (let right = column + 1; right < rank; right++) value -= predictors[right].values[column] * coefficients[right];
    coefficients[column] = value / predictors[column].values[column];
  }
  const finish = (value: number) => exponential ? Math.exp(value) : value;
  if (predict) {
    if (prediction) validatePrediction(prediction);
    const rows = single ? next?.rows ?? y.rows : byColumn ? next!.rows : 1;
    const columns = single ? next?.columns ?? y.columns : byColumn ? 1 : next!.columns;
    return arrayShape(rows, columns, row => {
      let sum = 0;
      for (let column = 0; column < variables; column++) {
        const feature = predictors[column];
        const value = next ? regressionNumber(next, position(row, feature.index, next)) : row + 1;
        if (column < rank) sum += coefficients[column] * ((value / feature.unit - feature.origin - feature.offset) / feature.length);
      }
      return finish((target.origin + (target.offset + sum)) * target.unit);
    });
  }

  const columns = variables + 1, output = new Float64Array(columns * (statistics ? 5 : 1));
  const mean = (column: number) => (predictors[column].origin + predictors[column].offset) / predictors[column].length;
  const unscale = (value: number, unit: number) => {
    const ratio = target.unit / unit;
    return ratio && Number.isFinite(ratio) ? value * ratio : value * target.unit / unit;
  };
  let interceptValue = target.origin + target.offset;
  output.fill(exponential ? 1 : 0, 0, variables);
  for (let column = 0; column < rank; column++) {
    const feature = predictors[column];
    if (intercept) interceptValue -= coefficients[column] * mean(column);
    output[variables - 1 - feature.index] = finish(unscale(coefficients[column] / feature.length, feature.unit));
  }
  output[variables] = finish(interceptValue * target.unit);
  let fAvailable = false;
  if (statistics) {
    const degrees = observations - rank - Number(intercept);
    const explained = norm(dependent.subarray(0, rank));
    let residual = norm(dependent, rank);
    if (!degrees || residual <= explained * tolerance) residual = 0;
    const error = degrees ? residual / Math.sqrt(degrees) : 0;
    const square = (value: number) => (value * target.unit) ** 2;
    fAvailable = rank > 0 && residual > 0;
    const fStatistic = fAvailable ? (explained / residual * Math.sqrt(degrees / rank)) ** 2 : 0;
    const buffer = new Float64Array(rank);
    // Solving Rᵀv gives the variance of each coefficient or the intercept.
    const standardError = (weights: (column: number) => number, baseline = 0) => {
      if (!error) return 0;
      for (let column = 0; column < rank; column++) {
        let value = weights(column);
        for (let left = 0; left < column; left++) value -= predictors[column].values[left] * buffer[left];
        buffer[column] = value / predictors[column].values[column];
      }
      return Math.hypot(baseline, norm(buffer)) * error;
    };
    for (let column = 0; column < rank; column++) {
      const feature = predictors[column];
      output[columns + variables - 1 - feature.index] =
        unscale(standardError(index => Number(index === column)) / feature.length, feature.unit);
    }
    if (intercept) output[columns + variables] = standardError(mean, 1 / Math.sqrt(observations)) * target.unit;
    const total = Math.hypot(explained, residual);
    output.set([total ? (explained / total) ** 2 : 1, error * target.unit], columns * 2);
    output.set([fStatistic, degrees], columns * 3);
    output.set([square(explained), square(residual)], columns * 4);
  }
  return arrayShape(statistics ? 5 : 1, columns, position => {
    if ((position >= columns * 2 && position % columns >= 2) ||
        (!intercept && position === columns + variables) || (!fAvailable && position === columns * 3)) {
      throw new FormulaError('#N/A');
    }
    return output[position];
  });
}
