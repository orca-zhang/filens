import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createDensePdfSearchFixture, createLongPdfSearchFixture, createOversizedPdfSearchRunFixture, createPdfFixture, createWrappedPdfSearchFixture } from '../../../packages/pdf/test/fixtures/document.mjs';
import { createPdfSearchCutoffRangeFixture, createPdfSearchGStateRangeFixture, createPdfSearchImageRangeFixture, createPdfSearchRangeFixture, servePdfFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';
import { countNearbyPixels } from './screenshot-pixels';

for (const rotation of [0, 90]) test(`searches all PDF pages at rotation ${rotation} and preserves highlights through zoom`, async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  const coreUrl = new URL(`@fs${resolve('packages/core/src/preview-runtime.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, coreUrl, bytes }) => {
    const { createPreviewer } = await import(/* @vite-ignore */ coreUrl);
    const { createPdfPreviewDriver } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px;background:white';
    document.body.replaceChildren(host);
    const session = createPreviewer(host, { drivers: [createPdfPreviewDriver()] });
    (window as any).pdfSearch = session;
    const source = new Uint8Array(bytes);
    await session.preview(source, { name: 'search.pdf', extension: 'pdf' });
    await session.find('PAGE 100');
  }, { moduleUrl, coreUrl, bytes: [...createPdfFixture(100, false, rotation)] });
  const active = page.locator('.pdfv-search-match.is-active');
  await expect(active).toHaveText('page 100');
  expect(await page.evaluate(() => (window as any).pdfSearch.getState().search)).toMatchObject({ total: 1, pagesScanned: 100, searching: false, truncated: false });
  expect(await page.locator('canvas').count()).toBeLessThanOrEqual(4);
  const original = (await active.elementHandle())!;
  await page.evaluate(() => (window as any).pdfSearch.setScale(1.5));
  await expect(page.locator('canvas[data-page-index="99"][data-rendered="true"]')).toHaveCount(1);
  await expect(active).toHaveText('page 100');
  expect(await active.evaluate((mark, original) => mark === original, original)).toBe(true);
  expect(await active.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(0);
  await expect(active).toBeInViewport({ ratio: 1 });
  await page.evaluate(async () => { await (window as any).pdfSearch.find('Document page'); (window as any).pdfSearch.findNext(true); });
  await expect(active).toHaveText('Document page');
  await expect(page.locator('.pdfv-page-slot[data-page-index="99"] .is-active')).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).pdfSearch.getState().search)).toMatchObject({ total: 100, activeIndex: 99 });
  await page.evaluate(() => (window as any).pdfSearch.findNext());
  await expect(page.locator('.pdfv-page-slot[data-page-index="0"] .is-active')).toHaveCount(1);
  await page.evaluate(async () => { await (window as any).pdfSearch.find(''); });
  await expect(active).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('keeps the reading position when the next PDF match is already visible', async ({ page }) => {
  const bytes = createPdfFixture(2, false, 0, (index: number) => (index ? [725] : [720, 435, 400, 80])
    .map(y => `BT /F1 18 Tf 180 ${y} Td (Needle) Tj ET\n`).join(''), 0, 0);
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:800px;height:520px';
    document.body.replaceChildren(host);
    const session = new PdfPreviewSession(host, { fit: 'none', initialScale: 2 });
    Object.assign(window, { pdfSearch: session });
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'reading-position.pdf' } });
    await session.find('needle');
  }, { moduleUrl, bytes: [...bytes] });
  const preview = page.locator('.pdfv-preview');
  const slot = (index: number) => preview.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
  const matches = slot(0).locator('mark.pdfv-search-match');
  await expect(matches).toHaveCount(4);
  const move = (backward = false) => page.evaluate(backward => (window as any).pdfSearch.findNext(backward), backward);
  await move();
  await expect(matches.nth(1)).toHaveClass(/is-active/);
  const position = await preview.evaluate(element => {
    element.scrollTop = 620;
    element.scrollLeft = 120;
    return [element.scrollTop, element.scrollLeft];
  });
  await expect(matches.nth(2)).toBeInViewport({ ratio: 1 });
  await move();
  await expect(matches.nth(2)).toHaveClass(/is-active/);
  expect(await preview.evaluate(element => [element.scrollTop, element.scrollLeft])).toEqual(position);

  await move();
  await expect(matches.nth(3)).toHaveClass(/is-active/);
  await expect(matches.nth(3)).toBeInViewport({ ratio: 1 });
  await move();
  await expect(slot(1).locator('mark.is-active')).toBeInViewport({ ratio: 1 });
  await move(true);
  await expect(matches.nth(3)).toHaveClass(/is-active/);
  await expect(matches.nth(3)).toBeInViewport({ ratio: 1 });
});

for (const held of [false, true]) test(`keeps the viewport when stepping between visible matches on adjacent PDF pages (text stream held: ${held})`, async ({ page }) => {
  const bytes = createPdfFixture(2, false, 0, (index: number, height: number) => (index ? [height - 30, height - 320] : [80])
    .map(y => `BT /F1 18 Tf 180 ${y} Td (Needle) Tj ET\n`).join(''), 0, 0);
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes, held }) => {
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:800px;height:520px';
    document.body.replaceChildren(host);
    const session = new PdfPreviewSession(host, { fit: 'none', initialScale: 2 });
    Object.assign(window, { pdfSearch: session });
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'adjacent-matches.pdf' } });
    if (!held) {
      await session.find('needle');
      return;
    }
    const proxy = await (session as any).document.getPage(2);
    const openText = proxy.streamTextContent.bind(proxy);
    const gate = { waiting: false, opens: 0, resume: () => {} };
    const proceed = new Promise<void>(resolve => { gate.resume = resolve; });
    Object.assign(window, { adjacentTextGate: gate });
    proxy.streamTextContent = (...args: unknown[]) => {
      if (gate.opens++) return openText(...args);
      const reader = openText(...args).getReader();
      let sent = false, cancelled = false;
      return new ReadableStream({ async pull(controller) {
        if (sent) {
          gate.waiting = true;
          await proceed;
          if (cancelled) return;
        }
        const { value, done } = await reader.read();
        if (cancelled) return;
        if (done) { reader.releaseLock(); controller.close(); }
        else { sent = true; controller.enqueue(value); }
      }, cancel(reason) {
        cancelled = true;
        gate.resume();
        return reader.cancel(reason).finally(() => reader.releaseLock());
      } }, { highWaterMark: 0 });
    };
  }, { moduleUrl, bytes: [...bytes], held });
  const preview = page.locator('.pdfv-preview');
  const matches = (index: number) => preview.locator(`.pdfv-page-slot[data-page-index="${index}"] mark.pdfv-search-match`);
  const move = (backward = false) => page.evaluate(backward => (window as any).pdfSearch.findNext(backward), backward);
  const selectedPage = () => page.evaluate(() => (window as any).pdfSearch.getState().pageIndex);
  const position = () => preview.evaluate(element => [element.scrollTop, element.scrollLeft]);
  if (!held) await expect(matches(0)).toHaveClass(/is-active/);
  await preview.evaluate(element => {
    const first = element.querySelector('.pdfv-page-slot[data-page-index="0"]')!;
    element.scrollTop += first.getBoundingClientRect().bottom - element.getBoundingClientRect().top - 360;
    element.scrollLeft = 120;
  });
  const secondLayer = preview.locator('.pdfv-page-slot[data-page-index="1"] .pdfv-text-layer');
  if (held) {
    await expect.poll(() => page.evaluate(() => (window as any).adjacentTextGate.waiting)).toBe(true);
    await page.evaluate(() => { void (window as any).pdfSearch.find('needle'); });
    await expect(matches(0)).toHaveClass(/is-active/);
    await expect(secondLayer).not.toHaveAttribute('data-rendered', 'true');
  }
  await expect(matches(0)).toBeInViewport({ ratio: 1 });
  await expect(matches(1).first()).toBeInViewport({ ratio: 1 });
  await expect(matches(1).last()).not.toBeInViewport();
  expect(await selectedPage()).toBe(0);
  const scrollWrites = () => page.evaluate(() => (window as any).adjacentScrollWrites);
  const initial = await preview.evaluate(element => {
    const scrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
    const writes: number[] = [];
    Object.assign(window, { adjacentScrollWrites: writes });
    Object.defineProperty(element, 'scrollTop', {
      get: () => scrollTop.get!.call(element),
      set: value => { writes.push(value); scrollTop.set!.call(element, value); }
    });
    return [element.scrollTop, element.scrollLeft];
  });
  expect(initial[1]).toBe(120);

  await move();
  await expect(matches(1).first()).toHaveClass(/is-active/);
  expect(await selectedPage()).toBe(1);
  expect(await position()).toEqual(initial);
  await move(true);
  await expect(matches(0)).toHaveClass(/is-active/);
  expect(await selectedPage()).toBe(0);
  expect(await position()).toEqual(initial);
  expect(await scrollWrites()).toEqual([]);

  await move();
  await move();
  await expect(matches(1).last()).toHaveClass(/is-active/);
  await expect(matches(1).last()).toBeInViewport({ ratio: 1 });
  expect((await position())[0]).toBeGreaterThan(initial[0]);
  expect(await scrollWrites()).toHaveLength(1);
  if (held) {
    await expect(secondLayer).not.toHaveAttribute('data-rendered', 'true');
    expect(await page.evaluate(() => (window as any).adjacentTextGate.opens)).toBe(1);
    await page.evaluate(() => (window as any).adjacentTextGate.resume());
    await expect(secondLayer).toHaveAttribute('data-rendered', 'true');
    await expect(matches(1).last()).toHaveClass(/is-active/);
  }
});

test('highlights a phrase across actual PDF font-size runs and line breaks', async ({ page }) => {
  const source = createPdfFixture(1, false, 0, (_index: number, height: number) =>
    `1 1 1 rg BT /F1 24 Tf 40 ${height - 60} Td (Hello ) Tj /F1 18 Tf (world) Tj 0 -30 Td (search) Tj ET\n`);
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'split.pdf', mimeType: 'application/pdf', buffer: Buffer.from(source) });
  await expect(page.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveCount(1);
  await page.locator('.pdfv-search-controls summary').click();
  const input = page.getByRole('searchbox', { name: '在文档中查找', exact: true });
  await input.fill('lo world'); await input.press('Enter');
  await expect(page.locator('.pdfv-search-controls output')).toHaveText('1 / 1');
  expect((await page.locator('.pdfv-search-match.is-active').allTextContents()).join('')).toBe('lo world');
  expect(await page.locator('.pdfv-search-match.is-active').count()).toBeGreaterThanOrEqual(2);
  await input.fill('world search'); await input.press('Enter');
  await expect(page.locator('.pdfv-search-controls output')).toHaveText('1 / 1');
  await expect.poll(async () => (await page.locator('.pdfv-search-match.is-active').allTextContents()).join('').replace(/\s/g, '')).toBe('worldsearch');
});

test('finds words split by a typeset hyphen on distant PDF pages', async ({ page }) => {
  const { bytes, pages } = createWrappedPdfSearchFixture();
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'wrapped-words.pdf', mimeType: 'application/pdf', buffer: Buffer.from(bytes) });
  await expect(page.locator('.pdfv-text-layer[data-rendered="true"]').first()).toBeVisible();
  await page.locator('.pdfv-search-controls summary').click();
  const input = page.getByRole('searchbox', { name: 'Find in document', exact: true });
  const output = page.locator('.pdfv-search-controls output');
  const active = page.locator(`.pdfv-page-slot[data-page-index="${pages - 1}"] mark.is-active`);
  await input.fill('nonnegative');
  await expect(output).toHaveText('1 / 2');
  await input.press('Shift+Enter');
  await expect(output).toHaveText('2 / 2');
  await expect(active).toHaveText(['non-', 'negative']);
  await expect(active.first()).toBeInViewport();
  await input.fill('cross-platform');
  await expect(output).toHaveText('1 / 1');
  await expect(active).toHaveText(['cross-', 'platform']);
  await input.fill('NONNEGATIVE');
  await expect(output).toHaveText('1 / 2');
  await input.press('Shift+Enter');
  await expect(active).toHaveText(['non-', 'negative']);
});

test('matches pasted ligatures and nonbreaking spaces in PDF search', async ({ page }) => {
  const pages = 150;
  const bytes = createPdfFixture(pages, false, 0, (index, height) => {
    const text = index === 0 ? '(Local profile) Tj'
      : index === pages - 1 ? String.raw`(Local ) Tj /F1 16 Tf (pro\256le) Tj` : '(Other page) Tj';
    return `1 1 1 rg BT /F1 18 Tf 40 ${height - 60} Td ${text} ET\n`;
  });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'ligature-search.pdf', mimeType: 'application/pdf', buffer: Buffer.from(bytes) });
  await expect(page.locator('.pdfv-text-layer[data-rendered="true"]').first()).toBeVisible();
  await page.locator('.pdfv-search-controls summary').click();
  const input = page.getByRole('searchbox', { name: 'Find in document', exact: true });
  const output = page.locator('.pdfv-search-controls output');
  const query = 'local\u202fproﬁle';
  const active = page.locator('mark.pdfv-search-match.is-active');
  await input.fill(query);
  await expect(output).toHaveText('1 / 2');
  await expect(active).toHaveText('Local profile');
  await input.press('Shift+Enter');
  await expect(output).toHaveText('2 / 2');
  const distant = page.locator(`.pdfv-page-slot[data-page-index="${pages - 1}"] mark.is-active`);
  await expect.poll(async () => (await distant.allTextContents()).join('')).toBe('Local profile');
  await expect(distant.last()).toHaveText('profile');
  await expect(distant.first()).toBeInViewport();
  await expect(input).toHaveValue(query);
});

for (const wrapped of [false, true, 'unicode'] as const) test(`finds a long pasted PDF passage across worker chunks (typeset wrap: ${wrapped})`, async ({ page }) => {
  const { bytes, pages, lines, phrase, label } = createLongPdfSearchFixture(wrapped);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'long-search.pdf', mimeType: 'application/pdf', buffer: Buffer.from(bytes) });
  await expect(page.locator('.pdfv-text-layer[data-rendered="true"]').first()).toBeVisible();
  await page.locator('.pdfv-search-controls summary').click();
  const input = page.getByRole('searchbox', { name: '在文档中查找', exact: true });
  await input.fill(phrase.toUpperCase());
  await input.press('Enter');
  const output = page.locator('.pdfv-search-controls output');
  await expect(output).toHaveText('1 / 1');
  await expect(output).toHaveAttribute('aria-busy', 'false');
  const active = page.locator(`.pdfv-page-slot[data-page-index="${pages - 1}"] mark.is-active`);
  await expect(active).toHaveText(lines);
  const lastEntry = lines.length - Number(Boolean(wrapped));
  await input.fill(`${label.toLowerCase()} [${lastEntry}]`);
  await input.press('Enter');
  await expect(active).toHaveText(`${label} [${lastEntry}]`);
  await input.press('Escape');
  await expect(active).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('replaces a PDF search while an oversized text run is being scanned', async ({ page }) => {
  const { bytes, pages, phrase, runUnits } = createOversizedPdfSearchRunFixture();
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
    document.body.replaceChildren(host);
    const session = new PdfPreviewSession(host);
    Object.assign(window, { oversizedPdf: session });
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'oversized-run.pdf' } });
  }, { moduleUrl, bytes: [...bytes] });

  const read = await page.evaluate(async phrase => {
    const session = (window as any).oversizedPdf;
    const exec = RegExp.prototype.exec;
    let largest = 0, firstBatch!: () => void;
    const started = new Promise<void>(resolve => { firstBatch = resolve; });
    RegExp.prototype.exec = function (input) {
      if (this.flags === 'giu' && this.source.length >= phrase.length && this.source.startsWith('a') && this.source.endsWith('b')) {
        if (input.length > phrase.length) firstBatch();
        largest = Math.max(largest, input.length);
      }
      return exec.call(this, input);
    };
    try {
      const original = session.find(phrase);
      await Promise.race([started, original]);
      await Promise.all([session.find('tail anchor'), original]);
      return { largest, search: session.getState().search };
    } finally { RegExp.prototype.exec = exec; }
  }, phrase);
  expect(read.largest).toBeGreaterThanOrEqual(8_192);
  expect(read.largest).toBeLessThanOrEqual(8_192 + 3 * phrase.length);
  expect(read.search).toMatchObject({ query: 'tail anchor', total: 1, pagesScanned: pages, searching: false });
  const layer = page.locator(`.pdfv-page-slot[data-page-index="${pages - 1}"] .pdfv-text-layer[data-rendered="true"]`);
  await expect(layer.locator('mark.is-active')).toHaveText('Tail anchor');
  expect(await layer.evaluate(element => element.textContent!.length)).toBeGreaterThanOrEqual(runUnits);
  await page.evaluate(phrase => (window as any).oversizedPdf.find(phrase), phrase);
  await expect.poll(async () => (await layer.locator('mark.is-active').allTextContents()).join('').length).toBe(phrase.length);
});

test('keeps PDF text and mark nodes when stepping through a dense page', async ({ page }) => {
  const bytes = createPdfFixture(1, false, 0, (_index: number, height: number) =>
    Array.from({ length: 600 }, (_, line) => {
      const label = line === 7 || line === 572 ? 'Matching item ' + line : 'Ordinary line ' + line;
      return `BT /F1 12 Tf 40 ${height - 50 - line % 26 * 18} Td (${label}) Tj ET\n`;
    }).join(''));
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'dense-search.pdf', mimeType: 'application/pdf', buffer: Buffer.from(bytes) });
  const layer = page.locator('.pdfv-text-layer[data-rendered="true"]');
  await expect(layer).toHaveCount(1);
  await layer.evaluate(element => {
    const ordinary = element.querySelector('span')!.firstChild!;
    Object.assign(window, { denseSearch: { ordinary, initialMarks: [] as Element[] } });
  });
  await page.locator('.pdfv-search-controls summary').click();
  const input = page.getByRole('searchbox', { name: '在文档中查找', exact: true });
  await input.fill('Matching item'); await input.press('Enter');
  const output = page.locator('.pdfv-search-controls output');
  await expect(output).toHaveText('1 / 2');
  await layer.evaluate(element => {
    const state = (window as any).denseSearch;
    state.initialMarks = [...element.querySelectorAll('mark')];
  });
  await page.getByRole('button', { name: '下一处匹配', exact: true }).click();
  await expect(output).toHaveText('2 / 2');
  expect(await layer.evaluate(element => {
    const { ordinary, initialMarks } = (window as any).denseSearch;
    const marks = [...element.querySelectorAll('mark')];
    return { sameText: element.querySelector('span')!.firstChild === ordinary,
      sameMarks: marks.length === 2 && marks.every((mark, index) => mark === initialMarks[index]),
      active: marks.map(mark => mark.classList.contains('is-active')) };
  })).toEqual({ sameText: true, sameMarks: true, active: [false, true] });
  await input.fill(''); await input.press('Enter');
  await expect(layer.locator('mark')).toHaveCount(0);
  expect(await layer.evaluate(element => element.querySelector('span')!.firstChild === (window as any).denseSearch.ordinary)).toBe(true);
});

for (const browserDefault of [true, false]) test(`keeps dense PDF search usable ${browserDefault ? 'with the browser default' : 'without custom highlights'}`, async ({ page, browserName }) => {
  if (!browserDefault) await page.addInitScript(() => Object.defineProperty(window, 'Highlight', { value: undefined, configurable: true }));
  const native = browserDefault && browserName === 'chromium';
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  const coreUrl = new URL(`@fs${resolve('packages/core/src/preview-runtime.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, coreUrl, bytes }) => {
    const { createPreviewer } = await import(/* @vite-ignore */ coreUrl);
    const { createPdfPreviewDriver } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:850px;height:550px';
    document.body.replaceChildren(host);
    const openViewer = async (target: HTMLElement) => {
      const viewer = createPreviewer(target, { drivers: [createPdfPreviewDriver()] });
      await viewer.preview(new Uint8Array(bytes), { name: 'dense.pdf', extension: 'pdf' });
      return viewer;
    };
    Object.assign(window, { denseViewer: await openViewer(host), openViewer });
  }, { moduleUrl, coreUrl, bytes: [...createDensePdfSearchFixture()] });
  const layer = page.locator('.pdfv-page-slot[data-page-index="0"] .pdfv-text-layer[data-rendered="true"]');
  await expect(layer).toHaveCount(1);
  await layer.evaluate(element => {
    const first = element.querySelector('span')!.firstChild!;
    const selection = window.getSelection()!;
    selection.setBaseAndExtent(first, 3, first, 0);
    Object.assign(window, { denseText: first });
  });
  const groups = () => page.evaluate(() => [
    CSS.highlights?.get('filens-pdf-search-match')?.size ?? 0,
    CSS.highlights?.get('filens-pdf-search-active')?.size ?? 0
  ]);
  const find = (query: string) => page.evaluate(text => (window as any).denseViewer.find(text), query);
  await find('x');
  expect(await page.evaluate(() => (window as any).denseViewer.getState().search)).toMatchObject({
    total: 10000, activeIndex: 0, pagesScanned: 1, truncated: true, searching: false
  });
  expect(await page.evaluate(() => {
    const selection = window.getSelection()!;
    return [selection.toString(), selection.getRangeAt(0).startContainer === selection.focusNode
      && selection.getRangeAt(0).startOffset === selection.focusOffset];
  })).toEqual(['X X', true]);
  if (native) {
    await expect.poll(groups).toEqual([9999, 1]);
    await expect(layer.locator('mark')).toHaveCount(0);
    expect(await layer.evaluate(element => {
      const { denseText } = window as any;
      return element.querySelector('span')!.firstChild === denseText && window.getSelection()?.anchorNode === denseText;
    })).toBe(true);
  } else {
    expect(await groups()).toEqual([0, 0]);
    await expect(layer.locator('mark')).toHaveCount(10000);
  }
  await page.evaluate(() => window.getSelection()!.removeAllRanges());
  const colorPoints = await layer.evaluate((element, native) => {
    const first = element.querySelector('span')!;
    if (!native) return [...first.querySelectorAll('mark')].slice(0, 2).map(mark => {
      const rect = mark.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    return [0, 2].map(start => {
      const range = document.createRange();
      range.setStart(first.firstChild!, start);
      range.setEnd(first.firstChild!, start + 1);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
  }, native);
  await expect.poll(() => countNearbyPixels(page, colorPoints[0].x, colorPoints[0].y, [173, 104, 27], 20)).toBeGreaterThan(0);
  await expect.poll(() => countNearbyPixels(page, colorPoints[1].x, colorPoints[1].y, [138, 129, 69], 20)).toBeGreaterThan(0);
  await page.evaluate(() => (window as any).denseViewer.findNext(true));
  expect(await page.evaluate(() => (window as any).denseViewer.getState().search.activeIndex)).toBe(9999);
  if (native) {
    expect(await page.evaluate(() => {
      let piece: AbstractRange | undefined;
      CSS.highlights.get('filens-pdf-search-active')!.forEach(value => { piece = value; });
      const range = document.createRange();
      range.setStart(piece!.startContainer, piece!.startOffset); range.setEnd(piece!.endContainer, piece!.endOffset);
      const bounds = range.getBoundingClientRect();
      const viewport = document.querySelector('.pdfv-preview')!.getBoundingClientRect();
      return range.toString() === 'X' && bounds.bottom > viewport.top && bounds.top < viewport.bottom;
    })).toBe(true);
  } else {
    await expect(layer.locator('mark.is-active')).toBeInViewport();
  }
  await page.evaluate(() => (window as any).denseViewer.goToPage(11));
  await expect(layer).toHaveCount(0);
  expect(await groups()).toEqual([0, 0]);
  await page.evaluate(() => (window as any).denseViewer.goToPage(0));
  if (native) await expect.poll(groups).toEqual([9999, 1]);
  else await expect(layer.locator('mark')).toHaveCount(10000);
  const multiple = browserName === 'firefox';
  const selectedText = await layer.evaluate((element, multiple) => {
    const [first, second, third] = element.querySelectorAll('span');
    const selection = window.getSelection()!;
    selection.setBaseAndExtent(first, 0, second, 1);
    if (multiple) {
      const range = document.createRange();
      range.selectNodeContents(third);
      selection.addRange(range);
    }
    return Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).toString());
  }, multiple);
  expect(selectedText).toHaveLength(multiple ? 2 : 1);
  await find('');
  expect(await page.evaluate(() => {
    const selection = window.getSelection()!;
    return Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).toString());
  })).toEqual(selectedText);
  expect(await groups()).toEqual([0, 0]);
  await expect(layer.locator('mark')).toHaveCount(0);
  await find('x');
  if (native) {
    await page.evaluate(async () => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:850px;height:550px';
      document.body.append(host);
      const state = window as any;
      const other = await state.openViewer(host);
      state.otherDenseViewer = other;
      await other.find('x');
    });
    await expect.poll(groups).toEqual([19998, 2]);
  }
  await page.evaluate(() => (window as any).denseViewer.destroy());
  if (native) {
    expect(await groups()).toEqual([9999, 1]);
    await page.evaluate(() => (window as any).otherDenseViewer.destroy());
  }
  expect(await groups()).toEqual([0, 0]);
  expect(errors).toEqual([]);
});

