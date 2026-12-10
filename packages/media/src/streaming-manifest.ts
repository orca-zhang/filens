export interface StreamingVariant {
  id?: string;
  uri?: string;
  bandwidth?: number;
  width?: number;
  height?: number;
  frameRate?: number;
  codecs?: string[];
  mimeType?: string;
  language?: string;
}

export interface ParsedStreamingManifest {
  protocol: 'hls' | 'dash';
  kind: 'master' | 'media';
  live: boolean;
  encrypted: boolean;
  durationSeconds?: number;
  targetDurationSeconds?: number;
  segmentCount?: number;
  variants: StreamingVariant[];
}

export interface StreamingPlaybackDiagnostic {
  protocol: 'hls' | 'dash';
  playableNatively: boolean;
  supportedCodecs: string[];
  unsupportedCodecs: string[];
  encrypted: boolean;
  fallbackReason?: string;
}

function parseHlsAttributes(line: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    attrs[match[1]] = match[3] !== undefined ? match[3] : match[2].trim();
  }
  return attrs;
}

export function parseHlsManifest(source: string): ParsedStreamingManifest | undefined {
  const lines = source
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (!lines.length || lines[0] !== '#EXTM3U') return undefined;

  const variants: StreamingVariant[] = [];
  let isMaster = false;
  let encrypted = false;
  let hasEndList = false;
  let targetDurationSeconds: number | undefined;
  let durationSeconds = 0;
  let segmentCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      isMaster = true;
      const attrs = parseHlsAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
      const nextUri = lines[i + 1] && !lines[i + 1].startsWith('#') ? lines[++i] : undefined;
      const [w, h] = (attrs.RESOLUTION ?? '').split('x').map(Number);
      const bw = attrs.BANDWIDTH ? Number(attrs.BANDWIDTH) : undefined;
      const fps = attrs['FRAME-RATE'] ? Number(attrs['FRAME-RATE']) : undefined;
      const codecs = attrs.CODECS ? attrs.CODECS.split(',').map((c) => c.trim()).filter(Boolean) : undefined;
      variants.push({
        ...(nextUri ? { uri: nextUri } : {}),
        ...(Number.isFinite(bw) ? { bandwidth: bw } : {}),
        ...(Number.isFinite(w) && Number.isFinite(h) ? { width: w, height: h } : {}),
        ...(Number.isFinite(fps) ? { frameRate: fps } : {}),
        ...(codecs?.length ? { codecs } : {})
      });
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseHlsAttributes(line.slice('#EXT-X-KEY:'.length));
      if (attrs.METHOD && attrs.METHOD.toUpperCase() !== 'NONE') encrypted = true;
    } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      const val = Number(line.slice('#EXT-X-TARGETDURATION:'.length));
      if (Number.isFinite(val)) targetDurationSeconds = val;
    } else if (line.startsWith('#EXTINF:')) {
      const val = Number(line.slice('#EXTINF:'.length).split(',')[0]);
      if (Number.isFinite(val) && val >= 0) {
        durationSeconds += val;
        segmentCount += 1;
      }
    } else if (line === '#EXT-X-ENDLIST') {
      hasEndList = true;
    }
  }

  return {
    protocol: 'hls',
    kind: isMaster ? 'master' : 'media',
    live: !isMaster && !hasEndList,
    encrypted,
    ...(!isMaster && segmentCount > 0 ? { durationSeconds: Number(durationSeconds.toFixed(3)), segmentCount } : {}),
    ...(targetDurationSeconds !== undefined ? { targetDurationSeconds } : {}),
    variants
  };
}

export function parseIso8601Duration(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(value.trim());
  if (!match || !match.slice(1).some(Boolean)) return undefined;
  const days = Number(match[1] ?? 0);
  const hours = Number(match[2] ?? 0);
  const minutes = Number(match[3] ?? 0);
  const seconds = Number(match[4] ?? 0);
  return days * 86400 + hours * 3600 + minutes * 60 + seconds;
}

function readXmlAttr(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag);
  return match?.[1];
}

