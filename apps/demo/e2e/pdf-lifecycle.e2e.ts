import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createPdfCMapFixture, createPdfDctFixture, createPdfFixture, createPdfIccFixture, createPdfImagePageFixture, createPdfJbig2Fixture, createPdfMeshShadingFixture,
  createPdfJpeg2000Fixture, samplePdfIccCanvas, samplePdfJbig2Canvas } from '../../../packages/pdf/test/fixtures/document.mjs';
import { createPdfPageTreeRangeFixture, createWidePdfRangeFixture, servePdfFixture } from '../../../packages/pdf/test/fixtures/range-source.mjs';

test('loads predefined PDF character maps on demand for text selection and search', async ({ page }) => {
  const maps = new Set<string>();
  page.on('request', request => {
    const asset = new URL(request.url()).pathname.split('/').at(-1);
    if (asset?.endsWith('.bcmap')) maps.add(asset);
  });
  await page.goto('./?view=preview&lang=en');
  const upload = page.getByLabel('Import files', { exact: true });
  const layer = page.locator('.pdfv-text-layer[data-rendered="true"]');
  await upload.setInputFiles({ name: 'plain.pdf', mimeType: 'application/pdf', buffer: Buffer.from(createPdfFixture(1)) });
  await expect(layer).toHaveText('Document page 1');
  expect(maps.size).toBe(0);

  await upload.setInputFiles({ name: 'adobe-gb1.pdf', mimeType: 'application/pdf', buffer: Buffer.from(createPdfCMapFixture()) });
  await expect(layer.filter({ hasText: 'Latin page' })).toHaveCount(1);
  await page.locator('.pdfv-search-controls summary').click();
  const find = page.getByRole('searchbox', { name: 'Find in document', exact: true });
  await find.fill('中文');
  await find.press('Enter');
  await expect(page.locator('.pdfv-search-controls output')).toHaveText('1 / 1');
  await expect(layer.filter({ hasText: '中文' })).toHaveCount(1);
  await expect(page.locator('.pdfv-search-match.is-active')).toHaveText('中文');
  expect([...maps].sort()).toEqual(['Adobe-GB1-UCS2.bcmap', 'GBKp-EUC-H.bcmap']);
});

test('loads and renders the PDF image decoder needed by each document', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => {
    const filename = new URL(request.url()).pathname.split('/').at(-1);
    if (filename && ['openjpeg.wasm', 'jbig2.wasm', 'qcms_bg.wasm'].includes(filename)) requests.push(filename);
  });
  await page.goto('./?view=preview&lang=en');
  const upload = page.getByLabel('Import files', { exact: true });
  await upload.setInputFiles({ name: 'plain.pdf', mimeType: 'application/pdf', buffer: Buffer.from(createPdfFixture(1)) });
  await expect(page.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Document page 1');
  expect(requests).toHaveLength(0);

  await upload.setInputFiles({ name: 'jpeg2000.pdf', mimeType: 'application/pdf', buffer: Buffer.from(createPdfJpeg2000Fixture()) });
  const canvas = page.locator('canvas.pdfv-page[data-rendered="true"]').first();
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => {
    const pixels = element.getContext('2d')!.getImageData(element.width >> 1, element.height >> 1, 1, 1).data;
    return Math.max(...pixels.map((value, index) => Math.abs(value - [25, 75, 211, 255][index])));
  })).toBeLessThanOrEqual(10);
  expect(requests).toEqual(['openjpeg.wasm']);

  await upload.setInputFiles({ name: 'jbig2.pdf', mimeType: 'application/pdf', buffer: Buffer.from(createPdfJbig2Fixture()) });
  await expect.poll(() => canvas.evaluate(samplePdfJbig2Canvas)).toEqual([0, 255, 255, 0]);
  expect(requests).toEqual(['openjpeg.wasm', 'jbig2.wasm']);

  await upload.setInputFiles({ name: 'icc.pdf', mimeType: 'application/pdf', buffer: Buffer.from(createPdfIccFixture()) });
  await expect.poll(async () => Math.max(...await canvas.evaluate(samplePdfIccCanvas))).toBeLessThanOrEqual(2);
  expect(requests).toEqual(['openjpeg.wasm', 'jbig2.wasm', 'qcms_bg.wasm']);
});

for (const fallback of [false, true]) test(`renders protected JPEG pixels after scratch cleanup (main thread: ${fallback})`, async ({ page }) => {
  const encrypted = await readFile(resolve('packages/pdf/test/fixtures/permission-jpeg.pdf'));
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  if (fallback) await page.addInitScript(() => {
    window.Worker = new Proxy(Worker, { construct() { throw new DOMException('Worker blocked by test', 'SecurityError'); } });
    Object.defineProperty(window, 'ImageDecoder', { value: undefined });
    const jpegBlocks: Int16Array[] = [];
    window.Int16Array = new Proxy(Int16Array, {
      construct(target, args) {
        const buffer = Reflect.construct(target, args) as Int16Array;
        if (args[0] === 384 && new Error().stack?.includes('prepareComponents')) jpegBlocks.push(buffer);
        return buffer;
      }
    });
    Object.assign(window, { jpegBlocksCleared: () => jpegBlocks.map(buffer => buffer.every(value => value === 0)) });
  });
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, plain, encrypted }) => {
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    document.body.replaceChildren();
    const open = async (name: string, bytes: number[], sensitive?: boolean) => {
      const host = document.createElement('div');
      host.id = name;
      host.style.cssText = 'width:320px;height:260px;display:inline-block';
      document.body.append(host);
      const preview = new PdfPreviewSession(host);
      const source = new Uint8Array(bytes);
      await preview.load(source, { descriptor: { name: `${name}.pdf`, source, sensitive } });
    };
    await open('plain-jpeg', plain);
    await open('sensitive-jpeg', plain, true);
    await open('encrypted-jpeg', encrypted);
  }, { moduleUrl, plain: [...createPdfDctFixture()], encrypted: [...encrypted] });
  for (const id of ['plain-jpeg', 'sensitive-jpeg', 'encrypted-jpeg']) {
    const canvas = page.locator(`#${id} canvas[data-rendered="true"]`);
    await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => {
      const context = element.getContext('2d')!;
      return [1, 3].map(x => Array.from(context.getImageData(element.width * x / 4, element.height / 2, 1, 1).data));
    })).toEqual([[45, 45, 45, 255], [183, 183, 183, 255]]);
  }
  if (fallback) expect(await page.evaluate(() => Reflect.get(window, 'jpegBlocksCleared')())).toEqual([false, true, true]);
  expect(errors).toEqual([]);
});

for (const [name, fixture] of [
  ['OpenJPEG', createPdfJpeg2000Fixture], ['JBIG2', createPdfJbig2Fixture], ['QCMS', createPdfIccFixture]
] as const) {
  test(`clears closed protected ${name} WASM instances in the main-thread fallback`, async ({ page }) => {
    const errors: string[] = [];
    let iccReads = 0;
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/qcms_bg.wasm')) iccReads++; });
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, bytes }) => {
      window.Worker = new Proxy(Worker, { construct() { throw new DOMException('Worker blocked by test', 'SecurityError'); } });
      const memories: WebAssembly.Memory[] = [];
      const recordMemory = (instance: WebAssembly.Instance) => {
        const memory = Object.values(instance.exports).find(value => value instanceof WebAssembly.Memory);
        if (memory) memories.push(memory);
      };
      WebAssembly.Instance = new Proxy(WebAssembly.Instance, {
        construct(Instance, args: [WebAssembly.Module, WebAssembly.Imports?]) {
          const instance = new Instance(...args);
          recordMemory(instance);
          return instance;
        }
      });
      let gate: { promise: Promise<void>; resolve(): void } | undefined;
      WebAssembly.instantiate = new Proxy(WebAssembly.instantiate, {
        async apply(instantiate, receiver, args) {
          const result = await Reflect.apply(instantiate, receiver, args);
          recordMemory(result.instance ?? result);
          await gate?.promise;
          return result;
        }
      });
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const documents = new Map<number, { preview: InstanceType<typeof PdfPreviewSession>; load: Promise<void> }>();
      document.body.replaceChildren();
      Object.assign(window, { codecProbe: {
        open(id: number, sensitive: boolean) {
          const host = document.createElement('div');
          host.style.cssText = 'width:400px;height:220px;display:inline-block';
          host.id = `codec-${id}`;
          document.body.append(host);
          const preview = new PdfPreviewSession(host);
          const source = new Uint8Array(bytes);
          documents.set(id, { preview, load: preview.load(source, { descriptor: { name: `${id}.pdf`, source, sensitive } }) });
        },
        async close(id: number) {
          const { preview, load } = documents.get(id)!;
          const task = Reflect.get(preview, 'loadingTask');
          const destroy = task.destroy.bind(task);
          let released: Promise<void> | undefined;
          task.destroy = () => { released = destroy(); return released; };
          preview.destroy();
          if (!released) throw new Error('PDF loading task was not closed');
          await Promise.all([released, load]);
          documents.delete(id);
        },
        hold: () => { gate = Promise.withResolvers<void>(); },
        release: () => { gate?.resolve(); gate = undefined; },
        zoom: (id: number) => documents.get(id)!.preview.setScale(1.5),
        cleared: () => memories.map(memory => new Uint8Array(memory.buffer).every(byte => byte === 0))
      } });
    }, { moduleUrl, bytes: [...fixture()] });
    const memoryStates = () => page.evaluate(() => Reflect.get(window, 'codecProbe').cleared());
    await page.evaluate(() => Reflect.get(window, 'codecProbe').open(1, true));
    await expect(page.locator('#codec-1 canvas[data-rendered="true"]')).toBeVisible();
    await page.evaluate(() => Reflect.get(window, 'codecProbe').open(2, false));
    await expect(page.locator('#codec-2 canvas[data-rendered="true"]')).toBeVisible();
    await expect.poll(memoryStates).toEqual([false, false]);
    await page.evaluate(() => Reflect.get(window, 'codecProbe').close(1));
    await expect.poll(memoryStates).toEqual([true, false]);
    if (name === 'QCMS') {
      const canvas = page.locator('#codec-2 canvas[data-rendered="true"]');
      const width = await canvas.evaluate((element: HTMLCanvasElement) => element.width);
      await page.evaluate(() => Reflect.get(window, 'codecProbe').zoom(2));
      await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.width)).toBeGreaterThan(width);
      await expect.poll(async () => Math.max(...await canvas.evaluate(samplePdfIccCanvas))).toBeLessThanOrEqual(2);
      await page.evaluate(() => Reflect.get(window, 'codecProbe').close(2));
      expect(await memoryStates()).toEqual([true, false]);
      expect(iccReads).toBe(1);
      expect(errors).toEqual([]);
      return;
    }
    await page.evaluate(async () => {
      const probe = Reflect.get(window, 'codecProbe');
      await probe.close(2);
      probe.hold();
      probe.open(3, true);
    });
    await expect.poll(memoryStates).toEqual([true, false, false]);
    await page.evaluate(async () => {
      const probe = Reflect.get(window, 'codecProbe');
      await probe.close(3);
      probe.release();
    });
    await expect.poll(memoryStates).toEqual([true, false, true]);
    expect(errors).toEqual([]);
  });
}

