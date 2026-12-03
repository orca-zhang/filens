export class PdfRangeBytes {
  chunks = new Map();

  constructor(length, chunkSize) {
    this.length = length;
    this.chunkSize = chunkSize;
  }

  get byteLength() { return this.length; }

  static async read(reader, length, chunkSize, signal) {
    let staged = chunkSize ? new PdfRangeBytes(length, chunkSize) : undefined;
    let offset = 0;
    for (;;) {
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if (value.byteLength > length - offset) throw new Error('Invalid PDF byte range response length.');
      if (!value.byteLength) continue;
      const bytes = new Uint8Array(value);
      // Small documents use contiguous storage and can adopt an entire transferred range.
      if (!staged && bytes.length === length) staged = bytes;
      else if (chunkSize && offset % chunkSize === 0 && (bytes.length % chunkSize === 0 || offset + bytes.length === length)) {
        // Every byte of this transferred buffer belongs to a complete storage chunk.
        for (let start = 0; start < bytes.length; start += chunkSize) {
          staged.chunks.set((offset + start) / chunkSize, bytes.subarray(start, start + chunkSize));
        }
      } else (staged ??= new Uint8Array(length)).set(bytes, offset);
      offset += value.byteLength;
    }
    if (offset !== length) throw new Error('Invalid PDF byte range response length.');
    return staged ?? new Uint8Array(0);
  }

  commitRange(staged, begin) {
    const first = begin / this.chunkSize;
    for (const [index, bytes] of staged.chunks) {
      const chunk = this.chunks.get(first + index);
      // An earlier progressive read may already have exposed a view of this chunk.
      if (chunk) chunk.set(bytes);
      else this.chunks.set(first + index, bytes);
    }
  }

  set(source, start) {
    const { length, chunkSize, chunks } = this;
    let offset = 0;
    while (offset < source.length) {
      const index = Math.floor(start / chunkSize);
      const within = start % chunkSize;
      const size = Math.min(chunkSize, length - index * chunkSize);
      const count = Math.min(source.length - offset, size - within);
      if (count <= 0) throw new RangeError('PDF bytes exceed the declared file length.');
      let chunk = chunks.get(index);
      if (!chunk) {
        chunk = new Uint8Array(size);
        chunks.set(index, chunk);
      }
      chunk.set(source.subarray(offset, offset + count), within);
      start += count;
      offset += count;
    }
  }

  byteAt(position) {
    return this.chunks.get(Math.floor(position / this.chunkSize))[position % this.chunkSize];
  }

  slice(start, end) {
    return this.subarray(start, end, true);
  }

  subarray(start, end, copy = false) {
    const { chunkSize, chunks } = this;
    if (end <= start) return new Uint8Array(0);
    const first = Math.floor(start / chunkSize), last = Math.floor((end - 1) / chunkSize);
    if (first === last) {
      const chunk = chunks.get(first);
      const begin = start % chunkSize, limit = end - first * chunkSize;
      return copy ? chunk.slice(begin, limit) : chunk.subarray(begin, limit);
    }
    const bytes = new Uint8Array(end - start);
    let offset = 0;
    for (let index = first; index <= last; index++) {
      const base = index * chunkSize, chunk = chunks.get(index);
      const segment = chunk.subarray(Math.max(0, start - base), end - base);
      bytes.set(segment, offset);
      offset += segment.length;
    }
    return bytes;
  }
}