for (const mode of ['leave', 'zoom', 'dense'] as const) test({
  leave: 'renders PDF text chunks before the page is complete and cancels them when leaving it',
  zoom: 'preserves streamed PDF text and its reader through zoom and search before the page is complete',
  dense: 'keeps existing PDF highlights when a dense stream delivers more hits'
}[mode], async ({ page, browserName }) => {
  const zoom = mode === 'zoom', dense = mode === 'dense';
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const index = 5, pageCount = 18;
  const bytes = createPdfFixture(pageCount, false, zoom ? 90 : 0, (pageIndex: number, height: number) => {
    if (pageIndex !== index) return `BT /F1 18 Tf 40 ${height - 50} Td (Unrelated page) Tj ET\n`;
    return Array.from({ length: 240 }, (_, line) => {
      const label = dense ? 'X '.repeat(40) : line === 0 ? 'First streamed line' : line === 239 ? 'Last streamed line' : `Content line ${line}`;
      return `BT /F1 14 Tf 40 ${height - 50 - line % 20 * 22} Td (${label}) Tj ET\n`;
    }).join('');
  }, 0, 60, zoom ? 2 : 1);
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes, index }) => {
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;width:800px;height:600px';
    document.body.replaceChildren(host);
    const session = new PdfPreviewSession(host);
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'streamed-selection.pdf' } });
    const proxy = await (session as any).document.getPage(index + 1);
    const openText = proxy.streamTextContent.bind(proxy);
    const selection = { waiting: false, released: false, opens: 0,
      stream: undefined as ReadableStream | undefined, resume: undefined as (() => void) | undefined };
    Object.assign(window, { pdfSearch: session, pdfSearchHost: host, selection });
    proxy.streamTextContent = () => {
      if (selection.opens++) return openText();
      const upstream = openText().getReader();
      let sent = false, resumed = false, cancelled = false;
      selection.stream = new ReadableStream({
        async pull(controller) {
          if (sent && !resumed) {
            selection.waiting = true;
            await new Promise<void>(resolve => {
              selection.resume = () => { resumed = true; resolve(); };
            });
            if (cancelled) return;
          }
          const { value, done } = await upstream.read();
          if (cancelled) return;
          if (done) {
            upstream.releaseLock();
            selection.released = true;
            controller.close();
          }
          else { sent = true; controller.enqueue(value); }
        },
        cancel(reason) {
          cancelled = true;
          selection.resume?.();
          void upstream.cancel(reason).catch(() => {});
          upstream.releaseLock();
          selection.released = !upstream.locked;
          // Match PDF.js when the worker sink is already closed and sends no acknowledgment.
          return new Promise<void>(() => {});
        }
      }, { highWaterMark: 0 });
      return selection.stream;
    };
    session.goToPage(index);
  }, { moduleUrl, bytes: [...bytes], index });
  const slot = page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
  const text = slot.locator('.pdfv-text-layer');
  await expect.poll(() => page.evaluate(() => (window as any).selection.waiting)).toBe(true);
  if (dense) {
    const native = browserName === 'chromium';
    const status = () => page.evaluate(() => (window as any).pdfSearch.getState().search);
    await page.evaluate(() => { void (window as any).pdfSearch.find('x'); });
    await expect.poll(async () => (await status()).total).toBeGreaterThan(512);
    expect(await status()).toMatchObject({ activeIndex: 0, searching: true });
    await expect(text).not.toHaveAttribute('data-rendered', 'true');
    await text.evaluate((element, native) => {
      const first = element.querySelector('span')!;
      const node = native ? first.firstChild! : first.querySelector('mark')!.firstChild!;
      const selection = window.getSelection()!;
      selection.setBaseAndExtent(node, 1, node, 0);
      const active = CSS.highlights?.get('filens-pdf-search-active');
      Object.assign(window, {
        firstSearchHighlight: native ? active?.values().next().value : first.querySelector('mark'),
        initialSearchHighlights: native ? [...CSS.highlights.get('filens-pdf-search-match')!, ...active!]
          : [...element.querySelectorAll('mark')]
      });
    }, native);
    await page.evaluate(() => (window as any).selection.resume());
    await expect.poll(status).toMatchObject({ total: 9600, activeIndex: 0, searching: false });
    await expect(text).toHaveAttribute('data-rendered', 'true');
    expect(await text.evaluate((element, native) => {
      const selected = CSS.highlights?.get('filens-pdf-search-active');
      const active = native ? selected?.values().next().value : element.querySelector('mark.is-active');
      const all = new Set<AbstractRange | Element>(native ? [...CSS.highlights.get('filens-pdf-search-match')!, ...selected!]
        : [...element.querySelectorAll('mark')]);
      return { reused: active === (window as any).firstSearchHighlight, selected: window.getSelection()?.toString(),
        count: all.size, replaced: (window as any).initialSearchHighlights.filter((mark: AbstractRange | Element) => !all.has(mark)).length };
    }, native)).toEqual({ reused: true, selected: 'X', count: 9600, replaced: 0 });
    await page.evaluate(() => (window as any).pdfSearch.find(''));
    await expect(text.locator('mark')).toHaveCount(0);
    expect(await page.evaluate(() => CSS.highlights?.get('filens-pdf-search-match')?.size ?? 0)).toBe(0);
    expect(errors).toEqual([]);
    return;
  }
  await expect(text).toContainText('First streamed line');
  await expect(text).not.toContainText('Last streamed line');
  await expect(text).not.toHaveAttribute('data-rendered', 'true');
  if (zoom) {
    const first = text.getByText('First streamed line', { exact: true });
    const original = (await first.elementHandle())!, before = (await first.boundingBox())!;
    await first.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection()!;
      selection.removeAllRanges(); selection.addRange(range);
      (window as any).pdfSearch.setScale(1.25);
    });
    const raster = slot.locator('canvas[data-rendered="true"]');
    await expect(raster).toHaveCount(1);
    await page.evaluate(() => (window as any).pdfSearch.setScale(1.5));
    await expect.poll(async () => (await first.boundingBox())?.height ?? 0).toBeCloseTo(before.height * 1.5, 0);
    await page.evaluate(() => {
      (window as any).pdfSearch.fit('width');
      (window as any).pdfSearchHost.style.width = '640px';
    });
    await expect.poll(() => page.locator('.pdfv-preview').evaluate(el => {
      const canvas = el.querySelector<HTMLCanvasElement>('canvas[data-rendered="true"]');
      return canvas ? Math.abs(parseFloat(canvas.style.width) - el.clientWidth * 1.5) : Infinity;
    })).toBeLessThan(1);
    await expect(text).not.toHaveAttribute('data-rendered', 'true');
    expect(await first.evaluate((el, original) => ({
      same: el === original, selected: window.getSelection()?.toString(),
      opens: (window as any).selection.opens, cancelled: (window as any).selection.released
    }), original)).toEqual({ same: true, selected: 'First streamed line', opens: 1, cancelled: false });
    const searching = () => page.evaluate(() => (window as any).pdfSearch.getState().search);
    await page.evaluate(() => {
      const state = (window as any).selection;
      void (window as any).pdfSearch.find('absent query').then(() => { state.searchSettled = true; });
    });
    await expect.poll(searching).toMatchObject({ searching: true, pagesScanned: pageCount - 1 });
    await page.evaluate(() => (window as any).pdfSearch.find(''));
    await expect.poll(() => page.evaluate(() => (window as any).selection.searchSettled)).toBe(true);
    expect(await page.evaluate(() => (window as any).selection.stream.locked)).toBe(true);
    await page.evaluate(() => { void (window as any).pdfSearch.find('streamed line'); });
    await expect.poll(searching).toMatchObject({ total: 1, activeIndex: 0, searching: true, pagesScanned: pageCount - 1 });
    const active = slot.locator('.pdfv-search-match.is-active');
    await expect(active).toHaveText('streamed line');
    const originalHighlight = (await active.elementHandle())!;
    await expect(text).not.toHaveAttribute('data-rendered', 'true');
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('First streamed line');
    expect(await page.evaluate(() => (window as any).selection.opens)).toBe(1);
    await page.evaluate(() => (window as any).selection.resume());
    await expect(text).toHaveAttribute('data-rendered', 'true');
    await expect.poll(searching).toMatchObject({ total: 2, activeIndex: 0, searching: false });
    expect(await active.evaluate(element => element.parentElement?.textContent)).toBe('First streamed line');
    expect(await active.evaluate((element, originalHighlight) => element === originalHighlight, originalHighlight)).toBe(true);
    await page.evaluate(() => (window as any).pdfSearch.findNext());
    expect(await active.evaluate(element => element.parentElement?.textContent)).toBe('Last streamed line');
    expect(await first.evaluate((el, original) => el === original, original)).toBe(true);
    expect(await page.evaluate(() => !(window as any).selection.stream.locked)).toBe(true);
  } else {
    await page.evaluate(() => (window as any).pdfSearch.goToPage(15));
    await expect(slot).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => {
      const selection = (window as any).selection;
      return selection.released && !selection.stream.locked;
    })).toBe(true);
    await page.evaluate(index => (window as any).pdfSearch.goToPage(index), index);
  }
  await expect(text).toHaveAttribute('data-rendered', 'true');
  await expect(text).toContainText('Last streamed line');
  const reads = await page.evaluate(async index => {
    const session = (window as any).pdfSearch;
    const messages = session.document._transport.messageHandler, send = messages.sendWithStream.bind(messages);
    const reads = [0, 0];
    messages.sendWithStream = (action: string, data: { pageIndex?: number }, ...rest: unknown[]) => {
      if (action === 'GetTextContent') {
        if (data.pageIndex === index) reads[0]++;
        else if (data.pageIndex === 0) reads[1]++;
      }
      return send(action, data, ...rest);
    };
    try { await session.find('Last streamed line'); return reads; }
    finally { messages.sendWithStream = send; }
  }, index);
  expect(reads).toEqual([0, zoom ? 0 : 1]);
  await expect(slot.locator('.pdfv-search-match.is-active')).toHaveText('Last streamed line');
  expect(errors).toEqual([]);
});

