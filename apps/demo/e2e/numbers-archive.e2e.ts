import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  createLargeMergedNumbersArchive, createModernNumbersArchive, createNumbersCategoriesArchive,
  createNumbersConditionalHighlightArchive, createNumbersPictureFillArchive, createNumbersPivotArchive, createNumbersRichTextLinksArchive,
  createNumbersTableTitlesArchive, createNumbersTrackHeadersArchive,
  createWideSparseNumbersArchive, numbersEnglishGreece, numbersEnglishTurkey, numbersFrenchCalendar, numbersPersian
} from '../../../packages/iwork/test/fixtures/numbers-archive.mjs';
import { countNearbyPixels } from './screenshot-pixels';

test('opens saved Numbers rich-text links from the last virtual row', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'rich-text-links.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersRichTextLinksArchive({ capitalization: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const first = grid.locator('tr[aria-rowindex="2"] td[aria-colindex="2"]');
  await expect(first.getByRole('link', { name: 'Email' })).toHaveAttribute('href', 'mailto:help@example.invalid');
  await expect(first.getByRole('link', { name: 'call' })).toHaveAttribute('href', 'tel:+15550100');
  await expect(first.getByRole('link')).toHaveCount(2);
  await expect(first.getByText('. Blocked', { exact: true })).toBeVisible();

  await grid.evaluate(el => { el.scrollTop = el.scrollHeight; el.scrollLeft = el.scrollWidth; });
  const last = grid.locator('tr[aria-rowindex="100001"] td[aria-colindex="129"]');
  const report = last.getByRole('link', { name: /^Open report$/i });
  const target = 'https://links.example.invalid/report?q=1#summary';
  await expect(report).toBeInViewport();
  await expect(report).toHaveAttribute('href', target);
  await expect(report).toHaveCSS('font-weight', '700');
  await expect(report).toHaveCSS('font-variant-caps', 'small-caps');
  await expect(report).toHaveCSS('background-color', 'color(display-p3 0 0.5 1 / 0.5)');
  const summary = last.getByText('🙂 Summary', { exact: true });
  await expect(summary).toHaveCSS('background-color', 'rgb(191, 191, 191)');
  await expect(summary).toHaveCSS('text-transform', 'uppercase');
  const today = last.getByText('today', { exact: true });
  await expect(today).toBeVisible();
  await expect(today).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(today).toHaveCSS('font-variant-caps', 'normal');
  await expect(today).toHaveCSS('text-transform', 'none');
  await expect(last).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);

  await page.context().route('https://links.example.invalid/**', route => {
    expect(route.request().headers().referer).toBeUndefined();
    return route.fulfill({ contentType: 'text/plain', body: 'Saved report destination' });
  });
  const [popup] = await Promise.all([page.waitForEvent('popup'), report.press('Enter')]);
  await expect(popup).toHaveURL(target);
  await expect(popup.locator('body')).toHaveText('Saved report destination');
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  await popup.close();
});

test('keeps frozen Numbers merge links in reading order through hidden tracks and scrolling', async ({ page, browserName }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'frozen-merge-links.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersRichTextLinksArchive({ frozenMerge: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const merge = '[data-merge-ref="1:1"]';
  const fragments = grid.locator(merge);
  const origin = grid.locator(merge + ':not([aria-hidden])');
  const copies = grid.locator(merge + '[aria-hidden="true"]');
  await expect(fragments).toHaveCount(4);
  await expect(origin).toHaveAttribute('aria-colindex', '3');
  await expect(origin.locator('..')).toHaveAttribute('aria-rowindex', '3');
  await expect(origin).toHaveCSS('border-top-color', 'rgb(34, 85, 170)');
  await expect(copies.locator('a[href]')).toHaveCount(6);
  await expect(copies.locator('a[href]:not([tabindex="-1"])')).toHaveCount(0);
  const email = origin.getByRole('link', { name: 'Email', exact: true });
  const phone = origin.getByRole('link', { name: 'call', exact: true });
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await email.press(tab);
  await expect(phone).toBeFocused();
  await phone.press(tab);
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[aria-hidden="true"]')))).toBe(false);

  await grid.evaluate(el => { el.scrollTop = 26 * 2048; el.scrollLeft = el.scrollWidth; });
  await expect(grid.locator('th[aria-colindex="129"]')).toBeInViewport();
  await expect(fragments).toHaveCount(4);
  await expect(copies.locator('a[href]:not([tabindex="-1"])')).toHaveCount(0);
  await expect(phone).toBeInViewport();
  await expect(origin).toHaveCSS('border-top-color', 'rgb(34, 85, 170)');
  await expect.poll(() => copies.evaluateAll(cells =>
    cells.filter(cell => getComputedStyle(cell).borderRightColor === 'rgb(85, 34, 153)').length)).toBe(2);

  await grid.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const last = grid.locator('tr[aria-rowindex="100001"] td[aria-colindex="129"]').getByRole('link', { name: 'Open report' });
  await expect(last).toBeInViewport();
  await expect(last).toHaveAttribute('href', 'https://links.example.invalid/report?q=1#summary');
});

