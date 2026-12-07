import { expect, test } from '@playwright/test';
import { createAttributeConditionalExtensionWorkbook, createConditionalBorderWorkbook, createConditionalExtensionWorkbook } from '../../../packages/xlsx/test/fixtures/conditional-extension-workbook.mjs';
import { createConditionalVisualWorkbook, createFormulaThresholdWorkbook, createLinkedDataBarFallbackWorkbook, createShortDataBarWorkbook } from '../../../packages/xlsx/test/fixtures/conditional-visual-workbook.mjs';

test('renders standalone Office 2010 rules with inline styles through the final Excel cell', async ({ page }) => {
  await page.setViewportSize({ width: 1150, height: 730 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'conditional-extensions.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createConditionalExtensionWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(at(1, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(at(2, 1)).toHaveCSS('background-color', 'rgb(85, 85, 85)');
  await expect(at(1, 2)).toHaveText('15.00 units');
  await expect(at(1, 2)).toHaveCSS('color', 'rgb(0, 102, 68)');
  await expect(at(1, 2)).toHaveCSS('border-top-color', 'rgb(17, 34, 51)');
  await expect(at(1, 2)).toHaveCSS('font-weight', '700');
  await expect(at(1, 2)).toHaveCSS('font-style', 'normal');
  await expect(at(2, 2)).toHaveCSS('font-style', 'italic');
  await expect(at(3, 2)).toHaveText('8.00 units');
  await expect(at(3, 3)).toHaveCSS('color', 'rgb(153, 0, 153)');
  await expect(at(2, 4)).toHaveCSS('background-color', 'rgb(255, 238, 221)');
  await expect(at(2, 4)).toHaveCSS('font-style', 'normal');
  await expect(at(3, 5)).toHaveCSS('background-color', 'rgb(221, 255, 238)');
  await expect(at(2, 6)).toHaveCSS('background-color', 'rgb(204, 221, 255)');
  await expect(at(1, 8)).toHaveCSS('background-color', 'rgb(204, 255, 238)');
  await expect(at(2, 8)).toHaveCSS('background-color', 'rgb(255, 238, 204)');
  await expect(at(1, 9)).toHaveCSS('font-weight', '700');
  await expect(at(2, 9)).toHaveCSS('background-color', 'rgb(221, 204, 255)');
  await expect(at(1, 10)).toHaveText('#N/A');
  await expect(at(1, 10)).toHaveCSS('background-color', 'rgb(255, 204, 204)');
  await expect(at(1, 10)).toHaveCSS('font-weight', '700');
  await expect(at(1, 10)).toHaveCSS('color', 'rgb(153, 0, 153)');
  await expect(at(2, 10)).toHaveCSS('background-color', 'rgb(204, 255, 204)');
  await expect(at(2, 10)).toHaveCSS('font-weight', '400');
  await expect(at(3, 10)).toHaveText('#VALUE!');
  await expect(at(3, 10)).toHaveCSS('font-weight', '400');
  await grid.evaluate(element => { element.scrollLeft = 700; });
  await expect(at(2, 11)).toHaveCSS('background-color', 'rgb(255, 128, 128)');
  await expect(at(1, 12).getByRole('img')).toHaveAccessibleName('Down arrow');
  await expect(at(2, 12).getByRole('img')).toHaveAccessibleName('Right arrow');
  await expect(at(3, 12).getByRole('img')).toHaveAccessibleName('Up arrow');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = at(1048576, 16384);
  await expect(last).toHaveText('40');
  await expect(last).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(last).toBeInViewport();
  await expect(at(1048576, 16383)).toHaveCSS('background-color', 'rgb(204, 255, 238)');
  await expect(at(1048576, 16382)).toHaveText('#DIV/0!');
  await expect(at(1048576, 16382)).toHaveCSS('font-weight', '700');
});

test('uses Office 2010 condition attributes without a saved predicate', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'conditional-attributes.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createAttributeConditionalExtensionWorkbook({ streamed: true })) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const highlight = 'rgb(204, 238, 221)';
  for (const column of [1, 3, 4, 5, 6, 7, 8]) await expect(at(1, column)).toHaveCSS('background-color', highlight);
  await expect(at(2, 1)).toHaveCSS('background-color', 'rgb(255, 204, 204)');
  await expect(at(2, 2)).toHaveCSS('background-color', highlight);
  await expect(at(3, 5)).toHaveCSS('background-color', highlight);
  await expect(at(1, 7)).toHaveText('#N/A');
  await expect(at(1, 9)).not.toHaveCSS('background-color', highlight);
  await expect(at(2, 9)).not.toHaveCSS('background-color', highlight);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = at(1048576, 16384);
  await expect(last).toBeInViewport();
  await expect(last).toHaveCSS('background-color', highlight);
});

for (const rtl of [false, true]) {
  test(`renders conditional inner borders in ${rtl ? 'right-to-left' : 'left-to-right'} XLSX previews`, async ({ page }) => {
    await page.goto('./?view=preview');
    await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'conditional-borders.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createConditionalBorderWorkbook({ rtl })) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    const start = rtl ? 'right' : 'left', end = rtl ? 'left' : 'right';
    const horizontal = 'rgb(170, 34, 0)', vertical = 'rgb(0, 68, 136)';
    await expect(at(1, 1)).toHaveCSS('border-top-color', 'rgb(85, 102, 119)');
    await expect(at(1, 1)).toHaveCSS('border-bottom-color', horizontal);
    await expect(at(1, 1)).toHaveCSS(`border-${end}-width`, '0px');
    await expect(at(1, 2)).toHaveCSS(`border-${start}-width`, '0px');
    await expect(at(1, 2)).toHaveCSS(`border-${end}-color`, vertical);
    await expect(at(1, 3)).toHaveCSS(`border-${start}-color`, vertical);
    const merge = grid.locator('[data-merge-ref="A2"]');
    await expect(merge).toHaveCSS('border-top-color', horizontal);
    await expect(merge).toHaveCSS('border-bottom-width', '0px');
    await expect(merge).toHaveCSS(`border-${end}-color`, vertical);
    await expect(at(1, 5)).toHaveCSS(`border-${end}-width`, '0px');
    const wide = grid.locator('[data-merge-ref="A5"]');
    await expect(wide).toHaveCSS(`border-${end}-width`, '0px');
    await grid.evaluate((element, rtl) => { element.scrollLeft = (rtl ? -1 : 1) * element.scrollWidth; }, rtl);
    await expect(at(5, 16384)).toBeInViewport();
    await expect(wide).toHaveCSS(`border-${start}-width`, '0px');
    await expect(wide).toHaveCSS(`border-${end}-color`, vertical);
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
    const last = at(1048576, 16384);
    await expect(last).toBeInViewport();
    await expect(last).toHaveCSS('border-top-color', 'rgb(51, 68, 85)');
    await expect(last).toHaveCSS(`border-${start}-color`, 'rgb(102, 119, 136)');
    await expect(last).toHaveCSS(`border-${end}-width`, '0px');
  });
}

test('renders XLSX scales and signed data bars across sparse windows', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'conditional-visuals.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createConditionalVisualWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  const fill = (row: number, col: number) => at(row, col).locator('.xlsxv-data-bar-fill');
  await expect(at(2, 1)).toHaveCSS('background-color', 'rgb(128, 0, 0)');
  await expect(at(4, 1)).toHaveCSS('background-color', 'rgb(255, 223, 223)');
  await expect(at(5, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(at(2, 2)).toHaveAccessibleName('25');
  await expect(at(2, 2).locator('.xlsxv-data-bar-hidden-value')).toHaveCSS('opacity', '0');
  await expect(fill(2, 2)).toHaveCSS('background-image', /linear-gradient/);
  await expect(fill(2, 3)).toHaveCSS('background-color', 'rgb(170, 17, 34)');
  await expect(fill(2, 3)).toHaveCSS('border-left-color', 'rgb(102, 0, 17)');
  await expect(at(2, 3)).toHaveCSS('background-color', 'rgb(255, 255, 153)');
  await expect(fill(3, 3)).toHaveCount(0);
  await expect(at(3, 3).locator('.xlsxv-data-bar-axis')).toHaveCSS('border-left-color', 'rgb(51, 68, 85)');
  await expect(fill(4, 3)).toHaveCSS('background-color', 'rgb(0, 136, 102)');
  expect(await fill(1, 4).evaluate(fill => (fill as HTMLElement).style.left)).toBe('50%');

  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight * 1000 / 1048576; grid.scrollLeft = 3400; });
  const merge = grid.locator('[data-merge-ref="H500"]');
  const mergedFill = merge.locator('.xlsxv-data-bar-fill');
  await expect(mergedFill).toHaveCSS('background-image', /linear-gradient/);
  expect(await mergedFill.evaluate(fill => parseFloat(fill.style.width))).toBe(80);
  const geometry = await merge.locator('.xlsxv-data-bar-track').evaluate(track => ({
    width: track.getBoundingClientRect().width, offset: track.getBoundingClientRect().left - track.parentElement!.getBoundingClientRect().left
  }));
  expect(geometry.width).toBeGreaterThan(3000);
  expect(geometry.offset).toBeLessThan(-2000);

  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const last = at(1048576, 16384);
  await expect(last).toBeInViewport();
  await expect(last).toHaveAccessibleName('100');
  expect(await fill(1048576, 16383).evaluate(fill => parseFloat(fill.style.width))).toBe(80);
  expect(await fill(1048576, 16384).evaluate(fill => (fill as HTMLElement).style.width)).toBe('80%');
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
  expect(await grid.locator('.xlsxv-cell').count()).toBeLessThanOrEqual(2400);
  await grid.evaluate(grid => { grid.scrollLeft = 0; });
  await expect(at(1048576, 1)).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await grid.evaluate(grid => { grid.scrollTop = 0; });
  await expect(at(2, 1)).toHaveCSS('background-color', 'rgb(128, 0, 0)');
  await page.getByRole('button', { name: 'Plain Values', exact: true }).click();
  await expect(at(1, 1)).toHaveCSS('background-color', 'rgb(17, 34, 51)');
  await expect(at(2, 1)).toHaveCSS('background-color', 'rgb(171, 205, 239)');
  expect(errors).toEqual([]);
});

