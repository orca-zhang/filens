// Real-file extraction and OCR evidence regression suite for the Agent CLI.
// Keeps general QA/translation in the calling Agent; verifies only grounded
// extraction, OCR recognition, provenance, layout coordinates, and UTF-8 byte offsets.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binary = process.env.FILENS_AGENT_BINARY ?? path.join(root, 'dist', process.platform === 'win32' ? 'filens.exe' : 'filens');
const samples = path.join(root, 'apps/demo/public/samples');
const ocrFixtures = path.join(root, 'converter/rapidocr/testdata');

let requests = 0;
function runJson(label, args, expected = 0) {
  const r = spawnSync(binary, args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 64 << 20
  });
  requests++;
  assert.ifError(r.error);
  assert.equal(r.status, expected, `${label}: ${r.stderr}\n${r.stdout}`);
  return JSON.parse(r.stdout);
}

function assertValidUtf8BlockOffsets(label, response) {
  const bytes = Buffer.from(response.content.text);
  const blocks = response.content.layout?.blocks ?? [];
  for (const block of blocks) {
    if (block.startByte != null && block.endByte != null) {
      assert.ok(
        block.startByte >= 0 && block.startByte <= block.endByte && block.endByte <= bytes.length,
        `${label}: invalid byte range [${block.startByte}, ${block.endByte}) for len ${bytes.length}`
      );
      const sliced = bytes.subarray(block.startByte, block.endByte).toString('utf8');
      assert.equal(
        Buffer.byteLength(sliced, 'utf8'),
        block.endByte - block.startByte,
        `${label}: non-UTF-8 boundary slice at [${block.startByte}, ${block.endByte})`
      );
    }
  }
}

const realDocumentCases = [
  { file: 'filens-aurora-guide.docx', ocr: 'never', minChars: 100, expectBlocks: true },
  { file: 'filens-aurora-guide.zh-CN.docx', ocr: 'never', minChars: 80, expectBlocks: true, expectPattern: /[\u4e00-\u9fff]/ },
  { file: 'filens-observatory.xlsx', ocr: 'never', minChars: 40, expectBlocks: true },
  { file: 'filens-observatory.zh-CN.xlsx', ocr: 'never', minChars: 40, expectBlocks: true, expectPattern: /[\u4e00-\u9fff]/ },
  { file: 'filens-field-notes.pptx', ocr: 'never', minChars: 60, expectBlocks: true },
  { file: 'filens-introduction.zh-CN.pptx', ocr: 'never', minChars: 60, expectBlocks: true, expectPattern: /[\u4e00-\u9fff]/ },
  { file: 'filens-cosmic-atlas.pdf', ocr: 'never', minChars: 200, expectBlocks: true, expectUnit: 'pt' },
  { file: 'a.pages', ocr: 'never', minChars: 20, expectBlocks: false },
  { file: 'a.numbers', ocr: 'never', minChars: 20, expectBlocks: false },
  { file: 'filens-weekend.key', ocr: 'never', minChars: 20, expectBlocks: false },
  { file: 'legacy-project-workflow.doc', ocr: 'never', minChars: 40, expectBlocks: false },
  { file: 'legacy-sample-show.ppt', ocr: 'never', minChars: 10, expectBlocks: false },
  { file: 'pepper-carrot.epub', ocr: 'never', minChars: 50, expectBlocks: false },
  { file: 'rich-spreadsheet.ods', ocr: 'never', minChars: 20, expectBlocks: false },
  { file: 'rich-text.rtf', ocr: 'never', minChars: 20, expectBlocks: false },
  { file: 'filens-cafe.dxf', ocr: 'never', minChars: 10, expectBlocks: false }
];

const realOcrCases = [
  {
    name: 'invoice-zh.png',
    path: path.join(root, 'docs/assets/agent-cli/invoice-zh.png'),
    expectPattern: /FILENS2026/,
    expectUnit: 'px',
    minBlocks: 7
  },
  {
    name: 'scan.png',
    path: path.join(ocrFixtures, 'scan.png'),
    expectPattern: /FILENS2026/,
    expectUnit: 'px',
    minBlocks: 1
  },
  {
    name: 'scan-transparent.png',
    path: path.join(ocrFixtures, 'scan-transparent.png'),
    expectPattern: /FILENS2026/,
    expectUnit: 'px',
    minBlocks: 1
  },
  {
    name: 'scan-exif.jpg',
    path: path.join(ocrFixtures, 'scan-exif.jpg'),
    expectPattern: /FILENS2026/,
    expectUnit: 'px',
    minBlocks: 1
  },
  {
    name: 'scan.pdf',
    path: path.join(ocrFixtures, 'scan.pdf'),
    expectPattern: /FILENS2026[\s\S]*BRIGHT2027/,
    expectUnit: 'pt',
    minBlocks: 2,
    expectPages: 2
  }
];