for (const virtual of [true, false]) test(`renders saved Numbers table titles and captions with virtual=${virtual}`, async ({ page }) => {
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/iwork/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes, virtual }) => {
    const { createIworkViewer } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0';
    document.body.replaceChildren(host);
    await createIworkViewer(host, { virtual }).preview(new Uint8Array(bytes), { cache: false });
  }, { moduleUrl, bytes: [...await createNumbersTableTitlesArchive()], virtual });
  const table = page.getByRole('region', { name: 'Quarterly plan' });
  const caption = table.getByRole('heading', { name: 'Quarterly plan' });
  const run = caption.locator('.pptxv-run');
  await expect(caption).toHaveCSS('min-height', '38px');
  await expect(caption).toHaveCSS('border-top-color', 'rgb(51, 102, 153)');
  await expect(caption).toHaveCSS('width', '270px');
  await expect(run).toHaveCSS('font-size', '18px');
  await expect(run).toHaveCSS('font-style', 'italic');
  await expect(run).toHaveCSS('color', 'rgb(51, 102, 153)');
  await expect(caption.locator('.pptxv-paragraph')).toHaveCSS('text-align', 'center');
  const bounds = (await caption.boundingBox())!;
  const header = (await table.locator('.xlsxv-col-header').first().boundingBox())!;
  expect(Math.abs(bounds.x - header.x)).toBeLessThanOrEqual(1);
  const hidden = page.getByRole('region', { name: 'Hidden heading' });
  await expect(hidden.getByRole('heading')).toHaveCount(0);
  await expect(hidden.locator('.iworkv-numbers-caption-below')).toHaveCount(0);

  const below = table.locator('.iworkv-numbers-caption-below');
  const grid = page.locator('.xlsxv-grid');
  const advance = () => grid.evaluate(el => { el.scrollTop = el.scrollHeight; });
  if (!virtual) {
    await expect(below).toHaveCount(0);
    for (let rendered = 200; rendered <= 1000; rendered += 100) {
      await advance();
      await expect(table.locator('tbody tr')).toHaveCount(rendered);
    }
  }
  await advance();
  await expect(below).toBeInViewport();
  await expect(below.locator('.pptxv-paragraph')).toHaveText(['Verified totals', 'Published in December']);
  await expect(below.locator('.pptxv-run').first()).toHaveCSS('font-weight', '700');
  await expect(below.locator('.pptxv-run').first()).toHaveCSS('font-size', '14px');
  await expect(below).toHaveCSS('width', '270px');
  await expect(table.locator('tr[aria-rowindex="1001"]')).toBeInViewport();
  await expect.poll(() => below.evaluate(element => {
    const physicalTable = element.closest('.iworkv-numbers-table')?.querySelector('table');
    return physicalTable ? element.getBoundingClientRect().top - physicalTable.getBoundingClientRect().bottom : NaN;
  })).toBeCloseTo(10, 0);
  const belowBounds = (await below.boundingBox())!;
  expect(Math.abs(belowBounds.x - header.x)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Inventory', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Warehouse stock' })).toBeVisible();
  await expect(page.locator('.iworkv-numbers-caption-below')).toHaveCount(0);
});

for (const virtual of [true, false]) test(`paints saved Numbers picture modes with virtual=${virtual}`, async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 740 });
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/iwork/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes, virtual }) => {
    const { createIworkViewer } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0';
    document.body.replaceChildren(host);
    await createIworkViewer(host, { virtual }).preview(new Uint8Array(bytes), { cache: false });
  }, { moduleUrl, bytes: [...await createNumbersPictureFillArchive()], virtual });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const layer = (row: number, column: number) => cell(row, column).locator('.pptxv-fill-layer');
  await expect(cell(1, 4).locator('.pptxv-run')).toHaveText('Picture');
  for (const [i, size] of ['36px 18px', '100% 100%', '36px 18px', 'cover', 'contain'].entries()) {
    await expect(layer(1, i + 1)).toHaveCSS('background-size', size);
    await expect(layer(2, i + 1)).toHaveCSS('background-size', size);
    await expect.poll(async () => (await layer(1, i + 1).boundingBox())?.height ?? 0).toBeCloseTo(81, -1);
  }
  await expect(layer(1, 3)).toHaveCSS('background-repeat', 'repeat');
  const red: [number, number, number] = [230, 30, 30], green: [number, number, number] = [32, 144, 72];
  const white: [number, number, number] = [255, 255, 255];
  const pixel = async (column: number, x: number, y: number, rgb: [number, number, number]) => {
    await expect.poll(async () => {
      const rect = await layer(1, column).boundingBox();
      return rect ? countNearbyPixels(page, rect.x + x, rect.y + y, rgb, 12) : 0;
    }).toBeGreaterThan(20);
  };
  await pixel(1, 10, 20, white);
  await pixel(1, 44, 38, red);
  await pixel(2, 32, 28, red);
  await pixel(3, 6, 24, red);
  await pixel(3, 18, 24, green);
  await pixel(4, 32, 28, green);
  await pixel(5, 10, 7, white);
  await pixel(5, 10, 28, red);
  const label = (await cell(1, 4).locator('.pptxv-run').boundingBox())!;
  await expect.poll(() => countNearbyPixels(page, label.x + label.width / 2, label.y + label.height / 2,
    [17, 24, 39], 25)).toBeGreaterThan(2);
  const singleRow = (await layer(2, 6).boundingBox())!;
  expect(singleRow.width).toBeCloseTo(560, 0);
  expect(singleRow.height).toBeCloseTo(82, 0);
  if (!virtual) return;

  expect(await grid.evaluate(async el => {
    const height = el.scrollHeight, body = el.querySelector('tbody');
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
    return height === el.scrollHeight && body === el.querySelector('tbody');
  })).toBe(true);
  await grid.evaluate(el => { el.scrollTop = 82 * 90; el.scrollLeft = 112 * 35; });
  const merged = grid.locator('[data-merge-ref="3:6"]');
  await expect.poll(() => merged.evaluate(el => Number(el.parentElement!.getAttribute('aria-rowindex')))).toBeGreaterThan(4);
  const clipped = merged.locator('.pptxv-fill-layer');
  const source = (await clipped.boundingBox())!, shown = (await merged.boundingBox())!, viewport = (await grid.boundingBox())!;
  expect(source.width).toBeCloseTo(5600, 0);
  expect(source.height).toBeCloseTo(9840, 0);
  expect(source.x).toBeLessThan(shown.x);
  expect(source.y).toBeLessThan(shown.y);
  const phase = (start: number, origin: number, step: number, offset: number) =>
    origin + Math.ceil((start - origin - offset) / step) * step + offset;
  const x = phase(Math.max(shown.x, viewport.x + 60), source.x, 36, 6);
  const y = phase(Math.max(shown.y, viewport.y + 40), source.y, 18, 7);
  await expect.poll(() => countNearbyPixels(page, x, y, red, 12)).toBeGreaterThan(20);
  await expect.poll(() => countNearbyPixels(page, x + 12, y, green, 12)).toBeGreaterThan(20);
});

