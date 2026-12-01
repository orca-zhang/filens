import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const [binaryPath, wasmPath] = process.argv.slice(2);
const binary = resolve(binaryPath ?? `dist/agent-lite/${process.platform === 'win32' ? 'filens.exe' : 'filens'}`);
const wasm = resolve(wasmPath ?? join(dirname(binary), 'converter-text.wasm'));
const folder = await mkdtemp(join(tmpdir(), 'filens-transcript-'));
const fixture = JSON.parse(await readFile(new URL('../benchmarks/agent-search/transcription-whisper-tiny-en.json', import.meta.url)));

function run(args, status = 0, input) {
  const result = spawnSync(binary, [...args, '--wasm', wasm, '--no-ocr'], { encoding: 'utf8', input, timeout: 120_000 });
  assert.ifError(result.error);
  assert.equal(result.status, status, JSON.stringify({ args, stdout: result.stdout.slice(0, 3000), stderr: result.stderr }));
  return result.stdout;
}
const request = (args, status, input) => JSON.parse(run(args, status, input));
async function save(name, record) {
  const path = join(folder, name);
  await writeFile(path, JSON.stringify(record));
  return path;
}
try {
  const whisper = await save('spoken.transcript.json', fixture.transcript);
  const imported = request(['transcript', whisper]);
  assert.equal(imported.op, 'transcript');
  assert.equal(imported.source.path, fixture.transcript.sourcePath);
  assert.equal(imported.source.transcriptPath, whisper);
  assert.equal(imported.content.textScope, 'transcript');
  assert.equal(imported.content.complete, true);
  assert.equal(imported.transcript.model.id, fixture.transcript.model.id);
  assert.match(imported.content.text, /blue notebook/i);
  assert.deepEqual(request(['transcript', whisper, '--workspace', 'disk']).content, imported.content);
  const matched = request(['-'], 0, JSON.stringify({ op: 'transcript', input: whisper, query: 'blue notebook' }));
  const hit = matched.search.results[0];
  const cite = hit.excerpts[0].layout.blocks[0];
  assert.equal(hit.path, 'spoken.wav');
  assert.equal(cite.source, 'transcript');
  assert.equal(cite.language, 'en');
  assert.equal(cite.startMs, fixture.citation.startMs);
  assert.ok(Math.abs(cite.endMs - fixture.citation.endMs) < 0.001);
  const notSpeech = request(['transcript', whisper, '--query', 'spoken.wav', '--search-mode', 'exact']);
  assert.equal(notSpeech.search.noLexicalMatch, true);
  assert.equal(notSpeech.search.matchedFiles, 0);

  const segments = [
    { startMs: 250, endMs: 1500, text: '海龟 🌊', speaker: 'A', confidence: 0.8 },
    { startMs: 1500, endMs: 3000, text: '预算审批 <负责人>', speaker: 'B', language: 'zh-CN' }
  ];
  const partial = await save('partial.json', { ...fixture.transcript, sourcePath: '记录.mp4',
    audioStartMs: 250, audioEndMs: 3000, audioTruncated: true, status: 'partial', segments });
  const retained = request(['transcript', partial, '--query', '预算审批', '--search-mode', 'exact'], 3);
  assert.equal(retained.ok, false);
  assert.equal(retained.error.code, 'transcript_truncated');
  assert.equal(retained.transcript.status, 'partial');
  assert.equal(retained.search.complete, false);
  assert.equal(retained.search.truncated, true);
  assert.equal(retained.search.results[0].path, '记录.mp4');
  const block = retained.search.results[0].excerpts[0].layout.blocks.find(item => item.speaker === 'B');
  const expected = Buffer.from(segments.map(item => item.text).join('\n'));
  assert.equal(expected.subarray(block.startByte, block.endByte).toString(), segments[1].text);
  assert.equal(block.startMs, 1500);
  assert.equal(block.endMs, 3000);
  assert.equal(block.language, 'zh-CN');
  const csv = run(['transcript', partial, '--format', 'csv'], 3);
  assert.match(csv, /"path","startMs","endMs","text"/);
  assert.match(csv, /"记录.mp4","1500","3000","预算审批 <负责人>"/);
  assert.match(run(['transcript', partial, '--format', 'html'], 3), /预算审批 &lt;负责人&gt;/);

  const incomplete = await save('incomplete.json', { ...fixture.transcript, status: 'partial' });
  assert.equal(request(['transcript', incomplete], 3).error.code, 'transcript_partial');
  const silent = await save('silent.json', fixture.silence);
  const empty = request(['transcript', silent, '--query', 'anything']);
  assert.equal(empty.transcript.speech, 'silence');
  assert.equal(empty.search.noLexicalMatch, true);
  assert.equal(empty.search.complete, true);
  const bad = await save('wrong-timeline.json', { ...fixture.transcript,
    segments: [{ startMs: 1, endMs: 4000, text: 'outside source interval' }] });
  assert.equal(request(['transcript', bad], 2).error.code, 'invalid_transcript');
  const huge = await save('huge.json', {});
  await truncate(huge, (8 << 20) + 1);
  assert.equal(request(['transcript', huge], 2).error.code, 'invalid_input');
  assert.equal(request(['transcript', whisper, '--search-mode', 'files', '--json'], 2).error.code, 'invalid_request');
  const capacity = request(['capacity', '--full', '--op', 'transcript', '--section', 'operations', '--json']);
  assert.equal(capacity.capacity.operations[0].name, 'transcript');
  console.log('Verified saved transcript extraction, timeline search, structured requests, partial results, limits and capability discovery.');
} finally {
  await rm(folder, { recursive: true, force: true });
}