test('closes a main-thread PDF while its ICC converter is pending', async ({ page }) => {
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    window.Worker = new Proxy(Worker, { construct() { throw new DOMException('Worker blocked by test', 'SecurityError'); } });
    const nativeFetch = window.fetch.bind(window);
    let reads = 0;
    window.fetch = (input, options) => {
      if (String(input).endsWith('/qcms_bg.wasm') && ++reads === 1) return new Promise<Response>(() => {});
      return nativeFetch(input, options);
    };
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.id = 'icc-preview';
    host.style.cssText = 'width:640px;height:400px';
    document.body.replaceChildren(host);
    const first = new PdfPreviewSession(host);
    const source = new Uint8Array(bytes);
    const firstLoad = first.load(source, { descriptor: { name: 'first.pdf', source } });
    Object.assign(window, { iccProbe: {
      reads: () => reads,
      async replace() {
        const task = Reflect.get(first, 'loadingTask');
        const destroy = task.destroy.bind(task);
        let released: Promise<void> | undefined;
        task.destroy = () => { released = destroy(); return released; };
        first.destroy();
        if (!released) throw new Error('PDF loading task was not closed');
        await Promise.all([released, firstLoad]);
        const next = new PdfPreviewSession(host);
        const nextSource = new Uint8Array(bytes);
        await next.load(nextSource, { descriptor: { name: 'second.pdf', source: nextSource } });
      }
    } });
  }, { moduleUrl, bytes: [...createPdfIccFixture()] });
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'iccProbe').reads())).toBe(1);
  await page.evaluate(() => Reflect.get(window, 'iccProbe').replace());
  const canvas = page.locator('#icc-preview canvas.pdfv-page[data-rendered="true"]').first();
  await expect.poll(async () => Math.max(...await canvas.evaluate(samplePdfIccCanvas))).toBeLessThanOrEqual(2);
  expect(await page.evaluate(() => Reflect.get(window, 'iccProbe').reads())).toBe(2);
});

test('keeps PDF fit controls reachable in a narrow host on a desktop viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'mixed.pdf', mimeType: 'application/pdf',
    buffer: Buffer.from(createPdfFixture(3, true)) });
  await page.getByRole('button', { name: 'Show toolbar', exact: true }).click();
  const shell = page.locator('.pptxv-generic-shell');
  const canvas = shell.locator('.pdfv-page-slot[data-page-index="0"] canvas[data-rendered="true"]');
  await expect(canvas).toBeVisible();
  await shell.locator('[data-action="fit-width"]').click();
  await shell.evaluate(element => { Object.assign(element.style, { width: '440px', height: '490px' }); });
  const geometry = () => shell.locator('.pdfv-preview').evaluate(element => {
    const rendered = element.querySelector('.pdfv-page-slot[data-page-index="0"] canvas[data-rendered="true"]');
    return { width: rendered?.getBoundingClientRect().width ?? NaN, viewport: element.clientWidth };
  });
  await expect.poll(async () => { const { width, viewport } = await geometry(); return Math.abs(width - viewport); }).toBeLessThanOrEqual(1);
  await shell.locator('[data-action="fit-contain"]').click({ timeout: 5000 });
  await expect.poll(async () => { const { width, viewport } = await geometry(); return viewport - width; }).toBeGreaterThan(20);
});

test('isolates page navigation and search across simultaneous PDF previews', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const server = await servePdfFixture(createPdfFixture(127, true, 0, undefined, 16));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    const short = [...createPdfFixture(3, false, 0, (index, height) =>
      `1 1 1 rg BT /F1 24 Tf 40 ${height - 60} Td (Short document page ${index + 1}) Tj ET\n`)];
    await page.evaluate(async ({ moduleUrl, url, short }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = (name: string) => {
        const element = document.createElement('div');
        element.id = name;
        element.style.cssText = 'width:600px;height:480px';
        return element;
      };
      const longHost = host('long-pdf'), shortHost = host('short-pdf');
      document.body.replaceChildren(longHost, shortHost);
      const long = new PdfPreviewSession(longHost), brief = new PdfPreviewSession(shortHost);
      await long.load(url, { descriptor: { name: 'long.pdf', source: url } });
      const bytes = new Uint8Array(short);
      await brief.load(bytes, { descriptor: { name: 'short.pdf', source: bytes } });
      Object.assign(window, { concurrentPdfs: { long, brief } });
      long.goToPage(126);
      brief.goToPage(2);
    }, { moduleUrl, url: server.url, short });
    const text = (id: string, index: number) => page.locator(`#${id} .pdfv-page-slot[data-page-index="${index}"] .pdfv-text-layer[data-rendered="true"]`);
    await expect(text('long-pdf', 126)).toHaveText('Document page 127');
    await expect(text('short-pdf', 2)).toHaveText('Short document page 3');
    const searches = await page.evaluate(async () => {
      const { long, brief } = (window as any).concurrentPdfs;
      await Promise.all([long.find('Document page 87'), brief.find('Short document page 2')]);
      return [long.getState().search, brief.getState().search];
    });
    expect(searches).toMatchObject([{ pageCount: 127, total: 1 }, { pageCount: 3, total: 1 }]);
    await expect(text('long-pdf', 86).locator('mark.is-active')).toHaveText('Document page 87');
    await expect(text('short-pdf', 1).locator('mark.is-active')).toHaveText('Short document page 2');
    await page.evaluate(async () => {
      const { long, brief } = (window as any).concurrentPdfs;
      await brief.destroy();
      long.goToPage(112);
    });
    await expect(page.locator('#short-pdf')).toBeEmpty();
    await expect(text('long-pdf', 112)).toHaveText('Document page 113');
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('releases offscreen PDF page proxies and reuses their geometry on return', async ({ page }) => {
  const server = await servePdfFixture(createPdfFixture(81, true, 0, undefined, 10));
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'page-cache.pdf' } });
      const documentProxy = (session as any).document;
      Object.assign(window, { pageCachePdf: { session, documentProxy } });
    }, { moduleUrl, source: server.url });
    const visit = async (index: number) => {
      await page.evaluate(index => (window as any).pageCachePdf.session.goToPage(index), index);
      const slot = page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
      await expect(slot.locator('canvas[data-rendered="true"]')).toHaveCount(1);
      await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(`Document page ${index + 1}`);
    };
    await visit(40);
    await page.evaluate(async () => {
      const state = (window as any).pageCachePdf;
      state.proxy = await state.documentProxy.getPage(41);
    });
    const width = await page.locator('canvas[data-page-index="40"]').evaluate(element => (element as HTMLCanvasElement).width);
    await visit(80);
    await expect(page.locator('.pdfv-page-slot[data-page-index="40"]')).toHaveCount(0);
    expect(await page.evaluate(() => {
      const { proxy } = (window as any).pageCachePdf;
      return { destroyed: proxy.destroyed, drawingIntents: proxy._intentStates.size };
    })).toEqual({ destroyed: true, drawingIntents: 0 });
    await page.evaluate(() => {
      const state = (window as any).pageCachePdf;
      const messages = state.documentProxy._transport.messageHandler;
      state.geometryReads = 0;
      for (const method of ['sendWithPromise', 'sendWithStream']) {
        const send = messages[method].bind(messages);
        messages[method] = (action: string, data: { pageIndex?: number }, ...rest: unknown[]) => {
          if (action === 'GetPage' && data?.pageIndex === 40) state.geometryReads++;
          return send(action, data, ...rest);
        };
      }
    });
    await visit(40);
    expect(await page.locator('canvas[data-page-index="40"]').evaluate(element => (element as HTMLCanvasElement).width)).toBe(width);
    expect(await page.evaluate(async () => {
      const { documentProxy, proxy, session, geometryReads } = (window as any).pageCachePdf;
      const reconstructed = await documentProxy.getPage(41);
      await session.destroy();
      return { geometryReads, reconstructed: reconstructed !== proxy };
    })).toEqual({ geometryReads: 0, reconstructed: true });
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('bounds offscreen PDF proxy metadata and reloads an evicted page on navigation', async ({ page }) => {
  const server = await servePdfFixture(createPdfFixture(401, true, 0, undefined, 16, 1));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'page-cache.pdf' } });
      Object.assign(window, { boundedPdf: { session, pdf: (session as any).document } });
    }, { moduleUrl, source: server.url });
    const slot = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
    const visit = async (index: number) => {
      await page.evaluate(index => (window as any).boundedPdf.session.goToPage(index), index);
      await expect(slot(index).locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(`Document page ${index + 1}`);
    };
    await visit(19);
    const width = await slot(19).locator('canvas[data-rendered="true"]').evaluate(canvas => (canvas as HTMLCanvasElement).width);
    await page.evaluate(async () => {
      const state = (window as any).boundedPdf;
      state.oldRef = (await state.pdf.getPage(20)).ref;
    });
    await visit(400);
    await expect(slot(19)).toHaveCount(0);
    expect(await page.evaluate(async () => {
      const { pdf, oldRef } = (window as any).boundedPdf;
      let recentRef;
      for (let number = 41; number <= 340; number++) {
        const proxy = await pdf.getPage(number);
        recentRef = proxy.ref;
        pdf._transport.releasePage(proxy);
      }
      return [pdf.cachedPageNumber(oldRef), pdf.cachedPageNumber(recentRef), await pdf.getPageIndex(oldRef)];
    })).toEqual([null, 340, 19]);
    await page.evaluate(() => {
      const state = (window as any).boundedPdf;
      state.requests = [];
      const messages = state.pdf._transport.messageHandler;
      const send = messages.sendWithStream.bind(messages);
      messages.sendWithStream = (action: string, data: { pageIndex?: number }, ...args: unknown[]) => {
        if (action === 'GetPage') state.requests.push(data.pageIndex);
        return send(action, data, ...args);
      };
    });
    await visit(339);
    await visit(19);
    expect(await slot(19).locator('canvas[data-rendered="true"]').evaluate(canvas => (canvas as HTMLCanvasElement).width)).toBe(width);
    expect(await page.evaluate(async () => {
      const { session, requests } = (window as any).boundedPdf;
      await session.destroy();
      return requests.filter((index: number) => index === 19 || index === 339);
    })).toEqual([19]);
  } finally { await server.close(); }
});

test('preserves PDF navigation after many mixed page heights are measured', async ({ page }) => {
  test.setTimeout(60_000);
  const server = await servePdfFixture(createPdfFixture(97, true, 0, undefined, 12));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.id = 'dense-pdf';
      host.style.cssText = 'width:720px;height:580px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'mixed-pages.pdf' } });
      Object.assign(window, { densePdf: session });
    }, { moduleUrl, source: server.url });
    const slot = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
    const canvas = (index: number) => slot(index).locator('canvas[data-rendered="true"]');
    const visit = async (index: number) => {
      await page.evaluate(index => (window as any).densePdf.goToPage(index), index);
      await expect(canvas(index)).toBeInViewport();
    };
    for (let index = 1; index < 97; index++) {
      if (index % 3) await visit(index);
    }
    expect(await page.evaluate(() => {
      const layout = (window as any).densePdf.layout;
      return [layout.sizes.length, layout.denseDeltas?.length];
    })).toEqual([194, 98]);
    await visit(79);
    await page.evaluate(() => {
      (window as any).densePdf.fit('width');
      document.getElementById('dense-pdf')!.style.width = '460px';
    });
    await expect.poll(() => page.locator('.pdfv-preview').evaluate(root => {
      const rendered = root.querySelector('.pdfv-page-slot[data-page-index="79"] canvas[data-rendered="true"]');
      return rendered ? Math.abs(rendered.getBoundingClientRect().width - root.clientWidth) : Infinity;
    })).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => (window as any).densePdf.getState().pageIndex)).toBe(79);
    await visit(15);
    await visit(96);
    await expect(slot(96).locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Document page 97');
    await page.evaluate(() => (window as any).densePdf.destroy());
  } finally { await server.close(); }
});

