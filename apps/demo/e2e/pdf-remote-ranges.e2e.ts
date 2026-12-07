import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { deflateSync, gzipSync } from 'node:zlib';
import { createPdfFixture } from '../../../packages/pdf/test/fixtures/document.mjs';
import { createPdfPageLabelsFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';
import { createPdfAnnotationGlobalsFixture, createPdfAnnotationRangeFixture, createPdfAttachmentIndexFixture, createPdfAttachmentRangeFixture, createPdfBulkRangeFixture, createPdfConcurrentBulkRangeFixture, createPdfContentArrayRangeFixture, createPdfDenseAnnotationRangeFixture, createPdfDisjointGraphicsStateRangeFixture, createPdfFileAnnotationFixture, createPdfFlatPageRangeFixture, createPdfFormRangeFixture, createPdfInheritedGlyphFontRangeFixture, createPdfLargeContentArrayFixture, createPdfLongPageRangeFixture, createPdfObjectStreamRangeFixture, createPdfPageTreeRangeFixture, createPdfResourcePrefetchFixture, createPdfSearchGStateRangeFixture, createPdfSearchRangeFixture, createPdfSharedColorSpaceRangeFixture, createPdfSharedFontRangeFixture, createPdfSharedFormRangeFixture, createPdfSharedGStateFontRangeFixture, createPdfSharedImageRangeFixture, createPdfSharedPatternRangeFixture, createPdfSharedPropertiesRangeFixture, createPdfSharedShadingRangeFixture, createPdfWideAttachmentIndexFixture, servePdfFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';

const bytes = Buffer.from(createPdfFixture(600, false, 0, undefined, 20));
const canvas = (page: Page, index: number) => page.locator(`canvas.pdfv-page[data-page-index="${index}"][data-rendered="true"]`);
const scrollToPage = (page: Page, index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
  viewport.scrollTop = viewport.scrollHeight * index / 600;
}, index);

for (const [compressed, interruption] of [[false, 'navigation'], [false, 'a failed range'],
  [true, 'navigation'], [true, 'a failed range']] as const) test(`reads only needed ${compressed ? 'Flate' : 'stored'} PDF object stream entries and retries after ${interruption}`, async ({ page }) => {
  const { bytes, offset } = createPdfObjectStreamRangeFixture(compressed, 2, 12, compressed);
  const server = await servePdfFixture(bytes);
  const held = () => server.requests.filter(r => r.partial && r.begin <= offset && offset < r.end);
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((root, index) => {
    root.scrollTop = root.scrollHeight * index / 12;
  }, index);
  const text = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"] .pdfv-text-layer`);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await expect(text(0)).toHaveText('Object stream page 1');
    await go(11);
    await expect(canvas(page, 11)).toBeInViewport();
    await expect(text(11)).toHaveText('Object stream page 12');
    expect(held()).toHaveLength(0);

    await go(5);
    await expect.poll(() => held()[0]?.bytesSent).toBe(0);
    const retry = page.getByRole('button', { name: 'Retry (Page 6)' });
    if (interruption === 'navigation') {
      await go(0);
      await expect(canvas(page, 0)).toBeInViewport();
    } else {
      server.disconnectRange(offset);
      await expect(retry).toBeInViewport();
    }
    await expect.poll(() => held()[0]?.cancelled).toBe(true);
    server.resumeRanges();
    if (interruption === 'navigation') await go(5);
    else await retry.click();
    await expect(canvas(page, 5)).toBeInViewport();
    await expect(text(5)).toHaveText('Object stream page 6');
    expect(held()).toHaveLength(2);
  } finally { await server.close(); }
});

for (const compressed of [true, false]) test(`opens PDF object streams from ${compressed ? 'Flate' : 'a large response without ranges'}`, async ({ page }) => {
  const { bytes } = createPdfObjectStreamRangeFixture(compressed, compressed ? 2 : 18);
  const server = await servePdfFixture(bytes, { ranges: compressed });
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="0"] .pdfv-text-layer')).toHaveText('Object stream page 1');
    await page.locator('.pdfv-preview').evaluate(root => { root.scrollTop = root.scrollHeight; });
    await expect(canvas(page, 11)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="11"] .pdfv-text-layer')).toHaveText('Object stream page 12');
    await page.locator('.pdfv-preview').evaluate(root => { root.scrollTop = root.scrollHeight * 5 / 12; });
    await expect(canvas(page, 5)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-text-layer')).toHaveText('Object stream page 6');
  } finally { await server.close(); }
});

for (const leave of [false, true]) test(`batches disjoint PDF content streams and retries after ${leave ? 'navigation' : 'a failed range'}`, async ({ page }) => {
  const { bytes, offsets, text } = createPdfContentArrayRangeFixture();
  const server = await servePdfFixture(bytes);
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
    viewport.scrollTop = viewport.scrollHeight * index / 12;
  }, index);
  const reads = () => server.requests.filter(({ partial, begin, end }) => partial && offsets.some(offset => begin <= offset && offset < end));
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  server.pauseRanges(offsets);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await go(5);
    const slot = page.locator('.pdfv-page-slot[data-page-index="5"]');
    await expect.poll(() => reads().length, { timeout: 4000 }).toBe(4);
    expect(reads().every(read => read.bytesSent === 0)).toBe(true);
    if (leave) {
      await go(10);
      await expect(canvas(page, 10)).toBeInViewport();
    } else {
      const failed = reads().at(-1)!;
      server.disconnectRange(offsets.find(offset => failed.begin <= offset && offset < failed.end)!);
      await expect(slot.getByRole('button', { name: 'Retry (Page 6)' })).toBeInViewport();
    }
    await expect.poll(() => reads().filter(read => read.cancelled).length).toBe(4);
    expect(reads()).toHaveLength(4);
    server.resumeRanges();
    if (leave) await go(5);
    else await slot.getByRole('button', { name: 'Retry (Page 6)' }).press('Enter');
    await expect(canvas(page, 5)).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"] span[role="presentation"]')).toHaveText(text);
    expect(await canvas(page, 5).evaluate((node: HTMLCanvasElement) => Array.from(node.getContext('2d')!
      .getImageData(Math.floor(node.width * 0.15), Math.floor(node.height * 0.3), 1, 1).data))).toEqual([0, 0, 255, 255]);
    expect(reads().filter(read => read.bytesSent > 0)).toHaveLength(offsets.length);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('cancels an offscreen PDF content array read when search is cleared', async ({ page }) => {
  const { bytes, offsets, text } = createPdfContentArrayRangeFixture();
  const server = await servePdfFixture(bytes);
  const reads = () => server.requests.filter(({ partial, begin, end }) => partial && offsets.some(offset => begin <= offset && offset < end));
  server.pauseRanges(offsets);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    const controls = page.locator('.pdfv-search-controls');
    await controls.locator('summary').click();
    const search = controls.getByRole('searchbox', { name: 'Find in document', exact: true });
    const match = text.at(-1)!;
    await search.fill(match);
    await search.press('Enter');
    await expect.poll(() => reads().length).toBe(4);
    await expect(canvas(page, 5)).toHaveCount(0);
    await search.clear();
    await expect.poll(() => reads().filter(read => read.cancelled).length).toBe(4);
    expect(reads()).toHaveLength(4);
    server.resumeRanges();
    await search.fill(match);
    await search.press('Enter');
    await expect(controls.locator('output')).toHaveText('1 / 1');
    await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-search-match.is-active')).toHaveText(match);
    expect(reads().filter(read => read.bytesSent > 0)).toHaveLength(offsets.length);
  } finally { await server.close(); }
});

test('searches text and paints inline image bytes split across large PDF content streams after cancellation', async ({ page }) => {
  const { bytes, offset, target } = createPdfLargeContentArrayFixture();
  const server = await servePdfFixture(bytes);
  const reads = () => server.requests.filter(({ partial, begin, end }) => partial && begin <= offset && offset < end);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    const controls = page.locator('.pdfv-search-controls');
    await controls.locator('summary').click();
    const search = controls.getByRole('searchbox', { name: 'Find in document', exact: true });
    await search.fill(target);
    await search.press('Enter');
    await expect.poll(() => reads().length).toBe(1);
    expect(reads()[0].bytesSent).toBe(0);
    await search.clear();
    await expect.poll(() => reads()[0].cancelled).toBe(true);
    server.resumeRanges();
    await search.fill(target);
    await search.press('Enter');
    await expect(controls.locator('output')).toHaveText('1 / 1');
    const slot = page.locator('.pdfv-page-slot[data-page-index="5"]');
    await expect(slot.locator('.pdfv-search-match.is-active')).toHaveText(target);
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"] span[role="presentation"]')).toHaveText(target);
    await expect(canvas(page, 5)).toBeInViewport();
    expect(await canvas(page, 5).evaluate((node: HTMLCanvasElement) => Array.from(node.getContext('2d')!
      .getImageData(Math.floor(node.width / 6), Math.floor(node.height * 0.3), 1, 1).data))).toEqual([17, 99, 55, 255]);
    expect(reads().filter(read => read.bytesSent > 0)).toHaveLength(1);
  } finally { await server.close(); }
});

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

for (const formFonts of [undefined, 'direct', 'indirect'] as const) test(`reads only the fonts used by painting and searching a ranged page (${formFonts ?? 'page'})`, async ({ page }) => {
  const { bytes, offset, unusedOffset } = createPdfSharedFontRangeFixture(formFonts);
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  const reads = () => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=zh`);
    const text = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"] .pdfv-text-layer[data-rendered="true"]`);
    await expect(canvas(page, 0)).toBeInViewport();
    await expect(text(0)).toHaveText('Initial font page 1');
    expect(reads()).toHaveLength(0);
    expect(server.requests.reduce((sum, request) => sum + request.bytesSent, 0)).toBeLessThan(512 * 1024);
    await page.locator('.pdfv-search-controls summary').click();
    const input = page.getByRole('searchbox', { name: '在文档中查找', exact: true });
    await input.fill('Galactic Ω');
    await input.press('Enter');
    await expect.poll(() => reads().length).toBe(1);
    expect(reads()[0].bytesSent).toBe(0);
    await input.press('Escape');
    await expect.poll(() => reads()[0].cancelled).toBe(true);
    await expect(canvas(page, 0)).toBeInViewport();
    await page.locator('.pdfv-search-controls summary').click();
    await input.fill('Galactic Ω');
    await input.press('Enter');
    await expect.poll(() => reads().length).toBe(2);
    server.disconnectRange(offset);
    await expect(page.locator('.pdfv-search-controls output')).toHaveAttribute('title', /PDF page 12:/);
    server.resumeRanges();
    await input.press('Enter');
    await expect(page.locator('.pdfv-search-controls output')).toHaveText('1 / 1');
    await expect(canvas(page, 11)).toBeInViewport();
    await expect(text(11)).toHaveText('Galactic Ω');
    await expect(text(11).locator('.pdfv-search-match.is-active')).toHaveText('Galactic Ω');
    expect(reads()).toHaveLength(3);
    if (formFonts) expect(server.requests.some(request => request.partial && request.begin <= unusedOffset && unusedOffset < request.end)).toBe(false);
  } finally { await server.close(); }
});

