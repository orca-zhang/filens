import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { unzipSync, zipSync } from 'fflate';
import { serveZipFixture } from './zip-range-fixture';
import { buildCommentSourcesFixture } from '../../../packages/pptx/test/fixtures/slide-comments';

const pptxType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const note = 'PPTX attachment opened on demand';
const slideText = 'Theme colors, placeholder inheritance and text runs.';
const firstSlide = (page: Page) => page.locator('.pptxv-slide').first();
const navigate = (page: Page, key: string) => page.locator('.pptxv-shell').press(key);
const localOffset = (bytes: Buffer, name: string) => {
  const header = bytes.indexOf(name) - 30;
  expect(bytes.readUInt32LE(header)).toBe(0x04034b50);
  return header + 30 + bytes.readUInt16LE(header + 26) + bytes.readUInt16LE(header + 28);
};

async function rangedDeck(): Promise<Buffer> {
  const original = await readFile('packages/core/fixtures-text-theme.pptx');
  return Buffer.from(zipSync({
    'ppt/embeddings/range-note.txt': Buffer.from(note),
    'ppt/media/unused.bin': new Uint8Array(4 * 1024 * 1024),
    ...unzipSync(original),
    'ppt/media/padding.bin': new Uint8Array(128 * 1024),
  }, { level: 0 }));
}

async function rangedMediaDeck(
  { transition = false, shared = false, imageBytes = 0, outgoingBytes = 0 } = {},
  base?: Uint8Array
): Promise<Buffer> {
  const entries = unzipSync(base ?? await readFile('apps/demo/public/samples/sample-deck.pptx'));
  const decoder = new TextDecoder(), encoder = new TextEncoder();
  const second = decoder.decode(entries['ppt/slides/slide2.xml']);
  const picture = second.match(/<p:pic>[\s\S]+?<\/p:pic>/)![0]
    .replace(/<p:cNvPr id="\d+"/, '<p:cNvPr id="9041"').replace('r:embed="rId2"', 'r:embed="rIdLateImage"');
  const sharedPicture = shared ? picture.replace('id="9041"', 'id="9042"').replace('rIdLateImage', 'rIdSharedImage') : '';
  const third = 'ppt/slides/slide3.xml', relationships = 'ppt/slides/_rels/slide3.xml.rels';
  const last = 'ppt/slides/slide4.xml';
  entries[last] = encoder.encode(decoder.decode(entries[third]).replace('</p:spTree>', picture + sharedPicture + '</p:spTree>'));
  const imageRel = (id: string, name: string) =>
    `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${name}"/>`;
  entries['ppt/slides/_rels/slide4.xml.rels'] = encoder.encode(decoder.decode(entries[relationships]).replace('</Relationships>',
    imageRel('rIdLateImage', 'last-image.png') + (shared ? imageRel('rIdSharedImage', 'image1.png') : '') + '</Relationships>'));
  for (const [path, end, element] of [
    ['ppt/presentation.xml', '</p:sldIdLst>', '<p:sldId id="259" r:id="rIdFinal"/>'],
    ['ppt/_rels/presentation.xml.rels', '</Relationships>', '<Relationship Id="rIdFinal" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide4.xml"/>'],
    ['[Content_Types].xml', '</Types>', '<Override PartName="/ppt/slides/slide4.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>']
  ]) entries[path] = encoder.encode(decoder.decode(entries[path]).replace(end, element + end));
  if (transition) entries['ppt/slides/slide2.xml'] = encoder.encode(second.replace('</p:sld>', '<p:transition spd="slow"><p:fade/></p:transition></p:sld>'));
  const image = await readFile('apps/demo/public/samples/photo-transparency.png');
  const padded = (size: number) => size > image.length ? Buffer.concat([image, Buffer.alloc(size - image.length)]) : image;
  if (outgoingBytes) {
    const slide = 'ppt/slides/slide1.xml', rels = 'ppt/slides/_rels/slide1.xml.rels';
    entries[slide] = encoder.encode(decoder.decode(entries[slide])
      .replace('</p:spTree>', picture.replace('rIdLateImage', 'rIdStartImage') + '</p:spTree>'));
    entries[rels] = encoder.encode(decoder.decode(entries[rels])
      .replace('</Relationships>', imageRel('rIdStartImage', 'start-image.png') + '</Relationships>'));
    entries['ppt/media/start-image.png'] = padded(outgoingBytes);
  }
  return Buffer.from(zipSync({ ...entries, 'ppt/media/image1.png': padded(imageBytes), 'ppt/media/last-image.png': padded(imageBytes),
    'ppt/media/padding.bin': new Uint8Array(128 * 1024) }, { level: 0 }));
}