export function parseDashManifest(source: string): ParsedStreamingManifest | undefined {
  const mpdMatch = /<MPD\b([^>]*)>/i.exec(source);
  if (!mpdMatch) return undefined;
  const mpdAttrs = mpdMatch[1];
  const type = readXmlAttr(mpdAttrs, 'type')?.toLowerCase() ?? 'static';
  const durationSeconds = parseIso8601Duration(readXmlAttr(mpdAttrs, 'mediaPresentationDuration'));
  const encrypted = /<ContentProtection\b/i.test(source);

  const variants: StreamingVariant[] = [];
  const adaptationRegex = /<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/gi;
  let adaptMatch: RegExpExecArray | null;
  while ((adaptMatch = adaptationRegex.exec(source)) !== null) {
    const adaptAttrs = adaptMatch[1];
    const adaptBody = adaptMatch[2];
    const parentMime = readXmlAttr(adaptAttrs, 'mimeType');
    const parentLang = readXmlAttr(adaptAttrs, 'lang');
    const repRegex = /<Representation\b([^>]*)\/?>/gi;
    let repMatch: RegExpExecArray | null;
    while ((repMatch = repRegex.exec(adaptBody)) !== null) {
      const attrs = repMatch[1];
      const id = readXmlAttr(attrs, 'id');
      const bw = Number(readXmlAttr(attrs, 'bandwidth'));
      const width = Number(readXmlAttr(attrs, 'width'));
      const height = Number(readXmlAttr(attrs, 'height'));
      const mimeType = readXmlAttr(attrs, 'mimeType') ?? parentMime;
      const codecsRaw = readXmlAttr(attrs, 'codecs');
      const codecs = codecsRaw ? codecsRaw.split(',').map((c) => c.trim()).filter(Boolean) : undefined;
      variants.push({
        ...(id ? { id } : {}),
        ...(Number.isFinite(bw) && bw > 0 ? { bandwidth: bw } : {}),
        ...(Number.isFinite(width) && width > 0 ? { width } : {}),
        ...(Number.isFinite(height) && height > 0 ? { height } : {}),
        ...(mimeType ? { mimeType } : {}),
        ...(parentLang ? { language: parentLang } : {}),
        ...(codecs?.length ? { codecs } : {})
      });
    }
  }

  return {
    protocol: 'dash',
    kind: 'master',
    live: type === 'dynamic',
    encrypted,
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    variants
  };
}

export function diagnoseStreamingPlayback(
  manifest: ParsedStreamingManifest,
  probes: {
    canPlayType?: (mime: string) => string;
    isMediaSourceTypeSupported?: (mime: string) => boolean;
  } = {}
): StreamingPlaybackDiagnostic {
  const uniqueCodecs = [...new Set(manifest.variants.flatMap((v) => v.codecs ?? []))];
  const supportedCodecs: string[] = [];
  const unsupportedCodecs: string[] = [];

  for (const codec of uniqueCodecs) {
    const mime = /^(?:mp4a|opus|vorbis|flac|ac-3|ec-3)/i.test(codec)
      ? `audio/mp4; codecs="${codec}"`
      : `video/mp4; codecs="${codec}"`;
    const mseOk = probes.isMediaSourceTypeSupported ? probes.isMediaSourceTypeSupported(mime) : false;
    const htmlOk = probes.canPlayType ? probes.canPlayType(mime) !== '' : false;
    if (mseOk || htmlOk) supportedCodecs.push(codec);
    else unsupportedCodecs.push(codec);
  }

  const nativeHls = manifest.protocol === 'hls' && Boolean(
    probes.canPlayType && (probes.canPlayType('application/vnd.apple.mpegurl') !== '' || probes.canPlayType('application/x-mpegURL') !== '')
  );

  let fallbackReason: string | undefined;
  if (manifest.encrypted) {
    fallbackReason = `${manifest.protocol.toUpperCase()} stream uses DRM/encryption and requires an authenticated streaming player.`;
  } else if (manifest.protocol === 'dash') {
    fallbackReason = 'DASH (.mpd) manifests require an external MSE/DASH streaming client rather than direct HTML5 playback.';
  } else if (!nativeHls) {
    fallbackReason = 'Browser does not support native HLS (.m3u8) playback; use an HLS/MSE player.';
  } else if (unsupportedCodecs.length && !supportedCodecs.length) {
    fallbackReason = `No supported codecs detected (${unsupportedCodecs.join(', ')}).`;
  }

  return {
    protocol: manifest.protocol,
    playableNatively: nativeHls && !manifest.encrypted && (uniqueCodecs.length === 0 || supportedCodecs.length > 0),
    supportedCodecs,
    unsupportedCodecs,
    encrypted: manifest.encrypted,
    ...(fallbackReason ? { fallbackReason } : {})
  };
}
