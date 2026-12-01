// Local model exercise, including a timeline citation returned by the real text WASM.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInferenceClient } from '@filens/core/inference';
import { createWasmSearchClient } from '@filens/converter-client/search';
import { transcribeMedia, transcriptToSearchSource, transcriptToWebVtt } from '@filens/media/transcription';

const [modelDir, wasmPath, output, musicDir] = process.argv.slice(2);
assert(modelDir && wasmPath, 'Pass the local Whisper tiny.en snapshot and converter-text WASM paths.');
const model = { id: 'openai/whisper-tiny.en', version: '87c7102498dcde7456f24cfd30239ca606ed9063' };
const python = fileURLToPath(new URL('./test-media-transcription-whisper.py', import.meta.url));
let calls = 0;
const inference = createWhisper();

function createWhisper(vadPath) {
  const providerModel = vadPath
    ? { id: model.id + '+snakers4/silero-vad', version: model.version + '/v6.2.3' }
    : model;
  return createInferenceClient({ transcription: {
    kind: 'local', available: true,
    capability: { model: providerModel, sampleRatesHz: [16000], maxChannels: 1,
      limits: { maxDurationMs: 30_000, maxInputBytes: 30 * 16000 * 4, maxSegments: 100, maxSegmentTextBytes: 4096, timeoutMs: 60_000 } },
    async load() {
      return { dispose() {}, async transcribe({ samples }, signal) {
        calls++;
        const child = spawn('python3', vadPath ? [python, modelDir, vadPath] : [python, modelDir], {
          signal, env: { ...process.env, HF_HUB_OFFLINE: '1' }, stdio: ['pipe', 'pipe', 'inherit']
        });
        let failure;
        child.on('error', error => { failure = error; });
        child.stdin.on('error', error => { failure = error; });
        const exited = new Promise(resolve => child.once('close', resolve));
        child.stdin.end(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
        const messages = [];
        for await (const chunk of child.stdout) messages.push(chunk);
        assert.equal(await exited, 0, failure?.message || 'Local Whisper runner failed.');
        return JSON.parse(Buffer.concat(messages).toString());
      } };
    }
  } });
}

const root = await mkdtemp(join(tmpdir(), 'filens-whisper-test-'));
try {
  const spoken = 'The meeting starts at nine. Bring the blue notebook.';
  const aiff = join(root, 'spoken.aiff');
  const wav = join(root, 'spoken.wav');
  const silent = join(root, 'silent.wav');
  execFileSync('say', ['-v', 'Samantha', '-o', aiff, spoken]);
  execFileSync('ffmpeg', ['-v', 'error', '-i', aiff, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', wav]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', '1', '-c:a', 'pcm_s16le', silent]);

  const start = performance.now();
  const transcript = await transcribeMedia(await readFile(wav), { sourcePath: 'spoken.wav', inference });
  const elapsedMs = performance.now() - start;
  const source = transcriptToSearchSource(transcript);
  assert.equal(transcript.status, 'complete');
  assert.match(source.text, /meeting starts at (?:nine|9)/i);
  assert.match(source.text, /blue notebook/i);
  assert.match(transcriptToWebVtt(transcript), /^WEBVTT\n\n\d{2}:\d{2}:\d{2}\.\d{3} --> /);
  const search = createWasmSearchClient({ wasm: await readFile(wasmPath) });
  const { results } = await search.search({ query: 'blue notebook', files: [source] });
  assert.equal(results[0].path, 'spoken.wav');
  const citation = results[0].excerpts[0].layout.blocks.find(block => block.source === 'transcript');
  assert(citation && citation.endMs > citation.startMs);
  const silence = await transcribeMedia(await readFile(silent), { sourcePath: 'silent.wav', inference });
  assert.equal(silence.speech, 'silence');
  assert.equal(silence.model, undefined);
  assert.equal(calls, 1);
  const weights = await readFile(join(modelDir, 'model.safetensors'));
  const report = {
    date: new Date().toISOString().slice(0, 10), platform: `${process.platform}-${process.arch}`,
    cpu: cpus()[0].model, model, weightBytes: weights.length,
    weightsSha256: createHash('sha256').update(weights).digest('hex'),
    elapsedMs, spoken, transcript, citation, silence,
    limits: ['The speech control and silence check use WAVE inputs, macOS Samantha synthesized English, and a local CPU Whisper runtime.',
      'Music observations, when requested, are recorded separately. Diarization and cross-language accuracy are outside this check.']
  };
  if (musicDir) report.musicAssessment = await assessMusic(musicDir, root, wav);
  if (output) await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  await rm(root, { recursive: true, force: true });
}

async function assessMusic(directory, workspace, spoken) {
  const vad = {
    id: 'snakers4/silero-vad', revision: '5cd7945676eb32225748052e2e6a0580e4686a08',
    file: 'silero_vad.onnx', sha256: '1a153a22f4509e292a94e67d6f9b85e8deb25b4988682b7e174c65279d8788e3',
    threshold: 0.5, minimumConsecutiveMs: 256
  };
  const sources = [
    { file: 'debussy.ogg', commons: 'Clair_de_lune_(Claude_Debussy)_Suite_bergamasque.ogg',
      sha256: '2f7a1e833f4e2408d9d1b893131863d790ba75cd5fbcf81292dc5ed6f25918fe', starts: [0] },
    { file: 'beethoven.ogg', commons: 'Sonate_Clair_de_lune.ogg',
      sha256: '171c66d745d8ab6870bff988349968f262abc67f61c10fce95fe0387505b453f', starts: [0] },
    { file: 'grace-harp.ogg', commons: 'Amazing_Grace_-_Sacred_Harp_Singing_Society.ogg',
      sha256: '98ce2a4d6adef257909bd603aa79a1d1355b467c0c0ae0594387e4e4663783fc', starts: [90, 120],
      referencePhrases: ['amazing grace', 'how sweet the sound', 'saved a wretch like me', 'once was lost', 'now am found'] },
    { file: 'auld-melba.ogg', commons: 'Auld_Lang_Syne_-_Nelly_Melba_(1905).ogg',
      sha256: '1b6265f0c449799e732329ef538287c6f28ae369fa1c97aee1c175a003069dca', starts: [60, 90],
      referencePhrases: ['auld acquaintance', 'brought to mind', 'auld lang syne', 'cup of kindness'] }
  ];
  const checkAsset = async ({ file, sha256 }) =>
    assert.equal(createHash('sha256').update(await readFile(join(directory, file))).digest('hex'), sha256, file);
  await Promise.all([vad, ...sources].map(checkAsset));
  const gated = createWhisper(join(directory, vad.file));
  const control = await transcribeMedia(await readFile(spoken), { sourcePath: 'spoken.wav', inference: gated });
  assert.match(transcriptToSearchSource(control).text, /blue notebook/i);
  const observations = [];
  for (const source of sources) {
    for (const startSeconds of source.starts) {
      const wav = join(workspace, `${source.file}-${startSeconds}.wav`);
      execFileSync('ffmpeg', ['-v', 'error', '-ss', String(startSeconds), '-i', join(directory, source.file),
        '-t', '30', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', wav]);
      const bytes = await readFile(wav);
      const sourcePath = `${source.file} (${startSeconds}–${startSeconds + 30} s excerpt)`;
      const row = { file: source.file, startSeconds, requestedDurationSeconds: 30 };
      for (const [run, client] of [['whisper', inference], ['withVad', gated]]) {
        const start = performance.now();
        const result = await transcribeMedia(bytes, { sourcePath, inference: client });
        const text = transcriptToSearchSource(result).text;
        const words = text.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
        row[run] = { elapsedMs: performance.now() - start, audioMs: result.audioEndMs,
          status: result.status, speech: result.speech ?? null, segmentCount: result.segments.length, text,
          referencePhrasesFound: source.referencePhrases?.filter(phrase => words.includes(phrase)) ?? null };
      }
      observations.push(row);
    }
  }
  return { vad, control: { text: transcriptToSearchSource(control).text }, sources, observations,
    limits: ['Two instrumental piano recordings and four excerpts from two archival vocal recordings listed as public domain on Wikimedia Commons.',
      'Only fixed excerpts and selected reference phrases were assessed. Reference phrases have no time-aligned annotations, so this is not a word-error-rate measurement.',
      'FFmpeg prepares cropped WAVE fixtures. FiLens decodes the WAVE file and prepares model PCM. Model and voice-activity detection run locally on CPU.',
      'No-speech is the VAD gate result, which may suppress real singing. No lyrics support is inferred.'] };
}
