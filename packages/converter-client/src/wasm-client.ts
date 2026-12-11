import { createWasmCoreRunner, InMemoryWasiHost, loadWasmModule, type WasmModuleSource } from './wasi-runner';
export { createWasmCoreRunner, loadWasmModule } from './wasi-runner';
export type { WasmModuleSource, WasmCoreRunnerOptions, WasmCoreInvocation, WasmCoreInvocationResult } from './wasi-runner';
import type {
  ConversionRequest,
  ConversionResult,
  ConverterClient,
  PreviewLoadContext
} from '@filens/core';
import conversionManifest from '../../../wasm/converter-core/manifest/conversions.json';
import imageConversionManifest from '../../../wasm/converter-image/manifest/conversions.json';
import { sourceToBytes, releaseSensitiveBytes, retryableLoader, throwIfAborted, waitForConversion } from './source';

interface ConversionManifestEntry {
  sourceFormat: string;
  targetFormat: string;
}

const supportedSources = new Set(
  (conversionManifest as ConversionManifestEntry[]).map((entry) => normalizeFormat(entry.sourceFormat))
);
const supportedConversionPairs = new Set(
  (conversionManifest as ConversionManifestEntry[]).map((entry) =>
    `${normalizeFormat(entry.sourceFormat)}->${normalizeFormat(entry.targetFormat)}`
  )
);
const imageConversionPairs = new Set(
  (imageConversionManifest as ConversionManifestEntry[]).map((entry) =>
    `${normalizeFormat(entry.sourceFormat)}->${normalizeFormat(entry.targetFormat)}`
  )
);

export interface WasmConverterClientOptions {
  wasm: WasmModuleSource;
  /** Optional SIMD128 core; falls back to wasm when unsupported or unavailable. */
  simdWasm?: WasmModuleSource;
  imageWasm?: WasmModuleSource;
  /** Loaded only when the core requests Office password decryption. */
  officeWasm?: WasmModuleSource;
  /** Loaded on demand for EPS, PS and Illustrator previews. */
  postscriptWasm?: WasmModuleSource;
  /** Loaded on demand for TIFF, DWG and other non-browser graphics formats. */
  graphicsWasm?: WasmModuleSource;
  /** Optional compact DWG reader; takes priority over the combined graphics module. */
  cadWasm?: WasmModuleSource;
  /** Optional, on-demand DGN V7/V8 reader. */
  dgnWasm?: WasmModuleSource;
  /** Optional, on-demand Revit project geometry reader. */
  revitWasm?: WasmModuleSource;
  fetch?: typeof fetch;
}

export interface WasmCoreMetrics {
  elapsedMs?: number;
  inputSize?: number;
}

export interface WasmCoreResult {
  ok: boolean;
  sourceFormat?: string;
  targetFormat?: string;
  backend?: string;
  fidelity?: string;
  contentType?: string;
  warnings?: string[];
  errorCode?: string;
  errorMessage?: string;
  requiredModule?: string;
  metrics?: WasmCoreMetrics;
}

export class WasmConversionError extends Error {
  constructor(readonly result: WasmCoreResult) {
    super(result.errorMessage || result.errorCode || 'WASM conversion failed.');
    this.name = 'WasmConversionError';
  }
}

