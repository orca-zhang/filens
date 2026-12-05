// @vitest-environment node
import { beforeAll, expect, it } from 'vitest';
import { readPdfWorker } from '../../../scripts/pdf-worker-asset';
import { createPdfObjectStreamRangeFixture } from './fixtures/range-source.mjs';

interface Dictionary {
  get(key: string): unknown;
  getRaw(key: string): unknown;
  getArray(key: string): unknown[];
}

interface CrossReference {
  _cacheMap: Map<number, Dictionary>;
  root: Dictionary;
  setStartXRef(offset: number): void;
  parse(): void;
  fetch(ref: unknown): Dictionary;
}

let open: (bytes: Uint8Array, offset: number) => CrossReference;
beforeAll(async () => {
  const worker = (await readPdfWorker(false)).toString();
  const end = worker.indexOf('\nglobalThis.pdfjsWorker = {');
  expect(end).toBeGreaterThan(0);
  open = new Function('bytes', 'offset', worker.slice(0, end).replaceAll('import.meta.url', 'undefined') + `
    const xref = new XRef(new Stream(bytes), {});
    xref.setStartXRef(offset);
    xref.parse();
    return xref;
  `) as typeof open;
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
