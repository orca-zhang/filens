import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { posix, resolve } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { expect, test as base, type Page, type Route } from '@playwright/test';
import { unzipSync } from 'fflate';
import { createDocxFixture } from '../../../packages/docx/test/fixtures/document.mjs';

const input = Buffer.from('{\\rtf1\\ansi Real URL source / alpha}');
const converted = createDocxFixture(1);
const test = base.extend<{ adapter: { origin: string; forms: FormData[] } }>({
  adapter: async ({}, use) => {
    const forms: FormData[] = [];
    // Read the wire payload because WebKit omits multipart file bytes from intercepted requests.
    const server = createServer(async (request, response) => {
      response.setHeader('Access-Control-Allow-Origin', '*');
      try {
        const body = new Uint8Array(await buffer(request));
        forms.push(await new Response(body, { headers: { 'Content-Type': request.headers['content-type'] ?? '' } }).formData());
        if (request.url === '/binary') {
          response.writeHead(200, {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'Access-Control-Expose-Headers': 'x-preview-format',
            'x-preview-format': 'docx'
          }).end(converted);
        } else {
          const base64 = Buffer.from(converted).toString('base64');
          const source = request.url === '/data-url'
            ? { dataUrl: `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${base64}` }
            : { base64 };
          response.writeHead(200, { 'Content-Type': 'application/json' })
            .end(JSON.stringify({ format: 'docx', ...source }));
        }
      } catch (error) {
        response.writeHead(500).end(String(error));
      }
    });
    await new Promise<void>((ready, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', ready);
    });
    const address = server.address();
    try {
      if (!address || typeof address === 'string') throw new Error('HTTP adapter fixture has no TCP address.');
      await use({ origin: `http://127.0.0.1:${address.port}`, forms });
    } finally {
      await new Promise<void>(closed => server.close(() => closed()));
    }
  }
});
const prepare = async (page: Page) => {
  await page.route('**/converter-library/*.js', async route => {
    const file = posix.basename(new URL(route.request().url()).pathname);
    if (file === 'fflate.js') {
      return route.fulfill({ contentType: 'text/javascript', path: resolve('node_modules/fflate/esm/browser.js') });
    }
    const body = await readFile(resolve('packages/converter-client/dist', file), 'utf8');
    return route.fulfill({ contentType: 'text/javascript', body: body.replaceAll('from "fflate"', 'from "./fflate.js"') });
  });
  await page.goto('./');
  const url = new URL('converter-library/index.js', page.url()).href;
  await page.evaluate(async url => {
    const lib = await import(/* @vite-ignore */ url);
    (window as any).converterSource = { lib };
  }, url);
};

test('downloads an HTTP source and uploads its complete bytes before reading a binary response', async ({ page, adapter }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/adapter-source.rtf', route => route.fulfill({ contentType: 'application/rtf', body: input }));
  await prepare(page);
  const bytes = await page.evaluate(async endpoint => {
    const { lib } = (window as any).converterSource;
    const source = new URL('adapter-source.rtf', location.href).href;
    const client = lib.createHttpConverterClient({ endpoint, responseType: 'blob' });
    const result = await client.convert({ source, name: source, sourceFormat: 'rtf', targetFormat: 'docx' }, { descriptor: { source, name: source } });
    return { format: result.format, bytes: [...new Uint8Array(await result.source.arrayBuffer())] };
  }, `${adapter.origin}/binary`);
  expect(adapter.forms).toHaveLength(1);
  const [form] = adapter.forms;
  expect(form.get('sourceFormat')).toBe('rtf'); expect(form.get('targetFormat')).toBe('docx');
  expect(Buffer.from(await (form.get('file') as File).arrayBuffer())).toEqual(input);
  expect(bytes.format).toBe('docx'); expect(Buffer.from(bytes.bytes)).toEqual(Buffer.from(converted));
  expect(errors).toEqual([]);
});

test('cancels a real source download without submitting it for HTTP conversion', async ({ page }) => {
  let receive!: (route: Route) => void;
  const held = new Promise<Route>(resolve => { receive = resolve; });
  let posts = 0;
  await page.route('**/delayed-adapter-source.rtf', route => { receive(route); });
  await page.route('**/adapter-convert', route => { posts++; return route.fulfill({ json: { format: 'docx', text: 'unexpected' } }); });
  await prepare(page);
  await page.evaluate(() => {
    const state = (window as any).converterSource, source = new URL('delayed-adapter-source.rtf', location.href).href;
    state.controller = new AbortController(); state.outcome = 'pending';
    state.task = state.lib.createHttpConverterClient({ endpoint: 'adapter-convert' })
      .convert({ source, name: source, sourceFormat: 'rtf', targetFormat: 'docx' }, { descriptor: { source }, signal: state.controller.signal })
      .then(() => { state.outcome = 'loaded'; }, (error: Error) => { state.outcome = error.name; });
  });
  const route = await held;
  try {
    await page.evaluate(() => (window as any).converterSource.controller.abort());
    await expect.poll(() => page.evaluate(() => (window as any).converterSource.outcome)).toBe('AbortError');
  } finally { await route.fulfill({ body: input }); }
  await page.evaluate(() => (window as any).converterSource.task);
  expect(posts).toBe(0);
});

