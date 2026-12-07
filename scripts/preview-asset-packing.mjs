import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { gunzipSync, gzipSync, brotliCompressSync, deflateRawSync } from 'node:zlib';
import { transform } from 'esbuild';
import { minify } from 'terser';
import ts from 'typescript';
import { createPackedAssetReader, createGroupedPackedAssetReader } from '../packages/preview/src/packed-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const decoderDirectory = path.join(root, 'packages/preview/vendor/lzma');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const encoderProfile = '7z-wasm-1.2.0-lzma-bt4-d8m-lc3-lp0-pb0-fb128-mc128';
const largeWasmEncoderProfile = `${encoderProfile}-or-bt3-fb273-mc256-lc3lc4`;
const ppmdModels = [[6, 2], [7, 2], [10, 2], [7, 4], [11, 4], [6, 3.75]];
const textEncoderProfile = `${encoderProfile}-lc6-or-ppmd-${ppmdModels.map(([order, mib]) => `o${order}-m${mib}m`).join('_')}`;
const smallTextModels = [[7, 1], [10, 1.5]];
const smallTextEncoderProfile = `${encoderProfile}-or-ppmd-o7-m1m_o10-m1536k`;
const sharedTextModels = [[9, 1.8125], [10, 2.4375]];
const sharedTextEncoderProfile = `${encoderProfile}-or-ppmd-o9-m1856k_o10-m2496k`;
const localeModels = [[7, 0.625], [10, 0.875]];
const localeEncoderProfile = `${encoderProfile}-or-ppmd-o7-m640k_o10-m896k`;
const gzipIterations = 200;
const gzipAssetIterations = 100;
const dictionary = 8 * 1024 * 1024;

function encodeAssetGroup(encoder, input, { ppmdOrder = 0, ppmdMemoryMiB = 2, literalContextBits = 3,
  matchSearch = 'mf=bt4:fb=128:mc=128' } = {}) {
  const { FS } = encoder;
  FS.writeFile('/asset', input);
  try {
    const method = ppmdOrder ? `PPMd:o=${ppmdOrder}:mem=${ppmdMemoryMiB * 1024 * 1024}b`
      : `LZMA:a=1:d=${dictionary}b:lc=${literalContextBits}:lp=0:pb=0:${matchSearch}`;
    assert.equal(encoder.callMain(['a', '/asset.7z', '/asset', '-t7z', '-mhc=off', '-mmt=off', '-bd', '-bso0',
      `-m0=${method}`]), 0, 'Asset encoding failed.');
    const archive = Buffer.from(FS.readFile('/asset.7z'));
    // One file and a plain next header leave the compressed stream at byte 32.
    assert.equal(archive.subarray(0, 6).toString('hex'), '377abcaf271c');
    const end = 32 + Number(archive.readBigUInt64LE(12));
    assert(end > 32 && end < archive.length && archive[end] === 1, 'Unexpected 7-Zip asset stream.');
    const header = Buffer.alloc(13);
    if (ppmdOrder) {
      header[0] = 255;
      header[1] = ppmdOrder;
      header.writeUInt16LE(ppmdMemoryMiB * 1024, 2);
    } else {
      header[0] = literalContextBits; // lp=0, pb=0
      header.writeUInt32LE(dictionary, 1);
    }
    header.writeBigUInt64LE(BigInt(input.length), 5);
    return Buffer.concat([header, archive.subarray(32, end)]);
  } finally {
    FS.unlink('/asset');
    if (FS.analyzePath('/asset.7z').exists) FS.unlink('/asset.7z');
  }
}

function crc32(bytes) {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value;
  }
  let value = -1;
  for (const byte of bytes) value = table[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ -1) >>> 0;
}

function wasmU32(bytes, offset, end) {
  let value = 0;
  for (let shift = 0; offset < end && shift <= 28; shift += 7) {
    const byte = bytes[offset++];
    if (shift === 28 && byte > 15) return;
    value += (byte & 127) * 2 ** shift;
    if (!(byte & 128)) return { value, offset };
  }
}

function wasmSectionRange(bytes, section) {
  if (bytes.length < 8 || bytes.readUInt32LE(0) !== 0x6d736100 || bytes.readUInt32LE(4) !== 1) return;
  for (let offset = 8; offset < bytes.length;) {
    const id = bytes[offset++];
    const size = wasmU32(bytes, offset, bytes.length);
    if (!size) return;
    const end = size.offset + size.value;
    if (end > bytes.length) return;
    if (id === section) return [size.offset, end];
    offset = end;
  }
}

