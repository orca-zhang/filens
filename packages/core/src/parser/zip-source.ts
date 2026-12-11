import { openRangedZipArchive, ZIP_TAIL_LENGTH, type ZipArchiveOptions, type ZipEntry } from './zip-reader';

// Remote HTTP Range ZIP reads incur 2 round-trips per entry (local header + payload).
// Composite Office packages (PPTX/DOCX/XLSX) read dozens of small XML/rels parts on open,
// so under 16 MiB a single GET is an order of magnitude faster and avoids CDN 206/200 mismatches.
export const OOXML_REMOTE_RANGE_MIN_BYTES = 16 * 1024 * 1024;

export interface ZipSourceOptions extends ZipArchiveOptions {
  minRemoteRangeBytes?: number;
}

export interface ZipBlobSource {
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
  slice(start: number, end: number): Pick<Blob, 'arrayBuffer'>;
}

export async function openZipSource(source: string | ZipBlobSource, options: ZipSourceOptions, bufferedFirstByte?: number): Promise<Uint8Array | Map<string, ZipEntry>> {
  const { signal, sensitive } = options;
  signal?.throwIfAborted();
  if (typeof source !== 'string') {
    const read = async (offset: number, size: number, requestSignal?: AbortSignal) => {
      signal?.throwIfAborted();
      requestSignal?.throwIfAborted();
      const bytes = new Uint8Array(await source.slice(offset, offset + size).arrayBuffer());
      if (sensitive && (signal?.aborted || requestSignal?.aborted)) bytes.fill(0);
      signal?.throwIfAborted();
      requestSignal?.throwIfAborted();
      return bytes;
    };
    if (source.size > ZIP_TAIL_LENGTH) {
      const prefix = bufferedFirstByte === undefined ? undefined : await read(0, 1).catch(() => undefined);
      const useRanges = bufferedFirstByte === undefined || (prefix?.length === 1 && prefix[0] !== bufferedFirstByte);
      if (sensitive) prefix?.fill(0);
      signal?.throwIfAborted();
      if (useRanges) {
        const archive = await openRangedZipArchive(source.size, read, options, true).catch(() => undefined);
        signal?.throwIfAborted();
        if (archive) return archive;
      }
    }
    const bytes = new Uint8Array(await source.arrayBuffer());
    if (sensitive && signal?.aborted) bytes.fill(0);
    signal?.throwIfAborted();
    return bytes;
  }

  const url = new URL(source, typeof location === 'undefined' ? undefined : location.href);
  const blobUrl = url.protocol === 'blob:';
  const minRemoteBytes = options.minRemoteRangeBytes ?? 0;
  if (!blobUrl && /^https?:$/.test(url.protocol) && minRemoteBytes > 0) {
    // Avoid an extra bytes=0-0 round-trip for ordinary remote Office files (< 16 MiB).
    // If the server advertises a huge Content-Length + Accept-Ranges, cancel and switch to Range reads.
    const response = await fetch(source, { signal });
    signal?.throwIfAborted();
    if (!response.ok) throw responseError(response);
    const len = Number(response.headers.get('Content-Length'));
    const encoding = response.headers.get('Content-Encoding');
    const acceptsRanges = /\bbytes\b/i.test(response.headers.get('Accept-Ranges') ?? '');
    if (acceptsRanges && (!encoding || encoding.toLowerCase() === 'identity') && Number.isSafeInteger(len) && len >= minRemoteBytes) {
      await discardResponse(response);
      const archive = await openRangedZipArchive(len, (offset, size, requestSignal) =>
        readUrlRange(source, offset, size, len, response, options, requestSignal), options, false).catch(() => undefined);
      signal?.throwIfAborted();
      if (archive) return archive;
      return responseBytes(await fetch(source, { signal }), options);
    }
    return responseBytes(response, options);
  }
  if (blobUrl || /^https?:$/.test(url.protocol)) {
    // A single explicit range is CORS-safelisted. A suffix range requires preflight.
    const probe = await fetch(source, { headers: { Range: 'bytes=0-0' }, signal }).catch(() => undefined);
    signal?.throwIfAborted();
    if (probe?.status === 200) return responseBytes(probe, options);
    if (probe) {
      const range = contentRange(probe);
      const minRemoteBytes = options.minRemoteRangeBytes ?? 0;
      let useRanges = probe.status === 206 && range?.first === 0 && range.last === 0
        && (blobUrl ? range.length > ZIP_TAIL_LENGTH : range.length >= minRemoteBytes);
      if (useRanges && bufferedFirstByte !== undefined) {
        const prefix = await readRangeBody(probe, 1, signal, sensitive).catch(() => undefined);
        useRanges = prefix !== undefined && prefix[0] !== bufferedFirstByte;
        if (sensitive) prefix?.fill(0);
      }
      await discardResponse(probe);
      signal?.throwIfAborted();
      if (useRanges && range) {
        const archive = await openRangedZipArchive(range.length, (offset, size, requestSignal) =>
          readUrlRange(source, offset, size, range.length, probe, options, requestSignal), options, blobUrl).catch(() => undefined);
        signal?.throwIfAborted();
        if (archive) return archive;
      }
      if (!probe.ok && ![400, 405, 416].includes(probe.status)) throw responseError(probe);
    }
  }
  return responseBytes(await fetch(source, { signal }), options);
}

