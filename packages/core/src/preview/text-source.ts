import type { PreviewLoadContext, PreviewSource } from './types';
import { waitForContainerTask } from './containers';

export interface DecodedPreviewText<T = string | TextChunks> { text: T; encoding: string; warnings: string[] }
const TEXT_READ_BYTES = 256 * 1024;
const CONTROL_SAMPLE_UNITS = 32_768;
const FIRST_PREFIX_UNITS = 64 * 1024;

/** BOMs take precedence over an explicit MIME charset; undeclared legacy encodings are never guessed. */
export function createPreviewTextDecoder(bytes: Uint8Array, contentType?: string, options?: TextDecoderOptions): TextDecoder {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0 && bytes[3] === 0)
    || (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff)) {
    throw new Error('UTF-32 text previews are not supported.');
  }
  const charset = /charset\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s]+))/i.exec(contentType ?? '');
  const label = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be'
      : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 'utf-8'
        : charset?.slice(1).find(Boolean)?.trim() ?? 'utf-8';
  try { return new TextDecoder(label, options); }
  catch { throw new Error(`Unsupported text encoding: ${label}.`); }
}

export function decodePreviewText(bytes: Uint8Array, contentType?: string): DecodedPreviewText<string> {
  const decoder = createPreviewTextDecoder(bytes, contentType, { fatal: true });
  const encoding = decoder.encoding, warnings: string[] = [];
  let text: string;
  try { text = decoder.decode(bytes); }
  catch {
    text = new TextDecoder(encoding).decode(bytes);
    warnings.push(invalidTextWarning(encoding));
  }
  const sample = Math.min(text.length, CONTROL_SAMPLE_UNITS);
  if (text.includes('\0')) throw binaryTextError();
  checkControlSample(countControls(text, sample), sample);
  return { text, encoding, warnings };
}

function countControls(text: string, limit: number): number {
  let controls = 0;
  for (let index = 0; index < limit; index++) {
    const code = text.charCodeAt(index);
    if (code < 9 || (code > 13 && code < 27) || (code > 27 && code < 32) || code === 127) controls++;
  }
  return controls;
}

function binaryTextError(): Error { return new Error('This file contains binary data and cannot be displayed as text.'); }

function checkControlSample(controls: number, length: number): void {
  if (controls > Math.max(2, length / 100)) throw binaryTextError();
}

function invalidTextWarning(encoding: string): string {
  return `Invalid ${encoding} text was decoded with replacement characters. Specify the source charset when opening a legacy text file.`;
}

export class TextChunks {
  private readonly starts = [0];
  private lastPart = 0;
  constructor(private readonly parts: readonly string[], readonly length: number) {
    let offset = 0;
    for (const part of parts) { offset += part.length; this.starts.push(offset); }
  }

  private partAt(offset: number): number {
    if (this.starts[this.lastPart] <= offset && offset < this.starts[this.lastPart + 1]) return this.lastPart;
    let first = 0, last = this.parts.length;
    while (first + 1 < last) {
      const middle = (first + last) >>> 1;
      if (this.starts[middle] <= offset) first = middle;
      else last = middle;
    }
    return this.lastPart = first;
  }

  charCodeAt(offset: number): number {
    if (offset < 0 || offset >= this.length) return NaN;
    const index = this.partAt(offset);
    return this.parts[index].charCodeAt(offset - this.starts[index]);
  }

  slice(start = 0, end = this.length): string {
    end = Math.min(end, this.length);
    if (end <= start) return '';
    const first = this.partAt(start), last = this.partAt(end - 1);
    if (first === last) return this.parts[first].slice(start - this.starts[first], end - this.starts[first]);
    const parts = [this.parts[first].slice(start - this.starts[first])];
    for (let index = first + 1; index < last; index++) parts.push(this.parts[index]);
    parts.push(this.parts[last].slice(0, end - this.starts[last]));
    return parts.join('');
  }

  *chunks(start = 0): Iterable<string> {
    for (let index = this.partAt(start); index < this.parts.length && this.starts[index] < this.length; index++) {
      const part = this.parts[index], offset = this.starts[index];
      yield part.slice(Math.max(start - offset, 0), this.length - offset);
    }
  }
}

export function countTextLines(text: string | TextChunks, lineEnd?: (offset: number) => void, start = 0): number {
  if (start >= text.length) return 0;
  let count = 1, offset = start, pendingCr = false;
  for (const chunk of typeof text === 'string' ? [text.slice(start)] : text.chunks(start)) {
    let index = 0;
    if (pendingCr) {
      index = Number(chunk.charCodeAt(0) === 10);
      count++; lineEnd?.(offset + index);
      pendingCr = false;
    }
    for (; index < chunk.length; index++) {
      const code = chunk.charCodeAt(index);
      if (code === 13) {
        if (index + 1 === chunk.length) { pendingCr = true; break; }
        if (chunk.charCodeAt(index + 1) === 10) index++;
      } else if (code !== 10) continue;
      count++; lineEnd?.(offset + index + 1);
    }
    offset += chunk.length;
  }
  if (pendingCr) { count++; lineEnd?.(offset); }
  return count;
}

function completeTextEnd(parts: readonly string[], length: number): number {
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index];
    length -= part.length;
    const lastCr = part.lastIndexOf('\r', part.length - 1 - Number(index === parts.length - 1));
    const lastLf = part.lastIndexOf('\n');
    if (lastLf >= 0 && lastLf > lastCr) {
      const cr = lastLf ? part.charCodeAt(lastLf - 1) === 13 : parts[index - 1]?.endsWith('\r');
      return length + lastLf - Number(Boolean(cr));
    }
    if (lastCr >= 0 && (index < parts.length - 1 || lastCr < part.length - 1)) return length + lastCr;
  }
  return 0;
}