for (const formFonts of [undefined, 'indirect'] as const) test(`retries a ranged PDF page after its font transfer fails (${formFonts ?? 'page'})`, async ({ page }) => {
  const { bytes, offset } = createPdfSharedFontRangeFixture(formFonts);
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  const reads = () => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await page.locator('.pdfv-preview').evaluate(viewport => { viewport.scrollTop = viewport.scrollHeight; });
    await expect.poll(() => reads().length).toBe(1);
    server.disconnectRange(offset);
    const slot = page.locator('.pdfv-page-slot[data-page-index="11"]');
    const retry = slot.getByRole('button', { name: 'Retry (Page 12)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.click();
    await expect(canvas(page, 11)).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Galactic Ω');
    expect(reads()).toHaveLength(2);
  } finally { await server.close(); }
});

for (const action of ['leave', 'fail'] as const) test(`draws a Type 3 glyph using its inherited font and retries after ${action}`, async ({ page }) => {
  const { bytes, offset, unusedOffset } = createPdfInheritedGlyphFontRangeFixture();
  const server = await servePdfFixture(bytes);
  const reads = (position: number) => server.requests.filter(request => request.partial && request.begin <= position && position < request.end);
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
    viewport.scrollTop = viewport.scrollHeight * index / 12;
  }, index);
  server.pauseRanges([offset, unusedOffset]);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await go(5);
    await expect.poll(() => reads(offset).length).toBe(1);
    expect(reads(offset)[0].bytesSent).toBe(0);
    expect(reads(unusedOffset)).toHaveLength(0);
    const slot = page.locator('.pdfv-page-slot[data-page-index="5"]');
    const retry = slot.getByRole('button', { name: 'Retry (Page 6)' });
    if (action === 'leave') {
      await go(10);
      await expect(canvas(page, 10)).toBeInViewport();
    } else {
      server.disconnectRange(offset);
      await expect(retry).toBeInViewport();
    }
    await expect.poll(() => reads(offset)[0].cancelled).toBe(true);
    server.resumeRanges();
    if (action === 'leave') await go(5);
    else await retry.press('Enter');
    const pageCanvas = canvas(page, 5);
    await expect(pageCanvas).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('A');
    const green = await pageCanvas.evaluate((node: HTMLCanvasElement) => {
      const { data } = node.getContext('2d')!.getImageData(0, 0, node.width, node.height);
      return data.findIndex((red, index) => index % 4 === 0 && red === 0 && data[index + 1] === 255 && data[index + 2] === 0);
    });
    expect(green).toBeGreaterThanOrEqual(0);
    expect(reads(offset)).toHaveLength(2);
    expect(reads(unusedOffset)).toHaveLength(0);
  } finally { await server.close(); }
});

test('keeps a Type 3 glyph font transfer when painting joins a cancelled search', async ({ page }) => {
  const { bytes, offset, unusedOffset } = createPdfInheritedGlyphFontRangeFixture();
  const server = await servePdfFixture(bytes);
  const reads = (position: number) => server.requests.filter(request => request.partial && request.begin <= position && position < request.end);
  server.pauseRanges([offset, unusedOffset]);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    const controls = page.locator('.pdfv-search-controls');
    await controls.locator('summary').click();
    const input = controls.getByRole('searchbox', { name: 'Find in document', exact: true });
    await input.fill('A');
    await input.press('Enter');
    await expect.poll(() => reads(offset).length).toBe(1);
    expect(reads(offset)[0].bytesSent).toBe(0);
    await page.locator('.pdfv-preview').evaluate(viewport => { viewport.scrollTop = viewport.scrollHeight * 5 / 12; });
    const slot = page.locator('.pdfv-page-slot[data-page-index="5"]');
    await expect(slot.locator('canvas.pdfv-page')).toBeAttached();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await input.clear();
    await expect(controls.locator('output')).toHaveText('0 / 0');
    server.resumeRanges();
    await expect(canvas(page, 5)).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('A');
    expect(reads(offset)).toHaveLength(1);
    expect(reads(offset)[0].cancelled).toBe(false);
    expect(reads(unusedOffset)).toHaveLength(0);
  } finally { await server.close(); }
});

