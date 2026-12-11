import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function findAdb() {
  const candidates = [
    process.env.ADB_PATH,
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
    'adb'
  ].filter(Boolean);
  for (const c of candidates) {
    if (c === 'adb' || fs.existsSync(c)) return c;
  }
  throw new Error('adb not found');
}

const adb = findAdb();
const adbExec = (args) => execFileSync(adb, args, { encoding: 'utf8', timeout: 30000 }).trim();

// 1. Detect connected Android device (prefer physical device over emulator when both are attached)
const devicesOut = adbExec(['devices', '-l']);
const deviceLines = devicesOut.split(/\r?\n/).slice(1).filter((l) => /\sdevice\b/.test(l));
assert.ok(deviceLines.length > 0, `No connected Android device found:\n${devicesOut}`);
const physicalLine = deviceLines.find((l) => !l.startsWith('emulator-'));
const serial = (physicalLine ?? deviceLines[0]).split(/\s+/)[0];
const adbDev = (args) => adbExec(['-s', serial, ...args]);

const deviceInfo = {
  serial,
  model: adbDev(['shell', 'getprop', 'ro.product.model']),
  manufacturer: adbDev(['shell', 'getprop', 'ro.product.manufacturer']),
  androidRelease: adbDev(['shell', 'getprop', 'ro.build.version.release']),
  sdkInt: Number(adbDev(['shell', 'getprop', 'ro.build.version.sdk'])),
  abi: adbDev(['shell', 'getprop', 'ro.product.cpu.abi']),
  isEmulator: serial.startsWith('emulator-') || adbDev(['shell', 'getprop', 'ro.kernel.qemu']) === '1'
};

// 2. Bundle browser preview packages for live execution on Android Chrome/WebView
async function bundlePkg(relEntry) {
  const res = await build({
    entryPoints: [path.join(root, relEntry)],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false
  });
  return res.outputFiles[0].contents;
}

const [pptxJs, docxJs, xlsxJs, cadJs, iworkJs] = await Promise.all([
  bundlePkg('packages/pptx/dist/index.js'),
  bundlePkg('packages/docx/dist/index.js'),
  bundlePkg('packages/xlsx/dist/index.js'),
  bundlePkg('packages/cad/dist/index.js'),
  bundlePkg('packages/iwork/dist/index.js')
]);
const pptxCss = fs.readFileSync(path.join(root, 'packages/pptx/dist/style.css'), 'utf8');

// Real fixtures
const pptxFixture = await readFile(path.join(root, 'packages/pptx/test/fixtures/three-columns-calibri.pptx'));
const pagesFixture = await readFile(path.join(root, 'apps/demo/public/samples/a.pages'));
const keynoteFixture = await readFile(path.join(root, 'apps/demo/public/samples/filens-weekend.key'));
const dxfFixture = Buffer.from([
  '0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1015', '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES',
  '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '120', '21', '0',
  '0', 'CIRCLE', '8', '0', '10', '60', '20', '40', '40', '25',
  '0', 'TEXT', '8', '0', '10', '10', '20', '80', '40', '12', '1', 'Android CAD 建筑图',
  '0', 'ENDSEC', '0', 'EOF'
].join('\n'), 'utf8');

let resolveReport;
let rejectReport;
const reportPromise = new Promise((res, rej) => { resolveReport = res; rejectReport = rej; });

const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>${pptxCss}
  html,body{width:100%;max-width:100%;height:100dvh;margin:0;padding:0;overflow:hidden;overscroll-behavior:none;box-sizing:border-box}
  #host{width:100%;height:calc(100dvh - 48px);position:relative;overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-x pan-y}