function contentRange(response: Response): { first: number; last: number; length: number } | undefined {
  const encoding = response.headers.get('Content-Encoding');
  if (encoding && encoding.toLowerCase() !== 'identity') return undefined;
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(response.headers.get('Content-Range') ?? '');
  if (!match) return undefined;
  const first = Number(match[1]), last = Number(match[2]), length = Number(match[3]);
  if (!Number.isSafeInteger(length) || first > last || last >= length) return undefined;
  return { first, last, length };
}

async function readUrlRange(source: string, offset: number, size: number, archiveLength: number, probe: Response,
  { signal: archiveSignal, sensitive }: ZipArchiveOptions, requestSignal?: AbortSignal): Promise<Uint8Array> {
  archiveSignal?.throwIfAborted();
  requestSignal?.throwIfAborted();
  if (!size) return new Uint8Array();
  const controller = archiveSignal && requestSignal && archiveSignal !== requestSignal ? new AbortController() : undefined;
  const abort = () => controller?.abort();
  if (controller) {
    archiveSignal!.addEventListener('abort', abort, { once: true });
    requestSignal!.addEventListener('abort', abort, { once: true });
  }
  const signal = controller?.signal ?? requestSignal ?? archiveSignal;
  try {
    const last = offset + size - 1;
    const response = await fetch(source, { headers: { Range: `bytes=${offset}-${last}` }, signal });
    const range = contentRange(response);
    const consistent = ['ETag', 'Last-Modified'].every(name => {
      const initial = probe.headers.get(name);
      return !initial || response.headers.get(name) === initial;
    });
    const initialUrl = probe.url, rangeUrl = response.url;
    const sameOrigin = !initialUrl || !rangeUrl || new URL(initialUrl).origin === new URL(rangeUrl).origin;
    if (response.status !== 206 || range?.first !== offset || range.last !== last || range.length !== archiveLength || !sameOrigin || !consistent) {
      await discardResponse(response);
      throw new Error('ZIP range response does not match the archive.');
    }
    return await readRangeBody(response, size, signal, sensitive);
  } finally {
    if (controller) {
      archiveSignal!.removeEventListener('abort', abort);
      requestSignal!.removeEventListener('abort', abort);
    }
  }
}

async function readRangeBody(response: Response, size: number, signal?: AbortSignal, sensitive?: boolean): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing ZIP range response body.');
  const bytes = new Uint8Array(size);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      try {
        signal?.throwIfAborted();
        if (length + value.byteLength > size) throw new Error('Invalid ZIP range response length.');
        bytes.set(value, length);
        length += value.byteLength;
      } finally { if (sensitive) value.fill(0); }
    }
    if (length !== size) throw new Error('Invalid ZIP range response length.');
    signal?.throwIfAborted();
    return bytes;
  } catch (error) {
    if (sensitive) bytes.fill(0);
    throw error;
  } finally { await reader.cancel().catch(() => {}); }
}

async function discardResponse(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {});
}

function responseError(response: Response): Error {
  return Object.assign(new Error(`Failed to open ZIP source: ${response.status} ${response.statusText}`.trim()), {
    name: 'ZipSourceHttpError', status: response.status
  });
}

async function responseBytes(response: Response, { signal, sensitive }: ZipArchiveOptions): Promise<Uint8Array> {
  if (!response.ok) throw responseError(response);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sensitive && signal?.aborted) bytes.fill(0);
  signal?.throwIfAborted();
  return bytes;
}
