import { describe, expect, it, vi } from 'vitest';
import { createInferenceClient, type EmbeddingCapability, type EmbeddingRuntime, type InferenceProvider,
  type Transcript, type TranscriptionCapability, type TranscriptionRuntime } from '../src/inference';

const embeddingCapability: EmbeddingCapability = {
  model: { id: 'test-embedding', version: '1', dimensions: 2, normalization: 'l2' },
  limits: { maxItems: 2, maxTextBytes: 8, timeoutMs: 1_000 }
};
const transcriptionCapability: TranscriptionCapability = {
  model: { id: 'test-transcription', version: '1' },
  sampleRatesHz: [16_000, 48_000],
  maxChannels: 2,
  limits: { maxDurationMs: 100, maxInputBytes: 8_000, maxSegments: 2, maxSegmentTextBytes: 8, timeoutMs: 1_000 }
};

const query = { kind: 'query', texts: ['hello'] } as const;
const audio = { samples: new Float32Array(1_600), sampleRateHz: 16_000, channels: 1 };
const makeEmbedding = (runtime: Partial<EmbeddingRuntime> = {}) => ({
  kind: 'local', available: true, capability: embeddingCapability,
  load: vi.fn(async (_signal: AbortSignal): Promise<EmbeddingRuntime> => ({
    embed: async request => request.texts.map(() => Float32Array.of(1, 0)),
    dispose: () => {},
    ...runtime
  }))
} satisfies InferenceProvider<EmbeddingCapability, EmbeddingRuntime>);
const makeTranscription = (runtime: Partial<TranscriptionRuntime> = {}) => ({
  kind: 'local', available: true, capability: transcriptionCapability,
  load: vi.fn(async (_signal: AbortSignal): Promise<TranscriptionRuntime> => ({
    transcribe: async () => ({ status: 'complete', segments: [{ startMs: 0, endMs: 100, text: 'hello' }] }),
    dispose: () => {},
    ...runtime
  }))
} satisfies InferenceProvider<TranscriptionCapability, TranscriptionRuntime>);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe('optional inference', () => {
  it('describes models without loading and requires explicit permission for remote providers', async () => {
    const embedding = { ...makeEmbedding(), kind: 'remote' } as const;
    const transcription = { ...makeTranscription(), available: false };
    const client = createInferenceClient({ embedding, transcription });
    expect(client.getCapabilities()).toEqual({
      embedding: { status: 'remote-disabled', kind: 'remote', capability: embeddingCapability },
      transcription: { status: 'unavailable', kind: 'local', capability: transcriptionCapability }
    });
    await expect(client.embed(query)).rejects.toMatchObject({ code: 'provider_unavailable' });
    await expect(client.transcribe(audio)).rejects.toMatchObject({ code: 'provider_unavailable' });
    const unconfigured = createInferenceClient();
    expect(unconfigured.getCapabilities().embedding.status).toBe('missing');
    await expect(unconfigured.embed(query)).rejects.toMatchObject({ code: 'provider_unavailable' });
    expect(embedding.load).not.toHaveBeenCalled();
    expect(transcription.load).not.toHaveBeenCalled();

    const enabled = createInferenceClient({ embedding, allowRemote: true });
    expect(enabled.getCapabilities().embedding.status).toBe('available');
    expect(embedding.load).not.toHaveBeenCalled();
    await expect(enabled.embed(query)).resolves.toMatchObject({ model: embeddingCapability.model });
    expect(embedding.load).toHaveBeenCalledOnce();
  });

  it('checks text bytes and batch size before loading a provider', async () => {
    const embedding = makeEmbedding();
    const client = createInferenceClient({ embedding });
    await expect(client.embed({ ...query, texts: ['中文🦀'] })).rejects.toMatchObject({ code: 'limit_exceeded' });
    await expect(client.embed({ ...query, texts: ['a', 'b', 'c'] })).rejects.toMatchObject({ code: 'limit_exceeded' });
    await expect(client.embed({ ...query, texts: [] })).rejects.toMatchObject({ code: 'invalid_input' });
    expect(embedding.load).not.toHaveBeenCalled();
    await expect(client.embed({ ...query, texts: ['🦀', '中a'] })).resolves.toMatchObject({
      vectors: [Float32Array.of(1, 0), Float32Array.of(1, 0)]
    });
  });

  it('uses request-local runtimes and returns vectors that survive their disposal', async () => {
    const vector = Float32Array.of(1, 0);
    const embed = vi.fn(async () => [vector]);
    const dispose = vi.fn(async () => { vector.fill(0); });
    const embedding = makeEmbedding({ embed, dispose });
    const client = createInferenceClient({ embedding });
    const document = { kind: 'document', texts: ['document'] } as const;

    await expect(client.embed(document)).resolves.toEqual({
      model: embeddingCapability.model, vectors: [Float32Array.of(1, 0)]
    });
    expect(embed).toHaveBeenCalledWith(document, embedding.load.mock.calls[0][0]);
    expect(dispose).toHaveBeenCalledOnce();
    vector.set([0, 1]);
    await expect(client.embed(query)).resolves.toMatchObject({ vectors: [Float32Array.of(0, 1)] });
    expect(embedding.load).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it.each([[], [Float32Array.of(1)], [Float32Array.of(Infinity, 0)]])(
    'rejects malformed embedding results and releases the runtime',
    async (...vectors) => {
      const dispose = vi.fn();
      const client = createInferenceClient({ embedding: makeEmbedding({ embed: async () => vectors, dispose }) });
      await expect(client.embed(query)).rejects.toMatchObject({ code: 'invalid_result' });
      expect(dispose).toHaveBeenCalledOnce();
    }
  );

  it('validates supported PCM, duration, byte count and complete channel frames before loading', async () => {
    const transcription = makeTranscription();
    const client = createInferenceClient({ transcription });
    await expect(client.transcribe({ ...audio, sampleRateHz: 8_000 })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(client.transcribe({ ...audio, channels: 3 })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(client.transcribe({ ...audio, channels: 2, samples: Float32Array.of(0) }))
      .rejects.toMatchObject({ code: 'invalid_input' });
    await expect(client.transcribe({ ...audio, samples: Float32Array.of(NaN) }))
      .rejects.toMatchObject({ code: 'invalid_input' });
    await expect(client.transcribe({ ...audio, samples: new Float32Array(1_601) }))
      .rejects.toMatchObject({ code: 'limit_exceeded' });
    await expect(client.transcribe({ ...audio, channels: 2, sampleRateHz: 48_000, samples: new Float32Array(2_002) }))
      .rejects.toMatchObject({ code: 'limit_exceeded' });
    expect(transcription.load).not.toHaveBeenCalled();
    await expect(client.transcribe(audio)).resolves.toEqual({
      model: transcriptionCapability.model, status: 'complete', segments: [{ startMs: 0, endMs: 100, text: 'hello' }]
    });
  });

  it('preserves partial transcripts and validates timestamp and segment limits', async () => {
    const segment = { startMs: 0, endMs: 50, text: '中🦀' };
    const transcribe = vi.fn<TranscriptionRuntime['transcribe']>();
    const client = createInferenceClient({ transcription: makeTranscription({ transcribe }) });
    transcribe.mockResolvedValueOnce({ status: 'partial', segments: [segment] });
    await expect(client.transcribe(audio)).resolves.toEqual({
      model: transcriptionCapability.model, status: 'partial', segments: [segment]
    });
    const invalid: Transcript['segments'][] = [
      [{ ...segment, endMs: 101 }],
      [segment, segment, segment],
      [{ ...segment, text: '中文🦀' }],
      [{ ...segment, startMs: 10 }, segment]
    ];
    for (const segments of invalid) {
      transcribe.mockResolvedValueOnce({ status: 'truncated', segments });
      await expect(client.transcribe(audio)).rejects.toMatchObject({ code: 'invalid_result' });
    }
  });

  it('rejects pre-cancelled requests and disposes a runtime that resolves late without running it', async () => {
    const loaded = deferred<EmbeddingRuntime>();
    const embedding = makeEmbedding();
    embedding.load.mockReturnValue(loaded.promise);
    const client = createInferenceClient({ embedding });
    const controller = new AbortController();
    const request = client.embed(query, controller.signal);
    controller.abort();
    await expect(request).rejects.toMatchObject({ code: 'cancelled' });
    await expect(client.embed(query, controller.signal)).rejects.toMatchObject({ code: 'cancelled' });
    expect(embedding.load).toHaveBeenCalledOnce();
    expect(embedding.load.mock.calls[0][0].aborted).toBe(true);

    const dispose = vi.fn();
    const embed = vi.fn();
    loaded.resolve({ dispose, embed });
    await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce());
    expect(embed).not.toHaveBeenCalled();
  });

  it('times out stalled inference and invokes disposal even when the provider is still working', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const stalled = deferred<readonly Float32Array[]>();
      const dispose = vi.fn();
      const embed = vi.fn(() => stalled.promise);
      const embedding = makeEmbedding({ embed, dispose });
      const client = createInferenceClient({ embedding });
      const check = expect(client.embed(query)).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(embeddingCapability.limits.timeoutMs);
      await check;
      expect(embed).toHaveBeenCalledOnce();
      expect(embedding.load.mock.calls[0][0].reason).toMatchObject({ code: 'timeout' });
      expect(dispose).toHaveBeenCalledOnce();
      stalled.resolve([Float32Array.of(1, 0)]);
      await vi.advanceTimersByTimeAsync(0);
      expect(dispose).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('releases after provider failure and preserves the provider error', async () => {
    const failure = new Error('provider failed');
    const dispose = vi.fn(async () => { throw new Error('disposal failed'); });
    const client = createInferenceClient({
      embedding: makeEmbedding({ embed: async () => { throw failure; }, dispose })
    });
    await expect(client.embed(query)).rejects.toBe(failure);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('settles cancellation during asynchronous disposal', async () => {
    const disposal = deferred<void>();
    const dispose = vi.fn(() => disposal.promise);
    const client = createInferenceClient({ embedding: makeEmbedding({ dispose }) });
    const controller = new AbortController();
    const request = client.embed(query, controller.signal);
    await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce());
    controller.abort();
    await expect(request).rejects.toMatchObject({ code: 'cancelled' });
    disposal.resolve();
    expect(dispose).toHaveBeenCalledOnce();
  });
});