test('shares the remote PPTX index between slides and lazy attachments', async ({ page }, testInfo) => {
  const bytes = await rangedDeck(), server = await serveZipFixture(bytes, 'pptx');
  try {
    const marker = bytes.indexOf(note);
    expect(marker).toBeGreaterThan(0);
    const openedNote = () => server.requests.some(request => request.begin <= marker && request.end > marker);
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(firstSlide(page)).toContainText(slideText);
    const attachments = page.locator('.filens-attachments');
    await expect(attachments).toBeVisible();
    expect(server.requests.filter(request => request.range === 'bytes=0-0')).toHaveLength(1);
    expect(server.requests.filter(request => request.begin > 0 && request.end === bytes.length)).toHaveLength(1);
    expect(openedNote()).toBe(false);
    const startupBytes = server.requests.reduce((total, request) => total + request.sent, 0);
    expect(startupBytes).toBeLessThan(bytes.length / 8);
    await testInfo.attach('PPTX startup transfer', { body: JSON.stringify({ startupBytes, fileBytes: bytes.length }), contentType: 'application/json' });

    await attachments.locator('summary').click();
    await attachments.getByRole('button', { name: 'range-note.txt', exact: true }).click();
    await expect(page.locator('.filens-attachment-preview')).toContainText(note);
    expect(openedNote()).toBe(true);
    expect(server.requests.every(request => request.range)).toBe(true);
    await page.getByRole('button', { name: 'Back to document', exact: true }).click();
    await expect(firstSlide(page)).toContainText(slideText);
  } finally { await server.close(); }
});

test('opens a local PPTX through Blob slices', async ({ page }) => {
  const bytes = await rangedDeck();
  await page.addInitScript(size => {
    const reads = { whole: 0, slicedBytes: 0 };
    Object.assign(window, { pptxSourceReads: reads });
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
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'sliced.pptx', mimeType: pptxType, buffer: bytes });
  await expect(firstSlide(page)).toContainText(slideText);
  await expect(page.locator('.filens-attachments')).toBeVisible();
  const reads = await page.evaluate(() => (window as Window & { pptxSourceReads?: { whole: number; slicedBytes: number } }).pptxSourceReads!);
  expect(reads.whole).toBe(0);
  expect(reads.slicedBytes).toBeGreaterThan(0);
  expect(reads.slicedBytes).toBeLessThan(bytes.length / 8);
});

test('starts a remote PPTX slide hold after its delayed artwork is ready', async ({ page }) => {
  const entries = unzipSync(await rangedMediaDeck());
  for (const index of [1, 2]) {
    const part = `ppt/slides/slide${index}.xml`;
    entries[part] = new TextEncoder().encode(new TextDecoder().decode(entries[part]).replace('</p:sld>',
      '<p:transition advTm="250"/></p:sld>'));
  }
  const bytes = Buffer.from(zipSync(entries, { level: 0 }));
  const server = await serveZipFixture(bytes, 'pptx');
  const secondImage = localOffset(bytes, 'ppt/media/image1.png');
  server.pause(secondImage);
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install();
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(firstSlide(page)).toBeVisible();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
    await page.getByRole('button', { name: 'Timed playback' }).press('Enter');
    await page.clock.runFor(250);
    const second = page.locator('[data-slide-index="1"] .pptxv-slide-stage');
    const third = page.locator('[data-slide-index="2"] .pptxv-slide-stage');
    await expect(second).toHaveAttribute('aria-busy', 'true');
    await page.clock.runFor(1500);
    await expect(second).toBeInViewport({ ratio: 0.8 });
    await expect(second).toHaveAttribute('aria-busy', 'true');
    server.resume(secondImage);
    await expect(second.locator('.pptxv-slide')).toBeVisible();
    await page.clock.runFor(249);
    await expect(second).toBeInViewport({ ratio: 0.8 });
    await page.clock.runFor(1);
    await expect(third).toBeInViewport({ ratio: 0.8 });
    expect(server.requests.filter(request => request.begin === secondImage && request.sent > 0)).toHaveLength(1);
  } finally { await server.close(); }
});

