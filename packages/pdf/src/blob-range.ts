import type { PDFDataRangeTransport } from 'pdfjs-dist';

export const PDF_RANGE_CHUNK_BYTES = 64 * 1024;
const MAX_BLOB_SLICE_BYTES = 1024 * 1024;
const BASE64_INDEX_BLOCK_CHARS = 64 * 1024;
const BASE64_DIGIT = 1, BASE64_WHITESPACE = 2, BASE64_PADDING = 3;
const base64Array = Uint8Array as Uint8ArrayConstructor & { fromBase64?(value: string): Uint8Array<ArrayBuffer> };
const base64Prototype = Uint8Array.prototype as Uint8Array & { setFromBase64?(value: string): { written: number } };
const base64Kinds = new Uint8Array(128);
const hexDigits = new Int8Array(128).fill(-1);
for (const digit of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/') {
  base64Kinds[digit.charCodeAt(0)] = BASE64_DIGIT;
}
for (const whitespace of '\t\n\f\r ') base64Kinds[whitespace.charCodeAt(0)] = BASE64_WHITESPACE;
base64Kinds['='.charCodeAt(0)] = BASE64_PADDING;
for (const [digit, character] of [...'0123456789abcdef'].entries()) {
  hexDigits[character.charCodeAt(0)] = hexDigits[character.toUpperCase().charCodeAt(0)] = digit;
}

interface Base64RangeSource {
  size: number;
  decodeRange(begin: number, end: number): ArrayBuffer;
}

interface BlobUrlRangeSource {
  size: number;
  fetchRange(begin: number, end: number, signal: AbortSignal): Promise<ArrayBuffer>;
}

export function createPdfBlobRange(RangeTransport: typeof PDFDataRangeTransport,
  source: Pick<Blob, 'size' | 'slice'> | Base64RangeSource | BlobUrlRangeSource,
  signal: AbortSignal, onError: (error: Error) => void, sensitive = false) {
  const transport = new RangeTransport(source.size, null, true);
  const discard = (bytes?: ArrayBuffer) => {
    if (sensitive && bytes?.byteLength) new Uint8Array(bytes).fill(0);
  };
  const readers = new Set<() => void>();
  let stopped = false;
  const abort = () => {
    stopped = true;
    signal.removeEventListener('abort', abort);
    for (const cancel of readers) cancel();
  };
  const fail = (reason: unknown, reject?: (error: Error) => void) => {
    if (stopped) return;
    const error = reason instanceof Error ? reason : new Error(reason instanceof DOMException ? reason.message : String(reason));
    if (reject) {
      reject(error);
      return;
    }
    // The legacy push transport has no way to report an individual range failure.
    abort();
    onError(error);
  };

  function validateRange(begin: number, end: number) {
    if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end <= begin || end > source.size) {
      throw new Error('Invalid byte range for the selected PDF.');
    }
  }

  function readSlice(begin: number, end: number, complete: (bytes?: ArrayBuffer) => void, reject?: (error: Error) => void) {
    if ('decodeRange' in source) {
      const cancel = () => { if (readers.delete(cancel)) complete(); };
      readers.add(cancel);
      queueMicrotask(() => {
        if (!readers.delete(cancel)) return;
        let bytes: ArrayBuffer;
        try {
          bytes = source.decodeRange(begin, end);
          if (bytes.byteLength !== end - begin) {
            discard(bytes);
            throw new Error('Could not decode the requested bytes from the selected PDF.');
          }
        } catch (error) { fail(error, reject); return; }
        complete(bytes);
      });
      return cancel;
    }
    if ('fetchRange' in source) {
      const controller = new AbortController();
      const cancel = () => {
        if (!readers.delete(cancel)) return;
        controller.abort();
        complete();
      };
      readers.add(cancel);
      void source.fetchRange(begin, end, controller.signal).then(bytes => {
        const deliver = readers.delete(cancel);
        if (deliver && bytes.byteLength === end - begin) complete(bytes);
        else {
          discard(bytes);
          if (deliver) fail(new Error('Could not read the requested bytes from the PDF Blob URL.'), reject);
        }
      }, error => { if (readers.delete(cancel)) fail(error, reject); });
      return cancel;
    }
    const reader = new FileReader();
    const forget = () => {
      reader.onload = reader.onerror = null;
      return readers.delete(cancel);
    };
    const cancel = () => {
      if (!forget()) return;
      if (reader.result instanceof ArrayBuffer) discard(reader.result);
      reader.abort();
      complete();
    };
    const failed = (reason: unknown) => {
      if (forget()) fail(reason, reject);
    };
    readers.add(cancel);
    reader.onload = () => {
      if (!(reader.result instanceof ArrayBuffer) || reader.result.byteLength !== end - begin) {
        if (reader.result instanceof ArrayBuffer) discard(reader.result);
        failed(new Error('Could not read the requested bytes from the selected PDF.'));
      } else if (forget()) {
        complete(reader.result);
      }
    };
    reader.onerror = () => failed(reader.error ?? new Error('Could not read the selected PDF.'));
    try { reader.readAsArrayBuffer(source.slice(begin, end)); }
    catch (error) { failed(error); }
    return cancel;
  }

  transport.abort = abort;
  // Preserve the single-buffer contract for callers of the upstream range transport.
  transport.requestDataRange = (begin, end) => {
    if (stopped) return;
    try {
      validateRange(begin, end);
      readSlice(begin, end, bytes => {
        if (!bytes) return;
        try { transport.onDataRange(begin, new Uint8Array(bytes)); }
        catch (error) { fail(error); }
      });
    } catch (error) { fail(error); }
  };

  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });

  return Object.assign(transport, {
    openBlobRange(begin: number, end: number) {
      validateRange(begin, end);
      let offset = begin, cancelled = false;
      let cancelRead: (() => void) | undefined;
      return {
        async read(): Promise<ReadableStreamReadResult<ArrayBuffer>> {
          if (stopped || cancelled || offset === end) return { value: undefined, done: true };
          const next = Math.min(end, offset + MAX_BLOB_SLICE_BYTES);
          const value = await new Promise<ArrayBuffer | undefined>((resolve, reject) => {
            cancelRead = readSlice(offset, next, resolve, reject);
          }).finally(() => { cancelRead = undefined; });
          if (stopped || cancelled || !value) {
            discard(value);
            return { value: undefined, done: true };
          }
          offset = next;
          return { value, done: false };
        },
        cancel() {
          cancelled = true;
          cancelRead?.();
        }
      };
    }
  });
}

