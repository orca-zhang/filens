// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readPdfWorker } from '../../../scripts/pdf-worker-asset';

interface SharedImageCache {
  _imageCache: Iterable<unknown>;
  shouldCache(ref: number, pageIndex: number): boolean;
  setData(ref: number, data: { byteSize: number }): void;
  getData(ref: number): { byteSize: number } | null;
  addByteSize(ref: number, byteSize: number): void;
  clear(onlyData?: boolean): void;
}

let createCache: () => SharedImageCache;
beforeAll(async () => {
  const worker = (await readPdfWorker(false)).toString();
  const refStart = worker.indexOf('class RefSet {');
  const refEnd = worker.indexOf('function isName(', worker.indexOf('class RefSetCache {'));
  const cacheStart = worker.indexOf('class GlobalImageCache {');
  const cacheEnd = worker.indexOf('\n}\n', cacheStart) + 2;
  createCache = new Function(worker.slice(refStart, refEnd) + worker.slice(cacheStart, cacheEnd)
    + '\nreturn new GlobalImageCache();') as () => SharedImageCache;
});

function share(cache: SharedImageCache, ref: number): boolean {
  expect(cache.shouldCache(ref, 0)).toBe(false);
  return cache.shouldCache(ref, 1);
}

describe('PDF.js shared image byte accounting', () => {
  it('counts installed images and completed decodes once before applying its byte limit', () => {
    const cache = createCache();
    const scan = vi.spyOn(cache._imageCache, Symbol.iterator);
    for (let ref = 0; ref < 10; ref++) {
      expect(share(cache, ref)).toBe(true);
      cache.setData(ref, { byteSize: 4_000_000 });
    }
    expect(share(cache, 10)).toBe(true);
    cache.setData(10, { byteSize: 0 });
    cache.addByteSize(10, 9_000_000);
    cache.addByteSize(10, 9_000_000);
    expect(cache.getData(10)?.byteSize).toBe(9_000_000);
    expect(share(cache, 11)).toBe(true);
    cache.setData(11, { byteSize: 1_000_000 });
    expect(share(cache, 12)).toBe(false);
    expect(cache.shouldCache(10, 2)).toBe(true);
    expect(scan).not.toHaveBeenCalled();
  });

  it('clears accounted bytes when data is cleared and resets admission history on full clear', () => {
    const cache = createCache();
    for (let ref = 0; ref < 10; ref++) {
      expect(share(cache, ref)).toBe(true);
      cache.setData(ref, { byteSize: 5_000_000 });
    }
    expect(share(cache, 10)).toBe(false);
    cache.clear(true);
    cache.addByteSize(0, 50_000_000);
    expect(cache.getData(0)).toBeNull();
    for (let ref = 0; ref <= 10; ref++) {
      expect(cache.shouldCache(ref, 0)).toBe(true);
      cache.setData(ref, { byteSize: 1 });
    }
    cache.clear();
    expect(cache.getData(0)).toBeNull();
    expect(cache.shouldCache(0, 0)).toBe(false);
  });
});
