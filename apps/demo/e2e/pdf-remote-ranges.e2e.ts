import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createPdfFixture } from '../../../packages/pdf/test/fixtures/document.mjs';
import { createPdfAnnotationRangeFixture, createPdfAttachmentIndexFixture, createPdfAttachmentRangeFixture, createPdfDenseAnnotationRangeFixture, createPdfFileAnnotationFixture, createPdfFlatPageRangeFixture, createPdfFormRangeFixture, createPdfPageTreeRangeFixture, createPdfResourcePrefetchFixture, createPdfSearchRangeFixture, servePdfFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';

const bytes = Buffer.from(createPdfFixture(600, false, 0, undefined, 20));
const canvas = (page: Page, index: number) => page.locator(`canvas.pdfv-page[data-page-index="${index}"][data-rendered="true"]`);
const scrollToPage = (page: Page, index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
  viewport.scrollTop = viewport.scrollHeight * index / 600;
}, index);

test('paints and searches a ranged PDF with an unused broken font reference', async ({ page }) => {
  const { bytes, unusedOffset, fontOffset } = createPdfResourcePrefetchFixture();
  const server = await servePdfFixture(bytes);
  server.pauseRanges(unusedOffset);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=zh`);
    await expect(canvas(page, 0)).toBeInViewport();
    const first = page.locator('.pdfv-page-slot[data-page-index="0"] .pdfv-text-layer[data-rendered="true"]');
    await expect(first).toHaveText('Healthy first page');
    expect(reads(fontOffset)).toHaveLength(1);
    expect(reads(unusedOffset)).toHaveLength(0);
    await page.locator('.pdfv-search-controls summary').click();
    const input = page.getByRole('searchbox', { name: '在文档中查找', exact: true });
    await input.fill('Healthy last page');
    await input.press('Enter');
    await expect(page.locator('.pdfv-search-controls output')).toHaveText('1 / 1');
    await expect(page.locator('.pdfv-search-match.is-active')).toHaveText('Healthy last page');
    await expect(canvas(page, 1)).toBeInViewport();
    expect(reads(unusedOffset)).toHaveLength(0);
    expect(server.requests.reduce((sum, request) => sum + request.bytesSent, 0)).toBeLessThan(512 * 1024);
  } finally { await server.close(); }
});

async function observePageRead(page: Page, action: 'GetPage' | 'GetOperatorList') {
  await page.addInitScript(action => {
    const probe = { reads: 0, cancelled: 0 };
    Object.assign(window, { pdfPageRead: probe });
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message) {
      if (message?.action === action && message.data?.pageIndex === 5) {
        probe.reads++;
        const acknowledge = ({ data }: MessageEvent) => {
          // PDF.js sends CANCEL_COMPLETE after the sink's cancellation handler runs.
          if (data.stream !== 2 || data.streamId !== message.streamId || !data.success) return;
          probe.cancelled++;
          this.removeEventListener('message', acknowledge);
        };
        this.addEventListener('message', acknowledge);
      }
      return Reflect.apply(post, this, arguments);
    };
  }, action);
  return () => page.evaluate(() => (window as any).pdfPageRead as { reads: number; cancelled: number });
}

for (const { indirectBox, shared, label } of [
  { indirectBox: false, shared: false, label: 'page dictionary' },
  { indirectBox: true, shared: false, label: 'indirect media box' },
  { indirectBox: false, shared: true, label: 'page dictionary shared with search' }
]) test(`releases a displaced PDF lookup of the ${label}`, async ({ page }) => {
  const { bytes, offset } = createPdfPageTreeRangeFixture(indirectBox);
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  const read = await observePageRead(page, 'GetPage');
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { geometryPdf: session });
      await session.load(source, { descriptor: { source, name: 'page-tree.pdf' } });
    }, { moduleUrl, source: server.url });
    const go = (index: number) => page.evaluate(index => (window as any).geometryPdf.goToPage(index), index);
    const ranges = () => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
    await expect(canvas(page, 0)).toBeInViewport();
    expect(ranges()).toHaveLength(0);
    await go(5);
    await expect.poll(() => ranges()[0]?.bytesSent).toBe(0);
    await expect(page.locator('.pdfv-page[data-page-index="5"]')).toHaveCount(0);
    if (shared) {
      await page.evaluate(() => { void (window as any).geometryPdf.find('missing phrase'); });
      await expect.poll(() => page.evaluate(() => (window as any).geometryPdf.getState().search))
        .toMatchObject({ pagesScanned: 11, searching: true });
    }
    await go(10);
    await expect(canvas(page, 10)).toBeInViewport();
    await expect.poll(async () => (await read()).cancelled).toBe(1);
    if (shared) {
      expect(ranges()[0]).toMatchObject({ bytesSent: 0, cancelled: false });
      await page.evaluate(() => (window as any).geometryPdf.find(''));
    }
    await expect.poll(() => ranges()[0]?.cancelled).toBe(true);
    server.resumeRanges();
    await go(5);
    await expect(canvas(page, 5)).toBeInViewport();
    await expect(canvas(page, 5)).toHaveCSS('width', '420px');
    await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 6');
    expect(ranges()).toHaveLength(2);
    expect(ranges()[0].bytesSent).toBe(0);
    expect(ranges()[1].bytesSent).toBeGreaterThan(0);
    await go(10);
    await expect(canvas(page, 10)).toBeInViewport();
    await go(5);
    await expect(canvas(page, 5)).toBeInViewport();
    expect(await read()).toEqual({ reads: 2, cancelled: 1 });
    await page.evaluate(() => (window as any).geometryPdf.destroy());
  } finally { await server.close(); }
});

for (const { part, shared } of [
  { part: 'dictionary', shared: false }, { part: 'appearance', shared: false }, { part: 'resources', shared: false },
  { part: 'dictionary', shared: true }
]) test(`releases a displaced PDF annotation ${part} read${shared ? ' shared with annotation lookup' : ''}`, async ({ page }) => {
  const { bytes, offset } = createPdfAnnotationRangeFixture(part);
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  const read = await observePageRead(page, 'GetOperatorList');
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { annotationPdf: session });
      await session.load(source, { descriptor: { source, name: 'annotations.pdf' } });
    }, { moduleUrl, source: server.url });
    const go = (index: number) => page.evaluate(index => (window as any).annotationPdf.goToPage(index), index);
    const ranges = () => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
    expect(ranges()).toHaveLength(0);
    await go(5);
    await expect.poll(() => ranges()[0]?.bytesSent).toBe(0);
    await expect(page.locator('canvas.pdfv-page[data-page-index="5"]:not([data-rendered])')).toBeInViewport();
    if (shared) await page.evaluate(async () => {
      const pdf = (window as any).annotationPdf.document;
      const waiting = await pdf.getPage(6);
      (window as any).pendingAnnotations = waiting.getAnnotations({ intent: 'display' });
      await (await pdf.getPage(12)).getAnnotations({ intent: 'display' });
    });
    await go(10);
    await expect(canvas(page, 10)).toBeInViewport();
    await expect.poll(async () => (await read()).cancelled).toBe(1);
    if (shared) expect(ranges()).toMatchObject([{ bytesSent: 0, cancelled: false }]);
    else await expect.poll(() => ranges()[0]?.cancelled).toBe(true);
    server.resumeRanges();
    if (shared) {
      const annotations = await page.evaluate(() => (window as any).pendingAnnotations);
      expect(annotations).toMatchObject([{ subtype: 'Square', rect: [60, 570, 120, 630] }]);
    }
    await go(5);
    await expect(canvas(page, 5)).toBeInViewport();
    expect(await canvas(page, 5).evaluate((canvas: HTMLCanvasElement) => {
      const pixel = canvas.getContext('2d')!.getImageData(canvas.width * .15, canvas.height * .25, 1, 1);
      return Array.from(pixel.data);
    })).toEqual([255, 0, 0, 255]);
    expect(ranges()).toHaveLength(shared ? 1 : 2);
    await page.evaluate(() => (window as any).annotationPdf.destroy());
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

for (const part of ['dictionary', 'resources']) test(`bounds concurrent PDF annotation ${part} ranges and retries on return`, async ({ page }) => {
  const { bytes, offsets } = createPdfDenseAnnotationRangeFixture(part);
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offsets);
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  await page.addInitScript(({ url, offsets }) => {
    const fetch = window.fetch;
    const probe = { started: 0 };
    Object.assign(window, { annotationRangeProbe: probe });
    window.fetch = (input, init) => {
      if (String(input) === url) {
        const match = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('Range') ?? '');
        if (match && offsets.some(offset => Number(match[1]) <= offset && offset <= Number(match[2]))) probe.started++;
      }
      return fetch(input, init);
    };
  }, { url: server.url, offsets });
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { annotationPdf: session });
      await session.load(source, { descriptor: { source, name: 'dense-annotations.pdf' } });
    }, { moduleUrl, source: server.url });
    const go = (index: number) => page.evaluate(index => (window as any).annotationPdf.goToPage(index), index);
    const started = () => page.evaluate(() => (window as any).annotationRangeProbe.started);
    const ranges = () => server.requests.filter(request => request.partial && offsets.some(offset => request.begin <= offset && offset < request.end));
    expect(await started()).toBe(0);
    await go(5);
    await expect.poll(started).toBeGreaterThanOrEqual(8);
    await expect.poll(() => ranges()[0]?.bytesSent).toBe(0);
    await go(10);
    await expect(canvas(page, 10)).toBeInViewport();
    await expect.poll(() => ranges().every(request => request.cancelled)).toBe(true);
    expect(await started()).toBe(8);
    server.resumeRanges();
    await go(5);
    await expect(canvas(page, 5)).toBeInViewport();
    expect(await canvas(page, 5).evaluate((canvas: HTMLCanvasElement) =>
      Array.from(canvas.getContext('2d')!.getImageData(canvas.width * .15, canvas.height * .25, 1, 1).data))).toEqual([0, 0, 255, 255]);
    const labels = await page.evaluate(async () => (await (await (window as any).annotationPdf.document.getPage(6))
      .getAnnotations({ intent: 'display' })).map((annotation: { contentsObj: { str: string } }) => annotation.contentsObj.str));
    expect(labels).toEqual(Array.from({ length: 20 }, (_, index) => `Mark ${index}`));
    expect(ranges().filter(request => request.bytesSent > 0)).toHaveLength(20);
    await page.evaluate(() => (window as any).annotationPdf.destroy());
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

for (const font of [false, true]) test(`cancels a displaced PDF page's ${font ? 'font' : 'content'} range and retries it on return`, async ({ page }) => {
  const { bytes, offset, match } = createPdfSearchRangeFixture(font);
  const server = await servePdfFixture(bytes);
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
    viewport.scrollTop = viewport.scrollHeight * index / 12;
  }, index);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await go(5);
    const ranges = () => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
    await expect.poll(() => ranges()[0]?.bytesSent).toBe(0);
    await go(10);
    await expect(canvas(page, 10)).toBeInViewport();
    await expect.poll(() => ranges()[0]?.cancelled).toBe(true);
    expect(ranges()[0].bytesSent).toBe(0);
    server.resumeRanges();
    await go(5);
    await expect(canvas(page, 5)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-text-layer[data-rendered="true"]')).toHaveText(match);
    expect(ranges()).toHaveLength(2);
    expect(ranges()[1].bytesSent).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('keeps a PDF drawing range alive for a search that joined the same read', async ({ page }) => {
  const { bytes, offset } = createPdfSearchRangeFixture();
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  const ranges = () => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const read = await observePageRead(page, 'GetOperatorList');
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host);
      Object.assign(window, { sharedRangePdf: session });
      await session.load(source, { descriptor: { source, name: 'shared-drawing-range.pdf' } });
      session.goToPage(5);
    }, { moduleUrl, source: server.url });
    await expect.poll(() => ranges()[0]?.bytesSent).toBe(0);
    await page.evaluate(() => { void (window as any).sharedRangePdf.find('missing phrase'); });
    const searchState = () => page.evaluate(() => (window as any).sharedRangePdf.getState().search);
    await expect.poll(searchState).toMatchObject({ pagesScanned: 11, searching: true });
    await page.evaluate(() => (window as any).sharedRangePdf.goToPage(10));
    await expect(canvas(page, 10)).toBeInViewport();
    await expect.poll(async () => (await read()).cancelled).toBe(1);
    expect(ranges()[0]).toMatchObject({ bytesSent: 0, cancelled: false });
    server.resumeRanges();
    await expect.poll(searchState).toMatchObject({ pagesScanned: 12, searching: false, total: 0, truncated: false });
    expect((await searchState()).error).toBeUndefined();
    expect(ranges()).toHaveLength(1);
    await page.evaluate(() => (window as any).sharedRangePdf.destroy());
  } finally { await server.close(); }
});

