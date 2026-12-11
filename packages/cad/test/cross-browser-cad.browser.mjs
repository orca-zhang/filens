import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from '@playwright/test';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const { outputFiles: [bundle] } = await build({
  stdin: {
    contents: "export { createCadPreviewDriver } from '@filens/cad';",
    resolveDir: root
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  write: false
});

const sampleDxf = [
  '0', 'SECTION', '2', 'HEADER',
  '9', '$DWGCODEPAGE', '3', 'ANSI_936',
  '0', 'ENDSEC',
  '0', 'SECTION', '2', 'TABLES',
  '0', 'TABLE', '2', 'STYLE', '70', '2',
  '0', 'STYLE', '2', 'CN_LABEL', '3', 'simsun.ttf', '1001', 'ACAD', '1000', 'SimSun',
  '0', 'STYLE', '2', 'JP_NOTE', '3', 'yugothic.ttf', '1001', 'ACAD', '1000', 'Yu Gothic',
  '0', 'ENDTAB',
  '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES',
  '0', 'LINE', '8', 'WALLS', '10', '0', '20', '0', '11', '200', '21', '0',
  '0', 'LINE', '8', 'WALLS', '10', '200', '20', '0', '11', '200', '21', '120',
  '0', 'CIRCLE', '8', 'COLUMNS', '10', '100', '20', '60', '40', '25',
  '0', 'TEXT', '8', 'LABELS', '7', 'CN_LABEL', '10', '20', '20', '90', '40', '12', '1', '建筑平面图',
  '0', 'TEXT', '8', 'LABELS', '7', 'JP_NOTE', '10', '20', '20', '30', '40', '12', '1', '図面のメモ',
  '0', 'ENDSEC',
  '0', 'EOF', ''
].join('\n');

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/cad.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(bundle.contents);
    return;
  }
  if (url.pathname === '/sample.dxf') {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(sampleDxf);
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<!doctype html><html><head><meta charset="utf-8"><style>#host{width:800px;height:600px;position:relative}</style></head><body><div id="host"></div><script type="module">import * as m from "/cad.js"; window.__testMod = m;</script></body></html>');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const loopbackEnv = {
  ...process.env,
  HTTP_PROXY: '',
  HTTPS_PROXY: '',
  http_proxy: '',
  https_proxy: '',
  ALL_PROXY: '',
  all_proxy: '',
  NO_PROXY: '127.0.0.1,localhost',
  no_proxy: '127.0.0.1,localhost'
};

async function runOnEngine(name, launcher, launchOptions = {}) {
  const browser = await launcher.launch({ headless: true, env: loopbackEnv, ...launchOptions });
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.goto(origin);
    await page.waitForFunction(() => Boolean(window.__testMod));

    const metrics = await page.evaluate(async () => {
      const { createCadPreviewDriver } = window.__testMod;
      const host = document.querySelector('#host');
      const session = createCadPreviewDriver().createSession(host);
      try {
        const bytes = new Uint8Array(await (await fetch('/sample.dxf')).arrayBuffer());
        await session.load(bytes, { descriptor: { source: bytes, extension: 'dxf', name: 'sample.dxf' } });
        const svg = host.querySelector('svg');
        const rect = svg ? svg.getBoundingClientRect() : { width: 0, height: 0 };
        const html = svg ? svg.outerHTML : '';
        session.setScale?.(1.5);
        return {
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          lines: svg ? svg.querySelectorAll('line').length : 0,
          circles: svg ? svg.querySelectorAll('circle').length : 0,
          texts: svg ? svg.querySelectorAll('text').length : 0,
          hasChinese: html.includes('建筑平面图'),
          hasJapanese: html.includes('図面のメモ'),
          hasNaN: html.includes('NaN') || html.includes('Infinity'),
          scaleAfterZoom: session.getState().scale
        };
      } finally {
        session.destroy();
      }
    });

    assert.equal(pageErrors.length, 0, `${name}: unexpected page errors: ${pageErrors.join('; ')}`);
    assert.ok(metrics.width > 100 && metrics.height > 100, `${name}: CAD SVG collapsed (${metrics.width}x${metrics.height})`);
    assert.ok(metrics.lines >= 2 && metrics.circles >= 1 && metrics.texts >= 2, `${name}: missing CAD primitives`);
    assert.ok(metrics.hasChinese && metrics.hasJapanese, `${name}: missing CJK/Japanese CAD labels`);
    assert.equal(metrics.hasNaN, false, `${name}: CAD SVG contains NaN/Infinity`);
    assert.equal(metrics.scaleAfterZoom, 1.5, `${name}: expected scale 1.5 after zoom`);
    return { engine: name, status: 'passed', metrics };
  } finally {
    await browser.close();
  }
}

const candidates = [
  { name: 'chromium', launcher: chromium, options: {} },
  ...(fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
    ? [{ name: 'msedge', launcher: chromium, options: { executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' } }]
    : []),
  { name: 'firefox', launcher: firefox, options: {} },
  { name: 'webkit', launcher: webkit, options: {} }
];

const report = [];
try {
  for (const candidate of candidates) {
    const exe = candidate.options.executablePath ?? candidate.launcher.executablePath();
    if (!fs.existsSync(exe)) {
      report.push({ engine: candidate.name, status: 'skipped', reason: `binary not installed (${exe})` });
      continue;
    }
    report.push(await runOnEngine(candidate.name, candidate.launcher, candidate.options));
  }
} finally {
  server.close();
}

console.log(JSON.stringify({ ok: true, results: report }, null, 2));
