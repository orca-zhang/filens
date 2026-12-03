import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { createBestFitWorkbook, createTabularBestFitWorkbook, tabularDigitFont } from '../../../packages/xlsx/test/fixtures/best-fit-workbook.mjs';

test.use({ timezoneId: 'UTC' });

test('retains measured offscreen rows while a best-fit column widens', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'delayed-best-fit.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createBestFitWorkbook(false, { delayedGrowth: true }))
  });
  await page.getByRole('button', { name: 'Late Growth', exact: true }).click();
  const grid = page.locator('.xlsxv-grid');
  const row = (index: number) => grid.locator(`tr[aria-rowindex="${index + 1}"]`);
  const height = (index: number) => row(index).evaluate(element => parseFloat(element.style.height));
  const trackHeight = () => grid.evaluate(element => element.scrollHeight);
  const width = () => grid.locator('.xlsxv-col-header[aria-colindex="2"]').evaluate(element => parseFloat(element.style.width));
  await expect.poll(() => height(2)).toBeGreaterThan(100);
  await expect.poll(() => height(3)).toBeGreaterThan(100);
  const originalTrack = await trackHeight(), unrelated = await height(2), affected = await height(3);
  expect(await width()).toBe(42);

  const top = Math.floor(357 * 20 + unrelated + affected);
  await grid.evaluate((element, scrollTop) => { element.scrollTop = scrollTop; }, top);
  await expect(row(360)).toContainText('€9,876,543,210,123.50');
  await expect(row(360)).toBeInViewport();
  await expect(row(2)).toHaveCount(0);
  await expect.poll(width).toBeGreaterThan(130);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(Math.abs(await trackHeight() - originalTrack)).toBeLessThanOrEqual(1);
  expect(await grid.evaluate(element => element.scrollTop)).toBe(top);

  await grid.evaluate(element => { element.scrollTop = 0; });
  await expect.poll(() => height(3)).toBeLessThan(affected / 2);
  expect(await height(2)).toBeCloseTo(unrelated, 2);
  const adjustedTrack = originalTrack - affected + await height(3);
  expect(Math.abs(await trackHeight() - adjustedTrack)).toBeLessThanOrEqual(1);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(row(1000)).toBeInViewport();
});

