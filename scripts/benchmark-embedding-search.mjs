import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { cpus, release } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createInferenceClient } from '@filens/core/inference';
import { createWasmSearchClient } from '@filens/converter-client/search';
import { metrics, quantile, summarize } from './search-benchmark-metrics.mjs';

const flag = name => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const modelDir = flag('--model-dir');
assert(modelDir, 'Supply the local quantized E5 assets with --model-dir.');
const wasm = await readFile(flag('--wasm') ?? new URL('../wasm/converter-core/dist/converter-text.wasm', import.meta.url));
const topicsBytes = await readFile(new URL('../benchmarks/agent-search/topics.json', import.meta.url));
const topics = JSON.parse(topicsBytes);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const model = {
  id: 'Xenova/multilingual-e5-small',
  version: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
  dimensions: 384, normalization: 'l2'
};
const requiredAssets = {
  'onnx/model_quantized.onnx': 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193',
  'tokenizer.json': '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39'
};
const modelAssets = [];
for (const [file, expected] of Object.entries(requiredAssets)) {
  const path = join(modelDir, file);
  const digest = createHash('sha256');
  for await (const block of createReadStream(path)) digest.update(block);
  const hash = digest.digest('hex');
  assert.equal(hash, expected, 'Benchmark assets must match the pinned model revision.');
  modelAssets.push({ file, bytes: (await stat(path)).size, sha256: hash });
}

let runtimeStats;
let onnxRuntime;
const embedding = {
  kind: 'local', available: true,
  capability: { model, limits: { maxItems: 16, maxTextBytes: 16_384, timeoutMs: 30_000 } },
  async load(signal) {
    const started = performance.now();
    const child = spawn(flag('--python') ?? 'python3', [
      fileURLToPath(new URL('./benchmark-embedding-runtime.py', import.meta.url)), modelDir
    ], { stdio: ['pipe', 'pipe', 'inherit'], signal });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let failure;
    child.on('error', error => { failure = error; });
    child.stdin.on('error', error => { failure = error; });
    const closed = new Promise(resolve => child.once('close', resolve));
    const read = async () => {
      const { value, done } = await lines.next();
      if (done) throw failure ?? new Error('Embedding subprocess closed unexpectedly.');
      return JSON.parse(value);
    };
    try {
      const ready = await read();
      assert(ready.ready);
      onnxRuntime = ready.onnxRuntime;
      runtimeStats = { loadMs: performance.now() - started, peakRssBytes: 0 };
    } catch (error) {
      child.kill();
      await closed;
      throw error;
    }
    return {
      async embed(request) {
        child.stdin.write(JSON.stringify(request) + '\n');
        const result = await read();
        runtimeStats.peakRssBytes = Math.max(runtimeStats.peakRssBytes, result.peakRssBytes);
        return result.vectors.map(vector => Float32Array.from(vector));
      },
      async dispose() {
        child.stdin.end();
        const code = await closed;
        if (code !== 0 && !signal.aborted) throw failure ?? new Error(`Embedding subprocess exited with code ${code}.`);
      }
    };
  }
};

const records = [], queries = [];
for (const [index, topic] of topics.entries()) {
  const name = suffix => `f${String(index * 4 + suffix).padStart(3, '0')}.txt`;
  const lead = topic.language === 'zh' ? '现行规定' : 'Current instruction';
  for (const [suffix, text] of [
    `${lead}: ${topic.title}\n${topic.fact}\nRecord: ${topic.code}\n`,
    `Archived version: ${topic.fact.replace(topic.number, topic.oldNumber)}\nRecord: ${topic.code.replace('2026', '2025')}\n`,
    `Vocabulary: ${topic.terms.join(', ')}.\n`,
    'Field notebook: the atrium has a blue desk beside the reading room. Plants are watered on Tuesday.\n'
  ].entries()) records.push({ path: name(suffix), text, complete: true });
  const relevant = [name(0)];
  queries.push(
    { category: 'paraphrase', id: topic.id, query: topic.paraphrase, relevant },
    { category: 'cross-language', id: topic.id, query: topic.crossLanguage, relevant },
    { category: 'identifier', id: topic.id, query: topic.code, relevant },
    { category: 'absent-identifier', id: topic.id, query: `UNKNOWN2099Z${index}`, relevant: [] }
  );
}
const inference = createInferenceClient({ embedding });
const client = createWasmSearchClient({ wasm, inference });
const observations = [];
for (const [index, query] of queries.entries()) {
  const modes = ['bm25', 'vector', 'hybrid'];
  for (const mode of modes.slice(index % modes.length).concat(modes.slice(0, index % modes.length))) {
    runtimeStats = undefined;
    const start = performance.now();
    const result = await client.search({ query: query.query, files: records, mode, limit: 10 });
    const elapsedMs = performance.now() - start;
    assert(result.complete);
    const found = result.results.map(hit => hit.path);
    observations.push({ category: query.category, id: query.id, mode, elapsedMs, ...runtimeStats,
      found, metrics: metrics(found, query.relevant) });
  }
}

const summary = {};
for (const mode of ['bm25', 'vector', 'hybrid']) {
  const rows = observations.filter(row => row.mode === mode);
  const timing = key => Object.fromEntries([.5, .95].map(p => [`p${p * 100}`,
    quantile(rows.map(row => row[key]).filter(value => value !== undefined), p)]));
  summary[mode] = {
    byCategory: Object.fromEntries([...new Set(queries.map(query => query.category))].map(category =>
      [category, summarize(rows.filter(row => row.category === category).map(row => row.metrics))])),
    elapsedMs: timing('elapsedMs'), loadMs: timing('loadMs'), providerPeakRssBytes: timing('peakRssBytes')
  };
}
const report = {
  date: new Date().toISOString().slice(0, 10), platform: `${process.platform}-${process.arch}`,
  os: release(), cpu: cpus()[0].model, node: process.version, onnxRuntime, model, modelAssets,
  totalAssetBytes: modelAssets.reduce((sum, asset) => sum + asset.bytes, 0),
  observedDownloadSeconds: flag('--download-seconds') ? Number(flag('--download-seconds')) : null,
  wasmSha256: sha256(wasm), wasmBytes: wasm.length, topicsSha256: sha256(topicsBytes),
  corpusSha256: sha256(JSON.stringify(records)), files: records.length, queries: queries.length,
  jsHostPeakRssBytes: process.resourceUsage().maxRSS * 1024, summary, observations,
  limits: [
    'Synthetic relevance labels with archived, vocabulary and unrelated distractors. One relevant file per answerable query.',
    'One Node host and a fresh two-thread CPU ONNX subprocess per modeled request. Timing excludes downloads and can include warm filesystem cache.',
    'Host peak RSS covers all three modes together. Model subprocess peak RSS is sampled after inference batches and summarized per modeled mode.',
    'Search receives extracted text. This run does not measure extraction, browser or remote inference, concurrent searches, or production relevance.'
  ]
};
const json = JSON.stringify(report, null, 2) + '\n';
const output = flag('--out');
if (output) await writeFile(output, json);
else process.stdout.write(json);