for (const fullReadFirst of [true, false]) test(`retries a failed PDF range shared by a full read and the visible page (full read first=${fullReadFirst})`, async ({ page }) => {
  const { bytes, offset, match } = createPdfSearchRangeFixture();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const server = await servePdfFixture(bytes);
  const ranges = () => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'shared-download.pdf' } });
      const pdf = (session as any).document;
      const probe = {
        session,
        result: undefined as { sha256?: string; error?: string } | undefined,
        async readAll() {
          probe.result = undefined;
          void pdf.getData().then(async (data: Uint8Array<ArrayBuffer>) => {
            const hash = await crypto.subtle.digest('SHA-256', data);
            probe.result = { sha256: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('') };
          }, (error: Error) => { probe.result = { error: error.message }; });
          await pdf.getPageLayout();
        }
      };
      Object.assign(window, { failedPdfRange: probe });
    }, { moduleUrl, source: server.url });
    const readAll = () => page.evaluate(() => (window as any).failedPdfRange.readAll());
    const go = () => page.evaluate(() => (window as any).failedPdfRange.session.goToPage(5));
    const result = () => page.evaluate(() => (window as any).failedPdfRange.result);
    await expect(canvas(page, 0)).toBeInViewport();
    expect(ranges()).toHaveLength(0);
    server.pauseRanges(offset, 1024);
    if (fullReadFirst) await readAll();
    else await go();
    await expect.poll(() => ranges()[0]?.bytesSent).toBe(1024);
    if (fullReadFirst) await go();
    else await readAll();
    const slot = page.locator('.pdfv-page-slot[data-page-index="5"]');
    await expect(slot.locator('canvas:not([data-rendered="true"])')).toBeInViewport();
    expect(ranges()).toHaveLength(1);
    server.disconnectRange(offset);
    await expect.poll(() => ranges()[0]?.cancelled).toBe(true);
    server.resumeRanges();
    const retry = slot.getByRole('button', { name: 'Retry (Page 6)' });
    await expect.poll(result).toMatchObject({ error: expect.any(String) });
    await expect(retry).toBeInViewport();

    await retry.click();
    await expect(canvas(page, 5)).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(match);
    await readAll();
    await expect.poll(result).toEqual({ sha256 });
    expect(ranges()).toHaveLength(2);
    expect(errors).toEqual([]);
    await page.evaluate(() => (window as any).failedPdfRange.session.destroy());
  } finally { await server.close(); }
});

