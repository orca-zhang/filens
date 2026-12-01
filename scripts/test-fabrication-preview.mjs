import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, firefox, webkit } from '@playwright/test';
import JSZip from 'jszip';

const root = fileURLToPath(new URL('..', import.meta.url));
const fixtures = join(root, 'packages/cad/test/fixtures/fabrication');
const dgnFixtures = join(root, 'packages/cad/test/fixtures/dgn');
const assets = join(root, 'packages/preview/dist');
const cli = resolve(process.argv[2] ?? `dist/agent-lite/${process.platform === 'win32' ? 'filens.exe' : 'filens'}`);
const directory = await mkdtemp(join(tmpdir(), 'filens-fabrication-preview-'));
const clearance = '%FSLAX24Y24*%\n%MOMM*%\n%ADD10C,10*%\n%ADD11C,4*%\nG01*\nD10*\nX0Y0D03*\n%LPC*%\nD11*\nX0Y0D03*\nM02*\n';
const drill = 'M48\nMETRIC\nT01C0.800\n%\nG90\nT01\nX1.0Y2.0\nX3.0Y4.0\nM30\n';
const board = await readFile(join(fixtures, 'layered.kicad_pcb'), 'utf8');
const samples = { 'clearance.gbr': clearance, 'two.xln': drill, 'broken.gbr': '%MOMM*%',
  'broken.kicad_pcb': board.trimEnd().slice(0, -1), 'broken.dgn': 'not a DGN drawing' };
