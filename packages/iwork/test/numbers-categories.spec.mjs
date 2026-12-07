import { expect, it, vi } from 'vitest';
import { loadArchivePackage } from '../src/parser/archive';
import { getRecordValue } from '../src/parser/helpers';
import { loadIwork } from '../src/parser/load-iwork';
import { buildParsedDocument } from '../src/parser/semantic';
import { blankCellPaint } from '../src/table-paint';
import { createNumbersCategoriesArchive } from './fixtures/numbers-archive.mjs';

it('projects the saved Numbers category view without moving source row styles', async () => {
  const document = await loadIwork(await createNumbersCategoriesArchive());
  if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
  const table = document.sheets[0].tables[0].item;
  expect(table.categorySourceRows).toEqual([0, -1, -1, 2, 3, -1, 1, 4]);
  expect(table.rows).toEqual([26, 35, 42, 36, 29, 37, 31, 34]);
  expect(table.columns).toEqual([44, 96, 96, 96]);
  expect(table.categoryGutter.fill).toMatchObject({ color: '#dcdcdc' });
  expect(table.hiddenRows).toEqual([4]);
  expect(table.cells.map(cell => cell.textFrame.paragraphs[0].runs[0].text)).toEqual([
    'Name', 'FALSE', 'Fruit', 'First in view', 'Hidden in view', 'Other', 'Last in view', 'Footer'
  ]);
  expect(table.cells[1]).toMatchObject({ colSpan: 1, fill: { color: '#d2d2d2' },
    borders: { top: { color: '#332266', width: 2 }, bottom: { color: '#224466', width: 1 }, right: { color: '#8899aa' } },
    categoryEndBorder: { color: '#aa8833' } });
  expect(table.cells[2].borders.top).toMatchObject({ color: '#006644', width: 3 });
  expect(table.cells[2].textFrame.padding.left).toBeGreaterThan(table.cells[1].textFrame.padding.left);
  expect(table.cells[3]).toMatchObject({ row: 3, column: 1, colSpan: 2, fill: { color: '#99ccff' } });
});

it('restarts banding for stored and empty cells at each saved category heading', async () => {
  const document = await loadIwork(await createNumbersCategoriesArchive({ banded: true, clearGutterFill: true }));
  const table = document.sheets[0].tables[0].item;
  expect(table.categorySourceRows).toEqual([0, -1, -1, 2, -1, 3, 1, 4]);
  const cell = (row, column) => table.cells.find(cell => cell.row === row && cell.column === column);
  expect(table.categoryGutter.fill.type).toBe('none');
  expect(cell(0, 1).fill.color).toBe('#99ccff');
  expect(cell(1, 0).fill.color).toBe('#d2d2d2');
  expect(cell(3, 1).fill.color).toBe('#99ccff');
  expect(cell(5, 1).fill.type).toBe('none');
  expect(cell(6, 1).fill.color).toBe('#eaf1ff');
  expect(blankCellPaint(table.blankCellStyles, 3, 2).fill.type).toBe('none');
  expect(blankCellPaint(table.blankCellStyles, 1, 2).fill.color).toBe('#eaf1ff');
  expect(cell(7, 1).fill.type).toBe('none');
});

it('keeps vertical merges when the saved category view keeps their rows together', async () => {
  const document = await loadIwork(await createNumbersCategoriesArchive({ verticalMerge: true }));
  const table = document.sheets[0].tables[0].item;
  expect(table.categorySourceRows).toEqual([0, -1, -1, 2, 3, -1, 1, 4]);
  expect(table.cells.find(cell => cell.row === 3 && cell.column === 1)).toMatchObject({ rowSpan: 2, colSpan: 2,
    textFrame: { paragraphs: [{ runs: [{ text: 'First in view' }] }] } });
  expect(table.cells.find(cell => cell.row === 4 && cell.column === 1)?.isMergedContinuation).toBe(true);
});

it('keeps the base grid when a category heading separates the rows of a vertical merge', async () => {
  const document = await loadIwork(await createNumbersCategoriesArchive({ verticalMerge: true, banded: true }));
  const table = document.sheets[0].tables[0].item;
  expect(table.categorySourceRows).toBeUndefined();
  expect(table.cells.find(cell => cell.row === 2 && cell.column === 0)).toMatchObject({ rowSpan: 2, colSpan: 2 });
});