test('fits the painted tabular digits in a best-fit XLSX column', async ({ page }) => {
  await page.goto('./?view=preview');
  await page.evaluate(async base64 => {
    const data = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const face = await new FontFace('Best Fit Digits', data.buffer).load();
    document.fonts.add(face);
  }, tabularDigitFont);
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'tabular-best-fit.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createTabularBestFitWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const header = grid.locator('.xlsxv-col-header[aria-colindex="2"]');
  const at = (row: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="2"]`);
  const width = () => header.evaluate(el => Number.parseFloat(el.style.width));
  const fits = (row: number) => at(row).evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const cell = getComputedStyle(element);
    const text = range.getBoundingClientRect().width;
    const available = element.clientWidth - parseFloat(cell.paddingLeft) - parseFloat(cell.paddingRight);
    return { text, fits: text <= available + 1 };
  });
  await expect(at(1)).toContainText('1111111111.11');
  await expect(at(1)).toHaveCSS('font-variant-numeric', 'tabular-nums');
  expect((await fits(1)).text).toBeGreaterThan(150);
  await expect.poll(() => width()).toBeGreaterThan(180);
  expect((await fits(1)).fits).toBe(true);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(at(350)).toBeInViewport();
  expect((await fits(350)).fits).toBe(true);
});

test('reuses formatted widths while scrolling and remeasures fixed columns after font loading', async ({ page }) => {
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/xlsx/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes, faceBytes }) => {
    const { XlsxPreviewSession } = await import(/* @vite-ignore */ moduleUrl) as typeof import('../../../packages/xlsx/src');
    const originalMeasure = CanvasRenderingContext2D.prototype.measureText;
    let measurements = 0;
    CanvasRenderingContext2D.prototype.measureText = function(text) {
      if (text === '1111111111.11') measurements++;
      return originalMeasure.call(this, text);
    };
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0';
    document.body.replaceChildren(host);
    const session = new XlsxPreviewSession(host), source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, extension: 'xlsx' } });
    Object.assign(window, {
      formattedWidthMeasurements: () => measurements,
      loadTabularFont: async () => {
        const bytes = Uint8Array.from(atob(faceBytes), character => character.charCodeAt(0));
        const face = await new FontFace('Best Fit Digits', bytes.buffer).load();
        document.fonts.add(face);
        session.refreshFontLayout();
      }
    });
  }, { moduleUrl, bytes: [...await createTabularBestFitWorkbook({ manual: true })], faceBytes: tabularDigitFont });
  const grid = page.locator('.xlsxv-grid');
  const first = grid.locator('tr[aria-rowindex="2"] td[aria-colindex="2"]');
  const last = grid.locator('tr[aria-rowindex="351"] td[aria-colindex="2"]');
  const header = grid.locator('.xlsxv-col-header[aria-colindex="2"]');
  const width = () => header.evaluate(element => element.style.width);
  const measurements = () => page.evaluate(() => (window as unknown as { formattedWidthMeasurements: () => number }).formattedWidthMeasurements());
  await expect(first).toHaveText('1111111111.11');
  const initial = await measurements(), fixedWidth = await width();
  expect(initial).toBeGreaterThan(0);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(last).toHaveText('1111111111.11');
  await expect(last).toBeInViewport();
  expect(await measurements()).toBe(initial);
  await page.evaluate(() => (window as unknown as { loadTabularFont: () => Promise<void> }).loadTabularFont());
  await expect(last).toHaveText(/^#+$/);
  expect(await measurements()).toBeGreaterThan(initial);
  expect(await width()).toBe(fixedWidth);
  await expect(last).toBeInViewport();
});

test('refits an XLSX column when the source font is narrower than its fallback', async ({ page }) => {
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/xlsx/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes, faceBytes }) => {
    const { XlsxPreviewSession } = await import(/* @vite-ignore */ moduleUrl) as typeof import('../../../packages/xlsx/src');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0';
    document.body.replaceChildren(host);
    const session = new XlsxPreviewSession(host), source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, extension: 'xlsx' } });
    Object.assign(window, { loadBestFitFont: async () => {
      const bytes = Uint8Array.from(atob(faceBytes), character => character.charCodeAt(0));
      const face = await new FontFace('Best Fit Digits', bytes.buffer).load();
      document.fonts.add(face);
      session.refreshFontLayout();
    } });
  }, { moduleUrl, bytes: [...await createTabularBestFitWorkbook({ unformatted: true })], faceBytes: tabularDigitFont });
  const grid = page.locator('.xlsxv-grid');
  const header = grid.locator('.xlsxv-col-header[aria-colindex="2"]');
  const last = grid.locator('tr[aria-rowindex="351"] td[aria-colindex="2"]');
  const width = () => header.evaluate(element => parseFloat(element.style.width));
  const textWidth = () => last.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect().width;
  });
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(last).toBeInViewport();
  const fallbackWidth = await width(), fallbackText = await textWidth();
  await page.evaluate(() => (window as unknown as { loadBestFitFont: () => Promise<void> }).loadBestFitFont());
  await expect.poll(textWidth).toBeLessThan(fallbackText * .7);
  await expect.poll(width).toBeLessThan(fallbackWidth * .8);
  await expect(last).toBeInViewport();
  expect(await last.textContent()).toBe('1111111111.11');
  expect(await width() - await textWidth()).toBeGreaterThan(15);
});

for (const rtl of [false, true]) test(`grows XLSX best-fit numeric columns on demand (RTL=${rtl})`, async ({ page }) => {
  await page.clock.setFixedTime(new Date('2024-01-01T12:00:00Z'));
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.goto('./?view=preview');
  const payload = {
    name: 'best-fit.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createBestFitWorkbook(rtl))
  };
  const picker = page.getByLabel('导入文件', { exact: true });
  await picker.setInputFiles(payload);
  const grid = page.locator('.xlsxv-grid');
  const header = (column: number) => grid.locator(`.xlsxv-col-header[aria-colindex="${column + 1}"]`);
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const width = (column: number) => header(column).evaluate(el => Number.parseFloat(el.style.width));
  const tick = async (day: number) => {
    await page.clock.setFixedTime(new Date(`2024-01-0${day}T12:00:00Z`));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  };
  await expect(cell(1, 1)).toContainText('€');
  await expect.poll(() => width(1)).toBeGreaterThan(130);
  const fits = await cell(1, 1).evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const style = getComputedStyle(el);
    return range.getBoundingClientRect().width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) <= el.clientWidth + 1;
  });
  expect(fits).toBe(true);
  const initial = await width(3);
  expect(initial).toBeLessThan(90);
  expect(await width(2)).toBe(42);
  expect(await width(4)).toBe(42);
  expect(await width(5)).toBe(42);
  expect(await width(7)).toBe(42);
  await expect(cell(2, 9).locator('.xlsxv-data-bar-hidden-value')).toBeAttached();
  expect(await width(9)).toBe(42);
  const wrapHeight = () => cell(2, 3).evaluate(el => el.getBoundingClientRect().height);
  await expect.poll(wrapHeight).toBeGreaterThan(100);
  const wrapped = await wrapHeight();
  await tick(2);
  await expect(cell(1, 3)).toHaveText('€9,876,543,210,123.50');
  await expect.poll(() => width(3)).toBeGreaterThan(130);
  await expect.poll(wrapHeight).toBeLessThan(wrapped / 2);
  const grown = await width(3);
  await tick(3);
  await expect(cell(1, 3)).toHaveText('€2.00');
  expect(await width(3)).toBe(grown);

  const offsets = await grid.locator('.xlsxv-col-header').evaluateAll(headings => headings.slice(0, 10)
    .reduce((sum, heading) => sum + Number.parseFloat((heading as HTMLElement).style.width), 0));
  await grid.evaluate((el, { rtl, left }) => {
    el.scrollLeft = (rtl ? -1 : 1) * left;
  }, { rtl, left: offsets + 14 * 98 + 12 });
  await expect(header(23)).toBeAttached();
  const reading = () => grid.evaluate((el, rtl) => {
    const bounds = el.getBoundingClientRect();
    const pinned = el.querySelector('.xlsxv-col-header.xlsxv-frozen-column')?.getBoundingClientRect().width ?? 0;
    const x = rtl ? bounds.right - 48 - pinned - 2 : bounds.left + 48 + pinned + 2;
    const heading = [...el.querySelectorAll('.xlsxv-col-header:not(.xlsxv-frozen-column)')].find(header => {
      const box = header.getBoundingClientRect();
      return box.left <= x && x < box.right;
    })!;
    const box = heading.getBoundingClientRect();
    return { column: heading.getAttribute('aria-colindex'), inset: rtl ? box.right - x : x - box.left };
  }, rtl);
  const position = await reading();
  await grid.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(cell(1048576, 23)).toHaveText('€9,876,543,210,123.50');
  await expect.poll(() => width(23)).toBeGreaterThan(130);
  const moved = await reading();
  expect(moved.column).toBe(position.column);
  expect(Math.abs(moved.inset - position.inset)).toBeLessThan(1.1);
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);

  await grid.evaluate((el, rtl) => { el.scrollLeft = (rtl ? -1 : 1) * el.scrollWidth; }, rtl);
  await expect(cell(1048576, 16384)).toHaveText('9876543210123.5');
  await expect(cell(1048576, 16384)).toBeInViewport();
  await expect.poll(() => width(16384)).toBeGreaterThan(100);
  await expect.poll(() => grid.evaluate(el => el.scrollWidth - el.clientWidth - Math.abs(el.scrollLeft))).toBeLessThan(1.1);

  await page.getByRole('button', { name: 'Formula View', exact: true }).click();
  await expect(cell(1, 2)).toHaveText('=A1*2');
  expect(await width(1)).toBe(84);
  await page.getByRole('button', { name: 'Best Fit', exact: true }).click();
  await expect(cell(1048576, 16384)).toBeInViewport();
  await grid.evaluate(el => { el.scrollTop = el.scrollLeft = 0; });
  await expect(cell(1, 3)).toHaveText('€2.00');
  expect(await width(3)).toBe(grown);
  await picker.setInputFiles({ ...payload, name: 'best-fit-reopened.xlsx' });
  await expect(cell(1, 3)).toHaveText('€2.00');
  await expect.poll(() => width(3)).toBeCloseTo(initial, 0);
});