test('renders formula-valued conditional thresholds in XLSX previews', async ({ page }) => {
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'formula-thresholds.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createFormulaThresholdWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(at(2, 2)).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await expect(at(2, 6)).toHaveCSS('background-color', 'rgb(128, 128, 128)');
  await expect(at(2, 3).getByRole('img')).toHaveAccessibleName('Down arrow');
  await expect(at(3, 3).getByRole('img')).toHaveAccessibleName('Right arrow');
  await expect(at(4, 3).getByRole('img')).toHaveAccessibleName('Up arrow');
  expect(await at(2, 4).locator('.xlsxv-data-bar-fill').evaluate(fill => fill.style.width)).toBe('50%');
  await expect(at(2, 5).locator('.xlsxv-data-bar-fill')).toHaveCount(0);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = at(1048576, 16384);
  await expect(last).toBeInViewport();
  await expect(last.getByRole('img')).toHaveAccessibleName('Up arrow');
});

test('renders linked data bars with broken legacy bounds in the streamed preview', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'linked-data-bar-fallback.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createLinkedDataBarFallbackWorkbook({ streamed: true })) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  const fill = (row: number, col: number) => at(row, col).locator('.xlsxv-data-bar-fill');
  await expect(fill(2, 3)).toHaveCSS('background-color', 'rgb(170, 17, 34)');
  await expect(fill(2, 3)).toHaveCSS('border-left-color', 'rgb(102, 0, 17)');
  await expect(at(2, 3).locator('.xlsxv-data-bar-hidden-value')).toHaveCSS('opacity', '0');
  await expect(at(2, 3)).toHaveAccessibleName('-10');
  await expect(fill(1, 3)).toHaveCount(0);
  await expect(fill(4, 3)).toHaveCSS('background-color', 'rgb(0, 136, 102)');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16383)).toBeInViewport();
  await expect(fill(1048576, 16383)).toHaveCSS('background-image', /linear-gradient.*34, 170, 102/);
  await expect(at(1048576, 16384)).toBeInViewport();
  await expect(fill(1048576, 16384)).toHaveCSS('background-image', /linear-gradient.*0, 102, 204/);
});

