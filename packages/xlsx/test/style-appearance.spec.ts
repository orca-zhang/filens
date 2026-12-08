import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { openZipArchive } from '@filens/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadXlsxWorkbook, readXlsxWorkbook, resolveCellValue } from '../src/parser';
import { appendSheetRows, createSheetTable, SheetRowWindow } from '../src/table';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import { createDiagonalBorderWorkbook, createHairBorderWorkbook, createLargeStyleWorkbook, createMergeBorderWorkbook, createSharedBorderWorkbook, createStyledWorkbookFixture, createStyleResourceWorkbook } from './fixtures/styled-workbook.mjs';
import { createShrinkTextWorkbook } from './fixtures/shrink-text-workbook.mjs';
import { createRotatedJustificationWorkbook, createRotatedWorkbook, createTrailingRotatedOverflowWorkbook } from './fixtures/rotated-workbook.mjs';
import { createCenterAcrossWorkbook } from './fixtures/center-across-workbook.mjs';
import { createPathGradientWorkbook } from './fixtures/path-gradient-workbook.mjs';
import { createHorizontalJustificationWorkbook, createIndentedWorkbook } from './fixtures/horizontal-justification-workbook.mjs';
import { createVerticalJustificationWorkbook } from './fixtures/vertical-justification-workbook.mjs';
import { createReadingOrderWorkbook } from './fixtures/reading-order-workbook.mjs';
import { createDeferredDifferentialWorkbook, createFilterHeaderWorkbook, createPresetTableWorkbook, createStyledTableWorkbook, createTableDifferentialWorkbook, createWideTableWorkbook } from './fixtures/styled-table-workbook.mjs';
import { colorReader } from '../src/style-appearance';
import * as simpleCellFormats from '../src/simple-cell-formats';
import { readTableStyle, readTableStyles, tableStyleWindow } from '../src/table-styles';
import { columnStyleLookup } from '../src/column-styles';
import type { ParsedSheet } from '../src/types';

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

