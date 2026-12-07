import { openZipArchive } from '@filens/core';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { conditionalFormattingWindow } from '../src/conditional-formatting';
import { createRangeValueReader } from '../src/conditional-range-values';
import { loadXlsxWorkbook, readXlsxWorkbook } from '../src/parser';
import type { ParsedSheet } from '../src/types';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import { createAttributeConditionalExtensionWorkbook, createConditionalBorderWorkbook, createConditionalExtensionWorkbook } from './fixtures/conditional-extension-workbook.mjs';
import { createConditionalVisualWorkbook, createFormulaThresholdWorkbook, createLinkedDataBarFallbackWorkbook } from './fixtures/conditional-visual-workbook.mjs';

const cellAt = (sheet: ParsedSheet, row: number, column: number) =>
  sheet.rows.find(entry => entry.index === row)?.cells.find(cell => cell.column === column);

describe('conditional visual rules', () => {
  it.each([false, true])('matches Office 2010 text, blank and error rules saved without formulas (streamed: %s)', async streamed => {
    const source = await createAttributeConditionalExtensionWorkbook({ streamed });
    const entries = new Map(await openZipArchive(source));
    const entry = entries.get('xl/worksheets/s1.xml')!;
    const read = vi.fn(entry.bytes.bind(entry));
    entries.set(entry.name, { ...entry, bytes: read, chunks: streamed ? entry.chunks : undefined });
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries: entries });
    expect(read).toHaveBeenCalledTimes(streamed ? 0 : 1);
    expect(workbook.warnings).toEqual(['Ignored 1 invalid conditional formatting rules in sheet Attribute Rules.']);
    const [sheet] = workbook.sheets;
    const saved = conditionalFormattingWindow(sheet, 1, 3, 1, 9, true)!;
    expect(saved(1, 7, cellAt(sheet, 1, 7))).toBeUndefined();
    const match = conditionalFormattingWindow(sheet, 1, 3, 1, 9)!;
    const at = (row: number, column: number) => match(row, column, cellAt(sheet, row, column))?.fill?.color;
    const highlighted = '#CCEEDD';
    expect(Array.from({ length: 9 }, (_, index) => at(1, index + 1))).toEqual([
      highlighted, undefined, highlighted, highlighted, highlighted, highlighted, highlighted, highlighted, undefined
    ]);
    expect(Array.from({ length: 9 }, (_, index) => at(2, index + 1))).toEqual([
      '#FFCCCC', highlighted, undefined, undefined, undefined, undefined, undefined, undefined, undefined
    ]);
    expect(at(3, 5)).toBe(highlighted);
    expect(at(1_048_576, 16_384)).toBe(highlighted);
  });

  it('evaluates saved local thresholds and keeps pending percentiles out of other range rules', () => {
    const ranges = [{ firstRow: 1, lastRow: 3, firstColumn: 1, lastColumn: 1 }];
    const parameter = { ref: 'B2', row: 2, column: 2, value: '=75', needsCalculation: true, formula: '75' };
    const sheet: ParsedSheet = {
      id: 'thresholds', name: 'Thresholds', rowCount: 3, columnCount: 2,
      rows: [
        { index: 1, cells: [{ ref: 'A1', row: 1, column: 1, value: '10' }, { ref: 'B1', row: 1, column: 2, value: '10' }] },
        { index: 2, cells: [{ ref: 'A2', row: 2, column: 1, value: '20' }, parameter] },
        { index: 3, cells: [{ ref: 'A3', row: 3, column: 1, value: '30' }, { ref: 'B3', row: 3, column: 2, value: '50' }] }
      ],
      conditionalRules: [
        { ranges, priority: 1, stopIfTrue: false, condition: { type: 'top10', rank: 2, bottom: false, percent: false }, style: { bold: true } },
        { ranges, priority: 2, stopIfTrue: false, condition: { type: 'colorScale', colors: ['#000000', '#FFFFFF'],
          thresholds: [{ type: 'formula', formula: '$B$1' }, { type: 'formula', formula: '$B$3' }] } },
        { ranges, priority: 3, stopIfTrue: false, condition: { type: 'iconSet',
          thresholds: [{ type: 'percentile', formula: '$B$2' }], inclusive: [true], icons: [null, null], showValue: true } },
        { ranges, priority: 4, stopIfTrue: false, condition: { type: 'expression', formula: 'TRUE' }, style: { italic: true } }
      ]
    };
    const cell = cellAt(sheet, 2, 1);
    const saved = conditionalFormattingWindow(sheet, 2, 2, 1, 1, true)!;
    expect(saved(2, 1, cell)).toEqual({ bold: true, fill: { type: 'solid', color: '#404040' } });
    expect(parameter.value).toBe('=75');

    const complete = conditionalFormattingWindow(sheet, 2, 2, 1, 1)!;
    expect(complete(2, 1, cell)).toMatchObject({ bold: true, italic: true, iconSet: { showValue: true } });
    expect(parameter.value).toBe('75');
  });

  it.each([
    { streamed: false, prefixed: false }, { streamed: true, prefixed: false },
    { streamed: false, prefixed: true }, { streamed: true, prefixed: true }
  ])('reads standalone Office 2010 rules and styles (%o)', async ({ streamed, prefixed }) => {
    const source = await createConditionalExtensionWorkbook({ streamed, prefixed });
    const entries = new Map(await openZipArchive(source));
    const entry = entries.get('xl/worksheets/s1.xml')!;
    const read = vi.fn(entry.bytes.bind(entry));
    entries.set(entry.name, { ...entry, bytes: read, chunks: streamed ? entry.chunks : undefined });
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries: entries });
    expect(read).toHaveBeenCalledTimes(streamed ? 0 : 1);
    const [sheet] = workbook.sheets;
    expect(workbook.warnings).toEqual([
      'Ignored 4 invalid conditional formatting rules in sheet Extended Rules.',
      'Skipped 1 unsupported conditional formatting rules in sheet Extended Rules.'
    ]);
    expect(sheet.conditionalRules?.map(rule => rule.priority)).toEqual([1, 2, 3, 4, 5, 6, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
    expect(sheet.conditionalRules?.[4].ranges).toBe(sheet.conditionalRules?.[5].ranges);
    const format = conditionalFormattingWindow(sheet, 1, 3, 1, 12)!;
    const at = (row: number, column: number) => format(row, column, cellAt(sheet, row, column));
    expect(at(1, 1)).toBeUndefined();
    expect(at(2, 1)?.fill?.color).toBe('#555555');
    expect(at(1_048_576, 16_384)?.fill?.color).toBe('#FFFFFF');
    expect(at(1_048_576, 16_383)?.fill?.color).toBe('#CCFFEE');
    expect(at(1, 2)).toEqual({ bold: true, color: '#006644', fill: { type: 'solid', color: '#CCFFCC' },
      numberFormat: '0.00" units"', borders: { top: { color: '#112233', width: 1 } } });
    expect(at(2, 2)).toEqual({ italic: true, color: '#990099' });
    expect(at(3, 2)?.color).toBe('#006644');
    expect(at(2, 3)).toBeUndefined();
    expect(at(3, 3)).toEqual({ italic: true, color: '#990099' });
    expect(at(1, 4)).toBeUndefined();
    expect(at(2, 4)).toEqual({ fill: { type: 'solid', color: '#FFEEDD' } });
    expect(at(1, 5)?.fill?.color).toBe('#DDFFEE');
    expect(at(2, 5)).toBeUndefined();
    expect(at(3, 5)?.fill?.color).toBe('#DDFFEE');
    expect(at(1, 6)).toBeUndefined();
    expect(at(2, 6)).toEqual({ bold: true, fill: { type: 'solid', color: '#CCDDFF' } });
    expect([1, 2, 3].map(row => at(row, 8)?.fill?.color)).toEqual(['#CCFFEE', '#FFEECC', '#FFEECC']);
    expect(at(1, 9)).toEqual({ bold: true });
    expect(at(2, 9)).toEqual({ fill: { type: 'solid', color: '#DDCCFF' } });
    expect(at(3, 9)).toEqual({ bold: true, fill: { type: 'solid', color: '#DDCCFF' } });
    expect([1, 2, 3].map(row => at(row, 10)?.fill?.color)).toEqual(['#FFCCCC', '#CCFFCC', '#FFCCCC']);
    expect([1, 2, 3].map(row => at(row, 10)?.bold)).toEqual([true, undefined, undefined]);
    expect([1, 2, 3].map(row => at(row, 10)?.color)).toEqual(['#990099', undefined, undefined]);
    expect([1, 2, 3].map(row => at(row, 11)?.fill?.color)).toEqual(['#FF0000', '#FF8080', '#FFFFFF']);
    expect([1, 2, 3].map(row => at(row, 12)?.iconSet?.icon?.index)).toEqual([0, 1, 2]);
    expect(at(1_048_576, 16_382)).toEqual({ bold: true });
    expect(cellAt(sheet, 1, 10)).toMatchObject({ value: '#N/A', valueType: 'error', needsCalculation: false });

    const [copy, settings] = clonePreviewWorkbook(workbook).sheets;
    cellAt(settings, 1, 1)!.value = '60';
    expect(conditionalFormattingWindow(copy, 1, 3, 1, 7)!(2, 1, cellAt(copy, 2, 1))?.fill?.color).toBe('#333333');
    expect(at(2, 1)?.fill?.color).toBe('#555555');
  });

  it.each([
    { streamed: false, prefixed: false, rtl: false }, { streamed: true, prefixed: false, rtl: true },
    { streamed: false, prefixed: true, rtl: true }, { streamed: true, prefixed: true, rtl: false }
  ])('paints differential inner borders on the source range edges (%o)', async ({ streamed, prefixed, rtl }) => {
    const source = await createConditionalBorderWorkbook({ streamed, prefixed, rtl });
    const entries = new Map(await openZipArchive(source));
    const entry = entries.get('xl/worksheets/s1.xml')!;
    const bytes = vi.fn(entry.bytes.bind(entry));
    entries.set(entry.name, { ...entry, bytes, chunks: streamed ? entry.chunks : undefined });
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries: entries });
    expect(bytes).toHaveBeenCalledTimes(streamed ? 0 : 1);
    expect(workbook.warnings).toEqual([]);
    const [sheet] = workbook.sheets;
    const format = conditionalFormattingWindow(sheet, 1, 5, 1, 6)!;
    const at = (row: number, column: number) => format(row, column, cellAt(sheet, row, column),
      sheet.merges?.find(range => row === range.firstRow && column === range.firstColumn))?.borders;
    const start = rtl ? 'right' : 'left', end = rtl ? 'left' : 'right';
    const horizontal = { width: 1, color: '#AA2200' }, vertical = { width: 1, color: '#004488' };
    const cleared = { width: 0, color: 'transparent' };
    expect(at(1, 1)).toEqual({ top: { width: 1, color: '#556677' }, bottom: horizontal, [end]: cleared });
    expect(at(1, 2)).toEqual({ bottom: horizontal, [start]: cleared, [end]: vertical });
    expect(at(1, 3)).toEqual({ bottom: horizontal, [start]: vertical });
    expect(at(2, 1)).toEqual({ top: horizontal, [end]: vertical });
    expect(at(1, 5)).toBeUndefined();
    expect(at(3, 3)).toEqual({ top: horizontal, bottom: horizontal, left: vertical, right: vertical });
    expect(at(5, 1)).toEqual({ [end]: vertical });
    expect(at(1_048_576, 16_384)).toEqual({ top: { width: 1, color: '#334455' }, [start]: { width: 1, color: '#667788' } });
  });

  it('retains Office 2010 dash patterns on conditional inner borders at the final cell', async () => {
    const zip = await JSZip.loadAsync(await createConditionalBorderWorkbook({ streamed: true, rtl: true }));
    const path = 'xl/worksheets/s1.xml';
    const xml = (await zip.file(path)!.async('string')).replace('<s:vertical style="thin">', '<s:vertical style="mediumDashDot">')
      .replace('<s:horizontal style="thin">', '<s:horizontal style="dashDotDot">');
    zip.file(path, xml);
    const { sheets: [sheet], warnings } = await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }));
    expect(warnings).toEqual([]);
    const view = conditionalFormattingWindow(sheet, 1_048_576, 1_048_576, 16_384, 16_384)!;
    const borders = view(1_048_576, 16_384, cellAt(sheet, 1_048_576, 16_384))?.borders;
    expect(borders?.top).toMatchObject({ width: 1, color: '#334455', dashPattern: [9, 3, 3, 3, 3, 3] });
    expect(borders?.right).toMatchObject({ width: 2, color: '#667788', dashPattern: [9, 3, 3, 3] });
  });

  it('evaluates two and three stops using thresholds, unique sparse values and offscreen formulas', async () => {
    const workbook = await loadXlsxWorkbook(await createConditionalVisualWorkbook());
    const [sheet] = workbook.sheets;
    expect(workbook.warnings).toEqual(['Ignored 1 invalid conditional formatting rules in sheet Visual Rules.']);
    expect(sheet.conditionalRules?.length).toBe(8);
    const offscreen = cellAt(sheet, 1_048_576, 1)!;
    const view = conditionalFormattingWindow(sheet, 1, 8, 1, 7)!;
    const paint = (row: number, column: number) => view(row, column, cellAt(sheet, row, column));
    expect(paint(2, 5)?.fill?.color).toBe('#004433');
    expect(paint(3, 6)?.fill?.color).toBe('#808080');
    expect(offscreen.needsCalculation).toBe(true);
    expect([1, 2, 3, 4].map(row => paint(row, 1)?.fill?.color)).toEqual(['#000000', '#800000', '#FF0000', '#FFDFDF']);
    expect(offscreen.value).toBe('100');
    for (const row of [5, 6, 7, 8]) expect(paint(row, 1)).toBeUndefined();
    expect(paint(1, 7)?.fill?.color).toBe('#FFFFFF');

    const next = conditionalFormattingWindow(sheet, 1_048_480, 1_048_576, 1, 20)!;
    expect(next(1_048_576, 1, offscreen)?.fill?.color).toBe('#FFFFFF');
  });

  it('preserves legacy lengths, linked and standalone Office 2010 settings and signed axes', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createConditionalVisualWorkbook());
    const view = conditionalFormattingWindow(sheet, 1, 5, 1, 7)!;
    const bar = (row: number, column: number) => view(row, column, cellAt(sheet, row, column))?.dataBar;
    expect([1, 2, 3, 4].map(row => bar(row, 2)?.width)).toEqual([20, 35, 50, 80]);
    expect(bar(2, 2)).toMatchObject({ start: 0, color: '#0066CC', gradient: 'right', showValue: false });
    expect(bar(2, 3)).toEqual({ start: 12.5, width: 12.5, leftward: true, color: '#AA1122', borderColor: '#660011',
      axis: { position: 25, color: '#334455' }, showValue: true });
    expect(bar(3, 3)).toMatchObject({ start: 25, width: 0 });
    expect(bar(4, 3)).toMatchObject({ start: 25, color: '#008866', borderColor: '#008866' });
    expect(bar(4, 3)?.width).toBeCloseTo(12.5);
    expect(bar(1, 4)).toMatchObject({ start: 50, width: 25, gradient: 'right', color: '#4466BB', axis: { position: 50, color: '#111111' } });
    expect(bar(2, 4)).toMatchObject({ start: 37.5, width: 12.5, gradient: 'left', color: '#4466BB' });
    const merged = view(500, 8, cellAt(sheet, 500, 8))?.dataBar;
    expect(merged?.width).toBe(80);
    expect(bar(1_048_576, 16_383)).toEqual(merged);
  });

  it('inherits a linked bar’s fill and value visibility and applies its last saved extension', async () => {
    const zip = await JSZip.loadAsync(await createConditionalVisualWorkbook());
    const path = 'xl/worksheets/s1.xml';
    const xml = await zip.file(path)!.async('string');
    const start = '<v:cfRule type="dataBar" id="{11111111-1111-4111-8111-111111111111}">';
    const prior = start + '<v:dataBar minLength="0" maxLength="100" axisPosition="none">'
      + '<v:cfvo type="min"/><v:cfvo type="max"/></v:dataBar></v:cfRule>';
    zip.file(path, xml.replace(start, prior + start + '<m:f>MOD(ROW(),2)=0</m:f>')
      .replace('sqref="C1:C5"><cfRule type="dataBar" priority="3"><dataBar>',
        'sqref="C1:C5"><cfRule type="dataBar" priority="3"><dataBar showValue="0">')
      .replace('<v:borderColor theme="4" rgb="FFFFFFFF"/>', '')
      .replace('<v:negativeBorderColor rgb="FF660011"/>', ''));
    const { sheets: [sheet], warnings } = await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }));
    expect(warnings).toEqual(['Ignored 1 invalid conditional formatting rules in sheet Visual Rules.']);
    const view = conditionalFormattingWindow(sheet, 1, 5, 3, 3)!;
    const bar = (row: number) => view(row, 3, cellAt(sheet, row, 3))?.dataBar;
    expect(bar(1)).toBeUndefined();
    expect(bar(2)).toMatchObject({ width: 12.5, color: '#AA1122', borderColor: '#AA1122', showValue: false,
      axis: { position: 25, color: '#334455' } });
    expect(bar(4)).toMatchObject({ color: '#008866', borderColor: '#008866', showValue: false });
  });

  it.each([false, true])('applies valid linked bars with broken legacy bounds (streamed: %s)', async streamed => {
    for (const invalidExtension of [false, true]) {
      const source = await createLinkedDataBarFallbackWorkbook({ streamed, invalidExtension });
      const zipEntries = new Map(await openZipArchive(source));
      const entry = zipEntries.get('xl/worksheets/s1.xml')!;
      const bytes = vi.spyOn(entry, 'bytes');
      if (streamed) {
        expect(entry.size).toBeGreaterThan(512 * 1024);
        bytes.mockRejectedValue(new Error('Unexpected buffered worksheet fallback'));
      } else entry.chunks = undefined;
      const context = { descriptor: { source }, zipEntries };
      const { sheets: [sheet], warnings } = await (streamed
        ? readXlsxWorkbook(source, context, {}) : loadXlsxWorkbook(source, context));
      expect(bytes).toHaveBeenCalledTimes(streamed ? 0 : 1);
      expect(warnings).toEqual([`Ignored ${invalidExtension ? 2 : 1} invalid conditional formatting rules in sheet Visual Rules.`]);
      const paint = conditionalFormattingWindow(sheet, 1, 1_048_576, 1, 16_384)!;
      const bar = (row: number, col: number) => paint(row, col, cellAt(sheet, row, col))?.dataBar;
      expect(bar(1, 3)).toBeUndefined();
      if (invalidExtension) expect(bar(2, 3)).toBeUndefined();
      else {
        expect(bar(2, 3)).toMatchObject({ width: 12.5, color: '#AA1122', borderColor: '#660011', showValue: false,
          axis: { position: 25, color: '#334455' } });
        expect(bar(4, 3)).toMatchObject({ color: '#008866', showValue: false });
      }
      expect(bar(500, 8)).toMatchObject({ width: 80, color: '#22AA66' });
      expect(bar(1_048_576, 16_383)).toEqual(bar(500, 8));
      expect(bar(1_048_576, 16_384)).toMatchObject({ width: 80, color: '#0066CC' });
    }
  });

  it.each([
    '<v:cfvo type="invalid"/>', '<v:cfvo type="num" val=""/>', '<v:cfvo type="num"><m:f/></v:cfvo>'
  ])('keeps the legacy bar if its linked extension has a damaged threshold (%s)', async threshold => {
    const zip = await JSZip.loadAsync(await createConditionalVisualWorkbook());
    const path = 'xl/worksheets/s1.xml';
    const xml = await zip.file(path)!.async('string');
    zip.file(path, xml.replace('<v:cfvo type="autoMin"/>', threshold));
    const { sheets: [sheet], warnings } = await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }));
    const view = conditionalFormattingWindow(sheet, 1, 8, 1, 7)!;
    const bar = view(2, 3, cellAt(sheet, 2, 3))?.dataBar;
    expect(bar).toMatchObject({ start: 0, width: 20, color: '#008866', gradient: 'right' });
    expect(bar?.axis).toBeUndefined();
    expect(warnings).toEqual(['Ignored 2 invalid conditional formatting rules in sheet Visual Rules.']);
  });

  it('reads extended percent and percentile attributes and prioritizes saved formula elements', async () => {
    const source = await createConditionalVisualWorkbook();
    const zip = await JSZip.loadAsync(source);
    const path = 'xl/worksheets/s1.xml';
    const xml = await zip.file(path)!.async('string');
    zip.file(path, xml.replace('<v:cfvo type="autoMin"/><v:cfvo type="autoMax"/>',
      '<v:cfvo type="percentile" value="0"/><v:cfvo type="percent" value="100"/>')
      .replace('<v:cfvo type="num"><m:f>-8</m:f>', '<v:cfvo type="num" value="-100"><m:f>-8</m:f>')
      .replace('<m:f>Upper-2</m:f>', '<m:f>+8</m:f>')
      .replace('type="formula" val="Upper"', 'type="formula" val="10"')
      .replace('type="formula" value="Upper"', 'type="formula" value="10"'));
    const workbook = await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }));
    const { sheets: [sheet] } = workbook;
    expect(workbook.warnings).toEqual(['Ignored 1 invalid conditional formatting rules in sheet Visual Rules.']);
    expect(sheet.conditionalRules?.find(rule => rule.priority === 3)?.condition).toMatchObject({
      axis: 'automatic', minLength: 0, maxLength: 100,
      thresholds: [{ type: 'percentile', value: 0 }, { type: 'percent', value: 100 }]
    });
    expect(sheet.conditionalRules?.find(rule => rule.priority === 4)?.condition).toMatchObject({
      thresholds: [{ type: 'num', value: -8 }, { type: 'formula', formula: '+8' }]
    });
    const view = conditionalFormattingWindow(sheet, 1, 3, 4, 8)!;
    expect(view(1, 4, cellAt(sheet, 1, 4))?.dataBar?.width).toBe(25);
    expect(view(2, 5, cellAt(sheet, 2, 5))?.fill?.color).toBe('#004433');
    expect(view(500, 8, cellAt(sheet, 500, 8))?.dataBar?.width).toBe(80);
  });

  it.each([false, true])('calculates numeric, percentage and percentile thresholds from formulas (streamed: %s)', async streamed => {
    const source = await createFormulaThresholdWorkbook();
    const entries = new Map(await openZipArchive(source));
    const entry = entries.get('xl/worksheets/s1.xml')!;
    if (!streamed) entries.set(entry.name, { ...entry, chunks: undefined });
    const { sheets: [sheet], warnings } = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries: entries });
    expect(warnings).toEqual([]);
    const view = conditionalFormattingWindow(sheet, 1, 4, 1, 6)!;
    const at = (row: number, column: number) => view(row, column, cellAt(sheet, row, column));
    expect([1, 2, 3].map(row => at(row, 2)?.fill?.color)).toEqual(['#000000', '#FF0000', '#FFFFFF']);
    expect(at(2, 6)?.fill?.color).toBe('#808080');
    expect([1, 2, 3, 4].map(row => at(row, 3)?.iconSet?.icon?.index)).toEqual([0, 0, 1, 2]);
    expect(at(1_048_576, 16_384)?.iconSet?.icon?.index).toBe(2);
    expect([1, 2, 3].map(row => at(row, 4)?.dataBar?.width)).toEqual([0, 50, 100]);
    expect(at(2, 5)).toBeUndefined();
  });

  it('shares percentile scans per range, preserves fast-path metadata and isolates cached sessions', async () => {
    const [original, general] = await Promise.all([false, true].map(async parseGeneral =>
      loadXlsxWorkbook(await createConditionalVisualWorkbook(parseGeneral))));
    expect(original.sheets[1]).toEqual(general.sheets[1]);
    expect(original.sheets[1].rowCount).toBe(2);
    expect(original.sheets[1].conditionalRules?.[0].ranges[0].lastRow).toBe(1_048_576);
    const copy = clonePreviewWorkbook(original);
    cellAt(copy.sheets[2], 1, 2)!.value = '20';
    const at = (sheet: ParsedSheet) => conditionalFormattingWindow(sheet, 1, 8, 1, 7)!(2, 5, cellAt(sheet, 2, 5))?.fill?.color;
    expect(at(copy.sheets[0])).toBe('#00221A');
    expect(at(original.sheets[0])).toBe('#004433');

    const sheet: ParsedSheet = { id: 'points', name: 'Points', rowCount: 300, columnCount: 1,
      rows: Array.from({ length: 300 }, (_, row) => ({ index: row + 1,
        cells: [{ row: row + 1, column: 1, ref: `A${row + 1}`, value: String(row) }] })) };
    const read = createRangeValueReader(sheet, [
      { firstRow: 1, lastRow: 300, firstColumn: 1, lastColumn: 1 },
      { firstRow: 1, lastRow: 150, firstColumn: 1, lastColumn: 1 }
    ], [{ type: 'colorScale', colors: ['#000000', '#FFFFFF'],
      thresholds: [{ type: 'percentile', value: 25 }, { type: 'percentile', value: 75 }] }])!;
    const cached = read();
    expect(cached).toMatchObject({ min: 0, max: 299, percentiles: new Map([[25, 74.75], [75, 224.25]]) });
    expect(read()).toBe(cached);
  });
});
