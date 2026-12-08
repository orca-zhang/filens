import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createPdfFixture, createPdfStandardSymbolFixture } from '../../../packages/pdf/test/fixtures/document.mjs';
import { createPdfFontInventoryFixture } from '../../../packages/pdf/test/fixtures/font-inventory.mjs';

const openFixture = async (page: Page, pageCount: number, sourceType: 'file' | 'bytes', dense = false, fixture?: Uint8Array) => {
  const bytes = Buffer.from(fixture ?? createPdfFontInventoryFixture(
    await readFile(resolve('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf')), pageCount, { dense }
  )).toString('base64');
  await page.goto('./');
  if (dense) await page.addStyleTag({ content: '.pdfv-text-layer { display: none }' });
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes, sourceType }) => {
    const { createPdfPreviewDriver } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.id = 'pdf-font-test';
    host.style.cssText = 'position:fixed;inset:0;width:700px;height:550px;background:white';
    document.body.append(host);
    const input = Uint8Array.from(atob(bytes), character => character.charCodeAt(0));
    const name = 'font-inventory.pdf';
    const source = sourceType === 'file' ? new File([input], name, { type: 'application/pdf' }) : input;
    let wholeFileReads = 0;
    if (source instanceof File) {
      const read = source.arrayBuffer.bind(source);
      Object.defineProperty(source, 'arrayBuffer', { value: () => { wholeFileReads++; return read(); } });
    }
    const session = createPdfPreviewDriver().createSession(host, { fit: 'none' });
    const open = () => session.load(source, { descriptor: { source, name, extension: 'pdf' } });
    (window as any).pdfFontTest = { session, open, wholeFileReads: () => wholeFileReads };
    await open();
  }, { moduleUrl, bytes, sourceType });
};

const inventory = (page: Page) => page.evaluate(() => (window as any).pdfFontTest.session.getState().fonts);
const outline = { fontFamily: 'ABCDEF+LiberationSans', embedded: true, source: 'embedded', status: 'available' };
const standard = { fontFamily: 'Helvetica', source: 'unknown', status: 'unknown' };
const glyphPrograms = { fontFamily: 'monospace', embedded: true, source: 'embedded', status: 'available' };

test('loads the two PDF standard symbol fonts on their respective pages and reports fallback provenance', async ({ page }) => {
  const downloads = new Set<string>();
  page.on('request', request => {
    const file = new URL(request.url()).pathname.split('/').at(-1);
    if (file?.endsWith('.pfb')) downloads.add(file);
  });
  await openFixture(page, 9, 'file', false, createPdfStandardSymbolFixture());
  await expect.poll(() => inventory(page)).toMatchObject([standard]);
  expect(downloads.size).toBe(0);
  for (const [index, family, glyphs, file] of [
    [4, 'Symbol', 'αβΩ', 'FoxitSymbol.pfb'], [8, 'ZapfDingbats', '✓✔✗', 'FoxitDingbats.pfb']
  ] as const) {
    await page.evaluate(index => (window as any).pdfFontTest.session.goToPage(index), index);
    const slot = page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(glyphs);
    const canvas = slot.locator('canvas[data-rendered="true"]');
    await expect(canvas).toBeVisible();
    expect(await canvas.evaluate((element: HTMLCanvasElement) => {
      const { data } = element.getContext('2d')!.getImageData(38, 30, 260, 80);
      for (let i = 0; i < data.length; i += 4) if (data[i] < 32) return true;
      return false;
    })).toBe(true);
    await expect.poll(() => inventory(page)).toEqual(expect.arrayContaining([
      expect.objectContaining({ fontFamily: family, source: 'fallback', status: 'substituted' })
    ]));
    const font = (await inventory(page)).find((font: { fontFamily?: string }) => font.fontFamily === family);
    expect(font.embedded).toBeUndefined();
    expect(downloads.has(file)).toBe(true);
    if (index === 4) expect(downloads.size).toBe(1);
  }
  expect([...downloads].sort()).toEqual(['FoxitDingbats.pfb', 'FoxitSymbol.pfb']);
});

