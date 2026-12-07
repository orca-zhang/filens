import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync, brotliDecompressSync } from 'node:zlib';
import { chromium, expect } from '@playwright/test';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';
import { transform } from 'esbuild';
import { createTiffPresentation } from '../packages/core/test/fixtures/tiff-presentation.mjs';
import { createPanoramaBitmap } from '../packages/panorama/test/fixtures/bitmap.mjs';
import { createPdfIccFixture, createPdfJbig2Fixture, createPdfJpeg2000Fixture,
  samplePdfIccCanvas, samplePdfJbig2Canvas } from '../packages/pdf/test/fixtures/document.mjs';
import { createDeferredRegexWorkbook, createRegexWorkbook } from '../packages/xlsx/test/fixtures/array-selection-workbook.mjs';

const directoryIndex = process.argv.indexOf('--directory');
const directory = directoryIndex < 0 ? 'packages/preview/dist/all-in-one' : process.argv[directoryIndex + 1];
const code = await readFile(`${directory}/filens.js`), report = JSON.parse(await readFile(`${directory}/asset-packing.json`, 'utf8'));
const representations = { gzip: await readFile(`${directory}/filens.js.gz`), br: await readFile(`${directory}/filens.js.br`) };
assert.deepEqual(gunzipSync(representations.gzip), code);
assert.deepEqual(brotliDecompressSync(representations.br), code);
for (const [name, bytes] of Object.entries(representations)) {
  assert(bytes.length <= 4_000_000, `${name} exceeds 4 MB.`);
  const recorded = report.delivery[name === 'br' ? 'brotli' : name];
  assert.equal(bytes.length, recorded.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), recorded.sha256);
}
// Preserve ordinary downstream ES2020 builds: no top-level await or loader module.
await transform(code.toString(), { loader: 'js', target: 'es2020', format: 'esm' });
const baselineIndex = process.argv.indexOf('--baseline');
if (baselineIndex >= 0) representations.baseline = gzipSync(await readFile(process.argv[baselineIndex + 1]), { level: 9 });
const step = [...await readFile('packages/model3d/test/fixtures/occt/cube.stp')];
const panorama = { name: 'horizon.pano', base64: Buffer.from(createPanoramaBitmap(512)).toString('base64') };
const regexWorkbook = Buffer.from(await createRegexWorkbook()).toString('base64');
const deferredRegexWorkbook = Buffer.from(await createDeferredRegexWorkbook(true)).toString('base64');
const regexEngine = await readFile(`${directory}/xlsx/pcre2.wasm`);
const pdfDecoders = new Map([
  ['jpeg2000.pdf', { file: 'openjpeg', fixture: createPdfJpeg2000Fixture, check: checkJpxPixels }],
  ['jbig2.pdf', { file: 'jbig2', fixture: createPdfJbig2Fixture, check: checkJbig2Pixels }],
  ['icc.pdf', { file: 'qcms_bg', fixture: createPdfIccFixture, check: checkIccPixels }]
]);
for (const decoder of pdfDecoders.values()) {
  decoder.wasm = await readFile(`${directory}/pdf/${decoder.file}.wasm`);
}
const wasmAssets = new Map([['xlsx/pcre2.wasm', regexEngine],
  ...Array.from(pdfDecoders.values(), decoder => [`pdf/${decoder.file}.wasm`, decoder.wasm])]);
