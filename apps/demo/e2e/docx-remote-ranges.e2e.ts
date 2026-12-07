import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { unzipSync, zipSync } from 'fflate';
import { embeddedFontDocument } from '../../../packages/docx/test/fixtures/embedded-font-document';
import { createDistinctDocxImagesFixture, createPagedDocxImagesFixture, createSharedDocxImagesFixture } from '../../../packages/docx/test/fixtures/document.mjs';
import { serveZipFixture } from './zip-range-fixture';

const note = 'DOCX attachment opened on demand';
const heading = 'Chasing the light';
const firstPage = (page: Page) => page.locator('section.docx').first();
const openRemote = (page: Page, url: string, lang = 'en') => page.goto(`./?url=${encodeURIComponent(url)}&lang=${lang}`);

function zipPayloadStart(bytes: Buffer, path: string): number {
  const header = bytes.indexOf(path) - 30;
  expect(bytes.readUInt32LE(header)).toBe(0x04034b50);
  return header + 30 + bytes.readUInt16LE(header + 26) + bytes.readUInt16LE(header + 28);
}

async function rangedDocument(): Promise<Buffer> {
  const original = await readFile('apps/demo/public/samples/filens-aurora-guide.docx');
  return Buffer.from(zipSync({
    'word/embeddings/range-note.txt': Buffer.from(note),
    'word/media/unused.bin': new Uint8Array(4 * 1024 * 1024),
    ...unzipSync(original),
    'word/media/tail.bin': new Uint8Array(128 * 1024),
  }, { level: 0 }));
}

test('shares a remote DOCX index between rendering and lazy attachments', async ({ page }, testInfo) => {
  const bytes = await rangedDocument(), server = await serveZipFixture(bytes, 'docx');
  try {
    const marker = bytes.indexOf(note);
    expect(marker).toBeGreaterThan(0);
    const openedNote = () => server.requests.some(request => request.begin <= marker && request.end > marker);
    await openRemote(page, server.url);
    await expect(firstPage(page)).toContainText(heading);
    await expect.poll(() => firstPage(page).locator('img').first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    const attachments = page.locator('.filens-attachments');
    await expect(attachments).toBeVisible();
    expect(server.requests.filter(request => request.range === 'bytes=0-0')).toHaveLength(1);
    expect(server.requests.filter(request => request.begin > 0 && request.end === bytes.length)).toHaveLength(1);
    expect(openedNote()).toBe(false);
    const startupBytes = server.requests.reduce((total, request) => total + request.sent, 0);
    expect(startupBytes).toBeLessThan(bytes.length / 5);
    await testInfo.attach('DOCX startup transfer', { body: JSON.stringify({ startupBytes, fileBytes: bytes.length }), contentType: 'application/json' });

    await attachments.locator('summary').click();
    await attachments.getByRole('button', { name: 'range-note.txt', exact: true }).click();
    await expect(page.locator('.filens-attachment-preview')).toContainText(note);
    expect(openedNote()).toBe(true);
    expect(server.requests.every(request => request.range)).toBe(true);
    await page.getByRole('button', { name: 'Back to document', exact: true }).click();
    await expect(firstPage(page)).toContainText(heading);
  } finally { await server.close(); }
});

test('opens local DOCX documents using Blob slices', async ({ page }) => {
  const bytes = await rangedDocument();
  await page.addInitScript(size => {
    const reads = { whole: 0, slicedBytes: 0 };
    Object.assign(window, { docxSourceReads: reads });
    const { arrayBuffer, slice } = Blob.prototype;
    Blob.prototype.arrayBuffer = function () {
      if (this.size === size) reads.whole++;
      return arrayBuffer.call(this);
    };
    Blob.prototype.slice = function (...args: Parameters<Blob['slice']>) {
      const part = slice.apply(this, args);
      if (this.size === size) reads.slicedBytes += part.size;
      return part;
    };
  }, bytes.length);
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'sliced.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: bytes
  });
  await expect(firstPage(page)).toContainText(heading);
  await expect(page.locator('.filens-attachments')).toBeVisible();
  const reads = await page.evaluate(() => (window as Window & { docxSourceReads: { whole: number; slicedBytes: number } }).docxSourceReads);
  expect(reads.whole).toBe(0);
  expect(reads.slicedBytes).toBeGreaterThan(0);
  expect(reads.slicedBytes).toBeLessThan(bytes.length / 5);
});

