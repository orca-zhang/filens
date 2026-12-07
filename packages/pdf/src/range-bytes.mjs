export function clearPdfWorkerBytes(bytes) {
  if (bytes instanceof Uint8Array) bytes.fill(0);
  else bytes?.clear();
}

export class PdfDecodedBuffers {
  #buffers = new WeakSet();
  #refs = new Set();
  #registry = typeof WeakRef === 'function' && typeof FinalizationRegistry === 'function'
    ? new FinalizationRegistry(ref => this.#refs.delete(ref)) : undefined;
  #closed;

  constructor(closed = false) { this.#closed = closed; }

  add(bytes) {
    if (!bytes?.byteLength) return;
    // A substream can still use this backing buffer after its original view is collected.
    const buffer = bytes.buffer;
    if (this.#closed) new Uint8Array(buffer).fill(0);
    else if (this.#registry && !this.#buffers.has(buffer)) {
      this.#buffers.add(buffer);
      const ref = new WeakRef(buffer);
      this.#refs.add(ref);
      this.#registry.register(buffer, ref, ref);
    }
  }

  close() {
    this.#closed = true;
    for (const ref of this.#refs) {
      const buffer = ref.deref();
      if (buffer?.byteLength) new Uint8Array(buffer).fill(0);
      this.#registry.unregister(ref);
    }
    this.#refs.clear();
  }
}

export class PdfRangeBytes {
  chunks = new Map();
  #byteChunk;
  #byteChunkStart = 0;

  constructor(length, chunkSize) {
    this.length = length;
    this.chunkSize = chunkSize;
  }

  get byteLength() { return this.length; }

  static async read(reader, length, chunkSize, signal, sensitive) {
    let staged = chunkSize ? new PdfRangeBytes(length, chunkSize) : undefined;
    let bytes;
    let offset = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        bytes = value && new Uint8Array(value);
        signal?.throwIfAborted();
        if (done) break;
        if (bytes.length > length - offset) throw new Error('Invalid PDF byte range response length.');
        if (!bytes.length) continue;
        // Small documents use contiguous storage and can adopt an entire transferred range.
        if (!staged && bytes.length === length) staged = bytes;
        else if (chunkSize && offset % chunkSize === 0 && (bytes.length % chunkSize === 0 || offset + bytes.length === length)) {
          // Every byte of this transferred buffer belongs to a complete storage chunk.
          for (let start = 0; start < bytes.length; start += chunkSize) {
            staged.chunks.set((offset + start) / chunkSize, bytes.subarray(start, start + chunkSize));
          }
        } else {
          (staged ??= new Uint8Array(length)).set(bytes, offset);
          if (sensitive) bytes.fill(0);
        }
        offset += bytes.length;
        bytes = undefined;
      }
      if (offset !== length) throw new Error('Invalid PDF byte range response length.');
      return staged ?? new Uint8Array(0);
    } catch (error) {
      if (sensitive) {
        bytes?.fill(0);
        clearPdfWorkerBytes(staged);
      }
      throw error;
    }
  }

  commitRange(staged, begin, sensitive) {
    const first = begin / this.chunkSize;
    for (const [index, bytes] of staged.chunks) {
      const chunk = this.chunks.get(first + index);
      // An earlier progressive read may already have exposed a view of this chunk.
      if (chunk) {
        chunk.set(bytes);
        if (sensitive) bytes.fill(0);
      } else this.chunks.set(first + index, bytes);
    }
  }

  clear() {
    for (const bytes of this.chunks.values()) bytes.fill(0);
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
    let chunk = this.#byteChunk, offset = position - this.#byteChunkStart;
    if (!chunk || offset < 0 || offset >= this.chunkSize) {
      const index = Math.floor(position / this.chunkSize);
      this.#byteChunk = chunk = this.chunks.get(index);
      this.#byteChunkStart = index * this.chunkSize;
      offset = position - this.#byteChunkStart;
    }
    // Progressive writes and commits update an existing chunk in place.
    return chunk[offset];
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
    for (const part of this.views(start, end)) {
      bytes.set(part, offset);
      offset += part.length;
    }
    return bytes;
  }

  *views(start, end) {
    if (end <= start) return;
    const { chunkSize, chunks } = this;
    const first = Math.floor(start / chunkSize), last = Math.floor((end - 1) / chunkSize);
    for (let index = first; index <= last; index++) {
      const base = index * chunkSize, chunk = chunks.get(index);
      yield chunk.subarray(Math.max(0, start - base), end - base);
    }
  }
}

export class PdfContentBytes {
  length = 0;
  #parts = [];
  #current = { start: 0, end: 0 };

  constructor(decodedBuffers) { this.decodedBuffers = decodedBuffers; }

  get byteLength() { return this.length; }

  append(bytes) {
    if (!bytes.length) return;
    const start = this.length;
    this.length += bytes.length;
    this.#parts.push({ bytes, start, end: this.length });
  }

  clear() {
    for (const { bytes } of this.#parts) bytes.fill(0);
  }

  #find(position) {
    let low = 0, high = this.#parts.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (position < this.#parts[mid].end) high = mid;
      else low = mid + 1;
    }
    return low;
  }

  byteAt(position) {
    let part = this.#current;
    if (position >= part.end || position < part.start) {
      part = this.#current = this.#parts[this.#find(position)];
    }
    return part.bytes[position - part.start];
  }

  slice(start, end) {
    return this.subarray(start, end, true);
  }

  subarray(start, end, copy = false) {
    end = Math.min(end, this.length);
    if (end <= start) return new Uint8Array(0);
    const index = this.#find(start), part = this.#parts[index];
    if (end <= part.end) {
      const begin = start - part.start, limit = end - part.start;
      if (!copy) return part.bytes.subarray(begin, limit);
      const bytes = part.bytes.slice(begin, limit);
      this.decodedBuffers?.add(bytes);
      return bytes;
    }
    const bytes = new Uint8Array(end - start);
    let offset = 0;
    for (const part of this.views(start, end, index)) {
      bytes.set(part, offset);
      offset += part.length;
    }
    this.decodedBuffers?.add(bytes);
    return bytes;
  }

  *views(start, end, index = this.#find(start)) {
    end = Math.min(end, this.length);
    while (start < end) {
      const part = this.#parts[index++];
      yield part.bytes.subarray(start - part.start, end - part.start);
      start = part.end;
    }
  }
}
