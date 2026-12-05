import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { openZipArchive } from '../src/parser/zip';

describe('Shared ZIP reader', () => {
  it.each(['STORE', 'DEFLATE'] as const)('reads %s files, directories, dates, Unicode paths and sliced input', async compression => {
    const zip = new JSZip();
    const date = new Date('2025-04-02T12:34:56Z');
    zip.file('目录/hello.txt', '中文 & hello', { date });
    zip.file('empty.bin', new Uint8Array(), { date });
    const bytes = await zip.generateAsync({ type: 'uint8array', compression, comment: 'ZIP comment' });
    const padded = new Uint8Array(bytes.length + 10);
    padded.set(bytes, 5);
    const entries = await openZipArchive(padded.subarray(5, bytes.length + 5));
    expect(entries.get('目录/')?.directory).toBe(true);
    expect(entries.get('目录/hello.txt')?.modified).toBe(date.getTime());
    await expect(entries.get('目录/hello.txt')?.text()).resolves.toBe('中文 & hello');
    await expect(entries.get('empty.bin')?.bytes()).resolves.toHaveLength(0);
  });

  it('finds the directory when a ZIP signature appears in the comment', async () => {
    const zip = new JSZip();
    zip.file('hello.txt', 'hello');
    const entries = await openZipArchive(await zip.generateAsync({ type: 'uint8array', comment: 'PK\u0005\u0006 inside comment' }));
    await expect(entries.get('hello.txt')?.text()).resolves.toBe('hello');
  });

  it.each(['STORE', 'DEFLATE'] as const)('returns independent %s entry bytes from a protected ZIP source', async compression => {
    const zip = new JSZip().file('entry.txt', 'Protected payload');
    const input = await zip.generateAsync({ type: 'uint8array', compression });
    const original = input.slice();
    const entry = (await openZipArchive(input, { sensitive: true })).get('entry.txt')!;
    const first = await entry.bytes(), second = await entry.bytes();
    first.fill(0);
    expect(new TextDecoder().decode(second)).toBe('Protected payload');
    expect(await entry.text()).toBe('Protected payload');
    expect(input).toEqual(original);
  });

  it('reads protected DEFLATE from a prefixed ZIP without altering the borrowed source', async () => {
    const data = new Uint8Array(300_000).fill(42);
    const zip = await new JSZip().file('entry.bin', data).generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const input = new Uint8Array(zip.length + 16).fill(7);
    input.set(zip, 16);
    const original = input.slice();
    const controller = new AbortController();
    const entry = (await openZipArchive(input, { sensitive: true, signal: controller.signal })).get('entry.bin')!;
    expect(Buffer.compare(await entry.bytes(), data)).toBe(0);
    controller.abort();
    expect(Buffer.compare(input, original)).toBe(0);
    await expect(entry.bytes()).rejects.toMatchObject({ name: 'AbortError' });
  });

  it.each([false, true])('clears protected text bytes after reading or aborting (compatibility reader: %s)', async prefixed => {
    const zip = new JSZip().file('entry.txt', 'Protected payload');
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
    const input = prefixed ? new Uint8Array(bytes.length + 16) : bytes;
    if (prefixed) input.set(bytes, 16);
    const entry = (await openZipArchive(input, { sensitive: true })).get('entry.txt')!;
    const read = entry.bytes;
    const controller = new AbortController();
    let owned: Uint8Array | undefined;
    entry.bytes = async (password, signal) => {
      owned = await read(password, signal);
      expect(new TextDecoder().decode(owned)).toBe('Protected payload');
      if (signal === controller.signal) controller.abort();
      return owned;
    };

    await expect(entry.text()).resolves.toBe('Protected payload');
    expect(owned?.every(byte => byte === 0)).toBe(true);
    await expect(entry.text(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(owned?.every(byte => byte === 0)).toBe(true);
    await expect(entry.text()).resolves.toBe('Protected payload');
  });

  it.each(['STORE', 'DEFLATE'] as const)('clears temporary protected %s chunks without changing the archive', async compression => {
    const data = Uint8Array.from({ length: 1_100_000 }, (_, index) => index % 251 + 1);
    const zip = new JSZip().file('large.bin', data);
    const bytes = await zip.generateAsync({ type: 'uint8array', compression });
    const original = bytes.slice();
    const archive = new AbortController();
    const entry = (await openZipArchive(bytes, { sensitive: true, signal: archive.signal })).get('large.bin')!;
    const temporary = { temporary: true };
    let offset = 0, previous: Uint8Array | undefined;
    for await (const chunk of entry.chunks!(undefined, temporary)!) {
      if (previous) expect(previous.every(byte => byte === 0)).toBe(true);
      expect(Buffer.compare(chunk, data.subarray(offset, offset + chunk.length))).toBe(0);
      offset += chunk.length;
      previous = chunk;
    }
    expect(previous?.every(byte => byte === 0)).toBe(true);
    expect(offset).toBe(data.length);

    let held: Uint8Array | undefined;
    for await (const chunk of entry.chunks!(undefined, temporary)!) { held = chunk; break; }
    expect(held?.every(byte => byte === 0)).toBe(true);

    for (const controller of [new AbortController(), archive]) {
      const iterator = entry.chunks!(controller === archive ? undefined : controller.signal, temporary)![Symbol.asyncIterator]();
      const first = (await iterator.next()).value as Uint8Array;
      expect(first[0]).toBe(1);
      controller.abort();
      expect(first.every(byte => byte === 0)).toBe(true);
      await expect(iterator.next()).rejects.toMatchObject({ name: 'AbortError' });
    }

    const stable = (await openZipArchive(bytes, { sensitive: true })).get('large.bin')!;
    const chunks: Uint8Array[] = [];
    for await (const chunk of stable.chunks!()!) chunks.push(chunk);
    expect(Buffer.compare(Buffer.concat(chunks), data)).toBe(0);
    expect(Buffer.compare(await stable.bytes(), data)).toBe(0);
    expect(Buffer.compare(bytes, original)).toBe(0);
  });

  it.each([false, true])('inflates a large binary entry without changing its bytes (sensitive=%s)', async sensitive => {
    const data = Uint8Array.from({ length: 1024 * 1024 }, (_, index) => index % 251);
    const zip = new JSZip();
    zip.file('large.bin', data);
    const archive = await openZipArchive(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), { sensitive });
    expect(Buffer.compare(await archive.get('large.bin')!.bytes(), data)).toBe(0);
  });

  it.each(['archive', 'entry'])('cancels a streamed DEFLATE read through the %s signal', async owner => {
    const zip = new JSZip().file('large.bin', new Uint8Array(400_000));
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const archive = new AbortController(), read = new AbortController();
    const entry = (await openZipArchive(bytes, { signal: archive.signal })).get('large.bin')!;
    const chunks = entry.chunks!(read.signal)![Symbol.asyncIterator]();
    expect((await chunks.next()).value.byteLength).toBeLessThan(400_000);
    (owner === 'archive' ? archive : read).abort();
    await expect(chunks.next()).rejects.toMatchObject({ name: 'AbortError' });
    if (owner === 'entry') await expect(entry.bytes()).resolves.toHaveLength(400_000);
  });

  it('lists without inflating corrupt content and fails when that entry is opened', async () => {
    const zip = new JSZip();
    zip.file('bad.txt', 'text', { createFolders: false });
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const view = new DataView(bytes.buffer);
    const start = 30 + view.getUint16(26, true) + view.getUint16(28, true);
    bytes[start] = 7;
    const archive = await openZipArchive(bytes);
    expect([...archive.keys()]).toEqual(['bad.txt']);
    await expect(archive.get('bad.txt')?.bytes()).rejects.toThrow();
  });

  it('normalizes parent components in entry names', async () => {
    const zip = new JSZip();
    zip.file('nested/../value.txt', 'value', { createFolders: false });
    const archive = await openZipArchive(await zip.generateAsync({ type: 'uint8array' }));
    expect([...archive.keys()]).toEqual(['value.txt']);
    await expect(archive.get('value.txt')?.text()).resolves.toBe('value');
  });

  it.each([
    ['a//b.txt', 'a//b.txt'], ['a/.../b.txt', 'a/.../b.txt'],
    ['a/..hidden/b.txt', 'a/..hidden/b.txt'], ['./a/../b.txt', 'b.txt'],
    ['../b.txt', 'b.txt'], ['/a/../b.txt', '/b.txt'], ['a/./', 'a/'], ['a/../', '/']
  ])('preserves ZIP path normalization for %s', async (name, expected) => {
    const zip = new JSZip().file(name, 'value', { createFolders: false });
    const archive = await openZipArchive(await zip.generateAsync({ type: 'uint8array' }));
    expect([...archive.keys()]).toEqual([expected]);
    await expect(archive.get(expected)?.text()).resolves.toBe('value');
  });

  it.each([3, 5])('rejects a forged uncompressed size of %i bytes', async size => {
    const zip = new JSZip();
    zip.file('test.txt', 'abcd');
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const view = new DataView(bytes.buffer);
    const directory = view.getUint32(bytes.length - 6, true);
    view.setUint32(directory + 24, size, true);
    const archive = await openZipArchive(bytes);
    await expect(archive.get('test.txt')?.bytes()).rejects.toThrow('Invalid ZIP entry size');
  });

  it('rejects truncated archives', async () => {
    const zip = new JSZip();
    zip.file('value.txt', 'value');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    await expect(openZipArchive(bytes.subarray(0, bytes.length - 1))).rejects.toThrow();
    await expect(openZipArchive(new Uint8Array())).rejects.toThrow();
  });

  it.each(['plain.txt', '目录/hello.txt'])('observes cancellation before indexing and on cached reads of %s', async name => {
    const zip = new JSZip();
    zip.file(name, 'hello');
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const controller = new AbortController();
    const entries = await openZipArchive(bytes, { signal: controller.signal });
    const entry = entries.get(name)!;
    await expect(entry.text()).resolves.toBe('hello');
    controller.abort();
    await expect(entry.text()).rejects.toMatchObject({ name: 'AbortError' });
    await expect(openZipArchive(bytes, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    // Per-read cancellation must also work on an archive without a default signal.
    const independent = (await openZipArchive(bytes)).get(name)!;
    await expect(independent.bytes(undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(independent.text()).resolves.toBe('hello');
  });

  it.each(['shared.txt', '目录/shared.txt'])('keeps a shared cache fill usable when one concurrent read of %s is cancelled', async name => {
    const zip = new JSZip(); zip.file(name, 'shared content');
    const entry = (await openZipArchive(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }))).get(name)!;
    const controller = new AbortController();
    const cancelled = entry.bytes(undefined, controller.signal).then(() => 'read', error => error.name);
    const current = entry.text().then(value => value, error => error.name);
    controller.abort();
    expect(await cancelled).toBe('AbortError');
    expect(await current).toBe('shared content');
    await expect(entry.text()).resolves.toBe('shared content');
  });

  it.each(['plain.txt', '目录/hello.txt'])('enforces size limits without inflating %s', async name => {
    const zip = new JSZip();
    zip.file(name, 'hello');
    const entries = await openZipArchive(await zip.generateAsync({ type: 'uint8array' }), { maxEntryBytes: 4 });
    await expect(entries.get(name)!.bytes()).rejects.toThrow('size limit');
    await expect(entries.get(name)!.bytes()).rejects.toThrow('size limit');
  });

  it.each([300_000, 600_000])('rejects large entries with a forged size of %i bytes', async size => {
    const zip = new JSZip();
    zip.file('large.bin', new Uint8Array(400_000));
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const view = new DataView(bytes.buffer);
    const directory = view.getUint32(bytes.length - 6, true);
    view.setUint32(directory + 24, size, true);
    const entry = (await openZipArchive(bytes)).get('large.bin')!;
    await expect(entry.bytes()).rejects.toThrow('Invalid ZIP entry size');
    await expect((async () => {
      for await (const _chunk of entry.chunks!()!) { /* Consume to validate the declared length. */ }
    })()).rejects.toThrow('Invalid ZIP entry size');
  });
});
