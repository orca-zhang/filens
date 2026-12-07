import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { openZipArchive } from '@filens/core';
import { registerSavedWorksheet, registerWorkbookFormulas, type SavedWorksheetValues } from '../src/cell-value';
import { formulaClock } from '../src/formula-clock';
import { loadXlsxWorkbook } from '../src/parser';
import type { ParsedSparkline } from '../src/sparkline-data';
import { createSparklinePainter } from '../src/sparklines';
import { createSheetTable } from '../src/table';
import type { ParsedCell, ParsedSheet } from '../src/types';
import { createWorkbookFixture } from './fixtures/workbook.mjs';

it('paints saved sparkline groups, including references to a later worksheet and sparse destinations', async () => {
  const zip = await JSZip.loadAsync(await createWorkbookFixture());
  const workbook = await zip.file('xl/workbook.xml')!.async('string');
  zip.file('xl/workbook.xml', workbook.replace('Second', 'Values ! O&apos;Neil'));
  const source = "'Values ! O''Neil'!$A$1:$G$1";
  const entry = (location: string, range = source) =>
    `<e:sparkline><m:f>${range}</m:f><m:sqref>${location}</m:sqref></e:sparkline>`;
  const group = (settings: string, charts: string, styles = '') =>
    `<e:sparklineGroup ${settings}><e:colorSeries rgb="FF123456"/>${styles}<e:sparklines>${charts}</e:sparklines></e:sparklineGroup>`;
  zip.file('xl/worksheets/sheet1.xml', '<worksheet xmlns:e="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"'
    + ' xmlns:m="http://schemas.microsoft.com/office/excel/2006/main"><sheetFormatPr zeroHeight="1"/>'
    + '<sheetData><row r="1"><c r="A1"><v>8</v></c></row></sheetData>'
    + '<extLst><ext uri="{05C60535-1F16-4FD2-B633-F4F36F0B64E0}"><e:sparklineGroups>'
    + group('displayEmptyCellsAs="gap" negative="1"', entry('B1'), '<e:colorNegative rgb="FFFF0000"/>')
    + group('displayEmptyCellsAs="span" displayHidden="1" rightToLeft="1"', entry('D1') + entry('C1'))
    + group('type="column" minAxisType="custom" manualMin="-4" maxAxisType="group" displayXAxis="1"',
      entry('D1') + entry('E1', "'Values ! O''Neil'!G2"))
    + group('type="stacked"', entry('F1', "'Values ! O''Neil'!A1") + entry('F1'))
    + group('dateAxis="1"', entry('G1'), "<m:f>'Values ! O''Neil'!A2:G2</m:f>")
    + group('displayHidden="1"', entry('XFD1048576', 'A1:A1048576') + entry('B262145', 'A1') + entry('B2', '[1]External!A1'))
    + '</e:sparklineGroups></ext></extLst></worksheet>');
  zip.file('xl/worksheets/sheet2.xml', '<worksheet><cols><col min="2" max="2" hidden="1"/></cols><sheetData>'
    + '<row r="1"><c r="A1"><v>2</v></c><c r="B1"><v>99</v></c><c r="D1"><v>-1</v></c>'
    + '<c r="E1"><f>2*3</f></c><c r="F1" t="e"><v>#N/A</v></c><c r="G1"><v>4</v></c></row>'
    + '<row r="2"><c r="A2"><v>11</v></c><c r="D2"><v>1</v></c><c r="E2"><v>7</v></c><c r="G2"><v>21</v></c></row>'
    + '</sheetData></worksheet>');
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const { sheets: [sheet, values] } = await loadXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries: await openZipArchive(bytes) });
  expect(sheet.sparklines?.map(({ entries }) => entries.length)).toEqual([1, 2, 2, 2, 1, 2]);
  expect([sheet.rowCount, sheet.columnCount]).toEqual([1_048_576, 16_384]);
  expect(sheet.hiddenRows).toEqual([{ first: 2, last: 262_144 }, { first: 262_146, last: 1_048_575 }]);

  const pending: SavedWorksheetValues = { sheets: new Map([[sheet.name.toLowerCase(), sheet]]), waiting: new Set(), revision: 0 };
  expect(createSparklinePainter(sheet, pending)!(document, 1, 2)).toBeUndefined();
  expect(pending.waiting.has(values.name.toLowerCase())).toBe(true);
  expect(registerSavedWorksheet(pending, values)).toBe(true);
  expect(createSparklinePainter(sheet, pending)!(document, 1, 2)).toBeUndefined();

  const paint = createSparklinePainter(sheet)!;
  const charts = Array.from({ length: 6 }, (_, index) => paint(document, 1, index + 2)!);
  const path = (svg: SVGSVGElement, color: string) => svg.querySelector(`[stroke="${color}"],[fill="${color}"]`)?.getAttribute('d') ?? '';
  expect(path(charts[0], '#123456').match(/[ML]/g)).toEqual(['M', 'M', 'L', 'M']);
  expect(path(charts[0], '#FF0000')).toMatch(/^M.*h0$/);
  expect(path(charts[1], '#123456')).toMatch(/^M91\.\d+ .*L77\.\d+/);
  expect(path(charts[1], '#123456').match(/[ML]/g)).toEqual(['M', 'L', 'L', 'L', 'L']);
  expect(charts[2].dataset.xlsxSparkline).toBe('column');
  expect(path(charts[2], '#123456').match(/Z/g)).toHaveLength(4);
  expect(path(charts[2], '#000000')).toContain('H100');
  const sharedBaseline = / ([\d.]+)V/.exec(path(charts[2], '#123456'))?.[1];
  expect(path(charts[3], '#123456')).toContain(` ${sharedBaseline}V`);
  expect(charts[4].dataset.xlsxSparkline).toBe('stacked');
  expect(path(charts[4], '#123456').match(/V8h/g)).toHaveLength(3);
  expect(path(charts[4], '#123456').match(/V92h/g)).toHaveLength(1);
  const dated = path(charts[5], '#123456');
  expect(dated.match(/[ML]/g)).toEqual(['M', 'L', 'L', 'L']);
  expect(dated).toMatch(/^M10 .*L34/);
  const sparse = path(paint(document, 1_048_576, 16_384)!, '#123456');
  expect(sparse.match(/[ML]/g)).toEqual(['M', 'L', 'L']);
  expect(path(paint(document, 262_145, 2)!, '#123456')).toBe('M50 50');
  expect(paint(document, 1, 1)).toBeUndefined();
  expect(paint(document, 262_145, 3)).toBeUndefined();
  const displayed = { ...sheet, rowCount: 1, columnCount: 7 };
  registerWorkbookFormulas({ sheets: [displayed, values], warnings: [] });
  expect(createSheetTable(displayed).querySelectorAll('svg[role="img"].xlsxv-sparkline')).toHaveLength(6);
});

