import { expect, test } from '@playwright/test';
import { createBlankOriginWorkbook, createFrozenPanesWorkbook, createFrozenRowHeightWorkbook } from '../../../packages/xlsx/test/fixtures/frozen-panes-workbook.mjs';
import { countNearbyPixels } from './screenshot-pixels';

test.use({ timezoneId: 'UTC' });

test('pins saved XLSX rows and columns with bounded windows in LTR and RTL sheets', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'frozen-panes.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createFrozenPanesWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const header = grid.locator('.xlsxv-col-header');
  const row = (r: number) => grid.locator(`tr[aria-rowindex="${r + 1}"]`);
  const cell = (r: number, c: number) => row(r).locator(`td[aria-colindex="${c + 1}"]`);
  const geometry = (r: number, c: number) => cell(r, c).evaluate(el => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return { left, right, top, bottom, hit: Boolean(hit && el.contains(hit)) };
  });
  const scroll = (end: boolean, rtl: boolean) => grid.evaluate((el, { end, rtl }) => {
    el.scrollTop = end ? el.scrollHeight : 0;
    el.scrollLeft = end ? el.scrollWidth * (rtl ? -1 : 1) : 0;
  }, { end, rtl });

  for (const direction of ['LTR', 'RTL'] as const) {
    await page.getByRole('button', { name: direction, exact: true }).click();
    await expect(cell(1, 1)).toHaveText(`${direction} summary`);
    await expect(cell(1, 30)).toHaveText('Top AD');
    await expect(cell(65, 1)).toHaveText('Side 65');
    await expect(cell(65, 30)).toHaveText('Saved origin');
    await expect(header.nth(1)).toHaveText('C');
    await expect(row(2)).toHaveCount(0);
    await expect.poll(async () => {
      const origin = await geometry(65, 30), pinned = await geometry(3, 3);
      return Math.max(Math.abs(origin.top - pinned.bottom), Math.abs(direction === 'RTL' ? origin.right - pinned.left : origin.left - pinned.right));
    }).toBeLessThan(4);
    const initial = await geometry(1, 1);
    expect(initial.hit).toBe(true);

    await scroll(false, direction === 'RTL');
    const fragments = grid.locator('[data-merge-ref="C3"]');
    await expect(fragments).toHaveCount(4);
    const link = grid.getByRole('link', { name: 'Across panes', exact: true });
    await expect(link).toHaveAttribute('href', '#xlsx-A4');
    expect(await link.evaluate(el => (el as HTMLAnchorElement).tabIndex)).toBe(0);
    await expect(grid.locator('[data-merge-ref="C3"][aria-hidden="true"] a[tabindex="-1"]')).toHaveCount(3);
    for (const merge of await fragments.all()) await expect(merge).toHaveCSS('background-color', 'rgb(220, 252, 231)');
    const fill = await geometry(3, 3), plain = await geometry(1, 1);
    const gridline = (x: number, y: number) => countNearbyPixels(page, x, y, [216, 222, 232], 4, true);
    expect(await gridline((plain.left + plain.right) / 2, plain.bottom)).toBeGreaterThan(5);
    expect(await gridline((fill.left + fill.right) / 2, fill.top)).toBe(0);
    expect(await gridline(direction === 'RTL' ? fill.right : fill.left, (fill.top + fill.bottom) / 2)).toBe(0);
    await expect(cell(4, 1)).toHaveText('After split');
    await expect(row(6).locator('.xlsxv-column-spacer .xlsxv-center-across-content')).toHaveText('Spans both panes');

    await scroll(true, direction === 'RTL');
    await expect(cell(1048576, 16384)).toHaveText('Final cell');
    await expect(cell(1048576, 1)).toHaveText('Final side');
    await expect.poll(async () => (await geometry(1048576, 16384)).hit).toBe(true);
    await expect.poll(async () => (await geometry(1048576, 1)).hit).toBe(true);
    const final = await geometry(1, 1);
    expect(final.hit).toBe(true);
    expect(Math.abs(final.left - initial.left)).toBeLessThan(2);
    expect(Math.abs(final.top - initial.top)).toBeLessThan(2);
    expect(await grid.locator('tbody tr[aria-rowindex]').count()).toBeLessThan(130);
    expect(await row(1048576).locator('.xlsxv-cell').count()).toBeLessThan(40);
  }

  await grid.evaluate(el => { el.style.maxWidth = '235px'; el.style.maxHeight = '100px'; });
  await expect(grid.locator('.xlsxv-frozen-rows tr')).toHaveCount(1);
  await expect(grid.locator('.xlsxv-col-header.xlsxv-frozen-column')).toHaveText(['A']);
  await scroll(true, true);
  await expect.poll(async () => (await geometry(1048576, 16384)).hit).toBe(true);
});

