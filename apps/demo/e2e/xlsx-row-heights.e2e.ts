import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createFontRefreshRowHeightWorkbook, createLinkedRowHeightWorkbook, createOverlappingRowHeightWorkbook, createRichRowHeightWorkbook, createRotatedOverflowRowHeightWorkbook, createRowHeightWorkbook, createTallMergeWorkbook } from '../../../packages/xlsx/test/fixtures/row-height-workbook.mjs';
import { countNearbyPixels } from './screenshot-pixels';

test.use({ timezoneId: 'UTC' });

for (const rowHeight of [75, null]) test(`aligns labels and the linear gradient in full-height XLSX merges (height=${rowHeight ?? 'default'})`, async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'tall-merges.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createTallMergeWorkbook(rowHeight)) });
  const grid = page.locator('.xlsxv-grid');
  const merge = (column: string) => grid.locator(`[data-merge-ref="${column}1"]`);
  await expect(merge('B')).toHaveText('Center label');
  const scroll = (fraction: number) => grid.evaluate((el, fraction) => {
    el.scrollTop = (el.scrollHeight - el.clientHeight) * fraction;
  }, fraction);
  const textOffset = (column: string) => grid.evaluate((el, column) => {
    const content = el.querySelector(`[data-merge-ref="${column}1"] .xlsxv-merged-content`);
    if (!content) return Infinity;
    const range = document.createRange();
    range.selectNodeContents(content);
    const text = range.getBoundingClientRect(), viewport = el.getBoundingClientRect();
    const header = el.querySelector('.xlsxv-col-header')!.getBoundingClientRect();
    if (column === 'A') return text.top - header.bottom;
    if (column === 'C') {
      return text.bottom <= viewport.bottom && text.top >= header.bottom
        ? content.closest('td')!.getBoundingClientRect().bottom - text.bottom : Infinity;
    }
    return (text.top + text.bottom - header.bottom - viewport.bottom) / 2;
  }, column);
  await expect.poll(() => textOffset('A')).toBeGreaterThanOrEqual(0);
  await expect.poll(() => textOffset('A')).toBeLessThan(20);
  await scroll(.5);
  await expect.poll(async () => Math.abs(await textOffset('B'))).toBeLessThan(32);
  for (const [fraction, color] of [[.25, [128, 128, 0]], [.75, [0, 128, 128]]] as const) {
    await scroll(fraction);
    await expect.poll(async () => {
      const bounds = await grid.boundingBox(), cell = await merge('A').boundingBox();
      return bounds && cell
        ? countNearbyPixels(page, cell.x + cell.width / 2, bounds.y + bounds.height / 2, [...color], 16, true) : 0;
    }).toBeGreaterThan(60);
  }
  await scroll(1);
  await expect.poll(() => textOffset('C')).toBeGreaterThanOrEqual(0);
  await expect.poll(() => textOffset('C')).toBeLessThan(20);
  await expect(merge('C')).toContainText('Second line');
  await expect.poll(() => merge('C').locator('.xlsxv-merged-content').evaluate(content => {
    const range = document.createRange();
    range.selectNodeContents(content);
    return new Set(Array.from(range.getClientRects(), rect => rect.top)).size;
  })).toBe(2);
});

