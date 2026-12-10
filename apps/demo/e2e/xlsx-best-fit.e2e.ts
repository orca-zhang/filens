import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { createBestFitWorkbook, createRichTextBestFitWorkbook, createTabularBestFitWorkbook, createWideColumnWorkbook, tabularDigitFont } from '../../../packages/xlsx/test/fixtures/best-fit-workbook.mjs';
import { createWideMergeWorkbook } from '../../../packages/xlsx/test/fixtures/wide-merge-workbook.mjs';
import { countNearbyPixels } from './screenshot-pixels';

test.use({ timezoneId: 'UTC' });

for (const rtl of [false, true]) test(`projects diagonals and data bars in full-width XLSX merges (RTL=${rtl})`, async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'wide-marks.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createWideMergeWorkbook(rtl, { marks: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const merge = (row: number) => grid.locator(`[data-merge-ref="A${row}"]`);
  await expect(merge(2).locator('.xlsxv-data-bar-hidden-value')).toHaveText('60');
  const scroll = (fraction: number) => grid.evaluate((el, { rtl, fraction }) => {
    el.scrollLeft = (rtl ? -1 : 1) * (el.scrollWidth - el.clientWidth) * fraction;
  }, { rtl, fraction });
  const sample = (row: number, fraction: number, color: [number, number, number], min = 12) =>
    expect.poll(async () => {
      const point = await grid.evaluate((el, { row, fraction, rtl }) => {
        const cell = el.querySelector(`[data-merge-ref="A${row}"]`)?.getBoundingClientRect();
        const bounds = el.getBoundingClientRect();
        return cell && { x: bounds.left + (bounds.width + (rtl ? -48 : 48)) / 2, y: cell.top + cell.height * fraction };
      }, { row, fraction, rtl });
      return point ? countNearbyPixels(page, point.x, point.y, color, 16, true) : 0;
    }).toBeGreaterThan(min);
  for (const fraction of [0.25, 0.75]) {
    await scroll(fraction);
    await sample(1, 0.25, [255, 0, 0]);
    await sample(1, 0.75, [255, 0, 0]);
    const [painted, blank] = fraction < 0.5 ? [3, 2] : [2, 3];
    // The sample is 25% of the track away from the axis in a 30%-wide bar.
    await sample(painted, 0.5, fraction < 0.5 ? [142, 234, 142] : [166, 166, 255], 60);
    await sample(blank, 0.5, [255, 255, 255], 60);
    await expect(merge(blank).locator('.xlsxv-data-bar-fill')).toHaveCount(0);
    await expect(merge(painted).locator('.xlsxv-data-bar-fill')).toHaveCSS('border-left-width', '0px');
    await expect(merge(painted).locator('.xlsxv-data-bar-fill')).toHaveCSS('border-right-width', '0px');
  }
  await scroll(0.5);
  await sample(1, 0.5, [255, 0, 0]);
  for (const row of [2, 3]) {
    const axis = merge(row).locator('.xlsxv-data-bar-axis');
    await expect.poll(async () => {
      const offset = await grid.evaluate((el, { row, rtl }) => {
        const axis = el.querySelector(`[data-merge-ref="A${row}"] .xlsxv-data-bar-axis`)?.getBoundingClientRect();
        const bounds = el.getBoundingClientRect();
        return axis ? axis.left - (bounds.left + (bounds.width + (rtl ? -48 : 48)) / 2) : Infinity;
      }, { row, rtl });
      return Math.abs(offset);
    }).toBeLessThan(32);
    await expect(axis).toHaveCSS('border-left-color', 'rgb(255, 0, 0)');
  }
});

