/// <reference types="vite/client" />
import type { PreviewSource } from '@filens/core';
import FabricationWorker from './fabrication-worker.ts?worker';
import type { FabricationDrawing } from './fabrication-worker';
import type { FabricationFiletype } from './routes';

const MAX_BYTES = 8 * 1024 * 1024;

function checkSize(size: number): void {
  if (size > MAX_BYTES) throw new Error('Fabrication drawing exceeds the 8 MiB preview limit.');
}

async function readFabricationText(source: PreviewSource, signal: AbortSignal): Promise<string> {
  const decoder = new TextDecoder();
  if (typeof source === 'string') {
    const response = await fetch(source, { signal });
    if (!response.ok || !response.body) throw new Error(`Failed to load fabrication drawing (${response.status}).`);
    const reader = response.body.getReader();
    let size = 0;
    const chunks: string[] = [];
    try {
      checkSize(Number(response.headers.get('content-length')));
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        checkSize(size);
        chunks.push(decoder.decode(value, { stream: true }));
      }
      chunks.push(decoder.decode());
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    return chunks.join('');
  }
  if (source instanceof Blob) {
    checkSize(source.size);
    return decoder.decode(await source.arrayBuffer());
  }
  checkSize(source.byteLength);
  return decoder.decode(source);
}

export async function loadFabrication(
  source: PreviewSource, filetype: FabricationFiletype, owner: Document, signal: AbortSignal
): Promise<FabricationDrawing> {
  const text = await readFabricationText(source, signal);
  signal.throwIfAborted();
  const embedded = owner.getElementById('filens-fabrication-worker')?.textContent;
  if (!embedded && (/^(blob|data):/.test(import.meta.url) || owner.location?.protocol === 'file:')) {
    throw new Error('Fabrication preview needs its worker asset. Use filens preview FILE --mode serve or deploy the preview assets over HTTP(S).');
  }
  const url = embedded
    ? URL.createObjectURL(new Blob([Uint8Array.from(atob(embedded), character => character.charCodeAt(0))], { type: 'text/javascript' }))
    : undefined;
  try {
    return await new Promise<FabricationDrawing>((resolve, reject) => {
      const worker = url ? new Worker(url) : new FabricationWorker();
      const finish = (drawing?: FabricationDrawing, error?: unknown) => {
        signal.removeEventListener('abort', abort);
        clearTimeout(timer);
        worker.terminate();
        if (drawing) resolve(drawing);
        else reject(error);
      };
      const abort = () => finish(undefined, signal.reason);
      const timer = setTimeout(() => finish(undefined, new Error('Fabrication rendering exceeded its preview time limit.')), 15_000);
      signal.addEventListener('abort', abort, { once: true });
      worker.onmessage = ({ data }) => finish(data.drawing, new Error(data.error || 'Invalid fabrication worker reply.'));
      worker.onerror = () => finish(undefined, new Error('The fabrication preview worker could not be loaded or stopped unexpectedly.'));
      worker.onmessageerror = () => finish(undefined, new Error('The fabrication preview worker returned an invalid response.'));
      try { worker.postMessage({ text, filetype }); }
      catch (error) { finish(undefined, error); }
    });
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}
