// @vitest-environment node
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { beforeAll, expect, it } from 'vitest';
import { pdfDocumentPages, readPdfWorker } from '../../../scripts/pdf-worker-asset';

type Terminal = 'close' | 'error';
interface Handler {
  streamControllers: Record<number, unknown>;
  streamSinks: Record<number, unknown>;
  on(action: string, read: (_: unknown, sink: { close(): void; error(error: Error): void }) => void): void;
  sendWithStream(action: string, data?: unknown): ReadableStream;
  destroy(): void;
}
type HandlerClass = new (source: string, target: string, port: MessagePort) => Handler;

function readHandler(source: string): HandlerClass {
  const start = source.indexOf('const CallbackKind = {'), end = source.indexOf('\n}\n', source.indexOf('class MessageHandler {'));
  assert(start >= 0 && end > start);
  // Use the generated handler with Node 20 equivalents for PDF.js's promise and error helpers.
  const promises = {
    withResolvers() {
      let resolve!: (value: unknown) => void, reject!: (reason: unknown) => void;
      const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
      return { promise, resolve, reject };
    },
    try: async (run: (...args: unknown[]) => unknown, ...args: unknown[]) => run(...args),
    allSettled: Promise.allSettled.bind(Promise)
  };
  return new Function('assert', 'Promise', `const AbortException = Error, InvalidPDFException = Error,
    PasswordException = Error, ResponseException = Error, UnknownErrorException = Error;
    ${source.slice(start, end + 2)}
    return MessageHandler;`)(assert, promises) as HandlerClass;
}

let display: HandlerClass, worker: HandlerClass;
beforeAll(async () => {
  const file = createRequire(import.meta.url).resolve('pdfjs-dist/build/pdf.mjs');
  const transform = pdfDocumentPages().transform;
  assert.equal(typeof transform, 'function');
  display = readHandler(Reflect.apply(transform as Function, undefined, [await readFile(file, 'utf8'), file]) as string);
  worker = readHandler((await readPdfWorker(false)).toString());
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