for (const rtl of [false, true]) test(`aligns text and gradient stops in full-width XLSX merges (RTL=${rtl})`, async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'wide-merge.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createWideMergeWorkbook(rtl))
  });
  const grid = page.locator('.xlsxv-grid');
  const merge = (row: number) => grid.locator(`[data-merge-ref="A${row}"]`);
  await expect(merge(1)).toHaveText('Center label');
  const scroll = (fraction: number) => grid.evaluate((el, { rtl, fraction }) => {
    el.scrollLeft = (rtl ? -1 : 1) * (el.scrollWidth - el.clientWidth) * fraction;
  }, { rtl, fraction });
  const textFromViewportCenter = (row: number) => grid.evaluate((grid, { row, rtl }) => {
    const el = grid.querySelector(`[data-merge-ref="A${row}"] .xlsxv-merged-content`);
    if (!el) return Infinity;
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect(), bounds = grid.getBoundingClientRect();
    return (text.left + text.right - bounds.left - bounds.right) / 2 + (rtl ? 24 : -24);
  }, { row, rtl });
  await scroll(0.5);
  await expect.poll(async () => Math.abs(await textFromViewportCenter(1))).toBeLessThan(32);
  const sample = (row: number, color: [number, number, number]) => expect.poll(async () => {
    const point = await grid.evaluate((el, row) => {
      const cell = el.querySelector(`[data-merge-ref="A${row}"]`)?.getBoundingClientRect();
      const bounds = el.getBoundingClientRect();
      return cell && { x: bounds.left + bounds.width / 2, y: cell.top + cell.height / 2 };
    }, row);
    return point ? countNearbyPixels(page, point.x, point.y, color, 12, true) : 0;
  }).toBeGreaterThan(30);
  for (const [physical, first, second] of [
    [0.25, [128, 128, 0], [0, 128, 128]], [0.75, [0, 128, 128], [128, 128, 0]]
  ] as const) {
    await scroll(rtl ? 1 - physical : physical);
    await sample(1, [...first]);
    await sample(2, [...second]);
  }
  await scroll(rtl ? 1 : 0);
  await expect.poll(() => textFromViewportCenter(2)).toBeLessThan(-250);
  await expect.poll(() => textFromViewportCenter(2)).toBeGreaterThan(-560);
  await scroll(rtl ? 0 : 1);
  await expect.poll(() => textFromViewportCenter(3)).toBeGreaterThan(250);
  await expect.poll(() => textFromViewportCenter(3)).toBeLessThan(560);
});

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

test('fits rich-text runs using their authored font metrics in a best-fit column', async ({ page }) => {
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'rich-best-fit.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRichTextBestFitWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = grid.locator('tr[aria-rowindex="2"] td[aria-colindex="2"]');
  const header = grid.locator('.xlsxv-col-header[aria-colindex="2"]');
  await expect(cell).toContainText('Normal label large rich text');
  await expect(cell.locator('.xlsxv-phonetic')).toHaveCount(1);
  await expect.poll(async () => Number.parseFloat(await cell.getByText('large rich text', { exact: true }).evaluate(element => getComputedStyle(element).fontSize))).toBeGreaterThan(50);
  const fits = await cell.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const style = getComputedStyle(element);
    const text = range.getBoundingClientRect().width;
    const available = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return { text, available };
  });
  expect(fits.text).toBeGreaterThan(180);
  expect(fits.text).toBeLessThanOrEqual(fits.available + 1);
  expect(await header.evaluate(element => parseFloat(element.style.width))).toBeGreaterThan(600);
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
    Object.assign(window, { generalWidthMeasurements: () => measurements, loadBestFitFont: async () => {
      const bytes = Uint8Array.from(atob(faceBytes), character => character.charCodeAt(0));
      const face = await new FontFace('Best Fit Digits', bytes.buffer).load();
      document.fonts.add(face);
      session.refreshFontLayout();
    } });
  }, { moduleUrl, bytes: [...await createTabularBestFitWorkbook({ unformatted: true })], faceBytes: tabularDigitFont });
  const grid = page.locator('.xlsxv-grid');
  const header = grid.locator('.xlsxv-col-header[aria-colindex="2"]');
  const last = grid.locator('tr[aria-rowindex="351"] td[aria-colindex="2"]');
  const measurements = () => page.evaluate(() => (window as unknown as { generalWidthMeasurements: () => number }).generalWidthMeasurements());
  const width = () => header.evaluate(element => parseFloat(element.style.width));
  const textWidth = () => last.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect().width;
  });
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(last).toBeInViewport();
  expect(await measurements()).toBe(1);
  const fallbackWidth = await width(), fallbackText = await textWidth();
  await page.evaluate(() => (window as unknown as { loadBestFitFont: () => Promise<void> }).loadBestFitFont());
  await expect.poll(textWidth).toBeLessThan(fallbackText * .7);
  await expect.poll(width).toBeLessThan(fallbackWidth * .8);
  expect(await measurements()).toBe(2);
  await expect(last).toBeInViewport();
  expect(await last.textContent()).toBe('1111111111.11');
  expect(await width() - await textWidth()).toBeGreaterThan(15);
});