for (const dir of ['ltr', 'rtl']) test(`keeps the reading position inside a distant mixed-size PDF page (${dir})`, async ({ page }) => {
  const count = 15_000, index = 13_000;
  const server = await servePdfFixture(createPdfFixture(count, true, 0, undefined, 100, 0));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source, index, dir }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.id = 'pdf-reading-position';
      host.dir = dir;
      host.style.cssText = 'width:520px;height:400px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      await session.load(source, { descriptor: { source, name: 'mixed-pages.pdf' } });
      Object.assign(window, { positionPdf: session });
      session.goToPage(index);
    }, { moduleUrl, source: server.url, index, dir });
    const root = page.locator('.pdfv-preview');
    const slot = root.locator(`[data-page-index="${index}"].pdfv-page-slot`);
    const canvas = slot.locator('canvas[data-rendered="true"]');
    await expect(canvas).toBeInViewport();
    await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(`Document page ${index + 1}`);
    expect(await root.evaluate(element => element.scrollHeight)).toBe(8_000_000);
    await root.evaluate((element, dir) => {
      element.scrollTop += 135;
      element.scrollLeft = 120 - (dir === 'rtl' ? element.scrollWidth - element.clientWidth : 0);
    }, dir);
    const position = () => slot.evaluate(element => {
      const root = element.closest('.pdfv-preview')!;
      const viewport = root.getBoundingClientRect();
      const { left, top, width } = element.getBoundingClientRect();
      return { x: (viewport.left + root.clientLeft - left) * 800 / width, y: (viewport.top - top) * 800 / width, width };
    });
    await expect.poll(async () => (await position()).y).toBeGreaterThan(170);
    const before = await position();
    expect(before.x).toBeCloseTo(120, 0);
    expect(before.y).toBeLessThan(240);
    let previous = before;
    const samePosition = async () => {
      await expect(canvas).toBeInViewport();
      // Native scroll positions can round to whole pixels on the compressed track.
      await expect.poll(async () => {
        const current = await position();
        return Math.max(Math.abs(current.x - before.x), Math.abs(current.y - previous.y));
      }).toBeLessThan(4);
      previous = await position();
      expect(Math.abs(previous.y - before.y)).toBeLessThan(8);
    };
    await page.evaluate(() => (window as any).positionPdf.setScale(1.5));
    await expect.poll(async () => (await position()).width).toBe(1200);
    await samePosition();
    await page.evaluate(() => (window as any).positionPdf.fit('width'));
    await expect.poll(async () => (await position()).width).toBeLessThan(800);
    await samePosition();
    await page.locator('#pdf-reading-position').evaluate(host => {
      host.style.width = '430px';
      host.style.height = '680px';
    });
    await expect.poll(async () => (await position()).width).toBeLessThan(650);
    await samePosition();
    const activePage = () => page.evaluate(() => (window as any).positionPdf.getState().pageIndex);
    await expect.poll(activePage).toBe(index + 1);
    await page.evaluate(() => (window as any).positionPdf.setScale(1.3));
    await expect.poll(async () => (await position()).width).toBeLessThan(570);
    await samePosition();
    await page.locator('#pdf-reading-position').evaluate(host => { host.style.width = '740px'; });
    await expect.poll(async () => (await position()).width).toBeGreaterThan(940);
    await samePosition();
    await root.evaluate((element, dir) => {
      element.scrollLeft = dir === 'rtl' ? element.clientWidth - element.scrollWidth : 0;
    }, dir);
    await expect.poll(async () => Math.abs((await position()).x)).toBeLessThan(1);
    await page.evaluate(() => (window as any).positionPdf.setScale(1.5));
    await expect.poll(async () => (await position()).width).toBeGreaterThan(1080);
    await expect.poll(async () => Math.abs((await position()).x)).toBeLessThan(1);
    await page.evaluate(index => (window as any).positionPdf.goToPage(index), count - 1);
    await expect(root.locator(`.pdfv-page-slot[data-page-index="${count - 1}"] .pdfv-text-layer[data-rendered="true"]`))
      .toHaveText(`Document page ${count}`);
  } finally { await server.close(); }
});

test('discards late PDF images from a released page proxy when that page is revisited', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    const state = { messages: [] as any[], worker: undefined as Worker | undefined, replaying: false, closed: 0, session: undefined as any };
    Object.assign(window, { delayedPdfImages: state });
    window.Worker = new Proxy(window.Worker, {
      construct(target, args) {
        const worker = Reflect.construct(target, args) as Worker;
        worker.addEventListener('message', event => {
          if (state.replaying || event.data?.action !== 'obj' || event.data.data[1] !== 4) return;
          event.stopImmediatePropagation();
          state.messages.push(event.data);
          state.worker = worker;
        });
        return worker;
      }
    });
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'width:800px;height:600px';
    document.body.replaceChildren(host);
    const session = state.session = new PdfPreviewSession(host, { fit: 'none' });
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'late-image.pdf' } });
    session.goToPage(4);
  }, { moduleUrl, bytes: [...createPdfImagePageFixture()] });
  const held = () => page.evaluate(() => (window as any).delayedPdfImages.messages.length);
  const visit = (index: number) => page.evaluate(index => (window as any).delayedPdfImages.session.goToPage(index), index);
  const canvas = (index: number) => page.locator(`canvas[data-page-index="${index}"][data-rendered="true"]`);
  await expect.poll(held).toBe(1);
  await visit(11);
  await expect(canvas(11)).toHaveCount(1);
  await expect(page.locator('.pdfv-page-slot[data-page-index="4"]')).toHaveCount(0);
  await visit(4);
  await expect.poll(held).toBe(2);
  expect(await page.evaluate(() => {
    const state = (window as any).delayedPdfImages;
    const [stale, current] = state.messages;
    const [id, index, type, image, proxy] = stale.data;
    state.replaying = true;
    state.worker.dispatchEvent(new MessageEvent('message', { data: {
      ...stale, data: [id, index, type, { ...image, bitmap: { close() { state.closed++; } } }, proxy]
    } }));
    state.worker.dispatchEvent(new MessageEvent('message', { data: current }));
    image.bitmap?.close();
    return { sameId: id === current.data[0], closed: state.closed };
  })).toEqual({ sameId: true, closed: 1 });
  await expect(canvas(4)).toHaveCount(1);
  expect(await canvas(4).evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    return [...canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height * 0.3, 1, 1).data];
  })).toEqual([255, 0, 0, 255]);
  await page.evaluate(() => (window as any).delayedPdfImages.session.destroy());
  expect(errors).toEqual([]);
});

for (const kind of ['ordinary', 'container', 'owner restrictions'] as const) {
  test(`releases PDF render image buffers (${kind})`, async ({ page }) => {
    const bytes = kind === 'owner restrictions' ? await readFile('packages/pdf/test/fixtures/permission-images.pdf')
      : createPdfImagePageFixture([3, 7, 11]);
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/pdf-display.ts')}`, page.url()).href;
    const workerUrl = new URL('filens-pdf.worker.mjs', page.url()).href;
    const result = await page.evaluate(async ({ moduleUrl, workerUrl, bytes, kind }) => {
      const { getDocument, GlobalWorkerOptions } = await import(/* @vite-ignore */ moduleUrl);
      GlobalWorkerOptions.workerSrc = workerUrl;
      const task = getDocument({ data: new Uint8Array(bytes), isOffscreenCanvasSupported: false, filensSensitive: kind === 'container' });
      try {
        const pdf = await task.promise;
        const transport = pdf._transport, actions = transport.messageHandler.actionHandler;
        type Pixels = Uint8Array | Uint8ClampedArray;
        let local: Pixels, common: Pixels, commonMessage: unknown[];
        let hold: ((message: unknown[]) => void) | undefined;
        const acceptLocal = actions.obj, acceptCommon = actions.commonobj;
        actions.obj = (message: [string, number, string, { data: Pixels }]) => {
          if (message[2] === 'Image') {
            local = new Uint8Array(message[3].data.buffer);
            if (hold) { hold(message); return; }
          }
          return acceptLocal(message);
        };
        actions.commonobj = (message: [string, string, { data: Pixels }]) => {
          if (message[1] === 'Image') {
            commonMessage = message;
            common = new Uint8Array(message[2].data.buffer);
          }
          return acceptCommon(message);
        };
        function paint(pdfPage: Awaited<ReturnType<typeof pdf.getPage>>) {
          const canvas = document.createElement('canvas'), viewport = pdfPage.getViewport({ scale: 1 });
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const done = pdfPage.render({ canvas, viewport }).promise;
          return { done, pixel: () => [...canvas.getContext('2d')!.getImageData(300, 250, 1, 1).data] };
        }
        const cleared = (pixels: Pixels) => pixels.every(byte => byte === 0);
        const first = await pdf.getPage(4), firstPaint = paint(first);
        await firstPaint.done;
        const firstPixel = firstPaint.pixel(), live = !cleared(local!);
        transport.releasePage(first);
        const evicted = cleared(local!);
        const delayed = new Promise<unknown[]>(resolve => { hold = resolve; });
        const next = await pdf.getPage(4), pending = paint(next).done.catch((error: Error) => error.name);
        const message = await delayed, stale = local!;
        transport.releasePage(next);
        await pending;
        acceptLocal(message);
        const discarded = cleared(stale);

        const shared = await pdf.getPage(8);
        await paint(shared).done;
        const duplicate = new Uint8Array(common!.length + 2).fill(255);
        duplicate.set(common!, 1);
        acceptCommon([commonMessage![0], 'Image', { ...(commonMessage![2] as object), data: duplicate.subarray(1, -1) }]);
        const sharedPaint = paint(shared);
        await sharedPaint.done;
        const sharedPixel = sharedPaint.pixel(), duplicateCleared = cleared(duplicate);
        await task.destroy();
        return { live, evicted, discarded, duplicateCleared, closed: cleared(common!), firstPixel, sharedPixel };
      } finally { await task.destroy(); }
    }, { moduleUrl, workerUrl, bytes: [...bytes], kind });
    const sensitive = kind !== 'ordinary';
    expect(result).toEqual({ live: true, evicted: sensitive, discarded: sensitive, duplicateCleared: sensitive, closed: sensitive,
      firstPixel: [255, 0, 0, 255], sharedPixel: [255, 0, 0, 255] });
  });
}