test('tints one Numbers picture for regular, blank and clipped merged cells', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 740 });
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/iwork/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    const { createIworkViewer } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0';
    document.body.replaceChildren(host);
    const pngs: string[] = [], revoked: string[] = [];
    const createUrl = URL.createObjectURL.bind(URL), revokeUrl = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      const url = createUrl(blob);
      if (blob.type === 'image/png') pngs.push(url);
      return url;
    };
    URL.revokeObjectURL = url => { revoked.push(url); revokeUrl(url); };
    const viewer = createIworkViewer(host);
    Object.assign(window, { tintTest: { viewer, pngs, revoked, bytes } });
    await viewer.preview(new Uint8Array(bytes), { cache: false });
  }, { moduleUrl, bytes: [...await createNumbersPictureFillArchive({ tinted: true })] });
  const grid = page.locator('.xlsxv-grid');
  const pngs = () => page.evaluate(() => (window as any).tintTest.pngs as string[]);
  await expect.poll(async () => (await pngs()).length).toBe(1);
  const [url] = await pngs();
  const cell = (row: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="4"] .pptxv-fill-layer`);
  for (const row of [1, 2]) await expect(cell(row)).toHaveCSS('background-image', `url("${url}")`);
  const solid: [number, number, number] = [115, 15, 143], translucent: [number, number, number] = [136, 164, 210];
  const transparent: [number, number, number] = [255, 255, 255];
  const rect = (await cell(1).boundingBox())!;
  for (const [offset, color] of [[6, solid], [18, translucent], [30, transparent]] as const) {
    await expect.poll(() => countNearbyPixels(page, rect.x + offset, rect.y + 24, color, 12)).toBeGreaterThan(20);
  }

  await grid.evaluate(el => { el.scrollTop = 82 * 90; el.scrollLeft = 112 * 35; });
  const paint = grid.locator('[data-merge-ref="3:6"] .pptxv-fill-layer');
  await expect.poll(() => paint.evaluate(el => el.getBoundingClientRect().top)).toBeLessThan(0);
  await expect(paint).toHaveCSS('background-image', `url("${url}")`);
  await expect(async () => {
    const source = await paint.boundingBox(), viewport = await grid.boundingBox();
    if (!source || !viewport) throw new Error('The virtual window has not mounted the clipped picture.');
    const x = source.x + Math.ceil((viewport.x + 60 - source.x - 6) / 36) * 36 + 6;
    const y = viewport.y + 140;
    for (const [index, color] of [solid, translucent, transparent].entries()) {
      expect(await countNearbyPixels(page, x + 12 * index, y, color, 12)).toBeGreaterThan(20);
    }
  }).toPass({ timeout: 5000 });
  expect(await pngs()).toEqual([url]);
  await page.evaluate(async () => {
    const state = (window as any).tintTest;
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...options) {
      encode.call(this, blob => { state.finishEncode = () => callback(blob); }, ...options);
    };
    await state.viewer.preview(new Uint8Array(state.bytes), { cache: false });
  });
  await page.waitForFunction(() => typeof (window as any).tintTest.finishEncode === 'function');
  expect(await page.evaluate(async url => {
    const { viewer, revoked, pngs, finishEncode } = (window as any).tintTest;
    viewer.destroy();
    finishEncode();
    await new Promise(resolve => setTimeout(resolve, 0));
    return { revoked: revoked.includes(url), created: pngs };
  }, url)).toEqual({ revoked: true, created: [url] });
});

test('renders modern Numbers values in the worker across a wide table', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'modern-values.numbers',
    mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createModernNumbersArchive())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(cell(1, 1)).toHaveText('-12.50%');
  await expect(cell(1, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
  await expect(cell(1, 1).locator('.pptxv-run')).toHaveCSS('font-weight', '700');
  await expect(cell(1, 2)).toHaveText('1999-12-31 23:59:59');
  await expect(cell(1, 3)).toHaveText('36:00:00');
  await expect(cell(1, 4)).toHaveText('Available');
  await expect(cell(1, 5)).toHaveText('Modern text');
  await expect(cell(1, 5).locator('.pptxv-paragraph')).toHaveCSS('text-align', 'center');
  await expect(cell(1, 5).locator('.pptxv-run')).toHaveCSS('font-weight', '400');
  await expect(cell(1, 5).locator('.pptxv-run')).toHaveCSS('font-style', 'italic');
  await expect(cell(1, 5).locator('.pptxv-run')).toHaveCSS('font-size', '16px');
  await expect(cell(1, 5).locator('.pptxv-run')).toHaveCSS('font-family', /Helvetica Neue/);
  await expect(cell(2, 1)).toHaveText('36:00');
  await expect(cell(2, 2)).toHaveText('-1h 1m 1s 125ms');
  await expect(cell(2, 3)).toHaveText('0 days');
  await expect(cell(2, 4)).toHaveText('01:01.001');
  await expect(cell(3, 1)).toHaveText('-1.23E-05');
  await expect(cell(3, 2)).toHaveText('3 16/113');
  await expect(cell(3, 3)).toHaveText('-1 2/4');
  await expect(cell(3, 4)).toHaveText('FFFFFF01');
  await expect(cell(4, 1)).toHaveText('3');
  await expect(cell(4, 2)).toHaveText('(123,456.79)');
  await expect(cell(4, 3).locator('.pptxv-run')).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(cell(4, 4).locator('.pptxv-run')).not.toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(cell(4, 5)).toHaveText('£(9,876,543.22)');
  await expect(cell(4, 6)).toHaveText('$ (1,234.56)');
  await expect(cell(4, 8)).toHaveText('3');
  await expect(cell(4, 8)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
  await expect(cell(4, 8).locator('.pptxv-run')).toHaveCSS('color', 'rgb(204, 0, 102)');
  await expect(cell(5, 1)).toHaveText('Thursday, 29 February 2024 1:04:05.12345 PM AD');
  await expect(cell(5, 2)).toHaveText('Sun5172026AD');
  await expect(cell(5, 3)).toHaveText('Epoch 2001/01/01 24:00 0');
  await expect(cell(5, 4)).toHaveText('1372143');
  await expect(cell(5, 5)).toHaveText('Friday, 31 December 1999 11:59:59.00000 PM AD');
  await expect(cell(6, 1)).toHaveText('Zero or below 1,234.56');
  await expect(cell(6, 3)).toHaveText('Ref 007%: 1,234.56');
  await expect(cell(6, 4)).toHaveText('Tag [A&B]');
  await expect(cell(6, 5)).toHaveText('Tag [Styled text]');
  await expect(cell(6, 5).locator('.pptxv-run').nth(1)).toHaveCSS('font-weight', '700');
  await expect(cell(6, 5).locator('.pptxv-run').nth(1)).toHaveCSS('font-style', 'italic');
  await expect(cell(6, 6)).toHaveText('CHF 42.45 paid');
  await expect(cell(6, 7)).toHaveText('5% of 12.5%');
  await expect.poll(() => cell(6, 10).textContent()).toBe('-    42.12');
  await expect(cell(6, 11)).toHaveText('Zero or below 2.5');
  await expect(cell(7, 1).getByRole('checkbox')).toHaveAttribute('aria-checked', 'false');
  await expect(cell(7, 2).getByRole('checkbox')).toHaveAttribute('aria-checked', 'true');
  await expect(cell(7, 2).getByRole('checkbox')).toHaveAttribute('aria-readonly', 'true');
  await expect(cell(7, 3).getByRole('img', { name: '0/5' })).toHaveText('•••••');
  await expect(cell(7, 5).getByRole('img', { name: '5/5' })).toHaveText('★★★★★');
  await expect(cell(7, 6).getByRole('checkbox')).toHaveText('☐');
  await expect(cell(7, 7).getByRole('img', { name: '2/5' })).toHaveText('★★•••');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(100_000, 2041).getByRole('checkbox')).toHaveText('☑');
  const rating = cell(100_000, 2042).getByRole('img', { name: '3/5' });
  await expect(rating).toHaveText('★★★••');
  await expect(async () => {
    await rating.scrollIntoViewIfNeeded({ timeout: 1000 });
    await expect(rating).toBeInViewport({ timeout: 1000 });
  }).toPass({ timeout: 5000 });
  const slots = await rating.locator('.pptxv-run').evaluateAll(runs => runs.map(run => run.getBoundingClientRect().width));
  expect(slots[0]).toBeGreaterThan(12);
  expect(Math.max(...slots) - Math.min(...slots)).toBeLessThan(1);
  await grid.evaluate(grid => { grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(100_000, 2043)).toHaveText('Zero or below 1,234.56');
  await expect(cell(100_000, 2044)).toHaveText('Epoch 2001/01/01 24:00 0');
  const accounting = cell(100_000, 2045).locator('.iworkv-accounting .pptxv-paragraph');
  await expect(accounting).toHaveText('$ (1,234.56)');
  await expect(accounting).toHaveCSS('justify-content', 'space-between');
  const [currency, amount] = await accounting.locator('.pptxv-run').evaluateAll(runs => runs.map(run => run.getBoundingClientRect().toJSON()));
  expect(amount.left - currency.right).toBeGreaterThan(20);
  await expect(cell(100_000, 2046)).toHaveText('1.00E+01');
  await expect(cell(100_000, 2047)).toHaveText('1 day 1 hour');
  await expect(cell(100_000, 2048)).toHaveText('€42.50');
  await expect(cell(100_000, 2048).locator('.pptxv-run')).toHaveCSS('color', 'rgb(204, 0, 102)');
  await expect(cell(100_000, 2048)).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
  await grid.evaluate(grid => { grid.scrollLeft = 0; });
  const savedError = cell(99_999, 1);
  await expect(savedError).toHaveText('#ERROR!');
  await expect(savedError).toBeInViewport();
  await expect(savedError).toHaveAccessibleDescription('IF(A1<3, "<Example>", "No"))');
  await expect(savedError).toHaveAttribute('title', 'IF(A1<3, "<Example>", "No"))');
  await expect(cell(99_999, 2)).toHaveText('#ERROR!');
  await expect(cell(99_999, 2)).not.toHaveAttribute('title');
  await expect(cell(99_999, 4)).toHaveText('Draft');
  await expect(cell(99_999, 5)).toHaveText('€1,200.00');
  await expect(cell(99_999, 6)).toHaveText('2001-01-01');
  await expect(cell(99_999, 7)).toHaveText('Open');
  await expect(cell(99_999, 8)).toHaveText('');
});

test('preserves exact Numbers decimals in numeric formats and distant grid cells', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'decimal-precision.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createModernNumbersArchive({ decimalPrecision: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  const expected = ['1.00', '1.01', '$ (1.00)', '1.00%', '1.00%', '9,007,199,254,740,993.00',
    'CHF\u00a01.01 paid', '5% of 1.3%'];
  for (const [index, text] of expected.entries()) await expect(cell(8, index + 1)).toHaveText(text);
  const otherFormats = ['1.00E+01', '1.23456789012345678901E+00', '-1 1/4', '9007199254740993 1/8',
    '20000000000001', '-0001', '1 1/4', '1E-400'];
  for (const [index, text] of otherFormats.entries()) await expect(cell(9, index + 1)).toHaveText(text);
  await expect(cell(8, 3).locator('.iworkv-accounting')).toHaveText('$ (1.00)');
  for (const [index, text] of ['(0)', '$ ()', '$ ()', '0'].entries()) await expect(cell(11, index + 1)).toHaveText(text);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(100_000, 2048);
  await expect(cell(100_000, 2046).locator('.iworkv-accounting')).toHaveText('$ ()');
  await expect(cell(100_000, 2047)).toHaveText('5FFFFFFFFFFFFF');
  await expect(last).toHaveText('€9007199254740994.00');
  await expect(last).toBeInViewport();
  await expect(last.locator('.pptxv-run')).toHaveCSS('color', 'rgb(204, 0, 102)');
});

test('renders saved Numbers quarter labels and week-years through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'saved-calendar-formats.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createModernNumbersArchive({ ...numbersFrenchCalendar, calendarTokens: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const first = '2021-01-01 week 2020-W53-5';
  const expected = [first, '2020-12-31 week 2020-W53-4', '2021-01-04 week 2021-W01-1',
    '2020 20 2021 day 5 05 5 5 ven. vendredi V ven. vendredi V', '2 02 T2 2e trimestre 2 2 02 T2 2e trimestre 2', first];
  for (const [index, value] of expected.entries()) await expect(cell(10, index + 1)).toHaveText(value);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(100_000, 2048);
  await expect(last).toHaveText(first);
  await expect(last).toBeInViewport();
});

test('honors the saved Numbers currency and percent symbol positions', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh');
  const pick = page.getByLabel('导入文件', { exact: true });
  const open = async (options: Parameters<typeof createModernNumbersArchive>[0]) => pick.setInputFiles({
    name: `number-formats-${options?.locale}.numbers`, mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createModernNumbersArchive(options))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await open(numbersEnglishTurkey);
  await expect(cell(1, 1)).toHaveText('-%12,50');
  await expect(cell(4, 3)).toHaveText('%12,35');
  await expect(cell(4, 3).locator('.pptxv-run')).toHaveCSS('color', 'rgb(255, 0, 0)');
  await open({ ...numbersEnglishGreece, signedCurrency: true });
  await expect.poll(() => cell(1, 6).textContent()).toBe('123,45\u00a0€');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const accounting = cell(100_000, 2045).locator('.iworkv-accounting .pptxv-paragraph');
  await expect(accounting).toHaveText('(1.234,56) US$');
  await expect.poll(() => accounting.locator('.pptxv-run').evaluateAll(runs => {
    if (runs.length !== 2) return 0;
    const [amount, currency] = runs.map(run => run.getBoundingClientRect());
    return currency.left - amount.right;
  })).toBeGreaterThan(20);
  const last = cell(100_000, 2048);
  await expect.poll(() => last.textContent()).toBe('-42,50\u00a0€');
  await expect(last).toBeInViewport();
  await grid.evaluate(element => { element.scrollLeft = 0; });
  await expect.poll(() => cell(99_999, 5).textContent()).toBe('1.200,00\u00a0€');
  await open({ locale: 'nl_NL', signedCurrency: true, formattingSymbols: { currencyPattern: '¤\u00a0#,##0.00;¤\u00a0-#,##0.00' } });
  await expect(cell(1, 6)).toHaveText('€\u00a0123,45');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(last).toHaveText('€\u00a0-42,50');
  await expect(last).toBeInViewport();
});

test('renders localized scientific notation from Numbers cells across virtual windows', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'persian-scientific.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createModernNumbersArchive(numbersPersian))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect.poll(() => cell(3, 1).textContent()).toBe('\u200e−۱٫۲۳×۱۰^\u200e−۰۵');
  await expect.poll(() => cell(3, 8).textContent()).toBe('۱٫۲۳×۱۰^\u200e+۰۳');
  await expect.poll(() => cell(6, 9).textContent()).toBe('۱٫۲۳×۱۰^\u200e−۰۵');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const lastScientific = cell(100_000, 2046);
  await expect.poll(() => lastScientific.textContent()).toBe('۱٫۰۰×۱۰^\u200e+۰۱');
  await expect(lastScientific).toBeInViewport();
  await expect(cell(100_000, 2048)).toBeInViewport();
});

test('resolves Numbers automatic alignment through the last virtual cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'auto-alignment.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createModernNumbersArchive({ automaticAlignment: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const paragraph = (row: number, column: number) => cell(row, column).locator('.pptxv-paragraph');
  await expect(paragraph(1, 1)).toHaveCSS('text-align', 'center');
  await expect(paragraph(1, 2)).toHaveCSS('text-align', 'right');
  await expect(paragraph(1, 3)).toHaveCSS('text-align', 'right');
  await expect(paragraph(1, 4)).toHaveCSS('text-align', 'left');
  await grid.evaluate(element => { element.scrollLeft = 1100; });
  await expect(cell(1, 10)).toHaveText('123');
  await expect(paragraph(1, 10)).toHaveCSS('text-align', 'left');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(100_000, 2048);
  await expect(last).toHaveText('€42.50');
  await expect(last).toBeInViewport();
  await expect(last.locator('.pptxv-paragraph')).toHaveCSS('text-align', 'right');
});

test('renders modern and legacy stored cells at the end of a wide sparse Numbers table', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'wide-sparse-rows.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createWideSparseNumbersArchive())
  });
  const grid = page.locator('.xlsxv-grid');
  await expect(grid.locator('tr[aria-rowindex="2"] td[aria-colindex="2"]')).toHaveText('Row start');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(grid.locator('tr[aria-rowindex="4096"] td[aria-colindex="2049"]')).toHaveText('Modern edge');
  const last = grid.locator('tr[aria-rowindex="4097"] td[aria-colindex="2049"]');
  await expect(last).toHaveText('Legacy edge');
  await expect(last).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('keeps fitted and explicit Numbers heights, visibility and styles on their own tracks', async ({ page }) => {
  const rowCount = 100_000;
  await page.goto('./?view=preview&lang=zh');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'indexed-tracks.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersTrackHeadersArchive({ fittingColumns: 128, rowCount }))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  const rowStyle = cell(1, 1), columnStyle = cell(2, 1), localStyle = cell(1, 3), normal = cell(2, 2);
  await expect(rowStyle).toHaveText('Row wins');
  await expect(rowStyle).toHaveCSS('background-color', 'rgb(153, 204, 255)');
  await expect(rowStyle.locator('.pptxv-run')).toHaveCSS('font-size', '17px');
  await expect(columnStyle).toHaveCSS('background-color', 'rgb(204, 238, 204)');
  await expect(columnStyle.locator('.pptxv-run')).toHaveCSS('font-size', '13px');
  await expect(localStyle).toHaveCSS('background-color', 'rgb(255, 230, 102)');
  await expect(localStyle.locator('.pptxv-run')).toHaveCSS('font-size', '21px');
  await expect(normal).toHaveText('Default');
  await expect(cell(1, 6)).toHaveCSS('background-color', 'rgb(153, 204, 255)');
  await expect(grid.locator('tr[aria-rowindex="5"], td[aria-colindex="5"]')).toHaveCount(0);
  await expect(cell(5, 5)).toHaveText('After hidden');
  const firstSize = (await rowStyle.boundingBox())!, normalSize = (await normal.boundingBox())!;
  expect([firstSize.width, firstSize.height]).toEqual([124, 46]);
  expect([normalSize.width, normalSize.height]).toEqual([96, 34.75]);
  await expect(grid.locator('tr[aria-rowindex="4"]')).toHaveCSS('height', '18.25px');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(rowCount, 128);
  await expect(last).toHaveText('Last cell');
  await expect(last).toBeInViewport();
  const lastSize = (await last.boundingBox())!;
  expect([lastSize.width, lastSize.height]).toEqual([144, 51]);
  await expect(grid.locator(`tr[aria-rowindex="${rowCount}"]`)).toHaveCSS('height', '73.5px');
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('applies saved Numbers header capitalization with cell overrides in the virtual grid', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'capitalization.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersTrackHeadersArchive({ capitalization: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const run = (row: number, column: number) => grid.locator(
    `tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"] .pptxv-run`);
  await expect(run(1, 1)).toHaveText('Row wins');
  await expect(run(1, 1)).toHaveText('ROW WINS', { useInnerText: true });
  await expect(run(2, 1)).toHaveCSS('font-variant-caps', 'small-caps');
  await expect(run(1, 3)).toHaveText('Cell wins', { useInnerText: true });
  await expect(run(1, 3)).toHaveCSS('text-transform', 'none');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = run(4096, 128);
  await expect(last).toBeInViewport();
  await expect(last).toHaveText('Last cell');
  await expect(last).toHaveText('Last Cell', { useInnerText: true });
});