test('loads a shared PDF graphics-state mask only when a page paints with it', async ({ page }) => {
  const { bytes, stateOffset, maskOffset, label } = createPdfSearchGStateRangeFixture(true);
  const server = await servePdfFixture(bytes);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  server.pauseRanges(maskOffset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const viewport = page.locator('.pdfv-preview');
    const go = (last: boolean) => viewport.evaluate((element, last) => { element.scrollTop = last ? element.scrollHeight : 0; }, last);
    await expect(canvas(page, 0)).toBeInViewport();
    expect(reads(stateOffset).length).toBeGreaterThan(0);
    expect(reads(maskOffset)).toHaveLength(0);

    await go(true);
    await expect.poll(() => reads(maskOffset)[0]?.bytesSent).toBe(0);
    await go(false);
    await expect.poll(() => reads(maskOffset)[0]?.cancelled).toBe(true);
    await expect(canvas(page, 0)).toBeInViewport();

    await go(true);
    await expect.poll(() => reads(maskOffset)[1]?.bytesSent).toBe(0);
    server.disconnectRange(maskOffset);
    const slot = page.locator('.pdfv-page-slot[data-page-index="11"]');
    const retry = slot.getByRole('button', { name: 'Retry (Page 12)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.click();
    const last = canvas(page, 11);
    await expect(last).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(label);
    const { inside, outside } = await last.evaluate((canvas: HTMLCanvasElement) => {
      const context = canvas.getContext('2d')!;
      const pixel = (x: number) => Array.from(context.getImageData(canvas.width * x, canvas.height * .5, 1, 1).data);
      return { inside: pixel(.24), outside: pixel(.9) };
    });
    expect(outside).toEqual([204, 204, 204, 255]);
    expect([inside[0], inside[3]]).toEqual([230, 255]);
    expect(Math.abs(inside[1] - 102)).toBeLessThanOrEqual(1);
    expect(inside[2]).toBe(inside[1]);
    expect(reads(maskOffset)).toHaveLength(3);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

for (const annotation of [false, true]) test(`reads a shared PDF image only when drawn (${annotation ? 'annotation appearance' : 'page content'})`, async ({ page }) => {
  const { bytes, imageOffset, unusedOffset, label } = createPdfSharedImageRangeFixture(annotation);
  const server = await servePdfFixture(bytes);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const pixel = (index: number) => canvas(page, index).evaluate((image: HTMLCanvasElement) =>
    Array.from(image.getContext('2d')!.getImageData(image.width * .24, image.height * .5, 1, 1).data));
  server.pauseRanges(imageOffset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const viewport = page.locator('.pdfv-preview');
    const go = (last: boolean) => viewport.evaluate((element, last) => { element.scrollTop = last ? element.scrollHeight : 0; }, last);
    await expect(canvas(page, 0)).toBeInViewport();
    if (annotation) expect(await pixel(0)).toEqual([0, 255, 0, 255]);
    expect(reads(imageOffset)).toHaveLength(0);
    expect(reads(unusedOffset)).toHaveLength(0);

    await go(true);
    await expect.poll(() => reads(imageOffset)[0]?.bytesSent).toBe(0);
    await go(false);
    await expect.poll(() => reads(imageOffset)[0]?.cancelled).toBe(true);
    await go(true);
    await expect.poll(() => reads(imageOffset)[1]?.bytesSent).toBe(0);
    server.disconnectRange(imageOffset);
    const slot = page.locator('.pdfv-page-slot[data-page-index="11"]');
    const retry = slot.getByRole('button', { name: 'Retry (Page 12)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.click();
    const last = canvas(page, 11);
    await expect(last).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(label);
    expect(await pixel(11)).toEqual([120, 35, 20, 255]);
    expect(reads(imageOffset)).toHaveLength(3);
    expect(reads(unusedOffset)).toHaveLength(0);
  } finally { await server.close(); }
});

for (const source of ['page properties', 'nested properties', 'form membership'] as const) test(`defers PDF optional-content properties until painting uses them (${source})`, async ({ page }) => {
  const { bytes, label, usedOffset, unusedOffset } = createPdfSharedPropertiesRangeFixture(source !== 'page properties', 0, source === 'form membership');
  const server = await servePdfFixture(bytes);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  server.pauseRanges([usedOffset, unusedOffset]);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const viewport = page.locator('.pdfv-preview');
    const go = (last: boolean) => viewport.evaluate((element, end) => { element.scrollTop = end ? element.scrollHeight : 0; }, last);
    await expect(canvas(page, 0)).toBeInViewport();
    expect(reads(usedOffset)).toHaveLength(0);
    expect(reads(unusedOffset)).toHaveLength(0);
    await page.locator('.pdfv-search-controls summary').click();
    const input = page.getByRole('searchbox', { name: 'Find in document', exact: true });
    await input.fill('Properties page 2');
    await input.press('Enter');
    const output = page.locator('.pdfv-search-controls output');
    await expect(output).toHaveText('1 / 1');
    await expect(output).toHaveAttribute('aria-busy', 'false');
    expect(reads(usedOffset)).toHaveLength(0);
    await input.press('Escape');

    await go(true);
    await expect.poll(() => reads(usedOffset)[0]?.bytesSent).toBe(0);
    await go(false);
    await expect.poll(() => reads(usedOffset)[0]?.cancelled).toBe(true);
    await go(true);
    await expect.poll(() => reads(usedOffset)[1]?.bytesSent).toBe(0);
    server.disconnectRange(usedOffset);
    const slot = page.locator('.pdfv-page-slot[data-page-index="11"]');
    const retry = slot.getByRole('button', { name: 'Retry (Page 12)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.click();
    const last = canvas(page, 11);
    await expect(last).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(label);
    const pixels = await last.evaluate((canvas: HTMLCanvasElement) => [.24, .72].map(x =>
      Array.from(canvas.getContext('2d')!.getImageData(canvas.width * x, canvas.height * .5, 1, 1).data)));
    expect(pixels).toEqual([[255, 0, 0, 255], [255, 255, 255, 255]]);
    expect(reads(usedOffset)).toHaveLength(3);
    expect(reads(unusedOffset)).toHaveLength(0);
  } finally { await server.close(); }
});

test('loads optional-content configuration only for layered pages and retries failed reads', async ({ page }) => {
  const { bytes, groupOffsets, label } = createPdfSharedPropertiesRangeFixture(true, 12);
  const server = await servePdfFixture(bytes);
  const reads = () => server.requests.filter(({ partial, begin, end }) =>
    partial && groupOffsets.some(offset => begin <= offset && offset < end));
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
    viewport.scrollTop = viewport.scrollHeight * index / 12;
  }, index);
  const open = async () => {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
  };
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  server.pauseRanges(groupOffsets);
  try {
    await open();
    expect(reads()).toHaveLength(0);
    await go(11);
    await expect.poll(() => reads().length, { timeout: 3000 }).toBe(4);
    expect(reads().every(request => request.bytesSent === 0)).toBe(true);
    await go(0);
    await expect.poll(() => reads().filter(request => request.cancelled).length).toBe(4);
    await expect(canvas(page, 0)).toBeInViewport();
    await go(11);
    await expect.poll(() => reads().length).toBe(8);
    server.resumeRanges(groupOffsets[0]);
    await expect.poll(() => reads().length).toBe(9);

    await page.locator('.wb-upload input[type=file]').setInputFiles({
      name: 'other.pdf', mimeType: 'application/pdf', buffer: Buffer.from(createPdfFixture(1))
    });
    await expect.poll(() => reads().filter(request => request.cancelled).length).toBe(8);
    await expect(canvas(page, 0)).toBeInViewport();
    expect(reads()).toHaveLength(9);

    server.pauseRanges(groupOffsets);
    await open();
    expect(reads()).toHaveLength(9);
    await go(11);
    await expect.poll(() => reads().length).toBe(13);
    server.disconnectRange(groupOffsets[0]);
    await expect.poll(() => reads().slice(9).filter(request => request.cancelled).length).toBe(4);
    const retry = page.locator('.pdfv-page-slot[data-page-index="11"]').getByRole('button', { name: 'Retry (Page 12)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.press('Enter');
    const last = canvas(page, 11);
    await expect(last).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="11"] .pdfv-text-layer[data-rendered="true"]')).toHaveText(label);
    const pixels = await last.evaluate((image: HTMLCanvasElement) => [.24, .72].map(x =>
      Array.from(image.getContext('2d')!.getImageData(image.width * x, image.height * .5, 1, 1).data)));
    expect(pixels).toEqual([[255, 0, 0, 255], [255, 255, 255, 255]]);
    expect(reads().slice(13)).toHaveLength(groupOffsets.length);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

for (const [openAction, zoom] of [
  [undefined, null], ['array', null], ['named', null],
  [undefined, 1.75], ['array', 1.75], ['named', 2.5]
] as const) test(`opens a PDF at its initial destination before reading first-page geometry (${openAction ?? 'host'}, zoom ${zoom})`, async ({ page }) => {
  const { bytes, offset } = createPdfPageTreeRangeFixture(true, 1, openAction, zoom);
  const scale = Math.min(zoom ?? 1, 2);
  const server = await servePdfFixture(bytes);
  const reads = () => server.requests.filter(({ partial, begin, end }) => partial && begin <= offset && offset < end);
  const canvasAtDestination = canvas(page, 11);
  const slot = page.locator('.pdfv-page-slot[data-page-index="11"]');
  server.pauseRanges(offset);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source, openAction, zoom }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: zoom === null ? 'none' : 'contain', maxScale: 2 });
      Object.assign(window, { destinationPdf: session });
      void session.load(source, { descriptor: { source, name: 'initial-destination.pdf',
        pdfDestination: openAction ? undefined : { destination: [11, { name: 'XYZ' }, 0, 700, zoom] } } });
    }, { moduleUrl, source: server.url, openAction, zoom });
    await expect(canvasAtDestination).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 12');
    expect(reads()).toHaveLength(0);
    const top = await slot.evaluate(node => {
      const viewport = node.closest('.pdfv-preview')!;
      return node.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    });
    expect(Math.round(top)).toBe(-100 * scale);
    await expect(canvasAtDestination).toHaveCSS('width', `${600 * scale}px`);
    expect(await page.evaluate(() => (window as any).destinationPdf.getState())).toMatchObject({ scale, fit: 'none' });

    await page.evaluate(() => (window as any).destinationPdf.goToPage(0));
    await expect.poll(() => reads()[0]?.bytesSent).toBe(0);
    server.resumeRanges();
    await expect(canvas(page, 0)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="0"] .pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 1');
  } finally { await server.close(); }
});

for (const [view, kind, width, height] of [
  ['/Fit', 'page', 1000, 1200],
  ['/FitB', 'page', 1000, 1200],
  ['/FitH 700', 'width', 800, 600],
  ['/FitBH 700', 'width', 800, 600],
  ['/FitV 100', 'height', 500, 900],
  ['/FitBV 100', 'height', 500, 900],
  ['/FitR 100 350 400 550', 'rectangle', 800, 600]
] as const) test(`opens a PDF at its saved ${view.split(' ')[0]} view while page one is unread`, async ({ page }) => {
  const { bytes, offset } = createPdfPageTreeRangeFixture(true, 1, 'named', view);
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source, width, height }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px`;
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      (window as any).destinationPdf = session;
      await session.load(source, { descriptor: { source, name: 'opening-fit.pdf' } });
    }, { moduleUrl, source: server.url, width, height });
    const opened = canvas(page, 11);
    await expect(opened).toBeInViewport();
    const geometry = await opened.evaluate(node => {
      const viewport = node.closest('.pdfv-preview')!;
      const slot = node.closest('.pdfv-page-slot')!;
      return { width: viewport.clientWidth, height: viewport.clientHeight, horizontal: viewport.scrollLeft,
        vertical: viewport.getBoundingClientRect().top - slot.getBoundingClientRect().top,
        pageWidth: parseFloat(getComputedStyle(node).width), pageHeight: parseFloat(getComputedStyle(node).height) };
    });
    const scale = kind === 'rectangle' ? Math.min(geometry.width / 300, geometry.height / 200)
      : kind === 'width' ? geometry.width / 600 : kind === 'height' ? geometry.height / 800
      : Math.min(geometry.width / 600, geometry.height / 800);
    expect(Math.abs(geometry.pageWidth - 600 * scale)).toBeLessThan(1);
    expect(Math.abs(geometry.pageHeight - 800 * scale)).toBeLessThan(1);
    const expectedX = kind === 'rectangle' ? 100 * scale - (geometry.width - 300 * scale) / 2
      : kind === 'height' ? 100 * scale : 0;
    const expectedY = kind === 'rectangle' ? 250 * scale - (geometry.height - 200 * scale) / 2
      : kind === 'width' ? 100 * scale : 0;
    expect(Math.abs(geometry.horizontal - expectedX)).toBeLessThan(2);
    expect(Math.abs(geometry.vertical - expectedY)).toBeLessThan(2);
    expect(await page.evaluate(() => (window as any).destinationPdf.getState())).toMatchObject({ pageIndex: 11, fit: 'none' });
    expect(server.requests.filter(({ partial, begin, end }) => partial && begin <= offset && offset < end)).toHaveLength(0);
  } finally { await server.close(); }
});

test('restores a saved PDF opening fit after retrying the target geometry', async ({ page }) => {
  const { bytes, offset } = createPdfPageTreeRangeFixture(true, 12, 'array', '/FitR 50 150 250 350');
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const held = () => server.requests.find(({ partial, begin, end }) => partial && begin <= offset && offset < end);
    await expect.poll(() => held()?.bytesSent).toBe(0);
    server.disconnectRange(offset);
    const retry = page.getByRole('button', { name: 'Retry (Page 12)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.press('Enter');
    const opened = canvas(page, 11);
    await expect(opened).toBeInViewport();
    const geometry = await opened.evaluate(node => {
      const viewport = node.closest('.pdfv-preview')!;
      return { scale: parseFloat(getComputedStyle(node).height) / 630,
        expected: Math.min(viewport.clientWidth / 200, viewport.clientHeight / 200, 4) };
    });
    expect(Math.abs(geometry.scale - geometry.expected)).toBeLessThan(0.002);
    await expect(retry).toHaveCount(0);
  } finally { await server.close(); }
});

test('restores the saved PDF opening fit when a hidden preview becomes visible', async ({ page }) => {
  const { bytes, offset } = createPdfPageTreeRangeFixture(true, 1, 'array', '/FitR 100 200 300 600');
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px;display:none';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'opening-fit.pdf' } });
      host.style.display = '';
    }, { moduleUrl, source: server.url });
    const opened = canvas(page, 11);
    await expect(opened).toBeInViewport();
    const geometry = await opened.evaluate(node => {
      const viewport = node.closest('.pdfv-preview')!;
      return { scaledRegionHeight: parseFloat(getComputedStyle(node).height) / 2, viewportHeight: viewport.clientHeight };
    });
    expect(Math.abs(geometry.scaledRegionHeight - geometry.viewportHeight)).toBeLessThan(1);
    expect(server.requests.filter(({ partial, begin, end }) => partial && begin <= offset && offset < end)).toHaveLength(0);
  } finally { await server.close(); }
});

for (const interruption of ['replacement', 'range failure'] as const) test(`settles a pending PDF open action after ${interruption}`, async ({ page }) => {
  const { bytes, actionOffset } = createPdfPageTreeRangeFixture(true, 1, 'named');
  const server = await servePdfFixture(bytes);
  const pending = () => server.requests.find(({ partial, begin, end }) => partial && begin <= actionOffset && actionOffset < end);
  server.pauseRanges(actionOffset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(pending).toMatchObject({ bytesSent: 0, cancelled: false });
    if (interruption === 'replacement') {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement is ready.')
      });
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement is ready.');
    } else {
      server.disconnectRange(actionOffset);
      await expect(canvas(page, 0)).toBeInViewport();
      await expect(page.locator('.pdfv-page-slot[data-page-index="0"] .pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 1');
    }
    await expect.poll(() => pending()?.cancelled).toBe(true);
    await expect(canvas(page, 11)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally { await server.close(); }
});

test('jumps to physical PDF pages and saved labels and cancels a pending label lookup', async ({ page }) => {
  const { bytes, offset } = createPdfPageLabelsFixture();
  const server = await servePdfFixture(bytes);
  const requests = () => server.requests.filter(({ partial, begin, end }) => partial && begin <= offset && offset < end);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Show toolbar' }).click();
    const jump = page.getByRole('button', { name: 'Go to page', exact: true });
    await expect(jump).toHaveText('i · 1 / 12');
    const pageNumber = page.getByRole('textbox', { name: 'Page number', exact: true });
    const pageLabel = page.getByRole('textbox', { name: 'Page label', exact: true });
    const byLabel = async (value: string) => {
      await jump.click();
      await page.getByRole('combobox', { name: 'Go to page by' }).selectOption('label');
      await pageLabel.fill(value);
      await pageLabel.press('Enter');
    };
    await jump.press('Enter');
    await expect(pageNumber).toBeFocused();
    await pageNumber.fill('13');
    await pageNumber.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Page not found' })).toBeVisible();
    await pageNumber.fill('11');
    await pageNumber.press('Enter');
    await expect(jump).toBeFocused();
    await expect(jump).toHaveText('附件 · 11 / 12');
    await expect(canvas(page, 10)).toBeInViewport();
    expect(requests()).toHaveLength(0);

    await byLabel('IV');
    await expect.poll(() => requests()[0]?.bytesSent).toBe(0);
    await expect(jump).toHaveText('附件 · 11 / 12');
    await pageLabel.press('Escape');
    await expect(jump).toBeFocused();
    await expect.poll(() => requests()[0]?.cancelled).toBe(true);
    await expect(pageLabel).toHaveCount(0);
    server.resumeRanges();
    await byLabel('IV');
    await expect(jump).toHaveText('IV · 6 / 12');
    await expect(canvas(page, 5)).toBeInViewport();
    await byLabel('aa');
    await expect(jump).toHaveText('aa · 8 / 12');
    await byLabel('附件');
    await expect(jump).toHaveText('附件 · 11 / 12');
    await byLabel('missing');
    await expect(page.getByRole('status').filter({ hasText: 'Page not found' })).toBeVisible();
    await expect(jump).toHaveText('附件 · 11 / 12');
  } finally { await server.close(); }
});

test('shows PDF page labels and cancels a displaced label range while pages stay readable', async ({ page }) => {
  const { bytes, offset, longLabel } = createPdfPageLabelsFixture();
  const server = await servePdfFixture(bytes);
  const requests = () => server.requests.filter(({ partial, begin, end }) => partial && begin <= offset && offset < end);
  const viewport = page.locator('.pdfv-preview');
  const go = (index: number) => viewport.evaluate((root, index) => { root.scrollTop = root.scrollHeight * index / 12; }, index);
  const status = (text: string) => page.getByText(text, { exact: true }).and(page.locator('.pptxv-status'));
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Show toolbar' }).click();
    await expect(status('i · 1 / 12')).toBeVisible();
    expect(requests()).toHaveLength(0);
    await go(2);
    await expect(status('A-7 · 3 / 12')).toBeVisible();
    await go(5);
    await expect(canvas(page, 5)).toBeInViewport();
    await expect(status('6 / 12')).toBeVisible();
    await expect.poll(() => requests()[0]?.bytesSent).toBe(0);
    await go(7);
    await expect(status('aa · 8 / 12')).toBeVisible();
    await expect.poll(() => requests()[0]?.cancelled).toBe(true);
    server.resumeRanges();
    await go(5);
    await expect(status('IV · 6 / 12')).toBeVisible();
    await go(6);
    await expect(status('V · 7 / 12')).toBeVisible();
    await go(9);
    await expect(status('Z · 10 / 12')).toBeVisible();
    await go(10);
    await expect(status('附件 · 11 / 12')).toBeVisible();
    await go(11);
    const last = status(`${longLabel} · 12 / 12`);
    await expect(last.locator('bdi')).toHaveAttribute('title', longLabel);
    expect(await last.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(96);
    await page.getByLabel('Import files', { exact: true }).setInputFiles({
      name: 'replacement.pdf', mimeType: 'application/pdf', buffer: createPdfPageTreeRangeFixture(true, 1).bytes
    });
    await expect(status('1 / 12')).toBeVisible();
  } finally { await server.close(); }
});

test('keeps the toolbar and PDF page size stable when the page label changes', async ({ page }) => {
  const { bytes, longLabel } = createPdfPageLabelsFixture();
  const server = await servePdfFixture(bytes);
  await page.setViewportSize({ width: 980, height: 720 });
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=zh_CN`);
    await page.locator('.wb-toolbar-toggle').click();
    const shell = page.locator('.wb-preview-stage .pptxv-shell');
    const status = shell.locator('.pptxv-status:not(.pptxv-zoom-status)');
    const viewport = shell.locator('.pdfv-preview');
    const geometry = (index: number) => viewport.evaluate((root, index) => {
      const node = root.querySelector<HTMLCanvasElement>(`canvas.pdfv-page[data-page-index="${index}"][data-rendered="true"]`);
      if (!node) return null;
      const toolbar = root.closest('.pptxv-shell')!.querySelector('.pptxv-toolbar')!;
      return {
        width: toolbar.firstElementChild!.getBoundingClientRect().width,
        height: toolbar.getBoundingClientRect().height,
        viewport: root.clientHeight,
        raster: [node.width, node.height]
      };
    }, index);
    await expect(status).toHaveText('i · 1 / 12');
    await expect(canvas(page, 0)).toBeInViewport();
    await expect.poll(() => viewport.evaluate(root => {
      const node = root.querySelector<HTMLCanvasElement>('canvas.pdfv-page[data-page-index="0"][data-rendered="true"]');
      if (!node) return Infinity;
      const fittedHeight = Math.min(800, root.clientHeight, root.clientWidth * 800 / 600);
      return Math.abs(parseFloat(node.style.height) - fittedHeight);
    })).toBeLessThan(1);
    let initial: Awaited<ReturnType<typeof geometry>>;
    await expect.poll(async () => initial = await geometry(0)).not.toBeNull();
    await shell.press('End');
    await expect(status).toHaveText(`${longLabel} · 12 / 12`);
    await expect(canvas(page, 11)).toBeInViewport();
    await expect.poll(() => geometry(11)).toEqual(initial!);
  } finally { await server.close(); }
});

for (const held of [0, 1]) test(`reads endpoint PDF labels with the opposite branch held (${held})`, async ({ page }) => {
  const { bytes, branchOffset, longLabel } = createPdfPageLabelsFixture(held);
  const server = await servePdfFixture(bytes);
  const requests = () => server.requests.filter(({ partial, begin, end }) => partial && begin <= branchOffset && branchOffset < end);
  const shell = page.locator('.wb-preview-stage .pptxv-shell');
  const status = (text: string) => page.getByText(text, { exact: true }).and(page.locator('.pptxv-status'));
  server.pauseRanges(branchOffset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Show toolbar' }).click();
    const endpoint = held === 0 ? 'End' : 'Home';
    const other = held === 0 ? 'Home' : 'End';
    await expect(status(held === 0 ? `${longLabel} · 12 / 12` : 'i · 1 / 12')).toBeVisible();
    expect(requests()).toHaveLength(0);
    await shell.press(other);
    await expect(canvas(page, held === 0 ? 0 : 11)).toBeInViewport();
    await expect.poll(() => requests().at(-1)?.bytesSent).toBe(0);
    await shell.press(endpoint);
    await expect.poll(() => requests().at(-1)?.cancelled).toBe(true);
    await expect(status(held === 0 ? `${longLabel} · 12 / 12` : 'i · 1 / 12')).toBeVisible();
  } finally { await server.close(); }
});

test('retries a failed PDF label range on the same page', async ({ page }) => {
  const { bytes, branchOffset, longLabel } = createPdfPageLabelsFixture(1);
  const server = await servePdfFixture(bytes);
  const requests = () => server.requests.filter(({ partial, begin, end }) => partial && begin <= branchOffset && branchOffset < end);
  const shell = page.locator('.wb-preview-stage .pptxv-shell');
  const status = shell.locator('.pptxv-status:not(.pptxv-zoom-status)');
  server.pauseRanges(branchOffset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Show toolbar' }).click();
    await expect(status).toHaveText('i · 1 / 12');
    await shell.press('End');
    await expect(canvas(page, 11)).toBeInViewport();
    await expect(status).toHaveText('12 / 12');
    await expect.poll(() => requests()[0]?.bytesSent).toBe(0);
    server.disconnectRange(branchOffset);
    await expect.poll(() => requests()[0]?.cancelled).toBe(true);
    await expect(page.locator('.pdfv-page-slot[data-page-index="11"] .pdfv-text-layer')).toHaveText('Page 12');
    await expect(status).toHaveText('12 / 12');
    expect(requests()).toHaveLength(1);
    server.resumeRanges();

    await expect(async () => {
      await shell.press('End');
      await expect(status).toHaveText(`${longLabel} · 12 / 12`, { timeout: 250 });
    }).toPass({ timeout: 5000 });
    expect(requests()).toHaveLength(2);
    expect(server.requests.filter(request => !request.partial)).toHaveLength(1);
    await expect(canvas(page, 11)).toBeInViewport();
  } finally { await server.close(); }
});

test('recovers PDF page labels when a leaf disagrees with its saved limits', async ({ page }) => {
  const { bytes, branchOffset } = createPdfPageLabelsFixture(1, true);
  const server = await servePdfFixture(bytes);
  const requests = () => server.requests.filter(({ partial, begin, end }) => partial && begin <= branchOffset && branchOffset < end);
  server.pauseRanges(branchOffset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Show toolbar' }).click();
    await expect(canvas(page, 0)).toBeInViewport();
    await expect.poll(() => requests()[0]?.bytesSent).toBe(0);
    server.resumeRanges();
    await expect(page.locator('.pptxv-status').getByText('i', { exact: true })).toBeVisible();
  } finally { await server.close(); }
});

test('uses a flat PDF page-label tree while jumping across a large document', async ({ page }) => {
  const pages = 15_000;
  const { bytes } = createPdfFlatPageRangeFixture(pages, false, false, { pages, labelEvery: 2 });
  const server = await servePdfFixture(bytes);
  const shell = page.locator('.wb-preview-stage .pptxv-shell');
  const status = shell.locator('.pptxv-status:not(.pptxv-zoom-status)');
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Show toolbar' }).click();
    await expect(status).toHaveText('R0-1 · 1 / 15000');
    await shell.press('End');
    await expect(status).toHaveText('R14998-2 · 15000 / 15000');
    await expect(canvas(page, pages - 1)).toBeInViewport();
    await expect(shell.locator('.pdfv-text-layer[data-rendered="true"]').last()).toHaveText('Flat page 15000');
    await shell.press('Home');
    await expect(status).toHaveText('R0-1 · 1 / 15000');
    await expect(canvas(page, 0)).toBeInViewport();
    expect(server.requests.filter(request => !request.partial)).toHaveLength(1);
  } finally { await server.close(); }
});

