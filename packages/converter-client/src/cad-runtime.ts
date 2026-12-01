/// <reference types="vite/client" />
import CadWorker from './cad-worker.ts?worker';
import { throwIfAborted } from './source';
import { createWasmCoreRunner, type WasmCoreInvocation, type WasmCoreInvocationResult } from './wasi-runner';

export function runCadWorker(wasm: WebAssembly.Module, { signal, ...invocation }: WasmCoreInvocation): Promise<WasmCoreInvocationResult> {
  throwIfAborted(signal);
  if (typeof Worker === 'undefined') return createWasmCoreRunner({ wasm })({ ...invocation, signal });
  const script = globalThis.document?.getElementById('filens-cad-worker')?.textContent;
  const url = script ? URL.createObjectURL(new Blob([Uint8Array.from(atob(script), chr => chr.charCodeAt(0))],
    { type: 'text/javascript' })) : undefined;
  return new Promise<WasmCoreInvocationResult>((resolve, reject) => {
    let worker: Worker;
    try { worker = url ? new Worker(url) : new CadWorker(); }
    catch (error) {
      if (url) URL.revokeObjectURL(url);
      reject(error);
      return;
    }
    const finish = (result?: WasmCoreInvocationResult, error?: unknown) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker.terminate();
      if (url) URL.revokeObjectURL(url);
      if (result) resolve(result); else reject(error);
    };
    const abort = () => finish(undefined, signal?.reason);
    const timer = setTimeout(() => finish(undefined, new Error('CAD conversion exceeded the 60 second preview limit.')), 60_000);
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => finish(data.result, data.error && new Error(data.error));
    worker.onerror = () => finish(undefined, new Error('The CAD preview worker could not be started or stopped unexpectedly.'));
    worker.onmessageerror = () => finish(undefined, new Error('The CAD preview worker returned an invalid response.'));
    try {
      const files = Object.fromEntries(Object.entries(invocation.files).map(([path, bytes]) => [path, bytes.slice()]));
      worker.postMessage({ wasm, invocation: { ...invocation, files } }, Object.values(files).map(bytes => bytes.buffer));
    } catch (error) {
      finish(undefined, error);
    }
  });
}
