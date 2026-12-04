import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createDensePdfSelectionFixture, createPdfFixture, createPdfSoftMaskFixture } from '../../../packages/pdf/test/fixtures/document.mjs';
import { servePdfFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';

test.use({ deviceScaleFactor: 2 });

test('stops reading dense PDF selection text and still searches the rest of the page', async ({ page }) => {
  const server = await servePdfFixture(createDensePdfSelectionFixture());
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto('./');
    // Avoid repeated browser layout of 100,000 overlapping positions during the stream check.
    await page.addStyleTag({ content: '.pdfv-page-slot[data-page-index="1"] .pdfv-text-layer { display: none }' });
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'dense-selection.pdf' } });
      const first = await (session as any).document.getPage(1);
      const prototype = Object.getPrototypeOf(first);
      const original = prototype.streamTextContent;
      const streams: { runs: number; stopped?: string }[] = [];
      prototype.streamTextContent = function (this: { pageNumber: number }, ...args: unknown[]) {
        const stream = original.apply(this, args);
        if (this.pageNumber !== 2) return stream;
        const details: typeof streams[number] = { runs: 0 };
        streams.push(details);
        const reader = stream.getReader();
        return new ReadableStream({
          async pull(controller) {
            try {
              const { value, done } = await reader.read();
              if (done) { reader.releaseLock(); controller.close(); }
              else { details.runs += value.items.length; controller.enqueue(value); }
            } catch (error) {
              controller.error(error);
            }
          },
          cancel(reason) {
            details.stopped = reason?.message;
            return reader.cancel(reason).finally(() => reader.releaseLock());
          }
        }, { highWaterMark: 0 });
      };
      Object.assign(window, { denseSelectionPdf: { session, streams } });
      session.goToPage(1);
    }, { moduleUrl, source: server.url });
    const slot = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
    const layer = slot(1).locator('.pdfv-text-layer[data-rendered="true"]');
    await expect(layer.locator('span').first()).toHaveText('PREFIX ANCHOR', { timeout: 15000 });
    expect(await layer.locator('span').count()).toBe(100_001);
    const streams = await page.evaluate(() => (window as any).denseSelectionPdf.streams);
    expect(streams).toHaveLength(1);
    expect(streams[0].stopped).toBe('PDF text selection limit reached.');
    expect(streams[0].runs).toBeGreaterThanOrEqual(100_001);
    expect(streams[0].runs).toBeLessThan(101_000);
    const find = (query: string) => page.evaluate(async query => {
      const { session } = (window as any).denseSelectionPdf;
      await session.find(query);
      return session.getState();
    }, query);
    expect(await find('PREFIX ANCHOR')).toMatchObject({ search: { total: 1, pagesScanned: 3 }, warnings: [] });
    await expect(layer.locator('mark.is-active')).toHaveText('PREFIX ANCHOR');
    expect(await find('TAIL ANCHOR')).toMatchObject({ pageIndex: 1, search: { total: 1, pagesScanned: 3 }, warnings: [] });
    await expect(layer.locator('mark.is-active')).toHaveCount(0);
    await page.evaluate(() => (window as any).denseSelectionPdf.session.goToPage(2));
    await expect(slot(2).locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Document page 3');
    expect(errors).toEqual([]);
  } finally {
    await page.evaluate(() => (window as any).denseSelectionPdf?.session.destroy());
    await server.close();
  }
});

for (const rotation of [0, 90]) test(`paints PDF soft masks at rotation ${rotation}`, async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'soft-mask.pdf', mimeType: 'application/pdf',
    buffer: Buffer.from(createPdfSoftMaskFixture(rotation)) });
  const canvas = page.locator('canvas.pdfv-page[data-rendered="true"]');
  await expect(canvas).toBeVisible();
  const samples = [[60, 700, 127], [60, 470, 127], [210, 590, 105], [400, 590, 64],
    [75, 200, 0], [210, 200, 64], [25, 200, 64], [400, 200, 191], [300, 500, 255]];
  const actual = await canvas.evaluate((canvas: HTMLCanvasElement, { samples, rotation }) => {
    const context = canvas.getContext('2d')!;
    return samples.map(([x, y]) => {
      const [left, top] = rotation ? [y / 800, x / 600] : [x / 600, 1 - y / 800];
      return Array.from(context.getImageData(canvas.width * left, canvas.height * top, 1, 1).data);
    });
  }, { samples, rotation });
  for (const [index, [x, y, expected]] of samples.entries()) {
    const [red, green, blue, alpha] = actual[index];
    expect([red, alpha], `PDF coordinate ${x},${y}`).toEqual([255, 255]);
    expect(Math.abs(green - expected), `PDF coordinate ${x},${y}`).toBeLessThanOrEqual(1);
    expect(blue).toBe(green);
  }
});

