import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { unzipSync, zipSync } from 'fflate';
import protobuf from 'protobufjs/light.js';
import { createModernNumbersArchive, createNumbersMediaArchive, createWideSparseNumbersArchive, frameIwa } from '../../../packages/iwork/test/fixtures/numbers-archive.mjs';
import { encryptIworkFixture, repackageIworkFixture } from '../../../packages/iwork/test/helpers';
import { serveZipFixture } from './zip-range-fixture';

async function padArchive(file: string): Promise<Buffer> {
  return Buffer.from(zipSync({
    'Unused/padding.bin': new Uint8Array(4 * 1024 * 1024),
    ...unzipSync(await readFile(file)),
    'Unused/tail.bin': new Uint8Array(128 * 1024),
  }, { level: 0 }));
}

const samples = { numbers: 'a.numbers', pages: 'a.pages', key: 'filens-weekend.key' } as const;
const fixture = (format: keyof typeof samples) => padArchive(`apps/demo/public/samples/${samples[format]}`);
const numbersGrid = (page: Page) => page.locator('.xlsxv-grid');
const googleTilePath = 'Index/Tables/Tile-16153.iwa';
const openRemote = (page: Page, url: string, lang = 'en') => page.goto(`./?url=${encodeURIComponent(url)}&lang=${lang}`);
const selectSheet = (page: Page, name: string) =>
  page.locator('.xlsxv-sheet-tabs').getByRole('button', { name, exact: true }).click();

async function numbersMediaFixture() {
  const entries = unzipSync(await createNumbersMediaArchive(3 * 1024 * 1024));
  entries['Unused/tail.bin'] = new Uint8Array(128 * 1024);
  const bytes = Buffer.from(zipSync(entries, { level: 0 }));
  const offsets = ['numbers-first-image', 'numbers-large-image', 'numbers-blank-fill', 'numbers-unreferenced-image']
    .map(marker => bytes.indexOf(marker));
  for (const offset of offsets) expect(offset).toBeGreaterThan(0);
  const server = await serveZipFixture(bytes, 'numbers');
  const readsAt = (offset: number) => server.requests.filter(request => request.begin <= offset && request.end > offset);
  return { bytes, server, offsets, readsAt };
}

function entryStart(bytes: Buffer, name: string): number {
  const header = bytes.indexOf(name) - 30;
  expect(bytes.readUInt32LE(header)).toBe(0x04034b50);
  return header + 30 + bytes.readUInt16LE(header + 26) + bytes.readUInt16LE(header + 28);
}