test('discovers embedded PDF fonts only as their pages render and clears them on replacement', async ({ page }) => {
  await openFixture(page, 40, 'file');
  await expect.poll(() => inventory(page)).toEqual(expect.arrayContaining([
    expect.objectContaining(standard), expect.objectContaining(glyphPrograms)
  ]));
  expect(await inventory(page)).toHaveLength(2);
  await page.evaluate(() => (window as any).pdfFontTest.session.goToPage(39));
  await expect(page.locator('#pdf-font-test canvas[data-page-index="39"][data-rendered="true"]')).toBeVisible();
  await expect.poll(() => inventory(page)).toEqual(expect.arrayContaining([expect.objectContaining(outline)]));
  expect(await page.evaluate(() => (window as any).pdfFontTest.wholeFileReads())).toBe(0);

  const bytes = Buffer.from(createPdfFixture(1)).toString('base64');
  await page.evaluate(async bytes => {
    const { session } = (window as any).pdfFontTest;
    const source = Uint8Array.from(atob(bytes), character => character.charCodeAt(0));
    await session.load(source, { descriptor: { source, name: 'replacement.pdf', extension: 'pdf' } });
  }, bytes);
  await expect.poll(() => inventory(page)).toMatchObject([standard]);
  await page.evaluate(() => (window as any).pdfFontTest.session.destroy());
  expect(await inventory(page)).toEqual([]);
});

test('recovers embedded PDF fonts from a cached first page without decoding its image again', async ({ page }) => {
  const decoders: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/openjpeg.wasm')) decoders.push(request.url());
  });
  const font = await readFile(resolve('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'));
  await openFixture(page, 1, 'bytes', false, createPdfFontInventoryFixture(font, 1, { jpeg2000: true }));
  const canvas = page.locator('#pdf-font-test canvas[data-rendered="true"]');
  const sample = (x: number, y: number) => canvas.evaluate((element: HTMLCanvasElement, { x, y }) =>
    [...element.getContext('2d')!.getImageData(x * element.width / 600, y * element.height / 800, 1, 1).data], { x, y });
  const pixels = await sample(90, 500);
  const glyph = await sample(40, 100);
  expect(Math.max(...pixels.map((channel, index) => Math.abs(channel - [25, 75, 211, 255][index])))).toBeLessThanOrEqual(10);
  expect(glyph).toEqual([97, 98, 99, 255]);
  expect(decoders).toHaveLength(1);
  await expect.poll(() => inventory(page)).toEqual(expect.arrayContaining([expect.objectContaining(outline)]));
  const first = (await inventory(page)).find((font: { fontFamily?: string }) => font.fontFamily === outline.fontFamily);
  await page.evaluate(() => (window as any).pdfFontTest.open());
  await expect.poll(() => inventory(page)).toEqual(expect.arrayContaining([expect.objectContaining(outline)]));
  const second = (await inventory(page)).find((font: { fontFamily?: string }) => font.fontFamily === outline.fontFamily);
  expect(second.fontId).not.toBe(first.fontId);
  await expect(page.locator('#pdf-font-test .pdfv-text-layer[data-rendered="true"]')).toContainText('EMBEDDED');
  expect(await sample(90, 500)).toEqual(pixels);
  expect(decoders).toHaveLength(1);
  await page.evaluate(() => (window as any).pdfFontTest.session.setScale(0.8));
  await expect(canvas).toHaveAttribute('width', '480');
  await expect.poll(() => decoders.length).toBe(2);
  expect(await sample(40, 100)).toEqual(glyph);
  await page.evaluate(() => (window as any).pdfFontTest.session.destroy());
});

test('discovers painted fonts beyond the PDF selection limit, including on a cache hit', async ({ page }) => {
  await openFixture(page, 1, 'bytes', true);
  const check = async () => {
    const layer = page.locator('#pdf-font-test .pdfv-text-layer[data-rendered="true"]');
    await expect(layer).toBeAttached({ timeout: 15000 });
    expect(await page.evaluate(() => (window as any).pdfFontTest.session.pageSlots.get(0).textLayer.textDivs.length)).toBe(100_001);
    await expect.poll(() => inventory(page)).toEqual(expect.arrayContaining([
      expect.objectContaining(standard), expect.objectContaining(glyphPrograms), expect.objectContaining(outline)
    ]));
    return (await inventory(page)).find((font: { fontFamily: string }) => font.fontFamily === outline.fontFamily).fontId;
  };
  const firstFontId = await check();
  const canvasRenders = await page.evaluate(async () => {
    const { session, open } = (window as any).pdfFontTest;
    const proxy = await session.document.getPage(1);
    const prototype = Object.getPrototypeOf(proxy);
    const render = prototype.render;
    let renders = 0;
    prototype.render = function (...args: unknown[]) { renders++; return render.apply(this, args); };
    await open();
    return renders;
  });
  expect(canvasRenders).toBe(0);
  expect(await check()).not.toBe(firstFontId);
  await page.evaluate(() => (window as any).pdfFontTest.session.destroy());
});
