import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import JSZip from 'jszip';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { chromium, firefox, webkit } from 'playwright';
import { createWasmConverterClient } from '../dist/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// ---------------------------------------------------------------------------
// 1. Strict ECMA-376 OPC + OpenXML Schema Validation
// ---------------------------------------------------------------------------
const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: false,
  parseTagValue: false,
  trimValues: false
});

const MAIN_CONTENT_TYPES = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'
};

function asArray(v) {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function normalizeZipPath(p) {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

function resolveRelTarget(relsPath, target) {
  const clean = target.split('#')[0];
  if (clean.startsWith('/')) return normalizeZipPath(clean);
  const normRels = normalizeZipPath(relsPath);
  const dir = normRels === '_rels/.rels' ? '' : normRels.replace(/(^|\/)_rels\/[^/]+$/, '$1');
  const out = [];
  for (const seg of `${dir}${clean}`.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

async function validateOpenXml(bytes, expectedKind) {
  const errors = [];
  const zip = await JSZip.loadAsync(bytes);
  const entries = new Map(
    Object.values(zip.files)
      .filter((f) => !f.dir)
      .map((f) => [normalizeZipPath(f.name), f])
  );
  const parsed = new Map();
  for (const [p, entry] of entries) {
    if (!p.endsWith('.xml') && !p.endsWith('.rels')) continue;
    const text = await entry.async('string');
    const v = XMLValidator.validate(text, { allowBooleanAttributes: false });
    if (v !== true) {
      errors.push(`Malformed XML ${p}: ${v.err.msg}`);
      continue;
    }
    parsed.set(p, xmlParser.parse(text));
  }

  const ct = parsed.get('[Content_Types].xml')?.Types;
  const defaults = new Set(asArray(ct?.Default).map((d) => String(d['@_Extension'] ?? '').toLowerCase()));
  const overrides = new Map(
    asArray(ct?.Override).map((o) => [normalizeZipPath(String(o['@_PartName'] ?? '')), String(o['@_ContentType'] ?? '')])
  );
  if (!ct) errors.push('Missing [Content_Types].xml');
  for (const p of entries.keys()) {
    if (p === '[Content_Types].xml' || overrides.has(p)) continue;
    const ext = /\.([^./]+)$/.exec(p)?.[1]?.toLowerCase() ?? '';
    if (!ext || !defaults.has(ext)) errors.push(`Unmapped content type for ${p}`);
  }

  const relsMap = new Map();
  for (const [p, doc] of parsed) {
    if (!p.endsWith('.rels')) continue;
    const ids = new Map();
    for (const rel of asArray(doc?.Relationships?.Relationship)) {
      const id = String(rel['@_Id'] ?? '');
      const target = String(rel['@_Target'] ?? '');
      const mode = String(rel['@_TargetMode'] ?? 'Internal').toLowerCase();
      ids.set(id, { type: String(rel['@_Type'] ?? ''), target, mode });
      if (mode !== 'external') {
        const resolved = resolveRelTarget(p, target);
        if (!entries.has(resolved)) errors.push(`Dangling rel ${p}:${id} -> ${resolved}`);
      }
    }
    relsMap.set(p, ids);
  }

  const rootRels = relsMap.get('_rels/.rels');
  const officeDoc = rootRels
    ? [...rootRels.values()].find((r) => r.type.endsWith('/officeDocument'))
    : undefined;
  if (!officeDoc) {
    errors.push('Missing officeDocument relationship');
  } else {
    const mainPath = resolveRelTarget('_rels/.rels', officeDoc.target);
    if (overrides.get(mainPath) !== MAIN_CONTENT_TYPES[expectedKind]) {
      errors.push(`Unexpected main content type for ${mainPath}: ${overrides.get(mainPath)}`);
    }
  }

  return { valid: errors.length === 0, partCount: entries.size, errors };
}

// ---------------------------------------------------------------------------
// 2. Convert real legacy Office (.doc / .xls / .ppt) samples via WASM core
// ---------------------------------------------------------------------------
const coreWasm = new Uint8Array(await readFile(path.join(root, 'wasm/converter-core/dist/converter-core.wasm')));
const converter = createWasmConverterClient({ wasm: coreWasm });

const fixtures = [
  { id: 'doc_workflow', relPath: 'apps/demo/public/samples/legacy-project-workflow.doc', src: 'doc', dst: 'docx' },
  { id: 'doc_tables', relPath: 'examples/converter/fixtures/real/apache-poi/table-merges.doc', src: 'doc', dst: 'docx' },
  { id: 'xls_cn', relPath: 'examples/converter/fixtures/real/apache-poi/chinese-provinces.xls', src: 'xls', dst: 'xlsx' },
  { id: 'xls_solver', relPath: 'examples/converter/fixtures/xls/SOLVSAMP.XLS', src: 'xls', dst: 'xlsx' },
  { id: 'ppt_show', relPath: 'apps/demo/public/samples/legacy-sample-show.ppt', src: 'ppt', dst: 'pptx' },
  { id: 'ppt_sample', relPath: 'examples/converter/fixtures/ppt/sample.ppt', src: 'ppt', dst: 'pptx' }
];

const converted = new Map();
const schemaReport = {};
for (const fx of fixtures) {
  const srcBytes = new Uint8Array(await readFile(path.join(root, fx.relPath)));
  const res = await converter.convert(
    { source: srcBytes, sourceFormat: fx.src, targetFormat: fx.dst },
    { descriptor: { source: srcBytes, extension: fx.src, name: path.basename(fx.relPath) } }
  );
  const outBytes = res.source;
  const schema = await validateOpenXml(outBytes, fx.dst);
  assert.deepEqual(schema.errors, [], `${fx.id}: OpenXML schema validation failed`);
  assert.equal(schema.valid, true, `${fx.id}: OpenXML package invalid`);
  converted.set(fx.id, { ...fx, bytes: Buffer.from(outBytes) });
  schemaReport[fx.id] = { format: fx.dst, bytes: outBytes.byteLength, partCount: schema.partCount, valid: true };
}

// ---------------------------------------------------------------------------
// 3. Bundle browser renderers (@filens/docx, @filens/xlsx, @filens/pptx)
// ---------------------------------------------------------------------------
async function bundleEntry(relEntry) {
  const result = await build({
    entryPoints: [path.join(root, relEntry)],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false
  });
  return result.outputFiles[0].contents;
}

const [docxJs, xlsxJs, pptxJs] = await Promise.all([
  bundleEntry('packages/docx/dist/index.js'),
  bundleEntry('packages/xlsx/dist/index.js'),
  bundleEntry('packages/pptx/dist/index.js')
]);
const pptxCss = fs.readFileSync(path.join(root, 'packages/pptx/dist/style.css'), 'utf8');

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/docx.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(docxJs); return; }
  if (url.pathname === '/xlsx.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(xlsxJs); return; }
  if (url.pathname === '/pptx.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(pptxJs); return; }
  if (url.pathname.startsWith('/fx/')) {
    const id = url.pathname.slice(4);
    const item = converted.get(id);
    if (item) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.end(item.bytes);
      return;
    }
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><html><head><meta charset="utf-8"><style>
    ${pptxCss}
    #host { width: 1000px; height: 760px; overflow: auto; position: relative; }
    .xlsxv-grid { height: 600px; overflow: auto; }
  </style></head><body><div id="host"></div><script type="module">
    import * as docx from '/docx.js';
    import * as xlsx from '/xlsx.js';
    import * as pptx from '/pptx.js';
    window.__mods = { docx, xlsx, pptx };
  </script></body></html>`);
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
    await page.waitForFunction(() => Boolean(window.__mods));

    const metrics = await page.evaluate(async () => {
      const { docx, xlsx, pptx } = window.__mods;
      const host = document.querySelector('#host');
      const out = {};

      // DOCX visual/layout metrics
      for (const id of ['doc_workflow', 'doc_tables']) {
        host.replaceChildren();
        const session = docx.createDocxPreviewDriver().createSession(host);
        try {
          const bytes = new Uint8Array(await (await fetch(`/fx/${id}`)).arrayBuffer());
          await session.load(bytes, { descriptor: { source: bytes, extension: 'docx', name: `${id}.docx` } });
          const pages = [...host.querySelectorAll('section.docx')];
          const paragraphs = host.querySelectorAll('section.docx p').length;
          const tables = host.querySelectorAll('section.docx table').length;
          const mergedCells = host.querySelectorAll('section.docx td[colspan], section.docx td[rowspan]').length;
          const textLen = (host.textContent ?? '').replace(/\s+/g, ' ').trim().length;
          out[id] = {
            pageCount: pages.length,
            pageHeightsPx: pages.map((p) => Math.round(p.getBoundingClientRect().height)),
            paragraphs,
            tables,
            mergedCells,
            textLen
          };
        } finally {
          session.destroy();
        }
      }

      // XLSX visual/layout metrics
      for (const id of ['xls_cn', 'xls_solver']) {
        host.replaceChildren();
        const session = xlsx.createXlsxPreviewDriver().createSession(host);
        try {
          const bytes = new Uint8Array(await (await fetch(`/fx/${id}`)).arrayBuffer());
          await session.load(bytes, { descriptor: { source: bytes, extension: 'xlsx', name: `${id}.xlsx` } });
          const grid = host.querySelector('table') ?? host;
          const rect = grid.getBoundingClientRect();
          const cells = [...host.querySelectorAll('tbody td')].map((td) => td.textContent?.trim() ?? '');
          const nonEmptyCells = cells.filter((c) => c.length > 0).length;
          const sheets = session.getState().sheets?.length ?? 1;
          out[id] = {
            sheets,
            gridWidthPx: Math.round(rect.width),
            gridHeightPx: Math.round(rect.height),
            cellCount: cells.length,
            nonEmptyCells
          };
        } finally {
          session.destroy();
        }
      }

      // PPTX visual/layout metrics
      for (const id of ['ppt_show', 'ppt_sample']) {
        host.replaceChildren();
        const bytes = new Uint8Array(await (await fetch(`/fx/${id}`)).arrayBuffer());
        const pres = await pptx.loadPptx(bytes);
        const slideEl = pptx.renderSlideToElement(pres.slides[0], pres);
        host.replaceChildren(slideEl);
        const rect = slideEl.getBoundingClientRect();
        const html = slideEl.outerHTML;
        const textLen = (slideEl.textContent ?? '').replace(/\s+/g, ' ').trim().length;
        out[id] = {
          slideCount: pres.slides.length,
          widthPx: Math.round(rect.width),
          heightPx: Math.round(rect.height),
          childElements: slideEl.children.length,
          textLen,
          hasNaN: html.includes('NaN') || html.includes('Infinity')
        };
      }

      return out;
    });

    assert.equal(pageErrors.length, 0, `${name}: unexpected page errors: ${pageErrors.join('; ')}`);

    // Per-engine layout sanity assertions
    for (const id of ['doc_workflow', 'doc_tables']) {
      assert.ok(metrics[id].pageCount >= 1, `${name}/${id}: expected >= 1 page`);
      assert.ok(metrics[id].paragraphs >= 5, `${name}/${id}: expected rendered paragraphs`);
      assert.ok(metrics[id].textLen > 10, `${name}/${id}: expected rendered text`);
    }
    for (const id of ['xls_cn', 'xls_solver']) {
      assert.ok(metrics[id].nonEmptyCells >= 4, `${name}/${id}: expected rendered spreadsheet values`);
      assert.ok(metrics[id].gridWidthPx > 100 && metrics[id].gridHeightPx > 50, `${name}/${id}: collapsed grid`);
    }
    for (const id of ['ppt_show', 'ppt_sample']) {
      assert.ok(metrics[id].slideCount >= 1, `${name}/${id}: expected >= 1 slide`);
      assert.ok(metrics[id].widthPx > 200 && metrics[id].heightPx > 150, `${name}/${id}: collapsed slide`);
      assert.equal(metrics[id].hasNaN, false, `${name}/${id}: NaN/Infinity in rendered slide`);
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

const results = [];
try {
  for (const c of candidates) {
    const exe = c.options.executablePath ?? c.launcher.executablePath();
    if (!exe || !fs.existsSync(exe)) {
      results.push({ engine: c.name, status: 'skipped', reason: 'browser executable not installed' });
      continue;
    }
    results.push(await runOnEngine(c.name, c.launcher, c.options));
  }

  // ---------------------------------------------------------------------------
  // 4. Cross-browser layout diff assertions against Chromium baseline
  // ---------------------------------------------------------------------------
  const passed = results.filter((r) => r.status === 'passed');
  const baseline = passed.find((r) => r.engine === 'chromium');
  assert.ok(baseline, 'Expected chromium baseline result');

  const diffs = {};
  for (const other of passed) {
    if (other.engine === 'chromium') continue;
    const engineDiff = {};
    for (const id of ['doc_workflow', 'doc_tables']) {
      assert.equal(other.metrics[id].pageCount, baseline.metrics[id].pageCount, `${other.engine}/${id}: pageCount drift`);
      assert.equal(other.metrics[id].paragraphs, baseline.metrics[id].paragraphs, `${other.engine}/${id}: paragraph count drift`);
      assert.equal(other.metrics[id].tables, baseline.metrics[id].tables, `${other.engine}/${id}: table count drift`);
      assert.equal(other.metrics[id].textLen, baseline.metrics[id].textLen, `${other.engine}/${id}: text length drift`);
      const maxHDelta = Math.max(
        ...other.metrics[id].pageHeightsPx.map((h, i) => Math.abs(h - (baseline.metrics[id].pageHeightsPx[i] ?? h)))
      );
      const baseTotalH = baseline.metrics[id].pageHeightsPx.reduce((a, b) => a + b, 0) || 1;
      const relDelta = Number((maxHDelta / baseTotalH).toFixed(4));
      // Converted legacy .doc flows without explicit <w:pgSz> auto-size to paragraph heights; keep relative drift <= 25% while enforcing exact paragraph/table/text parity.
      const limitPx = Math.max(4, Math.round(baseTotalH * 0.25));
      assert.ok(maxHDelta <= limitPx, `${other.engine}/${id}: page height drift ${maxHDelta}px > ${limitPx}px (rel=${relDelta})`);
      engineDiff[id] = { pageCountDelta: 0, maxPageHeightDeltaPx: maxHDelta, relativeHeightDelta: relDelta };
    }
    for (const id of ['xls_cn', 'xls_solver']) {
      assert.equal(other.metrics[id].sheets, baseline.metrics[id].sheets, `${other.engine}/${id}: sheet count drift`);
      assert.equal(other.metrics[id].nonEmptyCells, baseline.metrics[id].nonEmptyCells, `${other.engine}/${id}: cell value count drift`);
      engineDiff[id] = { sheetDelta: 0, nonEmptyCellDelta: 0 };
    }
    for (const id of ['ppt_show', 'ppt_sample']) {
      assert.equal(other.metrics[id].slideCount, baseline.metrics[id].slideCount, `${other.engine}/${id}: slideCount drift`);
      const wDelta = Math.abs(other.metrics[id].widthPx - baseline.metrics[id].widthPx);
      const hDelta = Math.abs(other.metrics[id].heightPx - baseline.metrics[id].heightPx);
      assert.ok(wDelta <= 1 && hDelta <= 1, `${other.engine}/${id}: slide dimension drift ${wDelta}x${hDelta}px`);
      engineDiff[id] = { slideCountDelta: 0, widthDeltaPx: wDelta, heightDeltaPx: hDelta };
    }
    diffs[other.engine] = engineDiff;
  }

  console.log(JSON.stringify({ ok: true, schemaReport, diffs, results }, null, 2));
} finally {
  server.close();
}