</style>
</head><body>
<h3 id="status">Running FiLens Android SDK Smoke...</h3>
<div id="host"></div>
<script type="module">
  import * as pptx from '/pptx.js';
  import * as cad from '/cad.js';
  import * as iwork from '/iwork.js';

  const host = document.querySelector('#host');
  const statusEl = document.querySelector('#status');
  const payload = {
    userAgent: navigator.userAgent,
    dpr: window.devicePixelRatio,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    checks: {},
    errors: []
  };

  try {
    // 1. PPTX (3-column real fixture)
    const pptxBytes = new Uint8Array(await (await fetch('/fx/3col.pptx')).arrayBuffer());
    const pres = await pptx.loadPptx(pptxBytes);
    const slideEl = pptx.renderSlideToElement(pres.slides[0], pres);
    host.replaceChildren(slideEl);
    const slideRect = slideEl.getBoundingClientRect();
    payload.checks.pptx = {
      slides: pres.slides.length,
      widthPx: Math.round(slideRect.width),
      heightPx: Math.round(slideRect.height),
      textLen: (slideEl.textContent || '').trim().length,
      hasNaN: slideEl.outerHTML.includes('NaN')
    };

    // 2. CAD DXF (CJK + geometry)
    host.replaceChildren();
    const cadBytes = new Uint8Array(await (await fetch('/fx/sample.dxf')).arrayBuffer());
    const cadSession = cad.createCadPreviewDriver().createSession(host);
    try {
      await cadSession.load(cadBytes, { descriptor: { source: cadBytes, extension: 'dxf', name: 'sample.dxf' } });
      const svg = host.querySelector('svg');
      const r = svg ? svg.getBoundingClientRect() : { width: 0, height: 0 };
      payload.checks.cad = {
        widthPx: Math.round(r.width),
        heightPx: Math.round(r.height),
        lines: svg ? svg.querySelectorAll('line').length : 0,
        circles: svg ? svg.querySelectorAll('circle').length : 0,
        hasCjk: (svg?.outerHTML || '').includes('建筑图'),
        hasNaN: (svg?.outerHTML || '').includes('NaN')
      };
    } finally {
      cadSession.destroy();
    }

    // 3. Real macOS Keynote (.key)
    const keyBytes = new Uint8Array(await (await fetch('/fx/weekend.key')).arrayBuffer());
    const keyDoc = await iwork.loadIwork(keyBytes, { name: 'filens-weekend.key' });
    const keySlideEl = pptx.renderSlideToElement(keyDoc.presentation.slides[0], keyDoc.presentation);
    host.replaceChildren(keySlideEl);
    const keyRect = keySlideEl.getBoundingClientRect();
    payload.checks.keynote = {
      slides: keyDoc.presentation.slides.length,
      widthPx: Math.round(keyRect.width),
      heightPx: Math.round(keyRect.height),
      images: keySlideEl.querySelectorAll('img').length,
      textLen: (keySlideEl.textContent || '').trim().length,
      hasNaN: keySlideEl.outerHTML.includes('NaN')
    };

    // 4. Real macOS Pages (.pages)
    const pagesBytes = new Uint8Array(await (await fetch('/fx/a.pages')).arrayBuffer());
    const pagesDoc = await iwork.loadIwork(pagesBytes, { name: 'a.pages' });
    const pagesSlideEl = pptx.renderSlideToElement(pagesDoc.pages[0].canvas.slide, {
      size: { width: pagesDoc.pages[0].width, height: pagesDoc.pages[0].height },
      slides: [pagesDoc.pages[0].canvas.slide],
      media: pagesDoc.media,
      warnings: pagesDoc.warnings
    });
    host.replaceChildren(pagesSlideEl);
    payload.checks.pages = {
      pages: pagesDoc.pages.length,
      textLen: (pagesSlideEl.textContent || '').trim().length,
      hasNaN: pagesSlideEl.outerHTML.includes('NaN')
    };
    payload.checks.mobileViewport = {
      innerWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      noRootHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth
    };

    statusEl.textContent = 'PASS: All Android SDK smoke checks completed.';
  } catch (err) {
    payload.errors.push(String(err?.stack || err));
    statusEl.textContent = 'FAIL: ' + String(err?.message || err);
  }

  await fetch('/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
</script>
</body></html>`;

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/pptx.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(pptxJs); return; }
  if (url.pathname === '/docx.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(docxJs); return; }
  if (url.pathname === '/xlsx.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(xlsxJs); return; }
  if (url.pathname === '/cad.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(cadJs); return; }
  if (url.pathname === '/iwork.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(iworkJs); return; }
  if (url.pathname === '/fx/3col.pptx') { res.end(pptxFixture); return; }
  if (url.pathname === '/fx/sample.dxf') { res.end(dxfFixture); return; }
  if (url.pathname === '/fx/weekend.key') { res.end(keynoteFixture); return; }
  if (url.pathname === '/fx/a.pages') { res.end(pagesFixture); return; }
  if (url.pathname === '/report' && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      res.end('{"ok":true}');
      try { resolveReport(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (err) { rejectReport(err); }
    });
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

try {
  adbDev(['reverse', `tcp:${port}`, `tcp:${port}`]);
  adbDev([
    'shell', 'am', 'start',
    '-a', 'android.intent.action.VIEW',
    '-d', `http://127.0.0.1:${port}/android-smoke`,
    '-n', 'com.android.chrome/com.google.android.apps.chrome.Main'
  ]);

  const report = await Promise.race([
    reportPromise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('Timed out waiting 60s for Android Chrome smoke report')), 60000))
  ]);

  assert.deepEqual(report.errors, [], `Android smoke errors: ${report.errors.join('; ')}`);
  assert.ok(report.checks.pptx.widthPx > 200 && report.checks.pptx.textLen > 100 && !report.checks.pptx.hasNaN);
  assert.ok(report.checks.cad.widthPx > 100 && report.checks.cad.lines >= 1 && report.checks.cad.circles >= 1 && report.checks.cad.hasCjk && !report.checks.cad.hasNaN);
  assert.ok(report.checks.keynote.slides === 3 && report.checks.keynote.images >= 1 && !report.checks.keynote.hasNaN);
  assert.ok(report.checks.pages.pages === 3 && report.checks.pages.textLen > 20 && !report.checks.pages.hasNaN);
  assert.equal(report.checks.mobileViewport.noRootHorizontalOverflow, true,
    `Root horizontal overflow detected: scrollWidth=${report.checks.mobileViewport.docScrollWidth} > innerWidth=${report.checks.mobileViewport.innerWidth}`);

  console.log(JSON.stringify({ ok: true, deviceInfo, report }, null, 2));
} finally {
  try { adbDev(['reverse', '--remove', `tcp:${port}`]); } catch { /* ignore */ }
  server.close();
}
