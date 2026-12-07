import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { serveZipFixture } from './zip-range-fixture';

test('reads large ZIP entries with native inflate, preserves cancellation and rejects forged sizes', async ({ page }) => {
  const data = Uint8Array.from({ length: 400_000 }, (_, index) => index % 251);
  const bytes = zipSync({ 'large.bin': data });
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/core/src/zip.ts')}`, page.url()).href;
  const result = await page.evaluate(async ({ moduleUrl, bytes }) => {
    const { openUnencryptedZipArchive } = await import(/* @vite-ignore */ moduleUrl);
    const NativeDecompressionStream = globalThis.DecompressionStream;
    let inflates = 0;
    globalThis.DecompressionStream = new Proxy(NativeDecompressionStream, {
      construct(target, args) { inflates++; return Reflect.construct(target, args); }
    });
    try {
      const source = new Uint8Array(bytes);
      const entry = (await openUnencryptedZipArchive(source)).get('large.bin')!;
      const controller = new AbortController();
      const pending = entry.bytes(undefined, controller.signal);
      queueMicrotask(() => controller.abort());
      const cancelled = await pending.then(() => 'loaded', (error: Error) => error.name);
      const loaded: Uint8Array = await entry.bytes();
      const cached = loaded === await entry.bytes();
      const errors = [];
      for (const size of [300_000, 600_000]) {
        const forged = source.slice();
        const view = new DataView(forged.buffer);
        const directory = view.getUint32(forged.length - 6, true);
        view.setUint32(directory + 24, size, true);
        const invalid = (await openUnencryptedZipArchive(forged)).get('large.bin')!;
        errors.push(await invalid.bytes().then(() => 'loaded', (error: Error) => error.message));
      }
      return { cancelled, cached, inflates, errors, length: loaded.length,
        matches: loaded.every((value, index) => value === index % 251) };
    } finally { globalThis.DecompressionStream = NativeDecompressionStream; }
  }, { moduleUrl, bytes: [...bytes] });
  expect(result).toEqual({ cancelled: 'AbortError', cached: true, inflates: 3,
    errors: ['Invalid ZIP entry size.', 'Invalid ZIP entry size.'], length: data.length, matches: true });
});

test('reads a protected entry near the tail over HTTP and through Blob slices and URLs', async ({ page }) => {
  const text = 'Stored document attachment near the ZIP tail';
  const bytes = zipSync({ 'unused.bin': new Uint8Array(1024 * 1024), 'late.txt': strToU8(text) }, { level: 0 });
  const server = await serveZipFixture(Buffer.from(bytes), 'zip');
  try {
    await page.goto('./');
    const moduleUrl = new URL(`@fs${resolve('packages/core/src/zip.ts')}`, page.url()).href;
    const result = await page.evaluate(async ({ moduleUrl, bytes, url }) => {
      const { openUnencryptedZipArchive } = await import(/* @vite-ignore */ moduleUrl);
      const original = new Blob([Uint8Array.from(atob(bytes), character => character.charCodeAt(0))]);
      const reads: Uint8Array[] = [];
      const source = {
        size: original.size,
        arrayBuffer: () => { throw new Error('Unexpected whole archive read'); },
        slice: (start: number, end: number) => ({ async arrayBuffer() {
          const buffer = await original.slice(start, end).arrayBuffer();
          reads.push(new Uint8Array(buffer));
          return buffer;
        } })
      };
      const options = { sensitive: true };
      const local = await openUnencryptedZipArchive(source, options);
      const tailCleared = reads[0].every(byte => byte === 0);
      const localText = await local.get('late.txt')!.text();
      const remoteText = await (await openUnencryptedZipArchive(url, options)).get('late.txt')!.text();
      const blobUrl = URL.createObjectURL(original);
      const blobUrlRanges: (string | null)[] = [];
      const nativeFetch = window.fetch;
      window.fetch = (source, init) => {
        if (source === blobUrl) blobUrlRanges.push(new Headers(init?.headers).get('Range'));
        return nativeFetch.call(window, source, init);
      };
      try {
        const urlText = await (await openUnencryptedZipArchive(blobUrl, options)).get('late.txt')!.text();
        return { localText, remoteText, urlText, blobUrlRanges, tailCleared, localCleared: reads.every(range => range.every(byte => byte === 0)) };
      } finally {
        window.fetch = nativeFetch;
        URL.revokeObjectURL(blobUrl);
      }
    }, { moduleUrl, bytes: Buffer.from(bytes).toString('base64'), url: server.url });
    expect(result).toMatchObject({ localText: text, remoteText: text, urlText: text, tailCleared: true, localCleared: true });
    expect(result.blobUrlRanges[0]).toBe('bytes=0-0');
    expect(result.blobUrlRanges.length).toBeGreaterThan(1);
    expect(result.blobUrlRanges.every(range => /^bytes=\d+-\d+$/.test(range ?? ''))).toBe(true);
    expect(server.requests.every(request => request.range)).toBe(true);
    expect(server.requests.reduce((sum, request) => sum + request.sent, 0)).toBeLessThan(bytes.length / 8);
  } finally { await server.close(); }
});

test('clears protected full ZIP snapshots when the archive closes', async ({ page }) => {
  const content = new Uint8Array(300_000).fill(42);
  const zip = zipSync({ 'entry.bin': content, 'hello.txt': [strToU8('stored entry'), { level: 0 }] });
  await page.goto('./');
  const moduleUrl = new URL(`@fs${resolve('packages/core/src/zip.ts')}`, page.url()).href;
  const result = await page.evaluate(async ({ moduleUrl, zip }) => {
    const { openZipArchive } = await import(/* @vite-ignore */ moduleUrl);
    const original = Uint8Array.from(atob(zip), character => character.charCodeAt(0));
    const prefixed = new Uint8Array(original.length + 16);
    prefixed.set(original, 16);
    const blob = new Blob([prefixed]);
    let owned: Uint8Array | undefined;
    blob.arrayBuffer = async () => {
      const buffer = await Blob.prototype.arrayBuffer.call(blob);
      owned = new Uint8Array(buffer);
      return buffer;
    };
    const controller = new AbortController();
    const options = { signal: controller.signal, sensitive: true };
    const archive = await openZipArchive(blob, options);
    const borrowed = await openZipArchive(prefixed, options);
    const stored = await archive.get('hello.txt')!.text();
    const retained: Uint8Array = await archive.get('entry.bin')!.bytes();
    controller.abort();
    const error = await borrowed.get('entry.bin')!.bytes().catch((error: Error) => error.name);
    return { stored, cleared: owned?.every(byte => byte === 0), error,
      retained: retained.length === 300_000 && retained.every(byte => byte === 42),
      borrowed: original.every((byte, index) => byte === prefixed[index + 16]) };
  }, { moduleUrl, zip: Buffer.from(zip).toString('base64') });
  expect(result).toEqual({ stored: 'stored entry', cleared: true, error: 'AbortError', retained: true, borrowed: true });
});