test('retries a failed first-page PDF geometry range without reopening', async ({ page }) => {
  const { bytes, offset } = createPdfPageTreeRangeFixture(true, 1);
  const server = await servePdfFixture(bytes);
  const reads = () => server.requests.filter(({ partial, begin, end }) => partial && begin <= offset && offset < end);
  const grid = page.locator('.pdfv-preview');
  const slot = grid.locator('.pdfv-page-slot[data-page-index="0"]');
  const retry = slot.getByRole('button', { name: 'Retry (Page 1)' });
  const go = (index: number) => grid.evaluate((viewport, index) => {
    viewport.scrollTop = viewport.scrollHeight * index / 12;
  }, index);
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => reads()[0]?.bytesSent).toBe(0);
    server.disconnectRange(offset);
    await expect(retry).toBeInViewport();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(canvas(page, 0)).toHaveCount(0);

    server.resumeRanges();
    await retry.press('Enter');
    await expect(canvas(page, 0)).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 1');
    expect(await canvas(page, 0).evaluate((node: HTMLCanvasElement) => node.height / node.width)).toBeCloseTo(630 / 420, 2);
    expect(reads()).toHaveLength(2);
    expect(server.requests.filter(request => !request.partial)).toHaveLength(1);

    await go(10);
    await expect(canvas(page, 10)).toBeInViewport();
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('retries a failed PDF layer range during the first paint without reopening', async ({ page }) => {
  const { bytes, groupOffsets, label } = createPdfSharedPropertiesRangeFixture(true, 12, false, { layeredPage: 1 });
  const server = await servePdfFixture(bytes);
  const reads = () => server.requests.filter(({ partial, begin, end }) =>
    partial && groupOffsets.some(offset => begin <= offset && offset < end));
  const slot = page.locator('.pdfv-page-slot[data-page-index="0"]');
  const retry = slot.getByRole('button', { name: 'Retry (Page 1)' });
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  server.pauseRanges(groupOffsets);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => reads().length).toBe(4);
    server.disconnectRange(groupOffsets[0]);
    await expect(retry).toBeInViewport();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect.poll(() => reads().filter(request => request.cancelled).length).toBe(4);
    await expect(canvas(page, 0)).toHaveCount(0);

    server.resumeRanges();
    await retry.press('Enter');
    const first = canvas(page, 0);
    await expect(first).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(label);
    const pixels = await first.evaluate((image: HTMLCanvasElement) => [.24, .72].map(x =>
      Array.from(image.getContext('2d')!.getImageData(image.width * x, image.height * .5, 1, 1).data)));
    expect(pixels).toEqual([[255, 0, 0, 255], [255, 255, 255, 255]]);
    expect(server.requests.filter(request => !request.partial)).toHaveLength(1);
    expect(reads()).toHaveLength(4 + groupOffsets.length);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

for (const program of ['tiling pattern', 'Type 3 glyph']) test(`loads PDF optional content inside a ${program}`, async ({ page }) => {
  const { bytes, groupOffsets, label } = createPdfSharedPropertiesRangeFixture(false, 1, false, { nestedProgram: program });
  const server = await servePdfFixture(bytes);
  const [offset] = groupOffsets;
  const reads = () => server.requests.filter(({ partial, begin, end }) => partial && begin <= offset && offset < end);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    expect(reads()).toHaveLength(0);
    await page.locator('.pdfv-preview').evaluate(viewport => { viewport.scrollTop = viewport.scrollHeight; });
    await expect.poll(() => reads()[0]?.bytesSent).toBe(0);
    await expect(canvas(page, 11)).toHaveCount(0);
    server.resumeRanges();
    const last = canvas(page, 11);
    await expect(last).toBeInViewport();
    const pixels = await last.evaluate((image: HTMLCanvasElement) => [.24, .72].map(x =>
      Array.from(image.getContext('2d')!.getImageData(image.width * x, image.height * .5, 1, 1).data)));
    expect(pixels).toEqual([[255, 0, 0, 255], [255, 255, 255, 255]]);
    await expect(page.locator('.pdfv-page-slot[data-page-index="11"] .pdfv-text-layer[data-rendered="true"]')).toContainText(label);
    expect(reads()).toHaveLength(1);
  } finally { await server.close(); }
});

for (const resource of ['shading', 'shading pattern', 'tiling pattern', 'tiling pattern image'] as const) test(`loads only the shared PDF ${resource} selected by a drawing operator`, async ({ page }) => {
  const fixture = resource === 'shading' ? createPdfSharedShadingRangeFixture() : createPdfSharedPatternRangeFixture(resource === 'tiling pattern image');
  const { bytes, unusedOffset, label } = fixture;
  const offset = 'tilingOffset' in fixture
    ? fixture.tileImageOffset ?? (resource === 'tiling pattern' ? fixture.tilingOffset : fixture.shadingOffset)
    : fixture.shadingOffset;
  const server = await servePdfFixture(bytes);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const viewport = page.locator('.pdfv-preview');
    const go = (last: boolean) => viewport.evaluate((element, last) => { element.scrollTop = last ? element.scrollHeight : 0; }, last);
    await expect(canvas(page, 0)).toBeInViewport();
    expect(reads(offset)).toHaveLength(0);
    expect(reads(unusedOffset)).toHaveLength(0);

    await go(true);
    await expect.poll(() => reads(offset)[0]?.bytesSent).toBe(0);
    await go(false);
    await expect.poll(() => reads(offset)[0]?.cancelled).toBe(true);
    await go(true);
    await expect.poll(() => reads(offset)[1]?.bytesSent).toBe(0);
    server.disconnectRange(offset);
    const slot = page.locator('.pdfv-page-slot[data-page-index="11"]');
    const retry = slot.getByRole('button', { name: 'Retry (Page 12)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.click();
    const last = canvas(page, 11);
    await expect(last).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(label);
    const red = [255, 0, 0, 255], blue = [0, 0, 255, 255], green = [0, 255, 0, 255];
    const positions = resource === 'shading' ? [[.16, .5], [.42, .5], [.16, .32], [.42, .32]]
      : [[.16, .5], [.42, .5], [.16, .32], [.16, .72]];
    const pixels = await last.evaluate((canvas: HTMLCanvasElement, positions) => {
      const context = canvas.getContext('2d')!;
      return positions.map(([x, y]) => Array.from(context.getImageData(canvas.width * x, canvas.height * y, 1, 1).data));
    }, positions);
    expect(pixels).toEqual(resource === 'shading' ? [red, blue, red, blue] : [red, blue, green, green]);
    expect(reads(offset)).toHaveLength(3);
    expect(reads(unusedOffset)).toHaveLength(0);
    if ('tileUnusedOffset' in fixture && fixture.tileUnusedOffset !== undefined) expect(reads(fixture.tileUnusedOffset)).toHaveLength(0);
  } finally { await server.close(); }
});

for (const nested of [false, true]) test(`reads a shared PDF Form XObject only when used (nested=${nested})`, async ({ page }) => {
  const { bytes, outerOffset, innerOffset, unusedOffsets, label } = createPdfSharedFormRangeFixture();
  const server = await servePdfFixture(bytes), offset = nested ? innerOffset : outerOffset;
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const viewport = page.locator('.pdfv-preview');
    const go = (last: boolean) => viewport.evaluate((element, last) => { element.scrollTop = last ? element.scrollHeight : 0; }, last);
    await expect(canvas(page, 0)).toBeInViewport();
    for (const target of [outerOffset, innerOffset, ...unusedOffsets]) expect(reads(target)).toHaveLength(0);

    await go(true);
    await expect.poll(() => reads(offset)[0]?.bytesSent).toBe(0);
    await go(false);
    await expect.poll(() => reads(offset)[0]?.cancelled).toBe(true);
    await go(true);
    await expect.poll(() => reads(offset)[1]?.bytesSent).toBe(0);
    server.disconnectRange(offset);
    const slot = page.locator('.pdfv-page-slot[data-page-index="11"]');
    const retry = slot.getByRole('button', { name: 'Retry (Page 12)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.click();
    const last = canvas(page, 11);
    await expect(last).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(label);
    const pixel = await last.evaluate((canvas: HTMLCanvasElement) =>
      Array.from(canvas.getContext('2d')!.getImageData(canvas.width * .24, canvas.height * .5, 1, 1).data));
    expect(pixel).toEqual([204, 0, 0, 255]);
    await expect.poll(() => reads(offset).filter(request => request.bytesSent > 0).length).toBe(1);
    for (const target of unusedOffsets) expect(reads(target)).toHaveLength(0);
  } finally { await server.close(); }
});

test('paints and searches a ranged PDF with held Form XObject metadata', async ({ page }) => {
  const { bytes, label, metadataOffsets } = createPdfSharedFormRangeFixture(true);
  const server = await servePdfFixture(bytes);
  server.pauseRanges(metadataOffsets);
  const metadataReads = () => server.requests.filter(request => request.partial
    && metadataOffsets.some(offset => request.begin <= offset && offset < request.end));
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    expect(metadataReads()).toHaveLength(0);

    await page.locator('.pdfv-search-controls summary').click();
    const input = page.getByRole('searchbox', { name: 'Find in document', exact: true });
    await input.fill(label);
    await input.press('Enter');
    await expect(page.locator('.pdfv-search-controls output')).toHaveText('1 / 1');
    const last = canvas(page, 11);
    await expect(last).toBeInViewport();
    await expect(page.locator('.pdfv-search-match.is-active')).toHaveText(label);
    const pixel = await last.evaluate((canvas: HTMLCanvasElement) =>
      Array.from(canvas.getContext('2d')!.getImageData(canvas.width * .24, canvas.height * .5, 1, 1).data));
    expect(pixel).toEqual([204, 0, 0, 255]);
    expect(metadataReads()).toHaveLength(0);
  } finally { await server.close(); }
});

for (const nested of [false, true]) test(`reads the selected PDF graphics-state font (nested=${nested})`, async ({ page }) => {
  const { bytes, offset, unusedOffset, label } = createPdfSharedGStateFontRangeFixture(nested);
  const server = await servePdfFixture(bytes);
  const reads = (target: number) => server.requests.filter(request => request.partial && request.begin <= target && target < request.end);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const viewport = page.locator('.pdfv-preview');
    const go = (last: boolean) => viewport.evaluate((element, last) => { element.scrollTop = last ? element.scrollHeight : 0; }, last);
    await expect(canvas(page, 0)).toBeInViewport();
    expect(reads(offset)).toHaveLength(0);
    expect(reads(unusedOffset)).toHaveLength(0);

    await go(true);
    await expect.poll(() => reads(offset)[0]?.bytesSent).toBe(0);
    await go(false);
    await expect.poll(() => reads(offset)[0]?.cancelled).toBe(true);
    await go(true);
    await expect.poll(() => reads(offset)[1]?.bytesSent).toBe(0);
    server.disconnectRange(offset);
    const slot = page.locator('.pdfv-page-slot[data-page-index="11"]');
    const retry = slot.getByRole('button', { name: 'Retry (Page 12)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.click();
    const last = canvas(page, 11);
    await expect(last).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(label);
    const pixel = await last.evaluate((canvas: HTMLCanvasElement) =>
      Array.from(canvas.getContext('2d')!.getImageData(canvas.width * .24, canvas.height * .5, 1, 1).data));
    expect(pixel).toEqual([204, 102, 102, 255]);
    await expect.poll(() => reads(offset).filter(request => request.bytesSent > 0).length).toBe(1);
    expect(reads(unusedOffset)).toHaveLength(0);
  } finally { await server.close(); }
});

for (const use of ['path', 'shading', 'pattern', 'inline', 'large-inline', 'shading-alias', 'pattern-alias'] as const) test(`loads only the PDF color space used by ${use}`, async ({ page }) => {
  const { bytes, offset, unusedOffset, label } = createPdfSharedColorSpaceRangeFixture(use);
  const server = await servePdfFixture(bytes);
  const reads = (target: number) => server.requests.filter(request => request.partial && request.begin <= target && target < request.end);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const viewport = page.locator('.pdfv-preview');
    const go = (last: boolean) => viewport.evaluate((element, last) => { element.scrollTop = last ? element.scrollHeight : 0; }, last);
    await expect(canvas(page, 0)).toBeInViewport();
    expect(reads(offset)).toHaveLength(0);
    expect(reads(unusedOffset)).toHaveLength(0);

    await go(true);
    await expect.poll(() => reads(offset)[0]?.bytesSent).toBe(0);
    await go(false);
    await expect.poll(() => reads(offset)[0]?.cancelled).toBe(true);
    await go(true);
    await expect.poll(() => reads(offset)[1]?.bytesSent).toBe(0);
    server.disconnectRange(offset);
    const slot = page.locator('.pdfv-page-slot[data-page-index="11"]');
    const retry = slot.getByRole('button', { name: 'Retry (Page 12)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.click();
    const last = canvas(page, 11);
    await expect(last).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(label);
    const pixel = await last.evaluate((element: HTMLCanvasElement) =>
      Array.from(element.getContext('2d')!.getImageData(element.width * .24, element.height * .5, 1, 1).data));
    expect(pixel).toEqual([255, 0, 0, 255]);
    await expect.poll(() => reads(offset).filter(request => request.bytesSent > 0).length).toBe(1);
    expect(reads(unusedOffset)).toHaveLength(0);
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

for (const [part, interruption] of [
  ['dictionary', 'navigation'], ['dictionary', 'paint failure'], ['dictionary', 'query failure'],
  ['resources', 'navigation'], ['resources', 'paint failure']
]) test(`bounds concurrent PDF annotation ${part} ranges after ${interruption}`, async ({ page }) => {
  const { bytes, offsets } = createPdfDenseAnnotationRangeFixture(part);
  const server = await servePdfFixture(bytes);
  const prefix = interruption === 'navigation' ? 0 : 1;
  server.pauseRanges(offsets, prefix);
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
    const labels = () => page.evaluate(async () => (await (await (window as any).annotationPdf.document.getPage(6))
      .getAnnotations({ intent: 'display' })).map((annotation: { contentsObj: { str: string } }) => annotation.contentsObj.str));
    const started = () => page.evaluate(() => (window as any).annotationRangeProbe.started);
    const ranges = () => server.requests.filter(request => request.partial && offsets.some(offset => request.begin <= offset && offset < request.end));
    expect(await started()).toBe(0);
    const pendingQuery = interruption === 'query failure' ? labels().then(() => 'resolved', () => 'rejected') : undefined;
    if (!pendingQuery) await go(5);
    await expect.poll(started).toBeGreaterThanOrEqual(8);
    await expect.poll(() => ranges()[0]?.bytesSent).toBe(prefix);
    const retry = page.locator('.pdfv-page-slot[data-page-index="5"]').getByRole('button', { name: 'Retry (Page 6)' });
    if (interruption !== 'navigation') {
      const failed = ranges()[0];
      const offset = offsets.find(offset => failed.begin <= offset && offset < failed.end)!;
      server.disconnectRange(offset);
      if (pendingQuery) expect(await pendingQuery).toBe('rejected');
      else await expect(retry).toBeInViewport();
    } else {
      await go(10);
      await expect(canvas(page, 10)).toBeInViewport();
    }
    await expect.poll(() => ranges().every(request => request.cancelled)).toBe(true);
    expect(await started()).toBe(8);
    server.resumeRanges();
    const expected = Array.from({ length: 20 }, (_, index) => `Mark ${index}`);
    if (pendingQuery) expect(await labels()).toEqual(expected);
    if (interruption === 'paint failure') await retry.press('Enter');
    else await go(5);
    await expect(canvas(page, 5)).toBeInViewport();
    expect(await canvas(page, 5).evaluate((canvas: HTMLCanvasElement) =>
      Array.from(canvas.getContext('2d')!.getImageData(canvas.width * .15, canvas.height * .25, 1, 1).data))).toEqual([0, 0, 255, 255]);
    expect(await labels()).toEqual(expected);
    expect(ranges().filter(request => !request.cancelled && request.bytesSent > prefix)).toHaveLength(20);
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

for (const action of ['navigation', 'close'] as const) test(`settles a pending PDF operator list on ${action}`, async ({ page }) => {
  const { bytes, offset, match } = createPdfSearchRangeFixture();
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  const requests = () => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const slot = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host);
      await session.load(source, { descriptor: { source, name: 'operator-list.pdf' } });
      const pdf = (session as any).document;
      const proxy = await pdf.getPage(6);
      const state = { session, proxy, pdf, result: 'pending' };
      Object.assign(window, { operatorListPdf: state });
      void proxy.getOperatorList({ annotationMode: 0 }).then(
        () => { state.result = 'completed'; }, (error: Error) => { state.result = error.name; });
      session.goToPage(5);
    }, { moduleUrl, source: server.url });
    await expect.poll(() => requests()[0]?.bytesSent).toBe(0);
    await expect(slot(5).locator('canvas')).toHaveCount(1);
    const state = () => page.evaluate(() => (window as any).operatorListPdf.result);
    expect(await state()).toBe('pending');
    const visit = (index: number) => page.evaluate(index => (window as any).operatorListPdf.session.goToPage(index), index);
    if (action === 'navigation') {
      await visit(10);
      await expect(canvas(page, 10)).toBeInViewport();
    } else await page.evaluate(() => (window as any).operatorListPdf.session.destroy());
    await expect(slot(5)).toHaveCount(0);
    await expect.poll(() => requests()[0]?.cancelled).toBe(true);
    await expect.poll(state, { timeout: 2000 }).toBe('AbortException');
    expect(errors).toEqual([]);
    if (action === 'close') return;

    server.resumeRanges();
    await visit(5);
    await expect(slot(5).locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(match);
    expect(await page.evaluate(async () => {
      const { pdf, proxy } = (window as any).operatorListPdf;
      const next = await pdf.getPage(6);
      return next !== proxy && (await next.getOperatorList({ annotationMode: 0 })).lastChunk;
    })).toBe(true);
    expect(requests()).toHaveLength(2);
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

test('releases unused PDF ranges when a different part of a full read fails', async ({ page }) => {
  const { bytes, firstOffset, offset, lastOffset } = createPdfSearchRangeFixture(false, { disjoint: true });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const server = await servePdfFixture(bytes);
  const ranges = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'disjoint-download.pdf' } });
      const pdf = (session as any).document;
      await Promise.all([pdf.getPage(4), pdf.getPage(7)]);
      const probe = {
        session,
        result: undefined as { sha256?: string; error?: string } | undefined,
        readAll() {
          probe.result = undefined;
          void pdf.getData().then(async (data: Uint8Array<ArrayBuffer>) => {
            const hash = await crypto.subtle.digest('SHA-256', data);
            probe.result = { sha256: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('') };
          }, (error: Error) => { probe.result = { error: error.message }; });
        }
      };
      Object.assign(window, { disjointPdfRead: probe });
    }, { moduleUrl, source: server.url });
    const go = (index: number) => page.evaluate(index => (window as any).disjointPdfRead.session.goToPage(index), index);
    const readAll = () => page.evaluate(() => (window as any).disjointPdfRead.readAll());
    const result = () => page.evaluate(() => (window as any).disjointPdfRead.result);
    await expect(canvas(page, 0)).toBeInViewport();
    expect([ranges(firstOffset).length, ranges(offset).length, ranges(lastOffset).length]).toEqual([0, 0, 0]);

    server.pauseRanges([firstOffset, offset, lastOffset], 1024);
    await go(8);
    await expect.poll(() => ranges(lastOffset)[0]?.bytesSent).toBe(1024);
    await readAll();
    await expect.poll(() => [ranges(firstOffset)[0]?.bytesSent, ranges(offset)[0]?.bytesSent]).toEqual([1024, 1024]);
    expect(ranges(firstOffset)[0].end).toBeLessThan(ranges(offset)[0].begin);
    expect(ranges(offset)[0].end).toBeLessThan(ranges(lastOffset)[0].begin);
    server.disconnectRange(firstOffset);
    await expect.poll(result).toMatchObject({ error: expect.any(String) });
    await expect.poll(() => ranges(offset)[0]?.cancelled).toBe(true);
    expect(ranges(lastOffset)).toEqual([expect.objectContaining({ bytesSent: 1024, cancelled: false })]);

    server.resumeRanges(lastOffset);
    await expect(canvas(page, 8)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="8"] .pdfv-text-layer[data-rendered="true"]')).toHaveText('Document page 9');
    server.resumeRanges();
    await readAll();
    await expect.poll(result).toEqual({ sha256 });
    expect(ranges(offset)).toHaveLength(2);
    expect(ranges(lastOffset)).toHaveLength(1);
    await page.evaluate(() => (window as any).disjointPdfRead.session.destroy());
  } finally { await server.close(); }
});

test('renders a PDF page while a later part of a full read is held', async ({ page }) => {
  const { bytes, pageOffset, heldOffset, target } = createPdfBulkRangeFixture();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const server = await servePdfFixture(bytes);
  const ranges = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'bounded-full-read.pdf' } });
      const pdf = (session as any).document;
      const probe = {
        session,
        result: undefined as string | undefined,
        readAll() {
          void pdf.getData().then(async (data: Uint8Array<ArrayBuffer>) => {
            const hash = await crypto.subtle.digest('SHA-256', data);
            probe.result = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
          }, (error: Error) => { probe.result = error.message; });
        }
      };
      Object.assign(window, { bulkPdfRead: probe });
    }, { moduleUrl, source: server.url });
    await expect(canvas(page, 0)).toBeInViewport();
    expect(ranges(pageOffset)).toHaveLength(0);
    const prefix = 1536 * 1024;
    server.pauseRanges(heldOffset, prefix);
    await page.evaluate(() => (window as any).bulkPdfRead.readAll());
    await expect.poll(() => ranges(heldOffset)[0]?.bytesSent).toBe(prefix);
    await page.evaluate(() => (window as any).bulkPdfRead.session.goToPage(3));
    await expect(canvas(page, 3)).toBeInViewport({ timeout: 5000 });
    await expect(page.locator('.pdfv-page-slot[data-page-index="3"] .pdfv-text-layer[data-rendered="true"]')).toHaveText(target);
    expect(ranges(pageOffset)).toHaveLength(1);
    expect(ranges(heldOffset)[0]).toMatchObject({ bytesSent: prefix, cancelled: false });
    const result = () => page.evaluate(() => (window as any).bulkPdfRead.result);
    expect(await result()).toBeUndefined();
    server.resumeRanges();
    await expect.poll(result).toBe(sha256);
    expect(errors).toEqual([]);
    await page.evaluate(() => (window as any).bulkPdfRead.session.destroy());
  } finally { await server.close(); }
});