test('reads ranges from the remote PDF, fetches distant pages and cancels when replaced', async ({ page }, testInfo) => {
  const server = await servePdfFixture(bytes);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=zh`);
    await expect(canvas(page, 0)).toBeVisible();
    await expect(page.getByRole('note').getByRole('link')).toHaveAttribute('href', server.url);
    await expect.poll(() => server.requests[0]?.cancelled).toBe(true);
    expect(server.requests.filter(request => !request.partial)).toHaveLength(1);
    const startupBytes = server.requests.reduce((sum, request) => sum + request.bytesSent, 0);
    expect(startupBytes).toBeLessThan(bytes.length / 4);
    await testInfo.attach('PDF startup transfer', { body: JSON.stringify({ startupBytes, fileBytes: bytes.length,
      requests: server.requests }, null, 2), contentType: 'application/json' });

    const middle = bytes.indexOf('Document page 301');
    const middleRange = () => server.requests.find(request => request.partial && request.begin <= middle && request.end > middle);
    expect(middleRange()).toBeUndefined();
    await scrollToPage(page, 300);
    await expect(canvas(page, 300)).toBeVisible();
    expect(middleRange()).toBeDefined();

    server.pauseRanges();
    const before = server.requests.length;
    const pending = () => server.requests.slice(before).find(request => request.partial);
    await scrollToPage(page, 500);
    await expect.poll(pending).toMatchObject({ bytesSent: 0, cancelled: false });
    await page.getByLabel('导入文件', { exact: true }).setInputFiles({
      name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement is ready.'),
    });
    await expect.poll(() => pending()?.cancelled).toBe(true);
    await expect(page.locator('.wb-preview-stage')).toContainText('Replacement is ready.');
    await expect(canvas(page, 500)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('opens the ends of a flat PDF page tree while a middle page range remains unread', async ({ page }) => {
  const { bytes, offset } = createPdfFlatPageRangeFixture();
  const server = await servePdfFixture(bytes);
  const held = () => server.requests.filter(r => r.partial && r.begin <= offset && offset < r.end);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    expect(held()).toHaveLength(0);
    const go = (index: number) => page.locator('.pdfv-preview').evaluate((root, index) => {
      root.scrollTop = root.scrollHeight * index / 12;
    }, index);
    await go(11);
    await expect(canvas(page, 11)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="11"] .pdfv-text-layer')).toHaveText('Flat page 12');
    expect(held()).toHaveLength(0);

    await go(5);
    await expect.poll(() => held()[0]?.bytesSent).toBe(0);
    await go(0);
    await expect(canvas(page, 0)).toBeInViewport();
    await expect.poll(() => held()[0]?.cancelled).toBe(true);
    server.resumeRanges();
    await go(5);
    await expect(canvas(page, 5)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-text-layer')).toHaveText('Flat page 6');
    expect(held()).toHaveLength(2);
  } finally { await server.close(); }
});

for (const { label, count, mixed, index } of [
  { label: 'recovers the actual page count when the flat PDF root overstates it', count: 14, mixed: false, index: 11 },
  { label: 'uses page order when the PDF root has both nested and empty branches', count: 12, mixed: true, index: 10 }
]) test(label, async ({ page }) => {
  const { bytes } = createPdfFlatPageRangeFixture(count, mixed);
  const server = await servePdfFixture(bytes);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await page.getByRole('button', { name: 'Show toolbar' }).click();
    await expect(page.getByText('1 / 12', { exact: true })).toBeVisible();
    await page.locator('.pdfv-preview').evaluate((root, index) => { root.scrollTop = root.scrollHeight * index / 12; }, index);
    await expect(canvas(page, index)).toBeInViewport();
    await expect(page.locator(`.pdfv-page-slot[data-page-index="${index}"] .pdfv-text-layer`)).toHaveText(`Flat page ${index + 1}`);
  } finally { await server.close(); }
});

test('paints PDF links and local widgets while an unrelated form field is unread', async ({ page }) => {
  const { bytes, offset } = createPdfFormRangeFixture();
  const server = await servePdfFixture(bytes);
  const held = () => server.requests.filter(r => r.partial && r.begin <= offset && offset < r.end);
  server.pauseRanges(offset);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { formPdf: session });
      void session.load(source, { descriptor: { source, name: 'form.pdf' } });
    }, { moduleUrl, source: server.url });
    const go = (index: number) => page.evaluate(index => (window as any).formPdf.goToPage(index), index);
    const fields = (index: number) => page.evaluate(async index => {
      const pdf = (window as any).formPdf.document;
      return (await (await pdf.getPage(index)).getAnnotations())
        .map(({ fieldName, fieldValue }: { fieldName?: string; fieldValue?: string }) => [fieldName, fieldValue]);
    }, index);
    await expect(canvas(page, 0)).toBeInViewport();
    await expect(page.locator('.pdfv-page-links a[href="https://example.com/"]')).toHaveCount(1);
    await go(1);
    await expect(canvas(page, 1)).toBeInViewport();
    expect(await fields(2)).toEqual([['Root field', 'Saved root value'], ['Parent field', 'Inherited child value']]);
    expect(held()).toHaveLength(0);

    await go(5);
    await expect.poll(() => held()[0]?.bytesSent).toBe(0);
    await go(0);
    await expect(canvas(page, 0)).toBeInViewport();
    await expect.poll(() => held()[0]?.cancelled).toBe(true);

    // A malformed child without a Parent still uses the original recovery path.
    await go(8);
    await expect.poll(() => held()[1]?.bytesSent).toBe(0);
    server.resumeRanges();
    await expect(canvas(page, 8)).toBeInViewport();
    expect(await fields(9)).toEqual([['Orphan parent', 'Recovered orphan value']]);
    await go(5);
    await expect(canvas(page, 5)).toBeInViewport();
    expect(await fields(6)).toEqual([['Distant field', 'Distant value']]);
    expect(await page.evaluate(async () => Object.keys(await (window as any).formPdf.document.getFieldObjects()).sort()))
      .toEqual(['Distant field', 'Orphan parent', 'Parent field', 'Root field']);
    await page.evaluate(() => (window as any).formPdf.destroy());
  } finally { await server.close(); }
});

test('defers the PDF attachment index, cancels it on collapse and loads it on retry', async ({ page }) => {
  const { bytes, offset, text } = createPdfAttachmentIndexFixture();
  const includesIndex = ({ begin, end }: { begin: number; end: number }) => begin <= offset && offset < end;
  let rejectIndex = false;
  const server = await servePdfFixture(bytes, { rangeResponse: range => rejectIndex && includesIndex(range)
    ? { status: 500 } : undefined });
  const held = () => server.requests.filter(r => r.partial && includesIndex(r));
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await expect(page.locator('.pdfv-page-links a[href="https://example.com/"]')).toHaveCount(1);
    const panel = page.locator('.filens-attachments'), summary = panel.locator('summary');
    await expect(summary).toBeVisible();
    expect(held()).toHaveLength(0);

    await summary.click();
    await expect.poll(() => held()[0]?.bytesSent).toBe(0);
    await expect(canvas(page, 0)).toBeInViewport();
    await page.locator('.pdfv-preview').evaluate(root => { root.scrollTop = root.scrollHeight; });
    await expect(canvas(page, 1)).toBeInViewport();
    await summary.click();
    await expect.poll(() => held()[0]?.cancelled).toBe(true);

    server.resumeRanges();
    rejectIndex = true;
    await summary.click();
    const retry = panel.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeVisible();
    await expect(canvas(page, 1)).toBeInViewport();
    rejectIndex = false;
    await retry.click();
    await panel.getByRole('button', { name: 'notes.txt', exact: true }).click();
    await expect(page.locator('.filens-attachment-preview')).toContainText(text);
    await page.getByRole('button', { name: 'Back to document', exact: true }).click();
    await expect(canvas(page, 1)).toBeInViewport();
    expect(held()).toHaveLength(3);
  } finally { await server.close(); }
});

test('defers an embedded PDF link payload until annotations are requested', async ({ page }) => {
  const { bytes, offset, targetOffset, text } = createPdfAttachmentIndexFixture(true);
  const server = await servePdfFixture(bytes);
  const reads = (at: number) => server.requests.filter(r => r.partial && r.begin <= at && at < r.end);
  server.pauseRanges(targetOffset);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0';
      document.body.replaceChildren(host);
      const session = (window as any).attachmentIndexPreview = new PdfPreviewSession(host);
      await session.load(source, { descriptor: { source } });
    }, { moduleUrl, source: server.url });
    await expect(canvas(page, 0)).toBeInViewport();
    expect(reads(targetOffset)).toHaveLength(0);
    server.resumeRanges();
    server.pauseRanges(offset);
    const result = await page.evaluate(async () => {
      const pdf = (window as any).attachmentIndexPreview.document;
      const page = await pdf.getPage(1);
      const annotations = await page.getAnnotations();
      const limitError = await pdf._transport.messageHandler.sendWithPromise('GetAttachments', { filens: 'list', limit: 1 })
        .then(() => '', (error: Error) => error.message);
      const linked = annotations.find((annotation: { attachment?: unknown }) => annotation.attachment);
      return { linked: new TextDecoder().decode(linked.attachment.content), limitError };
    });
    expect(result).toEqual({ linked: text, limitError: 'PDF contains too many attachments.' });
    expect(reads(targetOffset)).toHaveLength(1);
    expect(reads(offset)).toHaveLength(0);
  } finally {
    await page.evaluate(() => (window as any).attachmentIndexPreview?.destroy());
    await server.close();
  }
});

test('keeps colliding PDF attachment keys distinct after a legacy attachment query', async ({ page }) => {
  const { bytes } = createPdfAttachmentIndexFixture(true, true);
  const server = await servePdfFixture(bytes);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    const result = await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.body.appendChild(document.createElement('div'));
      const session = new PdfPreviewSession(host);
      try {
        await session.load(source, { descriptor: { source } });
        const pdf = (session as any).document;
        const legacy = await pdf.getAttachments();
        const [bookmark] = await pdf.getOutline();
        const annotations = await (await pdf.getPage(1)).getAnnotations();
        const linked = annotations.find((annotation: { attachment?: unknown }) => annotation.attachment);
        const file = (entry: { filename: string; content: Uint8Array }) =>
          [entry.filename, new TextDecoder().decode(entry.content.subarray(0, 5))];
        const limited = await pdf._transport.messageHandler.sendWithPromise('GetAttachments', { filens: 'list', limit: 1 })
          .then(() => '', (error: Error) => error.message);
        const entries = await session.getAttachments();
        const content = await Promise.all(entries.map(async (entry: { name: string; readRaw(): Promise<{ source: Uint8Array }> }) => {
          const raw = await entry.readRaw();
          return new TextDecoder().decode(entry.name.endsWith('.pdf') ? raw.source.subarray(0, 5) : raw.source);
        }));
        return { legacyKeys: Object.keys(legacy), legacyName: legacy['child-record'].filename,
          bookmark: file(bookmark.attachment), link: file(linked.attachment),
          limited, names: entries.map((entry: { name: string }) => entry.name),
          ids: new Set(entries.map((entry: { id: string }) => entry.id)).size, content };
      } finally { session.destroy(); }
    }, { moduleUrl, source: server.url });
    expect(result).toEqual({ legacyKeys: ['child-record'], legacyName: 'unrelated.txt', limited: 'PDF contains too many attachments.',
      bookmark: ['child.pdf', '%PDF-'], link: ['child.pdf', '%PDF-'],
      names: ['child.pdf', 'unrelated.txt'], ids: 2, content: ['%PDF-', 'Other attachment'] });
  } finally { await server.close(); }
});

test('returns annotated PDF files to explicit PDF.js annotation queries', async ({ page }) => {
  const { bytes, payloadOffset, payloadSize } = createPdfFileAnnotationFixture();
  const server = await servePdfFixture(bytes);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    const result = await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host);
      try {
        await session.load(source, { descriptor: { source } });
        const pdf = (session as any).document;
        const [first] = await (await pdf.getPage(1)).getAnnotations();
        const files = await pdf.getAnnotationsByType(new Set([first.annotationType]));
        const file = (entry: { filename: string; content: Uint8Array }) => [entry.filename, entry.content.byteLength];
        return [file(first.file), ...files.map(({ file: attached }: { file: Parameters<typeof file>[0] }) => file(attached))];
      } finally { session.destroy(); }
    }, { moduleUrl, source: server.url });
    expect(result).toEqual(Array.from({ length: 3 }, () => ['annotated-child.pdf', payloadSize]));
    expect(server.requests.some(request => request.partial && request.begin <= payloadOffset && payloadOffset < request.end)).toBe(true);
  } finally { await server.close(); }
});

test('opens and reopens large PDF byte inputs without a full-source digest', async ({ page }) => {
  const { bytes } = createPdfResourcePrefetchFixture(false);
  const server = await servePdfFixture(bytes, { ranges: false });
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, url }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const buffer = await (await fetch(url)).arrayBuffer();
      const padded = new Uint8Array(buffer.byteLength + 2);
      padded[0] = 7;
      padded[padded.length - 1] = 9;
      padded.set(new Uint8Array(buffer), 1);
      let digests = 0;
      const digest = crypto.subtle.digest.bind(crypto.subtle);
      crypto.subtle.digest = (algorithm, bytes) => {
        if (bytes.byteLength === buffer.byteLength) digests++;
        return digest(algorithm, bytes);
      };
      const host = document.createElement('div');
      host.style.cssText = 'width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host);
      const open = (kind: string) => {
        const source = kind === 'view' ? padded.subarray(1, -1) : buffer;
        return session.load(source, { descriptor: { source, name: 'large-bytes.pdf' } });
      };
      Object.assign(window, { largePdfBytes: {
        session, open, result: () => ({ digests, byteLength: buffer.byteLength,
          header: [...padded.subarray(0, 5)], tail: padded.at(-1) })
      } });
    }, { moduleUrl, url: server.url });
    for (const kind of ['view', 'buffer']) {
      await page.evaluate(kind => (window as any).largePdfBytes.open(kind), kind);
      await expect(page.locator('.pdfv-page-slot[data-page-index="0"] .pdfv-text-layer')).toHaveText('Healthy first page');
      await page.evaluate(() => (window as any).largePdfBytes.session.goToPage(1));
      await expect(page.locator('.pdfv-page-slot[data-page-index="1"] .pdfv-text-layer')).toHaveText('Healthy last page');
      await expect(canvas(page, 1)).toBeVisible();
    }
    expect(await page.evaluate(() => (window as any).largePdfBytes.result())).toEqual({
      digests: 0, byteLength: bytes.length, header: [7, 37, 80, 68, 70], tail: 9
    });
    await page.evaluate(() => (window as any).largePdfBytes.session.destroy());
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('lists remote PDF attachments and cancels held reads on return and replacement', async ({ page }, testInfo) => {
  const fixture = createPdfAttachmentRangeFixture();
  const server = await servePdfFixture(fixture.bytes);
  const largeRanges = () => server.requests.filter(request => request.partial
    && request.begin <= fixture.payloadOffset && fixture.payloadOffset < request.end);
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  server.pauseRanges(fixture.payloadOffset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeVisible();
    await page.locator('.filens-attachments summary').click();
    const attachments = page.locator('.filens-attachments');
    await expect(attachments.getByRole('button', { name: 'large.bin', exact: true })).toBeVisible();
    expect(largeRanges()).toHaveLength(0);
    const listingBytes = server.requests.reduce((sum, request) => sum + request.bytesSent, 0);
    expect(listingBytes).toBeLessThan(fixture.bytes.length / 8);
    await testInfo.attach('PDF attachment listing transfer', {
      body: JSON.stringify({ listingBytes, sourceBytes: fixture.bytes.length }), contentType: 'application/json'
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      await attachments.getByRole('button', { name: 'notes.txt', exact: true }).click();
      await expect(page.locator('.filens-attachment-preview')).toContainText(fixture.text);
      await page.getByRole('button', { name: 'Back to document', exact: true }).click();
    }
    expect(largeRanges()).toHaveLength(0);
    await attachments.getByRole('button', { name: 'large.bin', exact: true }).click();
    await expect.poll(() => largeRanges()[0]?.bytesSent).toBe(0);
    await page.getByRole('button', { name: 'Back to document', exact: true }).click();
    await expect.poll(() => largeRanges()[0]?.cancelled).toBe(true);
    await expect(canvas(page, 0)).toBeVisible();
    await attachments.getByRole('button', { name: 'large.bin', exact: true }).click();
    await expect.poll(() => largeRanges()[1]?.bytesSent).toBe(0);
    await page.locator('.wb-upload input[type=file]').setInputFiles({
      name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
    });
    await expect.poll(() => largeRanges()[1]?.cancelled).toBe(true);
    await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
    await expect(page.locator('.filens-attachment-panel')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('retries a large PDF attachment after a partially received range is cancelled or too short', async ({ page }) => {
  const payloadSize = 20 * 1024 * 1024, prefix = 256 * 1024;
  const { bytes, payloadOffset } = createPdfAttachmentRangeFixture(false, true, payloadSize);
  const expected = createHash('sha256').update(bytes.subarray(payloadOffset - payloadSize / 2, payloadOffset + payloadSize / 2)).digest('hex');
  const containsPayload = ({ begin, end }: { begin: number; end: number }) => begin <= payloadOffset && payloadOffset < end;
  let injectShortBody = false;
  const server = await servePdfFixture(bytes, { rangeResponse: ({ begin, end }) => injectShortBody && containsPayload({ begin, end })
    ? { headers: { 'Content-Length': undefined }, body: bytes.subarray(begin, end - 1) } : undefined });
  const requests = () => server.requests.filter(request => request.partial && containsPayload(request));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ source, moduleUrl }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host);
      await session.load(source, { descriptor: { source, name: 'large-attachment.pdf' } });
      const entry = (await session.getAttachments()).find((item: { name: string }) => item.name === 'large.bin')!;
      const controller = new AbortController();
      (window as any).attachmentRead = {
        cancel: () => controller.abort(),
        start(cancelable = false) {
          return entry.readRaw!(cancelable ? controller.signal : undefined).then(async (value: { source: unknown }) => {
            const { source } = value;
            if (!(source instanceof Uint8Array)) throw new Error('Expected PDF attachment bytes.');
            const hash = await crypto.subtle.digest('SHA-256', source as Uint8Array<ArrayBuffer>);
            return { size: source.byteLength, sha256: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('') };
          }, (error: Error) => ({ error: error.message, name: error.name }));
        }
      };
    }, { source: server.url, moduleUrl });
    await expect(canvas(page, 0)).toBeInViewport();
    expect(requests()).toHaveLength(0);

    server.pauseRanges(payloadOffset, prefix);
    await page.evaluate(() => {
      const read = (window as any).attachmentRead;
      read.pending = read.start(true);
    });
    await expect.poll(() => requests()[0]?.bytesSent).toBe(prefix);
    await page.evaluate(() => (window as any).attachmentRead.cancel());
    expect(await page.evaluate(() => (window as any).attachmentRead.pending)).toMatchObject({ name: 'AbortError' });
    await expect.poll(() => requests()[0]?.cancelled).toBe(true);

    server.resumeRanges();
    injectShortBody = true;
    expect(await page.evaluate(() => (window as any).attachmentRead.start())).toMatchObject({ error: 'Invalid PDF byte range response length.' });
    injectShortBody = false;
    expect(await page.evaluate(() => (window as any).attachmentRead.start())).toEqual({ size: payloadSize, sha256: expected });
    expect(requests()).toHaveLength(3);
    expect(new Set(requests().map(({ begin, end }) => `${begin}-${end}`)).size).toBe(1);
    expect(requests()[0].end - requests()[0].begin).toBeGreaterThan(18 * 1024 * 1024);
    await expect(canvas(page, 0)).toBeInViewport();
  } finally { await server.close(); }
});

for (const compressed of [true, false]) test(`bounds PDF attachment bytes and resolves embedded links (FlateDecode=${compressed})`, async ({ page }) => {
  const fixture = createPdfAttachmentRangeFixture(true, compressed);
  const server = await servePdfFixture(fixture.bytes);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    const coreUrl = new URL(`@fs${resolve('packages/core/src/index.ts')}`, page.url()).href;
    const result = await page.evaluate(async ({ moduleUrl, coreUrl, source, size }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const { PREVIEW_CONTAINER_LIMITS } = await import(/* @vite-ignore */ coreUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const budget = { expandedBytes: PREVIEW_CONTAINER_LIMITS.maxExpandedBytes - size + 1 };
      const session = new PdfPreviewSession(host, { containerContext: { depth: 0, budget } });
      try {
        await session.load(source, { descriptor: { source, name: 'bound-attachment.pdf' } });
        const listed = await session.getAttachments();
        const entry = listed.find((attachment: { name: string }) => attachment.name === 'notes.txt');
        const error = await entry.readRaw().then(() => '', (cause: Error) => cause.message);
        const refunded = budget.expandedBytes === PREVIEW_CONTAINER_LIMITS.maxExpandedBytes - size + 1;
        budget.expandedBytes--;
        const descriptor = await entry.readRaw();
        const pdfPage = await (session as any).document.getPage(1);
        const [link] = await pdfPage.getAnnotations();
        return { error, refunded, text: new TextDecoder().decode(descriptor.source), bufferSize: descriptor.source.buffer.byteLength,
          atLimit: budget.expandedBytes === PREVIEW_CONTAINER_LIMITS.maxExpandedBytes,
          linked: new TextDecoder().decode(link.attachment.content), linkBufferSize: link.attachment.content.buffer.byteLength };
      } finally { session.destroy(); }
    }, { moduleUrl, coreUrl, source: server.url, size: Buffer.byteLength(fixture.text) });
    expect(result).toEqual({ error: 'Attachment exceeds the expanded preview size limit.', refunded: true,
      atLimit: true, text: fixture.text, linked: fixture.text, bufferSize: Buffer.byteLength(fixture.text),
      linkBufferSize: Buffer.byteLength(fixture.text) });
    expect(server.requests.some(request => request.partial
      && request.begin <= fixture.payloadOffset && fixture.payloadOffset < request.end)).toBe(false);
  } finally { await server.close(); }
});

test('opens a PDF from an HTTP server without range support', async ({ page }) => {
  const server = await servePdfFixture(bytes, { ranges: false });
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeVisible();
    expect(server.requests).toMatchObject([{ partial: false, bytesSent: bytes.length, cancelled: false }]);
  } finally { await server.close(); }
});

for (const fault of ['full response', 'wrong offset', 'wrong total', 'encoding', 'etag', 'last modified', 'short body', 'long body']) {
  test(`rejects an invalid PDF range and retries the affected page (${fault})`, async ({ page }) => {
    const { bytes, offset, match } = createPdfSearchRangeFixture();
    let inject = true;
    const holdBody = fault !== 'encoding' && fault !== 'short body' && fault !== 'long body';
    const coversMarker = ({ begin, end }: { begin: number; end: number }) => begin <= offset && offset < end;
    const server = await servePdfFixture(bytes, { rangeResponse: ({ begin, end }: { begin: number; end: number }) => {
      if (!inject || !coversMarker({ begin, end })) return;
      switch (fault) {
        case 'full response': return { status: 200, headers: { 'Content-Range': undefined, 'Content-Length': bytes.length }, body: bytes };
        case 'wrong offset': return { headers: { 'Content-Range': `bytes ${begin + 1}-${end}/${bytes.length}` } };
        case 'wrong total': return { headers: { 'Content-Range': `bytes ${begin}-${end - 1}/${bytes.length + 1}` } };
        case 'encoding': return {
          headers: { 'Content-Encoding': 'gzip', 'Content-Length': undefined },
          body: gzipSync(bytes.subarray(begin, end))
        };
        case 'etag': return { headers: { ETag: '"fixture-v2"' } };
        case 'last modified': return { headers: { 'Last-Modified': 'Thu, 02 Jan 2020 00:00:00 GMT' } };
        case 'short body': return { headers: { 'Content-Length': undefined }, body: bytes.subarray(begin, end - 1) };
        case 'long body': return { headers: { 'Content-Length': undefined }, body: bytes.subarray(begin, end + 1) };
      }
    } });
    // Firefox can wait for body data before exposing a response to Fetch.
    if (holdBody) server.pauseRanges(offset, 1);
    const requests = () => server.requests.filter(request => request.partial && coversMarker(request));
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
      await expect(canvas(page, 0)).toBeInViewport();
      const grid = page.locator('.pdfv-preview');
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight * 5 / 12; });
      const slot = grid.locator('.pdfv-page-slot[data-page-index="5"]');
      const retry = slot.getByRole('button', { name: 'Retry (Page 6)' });
      await expect(retry).toBeInViewport();
      await expect(canvas(page, 5)).toHaveCount(0);
      if (holdBody) await expect.poll(() => requests()[0]).toMatchObject({ cancelled: true, bytesSent: 1 });
      expect(requests()).toHaveLength(1);
      expect(server.requests.filter(request => !request.partial)).toHaveLength(1);
      inject = false;
      server.resumeRanges();
      await retry.click();
      await expect(canvas(page, 5)).toBeInViewport();
      await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(match);
      await expect(retry).toHaveCount(0);
      expect(requests()).toHaveLength(2);
      expect(errors).toEqual([]);
    } finally { await server.close(); }
  });
}

test('reports an invalid PDF range during startup and releases its response body', async ({ page }) => {
  const server = await servePdfFixture(bytes, { rangeResponse: () => ({ status: 200 }) });
  server.pauseRanges('all', 1);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(page.locator('.wb-status')).toHaveText('Preview failed');
    await expect(page.getByRole('alert')).toContainText('Invalid PDF byte range response.');
    const partial = server.requests.filter(request => request.partial);
    expect(partial.length).toBeGreaterThan(0);
    await expect.poll(() => partial.every(request => request.cancelled && request.bytesSent === 1)).toBe(true);
    expect(server.requests.filter(request => !request.partial)).toHaveLength(1);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('reports a range failure during PDF cross-reference recovery and reopens after repair', async ({ page }) => {
  const { bytes, offset } = createPdfSearchRangeFixture();
  const start = bytes.lastIndexOf('startxref\n') + 'startxref\n'.length;
  bytes.fill('0', start, bytes.indexOf('\n', start));
  let injectFailure = true;
  const server = await servePdfFixture(bytes, { rangeResponse: ({ begin, end }) => injectFailure && begin <= offset && offset < end
    ? { headers: { 'Content-Range': 'bytes 0-0/1' } } : undefined });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(page.locator('.wb-status')).toHaveText('Preview failed');
    await expect(page.getByRole('alert')).toContainText('Invalid PDF byte range response.');
    injectFailure = false;
    await page.reload();
    await expect(canvas(page, 0)).toBeInViewport();
    await expect(page.locator('.pdfv-text-layer')).toContainText('Document page 1');
    expect(server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end)).toHaveLength(2);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('keeps PDF ranges usable when CORS hides the Content-Range header', async ({ page }) => {
  const server = await servePdfFixture(bytes, { rangeResponse: () => ({
    headers: { 'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Encoding, ETag' }
  }) });
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await scrollToPage(page, 300);
    await expect(canvas(page, 300)).toBeInViewport();
    expect(server.requests.filter(request => !request.partial)).toHaveLength(1);
    expect(server.requests.reduce((sum, request) => sum + request.bytesSent, 0)).toBeLessThan(bytes.length / 2);
  } finally { await server.close(); }
});

test('loads distant pages and searches a large PDF across disjoint byte ranges', async ({ page }) => {
  const small = Buffer.from(createPdfFixture(8)).toString('latin1');
  const split = small.indexOf('\n8 0 obj\n') + 1;
  const xref = Number(/startxref\s+(\d+)/.exec(small)![1]);
  const unused = Number(/xref\n0 (\d+)/.exec(small)![1]);
  const paddingSize = 24 * 1024 * 1024;
  const padding = Buffer.concat([Buffer.from(`${unused} 0 obj\n<< /Length ${paddingSize} >>\nstream\n`),
    Buffer.alloc(paddingSize), Buffer.from('\nendstream\nendobj\n')]);
  const gap = padding.length;
  const tail = small.slice(xref).replace(/^(\d{10})( \d{5} n )$/gm, (_, offset, flag) =>
    String(Number(offset) + (Number(offset) >= split ? gap : 0)).padStart(10, '0') + flag)
    .replace(`xref\n0 ${unused}`, `xref\n0 ${unused + 1}`)
    .replace(`trailer\n<< /Size ${unused}`, `${String(split).padStart(10, '0')} 00000 n \ntrailer\n<< /Size ${unused + 1}`)
    .replace(/startxref\s+\d+/, `startxref\n${xref + gap}`);
  const large = Buffer.concat([Buffer.from(small.slice(0, split)), padding,
    Buffer.from(small.slice(split, xref) + tail)]);
  const server = await servePdfFixture(large);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=zh`);
    await expect(canvas(page, 0)).toBeVisible();
    await expect(page.locator('.pdfv-text-layer')).toContainText('Document page 1');
    await page.locator('.pdfv-search-controls summary').click();
    const input = page.getByRole('searchbox', { name: '在文档中查找', exact: true });
    await input.fill('Document page 8');
    await input.press('Enter');
    await expect(page.locator('.pdfv-search-controls output')).toHaveText('1 / 1');
    await expect(page.locator('.pdfv-search-match.is-active')).toHaveText('Document page 8');
    await expect(canvas(page, 7)).toBeVisible();
    expect(server.requests.some(request => request.partial && request.begin >= paddingSize)).toBe(true);
    expect(server.requests.reduce((total, request) => total + request.bytesSent, 0)).toBeLessThan(1024 * 1024);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});