test('retries a real WASM URL after a temporary failure and converts a source whose name is its URL', async ({ page }) => {
  let loads = 0;
  await page.route('**/retry-converter.wasm', async route => {
    loads++;
    if (loads === 1) await route.fulfill({ status: 503, body: 'temporary failure' });
    else await route.fulfill({ contentType: 'application/wasm', body: await readFile('wasm/converter-core/dist/converter-core.wasm') });
  });
  await page.route('**/adapter-source.rtf', route => route.fulfill({ contentType: 'application/rtf', body: input }));
  await prepare(page);
  const result = await page.evaluate(async () => {
    const { lib } = (window as any).converterSource, source = new URL('adapter-source.rtf', location.href).href;
    const client = lib.createWasmConverterClient({ wasm: new URL('retry-converter.wasm', location.href) });
    const request = { source, name: source, sourceFormat: 'rtf', targetFormat: 'docx' }, context = { descriptor: { source, name: source } };
    let failure = '';
    try { await client.convert(request, context); } catch (error) { failure = (error as Error).message; }
    const result = await client.convert(request, context);
    const again = await client.convert(request, context);
    return { failure, format: result.format, bytes: [...result.source], same: String(result.source) === String(again.source) };
  });
  expect(result.failure).toContain('Failed to fetch converter WASM: 503'); expect(loads).toBe(2);
  expect(result.format).toBe('docx'); expect(result.same).toBe(true);
  const entries = unzipSync(new Uint8Array(result.bytes));
  expect(new TextDecoder().decode(entries['word/document.xml'])).toContain('Real URL source / alpha');
});

for (const mode of ['json', 'data-url', 'binary'] as const) test(`clears the protected ${mode} conversion after preview closes`, async ({ page, adapter }) => {
  await page.route('**/adapter-source.rtf', route => route.fulfill({ contentType: 'application/rtf', body: input }));
  await prepare(page);
  const coreUrl = new URL(`@fs${resolve('packages/core/src/preview/index.ts')}`, page.url()).href;
  const docxUrl = new URL(`@fs${resolve('packages/docx/src/index.ts')}`, page.url()).href;
  await page.evaluate(async ({ coreUrl, docxUrl, endpoint, responseType }) => {
    const core = await import(/* @vite-ignore */ coreUrl), docx = await import(/* @vite-ignore */ docxUrl);
    const state = (window as any).converterSource, host = document.createElement('div'); document.body.replaceChildren(host);
    state.host = host;
    const client = state.lib.createHttpConverterClient({ endpoint, responseType });
    state.previewer = core.createPreviewer(host, {
      drivers: [docx.createDocxPreviewDriver()],
      converter: {
        async convert(request: unknown, context: unknown) {
          const result = await client.convert(request, context);
          state.output = result.source;
          return result;
        }
      }
    });
    await state.previewer.preview(new URL('adapter-source.rtf', location.href).href, { sensitive: true });
  }, { coreUrl, docxUrl, endpoint: `${adapter.origin}/${mode}`, responseType: mode === 'binary' ? 'blob' : 'json' });
  expect(adapter.forms).toHaveLength(1);
  expect(Buffer.from(await (adapter.forms[0].get('file') as File).arrayBuffer())).toEqual(input);
  await expect(page.locator('section.docx').filter({ hasText: 'Image 1' })).toBeVisible();
  expect(await page.locator('section.docx img').evaluate(async node => { const image = node as HTMLImageElement; await image.decode(); return [image.naturalWidth, image.naturalHeight]; })).toEqual([256, 256]);
  expect(await page.evaluate(() => {
    const state = (window as any).converterSource;
    const readable = (state.output as Uint8Array).some(byte => byte !== 0);
    state.previewer.destroy();
    return { readable, cleared: (state.output as Uint8Array).every(byte => byte === 0), children: state.host.childElementCount };
  })).toEqual({ readable: true, cleared: true, children: 0 });
});