test('honors saved Numbers right indents for wrapping and distant right-aligned text', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'right-indent.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersTrackHeadersArchive({ rightIndent: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const paragraph = (row: number, column: number) => cell(row, column).locator('.pptxv-paragraph');
  const first = paragraph(1, 1);
  await expect(first).toHaveText('ABCD EFGH');
  await expect(first).toHaveCSS('padding-right', '44px');
  await expect.poll(() => first.locator('.pptxv-run').evaluate(element =>
    new Set(Array.from(element.getClientRects(), rect => rect.top)).size)).toBe(2);
  await expect(paragraph(1, 2)).toHaveCSS('padding-right', '44px');
  await expect(paragraph(1, 3)).toHaveCSS('padding-right', '24px');
  await expect(paragraph(2, 2)).toHaveCSS('padding-right', '0px');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = paragraph(4096, 128);
  await expect(last).toHaveText('Last cell');
  await expect(last).toHaveCSS('padding-right', '24px');
  await expect(last).toHaveCSS('text-align', 'right');
  await expect(last).toBeInViewport();
  const [textEnd, rightEdge] = await last.evaluate(element => [
    element.querySelector('.pptxv-run')!.getBoundingClientRect().right, element.getBoundingClientRect().right
  ]);
  expect(rightEdge - textEnd).toBeCloseTo(24, 0);
});

