import { expect, test } from '@playwright/test';
import { createWorksheetLinksWorkbook } from '../../../packages/xlsx/test/fixtures/worksheet-links.mjs';

test('follows saved XLSX links with keyboard focus and virtualizes the far destination', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'worksheet-links.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createWorksheetLinksWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const external = grid.getByRole('link', { name: 'Existing label' });
  await expect(external).toHaveAttribute('href', 'https://example.invalid/search?q=one&b=two#chapter2');
  await expect(external).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(external).toHaveAttribute('target', '_blank');
  await expect(external).toHaveAttribute('title', 'Search & notes');
  await page.context().route('https://example.invalid/**', route => {
    expect(route.request().headers().referer).toBeUndefined();
    return route.fulfill({ body: 'External destination' });
  });
  const [popup] = await Promise.all([page.waitForEvent('popup'), external.press('Enter')]);
  await expect(popup.locator('body')).toHaveText('External destination');
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  await popup.close();
  await expect(grid.getByRole('link', { name: /Blocked target|Foreign relationship/ })).toHaveCount(0);
  await grid.getByRole('link', { name: 'Local destination' }).click();
  await expect(grid.locator('tr[aria-rowindex="4"] td[aria-colindex="3"]')).toBeFocused();
  await expect(grid.getByRole('link', { name: 'Named destination' })).toHaveCount(2);
  await grid.getByRole('link', { name: 'Named destination' }).last().press('Enter');
  await expect(page.getByRole('button', { name: "O'Brien", exact: true })).toHaveClass(/is-active/);
  await expect(grid).toHaveAttribute('dir', 'rtl');
  const last = grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]');
  await expect(last).toHaveText('Destination reached');
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await page.getByRole('button', { name: 'Summary', exact: true }).click();
  await grid.getByRole('link', { name: 'Last cell' }).click();
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
});

test('keeps cached and recalculated HYPERLINK labels clickable', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'formula-links.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createWorksheetLinksWorkbook(true))
  });
  const grid = page.locator('.xlsxv-grid');
  const link = (name: string) => grid.getByRole('link', { name, exact: true });
  await expect(link('Open cost sheet')).toHaveAttribute('href', 'https://example.invalid/cost%20sheet');
  await expect(link('Saved label')).toHaveAttribute('href', 'https://example.invalid/live');
  await expect(link('42')).toHaveAttribute('href', 'https://example.invalid/expense');
  await expect(link('Unsupported target')).toHaveCount(0);
  await expect(link('Extract')).toHaveCount(0);
  await expect(grid.getByText('#DIV/0!', { exact: true })).toBeVisible();
  await link('Indexed jump').press('Enter');
  await expect(grid.locator('tr[aria-rowindex="4"] td[aria-colindex="3"]')).toBeFocused();
  await link('Formula jump').press('Enter');
  const last = grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]');
  await expect(last).toHaveText('Destination reached');
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await link('Back to formula').press('Enter');
  await expect(grid.locator('tr[aria-rowindex="9"] td[aria-colindex="2"]')).toBeFocused();
});

test('follows dynamic and relative defined names from XLSX links', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'formula-links.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createWorksheetLinksWorkbook(true))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await grid.getByRole('link', { name: 'Local dynamic window' }).press('Enter');
  await expect(cell(3, 3)).toBeFocused();
  await grid.getByRole('link', { name: 'Relative named destination' }).press('Enter');
  await expect(cell(3, 5)).toBeFocused();
  await grid.getByRole('link', { name: 'Saved dynamic window' }).click();
  await expect(cell(1048576, 16384)).toBeFocused();
  await expect(cell(1048576, 16384)).toBeInViewport();
  await grid.getByRole('link', { name: 'Back to formula' }).press('Enter');
  await grid.getByRole('link', { name: 'Remote scoped window' }).press('Enter');
  await expect(cell(1048576, 16383)).toBeFocused();
  await expect(cell(1048576, 16383)).toBeInViewport();
});