function wasmCodeGroups(bytes) {
  const section = wasmSectionRange(bytes, 10);
  if (!section) return;
  const [start, end] = section, count = wasmU32(bytes, start, end);
  if (!count || !count.value || count.value > (end - count.offset) / 2) return;
  const headers = [], buckets = Array.from({ length: 8 }, () => []);
  let offset = count.offset;
  for (let i = 0; i < count.value; i++) {
    const length = wasmU32(bytes, offset, end);
    if (!length?.value || length.offset + length.value > end) return;
    headers.push(bytes.subarray(offset, length.offset));
    offset = length.offset + length.value;
    // Body lengths select power-of-two buckets, starting with lengths under 16 bytes.
    const bucket = Math.max(0, Math.min(7, 28 - Math.clz32(length.value)));
    buckets[bucket].push(bytes.subarray(length.offset, offset));
  }
  if (offset !== end) return;
  const streams = [headers, ...buckets], offsets = [count.offset];
  for (const stream of streams) offsets.push(offsets.at(-1) + stream.reduce((size, part) => size + part.length, 0));
  return { streams, offsets };
}

function xorWasmData(bytes, start, end) {
  // Walk backwards so the preceding word still holds its original bytes.
  for (let offset = end - 1; offset >= start + 4; offset--) bytes[offset] ^= bytes[offset - 4];
}

function splitEvenBytes(bytes, start, end) {
  const source = Buffer.from(bytes.subarray(start, end));
  let even = start, odd = start + Math.ceil(source.length / 2);
  for (let index = 0; index < source.length; index++) bytes[index % 2 ? odd++ : even++] = source[index];
}

function wasmShuffleRanges(bytes, segments) {
  const ranges = [];
  for (let index = 0; index < segments.length; index += 2) {
    const start = segments[index], end = segments[index + 1];
    const part = Buffer.from(bytes.subarray(start, end));
    xorWasmData(part, 0, part.length);
    const xorSize = deflateRawSync(part, { level: 1 }).length;
    splitEvenBytes(part, 0, part.length);
    if (deflateRawSync(part, { level: 1 }).length < xorSize) ranges.push(start, end);
  }
  return ranges;
}

function wasmXorSegments(bytes, [start, end]) {
  let offset = start;
  const integer = () => {
    let value = 0;
    for (let shift = 0; offset < end && shift <= 28; shift += 7) {
      const byte = bytes[offset++];
      value += (byte & 127) * 2 ** shift;
      if (!(byte & 128)) return value;
    }
    return -1;
  };
  const count = integer(), ranges = [];
  if (count <= 0 || count > end - offset) return ranges;
  const estimate = chunk => deflateRawSync(chunk, { level: 1 }).length;
  for (let index = 0; index < count; index++) {
    const mode = integer();
    if (mode < 0 || mode > 2 || (mode === 2 && integer() < 0)) return [];
    if (mode !== 1) {
      // Only the offset expressions used by the bundled modules need a probe.
      const operator = bytes[offset++];
      if ((operator !== 0x41 && operator !== 0x23) || integer() < 0 || bytes[offset++] !== 0x0b) return [];
    }
    const size = integer(), next = offset + size;
    if (size < 0 || next > end) return [];
    if (size >= 512) {
      const original = bytes.subarray(offset, next), filtered = Buffer.from(original);
      xorWasmData(filtered, 0, size);
      if (estimate(original) - estimate(filtered) >= 512) ranges.push(offset, next);
    }
    offset = next;
  }
  return offset === end ? ranges : [];
}

