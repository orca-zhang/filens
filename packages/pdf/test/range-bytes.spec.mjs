import { expect, it, vi } from 'vitest';
import { PdfContentBytes, PdfDecodedBuffers, PdfRangeBytes } from '../src/range-bytes.mjs';

it('clears owned decoded copies while preserving borrowed views and transferred results', () => {
  const decoded = new PdfDecodedBuffers();
  const content = new PdfContentBytes(decoded);
  const first = Uint8Array.of(1, 2), second = Uint8Array.of(3, 4);
  content.append(first);
  content.append(second);
  const borrowed = content.subarray(0, 2);
  const merged = content.subarray(1, 3);
  const copy = content.slice(0, 2);
  const transferred = structuredClone(copy, { transfer: [copy.buffer] });
  expect(merged).toEqual(Uint8Array.of(2, 3));
  decoded.close();
  expect(borrowed).toEqual(first);
  expect(first).toEqual(Uint8Array.of(1, 2));
  expect(merged).toEqual(new Uint8Array(2));
  expect(copy.byteLength).toBe(0);
  expect([...transferred]).toEqual([...first]);
  const late = Uint8Array.of(5, 6);
  decoded.add(late);
  expect(late).toEqual(new Uint8Array(2));
});

it('allocates only written PDF chunks and reads across a split progressive write', () => {
  const size = 64 * 1024, length = 60 * 1024 * 1024 + 3;
  const bytes = new PdfRangeBytes(length, size);
  bytes.set(Uint8Array.of(7, 8, 9), length - 3);
  bytes.set(Uint8Array.of(1, 2, 3, 4), size - 2);
  bytes.set(Uint8Array.of(5, 6), size + 2);
  expect(bytes.chunks.size).toBe(3);
  expect(bytes.chunks.get(Math.floor(length / size)).byteLength).toBe(3);
  expect([...bytes.subarray(size - 2, size + 4)]).toEqual([1, 2, 3, 4, 5, 6]);
  expect([...bytes.subarray(length - 3, length)]).toEqual([7, 8, 9]);
  expect(bytes.byteAt(length - 1)).toBe(9);
});

it('reuses the current chunk for consecutive reads and sees bytes committed in place', () => {
  const bytes = new PdfRangeBytes(11, 4);
  bytes.set(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11), 0);
  const lookup = vi.spyOn(bytes.chunks, 'get');
  const positions = [0, 3, 2, 4, 7, 9, 10, 6, 5];
  expect(positions.map(position => bytes.byteAt(position))).toEqual([1, 4, 3, 5, 8, 10, 11, 7, 6]);
  expect(lookup.mock.calls).toEqual([[0], [1], [2], [1]]);
  lookup.mockRestore();

  const replacement = new PdfRangeBytes(4, 4);
  replacement.set(Uint8Array.of(12, 13, 14, 15), 0);
  bytes.commitRange(replacement, 4);
  expect(bytes.byteAt(5)).toBe(13);
  bytes.set(Uint8Array.of(16), 5);
  expect(bytes.byteAt(5)).toBe(16);
});

it('reads page content across raw chunks and decoded parts without copying their backing storage', () => {
  const raw = new PdfRangeBytes(8, 4);
  raw.set(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8), 0);
  const decoded = Uint8Array.of(9, 10, 11);
  const content = new PdfContentBytes();
  for (const view of raw.views(1, 7)) content.append(view);
  content.append(new Uint8Array(0));
  content.append(decoded);
  expect(content.byteLength).toBe(9);
  const views = [...content.views(2, 8)];
  expect(views).toEqual([Uint8Array.of(4), Uint8Array.of(5, 6, 7), Uint8Array.of(9, 10)]);
  expect(views[0].buffer).toBe(raw.chunks.get(0).buffer);
  expect(views[2].buffer).toBe(decoded.buffer);
  for (const [begin, end] of [[7, 9], [2, 8]]) {
    const payload = content.slice(begin, end);
    const transferred = structuredClone(payload, { transfer: [payload.buffer] });
    expect(payload.byteLength).toBe(0);
    expect([...transferred]).toEqual([...content.subarray(begin, end)]);
  }
  expect(content.subarray(1, 3).buffer).toBe(raw.chunks.get(0).buffer);
  expect(content.subarray(7, 10).buffer).toBe(decoded.buffer);
  expect(content.subarray(2, 8)).toEqual(Uint8Array.of(4, 5, 6, 7, 9, 10));
  expect([0, 2, 3, 6, 8, 1, 5].map(position => content.byteAt(position))).toEqual([2, 4, 5, 9, 11, 3, 7]);
});

it('stages a fragmented range and transfers complete chunk storage after validation', async () => {
  const bytes = new PdfRangeBytes(11, 4);
  bytes.set(Uint8Array.of(7, 8), 4);
  const existing = bytes.subarray(4, 8);
  const unaligned = Uint8Array.of(8, 9, 10, 11, 12).buffer;
  const fragments = [Uint8Array.of(7).buffer, unaligned, Uint8Array.of(13).buffer];
  const reader = { async read() { return fragments.length ? { value: fragments.shift() } : { done: true }; } };
  const staged = await PdfRangeBytes.read(reader, 7, 4);
  expect(staged.chunks.get(0).buffer).not.toBe(unaligned);
  expect(staged.chunks.get(1).buffer).not.toBe(unaligned);
  expect(bytes.chunks.size).toBe(1);
  expect([...existing]).toEqual([7, 8, 0, 0]);
  bytes.commitRange(staged, 4);
  expect([...existing]).toEqual([7, 8, 9, 10]);
  expect(bytes.chunks.get(2)).toBe(staged.chunks.get(1));
  expect([...bytes.subarray(4, 11)]).toEqual([7, 8, 9, 10, 11, 12, 13]);
});

