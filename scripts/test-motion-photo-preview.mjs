import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from '@playwright/test';
import JSZip from 'jszip';

const root = fileURLToPath(new URL('..', import.meta.url));
const assets = join(root, 'packages/preview/dist');
const fixtures = join(root, 'apps/demo/public/samples/live-photo');
const cli = resolve(process.argv[2] ?? 'dist/filens');
const samples = [
  { name: 'pixel-9-pro-xl-ultra-hdr-motion-photo.jpg', offset: 1754545, length: 3022367, codec: 'hevc',
    sha256: '0ce817ec72d3e1edd86837696e398e79dd0674b664765289d1a6ed235fbd3480', remote: true },
  { name: 'galaxy-a34-motion-photo.jpg', offset: 3331388, length: 4299219, codec: 'h264',
    sha256: 'b4104495a78cede89142180f79f9cf62ca11df9941911cf97774811d29f98f28', remote: true },
  { name: 'galaxy-s20fe-motion-photo.jpg', offset: 2416286, length: 3000815, codec: 'h264',
    sha256: 'b8772a62de9caffccf056f8a48210d4760b28e80ec42e37d8f6863987a7c9dbf', remote: true, noRanges: true },
  { name: 'galaxy-tab-s9-motion-photo.jpg', offset: 6270614, length: 1386527, codec: 'hevc',
    sha256: '704662ea7b2311f362dd30678e8d067ccf45c339d09aedc89a77107974cfc124' }
];
const stillName = 'apple-iphone-15-live-photo.jpg';
const photos = new Map(await Promise.all([...samples.map(sample => sample.name), stillName].map(async name =>
  [name, await readFile(join(fixtures, name))])));
const pixel = photos.get(samples[0].name);
const a34 = photos.get(samples[1].name);
const disabled = Buffer.from(a34);
const marker = disabled.indexOf('MotionPhoto="1"');
assert.notEqual(marker, -1);
disabled[marker + 'MotionPhoto="'.length] = 0x30;
photos.set('disabled.jpg', disabled);
const sefOnly = Buffer.from(a34);
const xmp = sefOnly.indexOf('http://ns.adobe.com/xap/1.0/\0');
assert.notEqual(xmp, -1);
sefOnly[xmp] = 0;
const damaged = Buffer.from(pixel);
damaged[samples[0].offset + 4] = 0;
photos.set('damaged.jpg', damaged);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const { instance: { exports: wasm } } = await WebAssembly.instantiate(await readFile(join(root, 'wasm/converter-core/dist/motion-photo.wasm')));
function call(parts, invoke) {
  const length = parts.reduce((n, part) => n + part.length, 0);
  const ptr = wasm.filens_motion_alloc(length);
  const memory = new Uint8Array(wasm.memory.buffer, ptr, length);
  let offset = 0;
  for (const part of parts) { memory.set(part, offset); offset += part.length; }
  try { return invoke(ptr, length); }
  finally { wasm.filens_motion_free(ptr, length); }
}
function inspect(bytes) {
  const head = bytes.subarray(0, 256 * 1024), tail = bytes.subarray(-8192);
  const packed = call([head, tail], ptr => wasm.filens_motion_locate(ptr, head.length, tail.length, bytes.length));
  if (!packed) return null;
  const offset = Number(BigInt.asUintN(64, packed) >> 32n), length = Number(packed & 0x7fffffffn);
  const kind = Number((packed >> 31n) & 1n);
  const prefix = bytes.subarray(offset, offset + Math.min(64, length));
  const skip = call([prefix], (ptr, count) => wasm.filens_motion_validate(ptr, count, length, kind)) - 1;
  return skip >= 0 ? [offset + skip, length - skip] : null;
}
for (const sample of samples) {
  const bytes = photos.get(sample.name);
  assert.deepEqual(inspect(bytes), [sample.offset, sample.length], sample.name);
  assert.equal(sha(bytes.subarray(sample.offset, sample.offset + sample.length)), sample.sha256);
}
for (const name of [stillName, 'disabled.jpg', 'damaged.jpg']) assert.equal(inspect(photos.get(name)), null);
assert.deepEqual(inspect(sefOnly), [samples[1].offset, samples[1].length]);
const mp4 = Buffer.from('000000186674797069736f6d0000000069736f6d6d703432', 'hex');
const legacyXml = Buffer.from(`http://ns.adobe.com/xap/1.0/\0<c xmlns:g="http://ns.google.com/photos/1.0/camera/" g:MicroVideo="1" g:MicroVideoOffset="${mp4.length}"/>`);
const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, legacyXml.length + 2]);
const legacy = Buffer.concat([jpegHeader, legacyXml, Buffer.from([0xff, 0xd9]), mp4]);
assert.deepEqual(inspect(legacy), [legacy.length - mp4.length, mp4.length]);