test('renders saved Numbers categories and keeps paint on moved source rows', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'saved-categories.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersCategoriesArchive())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column = 1) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 2)).toHaveText('Name');
  await expect(cell(1)).toBeEmpty();
  expect((await cell(1).boundingBox())?.width).toBeCloseTo(44, 0);
  await expect(cell(2)).toHaveText('FALSE');
  await expect(cell(2)).not.toHaveAttribute('colspan', /./);
  await expect(cell(2, 2)).toBeEmpty();
  await expect(cell(2, 2)).toHaveCSS('background-color', 'rgb(210, 210, 210)');
  await expect(cell(2, 2)).toHaveCSS('border-top-color', 'rgb(51, 34, 102)');
  await expect(cell(2, 2)).toHaveCSS('border-bottom-color', 'rgb(34, 68, 102)');
  await expect(cell(2, 2)).toHaveCSS('border-right-color', 'rgb(136, 153, 170)');
  await expect(cell(2, 4)).toHaveCSS('border-right-color', 'rgb(170, 136, 51)');
  await expect(cell(3)).toHaveText('Fruit');
  await expect(cell(3)).toHaveCSS('background-color', 'rgb(210, 210, 210)');
  await expect(cell(3, 4)).toHaveCSS('border-top-color', 'rgb(0, 102, 68)');
  expect(await cell(3).locator('.pptxv-run').evaluate(run =>
    run.getBoundingClientRect().right > run.closest('td')!.getBoundingClientRect().right)).toBe(true);
  const offset = async (row: number) => cell(row).locator('.pptxv-run').evaluate(run =>
    run.getBoundingClientRect().left - run.closest('td')!.getBoundingClientRect().left);
  expect(await offset(3)).toBeGreaterThan(await offset(2));
  await expect(cell(4)).toHaveCSS('background-color', 'rgb(220, 220, 220)');
  await expect(cell(4, 2)).toHaveText('First in view');
  await expect(cell(4, 2)).toHaveAttribute('colspan', '2');
  await expect(cell(4, 2)).toHaveCSS('border-left-color', 'rgb(85, 34, 153)');
  const strokes = cell(4, 2).locator('.xlsxv-merge-border-segment');
  await expect(strokes.nth(0)).toHaveCSS('border-top-color', 'rgb(0, 85, 80)');
  await expect(strokes.nth(1)).toHaveCSS('border-top-color', 'rgb(136, 85, 68)');
  await expect(cell(4, 4)).toHaveCSS('background-color', 'rgb(153, 204, 255)');
  await expect(grid.getByText('Hidden in view', { exact: true })).toHaveCount(0);
  await expect(cell(7, 2)).toHaveText('Last in view');
});

