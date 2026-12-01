// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createInferenceClient, type TranscriptionRuntime } from '@filens/core/inference';
import { transcribeMedia, transcriptToSearchSource, transcriptToWebVtt } from '../src/transcription';

function wave({
  frames = 2400, rate = 24000, channels = 2, bits = 16, tag = 1, silent = false, junk = 3, extensible = false
} = {}) {
  const align = channels * bits / 8;
  const fmtSize = extensible ? 40 : 16;
  const dataHeader = 28 + fmtSize + junk + (junk % 2);
  const output = new Uint8Array(dataHeader + 8 + frames * align + (frames * align % 2));
  const data = new DataView(output.buffer);
  const put = (at: number, value: string) => output.set(new TextEncoder().encode(value), at);
  put(0, 'RIFF');
  data.setUint32(4, output.length - 8, true);
  put(8, 'WAVEJUNK');
  data.setUint32(16, junk, true);
  const fmt = 20 + junk + (junk % 2);
  put(fmt, 'fmt ');
  data.setUint32(fmt + 4, fmtSize, true);
  data.setUint16(fmt + 8, extensible ? 0xfffe : tag, true);
  data.setUint16(fmt + 10, channels, true);
  data.setUint32(fmt + 12, rate, true);
  data.setUint32(fmt + 16, rate * align, true);
  data.setUint16(fmt + 20, align, true);
  data.setUint16(fmt + 22, bits, true);
  if (extensible) {
    data.setUint16(fmt + 24, 22, true);
    data.setUint16(fmt + 26, bits, true);
    data.setUint32(fmt + 32, tag, true);
    output.set([0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113], fmt + 36);
  }
  put(dataHeader, 'data');
  data.setUint32(dataHeader + 4, frames * align, true);
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      const offset = dataHeader + 8 + frame * align + channel * bits / 8;
      const value = silent ? 0 : channel ? 0 : frame % 3 === 0 ? .75 : .375;
      if (tag === 3) data.setFloat32(offset, value, true);
      else if (bits === 8) data.setUint8(offset, 128 + value * 128);
      else if (bits === 16) data.setInt16(offset, value * 32768, true);
      else if (bits === 24) {
        data.setUint16(offset, value * 8388608, true);
        data.setInt8(offset + 2, (value * 8388608) >> 16);
      } else data.setInt32(offset, value * 2147483648, true);
    }
  }
  return output;
}

const transcribe: TranscriptionRuntime['transcribe'] = async ({ samples, sampleRateHz }) => ({
  status: 'complete', language: 'zh', speech: 'speech', segments: [{
    text: '海龟 <s> --> 海', startMs: 0, endMs: samples.length / sampleRateHz * 1000, speaker: 'Speaker 1', confidence: .8
  }]
});

function provider(
  run: TranscriptionRuntime['transcribe'] = transcribe,
  limits: Partial<{ maxDurationMs: number; maxInputBytes: number; timeoutMs: number }> = {}
) {
  const dispose = vi.fn();
  const load = vi.fn(async () => ({ transcribe: run, dispose }));
  const inference = createInferenceClient({ transcription: { kind: 'local', available: true, load, capability: {
    model: { id: 'test-asr', version: '1' }, sampleRatesHz: [48000, 16000], maxChannels: 1,
    limits: { maxDurationMs: 120_000, maxInputBytes: 8 * 1024 * 1024,
      maxSegments: 20, maxSegmentTextBytes: 64, timeoutMs: 1000, ...limits }
  } } });
  return { inference, load, dispose };
}

