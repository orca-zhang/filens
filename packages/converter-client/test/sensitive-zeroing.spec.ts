import { describe, expect, it, vi } from 'vitest';
import { releaseSensitiveBytes, sourceToBytes } from '../src/source';

describe('sensitive buffer zeroing and no-store transport (Track D > E0)', () => {
  it('fetches sensitive URLs with cache: no-store and zeroes streamed scratch chunks', async () => {
    const chunkA = new Uint8Array([0x53, 0x45, 0x43, 0x52]); // SECR
    const chunkB = new Uint8Array([0x45, 0x54, 0x21, 0x21]); // ET!!
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunkA);
        controller.enqueue(chunkB);
        controller.close();
      }
    });
    const fetchMock = vi.fn(async () => new Response(stream, { status: 200 }));

    const bytes = await sourceToBytes('https://vault.example/doc.bin', fetchMock as unknown as typeof fetch, undefined, 1024, true);

    expect(fetchMock).toHaveBeenCalledWith('https://vault.example/doc.bin', {
      signal: undefined,
      cache: 'no-store'
    });
    expect(Array.from(bytes)).toEqual([0x53, 0x45, 0x43, 0x52, 0x45, 0x54, 0x21, 0x21]);
    // Both intermediate streamed chunks must have been zeroed after assembly.
    expect(Array.from(chunkA)).toEqual([0, 0, 0, 0]);
    expect(Array.from(chunkB)).toEqual([0, 0, 0, 0]);

    // Releasing the returned buffer zeroes it in place.
    releaseSensitiveBytes(bytes)();
    expect(bytes.every((b) => b === 0)).toBe(true);
  });

  it('zeroes late Blob arrayBuffer payloads when a sensitive read is aborted', async () => {
    const backing = new Uint8Array([11, 22, 33, 44]).buffer;
    let resolveBuffer!: (buf: ArrayBuffer) => void;
    const blobLike = {
      size: 4,
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveBuffer = resolve;
        })
    } as unknown as Blob;

    const controller = new AbortController();
    const pending = sourceToBytes(blobLike, undefined, controller.signal, 1024, true);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });

    resolveBuffer(backing);
    await Promise.resolve();
    await Promise.resolve();
    expect(Array.from(new Uint8Array(backing))).toEqual([0, 0, 0, 0]);
  });

  it('zeroes partial chunks when a sensitive stream exceeds maxBytes', async () => {
    const chunkA = new Uint8Array([1, 2, 3, 4]);
    const chunkB = new Uint8Array([5, 6, 7, 8]);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunkA);
        controller.enqueue(chunkB);
        controller.close();
      }
    });
    const fetchMock = vi.fn(async () => new Response(stream, { status: 200 }));

    await expect(
      sourceToBytes('https://vault.example/oversized.bin', fetchMock as unknown as typeof fetch, undefined, 6, true)
    ).rejects.toThrow('exceeds the preview byte limit');

    expect(Array.from(chunkA)).toEqual([0, 0, 0, 0]);
    expect(Array.from(chunkB)).toEqual([0, 0, 0, 0]);
  });
});