for (const rtl of [false, true]) test(`grows XLSX best-fit columns on demand (RTL=${rtl})`, async ({ page }) => {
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
  expect(await width(5)).toBe(42);
  await expect(cell(1, 4)).toHaveText('98765432101234567890123');
  expect(await width(4)).toBeGreaterThan(130);
  await expect(cell(2, 7)).toHaveAttribute('colspan', '1');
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

  const offsets = await grid.locator('.xlsxv-col-header').evaluateAll(headings => headings
    .filter(heading => Number(heading.getAttribute('aria-colindex')) <= 11)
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
  const merged = grid.locator('[data-merge-ref="XFC1048200"]');
  await expect(cell(1048200, 16383)).toHaveCount(0);
  await expect(merged).toHaveText('€9,876,543,210,123.50 ');
  await expect(merged).toHaveCSS('color', 'rgb(0, 0, 255)');
  await expect.poll(() => width(16383)).toBeGreaterThan(165);
  expect(await merged.locator('.xlsxv-merged-content').evaluate(content => {
    const range = document.createRange();
    range.selectNodeContents(content);
    return range.getBoundingClientRect().width <= content.clientWidth + 1;
  })).toBe(true);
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
for (const rtl of [false, true]) test(`reaches the final cell of a wide XLSX scroll track (RTL=${rtl})`, async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'wide-columns.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createWideColumnWorkbook(rtl))
  });
  const grid = page.locator('.xlsxv-grid');
  const header = (column: number) => grid.locator(`.xlsxv-col-header[aria-colindex="${column + 1}"]`);
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 2)).toHaveText('First wide cell');
  const naturalWidth = await header(2).evaluate(el => Number.parseFloat(el.style.width));
  expect(naturalWidth).toBeGreaterThan(2_100);
  await expect(header(1)).toHaveClass(/xlsxv-frozen-column/);
  const scroll = (fraction: number, bottom = false) => grid.evaluate((el, { rtl, fraction, bottom }) => {
    el.scrollLeft = (rtl ? -1 : 1) * (el.scrollWidth - el.clientWidth) * fraction;
    if (bottom) el.scrollTop = el.scrollHeight;
  }, { rtl, fraction, bottom });
  await scroll(0.5);
  const reading = () => grid.evaluate((el, rtl) => {
    const bounds = el.getBoundingClientRect();
    const pinned = el.querySelector('.xlsxv-col-header.xlsxv-frozen-column')!.getBoundingClientRect().width;
    const x = rtl ? bounds.right - 48 - pinned - 3 : bounds.left + 48 + pinned + 3;
    const header = document.elementFromPoint(x, bounds.top + 10)?.closest('.xlsxv-col-header');
    const box = header?.getBoundingClientRect();
    return { column: Number(header?.getAttribute('aria-colindex')) - 1, inset: box ? rtl ? box.right - x : x - box.left : -1 };
  }, rtl);
  await expect.poll(async () => (await reading()).column).toBeGreaterThan(8_000);
  const middle = await reading();
  expect(middle.column).toBeLessThan(8_400);
  const alignment = await grid.evaluate((el, rtl) => {
    const header = el.querySelector('.xlsxv-col-header:not(.xlsxv-frozen-column)')!.getBoundingClientRect();
    return Array.from(el.querySelectorAll('.xlsxv-center-across'), clip => {
      const box = clip.getBoundingClientRect();
      return rtl ? box.right - header.right : box.left - header.left;
    });
  }, rtl);
  expect(alignment).toHaveLength(2);
  for (const difference of alignment) expect(Math.abs(difference)).toBeLessThan(3);
  await page.getByRole('button', { name: 'Other', exact: true }).click();
  await page.getByRole('button', { name: 'Wide', exact: true }).click();
  await expect.poll(async () => (await reading()).column).toBe(middle.column);
  expect(Math.abs((await reading()).inset - middle.inset)).toBeLessThan(20);
  await scroll(1, true);
  const final = cell(1048576, 16384);
  await expect(final).toHaveText('Last cell');
  await expect(final).toBeInViewport();
  await expect(cell(1048576, 1)).toBeInViewport();
  await expect(cell(1048575, 16383)).toHaveText('Merged at the end');
  await expect(cell(1048575, 16383)).toBeInViewport();
  expect(await header(16384).evaluate(el => Number.parseFloat(el.style.width))).toBe(naturalWidth);
  expect(await grid.locator('.xlsxv-col-header').count()).toBeLessThanOrEqual(22);
  expect(await grid.evaluate(el => el.scrollWidth)).toBeLessThan(8_100_000);
});