describe('XLSX cell appearance', () => {
  it('resolves column styles in ordered, overlapping and unordered declarations', () => {
    const ranges = Array.from({ length: 64 }, (_, index) => ({
      firstColumn: index * 3 + 1, lastColumn: index * 3 + 2, styleIndex: index + 1
    }));
    ranges.push({ firstColumn: 16_383, lastColumn: 16_384, styleIndex: 65 });
    const columns = [1, 2, 3, 4, 11, 12, 13, 14, 190, 191, 192, 16_382, 16_383, 16_384, 16_385, 2];
    const lookup = columnStyleLookup(ranges);
    expect(columns.map(lookup)).toEqual([1, 1, 0, 2, 4, 0, 5, 5, 64, 64, 0, 0, 65, 65, 0, 1]);

    // An explicit zero still masks a later matching declaration.
    const first = { firstColumn: 9, lastColumn: 13, styleIndex: 0 };
    const overlap = columnStyleLookup([first, ...ranges]);
    expect([8, 9, 10, 11, 13, 14, 16_384].map(overlap)).toEqual([3, 0, 0, 0, 0, 5, 65]);
    const unordered = columnStyleLookup(ranges.slice().reverse());
    expect(columns.map(unordered)).toEqual(columns.map(lookup));
  });

  it.each([false, true])('releases table filter values during preview reading (prefixed=%s)', async prefixedTable => {
    const source = await createFilterHeaderWorkbook({ large: true, prefixedTable });
    const expected = await loadXlsxWorkbook(source);
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get('xl/tables/small.xml')!;
    const bytes = await entry.bytes(), read = vi.spyOn(entry, 'bytes'), parse = vi.spyOn(XMLParser.prototype, 'parse');
    const validate = vi.spyOn(XMLValidator, 'validate');
    const marker = 'Saved report code';
    const inTable = (xml: string) => /<(?:main:)?table[\s>]/.test(xml);
    const batches = () => validate.mock.calls.flatMap(([xml]) =>
      typeof xml === 'string' && xml.includes(marker) && xml.startsWith(prefixedTable ? '<main:filters>' : '<filters>') ? [xml] : []);
    entry.chunks = async function* () {
      // Divide the root opening and the filter list across ZIP blocks.
      yield bytes.subarray(0, 25);
      for (let offset = 25; offset < bytes.length; offset += 32_768) {
        if (offset > 560_000) expect(batches().length).toBeGreaterThan(0);
        yield bytes.subarray(offset, offset + 32_768);
      }
    };
    const actual = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, {});
    expect(read).not.toHaveBeenCalled();
    expect(batches().length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...batches().map(xml => xml.length))).toBeLessThanOrEqual(512 * 1024 + 32);
    expect(parse.mock.calls.some(([xml]) => typeof xml === 'string' && inTable(xml) && xml.includes(marker))).toBe(false);
    const [sheet] = clonePreviewWorkbook(actual).sheets;
    expect(sheet.tables).toEqual(expected.sheets[0].tables);
    expect(actual.warnings).toEqual(expected.warnings);
    expect(sheet.tables?.[0].autoFilter?.columns).toEqual(new Map([[2, 'active'], [4, 'hidden'], [5, 'hidden']]));
    expect(sheet.tables?.[0].autoFilter?.sortDescending).toEqual(new Map([[2, true], [3, false]]));
    expect(sheet.tables?.[0].style?.elements.headerRow?.appearance.fill).toEqual({ type: 'solid', color: '#203060' });
    const subtotal = sheet.rows.find(row => row.index === 8)!.cells.find(cell => cell.column === 3)!;
    expect(resolveCellValue(sheet, subtotal)).toBe('7');
  });

  it('retains worksheet and table filter headers in cached workbooks', async () => {
    const workbook = await loadXlsxWorkbook(await createFilterHeaderWorkbook());
    const [tables, rtl] = clonePreviewWorkbook(workbook).sheets;
    expect(tables.tables?.[0].autoFilter?.columns).toEqual(new Map([[2, 'active'], [4, 'hidden'], [5, 'hidden']]));
    expect(tables.tables?.[1].autoFilter?.columns).toEqual(new Map([[16_384, 'active']]));
    expect(tables.tables?.[1].autoFilter?.sortDescending).toEqual(new Map([[16_384, false]]));
    expect(rtl.autoFilter?.columns).toEqual(new Map([[2, 'active'], [4, 'hidden'], [5, 'hidden']]));
    expect(rtl.autoFilter?.sortDescending).toEqual(new Map([[2, true], [4, false]]));
    expect(rtl.autoFilterRows).toEqual({ first: 2, last: 8 });
    expect(rtl.hiddenRows).toEqual([{ first: 3, last: 3 }]);
    expect(rtl.autoFilter?.columns).not.toBe(workbook.sheets[1].autoFilter?.columns);
    const table = createSheetTable(rtl, 4);
    const cell = (row: number, column: number) => table.querySelector<HTMLTableCellElement>(
      `tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`)!;
    expect(cell(1, 2).querySelector('[role=img]')?.getAttribute('aria-label')).toBe('Filter applied, sorted descending');
    expect(cell(1, 2).style.paddingLeft).toBe('24px');
    expect(cell(1, 3).querySelector('[role=img]')?.getAttribute('aria-label')).toBe('Filter available');
    expect(cell(1, 6).querySelector('[role=img]')?.getAttribute('aria-label')).toBe('Filter available');
    expect(cell(1, 4).querySelector('[role=img]')).toBeNull();
    expect(cell(1, 5).querySelector('[role=img]')).toBeNull();
    expect(cell(2, 7).textContent).toBe('6');
  });

  it('resolves built-in table styles using the workbook color scheme', async () => {
    const [sheet] = (await loadXlsxWorkbook(await createPresetTableWorkbook())).sheets;
    const [medium, dark] = sheet.tables!;
    expect(medium.style?.elements.headerRow?.appearance).toMatchObject({
      bold: true, color: '#F8FCFF', fill: { type: 'solid', color: '#2468AC' }
    });
    expect(medium.style?.elements.firstRowStripe?.appearance.fill).toEqual({ type: 'solid', color: '#CDE1F5' });
    expect(dark.style?.elements.headerRow?.appearance.fill).toEqual({ type: 'solid', color: '#C36324' });
    expect(dark.style?.elements.wholeTable?.appearance.fill).toEqual({ type: 'solid', color: '#B8F7FF' });
    expect(dark.style?.elements.totalRow?.appearance.borders?.top).toMatchObject({ compound: 'double', color: '#152238' });
  });

  it('keeps a cleared table appearance and resolves unknown names through the workbook default', () => {
    const color = colorReader([], undefined);
    const lookup = readTableStyles({ tableStyles: { defaultTableStyle: 'TableStyleLight10' } }, undefined, color);
    expect(readTableStyle({ showRowStripes: '1' }, lookup)).toBeUndefined();
    expect(readTableStyle({ name: '', showRowStripes: '1' }, lookup)).toBeUndefined();
    const fallback = readTableStyle({ name: 'MissingStyle', showRowStripes: '1' }, lookup);
    const explicit = readTableStyle({ name: 'tablestylelight10', showRowStripes: '1' }, lookup);
    expect(fallback).toEqual(explicit);
    expect(fallback?.elements.headerRow?.appearance.fill).toEqual({ type: 'solid', color: '#C0504D' });
    expect(fallback?.rowStripes).toBe(true);
  });

  it('resolves the 84 built-in PivotTable styles and uses PivotTable stripe flags', () => {
    const lookup = readTableStyles(undefined, undefined, colorReader([], undefined));
    for (const family of ['Light', 'Medium', 'Dark']) {
      for (let preset = 1; preset <= 28; preset++) {
        const name = `PivotStyle${family}${preset}`;
        const style = readTableStyle({ name, showRowHeaders: '1', showColStripes: '1' }, lookup, true);
        expect(style, name).toMatchObject({ firstColumn: true, columnStripes: true });
        expect(style?.elements.headerRow, name).toBeDefined();
        expect(style?.elements.totalRow, name).toBeDefined();
      }
    }
    expect(readTableStyle({ name: 'PivotStyleLight29' }, lookup, true)).toBeUndefined();
    expect(readTableStyle({ name: 'TableStyleMedium2' }, lookup, true)).toBeUndefined();
    expect(readTableStyle({ showColStripes: '1' }, lookup, true)).toBeUndefined();
  });

  it('applies workbook table styles before direct and conditional formatting', async () => {
    const workbook = await loadXlsxWorkbook(await createStyledTableWorkbook());
    const [sheet] = clonePreviewWorkbook(workbook).sheets;
    expect(sheet).toMatchObject({ rowCount: 1_048_576, columnCount: 16_384 });
    expect(sheet.rows.length).toBeLessThanOrEqual(6);
    expect(sheet.tables?.map(table => table.name)).toEqual(['Ledger', 'LargeLedger']);
    const table = createSheetTable({ ...sheet, columnCount: 5 }, 8);
    const cell = (row: number, column: number) => table.querySelector<HTMLTableCellElement>(
      `tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`)!;
    expect(cell(2, 2).style.backgroundColor).toBe('rgb(24, 67, 174)');
    expect(cell(2, 2).style.fontWeight).toBe('700');
    expect(cell(2, 5).style.backgroundColor).toBe('rgb(243, 162, 67)');
    expect(cell(3, 2).style.backgroundColor).toBe('rgb(205, 245, 219)');
    expect(cell(3, 2).style.borderLeftColor).toBe('rgb(185, 28, 28)');
    expect(cell(3, 3).style.borderLeftColor).toBe('rgb(21, 101, 130)');
    expect(cell(3, 3).textContent).toBe('7.0');
    expect(cell(3, 4).style.backgroundColor).toBe('rgb(185, 160, 221)');
    expect(cell(3, 4).textContent).toBe('local 12');
    expect(cell(4, 4).style.backgroundColor).toBe('rgb(232, 245, 233)');
    expect(cell(4, 3).style.backgroundColor).toBe('rgb(220, 235, 255)');
    expect(cell(6, 3).style.backgroundColor).toBe('rgb(255, 242, 204)');
    expect(cell(6, 4).style.backgroundColor).toBe('rgb(255, 242, 204)');
    expect(cell(6, 4).textContent).toBe('4.50');
    expect(cell(8, 3).textContent).toBe('7.0');
    expect(cell(8, 5).style.backgroundColor).toBe('rgb(138, 193, 204)');
  });

  it.each([false, true])('reads table differential formats with a sparse range (prefixed: %s)', async prefixed => {
    const workbook = await loadXlsxWorkbook(await createTableDifferentialWorkbook({ prefixed }));
    const [sheet] = clonePreviewWorkbook(workbook).sheets;
    expect(sheet.rows).toHaveLength(6);
    expect(sheet.tables?.[1].style).toBeUndefined();
    const appearance = tableStyleWindow(sheet, 1, 5)!;
    expect(appearance(3, 3)).toMatchObject({ fill: { color: '#DBEAFE' }, numberFormat: '"USD "0.00' });
    expect(appearance(3, 2)).toMatchObject({ fill: { color: '#CCFBF1' }, borders: { left: { color: '#B45309' } } });
    expect(appearance(1_048_576, 16_384)).toMatchObject({ fill: { color: '#E9D5FF' },
      numberFormat: '0.000', borders: { bottom: { color: '#A21CAF' }, right: { color: '#B45309' } } });
    expect(appearance(9, 3)).toBeUndefined();
  });

  it.each([[false, false], [true, false], [true, true]])('reads wide table columns (prefixed=%s, buffered fallback=%s)', async (prefixed, commented) => {
    const source = await createWideTableWorkbook({ prefixed, commented });
    const expected = await loadXlsxWorkbook(source);
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get('xl/tables/large.xml')!;
    const chunks = vi.spyOn(entry, 'chunks');
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const actual = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, {});
    const sizes = parse.mock.calls.flatMap(([xml]) => typeof xml === 'string' && xml.includes('LargeLedger')
      && xml.includes('calculatedColumnFormula') ? [xml.length] : []);
    expect(chunks).toHaveBeenCalledTimes(commented ? 2 : 1);
    if (commented) expect(Math.max(...sizes)).toBeGreaterThan(512 * 1024);
    else {
      expect(sizes.length).toBeGreaterThan(1);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(512 * 1024 + 1024);
    }
    const [sheet] = clonePreviewWorkbook(actual).sheets;
    const wide = sheet.tables?.[1];
    expect(sheet.tables).toEqual(expected.sheets[0].tables);
    expect(actual.warnings).toEqual([]);
    expect(wide?.columns).toHaveLength(16_373);
    expect(wide?.columns.at(-1)).toBe('Value & Tax');
    expect(wide?.autoFilter?.sortDescending).toEqual(new Map([[16_384, true]]));
    expect(wide?.differentialStyles?.columns?.get(16_372)?.total?.numberFormat).toBe('0.000');
    expect(resolveCellValue(sheet, sheet.rows.at(-1)!.cells[0])).toBe('4.5');
  });

  it.each([false, true])('publishes worksheet values before a large table part (buffered worksheet: %s)', async buffered => {
    const source = await createWideTableWorkbook({ prefixed: true });
    const zipEntries = await openZipArchive(source);
    if (buffered) zipEntries.get('xl/worksheets/sheet.xml')!.chunks = undefined;
    const table = vi.spyOn(zipEntries.get('xl/tables/large.xml')!, 'chunks');
    const onRows = vi.fn((sheet: ParsedSheet) => {
      expect(table).not.toHaveBeenCalled();
      expect(sheet.tables?.map(({ name }) => name)).toEqual(['Ledger']);
    });
    const { sheets: [sheet] } = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, { onRows });
    expect(onRows).toHaveBeenCalledOnce();
    expect(table).toHaveBeenCalledOnce();
    const partial = onRows.mock.calls[0][0];
    expect(partial).not.toBe(sheet);
    expect(partial.rows).toEqual(sheet.rows);
    expect(partial.tables?.map(({ name }) => name)).toEqual(['Ledger']);
    expect(sheet.tables?.map(({ name }) => name)).toEqual(['Ledger', 'LargeLedger']);
    expect(resolveCellValue(sheet, sheet.rows.at(-1)!.cells[0])).toBe('4.5');
  });

  it.each([false, true])('keeps cell and differential style indices across batches (prefixed: %s)', async prefixed => {
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const direct = vi.spyOn(simpleCellFormats, 'readSimpleCellFormats');
    const actual = await loadXlsxWorkbook(await createLargeStyleWorkbook({ prefixed }));
    const styleXml = parse.mock.calls.flatMap(([xml]) => typeof xml === 'string' && /<(?:main:)?(?:cellXfs|dxfs)>/.test(xml) ? [xml] : []);
    expect(styleXml).toHaveLength(prefixed ? 4 : 3);
    expect(styleXml.filter(xml => /<(?:main:)?dxf>/.test(xml))).toHaveLength(1);
    expect(direct).toHaveBeenCalledTimes(3);
    expect(direct.mock.results.filter(result => result.value === undefined)).toHaveLength(prefixed ? 1 : 0);
    expect(Math.max(...styleXml.map(xml => xml.length))).toBeLessThan(512 * 1024 + 256);
    expect(actual).toEqual(await loadXlsxWorkbook(await createLargeStyleWorkbook({ prefixed, buffered: true })));
    const sheet = actual.sheets[0];
    expect(sheet.cellStyles?.formats).toHaveLength(8002);
    expect(sheet.cellStyles?.formats[8001]).toMatchObject({ horizontal: 'right', numberFormat: '0.000', font: { traits: { weight: 700 } } });
    expect(sheet.rows[1].cells[0]).toMatchObject({ ref: 'XFD1048576', styleIndex: 8001 });
    expect(sheet.conditionalRules?.[0].style).toMatchObject({ numberFormat: '0.0', fill: { color: '#C1F1BF' } });
  });

  it.each([{ prefixed: false }, { prefixed: true }, { prefixed: true, mixed: true }])(
    'resolves high-index differential styles with options %j', async options => {
      const source = await createDeferredDifferentialWorkbook(options);
      const parse = vi.spyOn(XMLParser.prototype, 'parse');
      const records = () => parse.mock.calls.flatMap(([xml]) => typeof xml === 'string' && /<(?:main:)?dxf>/.test(xml) ? [xml] : []);
      const onSheet = vi.fn((sheet, index) => {
        if (index === 0 && !options.mixed) {
          expect(sheet.rows[0].cells[0].value).toBe('Overview ready');
          expect(records()).toHaveLength(0);
        }
      });
      const { sheets: [, sheet], warnings } = await readXlsxWorkbook(source, { descriptor: { source } }, { onSheet });
      expect(onSheet).toHaveBeenCalledTimes(2);
      if (!options.mixed) {
        expect(records()).toHaveLength(21);
        expect(records().some(xml => xml.includes('FFAA0101'))).toBe(false);
      }
      expect(warnings).toEqual(['Ignored 1 invalid conditional formatting rules in sheet Styled Tables.']);
      expect(sheet.conditionalRules?.map(rule => rule.style?.fill)).toEqual([{ type: 'solid', color: '#E8F5E9' }]);
      expect(sheet.tables?.[0].style?.elements.headerRow?.appearance.fill).toMatchObject({ color: '#203060' });
      expect(sheet.tables?.[0].differentialStyles?.columns?.get(1)?.data?.numberFormat).toBe('"USD "0.00');
    });

  it('resolves a densely referenced differential style list in bounded batches', async () => {
    const count = 8_000;
    const source = await createDeferredDifferentialWorkbook({ count, dense: true, prefixed: true });
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const records = () => parse.mock.calls.flatMap(([xml]) =>
      typeof xml === 'string' && xml.includes('<main:dxf>') ? [xml] : []);
    const signal = new AbortController().signal;
    const { sheets: [, sheet], warnings } = await readXlsxWorkbook(source, { descriptor: { source }, signal }, {
      onSheet(overview, index) {
        if (index !== 0) return;
        expect(overview.rows[0].cells[0].value).toBe('Overview ready');
        expect(records()).toHaveLength(0);
      }
    });
    expect(records().length).toBeLessThan(count / 4);
    expect(Math.max(...records().map(xml => xml.length))).toBeLessThan(128 * 1024 + 256);
    const conditionBatches = parse.mock.calls.flatMap(([xml]) =>
      typeof xml === 'string' && xml.includes('<conditionalFormatting ') ? [xml.length] : []);
    expect(conditionBatches.length).toBeGreaterThan(4);
    expect(Math.max(...conditionBatches)).toBeLessThan(128 * 1024 + 256);
    expect(sheet.conditionalRules).toHaveLength(count + 1);
    for (const index of [0, 671, 4_200, count - 2]) {
      const rule = sheet.conditionalRules![index + 1];
      expect(rule.ranges[0]).toMatchObject({ firstRow: index + 20, firstColumn: 10 });
      expect(rule.style?.fill).toMatchObject({ color: '#' + (0x100000 + count - index - 1).toString(16).toUpperCase() });
    }
    expect(sheet.conditionalRules?.at(-1)?.style).toEqual({});
    expect(sheet.tables?.[0].style?.elements.headerRow?.appearance.fill).toMatchObject({ color: '#203060' });
    expect(warnings).toEqual(['Ignored 1 invalid conditional formatting rules in sheet Styled Tables.']);
  });

  it.each([false, true])('resolves style resources in bounded batches (prefixed: %s)', async prefixed => {
    const source = await createStyleResourceWorkbook(prefixed);
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const direct = vi.spyOn(simpleCellFormats, 'readSimpleCellFormats');
    const actual = await loadXlsxWorkbook(source);
    const batches = parse.mock.calls.flatMap(([xml]) =>
      typeof xml === 'string' && /<(?:main:)?styleSheet[\s>]/.test(xml) ? [xml] : []);
    for (const group of ['numFmt', 'font', 'fill', 'border', 'cellStyle']) {
      expect(batches.filter(xml => new RegExp(`<(?:main:)?${group}[\\s>]`).test(xml)).length).toBeGreaterThan(1);
    }
    const xfBatches = direct.mock.calls.map(([xml]) => xml);
    expect(xfBatches.length).toBeGreaterThan(1);
    expect(Math.max(...xfBatches.map(xml => xml.length))).toBeLessThanOrEqual(512 * 1024 + 256);
    expect(Math.max(...batches.map(xml => xml.length))).toBeLessThanOrEqual(512 * 1024 + 256);
    parse.mockRestore();
    expect(actual).toEqual(await loadXlsxWorkbook(await createStyleResourceWorkbook(prefixed, true)));
    const [sheet] = actual.sheets;
    expect(sheet.columnWidthSource).toMatchObject({ fontSize: 16, font: { fontFamily: '尾行字体' } });
    expect(sheet.cellStyles?.formats[1]).toMatchObject({
      font: { fontFamily: '尾行字体', traits: { weight: 700 } },
      color: '#172E48', fill: { type: 'solid', color: '#3678B2' },
      borders: { left: { width: 1, color: '#172E48' }, right: { width: 3 } },
      horizontal: 'right', numberFormat: '"Tail "0.000'
    });
    expect(sheet.rows[1].cells[0]).toMatchObject({ ref: 'XFD1048576', styleIndex: 1, value: '42' });
  });

  it('decodes stylesheet chunks across split tags and a split UTF-8 font name', async () => {
    const source = await createLargeStyleWorkbook({ prefixed: true });
    const zipEntries = await openZipArchive(source);
    const path = 'xl/styles.xml', entry = zipEntries.get(path)!;
    const bytes = Buffer.from('<?xml version="1.0"?>' + (await entry.text()).replace('Calibri', '样式字'));
    const split = bytes.indexOf('样式字') + 1;
    const groupEnd = bytes.indexOf('</main:cellXfs>') + 7;
    const declarationEnd = bytes.indexOf('?>') + 1;
    const whole = vi.fn(async () => { throw new Error('Unexpected whole stylesheet read'); });
    zipEntries.set(path, { ...entry, size: bytes.length, bytes: whole, async *chunks() {
      yield bytes.subarray(0, declarationEnd);
      yield bytes.subarray(declarationEnd, split);
      for (let start = split; start < groupEnd; start += 64 * 1024) {
        yield bytes.subarray(start, Math.min(start + 64 * 1024, groupEnd));
      }
      for (let start = groupEnd; start < bytes.length; start += 64 * 1024) yield bytes.subarray(start, start + 64 * 1024);
    } });
    const actual = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    expect(whole).not.toHaveBeenCalled();
    expect(actual.sheets[0].cellStyles?.formats[8001].font?.fontFamily).toBe('样式字');
    zipEntries.set(path, { ...entry, size: bytes.length, bytes: async () => bytes, chunks: undefined });
    expect(actual).toEqual(await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries }));
  });
  it('retains inherited formatting when one direct cell format batch needs XML parsing', async () => {
    const source = await createLargeStyleWorkbook();
    const zipEntries = await openZipArchive(source);
    const path = 'xl/styles.xml', entry = zipEntries.get(path)!;
    const xml = (await entry.text()).replace('<alignment horizontal="right"/></xf>',
      '<alignment horizontal="righ&#116;"/><protection locked="0"></protection></xf>');
    const bytes = Buffer.from(xml);
    const direct = vi.spyOn(simpleCellFormats, 'readSimpleCellFormats');
    zipEntries.set(path, { ...entry, size: bytes.length, bytes: async () => bytes, async *chunks() {
      for (let at = 0; at < bytes.length; at += 32 * 1024) yield bytes.subarray(at, at + 32 * 1024);
    } });
    const actual = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    expect(direct.mock.results.filter(result => result.value === undefined)).toHaveLength(1);
    expect(direct.mock.results.some(result => Array.isArray(result.value) && result.value.length > 100)).toBe(true);
    const fallback = Buffer.from(xml.replace('</styleSheet>', '<!-- whole stylesheet --></styleSheet>'));
    zipEntries.set(path, { ...entry, size: fallback.length, bytes: async () => fallback, chunks: undefined });
    expect(actual).toEqual(await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries }));
    expect(actual.sheets[0].cellStyles?.formats[8001]).toMatchObject({
      fill: { color: '#2266BB' }, horizontal: 'right', locked: false, numberFormat: '0.000'
    });
  });

  it.each([false, true])('stops parsing styles when the workbook is cancelled between batches (prefixed: %s)', async prefixed => {
    const source = await createLargeStyleWorkbook({ prefixed }), controller = new AbortController();
    const original = simpleCellFormats.readSimpleCellFormats;
    let batches = 0;
    vi.spyOn(simpleCellFormats, 'readSimpleCellFormats').mockImplementation((xml, prefix, index, read) => {
      if (xml.includes(`<${prefix}xf numFmtId="1" xfId="0">`)) {
        batches++;
        controller.abort();
      }
      return original(xml, prefix, index, read);
    });
    await expect(loadXlsxWorkbook(source, { descriptor: { source }, signal: controller.signal })).rejects.toHaveProperty('name', 'AbortError');
    expect(batches).toBe(1);
  });
  it('cancels the pending stylesheet read when a concurrent workbook manifest read fails', async () => {
    const source = await createLargeStyleWorkbook();
    const zipEntries = await openZipArchive(source);
    const failure = new Error('Manifest read failed');
    let start!: () => void;
    const started = new Promise<void>(resolve => { start = resolve; });
    let styleSignal: AbortSignal | undefined;
    vi.spyOn(zipEntries.get('xl/styles.xml')!, 'chunks').mockImplementation(async function* (signal) {
      styleSignal = signal;
      await new Promise<void>(resolve => {
        signal?.addEventListener('abort', () => resolve(), { once: true });
        start();
      });
      signal?.throwIfAborted();
    });
    vi.spyOn(zipEntries.get('xl/workbook.xml')!, 'text').mockImplementation(async () => {
      await started;
      throw failure;
    });
    await expect(loadXlsxWorkbook(source, { descriptor: { source }, zipEntries })).rejects.toBe(failure);
    expect(styleSignal?.reason).toBe(failure);
  });
  it('retains valid direct and inherited reading order through the workbook cache', async () => {
    const { sheets: [sheet] } = clonePreviewWorkbook(await loadXlsxWorkbook(await createReadingOrderWorkbook()));
    expect(sheet.cellStyles!.formats.slice(0, 6).map(style => style.readingOrder)).toEqual([undefined, 0, 1, 2, 2, undefined]);
  });
  it('keeps vertical-writing alignment and its last-line flag through the workbook cache', async () => {
    const { sheets: [sheet] } = clonePreviewWorkbook(await loadXlsxWorkbook(await createRotatedJustificationWorkbook()));
    const styles = sheet.cellStyles!.formats;
    expect(styles[1]).toMatchObject({ textRotation: 90, verticalSpacing: 'distributed', wrap: true });
    expect(styles[2]).toMatchObject({ textRotation: -90, verticalSpacing: 'distributed', wrap: true });
    expect(styles[6]).toMatchObject({ textRotation: 255, verticalSpacing: 'justify', justifyLastLine: true, wrap: true });
    expect(createSheetTable(sheet, 4).querySelector('.xlsxv-vertical-lines')?.textContent).toBe('Alpha beta');
  });
  it('retains vertical justification and inherited distributed alignment in the cached model', async () => {
    const { sheets: [sheet] } = clonePreviewWorkbook(await loadXlsxWorkbook(await createVerticalJustificationWorkbook()));
    expect(sheet.cellStyles!.formats[1]).toMatchObject({ verticalSpacing: 'justify', wrap: true });
    expect(sheet.cellStyles!.formats[2]).toMatchObject({ verticalSpacing: 'distributed', wrap: true });
    expect(sheet.cellStyles!.formats[3]).toMatchObject({ verticalSpacing: 'distributed', horizontal: 'distributed', wrap: true });
    expect(sheet.cellStyles!.variableHeight).toBe(true);
    const table = createSheetTable(sheet, 6);
    expect(table.querySelector('.xlsxv-vertical-lines')?.textContent).toBe('First\nSecond\nThird');
  });
  it('retains horizontal justification and distributed wrapping in inherited and direct styles', async () => {
    const { sheets: [sheet] } = clonePreviewWorkbook(await loadXlsxWorkbook(await createHorizontalJustificationWorkbook()));
    const styles = sheet.cellStyles!.formats;
    expect(styles[1]).toMatchObject({ horizontal: 'distributed', wrap: true });
    expect(styles[2]).toMatchObject({ horizontal: 'justify', wrap: true });
    expect(styles[3]).toMatchObject({ horizontal: 'distributed', wrap: true, indent: 2 });
    expect(styles[4]).toMatchObject({ horizontal: 'justify', wrap: true, justifyLastLine: true });
    expect(styles[5]).toMatchObject({ horizontal: 'distributed', wrap: true });
    expect(sheet.cellStyles!.variableHeight).toBe(true);
    const table = createSheetTable(sheet, 4);
    const first = table.querySelector<HTMLTableCellElement>('tr[aria-rowindex="2"] td[aria-colindex="2"]')!;
    expect(first.style.textAlign).toBe('justify');
    expect(first.style.textAlignLast).toBe('justify');
    expect(table.querySelector<HTMLTableCellElement>('tr[aria-rowindex="4"] td[aria-colindex="2"]')!.style.textAlign).toBe('center');
  });
  it('keeps rectangular gradient bounds in static, differential and inline extension fills', async () => {
    const { sheets: [sheet] } = clonePreviewWorkbook(await loadXlsxWorkbook(await createPathGradientWorkbook()));
    const frame = sheet.cellStyles!.formats[1].fill;
    expect(frame?.pathRectangle).toEqual({ left: .2, right: .7, top: .25, bottom: .75 });
    expect(sheet.cellStyles!.formats[2].fill?.pathRectangle).toEqual({ left: 0, right: 0, top: 0, bottom: 0 });
    expect(sheet.conditionalRules?.map(rule => rule.style?.fill)).toEqual([
      expect.objectContaining({ pathRectangle: { left: .3, right: .65, top: .28, bottom: .68 }, stops: [
        { position: 0, color: '#FDE467' }, { position: .4, color: '#02AF89' }, { position: .6, color: '#02AF89' },
        { position: 1, color: '#4F81BD' }
      ] }), frame
    ]);
  });

  it('preserves center across alignment and typed blanks on both XML paths', async () => {
    const workbook = await loadXlsxWorkbook(await createCenterAcrossWorkbook({ numericOnly: true }));
    expect(await loadXlsxWorkbook(await createCenterAcrossWorkbook({ numericOnly: true, forceGeneral: true }))).toEqual(workbook);
    const { sheets: [sheet] } = clonePreviewWorkbook(workbook);
    expect(sheet.cellStyles!.formats[1]).toMatchObject({ horizontal: 'center', centerAcross: true, vertical: 'middle' });
    expect(sheet.rows[0].cells[1]).toMatchObject({ ref: 'B1', valueType: 'text', missingValue: true });
    const table = createSheetTable(sheet, 1);
    expect(table.querySelector('.xlsxv-center-across')?.textContent).toBe('42');
    expect([...table.tBodies[0].rows[0].cells].map(cell => cell.colSpan)).toEqual([1, 1, 1, 1]);
    expect(table.querySelector('td[aria-colindex="5"]')?.textContent).toBe('');
  });

  it('retains hidden and sized trailing columns without extending parsed cell dimensions', async () => {
    const { sheets } = await loadXlsxWorkbook(await createTrailingRotatedOverflowWorkbook());
    expect(sheets.map(sheet => sheet.columnCount)).toEqual([1, 1, 1, 1]);
    expect(sheets[0].hiddenColumns).toEqual([{ first: 2, last: 2 }]);
    expect(sheets[0].columnWidthSource?.ranges).toContainEqual({ firstColumn: 3, lastColumn: 3, width: 24 });
    expect(sheets[0].columnWidths).toHaveLength(1);
  });

  it('retains signed angles, stacking and style inheritance through worksheet readers and the workbook cache', async () => {
    const workbook = await loadXlsxWorkbook(await createRotatedWorkbook());
    expect(await loadXlsxWorkbook(await createRotatedWorkbook({ forceGeneral: true }))).toEqual(workbook);
    const { sheets: [sheet] } = clonePreviewWorkbook(workbook);
    expect(sheet.cellStyles!.formats.map(style => style.textRotation)).toEqual([
      undefined, -45, 45, -90, 90, 255, undefined, -45, -90, -30, undefined, 60
    ]);
    expect(sheet.cellStyles?.variableHeight).toBe(true);
  });

  it('uses terminal borders and retains consecutive continuation styles on the source perimeter', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createMergeBorderWorkbook({ includeTail: false }));
    const table = createSheetTable(sheet, 8);
    const merge = (ref: string) => table.querySelector<HTMLTableCellElement>(`[data-merge-ref="${ref}"]`)!;
    const uniform = merge('A1');
    expect(uniform.style.borderBottomStyle).toBe('double');
    expect(uniform.style.borderRightColor).toBe('rgb(18, 126, 34)');
    expect(uniform.querySelectorAll('.xlsxv-merge-border-segment')).toHaveLength(0);
    const conditional = merge('E1');
    expect(conditional.style.borderBottomWidth).toBe('0px');
    expect(conditional.style.borderRightColor).toBe('rgb(129, 57, 187)');
    const segmented = Array.from(merge('A5').querySelectorAll<HTMLElement>('.xlsxv-merge-border-segment'));
    expect(segmented.filter(segment => segment.style.borderTopColor === 'rgb(24, 71, 199)')).toHaveLength(2);
    expect(segmented.filter(segment => segment.style.borderLeftColor === 'rgb(18, 126, 34)')).toHaveLength(2);
    expect(segmented.some(segment => segment.style.borderTopColor === 'rgb(231, 139, 18)')).toBe(false);
    expect(merge('A5').textContent).toBe('Segmented');
  });

  it('retains source diagonal directions and applies differential overrides to the rendered cell', async () => {
    const { sheets: [sheet] } = clonePreviewWorkbook(await loadXlsxWorkbook(await createDiagonalBorderWorkbook()));
    const styles = sheet.cellStyles!.formats;
    expect(styles[1].diagonal).toEqual({ up: false, down: true, line: { width: 3, color: '#B91C1C' } });
    expect(styles[2].diagonal).toEqual({ up: true, down: false, line: { width: 3, color: '#4F81BD', compound: 'double' } });
    expect(styles[3].diagonal?.line).toMatchObject({ width: 2, dash: 'dash', dashPattern: [9, 3] });
    expect(styles[4].diagonal).toBeUndefined();
    expect(styles[5].diagonal).toEqual(styles[1].diagonal);
    const table = createSheetTable(sheet, 2);
    const at = (row: number, col: number) => table.querySelector<HTMLTableCellElement>(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`)!;
    expect(at(1, 1).textContent).toBe('Label');
    expect(at(1, 1).querySelector('.xlsxv-diagonal-clip')?.getAttribute('aria-hidden')).toBe('true');
    expect(at(1, 1).style.borderRightWidth).toBe('1px');
    expect(at(1, 3).querySelectorAll('.xlsxv-diagonal-source > span')).toHaveLength(2);
    expect(at(1, 4).querySelector('.xlsxv-diagonal-source')).toBeNull();
    expect(at(2, 2).querySelector<HTMLElement>('.xlsxv-diagonal-source > .is-up')?.style.backgroundImage).toContain('9px 12px');
    expect(at(2, 2).querySelector('.xlsxv-diagonal-source > .is-down')).toBeNull();
    expect(at(2, 3).querySelector('.xlsxv-diagonal-source')).toBeNull();
  });

  it('keeps mixed dash patterns on ordinary, merged, and conditional borders', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createMergeBorderWorkbook({ includeTail: false, patterned: true }));
    const formats = sheet.cellStyles!.formats;
    expect(formats[1].borders?.top).toMatchObject({ width: 1, dashPattern: [9, 3, 3, 3] });
    expect(formats[2].borders?.bottom).toMatchObject({ width: 1, dashPattern: [9, 3, 3, 3, 3, 3] });
    expect(formats[3].borders?.top).toMatchObject({ width: 2, dashPattern: [9, 3, 3, 3, 3, 3] });
    expect(formats[4].borders?.left).toMatchObject({ width: 2, dash: 'slantDashDot' });
    const table = createSheetTable(sheet, 80);
    const strokes = (ref: string) => [...table.querySelectorAll<HTMLElement>(`[data-merge-ref="${ref}"] .xlsxv-border-pattern:not([hidden])`)];
    expect(strokes('A1')).toHaveLength(2);
    expect(strokes('E1').some(stroke => /#8139bb|129, 57, 187/i.test(stroke.style.backgroundImage))).toBe(true);
    expect(strokes('A5').some(stroke => /#1847c7|24, 71, 199/i.test(stroke.style.backgroundImage))).toBe(true);
    expect(table.querySelector('tr[aria-rowindex="5"] td[aria-colindex="6"] .xlsxv-border-pattern:not([hidden])')).not.toBeNull();

    const { sheets: [diagonal] } = await loadXlsxWorkbook(await createDiagonalBorderWorkbook({ patterned: true }));
    const diagonalTable = createSheetTable({ ...diagonal, columnCount: 5 }, 2);
    const stroke = diagonalTable.querySelector<HTMLElement>('tr[aria-rowindex="3"] td[aria-colindex="3"] .xlsxv-diagonal-source > .is-up');
    expect(stroke?.style.backgroundImage).toContain('repeating-linear-gradient');
    expect(stroke?.style.height).toBe('2px');
  });

  it.each([false, true])('selects one authored stroke per shared edge (right-to-left: %s)', async rtl => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createSharedBorderWorkbook({ rtl }));
    const compact = { ...sheet, rowCount: 7, columnCount: 5 };
    const table = createSheetTable(compact, 5);
    appendSheetRows(table.tBodies[0], compact, 6, 6);
    appendSheetRows(table.tBodies[0], compact, 7, 7);
    const cell = (row: number, column: number) => table.querySelector<HTMLElement>(
      `tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`)!;
    const shown = (value: HTMLElement) => [...value.querySelectorAll<HTMLElement>('.xlsxv-border-pattern:not([hidden])')];
    const end = rtl ? 'left' : 'right';
    expect(shown(cell(1, 1))).toHaveLength(2);
    expect(shown(cell(1, 2))).toHaveLength(0);
    expect(shown(cell(3, 1))).toHaveLength(0);
    expect(shown(cell(3, 4))).toHaveLength(1);
    expect(cell(3, 2).style.getPropertyValue(`border-${end}-color`)).toBe('transparent');
    expect(cell(6, 2).style.borderTopColor).toBe('rgb(25, 115, 49)');
    const pieces = shown(table.querySelector('[data-merge-ref="A4"]')!);
    expect(pieces).toHaveLength(2);
    expect(pieces.every(piece => parseFloat(piece.style.width) < 50)).toBe(true);
    expect(shown(cell(6, 4))).toHaveLength(0);
  });

  it('keeps inset strokes after a table grows beyond the anchored paint limit', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createSharedBorderWorkbook());
    const rows = Array.from({ length: 270 }, (_, index) => ({
      index: index + 1,
      cells: [{ ...sheet.rows[0].cells[0], ref: `A${index + 1}` }]
    }));
    const dense = { ...sheet, rowCount: rows.length, columnCount: 1, rows, merges: undefined, hiddenRows: undefined };
    const table = createSheetTable(dense, 10);
    expect(table.classList.contains('xlsxv-pattern-borders')).toBe(true);
    appendSheetRows(table.tBodies[0], dense, 11, rows.length);
    expect(table.classList.contains('xlsxv-pattern-borders')).toBe(false);
    expect(table.querySelectorAll('.xlsxv-border-pattern:not([hidden])')).toHaveLength(rows.length * 2);
  });

  it.each([['hair', 'dotted'], ['dashed', 'dashed'], ['dotted', 'dotted'], ['mediumDashed', 'dashed']])
  ('restores native cell borders when an appended %s grid becomes dense', async (style, expected) => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createHairBorderWorkbook(false, style));
    const rows = Array.from({ length: 270 }, (_, index) => ({
      index: index + 1,
      cells: [{ ...sheet.rows[0].cells[0], ref: `A${index + 1}` }]
    }));
    const dense = { ...sheet, rowCount: rows.length, columnCount: 1, rows };
    const table = createSheetTable(dense, 10);
    const first = table.querySelector<HTMLTableCellElement>('td.xlsxv-cell')!;
    expect(first.style.borderRightColor).toBe('transparent');
    expect(first.querySelector('.xlsxv-border-pattern')).not.toBeNull();
    appendSheetRows(table.tBodies[0], dense, 11, rows.length);
    expect(table.classList.contains('xlsxv-pattern-borders')).toBe(false);
    expect(table.querySelectorAll('.xlsxv-border-pattern')).toHaveLength(0);
    expect(first.style.borderRightStyle).toBe(expected);
    expect(first.style.borderRightColor).toBe('rgb(0, 0, 0)');
  });

  it('retains shrink-to-fit on direct and inherited alignment in loaded and cached workbooks', async () => {
    const workbook = await loadXlsxWorkbook(await createShrinkTextWorkbook());
    expect(await loadXlsxWorkbook(await createShrinkTextWorkbook(true))).toEqual(workbook);
    const [sheet, , stored] = clonePreviewWorkbook(workbook).sheets;
    const formats = sheet.cellStyles!.formats;
    expect(formats[1]).toMatchObject({ horizontal: 'right', shrinkToFit: true });
    expect(formats[2]).toMatchObject({ indent: 1, shrinkToFit: true });
    expect(formats[4]).toMatchObject({ wrap: true, shrinkToFit: true });
    expect(formats[5]).toMatchObject({ horizontal: 'center', shrinkToFit: true });
    expect(formats[6].shrinkToFit).toBeUndefined();
    expect(stored.rows[0].cells.map(cell => cell.styleIndex)).toEqual([5, 3]);
  });

  it('combines signed differential indentation with the saved alignment and Normal font units', async () => {
    const sheet = clonePreviewWorkbook(await loadXlsxWorkbook(await createIndentedWorkbook())).sheets[0];
    expect(sheet.conditionalRules?.map(rule => rule.style?.relativeIndent)).toEqual([2, -1, 5, -8, -1]);
    const table = createSheetTable({ ...sheet, columnCount: 40 }, 11);
    const cells = table.tBodies[0].rows[0].cells;
    const width = (cell: HTMLTableCellElement, side: 'paddingLeft' | 'paddingRight') => Number.parseFloat(cell.style[side]);
    expect(width(cells[1], 'paddingLeft')).toBeCloseTo(8 + 8 * (11 / 3));
    expect(width(cells[2], 'paddingLeft')).toBeCloseTo(8 + 6 * (11 / 3));
    expect(width(cells[3], 'paddingRight')).toBeCloseTo(8 + 5 * (11 / 3));
    const merge = table.querySelector<HTMLElement>('[data-merge-ref="A10"]')!;
    expect(Number.parseFloat(merge.style.getPropertyValue('--xlsxv-merge-padding-inline'))).toBeCloseTo(16 + 8 * (11 / 3));
  });

  it('shares source styles across both parsing paths and retains only stored cells', async () => {
    const workbook = await loadXlsxWorkbook(await createStyledWorkbookFixture());
    expect(await loadXlsxWorkbook(await createStyledWorkbookFixture(true))).toEqual(workbook);
    const sheet = workbook.sheets[0];
    expect(sheet.rows.map(row => [row.index, row.cells.length])).toEqual([[1, 4], [2, 3], [90, 0], [500, 1], [2000, 1]]);
    const formats = sheet.cellStyles!.formats;
    expect(formats[3]).toMatchObject({
      fontSize: 16, color: '#19334D', underline: 'double', strike: true,
      horizontal: 'center', vertical: 'middle', wrap: true,
      fill: { type: 'solid', color: '#FDE68A' },
      borders: { top: { color: '#B91C1C', width: 1 }, right: { color: '#0000FF', dash: 'dash', width: 2 },
        bottom: { color: '#336699', compound: 'double' }, left: { color: '#000000', dash: 'dot' } }
    });
    expect(formats[2]).toMatchObject({ color: '#0D332C', fill: { type: 'solid', color: '#8CB2D9' } });
    expect(formats[4].fill).toMatchObject({ type: 'gradient', angle: -90, stops: [{ position: 0, color: '#000000' }, { position: 1, color: '#191919' }] });
    expect(sheet.rows[0].cells[0].font).toBe(formats[3].font);
    const copy = clonePreviewWorkbook(workbook);
    expect(copy.sheets[0].cellStyles!.formats[3].font).toBe(copy.fonts![1]);
    expect(copy.sheets[0].cellStyles!.formats[3].font).toBe(copy.sheets[0].rows[0].cells[0].font);
    expect(copy.sheets[0].cellStyles!.formats[3].fill).not.toBe(formats[3].fill);
  });

  it('renders explicit, row, column and inherited blank styles and paints only real merge edges', async () => {
    const sheet = (await loadXlsxWorkbook(await createStyledWorkbookFixture())).sheets[0];
    const table = createSheetTable(sheet, 2);
    const at = (r: number, c: number) => table.querySelector<HTMLTableCellElement>(`tr[aria-rowindex="${r + 1}"] td[aria-colindex="${c + 1}"]`)!;
    expect(at(1, 1).style.fontStyle).toBe('italic');
    expect(at(1, 1).style.fontSize).toBe('16px');
    expect(at(1, 1).style.fontWeight).toBe('700');
    expect(at(1, 1).style.textDecorationLine).toBe('underline line-through');
    expect(at(1, 1).style.textDecorationStyle).toBe('double');
    expect(at(1, 1).classList.contains('xlsxv-wrap')).toBe(true);
    expect(at(1, 1).style.borderBottomStyle).toBe('double');
    expect(at(1, 2).textContent).toBe('');
    expect(at(1, 2).style.backgroundColor).toBe('rgb(140, 178, 217)');
    expect(at(1, 3).style.backgroundColor).toBe('');
    expect(at(1, 4).style.backgroundImage).toContain('data:image/bmp;base64,');
    expect(at(1, 5).style.backgroundImage).toContain('linear-gradient');
    expect(at(2, 1).style.backgroundColor).toBe('rgb(253, 230, 138)');
    expect(at(2, 1).style.paddingRight).toBe('19px');
    expect(at(2, 2).style.backgroundColor).toBe('rgb(140, 178, 217)');
    expect(at(2, 3).style.backgroundColor).toBe('rgb(253, 230, 138)');
    const grid = document.body.appendChild(document.createElement('div'));
    Object.defineProperty(grid, 'clientWidth', { value: 800 });
    const view = new SheetRowWindow(sheet, grid);
    try {
      grid.scrollLeft = 12 * 7 * 15; grid.scrollTop = 26 * 115; grid.dispatchEvent(new Event('scroll'));
      const merge = () => view.table.querySelector<HTMLTableCellElement>('[data-merge-ref="B90"]')!;
      await vi.waitFor(() => expect(merge().style.borderTopWidth).toBe('0px'));
      expect(merge().style.backgroundColor).toBe('rgb(253, 230, 138)');
      expect(merge().style.borderLeftWidth).toBe('0px');
      expect(merge().querySelector<HTMLElement>('.xlsxv-merged-content')!.style.justifyContent).toBe('center');
      grid.scrollLeft = 12 * 7 * 64; grid.scrollTop = 26 * 2000; grid.dispatchEvent(new Event('scroll'));
      const last = () => view.table.querySelector<HTMLTableCellElement>('tr[aria-rowindex="2001"] td[aria-colindex="65"]')!;
      await vi.waitFor(() => expect(last().textContent).toBe('15'));
      expect(last().style.backgroundColor).toBe('rgb(140, 178, 217)');
      expect(view.table.querySelectorAll('.xlsxv-cell').length).toBeLessThanOrEqual(2000);
    } finally { view.destroy(); }
  });
});