for (const resource of [false, true]) test(`cancels the PDF search ${resource ? 'font' : 'content'} range on clear and fetches it again on retry`, async ({ page }) => {
  const { bytes, offset, match } = createPdfSearchRangeFixture(resource);
  const server = await servePdfFixture(bytes);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const ranges = () => server.requests.filter(request => request.partial && request.begin <= offset && request.end > offset);
  try {
    server.pauseRanges(offset);
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, url }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host);
      await session.load(url, { descriptor: { source: url, name: 'search.pdf' } });
      const searchProgress: number[] = [];
      session.on('statechange', ({ search }) => { if (search?.searching) searchProgress.push(search.pagesScanned); });
      Object.assign(window, { pdfSearch: session, searchProgress, searchSettled: false });
      void session.find('missing phrase').then(() => { (window as any).searchSettled = true; });
    }, { moduleUrl, url: server.url });
    const first = page.locator('canvas[data-page-index="0"][data-rendered="true"]');
    await expect(first).toBeVisible();
    await expect.poll(() => ranges()[0]?.bytesSent).toBe(0);
    await expect.poll(() => page.evaluate(() => (window as any).searchProgress.at(-1))).toBe(11);
    expect(await page.evaluate(() => (window as any).pdfSearch.getState().search)).toMatchObject({ pagesScanned: 11, searching: true });
    await page.evaluate(() => (window as any).pdfSearch.find(''));
    await expect.poll(() => page.evaluate(() => (window as any).searchSettled)).toBe(true);
    expect(await page.evaluate(() => (window as any).pdfSearch.getState().search)).toMatchObject({ query: '', total: 0, searching: false });
    await expect.poll(() => ranges()[0]?.cancelled).toBe(true);
    await expect(first).toBeVisible();
    server.resumeRanges();
    await page.evaluate(query => (window as any).pdfSearch.find(query), match);
    await expect(page.locator('.pdfv-page-slot[data-page-index="5"] .pdfv-search-match.is-active')).toHaveText(match);
    expect(ranges()).toHaveLength(2);
    expect(ranges()[1].bytesSent).toBeGreaterThan(0);
    await page.evaluate(() => (window as any).pdfSearch.destroy());
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('searches nested PDF forms without reading image pixels until the page paints', async ({ page }) => {
  const { bytes, formOffset, imageOffset, label } = createPdfSearchImageRangeFixture();
  const server = await servePdfFixture(bytes);
  server.pauseRanges([formOffset, imageOffset]);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, url }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { pdfSearch: session });
      await session.load(url, { descriptor: { source: url, name: 'search-image.pdf' } });
      void session.find('Missing phrase');
    }, { moduleUrl, url: server.url });
    await expect.poll(() => reads(formOffset)[0]?.bytesSent).toBe(0);
    expect(reads(imageOffset)).toHaveLength(0);
    await page.evaluate(() => (window as any).pdfSearch.find(''));
    await expect.poll(() => reads(formOffset)[0]?.cancelled).toBe(true);
    await page.evaluate(() => { void (window as any).pdfSearch.find('Missing phrase'); });
    await expect.poll(() => reads(formOffset).length).toBe(2);
    server.disconnectRange(formOffset);
    const state = () => page.evaluate(() => (window as any).pdfSearch.getState().search);
    await expect.poll(state).toMatchObject({ searching: false, error: expect.stringContaining('PDF page 12:') });
    server.resumeRanges();
    server.pauseRanges(imageOffset);
    await page.evaluate(() => (window as any).pdfSearch.find('Missing phrase'));
    expect(await state()).toMatchObject({ pagesScanned: 12, searching: false, total: 0 });
    expect((await state()).error).toBeUndefined();
    expect(reads(imageOffset)).toHaveLength(0);
    await page.evaluate(query => (window as any).pdfSearch.find(query), label);
    expect(await state()).toMatchObject({ pagesScanned: 12, total: 1, searching: false });
    await expect.poll(() => reads(imageOffset)[0]?.bytesSent).toBe(0);
    server.resumeRanges();
    const last = page.locator('canvas.pdfv-page[data-page-index="11"][data-rendered="true"]');
    await expect(last).toBeInViewport();
    await expect(page.locator('.pdfv-search-match.is-active')).toHaveText(label);
    const rgb = await last.evaluate((canvas: HTMLCanvasElement) =>
      Array.from(canvas.getContext('2d')!.getImageData(canvas.width * .24, canvas.height * .5, 1, 1).data));
    expect(rgb).toEqual([255, 0, 0, 255]);
  } finally { await server.close(); }
});