async function decodeTextChunks(chunks: AsyncIterable<Uint8Array>, contentType?: string, signal?: AbortSignal,
  onPrefix?: (prefix: DecodedPreviewText) => void): Promise<DecodedPreviewText> {
  const header = new Uint8Array(4), parts: string[] = [], smallParts: string[] = [], warnings: string[] = [];
  let headerLength = 0, validator: TextDecoder | undefined, decoder: TextDecoder | undefined;
  let length = 0, sample = 0, controls = 0, nextPrefix = FIRST_PREFIX_UNITS, publishedEnd = 0;

  function flushSmallParts(): void {
    if (!smallParts.length) return;
    parts.push(smallParts.join(''));
    smallParts.length = 0;
  }

  function append(bytes: Uint8Array, stream: boolean): void {
    // Keep replacement decoding in the same state even if validation fails mid-character.
    try { validator?.decode(bytes, { stream }); }
    catch { warnings.push(invalidTextWarning(decoder!.encoding)); validator = undefined; }
    const text = decoder!.decode(bytes, { stream });
    if (text.includes('\0')) throw binaryTextError();
    if (sample < CONTROL_SAMPLE_UNITS) {
      const count = Math.min(text.length, CONTROL_SAMPLE_UNITS - sample);
      controls += countControls(text, count);
      sample += count;
      if (sample === CONTROL_SAMPLE_UNITS) checkControlSample(controls, sample);
    }
    if (!text) return;
    length += text.length;
    if (text.length >= 4096) {
      flushSmallParts();
      parts.push(text);
    } else {
      smallParts.push(text);
      if (smallParts.length === 128) flushSmallParts();
    }
  }

  function start(bytes: Uint8Array): void {
    validator = createPreviewTextDecoder(bytes, contentType, { fatal: true });
    decoder = new TextDecoder(validator.encoding);
    append(bytes, true);
  }

  for await (let bytes of chunks) {
    signal?.throwIfAborted();
    if (!decoder) {
      const count = Math.min(bytes.length, header.length - headerLength);
      header.set(bytes.subarray(0, count), headerLength);
      headerLength += count;
      if (headerLength < header.length) continue;
      start(header);
      bytes = bytes.subarray(count);
    }
    for (let offset = 0; offset < bytes.length; offset += TEXT_READ_BYTES) {
      append(bytes.subarray(offset, offset + TEXT_READ_BYTES), true);
    }
    if (onPrefix && length >= nextPrefix) {
      flushSmallParts();
      const end = completeTextEnd(parts, length);
      if (end > publishedEnd) {
        publishedEnd = end;
        onPrefix({ text: new TextChunks(parts.slice(), end), encoding: decoder!.encoding, warnings: warnings.slice() });
      }
      // Geometrically spaced snapshots keep the total number of indexed lines linear.
      nextPrefix = length * 2;
    }
  }
  signal?.throwIfAborted();
  if (!decoder) start(header.subarray(0, headerLength));
  append(header.subarray(0, 0), false);
  checkControlSample(controls, sample);
  flushSmallParts();
  return { text: length <= TEXT_READ_BYTES ? parts.join('') : new TextChunks(parts, length), encoding: decoder!.encoding, warnings };
}

async function* responseChunks(body: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  let done = false;
  try {
    signal?.throwIfAborted();
    for (;;) {
      const result = await reader.read();
      signal?.throwIfAborted();
      if (result.done) { done = true; return; }
      yield result.value;
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    if (!done) cancel();
    reader.releaseLock();
  }
}

async function* blobChunks(source: Blob, signal?: AbortSignal) {
  for (let start = 0; start < source.size; start += TEXT_READ_BYTES) {
    signal?.throwIfAborted();
    yield new Uint8Array(await waitForContainerTask(source.slice(start, start + TEXT_READ_BYTES).arrayBuffer(), signal));
  }
}

export async function readPreviewText(source: PreviewSource, context: PreviewLoadContext,
  onPrefix?: (prefix: DecodedPreviewText) => void): Promise<DecodedPreviewText> {
  const { signal } = context;
  signal?.throwIfAborted();
  let contentType = context.descriptor.contentType;
  let bytes: Uint8Array;
  if (typeof source === 'string') {
    const response = await fetch(source, { signal });
    if (!response.ok || signal?.aborted) {
      void response.body?.cancel().catch(() => {});
      signal?.throwIfAborted();
      throw new Error(`Failed to load text preview source: ${response.status} ${response.statusText}`.trim());
    }
    if (!/charset\s*=/i.test(contentType ?? '')) contentType = response.headers.get('content-type') ?? contentType;
    if (response.body) return decodeTextChunks(responseChunks(response.body, signal), contentType, signal, onPrefix);
    bytes = new Uint8Array(await waitForContainerTask(response.arrayBuffer(), signal));
  } else if (ArrayBuffer.isView(source)) {
    bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  } else if (source instanceof ArrayBuffer) bytes = new Uint8Array(source);
  else if (source instanceof Blob) {
    if (!/charset\s*=/i.test(contentType ?? '')) contentType = source.type || contentType;
    if (source.size > TEXT_READ_BYTES) return decodeTextChunks(blobChunks(source, signal), contentType, signal, onPrefix);
    bytes = new Uint8Array(await waitForContainerTask(source.arrayBuffer(), signal));
  }
  else bytes = new TextEncoder().encode(String(source));
  signal?.throwIfAborted();
  return decodePreviewText(bytes, contentType);
}