test('retains fractional row minima and measured wrapping across horizontal scroll and clock refresh', async ({ page }) => {
  const firstDay = new Date('2024-01-01T12:00:00Z'), secondDay = new Date('2024-01-02T12:00:00Z');
  await page.clock.setFixedTime(firstDay);
  await page.setViewportSize({ width: 1040, height: 830 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'fractional-row-heights.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRowHeightWorkbook({ fractional: true })) });
  const grid = page.locator('.xlsxv-grid');
  const row = (index: number) => grid.locator(`tbody tr[aria-rowindex="${index + 1}"]`);
  const height = (index: number) => row(index).evaluate(row => parseFloat(row.style.height));
  await expect.poll(() => height(3)).toBeGreaterThan(60);
  const wrapped = await height(3);
  await expect.poll(() => height(8)).toBeCloseTo(wrapped, 2);
  await expect.poll(() => height(1)).toBeCloseTo(15.5 * 4 / 3, 3);
  await expect.poll(() => height(10)).toBeCloseTo(15.5 * 4 / 3, 3);

  await page.setViewportSize({ width: 3000, height: 830 });
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  const clock = row(7).locator('td[aria-colindex="16385"]');
  await expect.poll(() => grid.locator('.xlsxv-col-header').count()).toBeGreaterThan(20);
  await expect(clock).toHaveText('1');
  await expect(row(9).getByText('short', { exact: true })).toBeVisible();
  await expect(row(3).getByText('Sixth line', { exact: false })).toHaveCount(0);
  await expect.poll(() => height(3)).toBeCloseTo(wrapped, 3);
  await page.clock.setFixedTime(secondDay);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(clock).toHaveText('2');
  await expect.poll(() => height(3)).toBeCloseTo(wrapped, 3);
  await expect(row(9).getByText('Sixth line', { exact: false })).toBeVisible();
  await expect.poll(() => height(9)).toBeGreaterThan(60);
  await expect.poll(() => height(8)).toBeGreaterThan(wrapped + 40);

  await page.setViewportSize({ width: 1040, height: 830 });
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await expect(grid.locator('.xlsxv-col-header')).toHaveCount(20);
  await page.clock.setFixedTime(firstDay);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(clock).toHaveText('1');
  await expect(row(8).getByText('short', { exact: true })).toBeVisible();
  await expect(row(9).getByText('short', { exact: true })).toBeVisible();
  await expect.poll(() => height(8)).toBeCloseTo(wrapped, 2);
  await expect.poll(() => height(9)).toBeLessThan(30);
  await expect.poll(() => height(3)).toBeCloseTo(wrapped, 3);

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const last = row(1048576).locator('td[aria-colindex="16385"]');
  await expect(last).toHaveText('71');
  await expect(last).toBeInViewport();
  await expect.poll(() => height(1048575)).toBeCloseTo(15.5 * 4 / 3, 3);
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);

  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await page.clock.setFixedTime(firstDay);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(row(2).getByText('Sixth line', { exact: false })).toBeVisible();
  await expect.poll(() => height(2)).toBeGreaterThan(60);
  await page.clock.setFixedTime(secondDay);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(row(2).getByText('short', { exact: true })).toBeVisible();
  await expect.poll(() => height(2)).toBeLessThan(30);
});

const overlappingRows = [['none', false], ['vertical', false], ['horizontal', false], ['none', true], ['horizontal', true],
  ['none', false, 'diagonal'], ['horizontal', false, 'diagonal'], ['none', false, 'data-bar'], ['none', false, 'filter'],
  ['none', false, 'plain-overflow'], ['none', true, 'plain-overflow'],
  ['center-across', false], ['center-across', true], ['center-across', false, undefined, false]] as const;
for (const [merge, borders, overlay, headings = true] of overlappingRows) test(`shrinks a row when a tall formula returns in an overlapping column window (merge: ${merge}, borders: ${borders}, overlay: ${overlay ?? 'none'}${headings ? '' : ', headings hidden'})`, async ({ page }) => {
  await page.clock.setFixedTime(new Date('2024-01-01T12:00:00Z'));
  await page.setViewportSize({ width: 1040, height: 830 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'overlapping-row-heights.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createOverlappingRowHeightWorkbook(merge, { borders, overlay, headings }))
  });
  const grid = page.locator('.xlsxv-grid');
  const row = (index: number) => grid.locator(`tbody tr[aria-rowindex="${index + Number(headings)}"]`);
  const cell = (index: number, column: number) => row(index).locator(`td[aria-colindex="${column + Number(headings)}"]`);
  const height = (index: number) => row(index).evaluate(element => parseFloat(element.style.height));
  await expect(cell(2, 16)).toContainText('Line 12');
  if (borders) await expect(cell(2, 16)).toHaveCSS('border-bottom-style', 'solid');
  await expect.poll(() => height(2)).toBeGreaterThan(180);
  await expect.poll(() => height(3)).toBeGreaterThan(180);
  if (merge === 'vertical') await expect(grid.locator('[data-merge-ref="P5"]')).toHaveAttribute('rowspan', '2');
  const wideRange = merge === 'horizontal' || merge === 'center-across';
  const formula = (index: number) => merge === 'horizontal' ? row(index).locator(`[data-merge-ref="P${index}"]`)
    : merge === 'center-across' ? row(index).locator('.xlsxv-center-across-content') : cell(index, 16);
  const left = (left: number) => grid.evaluate((element, left) => { element.scrollLeft = left; }, left);
  if (borders && merge === 'horizontal') await expect(formula(2).locator('.xlsxv-merge-border-segment').first()).toBeVisible();
  const overlayNode = overlay === 'diagonal' ? formula(2).locator('.xlsxv-diagonal-clip')
    : overlay === 'data-bar' ? cell(2, 17).locator('.xlsxv-data-bar-fill')
    : overlay === 'filter' ? formula(2).locator('.xlsxv-filter-indicator')
    : overlay === 'plain-overflow' ? row(2).locator('.xlsxv-text-overflow') : undefined;
  if (overlayNode) await expect(overlayNode).toBeVisible();

  await left(wideRange ? 5500 : 1200);
  await expect(cell(2, headings ? 5 : 1)).toHaveCount(0);
  if (wideRange) {
    await expect(formula(2)).toHaveCount(0);
    await expect.poll(() => height(2)).toBeGreaterThan(180);
  } else await expect(formula(2)).toBeInViewport();
  await page.clock.setFixedTime(new Date('2024-01-02T12:00:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  if (wideRange) {
    await left(2700);
    await expect(cell(2, 16)).toHaveCount(0);
    await expect(formula(2)).toBeInViewport();
  }
  await expect(formula(2)).toHaveText('short');
  if (headings) await expect(formula(3)).toHaveText('short');
  else await expect(formula(3)).toHaveCount(0);
  await expect.poll(() => height(2)).toBeLessThan(130);
  await expect.poll(() => height(2)).toBeGreaterThan(80);
  await expect.poll(() => height(3)).toBeLessThan(30);
  if (overlayNode) await expect(overlayNode).toBeVisible();
  if (borders) {
    if (merge === 'horizontal') await expect(formula(2).locator('.xlsxv-merge-border-segment').first()).toBeVisible();
    const retained = await height(2);
    await left(0);
    await expect(cell(2, 5)).toBeInViewport();
    await expect.poll(() => height(2)).toBeCloseTo(retained, 1);
  }

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1048576, 16384)).toHaveText('71');
  await expect(cell(1048576, 16384)).toBeInViewport();
});