const work = await mkdtemp(path.join(os.tmpdir(), 'filens-real-evidence-'));
try {
  const results = [];

  for (const tc of realDocumentCases) {
    const filePath = path.join(samples, tc.file);
    const res = runJson(`read ${tc.file}`, ['read', filePath, '--ocr', tc.ocr, '--layout', '--json']);
    assert.equal(res.ok, true, `${tc.file} failed`);
    assert.ok(
      res.content.text.trim().length >= tc.minChars,
      `${tc.file}: expected >= ${tc.minChars} chars, got ${res.content.text.trim().length}`
    );
    if (tc.expectPattern) {
      assert.match(res.content.text, tc.expectPattern, `${tc.file}: missing expected pattern`);
    }
    if (tc.expectBlocks) {
      assert.ok((res.content.layout?.blocks?.length ?? 0) > 0, `${tc.file}: expected layout blocks`);
    }
    if (tc.expectUnit) {
      assert.ok(
        res.content.layout.blocks.some(b => b.bounds?.unit === tc.expectUnit),
        `${tc.file}: expected ${tc.expectUnit} coordinate bounds`
      );
    }
    assertValidUtf8BlockOffsets(tc.file, res);
    results.push({
      file: tc.file,
      kind: 'document',
      chars: res.content.text.length,
      blocks: res.content.layout?.blocks?.length ?? 0
    });
  }

  const ocrCorpus = path.join(work, 'ocr-corpus');
  await mkdir(ocrCorpus, { recursive: true });
  const ocrTexts = new Map();

  for (const tc of realOcrCases) {
    const res = runJson(`ocr ${tc.name}`, ['layout', tc.path, '--json']);
    assert.equal(res.ok, true, `${tc.name} OCR failed`);
    assert.match(res.content.text, tc.expectPattern, `${tc.name}: OCR text mismatch`);
    const layout = res.content.layout;
    assert.ok(layout.blocks.length >= tc.minBlocks, `${tc.name}: expected >= ${tc.minBlocks} OCR blocks`);
    if (tc.expectPages) {
      assert.equal(layout.pages.length, tc.expectPages, `${tc.name}: unexpected page count`);
    }
    for (const block of layout.blocks) {
      assert.equal(block.bounds?.unit, tc.expectUnit, `${tc.name}: unexpected bounds unit`);
      assert.ok(block.bounds.width > 0 && block.bounds.height > 0, `${tc.name}: degenerate bounds`);
      if (tc.expectUnit === 'px') {
        assert.equal(block.polygon?.length, 4, `${tc.name}: expected 4-point OCR polygon`);
      }
      assert.ok(
        block.detectionScore >= 0 && block.detectionScore <= 1,
        `${tc.name}: invalid detectionScore ${block.detectionScore}`
      );
    }
    assertValidUtf8BlockOffsets(tc.name, res);
    ocrTexts.set(tc.name, res.content.text);
    await copyFile(tc.path, path.join(ocrCorpus, tc.name));
    results.push({
      file: tc.name,
      kind: 'ocr',
      chars: res.content.text.length,
      blocks: layout.blocks.length,
      unit: tc.expectUnit
    });
  }

  // Search across all real OCR fixtures together and verify byte-exact excerpt evidence.
  const searched = runJson('search real OCR corpus', [
    'search', ocrCorpus, '--query', 'FILENS2026', '--layout', '--max-results', '20', '--json'
  ]);
  assert.equal(searched.ok, true);
  const matchedNames = searched.search.results.map(r => path.basename(r.path)).sort();
  assert.deepEqual(matchedNames, realOcrCases.map(c => c.name).sort());
  for (const hit of searched.search.results) {
    const name = path.basename(hit.path);
    const fullBytes = Buffer.from(ocrTexts.get(name));
    assert.ok(hit.excerpts.length > 0, `${name}: expected at least one search excerpt`);
    for (const ex of hit.excerpts) {
      assert.equal(
        fullBytes.subarray(ex.startByte, ex.endByte).toString('utf8'),
        ex.text,
        `${name}: excerpt byte offsets do not match extracted text`
      );
      assert.ok(ex.layout.blocks.some(b => b.bounds), `${name}: excerpt missing grounded layout bounds`);
    }
  }

  const summary = {
    observedAt: new Date().toISOString(),
    platform: `${process.platform}-${process.arch}`,
    documentFixtures: realDocumentCases.length,
    ocrFixtures: realOcrCases.length,
    requests,
    results
  };
  await writeFile(path.join(root, 'docs/agent-cli-real-evidence.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(
    `${realDocumentCases.length} real document fixtures + ${realOcrCases.length} real OCR fixtures + mixed OCR evidence search passed (${requests} real CLI requests).`
  );
} finally {
  await rm(work, { recursive: true, force: true });
}