for (const format of ['numbers', 'pages', 'key'] as const) {
  test(`opens ${format} entries in the worker over HTTP ranges`, async ({ page }, testInfo) => {
    const bytes = await fixture(format), server = await serveZipFixture(bytes, format);
    const googleTile = format === 'numbers' ? entryStart(bytes, googleTilePath) + 512 : -1;
    const googleReads = () => server.requests.filter(({ begin, end }) => begin <= googleTile && googleTile < end);
    if (googleTile >= 0) server.pause(googleTile);
    await page.addInitScript(() => {
      const received: number[] = [];
      Object.assign(window, { iworkArchiveRecordCounts: received });
      const WorkerConstructor = window.Worker;
      window.Worker = new Proxy(WorkerConstructor, {
        construct(target, args) {
          const worker = Reflect.construct(target, args) as Worker;
          worker.addEventListener('message', ({ data }) => {
            if (data.document?.archive) received.push(Object.keys(data.document.archive.records).length);
          });
          return worker;
        }
      });
    });
    try {
      await openRemote(page, server.url);
      await expect(page.locator('.wb-status')).toHaveText('Preview ready');
      await expect(page.locator(format === 'numbers' ? '.xlsxv-grid' : '.iworkv-page-shell').first()).toBeVisible();
      expect(server.requests.filter(request => request.range === 'bytes=0-0')).toHaveLength(1);
      expect(server.requests.every(request => request.range)).toBe(true);
      const startupBytes = server.requests.reduce((total, request) => total + request.sent, 0);
      expect(startupBytes).toBeLessThan(bytes.length / 2);
      await testInfo.attach('iWork startup transfer', { body: JSON.stringify({ format, startupBytes, fileBytes: bytes.length }), contentType: 'application/json' });
      expect(await page.evaluate(() => (window as any).iworkArchiveRecordCounts)).toEqual([0]);
      if (format === 'numbers') {
        expect(googleReads()).toHaveLength(0);
        await selectSheet(page, 'Google');
        await expect.poll(() => googleReads()[0]?.sent).toBe(0);
        server.resume();
        await expect(numbersGrid(page).getByText('useQueue', { exact: true }).first()).toBeVisible();
        expect(googleReads()).toHaveLength(1);
        const requests = server.requests.length;
        await selectSheet(page, 'Combined');
        await selectSheet(page, 'Google');
        await expect(numbersGrid(page).getByText('useQueue', { exact: true }).first()).toBeVisible();
        expect(server.requests).toHaveLength(requests);
      } else {
        const moduleUrl = new URL(`@fs${resolve('packages/iwork/src/index.ts')}`, page.url()).href;
        const opened = await page.evaluate(async ({ moduleUrl, source, format }) => {
          const { createIworkViewer } = await import(/* @vite-ignore */ moduleUrl);
          const host = document.body.appendChild(document.createElement('div'));
          const viewer = createIworkViewer(host, { type: format });
          try {
            await viewer.preview(source);
            const document = viewer.getState().document;
            return document && { kind: document.kind, records: Object.keys(document.archive.records).length };
          } finally { viewer.destroy(); host.remove(); }
        }, { moduleUrl, source: server.url, format });
        expect(opened).toEqual({ kind: format, records: expect.any(Number) });
        expect(opened?.records).toBeGreaterThan(1000);
      }
    } finally { await server.close(); }
  });
}

test('passes a Numbers Blob URL to the worker and opens a later sheet', async ({ page }) => {
  const bytes = await fixture('numbers');
  const server = await serveZipFixture(bytes, 'numbers');
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/iwork/src/viewer/create-iwork-viewer.ts')}`, page.url()).href;
    const forwarded = await page.evaluate(async ({ moduleUrl, fixtureUrl }) => {
      const { createIworkPreviewViewer } = await import(/* @vite-ignore */ moduleUrl);
      const blobUrl = URL.createObjectURL(await (await fetch(fixtureUrl)).blob());
      const host = document.createElement('div');
      host.style.cssText = 'width:1000px;height:700px';
      document.body.replaceChildren(host);
      const viewer = createIworkPreviewViewer(host, { type: 'numbers' }, true);
      window.addEventListener('pagehide', () => { viewer.destroy(); URL.revokeObjectURL(blobUrl); }, { once: true });
      const postMessage = Worker.prototype.postMessage;
      let forwardedUrl = false;
      Worker.prototype.postMessage = function (message, options) {
        if (message.kind === 'document') forwardedUrl = message.source === blobUrl;
        Reflect.apply(postMessage, this, [message, options]);
      };
      try { await viewer.preview(blobUrl); }
      finally { Worker.prototype.postMessage = postMessage; }
      return forwardedUrl;
    }, { moduleUrl, fixtureUrl: server.url });
    expect(forwarded).toBe(true);
    await expect(numbersGrid(page)).toBeVisible();
    await selectSheet(page, 'Google');
    await expect(numbersGrid(page).getByText('useQueue', { exact: true }).first()).toBeVisible();
  } finally { await server.close(); }
});

