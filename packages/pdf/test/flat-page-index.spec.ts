// @vitest-environment node
import { beforeAll, expect, it } from 'vitest';
import { readPdfWorker } from '../../../scripts/pdf-worker-asset';

interface FlatPageIndex {
  startupReads: number;
  read(signal?: AbortSignal, wrongGeneration?: boolean): Promise<number>;
  inspected(): number;
}

let load: (order: 'ascending' | 'descending' | 'unordered' | 'duplicate',
  clock?: Pick<Performance, 'now'>) => Promise<FlatPageIndex>;

beforeAll(async () => {
  const worker = (await readPdfWorker(false)).toString();
  const end = worker.indexOf('\nglobalThis.pdfjsWorker = {');
  expect(end).toBeGreaterThan(0);
  const source = worker.slice(0, end).replaceAll('import.meta.url', 'undefined');
  const install = new Function('order', 'performance', source + `
    const root = new Dict(), pagesRef = Ref.get(1, 0), count = 4096;
    const refs = Array.from({ length: count }, (_, i) => Ref.get(10 + i * 3, i % 2));
    const ordered = refs.slice();
    if (order === "descending") ordered.reverse();
    if (order === "unordered") [ordered[1], ordered[2]] = [ordered[2], ordered[1]];
    if (order === "duplicate") ordered[count - 2] = ordered[1];
    let access = 0, reads = 0;
    const kids = new Proxy(ordered, {
      get(array, key, receiver) {
        if (typeof key === "string" && /^[0-9]/.test(key)) access++;
        return Reflect.get(array, key, receiver);
      }
    });
    const xref = {
      getCatalogObj: () => root,
      getEntry: num => ({ uncompressed: true, gen: refs[(num - 10) / 3].gen }),
      fetch: ref => ref === pagesRef ? pages : leaves[(ref.num - 10) / 3],
      async fetchAsync(ref, _, signal) {
        signal?.throwIfAborted();
        if (ref !== pagesRef) {
          reads++;
          if (refs[(ref.num - 10) / 3]?.gen !== ref.gen) throw new FormatError("Unexpected generation");
        }
        return this.fetch(ref);
      },
    };
    const pages = new Dict(xref);
    pages.set("Count", count);
    pages.set("Kids", kids);
    root.assignXref(xref);
    root.set("Pages", pagesRef);
    const leaves = refs.map(() => {
      const dict = new Dict(xref);
      dict.set("Type", Name.get("Page"));
      dict.set("Parent", pagesRef);
      return dict;
    });
    const catalog = new Catalog({
      streamManager: { disableAutoFetch: true, pdfStream: { filensBlobRanges: false } },
      ensure: async (obj, key, args) => obj[key](...args),
    }, xref);
    return catalog.getPageDict(count - 1, undefined, true).then(() => {
      const target = ordered.at(-1);
      return {
        startupReads: reads,
        inspected: () => access,
        read(signal, wrongGeneration) {
          access = 0;
          return catalog.getPageIndex(wrongGeneration ? Ref.get(target.num, target.gen + 1) : target, signal);
        }
      };
    });
  `);
  load = (order, clock = performance) => install(order, clock);
});

it.each(['ascending', 'descending'] as const)('finds page references in logarithmic time in %s trees', async order => {
  const index = await load(order);
  expect(index.startupReads).toBe(2);
  await expect(index.read(new AbortController().signal)).resolves.toBe(4095);
  expect(index.inspected()).toBeLessThan(16);
  await expect(index.read(new AbortController().signal, true)).rejects.toThrow('Unexpected generation');
});

it('cancels a scan of unordered page references', async () => {
  let time = 0;
  const index = await load('unordered', { now: () => time += 17 });
  expect(index.startupReads).toBe(2);
  const controller = new AbortController();
  const cancel = setTimeout(() => controller.abort(), 0);
  try {
    await expect(index.read(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(index.inspected()).toBeLessThan(256);
    await expect(index.read(new AbortController().signal)).resolves.toBe(4095);
  } finally { clearTimeout(cancel); }
});

it('uses the regular page walk when unordered children contain a repeated reference', async () => {
  const index = await load('duplicate');
  expect(index.startupReads).toBeGreaterThan(2);
  await expect(index.read(new AbortController().signal)).resolves.toBe(4095);
});