test('searches PDF graphics-state fonts and defers the soft mask until painting', async ({ page }) => {
  const { bytes, stateOffset, maskOffset, label } = createPdfSearchGStateRangeFixture();
  const server = await servePdfFixture(bytes);
  server.pauseRanges([stateOffset, maskOffset]);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  const state = () => page.evaluate(() => (window as any).pdfSearch.getState().search);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, url }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { pdfSearch: session });
      await session.load(url, { descriptor: { source: url, name: 'search-soft-mask.pdf' } });
      void session.find('Missing phrase');
    }, { moduleUrl, url: server.url });
    await expect.poll(() => reads(stateOffset)[0]?.bytesSent).toBe(0);
    await page.evaluate(() => (window as any).pdfSearch.find(''));
    await expect.poll(() => reads(stateOffset)[0]?.cancelled).toBe(true);
    await page.evaluate(() => { void (window as any).pdfSearch.find('Missing phrase'); });
    await expect.poll(() => reads(stateOffset).length).toBe(2);
    server.disconnectRange(stateOffset);
    await expect.poll(state).toMatchObject({ searching: false, error: expect.stringContaining('PDF page 12:') });
    server.resumeRanges();
    server.pauseRanges(maskOffset);
    await page.evaluate(() => { void (window as any).pdfSearch.find('Missing phrase'); });
    await expect.poll(state).toMatchObject({ pagesScanned: 12, searching: false, total: 0 });
    expect((await state()).error).toBeUndefined();
    expect(reads(maskOffset)).toHaveLength(0);
    await page.evaluate(label => (window as any).pdfSearch.find(label), label);
    expect(await state()).toMatchObject({ pagesScanned: 12, searching: false, total: 1 });
    await expect.poll(() => reads(maskOffset)[0]?.bytesSent).toBe(0);
    server.resumeRanges();
    const last = page.locator('canvas.pdfv-page[data-page-index="11"][data-rendered="true"]');
    await expect(last).toBeInViewport();
    await expect(page.locator('.pdfv-search-match.is-active')).toHaveText(label);
    const { inside: [red, green, blue, alpha], outside } = await last.evaluate((canvas: HTMLCanvasElement) => {
      const context = canvas.getContext('2d')!;
      const pixel = (x: number) => Array.from(context.getImageData(canvas.width * x, canvas.height * .5, 1, 1).data);
      return { inside: pixel(.24), outside: pixel(.9) };
    });
    expect(outside).toEqual([255, 255, 255, 255]);
    expect([red, alpha]).toEqual([255, 255]);
    expect(Math.abs(green - 127)).toBeLessThanOrEqual(1);
    expect(blue).toBe(green);
  } finally { await server.close(); }
});

