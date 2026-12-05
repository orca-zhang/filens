// @vitest-environment node
import { beforeAll, expect, it, vi } from 'vitest';
import { readPdfWorker } from '../../../scripts/pdf-worker-asset';

let openScan: (performance: Pick<Performance, 'now'>, signal: AbortSignal, read: (value: string) => string) => Promise<{ exact: string }>;

beforeAll(async () => {
  const worker = (await readPdfWorker(false)).toString();
  const end = worker.indexOf('\nglobalThis.pdfjsWorker = {');
  expect(end).toBeGreaterThan(0);
  openScan = new Function('performance', 'signal', 'read',
    worker.slice(0, end).replaceAll('import.meta.url', 'undefined') + `
    const leaf = new Dict();
    const entries = [];
    for (let i = 0; i < 8192; i++) entries.push("entry-" + i, "unused");
    entries.unshift(String.fromCharCode(254, 255, 0, 97), "alias");
    entries.push("a", "target");
    leaf.set("Names", entries);
    const root = new Dict();
    root.set("Pages", new Dict());
    const xref = { getCatalogObj: () => root };
    const manager = { ensure: async (object, key, args) => object[key](...args) };
    const catalog = new Catalog(manager, xref);
    return catalog.findFilensNameTreeEntry(new NameTree(leaf, xref), "a", "a", read, signal);
  `) as typeof openScan;
});

it('lets a cancellation reach a cached name-tree scan before opening the target', async () => {
  let time = 0;
  const clock = { now: () => time += 17 };
  const controller = new AbortController();
  const read = vi.fn((value: string) => value);
  const abort = setTimeout(() => controller.abort(), 0);
  try {
    await expect(openScan(clock, controller.signal, read)).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).not.toHaveBeenCalled();
    await expect(openScan(clock, new AbortController().signal, read)).resolves.toEqual({ exact: 'target' });
    expect(read).toHaveBeenCalledExactlyOnceWith('target');
  } finally { clearTimeout(abort); }
});