describe('shared media transcription', () => {
  it.each([{ bits: 8 }, { bits: 16 }, { bits: 24, extensible: true }, { bits: 32 }, { bits: 32, tag: 3 }])(
    'decodes and resamples WAVE %j while preserving source bytes and clearing PCM', async format => {
      const run = vi.fn<TranscriptionRuntime['transcribe']>(async (request, signal) => {
        expect(request).toMatchObject({ channels: 1, sampleRateHz: 16000, samples: expect.any(Float32Array) });
        expect(request.samples.length).toBe(1600);
        expect([...request.samples.subarray(0, 4)]).toEqual([.3125, .1875, .3125, .1875]);
        return transcribe(request, signal);
      });
      const { inference, load, dispose } = provider(run);
      const source = wave(format);
      const original = source.slice();
      const result = await transcribeMedia(source, { sourcePath: '记录.wav', inference });
      expect(result).toMatchObject({ sourcePath: '记录.wav', status: 'complete', speech: 'speech',
        audioStartMs: 0, audioEndMs: 100, language: 'zh', segments: [{ speaker: 'Speaker 1', confidence: .8 }] });
      expect(source).toEqual(original);
      expect(run.mock.calls[0][0].samples.some(Boolean)).toBe(false);
      expect(load).toHaveBeenCalledOnce();
      expect(dispose).toHaveBeenCalledOnce();
    }
  );

  it('reads just the bounded prefix and preserves model partial and input truncation together', async () => {
    const full = wave({ frames: 24_000 });
    const close = vi.fn();
    const read = vi.fn(async (start: number, end: number) => full.subarray(start, end));
    const fixture = { identity: 'bounded', size: full.length, close, read };
    const run = vi.fn<TranscriptionRuntime['transcribe']>(async () => ({ status: 'partial', segments: [] }));
    const { inference } = provider(run, { maxInputBytes: 3200 });
    const result = await transcribeMedia(fixture, { sourcePath: 'long.wav', inference });
    expect(result).toMatchObject({ status: 'partial', audioTruncated: true, audioEndMs: 50 });
    expect(read.mock.calls.at(-1)?.[1]).toBeLessThan(full.length / 10);
    expect(close).not.toHaveBeenCalled();
    expect(run.mock.calls[0][0].samples).toHaveLength(800);
  });

  it('reports digital silence without loading a model and propagates provider-labelled music', async () => {
    const { inference, load } = provider(async () => ({ status: 'complete', speech: 'music', segments: [] }));
    await expect(transcribeMedia(wave({ silent: true }), { sourcePath: 'silent.wav', inference })).resolves.toMatchObject({
      status: 'complete', speech: 'silence', segments: []
    });
    expect(load).not.toHaveBeenCalled();
    await expect(transcribeMedia(wave(), { sourcePath: 'music.wav', inference })).resolves.toMatchObject({
      status: 'complete', speech: 'music', segments: []
    });
    expect(load).toHaveBeenCalledOnce();
  });

  it('rejects missing providers, unsupported sources and truncated or invalid wave structure before inference', async () => {
    const { inference, load } = provider();
    const request = { inference, sourcePath: 'test.wav' };
    await expect(transcribeMedia(wave(), { ...request, inference: createInferenceClient() }))
      .rejects.toMatchObject({ code: 'provider_unavailable' });
    await expect(transcribeMedia(new Uint8Array(12), request)).rejects.toMatchObject({ code: 'unsupported_input' });
    await expect(transcribeMedia(wave().subarray(0, 70), request)).rejects.toMatchObject({ code: 'invalid_media' });
    await expect(transcribeMedia(wave({ tag: 7 }), request)).rejects.toMatchObject({ code: 'unsupported_input' });
    expect(load).not.toHaveBeenCalled();
  });

  it('cancels a pending range read and also disposes a stalled inference request', async () => {
    const controller = new AbortController();
    const { inference, load } = provider();
    const read = vi.fn(async () => new Promise<Uint8Array<ArrayBuffer>>(() => {}));
    const pending = transcribeMedia({ identity: 'range', read, close() {} }, {
      sourcePath: 'cancel.wav', inference, signal: controller.signal
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).toHaveBeenCalledOnce();
    expect(load).not.toHaveBeenCalled();

    const inferenceController = new AbortController();
    const work = vi.fn<TranscriptionRuntime['transcribe']>(async () => new Promise(() => {}));
    const stalled = provider(work);
    const recognizing = transcribeMedia(wave(), { sourcePath: 'cancel.wav',
      inference: stalled.inference, signal: inferenceController.signal });
    await vi.waitFor(() => expect(work).toHaveBeenCalledOnce());
    inferenceController.abort();
    await expect(recognizing).rejects.toMatchObject({ name: 'AbortError' });
    expect(stalled.dispose).toHaveBeenCalledOnce();
    expect(work.mock.calls[0][0].samples.some(Boolean)).toBe(false);
  });

  it('settles decode and provider deadlines and clears their PCM', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const { inference, load } = provider();
      const stalledSource = { identity: 'range', read: async () => new Promise<Uint8Array<ArrayBuffer>>(() => {}), close() {} };
      const decoding = expect(transcribeMedia(stalledSource, { sourcePath: 'stalled.wav', inference }))
        .rejects.toMatchObject({ code: 'decode_timeout' });
      await vi.advanceTimersByTimeAsync(10_000);
      await decoding;
      expect(load).not.toHaveBeenCalled();

      const work = vi.fn<TranscriptionRuntime['transcribe']>(async () => new Promise(() => {}));
      const bounded = provider(work, { timeoutMs: 20 });
      const inferring = expect(transcribeMedia(wave(), { sourcePath: 'timeout.wav', inference: bounded.inference }))
        .rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(20);
      await inferring;
      expect(bounded.dispose).toHaveBeenCalledOnce();
      expect(work.mock.calls[0][0].samples.some(Boolean)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('creates escaped subtitles and UTF-8 timeline citations', async () => {
    const { inference } = provider();
    const result = await transcribeMedia(wave(), { sourcePath: '海龟.wav', inference });
    expect(transcriptToWebVtt(result)).toBe('WEBVTT\n\n00:00:00.000 --> 00:00:00.100\n海龟 &lt;s&gt; --&gt; 海\n\n');
    const source = transcriptToSearchSource(result);
    expect(source).toMatchObject({ path: '海龟.wav', text: result.segments[0].text, complete: true,
      layout: { blocks: [{ startByte: 0, endByte: Buffer.byteLength(source.text), startMs: 0, endMs: 100 }] } });
  });
});