test('restores the saved active pane selection in virtual XLSX sheets', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'saved-selection.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createFrozenPanesWorkbook({ savedSelections: true })) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const current = grid.locator('td[aria-current="true"]');
  await expect(cell(65, 30)).toHaveText('Saved origin');
  await expect(cell(65, 31)).toHaveAttribute('aria-current', 'true');
  await expect(cell(65, 31)).toBeInViewport();
  await expect(cell(65, 31)).toHaveCSS('box-shadow', /rgb\(33, 115, 70\)/);
  await expect(cell(66, 32)).toHaveAttribute('data-xlsx-selection', 'range');
  await expect(cell(1, 30)).not.toHaveAttribute('data-xlsx-selection');
  await expect(current).toHaveCount(1);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1048576, 16383)).toHaveAttribute('data-xlsx-selection', 'range');
  await expect(cell(1048576, 16384)).toHaveText('Final cell');
  await expect(cell(1048576, 16384)).toHaveAttribute('data-xlsx-selection', 'range');
  await expect(current).toHaveCount(0);

  const rtl = page.getByRole('button', { name: 'RTL', exact: true });
  await rtl.focus();
  await rtl.press('Enter');
  await expect(rtl).toBeFocused();
  await expect(cell(65, 30)).toHaveText('Saved origin');
  await expect(cell(65, 30)).not.toHaveAttribute('data-xlsx-selection');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAttribute('data-merge-ref', 'C3');
  await expect(current).toBeInViewport();
  await expect(current.getByRole('link', { name: 'Across panes' })).toHaveAttribute('href', '#xlsx-A4');
  await page.getByRole('button', { name: 'LTR', exact: true }).click();
  await expect(cell(1048576, 16384)).toBeInViewport();
  await expect(cell(1048576, 16384)).toHaveAttribute('data-xlsx-selection', 'range');
});

test('uses saved XLSX zoom while preserving frozen panes and distant cells', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'worksheet-zoom.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createFrozenPanesWorkbook({ zoomScales: [150, 75] })) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (r: number, c: number) => grid.locator(`tr[aria-rowindex="${r + 1}"] td[aria-colindex="${c + 1}"]`);
  const final = cell(1_048_576, 16_384);
  const widths: number[] = [];
  for (const [direction, scale] of [['LTR', 1.5], ['RTL', 0.75]] as const) {
    await page.getByRole('button', { name: direction, exact: true }).click();
    await expect(grid).toHaveCSS('zoom', String(scale));
    const origin = cell(65, 30);
    await expect(origin).toHaveText('Saved origin');
    await expect.poll(async () => {
      const a = (await origin.boundingBox())!, b = (await cell(3, 3).boundingBox())!;
      return Math.max(Math.abs(a.y - b.y - b.height), Math.abs(direction === 'RTL' ? a.x + a.width - b.x : a.x - b.x - b.width));
    }).toBeLessThan(4);
    widths.push((await cell(1, 1).boundingBox())!.width);
    await grid.evaluate((el, rtl) => { el.scrollTop = el.scrollHeight; el.scrollLeft = (rtl ? -1 : 1) * el.scrollWidth; }, direction === 'RTL');
    await expect(final).toHaveText('Final cell');
    await expect(final).toBeInViewport();
    await expect.poll(() => final.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
    })).toBe(true);
    expect(await grid.locator('tbody tr[aria-rowindex]').count()).toBeLessThan(130);
  }
  expect(widths[0] / widths[1]).toBeCloseTo(2, 1);
  await page.getByRole('button', { name: 'LTR', exact: true }).click();
  await expect(grid).toHaveCSS('zoom', '1.5');
  await expect(final).toBeInViewport();
});