it('preserves the last declaration across index blocks and the maximum packed address', () => {
  const source = { firstRow: 1, lastRow: 1, firstColumn: 1, lastColumn: 1 };
  const entries = new Array<ParsedSparkline>(2 ** 19).fill({ row: 1, column: 2, source });
  entries[0] = { row: 1, column: 1, source };
  entries[entries.length - 1] = { row: 1_048_576, column: 16_384, source };
  const group = {
    type: 'line', empty: 'gap', color: '#123456', weight: 0.75, points: {},
    displayHidden: true, rightToLeft: false, entries
  } as const;
  const sheet: ParsedSheet = {
    id: '1', name: 'Charts', rowCount: 1_048_576, columnCount: 16_384,
    rows: [{ index: 1, cells: [{ row: 1, column: 1, ref: 'A1', value: '2' }] }],
    sparklines: [group, { ...group, type: 'column', entries: [entries[0]] }]
  };
  const paint = createSparklinePainter(sheet)!;
  expect(paint(document, 1, 1)?.dataset.xlsxSparkline).toBe('column');
  expect(paint(document, 1, 2)?.dataset.xlsxSparkline).toBe('line');
  expect(paint(document, 1_048_576, 16_383)).toBeUndefined();
  expect(paint(document, 1_048_576, 16_384)?.dataset.xlsxSparkline).toBe('line');
});

it('shares group bounds across grid windows and invalidates them when a saved sheet or formula clock changes', () => {
  const cells: ParsedCell[] = [{ row: 1, column: 1, ref: 'A1', value: '2' }, { row: 1, column: 2, ref: 'B1', value: '4' }];
  const range = { firstRow: 1, lastRow: 1, firstColumn: 1, lastColumn: 2 };
  const sheet: ParsedSheet = {
    id: '1', name: 'Charts', rowCount: 2, columnCount: 3, rows: [{ index: 1, cells }],
    sparklines: [{
      type: 'line', empty: 'gap', minimum: 'group', maximum: 'group',
      color: '#123456', weight: 0.75, points: {}, displayHidden: true, rightToLeft: false,
      entries: [
        { row: 1, column: 3, source: range },
        { row: 2, column: 3, source: { ...range, lastColumn: 1, sheet: 'other' } }
      ]
    }]
  };
  let reads = 0;
  const otherCell: ParsedCell = { row: 1, column: 1, ref: 'A1', get value() { reads++; return '8'; } };
  const other: ParsedSheet = {
    id: '2', name: 'Other', rowCount: 1, columnCount: 1, rows: [{ index: 1, cells: [otherCell] }]
  };
  const paint = (saved?: SavedWorksheetValues) =>
    createSparklinePainter(sheet, saved)!(document, 1, 3)?.firstElementChild?.getAttribute('d');
  const saved: SavedWorksheetValues = { sheets: new Map([['charts', sheet]]), waiting: new Set(), revision: 0 };
  expect(paint(saved)).toMatch(/L74 8$/);
  expect(saved.waiting.has('other')).toBe(true);
  expect(registerSavedWorksheet(saved, other)).toBe(true);
  expect(paint(saved)).toMatch(/L74 64/);
  expect(paint(saved)).toMatch(/L74 64/);
  expect(reads).toBe(1);

  const timedSource: ParsedSheet = { ...other, rows: [{
    index: 1, cells: [{ row: 1, column: 1, ref: 'A1', value: '', formula: 'NOW()', needsCalculation: true }]
  }] };
  registerWorkbookFormulas({ sheets: [sheet, timedSource], warnings: [] });
  const clock = formulaClock(sheet);
  clock.time = Date.UTC(2000, 0, 1);
  const earlier = paint();
  expect(earlier).toBeDefined();
  expect(paint()).toBe(earlier);
  clock.time = Date.UTC(2030, 0, 1);
  expect(paint()).not.toBe(earlier);
});
