import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { constants, gunzipSync, gzipSync } from 'node:zlib';
import { packAssetGroups, packPreviewAssets } from './preview-asset-packing.mjs';
import { joinGzipParts } from './preview-gzip-parts.mjs';
import { createPackedAssetReader } from '../packages/preview/src/packed-assets.mjs';

const directory = await mkdtemp(path.join(os.tmpdir(), 'filens-packed-assets-test-'));
const wasm = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
const wasmUrl = `data:application/wasm+gzip;base64,${gzipSync(wasm).toString('base64')}`;
const data = Buffer.alloc(8192);
let value = 0, seed = 12345;
for (let offset = 0; offset < data.length; offset += 4) {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  value ^= 1 << (seed & 31);
  data.writeUInt32LE(value >>> 0, offset);
}
function leb(value) {
  const bytes = [];
  while (value >= 128) { bytes.push((value & 127) | 128); value >>>= 7; }
  return [...bytes, value];
}
const noise = Buffer.alloc(8192);
for (let index = 0; index < noise.length; index++) {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  noise[index] = seed & 255;
}
// The custom section repeats the middle data segment verbatim.
const segmentHeader = Buffer.from([1, ...leb(data.length)]);
const segments = Buffer.concat([Buffer.of(3), segmentHeader, data, segmentHeader, noise, segmentHeader, data]);
const dataHeader = Buffer.from([11, ...leb(segments.length)]);
const wasmTwo = Buffer.concat([wasm, dataHeader, segments, Buffer.from([0, ...leb(noise.length + 1), 0]), noise]);
const first = wasm.length + dataHeader.length + 1 + segmentHeader.length;
const last = first + 2 * (data.length + segmentHeader.length);
const wasmTwoUrl = `data:application/wasm+gzip;base64,${gzipSync(wasmTwo).toString('base64')}`;
const inlineWasm = `data:application/wasm;base64,${wasm.toString('base64')}`;
const text = '中文、é、\n"\\及🙂'.repeat(300), lone = '\ud800'.repeat(2000);
const worker = Buffer.from('self.onmessage = () => postMessage("ready");\n'.repeat(3000)).toString('base64');
const longName = 'property'.repeat(300), template = 'raw\\n'.repeat(400);
const external = 'data:text/javascript;base64,' + Buffer.from(`export const item=${JSON.stringify(text)};`).toString('base64');
const source = `import {item} from ${JSON.stringify(external)};
export {item};
export const wasm=()=>${JSON.stringify(wasmUrl)}, wasmTwo=()=>${JSON.stringify(wasmTwoUrl)}, text=${JSON.stringify(text)}, lone=${JSON.stringify(lone)}, worker=()=>${JSON.stringify(worker)};
export const inlineWasm=()=>${JSON.stringify(inlineWasm)}, inlineLength=${JSON.stringify(inlineWasm)}.length;
export const object={${JSON.stringify(longName)}:42};
export const shortText="第１页 · 𠀀";
export class Example { ${JSON.stringify(longName)}(){return 7} }
export const tagged=String.raw\`${template}\`;
`;
try {
  const prefix = Buffer.from('中文 abc def packed assets '.repeat(4096)), body = Buffer.from('export const value = true;');
  const original = Buffer.concat([prefix, body]);
  const single = gzipSync(original);
  const checksum = single.readUInt32LE(single.length - 8);
  for (const options of [{ level: 0 }, { strategy: constants.Z_FIXED }, { level: 9 }]) {
    const gzip = joinGzipParts(gzipSync(prefix, options), gzipSync(body, options), original.length, checksum);
    assert.deepEqual(gunzipSync(gzip), original);
  }
  const packed = await packPreviewAssets(source, { cacheDirectory: directory, threshold: 32 });
  const second = await packPreviewAssets(source, { cacheDirectory: directory, threshold: 32 });
  assert.equal(packed.code, second.code, 'Cached builds must be deterministic.');
  await writeFile(path.join(directory, 'runtime.mjs'), packed.code);
  const createObjectURL = URL.createObjectURL;
  const WasmModule = WebAssembly.Module;
  let wasmBlobs = 0, decodes = 0, result;
  WebAssembly.Module = class extends WasmModule { constructor(bytes) { super(bytes); decodes++; } };
  URL.createObjectURL = blob => { if (blob.type === 'application/wasm') wasmBlobs++; return createObjectURL(blob); };
  try {
    result = await import('file://' + path.join(directory, 'runtime.mjs'));
    assert.equal(wasmBlobs, 0, 'Importing text and workers must not restore WASM.');
    assert.equal(decodes, 1, 'Import must restore only the small resource group.');
    assert.equal(result.worker(), worker, 'Worker bytes must retain their original Base64 encoding.');
    assert.equal(decodes, 1, 'The LZMA decoder module must be compiled only once.');
    result.worker();
    assert.equal(decodes, 1, 'Restored worker source must be reused.');
    assert.equal(typeof result.wasm, 'function');
    result.wasm();
    assert.equal(wasmBlobs, 1, 'First WASM use must restore its group.');
    assert.equal(decodes, 1);
    result.wasm();
    assert.equal(wasmBlobs, 1, 'Restored WASM URLs must be reused.');
    result.wasmTwo();
    assert.equal(wasmBlobs, 2, 'An unused WASM file must remain deferred.');
    assert.equal(decodes, 1, 'All resource groups must share the compiled LZMA module.');
  } finally { URL.createObjectURL = createObjectURL; WebAssembly.Module = WasmModule; }
  assert.equal(result.text, text);
  assert.equal(result.item, text, 'Static module specifiers must remain syntax.');
  assert.equal(result.lone, lone, 'Lone UTF-16 surrogates must remain exact.');
  assert.equal(result.object[longName], 42);
  assert.equal(result.shortText, '第１页 · 𠀀');
  assert.equal(new result.Example()[longName](), 7);
  assert.equal(result.tagged, template, 'Tagged template raw strings must remain syntax.');
  assert.equal(result.inlineWasm(), inlineWasm, 'Packed WASM data URLs must keep their original prefix and bytes.');
  assert.equal(result.inlineLength, inlineWasm.length);
  assert.equal((await fetch(result.wasm())).headers.get('content-type'), 'application/wasm');
  assert.deepEqual(Buffer.from(await (await fetch(result.wasm())).arrayBuffer()), wasm);
  assert(new WebAssembly.Module(await (await fetch(result.wasm())).arrayBuffer()));
  assert(new WebAssembly.Module(await (await fetch(result.wasmTwo())).arrayBuffer()));
  assert.deepEqual(Buffer.from(await (await fetch(result.wasmTwo())).arrayBuffer()), wasmTwo);
  URL.revokeObjectURL(result.wasm());
  URL.revokeObjectURL(result.wasmTwo());

  const decoder = (await readFile('packages/preview/vendor/lzma/decoder.wasm')).toString('base64');
  const report = packed.report;
  assert(report.assets.some(asset => asset.kind === 'base64' && asset.bytes === wasm.length));
  assert.equal(report.groups.length, 4);
  assert.deepEqual(report.groups.find(group => group.decoded.bytes === wasmTwo.length)?.xorRange,
    [first, first + data.length, last, last + data.length]);
  const reader = (bytes, ...rest) => createPackedAssetReader(decoder, bytes.toString('base64'), ...rest);
  for (const group of report.groups) {
    assert.equal(group.codec, 'lzma');
    const compressed = await readFile(path.join(directory, `${group.decoded.sha256}-${group.encoder}.bin`));
    assert.equal(compressed[0], 3, 'The LZMA header must encode lc=3, lp=0 and pb=0.');
    const layout = group.assets.map(index => [['text', 'base64', 'wasm'].indexOf(report.assets[index].kind), report.assets[index].bytes]);
    const options = [layout, group.decoded.bytes, group.decoded.crc32, undefined, group.xorRange, group.shuffleRange, group.codeOffsets];
    assert.throws(() => reader(compressed.subarray(0, 12), ...options)(0), /Invalid packed/);
    assert.throws(() => reader(compressed.subarray(0, -3), ...options)(0), /Invalid packed/);
    const damaged = Buffer.from(compressed); damaged[0] = 255;
    assert.throws(() => reader(damaged, ...options)(0), /Invalid packed/);
    assert.throws(() => reader(compressed, layout, group.decoded.bytes, group.decoded.crc32 ^ 1, undefined, group.xorRange)(0), /Invalid packed/);
    if (group.xorRange) {
      const [start, end] = group.xorRange;
      assert.throws(() => reader(compressed, layout, group.decoded.bytes, group.decoded.crc32, undefined, [start, end - 1])(0), /Invalid packed/);
      assert.throws(() => reader(compressed, layout, group.decoded.bytes, group.decoded.crc32, undefined, [start, wasmTwo.length + 1])(0), /Invalid packed/);
      assert.throws(() => reader(compressed, layout, group.decoded.bytes, group.decoded.crc32, undefined, [start, end, start])(0), /Invalid packed/);
      assert.throws(() => reader(compressed, layout, group.decoded.bytes, group.decoded.crc32, undefined, [start, end, end - 1, end + 7])(0), /Invalid packed/);
    }
    assert.throws(() => reader(compressed, ...options)(-1), /Invalid packed/);
    const invalidLayout = layout.map(entry => [...entry]); invalidLayout[0][1]++;
    assert.throws(() => reader(compressed, invalidLayout, group.decoded.bytes, group.decoded.crc32)(0), /Invalid packed/);
    assert.throws(() => reader(compressed, invalidLayout, group.decoded.bytes + 1, group.decoded.crc32)(0), /Invalid packed/);
  }
  const customSection = Buffer.alloc(512 * 1024 + 1);
  seed = 12345;
  for (let index = 1; index < customSection.length; index++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    // The preceding byte's fourth context bit predicts part of the next byte.
    customSection[index] = (seed & 0xf0) | ((seed >>> 8) & 7) | ((customSection[index - 1] & 0x10) >>> 1);
  }
  const contextualWasm = Buffer.concat([wasm, Buffer.from([0, ...leb(customSection.length)]), customSection]);
  const { groups: [contextual] } = await packAssetGroups([{ kind: 2, bytes: contextualWasm }], directory);
  assert.equal(contextual.compressed[0], 4);
  const contextualUrl = reader(contextual.compressed, contextual.layout, contextual.size, contextual.checksum)(0);
  try { assert.deepEqual(Buffer.from(await (await fetch(contextualUrl)).arrayBuffer()), contextualWasm); }
  finally { URL.revokeObjectURL(contextualUrl); }

  const stylesheet = Buffer.from(Array.from({ length: 1500 }, (_, i) =>
    `.preview-item-${i}{padding:${i % 8}px;color:var(--filens-accent)}`).join('\n'));
  assert(stylesheet.length >= 64 * 1024 && stylesheet.length < 100_000);
  const styles = await packAssetGroups([{ kind: 0, bytes: stylesheet }, { kind: 0, bytes: Buffer.from(text) }], directory);
  assert.equal(styles.groups.length, 2);
  const [styleGroup] = styles.mapping[0];
  const { compressed, layout, size, checksum: styleChecksum } = styles.groups[styleGroup];
  assert.equal(reader(compressed, layout, size, styleChecksum)(0), stylesheet.toString());
  if (compressed[0] === 255) {
    assert.equal(compressed[1], 7);
    assert.equal(compressed.readUInt16LE(2), 1024);
  }
  const locale = JSON.stringify(['Précédent', 'Suivant', 'Ajuster la largeur']);
  const localized = await packPreviewAssets(`export const locale = JSON.parse(${JSON.stringify(locale)});
    export const text = ${JSON.stringify(text)}, wasm = () => ${JSON.stringify(wasmUrl)};`,
  { cacheDirectory: directory, threshold: 32, localeAssets: new Set([locale]) });
  assert.equal(localized.report.groups.length, 3);
  const localeGroup = localized.report.groups.find(group => group.encoder.includes('m640k'));
  assert.deepEqual(localeGroup?.assets, [0]);
  assert.equal(localeGroup.decoded.bytes, Buffer.byteLength(locale));
  console.log(JSON.stringify({ exactStringsAndWorkers: true, exactWasm: true, syntaxAndSurrogates: true,
    deterministicCache: true, deferredWasm: true, deferredWorkers: true,
    invalidInputsRejected: report.groups.length * 7 + report.groups.filter(group => group.xorRange).length * 4,
    isolatedWasmGroups: true, assets: report.assets.length }));
} finally { await rm(directory, { recursive: true }); }