for (const pages of [600, 4352]) test(`repeats offscreen PDF searches without opening page proxies (${pages} pages)`, async ({ page }) => {
  const server = await servePdfFixture(Buffer.from(createPdfFixture(pages, false, 0, undefined, 20, pages === 600 ? 20 : 0)));
  await page.addInitScript(() => {
    const pageReads: number[] = [], pageLookups: number[] = [], post = Worker.prototype.postMessage;
    Object.assign(window, { pageReads, pageLookups });
    Worker.prototype.postMessage = function (message) {
      if (message?.action === 'GetTextContent' && message.data?.filensSearch) pageReads.push(message.data.pageIndex);
      if (message?.action === 'GetPage') pageLookups.push(message.data.pageIndex);
      return Reflect.apply(post, this, arguments);
    };
  });
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, url }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host);
      Object.assign(window, { pdfSearch: session });
      await session.load(url, { descriptor: { source: url, name: 'repeat-search.pdf' } });
    }, { moduleUrl, url: server.url });
    const firstPage = page.locator('.pdfv-page-slot[data-page-index="0"]');
    await expect(firstPage.locator('.pdfv-text-layer[data-rendered="true"]')).toBeVisible();
    const result = await page.evaluate(async () => {
      const { pdfSearch, pageReads, pageLookups } = window as any;
      pageReads.length = pageLookups.length = 0;
      await pdfSearch.find('first missing term');
      const first = [...pageReads];
      pageReads.length = 0;
      await pdfSearch.find('second missing term');
      return { first, lookups: [...pageLookups], second: [...pageReads], search: pdfSearch.getState().search };
    });
    expect(result.first).toContain(pages - 1);
    expect(result.first.length).toBeGreaterThanOrEqual(pages - 2);
    expect(result.lookups.every((index: number) => index < 2)).toBe(true);
    expect(result.second).toHaveLength(0);
    expect(result.search).toMatchObject({ total: 0, pagesScanned: pages, searching: false });
    expect(server.requests.some(request => request.partial)).toBe(true);
    await page.evaluate(query => (window as any).pdfSearch.find(query), `page ${pages}`);
    await expect(page.locator(`.pdfv-page-slot[data-page-index="${pages - 1}"] mark.is-active`)).toHaveText(`page ${pages}`);
    await expect(firstPage).toHaveCount(0);
    const afterJump = await page.evaluate(async () => {
      const { pdfSearch, pageReads } = window as any;
      pageReads.length = 0;
      await pdfSearch.find('page 1');
      return pageReads.includes(0);
    });
    expect(afterJump).toBe(false);
    await expect(firstPage.locator('mark.is-active')).toHaveText('page 1');
    await page.evaluate(() => (window as any).pdfSearch.destroy());
  } finally { await server.close(); }
});

