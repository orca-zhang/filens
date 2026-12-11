import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from '@playwright/test';
import JSZip from 'jszip';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const { outputFiles: [bundle] } = await build({
  stdin: {
    contents: "export { createDocxPreviewDriver } from '@filens/docx';",
    resolveDir: root
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  write: false
});

async function buildDocxFixture() {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  const repeatedParagraphs = Array.from(
    { length: 28 },
    (_, i) =>
      `<w:p><w:r><w:t>Paragraph ${i + 1}: Cross-browser pagination check with non</w:t><w:noBreakHyphen/><w:t>breaking hyphen and soft</w:t><w:softHyphen/><w:t>hyphenation plus mixed 中文排版一致性验证。</w:t></w:r></w:p>`
  ).join('');
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${repeatedParagraphs}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

const docxBuffer = await buildDocxFixture();
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/docx.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(bundle.contents);
    return;
  }
  if (url.pathname === '/sample.docx') {
    res.end(docxBuffer);
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<!doctype html><html><head><meta charset="utf-8"><style>#host{width:960px;height:800px;overflow:auto}</style></head><body><div id="host"></div><script type="module">import * as m from "/docx.js"; window.__testMod = m;</script></body></html>');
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
      const { createDocxPreviewDriver } = window.__testMod;
      const host = document.querySelector('#host');
      const session = createDocxPreviewDriver().createSession(host);
      try {
        const bytes = new Uint8Array(await (await fetch('/sample.docx')).arrayBuffer());
        await session.load(bytes, { descriptor: { source: bytes, extension: 'docx', name: 'sample.docx' } });
        const pages = [...host.querySelectorAll('section.docx')];
        const text = host.textContent ?? '';
        const heights = pages.map((p) => Math.round(p.getBoundingClientRect().height));
        return {
          pageCount: pages.length,
          pageHeightsPx: heights,
          hasNonBreakingHyphen: text.includes('non\u2011breaking') || text.includes('non-breaking'),
          hasChineseText: text.includes('中文排版一致性验证'),
          renderedParagraphs: host.querySelectorAll('section.docx p').length
        };
      } finally {
        session.destroy();
      }
    });

    assert.ok(metrics.pageCount >= 1, `${name}: expected at least 1 rendered DOCX page`);
    assert.ok(metrics.hasNonBreakingHyphen, `${name}: expected <w:noBreakHyphen/> to render as U+2011 rather than <wbr>`);
    assert.ok(metrics.hasChineseText, `${name}: expected CJK content in rendered DOCX`);
    assert.equal(metrics.renderedParagraphs, 28, `${name}: expected all 28 paragraphs rendered`);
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
