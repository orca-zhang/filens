import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderSlideToElement } from '@filens/pptx';
import { loadIwork } from '../src';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('real macOS Keynote (.key) master, placeholder, and embedded media regressions', () => {
  it('parses filens-weekend.key (3 slides) with master backgrounds, text placeholders, and embedded media frames', async () => {
    const bytes = new Uint8Array(await readFile(path.join(root, 'apps/demo/public/samples/filens-weekend.key')));
    const doc = await loadIwork(bytes, { name: 'filens-weekend.key' });
    expect(doc.kind).toBe('key');
    if (doc.kind !== 'key') return;

    expect(doc.warnings).toEqual([]);
    expect(doc.presentation.size).toEqual({ width: 1200, height: 675 });
    expect(doc.presentation.slides).toHaveLength(3);
    expect(doc.presentation.slides.every((s) => Boolean(s.background))).toBe(true);
    expect(Object.keys(doc.presentation.media).length).toBeGreaterThanOrEqual(30);

    const allItems = doc.presentation.slides.flatMap((s) => s.items);
    expect(allItems.filter((i) => i.kind === 'image').length).toBeGreaterThanOrEqual(6);
    expect(allItems.filter((i) => i.kind === 'text').length).toBeGreaterThanOrEqual(15);

    const slideEl = renderSlideToElement(doc.presentation.slides[0], doc.presentation);
    expect(slideEl.outerHTML).not.toContain('NaN');
    expect((slideEl.textContent ?? '').trim().length).toBeGreaterThan(20);
    expect(slideEl.querySelectorAll('img').length).toBeGreaterThanOrEqual(1);
  });

  it('parses vendor a.key (1920x1080) with master background, 24 shapes, and 17 embedded media assets', async () => {
    const bytes = new Uint8Array(await readFile(path.join(root, 'packages/iwork/vendor/iwork-converter/testdata/a.key')));
    const doc = await loadIwork(bytes, { name: 'a.key' });
    expect(doc.kind).toBe('key');
    if (doc.kind !== 'key') return;

    expect(doc.warnings).toEqual([]);
    expect(doc.presentation.size).toEqual({ width: 1920, height: 1080 });
    expect(doc.presentation.slides).toHaveLength(1);
    expect(doc.presentation.slides[0].background).toBeDefined();
    expect(doc.presentation.slides[0].items.filter((i) => i.kind === 'shape').length).toBe(24);
    expect(Object.keys(doc.presentation.media).length).toBeGreaterThanOrEqual(17);
  });
});