test('hides descendants under a saved collapsed Numbers category', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  const picker = page.getByLabel('Import files', { exact: true });
  const grid = page.locator('.xlsxv-grid');
  for (const collapse of ['full', 'clipped']) {
    await picker.setInputFiles({ name: `collapsed-${collapse}.numbers`, mimeType: 'application/vnd.apple.numbers',
      buffer: Buffer.from(await createNumbersCategoriesArchive({ collapse })) });
    const group = grid.getByRole('cell', { name: 'FALSE', exact: true });
    await expect(group).toHaveAttribute('aria-description', 'Collapsed category');
    await expect(group.locator('.iworkv-category-marker')).toHaveClass(/is-collapsed/);
    await expect(grid.getByRole('cell', { name: 'Other', exact: true })).toHaveAttribute('aria-description', 'Expanded category');
    await expect(grid.getByText('Footer', { exact: true })).toBeVisible();
    for (const name of ['Fruit', 'First in view', 'Hidden in view']) await expect(grid.getByText(name, { exact: true })).toHaveCount(0);
  }
});

test('renders contiguous vertical merges within a saved Numbers category', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'vertical-category-merge.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersCategoriesArchive({ verticalMerge: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const merged = grid.getByRole('cell', { name: 'First in view', exact: true });
  await expect(grid.getByRole('cell', { name: 'Fruit', exact: true })).toBeVisible();
  await expect(merged).toHaveAttribute('rowspan', '2');
  await expect(merged).toHaveAttribute('colspan', '2');
  await expect(merged).toHaveAttribute('aria-colindex', '3');
  expect(await merged.locator('.xlsxv-merge-border-segment').evaluateAll(edges => edges
    .map(edge => getComputedStyle(edge).borderLeftColor).filter(color => color === 'rgb(85, 34, 153)' || color === 'rgb(221, 119, 68)')))
    .toEqual(['rgb(85, 34, 153)', 'rgb(221, 119, 68)']);
  await expect(grid.getByText('Hidden in view', { exact: true })).toHaveCount(0);
  await expect(grid.getByText('Footer', { exact: true })).toBeVisible();
});

