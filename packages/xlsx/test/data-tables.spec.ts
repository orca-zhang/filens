import { expect, it } from 'vitest';
import { displaySpillCell } from '../src/cell-value';
import { readXlsxWorkbook, resolveCellValue } from '../src/parser';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import { createDataTableWorkbook } from './fixtures/data-table-workbook.mjs';

it.each([false, true])('recalculates what-if table cells without mutating worksheet inputs (streamed: %s)', async streamed => {
  const source = await createDataTableWorkbook({ streamed });
  const workbook = clonePreviewWorkbook(await readXlsxWorkbook(source, undefined, {}));
  const [sheet, model] = workbook.sheets;
  const cell = (row: number, column: number) => sheet.rows.find(entry => entry.index === row)?.cells.find(entry => entry.column === column);
  const projected = (row: number, column: number) => displaySpillCell(sheet, row, column, cell(row, column));
  expect(sheet.arrayFormulas).toHaveLength(4);
  expect(sheet.arrayFormulas?.[0].dataTable).toEqual({ rowInput: { row: 1, column: 1 }, columnInput: { row: 1, column: 2 } });
  expect(resolveCellValue(sheet, cell(2, 1)!)).toBe('136');
  expect([projected(5, 6)?.value, projected(5, 7)?.value, projected(6, 6)?.value, projected(6, 7)?.value])
    .toEqual(['11', '99', '12', '14']);
  expect(projected(9, 5)).toMatchObject({ value: '#N/A', valueType: 'error' });
  expect(projected(10, 5)).toMatchObject({ value: 'OK', valueType: 'text' });
  expect(projected(12, 5)).toMatchObject({ value: '#REF!', valueType: 'error' });
  expect(cell(1048576, 16384)).toBeUndefined();
  expect(projected(1048576, 16384)?.value).toBe('13');
  expect(resolveCellValue(sheet, cell(3, 1)!)).toBe('5');
  expect(cell(1, 1)?.value).toBe('2');
  expect(cell(1, 2)).toBeUndefined();
  expect(cell(4, 5)?.value).toBe('5');
  expect(model.rows[0].cells[0].value).toBe('2');
});