function blobResponseRange(response: Response) {
  const encoding = response.headers.get('Content-Encoding');
  if (response.status !== 206 || (encoding && encoding.toLowerCase() !== 'identity')) return;
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(response.headers.get('Content-Range') ?? '');
  if (!match) return;
  const first = Number(match[1]), last = Number(match[2]), total = Number(match[3]);
  const length = response.headers.get('Content-Length');
  if (Number.isSafeInteger(total) && first <= last && last < total && (length === null || Number(length) === last - first + 1)) {
    return { first, last, total };
  }
}

async function blobUrlPdfRangeSource(url: string, signal: AbortSignal): Promise<BlobUrlRangeSource | undefined> {
  const response = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal }).catch(() => undefined);
  const range = response && blobResponseRange(response);
  await response?.body?.cancel().catch(() => {});
  signal.throwIfAborted();
  if (!range || range.first !== 0 || range.last !== 0 || range.total <= 2 * PDF_RANGE_CHUNK_BYTES) return;
  const size = range.total;
  return {
    size,
    async fetchRange(begin, end, signal) {
      const response = await fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` }, signal });
      const bounds = blobResponseRange(response);
      if (bounds?.first !== begin || bounds.last !== end - 1 || bounds.total !== size) {
        await response.body?.cancel().catch(() => {});
        throw new Error('The byte range response does not match the PDF Blob URL.');
      }
      return response.arrayBuffer();
    }
  };
}

export function pdfUrlRangeSource(url: string, signal: AbortSignal) {
  return /^blob:/i.test(url) ? blobUrlPdfRangeSource(url, signal) : base64PdfRangeSource(url, signal);
}

export async function base64PdfRangeSource(url: string, signal: AbortSignal): Promise<Base64RangeSource | undefined> {
  if (url.slice(0, 5).toLowerCase() !== 'data:') return;
  const comma = url.indexOf(',');
  if (comma < 12 || url.slice(comma - 7, comma).toLowerCase() !== ';base64') return;
  const start = comma + 1, length = url.length - start;
  if (Math.floor(length * 3 / 4) <= 2 * PDF_RANGE_CHUNK_BYTES) return;
  const padding = url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0;
  const separator = /[^A-Za-z0-9+/]/g;
  separator.lastIndex = start;
  if ((separator.exec(url)?.index ?? url.length) >= url.length - padding) {
    return base64RangeSource(length, padding, (first, last) => url.slice(start + first, start + last));
  }
  return indexEscapedBase64(url, start, signal);
}

// Count the normalized characters and retain checkpoints into the original URL.
async function indexEscapedBase64(url: string, start: number, signal: AbortSignal) {
  const blocks = [{ source: start, encoded: 0 }];
  let length = 0, padding = 0, lastYield = performance.now();
  for (let offset = start; offset < url.length;) {
    signal.throwIfAborted();
    let end = Math.min(offset + BASE64_INDEX_BLOCK_CHARS, url.length);
    if (end < url.length) {
      if (url[end - 1] === '%') end--;
      else if (url[end - 2] === '%') end -= 2;
    }
    for (; offset < end; offset++) {
      let code = url.charCodeAt(offset);
      if (code === 37) { // %
        const high = hexDigits[url.charCodeAt(++offset)], low = hexDigits[url.charCodeAt(++offset)];
        if (!(high >= 0 && low >= 0)) return;
        code = high * 16 + low;
      }
      const kind = base64Kinds[code];
      if (kind === BASE64_WHITESPACE) continue;
      if (kind === BASE64_PADDING && padding < 2) padding++;
      else if (kind !== BASE64_DIGIT || padding) return;
      length++;
    }
    blocks.push({ source: end, encoded: length });
    if (offset < url.length && performance.now() - lastYield >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
  return base64RangeSource(length, padding, (first, last) => {
    let low = 0, high = blocks.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high + 1) / 2);
      if (blocks[mid].encoded <= first) low = mid;
      else high = mid - 1;
    }
    const parts: string[] = [];
    for (let index = low; blocks[index].encoded < last; index++) {
      const { source, encoded } = blocks[index];
      if (blocks[index + 1].encoded === encoded) continue;
      const block = normalizeBase64Block(url.slice(source, blocks[index + 1].source));
      parts.push(block.slice(Math.max(0, first - encoded), last - encoded));
    }
    return parts.join('');
  });
}

function normalizeBase64Block(block: string): string {
  return decodeURIComponent(block).replace(/[\t\n\f\r ]/g, '');
}

function base64RangeSource(length: number, padding: number, quartets: (first: number, last: number) => string): Base64RangeSource | undefined {
  const digits = length - padding;
  const size = Math.floor(digits * 3 / 4);
  if (size <= 2 * PDF_RANGE_CHUNK_BYTES || digits % 4 === 1 || (padding && length % 4 !== 0)) return;
  return {
    size,
    decodeRange(begin, end) {
      // Decode whole quartets and trim only when the requested bytes cross their boundaries.
      const first = Math.floor(begin / 3) * 4, last = Math.min(length, Math.ceil(end / 3) * 4);
      const encoded = quartets(first, last), offset = begin % 3, count = end - begin;
      if (typeof base64Array.fromBase64 === 'function') {
        const write = base64Prototype.setFromBase64;
        if (typeof write === 'function' && (offset || (end !== size && end % 3))) {
          // Decode the complete quartets into the outgoing buffer. Only the edges need trimming.
          const bytes = new Uint8Array(count);
          const head = offset ? Math.min(count, 3 - offset) : 0;
          const tail = (count - head) % 3, middleEnd = count - tail;
          const firstQuartet = head ? 4 : 0, lastQuartet = firstQuartet + (middleEnd - head) / 3 * 4;
          if (head) bytes.set(base64Array.fromBase64(encoded.slice(0, 4)).subarray(offset, offset + head));
          if (middleEnd > head) {
            const middle = bytes.subarray(head, middleEnd);
            if (write.call(middle, encoded.slice(firstQuartet, lastQuartet)).written !== middle.length) {
              throw new Error('Could not decode the requested bytes from the selected PDF.');
            }
          }
          if (tail) bytes.set(base64Array.fromBase64(encoded.slice(lastQuartet)).subarray(0, tail), middleEnd);
          return bytes.buffer;
        }
        const { buffer, byteLength } = base64Array.fromBase64(encoded);
        return !offset && byteLength === count ? buffer : buffer.slice(offset, offset + count);
      }
      const decoded = atob(encoded);
      const bytes = new Uint8Array(Math.min(count, decoded.length - offset));
      for (let index = 0; index < bytes.length; index++) bytes[index] = decoded.charCodeAt(offset + index);
      return bytes.buffer;
    }
  };
}
