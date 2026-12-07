// @vitest-environment node
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { deflateSync } from 'node:zlib';
import { beforeAll, expect, it } from 'vitest';
import { pdfDocumentPages, readPdfWorker } from '../../../scripts/pdf-worker-asset';
import { createPdfFixture } from './fixtures/document.mjs';

type Terminal = 'close' | 'error';
interface Handler {
  streamControllers: Record<number, unknown>;
  streamSinks: Record<number, unknown>;
  on(action: string, read: (_: unknown, sink: { close(): void; error(error: Error): void }) => void): void;
  sendWithStream(action: string, data?: unknown): ReadableStream;
  destroy(): void;
}
type HandlerClass = new (source: string, target: string, port: MessagePort) => Handler;

const promises = {
  withResolvers<T>() {
    let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  },
  try: async (run: (...args: unknown[]) => unknown, ...args: unknown[]) => run(...args),
  allSettled: Promise.allSettled.bind(Promise)
};

function readHandler(source: string): HandlerClass {
  const start = source.indexOf('const CallbackKind = {'), end = source.indexOf('\n}\n', source.indexOf('class MessageHandler {'));
  assert(start >= 0 && end > start);
  // Use the generated handler with Node 20 equivalents for PDF.js's promise and error helpers.
  return new Function('assert', 'Promise', `const AbortException = Error, InvalidPDFException = Error,
    PasswordException = Error, ResponseException = Error, UnknownErrorException = Error;
    ${source.slice(start, end + 2)}
    return MessageHandler;`)(assert, promises) as HandlerClass;
}

let display: HandlerClass, worker: HandlerClass;
type DecodeProbe = { borrowed: Uint8Array; buffers: Uint8Array[] };
type InspectDecoded = (compressed: Uint8Array) => Promise<DecodeProbe>;
type WorkerCleanup = { key?: Uint8Array; password?: string | null; inspect: InspectDecoded };
let createDocument: (input: Uint8Array | undefined, sensitive: boolean, password: string | null,
  port: EventTarget, cleanup: (state: WorkerCleanup) => Promise<void>) => string;
let readDecryptedChunk: (identity: boolean) => { input: Uint8Array; chunk: Uint8Array; output: Uint8Array; reopened: Uint8Array };
beforeAll(async () => {
  const file = createRequire(import.meta.url).resolve('pdfjs-dist/build/pdf.mjs');
  const transform = pdfDocumentPages().transform;
  assert.equal(typeof transform, 'function');
  display = readHandler(Reflect.apply(transform as Function, undefined, [await readFile(file, 'utf8'), file]) as string);
  const generated = (await readPdfWorker(false)).toString();
  worker = readHandler(generated);
  const end = generated.indexOf('\nglobalThis.pdfjsWorker = {');
  assert(end >= 0);
  const prefix = generated.slice(0, end).replaceAll('import.meta.url', 'undefined')
    .replaceAll(/(\w+)\.toHex\(\)/g, 'toHex($1)').replaceAll('Math.sumPrecise(', 'sumBytes(');
  [createDocument, readDecryptedChunk] = new Function('Promise', 'toHex', 'sumBytes', prefix + `
    return [(data, filensSensitive, password, port, cleanup) => {
      LocalPdfManager.prototype.cleanup = function () {
        const xref = this.pdfDocument.xref;
        return cleanup({ key: xref.encrypt?.encryptionKey, password: this.password, async inspect(compressed) {
          const dict = new Dict(xref);
          const borrowed = new Uint8Array(2048).fill(7);
          const cipher = new ARCFourCipher(Uint8Array.of(1, 2, 3));
          const transform = new CipherTransform(null, function () { return cipher; });
          const decoder = transform.createStream(new Stream(borrowed, 0, borrowed.length, dict), 0);
          decoder.getBytes(8);
          const aliased = decoder.makeSubStream(0, 8).getBytes();
          decoder.ensureBuffer(2048);
          const grown = decoder.getBytes(8);
          const flate = new FlateStream(new Stream(compressed, 0, compressed.length, dict), compressed.length);
          const inflated = await flate.asyncGetBytes();
          const buffers = [aliased, grown, cipher.s, inflated];
          for (const [ImageStream, codec] of [[JpxStream, JpxImage], [Jbig2Stream, JBig2WasmImage]]) {
            const decode = codec.decode;
            codec.decode = async () => Uint8ClampedArray.of(19, 71, 163);
            try {
              const image = new ImageStream(new Stream(borrowed, 0, borrowed.length, dict), borrowed.length);
              buffers.push(await image.decodeImage(borrowed));
            } finally {
              codec.decode = decode;
            }
          }
          return { borrowed, buffers };
        } });
      };
      return WorkerMessageHandler.createDocumentHandler({
        docId: 'fixture', apiVersion: '5.4.624', data, filensSensitive, password, evaluatorOptions: {}
      }, port);
    }, identity => {
      const input = Uint8Array.of(53, 54);
      let chunk;
      const stream = new DecryptStream(new Stream(input), input.length, bytes => {
        return chunk = identity ? bytes : Uint8Array.of(9, 10);
      });
      const output = stream.getBytes();
      stream.reset();
      return { input, chunk, output, reopened: stream.getBytes() };
    }];`)(Object.assign(class extends Promise {}, promises), (bytes: Uint8Array) => Buffer.from(bytes).toString('hex'),
      (bytes: Uint8Array) => bytes.reduce((sum, value) => sum + value, 0));
});

