import type { PDFDataRangeTransport } from 'pdfjs-dist';

export const PDF_RANGE_CHUNK_BYTES = 64 * 1024;
const MAX_BLOB_SLICE_BYTES = 1024 * 1024;

export function createPdfBlobRange(RangeTransport: typeof PDFDataRangeTransport, source: Blob,
  signal: AbortSignal, onError: (error: Error) => void) {
  const transport = new RangeTransport(source.size, null, true);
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
    const reader = new FileReader();
    const forget = () => {
      reader.onload = reader.onerror = null;
      return readers.delete(cancel);
    };
    const cancel = () => {
      if (!forget()) return;
      reader.abort();
      complete();
    };
    const failed = (reason: unknown) => {
      if (forget()) fail(reason, reject);
    };
    readers.add(cancel);
    reader.onload = () => {
      if (!(reader.result instanceof ArrayBuffer) || reader.result.byteLength !== end - begin) {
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
          if (stopped || cancelled || !value) return { value: undefined, done: true };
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
