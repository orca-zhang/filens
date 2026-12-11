import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, firefox, webkit } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const fixturePptx = await readFile(path.join(root, 'packages/pptx/test/fixtures/three-columns-calibri.pptx'));
const reference = JSON.parse(
  await readFile(path.join(root, 'packages/pptx/test/fixtures/three-columns-calibri-reference.json'), 'utf8')
);

const built = await build({
  entryPoints: [path.join(root, 'packages/pptx/dist/index.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  write: false
});
const pptxJs = built.outputFiles[0].contents;
const pptxCss = fs.readFileSync(path.join(root, 'packages/pptx/dist/style.css'), 'utf8');

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/pptx.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(pptxJs); return; }
  if (url.pathname === '/3col.pptx') { res.end(fixturePptx); return; }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><html><head><meta charset="utf-8"><style>${pptxCss}</style></head><body><div id="host"></div><script type="module">import * as m from '/pptx.js'; window.__mod = m;</script></body></html>`);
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
    await page.goto(origin);
    await page.waitForFunction(() => Boolean(window.__mod));

    const metrics = await page.evaluate(async () => {
      const { loadPptx, renderSlideToElement } = window.__mod;
      const bytes = new Uint8Array(await (await fetch('/3col.pptx')).arrayBuffer());
      const pres = await loadPptx(bytes);
      const slide = renderSlideToElement(pres.slides[0], pres);
      document.querySelector('#host').replaceChildren(slide);
      await document.fonts?.ready;

      const colBox = slide.querySelector('.pptxv-text-columns');
      const boxRect = colBox.getBoundingClientRect();
      const cols = [[], [], []];
      const walker = document.createTreeWalker(colBox, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.nodeValue.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          if (r.width > 0 && r.height > 0) {
            const c = Math.min(2, Math.max(0, Math.floor(((r.left - boxRect.left) / boxRect.width) * 3)));
            cols[c].push(+(r.top - boxRect.top).toFixed(2));
          }
        }
      }

      // Deduplicate rects on the same visual line (within 3px)
      const visualLinesPerCol = cols.map((tops) => {
        const sorted = [...tops].sort((a, b) => a - b);
        const lines = [];
        for (const t of sorted) {
          if (!lines.length || Math.abs(t - lines[lines.length - 1]) > 3) lines.push(t);
        }
        return lines;
      });
      const firstLineTopsPx = visualLinesPerCol.map((l) => l[0] ?? null);
      const validTops = firstLineTopsPx.filter((v) => v !== null);
      const maxTopDeltaPt = validTops.length >= 2
        ? +(((Math.max(...validTops) - Math.min(...validTops)) * 72) / 96).toFixed(3)
        : 0;

      return {
        columnLineCounts: visualLinesPerCol.map((l) => l.length),
        totalLines: visualLinesPerCol.reduce((s, l) => s + l.length, 0),
        firstLineTopsPx,
        maxTopDeltaPt
      };
    });

    // 1. All 3 columns populated and aligned within <= 0.5pt (WebKit formerly drifted ~3.75pt)
    assert.ok(metrics.columnLineCounts.every((c) => c > 0), `${name}: expected text in all 3 columns (${JSON.stringify(metrics.columnLineCounts)})`);
    assert.ok(metrics.maxTopDeltaPt <= 0.5, `${name}: column top delta ${metrics.maxTopDeltaPt}pt exceeds 0.5pt`);
    // 2. Line-break parity against exported PDF reference (38 lines total under host Calibri)
    assert.ok(
      Math.abs(metrics.totalLines - reference.totalLines) <= 2,
      `${name}: totalLines ${metrics.totalLines} drifted from exported PDF reference ${reference.totalLines}`
    );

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

const results = [];
try {
  for (const c of candidates) {
    const exe = c.options.executablePath ?? c.launcher.executablePath();
    if (!exe || !fs.existsSync(exe)) {
      results.push({ engine: c.name, status: 'skipped' });
      continue;
    }
    results.push(await runOnEngine(c.name, c.launcher, c.options));
  }
  console.log(JSON.stringify({ ok: true, referenceTotalLines: reference.totalLines, referenceColumnLineCounts: reference.columns.map((c) => c.lineCount), results }, null, 2));
} finally {
  server.close();
}