it.each([
  ['display', 'close'], ['display', 'error'], ['worker', 'close'], ['worker', 'error']
] as const)('acknowledges late cancellation of a %s stream after %s', async (sinkSide, terminal: Terminal) => {
  const { port1, port2 } = new MessageChannel();
  const Producer = sinkSide === 'display' ? display : worker;
  const Consumer = sinkSide === 'display' ? worker : display;
  const producer = new Producer('producer', 'consumer', port1);
  const reason = new Error('No longer needed');
  let reader: ReadableStreamDefaultReader;
  let acknowledged = false;
  // Run cancellation just before the real handler sees the terminal message.
  port2.on('message', message => {
    if (message.stream === (terminal === 'close' ? 3 : 5)) {
      void reader.cancel(reason).then(() => { acknowledged = true; });
    }
  });
  const consumer = new Consumer('consumer', 'producer', port2);
  try {
    producer.on('Read', (_, sink) => {
      if (terminal === 'close') sink.close();
      else sink.error(new Error('Read failed'));
    });
    reader = consumer.sendWithStream('Read').getReader();
    await expect.poll(() => acknowledged).toBe(true);
    expect(await reader.read()).toEqual({ done: true, value: undefined });
    reader.releaseLock();
    await expect.poll(() => Object.keys(consumer.streamControllers)).toEqual([]);
    expect(Object.keys(producer.streamSinks)).toEqual([]);
  } finally {
    consumer.destroy();
    producer.destroy();
    port1.close();
    port2.close();
  }
});

