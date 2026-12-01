import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createInferenceClient } from '@filens/core/inference';
import { createWasmSearchClient } from '@filens/converter-client/search';

const wasmPath = process.argv[2] ?? new URL('../wasm/converter-core/dist/converter-text.wasm', import.meta.url);
const wasm = await readFile(wasmPath);
const query = 'sea turtle navigation';
const lead = '海🌊'.repeat(322);
const text = lead + '\n海龟依靠地磁辨别方向。';
const citation = { startByte: Buffer.byteLength(lead) + 1, endByte: Buffer.byteLength(text), page: 4 };
const files = [
  { path: 'a.pdf', text, complete: true, layout: { blocks: [citation], pages: [{ page: 4 }] },
    document: { blocks: [{ ...citation, source: 'pdf' }] } },
  { path: 'b.txt', text: 'Sea turtle navigation. 海龟。', complete: true },
  { path: 'c.txt', text: 'A sea turtle navigation index', complete: true },
  { path: 'd.txt', text: 'Parking rates for the weekend', complete: true }
];

const capability = {
  model: { id: 'fixture', version: '1', dimensions: 2, normalization: 'none' },
  limits: { maxItems: 2, maxTextBytes: 2500, timeoutMs: 5000 }
};
let loads = 0;
let disposals = 0;
const batches = [];
const embedding = {
  kind: 'local', available: true, capability,
  async load() {
    loads++;
    return {
      async embed({ kind, texts }) {
        batches.push({ kind, texts });
        return texts.map(value => Float32Array.from(kind === 'query' || value.startsWith('Sea turtle')
          ? [2, 0] : value.includes('海龟') ? [3, 4] : [0, 5]));
      },
      dispose() { disposals++; }
    };
  }
};
const client = createWasmSearchClient({ wasm, inference: createInferenceClient({ embedding }) });
const paths = result => result.results.map(hit => hit.path);
const request = { query, files };

const lexical = await client.search(request);
assert.deepEqual(paths(lexical).sort(), ['b.txt', 'c.txt']);
assert.equal(lexical.semantic, false);
assert.deepEqual(paths(await client.search({ ...request, mode: 'exact' })), ['c.txt']);
assert.deepEqual(paths(await client.search({ ...request, mode: 'glob', query: '*.pdf' })), ['a.pdf']);
const transcript = { path: 'speech.pdf', textOnly: true, text: 'sea turtle', complete: true };
assert.deepEqual(paths(await client.search({ files: [transcript], mode: 'glob', query: '*' })), []);
assert.deepEqual(paths(await client.search({ files: [transcript], mode: 'exact', query: 'speech.pdf' })), []);
assert.deepEqual(paths(await client.search({ files: [transcript], mode: 'bm25', query: 'sea turtle' })), ['speech.pdf']);
assert.equal(loads, 0);

const vector = await client.search({ ...request, mode: 'vector' });
assert.equal(vector.method, 'vector-cosine');
assert.equal(vector.semantic, true);
assert.equal(vector.chunks, lexical.chunks);
assert.deepEqual(vector.embeddingModel, capability.model);
assert.deepEqual(paths(vector), ['b.txt', 'a.pdf']);
assert.equal(vector.results[1].score, 0.6);
const evidence = vector.results[1].excerpts[0];
assert(evidence.startByte > 0);
assert.equal(Buffer.from(text).subarray(evidence.startByte, evidence.endByte).toString(), evidence.text);
assert.deepEqual(evidence.layout.blocks, [{ ...citation, boundsScope: 'source-block' }]);
assert.deepEqual(evidence.blocks, [{ ...citation, source: 'pdf' }]);
assert.equal(loads, 1);
assert.equal(disposals, 1);
assert.equal(batches[0].kind, 'query');
assert(batches.slice(1).every(batch => batch.kind === 'document' && batch.texts.length <= 2
  && batch.texts.reduce((n, part) => n + Buffer.byteLength(part), 0) <= capability.limits.maxTextBytes));

const hybrid = await client.search({ ...request, mode: 'hybrid' });
assert.equal(hybrid.method, 'bm25-vector-rrf');
assert.equal(paths(hybrid)[0], 'b.txt');
assert.deepEqual(paths(hybrid).sort(), ['a.pdf', 'b.txt', 'c.txt']);
assert.equal(hybrid.noLexicalMatch, false);
const partial = await client.search({ ...request, mode: 'hybrid', maxChunks: 1 });
assert.equal(partial.chunks, 1);
assert.equal(partial.truncated, true);
assert.equal(partial.noLexicalMatch, true);
assert.equal(partial.matchedFiles, 0);
const noText = await client.search({ query, files: [], mode: 'vector' });
assert.deepEqual(paths(noText), []);
assert.equal(loads, 3);
assert.equal(disposals, 3);

const remote = createInferenceClient({ embedding: { ...embedding, kind: 'remote' } });
const blocked = createWasmSearchClient({ wasm: () => { throw new Error('unexpected WASM load'); }, inference: remote });
await assert.rejects(blocked.search({ ...request, mode: 'hybrid' }), /remote-disabled/);

let start;
const started = new Promise(resolve => { start = resolve; });
const controller = new AbortController();
const cancellable = createWasmSearchClient({ wasm, inference: createInferenceClient({ embedding: {
  ...embedding, async load() {
    return { embed: () => { start(); return new Promise(() => {}); }, dispose: () => { disposals++; } };
  }
} }) });
const pending = cancellable.search({ ...request, mode: 'hybrid', signal: controller.signal });
await started;
controller.abort();
await assert.rejects(pending, error => error.code === 'cancelled');
assert.equal(disposals, 4);
console.log('Verified model-free, vector and hybrid modes with shared WASM chunks, UTF-8 citations, limits and cancellation.');
