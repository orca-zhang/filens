import { Blob as NodeBlob } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openUnencryptedZipArchive, openZipArchive } from '../src/parser/zip';
import { openRangedZipArchive } from '../src/parser/zip-reader';
import { openZipSource } from '../src/parser/zip-source';

const url = 'https://files.example.test/large.cbz';
const blobUrl = 'blob:https://files.example.test/large.cbz';

async function fixture() {
  const zip = new JSZip();
  zip.file('first.txt', 'First selected file.');
  zip.file('middle.bin', new Uint8Array(512 * 1024));
  zip.file('last.txt', 'Last selected file.');
  zip.file('padding.bin', new Uint8Array(256 * 1024));
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE', comment: 'c'.repeat(65_535) });
}

async function zip64Fixture(offset = 0, commentLength = 0) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { zip64: true, offset, useWebWorkers: false });
  await writer.add('first.txt', new Uint8ArrayReader(new TextEncoder().encode('ZIP64 page.')), { level: 0 });
  await writer.add('padding.bin', new Uint8ArrayReader(new Uint8Array(768 * 1024)), { level: 0 });
  return writer.close(new Uint8Array(commentLength));
}

function trackBlobRanges(bytes: Uint8Array) {
  const reads: Uint8Array[] = [];
  const blob = {
    size: bytes.length,
    arrayBuffer: vi.fn(async () => { throw new Error('Unexpected full archive read'); }),
    slice(start: number, end: number) {
      return { arrayBuffer: async () => {
        const range = new Uint8Array(bytes.subarray(start, end));
        reads.push(range);
        return range.buffer;
      } };
    }
  };
  return { blob, reads };
}

function mockSource(bytes: Uint8Array, mode: 'range' | 'full' | 'hidden-headers' = 'range') {
  const requests: { range: string | null; size: number }[] = [];
  let etag = '"original"', pause = false, cancelled = false, truncated = false;
  const fetch = vi.fn(async (_source: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range');
    if (mode === 'full' || !range) {
      requests.push({ range, size: bytes.length });
      return new Response(bytes.slice().buffer as ArrayBuffer);
    }
    const match = /^bytes=(\d+)-(\d+)$/.exec(range)!;
    const begin = Number(match[1]), end = Number(match[2]) + 1;
    requests.push({ range, size: end - begin });
    if (pause && begin === 0 && end === 30) {
      return new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => {
        cancelled = true;
        reject(init!.signal!.reason);
      }, { once: true }));
    }
    const headers = new Headers({ ETag: etag });
    if (mode !== 'hidden-headers') headers.set('Content-Range', `bytes ${begin}-${end - 1}/${bytes.length}`);
    return new Response(bytes.slice(begin, truncated ? end - 1 : end).buffer as ArrayBuffer, { status: 206, headers });
  });
  vi.stubGlobal('fetch', fetch);
  return { requests, changed: () => { etag = '"changed"'; }, truncate: () => { truncated = true; },
    holdFirst: () => { pause = true; }, cancelled: () => cancelled };
}

afterEach(() => vi.unstubAllGlobals());