for (const format of ['pages', 'key'] as const) test(`leaves declared unused ${format} media unread while rendering authored images`, async ({ page }) => {
  const bytes = await fixture(format), server = await serveZipFixture(bytes, format);
  const unused = format === 'pages' ? 'Data/PresetImageFill0-24.jpg' : 'Data/910457886_1434x1669-small-5644.jpeg';
  const used = format === 'pages' ? 'Data/image1-31.png' : 'Data/aurora-portrait-9092.jpg';
  const held = entryStart(bytes, unused) + 1024;
  try {
    server.pause(held);
    await openRemote(page, server.url);
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    expect(server.requests.some(({ begin, end }) => begin <= held && held < end)).toBe(false);
    const shell = page.locator(`.iworkv-page-shell[data-page-index="${format === 'pages' ? 1 : 0}"]`);
    await shell.scrollIntoViewIfNeeded();
    const image = shell.locator('img.pptxv-image').first();
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
    const source = entryStart(bytes, used) + 1024;
    expect(server.requests.some(({ begin, end, sent }) => begin <= source && source < end && sent > 0)).toBe(true);
  } finally { await server.close(); }
});

test('streams past a multi-frame unsupported Numbers record during automatic type detection', async ({ page }) => {
  const entries = unzipSync(await createModernNumbersArchive());
  const frameSize = 64 * 1024, frameCount = 36;
  const info = protobuf.Writer.create().uint32(8).uint32(1000)
    .uint32(18).fork().uint32(8).uint32(65_535).uint32(24).uint32(frameSize * frameCount).ldelim().finish();
  const prefix = protobuf.Writer.create().uint32(info.length).finish();
  const document = Buffer.concat([frameIwa([prefix, info, ...Array.from({ length: frameCount }, () => randomBytes(frameSize))]),
    entries['Index/Document.iwa']]);
  entries['Index/Document.iwa'] = document;
  entries['Unused/tail.bin'] = new Uint8Array(128 * 1024);
  const bytes = Buffer.from(zipSync(entries, { level: 0 })), server = await serveZipFixture(bytes, 'numbers');
  try {
    await openRemote(page, server.url);
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await expect(numbersGrid(page).getByText('Modern text', { exact: true })).toBeVisible();
    const start = entryStart(bytes, 'Index/Document.iwa'), end = start + document.length, rangeSize = 1024 * 1024;
    const documentReads = server.requests.filter(request => request.begin < end && request.end > start);
    expect(documentReads.map(({ begin, end }) => [begin, end])).toEqual([
      [start, start + rangeSize],
      [start + rangeSize, start + 2 * rangeSize],
      [start + 2 * rangeSize, end]
    ]);
  } finally { await server.close(); }
});

test('cancels a wrapped Numbers index range and loads outer media by sheet on reopen', async ({ page }) => {
  const document = await createNumbersMediaArchive(3 * 1024 * 1024);
  const wrapped = await repackageIworkFixture(document, 'Workbook.numbers', true);
  const bytes = Buffer.from(zipSync({ ...unzipSync(wrapped), 'Unused/tail.bin': new Uint8Array(128 * 1024) }, { level: 0 }));
  const index = entryStart(bytes, 'Workbook.numbers/Index.zip');
  const later = bytes.indexOf('numbers-large-image');
  expect(later).toBeGreaterThan(0);
  const server = await serveZipFixture(bytes, 'numbers');
  const readAt = (position: number) => server.requests.find(request => request.begin <= position && request.end > position);
  const picture = () => page.locator('.iworkv-numbers-objects img').first().evaluate((image: HTMLImageElement) => image.naturalWidth);
  server.pause(index);
  try {
    await openRemote(page, server.url);
    await expect.poll(() => readAt(index)?.sent).toBe(0);
    await page.getByRole('button', { name: 'CSV', exact: true }).click();
    await expect(page.locator('.xlsxv-table')).toBeVisible();
    await expect.poll(() => readAt(index)?.cancelled).toBe(true);
    server.resume();

    await openRemote(page, server.url);
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await expect.poll(picture).toBe(32);
    expect(readAt(later)).toBeUndefined();
    await selectSheet(page, 'Pictures');
    await expect.poll(picture).toBe(96);
    expect(readAt(later)?.sent).toBeGreaterThan(0);
    expect(server.requests.every(request => request.range)).toBe(true);
  } finally { await server.close(); }
});

