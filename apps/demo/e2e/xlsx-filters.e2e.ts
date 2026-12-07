import { expect, test } from '@playwright/test';
import { createFilterHeaderWorkbook } from '../../../packages/xlsx/test/fixtures/styled-table-workbook.mjs';

test('shows saved filters on worksheet and table headers through frozen panes', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'filter-headers.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createFilterHeaderWorkbook({ large: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(2, 2).getByRole('img', { name: 'Filter applied, sorted descending', exact: true })).toBeVisible();
  await expect(cell(2, 3).getByRole('img', { name: 'Filter available, sorted ascending', exact: true })).toBeVisible();
  await expect(cell(2, 4).locator('.xlsxv-filter-indicator')).toHaveCount(0);
  await expect(cell(2, 5).locator('.xlsxv-filter-indicator')).toHaveCount(0);
  await expect(cell(3, 2).locator('.xlsxv-filter-indicator')).toHaveCount(0);
  await expect(cell(8, 3)).toHaveText('7.0');
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; element.scrollTop = element.scrollHeight; });
  await expect(cell(2, 2).getByRole('img', { name: 'Filter applied' })).toBeInViewport();
  const final = cell(2, 16_384);
  await expect(final.getByRole('img', { name: 'Filter applied, sorted ascending', exact: true })).toBeInViewport();
  expect(await final.locator('.xlsxv-filter-indicator').evaluate(node => getComputedStyle(node, '::after').content)).toBe('"↑"');
  await expect(final.locator('.xlsxv-filter-indicator')).toHaveCSS('right', '2px');
  await expect(cell(1_048_576, 16_384).locator('.xlsxv-filter-indicator')).toHaveCount(0);

  await page.getByRole('button', { name: 'Filters RTL', exact: true }).click();
  await expect(grid).toHaveCSS('direction', 'rtl');
  await expect(cell(1, 2).getByRole('img', { name: 'Filter applied, sorted descending', exact: true })).toHaveCSS('left', '2px');
  await expect(cell(1, 6).getByRole('img', { name: 'Filter available' })).toBeVisible();
  await expect(grid.locator('tr[aria-rowindex="4"]')).toHaveCount(0);
  await expect(cell(2, 7)).toHaveText('6');
});
