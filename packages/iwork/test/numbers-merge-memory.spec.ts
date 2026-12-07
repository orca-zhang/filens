// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { collectSlideFontLoadingReferences } from '@filens/core/presentation-support';
import { loadIwork } from '../src/parser/load-iwork';
import { indexArchivePackage } from '../src/parser/archive';
import { buildNumbersSheetAt } from '../src/parser/semantic';
import { createNumbersCustomFormatReader } from '../src/parser/custom-formats';
import { createDecimalFormatter } from '../src/parser/decimal-format';
import { buildTableItem } from '../src/parser/table';
import { blankCellPaint } from '../src/table-paint';
import { cellStrokeBorders } from '../src/table-strokes';
import {
  createLargeMergedNumbersArchive, createModernNumbersArchive, createNumbersMediaArchive, createNumbersTableTitlesArchive,
  createNumbersTextTemplatesArchive, createWideSparseNumbersArchive,
  numbersEnglishGreece, numbersEnglishTurkey, numbersFrenchCalendar, numbersPersian
} from './fixtures/numbers-archive.mjs';

it('reads Numbers table titles and rich captions with independent visibility and styling', async () => {
  const document = await loadIwork(await createNumbersTableTitlesArchive());
  if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
  const [overview, inventory] = document.sheets;
  const [visible, hidden] = overview.tables.map(({ item }) => item);
  expect(visible.caption).toMatchObject({
    height: 38, border: { width: 2, color: '#336699' },
    textFrame: { verticalAlign: 'middle', padding: { top: 3, right: 7, bottom: 5, left: 9 },
      paragraphs: [{ align: 'center', runs: [{ text: 'Quarterly plan', fontFamily: 'Georgia', fontSize: 18, italic: true, color: '#336699' }] }] }
  });
  expect(hidden.name).toBe('Hidden heading');
  expect(hidden.caption).toBeUndefined();
  expect(hidden.captionBelow).toBeUndefined();
  expect(visible.captionBelow).toMatchObject({ padding: { top: 2, right: 6, bottom: 4, left: 8 },
    paragraphs: [
      { align: 'center', runs: [{ text: 'Verified', bold: true, fontFamily: 'Verdana', fontSize: 14, color: '#336699' }, { text: ' totals' }] },
      { align: 'center', runs: [{ text: 'Published in December' }] }
    ] });
  const single = inventory.tables[0].item;
  expect(single.caption?.textFrame.paragraphs[0].runs[0].text).toBe('Warehouse stock');
  expect(single.captionBelow).toBeUndefined();
  expect(collectSlideFontLoadingReferences([{ items: [visible, hidden, single] }])).toEqual(expect.arrayContaining([
    expect.objectContaining({ fontFamily: 'Georgia', fontStyle: 'italic', text: 'Quarterly planWarehouse stock' }),
    expect.objectContaining({ fontFamily: 'Verdana', text: 'Verified' })
  ]));
});

