import { expect, test } from '@playwright/test';
import { createFrozenPanesWorkbook } from '../../../packages/xlsx/test/fixtures/frozen-panes-workbook.mjs';

test('keeps worksheet tabs below the scrollable grid', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'worksheet-tabs.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createFrozenPanesWorkbook()) });

  const preview = page.locator('.xlsxv-preview');
  const grid = page.locator('.xlsxv-grid');
  const tabs = page.locator('.xlsxv-sheet-tabs');
  await expect(tabs.getByRole('button', { name: 'LTR', exact: true })).toBeVisible();
  const layout = await preview.evaluate(root => {
    const grid = root.querySelector<HTMLElement>('.xlsxv-grid')!;
    const tabs = root.querySelector<HTMLElement>('.xlsxv-sheet-tabs')!;
    const gridBounds = grid.getBoundingClientRect();
    const tabBounds = tabs.getBoundingClientRect();
    return {
      gap: tabBounds.top - gridBounds.bottom,
      gridOrder: getComputedStyle(grid).order,
      tabsOrder: getComputedStyle(tabs).order
    };
  });
  expect(Math.abs(layout.gap)).toBeLessThanOrEqual(1);
  expect(layout.gridOrder).toBe('1');
  expect(layout.tabsOrder).toBe('2');

  const active = tabs.getByRole('button', { name: 'LTR', exact: true });
  await expect(active).toHaveCSS('border-top-color', 'rgb(47, 107, 255)');
  await tabs.getByRole('button', { name: 'RTL', exact: true }).click();
  await expect(tabs.getByRole('button', { name: 'RTL', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(grid).toBeVisible();
});