test('remeasures rotated XLSX overflow by its source column when the anchor is outside the mounted window', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2024-01-01T12:00:00Z'));
  await page.setViewportSize({ width: 1040, height: 830 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'rotated-overflow-row-height.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRotatedOverflowRowHeightWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const row = (index: number) => grid.locator(`tbody tr[aria-rowindex="${index + 1}"]`);
  const height = (index: number) => row(index).evaluate(element => parseFloat(element.style.height));
  const left = (left: number) => grid.evaluate((element, left) => { element.scrollLeft = left; }, left);
  const tick = async (day: number) => {
    await page.clock.setFixedTime(new Date(`2024-01-0${day}T12:00:00Z`));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  };
  await expect(row(2).locator('td[aria-colindex="17"] .xlsxv-rotated-overflow')).toHaveText('W'.repeat(160));
  await expect.poll(() => height(2)).toBeGreaterThan(520);
  await left(5900);
  await expect(row(2).locator('.xlsxv-rotated-overflow')).toHaveCount(0);
  await expect.poll(() => height(2)).toBeGreaterThan(520);

  await tick(2);
  await left(2200);
  const carried = (index: number) => row(index).locator('.xlsxv-column-spacer .xlsxv-rotated-overflow');
  await expect(row(2).locator('td[aria-colindex="17"]')).toHaveCount(0);
  await expect(carried(2)).toHaveText('W'.repeat(60));
  await expect.poll(() => height(2)).toBeLessThan(510);
  await expect.poll(() => height(2)).toBeGreaterThan(360);

  await tick(3);
  await expect(carried(2)).toHaveCount(0);
  await expect(carried(3)).toHaveCount(0);
  await expect.poll(() => height(2)).toBeLessThan(130);
  await expect.poll(() => height(2)).toBeGreaterThan(80);
  await expect.poll(() => height(3)).toBeLessThan(30);
});

test('retains measured row heights from offscreen columns after switching sheets', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2024-01-02T12:00:00Z'));
  await page.setViewportSize({ width: 1040, height: 830 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'wrapped-rows.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRowHeightWorkbook({ fractional: true })) });
  const grid = page.locator('.xlsxv-grid');
  const row = (index: number) => grid.locator(`tbody tr[aria-rowindex="${index + 1}"]`);
  const cell = (index: number, column: number) => row(index).locator(`td[aria-colindex="${column + 1}"]`);
  const height = (index: number) => row(index).evaluate(element => parseFloat(element.style.height));
  await expect(cell(8, 1)).toContainText('Sixth line');
  await expect.poll(() => height(8)).toBeGreaterThan(60);
  const leftHeight = await height(8);
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await expect(cell(8, 16384)).toContainText('Sixth line');
  await expect.poll(() => height(8)).toBeGreaterThan(leftHeight + 40);
  await expect.poll(() => height(9)).toBeGreaterThan(60);
  const rightHeight = await height(8), rightOnlyHeight = await height(9);

  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await expect(cell(1, 1)).toHaveText('1');
  await page.getByRole('button', { name: 'Row heights', exact: true }).click();
  await expect(cell(8, 16384)).toBeInViewport();
  await grid.evaluate(element => { element.scrollLeft = 0; });
  await expect(cell(8, 1)).toContainText('Sixth line');
  await expect(cell(9, 16384)).toHaveCount(0);
  await expect.poll(() => height(8)).toBeCloseTo(rightHeight, 3);
  await expect.poll(() => height(9)).toBeCloseTo(rightOnlyHeight, 3);

  await page.clock.setFixedTime(new Date('2024-01-01T12:00:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await expect(cell(8, 16384)).toHaveText('short');
  await expect(cell(9, 16384)).toHaveText('short');
  await expect.poll(() => height(8)).toBeCloseTo(leftHeight, 3);
  await expect.poll(() => height(9)).toBeLessThan(30);
});

test('measures wrapped automatic rows after hyperlink anchors are mounted', async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 830 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'linked-row-heights.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createLinkedRowHeightWorkbook()) });
  const row = page.locator('.xlsxv-grid tbody tr[aria-rowindex="13"]');
  await expect(row.locator('a.xlsxv-worksheet-link')).toHaveAttribute('href', 'https://example.invalid/wrapped');
  await expect.poll(() => row.evaluate(element => parseFloat(element.style.height))).toBeGreaterThan(60);
  await expect(row).toContainText('Sixth line');
});

test('retains offscreen wrapped row heights through XLSX font refresh', async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 830 });
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/xlsx/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    const metrics = { digitWidth: 7 };
    const measureText = CanvasRenderingContext2D.prototype.measureText;
    CanvasRenderingContext2D.prototype.measureText = function (text: string) {
      return /^\d$/.test(text) && this.font.includes('Arial')
        ? { width: metrics.digitWidth } as TextMetrics : measureText.call(this, text);
    };
    const { createXlsxPreviewDriver } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0';
    document.body.replaceChildren(host);
    const session = createXlsxPreviewDriver().createSession(host), source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, extension: 'xlsx', name: 'font-refresh.xlsx' } });
    Object.assign(window, { refreshRowFont: (digitWidth: number) => {
      metrics.digitWidth = digitWidth;
      session.refreshFonts({ references: [...session.getFontReferences()], loaded: [], warnings: [], relayout: true });
    } });
  }, { moduleUrl, bytes: [...await createFontRefreshRowHeightWorkbook()] });
  const grid = page.locator('.xlsxv-grid');
  const row = (index: number) => grid.locator(`tbody tr[aria-rowindex="${index + 1}"]`);
  const cell = (index: number, column: number) => row(index).locator(`td[aria-colindex="${column + 1}"]`);
  const height = (index: number) => row(index).evaluate(element => parseFloat(element.style.height));
  const refresh = (width: number) => page.evaluate(width => (window as any).refreshRowFont(width), width);
  await expect(cell(2, 1)).toContainText('keep all text visible');
  await expect.poll(() => height(2)).toBeGreaterThan(100);
  const leftHeight = await height(2);
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await expect(cell(3, 16384)).toContainText('keep all text visible');
  await expect.poll(() => height(3)).toBeGreaterThan(100);
  const rightHeight = await height(3);
  await refresh(14);
  await expect.poll(() => height(2)).toBeCloseTo(leftHeight, 2);
  await expect.poll(() => height(3)).toBeLessThan(rightHeight - 35);
  await expect.poll(() => height(4)).toBeCloseTo(40, 0);
  const widerRight = await height(3);
  await grid.evaluate(element => { element.scrollLeft = 0; });
  await expect(cell(2, 1)).toContainText('Wrapped heading');
  await expect.poll(() => height(2)).toBeLessThan(leftHeight - 35);
  await expect.poll(() => height(3)).toBeCloseTo(widerRight, 2);

  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await refresh(7);
  await page.getByRole('button', { name: 'Row heights', exact: true }).click();
  await expect.poll(() => height(2)).toBeCloseTo(leftHeight, 2);
  await expect.poll(() => height(3)).toBeCloseTo(widerRight, 2);
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await expect.poll(() => height(3)).toBeCloseTo(rightHeight, 2);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(cell(1048576, 16384)).toHaveText('5');
  await expect(cell(1048576, 16384)).toBeInViewport();
});

