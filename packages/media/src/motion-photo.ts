import type { PreviewOptions, PreviewSource } from '@filens/core';

declare const MOTION_PHOTO_WASM: string;
const PREFIX_BYTES = 256 * 1024;
const FOOTER_BYTES = 8192;
const NO_RANGE_LIMIT = 16 * 1024 * 1024;
const MAX_CLIP_BYTES = 64 * 1024 * 1024;

interface MotionExports {
  memory: WebAssembly.Memory;
  filens_motion_alloc(length: number): number;
  filens_motion_free(ptr: number, length: number): void;
  filens_motion_locate(ptr: number, prefix: number, suffix: number, size: number): bigint;
  filens_motion_validate(ptr: number, length: number, clipSize: number, samsung: number): number;
}

type SourceReader = {
  size: number;
  read(start: number, end: number): Promise<Blob>;
};

let wasm: Promise<MotionExports> | undefined;

async function boundedBlob(response: Response, limit: number): Promise<Blob> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing Motion Photo response body.');
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return new Blob(chunks);
      length += value.byteLength;
      if (length > limit) throw new Error('Motion Photo response exceeded the requested range.');
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function openSource(source: PreviewSource, signal: AbortSignal): Promise<SourceReader> {
  const fromBlob = (blob: Blob): SourceReader => ({ size: blob.size, read: async (start, end) => blob.slice(start, end) });
  if (source instanceof Blob) return fromBlob(source);
  if (typeof source !== 'string') {
    const bytes = source instanceof ArrayBuffer ? new Uint8Array(source) : source;
    return { size: bytes.byteLength, read: async (start, end) => new Blob([bytes.slice(start, end)]) };
  }
  const fetchRange = (start: number, end: number) => fetch(source, { signal, headers: { Range: `bytes=${start}-${end - 1}` } });
  const response = await fetchRange(0, PREFIX_BYTES);
  const encoding = response.headers.get('Content-Encoding');
  if (response.status === 200) {
    const declared = Number(response.headers.get('Content-Length'));
    if (declared > NO_RANGE_LIMIT) {
      void response.body?.cancel().catch(() => {});
      throw new Error('Motion Photo requires byte ranges for this response.');
    }
    return fromBlob(await boundedBlob(response, NO_RANGE_LIMIT));
  }
  const range = /^bytes 0-(\d+)\/(\d+)$/i.exec(response.headers.get('Content-Range') ?? '');
  const size = Number(range?.[2]);
  const headSize = Math.min(size, PREFIX_BYTES);
  if (response.status !== 206 || !Number.isSafeInteger(size) || size <= 0 || size > 0xffffffff
      || Number(range?.[1]) !== headSize - 1 || (encoding && encoding !== 'identity')) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Invalid Motion Photo byte range.');
  }
  const head = await boundedBlob(response, headSize);
  if (head.size !== headSize) throw new Error('Incomplete Motion Photo header.');
  return { size, async read(start, end) {
    signal.throwIfAborted();
    if (end <= headSize) return head.slice(start, end);
    const part = await fetchRange(start, end);
    const contentRange = part.headers.get('Content-Range')?.toLowerCase();
    const consistent = ['ETag', 'Last-Modified'].every(name => !response.headers.has(name)
      || part.headers.get(name) === response.headers.get(name));
    const encoding = part.headers.get('Content-Encoding');
    if (part.status !== 206 || contentRange !== `bytes ${start}-${end - 1}/${size}` || part.url !== response.url
      || !consistent || (encoding && encoding !== 'identity')) {
      void part.body?.cancel().catch(() => {});
      throw new Error('Motion Photo changed while reading its video.');
    }
    const blob = await boundedBlob(part, end - start);
    if (blob.size !== end - start) throw new Error('Incomplete Motion Photo video.');
    return blob;
  } };
}

function withBytes<T>(core: MotionExports, first: ArrayBuffer, second: ArrayBuffer | undefined, run: (ptr: number, total: number) => T): T {
  const length = first.byteLength + (second?.byteLength ?? 0);
  const ptr = core.filens_motion_alloc(length);
  const buffer = new Uint8Array(core.memory.buffer, ptr, length);
  try {
    buffer.set(new Uint8Array(first));
    if (second) buffer.set(new Uint8Array(second), first.byteLength);
    return run(ptr, length);
  } finally {
    new Uint8Array(core.memory.buffer, ptr, length).fill(0);
    core.filens_motion_free(ptr, length);
  }
}