test('bounds a large PDF page stream and cancels its held ranges on navigation', async ({ page }) => {
  const { bytes, heldOffsets } = createPdfLongPageRangeFixture();
  const server = await servePdfFixture(bytes);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((viewport, index) => {
    viewport.scrollTop = viewport.scrollHeight * index / 12;
  }, index);
  const held = () => server.requests.filter(request => request.partial && heldOffsets.some(offset =>
    request.begin <= offset && offset < request.end));
  server.pauseRanges(heldOffsets);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await go(5);
    await expect.poll(() => held().length).toBe(4);
    expect(held().every(request => request.end - request.begin <= 2 * 1024 * 1024 && request.bytesSent === 0)).toBe(true);
    await go(10);
    await expect(canvas(page, 10)).toBeInViewport();
    await expect.poll(() => held().every(request => request.cancelled)).toBe(true);
    server.resumeRanges();
    await go(5);
    await expect(canvas(page, 5)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-text-layer[data-rendered="true"]')).toHaveText('Document page 6');
    expect(held()).toHaveLength(8);
    expect(server.requests.every(request => !request.partial || request.end - request.begin <= 2 * 1024 * 1024)).toBe(true);
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('queues disjoint PDF graphics-state ranges and skips unread work on navigation', async ({ page }) => {
  const { bytes, offsets } = createPdfDisjointGraphicsStateRangeFixture();
  const server = await servePdfFixture(bytes);
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((viewport, position) => {
    viewport.scrollTop = viewport.scrollHeight * position / 12;
  }, index);
  const reads = () => server.requests.filter(({ partial, begin, end }) =>
    partial && offsets.some(offset => begin <= offset && offset < end));
  server.pauseRanges(offsets);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await go(5);
    await expect.poll(() => reads().length, { timeout: 2500 }).toBe(4);
    expect(reads().every(request => request.bytesSent === 0)).toBe(true);
    server.resumeRanges(offsets[0]);
    await expect.poll(() => reads().length).toBe(5);
    await go(10);
    await expect(canvas(page, 10)).toBeInViewport();
    await expect.poll(() => reads().filter(request => request.cancelled).length).toBe(4);
    expect(reads()).toHaveLength(5);

    server.resumeRanges();
    await go(5);
    await expect(canvas(page, 5)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-text-layer[data-rendered="true"]'))
      .toHaveText('Graphics states page 6');
    expect(reads().filter(request => request.bytesSent > 0)).toHaveLength(8);
  } finally { await server.close(); }
});

for (const searchFirst of [true, false]) test(`keeps PDF navigation responsive while search and an attachment read are stalled (search first=${searchFirst})`, async ({ page }) => {
  const { bytes, payload, hit, target, targetOffset, searchOffsets, attachmentOffsets } = createPdfConcurrentBulkRangeFixture();
  const server = await servePdfFixture(bytes);
  const held = (offsets: number[]) => server.requests.filter(request => request.partial
    && offsets.some(offset => request.begin <= offset && offset < request.end));
  server.pauseRanges([...searchOffsets, ...attachmentOffsets]);
  const active = searchFirst ? searchOffsets : attachmentOffsets;
  const queued = searchFirst ? attachmentOffsets : searchOffsets;
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source, hit }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'concurrent-ranges.pdf' } });
      const [attachment] = await session.getAttachments();
      let controller: AbortController;
      let result: string | undefined;
      Object.assign(window, { concurrentPdfReads: {
        session,
        result: () => result,
        search: () => { void session.find(hit); },
        cancelAttachment: () => controller.abort(),
        readAttachment() {
          controller = new AbortController();
          result = undefined;
          void attachment.readRaw!(controller.signal).then(async raw => {
            const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw.source as Uint8Array<ArrayBuffer>));
            result = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
          }, (error: Error) => { result = error.name; });
        }
      } });
    }, { moduleUrl, source: server.url, hit });
    await expect(canvas(page, 0)).toBeInViewport();
    const read = (search: boolean) => page.evaluate(search => {
      const probe = (window as any).concurrentPdfReads;
      if (search) probe.search();
      else probe.readAttachment();
    }, search);
    await read(searchFirst);
    await expect.poll(() => held(active).length).toBeGreaterThanOrEqual(4);
    await read(!searchFirst);
    expect(held([targetOffset])).toHaveLength(0);
    await page.evaluate(() => (window as any).concurrentPdfReads.session.goToPage(11));
    await expect(canvas(page, 11)).toBeInViewport({ timeout: 5000 });
    await expect(page.locator('.pdfv-page-slot[data-page-index="11"] .pdfv-text-layer[data-rendered="true"]')).toHaveText(target);
    expect(held(active)).toHaveLength(4);
    expect(held(active).every(request => !request.cancelled && request.bytesSent === 0)).toBe(true);
    expect(held(queued)).toHaveLength(0);

    const result = () => page.evaluate(() => (window as any).concurrentPdfReads.result());
    await page.evaluate(searchFirst => {
      const probe = (window as any).concurrentPdfReads;
      if (searchFirst) probe.cancelAttachment();
      void probe.session.find('');
      if (!searchFirst) probe.cancelAttachment();
    }, searchFirst);
    await expect.poll(result).toBe('AbortError');
    await expect.poll(() => held(active).every(request => request.cancelled)).toBe(true);
    expect(held(queued)).toHaveLength(0);

    server.resumeRanges();
    await page.evaluate(() => {
      const probe = (window as any).concurrentPdfReads;
      probe.readAttachment();
      probe.search();
    });
    await expect.poll(result).toBe(createHash('sha256').update(payload).digest('hex'));
    await expect.poll(() => page.evaluate(() => (window as any).concurrentPdfReads.session.getState().search?.total)).toBe(1);
    await page.evaluate(() => (window as any).concurrentPdfReads.session.destroy());
  } finally { await server.close(); }
});