const fixtureNames = ['clockblock-F_Cu.gbr', 'clockblock.drl', 'layered.kicad_pcb', 'fomu-pvt.kicad_pcb', 'fomu-pvt-Edge_Cuts.gm1'];
const server = createServer(async (request, response) => {
  const pathname = request.url ?? '';
  const entry = /^\/(split|all-in-one)$/.exec(pathname);
  if (entry) {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html><div id="mount" style="width:800px;height:600px"></div>
<script type="module">import {createPreview} from '/${entry[1]}/filens.js'; window.createPreview = createPreview;</script>`);
    return;
  }
  if (pathname.startsWith('/sample/')) {
    const name = pathname.slice('/sample/'.length);
    const data = samples[name] ?? (fixtureNames.includes(name) ? await readFile(join(fixtures, name))
      : ['smalltest.dgn', 'test_dgnv8.dgn'].includes(name) ? await readFile(join(dgnFixtures, name)) : null);
    response.writeHead(data ? 200 : 404).end(data);
    return;
  }
  if (!/^\/(split|all-in-one)\/[\w./-]+$/.test(pathname) || pathname.includes('..')) {
    response.writeHead(404).end();
    return;
  }
  try {
    const data = await readFile(join(assets, pathname));
    const type = pathname.endsWith('.wasm') ? 'application/wasm' : 'text/javascript';
    response.writeHead(200, { 'Content-Type': type }).end(data);
  } catch {
    response.writeHead(404).end();
  }
});

function exportPreview(source, name) {
  const output = join(directory, name);
  execFileSync(cli, ['preview', source, '--assets', join(root, 'dist/preview'),
    '--output', output, '--no-open'], { stdio: 'pipe' });
  return pathToFileURL(output).href;
}

async function inspect(page, kind) {
  return page.evaluate(async kind => {
    const svg = document.querySelector('.cadv-fabrication');
    const image = new Image();
    image.src = svg.querySelector('image').getAttribute('href');
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 240;
    const graphics = canvas.getContext('2d', { willReadFrequently: true });
    graphics.drawImage(image, 0, 0, 240, 240);
    const alpha = (x, y) => graphics.getImageData(x, y, 1, 1).data[3];
    const dimensions = svg.getAttribute('viewBox').split(' ').slice(2).map(Number);
    const paint = graphics.getImageData(0, 0, 240, 240).data.some((value, i) => i % 4 === 3 && value > 128);
    const samples = kind === 'clearance' ? [alpha(120, 120), alpha(120, 40)]
      : kind === 'drill' ? [alpha(34, 206), alpha(206, 34), alpha(120, 120)] : [];
    return { dimensions, units: svg.dataset.units, paint, samples };
  }, kind);
}

async function open(page, name, remote = false) {
  await page.evaluate(async ({ name, remote }) => {
    const url = '/sample/' + name;
    const source = remote ? url : new File([await (await fetch(url)).arrayBuffer()], name);
    window.preview?.destroy();
    await new Promise((resolve, reject) => {
      window.preview = window.createPreview('#mount', { src: source, name, onRendered: resolve, onError: reject });
    });
  }, { name, remote });
}

async function rasterLayer(page, layer, points = []) {
  return page.evaluate(async ({ layer, points }) => {
    const svg = document.querySelector('.cadv-fabrication');
    const [left, top, width, height] = svg.getAttribute('viewBox').split(' ').map(Number);
    const image = new Image();
    image.src = svg.querySelector(`image[data-layer="${layer}"]`).getAttribute('href');
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = Math.ceil(canvas.width * height / width);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const scaleX = canvas.width / width, scaleY = canvas.height / height;
    const samples = points.map(([x, y]) => pixels[(Math.round((y - top) * scaleY) * canvas.width
      + Math.round((x - left) * scaleX)) * 4 + 3] > 128);
    let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        if (pixels[(y * canvas.width + x) * 4 + 3] < 32) continue;
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      }
    }
    return { samples, dimensions: [(maxX - minX + 1) / scaleX, (maxY - minY + 1) / scaleY] };
  }, { layer, points });
}

async function checkLayeredBoard(page) {
  const canvas = page.locator('.cadv-fabrication');
  assert.equal(await canvas.getAttribute('data-units'), 'mm');
  const front = canvas.locator('image[data-layer="F.Cu"]');
  const inner = canvas.locator('image[data-layer="In1.Cu"]');
  assert.equal(await front.getAttribute('data-layer-visible'), 'true');
  assert.equal(await inner.getAttribute('data-layer-visible'), 'false');
  const menu = page.locator('details.pptxv-layer-menu:visible');
  await menu.locator('summary').click();
  await menu.getByLabel('Ground (In1.Cu)', { exact: true }).check();
  assert.equal(await inner.getAttribute('data-layer-visible'), 'true');
  const copper = await rasterLayer(page, 'F.Cu', [[17, 4], [17, 8], [24.4, 17], [23, 18]]);
  assert.deepEqual(copper.samples, [true, false, true, false]);
  const fill = await rasterLayer(page, 'In1.Cu', [[6, 6], [8, 8], [26.6, 8]]);
  assert.deepEqual(fill.samples, [true, false, true]);
  const back = await rasterLayer(page, 'B.Cu', [[5, 16], [26.6, 8]]);
  assert.deepEqual(back.samples, [true, false]);
  const holes = await rasterLayer(page, 'Drill holes', [[26, 8], [26.6, 8], [26.75, 19], [26, 19.6]]);
  assert.deepEqual(holes.samples, [true, false, true, false]);
  await menu.getByRole('button', { name: 'None', exact: true }).click();
  assert.equal(await canvas.locator('image[data-layer-visible="true"]').count(), 0);
  await menu.getByRole('button', { name: 'All', exact: true }).click();
  assert.equal(await canvas.locator('image[data-layer-visible="false"]').count(), 0);
}

async function checkDgn(page, v8 = false) {
  const canvas = page.locator('svg.cadv-canvas:not(.cadv-fabrication)');
  if (v8) {
    assert.match(await canvas.textContent(), /myTéxt/);
    const lines = await canvas.locator('line[data-layer="Default"]').evaluateAll(nodes => nodes.map(node => [
      Number(node.getAttribute('x2')) - Number(node.getAttribute('x1')),
      Number(node.getAttribute('y1')) - Number(node.getAttribute('y2'))
    ]));
    assert(lines.some(([dx, dy]) => Math.abs(dx - 2) < 1e-5 && Math.abs(dy - 2) < 1e-5));
    assert(lines.some(([dx, dy]) => Math.abs(dx - 3) < 1e-5 && Math.abs(dy - 3) < 1e-5));
    return;
  }
  assert.match(await canvas.textContent(), /Demo Text/);
  const circle = canvas.locator('circle[data-layer="Level 2"]');
  const radius = Number(await circle.getAttribute('r'));
  // GDAL's V7 circle envelope is 0.328593..9.687807 on X.
  assert(Math.abs(radius - 4.679606584) < 1e-6, `DGN circle radius ${radius}`);
  const fill = canvas.locator('path[data-layer="Level 2"][fill="#b40000"]');
  assert.equal(await fill.count(), 1);
  const menu = page.locator('details.pptxv-layer-menu:visible');
  await menu.locator('summary').click();
  await menu.getByLabel('Level 2', { exact: true }).uncheck();
  assert.equal(await circle.getAttribute('display'), 'none');
  assert.equal(await fill.getAttribute('display'), 'none');
  assert.equal(await canvas.locator('text[data-layer="Level 1"]').getAttribute('display'), null);
}

async function cancelWorker(page, name, prefix) {
  await page.evaluate(async ({ name, prefix }) => {
    window.preview?.destroy();
    const file = new File([await (await fetch('/sample/' + name)).arrayBuffer()], name);
    const RealWorker = window.Worker;
    let started, terminated, timer;
    let painted = false;
    const posted = new Promise(resolve => { started = resolve; });
    const stopped = new Promise(resolve => { terminated = resolve; });
    window.Worker = class {
      constructor(url, options) {
        if (!String(url).includes(prefix)) return new RealWorker(url, options);
      }
      postMessage() { started(); }
      terminate() { terminated(); }
    };
    try {
      const preview = window.createPreview('#mount', { src: file, name: file.name, onRendered: () => { painted = true; } });
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Worker cancellation timed out.')), 5000); });
      await Promise.race([posted, timeout]);
      preview.destroy();
      await Promise.race([stopped, timeout]);
      if (painted || document.querySelector('.cadv-canvas')) throw new Error(`Cancelled ${name} rendered.`);
    } finally {
      clearTimeout(timer);
      window.Worker = RealWorker;
    }
  }, { name, prefix });
}

try {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const source = join(directory, 'clearance.gbr');
  await writeFile(source, clearance);
  const offline = exportPreview(source, 'clearance.html');
  const drillSource = join(directory, 'two.xln');
  await writeFile(drillSource, drill);
  const offlineDrill = exportPreview(drillSource, 'drill.html');
  const offlineBoard = exportPreview(join(fixtures, 'layered.kicad_pcb'), 'board.html');
  const offlineDgn = exportPreview(join(dgnFixtures, 'smalltest.dgn'), 'dgn.html');
  const archive = join(directory, 'fabrication.zip');
  await writeFile(archive, await new JSZip().file('clearance.gbr', clearance)
    .file('layered.kicad_pcb', board).file('test_dgnv8.dgn', await readFile(join(dgnFixtures, 'test_dgnv8.dgn')))
    .generateAsync({ type: 'nodebuffer' }));
  const offlineArchive = exportPreview(archive, 'archive.html');
  assert((await readFile(new URL(offline), 'utf8')).includes('id="filens-fabrication-worker"'),
    'The CLI did not embed the fabrication worker. Rebuild the CLI before running this test.');
  const dgnHtml = await readFile(new URL(offlineDgn), 'utf8');
  assert(dgnHtml.includes('id="filens-cad-worker"') && dgnHtml.includes('id="filens-dgn-wasm-gzip"'));
  for (const [name, launcher] of Object.entries({ chromium, firefox, webkit })) {
    const browser = await launcher.launch();
    try {
      const page = await browser.newPage({ locale: 'en-US' });
      let workerRequests = 0;
      const dgnRequests = [];
      await page.route('**/*', route => {
        const url = route.request().url();
        if (url.includes('/fabrication-worker-')) workerRequests++;
        if (/\/(?:assets\/cad-worker-[^/]+\.js|cad\/converter-dgn\.wasm)$/.test(url)) dgnRequests.push(url);
        return /^(?:file:|blob:|data:)/.test(url) || url.startsWith(origin) ? route.continue() : route.abort();
      });
      for (const mode of ['split', 'all-in-one']) {
        const before = workerRequests;
        const beforeDgn = dgnRequests.length;
        await page.goto(origin + '/' + mode);
        await page.waitForFunction(() => window.createPreview);
        assert.equal(workerRequests, before);
        await assert.rejects(open(page, 'broken.gbr'), /missing its M02/);
        assert.equal(await page.locator('.cadv-fabrication').count(), 0);
        await open(page, 'clearance.gbr');
        assert.deepEqual(await inspect(page, 'clearance'),
          { dimensions: [10000, 10000], units: 'mm', paint: true, samples: [0, 255] });
        await open(page, 'two.xln');
        assert.deepEqual(await inspect(page, 'drill'),
          { dimensions: [2800, 2800], units: 'mm', paint: true, samples: [255, 255, 0] });
        for (const fixture of ['clockblock-F_Cu.gbr', 'clockblock.drl']) {
          await open(page, fixture, fixture.endsWith('.gbr'));
          const preview = await inspect(page);
          assert(preview.paint && preview.dimensions.every(value => value > 100), JSON.stringify(preview));
        }
        await assert.rejects(open(page, 'broken.kicad_pcb'), /Unterminated expression/);
        await open(page, 'layered.kicad_pcb');
        await checkLayeredBoard(page);
        await open(page, 'fomu-pvt.kicad_pcb', true);
        const outline = await rasterLayer(page, 'Edge.Cuts');
        assert.equal(await page.locator('.cadv-fabrication image[data-layer$=".Cu"]').count(), 4);
        await open(page, 'fomu-pvt-Edge_Cuts.gm1');
        const gerber = await inspect(page);
        assert.equal(gerber.units, 'mm');
        assert(gerber.paint);
        for (const [index, dimension] of outline.dimensions.entries()) {
          const reference = gerber.dimensions[index] / 1000;
          assert(Math.abs(dimension - reference) < 0.2, `Fomu board bounds ${outline.dimensions} vs ${gerber.dimensions}`);
        }
        assert(workerRequests > before);
        await cancelWorker(page, 'layered.kicad_pcb', 'fabrication-worker-');
        assert.equal(dgnRequests.length, beforeDgn);
        await assert.rejects(open(page, 'broken.dgn'), /Read DGN/);
        await open(page, 'smalltest.dgn');
        await checkDgn(page);
        await open(page, 'test_dgnv8.dgn', true);
        await checkDgn(page, true);
        const requested = dgnRequests.slice(beforeDgn);
        assert(requested.some(url => url.endsWith('/cad/converter-dgn.wasm')));
        assert(requested.some(url => url.includes('/assets/cad-worker-')));
        await cancelWorker(page, 'test_dgnv8.dgn', 'cad-worker-');
        console.log(`${name} ${mode}: Gerber, drill, KiCad, DGN V7/V8 and worker cancellation verified`);
      }
      await page.context().setOffline(true);
      await page.goto(offline);
      await page.locator('.cadv-fabrication image').waitFor();
      assert.deepEqual((await inspect(page, 'clearance')).samples, [0, 255]);
      await page.goto(offlineDrill);
      await page.locator('.cadv-fabrication image').waitFor();
      assert.deepEqual((await inspect(page, 'drill')).samples, [255, 255, 0]);
      await page.goto(offlineBoard);
      await page.locator('.cadv-fabrication image[data-layer="F.Cu"]').waitFor();
      await checkLayeredBoard(page);
      await page.goto(offlineDgn);
      await page.waitForFunction(() => ['ready', 'error'].includes(document.body.dataset.state));
      assert.equal(await page.locator('body').getAttribute('data-error'), null);
      await checkDgn(page);
      await page.goto(offlineArchive);
      await page.locator('tr.archivev-row').filter({ hasText: 'clearance.gbr' }).click();
      await page.locator('.cadv-fabrication image').waitFor();
      assert.deepEqual((await inspect(page, 'clearance')).samples, [0, 255]);
      await page.goto(offlineArchive);
      await page.locator('tr.archivev-row').filter({ hasText: 'layered.kicad_pcb' }).click();
      await page.locator('.cadv-fabrication image[data-layer="F.Cu"]').waitFor();
      assert.deepEqual((await rasterLayer(page, 'F.Cu', [[17, 4], [17, 8]])).samples, [true, false]);
      await page.goto(offlineArchive);
      await page.locator('tr.archivev-row').filter({ hasText: 'test_dgnv8.dgn' }).click();
      await checkDgn(page, true);
      console.log(`${name} CLI offline HTML: Gerber, drill, KiCad, DGN and nested previews verified`);
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise(done => server.close(done));
  await rm(directory, { recursive: true, force: true });
}
