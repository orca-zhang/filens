import { describe, expect, it, vi } from 'vitest';
import { WorksheetCellIndex } from '../src/cell-index';
import { displaySpillCell, forEachWorksheetRangeValue } from '../src/cell-value';
import { conditionalFormattingWindow } from '../src/conditional-formatting';
import { createRangeValueReader } from '../src/conditional-range-values';
import * as rangeValues from '../src/conditional-range-values';
import { selectNumericRanks } from '../src/formula-array';
import { withFormulaTime } from '../src/formula-clock';
import { loadXlsxWorkbook } from '../src/parser';
import type { ParsedCondition, ParsedSheet } from '../src/types';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import { WorksheetValueCell } from '../src/worksheet-cell';
import { createConditionalStatisticsWorkbook, createDeviationCutoffWorkbook, createOverlappingConditionalStatisticsWorkbook,
  createSpillConditionalStatisticsWorkbook, createWeightedDeviationCutoffWorkbook } from './fixtures/conditional-statistics-workbook.mjs';

function formatsIn(sheet: ParsedSheet) {
  const format = conditionalFormattingWindow(sheet, 1, 15, 1, 9)!;
  return (row: number, column: number) => format(row, column,
    sheet.rows.find(entry => entry.index === row)?.cells.find(cell => cell.column === column));
}