it('adopts aligned transferred fragments including the short final chunk', async () => {
  const first = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8).buffer;
  const last = Uint8Array.of(9, 10, 11).buffer;
  const fragments = [first, last];
  const reader = { async read() { return fragments.length ? { value: fragments.shift() } : { done: true }; } };
  const staged = await PdfRangeBytes.read(reader, 11, 4);
  const bytes = new PdfRangeBytes(15, 4);
  bytes.set(Uint8Array.of(16), 4);
  const existing = bytes.subarray(4, 8);
  bytes.commitRange(staged, 4);
  expect(staged.chunks.get(0).buffer).toBe(first);
  expect(bytes.chunks.get(2).buffer).toBe(first);
  expect(bytes.chunks.get(2).byteOffset).toBe(4);
  expect(bytes.chunks.get(3).buffer).toBe(last);
  expect([...existing]).toEqual([1, 2, 3, 4]);
  expect([...bytes.subarray(4, 15)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
});

it('copies single and multiple chunks into transferable storage without detaching source bytes', () => {
  const bytes = new PdfRangeBytes(9, 4);
  const source = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9);
  bytes.set(source, 0);
  for (const [begin, end] of [[1, 3], [3, 9]]) {
    const copy = bytes.slice(begin, end);
    expect(copy.buffer.byteLength).toBe(end - begin);
    const received = structuredClone(copy, { transfer: [copy.buffer] });
    expect([...received]).toEqual([...source.subarray(begin, end)]);
    expect(copy.byteLength).toBe(0);
    expect(bytes.subarray(0, 9)).toEqual(source);
  }
});

it('stages contiguous PDF ranges from fragments or adopts a single transferred buffer', async () => {
  const single = Uint8Array.of(1, 2, 3).buffer;
  const read = async fragments => PdfRangeBytes.read({
    async read() { return fragments.length ? { value: fragments.shift() } : { done: true }; }
  }, 3, 0);
  expect((await read([single])).buffer).toBe(single);
  expect(await read([Uint8Array.of(1).buffer, Uint8Array.of(2, 3).buffer])).toEqual(new Uint8Array(single));
});

it.each([[5, 4], [7, 4], [5, 0], [7, 0]])('rejects a %s-byte PDF range with chunk size %s', async (length, chunkSize) => {
  const fragments = [new ArrayBuffer(3), new ArrayBuffer(length - 3)];
  const reader = { async read() { return fragments.length ? { value: fragments.shift() } : { done: true }; } };
  await expect(PdfRangeBytes.read(reader, 6, chunkSize)).rejects.toThrow('Invalid PDF byte range response length.');
});

it('discards a staged range when its stream is cancelled', async () => {
  const controller = new AbortController();
  let next = false;
  const reader = { async read() {
    if (next) {
      controller.abort();
      return { done: true };
    }
    next = true;
    return { value: new ArrayBuffer(4) };
  } };
  await expect(PdfRangeBytes.read(reader, 4, 4, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

it.each([false, true])('clears staged and unpublished protected ranges, aborted %s', async aborted => {
  const controller = new AbortController();
  const first = Uint8Array.of(1, 2, 3, 4), last = Uint8Array.of(5, 6, 7, 8);
  const reader = { async read() {
    if (this.started) {
      if (aborted) controller.abort();
      return { value: last.buffer };
    }
    this.started = true;
    return { value: first.buffer };
  } };
  await expect(PdfRangeBytes.read(reader, 6, 4, controller.signal, true)).rejects.toMatchObject(
    aborted ? { name: 'AbortError' } : { message: 'Invalid PDF byte range response length.' });
  expect(first).toEqual(new Uint8Array(4));
  expect(last).toEqual(new Uint8Array(4));
});

it('clears only copied protected range fragments when publishing into resident storage', async () => {
  const target = new PdfRangeBytes(8, 4);
  target.set(Uint8Array.of(7), 0);
  const fragment = Uint8Array.of(1, 2, 3), alignedTail = Uint8Array.of(4, 5, 6, 7, 8);
  const fragments = [fragment.buffer, alignedTail.buffer];
  const reader = { async read() { return fragments.length ? { value: fragments.shift() } : { done: true }; } };
  const staged = await PdfRangeBytes.read(reader, 8, 4, undefined, true);
  const copied = staged.chunks.get(0), adopted = staged.chunks.get(1);
  expect(fragment).toEqual(new Uint8Array(3));
  expect(alignedTail).toEqual(new Uint8Array(5));
  target.commitRange(staged, 0, true);
  expect(copied).toEqual(new Uint8Array(4));
  expect(target.chunks.get(1)).toBe(adopted);
  expect(target.subarray(0, 8)).toEqual(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8));
  target.clear();
  expect(adopted).toEqual(new Uint8Array(4));
});
