import { cancellable, MEDIA_LIMITS, MediaFormatInspector, type BoundedMediaSource } from './engine-snapshot/core';
import { MediaTranscriptionError, MonoPcm, type DecodedAudio, type PcmBudget } from './audio-pcm';

const MAX_PACKET_BYTES = 64 * 1024;
const MAX_ENCODED_BYTES = 16 * 1024 * 1024;

interface DecoderDescriptionBox {
  esd?: { findDescriptor: (tag: number) => {
    findDescriptor: (tag: number) => { data: Uint8Array } | undefined;
  } | undefined };
}

export async function decodeMp4Audio(source: BoundedMediaSource, budget: PcmBudget, signal: AbortSignal): Promise<DecodedAudio> {
  if (typeof AudioDecoder === 'undefined' || typeof EncodedAudioChunk === 'undefined') {
    throw new MediaTranscriptionError('unsupported_input', 'This browser does not expose WebCodecs audio decoding.');
  }
  const { file, format, movie } = await new MediaFormatInspector().openMp4(source, signal);
  const track = format.tracks.find(item => item.kind === 'audio');
  const rate = track?.sampleRate;
  const channels = track?.channels;
  if (format.fragmented || !track || track.encrypted || track.codec !== 'mp4a.40.2'
      || rate === undefined || !Number.isInteger(rate) || rate < 8000 || rate > 96000
      || channels === undefined || !Number.isInteger(channels) || channels < 1 || channels > 8) {
    throw new MediaTranscriptionError('unsupported_input', 'Expected an unencrypted AAC-LC first audio track in non-fragmented MP4.');
  }
  const trackInfo = movie.tracks.find((item: { id: number }) => item.id === track.id);
  const entries = file.getTrackById(track.id).mdia.minf.stbl.stsd.entries;
  const entry = entries[0] as typeof entries[number] & {
    esds?: DecoderDescriptionBox;
    wave?: { esds?: DecoderDescriptionBox };
  };
  const description = (entry?.esds ?? entry?.wave?.esds)?.esd?.findDescriptor(4)?.findDescriptor(5)?.data;
  const samples = file.getTrackSamplesInfo(track.id);
  if (!trackInfo || entries.length !== 1 || !description?.length || description.length > 64 || !samples?.length
      || !Number.isSafeInteger(track.timescale) || track.timescale < 1
      || !Number.isSafeInteger(movie.timescale) || movie.timescale < 1
      || !Number.isFinite(track.duration) || track.duration <= 0) {
    throw new MediaTranscriptionError('invalid_media', 'Invalid AAC decoder configuration or sample table.');
  }
  const config: AudioDecoderConfig = { codec: track.codec, sampleRate: rate, numberOfChannels: channels,
    description: new Uint8Array(description) };
  if (!(await cancellable(AudioDecoder.isConfigSupported(config), signal)).supported) {
    throw new MediaTranscriptionError('unsupported_input', 'The WebCodecs decoder does not support this AAC-LC configuration.');
  }
  let startMs = 0;
  let mediaStart = 0;
  let duration = track.duration;
  let hasMediaEdit = false;
  for (const edit of trackInfo.edits ?? []) {
    if (!Number.isSafeInteger(edit.media_time) || !Number.isSafeInteger(edit.segment_duration) || edit.segment_duration <= 0
        || edit.media_rate_integer !== 1 || edit.media_rate_fraction !== 0 || hasMediaEdit) {
      throw new MediaTranscriptionError('unsupported_input', 'This MP4 audio edit list is unsupported.');
    }
    if (edit.media_time === -1) {
      startMs += edit.segment_duration * 1000 / movie.timescale;
    } else if (edit.media_time >= 0) {
      mediaStart = edit.media_time / track.timescale;
      duration = edit.segment_duration / movie.timescale;
      hasMediaEdit = true;
    } else {
      throw new MediaTranscriptionError('invalid_media', 'Invalid MP4 audio edit start.');
    }
  }
  if (startMs > 0 && !hasMediaEdit) {
    throw new MediaTranscriptionError('invalid_media', 'MP4 audio edit contains no media.');
  }
  const start = Math.round(mediaStart * rate);
  const total = Math.round(duration * rate);
  if (!Number.isSafeInteger(start + total) || total <= 0 || !Number.isFinite(startMs)) {
    throw new MediaTranscriptionError('invalid_media', 'Invalid MP4 audio duration.');
  }
  const end = start + Math.min(total, Math.ceil(budget.frames * rate / budget.rate));
  const pcm = new MonoPcm(rate, total, budget);
  let next = start;
  let failure: unknown;
  let cache: { offset: number; bytes: Uint8Array } | undefined;
  const decoder = new AudioDecoder({
    error: error => { failure = error; },
    output: data => {
      try {
        if (signal.aborted || failure || pcm.full) return;
        const first = Math.round(data.timestamp * rate / 1_000_000);
        const count = data.numberOfFrames;
        if (!Number.isSafeInteger(first) || count < 1 || count > 8192 || data.sampleRate !== rate
            || data.numberOfChannels !== channels) {
          throw new MediaTranscriptionError('invalid_media', 'Unexpected decoded AAC frame shape.');
        }
        if (first >= end || first + count <= next) return;
        while (next < first && !pcm.full) {
          pcm.add(0, false);
          next++;
        }
        const from = Math.max(0, next - first);
        const length = Math.min(end - first, count) - from;
        const plane = new Float32Array(length);
        const mix = new Float32Array(length);
        const active = new Uint8Array(length);
        try {
          for (let channel = 0; channel < channels; channel++) {
            data.copyTo(plane, { planeIndex: channel, format: 'f32-planar', frameOffset: from, frameCount: length });
            for (let i = 0; i < length; i++) {
              if (!Number.isFinite(plane[i])) throw new MediaTranscriptionError('invalid_media', 'Non-finite AAC sample.');
              mix[i] += plane[i] / channels;
              active[i] |= Number(plane[i] !== 0);
            }
          }
          for (let i = 0; i < length && !pcm.full; i++) {
            pcm.add(mix[i], active[i] !== 0);
            next++;
          }
        } finally {
          plane.fill(0);
          mix.fill(0);
          active.fill(0);
        }
      } catch (error) { failure = error; }
      finally { data.close(); }
    }
  });
  try {
    decoder.configure(config);
    let encodedBytes = 0;
    let queued = 0;
    let previous = -Infinity;
    for (const sample of samples) {
      signal.throwIfAborted();
      if (failure) throw failure;
      if (pcm.full || sample.cts / track.timescale * rate >= end) break;
      if (!Number.isSafeInteger(sample.cts) || sample.cts < previous || !Number.isSafeInteger(sample.duration) || sample.duration <= 0
          || !Number.isSafeInteger(sample.offset) || sample.offset < 0 || !Number.isSafeInteger(sample.size)
          || sample.size < 1 || sample.size > MAX_PACKET_BYTES || !Number.isSafeInteger(sample.offset + sample.size)) {
        throw new MediaTranscriptionError('invalid_media', 'Invalid AAC sample timeline or byte range.');
      }
      previous = sample.cts;
      // Include decoder preroll before the edit start.
      if ((sample.cts + sample.duration) / track.timescale * rate < start - rate * 0.1) continue;
      encodedBytes += sample.size;
      if (encodedBytes > MAX_ENCODED_BYTES) {
        throw new MediaTranscriptionError('limit_exceeded', 'AAC packet bytes exceed the transcription budget.');
      }
      const packetEnd = sample.offset + sample.size;
      if (!cache || sample.offset < cache.offset || packetEnd > cache.offset + cache.bytes.length) {
        const readEnd = Math.min(source.size ?? Number.MAX_SAFE_INTEGER,
          sample.offset + Math.min(MEDIA_LIMITS.readBytes, 256 * 1024));
        if (packetEnd > readEnd) throw new MediaTranscriptionError('invalid_media', 'AAC sample exceeds the source size.');
        cache = { offset: sample.offset, bytes: await source.read(sample.offset, readEnd, signal) };
      }
      if (packetEnd > cache.offset + cache.bytes.length) {
        throw new MediaTranscriptionError('invalid_media', 'Truncated AAC sample.');
      }
      decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(sample.cts * 1_000_000 / track.timescale),
        duration: Math.round(sample.duration * 1_000_000 / track.timescale),
        data: cache.bytes.subarray(sample.offset - cache.offset, packetEnd - cache.offset) }));
      if (++queued === 16) {
        await cancellable(decoder.flush(), signal);
        queued = 0;
      }
    }
    if (queued) await cancellable(decoder.flush(), signal);
    if (failure) throw failure;
    return pcm.result(startMs, !pcm.full);
  } catch (error) {
    pcm.clear();
    throw error;
  } finally {
    if (decoder.state !== 'closed') decoder.close();
  }
}