test('finds visible PDF text while an earlier page is waiting for bytes', async ({ page }) => {
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const text = ['Opening page', 'Held needle', 'Visible needle', 'Other text', 'Another needle'];
  const bytes = Buffer.from(createPdfFixture(text.length, false, 0, (index: number) =>
    `${padding}% Page ${index + 1} midpoint\n${padding}BT /F1 24 Tf 40 740 Td (${text[index]}) Tj ET\n`, 4, 0));
  const offset = bytes.indexOf('% Page 2 midpoint');
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  const held = () => server.requests.find(request => request.partial && request.begin <= offset && request.end > offset);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none', initialScale: .1 });
      Object.assign(window, { pdfSearch: session, searchSettled: false });
      await session.load(source, { descriptor: { source, name: 'visible-search.pdf' } });
    }, { moduleUrl, source: server.url });
    await expect.poll(() => held()?.bytesSent).toBe(0);
    await expect(page.locator('.pdfv-page-slot[data-page-index="2"] .pdfv-text-layer[data-rendered="true"]')).toHaveText(text[2]);
    await expect(page.locator('.pdfv-page-slot[data-page-index="4"] .pdfv-text-layer[data-rendered="true"]')).toHaveText(text[4]);
    await page.evaluate(() => {
      const session = (window as any).pdfSearch;
      const messages = session.document._transport.messageHandler, send = messages.sendWithStream.bind(messages);
      messages.sendWithStream = (action: string, data: { pageIndex?: number }, ...rest: unknown[]) => {
        if (action === 'GetTextContent' && data.pageIndex === 1) (window as any).heldPageStreamOpened = true;
        return send(action, data, ...rest);
      };
      void session.find('missing phrase');
    });
    await expect.poll(() => page.evaluate(() => (window as any).heldPageStreamOpened)).toBe(true);
    await page.evaluate(() => {
      void (window as any).pdfSearch.find('needle').then(() => { (window as any).searchSettled = true; });
    });
    const active = page.locator('.pdfv-search-match.is-active');
    await expect(page.locator('.pdfv-page-slot[data-page-index="2"]').locator(active)).toHaveText('needle');
    const search = () => page.evaluate(() => (window as any).pdfSearch.getState().search);
    await expect.poll(search).toMatchObject({ total: 2, activeIndex: 0, searching: true });
    await page.evaluate(() => (window as any).pdfSearch.findNext());
    await expect(page.locator('.pdfv-page-slot[data-page-index="4"]').locator(active)).toHaveText('needle');
    expect(held()?.bytesSent).toBe(0);
    server.resumeRanges();
    await expect.poll(() => page.evaluate(() => (window as any).searchSettled)).toBe(true);
    expect(held()?.cancelled).toBe(false);
    expect(await search()).toMatchObject({ total: 3, activeIndex: 2, pagesScanned: text.length, searching: false });
    await expect(page.locator('.pdfv-page-slot[data-page-index="4"]').locator(active)).toHaveText('needle');
    await page.evaluate(() => (window as any).pdfSearch.findNext());
    await expect(page.locator('.pdfv-page-slot[data-page-index="1"]').locator(active)).toHaveText('needle');
    await page.evaluate(() => (window as any).pdfSearch.find(''));
    await expect(active).toHaveCount(0);
    await page.evaluate(() => (window as any).pdfSearch.destroy());
  } finally { await server.close(); }
});

