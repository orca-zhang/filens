import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';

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
  const csv = '\uFEFF编号,说明\r\n' + '1,ordinary record\r\n'.repeat(4094)
    + '短记录\r\n下一块,second field\r\n' + '1,ordinary record\r\n'.repeat(7904)
    + '尾行,"' + note.replace(/"/g, '""') + '"';
  const buffer = Buffer.from(csv, 'utf16le').swap16();
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'utf16be.csv', mimeType: 'text/csv', buffer
  });
  const grid = page.locator('.xlsxv-grid');
  await expect(grid.getByRole('cell', { name: '编号', exact: true })).toBeInViewport();
  await expect(grid.getByRole('cell', { name: '说明', exact: true })).toBeInViewport();
  await expect(grid.locator('table')).toHaveAttribute('aria-rowcount', '12003');
  await grid.evaluate(element => {
    const firstRow = element.querySelector('tbody tr[aria-rowindex="2"]')!;
    element.scrollTop = firstRow.getBoundingClientRect().height * 4093;
  });
  const short = grid.locator('tr[aria-rowindex="4097"]');
  await expect(short).toBeInViewport();
  await expect(short.locator('td')).toHaveText(['短记录', '']);
  await expect(grid.locator('tr[aria-rowindex="4098"] td')).toHaveText(['下一块', 'second field']);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const last = grid.locator('tr[aria-rowindex="12003"]');
  await expect(last).toBeInViewport();
  expect(await last.locator('td').allTextContents()).toEqual(['尾行', note]);
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('replaces a CSV data URL after the first rendered records', async ({ page }) => {
  const count = 36_000;
  const contents = Buffer.from('Original,departure\r\n'.repeat(count)).toString('base64');
  await page.goto('./?view=preview');
  const moduleUrl = new URL(`@fs${resolve('packages/xlsx/src/index.ts')}`, page.url()).href;
  const { decoded, earlyRows, value } = await page.evaluate(async ({ moduleUrl, contents }) => {
    const { XlsxPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
    const session = new XlsxPreviewSession(host);
    const source = 'data:text/csv;base64,' + contents;
    const current = 'data:text/csv,Current%2C42';
    const original = window.atob;
    const decoded: number[] = [];
    window.atob = value => { decoded.push(value.length); return original(value); };
    try {
      const loading = session.load(source, { descriptor: { source, name: 'original.csv', extension: 'csv' } });
      await new Promise(requestAnimationFrame);
      const earlyRows = Number(host.querySelector('table')?.getAttribute('aria-rowcount')) - 1;
      await session.load(current, { descriptor: { source: current, name: 'replacement.csv', extension: 'csv' } });
      await loading;
      return { decoded, earlyRows, value: Array.from(host.querySelectorAll('tbody td'), cell => cell.textContent) };
    } finally {
      window.atob = original;
      session.destroy();
      host.remove();
    }
  }, { moduleUrl, contents });
  expect(earlyRows).toBeGreaterThan(0);
  expect(earlyRows).toBeLessThan(count);
  expect(decoded).toHaveLength(1);
  expect(decoded[0]).toBeLessThan(contents.length / 2);
  expect(value).toEqual(['Current', '42']);
});