test('cancels a pending DOCX part range on source replacement', async ({ page }) => {
  const bytes = await rangedDocument(), server = await serveZipFixture(bytes, 'docx');
  try {
    const marker = bytes.indexOf(heading);
    expect(marker).toBeGreaterThan(0);
    server.pause(marker);
    const pending = () => server.requests.find(request => request.begin <= marker && request.end > marker);
    await openRemote(page, server.url);
    await expect.poll(() => pending()?.sent).toBe(0);
    await page.getByRole('button', { name: 'CSV', exact: true }).click();
    await expect(page.locator('.xlsxv-grid')).toBeVisible();
    await expect.poll(() => pending()?.cancelled).toBe(true);
    await expect(firstPage(page)).toHaveCount(0);
  } finally { await server.close(); }
});

for (const replace of [false, true]) test(`bounds DOCX image range reads${replace ? ' during source replacement' : ' through completion'}`, async ({ page }) => {
  const count = 8, bytes = Buffer.from(createDistinctDocxImagesFixture(count));
  const offsets = Array.from({ length: count }, (_, i) => zipPayloadStart(bytes, `word/media/image-${i}.png`));
  const server = await serveZipFixture(bytes, 'docx');
  const reads = () => server.requests.filter(request => offsets.includes(request.begin));
  server.pause(...offsets);
  try {
    await openRemote(page, server.url);
    await expect.poll(() => reads().length).toBe(4);
    await expect(firstPage(page)).toContainText('Image 1');
    expect(reads().map(request => request.begin).sort((a, b) => a - b)).toEqual(offsets.slice(0, 4));
    expect(reads().every(request => request.sent === 0)).toBe(true);
    if (replace) {
      await page.getByRole('button', { name: 'CSV', exact: true }).click();
      await expect(page.locator('.xlsxv-grid')).toBeVisible();
      await expect.poll(() => reads().filter(request => request.cancelled).length).toBe(4);
      expect(reads()).toHaveLength(4);
      await expect(firstPage(page)).toHaveCount(0);
    } else {
      server.resume();
      await expect.poll(() => reads().length).toBe(count);
      const images = page.locator('section.docx img');
      await expect(images).toHaveCount(count + 1);
      await expect.poll(() => images.evaluateAll(items => items.map(image => (image as HTMLImageElement).naturalWidth)))
        .toEqual(Array(count + 1).fill(256));
      expect(await images.first().getAttribute('src')).toBe(await images.last().getAttribute('src'));
      expect(reads().map(request => request.begin).sort((a, b) => a - b)).toEqual(offsets);
    }
  } finally { await server.close(); }
});

