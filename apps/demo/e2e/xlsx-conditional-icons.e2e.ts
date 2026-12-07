import { expect, test } from '@playwright/test';
import { createConditionalIconWorkbook, createTallConditionalIconWorkbook } from '../../../packages/xlsx/test/fixtures/conditional-icon-workbook.mjs';
import { countNearbyPixels } from './screenshot-pixels';

test('keeps conditional icons with their values and alignment in oversized merges', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 780 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'tall-conditional-icons.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createTallConditionalIconWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const merge = (column: string) => grid.locator(`[data-merge-ref="${column}1"]`);
  const icon = (column: string) => merge(column).getByRole('img');
  const scroll = (position: number) => grid.evaluate((element, position) => {
    element.scrollTop = (element.scrollHeight - element.clientHeight) * position;
  }, position);
  await expect(icon('E')).toBeInViewport();
  await expect(icon('E')).toHaveCSS('opacity', '1');
  await expect(merge('F')).toHaveText('42 units');
  await expect(icon('F')).toBeInViewport();
  await expect(icon('F')).toHaveCSS('opacity', '1');
  for (const column of 'ABCD') await expect(icon(column)).toHaveCSS('opacity', '0');
  await scroll(.5);
  for (const column of 'ABCD') {
    await expect(icon(column)).toHaveCSS('opacity', '1');
    await expect(icon(column)).toBeInViewport();
    const [box, viewport, header] = await Promise.all([
      icon(column).boundingBox(), grid.boundingBox(), grid.locator('.xlsxv-col-header').first().boundingBox()
    ]);
    expect(Math.abs(box!.y + box!.height / 2 - (viewport!.y + viewport!.height + header!.y + header!.height) / 2)).toBeLessThan(30);
    await expect(merge(column)).toHaveAccessibleName(column === 'C' ? /Up triangle.*42/ : /Green flag.*42/);
  }
  for (const column of 'ABD') {
    const distance = await merge(column).evaluate(cell => {
      const icon = cell.querySelector('[role="img"]')!.getBoundingClientRect();
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.textContent !== '42') continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const value = range.getBoundingClientRect();
        return Math.hypot(icon.x + icon.width / 2 - value.x - value.width / 2,
          icon.y + icon.height / 2 - value.y - value.height / 2);
      }
      return Infinity;
    });
    expect(distance).toBeLessThan(28);
  }
  await expect(merge('C').locator('.xlsxv-icon-hidden-value')).toHaveCSS('clip-path', 'inset(50%)');
  const green = await icon('B').boundingBox();
  expect(await countNearbyPixels(page, green!.x + green!.width / 2, green!.y + green!.height / 2, [43, 131, 78], 26, true)).toBeGreaterThan(2);
  await expect(icon('E')).toHaveCSS('opacity', '0');
  await expect(icon('F')).toHaveCSS('opacity', '0');
  await scroll(1);
  await expect(merge('F').getByText('units', { exact: true })).toBeInViewport();
  await expect(icon('F')).toHaveCSS('opacity', '0');
  await scroll(0);
  await expect(icon('E')).toHaveCSS('opacity', '1');
  await expect(icon('F')).toHaveCSS('opacity', '1');
});

test('renders conditional icon sets and accessible values through both XLSX window axes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'conditional-icons.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createConditionalIconWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  const icon = (row: number, col: number) => cell(row, col).getByRole('img');
  await expect(icon(4, 1)).toHaveAccessibleName('Red traffic light');
  await expect(icon(6, 1)).toHaveAccessibleName('Yellow traffic light');
  await expect(icon(5, 1)).toHaveAccessibleName('Green traffic light');
  await expect(icon(7, 1)).toHaveCount(0);
  await expect(icon(1, 2)).toHaveAccessibleName('Up arrow');
  await expect(icon(3, 2)).toHaveAccessibleName('Right arrow');
  await expect(cell(1, 2)).toHaveAccessibleName(/Up arrow.*0/);
  await expect(cell(1, 2).locator('.xlsxv-icon-hidden-value')).toHaveCSS('clip-path', 'inset(50%)');
  await expect(icon(1, 3)).toHaveCount(0);
  await expect(cell(1, 3)).toHaveAccessibleName('5');
  await expect(cell(1, 3).locator('.xlsxv-icon-hidden-value')).toHaveText('5');
  await expect(icon(2, 3)).toHaveAccessibleName('Star fill 1 of 2');
  await expect(icon(3, 3)).toHaveAccessibleName('Filled boxes 4 of 4');
  await expect(icon(4, 3)).toHaveAccessibleName('Green flag');
  await expect(cell(4, 3).locator('.xlsxv-icon-hidden-value')).toHaveCount(0);
  await expect(icon(5, 3)).toHaveAccessibleName('Up triangle');

  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight * 1040 / 1048576; grid.scrollLeft = 2800; });
  const merged = grid.locator('[data-merge-ref="F500"]');
  await expect(merged.getByRole('img', { name: 'Green flag' })).toBeInViewport();
  await expect(merged).toHaveAccessibleName(/Green flag.*42/);
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(icon(1048576, 16384)).toHaveAccessibleName('Down arrow');
  await expect(icon(1048576, 16384)).toBeInViewport();
  await expect(cell(1048576, 16384)).toHaveAccessibleName(/Down arrow.*120/);
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
  expect(await grid.locator('.xlsxv-cell').count()).toBeLessThanOrEqual(2400);

  await grid.evaluate(grid => { grid.scrollLeft = 0; });
  await expect(icon(1048576, 1)).toHaveAccessibleName('Green traffic light');
  await page.getByRole('button', { name: 'Plain Values', exact: true }).click();
  await expect(icon(1, 1)).toHaveAccessibleName('Dark gray circle');
  await expect(icon(2, 1)).toHaveAccessibleName('Dark red circle');
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(2);
  expect(errors).toEqual([]);
});