it.each<{ ready: boolean; sensitive: boolean; failCleanup: boolean; file?: string; password?: string }>([
  { ready: true, sensitive: true, failCleanup: false },
  { ready: true, sensitive: true, failCleanup: true },
  { ready: false, sensitive: true, failCleanup: false },
  { ready: true, sensitive: false, failCleanup: false },
  { ready: true, sensitive: false, failCleanup: false, file: 'encrypted.pdf', password: 'test123' },
  { ready: true, sensitive: false, failCleanup: false, file: 'permissions-only.pdf' }
])('checks worker input and keys at teardown (ready=$ready, sensitive=$sensitive, failure=$failCleanup, file=$file)',
async ({ ready, sensitive, failCleanup, file, password }) => {
  const original = file ? new Uint8Array(await readFile(new URL(`../../converter-client/test/fixtures/password/${file}`, import.meta.url)))
    : createPdfFixture(1);
  const transferred = original.slice();
  const loaded = promises.withResolvers<void>(), stopped = promises.withResolvers<void>();
  const closing = promises.withResolvers<WorkerCleanup>();
  const release = promises.withResolvers<void>();
  const port = Object.assign(new EventTarget(), {
    postMessage(message: { action?: string; callback?: number; data?: Error; reason?: Error }) {
      if (message.action === 'GetDoc') loaded.resolve();
      else if (message.action === 'DocException') loaded.reject(message.data);
      else if (message.callback === 1) stopped.resolve();
      else if (message.callback === 2) stopped.reject(message.reason);
    }
  });
  const targetName = createDocument(ready ? undefined : transferred, sensitive, password ?? null, port, state => {
    closing.resolve(state);
    return release.promise;
  });
  const send = (action: string, data?: Uint8Array, callbackId?: number) =>
    port.dispatchEvent(new MessageEvent('message', { data: { action, data, callbackId, sourceName: 'fixture', targetName } }));
  if (ready) {
    send('Ready', transferred);
    await loaded.promise;
  }
  send('Terminate', undefined, 1);
  let key, probe: DecodeProbe | undefined;
  if (ready) {
    const state = await closing.promise;
    if (file) {
      expect(state.password).toBeNull();
      expect(state.key?.some(value => value !== 0)).toBe(true);
      key = new Uint8Array(state.key!.buffer);
    }
    probe = await state.inspect(new Uint8Array(deflateSync(Uint8Array.of(37, 80, 68, 70))));
    expect(probe.buffers.every(buffer => buffer.some(value => value !== 0))).toBe(true);
    expect(transferred).toEqual(original);
    if (failCleanup) release.reject(new Error('Cleanup failed.'));
    else release.resolve();
  }
  if (failCleanup) await expect(stopped.promise).rejects.toThrow('Cleanup failed.');
  else await stopped.promise;
  expect(transferred).toEqual(sensitive || password !== undefined ? new Uint8Array(original.length) : original);
  if (key) expect(key).toEqual(new Uint8Array(key.length));
  if (probe) {
    expect(probe.borrowed.every(value => value === 7)).toBe(true);
    const cleared = Boolean(sensitive || file);
    expect(probe.buffers.every(buffer => buffer.some(value => value !== 0))).toBe(!cleared);
    if (cleared) expect(probe.buffers.every(buffer => buffer.every(value => value === 0))).toBe(true);
  }
});

it('reconstructs the PDF.js AES lookup tables exactly', async () => {
  const file = createRequire(import.meta.url).resolve('pdfjs-dist/build/pdf.worker.mjs');
  const upstream = await readFile(file, 'utf8');
  const generated = (await readPdfWorker(false)).toString();
  const aesClasses = (source: string) => source.slice(source.indexOf('class AESBaseCipher {'), source.indexOf('class PDFBase {'));
  const keys = ['_s', '_inv_s', '_mix', '_mixCol', '_rcon'];
  const tables = (source: string, target: string) => new Function('keys', aesClasses(source) + `
    const cipher = ${target};
    return keys.map(key => cipher[key].slice(0, key === '_rcon' ? 11 : undefined));
  `)(keys);
  expect(tables(generated, 'Object.assign({}, AESBaseCipher, AES128Cipher)'))
    .toEqual(tables(upstream, 'new AES128Cipher(new Uint8Array(16))'));
});

it.each([false, true])('consumes a decoded PDF chunk with identity filter %s', identity => {
  const { input, chunk, output, reopened } = readDecryptedChunk(identity);
  expect(input).toEqual(Uint8Array.of(53, 54));
  expect(chunk).toEqual(identity ? input : new Uint8Array(2));
  expect(output).toEqual(identity ? input : Uint8Array.of(9, 10));
  expect(reopened).toEqual(output);
});
