import { describe, expect, it, vi } from 'vitest';
import { createCadPreviewDriver } from '../src';
import { layoutShxText, parseShxFont, type ShxFont } from '../src/shx-font';
import { createCadTextDecoder, drawingTextEncoding } from '../src/text-encoding';
import { createShxDxf, createShxFixture, testOemShxFont, testShxFont, testVerticalBigFont, testVerticalShxFont } from './fixtures/shx.mjs';

const budget = () => ({ instructions: 20_000, strokes: 10_000 });
const layout = (font: ShxFont, labels: string[], big?: ShxFont) =>
  layoutShxText(labels, font, big, 4, 'left', 'baseline', budget());
const big = createShxFixture('bigfont 1.0', [
  [0x93fa, [7, 0, 0xfe, 0x81, 2, 1, 2, 4, 2, 0x80, 0]],
  [0xfe81, [0x44, 0x40, 0]]
], [4, 0, 2, 4, 0], [[0x81, 0x9f]]);

describe('SHX strokes', () => {
  it.each(['cp1252', 'CP_1252', 'ibm-1252', 'windows-1252', 'ANSI-1252', 'ANSI1252'])('maps Windows code-page aliases for %s', codepage => {
    expect(drawingTextEncoding(codepage)).toBe('windows-1252');
  });

  it('decodes the CP858 euro-byte variant without changing the CP850 table', () => {
    expect(drawingTextEncoding('CP-858')).toBe('cp858');
    expect(createCadTextDecoder('cp858').decode(Uint8Array.of(0xd5, 0xd6))).toBe('€Í');
  });

  it('decodes legacy CP737 Greek, CP775 Baltic and CP862 Hebrew OEM code pages', () => {
    expect(drawingTextEncoding('DOS737')).toBe('cp737');
    expect(createCadTextDecoder('cp737').decode(Uint8Array.of(0x80, 0x81, 0x98, 0xe0))).toBe('ΑΒαω');
    expect(drawingTextEncoding('IBM-775')).toBe('cp775');
    expect(createCadTextDecoder('cp775').decode(Uint8Array.of(0x80, 0x83, 0xa0, 0xad))).toBe('ĆāĀŁ');
    expect(drawingTextEncoding('OEM_862')).toBe('cp862');
    expect(createCadTextDecoder('cp862').decode(Uint8Array.of(0x80, 0x81, 0x9a))).toBe('אבת');
    expect(drawingTextEncoding('DOS720')).toBe('cp720');
    expect(createCadTextDecoder('cp720').decode(Uint8Array.of(0x98, 0x99, 0x9f))).toBe('ءآا');
    expect(drawingTextEncoding('TIS-620')).toBe('windows-874');
  });

  it.each(['cp866', 'cp-866', 'dos_866', 'ibm-866'])('maps CP866 aliases for %s', codepage => {
    expect(drawingTextEncoding(codepage)).toBe('ibm866');
  });

  it('maps ISO-8859-15 for legacy European CAD text', () => {
    expect(drawingTextEncoding('iso-8859-15')).toBe('iso-8859-15');
    expect(drawingTextEncoding('ISO_8859_15')).toBe('iso-8859-15');
    expect(drawingTextEncoding('ISO-8859-13')).toBe('iso-8859-13');
    expect(drawingTextEncoding('KOI8_R')).toBe('koi8-r');
    expect(drawingTextEncoding('KOI8U')).toBe('koi8-u');
    expect(drawingTextEncoding('macroman')).toBe('macintosh');
    expect(drawingTextEncoding('UTF8')).toBe('utf-8');
  });

  it('uses pen advances, width and per-line anchoring', () => {
    const font = parseShxFont(testShxFont);
    const result = layoutShxText(['AA', 'A'], font, undefined, 4, 'center', 'top', budget());
    expect(result?.path).toBe('M-10 4L-10 0L-6 0L-6 4M0 4L0 0L4 0L4 4M-5 9L-5 5L-1 5L-1 9');
    expect(result?.bounds).toEqual({ minX: -10, maxX: 10, minY: 0, maxY: 9 });
  });

  it('runs Unicode subshapes, position stack, scaling, and complete vertical-only instructions', () => {
    const font = parseShxFont(createShxFixture('unifont 1.0', [
      [0x41, [5, 14, 9, 9, 20, 0, 0, 7, 0x20, 0xac, 6, 3, 2, 0x40, 4, 2, 0]],
      [0x20ac, [8, 4, 4, 0]]
    ], [4, 0, 2, 0, 0, 0]));
    expect(layout(font, ['A€'])?.path).toBe('M0 0L4 -4M0 0L2 0M2 0L6 -4');
  });

  it('uses vertical instructions and pen advances without changing the horizontal glyph cache', () => {
    const font = parseShxFont(testVerticalShxFont);
    const horizontal = 'M0 0L0 -4L4 -4L4 0M4 0L4 -4L8 -4L8 0';
    expect(layout(font, ['AA'])?.path).toBe(horizontal);
    const result = layoutShxText(['AA', 'A'], font, undefined, 4, 'left', 'baseline', budget(), true);
    expect(result?.path).toBe('M-2 4L-2 0L2 0L2 4M-2 8L-2 4L2 4L2 8M-10 4L-10 0L-6 0L-6 4');
    expect(result?.bounds).toEqual({ minX: -10, maxX: 2, minY: 0, maxY: 8 });
    expect(layout(font, ['AA'])?.path).toBe(horizontal);
  });

  it('anchors vertical Unicode subshapes and falls back with a horizontal-only font', () => {
    const font = parseShxFont(createShxFixture('unifont 1.0', [
      [65, [7, 0, 66, 0]], [66, [2, 14, 8, 254, 252, 1, 0x44, 0x40, 0x4c, 2, 14, 8, 254, 0, 0]]
    ], [4, 0, 2, 0, 0, 0]));
    expect(layoutShxText(['AA'], font, undefined, 4, 'right', 'middle', budget(), true)?.path)
      .toBe('M-4 0L-4 -4L0 -4L0 0M-4 4L-4 0L0 0L0 4');
    const flat = parseShxFont(createShxFixture('shapes 1.1', [[65, [0x44, 0]]], [4, 0, 0, 0]));
    expect(layoutShxText(['A'], flat, undefined, 4, 'left', 'top', budget(), true)).toBeUndefined();
  });

  it('uses a code-page Big Font glyph within a vertical text run', () => {
    const font = parseShxFont(testVerticalShxFont), japanese = parseShxFont(testVerticalBigFont, 'shift_jis');
    const result = layoutShxText(['A日'], font, japanese, 4, 'left', 'baseline', budget(), true);
    expect(result?.path).toBe('M-2 4L-2 0L2 0L2 4M-2 8L-2 4L2 4L2 8');
    expect(result?.fonts).toEqual(new Set([font, japanese]));
  });

  it('emits circular, fractional and bulge arcs, with clockwise SVG sweep', () => {
    const font = parseShxFont(createShxFixture('shapes 1.0', [
      [65, [10, 2, 0, 10, 2, 0x82, 11, 0, 0, 0, 2, 2, 12, 2, 0, 129, 0]]
    ], [4, 0, 0, 0]));
    const result = layout(font, ['A']);
    expect(result?.path).toMatch(/^M0 0A2 2 0 0 0 -4 -[\de.-]+A2 2 0 0 0 0 0A2 2 0 0 1 -2 2A2 2 0 0 0 -4 0A1 1 0 0 1 -2 0$/);
    expect(result?.bounds).toEqual({ minX: -4, maxX: 0, minY: -2, maxY: 2 });
  });

  it('looks up packed code-page glyphs and scales Big Font primitives in two axes', () => {
    const font = parseShxFont(testShxFont), jp = parseShxFont(big, 'shift_jis');
    const result = layout(font, ['A日'], jp);
    expect(result?.path).toBe('M0 0L0 -4L4 -4L4 0M12 -1L12 -5L14 -5');
    expect(result?.bounds).toEqual({ minX: 0, maxX: 18, minY: -5, maxY: 0 });
    expect(result?.fonts).toEqual(new Set([font, jp]));
    expect(layout(font, ['日'], parseShxFont(big))).toBeUndefined();
  });

  it('indexes legacy glyph IDs using the canonical DWG code page', () => {
    const cp437 = parseShxFont(testOemShxFont, 'cp437');
    const cp850 = parseShxFont(testOemShxFont, 'cp850');
    expect(layout(cp437, ['ΘΩ'])?.path).toBe('M0 0L0 -4M0 0L4 0');
    expect(layout(cp850, ['ÚÛ'])?.path).toBe('M0 0L0 -4M0 0L4 0');
    expect(layout(cp437, ['Û'])).toBeUndefined();
    expect(layout(cp850, ['Ω'])).toBeUndefined();
    expect(layout(parseShxFont(testOemShxFont, 'cp864'), ['�'])).toBeUndefined();
  });

  it('rejects truncated files and isolates recursive or truncated glyph programs', () => {
    expect(() => parseShxFont(testShxFont.subarray(0, -6))).toThrow();
    const font = parseShxFont(createShxFixture('shapes 1.0',
      [[65, [7, 65, 0]], [66, [9, 1]], [67, [0x40, 0]]], [4, 0, 0, 0]));
    expect(layout(font, ['A'])).toBeUndefined();
    expect(layout(font, ['B'])).toBeUndefined();
    expect(layout(font, ['C'])?.path).toBe('M0 0L4 0');
  });
});