test('keeps one-pixel data bars on their authored side of the origin', async ({ page }) => {
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'short-data-bars.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createShortDataBarWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  const checkBar = async (cell: ReturnType<typeof at>, origin: 'left' | 'right' | 'axis', expectedWidth = 1) => {
    const fill = cell.locator('.xlsxv-data-bar-fill');
    await expect(fill).toHaveCount(1);
    const { width, offset } = await fill.evaluate((element, origin) => {
      const bar = element.getBoundingClientRect();
      const track = element.parentElement!.getBoundingClientRect();
      const axis = element.parentElement!.querySelector('.xlsxv-data-bar-axis')?.getBoundingClientRect();
      const edge = origin === 'axis' ? axis!.left : track[origin];
      return { width: bar.width, offset: (origin === 'left' ? bar.left : bar.right) - edge };
    }, origin);
    expect(width).toBeCloseTo(expectedWidth, 1);
    expect(Math.abs(offset)).toBeLessThan(0.2);
  };
  await checkBar(at(1, 1), 'left');
  await checkBar(at(1, 2), 'axis');
  await checkBar(at(1, 3), 'right');
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await expect(at(1, 16384)).toBeInViewport();
  await checkBar(grid.locator('[data-merge-ref="A2"]'), 'right', 2);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const last = at(1048576, 16384);
  await expect(last).toBeInViewport();
  await checkBar(last, 'right');
});
