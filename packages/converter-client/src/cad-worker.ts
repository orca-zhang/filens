import { createWasmCoreRunner, type WasmCoreInvocation } from './wasi-runner';

self.onmessage = async ({ data }: MessageEvent<{ wasm: WebAssembly.Module; invocation: WasmCoreInvocation }>) => {
  try {
    const result = await createWasmCoreRunner({ wasm: data.wasm })(data.invocation);
    self.postMessage({ result }, { transfer: Object.values(result.files).map(bytes => bytes.buffer) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