test('restores the saved scrolling origin without frozen panes', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'saved-origin.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createFrozenPanesWorkbook({ frozen: false })) });
  const grid = page.locator('.xlsxv-grid');
  for (const [direction, row] of [['LTR', 65], ['RTL', 1_048_510], ['LTR', 65]] as const) {
    await page.getByRole('button', { name: direction, exact: true }).click();
    const target = grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="31"]`);
    await expect(target).toHaveText('Saved origin');
    await expect(target).toBeInViewport();
    await expect.poll(() => target.evaluate((cell, rtl) => {
      const box = cell.getBoundingClientRect();
      const corner = cell.closest('table')!.querySelector('.xlsxv-corner')!.getBoundingClientRect();
      return Math.max(Math.abs(box.top - corner.bottom), Math.abs(rtl ? box.right - corner.left : box.left - corner.right));
    }, direction === 'RTL')).toBeLessThan(3);
    await expect(grid.locator('.xlsxv-frozen-rows, .xlsxv-frozen-column')).toHaveCount(0);
    expect(await grid.locator('tbody tr[aria-rowindex]').count()).toBeLessThan(130);
  }
});

test('opens at a saved blank worksheet origin beyond the used cells', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 760 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'blank-origins.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createBlankOriginWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const select = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [sheet, row, column, rtl] of [['Sheet 1', 500_000, 30, false], ['Sheet 2', 900_000, 52, true], ['Sheet 1', 500_000, 30, false]] as const) {
    await select(sheet);
    const origin = cell(row, column);
    await expect(origin).toBeInViewport();
    await expect(origin).toBeEmpty();
    if (rtl) await expect(cell(1, 1)).toHaveText('2');
    await expect.poll(() => origin.evaluate((element, rtl) => {
      const bounds = element.getBoundingClientRect();
      const anchor = element.closest('table')!.querySelector(rtl ? '.xlsxv-frozen-rows td.xlsxv-frozen-column' : '.xlsxv-corner')!.getBoundingClientRect();
      return Math.max(Math.abs(bounds.top - anchor.bottom), Math.abs(rtl ? bounds.right - anchor.left : bounds.left - anchor.right));
    }, rtl)).toBeLessThanOrEqual(3);
    expect(await grid.locator('tbody tr[aria-rowindex]').count()).toBeLessThan(130);
  }
  await grid.evaluate(element => { element.scrollTop = element.scrollLeft = 0; });
  await expect(cell(1, 1)).toHaveText('1');
  await select('Sheet 3');
  await expect(grid.locator('table')).toHaveAttribute('aria-rowcount', '2');
  await expect(cell(1, 1)).toHaveText('3');
});

test('restores each worksheet’s reading position after switching tabs', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 760 });
  await page.goto('./?view=preview&lang=en');
  const upload = page.getByLabel('Import files', { exact: true });
  const workbook = { name: 'worksheet-positions.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createFrozenPanesWorkbook()) };
  await upload.setInputFiles(workbook);
  const grid = page.locator('.xlsxv-grid');
  const tabs = page.locator('.xlsxv-sheet-tabs');
  const select = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const scroll = (end: boolean) => grid.evaluate((el, toEnd) => {
    el.scrollTop = toEnd ? el.scrollHeight : 0;
    el.scrollLeft = toEnd ? el.scrollWidth : -615;
    return el.scrollLeft;
  }, end);
  const final = cell(1_048_576, 16_384), nearStart = cell(4, 1), origin = cell(65, 30);

  await select('LTR');
  await expect(origin).toBeInViewport();
  await tabs.getByRole('button', { name: 'LTR', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.xlsxv-sheet-tab.is-active')).toHaveText('RTL');
  await page.keyboard.press('Home');
  await expect(page.locator('.xlsxv-sheet-tab.is-active')).toHaveText('LTR');
  const gridBounds = (await grid.boundingBox())!;
  const tabsBounds = (await tabs.boundingBox())!;
  expect(tabsBounds.y).toBeCloseTo(gridBounds.y + gridBounds.height, 0);
  await scroll(true);
  await expect(final).toHaveText('Final cell');
  await expect(final).toBeInViewport();
  expect(await tabs.boundingBox()).toEqual(tabsBounds);
  await select('RTL');
  await expect(origin).toBeInViewport();
  const rtlLeft = await scroll(false);
  expect(rtlLeft).toBeLessThan(0);
  await expect(nearStart).toBeInViewport();
  await expect(nearStart).toHaveText('After split');

  const mountedOnReturn = await grid.evaluate(el => {
    const observer = new MutationObserver(() => {});
    observer.observe(el, { childList: true, subtree: true });
    el.parentElement!.querySelector<HTMLButtonElement>('.xlsxv-sheet-tab')!.click();
    const records = observer.takeRecords();
    observer.disconnect();
    return records.flatMap(record => Array.from(record.addedNodes).flatMap(node => node instanceof Element
      ? Array.from(node.querySelectorAll('tr[aria-rowindex]'), row => Number(row.getAttribute('aria-rowindex')) - 1)
      : []));
  });
  expect(mountedOnReturn).toContain(1_048_576);
  expect(mountedOnReturn.filter(row => row > 3 && row < 1_000_000)).toHaveLength(0);
  await expect(final).toBeInViewport();
  expect(await grid.locator('tbody tr[aria-rowindex]').count()).toBeLessThan(130);
  await select('RTL');
  await expect(nearStart).toBeInViewport();
  await expect.poll(async () => Math.abs(await grid.evaluate(el => el.scrollLeft) - rtlLeft)).toBeLessThan(2);

  await upload.setInputFiles({ ...workbook, name: 'reopened-worksheet-positions.xlsx' });
  await expect(page.getByText('reopened-worksheet-positions.xlsx', { exact: true }).first()).toBeVisible();
  await select('LTR');
  await expect(origin).toBeInViewport();
});

test('remeasures frozen XLSX cells while retaining measured heights from offscreen scrolling columns', async ({ page }) => {
  const long = new Date('2024-01-01T12:00:00Z'), short = new Date('2024-01-02T12:00:00Z');
  await page.clock.setFixedTime(long);
  await page.setViewportSize({ width: 1080, height: 920 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'frozen-row-heights.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createFrozenRowHeightWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const row = (index: number) => grid.locator(`tr[aria-rowindex="${index + 1}"]`);
  const cell = (r: number, c: number) => row(r).locator(`td[aria-colindex="${c + 1}"]`);
  const height = (index: number) => row(index).evaluate(element => parseFloat(element.style.height));
  for (const rtl of [false, true]) {
    await page.clock.setFixedTime(long);
    await page.getByRole('button', { name: rtl ? 'RTL' : 'LTR', exact: true }).click();
    await expect(cell(1, 1)).toContainText('End');
    await expect(cell(3, 2)).toContainText('Sixth line');
    await expect.poll(() => height(1)).toBeGreaterThan(180);
    await expect.poll(() => height(2)).toBeGreaterThan(180);
    await expect.poll(() => height(3)).toBeGreaterThan(65);
    await expect.poll(() => height(5)).toBeGreaterThan(180);
    const richHeight = await height(3);
    const borderedHeight = await height(7);
    expect(borderedHeight - richHeight).toBeGreaterThan(1);

    await grid.evaluate((element, rtl) => { element.scrollLeft = (rtl ? -1 : 1) * element.scrollWidth; }, rtl);
    await expect(cell(1, 16384)).toHaveText('Right header');
    await expect(cell(2, 2)).toHaveCount(0);
    await page.clock.setFixedTime(short);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(cell(1, 1)).toHaveText('short');
    await expect(cell(2, 1)).toHaveText('short');
    await expect(cell(4, 1)).toHaveText('short');
    await expect.poll(() => height(1)).toBeCloseTo(20, 0);
    await expect.poll(async () => Math.abs(await height(2) - richHeight)).toBeLessThan(.25);
    await expect.poll(async () => Math.abs(await height(3) - richHeight)).toBeLessThan(.25);
    await expect.poll(async () => Math.abs(await height(4) - borderedHeight)).toBeLessThan(.25);
    await expect(cell(5, 1)).toHaveText('short');
    await expect.poll(async () => Math.abs(await height(5) - await height(6))).toBeLessThan(.25);

    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(cell(1048576, 16384)).toHaveText('Final cell');
    await expect(cell(1048576, 16384)).toBeInViewport();
    await expect(cell(1, 1)).toBeInViewport();
  }

  await page.clock.setFixedTime(long);
  await page.getByRole('button', { name: 'LTR', exact: true }).click();
  await grid.evaluate(element => { element.style.maxWidth = '88px'; element.scrollLeft = 0; });
  await expect(grid.locator('.xlsxv-col-header.xlsxv-frozen-column')).toHaveCount(0);
  await expect(cell(1, 1)).toContainText('End');
  await expect.poll(() => height(1)).toBeGreaterThan(180);
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  await expect(cell(1, 16384)).toHaveText('Right header');
  await expect(cell(1, 1)).toHaveCount(0);
  await grid.evaluate(element => { element.style.maxWidth = ''; });
  await expect(cell(1, 1)).toHaveClass(/xlsxv-frozen-column/);
  await page.clock.setFixedTime(short);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(cell(1, 1)).toHaveText('short');
  await expect.poll(() => height(1)).toBeCloseTo(20, 0);
});