test('preserves XLSX row heights, fixed cell clipping and sparse navigation', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1040, height: 1100 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'row-heights.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRowHeightWorkbook({ formula: true })) });
  const grid = page.locator('.xlsxv-grid');
  const row = (index: number) => grid.locator(`tr[aria-rowindex="${index + 1}"]`);
  const height = (index: number) => row(index).evaluate(row => row.getBoundingClientRect().height);
  const matchHeight = (index: number, expected: number) => expect.poll(async () => Math.abs(await height(index) - expected)).toBeLessThan(1);
  await expect(row(1).getByText('Default')).toBeVisible();
  await matchHeight(1, 20);
  await matchHeight(2, 8);
  await expect(row(2).locator('.xlsxv-fixed-clip')).toContainText('Sixth line');
  await expect.poll(() => height(3)).toBeGreaterThan(60);
  await matchHeight(4, 40);
  await expect(row(4).locator('.xlsxv-merged-clip')).toContainText('Sixth line');
  await matchHeight(5, 35);
  await expect(row(6)).toHaveCount(0);
  await matchHeight(7, 20);

  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const last = row(1048576).locator('td[aria-colindex="16385"]');
  await expect(last).toHaveText('71');
  await expect(last).toBeInViewport();
  await matchHeight(1048576, 44.33);
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);

  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await matchHeight(1, 4);
  await expect.poll(() => height(2)).toBeGreaterThan(60);
  await expect.poll(() => grid.locator('tbody tr[aria-rowindex]').count()).toBeGreaterThan(100);
  await expect(row(110)).toBeInViewport();
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; });
  await expect(row(2000).locator('td')).toHaveText('2');
  await expect(row(2000)).toBeInViewport();
  await matchHeight(2000, 4);

  await page.getByRole('button', { name: 'Expressions', exact: true }).click();
  await expect(grid.locator('.xlsxv-col-header[aria-colindex="2"]')).toHaveAttribute('style', /width: 196px/);
  await expect(grid.locator('.xlsxv-col-header[aria-colindex="3"]')).toHaveAttribute('style', /width: 224px/);
  const cell = (index: number, column: number) => row(index).locator(`td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('7');
  await expect(cell(1, 2)).toHaveText('=A1*2');
  await expect(cell(1, 2).locator('.xlsxv-data-bar-hidden-value')).toHaveCount(0);
  await expect(cell(1, 3)).toHaveText('=A1*3');
  await expect(cell(2, 3)).toHaveText('=A2*3');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(1048576, 16384)).toHaveText('=IF(A1,A1+1,0)');
  await expect(cell(1048576, 16384)).toBeInViewport();
  expect(errors).toEqual([]);
});

test('bounds automatic XLSX rows with multiline rich text and no wrap setting', async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 940 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'multiline-rich-text.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRichRowHeightWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const row = (index: number) => grid.locator(`tbody tr[aria-rowindex="${index + 1}"]`);
  const height = (index: number) => row(index).evaluate(element => element.getBoundingClientRect().height);
  const cell = (index: number, column = 1) => row(index).locator(`td[aria-colindex="${column + 1}"]`);
  const fullText = ['Heading', ...Array.from({ length: 200 }, (_, i) => `Line ${i + 1}`)].join('\n');
  const checkTallRow = async (index: number, column = 1) => {
    await expect.poll(() => cell(index, column).textContent()).toBe(fullText);
    await expect.poll(() => height(index)).toBeGreaterThan(540);
    await expect.poll(() => height(index)).toBeLessThan(547);
    const clip = cell(index, column).locator('.xlsxv-auto-row-clip');
    expect(await clip.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    await expect(clip.locator('span span').first()).toHaveCSS('font-weight', '700');
    await expect(clip.locator('span span').last()).toHaveCSS('color', 'rgb(156, 0, 6)');
  };
  await checkTallRow(1);
  await checkTallRow(2);
  await expect(cell(3)).toContainText('Heading text');
  await expect.poll(() => height(3)).toBeCloseTo(20, 0);
  await expect(row(3).locator('.xlsxv-auto-row-clip')).toHaveCount(0);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await checkTallRow(1048575, 16384);
  const final = cell(1048576, 16384);
  await expect(final).toHaveText('71');
  await expect(final).toBeInViewport();
});

for (const savedOrigin of [false, true]) test(`bounds long wrapped XLSX rows and keeps the final row reachable (saved origin=${savedOrigin})`, async ({ page }) => {
  await page.clock.setFixedTime(new Date('2024-01-01T12:00:00Z'));
  await page.setViewportSize({ width: 1040, height: 940 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'long-wrap.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRowHeightWorkbook({ tall: true, fractional: true, savedOrigin })) });
  const grid = page.locator('.xlsxv-grid');
  const row = (index: number) => grid.locator(`tbody tr[aria-rowindex="${index + 1}"]`);
  const cell = (index: number, column: number) => row(index).locator(`td[aria-colindex="${column + 1}"]`);
  const height = (index: number) => row(index).evaluate(row => parseFloat(getComputedStyle(row).height));
  await expect(cell(3, 1)).toContainText('Line 200');
  await expect.poll(() => height(2)).toBeCloseTo(8, 0);
  for (const index of [3, 10, 11]) {
    await expect.poll(() => height(index)).toBeGreaterThan(540);
    await expect.poll(() => height(index)).toBeLessThan(547);
  }
  await expect(cell(10, 1).locator('.xlsxv-merged-content')).toContainText('Line 200');
  await expect(cell(11, 1).locator('.xlsxv-center-across-content')).toContainText('Line 200');
  const clipped = await cell(3, 1).locator('.xlsxv-auto-row-clip').evaluate(element => ({
    height: element.clientHeight, content: element.scrollHeight, overflow: getComputedStyle(element).overflowY
  }));
  expect(clipped.overflow).toBe('hidden');
  expect(clipped.content).toBeGreaterThan(clipped.height);

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1048575, 16384)).toContainText('Line 200');
  await expect.poll(() => height(1048575)).toBeGreaterThan(540);
  await expect.poll(() => height(1048575)).toBeLessThan(547);
  await expect(cell(1048576, 16384)).toHaveText('71');
  await expect(cell(1048576, 16384)).toBeInViewport();
  await page.clock.setFixedTime(new Date('2024-01-02T12:00:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(cell(1048575, 16384)).toHaveText('short');
  await expect.poll(() => height(1048575)).toBeLessThan(30);
  await expect(cell(1048576, 16384)).toBeInViewport();

  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await page.clock.setFixedTime(new Date('2024-01-01T12:00:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(cell(2, 1)).toContainText('Line 200');
  await expect.poll(() => height(2)).toBeLessThan(547);
  await page.clock.setFixedTime(new Date('2024-01-02T12:00:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(cell(2, 1)).toHaveText('short');
  await expect.poll(() => height(2)).toBeLessThan(30);
});