const fixtures = await Promise.all([
  ['apps/demo/public/samples/filens-cosmic-atlas.pdf', 'atlas.pdf'],
  ['apps/demo/public/samples/legacy-project-workflow.doc', 'legacy.doc'],
  ['apps/demo/public/samples/a.pages', 'sample.pages'],
  ['apps/demo/public/samples/a.numbers', 'sample.numbers'],
  ['apps/demo/public/samples/filens-weekend.key', 'weekend.key'],
  ['packages/converter-client/test/fixtures/heif/420-srgb8-full.heic', 'color.heic'],
  ['packages/converter-client/test/fixtures/heif/grid-linear10-icc-alpha-nested-vui.heic', 'grid-alpha.heic'],
  ['apps/demo/public/samples/raw/pentax-k-r.dng', 'camera.dng'],
  ['apps/demo/public/samples/filens-cosmic-atlas.pdf', 'atlas-again.pdf']
].map(async ([file, name]) => ({ name, base64: (await readFile(file)).toString('base64') })));
const tiff = await createTiffPresentation(true);
const tiffName = 'embedded-tiff.pptx';
// Keep the second PDF open at the end to check worker teardown on destroy.
fixtures.splice(fixtures.length - 1, 0, { name: tiffName, title: 'Master Title', base64: Buffer.from(tiff.bytes).toString('base64') });
const pdfImageFixtures = Array.from(pdfDecoders, ([name, decoder]) => ({ name, base64: Buffer.from(decoder.fixture()).toString('base64') }));
const fixturesWithPdfImages = [...fixtures.slice(0, -1), ...pdfImageFixtures, fixtures.at(-1)];
async function checkJpxPixels(page) {
  const canvas = page.locator('canvas.pdfv-page[data-rendered=true]').first();
  await expect.poll(() => canvas.evaluate(element => {
    const pixel = element.getContext('2d').getImageData(element.width >> 1, element.height >> 1, 1, 1).data;
    return Math.max(...pixel.map((value, index) => Math.abs(value - [25, 75, 211, 255][index])));
  })).toBeLessThanOrEqual(10);
}
async function checkJbig2Pixels(page) {
  const canvas = page.locator('canvas.pdfv-page[data-rendered=true]').first();
  await expect.poll(() => canvas.evaluate(samplePdfJbig2Canvas)).toEqual([0, 255, 255, 0]);
}
async function checkIccPixels(page) {
  const canvas = page.locator('canvas.pdfv-page[data-rendered=true]').first();
  await expect.poll(async () => Math.max(...await canvas.evaluate(samplePdfIccCanvas))).toBeLessThanOrEqual(2);
}
async function checkTiffPixels(page) {
  const image = page.locator('.pptxv-slide img[src^="data:image/png"]').first();
  await expect(image).toBeVisible();
  const result = await image.evaluate(async element => {
    await element.decode();
    const canvas = document.createElement('canvas');
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(element, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    return { width: canvas.width, height: canvas.height, hash };
  });
  assert.deepEqual(result, { width: tiff.width, height: tiff.height, hash: createHash('sha256').update(tiff.firstPage).digest('hex') });
}
async function checkPanorama(page) {
  await page.evaluate(({ name, base64 }) => {
    window.viewer.update({ name, src: Uint8Array.fromBase64(base64) });
  }, panorama);
  await expect.poll(() => page.evaluate(() => window.lastRendered?.title)).toBe(panorama.name);
  const canvas = page.locator('canvas.panoramav-canvas');
  const readRow = () => canvas.evaluate(async canvas => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const gl = canvas.getContext('webgl2');
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
    const pixels = new Uint8Array(width * 4);
    gl.readPixels(0, Math.floor(height / 2), width, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return { pixels: Array.from(pixels), error: gl.getError() };
  });
  const frame = await readRow();
  assert.equal(frame.error, 0);
  assert(frame.pixels.some((value, index) => value !== frame.pixels[index % 4]), 'Panorama must draw its texture.');
  await canvas.dispatchEvent('wheel', { deltaY: -100, cancelable: true });
  const zoomed = await readRow();
  assert.equal(zoomed.error, 0);
  assert.notDeepEqual(zoomed.pixels, frame.pixels, 'Panorama must redraw after zoom.');
  const handle = await canvas.elementHandle();
  await page.evaluate(() => window.viewer.update({ name: 'replacement.txt', src: new TextEncoder().encode('Panorama closed') }));
  await expect(page.locator('#host')).toContainText('Panorama closed');
  assert(await handle.evaluate(canvas => !canvas.isConnected && canvas.getContext('webgl2').isContextLost()));
  await handle.dispose();
}
const isIwork = fixture => /\.(pages|numbers|key)$/.test(fixture.name);
const zipMarker = 'Compressed, encrypted ZIP entry.';
const zipPassword = 'fixture password';
const encryptedZips = await Promise.all([true, false].map(async zipCrypto => {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  const entry = await zip.add('secret.txt', new TextReader((zipMarker + '\n').repeat(128)), { password: zipPassword, zipCrypto, level: 6 });
  assert(entry.compressedSize < entry.uncompressedSize);
  return { name: zipCrypto ? 'zipcrypto.zip' : 'aes.zip', bytes: [...await zip.close()] };
}));
const csp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src 'self' blob: data:; worker-src 'self' blob:; img-src 'self' blob: data:; font-src 'self' blob: data:";
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const wasmPath = /^\/(?:gzip|br)\/(.+\.wasm)$/.exec(url.pathname)?.[1];
  const wasm = wasmAssets.get(wasmPath);
  if (wasm) {
    response.writeHead(200, { 'content-type': 'application/wasm' });
    response.end(wasm);
    return;
  }
  if (url.pathname.endsWith('/filens.js')) {
    const kind = url.pathname.split('/')[1], bytes = representations[kind];
    if (!bytes) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'content-type': 'text/javascript', 'content-encoding': kind === 'baseline' ? 'gzip' : kind,
      'content-length': bytes.length, 'cache-control': 'no-store' });
    response.end(bytes); return;
  }
  if (url.pathname === '/loader.js') {
    response.writeHead(200, { 'content-type': 'text/javascript' });
    response.end(`const start=performance.now();
      const {createPreview}=await import('/'+new URL(location.href).searchParams.get('kind')+'/filens.js');
      window.importMs=performance.now()-start;window.previewErrors=[];
      window.viewer=createPreview('#host',{src:new TextEncoder().encode('Compressed transport marker'),name:'initial.txt',
        onRendered:state=>{window.lastRendered=state},onError:error=>window.previewErrors.push(error.message)});`);
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': csp });
  response.end('<!doctype html><div id="host" style="width:800px;height:600px"></div><script type="module" src="/loader.js"></script>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch(), cases = [];
try {
  for (const kind of process.argv.includes('--offline-only') ? [] : Object.keys(representations)) {
    const samples = [];
    const samplesForMode = kind === 'baseline' ? fixtures : fixturesWithPdfImages;
    for (let trial = 0; trial < 3; trial++) {
      const page = await browser.newPage(), errors = [], requests = [], violations = [];
      let heldRegex;
      await page.addInitScript(() => {
        window.wasmBlobs = 0; window.workerBlobs = 0;
        window.Blob = new Proxy(Blob, {
          construct(target, args, newTarget) {
            const blob = Reflect.construct(target, args, newTarget);
            if (blob.type.startsWith('text/javascript')) window.workerBlobs++;
            return blob;
          }
        });
        const original = URL.createObjectURL;
        URL.createObjectURL = blob => { if (blob.type === 'application/wasm') window.wasmBlobs++; return original(blob); };
      });
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (/Content Security Policy|Refused to/.test(message.text())) violations.push(message.text()); });
      await page.route('**/*', async route => {
        const url = route.request().url();
        if (!url.startsWith(origin) && !/^(blob:|data:)/.test(url)) return route.abort();
        requests.push(url);
        if (url.endsWith('/xlsx/pcre2.wasm')) await heldRegex;
        return route.continue();
      });
      try {
        await page.goto(`${origin}/?kind=${kind}`);
        await expect(page.locator('#host')).toContainText('Compressed transport marker');
        if (report.groups && kind !== 'baseline') assert.equal(await page.evaluate(() => window.wasmBlobs), 0, 'Text must not restore WASM.');
        if (report.groups?.length > 2 && kind !== 'baseline') assert.equal(await page.evaluate(() => window.workerBlobs), 0, 'Text must not create workers.');
        samples.push(await page.evaluate(() => window.importMs));
        if (!trial) {
          await page.evaluate(bytes => window.viewer.update({ src: new Uint8Array(bytes), name: 'cube.stp' }), step);
          await expect.poll(() => page.evaluate(() => window.lastRendered?.title), { timeout: 30000 }).toBe('cube.stp');
          assert.equal(await page.evaluate(() => window.lastRendered.metadata.triangleCount), 12);
          await checkPanorama(page);
          for (const fixture of samplesForMode) {
            const decoder = pdfDecoders.get(fixture.name);
            const decoderReads = () => requests.filter(url => url.endsWith(`/pdf/${decoder.file}.wasm`));
            if (decoder) assert.equal(decoderReads().length, 0);
            await page.evaluate(({ base64, name }) => {
              window.lastRendered = null; window.viewer.update({ src: Uint8Array.fromBase64(base64), name });
            }, fixture);
            if (isIwork(fixture)) {
              await page.waitForFunction(() => window.lastRendered || window.previewErrors.length, null, { timeout: 60_000 });
              assert.deepEqual(await page.evaluate(() => window.previewErrors), [], fixture.name);
              assert(await page.locator('#host').innerText(), `${fixture.name} must render content.`);
            } else {
              await expect.poll(() => page.evaluate(() => window.lastRendered?.title), { timeout: 60_000 }).toBe(fixture.title ?? fixture.name);
            }
            if (fixture.name === tiffName) await checkTiffPixels(page);
            if (decoder) {
              await decoder.check(page);
              assert.equal(decoderReads().length, 1);
            }
          }
          const regexRequests = () => requests.filter(url => url.endsWith('/xlsx/pcre2.wasm'));
          assert.equal(regexRequests().length, 0);
          if (kind !== 'baseline') {
            let release;
            heldRegex = new Promise(resolve => { release = resolve; });
            const grid = page.locator('.xlsxv-grid');
            const firstRow = grid.locator('tr[aria-rowindex="2"]');
            try {
              await page.evaluate(base64 => window.viewer.update({ src: Uint8Array.fromBase64(base64), name: 'deferred-regex.xlsx' }), deferredRegexWorkbook);
              await expect.poll(() => regexRequests().length).toBe(1);
              await expect(firstRow.locator('td[aria-colindex="2"]')).toHaveText('Report ID17');
              await expect(firstRow.locator('td[aria-colindex="3"]')).toHaveText('99');
              await expect(firstRow.locator('td[aria-colindex="4"]')).toHaveAttribute('aria-busy', 'true');
            } finally { release(); }
            await expect(firstRow.locator('td[aria-colindex="4"]')).toHaveText('17');
            await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
            await expect(grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]')).toHaveText('17');
            await page.evaluate(base64 => window.viewer.update({ src: Uint8Array.fromBase64(base64), name: 'regex.xlsx' }), regexWorkbook);
            await expect(firstRow.locator('td[aria-colindex="2"]')).toHaveText('TRUE');
            assert.equal(regexRequests().length, 1);
          }
          assert.equal(requests.filter(url => /\/filens\.js$/.test(url)).length, 1);
          assert.deepEqual(await page.evaluate(() => window.previewErrors), []);
        }
        await page.evaluate(() => window.viewer.destroy());
        await expect(page.locator('#host')).toBeEmpty();
        assert.deepEqual(errors, []);
        assert.deepEqual(violations, []);
      } finally { await page.close(); }
    }
    if (kind !== 'baseline') {
      const page = await browser.newPage({ locale: 'en-US' }), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.addInitScript(() => { globalThis.DecompressionStream = undefined; });
        await page.goto(`${origin}/?kind=${kind}`);
        await expect(page.locator('#host')).toContainText('Compressed transport marker');
        for (const file of encryptedZips) {
          await page.evaluate(({ name, bytes }) => window.viewer.update({ src: new Uint8Array(bytes), name }), file);
          await page.locator('tr.archivev-row').filter({ hasText: 'secret.txt' }).click();
          const password = page.getByLabel('Document password', { exact: true });
          await password.fill('incorrect');
          await password.press('Enter');
          await expect(page.getByRole('alert')).toContainText('Incorrect password.');
          await password.fill(zipPassword);
          await password.press('Enter');
          await expect(page.locator('.archivev-entry-preview')).toContainText(zipMarker);
        }
        assert.deepEqual(errors, []);
      } finally { await page.close(); }
    }
    cases.push({ encoding: kind, bytes: representations[kind].length, samplesMs: samples,
      medianImportMs: [...samples].sort((a, b) => a - b)[1], cspWithoutJsEval: true,
      formats: ['text', 'step', panorama.name, ...samplesForMode.map(fixture => fixture.name)],
      encryptedZipWithoutNativeDecompression: kind !== 'baseline', deferredWasm: Boolean(report.groups) });
  }
  const offlineDirectory = await mkdtemp(path.join(tmpdir(), 'filens-packed-offline-'));
  const context = await browser.newContext({ offline: true });
  try {
    const html = path.join(offlineDirectory, 'preview.html');
    const embedded = Array.from(pdfDecoders.values(), ({ file, wasm }) =>
      `<script id="filens-pdf-${file}" type="application/octet-stream">${wasm.toString('base64')}</script>`).join('');
    await writeFile(html, `<!doctype html><div id="host" style="width:800px;height:600px"></div>
      ${embedded}<script type="module">
      const bytes=Uint8Array.from(atob('${code.toString('base64')}'),character=>character.charCodeAt(0));
      window.runtimeUrl=URL.createObjectURL(new Blob([bytes],{type:'text/javascript'}));
      const {createPreview}=await import(window.runtimeUrl);
      window.previewErrors=[];
      window.viewer=createPreview('#host',{src:new File(['Offline grouped assets'],'offline.txt'),
        onRendered:state=>window.lastRendered=state,onError:error=>window.previewErrors.push(error.message)});
      </script>`);
    const page = await context.newPage(), network = [], errors = [];
    await page.addInitScript(() => {
      const workers = window.localPdfWorkers = { started: 0, stopped: 0 };
      window.Worker = new Proxy(Worker, {
        construct(Worker, args) {
          const worker = new Worker(...args);
          if (args[1]?.name !== 'FiLens PDF') return worker;
          workers.started++;
          const terminate = worker.terminate.bind(worker);
          worker.terminate = () => { workers.stopped++; terminate(); };
          return worker;
        }
      });
    });
    page.on('request', request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(html).href);
    await expect(page.locator('#host')).toContainText('Offline grouped assets');
    await checkPanorama(page);
    for (const fixture of [{ name: 'cube.stp', base64: Buffer.from(step).toString('base64') }, ...fixturesWithPdfImages]) {
      await page.evaluate(({ base64, name }) => {
        window.lastRendered = null; window.viewer.update({ src: Uint8Array.fromBase64(base64), name });
      }, fixture);
      await page.waitForFunction(() => window.lastRendered || window.previewErrors.length, null, { timeout: 60_000 });
      assert.deepEqual(await page.evaluate(() => window.previewErrors), [], fixture.name);
      if (!isIwork(fixture)) assert.equal(await page.evaluate(() => window.lastRendered.title), fixture.title ?? fixture.name);
      if (fixture.name === 'cube.stp') assert.equal(await page.evaluate(() => window.lastRendered.metadata.triangleCount), 12);
      if (fixture.name === tiffName) await checkTiffPixels(page);
      await pdfDecoders.get(fixture.name)?.check(page);
    }
    assert.deepEqual(network, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.previewErrors), []);
    const pdfCount = fixturesWithPdfImages.filter(fixture => fixture.name.endsWith('.pdf')).length;
    await expect.poll(() => page.evaluate(() => window.localPdfWorkers)).toEqual({ started: pdfCount, stopped: pdfCount - 1 });
    await page.evaluate(() => { window.viewer.destroy(); URL.revokeObjectURL(window.runtimeUrl); });
    await expect(page.locator('#host')).toBeEmpty();
    await expect.poll(() => page.evaluate(() => window.localPdfWorkers)).toEqual({ started: pdfCount, stopped: pdfCount });
  } finally { await context.close(); await rm(offlineDirectory, { recursive: true }); }
  console.log(JSON.stringify({ browser: browser.version(), limit: 4_000_000, exactEncodings: true, es2020: true,
    offlineFileHtml: true, exactEmbeddedTiffPixels: true,
    cases }, null, 2));
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
