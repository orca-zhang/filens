export interface InferenceModel {
  readonly id: string;
  readonly version: string;
}

export interface EmbeddingCapability {
  readonly model: InferenceModel & {
    readonly dimensions: number;
    readonly normalization: 'none' | 'l2';
  };
  readonly limits: {
    readonly maxItems: number;
    readonly maxTextBytes: number;
    readonly timeoutMs: number;
  };
}

export interface EmbeddingRequest {
  readonly kind: 'document' | 'query';
  readonly texts: readonly string[];
}

export interface EmbeddingResult {
  readonly model: EmbeddingCapability['model'];
  readonly vectors: readonly Float32Array[];
}

export interface TranscriptionCapability {
  readonly model: InferenceModel;
  readonly sampleRatesHz: readonly number[];
  readonly maxChannels: number;
  readonly limits: {
    readonly maxDurationMs: number;
    readonly maxInputBytes: number;
    readonly maxSegments: number;
    readonly maxSegmentTextBytes: number;
    readonly timeoutMs: number;
  };
}

export interface TranscriptionRequest {
  readonly samples: Float32Array;
  readonly sampleRateHz: number;
  readonly channels: number;
}

export interface TranscriptSegment {
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
  readonly language?: string;
  readonly speaker?: string;
  readonly confidence?: number;
}

export interface Transcript {
  readonly status: 'complete' | 'partial' | 'truncated';
  readonly segments: readonly TranscriptSegment[];
  readonly language?: string;
  readonly speech?: 'speech' | 'no-speech' | 'silence' | 'music';
}

export interface TranscriptionResult extends Transcript {
  readonly model: InferenceModel;
}

interface InferenceRuntime {
  dispose(): void | Promise<void>;
}

export interface EmbeddingRuntime extends InferenceRuntime {
  embed(request: EmbeddingRequest, signal: AbortSignal): Promise<readonly Float32Array[]>;
}

export interface TranscriptionRuntime extends InferenceRuntime {
  transcribe(request: TranscriptionRequest, signal: AbortSignal): Promise<Transcript>;
}

export interface InferenceProvider<Capability, Runtime extends InferenceRuntime> {
  readonly kind: 'local' | 'remote';
  readonly available: boolean;
  readonly capability: Capability;
  load(signal: AbortSignal): Promise<Runtime>;
}

export interface InferenceOptions {
  readonly embedding?: InferenceProvider<EmbeddingCapability, EmbeddingRuntime>;
  readonly transcription?: InferenceProvider<TranscriptionCapability, TranscriptionRuntime>;
  readonly allowRemote?: boolean;
}

export type InferenceCapabilityStatus<Capability> =
  | { readonly status: 'missing' }
  | {
      readonly status: 'available' | 'unavailable' | 'remote-disabled';
      readonly kind: 'local' | 'remote';
      readonly capability: Capability;
    };

export type InferenceErrorCode = 'provider_unavailable' | 'invalid_input' | 'limit_exceeded'
  | 'invalid_result' | 'cancelled' | 'timeout';

export class InferenceError extends Error {
  constructor(readonly code: InferenceErrorCode, message: string) {
    super(message);
    this.name = 'InferenceError';
  }
}

export interface InferenceClient {
  getCapabilities(): {
    embedding: InferenceCapabilityStatus<EmbeddingCapability>;
    transcription: InferenceCapabilityStatus<TranscriptionCapability>;
  };
  embed(request: EmbeddingRequest, signal?: AbortSignal): Promise<EmbeddingResult>;
  embedBatches(
    requests: Iterable<EmbeddingRequest>, onResult: (result: EmbeddingResult) => void, signal?: AbortSignal
  ): Promise<void>;
  transcribe(request: TranscriptionRequest, signal?: AbortSignal): Promise<TranscriptionResult>;
}