async function locate(source: SourceReader, signal: AbortSignal): Promise<{ offset: number; length: number } | null> {
  const { size } = source;
  if (size < 20 || size > 0xffffffff) return null;
  const core = await (wasm ??= WebAssembly.instantiate(Uint8Array.from(atob(MOTION_PHOTO_WASM), value => value.charCodeAt(0)))
    .then(({ instance }) => instance.exports as unknown as MotionExports));
  signal.throwIfAborted();
  const [head, tail] = await Promise.all([
    source.read(0, Math.min(size, PREFIX_BYTES)).then(blob => blob.arrayBuffer()),
    source.read(Math.max(0, size - FOOTER_BYTES), size).then(blob => blob.arrayBuffer())
  ]);
  signal.throwIfAborted();
  const packed = withBytes(core, head, tail, ptr => core.filens_motion_locate(ptr, head.byteLength, tail.byteLength, size));
  const offset = Number(BigInt.asUintN(64, packed) >> 32n);
  const length = Number(packed & 0x7fffffffn);
  if (length < 16 || length > MAX_CLIP_BYTES || offset < 2 || offset + length > size) return null;
  const prefix = await (await source.read(offset, offset + Math.min(64, length))).arrayBuffer();
  signal.throwIfAborted();
  const samsung = Number((packed >> 31n) & 1n);
  const skip = withBytes(core, prefix, undefined, (ptr, bytes) => core.filens_motion_validate(ptr, bytes, length, samsung)) - 1;
  return skip >= 0 && skip < length ? { offset: offset + skip, length: length - skip } : null;
}

const enhanceMotionPhoto: NonNullable<PreviewOptions['motionPhoto']> = async (source, image, signal, t = message => message) => {
  signal.throwIfAborted();
  const reader = await openSource(source, signal);
  const range = await locate(reader, signal);
  const root = image.parentElement;
  if (!root || !range || signal.aborted) return;

  const document = image.ownerDocument;
  const play = document.createElement('button');
  const dismiss = document.createElement('button');
  const download = document.createElement('a');
  const status = document.createElement('span');
  const videoStatus = document.createElement('span');
  const controls = document.createElement('div');
  const overlay = document.createElement('div');
  const video = document.createElement('video');
  play.type = dismiss.type = 'button';
  play.className = dismiss.className = download.className = 'pptxv-button';
  play.textContent = t('Play Motion Photo');
  dismiss.textContent = t('Back to photo');
  download.textContent = t('Download video');
  download.download = `${image.alt.replace(/\.jpe?g$/i, '')}.mp4`;
  status.setAttribute('role', 'status');
  videoStatus.setAttribute('role', 'status');
  status.style.cssText = 'position:absolute;bottom:16px;left:16px;color:white;z-index:2';
  play.style.cssText = 'position:absolute;top:16px;left:16px;z-index:2';
  overlay.style.cssText = 'position:absolute;inset:0;z-index:3;background:#151923;align-items:center;justify-content:center';
  controls.style.cssText = 'position:absolute;top:16px;left:16px;right:16px;z-index:1;display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:white';
  video.style.cssText = 'max-width:100%;max-height:100%';
  video.controls = video.playsInline = video.muted = true;
  video.setAttribute('aria-label', t('Motion Photo video'));
  controls.append(dismiss, download, videoStatus);
  overlay.append(video, controls);
  root.style.position = 'relative';
  root.append(play, status);
  for (const element of [play, overlay]) {
    for (const name of ['pointerdown', 'mousedown']) element.addEventListener(name, event => event.stopPropagation(), { signal });
  }
  let url: string | undefined;
  const close = () => {
    overlay.remove();
    play.hidden = false;
    if (!url) return;
    video.pause();
    video.removeAttribute('src');
    video.load();
    download.removeAttribute('href');
    URL.revokeObjectURL(url);
    url = undefined;
  };
  dismiss.addEventListener('click', () => { close(); play.focus(); }, { signal });
  overlay.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    close();
    play.focus();
  }, { signal });
  signal.addEventListener('abort', close, { once: true });
  const unavailable = () => {
    if (!url) return;
    video.pause();
    video.hidden = true;
    videoStatus.textContent = t('Motion Photo video could not be played.');
  };
  video.addEventListener('error', unavailable, { signal });
  video.addEventListener('loadedmetadata', () => {
    // Some decoders accept the audio track of an unsupported video.
    if (!video.videoWidth) unavailable();
  }, { signal });
  play.addEventListener('click', async () => {
    if (url) return;
    play.disabled = true;
    status.textContent = '';
    try {
      const clip = await reader.read(range.offset, range.offset + range.length);
      signal.throwIfAborted();
      url = URL.createObjectURL(clip.slice(0, clip.size, 'video/mp4'));
      play.hidden = true;
      video.hidden = false;
      videoStatus.textContent = '';
      overlay.style.display = 'flex';
      root.append(overlay);
      download.href = url;
      video.src = url;
      dismiss.focus();
      void video.play().catch(() => {});
    } catch {
      if (!signal.aborted) status.textContent = t('Motion Photo video could not be loaded.');
    } finally {
      play.disabled = false;
    }
  }, { signal });
};

export default enhanceMotionPhoto;