for (const kind of ['ordinary', 'container', 'owner restrictions', 'owner restrictions on the main thread'] as const) {
  test(`releases PDF mesh shading buffers (${kind})`, async ({ page }) => {
    const bytes = kind.startsWith('owner') ? await readFile('packages/pdf/test/fixtures/permission-mesh.pdf')
      : createPdfMeshShadingFixture();
    const fallback = kind.endsWith('main thread');
    if (fallback) {
      await page.route('**/filens-pdf.worker.mjs', async route => {
        const response = await route.fetch(), source = await response.text();
        const marker = 'localShadingPatternCache.set(shading, id);';
        expect(source.split(marker)).toHaveLength(2);
        await route.fulfill({ response, body: source.replace(marker, marker + '\n      globalThis.pdfMeshSourceProbe(patternIR);') });
      });
    }
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/pdf-display.ts')}`, page.url()).href;
    const workerUrl = new URL('filens-pdf.worker.mjs', page.url()).href;
    const result = await page.evaluate(async ({ moduleUrl, workerUrl, bytes, kind, fallback }) => {
      type Figure = { coords: Int32Array; colors: Int32Array };
      type Mesh = ['Mesh', number, Float32Array, Uint8Array, Figure[], number[], number[] | null, Uint8Array | null];
      type LocalMessage = [string, number, 'Pattern', Mesh, number];
      type SharedMessage = [string, 'Pattern', ArrayBuffer];
      const views = (mesh: Mesh) => {
        const buffers = new Set([mesh[2].buffer, mesh[3].buffer, ...mesh[4].flatMap(item => [item.coords.buffer, item.colors.buffer])]);
        return [...buffers].map(buffer => new Uint8Array(buffer));
      };
      const cleared = (buffer: Uint8Array | Uint8ClampedArray) => buffer.byteLength === 0 || buffer.every(byte => byte === 0);
      const workerOwned: Uint8Array[] = [];
      if (fallback) {
        window.Worker = new Proxy(Worker, { construct() { throw new DOMException('Worker blocked by test', 'SecurityError'); } });
        Object.assign(window, { pdfMeshSourceProbe: (mesh: Mesh) => workerOwned.push(...views(mesh)) });
      }
      const { getDocument, GlobalWorkerOptions } = await import(/* @vite-ignore */ moduleUrl);
      GlobalWorkerOptions.workerSrc = workerUrl;
      const task = getDocument({ data: new Uint8Array(bytes), isOffscreenCanvasSupported: false, filensSensitive: kind === 'container' });
      const context = CanvasRenderingContext2D.prototype, putImageData = context.putImageData;
      const raster: Uint8ClampedArray[] = [];
      context.putImageData = function (data, ...args: number[]) {
        if (args[0] === 2 && args[1] === 2 && data.width > 256) raster.push(data.data);
        Reflect.apply(putImageData, this, [data, ...args]);
      };
      try {
        const pdf = await task.promise;
        const transport = pdf._transport, actions = transport.messageHandler.actionHandler;
        const acceptLocal = actions.obj, acceptCommon = actions.commonobj;
        let local: Uint8Array[], sharedMessage: SharedMessage;
        let hold: ((message: LocalMessage) => void) | undefined;
        actions.obj = (message: LocalMessage) => {
          if (message[2] === 'Pattern' && message[3][0] === 'Mesh') {
            local = views(message[3]);
            if (hold) { hold(message); return; }
          }
          return acceptLocal(message);
        };
        actions.commonobj = (message: SharedMessage) => {
          if (message[1] === 'Pattern') sharedMessage = message;
          return acceptCommon(message);
        };
        function paint(pdfPage: Awaited<ReturnType<typeof pdf.getPage>>) {
          const canvas = document.createElement('canvas'), viewport = pdfPage.getViewport({ scale: 1 });
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const done = pdfPage.render({ canvas, viewport }).promise;
          return { done, pixel: () => [...canvas.getContext('2d')!.getImageData(64, 128, 1, 1).data] };
        }
        const first = await pdf.getPage(1), localPaint = paint(first);
        await localPaint.done;
        const localLive = local!.every(buffer => !cleared(buffer));
        const localBytes = local!.reduce((sum, array) => sum + array.byteLength, 0);
        transport.releasePage(first);
        const evicted = local!.every(cleared);

        const waiting = new Promise<LocalMessage>(resolve => { hold = resolve; });
        const next = await pdf.getPage(1), pending = paint(next).done.catch((error: Error) => error.name);
        const stale = await waiting;
        transport.releasePage(next);
        await pending;
        acceptLocal(stale);
        const discarded = local!.every(cleared);

        const second = await pdf.getPage(2), sharedPaint = paint(second);
        await sharedPaint.done;
        const shared = new Uint8Array(sharedMessage![2]);
        const sharedLive = !cleared(shared), sharedBytes = shared.byteLength;
        const duplicate = shared.slice();
        acceptCommon([sharedMessage![0], 'Pattern', duplicate.buffer]);
        const duplicateCleared = cleared(duplicate);
        transport.releasePage(second);
        const sharedRetained = !cleared(shared);
        const third = paint(await pdf.getPage(3));
        await third.done;
        const pixels = [localPaint.pixel(), sharedPaint.pixel(), third.pixel()];
        const rawLate = shared.slice();
        const rasterBytes = raster.reduce((sum, bytes) => sum + bytes.byteLength, 0), rasterCleared = raster.every(cleared);
        const workerReleased = workerOwned.length > 0 && workerOwned.every(cleared);
        await task.destroy();
        acceptCommon([sharedMessage![0], 'Pattern', rawLate.buffer]);
        return { localLive, localBytes, evicted, discarded, sharedLive, sharedBytes, sharedRetained, duplicateCleared,
          closed: cleared(shared), lateCleared: cleared(rawLate), rasterBytes, rasterCleared, workerReleased, pixels };
      } finally {
        context.putImageData = putImageData;
        await task.destroy();
      }
    }, { moduleUrl, workerUrl, bytes: [...bytes], kind, fallback });
    const sensitive = kind !== 'ordinary';
    expect(result).toMatchObject({ localLive: true, localBytes: 38_912, evicted: sensitive, discarded: sensitive,
      sharedLive: true, sharedBytes: 38_948, sharedRetained: true, duplicateCleared: sensitive, closed: sensitive,
      lateCleared: sensitive, rasterCleared: sensitive, workerReleased: fallback });
    expect(result.rasterBytes).toBeGreaterThan(900_000);
    for (const pixel of result.pixels) expect(Math.max(...pixel.map((value, index) =>
      Math.abs(value - [185, 0, 75, 255][index])))).toBeLessThanOrEqual(1);
  });
}

for (const close of ['held acknowledgement', 'worker error'] as const) {
  test(`releases protected PDF resources with a ${close}`, async ({ page }) => {
    if (close === 'worker error') await page.route('**/filens-pdf.worker.mjs', async route => {
      const response = await route.fetch(), source = await response.text();
      const reply = 'if (failure) throw failure.reason;';
      expect(source.split(reply)).toHaveLength(2);
      await route.fulfill({ response, body: source.replace(reply, reply + '\n        throw new Error("Test PDF termination error");') });
    });
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/pdf-display.ts')}`, page.url()).href;
    const workerUrl = new URL('filens-pdf.worker.mjs', page.url()).href;
    const bytes = await readFile('packages/pdf/test/fixtures/permission-mesh.pdf');
    const result = await page.evaluate(async ({ moduleUrl, workerUrl, bytes, close }) => {
      const { getDocument, GlobalWorkerOptions, PDFDataRangeTransport } = await import(/* @vite-ignore */ moduleUrl);
      GlobalWorkerOptions.workerSrc = workerUrl;
      const range = new PDFDataRangeTransport(bytes.length, new Uint8Array(bytes), true);
      let rangeAborts = 0, workerStops = 0;
      range.abort = () => { rangeAborts++; };
      const task = getDocument({ range, rangeChunkSize: 4096, disableStream: true, disableAutoFetch: true });
      const firstAck = Promise.withResolvers<void>();
      const fontReady = Promise.withResolvers<void>();
      const cleared = (data: Uint8Array) => data.every(byte => byte === 0);
      try {
        const pdf = await task.promise;
        const transport = pdf._transport, handler = transport.messageHandler, actions = handler.actionHandler;
        const worker = task._worker, port = worker.port;
        const terminate = port.terminate.bind(port);
        port.terminate = () => { workerStops++; terminate(); };
        const accept = actions.commonobj;
        let mesh: Uint8Array, font: [string, string, { data: ArrayBuffer }];
        actions.commonobj = (message: [string, string, unknown]) => {
          if (message[1] === 'Pattern') mesh = new Uint8Array(message[2] as ArrayBuffer);
          if (message[1] === 'Font') font = structuredClone(message) as typeof font;
          return accept(message);
        };
        const glyphPage = await pdf.getPage(2), viewport = glyphPage.getViewport({ scale: 1 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await glyphPage.render({ canvas, viewport }).promise;
        const pixels = [...canvas.getContext('2d')!.getImageData(64, 128, 1, 1).data];
        const wasLive = !cleared(mesh!);
        const lateFont: typeof font = ['late-mesh-font', 'Font', structuredClone(font![2])];
        transport.fontLoader.bind = () => fontReady.promise;
        accept(lateFont);
        if (close === 'held acknowledgement') {
          const send = handler.sendWithPromise.bind(handler);
          handler.sendWithPromise = (action: string, data: unknown) => action === 'Terminate'
            ? firstAck.promise.then(() => send(action, data)) : send(action, data);
        }
        const closing = task.destroy().then(() => null, (error: Error) => error.message);
        const beforeAck = { meshCleared: cleared(mesh!), rangeAborts };
        const discardedFont = structuredClone(font![2]);
        const discardedBytes = new Uint8Array(discardedFont.data);
        const discardedFontHadBytes = !cleared(discardedBytes);
        accept(['discarded-mesh-font', 'Font', discardedFont]);
        fontReady.resolve();
        await new Promise(resolve => setTimeout(resolve, 0));
        const lateFontCached = transport.commonObjs.has(lateFont[0]);
        firstAck.resolve();
        const error = await closing;
        return { pixels, meshBytes: mesh!.byteLength, wasLive, beforeAck, lateFontCached, discardedFontHadBytes,
          discardedFontCleared: cleared(discardedBytes),
          closed: cleared(mesh!), workerStops, disposed: task._worker === null && transport.messageHandler === null, error };
      } finally {
        firstAck.resolve();
        fontReady.resolve();
        await task.destroy().catch(() => {});
      }
    }, { moduleUrl, workerUrl, bytes: [...bytes], close });
    expect(result).toMatchObject({ meshBytes: 38_948, wasLive: true,
      beforeAck: { meshCleared: true, rangeAborts: 1 }, lateFontCached: false, closed: true, workerStops: 1, disposed: true,
      discardedFontHadBytes: true, discardedFontCleared: true,
      error: close === 'worker error' ? 'Test PDF termination error' : null });
    expect(Math.max(...result.pixels.map((value, index) =>
      Math.abs(value - [185, 0, 75, 255][index])))).toBeLessThanOrEqual(1);
  });
}

test('clears a protected pixel transfer completed after the PDF worker closes', async ({ page }) => {
  await page.route('**/filens-pdf.worker.mjs', async route => {
    const response = await route.fetch();
    const source = await response.text();
    const send = 'return this._sendImgData(objId, imgData, cacheGlobally);';
    expect(source.split(send)).toHaveLength(2);
    await route.fulfill({ response, body: source.replace(send, `await globalThis.pdfImageProbe.hold(imgData.data);
      ${send.replace('return ', 'const result = ')}
      globalThis.pdfImageProbe.sent();
      return result;`) });
  });
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/pdf-display.ts')}`, page.url()).href;
  const workerUrl = new URL('filens-pdf.worker.mjs', page.url()).href;
  const result = await page.evaluate(async ({ moduleUrl, workerUrl, bytes }) => {
    window.Worker = new Proxy(Worker, { construct() { throw new DOMException('Worker blocked by test', 'SecurityError'); } });
    const first = Promise.withResolvers<Uint8Array>();
    const gate = Promise.withResolvers<void>(), sent = Promise.withResolvers<void>();
    Object.assign(window, { pdfImageProbe: { hold: (pixels: Uint8Array) => { first.resolve(pixels); return gate.promise; }, sent: sent.resolve } });
    const { getDocument, GlobalWorkerOptions } = await import(/* @vite-ignore */ moduleUrl);
    GlobalWorkerOptions.workerSrc = workerUrl;
    const task = getDocument({ data: new Uint8Array(bytes), isOffscreenCanvasSupported: false, filensSensitive: true });
    try {
      const pdf = await task.promise;
      const pdfPage = await pdf.getPage(5);
      const canvas = document.createElement('canvas'), viewport = pdfPage.getViewport({ scale: 1 });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const paint = pdfPage.render({ canvas, viewport }).promise.catch((error: Error) => error.name);
      const pixels = await first.promise;
      await task.destroy();
      const beforeTransfer = [...pixels];
      gate.resolve();
      await sent.promise;
      return { beforeTransfer, afterTransfer: [...pixels], paint: await paint };
    } finally { gate.resolve(); await task.destroy(); }
  }, { moduleUrl, workerUrl, bytes: [...createPdfImagePageFixture([4], true)] });
  expect(result).toEqual({ beforeTransfer: [120, 64, 33, 120, 64, 33, 120, 64, 33, 120, 64, 33],
    afterTransfer: Array(12).fill(0), paint: 'RenderingCancelledException' });
});

test('shares an image after it appears on a second distinct PDF page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    const images: (number | 'shared')[] = [];
    window.Worker = new Proxy(window.Worker, {
      construct(target, args) {
        const worker = Reflect.construct(target, args) as Worker;
        worker.addEventListener('message', ({ data }) => {
          if (data?.action === 'obj' && data.data[2] === 'Image') images.push(data.data[1]);
          if (data?.action === 'commonobj' && data.data[1] === 'Image') images.push('shared');
        });
        return worker;
      }
    });
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'width:800px;height:600px';
    document.body.replaceChildren(host);
    const session = new PdfPreviewSession(host, { fit: 'none' });
    Object.assign(window, { sharedImagePdf: { session, images } });
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'shared-image.pdf' } });
  }, { moduleUrl, bytes: [...createPdfImagePageFixture([3, 7, 11])] });
  const canvas = (index: number) => page.locator(`canvas[data-page-index="${index}"][data-rendered="true"]`);
  const images = () => page.evaluate(() => (window as any).sharedImagePdf.images);
  const visit = async (index: number) => {
    await page.evaluate(index => (window as any).sharedImagePdf.session.goToPage(index), index);
    await expect(canvas(index)).toHaveCount(1);
  };
  await visit(3);
  expect(await images()).toEqual([3]);
  await visit(0);
  await expect(canvas(3)).toHaveCount(0);
  await visit(3);
  expect(await images()).toEqual([3, 3]);
  for (const index of [7, 11, 3]) {
    await visit(index);
    expect(await canvas(index).evaluate(element => {
      const canvas = element as HTMLCanvasElement;
      return [...canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height * 0.3, 1, 1).data];
    })).toEqual([255, 0, 0, 255]);
    expect(await images()).toEqual([3, 3, 'shared']);
  }
  await page.evaluate(() => (window as any).sharedImagePdf.session.destroy());
  expect(errors).toEqual([]);
});

