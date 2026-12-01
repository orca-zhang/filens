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
const fixtures = join(root, 'packages/model3d/test/fixtures/ifc');
const revitSource = join(root, 'examples/converter/fixtures/graphics/sample.rvt');
const cli = resolve(process.argv[2] ?? `dist/agent-lite/${process.platform === 'win32' ? 'filens.exe' : 'filens'}`);
const samples = [
  { name: 'Building-Hvac.ifc', triangles: 1064, bounds: [38.0425, 6.15, 23.2857], label: '00 groundfloor (IfcBuildingStorey)',
    ancestor: 'Single-family house (IfcBuilding)', remote: true },
  { name: 'wall-with-opening-and-window.ifc', triangles: 44, bounds: [3, 2, 0.3], label: 'Wall for Test Example (IfcWall)',
    ancestor: 'Default Building Storey (IfcBuildingStorey)' },
  { name: 'beam-extruded-solid.ifc', triangles: 300, bounds: [0.1, 0.2, 1], label: 'ExampleBeamName (IfcBeam)' }
];
const revitSamples = [
  { name: 'einhoven.rvt', source: revitSource, version: 2023, triangles: 2028,
    bounds: [17.89268, 8, 4.35], label: 'Basic Wall:Wall 1:2808',
    sha256: 'd3a0c6d37d3f47a1726bc5aa7fe3880ed3c13bbe819b5e64680f6710b15aa948' }
];
if (process.env.FILENS_REVIT_FIXTURES) {
  const folder = process.env.FILENS_REVIT_FIXTURES;
  revitSamples.push(
    { name: 're1.rvt', source: join(folder, 're1.rvt'), version: 2025, triangles: 47656,
      bounds: [4.69371, 3.55, 9.35898], label: 'Room-348738', remote: true,
      sha256: '4a78bdd68e7f4dd7806060db07c222da9a810e20b3f303c17a443294b91c8ce4' },
    { name: 'core-interior.rvt', source: join(folder, 'core-interior.rvt'), version: 2024, triangles: 38812,
      bounds: [55.57520, 69.64680, 37.06759], label: 'Room-20822', remote: true,
      sha256: 'c805df445d613b408e37337765572021265e3f5dfdc7d1fa53b22ba1600b8014' }
  );
}
for (const sample of revitSamples) {
  const bytes = await readFile(sample.source);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sample.sha256);
}
const directory = await mkdtemp(join(tmpdir(), 'filens-ifc-preview-'));
let held;
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
  const entry = /^\/(split|all-in-one)$/.exec(pathname);
  if (entry) {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html><div id="mount" style="width:900px;height:680px"></div>
<script type="module">import {createPreview} from '/${entry[1]}/filens.js'; window.createPreview = createPreview;</script>`);
    return;
  }
  if (pathname === '/held.ifc') {
    response.writeHead(200, { 'Content-Type': 'application/x-step-ifc' });
    response.write('ISO-10303-21;');
    response.on('close', () => held?.close());
    held?.open();
    return;
  }
  if (/^\/samples\/broken\.(ifc|rvt)$/.test(pathname)) return response.end('Unsupported input');
  const sample = [...samples, ...revitSamples].find(item => pathname === '/samples/' + item.name);
  try {
    if (sample) return response.end(await readFile(sample.source ?? join(fixtures, sample.name)));
    if (!/^\/(split|all-in-one)\/[\w./-]+$/.test(pathname) || pathname.includes('..')) {
      return response.writeHead(404).end();
    }
    const type = pathname.endsWith('.wasm') ? 'application/wasm' : 'text/javascript';
    return response.writeHead(200, { 'Content-Type': type }).end(await readFile(join(assets, pathname)));
  } catch {
    return response.writeHead(404).end();
  }
});

function exportPreview(source, name) {
  const output = join(directory, name);
  execFileSync(cli, ['preview', source, '--assets', join(root, 'dist/preview'), '--output', output, '--no-open'], { stdio: 'pipe' });
  return pathToFileURL(output).href;
}

async function open(page, { name, remote }) {
  return page.evaluate(async ({ name, remote }) => {
    let source = new TextEncoder().encode('Ordinary text');
    if (/\.(ifc|rvt)$/.test(name)) {
      const url = '/samples/' + name;
      source = remote ? url : new File([await (await fetch(url)).arrayBuffer()], name);
    }
    window.preview?.destroy();
    return new Promise((resolve, reject) => {
      window.preview = window.createPreview('#mount', { src: source, name, onRendered: resolve, onError: reject });
    });
  }, { name, remote });
}

function checkState(state, sample) {
  assert.equal(state.family, 'model3d');
  assert.equal(state.metadata.format, sample.version ? 'glb' : 'ifc');
  assert.equal(state.metadata.triangleCount, sample.triangles);
  state.metadata.bounds.size.forEach((value, axis) => assert(Math.abs(value - sample.bounds[axis]) < 0.002,
    `${sample.name} expected ${sample.bounds.join(' × ')} m, got ${state.metadata.bounds.size.join(' × ')} m`));
  const contains = (nodes, underAncestor = !sample.ancestor) => nodes.some(node =>
    (underAncestor && node.label === sample.label) || contains(node.children, underAncestor || node.label === sample.ancestor));
  assert(contains(state.modelTree), `Invalid model tree placement for ${sample.label}`);
  if (sample.version) assert(state.warnings.some(warning => warning.startsWith(`Revit ${sample.version} preview`)));
  if (sample === samples[0]) {
    assert(new Set(state.metadata.materialDetails.map(material => material.color)).size >= 4);
  }
}

async function checkPixels(page, sample) {
  const painted = await page.locator('canvas.model3dv-canvas').evaluate(async canvas => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const test = document.createElement('canvas');
    test.width = test.height = 180;
    const graphics = test.getContext('2d', { willReadFrequently: true });
    graphics.drawImage(canvas, 0, 0, 180, 180);
    const { data } = graphics.getImageData(0, 0, 180, 180);
    let changed = 0;
    for (let i = 4; i < data.length; i += 4) {
      if (Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]) > 24) changed++;
    }
    return changed;
  });
  const minimum = sample === samples[0] ? 20 : 150;
  assert(painted > minimum, `${sample.name} rendered only ${painted} model pixels`);
}

async function selectWall(page) {
  await page.getByRole('button', { name: 'Show model tools', exact: true }).click();
  await page.getByRole('tab', { name: 'Structure', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search nodes, kinds, materials' }).fill('Wall for Test Example');
  await page.locator('.pptxv-tree-button').filter({ hasText: 'Wall for Test Example (IfcWall)' }).click();
  assert.match(await page.locator('.pptxv-model-selection').innerText(), /Wall for Test Example/);
}

async function cancelRemote(page) {
  const opening = new Promise(resolve => { held = { open: resolve }; });
  const closing = new Promise(resolve => { held.close = resolve; });
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Held IFC request did not open or close')), 8000); });
  try {
    await page.evaluate(() => {
      window.preview?.destroy();
      window.cancelledResults = 0;
      window.preview = window.createPreview('#mount', { src: '/held.ifc', name: 'held.ifc',
        onRendered: () => window.cancelledResults++, onError: () => window.cancelledResults++ });
    });
    await Promise.race([opening, timeout]);
    await open(page, { name: 'replacement.txt' });
    await Promise.race([closing, timeout]);
    assert.equal(await page.evaluate(() => window.cancelledResults), 0);
    assert.equal(await page.locator('canvas.model3dv-canvas').count(), 0);
  } finally {
    clearTimeout(timer);
    held = undefined;
  }
}

async function cancelWorker(page, source = '/samples/beam-extruded-solid.ifc', prefix = 'ifc-worker-') {
  await page.evaluate(async ({ source, prefix }) => {
    window.preview?.destroy();
    const Worker = window.Worker;
    let started, stopped, timer;
    let rendered = false;
    const active = new Promise(resolve => { started = resolve; });
    const terminated = new Promise(resolve => { stopped = resolve; });
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('BIM worker cancellation timed out')), 8000); });
    window.Worker = class {
      constructor(url, options) {
        if (!String(url).includes(prefix)) return new Worker(url, options);
      }
      postMessage() { started(); }
      terminate() { stopped(); }
    };
    try {
      window.preview = window.createPreview('#mount', { src: source, name: source.split('/').pop(),
        onRendered: () => { rendered = true; } });
      await Promise.race([active, timeout]);
      window.preview.destroy();
      await Promise.race([terminated, timeout]);
      if (rendered || document.querySelector('canvas.model3dv-canvas')) throw new Error('Cancelled BIM worker rendered');
    } finally {
      clearTimeout(timer);
      window.Worker = Worker;
    }
  }, { source, prefix });
}

try {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const wall = samples[1];
  const offline = exportPreview(join(fixtures, wall.name), 'ifc.html');
  const revit = revitSamples[0];
  const offlineRevit = exportPreview(revit.source, 'revit.html');
  const archive = join(directory, 'building.zip');
  await writeFile(archive, await new JSZip().file(wall.name, await readFile(join(fixtures, wall.name)))
    .file(revit.name, await readFile(revit.source))
    .generateAsync({ type: 'nodebuffer' }));
  const offlineArchive = exportPreview(archive, 'archive.html');
  const html = await readFile(new URL(offline), 'utf8');
  assert(html.includes('id="filens-ifc-worker-gzip"') && html.includes('id="filens-ifc-wasm-gzip"'),
    'Rebuild the CLI and include the IFC runtime assets before testing offline HTML.');
  const revitHtml = await readFile(new URL(offlineRevit), 'utf8');
  assert(revitHtml.includes('id="filens-cad-worker"') && revitHtml.includes('id="filens-revit-wasm-gzip"'),
    'Rebuild the CLI and include the Revit runtime assets before testing offline HTML.');
  for (const [name, launcher] of Object.entries({ chromium, firefox, webkit })) {
    const browser = await launcher.launch();
    try {
      const page = await browser.newPage({ locale: 'en-US' });
      const requests = [];
      await page.route('**/*', route => {
        const url = route.request().url();
        return /^(?:file:|blob:|data:)/.test(url) || url.startsWith(origin) ? route.continue() : route.abort();
      });
      page.context().on('request', request => {
        const url = request.url();
        if (/\/(?:assets\/(?:ifc|cad)-worker-.*\.js|ifc\/web-ifc\.wasm|cad\/converter-revit\.wasm)$/.test(url)) requests.push(url);
      });
      for (const mode of ['split', 'all-in-one']) {
        const before = requests.length;
        await page.goto(origin + '/' + mode);
        await page.waitForFunction(() => window.createPreview);
        await open(page, { name: 'initial.txt' });
        assert.equal(requests.length, before);
        await assert.rejects(open(page, { name: 'broken.ifc' }), /Expected an IFC STEP physical file/);
        for (const sample of samples) {
          checkState(await open(page, sample), sample);
          await checkPixels(page, sample);
          if (sample === wall) await selectWall(page);
        }
        assert(requests.slice(before).some(url => /\/assets\/ifc-worker-/.test(url)));
        assert(requests.slice(before).some(url => url.endsWith('/ifc/web-ifc.wasm')));
        await cancelRemote(page);
        await cancelWorker(page);
        assert(!requests.slice(before).some(url => /revit\.wasm|cad-worker-/.test(url)));
        await assert.rejects(open(page, { name: 'broken.rvt' }), /Read Revit project/);
        for (const sample of revitSamples) {
          checkState(await open(page, sample), sample);
          await checkPixels(page, sample);
        }
        assert(requests.slice(before).some(url => url.includes('/assets/cad-worker-')));
        assert(requests.slice(before).some(url => url.endsWith('/cad/converter-revit.wasm')));
        await cancelWorker(page, '/samples/einhoven.rvt', 'cad-worker-');
        console.log(`${name} ${mode}: IFC and Revit ${revitSamples.map(sample => sample.version).join('/')} geometry, lazy loading and cancellation verified`);
      }
      await page.context().setOffline(true);
      await page.goto(offline);
      await page.waitForFunction(() => ['ready', 'error'].includes(document.body.dataset.state));
      assert.equal(await page.locator('body').getAttribute('data-error'), null);
      await checkPixels(page, wall);
      await selectWall(page);
      await page.goto(offlineRevit);
      await page.waitForFunction(() => ['ready', 'error'].includes(document.body.dataset.state));
      assert.equal(await page.locator('body').getAttribute('data-error'), null);
      await checkPixels(page, revit);
      await page.goto(offlineArchive);
      await page.locator('tr.archivev-row').filter({ hasText: wall.name }).click();
      await checkPixels(page, wall);
      await page.goto(offlineArchive);
      await page.locator('tr.archivev-row').filter({ hasText: revit.name }).click();
      await checkPixels(page, revit);
      console.log(`${name} CLI offline HTML: direct and archived IFC and Revit verified`);
    } finally {
      await browser.close();
    }
  }
} finally {
  server.closeAllConnections();
  await new Promise(done => server.close(done));
  await rm(directory, { recursive: true, force: true });
}
