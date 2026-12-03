import { forEachWorksheetRangeValue, resolvedCellScalar } from './cell-value';
import { deviationMatcher, exactDeviationMatcher, type DeviationMatcher } from './conditional-deviation';
import { selectNumericRanks } from './formula-array';
import { memoizeWithFormulaTime } from './formula-clock';
import type { Scalar } from './formula-reader';
import type { ParsedCell, ParsedCondition, ParsedMerge, ParsedSheet } from './types';
import { wildcardMatcher } from './wildcard-matcher';

type RankCondition = Extract<ParsedCondition, { type: 'top10' }>;
type FrequencyKey = string | number | boolean;

export interface ConditionalRangeValues {
  min: number;
  max: number;
  percentiles: ReadonlyMap<number, number>;
  ranks: ReadonlyMap<RankCondition, number>;
  average: { center: number; scale: number; mean: number; deviation: number };
  matchesDeviation?: DeviationMatcher;
  frequency: (cell: ParsedCell) => number;
}

export function numericCellValue(sheet: ParsedSheet, cell?: ParsedCell): number | undefined {
  const value = cell && resolvedCellScalar(sheet, cell);
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function createRangeValueReader(sheet: ParsedSheet, ranges: readonly ParsedMerge[], conditions: readonly ParsedCondition[]) {
  const percentiles = new Set<number>();
  const rankRules: RankCondition[] = [];
  let extrema = false, average = false, needsDeviation = false, frequency = false;
  for (const condition of conditions) {
    if ('thresholds' in condition) {
      for (const threshold of condition.thresholds) {
        if (threshold.type === 'percentile') percentiles.add(threshold.value);
        else if (threshold.type !== 'num' && threshold.type !== 'formula') extrema = true;
      }
    } else if (condition.type === 'top10' && condition.rank) rankRules.push(condition);
    else if (condition.type === 'aboveAverage') {
      average = true;
      needsDeviation ||= !condition.equal && condition.deviations !== 0;
    } else if (condition.type === 'duplicateValues' || condition.type === 'uniqueValues') frequency = true;
  }
  const needsSample = percentiles.size > 0 || rankRules.some(rule => rule.percent || rule.rank > 32);
  const needsNumbers = extrema || average || needsSample || rankRules.length > 0;
  if (!needsNumbers && !frequency) return undefined;
  let bottom = 0, top = 0;
  if (!needsSample) for (const rule of rankRules) {
    if (rule.bottom) bottom = Math.max(bottom, rule.rank);
    else top = Math.max(top, rule.rank);
  }
  const scan = (visit: (value: Scalar, weight: number) => void) => {
    let complete = true;
    visitDisjointAreas(ranges, range => { if (complete) complete = forEachWorksheetRangeValue(sheet, range, visit); });
    return complete;
  };
  const exact = needsDeviation ? memoizeWithFormulaTime(sheet, () => exactDeviationMatcher(add =>
    scan((value, weight) => { if (typeof value === 'number' && Number.isFinite(value)) add(value, weight); }))) : undefined;
  return memoizeWithFormulaTime(sheet, (): ConditionalRangeValues | undefined => {
    let min = Infinity, max = -Infinity, count = 0;
    let scale = 0, center = 0, sum = 0, correction = 0, mean = 0, squaredDistance = 0;
    let values = needsSample ? new Float64Array(256) : undefined;
    const smallest = bottom ? new Float64Array(bottom).fill(Infinity) : undefined;
    const largest = top ? new Float64Array(top).fill(Infinity) : undefined;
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
      const rankPositions = new Map<RankCondition, number>();
      for (const rule of rankRules) {
        // Match Calc's whole-cell rounding for percentage ranks.
        const limit = rule.percent ? Math.floor(count * rule.rank / 100) : Math.min(count, rule.rank);
        if (!limit) continue;
        if (values) rankPositions.set(rule, rule.bottom ? limit - 1 : count - limit);
        else ranks.set(rule, rule.bottom ? smallest![limit - 1] : -largest![limit - 1]);
      }
      if (values && repeated) {
        const positions = [...percentiles].map(percentile => ({ percentile, position: percentile / 100 * (count - 1) }));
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
    return { min, max, percentiles: percentileValues, ranks, frequency: frequencyReader(sheet, counts),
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
  return (cell: ParsedCell) => {
    const key = frequencyKey(resolvedCellScalar(sheet, cell));
    if (key === undefined || !counts) return 0;
    if (typeof key !== 'string' || !/[*?]|~[~*?]/.test(key)) return counts.get(key) ?? 0;
    const cached = wildcardCounts.get(key);
    if (cached !== undefined) return cached;
    const matches = wildcardMatcher(key);
    let total = 0;
    for (const [value, count] of counts) {
      if (typeof value === 'string' && matches(value)) total += count;
      if (total > 1) break;
    }
    wildcardCounts.set(key, total);
    return total;
  };
}

export function interpolate(min: number, max: number, fraction: number): number {
  return min * (1 - fraction) + max * fraction;
}

function visitDisjointAreas(ranges: readonly ParsedMerge[], visit: (range: ParsedMerge) => void): void {
  if (ranges.length === 1) { visit(ranges[0]); return; }
  // A sweep at rectangle boundaries visits overlapping sqref entries once per source coordinate.
  const events = ranges.flatMap(range => [{ row: range.firstRow, open: true, range }, { row: range.lastRow + 1, open: false, range }]);
  events.sort((a, b) => a.row - b.row);
  const active = new Set<ParsedMerge>();
  let top = events[0]?.row;
  for (const event of events) {
    if (top < event.row && active.size) {
      const columns = [...active].sort((a, b) => a.firstColumn - b.firstColumn);
      let left = columns[0].firstColumn, right = columns[0].lastColumn;
      for (let i = 1; i < columns.length; i++) {
        const range = columns[i];
        if (range.firstColumn <= right + 1) right = Math.max(right, range.lastColumn);
        else {
          visit({ firstRow: top, lastRow: event.row - 1, firstColumn: left, lastColumn: right });
          left = range.firstColumn;
          right = range.lastColumn;
        }
      }
      visit({ firstRow: top, lastRow: event.row - 1, firstColumn: left, lastColumn: right });
    }
    if (event.open) active.add(event.range);
    else active.delete(event.range);
    top = event.row;
  }
}