test('loads Numbers media by sheet and releases the archive after sharing an in-flight image', async ({ page }, testInfo) => {
  const { bytes, server, offsets: [first, later, blank, unused], readsAt } = await numbersMediaFixture();
  const pictureWidth = () => page.locator('.iworkv-numbers-objects img').first().evaluate((image: HTMLImageElement) => image.naturalWidth);
  await page.addInitScript(() => {
    const count = { clears: 0 };
    Object.assign(window, { numbersWorkerCommands: count });
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, options) {
      if (message.kind === 'clear') count.clears++;
      Reflect.apply(postMessage, this, [message, options]);
    };
  });
  const clearCount = () => page.evaluate(() => (window as Window & { numbersWorkerCommands: { clears: number } }).numbersWorkerCommands.clears);
  server.pause(later);
  try {
    await openRemote(page, server.url);
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await expect.poll(pictureWidth).toBe(32);
    expect(readsAt(first)).toHaveLength(1);
    for (const offset of [later, blank, unused]) expect(readsAt(offset)).toHaveLength(0);
    const startupBytes = server.requests.reduce((sum, request) => sum + request.sent, 0);
    expect(startupBytes).toBeLessThan(100 * 1024);
    await testInfo.attach('Numbers media transfer', { body: JSON.stringify({ startupBytes, fileBytes: bytes.length }), contentType: 'application/json' });

    const initialClears = await clearCount();
    await selectSheet(page, 'Pictures');
    await expect.poll(() => readsAt(later)[0]?.sent).toBe(0);
    expect(await clearCount()).toBe(initialClears);
    await selectSheet(page, 'Shared picture');
    server.resume();
    await expect.poll(pictureWidth).toBe(96);
    await selectSheet(page, 'Pictures');
    await expect.poll(() => numbersGrid(page).locator('td .pptxv-fill-image').first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(48);
    expect(readsAt(later)).toHaveLength(1);
    expect(readsAt(blank)).toHaveLength(1);
    expect(readsAt(unused)).toHaveLength(0);
    await expect.poll(clearCount).toBe(initialClears + 1);

    const completed = server.requests.length;
    await selectSheet(page, 'Start');
    await expect.poll(pictureWidth).toBe(32);
    await selectSheet(page, 'Shared picture');
    await expect.poll(pictureWidth).toBe(96);
    expect(server.requests).toHaveLength(completed);
  } finally { await server.close(); }
});

test('cancels a pending Numbers media range when replacing the workbook', async ({ page }) => {
  const { server, offsets: [, later], readsAt } = await numbersMediaFixture();
  try {
    server.pause(later);
    await openRemote(page, server.url);
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await selectSheet(page, 'Pictures');
    await expect.poll(() => readsAt(later)[0]?.sent).toBe(0);
    await page.getByRole('button', { name: 'CSV', exact: true }).click();
    await expect(page.locator('.xlsxv-table')).toBeVisible();
    await expect.poll(() => readsAt(later)[0]?.cancelled).toBe(true);
    await expect(page.locator('.iworkv-numbers-stage')).toHaveCount(0);
  } finally { await server.close(); }
});