const directory = await mkdtemp(join(tmpdir(), 'filens-motion-photo-'));
let held;
const requests = [];
const server = createServer(async (request, response) => {
  const { pathname, searchParams } = new URL(request.url, 'http://127.0.0.1');
  if (pathname === '/observed') {
    return response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(requests.length));
  }
  const mode = /^\/(split|all-in-one)$/.exec(pathname)?.[1];
  if (mode) {
    return response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html><div id="mount" style="height:640px"></div>
      <script type="module">import {createPreview} from '/${mode}/filens.js'; window.createPreview = createPreview;</script>`);
  }
  const name = pathname.split('/').pop();
  const photo = pathname.startsWith('/photos/') && photos.get(name);
  if (photo) {
    const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
    if (range && !searchParams.has('full')) {
      const [start, end] = [Number(range[1]), Math.min(Number(range[2]) + 1, photo.length)];
      requests.push({ name, start, end });
      response.writeHead(206, { 'Content-Type': 'image/jpeg', 'Content-Length': end - start,
        'Content-Range': `bytes ${start}-${end - 1}/${photo.length}`, ETag: '"fixture"' });
      if (held && searchParams.has('hold') && start === samples[1].offset && end - start === samples[1].length) {
        response.on('close', held.closed);
        response.flushHeaders();
        held.opened();
        return;
      }
      return response.end(photo.subarray(start, end));
    }
    return response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': photo.length }).end(photo);
  }
  if (/^\/(split|all-in-one)\/[\w./-]+$/.test(pathname) && !pathname.includes('..')) {
    try {
      const bytes = await readFile(join(assets, pathname));
      return response.writeHead(200, { 'Content-Type': pathname.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' }).end(bytes);
    } catch {}
  }
  response.writeHead(404).end();
});

function exportPreview(source, name) {
  const output = join(directory, name);
  execFileSync(cli, ['preview', source, '--assets', join(root, 'dist/preview'), '--output', output, '--no-open'], { stdio: 'pipe' });
  return pathToFileURL(output).href;
}

async function open(page, { name, remote, noRanges, hold }) {
  await page.evaluate(async ({ name, remote, noRanges, hold }) => {
    const url = '/photos/' + name + (noRanges ? '?full=1' : hold ? '?hold=1' : '');
    let source = new TextEncoder().encode('Replacement text');
    if (name.endsWith('.jpg')) source = remote ? url : new File([await (await fetch(url)).blob()], name);
    window.preview?.destroy();
    await new Promise((resolve, reject) => {
      window.preview = window.createPreview('#mount', { src: source, name, onRendered: resolve, onError: reject });
    });
  }, { name, remote, noRanges, hold });
}

async function play(page, sample) {
  await page.getByRole('button', { name: 'Play Motion Photo' }).click();
  const download = page.getByRole('link', { name: 'Download video' });
  const actual = await download.evaluate(async anchor => {
    const data = await (await fetch(anchor.href)).arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', data);
    return { length: data.byteLength, sha256: Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('') };
  });
  assert.deepEqual(actual, { length: sample.length, sha256: sample.sha256 });
  let outcome;
  try {
    outcome = await page.waitForFunction(() => {
      const video = document.querySelector('video[aria-label="Motion Photo video"]');
      if (video?.error || video?.hidden) return 'unsupported';
      if (video?.currentTime > 0.05 && video.videoWidth > 0) return 'played';
    }, null, { timeout: 8000 }).then(handle => handle.jsonValue());
  } catch (error) {
    const state = await page.locator('video').evaluate(video => ({
      time: video.currentTime, duration: video.duration, paused: video.paused, readyState: video.readyState,
      networkState: video.networkState, size: [video.videoWidth, video.videoHeight]
    }));
    throw new Error(`${sample.name} did not play or report codec rejection (${JSON.stringify(state)})`, { cause: error });
  }
  if (sample.codec === 'h264') assert.equal(outcome, 'played');
  if (outcome === 'unsupported') await page.getByText('Motion Photo video could not be played.').waitFor();
  await page.getByRole('button', { name: 'Back to photo' }).click();
  await page.getByRole('button', { name: 'Play Motion Photo' }).waitFor();
  assert.equal(await download.count(), 0);
  return outcome;
}

try {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const sample = samples[1];
  const offline = exportPreview(join(fixtures, sample.name), 'photo.html');
  const zip = join(directory, 'photos.zip');
  await writeFile(zip, await new JSZip().file(sample.name, a34).generateAsync({ type: 'nodebuffer' }));
  const archive = exportPreview(zip, 'archive.html');
  assert.match(await readFile(new URL(offline), 'utf8'), /id="filens-motion-photo"/);
  for (const [browserName, launcher] of Object.entries({ chromium, firefox, webkit })) {
    const browser = await launcher.launch();
    try {
      const page = await browser.newPage({ locale: 'en-US' });
      await page.route('**/*', route => {
        const url = route.request().url();
        return /^(?:file:|blob:|data:)/.test(url) || url.startsWith(origin) ? route.continue() : route.abort();
      });
      const assetRequests = [];
      page.on('request', request => { if (request.url().endsWith('/media/motion-photo.js')) assetRequests.push(request.url()); });
      for (const mode of ['split', 'all-in-one']) {
        const count = assetRequests.length;
        await page.goto(origin + '/' + mode);
        await page.waitForFunction(() => window.createPreview);
        await open(page, { name: 'startup.txt' });
        assert.equal(assetRequests.length, count);
        const outcomes = [];
        for (const photo of samples) {
          const before = requests.length;
          await open(page, photo);
          await page.getByRole('button', { name: 'Play Motion Photo' }).waitFor();
          const clipRequested = () => requests.slice(before).some(range =>
            range.name === photo.name && range.start === photo.offset && range.end === photo.offset + photo.length);
          assert.equal(clipRequested(), false);
          outcomes.push(await play(page, photo));
          if (photo.remote && !photo.noRanges) assert(clipRequested(), 'Clip must use its exact HTTP byte range');
        }
        assert.equal(assetRequests.length, count + 1);
        await open(page, sample);
        await page.evaluate(() => window.preview.update({ locale: 'fr_FR' }));
        const localizedPlay = page.getByRole('button', { name: 'Lire la photo animée' });
        await localizedPlay.click();
        await page.getByRole('link', { name: 'Télécharger la vidéo' }).waitFor();
        await page.getByLabel('Vidéo de la photo animée').waitFor({ state: 'attached' });
        await page.getByRole('button', { name: 'Revenir à la photo' }).click();
        await localizedPlay.waitFor();
        for (const name of [stillName, 'disabled.jpg', 'damaged.jpg']) {
          const before = requests.length;
          await open(page, { name, remote: true });
          await page.waitForFunction(async ({ url, after }) => {
            const count = await (await fetch(url)).json();
            return count >= after;
          }, { url: origin + '/observed', after: before + (name === 'damaged.jpg' ? 3 : 2) }, { timeout: 5000 });
          assert.equal(await page.getByRole('button', { name: 'Play Motion Photo' }).count(), 0);
        }
        await open(page, { ...sample, hold: true });
        let closed;
        const opened = new Promise(resolve => { held = { opened: resolve, closed: () => closed?.() }; });
        const canceled = new Promise(resolve => { closed = resolve; });
        await page.getByRole('button', { name: 'Play Motion Photo' }).click();
        let timeout;
        try {
          const failed = new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Held video range did not cancel')), 8000); });
          await Promise.race([opened, failed]);
          await open(page, { name: 'replacement.txt' });
          await Promise.race([canceled, failed]);
          assert.equal(await page.locator('video').count(), 0);
        } finally { clearTimeout(timeout); held = undefined; }
        console.log(`${browserName} ${mode}: original clip bytes, localized controls, still fallback and cancellation verified (${outcomes.join(', ')})`);
      }
      await page.context().setOffline(true);
      await page.goto(offline);
      await play(page, sample);
      await page.goto(archive);
      await page.locator('tr.archivev-row').filter({ hasText: sample.name }).click();
      await play(page, sample);
      console.log(`${browserName} CLI offline HTML: Motion Photo playback and clip export verified directly and inside ZIP`);
    } finally { await browser.close(); }
  }
} finally {
  server.closeAllConnections();
  await new Promise(done => server.close(done));
  await rm(directory, { recursive: true, force: true });
}