test('renders the footer after thousands of rows omitted from a saved Numbers category view', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'large-collapsed-category.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersCategoriesArchive({ collapse: 'clipped', omittedRows: 4096 }))
  });
  const grid = page.locator('.xlsxv-grid');
  await expect(grid.getByRole('cell', { name: 'FALSE', exact: true })).toHaveAttribute('aria-description', 'Collapsed category');
  await expect(grid.getByRole('cell', { name: 'Other', exact: true })).toHaveAttribute('aria-description', 'Expanded category');
  await expect(grid.getByText('Last in view', { exact: true })).toBeVisible();
  await expect(grid.getByText('Footer', { exact: true })).toBeVisible();
  await expect(grid.locator('tbody tr')).toHaveCount(5);
  await expect(grid.getByText('Hidden in view', { exact: true })).toHaveCount(0);
});

test('renders saved gutter paint, category borders and restarted banding in a wide Numbers table', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'wide-category.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersCategoriesArchive({ columnCount: 2048, banded: true, clearGutterFill: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const heading = grid.locator('tr[aria-rowindex="3"]');
  await expect(heading.getByText('FALSE', { exact: true })).toBeVisible();
  await expect(grid.locator('tr[aria-rowindex="2"] td[aria-colindex="2"]')).toHaveCSS('background-color', 'rgb(153, 204, 255)');
  await expect(grid.locator('tr[aria-rowindex="8"] td[aria-colindex="2"]')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(grid.getByRole('cell', { name: 'Last in view', exact: true })).toHaveCSS('background-color', 'rgb(234, 241, 255)');
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  const last = heading.locator('td[aria-colindex="2050"]');
  await expect(last).toBeVisible();
  await expect(last).toHaveCSS('background-color', 'rgb(210, 210, 210)');
  await expect(last).toHaveCSS('border-top-color', 'rgb(51, 34, 102)');
  await expect(last).toHaveCSS('border-right-color', 'rgb(170, 136, 51)');
  await expect(grid.locator('tr[aria-rowindex="7"] td[aria-colindex="2050"]')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(grid.locator('tr[aria-rowindex="8"] td[aria-colindex="2050"]')).toHaveCSS('background-color', 'rgb(234, 241, 255)');
  await expect(heading.getByText('FALSE', { exact: true })).toHaveCount(0);
});

test('renders saved Numbers pivot totals in the stored row and column order', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'saved-pivot.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersPivotArchive())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 2)).toHaveText('Q2');
  await expect(cell(1, 4)).toHaveText('Grand Total');
  await expect(cell(2, 1)).toHaveText('South');
  await expect(grid.locator('tr[aria-rowindex="3"]')).toHaveCSS('height', '34.5px');
  await expect(cell(2, 3)).toHaveText('30');
  await expect(cell(2, 4)).toHaveText('70');
  await expect(cell(4, 1)).toHaveText('Grand Total');
  const total = cell(4, 4);
  await expect(total).toHaveText('-999.25');
  const bounds = (await total.boundingBox())!;
  expect([bounds.width, bounds.height]).toEqual([121, 37]);
});

test('renders a Numbers pivot aggregate span and grand-total styles', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'styled-pivot.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersPivotArchive({ aggregateHeader: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(2, 2)).toHaveText('Revenue (Sum)');
  await expect(cell(2, 2)).toHaveAttribute('colspan', '2');
  await expect(cell(2, 3)).toHaveCount(0);
  await expect(cell(2, 4)).toBeEmpty();
  await expect(cell(2, 4)).toHaveCSS('background-color', 'rgb(190, 192, 191)');
  await expect(cell(3, 4)).toHaveText('30');
  await expect(cell(3, 4)).toHaveCSS('background-color', 'rgb(220, 220, 220)');
  await expect(cell(4, 4)).toHaveCSS('background-color', 'rgb(245, 245, 245)');
  await expect(cell(3, 3)).toHaveCSS('background-color', 'rgb(255, 204, 102)');
});

test('renders saved Numbers highlighting on rich text and the final sparse cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'saved-highlighting.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createNumbersConditionalHighlightArchive())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const run = (row: number, column: number) => cell(row, column).locator('.pptxv-run');
  await expect(cell(1, 1)).toHaveText('Same text');
  await expect(run(1, 1)).toHaveCSS('font-weight', '700');
  await expect(run(1, 2)).toHaveCSS('font-weight', '400');
  await expect(cell(1, 3)).toHaveCSS('background-color', 'rgb(255, 199, 206)');
  await expect(run(1, 3).first()).toHaveCSS('font-style', 'italic');
  await expect(run(1, 3).last()).toHaveCSS('color', 'rgb(156, 0, 6)');
  await expect(cell(1, 4)).toHaveCSS('background-color', 'rgb(255, 199, 206)');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(4096, 128)).toHaveText('Legacy at the end');
  await expect(cell(4096, 128)).toHaveCSS('background-color', 'rgb(255, 199, 206)');
  await expect(run(4096, 128)).toHaveCSS('color', 'rgb(156, 0, 6)');
  await expect(cell(4096, 128)).toBeInViewport();
});