export async function packAssetGroups(assets, cacheDirectory = path.join(root, 'node_modules/.cache/filens-assets')) {
  const groups = [], mapping = [], indices = new Map(assets.map((asset, index) => [asset, index]));
  let encoder;
  // Large resources and each WASM file get independent dictionaries so using
  // one worker or engine does not restore code for unrelated formats.
  const large = asset => asset.kind !== 2 && asset.bytes.length >= (asset.kind === 0 ? 64 * 1024 : 100_000);
  const wasm = assets.filter(asset => asset.kind === 2);
  const locales = assets.filter(asset => asset.locale).sort((left, right) => right.bytes.compare(left.bytes));
  for (const members of [assets.filter(asset => asset.kind !== 2 && !asset.locale && !large(asset)), locales,
    ...assets.filter(asset => !asset.locale && large(asset)).map(asset => [asset]), ...wasm.map(asset => [asset])].filter(group => group.length)) {
    const input = Buffer.concat(members.map(asset => asset.bytes)), checksum = crc32(input), key = sha(input);
    // Independent startup text can use a smaller model than large worker sources.
    const separateText = members.length === 1 && members[0].kind === 0 && large(members[0]);
    const models = members === locales ? localeModels : separateText ? input.length < 100_000 ? smallTextModels : ppmdModels
      : members.length > 1 && input.length >= 128 * 1024 ? sharedTextModels : undefined;
    const tryLongerWasmMatches = members[0].kind === 2 && input.length >= 512 * 1024;
    const tryFiveContexts = tryLongerWasmMatches && input.length < 1024 * 1024;
    let profile = models === localeModels ? localeEncoderProfile : models === smallTextModels ? smallTextEncoderProfile
      : models === sharedTextModels ? sharedTextEncoderProfile
      : models ? textEncoderProfile : tryLongerWasmMatches ? `${largeWasmEncoderProfile}${tryFiveContexts ? '-lc5' : ''}` : encoderProfile;
    let compressed = await compress(input, key, profile, models, tryLongerWasmMatches);
    let xorRange, shuffleRange, codeOffsets;
    const data = members[0].kind === 2 ? wasmSectionRange(input, 11) : undefined;
    if (data && data[1] - data[0] > 4) {
      const segments = wasmXorSegments(input, data);
      const candidates = [[data, `${profile}-wasm-data-xor4`]];
      if (segments.length) candidates.push([segments, `${profile}-wasm-segment-xor4-${sha(JSON.stringify(segments))}`]);
      for (const [ranges, filteredProfile] of candidates) {
        const filtered = await compress(input, key, filteredProfile, undefined, tryLongerWasmMatches, ranges);
        if (filtered.length + JSON.stringify(ranges).length < compressed.length + (xorRange ? JSON.stringify(xorRange).length : 0)) {
          compressed = filtered;
          profile = filteredProfile;
          xorRange = ranges;
        }
      }
      const shuffled = tryLongerWasmMatches && wasmShuffleRanges(input, segments);
      if (shuffled?.length) {
        const filteredProfile = `${largeWasmEncoderProfile}${tryFiveContexts ? '-lc5' : ''}-lc6-bt4-wasm-xor-even-${sha(JSON.stringify([segments, shuffled]))}`;
        const filtered = await compress(input, key, filteredProfile, undefined, true, segments, shuffled);
        if (filtered.length + JSON.stringify([segments, shuffled]).length < compressed.length + JSON.stringify(xorRange ?? []).length) {
          compressed = filtered;
          profile = filteredProfile;
          xorRange = segments;
          shuffleRange = shuffled;
        }
      }
    }
    const code = tryLongerWasmMatches && wasmCodeGroups(input);
    if (code) {
      const filteredProfile = `${largeWasmEncoderProfile}-code-size-buckets-v1-${sha(profile)}`;
      const filtered = await compress(input, key, filteredProfile, undefined, true, xorRange, shuffleRange, code);
      if (filtered.length + JSON.stringify(code.offsets).length < compressed.length) {
        compressed = filtered;
        profile = filteredProfile;
        codeOffsets = code.offsets;
      }
    }
    const assetIndices = members.map(asset => indices.get(asset));
    groups.push({ compressed, layout: members.map(asset => [asset.kind, asset.bytes.length]),
      size: input.length, checksum, sha256: key, assets: assetIndices, profile, xorRange, shuffleRange, codeOffsets });
  }
  // Smaller groups first improve gzip framing around the larger Base64 literals.
  groups.sort((left, right) => left.compressed.length - right.compressed.length);
  groups.forEach((group, index) => group.assets.forEach((asset, local) => { mapping[asset] = [index, local]; }));
  return { groups, mapping };

  async function compress(input, key, profile, models, tryLongerWasmMatches, xorRange, shuffleRange, code) {
    const cache = path.join(cacheDirectory, `${key}-${profile}.bin`);
    try { return await readFile(cache); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (!encoder) {
      const { default: createEncoder } = await import('7z-wasm');
      encoder = await createEncoder({ print: () => {} });
    }
    if (xorRange || code) input = Buffer.from(input);
    if (xorRange) {
      for (let index = 0; index < xorRange.length; index += 2) xorWasmData(input, xorRange[index], xorRange[index + 1]);
    }
    if (shuffleRange) {
      for (let index = 0; index < shuffleRange.length; index += 2) splitEvenBytes(input, shuffleRange[index], shuffleRange[index + 1]);
    }
    if (code) {
      let offset = code.offsets[0];
      for (const stream of code.streams) for (const part of stream) {
        part.copy(input, offset);
        offset += part.length;
      }
    }
    let compressed = encodeAssetGroup(encoder, input);
    if (models === ppmdModels) {
      const candidate = encodeAssetGroup(encoder, input, { literalContextBits: 6 });
      if (candidate.length < compressed.length) compressed = candidate;
    }
    if (tryLongerWasmMatches) {
      const contexts = input.length < 1024 * 1024 ? [3, 4, 5] : [3, 4];
      if (shuffleRange || code) contexts.push(6);
      for (const literalContextBits of contexts) {
        const candidate = encodeAssetGroup(encoder, input, { literalContextBits, matchSearch: 'mf=bt3:fb=273:mc=256' });
        if (candidate.length < compressed.length) compressed = candidate;
      }
      if (shuffleRange || code) {
        const candidate = encodeAssetGroup(encoder, input, { literalContextBits: 6, matchSearch: 'mf=bt4:fb=273:mc=256' });
        if (candidate.length < compressed.length) compressed = candidate;
      }
    }
    for (const [ppmdOrder, ppmdMemoryMiB] of models ?? []) {
      const ppmd = encodeAssetGroup(encoder, input, { ppmdOrder, ppmdMemoryMiB });
      if (ppmd.length < compressed.length) compressed = ppmd;
    }
    await mkdir(cacheDirectory, { recursive: true });
    await writeFile(cache, compressed);
    return compressed;
  }
}

/** @returns {import('vite').Plugin} */
export function deferredPreviewWorkers() {
  return {
    name: 'filens-deferred-inline-workers', enforce: 'post', apply: 'build',
    transform(code, id) {
      if (!/[?&]worker(?:&|$)/.test(id) || !/[?&]inline(?:&|$)/.test(id)) return;
      // Keep the source and Blob lazy. WebKit may load the worker after construction returns.
      const signature = 'export default function WorkerWrapper(options) {';
      const sourceEnd = code.indexOf('\n');
      assert(code.startsWith('const jsContent = ') && sourceEnd > 0 && code.includes(signature)
        && code.includes('new Worker(objURL, {') && code.includes('objURL && (self.URL || self.webkitURL).revokeObjectURL(objURL);'),
        'Vite inline worker wrapper changed; check deferred worker initialization.');
      return {
        code: `${signature}
          ${code.slice(0, sourceEnd)}
          let url;
          const release = () => {
            if (!url) return;
            (self.URL || self.webkitURL).revokeObjectURL(url);
            url = undefined;
          };
          try {
            if (typeof self !== 'undefined' && self.Blob) {
              url = (self.URL || self.webkitURL).createObjectURL(new Blob([jsContent], { type: 'text/javascript;charset=utf-8' }));
            }
            if (!url) throw new Error('Blob workers are unavailable.');
            const worker = new Worker(url, { name: options?.name });
            worker.addEventListener('message', release, { once: true });
            worker.addEventListener('error', release, { once: true });
            const terminate = worker.terminate.bind(worker);
            worker.terminate = () => { release(); terminate(); };
            return worker;
          } catch {
            release();
            return new Worker('data:text/javascript;charset=utf-8,' + encodeURIComponent(jsContent), { name: options?.name });
          }
        }`,
        map: { mappings: '' }
      };
    }
  };
}

export function packedGroupArguments(group) {
  const { compressed, layout, size, checksum, xorRange, shuffleRange, codeOffsets } = group;
  const args = [compressed.toString('base64'), layout, size, checksum];
  if (xorRange || shuffleRange || codeOffsets) args.push(xorRange ?? null);
  if (shuffleRange || codeOffsets) args.push(shuffleRange ?? null);
  if (codeOffsets) args.push(codeOffsets);
  return args;
}

export async function packPreviewAssets(code, { cacheDirectory = path.join(root, 'node_modules/.cache/filens-assets'), threshold = 208, localeAssets } = {}) {
  const ast = ts.createSourceFile('filens.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const assets = [], edits = [], byHash = new Map();
  const helper = '__filensPackedAsset';
  const wasmDataPrefix = 'data:application/wasm;base64,';
  assert(!code.includes(helper), 'Packed asset helper collides with runtime code.');
  function visit(node) {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text.length > threshold) {
      const original = node.text;
      let kind = 0;
      let prefix = '';
      // Names, static module specifiers and tagged templates require syntax,
      // rather than an ordinary string value expression.
      if (node.parent.name === node || ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent) ||
          ts.isTaggedTemplateExpression(node.parent)) return;
      let bytes = Buffer.from(original);
      // Keep lone UTF-16 surrogates in their original JS literal.
      if (bytes.toString('utf8') !== original) return;
      if (kind === 0 && original.startsWith('data:application/wasm+gzip;base64,')) {
        kind = 2;
        bytes = gunzipSync(Buffer.from(original.slice(original.indexOf(',') + 1), 'base64'));
      } else if (original.startsWith(wasmDataPrefix) || /^[A-Za-z0-9+/=]{100000,}$/.test(original)) {
        const data = original.startsWith(wasmDataPrefix) ? original.slice(wasmDataPrefix.length) : original;
        const decoded = Buffer.from(data, 'base64');
        if (decoded.toString('base64') === data) {
          kind = 1;
          bytes = decoded;
          prefix = original.slice(0, original.length - data.length);
        }
      }
      const key = `${kind}:${sha(bytes)}`;
      let index = byHash.get(key);
      if (index === undefined) {
        index = assets.length;
        assets.push({ kind, bytes, locale: kind === 0 && localeAssets?.has(original), original: original.slice(prefix.length) });
        byHash.set(key, index);
      }
      const read = `${helper}(${index})`;
      edits.push([node.getStart(ast), node.end, prefix ? `(${JSON.stringify(prefix)}+${read})` : read]);
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert(assets.some(asset => asset.kind === 2), 'Merged preview has no embedded WASM to pack.');
  let stripped = code;
  for (const [start, end, replacement] of edits.sort((a, b) => b[0] - a[0])) {
    stripped = stripped.slice(0, start) + replacement + stripped.slice(end);
  }
  const input = Buffer.concat(assets.map(asset => asset.bytes));
  const checksum = crc32(input), key = sha(input);
  const { groups, mapping } = await packAssetGroups(assets, cacheDirectory);
  const groupArguments = groups.map(packedGroupArguments);
  const compressed = Buffer.concat(groups.map(group => group.compressed));
  const [decoder, buildInfo] = await Promise.all([
    readFile(path.join(decoderDirectory, 'decoder.wasm')),
    readFile(path.join(decoderDirectory, 'build-info.json'), 'utf8')
  ]);
  const decoderSha256 = JSON.parse(buildInfo).decoder.sha256;
  assert.equal(sha(decoder), decoderSha256, 'Packed preview decoder differs from the pinned build.');
  // Verify the same decoder that browsers run, including every byte of every
  // original worker/string and the uncompressed WASM, before writing output.
  const reader = createGroupedPackedAssetReader(createPackedAssetReader, decoder.toString('base64'), groupArguments, mapping);
  const urls = [];
  try {
    for (const [index, asset] of assets.entries()) {
      const result = reader(index);
      if (asset.kind === 2) {
        urls.push(result);
        assert.deepEqual(Buffer.from(await (await fetch(result)).arrayBuffer()), asset.bytes);
      } else assert.equal(result, asset.original);
    }
  } finally { for (const url of urls) URL.revokeObjectURL(url); }
  // Simple inlining and separate statements compress better in the delivered bundle.
  const minified = await minify(stripped, {
    ecma: 2020, module: true, compress: { passes: 3, inline: 1, sequences: false }, mangle: true,
    format: { ascii_only: true, comments: /@license|@preserve|^!/ }
  });
  const bootstrap = await transform(`const ${helper}=(${createGroupedPackedAssetReader.toString()})(${createPackedAssetReader.toString()},${JSON.stringify(decoder.toString('base64'))},${JSON.stringify(groupArguments)},${JSON.stringify(mapping)});`, {
    loader: 'js', target: 'es2020', minify: true, legalComments: 'none'
  });
  // Vite 5's asset scanner can mistake later code in a heavily minified bundle
  // for a comment. Put static sidecar URLs first so consumer builds copy them.
  // Keep resolution lazy: ordinary documents also work from blob-based HTML.
  const sidecars = [];
  assert(!code.includes('__filensSidecarUrl'), 'Sidecar URL helper collides with runtime code.');
  const body = minified.code.replace(/new URL\((['"])(?:\.\/)?(archive\/7zz\.wasm|assets\/archive-worker-[^'"]+\.js|xlsx\/pcre2\.wasm|media\/motion-photo\.js)\1,\s*import\.meta\.url\)\.href/g,
    (_match, _quote, file) => {
      const name = `__filensSidecarUrl${sidecars.length}`;
      sidecars.push(`const ${name}=()=>new URL(${JSON.stringify(`./${file}`)},import.meta.url).href;`);
      return `${name}()`;
    });
  const prefix = sidecars.join('') + bootstrap.code;
  const packed = prefix + body;
  return {
    code: packed,
    bootstrapBytes: Buffer.byteLength(prefix),
    report: {
      format: 'static-asset-groups-v3', encoder: encoderProfile, sourceSha256: sha(code), outputSha256: sha(packed),
      decoder: { bytes: decoder.length, sha256: decoderSha256 },
      compressed: { bytes: compressed.length, sha256: sha(compressed) },
      groups: groups.map(group => ({ assets: group.assets, encoder: group.profile, codec: group.compressed[0] === 255 ? 'ppmd' : 'lzma',
        ...(group.xorRange ? { xorRange: group.xorRange } : {}),
        ...(group.shuffleRange ? { shuffleRange: group.shuffleRange } : {}),
        ...(group.codeOffsets ? { codeOffsets: group.codeOffsets } : {}),
        decoded: { bytes: group.size, sha256: group.sha256, crc32: group.checksum },
        compressed: { bytes: group.compressed.length, sha256: sha(group.compressed) } })),
      decoded: { bytes: input.length, sha256: key, crc32: checksum },
      assets: assets.map(asset => ({ kind: ['text', 'base64', 'wasm'][asset.kind], bytes: asset.bytes.length, sha256: sha(asset.bytes) })),
      before: { raw: Buffer.byteLength(code), gzip: gzipSync(code, { level: 9 }).length, brotli: brotliCompressSync(code).length },
      after: { raw: Buffer.byteLength(packed), gzip: gzipSync(packed, { level: 9 }).length, brotli: brotliCompressSync(packed).length },
      verified: { exactAssets: true, checksummed: true, synchronousEsm: true }
    }
  };
}

export function packedPreviewAssets(localeAssets) {
  return {
    name: 'filens-packed-preview-assets',
    generateBundle: { order: 'post', async handler(_options, bundle) {
      const entry = Object.values(bundle).find(item => item.type === 'chunk' && item.isEntry);
      assert(entry, 'Merged preview entry is missing.');
      const packed = await packPreviewAssets(entry.code, { localeAssets });
      entry.code = packed.code;
      const bytes = Buffer.from(packed.code);
      // Isolate the build codec's Emscripten globals and CPU work from Vite.
      const gzip = await new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./preview-gzip-worker.mjs', import.meta.url));
        let settled = false;
        worker.once('message', async message => {
          settled = true;
          await worker.terminate();
          if (message.error) reject(new Error(message.error));
          else resolve(Buffer.from(message.bytes));
        });
        worker.once('error', reject);
        worker.once('exit', code => { if (!settled) reject(new Error(`Preview gzip worker exited with ${code}.`)); });
        worker.postMessage({ bytes, bootstrapBytes: packed.bootstrapBytes, iterations: gzipIterations,
          assetIterations: gzipAssetIterations, checksum: crc32(bytes) });
      });
      const brotli = brotliCompressSync(bytes);
      // These exact deployable bytes, rather than an estimated zlib size, are
      // the compressed distribution. A server serves them with Content-Encoding.
      assert(gzip.length <= 4_000_000, `Merged preview gzip ${gzip.length} exceeds 4 MB.`);
      assert(brotli.length <= 4_000_000, `Merged preview Brotli ${brotli.length} exceeds 4 MB.`);
      assert.deepEqual(gunzipSync(gzip), bytes);
      packed.report.delivery = {
        gzip: { bytes: gzip.length, sha256: sha(gzip),
          encoder: `Zopfli ${gzipAssetIterations} asset and ${gzipIterations} runtime iterations, joined DEFLATE blocks` },
        brotli: { bytes: brotli.length, sha256: sha(brotli), encoder: 'Brotli quality 11' },
        limit: 4_000_000
      };
      this.emitFile({ type: 'asset', fileName: 'filens.js.gz', source: gzip });
      this.emitFile({ type: 'asset', fileName: 'filens.js.br', source: brotli });
      this.emitFile({ type: 'asset', fileName: 'asset-packing.json', source: JSON.stringify(packed.report, null, 2) + '\n' });
      console.log(`Packed preview gzip: ${packed.report.before.gzip} -> ${gzip.length} bytes (zlib: ${packed.report.after.gzip})`);
    } }
  };
}
