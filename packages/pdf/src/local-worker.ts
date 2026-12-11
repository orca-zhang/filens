import { waitForContainerTask } from '@filens/core';
import type { PDFWorker } from 'pdfjs-dist';

export interface LocalPdfWorker {
  worker: PDFWorker;
  close(destroying?: Promise<void>): Promise<void>;
}

const cachedWorkerBlobs = new Map<string, Promise<Blob | undefined>>();

async function loadWorkerBlob(source: string, signal: AbortSignal): Promise<Blob | undefined> {
  const existing = cachedWorkerBlobs.get(source);
  if (existing) {
    const blob = await waitForContainerTask(existing, signal);
    signal.throwIfAborted();
    return blob;
  }
  const load = fetch(source).then(async response => {
    if (!response.ok) return undefined;
    const raw = await response.blob();
    return raw.type === 'text/javascript' ? raw : new Blob([raw], { type: 'text/javascript' });
  }).catch(() => undefined);
  cachedWorkerBlobs.set(source, load);
  void load.then(blob => { if (!blob && cachedWorkerBlobs.get(source) === load) cachedWorkerBlobs.delete(source); });
  const blob = await waitForContainerTask(load, signal);
  signal.throwIfAborted();
  return blob;
}

export async function createLocalPdfWorker(
  WorkerAdapter: typeof PDFWorker, source: string, signal: AbortSignal, onError: (error: Error) => void
): Promise<LocalPdfWorker | undefined> {
  let port: Worker | undefined;
  let blobUrl: string | undefined;
  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  const error = new Error('The local PDF worker stopped unexpectedly.');
  try {
    // Prefer a cached Blob module worker on non-file origins (such as dsh-app:,
    // vscode-webview:, or cross-origin localhost) to skip re-fetching and avoid
    // 1+ MB UTF-16 string / data: URI encoding; fall back to data: on file:.
    const opaqueOrigin = typeof location !== 'undefined' && location.protocol === 'file:';
    let workerUrl: string;
    if (!opaqueOrigin && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const blob = await loadWorkerBlob(source, signal);
      if (!blob) return;
      workerUrl = blobUrl = URL.createObjectURL(blob);
    } else {
      const response = await fetch(source, { signal });
      if (!response.ok) return;
      const code = await response.text();
      signal.throwIfAborted();
      workerUrl = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(code);
    }
    const native = port = new Worker(workerUrl, { type: 'module', name: 'FiLens PDF' });
    await waitForContainerTask(new Promise<void>((resolve, reject) => {
      startupTimer = setTimeout(() => reject(new Error('The local PDF worker did not start.')), 5000);
      native.onmessage = ({ data }) => {
        if (data?.sourceName === 'worker' && data?.action === 'ready') resolve();
      };
      const fail = (event: Event) => { event.preventDefault(); reject(error); };
      native.onerror = fail;
      native.onmessageerror = fail;
    }), signal);
    signal.throwIfAborted();
    if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = undefined; }
    const worker = WorkerAdapter.create({ port: native });
    const fail = (event: Event) => { event.preventDefault(); onError(error); };
    native.onerror = fail;
    native.onmessageerror = fail;
    return {
      worker,
      async close(destroying = Promise.resolve()) {
        native.onerror = native.onmessageerror = null;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          // Give PDF.js time to release its transport, even if the worker has stopped responding.
          await Promise.race([destroying, new Promise<void>(resolve => { timeout = setTimeout(resolve, 1000); })]);
        } finally {
          clearTimeout(timeout);
          native.terminate();
          worker.destroy();
        }
      }
    };
  } catch {
    if (port) {
      port.onerror = port.onmessageerror = null;
      port.terminate();
    }
    signal.throwIfAborted();
  } finally {
    clearTimeout(startupTimer);
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    if (port) port.onmessage = null;
  }
}