export function createWasmConverterClient(options: WasmConverterClientOptions): ConverterClient {
  const runCore = createWasmCoreRunner(options);
  const runOffice = options.officeWasm
    ? createWasmCoreRunner({ wasm: options.officeWasm, fetch: options.fetch })
    : undefined;
  const runPostscript = options.postscriptWasm
    ? createWasmCoreRunner({ wasm: options.postscriptWasm, fetch: options.fetch })
    : undefined;
  const runGraphics = options.graphicsWasm
    ? createWasmCoreRunner({ wasm: options.graphicsWasm, fetch: options.fetch })
    : undefined;
  const runCad = options.cadWasm
    ? createWasmCoreRunner({ wasm: options.cadWasm, fetch: options.fetch })
    : undefined;
  const runDgn = createCadRunner(options.dgnWasm, options.fetch);
  const runRevit = createCadRunner(options.revitWasm, options.fetch);
  const imageModule = options.imageWasm
    ? retryableLoader(() => loadWasmModule(options.imageWasm!, options.fetch))
    : undefined;
  const runImage = options.imageWasm
    ? createWasmCoreRunner({ wasm: imageModule!, fetch: options.fetch })
    : undefined;
  const previewImage = imageModule ? createImagePreviewRunner(imageModule) : undefined;

  return {
    async convert(request, context) {
      throwIfAborted(context.signal);
      const sourceFormat = normalizeFormat(request.sourceFormat);
      const targetFormat = normalizeFormat(request.targetFormat);
      const conversionPair = validateSupportedConversionPair(sourceFormat, targetFormat);
      const inputPath = `/work/input.${sourceFormat}`;
      const outputPath = `/work/output.${targetFormat}`;
      const optionsPath = '/work/options.json';
      const resultPath = '/work/result.json';
      let sensitive = Boolean(context.descriptor?.sensitive || request.password !== undefined);
      const standaloneCad = sourceFormat === 'dgn' || sourceFormat === 'rvt';
      const ownedInput = !(request.source instanceof ArrayBuffer) && !ArrayBuffer.isView(request.source);
      const input = await sourceToBytes(request.source, options.fetch, context.signal, standaloneCad ? 64 << 20 : Infinity, sensitive);
      throwIfAborted(context.signal);
      const useImageConverter = Boolean(runImage && imageConversionPairs.has(conversionPair));
      if (!sensitive && useImageConverter && targetFormat === 'jpg' && previewImage) {
        const preview = await previewImage(input, context.signal);
        throwIfAborted(context.signal);
        if (preview) return preview;
      }
      const usePostscriptConverter = Boolean(runPostscript && targetFormat === 'pdf' && ['eps', 'ps', 'ai'].includes(sourceFormat));
      const useGraphicsConverter = Boolean(runGraphics && ['dwg', 'tif', 'tiff', 'tga', 'pgm', 'pbm', 'pnm', 'dds', 'hdr', 'dib', 'cur', 'pcx', 'exr', 'jxl', 'qoi', 'ff'].includes(sourceFormat));
      const runConverter = runRevit && sourceFormat === 'rvt' ? runRevit
        : runDgn && sourceFormat === 'dgn' ? runDgn : runCad && sourceFormat === 'dwg' ? runCad
        : useGraphicsConverter ? runGraphics! : usePostscriptConverter ? runPostscript! : useImageConverter ? runImage! : runCore;
      const invoke = async (runner: typeof runCore, bytes: Uint8Array, password: string | undefined, sensitive: boolean, inputFormat = sourceFormat) => {
        const extraFiles: Record<string, Uint8Array> = {};
        const ownedExtraBuffers: Uint8Array[] = [];
        const linkedProjects: Array<Record<string, unknown>> = [];
        if (sourceFormat === 'rvt' && request.linkedFiles?.length) {
          for (let i = 0; i < request.linkedFiles.length; i++) {
            const linked = request.linkedFiles[i];
            const owned = !(linked.source instanceof ArrayBuffer) && !ArrayBuffer.isView(linked.source);
            const linkedBytes = await sourceToBytes(linked.source, options.fetch, context.signal, 64 << 20, sensitive);
            throwIfAborted(context.signal);
            if (owned) ownedExtraBuffers.push(linkedBytes);
            const safeName = linked.name.replace(/[/\\]/g, '_') || `link-${i}.rvt`;
            const mountPath = `/work/links/${i}-${safeName}`;
            extraFiles[mountPath] = linkedBytes;
            linkedProjects.push({
              path: mountPath,
              name: linked.name,
              ...(linked.matrix ? { matrix: linked.matrix } : {}),
              ...(linked.translation ? { translation: linked.translation } : {}),
              ...(linked.rotationY !== undefined ? { rotationY: linked.rotationY } : {})
            });
          }
        }
        const payload = new TextEncoder().encode(JSON.stringify({
          ...(password !== undefined ? { password } : {}),
          ...(request.locale ? { locale: request.locale } : {}),
          ...(linkedProjects.length ? { linkedProjects } : {})
        }));
        try {
          return await runner({
            args: [
              useImageConverter ? 'converter-image' : 'converter-core',
              '--input', inputPath,
              '--output', outputPath,
              '--source', inputFormat,
              '--target', targetFormat,
              '--options', optionsPath,
              '--result', resultPath
            ],
            files: { [inputPath]: bytes, [optionsPath]: payload, ...extraFiles },
            readFiles: [resultPath, outputPath],
            signal: context.signal,
            sensitive
          });
        } finally {
          payload.fill(0);
          if (sensitive) {
            for (const buf of ownedExtraBuffers) buf.fill(0);
          }
        }
      };

      let output: Uint8Array | undefined;
      try {
        let invocation = await invoke(runConverter, input, request.password, sensitive);
        output = invocation.files[outputPath];
        let coreResult = parseCoreResult(invocation.files[resultPath], sensitive);
        if (!coreResult.ok && coreResult.errorCode === 'engine_unavailable'
          && coreResult.requiredModule === 'office' && runOffice) {
          sensitive = true;
          output?.fill(0);
          const decrypted = await invoke(runOffice, input, request.password, true);
          const plaintext = decrypted.files[outputPath];
          try {
            const decryptedResult = parseCoreResult(decrypted.files[resultPath], true);
            assertSuccessfulInvocation(decryptedResult, decrypted.exitCode);
            if (!plaintext) throw new Error('Office decryption did not return a document.');
            const inputFormat = decryptedResult.sourceFormat === targetFormat ? targetFormat : sourceFormat;
            invocation = await invoke(runCore, plaintext, undefined, true, inputFormat);
          } finally { plaintext?.fill(0); }
          output = invocation.files[outputPath];
          coreResult = parseCoreResult(invocation.files[resultPath], true);
        }
        throwIfAborted(context.signal);
        assertSuccessfulInvocation(coreResult, invocation.exitCode);
        if (!output) throw new Error('WASM conversion did not return a document.');
        const result = {
          source: output,
          format: normalizeFormat(coreResult.targetFormat || targetFormat),
          contentType: coreResult.contentType,
          warnings: coreResult.warnings,
          ...(sensitive ? { releaseSensitiveSource: releaseSensitiveBytes(output) } : {})
        } satisfies ConversionResult;
        output = undefined;
        return result;
      } finally {
        if (sensitive) {
          output?.fill(0);
          if (ownedInput) input.fill(0);
        }
      }
    }
  };
}

