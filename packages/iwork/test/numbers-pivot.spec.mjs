import { expect, it } from 'vitest';
import { loadIwork } from '../src/parser/load-iwork';
import { blankCellPaint } from '../src/table-paint';
import { createNumbersPivotArchive } from './fixtures/numbers-archive.mjs';

async function preview(options) {
  const document = await loadIwork(await createNumbersPivotArchive(options));
  if (document.kind !== 'numbers') throw new Error('Expected Numbers document');
  const { item } = document.sheets[0].tables[0];
  const rows = item.rows.map(() => Array(item.columns.length).fill(''));
  for (const cell of item.cells) rows[cell.row][cell.column] = cell.textFrame.paragraphs[0].runs[0].text;
  return { item, rows };
}

it('projects both pivot data stores at their saved coordinates', async () => {
  const { item, rows } = await preview();
  expect(rows).toEqual([
    ['Region', 'Q2', 'Q1', 'Grand Total'],
    ['South', '40', '30', '70'],
    ['North', '20', '10', '30'],
    ['Grand Total', '200', '100', '-999.25']
  ]);
  expect(item.rows).toEqual([24, 34.5, 28.25, 37]);
  expect(item.columns).toEqual([80, 80, 80, 121]);
});

it('restores aggregate header spans and grand-total paint while keeping saved cell styles', async () => {
  const { item, rows } = await preview({ aggregateHeader: true });
  expect(rows).toEqual([
    ['Region', 'Q2', 'Q1', 'Grand Total'],
    ['Region', 'Revenue (Sum)', '', ''],
    ['North', '20', '10', '30'],
    ['Grand Total', '200', '100', '-999.25']
  ]);
  const at = (row, column) => item.cells.find(cell => cell.row === row && cell.column === column);
  expect(at(1, 1)).toMatchObject({ colSpan: 2, fill: { color: '#bec0bf' } });
  expect(at(1, 3)).toBeUndefined();
  expect(blankCellPaint(item.blankCellStyles, 1, 3).fill).toMatchObject({ color: '#bec0bf' });
  expect(at(2, 3).fill).toMatchObject({ color: '#dcdcdc' });
  expect(at(3, 3).fill).toMatchObject({ color: '#f5f5f5' });
  expect(at(2, 2).fill).toMatchObject({ color: '#ffcc66' });
});

it('keeps the saved summary track hiding state', async () => {
  const { item } = await preview({ hideTotalColumn: true });
  expect(item.hiddenColumns).toEqual([3]);
});

it('omits a filtered base row and keeps the remaining cached totals', async () => {
  const { item, rows } = await preview({ omitFilteredRow: true });
  expect(item.rows).toEqual([24, 24, 37]);
  expect(rows).toEqual([['Region', 'Q2', 'Q1', 'Grand Total'], ['South', '40', '30', '70'], ['Grand Total', '200', '100', '-999.25']]);
});

it('keeps readable base cells when the saved pivot view repeats a row UUID', async () => {
  const { item, rows } = await preview({ invalidView: true });
  expect(item.pivotSource).toBeUndefined();
  expect(rows).toEqual([['Region', 'Q1', 'Q2'], ['North', '10', '20'], ['South', '30', '40']]);
});
