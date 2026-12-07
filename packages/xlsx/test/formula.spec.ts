import { openZipArchive } from '@filens/core';
import { XMLParser } from 'fast-xml-parser';
import { describe, expect, it, vi } from 'vitest';
import { WorksheetCellIndex } from '../src/cell-index';
import { displaySpillCell, evaluateWorksheetFormula, registerWorkbookFormulas } from '../src/cell-value';
import { formulaClock, withFormulaTime } from '../src/formula-clock';
import { loadXlsxWorkbook, readXlsxWorkbook, resolveCellValue } from '../src/parser';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import type { ParsedCell, ParsedSheet } from '../src/types';
import { createFormulaWorkbook } from './fixtures/formula-workbook.mjs';
import { createCriteriaFormulaWorkbook } from './fixtures/criteria-formula-workbook.mjs';
import { createDatabaseFormulaWorkbook } from './fixtures/database-formula-workbook.mjs';
import { createEuroConvertWorkbook, createFinanceFormulaWorkbook } from './fixtures/finance-formula-workbook.mjs';
import { createLookupFormulaWorkbook } from './fixtures/lookup-formula-workbook.mjs';
import { createExternalReferenceWorkbook } from './fixtures/external-reference-workbook.mjs';
import { createCellFormatWorkbook, createCellStyleInformationWorkbook, createCellValueInformationWorkbook, createCellWidthWorkbook } from './fixtures/sheet-info-workbook.mjs';
import { createDateFormulaWorkbook } from './fixtures/date-formula-workbook.mjs';
import { createByteTextWorkbook, createFilterXmlWorkbook, createLegacyCharacterWorkbook, createNumberToTextWorkbook, createPhoneticWorkbook, createTextFormulaWorkbook, createTextWidthWorkbook, createUnicodeFormulaWorkbook, createUrlFormulaWorkbook } from './fixtures/text-formula-workbook.mjs';
import { createStructuredReferenceWorkbook } from './fixtures/structured-reference-workbook.mjs';
import { createSumProductWorkbook } from './fixtures/sum-product-workbook.mjs';
import { createAggregateWorkbook, createForecastTimelineWorkbook, createModeWorkbook, createPercentileWorkbook, createRankingWorkbook, createStatisticalFormulaWorkbook } from './fixtures/aggregate-workbook.mjs';
import { createLetWorkbook } from './fixtures/let-workbook.mjs';
import { createArraySelectionWorkbook } from './fixtures/array-selection-workbook.mjs';
import { createPivotQueryWorkbook, createPivotSheetSelectionWorkbook } from './fixtures/pivot-query-workbook.mjs';

function sheet(values: string[], formula: string) {
  const result: ParsedCell = { ref: 'B1', row: 1, column: 2, value: '', formula, needsCalculation: true };
  const model: ParsedSheet = {
    id: 'sum', name: 'Sum', columnCount: 2, rowCount: values.length,
    rows: values.map((value, index) => ({ index: index + 1, cells: [{ ref: `A${index + 1}`, row: index + 1, column: 1, value }] }))
  };
  model.rows[0].cells.push(result);
  return { model, result };
}

it.each([
  ['getBin2Hex("1111")', 'F'], ['getMround(-17,-5)', '-15'], ['getDollarDe(1.02,16)', '1.125'],
  ['getImReal("5-2i")', '5'], ['getRandBetween(2,2)', '2'], ['getErfc(#N/A)', '#N/A'],
  ['getSUM(1,2)', '=com.sun.star.sheet.addin.Analysis.getSUM(1,2)']
])('recalculates the saved Analysis add-in function %s', (stored, expected) => {
  const { model, result } = sheet(['1'], `com.sun.star.sheet.addin.Analysis.${stored}`);
  expect(resolveCellValue(model, result)).toBe(expected);
});

it.each([[0, 0], [40_000, 0], [0, 40_000], [40_000, 40_000]])('batches GETPIVOTDATA cache dictionaries (%s shared, %s grouped)', async (cacheItems, groupedItems) => {
  const source = await createPivotQueryWorkbook({ cacheItems, groupedItems });
  const zipEntries = await openZipArchive(source);
  const records = vi.spyOn(zipEntries.get('xl/pivotCache/pivotCacheRecords1.xml')!, 'text');
  const entry = zipEntries.get('xl/pivotCache/pivotCacheDefinition1.xml')!;
  const cache = vi.spyOn(entry, 'text');
  const chunks = cacheItems || groupedItems ? vi.spyOn(entry, 'chunks') : undefined;
  const parser = vi.spyOn(XMLParser.prototype, 'parse');
  let largest = 0;
  const workbook = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, {}).finally(() => {
    for (const [xml] of parser.mock.calls) {
      if (typeof xml === 'string' && xml.includes('<p:pivotCacheDefinition')) largest = Math.max(largest, xml.length);
    }
    parser.mockRestore();
  });
  expect(cache).toHaveBeenCalledTimes(chunks ? 0 : 1);
  if (chunks) expect(chunks).toHaveBeenCalledTimes(1);
  expect(largest).toBeGreaterThan(0);
  expect(largest).toBeLessThanOrEqual(512 * 1024 + 1024);
  expect(records).not.toHaveBeenCalled();
  for (const { sheets: [report] } of [clonePreviewWorkbook(workbook), workbook]) {
    const index = new WorksheetCellIndex(report);
    const read = (row: number, column: number) => {
      const cell = index.get(row, column);
      if (cell) return resolveCellValue(report, cell);
      return displaySpillCell(report, row, column, cell)?.value;
    };
    expect(Array.from({ length: 11 }, (_, i) => read(1, i + 1))).toEqual([
      '63', '33', '10', '#N/A', '63', '#REF!', '#REF!', '5', '60', '#REF!', '997'
    ]);
    expect([read(2, 1), read(2, 2), read(3, 1), read(4, 1), read(1048576, 16384)]).toEqual(['10', '20', '30', '30', '7']);
    expect(index.get(1, 4)?.valueType).toBe('error');
  }
});

it.each([false, true])('reads large PivotTable field and axis items with buffered fallback: %s', async pivotComment => {
  const source = await createPivotQueryWorkbook({ pivotRows: 40_000, pivotComment });
  const zipEntries = await openZipArchive(source);
  const entry = zipEntries.get('xl/pivotTables/pivotTable2.xml')!;
  const text = vi.spyOn(entry, 'text');
  const chunks = vi.spyOn(entry, 'chunks');
  const parser = vi.spyOn(XMLParser.prototype, 'parse');
  let largest = 0, groupParses = 0;
  const workbook = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, {}).finally(() => {
    for (const [xml] of parser.mock.calls) {
      if (typeof xml === 'string' && xml.includes('<pivotTableDefinition')) {
        largest = Math.max(largest, xml.length);
        groupParses++;
      }
    }
    parser.mockRestore();
  });
  expect(chunks).toHaveBeenCalledTimes(1);
  expect(text).toHaveBeenCalledTimes(pivotComment ? 1 : 0);
  if (!pivotComment) {
    expect(groupParses).toBeGreaterThan(3);
    expect(largest).toBeLessThanOrEqual(512 * 1024 + 1024);
  }
  const [report] = workbook.sheets;
  const index = new WorksheetCellIndex(report);
  expect([8, 9, 12].map(column => resolveCellValue(report, index.get(1, column)!))).toEqual(['5', '60', '81']);
  expect(resolveCellValue(report, index.get(1048576, 16384)!)).toBe('7');
});

it.each([
  ['direct', true], ['direct', false], ['name', true], ['dynamic', true]
] as const)('selects PivotTable sheets for a %s anchor with preview %s', async (anchor, preview) => {
  const source = await createPivotSheetSelectionWorkbook({ anchor });
  const zipEntries = await openZipArchive(source);
  const archiveParts = [
    'xl/worksheets/_rels/sheet3.xml.rels', 'xl/pivotTables/pivotTable3.xml', 'xl/pivotCache/pivotCacheDefinition2.xml'
  ].map(path => vi.spyOn(zipEntries.get(path)!, 'text'));
  const workbook = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, preview ? {} : undefined);
  for (const read of archiveParts) expect(read).toHaveBeenCalledTimes(preview && anchor === 'direct' ? 0 : 1);
  const [report, pivot] = workbook.sheets;
  expect(resolveCellValue(report, report.rows[0].cells[0])).toBe(anchor === 'direct' ? '63' : '83');
  expect(resolveCellValue(pivot, new WorksheetCellIndex(pivot).get(10, 1)!)).toBe('63');
});

it.each([
  ['direct', false, '63'], ['direct', true, '63'], ['spanning', false, '#REF!'], ['shared', false, '63']
] as const)('selects PivotTables by range for a %s anchor with a large definition %s', async (anchor, large, value) => {
  const source = await createPivotSheetSelectionWorkbook({ anchor, sameSheet: true, archiveItems: large ? 40_000 : 0 });
  const zipEntries = await openZipArchive(source);
  const table = zipEntries.get('xl/pivotTables/pivotTable3.xml')!;
  const text = vi.spyOn(table, 'text');
  const chunks = large ? vi.spyOn(table, 'chunks') : undefined;
  const cache = vi.spyOn(zipEntries.get('xl/pivotCache/pivotCacheDefinition2.xml')!, 'text');
  const workbook = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, {});
  expect(text).toHaveBeenCalledTimes(large ? 0 : 1);
  if (chunks) expect(chunks).toHaveBeenCalledTimes(1);
  expect(cache).toHaveBeenCalledTimes(anchor === 'direct' ? 0 : 1);
  const [report, pivot] = workbook.sheets;
  const index = new WorksheetCellIndex(report);
  expect(resolveCellValue(report, index.get(1, 1)!)).toBe(value);
  const tables = pivot.pivotTables?.map(({ firstRow, firstColumn }) => [firstRow, firstColumn]);
  expect(tables).toEqual(anchor === 'direct' ? [[3, 1], [12, 1]]
    : anchor === 'spanning' ? [[3, 1], [3, 7]] : [[3, 1], [12, 1], [3, 7]]);
  if (anchor === 'direct') expect([3, 4].map(column => resolveCellValue(report, index.get(1, column)!))).toEqual(['60', '#REF!']);
  if (anchor === 'shared') expect(resolveCellValue(report, index.get(10, 1)!)).toBe('60');
});

describe('ETS timeline formulas', () => {
  it('reads a shared history once per render and refreshes each forecast with the clock', () => {
    const { model: history } = sheet(['', '', '', ''], '');
    history.name = 'History';
    history.rows[0].cells.pop();
    for (const { index, cells } of history.rows) {
      Object.assign(cells[0], { formula: `DAY(TODAY())*${index * 2}`, needsCalculation: true });
      cells.push({ ref: `B${index}`, row: index, column: 2, value: String(index) });
    }
    const args = 'History!A1:A4,History!B1:B4,0';
    const { model: summary, result } = sheet(['', ''], `FORECAST.ETS(6,${args})`);
    const second = { ...result, ref: 'B2', row: 2, formula: `FORECAST.ETS(7,${args})` };
    summary.rows[1].cells.push(second);
    registerWorkbookFormulas({ sheets: [summary, history] });
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    const historyReads = () => get.mock.calls.filter(([row, column]) => row === 4 && column === 2).length;
    const forecasts = () => withFormulaTime(summary, () => [result, second].map(cell => resolveCellValue(summary, cell)));
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2025, 0, 1, 12));
      expect(forecasts()).toEqual(['12', '14']);
      expect(historyReads()).toBe(1);
      vi.setSystemTime(new Date(2025, 0, 2, 12));
      expect(forecasts()).toEqual(['24', '28']);
      expect(historyReads()).toBe(2);
      formulaClock(summary).time = Date.now();
      for (const { index, cells } of history.rows) {
        Object.assign(cells[0], { formula: `DAY(TODAY())*${index * 3}`, needsCalculation: true });
      }
      result.needsCalculation = second.needsCalculation = true;
      expect(forecasts()).toEqual(['36', '42']);
      expect(historyReads()).toBe(3);
    } finally { vi.useRealTimers(); get.mockRestore(); }
  });

  it('recalculates sorted cross-sheet history and preserves saved values', async () => {
    const [summary] = (await loadXlsxWorkbook(await createForecastTimelineWorkbook())).sheets;
    expect(summary.rows[0].cells.map(cell => [resolveCellValue(summary, cell), cell.valueType])).toEqual([
      ['3', undefined], ['2', undefined], ['#N/A', 'error'], ['#NUM!', 'error'], ['#N/A', 'error'], ['997', undefined]
    ]);
    const index = new WorksheetCellIndex(summary);
    const read = (row: number, column: number) => {
      const source = index.get(row, column);
      if (source) resolveCellValue(summary, source);
      const cell = displaySpillCell(summary, row, column, source)!;
      return [cell.value, cell.valueType];
    };
    expect([1, 2, 3, 4].map(column => read(2, column)))
      .toEqual([['3', undefined], ['3', undefined], ['#NUM!', 'error'], ['#REF!', 'error']]);
    expect([1, 2, 3, 4, 5].map(column => read(3, column)))
      .toEqual([['15', undefined], ['12', undefined], ['#REF!', 'error'], ['0', undefined], ['0', undefined]]);
    expect(read(1048576, 16383)).toEqual(['12', undefined]);
    expect(read(1048576, 16384)).toEqual(['3', undefined]);
  });

  it.each([
    ['FORECAST.ETS.SEASONALITY({1,3,2,1,3,2},{1,2,3,4,5,6})', '3'],
    ['FORECAST.ETS.SEASONALITY({10,11,12,10,12,10,11,12,10,11,12,10},{1,2,3,4,6,7,8,9,10,11,12,13})', '3'],
    ['FORECAST.ETS.SEASONALITY({10,11,12,10,12,10,11,12,10,11,12,10},{1,2,3,4,6,7,8,9,10,11,12,13},0)', '0'],
    ['FORECAST.ETS.SEASONALITY({3,3,1,2,3,2,1,3,2,1},{3,7,5,6,7,8,1,3,4,9},1)', '0'],
    ['FORECAST.ETS.SEASONALITY({2,5,3,1,5,3,1},{1,2,3,1,5,6,4},1,6)', '3'],
    ['FORECAST.ETS.SEASONALITY({6,8,5,6,8,5},DATE(2024,{1,2,3,4,5,6},1))', '3'],
    ['FORECAST.ETS.SEASONALITY({1,2,3,4},{1,2,3,4})', '0'],
    ['FORECAST.ETS.SEASONALITY({0,0.1,0.2,0.3,0.4,0.5},{1,2,3,4,5,6})', '0'],
    ['FORECAST.ETS.SEASONALITY({1,2,3},{1,1,1})', '#NUM!'],
    ['FORECAST.ETS.SEASONALITY({1,2,3},{0.1,0.2,0.35})', '#NUM!'],
    ['FORECAST.ETS.SEASONALITY({1,2,3},{1,2,3},2)', '#NUM!'],
    ['FORECAST.ETS.SEASONALITY({1,2,3},{1,2,3},1,8)', '#NUM!'],
    ['ROUND(FORECAST.ETS.STAT({2,4,6},{0.1,0.2,0.3},8),12)', '0.1'],
    ['ROUND(FORECAST.ETS.STAT(SEQUENCE(250),SEQUENCE(250,1,44700,1/24),8)*24,12)', '1'],
    ['FORECAST.ETS.STAT({2,4,6},{10,20,30},0)', '#NUM!'],
    ['FORECAST.ETS.STAT({2,4,6},{10,20,30},8,8761)', '#NUM!']
  ])('evaluates %s as %s', (formula, expected) => {
    const { model, result } = sheet([''], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([
    ['FORECAST.ETS(10,{3,3,1,2,3,2,1,3,2,1},{3,7,5,6,7,8,1,3,4,9},4)', '2'],
    ['FORECAST.ETS(100,{3,3,1,2,3,2,1,3,2,1},{3,7,5,6,7,8,1,3,4,9},4)', '2'],
    ['ROUND(FORECAST.ETS(0.7,{3,3,1,2,3,2,1,3,2,1},{3,7,5,6,7,8,1,3,4,9},4),12)', '0.7'],
    ['FORECAST.ETS(0,{3,3,1,2,3,2,1,3,2,1},{3,7,5,6,7,8,1,3,4,9},4)', '#NUM!'],
    ['FORECAST.ETS(6.5,{4,7,10,13},{1,2,3,4},0)', '20.5'],
    ['FORECAST.ETS(8,{4,1,7,7,4,10},{1,2,3,4,5,6},3)', '7'],
    ['FORECAST.ETS(DATE(2024,8,31),{4,1,7,7,4,10},EOMONTH(DATE(2024,1,1),{0,1,2,3,4,5}),3)', '7'],
    ['FORECAST.ETS.CONFINT(50,{3,3,1,2,3,2,1,3,2,1},{3,7,5,6,7,8,1,3,4,9},0.95,4)', '0'],
    ['FORECAST.ETS.CONFINT(50,{3,3,1,2,3,2,1,3,2,1},{3,7,5,6,7,8,1,3,4,9},1,4)', '#NUM!'],
    ['FORECAST.ETS.CONFINT(5,{3,3,1,2,3,2,1,3,2,1},{3,7,5,6,7,8,1,3,4,9},0.95,4)', '#NUM!'],
    ['FORECAST.ETS.STAT({4,1,7,7,4,10},{1,2,3,4,5,6},4,3)', '0'],
    ['FORECAST.ETS.STAT({4,1,7,7,4,10},{1,2,3,4,5,6},7,3)', '0'],
    ['FORECAST.ETS(NA(),{2,4,6},{1,2,3},0)', '#N/A']
  ])('projects exact series with %s as %s', (formula, expected) => {
    const { model, result } = sheet([''], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

it('recalculates from saved external values without exposing linked sheets as tabs', async () => {
  const workbook = await loadXlsxWorkbook(await createExternalReferenceWorkbook());
  for (const model of [workbook, clonePreviewWorkbook(workbook)]) {
    expect(model.sheets.map(sheet => sheet.name)).toEqual(['Summary', 'Data']);
    const [summary] = model.sheets;
    const index = new WorksheetCellIndex(summary);
    const read = (row: number, column: number) => {
      const cell = index.get(row, column)!;
      return [resolveCellValue(summary, cell), cell.valueType];
    };
    expect(summary.rows[0].cells.map(cell => read(1, cell.column))).toEqual([
      ['22', undefined], ['TRUE', 'boolean'], ['Saved & 中', 'text'], ['7', undefined],
      ['#N/A', 'error'], ['#REF!', 'error'], ['999', undefined], ['2', undefined]
    ]);
    expect([2, 3, 4].map(row => read(row, 1))).toEqual([['2', undefined], ['0', undefined], ['5', undefined]]);
    expect(read(2, 2)).toEqual(['#SPILL!', 'error']);
    expect(summary.rows[4].cells.map(cell => read(5, cell.column))).toEqual([
      ['7', undefined], ['TRUE', 'boolean'], ['#NAME?', 'error'], ['#VALUE!', 'error'], ['#VALUE!', 'error'], ['#REF!', 'error'], ['#VALUE!', 'error']
    ]);
    expect(read(1048576, 16384)).toEqual(['84', undefined]);
  }
});

it('reads CELL number-format properties from the reference without calculating its value', async () => {
  const workbook = await loadXlsxWorkbook(await createCellFormatWorkbook());
  for (const model of [workbook, clonePreviewWorkbook(workbook)]) {
    const [summary, formats] = model.sheets;
    const index = new WorksheetCellIndex(summary);
    const results = (row: number) => Array.from({ length: 6 }, (_, column) => resolveCellValue(summary, index.get(row, column + 1)!));
    expect(results(1)).toEqual(['C0-', 'F3()', 'P2-', 'S3', 'D5', ',4']);
    expect(results(2)).toEqual(['C0-', 'F3()', '1', '1', '0', '0']);
    expect(results(3)).toEqual(['F3()', 'D5', 'G', 'C0-', '99', '#VALUE!']);
    expect(resolveCellValue(summary, index.get(3, 7)!)).toBe('G');
    expect(resolveCellValue(summary, index.get(1048576, 16384)!)).toBe('P2-');
    expect(formats.rows[0].cells.find(cell => cell.ref === 'G1')?.needsCalculation).toBe(true);
  }
});

it('uses the upper-left reference for CELL coordinates, contents and source types', async () => {
  const workbook = await loadXlsxWorkbook(await createCellValueInformationWorkbook());
  for (const model of [workbook, clonePreviewWorkbook(workbook)]) {
    const [summary, source] = model.sheets;
    const index = new WorksheetCellIndex(summary);
    const results = (row: number, columns: number) => Array.from({ length: columns }, (_, column) => {
      const cell = index.get(row, column + 1)!;
      return [resolveCellValue(summary, cell), cell.valueType];
    });
    expect(results(2, 7)).toEqual(['l', 'v', 'v', 'v', 'b', 'v', 'v'].map(value => [value, 'text']));
    expect(source.rows[0].cells.find(cell => cell.ref === 'F1')?.needsCalculation).toBe(true);
    expect(results(1, 7)).toEqual([
      ['1048576', undefined], ['16384', undefined], ['SKU-007', 'text'], ['12.5', undefined],
      ['TRUE', 'boolean'], ['#N/A', 'error'], ['0', undefined]
    ]);
    expect(results(3, 6)).toEqual([
      ['Formula text', 'text'], ['Tail', 'text'], ['#REF!', 'error'], ['#VALUE!', 'error'], ['99', undefined], ['b', 'text']
    ]);
    expect(results(4, 4)).toEqual([['v', 'text'], ['Beta', 'text'], ['b', 'text'], ['v', 'text']]);
    expect(resolveCellValue(summary, index.get(1048576, 16384)!)).toBe('42');
  }
});

it('reads saved column widths as CELL scalars, array results and dependent spills', async () => {
  const source = await createCellWidthWorkbook();
  const workbook = await loadXlsxWorkbook(source);
  for (const { sheets: [summary, widths] } of [workbook, clonePreviewWorkbook(await readXlsxWorkbook(source, undefined, {}))]) {
    const index = new WorksheetCellIndex(summary);
    const read = (row: number, column: number) => {
      const cell = index.get(row, column);
      return resolveCellValue(summary, displaySpillCell(summary, row, column, cell) ?? cell!);
    };
    expect([1, 2, 3, 4, 5, 6].map(column => read(1, column))).toEqual(['16', '8', '8', '0', '0', '1']);
    expect([1, 2, 3, 4, 5, 6].map(column => read(2, column))).toEqual(['FALSE', 'TRUE', '12', 'FALSE', '#REF!', '99']);
    expect([1, 2, 3, 5, 6].map(column => read(3, column))).toEqual(['12', 'FALSE', 'FALSE', '8', 'TRUE']);
    expect(displaySpillCell(summary, 3, 2)?.valueType).toBe('boolean');
    expect(read(1048576, 16384)).toBe('22');
    expect(widths.rows[0].cells[0].needsCalculation).toBe(true);
  }
});

it('recalculates CELL label prefixes and lock flags from saved styles without evaluating the target formula', async () => {
  const workbook = await loadXlsxWorkbook(await createCellStyleInformationWorkbook());
  for (const model of [workbook, clonePreviewWorkbook(workbook)]) {
    const [summary, source] = model.sheets;
    const index = new WorksheetCellIndex(summary);
    const read = (row: number, column: number) => {
      const cell = index.get(row, column)!;
      return [resolveCellValue(summary, cell), cell.valueType];
    };
    expect(summary.rows[0].cells.map(cell => read(1, cell.column)))
      .toEqual(['^', '"', '\\', '', "'", '', '', ''].map(value => [value, 'text']));
    expect(summary.rows[1].cells.map(cell => read(2, cell.column)))
      .toEqual(['1', '0', '0', '1', '1', '0', '1', '0', '0', '1'].map(value => [value, undefined]));
    expect(summary.rows[2].cells.map(cell => read(3, cell.column)))
      .toEqual([['"', 'text'], ['#VALUE!', 'error'], ['#REF!', 'error'], ['99', undefined], ['0', undefined]]);
    expect(read(1048576, 16383)).toEqual(["'", 'text']);
    expect(read(1048576, 16384)).toEqual(['0', undefined]);
    const sourceIndex = new WorksheetCellIndex(source);
    for (const [row, column] of [[1, 6], [1, 7], [2, 5]]) expect(sourceIndex.get(row, column)?.needsCalculation).toBe(true);
  }
});

describe('Bessel formulas', () => {
  it.each([
    ['BESSELI(-3,3.9)', -0.9597536294960081],
    ['BESSELJ("100",100)', 0.09636667329586157],
    ['BESSELJ(10000000,2)', 8.683739602176509e-5],
    ['BESSELK(1000,900)', 2.5583713223788183e-270],
    ['BESSELI(1000,900)', 1.4526705030016937e266],
    ['BESSELY(2.3,2)', -0.4726168606909051],
    ['BESSELJ(0,10000000)', 0],
    ['BESSELK(10000000,2)', 0],
    ['BESSELI(A2,0)', 1],
    ['SUM(_xlfn.MAP({0;2},_xlfn.LAMBDA(_xlpm.x,BESSELJ(_xlpm.x,0))))', 1.2238907791412357]
  ] as const)('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', ''], formula);
    expect(Math.abs(Number(resolveCellValue(model, result)) - expected)).toBeLessThanOrEqual(1e-10 * Math.abs(expected));
    expect(result.valueType).toBeUndefined();
  });

  it.each([
    ['BESSELI(1,-0.5)', '#NUM!'],
    ['BESSELJ(TRUE,0)', '#VALUE!'],
    ['BESSELY(0,0)', '#NUM!'],
    ['BESSELK(-1,0)', '#NUM!'],
    ['BESSELI(10000000,2)', '#NUM!'],
    ['BESSELK(1,#REF!)', '#REF!'],
    ['BESSELJ("x",#REF!)', '#VALUE!'],
    ['BESSELJ(1,)', '#VALUE!']
  ])('preserves the typed error for %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe('error');
  });
});

describe('quotients and power series', () => {
  it.each([
    ['QUOTIENT(5,2)', '2'],
    ['QUOTIENT(4.5,3.1)', '1'],
    ['QUOTIENT(-10,3)', '-3'],
    ['QUOTIENT(0.3,0.1)', '3'],
    ['QUOTIENT(1,0)', '#DIV/0!'],
    ['QUOTIENT("word",2)', '#VALUE!'],
    ['ROUND(SERIESSUM(PI()/4,0,2,{1;-0.5;0.0416666666666667;-0.00138888888888889}),6)', '0.707103'],
    ['SERIESSUM(2,0,1,A1:A3)', '13'],
    ['SERIESSUM(2,0,1,{1,2;3,4})', '49'],
    ['SERIESSUM(-2,0,1,{1;2;3})', '9'],
    ['SERIESSUM(0,2,1,A1:A3)', '0'],
    ['SERIESSUM(2,1,1,NA())', '#N/A'],
    ['SERIESSUM(2,1,1,{1;"text"})', '#VALUE!'],
    ['SUM(QUOTIENT({5;-10},2))', '-3'],
    ['SUM(SERIESSUM({1;2},0,1,A1:A3))', '17'],
    ['SERIESSUM(1,0,1,SEQUENCE(1048576,16384,2,0))', String(1_048_576 * 16_384 * 2)],
    ['SERIESSUM(-1,0,1,SEQUENCE(1048576,16384,2,0))', '0']
  ])('evaluates %s with its saved arguments', (formula, expected) => {
    const { model, result } = sheet(['1', '', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : undefined);
  });

  it('preserves coefficient positions in a sparse reference through the last worksheet cell', () => {
    const { model, result } = sheet(['0'], 'ROUND(SERIESSUM(1.000000001,0,1,C1:XFD1048576),8)');
    model.rowCount = 1_048_576;
    model.columnCount = 16_384;
    model.rows.push({ index: model.rowCount, cells: [
      { ref: 'XFD1048576', row: model.rowCount, column: model.columnCount, value: '1' }
    ] });
    const pointReads = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      expect(Number(resolveCellValue(model, result))).toBeCloseTo(1.000000001 ** (1_048_576 * 16_382 - 1), 6);
      expect(pointReads.mock.calls.length).toBeLessThan(100);
    } finally {
      pointReads.mockRestore();
    }
  });
});

describe('URL encoding formulas', () => {
  it.each([
    ['ENCODEURL("AZaz09-._~")', 'AZaz09-._~', 'text'],
    ['ENCODEURL("!#$%&\'()*+,/:;=?@[]")', '%21%23%24%25%26%27%28%29%2A%2B%2C%2F%3A%3B%3D%3F%40%5B%5D', 'text'],
    ['_xlfn.ENCODEURL("😀 中文 café")', '%F0%9F%98%80%20%E4%B8%AD%E6%96%87%20caf%C3%A9', 'text'],
    ['ENCODEURL("sheet%20name")', 'sheet%2520name', 'text'],
    ['ENCODEURL(D1)', '', 'text'],
    ['ENCODEURL(TRUE)', 'TRUE', 'text'],
    ['ENCODEURL(10)', '10', 'text'],
    ['ENCODEURL()', '#VALUE!', 'error'],
    ['ENCODEURL("text",2)', '#VALUE!', 'error'],
    ['ENCODEURL(NA())', '#N/A', 'error'],
    ['ENCODEURL("\ud800")', '#VALUE!', 'error'],
    ['LEN(ENCODEURL(REPT("!",10922)&"x"))', '32767', undefined],
    ['ENCODEURL(REPT("!",10923))', '#VALUE!', 'error']
  ] as const)('recalculates %s with a typed result', (formula, expected, type) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });

  it('rejects oversized source text before invoking the URL encoder', () => {
    const { model, result } = sheet(['あ'.repeat(32768)], 'ENCODEURL(A1)');
    model.rows[0].cells[0].valueType = 'text';
    const encode = vi.spyOn(globalThis, 'encodeURIComponent');
    try {
      expect(resolveCellValue(model, result)).toBe('#VALUE!');
      expect(encode.mock.calls).toHaveLength(0);
    } finally { encode.mockRestore(); }
  });

  it('recalculates shared and declared array formulas through the last Excel row', async () => {
    const { sheets: [model] } = await loadXlsxWorkbook(await createUrlFormulaWorkbook());
    const [first, second, last] = model.rows;
    expect(first.cells.map(cell => resolveCellValue(model, cell))).toEqual([
      'North%20%26%20caf%C3%A9', 'North%20%26%20caf%C3%A9',
      'http%3A%2F%2Fcontoso.sharepoint.com%2FFinance%2FProfit%20and%20Loss%20Statement.xlsx', 'Saved%20result'
    ]);
    expect(resolveCellValue(model, second.cells[0])).toBe('%E6%9D%B1%E4%BA%AC%2F%F0%9F%98%80');
    expect(displaySpillCell(model, 2, 2)?.value).toBe('%E6%9D%B1%E4%BA%AC%2F%F0%9F%98%80');
    expect(displaySpillCell(model, 3, 2)).toMatchObject({ value: '#N/A', valueType: 'error' });
    const pointReads = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      expect(last.cells.map(cell => resolveCellValue(model, cell))).toEqual(['A%2BB%20%231', 'Open encoded link']);
      expect(pointReads.mock.calls.length).toBeLessThan(100);
    } finally { pointReads.mockRestore(); }
  });
});

describe('legacy character code pages', () => {
  it.each([
    ['CHAR(128)', '€', 'text'], ['CODE("€tail")', '128', undefined],
    ['CODE("ÿ")', '255', undefined], ['CODE(CHAR(129))', '129', undefined],
    ['CODE(2.3)', '50', undefined], ['CODE(TRUE)', '84', undefined],
    ['CODE("一")', '63', undefined], ['CODE("")', '#VALUE!', 'error'],
    ['CODE(D1)', '#VALUE!', 'error'], ['CODE(NA())', '#N/A', 'error']
  ] as const)('recalculates %s under the default Windows profile', (formula, expected, type) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });

  it.each([
    ['Microsoft Macintosh Excel', 'Ä', 'Ç', '219', true],
    ['Microsoft Excel', '€', '‚', '128', undefined],
    [undefined, '€', '‚', '128', undefined]
  ] as const)('uses the application marker %s for shared, declared and cross-sheet formulas', async (application, upper, lower, euro, mac) => {
    const bytes = await createLegacyCharacterWorkbook(application);
    const workbook = await loadXlsxWorkbook(bytes);
    const preview = await readXlsxWorkbook(bytes, { descriptor: { source: bytes } }, { onSheet() {} });
    for (const { sheets: [model] } of [workbook, clonePreviewWorkbook(workbook), preview]) {
      expect(model.macRomanText).toBe(mac);
      const [base, shared, follower, last] = model.rows;
      expect(base.cells.map(cell => resolveCellValue(model, cell))).toEqual([upper, euro, '157']);
      expect(resolveCellValue(model, shared.cells[0])).toBe(lower);
      expect(resolveCellValue(model, follower.cells[0])).toBe(upper);
      for (const [row, expected] of [[2, [upper, lower, '#VALUE!']], [3, [euro, '90', '#N/A']]] as const) {
        expect([2, 3, 4].map(column => displaySpillCell(model, row, column)?.value)).toEqual(expected);
      }
      expect(last.cells.map(cell => resolveCellValue(model, cell))).toEqual(['130', lower]);
    }
  });

  it('retains formula preview when the optional application properties cannot be read', async () => {
    const bytes = await createLegacyCharacterWorkbook('Microsoft Macintosh Excel');
    const entries = await openZipArchive(bytes);
    const application = entries.get('docProps/app.xml')!;
    application.bytes = async () => { throw new Error('Damaged application properties'); };
    const { sheets: [model] } = await loadXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries: entries });
    expect(model.macRomanText).toBeUndefined();
    expect(resolveCellValue(model, model.rows[0].cells[0])).toBe('€');
  });
});

describe('Japanese width formulas', () => {
  it.each([
    ['ASC("Ａｂ３　ガッツポーズ漢字😀")', 'Ab3　ｶﾞｯﾂﾎﾟｰｽﾞ漢字😀', 'text'],
    ['ASC("―‘’”￥「。」、カ゛")', 'ｰ`\'"\\｢｡｣､ｶﾞ', 'text'],
    ['ASC("ヴヷヸヹヺヾ")', 'ｳﾞﾜﾞヰﾞヱﾞｦﾞヾ', 'text'],
    ['ASC("Ée\u0301㍿①あが")', 'Ée\u0301㍿①あが', 'text'],
    ['DBCS("A1 ｶﾞｯﾂﾎﾟｰｽﾞ漢字😀")', 'Ａ１ ガッツポーズ漢字😀', 'text'],
    ['JIS("ｳﾞﾜﾞｦﾞﾞﾟ")', 'ウ゛ヷヺ゛゜', 'text'],
    ['JIS(TRUE)', 'ＴＲＵＥ', 'text'],
    ['ASC(157)', '157', 'text'],
    ['ASC(D1)', '', 'text'],
    ['ASC("")', '', 'text'],
    ['DBCS(#N/A)', '#N/A', 'error'],
    ['DBCS()', '#VALUE!', 'error'],
    ['ASC("ａ","ｂ")', '#VALUE!', 'error'],
    ['ASC(REPT("ガ",16384))', '#VALUE!', 'error']
  ] as const)('recalculates %s', (formula, expected, type) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });

  it('recalculates shared, array and cross-sheet formulas and retains a saved result', async () => {
    const { sheets: [model] } = await loadXlsxWorkbook(await createTextWidthWorkbook());
    const [first, shared, final] = model.rows;
    expect(first.cells.map(cell => resolveCellValue(model, cell))).toEqual(['ABC3 ｶﾞｯﾂﾎﾟｰｽﾞ', 'Ａ１ ガッツポーズ', 'ウ゛', 'Saved Ａ']);
    expect(resolveCellValue(model, shared.cells[0])).toBe('ｰ｢ｶﾞ｣｡');
    expect([2, 3, 4].map(column => displaySpillCell(model, 2, column)?.value)).toEqual(['ガ', 'パ', '#N/A']);
    expect(displaySpillCell(model, 2, 4)?.valueType).toBe('error');
    expect(final.cells.map(cell => resolveCellValue(model, cell))).toEqual(['商品A99､ｶﾞﾗｽ', '商品Ａ９９、ガラス']);
  });
});

describe('byte-oriented text formulas', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['en-US', '4'], ['ja-JP', '5'], ['zh-CN', '7'], ['zh-TW', '6'], ['ko-KR', '7']
  ])('recalculates shared and array formulas in %s', async (language, sharedLength) => {
    vi.stubGlobal('navigator', { language });
    const singleByte = language === 'en-US';
    const { sheets: [model] } = await loadXlsxWorkbook(await createByteTextWorkbook());
    const [first, shared, follower, final] = model.rows;
    expect(first.cells.map(cell => resolveCellValue(model, cell))).toEqual(singleByte
      ? ['4', '[Ａ]', '[中Z]', '[ｶ中Z]', '[Ａ*]', '4', '3']
      : ['6', '[ ]', '[ Z]', '[ ｶ ]', '[ * Z]', '6', '4']);
    expect(resolveCellValue(model, shared.cells[0])).toBe(sharedLength);
    expect([2, 3].map(row => displaySpillCell(model, row, 2)?.value)).toEqual(singleByte ? ['ｶ', '國'] : [' ', ' ']);
    expect(resolveCellValue(model, shared.cells[2])).toBe('999');
    expect(resolveCellValue(model, follower.cells[0])).toBe(singleByte ? '[國]' : '[ ]');
    expect(final.cells.map(cell => resolveCellValue(model, cell))).toEqual(singleByte ? ['2', '[A]'] : ['3', '[ A]']);
  });

  it.each([
    ['LENB("頰😀")', '3', undefined],
    ['LEN("😀")&"/"&LENB("😀")', '1/2', 'text'],
    ['FIND("X","😀X")&"/"&FINDB("X","😀X")', '2/3', 'text'],
    ['FINDB("中","中A",2)', '#VALUE!', 'error'],
    ['SEARCHB("~?","中?",2)', '3', undefined],
    ['LEFTB("中",0)', '', 'text'],
    ['MIDB("中",2,0)', '', 'text'],
    ['REPLACEB("中A",2,1,"!")', ' !A', 'text'],
    ['RIGHTB("中",#N/A)', '#N/A', 'error']
  ] as const)('evaluates %s with the Japanese code page and compatibility version 2', (formula, expected, type) => {
    vi.stubGlobal('navigator', { language: 'ja-JP' });
    const { model, result } = sheet(['1'], formula);
    model.textCodePoints = true;
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });
});

describe('number-to-text formulas', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['DOLLAR(1234.567,2)', '$1,234.57'],
    ['DOLLAR(-1234.567,-2)', '($1,200)'],
    ['DOLLAR(-0.123,4)', '($0.1230)'],
    ['DOLLAR(99.888)', '$99.89'],
    ['DOLLAR(-0.004)', '$0.00'],
    ['DOLLAR(1234.567,)', '$1,234.57'],
    ['DOLLAR(1.005)', '$1.01'],
    ['DOLLAR("123456789076754345682.2121234567832131341",3)', '$123,456,789,076,754,000,000.000'],
    ['DOLLAR(1.2E-126,127)', '$0.' + '0'.repeat(125) + '12'],
    ['DOLLAR(1,128)', '#VALUE!'],
    ['DOLLAR(1,2,0)', '#VALUE!'],
    ['DOLLAR(#REF!)', '#REF!']
  ])('formats %s as currency text in US English', (expression, expected) => {
    vi.stubGlobal('navigator', { language: 'en-US' });
    const { model, result } = sheet(['1'], expression);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : 'text');
  });

  it.each([
    ['en-GB', '1234.567,2', '£1,234.57'], ['de-DE', '1234.567,2', '1.234,57\u00a0€'],
    ['de-DE', '-1234.567,-2', '(1.200\u00a0€)'], ['de-DE', '-0.123,4', '(0,1230\u00a0€)'],
    ['de-DE', '99.888', '99,89\u00a0€'], ['zh-CN', '1234.567,2', '¥1,234.57'],
    ['en-IN', '123456.789,2', '₹1,23,456.79'], ['en-ZA', '1234.567,2', 'R\u00a01\u00a0234,57']
  ])('uses the currency and separators for %s with %s', (locale, argumentsText, expected) => {
    vi.stubGlobal('navigator', { language: locale });
    const { model, result } = sheet(['1'], `DOLLAR(${argumentsText})`);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe('text');
  });

  it.each([
    ['FIXED(1234.567,1)', '1,234.6'],
    ['FIXED(1234.567,-1)', '1,230'],
    ['FIXED(-1234.567,-1,TRUE)', '-1230'],
    ['FIXED(44.332)', '44.33'],
    ['FIXED(1.005,,TRUE)', '1.01'],
    ['FIXED(1234.5,1,"TrUe")', '1234.5'],
    ['FIXED(1234.5,1,"1")', '#VALUE!'],
    ['FIXED("123456789076754345682.2121234567832131341",3)', '123,456,789,076,754,000,000.000'],
    ['FIXED(1.2E-126,127)', '0.' + '0'.repeat(125) + '12'],
    ['FIXED(1,128)', '#VALUE!'],
    ['FIXED(44.332,-128000)', '0'],
    ['FIXED(#REF!)', '#REF!'],
    ['BAHTTEXT(1234)', 'หนึ่งพันสองร้อยสามสิบสี่บาทถ้วน'],
    ['BAHTTEXT(101)', 'หนึ่งร้อยเอ็ดบาทถ้วน'],
    ['BAHTTEXT(21000001)', 'ยี่สิบเอ็ดล้านเอ็ดบาทถ้วน'],
    ['BAHTTEXT(-1.005)', 'ลบหนึ่งบาทหนึ่งสตางค์'],
    ['BAHTTEXT(0.995)', 'หนึ่งบาทถ้วน'],
    ['BAHTTEXT(0.25)', 'ยี่สิบห้าสตางค์'],
    ['BAHTTEXT(D1)', 'ศูนย์บาทถ้วน'],
    ['BAHTTEXT("")', '#VALUE!']
  ])('recalculates %s with the saved result type', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : 'text');
  });

  it('formats shared formulas and declared arrays with locale separators and reads the final row', async () => {
    vi.stubGlobal('navigator', { language: 'de-DE' });
    try {
      const { sheets: [model] } = await loadXlsxWorkbook(await createNumberToTextWorkbook());
      const [first, shared, array, last] = model.rows;
      expect(first.cells.map(cell => resolveCellValue(model, cell))).toEqual([
        '1.230', 'ยี่สิบเอ็ดล้านเอ็ดบาทถ้วน', '#VALUE!', '1234,57', '1.234,57\u00a0€', 'CA$7.00'
      ]);
      expect(resolveCellValue(model, shared.cells[0])).toBe('0,25');
      expect(resolveCellValue(model, shared.cells[1])).toBe('0,25\u00a0€');
      expect(resolveCellValue(model, array.cells[0])).toBe('1.234,57');
      expect(resolveCellValue(model, array.cells[2])).toBe('1.234,57\u00a0€');
      expect(displaySpillCell(model, 4, 1)?.value).toBe('0,25');
      expect(displaySpillCell(model, 4, 2)?.value).toBe('ยี่สิบห้าสตางค์');
      expect(displaySpillCell(model, 5, 1)?.valueType).toBe('error');
      expect(displaySpillCell(model, 5, 2)?.value).toBe('#N/A');
      expect(displaySpillCell(model, 5, 3)?.value).toBe('#N/A');
      expect(last.cells.map(cell => resolveCellValue(model, cell))).toEqual(['1,01\u00a0€', '1,01', 'หนึ่งบาทหนึ่งสตางค์']);
      const local = sheet(['1'], 'FIXED("1.234,567",2)');
      expect(resolveCellValue(local.model, local.result)).toBe('1.234,57');
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('database formulas', () => {
  it('filters sparse named records using repeated fields, wildcard and formula criteria', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createDatabaseFormulaWorkbook());
    const reads = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      expect(summary.rows.map(row => row.cells.map(cell => resolveCellValue(summary, cell)))).toEqual([
        ['45', '15', '3', '3', '20', '10'],
        ['3000', '5', '4.082483', '25', '16.666666666666668'],
        ['last shipment', '#NUM!', '1', '3', '25', 'included'],
        ['#VALUE!', '#VALUE!', '0', '#N/A', '1', '#VALUE!'],
        ['1048567', '1048575', 'literal tilde', '2'],
        ['20']
      ]);
      expect(reads.mock.calls.length).toBeLessThan(400);
    } finally { reads.mockRestore(); }
  });
});

describe('workbook text compatibility', () => {
  it.each([
    [2, undefined, ['3', 'A😀', 'A😀', '😀B', 'A!', '3', '2'], ['3', '3', '😀B', '3|😀B']],
    [1, undefined, ['4', 'A\uD83D', '😀', '😀', 'A!B', '4', '3'], ['4', '4', '😀', '4|😀']],
    [undefined, undefined, ['4', 'A\uD83D', '😀', '😀', 'A!B', '4', '3'], ['4', '4', '😀', '4|😀']],
    [2, 'urn:unrelated', ['4', 'A\uD83D', '😀', '😀', 'A!B', '4', '3'], ['4', '4', '😀', '4|😀']]
  ] as const)('uses compatibility version %s in worksheets and cached workbook copies', async (version, namespace, first, later) => {
    const workbook = await loadXlsxWorkbook(await createUnicodeFormulaWorkbook(version, namespace));
    for (const parsed of [workbook, clonePreviewWorkbook(workbook)]) {
      const model = parsed.sheets[0];
      expect(model.rows[0].cells.map(cell => resolveCellValue(model, cell))).toEqual(first);
      expect([
        resolveCellValue(model, model.rows[1].cells[0]),
        resolveCellValue(model, model.rows[2].cells[0]),
        displaySpillCell(model, 3, 2)?.value,
        resolveCellValue(model, model.rows[3].cells[0])
      ]).toEqual(later);
      expect(resolveCellValue(model, model.rows[1].cells[2])).toBe('€');
      expect(displaySpillCell(model, 3, 3)?.value).toBe('😀');
    }
  });

  it.each([
    ['_xlfn.UNICHAR(128512.9)', '😀', 'text'],
    ['UNICODE(UNICHAR(1114111))', '1114111', undefined],
    ['UNICHAR(TRUE)', '\u0001', 'text'],
    ['UNICHAR("65")', 'A', 'text'],
    ['UNICHAR(0.9)', '#VALUE!', 'error'],
    ['UNICHAR(1114112)', '#VALUE!', 'error'],
    ['UNICHAR(55296)', '#N/A', 'error'],
    ['UNICHAR(57343.9)', '#N/A', 'error'],
    ['UNICHAR(#REF!)', '#REF!', 'error'],
    ['TEXTJOIN("|",FALSE,IFNA(UNICHAR({8364;128512;55296}),"invalid"))', '€|😀|invalid', 'text']
  ] as const)('recalculates character codes in %s', (formula, expected, type) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });
});

describe('Roman numeral formulas', () => {
  it.each([
    ['TEXTJOIN("|",FALSE,ROMAN(999.9,{0;1;2;3;4}))', 'CMXCIX|LMVLIV|XMIX|VMIV|IM', 'text'],
    ['ROMAN(499,TRUE)', 'CDXCIX', 'text'], ['ROMAN(499,FALSE)', 'ID', 'text'],
    ['ROMAN("49",)', 'XLIX', 'text'], ['ROMAN(3999)', 'MMMCMXCIX', 'text'], ['ROMAN(0)', '', 'text'],
    ['ROMAN(4000)', '#VALUE!', 'error'], ['ROMAN(-0.5)', '#VALUE!', 'error'],
    ['ROMAN(1,5)', '#VALUE!', 'error'], ['ROMAN(2,#REF!)', '#REF!', 'error'],
    ['_xlfn.ARABIC(" -MxMvii ")', '-1997', undefined], ['ARABIC("IIII IIV")', '#VALUE!', 'error'],
    ['ARABIC("IIIIIIV")', '-1', undefined], ['ARABIC("IILmIIC")', '1046', undefined],
    ['ARABIC("-")', '#VALUE!', 'error'], ['ARABIC("Ⅸ")', '#VALUE!', 'error'], ['ARABIC(150)', '#VALUE!', 'error'],
    ['ARABIC("")', '0', undefined], ['ARABIC(C1)', '0', undefined],
    ['ARABIC(REPT("m",255))', '255000', undefined], ['ARABIC(REPT("M",256))', '#VALUE!', 'error'],
    ['TEXTJOIN("|",FALSE,IFERROR(ARABIC({"IL";"bad";"-XL"}),"invalid"))', '49|invalid|-40', 'text']
  ] as const)('recalculates %s', (formula, value, type) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(value);
    expect(result.valueType).toBe(type);
  });
});

describe('annuity and loan formulas', () => {
  it.each([
    ['PMT(0,12,1200)', '-100'],
    ['PMT(0,12,1200,240)', '-120'],
    ['ROUND(PMT(0.0199/12,36,25000,,1),2)', '-714.77'],
    ['PMT(1E-16,10,1000)', '-100.00000000000006'],
    ['PMT(-1,36,25000)', '0'],
    ['PV(0,48,500,20000)', '-44000'],
    ['ROUND(PV(0.08/12,48,,20000),2)', '-14538.41'],
    ['FV(0,10,-100,-5000,TRUE)', '6000'],
    ['ROUND(FV(0.04,2,750,2500),2)', '-4234'],
    ['NPER(0,-150,600,900)', '10'],
    ['ROUND(NPER(0.075/12,-150,5000),2)', '37.5'],
    ['IPMT(0.05,1,7,15000)', '-750'],
    ['IPMT(0.05,1,7,15000,0,1)', '0'],
    ['PPMT(0,1,36,1200)', '-33.333333333333336'],
    ['ROUND(PPMT(0.05,3,7,15000)+IPMT(0.05,3,7,15000)-PMT(0.05,7,15000),8)', '0'],
    ['ROUND(IPMT(0.01,1048576,1048576,1200),8)', '-0.11881188'],
    ['ROUND(PPMT(2,3,33,10000,0)*1E11,6)', '-3.237957'],
    ['ROUND(CUMIPMT(0.09/12,360,125000,13,24,0),2)', '-11135.23'],
    ['ROUND(CUMPRINC(0.09/12,360,125000,13,24,0),2)', '-934.11'],
    ['ROUND(CUMPRINC(0.01,1048576,1200,1,1048576,0),2)', '-1200'],
    ['ROUND(CUMIPMT(0.01,12,1200,1,1,1),5)', '0'],
    ['ROUND(CUMPRINC(0.01,12,1200,1,3,1)-SUM(PPMT(0.01,{1,2,3},12,1200,0,1)),8)', '0'],
    ['TEXTJOIN("|",TRUE,PMT({0,0},12,{1200,2400}))', '-100|-200'],
    ['IPMT(0.01,13,12,1200)', '#NUM!'],
    ['PMT(0.01,0,1200)', '#NUM!'],
    ['NPER(0.05,0,1000,1000)', '#NUM!'],
    ['CUMPRINC(0,12,1200,1,12,0)', '#NUM!'],
    ['CUMIPMT(0.05,12,1200,1,12,2)', '#NUM!'],
    ['CUMIPMT(0.05,12,1200,1,12,)', '#NUM!'],
    ['CUMIPMT(TRUE,12,1200,1,12,0)', '#VALUE!'],
    ['CUMPRINC(A1:A2,12,1200,1,12,0)', '#VALUE!'],
    ['PMT(NA(),12,1200)', '#N/A'],
    ['PMT("invalid",12,1200)', '#VALUE!'],
    ['IPMT(0.01,1,12)', '#VALUE!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('interest rate for an annuity', () => {
  it.each([
    ['ROUND(RATE(60,-1500,,100000)*12,8)', '0.04218167'],
    ['ROUND(RATE(60,-1500,0,100000,1,0.06),8)', '0.00340348'],
    ['ROUND(RATE(60,-1500,0,100000,1,),8)', '0.00340348'],
    ['ROUND(RATE(12,PMT(0.01,12,1000,0,1),1000,0,1),8)', '0.01'],
    ['ROUND(RATE(1,-388,22000),8)', '-0.98236364'],
    ['ROUND(RATE(0.5,0,-100,120),8)', '0.44'],
    ['ROUND(RATE(0.5,-100,1000,-1134.5454545454545,1),8)', '0.44'],
    ['ROUND(RATE(1.5,-100,1000,-1489.7454545454545,1),8)', '0.44'],
    ['ROUND(RATE(1048576,-10,1000),8)', '0.01'],
    ['ROUND(RATE(12,-100,1200),8)', '0'],
    ['ROUND(RATE(2,230,-100,-362,0,0.05),8)', '0.1'],
    ['ROUND(RATE(2,230,-100,-362,0,0.25),8)', '0.2'],
    ['RATE(0,-100,1200)', '#NUM!'],
    ['RATE(12,100,1200)', '#NUM!'],
    ['RATE(1,-100,100,-5,1)', '#NUM!'],
    ['RATE(12,-100,1200,0,0,-1)', '#NUM!'],
    ['RATE(12,-100,NA())', '#N/A'],
    ['RATE(12,-100)', '#VALUE!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('compound interest and growth', () => {
  it.each([
    ['ROUND(EFFECT(0.0525,4),12)', '0.053542667371'],
    ['ROUND(NOMINAL(0.053543,4),12)', '0.052500319868'],
    ['ROUND(EFFECT(0.6,11.3),12)', '0.793570056309'],
    ['ROUND(NOMINAL(EFFECT(0.6,11.3),11.9),12)', '0.6'],
    ['EFFECT(0.6,1.7)', '0.6'],
    ['NOMINAL(0.6,1)', '0.6'],
    ['ROUND(EFFECT(1E-16,1048576)*1E16,12)', '1'],
    ['ROUND(NOMINAL(1E-16,1048576)*1E16,12)', '1'],
    ['ROUND(PDURATION(2.5%,2000,2200),12)', '3.859866162623'],
    ['ROUND(_xlfn.PDURATION(12,2,1),12)', '-0.270238154427'],
    ['ROUND(_xlfn.RRI(2.5%,2000,2200),12)', '44.259255568176'],
    ['RRI(1,-1,-3)', '2'],
    ['RRI(5,0,0)', '0'],
    ['RRI(2,8,0)', '-1'],
    ['ROUND(RRI(1048576,1E-300,1E300),12)', '0.001318418109'],
    ['TEXTJOIN("|",TRUE,ROUND(RRI(2,2,{2,8,0.5}),8))', '0|1|-0.5'],
    ['EFFECT(0,4)', '#NUM!'],
    ['NOMINAL(0.06,0.99)', '#NUM!'],
    ['EFFECT(TRUE,4)', '#VALUE!'],
    ['NOMINAL(0.1,NA())', '#N/A'],
    ['EFFECT(0.06,)', '#NUM!'],
    ['EFFECT(0.06)', '#VALUE!'],
    ['PDURATION(0,100,200)', '#NUM!'],
    ['PDURATION(0.1,100,0)', '#NUM!'],
    ['PDURATION(0.1,-1,-1)', '#NUM!'],
    ['PDURATION(-0.1,"invalid",100)', '#VALUE!'],
    ['RRI(0,0,0)', '#NUM!'],
    ['RRI(2,0,10)', '#NUM!'],
    ['RRI(2,-8,2)', '#NUM!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it('uses the formula position for a range in a scalar Analysis ToolPak call', () => {
    const { model, result } = sheet(['0.6'], 'EFFECT(A1:A3,1.7)');
    expect(resolveCellValue(model, result)).toBe('0.6');
    const outside = sheet(['0.6'], 'NOMINAL(C1:D1,4)');
    expect(resolveCellValue(outside.model, outside.result)).toBe('#VALUE!');
  });
});

describe('asset depreciation', () => {
  it.each([
    ['SLN(30000,7500,10)', '2250'],
    ['SLN(1200,200,-5)', '-200'],
    ['SLN(12,2,0)', '#DIV/0!'],
    ['ROUND(SYD(30000,7500,10,10),2)', '409.09'],
    ['ROUND(SYD(2.5%,2000,2200,0.1),8)', '-1.81807648'],
    ['SYD(12,2,1,3)', '#NUM!'],
    ['TEXTJOIN("|",TRUE,ROUND(DB(10000,1000,2,{1,2.4,3.2},3.6),2))', '1710|5670.36|1343.88'],
    ['DB(10000,1000,2,3)', '#NUM!'],
    ['DB(10000,1000,2,1,13)', '#NUM!'],
    ['DB(25000,0,36,1,6)', '12500'],
    ['ROUND(DDB(10000,1000,100,3.2,3),8)', '280.55568288'],
    ['DDB(17000,1800,10,9,200)', '0'],
    ['ROUND(DDB(100000,20000,10,8),2)', '971.52'],
    ['DDB(25000,1000,36,1,)', '#NUM!'],
    ['DDB(25000,1000,36,NA())', '#N/A'],
    ['VDB(2400,300,10,0,0.875,1.5)', '315'],
    ['ROUND(VDB(2400,300,120,4.2,18,1.4,TRUE),8)', '341.59973987'],
    ['ROUND(VDB(100000,20000,10,7.25,7.75),2)', '485.76'],
    ['ROUND(VDB(100000,20000,10,4,5,1),8)', '7557.14285714'],
    ['ROUND(VDB(100000,20000,10,4,5,1,TRUE),8)', '6561'],
    ['TEXTJOIN("|",TRUE,ROUND(VDB(1200,0,5,3.25,3.75,2,{FALSE,TRUE}),2))', '64.8|51.84'],
    ['ROUND(VDB(12000000,0,1048576,1048575,1048576,1),8)', '11.4440918'],
    ['VDB(1200,200,5,3,3)', '0'],
    ['VDB(1200,200,5,0,6)', '#NUM!'],
    ['VDB(1200,200,5,0,1,2,"invalid")', '#VALUE!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('dated depreciation and scheduled interest', () => {
  it.each([
    ['ROUND(AMORLINC(100,"1998-02-28","2000-02-29",10,0,7%,3),8)', '14'],
    ['ROUND(AMORLINC(100,"1998-02-28","2000-02-29",10,11.3,7%,3),8)', '6'],
    ['ROUND(AMORLINC(100,"1998-02-28","2000-02-29",90,0.3,7%,3),8)', '7'],
    ['AMORDEGRC(100,"1998-02-28","2000-02-29",10,0,15%,1)', '75'],
    ['AMORDEGRC(100,"1998-02-28","2000-02-29",0,13,7%,4)', '3'],
    ['AMORDEGRC(120000000,"2024-01-01","2025-01-01",0,1000000,0.0000005)', '43'],
    ['AMORDEGRC(100,"1998-02-28","2000-02-29",10,0,22%,1)', '#NUM!'],
    ['AMORLINC(100,"1998-02-28","2000-02-29",10,0,7%,2)', '#NUM!'],
    ['AMORLINC(100,"2000-02-29","1998-02-28",10,0,7%,3)', '#NUM!'],
    ['AMORDEGRC(100,"1998-02-28","2000-02-29",TRUE,0,15%,1)', '#VALUE!'],
    ['ISPMT(12%,0,12,1000)', '-120'],
    ['ISPMT(12%,13,12,1000)', '10'],
    ['ISPMT(12%,1,0,1000)', '#DIV/0!'],
    ['ISPMT(NA(),1,12,1000)', '#N/A'],
    ['ROUND(FVSCHEDULE(-300,{0.3,-0.5,0.2,0,-1.2}),8)', '46.8'],
    ['TEXTJOIN("|",TRUE,FVSCHEDULE({2,4},{1,5}))', '24|48'],
    ['FVSCHEDULE(100,{0.1,"0.2"})', '#VALUE!'],
    ['FVSCHEDULE(100,{0.1,#N/A})', '#N/A'],
    ['ROUND(FVSCHEDULE(100,SEQUENCE(1048576,1,1E-7,0)),2)', '111.06'],
    ['FVSCHEDULE(0,SEQUENCE(1100,1,1,0))', '0'],
    ['ROUND(FVSCHEDULE(1E-200,SEQUENCE(1100,1,1,0))/(1E-200*2^1000*2^100),8)', '1']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([false, true])('uses the workbook date system (1904: %s)', date1904 => {
    const { model, result } = sheet(['1'], 'TEXTJOIN("|",TRUE,AMORDEGRC(100,DATE(2005,1,15),DATE(2009,4,15),12,{0,1,2.1,3.3},20%))');
    model.date1904 = date1904;
    expect(resolveCellValue(model, result)).toBe('88|5|0|0');
  });
});

describe('fractional dollar quotes', () => {
  it.each([
    ['DOLLARDE(1.02,16)', '1.125'],
    ['DOLLARFR(1.125,16)', '1.02'],
    ['ROUND(DOLLARDE(-1.125,16.9),12)', '-1.78125'],
    ['DOLLARFR(-1.5,20)', '-1.1'],
    ['ROUND(DOLLARDE(2.34,17),12)', '4'],
    ['ROUND(DOLLARFR(DOLLARDE(1.125,32),32),12)', '1.125'],
    ['DOLLARDE(1.25,10)', '1.25'],
    ['DOLLARFR(1.25,1)', '1.25'],
    ['TEXTJOIN("|",TRUE,ROUND(DOLLARDE(1.02,{16,32}),6))', '1.125|1.0625'],
    ['DOLLARDE(1.02,0)', '#DIV/0!'],
    ['DOLLARFR(1.125,0.9)', '#DIV/0!'],
    ['DOLLARFR(1.125,-0.5)', '#NUM!'],
    ['DOLLARDE(TRUE,16)', '#VALUE!'],
    ['DOLLARFR(1.125,NA())', '#N/A'],
    ['DOLLARDE(1.02,C1:D1)', '#VALUE!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('EUROCONVERT', () => {
  it.each([
    ['EUROCONVERT(1.2,"DEM","EUR")', '0.61'],
    ['EUROCONVERT(1,"FRF","EUR",TRUE,3)', '0.152'],
    ['EUROCONVERT(1,"FRF","EUR",FALSE,3)', '0.15'],
    ['EUROCONVERT(1,"FRF","DEM",TRUE,3)', 0.29728616],
    ['EUROCONVERT(1900,"DEM","EUR",TRUE,3)', '971'],
    ['EUROCONVERT(0.1,"FRF","EUR",TRUE,3)', '0.0152'],
    ['EUROCONVERT(13.8291015,"ATS","EUR",TRUE,3)', '1.01'],
    ['EUROCONVERT(-13.8291015,"ATS","EUR",TRUE,3)', '-1.01'],
    ['EUROCONVERT(1.23456,"eur","EUR")', '1.23456'],
    ['EUROCONVERT(1,"EUR","FRF",,3)', '6.56'],
    ['EUROCONVERT(-100,"EUR","PTE")', '-20048'],
    ['EUROCONVERT(1,"EUR","GRD")', '341'],
    ['EUROCONVERT(1,"EUR","SIT")', '239.64'],
    ['EUROCONVERT("1.2","DEM","EUR")', '0.61'],
    ['EUROCONVERT(1,"USD","USD")', '#VALUE!'],
    ['EUROCONVERT(1,"ſIT","EUR")', '#VALUE!'],
    ['EUROCONVERT(1,"EUR","DEM",TRUE,2)', '#VALUE!'],
    ['EUROCONVERT(1,"FRF","EUR",TRUE,3.5)', '#VALUE!'],
    ['EUROCONVERT(1,"FRF","EUR","invalid")', '#VALUE!'],
    ['EUROCONVERT(1,"FRF")', '#VALUE!'],
    ['EUROCONVERT(1,, "EUR")', '#VALUE!'],
    ['EUROCONVERT({1,2},"EUR","DEM")', '#VALUE!'],
    ['EUROCONVERT(NA(),"EUR","DEM")', '#N/A'],
    ['EUROCONVERT(1,"EUR",#REF!)', '#REF!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const value = resolveCellValue(model, result);
    if (typeof expected === 'number') expect(Number(value)).toBeCloseTo(expected, 15);
    else expect(value).toBe(expected);
  });

  it('uses shared references and preserves stored results', async () => {
    const { sheets: [model] } = await loadXlsxWorkbook(await createEuroConvertWorkbook());
    const row = (index: number) => model.rows.find(entry => entry.index === index)!.cells;
    expect(row(2).slice(3).map(cell => resolveCellValue(model, cell))).toEqual(['0.61', '99']);
    expect(row(3).slice(3).map(cell => resolveCellValue(model, cell))).toEqual(['0.15', '#VALUE!']);
    expect(row(7).map(cell => resolveCellValue(model, cell))).toEqual(['#NAME?', '#NAME?']);
    expect(resolveCellValue(model, row(1048576)[0])).toBe('613.55');
  });
});

describe('discount securities and treasury bills', () => {
  it.each([
    ['ROUND(DISC("2024-01-01","2024-07-01",95,100),8)', '0.1'],
    ['ROUND(INTRATE("2024-01-01","2024-07-01",95,100,0.9),8)', '0.10526316'],
    ['PRICEDISC("2024-01-01","2024-07-01",10%,100)', '95'],
    ['ROUND(YIELDDISC("2024-01-01","2024-07-01",95,100),8)', '0.10526316'],
    ['RECEIVED("2024-01-01","2024-07-01",950,10%)', '1000'],
    ['ACCRINTM("2024-01-01","2024-07-01",10%)', '50'],
    ['ACCRINTM("2024-01-01","2024-07-01",10%,,4)', '50'],
    ['ROUND(ACCRINTM("1990-03-04","1992-03-04",7%,10000,1),8)', '1400.63868613'],
    ['ROUND(ACCRINTM(345,1987,10%,1000,1),8)', '449.65769055'],
    ['ROUND(PRICEDISC("1980-02-15","2000-02-28",1%,100,1),8)', '79.96636684'],
    ['ROUND(RECEIVED("1980-02-15","2000-02-28",100,1%,1),8)', '125.05257392'],
    ['TEXTJOIN("|",TRUE,ROUND(DISC("2024-01-01","2024-07-01",95,100,{0,1,2,3,4}),6))', '0.1|0.100549|0.098901|0.100275|0.1'],
    ['ROUND(TBILLPRICE(12.9,42.8,1),8)', '91.66666667'],
    ['TBILLYIELD(12,42,1)', '1188'],
    ['ROUND(TBILLEQ(12,42,1),8)', '1.10606061'],
    ['ROUND(TBILLEQ("2024-04-01","2025-03-04",30%),8)', '0.38836864'],
    ['ROUND(TBILLPRICE("2023-03-01","2024-03-01",5%),8)', '94.91666667'],
    ['ROUND(TBILLPRICE("2024-02-29","2025-02-28",5%),8)', '94.93055556'],
    ['TBILLPRICE("2023-01-01","2024-01-02",5%)', '#NUM!'],
    ['TBILLPRICE(12,42,12)', '#NUM!'],
    ['TBILLYIELD(42,42,100)', '#NUM!'],
    ['TBILLEQ(12,42,TRUE)', '#VALUE!'],
    ['DISC(12,42,95,100,5)', '#NUM!'],
    ['DISC(12,42,TRUE,100)', '#VALUE!'],
    ['INTRATE(12,42,0,100)', '#NUM!'],
    ['RECEIVED(12,42,100,12,2)', '#NUM!'],
    ['ACCRINTM(12,42,10%,0)', '#NUM!'],
    ['YIELDDISC(12,42,NA(),100)', '#N/A'],
    ['PRICEDISC(12,42,0.1)', '#VALUE!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([false, true])('reads settlement dates in the saved epoch (1904: %s)', date1904 => {
    const { model, result } = sheet(['1'], 'PRICEDISC(DATE(2024,1,1),DATE(2024,7,1),10%,100)');
    model.date1904 = date1904;
    expect(resolveCellValue(model, result)).toBe('95');
  });
});

describe('maturity-interest securities and coupon accrual', () => {
  it.each([
    ['ROUND(PRICEMAT("1993-12-31","2000-02-28","1990-03-04",7%,3%,1),8)', '116.61813743'],
    ['ROUND(YIELDMAT("1993-12-31","2000-02-28","1990-03-04",7%,75,1),10)', '0.1086359174'],
    ['ROUND(PRICEMAT("2024-07-01","2025-01-01","2024-01-01",8%,10%),8)', '98.85714286'],
    ['ROUND(YIELDMAT("2024-07-01","2025-01-01","2024-01-01",8%,PRICEMAT("2024-07-01","2025-01-01","2024-01-01",8%,10%)),10)', '0.1'],
    ['PRICEMAT("2024-01-01","2025-01-01","2024-01-01",0,0)', '100'],
    ['PRICEMAT("2024-07-01","2025-01-01","2024-01-01",8%,0)', '104'],
    ['ROUND(YIELDMAT("2005-04-15","2009-07-31","2000-04-15",5.75%,100),10)', '0.0446601942'],
    ['TEXTJOIN("|",TRUE,ROUND(PRICEMAT("1993-12-31","2000-02-28","1990-03-04",7%,3%,{0,1,2,3,4}),4))',
      '116.6167|116.6181|116.7605|116.6249|116.6261'],
    ['PRICEMAT(22,23,24,0.1,0.02)', '#NUM!'],
    ['PRICEMAT(22,22,20,0.1,0.02)', '#NUM!'],
    ['YIELDMAT(22,23,20,0.1,0)', '#NUM!'],
    ['YIELDMAT(22,23,20,-0.1,10)', '#NUM!'],
    ['YIELDMAT(22,23,20,0.1,10,5)', '#NUM!'],
    ['PRICEMAT(22,23,"invalid",0.1,0.02)', '#VALUE!'],
    ['YIELDMAT(22,23,20,NA(),10)', '#N/A'],
    ['ROUND(ACCRINT("1990-03-04","1993-03-31","1992-03-04",7%,10000,1,0),8)', '1401.94444444'],
    ['ACCRINT("2023-01-01","2024-07-01","2025-01-01",8%,1000,2)', '160'],
    ['ACCRINT("2023-01-01","2024-07-01","2025-01-01",8%,,2.9,0,FALSE)', '80'],
    ['ROUND(ACCRINT("2000-02-14","2005-04-15","2009-07-27",1,1,4,0,FALSE),10)', '4.7027777778'],
    ['ROUND(ACCRINT("1999-10-13","2005-04-15","2009-07-27",1,1,4,0,0),10)', '4.5388888889'],
    ['ACCRINT("2005-01-15",3.2,"2009-04-15",1,1,4,0)', '4.25'],
    ['ACCRINT("2018-08-15","2019-02-15","2019-02-15",2.125%,100,2,1)', '1.0625'],
    ['ACCRINT("1904-01-01","1904-04-01","9999-01-01",10%,1000,4)', '809500'],
    ['ACCRINT(20,24,20,10%,1000,4)', '#NUM!'],
    ['ACCRINT(20,24,21,10%,1000,3)', '#NUM!'],
    ['ACCRINT(20,24,21,0,1000,4)', '#NUM!'],
    ['ACCRINT(20,24,21,10%,1000,4,0,"invalid")', '#VALUE!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([false, true])('counts coupons in the saved date system (1904: %s)', date1904 => {
    const { model, result } = sheet(['1'], 'ACCRINT(DATE(1904,1,1),DATE(1904,4,1),DATE(9999,1,1),10%,1000,4)');
    model.date1904 = date1904;
    expect(resolveCellValue(model, result)).toBe('809500');
  });
});

describe('odd first and last bond coupons', () => {
  it.each([
    ['ROUND(ODDFPRICE("1999-02-28","2010-06-30","1998-02-28","2009-06-30",7%,3%,100,1,2),8)', '127.90312737'],
    ['ROUND(ODDFPRICE("2005-04-30","2009-02-28","2004-08-29","2008-02-29",7%,3%,100,2,1),8)', '113.35853743'],
    ['ROUND(ODDFYIELD("2008-11-11","2021-03-01","2008-10-15","2009-03-01",5.75%,84.5,100,2),10)', '0.0772455416'],
    ['ROUND(ODDFYIELD("2005-04-15","2009-07-30","2000-06-13","2007-07-30",1,1242.9660440236632,100,4),8)', '-0.1882435'],
    ['ROUND(ODDLPRICE("1999-02-28","2000-02-28","1998-02-28",7%,3%,130,2.9,2.8),8)', '132.80582524'],
    ['ROUND(ODDLYIELD("1999-02-28","2000-02-28","1998-02-28",7%,100,100,1,1),8)', '0.06542056'],
    ['ODDLPRICE("2024-01-01","2025-01-01","2023-01-01",0,0,0,1)', '0'],
    ['ROUND(ODDLPRICE(30,395,0,7%,3%,100,4,1),8)', '103.87012926'],
    ['ROUND(ODDLPRICE("1904-02-01","9999-01-01","1904-01-01",5%,5%,100,4,0),8)', '99.58436025'],
    ['ROUND(ODDFPRICE("9998-02-01","9999-01-01","1904-01-01","9998-04-01",5%,5%,100,4),8)', '-233.77729478'],
    ['ODDFPRICE("2008-11-11","2021-03-02","2008-10-15","2009-03-01",5.75%,5%,100,2)', '#NUM!'],
    ['ODDFPRICE("2008-10-15","2021-03-01","2008-10-15","2009-03-01",5.75%,5%,100,2)', '#NUM!'],
    ['ODDLYIELD("1999-02-28","2000-02-28","1998-02-28",7%,0,100,1)', '#NUM!'],
    ['ODDLPRICE("1999-02-28","2000-02-28","1998-02-28",7%,3%,100,3)', '#NUM!'],
    ['ODDLPRICE("1999-02-28","2000-02-28","1998-02-28",7%,3%,100,2,5)', '#NUM!'],
    ['ODDLPRICE("1999-02-28","2000-02-28","1998-02-28",TRUE,3%,100,2)', '#VALUE!'],
    ['ODDLPRICE("1999-02-28","2000-02-28",NA(),7%,3%,100,2)', '#N/A']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([false, true])('evaluates across the saved date system (1904: %s)', date1904 => {
    const formula = 'TEXTJOIN("|",TRUE,ROUND(ODDFPRICE(DATE(2005,4,15),DATE(2009,7,30),DATE(2000,6,13),DATE(2007,7,30),1,6.5%,100,4,{0,1,2,3,4}),4))';
    const { model, result } = sheet(['1'], formula);
    model.date1904 = date1904;
    expect(resolveCellValue(model, result)).toBe('367.6117|367.6315|360.6673|367.2681|367.6117');
  });
});

describe('bond coupon schedules', () => {
  it.each([
    ['COUPDAYBS("2011-01-25","2011-11-15",2,1)', '71'],
    ['COUPDAYS("2011-01-25","2011-11-15",2,1)', '181'],
    ['COUPDAYSNC("2011-01-25","2011-11-15",2,1)', '110'],
    ['COUPDAYS("2011-01-25","2011-11-15",2,3)', '182.5'],
    ['TEXT(COUPPCD("2024-02-29","2025-08-31",2),"yyyy-mm-dd")', '2024-02-29'],
    ['TEXT(COUPNCD("2024-02-29","2025-08-31",2),"yyyy-mm-dd")', '2024-08-31'],
    ['COUPDAYBS("2024-02-29","2025-08-31",2,0)', '0'],
    ['COUPDAYSNC("2024-02-29","2025-08-31",2,0)', '180'],
    ['COUPDAYBS("1981-03-31","2000-02-28",2,0)', '31'],
    ['COUPDAYSNC("1981-03-31","2000-02-28",2,0)', '147'],
    ['COUPDAYSNC("1993-02-28","2000-02-28",2,0)', '178'],
    ['COUPNUM("2024-02-29","2025-08-31",2.9,4.9)', '3'],
    ['TEXTJOIN("|",TRUE,COUPDAYS("2024-02-29","2025-08-31",{1,2,4},2))', '360|180|90'],
    ['COUPDAYS(3.2,"2050-12-31",1,1)', '365'],
    ['COUPDAYSNC(3.2,"2050-12-31",1,1)', '363'],
    ['COUPPCD(3.2,"2050-12-31",1,1)', '0'],
    ['COUPDAYBS(A2,40782,2,0)', '0'],
    ['COUPDAYSNC(A2,40782,2,0)', '57'],
    ['COUPNUM("1900-01-01","9999-12-31",4)', '32400'],
    ['COUPNUM(2,1,4)', '#NUM!'],
    ['COUPNUM(1,2,3)', '#NUM!'],
    ['COUPNUM(1,2,4,5)', '#NUM!'],
    ['COUPDAYBS(TRUE,2,4,0)', '#VALUE!'],
    ['COUPNCD(1,2,NA())', '#N/A'],
    ['COUPDAYSNC(1,2)', '#VALUE!'],
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([false, true])('returns coupon serials in the workbook epoch (1904: %s)', date1904 => {
    const { model, result } = sheet(['1'], 'COUPPCD("2024-02-29","2025-08-31",2)');
    model.date1904 = date1904;
    expect(resolveCellValue(model, result)).toBe(date1904 ? '43889' : '45351');
  });
});

describe('regular coupon bond valuation', () => {
  it.each([
    ['ROUND(PRICE("1999-02-15","2007-11-15",5.75%,6.5%,100,2),8)', '95.0428744'],
    ['ROUND(YIELD("1999-02-15","2007-11-15",5.75%,95.04287,100,2),8)', '0.06500001'],
    ['ROUND(PRICE("2011-04-15","2011-07-31",5.75%,6.5%,100,4,0),8)', '99.78342394'],
    ['ROUND(PRICE("2024-01-01","2024-07-01",4%,6%,100,1),8)', '98.97087379'],
    ['ROUND(YIELD("2024-01-01","2024-07-01",4%,98.9708737864078,100,1),8)', '0.06'],
    ['ROUND(YIELD("1993-02-28","1994-01-31",10%,348.603481406126,67,1,2),10)', '-0.8443778593'],
    ['ROUND(YIELD("2007-10-31","2008-02-29",10%,339.169953977646,67,1,4),10)', '-2.3517598227'],
    ['ROUND(YIELD("2024-01-01","2026-01-01",0,110,100,1),8)', '-0.04653741'],
    ['PRICE("2024-01-01","2026-01-01",5%,0,100,1)', '110'],
    ['ROUND(YIELD("2024-01-01","2026-01-01",5%,110,100,1),12)', '0'],
    ['DURATION("2024-01-01","2026-01-01",0,10%,2)', '2'],
    ['ROUND(MDURATION("2024-01-01","2026-01-01",0,10%,2),8)', '1.9047619'],
    ['ROUND(DURATION(32000,43232,9%,8%,1),8)', '11.81696123'],
    ['ROUND(MDURATION(32000,43232,9%,8%,1),8)', '10.94163077'],
    ['ROUND(DURATION("1904-01-01","9999-01-01",0,100%,4,1),8)', '8095'],
    ['TEXTJOIN("|",TRUE,ROUND(PRICE("2024-01-01","2026-01-01",0,{0,0.1},100,1),2))', '100|82.64'],
    ['PRICE("2024-01-01","2026-01-01",1%,-1%,100,1)', '#NUM!'],
    ['PRICE("2024-01-01","2026-01-01",1%,5%,0,1)', '#NUM!'],
    ['YIELD("2024-01-01","2026-01-01",1%,0,100,1)', '#NUM!'],
    ['MDURATION(5,4,5%,5%,2)', '#NUM!'],
    ['DURATION(4,5,5%,5%,3)', '#NUM!'],
    ['DURATION(4,5,5%,NA(),2)', '#N/A'],
    ['DURATION(4,5,5%,TRUE,2)', '#VALUE!'],
    ['PRICE(4,5,5%,5%,100)', '#VALUE!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('periodic cash flows', () => {
  it.each([
    ['ROUND(NPV(0.0875,10,20,30),8)', '49.43212104'],
    ['ROUND(NPV(0.1,A:A),8)', '45.45454545'],
    ['ROUND(NPV(0.1,{"cash flow",TRUE,-100,0,121}),8)', '0'],
    ['NPV(-1,{10,20})', '#DIV/0!'],
    ['NPV(-2,{10,20})', '10'],
    ['NPV(0,{1,#N/A,2})', '#N/A'],
    ['NPV(0,SEQUENCE(1048576,16384,1,0))', String(1_048_576 * 16_384)],
    ['ROUND(IRR({-100,230,-132},0.05),8)', '0.1'],
    ['ROUND(IRR({-100,230,-132},0.25),8)', '0.2'],
    ['ROUND(IRR({-100,121}),8)', '0.21'],
    ['ROUND(IRR(VSTACK(-1048575,SEQUENCE(1048575,1,1,0))),8)', '0'],
    ['IRR({-100,-20})', '#NUM!'],
    ['IRR({-100,200,#REF!})', '#VALUE!'],
    ['IRR({-100,121},NA())', '#N/A'],
    ['ROUND(MIRR({-10000,3400,6500,1000},0.065,0.1),8)', '0.07039494'],
    ['ROUND(MIRR({-100,"note",0,TRUE,121},0.1,0.1),8)', '0.1'],
    ['MIRR({100,200},0.1,0.1)', '#DIV/0!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['50'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it('compacts whole-column cash flows without reading empty worksheet positions', async () => {
    const { sheets: [overview] } = await loadXlsxWorkbook(await createFinanceFormulaWorkbook());
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      const { cells } = overview.rows.find(row => row.index === 9)!;
      const actual = cells.map(cell => Number(resolveCellValue(overview, cell)));
      expect(actual[0]).toBeCloseTo(100 / 11, 12);
      expect(actual[1]).toBeCloseTo(0.21, 12);
      expect(actual[2]).toBeCloseTo(0.21, 12);
      expect(get.mock.calls.length).toBeLessThan(30);
    } finally { get.mockRestore(); }
  });
});

describe('dated cash flows', () => {
  it.each([
    ['ROUND(XNPV(0.09,{-10000;2750;4250;3250;2750},{39448;39508;39751;39859;39904}),8)', '2086.64760203'],
    ['ROUND(XIRR({-10000;2750;4250;3250;2750},{39448;39508;39751;39859;39904}),8)', '0.37336253'],
    ['ROUND(XNPV(0.1,{-100,60,61},{1.9,366.1,366.9}),8)', '10'],
    ['ROUND(XNPV(0.1,{-100,110,121},{1,731,366}),8)', '100.90909091'],
    ['ROUND(XNPV(0.1,VSTACK(-1000000,SEQUENCE(1048575,1,1,0)),VSTACK(1,SEQUENCE(1048575,1,366,0))),2)', '-46750'],
    ['ROUND(XIRR({-100,90},{1,366},-0.2),8)', '-0.1'],
    ['XIRR({-100,90},{1,366})', '#NUM!'],
    ['XIRR({-100,121},{1,366},-0.1)', '#NUM!'],
    ['XIRR({-100,121},{2,1})', '#NUM!'],
    ['XIRR({-100,121},{2,10000000})', '#VALUE!'],
    ['XIRR({-100,121},{1,"later"})', '#VALUE!'],
    ['XIRR({-100,#N/A},{1,#REF!})', '#REF!'],
    ['XIRR({-100,121},{1,366},TRUE)', '#VALUE!'],
    ['XNPV(0.1,{-100,121},{1;366;700})', '#NUM!'],
    ['XNPV(0.1,{100,121},{1,366})', '#NUM!'],
    ['XNPV(0,{-100,121},{1,366})', '#NUM!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([false, true])('uses calculated dates in the workbook date system (1904: %s)', date1904 => {
    const formula = 'ROUND(XIRR({-100,121},HSTACK(DATE(2021,1,1),DATE(2022,1,1))),8)';
    const { model, result } = sheet(['1'], formula);
    model.date1904 = date1904;
    expect(resolveCellValue(model, result)).toBe('0.21');
  });

  it('pairs offscreen cash flows with their dates without reading blank rows', async () => {
    const { sheets: [overview] } = await loadXlsxWorkbook(await createFinanceFormulaWorkbook());
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      const { cells } = overview.rows.find(row => row.index === 11)!;
      const actual = cells.map(cell => Number(resolveCellValue(overview, cell)));
      expect(actual[0]).toBeCloseTo(10, 12);
      expect(actual[1]).toBeCloseTo(0.21, 12);
      expect(actual[2]).toBe(0);
      expect(displaySpillCell(overview, 12, 3)?.value).toBe('0.21');
      expect(get.mock.calls.length).toBeLessThan(40);
    } finally { get.mockRestore(); }
  });
});

describe('INDEX array selectors', () => {
  it.each([
    ['TEXTJOIN("|",TRUE,IFERROR(INDEX(A1:A3,{3;5;1}),"invalid"))', '30|invalid|10'],
    ['TEXTJOIN("|",TRUE,INDEX({10,20,30},{3,1}))', '30|10'],
    ['TEXTJOIN("|",TRUE,INDEX({10,20;30,40},{1;2},{2,1}))', '20|10|40|30'],
    ['TEXTJOIN("|",TRUE,INDEX({2,3;4,5},{1,2}))', '2|4'],
    ['TEXTJOIN("|",TRUE,INDEX({2,3;4,5},{1}))', '2'],
    ['TEXTJOIN("|",TRUE,INDEX({2,3;4,5},A2/10))', '4|5'],
    ['TEXTJOIN("|",TRUE,IFERROR(INDEX({2,3;4,5},2,{0,2,3}),"invalid"))', '4|5|invalid'],
    ['TEXTJOIN("|",TRUE,IFERROR(INDEX((A1:A2,A2:A3),{2;1;1},1,{1;2;3}),"invalid"))', '20|20|invalid'],
    ['TEXTJOIN("|",TRUE,IFERROR(INDEX((A1:A2,A2:A3),1,1,{2,#DIV/0!,1}),"invalid"))', '20|invalid|10']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['10', '20', '30'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('IFS and SWITCH', () => {
  it.each([
    ['_xlfn.IFS(FALSE,1,TRUE,2,TRUE,3)', '2'],
    ['IFS(0,"no",-1,"yes")', 'yes'],
    ['IFS(TRUE,TRUE,1/0,2)', 'TRUE'],
    ['IFS(FALSE,1/0,TRUE,2)', '2'],
    ['IFS(1/0,1,TRUE,2)', '#DIV/0!'],
    ['IFS(TRUE,NA())', '#N/A'],
    ['IFS(FALSE,1)', '#N/A'],
    ['IFS("invalid",1)', '#VALUE!'],
    ['IFS(TRUE)', '#VALUE!'],
    ['IFS(TRUE,D1)', '0'],
    ['_xlfn.SWITCH("s","S","first","s","second","other")', 'first'],
    ['SWITCH("S","*","wildcard","literal")', 'literal'],
    ['SWITCH(2,"2","text",2,FALSE)', 'FALSE'],
    ['SWITCH(2,1,NA(),2,"two",NA())', 'two'],
    ['SWITCH(NA(),1,2,0)', '#N/A'],
    ['SWITCH(2,1,"one")', '#N/A'],
    ['SWITCH(2,1,"one",NA())', '#N/A'],
    ['SWITCH(2,1)', '#VALUE!'],
    ['SWITCH(0,2,"two",,"zero","other")', 'zero'],
    ['SWITCH(D4,,"blank","other")', 'blank'],
    ['IFS(,1,TRUE,2)', '#VALUE!'],
    ['TEXTJOIN("|",FALSE,IFNA(IFS({1,0,0},10,{0,1,0},FALSE),"none"))', '10|FALSE|none'],
    ['TEXTJOIN("|",FALSE,IFNA(SWITCH({1,2,3},1,"one",2,NA(),"other"),"error"))', 'one|error|other'],
    ['TEXTJOIN("|",FALSE,SWITCH({0,"0",FALSE,2},,"zero",2,"two","other"))', 'zero|other|other|two']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    if (expected === 'TRUE' || expected === 'FALSE') expect(result.valueType).toBe('boolean');
    else if (expected.startsWith('#')) expect(result.valueType).toBe('error');
  });
});

describe('conditional reference results', () => {
  it.each([
    ['IF(,,4)', '4'],
    ['IF(,4,)', '0'],
    ['IF(TRUE,,NA())', '0'],
    ['IF(FALSE,NA())', 'FALSE'],
    ['ISREF(IF(TRUE,A1,))', 'TRUE'],
    ['SUM(IF(,,A1:A3))', '15'],
    ['TEXTJOIN("|",FALSE,IF({TRUE,FALSE},,A1))', '0|2'],
    ['TEXTJOIN("|",FALSE,IF({TRUE,FALSE},A1,))', '2|0'],
    ['TEXTJOIN("|",FALSE,IF(A1:A3>2,,7))', '7|0|0'],
    ['TEXTJOIN("|",FALSE,IF({TRUE,FALSE},7))', '7|FALSE'],
    ['SUM((A1,IF(TRUE,A2,A3)))', '7'],
    ['SUM((A1,IFS(FALSE,NA(),TRUE,A2)))', '7'],
    ['SUM((A1,SWITCH("x","Y",NA(),"X",A2,A3)))', '7'],
    ['SUM(A1:IF(TRUE,A2))', '7'],
    ['SUM(A1:IFS(TRUE,A3))', '15'],
    ['SUM(SWITCH(1,1,A2):A3)', '13'],
    ['SUM(IF(TRUE,A1:A3,NA()))', '15'],
    ['SUM(IFS(TRUE,A1:A3))', '15'],
    ['SUM(SWITCH(0,1,A1,A2:A3))', '13'],
    ['ISREF(IF(TRUE,A2,NOTIMPLEMENTED(1)))', 'TRUE'],
    ['ISREF(IFS(TRUE,A1:A3,FALSE,C1:C3))', 'TRUE'],
    ['ISREF(SWITCH(2,1,A1,2,A2,A3))', 'TRUE'],
    ['ISREF(IF(TRUE,A2+1,A3))', 'FALSE'],
    ['ISREF(IFS({TRUE;FALSE},A1,TRUE,A2))', 'FALSE'],
    ['SUM(IF(FALSE,A1:Missing!A2,A3))', '8'],
    ['SUM(A1:IF(FALSE,A2))', '#VALUE!'],
    ['SUM(A1:IFS(FALSE,A2))', '#N/A'],
    ['SUM(A1:SWITCH(2,1,A2))', '#N/A'],
    ['TEXTJOIN("|",FALSE,IFS(TRUE,A1,FALSE,A2:A3))', '2|2'],
    ['COUNT(IFS(TRUE,TRUE))', '1'],
    ['@SWITCH(1,1,A2:A3)', '#VALUE!'],
    ['IF(TRUE,A1:A3+1,NA())', '3']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['2', '5', '8'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : /^(TRUE|FALSE)$/.test(expected) ? 'boolean' :
      expected.includes('|') ? 'text' : undefined);
  });
});

describe('AVERAGEIFS blank and zero criteria', () => {
  it.each([
    ['AVERAGEIFS(C1:C1,A1:A1,A1)', '#DIV/0!'],
    ['AVERAGEIFS(C1:C3,A1:A3,A1)', '30'],
    ['AVERAGEIFS(C1:C3,A1:A3,0)', '21'],
    ['AVERAGEIFS(C1:C3,A1:A3,"")', '9'],
    ['AVERAGEIFS(C1:C3,A1:A3,"=")', '12'],
    ['TEXTJOIN("|",FALSE,AVERAGEIFS(C1:C3,A1:A3,A1:A3))', '30|21|9']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['', '0', ''], formula);
    model.rows[2].cells[0].valueType = 'text';
    model.columnCount = 3;
    for (const [index, value] of ['12', '30', '6'].entries()) {
      const row = model.rows[index];
      row.cells.push({ ref: `C${row.index}`, row: row.index, column: 3, value });
    }
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });
});

describe('rounding to a multiple', () => {
  it.each([
    ['CEILING(23.5,1)', '24'], ['CEILING(-23.5,1)', '-23'], ['CEILING(-23.5,-1)', '-24'],
    ['CEILING(23.5,-1)', '#NUM!'], ['CEILING(23.5,0)', '0'], ['CEILING(0,-2)', '0'],
    ['FLOOR(23.5,1)', '23'], ['FLOOR(-23.5,1)', '-24'], ['FLOOR(-23.5,-1)', '-23'],
    ['FLOOR(23.5,-1)', '#NUM!'], ['FLOOR(-23.5,0)', '#DIV/0!'], ['FLOOR(0,0)', '0'],
    ['_xlfn.CEILING.MATH(-5.5,-2,0)', '-4'], ['CEILING.MATH(-5.5,2,-1)', '-6'],
    ['CEILING.MATH(5.5,-2,1)', '6'], ['CEILING.MATH(-5.5,,1)', '-6'],
    ['FLOOR.MATH(-5.5,-2)', '-6'], ['FLOOR.MATH(-5.5,2,-1)', '-4'],
    ['FLOOR.MATH(5.5,-2,1)', '4'], ['FLOOR.MATH(-5.5,,)', '-6'],
    ['_xlfn.CEILING.PRECISE(-5.5,-2)', '-4'], ['FLOOR.PRECISE(-5.5,-2)', '-6'],
    ['ISO.CEILING(-5.5)', '-5'], ['_xlfn.ISO.CEILING(5.5,-2)', '6'],
    ['CEILING.PRECISE(5.5,)', '6'], ['FLOOR.PRECISE(5.5,D1)', '0'],
    ['FLOOR.MATH(5.5,0,1)', '0'], ['CEILING.PRECISE(5.5,0)', '0'],
    ['CEILING(0.15,0.05)', '0.15'], ['FLOOR(0.3,0.1)', '0.3'],
    ['CEILING(0.1+0.2,0.1)', '0.3'], ['CEILING(0.61,0.1)', '0.7'],
    ['FLOOR(100000000000000.125,1)', '100000000000000'],
    ['CEILING(1e-300,1e300)', '1e+300'], ['FLOOR(-1e-300,1e300)', '-1e+300'],
    ['CEILING(1e300,1e-300)', '1e+300'], ['CEILING(1.7e308,1e308)', '#NUM!'],
    ['FLOOR(3)', '#VALUE!'], ['ISO.CEILING()', '#VALUE!'], ['FLOOR.PRECISE(1,2,3)', '#VALUE!'],
    ['CEILING("bad",2)', '#VALUE!'], ['FLOOR.MATH(-5,2,NA())', '#N/A'],
    ['TEXTJOIN("|",FALSE,IFERROR(FLOOR({3,-3,5},{2,-2,0}),"err"))', '2|-2|err'],
    ['TEXTJOIN("|",FALSE,CEILING.MATH({-5.5,-5.5,5.5},2,{0,1,1}))', '-4|-6|6'],
    ['INDEX(FLOOR.MATH(SEQUENCE(1048576),3),1048576)', '1048575'],
  ])('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });

  it('reads error criteria at the final grid cell through a sparse array', () => {
    const { model, result } = sheet(['#N/A'], 'INDEX(COUNTIF(A:A,A:XFD),1048576,16384)');
    model.rows[0].cells[0].valueType = 'error';
    model.rows.push({ index: 1048576, cells: [{
      ref: 'XFD1048576', row: 1048576, column: 16384, value: '#N/A', valueType: 'error'
    }] });
    model.rowCount = 1048576;
    model.columnCount = 16384;
    const visits = vi.spyOn(WorksheetCellIndex.prototype, 'forEachInRange');
    try {
      expect(resolveCellValue(model, result)).toBe('1');
      expect(visits.mock.calls.length).toBeLessThan(5);
    } finally { visits.mockRestore(); }
  });
});

describe('nearest multiples and truncation', () => {
  it.each([
    ['ROUND(305.71/400,5)', '0.76428'], ['ROUND(-305.71/400,5)', '-0.76428'],
    ['ROUND(8.4454801128564974,12)', '8.445480112857'],
    ['ROUND(2.67499999999999,2)', '2.67'], ['ROUND(-2.67499999999999,2)', '-2.67'],
    ['ROUND(149.99999999999997,-2)', '200'], ['ROUND(149.999999999999,-2)', '100'],
    ['TEXTJOIN("|",FALSE,ROUND({305.71;-305.71}/400,5))', '0.76428|-0.76428'],
    ['MROUND(10,3)', '9'], ['MROUND(-10,-3)', '-9'], ['MROUND(1.3,0.2)', '1.4'],
    ['MROUND(6.05,0.1)', '6'], ['MROUND(7.05,0.1)', '7.1'], ['MROUND(-4.5,-3)', '-6'],
    ['MROUND(5,-2)', '#NUM!'], ['MROUND(-2,5)', '#NUM!'], ['MROUND(12,0)', '0'],
    ['MROUND(0,-2)', '0'], ['MROUND(12,D1)', '0'], ['MROUND(1e300,1e-300)', '1e+300'],
    ['MROUND(1.7e308,1e308)', '#NUM!'], ['MROUND(1)', '#VALUE!'], ['MROUND(1,)', '#VALUE!'],
    ['MROUND("bad",2)', '#VALUE!'], ['MROUND(TRUE,0)', '#VALUE!'], ['MROUND(1,TRUE)', '#VALUE!'], ['MROUND(1,NA())', '#N/A'],
    ['EVEN(2.3)', '4'], ['EVEN(-2.3)', '-4'], ['EVEN(2)', '2'], ['EVEN(0)', '0'], ['EVEN(-0.5)', '-2'],
    ['ODD(2.3)', '3'], ['ODD(-2.3)', '-3'], ['ODD(-3)', '-3'], ['ODD(0)', '1'], ['ODD(D1)', '1'],
    ['EVEN(NA())', '#N/A'], ['ODD()', '#VALUE!'], ['EVEN(2,3)', '#VALUE!'],
    ['TRUNC(1.234,2)', '1.23'], ['TRUNC(-45.67)', '-45'], ['TRUNC(987.65,-2)', '900'],
    ['TRUNC(-3.14159,1)', '-3.1'], ['TRUNC(31415.92654,3.3)', '31415.926'],
    ['TRUNC(31415.92654,)', '31415'], ['TRUNC(0.29,2)', '0.29'], ['TRUNC(1.23,-309)', '0'],
    ['TRUNC(1.23,309)', '1.23'], ['TRUNC(1,"bad")', '#VALUE!'], ['TRUNC(,1)', '#VALUE!'],
    ['TRUNC(-0.49999999999999956,1)', '-0.5'], ['TRUNC(-0.39999999999999947,1)', '-0.3'],
    ['TEXTJOIN("|",FALSE,IFERROR(MROUND({6.05,7.05,-1},0.1),"bad"))', '6|7.1|bad'],
    ['TEXTJOIN("|",FALSE,TRUNC({123.45;-123.45},{2,-1}))', '123.45|120|-123.45|-120'],
    ['INDEX(ODD(SEQUENCE(1048576)),1048576)', '1048577'],
    ['INDEX(EVEN(SEQUENCE(1048576)-0.5),1048576)', '1048576']
  ])('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });

  it('returns the legacy MROUND error throughout a fixed result area', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    for (const column of [1, 2]) expect(displaySpillCell(summary, 4, column)).toMatchObject({ value: '#VALUE!', valueType: 'error' });
  });
});

describe('powers, logarithms and roots', () => {
  it.each([
    ['EXP(0)', '1'], ['EXP(1)', '2.718281828459045'], ['EXP(-1000)', '0'], ['EXP(1000)', '#NUM!'],
    ['LN(EXP(5))', '5'], ['LN(1)', '0'], ['LN(0)', '#NUM!'], ['LN(-2)', '#NUM!'],
    ['LOG(100)', '2'], ['LOG(100,)', '2'], ['LOG(8,2)', '3'], ['LOG(0.125,0.5)', '3'],
    ['LOG(2,0)', '#NUM!'], ['LOG(2,-1)', '#NUM!'], ['LOG(2,1)', '#DIV/0!'], ['LOG(2,D1)', '#NUM!'],
    ['LOG(0,1)', '#NUM!'], ['LOG10(1000)', '3'], ['LOG10(TRUE)', '0'], ['LOG10(0)', '#NUM!'],
    ['PI()', '3.141592653589793'], ['PI(1)', '#VALUE!'],
    ['POWER(5,2)', '25'], ['POWER(-8,3)', '-512'], ['POWER(-3,-2)', '0.1111111111111111'],
    ['POWER(-8,1/3)', '#NUM!'], ['POWER(0,0)', '#NUM!'], ['POWER(0,-2)', '#DIV/0!'],
    ['POWER(10,400)', '#NUM!'], ['POWER("3",2)', '9'], ['POWER(2,NA())', '#N/A'],
    ['0^0', '#NUM!'], ['0^-2', '#DIV/0!'], ['(-8)^3', '-512'], ['(-8)^0.5', '#NUM!'],
    ['2^(3^2)', '512'], ['(-2)^2^3', '64'],
    ['SIGN(-0.5)', '-1'], ['SIGN(0)', '0'], ['SIGN(0.5)', '1'], ['SIGN(D1)', '0'], ['SIGN(1e400)', '#NUM!'],
    ['SQRT(81)', '9'], ['SQRT(-1)', '#NUM!'], ['SQRT(TRUE)', '1'], ['SQRTPI(1)', '1.7724538509055159'],
    ['SQRTPI(-1)', '#NUM!'], ['SQRTPI(TRUE)', '#VALUE!'], ['SQRTPI(D1)', '0'],
    ['EXP()', '#VALUE!'], ['POWER(2)', '#VALUE!'], ['SQRT("bad")', '#VALUE!'],
    ['TEXTJOIN("|",FALSE,ROUND(LOG({8;9},{2,3}),6))', '3|1.892789|3.169925|2'],
    ['TEXTJOIN("|",FALSE,IFERROR(POWER({0,-2,4},{0,3,0.5}),"err"))', 'err|-8|2'],
    ['INDEX(POWER(SEQUENCE(1048576),2),1048576)', '1099511627776']
  ])('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });

  it('returns the legacy SQRTPI error throughout a fixed result area', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    for (const column of [4, 5]) expect(displaySpillCell(summary, 4, column)).toMatchObject({ value: '#VALUE!', valueType: 'error' });
  });
});

describe('trigonometry and angle conversions', () => {
  it.each([
    ['ROUND(SIN(RADIANS(30)),12)', '0.5'], ['COS(0)', '1'], ['ROUND(TAN(PI()/4),12)', '1'],
    ['ROUND(DEGREES(ASIN(-0.5)),12)', '-30'], ['ROUND(DEGREES(ACOS(-1)),12)', '180'],
    ['ROUND(DEGREES(ATAN(1)),12)', '45'], ['ROUND(DEGREES(_xlfn.ACOT(-1)),12)', '135'],
    ['ROUND(DEGREES(ATAN2(-1,1)),12)', '135'], ['ROUND(DEGREES(ATAN2(0,-2)),12)', '-90'],
    ['ROUND(DEGREES(ATAN2(-1,-0)),12)', '180'], ['ATAN2(D1,0)', '#DIV/0!'],
    ['ATAN2("bad",NA())', '#VALUE!'], ['ATAN2(NA(),1)', '#N/A'], ['ATAN2(1)', '#VALUE!'],
    ['ROUND(_xlfn.COT(PI()/4),12)', '1'], ['ROUND(_xlfn.CSC(-PI()/2),12)', '-1'],
    ['_xlfn.SEC(0)', '1'], ['_xlfn.COT(0)', '#DIV/0!'], ['_xlfn.CSC(D1)', '#DIV/0!'],
    ['_xlfn.COT(2^27)', '#NUM!'], ['_xlfn.CSC(-2^27)', '#NUM!'], ['_xlfn.SEC(2^27)', '#NUM!'],
    ['ROUND(SINH(ASINH(-2.3)),12)', '-2.3'], ['ROUND(COSH(ACOSH(2.3)),12)', '2.3'],
    ['ROUND(TANH(ATANH(0.25)),12)', '0.25'], ['ROUND(_xlfn.COTH(_xlfn.ACOTH(-2)),12)', '-2'],
    ['ROUND(_xlfn.CSCH(1),12)', '0.850918128239'], ['_xlfn.SECH(0)', '1'],
    ['_xlfn.COTH(0)', '#DIV/0!'], ['_xlfn.CSCH(0)', '#DIV/0!'],
    ['_xlfn.COTH(2^27)', '#NUM!'], ['_xlfn.CSCH(-2^27)', '#NUM!'], ['_xlfn.SECH(2^27)', '#NUM!'],
    ['ACOS(-2)', '#NUM!'], ['ASIN(2)', '#NUM!'], ['ACOSH(0)', '#NUM!'],
    ['ATANH(1)', '#NUM!'], ['_xlfn.ACOTH(-1)', '#NUM!'], ['COSH(1000)', '#NUM!'],
    ['SIN(D1)', '0'], ['ROUND(SIN(TRUE),12)', '0.841470984808'], ['SIN("bad")', '#VALUE!'],
    ['DEGREES(NA())', '#N/A'],
    ['TEXTJOIN("|",FALSE,IFERROR(ROUND(DEGREES(ATAN2({1;0},{0,1})),8),"axis"))', '0|45|axis|90'],
    ['TEXTJOIN("|",FALSE,ROUND(SIN(RADIANS({0,30,90})),12))', '0|0.5|1'],
    ['INDEX(COS(SEQUENCE(1048576)*0),1048576)', '1']
  ])('recalculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.includes('|') ? 'text' : expected.startsWith('#') ? 'error' : undefined);
  });
});

describe('radix conversions and bit operations', () => {
  it.each([
    ['_xlfn.BASE(16,2,8)', '00010000', 'text'], ['_xlfn.BASE(31.9,16.6,1)', '1F', 'text'],
    ['_xlfn.BASE(2^53-1,16)', '1FFFFFFFFFFFFF', 'text'], ['_xlfn.BASE(2^53,2)', '#NUM!', 'error'],
    ['_xlfn.BASE(1,1)', '#NUM!', 'error'], ['_xlfn.BASE(1,2,256)', '#NUM!', 'error'],
    ['LEN(_xlfn.BASE(1,2,255))', '255'], ['_xlfn.BASE("bad",2)', '#VALUE!', 'error'],
    ['_xlfn.DECIMAL("fF",16.6)', '255'], ['_xlfn.DECIMAL(111,2.5)', '7'],
    ['_xlfn.DECIMAL("zz",36)', '1295'], ['_xlfn.DECIMAL("11z",2)', '#NUM!', 'error'],
    ['_xlfn.DECIMAL(REPT("0",256),2)', '#VALUE!', 'error'],
    ['BIN2DEC(1000000000)', '-512'], ['BIN2HEX(1111111111,2)', 'FFFFFFFFFF', 'text'],
    ['BIN2OCT(1001,4)', '0011', 'text'], ['BIN2DEC("11111111111")', '#NUM!', 'error'],
    ['BIN2DEC(TRUE)', '#VALUE!', 'error'], ['BIN2DEC(D1)', '0'],
    ['DEC2BIN(511.7)', '111111111', 'text'], ['DEC2BIN(-512.7)', '1000000000', 'text'],
    ['DEC2BIN(512)', '#NUM!', 'error'], ['DEC2BIN(3,1)', '#NUM!', 'error'],
    ['DEC2HEX(64,3.8)', '040', 'text'], ['DEC2OCT(-536870912)', '4000000000', 'text'],
    ['HEX2BIN("FFFFFFFFFE",6)', '1111111110', 'text'], ['HEX2BIN("FFFFFFFF00")', '1100000000', 'text'],
    ['HEX2DEC("f000000000")', '-68719476736'], ['HEX2DEC("ff!")', '#NUM!', 'error'],
    ['HEX2OCT("fffffffffe")', '7777777776', 'text'], ['HEX2OCT("20000000")', '#NUM!', 'error'],
    ['OCT2BIN("7777777777")', '1111111111', 'text'], ['OCT2DEC("4000000000")', '-536870912'],
    ['OCT2HEX("7777777777")', 'FFFFFFFFFF', 'text'], ['OCT2HEX("8")', '#NUM!', 'error'],
    ['_xlfn.BITAND(2^48-1,2^47+1)', '140737488355329'],
    ['_xlfn.BITOR(2^47,2^32+1)', '140741783322625'],
    ['_xlfn.BITXOR(2^48-1,2^47)', '140737488355327'],
    ['_xlfn.BITAND(2.3,1)', '#NUM!', 'error'], ['_xlfn.BITOR(2^48,1)', '#NUM!', 'error'],
    ['_xlfn.BITXOR("bad",1)', '#VALUE!', 'error'], ['_xlfn.BITAND(NA(),1)', '#N/A', 'error'],
    ['_xlfn.BITLSHIFT(25,2.3)', '100'], ['_xlfn.BITRSHIFT(99,-1)', '198'],
    ['_xlfn.BITLSHIFT(99,-1)', '49'], ['_xlfn.BITLSHIFT(1,47)', '140737488355328'],
    ['_xlfn.BITLSHIFT(1,48)', '#NUM!', 'error'], ['_xlfn.BITRSHIFT(1,-48)', '#NUM!', 'error'],
    ['_xlfn.BITRSHIFT(2^48-1,53)', '0'], ['_xlfn.BITRSHIFT(0,54)', '#NUM!', 'error'],
    ['_xlfn.BITRSHIFT(,1)', '#VALUE!', 'error'],
    ['TEXTJOIN("|",FALSE,_xlfn.BASE({1;15},{2,16},4))', '0001|0001|1111|000F', 'text'],
    ['INDEX(_xlfn.BITOR(SEQUENCE(1048576),2^47),1048576)', '140737489403904']
  ])('recalculates %s', (formula, expected, type?: string) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });

  it('preserves shared, legacy array and lifted array calculation in a parsed workbook', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    const shared = summary.rows.find(row => row.index === 11)!.cells[0];
    expect(resolveCellValue(summary, shared)).toBe('03F2');
    expect(shared.valueType).toBe('text');
    for (const column of [5, 6]) expect(displaySpillCell(summary, 10, column)).toMatchObject({ value: '#VALUE!', valueType: 'error' });
    expect(displaySpillCell(summary, 10, 7)?.value).toBe('0');
    expect(displaySpillCell(summary, 10, 8)?.value).toBe('1');
  });
});

describe('complex-number formulas', () => {
  it.each([
    ['COMPLEX(3,1,"j")', '3+j', 'text'], ['COMPLEX(D1,-1)', '-i', 'text'],
    ['COMPLEX(0,0)', '0', 'text'], ['COMPLEX(1,0)', '1', 'text'],
    ['COMPLEX(3,4,"J")', '#VALUE!', 'error'], ['COMPLEX(TRUE,1)', '#VALUE!', 'error'],
    ['COMPLEX(0,-1E-8,"j")', '-1E-08j', 'text'],
    ['IMREAL("-3.25E-3+4E+2j")', '-0.00325'], ['IMAGINARY("-3.25E-3+4E+2j")', '400'],
    ['IMAGINARY("-j")', '-1'], ['IMREAL("i")', '0'], ['IMREAL(D1)', '0'], ['IMABS("3-4i")', '5'],
    ['ROUND(IMARGUMENT("-i"),12)', '-1.570796326795'], ['IMARGUMENT(0)', '#DIV/0!', 'error'],
    ['IMABS("not complex")', '#NUM!', 'error'], ['IMABS("3+4j trailing")', '#NUM!', 'error'],
    ['IMABS(TRUE)', '#VALUE!', 'error'], ['IMABS(NA())', '#N/A', 'error'],
    ['IMABS(A2:A3)', '#VALUE!', 'error'],
    ['IMCONJUGATE("7+25j")', '7-25j', 'text'], ['IMCONJUGATE(15)', '15', 'text'],
    ['IMDIV("-238+240i","10+24i")', '5+12i', 'text'], ['IMDIV("3+i",0)', '#NUM!', 'error'],
    ['IMDIV("3+i","3+j")', '#NUM!', 'error'], ['IMSUB("3+i","3+j")', '#NUM!', 'error'],
    ['IMSUB(3,"2+j")', '1-j', 'text'], ['IMSUM("3+6i","5-2i")', '8+4i', 'text'],
    ['IMPRODUCT("3+4i","5-3i")', '27+11i', 'text'], ['IMPRODUCT("1+2j",30)', '30+60j', 'text'],
    ['IMSUM("3+i","3+j")', '#VALUE!', 'error'], ['IMPRODUCT(D1,"1+j")', '0', 'text'],
    ['IMSUM({"1+j",2,"-j"})', '3', 'text'], ['IMPRODUCT({1,"1+j","1-j"})', '2', 'text'],
    ['IMEXP(0)', '1', 'text'], ['IMLN(0)', '#NUM!', 'error'],
    ['IMLN("3+4i")', '1.6094379124341+0.927295218001612i', 'text'],
    ['IMLOG10("3+4i")', '0.698970004336019+0.402719196273373i', 'text'],
    ['IMLOG2("3+4i")', '2.32192809488736+1.33780421245098i', 'text'],
    ['ROUND(IMREAL(IMPOWER("2+3i",3)),12)', '-46'], ['ROUND(IMAGINARY(IMPOWER("2+3j",3)),12)', '9'],
    ['IMSQRT("3+4i")', '2+i', 'text'], ['IMSQRT("3-4j")', '2-j', 'text'],
    ['ROUND(IMAGINARY(IMSQRT(-4)),12)', '2'],
    ['IMSIN(0)', '0', 'text'], ['IMCOS(0)', '1', 'text'], ['_xlfn.IMSINH(0)', '0', 'text'],
    ['_xlfn.IMCOSH(0)', '1', 'text'], ['_xlfn.IMTAN(0)', '0', 'text'],
    ['_xlfn.IMCOT(0)', '#NUM!', 'error'], ['_xlfn.IMCSC(0)', '#NUM!', 'error'], ['_xlfn.IMCSCH(0)', '#NUM!', 'error'],
    ['_xlfn.IMCOT(1E-200)', '1E+200', 'text'],
    ['_xlfn.IMSEC(0)', '1', 'text'], ['_xlfn.IMSECH(0)', '1', 'text'],
    ['ROUND(IMAGINARY(_xlfn.IMTAN("4+3i")),12)', '1.000709536067'],
    ['IMABS(IMDIV("1E300+1E300i","1E300+1E300i"))', '1'],
    ['LET(values,COMPLEX({1;2},{1,2},"j"),TEXTJOIN("|",FALSE,IMCONJUGATE(values)))', '1-j|1-2j|2-j|2-2j', 'text'],
    ['INDEX(IMREAL(COMPLEX(SEQUENCE(1048576),1)),1048576)', '1048576']
  ])('recalculates %s', (formula, expected, type?: string) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });
});

describe('factorials and permutations', () => {
  it.each([
    ['FACT(5.7)', '120'], ['FACT(TRUE)', '1'], ['FACT(D1)', '1'],
    ['FACT(-0.5)', '#NUM!'], ['FACT(171)', '#NUM!'], ['FACT()', '#VALUE!'],
    ['FACTDOUBLE(7)', '105'], ['FACTDOUBLE("8.6")', '384'], ['FACTDOUBLE(-1)', '1'],
    ['FACTDOUBLE(-1.1)', '#NUM!'], ['FACTDOUBLE(TRUE)', '#VALUE!'], ['FACTDOUBLE(D1)', '1'],
    ['FACTDOUBLE(301)', '#NUM!'], ['FACTDOUBLE(1e100)', '#NUM!'],
    ['PERMUT(10,2.3)', '90'], ['PERMUT(1000000000,1)', '1000000000'],
    ['PERMUT(10,0)', '1'], ['PERMUT(0,0)', '#NUM!'], ['PERMUT(5,6)', '#NUM!'],
    ['PERMUT(1000000000,171)', '#NUM!'], ['PERMUT(10,NA())', '#N/A'],
    ['TEXTJOIN("|",FALSE,FACT({0,3,5}))', '1|6|120'],
    ['TEXTJOIN("|",FALSE,PERMUT(5,{0,1,2}))', '1|5|20'],
    ['INDEX(FACT(MOD(SEQUENCE(1048576),7)),1048576)', '24']
  ])('recalculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });

  it('renders legacy permutation and double factorial results across their declared ranges', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    expect(displaySpillCell(summary, 6, 4)?.value).toBe('720');
    for (const column of [5, 6]) expect(displaySpillCell(summary, 6, column)).toMatchObject({ value: '#VALUE!', valueType: 'error' });
  });
});

describe('CONVERT', () => {
  it.each([
    ['CONVERT("2.5","ft","in")', 30],
    ['CONVERT(1,"lbm","kg")', 0.45359237],
    ['CONVERT(1,"u","g")', 1.660538782e-24],
    ['CONVERT(1,"pc","km")', 30856775812815.531],
    ['CONVERT(1,"pc","J")', 4.184e-12],
    ['CONVERT(4.184e-12,"J","pc")', 1],
    ['CONVERT(1,"d","hr")', 24],
    ['CONVERT(1,"p","Pa")', 1],
    ['CONVERT(1,"lbf","N")', 4.4482216152605005],
    ['CONVERT(1,"HP","w")', 745.69987158227025],
    ['CONVERT(1,"ga","T")', 1e-4],
    ['CONVERT(1,"kibyte","bit")', 8192],
    ['CONVERT(1,"Mibit","kbit")', 1048.576],
    ['CONVERT(1,"kbyte","kibyte")', 1000 / 1024],
    ['CONVERT(68,"F","cel")', 20],
    ['CONVERT(0,"C","F")', 32],
    ['CONVERT(-459.67,"F","K")', 0],
    ['CONVERT(1,"Rank","K")', 5 / 9],
    ['CONVERT(0.3,"kK","C")', 26.85],
    ['CONVERT(4,"Reau","C")', 5],
    ['CONVERT(1,"dam^2","m2")', 100],
    ['CONVERT(1,"cm^3","ml")', 1],
    ['CONVERT(1,"Pang3","L")', 1e18],
    ['CONVERT(1,"m/h","mmph")', 1 / 1.609344]
  ] as const)('recalculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const actual = resolveCellValue(model, result);
    if (expected === 0) expect(actual).toBe('0');
    else expect(Number(actual) / expected).toBeCloseTo(1, 13);
    expect(result.valueType).toBeUndefined();
  });

  it.each([
    ['CONVERT(1,"m","sec")', '#N/A'],
    ['CONVERT(1,"lbm","KG")', '#N/A'],
    ['CONVERT(1,"mC","F")', '#N/A'],
    ['CONVERT(1,"kim","m")', '#N/A'],
    ['CONVERT(1,"kmph ","mph")', '#N/A'],
    ['CONVERT(TRUE,"C","F")', '#VALUE!'],
    ['CONVERT(,"m","ft")', '#VALUE!'],
    ['CONVERT("length","m","ft")', '#VALUE!'],
    ['CONVERT(1,#REF!,"m")', '#REF!'],
    ['CONVERT(1e307,"Ym","ym")', '#NUM!']
  ] as const)('keeps the typed error for %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe('error');
  });

  it('recalculates shared formulas and legacy arrays across sheets', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    for (const [ref, expected] of [['A15', '81920'], ['A16', '0'], ['D15', '20'], ['XEU1048576', '6']]) {
      const cell = summary.rows.flatMap(row => row.cells).find(cell => cell.ref === ref)!;
      expect(resolveCellValue(summary, cell)).toBe(expected);
    }
    for (const column of [2, 3]) {
      expect(displaySpillCell(summary, 15, column)).toMatchObject({ value: '#VALUE!', valueType: 'error' });
    }
  });
});

describe('normal and lognormal formulas', () => {
  it.each([
    ['_xlfn.NORM.S.DIST(0,)', 0.3989422804014327],
    ['_xlfn.NORM.S.DIST(-12,TRUE)', 1.776482112077679e-33],
    ['NORMDIST(75,70,5,FALSE)', 0.04839414490382867],
    ['NORMDIST(75,70,5,"TRUE")', 0.8413447460685429],
    ['_xlfn.NORM.INV(0.975,10,2)', 13.919927969080108],
    ['_xlfn.NORM.S.INV(1E-300)', -37.0470962993612],
    ['NORMSINV(0.5)', 0],
    ['LOGNORMDIST(1,0,1)', 0.5],
    ['_xlfn.LOGNORM.DIST(1,0,2,FALSE)', 0.19947114020071635],
    ['_xlfn.LOGNORM.INV(0.5,1,2)', Math.E],
    ['_xlfn.PHI(1)', 0.24197072451914337],
    ['_xlfn.GAUSS(-1E-12)', -3.989422804014327e-13],
    ['STANDARDIZE(175,"160",20)', 0.75],
    ['ERF(8,9)', 1.1224296759279752e-29],
    ['ERF(-8,-9)', -1.1224296759279752e-29],
    ['ERF(1,1.000000000000001)', 4.608619013308715e-16],
    ['_xlfn.ERF.PRECISE(-1)', -0.8427007929497149],
    ['_xlfn.ERFC.PRECISE(10)', 2.088487583762545e-45]
  ] as const)('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const value = resolveCellValue(model, result);
    if (expected === 0) expect(value).toBe('0');
    else expect(Number(value) / expected).toBeCloseTo(1, 12);
    expect(result.valueType).toBeUndefined();
  });

  it.each([
    ['_xlfn.NORM.S.DIST(1,"1")', '#VALUE!'],
    ['_xlfn.NORM.DIST(0,0,0,TRUE)', '#NUM!'],
    ['NORMINV(1,0,1)', '#NUM!'],
    ['NORMSINV(#REF!)', '#REF!'],
    ['LOGNORMDIST(0,0,1)', '#NUM!'],
    ['LOGINV(0.5,1000,1)', '#NUM!'],
    ['_xlfn.GAUSS()', '#VALUE!'],
    ['ERFC(FALSE)', '#VALUE!'],
    ['_xlfn.ERF.PRECISE(0,1)', '#VALUE!']
  ] as const)('preserves the worksheet error for %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe('error');
  });

  it('recalculates shared formulas and declared array followers', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    for (const [column, expected] of ['0.5', '0.841345', '0.97725'].entries()) {
      expect(displaySpillCell(summary, 17, column + 2)?.value).toBe(expected);
    }
    for (const [ref, expected] of [['A17', '0.5'], ['A18', '0.158655'], ['XET1048576', '0.5']]) {
      const cell = summary.rows.flatMap(row => row.cells).find(cell => cell.ref === ref)!;
      expect(resolveCellValue(summary, cell)).toBe(expected);
    }
  });
});

describe('gamma and chi-square formulas', () => {
  it.each([
    ['_xlfn.GAMMA(13)', 479001600], ['_xlfn.GAMMA(-0.5)', -2 * Math.sqrt(Math.PI)],
    ['GAMMALN(0.1)', 2.2527126517342055], ['_xlfn.GAMMALN.PRECISE(2)', 0],
    ['GAMMADIST(5,10,30,FALSE)', 7.715641587812937e-15],
    ['_xlfn.GAMMA.DIST(0,1,4,FALSE)', 0.25], ['_xlfn.GAMMA.DIST(0.2,0.3,1,TRUE)', 0.6575067242697217],
    ['GAMMAINV(0.4,0.7,32)', 8.821762370852067], ['_xlfn.GAMMA.INV(0,3,2)', 0],
    ['_xlfn.CHISQ.DIST(5,10.9,FALSE)', 0.06680094289054264], ['_xlfn.CHISQ.DIST(0,4,TRUE)', 0],
    ['CHIDIST(200,2)', Math.exp(-100)], ['_xlfn.CHISQ.DIST.RT(200,2)', Math.exp(-100)],
    ['_xlfn.CHISQ.DIST.RT(10000000000,10000000000)', 0.4999981193680548],
    ['_xlfn.CHISQ.INV(0.1,9)', 4.168159008146107], ['CHIINV(1E-300,2)', -2 * Math.log(1e-300)],
    ['_xlfn.CHISQ.INV.RT(0.01,100)', 135.80672317102679]
  ] as const)('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const value = resolveCellValue(model, result);
    if (expected === 0) expect(value).toBe('0');
    else expect(Number(value) / expected).toBeCloseTo(1, 11);
    expect(result.valueType).toBeUndefined();
  });

  it.each([
    ['GAMMA(0)', '#NUM!'], ['GAMMA(-3)', '#NUM!'], ['GAMMA(172)', '#NUM!'],
    ['GAMMALN(-0.5)', '#NUM!'], ['GAMMALN("invalid")', '#VALUE!'],
    ['GAMMADIST(0,0.5,1,FALSE)', '#DIV/0!'], ['GAMMADIST(1,2,0,TRUE)', '#NUM!'],
    ['GAMMAINV(1,3,2)', '#NUM!'], ['CHIDIST(-1,2)', '#NUM!'],
    ['_xlfn.CHISQ.INV(0.4,0.9)', '#NUM!'], ['_xlfn.CHISQ.DIST.RT(5,10000000001)', '#NUM!'],
    ['_xlfn.CHISQ.INV.RT(0,4)', '#NUM!'], ['_xlfn.CHISQ.DIST(1,2,"1")', '#VALUE!'],
    ['CHIINV(NA(),2)', '#N/A']
  ] as const)('preserves the worksheet error for %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe('error');
  });

  it('evaluates shared and array formulas through the final row', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    expect([2, 3, 4].map(column => displaySpillCell(summary, 19, column)?.value)).toEqual(['#NUM!', '0.632121', '0.864665']);
    for (const [ref, expected] of [['A19', '24'], ['A20', '2'], ['XES1048576', '12']]) {
      const cell = summary.rows.flatMap(row => row.cells).find(cell => cell.ref === ref)!;
      expect(resolveCellValue(summary, cell)).toBe(expected);
    }
  });
});

describe('Poisson and binomial formulas', () => {
  it.each([
    ['POISSON(0,,)', 1], ['POISSON(2.9,5,FALSE)', 0.08422433748856833],
    ['_xlfn.POISSON.DIST(2,5,TRUE)', 0.12465201948308114],
    ['BINOMDIST(0,,,)', 1], ['BINOMDIST(6,10,0.5,FALSE)', 0.205078125],
    ['_xlfn.BINOM.DIST(1,1000000000,1E-8,TRUE)', 0.0004993992069573652],
    ['_xlfn.BINOM.DIST(50000000000000,1E14,0.5,TRUE)', 0.500000039894228],
    ['_xlfn.BINOM.DIST(2,2,1,FALSE)', 1], ['BINOMDIST(1,2,1,TRUE)', 0],
    ['_xlfn.BINOM.DIST.RANGE(5,0.1,0.2,FALSE)', 0.59049],
    ['_xlfn.BINOM.DIST.RANGE(60,0.75,48)', 0.0839749674290475],
    ['_xlfn.BINOM.DIST.RANGE(1E10,0.4,3999999900,3999999950)', 0.00041531163096408227],
    ['_xlfn.BINOM.DIST.RANGE(1E10,0.5,5000500000,5000500500)', 7.336915786766286e-25],
    ['CRITBINOM(2,0.5,0.75)', 1], ['_xlfn.BINOM.INV(6.9,0.5,0.75)', 4],
    ['_xlfn.BINOM.INV(1,0.2,0.8)', 0], ['_xlfn.BINOM.INV(0,0.5,0.3)', 0],
    ['_xlfn.BINOM.INV(5,0.5,0.8125)', 3], ['_xlfn.BINOM.INV(5,0.5,0.812500000000001)', 4],
    ['NEGBINOMDIST(10,5,0.25)', 0.05504866037517786],
    ['_xlfn.NEGBINOM.DIST(10,5,0.25,TRUE)', 0.3135140584781766]
  ] as const)('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const value = resolveCellValue(model, result);
    if (expected === 0) expect(value).toBe('0');
    else expect(Number(value) / expected).toBeCloseTo(1, 9);
    expect(result.valueType).toBeUndefined();
  });

  it.each([
    ['POISSON(1,-1,FALSE)', '#NUM!'], ['POISSON(1,2,"1")', '#VALUE!'],
    ['BINOMDIST(4,3,0.3,FALSE)', '#NUM!'], ['BINOMDIST(1,2,1.1,FALSE)', '#NUM!'],
    ['_xlfn.BINOM.DIST.RANGE(3,-1,0.2,"TRUE")', '#VALUE!'],
    ['_xlfn.BINOM.DIST.RANGE(3,0.4,2,1)', '#NUM!'],
    ['_xlfn.BINOM.INV(4,0,0.5)', '#NUM!'], ['CRITBINOM(4,0.4,1)', '#NUM!'],
    ['NEGBINOMDIST(4,2,)', '#NUM!'], ['NEGBINOMDIST(0,1,1)', '#NUM!'],
    ['_xlfn.NEGBINOM.DIST(1,0.9,0.5,TRUE)', '#NUM!'],
    ['_xlfn.NEGBINOM.DIST(1,2,NA(),TRUE)', '#N/A']
  ] as const)('preserves the worksheet error for %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe('error');
  });

  it('evaluates shared and array formulas and a cross-sheet inverse through the final row', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    expect([2, 3, 4].map(column => displaySpillCell(summary, 21, column)?.value)).toEqual(['#NUM!', '0.124652', '0.615961']);
    for (const [ref, expected] of [['A21', '1'], ['A22', '0.25'], ['XER1048576', '4']]) {
      const cell = summary.rows.flatMap(row => row.cells).find(cell => cell.ref === ref)!;
      expect(resolveCellValue(summary, cell)).toBe(expected);
    }
  });
});

describe('multinomial, numeric tests and subset percentages', () => {
  it.each([
    ['MULTINOMIAL(2,3,4)', '1260'], ['MULTINOMIAL({1.9;2.7},3)', '60'], ['MULTINOMIAL(1000000000,1)', '1000000001'],
    ['MULTINOMIAL("3",1)', '4'], ['MULTINOMIAL(5000,5000)', '#NUM!'], ['MULTINOMIAL(-0.2,1)', '#NUM!'],
    ['MULTINOMIAL(TRUE,1)', '#VALUE!'], ['MULTINOMIAL(5000,5000,NA())', '#N/A'],
    ['DELTA(0)', '1'], ['DELTA(2.3,"2.3")', '1'], ['DELTA(2,)', '0'], ['DELTA(TRUE,1)', '#VALUE!'],
    ['GESTEP(-1)', '0'], ['GESTEP(5,"5")', '1'], ['GESTEP(NA(),0)', '#N/A'], ['GESTEP(,2)', '#VALUE!'],
    ['PERCENTOF({2,3;4,1},{5;5;10})', '0.5'], ['PERCENTOF({3;TRUE;"3"},12)', '0.25'],
    ['PERCENTOF({2;3},{4;-4})', '#DIV/0!'], ['PERCENTOF(NA(),100)', '#NUM!'], ['PERCENTOF(1,{2;#REF!})', '#NUM!'],
    ['PERCENTOF(FILTER({2;4},{FALSE;FALSE}),10)', '#CALC!'], ['PERCENTOF(1E308,1E-308)', '#NUM!']
  ] as const)('recalculates %s with its saved result type', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : undefined);
  });

  it('visits weighted repetitions of calculated ranges without expanding them', () => {
    const percent = sheet(['4', '9'], 'PERCENTOF(A:A+1,A:A+2)');
    expect(Number(resolveCellValue(percent.model, percent.result))).toBeCloseTo((1048576 + 13) / (2097152 + 13), 15);
    const counts = sheet(['2', '3'], 'MULTINOMIAL(A:A+0)');
    expect(resolveCellValue(counts.model, counts.result)).toBe('10');
    const tooLarge = sheet(['1'], 'MULTINOMIAL(A:A+1)');
    expect(resolveCellValue(tooLarge.model, tooLarge.result)).toBe('#NUM!');
  });

  it('recalculates ordinary, shared and declared arrays through the final cross-sheet rows', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    expect([4, 5].map(column => displaySpillCell(summary, 46, column)?.value)).toEqual(['0.5', '0.5']);
    for (const [ref, expected] of [['A46', '1'], ['A47', '0'], ['B46', '1'], ['C46', '1260'], ['F46', '#NUM!'], ['XFB1048574', '0.5']]) {
      const cell = summary.rows.flatMap(row => row.cells).find(cell => cell.ref === ref)!;
      expect(resolveCellValue(summary, cell)).toBe(expected);
    }
  });
});

describe('numeric and text type conversions', () => {
  it.each([
    ['N(12.5)', '12.5', undefined], ['N(TRUE)', '1', undefined], ['N(FALSE)', '0', undefined],
    ['N("12")', '0', undefined], ['N(D1)', '0', undefined], ['N(DATE(1900,3,1))', '61', undefined],
    ['T("042")', '042', 'text'], ['T(12)', '', 'text'], ['T(TRUE)', '', 'text'], ['T(D1)', '', 'text'],
    ['N(NA())', '#N/A', 'error'], ['T(1/0)', '#DIV/0!', 'error'],
    ['N()', '#VALUE!', 'error'], ['T("a","b")', '#VALUE!', 'error']
  ] as const)('recalculates %s with the correct value type', (formula, expected, type) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });

  it('repeats the first converted value in legacy array formulas', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    const { cells } = summary.rows.find(row => row.index === 47)!;
    expect([2, 3, 4, 5, 6, 7, 8, 9].map(column => {
      const cell = displaySpillCell(summary, 47, column, cells.find(cell => cell.column === column))!;
      return [resolveCellValue(summary, cell), cell.valueType];
    })).toEqual([
      ['1', undefined], ['1', undefined], ['1', undefined], ['#REF!', 'error'],
      ['', 'text'], ['042', 'text'], ['042', 'text'], ['#DIV/0!', 'error']
    ]);
  });
});

describe('logical and text-aware aggregates', () => {
  it.each([
    ['AVERAGEA({4;"20";TRUE;FALSE})', '1.25', undefined],
    ['AVERAGEA("2",TRUE)', '1.5', undefined],
    ['MAXA({-4;"99";TRUE})', '1', undefined],
    ['MINA({8;"99";TRUE})', '0', undefined],
    ['MAXA(-5,D1)', '-5', undefined],
    ['AVERAGEA("")', '#VALUE!', 'error'],
    ['AVERAGEA(D:D)', '#DIV/0!', 'error'],
    ['MINA({1;#N/A})', '#N/A', 'error'],
    ['AND(TRUE,"0")', 'TRUE', 'boolean'],
    ['AND(TRUE,"ciao",#REF!,"0")', '#REF!', 'error'],
    ['OR(TRUE,"0",#REF!)', '#REF!', 'error'],
    ['OR("text")', '#VALUE!', 'error'],
    ['AND({TRUE;"FALSE";FALSE},"0")', 'FALSE', 'boolean'],
    ['OR({FALSE;"TRUE";2})', 'TRUE', 'boolean'],
    ['AND({TRUE;FALSE;#N/A},"0")', '#N/A', 'error'],
    ['_xlfn.XOR(TRUE,TRUE,TRUE)', 'TRUE', 'boolean'],
    ['_xlfn.XOR({TRUE;"TRUE";FALSE;2},FALSE)', 'FALSE', 'boolean'],
    ['_xlfn.XOR({"FALSE";"TRUE"})', '#VALUE!', 'error'],
    ['_xlfn.XOR("0",TRUE)', '#VALUE!', 'error'],
    ['_xlfn.XOR(TRUE,"0",#REF!)', '#REF!', 'error']
  ] as const)('recalculates %s with the saved result type', (formula, expected, type) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });

  it('converts direct date text in the workbook calculation locale', () => {
    vi.stubGlobal('navigator', { language: 'en-GB' });
    try {
      const date = sheet(['1'], 'MAXA(-1,"29/02/1900")');
      expect(resolveCellValue(date.model, date.result)).toBe('60');
    } finally { vi.unstubAllGlobals(); }
  });

  it('reduces repeated values across the entire Excel grid by weight', () => {
    const even = sheet(['1'], '_xlfn.XOR(_xlfn.SEQUENCE(1048576,16384,1,0))');
    const odd = sheet(['1'], '_xlfn.XOR(_xlfn.SEQUENCE(1048575,16383,1,0))');
    const average = sheet(['1'], 'AVERAGEA(_xlfn.SEQUENCE(1048576,16384,1E300,0))');
    const any = sheet(['1'], 'OR(_xlfn.SEQUENCE(1048576,16384,0,0),"text")');
    expect(resolveCellValue(even.model, even.result)).toBe('FALSE');
    expect(resolveCellValue(odd.model, odd.result)).toBe('TRUE');
    expect(resolveCellValue(average.model, average.result)).toBe('1e+300');
    expect(resolveCellValue(any.model, any.result)).toBe('FALSE');
  });

  it('recalculates shared, declared array and full-column formulas with typed cells', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    const cells = new Map(summary.rows.flatMap(row => row.cells.map(cell => [cell.ref, cell])));
    for (const [ref, expected] of [['A48', '3'], ['B48', '0'], ['C48', '0'], ['D48', 'TRUE'], ['D49', 'FALSE'],
      ['G48', '#REF!'], ['H48', '#DIV/0!'], ['XEZ1048574', '4'], ['XFA1048574', 'TRUE']]) {
      expect(resolveCellValue(summary, cells.get(ref)!)).toBe(expected);
    }
    expect([5, 6].map(column => {
      const cell = displaySpillCell(summary, 48, column)!;
      return [cell.value, cell.valueType];
    })).toEqual([['TRUE', 'boolean'], ['TRUE', 'boolean']]);
  });
});

describe('value and array serialization', () => {
  it.each([
    ['_xlfn.VALUETOTEXT("a""b",1)', '"a""b"', 'text'],
    ['_xlfn.VALUETOTEXT("01")', '01', 'text'],
    ['_xlfn.VALUETOTEXT(#REF!)', '#REF!', 'text'],
    ['_xlfn.VALUETOTEXT(D1,1)', '', 'text'],
    ['_xlfn.VALUETOTEXT(TRUE,"1.99")', 'TRUE', 'text'],
    ['_xlfn.VALUETOTEXT(0,#N/A)', '#N/A', 'error'],
    ['_xlfn.VALUETOTEXT(4,2)', '#VALUE!', 'error'],
    ['_xlfn.ARRAYTOTEXT({1,"x";TRUE,#N/A})', '1, x, TRUE, #N/A', 'text'],
    ['_xlfn.ARRAYTOTEXT({1,"x";TRUE,#N/A},1)', '{1,"x";TRUE,#N/A}', 'text'],
    ['_xlfn.ARRAYTOTEXT({""},1)', '{""}', 'text'],
    ['_xlfn.ARRAYTOTEXT(D1,1)', '#VALUE!', 'error'],
    ['_xlfn.ARRAYTOTEXT(D1:D2,1)', '{;}', 'text'],
    ['_xlfn.ARRAYTOTEXT(D1:D2,0)', ', ', 'text'],
    ['_xlfn.ARRAYTOTEXT(D:XFD,0)', '#VALUE!', 'error']
  ] as const)('evaluates %s as %s', (formula, expected, type) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });

  it('keeps strict numeric tokens distinct from column separators in a decimal-comma locale', () => {
    vi.stubGlobal('navigator', { language: 'de-DE' });
    try {
      const concise = sheet(['1'], '_xlfn.VALUETOTEXT(1.9)');
      const strict = sheet(['1'], '_xlfn.ARRAYTOTEXT({1.9,2.3},1)');
      expect(resolveCellValue(concise.model, concise.result)).toBe('1,9');
      expect(resolveCellValue(strict.model, strict.result)).toBe('{1.9,2.3}');
    } finally { vi.unstubAllGlobals(); }
  });

  it('bounds text length without scanning individual blank cells', () => {
    const reads = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      const fits = sheet(['1'], '_xlfn.ARRAYTOTEXT(D1:D32766,1)');
      const exceeds = sheet(['1'], '_xlfn.ARRAYTOTEXT(D1:D32767,1)');
      expect(resolveCellValue(fits.model, fits.result)).toBe('{' + ';'.repeat(32765) + '}');
      expect(resolveCellValue(exceeds.model, exceeds.result)).toBe('#VALUE!');
      expect(reads.mock.calls.length).toBeLessThan(25);
    } finally { reads.mockRestore(); }
  });

  it('recalculates shared text and declared arrays and retains errors as text', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    const cells = new Map(summary.rows.flatMap(row => row.cells.map(cell => [cell.ref, cell])));
    for (const [ref, expected] of [['A50', '2+j'], ['A51', '"2+j"'], ['G50', '#VALUE!'],
      ['XFA1048573', '{;;6}'], ['XFB1048573', '"6-j"']]) {
      expect(resolveCellValue(summary, cells.get(ref)!)).toBe(expected);
    }
    expect([2, 3, 4, 5, 6].map(column => {
      const cell = displaySpillCell(summary, 50, column)!;
      return [cell.value, cell.valueType];
    })).toEqual([
      ['1.9, 2, TRUE, #N/A', 'text'], ['{1.9,2;TRUE,#N/A}', 'text'], ['#VALUE!', 'error'],
      ['#REF!', 'text'], ['"a""b"', 'text']
    ]);
  });
});

describe('trimmed means', () => {
  it.each([
    ['TRIMMEAN({0;4;4;7;100},0.6)', '5'],
    ['TRIMMEAN({0;4;4;7;100},0.8)', '4'],
    ['TRIMMEAN({-100;2;"9";TRUE;10;12;24},"40%")', '8'],
    ['TRIMMEAN({0;4;4;7;100},)', '23'],
    ['TRIMMEAN({-1E308;-1E308;1E308;1E308},0)', '0'],
    ['TRIMMEAN({1E308;1E308},0)', '1e+308'],
    ['TRIMMEAN({10},0.999999999999999)', '10'],
    ['TRIMMEAN({"text";FALSE},0)', '#DIV/0!'],
    ['TRIMMEAN({0;4;7},1)', '#NUM!'],
    ['TRIMMEAN({0;4;7},-0.1)', '#NUM!'],
    ['TRIMMEAN({0;4;#N/A;100},0.8)', '#N/A'],
    ['TRIMMEAN({0;4;7},"missing")', '#VALUE!']
  ] as const)('calculates %s and retains error types', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : undefined);
  });

  it('counts sparse repetitions and removes only the part of a boundary group that is trimmed', () => {
    const { model, result } = sheet(['-9', '9', '19'], 'TRIMMEAN(A1:A1000000+5,2E-6)');
    expect(Number(resolveCellValue(model, result))).toBeCloseTo(5 + 9 / 999998, 13);
    const weighted = sheet(['-9', '9', '19'], 'TRIMMEAN(A1:A1000000+5,0.75)');
    expect(resolveCellValue(weighted.model, weighted.result)).toBe('5');
  });

  it('reuses one sample for shared and declared array formulas and reads the final source row', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    expect([2, 3, 4, 5].map(column => displaySpillCell(summary, 44, column)?.value)).toEqual(['23', '5', '4', '#NUM!']);
    for (const [ref, expected] of [['A44', '23'], ['A45', '5'], ['XFC1048574', '126']]) {
      const cell = summary.rows.flatMap(row => row.cells).find(cell => cell.ref === ref)!;
      expect(resolveCellValue(summary, cell)).toBe(expected);
    }
  });
});

describe('hypergeometric formulas', () => {
  it.each([
    ['HYPGEOMDIST(0,,,)', 1], ['_xlfn.HYPGEOM.DIST(0,,,,)', 1],
    ['HYPGEOMDIST(1.9,"4",8.7,20.2)', 0.3632610939112487],
    ['HYPGEOM.DIST(1,4,8,20,"TRUE")', 0.46542827657378744],
    ['HYPGEOM.DIST(3,4,8,20,TRUE)', 0.9855521155830753],
    ['HYPGEOMDIST(0,10,8,12)', 0], ['HYPGEOM.DIST(0,10,8,12,TRUE)', 0],
    ['HYPGEOMDIST(9,4,8,20)', 0], ['HYPGEOM.DIST(9,4,8,20,TRUE)', 1],
    ['HYPGEOMDIST(8,12,8,12)', 1], ['HYPGEOMDIST(1,1,1,1000000000000)', 1e-12],
    ['HYPGEOMDIST(1,999999999999,1,1000000000000)', 0.999999999999],
    ['HYPGEOM.DIST(250000000,500000000,500000000,1000000000,TRUE)', 0.5000252313252013]
  ] as const)('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const value = Number(resolveCellValue(model, result));
    if (!expected || expected === 1) expect(value).toBe(expected);
    else expect(value / expected).toBeCloseTo(1, 11);
    expect(result.valueType).toBeUndefined();
  });

  it.each([
    ['HYPGEOMDIST(-1,4,8,20)', '#NUM!'], ['HYPGEOMDIST(2,20,8,19)', '#NUM!'],
    ['HYPGEOM.DIST(2,2,8,7,TRUE)', '#NUM!'], ['HYPGEOM.DIST(2,4,8,20,"1")', '#VALUE!'],
    ['HYPGEOM.DIST(2,4,8,20)', '#VALUE!'], ['HYPGEOMDIST(NA(),4,8,20)', '#N/A']
  ] as const)('preserves the worksheet error for %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe('error');
  });

  it('recalculates shared and declared arrays with a cross-sheet result near the workbook end', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    expect([2, 3, 4].map(column => displaySpillCell(summary, 42, column)?.value)).toEqual(['#NUM!', '0.465428', '1']);
    for (const [ref, expected] of [['A42', '0.363261'], ['A43', '0.381424'], ['XFD1048574', '0.962074']]) {
      const cell = summary.rows.flatMap(row => row.cells).find(cell => cell.ref === ref)!;
      expect(resolveCellValue(summary, cell)).toBe(expected);
    }
  });

  it('retains the source formula when the probability tail exceeds the calculation budget', () => {
    const formula = 'HYPGEOM.DIST(250000000000,500000000000,500000000000,1000000000000,TRUE)';
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(`=${formula}`);
    expect(result.valueType).toBeUndefined();
  });
});

describe('beta distribution formulas', () => {
  it.each([
    ['BETADIST(2,2,3,1,5)', 0.26171875], ['_xlfn.BETA.DIST(2,2,3,FALSE,1,5)', 0.421875],
    ['BETA.DIST(0,1,3,FALSE)', 3], ['BETA.DIST(1,4,1,FALSE)', 4],
    ['BETA.DIST(0,2,2,TRUE)', 0], ['BETA.DIST(1,0.5,0.5,TRUE)', 1],
    ['BETA.DIST(0,1,1,TRUE,-1E308,1E308)', 0.5], ['BETA.DIST(1E-300,1,2,TRUE)', 2e-300],
    ['BETAINV(0.26171875,2,3,1,5)', 2], ['_xlfn.BETA.INV(1,3,2,1,5)', '#NUM!'],
    ['BETA.INV(0.25,1,1,,-4)', '#NUM!'], ['BETA.INV(0.25,1,1,,4)', 1],
    ['BETA.INV(0.5,2,2,-1E308,1E308)', 0], ['BETA.INV(0.5,2,2,8E307,1E308)', 9e307],
    ['BETA.INV(1E-200,0.5,0.5,0,1E300)', Math.PI ** 2 / 4 * 1e-100],
    ['BETA.DIST(0,0.5,1,FALSE)', '#DIV/0!'], ['BETA.DIST(1,1,0.5,FALSE)', '#DIV/0!'],
    ['BETA.DIST(0.5,2,2,TRUE,1,0)', '#NUM!'], ['BETADIST(0.25,,3)', '#NUM!'],
    ['BETA.INV(0,2,2)', '#NUM!'], ['BETA.DIST(0.25,2,2,NA())', '#N/A'],
    ['TEXTJOIN("|",FALSE,IFERROR(ROUND(BETA.DIST({-1,0,0.5,1},2,2,TRUE),8),"bad"))', 'bad|0|0.5|1']
  ] as const)('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const value = resolveCellValue(model, result);
    if (typeof expected === 'string' || expected === 0) expect(value).toBe(String(expected));
    else expect(Number(value) / expected).toBeCloseTo(1, 11);
    expect(result.valueType).toBe(typeof expected === 'number' ? undefined : expected.startsWith('#') ? 'error' : 'text');
  });
});

describe('exponential and Weibull distribution formulas', () => {
  it.each([
    ['_xlfn.EXPON.DIST(0.2,10,TRUE)', 0.8646647167633873],
    ['EXPONDIST(0.2,10,FALSE)', 1.353352832366127], ['EXPONDIST(0,10,FALSE)', 10],
    ['EXPON.DIST(1E-300,2,TRUE)', 2e-300], ['EXPON.DIST(1E-305,1E308,FALSE)', 5.07595889754942e-127],
    ['EXPON.DIST(1E300,1E300,FALSE)', 0], ['EXPON.DIST(-1,2,TRUE)', '#NUM!'],
    ['EXPONDIST(1,0,FALSE)', '#NUM!'], ['EXPON.DIST(1,"bad",FALSE)', '#VALUE!'],
    ['WEIBULL(1,2,2,FALSE)', 0.38940039153570244], ['_xlfn.WEIBULL.DIST(1,2,2,TRUE)', 0.22119921692859512],
    ['WEIBULL.DIST(0,0.5,3,TRUE)', 0], ['WEIBULL(0,1,2,FALSE)', 0.5], ['WEIBULL(0,2,2,FALSE)', 0],
    ['WEIBULL.DIST(0,0.5,3,FALSE)', '#DIV/0!'], ['WEIBULL.DIST(1,2,0,FALSE)', '#NUM!'],
    ['WEIBULL.DIST(1,NA(),2,FALSE)', '#N/A'], ['WEIBULL.DIST(1,2,2,"1")', '#VALUE!'],
    ['WEIBULL.DIST(1E-200,0.25,1E200,TRUE)', 1e-100], ['WEIBULL.DIST(1E-200,0.5,1E200,FALSE)', 0.5],
    ['WEIBULL.DIST(1E200,2,1E-200,FALSE)', 0], ['WEIBULL.DIST(1E200,2,1E-200,TRUE)', 1],
    ['WEIBULL.DIST(1.5,2^52,1.5000000000000002,TRUE)', 0.40155288414492755],
    ['TEXTJOIN("|",FALSE,IFERROR(ROUND(WEIBULL.DIST({-1,0,1},2,2,TRUE),6),"bad"))', 'bad|0|0.221199']
  ] as const)('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const value = resolveCellValue(model, result);
    if (typeof expected === 'string' || expected === 0) expect(value).toBe(String(expected));
    else expect(Number(value) / expected).toBeCloseTo(1, 11);
    expect(result.valueType).toBe(typeof expected === 'number' ? undefined : expected.startsWith('#') ? 'error' : 'text');
  });
});

describe('confidence intervals and Z tests', () => {
  it.each([
    ['CONFIDENCE(0.05,2,5.9)', 1.7530450811531635],
    ['_xlfn.CONFIDENCE.T(0.05,2,5)', 2.483327996407529],
    ['CONFIDENCE.NORM(1E-300,1,100)', 3.706578788077213],
    ['CONFIDENCE.NORM(0.05,1E308,100)', 1.959963984540054e307],
    ['CONFIDENCE.T(0.05,2,1)', '#DIV/0!'], ['CONFIDENCE.NORM(1,1,5)', '#NUM!'],
    ['CONFIDENCE.NORM(0.05,0,5)', '#NUM!'], ['CONFIDENCE(0.05,1,"TRUE")', '#VALUE!'],
    ['ZTEST({1,2,3},1)', 0.041632258331775196], ['Z.TEST({1,2,3},1,2)', 0.19323811538561636],
    ['Z.TEST({1E308,1E308},-1E308,1E308)', 0.0023388674905236327],
    ['Z.TEST({1E-300,3E-300},1E-300)', 0.15865525393145705],
    ['Z.TEST({4,4},4)', '#DIV/0!'], ['Z.TEST({4,4},4,1)', 0.5],
    ['Z.TEST({1},1,1)', '#DIV/0!'], ['Z.TEST({"text",TRUE},1)', '#N/A'],
    ['Z.TEST({1,2},1,0)', '#NUM!'], ['Z.TEST({1,#N/A},1)', '#N/A'],
    ['Z.TEST({1,#N/A},1/0)', '#DIV/0!'],
    ['Z.TEST(_xlfn.SEQUENCE(1048576,16384,2,0),2,1)', 0.5]
  ] as const)('recalculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const value = resolveCellValue(model, result);
    if (typeof expected === 'string') expect(value).toBe(expected);
    else expect(Number(value) / expected).toBeCloseTo(1, 11);
    expect(result.valueType).toBe(typeof expected === 'string' ? 'error' : undefined);
  });

  it('reuses the sparse sample for array results and reaches the final row', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    const reads = vi.spyOn(WorksheetCellIndex.prototype, 'forEachInRange');
    try {
      expect([2, 3, 4, 5, 6, 7].map(column => displaySpillCell(summary, 29, column)?.value))
        .toEqual(['#NUM!', '2.483328', '0.6625', '0.23975', '0.5', '0.76025']);
      expect(reads.mock.calls.filter(([first, last, left, right]) =>
        first === 1 && last === 1_048_576 && left === 1 && right === 1)).toHaveLength(1);
      const cell = summary.rows.at(-1)!.cells.find(cell => cell.ref === 'XEN1048576')!;
      expect(resolveCellValue(summary, cell)).toBe('0.23975');
    } finally { reads.mockRestore(); }
  });
});

describe('probability, Fisher and sample shape formulas', () => {
  it.each([
    ['FISHER(0.84)', 1.2211735176846021], ['FISHER(1E-300)', 1e-300],
    ['FISHER(1)', '#NUM!'], ['FISHER(-1)', '#NUM!'], ['FISHER("bad")', '#VALUE!'],
    ['FISHERINV(FISHER(-0.84))', -0.84], ['FISHERINV(1E308)', 1],
    ['PROB({1,2,1},{0.1,0.2,0.7},1)', 0.8],
    ['PROB({1,2,3},{0.1,0.2,0.7},1,2)', 0.3],
    ['PROB({1,2},{1,1E-300},2)', 1e-300],
    ['PROB({1,2},{0.2,0.8},2,1)', 0],
    ['PROB({1,2},{0.2,0.8},1,)', 0.2],
    ['PROB({1,2},{0,1},2)', '#NUM!'], ['PROB({1,2},{0.3,0.6},2)', '#NUM!'],
    ['PROB({1,2},{1},1)', '#N/A'], ['PROB({"a","b"},{0.2,0.8},1)', '#N/A'],
    ['PROB({1,#REF!},{#NUM!,0.8},1)', '#REF!'],
    ['PROB(SEQUENCE(1048576,16384,2,0),SEQUENCE(1048576,16384,2^-34,0),2)', 1],
    ['SKEW({1,2,3,8})', 1.5970779829307837],
    ['_xlfn.SKEW.P({1,2,3,8})', 0.9220734033619126],
    ['KURT({1,2,3,8})', 2.7039239001189053],
    ['SKEW({1E300,2E300,3E300,8E300})', 1.5970779829307837],
    ['KURT({1E-300,2E-300,3E-300,8E-300})', 2.7039239001189053],
    ['SKEW.P({1,2})', '#DIV/0!'], ['KURT({1,1,1,1})', '#DIV/0!'],
    ['KURT({1,2,3})', '#DIV/0!'], ['SKEW({1,#N/A,3})', '#N/A'],
    ['SKEW(SEQUENCE(1048576,16384,1,0),2)', Math.sqrt(1048576 * 16384 + 1)],
    ['KURT(SEQUENCE(1048576,16384,1,0),2)', 1048576 * 16384 + 1]
  ] as const)('recalculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const value = resolveCellValue(model, result);
    if (typeof expected === 'string' || expected === 0) expect(value).toBe(String(expected));
    else expect(Number(value) / expected).toBeCloseTo(1, 11);
    expect(result.valueType).toBe(typeof expected === 'string' ? 'error' : undefined);
  });

  it('reads a sparse pair of cross-sheet ranges through the final row', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    expect([2, 3, 4].map(column => displaySpillCell(summary, 33, column)?.value)).toEqual(['0.1', '0.2', '0.7']);
    const reads = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      const cell = summary.rows.at(-1)!.cells.find(cell => cell.ref === 'XEL1048576')!;
      expect(resolveCellValue(summary, cell)).toBe('0.5');
      expect(reads.mock.calls.length).toBeLessThan(30);
    } finally { reads.mockRestore(); }
  });
});

describe('linear and exponential regression formulas', () => {
  it.each([
    ['LINEST({2,4;6,8},{1,2;3,4})', 2],
    ['TREND({3;5;8;11;14},{0,0;1,1;2,0;3,2;4,1},{5,2})', 16.56842105263158],
    ['INDEX(TREND({3,5,8,11,14},{0,1,2,3,4;0,1,0,2,1},{5,6;2,1}),1,2)', 19.50526315789474],
    ['TREND({11;12;13},{1,2;2,4;3,6},{4,8})', 14],
    ['INDEX(LINEST({11;12;13},{1,2;2,4;3,6},TRUE,TRUE),4,2)', 1],
    ['INDEX(LINEST({2;4;6},,FALSE,TRUE),1,2)', 0],
    ['INDEX(LINEST({2;4;6},,FALSE,TRUE),2,2)', '#N/A'],
    ['INDEX(LINEST({2;4;6},,TRUE,TRUE),4,1)', '#N/A'],
    ['INDEX(GROWTH({2,4,8},,{4,5}),1,2)', 32],
    ['LOGEST({3;9;27},,FALSE)', 3],
    ['GROWTH({2;0;8},,4)', '#NUM!'],
    ['TREND({2;4;6},{1,2;2,4;3,6},{1,2,3})', '#REF!'],
    ['TREND({2;4;6},,{4;"text"})', '#VALUE!'],
    ['LINEST({2;#REF!;6})', '#VALUE!'],
    ['LINEST({2;4;6},,#N/A)', '#VALUE!']
  ] as const)('recalculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const actual = resolveCellValue(model, result);
    if (typeof expected === 'string') expect(actual).toBe(expected);
    else expect(Number(actual)).toBeCloseTo(expected, 10);
    expect(result.valueType).toBe(typeof expected === 'string' ? 'error' : undefined);
  });

  it('reads the coefficient statistics array and recalculates shared and cross-sheet predictions', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook({ regression: true }));
    const expected = [
      ['-0.105263', '2.831579', '2.621053'],
      ['0.315789', '0.1671', '0.343035'],
      ['0.995191', '0.435286', '#N/A'],
      ['206.944444', '2', '#N/A'],
      ['78.421053', '0.378947', '#N/A']
    ];
    for (const [row, values] of expected.entries()) {
      expect(values.map((_, column) => displaySpillCell(summary, row + 35, column + 1)?.value)).toEqual(values);
    }
    expect([5, 6, 7, 8].map(column => displaySpillCell(summary, 35, column)?.value)).toEqual(['16', '32', '2.379566', '1']);
    expect([40, 41, 1048576].map(row => {
      const cell = summary.rows.find(item => item.index === row)!.cells[0];
      return resolveCellValue(summary, cell);
    })).toEqual(['2', '4', '12']);
  });
});

describe('chi-square, F and t tests', () => {
  it.each([
    ['_xlfn.CHISQ.TEST({8,12},{10,10})', 0.37109336952269756],
    ['CHITEST({10,0.1;10,3.2},{-2.5;0.7;0.7;0.7})', 4.6026647921927154e-17],
    ['CHISQ.TEST({1,2},{1,2,3})', '#N/A'], ['CHITEST(1,1)', '#N/A'],
    ['CHISQ.TEST({1,2},{0,2})', '#DIV/0!'], ['CHITEST({2,3},{-1,-2})', '#NUM!'],
    ['CHITEST({#NULL!,#NUM!},{#REF!,2})', '#NUM!'],
    ['F.TEST({84,126,210},{1,2,3})', 0.00048579062424095217],
    ['FTEST({1,2,3},{84,126,210})', 0.00048579062424095217],
    ['F.TEST({1,2,3},{1,1})', '#DIV/0!'], ['FTEST({1,#VALUE!},{#N/A,2})', '#VALUE!'],
    ['F.TEST({#NULL!,#NUM!},{1,2})', '#NUM!'],
    ['_xlfn.T.TEST({1,2,4},{0,1,2},1,1)', 0.028595479208968315],
    ['TTEST({1,2,4},{0,1,2},2,2)', 0.2745766290948479],
    ['T.TEST({1,2,4},{0,1,2},2,3)', 0.2846271787614217],
    ['T.TEST({9,6},{3,6,12},2,3)', 0.8802234038117915],
    ['TTEST({9,6},{3,6,12},2,1)', '#N/A'],
    ['T.TEST({1,3},{0,2},2,1)', '#DIV/0!'],
    ['T.TEST({1,2},{2,3},3,1)', '#NUM!'], ['T.TEST({1,2},{2,3},2,"bad")', '#VALUE!'],
    ['T.TEST({TRUE,#VALUE!},{#N/A,#DIV/0!},1,1)', '#N/A'],
    ['T.TEST({TRUE,#VALUE!},{#N/A,#DIV/0!},2,2)', '#VALUE!'],
    ['TTEST({#NULL!,#NUM!},{#REF!,2},1,1)', '#NUM!'],
    ['T.TEST({1E308,1E308},{0,1},2,3)', 3.183098861837907e-309],
    ['CHISQ.TEST(SEQUENCE(1048576,16384,2,0),SEQUENCE(1048576,16384,2,0))', 1]
  ] as const)('recalculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const value = resolveCellValue(model, result);
    if (typeof expected === 'string') expect(value).toBe(expected);
    else expect(Number(value) / expected).toBeCloseTo(1, 11);
    expect(result.valueType).toBe(typeof expected === 'string' ? 'error' : undefined);
  });

  it('repeats legacy t test results across their declared columns', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    for (const column of [2, 3, 4]) {
      expect(displaySpillCell(summary, 31, column)?.value).toBe('0.028595');
      expect(displaySpillCell(summary, 32, column)?.value).toBe('0.284627');
    }
  });
});

describe('Student t and F distributions', () => {
  it.each([
    ['_xlfn.T.DIST(-1,1.9,TRUE)', 0.25], ['_xlfn.T.DIST(0,1,FALSE)', 1 / Math.PI],
    ['_xlfn.T.DIST.RT(-1,1)', 0.75], ['_xlfn.T.DIST.2T(1,1)', 0.5], ['TDIST(1,1,2.9)', 0.5],
    ['_xlfn.T.INV(0.25,1)', -1], ['_xlfn.T.INV.2T(0.05,10)', 2.228138851986274], ['TINV(1,3)', 0],
    ['TDIST(1E200,1,2)', 2e-200 / Math.PI], ['_xlfn.T.INV.2T(1E-300,1)', 2e300 / Math.PI],
    ['_xlfn.F.DIST(1,2.9,2.1,TRUE)', 0.5], ['_xlfn.F.DIST(1,2,2,FALSE)', 0.25],
    ['_xlfn.F.DIST(0,2,2,FALSE)', 1], ['_xlfn.F.DIST(0,3,2,FALSE)', 0], ['_xlfn.F.DIST.RT(0,2,2)', 1],
    ['_xlfn.F.INV(0.8,2,2)', 4], ['_xlfn.F.INV(0,2,2)', 0], ['_xlfn.F.INV.RT(1,2,2)', 0],
    ['FDIST(1E300,2,1)', Math.SQRT1_2 * 1e-150], ['FINV(1E-150,2,1)', 5e299]
  ] as const)('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const value = resolveCellValue(model, result);
    if (expected === 0) expect(value).toBe('0');
    else expect(Number(value) / expected).toBeCloseTo(1, 11);
    expect(result.valueType).toBeUndefined();
  });

  it.each([
    ['T.DIST(0,,)', '#DIV/0!'], ['T.DIST(0,0,TRUE)', '#NUM!'], ['T.DIST(0,2,"1")', '#VALUE!'],
    ['T.DIST.2T(-1,1)', '#NUM!'], ['TDIST(-1,1,1)', '#NUM!'], ['TDIST(1,1,3)', '#NUM!'],
    ['T.INV(1,3)', '#NUM!'], ['T.INV.2T(0,3)', '#NUM!'], ['TINV(0.5,NA())', '#N/A'],
    ['F.DIST(0,1,2,FALSE)', '#DIV/0!'], ['F.DIST(-1,2,2,TRUE)', '#NUM!'],
    ['F.INV(1,2,2)', '#NUM!'], ['F.INV.RT(0,2,2)', '#NUM!'], ['F.INV.RT(0.5,2,1E10)', '#NUM!'],
    ['FDIST(1,"not numeric",2)', '#VALUE!']
  ] as const)('preserves the worksheet error for %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe('error');
  });

  it('recalculates shared, array and cross-sheet formulas through the last row', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    expect([2, 3, 4].map(column => displaySpillCell(summary, 23, column)?.value)).toEqual(['#NUM!', '0', '0.5']);
    for (const [ref, expected] of [['A23', '0.75'], ['A24', '0.5'], ['XEQ1048576', '1.166667']]) {
      const cell = summary.rows.flatMap(row => row.cells).find(cell => cell.ref === ref)!;
      expect(resolveCellValue(summary, cell)).toBe(expected);
    }
  });
});

describe('greatest common divisor and least common multiple', () => {
  it.each([
    ['GCD(24,36)', '12'], ['GCD(5.7,15.7,63)', '1'], ['GCD(0,0)', '0'],
    ['GCD(6,)', '6'], ['GCD("12",18)', '6'], ['GCD(D1)', '#VALUE!'],
    ['GCD(-0.4,3)', '#NUM!'], ['GCD(-0.4,TRUE)', '#VALUE!'],
    ['GCD(24,NA(),#REF!)', '#N/A'], ['GCD(9007199254740992,2)', '#NUM!'],
    ['GCD(9007199254740991,9007199254740990)', '1'],
    ['LCM(16,32,24)', '96'], ['LCM(15.7,63)', '315'], ['LCM(6,)', '0'],
    ['LCM(6,0,NA())', '#N/A'], ['LCM(100000000,100000001)', '#NUM!'],
    ['LCM(9007199254740991,9007199254740991)', '9007199254740991'],
    ['GCD({6,12;18,30})', '6'], ['LCM({6,12;18,30})', '180'],
    ['GCD({6,FALSE,12})', '#VALUE!'], ['LCM({6,"bad",12})', '#VALUE!'],
    ['GCD(A1:A3)', '3'], ['LCM(A1:A3)', '36'], ['GCD((A1,A3),12)', '6'],
    ['GCD(C:XFD+6,15)', '3'], ['LCM(C:XFD+6,15)', '30'],
    ['GCD()', '#VALUE!'], ['LCM()', '#VALUE!']
  ])('recalculates %s', (formula, expected) => {
    const { model, result } = sheet(['12', '9', '18'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : undefined);
  });

  it('reduces sparse cross-sheet integer ranges and repeats scalar legacy array results', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    expect(displaySpillCell(summary, 8, 2)?.value).toBe('12');
    const reads = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      const { cells } = summary.rows.find(row => row.index === 1048575)!;
      expect(cells.filter(cell => cell.column === 16382 || cell.column === 16383)
        .map(cell => resolveCellValue(summary, cell))).toEqual(['42', '1260']);
      expect(reads.mock.calls.length).toBeLessThan(25);
    } finally { reads.mockRestore(); }
  });
});

describe('combinations and permutations with replacement', () => {
  it.each([
    ['COMBIN(8,2)', '28'], ['COMBIN(0,0)', '1'], ['COMBIN(12.5,2.9)', '66'],
    ['COMBIN("12",TRUE)', '12'], ['COMBIN(12,)', '1'], ['COMBIN(12)', '#VALUE!'],
    ['COMBIN(8,-2)', '#NUM!'], ['COMBIN(1,2)', '#NUM!'], ['COMBIN(0,NA())', '#N/A'],
    ['COMBIN(1000000000000,999999999999)', '1000000000000'],
    ['COMBIN(9007199254740992,9007199254740992)', '1'],
    ['COMBIN(1029,514)', '1.429820686498904e+308'], ['COMBIN(1030,515)', '#NUM!'],
    ['COMBIN(1000000000,500000000)', '#NUM!'],
    ['_xlfn.COMBINA(4,3)', '20'], ['COMBINA(10,3)', '220'], ['COMBINA(0,0)', '0'],
    ['COMBINA(D1,D2)', '0'], ['COMBINA(12.5,2.9)', '78'], ['COMBINA(12,)', '1'],
    ['COMBINA(2,3)', '#NUM!'], ['COMBINA(0,1)', '#NUM!'], ['COMBINA("bad",1)', '#VALUE!'],
    ['PERMUTATIONA(2,3)', '8'], ['_xlfn.PERMUTATIONA(6.9,3.8)', '216'],
    ['PERMUTATIONA(0,0)', '1'], ['PERMUTATIONA(0,3)', '0'], ['PERMUTATIONA(-1,3)', '#NUM!'],
    ['PERMUTATIONA(2,1024)', '#NUM!'], ['PERMUTATIONA(1,1000000000)', '1'],
    ['TEXTJOIN("|",FALSE,COMBIN({4;5},{1,2}))', '4|6|5|10'],
    ['TEXTJOIN("|",FALSE,COMBINA(4,{0,1,2}))', '1|4|10'],
    ['TEXTJOIN("|",FALSE,PERMUTATIONA({2;3},{1,3}))', '2|8|3|27'],
    ['INDEX(COMBIN(SEQUENCE(1048576),1),1048576)', '1048576']
  ])('recalculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });
});

describe('reference and value information', () => {
  it.each([
    ['ISREF(A1)', 'TRUE'], ['ISREF(D1)', 'TRUE'], ['ISREF(A:A)', 'TRUE'],
    ['ISREF(OFFSET(A1,1,0))', 'TRUE'], ['ISREF(INDEX(A:A,2))', 'TRUE'],
    ['ISREF((A1,A2))', 'TRUE'], ['ISREF(Missing!A1)', 'FALSE'],
    ['ISREF((A1,A2%))', 'FALSE'], ['ISREF((1,A1))', 'FALSE'],
    ['ISREF(A1+0)', 'FALSE'], ['ISREF({1,2})', 'FALSE'], ['ISREF(NA())', 'FALSE'],
    ['ISREF(NOTIMPLEMENTED(1))', '=ISREF(NOTIMPLEMENTED(1))'],
    ['AREAS(A:A)', '1'], ['AREAS((A1,A2,A3:A4))', '3'], ['AREAS((A1,A1))', '2'],
    ['AREAS(1)', '#VALUE!'], ['AREAS(Missing!A1)', '#REF!'],
    ['TYPE(A1)', '1'], ['TYPE(D1)', '1'], ['TYPE(A1:A3)', '64'],
    ['TYPE("3")', '2'], ['TYPE(TRUE)', '4'], ['TYPE(1/0)', '16'], ['TYPE({1})', '64'],
    ['TYPE({#N/A,2})', '64'], ['TYPE(Missing!A1)', '16'],
    ['TYPE(_xleta.SUM)', '128'], ['TYPE(LAMBDA(v,v+1))', '128'],
    ['ERROR.TYPE(#NULL!)', '1'], ['ERROR.TYPE(1/0)', '2'], ['ERROR.TYPE(#VALUE!)', '3'],
    ['ERROR.TYPE(#REF!)', '4'], ['ERROR.TYPE(#NAME?)', '5'], ['ERROR.TYPE(#NUM!)', '6'],
    ['ERROR.TYPE(NA())', '7'], ['ERROR.TYPE(#GETTING_DATA)', '8'], ['ERROR.TYPE(4)', '#N/A'],
    ['ERROR.TYPE("#N/A")', '#N/A'], ['ERROR.TYPE()', '#VALUE!'],
    ['TEXTJOIN("|",FALSE,IFNA(ERROR.TYPE({#REF!,5,#N/A}),"none"))', '4|none|7'],
    ['SUMSQ(A1:A3)', '14'], ['SUMSQ({1,"8";TRUE,2},3)', '14'], ['SUMSQ(A1,"2",TRUE)', '6'],
    ['SUMSQ(A1:A3*2)', '56'], ['SUMSQ(D:D)', '0'], ['SUMSQ("bad")', '#VALUE!'],
    ['SUMSQ({1,#N/A})', '#N/A'], ['SUMSQ(1e200)', '#NUM!'], ['SUMSQ()', '#VALUE!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected === 'TRUE' || expected === 'FALSE' ? 'boolean' :
      expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });
});

describe('scalar calculation and saved error types', () => {
  it.each([
    ['RAND()', '0.75'], ['RAND(1)', '#VALUE!'],
    ['RANDBETWEEN(-2,1)', '1'], ['RANDBETWEEN(1.25,2.9)', '2'],
    ['RANDBETWEEN(4,3)', '#NUM!'], ['RANDBETWEEN(1,TRUE)', '#VALUE!'],
    ['RANDBETWEEN(#N/A,#REF!)', '#N/A'],
    ['RANDARRAY()', '0.75'], ['RANDARRAY(,,2,6)', '5'],
    ['RANDARRAY(,,,3,TRUE)', '3'], ['RANDARRAY(0,1)', '#CALC!'],
    ['RANDARRAY(1,16385)', '#SPILL!'], ['RANDARRAY(2,2,2,2)', '#VALUE!']
  ])('calculates random formula %s', (formula, expected) => {
    const draw = vi.spyOn(Math, 'random').mockReturnValue(0.75);
    try {
      const { model, result } = sheet([''], formula);
      expect(resolveCellValue(model, result)).toBe(expected);
      expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : undefined);
    } finally { draw.mockRestore(); }
  });

  it.each([
    ['AVERAGE(A1:A3,"29/02/1900")', '16.5'],
    ['SUM(A1:A3,"29/02/1900")', '66'],
    ['MAX(A1:A3,"29/02/1900")', '60'],
    ['MIN(A1:A3,"January 1, 1900")', '1'],
    ['MEDIAN(A1:A3,"29/02/1900")', '2.5'],
    ['ROUND(VAR.P({58,62},"29/02/1900"),12)', '2.666666666667'],
    ['ROUND(STDEV.P({59,61},"29/02/1900"),12)', '0.816496580928'],
    ['COUNT(A1:A3,"29/02/1900","invalid",#REF!)', '4'],
    ['COUNT({1,"29/02/1900"},A4)', '1'],
    ['SUM(A1,A4,"29/02/1900")', '61'],
    ['COUNTA(A4,"29/02/1900")', '2'],
    ['CONCAT("29/02/1900")', '29/02/1900'],
    ['AVERAGE(A1:A3,"invalid")', '#VALUE!'],
    ['FORECAST(A4,{5;8;11},A1:A3)', '182'],
    ['FORECAST.LINEAR(A4,A1,Z1)', '#VALUE!'],
    ['FORECAST.LINEAR(A4,Z1:Z2,Z1:Z2)', '#DIV/0!'],
    ['XOR("29/02/1900",TRUE)', '#VALUE!']
  ])('coerces direct numeric date operands in %s', (formula, expected) => {
    vi.stubGlobal('navigator', { language: 'en-GB' });
    try {
      const { model, result } = sheet(['1', '2', '3', '29/02/1900'], formula);
      model.rows[3].cells[0].valueType = 'text';
      expect(resolveCellValue(model, result)).toBe(expected);
      expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('/') ? 'text' : undefined);
    } finally { vi.unstubAllGlobals(); }
  });

  it.each([
    ['COUNT(NA(),1,#REF!,TRUE,"7")', '3'],
    ['COUNT((A1,A2%))', '0'],
    ['COUNT((A1,A2%),C:C,A2)', '1'],
    ['COUNT(,1,1/0,"unavailable")', '1'],
    ['COUNT({1,#N/A,TRUE,"9"},A1:A3)', '4'],
    ['_xlfn.UNIQUE(A1:A3)', '2'],
    ['_xlfn.UNIQUE(A1:A3,,TRUE)', '5']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['2', '5', '2'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBeUndefined();
  });

  it.each([
    ['UNREGISTERED_ADDIN(A1)', '#NAME?', 'error'],
    ['PRICEMAT(A1,A2,A3,0.05,0.06,2)', '#NUM!', 'error'],
    ['ODDLPRICE(A1,A2,A3,0.05,0.06,100,2)', '#NUM!', 'error'],
    ['ISPMT(A1,A2,A3,100)', '#DIV/0!', 'error'],
    ['PROB(A1:A2,B1:B2,1)', '=PROB(A1:A2,B1:B2,1)', undefined],
    ['_xlfn.UNIMPLEMENTED(1)', '=_xlfn.UNIMPLEMENTED(1)', undefined],
    ['_xll.UNREGISTERED_ADDIN(A1)', '=_xll.UNREGISTERED_ADDIN(A1)', undefined]
  ] as const)('uses the saved error cell type when resolving %s', (formula, expected, type) => {
    const { model, result } = sheet(['1'], formula);
    result.valueType = 'error';
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });
});

describe('reference operators', () => {
  it.each([
    ['SUM(A1:A3  A2:B3)', '5'],
    ['(A1:A3 A2:B2)*2', '4'],
    ['SUM(A:A 2:3)', '5'],
    ['SUM(A1:A3 (A1,A3))', '4'],
    ['SUM((A1,A3) A1:A3 A2:A3)', '3'],
    ['AREAS((A1,A3) A1:A3)', '2'],
    ['ISREF((A1:A3) (A2:B2))', 'TRUE'],
    ['ERROR.TYPE(A1:A3 B1:B3)', '1'],
    ['ISREF(A1:A3 B1:B3)', 'FALSE'],
    ['SUM((A1,(A1,A2)),A3)', '7'],
    ['SUM((INDEX(A:A,2),A3))', '5'],
    ['SUM((A1,A2):(A3))', '6'],
    ['SUM((A1,A2%))', '#VALUE!'],
    ['(A1,A2)%', '#VALUE!'],
    ['SUM((A1,#REF!))', '#REF!'],
    ['SUM(A1 : A3) + SUM ( A2 )', '8']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : /^(TRUE|FALSE)$/.test(expected) ? 'boolean' : undefined);
  });
});

describe('implicit intersection', () => {
  it.each([
    ['A1:A3', '2'], ['(A1:A3)+1', '3'], ['-A1:A3', '-2'], ['A2:A3', '#VALUE!'],
    ['@A1:A3^2', '4'], ['@A2:A3', '#VALUE!'], ['@(A2:A3+1)', '6'], ['@{7,8}', '7'],
    ['@-A2:A3', '-5'], ['-@A1:A3', '-2'], ['@TRUE', 'TRUE'], ['@"a@b"', 'a@b'],
    ['_xlfn.SINGLE(CHOOSE(1,A1:A3,NA()))', '2'], ['_xlfn.SINGLE(CHOOSE(1,A2:A3))', '#VALUE!'],
    ['@CHOOSE(1,A2:A3+1)', '6'], ['ISREF(CHOOSE(1,A1:A3))', 'TRUE'],
    ['ISREF(@A1:A3)', 'FALSE'], ['SUM(A1:CHOOSE(1,A3))', '15']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['2', '5', '8'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected === '#VALUE!' ? 'error' :
      /^(TRUE|FALSE)$/.test(expected) ? 'boolean' : expected === 'a@b' ? 'text' : undefined);
  });
});

describe('formula display text', () => {
  it.each([
    ['_xlfn._xlws.SORT(A1:A3)', false, '=SORT(A1:A3)'],
    ['_xlfn.LET(_xlpm.x,_xlfn.ANCHORARRAY( C1),_xlpm.x)', false, '=LET(x, C1#,x)'],
    ['_xlfn.SINGLE((_xlfn.ANCHORARRAY(C1)%))', false, '=@(C1#%)'],
    ['_xlfn.SINGLE(A1:A3+1)', false, '=@(A1:A3+1)'],
    ['_xlfn.ANCHORARRAY(((C1))) + _xlfn.ANCHORARRAY( D1)', false, '=((C1))# +  D1#'],
    ['_xlfn.SINGLE(-A1:A3)', false, '=@-A1:A3'],
    ['$_invalid+_xlfn.SINGLE(', false, '=$_invalid+_xlfn.SINGLE('],
    ['_xlfn.SINGLE(A1,B1)', false, '=_xlfn.SINGLE(A1,B1)'],
    ['_xlfn.FUTURE("_xlpm.x",\'_xlfn.SINGLE\'!A1,Table[_xlfn.ANCHORARRAY(C1)])', false,
      '=FUTURE("_xlpm.x",\'_xlfn.SINGLE\'!A1,Table[_xlfn.ANCHORARRAY(C1)])'],
    ['A1:A3', true, '=@A1:A3'],
    ['\'Other Sheet\'!$C$3:$C$9+SUM(A1:A3)-_xlfn.ANCHORARRAY(D1)%', true,
      '=@\'Other Sheet\'!$C$3:$C$9+SUM(A1:A3)-@D1#%'],
    ['@-A1:A3+_xlfn.SINGLE(C1:C3)+D1:D3', true, '=@-A1:A3+@C1:C3+@D1:D3'],
    ['_xlfn.UNIQUE(A1:A3)', true, '=@UNIQUE(A1:A3)'],
    ['_xlfn.UNIQUE(A1:A3)', false, '=UNIQUE(A1:A3)'],
    ['(SUM(A:A)+1)+(A1:A1)', true, '=(SUM(A:A)+1)+(A1:A1)']
  ] as const)('displays %s with legacy rules %s', (formula, legacy, expected) => {
    const { model, result } = sheet([''], 'FORMULATEXT(A1)');
    const target = model.rows[0].cells[0];
    Object.assign(target, { formula, needsCalculation: true });
    if (!legacy) model.arrayFormulas = [{ firstRow: 1, lastRow: 1, firstColumn: 1, lastColumn: 1, dynamic: true }];
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe('text');
    expect(target).toMatchObject({ formula, value: '', needsCalculation: true });
  });
});

describe('remainder and parity formulas', () => {
  it.each([
    ['MOD(3,2)', '1'], ['MOD(-3,2)', '1'], ['MOD(3,-2)', '-1'], ['MOD(-3,-2)', '-1'],
    ['MOD(-6.25,1)', '0.75'], ['MOD(4,-2)', '0'], ['MOD(1,0)', '#DIV/0!'],
    ['MOD(1,0.1)', '0'], ['MOD(0.7,0.1)', '0'], ['MOD(0.3-0.1-0.1,0.1)', '0'], ['MOD(0.1+0.2,0.3)', '0'],
    ['MOD(100000000000000.125,1)', '0.125'],
    ['MOD(1,)', '#VALUE!'], ['MOD("none",2)', '#VALUE!'], ['MOD(1e999,2)', '#NUM!'],
    ['ISEVEN(-2.9)', 'TRUE'], ['ISODD(-3.9)', 'TRUE'], ['ISODD(0)', 'FALSE'], ['ISEVEN(2.9999999999999996)', 'FALSE'],
    ['ISODD("none")', '#VALUE!'], ['ISEVEN(#N/A)', '#N/A'],
    ['ISEVEN(TRUE)', '#VALUE!'], ['ISODD(FALSE)', '#VALUE!'], ['ISODD("1900-01-01")', 'TRUE'],
    ['ISEVEN("1900-01-01")', 'FALSE'], ['ISODD(A1:A3)', 'TRUE'], ['ISODD(C1:E1)', '#VALUE!'],
    ['SUMPRODUCT((MOD(ROW(A1:A3),2)=1)*A1:A3)', '4'],
    ['TEXTJOIN("|",FALSE,IFERROR(MOD({1,2,3},{2,0,-2}),"error"))', '1|error|-1'],
    ['TEXTJOIN("|",FALSE,ISEVEN({1,2,-3.5,-4.5}))', 'FALSE|TRUE|FALSE|TRUE'],
    ['INDEX(ISODD(SEQUENCE(1,16384)),1,16384)', 'FALSE']
  ])('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    if (expected === 'TRUE' || expected === 'FALSE') expect(result.valueType).toBe('boolean');
    else if (expected.startsWith('#')) expect(result.valueType).toBe('error');
  });
});

describe('matrix formulas and absolute values', () => {
  it.each([
    ['ROUND(MDETERM({1,2;3,4}),12)', '-2'], ['MDETERM({0,2;4,0})', '-8'],
    ['MDETERM({1,2;2,4})', '0'], ['MDETERM(7)', '7'], ['MDETERM(A1:A2)', '#VALUE!'],
    ['MDETERM({1,"2";3,4})', '#VALUE!'], ['MDETERM({1,2;3,#REF!})', '#REF!'],
    ['MDETERM({1e200,0,0,0;0,1e200,0,0;0,0,1e-200,0;0,0,0,1e-200})', '1'],
    ['MDETERM({1e300,0;0,1e300})', '#NUM!'],
    ['TEXTJOIN("|",FALSE,MINVERSE({0,2;4,0}))', '0|0.25|0.5|0'],
    ['ROUND(INDEX(MINVERSE({1,2;3,4}),2,1),12)', '1.5'], ['MINVERSE(4)', '0.25'],
    ['MINVERSE({1,2;2,4})', '#NUM!'], ['MINVERSE({1,2,3;4,5,6;7,8,9})', '#NUM!'],
    ['MINVERSE({-2,-2,5;-9,-8,-4;23,20,22})', '#NUM!'],
    ['MINVERSE({8,4,-5;-10,-6,-2;46,26,-4})', '#NUM!'],
    ['MINVERSE({TRUE,2;3,4})', '#VALUE!'], ['MINVERSE({1,2;3,#N/A})', '#N/A'],
    ['SUM(MMULT({1e-200,0;0,1e200},MINVERSE({1e-200,0;0,1e200})))', '2'],
    ['MDETERM(MUNIT(256))', '1'], ['SUM(MINVERSE(MUNIT(256)))', '256'],
    ['MDETERM(SEQUENCE(1024,1024))', '=MDETERM(SEQUENCE(1024,1024))'],
    ['TEXTJOIN("|",FALSE,_xlfn.MUNIT(2.9))', '1|0|0|1'], ['MUNIT("1")', '1'],
    ['MUNIT(TRUE)', '1'], ['MUNIT(0.9)', '#VALUE!'], ['MUNIT(16385)', '#SPILL!'],
    ['SUM(MUNIT({1,2;3,4;7,8}))', '6'], ['SUM(MUNIT({1,#REF!;3,4}))', '#REF!'],
    ['SUM(MUNIT(16384))', '16384'], ['INDEX(MUNIT(16384),16384,16383)', '0'],
    ['INDEX(MUNIT(16384),16384,16384)', '1'],
    ['TEXTJOIN("|",FALSE,MMULT({1,2;3,4},{5,6;7,8}))', '19|22|43|50'],
    ['MMULT({1,2;3,4},{5,6;7,8})', '19'],
    ['TEXTJOIN("|",FALSE,MMULT(A1:A3,{4,5}))', '8|10|12|15|20|25'],
    ['MMULT({1,2,3},A1:A3)', '23'],
    ['MMULT(2,3)', '6'],
    ['MMULT({1,2},{1,2})', '#VALUE!'],
    ['MMULT({1,1},C2:C3)', '#VALUE!'],
    ['INDEX(MMULT(A1:A3,{1,"2"}),1,1)', '#VALUE!'],
    ['MMULT({TRUE},1)', '#VALUE!'],
    ['MMULT({#N/A},1)', '#N/A'],
    ['MMULT(1e200,1e200)', '#NUM!'],
    ['MMULT(1,)', '#VALUE!'],
    ['SUM(MMULT(SEQUENCE(1048576,1,2,0),SEQUENCE(1,16384,-3,0)))', String(-6 * 1_048_576 * 16_384)],
    ['INDEX(MMULT(SEQUENCE(1024,64),SEQUENCE(64,1024,1,0)),1024,1024)', String(64 * (65_473 + 65_536) / 2)],
    ['SUM(TAKE(MMULT(SEQUENCE(1024,64),SEQUENCE(64,1024,1,0)),-1,-2))', String(64 * (65_473 + 65_536))],
    ['SUM(MMULT(SEQUENCE(1024,64),SEQUENCE(64,1024,1,0)))', '=SUM(MMULT(SEQUENCE(1024,64),SEQUENCE(64,1024,1,0)))'],
    ['ABS(-2)', '2'], ['ABS(A1:A3)', '2'], ['ABS(A2:A3)', '#VALUE!'], ['ABS("-3.5")', '3.5'],
    ['ABS(NA())', '#N/A'], ['ABS()', '#VALUE!'],
    ['SUM(ABS({-2,-3,1}))', '6'],
    ['TEXTJOIN("|",FALSE,IFNA(ABS({-2,#N/A,3}),"error"))', '2|error|3'],
    ['SUM(ABS(SEQUENCE(1048576,16384,-5,0)))', String(5 * 1_048_576 * 16_384)]
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['2', '3', '5'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });
});

describe('SEQUENCE', () => {
  it.each([
    ['SUM(_xlfn.SEQUENCE(4,5))', '210'],
    ['TEXTJOIN("|",FALSE,SEQUENCE(,3,10,2))', '10|12|14'],
    ['TEXTJOIN("|",FALSE,SEQUENCE(2,,1.5,-0.5))', '1.5|1'],
    ['SEQUENCE(1,,TRUE)', '1'],
    ['INDEX(SEQUENCE(2.9,3.9,-5,0.5),2,3)', '-2.5'],
    ['SUMPRODUCT(SEQUENCE(2,2),SEQUENCE(2,2,,0))', '10'],
    ['SUM(IF(SEQUENCE(2,2)>2,SEQUENCE(2,2)*2,0))', '14'],
    ['TEXTJOIN("|",TRUE,FILTER(SEQUENCE(1048576,2),A:A=2))', '3|4'],
    ['TEXTJOIN("|",TRUE,INDEX(SEQUENCE(2,3),0,2))', '2|5'],
    ['TEXTJOIN("|",TRUE,INDEX(A1:A3,0))', '1|2|3'],
    ['SUM(INDEX(A1:A3,0,0))', '6'],
    ['SUM(INDEX(SEQUENCE(1048576,16384),1048576,0))', String((1_048_576 * 16_384 - (16_384 - 1) / 2) * 16_384)],
    ['INDEX(CHOOSECOLS(CHOOSEROWS(SEQUENCE(1048576,16384),-1),-1),1)', '17179869184'],
    ['COUNT(SEQUENCE(1048576,16384,4,0))', '17179869184'],
    ['SUMPRODUCT(SEQUENCE(1048576,16384,4,0),SEQUENCE(1048576,16384,2,0))', '137438953472'],
    ['SUM(SEQUENCE(1048576,16384))', '=SUM(SEQUENCE(1048576,16384))'],
    ['SUMPRODUCT(SEQUENCE(1048576,16384))', '=SUMPRODUCT(SEQUENCE(1048576,16384))'],
    ['SEQUENCE(0)', '#CALC!'],
    ['SEQUENCE(-1)', '#VALUE!'],
    ['SEQUENCE(1048577)', '#SPILL!'],
    ['SEQUENCE(1,16385)', '#SPILL!'],
    ['SEQUENCE("wrong")', '#VALUE!'],
    ['SEQUENCE()', '#VALUE!'],
    ['SEQUENCE(1,1,1,1,1)', '#VALUE!'],
    ['INDEX(SEQUENCE(1,2,1e308,1e308),2)', '#NUM!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('MAKEARRAY and array statistics', () => {
  it.each([
    ['TEXTJOIN("|",FALSE,MAKEARRAY(2,3,LAMBDA(rr,cc,rr*10+cc)))', '11|12|13|21|22|23'],
    ['LET(f,LAMBDA(rr,cc,INDEX(A1:A3,rr)+cc),INDEX(MAKEARRAY(3.8,2.2,f),3,2))', '5'],
    ['INDEX(MAKEARRAY(1048576,16384,LAMBDA(rr,cc,rr+cc)),1048576,16384)', '1064960'],
    ['SUM(MAKEARRAY(1048576,1,LAMBDA(rr,cc,rr+cc)))', '=SUM(MAKEARRAY(1048576,1,LAMBDA(rr,cc,rr+cc)))'],
    ['INDEX(MAKEARRAY(2,2,LAMBDA(rr,cc,IF(rr=1,rr,NA()))),2,2)', '#N/A'],
    ['MAKEARRAY(1,1,LAMBDA(rr,cc,{1,2}))', '#CALC!'],
    ['MAKEARRAY(1,1,LAMBDA(rr,rr))', '#VALUE!'],
    ['MAKEARRAY(1,1,42)', '#VALUE!'],
    ['MAKEARRAY(,1,LAMBDA(rr,cc,rr+cc))', '#VALUE!'],
    ['MAKEARRAY(0,1,LAMBDA(rr,cc,rr+cc))', '#VALUE!'],
    ['MAKEARRAY(-1,1,LAMBDA(rr,cc,rr+cc))', '#VALUE!'],
    ['MAKEARRAY(2,"1",LAMBDA(rr,cc,rr+cc))', '#VALUE!'],
    ['MAKEARRAY(TRUE,1,LAMBDA(rr,cc,rr+cc))', '2'],
    ['MAKEARRAY(A1:A2,1,LAMBDA(rr,cc,rr+cc))', '#VALUE!'],
    ['MAKEARRAY(1048577,1,LAMBDA(rr,cc,rr+cc))', '#SPILL!'],
    ['MAKEARRAY(1,16385,LAMBDA(rr,cc,rr+cc))', '#SPILL!'],
    ['LARGE({1,TRUE,3,3,2,"9"},2)', '3'],
    ['LARGE(A:A,4)', '#NUM!'],
    ['SMALL({1,2,#N/A},1)', '#N/A'],
    ['TEXTJOIN("|",FALSE,SMALL({9,7,8},{1,2,3}))', '7|8|9'],
    ['LARGE(SEQUENCE(1048576,16384,23,0),1030000)', '23'],
    ['ROUND(CORREL({1,2,3,4},{4,3,2,1}),14)', '-1'],
    ['ROUND(CORREL({1,"ignored",5,7},{3,999,11,15}),14)', '1'],
    ['CORREL(A1:A2,A1:A3)', '#N/A'],
    ['CORREL({2,2,2},{1,2,3})', '#DIV/0!'],
    ['CORREL({1,2,#N/A},{1,4,9})', '#N/A'],
    ['ROUND(CORREL(A:A,A:A),14)', '1']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('paired statistics and linear regression', () => {
  it.each([
    ['ROUND(PEARSON({1,2,3},{6,4,2}),14)', '-1'],
    ['ROUND(RSQ({1,2,3},{1,1,2}),12)', '0.75'],
    ['ROUND(COVAR({1,2,3},{4,2,0}),10)', '-1.3333333333'],
    ['_xlfn.COVARIANCE.S({1,2,3},{4,2,0})', '-2'],
    ['ROUND(_xlfn.COVARIANCE.S(1e13+{4,5,3,6,5,8},1e13+{3,4,2,5,4,7}),12)', '2.966666666667'],
    ['_xlfn.COVARIANCE.P({1,FALSE,"5"},{4,100,200})', '0'],
    ['_xlfn.COVARIANCE.S({1,FALSE,"5"},{4,100,200})', '#DIV/0!'],
    ['_xlfn.COVARIANCE.P(C1:C2,D1:D2)', '#DIV/0!'],
    ['_xlfn.COVARIANCE.S({1,2},{3,4,#REF!})', '#N/A'],
    ['_xlfn.COVARIANCE.S({#REF!,2},{3,4})', '#REF!'],
    ['COVAR({#NULL!,#NUM!,#REF!},{#REF!,1,2})', '#NUM!'],
    ['_xlfn.COVARIANCE.S({#NULL!,#NUM!,#REF!},{1,2,3})', '#NUM!'],
    ['PEARSON({#NULL!,#NUM!},{#REF!,4})', '#NUM!'],
    ['SLOPE({#NULL!,2,3},{1,2,3})', '#NULL!'],
    ['STEYX({#NULL!,#NUM!},{#NULL!,2})', '#NUM!'],
    ['ROUND(SLOPE({4,6,10},{100000000000000,100000000000001,100000000000003}),12)', '2'],
    ['INTERCEPT({10,20,30},{2,4,6})', '0'],
    ['SLOPE({4,4,4},{0,1,2})', '0'],
    ['SLOPE({1,2,3},{4,4,4})', '#DIV/0!'],
    ['FORECAST(4,{5;8;11},A1:A3)', '14'],
    ['FORECAST("bad",{5;8;11},A1:A3)', '#VALUE!'],
    ['TEXTJOIN("|",FALSE,IFERROR(_xlfn.FORECAST.LINEAR({0,2,"bad",5},{5;8;11},A1:A3),"missing"))', '2|8|missing|17'],
    ['FORECAST(12,IF(ISNUMBER(A:A),7,3),IF(ISNUMBER(A:A),5,1))', '14']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

it.each([
  ['+"ciao"', 'ciao', 'text'],
  ['+"001"', '001', 'text'],
  ['+TRUE', 'TRUE', 'boolean'],
  ['++FALSE', 'FALSE', 'boolean'],
  ['+"1"+2', '3', undefined],
  ['+NA()', '#N/A', 'error'],
  ['TEXTJOIN("|",FALSE,+{"ciao",TRUE,2})', 'ciao|TRUE|2', 'text']
] as const)('preserves the type through unary plus in %s', (formula, value, type) => {
  const { model, result } = sheet(['1'], formula);
  expect(resolveCellValue(model, result)).toBe(value);
  expect(result.valueType).toBe(type);
});

describe('paired squares and regression error', () => {
  it.each([
    ['SUMX2MY2({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})', '-55'],
    ['SUMX2PY2({2,3;9,1},{6;5;11;7})', '326'],
    ['SUMXMY2({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})', '79'],
    ['SUMX2MY2({3,"4",TRUE,5},{1,2,9,3})', '24'],
    ['SUMXMY2(A:A,C:C)', '#DIV/0!'],
    ['SUMX2PY2({1,FALSE},{FALSE,2})', '#DIV/0!'],
    ['SUMXMY2({1,2},{3,4,#REF!})', '#N/A'],
    ['SUMXMY2({1,#REF!},{#NUM!,4})', '#REF!'],
    ['SUMX2MY2({1,2},{3,#DIV/0!})', '#DIV/0!'],
    ['SUMX2PY2(1e200,1)', '#NUM!'],
    ['SUMX2MY2(,2)', '#VALUE!'],
    ['SUMXMY2(C:XFD+3,C:XFD+2)', String(16_382 * 1_048_576)],
    ['ROUND(STEYX({2,5,3},{1,2,3}),12)', '2.041241452319'],
    ['STEYX({9,9,9},{1,2,3})', '0'],
    ['STEYX({3,2,1},{5,5,5})', '#DIV/0!'],
    ['STEYX({1,2},{1,2})', '#DIV/0!'],
    ['STEYX({1,#VALUE!,3},{#DIV/0!,2,3})', '#DIV/0!'],
    ['STEYX({1,2,3},{1,2})', '#N/A'],
    ['ROUND(STEYX(1e12+{0,1,2.0009765625,3},{0,1,2,3}),12)', '0.000577742166'],
    ['ROUND(STEYX(IF(ISNUMBER(A:A),A:A+1,1),IF(ISNUMBER(A:A),A:A,0)),12)', '0']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('absolute and squared deviations', () => {
  it.each([
    ['ROUND(AVEDEV(4,5,6,7,5,4,3),10)', '1.0204081633'],
    ['ROUND(AVEDEV(A1:A3),10)', '0.6666666667'],
    ['DEVSQ(A1:A3)', '2'],
    ['AVEDEV({1,TRUE,"5",3})', '1'],
    ['DEVSQ({1,TRUE,"5",3})', '2'],
    ['AVEDEV(0,"200%",TRUE)', '0.6666666666666666'],
    ['DEVSQ(0,"5",TRUE)', '14'],
    ['DEVSQ((A1,A3),2)', '2'],
    ['DEVSQ(1e12+{0,1,2})', '2'],
    ['ROUND(AVEDEV(1e12+{0,1,2}),10)', '0.6666666667'],
    ['AVEDEV(1e308,-1e308)', '1e+308'],
    ['DEVSQ(1e200,2e200)', '#NUM!'],
    ['DEVSQ(0)', '0'],
    ['AVEDEV(C:C)', '#NUM!'],
    ['DEVSQ({FALSE,"5"})', '#NUM!'],
    ['AVEDEV("")', '#VALUE!'],
    ['DEVSQ({1,#REF!},"bad")', '#REF!'],
    ['DEVSQ()', '#VALUE!'],
    ['ROUND(AVEDEV(IF(ISNUMBER(A:A),1,0)),12)', '0.00000572203'],
    ['ROUND(DEVSQ(IF(ISNUMBER(A:A),1,0)),8)', '2.99999142'],
    ['ROUND(DEVSQ(C:XFD+2,5),8)', '9']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('geometric and harmonic means', () => {
  it.each([
    ['ROUND(GEOMEAN({1,4,16}),12)', '4'],
    ['ROUND(HARMEAN(1,2,4),10)', '1.7142857143'],
    ['GEOMEAN("400%",TRUE)', '2'],
    ['HARMEAN({1,FALSE,"8",4})', '1.6'],
    ['GEOMEAN(1e-300,1e300)', '1'],
    ['GEOMEAN(1e300,1e300)', '1e+300'],
    ['ROUND(GEOMEAN(C:XFD+1e300,1e-300)/1e300,9)', '0.99999992'],
    ['ROUND(HARMEAN(C:XFD+1e-300,2e-300)/1e-300,12)', '1.000000000029'],
    ['HARMEAN((A1,A3),6)', '2'],
    ['GEOMEAN(0,#REF!)', '#REF!'],
    ['HARMEAN(0,4)', '#NUM!'],
    ['GEOMEAN({2,-1})', '#NUM!'],
    ['HARMEAN(C:C)', '#NUM!'],
    ['GEOMEAN(2,"bad")', '#VALUE!'],
    ['HARMEAN()', '#VALUE!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('numeric text formulas', () => {
  it.each([
    ['_xlfn.NUMBERVALUE("2.500,27",",",".")', '2500.27'],
    ['NUMBERVALUE("(2.500,27)",",",".")', '-2500.27'],
    ['NUMBERVALUE("(2,500.27%)%",".",",.,")', '-0.250027'],
    ['NUMBERVALUE("(,25,,0,0.27E + 6%)%",".",",.,")', '-250027'],
    ['NUMBERVALUE("(2500,27E+6%)%",",")', '-250027'],
    ['NUMBERVALUE("(-2500.27E+2%)%",".",",")', '#VALUE!'],
    ['NUMBERVALUE("(,-2500.27)",".",",")', '#VALUE!'],
    ['NUMBERVALUE("1","2",C1)', '#VALUE!'], ['NUMBERVALUE("1",".","")', '#VALUE!'],
    ['NUMBERVALUE("250)027",")")', '250.027'],
    ['NUMBERVALUE("3.5%")', '0.035'], ['NUMBERVALUE(" 3 000 ")', '3000'],
    ['NUMBERVALUE("9%%")', '0.0009'], ['NUMBERVALUE("1e309%")', '1e+307'],
    ['NUMBERVALUE("10,15",",")', '10.15'], ['NUMBERVALUE("2.500,27",",;","._")', '2500.27'],
    ['NUMBERVALUE("",".",",")', '0'], ['NUMBERVALUE("1.2.3",".",",")', '#VALUE!'],
    ['NUMBERVALUE("1.2,3",".",",")', '#VALUE!'], ['NUMBERVALUE("123.4",".",".")', '#VALUE!'],
    ['NUMBERVALUE("123//22","//")', '#VALUE!'], ['NUMBERVALUE("0x10")', '#VALUE!'],
    ['NUMBERVALUE(54.2,",",".")', '54.2'], ['NUMBERVALUE("1",#REF!,",")', '#REF!'],
    ['NUMBERVALUE(1,".","." )', '#VALUE!'], ['NUMBERVALUE()', '#VALUE!'],
    ['VALUE("$1,000")', '1000'], ['VALUE("($1,000.25)")', '-1000.25'],
    ['ROUND(VALUE("16:48:00")-VALUE("12:00:00"),10)', '0.2'], ['VALUE("2024-02-29")', '45351'],
    ['VALUE("1,234e2")', '123400'], ['VALUE("1,23")', '#VALUE!'],
    ['VALUE("12 potatoes")', '#VALUE!'], ['VALUE("")', '#VALUE!'], ['VALUE(C1)', '0'],
    ['SUM(NUMBERVALUE({"1,50";"2,25"},",","."))', '3.75'],
    ['TEXTJOIN("|",FALSE,NUMBERVALUE({"1.200,2";"1,200.2"},{",";"."},{".";","}))', '1200.2|1200.2'],
    ['TEXTJOIN("|",TRUE,IFERROR(NUMBERVALUE({"1,50";"bad"},",","."),"missing"))', '1.5|missing'],
    ['TEXTJOIN("|",FALSE,NUMBERVALUE({"1.200,2";"1,200.2"},{",";"."},{".","，"}))', '#VALUE!']
  ])('calculates %s with Excel-compatible defaults', (formula, expected) => {
    vi.stubGlobal('navigator', { language: 'en-US' });
    try {
      const { model, result } = sheet(['1'], formula);
      expect(resolveCellValue(model, result)).toBe(expected);
      expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
    } finally { vi.unstubAllGlobals(); }
  });

  it.each([
    ['de-DE', 'NUMBERVALUE("1.234,56")', '1234.56'],
    ['de-DE', 'VALUE("1,234")', '1.234'],
    ['fr-FR', 'VALUE("1\u00a0234,25 €")', '1234.25'],
    ['en-IN', 'VALUE("1,23,456.5")', '123456.5'],
    ['ar-EG', 'NUMBERVALUE("١٬٢٣٤٫٥")', '1234.5']
  ])('uses the %s number symbols in %s', (language, formula, expected) => {
    vi.stubGlobal('navigator', { language });
    try {
      const { model, result } = sheet(['1'], formula);
      expect(resolveCellValue(model, result)).toBe(expected);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('ISFORMULA', () => {
  it.each([
    ['_xlfn.ISFORMULA(A1)', 'TRUE'], ['ISFORMULA(A2)', 'FALSE'], ['ISFORMULA(A3)', 'FALSE'],
    ['ISFORMULA(A4)', 'TRUE'], ['ISFORMULA(A5)', 'TRUE'], ['ISFORMULA(A6)', 'FALSE'],
    ['ISFORMULA(A7)', 'FALSE'], ['ISFORMULA(B1)', 'TRUE'], ['ISFORMULA(A1:A7)', 'TRUE'],
    ['ISFORMULA((OFFSET(A2,2,0)))', 'TRUE'], ['ISFORMULA(INDIRECT("A2"))', 'FALSE'],
    ['ISFORMULA(INDEX(A1:A7,4))', 'TRUE'], ['ISFORMULA(INDEX(A1:A7,2))', 'FALSE'],
    ['FORMULATEXT(INDEX((A2:A3,A4:A5),1,1,2))', '=3/0'],
    ['ISFORMULA(INDEX({1;2},2))', '#VALUE!'],
    ['ISFORMULA(_xlfn.XLOOKUP(4,{1;2;3;4},A1:A4,1/0))', 'TRUE'],
    ['FORMULATEXT(XLOOKUP(4,{1;2;3;4},A1:A4))', '=3/0'],
    ['ISFORMULA(XLOOKUP(2,{1;2;3;4},A1:A4))', 'FALSE'],
    ['FORMULATEXT(XLOOKUP(99,{1;2},A1:A2,A4))', '=3/0'],
    ['LET(found,XLOOKUP(4,{1;2;3;4},A1:A4),ISFORMULA(found))', 'TRUE'],
    ['TEXTJOIN("|",FALSE,TAKE(ISFORMULA(XLOOKUP("left",{"left","right"},A1:B5)),5))', 'TRUE|FALSE|FALSE|TRUE|TRUE'],
    ['ISFORMULA(XLOOKUP(1,{1},{2}))', '#VALUE!'],
    ['ISFORMULA(SourceCell)', 'TRUE'], ["ISFORMULA('Formula data'!A1)", 'TRUE'],
    ['ISFORMULA(ConstantName)', '#VALUE!'], ['ISFORMULA(A1+0)', '#VALUE!'],
    ['ISFORMULA(7)', '#VALUE!'], ['ISFORMULA("A1")', '#VALUE!'], ['ISFORMULA()', '#VALUE!'],
    ['ISFORMULA(A1,A2)', '#VALUE!'], ['ISFORMULA(A2:A7)', '#VALUE!'], ['ISFORMULA(Missing!A1)', '#REF!'],
    ['ISFORMULA(A8)', 'TRUE'], ['ISFORMULA(A9)', 'TRUE'], ['ISFORMULA(A10)', 'TRUE'], ['ISFORMULA(A11)', 'FALSE'],
    ['TEXTJOIN("|",FALSE,TAKE(ISFORMULA(A8:A11),4))', 'TRUE|TRUE|TRUE|FALSE'],
    ['TEXTJOIN("|",FALSE,TAKE(ISFORMULA(A10#),2))', 'TRUE|FALSE'], ['FORMULATEXT(A9)', '#N/A']
  ])('checks source formula records in %s', (formula, expected) => {
    const { model, result } = sheet(['', '7', 'Hello, world!', '', '2', '#N/A', '', '1', '2', '1', '2'], formula);
    Object.assign(model.rows[0].cells[0], { formula: 'TODAY()', needsCalculation: true });
    Object.assign(model.rows[3].cells[0], { formula: '3/0', needsCalculation: true });
    model.rows[4].cells[0].sharedFormulaId = 0;
    model.rows[5].cells[0].valueType = 'error';
    model.rows[6].cells.length = 0;
    model.rows[7].cells[0].formula = 'SEQUENCE(2)';
    model.rows[9].cells[0].formula = 'SEQUENCE(2)';
    model.sharedFormulas = { 0: { formula: '3/0', row: 4, column: 1, firstRow: 4, lastRow: 5, firstColumn: 1, lastColumn: 1 } };
    model.arrayFormulas = [
      { firstRow: 8, lastRow: 9, firstColumn: 1, lastColumn: 1 },
      { firstRow: 10, lastRow: 11, firstColumn: 1, lastColumn: 1, dynamic: true }
    ];
    const other = sheet([''], '42').model;
    other.name = 'Formula data';
    other.rows[0].cells[0].formula = 'UNSUPPORTED()';
    registerWorkbookFormulas({ sheets: [model, other], warnings: [], definedNames: [
      { name: 'SourceCell', formula: "'Formula data'!$A$1" }, { name: 'ConstantName', formula: '7' }
    ] });
    expect(resolveCellValue(model, result)).toBe(expected);
    if (expected === 'TRUE' || expected === 'FALSE') expect(result.valueType).toBe('boolean');
    expect(model.rows[0].cells[0].needsCalculation).toBe(true);
    expect(model.rows[3].cells[0].needsCalculation).toBe(true);
  });

  it('projects a declared spill and slices a whole grid without visiting reference values', () => {
    const { model, result } = sheet(['1', '2'], 'ISFORMULA(A1:A2)');
    model.rows[0].cells[0].formula = '1/0';
    model.arrayFormulas = [{ firstRow: 1, lastRow: 2, firstColumn: 2, lastColumn: 2, dynamic: true }];
    model.rows.push({ index: 1_048_576, cells: [
      { ref: 'XFD1048576', row: 1_048_576, column: 16_384, formula: 'NA()', value: '', needsCalculation: true }
    ] });
    expect(resolveCellValue(model, result)).toBe('TRUE');
    expect(displaySpillCell(model, 2, 2)).toMatchObject({ value: 'FALSE', valueType: 'boolean' });
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      const formula = 'TEXTJOIN("|",FALSE,TAKE(ISFORMULA(A1:XFD1048576),-1,-2))';
      expect(evaluateWorksheetFormula(model, formula, result)).toBe('FALSE|TRUE');
      expect(get).toHaveBeenCalledTimes(2);
      expect(model.rows.at(-1)!.cells[0].needsCalculation).toBe(true);
    } finally { get.mockRestore(); }
  });
});

describe('array selection formulas', () => {
  it.each([
    ['SUM(FILTER({1,2;3,4;5,6},{TRUE;FALSE;TRUE}))', '14'],
    ['TEXTJOIN(",",TRUE,FILTER({1,2,3;4,5,6},{0,1,1}))', '2,3,5,6'],
    ['FILTER(2,FALSE)', '#CALC!'],
    ['FILTER(2,TRUE,1/0)', '2'],
    ['FILTER(2,FALSE,"none")', 'none'],
    ['FILTER({1,2;3,4},{1,#N/A})', '#N/A'],
    ['INDEX(FILTER({1,2;3,4},{0;1}),1,3)', '#REF!'],
    ['FILTER({1,2;3,4},{1;0;0})', '#VALUE!'],
    ['FILTER({1,2;3,4},{1,0;0,1})', '#VALUE!'],
    ['TEXTJOIN(",",TRUE,CHOOSEROWS({1,2;3,4;5,6},-1,1,-1))', '5,6,1,2,5,6'],
    ['TEXTJOIN(",",TRUE,CHOOSECOLS({1,2,3;4,5,6},-1,{1;3}))', '3,1,3,6,4,6'],
    ['INDEX(CHOOSEROWS({1;2;3},-1),1)', '3'],
    ['INDEX(CHOOSEROWS({7;8;9},"1900-01-01"),1)', '7'],
    ['INDEX(CHOOSECOLS({7,8,9},"1900-01-01"),1,1)', '7'],
    ['CHOOSECOLS({1,2,3;4,5,6},{1,2;2,1})', '#VALUE!'],
    ['CHOOSEROWS({1,2;3,4},{1,#REF!;2,1})', '#VALUE!'],
    ['INDEX(CHOOSECOLS({1,2,3},0),1)', '#VALUE!'],
    ['INDEX(CHOOSECOLS({1,2,3},-4),1)', '#VALUE!'],
    ['TEXTJOIN("|",TRUE,_xlfn.TAKE({1,2,3;4,5,6;7,8,9},-2.8,2))', '4|5|7|8'],
    ['TEXTJOIN("|",TRUE,TAKE({1,2,3;4,5,6},,-2))', '2|3|5|6'],
    ['TEXTJOIN("|",TRUE,TAKE({1,2;3,4},-50,50))', '1|2|3|4'],
    ['TEXTJOIN("|",TRUE,DROP({1,2,3;4,5,6;7,8,9},1,-2))', '4|7'],
    ['TEXTJOIN("|",TRUE,DROP({1,2;3,4},0,1))', '2|4'],
    ['TEXTJOIN("|",TRUE,DROP({1,2;3,4},,-1))', '1|3'],
    ['TEXTJOIN("|",TRUE,DROP({1,2;3,4},0,0))', '1|2|3|4'],
    ['TEXTJOIN("|",TRUE,TAKE({1,2,3;4,5,6},1,{1;2;1}))', '1|1|1'],
    ['TEXTJOIN("|",TRUE,DROP({1,2;3,4},{0;1},{0,1}))', '1|2|3|4'],
    ['TEXTJOIN("|",TRUE,IFERROR(DROP({1,2;3,4},1,{0,1,2,#REF!}),"invalid"))', '3|4|invalid|invalid'],
    ['TEXTJOIN("|",TRUE,TAKE(SEQUENCE(1048576,16384),{-1,1},-1))', '17179869184|16384'],
    ['INDEX(DROP(SORT({3;#N/A;2;1}),-1),2)', '2'],
    ['SUM(TAKE({#N/A,2;3,4},-1))', '7'],
    ['SUM(TAKE(A:A,2))', '3'],
    ['INDEX(TAKE(A:A,-1),1)', '0'],
    ['TAKE(2,1)', '2'],
    ['TAKE(A1:A3,A2:A3)', '#VALUE!'],
    ['TAKE({1;2})', '#VALUE!'],
    ['DROP({1;2},,)', '#VALUE!'],
    ['TAKE({1;2},0)', '#CALC!'],
    ['DROP({1;2},-3)', '#CALC!'],
    ['DROP({1,2;3,4},1,2)', '#CALC!'],
    ['DROP({1;2},#N/A)', '#N/A'],
    ['TAKE({1;2},1e309)', '#NUM!'],
    ['TEXTJOIN(",",TRUE,LET(data,FILTER({1;#N/A;3},{1;1;1}),IF(ISNA(data),"-",data)))', '1,-,3'],
    ['TEXTJOIN(",",TRUE,LET(data,{1;0;1},IF(data,4,IFERROR(1/0,6))))', '4,6,4'],
    ['TEXTJOIN(",",TRUE,LET(data,{1;1},IF(data,4,1/0)))', '4,4'],
    ['COUNT(FILTER(A:A+0,A:A=0))', '1048573'],
    ['ROWS((A1:A2,Z2:Z3))', '#REF!'],
    ['COLUMNS((A1:A2,Z2:Z3))', '#REF!'],
    ['TRIMRANGE(A1:A3,{1,1},2)', '#VALUE!'],
    ['TRIMRANGE(Z1:Z3)', '#REF!'],
    ['TRIMRANGE(Z1:AA3)', '#REF!'],
    ['ROWS(TRIMRANGE(Z:AA,0,0))', '1048576']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it('evaluates parsed cross-sheet selectors and reads only stored inputs for a full-width sparse FILTER', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createArraySelectionWorkbook());
    expect(summary.rows[0].cells.map(cell => resolveCellValue(summary, cell))).toEqual(['28', '5', '2|3|2|5|7|5', '-', '90', '8']);
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      expect(resolveCellValue(summary, summary.rows.at(-1)!.cells[0])).toBe('14');
      expect(get.mock.calls).toEqual([[2, 4], [1048576, 16384]]);
    } finally { get.mockRestore(); }
  });
});

describe('TEXTSPLIT', () => {
  it.each([
    ['TEXTJOIN("|",FALSE,_xlfn.TEXTSPLIT(",a,,b,",","))', '|a||b|', 'text'],
    ['TEXTJOIN("|",FALSE,TEXTSPLIT("a;!b!!c;",,{";","!"},TRUE))', 'a|b|c', 'text'],
    ['TEXTJOIN("|",FALSE,TEXTSPLIT("A,B;C",",",";",,,"pad"))', 'A|B|C|pad', 'text'],
    ['TEXTJOIN("|",FALSE,TEXTSPLIT("a,b;,;x",",",";",TRUE,,"pad"))', 'a|b|x|pad', 'text'],
    ['TEXTJOIN("|",FALSE,TEXTSPLIT("a,,b;c,d",",",";",TRUE))', 'a|b|c|d', 'text'],
    ['TEXTJOIN("|",FALSE,TRIM(TEXTSPLIT("  A   A  , B ",",")))', 'A A|B', 'text'],
    ['TEXTJOIN("|",FALSE,TEXTSPLIT("ABxCDXÉ","x",,,1))', 'AB|CD|É', 'text'],
    ['TEXTJOIN("|",FALSE,TEXTSPLIT("Mr. A, B",{" ",", ","Mr. "},,TRUE))', 'A|B', 'text'],
    ['TEXTJOIN("|",FALSE,TEXTSPLIT("α[β]🙂γ",{"[","]🙂"}))', 'α|β|γ', 'text'],
    ['INDEX(TEXTSPLIT("a,b;c",",",";"),2,2)', '#N/A', 'error'],
    ['INDEX(TEXTSPLIT("a,b;c",",",";",,,#REF!),2,2)', '#REF!', 'error'],
    ['INDEX(TEXTSPLIT("a,b;c",",",";",,,#REF!),1,2)', 'b', 'text'],
    ['INDEX(TEXTSPLIT("a,b;c",",",";",,,FALSE),2,2)', 'FALSE', 'boolean'],
    ['INDEX(TEXTSPLIT("a,b;c",",",";",,,0),2,2)', '0', undefined],
    ['TEXTSPLIT("same",",")', 'same', 'text'],
    ['TEXTSPLIT("",",")', '#VALUE!', 'error'], ['TEXTSPLIT("test","")', '#VALUE!', 'error'],
    ['TEXTSPLIT("test")', '#VALUE!', 'error'], ['TEXTSPLIT("test",",",,,2)', '#VALUE!', 'error'],
    ['TEXTSPLIT(",,",",",,TRUE)', '#CALC!', 'error'], ['TEXTSPLIT(#N/A,",")', '#N/A', 'error']
  ])('calculates %s', (formula, expected, type) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });

  it('counts padding without expanding the rectangular result', () => {
    const source = 'a,'.repeat(8_000) + 'end' + ';r'.repeat(8_000);
    const { model, result } = sheet([source], 'SUM(TEXTSPLIT(A1,",",";",,,2))');
    model.rows[0].cells[0].valueType = 'text';
    expect(resolveCellValue(model, result)).toBe('128000000');
  });
});

describe('stacking formula arrays', () => {
  it.each([
    ['TEXTJOIN("|",TRUE,_xlfn.HSTACK({1;2},{3;4},{5;6}))', '1|3|5|2|4|6'],
    ['TEXTJOIN("|",TRUE,IFERROR(_xlfn.VSTACK({1,2,3},{4,5},{6}),"-"))', '1|2|3|4|5|-|6|-|-'],
    ['TEXTJOIN("|",TRUE,IFNA(HSTACK({1;2},3,NA()),"-"))', '1|3|-|2|-|-'],
    ['INDEX(IFNA(HSTACK(1,1/0),99),1,2)', '#DIV/0!'],
    ['INDEX(VSTACK({TRUE,"";FALSE,0},7),2,1)', 'FALSE'],
    ['INDEX(VSTACK({TRUE,"";FALSE,0},7),1,2)', ''],
    ['INDEX(HSTACK({1;2},{3,4}),2,3)', '#N/A'],
    ['INDEX(VSTACK({1;2},{3,4}),1,2)', '#N/A'],
    ['INDEX(HSTACK(A1:A3),1)', '1'],
    ['LET(values,VSTACK(A1:A2,{0;3}),TEXTJOIN("|",TRUE,FILTER(values,values<>"")))', '1|0|3'],
    ['COUNT(HSTACK(A:A,C:XFD))', '2'],
    ['SUM(HSTACK(A:A,C:XFD))', '4'],
    ['SUM(VSTACK(SEQUENCE(524288,16384,2,0),SEQUENCE(524288,16384,2,0)))', String(1_048_576 * 16_384 * 2)],
    ['SUM(TAKE(IFERROR(HSTACK(SEQUENCE(1048576,16383),9),0),-1,-2))', String(1_048_576 * 16_383)],
    ['SUM(TAKE(VSTACK(SEQUENCE(1048575,1),{23,24}),-1))', '47'],
    ['COUNT(TAKE(VSTACK(SEQUENCE(1048575,1),{23,24}),1048575,-1))', '0'],
    ['SUM(HSTACK(A:A,7))', '#N/A'],
    ['VSTACK(A:A,A1)', '#SPILL!'],
    ['HSTACK(A:XFD,A1)', '#SPILL!'],
    ['HSTACK()', '#VALUE!'],
    ['VSTACK(1,,2)', '#VALUE!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('distinct records and text substitution', () => {
  it.each([
    ['TEXTJOIN("|",TRUE,_xlfn.UNIQUE({"North",2;"north",2;"South",2;"North",3}))', 'North|2|South|2|North|3'],
    ['TEXTJOIN("|",TRUE,UNIQUE({1,1,2;3,3,4},TRUE))', '1|2|3|4'],
    ['TEXTJOIN("|",TRUE,UNIQUE({1,1,2;3,3,4},TRUE,TRUE))', '2|4'],
    ['TEXTJOIN("|",TRUE,UNIQUE({"North";"north";"South"},,TRUE))', 'South'],
    ['UNIQUE({2;2},,TRUE)', '#CALC!'],
    ['ROWS(UNIQUE({0;"0";FALSE;0}))', '3'],
    ['ROWS(UNIQUE(VSTACK(A1:A3,0)))', '4'],
    ['IFNA(INDEX(UNIQUE({#N/A;#N/A;7}),1),19)', '19'],
    ['ROWS(UNIQUE(HSTACK(A:A,C:XFD)))', '3'],
    ['COLUMNS(UNIQUE(HSTACK(A:A,C:XFD),TRUE))', '2'],
    ['SUM(UNIQUE(A:A,,TRUE))', '4'],
    ['INDEX(UNIQUE(SEQUENCE(1048576),TRUE,TRUE),1048576)', '1048576'],
    ['UNIQUE({1;2},A1:A2)', '#VALUE!'],
    ['SUBSTITUTE("north north North","north","south")', 'south south North'],
    ['SUBSTITUTE("aaaa","aa","b",2)', 'aab'],
    ['SUBSTITUTE("abcabc","abc","$&",2.9)', 'abc$&'],
    ['SUBSTITUTE("abc","abc","x",7)', 'abc'],
    ['SUBSTITUTE("abc","","x")', 'abc'],
    ['SUBSTITUTE("abc","a","",0)', '#VALUE!'],
    ['TEXTJOIN("|",TRUE,SUBSTITUTE(HSTACK({"red";"green"},{"fed";"red"}),"ed","!"))', 'r!|f!|green|r!'],
    ['INDEX(TAKE(SUBSTITUTE(HSTACK(A:A,C:XFD),1,"yes"),-1,-1),1)', '']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('array COUNTIF and CHOOSE', () => {
  it.each([
    ['TEXTJOIN("|",TRUE,COUNTIF(A1:A4,A1:A4))', '2|0|2|1'],
    ['TEXTJOIN("|",TRUE,COUNTIF(A1:A4,{"",">1","<>1","*"}))', '1|1|2|0'],
    ['TEXTJOIN("|",TRUE,IFNA(COUNTIF(A1:A4,{1,#N/A,3}),99))', '2|99|1'],
    ['SUMPRODUCT(COUNTIF(INDIRECT({"A1:A4";"A1:A2"}),1))', '3'],
    ['SUMPRODUCT(COUNTIF(INDIRECT({"A1:A4";"R1C1:R2C1"},{TRUE;FALSE}),1))', '3'],
    ['SUMPRODUCT(COUNTIF(INDIRECT({"A1:A4";"A1:A2"}),{1;""}))', '3'],
    ['SUMPRODUCT(IFERROR(COUNTIF(INDIRECT({"A1:A4";"Missing!A1:A4";"[Other.xlsx]Sheet1!A1"}),1),10))', '22'],
    ['SUM(COUNTIF(INDIRECT("A1:A4"),{1,3}))', '3'],
    ['SUMPRODUCT(INDIRECT({"A1";"A4"}))', '4'],
    ['INDEX(COUNTIF(A:A,A:A),1048576)', '0'],
    ['SUM(COUNTIF(A:A,A:A))', '5'],
    ['CHOOSE(2.7,1/0,42)', '42'],
    ['SUM(CHOOSE(2,1/0,A1:A4))', '5'],
    ['CHOOSE(0,1,2)', '#VALUE!'],
    ['CHOOSE(2,1,)', '0'],
    ['TEXTJOIN("|",TRUE,CHOOSE({1,2},{1;2;3},{4;5;6}))', '1|4|2|5|3|6'],
    ['TEXTJOIN("|",TRUE,CHOOSE({2;1},{1,2,3},{4,5,6}))', '4|5|6|1|2|3'],
    ['TEXTJOIN("|",TRUE,CHOOSE({2;1;2},{1;2;3},{4;5;6}))', '4|2|6'],
    ['TEXTJOIN("|",TRUE,IFERROR(CHOOSE({1,2},{1;2},{3;4;5}),"-"))', '1|3|2|4|-|5'],
    ['TEXTJOIN("|",TRUE,IFERROR(CHOOSE({1,0;2,1},4,5),"-"))', '4|-|5|4'],
    ['SUM(CHOOSE({2,1},A:A,C:C))', '5'],
    ['ROWS(CHOOSE({2,1},A:A,C:C))', '1048576'],
    ['SUM(TAKE(CHOOSE({1,2},SEQUENCE(1048576),9),-1))', '1048585']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '', '1', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('conditional aggregates with error cells as criteria', () => {
  it.each([
    ['COUNTIF(A1:A5,A1)', '2'],
    ['COUNTIF(A1:A5,A3)', '1'],
    ['TEXTJOIN("|",FALSE,COUNTIF(A1:A5,A1:A4))', '2|2|1|2'],
    ['COUNTIFS(A1:A5,A1,C1:C5,">2")', '1'],
    ['SUMIF(A1:A5,A1,C1:C5)', '9'],
    ['SUMIFS(C1:C5,A1:A5,A1)', '9'],
    ['AVERAGEIF(A1:A5,A1,C1:C5)', '4.5'],
    ['AVERAGEIFS(C1:C5,A1:A5,A1)', '4.5'],
    ['MINIFS(C1:C5,A1:A5,A1)', '2'],
    ['MAXIFS(C1:C5,A1:A5,A1)', '7'],
    ['SUMIFS(A1:A5,A1:A5,A3)', '#DIV/0!'],
    ['COUNTIF(A1:A5,Missing!A1)', '#REF!'],
    ['COUNTIF(A1:A5,NA())', '#N/A']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['#N/A', '#N/A', '', '#N/A', '12'], formula);
    model.rows[0].cells[0].valueType = model.rows[3].cells[0].valueType = 'error';
    model.rows[1].cells[0].valueType = 'text';
    Object.assign(model.rows[2].cells[0], { formula: '1/0', needsCalculation: true });
    for (const [index, value] of ['2', '50', '100', '7', '80'].entries()) {
      const row = model.rows[index];
      row.cells.push({ ref: `C${row.index}`, row: row.index, column: 3, value });
    }
    model.columnCount = 3;
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });
});

describe('LET', () => {
  it.each([
    ['LET(x,5,SUM(x,1))', '6'],
    ['_xlfn.LET(_xlpm.score,MAX(A:A),_xlpm.total,_xlpm.score*2,_xlpm.total+score)', '9'],
    ['LET(x,2,LET(x,x+1,x+4)+x)', '9'],
    ['LET(x,4,IFERROR(LET(x,2,1/0),x)+x)', '8'],
    ['LET(amount,1/0,IFERROR(amount,9))', '9'],
    ['LET(unused,1/0,2)', '2'],
    ['LET(amount,1/0,amount)', '#DIV/0!'],
    ['LET(data,A:A,SUM(data))', '6'],
    ['LET(data,A:A,INDEX(data,3))', '3'],
    ['LET(keys,A1:A3,XLOOKUP(2,keys,keys))', '2'],
    ['LET(data,{1,2;3,4},INDEX(data,2,2))', '4'],
    ['LET(data,A1:A3*2,AGGREGATE(14,4,data,2))', '4'],
    ['LET(data,A1:A3*2,TEXTJOIN("-",FALSE,data))', '2-4-6'],
    ['LET(data,{1,0,2},SUMPRODUCT(data^2))', '5'],
    ['SUM(LET(data,A1:A3,data))', '6'],
    ['LET(XFE1,3,XFE1)', '3'],
    ['LET(C,3,C)', '#NAME?'],
    ['LET(RC1,3,RC1)', '#NAME?'],
    ['LET(A1,3,A1)', '#NAME?'],
    ['LET(amount,1,AMOUNT,2,amount)', '#NAME?'],
    ['LET(first,second,second,2,first)', '#NAME?'],
    ['LET(amount,1)', '#VALUE!'],
    ['LET(amount,1,)', '#VALUE!']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it('evaluates named ranges and counts entire grid gaps with one read of the stored array position', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createLetWorkbook());
    expect(summary.rows[0].cells.map(cell => resolveCellValue(summary, cell))).toEqual(['26', '58', '13', '41', 'saved fallback', '4/5', '991']);
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      expect(resolveCellValue(summary, summary.rows.at(-1)!.cells[0])).toBe(String(16_380 * 1_048_576 + 24));
      expect(get).toHaveBeenCalledExactlyOnceWith(1048576, 16384);
    } finally { get.mockRestore(); }
  });

  it('reuses sparse iterators and computed positions in a chain of array bindings', () => {
    const chain = Array.from({ length: 70 }, (_, i) => `term${i + 1},term${i}+term${i}`).join(',');
    const { model, result } = sheet(['2'], `LET(term0,A:A+1,${chain},SUM(term70))`);
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      expect(resolveCellValue(model, result)).toBe(String((1_048_575 + 3) * 2 ** 70));
      expect(get).toHaveBeenCalledExactlyOnceWith(1, 1);
    } finally { get.mockRestore(); }
  });
});

describe('standard deviation, variance and median', () => {
  it.each([
    ['STDEV(2,4,6)', 2], ['_xlfn.STDEV.S({2;4;6})', 2],
    ['STDEVP(2,6)', 2], ['_xlfn.STDEV.P({2,6})', 2],
    ['VAR(1,3,5)', 4], ['_xlfn.VAR.S({1,3,5})', 4],
    ['VARP(1,5)', 4], ['_xlfn.VAR.P({1,5})', 4],
    ['MEDIAN(9,2,3,1)', 2.5], ['MEDIAN({"9",TRUE,2,4})', 3], ['MEDIAN(TRUE,"2",6)', 2],
    ['STDEVA({3,TRUE,"9"})', Math.sqrt(7 / 3)], ['STDEVPA({3,TRUE,"9"})', Math.sqrt(14 / 9)],
    ['VARA(A:A)', 7 / 3], ['VARPA(A:A)', 14 / 9], ['MEDIAN(A:A)', 3],
    ['STDEV.S(TRUE,"2")', Math.SQRT1_2], ['VAR.S(1)', '#DIV/0!'], ['STDEV.P(1)', 0],
    ['STDEVP(C:C)', '#DIV/0!'], ['MEDIAN(C:C)', '#NUM!'], ['MEDIAN({2,#N/A,4})', '#N/A'],
    ['VAR.P({2,#REF!},4)', '#REF!'], ['STDEV.S(NA(),1,3)', '#N/A'], ['VAR.S("label",1,3)', '#VALUE!'],
    ['VAR.S({1000000000000000,1000000000000001,1000000000000003})', 7 / 3],
    ['STDEV.P(-1E200,1E200)', 1e200], ['VAR.P(-1E200,1E200)', '#NUM!'],
    ['AGGREGATE(8,4,{-1E200;1E200})', 1e200],
    ['SUM(BYROW({1,3;2,6},LAMBDA(group,VAR.P(group))))', 5]
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['3', 'TRUE', '9'], formula);
    model.rows[1].cells[0].valueType = 'boolean';
    model.rows[2].cells[0].valueType = 'text';
    const calculated = resolveCellValue(model, result);
    if (typeof expected === 'number') expect(Number(calculated)).toBeCloseTo(expected, 12);
    else {
      expect(calculated).toBe(expected);
      expect(result.valueType).toBe('error');
    }
  });

  it('uses weighted sparse defaults over a full cross-sheet range', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createStatisticalFormulaWorkbook());
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      const size = 1_048_576 * 16_384;
      const expected = (16 * 11 / size) * (1 - 11 / size);
      expect(Number(resolveCellValue(summary, summary.rows[1].cells[3])) / expected).toBeCloseTo(1, 12);
      expect(resolveCellValue(summary, summary.rows[1].cells[4])).toBe('997');
      expect(summary.rows.at(-1)!.cells.map(cell => [cell.ref, resolveCellValue(summary, cell)])).toEqual([
        ['XFB1048576', '88'], ['XFC1048576', '176'], ['XFD1048576', '29.46391572']
      ]);
      expect(get.mock.calls.length).toBeLessThan(100);
    } finally { get.mockRestore(); }
  });
});

describe('percentile, quartile and order statistic formulas', () => {
  it.each([
    ['PERCENTILE(A:A,30%)', '1.9'], ['_xlfn.PERCENTILE.INC({1;3;2;4},0.3)', '1.9'],
    ['_xlfn.PERCENTILE.EXC(A:A,0.3)', '1.5'], ['PERCENTILE.INC(A:A,0)', '1'], ['PERCENTILE.INC(A:A,1)', '4'],
    ['PERCENTILE.EXC(A:A,1/5)', '1'], ['PERCENTILE.EXC(A:A,4/5)', '4'],
    ['PERCENTILE.EXC(SEQUENCE(48),1/49)', '1'], ['PERCENTILE.EXC(SEQUENCE(48),48/49)', '48'],
    ['PERCENTILE.EXC(SEQUENCE(48),1/49-0.000000000001)', '#NUM!'],
    ['AGGREGATE(18,4,SEQUENCE(48),1/49)', '1'],
    ['PERCENTILE.EXC({23},0.5)', '23'], ['PERCENTILE.EXC({23},0.4)', '#NUM!'],
    ['QUARTILE({1,2,4,7,8,9,10,12},1)', '3.5'], ['_xlfn.QUARTILE.INC(A:A,2.9)', '2.5'],
    ['_xlfn.QUARTILE.EXC({6,7,15,36,39,40,41,42,43,47,49},3)', '43'],
    ['QUARTILE.EXC(A:A,0)', '#NUM!'], ['QUARTILE.EXC(A:A,4)', '#NUM!'], ['QUARTILE.EXC({1,3},1)', '#NUM!'],
    ['PERCENTILE.EXC(A:A,0)', '#NUM!'], ['PERCENTILE.EXC(A:A,1)', '#NUM!'],
    ['PERCENTILE.INC(A:A,-0.1)', '#NUM!'], ['PERCENTILE.INC(D:D,0.5)', '#NUM!'],
    ['PERCENTILE.INC({1,#DIV/0!,3},0.5)', '#DIV/0!'], ['PERCENTILE.INC(A:A,"invalid")', '#VALUE!'],
    ['LARGE({1,#REF!},#N/A)', '#N/A'], ['SMALL({1,#REF!},#DIV/0!)', '#DIV/0!'],
    ['LARGE(A:A,2.2)', '2'], ['LARGE(A:A,0.9)', '#NUM!'], ['LARGE(A:A,4.1)', '#NUM!'],
    ['SMALL(A:A,2.2)', '2'],
    ['PERCENTILE.INC({1,#REF!},#N/A)', '#N/A'], ['QUARTILE.EXC({1,#REF!},#DIV/0!)', '#DIV/0!'],
    ['PERCENTILE.INC(A:A,"1900-01-01")', '4'], ['QUARTILE.INC(A:A,"1900-01-02")', '2.5'],
    ['QUARTILE.INC(A:A,)', '#VALUE!'], ['QUARTILE.INC(A:A,1,2)', '#VALUE!'],
    ['PERCENTILE.INC({1,TRUE,"2",4},0.5)', '2.5'],
    ['TEXTJOIN("|",FALSE,IFERROR(PERCENTILE.EXC(A:A,{0.2,0.1,0.8}),"out"))', '1|out|4'],
    ['TEXTJOIN("|",FALSE,QUARTILE.INC(A:A,{0;2;4}))', '1|2.5|4']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '3', '2', '4'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });

  it('uses one weighted sample for a sparse whole-sheet calculation with multiple percentiles', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createPercentileWorkbook());
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      const range = summary.rows.at(-1)!.cells[0];
      expect(resolveCellValue(summary, range)).toBe('1');
      expect([16382, 16383, 16384].map(column => displaySpillCell(summary, 1_048_576, column)?.value)).toEqual(['2', '2', '4']);
      // The condition and selected value each read the source once, across all four output positions.
      expect(get.mock.calls.filter(([row, column]) => row === 1048576 && column === 1)).toHaveLength(2);
      expect(get.mock.calls.length).toBeLessThan(50);
    } finally { get.mockRestore(); }
  });
});

describe('statistical mode formulas', () => {
  it.each([
    ['MODE(A:A)', '9'], ['_xlfn.MODE.SNGL({9,3,3,9})', '9'],
    ['MODE.SNGL((A2:A3,A1,A4))', '3'], ['MODE(0,0,2,2)', '0'],
    ['MODE(TRUE,"1",2)', '1'], ['MODE(60,"1900-02-29",2)', '60'],
    ['MODE.SNGL({3,"3",TRUE;9,9,FALSE})', '9'], ['MODE(8,8,"")', '8'],
    ['MODE(8,8,"bad")', '#VALUE!'], ['MODE(8,8,#DIV/0!)', '#DIV/0!'],
    ['MODE.MULT(A1:A2)', '#N/A'], ['MODE.SNGL(C:C)', '#N/A'],
    ['MODE.MULT(2,2,)', '#VALUE!'], ['MODE()', '#VALUE!'],
    ['TEXTJOIN("|",FALSE,MODE.MULT({9,3,3,9,2,2}))', '9|3|2'],
    ['TEXTJOIN("|",FALSE,MODE.MULT({9,3;4,9;3,4}))', '9|4|3'],
    ['INDEX(TRANSPOSE(_xlfn.MODE.MULT({9,3,3,9,2,2})),1,3)', '2']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['9', '3', '3', '9'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });

  it('counts weighted defaults over two entire grids for a tied result at the final cell', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createModeWorkbook());
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      expect(summary.rows[0].cells.map(cell => resolveCellValue(summary, cell))).toEqual(['9', '9', '9', '12', '997']);
      expect(displaySpillCell(summary, 2, 3)?.value).toBe('3');
      expect(displaySpillCell(summary, 3, 3)).toMatchObject({ value: '#N/A', valueType: 'error' });
      expect(summary.rows[1].cells.map(cell => resolveCellValue(summary, cell))).toEqual(['#REF!', '2']);
      expect(resolveCellValue(summary, summary.rows[2].cells[0])).toBe('8|5');
      expect(resolveCellValue(summary, summary.rows.at(-1)!.cells[0])).toBe('6');
      expect(displaySpillCell(summary, 1_048_575, 16_384)?.value).toBe('2');
      expect(displaySpillCell(summary, 1_048_576, 16_384)?.value).toBe('4');
      expect(get.mock.calls.length).toBeLessThan(150);
    } finally { get.mockRestore(); }
  });
});

describe('rank and percent rank formulas', () => {
  it.each([
    ['RANK(9,A:A)', '1'], ['_xlfn.RANK.EQ(5,A:A)', '3'], ['RANK.EQ(9,A:A,-1)', '3'],
    ['_xlfn.RANK.AVG(9,A:A)', '1.5'], ['RANK.AVG(9,A:A,1)', '3.5'], ['RANK.AVG(3,A:A,0)', '4'],
    ['RANK(3,(A1,A3,A4))', '3'], ['RANK(9,{3;5;9;9;TRUE;"10"})', '1'],
    ['RANK(7,A:A)', '#N/A'], ['RANK(1,C:C)', '#N/A'], ['RANK(5,A:A,)', '3'],
    ['RANK(9,{5,#DIV/0!,9})', '#DIV/0!'], ['RANK(9,A:A,"bad")', '#VALUE!'],
    ['RANK.EQ(#N/A,{5,#REF!,9})', '#N/A'], ['RANK.AVG(#DIV/0!,{5,#REF!,9})', '#DIV/0!'],
    ['RANK("1900-01-09",A:A)', '1'], ['PERCENTRANK(A:A,"1900-01-05")', '0.333'],
    ['PERCENTRANK.INC({5,#REF!,9},#N/A)', '#N/A'],
    ['PERCENTRANK(A:A,9)', '0.666'], ['_xlfn.PERCENTRANK.INC(A:A,7)', '0.5'],
    ['_xlfn.PERCENTRANK.EXC(A:A,9)', '0.6'], ['PERCENTRANK.EXC(A:A,3)', '0.2'],
    ['PERCENTRANK.INC(A:A,5,5)', '0.33333'], ['PERCENTRANK.INC(A:A,5,)', '0.333'],
    ['PERCENTRANK.INC(A:A,5,2.9)', '0.33'], ['PERCENTRANK.INC(A:A,5,0)', '#NUM!'],
    ['PERCENTRANK.EXC({1,2,3,6,6,6,7,8,9},5.43)', '0.381'],
    ['PERCENTRANK.EXC({1,2,3,6,6,6,7,8,9},5.43,1)', '0.3'],
    ['PERCENTRANK.INC({0,0,10,10},5)', '0.5'], ['PERCENTRANK.EXC({0,0,10,10},5)', '0.5'],
    ['PERCENTRANK.INC({-1E308,1E308},0)', '0.5'], ['PERCENTRANK.INC({3,5},2)', '#N/A'],
    ['PERCENTRANK.INC({3,5},6)', '#N/A'], ['PERCENTRANK.INC(C:C,0)', '#NUM!'],
    ['PERCENTRANK.INC(SEQUENCE(101),30,2)', '0.29'],
    ['TEXTJOIN("|",FALSE,IFNA(RANK.AVG({9,7,3},A:A,{0,0,1}),"absent"))', '1.5|absent|1'],
    ['TEXTJOIN("|",FALSE,PERCENTRANK.INC(A:A,{3;5;7},{1,2}))', '0|0|0.3|0.33|0.5|0.5']
  ])('evaluates %s', (formula, expected) => {
    const { model, result } = sheet(['9', '9', '5', '3'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });

  it('ranks a weighted whole-sheet sample once for the declared output', async () => {
    const { sheets: [summary] } = await loadXlsxWorkbook(await createRankingWorkbook());
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      const anchor = summary.rows.at(-1)!.cells[0];
      expect(resolveCellValue(summary, anchor)).toBe('8589934590.5');
      expect([16382, 16383, 16384].map(column => displaySpillCell(summary, 1_048_576, column)?.value))
        .toEqual(['#N/A', '17179869182.5', '17179869182.5']);
      expect(get.mock.calls.filter(([row, column]) => row === 1048576 && column === 1)).toHaveLength(1);
      expect(get.mock.calls.length).toBeLessThan(50);
      expect(resolveCellValue(summary, summary.rows[2].cells[0])).toBe('0.99999999');
    } finally { get.mockRestore(); }
  });

  it('returns an invalid selector without scanning a full worksheet sample', async () => {
    const { sheets: [model] } = await loadXlsxWorkbook(await createRankingWorkbook());
    const visit = vi.spyOn(WorksheetCellIndex.prototype, 'forEachInRange');
    try {
      for (const formula of ['LARGE(Data!A:XFD,NA())', 'RANK.EQ(NA(),Data!A:XFD)']) {
        const result: ParsedCell = { ref: 'F3', row: 3, column: 6, value: '', formula, needsCalculation: true };
        expect(resolveCellValue(model, result)).toBe('#N/A');
        expect(result.valueType).toBe('error');
      }
      expect(visit).not.toHaveBeenCalled();
    } finally { visit.mockRestore(); }
  });

  it('reuses a cross-sheet rank sample within a render and releases it before the next render', async () => {
    const { sheets: [summary, data] } = await loadXlsxWorkbook(await createRankingWorkbook());
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'forEachInRange');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const clock = formulaClock(summary), pinnedTime = Date.now();
      clock.time = pinnedTime;
      const cells = summary.rows[0].cells;
      const scans = () => get.mock.calls.filter(([first, last, left, right]) => first === 1 && last === 1048576 && left === 1 && right === 1);
      expect(withFormulaTime(summary, () => cells.map(cell => resolveCellValue(summary, cell)))).toEqual(['1', '1.5', '1', '0.5']);
      expect(scans()).toHaveLength(1);
      data.rows[0].cells[0].value = '10';
      cells[0].needsCalculation = true;
      expect(withFormulaTime(summary, () => resolveCellValue(summary, cells[0]))).toBe('2');
      expect(scans()).toHaveLength(2);
      expect(clock.time).toBe(pinnedTime);
    } finally { get.mockRestore(); vi.useRealTimers(); }
  });

  it('retains clock dependencies for each rank that uses a shared sample', () => {
    const { model: data } = sheet(['', '1.5'], '');
    const source = data.rows[0].cells[0];
    source.formula = 'DAY(TODAY())';
    source.needsCalculation = true;
    data.rows[0].cells.splice(1);
    const { model: summary, result } = sheet(['0', '0'], `RANK(1.5,'${data.name}'!A:A)`);
    summary.name = 'Summary';
    const second = { ...result, ref: 'B2', row: 2, formula: `_xlfn.RANK.AVG(1.5,'${data.name}'!A:A)` };
    summary.rows[1].cells.push(second);
    registerWorkbookFormulas({ sheets: [summary, data] });
    vi.useFakeTimers({ toFake: ['Date'] });
    const ranks = () => withFormulaTime(summary, () => [result, second].map(cell => resolveCellValue(summary, cell)));
    try {
      vi.setSystemTime(new Date(2025, 0, 1, 12));
      expect(ranks()).toEqual(['1', '1']);
      vi.setSystemTime(new Date(2025, 0, 2, 12));
      expect(ranks()).toEqual(['2', '2']);
    } finally { vi.useRealTimers(); }
  });

  it('rescans a sample when a circular dependency forced a formula fallback', () => {
    const { model, result } = sheet(['', '2'], 'RANK(2,A1:A2)');
    const source = model.rows[0].cells[0];
    source.formula = 'B1+1';
    source.needsCalculation = true;
    const second = { ...result, ref: 'B2', row: 2 };
    model.rows[1].cells.push(second);
    const scan = vi.spyOn(WorksheetCellIndex.prototype, 'forEachInRange');
    try {
      expect(withFormulaTime(model, () => [result, second].map(cell => resolveCellValue(model, cell))))
        .toEqual(['=RANK(2,A1:A2)', '=RANK(2,A1:A2)']);
      expect(source.value).toBe('=B1+1');
      expect(scan.mock.calls.filter(([first, last, left, right]) => first === 1 && last === 2 && left === 1 && right === 1)).toHaveLength(2);
    } finally { scan.mockRestore(); }
  });
});

describe('AGGREGATE', () => {
  it.each([
    [1, '', '2.5'], [2, '', '4'], [3, '', '4'], [4, '', '4'], [5, '', '1'],
    [6, '', '24'], [7, '', String(Math.sqrt(5 / 3))], [8, '', String(Math.sqrt(5 / 4))],
    [9, '', '10'], [10, '', String(5 / 3)], [11, '', '1.25'], [12, '', '2.5'], [13, '', '#N/A'],
    [14, ',2.9', '3'], [15, ',2', '2'], [16, ',0.25', '1.75'], [17, ',1', '1.75'],
    [18, ',0.25', '1.25'], [19, ',1', '1.25']
  ])('calculates operation %s', (mode, suffix, expected) => {
    const { model, result } = sheet(['1', '2', '3', '4'], `AGGREGATE(${mode},4,A:A${suffix})`);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([
    [0, '#N/A'], [1, '#N/A'], [2, '60'], [3, '30'], [4, '#N/A'], [5, '#N/A'], [6, '170'], [7, '140']
  ])('uses option %s to select which source cells to count', (option, expected) => {
    const { model, result } = sheet(['10', '30', '#N/A', '50', '60', '20'], `AGGREGATE(9,${option},A:A)`);
    model.hiddenRows = [{ first: 2, last: 2 }];
    model.rows[2].cells[0].valueType = 'error';
    model.rows[3].cells[0].formula = '_xlfn.AGGREGATE(9,4,A1)';
    model.rows[4].cells[0].formula = 'SUBTOTAL(9,A1)';
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([
    ['AGGREGATE(9,,A:A)', '7'], ['AGGREGATE(9,8,A:A)', '#VALUE!'], ['AGGREGATE(20,0,A:A)', '#VALUE!'],
    ['AGGREGATE(15,6,A:A)', '#VALUE!'], ['AGGREGATE(14,4,A:A,0)', '#NUM!'],
    ['AGGREGATE(18,4,{1;2},0.1)', '#NUM!'], ['AGGREGATE(16,4,{1;2},1.1)', '#NUM!'],
    ['AGGREGATE(19,4,{1,2,3},2)', '2'], ['AGGREGATE(13,4,{3,1;3,1})', '3'],
    ['AGGREGATE(13,4,{77;28;28;77})', '77'], ['AGGREGATE(13,6,{9;#DIV/0!;3;3;9})', '9'],
    ['AGGREGATE(13,4,A:A*0+9,C:C*0+3)', '9'], ['AGGREGATE(13,4,{9;3;3;9;3})', '3'],
    ['AGGREGATE(14,7,A:A/(A:A>0),1)', '5'], ['AGGREGATE(14,5,A:A,1)', '2'],
    ['AGGREGATE(9,7,A:A+0)', '7'], ['AGGREGATE(12,4,A:A+0,C:C+3)', '3'],
    ['AGGREGATE(13,4,A:A+0)', '0'], ['AGGREGATE(1,6,{2;#DIV/0!;6})', '4'],
    ['AGGREGATE(3,6,{"apples";FALSE;#DIV/0!})', '2'], ['AGGREGATE(9,4,1,2)', '3'],
    ['AGGREGATE(17,6,{-1E308;1E308},2)', '0']
  ])('handles %s', (formula, expected) => {
    const { model, result } = sheet(['2', '5'], formula);
    model.hiddenRows = [{ first: 2, last: 2 }];
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([[0, '77'], [1, '28']])('breaks a mode tie in visible source order for option %s', (option, expected) => {
    const { model, result } = sheet(['77', '28', '28', '77', '77'], `AGGREGATE(13,${option},A:A)`);
    model.hiddenRows = [{ first: 1, last: 1 }];
    model.rows[4].cells[0].formula = 'SUBTOTAL(1,A1)';
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it('reads cross-sheet names lazily and counts formula gaps at the full grid size', async () => {
    const { sheets: [summary, ledger] } = await loadXlsxWorkbook(await createAggregateWorkbook());
    const firstRow = summary.rows[0].cells;
    expect(firstRow.slice(0, 2).map(cell => resolveCellValue(summary, cell))).toEqual(['17', '8.5']);
    expect(ledger.rows[3].cells[0].needsCalculation).toBe(true);
    expect(ledger.rows[4].cells[0].needsCalculation).toBe(true);
    expect(firstRow.slice(2).map(cell => resolveCellValue(summary, cell))).toEqual(['10', '40', '#DIV/0!', '997']);
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      expect(resolveCellValue(summary, summary.rows[1].cells[0])).toBe(String(16_380 * 1_048_576));
      expect(get).toHaveBeenCalledExactlyOnceWith(1048576, 16384);
    } finally { get.mockRestore(); }
    expect(summary.rows.at(-1)!.cells.map(cell => [resolveCellValue(summary, cell), cell.valueType]))
      .toEqual([['TRUE', 'boolean'], ['20', undefined]]);
  });
});

describe('SUMPRODUCT', () => {
  it.each([
    ['SUMPRODUCT(A1:A2,{2;3})', '8'],
    ['SUMPRODUCT(A1:A2,A2:A3)', '2'],
    ['SUMPRODUCT(A1:A2*{2;3})', '8'],
    ['SUMPRODUCT({1;2}*{3;4}+1)', '13'],
    ['SUMPRODUCT({2,-3;4,5}^{2,2;2,2})', '54'],
    ['SUMPRODUCT({1,"2";TRUE,-3})', '-2'],
    ['SUMPRODUCT(A1:A2+((A1)))', '5'],
    ['SUMPRODUCT(--(A:A=0))', '1048574'],
    ['SUMPRODUCT(--(C:C<>0))', '0'],
    ['SUMPRODUCT(SUMPRODUCT(A1:A2,{2;3})+1)', '9'],
    ['SUMPRODUCT({1;2},2)', '#VALUE!'],
    ['SUMPRODUCT({1,2},{1;2})', '#VALUE!'],
    ['SUMPRODUCT({#NUM!,#REF!},{1,2},{3,4,5})', '#NUM!'],
    ['SUMPRODUCT({#REF!,1},{2,3,4},{#VALUE!,#N/A})', '#REF!'],
    ['SUMPRODUCT({1;#N/A},{2;3;4})', '#N/A'],
    ['SUMPRODUCT(SEQUENCE(1048576),{2;3})', '#VALUE!'],
    ['SUMPRODUCT({1;2}/{1;0})', '#DIV/0!'],
    ['SUMPRODUCT(0,{#N/A})', '#N/A'],
    ['SUMPRODUCT(1E308,2)', '#NUM!']
  ])('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1', '2'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it('uses stored cells in cross-sheet ranges and computes gaps without cell lookups', async () => {
    const [totals, orders] = (await loadXlsxWorkbook(await createSumProductWorkbook())).sheets;
    const price = orders.rows.at(-1)!.cells[1];
    expect(price.needsCalculation).toBe(true);
    const readError = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      expect(resolveCellValue(totals, totals.rows[0].cells.at(-1)!)).toBe('#REF!');
      expect(readError.mock.calls.length).toBeLessThan(10);
    } finally { readError.mockRestore(); }
    expect(totals.rows[0].cells.map(cell => resolveCellValue(totals, cell))).toEqual([
      '60', '10', '13', '#VALUE!', '#N/A', '777', '#REF!', '#REF!'
    ]);
    expect(price.value).toBe('2');
    const get = WorksheetCellIndex.prototype.get;
    let reads = 0;
    const getCell = vi.spyOn(WorksheetCellIndex.prototype, 'get').mockImplementation(function (
      this: WorksheetCellIndex, row, column
    ) {
      if (++reads > 1) throw new Error('Expected one stored cell in the formula range.');
      return get.call(this, row, column);
    });
    try {
      expect(resolveCellValue(totals, totals.rows.at(-1)!.cells[0])).toBe(String(16_380 * 1_048_576 - 1));
      expect(getCell).toHaveBeenCalledExactlyOnceWith(1048576, 16384);
    } finally { getCell.mockRestore(); }
  });
});

describe('structured table references', () => {
  it.each([false, true])('retains table metadata through the %s streamed path and cache clone', async streamed => {
    const bytes = await createStructuredReferenceWorkbook({ streamed });
    const entries = new Map(await openZipArchive(bytes));
    const ledgerEntry = entries.get('xl/worksheets/ledger.xml')!;
    const ledgerBytes = vi.fn(ledgerEntry.bytes.bind(ledgerEntry));
    // Force the buffered path for the compact workbook.
    entries.set(ledgerEntry.name, { ...ledgerEntry, bytes: ledgerBytes, chunks: streamed ? ledgerEntry.chunks : undefined });
    const loaded = await loadXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries: entries });
    expect(ledgerBytes).toHaveBeenCalledTimes(streamed ? 0 : 1);
    expect(loaded.warnings).toEqual([]);
    const clone = clonePreviewWorkbook(loaded);
    const [summary, ledger] = clone.sheets;
    expect(ledger.tables?.[0]).toMatchObject({
      name: 'Sales', firstRow: 2, lastRow: 1048576, headerRows: 1, totalRows: 1,
      columns: ['Label', 'Qty', 'Price', 'Gross', '#Paid [net]', 'Line\nBreak']
    });
    expect(ledger.tables?.[0].columns).not.toBe(loaded.sheets[1].tables?.[0].columns);
    expect(ledger.rows).toHaveLength(streamed ? 10506 : 6);
    expect(summary.rows[0].cells.map(cell => resolveCellValue(summary, cell))).toEqual([
      '44', '32', '5', 'Qty', '32', '29', '3', '2', '32'
    ]);
    expect(summary.rows[1].cells.map(cell => resolveCellValue(summary, cell))).toEqual([
      'North|Quiet|West|Last', '10', 'out', '76', 'Label', '=[@Qty]*[@Price]', 'bad', '0', '999'
    ]);
    expect(resolveCellValue(summary, summary.rows.at(-1)!.cells[0])).toBe('76');
    expect(loaded.sheets[1].rows.at(-2)!.cells.some(cell => cell.needsCalculation)).toBe(true);
    expect(evaluateWorksheetFormula(summary, 'SUMPRODUCT((Sales[Qty]+Sales[Price])*(Sales[Label]="north"))',
      { row: 1, column: 1 })).toBe(7);
  });

  it('keeps other worksheets available when a table relationship is invalid', async () => {
    const workbook = await loadXlsxWorkbook(await createStructuredReferenceWorkbook({ invalid: true }));
    expect(workbook.warnings).toEqual(['Ignored invalid table part filter in sheet Filtered.']);
    expect(workbook.sheets[2].tables).toBeUndefined();
    const summary = workbook.sheets[0];
    expect(resolveCellValue(summary, summary.rows[0].cells[0])).toBe('44');
    expect(resolveCellValue(summary, summary.rows[0].cells[2])).toBe('#REF!');
  });

  it('uses saved worksheet filter visibility for SUBTOTAL across a named table', async () => {
    const { sheets: [summary, , filtered] } = await loadXlsxWorkbook(await createStructuredReferenceWorkbook({ worksheetFilter: true }));
    expect(filtered.autoFilterRows).toEqual({ first: 2, last: 4 });
    expect(filtered.tables?.[0].autoFilterRows).toBeUndefined();
    expect(resolveCellValue(summary, summary.rows[0].cells[2])).toBe('5');
  });

  it('skips hidden row bands covered by overlapping worksheet and table filters', () => {
    const { model, result } = sheet(Array.from({ length: 12 }, (_, i) => String(i + 1)), 'SUBTOTAL(9,A1:A12)');
    model.hiddenRows = [{ first: 2, last: 6 }, { first: 8, last: 10 }, { first: 12, last: 12 }];
    model.autoFilterRows = { first: 4, last: 5 };
    model.tables = [[6, 8], [3, 4], [9, 9]].map(([first, last], i) => ({
      name: 'Filter' + i, firstRow: first - 1, lastRow: last, firstColumn: i + 3, lastColumn: i + 3,
      headerRows: 1, totalRows: 0, columns: ['Amount'], autoFilterRows: { first, last },
    }));
    const scan = vi.spyOn(WorksheetCellIndex.prototype, 'forEachInRange');
    try {
      expect(resolveCellValue(model, result)).toBe('43');
      expect(scan.mock.calls.map(([first, last]) => [first, last])).toEqual([[1, 2], [7, 7], [10, 12]]);
      expect(evaluateWorksheetFormula(model, 'SUBTOTAL(109,A1:A12)', result)).toBe(19);
      expect(evaluateWorksheetFormula(model, 'AGGREGATE(9,5,A1:A12)', result)).toBe(19);
    } finally { scan.mockRestore(); }
  });

  it('reads visible endpoints of a dense array below the formula range scan limit', () => {
    const { model, result } = sheet([''], 'SUBTOTAL(109,A:A)');
    model.rowCount = 1_048_576;
    model.hiddenRows = [{ first: 2, last: model.rowCount - 1 }];
    model.arrayFormulas = [{ firstRow: 1, lastRow: model.rowCount, firstColumn: 1, lastColumn: 1, dynamic: true }];
    Object.assign(model.rows[0].cells[0], { formula: 'SEQUENCE(1048576)', needsCalculation: true });

    expect(resolveCellValue(model, result)).toBe('1048577');
    expect(evaluateWorksheetFormula(model, 'AGGREGATE(9,5,A:A)', result)).toBe(1048577);
  });

  it.each([
    ['SUBTOTAL(1,A:A)', '2'], ['SUBTOTAL(2,A:A)', '3'], ['SUBTOTAL(3,A:A)', '3'],
    ['SUBTOTAL(4,A:A)', '3'], ['SUBTOTAL(5,A:A)', '1'], ['SUBTOTAL(6,A:A)', '6'],
    ['SUBTOTAL(7,A:A)', '1'], ['SUBTOTAL(8,A:A)', String(Math.sqrt(2 / 3))],
    ['SUBTOTAL(9,A:A)', '6'], ['SUBTOTAL(10,A:A)', '1'], ['SUBTOTAL(11,A:A)', String(2 / 3)],
    ['SUBTOTAL(109,A:A)', '4'], ['SUBTOTAL(110,A:A)', '2'], ['SUBTOTAL(100,A:A)', '#VALUE!'],
    ['SUBTOTAL(109,C:C)', '0'], ['SUBTOTAL(110,C:C)', '#DIV/0!'],
    ['INDIRECT("A2")', '2'], ['INDIRECT("A1,A2")', '#REF!'], ['INDIRECT("Missing!A1")', '#REF!']
  ])('calculates %s and leaves excluded dependencies lazy', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '3', '55'], formula);
    model.hiddenRows = [{ first: 2, last: 2 }];
    const nested = model.rows[3].cells[0];
    nested.formula = 'SUBTOTAL(9,A1:A3)+49';
    nested.needsCalculation = true;
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(nested.needsCalculation).toBe(true);
  });
});

describe('workbook text formulas', () => {
  it.each([false, true])('recalculates PHONETIC from saved shared and inline readings (buffered: %s)', async buffered => {
    const source = await createPhoneticWorkbook();
    const zipEntries = await openZipArchive(source);
    if (buffered) for (const part of zipEntries.values()) part.chunks = undefined;
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    for (const [results, input] of [workbook.sheets, clonePreviewWorkbook(workbook).sheets]) {
      const cells = new WorksheetCellIndex(results);
      const read = (row: number, column: number) => resolveCellValue(results, cells.get(row, column)!);
      expect(results.rows[0].cells.map(cell => read(1, cell.column))).toEqual([
        'トウキョウト', 'トウキョウト', '#N/A', 'とうきょう 2026', 'Saved reading', 'Plain label', '#REF!', 'ハケンノマドグチ'
      ]);
      expect(results.rows[1].cells.map(cell => read(2, cell.column))).toEqual(['オオサカフ', 'オオサカフ', '仮名', 'ﾄｳｷｮｳ 2026', 'トウきょう 2026']);
      expect(read(1048576, 16384)).toBe('😀フクオカ');
      expect(input.rows[0].cells[0].value).toBe('東京都');
      expect(input.rows[0].cells[0].showPhonetic).toBeUndefined();
      expect(input.rows[0].cells[1].showPhonetic).toBe(true);
      expect(input.rows[0].cells[1].richText).toBe(input.rows[0].cells[0].richText);
      expect(input.rows[1].cells[0].richText?.runs.map(run => run.text)).toEqual(['大', '阪府']);
      expect(input.rows[1].cells[1]).toMatchObject({ showPhonetic: true, richText: { phoneticGuide: { runs: [
        { start: 0, end: 2, text: 'オオサカ' }, { start: 2, end: 3, text: 'フ' }
      ] } } });
      expect(input.rows[2].cells[1].richText?.phoneticGuide?.style).toMatchObject({ fontSize: 8, alignment: 'center' });
      expect(input.rows[2].cells[1].richText?.phoneticGuide?.style?.font).toBe(input.phoneticStyle?.font);
      expect(input.phoneticStyle).toMatchObject({ fontSize: 8, alignment: 'distributed', color: '#125687' });
      expect(input.phoneticColumns).toEqual([3, 5, 16384].map(column => ({ firstColumn: column, lastColumn: column })));
      expect(input.rows[3].cells.at(-1)?.showPhonetic).toBe(false);
      expect(input.rows[4].showPhonetic).toBe(true);
      expect(input.rows[4].cells.at(-1)?.showPhonetic).toBe(false);
      expect(input.rows[5].showPhonetic).toBe(false);
      expect(input.rows[5].cells.at(-1)?.showPhonetic).toBe(true);
      expect(cells.get(1, 1)?.valueType).toBe('text');
      expect(cells.get(1, 3)?.valueType).toBe('error');
    }
  });

  it('extracts typed XPath matches in FILTERXML results, shared formulas and declared arrays', async () => {
    const [results] = (await loadXlsxWorkbook(await createFilterXmlWorkbook())).sheets;
    const index = new WorksheetCellIndex(results);
    const read = (row: number, column: number) => resolveCellValue(results, index.get(row, column)!);
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(column => read(1, column))).toEqual([
      '12', 'North & West', '22', '#VALUE!', 'Saved XML value', '#REF!', '#VALUE!', 'North & West'
    ]);
    expect(index.get(1, 1)?.valueType).toBeUndefined();
    expect(displaySpillCell(results, 2, 1)?.valueType).toBeUndefined();
    expect(displaySpillCell(results, 2, 1)?.value).toBe('4');
    expect(displaySpillCell(results, 3, 1)).toMatchObject({ value: '6' });
    expect(displaySpillCell(results, 4, 1)).toMatchObject({ value: '#N/A', valueType: 'error' });
    expect(results.arrayFormulas?.find(range => range.firstColumn === 8)?.dynamic).toBe(true);
    expect(displaySpillCell(results, 2, 8)?.value).toBe('東京');
    expect(displaySpillCell(results, 3, 8)?.value).toBe('South');
    expect(read(2, 2)).toBe('Prepared');
    expect(read(1048576, 16383)).toBe('Far & Final');
    expect(read(1048576, 16384)).toBe('55');
  });

  it.each([
    ['FILTERXML("<r><n>café</n></r>","string(/r/n)")', 'café', 'text'],
    ['FILTERXML("<r><n>2</n><n>3</n></r>","sum(/r/n)")', '5', undefined],
    ['FILTERXML("<parsererror>ordinary</parsererror>","/parsererror")', 'ordinary', 'text'],
    ['FILTERXML("<r><![CDATA[<!DOCTYPE is text]]></r>","/r")', '<!DOCTYPE is text', 'text'],
    ['FILTERXML("<r><n>partial</r>","//n")', '#VALUE!', 'error'],
    ['FILTERXML("<r><n>missing entity &bogus;</n></r>","//n")', '#VALUE!', 'error'],
    ['FILTERXML("<r><n>text</n></r>","//n[")', '#VALUE!', 'error'],
    ['FILTERXML("<!DOCTYPE r [<!ENTITY v ""value"">]><r>&v;</r>","/r")', '#VALUE!', 'error'],
    ['FILTERXML("<r/>",#N/A)', '#N/A', 'error']
  ] as const)('calculates %s', (formula, expected, type) => {
    const { model, result } = sheet(['0'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });

  it.each([
    ['de-DE', 'TEXT(1234.567,"#.##0,00 €")', '1.234,57 €'],
    ['de-DE', 'TEXT(1234.567,"#.##0")', '1.235'],
    ['de-DE', 'TEXT(1234.567,"#,##0.00")', '1.234,57'],
    ['de-DE', 'TEXT(1234.567,"#,##0")', '1.235'],
    ['de-DE', 'TEXT(5,"0,000.00")', '0.005,00'],
    ['de-DE', 'TEXT(1234.5,"0,000")', '1234,500'],
    ['de-DE', 'TEXT(1234.5,"0.000")', '1234,500'],
    ['de-DE', 'TEXT(1234567,"0..")', '1'],
    ['de-DE', 'TEXT(DATE(2024,2,29),"TT.MM.JJ")', '29.02.24'],
    ['de-DE', 'TEXT(DATE(2024,2,29),"TTTT, TT. MMMM JJJJ")', 'Donnerstag, 29. Februar 2024'],
    ['de-DE', 'TEXT(DATE(2024,2,29),"[$-409]TTTT")', 'Thursday'],
    ['de-DE', 'TEXT(0.285,"0,0\u00a0%")', '28,5\u00a0%'],
    ['de-DE', 'TEXT(3735.8/86400,"[ss],00")', '3735,80'],
    ['de-DE', 'TEXT(3735.8/86400,"[ss].00")', '3735.80'],
    ['de-DE', 'TEXT(12200000,"0,00E+00")', '1,22E+07'],
    ['de-DE', 'TEXT(1234.5,"Standard")', '1234,5'],
    ['de-DE', 'TEXT(-1.5,"[Rot][<=-1,5]0,00;0,0")', '1,50'],
    ['de-DE', 'TEXT(1.25,"[$€-407]0,00")', '€1,25'],
    ['de-DE', 'TEXT(1.25,"""TT.MM.JJ, ""0,00\\.")', 'TT.MM.JJ, 1,25.'],
    ['de-DE', 'TEXT(1.25,"0,00*._,")', '1,25 '],
    ['fr-FR', 'TEXT(1234.567,"#\u00a0##0,00\u00a0€")', '1\u202f234,57\u00a0€'],
    ['fr-FR', 'TEXT(1234.5,"# ##0,00")', '1\u202f234,50'],
    ['fr-FR', 'TEXT(1234.5,"0,00")', '1234,50'],
    ['fr-FR', 'TEXT(1234.5,"#,##0.00")', '1\u202f234,50'],
    ['fr-FR', 'TEXT(4.34,"# ???/???")', '4  17/50 '],
    ['fr-FR', 'TEXT(DATE(2024,2,29),"JJ/MM/AAAA")', '29/02/2024'],
    ['fr-FR', 'TEXT(DATE(2024,2,29),"JJJJ")', 'jeudi'],
    ['fr-FR', 'TEXT((3600+1.25)/86400,"hh:mm:ss,00")', '01:00:01,25'],
    ['fr-FR', 'TEXT((3600+1.25)/86400,"hh:mm:ss,00"" s,000""")', '01:00:01,25 s,000'],
    ['fr-FR', 'TEXT(DATE(2024,2,29),"[$-407]dddd")', 'Donnerstag'],
    ['fr-FR', 'TEXT(0.285,"0,0 %")', '28,5 %'],
    ['fr-FR', 'TEXT(12200000,"0,00E+00")', '1,22E+07'],
    ['fr-FR', 'TEXT(-0.25,"0,00;[Rouge](0,00)")', '(0,25)'],
    ['es-ES', 'TEXT(DATE(2024,2,29),"DDDD, DD/MM/AA")', 'jueves, 29/02/24'],
    ['es-ES', 'TEXT(-1234.567,"#.##0,00 €;[Rojo](#.##0,00 €)")', '(1.234,57 €)'],
    ['es-MX', 'TEXT(DATE(2024,2,29),"DD/MM/AAAA")&" "&TEXT(1234.56,"#,##0.00")', '29/02/2024 1,234.56'],
    ['it-IT', 'TEXT(DATE(2024,2,29),"GGGG, GG/MM/AAAA")', 'giovedì, 29/02/2024'],
    ['it-IT', 'TEXT(DATE(2024,2,29),"[$-409]GGGG")', 'Thursday'],
    ['it-IT', 'TEXT(DATE(2024,2,29),"[$-ja-JP,3]ggge年")', '令和6年'],
    ['it-IT', 'TEXT(TIME(17,5,0),"H.MM")', '17.05'],
    ['it-IT', 'TEXT(1234.5,"Generale")', '1234,5'],
    ['it-IT', 'TEXT(-1234.567,"€ #.##0,00_);[Rosso]($ #.##0,00)")', '($ 1.234,57)'],
    ['pt-BR', 'TEXT(DATE(2024,2,29),"DDDD, DD/MM/AAAA")', 'quinta-feira, 29/02/2024'],
    ['pt-BR', 'TEXT(-1234.567,"R$ #.##0,00;[Vermelho](R$ #.##0,00)")', '(R$ 1.234,57)'],
    ['pt-BR', 'TEXT(1234.5,"Geral")', '1234,5'],
    ['pt-BR', 'TEXT(1.25,"""R$ A.AA, ""0,00\\.")', 'R$ A.AA, 1,25.'],
    ['pt-PT', 'TEXT(1234.567,"# ##0,00\\ [$€-x-euro1]")', '1\u00a0234,57 €'],
    ['nl-NL', 'TEXT(1234.567,"€ #.##0,00")', '€ 1.234,57'],
    ['nl-NL', 'TEXT(DATE(2024,2,29),"dddd dd-mm-jj")', 'donderdag 29-02-24'],
    ['nl-NL', 'TEXT(TIME(13,29,0),"U:MM AM/PM")', '1:29 PM'],
    ['nl-BE', 'TEXT(1.25,"[UU]:MM")', '30:00'],
    ['nl-BE', 'TEXT(1234.5,"Standaard")', '1234,5'],
    ['sv-SE', 'TEXT(1234.567,"$#\u00a0##0,00")', '$1\u00a0234,57'],
    ['sv-SE', 'TEXT(DATE(2024,2,29),"ÅÅÅÅ-MM-DD")', '2024-02-29'],
    ['sv-SE', 'TEXT(TIME(13,29,0),"T:MM FM/EM")', '1:29 EM'],
    ['sv-SE', 'TEXT(TIME(1,29,0),"tt:mm fm/em")', '01:29 FM'],
    ['sv-FI', 'TEXT(1.25,"[t]:mm")', '30:00'],
    ['sv-FI', 'TEXT(TIME(13,29,0),"TT:MM ""FM/EM""")', '13:29 FM/EM'],
    ['sv-SE', 'TEXT(DATE(2024,2,29),"[$-409]DDDD ÅÅÅÅ-MM-DD")', 'Thursday 2024-02-29'],
    ['sv-SE', 'TEXT(1234.5,"Allmänt")', '1234,5'],
    ['cs-CZ', 'TEXT(DATE(2024,2,29),"DD. MM. RRRR")', '29. 02. 2024'],
    ['cs-CZ', 'TEXT(1234.567,"# ##0,00 Kč")', '1\u00a0234,57 Kč'],
    ['cs-CZ', 'TEXT(1234.5,"Obecný")', '1234,5'],
    ['da-DK', 'TEXT(DATE(2024,2,29),"DD-MM-ÅÅ")', '29-02-24'],
    ['da-DK', 'TEXT(1.25,"[t]:mm")', '30:00'],
    ['da-DK', 'TEXT(1234.567,"#.##0,00 kr.")', '1.234,57 kr.'],
    ['da-DK', 'TEXT(1234.5,"Standard")', '1234,5'],
    ['fi-FI', 'TEXT(DATE(2024,2,29),"PPPP, P.K.VVVV")', 'torstai, 29.2.2024'],
    ['fi-FI', 'TEXT(TIME(13,29,0),"T:MM")', '13:29'],
    ['fi-FI', 'TEXT(1234.5,"Yleinen")', '1234,5'],
    ['hu-HU', 'TEXT(DATE(2024,2,29)+TIME(13,29,0),"ÉÉÉÉ.HH.NN. HH:MM")', '2024.02.29. 13:29'],
    ['hu-HU', 'TEXT(DATE(2024,2,29),"NNNN, ÉÉÉÉ.HH.NN.")', 'csütörtök, 2024.02.29.'],
    ['hu-HU', 'TEXT(TIME(13,29,0),"Ó:PP de./du.")', '1:29 du.'],
    ['hu-HU', 'TEXT(TIME(13,29,5),"hh:mm:ss")', '13:29:05'],
    ['hu-HU', 'TEXT(TIME(13,29,5),"hh")', '13'],
    ['hu-HU', 'TEXT(DATE(2024,2,29),"[$-hu-HU]HH")', '02'],
    ['hu-HU', 'TEXT(1234.567,"#\u00a0##0,00\u00a0Ft")', '1\u00a0234,57\u00a0Ft'],
    ['hu-HU', 'TEXT(1234.5,"Általános")', '1234,5'],
    ['pl-PL', 'TEXT(DATE(2024,2,29),"RR-MM-DD")', '24-02-29'],
    ['pl-PL', 'TEXT(TIME(13,29,0),"G:MM AM/PM")', '1:29 PM'],
    ['pl-PL', 'TEXT(1234.567,"# ##0,00 zł")', '1\u00a0234,57 zł'],
    ['pl-PL', 'TEXT(1234.5,"Ogólne")', '1234,5'],
    ['tr-TR', 'TEXT(DATE(2024,2,29),"GGGG, GG/AA/YY")', 'Perşembe, 29/02/24'],
    ['tr-TR', 'TEXT(DATE(2024,2,29),"[$-ja-JP,3]ggge年")', '令和6年'],
    ['tr-TR', 'TEXT(TIME(13,29,5),"SS:DD:SS")', '13:29:05'],
    ['tr-TR', 'TEXT(TIME(13,29,5),"DD:SS")', '29:05'],
    ['tr-TR', 'TEXT(TIME(13,29,5),"hh:mm:ss")', '13:29:05'],
    ['tr-TR', 'TEXT(TIME(13,29,5),"ss")', '05'],
    ['tr-TR', 'TEXT(1.25,"[s]:dd")', '30:00'],
    ['tr-TR', 'TEXT(1.25,"[s]")', '30'],
    ['tr-TR', 'TEXT(1.25,"[$-409][s]")', '108000'],
    ['tr-TR', 'TEXT(3735.8/86400,"[ss],00")', '3735,80'],
    ['tr-TR', 'TEXT(0.285,"%0,0")', '%28,5'],
    ['tr-TR', 'TEXT(-0.285,"%0,0;(%0,0?)")', '(%28,5 )'],
    ['tr-TR', 'TEXT(1.25,"""GG/AA, ""0,00 ₺")', 'GG/AA, 1,25 ₺'],
    ['tr-TR', 'TEXT(1234.5,"Genel")', '1234,5'],
    ['en-US', 'TEXT(0.0123,"0%"";""%")', '123%;%'],
    ['en-US', 'TEXT(1234.567,"#,##0.00 €")', '1,234.57 €']
  ])('recalculates %s TEXT format arguments in %s', (language, formula, expected) => {
    vi.stubGlobal('navigator', { language });
    try {
      const { model, result } = sheet(['1'], formula);
      expect(resolveCellValue(model, result)).toBe(expected);
    } finally { vi.unstubAllGlobals(); }
  });

  it('keeps width-dependent number padding out of TEXT results', () => {
    const { model, result } = sheet(['1'], 'TEXT(12.3,"$*·0.00_)")');
    expect(resolveCellValue(model, result)).toBe('$12.30 ');
  });

  it('returns ordinary spaces for insignificant digits in TEXT', () => {
    const { model, result } = sheet(['1'], 'TEXT(8.9,"0.0?")&"!"&TEXT(5.25,"# ???/???")');
    expect(resolveCellValue(model, result)).toBe('8.9 !5   1/4  ');
  });

  it.each([
    ['SEARCH("soft*2010","Microsoft Excel 2010")', '6'],
    ['SEARCH("text","This is some text",14)', '14'],
    ['SEARCH("a*b","--aab--ab")', '3'], ['SEARCH("*b","ab ab",3)', '3'],
    ['SEARCH("a~?*","--A? done")', '3'], ['SEARCH("?~??","--a?bx")', '3'],
    ['SEARCH("~a~b~","--AB")', '3'], ['SEARCH("~~","--~")', '3'],
    ['SEARCH("x","İx")', '2'], ['SEARCH("x","😀x")', '3'],
    ['SEARCH("??x","😀x")', '1'], ['SEARCH("?x","😀x")', '2'],
    ['SEARCH("","",1)', '#VALUE!'], ['SEARCH("","abc",4)', '#VALUE!'],
    ['SEARCH("x","xyz",0)', '#VALUE!'], ['SEARCH("x","xyz",)', '1'],
    ['SEARCH("*",#N/A)', '#N/A'], ['SEARCH("y","x")', '#VALUE!'],
    ['FIND("x","xXx",2)', '3'], ['FIND("x","X")', '#VALUE!'],
    ['FIND("*","x*y")', '2'], ['FIND("","")', '1'], ['FIND("","a",2)', '2'],
    ['LEFT("SKU",2.9)', 'SK'], ['RIGHT("SKU")', 'U'], ['LEFT("SKU",-0.1)', '#VALUE!'],
    ['RIGHT("SKU",0)', ''], ['RIGHT("SKU",123)', 'SKU'], ['LEFT(123,2)', '12'],
    ['RIGHT("SKU",#REF!)', '#REF!'],
    ['TEXTJOIN("|",FALSE,LEFT({"abc";"xyz"},{1;2}))', 'a|xy'],
    ['TEXTJOIN("|",FALSE,RIGHT({"abc";"xyz"},))', 'c|z'],
    ['TEXTJOIN("|",FALSE,IFERROR(FIND("x",{"Xx";"ab";"x"}),7))', '2|7|1'],
    ['TEXTJOIN("|",FALSE,SEARCH("?b",{"ab","xb"}))', '1|1'],
    ['TEXTJOIN("|",FALSE,IFNA(LEFT({"abc";"xyz"},#N/A),"missing"))', 'missing|missing']
  ])('calculates text searches and slices in %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([
    ['UPPER(A1:A2)', 'SKU', 'text'], ['LOWER(TRUE)', 'true', 'text'],
    ['MID("abc",2.9,1.9)', 'b', 'text'], ['MID("abc",20,2)', '', 'text'],
    ['MID("abc",0,2)', '#VALUE!', 'error'], ['MID("abc",2,-1)', '#VALUE!', 'error'],
    ['REPLACE("abc",4,3,"!")', 'abc!', 'text'], ['REPLACE("abc",2,9,"!")', 'a!', 'text'],
    ['REPLACE("abc",2,1,NA())', '#N/A', 'error'], ['REPLACE("abc",2,-1,"x")', '#VALUE!', 'error'],
    ['REPT("ab",2.9)', 'abab', 'text'], ['REPT("",1E100)', '', 'text'],
    ['REPT("ab",-1)', '#VALUE!', 'error'], ['LEN(REPT("a",32767))', '32767', undefined],
    ['REPT("ab",16384)', '#VALUE!', 'error'],
    ['TEXTJOIN("|",FALSE,IFNA(UPPER({"a";#N/A;"c"}),"missing"))', 'A|missing|C', 'text'],
    ['TEXTJOIN("|",FALSE,REPLACE({"ab","cd"},2,{0;1},"!"))', 'a!b|c!d|a!|c!', 'text']
  ] as const)('recalculates text edits in %s', (formula, expected, type) => {
    const { model, result } = sheet(['sku', 'item'], formula);
    model.rows.forEach(row => { row.cells[0].valueType = 'text'; });
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(type);
  });

  it.each([
    ['ISERROR(1/0)', true], ['ISERROR(A4)', true], ['ISNUMBER(A4)', false], ['ISNUMBER(1E308*1E308)', false],
    ['ISERR(NA())', false], ['ISERR(#DIV/0!)', true], ['ISNA(NA())', true], ['ISNA(#VALUE!)', false],
    ['ISBLANK(A2)', false], ['ISBLANK(C1)', true], ['ISTEXT(A2)', true], ['ISNONTEXT(C1)', true],
    ['ISNONTEXT(NA())', true], ['ISLOGICAL(A3)', true], ['ISNUMBER(A3)', false], ['ISNUMBER(A1)', true],
    ['ISTEXT("12")', true], ['ISNUMBER("12")', false], ['ISNUMBER(SEARCH("y","x"))', false]
  ])('preserves argument types and errors in %s', (formula, expected) => {
    const { model, result } = sheet(['1', '', 'TRUE', '#DIV/0!'], formula);
    Object.assign(model.rows[1].cells[0], { formula: 'IF(TRUE,"","x")', needsCalculation: true });
    model.rows[2].cells[0].valueType = 'boolean';
    model.rows[3].cells[0].valueType = 'error';
    expect(resolveCellValue(model, result)).toBe(expected ? 'TRUE' : 'FALSE');
    expect(result.valueType).toBe('boolean');
  });

  it('leaves unsupported expressions unresolved inside type tests', () => {
    const { model, result } = sheet(['1'], 'ISERROR(UNSUPPORTED())');
    expect(resolveCellValue(model, result)).toBe('=ISERROR(UNSUPPORTED())');
  });

  it.each([
    ['TEXT(66348.72,"$#,###.##")', '$66,348.72'], ['TEXT(5,"0,000.00")', '0,005.00'],
    ['TEXT(12200000,"0,000.00")', '12,200,000.00'], ['TEXT(4.34,"# ???/???")', '4  17/50 '],
    [`TEXT(123456,"###° 00' 00''")`, "12° 34' 56''"], ['TEXT(3735.8/86400,"[ss].00")', '3735.80'],
    ['TEXT(1.9999/86400,"[ss].00")', '02.00'], ['TEXT(7,"")', ''],
    ['TEXT("211x","0.0")', '211x'], ['TEXT(TRUE,"0.0")', 'TRUE'],
    ['TEXT("0003.25","0.0")', '3.3'], ['TEXT("10%","0.00%")', '10.00%'],
    ['TEXT(0.5,"0.0%")&" done"', '50.0% done'],
    ['TEXT(1200,"0.0?E+?0")', '1.2 E+ 3'], ['TEXT(99.995,"##0.00E+00")', '100.00E+00'],
    ['TEXT(1,"invalid garbage")', '#VALUE!'], ['TEXT(#REF!,"0")', '#REF!'],
    ['CHAR(10)&CHAR(128)&CHAR(138)&CHAR(255.9)', '\n€Šÿ'],
    ['CHAR(0.9)', '#VALUE!'], ['CHAR(256)', '#VALUE!'],
    ['TRIM("  A   B "&CHAR(160)&" ")', 'A B \u00a0'],
    ['TEXTJOIN("|",FALSE,{"A","","B";1,2,3},,4)', 'A||B|1|2|3||4'],
    ['TEXTJOIN("|",TRUE,{"A","","B";1,2,3},,4)', 'A|B|1|2|3|4'],
    ['TEXTJOIN({"-",""},TRUE,{"a","b","c","d","e"})', 'a-bc-de'],
    ['TEXTJOIN(A:A,FALSE,"a",C:C,"b")', 'a' + '1' + '1' + 'b'],
    ['TEXTJOIN("|",TRUE,{"A",#REF!})', '#REF!'], ['TEXTJOIN("|",TRUE,IF(FALSE,"z","x"),FALSE,"")', 'x|FALSE'],
    ['TEXTJOIN("",FALSE,C1:XFD1048576,"x")', 'x'],
    ['TEXTJOIN(",",FALSE,C1:C32768)', ','.repeat(32767)],
    ['TEXTJOIN(",",FALSE,C1:C32769)', '#VALUE!'],
    ['_xlfn.TEXTBEFORE("alpha--beta--gamma","--",2)', 'alpha--beta'],
    ['TEXTAFTER("alpha--beta--gamma","--",-2)', 'beta--gamma'],
    ['TEXTBEFORE("préİ.Fin.🙂","fin",,1)', 'préİ.'],
    ['TEXTAFTER("prefix🙂终🙂tail","🙂",-1)', 'tail'],
    ['TEXTBEFORE("aaa","aa",-1)', 'a'], ['TEXTAFTER("aaa","aa",-1)', ''],
    ['TEXTAFTER("color; green",{",",", ",";","; "})', 'green'],
    ['TEXTAFTER("color; green",{",",", ",";","; "},-1)', 'green'],
    ['TEXTBEFORE("a-B*c","*")', 'a-B'], ['TEXTBEFORE("abc","*")', '#N/A'],
    ['TEXTBEFORE("text","",-1)', 'text'], ['TEXTAFTER("text","")', 'text'],
    ['TEXTBEFORE("",":")', ''], ['TEXTAFTER("",":")', ''],
    ['TEXTBEFORE("Socrates"," ",,,1)', 'Socrates'], ['TEXTAFTER("red",": ",-1,,1)', 'red'],
    ['TEXTBEFORE("a:b",":",2,,1)', 'a:b'], ['TEXTAFTER("a:b",":",-2,,1)', 'a:b'],
    ['TEXTAFTER("one"," ",,,0,"none")', 'none'], ['TEXTAFTER("a b"," ",,,,1/0)', 'b'],
    ['TEXTAFTER("abc",":",0)', '#VALUE!'], ['TEXTBEFORE("abc",":",4)', '#VALUE!'],
    ['TEXTBEFORE("abc",":",,2)', '#VALUE!'], ['TEXTBEFORE("abc",":",,,2)', '#VALUE!'],
    ['TEXTAFTER("abc",#REF!)', '#REF!'],
    ['TEXTJOIN("|",TRUE,TEXTAFTER({"a;b";"x";"c: d"},{";",": "},,,,{"-";"none";"-"}))', 'b|none|d'],
    ['TEXTJOIN("|",TRUE,IFERROR(TEXTBEFORE({"a;b";"x"},";",,,,1/0),"bad"))', 'a|bad'],
    ['FORMULATEXT(A1)', '#N/A'], ['FORMULATEXT(1+2)', '#VALUE!'],
    ['FORMULATEXT((B1:B1048576))', '=FORMULATEXT((B1:B1048576))']
  ])('calculates %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : 'text');
  });

  it.each([false, true])('loads text results and sparse references with the %s 1904 flag', async date1904 => {
    const [labels, source] = (await loadXlsxWorkbook(await createTextFormulaWorkbook(date1904))).sheets;
    expect(labels.rows[0].cells.map(cell => resolveCellValue(labels, cell))).toEqual([
      'February 29, 2024', 'North · South · Far', 'R1C1|||R2C2', '=D3+1', '$1,234.57', date1904 ? '0' : '1462'
    ]);
    expect(labels.rows[1].cells.map(cell => resolveCellValue(labels, cell))).toEqual([
      'sku 04\n00321', 'A|B|C|TRUE|0', '#VALUE!', '=FORMULATEXT(D2)', '4  17/50 ', '=1/0', 'a/b:c/d'
    ]);
    expect(source.rows[0].cells.find(cell => cell.ref === 'G1')?.needsCalculation).toBe(true);
    expect(source.rows[2].cells.find(cell => cell.ref === 'E3')?.needsCalculation).toBe(true);
    expect(labels.rows.find(row => row.index === 6)!.cells.map(cell => resolveCellValue(labels, cell))).toEqual([
      'aurora', '#VALUE!', 'saved', '1048571', 'SKU: '
    ]);
    expect(displaySpillCell(labels, 1048576, 16383)?.value).toBe('SKU: DEEP / ARCHIVE');
    const far = labels.rows.at(-1)!.cells[0], percentage = source.rows.at(-1)!.cells[1];
    expect(percentage.needsCalculation).toBe(true);
    expect(resolveCellValue(labels, far)).toBe('North | South | Far | 12.50% | Deep');
    expect(percentage.value).toBe('0.125');
  });
});

describe('workbook date and time formulas', () => {
  it.each([
    ['DATE(0,1,0)', '0'], ['DATE(1900,2,29)', '60'], ['DATE(1900,3,0)', '60'], ['DATE(1900,2,30)', '61'],
    ['DATE(1899,1,1)', '693598'], ['DATE(2000,-5.1,1)', '36312'], ['DATE(2008,15,-120)', '39752'],
    ['DATE(2000,1,-32768.1)', '69292'], ['DATE(9999,12,31)', '2958465'], ['DATE(9999,12,32)', '#NUM!'],
    ['DAY(0)', '0'], ['DAY(60.8)', '29'], ['MONTH(61)', '3'], ['YEAR(366)', '1900'], ['YEAR(367)', '1901'],
    ['DAYS(61.2,59.8)', '2'], ['DAYS("2024-02-28","2024-02-29")', '-1'], ['DAY("2024-02-30")', '#VALUE!'],
    ['EDATE(31,1)', '59'], ['EDATE(60,0)', '59'], ['EOMONTH(60.1,0.9)', '59'], ['EOMONTH(60,1)', '91'],
    ['EDATE(-0.1,0)', '#NUM!'], ['EDATE(2958465,1)', '#NUM!'], ['EOMONTH(2958465,0)', '2958465'],
    ['EDATE(TRUE,0)', '#VALUE!'], ['EDATE(31,FALSE)', '#VALUE!'],
    ['EOMONTH(TRUE,0)', '#VALUE!'], ['EOMONTH(31,TRUE)', '#VALUE!'],
    ['EDATE(0.7,"1987-01-01T02:00:00")', '967223'], ['EOMONTH(0.7,"1987-01-01T02:00:00")', '967254'],
    ['EDATE(31,"2.9")', '91'], ['EOMONTH(91,"-2.9")', '31'],
    ['WEEKDAY(1)', '1'], ['WEEKDAY(60,)', '4'], ['WEEKDAY(61,2)', '4'], ['WEEKDAY(61,3)', '3'],
    ['WEEKDAY(61,14)', '1'], ['WEEKDAY(61,17)', '5'], ['WEEKDAY(61,21)', '#NUM!'],
    ['TIME(24,0,0)', '0'], ['TIME(12.9,0,0)', '0.5'], ['TIME(-0.1,0,0)', '#NUM!'], ['TIME(0,0,32768)', '#NUM!'],
    ['TIME(-1,90,0)', String(1 / 48)], ['TIME(1,-60,0)', '0'], ['TIME(1,-61,59)', '#NUM!'],
    ['SECOND(TIME(1,0,-0.1))', '59'], ['SECOND(TIME(24,0,-1))', '59'],
    ['HOUR("10:53:12 PM")', '22'], ['HOUR("2024-02-29T05:30:00-05:00")', '10'],
    ['MINUTE(TIME(2,19,20))', '19'], ['SECOND("14:47:20")', '20'],
    ['SECOND(DATE(9999,12,31)+0.9999)', '51'], ['SECOND(45351+TIME(0,0,1))', '1'],
    ['IFERROR(YEAR(2958466),"outside")', 'outside'], ['YEAR(A1)', '#DIV/0!'],
    ['SUM(MONTH({60,61,92}))', '9'], ['SUM(DATE({1900,1900},2,{28,29}))', '119'],
    ['SUM(IFERROR(DAY({60,2958466}),0))', '29']
  ])('calculates %s as %s', (formula, expected) => {
    const { model, result } = sheet(['#DIV/0!'], formula);
    model.rows[0].cells[0].valueType = 'error';
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected === 'outside' ? 'text' : undefined);
  });

  it.each([
    ['WEEKNUM("2012-03-09")', '10'], ['WEEKNUM("2012-03-09",2)', '11'],
    ['WEEKNUM("2016-07-24",)', '31'], ['WEEKNUM("2016-07-24",17)', '31'],
    ['TEXTJOIN("|",FALSE,WEEKNUM("2016-07-24",{11,12,13,14,15,16,17,21}))', '30|30|30|30|30|31|31|29'],
    ['WEEKNUM(DATE(2000,12,31))', '54'], ['WEEKNUM(0)', '0'], ['WEEKNUM(7.9)', '1'], ['WEEKNUM(8)', '2'],
    ['_xlfn.ISOWEEKNUM("2018-12-31")', '1'], ['WEEKNUM("2021-01-03",21)', '53'],
    ['_xlfn.ISOWEEKNUM("2021-01-04")', '1'], ['ISOWEEKNUM("2012-03-09")', '10'],
    ['ISOWEEKNUM(0)', '52'], ['ISOWEEKNUM(1)', '52'], ['ISOWEEKNUM(60.75)', '9'],
    ['ISOWEEKNUM(2958465)', '52'], ['ISOWEEKNUM(2958466)', '#NUM!'], ['WEEKNUM(-1)', '#NUM!'],
    ['WEEKNUM(2,3)', '#NUM!'], ['WEEKNUM(2,22)', '#NUM!'], ['WEEKNUM(2,Z1)', '#NUM!'],
    ['WEEKNUM(TRUE,1)', '#VALUE!'], ['WEEKNUM(2,TRUE)', '#VALUE!'], ['ISOWEEKNUM(TRUE)', '52'],
    ['WEEKNUM(A1:A2)', '#VALUE!'], ['WEEKNUM(2,A1:A2)', '#VALUE!'],
    ['WEEKNUM(2,"mode")', '#VALUE!'], ['WEEKNUM("2021-02-29",21)', '#VALUE!'],
    ['WEEKNUM(#N/A,21)', '#N/A'], ['ISOWEEKNUM(A1)', '#DIV/0!'],
    ['ISOWEEKNUM()', '#VALUE!'], ['ISOWEEKNUM(2,21)', '#VALUE!'],
    ['SUM(_xlfn.ISOWEEKNUM(DATE(2021,1,{1;3;4})))', '107']
  ])('calculates week numbers in %s', (formula, expected) => {
    const { model, result } = sheet(['#DIV/0!'], formula);
    model.rows[0].cells[0].valueType = 'error';
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : expected.includes('|') ? 'text' : undefined);
  });

  it.each([
    ['DAYS360("2011-01-30","2011-02-01")', 1],
    ['DAYS360("2011-01-01","2011-12-31")', 360],
    ['DAYS360("2011-12-31","2011-01-01")', -359],
    ['DAYS360("2007-02-28","2007-03-28",)', 28],
    ['DAYS360("2024-02-29T12:30:00","2024-03-01",TRUE)', 2],
    ['DAYS360("2024-02-29","2024-03-31",FALSE)', 30],
    ['SUM(DAYS360("2024-02-29","2024-03-01",{FALSE,TRUE}))', 3],
    ['YEARFRAC("2012-01-01","2012-07-30")', 209 / 360],
    ['YEARFRAC("2012-01-01","2012-07-30",1)', 211 / 366],
    ['YEARFRAC("2012-07-30","2012-01-01",2.9)', 211 / 360],
    ['YEARFRAC("2012-01-01","2012-07-30",3)', 211 / 365],
    ['YEARFRAC("2012-01-01","2012-07-31",4)', 209 / 360],
    ['YEARFRAC("2024-02-29","2024-03-31",0)', 31 / 360],
    ['YEARFRAC("2024-02-29","2025-02-28",0)', 1],
    ['YEARFRAC("2016-02-29","2017-02-28",1)', 365 / 366],
    ['YEARFRAC("2003-02-28","2004-02-29",1)', 366 / 365.5],
    ['YEARFRAC("2024-03-01","2025-03-01",1)', 1],
    ['YEARFRAC("2024-04-30","2024-09-01",1)', 124 / 366],
    ['YEARFRAC(1987,345,1)', 4.496576905522592],
    ['YEARFRAC(59,1987,1)', (1987 - 59) * 6 / 2191],
    ['YEARFRAC(45351.5,45351.25,1)', 0],
    ['YEARFRAC(59,61,2)', 2 / 360],
    ['YEARFRAC(1,2,5)', '#NUM!'], ['YEARFRAC(-1,2)', '#NUM!'],
    ['YEARFRAC(TRUE,345,1)', '#VALUE!'], ['YEARFRAC(3,345,TRUE)', '#VALUE!'],
    ['YEARFRAC(0,345,"1987-01-01 05:00 AM")', '#NUM!'],
    ['YEARFRAC(#VALUE!,345,#N/A)', '#N/A'], ['YEARFRAC(C1:D1,345,1)', '#VALUE!'],
    ['SUM(YEARFRAC({345,1987},345,1))', 4.496576905522592],
    ['SUM(YEARFRAC(DATE(2024,1,{1,2}),DATE(2024,2,1),1))', 61 / 366],
    ['YEARFRAC(1,2,"basis")', '#VALUE!'], ['YEARFRAC(1)', '#VALUE!'],
    ['DAYS360(#N/A,2)', '#N/A'], ['DAYS360(1,2,"method")', '#VALUE!']
  ] as const)('calculates date spans with %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    const actual = resolveCellValue(model, result);
    if (typeof expected === 'number') expect(Number(actual)).toBeCloseTo(expected, 12);
    else expect(actual).toBe(expected);
    expect(result.valueType).toBe(typeof expected === 'number' ? undefined : 'error');
  });

  it.each([
    ['DATEDIF(8,1987,"yd")', '153'],
    ['DATEDIF(59.75,61.1,"D")', '2'],
    ['DATEDIF(61.75,61.1,"D")', '0'],
    ['DATEDIF("2020-02-29","2021-02-28","Y")', '0'],
    ['DATEDIF("2025-01-31","2025-02-28","M")', '0'],
    ['DATEDIF("2024-12-31","2025-01-02","MD")', '2'],
    ['DATEDIF("2025-01-31","2025-03-01","MD")', '-2'],
    ['DATEDIF("2015-01-03","2016-07-28","YD")', '206'],
    ['DATEDIF("2016-01-21","2023-03-27","YD")', '66'],
    ['DATEDIF("1988-06-22","2012-05-11","YD")', '323'],
    ['DATEDIF("2016-02-29","2023-03-01","YD")', '1'],
    ['DATEDIF("2025-02-28","2025-01-31","M")', '#NUM!'],
    ['DATEDIF(0,0,"years")', '#NUM!'],
    ['DATEDIF(-1,2,"D")', '#NUM!'],
    ['DATEDIF("invalid",2,"D")', '#VALUE!'],
    ['DATEDIF(0,2,NA())', '#N/A']
  ])('calculates elapsed calendar units with %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(result.valueType).toBe(expected.startsWith('#') ? 'error' : undefined);
  });

  it.each([[false, false], [true, false], [false, true], [true, true]])('uses the loaded workbook epoch and keeps distant dependencies lazy (1904=%s, Analysis add-in=%s)', async (date1904, analysisAddIn) => {
    const workbook = await loadXlsxWorkbook(await createDateFormulaWorkbook(date1904, analysisAddIn));
    const [calendar, inputs] = clonePreviewWorkbook(workbook).sheets;
    const [distantFraction, distantWeek, distantWorkday, last] = calendar.rows.at(-1)!.cells;
    const raw = String(date1904 ? 43889 : 45351);
    expect(calendar.rows[0].cells.map(cell => resolveCellValue(calendar, cell))).toEqual([
      raw, String(Number(raw) + 31), '4', raw, String(7321 / 86_400), 'invalid'
    ]);
    expect(calendar.rows[1].cells.map(cell => resolveCellValue(calendar, cell))).toEqual(date1904 ? ['0', '6'] : ['1462', '7']);
    expect(calendar.rows[2].cells.map(cell => resolveCellValue(calendar, cell))).toEqual([
      '3', String(Number(raw) + 5), raw, '2', String(Number(raw) + 1), 'invalid weekend'
    ]);
    expect(calendar.rows[3].cells.map(cell => resolveCellValue(calendar, cell))).toEqual(['1', '53', '1', date1904 ? '53' : '52', '20']);
    expect([1, 2, 3, 4].map(column => displaySpillCell(calendar, 5, column)?.value)).toEqual(['2', '1', '53', '#NUM!']);
    expect([1, 2, 3, 4].map(column => displaySpillCell(calendar, 6, column)?.value)).toEqual(['53', '53', '1', '#N/A']);
    expect([1, 2, 3].map(column => displaySpillCell(calendar, 7, column))).toEqual([
      expect.objectContaining({ value: '#VALUE!', valueType: 'error' }),
      expect.objectContaining({ value: '#VALUE!', valueType: 'error' }),
      expect.objectContaining({ value: '#VALUE!', valueType: 'error' })
    ]);
    expect([8, 9].map(row => displaySpillCell(calendar, row, 1)?.value)).toEqual(['9', date1904 ? '53' : '52']);
    const spans = calendar.rows.find(row => row.index === 10)!.cells;
    expect([1, 2].map(column => displaySpillCell(calendar, 10, column)?.value)).toEqual(['1', '2']);
    expect(Number(resolveCellValue(calendar, spans[1]))).toBeCloseTo(211 / 366, 12);
    expect(resolveCellValue(calendar, spans[2])).toBe('#NUM!');
    expect(resolveCellValue(calendar, spans[3])).toBe('17');
    expect([1, 2, 3, 4, 5, 6].map(column => displaySpillCell(calendar, 11, column)?.value))
      .toEqual(['4', '48', '1462', '0', '1', '1']);
    expect([1, 2, 3].map(column => displaySpillCell(calendar, 12, column)?.value)).toEqual(['0', '-1', '-2']);
    const fractions = calendar.rows.find(row => row.index === 13)!.cells;
    expect(Number(resolveCellValue(calendar, fractions[0]))).toBeCloseTo(1642 * 6 / (date1904 ? 2192 : 2191), 12);
    expect(fractions.slice(1, 4).map(cell => resolveCellValue(calendar, cell)))
      .toEqual([date1904 ? '449.452555' : '449.657691', '#VALUE!', '#N/A']);
    expect([5, 6].map(column => displaySpillCell(calendar, 13, column)?.value)).toEqual(['#VALUE!', '#VALUE!']);
    expect([1, 2, 3, 4].map(column => displaySpillCell(calendar, 14, column))).toEqual(Array(4).fill(
      expect.objectContaining({ value: '#VALUE!', valueType: 'error' })));
    expect([5, 6].map(column => displaySpillCell(calendar, 14, column)?.value))
      .toEqual([String(Number(raw) - 31), String(Number(raw) - 29)]);
    expect(calendar.rows.find(row => row.index === 15)!.cells.map(cell => resolveCellValue(calendar, cell)))
      .toEqual(['2024-02-29|2024-03-29', '2024-02-29|2024-03-31']);
    expect(displaySpillCell(calendar, 1048574, 16384)).toMatchObject({ value: '#VALUE!', valueType: 'error' });
    const distantDifference = calendar.rows.find(row => row.index === 1048575)!.cells[0];
    expect(resolveCellValue(calendar, distantDifference)).toBe('366');
    expect(workbook.sheets[0].rows[0].cells[0].needsCalculation).toBe(true);
    expect(inputs.rows.at(-1)?.cells[0].value).toBe('2024-02-29T22:10:45');
    expect(distantWorkday.needsCalculation).toBe(true);
    expect(distantWeek.needsCalculation).toBe(true);
    expect(distantFraction.needsCalculation).toBe(true);
    expect(Number(resolveCellValue(calendar, distantFraction))).toBeCloseTo(31 / 366, 12);
    expect(resolveCellValue(calendar, distantWeek)).toBe('9');
    expect(resolveCellValue(calendar, distantWorkday)).toBe(String(Number(raw) + 5));
    expect(last.needsCalculation).toBe(true);
    expect(Number(resolveCellValue(calendar, last))).toBe(Number(raw) + 365 + 86_399 / 86_400);
  });
});

describe('workbook working-day formulas', () => {
  it.each([
    ['NETWORKDAYS(INT(A1),10)', '7'],
    ['NETWORKDAYS(1,10,(A1:A3))', '4'], ['NETWORKDAYS(10,1,(A1,A2))', '-5'],
    ['NETWORKDAYS(2.7,2.9)', '1'], ['NETWORKDAYS(3,3,{3.3;3.7})', '0'],
    ['NETWORKDAYS(10,1,{2,2;4,7})', '-5'], ['NETWORKDAYS(1,10,#N/A)', '#N/A'],
    ['NETWORKDAYS(1,10,{2;TRUE})', '#VALUE!'], ['NETWORKDAYS(1,10,{2;2958466})', '#NUM!'],
    ['NETWORKDAYS(TRUE,10)', '#VALUE!'], ['NETWORKDAYS(1,"2006-02-30")', '#VALUE!'],
    ['NETWORKDAYS.INTL(10,1,"1111111")', '0'], ['NETWORKDAYS.INTL(1,7,"0000000")', '7'],
    ['NETWORKDAYS.INTL(1,7,"100001X")', '#VALUE!'], ['NETWORKDAYS.INTL(1,7,10)', '#NUM!'],
    ['NETWORKDAYS.INTL(1,7,A4)', '#NUM!'], ['NETWORKDAYS.INTL(1,7,#REF!)', '#VALUE!'],
    ['NETWORKDAYS.INTL(DATE(2006,1,1),DATE(2006,1,31))', '22'],
    ['NETWORKDAYS.INTL(DATE(2006,2,28),DATE(2006,1,31))', '-21'],
    ['NETWORKDAYS.INTL(DATE(2006,1,1),DATE(2006,2,1),7,{"2006/1/2","2006/1/16"})', '22'],
    ['NETWORKDAYS.INTL(DATE(2006,1,1),DATE(2006,2,1),"0010001",{"2006/1/2","2006/1/16"})', '20'],
    ['WORKDAY(0,1)', '2'], ['WORKDAY(1.8,0.9)', '1'], ['WORKDAY(2,8)', '12'],
    ['WORKDAY("2020-1-1","2024-1-1",A1)', '107239'], ['WORKDAY("2020-1-1","2024-1-1",#N/A)', '#N/A'],
    ['TEXTJOIN("|",FALSE,WORKDAY("2020-1-1",{"2024-7-1","2010-3-2","2010-2-1"}))', '107495|100166|100125'],
    ['WORKDAY(100,-5,{82,93;94,95;94,100})', '88'], ['WORKDAY(98,-2,{97})', '95'],
    ['WORKDAY(2,1,A2)', '4'], ['WORKDAY(2,1,"1900-01-03")', '4'], ['WORKDAY(2,1,DATE(1900,1,3))', '4'],
    ['WORKDAY.INTL(DATE(2012,1,1),90,11)', '41013'], ['WORKDAY.INTL(DATE(2012,1,1),30,17)', '40944'],
    ['WORKDAY.INTL("2020-1-1","2024-1-1",11)', '96672'],
    ['WORKDAY.INTL(2,1,A4)', '#NUM!'], ['WORKDAY.INTL(2,1,#REF!)', '#NUM!'], ['WORKDAY.INTL(2,1,,{3})', '4'],
    ['WORKDAY.INTL(1,1,"1111111")', '#VALUE!'], ['WORKDAY.INTL(1,1,0)', '#NUM!'],
    ['WORKDAY.INTL(0,-1,"0000000")', '#NUM!'], ['WORKDAY.INTL(2958465,1,"0000000")', '#NUM!'],
    ['WORKDAY.INTL(0,2000000,"0000000",{1;22;2100000})', '2000002'],
    ['WORKDAY.INTL(2000005,-2000000,"0000000",{2;300;2000005})', '4'],
    ['IF(FALSE,WORKDAY(1,1,{#N/A,3}),42)', '42'], ['IFERROR(WORKDAY(2,1,{#N/A,7}),42)', '42'],
    ['TEXTJOIN("|",FALSE,IFNA(WORKDAY.INTL(2,{1;#N/A},1,{3}),"missing"))', '4|missing'],
    ['SUM(NETWORKDAYS({2;7},10,{3,3,8}))', '8']
  ])('evaluates %s with bounded calendar arithmetic', (formula, expected) => {
    const { model, result } = sheet(['2', '3', '4'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    if (expected.startsWith('#')) expect(result.valueType).toBe('error');
  });

  it('keeps empty cells sparse and skips the other column’s formulas', () => {
    const { model, result } = sheet(['3'], 'NETWORKDAYS(2,10,A:A)');
    const formulaCell: ParsedCell = { ref: 'B1048576', row: 1048576, column: 2, value: '', formula: '2/0', needsCalculation: true };
    model.rowCount = 1048576;
    model.rows.push({ index: 1048576, cells: [
      { ref: 'A1048576', row: 1048576, column: 1, value: '6', formula: '2+4', needsCalculation: true }, formulaCell
    ] });
    expect(resolveCellValue(model, result)).toBe('5');
    expect(model.rows.at(-1)!.cells[0].needsCalculation).toBe(false);
    expect(formulaCell.needsCalculation).toBe(true);
  });
});

describe('workbook coordinate formulas', () => {
  it.each([
    ['ROW($A$3:$B$4)+1', '4'], ['COLUMN(B1:D2)', '2'], ['MAX(ROW(A1:C6))', '6'], ['SUM(COLUMN(B2:D4))', '9'],
    ['_xlfn.SINGLE(ROW(A2:A4))', '2'], ['ROW(42)', '#VALUE!'], ['ROW((A1,A2))', '#VALUE!'],
    ['COLUMN(A1,A2)', '#VALUE!'], ['ROW(Missing!A1)', '#REF!'], ['COLUMN(#REF!)', '#REF!']
  ])('recalculates %s', (formula, expected) => {
    const { model, result } = sheet(['#N/A'], formula);
    model.rows[0].cells[0].valueType = 'error';
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([
    ['ADDRESS(1048576,16384)', '$XFD$1048576'], ['ADDRESS(2,3,2)', 'C$2'],
    ['ADDRESS(2,3,3)', '$C2'], ['ADDRESS(2,3,4)', 'C2'],
    ['ADDRESS(2,3,2,FALSE)', 'R2C[3]'], ['ADDRESS(2,3,3,FALSE)', 'R[2]C3'],
    ['ADDRESS(2,3,4,FALSE)', 'R[2]C[3]'], ['ADDRESS(2,3,,FALSE)', 'R2C3'],
    ['ADDRESS(2,3,4,TRUE,)', 'C2'], ['ADDRESS(2,3,4,TRUE,D4)', '!C2'],
    ['ADDRESS(2,3,,FALSE,"")', '!R2C3'],
    ['ADDRESS(1.9,2.9,,TRUE,"Month End")', "'Month End'!$B$1"],
    ['ADDRESS(2,3,4,TRUE,"O\'Brien!")', "'O''Brien!'!C2"],
    ['ADDRESS(0,1)', '#VALUE!'], ['ADDRESS(1,16385)', '#VALUE!'], ['ADDRESS(1,1,5)', '#VALUE!'],
    ['INDIRECT("R2C1",FALSE)', '22'], ['INDIRECT("RC[-1]",FALSE)', '11'],
    ['INDIRECT("R[+2]C[-1]",FALSE)', '33'], ['INDIRECT("C1",FALSE)', '11'],
    ['INDIRECT("Sum!R1C1:Sum!R3C1",FALSE)', '11'], ['INDIRECT("R1C1#",FALSE)', '#REF!'],
    ['INDIRECT("A1",FALSE)', '#REF!'], ['INDIRECT("R[-1]C[-1]",FALSE)', '#REF!'], ['INDIRECT("R1048577C1",FALSE)', '#REF!']
  ])('round-trips coordinate text in %s', (formula, expected) => {
    const { model, result } = sheet(['11', '22', '33'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([
    ['OFFSET(A1,1,0)', '22'], ['OFFSET(A3,-1.9,0)', '22'], ['OFFSET(A1,,)', '11'],
    ['SUM(OFFSET(B1,0,-1,3))', '66'], ['SUM(OFFSET(A1:A2,1,0,,))', '55'],
    ['SUM(OFFSET(A3,0,0,-2,1))', '55'], ['SUM(OFFSET(B2,0,0,1,-2))', '22'],
    ['SUM(A1:(OFFSET(A3,-1,0)))', '33'], ['SUM((OFFSET(A1,1,0)):A3)', '55'],
    ['SUM(OFFSET(A1,0,0):OFFSET(A3,0,0))', '66'],
    ['ROW(OFFSET(A1,2,0))+COLUMN(OFFSET(A1,0,1))', '5'],
    ['MATCH(33,OFFSET(A1,1,0,2),0)', '2'], ['COUNTIF(OFFSET(A1,0,0,3),">20")', '2'],
    ['LET(tail,OFFSET(A1,1,0,2),SUM(tail))', '55'],
    ['OFFSET(INDIRECT("A1"),2,0)+SUM(INDIRECT("A1:A2"))', '66'],
    ['SUM(OFFSET(A1,0,0,3)+1)', '12'],
    ['OFFSET(A2,0,1,1,2)', '0'], ['OFFSET(A1,1,0,2)', '#VALUE!'],
    ['OFFSET(A1,-1,0)', '#REF!'], ['OFFSET(A1,0,-1)', '#REF!'], ['OFFSET(A1,0,0,0)', '#REF!'],
    ['OFFSET(XFD1048576,1,0)', '#REF!'], ['OFFSET(XFD1048576,0,0,,2)', '#REF!'],
    ['OFFSET(A1,0,0,-2)', '#REF!'], ['OFFSET(12,0,0)', '#VALUE!'],
    ['OFFSET(A1,#N/A,0)', '#N/A'], ['IF(FALSE,OFFSET(A1,1/0,0),42)', '42'],
    ['INDIRECT("OFFSET(A1,1,0)")', '#REF!']
  ])('resolves the reference in %s', (formula, expected) => {
    const { model, result } = sheet(['11', '22', '33'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });
});

describe('workbook lookup formulas', () => {
  it.each([
    ['LOOKUP(3,A1:A4)', '2'], ['LOOKUP(2,A1:A4,{10,20,30,40})', '30'], ['LOOKUP(A1:A4,{1;2;4})', '1'],
    ['LOOKUP(3,{1,2,4;10,20,40})', '20'], ['LOOKUP(3,{1,10;2,20;4,40})', '20'],
    ['LOOKUP(1,{1,10;2,20})', '10'], ['LOOKUP("*",{"*","aa","bb"},{3,4,5})', '3'],
    ['LOOKUP(2,{"b",4.1,"a",1.1})', '#N/A'], ['LOOKUP(4.1,{"b",4.1,"a",1.1})', '4.1'],
    ['LOOKUP(2,{1;#DIV/0!;1},{10;20;30})', '30'], ['LOOKUP(0,{1;2})', '#N/A'],
    ['LOOKUP(2,{1;2},{10;#REF!})', '#REF!'], ['LOOKUP(NA(),{1;2})', '#N/A'],
    ['LOOKUP(C1,{-1;1})', '#N/A'], ['LOOKUP(2,{1,2;3,4},{10;20})', '#VALUE!'],
    ['TEXTJOIN("|",FALSE,LOOKUP({1;3;4},{1;2;4},{"a","b","c"}))', 'a|b|c'],
    ['MATCH(2,A:A,0)', '2'], ['MATCH(A1:A8,A:A,0)', '1'], ['MATCH(2,A1:A4)', '3'], ['MATCH(3,A1:A4,1)', '3'],
    ['MATCH(3,A5:A8,-1)', '3'],
    ['MATCH(1.1,{-1.1,2.1,3.1,4.1},-1)', '#N/A'],
    ['MATCH(-2,{-1.1,2.1,3.1,4.1},-1)', '4'],
    ['MATCH(TRUE,{FALSE,2.1,TRUE,4.1},-1)', '#N/A'],
    ['MATCH("*b?u*",{"",4.1,"a",1.1},-1)', '#N/A'],
    ['MATCH("A?",{1,"as",2.1,"c bau c",4.1},5)', '#N/A'],
    ['MATCH(2,{1;2;2;4},0)', '2'], ['MATCH(3,{1,2,2,4})', '3'], ['MATCH(3,{5;4;4;2},-1)', '3'],
    ['MATCH("ab~*",{"Ab1","AB*","ab4"},0)', '2'], ['MATCH(TRUE,{"TRUE",1,TRUE},0)', '3'],
    ['MATCH("STRaße",{"strasse","straße"},0)', '2'], ['XMATCH("?x",{"ssx","ßx"},2)', '2'],
    ['XMATCH("ß",{"ss","ß"},0)', '1'],
    ['MATCH(7,A1:A4*2,1)', '3'], ['MATCH(1048576,SEQUENCE(1048576))', '1048576'],
    ['MATCH(3,{1,2;3,4},0)', '#VALUE!'], ['MATCH(9,{1;3;7},0)', '#N/A'],
    ['MATCH(4.1,{"",4.1,"a",1.1})', '2'], ['MATCH(3,{4.1,3.1,2.1,1.1})', '#N/A'],
    ['XMATCH("a*",{"ax","bx"},2,2)', '#VALUE!'], ['XMATCH(4,{5;4;3},2,-2)', '#VALUE!'],
    ['XMATCH(#DIV/0!,{"ax"},2,2)', '#DIV/0!'],
    ['XMATCH(2,A:A,0,-1)', '8'], ['XMATCH(3,A1:A4,-1)', '2'], ['XMATCH(3,A1:A4,-1,-1)', '3'],
    ['XMATCH(3,A1:A4,1,2)', '4'], ['XMATCH(3,A5:A8,-1,-2)', '4'],
    ['XMATCH(5,A5:A8,0,-2)', '1'], ['XMATCH(8,A1:A4,0,2)', '#N/A'],
    ['INDEX(A:A,MATCH(4,A1:A4,0))', '4'], ['INDEX(A1:A1,1,1,2)', '#REF!'],
    ['SUM(A1:INDEX(A:A,4))', '9'], ['SUM((INDEX(A:A,4)):A8)', '19'],
    ['SUM(INDEX(A:A,2):INDEX(A:A,4))', '8'], ['COUNTIF(INDEX(A1:A4,0),2)', '2'],
    ['ROW(INDEX(A:A,1048576))', '1048576'], ['COLUMN(INDEX(1:1,1,16384))', '16384'],
    ['OFFSET(INDEX(A1:A8,4),1,0)', '5'], ['INDEX(INDEX(A1:A4,0),3)', '2'],
    ['INDEX({1,2;3,4},2,1)', '3'], ['INDEX(A1:A4,1e309)', '#REF!'],
    ['INDEX(C1:E2,2)', '#REF!'], ['INDEX(C1:E2,-1)', '#VALUE!'],
    ['INDEX(A2:B3,1)', '0'], ['TEXTJOIN("|",FALSE,INDEX(A1:C3,2))', '2||'],
    ['SUM(A1:INDEX({1;2},2))', '#VALUE!'],
    ['SUM(XLOOKUP(2,A1:A4,A1:A4):XLOOKUP(4,A1:A4,A1:A4))', '8'],
    ['SUM((XLOOKUP(4,A1:A4,A1:C4)):XLOOKUP(2,A1:A4,A1:C4))', '8'],
    ['SUM(XLOOKUP("left",{"left","right"},A3:B7):A2)', '21'],
    ['SUM(INDEX(A:A,2):_xlfn.XLOOKUP(4,A1:A4,A1:A4))', '8'],
    ['SUM(A1:XLOOKUP(4,A1:A4,A1:A4))', '9'],
    ['SUM(A1:XLOOKUP({2;4},A1:A4,A1:A4))', '#VALUE!'],
    ['SUM(A1:XLOOKUP(1,{1},{2}))', '#VALUE!'],
    ['ROW(XLOOKUP(4,A1:A4,A1:A4))', '4'],
    ['ROWS(XLOOKUP(4,A1:A4,A1:A4))', '1'],
    ['COLUMNS(XLOOKUP(4,A1:A4,A1:C4))', '3'],
    ['XLOOKUP(1,A1:A4,C1:C4)', '0'],
    ['INDEX(XLOOKUP(4,A1:A4,A1:C4),1,2)', '0'],
    ['TEXTJOIN("|",TRUE,XLOOKUP(4,A1:A4,A1:C4))', '4|0|0'],
    ['TEXTJOIN("|",TRUE,HSTACK(XLOOKUP(4,A1:A4,A1:C4),9))', '4|0|0|9'],
    ['XLOOKUP(0,XLOOKUP("blank",{"blank","other"},C1:D4),A1:A4)', '1'],
    ['INDEX(A1:A4,5)', '#REF!'], ['VLOOKUP(2,A1:A4,0,FALSE)', '#VALUE!'],
    ['VLOOKUP(2,A1:A4,2,FALSE)', '#REF!'], ['XLOOKUP(2,A1:A4,A1:A3)', '#VALUE!'],
    ['XLOOKUP(2,A1:B1,A1:A2)', '#VALUE!'],
    ['TEXTJOIN("|",FALSE,XLOOKUP(3,{1;3;5},{10,11;30,31;50,51}))', '30|31'],
    ['TEXTJOIN("|",FALSE,XLOOKUP(3,{1,3,5},{10,30,50;11,31,51}))', '30|31'],
    ['TEXTJOIN("|",FALSE,XLOOKUP("one",{"one"},{5;6;7}))', '5|6|7'],
    ['XLOOKUP(5,A1:A4*2,SEQUENCE(4,1,10,10),,1)', '40'],
    ['XLOOKUP(999,SEQUENCE(1048576),SEQUENCE(1048576,1,-1,2),,0,2)', '1995'],
    ['XLOOKUP(5,A:A+5,SEQUENCE(1048576),,0,-1)', '1048576'],
    ['XLOOKUP(,IF(A:A,A:A,A:A),SEQUENCE(1048576),,0,-1)', '1048576'],
    ['XLOOKUP(,A:A+5,SEQUENCE(1048576),"missing")', 'missing'],
    ['XLOOKUP(4,{1;3;5},{10;30;50},,1,2)', '50'],
    ['TEXTJOIN("|",FALSE,XLOOKUP({"id","id"},{"id","id"},{"first","last"},,0,{1;-1}))', 'first|first|last|last'],
    ['TEXTJOIN("|",FALSE,XLOOKUP({5;5},{1;4;9},{10;40;90},,{-1,1}))', '40|90|40|90'],
    ['TEXTJOIN("|",FALSE,XLOOKUP(,{0,1,2},{10,20,30},"missing",0,{1;-1}))', 'missing|missing'],
    ['XLOOKUP(4,{4,3,2},{40,30,20},,0,-1.1)', '40'],
    ['XLOOKUP("a*",{"abc","def"},{1,2},,2,2)', '#VALUE!'],
    ['ERROR.TYPE(INDEX(XLOOKUP({#DIV/0!,1},{1},{7},,2,{2;-2}),1,1))', '2'],
    ['ERROR.TYPE(INDEX(XLOOKUP({#DIV/0!,1},{1},{7},,2,{2;-2}),2,2))', '3'],
    ['TEXTJOIN("|",FALSE,IFERROR(XLOOKUP({2,3},{1,3,5},{10,30,50},"-",{1,0,-1}),"error"))', '30|30|error'],
    ['TEXTJOIN("|",FALSE,XLOOKUP(99,A1:A3,A1:A3,{"missing";"retry"}))', 'missing|retry'],
    ['XLOOKUP(2,{1,2;3,4},{5,6;7,8})', '#VALUE!'],
    ['TEXTJOIN("|",FALSE,XLOOKUP(2,{1;2},{"yes","no";"",FALSE},1/0))', '|FALSE'],
    ['IFERROR(XMATCH(9,A:A),"absent")', 'absent']
  ])('calculates %s with typed matches and errors', (formula, expected) => {
    const { model, result } = sheet(['1', '2', '2', '4', '5', '4', '4', '2'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    if (expected.startsWith('#')) expect(result.valueType).toBe('error');
  });

  it.each(['INDEX(A1:A1,1)', 'XLOOKUP(1,{1},A1:A1)'])('uses reference rules for text selected by %s inside SUM', lookup => {
    const { model, result } = sheet(['9'], `SUM(${lookup})`);
    model.rows[0].cells[0].valueType = 'text';
    expect(resolveCellValue(model, result)).toBe('0');
    expect(evaluateWorksheetFormula(model, lookup, result)).toBe('9');
  });

  it.each([
    ['MATCH("ab?",A:A,0)', '1'], ['XMATCH("AB?",A:A,2,-1)', '5'], ['XMATCH("ab?",A:A)', '#N/A'],
    ['MATCH("ab~*",A:A,0)', '5'], ['XMATCH("ab~*",A:A,2)', '5'],
    ['MATCH(2,A:A,0)', '3'], ['MATCH("2",A:A,0)', '2'], ['MATCH(TRUE,A:A,0)', '4']
  ])('keeps text, numbers and booleans distinct in %s', (formula, expected) => {
    const { model, result } = sheet(['Ab1', '2', '2', 'TRUE', 'ab*'], formula);
    for (const row of [1, 2, 5]) model.rows[row - 1].cells[0].valueType = 'text';
    model.rows[3].cells[0].valueType = 'boolean';
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it.each([
    ['XMATCH(TRUE,{-1.1,2.1,3.1,4.1},-1)', '4'],
    ['XMATCH("*b?u*",{"c bau c",4.1,"a",1.1},-1)', '2'],
    ['XMATCH(2,{TRUE,3,"a"},1)', '2'],
    ['XMATCH(4,{1,"a",FALSE},1)', '2'],
    ['XMATCH(4,{1,"a",FALSE},1,2)', '2'],
    ['XMATCH(4,{TRUE,"a",1},1,-2)', '2'],
    ['XMATCH("ss",{1,"SS","c bau c",4.1},0,2)', '2'],
    ['XMATCH(4.1,{"","a",1.1,4.1},0,2)', '#N/A'],
    ['XMATCH(C1,{-1.1,2.1,3.1,4.1},1)', '#N/A'],
    ['XMATCH(C1,{-1.1,2.1,3.1,4.1},-1)', '4'],
    ['XMATCH(C1,{"a",2.1,"c bau c",4.1},-1)', '3'],
    ['XMATCH(C1,{FALSE,2.1,TRUE,4.1},-1)', '3'],
    ['XMATCH(C1,A1:A1048576,-1,-1)', '1048576'],
    ['XMATCH(C1,A:A&"",-1)', '2'],
    ['XLOOKUP(C1,{"",4.1,"a",1.1},{"L","ML","MR","R"},"missing",1)', 'missing'],
    ['XLOOKUP(TRUE,{1,4},{"first","last"},,-1)', 'last'],
    ['TEXTJOIN("|",FALSE,XLOOKUP({2;4},{1,"a",FALSE},{"one","word","flag"},,1))', 'word|word'],
    ['TEXTJOIN("|",FALSE,XMATCH({4;5;"Z";TRUE},{5,2,"a",5,FALSE,#REF!},-1))', '2|1|3|5'],
    ['TEXTJOIN("|",FALSE,XMATCH({4;5;"Z";TRUE},{5,2,"a",5,FALSE,#REF!},-1,-1))', '2|4|3|5'],
    ['TEXTJOIN("|",FALSE,XLOOKUP({4;5;"Z"},{5,2,"a",5,FALSE,#REF!},{1,2,3,4,5,6},"missing",1,-1))', '4|4|5'],
    ['TEXTJOIN("|",FALSE,XMATCH(C1:C2,A:A,-1,-1))', '1048576|1048576'],
    ['MATCH(TRUE,{1,4},1)', '#N/A'], ['LOOKUP(TRUE,{1,4})', '#N/A'],
    ['VLOOKUP(TRUE,{1,10;4,40},2)', '#N/A'],
    ['VLOOKUP(3,{-1.1,5;2.1,6;3.1,7;4.1,8},{2,3},-2)', '6'],
    ['HLOOKUP(-1.1,{-1.1,2.1,3.1,4.1;5,6,7,8},{2,3},-2)', '5'],
    ['VLOOKUP(#DIV/0!,{1,5;2,6},{2,3},0)', '#DIV/0!']
  ])('uses the modern lookup sort order in %s', (formula, expected) => {
    const { model, result } = sheet(['12', '18'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
    if (expected.startsWith('#')) expect(result.valueType).toBe('error');
  });

  it('keeps unused worksheet cells lazy when the first approximate lookup is exact', () => {
    const { model, result } = sheet(['2', ''], 'INDEX(XMATCH({2;3},A:A,-1),1)');
    const unused = model.rows[1].cells[0];
    Object.assign(unused, { formula: 'B1', needsCalculation: true });
    expect(resolveCellValue(model, result)).toBe('1');
    expect(unused.needsCalculation).toBe(true);
  });

  it.each(['XMATCH(SEQUENCE(128,1,1.5),A:A,-1)', 'XLOOKUP(SEQUENCE(128,1,1.5),A:A,ROW(A:A),,-1,-1)'])(
    'reads the lookup vector once for a batch of approximate matches in %s', formula => {
      const { model, result } = sheet(Array.from({ length: 8192 }, (_, i) => String(i + 1)), `SUM(${formula})`);
      const visit = vi.spyOn(WorksheetCellIndex.prototype, 'forEachInRange');
      try {
        expect(resolveCellValue(model, result)).toBe('8256');
        expect(visit).toHaveBeenCalledTimes(1);
      } finally { visit.mockRestore(); }
    }
  );

  it('searches a calculated full-column vector with a blank lookup key in a few indexed reads', () => {
    const { model, result } = sheet(['1', '20'], 'XMATCH(C1,A:A&"",-1)');
    model.rows[1].index = model.rows[1].cells[0].row = model.rowCount = 1048576;
    model.rows[1].cells[0].ref = 'A1048576';
    const read = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      expect(resolveCellValue(model, result)).toBe('1048576');
      expect(read.mock.calls.length).toBeLessThan(32);
    } finally { read.mockRestore(); }
  });

  it('looks up the last entry in a calculated full-column return with array search modes', () => {
    const { model, result } = sheet(['12', 'end'], 'INDEX(XLOOKUP("end",A:A,ROW(A:A),,0,{1;-1}),2,1)');
    Object.assign(model.rows[1].cells[0], { ref: 'A1048576', row: 1048576, valueType: 'text' });
    model.rows[1].index = model.rowCount = 1048576;
    const read = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    try {
      expect(resolveCellValue(model, result)).toBe('1048576');
      expect(read.mock.calls.length).toBeLessThan(32);
    } finally { read.mockRestore(); }
  });

  it.each([['MATCH(2,A:A,0)', 0], ['XMATCH(2,A:A,0,-1)', 1]])(
    'stops dependency evaluation at the first match in the selected direction for %s', (formula, match) => {
      const { model, result } = sheet(['2', '2'], formula);
      const unrelated = model.rows[1 - match].cells[0];
      Object.assign(unrelated, { formula: 'B1', needsCalculation: true });
      expect(resolveCellValue(model, result)).toBe(String(match + 1));
      expect(unrelated.needsCalculation).toBe(true);
    }
  );

  it.each([
    ['XMATCH(613,A:A,0,2)', String(612 * 1024 + 1)], ['LOOKUP(613.5,A:A)', '613']
  ])('uses sparse midpoint probes for %s', (formula, expected) => {
    const { model, result } = sheet(Array(1024).fill(''), formula);
    for (const [i, row] of model.rows.entries()) {
      const key = row.cells[0];
      const position = i * 1024 + 1;
      row.index = key.row = position;
      key.ref = 'A' + position;
      key.formula = String(i + 1);
      key.needsCalculation = true;
    }
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(model.rows.filter(row => !row.cells[0].needsCalculation).length).toBeLessThan(32);
  });

  it.each([false, true])('reuses one exact MATCH scan across declared array keys with dynamic metadata %s', dynamic => {
    const { model, result } = sheet(Array.from({ length: 8192 }, (_, index) => String(index + 1)),
      'SUM(MATCH(SEQUENCE(128,1,8192,-1),A:A,0))');
    model.arrayFormulas = [{ firstRow: 1, lastRow: 1, firstColumn: 2, lastColumn: 2, dynamic: dynamic ? true : undefined }];
    const visit = vi.spyOn(WorksheetCellIndex.prototype, 'forEachInRange');
    try {
      expect(resolveCellValue(model, result)).toBe('1040448');
      expect(visit).toHaveBeenCalledTimes(1);
    } finally { visit.mockRestore(); }
  });

  it('resolves cross-sheet names and lazy return values through the real workbook loader', async () => {
    const { sheets: [summary, stock, rates] } = await loadXlsxWorkbook(await createLookupFormulaWorkbook());
    const row = (index: number) => summary.rows[index].cells.map(cell => resolveCellValue(summary, cell));
    expect(row(0)).toEqual(['Pallet A', '20', '3', 'TRUE', '55', 'Tier B', '#N/A', 'none']);
    expect(row(1)).toEqual(['#DIV/0!', '1048576', 'Tier B', 'Tier C', 'Middle', '777', 'Tier B', '200']);
    expect(row(2)).toEqual(['TRUE', '=Rates!A1*2', '2', '75', '18', '=Rates!A1*2', '18']);
    expect(row(3)).toEqual(['#N/A']);
    expect(row(4)).toEqual(['#N/A', '4', '#REF!', '#VALUE!', 'Tier B', '#N/A']);
    expect(row(5)).toEqual(['1', '1']);
    expect([2, 3, 4, 5, 7, 8].map(column => displaySpillCell(summary, 6, column)?.value))
      .toEqual(['3', '3', '#N/A', '#REF!', '2', '3']);
    expect(displaySpillCell(summary, 6, 5)?.valueType).toBe('error');
    expect(row(6)).toEqual(['1048576', '1048576', '120', '20']);
    expect(displaySpillCell(summary, 1048576, 16381)?.value).toBe('1');
    expect(rates.rows[0].cells.find(cell => cell.ref === 'H1')?.needsCalculation).toBe(true);
    expect(summary.rows[0].cells[3].valueType).toBe('boolean');
    expect(stock.rows.at(-1)?.cells[1]).toMatchObject({ value: '20', needsCalculation: false });
  });

  it.each(['XLOOKUP(1,A1:A2,C1:D2)', 'INDEX(A1:C2,1,0)'])('preserves the source of spilling formulas: %s', formula => {
    const { model, result } = sheet(['1', '2'], formula);
    expect(resolveCellValue(model, result)).toBe('=' + formula);
  });
});

describe('conditional workbook aggregates', () => {
  it.each([
    ['0', '2'], ['A7', '2'], ['""', '2'], ['"="', '1'], ['"<>"', '9'], ['"<>0"', '8'],
    ['TRUE', '1'], ['"TrUe"', '1'], ['"#N/A"', '1'], ['"~*"', '1'],
    ['"12.5%"', '2'], ['">0"', '2'], ['"*"', '5']
  ])('matches typed criteria %s and counts unstored blanks', (criterion, expected) => {
    const { model, result } = sheet(['0', '0', 'TRUE', 'TRUE', '#N/A', '', '', '*', '12.5%', '0.125'],
      `COUNTIF(A1:A10,${criterion})`);
    for (const row of [2, 4, 6, 8, 9]) model.rows[row - 1].cells[0].valueType = 'text';
    model.rows[2].cells[0].valueType = 'boolean';
    model.rows[4].cells[0].valueType = 'error';
    model.rows[6].cells = [];
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it('projects and combines sparse criteria ranges, preserves cache precedence and filters result errors', async () => {
    const workbook = await loadXlsxWorkbook(await createCriteriaFormulaWorkbook());
    const copy = clonePreviewWorkbook(workbook);
    copy.sheets[2].rows[0].cells[0].value = '20';
    expect(resolveCellValue(copy.sheets[0], copy.sheets[0].rows[0].cells[1])).toBe('53');
    const [summary, ledger] = workbook.sheets;
    expect(summary.rows[0].cells.map(cell => resolveCellValue(summary, cell)))
      .toEqual(['4', '33', '11', '9', '20', '1048568', '1', '21', '7']);
    expect(ledger.rows.find(row => row.index === 7)?.cells[2].needsCalculation).toBe(true);
    expect(summary.rows[1].cells.map(cell => resolveCellValue(summary, cell)))
      .toEqual(['1', 'bad', '#VALUE!', '#DIV/0!', '77', '#REF!', '1048572', '1', '#DIV/0!']);
    expect(summary.rows[2].cells.map(cell => resolveCellValue(summary, cell))).toEqual(['#DIV/0!', '7', '2', '4', '0', '0|4']);
    expect(resolveCellValue(summary, summary.rows[3].cells[0])).toBe('47');
  });

  it('counts a full rectangular sheet by occupied positions without counting overlapping failures twice', async () => {
    const { sheets: [model] } = await loadXlsxWorkbook(await createCriteriaFormulaWorkbook());
    const result: ParsedCell = { ref: 'J1', row: 1, column: 10, value: '', needsCalculation: true, formula:
      `COUNTIFS('Team''s Ledger'!A:XFD,"",Rates!A:XFD,"=")` };
    expect(resolveCellValue(model, result)).toBe(String(1_048_576 * 16_384 - 29));
  });

  it('evaluates each criterion combination and retains typed errors and sparse full-sheet spills', async () => {
    const { sheets: [, , , criteria, large] } = await loadXlsxWorkbook(await createCriteriaFormulaWorkbook());
    const spill = (row: number, column: number) => displaySpillCell(criteria, row, column)?.value;
    expect([1, 2, 3].map(row => spill(row, 1))).toEqual(['41', '0', '0']);
    expect([spill(1, 3), spill(1, 4), spill(2, 3), spill(2, 4)]).toEqual(['33', '0', '9', '0']);
    expect([spill(1, 6), spill(1, 7), spill(2, 6), spill(2, 7)]).toEqual(['3', '1', '1', '0']);
    expect([1, 2, 3].map(column => spill(4, column))).toEqual(['0', '#DIV/0!', '#N/A']);
    expect(displaySpillCell(criteria, 4, 2)?.valueType).toBe('error');
    expect([spill(4, 5), spill(5, 5)]).toEqual(['11', '0']);
    expect([1, 2, 3].map(column => spill(6, column))).toEqual(['9', '0', '0']);
    expect([spill(6, 5), spill(6, 6)]).toEqual(['20', '0']);
    expect([1, 2, 3].map(column => spill(7, column))).toEqual(['33', '0', '#N/A']);
    expect(large.arrayFormulas?.[0]).toMatchObject({ dynamic: true });
    const summary = criteria.rows.at(-1)!.cells;
    const total = String(3 * 1_048_576 * 16_384 - 10);
    const get = vi.spyOn(WorksheetCellIndex.prototype, 'get');
    const visit = vi.spyOn(WorksheetCellIndex.prototype, 'forEachInRange');
    try {
      expect(summary.slice(0, 3).map(cell => resolveCellValue(criteria, cell))).toEqual(['5', '42', total]);
      visit.mockClear();
      expect(displaySpillCell(large, 1, 1)?.value).toBe('1');
      expect(displaySpillCell(large, 1_048_576, 16_384)?.value).toBe('3');
      expect(get.mock.calls.length).toBeLessThan(85);
      for (let row = 10; row < 110; row++) expect(displaySpillCell(large, row, 16_384)?.value).toBe('3');
      expect(visit.mock.calls.filter(([firstRow, lastRow, firstColumn, lastColumn]) =>
        firstRow === 1 && lastRow === 1_048_576 && firstColumn === 1 && lastColumn === 1)).toHaveLength(2);
    } finally { get.mockRestore(); visit.mockRestore(); }
    expect(resolveCellValue(criteria, summary[3])).toBe(total);
  });
});

describe('formula range evaluation', () => {
  it.each([
    ['2^3^2', '64'], ['-2^2', '4'], ['2^-2', '0.25'],
    ['1-2-3', '-4'], ['8/4/2', '1'], ['1+2*3^2', '19']
  ])('follows Excel arithmetic precedence and associativity: %s', (formula, expected) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it('calculates SUM ranges larger than the engine argument limit', () => {
    const count = 160_000;
    const { model, result } = sheet(Array.from({ length: count }, (_, index) => String(index + 1)), `SUM(A1:A${count})`);
    expect(resolveCellValue(model, result)).toBe(String(count * (count + 1) / 2));
    expect(result.needsCalculation).toBe(false);
  });

  it('preserves addition order across scalars, ranges and nested SUM calls', () => {
    const { model, result } = sheet(['-10000000000000000', '1'], 'SUM(1E16,$A$1:A2,SUM(1,1))');
    expect(resolveCellValue(model, result)).toBe('3');
  });

  it.each([
    ['SUM(1E16,(( $A$1:A2 )),SUM(1,1))', '3'],
    ['SUM(1E16,SUM($A$1:A2),SUM(1,1))', '2'],
    ['SUM((A2:A1),1E16)', '0']
  ])('preserves parentheses and floating point grouping: %s', (formula, expected) => {
    const { model, result } = sheet(['-10000000000000000', '1'], formula);
    expect(resolveCellValue(model, result)).toBe(expected);
  });

  it('preserves intermediate overflow instead of pre-summing a range', () => {
    const formula = 'SUM(1E308,A1:A2)';
    const { model, result } = sheet(['1E308', '-1E308'], formula);
    expect(resolveCellValue(model, result)).toBe(`=${formula}`);
  });

  it.each([
    ['SUM((A1:A2)+1)', '3', false], ['SUM(A1:A2*0)', '0', false],
    ['SUM((A1:A2)', '=SUM((A1:A2)', false], ['SUM(A1:A2,)', '=SUM(A1:A2,)', true]
  ])('evaluates only the range cells used by %s', (formula, expected, visitsRange) => {
    const { model, result } = sheet(['2', ''], formula);
    Object.assign(model.rows[1].cells[0], { formula: 'A1*3', needsCalculation: true });
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(model.rows[1].cells[0]).toMatchObject({ value: visitsRange ? '6' : '', needsCalculation: !visitsRange });
  });

  it('stops reading later dependencies when a streamed range contains nonnumeric data', () => {
    const { model, result } = sheet(['text', ''], 'SUM(A1:A2)');
    Object.assign(model.rows[1].cells[0], { formula: '1+2', needsCalculation: true });
    expect(resolveCellValue(model, result)).toBe('=SUM(A1:A2)');
    expect(model.rows[1].cells[0]).toMatchObject({ value: '', needsCalculation: true });
  });

  it.each([
    ['SUM(A1:A2+C1)', '9'], ['SUM((A1:A2)*C1)', '14'],
    ['SUM((A1:A2)^C1)', '128'], ['+(A1:A2)+C1', '9']
  ])('keeps the scalar dependency after intersecting the range in %s', (formula, expected) => {
    const { model, result } = sheet(['2', ''], formula);
    Object.assign(model.rows[1].cells[0], { formula: 'A1*3', needsCalculation: true });
    const right: ParsedCell = { ref: 'C1', row: 1, column: 3, value: '', formula: '3+4', needsCalculation: true };
    model.rows[0].cells.push(right);
    expect(resolveCellValue(model, result)).toBe(expected);
    expect(model.rows[1].cells[0]).toMatchObject({ value: '', needsCalculation: true });
    expect(right).toMatchObject({ value: '7', needsCalculation: false });
  });

  it('handles reversed absolute ranges, boolean values and empty cells', () => {
    const { model, result } = sheet([' 2 ', 'TRUE', 'FALSE', ''], 'SUM($A$4:$A$1)+$A$1');
    expect(resolveCellValue(model, result)).toBe('5');
  });

  it('calculates formula dependencies through a range and reuses cached values', () => {
    const { model, result } = sheet(['2', ''], 'SUM(A1:A2)');
    const dependency = model.rows[1].cells[0];
    Object.assign(dependency, { formula: '$A$1*3', needsCalculation: true });
    expect(resolveCellValue(model, result)).toBe('8');
    expect(dependency.value).toBe('6');
    expect(dependency.needsCalculation).toBe(false);
    expect(resolveCellValue(model, result)).toBe('8');
  });

  it('sums a full-sheet sparse range without visiting billions of empty coordinates', () => {
    const model: ParsedSheet = { id: 'sparse', name: 'Sparse', columnCount: 16384, rowCount: 1048576, rows: [
      { index: 1048576, cells: [{ ref: 'XFD1048576', row: 1048576, column: 16384, value: '7' }] },
      { index: 1, cells: [{ ref: 'A1', row: 1, column: 1, value: '2' }] },
      { index: 32, cells: [{ ref: 'AF32', row: 32, column: 32, value: '', formula: 'A1*3', needsCalculation: true }] }
    ] };
    const result: ParsedCell = { ref: 'XFE1', row: 1, column: 16385, value: '',
      formula: 'SUM($XFD$1048576:$A$1)', needsCalculation: true };
    expect(resolveCellValue(model, result)).toBe('15');
    expect(model.rows[2].cells[0].value).toBe('6');
  });

  it('keeps row-major floating point order and the last duplicate coordinate', () => {
    const model: ParsedSheet = { id: 'order', name: 'Order', columnCount: 33, rowCount: 3, rows: [
      { index: 3, cells: [{ ref: 'AG3', row: 3, column: 33, value: '1' }] },
      { index: 1, cells: [{ ref: 'AF1', row: 1, column: 32, value: '1E16' }, { ref: 'A1', row: 1, column: 1, value: '99' }] },
      { index: 2, cells: [{ ref: 'A2', row: 2, column: 1, value: '-1E16' }] },
      { index: 1, cells: [{ ref: 'A1', row: 1, column: 1, value: '0' }] }
    ] };
    const result: ParsedCell = { ref: 'AH1', row: 1, column: 34, value: '', formula: 'SUM(AG3:A1)', needsCalculation: true };
    expect(resolveCellValue(model, result)).toBe('1');
    expect(resolveCellValue(model, { ...result, formula: 'AF1+A2+AG3', needsCalculation: true })).toBe('1');
  });

  it.each(['SUM(A1:A2)', 'A1:A2+1', 'AVERAGE(A1:A2)', 'SUM(A1:A2,)', 'SUM(B1)'])('keeps unsupported, nonnumeric and circular formulas visible: %s', formula => {
    const { model, result } = sheet(['text', '1'], formula);
    expect(resolveCellValue(model, result)).toBe(`=${formula}`);
    expect(result.needsCalculation).toBe(false);
  });
});

describe('typed workbook formulas', () => {
  it.each([
    ['-2^2+12.5%*8', '5', undefined], ['2^3^2', '64', undefined],
    ['"a ""quote""" & TRUE & 3', 'a "quote"TRUE3', 'text'],
    ['_xlfn.CONCAT("項目 ",2,LEN("測試"))', '項目 22', 'text'],
    ['IF(3<>4,TRUE,1/0)', 'TRUE', 'boolean'],
    ['IF(FALSE,UNKNOWN(A1),"ok")', 'ok', 'text'],
    ['IFERROR(5,UNKNOWN(A1))', '5', undefined],
    ['IFERROR(#N/A,"fallback")', 'fallback', 'text'],
    ['NOT(AND(OR(FALSE,TRUE),1))', 'FALSE', 'boolean'],
    ['ROUND(-2.675,2)', '-2.68', undefined], ['ROUNDUP(-4.1,0)', '-5', undefined],
    ['ROUNDDOWN(-1.9,0)', '-1', undefined], ['ROUND(1250,-2)', '1300', undefined],
    ['MIN(9,4,7)+MAX(9,4,7)', '13', undefined],
    ['1/0', '#DIV/0!', 'error'], ['XFE1', '#REF!', 'error'],
    ['SUM("x",1)', '#VALUE!', 'error'], ['ABS(-5)', '5', undefined]
  ])('evaluates %s as the expected value and type', (formula, value, type) => {
    const { model, result } = sheet(['1'], formula);
    expect(resolveCellValue(model, result)).toBe(value);
    expect(result.valueType).toBe(type);
  });

  it('evaluates cross-sheet formulas, whole columns/rows and data types on sparse source cells', async () => {
    const { sheets: [summary, input] } = await loadXlsxWorkbook(await createFormulaWorkbook());
    const row = (index: number) => summary.rows.find(item => item.index === index)!.cells.map(cell => resolveCellValue(summary, cell));
    expect(row(1)).toEqual(['10', '15', '7.5', 'total: 15', 'safe', '2.68', '1', '1', '6']);
    expect(input.rows[0].cells[0].value).toBe('10');
    expect(row(2)).toEqual(['=Input!B1', 'missing', '#N/A', '4:TRUE', '5', "='[remote.xlsx]Sheet1'!A1", '3.4', '-3.2', '#DIV/0!']);
    expect(row(3)).toEqual(['9', '6', '7.1', '-4', '-5', '-3.33', '#NUM!', '-3', '0.76428']);
    expect(row(5)).toEqual(['5', '3', '5', '10', '4', '-1', '5.605', '3.1416', 'domain']);
    expect(row(7)).toEqual(['120', '220', '100', '#NUM!', '0']);
    expect(displaySpillCell(summary, 7, 4)?.value).toBe('1000');
    expect(row(9)).toEqual(['135', '#DIV/0!', '0.5', '-2']);
    expect(displaySpillCell(summary, 9, 4)?.value).toBe('1');
    expect(row(10)).toEqual(['00001010', '10', '7777777766', '0087', '#VALUE!', '0']);
    expect(row(12)).toEqual(['10+4j', '10-4j', '4', '#VALUE!', '20', '#NUM!']);
    expect(displaySpillCell(summary, 12, 5)).toMatchObject({ value: '#VALUE!', valueType: 'error' });
    expect(row(13)).toEqual(['3+2j', '2']);
    expect(row(14)).toEqual(['CDXCIX', '-49', '#VALUE!']);
    expect(displaySpillCell(summary, 14, 5)?.value).toBe('ID');
    expect(row(25)).toEqual(['0.5', '#NUM!']);
    expect(row(26)).toEqual(['0.15625']);
    expect(displaySpillCell(summary, 25, 4)?.value).toBe('2');
    expect(row(27)).toEqual(['0.894601', '#NUM!', '0.5']);
    expect(row(28)).toEqual(['0.632121']);
    expect(displaySpillCell(summary, 27, 4)?.value).toBe('0.632121');
    expect(row(1048575)).toEqual(['999', 'IM', '42', '1260', '56']);
    expect(row(1048576)).toEqual(['0.5', '0.880223', '0.23975', '0.77687', '4.5', '1.166667', '4', '12', '0.5', '6', '8+3j', '211106232532992', 'FFFFFFFFFA', '135', '120', '1099511627776', '6.5', '1048577', '225.25']);
    expect(summary.rows[0].cells[3].valueType).toBe('text');
    expect(summary.rows[1].cells[2].valueType).toBe('error');
  });

  it('resolves sibling references against the individual cached workbook copy', async () => {
    const original = await loadXlsxWorkbook(await createFormulaWorkbook());
    const copy = clonePreviewWorkbook(original);
    copy.sheets[2].rows[0].cells[0].value = '99';
    expect(resolveCellValue(copy.sheets[0], copy.sheets[0].rows[0].cells[0])).toBe('100');
    expect(resolveCellValue(original.sheets[0], original.sheets[0].rows[0].cells[0])).toBe('10');
  });

  it('bounds dependency recursion without caching failures in uncalculated dependencies', () => {
    const { model, result } = sheet(Array(75).fill(''), 'A1');
    model.rows.forEach((row, i) => Object.assign(row.cells[0], {
      formula: i === model.rows.length - 1 ? '1' : 'A' + (i + 2) + '+1',
      needsCalculation: true
    }));
    expect(resolveCellValue(model, result)).toBe('=A1');
    expect(model.rows[50].cells[0].needsCalculation).toBe(true);
    expect(resolveCellValue(model, model.rows[50].cells[0])).toBe('25');
  });
});
