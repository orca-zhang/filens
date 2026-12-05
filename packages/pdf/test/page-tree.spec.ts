// @vitest-environment node
import { beforeAll, expect, it, vi } from 'vitest';
import { readPdfWorker } from '../../../scripts/pdf-worker-asset';

type Lookup = (signal: AbortSignal) => Promise<number>;
let createLookup: (mode: string, read: (index: number) => void) => Promise<{ lookup: Lookup; target: number }>;

beforeAll(async () => {
  const worker = (await readPdfWorker(false)).toString();
  const end = worker.indexOf('\nglobalThis.pdfjsWorker = {');
  expect(end).toBeGreaterThan(0);
  const promises = class extends Promise<unknown> {
    static withResolvers() {
      let resolve!: (value: unknown) => void, reject!: (reason: unknown) => void;
      const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
      return { promise, resolve, reject };
    }
  };
  const source = worker.slice(0, end).replace(/import\.meta\.url/g, 'undefined');
  const install = new Function('mode', 'read', 'performance', 'Promise', source + `
    const root = new Dict(), pagesRef = Ref.get(1, 0), branchRef = Ref.get(2, 0);
    const count = 4096, target = mode === "flat" ? 1800 : count - 1;
    const parent = mode === "flat" ? pagesRef : branchRef;
    const kids = Array.from({ length: count }, (_, i) => Ref.get(i + 3, 0));
    const xref = {
      getCatalogObj: () => root,
      getEntry: () => ({ uncompressed: true, gen: 0 }),
      fetch: ref => ref === pagesRef ? pages : ref === branchRef ? branch : leaves[ref.num - 3],
      async fetchAsync(ref, _, signal) {
        signal?.throwIfAborted();
        if (ref.num >= 3) read(ref.num - 3);
        return this.fetch(ref);
      },
    };
    const pages = new Dict(xref), branch = new Dict(xref);
    pages.set("Count", count);
    pages.set("Kids", mode === "flat" ? kids : [branchRef]);
    branch.set("Parent", pagesRef);
    branch.set("Count", count);
    branch.set("Kids", kids);
    root.assignXref(xref);
    root.set("Pages", pagesRef);
    const leaves = kids.map(() => {
      const page = new Dict(xref);
      page.set("Type", Name.get("Page"));
      page.set("Parent", parent);
      return page;
    });
    const catalog = new Catalog({
      streamManager: { disableAutoFetch: true, pdfStream: { filensBlobRanges: false } },
      ensure: async (object, key, args) => object[key](...args),
    }, xref);
    const forward = async signal => (await catalog.getPageDict(target, signal))[1].num - 3;
    return (async () => {
      if (mode === "flat") await catalog.getPageDict(count - 1, undefined, true);
      else {
        for (let index = 0; index < count - 2; index++) catalog.pageKidsCountCache.put(kids[index], 1);
      }
      return { lookup: mode === "bookmark" ? signal => catalog.getPageIndex(kids[target], signal) : forward, target };
    })();
  `);
  createLookup = (mode, read) => {
    let time = 0;
    return install(mode, read, { now: () => time += 17 }, promises);
  };
});

it.each(['flat', 'nested', 'bookmark'])('cancels a cached %s page-tree walk and can retry the same destination', async mode => {
  const read = vi.fn<(index: number) => void>();
  const { lookup, target } = await createLookup(mode, read);
  read.mockClear();
  const controller = new AbortController();
  const abort = setTimeout(() => controller.abort(), 0);
  try {
    await expect(lookup(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).not.toHaveBeenCalledWith(mode === 'bookmark' ? target - 1 : target);
    read.mockClear();
    await expect(lookup(new AbortController().signal)).resolves.toBe(target);
    if (mode === 'flat') expect(read).not.toHaveBeenCalledWith(1);
  } finally { clearTimeout(abort); }
});