for (const [rotation, userUnit] of [[0, 1], [90, 1], [180, 1], [270, 1], [90, 2]]) test(`selects PDF text at rotation ${rotation} and user unit ${userUnit} through zoom and fit`, async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    const { createPdfPreviewDriver } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px;background:white';
    document.body.replaceChildren(host);
    const session = createPdfPreviewDriver().createSession(host);
    (window as any).pdfTextTest = { session, host };
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'selectable.pdf' } });
  }, { moduleUrl, bytes: [...createPdfFixture(100, false, rotation, undefined, 0, 60, userUnit)] });
  const layer = page.locator('.pdfv-page-slot[data-page-index="0"] .pdfv-text-layer[data-rendered="true"]');
  const text = layer.locator('span').first();
  await expect(text).toHaveText('Document page 1');
  const before = await text.boundingBox();
  expect(before).not.toBeNull();
  const canvas = await page.locator('canvas[data-page-index="0"]').boundingBox();
  const layerBox = await layer.boundingBox();
  expect(Math.abs(layerBox!.width - canvas!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(layerBox!.height - canvas!.height)).toBeLessThanOrEqual(1);
  expect(before!.x).toBeGreaterThanOrEqual(canvas!.x);
  expect(before!.y).toBeGreaterThanOrEqual(canvas!.y);
  expect(before!.x + before!.width).toBeLessThanOrEqual(canvas!.x + canvas!.width + 1);
  expect(before!.y + before!.height).toBeLessThanOrEqual(canvas!.y + canvas!.height + 1);
  const box = before!;
  const start = rotation === 0 ? [box.x + 1, box.y + box.height / 2]
    : rotation === 90 ? [box.x + box.width / 2, box.y + 1]
    : rotation === 180 ? [box.x + box.width - 1, box.y + box.height / 2]
    : [box.x + box.width / 2, box.y + box.height - 1];
  const end = rotation === 0 ? [box.x + box.width - 1, start[1]]
    : rotation === 90 ? [start[0], box.y + box.height - 1]
    : rotation === 180 ? [box.x + 1, start[1]] : [start[0], box.y + 1];
  await page.mouse.move(start[0], start[1]);
  await page.mouse.down();
  await page.mouse.move(end[0], end[1], { steps: 10 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('Document page 1');
  const original = (await text.elementHandle())!;
  await page.evaluate(async () => {
    const state = (window as any).pdfTextTest;
    const proxy = await state.session.document.getPage(1);
    const stream = proxy.streamTextContent.bind(proxy);
    state.reads = 0;
    proxy.streamTextContent = () => { state.reads++; return stream(); };
  });
  await page.evaluate(() => (window as any).pdfTextTest.session.setScale(1.5));
  await expect.poll(async () => (await text.boundingBox())?.width ?? 0).toBeCloseTo(before!.width * 1.5, 0);
  const painted = page.locator('canvas[data-page-index="0"][data-rendered="true"]');
  await expect(painted).toHaveCount(1);
  await page.evaluate(() => (window as any).pdfTextTest.session.fit('width'));
  await expect(painted).toHaveCount(1);
  const fittedWidth = (await painted.boundingBox())!.width;
  await page.evaluate(() => { (window as any).pdfTextTest.host.style.width = '640px'; });
  await expect.poll(async () => (await painted.boundingBox())?.width ?? Infinity).toBeLessThan(fittedWidth);
  const resized = (await painted.boundingBox())!;
  const reflowed = (await layer.boundingBox())!;
  expect(Math.abs(resized.width - reflowed.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(resized.height - reflowed.height)).toBeLessThanOrEqual(1);
  expect(await text.evaluate((span, original) => ({
    sameNode: span === original,
    selection: window.getSelection()?.toString(),
    reads: (window as any).pdfTextTest.reads
  }), original)).toEqual({ sameNode: true, selection: 'Document page 1', reads: 0 });
  await page.evaluate(() => (window as any).pdfTextTest.session.goToPage(50));
  await expect(page.locator('.pdfv-page-slot[data-page-index="50"] .pdfv-text-layer[data-rendered="true"]')).toHaveText('Document page 51');
  expect(await page.locator('.pdfv-text-layer').count()).toBeLessThanOrEqual(4);
  await expect(page.locator('.pdfv-page-slot[data-page-index="0"] .pdfv-text-layer')).toHaveCount(0);
  expect(await original.evaluate(node => node.isConnected)).toBe(false);
  expect(await page.evaluate(() => (window as any).pdfTextTest.session.getState().warnings)).toEqual([]);
  await page.evaluate(() => (window as any).pdfTextTest.session.destroy());
  await expect(page.locator('.pdfv-text-layer')).toHaveCount(0);
  expect(errors).toEqual([]);
});
