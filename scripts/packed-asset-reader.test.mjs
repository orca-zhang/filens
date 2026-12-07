import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { runInNewContext } from 'node:vm';
import lzma from 'lzma';
import { createPackedAssetReader } from '../packages/preview/src/packed-assets.mjs';
import { deferredPreviewWorkers } from './preview-asset-packing.mjs';

test('inline workers keep their Blob URL through startup and release it on response, error or termination', () => {
  const plugin = deferredPreviewWorkers(), id = '/media-worker.ts?worker&inline';
  // The setup and lifecycle follow Vite 6's classic inline worker wrapper.
  const source = `const jsContent = restore();
    const blob = typeof self !== 'undefined' && self.Blob && new Blob([jsContent], {type:'text/javascript;charset=utf-8'});
    export default function WorkerWrapper(options) {
      let objURL;
      try {
        objURL = blob && (self.URL || self.webkitURL).createObjectURL(blob);
        if (!objURL) throw '';
        const worker = new Worker(objURL, {name:options?.name});
        worker.addEventListener('error', () => (self.URL || self.webkitURL).revokeObjectURL(objURL));
        return worker;
      } catch {
        return new Worker('data:text/javascript;charset=utf-8,' + encodeURIComponent(jsContent), {name:options?.name});
      } finally { objURL && (self.URL || self.webkitURL).revokeObjectURL(objURL); }
    }`;
  assert.equal(plugin.transform(source, '/ordinary.ts'), undefined);
  assert.throws(() => plugin.transform('changed wrapper', id), /Vite inline worker wrapper changed/);
  const transformed = plugin.transform(source, id).code.replace('export default ', '');
  for (const mode of ['blob', 'no-blob', 'blob-failure']) {
    let restores = 0, blobs = 0;
    const revoked = [];
    const self = { Blob: mode !== 'no-blob', URL: {
      createObjectURL: () => 'blob:worker', revokeObjectURL: url => revoked.push(url)
    } };
    const Wrapper = runInNewContext(transformed + '\nWorkerWrapper;', {
      self, restore: () => { restores++; return 'postMessage("中文")'; },
      Blob: class { constructor() { blobs++; } },
      Worker: class extends EventTarget {
        constructor(url, options) {
          if (mode === 'blob-failure' && url === 'blob:worker') throw new Error('Blob blocked');
          super();
          this.url = url; this.options = options;
        }
        terminate() { this.terminated = true; }
      }, Error
    });
    assert.equal(restores, 0); assert.equal(blobs, 0);
    for (const [index, event] of ['message', 'error', 'terminate'].entries()) {
      const worker = new Wrapper({ name: 'test' });
      assert.equal(restores, index + 1); assert.equal(worker.options.name, 'test');
      assert.equal(worker.url, mode === 'blob' ? 'blob:worker' :
        'data:text/javascript;charset=utf-8,' + encodeURIComponent('postMessage("中文")'));
      if (mode === 'blob') {
        assert.equal(revoked.length, index, 'The worker must still be able to open its script.');
        if (event === 'terminate') worker.terminate();
        else worker.dispatchEvent(new Event(event));
        assert.equal(revoked.length, index + 1);
      }
      worker.terminate();
      assert.equal(worker.terminated, true);
    }
    assert.equal(revoked.length, mode === 'no-blob' ? 0 : 3);
  }
});

test('fallback Base64 and sliced CRC preserve arbitrary bytes and reject corruption', async () => {
  const decoder = (await readFile(new URL('../packages/preview/vendor/lzma/decoder.wasm', import.meta.url))).toString('base64');
  const module = new WebAssembly.Module(Buffer.from(decoder, 'base64'));
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  const descriptor = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64');
  Object.defineProperty(Uint8Array, 'fromBase64', { configurable: true, value: undefined });
  try {
    // A 27,000-byte input leaves too little room in the first page for the decoder's probability table.
    for (const size of [1, 2, 7, 8, 9, 15, 16, 17, 255, 256, 257, 27000, 65539]) {
      const bytes = randomBytes(size), gzip = gzipSync(bytes);
      // Use zlib's gzip trailer as an independent CRC-32 reference.
      const checksum = gzip.readUInt32LE(gzip.length - 8);
      const compressed = await new Promise((resolve, reject) => lzma.compress(bytes, 1,
        (result, error) => error ? reject(error) : resolve(Buffer.from(result).toString('base64'))));
      const reader = createPackedAssetReader(decoder, compressed, [[1, size]], size, checksum);
      assert.equal(reader(0), bytes.toString('base64'), `size ${size}`);
      assert.equal(reader(0), bytes.toString('base64'), 'Cached reads must remain exact.');
      assert.throws(() => createPackedAssetReader(decoder, compressed, [[1, size]], size, checksum ^ 1)(0), /Invalid packed/);
    }
    const bytes = Buffer.from('123456789');
    const compressed = await new Promise((resolve, reject) => lzma.compress(bytes, 1,
      (result, error) => error ? reject(error) : resolve(Buffer.from(result).toString('base64'))));
    assert.equal(createPackedAssetReader(decoder, compressed, [[0, 9]], 9, 0xcbf43926)(0), '123456789');
    assert.throws(() => createPackedAssetReader(decoder, compressed, [[0, 0x7fffffff]], 0x7fffffff, 0)(0), /Invalid packed/);
  } finally {
    if (descriptor) Object.defineProperty(Uint8Array, 'fromBase64', descriptor);
    else delete Uint8Array.fromBase64;
  }
});