test('cancels a pending PPTX slide range on source replacement', async ({ page }) => {
  const bytes = await rangedDeck(), server = await serveZipFixture(bytes, 'pptx');
  try {
    const marker = bytes.indexOf(slideText);
    expect(marker).toBeGreaterThan(0);
    server.pause(marker);
    const pending = () => server.requests.find(request => request.begin <= marker && request.end > marker);
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => pending()?.sent).toBe(0);
    await page.getByRole('button', { name: 'CSV', exact: true }).click();
    await expect(page.locator('.xlsxv-grid')).toBeVisible();
    await expect.poll(() => pending()?.cancelled).toBe(true);
    await expect(page.locator('.pptxv-slide')).toHaveCount(0);
  } finally { await server.close(); }
});

test('cancels displaced PPTX media and retries it when returning to the slide', async ({ page }) => {
  const bytes = await rangedMediaDeck(), server = await serveZipFixture(bytes, 'pptx');
  const secondImage = localOffset(bytes, 'ppt/media/image1.png');
  const lastImage = localOffset(bytes, 'ppt/media/last-image.png');
  const reads = (offset: number) => server.requests.filter(request => request.begin === offset);
  const shell = (index: number) => page.locator(`.pptxv-slide-shell[data-slide-index="${index}"]`);
  server.pause(secondImage);
  try {
    await page.setViewportSize({ width: 1160, height: 680 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(shell(0).locator('.pptxv-slide')).toBeVisible();
    expect(reads(secondImage)).toHaveLength(0);
    expect(reads(lastImage)).toHaveLength(0);
    await navigate(page, 'ArrowRight');
    await expect.poll(() => reads(secondImage)[0]?.sent).toBe(0);
    await expect(shell(1).locator('.pptxv-slide-stage')).toHaveAttribute('aria-busy', 'true');

    await navigate(page, 'End');
    await expect.poll(() => shell(3).locator('img.pptxv-image').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    expect(reads(secondImage)[0].sent).toBe(0);
    expect(reads(lastImage)).toHaveLength(1);
    await expect.poll(() => reads(secondImage)[0]?.cancelled, { timeout: 2500 }).toBe(true);
    await navigate(page, 'Home');
    await navigate(page, 'ArrowRight');
    await expect.poll(() => reads(secondImage)[1]?.sent).toBe(0);
    await expect(shell(1).locator('.pptxv-slide-stage')).toHaveAttribute('aria-busy', 'true');
    server.resume(secondImage);
    await expect.poll(() => shell(1).locator('img.pptxv-image').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    expect(reads(secondImage)).toHaveLength(2);
  } finally { await server.close(); }
});

test('keeps one pending PPTX image read shared by the outgoing and incoming slides', async ({ page }) => {
  const bytes = await rangedMediaDeck({ shared: true }), server = await serveZipFixture(bytes, 'pptx');
  const sharedImage = localOffset(bytes, 'ppt/media/image1.png');
  const lastImage = localOffset(bytes, 'ppt/media/last-image.png');
  const reads = (offset: number) => server.requests.filter(request => request.begin === offset);
  const shell = (index: number) => page.locator(`.pptxv-slide-shell[data-slide-index="${index}"]`);
  server.pause(sharedImage, lastImage);
  try {
    await page.setViewportSize({ width: 1160, height: 680 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(firstSlide(page)).toBeVisible();
    await navigate(page, 'ArrowRight');
    await expect.poll(() => reads(sharedImage)[0]?.sent).toBe(0);
    await navigate(page, 'End');
    await expect.poll(() => reads(lastImage)[0]?.sent).toBe(0);
    await expect(shell(1).locator('.pptxv-slide-stage')).toHaveCount(0);
    expect(reads(sharedImage).map(request => [request.sent, request.cancelled])).toEqual([[0, false]]);
    await expect(shell(3).locator('.pptxv-slide-stage')).toHaveAttribute('aria-busy', 'true');
    server.resume();
    await expect.poll(() => shell(3).locator('img.pptxv-image').evaluateAll(items => items.map(item => (item as HTMLImageElement).naturalWidth > 0)))
      .toEqual([true, true]);
    expect(reads(sharedImage)).toHaveLength(1);
  } finally { await server.close(); }
});

test('keeps cross-slide comment navigation and focus while target media is pending', async ({ page }) => {
  const base = await readFile('apps/demo/public/samples/sample-deck.pptx');
  const comments = await buildCommentSourcesFixture(base, 'multiple', 259);
  const bytes = await rangedMediaDeck({}, comments);
  const server = await serveZipFixture(bytes, 'pptx');
  const offset = localOffset(bytes, 'ppt/media/last-image.png');
  const reads = () => server.requests.filter(request => request.begin === offset);
  server.pause(offset);
  try {
    await page.setViewportSize({ width: 1160, height: 680 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install();
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(firstSlide(page)).toBeVisible();
    await navigate(page, 'ArrowRight');
    const panel = page.locator('.pptxv-slide-comments');
    await expect(panel).toBeVisible();
    await panel.locator('summary').press('Enter');
    const locate = panel.locator('.pptxv-comment').filter({ hasText: 'Several drawings' })
      .getByRole('button', { name: 'Locate on slide (3)', exact: true });
    await expect(locate).toBeVisible();
    expect(reads()).toHaveLength(0);
    await locate.press('Enter');
    await expect.poll(() => reads()[0]?.sent).toBe(0);

    const stage = page.locator('.pptxv-slide-shell[data-slide-index="3"] .pptxv-slide-stage');
    await page.clock.runFor(200);
    await expect(stage).toBeFocused();
    await expect(stage).toBeInViewport({ ratio: 0.5 });
    await expect(stage).toHaveAttribute('aria-busy', 'true');
    const pendingStage = await stage.elementHandle();
    expect(reads().map(({ sent, cancelled }) => [sent, cancelled])).toEqual([[0, false]]);

    server.resume(offset);
    await expect(stage.locator('.pptxv-comment-highlight')).toHaveAttribute('data-kind', 'shape');
    await expect.poll(() => stage.locator('img.pptxv-image').evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    await expect(stage).toBeFocused();
    expect(await stage.evaluate((element, pending) => element === pending, pendingStage)).toBe(true);
    expect(reads()).toHaveLength(1);
  } finally { await server.close(); }
});

test('retries a displaced PPTX Blob slice while its original read is still pending', async ({ page }) => {
  const bytes = await rangedMediaDeck();
  const offset = localOffset(bytes, 'ppt/media/image1.png');
  await page.setViewportSize({ width: 1160, height: 680 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(({ size, offset }) => {
    const state = { slices: 0, released: false, release: async () => {} };
    Object.assign(window, { pptxHeldImage: state });
    const slice = Blob.prototype.slice;
    Blob.prototype.slice = function (start = 0, end = this.size, type?: string) {
      const part = slice.call(this, start, end, type);
      if (this.size === size && start === offset && ++state.slices === 1) {
        const read = part.arrayBuffer.bind(part);
        part.arrayBuffer = () => new Promise(resolve => {
          state.release = async () => { resolve(await read()); state.released = true; };
        });
      }
      return part;
    };
  }, { size: bytes.length, offset });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'slide-images.pptx', mimeType: pptxType, buffer: bytes });
  await expect(firstSlide(page)).toBeVisible();
  const shell = (index: number) => page.locator(`.pptxv-slide-shell[data-slide-index="${index}"]`);
  const slices = () => page.evaluate(() => (window as Window & { pptxHeldImage: { slices: number } }).pptxHeldImage.slices);
  await navigate(page, 'ArrowRight');
  await expect.poll(slices).toBe(1);
  await expect(shell(1).locator('.pptxv-slide-stage')).toHaveAttribute('aria-busy', 'true');
  await navigate(page, 'End');
  await expect(shell(1).locator('.pptxv-slide-stage')).toHaveCount(0);
  await expect.poll(() => shell(3).locator('img.pptxv-image').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await navigate(page, 'Home');
  await navigate(page, 'ArrowRight');
  const image = shell(1).locator('img.pptxv-image');
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
  expect(await slices()).toBe(2);
  const src = await image.getAttribute('src');
  expect(await page.evaluate(() => (window as Window & { pptxHeldImage: { released: boolean } }).pptxHeldImage.released)).toBe(false);
  await page.evaluate(() => (window as Window & { pptxHeldImage: { release: () => Promise<void> } }).pptxHeldImage.release());
  expect(await image.getAttribute('src')).toBe(src);
});

test('cancels pending slide media on PPTX replacement', async ({ page }) => {
  const bytes = await rangedMediaDeck(), server = await serveZipFixture(bytes, 'pptx');
  const offset = localOffset(bytes, 'ppt/media/image1.png');
  const pending = () => server.requests.find(request => request.begin === offset);
  server.pause(offset);
  try {
    await page.setViewportSize({ width: 1160, height: 680 });
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(firstSlide(page)).toBeVisible();
    await navigate(page, 'ArrowRight');
    await expect.poll(() => pending()?.sent).toBe(0);
    await page.getByRole('button', { name: 'CSV', exact: true }).click();
    await expect(page.locator('.xlsxv-grid')).toBeVisible();
    await expect.poll(() => pending()?.cancelled).toBe(true);
    await expect(page.locator('.pptxv-slide')).toHaveCount(0);
  } finally { await server.close(); }
});

test('reuses recent offscreen PPTX media and reads evicted images again', async ({ page }) => {
  const bytes = await rangedMediaDeck({ imageBytes: 5 * 1024 * 1024 }), server = await serveZipFixture(bytes, 'pptx');
  const reads = (name: string) => server.requests.filter(request => request.begin === localOffset(bytes, `ppt/media/${name}.png`));
  const shell = (index: number) => page.locator(`.pptxv-slide-shell[data-slide-index="${index}"]`);
  const image = (index: number) => shell(index).locator('img.pptxv-image');
  const decoded = (index: number) => image(index).evaluate((element: HTMLImageElement) => element.naturalWidth);
  try {
    await page.setViewportSize({ width: 1160, height: 680 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(firstSlide(page)).toBeVisible();
    await navigate(page, 'ArrowRight');
    await expect.poll(() => decoded(1)).toBeGreaterThan(0);
    const olderUrl = await image(1).evaluate((element: HTMLImageElement) => element.src);
    await navigate(page, 'End');
    await expect.poll(() => decoded(3)).toBeGreaterThan(0);
    await expect(image(1)).toHaveCount(0);
    const recentUrl = await image(3).evaluate((element: HTMLImageElement) => element.src);
    await navigate(page, 'Home');
    await expect(image(3)).toHaveCount(0);
    const exists = (url: string) => page.evaluate(async url => (await fetch(url).catch(() => undefined))?.ok ?? false, url);
    await expect.poll(() => exists(olderUrl)).toBe(false);
    expect(await exists(recentUrl)).toBe(true);
    await navigate(page, 'End');
    await expect(image(3)).toHaveAttribute('src', recentUrl);
    expect(reads('last-image')).toHaveLength(1);
    await navigate(page, 'Home');
    await navigate(page, 'ArrowRight');
    await expect.poll(() => decoded(1)).toBeGreaterThan(0);
    await expect(image(1)).not.toHaveAttribute('src', olderUrl);
    expect(reads('image1')).toHaveLength(2);
  } finally { await server.close(); }
});

test('starts an authored PPTX transition after the incoming slide media is ready', async ({ page }) => {
  const bytes = await rangedMediaDeck({ transition: true, outgoingBytes: 9 * 1024 * 1024 }), server = await serveZipFixture(bytes, 'pptx');
  const offset = localOffset(bytes, 'ppt/media/image1.png');
  server.pause(offset);
  try {
    await page.setViewportSize({ width: 1160, height: 680 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(firstSlide(page)).toBeVisible();
    const outgoing = firstSlide(page).locator('img.pptxv-image');
    await expect.poll(() => outgoing.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    const outgoingUrl = await outgoing.evaluate((image: HTMLImageElement) => image.src);
    const hasOutgoing = () => page.evaluate(async url => (await fetch(url).catch(() => undefined))?.ok ?? false, outgoingUrl);
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    const layer = page.locator('.pptxv-slide-transition');
    await navigate(page, 'ArrowRight');
    await expect.poll(() => server.requests.find(request => request.begin === offset)?.sent).toBe(0);
    await expect(layer).toHaveCount(0);
    expect(await hasOutgoing()).toBe(true);
    server.resume();
    await expect(layer).toHaveAttribute('data-effect', 'fade');
    await expect(layer.locator('img.pptxv-image')).toHaveAttribute('src', outgoingUrl);
    await expect.poll(() => page.locator('.pptxv-slide-shell[data-slide-index="1"] > .pptxv-slide-stage > .pptxv-slide img.pptxv-image')
      .evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await expect(layer).toHaveCount(0);
    await expect.poll(hasOutgoing).toBe(false);
  } finally { await server.close(); }
});

test('renders PPTX slide content after an interrupted image read and retries on return', async ({ page }) => {
  const bytes = await rangedMediaDeck(), server = await serveZipFixture(bytes, 'pptx');
  const offset = localOffset(bytes, 'ppt/media/image1.png');
  const reads = () => server.requests.filter(request => request.begin === offset);
  const shell = (index: number) => page.locator(`.pptxv-slide-shell[data-slide-index="${index}"]`);
  server.pause(offset);
  try {
    await page.setViewportSize({ width: 1160, height: 680 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(firstSlide(page)).toBeVisible();
    await navigate(page, 'ArrowRight');
    await expect.poll(() => reads()[0]?.sent).toBe(0);
    server.disconnect();
    const scene = shell(1).locator('.pptxv-slide');
    await expect(scene).toBeVisible();
    const image = scene.locator('img.pptxv-image');
    expect(await image.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(0);
    server.resume();
    await navigate(page, 'End');
    await expect(scene).toHaveCount(0);
    await navigate(page, 'Home');
    await navigate(page, 'ArrowRight');
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
    expect(reads()).toHaveLength(2);
  } finally { await server.close(); }
});

test('uses a single full PPTX response when HTTP ranges are unavailable', async ({ page }) => {
  const bytes = await rangedDeck(), server = await serveZipFixture(bytes, 'pptx', false);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(firstSlide(page)).toContainText(slideText);
    await expect(page.locator('.filens-attachments')).toBeVisible();
    expect(server.requests).toMatchObject([{ range: 'bytes=0-0', sent: bytes.length, cancelled: false }]);
  } finally { await server.close(); }
});

test('opens an encrypted remote PPTX through the Office converter after the range probe', async ({ page }) => {
  const bytes = await readFile('packages/converter-client/test/fixtures/password/agile.pptx');
  const server = await serveZipFixture(bytes, 'pptx');
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=zh_CN`);
    const field = page.getByLabel('文档密码', { exact: true });
    await expect(field).toBeVisible();
    await field.fill('wrong'); await field.press('Enter');
    await expect(page.getByRole('alert')).toContainText('密码不正确，请重试。');
    await field.fill(' filens 密码🔐 '); await field.press('Enter');
    await expect(firstSlide(page)).toContainText('Fixture PPTX presentation slide');
    expect(server.requests).toMatchObject([{ range: 'bytes=0-0', sent: 1 }, { range: undefined, sent: bytes.length }]);
  } finally { await server.close(); }
});
