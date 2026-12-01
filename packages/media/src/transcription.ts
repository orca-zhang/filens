import type { InferenceClient, InferenceModel, Transcript, TranscriptSegment } from '@filens/core/inference';
import type { SearchSource } from '@filens/converter-client/search';
import { createBrowserMediaSource, type BrowserMediaInput, type BrowserSourceOptions } from './browser-source';
import { decodeWave, isWave, MediaTranscriptionError, type DecodedAudio } from './audio-pcm';
import { cancellable, linkAbort, MEDIA_LIMITS } from './engine-snapshot/core';

export { MediaTranscriptionError, type MediaTranscriptionErrorCode } from './audio-pcm';

export interface MediaTranscriptionOptions extends BrowserSourceOptions {
  readonly sourcePath: string;
  readonly inference: Pick<InferenceClient, 'getCapabilities' | 'transcribe'>;
  readonly maxDurationMs?: number;
  readonly signal?: AbortSignal;
}

export interface MediaTranscript extends Transcript {
  readonly sourcePath: string;
  readonly audioStartMs: number;
  readonly audioEndMs: number;
  readonly audioTruncated: boolean;
  readonly model?: InferenceModel;
}

const MAX_DURATION_MS = 120_000;
const MAX_PCM_BYTES = 16 * 1024 * 1024;
const MAX_INFERENCE_MS = 120_000;

/** Decode the supported audio track locally and pass bounded mono PCM to the configured provider. */
export async function transcribeMedia(input: BrowserMediaInput, options: MediaTranscriptionOptions): Promise<MediaTranscript> {
  options.signal?.throwIfAborted();
  const { sourcePath, inference, maxDurationMs = MAX_DURATION_MS } = options;
  if (!sourcePath.trim() || !Number.isSafeInteger(maxDurationMs) || maxDurationMs <= 0) {
    throw new TypeError('A source path and positive transcription duration are required.');
  }
  const provider = inference.getCapabilities().transcription;
  if (provider.status !== 'available') {
    throw new MediaTranscriptionError('provider_unavailable', `Transcription provider is ${provider.status}.`);
  }
  const { sampleRatesHz, maxChannels, limits } = provider.capability;
  const rate = sampleRatesHz.includes(16000) ? 16000
    : sampleRatesHz.find(value => Number.isSafeInteger(value) && value >= 8000 && value <= 192000);
  const frameLimit = rate === undefined ? 0 : Math.min(
    Math.floor(rate * Math.min(maxDurationMs, MAX_DURATION_MS, limits.maxDurationMs) / 1000),
    Math.floor(Math.min(limits.maxInputBytes, MAX_PCM_BYTES) / Float32Array.BYTES_PER_ELEMENT)
  );
  if (rate === undefined || !Number.isSafeInteger(maxChannels) || maxChannels < 1
      || !Number.isSafeInteger(frameLimit) || frameLimit < 1) {
    throw new MediaTranscriptionError('limit_exceeded', 'Provider PCM settings cannot accept media transcription input.');
  }

  const source = createBrowserMediaSource(input, options);
  const decode = linkAbort(options.signal);
  const decodeTimer = setTimeout(() => decode.controller.abort(
    new MediaTranscriptionError('decode_timeout', 'Audio decoding exceeded its time limit.')
  ), MEDIA_LIMITS.operationTimeoutMs);
  let audio: DecodedAudio | undefined;
  try {
    const signal = decode.controller.signal;
    const header = await source.read(0, 12, signal);
    const budget = { rate, frames: frameLimit };
    if (isWave(header)) {
      audio = await decodeWave(source, header, budget, signal);
    } else if (String.fromCharCode(...header.subarray(4, 8)) === 'ftyp') {
      const { decodeMp4Audio } = await import('./audio-mp4');
      signal.throwIfAborted();
      audio = await decodeMp4Audio(source, budget, signal);
    } else {
      throw new MediaTranscriptionError('unsupported_input', 'Expected WAVE PCM or ISO BMFF with AAC-LC audio.');
    }
    signal.throwIfAborted();
  } catch (error) {
    audio?.samples.fill(0);
    decode.controller.signal.throwIfAborted();
    if (error instanceof MediaTranscriptionError) throw error;
    throw new MediaTranscriptionError('decode_failed', error instanceof Error ? error.message : 'Audio decoding failed.');
  } finally {
    clearTimeout(decodeTimer);
    decode.dispose();
    source.close();
  }

  const { samples, startMs, truncated, silent } = audio;
  const span = { sourcePath, audioStartMs: startMs, audioEndMs: startMs + samples.length * 1000 / rate,
    audioTruncated: truncated };
  const run = linkAbort(options.signal);
  const inferenceTimer = setTimeout(() => run.controller.abort(
    new MediaTranscriptionError('inference_timeout', 'Media transcription exceeded its time limit.')
  ), MAX_INFERENCE_MS);
  try {
    run.controller.signal.throwIfAborted();
    if (silent) return { ...span, status: truncated ? 'truncated' : 'complete', speech: 'silence', segments: [] };
    const result = await cancellable(inference.transcribe({ samples, channels: 1, sampleRateHz: rate },
      run.controller.signal), run.controller.signal, MAX_INFERENCE_MS);
    run.controller.signal.throwIfAborted();
    return {
      ...result, ...span,
      status: result.status === 'complete' && truncated ? 'truncated' : result.status,
      segments: result.segments.map(segment => ({ ...segment, startMs: startMs + segment.startMs, endMs: startMs + segment.endMs }))
    };
  } catch (error) {
    run.controller.signal.throwIfAborted();
    throw error;
  } finally {
    clearTimeout(inferenceTimer);
    run.dispose();
    if (samples.byteLength) samples.fill(0);
  }
}

/** Serialize segments as a WebVTT subtitle track on the source media timeline. */
export function transcriptToWebVtt(transcript: MediaTranscript): string {
  return 'WEBVTT\n\n' + transcript.segments.map(segment => {
    const start = Math.round(segment.startMs);
    const end = Math.max(start + 1, Math.round(segment.endMs));
    const text = segment.text.replace(/\r\n?|\n/g, ' ').replace(/&/g, '&amp;')
      .replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `${cueTime(start)} --> ${cueTime(end)}\n${text}\n\n`;
  }).join('');
}

function cueTime(ms: number): string {
  const unit = (value: number) => String(value).padStart(2, '0');
  return `${unit(Math.floor(ms / 3_600_000))}:${unit(Math.floor(ms / 60_000) % 60)}:${unit(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, '0')}`;
}

/** Reuse transcript text and timeline blocks as an extracted corpus source. */
export function transcriptToSearchSource(transcript: MediaTranscript): SearchSource {
  const encoder = new TextEncoder();
  let startByte = 0;
  const blocks = transcript.segments.map(segment => {
    const { text, language = transcript.language, ...timeline } = segment;
    const endByte = startByte + encoder.encode(text).byteLength;
    const block: Omit<TranscriptSegment, 'text'> & { startByte: number; endByte: number; source: string } =
      { ...timeline, ...(language === undefined ? {} : { language }), startByte, endByte, source: 'transcript' };
    startByte = endByte + 1;
    return block;
  });
  return {
    path: transcript.sourcePath, text: transcript.segments.map(segment => segment.text).join('\n'),
    complete: transcript.status === 'complete', textOnly: true, document: { blocks }, layout: { blocks }
  };
}
