// @vitest-environment node
import { beforeAll, expect, it } from 'vitest';
import { readPdfWorker } from '../../../scripts/pdf-worker-asset';

interface PageLabels {
  read(page: number, signal?: AbortSignal): Promise<string | null>;
  find(label: string, signal?: AbortSignal): Promise<number | null>;
  reusesEntries(): boolean;
}

let createPageLabels: (labels: [number, string, (string | null)?, number?][], clock?: Pick<Performance, 'now'>) => PageLabels;

beforeAll(async () => {
  const worker = (await readPdfWorker(false)).toString();
  const end = worker.indexOf('\nglobalThis.pdfjsWorker = {');
  expect(end).toBeGreaterThan(0);
  const install = new Function('labels', 'performance', worker.slice(0, end).replaceAll('import.meta.url', 'undefined') + `
    const root = new Dict(), pages = new Dict(), tree = new Dict(), entries = [];
    pages.set("Count", 50000);
    for (const [start, prefix, style = "D", first] of labels) {
      const rule = new Dict();
      rule.set("P", prefix);
      if (style !== null) rule.set("S", Name.get(style));
      if (first !== undefined) rule.set("St", first);
      entries.push(start, rule);
    }
    tree.set("Nums", entries);
    root.set("Pages", pages);
    root.set("PageLabels", tree);
    const xref = { getCatalogObj: () => root, fetchIfRef: value => value };
    const manager = { ensure: async (object, key, args) => object[key](...args) };
    const catalog = new Catalog(manager, xref);
    return {
      read: (page, signal = new AbortController().signal) => catalog.getFilensPageLabel(page, signal),
      find: (label, signal = new AbortController().signal) => catalog.findFilensPageLabel(label, signal),
      reusesEntries: () => catalog._filensFlatLabelEntries === entries && !catalog._filensPageLabelRules
    };
  `);
  createPageLabels = (labels, clock = performance) => install(labels, clock);
});

it('reuses the ordered root number tree for its first, intermediate and final labels', async () => {
  const labels = createPageLabels(Array.from({ length: 15_000 }, (_, index) => [index * 2, `R${index}-`]));
  await expect(labels.read(0)).resolves.toBe('R0-1');
  await expect(labels.read(15_001)).resolves.toBe('R7500-2');
  await expect(labels.read(29_999)).resolves.toBe('R14999-2');
  await expect(labels.find('R14999-2')).resolves.toBe(29_999);
  expect(labels.reusesEntries()).toBe(true);
});

it('preserves last-entry precedence when a flat label tree is unordered or has duplicate keys', async () => {
  const labels = createPageLabels([[3, 'Old-'], [1, 'Start-'], [3, 'Next-']]);
  await expect(labels.read(0)).resolves.toBeNull();
  await expect(labels.read(2)).resolves.toBe('Start-2');
  await expect(labels.read(4)).resolves.toBe('Next-2');
  await expect(labels.find('Old-1')).resolves.toBeNull();
  await expect(labels.find('Next-2')).resolves.toBe(4);
  expect(labels.reusesEntries()).toBe(false);
});

it('inverts saved label styles and chooses the first physical page with an exact matching label', async () => {
  const labels = createPageLabels([
    [0, '', 'r', 4], [3, 'Sec-', 'D', 8], [5, '', 'A', 26], [8, '', 'a', 27],
    [10, '附录', null], [12, 'Sec-', 'D', 8]
  ]);
  for (const [label, page] of [
    ['iv', 0], ['vi', 2], ['Sec-8', 3], ['Sec-9', 4], ['Sec-10', 14],
    ['Z', 5], ['AA', 6], ['BB', 7], ['aa', 8], ['bb', 9], ['附录', 10]
  ] as const) {
    await expect(labels.find(label)).resolves.toBe(page);
    await expect(labels.read(page)).resolves.toBe(label);
  }
  for (const label of ['IV', 'iiii', 'AB', 'cc', 'Sec-08', '附录1']) await expect(labels.find(label)).resolves.toBeNull();
});

it('cancels validation of cached label entries and can retry the lookup', async () => {
  let time = 0;
  const labels = createPageLabels(Array.from({ length: 8192 }, (_, index) => [index, `R${index}-`]), { now: () => time += 17 });
  const controller = new AbortController();
  const cancel = setTimeout(() => controller.abort(), 0);
  try {
    await expect(labels.read(0, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(labels.reusesEntries()).toBe(false);
    await expect(labels.read(8191)).resolves.toBe('R8191-1');
    expect(labels.reusesEntries()).toBe(true);
  } finally { clearTimeout(cancel); }
});