test('finds untouched offscreen PDF pages while an earlier range remains paused', async ({ page }) => {
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const bytes = Buffer.from(createPdfFixture(12, false, 0, (index: number) => {
    const text = [1, 6, 10].includes(index) ? `Needle on page ${index + 1}` : `Document page ${index + 1}`;
    return `${padding}% Page ${index + 1} midpoint\n${padding}BT /F1 24 Tf 40 740 Td (${text}) Tj ET\n`;
  }, 4, 0));
  const offset = bytes.indexOf('% Page 2 midpoint');
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offset);
  const held = () => server.requests.find(request => request.partial && request.begin <= offset && request.end > offset);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none', initialScale: .75 });
      Object.assign(window, { pdfSearch: session, searchSettled: false });
      await session.load(source, { descriptor: { source, name: 'offscreen-search.pdf' } });
    }, { moduleUrl, source: server.url });
    const search = () => page.evaluate(() => (window as any).pdfSearch.getState().search);
    const matches = (index: number, active = false) => page.locator(
      `.pdfv-page-slot[data-page-index="${index}"] .pdfv-search-match${active ? '.is-active' : ''}`);
    await expect(page.locator('.pdfv-page-slot[data-page-index="6"], .pdfv-page-slot[data-page-index="10"]')).toHaveCount(0);
    expect(server.requests.some(request => request.partial && [7, 11].some(number => {
      const marker = bytes.indexOf(`% Page ${number} midpoint`);
      return request.begin <= marker && marker < request.end;
    }))).toBe(false);
    await page.evaluate(() => {
      void (window as any).pdfSearch.find('needle').then(() => { (window as any).searchSettled = true; });
    });
    await expect.poll(() => held()?.bytesSent).toBe(0);
    await expect.poll(search).toMatchObject({ total: 2, pagesScanned: 11, activeIndex: 0, searching: true });
    await expect(matches(6, true)).toHaveText('Needle');
    await page.evaluate(() => (window as any).pdfSearch.findNext());
    await expect(matches(10, true)).toHaveText('Needle');
    expect(held()?.bytesSent).toBe(0);
    server.resumeRanges();
    await expect.poll(() => page.evaluate(() => (window as any).searchSettled)).toBe(true);
    expect(await search()).toMatchObject({ total: 3, activeIndex: 2, pagesScanned: 12, searching: false });
    await expect(matches(10, true)).toHaveText('Needle');
    await page.evaluate(() => (window as any).pdfSearch.findNext());
    await expect(matches(1, true)).toHaveText('Needle');
    await page.evaluate(() => (window as any).pdfSearch.destroy());
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('finds offscreen PDF matches while several earlier page reads are idle', async ({ page }) => {
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const pages = 12;
  const bytes = Buffer.from(createPdfFixture(pages, false, 0, (index: number) => {
    const text = [1, 2, 3, 6, 10].includes(index) ? `Needle on page ${index + 1}` : `Page ${index + 1}`;
    return `${padding}% Page ${index + 1} midpoint\n${padding}BT /F1 24 Tf 40 740 Td (${text}) Tj ET\n`;
  }, 4, 0));
  const offsets = Array.from({ length: pages }, (_, i) => bytes.indexOf(`% Page ${i + 1} midpoint`));
  const server = await servePdfFixture(bytes);
  const requests = (index: number) => server.requests.filter(request =>
    request.partial && request.begin <= offsets[index] && offsets[index] < request.end);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:500px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'stalled-search.pdf' } });
      Object.assign(window, { stalledSearch: session, stalledSearchDone: false });
    }, { moduleUrl, source: server.url });
    const run = (query: string) => page.evaluate(query => {
      (window as any).stalledSearchDone = false;
      void (window as any).stalledSearch.find(query).then(() => { (window as any).stalledSearchDone = true; });
    }, query);
    const search = () => page.evaluate(() => (window as any).stalledSearch.getState().search);
    const selected = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"] .pdfv-search-match.is-active`);
    const held = [1, 2, 3, 4];
    server.pauseRanges(held.map(index => offsets[index]));
    await run('missing');
    await expect.poll(() => held.map(index => requests(index)[0]?.bytesSent)).toEqual([0, 0, 0, 0]);
    expect(requests(5)).toHaveLength(0);
    expect(await search()).toMatchObject({ total: 0, pagesScanned: 1, searching: true });
    await page.evaluate(() => (window as any).stalledSearch.find(''));
    await expect.poll(() => held.map(index => requests(index)[0]?.cancelled)).toEqual([true, true, true, true]);
    await expect.poll(() => page.evaluate(() => (window as any).stalledSearchDone)).toBe(true);

    const earlier = held.slice(0, 3);
    server.pauseRanges(earlier.map(index => offsets[index]));
    await run('needle');
    await expect.poll(search).toMatchObject({ total: 2, pagesScanned: 9, activeIndex: 0, searching: true });
    await expect(selected(6)).toHaveText('Needle');
    await page.evaluate(() => (window as any).stalledSearch.findNext());
    await expect(selected(10)).toHaveText('Needle');
    expect(earlier.map(index => requests(index)[1]?.bytesSent)).toEqual([0, 0, 0]);
    server.resumeRanges();
    await expect.poll(search).toMatchObject({ total: 5, activeIndex: 4, pagesScanned: pages, searching: false });
    await expect(selected(10)).toHaveText('Needle');
    await page.evaluate(() => (window as any).stalledSearch.findNext());
    await expect(selected(1)).toHaveText('Needle');
    await page.evaluate(() => (window as any).stalledSearch.destroy());
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('releases PDF text stream state when cancellation crosses the worker close', async ({ page }) => {
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  const status = await page.evaluate(async ({ moduleUrl, bytes }) => {
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;width:800px;height:600px';
    document.body.replaceChildren(host);
    const session = new PdfPreviewSession(host), source = new Uint8Array(bytes);
    const originalWorker = window.Worker;
    const closed = new Set<number>();
    let cancel: ((id: number) => void) | undefined;
    window.Worker = new Proxy(originalWorker, {
      construct(target, args) {
        const worker = Reflect.construct(target, args) as Worker;
        worker.addEventListener('message', ({ data }) => {
          if (data?.stream !== 3) return;
          closed.add(data.streamId);
          cancel?.(data.streamId);
        });
        return worker;
      }
    });
    try {
      await session.load(source, { descriptor: { source, name: 'closing-stream.pdf' } });
      const pdf = (session as any).document;
      const handler = pdf._transport.messageHandler;
      const proxy = await pdf.getPage(8);
      const id = handler.streamId;
      const reader = proxy.streamTextContent().getReader();
      const result = await new Promise<string>(resolve => {
        const timeout = setTimeout(() => resolve('not acknowledged'), 1000);
        cancel = stream => {
          if (stream !== id) return;
          void reader.cancel(new Error('No longer needed')).then(() => {
            clearTimeout(timeout);
            resolve('acknowledged');
          }, error => {
            clearTimeout(timeout);
            resolve(String(error));
          });
        };
      });
      reader.releaseLock();
      const retry = await proxy.getTextContent();
      return { result, removed: !handler.streamControllers[id], closeReceived: closed.has(id), text: retry.items[0].str };
    } finally { session.destroy(); window.Worker = originalWorker; }
  }, { moduleUrl, bytes: [...createPdfFixture(12)] });
  expect(status).toEqual({ result: 'acknowledged', removed: true, closeReceived: true, text: 'Document page 8' });
});

