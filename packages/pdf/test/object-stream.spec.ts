// @vitest-environment node
import { beforeAll, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { readPdfWorker } from '../../../scripts/pdf-worker-asset';
import { createPdfObjectStreamRangeFixture } from './fixtures/range-source.mjs';

interface Dictionary {
  get(key: string): unknown;
  getRaw(key: string): unknown;
  getArray(key: string): unknown[];
}

interface CrossReference {
  _cacheMap: Map<number, Dictionary>;
  entries: { get(index: number): { gen: number } };
  root: Dictionary;
  setStartXRef(offset: number): void;
  parse(): void;
  fetch(ref: unknown): Dictionary;
}

let open: (bytes: Uint8Array, offset: number) => CrossReference;
let readFlate: (compressed: Uint8Array, prefixSize: number) =>
  { prefix: Uint8Array; suffix: Uint8Array; loadedBeforeSuffix: number };
beforeAll(async () => {
  const worker = (await readPdfWorker(false)).toString();
  const end = worker.indexOf('\nglobalThis.pdfjsWorker = {');
  expect(end).toBeGreaterThan(0);
  const source = worker.slice(0, end).replaceAll('import.meta.url', 'undefined');
  open = new Function('bytes', 'offset', source + `
    const xref = new XRef(new Stream(bytes), {});
    xref.setStartXRef(offset);
    xref.parse();
    return xref;
  `) as typeof open;
  readFlate = new Function('compressed', 'prefixSize', source + `{
    const chunkSize = 1024;
    const input = new ChunkedStream(compressed.length, chunkSize, {});
    input.onReceiveData(0, compressed.subarray(0, chunkSize));
    input.filensPartialFlateObjects = true;
    const decoder = new FlateStream(input);
    let loaded = chunkSize;
    function read(size) {
      for (;;) {
        try { return decoder.getBytes(size); } catch (error) {
          if (!(error instanceof MissingDataException) || loaded >= compressed.length) throw error;
          const end = Math.min(compressed.length, loaded + chunkSize);
          input.onReceiveData(loaded, compressed.subarray(loaded, end));
          loaded = end;
        }
      }
    }
    const prefix = read(prefixSize), loadedBeforeSuffix = loaded;
    return { prefix, suffix: read(), loadedBeforeSuffix };
  }`) as typeof readFlate;
});

it.each([0, 6])('resumes partial Flate blocks with zlib level %s', level => {
  const source = Buffer.alloc(512 * 1024);
  let seed = 66593;
  for (let index = 0; index < source.length; index++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    source[index] = seed & 0x3f;
  }
  const compressed = deflateSync(source, { level });
  const { prefix, suffix, loadedBeforeSuffix } = readFlate(compressed, 120_000);
  expect(loadedBeforeSuffix).toBeLessThan(compressed.length / 2);
  expect(Buffer.from(prefix)).toEqual(source.subarray(0, 120_000));
  expect(Buffer.from(suffix)).toEqual(source.subarray(120_000));
});

it.each([false, true])('repairs packed cross-reference ordinals for object streams with compression %s', compressed => {
  const { bytes } = createPdfObjectStreamRangeFixture(compressed, 1, 80);
  const offset = Number(/startxref\n(\d+)/.exec(bytes.toString('latin1'))?.[1]);
  const table = bytes.indexOf('stream\n', offset) + 'stream\n'.length;
  const pageId = 84 + 5;
  bytes.writeUInt16BE(42, table + pageId * 7 + 5);
  const xref = open(bytes, offset);
  const pages = (xref.root.get('Pages') as Dictionary).getRaw('Kids') as { num: number }[];
  expect(pages[5].num).toBe(pageId);
  expect(xref.entries.get(pageId).gen).toBe(42);
  expect(xref.fetch(pages[5]).getArray('PrivateData')).toContain('Held body of page six');
  expect(xref.entries.get(pageId).gen).toBe(5);
  expect(xref.fetch(pages[79]).get('Type')).toHaveProperty('name', 'Page');
});

it('parses only requested dictionaries in a large Flate object stream', () => {
  const { bytes } = createPdfObjectStreamRangeFixture(true);
  const xref = open(bytes, Number(/startxref\n(\d+)/.exec(bytes.toString('latin1'))?.[1]));
  const pages = (xref.root.get('Pages') as Dictionary).getRaw('Kids') as { num: number }[];

  const first = xref.fetch(pages[0]);
  expect(first.getArray('MediaBox')).toEqual([0, 0, 500, 600]);
  const last = xref.fetch(pages.at(-1));
  expect(last.get('Type')).toHaveProperty('name', 'Page');
  expect(xref._cacheMap.has(pages[5].num)).toBe(false);
  expect(pages.filter(page => xref._cacheMap.has(page.num))).toHaveLength(2);

  const middle = xref.fetch(pages[5]);
  expect(middle.getArray('PrivateData')).toContain('Held body of page six');
  expect(xref.fetch(pages[5])).toBe(middle);
  expect(pages.filter(page => xref._cacheMap.has(page.num))).toHaveLength(3);
});
