import { describe, expect, it } from 'vitest';
import {
  diagnoseStreamingPlayback,
  parseDashManifest,
  parseHlsManifest,
  parseIso8601Duration
} from '../src/streaming-manifest';

describe('HLS (.m3u8) and DASH (.mpd) streaming manifest diagnostics', () => {
  it('parses HLS master playlists with resolution, bandwidth, frame rate, and codecs', () => {
    const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,FRAME-RATE=30.000,CODECS="avc1.64001f,mp4a.40.2"
720p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="hvc1.1.6.L120.90,mp4a.40.2"
1080p/index.m3u8`;

    const parsed = parseHlsManifest(master);
    expect(parsed).toEqual({
      protocol: 'hls',
      kind: 'master',
      live: false,
      encrypted: false,
      variants: [
        { uri: '720p/index.m3u8', bandwidth: 2800000, width: 1280, height: 720, frameRate: 30, codecs: ['avc1.64001f', 'mp4a.40.2'] },
        { uri: '1080p/index.m3u8', bandwidth: 6000000, width: 1920, height: 1080, codecs: ['hvc1.1.6.L120.90', 'mp4a.40.2'] }
      ]
    });
  });

  it('parses HLS media playlists including duration, live detection, and AES-128 encryption', () => {
    const media = `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-KEY:METHOD=AES-128,URI="https://example.com/key"
#EXTINF:5.5,
seg0.ts
#EXTINF:6.0,
seg1.ts
#EXT-X-ENDLIST`;

    expect(parseHlsManifest(media)).toEqual({
      protocol: 'hls',
      kind: 'media',
      live: false,
      encrypted: true,
      durationSeconds: 11.5,
      targetDurationSeconds: 6,
      segmentCount: 2,
      variants: []
    });

    const live = `#EXTM3U
#EXT-X-TARGETDURATION:4
#EXTINF:4.0,
live0.ts`;
    expect(parseHlsManifest(live)?.live).toBe(true);
  });

  it('parses DASH MPD manifests, ISO-8601 durations, representations, and DRM ContentProtection', () => {
    expect(parseIso8601Duration('PT1H2M3.5S')).toBe(3723.5);
    const mpd = `<?xml version="1.0" encoding="UTF-8"?>
<MPD type="static" mediaPresentationDuration="PT2M30S">
  <Period>
    <AdaptationSet mimeType="video/mp4" lang="en">
      <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011"/>
      <Representation id="v1" bandwidth="1500000" width="1280" height="720" codecs="avc1.4d401f"/>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" lang="en">
      <Representation id="a1" bandwidth="128000" codecs="mp4a.40.2"/>
    </AdaptationSet>
  </Period>
</MPD>`;

    expect(parseDashManifest(mpd)).toEqual({
      protocol: 'dash',
      kind: 'master',
      live: false,
      encrypted: true,
      durationSeconds: 150,
      variants: [
        { id: 'v1', bandwidth: 1500000, width: 1280, height: 720, mimeType: 'video/mp4', language: 'en', codecs: ['avc1.4d401f'] },
        { id: 'a1', bandwidth: 128000, mimeType: 'audio/mp4', language: 'en', codecs: ['mp4a.40.2'] }
      ]
    });
  });

  it('produces explicit native-HLS and codec-fallback diagnostics', () => {
    const hls = parseHlsManifest(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="avc1.64001f,hvc1.1.6.L120.90"
stream.m3u8`)!;

    const safari = diagnoseStreamingPlayback(hls, {
      canPlayType: (mime) => (mime.includes('mpegurl') || mime.includes('avc1') ? 'maybe' : '')
    });
    expect(safari).toEqual({
      protocol: 'hls',
      playableNatively: true,
      supportedCodecs: ['avc1.64001f'],
      unsupportedCodecs: ['hvc1.1.6.L120.90'],
      encrypted: false
    });

    const chrome = diagnoseStreamingPlayback(hls, {
      canPlayType: () => '',
      isMediaSourceTypeSupported: (mime) => mime.includes('avc1')
    });
    expect(chrome.playableNatively).toBe(false);
    expect(chrome.fallbackReason).toContain('native HLS');
  });
});