export function createInferenceClient(options: InferenceOptions = {}): InferenceClient {
  const { embedding, transcription, allowRemote } = options;

  function describe<Capability>(
    provider?: InferenceProvider<Capability, InferenceRuntime>
  ): InferenceCapabilityStatus<Capability> {
    if (!provider) return { status: 'missing' };
    const { kind, capability, available } = provider;
    const status = kind === 'remote' && allowRemote !== true ? 'remote-disabled'
      : available ? 'available' : 'unavailable';
    return { status, kind, capability };
  }

  function requireProvider<Capability, Runtime extends InferenceRuntime>(
    name: string, provider?: InferenceProvider<Capability, Runtime>
  ): InferenceProvider<Capability, Runtime> {
    const { status } = describe(provider);
    if (!provider || status !== 'available') {
      throw new InferenceError('provider_unavailable', `${name} provider is ${status}.`);
    }
    return provider;
  }

  return {
    getCapabilities: () => ({
      embedding: describe(embedding),
      transcription: describe(transcription)
    }),
    async embed(request, signal) {
      checkCancelled(signal);
      const provider = requireProvider('Embedding', embedding);
      const capability = provider.capability;
      const batch = prepareEmbedding(request, capability);
      return withRuntime(provider, capability.limits.timeoutMs, signal, (runtime, active) =>
        embedBatch(runtime, batch, capability.model, active));
    },
    async embedBatches(requests, onResult, signal) {
      checkCancelled(signal);
      const provider = requireProvider('Embedding', embedding);
      const capability = provider.capability;
      const batches = requests[Symbol.iterator]();
      let done = false;
      try {
        const first = batches.next();
        if (first.done) {
          done = true;
          return;
        }
        let batch = prepareEmbedding(first.value, capability);
        await withRuntime(provider, capability.limits.timeoutMs, signal, async (runtime, active) => {
          for (;;) {
            const result = await embedBatch(runtime, batch, capability.model, active);
            active.throwIfAborted();
            onResult(result);
            active.throwIfAborted();
            const next = batches.next();
            if (next.done) {
              done = true;
              break;
            }
            batch = prepareEmbedding(next.value, capability);
          }
        });
      } finally {
        if (!done) batches.return?.();
      }
    },
    async transcribe(request, signal) {
      checkCancelled(signal);
      const provider = requireProvider('Transcription', transcription);
      const { model, limits, sampleRatesHz, maxChannels } = provider.capability;
      checkLimits([maxChannels, limits.maxDurationMs, limits.maxInputBytes, limits.maxSegments,
        limits.maxSegmentTextBytes], limits.timeoutMs);
      const { samples, sampleRateHz, channels } = request;
      if (!isFloat32(samples) || !positiveInteger(channels) || channels > maxChannels
          || !positiveInteger(sampleRateHz) || !sampleRatesHz.includes(sampleRateHz)
          || !samples.length || samples.length % channels !== 0) {
        throw new InferenceError('invalid_input', 'Expected interleaved Float32 PCM at a supported rate and channel count.');
      }
      const durationMs = (samples.length / channels) * 1000 / sampleRateHz;
      if (durationMs > limits.maxDurationMs || samples.byteLength > limits.maxInputBytes) {
        throw new InferenceError('limit_exceeded', 'PCM exceeds its duration or byte limit.');
      }
      if (!samples.every(Number.isFinite)) {
        throw new InferenceError('invalid_input', 'PCM samples must be finite.');
      }
      return withRuntime(provider, limits.timeoutMs, signal, async (runtime, active) => {
        const transcript = await runtime.transcribe({ samples, sampleRateHz, channels }, active);
        active.throwIfAborted();
        if (!transcript) throw new InferenceError('invalid_result', 'Provider returned no transcript.');
        const { status, segments, language, speech } = transcript;
        if ((status !== 'complete' && status !== 'partial' && status !== 'truncated')
            || !Array.isArray(segments) || segments.length > Math.min(limits.maxSegments, 4096)
            || !validTranscriptLabel(language)
            || (speech !== undefined && speech !== 'speech'
              && ((speech !== 'no-speech' && speech !== 'silence' && speech !== 'music') || segments.length !== 0))) {
          throw new InferenceError('invalid_result', 'Transcript has an invalid status, segment count or metadata.');
        }
        const encoder = new TextEncoder();
        const copiedSegments: TranscriptSegment[] = [];
        let remainingTextBytes = 1024 * 1024;
        let previousStart = 0;
        for (const segment of segments) {
          if (!segment) throw new InferenceError('invalid_result', 'Transcript has a missing segment.');
          const { startMs, endMs, text, language, speaker, confidence } = segment;
          const textLimit = Math.min(limits.maxSegmentTextBytes, 16 * 1024, remainingTextBytes);
          const textBytes = typeof text === 'string' ? utf8SizeWithin(text, textLimit, encoder) : Infinity;
          if (!Number.isFinite(startMs) || !Number.isFinite(endMs)
              || startMs < previousStart || endMs <= startMs || endMs > durationMs
              || textBytes > textLimit
              || !validTranscriptLabel(language) || !validTranscriptLabel(speaker)
              || (confidence !== undefined && (!Number.isFinite(confidence) || confidence < 0 || confidence > 1))) {
            throw new InferenceError('invalid_result', 'Transcript has an invalid timestamp, segment text or metadata.');
          }
          previousStart = startMs;
          remainingTextBytes -= textBytes;
          copiedSegments.push({ startMs, endMs, text,
            ...(language === undefined ? {} : { language }),
            ...(speaker === undefined ? {} : { speaker }),
            ...(confidence === undefined ? {} : { confidence }) });
        }
        return { model, status, segments: copiedSegments,
          ...(language === undefined ? {} : { language }), ...(speech === undefined ? {} : { speech }) };
      });
    }
  };
}

