import { expect, test } from '@playwright/test';
import { createConditionalStatisticsWorkbook, createDeviationCutoffWorkbook, createOverlappingConditionalStatisticsWorkbook,
  createSpillConditionalStatisticsWorkbook, createWeightedDeviationCutoffWorkbook } from '../../../packages/xlsx/test/fixtures/conditional-statistics-workbook.mjs';

test('applies range statistics before and after scrolling a sparse XLSX workbook', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'conditional-statistics.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createConditionalStatisticsWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const red = 'rgb(255, 205, 210)', orange = 'rgb(254, 215, 170)', green = 'rgb(220, 252, 231)';
  await expect(cell(1, 1)).toHaveCSS('background-color', orange);
  await expect(cell(1, 1)).toHaveCSS('font-weight', '700');
  await expect(cell(2, 1)).toHaveCSS('background-color', red);
  await expect(cell(3, 1)).toHaveCSS('background-color', red);
  await expect(cell(5, 2)).toHaveCSS('background-color', red);
  await expect(cell(2, 3)).toHaveCSS('font-style', 'italic');
  await expect(cell(2, 3)).toHaveCSS('font-weight', '700');
  await expect(cell(3, 4)).toHaveCSS('background-color', red);
  await expect(cell(5, 4)).toHaveCSS('background-color', green);
  await expect(cell(1, 5)).toHaveCSS('font-style', 'italic');
  await expect(cell(1, 5)).toHaveCSS('font-weight', '400');
  await expect(cell(2, 5)).toHaveCSS('background-color', green);
  await expect(cell(2, 5)).toHaveCSS('font-style', 'italic');
  await expect(cell(2, 5)).toHaveCSS('font-weight', '700');
  await expect(cell(3, 5)).toHaveCSS('font-style', 'normal');
  await expect(cell(3, 5)).toHaveCSS('font-weight', '700');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const last = cell(1048576, 16384);
  await expect(last).toHaveText('50');
  await expect(last).toHaveCSS('background-color', red);
  await expect(last).toHaveCSS('font-style', 'italic');
  await expect(last).toHaveCSS('font-weight', '700');
  await expect(last).toBeInViewport();
  expect(await grid.locator('.xlsxv-cell').count()).toBeLessThanOrEqual(2400);
  expect(errors).toEqual([]);
});

test('ranks cells once across many overlapping XLSX conditional ranges', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'overlapping-conditional-statistics.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createOverlappingConditionalStatisticsWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const red = 'rgb(255, 205, 210)';
  await expect(cell(1, 2)).toHaveCSS('background-color', red);
  await expect(cell(1, 11)).toHaveText('1000');
  await expect(cell(1, 11)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(cell(2, 10)).toHaveCSS('font-style', 'italic');
  await expect(cell(3, 11)).toHaveCSS('background-color', red);
  await expect(cell(3, 12)).toHaveCSS('font-style', 'italic');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const last = cell(1048576, 16384);
  await expect(last).toHaveText('50');
  await expect(last).toHaveCSS('background-color', red);
  await expect(last).toBeInViewport();
});

test('applies percentile and frequency rules to sparse XLSX spills before and after scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'spill-conditional-statistics.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createSpillConditionalStatisticsWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveCSS('background-color', 'rgb(0, 0, 255)');
  await expect(cell(1, 2)).toHaveText('-10');
  await expect(cell(1, 4)).toHaveText('20');
  await expect(cell(1, 4)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
  await expect(cell(1, 4)).toHaveCSS('color', 'rgb(102, 51, 153)');
  await expect(cell(2, 2)).toHaveText('30');
  await expect(cell(2, 2)).toHaveCSS('font-weight', '700');
  await expect(cell(2, 4)).toHaveText('saved');
  await expect(cell(2, 4)).toHaveCSS('color', 'rgb(0, 85, 119)');
  await expect(cell(3, 5)).toHaveText('20');
  await expect(cell(3, 5)).toHaveCSS('color', 'rgb(102, 51, 153)');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const last = cell(1048576, 16384);
  await expect(last).toHaveText('80');
  await expect(last).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await expect(last).toHaveCSS('font-weight', '700');
  await expect(last).toHaveCSS('font-style', 'italic');
  await expect(last).toBeInViewport();
  expect(await grid.locator('.xlsxv-cell').count()).toBeLessThanOrEqual(2400);
});

for (const [name, createWorkbook] of [
  ['ordinary cells', createDeviationCutoffWorkbook], ['weighted spills', createWeightedDeviationCutoffWorkbook]
] as const) {
  test(`keeps exact standard-deviation cutoff ties unformatted for ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 720 });
    await page.goto('./?view=preview&lang=en');
    await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'deviation-cutoff.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createWorkbook()) });
    const grid = page.locator('.xlsxv-grid');
    const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    if (name === 'ordinary cells') {
      const clear = 'rgba(0, 0, 0, 0)', red = 'rgb(255, 205, 210)';
      await expect(cell(2, 1)).toHaveCSS('font-style', 'italic');
      await expect(cell(2, 2)).toHaveCSS('font-weight', '700');
      await expect(cell(3, 1)).toHaveCSS('background-color', clear);
      await expect(cell(3, 1)).toHaveCSS('font-style', 'normal');
      await expect(cell(3, 2)).toHaveCSS('background-color', clear);
      await expect(cell(3, 2)).toHaveCSS('font-weight', '400');
      await expect(cell(6, 3)).toHaveCSS('background-color', red);
      await expect(cell(3, 4)).toHaveCSS('background-color', red);
      await expect(cell(6, 4)).toHaveCSS('background-color', clear);
    } else await expect(cell(1, 1)).toHaveCSS('background-color', 'rgb(220, 252, 231)');

    await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
    const last = cell(1048576, 16384);
    await expect(last).toHaveText(name === 'ordinary cells' ? '1' : '2');
    await expect(last).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(last).toHaveCSS('font-style', 'normal');
    await expect(last).toBeInViewport();
  });
}
