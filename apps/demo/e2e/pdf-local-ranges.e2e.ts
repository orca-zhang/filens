import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createPdfFixture } from '../../../packages/pdf/test/fixtures/document.mjs';
import { createPdfPageLabelsFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';
import { createPdfObjectStreamRangeFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';
import { createPdfAnnotationGlobalsFixture, createPdfAnnotationRangeFixture, createPdfAttachmentRangeFixture, createPdfContentArrayRangeFixture, createPdfDisjointGraphicsStateRangeFixture, createPdfPageTreeRangeFixture, createPdfResourcePrefetchFixture, createPdfSearchRangeFixture, createPdfSharedPropertiesRangeFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';

interface SliceRead { begin: number; end: number; held: boolean; aborted: boolean }
interface ReadProbe { whole: number; pauseAt: number; failAt: number; failures: number; reads: SliceRead[] }

async function trackPdfReads(page: Page, name: string) {
  await page.addInitScript(name => {
    const probe: ReadProbe = { whole: 0, pauseAt: -1, failAt: -1, failures: 0, reads: [] };
    Object.assign(window, { pdfReadProbe: probe });
    const spans = new WeakMap<Blob, { begin: number; end: number }>();
    const held = new Map<FileReader, { read: SliceRead; blob: Blob }>();
    const { arrayBuffer, slice } = Blob.prototype;
    const { readAsArrayBuffer, abort } = FileReader.prototype;
    Object.assign(window, { resumePdfReads() {
      probe.pauseAt = -1;
      for (const [reader, { blob }] of held) readAsArrayBuffer.call(reader, blob);
      held.clear();
    } });
    Blob.prototype.arrayBuffer = function () {
      if (this instanceof File && this.name === name) probe.whole++;
      return arrayBuffer.call(this);
    };
    Blob.prototype.slice = function (begin = 0, end = this.size, type?: string) {
      const blob = slice.call(this, begin, end, type);
      if (this instanceof File && this.name === name) spans.set(blob, { begin, end });
      return blob;
    };
    FileReader.prototype.readAsArrayBuffer = function (blob) {
      const span = spans.get(blob);
      if (span) {
        const read = { ...span, held: span.begin <= probe.pauseAt && probe.pauseAt < span.end, aborted: false };
        probe.reads.push(read);
        if (read.held) { held.set(this, { read, blob }); return; }
        if (span.begin <= probe.failAt && probe.failAt < span.end) {
          probe.failAt = -1;
          probe.failures++;
          queueMicrotask(() => this.dispatchEvent(new Event('error')));
          return;
        }
      }
      return readAsArrayBuffer.call(this, blob);
    };
    FileReader.prototype.abort = function () {
      const pending = held.get(this);
      if (pending) {
        pending.read.aborted = true;
        held.delete(this);
      }
      return abort.call(this);
    };
  }, name);
  return () => page.evaluate(() => (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe);
}

const canvas = (page: Page, index: number) => page.locator(`canvas.pdfv-page[data-page-index="${index}"][data-rendered="true"]`);
const scrollToPage = (page: Page, index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
  viewport.scrollTop = viewport.scrollHeight * index / 600;
}, index);

const failSliceAt = (page: Page, offset: number) =>
  page.evaluate(at => { (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe.failAt = at; }, offset);

test('resumes a cancelled Flate object stream in a local PDF', async ({ page }) => {
  const { bytes, offset } = createPdfObjectStreamRangeFixture(true, 2, 12, true);
  const name = 'flate-object-stream.pdf', probe = await trackPdfReads(page, name);
  const affected = async () => (await probe()).reads.filter(read => read.begin <= offset && offset < read.end);
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((root, index) => {
    root.scrollTop = root.scrollHeight * index / 12;
  }, index);
  await page.goto('./?view=preview&lang=en');
  await page.evaluate(at => { (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe.pauseAt = at; }, offset);
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(canvas(page, 0)).toBeInViewport();
  await go(11);
  await expect(canvas(page, 11)).toBeInViewport();
  expect(await affected()).toHaveLength(0);
  await go(5);
  await expect.poll(async () => (await affected())[0]?.held).toBe(true);
  await go(11);
  await expect(canvas(page, 11)).toBeInViewport();
  await expect.poll(async () => (await affected())[0]?.aborted).toBe(true);
  await page.evaluate(() => (window as Window & { resumePdfReads: () => void }).resumePdfReads());
  await go(5);
  await expect(canvas(page, 5)).toBeInViewport();
  await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-text-layer')).toHaveText('Object stream page 6');
  expect(await affected()).toHaveLength(2);
});

test('reports a local PDF slice failure during document initialization', async ({ page }) => {
  const { bytes } = createPdfSearchRangeFixture();
  const name = 'startup-failure.pdf', probe = await trackPdfReads(page, name);
  await page.goto('./?view=preview&lang=en');
  await failSliceAt(page, 0);
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(page.getByRole('alert')).toContainText('Could not read the selected PDF.');
  await expect(canvas(page, 0)).toHaveCount(0);
  expect((await probe()).failures).toBe(1);
});

test('retries a failed local PDF label slice on the same page', async ({ page }) => {
  const { bytes, branchOffset, longLabel } = createPdfPageLabelsFixture(1);
  const name = 'page-label-retry.pdf', probe = await trackPdfReads(page, name);
  const shell = page.locator('.wb-preview-stage .pptxv-shell');
  const status = shell.locator('.pptxv-status:not(.pptxv-zoom-status)');
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await page.getByRole('button', { name: 'Show toolbar' }).click();
  await expect(status).toHaveText('i · 1 / 12');
  await failSliceAt(page, branchOffset);
  await shell.press('End');
  await expect(canvas(page, 11)).toBeInViewport();
  await expect.poll(async () => (await probe()).failures).toBe(1);
  await expect(status).toHaveText('12 / 12');

  await expect(async () => {
    await shell.press('End');
    await expect(status).toHaveText(`${longLabel} · 12 / 12`, { timeout: 250 });
  }).toPass({ timeout: 5000 });
  await expect(canvas(page, 11)).toBeInViewport();
  const { reads, whole } = await probe();
  expect(reads.filter(({ begin, end }) => begin <= branchOffset && branchOffset < end)).toHaveLength(2);
  expect(whole).toBe(0);
});

test('keeps distant pages available after a first-page PDF geometry slice fails', async ({ page }) => {
  const { bytes, offset } = createPdfPageTreeRangeFixture(true, 1);
  const name = 'first-page-geometry.pdf', probe = await trackPdfReads(page, name);
  const grid = page.locator('.pdfv-preview');
  const slot = grid.locator('.pdfv-page-slot[data-page-index="0"]');
  const retry = slot.getByRole('button', { name: 'Retry (Page 1)' });
  await page.goto('./?view=preview&lang=en');
  await failSliceAt(page, offset);
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(retry).toBeInViewport();
  await grid.evaluate(viewport => { viewport.scrollTop = viewport.scrollHeight * 10 / 12; });
  await expect(canvas(page, 10)).toBeInViewport();
  expect((await probe()).failures).toBe(1);

  await failSliceAt(page, offset);
  await grid.evaluate(viewport => { viewport.scrollTop = 0; });
  await expect(retry).toBeInViewport();
  await retry.press('Enter');
  await expect(canvas(page, 0)).toBeInViewport();
  await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 1');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const { failures, reads, whole } = await probe();
  expect(failures).toBe(2);
  expect(reads.filter(read => read.begin <= offset && offset < read.end)).toHaveLength(3);
  expect(whole).toBe(0);
});

test('retries a failed local PDF layer slice during the first paint', async ({ page }) => {
  const { bytes, groupOffsets: [offset], label } = createPdfSharedPropertiesRangeFixture(false, 1, false, { layeredPage: 1 });
  const name = 'first-page-layer.pdf', probe = await trackPdfReads(page, name);
  const slot = page.locator('.pdfv-page-slot[data-page-index="0"]');
  const retry = slot.getByRole('button', { name: 'Retry (Page 1)' });
  await page.goto('./?view=preview&lang=en');
  await failSliceAt(page, offset);
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(retry).toBeInViewport();
  const firstRetry = await retry.elementHandle();
  await failSliceAt(page, offset);
  await retry.press('Enter');
  await expect.poll(async () => (await probe()).failures).toBe(2);
  expect(await firstRetry!.evaluate(button => button.isConnected)).toBe(false);
  await expect(retry).toBeInViewport();
  await retry.press('Enter');
  await expect(canvas(page, 0)).toBeInViewport();
  await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(label);
  await expect(page.getByRole('alert')).toHaveCount(0);
  const { reads, whole } = await probe();
  expect(reads.filter(read => read.begin <= offset && offset < read.end)).toHaveLength(3);
  expect(whole).toBe(0);
});

test('retries a failed local PDF structure slice while painting a tagged link', async ({ page }) => {
  const { bytes, offsets } = createPdfAnnotationGlobalsFixture();
  const name = 'annotation-structure-failure.pdf', probe = await trackPdfReads(page, name);
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(canvas(page, 0)).toBeInViewport();
  await failSliceAt(page, offsets.structure);
  await page.locator('.pdfv-preview').evaluate(viewport => { viewport.scrollTop = viewport.scrollHeight * 9 / 12; });
  const slot = page.locator('.pdfv-page-slot[data-page-index="9"]');
  const retry = slot.getByRole('button', { name: 'Retry (Page 10)' });
  await expect(retry).toBeInViewport();
  await expect(canvas(page, 9)).toHaveCount(0);
  await retry.press('Enter');
  await expect(canvas(page, 9)).toBeInViewport();
  await expect(slot.locator('.pdfv-page-links a[href="https://example.com/tagged"]')).toBeVisible();
  const { failures, reads, whole } = await probe();
  expect(failures).toBe(1);
  expect(reads.filter(read => read.begin <= offsets.structure && offsets.structure < read.end)).toHaveLength(2);
  expect(whole).toBe(0);
});

test('retries a failed PDF page dictionary slice without closing the document', async ({ page }) => {
  const { bytes, offset } = createPdfPageTreeRangeFixture();
  const name = 'page-read-failure.pdf', probe = await trackPdfReads(page, name);
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(canvas(page, 0)).toBeInViewport();
  await failSliceAt(page, offset);
  await page.locator('.pdfv-preview').evaluate(viewport => { viewport.scrollTop = viewport.scrollHeight * 5 / 12; });
  const slot = page.locator('.pdfv-page-slot[data-page-index="5"]');
  const retry = slot.getByRole('button', { name: 'Retry (Page 6)' });
  await expect(retry).toBeInViewport({ timeout: 5000 });
  await retry.focus();
  await retry.press('Enter');
  await expect(canvas(page, 5)).toBeInViewport();
  await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 6');
  const { failures, reads } = await probe();
  expect(failures).toBe(1);
  expect(reads.filter(read => read.begin <= offset && offset < read.end)).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('keeps other PDF search hits when a local content slice fails and retries the same query', async ({ page }) => {
  const { bytes, offset } = createPdfSearchRangeFixture();
  const name = 'search-read-failure.pdf', probe = await trackPdfReads(page, name);
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(canvas(page, 0)).toBeVisible();
  await failSliceAt(page, offset);
  const controls = page.locator('.pdfv-search-controls');
  await controls.locator('summary').click();
  const search = controls.getByRole('searchbox', { name: 'Find in document', exact: true });
  await search.fill('Document page');
  await search.press('Enter');
  await expect(controls.locator('output')).toHaveAttribute('title', /Search incomplete: PDF page 6:/, { timeout: 5000 });
  await expect(controls.locator('output')).toHaveText('1 / 11 · Search incomplete');
  await expect(canvas(page, 0)).toBeVisible();
  const retry = controls.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible();
  await search.press('Enter');
  await expect(controls.locator('output')).toHaveText('2 / 11 · Search incomplete');
  await retry.focus();
  await retry.press('Enter');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('Document page');
  await expect(controls.locator('output')).toHaveAttribute('title', '');
  await expect(controls.locator('output')).toHaveText('1 / 12');
  await expect(retry).toBeHidden();
  for (let i = 0; i < 5; i++) await search.press('Enter');
  await expect(controls.locator('output')).toHaveText('6 / 12');
  await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-search-match.is-active')).toHaveText('Document page');
  const { failures, reads } = await probe();
  expect(failures).toBe(1);
  expect(reads.filter(read => read.begin <= offset && offset < read.end)).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('releases a displaced PDF lookup of a page dictionary Blob slice', async ({ page }) => {
  const { bytes, offset } = createPdfPageTreeRangeFixture();
  const name = 'page-tree.pdf';
  const probe = await trackPdfReads(page, name);
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
    viewport.scrollTop = viewport.scrollHeight * index / 12;
  }, index);
  const pause = (at: number) => page.evaluate(at => { (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe.pauseAt = at; }, at);
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(canvas(page, 0)).toBeInViewport();
  await pause(offset);
  await go(5);
  const reads = async () => (await probe()).reads.filter(read => read.begin <= offset && offset < read.end);
  await expect.poll(async () => (await reads())[0]).toMatchObject({ held: true, aborted: false });
  await expect(page.locator('.pdfv-page[data-page-index="5"]')).toHaveCount(0);
  await go(10);
  await expect(canvas(page, 10)).toBeInViewport();
  await expect.poll(async () => (await reads())[0]?.aborted).toBe(true);
  await pause(-1);
  await go(5);
  await expect(canvas(page, 5)).toBeInViewport();
  await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 6');
  expect(await canvas(page, 5).evaluate(canvas => parseFloat(canvas.style.width) / parseFloat(canvas.style.height))).toBeCloseTo(2 / 3, 5);
  expect(await reads()).toHaveLength(2);
});

test('releases a displaced PDF annotation appearance resource Blob slice', async ({ page }) => {
  const { bytes, offset } = createPdfAnnotationRangeFixture('resources');
  const name = 'annotations.pdf';
  const probe = await trackPdfReads(page, name);
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
    viewport.scrollTop = viewport.scrollHeight * index / 12;
  }, index);
  const pause = (at: number) => page.evaluate(at => { (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe.pauseAt = at; }, at);
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(canvas(page, 0)).toBeInViewport();
  await pause(offset);
  await go(5);
  const reads = async () => (await probe()).reads.filter(read => read.begin <= offset && offset < read.end);
  await expect.poll(async () => (await reads())[0]).toMatchObject({ held: true, aborted: false });
  await expect(page.locator('canvas.pdfv-page[data-page-index="5"]:not([data-rendered])')).toBeInViewport();
  await go(10);
  await expect(canvas(page, 10)).toBeInViewport();
  await expect.poll(async () => (await reads())[0]?.aborted).toBe(true);
  await pause(-1);
  await go(5);
  await expect(canvas(page, 5)).toBeInViewport();
  expect(await canvas(page, 5).evaluate((canvas: HTMLCanvasElement) =>
    Array.from(canvas.getContext('2d')!.getImageData(canvas.width * .15, canvas.height * .25, 1, 1).data)))
    .toEqual([255, 0, 0, 255]);
  expect(await reads()).toHaveLength(2);
});

test('reads disjoint PDF graphics-state slices in order and retries after navigation', async ({ page }) => {
  const { bytes, offsets } = createPdfDisjointGraphicsStateRangeFixture();
  const name = 'disjoint-graphics-states.pdf', probe = await trackPdfReads(page, name);
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((viewport, position) => {
    viewport.scrollTop = viewport.scrollHeight * position / 12;
  }, index);
  const pause = (at: number) => page.evaluate(at => {
    (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe.pauseAt = at;
  }, at);
  const reads = async () => (await probe()).reads.filter(read =>
    offsets.some(offset => read.begin <= offset && offset < read.end));
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(canvas(page, 0)).toBeInViewport();
  await pause(offsets[0]);
  await go(5);
  await expect.poll(async () => (await reads())[0]).toMatchObject({ held: true, aborted: false });
  await go(10);
  await expect(canvas(page, 10)).toBeInViewport();
  await expect.poll(reads).toMatchObject([{ held: true, aborted: true }]);
  await pause(-1);
  await go(5);
  await expect(canvas(page, 5)).toBeInViewport();
  await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-text-layer[data-rendered="true"]'))
    .toHaveText('Graphics states page 6');
  expect((await reads()).filter(read => !read.held)).toHaveLength(offsets.length);
});

test('reads the PDF content array in source order from local slices', async ({ page }) => {
  const { bytes, offsets, text } = createPdfContentArrayRangeFixture();
  const name = 'content-array.pdf', probe = await trackPdfReads(page, name);
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
    viewport.scrollTop = viewport.scrollHeight * index / 12;
  }, index);
  const pause = (offset: number) => page.evaluate(at => { (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe.pauseAt = at; }, offset);
  const reads = async () => (await probe()).reads.filter(({ begin, end }) => offsets.some(offset => begin <= offset && offset < end));
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(canvas(page, 0)).toBeInViewport();
  await pause(offsets.at(-1)!);
  await go(5);
  await expect.poll(reads).toMatchObject([{ held: true, aborted: false }]);
  await go(10);
  await expect(canvas(page, 10)).toBeInViewport();
  await expect.poll(reads).toMatchObject([{ held: true, aborted: true }]);
  await pause(-1);
  await go(5);
  await expect(canvas(page, 5)).toBeInViewport();
  const textLayer = page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-text-layer[data-rendered="true"]');
  await expect(textLayer.locator('span[role="presentation"]')).toHaveText(text);
  expect((await reads()).slice(1).map(({ begin, end }) => offsets.find(offset => begin <= offset && offset < end)))
    .toEqual(offsets.toReversed());
});

test('cancels a displaced PDF page Blob slice and reads the same page on return', async ({ page }) => {
  const { bytes, offset, match } = createPdfSearchRangeFixture();
  const name = 'displaced-page.pdf';
  const probe = await trackPdfReads(page, name);
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
    viewport.scrollTop = viewport.scrollHeight * index / 12;
  }, index);
  const pause = (at: number) => page.evaluate(at => { (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe.pauseAt = at; }, at);
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(canvas(page, 0)).toBeInViewport();
  await pause(offset);
  await go(5);
  const reads = async () => (await probe()).reads.filter(read => read.begin <= offset && offset < read.end);
  await expect.poll(async () => (await reads())[0]).toMatchObject({ held: true, aborted: false });
  await go(10);
  await expect(canvas(page, 10)).toBeInViewport();
  await expect.poll(async () => (await reads())[0]?.aborted).toBe(true);
  await pause(-1);
  await go(5);
  await expect(canvas(page, 5)).toBeInViewport();
  await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-text-layer[data-rendered="true"]')).toHaveText(match);
  expect(await reads()).toHaveLength(2);
});

test('cancels a held PDF search Blob slice and can search the same page again', async ({ page }) => {
  const { bytes, offset, match } = createPdfSearchRangeFixture();
  const name = 'sliced-search.pdf';
  const probe = await trackPdfReads(page, name);
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(canvas(page, 0)).toBeVisible();
  const pause = (at: number) => page.evaluate(at => { (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe.pauseAt = at; }, at);
  await pause(offset);
  await page.locator('.pdfv-search-controls summary').click();
  const search = page.getByRole('searchbox', { name: 'Find in document', exact: true });
  await search.fill('missing phrase');
  await search.press('Enter');
  const held = async () => (await probe()).reads.find(read => read.held);
  await expect.poll(async () => (await held())?.aborted).toBe(false);
  await search.clear();
  await expect.poll(async () => (await held())?.aborted).toBe(true);
  await expect(canvas(page, 0)).toBeVisible();
  await pause(-1);
  await search.fill(match);
  await search.press('Enter');
  await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-search-match.is-active')).toHaveText(match);
  const reads = await probe();
  expect(reads.whole).toBe(0);
  expect(reads.reads.filter(read => read.begin <= offset && offset < read.end)).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('shares a sequential local PDF full read and returns independent copies', async ({ page }) => {
  const { bytes } = createPdfResourcePrefetchFixture(false);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const name = 'sliced-full-read.pdf';
  const probe = await trackPdfReads(page, name);
  await page.route('**/sliced-full-read-fixture.pdf', route => route.fulfill({ body: bytes, contentType: 'application/pdf' }));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  try {
    await page.evaluate(async ({ moduleUrl, name }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const response = await fetch('./sliced-full-read-fixture.pdf');
      const file = new File([await response.blob()], name, { type: 'application/pdf' });
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { localPdfRead: { session } });
      await session.load(file, { descriptor: { source: file, name } });
    }, { moduleUrl, name });
    await expect(canvas(page, 0)).toBeInViewport();
    const startup = (await probe()).reads;
    const firstMissing = Math.max(...startup.filter(read => read.begin === 0).map(read => read.end));
    expect(firstMissing).toBeGreaterThan(0);
    await page.evaluate(offset => {
      const { localPdfRead, pdfReadProbe } = window as any;
      pdfReadProbe.pauseAt = offset;
      const pdf = localPdfRead.session.document;
      const hash = async (data: Uint8Array<ArrayBuffer>) =>
        Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), byte => byte.toString(16).padStart(2, '0')).join('');
      localPdfRead.copies = Promise.all([pdf.getData(), pdf.getData()]).then(async ([first, second]) => {
        const firstHash = await hash(first);
        first.fill(0);
        return [firstHash, await hash(second), await hash(await pdf.getData())];
      });
      void localPdfRead.copies.catch(() => {});
    }, firstMissing);
    await expect.poll(async () => (await probe()).reads.find(read => read.held)?.begin).toBe(firstMissing);
    // Round-trip to the worker while the first slice is still held.
    await page.evaluate(() => (window as any).localPdfRead.session.document.getOpenAction());
    expect((await probe()).reads.slice(startup.length)).toEqual([
      { begin: firstMissing, end: firstMissing + 1024 * 1024, held: true, aborted: false }
    ]);
    const copies = await page.evaluate(async () => {
      const { resumePdfReads, localPdfRead } = window as any;
      resumePdfReads();
      const copies = await localPdfRead.copies;
      localPdfRead.session.goToPage(1);
      return copies;
    });
    expect(copies).toEqual([sha256, sha256, sha256]);
    await expect(canvas(page, 1)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="1"] .pdfv-text-layer[data-rendered="true"]')).toHaveText('Healthy last page');
    const { whole, reads } = await probe();
    expect(whole).toBe(0);
    expect(reads.slice(startup.length).reduce((total, read) => total + read.end - read.begin, 0))
      .toBe(bytes.length - startup.reduce((total, read) => total + read.end - read.begin, 0));
  } finally {
    await page.evaluate(() => (window as any).localPdfRead?.session.destroy());
  }
});

test('reads a large PDF upload by slices and aborts a held distant page read on replacement', async ({ page }, testInfo) => {
  const bytes = Buffer.from(createPdfFixture(600, false, 0, undefined, 20));
  const name = 'sliced.pdf';
  const probe = await trackPdfReads(page, name);
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  await page.goto('./?view=preview&lang=en');
  const upload = page.getByLabel('Import files', { exact: true });
  await upload.setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(canvas(page, 0)).toBeVisible();
  const startup = await probe(), startupBytes = startup.reads.reduce((sum, read) => sum + read.end - read.begin, 0);
  expect(startup.whole).toBe(0);
  expect(startupBytes).toBeGreaterThan(0);
  expect(startupBytes).toBeLessThan(bytes.length / 4);
  await testInfo.attach('PDF startup reads', { body: JSON.stringify({ startupBytes, fileBytes: bytes.length }), contentType: 'application/json' });

  const middle = bytes.indexOf('Document page 301');
  const far = bytes.indexOf('Document page 501');
  expect(middle).toBeGreaterThan(0);
  expect(far).toBeGreaterThan(middle);
  const includes = (read: SliceRead, offset: number) => read.begin <= offset && read.end > offset;
  expect(startup.reads.some(read => includes(read, middle))).toBe(false);
  await scrollToPage(page, 300);
  await expect(canvas(page, 300)).toBeVisible();
  expect((await probe()).reads.some(read => includes(read, middle))).toBe(true);

  expect((await probe()).reads.some(read => includes(read, far))).toBe(false);
  await page.evaluate(far => { (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe.pauseAt = far; }, far);
  await scrollToPage(page, 500);
  await expect.poll(async () => (await probe()).reads.find(read => read.held)?.aborted).toBe(false);
  await upload.setInputFiles({ name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement is ready.') });
  await expect(page.locator('.wb-preview-stage')).toContainText('Replacement is ready.');
  await expect.poll(async () => (await probe()).reads.find(read => read.held)?.aborted).toBe(true);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('opens a large PDF Blob URL with bounded ranges and cancels a displaced page read', async ({ page }) => {
  const bytes = Buffer.from(createPdfFixture(600, false, 0, undefined, 20));
  const heldAt = bytes.indexOf('Document page 501');
  expect(heldAt).toBeGreaterThan(0);
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  const coreUrl = new URL(`@fs${resolve('packages/core/src/preview-runtime.ts')}`, page.url()).href;
  try {
    await page.evaluate(async ({ moduleUrl, coreUrl, base64 }) => {
      const { createPreviewer } = await import(/* @vite-ignore */ coreUrl);
      const { createPdfPreviewDriver } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'width:800px;height:600px';
      document.body.replaceChildren(host);
      const preview = createPreviewer(host, { drivers: [createPdfPreviewDriver()] });
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), ch => ch.charCodeAt(0))], { type: 'application/pdf' }));
      const nativeFetch = window.fetch.bind(window);
      const probe = { reads: [] as SliceRead[], whole: 0, pauseAt: -1, preview,
        revoke() { URL.revokeObjectURL(url); },
        dispose() { preview.destroy(); URL.revokeObjectURL(url); } };
      (window as any).blobPdfProbe = probe;
      window.fetch = async (input, init) => {
        if (input !== url) return nativeFetch(input, init);
        const bounds = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('Range') ?? '');
        if (!bounds) { probe.whole++; return nativeFetch(input, init); }
        const begin = Number(bounds[1]), end = Number(bounds[2]) + 1;
        const read = { begin, end, held: probe.pauseAt >= begin && probe.pauseAt < end, aborted: false };
        probe.reads.push(read);
        if (read.held) return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => {
          read.aborted = true;
          reject(init.signal!.reason);
        }, { once: true }));
        return nativeFetch(input, init);
      };
      await preview.preview(url, { name: 'object-url.pdf', extension: 'pdf' });
    }, { moduleUrl, coreUrl, base64: bytes.toString('base64') });
    const reads = () => page.evaluate(() => (window as any).blobPdfProbe.reads as SliceRead[]);
    const go = (index: number) => page.evaluate(index => (window as any).blobPdfProbe.preview.goToPage(index), index);
    const textAt = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"] .pdfv-text-layer[data-rendered="true"]`);
    await expect(canvas(page, 0)).toBeVisible();
    expect((await reads())[0]).toMatchObject({ begin: 0, end: 1 });
    const startupBytes = (await reads()).reduce((total, read) => total + read.end - read.begin, 0);
    expect(startupBytes).toBeGreaterThan(1);
    expect(startupBytes).toBeLessThan(bytes.length / 4);
    await page.evaluate(offset => { (window as any).blobPdfProbe.pauseAt = offset; }, heldAt);
    await go(500);
    await expect.poll(async () => (await reads()).find(read => read.held)?.aborted).toBe(false);
    await go(599);
    await expect(textAt(599)).toHaveText('Document page 600');
    await expect.poll(async () => (await reads()).find(read => read.held)?.aborted).toBe(true);
    await page.evaluate(() => { (window as any).blobPdfProbe.pauseAt = -1; });
    await go(500);
    await expect(textAt(500)).toHaveText('Document page 501');
    expect((await reads()).filter(read => read.begin <= heldAt && heldAt < read.end)).toHaveLength(2);
    expect(Math.max(...(await reads()).map(({ begin, end }) => end - begin))).toBeLessThanOrEqual(1024 * 1024);
    expect(await page.evaluate(() => (window as any).blobPdfProbe.whole)).toBe(0);
    await page.evaluate(() => (window as any).blobPdfProbe.revoke());
    await go(300);
    await expect(page.getByRole('button', { name: 'Retry (Page 301)', exact: true })).toBeInViewport();
    await go(0);
    await expect(textAt(0)).toHaveText('Document page 1');
  } finally { await page.evaluate(() => (window as any).blobPdfProbe?.dispose()); }
});

for (const [escaped, fallback] of [[false, false], [true, false], [true, true]]) test(`decodes only needed Base64 PDF ranges on distant page jumps (escaped: ${escaped}, fallback: ${fallback})`, async ({ page }) => {
  const bytes = Buffer.from(createPdfFixture(600, false, 0, undefined, 20));
  const base64 = bytes.toString('base64');
  const encoded = escaped ? base64.replace(/.{1,77}/g, part => part.replace(/[+/=]/g, encodeURIComponent) + '\r\n%09') : base64;
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  const coreUrl = new URL(`@fs${resolve('packages/core/src/preview-runtime.ts')}`, page.url()).href;
  const decoded = await page.evaluate(async ({ moduleUrl, coreUrl, source, fallback }) => {
    const { createPreviewer } = await import(/* @vite-ignore */ coreUrl);
    const { createPdfPreviewDriver } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'width:800px;height:600px';
    document.body.replaceChildren(host);
    const preview = createPreviewer(host, { drivers: [createPdfPreviewDriver()] });
    const decode = window.atob.bind(window), blocks: number[] = [];
    window.atob = value => {
      const decoded = decode(value);
      blocks.push(decoded.length);
      return decoded;
    };
    const nativeDecode = Reflect.get(Uint8Array, 'fromBase64') as ((value: string) => Uint8Array) | undefined;
    const nativeWrite = Reflect.get(Uint8Array.prototype, 'setFromBase64') as ((value: string) => { written: number }) | undefined;
    const decodedBuffers = new WeakSet<ArrayBufferLike>();
    let copiedDecodeBytes = 0, directWrites = 0;
    if (nativeDecode) Object.defineProperty(Uint8Array, 'fromBase64', { configurable: true, value: fallback ? undefined : (value: string) => {
      const decoded = nativeDecode.call(Uint8Array, value);
      blocks.push(decoded.byteLength);
      decodedBuffers.add(decoded.buffer);
      return decoded;
    } });
    const slice = ArrayBuffer.prototype.slice;
    ArrayBuffer.prototype.slice = function (start, end) {
      const result = slice.call(this, start, end);
      if (decodedBuffers.has(this)) copiedDecodeBytes += result.byteLength;
      return result;
    };
    if (nativeWrite) Object.defineProperty(Uint8Array.prototype, 'setFromBase64', {
      configurable: true, value(this: Uint8Array, value: string) {
        const result = nativeWrite.call(this, value);
        blocks.push(result.written);
        directWrites++;
        return result;
      }
    });
    let fileReads = 0;
    const read = FileReader.prototype.readAsArrayBuffer;
    FileReader.prototype.readAsArrayBuffer = function (blob) { fileReads++; return read.call(this, blob); };
    Object.assign(window, { base64Pdf: { preview, blocks, fileReads: () => fileReads,
      decodeStats: () => ({ copiedDecodeBytes, directWrites, supported: Boolean(nativeDecode && nativeWrite) }) } });
    await preview.preview(source, { name: 'base64.pdf', extension: 'pdf' });
    return blocks.slice();
  }, { moduleUrl, coreUrl, source: `data:application/pdf;base64,${encoded}`, fallback });
  await expect(canvas(page, 0)).toBeVisible();
  const startupBytes = decoded.reduce((total, size) => total + size, 0);
  expect(startupBytes).toBeGreaterThan(0);
  expect(startupBytes).toBeLessThan(bytes.length / 4);

  for (const index of [300, 599]) {
    await page.evaluate(index => (window as any).base64Pdf.preview.goToPage(index), index);
    await expect(canvas(page, index)).toBeInViewport();
    await expect(page.locator(`.pdfv-page-slot[data-page-index="${index}"] .pdfv-text-layer[data-rendered="true"]`))
      .toHaveText(`Document page ${index + 1}`);
  }
  const blocks = await page.evaluate(() => (window as any).base64Pdf.blocks as number[]);
  expect(blocks.length).toBeGreaterThan(decoded.length);
  expect(Math.max(...blocks)).toBeLessThanOrEqual(1024 * 1024 + 4);
  expect(blocks.reduce((total, size) => total + size, 0)).toBeLessThan(bytes.length / 2);
  expect(await page.evaluate(() => (window as any).base64Pdf.fileReads())).toBe(0);
  const stats = await page.evaluate(() => (window as any).base64Pdf.decodeStats());
  if (stats.supported && !fallback) {
    expect(stats.directWrites).toBeGreaterThan(0);
    expect(stats.copiedDecodeBytes).toBe(0);
  }
});

for (const sizeMiB of [4, 20]) {
  test(`bounds local PDF attachment slices and retries a cancelled ${sizeMiB} MiB attachment`, async ({ page }) => {
    const maxSliceBytes = 1024 * 1024;
    const payloadBytes = sizeMiB * maxSliceBytes;
    const { bytes, payloadOffset } = createPdfAttachmentRangeFixture(false, true, payloadBytes, false, false,
      sizeMiB === 4 ? 'only' : undefined);
    const name = 'sliced-attachment.pdf';
    const probe = await trackPdfReads(page, name);
    const errors: Error[] = [];
    page.on('pageerror', error => errors.push(error));
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
    await expect(canvas(page, 0)).toBeVisible();
    await page.locator('.filens-attachments summary').click();
    const large = page.getByRole('button', { name: 'large.bin', exact: true });
    await expect(large).toBeVisible();
    const held = async () => (await probe()).reads.filter(read => read.held);
    await page.evaluate(offset => { (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe.pauseAt = offset; }, payloadOffset);
    await large.click();
    await expect.poll(async () => (await held())[0]?.aborted).toBe(false);
    const stoppedAt = (await held())[0].begin;
    const interior = (await probe()).reads.filter(read => read.begin > 0 && read.end <= bytes.length - 64 * 1024);
    expect(interior.some(read => !read.held && read.end === stoppedAt)).toBe(true);
    expect(interior.every(read => read.begin <= stoppedAt)).toBe(true);
    expect(interior.every(read => read.end - read.begin <= maxSliceBytes)).toBe(true);
    await page.getByRole('button', { name: 'Back to document', exact: true }).click();
    await expect.poll(async () => (await held())[0]?.aborted).toBe(true);
    await expect(canvas(page, 0)).toBeVisible();
    await page.evaluate(() => { (window as Window & { pdfReadProbe: ReadProbe }).pdfReadProbe.pauseAt = -1; });
    const download = page.locator('.filens-attachments li').filter({ hasText: 'large.bin' })
      .getByRole('button', { name: 'Download attachment' });
    const payloadStart = payloadOffset - payloadBytes / 2;
    const payload = bytes.subarray(payloadStart, payloadStart + payloadBytes);
    for (let attempt = 0; attempt < 2; attempt++) {
      const [attachment] = await Promise.all([page.waitForEvent('download'), download.click()]);
      expect((await readFile((await attachment.path())!)).equals(payload)).toBe(true);
    }
    const result = await probe();
    expect(result.whole).toBe(0);
    expect(result.reads.every(read => read.end - read.begin <= maxSliceBytes)).toBe(true);
    expect(result.reads.filter(read => read.begin === stoppedAt)).toHaveLength(2);
    expect(errors).toEqual([]);
  });
}

test('uses local PDF ranges for a password-protected file after retrying the password', async ({ page }) => {
  const fixture = (await readFile('packages/converter-client/test/fixtures/password/encrypted.pdf')).toString('latin1');
  const xref = Number(/startxref\s+(\d+)/.exec(fixture)![1]);
  expect(fixture.slice(xref, xref + 4)).toBe('xref');
  const padding = '% unused PDF comment\n'.repeat(16_384);
  const bytes = Buffer.from(fixture.slice(0, xref) + padding + fixture.slice(xref).replace(/startxref\s+\d+/, `startxref\n${xref + padding.length}`), 'latin1');
  const name = 'sliced-protected.pdf';
  const probe = await trackPdfReads(page, name);
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  const field = page.getByLabel('文档密码', { exact: true });
  await expect(field).toBeVisible();
  await field.fill('wrong');
  await field.press('Enter');
  await expect(page.getByRole('alert')).toContainText('密码不正确，请重试。');
  await field.fill('test123');
  await field.press('Enter');
  await expect(canvas(page, 0)).toBeVisible();
  await expect(field).toHaveCount(0);
  const reads = await probe();
  expect(reads.whole).toBe(0);
  expect(reads.reads.length).toBeGreaterThan(0);
});
