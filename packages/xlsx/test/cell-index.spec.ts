import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { openZipArchive } from '@filens/core';
import { WorksheetCellIndex } from '../src/cell-index';
import { resolveCellValue } from '../src/cell-value';
import { readXlsxWorkbook } from '../src/parser';
import type { ParsedCell, ParsedSheet } from '../src/types';
import { clonePreviewWorkbook } from '../src/workbook-cache';

const cell = (column: number, value = String(column)): ParsedCell => ({ ref: '', row: 1, column, value });
const sheet = (rows: ParsedSheet['rows']): ParsedSheet => ({ id: 'index', name: 'Index', rows, rowCount: 0, columnCount: 0 });

describe('worksheet cell index', () => {
  it.each([false, true])('reads formula endpoints without walking other parsed rows (streamed: %s)', async streamed => {
    const zip = new JSZip();
    zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Summary" sheetId="1" r:id="s1"/>'
      + '<sheet name="Ledger" sheetId="2" r:id="s2"/><sheet name="Corrections" sheetId="3" r:id="s3"/></sheets></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/summary.xml"/>'
      + '<Relationship Id="s2" Target="worksheets/ledger.xml"/><Relationship Id="s3" Target="worksheets/corrections.xml"/>'
      + '</Relationships>');
    zip.file('xl/styles.xml', '<styleSheet><cellXfs><xf numFmtId="0"/></cellXfs></styleSheet>');
    zip.file('xl/worksheets/summary.xml', '<worksheet><sheetData><row r="1">'
      + '<c r="A1"><f>Ledger!A1+Ledger!XFD1048576</f></c>'
      + '<c r="B1"><f>Corrections!D4+Corrections!B4</f></c></row></sheetData></worksheet>');
    zip.file('xl/worksheets/ledger.xml', '<worksheet><sheetData><row r="1"><c r="A1"><v>2</v></c></row>'
      + '<row r="12" customFormat="1" s="0"/><row r="27"><c r="D27"><v>33</v></c></row>'
      + '<row r="1048576"><c r="XFD1048576"><v>40</v></c></row></sheetData></worksheet>');
    zip.file('xl/worksheets/corrections.xml', '<worksheet><sheetData>'
      + '<row r="4"><c r="D4"><v>8</v></c><c r="B4"><v>2</v></c><c r="D4"><v>40</v></c></row>'
      + '<row r="3"><c r="D3"><v>9</v></c></row><row r="4"><c r="D4"><v>41</v></c></row>'
      + '</sheetData></worksheet>');
    const data = await zip.generateAsync({ type: 'uint8array' });
    const zipEntries = await openZipArchive(data);
    if (!streamed) for (const entry of zipEntries.values()) entry.chunks = undefined;
    const workbook = await readXlsxWorkbook(data, { descriptor: { source: data }, zipEntries }, {});
    for (const { sheets: [summary, ledger] } of [workbook, clonePreviewWorkbook(workbook)]) {
      const middle = ledger.rows.find(row => row.index === 27)!, cells = middle.cells;
      let reads = 0;
      Object.defineProperty(middle, 'cells', { get: () => { reads++; return cells; } });
      expect(resolveCellValue(summary, summary.rows[0].cells[0])).toBe('42');
      expect(reads).toBe(0);
      expect(resolveCellValue(summary, summary.rows[0].cells[1])).toBe('43');
      const ledgerIndex = new WorksheetCellIndex(ledger);
      expect(ledgerIndex.get(27, 4)).toBe(cells[0]);
      expect(ledgerIndex.rowStyle(12)).toBe(0);
      expect(ledgerIndex.get(12, 1)).toBeUndefined();
      expect([...ledgerIndex.occupiedPositions(1, 27, 1, 4, true)]).toEqual([107, 0]);
    }
  });

  it('handles high bitmap bits, full words, gaps and inclusive page boundaries', () => {
    const cells = Array.from({ length: 64 }, (_, i) => cell(i + 1));
    cells.push(cell(1025));
    const index = new WorksheetCellIndex(sheet([{ index: 1, cells }]));
    for (let column = 0; column <= 1026; column++) {
      expect(index.get(1, column)).toBe(cells.find(cell => cell.column === column));
    }
    for (const [first, last] of [[1, 32], [32, 33], [33, 64], [64, 1025], [65, 1024], [1025, 1026]]) {
      const actual: ParsedCell[] = [];
      index.forEachInRange(1, 1, first, last, cell => actual.push(cell));
      expect(actual).toEqual(cells.filter(cell => cell.column >= first && cell.column <= last));
    }
    expect(index.get(2, 1)).toBeUndefined();
    expect(new WorksheetCellIndex(sheet([])).get(1, 1)).toBeUndefined();
  });

  it('matches a coordinate-map oracle for unordered rows, duplicate cells and sparse rectangles', () => {
    let seed = 42;
    const random = (max: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % max; };
    const model = sheet(Array.from({ length: 160 }, (_, i) => ({
      index: random(64) + 1,
      cells: Array.from({ length: 24 }, (_, j) => cell(random(256) + 1, `${i}:${j}`))
    })));
    const snapshot = JSON.stringify(model), expected = new Map<string, { row: number; cell: ParsedCell }>();
    for (const row of model.rows) for (const cell of row.cells) expected.set(`${row.index}:${cell.column}`, { row: row.index, cell });
    const ordered = [...expected.values()].sort((a, b) => a.row - b.row || a.cell.column - b.cell.column);
    const index = new WorksheetCellIndex(model);
    for (let i = 0; i < 400; i++) {
      const firstRow = random(80) + 1, lastRow = firstRow + random(32);
      const firstColumn = random(280) + 1, lastColumn = firstColumn + random(128);
      expect(index.get(firstRow, firstColumn)).toBe(expected.get(`${firstRow}:${firstColumn}`)?.cell);
      const actual: ParsedCell[] = [];
      index.forEachInRange(firstRow, lastRow, firstColumn, lastColumn, cell => actual.push(cell));
      expect(actual).toEqual(ordered.filter(entry => entry.row >= firstRow && entry.row <= lastRow &&
        entry.cell.column >= firstColumn && entry.cell.column <= lastColumn).map(entry => entry.cell));
    }
    expect(JSON.stringify(model)).toBe(snapshot);
  });

  it('clips row-local offsets across sparse rows in both directions', () => {
    const left = cell(2), right = cell(64), middle = cell(33), last = cell(35);
    const index = new WorksheetCellIndex(sheet([
      { index: 1, cells: [left, right] }, { index: 2, cells: [] },
      { index: 4, cells: [middle] }, { index: 6, cells: [cell(1), last, cell(129)] }
    ]));
    expect(index.get(6, 35)).toBe(last);
    expect(index.get(1, 35)).toBeUndefined();
    const forward: ParsedCell[] = [], reverse: ParsedCell[] = [];
    index.forEachInRange(1, 6, 32, 96, cell => forward.push(cell));
    index.forEachInRange(1, 6, 32, 96, cell => { reverse.push(cell); return cell !== middle; }, true);
    expect(forward).toEqual([right, middle, last]);
    expect(reverse).toEqual([last, middle]);
    expect([...index.occupiedPositions(1, 6, 32, 96)]).toEqual([32, 196, 328]);
  });

  it('skips row blocks outside the queried columns in both traversal orders', () => {
    const firstRow = 483, lastRow = 2101;
    const farColumn = 2 ** 32 + 32;
    const firstMatch = cell(farColumn, 'First'), lastMatch = cell(farColumn, 'Last');
    const checked = new Set<number>();
    const rows = Array.from({ length: 1280 }, (_, index) => {
      const cells = [cell(1), index === 250 ? firstMatch : index === 780 ? lastMatch : cell(2)];
      return { index: index * 2 + 1, get cells() { checked.add(index); return cells; } };
    });
    const model = { ...sheet(rows), columnCount: farColumn };
    const index = new WorksheetCellIndex(model);
    checked.clear();
    expect([...index.occupiedPositions(1611, 2199, farColumn, farColumn)]).toEqual([]);
    expect(checked.size).toBeLessThanOrEqual(512);
    checked.clear();
    index.forEachInRange(firstRow, lastRow, farColumn, farColumn, match => { expect(match).toBe(firstMatch); return false; });
    expect(checked.size).toBeLessThanOrEqual(256);
    const positions = [501 - firstRow, 1561 - firstRow];
    expect([...index.occupiedPositions(firstRow, lastRow, farColumn, farColumn)]).toEqual(positions);
    checked.clear();
    expect([...index.occupiedPositions(firstRow, lastRow, farColumn, farColumn, true)]).toEqual(positions.slice().reverse());
    expect(checked.size).toBeLessThan(300);
    checked.clear();
    const found: ParsedCell[] = [];
    index.forEachInRange(firstRow, lastRow, farColumn, farColumn, cell => found.push(cell));
    expect(found).toEqual([firstMatch, lastMatch]);
    expect(checked.size).toBeLessThan(300);
    found.length = 0;
    index.forEachInRange(firstRow, lastRow, farColumn, farColumn, cell => { found.push(cell); return false; }, true);
    expect(found).toEqual([lastMatch]);
    expect([...index.occupiedPositions(513, 1559, farColumn, farColumn)]).toEqual([]);
  });

  it('skips empty interior columns after indexing and preserves mixed row traversal', () => {
    const checked = new Set<number>();
    const rows = Array.from({ length: 1280 }, (_, index) => {
      const columns = index === 249 ? [1, 2, 3, 8000, 16384] : index === 779 ? [1, 8010, 16384] : [1, 16384];
      const cells = columns.map(column => cell(column));
      return { index: 2 * index + 1, get cells() { checked.add(index); return cells; } };
    });
    const index = new WorksheetCellIndex({ ...sheet(rows), columnCount: 16384 });
    expect([...index.occupiedPositions(1, 2559, 6000, 7000)]).toEqual([]);
    checked.clear();
    expect([...index.occupiedPositions(101, 2500, 6000, 7000, true)]).toEqual([]);
    index.forEachInRange(101, 2500, 6000, 7000, () => { throw new Error('Expected an empty range.'); });
    expect(checked.size).toBe(0);

    const found: Array<[number, number]> = [];
    index.forEachInRange(101, 2500, 7900, 8200, (_, row, column) => found.push([row, column]), true);
    expect(found).toEqual([[1559, 8010], [499, 8000]]);
    expect(checked.size).toBeLessThanOrEqual(462);
    expect([...index.occupiedPositions(101, 2500, 7900, 8200)]).toEqual([398 * 301 + 100, 1458 * 301 + 110]);
    expect([...index.occupiedPositions(1, 2559, 16384, 16384)]).toHaveLength(1280);
  });

  it.each([false, true])('clips consecutive columns beside sparse cells and row offsets (gap: %s)', gap => {
    const before = Array.from({ length: 40 }, (_, index) => cell(30 + index));
    const middle = [cell(2), cell(32), cell(65)];
    const after = [cell(31), cell(32), cell(33)];
    const input = [{ index: 7, cells: before }, { index: 8, cells: middle }, { index: gap ? 12 : 9, cells: after }];
    const index = new WorksheetCellIndex(sheet(input));
    expect(index.get(7, 29)).toBeUndefined();
    expect(index.get(7, 69)).toBe(before.at(-1));
    expect(index.get(8, 33)).toBeUndefined();
    expect(index.get(8, 65)).toBe(middle[2]);
    expect(index.get(input[2].index, 32)).toBe(after[1]);
    expect(index.get(input[2].index + 1, 32)).toBeUndefined();
    const found: ParsedCell[] = [];
    index.forEachInRange(6, 13, 32, 34, cell => found.push(cell), true);
    expect(found).toEqual([after[2], after[1], middle[1], before[4], before[3], before[2]]);
    expect([...index.occupiedPositions(6, 13, 32, 34)]).toEqual([3, 4, 5, 6, (input[2].index - 6) * 3, (input[2].index - 6) * 3 + 1]);
    expect([...index.occupiedPositions(6, 13, 32, 34, true)]).toEqual([...index.occupiedPositions(6, 13, 32, 34)].reverse());
  });

  it('keeps sparse coordinates above 32 bits distinct without allocating their gaps', () => {
    const first = cell(1), far = cell(2 ** 32 + 32);
    const index = new WorksheetCellIndex(sheet([
      { index: 1, cells: [first] }, { index: 2 ** 32 + 1, cells: [far] }
    ]));
    expect(index.get(1, 1)).toBe(first);
    expect(index.get(2 ** 32 + 1, 2 ** 32 + 32)).toBe(far);
    expect(index.get(1, 32)).toBeUndefined();
    const found: ParsedCell[] = [];
    index.forEachInRange(2, 2 ** 32 + 1, 2, 2 ** 32 + 32, cell => found.push(cell));
    expect(found).toEqual([far]);
  });

  it('stores Excel bitmap pages and their row offsets in 16 bits each', () => {
    const cells = [1, 32, 33, 34, 16384].map(column => cell(column));
    const index = new WorksheetCellIndex({ ...sheet([{ index: 1, cells }]), columnCount: 16384 });
    expect(index.get(1, 16384)).toBe(cells[4]);
    expect([...index.occupiedPositions(1, 1, 32, 16384, true)]).toEqual([16352, 2, 1, 0]);
    const bytes = Object.values(index).filter(ArrayBuffer.isView).reduce((sum, view) => sum + view.byteLength, 0);
    expect(bytes).toBe(8 + 3 * (2 + 4 + 2));
  });

  it('preserves bitmap pages and row offsets above their compact limits', () => {
    const edge = 2 ** 21, far = Number.MAX_SAFE_INTEGER;
    const columns = [1, 32, 33, edge, edge + 1, far].map(column => cell(column));
    const first = 65537, last = first + 32;
    const longRow = Array.from({ length: first - 1 }, (_, i) => cell(i + 1));
    longRow.push(cell(first), cell(last));
    const index = new WorksheetCellIndex(sheet([{ index: 1, cells: columns }, { index: 2, cells: longRow }]));
    for (const entry of columns) expect(index.get(1, entry.column)).toBe(entry);
    expect(index.get(2, first)).toBe(longRow[first - 1]);
    expect(index.get(2, last)).toBe(longRow.at(-1));
    expect([...index.occupiedPositions(1, 1, edge, edge + 1)]).toEqual([0, 1]);
    expect([...index.occupiedPositions(1, 1, far - 1, far)]).toEqual([1]);
    expect([...index.occupiedPositions(2, 2, first - 1, last, true)]).toEqual([33, 1, 0]);
  });

  it('keeps bitmap offsets before and after empty and duplicate rows in ordered input', () => {
    const first = cell(65), replacement = cell(33, 'replacement'), last = cell(97);
    const input = sheet([
      { index: 1, cells: [cell(2), cell(3), cell(4), cell(5), first] },
      { index: 2, cells: [] },
      { index: 3, cells: [cell(1), cell(33, 'original')] },
      { index: 3, cells: [replacement] },
      { index: 6, cells: [cell(1), cell(2), cell(3), cell(32), last] }
    ]);
    const snapshot = JSON.stringify(input), index = new WorksheetCellIndex(input);
    expect(index.get(1, 65)).toBe(first);
    expect(index.get(2, 33)).toBeUndefined();
    expect(index.get(3, 33)).toBe(replacement);
    expect(index.get(6, 97)).toBe(last);
    const found: ParsedCell[] = [];
    index.forEachInRange(1, 6, 33, 97, cell => found.push(cell), true);
    expect(found).toEqual([last, replacement, first]);
    expect([...index.occupiedPositions(1, 6, 33, 97)]).toEqual([32, 130, 389]);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('stores column bitmap offsets only for the rows that use them', () => {
    const withBitmaps = [2, 32, 33, 98, 2048];
    const rows = Array.from({ length: 2048 }, (_, offset) => {
      const index = offset + 1;
      return { index, cells: (withBitmaps.includes(index) ? [1, 31, 32, 33, 97] : [1, 33]).map(column => cell(column)) };
    });
    const index = new WorksheetCellIndex({ ...sheet(rows), columnCount: 97 });
    for (const row of rows) {
      expect(index.get(row.index, 31)).toBe(row.cells.find(cell => cell.column === 31));
      expect(index.get(row.index, 33)).toBe(row.cells.find(cell => cell.column === 33));
      expect(index.get(row.index, 97)).toBe(row.cells.find(cell => cell.column === 97));
    }
    const expected = withBitmaps.flatMap(row => [0, 1, 2].map(column => (row - 1) * 3 + column));
    expect([...index.occupiedPositions(1, 2048, 31, 33)]).toEqual(rows.flatMap(row =>
      row.cells.filter(cell => cell.column >= 31 && cell.column <= 33).map(cell => (row.index - 1) * 3 + cell.column - 31)));
    const found: number[] = [];
    index.forEachInRange(1, 2048, 31, 33, (_, row, column) => {
      if (withBitmaps.includes(row)) found.push((row - 1) * 3 + column - 31);
    }, true);
    expect(found).toEqual(expected.reverse());
    const indexBytes = Object.values(index).filter(ArrayBuffer.isView).reduce((bytes, view) => bytes + view.byteLength, 0);
    expect(indexBytes).toBeLessThan(1024);
  });

  it('merges out-of-order row declarations and ignores invalid coordinates', () => {
    const first = cell(1, 'first'), replacement = cell(1, 'last'), boundary = cell(32), next = cell(33);
    const model = sheet([
      { index: 1, cells: [first] }, { index: 2, cells: [next] },
      { index: NaN, cells: [cell(2)] },
      { index: 1, cells: [boundary, cell(1, 'middle'), cell(0), replacement] }, { index: 3, cells: [] }
    ]);
    const original = JSON.stringify(model), index = new WorksheetCellIndex(model), found: ParsedCell[] = [];
    index.forEachInRange(1, 3, 1, 33, cell => found.push(cell));
    expect(found).toEqual([replacement, boundary, next]);
    expect(index.get(1, 1)).toBe(replacement);
    expect(JSON.stringify(model)).toBe(original);
  });
});
