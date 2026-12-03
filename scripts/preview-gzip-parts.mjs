import assert from 'node:assert/strict';
import { constants } from 'node:zlib';
import zlibInflate from 'pako/lib/zlib/inflate.js';
import ZStream from 'pako/lib/zlib/zstream.js';

function lastDeflateBlock(deflate) {
  const stream = new ZStream();
  assert.equal(zlibInflate.inflateInit2(stream, -15), constants.Z_OK);
  stream.input = deflate;
  stream.avail_in = deflate.length;
  stream.output = new Uint8Array(64 * 1024);
  try {
    let start = 0;
    for (;;) {
      const previous = stream.next_in;
      stream.next_out = 0;
      stream.avail_out = stream.output.length;
      assert.equal(zlibInflate.inflate(stream, constants.Z_BLOCK), constants.Z_OK);
      // Z_BLOCK reports a boundary, the final-block flag and any unread bits.
      const flags = stream.data_type;
      if (flags & 128) {
        const end = stream.next_in * 8 - (flags & 63);
        assert(end > start, 'DEFLATE block position did not advance.');
        if (flags & 64) return { start, end };
        start = end;
      } else assert(stream.next_in > previous || stream.next_out > 0, 'DEFLATE input did not advance.');
    }
  } finally { zlibInflate.inflateEnd(stream); }
}

export function joinGzipParts(first, second, size, checksum) {
  for (const part of [first, second]) {
    assert(part.length > 18 && part.readUInt32LE(0) === 0x00088b1f, 'Expected a gzip header without optional fields.');
  }
  const deflate = first.subarray(10, -8);
  const { start, end } = lastDeflateBlock(deflate);
  assert.equal(Math.ceil(end / 8), deflate.length);
  // Clear BFINAL and add an empty stored block so the next stream starts on a byte boundary.
  const aligned = Buffer.alloc(Math.ceil((end + 3) / 8) + 4);
  deflate.copy(aligned);
  aligned[start >>> 3] &= ~(1 << (start & 7));
  if (end & 7) aligned[end >>> 3] &= (1 << (end & 7)) - 1;
  aligned.writeUInt16LE(0xffff, aligned.length - 2);
  const trailer = Buffer.alloc(8);
  trailer.writeUInt32LE(checksum, 0);
  trailer.writeUInt32LE(size >>> 0, 4);
  return Buffer.concat([first.subarray(0, 10), aligned, second.subarray(10, -8), trailer]);
}