it('keeps categories when the saved collapsed view omits a complete vertical merge', async () => {
  const document = await loadIwork(await createNumbersCategoriesArchive({ verticalMerge: true, collapse: 'clipped' }));
  const table = document.sheets[0].tables[0].item;
  expect(table.categorySourceRows).toEqual([0, -1, -1, 1, 4]);
  expect(table.cells.every(cell => cell.rowSpan === 1)).toBe(true);
  expect(table.cells.at(-1).textFrame.paragraphs[0].runs[0].text).toBe('Footer');
});

it('keeps the base grid when a saved collapsed view omits part of a vertical merge', async () => {
  const pkg = await loadArchivePackage(await createNumbersCategoriesArchive({ verticalMerge: true, collapse: 'clipped' }), 'numbers');
  getRecordValue(pkg.archive, 17).cellRange[0].origin.packedData = 1;
  const table = buildParsedDocument(pkg).sheets[0].tables[0].item;
  expect(table.categorySourceRows).toBeUndefined();
  expect(table.cells.find(cell => cell.row === 1 && cell.column === 0)?.rowSpan).toBe(2);
});

it.each(['full', 'clipped'])('uses the active saved category collapse state (%s view)', async collapse => {
  const document = await loadIwork(await createNumbersCategoriesArchive({ collapse }));
  if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
  const table = document.sheets[0].tables[0].item;
  const cells = table.cells.filter(cell => !table.hiddenRows?.includes(cell.row));
  expect(cells.map(cell => cell.textFrame.paragraphs[0].runs[0].text)).toEqual(['Name', 'FALSE', 'Other', 'Last in view', 'Footer']);
  expect(cells.filter(cell => cell.categoryExpanded !== undefined).map(cell => cell.categoryExpanded)).toEqual([false, true]);
  expect(cells.map(cell => table.rows[cell.row])).toEqual([26, 35, 37, 31, 34]);
});

it.each(['full', 'clipped'])('prepares only rows represented in the saved %s category view', async collapse => {
  const omittedRows = 512;
  const { archive, media } = await loadArchivePackage(await createNumbersCategoriesArchive({ collapse, omittedRows }), 'numbers');
  const row = getRecordValue(archive, 5).rowInfos[4];
  const storage = row.cellStorageBuffer;
  const read = vi.fn(() => storage);
  Object.defineProperty(row, 'cellStorageBuffer', { get: read });
  const document = buildParsedDocument({ archive, media });
  const table = document.sheets[0].tables[0].item;
  const visible = table.cells.filter(cell => !table.hiddenRows?.includes(cell.row));
  expect(visible.map(cell => cell.textFrame.paragraphs[0].runs[0].text)).toEqual(['Name', 'FALSE', 'Other', 'Last in view', 'Footer']);
  expect(table.categorySourceRows.at(-1)).toBe(omittedRows + 4);
  expect(table.cells).toHaveLength(collapse === 'clipped' ? 5 : 8 + 3 * omittedRows);
  if (collapse === 'clipped') expect(read).not.toHaveBeenCalled();
  else expect(read).toHaveBeenCalled();
});

it('keeps the table footer visible after the final category collapses', async () => {
  const document = await loadIwork(await createNumbersCategoriesArchive({ collapse: 'trailing' }));
  if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
  const table = document.sheets[0].tables[0].item;
  expect(table.hiddenRows).toEqual([4, 6]);
  expect(table.cells.at(-2).row).toBe(6);
  expect(table.cells.at(-1).textFrame.paragraphs[0].runs[0].text).toBe('Footer');
});

it('uses the base grid when Numbers categories are disabled', async () => {
  const document = await loadIwork(await createNumbersCategoriesArchive({ enabled: false }));
  if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
  const table = document.sheets[0].tables[0].item;
  expect(table.categorySourceRows).toBeUndefined();
  expect(table.hiddenRows).toEqual([3]);
  expect(table.cells.map(cell => cell.textFrame.paragraphs[0].runs[0].text)).toEqual([
    'Name', 'Last in view', 'First in view', 'Hidden in view', 'Footer'
  ]);
});