test('shares the visible PDF page transfer with search while background slots are held', async ({ page }) => {
  const { bytes, target, targetOffset, attachmentOffsets } = createPdfConcurrentBulkRangeFixture();
  const server = await servePdfFixture(bytes);
  server.pauseRanges([...attachmentOffsets, targetOffset]);
  const ranges = (offsets: number[]) => server.requests.filter(request => request.partial
    && offsets.some(offset => request.begin <= offset && offset < request.end));
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'shared-ranges.pdf' } });
      const [attachment] = await session.getAttachments();
      const controller = new AbortController();
      const pdf = (session as any).document;
      const probe = {
        session, text: undefined as string | undefined,
        begin: () => { void attachment.readRaw!(controller.signal).catch(() => {}); },
        cancel: () => controller.abort(),
        async searchLastPage() {
          const messages = pdf._transport.messageHandler;
          const reader = messages.sendWithStream('GetTextContent', {
            pageIndex: 11, pageId: 11, filensSearch: true, includeMarkedContent: false, disableNormalization: false
          }, { highWaterMark: 100, size: (chunk: { items: unknown[] }) => chunk.items.length }).getReader();
          let text = '';
          try {
            for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
              text += chunk.value.items.map((item: { str?: string }) => item.str ?? '').join('');
            }
          } finally { reader.releaseLock(); }
          probe.text = text;
        }
      };
      Object.assign(window, { sharedPdfRange: probe });
    }, { moduleUrl, source: server.url });
    await expect(canvas(page, 0)).toBeInViewport();
    await page.evaluate(() => (window as any).sharedPdfRange.begin());
    await expect.poll(() => ranges(attachmentOffsets).length).toBe(4);
    await page.evaluate(() => {
      const probe = (window as any).sharedPdfRange;
      void probe.searchLastPage().catch((error: Error) => { probe.text = error.message; });
    });
    expect(ranges([targetOffset])).toHaveLength(0);
    await page.evaluate(() => (window as any).sharedPdfRange.session.goToPage(11));
    await expect.poll(() => ranges([targetOffset]).length).toBe(1);
    server.resumeRanges(targetOffset);
    await expect(canvas(page, 11)).toBeInViewport();
    await expect.poll(() => page.evaluate(() => (window as any).sharedPdfRange.text)).toBe(target);
    expect(ranges([targetOffset])).toHaveLength(1);
    expect(ranges(attachmentOffsets)).toHaveLength(4);
    expect(ranges(attachmentOffsets).every(range => !range.cancelled && range.bytesSent === 0)).toBe(true);
    await page.evaluate(() => (window as any).sharedPdfRange.cancel());
    await expect.poll(() => ranges(attachmentOffsets).every(range => range.cancelled)).toBe(true);
    expect(errors).toEqual([]);
    await page.evaluate(() => (window as any).sharedPdfRange.session.destroy());
  } finally { await server.close(); }
});

