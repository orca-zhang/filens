import { describe, expect, it, vi } from 'vitest';
import { loadXlsxWorkbook } from '../src/parser';
import { appendSheetRows, createSheetTable, SheetRowWindow } from '../src/table';
import { columnIndexToName } from '../src/columns';
import { sheetTracks, VisibleTracks } from '../src/visible-tracks';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import type { ParsedRow, ParsedSheet } from '../src/types';
import { createHiddenTracksWorkbook } from './fixtures/hidden-tracks-workbook.mjs';

describe('hidden workbook tracks', () => {
  it('combines overlapping ranges and maps visible positions at either end', () => {
    const tracks = new VisibleTracks(8, [{ first: 7, last: 10 }, { first: 1, last: 2 },
      { first: 4, last: 5 }, { first: 5, last: 5 }]);
    expect(tracks.count).toBe(2);
    expect([1, 2, 3].map(index => tracks.source(index))).toEqual([3, 6, 9]);
    expect(Array.from({ length: 9 }, (_, i) => tracks.before(i + 1))).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2]);
    expect([...tracks.visibleRanges(2, 7)]).toEqual([{ first: 3, last: 3 }, { first: 6, last: 6 }]);
    expect([...tracks.visibleRanges(4, 5)]).toEqual([]);
  });

  it('retains full-width source coordinates and visible counts beyond 32 bits', () => {
    const boundary = 2 ** 32;
    const tracks = new VisibleTracks(boundary + 10, [
      { first: boundary - 2, last: boundary + 2 }, { first: -5, last: 2 },
      { first: boundary + 9, last: boundary + 15 }, { first: NaN, last: 4 },
    ]);
    expect(tracks.count).toBe(boundary + 1);
    expect(tracks.before(boundary + 3)).toBe(boundary - 5);
    expect(tracks.source(boundary - 4)).toBe(boundary + 3);
    expect(tracks.source(tracks.count)).toBe(boundary + 8);
    expect(tracks.source(tracks.count + 1)).toBe(boundary + 11);
    expect([...tracks.visibleRanges(boundary - 4, boundary + 4)]).toEqual([
      { first: boundary - 4, last: boundary - 3 }, { first: boundary + 3, last: boundary + 4 },
    ]);
  });

  it('preserves hidden metadata on both XML paths and isolates cache copies', async () => {
    const [fast, general] = await Promise.all([false, true].map(async forceGeneral =>
      loadXlsxWorkbook(await createHiddenTracksWorkbook({ formulas: false, forceGeneral }))));
    expect(fast.warnings).toEqual([]);
    expect(fast).toEqual(general);
    const sheet = fast.sheets[0], { rows, columns } = sheetTracks(sheet);
    expect([rows.count, columns.count]).toEqual([3, 5]);
    expect([1, 2, 3].map(i => rows.source(i))).toEqual([3, 4, 1048576]);
    expect([1, 2, 3, 4, 5].map(i => columns.source(i))).toEqual([1, 3, 5, 16383, 16384]);
    const copy = clonePreviewWorkbook(fast);
    expect(copy.sheets[0].hiddenRows).toEqual(sheet.hiddenRows);
    expect(copy.sheets[0].hiddenRows?.[0]).not.toBe(sheet.hiddenRows?.[0]);
    expect(copy.sheets[0].hiddenColumns?.[0]).not.toBe(sheet.hiddenColumns?.[0]);
  });

  it('mounts across populated hidden intervals without filtering every stored row or cell', () => {
    const rows: ParsedRow[] = Array.from({ length: 20_150 }, (_, index) => ({ index: index + 1,
      cells: [{ ref: `A${index + 1}`, row: index + 1, column: 1, value: String(index + 1) }] }));
    rows[0].cells = Array.from({ length: 16_001 }, (_, index) => ({
      ref: columnIndexToName(index + 1) + '1', row: 1, column: index + 1, value: String(index + 1)
    }));
    rows[19_999].cells.push({ ref: columnIndexToName(16_001) + '20000', row: 20_000, column: 16_001, value: '', formula: 'B1+A19999', needsCalculation: true });
    const sheet: ParsedSheet = {
      id: 'hidden', name: 'Hidden tracks', rows, rowCount: rows.length, columnCount: 16_384,
      hiddenRows: [{ first: 2, last: 19_999 }], hiddenColumns: [{ first: 2, last: 16_000 }], columnWidths: [30]
    };
    const included = vi.spyOn(VisibleTracks.prototype, 'includes');
    const grid = document.createElement('div');
    const window = new SheetRowWindow(sheet, grid);
    try {
      const mounted = [...grid.querySelectorAll('tbody tr[aria-rowindex]')];
      expect(mounted.slice(0, 2).map(row => row.getAttribute('aria-rowindex'))).toEqual(['2', '20001']);
      expect(mounted[0].querySelector('td[aria-colindex="16002"]')?.textContent).toBe('16001');
      expect(mounted[1].querySelector('td[aria-colindex="16002"]')?.textContent).toBe('20001');
      expect(included.mock.calls.length).toBeLessThan(1_000);
    } finally { window.destroy(); included.mockRestore(); }
  });

  it('preserves the hidden merge anchor and formula references across visible batches', async () => {
    const { sheets: [sheet, , empty] } = await loadXlsxWorkbook(await createHiddenTracksWorkbook());
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const table = createSheetTable(sheet, 3);
      expect([...table.querySelectorAll('.xlsxv-col-header')].map(element => element.textContent)).toEqual(['A', 'C', 'E', 'XFC', 'XFD']);
      const merge = table.querySelector<HTMLTableCellElement>('[data-merge-ref="B1"]')!;
      expect([merge.rowSpan, merge.colSpan, merge.textContent, merge.style.backgroundColor]).toEqual([2, 2, '8', 'rgb(220, 252, 231)']);
      expect(merge.style.borderLeftWidth).toBe('');
      expect(merge.style.borderTopWidth).toBe('');
      appendSheetRows(table.tBodies[0], sheet, 4, 1048576);
      expect([...table.tBodies[0].rows].map(row => row.getAttribute('aria-rowindex'))).toEqual(['4', '5', '1048577']);
      expect(table.querySelector('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]')?.textContent).toBe('25');
      expect(table.querySelector('[data-merge-ref="D10"]')).toBeNull();
      const window = new SheetRowWindow(empty, document.createElement('div'));
      try {
        expect(window.table.querySelector('.xlsxv-col-header')).toBeNull();
        expect(window.table.querySelector('tbody tr[aria-rowindex]')).toBeNull();
        window.refresh();
      } finally { window.destroy(); }
    } finally { canvas.mockRestore(); }
  });
});