describe('ranged ZIP source', () => {
  it.each(['Blob', 'HTTP'] as const)('clears an owned full %s read after closing and preserves returned bytes', async kind => {
    const content = new Uint8Array(300_000).fill(42);
    const original = await new JSZip().file('payload.bin', content).generateAsync({ type: 'uint8array', compression: 'STORE' });
    // Extra leading bytes require the compatibility index. Leave the Blob on the direct index to exercise chunks.
    const snapshot = new Uint8Array(original.length + (kind === 'HTTP' ? 16 : 0));
    snapshot.set(original, snapshot.length - original.length);
    const response = new Response();
    vi.spyOn(response, 'arrayBuffer').mockResolvedValue(snapshot.buffer);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    const source = kind === 'HTTP' ? url : {
      size: original.length,
      async arrayBuffer() { return snapshot.buffer; },
      // Simulate a source that permits only full reads.
      slice() { throw new Error('Unsupported range'); }
    };
    const archive = new AbortController();
    const entry = (await openUnencryptedZipArchive(source, { sensitive: true, signal: archive.signal })).get('payload.bin')!;
    const data = await entry.bytes();
    let chunk: Uint8Array | undefined;
    if (kind === 'Blob') {
      for await (const part of entry.chunks!()!) { chunk = part; break; }
      expect(chunk).toBeDefined();
      chunk![0] = 7;
      expect((await entry.bytes())[0]).toBe(42);
    }
    expect(Buffer.compare(snapshot.subarray(-original.length), original)).toBe(0);
    archive.abort();
    expect(snapshot.every(byte => byte === 0)).toBe(true);
    expect(Buffer.compare(data, content)).toBe(0);
    if (chunk) expect(chunk[0]).toBe(7);
    await expect(entry.bytes(undefined, new AbortController().signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it.each(['invalid ZIP', 'cancelled read'] as const)('clears a protected full Blob read on %s', async failure => {
    const snapshot = Uint8Array.of(80, 75, 13, 42);
    const controller = new AbortController();
    const blob = {
      size: snapshot.length,
      slice() { throw new Error('Unexpected range'); },
      async arrayBuffer() {
        if (failure === 'cancelled read') controller.abort();
        return snapshot.buffer;
      }
    };
    const opening = openUnencryptedZipArchive(blob, { sensitive: true, signal: controller.signal });
    if (failure === 'cancelled read') await expect(opening).rejects.toMatchObject({ name: 'AbortError' });
    else await expect(opening).rejects.toThrow();
    expect(snapshot.every(byte => byte === 0)).toBe(true);
  });

  it.each(['STORE', 'DEFLATE'] as const)('releases protected tail, header and %s payload ranges', async compression => {
    const content = 'Protected attachment from the ZIP tail';
    const bytes = await new JSZip().file('padding.bin', new Uint8Array(128 * 1024), { compression: 'STORE' })
      .file('late.txt', content, { compression }).generateAsync({ type: 'uint8array' });
    const original = bytes.slice();
    const { blob, reads } = trackBlobRanges(bytes);
    const archive = await openUnencryptedZipArchive(blob, { sensitive: true });
    expect(reads).toHaveLength(1);
    expect(reads[0].every(byte => byte === 0)).toBe(true);
    const entry = archive.get('late.txt')!;
    const payload = await entry.bytes();
    expect(new TextDecoder().decode(payload)).toBe(content);
    expect(reads).toHaveLength(3);
    expect(reads[1].every(byte => byte === 0)).toBe(true);
    if (compression === 'STORE') expect(payload.buffer).toBe(reads[2].buffer);
    else expect(reads[2].every(byte => byte === 0)).toBe(true);
    payload.fill(0);
    await expect(entry.text()).resolves.toBe(content);
    expect(reads.every(range => range.every(byte => byte === 0))).toBe(true);
    expect(Buffer.compare(bytes, original)).toBe(0);
    expect(blob.arrayBuffer).not.toHaveBeenCalled();
  });

  it.each(['STORE', 'DEFLATE'] as const)('clears protected %s streaming ranges on return and abort', async compression => {
    const content = randomBytes(1024 * 1024 + 8192);
    content[0] = 80;
    const bytes = await new JSZip().file('padding.bin', new Uint8Array(128 * 1024), { compression: 'STORE' })
      .file('stream.txt', content, { compression }).generateAsync({ type: 'uint8array' });
    const { blob, reads } = trackBlobRanges(bytes);
    const entry = (await openUnencryptedZipArchive(blob, { sensitive: true })).get('stream.txt')!;
    for (const exit of ['return', 'abort'] as const) {
      const controller = new AbortController();
      const iterator = entry.chunks!(controller.signal, { temporary: true })![Symbol.asyncIterator]();
      const { value } = await iterator.next();
      expect(value[0]).toBe(80);
      if (exit === 'return') await iterator.return!();
      else {
        controller.abort();
        expect(value.every((byte: number) => byte === 0)).toBe(true);
        expect(reads.every(range => range.every(byte => byte === 0))).toBe(true);
        await expect(iterator.next()).rejects.toMatchObject({ name: 'AbortError' });
      }
      expect(value.every((byte: number) => byte === 0)).toBe(true);
      expect(reads.every(range => range.every(byte => byte === 0))).toBe(true);
    }
    const retained: Uint8Array[] = [];
    for await (const chunk of entry.chunks!()!) retained.push(chunk);
    expect(Buffer.compare(Buffer.concat(retained), content)).toBe(0);
    for (const chunk of retained) chunk.fill(0);
    expect(reads.every(range => range.every(byte => byte === 0))).toBe(true);
  });

  it('clears a protected ZIP64 record and directory fetched separately from the tail', async () => {
    const { blob, reads } = trackBlobRanges(await zip64Fixture(0, 65_535));
    const archive = await openUnencryptedZipArchive(blob, { sensitive: true });
    expect(reads).toHaveLength(3);
    expect(reads.every(range => range.every(byte => byte === 0))).toBe(true);
    await expect(archive.get('first.txt')!.text()).resolves.toBe('ZIP64 page.');
    expect(reads.every(range => range.every(byte => byte === 0))).toBe(true);
  });

  it('clears consumed HTTP response chunks, including those from a short protected range', async () => {
    const bytes = await fixture(), chunks: Uint8Array[] = [];
    let truncate = false;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit) => {
      const [, first, last] = /^bytes=(\d+)-(\d+)$/.exec(new Headers(options.headers).get('Range')!)!;
      const start = Number(first), end = Number(last) + 1;
      const data = new Uint8Array(bytes.subarray(start, truncate ? end - 1 : end));
      if (end - start > 1) chunks.push(data);
      const body = new ReadableStream({ start(controller) { controller.enqueue(data); controller.close(); } });
      return new Response(body, { status: 206, headers: { 'Content-Range': `bytes ${first}-${last}/${bytes.length}` } });
    }));
    const archive = await openZipArchive(url, { sensitive: true });
    await expect(archive.get('first.txt')!.text()).resolves.toBe('First selected file.');
    expect(chunks).toHaveLength(4);
    expect(chunks.every(chunk => chunk.every(byte => byte === 0))).toBe(true);
    truncate = true;
    await expect(archive.get('last.txt')!.text()).rejects.toThrow('Invalid ZIP range response length');
    expect(chunks).toHaveLength(5);
    expect(chunks.at(-1)?.every(byte => byte === 0)).toBe(true);
  });

  it('clears a protected Blob slice that resolves after a cancelled read', async () => {
    const bytes = await fixture(), { blob } = trackBlobRanges(bytes);
    const archive = await openUnencryptedZipArchive(blob, { sensitive: true });
    const entry = archive.get('first.txt')!, slice = blob.slice;
    let deliver!: (buffer: ArrayBuffer) => void;
    const delayed = new Promise<ArrayBuffer>(resolve => { deliver = resolve; });
    const held = new Uint8Array(bytes.subarray(30 + 'first.txt'.length, 30 + 'first.txt'.length + entry.size!));
    const start = vi.fn(() => delayed);
    vi.spyOn(blob, 'slice').mockImplementation((from, end) => end - from === entry.size ? { arrayBuffer: start } : slice(from, end));
    const controller = new AbortController();
    const pending = entry.bytes(undefined, controller.signal);
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    controller.abort();
    deliver(held.buffer);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(held.every(byte => byte === 0)).toBe(true);
    await expect(archive.get('last.txt')!.text()).resolves.toBe('Last selected file.');
  });

  it.each([url, blobUrl])('reads a separate central directory and fetches only selected entries from %s', async input => {
    const bytes = await fixture(), source = mockSource(bytes);
    const archive = await openZipArchive(input);
    expect([...archive.keys()]).toEqual(['first.txt', 'middle.bin', 'last.txt', 'padding.bin']);
    expect(source.requests).toHaveLength(3);
    await expect(archive.get('first.txt')!.text()).resolves.toBe('First selected file.');
    await expect(archive.get('last.txt')!.text()).resolves.toBe('Last selected file.');
    expect(source.requests).toHaveLength(7);
    expect(source.requests.reduce((sum, request) => sum + request.size, 0)).toBeLessThan(bytes.length / 8);
    expect(source.requests.every(request => request.range)).toBe(true);
  });

  it('streams a large DEFLATE entry from a ranged ZIP', async () => {
    const content = 'Catalog entry 星表\n'.repeat(30_000);
    const zip = new JSZip().file('catalog.txt', content, { compression: 'DEFLATE' });
    zip.file('unused.bin', new Uint8Array(512 * 1024), { compression: 'STORE' });
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const source = mockSource(bytes);
    const entry = (await openZipArchive(url)).get('catalog.txt')!;
    const chunks: Uint8Array[] = [];
    for await (const chunk of entry.chunks!()!) chunks.push(chunk);
    expect(chunks.length).toBeGreaterThan(1);
    expect(Buffer.concat(chunks).toString()).toBe(content);
    expect(source.requests.map(request => request.range)).toContain('bytes=0-29');
    expect(source.requests.every(request => request.range)).toBe(true);
    expect(source.requests.reduce((sum, request) => sum + request.size, 0)).toBeLessThan(bytes.length / 4);
  });

  it.each(['STORE', 'DEFLATE'] as const)('reads %s entry payloads in bounded ranges', async compression => {
    const content = randomBytes(2 * 1024 * 1024 + 8192);
    const zip = new JSZip().file('large.bin', content, { compression });
    zip.file('unused.bin', new Uint8Array(256 * 1024), { compression: 'STORE' });
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const source = mockSource(bytes);
    const entry = (await openZipArchive(url)).get('large.bin')!;
    const start = source.requests.length;
    const stream = entry.chunks!()![Symbol.asyncIterator]();
    const first = await stream.next();
    expect(first.done).toBe(false);
    expect(first.value.byteLength).toBeLessThan(content.length);
    // Once the first output arrives, the rest of the entry is still unread.
    expect(source.requests.slice(start).reduce((sum, request) => sum + request.size, 0)).toBeLessThan(content.length);
    const chunks = [first.value];
    for (let next = await stream.next(); !next.done; next = await stream.next()) chunks.push(next.value);
    expect(Buffer.compare(Buffer.concat(chunks), content)).toBe(0);
    const ranges = source.requests.slice(start);
    expect(ranges[0].range).toBe('bytes=0-29');
    expect(ranges.slice(1)).toHaveLength(3);
    expect(ranges.slice(1).every(request => request.size <= 1024 * 1024)).toBe(true);

    const nextRead = source.requests.length;
    const preview = entry.chunks!()![Symbol.asyncIterator]();
    await preview.next();
    await preview.return!();
    expect(source.requests.slice(nextRead).map(request => request.size)).toEqual([30, 1024 * 1024]);
  });

  it.each(['full', 'hidden-headers'] as const)('uses a whole response when the server has %s support', async mode => {
    const bytes = await fixture(), source = mockSource(bytes, mode);
    const archive = await openZipArchive(url);
    await expect(archive.get('first.txt')!.text()).resolves.toBe('First selected file.');
    expect(source.requests.map(request => request.range)).toEqual(mode === 'full' ? ['bytes=0-0'] : ['bytes=0-0', null]);
  });

  it('keeps the whole response for a small ZIP or a protected Office envelope opened by Blob URL', async () => {
    const small = await new JSZip().file('first.txt', 'Small ZIP').generateAsync({ type: 'uint8array' });
    let source = mockSource(small);
    await expect((await openZipArchive(blobUrl)).get('first.txt')!.text()).resolves.toBe('Small ZIP');
    expect(source.requests.map(request => request.range)).toEqual(['bytes=0-0', null]);
    const envelope = new Uint8Array(128 * 1024);
    envelope[0] = 0xd0;
    source = mockSource(envelope);
    await expect(openZipSource(blobUrl, {}, 0xd0)).resolves.toEqual(envelope);
    expect(source.requests.map(request => request.range)).toEqual(['bytes=0-0', null]);
  });

  it('rejects a changed version after indexing the central directory', async () => {
    const source = mockSource(await fixture());
    const archive = await openZipArchive(url);
    source.changed();
    await expect(archive.get('first.txt')!.text()).rejects.toThrow('ZIP range response does not match the archive');
  });

  it('rejects a short response body even when the response advertises the requested range', async () => {
    const source = mockSource(await fixture());
    const archive = await openZipArchive(url);
    source.truncate();
    await expect(archive.get('first.txt')!.text()).rejects.toThrow('Invalid ZIP range response length');
  });

  it.each(['目录/文.txt', 'café.txt', 'grüße.txt'])('reads the legacy ZIP path %s without a full GET', async name => {
    const unicodeName = '目录/文.txt';
    const zip = new JSZip().file(unicodeName, 'Readable path', { createFolders: false });
    const rawName = name === 'grüße.txt' ? Buffer.from(name) : Buffer.from('caf\x82.txt', 'latin1');
    const bytes = await zip.generateAsync({ type: 'uint8array', encodeFileName: value =>
      value === unicodeName ? rawName : Buffer.from(value) });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const central = view.getUint32(bytes.length - 6, true);
    expect(view.getUint16(central + 8, true) & 0x800).toBe(0);
    const unicodeExtra = central + 46 + rawName.length;
    expect(view.getUint16(unicodeExtra, true)).toBe(0x7075);
    if (name !== unicodeName) bytes[unicodeExtra + 5] ^= 1; // Invalidate the stored filename CRC.
    const source = mockSource(bytes);
    const archive = await openZipArchive(url);
    await expect(archive.get(name)!.text()).resolves.toBe('Readable path');
    expect(source.requests.every(request => request.range)).toBe(true);
  });

  it('reads a ZIP64 end record outside the tail when the ZIP comment is full', async () => {
    const bytes = await zip64Fixture(0, 65_535), source = mockSource(bytes);
    const record = bytes.length - 65_535 - 22 - 20 - 56;
    const archive = await openZipArchive(url);
    await expect(archive.get('first.txt')!.text()).resolves.toBe('ZIP64 page.');
    expect(source.requests.map(request => request.range)).toContain(`bytes=${record}-${record + 55}`);
    expect(source.requests.every(request => request.range)).toBe(true);
    const buffered = await openZipArchive(bytes);
    await expect(buffered.get('first.txt')!.text()).resolves.toBe('ZIP64 page.');
  });

  it('reads entries at ZIP64 offsets past 4 GiB', async () => {
    const offset = 2 ** 32 + 4096;
    const bytes = await zip64Fixture(offset);
    const read = vi.fn(async (start: number, size: number) => {
      expect(start).toBeGreaterThanOrEqual(offset);
      expect(start + size).toBeLessThanOrEqual(offset + bytes.length);
      return bytes.subarray(start - offset, start - offset + size);
    });
    const archive = await openRangedZipArchive(offset + bytes.length, read, {});
    await expect(archive?.get('first.txt')?.text()).resolves.toBe('ZIP64 page.');
    expect(read).toHaveBeenCalledWith(offset, 30, undefined);
    expect(read.mock.calls).toHaveLength(3);
  });

  it.each([
    [url, 'archive'], [url, 'entry'], [blobUrl, 'archive'], [blobUrl, 'entry']
  ] as const)('cancels a pending fetch from %s through the %s signal', async (input, owner) => {
    const source = mockSource(await fixture());
    const book = new AbortController(), entry = new AbortController();
    const archive = await openZipArchive(input, { signal: book.signal });
    source.holdFirst();
    const pending = expect(archive.get('first.txt')!.bytes(undefined, entry.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(source.requests.at(-1)?.range).toBe('bytes=0-29'));
    if (owner === 'archive') book.abort();
    else {
      entry.abort();
      await expect(archive.get('last.txt')!.text()).resolves.toBe('Last selected file.');
    }
    await pending;
    expect(source.cancelled()).toBe(true);
  });

  it.each([
    ['ZIP', fixture, 'First selected file.'], ['ZIP64', zip64Fixture, 'ZIP64 page.'],
  ] as const)('reads a large local %s Blob by slices', async (_, create, expectedText) => {
    const bytes = await create();
    const blob = new NodeBlob([bytes as Uint8Array<ArrayBuffer>]) as unknown as Blob;
    const full = vi.spyOn(blob, 'arrayBuffer'), slice = vi.spyOn(blob, 'slice');
    const archive = await openZipArchive(blob);
    await expect(archive.get('first.txt')!.text()).resolves.toBe(expectedText);
    expect(full).not.toHaveBeenCalled();
    expect(slice.mock.calls.reduce((sum, [start = 0, end = 0]) => sum + end - start, 0)).toBeLessThan(blob.size / 8);
  });

  it.each(['local', 'sensitive', 'retry'] as const)('reads adjacent small ZIP parts with %s options', async mode => {
    const zip = new JSZip();
    for (let i = 0; i < 160; i++) zip.file(`part-${i}.txt`, `Part ${i}`.padEnd(512, '.'));
    zip.file('unused.bin', new Uint8Array(1024 * 1024));
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
    const blob = new NodeBlob([bytes as Uint8Array<ArrayBuffer>]) as unknown as Blob;
    const full = vi.spyOn(blob, 'arrayBuffer'), nativeSlice = blob.slice.bind(blob);
    const slice = vi.spyOn(blob, 'slice').mockImplementation((start = 0, end = 0, type) => {
      const part = nativeSlice(start, end, type);
      if (mode === 'retry' && end - start === 64 * 1024) {
        vi.spyOn(part, 'arrayBuffer').mockRejectedValueOnce(new Error('Wide slice unavailable.'));
      }
      return part;
    });
    const archive = await openZipArchive(blob, { sensitive: mode === 'sensitive' });
    slice.mockClear();
    const first = await archive.get('part-0.txt')!.bytes();
    first.fill(0);
    await expect(archive.get('part-0.txt')!.text()).resolves.toBe('Part 0'.padEnd(512, '.'));
    await expect(archive.get('part-1.txt')!.text()).resolves.toBe('Part 1'.padEnd(512, '.'));
    const sizes = slice.mock.calls.map(([start = 0, end = 0]) => end - start);
    const exact = [30, 512, 30, 512, 30, 512];
    if (mode === 'local') expect(sizes).toEqual([64 * 1024]);
    if (mode === 'sensitive') expect(sizes).toEqual(exact);
    if (mode === 'retry') expect(sizes).toEqual(exact.flatMap(size => [64 * 1024, size]));
    slice.mockClear();
    const large = archive.get('unused.bin')!.chunks!()![Symbol.asyncIterator]();
    expect((await large.next()).value?.byteLength).toBe(1024 * 1024);
    await large.return?.();
    expect(slice.mock.calls.map(([start = 0, end = 0]) => end - start)).toEqual([30, 1024 * 1024]);
    expect(full).not.toHaveBeenCalled();
  });
});