test('keeps large PDF source ranges available after concurrent full reads', async ({ page }) => {
  const { bytes, unusedOffset } = createPdfResourcePrefetchFixture(false);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const server = await servePdfFixture(bytes);
  const ranges = () => server.requests.filter(request => request.partial && request.begin <= unusedOffset && unusedOffset < request.end);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { fullPdfRead: session });
      await session.load(source, { descriptor: { source, name: 'large-full-read.pdf' } });
    }, { moduleUrl, source: server.url });
    await expect(canvas(page, 0)).toBeInViewport();
    expect(ranges()).toHaveLength(0);
    const copies = await page.evaluate(async () => {
      const session = (window as any).fullPdfRead;
      const pdf = session.document;
      const hash = async (data: Uint8Array<ArrayBuffer>) =>
        Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), byte => byte.toString(16).padStart(2, '0')).join('');
      const [first, second] = await Promise.all([pdf.getData(), pdf.getData()]);
      const firstHash = await hash(first);
      first.fill(0);
      const hashes = [firstHash, await hash(second), await hash(await pdf.getData())];
      session.goToPage(1);
      return hashes;
    });
    expect(copies).toEqual([sha256, sha256, sha256]);
    expect(ranges()).toHaveLength(1);
    await expect(canvas(page, 1)).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="1"] .pdfv-text-layer[data-rendered="true"]')).toHaveText('Healthy last page');
    await page.evaluate(() => (window as any).fullPdfRead.destroy());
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

for (const leave of [true, false]) test(`batches the front of a flat PDF page tree and retries after ${leave ? 'navigation' : 'a failed range'}`, async ({ page }) => {
  const pages = 24, target = 8;
  const { bytes, dictionaryOffsets } = createPdfFlatPageRangeFixture(pages, false, false, { pages, padDictionaries: true });
  const offsets = dictionaryOffsets.slice(1, 5);
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offsets);
  const reads = () => server.requests.filter(({ partial, begin, end }) =>
    partial && offsets.some(offset => begin <= offset && offset < end));
  const go = (index: number) => page.locator('.pdfv-preview').evaluate((root, { index, pages }) => {
    root.scrollTop = root.scrollHeight * index / pages;
  }, { index, pages });
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    await go(target);
    const waiting = () => reads().filter(read => !read.cancelled);
    await expect.poll(() => waiting().length).toBe(4);
    const batch = waiting();
    expect(batch.every(read => read.bytesSent === 0)).toBe(true);
    const slot = page.locator(`.pdfv-page-slot[data-page-index="${target}"]`);
    const retry = slot.getByRole('button', { name: 'Retry (Page 9)' });
    if (leave) {
      await go(pages - 1);
      await expect(canvas(page, pages - 1)).toBeInViewport();
    } else {
      server.disconnectRange(offsets[offsets.length - 1]);
      await expect(retry).toBeInViewport();
    }
    await expect.poll(() => batch.every(read => read.cancelled)).toBe(true);
    server.resumeRanges();
    if (leave) await go(target);
    else await retry.click();
    await expect(canvas(page, target)).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer')).toHaveText('Flat page 9');
  } finally { await server.close(); }
});

