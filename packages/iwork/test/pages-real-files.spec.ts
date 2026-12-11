import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderSlideToElement } from '@filens/pptx';
import { loadIwork } from '../src';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('real macOS Pages (.pages) semantic & layout regressions', () => {
  it('parses demo a.pages (3 Letter pages) with floating drawable bodyFlows, tables, and embedded media', async () => {
    const bytes = new Uint8Array(await readFile(path.join(root, 'apps/demo/public/samples/a.pages')));
    const doc = await loadIwork(bytes, { name: 'a.pages' });
    expect(doc.kind).toBe('pages');
    if (doc.kind !== 'pages') return;

    expect(doc.pages).toHaveLength(3);
    expect(doc.pages[0].width).toBe(612);
    expect(doc.pages[0].height).toBe(792);
    expect(Object.keys(doc.media).length).toBeGreaterThanOrEqual(7);

    // Floating drawable wrap regions (bodyFlows) present on pages with floating drawables
    expect(doc.pages[0].canvas?.bodyFlows?.length ?? 0).toBeGreaterThan(0);
    expect(doc.pages[2].canvas?.bodyFlows?.length ?? 0).toBeGreaterThan(0);

    const allBlocks = doc.pages.flatMap((p) => p.blocks);
    expect(allBlocks.filter((b) => b.kind === 'drawable').length).toBeGreaterThanOrEqual(7);
    expect(allBlocks.filter((b) => b.kind === 'table').length).toBeGreaterThanOrEqual(3);
    expect(allBlocks.filter((b) => b.kind === 'paragraphs').length).toBeGreaterThanOrEqual(5);
  });

  it('parses vendor a.pages (3 A4 pages) and renders cleanly through createIworkPreviewDriver', async () => {
    const bytes = new Uint8Array(await readFile(path.join(root, 'packages/iwork/vendor/iwork-converter/testdata/a.pages')));
    const doc = await loadIwork(bytes, { name: 'vendor-a.pages' });
    expect(doc.kind).toBe('pages');
    if (doc.kind !== 'pages') return;

    expect(doc.pages).toHaveLength(3);
    expect(doc.pages[0].width).toBe(595);
    expect(doc.pages[0].height).toBe(842);
    expect(Object.keys(doc.media).length).toBeGreaterThanOrEqual(5);

    const slideEl = renderSlideToElement(doc.pages[0].canvas.slide, {
      size: { width: doc.pages[0].width, height: doc.pages[0].height },
      slides: [doc.pages[0].canvas.slide],
      media: doc.media,
      warnings: doc.warnings
    });
    expect(slideEl.outerHTML).not.toContain('NaN');
    expect((slideEl.textContent ?? '').trim().length).toBeGreaterThan(20);
  });
});