test('keeps saved Numbers header rows and columns visible through both scroll axes', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'frozen-headers.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createWideSparseNumbersArchive({ frozenHeaders: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(at(1, 1)).toHaveText('Row start');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(4096, 2048)).toHaveText('Legacy edge');
  await expect(at(4096, 2048)).toBeInViewport();
  await expect(at(1, 2048)).toHaveText('Modern edge');
  await expect(at(1, 2048)).toBeInViewport();
  await expect(at(4095, 1)).toHaveText('Row start');
  await expect(at(4095, 1)).toBeInViewport();
  await expect(at(1, 1)).toBeInViewport();
  await expect(grid.locator('.xlsxv-frozen-rows tr[aria-rowindex]')).toHaveCount(1);
  await expect(grid.locator('tbody:not(.xlsxv-frozen-rows) tr[aria-rowindex]')).toHaveCount(100);
});

test('retains the frozen Numbers merge when the scroll track is compressed', async ({ page }) => {
  const rowCount = 350_000, columnCount = 64;
  await page.goto('./?view=preview&lang=zh');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'frozen-merge.numbers', mimeType: 'application/vnd.apple.numbers',
    buffer: Buffer.from(await createLargeMergedNumbersArchive({ rowCount, columnCount, styledBlanks: true, frozenHeaders: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const anchor = grid.locator('.xlsxv-frozen-rows .xlsxv-frozen-column[data-merge-ref="1:1"]');
  await expect(anchor).toHaveText('Large merge origin');
  await expect.poll(() => grid.evaluate(element => element.scrollHeight)).toBeLessThan(8_001_000);
  await grid.evaluate(async element => {
    const table = element.querySelector('table')!;
    const viewportBottom = element.getBoundingClientRect().top + element.clientTop + element.clientHeight;
    element.scrollTop += table.getBoundingClientRect().bottom - viewportBottom;
    element.scrollLeft = element.scrollWidth;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  const last = grid.locator(`tr[aria-rowindex="${rowCount + 1}"] td[aria-colindex="${columnCount + 1}"]`);
  await expect(last).toHaveText('Last sparse cell');
  await expect(last).toBeInViewport({ ratio: 0.5 });
  await expect(anchor).toBeInViewport();
  await expect(anchor).toHaveCSS('background-color', 'rgb(153, 204, 255)');
});

for (const [emptyAnchor, hiddenTracks] of [[false, false], [true, false], [false, true]]) {
  test(`parses a huge merged Numbers archive in the worker (empty anchor: ${emptyAnchor}, hidden tracks: ${hiddenTracks})`, async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    const bytes = [...await createLargeMergedNumbersArchive({ emptyAnchor, hiddenTracks })];
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/iwork/src/index.ts')}`, page.url()).href;
    const parsed = await page.evaluate(async ({ moduleUrl, bytes }) => {
      const { createIworkViewer } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0'; document.body.replaceChildren(host);
      const viewer = createIworkViewer(host);
      await viewer.preview(new Uint8Array(bytes), { cache: false });
      (window as any).numbersArchive = { viewer, bytes };
      const doc = viewer.getState().document, table = doc.sheets[0].tables[0].item;
      return { kind: doc.kind, rows: table.rows.length, columns: table.columns.length, cells: table.cells.length,
        covered: table.cells.filter(cell => cell.isMergedContinuation).length, warnings: doc.warnings,
        hiddenRows: table.hiddenRows ?? [], hiddenColumns: table.hiddenColumns ?? [] };
    }, { moduleUrl, bytes });
    const hidden = hiddenTracks ? [0, 1] : [];
    expect(parsed).toEqual({ kind: 'numbers', rows: 100_000, columns: 1024, cells: 3, covered: 1, warnings: [],
      hiddenRows: hidden, hiddenColumns: hidden });
    const grid = page.locator('.xlsxv-grid'), table = grid.locator('table');
    const merge = table.locator('[data-merge-ref="1:1"]');
    await expect(merge).toHaveText(emptyAnchor ? '' : 'Large merge origin');
    await expect(merge).toHaveAttribute('rowspan', '100');
    if (hiddenTracks) {
      await expect(table.locator('.xlsxv-row-header').first()).toHaveText('3');
      await expect(table.locator('.xlsxv-col-header').first()).toHaveText('C');
    }
    expect(await table.getByText('Stored covered value', { exact: true }).count()).toBe(0);
    await grid.evaluate(grid => { grid.scrollTop = 26 * 50_000; grid.scrollLeft = 96 * 700; });
    await expect.poll(() => merge.evaluate(cell => Number(cell.parentElement!.getAttribute('aria-rowindex')))).toBeGreaterThan(49_000);
    await expect(merge).toBeInViewport();
    await expect(table.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
    expect(await table.locator('.xlsxv-cell').count()).toBeLessThanOrEqual(2400);
    await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
    const last = table.locator('tr[aria-rowindex="100001"] td[aria-colindex="1025"]');
    await expect(last).toHaveText('Last sparse cell'); await expect(last).toBeInViewport();
    const position = await grid.evaluate(grid => [grid.scrollTop, grid.scrollLeft]);
    await page.evaluate(() => (window as any).numbersArchive.viewer.refreshFonts());
    await expect(last).toBeInViewport();
    await expect.poll(() => grid.evaluate(grid => [grid.scrollTop, grid.scrollLeft])).toEqual(position);
    await page.evaluate(async () => {
      const { viewer, bytes } = (window as any).numbersArchive;
      await viewer.preview(new Uint8Array(bytes), { cache: false });
    });
    await expect.poll(() => grid.evaluate(grid => [grid.scrollTop, grid.scrollLeft])).toEqual([0, 0]);
    await expect(merge).toHaveText(emptyAnchor ? '' : 'Large merge origin');
    await page.evaluate(() => (window as any).numbersArchive.viewer.destroy());
    await expect(page.locator('.xlsxv-grid')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
