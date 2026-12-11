import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binary = process.env.FILENS_AGENT_BINARY
  ?? path.join(root, 'dist/agent-bundle', process.platform === 'win32' ? 'filens.exe' : 'filens');

function runCli(args, { expectStatus = 0 } = {}) {
  const start = performance.now();
  const r = spawnSync(binary, args, { cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 64 << 20 });
  assert.equal(r.error, undefined, r.error?.message);
  assert.equal(r.status, expectStatus, `CLI ${args.join(' ')} exited ${r.status}:\n${r.stderr}\n${r.stdout}`);
  return { ms: +(performance.now() - start).toFixed(2), json: JSON.parse(r.stdout) };
}

const work = await mkdtemp(path.join(os.tmpdir(), 'filens-scale-routing-'));
try {
  // 1. Format-routing regression across real multi-family files (Office, iWork, PDF, plain text)
  const routeDir = path.join(work, 'routing');
  await mkdir(routeDir, { recursive: true });
  await copyFile(path.join(root, 'apps/demo/public/samples/a.pages'), path.join(routeDir, 'real.pages'));
  await copyFile(path.join(root, 'apps/demo/public/samples/filens-weekend.key'), path.join(routeDir, 'real.key'));
  await copyFile(path.join(root, 'packages/pptx/test/fixtures/three-columns-calibri.pptx'), path.join(routeDir, 'real.pptx'));
  await copyFile(path.join(root, 'packages/converter-client/test/fixtures/password/permission-search.pdf'), path.join(routeDir, 'perm.pdf'));
  await writeFile(path.join(routeDir, 'notes.md'), '# Release Notes\n\nFILENS_SCALE_TOKEN_2026 verified.\n');

  const routeResults = {};
  for (const [name, expectedFormat] of [
    ['real.pages', 'pages'],
    ['real.key', 'key'],
    ['real.pptx', 'pptx'],
    ['perm.pdf', 'pdf'],
    ['notes.md', 'md']
  ]) {
    const filePath = path.join(routeDir, name);
    const { ms, json } = runCli(['read', filePath, '--layout', '--no-ocr', '--json']);
    assert.equal(json.ok, true, `${name} read failed`);
    assert.equal(json.source.format, expectedFormat, `${name} format mismatch`);
    assert.ok(json.content.text.trim().length > 10, `${name} empty extracted text`);
    routeResults[name] = { format: json.source.format, chars: json.content.text.length, ms };
  }

  // 2. Protected PDF search in both memory and disk workspace modes (no scratch leaks)
  const pdfDir = path.join(work, 'protected-pdf');
  await mkdir(pdfDir, { recursive: true });
  await copyFile(path.join(root, 'packages/converter-client/test/fixtures/password/permission-search.pdf'), path.join(pdfDir, 'permission-search.pdf'));
  const pdfModes = {};
  for (const wsMode of ['memory', 'disk']) {
    const { ms, json } = runCli(['search', pdfDir, '--query', 'permission', '--workspace', wsMode, '--no-ocr', '--json']);
    assert.equal(json.ok, true, `protected PDF search failed in ${wsMode} mode`);
    assert.ok(json.search.matchedFiles >= 1, `expected match in ${wsMode} mode`);
    pdfModes[wsMode] = { matchedFiles: json.search.matchedFiles, ms };
  }

  // 3. Native-platform scale benchmark (2,000 files across 10 directories: files, glob, bm25, exact)
  const scaleDir = path.join(work, 'scale');
  const totalFiles = 2000;
  for (let g = 0; g < 10; g++) {
    const sub = path.join(scaleDir, `shard-${g}`);
    await mkdir(sub, { recursive: true });
    for (let i = 0; i < totalFiles / 10; i++) {
      const idx = g * (totalFiles / 10) + i;
      const body = idx % 100 === 0
        ? `Shard ${g} record ${idx}: SCALE_NEEDLE_2026 exact evidence token.`
        : `Shard ${g} record ${idx}: routine telemetry payload.`;
      await writeFile(path.join(sub, `item-${String(idx).padStart(4, '0')}.txt`), body);
    }
  }

  const filesBench = runCli(['search', scaleDir, '--query', 'item-01', '--search-mode', 'files', '--max-files', '5000', '--no-ocr', '--json']);
  const globBench = runCli(['search', scaleDir, '--query', 'shard-3/*.txt', '--search-mode', 'glob', '--max-files', '5000', '--no-ocr', '--json']);
  const bm25Bench = runCli(['search', scaleDir, '--query', 'SCALE_NEEDLE_2026', '--search-mode', 'bm25', '--max-results', '50', '--max-files', '5000', '--no-ocr', '--json']);
  const exactBench = runCli(['search', scaleDir, '--query', 'SCALE_NEEDLE_2026', '--search-mode', 'exact', '--max-results', '50', '--max-files', '5000', '--no-ocr', '--json']);

  assert.equal(bm25Bench.json.search.matchedFiles, 20, 'expected exactly 20 bm25 hits across 2,000 files');
  assert.equal(exactBench.json.search.matchedFiles, 20, 'expected exactly 20 exact hits across 2,000 files');
  assert.ok(globBench.json.search.matchedFiles >= 100, 'expected shard-3 glob hits');

  console.log(JSON.stringify({
    ok: true,
    platform: `${process.platform}-${process.arch}`,
    routeResults,
    protectedPdfWorkspaceModes: pdfModes,
    scaleBenchmark: {
      totalFiles,
      filesModeMs: filesBench.ms,
      globModeMs: globBench.ms,
      bm25ModeMs: bm25Bench.ms,
      exactModeMs: exactBench.ms,
      matchedNeedles: bm25Bench.json.search.matchedFiles
    }
  }, null, 2));
} finally {
  await rm(work, { recursive: true, force: true });
}
