import { expect, test } from '@playwright/test';

test('previews multiline CSV and loads its final empty quoted row', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./?view=preview');
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const note = '中文😀, say "hello"\r\nnext line';
  const csv = ['Name,Note', ...Array.from({ length: 100 }, (_, index) => `${index + 1},${quote(note)}`), '""'].join('\r\n');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'quoted-records.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.locator('.wb-preview-title strong')).toHaveText('quoted-records.csv');
  const rows = page.locator('.xlsxv-table tbody tr[aria-rowindex]');
  await expect(rows).toHaveCount(100);
  expect(await rows.nth(1).locator('td').allTextContents()).toEqual(['1', note]);
  await page.locator('.xlsxv-grid').evaluate(grid => { grid.scrollTop = grid.scrollHeight; });
  await expect(rows.last().locator('th')).toHaveText('102');
  await expect(rows).toHaveCount(100);
  expect(await rows.last().locator('td').allTextContents()).toEqual(['', '']);
  await expect(page.locator('.wb-note.is-error')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('previews a large UTF-16BE CSV through its final multiline record', async ({ page }) => {
  const note = '中文😀, say "hello"\r\nnext line';
  const csv = '\uFEFF编号,说明\r\n' + '1,ordinary record\r\n'.repeat(12_000)
    + '尾行,"' + note.replace(/"/g, '""') + '"';
  const buffer = Buffer.from(csv, 'utf16le').swap16();
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'utf16be.csv', mimeType: 'text/csv', buffer
  });
  const grid = page.locator('.xlsxv-grid');
  await expect(grid.getByRole('cell', { name: '编号', exact: true })).toBeInViewport();
  await expect(grid.getByRole('cell', { name: '说明', exact: true })).toBeInViewport();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const last = grid.locator('tr[aria-rowindex="12003"]');
  await expect(last).toBeInViewport();
  expect(await last.locator('td').allTextContents()).toEqual(['尾行', note]);
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});