test('reads a DOCX image once when the header and body use different relationships', async ({ page }) => {
  const bytes = Buffer.from(createSharedDocxImagesFixture());
  const shared = zipPayloadStart(bytes, 'word/media/image-0.png');
  const distinct = zipPayloadStart(bytes, 'word/media/image-2.png');
  const server = await serveZipFixture(bytes, 'docx');
  const readsAt = (offset: number) => server.requests.filter(request => request.begin === offset);
  server.pause(shared);
  try {
    await openRemote(page, server.url);
    const images = firstPage(page).locator('img');
    await expect(images).toHaveCount(5);
    await expect.poll(() => images.nth(3).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(256);
    expect(readsAt(shared).map(request => request.sent)).toEqual([0]);
    server.resume();
    await expect.poll(() => images.evaluateAll(items => items.map(image => (image as HTMLImageElement).naturalWidth)))
      .toEqual(Array(5).fill(256));
    const sources = await images.evaluateAll(items => items.map(image => (image as HTMLImageElement).src));
    expect(sources).toEqual([sources[0], sources[0], sources[0], sources[3], sources[0]]);
    expect(sources[3]).not.toBe(sources[0]);
    expect(readsAt(shared)).toHaveLength(1);
    expect(readsAt(distinct)).toHaveLength(1);
  } finally { await server.close(); }
});

for (const shared of [false, true]) test(`releases saturated DOCX page image reads${shared ? ' except a shared visible image' : ''}`, async ({ page }) => {
  const bytes = Buffer.from(createPagedDocxImagesFixture(true, { grouped: true, shared }));
  const offsets = Array.from({ length: 8 }, (_, i) => zipPayloadStart(bytes, `word/media/image-${i}.png`));
  const server = await serveZipFixture(bytes, 'docx');
  const reads = (index: number) => server.requests.filter(request => request.begin === offsets[index]);
  const pages = page.locator('section.docx');
  const reveal = (index: number) => pages.nth(index).evaluate(element => element.scrollIntoView({ block: 'start' }));
  const pending = [1, 2, 3, 4];
  const cancelled = shared ? pending.slice(1) : pending;
  server.pause(...offsets.slice(1, 6));
  try {
    await page.setViewportSize({ width: 1160, height: 680 });
    await openRemote(page, server.url);
    await expect(page.locator('.pptxv-overlay')).toHaveCount(0);
    await reveal(1);
    await expect.poll(() => pending.map(index => reads(index)[0]?.sent)).toEqual([0, 0, 0, 0]);
    expect(reads(5)).toHaveLength(0);

    await reveal(2);
    await expect.poll(() => cancelled.map(index => reads(index)[0]?.cancelled), { timeout: 2500 }).toEqual(cancelled.map(() => true));
    await expect.poll(() => pages.nth(2).locator('img').first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(256);
    expect(reads(5)).toHaveLength(0);
    if (shared) {
      expect(reads(1).map(request => [request.sent, request.cancelled])).toEqual([[0, false]]);
    }

    server.resume();
    await reveal(1);
    await expect.poll(() => pages.nth(1).locator('img').evaluateAll(items => items.map(item => (item as HTMLImageElement).naturalWidth)))
      .toEqual(Array(5).fill(256));
    expect(cancelled.map(index => reads(index).length)).toEqual(cancelled.map(() => 2));
    expect(reads(1)).toHaveLength(shared ? 1 : 2);
    expect(reads(5)).toHaveLength(1);
  } finally { await server.close(); }
});

test('drops waits for displaced DOCX Blob slices and retries them when returning', async ({ page }) => {
  const bytes = Buffer.from(createPagedDocxImagesFixture(true, { grouped: true }));
  const held = [1, 2, 3, 4].map(index => zipPayloadStart(bytes, `word/media/image-${index}.png`));
  const queued = zipPayloadStart(bytes, 'word/media/image-5.png');
  await page.setViewportSize({ width: 1160, height: 680 });
  await page.addInitScript(({ size, held }) => {
    const offsets: number[] = [], resume: (() => Promise<void>)[] = [];
    Object.assign(window, { docxSliceOffsets: offsets, finishDocxSlices: () => Promise.all(resume.map(task => task())) });
    const slice = Blob.prototype.slice;
    Blob.prototype.slice = function (start = 0, end = this.size, type?: string) {
      const part = slice.call(this, start, end, type);
      if (this.size === size) {
        const first = !offsets.includes(start);
        offsets.push(start);
        if (first && held.includes(start)) {
          const read = part.arrayBuffer.bind(part);
          part.arrayBuffer = () => new Promise(resolve => { resume.push(async () => resolve(await read())); });
        }
      }
      return part;
    };
  }, { size: bytes.length, held });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'page-images.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: bytes });
  const pages = page.locator('section.docx');
  const reveal = (index: number) => pages.nth(index).evaluate(element => element.scrollIntoView({ block: 'start' }));
  const reads = () => page.evaluate(() => (window as Window & { docxSliceOffsets: number[] }).docxSliceOffsets);
  await expect(page.locator('.pptxv-overlay')).toHaveCount(0);
  await reveal(1);
  await expect.poll(async () => (await reads()).filter(offset => held.includes(offset)).length).toBe(4);
  await reveal(2);
  const destination = pages.nth(2).locator('img');
  await expect.poll(() => destination.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(256);
  expect(await reads()).not.toContain(queued);

  await reveal(1);
  const images = pages.nth(1).locator('img');
  await expect.poll(() => images.evaluateAll(items => items.map(item => (item as HTMLImageElement).naturalWidth))).toEqual(Array(5).fill(256));
  const sources = await images.evaluateAll(items => items.map(item => (item as HTMLImageElement).src));
  const completed = await reads();
  expect(held.map(offset => completed.filter(value => value === offset).length)).toEqual([2, 2, 2, 2]);
  expect(completed.filter(offset => offset === queued)).toHaveLength(1);
  await page.evaluate(() => (window as Window & { finishDocxSlices: () => Promise<void[]> }).finishDocxSlices());
  expect(await images.evaluateAll(items => items.map(item => (item as HTMLImageElement).src))).toEqual(sources);
});

test('bounds offscreen DOCX image blobs and reloads images after eviction', async ({ page }) => {
  const count = 12;
  const bytes = Buffer.from(createPagedDocxImagesFixture(true, { count, size: 512 }));
  const firstOffset = zipPayloadStart(bytes, 'word/media/image-0.png');
  const recentOffset = zipPayloadStart(bytes, `word/media/image-${count - 1}.png`);
  const server = await serveZipFixture(bytes, 'docx');
  try {
    await page.setViewportSize({ width: 1160, height: 680 });
    await page.addInitScript(() => {
      const sizes = new Map<string, number>(), { createObjectURL, revokeObjectURL } = URL;
      Object.assign(window, { docxImageSizes: sizes });
      URL.createObjectURL = blob => {
        const url = createObjectURL.call(URL, blob);
        sizes.set(url, blob.size);
        return url;
      };
      URL.revokeObjectURL = url => {
        sizes.delete(url);
        revokeObjectURL.call(URL, url);
      };
    });
    await openRemote(page, server.url);
    const pages = page.locator('section.docx');
    const picture = (index: number) => pages.nth(index).locator('img');
    const reveal = (index: number) => pages.nth(index).evaluate(element => element.scrollIntoView({ block: 'start' }));
    const ready = (index: number) => expect.poll(() => picture(index).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(512);
    const owned = () => page.evaluate(() => [...(window as Window & { docxImageSizes: Map<string, number> }).docxImageSizes]);
    const reads = (offset: number) => server.requests.filter(request => request.begin === offset).length;
    await ready(0);
    const firstUrl = (await picture(0).getAttribute('src'))!;
    for (let index = 1; index < count; index++) {
      await reveal(index);
      await ready(index);
      await expect.poll(() => picture(index - 1).getAttribute('src')).toBeNull();
      const currentUrl = (await picture(index).getAttribute('src'))!;
      const urls = new Map(await owned());
      expect(urls.has(currentUrl)).toBe(true);
      urls.delete(currentUrl);
      expect([...urls.values()].reduce((total, size) => total + size, 0)).toBeLessThanOrEqual(8 * 1024 * 1024);
    }
    expect(new Map(await owned()).has(firstUrl)).toBe(false);
    await expect(picture(0)).toHaveCSS('width', '64px');
    const recentUrl = (await picture(count - 1).getAttribute('src'))!;
    await reveal(count);
    await ready(count);
    const reopenedUrl = (await picture(count).getAttribute('src'))!;
    expect(reopenedUrl).not.toBe(firstUrl);
    expect(reads(firstOffset)).toBe(2);
    await reveal(count - 1);
    await ready(count - 1);
    expect(await picture(count - 1).getAttribute('src')).toBe(recentUrl);
    expect(reads(recentOffset)).toBe(1);
    await reveal(0);
    await ready(0);
    expect(await picture(0).getAttribute('src')).toBe(reopenedUrl);
    expect(reads(firstOffset)).toBe(2);
    await page.getByRole('button', { name: 'CSV', exact: true }).click();
    await expect(page.locator('.xlsxv-grid')).toBeVisible();
    await expect.poll(owned).toHaveLength(0);
  } finally { await server.close(); }
});

for (const [saved, vml] of [[true, false], [false, false], [true, true], [false, true]]) test(
  `reads DOCX ${vml ? 'VML ' : ''}page images as pages enter view (${saved ? 'saved breaks' : 'measured layout'})`, async ({ page }) => {
  const bytes = Buffer.from(createPagedDocxImagesFixture(saved, { vml }));
  const offsets = Array.from({ length: 8 }, (_, i) => zipPayloadStart(bytes, `word/media/image-${i}.png`));
  const server = await serveZipFixture(bytes, 'docx');
  const reads = () => server.requests.filter(request => offsets.includes(request.begin));
  const pages = page.locator('section.docx');
  const image = (index: number) => pages.nth(index).locator(vml ? 'svg image' : 'img');
  const source = vml ? 'href' : 'src';
  const reveal = (index: number) => pages.nth(index).evaluate(element => element.scrollIntoView({ block: 'start' }));
  const width = (index: number) => image(index).evaluate(async element => {
    if (element instanceof HTMLImageElement) return element.naturalWidth;
    const src = element.getAttribute('href');
    if (!src) return 0;
    const decoded = new Image();
    decoded.src = src;
    return decoded.decode().then(() => decoded.naturalWidth, () => 0);
  });
  server.pause(offsets[3]);
  try {
    await page.setViewportSize({ width: 1160, height: 680 });
    await openRemote(page, server.url);
    await expect(pages).toHaveCount(9);
    await expect.poll(() => width(0)).toBe(256);
    const firstUrl = await image(0).getAttribute(source);
    await expect(page.locator('.pptxv-overlay')).toHaveCount(0);
    expect(reads().map(request => request.begin)).toEqual([offsets[0]]);
    await expect(vml ? pages.nth(6).locator('svg') : image(6)).toHaveCSS('width', '64px');
    const pageHeight = await pages.nth(6).evaluate(element => element.getBoundingClientRect().height);

    await reveal(3);
    const held = () => reads().find(request => request.begin === offsets[3]);
    await expect.poll(() => held()?.sent).toBe(0);
    await reveal(6);
    await expect(pages.nth(6).getByText('Image 7', { exact: true })).toBeInViewport();
    await expect.poll(() => width(6)).toBe(256);
    expect(await pages.nth(6).evaluate(element => element.getBoundingClientRect().height)).toBe(pageHeight);
    expect(held()?.sent).toBe(0);
    await expect.poll(() => held()?.cancelled).toBe(true);
    expect(reads().map(request => request.begin)).toEqual([offsets[0], offsets[3], offsets[6]]);

    await reveal(8);
    await expect.poll(() => width(8)).toBe(256);
    expect(await image(8).getAttribute(source)).toBe(firstUrl);
    await expect.poll(() => image(6).getAttribute(source)).toBeNull();
    server.resume();
    await reveal(3);
    await expect.poll(() => width(3)).toBe(256);
    expect(reads().filter(request => request.begin === offsets[3])).toHaveLength(2);
    await page.getByRole('button', { name: 'CSV', exact: true }).click();
    await expect(page.locator('.xlsxv-grid')).toBeVisible();
    await expect(pages).toHaveCount(0);
  } finally { await server.close(); }
});

test('keeps a pending DOCX page image through font relayout at the reading position', async ({ page }) => {
  const bytes = Buffer.from(createPagedDocxImagesFixture(false));
  const held = zipPayloadStart(bytes, 'word/media/image-3.png');
  const skipped = zipPayloadStart(bytes, 'word/media/image-2.png');
  const server = await serveZipFixture(bytes, 'docx');
  const reads = () => server.requests.filter(request => request.begin === held);
  server.pause(held);
  try {
    await page.setViewportSize({ width: 1160, height: 680 });
    await page.goto('./');
    const moduleUrl = (path: string) => new URL(`@fs${resolve(path)}`, page.url()).href;
    await page.evaluate(async ({ zip, docx, url }) => {
      const { openUnencryptedZipArchive } = await import(/* @vite-ignore */ zip);
      const { createDocxPreviewDriver } = await import(/* @vite-ignore */ docx);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0';
      document.body.replaceChildren(host);
      const session = createDocxPreviewDriver().createSession(host);
      Object.assign(window, { fontDocx: session });
      const zipEntries = await openUnencryptedZipArchive(url);
      await session.load(url, { descriptor: { source: url, name: 'paged.docx', extension: 'docx' }, zipEntries });
    }, { zip: moduleUrl('packages/core/src/zip.ts'), docx: moduleUrl('packages/docx/src/index.ts'), url: server.url });
    const fourth = page.locator('section.docx').nth(3);
    await fourth.evaluate(element => element.scrollIntoView({ block: 'start' }));
    await expect.poll(() => reads()[0]?.sent).toBe(0);
    const offset = () => fourth.evaluate(element => element.getBoundingClientRect().top - element.closest('.docxv-preview')!.getBoundingClientRect().top);
    const originalOffset = await offset();
    await page.evaluate(() => (window as any).fontDocx.refreshFonts({ references: [], loaded: [], warnings: [], relayout: true }));
    await expect.poll(offset).toBeCloseTo(originalOffset, 0);
    expect(reads()).toHaveLength(1);
    expect(server.requests.some(request => request.begin === skipped)).toBe(false);
    server.resume();
    await expect.poll(() => fourth.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(256);
    expect(reads()).toHaveLength(1);
  } finally { await server.close(); }
});

test('loads all DOCX images before reporting nonvirtual print readiness', async ({ page }) => {
  const bytes = Buffer.from(createPagedDocxImagesFixture());
  const last = zipPayloadStart(bytes, 'word/media/image-7.png');
  const server = await serveZipFixture(bytes, 'docx');
  server.pause(last);
  try {
    await page.goto('./');
    const moduleUrl = (path: string) => new URL(`@fs${resolve(path)}`, page.url()).href;
    await page.evaluate(async ({ core, docx, url }) => {
      const { createPreviewer } = await import(/* @vite-ignore */ core);
      const { createDocxPreviewDriver } = await import(/* @vite-ignore */ docx);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0';
      document.body.replaceChildren(host);
      const previewer = createPreviewer(host, { virtual: false, drivers: [createDocxPreviewDriver()] });
      Object.assign(window, { printDocx: previewer, printDocxLoad: previewer.preview(url) });
    }, { core: moduleUrl('packages/core/src/index.ts'), docx: moduleUrl('packages/docx/src/index.ts'), url: server.url });
    await expect.poll(() => server.requests.find(request => request.begin === last)?.sent).toBe(0);
    expect(await page.evaluate(() => (window as any).printDocx.getState().loading)).toBe(true);
    server.resume();
    await page.evaluate(() => (window as any).printDocxLoad);
    expect(await page.evaluate(() => (window as any).printDocx.getState())).toMatchObject({ loading: false, capabilities: { print: true } });
    await expect.poll(() => page.locator('section.docx img').evaluateAll(items => items.map(item => (item as HTMLImageElement).naturalWidth)))
      .toEqual(Array(9).fill(256));
  } finally { await server.close(); }
});

test('reuses a full DOCX response when the server ignores ranges', async ({ page }) => {
  const bytes = await rangedDocument(), server = await serveZipFixture(bytes, 'docx', false);
  try {
    await openRemote(page, server.url);
    await expect(firstPage(page)).toContainText(heading);
    await expect(page.locator('.filens-attachments')).toBeVisible();
    expect(server.requests).toMatchObject([{ range: 'bytes=0-0', sent: bytes.length, cancelled: false }]);
  } finally { await server.close(); }
});

test('loads embedded fonts from the remote DOCX index', async ({ page }) => {
  const family = 'FiLens Range Test Face';
  const font = await readFile('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf');
  const entries = unzipSync(await embeddedFontDocument([{ family, bytes: font }]));
  const bytes = Buffer.from(zipSync({
    'word/media/unused.bin': new Uint8Array(2 * 1024 * 1024),
    ...entries,
    'word/media/tail.bin': new Uint8Array(128 * 1024),
  }, { level: 0 }));
  const server = await serveZipFixture(bytes, 'docx');
  try {
    await page.goto('./');
    const moduleUrl = (path: string) => new URL(`@fs${resolve(path)}`, page.url()).href;
    await page.evaluate(async ({ core, docx, url }) => {
      const { createPreviewer } = await import(/* @vite-ignore */ core);
      const { createDocxPreviewDriver } = await import(/* @vite-ignore */ docx);
      const host = document.createElement('div'); document.body.replaceChildren(host);
      const viewer = createPreviewer(host, { drivers: [createDocxPreviewDriver()] });
      (window as any).rangeDocx = viewer;
      await viewer.preview(url);
    }, { core: moduleUrl('packages/core/src/index.ts'), docx: moduleUrl('packages/docx/src/index.ts'), url: server.url });
    await expect(firstPage(page)).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).rangeDocx.getState().fonts))
      .toContainEqual(expect.objectContaining({ fontFamily: family, source: 'embedded', status: 'available' }));
    expect(server.requests.every(request => request.range)).toBe(true);
    expect(server.requests.reduce((sum, request) => sum + request.sent, 0)).toBeLessThan(bytes.length / 3);
  } finally { await server.close(); }
});

test('opens a remote encrypted DOCX through the Office converter after format probing', async ({ page }) => {
  const bytes = await readFile('packages/converter-client/test/fixtures/password/agile.docx');
  const server = await serveZipFixture(bytes, 'docx');
  try {
    await openRemote(page, server.url, 'zh_CN');
    const field = page.getByLabel('文档密码', { exact: true });
    await expect(field).toBeVisible();
    await field.fill('wrong'); await field.press('Enter');
    await expect(page.getByRole('alert')).toContainText('密码不正确，请重试。');
    await field.fill(' filens 密码🔐 '); await field.press('Enter');
    await expect(firstPage(page)).toContainText('Fixture DOCX document');
    expect(server.requests).toMatchObject([{ range: 'bytes=0-0', sent: 1 }, { range: undefined, sent: bytes.length }]);
  } finally { await server.close(); }
});
