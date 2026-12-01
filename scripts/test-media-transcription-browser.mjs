// Exercise real WAVE and WebCodecs audio decoding with a deterministic inference provider.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';

const directory = await mkdtemp(join(tmpdir(), 'filens-transcription-'));
let server;
try {
  const fixture = {};
  const tone = ['-f', 'lavfi', '-i', 'sine=frequency=523:sample_rate=48000:duration=2'];
  const video = ['-f', 'lavfi', '-i', 'color=black:size=160x120:rate=10:duration=3'];
  for (const [name, args] of [
    ['speech.wav', [...tone, '-c:a', 'pcm_s24le']],
    ['audio.m4a', [...tone, '-c:a', 'aac', '-movflags', '+faststart']],
    ['offset.mp4', [...video, '-itsoffset', '0.250', ...tone, '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart']],
    ['offset.mov', [...video, '-itsoffset', '0.250', ...tone, '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart']]
  ]) {
    const path = join(directory, name);
    execFileSync('ffmpeg', ['-v', 'error', ...args, path]);
    const rate = name.endsWith('.wav') ? 0 : Number(execFileSync('ffprobe',
      ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=start_time', '-of', 'csv=p=0', path],
      { encoding: 'utf8' }).trim()) * 1000;
    fixture[name] = { bytes: await readFile(path), startMs: rate };
  }
  const mediaDist = new URL('../packages/media/dist/', import.meta.url);
  const modules = new Map([['/inference.js', await readFile(new URL('../packages/core/dist/inference.js', import.meta.url))]]);
  for (const name of await readdir(mediaDist)) {
    if (name.endsWith('.js')) modules.set('/media/' + name, await readFile(new URL(name, mediaDist)));
  }
  server = createServer((request, response) => {
    if (request.url === '/transcription-fixture') {
      response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html>'); return;
    }
    const module = modules.get(request.url);
    if (module) {
      response.setHeader('Content-Type', 'text/javascript'); response.end(module); return;
    }
    const item = fixture[request.url?.slice(1)];
    if (!item?.bytes) { response.writeHead(404).end(); return; }
    const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
    if (!range) { response.writeHead(400).end(); return; }
    const [start, end] = [Number(range[1]), Math.min(Number(range[2]), item.bytes.length - 1)];
    if (start > end) { response.writeHead(416).end(); return; }
    response.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${item.bytes.length}`,
      ETag: '"transcription-fixture"' });
    response.end(item.bytes.subarray(start, end + 1));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const name of (process.env.BROWSERS ?? 'chromium,firefox,webkit').split(',')) {
    const type = { chromium, firefox, webkit }[name];
    const browser = await type.launch(process.env.FILENS_MEDIA_TEST_BROWSER && name === 'chromium'
      ? { channel: process.env.FILENS_MEDIA_TEST_BROWSER } : {});
    try {
      const page = await browser.newPage();
      await page.goto(origin + '/transcription-fixture');
      await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
      for (const [file, { startMs }] of Object.entries(fixture)) {
        const result = await page.evaluate(async sourcePath => {
          const { transcribeMedia } = await import('/media/transcription.js');
          const { createInferenceClient } = await import('/inference.js');
          let observation;
          const inference = createInferenceClient({ transcription: { kind: 'local', available: true, capability: {
            model: { id: 'fixture', version: '1' }, sampleRatesHz: [16000], maxChannels: 1,
            limits: { maxDurationMs: 1000, maxInputBytes: 64000, maxSegments: 1, maxSegmentTextBytes: 32, timeoutMs: 1000 }
          }, async load() { return { dispose() {}, async transcribe({ samples, sampleRateHz }) {
            let crossings = 0, peak = 0;
            for (let i = 4000; i < samples.length; i++) {
              if (samples[i - 1] <= 0 && samples[i] > 0) crossings++;
              peak = Math.max(peak, Math.abs(samples[i]));
            }
            observation = { sampleRateHz, count: samples.length, crossings, peak };
            return { status: 'complete', segments: [{ startMs: 0, endMs: 1000, text: 'test tone' }] };
          } }; } } });
          try {
            return { transcript: await transcribeMedia('/' + sourcePath, { sourcePath, inference }), observation };
          } catch (error) {
            return { error: error.code, message: error.message };
          }
        }, file);
        if (result.error === 'unsupported_input' && !file.endsWith('.wav')) {
          assert.match(result.message, /WebCodecs/);
          console.log(`${name} ${file}: browser reports unsupported AAC`);
          continue;
        }
        assert.ok(!result.error, JSON.stringify({ name, file, ...result }));
        assert.equal(result.transcript.status, 'truncated');
        assert.ok(Math.abs(result.transcript.audioStartMs - startMs) < 3, JSON.stringify({ name, file, startMs, ...result }));
        assert.equal(result.transcript.audioEndMs - result.transcript.audioStartMs, 1000);
        assert.equal(result.transcript.segments[0].startMs, result.transcript.audioStartMs);
        assert.equal(result.observation.sampleRateHz, 16000);
        assert.equal(result.observation.count, 16000);
        assert.ok(Math.abs(result.observation.crossings - 523 * .75) < 4 && result.observation.peak > .05, JSON.stringify(result));
        console.log(`${name} ${file}: range reads, 16 kHz PCM and source timeline verified`);
      }
    } finally { await browser.close(); }
  }
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