for (const { label, count, mixed, index, branchAt } of [
  { label: 'recovers the actual page count when the flat PDF root overstates it', count: 14, mixed: false, index: 11 },
  { label: 'uses page order when the PDF root has both nested and empty branches', count: 12, mixed: true, index: 10 },
  { label: 'uses page order when a nested branch interrupts the flat PDF prefix', count: 12, mixed: true, index: 3, branchAt: 2 }
]) test(label, async ({ page }) => {
  const { bytes } = createPdfFlatPageRangeFixture(count, mixed, false, { branchAt });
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

for (const interruption of ['navigation', 'paint failure', 'annotation query failure']) test(`loads and retries deferred PDF form data and tags after ${interruption}`, async ({ page }) => {
  const { bytes, offsets } = createPdfAnnotationGlobalsFixture();
  const server = await servePdfFixture(bytes);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  server.pauseRanges(Object.values(offsets));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { annotationPdf: session });
      void session.load(source, { descriptor: { source, name: 'annotation-globals.pdf' } });
    }, { moduleUrl, source: server.url });
    const go = (index: number) => page.evaluate(index => (window as any).annotationPdf.goToPage(index), index);
    const annotations = (index: number) => page.evaluate(async index => {
      const pdf = (window as any).annotationPdf.document;
      return (await (await pdf.getPage(index + 1)).getAnnotations()).map(({ fieldValue, structParent }: any) => ({ fieldValue, structParent }));
    }, index);
    await expect(canvas(page, 0)).toBeInViewport();
    await expect(page.locator('.pdfv-page-links a[href="https://example.com/plain"]')).toHaveCount(1);
    for (const offset of Object.values(offsets)) expect(reads(offset)).toHaveLength(0);

    server.resumeRanges(offsets.form);
    await go(3);
    await expect(canvas(page, 3)).toBeInViewport();
    expect(await annotations(3)).toEqual([{ fieldValue: 'Saved form value', structParent: -1 }]);
    expect(reads(offsets.data)).toHaveLength(0);
    expect(reads(offsets.structure)).toHaveLength(0);

    for (const [index, offset] of [[6, offsets.data], [9, offsets.structure]]) {
      const pendingQuery = interruption === 'annotation query failure'
        ? annotations(index).then(() => 'resolved', () => 'rejected') : undefined;
      if (!pendingQuery) await go(index);
      await expect.poll(() => reads(offset)[0]?.bytesSent).toBe(0);
      if (pendingQuery) {
        server.disconnectRange(offset);
        expect(await pendingQuery).toBe('rejected');
        server.resumeRanges(offset);
        await annotations(index);
      } else if (interruption === 'paint failure') {
        server.disconnectRange(offset);
        const retry = page.locator(`.pdfv-page-slot[data-page-index="${index}"]`).getByRole('button', { name: `Retry (Page ${index + 1})` });
        await expect(retry).toBeInViewport();
        await expect(canvas(page, index)).toHaveCount(0);
        server.resumeRanges(offset);
        await retry.press('Enter');
        await expect(retry).toHaveCount(0);
      } else {
        await go(0);
        await expect(canvas(page, 0)).toBeInViewport();
        await expect.poll(() => reads(offset)[0]?.cancelled).toBe(true);
        server.resumeRanges(offset);
        await go(index);
      }
      if (!pendingQuery) await expect(canvas(page, index)).toBeInViewport();
      expect(reads(offset).map(request => request.bytesSent > 0)).toEqual([false, true]);
    }
    expect(await annotations(6)).toEqual([{ fieldValue: 'Value from XFA', structParent: -1 }]);
    expect(await annotations(9)).toEqual([{ structParent: 7 }]);
    if (interruption === 'annotation query failure') await go(9);
    await expect(page.locator('.pdfv-page-links a[href="https://example.com/tagged"]')).toHaveCount(1);
    const structure = await page.evaluate(async () => {
      const pdf = (window as any).annotationPdf.document;
      return (await pdf.getPage(10)).getStructTree();
    });
    expect(structure.children).toEqual([expect.objectContaining({ role: 'Link' })]);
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

test('opens listed PDF attachments with all background range slots held and retries the list', async ({ page }) => {
  const { bytes, names, text, payloadOffset, branchOffsets, specOffsets } = createPdfWideAttachmentIndexFixture();
  const includes = (range: { begin: number; end: number }, offset: number) => range.begin <= offset && offset < range.end;
  let fail = false;
  const server = await servePdfFixture(bytes, { rangeResponse: range => fail && includes(range, specOffsets[2])
    ? { status: 500 } : undefined });
  const reads = (offset: number) => server.requests.filter(range => range.partial && includes(range, offset));
  const requested = (offsets: number[]) => offsets.filter(offset => reads(offset).length).length;
  server.pauseRanges(branchOffsets[0]);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(canvas(page, 0)).toBeInViewport();
    const panel = page.locator('.filens-attachments'), summary = panel.locator('summary');
    await summary.click();
    await expect.poll(() => requested(branchOffsets)).toBe(8);
    expect(reads(branchOffsets[0])[0]?.bytesSent).toBe(0);
    server.resumeRanges();
    const held = specOffsets.slice(1, 5);
    server.pauseRanges(held);
    await expect.poll(() => requested(specOffsets)).toBe(5);
    expect(held.map(offset => reads(offset)[0]?.bytesSent)).toEqual([0, 0, 0, 0]);
    const first = panel.getByRole('button', { name: names[0], exact: true });
    await expect(first).toBeVisible();
    await expect(panel.getByRole('button', { name: names[1], exact: true })).toHaveCount(0);
    await first.evaluate(item => item.setAttribute('data-original-attachment', 'true'));
    expect(reads(payloadOffset)).toHaveLength(0);
    await first.press('Enter');
    await expect(page.locator('.filens-attachment-preview')).toContainText(text);
    await expect.poll(() => held.filter(offset => reads(offset)[0]?.cancelled).length).toBe(4);
    expect(held.map(offset => reads(offset)[0]?.bytesSent)).toEqual([0, 0, 0, 0]);
    expect(requested(specOffsets)).toBe(5);
    await page.getByRole('button', { name: 'Back to document', exact: true }).click();
    await expect(first).toBeFocused();
    await expect.poll(() => held.filter(offset => reads(offset)[1]?.bytesSent === 0).length).toBe(4);
    await summary.click();
    await expect.poll(() => held.filter(offset => reads(offset)[1]?.cancelled).length).toBe(4);

    fail = true;
    server.resumeRanges();
    server.pauseRanges(specOffsets[1]);
    await summary.click();
    const retry = panel.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeVisible();
    await expect.poll(() => reads(specOffsets[1])[2]?.cancelled).toBe(true);
    await expect(canvas(page, 0)).toBeInViewport();

    fail = false;
    server.resumeRanges();
    await retry.click();
    await expect(panel.locator('li button:first-child')).toHaveText(names);
    await expect(first).toHaveAttribute('data-original-attachment', 'true');
    await panel.getByRole('button', { name: names.at(-1), exact: true }).click();
    await expect(page.locator('.filens-attachment-preview')).toContainText(text);
    expect(reads(payloadOffset)).toHaveLength(1);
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

for (const association of [undefined, 'only', 'mixed'] as const) test(
  `lists remote PDF attachments and cancels held reads on return and replacement (${association ?? 'names'})`, async ({ page }, testInfo) => {
  const fixture = createPdfAttachmentRangeFixture(false, true, undefined, false, false, association);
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
    await expect(attachments.getByRole('button', { name: 'large.bin', exact: true })).toHaveCount(1);
    await expect(attachments.getByRole('button', { name: 'notes.txt', exact: true })).toHaveCount(1);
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

for (const compressed of [false, true]) test(`retries a large PDF attachment after a partially received range is cancelled or too short (FlateDecode=${compressed})`, async ({ page }) => {
  const payloadSize = 20 * 1024 * 1024, prefix = 256 * 1024;
  const { bytes, payloadOffset, payload } = createPdfAttachmentRangeFixture(false, true, payloadSize, compressed);
  const expected = createHash('sha256').update(payload ?? bytes.subarray(payloadOffset - payloadSize / 2, payloadOffset + payloadSize / 2)).digest('hex');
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
    expect(server.requests.every(request => !request.partial || request.end - request.begin <= 2 * 1024 * 1024)).toBe(true);
    await expect(canvas(page, 0)).toBeInViewport();
  } finally { await server.close(); }
});

for (const filterArray of [false, true]) test(`stops fetching a compressed PDF attachment when its decoded prefix exceeds the remaining budget (array filter=${filterArray})`, async ({ page }) => {
  const { bytes, payload, payloadOffset } = createPdfAttachmentRangeFixture(false, true, 20 * 1024 * 1024, true, filterArray);
  const server = await servePdfFixture(bytes);
  const requests = () => server.requests.filter(request => request.partial
    && request.begin <= payloadOffset && payloadOffset < request.end);
  try {
    server.pauseRanges(payloadOffset);
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    const coreUrl = new URL(`@fs${resolve('packages/core/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, coreUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const { PREVIEW_CONTAINER_LIMITS } = await import(/* @vite-ignore */ coreUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0';
      document.body.replaceChildren(host);
      const occupied = PREVIEW_CONTAINER_LIMITS.maxExpandedBytes - 512 * 1024;
      const budget = { expandedBytes: occupied };
      const session = new PdfPreviewSession(host, { containerContext: { depth: 0, budget } });
      await session.load(source, { descriptor: { source, name: 'prefix-limit.pdf' } });
      const entry = (await session.getAttachments()).find((item: { name: string }) => item.name === 'large.bin');
      const read = {
        result: '',
        refunded: false,
        async retry() {
          budget.expandedBytes = 0;
          const { source } = await entry.readRaw();
          const hash = await crypto.subtle.digest('SHA-256', source);
          return { size: source.length, sha256: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('') };
        }
      };
      void entry.readRaw().then(() => { read.result = 'unexpected success'; }, (error: Error) => {
        read.result = error.message;
        read.refunded = budget.expandedBytes === occupied;
      });
      (window as any).prefixRead = read;
    }, { moduleUrl, coreUrl, source: server.url });

    await expect.poll(async () => requests().length ? 'compressed midpoint requested'
      : await page.evaluate(() => (window as any).prefixRead.result)).toBe('Attachment exceeds the expanded preview size limit.');
    expect(await page.evaluate(() => (window as any).prefixRead.refunded)).toBe(true);
    expect(server.requests.filter(request => request.partial).reduce((total, request) => total + request.bytesSent, 0))
      .toBeLessThan(1024 * 1024);
    const retry = page.evaluate(() => (window as any).prefixRead.retry());
    await expect.poll(() => requests()[0]?.bytesSent).toBe(0);
    server.resumeRanges();
    expect(await retry).toEqual({ size: payload!.length, sha256: createHash('sha256').update(payload!).digest('hex') });
    await expect(canvas(page, 0)).toBeInViewport();
  } finally { await server.close(); }
});

for (const encoding of ['FlateDecode', 'FlateDecode with a broken checksum', 'stored']) test(`bounds PDF attachment bytes and resolves embedded links (${encoding})`, async ({ page }) => {
  const fixture = createPdfAttachmentRangeFixture(true, encoding !== 'stored');
  if (encoding === 'FlateDecode with a broken checksum') {
    const encoded = deflateSync(fixture.text);
    const offset = fixture.bytes.indexOf(encoded);
    expect(offset).toBeGreaterThanOrEqual(0);
    fixture.bytes[offset + encoded.length - 1] ^= 1;
  }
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

for (const transfer of ['identity', 'chunked', 'gzip']) test(`preserves a large PDF downloaded without ranges (${transfer})`, async ({ page }) => {
  const gzip = transfer === 'gzip';
  const { bytes, target } = gzip ? createPdfLargeContentArrayFixture() : createPdfBulkRangeFixture();
  const body = gzip ? gzipSync(bytes) : bytes;
  const server = await servePdfFixture(bytes, { ranges: false, fullResponse: { body, headers: {
    'Content-Length': transfer === 'chunked' ? undefined : body.length,
    'Content-Encoding': gzip ? 'gzip' : undefined
  } } });
  try {
    await page.route('**/filens-pdf.worker.mjs', async route => {
      const response = await route.fetch();
      const source = await response.text();
      const hook = 'this._loadedStreamPromise = Promise.resolve(stream);';
      const received = 'cachedChunks.push(value);';
      expect(source).toContain(hook);
      expect(source).toContain(received);
      const body = source.replace(received, `${received}\n(globalThis.pdfBodyBuffers ??= new WeakSet()).add(value);`)
        .replace(hook, `${hook}
          globalThis.pdfBodyAdopted = 0;
          const parts = stream.bytes instanceof Uint8Array ? [stream.bytes] : stream.bytes.views(0, stream.end);
          for (const part of parts) {
            if (globalThis.pdfBodyBuffers.has(part.buffer)) globalThis.pdfBodyAdopted += part.byteLength;
          }`);
      await route.fulfill({ response, body });
    });
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host);
      const runtime = window as any;
      runtime.fullPdf = session;
      runtime.loadFullPdf = () => {
        const controller = new AbortController();
        runtime.cancelFullPdf = () => controller.abort();
        return session.load(source, { descriptor: { source }, signal: controller.signal });
      };
    }, { moduleUrl, source: server.url });
    if (transfer === 'identity') {
      server.pauseRanges('all', 17 * 1024 * 1024);
      await page.evaluate(() => {
        const runtime = window as any;
        runtime.cancelledLoad = runtime.loadFullPdf().then(() => 'finished', (error: Error) => error.name);
      });
      await expect.poll(() => server.requests[0]?.bytesSent).toBe(17 * 1024 * 1024);
      expect(await page.evaluate(() => {
        const runtime = window as any;
        runtime.cancelFullPdf();
        return runtime.cancelledLoad;
      })).toBe('AbortError');
      await expect.poll(() => server.requests[0].cancelled).toBe(true);
      server.resumeRanges();
    }
    const output = await page.evaluate(async target => {
      const { fullPdf, loadFullPdf } = window as any;
      await loadFullPdf();
      const pdf = fullPdf.document;
      const data = await pdf.getData();
      const hash = await crypto.subtle.digest('SHA-256', data);
      await fullPdf.find(target);
      return {
        hash: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join(''),
        pages: fullPdf.getState().pageCount,
        matches: fullPdf.getState().search.total
      };
    }, target);
    expect(output).toEqual({ hash: createHash('sha256').update(bytes).digest('hex'), pages: gzip ? 12 : 8, matches: 1 });
    const activeCanvas = canvas(page, gzip ? 5 : 3);
    await expect(activeCanvas).toBeInViewport();
    if (gzip) {
      expect(await activeCanvas.evaluate((node: HTMLCanvasElement) => Array.from(node.getContext('2d')!
        .getImageData(Math.floor(node.width / 6), Math.floor(node.height * 0.3), 1, 1).data))).toEqual([17, 99, 55, 255]);
    }
    const worker = page.workers().find(worker => worker.url().endsWith('/filens-pdf.worker.mjs'));
    expect(await worker?.evaluate(() => (globalThis as any).pdfBodyAdopted)).toBe(bytes.length);
    expect(server.requests.at(-1)).toMatchObject({ partial: false, cancelled: false, bytesSent: body.length });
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