test('renders mixed PDF pages on demand and supports navigation, zoom and resize', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  const bytes = [...createPdfFixture(100, true)];
  const result = await page.evaluate(async ({ moduleUrl, bytes }) => {
    const { createPdfPreviewDriver } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.id = 'pdf-lifecycle-test'; host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px;background:white';
    document.body.replaceChildren(host);
    const session = createPdfPreviewDriver().createSession(host);
    (window as any).pdfLifecycle = { host, session };
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'mixed.pdf' } });
    return { state: session.getState(), canvases: host.querySelectorAll('canvas').length, slots: host.querySelectorAll('.pdfv-page-slot').length };
  }, { moduleUrl, bytes });
  expect(result.state).toMatchObject({ loading: false, error: null, pageCount: 100, pageIndex: 0 });
  expect(result.canvases).toBeLessThanOrEqual(3);
  expect(result.slots).toBeLessThanOrEqual(3);
  await page.evaluate(() => (window as any).pdfLifecycle.session.goToPage(50));
  await expect(page.locator('canvas[data-page-index="50"][data-rendered="true"]')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => (window as any).pdfLifecycle.session.getState().pageIndex)).toBe(50);
  expect(await page.locator('canvas').count()).toBeLessThanOrEqual(4);
  expect(await page.locator('.pdfv-page-slot').count()).toBeLessThanOrEqual(4);
  await expect(page.locator('.pdfv-page-slot[data-page-index="0"]')).toHaveCount(0);
  await page.evaluate(() => (window as any).pdfLifecycle.session.next());
  await expect(page.locator('canvas[data-page-index="51"][data-rendered="true"]')).toHaveCount(1);
  await page.evaluate(() => (window as any).pdfLifecycle.session.prev());
  await expect(page.locator('canvas[data-page-index="50"][data-rendered="true"]')).toHaveCount(1);
  const initialWidth = await page.locator('canvas[data-page-index="50"]').evaluate(canvas => (canvas as HTMLCanvasElement).width);
  await page.evaluate(() => (window as any).pdfLifecycle.session.setScale(1.5));
  await expect.poll(() => page.locator('canvas[data-page-index="50"][data-rendered="true"]').evaluateAll(canvases => (canvases[0] as HTMLCanvasElement)?.width ?? 0)).toBe(Math.ceil(initialWidth * 1.5));
  await page.evaluate(() => (window as any).pdfLifecycle.session.fit('width'));
  await expect.poll(() => page.locator('canvas[data-page-index="50"][data-rendered="true"]').evaluateAll(canvases => (canvases[0] as HTMLCanvasElement)?.width ?? 0)).toBe(1200);
  await page.evaluate(() => { (window as any).pdfLifecycle.host.style.width = '480px'; });
  await expect.poll(async () => Math.abs(await page.locator('canvas[data-page-index="50"][data-rendered="true"]').evaluateAll(canvases => (canvases[0] as HTMLCanvasElement)?.width ?? 0) - 720)).toBeLessThanOrEqual(1);
  expect(await page.locator('canvas[data-page-index="50"]').evaluate(canvas => Math.abs(canvas.getBoundingClientRect().width - 720))).toBeLessThanOrEqual(1);
  await page.evaluate(() => { const { session } = (window as any).pdfLifecycle; session.fit('contain'); session.setScale(0.1); session.goToPage(0); });
  // Several pages are genuinely visible at this scale; each must receive a canvas.
  await expect(page.locator('canvas[data-page-index="6"][data-rendered="true"]')).toHaveCount(1);
  await page.evaluate(() => (window as any).pdfLifecycle.session.destroy());
  await expect(page.locator('#pdf-lifecycle-test')).toBeEmpty();
  expect(errors).toEqual([]);
});

test('keeps the raster for a PDF page whose fitted scale is unchanged by a resize', async ({ page }) => {
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.id = 'mixed-raster-fit';
    host.style.cssText = 'position:fixed;inset:0;width:750px;height:740px';
    document.body.replaceChildren(host);
    const session = new PdfPreviewSession(host, { fit: 'contain', initialScale: 0.5 });
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'mixed-raster-fit.pdf' } });
  }, { moduleUrl, bytes: [...createPdfFixture(8, true)] });
  const canvas = (index: number) => page.locator(`canvas.pdfv-page[data-page-index="${index}"][data-rendered="true"]`);
  await expect(canvas(0)).toBeInViewport();
  await expect(canvas(1)).toBeInViewport();
  const first = (await canvas(0).elementHandle())!;
  const second = (await canvas(1).elementHandle())!;
  const height = await first.evaluate(canvas => canvas.height);
  await page.locator('#mixed-raster-fit').evaluate(host => { host.style.height = '780px'; });
  await expect.poll(() => canvas(0).evaluate(element => (element as HTMLCanvasElement).height)).toBeGreaterThan(height);
  expect(await first.evaluate(canvas => canvas.width)).toBe(0);
  expect(await canvas(1).evaluate((element, previous) => element === previous, second)).toBe(true);
  await expect(page.locator('.pdfv-page-slot[data-page-index="1"] .pdfv-text-layer[data-rendered="true"]')).toHaveText('Document page 2');
});

test('defers text on nearby PDF pages and restarts it on a still-mounted canvas', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
    document.body.replaceChildren(host);
    const session = new PdfPreviewSession(host, { fit: 'none' });
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'nearby-text.pdf' } });
    const first = await (session as any).document.getPage(1);
    const prototype = Object.getPrototypeOf(first);
    const original = prototype.streamTextContent;
    const calls: number[] = [], cancelled: number[] = [];
    prototype.streamTextContent = function (this: { pageNumber: number }, ...args: unknown[]) {
      const pageNumber = this.pageNumber;
      const pause = pageNumber === 2 && !calls.includes(2);
      calls.push(pageNumber);
      if (!pause) return original.apply(this, args);
      return new ReadableStream({ pull() { return new Promise(() => {}); }, cancel() { cancelled.push(pageNumber); } }, { highWaterMark: 0 });
    };
    Object.assign(window, { nearbyTextPdf: { session, calls, cancelled } });
  }, { moduleUrl, bytes: [...createPdfFixture(8, false, 0, undefined, 0, 0)] });

  const counts = () => page.evaluate(() => {
    const { calls, cancelled } = (window as any).nearbyTextPdf;
    return { calls, cancelled };
  });
  const navigate = (index: number) => page.evaluate(index => (window as any).nearbyTextPdf.session.goToPage(index), index);
  const neighbor = page.locator('.pdfv-page-slot[data-page-index="1"]');
  const canvas = neighbor.locator('canvas[data-rendered="true"]');
  const layer = neighbor.locator('.pdfv-text-layer');
  await expect(canvas).toBeAttached();
  await expect(canvas).not.toBeInViewport();
  await expect(layer).toHaveCount(0);
  expect(await counts()).toEqual({ calls: [], cancelled: [] });
  const firstCanvas = await canvas.elementHandle();

  await navigate(1);
  await expect(canvas).toBeInViewport();
  await expect(layer).toBeAttached();
  await expect(layer).not.toHaveAttribute('data-rendered', 'true');
  await expect.poll(counts).toEqual({ calls: [2], cancelled: [] });
  await navigate(0);
  await expect(layer).toHaveCount(0);
  await expect.poll(counts).toEqual({ calls: [2], cancelled: [2] });
  expect(await firstCanvas!.evaluate(element => element.isConnected)).toBe(true);

  await navigate(1);
  await expect(layer).toHaveAttribute('data-rendered', 'true');
  await expect(layer).toHaveText('Document page 2');
  const finishedLayer = await layer.elementHandle();
  await navigate(0);
  await expect(canvas).not.toBeInViewport();
  expect(await finishedLayer!.evaluate(element => element.isConnected)).toBe(true);
  expect(await counts()).toEqual({ calls: [2, 2], cancelled: [2] });

  const state = await page.evaluate(async () => {
    const { session } = (window as any).nearbyTextPdf;
    await session.find('Document page 7');
    return session.getState();
  });
  expect(state).toMatchObject({ pageIndex: 6, error: null, warnings: [], search: { total: 1, pagesScanned: 8 } });
  await expect(page.locator('.pdfv-page-slot[data-page-index="6"] .pdfv-search-match.is-active')).toHaveText('Document page 7');
  await page.evaluate(() => (window as any).nearbyTextPdf.session.destroy());
  expect(errors).toEqual([]);
});

