import { expect, it } from 'vitest';
import { PdfRangeBytes } from '../src/range-bytes.mjs';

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