function createCadRunner(source: WasmModuleSource | undefined, fetchImpl: typeof fetch | undefined) {
  if (!source) return undefined;
  const loadModule = retryableLoader(() => loadWasmModule(source, fetchImpl));
  return async (invocation: Parameters<ReturnType<typeof createWasmCoreRunner>>[0]) => {
    const module = await waitForConversion(loadModule(), invocation.signal);
    const { runCadWorker } = await waitForConversion(import('./cad-runtime'), invocation.signal);
    return runCadWorker(module, invocation);
  };
}

function assertSuccessfulInvocation(result: WasmCoreResult, exitCode: number): void {
  if (!result.ok) throw new WasmConversionError(result);
  if (exitCode !== 0) {
    throw new WasmConversionError({
      ...result, ok: false,
      errorCode: result.errorCode || 'conversion_failed',
      errorMessage: result.errorMessage || `converter WASM exited with code ${exitCode}`
    });
  }
}

interface ImagePreviewExports {
  memory: WebAssembly.Memory;
  filens_image_alloc(length: number): number;
  filens_image_free(pointer: number, length: number): void;
  filens_image_preview(pointer: number, length: number): bigint;
}

function createImagePreviewRunner(loadModule: () => Promise<WebAssembly.Module>) {
  const runtime = retryableLoader(async () => {
    const module = await loadModule();
    const names = new Set(WebAssembly.Module.exports(module).map(entry => entry.name));
    if (!['filens_image_alloc', 'filens_image_free', 'filens_image_preview', 'memory'].every(name => names.has(name))) return null;
    const wasi = new InMemoryWasiHost({ args: ['converter-image'], files: {} });
    const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.imports });
    wasi.setInstance(instance);
    return instance.exports as unknown as ImagePreviewExports;
  });

  return async (input: Uint8Array, signal?: AbortSignal): Promise<ConversionResult | null> => {
    const instance = await waitForConversion(runtime(), signal);
    throwIfAborted(signal);
    // Older image modules remain compatible through the existing WASI path.
    if (!instance || input.length === 0) return null;
    let inputPointer = 0, outputPointer = 0, outputLength = 0;
    try {
      inputPointer = instance.filens_image_alloc(input.length) >>> 0;
      if (!inputPointer) throw new Error('Image core could not allocate its input buffer.');
      new Uint8Array(instance.memory.buffer).set(input, inputPointer);
      const output = instance.filens_image_preview(inputPointer, input.length);
      outputPointer = Number(output & 0xffffffffn);
      outputLength = Number(output >> 32n);
      if (!outputPointer || outputLength < 4 || outputPointer + outputLength > instance.memory.buffer.byteLength) throw new Error('Image core returned an invalid preview buffer.');
      const bytes = new Uint8Array(instance.memory.buffer, outputPointer, outputLength);
      const metadataLength = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
      if (metadataLength > bytes.length - 4) throw new Error('Image core returned invalid preview metadata.');
      const metadata = parseCoreResult(bytes.subarray(4, 4 + metadataLength));
      if (!metadata.ok) throw new WasmConversionError(metadata);
      return { source: bytes.slice(4 + metadataLength), format: 'jpg', contentType: metadata.contentType, warnings: metadata.warnings };
    } finally {
      if (outputPointer && outputLength) instance.filens_image_free(outputPointer, outputLength);
      if (inputPointer) instance.filens_image_free(inputPointer, input.length);
    }
  };
}

function validateSupportedConversionPair(sourceFormat: string, targetFormat: string): string {
  const pair = `${sourceFormat}->${targetFormat}`;
  if (supportedConversionPairs.has(pair)) {
    return pair;
  }
  const errorMessage = supportedSources.has(sourceFormat)
    ? `unsupported conversion pair: ${sourceFormat} -> ${targetFormat}`
    : `unsupported source format: ${sourceFormat}`;
  throw new WasmConversionError({
    ok: false,
    sourceFormat,
    targetFormat,
    warnings: [],
    errorCode: 'unsupported_format',
    errorMessage,
    metrics: {}
  });
}

function parseCoreResult(bytes: Uint8Array, sensitive = false): WasmCoreResult {
  try {
    const result = JSON.parse(new TextDecoder().decode(bytes)) as WasmCoreResult;
    return { ...result, warnings: Array.isArray(result.warnings) ? result.warnings.map(String) : [] };
  } finally {
    if (sensitive) bytes?.fill(0);
  }
}

function normalizeFormat(format: string): string {
  return format.trim().replace(/^\./, '').toLowerCase();
}