function prepareEmbedding(request: EmbeddingRequest, { model, limits }: EmbeddingCapability): EmbeddingRequest {
  checkLimits([model.dimensions, limits.maxItems, limits.maxTextBytes], limits.timeoutMs);
  const { kind, texts } = request;
  if ((kind !== 'document' && kind !== 'query') || !Array.isArray(texts) || !texts.length) {
    throw new InferenceError('invalid_input', 'Expected a non-empty document or query text batch.');
  }
  if (texts.length > limits.maxItems) {
    throw new InferenceError('limit_exceeded', 'Embedding batch exceeds its item limit.');
  }
  const encoder = new TextEncoder();
  let remaining = limits.maxTextBytes;
  for (const value of texts) {
    if (typeof value !== 'string') throw new InferenceError('invalid_input', 'Embedding inputs must be strings.');
    remaining -= utf8SizeWithin(value, remaining, encoder);
    if (remaining < 0) throw new InferenceError('limit_exceeded', 'Embedding batch exceeds its UTF-8 byte limit.');
  }
  return { kind, texts: texts.slice() };
}

async function embedBatch(
  runtime: EmbeddingRuntime, batch: EmbeddingRequest, model: EmbeddingCapability['model'], signal: AbortSignal
): Promise<EmbeddingResult> {
  const count = batch.texts.length;
  const result = await runtime.embed(batch, signal);
  signal.throwIfAborted();
  if (!Array.isArray(result) || result.length !== count) {
    throw new InferenceError('invalid_result', 'Expected one embedding vector per input.');
  }
  const vectors: Float32Array[] = [];
  for (const vector of result) {
    if (!isFloat32(vector) || vector.length !== model.dimensions || !vector.every(Number.isFinite)) {
      throw new InferenceError('invalid_result', 'Embedding vectors must match the model dimensions and be finite.');
    }
    vectors.push(new Float32Array(vector));
  }
  return { model, vectors };
}

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function validTranscriptLabel(value: string | undefined): boolean {
  return value === undefined || (typeof value === 'string' && value.length > 0 && value.length <= 128);
}

function checkLimits(sizes: readonly number[], timeoutMs: number): void {
  if (!sizes.every(positiveInteger) || !positiveInteger(timeoutMs) || timeoutMs > 2_147_483_647) {
    throw new InferenceError('provider_unavailable', 'Provider has invalid inference limits.');
  }
}

function isFloat32(value: unknown): value is Float32Array {
  return ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Float32Array]';
}

function utf8SizeWithin(text: string, limit: number, encoder: TextEncoder): number {
  return text.length > limit ? text.length : encoder.encode(text).byteLength;
}

function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new InferenceError('cancelled', 'Inference was cancelled.');
}

async function withRuntime<Runtime extends InferenceRuntime, Result>(
  provider: InferenceProvider<unknown, Runtime>,
  timeoutMs: number,
  parent: AbortSignal | undefined,
  run: (runtime: Runtime, signal: AbortSignal) => Promise<Result>
): Promise<Result> {
  const controller = new AbortController();
  const { signal } = controller;
  const deadline = performance.now() + timeoutMs;
  const cancel = () => controller.abort(new InferenceError('cancelled', 'Inference was cancelled.'));
  const expire = () => controller.abort(new InferenceError('timeout', 'Inference exceeded its time limit.'));
  const checkDeadline = () => {
    if (performance.now() >= deadline) expire();
    signal.throwIfAborted();
  };

  let runtime: Runtime | undefined;
  let disposal: Promise<void> | undefined;
  function dispose() {
    const loaded = runtime;
    if (loaded) return disposal ??= Promise.resolve().then(() => loaded.dispose());
  }

  let rejectCancellation!: (reason: unknown) => void;
  const cancelled = new Promise<never>((_resolve, reject) => { rejectCancellation = reject; });
  const onAbort = () => rejectCancellation(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  const timeout = setTimeout(expire, timeoutMs);
  parent?.addEventListener('abort', cancel, { once: true });
  if (parent?.aborted) cancel();

  const work = (async () => {
    try {
      checkDeadline();
      runtime = await provider.load(signal);
      checkDeadline();
      const result = await run(runtime, signal);
      checkDeadline();
      await dispose();
      checkDeadline();
      return result;
    } catch (error) {
      // Preserve the operation error if cleanup also fails.
      await dispose()?.catch(() => {});
      checkDeadline();
      throw error;
    }
  })();
  try {
    return await Promise.race([cancelled, work]);
  } finally {
    clearTimeout(timeout);
    parent?.removeEventListener('abort', cancel);
    signal.removeEventListener('abort', onAbort);
    if (signal.aborted) void dispose()?.catch(() => {});
  }
}
