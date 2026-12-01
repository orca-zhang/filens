import { MEDIA_LIMITS, type BoundedMediaSource } from './engine-snapshot/core';

export type MediaTranscriptionErrorCode = 'unsupported_input' | 'invalid_media' | 'limit_exceeded'
  | 'decode_timeout' | 'decode_failed' | 'provider_unavailable' | 'inference_timeout';

export class MediaTranscriptionError extends Error {
  constructor(readonly code: MediaTranscriptionErrorCode, message: string) {
    super(message);
    this.name = 'MediaTranscriptionError';
  }
}

export interface DecodedAudio {
  samples: Float32Array;
  startMs: number;
  truncated: boolean;
  silent: boolean;
}

export interface PcmBudget {
  rate: number;
  frames: number;
}

// Each input frame contributes to the output according to its time overlap.
export class MonoPcm {
  private readonly output: Float32Array;
  private readonly truncated: boolean;
  private written = 0;
  private weight = 0;
  private sum = 0;
  private signal = false;

  constructor(private readonly inputRate: number, inputFrames: number, private readonly budget: PcmBudget) {
    const frames = Math.floor(inputFrames * budget.rate / inputRate);
    if (frames < 1) throw new MediaTranscriptionError('invalid_media', 'Audio track has no usable PCM frames.');
    this.output = new Float32Array(Math.min(frames, budget.frames));
    this.truncated = frames > budget.frames;
  }

  get full(): boolean { return this.written === this.output.length; }

  add(value: number, hasSignal: boolean): void {
    this.signal ||= hasSignal;
    let remaining = this.budget.rate;
    while (remaining > 0 && !this.full) {
      const part = Math.min(remaining, this.inputRate - this.weight);
      this.sum += value * part;
      this.weight += part;
      remaining -= part;
      if (this.weight === this.inputRate) {
        this.output[this.written++] = this.sum / this.inputRate;
        this.weight = 0;
        this.sum = 0;
      }
    }
  }

  result(startMs: number, truncated = this.truncated): DecodedAudio {
    if (!this.written) throw new MediaTranscriptionError('invalid_media', 'Audio decoder returned no usable PCM.');
    return { samples: this.output.subarray(0, this.written), startMs,
      truncated: truncated || this.truncated, silent: !this.signal };
  }

  clear(): void { this.output.fill(0); }
}

export function isWave(bytes: Uint8Array): boolean {
  return bytes.length === 12 && fourCC(bytes, 0) === 'RIFF' && fourCC(bytes, 8) === 'WAVE';
}

function fourCC(bytes: Uint8Array, offset = 0): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

async function read(source: BoundedMediaSource, start: number, length: number, signal: AbortSignal): Promise<Uint8Array> {
  signal.throwIfAborted();
  const bytes = await source.read(start, start + length, signal);
  if (bytes.length !== length) throw new MediaTranscriptionError('invalid_media', 'Truncated WAVE data.');
  return bytes;
}

const WAVE_GUID_TAIL = [0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113];

function waveFormat(bytes: Uint8Array) {
  const data = view(bytes);
  let tag = data.getUint16(0, true);
  const channels = data.getUint16(2, true);
  const rate = data.getUint32(4, true);
  const byteRate = data.getUint32(8, true);
  const align = data.getUint16(12, true);
  const bits = data.getUint16(14, true);
  if (tag === 0xfffe && bytes.length >= 40 && data.getUint16(16, true) >= 22
      && data.getUint16(18, true) > 0 && data.getUint16(18, true) <= bits
      && WAVE_GUID_TAIL.every((value, index) => value === bytes[28 + index])) {
    tag = data.getUint32(24, true);
  }
  if (!((tag === 1 && [8, 16, 24, 32].includes(bits)) || (tag === 3 && bits === 32))
      || channels < 1 || channels > 8 || rate < 8000 || rate > 192000) {
    throw new MediaTranscriptionError('unsupported_input', 'Unsupported WAVE encoding, channel count or sample rate.');
  }
  if (align !== channels * bits / 8 || byteRate !== align * rate) {
    throw new MediaTranscriptionError('invalid_media', 'Invalid WAVE block alignment or byte rate.');
  }
  const sample = tag === 3 ? (chunk: DataView, at: number) => chunk.getFloat32(at, true)
    : bits === 8 ? (chunk: DataView, at: number) => (chunk.getUint8(at) - 128) / 128
    : bits === 16 ? (chunk: DataView, at: number) => chunk.getInt16(at, true) / 32768
    : bits === 24 ? (chunk: DataView, at: number) =>
      (chunk.getUint16(at, true) + chunk.getInt8(at + 2) * 65536) / 8388608
    : (chunk: DataView, at: number) => chunk.getInt32(at, true) / 2147483648;
  return { channels, rate, align, sample, sampleBytes: bits / 8 };
}

export async function decodeWave(
  source: BoundedMediaSource, header: Uint8Array, budget: PcmBudget, signal: AbortSignal
): Promise<DecodedAudio> {
  const end = 8 + view(header).getUint32(4, true);
  if (end < 12 || (source.size !== undefined && end > source.size)) {
    throw new MediaTranscriptionError('invalid_media', 'Invalid WAVE RIFF size.');
  }
  let format: ReturnType<typeof waveFormat> | undefined;
  let offset = 12;
  for (let chunks = 0; offset + 8 <= end && chunks < 1024; chunks++) {
    const bytes = await read(source, offset, 8, signal);
    const id = fourCC(bytes);
    const size = view(bytes).getUint32(4, true);
    const start = offset + 8;
    offset = start + size + (size % 2);
    if (offset > end) throw new MediaTranscriptionError('invalid_media', 'WAVE chunk exceeds the RIFF size.');
    if (id === 'fmt ' && !format && size >= 16) {
      format = waveFormat(await read(source, start, Math.min(size, 40), signal));
    } else if (id === 'data') {
      if (!format || size === 0 || size % format.align !== 0) {
        throw new MediaTranscriptionError('invalid_media', 'WAVE data has no valid format or ends mid-frame.');
      }
      const { channels, rate, align, sample, sampleBytes } = format;
      const pcm = new MonoPcm(rate, size / align, budget);
      const framesPerRead = Math.floor(Math.min(MEDIA_LIMITS.readBytes, 256 * 1024) / align);
      let remaining = Math.min(size / align, Math.ceil(budget.frames * rate / budget.rate));
      let position = start;
      try {
        while (!pcm.full && remaining > 0) {
          const frames = Math.min(framesPerRead, remaining);
          const data = view(await read(source, position, frames * align, signal));
          for (let i = 0; i < frames && !pcm.full; i++) {
            let sum = 0;
            let hasSignal = false;
            for (let channel = 0; channel < channels; channel++) {
              const value = sample(data, i * align + channel * sampleBytes);
              if (!Number.isFinite(value)) throw new MediaTranscriptionError('invalid_media', 'Non-finite WAVE sample.');
              sum += value;
              hasSignal ||= value !== 0;
            }
            pcm.add(sum / channels, hasSignal);
          }
          position += frames * align;
          remaining -= frames;
        }
        return pcm.result(0);
      } catch (error) {
        pcm.clear();
        throw error;
      }
    }
  }
  throw new MediaTranscriptionError('invalid_media', 'WAVE data chunk was missing from the bounded header scan.');
}
