import { openZipArchive } from '@filens/core';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadXlsxWorkbook, readXlsxWorkbook } from '../src/parser';
import { appendSheetRows, createSheetTable, SheetRowWindow } from '../src/table';
import { horizontalBarriers } from '../src/horizontal-overflow';
import { SheetMerges, sheetMerges } from '../src/merged-cells';
import { PackedWorksheetMerges, packedWorksheetMerges } from '../src/packed-worksheet-merges';
import { RowRangeIndex } from '../src/row-range-index';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import type { ParsedSheet } from '../src/types';
import { createMergedWorkbookFixture } from './fixtures/workbook.mjs';
import { createMergeBatchWorkbook } from './fixtures/merge-batch-workbook.mjs';

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

describe('merged workbook cells', () => {
  it.each([true, false])('retains the parsed merge order in preview and cached copies (ordered: %s)', async ordered => {
    const zip = await JSZip.loadAsync(await createMergedWorkbookFixture());
    const part = 'xl/worksheets/sheet.xml';
    if (!ordered) {
      const xml = await zip.file(part)!.async('string');
      const first = '<mergeCell ref="A1:D3"/>', second = '<mergeCell ref="B90:H130"/>';
      zip.file(part, xml.replace(first + second, second + first));
    }
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const model = await readXlsxWorkbook(bytes, { descriptor: { source: bytes } }, {});
    const visit = vi.spyOn(RowRangeIndex.prototype, 'forEach');
    for (const { sheets: [sheet] } of [model, clonePreviewWorkbook(model)]) {
      const index = new SheetMerges(sheet);
      expect(index.window(1, 3, 1, 4).get(1)?.[0].cell?.value).toBe('Merged heading');
      const ranges = Reflect.get(visit.mock.contexts.at(-1)!, 'ranges');
      if (ordered) expect(ranges).toBe(sheet.merges);
      else expect(ranges).not.toBe(sheet.merges);
      expect(sheet.merges?.map(range => range.firstRow)).toEqual(ordered ? [1, 90, 180, 500, 1900] : [90, 1, 180, 500, 1900]);
    }
  });

  it('reuses the rendered merge index for text barriers and retains declared array barriers', () => {
    const merge = { firstRow: 1, lastRow: 6, firstColumn: 4, lastColumn: 5 };
    const array = { firstRow: 2, lastRow: 4, firstColumn: 7, lastColumn: 8 };
    const sheet: ParsedSheet = { id: 'barriers', name: 'Barriers', rows: [], rowCount: 6, columnCount: 10,
      merges: [merge], arrayFormulas: [array] };
    const visit = vi.spyOn(RowRangeIndex.prototype, 'forEach');

    expect(sheetMerges(sheet)?.window(3, 4, 5, 10).get(3)?.[0].source).toBe(merge);
    expect(horizontalBarriers(sheet, 3, [4, 8])).toEqual([merge, array]);
    expect(visit.mock.contexts[1]).toBe(visit.mock.contexts[0]);
    expect(horizontalBarriers(sheet, 5, [6, 10])).toEqual([]);
  });

  it('indexes packed, unordered merges in the same order as object ranges, including tied starts', () => {
    const short = { firstRow: 1, lastRow: 1, firstColumn: 1, lastColumn: 2 };
    const tall = { ...short, lastRow: 1_048_576 };
    const far = { firstRow: 1_048_575, lastRow: 1_048_576, firstColumn: 16_383, lastColumn: 16_384 };
    const middle = Array.from({ length: 70 }, (_, i) => ({ ...short, firstRow: 100 - i, lastRow: 100 - i }));
    const ranges = [far, ...middle, ...Array(16).fill(short), tall];
    const sheet: ParsedSheet = { id: 'packed', name: 'Packed', rows: [], rowCount: 1, columnCount: 1 };
    const packed = new PackedWorksheetMerges();
    for (const range of ranges) packed.push(range);
    packed.attach(sheet);
    const plain = { id: sheet.id, name: sheet.name, rows: [], rowCount: sheet.rowCount, columnCount: sheet.columnCount, merges: ranges };
    const [cached] = clonePreviewWorkbook({ sheets: [sheet], warnings: [] }).sheets;
    for (const model of [sheet, cached]) {
      expect(sheetMerges(model)?.window(1, 2, 1, 2)).toEqual(sheetMerges(plain)?.window(1, 2, 1, 2));
      expect(sheetMerges(model)?.intersects(90, 100, [1, 2])).toBe(true);
      expect(sheetMerges(model)?.intersects(90, 100, [3, 3])).toBe(false);
      expect(horizontalBarriers(model, 1_048_576, [1, 16_384])).toEqual([tall, far]);
      expect(horizontalBarriers(model, 1_048_576, [16_384, 16_384])).toEqual([far]);
      expect(packedWorksheetMerges.get(model)).toBe(packed);
    }
    const stop = vi.fn(() => false);
    expect(packed.forEach(1, 1_048_576, stop)).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(sheet.merges).toEqual(ranges);
    sheet.merges![0].lastRow = 10;
    expect(cached.merges![0]).toEqual(far);
  });

  it.each([[false, 0], [true, 0], [false, 1], [true, 1], [false, 9_000], [true, 9_000]] as const)(
    'parses large merge batches before the last chunk (prefixed: %s, filter entries: %s)', async (prefixed, filterEntries) => {
    const beforeMerges = filterEntries > 0;
    const dateFilters = prefixed && filterEntries > 1;
    const bytes = await createMergeBatchWorkbook(24_000, { prefixed, beforeMerges, filterEntries, dateFilters });
    const full = await loadXlsxWorkbook(bytes);
    const entries = await openZipArchive(bytes), entry = entries.get('xl/worksheets/s1.xml')!;
    const xml = await entry.bytes();
    const read = vi.spyOn(entry, 'bytes');
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const validate = vi.spyOn(XMLValidator, 'validate');
    const filterRecord = dateFilters ? '<main:dateGroupItem ' : 'Customer group ';
    const filterValidations = () => validate.mock.calls.flatMap(([source]) =>
      typeof source === 'string' && source.includes(filterRecord) ? [source] : []);
    const raw = Buffer.from(xml.buffer, xml.byteOffset, xml.byteLength);
    const mergeStart = raw.indexOf(prefixed ? '<main:mergeCells ' : '<mergeCells ');
    if (filterEntries > 1) expect(mergeStart).toBeGreaterThan(512 * 1024);
    const head = mergeStart + 600_005;
    expect(xml.length).toBeGreaterThan(head);
    entry.chunks = async function* () {
      if (beforeMerges) {
        const split = raw.indexOf(prefixed ? '<main:filterColumn' : '<filterColumn') + 8;
        expect(split).toBeGreaterThan(8);
        yield xml.subarray(0, split);
        for (let offset = split; offset < head; offset += 32_768) yield xml.subarray(offset, Math.min(offset + 32_768, head));
      } else yield xml.subarray(0, head);
      expect(parse.mock.calls.some(([source]) => typeof source === 'string' && source.includes('B&#49;:C2'))).toBe(true);
      if (filterEntries > 1) expect(filterValidations().length).toBeGreaterThan(0);
      yield xml.subarray(head);
    };
    const partial: number[] = [];
    const preview = await readXlsxWorkbook(bytes, { descriptor: { source: bytes, extension: 'xlsx' },
      zipEntries: entries, signal: new AbortController().signal },
      { onRows: sheet => partial.push(sheet.merges?.length ?? 0) });
    expect(read).not.toHaveBeenCalled();
    const [sheet] = preview.sheets;
    expect(partial).toEqual([0]);
    expect(packedWorksheetMerges.has(sheet)).toBe(true);
    const final = sheetMerges(sheet)?.window(1_048_575, 1_048_576, 16_383, 16_384).get(1_048_575)?.[0];
    expect(final?.cell?.value).toBe('8');
    expect(packedWorksheetMerges.has(sheet)).toBe(true);
    expect(sheet.merges).toEqual(full.sheets[0].merges);
    expect(sheet.autoFilterRows).toEqual(beforeMerges ? { first: 2, last: 3 } : undefined);
    expect(sheet.autoFilterRows).toEqual(full.sheets[0].autoFilterRows);
    expect(sheet.autoFilter).toEqual(full.sheets[0].autoFilter);
    if (beforeMerges) {
      expect(sheet.autoFilter?.columns).toEqual(new Map([[2, 'active']]));
      expect(sheet.autoFilter?.sortDescending).toEqual(new Map([[2, false]]));
    }
    if (filterEntries > 1) {
      expect(parse.mock.calls.some(([source]) => typeof source === 'string' && source.includes(filterRecord))).toBe(false);
      expect(Math.max(...filterValidations().map(source => source.length))).toBeLessThanOrEqual(512 * 1024 + 32);
      if (dateFilters) expect(parse.mock.calls.some(([source]) => typeof source === 'string' && source.includes('other:filterSettings'))).toBe(true);
    }
    expect(sheet.merges).toHaveLength(24_002);
    expect(preview.warnings).toEqual(['Ignored 1 invalid merged range(s) in sheet Merge batches.']);
    expect(preview.warnings).toEqual(full.warnings);
    expect([sheet.rowCount, sheet.columnCount]).toEqual([1_048_576, 16_384]);
    expect(sheet.conditionalRules).toEqual(full.sheets[0].conditionalRules);
  });

  it('restarts a merge group with an unrecognized child near the end', async () => {
    const zip = await JSZip.loadAsync(await createMergeBatchWorkbook(24_000));
    const path = 'xl/worksheets/s1.xml';
    const xml = (await zip.file(path)!.async('string')).replace('</mergeCells>', '<other:ignored/></mergeCells>');
    zip.file(path, xml);
    const source = await zip.generateAsync({ type: 'uint8array' });
    const full = await loadXlsxWorkbook(source);
    const entries = await openZipArchive(source), entry = entries.get(path)!;
    const bytes = new TextEncoder().encode(xml);
    entry.chunks = async function* () {
      yield bytes.subarray(0, 700_005);
      yield bytes.subarray(700_005);
    };
    const read = vi.spyOn(entry, 'bytes');
    const preview = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries: entries }, {});
    expect(read).toHaveBeenCalledTimes(1);
    expect(preview.sheets[0].merges).toEqual(full.sheets[0].merges);
    expect(preview.sheets[0].conditionalRules).toEqual(full.sheets[0].conditionalRules);
    expect(preview.warnings).toEqual(full.warnings);
  });

  it('splits eager spans at HTML limits and suppresses overlapping declarations', () => {
    const index = new SheetMerges({ id: 'large', name: 'Large', rows: [], rowCount: 100_000, columnCount: 1100,
      merges: [{ firstRow: 1, lastRow: 100_000, firstColumn: 1, lastColumn: 1100 },
        { firstRow: 2, lastRow: 3, firstColumn: 2, lastColumn: 4 }] });
    const rows = index.window(65_534, 65_536, 1, 1100, true);
    expect(rows.size).toBe(3);
    expect(rows.get(65_534)?.map(range => [range.firstRow, range.lastRow, range.firstColumn, range.lastColumn]))
      .toEqual([[1, 65_534, 1, 1000], [1, 65_534, 1001, 1100]]);
    expect(rows.get(65_535)?.[0].firstRow).toBe(65_535);
    expect(index.window(1, 3, 1, 20).get(2)).toHaveLength(1);
  });

  it('preserves identical sparse ranges through the numeric fast path and general XML parser', async () => {
    const fast = await loadXlsxWorkbook(await createMergedWorkbookFixture());
    const general = await loadXlsxWorkbook(await createMergedWorkbookFixture({ general: true }));
    expect(fast).toEqual(general);
    const sheet = fast.sheets[0];
    expect(sheet.merges).toHaveLength(5);
    expect(sheet.merges?.[3]).toEqual({ firstRow: 500, lastRow: 1700, firstColumn: 1, lastColumn: 64 });
    expect(sheet.rows).toHaveLength(7);
    const table = createSheetTable(sheet, 100), heading = table.querySelector<HTMLTableCellElement>('[data-merge-ref="A1"]')!;
    expect([heading.rowSpan, heading.colSpan, heading.textContent]).toEqual([3, 4, 'Merged heading']);
    expect(heading.style.fontFamily).toContain('Courier New');
    expect(table.textContent).not.toContain('Covered value');
    expect(table.querySelector('tr[aria-rowindex="3"] td[aria-colindex="2"]')).toBeNull();
    appendSheetRows(table.tBodies[0], sheet, 101, 200);
    expect(table.querySelectorAll('[data-merge-ref="B90"]')).toHaveLength(1);
    expect(table.querySelector<HTMLTableCellElement>('[data-merge-ref="B90"]')!.rowSpan).toBe(41);
    expect(table.querySelector('tr[aria-rowindex="102"] td[aria-colindex="3"]')).toBeNull();
  });

  it('retains offscreen merge anchors and formula dependencies without expanding huge ranges', async () => {
    const sheet = (await loadXlsxWorkbook(await createMergedWorkbookFixture({ formulas: true }))).sheets[0];
    const grid = document.body.appendChild(document.createElement('div'));
    Object.defineProperties(grid, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    const view = new SheetRowWindow(sheet, grid);
    try {
      grid.scrollTop = 26 * 105; grid.dispatchEvent(new Event('scroll'));
      await expect.poll(() => view.table.querySelector('[data-merge-ref="B90"]')?.parentElement?.getAttribute('aria-rowindex')).toBe('97');
      await expect.poll(() => view.table.querySelector('[data-merge-ref="B90"]')?.textContent).toBe('15');
      const boundary = view.table.querySelector<HTMLTableCellElement>('[data-merge-ref="B90"]')!;
      expect([boundary.rowSpan, boundary.colSpan]).toEqual([35, 7]);
      expect(boundary.style.fontFamily).toContain('Courier New');
      grid.scrollTop = 26 * 1000; grid.scrollLeft = 96 * 64; grid.dispatchEvent(new Event('scroll'));
      await expect.poll(() => view.table.querySelector('[data-merge-ref="A500"]')?.textContent).toBe('Tall merge');
      const distant = view.table.querySelector<HTMLTableCellElement>('[data-merge-ref="A500"]')!;
      expect([distant.rowSpan, distant.colSpan]).toEqual([100, 20]);
      expect(view.table.querySelectorAll('tbody tr[aria-rowindex]')).toHaveLength(100);
      expect(view.table.querySelectorAll('.xlsxv-cell').length).toBeLessThanOrEqual(2000);
      view.refresh();
      expect(view.table.querySelector('[data-merge-ref="A500"]')?.textContent).toBe('Tall merge');
    } finally { view.destroy(); }
  });

  it('includes blank merge endpoints in sheet dimensions and ignores invalid source ranges', async () => {
    const zip = await JSZip.loadAsync(await createMergedWorkbookFixture());
    zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetData><row r="1"><c r="A1"><v>7</v></c></row></sheetData><mergeCells>'
      + ['B2:XFD1048576', 'C8:A1', 'A0:B2', 'A1:XFE2', 'A1:B1048577', '$A$$1:B2'].map(ref => `<mergeCell ref="${ref}"/>`).join('')
      + '</mergeCells></worksheet>');
    const result = await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }));
    const sheet = result.sheets[0];
    expect([sheet.rowCount, sheet.columnCount, sheet.rows.length, sheet.merges?.length]).toEqual([1048576, 16384, 1, 1]);
    expect(result.warnings).toEqual(['Ignored 5 invalid merged range(s) in sheet Merged.']);
    const grid = document.body.appendChild(document.createElement('div')), view = new SheetRowWindow(sheet, grid);
    try {
      const merge = view.table.querySelector<HTMLTableCellElement>('.xlsxv-merged-cell')!;
      expect([merge.rowSpan, merge.colSpan, merge.textContent]).toEqual([99, 19, '']);
      expect(view.table.querySelectorAll('tbody tr[aria-rowindex]')).toHaveLength(100);
    } finally { view.destroy(); }
  });
});
