import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from '@playwright/test';
import JSZip from 'jszip';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// Bundle @filens/pptx for real browser execution
const { outputFiles: [bundle] } = await build({
  stdin: {
    contents: "export { loadPptx, renderSlideToElement } from '@filens/pptx';",
    resolveDir: root
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  write: false
});

const pptxCss = fs.readFileSync(path.join(root, 'packages/pptx/dist/style.css'), 'utf8');

async function buildDeck(shapesXml) {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  );
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
  <p:sldSz cx="9144000" cy="6858000"/>
</p:presentation>`
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
</Relationships>`
  );
  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      ${shapesXml}
    </p:spTree>
  </p:cSld>
</p:sld>`
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

const threeColumnDeck = await buildDeck(`
  <p:sp>
    <p:nvSpPr><p:cNvPr id="2" name="Three Columns"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr>
      <a:xfrm><a:off x="457200" y="457200"/><a:ext cx="8229600" cy="1828800"/></a:xfrm>
      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    </p:spPr>
    <p:txBody>
      <a:bodyPr wrap="square" numCol="3" spcCol="228600" lIns="91440" tIns="45720" rIns="91440" bIns="45720"/>
      <a:lstStyle/>
      ${Array.from({ length: 12 }, (_, i) =>
        `<a:p><a:r><a:rPr lang="en-US" sz="1400"><a:latin typeface="Calibri"/></a:rPr><a:t>Paragraph ${i + 1}: Consistent multi-column continuation top alignment across browser engines.</a:t></a:r></a:p>`
      ).join('')}
    </p:txBody>
  </p:sp>
`);

const mixedAutofitDeck = await buildDeck(`
  <p:sp>
    <p:nvSpPr><p:cNvPr id="2" name="Full Scale"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr>
      <a:xfrm><a:off x="457200" y="457200"/><a:ext cx="3657600" cy="2743200"/></a:xfrm>
      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    </p:spPr>
    <p:txBody>
      <a:bodyPr wrap="square"/>
      <a:lstStyle/>
      <a:p>
        <a:r><a:rPr lang="en-US" sz="2000"><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>Quarterly Performance </a:t></a:r>
        <a:r><a:rPr lang="zh-CN" sz="2000"><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>季度业绩分析与跨浏览器中英混排自动换行测量样本文本</a:t></a:r>
      </a:p>
    </p:txBody>
  </p:sp>
  <p:sp>
    <p:nvSpPr><p:cNvPr id="3" name="Scaled 75%"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr>
      <a:xfrm><a:off x="4572000" y="457200"/><a:ext cx="3657600" cy="2743200"/></a:xfrm>
      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    </p:spPr>
    <p:txBody>
      <a:bodyPr wrap="square"><a:normAutofit fontScale="75000" lnSpcReduction="20000"/></a:bodyPr>
      <a:lstStyle/>
      <a:p>
        <a:r><a:rPr lang="en-US" sz="2000"><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>Quarterly Performance </a:t></a:r>
        <a:r><a:rPr lang="zh-CN" sz="2000"><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>季度业绩分析与跨浏览器中英混排自动换行测量样本文本</a:t></a:r>
      </a:p>
    </p:txBody>
  </p:sp>