describe('XLSX range statistics', () => {
  it('prepares each conditional range on first use and reuses it in later windows', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createConditionalStatisticsWorkbook());
    const firstCell = sheet.rows[0].cells[0], lastCell = sheet.rows.at(-1)!.cells.at(-1)!;
    const prepare = vi.spyOn(rangeValues, 'createRangeValueReader');
    try {
      const first = conditionalFormattingWindow(sheet, 1, 10, 1, 9)!;
      expect(prepare).not.toHaveBeenCalled();
      expect(first(1, 1, firstCell)?.fill?.color).toBe('#FED7AA');
      const initial = prepare.mock.calls.length;
      expect(initial).toBeGreaterThan(0);
      const last = conditionalFormattingWindow(sheet, 1048576, 1048576, 16384, 16384)!;
      expect(prepare).toHaveBeenCalledTimes(initial);
      expect(last(1048576, 16384, lastCell)?.fill?.color).toBe('#FFCDD2');
      expect(prepare.mock.calls.length).toBeGreaterThan(initial);
      const total = prepare.mock.calls.length;
      expect(conditionalFormattingWindow(sheet, 1, 10, 1, 9)!(1, 1, firstCell)?.fill?.color).toBe('#FED7AA');
      expect(last(1048576, 16384, lastCell)?.fill?.color).toBe('#FFCDD2');
      expect(prepare).toHaveBeenCalledTimes(total);
    } finally { prepare.mockRestore(); }
  });

  it('ranks numbers across disjoint and overlapping ranges, including ties and offscreen formulas', async () => {
    const workbook = await loadXlsxWorkbook(await createConditionalStatisticsWorkbook());
    expect(workbook.warnings).toEqual([]);
    const sheet = workbook.sheets[0];
    const format = formatsIn(sheet);
    expect(format(1, 1)).toMatchObject({ fill: { color: '#FED7AA' }, bold: true });
    for (const row of [2, 3, 4]) expect(format(row, 1)).toEqual({ fill: { type: 'solid', color: '#FFCDD2' } });
    for (const row of [5, 6, 7]) expect(format(row, 1)).toBeUndefined();
    expect(format(1048576, 16384)?.fill?.color).toBe('#FFCDD2');
    expect(sheet.rows.at(-1)?.cells.at(-1)?.value).toBe('50');
    for (const row of [1, 2, 3, 4, 6]) expect(format(row, 2)).toBeUndefined();
    expect(format(5, 2)).toEqual({ fill: { type: 'solid', color: '#FFCDD2' } });
    expect(format(1, 9)).toBeUndefined();
  });

  it('sorts packed row events for heavily overlapping conditional ranges', async () => {
    const { sheets: [sheet], warnings } = await loadXlsxWorkbook(await createOverlappingConditionalStatisticsWorkbook(512));
    expect(warnings).toEqual([]);
    const rules = sheet.conditionalRules!;
    const ranges = rules[0].ranges;
    const read = createRangeValueReader(sheet, ranges, rules.map(rule => rule.condition))!;
    const sort = vi.spyOn(Array.prototype, 'sort');
    const sortEvents = vi.spyOn(Float64Array.prototype, 'sort');
    try {
      const stats = read()!;
      expect([stats.min, stats.max, ...stats.ranks.values()]).toEqual([-10, 50, 30]);
      for (const [row, column] of [[2, 10], [3, 12]]) {
        expect(stats.frequency(sheet.rows.find(entry => entry.index === row)!.cells.find(cell => cell.column === column)!)).toBe(2);
      }
      expect(stats.frequency(sheet.rows[0].cells[1])).toBe(1);
      const sorted = sort.mock.contexts.reduce((size, entries) => size + entries.length, 0);
      expect(sorted).toBeLessThan(ranges.length);
      expect(sortEvents).toHaveBeenCalledOnce();
      expect(sortEvents.mock.contexts[0].length).toBe(2 * ranges.length);
    } finally { sortEvents.mockRestore(); sort.mockRestore(); }
  });

  it('reuses a text index for repeated anchored wildcard searches', () => {
    const values = [
      ...Array.from({ length: 10 }, (_, index) => `SKU:${index}-*`),
      'SKU-ITEM-~?', 'İTEM-?', '🦦*', '*only?', 'part-~**', 'item-??',
      ...Array.from({ length: 2000 }, (_, index) => `sku:${index + 1000}`),
      'sku:9-stock', 'sku-item-?', 'i\u0307tem-X', '🦦9', 'spare-onlyX', 'part-*part', 'item-x', 'item-xy'
    ];
    const rows = values.map((value, index) => ({ index: index + 1,
      cells: [{ ref: `A${index + 1}`, row: index + 1, column: 1, value, valueType: 'text' as const }] }));
    const sheet: ParsedSheet = { id: 'inventory', name: 'Inventory', rowCount: rows.length, columnCount: 1, rows };
    const range = { firstRow: 1, lastRow: rows.length, firstColumn: 1, lastColumn: 1 };
    const stats = createRangeValueReader(sheet, [range], [{ type: 'duplicateValues' }])!()!;
    const sort = vi.spyOn(Array.prototype, 'sort');
    try {
      const first = stats.frequency(rows[0].cells[0]);
      expect(first).toBe(1);
      expect(sort).not.toHaveBeenCalled();
      const frequencies = rows.slice(0, 16).map(row => stats.frequency(row.cells[0]));
      expect(frequencies).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 1, 2, 2, 2, 1, 2]);
      expect(sort).toHaveBeenCalledTimes(1);
    } finally { sort.mockRestore(); }
  });

  it('keeps small fixed ranks without sorting the worksheet values', () => {
    const values = Array.from({ length: 10_000 }, (_, index) => (index * 7919 % 1009 - 504) / 4);
    const rows = values.map((value, index) => ({ index: index + 1,
      cells: [{ ref: `A${index + 1}`, row: index + 1, column: 1, value: String(value) }] }));
    const sheet: ParsedSheet = { id: 'ranks', name: 'Ranks', rowCount: values.length, columnCount: 1, rows };
    const ranges = [{ firstRow: 1, lastRow: values.length, firstColumn: 1, lastColumn: 1 }];
    const rules: ParsedCondition[] = [
      { type: 'top10', rank: 16, bottom: false, percent: false },
      { type: 'top10', rank: 13, bottom: true, percent: false }
    ];
    const expected = [...values].sort((a, b) => a - b);
    const sort = vi.spyOn(Float64Array.prototype, 'sort');
    try {
      expect([...createRangeValueReader(sheet, ranges, rules)!()!.ranks.values()]).toEqual([expected.at(-16), expected[12]]);
      expect(sort).not.toHaveBeenCalled();
      expect([...createRangeValueReader(sheet, ranges, [...rules, { type: 'top10', rank: 1, bottom: true, percent: true }])!()!.ranks.values()])
        .toEqual([expected.at(-16), expected[12], expected[99]]);
      expect(sort.mock.contexts.reduce((size, array) => size + (array as Float64Array).length, 0)).toBeLessThan(values.length / 10);
    } finally { sort.mockRestore(); }
  });

  it('uses extrema for endpoint percentiles and allocates a sample when a formula moves inside the range', () => {
    const rows = Array.from({ length: 300 }, (_, index) => ({ index: index + 1,
      cells: [{ ref: `A${index + 1}`, row: index + 1, column: 1, value: String(index) }] }));
    const sheet: ParsedSheet = { id: 'endpoints', name: 'Endpoints', rowCount: rows.length, columnCount: 1, rows };
    const ranges = [{ firstRow: 1, lastRow: 300, firstColumn: 1, lastColumn: 1 }];
    const rank: ParsedCondition = { type: 'top10', rank: 4, bottom: false, percent: false };
    const read = createRangeValueReader(sheet, ranges, [rank, { type: 'colorScale', colors: ['#000000', '#808080', '#FFFFFF'],
      thresholds: [{ type: 'percentile', value: 0 }, { type: 'percentile', formula: 'IF(DAY(TODAY())=1,100,75)' },
        { type: 'percentile', value: 100 }] }])!;
    const lengths: number[] = [];
    vi.stubGlobal('Float64Array', new Proxy(Float64Array, {
      construct(target, args, newTarget) {
        const array = Reflect.construct(target, args, newTarget);
        lengths.push(array.length);
        return array;
      }
    }));
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2024, 0, 1));
      const endpoints = withFormulaTime(sheet, read)!;
      expect(endpoints.percentiles).toEqual(new Map([[0, 0], [100, 299]]));
      expect(endpoints.ranks.get(rank)).toBe(296);
      expect(lengths.every(length => length <= 4)).toBe(true);

      vi.setSystemTime(new Date(2024, 0, 2));
      const mixed = withFormulaTime(sheet, read)!;
      expect(mixed.percentiles).toEqual(new Map([[0, 0], [100, 299], [75, 224.25]]));
      expect(mixed.ranks.get(rank)).toBe(296);
      expect(lengths.some(length => length >= 300)).toBe(true);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it.each(['ordered', 'reversed', 'shuffled', 'mostly equal'] as const)('selects mixed ranks and weighted percentiles with a %s sample', order => {
    const values = Array.from({ length: 4096 }, (_, index) => (index * 1193 % 487 - 243) / 4);
    if (order === 'ordered') values.sort((a, b) => a - b);
    if (order === 'reversed') values.sort((a, b) => b - a);
    if (order === 'mostly equal') values.fill(0, 0, 3000);
    const repeats = new Map([[-101, 29], [-4, 912], [0, 685], [52, 150], [83, 303]]);
    const sorted = Float64Array.from(values.concat([...repeats].flatMap(([value, weight]) => Array(weight).fill(value)))).sort();
    const requested = [sorted.length - 1, 0, 27, 28, 29, 700, 1301, 1301, 2684, 3759, 6150];
    const result = selectNumericRanks(Float64Array.from(values), repeats, requested);
    expect(requested.map(rank => result.get(rank))).toEqual(requested.map(rank => sorted[rank]));
  });

  it('preserves the sorted order of signed zeros when weighted values share their rank', () => {
    const values = Float64Array.from({ length: 120 }, (_, index) => index % 3 ? -0 : 0);
    const result = selectNumericRanks(values, new Map([[0, 10]]), [0, 9, 10, 89, 90, 129]);
    expect([0, 9, 10, 89, 90, 129].map(rank => result.get(rank))).toEqual([0, 0, -0, -0, 0, 0]);
  });

  it('sorts once when there are many distinct thresholds', () => {
    const values = Float64Array.from({ length: 1024 }, (_, index) => (index * 197) % 1024);
    const positions = Array.from({ length: 100 }, (_, index) => index * 10);
    const sort = vi.spyOn(Float64Array.prototype, 'sort');
    try {
      const result = selectNumericRanks(values, new Map(), positions);
      expect(positions.map(rank => result.get(rank))).toEqual(positions);
      expect(sort).toHaveBeenCalledOnce();
    } finally { sort.mockRestore(); }
  });

  it('uses population deviations and preserves inclusive comparisons and numeric precision', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createConditionalStatisticsWorkbook());
    const format = formatsIn(sheet);
    expect(format(1, 3)).toMatchObject({ fill: { color: '#FED7AA' }, italic: true });
    expect(format(2, 3)).toEqual({ italic: true, bold: true });
    expect(format(3, 3)).toMatchObject({ fill: { color: '#FFCDD2' }, bold: true });
    for (const row of [4, 5, 6]) expect(format(row, 3)).toBeUndefined();
    expect(format(1, 6)?.fill?.color).toBe('#FFCDD2');
    expect(format(2, 6)).toBeUndefined();
    expect(format(3, 6)).toBeUndefined();
    expect(format(1, 7)).toBeUndefined();
    expect(format(2, 7)).toEqual({ bold: true });
    expect(format(3, 7)).toMatchObject({ fill: { color: '#FFCDD2' }, bold: true });
    expect(format(3, 8)).toEqual({ bold: true });
  });

  it('applies signed deviations to base above-average and Office 2010 below-average rules', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createConditionalStatisticsWorkbook());
    const format = formatsIn(sheet);
    expect(format(1, 5)).toEqual({ italic: true });
    const above = { bold: true, fill: { type: 'solid', color: '#DCFCE7' } };
    expect(format(2, 5)).toEqual({ ...above, italic: true });
    expect(format(3, 5)).toEqual(above);
    expect(format(1048576, 16384)).toMatchObject({ italic: true, bold: true, fill: { color: '#FFCDD2' } });
  });

  it('distinguishes equality and adjacent binary64 numbers at deviation cutoffs', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createDeviationCutoffWorkbook());
    const format = formatsIn(sheet);
    expect(format(2, 1)).toEqual({ italic: true });
    expect(format(2, 2)).toEqual({ bold: true });
    expect(format(3, 1)).toBeUndefined();
    expect(format(3, 2)).toBeUndefined();
    expect(format(3, 3)).toBeUndefined();
    expect(format(6, 3)?.fill?.color).toBe('#FFCDD2');
    expect(format(3, 4)?.fill?.color).toBe('#FFCDD2');
    expect(format(6, 4)).toBeUndefined();
    expect(format(1048576, 16384)).toBeUndefined();
  });

  it('refreshes a deviation cutoff when an offscreen date formula changes', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createDeviationCutoffWorkbook({ volatileCutoff: true }));
    const format = formatsIn(sheet);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2024, 0, 1));
      expect(format(1048576, 16384)).toBeUndefined();
      vi.setSystemTime(new Date(2024, 0, 2));
      expect(format(3, 1)).toEqual({ italic: true });
      expect(format(1048576, 16384)?.fill?.color).toBe('#FFCDD2');
    } finally { vi.useRealTimers(); }
  });

  it('checks exact cutoff ties in a full-grid range without scanning individual spill cells', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createWeightedDeviationCutoffWorkbook());
    const index = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      const format = conditionalFormattingWindow(sheet, 1, 15, 1, 9)!;
      expect(format(1, 1, sheet.rows[0].cells[0])?.fill?.color).toBe('#DCFCE7');
      const last = displaySpillCell(sheet, 1048576, 16384);
      expect(last?.value).toBe('2');
      expect(format(1048576, 16384, last)).toBeUndefined();
      expect(index.mock.calls.length).toBeLessThan(200);
    } finally { index.mockRestore(); }
  });

  it.each([
    ['-2147483648', '+2147483647', [-2147483648, 2147483647]],
    ['-2147483649', '2147483648', []],
    ['-1.5', '--1', []]
  ] as const)('validates signed 32-bit deviation attributes %s and %s', async (aboveDeviation, belowDeviation, expected) => {
    const { sheets: [sheet], warnings } = await loadXlsxWorkbook(await createConditionalStatisticsWorkbook({ aboveDeviation, belowDeviation }));
    const signed = sheet.conditionalRules!.flatMap(rule =>
      rule.priority >= 18 && rule.condition.type === 'aboveAverage' ? [rule.condition.deviations] : []);
    expect(signed).toEqual(expected);
    expect(warnings).toEqual(expected.length ? [] : ['Ignored 2 invalid conditional formatting rules in sheet Statistics.']);
  });

  it('counts typed values, case-insensitive text and whole-cell wildcard matches', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createConditionalStatisticsWorkbook());
    const format = formatsIn(sheet);
    for (const row of [1, 2, 3, 4, 12, 15, 1048576]) expect(format(row, 4)?.fill?.color).toBe('#FFCDD2');
    for (const row of [5, 6, 7, 8, 9, 10, 11]) expect(format(row, 4)?.fill?.color).toBe('#DCFCE7');
    for (const row of [13, 14, 16]) expect(format(row, 4)).toBeUndefined();
  });

  it('recomputes statistics for independent workbook cache copies', async () => {
    const original = await loadXlsxWorkbook(await createConditionalStatisticsWorkbook());
    const copy = clonePreviewWorkbook(original);
    copy.sheets[1].rows[0].cells[0].value = '-30';
    expect(formatsIn(copy.sheets[0])(1, 1)?.bold).toBeUndefined();
    expect(formatsIn(original.sheets[0])(1, 1)?.bold).toBe(true);
  });

  it('uses weighted spill values across overlapping rule areas and saved cells', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createSpillConditionalStatisticsWorkbook());
    const rules = sheet.conditionalRules!;
    const index = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      const stats = createRangeValueReader(sheet, rules[0].ranges, rules.map(rule => rule.condition))!();
      expect(stats).toMatchObject({ min: -10, max: 80, percentiles: new Map([[0.01, 10], [0.02, 20]]) });
      expect([...stats!.ranks.values()]).toEqual([30]);
      const weighted = [
        [-10, 1], [5, 1], [10, 2 * 1048576 - 3], [20, 16_381 * 1048576 - 3], [30, 1], [40, 1], [80, 1]
      ];
      const count = weighted.reduce((sum, [, weight]) => sum + weight, 0);
      const mean = weighted.reduce((sum, [value, weight]) => sum + value * weight, 0) / count;
      const deviation = Math.sqrt(weighted.reduce((sum, [value, weight]) => sum + (value - mean) ** 2 * weight, 0) / count);
      const { center, scale, mean: shifted, deviation: scaledDeviation } = stats!.average;
      expect((center + shifted) * scale).toBeCloseTo(mean, 10);
      expect(scaledDeviation * scale).toBeCloseTo(deviation, 10);
      expect(index.mock.calls.length).toBeLessThan(1_000);
      expect(stats!.frequency(displaySpillCell(sheet, 3, 5, sheet.rows[2].cells[0])!)).toBe(2);
      expect(stats!.frequency(sheet.rows[1].cells[0])).toBe(1);
      expect(stats!.frequency(sheet.rows[1].cells[1])).toBe(1);
      expect(stats!.frequency(sheet.rows[3].cells[0])).toBe(0);
      const fixed: ParsedCondition[] = [
        { type: 'top10', rank: 10, bottom: false, percent: false },
        { type: 'top10', rank: 10, bottom: true, percent: false }
      ];
      expect([...createRangeValueReader(sheet, rules[0].ranges, fixed)!()!.ranks.values()]).toEqual([20, 10]);
    } finally { index.mockRestore(); }
  });

  it('reads typed spill values without creating preview cells for the statistics scan', () => {
    const sheet: ParsedSheet = { id: 'spill', name: 'Spill', rowCount: 8, columnCount: 1,
      arrayFormulas: [{ firstRow: 1, lastRow: 8, firstColumn: 1, lastColumn: 1 }],
      rows: [
        { index: 1, cells: [{ ref: 'A1', row: 1, column: 1, value: '1', formula: '{1;"3";TRUE;#N/A;8;9;7;2}' }] },
        { index: 7, cells: [{ ref: 'A7', row: 7, column: 1, value: '-4' }] },
        { index: 8, cells: [{ ref: 'A8', row: 8, column: 1, value: '', missingValue: true }] }
      ] };
    const write = vi.spyOn(WorksheetValueCell.prototype, 'value', 'set');
    try {
      const found: unknown[] = [];
      expect(forEachWorksheetRangeValue(sheet, sheet.arrayFormulas![0], (value, weight) => found.push([value, weight]))).toBe(true);
      expect(found).toEqual([[1, 1], ['3', 1], [true, 1], [8, 1], [9, 1], [-4, 1], [2, 1]]);
      expect(write.mock.calls).toHaveLength(0);
      expect(displaySpillCell(sheet, 4, 1)).toMatchObject({ ref: 'A4', value: '#N/A', valueType: 'error' });
      expect(displaySpillCell(sheet, 6, 1)?.value).toBe('9');
    } finally { write.mockRestore(); }
  });

  it('refreshes a repeated date value when its spill anchor has a saved cache', () => {
    const sheet: ParsedSheet = { id: 'clock', name: 'Clock', rowCount: 1048576, columnCount: 2,
      rows: [{ index: 1, cells: [{ ref: 'A1', row: 1, column: 1, value: '1', formula: 'B:B+TODAY()' }] }],
      arrayFormulas: [{ firstRow: 1, lastRow: 1048576, firstColumn: 1, lastColumn: 1 }] };
    const read = createRangeValueReader(sheet, [{ firstRow: 1, lastRow: 1048576, firstColumn: 1, lastColumn: 1 }],
      [{ type: 'colorScale', colors: ['#000000', '#FFFFFF'], thresholds: [{ type: 'min' }, { type: 'max' }] }])!;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2024, 0, 1));
      expect(withFormulaTime(sheet, read)).toMatchObject({ min: 1, max: 45292 });
      vi.setSystemTime(new Date(2024, 0, 2));
      expect(withFormulaTime(sheet, read)).toMatchObject({ min: 1, max: 45293 });
    } finally { vi.useRealTimers(); }
  });

  it('keeps the scan limit on generated values that vary by position', () => {
    const sheet: ParsedSheet = { id: 'sequence', name: 'Sequence', rowCount: 1048576, columnCount: 1,
      rows: [{ index: 1, cells: [{ ref: 'A1', row: 1, column: 1, value: '1', formula: 'SEQUENCE(1048576)' }] }],
      arrayFormulas: [{ firstRow: 1, lastRow: 1048576, firstColumn: 1, lastColumn: 1 }] };
    const read = (firstRow: number, lastRow: number) => createRangeValueReader(sheet,
      [{ firstRow, lastRow, firstColumn: 1, lastColumn: 1 }],
      [{ type: 'colorScale', colors: ['#000000', '#FFFFFF'], thresholds: [{ type: 'min' }, { type: 'max' }] }])!();
    expect(read(1, 1048576)).toBeUndefined();
    expect(read(1048574, 1048576)).toMatchObject({ min: 1048574, max: 1048576 });
  });
});
