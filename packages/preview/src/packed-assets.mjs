// The ABI is pinned to vendor/lzma/build-info.json. This reader contains no
// JavaScript evaluator: only static data is packed; ESM code stays ordinary JS.
export function createGroupedPackedAssetReader(createReader, decoderBase64, groups, mapping) {
  let decoderModule;
  const getDecoderModule = create => decoderModule ??= create();
  const readers = groups.map(([payload, layout, size, checksum, xorRange, shuffleRange, codeOffsets]) =>
    createReader(decoderBase64, payload, layout, size, checksum, getDecoderModule, xorRange, shuffleRange, codeOffsets));
  return index => {
    if (!Number.isInteger(index) || index < 0 || index >= mapping.length) throw new Error('Invalid packed preview assets.');
    const [group, local] = mapping[index];
    if (!Number.isInteger(group) || group < 0 || group >= readers.length) throw new Error('Invalid packed preview assets.');
    return readers[group](local);
  };
}

export function createPackedAssetReader(decoderBase64, packedBase64, layout, outputSize, checksum, getDecoderModule,
  xorRange, shuffleRange, codeOffsets) {
  let values;
  const fromBase64 = value => {
    if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(value);
    const binary = atob(value), bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  };
  const toBase64 = bytes => {
    if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
    const parts = [];
    for (let offset = 0; offset < bytes.length; offset += 32768) {
      parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 32768)));
    }
    return btoa(parts.join(''));
  };
  const invalid = () => { throw new Error('Invalid packed preview assets.'); };
  return index => {
    if (!Number.isInteger(index) || index < 0 || index >= (values?.length ?? layout.length)) invalid();
    if (!values) {
      const input = fromBase64(packedBase64);
      if (input.length < 13 || !Number.isSafeInteger(outputSize) || outputSize <= 0 || outputSize >= 0x80000000) invalid();
      let total = 0;
      for (const [kind, size] of layout) {
        if (![0, 1, 2].includes(kind) || !Number.isInteger(size) || size < 0) invalid();
        total += size;
      }
      if (total !== outputSize) invalid();
      for (const ranges of [xorRange, shuffleRange]) {
        if (ranges == null) continue;
        if (!Array.isArray(ranges) || !ranges.length || ranges.length % 2 || layout.length !== 1 || layout[0][0] !== 2) invalid();
        let last = 8;
        for (let index = 0; index < ranges.length; index += 2) {
          const start = ranges[index], end = ranges[index + 1];
          if (!Number.isInteger(start) || !Number.isInteger(end) || start < last || end > outputSize || end - start <= 4) invalid();
          last = end;
        }
      }
      if (codeOffsets != null) {
        if (!Array.isArray(codeOffsets) || codeOffsets.length !== 10 || layout.length !== 1 || layout[0][0] !== 2) invalid();
        let previous = 8;
        for (const offset of codeOffsets) {
          if (!Number.isInteger(offset) || offset < previous || offset > outputSize) invalid();
          previous = offset;
        }
        if (codeOffsets[0] === codeOffsets[1] || codeOffsets[1] === codeOffsets[9]) invalid();
      }
      const inputLength = input.length - 13;
      const module = getDecoderModule
        ? getDecoderModule(() => new WebAssembly.Module(fromBase64(decoderBase64)))
        : new WebAssembly.Module(fromBase64(decoderBase64));
      const { memory, __heap_base, decode } = new WebAssembly.Instance(module).exports;
      const pointer = __heap_base.value;
      const source = pointer + 17, output = source + inputLength;
      const end = output + outputSize;
      if (end >= 0x80000000) invalid();
      const pages = Math.ceil(end / 65536) - memory.buffer.byteLength / 65536;
      if (pages > 0) {
        try { memory.grow(pages); }
        catch { invalid(); }
      }
      const urls = [];
      try {
        const heap = new Uint8Array(memory.buffer);
        heap.set(input.subarray(0, 5), pointer + 12);
        heap.set(input.subarray(13), source);
        const code = decode(source, inputLength, pointer + 12, output, outputSize, pointer);
        const summary = new DataView(memory.buffer, pointer, 12);
        if (code !== 0 || summary.getUint32(0, true) !== inputLength || summary.getUint32(4, true) !== outputSize ||
            ![1, 4].includes(summary.getUint32(8, true))) invalid();
        const bytes = new Uint8Array(memory.buffer, output, outputSize);
        for (let index = 0; index < (shuffleRange?.length ?? 0); index += 2) {
          const start = shuffleRange[index], end = shuffleRange[index + 1];
          const part = bytes.slice(start, end);
          let even = 0, odd = Math.ceil(part.length / 2);
          for (let offset = start; offset < end; offset++) bytes[offset] = (offset - start) % 2 ? part[odd++] : part[even++];
        }
        for (let index = 0; index < (xorRange?.length ?? 0); index += 2) {
          const start = xorRange[index], end = xorRange[index + 1];
          for (let offset = start + 4; offset < end; offset++) bytes[offset] ^= bytes[offset - 4];
        }
        if (codeOffsets) {
          const start = codeOffsets[0], end = codeOffsets[9], headerSize = codeOffsets[1] - start;
          const packed = bytes.slice(start, end), cursors = codeOffsets.slice(1, -1);
          let header = 0, write = start;
          while (header < headerSize) {
            const begin = header;
            let length = 0, shift = 0, byte;
            do {
              if (header >= headerSize || shift > 28) invalid();
              byte = packed[header++];
              if (shift === 28 && byte > 15) invalid();
              length += (byte & 127) * 2 ** shift;
              shift += 7;
            } while (byte & 128);
            if (!length || write + header - begin + length > end) invalid();
            const bucket = Math.max(0, Math.min(7, 28 - Math.clz32(length)));
            const bodyStart = cursors[bucket], bodyEnd = bodyStart + length;
            if (bodyEnd > codeOffsets[bucket + 2]) invalid();
            bytes.set(packed.subarray(begin, header), write);
            write += header - begin;
            bytes.set(packed.subarray(bodyStart - start, bodyEnd - start), write);
            write += length;
            cursors[bucket] = bodyEnd;
          }
          if (write !== end || cursors.some((cursor, index) => cursor !== codeOffsets[index + 2])) invalid();
        }
        const table = new Uint32Array(8 * 256);
        for (let value = 0; value < 256; value++) {
          let entry = value;
          for (let bit = 0; bit < 8; bit++) entry = entry & 1 ? 0xedb88320 ^ (entry >>> 1) : entry >>> 1;
          table[value] = entry;
        }
        // Slice CRC-32 by eight bytes without relying on the host's byte order.
        for (let slice = 1; slice < 8; slice++) {
          for (let value = 0; value < 256; value++) {
            const entry = table[(slice - 1) * 256 + value];
            table[slice * 256 + value] = table[entry & 255] ^ (entry >>> 8);
          }
        }
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let crc = -1, position = 0;
        for (; position + 8 <= bytes.length; position += 8) {
          const first = crc ^ view.getUint32(position, true), second = view.getUint32(position + 4, true);
          crc = table[1792 + (first & 255)] ^ table[1536 + ((first >>> 8) & 255)] ^
            table[1280 + ((first >>> 16) & 255)] ^ table[1024 + (first >>> 24)] ^
            table[768 + (second & 255)] ^ table[512 + ((second >>> 8) & 255)] ^
            table[256 + ((second >>> 16) & 255)] ^ table[second >>> 24];
        }
        for (; position < bytes.length; position++) crc = table[(crc ^ bytes[position]) & 255] ^ (crc >>> 8);
        if (((crc ^ -1) >>> 0) !== checksum) invalid();
        const text = new TextDecoder('utf-8', { fatal: true }), result = [];
        let offset = 0;
        for (const [kind, size] of layout) {
          if (!Number.isInteger(size) || size < 0 || offset + size > bytes.length) invalid();
          const part = bytes.subarray(offset, offset + size);
          if (kind === 2) {
            const url = URL.createObjectURL(new Blob([part], { type: 'application/wasm' }));
            urls.push(url);
            result.push(url);
          } else if (kind === 1) result.push(toBase64(part));
          else if (kind === 0) result.push(text.decode(part));
          else invalid();
          offset += size;
        }
        if (offset !== bytes.length) invalid();
        values = result;
        // Blob snapshots and strings own the assets now; release the decoder,
        // solid output and encoded payload after this call returns.
        decoderBase64 = packedBase64 = '';
        layout = [];
      } catch (error) {
        for (const url of urls) URL.revokeObjectURL(url);
        throw error;
      }
    }
    return values[index];
  };
}
