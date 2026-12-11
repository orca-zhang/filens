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
    contents: "export { createXlsxPreviewDriver } from '@filens/xlsx';",
    resolveDir: root
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  write: false
});

async function buildSampleXlsx() {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/metadata.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="BrowserCheck" sheetId="1" r:id="rId1"/></sheets>
</workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata" Target="metadata.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:xr="http://schemas.microsoft.com/office/spreadsheetml/2015/02/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="yyyy/mm/dd" xr:formatCode16="[$-ja-JP-x-gannen]ggge&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/>
  </numFmts>
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`
  );
  zip.file(
    'xl/metadata.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray">
  <metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes>
  <futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{BDBB8CDC-FA1E-496E-A857-3C3F30C029C3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata>
  <cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata>
</metadata>`
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetFormatPr defaultColWidth="28"/>
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>中文表头</t></is></c>
      <c r="B1" s="1"><v>43586</v></c>
      <c r="C1" cm="1"><f t="array" ref="C1">_xlfn.SEQUENCE(3,1,10,-3)</f></c>
    </row>
    <row r="2"><c r="A2"><v>-50</v></c></row>
    <row r="3"><c r="A3"><v>100</v></c></row>
  </sheetData>
</worksheet>`
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

const xlsxBuffer = await buildSampleXlsx();
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/xlsx.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(bundle.contents);
    return;
  }
  if (url.pathname === '/sample.xlsx') {
    res.end(xlsxBuffer);
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<!doctype html><html><head><meta charset="utf-8"><style>#host{width:800px;height:400px}.xlsxv-grid{height:360px;overflow:auto}</style></head><body><div id="host"></div><script type="module">import * as m from "/xlsx.js"; window.__testMod = m;</script></body></html>');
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
      const { createXlsxPreviewDriver } = window.__testMod;
      const host = document.querySelector('#host');
      const session = createXlsxPreviewDriver().createSession(host);
      try {
        const bytes = new Uint8Array(await (await fetch('/sample.xlsx')).arrayBuffer());
        await session.load(bytes, { descriptor: { source: bytes, extension: 'xlsx', name: 'sample.xlsx' } });
        const cells = [...host.querySelectorAll('tbody td')].map((td) => td.textContent?.trim() ?? '');
        return {
          cellCount: cells.length,
          cells,
          hasChineseHeader: cells.includes('中文表头'),
          hasReiwaEraDate: cells.some((t) => t.includes('令和元年5月1日')),
          hasSpillSequence: cells.includes('10') && cells.includes('7') && cells.includes('4')
        };
      } finally {
        session.destroy();
      }
    });

    assert.equal(pageErrors.length, 0, `${name}: unexpected page errors: ${pageErrors.join('; ')}`);
    assert.ok(metrics.hasChineseHeader, `${name}: missing CJK header cell`);
    assert.ok(metrics.hasReiwaEraDate, `${name}: missing formatCode16 Reiwa era date (cells=${JSON.stringify(metrics.cells)})`);
    assert.ok(metrics.hasSpillSequence, `${name}: missing spilled SEQUENCE(3,1,10,-3) values`);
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
