import { expect, test, type Page } from '@playwright/test';
import { createArchiveRangeFixture } from '../../../packages/archive/test/fixtures/lifecycle.mjs';
import { serveZipFixture } from './zip-range-fixture';

const row = (page: Page, name: string) => page.locator('.archivev-row').filter({
  has: page.getByText(name, { exact: true })
});

test('lists a remote ZIP without reading unrelated entries and retries a cancelled range', async ({ page }) => {
  const { bytes, text, held, heldOffset, unusedOffset } = await createArchiveRangeFixture();
  const server = await serveZipFixture(bytes, 'zip');
  server.pause(heldOffset, unusedOffset);
  const readsAt = (offset: number) => server.requests.filter(request => request.begin <= offset && offset < request.end);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(row(page, 'padding.bin')).toBeVisible();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    expect(server.requests.every(request => Boolean(request.range))).toBe(true);
    expect(readsAt(heldOffset)).toHaveLength(0);
    expect(readsAt(unusedOffset)).toHaveLength(0);
    await row(page, 'notes.txt').click();
    await expect(page.locator('.archivev-entry-preview')).toContainText(text.trim());
    await page.getByRole('button', { name: 'Back to archive', exact: true }).click();
    await row(page, 'held.txt').click();
    await expect.poll(() => readsAt(heldOffset).length).toBe(1);
    await expect(page.locator('.pptxv-overlay.is-progress')).toHaveText('Loading preview...');
    const back = page.getByRole('button', { name: 'Back to archive', exact: true });
    await back.click();
    await expect.poll(() => readsAt(heldOffset)[0].cancelled).toBe(true);
    expect(readsAt(heldOffset)[0].sent).toBe(0);
    await expect(row(page, 'held.txt')).toBeFocused();
    server.resume(unusedOffset);
    await row(page, 'held.txt').press('Enter');
    await expect(page.locator('.archivev-entry-preview')).toContainText(held.trim());
    expect(readsAt(heldOffset)).toHaveLength(2);
    expect(readsAt(unusedOffset)).toHaveLength(0);
    expect(server.requests.reduce((total, request) => total + request.sent, 0)).toBeLessThan(80 * 1024);
  } finally { await server.close(); }
});

test('uses the complete response when a ZIP server ignores the range probe', async ({ page }) => {
  const { bytes, text } = await createArchiveRangeFixture();
  const server = await serveZipFixture(bytes, 'zip', false);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await row(page, 'notes.txt').click();
    await expect(page.locator('.archivev-entry-preview')).toContainText(text.trim());
    expect(server.requests.map(({ range, sent }) => [range, sent])).toEqual([['bytes=0-0', bytes.length]]);
  } finally { await server.close(); }
});

test('uses Blob slices for ZIP bundle detection and local archive browsing', async ({ page }) => {
  const { bytes, text, unusedOffset } = await createArchiveRangeFixture();
  const name = 'archive-range.zip';
  await page.addInitScript(name => {
    const reads = { whole: 0, slices: [] as Array<[number, number]> };
    Object.assign(window, { archiveReads: reads });
    const slice = Blob.prototype.slice, arrayBuffer = Blob.prototype.arrayBuffer;
    Blob.prototype.slice = function (start = 0, end = this.size, type?: string) {
      if (this instanceof File && this.name === name) reads.slices.push([start, end]);
      return slice.call(this, start, end, type);
    };
    Blob.prototype.arrayBuffer = function () {
      if (this instanceof File && this.name === name) reads.whole++;
      return arrayBuffer.call(this);
    };
  }, name);
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name, buffer: bytes, mimeType: 'application/zip' });
  await expect(row(page, 'padding.bin')).toBeVisible();
  await row(page, 'notes.txt').click();
  await expect(page.locator('.archivev-entry-preview')).toContainText(text.trim());
  const reads = await page.evaluate(() => (window as any).archiveReads as { whole: number; slices: Array<[number, number]> });
  expect(reads.whole).toBe(0);
  expect(reads.slices.length).toBeGreaterThanOrEqual(3);
  expect(reads.slices.filter(([start, end]) => start <= unusedOffset && unusedOffset < end)).toEqual([]);
  expect(reads.slices.reduce((total, [start, end]) => total + end - start, 0)).toBeLessThan(135 * 1024);
});
