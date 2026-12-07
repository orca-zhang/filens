import { expect, test } from '@playwright/test';
import { createConditionalFormattingWorkbook, createConditionalTextWorkbook } from '../../../packages/xlsx/test/fixtures/conditional-formatting-workbook.mjs';
import { createConditionalExtendedNumberWorkbook, createConditionalExtensionTargets } from '../../../packages/xlsx/test/fixtures/conditional-extension-workbook.mjs';
import { createRepeatedConditionalWorkbook } from '../../../packages/xlsx/test/fixtures/repeated-conditional-workbook.mjs';

for (const version of [1, 2]) {
  test(`matches text conditions through the final cell with Excel compatibility ${version}`, async ({ page }) => {
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: `conditional-text-${version}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await createConditionalTextWorkbook({ version, streamed: true })) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    const fill = 'rgb(204, 255, 238)', clear = 'rgba(0, 0, 0, 0)';
    for (const [index, expected] of [fill, version === 2 ? fill : clear, version === 1 ? fill : clear, fill, clear, fill, fill].entries()) {
      await expect(at(index + 1, 1)).toHaveCSS('background-color', expected);
      await expect(at(index + 1, 2)).toHaveCSS('background-color', expected);
    }
    await expect(at(6, 1)).toHaveText('_x0041_');
    await expect(at(8, 1)).toHaveCSS('background-color', clear);
    await expect(at(8, 2)).toHaveCSS('background-color', fill);
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const final = at(1_048_576, 16_384);
    await expect(final).toHaveText('a~b');
    await expect(final).toHaveCSS('background-color', fill);
    await expect(final).toBeInViewport();
  });
}

test('applies full-column conditional rules in both worksheet windows', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'column-rules.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createConditionalFormattingWorkbook(false, { columnRules: true })) });
  await page.getByRole('button', { name: 'Column Rules', exact: true }).click();
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('-5');
  await expect(cell(1, 1)).toHaveCSS('font-weight', '700');
  await expect(cell(1, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(cell(2, 1)).toHaveText('5.00');
  await expect(cell(2, 1)).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(cell(2, 2)).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(cell(3, 2)).toHaveCSS('background-color', 'rgb(255, 205, 210)');
  await expect(cell(3, 5)).toHaveCSS('font-weight', '400');

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1048576, 16384);
  await expect(final).toHaveText('63.00');
  await expect(final).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(final).toHaveCSS('font-weight', '700');
  await expect(final).toBeInViewport();
  await expect(cell(1048576, 16383)).toHaveCSS('background-color', 'rgb(255, 205, 210)');
  await expect(cell(1048575, 16384)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('applies row-local conditional formatting with global priorities in distant windows', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'local-rules.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createConditionalFormattingWorkbook(false, { localRules: true })) });
  await page.getByRole('button', { name: 'Local Rules', exact: true }).click();
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('-5');
  await expect(cell(1, 1)).toHaveCSS('font-weight', '700');
  await expect(cell(1, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(cell(2, 1)).toHaveText('5.00');
  await expect(cell(2, 1)).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(cell(2, 2)).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(cell(4, 2)).toHaveCSS('background-color', 'rgb(255, 205, 210)');
  await expect(cell(4, 3)).toHaveCSS('font-weight', '400');

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1048576, 16384);
  await expect(final).toHaveText('1048576');
  await expect(final).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(final).toHaveCSS('font-weight', '700');
  await expect(final).toBeInViewport();
  await expect(cell(1048575, 16384)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('paints repeated base and Office 2010 conditional rules through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'repeated-conditions.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRepeatedConditionalWorkbook(8000)) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(at(1, 1)).toHaveCSS('background-color', 'rgb(255, 205, 210)');
  await expect(at(1, 1)).toHaveCSS('font-style', 'italic');
  await expect(at(1, 2)).toHaveCSS('font-weight', '700');
  await expect(at(1, 2)).toHaveCSS('font-style', 'normal');
  await expect(at(2, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(at(1, 4)).toHaveCSS('background-color', 'rgb(204, 221, 255)');
  await expect(at(4, 4)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(at(1, 6)).toHaveCSS('font-style', 'normal');

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = at(1_048_576, 16_384);
  await expect(final).toHaveText('9.0');
  await expect(final).toHaveCSS('background-color', 'rgb(255, 205, 210)');
  await expect(final).toHaveCSS('text-decoration-line', 'line-through');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('applies shared Office 2010 rule contents separately in distant targets', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'conditional-targets.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createConditionalExtensionTargets(3_000, { prefixed: true })) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  const first = at(1, 1), excluded = at(2, 1);
  await expect(first).toHaveText('4.00');
  await expect(first).toHaveCSS('font-style', 'italic');
  await expect(first).toHaveCSS('background-color', 'rgb(204, 255, 204)');
  await expect(excluded).toHaveText('1');
  await expect(excluded).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = at(1_048_576, 16_384);
  await expect(final).toHaveText('9.00');
  await expect(final).toHaveCSS('background-color', 'rgb(204, 255, 204)');
  await expect(final).toHaveCSS('border-bottom-color', 'rgb(17, 34, 51)');
  await expect(final).toBeInViewport();
});

test('renders extended conditional numerals through the final cell of a streamed worksheet', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'conditional-numerals.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createConditionalExtendedNumberWorkbook({ fillerRules: 3_600 })) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(at(1, 1)).toHaveText('๓๙');
  await expect(at(1, 1)).toHaveCSS('color', 'rgb(0, 0, 255)');
  await expect(at(1, 2)).toHaveText('42.00');
  await expect(at(1, 3)).toHaveText('๗๓');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = at(1_048_576, 16_384);
  await expect(last).toHaveText('๑๑๒');
  await expect(last).toHaveCSS('color', 'rgb(0, 0, 255)');
  await expect(last).toBeInViewport();
});

test('applies a few conditional rules with many disjoint areas across distant windows', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'disjoint-rules.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createConditionalFormattingWorkbook(false, { disjointRules: true })) });
  await page.getByRole('button', { name: 'Disjoint Rules', exact: true }).click();
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveCSS('background-color', 'rgb(255, 205, 210)');
  await expect(cell(1, 1)).toHaveCSS('font-weight', '700');
  await expect(cell(1, 2)).toHaveCSS('font-weight', '400');
  await expect(cell(1, 3)).toHaveCSS('font-weight', '700');
  await expect(cell(1, 3)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(cell(2, 1)).toHaveCSS('font-weight', '400');

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1048576, 16384);
  await expect(final).toBeInViewport();
  await expect(final).toHaveText('11');
  await expect(final).toHaveCSS('background-color', 'rgb(255, 205, 210)');
  await expect(final).toHaveCSS('font-weight', '700');
  await expect(cell(1048576, 16383)).toHaveCSS('font-weight', '400');
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('applies XLSX conditional rules through both axes without expanding the grid', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'conditional-formatting.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createConditionalFormattingWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(at(1, 1)).toHaveText('12.00');
  await expect(at(1, 1)).toHaveCSS('background-color', 'rgb(255, 205, 210)');
  await expect(at(1, 1)).toHaveCSS('border-left-color', 'rgb(100, 116, 139)');
  await expect(at(1, 1)).toHaveCSS('border-bottom-width', '3px');
  await expect(at(2, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(at(3, 1)).toHaveText('7.00');
  await expect(at(3, 1)).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(at(3, 1)).toHaveCSS('font-style', 'italic');
  await expect(at(4, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(at(5, 1)).toHaveText('4');
  await expect(at(5, 1)).toHaveCSS('font-style', 'normal');
  await expect(at(5, 1)).toHaveCSS('font-weight', '400');
  await expect(at(5, 1)).toHaveCSS('text-decoration-line', 'none');
  await expect(at(1, 2)).toHaveCSS('font-weight', '700');
  await expect(at(2, 2)).toHaveCSS('font-weight', '400');
  await expect(at(1, 3)).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(at(1, 4)).toBeEmpty();
  await expect(at(1, 4)).toHaveCSS('background-color', 'rgb(241, 245, 249)');
  await expect(at(3, 5)).toHaveCSS('background-color', 'rgb(254, 215, 170)');
  await expect(at(1, 6).locator('span > span')).toHaveCSS('color', 'rgb(51, 102, 153)');
  await expect(at(1, 6).locator('span > span')).toHaveCSS('font-style', 'normal');
  await expect(at(1, 7)).toHaveText('#N/A');
  await expect(at(1, 7)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(at(3, 7)).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(at(1, 8)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(at(2, 8)).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(at(1, 9)).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(at(2, 9)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(at(2, 10)).toHaveCSS('background-color', 'rgb(220, 252, 231)');

  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight * 1000 / 1048576; grid.scrollLeft = 3400; });
  const merge = grid.locator('[data-merge-ref="A500"]');
  await expect(merge).toHaveText('12');
  await expect(merge).toHaveCSS('background-color', 'rgb(255, 205, 210)');
  await expect(merge).toBeInViewport();
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const last = at(1048576, 16384);
  await expect(last).toHaveText('22.00');
  await expect(last).toHaveCSS('background-color', 'rgb(255, 205, 210)');
  await expect(last).toHaveCSS('font-weight', '700');
  await expect(last).toHaveCSS('border-bottom-width', '3px');
  await expect(at(1048575, 16381)).toHaveText('#VALUE!');
  await expect(at(1048575, 16381)).toHaveCSS('background-color', 'rgb(254, 215, 170)');
  await expect(at(1048576, 16381)).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(at(1048575, 16382)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(at(1048576, 16382)).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(at(1048575, 16383)).toHaveCSS('background-color', 'rgb(253, 230, 138)');
  await expect(at(1048576, 16383)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(last).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
  expect(await grid.locator('.xlsxv-cell').count()).toBeLessThanOrEqual(2400);

  await page.getByRole('button', { name: 'Numeric', exact: true }).click();
  await expect(at(1, 1)).toHaveCSS('background-color', 'rgb(255, 205, 210)');
  await expect(at(2, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(2);
  expect(errors).toEqual([]);
});