test('keeps protected Numbers media usable on demand and clears viewer bytes on close', async ({ page }) => {
  const { server, offsets: [, later, blank, unused], readsAt } = await numbersMediaFixture();
  try {
    await page.goto('./?view=preview&lang=en');
    const moduleUrl = new URL(`@fs${resolve('packages/iwork/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { createIworkViewer } = await import(/* @vite-ignore */ moduleUrl) as typeof import('../../../packages/iwork/src');
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px;background:white';
      document.body.replaceChildren(host);
      const viewer = createIworkViewer(host);
      await viewer.preview(source, { sensitive: true });
      const documentModel = viewer.getState().document;
      if (documentModel?.kind !== 'numbers') throw new Error('Could not open the protected workbook.');
      if (!Object.values(documentModel.archive.records).some(record => record.typeName === 'TN.DocumentArchive' && record.value)) {
        throw new Error('The public iWork viewer did not receive the Numbers archive.');
      }
      Object.assign(window, { protectedNumbers: { viewer, media: documentModel.media } });
    }, { moduleUrl, source: server.url });
    const image = page.locator('.iworkv-numbers-objects img').first();
    const width = () => image.evaluate((node: HTMLImageElement) => node.naturalWidth);
    await expect.poll(width).toBe(32);
    for (const offset of [later, blank, unused]) expect(readsAt(offset)).toHaveLength(0);

    await selectSheet(page, 'Pictures');
    await expect.poll(width).toBe(96);
    expect(readsAt(later)).toHaveLength(1);
    expect(readsAt(blank)).toHaveLength(1);
    expect(readsAt(unused)).toHaveLength(0);
    const released = await page.evaluate(() => {
      const { viewer, media } = (window as Window & { protectedNumbers: {
        viewer: { destroy(): void }; media: Record<string, { data: Uint8Array }>;
      } }).protectedNumbers;
      const assets = Object.values(media);
      const live = assets.map(asset => asset.data.some(byte => byte !== 0));
      viewer.destroy();
      return { live, cleared: assets.map(asset => asset.data.every(byte => byte === 0)) };
    });
    expect(released).toEqual({ live: [true, true, true], cleared: [true, true, true] });
  } finally { await server.close(); }
});

test('sends a large Numbers upload to the worker as a Blob', async ({ page }) => {
  const bytes = Buffer.from(zipSync({
    ...unzipSync(await createWideSparseNumbersArchive({ rowCount: 4096, columnCount: 2048, overview: true })),
    'Unused/tail.bin': new Uint8Array(128 * 1024),
  }, { level: 0 }));
  await page.addInitScript(size => {
    const reads = { whole: 0, workerBlobs: 0 };
    Object.assign(window, { iworkSourceReads: reads });
    const arrayBuffer = Blob.prototype.arrayBuffer, postMessage = Worker.prototype.postMessage;
    Blob.prototype.arrayBuffer = function () {
      if (this.size === size) reads.whole++;
      return arrayBuffer.call(this);
    };
    Worker.prototype.postMessage = function (message, options) {
      if (message.kind === 'document' && message.source instanceof Blob && message.source.size === size) reads.workerBlobs++;
      Reflect.apply(postMessage, this, [message, options]);
    };
  }, bytes.length);
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'ranged.numbers', mimeType: 'application/vnd.apple.numbers', buffer: bytes });
  await expect(numbersGrid(page)).toBeVisible();
  expect(await page.evaluate(() => (window as any).iworkSourceReads)).toEqual({ whole: 0, workerBlobs: 1 });
  await selectSheet(page, 'Wide sparse rows');
  const grid = numbersGrid(page);
  await expect(grid.getByText('Row start', { exact: true }).first()).toBeVisible();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = grid.locator('tr[aria-rowindex="4097"] td[aria-colindex="2049"]');
  await expect(last).toHaveText('Legacy edge');
  await expect(last).toBeInViewport();
});

test('reuses the full response when an iWork server ignores the range probe', async ({ page }) => {
  const bytes = await fixture('numbers'), server = await serveZipFixture(bytes, 'numbers', false);
  try {
    await openRemote(page, server.url);
    await expect(numbersGrid(page)).toBeVisible();
    expect(server.requests).toMatchObject([{ range: 'bytes=0-0', sent: bytes.length, cancelled: false }]);
  } finally { await server.close(); }
});

for (const { part, entry } of [
  { part: 'document', entry: 'Index/Document.iwa' },
  { part: 'Numbers sheet tile', entry: googleTilePath }
]) test(`cancels a pending ${part} range when replacing a remote iWork source`, async ({ page }) => {
  const bytes = await fixture('numbers'), server = await serveZipFixture(bytes, 'numbers');
  try {
    const start = entryStart(bytes, entry);
    server.pause(start);
    const pending = () => server.requests.find(request => request.begin <= start && request.end > start);
    await openRemote(page, server.url);
    if (part === 'Numbers sheet tile') {
      await expect(page.locator('.wb-status')).toHaveText('Preview ready');
      expect(pending()).toBeUndefined();
      await selectSheet(page, 'Google');
    }
    await expect.poll(() => pending()?.sent).toBe(0);
    await page.getByRole('button', { name: 'CSV', exact: true }).click();
    await expect(page.locator('.xlsxv-table')).toBeVisible();
    await expect.poll(() => pending()?.cancelled).toBe(true);
    await expect(page.locator('.iworkv-numbers-stage')).toHaveCount(0);
  } finally { await server.close(); }
});

test('retries an interrupted Numbers tile read when reopening its sheet', async ({ page }) => {
  const bytes = await fixture('numbers'), server = await serveZipFixture(bytes, 'numbers');
  const start = entryStart(bytes, googleTilePath) + 512;
  const reads = () => server.requests.filter(({ begin, end }) => begin <= start && start < end);
  server.pause(start);
  try {
    await openRemote(page, server.url);
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await selectSheet(page, 'Google');
    await expect.poll(() => reads().length).toBe(1);
    await expect(numbersGrid(page).getByText('useQueue', { exact: true })).toHaveCount(0);
    server.disconnect();
    await expect(page.locator('.iworkv-root')).toHaveClass(/is-error/);
    await expect(page.locator('.wb-status')).toHaveText('Preview failed');
    server.resume();
    await selectSheet(page, 'Google');
    await expect(numbersGrid(page).getByText('useQueue', { exact: true }).first()).toBeVisible();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    expect(reads()).toMatchObject([{ sent: 0, cancelled: true }, { cancelled: false }]);
  } finally { await server.close(); }
});

test('unlocks a range-loaded iWork package after a Unicode password retry', async ({ page }) => {
  const bytes = await padArchive('packages/iwork/test/fixtures/password/encrypted-non-latin.numbers');
  const server = await serveZipFixture(bytes, 'numbers');
  try {
    await openRemote(page, server.url, 'zh_CN');
    const field = page.getByLabel('文档密码', { exact: true });
    await expect(field).toBeVisible();
    await field.fill('错误密码'); await field.press('Enter');
    await expect(page.getByRole('alert')).toContainText('密码不正确，请重试。');
    await field.fill('秘密'); await field.press('Enter');
    await expect(numbersGrid(page)).toContainText('Decryption');
    expect(server.requests.filter(request => request.range === 'bytes=0-0')).toHaveLength(3);
    expect(server.requests.every(request => request.range)).toBe(true);
    expect(server.requests.reduce((total, request) => total + request.sent, 0)).toBeLessThan(bytes.length / 2);
  } finally { await server.close(); }
});

test('rebuilds later sheets and renders their media after unlocking a Numbers workbook', async ({ page }) => {
  const credential = '测试 密码';
  const bytes = await encryptIworkFixture(await createNumbersMediaArchive(), credential);
  const server = await serveZipFixture(Buffer.from(bytes), 'numbers');
  try {
    await openRemote(page, server.url, 'zh_CN');
    const field = page.getByLabel('文档密码', { exact: true });
    await field.fill(credential);
    await field.press('Enter');
    const image = page.locator('.iworkv-numbers-objects img').first();
    const width = () => image.evaluate((node: HTMLImageElement) => node.naturalWidth);
    await expect.poll(width).toBe(32);
    await selectSheet(page, 'Pictures');
    await expect.poll(width).toBe(96);
    await expect.poll(() => numbersGrid(page).locator('td .pptxv-fill-image').first().evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(48);
  } finally { await server.close(); }
});

test('reports remote iWork HTTP errors from the worker', async ({ page }) => {
  const server = createServer((_request, response) => response.writeHead(404, { 'Access-Control-Allow-Origin': '*' }).end());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const { port } = server.address() as { port: number };
    await openRemote(page, `http://127.0.0.1:${port}/missing.pages?token=hidden`);
    await expect(page.getByRole('alert')).toContainText('Failed to load missing.pages: HTTP 404');
    await expect(page.locator('.wb-status')).toHaveText('Preview failed');
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