test('reuses newly visible PDF text and releases superseded offscreen search reads', async ({ page }) => {
  const pages = 18, heldPages = [3, 6], later = 11;
  const bytes = createPdfFixture(pages, false, 0, (index: number) => {
    const text = [0, ...heldPages, later].includes(index) ? `Needle on page ${index + 1}` : `Document page ${index + 1}`;
    return `BT /F1 24 Tf 40 740 Td (${text}) Tj ET\n`;
  }, 0, 0);
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes, heldPages }) => {
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;width:800px;height:600px';
    document.body.replaceChildren(host);
    const session = new PdfPreviewSession(host, { fit: 'none' });
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'search-handoff.pdf' } });
    const state = { session, streams: new Map<number, ReadableStream>(), cancelled: [] as number[], settled: false };
    Object.assign(window, { searchHandoff: state });
    const messages = (session as any).document._transport.messageHandler, send = messages.sendWithStream.bind(messages);
    messages.sendWithStream = (action: string, data: { pageIndex: number; filensSearch?: boolean }, ...rest: unknown[]) => {
      const stream = send(action, data, ...rest) as ReadableStream;
      if (action !== 'GetTextContent' || !data.filensSearch || !heldPages.includes(data.pageIndex)) return stream;
      const reader = stream.getReader();
      const held = new ReadableStream({
        cancel(reason) {
          state.cancelled.push(data.pageIndex);
          void reader.cancel(reason).catch(() => {});
          reader.releaseLock();
          return new Promise<void>(() => {});
        }
      });
      state.streams.set(data.pageIndex, held);
      return held;
    };
    void session.find('needle').then(() => { state.settled = true; });
  }, { moduleUrl, bytes: [...bytes], heldPages });
  const status = () => page.evaluate(() => (window as any).searchHandoff.session.getState().search);
  const cancelled = () => page.evaluate(() => (window as any).searchHandoff.cancelled);
  const slot = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
  await expect.poll(() => page.evaluate(() => (window as any).searchHandoff.streams.size)).toBe(2);
  await expect.poll(status).toMatchObject({ total: 1, searching: true });

  await page.evaluate(index => (window as any).searchHandoff.session.goToPage(index), heldPages[0]);
  await expect(slot(heldPages[0]).locator('.pdfv-text-layer[data-rendered="true"]')).toContainText('Needle');
  await expect(slot(heldPages[0]).locator('mark.pdfv-search-match')).toHaveText('Needle');
  await expect.poll(cancelled).toEqual([heldPages[0]]);
  await expect.poll(status).toMatchObject({ total: 3, pagesScanned: pages - 1, searching: true });

  await page.evaluate(index => (window as any).searchHandoff.session.goToPage(index), heldPages[1]);
  await expect(slot(heldPages[1]).locator('mark.pdfv-search-match')).toHaveText('Needle');
  await expect.poll(cancelled).toEqual(heldPages);
  await expect.poll(status).toMatchObject({ total: 4, pagesScanned: pages, searching: false });
  expect(await page.evaluate(() => {
    const { settled, streams } = (window as any).searchHandoff;
    return settled && [...streams.values()].every(stream => !stream.locked);
  })).toBe(true);
  for (const index of [...heldPages, later]) {
    await page.evaluate(() => (window as any).searchHandoff.session.findNext());
    await expect(slot(index).locator('mark.is-active')).toHaveText('Needle');
  }
});

test('releases the cutoff PDF range while an earlier search page is still reading', async ({ page }) => {
  const { bytes, cutoffPage, offsets: [earlierBody, earlierTail, cutoffTail] } = createPdfSearchCutoffRangeFixture();
  const server = await servePdfFixture(bytes);
  server.pauseRanges([earlierBody, earlierTail, cutoffTail]);
  const reads = (offset: number) => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { pdfSearch: session });
      await session.load(source, { descriptor: { source, name: 'cutoff.pdf' } });
      void session.find('x');
    }, { moduleUrl, source: server.url });
    const state = () => page.evaluate(() => (window as any).pdfSearch.getState().search);
    await expect.poll(() => reads(cutoffTail)[0]?.bytesSent).toBe(0);
    await expect.poll(async () => (await state()).total).toBeGreaterThan(4_000);
    expect(await state()).toMatchObject({ searching: true, truncated: false });
    expect(reads(earlierBody)[0]).toMatchObject({ bytesSent: 0, cancelled: false });
    server.resumeRanges(earlierBody);
    await expect.poll(() => reads(cutoffTail)[0]?.cancelled).toBe(true);
    await expect.poll(() => reads(earlierTail)[0]?.bytesSent).toBe(0);
    expect(reads(earlierTail)[0].cancelled).toBe(false);
    expect(await state()).toMatchObject({ total: 10_000, searching: true, truncated: true });

    server.resumeRanges(earlierTail);
    await expect.poll(state).toMatchObject({ total: 10_000, searching: false, truncated: true, pagesScanned: cutoffPage });
    expect((await state()).error).toBeUndefined();
    expect(reads(cutoffTail)[0].bytesSent).toBe(0);
    server.resumeRanges();
    await page.evaluate(() => (window as any).pdfSearch.find('Tail remains searchable'));
    await expect(page.locator(`.pdfv-page-slot[data-page-index="${cutoffPage - 1}"] mark.is-active`)).toHaveText('Tail remains searchable');
    expect(reads(cutoffTail).some(read => read.bytesSent > 0)).toBe(true);
  } finally {
    await page.evaluate(() => (window as any).pdfSearch?.destroy()).catch(() => {});
    await server.close();
  }
});

test('exposes localized find controls with keyboard navigation, clearing and source cleanup', async ({ page }) => {
  await page.goto('./?view=preview&lang=zh_CN');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({ name: 'search.pdf', mimeType: 'application/pdf', buffer: Buffer.from(createPdfFixture(100)) });
  await expect(page.locator('canvas.pdfv-page[data-rendered="true"]').first()).toBeVisible();
  await page.locator('.pdfv-preview').focus();
  await page.keyboard.press('Control+f');
  const input = page.getByRole('searchbox', { name: '在文档中查找', exact: true });
  await expect(input).toBeFocused();
  await input.fill('Document page'); await input.press('Enter');
  const output = page.locator('.pdfv-search-controls output');
  await expect(output).toHaveText('1 / 100');
  await page.getByRole('button', { name: '下一处匹配', exact: true }).click();
  await expect(output).toHaveText('2 / 100');
  await input.press('Shift+Enter'); await expect(output).toHaveText('1 / 100');
  await page.getByRole('button', { name: '上一处匹配', exact: true }).click();
  await expect(output).toHaveText('100 / 100');
  await expect(page.locator('.pdfv-page-slot[data-page-index="99"] .is-active')).toHaveCount(1);
  await input.fill('no match'); await input.fill('page 100');
  await expect(output).toHaveText('1 / 1');
  await page.getByRole('button', { name: 'Switch to English', exact: true }).click();
  const englishInput = page.getByRole('searchbox', { name: 'Find in document', exact: true });
  await expect(englishInput).toHaveValue('page 100');
  await expect(output).toHaveText('1 / 1');
  await expect(page.locator('.pdfv-search-match.is-active')).toHaveText('page 100');
  await englishInput.press('Escape');
  await expect(page.locator('.pdfv-search-controls')).not.toHaveAttribute('open');
  await expect(page.locator('.pdfv-search-match')).toHaveCount(0);
  await page.getByRole('button', { name: 'CSV', exact: true }).click();
  await expect(page.locator('.xlsxv-table')).toBeVisible();
  await expect(page.locator('.pdfv-search-controls')).toHaveCount(0);
});