test('keeps the selected PDF page when several pages share the viewport', async ({ page }) => {
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ moduleUrl, bytes }) => {
    const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
    document.body.replaceChildren(host);
    const session = new PdfPreviewSession(host, { fit: 'none', initialScale: .1 });
    Object.assign(window, { multiPagePdf: session });
    const source = new Uint8Array(bytes);
    await session.load(source, { descriptor: { source, name: 'five-pages.pdf' } });
  }, { moduleUrl, bytes: [...createPdfFixture(5, true, 0, undefined, 0, 0)] });
  const root = page.locator('.pdfv-preview');
  const readIndex = () => page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return (window as any).multiPagePdf.getState().pageIndex;
  });
  const canvas = (index: number) => root.locator(`canvas[data-page-index="${index}"][data-rendered="true"]`);
  await expect(canvas(4)).toBeInViewport({ ratio: .99 });
  await expect(canvas(2)).toHaveAttribute('height', '100');
  expect(await root.evaluate(element => element.scrollHeight === element.clientHeight)).toBe(true);
  expect(await readIndex()).toBe(0);
  for (const index of [1, 2, 3, 4]) {
    await page.evaluate(() => (window as any).multiPagePdf.next());
    expect(await readIndex()).toBe(index);
  }
  await page.evaluate(() => (window as any).multiPagePdf.prev());
  expect(await readIndex()).toBe(3);
  await page.evaluate(() => (window as any).multiPagePdf.setScale(.2));
  await expect(canvas(3)).toBeInViewport({ ratio: .99 });
  expect(await readIndex()).toBe(3);
  const bottom = () => root.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop);
  expect(await bottom()).toBeLessThanOrEqual(1);
  await page.evaluate(() => (window as any).multiPagePdf.next());
  expect(await readIndex()).toBe(4);
  await page.evaluate(() => (window as any).multiPagePdf.prev());
  expect(await readIndex()).toBe(3);
  expect(await bottom()).toBeLessThanOrEqual(1);
  await page.evaluate(() => (window as any).multiPagePdf.setScale(1));
  await expect(canvas(3)).toBeInViewport();
  expect(await readIndex()).toBe(3);
  expect(await bottom()).toBeGreaterThan(1);
  await root.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(canvas(4)).toBeInViewport({ ratio: .95 });
  expect(await readIndex()).toBe(4);
  await page.evaluate(() => {
    const session = (window as any).multiPagePdf;
    session.setScale(.1);
    session.goToPage(0);
  });
  await expect(canvas(4)).toBeInViewport({ ratio: .99 });
  const selectedTop = await page.evaluate(async () => {
    const session = (window as any).multiPagePdf;
    await session.find('Document page 5');
    session.prev();
    session.setScale(.4);
    return document.querySelector('.pdfv-preview')!.scrollTop;
  });
  await expect(canvas(4)).toHaveCount(1);
  await expect(root.locator('.pdfv-page-slot[data-page-index="4"] .pdfv-search-match.is-active')).toHaveText('Document page 5');
  expect(await readIndex()).toBe(3);
  expect(await root.evaluate(element => element.scrollTop)).toBeCloseTo(selectedTop, 0);
  await page.evaluate(() => (window as any).multiPagePdf.destroy());
});

for (const scale of [1, .1]) test(`paints the selected PDF page at scale ${scale} while a mounted neighbor waits for bytes`, async ({ page }) => {
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const bytes = Buffer.from(createPdfFixture(scale === 1 ? 16 : 5, false, 0, (index: number) =>
    `${padding}% Page ${index + 1} midpoint\n${padding}BT /F1 24 Tf 40 740 Td (Page ${index + 1}) Tj ET\n`, 4, 0));
  const heldOffset = bytes.indexOf('% Page 2 midpoint');
  const server = await servePdfFixture(bytes);
  server.pauseRanges(heldOffset);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source, scale }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none', initialScale: scale });
      Object.assign(window, { priorityPdf: session });
      await session.load(source, { descriptor: { source, name: 'slow-neighbor.pdf' } });
    }, { moduleUrl, source: server.url, scale });
    const request = () => server.requests.find(row => row.partial && row.begin <= heldOffset && row.end > heldOffset);
    await expect.poll(() => request()?.bytesSent).toBe(0);
    const neighbor = page.locator('.pdfv-page[data-page-index="1"]:not([data-rendered])');
    const previousCanvas = await neighbor.elementHandle();
    const visible = page.locator('.pdfv-page[data-page-index="2"][data-rendered="true"]');
    if (scale < 1) await expect(visible).toBeInViewport();
    await page.evaluate(() => (window as any).priorityPdf.goToPage(2));
    await expect(visible).toBeInViewport();
    await expect(page.locator('.pdfv-page-slot[data-page-index="2"] .pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 3');
    await expect(page.locator('.pdfv-page-slot[data-page-index="1"]')).toHaveCount(1);
    const waitingWidth = await previousCanvas!.evaluate(canvas => (canvas as HTMLCanvasElement).width);
    if (scale === 1) expect(waitingWidth).toBe(0);
    else expect(waitingWidth).toBeGreaterThan(0);
    expect(await page.locator('.pdfv-page-slot').evaluateAll(slots => slots.map(slot => Number((slot as HTMLElement).dataset.pageIndex))))
      .toEqual(scale === 1 ? [1, 2, 3] : [0, 1, 2, 3, 4]);
    expect(request()?.bytesSent).toBe(0);
    expect(await page.evaluate(() => (window as any).priorityPdf.getState())).toMatchObject({ pageIndex: 2, error: null });
    await page.evaluate(() => (window as any).priorityPdf.destroy());
    await expect.poll(() => request()?.cancelled).toBe(true);
  } finally { await server.close(); }
});

test('paints other visible PDF pages while one visible page waits for bytes', async ({ page }) => {
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const bytes = Buffer.from(createPdfFixture(8, false, 0, (index: number) =>
    `${padding}% Page ${index + 1} midpoint\n${padding}BT /F1 24 Tf 40 740 Td (Page ${index + 1}) Tj ET\n`, 4, 0));
  const heldOffset = bytes.indexOf('% Page 2 midpoint');
  const server = await servePdfFixture(bytes);
  server.pauseRanges(heldOffset);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none', initialScale: .1 });
      Object.assign(window, { priorityPdf: session });
      await session.load(source, { descriptor: { source, name: 'held-visible-page.pdf' } });
    }, { moduleUrl, source: server.url });
    const request = () => server.requests.find(row => row.partial && row.begin <= heldOffset && row.end > heldOffset);
    await expect.poll(() => request()?.bytesSent).toBe(0);
    for (const index of [2, 3, 4]) {
      const slot = page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
      await expect(slot.locator('canvas[data-rendered="true"]')).toBeInViewport();
      await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(`Page ${index + 1}`);
    }
    await page.locator('.pdfv-preview').evaluate(root => { root.scrollTop = 120; });
    await expect(page.locator('.pdfv-page[data-page-index="1"]:not([data-rendered])')).toBeInViewport();
    const last = page.locator('.pdfv-page-slot[data-page-index="7"]');
    await expect(last.locator('canvas[data-rendered="true"]')).toBeInViewport();
    await expect(last.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 8');
    expect(request()?.bytesSent).toBe(0);
    await page.evaluate(() => (window as any).priorityPdf.destroy());
    await expect.poll(() => request()?.cancelled).toBe(true);
  } finally { await server.close(); }
});

test('keeps a visible PDF paint while the selected page waits for bytes', async ({ page }) => {
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const bytes = Buffer.from(createPdfFixture(8, false, 0, (index: number) =>
    `${padding}% Page ${index + 1} midpoint\n${padding}BT /F1 24 Tf 40 740 Td (Page ${index + 1}) Tj ET\n`, 4, 0));
  const targetOffset = bytes.indexOf('% Page 2 midpoint'), neighborOffset = bytes.indexOf('% Page 3 midpoint');
  const server = await servePdfFixture(bytes);
  server.pauseRanges([targetOffset, neighborOffset]);
  const ranges = (offset: number) => server.requests.filter(record => record.partial && record.begin <= offset && offset < record.end);
  const root = page.locator('.pdfv-preview');
  const canvas = (index: number) => root.locator(`canvas[data-page-index="${index}"]`);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none', initialScale: .1 });
      Object.assign(window, { priorityPdf: session });
      await session.load(source, { descriptor: { source, name: 'held-visible-pages.pdf' } });
    }, { moduleUrl, source: server.url });
    await expect.poll(() => [ranges(targetOffset)[0]?.bytesSent, ranges(neighborOffset)[0]?.bytesSent]).toEqual([0, 0]);
    const neighbor = await canvas(2).elementHandle();
    await page.evaluate(async () => {
      (window as any).priorityPdf.goToPage(1);
      const root = document.querySelector('.pdfv-preview')!;
      for (let i = 0; i < 2; i++) {
        root.dispatchEvent(new Event('scroll'));
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    });
    await expect(canvas(1)).toBeInViewport();
    await expect(canvas(2)).toBeInViewport();
    expect(await neighbor!.evaluate(node => node.isConnected)).toBe(true);
    server.resumeRanges(neighborOffset);
    await expect(canvas(2)).toHaveAttribute('data-rendered', 'true');
    expect(await neighbor!.evaluate(node => node.dataset.rendered)).toBe('true');
    expect(ranges(neighborOffset)).toHaveLength(1);
    expect(ranges(targetOffset)).toMatchObject([{ bytesSent: 0, cancelled: false }]);
    await page.evaluate(() => (window as any).priorityPdf.destroy());
    await expect.poll(() => ranges(targetOffset)[0]?.cancelled).toBe(true);
  } finally { await server.close(); }
});

for (const { mixed, start, delta, target } of [
  { mixed: false, start: 10, delta: -96, target: 9 },
  { mixed: true, start: 9, delta: 16, target: 11 }
]) test(`paints the active PDF page after scrolling while both paint slots wait for bytes (mixed sizes=${mixed})`, async ({ page }) => {
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const bytes = Buffer.from(createPdfFixture(18, mixed, 0, (index: number, height: number) =>
    `${padding}% Page ${index + 1} midpoint\n${padding}BT /F1 24 Tf 40 ${height - 60} Td (Page ${index + 1}) Tj ET\n`, 4, 0));
  const offsets = [start + 1, start + 2].map(number => bytes.indexOf(`% Page ${number} midpoint`));
  const server = await servePdfFixture(bytes);
  server.pauseRanges(offsets);
  const ranges = (offset: number) => server.requests.filter(record => record.partial && record.begin <= offset && offset < record.end);
  const root = page.locator('.pdfv-preview');
  const canvas = (index: number) => root.locator(`canvas[data-page-index="${index}"]`);
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source, start }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none', initialScale: .1 });
      Object.assign(window, { scrollingPdf: session });
      await session.load(source, { descriptor: { source, name: 'scrolling-pdf.pdf' } });
      session.goToPage(start);
    }, { moduleUrl, source: server.url, start });
    await expect.poll(() => offsets.map(offset => ranges(offset)[0]?.bytesSent)).toEqual([0, 0]);
    const kept = await canvas(start).elementHandle();
    const displaced = await canvas(start + 1).elementHandle();
    await root.evaluate((element, delta) => { element.scrollTop += delta; }, delta);
    await expect.poll(() => page.evaluate(() => (window as any).scrollingPdf.getState().pageIndex)).toBe(target);
    await expect(canvas(target)).toHaveAttribute('data-rendered', 'true', { timeout: 2500 });
    await expect(canvas(target)).toBeInViewport();
    await expect(root.locator(`.pdfv-page-slot[data-page-index="${target}"] .pdfv-text-layer[data-rendered="true"]`)).toHaveText(`Page ${target + 1}`);
    await expect(canvas(start)).toBeInViewport();
    expect(await kept!.evaluate(element => element.isConnected)).toBe(true);
    expect(ranges(offsets[0])).toMatchObject([{ bytesSent: 0, cancelled: false }]);
    await expect(root.locator(`.pdfv-page-slot[data-page-index="${start + 1}"]`)).toBeInViewport();
    expect(await displaced!.evaluate(element => (element as HTMLCanvasElement).width)).toBe(0);

    server.resumeRanges();
    for (const index of [start, start + 1]) await expect(canvas(index)).toHaveAttribute('data-rendered', 'true');
    expect(await kept!.evaluate(element => element.dataset.rendered)).toBe('true');
    expect(ranges(offsets[0])).toHaveLength(1);
    await page.evaluate(() => (window as any).scrollingPdf.destroy());
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('keeps neighboring pages rendering when a PDF range fails and retries the failed page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const bytes = Buffer.from(createPdfFixture(8, false, 0, (index: number) =>
    `${padding}% Page ${index + 1} midpoint\n${padding}BT /F1 24 Tf 40 740 Td (Page ${index + 1}) Tj ET\n`, 4, 0));
  const failedOffset = bytes.indexOf('% Page 2 midpoint'), heldOffset = bytes.indexOf('% Page 3 midpoint');
  const server = await servePdfFixture(bytes);
  server.pauseRanges([failedOffset, heldOffset]);
  const ranges = (offset: number) => server.requests.filter(record => record.partial && record.begin <= offset && offset < record.end);
  const slot = (index: number) => page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, source }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none', initialScale: .1 });
      Object.assign(window, { recoveringPdf: session });
      await session.load(source, { descriptor: { source, name: 'retry-page.pdf' } });
    }, { moduleUrl, source: server.url });
    await expect.poll(() => [ranges(failedOffset)[0]?.bytesSent, ranges(heldOffset)[0]?.bytesSent]).toEqual([0, 0]);
    server.disconnectRange(failedOffset);
    const retry = slot(1).getByRole('button', { name: /retry/i });
    await expect(retry).toBeInViewport();
    await expect(slot(3).locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 4');
    expect(ranges(heldOffset)[0]).toMatchObject({ bytesSent: 0, cancelled: false });
    expect(await page.evaluate(() => (window as any).recoveringPdf.getState())).toMatchObject({ loading: false, error: null });

    server.resumeRanges();
    await expect(slot(2).locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 3');
    await retry.focus();
    await retry.press('Enter');
    await expect(page.locator('.pdfv-preview')).toBeFocused();
    await expect(slot(1).locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 2');
    await expect(slot(1).locator('canvas[data-rendered="true"]')).toBeInViewport();
    await expect(retry).toHaveCount(0);
    expect(ranges(failedOffset)).toHaveLength(2);
    expect(ranges(heldOffset)).toHaveLength(1);
    await page.evaluate(() => (window as any).recoveringPdf.destroy());
    expect(errors).toEqual([]);
  } finally { await server.close(); }
});