test('restores a PPMd group and verifies its framing, output length and checksum', async () => {
  const decoder = (await readFile(new URL('../packages/preview/vendor/lzma/decoder.wasm', import.meta.url))).toString('base64');
  // 7z-wasm PPMd order 6, 2 MiB model, over the CRC-32 reference string.
  const packed = Buffer.from('/wYACAAJAAAAAAAAAAAxBCsiDdKo65PCIpMA', 'base64');
  const checksum = 0xcbf43926;
  const read = (bytes, size = 9, crc = checksum) =>
    createPackedAssetReader(decoder, bytes.toString('base64'), [[0, size]], size, crc);
  const restored = read(packed);
  assert.equal(restored(0), '123456789');
  assert.equal(restored(0), '123456789');
  const largerModel = Buffer.from(packed);
  largerModel.writeUInt16LE(4096, 2);
  assert.equal(read(largerModel)(0), '123456789');
  assert.throws(() => read(packed.subarray(0, -1))(0), /Invalid packed/);
  assert.throws(() => read(Buffer.concat([packed, Buffer.from([0])]))(0), /Invalid packed/);
  assert.throws(() => read(packed, 8)(0), /Invalid packed/);
  assert.throws(() => read(packed, 9, checksum ^ 1)(0), /Invalid packed/);
  const oversizedModel = Buffer.from(packed);
  oversizedModel.writeUInt16LE(4097, 2);
  assert.throws(() => read(oversizedModel)(0), /Invalid packed/);
});

test('reverses byte shuffling before XOR on an odd-length WASM data range', async () => {
  const decoder = (await readFile(new URL('../packages/preview/vendor/lzma/decoder.wasm', import.meta.url))).toString('base64');
  const bytes = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 0, 10, 0, 1, 3, 9, 11, 16, 23, 31, 33, 43]);
  const xor = Buffer.from([1, 3, 9, 11, 17, 20, 22, 42, 59]);
  const shuffled = Buffer.from([xor[0], xor[2], xor[4], xor[6], xor[8], xor[1], xor[3], xor[5], xor[7]]);
  const payload = Buffer.concat([bytes.subarray(0, 11), shuffled]);
  const compressed = await new Promise((resolve, reject) => lzma.compress(payload, 1,
    (result, error) => error ? reject(error) : resolve(Buffer.from(result).toString('base64'))));
  const gzip = gzipSync(bytes);
  const read = ranges => createPackedAssetReader(decoder, compressed, [[2, bytes.length]], bytes.length,
    gzip.readUInt32LE(gzip.length - 8), undefined, [11, 20], ranges);
  const url = read([11, 20])(0);
  try {
    assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes);
  } finally { URL.revokeObjectURL(url); }
  assert.throws(() => read([11, 21])(0), /Invalid packed/);
  assert.throws(() => read([11, 20, 13, 20])(0), /Invalid packed/);
  assert.throws(() => read(undefined)(0), /Invalid packed/);
});

test('restores grouped WASM function bodies to their original order', async () => {
  const decoder = (await readFile(new URL('../packages/preview/vendor/lzma/decoder.wasm', import.meta.url))).toString('base64');
  function leb(value) {
    const bytes = [];
    while (value >= 128) { bytes.push((value & 127) | 128); value >>>= 7; }
    return Buffer.from([...bytes, value]);
  }
  const lengths = [130, 3, 300, 18, 4, 1024, 17];
  const bodies = lengths.map(length => {
    const bytes = Buffer.alloc(length, 1);
    bytes[0] = 0;
    bytes[length - 1] = 11;
    return bytes;
  });
  const headers = lengths.map(leb);
  const sectionSize = 1 + bodies.reduce((size, body, index) => size + body.length + headers[index].length, 0);
  const prefix = Buffer.concat([Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0,
    3, bodies.length + 1, bodies.length, ...bodies.map(() => 0), 10]), leb(sectionSize), Buffer.of(bodies.length)]);
  const wasm = Buffer.concat([prefix, ...bodies.flatMap((body, index) => [headers[index], body])]);
  assert(new WebAssembly.Module(wasm));
  // The table holds all length prefixes in source order before the eight body groups.
  const streams = [headers, [bodies[1], bodies[4]], [bodies[3], bodies[6]], [], [], [bodies[0]], [bodies[2]], [], [bodies[5]]];
  const offsets = [prefix.length];
  for (const stream of streams) offsets.push(offsets.at(-1) + stream.reduce((size, part) => size + part.length, 0));
  const payload = Buffer.concat([prefix, ...streams.flat()]);
  const compressed = await new Promise((resolve, reject) => lzma.compress(payload, 1,
    (result, error) => error ? reject(error) : resolve(Buffer.from(result).toString('base64'))));
  const gzip = gzipSync(wasm), checksum = gzip.readUInt32LE(gzip.length - 8);
  const read = (ranges, kind = 2) => createPackedAssetReader(decoder, compressed, [[kind, wasm.length]], wasm.length, checksum,
    undefined, null, null, ranges);
  const url = read(offsets)(0);
  try { assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), wasm); }
  finally { URL.revokeObjectURL(url); }
  assert.throws(() => read(offsets, 0)(0), /Invalid packed/);
  assert.throws(() => read([offsets[0], offsets[1] - 1, ...offsets.slice(2)])(0), /Invalid packed/);
  assert.throws(() => read([...offsets.slice(0, -1), wasm.length + 1])(0), /Invalid packed/);
  assert.throws(() => read(undefined)(0), /Invalid packed/);
});