describe('Numbers merge parsing memory', () => {
  it('keeps repeated rich and multiline cell models independent across template eviction', async () => {
    const doc = await loadIwork(await createNumbersTextTemplatesArchive());
    if (doc.kind !== 'numbers') throw new Error('Expected Numbers document');
    const { cells } = doc.sheets[0].tables[0].item;
    const frameAt = (row: number, column: number) => cells.find(cell => cell.row === row && cell.column === column)!.textFrame;
    for (const [column, label] of ['Plain', 'Rich'].entries()) {
      const first = frameAt(0, column), nearby = frameAt(1, column), last = frameAt(299, column);
      expect(nearby).toEqual(first);
      expect(last).toEqual(first);
      expect(first.paragraphs).toHaveLength(8);
      first.paragraphs[0].runs[0].text = 'Edited first cell';
      expect(nearby.paragraphs[0].runs[0].text).toContain(`${label} 1 – note 1.`);
      nearby.paragraphs[0].runs[0].text = 'Edited nearby cell';
      expect(last.paragraphs[0].runs[0].text).toContain(`${label} 1 – note 1.`);
    }
  });

  it('reads authored border layers and keeps full-axis stroke runs sparse', async () => {
    const document = await loadIwork(await createLargeMergedNumbersArchive({ customStrokes: true }));
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    const { archive } = document;
    const table = document.sheets[0].tables[0].item;
    expect(archive.records['20'].typeName).toBe('TST.StrokeSidecarArchive');
    expect(archive.records['21'].typeName).toBe('TST.StrokeLayerArchive');
    expect(table.cells).toHaveLength(3);
    expect(table.cells[0]).toMatchObject({ row: 0, column: 0, rowSpan: 99999, colSpan: 1024 });
    expect(table.cells[1].isMergedContinuation).toBe(true);
    expect(document.warnings).toEqual([]);
    const strokes = structuredClone(table.strokeEdges)!;
    expect(strokes.horizontal[0].map(({ start, end, line }) => [start, end, line.color, line.width])).toEqual([
      [0, 1, '#112299', 3], [1, 4, '#008844', 4], [4, 5, '#112299', 3], [5, 7, 'transparent', 0], [7, 1024, '#112299', 3]
    ]);
    expect(strokes.vertical[1024]).toMatchObject([{ start: 0, end: 99999, line: { color: '#995511' } }]);
    expect(cellStrokeBorders(strokes, 99998, 1022)?.bottom).toMatchObject({ color: '#aa2233', width: 4 });
    expect(cellStrokeBorders(strokes, 99999, 1022)?.top).toMatchObject({ color: '#aa2233', width: 4 });
    expect(table.cells.at(-1)?.borders?.top).toMatchObject({ color: '#552299', width: 5 });
  });

  it('reads MergeOwner ranges with an omitted end on a single row or column', async () => {
    const { archive } = await loadIwork(await createLargeMergedNumbersArchive({ rowCount: 1000, columnCount: 64, customStrokes: true }));
    const model = archive.records['4'].value as { mergeOwner: { formulaStore: { formulas: unknown[] } } };
    model.mergeOwner.formulaStore.formulas = [
      { absoluteRow: [{ rangeBegin: 20 }], absoluteColumn: [{ rangeBegin: 3, rangeEnd: 5 }] },
      { absoluteRow: [{ rangeBegin: 30, rangeEnd: 33 }], absoluteColumn: [{ rangeBegin: 8 }] }
    ].map(ASTColonTract => ({ formula: { ASTNodeArray: { ASTNode: [{ ASTColonTract }] } } }));
    const table = buildTableItem(archive, { tableModel: { identifier: 4 } },
      { x: 0, y: 0, width: 800, height: 600, rotation: 0, flipH: false, flipV: false }, 0)!;
    expect(table.cells.filter(cell => cell.rowSpan > 1 || cell.colSpan > 1)
      .map(cell => [cell.row, cell.column, cell.rowSpan, cell.colSpan])).toEqual([[20, 3, 1, 3], [30, 8, 4, 1]]);
    expect(archive.warnings).toEqual([]);
  });

  it('reads wide v5 offsets and legacy rows across tiles without filling sparse columns', async () => {
    const document = await loadIwork(await createWideSparseNumbersArchive({ rowCount: 512, frozenHeaders: true }));
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    const table = document.sheets[0].tables[0].item;
    expect(table.frozenPane).toEqual({ rows: 1, columns: 1 });
    expect([table.rows.length, table.columns.length, table.cells.length]).toEqual([512, 2048, 768]);
    const read = (cell: typeof table.cells[number]) => [cell.row, cell.column, cell.textFrame.paragraphs[0].runs[0].text];
    expect(table.cells.slice(0, 3).map(read)).toEqual([[0, 0, 'Row start'], [0, 2047, 'Modern edge'], [1, 2047, 'Legacy edge']]);
    expect(table.cells.slice(381, 387).map(read)).toEqual([
      [254, 0, 'Row start'], [254, 2047, 'Modern edge'], [255, 2047, 'Legacy edge'],
      [256, 0, 'Row start'], [256, 2047, 'Modern edge'], [257, 2047, 'Legacy edge']
    ]);
    expect(read(table.cells.at(-1)!)).toEqual([511, 2047, 'Legacy edge']);
    expect(document.warnings).toEqual([]);
  });

  it('shares private wide-tile bytes and keeps public and sensitive row buffers independent', async () => {
    const bytes = await createWideSparseNumbersArchive({ rowCount: 258, frozenHeaders: true, overview: true });
    const [shared, standard, sensitive] = await Promise.all([
      indexArchivePackage(bytes, 'auto', { reuseNumbersTileBytes: true }),
      indexArchivePackage(bytes, 'numbers'),
      indexArchivePackage(bytes, 'auto', { reuseNumbersTileBytes: true, sensitive: true })
    ]);
    const offsets = ({ archive }: typeof shared, tileId: string) => {
      const tile = archive.records[tileId].value as {
        rowInfos: [{ cellOffsets: Uint8Array }, { cellOffsetsPreBnc: Uint8Array }]
      };
      return [tile.rowInfos[0].cellOffsets, tile.rowInfos[1].cellOffsetsPreBnc];
    };
    const [modern, legacy] = offsets(shared, '6');
    expect(modern.buffer).toBe(legacy.buffer);
    expect(modern.byteOffset).not.toBe(legacy.byteOffset);
    expect(offsets(standard, '6')).toEqual([modern, legacy]);
    expect(offsets(sensitive, '6')).toEqual([modern, legacy]);
    for (const file of [standard, sensitive]) {
      const [first, second] = offsets(file, '6');
      expect(first.buffer).not.toBe(second.buffer);
    }
    // The final two-row tile occupies only part of a frame.
    const [smallModern, smallLegacy] = offsets(shared, '7');
    expect(smallModern.buffer).not.toBe(smallLegacy.buffer);
    const sheet = ({ archive }: typeof shared) => buildNumbersSheetAt({ archive, media: {} }, 1);
    expect(sheet(shared)).toEqual(sheet(standard));
    expect(sheet(shared)).toEqual(sheet(sensitive));
  });

  it('returns the complete media catalog and every sheet through the public reader', async () => {
    const document = await loadIwork(await createNumbersMediaArchive());
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    expect(Object.values(document.media).map(asset => asset.path)).toEqual(['Data/First.svg', 'Data/Later.svg', 'Data/Blank.svg', 'Data/Unused.svg']);
    expect(new TextDecoder().decode(document.media['104'].data)).toContain('numbers-unreferenced-image');
    expect(document.sheets.map(sheet => sheet.loaded)).toEqual([true, true, true]);
  });

  it('rounds v5 decimals, currency and scaled percentages from the saved coefficient', async () => {
    const document = await loadIwork(await createModernNumbersArchive({ decimalPrecision: true }));
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    const cells = document.sheets[0].tables[0].item.cells;
    const text = (cell: typeof cells[number]) => cell.textFrame.paragraphs[0].runs.map(run => run.text).join('');
    expect(cells.filter(cell => cell.row === 7).map(text)).toEqual([
      '1.00', '1.01', '$ (1.00)', '1.00%', '1.00%', '9,007,199,254,740,993.00',
      'CHF\u00a01.01 paid', '5% of 1.3%'
    ]);
    expect(cells.filter(cell => cell.row === 8).map(text)).toEqual([
      '1.00E+01', '1.23456789012345678901E+00', '-1 1/4', '9007199254740993 1/8',
      '20000000000001', '-0001', '1 1/4', '1E-400'
    ]);
    expect(text(cells.at(-2)!)).toBe('5FFFFFFFFFFFFF');
    expect(text(cells.at(-1)!)).toBe('€9007199254740994.00');
  });

  it('loads typed values and saved formats through wide row offsets', async () => {
    const document = await loadIwork(await createModernNumbersArchive());
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    const table = document.sheets[0].tables[0].item;
    const text = (cell: typeof table.cells[number]) => cell.textFrame.paragraphs[0].runs.map(run => run.text).join('');
    expect([table.rows.length, table.columns.length, table.cells.length]).toEqual([100_000, 2048, 2110]);
    expect(table.cells.filter(cell => cell.row === 0).map(cell => [cell.column, text(cell)])).toEqual([
      [0, '-12.50%'], [1, '1999-12-31 23:59:59'], [2, '36:00:00'], [3, 'Available'],
      [4, 'Modern text'], [5, '€123.45'], [6, '#ERROR!'], [8, '1e-10']
    ]);
    expect(table.cells.filter(cell => cell.row === 1).map(text)).toEqual([
      '36:00', '-1h 1m 1s 125ms', '0 days', '01:01.001', '2 weeks 3 days', '0.001 s', '36:00'
    ]);
    expect(table.cells.filter(cell => cell.row === 2).map(text)).toEqual([
      '-1.23E-05', '3 16/113', '-1 2/4', 'FFFFFF01', '-00FF', '0', '0E+00', '1.23E+03'
    ]);
    const decimals = table.cells.filter(cell => cell.row === 3);
    expect(decimals.map(text)).toEqual([
      '3', '(123,456.79)', '12.35%', '12.35%', '£(9,876,543.22)', '$ (1,234.56)', '0', '3'
    ]);
    expect(decimals[2].textFrame.paragraphs[0].runs[0].color).toBe('#ff0000');
    expect(decimals[3].textFrame.paragraphs[0].runs[0].color).not.toBe('#ff0000');
    expect(decimals[4].textFrame.paragraphs[0].runs[0].color).toBe('#ff0000');
    expect(decimals[5].textFrame.accounting).toBe(true);
    expect(decimals[5].textFrame.paragraphs[0].runs.map(run => run.text)).toEqual(['$ ', '(1,234.56)']);
    expect(table.cells.filter(cell => cell.row === 4).map(text)).toEqual([
      'Thursday, 29 February 2024 1:04:05.12345 PM AD', 'Sun5172026AD', 'Epoch 2001/01/01 24:00 0',
      '1372143', 'Friday, 31 December 1999 11:59:59.00000 PM AD'
    ]);
    const custom = table.cells.filter(cell => cell.row === 5);
    expect(custom.map(text)).toEqual([
      'Zero or below 1,234.56', 'Zero or below 0', 'Ref 007%: 1,234.56', 'Tag [A&B]', 'Tag [Styled text]',
      'CHF\u00a042.45 paid', '5% of 12.5%', '2 1/4', '1.23E-05', '-    42.12', 'Zero or below 2.5'
    ]);
    expect(custom[4].textFrame.paragraphs[0].runs.map(({ text, bold }) => [text, bold])).toEqual([
      ['Tag [', true], ['Styled', true], [' text', false], [']', false]
    ]);
    const controls = table.cells.filter(cell => cell.row === 6);
    expect(controls.map(text)).toEqual(['☐', '☑', '', '★★★', '★★★★★', '☐', '★★']);
    expect(controls.map(cell => cell.textFrame.control)).toEqual([
      { kind: 'checkbox', checked: false }, { kind: 'checkbox', checked: true },
      { kind: 'rating', stars: 0 }, { kind: 'rating', stars: 3 }, { kind: 'rating', stars: 5 },
      { kind: 'checkbox', checked: false }, { kind: 'rating', stars: 2 }
    ]);
    expect(table.cells[0].fill).toMatchObject({ color: '#00ff00' });
    const popupRow = table.cells.filter(cell => cell.row === 99_998);
    expect(popupRow.map(text)).toEqual(['#ERROR!', '#ERROR!', 'Modern text', '  Draft  ', '€1,200.00', '2001-01-01', 'Open', '']);
    expect(popupRow[0].textFrame.errorFormula).toBe('IF(A1<3, "<Example>", "No"))');
    expect(popupRow[1].textFrame.errorFormula).toBeUndefined();
    const last = table.cells.at(-1)!;
    expect([last.row, last.column, text(last)]).toEqual([99_999, 2047, '€42.50']);
    expect(text(table.cells.at(-2)!)).toBe('1 day 1 hour');
    expect(text(table.cells.at(-3)!)).toBe('1.00E+01');
    expect(text(table.cells.at(-5)!)).toBe('Epoch 2001/01/01 24:00 0');
    expect(text(table.cells.at(-6)!)).toBe('Zero or below 1,234.56');
  });

  it.each([
    [numbersFrenchCalendar, ['2021-01-01 week 2020-W53-5', '2020-12-31 week 2020-W53-4', '2021-01-04 week 2021-W01-1']],
    [{ locale: 'en_US' }, ['2021-01-01 week 2021-W01-6', '2020-12-31 week 2021-W01-5', '2021-01-04 week 2021-W02-2']]
  ] as const)('uses locale week-years and Numbers weekday numbers ($locale)', async (formatting, expected) => {
    const document = await loadIwork(await createModernNumbersArchive({ ...formatting, calendarTokens: true }));
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    const { cells } = document.sheets[0].tables[0].item;
    const row = cells.filter(cell => cell.row === 9).map(cell => cell.textFrame.paragraphs[0].runs[0].text);
    expect(row.slice(0, 3)).toEqual(expected);
    expect(row[5]).toBe(expected[0]);
    expect(cells.at(-1)?.textFrame.paragraphs[0].runs[0].text).toBe(expected[0]);
  });

  it('prefers archived contextual and standalone calendar labels', async () => {
    const document = await loadIwork(await createModernNumbersArchive({ ...numbersFrenchCalendar, calendarTokens: true,
      formattingSymbols: {
        ...numbersFrenchCalendar.formattingSymbols,
        standaloneShortWeekdays: ['', '', '', '', '', 'vend.'],
        standaloneShortQuarters: ['', '2T'], standaloneQuarters: ['', 'Trimestre deux']
      }
    }));
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    const row = document.sheets[0].tables[0].item.cells.filter(cell => cell.row === 9);
    expect(row.slice(3, 5).map(cell => cell.textFrame.paragraphs[0].runs[0].text)).toEqual([
      '2020 20 2021 day 5 05 5 5 ven. vendredi V vend. vendredi V',
      '2 02 T2 2e trimestre 2 2 02 2T Trimestre deux 2'
    ]);
  });

  it('uses the saved locale and symbols for durations, percentages and currency', async () => {
    const document = await loadIwork(await createModernNumbersArchive({ locale: 'fr_FR', formattingSymbols: {
      currencyGroupingSeparator: '\u00a0', currencySymbols: [{ code: 'GBP', symbol: 'GBP£' }, { code: 'CHF', symbol: 'Fr.' }],
      months: ['janvier', 'février (source)'], pmSymbol: 'après-midi'
    } }));
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    const row = document.sheets[0].tables[0].item.cells.filter(cell => cell.row === 1);
    const text = (column: number) => row[column].textFrame.paragraphs[0].runs.map(run => run.text).join('').replace(/\s/g, ' ');
    expect(text(2)).toBe('0 jour');
    expect(text(3)).toBe('01:01,001');
    expect(text(4)).toBe('2 semaines 3 jours');
    const amounts = document.sheets[0].tables[0].item.cells.filter(cell => cell.row === 3);
    const formatted = (column: number) => amounts[column].textFrame.paragraphs[0].runs.map(run => run.text).join('');
    expect(formatted(1)).toBe('(123\u202f456,79)');
    expect(formatted(2)).toBe('12,35\u00a0%');
    expect(formatted(4)).toBe('(9\u00a0876\u00a0543,22)\u00a0GBP£');
    const dates = document.sheets[0].tables[0].item.cells.filter(cell => cell.row === 4);
    const dateText = (column: number) => dates[column].textFrame.paragraphs[0].runs.map(run => run.text).join('');
    expect(dateText(0)).toContain('jeudi, 29 février (source) 2024 1:04:05.12345 après-midi');
    expect(dateText(3)).toBe('1372023');
    const customs = document.sheets[0].tables[0].item.cells.filter(cell => cell.row === 5);
    expect(customs[2].textFrame.paragraphs[0].runs[0].text).toBe('Ref 007%: 1\u202f234,56');
    expect(customs[5].textFrame.paragraphs[0].runs[0].text).toBe('Fr.\u00a042,45 paid');
    const popupCurrency = document.sheets[0].tables[0].item.cells.find(cell => cell.row === 99_998 && cell.column === 4);
    expect(popupCurrency?.textFrame.paragraphs[0].runs[0].text).toBe('1\u00a0200,00\u00a0€');
  });

  it.each([
    [numbersEnglishGreece, [[0, 5, ['123,45\u00a0€']], [3, 5, ['(1.234,56) ', 'US$']], [99_998, 4, ['1.200,00\u00a0€']],
      [99_999, 2047, ['42,50\u00a0€']]]],
    [numbersEnglishTurkey, [[0, 0, ['-%12,50']], [3, 2, ['%12,35']], [3, 3, ['%12,35']]]],
    [{ locale: 'en_GB', formattingSymbols: { currencyPattern: '¤#,##0.00', currencySymbols: [{ code: 'EUR', symbol: 'EUR' }] } },
      [[0, 5, ['EUR\u00a0123.45']]]]
  ] as const)('places saved currency and percent symbols in $locale', async (options, values) => {
    const document = await loadIwork(await createModernNumbersArchive(options));
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    const { cells } = document.sheets[0].tables[0].item;
    for (const [row, column, runs] of values) {
      const cell = cells.find(cell => cell.row === row && cell.column === column);
      expect(cell?.textFrame.paragraphs[0].runs.map(run => run.text)).toEqual(runs);
    }
  });

  it('preserves saved and locale-derived signs in unit patterns', () => {
    const pounds = { formatType: 257, currencyCode: 'GBP', decimalPlaces: 2 };
    const francs = { ...pounds, currencyCode: 'CHF' };
    const percent = { formatType: 258, decimalPlaces: 2 };
    const savedPounds = createDecimalFormatter({ locale: 'en_GB', symbols: { currencyPattern: '¤#,##0.00' } });
    expect(savedPounds(-302.7, pounds, '-30270e-2')?.text).toBe('-£302.70');
    expect(savedPounds(42.5, { ...pounds, usesPlusSign: true })?.text).toBe('+£42.50');
    expect(savedPounds(-0.004, pounds, '-4e-3')?.text).toBe('£0.00');
    expect(savedPounds(-42.5, { ...pounds, negativeStyle: 1 })).toMatchObject({ text: '£42.50', red: true });
    expect(savedPounds(-42.5, { ...pounds, useAccountingStyle: true })?.accounting).toEqual(['£ ', '(42.50)']);
    const savedFrancs = createDecimalFormatter({ locale: 'en_GB', symbols: { currencyPattern: '¤\u00a0#,##0.00;¤-#,##0.00' } });
    expect(savedFrancs(-302.7, francs)?.text).toBe('CHF-302.70');
    expect(createDecimalFormatter({ locale: 'de_CH' })(-302.7, francs)?.text).toBe('CHF-302.70');
    expect(createDecimalFormatter({ locale: 'en_GB' })(-302.7, pounds)?.text).toBe('-£302.70');
    const savedHebrew = createDecimalFormatter({ locale: 'he_IL', symbols: {
      currencyPattern: '\u200f#,##0.00\u00a0\u200f¤;\u200f-#,##0.00\u00a0\u200f¤', minusSign: '\u200e-'
    } });
    expect(savedHebrew(-302.7, { ...pounds, currencyCode: 'ILS' })?.text).toBe('\u200f\u200e-302.70\u00a0\u200f₪');
    const savedPercent = createDecimalFormatter({ locale: 'en_GB', symbols: {
      percentPattern: '#,##0%;#,##0%-', minusSign: '−'
    } });
    expect(savedPercent(-0.125, percent)?.text).toBe('12.50%−');
  });

  it('formats rounded zero for saved parenthesis and accounting styles', () => {
    const format = createDecimalFormatter({ locale: 'en_GB', symbols: {
      currencyPattern: '¤#,##0.00', currencySymbols: [{ code: 'USD', symbol: 'US$' }]
    } });
    const number = { formatType: 256, decimalPlaces: 4, negativeStyle: 2 };
    const percent = { formatType: 258, decimalPlaces: 2, negativeStyle: 2 };
    const pounds = { formatType: 257, currencyCode: 'GBP', decimalPlaces: 2, negativeStyle: 2 };
    const accounting = { ...pounds, currencyCode: 'USD', negativeStyle: 0, useAccountingStyle: true };
    expect(format(0, number)?.text).toBe('0');
    expect(format(-0.00001, percent, '-1e-5')?.text).toBe('(0%)');
    expect(format(0.004, pounds, '4e-3')?.text).toBe('£0');
    expect(format(-0.004, pounds, '-4e-3')?.text).toBe('£(0)');
    expect(format(0.005, pounds, '5e-3')?.text).toBe('£0.01');
    expect(format(0, { ...pounds, negativeStyle: 3 })?.text).toBe('£0.00');
    expect(format(0.004, accounting)?.accounting).toEqual(['US$ ', '0']);
    expect(format(-0.004, accounting)?.accounting).toEqual(['US$ ', '()']);
    expect(format(-0.005, accounting)?.accounting).toEqual(['US$ ', '(0.01)']);
    expect(createDecimalFormatter(numbersPersian)(0, number)?.text).toBe('۰');
  });

  it('resolves Numbers automatic alignment by saved result type without changing the shared style', async () => {
    const document = await loadIwork(await createModernNumbersArchive({ automaticAlignment: true }));
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    const { cells } = document.sheets[0].tables[0].item;
    const paragraph = (row: number, column: number) => cells.find(
      cell => cell.row === row && cell.column === column)?.textFrame.paragraphs[0];
    for (const [row, column] of [[0, 1], [0, 2], [0, 5], [1, 6], [4, 4], [99_999, 2047]]) {
      expect(paragraph(row, column)?.align).toBe('right');
    }
    expect(paragraph(0, 0)?.align).toBe('center');
    expect(paragraph(0, 3)?.align).toBe('left');
    expect(paragraph(0, 9)).toMatchObject({ align: 'left', runs: [{ text: '123' }] });
    expect(paragraph(99_998, 3)).toMatchObject({ align: 'left', runs: [{ text: '  Draft  ' }] });
    expect(paragraph(5, 4)?.align).toBe('center');
  });

  it.each([
    [numbersEnglishTurkey, ['-1,23E-05', '1,23E+03', '0E+00', '1,23E-05', '1,00E+01']],
    [{ locale: 'fr_FR' }, ['-1,23E-05', '1,23E+03', '0E+00', '1,23E-05', '1,00E+01']],
    [numbersPersian, ['\u200e−۱٫۲۳×۱۰^\u200e−۰۵', '۱٫۲۳×۱۰^\u200e+۰۳', '۰×۱۰^\u200e+۰۰',
      '۱٫۲۳×۱۰^\u200e−۰۵', '۱٫۰۰×۱۰^\u200e+۰۱']],
    [{ ...numbersPersian, locale: 'en_US' }, ['\u200e−۱٫۲۳×۱۰^\u200e−۰۵', '۱٫۲۳×۱۰^\u200e+۰۳', '۰×۱۰^\u200e+۰۰',
      '۱٫۲۳×۱۰^\u200e−۰۵', '۱٫۰۰×۱۰^\u200e+۰۱']]
  ] as const)('localizes built-in and custom scientific notation for $locale', async (options, expected) => {
    const document = await loadIwork(await createModernNumbersArchive(options));
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    const { cells } = document.sheets[0].tables[0].item;
    const values = [[2, 0], [2, 7], [2, 6], [5, 8], [99_999, 2045]].map(([row, column]) =>
      cells.find(cell => cell.row === row && cell.column === column)?.textFrame.paragraphs[0].runs[0].text);
    expect(values).toEqual(expected);
  });

  it('preserves a quoted literal and the absence of a positive exponent sign in a custom scientific format', () => {
    const readFormat = createNumbersCustomFormatReader(numbersPersian);
    const format = readFormat({ formatType: 270, customFormat: { defaultFormat: {
      formatType: 270, customFormatString: "'E10: '0.00E00"
    } } });
    expect(format?.number?.(12345)).toBe('E10: ۱٫۲۳×۱۰^۰۴');
    expect(format?.number?.(-0.000012345)).toBe('\u200e−E10: ۱٫۲۳×۱۰^\u200e−۰۵');
  });

  it('keeps inherited blank-cell paint sparse and matches stored styling defaults', async () => {
    const doc = await loadIwork(await createLargeMergedNumbersArchive({ styledBlanks: true }));
    if (doc.kind !== 'numbers') throw new Error('Expected Numbers document');
    const table = doc.sheets[0].tables[0].item;
    expect([table.rows.length, table.columns.length, table.cells.length]).toEqual([100_000, 1024, 3]);
    const styles = structuredClone(table.blankCellStyles)!;
    expect(Object.keys(styles.rows)).toEqual(['4']);
    expect(Object.keys(styles.columns)).toEqual(['4']);
    const paint = (row: number, col: number) => blankCellPaint(styles, row, col);
    expect(paint(0, 2)).toMatchObject({ fill: { color: '#99ccff' }, borders: { bottom: { color: '#336699', width: 3 } } });
    expect(paint(0, 2)).toMatchObject({ fill: table.cells[0].fill, borders: table.cells[0].borders });
    expect(paint(2, 0).fill).toMatchObject({ color: '#ffcc66' });
    expect(paint(2, 2)).toMatchObject({ fill: { color: '#ccddff' }, borders: { bottom: { color: '#334455', width: 2 } } });
    expect(paint(2, 2).borders?.right).toBeUndefined();
    expect(paint(3, 2).fill.type).toBe('none');
    expect(paint(4, 4).fill).toMatchObject({ color: '#ffccdd' });
    expect(paint(3, 4)).toMatchObject({ fill: { color: '#cceecc' }, borders: { right: { color: '#993366', width: 1 } } });
    expect(paint(99_999, 1022)).toMatchObject({ fill: { color: '#ccffcc' }, borders: { top: { color: '#006633', width: 4 } } });
    expect(table.cells.at(-1)?.fill).toMatchObject({ color: '#ffe666' });
  });

  it('preserves the paint of a dimensioned table without any tile records', async () => {
    const { archive } = await loadIwork(await createLargeMergedNumbersArchive({ rowCount: 1024, columnCount: 32, styledBlanks: true }));
    const model = archive.records['4'].value as { numberOfRows: number; baseDataStore: { tiles?: unknown; mergeRegionMap?: unknown } };
    delete model.baseDataStore.tiles;
    delete model.baseDataStore.mergeRegionMap;
    const build = () => buildTableItem(archive, { tableModel: { identifier: 4 } },
      { x: 0, y: 0, width: 800, height: 600, rotation: 0, flipH: false, flipV: false }, 0);
    const table = build()!;
    expect([table.rows.length, table.columns.length, table.cells.length]).toEqual([1024, 32, 0]);
    expect(blankCellPaint(table.blankCellStyles!, 1023, 31).fill).toMatchObject({ color: '#ccffcc' });
    model.numberOfRows = 0xffffffff;
    expect(build()).toBeUndefined();
  });
  it.each([false, true])('keeps a 100000 × 1024 merged archive sparse (empty anchor: %s)', async emptyAnchor => {
    const bytes = await createLargeMergedNumbersArchive({ emptyAnchor });
    const document = await loadIwork(bytes);
    if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
    const table = document.sheets[0].tables[0].item;
    expect([table.rows.length, table.columns.length, table.cells.length]).toEqual([100_000, 1024, 3]);
    expect(table.cells.map(cell => [cell.row, cell.column, cell.rowSpan, cell.colSpan, cell.isMergedContinuation]))
      .toEqual([[0, 0, 99_999, 1024, false], [50_000, 512, 1, 1, true], [99_999, 1023, 1, 1, false]]);
    const text = table.cells.map(cell => cell.textFrame.paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\n'));
    expect(text).toEqual([emptyAnchor ? '' : 'Large merge origin', 'Stored covered value', 'Last sparse cell']);
    expect(document.warnings).toEqual([]);
  });

  it('bounds malformed ranges and reflects source merge edits when rebuilding', async () => {
    const document = await loadIwork(await createLargeMergedNumbersArchive({ rowCount: 1000, columnCount: 64 }));
    const archive = document.archive;
    const map = archive.records['7'].value as { cellRange: Array<{ origin: unknown; size: unknown }> };
    map.cellRange.push(...[
      { origin: { row: -1, column: 0 }, size: { numRows: 2, numColumns: 2 } },
      { origin: { row: .5, column: 0 }, size: { numRows: 2, numColumns: 2 } },
      { origin: { row: 0, column: 0 }, size: { numRows: 2000, numColumns: 64 } },
      { origin: { row: 0, column: 0 }, size: { numRows: 1, numColumns: 65 } }
    ]);
    const build = () => buildTableItem(archive, { tableModel: { identifier: 4 } },
      { x: 0, y: 0, width: 800, height: 600, rotation: 0, flipH: false, flipV: false }, 0)!;
    expect(build().cells).toHaveLength(3);
    expect(archive.warnings).toContain('Ignored 4 invalid table merge range(s).');
    map.cellRange = [{ origin: { row: 100, column: 4 }, size: { numRows: 800, numColumns: 2 } }];
    const table = build(), blank = table.cells.find(cell => cell.row === 100 && cell.column === 4)!;
    expect([blank.rowSpan, blank.colSpan, blank.isMergedContinuation]).toEqual([800, 2, false]);
    expect(table.cells[0].rowSpan).toBe(1);
    expect(table.cells.find(cell => cell.row === 500)?.isMergedContinuation).toBe(false);
  });

  it('queries overlapping, adjacent and expired coverage without losing stored boundary cells', async () => {
    const doc = await loadIwork(await createLargeMergedNumbersArchive({ rowCount: 1000, columnCount: 64 }));
    const archive = doc.archive;
    (archive.records['7'].value as any).cellRange = [[50, 4, 800, 5], [100, 7, 800, 5], [100, 20, 100, 2], [999, 60, 1, 4]]
      .map(([row, column, numRows, numColumns]) => ({ origin: { row, column }, size: { numRows, numColumns } }));
    const rowInfo = (archive.records['8'].value as any).rowInfos[0];
    for (const column of [3, 4, 6, 7, 11, 12, 19, 20, 21, 22]) {
      const offsets = new Uint8Array(128); offsets.fill(255); new DataView(offsets.buffer).setUint16(column * 2, 0, true);
      rowInfo.cellOffsets = offsets;
      const table = buildTableItem(archive, { tableModel: { identifier: 4 } },
        { x: 0, y: 0, width: 800, height: 600, rotation: 0, flipH: false, flipV: false }, 0)!;
      const cell = table.cells.find(cell => cell.row === 500 && cell.column === column)!;
      expect(cell.isMergedContinuation, `column ${column}`).toBe(column >= 4 && column < 12);
      expect(cell.textFrame.paragraphs[0].runs[0].text).toBe('Stored covered value');
      expect(table.cells.find(cell => cell.row === 999 && cell.column === 63)?.isMergedContinuation).toBe(true);
    }
  });
});