test('retries a failed PDF page lookup after the geometry range reconnects', async ({ page }) => {
  const { bytes, offset } = createPdfPageTreeRangeFixture(true);
  const server = await servePdfFixture(bytes);
  const ranges = () => server.requests.filter(record => record.partial && record.begin <= offset && offset < record.end);
  server.pauseRanges(offset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(page.locator('.pdfv-page[data-page-index="0"][data-rendered="true"]')).toBeInViewport();
    await page.locator('.pdfv-preview').evaluate(root => {
      root.scrollTop = 5 * (root.querySelector('.pdfv-page-slot')!.getBoundingClientRect().height + 16);
    });
    await expect.poll(() => ranges()[0]?.bytesSent).toBe(0);
    server.disconnectRange(offset);
    const target = page.locator('.pdfv-page-slot[data-page-index="5"]');
    const retry = target.getByRole('button', { name: 'Retry (Page 6)' });
    await expect(retry).toBeInViewport();
    server.resumeRanges();
    await retry.click();
    await expect(target.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Page 6');
    await expect(target.locator('canvas[data-rendered="true"]')).toBeInViewport();
    expect(ranges()).toHaveLength(2);
  } finally { await server.close(); }
});

test.describe('large PDF page rasters', () => {
  test.use({ deviceScaleFactor: 2 });

  for (const fit of ['none', 'height'] as const) test(`refines a visible PDF page while the next page waits for bytes (fit ${fit})`, async ({ page }) => {
    const { bytes, offset } = createWidePdfRangeFixture();
    const server = await servePdfFixture(bytes);
    const errors: Error[] = [];
    page.on('pageerror', error => errors.push(error));
    server.pauseRanges(offset);
    try {
      await page.goto('./');
      const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
      await page.evaluate(async ({ moduleUrl, source, fit }) => {
        const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
        const host = document.createElement('div');
        host.id = 'wide-pdf-host';
        host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
        document.body.replaceChildren(host);
        const session = new PdfPreviewSession(host, { fit });
        Object.assign(window, { widePdf: session });
        await session.load(source, { descriptor: { source, name: 'wide-pages.pdf' } });
      }, { moduleUrl, source: server.url, fit });
      const ranges = () => server.requests.filter(request => request.partial && request.begin <= offset && offset < request.end);
      await expect.poll(() => ranges()[0]?.bytesSent).toBe(0);
      const root = page.locator('.pdfv-preview');
      const first = root.locator('.pdfv-page-slot[data-page-index="0"]');
      const second = root.locator('.pdfv-page-slot[data-page-index="1"]');
      const waiting = second.locator('canvas.pdfv-page:not([data-rendered])');
      if (fit === 'height') await expect(waiting).not.toBeInViewport();
      else await expect(waiting).toBeInViewport();
      const waitingCanvas = (await waiting.elementHandle())!;
      const base = (await first.locator('canvas.pdfv-page[data-rendered="true"]').elementHandle())!;
      const detail = first.locator('.pdfv-page-detail:visible');
      await expect(detail).toBeInViewport();
      await page.evaluate(async () => {
        const session = (window as any).widePdf;
        await new Promise<void>(resolve => {
          const off = session.on('statechange', () => {
            if (session.viewportWidth !== session.root.clientWidth || session.root.clientWidth >= 800) return;
            off();
            resolve();
          });
          document.getElementById('wide-pdf-host')!.style.width = '760px';
        });
      });
      expect(await waiting.evaluate((canvas, previous) => canvas === previous, waitingCanvas)).toBe(true);
      expect(await first.locator('canvas.pdfv-page[data-rendered="true"]').evaluate((canvas, previous) => canvas === previous, base)).toBe(true);
      const old = (await detail.elementHandle())!;
      const scale = await first.evaluate(slot => parseFloat((slot as HTMLElement).style.width) / 12000);
      await root.evaluate((element, { scale, fit }) => {
        element.scrollTop = fit === 'height' ? Math.floor(115 * scale) : 16;
        element.scrollLeft = Math.floor(4700 * scale - 100);
      }, { scale, fit });
      await expect(waiting).toBeInViewport();
      expect(await waiting.evaluate((canvas, previous) => canvas === previous, waitingCanvas)).toBe(true);
      await expect.poll(() => old.evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBe(0);
      await expect(detail).toBeInViewport();
      const pixels = await detail.evaluate((canvas: HTMLCanvasElement, scale) => {
        const density = canvas.width / parseFloat(canvas.style.width);
        const x = (4700 * scale - parseFloat(canvas.style.left)) * density;
        const y = (140 * scale - parseFloat(canvas.style.top)) * canvas.height / parseFloat(canvas.style.height);
        return { density, color: Array.from(canvas.getContext('2d')!.getImageData(x, y, 1, 1).data) };
      }, scale);
      expect(pixels.density).toBeGreaterThanOrEqual(1.9);
      expect(pixels.color).toEqual([255, 0, 0, 255]);
      const use = await root.locator('canvas').evaluateAll(canvases => canvases.reduce((total, element) => {
        const { width, height } = element as HTMLCanvasElement;
        return total + width * height;
      }, 0));
      expect(use).toBeLessThanOrEqual(16 * 1024 * 1024);
      expect(ranges()).toMatchObject([{ bytesSent: 0, cancelled: false }]);
      server.resumeRanges();
      await expect(second.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText('Wide page 2');
      await expect(second.locator('.pdfv-page-detail:visible')).toBeInViewport();
      await page.evaluate(() => (window as any).widePdf.destroy());
      expect(errors).toEqual([]);
    } finally { await server.close(); }
  });

  for (const rotation of [0, 90]) test(`caps page raster memory and redraws selectable detail at rotation ${rotation}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    const bytes = [...createPdfFixture(3, false, rotation, (index: number) =>
      `1 0 0 rg 415 394 10 10 re f\n1 1 1 rg BT /F1 7 Tf 412 415 Td (Target ${index + 1}) Tj ET\n`, 0, 0)];
    await page.evaluate(async ({ moduleUrl, bytes }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { largePdf: session });
      const source = new Uint8Array(bytes);
      await session.load(source, { descriptor: { source, name: 'large-page.pdf' } });
    }, { moduleUrl, bytes });
    const root = page.locator('.pdfv-preview');
    const slot = root.locator('.pdfv-page-slot[data-page-index="0"]');
    const base = slot.locator('.pdfv-page[data-rendered="true"]');
    const detail = slot.locator('.pdfv-page-detail:visible');
    await expect(base).toHaveAttribute('width', rotation ? '1600' : '1200');
    await expect(detail).toHaveCount(0);
    await page.evaluate(() => (window as any).largePdf.setScale(20));
    await expect(detail).toBeVisible();
    expect(await base.evaluate(canvas => [canvas.style.width, canvas.style.height]))
      .toEqual(rotation ? ['16000px', '12000px'] : ['12000px', '16000px']);
    const firstDetail = (await detail.elementHandle())!;
    const originalBase = (await base.elementHandle())!;
    const marker = rotation ? { x: 7980, y: 8400 } : { x: 8400, y: 8020 };
    const target = { left: marker.x - 400, top: marker.y - 520 };
    const pan = await root.evaluate((element, { left, top }) => {
      element.scrollLeft = left; element.scrollTop = top;
      return [element.scrollLeft, element.scrollTop];
    }, target);
    expect(pan).toEqual([target.left, target.top]);
    await expect.poll(() => firstDetail.evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height])).toEqual([0, 0]);
    await expect(detail).toBeVisible();
    const pixels = await detail.evaluate((canvas: HTMLCanvasElement, marker) => {
      const base = canvas.parentElement!.querySelector('canvas.pdfv-page')!;
      const x = (marker.x - parseFloat(canvas.style.left)) * canvas.width / parseFloat(canvas.style.width);
      const y = (marker.y - parseFloat(canvas.style.top)) * canvas.height / parseFloat(canvas.style.height);
      return {
        color: Array.from(canvas.getContext('2d')!.getImageData(x, y, 1, 1).data),
        density: canvas.width / parseFloat(canvas.style.width),
        total: canvas.width * canvas.height + base.width * base.height
      };
    }, marker);
    expect(pixels.color).toEqual([255, 0, 0, 255]);
    expect(pixels.density).toBeGreaterThanOrEqual(1.9);
    expect(pixels.total).toBeLessThanOrEqual(8 * 1024 * 1024);
    await page.evaluate(() => (window as any).largePdf.find('Target 1'));
    const active = slot.locator('.pdfv-search-match.is-active');
    await expect(active).toHaveText('Target 1');
    await expect(active).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => (window as any).largePdf.find(''));
    const text = slot.locator('.pdfv-text-layer span').getByText('Target 1', { exact: true });
    await expect(text).toBeInViewport({ ratio: 1 });
    const { x, y, width, height } = (await text.boundingBox())!;
    await page.mouse.move(x + (rotation ? width / 2 : 6), y + (rotation ? 6 : height / 2));
    await page.mouse.down();
    await page.mouse.move(x + (rotation ? width / 2 : width - 6), y + (rotation ? height - 6 : height / 2), { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('Target 1');
    await page.evaluate(() => (window as any).largePdf.goToPage(2));
    await expect(root.locator('.pdfv-page-slot[data-page-index="2"] .pdfv-page-detail:visible')).toBeVisible();
    await expect(slot).toHaveCount(0);
    expect(await originalBase.evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height])).toEqual([0, 0]);
    await page.evaluate(() => (window as any).largePdf.destroy());
    expect(errors).toEqual([]);
  });
});

test.describe('shared PDF page raster budget', () => {
  test.use({ deviceScaleFactor: 3, viewport: { width: 1100, height: 2700 } });

  test('bounds the virtual canvas window and sharpens the selected page', async ({ page }) => {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, bytes }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:2500px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host, { fit: 'none' });
      Object.assign(window, { budgetPdf: session });
      const source = new Uint8Array(bytes);
      await session.load(source, { descriptor: { source, name: 'high-density.pdf' } });
    }, { moduleUrl, bytes: [...createPdfFixture(12, false, 0, undefined, 0, 0)] });
    const root = page.locator('.pdfv-preview');
    const slot = (index: number) => root.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
    const canvas = (index: number) => slot(index).locator('canvas.pdfv-page[data-rendered="true"]');
    const text = (index: number) => slot(index).locator('.pdfv-text-layer[data-rendered="true"]');
    const pixels = () => root.locator('canvas').evaluateAll(elements => elements.reduce((total, element) => {
      const canvas = element as HTMLCanvasElement;
      return total + canvas.width * canvas.height;
    }, 0));
    for (const index of [0, 1, 2, 3]) await expect(text(index)).toHaveText(`Document page ${index + 1}`);
    await expect(slot(1).locator('canvas.pdfv-page-detail:visible')).toHaveCount(1);
    await expect(canvas(0)).toHaveAttribute('width', '1800');
    expect(await pixels()).toBeLessThanOrEqual(16 * 1024 * 1024);
    const previousBase = (await canvas(1).elementHandle())!;
    const previousText = (await text(1).elementHandle())!;
    expect(await previousBase.evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBeLessThan(1800);
    await page.evaluate(() => (window as any).budgetPdf.goToPage(1));
    await expect(canvas(1)).toHaveAttribute('width', '1800');
    await expect(canvas(1)).toHaveAttribute('height', '2400');
    expect(await previousBase.evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height])).toEqual([0, 0]);
    expect(await text(1).evaluate((layer, previous) => layer === previous, previousText)).toBe(true);
    expect(await pixels()).toBeLessThanOrEqual(16 * 1024 * 1024);
    await page.evaluate(() => (window as any).budgetPdf.find('Document page 9'));
    await expect(slot(8).locator('.pdfv-search-match.is-active')).toHaveText('Document page 9');
    await expect(canvas(8)).toHaveAttribute('width', '1800');
    await expect(slot(1)).toHaveCount(0);
    expect(await pixels()).toBeLessThanOrEqual(16 * 1024 * 1024);
    await page.evaluate(() => (window as any).budgetPdf.destroy());
    await expect(root).toHaveCount(0);
  });
});

test('reaches distant and final PDF pages within a bounded native scroll track', async ({ page }) => {
  const count = 15_000;
  const server = await servePdfFixture(Buffer.from(createPdfFixture(count, false, 0, undefined, 100, 0)));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, url }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div'); host.style.cssText = 'position:fixed;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host);
      await session.load(url, { descriptor: { source: url, name: 'long.pdf' } });
      Object.assign(window, { longPdf: session, longPdfHost: host });
    }, { moduleUrl, url: server.url });
    const root = page.locator('.pdfv-preview'), slots = page.locator('.pdfv-page-slot');
    expect(await root.evaluate(element => element.scrollHeight)).toBe(8_000_000);
    expect(await slots.count()).toBeLessThanOrEqual(3);
    await page.evaluate(() => (window as any).longPdf.goToPage(7499));
    const middle = page.locator('canvas[data-page-index="7499"][data-rendered="true"]');
    await expect(middle).toBeInViewport();
    expect(await slots.count()).toBeLessThanOrEqual(3);
    await page.evaluate(() => (window as any).longPdf.setScale(2));
    await expect(middle).toHaveAttribute('height', '1200');
    const { start, ratio, viewport } = await root.evaluate((element, count) => {
      const viewport = element.clientHeight;
      const height = parseFloat((element.querySelector('canvas[data-page-index="7499"]') as HTMLCanvasElement).style.height);
      return { start: element.scrollTop, ratio: (count * (height + 16) - 16 - viewport) / (element.scrollHeight - viewport), viewport };
    }, count);
    expect(ratio).toBeGreaterThan(2);
    const step = (key: string) => root.evaluate((element, key) => {
      (element as HTMLElement).focus();
      const before = element.scrollTop;
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      return { consumed: event.defaultPrevented, delta: element.scrollTop - before };
    }, key);
    const down = await step('PageDown');
    expect(down.consumed).toBe(true);
    expect(down.delta * ratio).toBeGreaterThan(viewport - 60);
    expect(down.delta * ratio).toBeLessThan(viewport);
    const up = await step('PageUp');
    expect(up.consumed).toBe(true);
    expect(Math.abs(up.delta + down.delta)).toBeLessThanOrEqual(1);
    expect(Math.abs(await root.evaluate(element => element.scrollTop) - start)).toBeLessThanOrEqual(1);
    await page.evaluate(() => (window as any).longPdf.setScale(1));
    await root.evaluate(element => { element.scrollTop = element.scrollHeight; });
    const last = page.locator(`canvas[data-page-index="${count - 1}"][data-rendered="true"]`);
    await expect(last).toBeInViewport({ ratio: .95 });
    expect(await last.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(550);
    expect(await page.evaluate(() => (window as any).longPdf.getState().pageIndex)).toBe(count - 1);
    expect(await slots.count()).toBeLessThanOrEqual(3);
    await page.evaluate(() => (window as any).longPdf.setScale(.75));
    await expect.poll(() => root.evaluate(element => element.scrollHeight)).toBeLessThan(8_000_000);
    await expect(last).toBeInViewport({ ratio: .95 });
    await expect.poll(() => page.evaluate(() => (window as any).longPdf.getState().pageIndex)).toBe(count - 1);
    await page.evaluate(() => (window as any).longPdf.setScale(1));
    await expect.poll(() => root.evaluate(element => element.scrollHeight)).toBe(8_000_000);
    await expect(last).toBeInViewport({ ratio: .95 });
    await page.setViewportSize({ width: 1000, height: 2000 });
    await page.evaluate(() => { (window as any).longPdfHost.style.height = '1800px'; });
    await expect.poll(() => root.evaluate(element => element.clientHeight)).toBe(1800);
    await expect(last).toBeInViewport({ ratio: .95 });
    const selected = (method: 'next' | 'prev') => page.evaluate(async method => {
      const session = (window as any).longPdf;
      session[method]();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return session.getState().pageIndex;
    }, method);
    expect(await selected('prev')).toBe(count - 2);
    expect(await selected('next')).toBe(count - 1);
    await root.evaluate(element => { element.scrollTop -= 96; });
    await expect(last).toBeInViewport({ ratio: .7 });
    const readIndex = () => page.evaluate(() => (window as any).longPdf.getState().pageIndex);
    await expect.poll(readIndex).toBe(count - 2);
    await root.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect.poll(readIndex).toBe(count - 1);
    expect(await root.evaluate(element => element.scrollHeight)).toBe(8_000_000);
    expect(await slots.count()).toBeLessThanOrEqual(6);
    await page.evaluate(() => (window as any).longPdf.destroy());
  } finally { await server.close(); }
});

test('releases the drawing operators of distant PDF pages and paints them again when revisited', async ({ page }) => {
  const server = await servePdfFixture(Buffer.from(createPdfFixture(36, false, 0, undefined, 6, 1200)));
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
    await page.evaluate(async ({ moduleUrl, url }) => {
      const { PdfPreviewSession } = await import(/* @vite-ignore */ moduleUrl);
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;width:800px;height:600px';
      document.body.replaceChildren(host);
      const session = new PdfPreviewSession(host);
      await session.load(url, { descriptor: { source: url, name: 'vector-pages.pdf' } });
      Object.assign(window, { vectorPdf: session });
    }, { moduleUrl, url: server.url });
    const visited = [0, 8, 16, 24, 32];
    const counts = () => page.evaluate(async (indices) => {
      // Inspect the pinned PDF.js operator lists without starting a fresh render.
      const { document } = (window as any).vectorPdf;
      return Promise.all(indices.map(async index => {
        const proxy = await document.getPage(index + 1);
        const states = proxy._intentStates as Map<string, { operatorList: { fnArray: number[] } }>;
        return Array.from(states.values()).reduce((total, state) => total + state.operatorList.fnArray.length, 0);
      }));
    }, visited);
    const visit = async (index: number) => {
      await page.evaluate(index => (window as any).vectorPdf.goToPage(index), index);
      const slot = page.locator(`.pdfv-page-slot[data-page-index="${index}"]`);
      await expect(slot.locator('canvas[data-rendered="true"]')).toBeVisible();
      await expect(slot.locator('.pdfv-text-layer[data-rendered="true"]')).toHaveText(`Document page ${index + 1}`);
    };
    const painted = [];
    for (const [i, index] of visited.entries()) {
      await visit(index);
      const count = (await counts())[i];
      expect(count).toBeGreaterThan(1000);
      painted.push(count);
    }
    await expect.poll(counts, { timeout: 3000 }).toEqual([0, 0, 0, 0, painted[4]]);
    await visit(0);
    await expect.poll(counts).toEqual([painted[0], 0, 0, 0, 0]);
    await page.evaluate(() => (window as any).vectorPdf.destroy());
  } finally { await server.close(); }
});

test('preserves the latest PDF while switching, aborting and destroying delayed reads', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/pdf/src/index.ts')}`, page.url()).href;
  const sampleUrl = new URL('samples/filens-cosmic-atlas.pdf', page.url()).href;
  const result = await page.evaluate(async ({ moduleUrl, sampleUrl }) => {
    const { createPdfPreviewDriver } = await import(/* @vite-ignore */ moduleUrl);
    const bytes = new Uint8Array(await (await fetch(sampleUrl)).arrayBuffer());
    const host = document.createElement('div'); host.style.cssText = 'width:800px;height:600px'; document.body.replaceChildren(host);
    const session = createPdfPreviewDriver().createSession(host);
    let rendered = 0;
    session.on('rendered', () => rendered++);
    const delayed = () => {
      let release!: (value: ArrayBuffer) => void;
      let start!: () => void;
      const started = new Promise<void>(resolve => { start = resolve; });
      const source = new File([], 'delayed.pdf');
      Object.defineProperty(source, 'arrayBuffer', { value: () => new Promise<ArrayBuffer>(resolve => { release = resolve; start(); }) });
      return { source, started, release: () => release(new ArrayBuffer(0)) };
    };
    const load = (source: File | Uint8Array, signal?: AbortSignal) => session.load(source, { descriptor: { source, name: source instanceof File ? source.name : 'current.pdf' }, signal });
    const old = delayed(), pending = load(old.source);
    await old.started;
    await load(bytes);
    old.release(); await pending;
    const currentPreserved = session.getState().title === 'current.pdf' && session.getState().pageCount === 3 && host.querySelectorAll('canvas').length > 0;
    const controller = new AbortController(), cancelled = delayed();
    const cancellation = load(cancelled.source, controller.signal).then(() => 'loaded', (error: Error) => error.name);
    await cancelled.started;
    controller.abort(); cancelled.release();
    const abort = await cancellation;
    const last = delayed(), unfinished = load(last.source);
    await last.started;
    session.destroy(); last.release(); await unfinished;
    return { currentPreserved, abort, rendered, destroyed: !host.childElementCount };
  }, { moduleUrl, sampleUrl });
  expect(result).toEqual({ currentPreserved: true, abort: 'AbortError', rendered: 1, destroyed: true });
  expect(errors).toEqual([]);
});
