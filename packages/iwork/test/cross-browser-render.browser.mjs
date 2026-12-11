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
    contents: `
      export { buildParsedDocument } from './packages/iwork/src/parser/semantic.ts';
      export { renderSlideToElement } from '@filens/pptx';
    `,
    resolveDir: root
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  write: false
});

const pptxCss = fs.readFileSync(path.join(root, 'packages/pptx/dist/style.css'), 'utf8');

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/iwork.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(bundle.contents);
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><html><head><meta charset="utf-8"><style>${pptxCss}</style></head><body><div id="host"></div><script type="module">import * as m from '/iwork.js'; window.__testMod = m;</script></body></html>`);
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
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.goto(origin);
    await page.waitForFunction(() => Boolean(window.__testMod));

    const metrics = await page.evaluate(async () => {
      const { buildParsedDocument, renderSlideToElement } = window.__testMod;
      const host = document.querySelector('#host');
      const ref = (identifier) => ({ identifier });
      const rec = (id, typeName, value, objectReferences = []) => ({
        id,
        archiveId: 1,
        messageIndex: id,
        typeId: id,
        typeName,
        value,
        objectReferences,
        dataReferences: []
      });

      const archive = {
        type: 'key',
        records: Object.fromEntries(
          [
            rec(1, 'KN.DocumentArchive', { show: ref(2) }),
            rec(2, 'KN.ShowArchive', { size: { width: 1024, height: 768 }, slideTree: { slides: [ref(4)] } }),
            rec(4, 'KN.SlideNodeArchive', { slide: ref(5) }),
            rec(5, 'KN.SlideArchive', {
              templateSlide: ref(6),
              titlePlaceholder: ref(10),
              drawablesZOrder: [ref(30), ref(40)]
            }),
            rec(6, 'KN.TemplateSlideArchive', { style: ref(7) }),
            rec(7, 'KN.SlideStyleArchive', { slideProperties: { fill: { color: { r: 0.97, g: 0.98, b: 1, a: 1 } } } }),
            rec(10, 'KN.PlaceholderArchive', {
              super: {
                super: { super: { geometry: { position: { x: 48, y: 24 }, size: { width: 928, height: 64 } } } },
                ownedStorage: ref(11)
              }
            }),
            rec(11, 'TSWP.StorageArchive', { text: ['Keynote Native TSCH Charts 中文标题'] }),
            rec(
              30,
              'TSCH.ChartDrawableArchive',
              { super: { geometry: { position: { x: 48, y: 120 }, size: { width: 440, height: 300 } } } },
              [31]
            ),
            rec(31, 'TSCH.ChartArchive', {
              chartType: 0,
              seriesDirection: 1,
              title: 'Quarterly Sales',
              legendFrame: { origin: { x: 0, y: 0 }, size: { width: 200, height: 24 } },
              grid: {
                rowName: ['Q1', 'Q2', 'Q3'],
                columnName: ['North', 'South'],
                gridRow: [
                  { value: [{ numericValue: 120 }, { numericValue: 95 }] },
                  { value: [{ numericValue: 150 }, { numericValue: 110 }] },
                  { value: [{ numericValue: 185 }, { numericValue: 140 }] }
                ]
              }
            }),
            rec(
              40,
              'TSCH.ChartDrawableArchive',
              { super: { geometry: { position: { x: 520, y: 120 }, size: { width: 440, height: 300 } } }, chart: ref(41) }
            ),
            rec(41, 'TSCH.ChartArchive', {
              chartType: 20,
              seriesDirection: 0,
              title: 'Channel Share',
              grid: {
                rowName: ['Share'],
                columnName: ['Direct', 'Partner', 'Online'],
                gridRow: [{ value: [{ numericValue: 45 }, { numericValue: 35 }, { numericValue: 20 }] }]
              }
            })
          ].map((r) => [String(r.id), r])
        ),
        references: { incoming: {}, outgoing: {} },
        dataEntries: {},
        warnings: []
      };

      const doc = buildParsedDocument({ archive, media: {} });
      const slide = doc.presentation.slides[0];
      const rendered = renderSlideToElement(slide, doc.presentation);
      host.replaceChildren(rendered);

      const svgs = [...rendered.querySelectorAll('svg')];
      const svgBoxes = svgs.map((svg) => {
        const r = svg.getBoundingClientRect();
        return {
          width: Math.round(r.width),
          height: Math.round(r.height),
          primitives: svg.querySelectorAll('rect, path, polygon, circle, line').length,
          hasNaN: svg.outerHTML.includes('NaN') || svg.outerHTML.includes('Infinity')
        };
      });

      return {
        slideWidth: Math.round(rendered.getBoundingClientRect().width),
        svgCount: svgs.length,
        svgBoxes,
        hasTitle: rendered.textContent.includes('Keynote Native TSCH Charts 中文标题'),
        hasChartTitles: rendered.textContent.includes('Quarterly Sales') && rendered.textContent.includes('Channel Share')
      };
    });

    assert.equal(pageErrors.length, 0, `${name}: unexpected page errors: ${pageErrors.join('; ')}`);
    assert.ok(metrics.svgCount >= 2, `${name}: expected at least 2 rendered chart SVGs`);
    assert.ok(metrics.hasTitle && metrics.hasChartTitles, `${name}: expected slide & chart titles`);
    for (const box of metrics.svgBoxes) {
      assert.ok(box.width > 200 && box.height > 120, `${name}: chart SVG collapsed (${box.width}x${box.height})`);
      assert.equal(box.hasNaN, false, `${name}: chart SVG contains NaN/Infinity`);
      assert.ok(box.primitives >= 3, `${name}: chart SVG has too few primitives (${box.primitives})`);
    }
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