`);

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/pptx.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(bundle.contents);
    return;
  }
  if (url.pathname === '/3columns.pptx') {
    res.end(threeColumnDeck);
    return;
  }
  if (url.pathname === '/autofit.pptx') {
    res.end(mixedAutofitDeck);
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><html><head><meta charset="utf-8"><style>${pptxCss}</style></head><body><div id="host"></div><script type="module">import * as m from '/pptx.js'; window.__testMod = m;</script></body></html>`);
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
    await page.waitForFunction(() => Boolean(window.__testMod));
    const metrics = await page.evaluate(async () => {
      const { loadPptx, renderSlideToElement } = window.__testMod;
      const host = document.querySelector('#host');

      // 1. Measure 3-column continuation top-alignment
      const colBytes = new Uint8Array(await (await fetch('/3columns.pptx')).arrayBuffer());
      const colPres = await loadPptx(colBytes);
      const colSlide = renderSlideToElement(colPres.slides[0], colPres);
      host.replaceChildren(colSlide);

      const colBox = colSlide.querySelector('.pptxv-text-columns');
      const colBoxRect = colBox.getBoundingClientRect();
      const lineRects = [];
      const walker = document.createTreeWalker(colBox, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.nodeValue.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          if (r.width > 0 && r.height > 0) lineRects.push({ left: r.left - colBoxRect.left, top: r.top - colBoxRect.top, height: r.height });
        }
      }
      // Bucket lines into 3 columns by horizontal third
      const colWidth = colBoxRect.width / 3;
      const columnTopsPx = [0, 1, 2].map((colIdx) => {
        const inCol = lineRects.filter((r) => r.left >= colIdx * colWidth - 5 && r.left < (colIdx + 1) * colWidth - 5);
        return inCol.length ? Math.min(...inCol.map((r) => r.top)) : null;
      });
      const validTops = columnTopsPx.filter((v) => v !== null);
      const maxTopDeltaPx = validTops.length >= 2 ? Math.max(...validTops) - Math.min(...validTops) : null;
      const maxTopDeltaPt = maxTopDeltaPx !== null ? Number((maxTopDeltaPx * 0.75).toFixed(3)) : null;

      // 2. Measure mixed Latin/CJK wrapping & explicit fontScale autofit
      const autoBytes = new Uint8Array(await (await fetch('/autofit.pptx')).arrayBuffer());
      const autoPres = await loadPptx(autoBytes);
      const autoSlide = renderSlideToElement(autoPres.slides[0], autoPres);
      host.replaceChildren(autoSlide);

      const measureBox = (selectorIndex) => {
        const frames = autoSlide.querySelectorAll('.pptxv-text-frame, .pptxv-shape-text');
        const box = frames[selectorIndex];
        const rects = [];
        const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          if (!n.nodeValue.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const r of range.getClientRects()) {
            if (r.width > 0 && r.height > 0) rects.push(r);
          }
        }
        const uniqueRows = [];
        for (const r of rects) {
          if (!uniqueRows.some((y) => Math.abs(y - r.top) < 3)) uniqueRows.push(r.top);
        }
        const firstSpan = box.querySelector('span');
        const fontSizePx = firstSpan ? parseFloat(getComputedStyle(firstSpan).fontSize) : 0;
        const totalHeight = rects.length ? Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top)) : 0;
        return { lines: uniqueRows.length, fontSizePx: Number(fontSizePx.toFixed(2)), totalHeightPx: Number(totalHeight.toFixed(2)) };
      };
      const fullScale = measureBox(0);
      const scaled75 = measureBox(1);

      // 3. Measure vertical non-overlay chart title bounds vs plot area in real browser SVG
      const chartSlideModel = {
        id: 'chart-browser',
        index: 0,
        title: 'Browser Chart',
        background: { type: 'solid', color: '#ffffff' },
        items: [
          {
            id: 'c1',
            kind: 'chart',
            name: 'Vertical Title Chart',
            order: 0,
            groupPath: [],
            transform: { x: 40, y: 40, width: 600, height: 360, rotation: 0, flipH: false, flipV: false },
            fill: { type: 'none' },
            chartType: 'column',
            grouping: 'clustered',
            title: 'Vertical Revenue',
            titleLayout: { verticalText: 'wordArtVert', overlay: false },
            categories: ['Q1', 'Q2', 'Q3', 'Q4'],
            series: [{ name: 'North', values: [40, 65, 55, 80], color: '#2563eb', fill: { type: 'solid', color: '#2563eb' } }],
            legendPosition: 'top'
          }
        ]
      };
      const chartEl = renderSlideToElement(chartSlideModel, { ...autoPres, slides: [chartSlideModel] });
      host.replaceChildren(chartEl);
      const titleRect = chartEl.querySelector('.pptxv-chart-title').getBoundingClientRect();
      const gridLines = [...chartEl.querySelectorAll('svg line')]
        .filter((l) => l.getAttribute('y1') === l.getAttribute('y2'))
        .map((l) => l.getBoundingClientRect().top);
      const plotTopPx = Math.min(...gridLines);
      const titleOverlapPx = Number((titleRect.bottom - plotTopPx).toFixed(2));

      // 4. Verify Office 2016+ chartEx & surface SVG rendering in real browser
      const chartExTypes = ['waterfall', 'funnel', 'boxWhisker', 'treemap', 'sunburst', 'surface'];
      const chartExMetrics = {};
      for (const chartType of chartExTypes) {
        const model = {
          id: `chartex-${chartType}`,
          index: 0,
          title: chartType,
          background: { type: 'solid', color: '#ffffff' },
          items: [
            {
              id: `item-${chartType}`,
              kind: 'chart',
              name: chartType,
              order: 0,
              groupPath: [],
              transform: { x: 20, y: 20, width: 500, height: 300, rotation: 0, flipH: false, flipV: false },
              fill: { type: 'none' },
              chartType,
              grouping: 'clustered',
              title: `${chartType} Chart`,
              categories: ['A', 'B', 'C', 'D'],
              series: [
                {
                  name: 'S1',
                  values: [100, -25, 40, 115],
                  color: '#2563eb',
                  fill: { type: 'solid', color: '#2563eb' },
                  ...(chartType === 'treemap' || chartType === 'sunburst'
                    ? { hierarchyLevels: [['G1', 'G1', 'G2', 'G2'], ['A', 'B', 'C', 'D']] }
                    : {})
                },
                ...(chartType === 'surface'
                  ? [{ name: 'S2', values: [80, 30, 60, 95], color: '#10b981', fill: { type: 'solid', color: '#10b981' } }]
                  : [])
              ],
              legendPosition: 'bottom'
            }
          ]
        };
        const el = renderSlideToElement(model, { ...autoPres, slides: [model] });
        host.replaceChildren(el);
        const svg = el.querySelector('svg');
        const rect = svg ? svg.getBoundingClientRect() : { width: 0, height: 0 };
        const html = svg ? svg.outerHTML : '';
        chartExMetrics[chartType] = {
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          hasNaN: html.includes('NaN') || html.includes('Infinity'),
          primitives: svg ? svg.querySelectorAll('rect, path, polygon, circle, line').length : 0
        };
      }

      return {
        multiColumn: { columnTopsPx: columnTopsPx.map((v) => (v !== null ? Number(v.toFixed(2)) : null)), maxTopDeltaPt },
        autofit: { fullScale, scaled75 },
        chartTitle: { titleBottomPx: Number(titleRect.bottom.toFixed(2)), plotTopPx: Number(plotTopPx.toFixed(2)), titleOverlapPx },
        chartEx: chartExMetrics
      };
    });

    // Assertions for this browser engine
    assert.ok(metrics.multiColumn.columnTopsPx.every((v) => v !== null), `${name}: all 3 columns must render lines`);
    assert.ok(metrics.multiColumn.maxTopDeltaPt <= 1.0, `${name}: column top delta ${metrics.multiColumn.maxTopDeltaPt}pt exceeds 1pt`);
    assert.ok(metrics.autofit.scaled75.fontSizePx < metrics.autofit.fullScale.fontSizePx, `${name}: fontScale=75% must shrink computed fontSize`);
    assert.ok(metrics.autofit.scaled75.totalHeightPx < metrics.autofit.fullScale.totalHeightPx, `${name}: scaled text height must shrink`);
    assert.ok(metrics.chartTitle.titleOverlapPx <= 1.0, `${name}: non-overlay vertical chart title overlaps plot by ${metrics.chartTitle.titleOverlapPx}px`);
    for (const [chartType, m] of Object.entries(metrics.chartEx)) {
      assert.ok(m.width > 200 && m.height > 120, `${name}: ${chartType} SVG collapsed (${m.width}x${m.height})`);
      assert.equal(m.hasNaN, false, `${name}: ${chartType} SVG contains NaN/Infinity`);
      assert.ok(m.primitives >= 5, `${name}: ${chartType} SVG rendered too few primitives (${m.primitives})`);
    }

    return { engine: name, status: 'passed', metrics };
  } finally {
    await browser.close();
  }
}

const report = [];
const candidates = [
  { name: 'chromium', launcher: chromium, options: {} },
  ...(fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
    ? [{ name: 'msedge', launcher: chromium, options: { executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' } }]
    : []),
  { name: 'firefox', launcher: firefox, options: {} },
  { name: 'webkit', launcher: webkit, options: {} }
];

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