describe('CAD SHX sidecars', () => {
  it.each([
    ['DOS437', 'AC1015', '\xe9\xea', 'ΘΩ'],
    ['iBm-850', 'AC1015', '\xe9\xea', 'ÚÛ'],
    ['OEM_437', '', '\xe9\xea', 'ΘΩ'],
    ['437', '', '\xce\x98\xce\xa9', 'ΘΩ'],
    ['DOS437', 'AC1015', '\xce\x98\xce\xa9', 'ΘΩ', '\xef\xbb\xbf'],
    ['DOS437', 'AC1032', '\xce\x98\xce\xa9', 'ΘΩ'],
    ['DOS864', 'AC1015', '%\x9b\xa2', '%�ﺂ']
  ])('uses the saved code page %s and version %s when decoding DXF bytes', async (codepage, version, bytes, label, bom = '') => {
    const dxf = createShxDxf({ codepage, labels: [bytes] });
    const source = Uint8Array.from(bom + dxf.replace('9\n$ACADVER\n1\nAC1032\n',
      version ? `9\n$ACADVER\n1\n${version}\n` : ''), character => character.charCodeAt(0));
    const host = document.createElement('div');
    const session = createCadPreviewDriver().createSession(host, { resourceResolver: () => testOemShxFont });
    try {
      await session.load(source, { descriptor: { source, extension: 'dxf' } });
      if (codepage === 'DOS864') {
        expect(host.querySelector('text')?.textContent).toBe(label);
      } else {
        const outline = host.querySelector('[data-shx-text]');
        expect(outline?.getAttribute('aria-label')).toBe(label);
        expect(outline?.getAttribute('d')).toBe('M0 0L0 -4M0 0L4 0');
      }
    } finally { session.destroy(); }
  });

  it.each([
    { vertical: true, direction: undefined, path: 'M-2 4L-2 0L2 0L2 4M-2 8L-2 4L2 4L2 8' },
    { vertical: false, direction: 3, path: 'M0 4L0 0L4 0L4 4M0 8L0 4L4 4L4 8' },
    { vertical: true, direction: 1, path: 'M0 4L0 0L4 0L4 4M4 4L4 0L8 0L8 4' }
  ])('renders a saved SHX writing direction ($vertical, $direction)', async ({ vertical, direction, path }) => {
    const source = new TextEncoder().encode(createShxDxf({ vertical, direction }));
    const host = document.createElement('div');
    const session = createCadPreviewDriver().createSession(host, { resourceResolver: () => testVerticalShxFont });
    try {
      await session.load(source, { descriptor: { source, extension: 'dxf' } });
      expect(host.querySelector('[data-shx-text]')?.getAttribute('d')).toBe(path);
      expect(host.querySelector('[data-shx-text]')?.getAttribute('aria-label')).toBe('AA');
    } finally { session.destroy(); }
  });

  it('decodes a legacy DXF, resolves each sidecar once, keeps missing text readable and preserves paths on refresh', async () => {
    const dxf = createShxDxf({ labels: ['A@@', 'AA', 'A?'], secondary: 'japanese', legacy: true, hidden: true });
    const source = Uint8Array.from(dxf, character => character.charCodeAt(0));
    source.set([0x93, 0xfa], dxf.indexOf('@@'));
    const resourceResolver = vi.fn(({ name }) => name === 'japanese.shx' ? big : testShxFont);
    const host = document.createElement('div'), session = createCadPreviewDriver().createSession(host, { resourceResolver });
    try {
      await session.load(source, { descriptor: { source, extension: 'dxf' } });
      expect(resourceResolver.mock.calls.map(([request]) => request)).toEqual([
        { family: 'cad', sourceFormat: 'dxf', source: 'fonts\\stroke.shx', relation: 'font', name: 'stroke.shx' },
        { family: 'cad', sourceFormat: 'dxf', source: 'japanese.shx', relation: 'font', name: 'japanese.shx' }
      ]);
      expect([...host.querySelectorAll('[data-shx-text]')].map(node => node.getAttribute('aria-label'))).toEqual(['A日', 'AA']);
      expect(host.querySelector('text')?.textContent).toBe('A?');
      expect(session.getState().warnings.join()).toMatch(/glyphs are missing or unsupported/);
      expect(session.getState().fonts).toEqual(expect.arrayContaining([
        expect.objectContaining({ fontFile: 'fonts\\stroke.shx', status: 'available', source: 'application' }),
        expect.objectContaining({ fontFile: 'japanese.shx', status: 'available', source: 'application' })
      ]));
      session.toggleLayer?.('LABELS', true);
      session.refreshFonts?.({ references: [...session.getFontReferences!()], loaded: [], warnings: [], relayout: true });
      expect(host.querySelector('[data-shx-text]')?.hasAttribute('display')).toBe(false);
      expect(session.getState().fonts?.filter(font => font.status === 'available')).toHaveLength(2);
    } finally { session.destroy(); }
  });

  it('gives explicit browser aliases priority over sidecars', async () => {
    const source = new TextEncoder().encode(createShxDxf());
    const resourceResolver = vi.fn(() => testShxFont);
    const host = document.createElement('div'), session = createCadPreviewDriver().createSession(host, { resourceResolver, fontResolver: () => 'system-ui' });
    try {
      await session.load(source, { descriptor: { source, extension: 'dxf' } });
      expect(resourceResolver).not.toHaveBeenCalled();
      expect(host.querySelector('text')?.textContent).toBe('AA');
    } finally { session.destroy(); }
  });

  it('aligns multi-column stacked vertical SHX text across horizontal and vertical anchors without NaN', () => {
    const verticalFont = parseShxFont(testVerticalShxFont);
    expect(verticalFont?.vertical).toBe(true);
    const alignments: Array<['left' | 'center' | 'right', 'top' | 'middle' | 'bottom' | 'baseline']> = [
      ['left', 'top'],
      ['center', 'middle'],
      ['right', 'bottom'],
      ['left', 'baseline']
    ];
    for (const [h, v] of alignments) {
      const laid = layoutShxText(['AA', 'A'], verticalFont, undefined, 10, h, v, { instructions: 10000, strokes: 1000 }, true);
      expect(laid, `alignment ${h}/${v}`).toBeDefined();
      expect(laid!.path).not.toContain('NaN');
      expect(laid!.bounds.maxX).toBeGreaterThan(laid!.bounds.minX);
      expect(laid!.bounds.maxY).toBeGreaterThan(laid!.bounds.minY);
      if (h === 'center' && v !== 'baseline') {
        expect((laid!.bounds.minX + laid!.bounds.maxX) / 2).toBeCloseTo(0, 5);
      }
      if (v === 'top') {
        expect(laid!.bounds.minY).toBeCloseTo(0, 5);
      } else if (v === 'bottom') {
        expect(laid!.bounds.maxY).toBeCloseTo(0, 5);
      }
    }
  });
});
