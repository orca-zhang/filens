import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCadPreviewDriver } from '../src';
import type { PreviewFontAsset } from '@filens/core';

class FakeFace {
  status: FontFaceLoadStatus = 'unloaded';
  constructor(
    readonly family: string,
    readonly bytes: ArrayBuffer,
    readonly descriptors: FontFaceDescriptors = {}
  ) {}
  async load() {
    this.status = 'loaded';
    return this;
  }
}

function createMultilingualDxf(): string {
  return [
    '0', 'SECTION', '2', 'HEADER',
    '9', '$DWGCODEPAGE', '3', 'ANSI_936',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'TABLES',
    '0', 'TABLE', '2', 'STYLE', '70', '2',
    '0', 'STYLE', '2', 'CN_LABEL', '3', 'simsun.ttf', '1001', 'ACAD', '1000', 'SimSun',
    '0', 'STYLE', '2', 'JP_NOTE', '3', 'yugothic.ttf', '1001', 'ACAD', '1000', 'Yu Gothic',
    '0', 'ENDTAB',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'TEXT', '8', '0', '7', 'CN_LABEL', '10', '0', '20', '0', '40', '10', '1', '建筑平面图',
    '0', 'TEXT', '8', '0', '7', 'CN_LABEL', '10', '0', '20', '20', '40', '10', '1', '结构标注',
    '0', 'TEXT', '8', '0', '7', 'JP_NOTE', '10', '0', '20', '40', '40', '10', '1', '図面のメモ',
    '0', 'ENDSEC',
    '0', 'EOF', ''
  ].join('\n');
}

describe('CAD language-driven font loading and subset sampling', () => {
  let activeFaces: Set<FakeFace>;
  let fetcher: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    activeFaces = new Set();
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        add: vi.fn((face: FakeFace) => activeFaces.add(face)),
        delete: vi.fn((face: FakeFace) => activeFaces.delete(face)),
        forEach: (handler: (face: FakeFace) => void) => activeFaces.forEach(handler)
      })
    });
    vi.stubGlobal('FontFace', FakeFace);
    fetcher = vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4])));
    vi.stubGlobal('fetch', fetcher);
    const ctx = {
      font: '',
      measureText: (text: string) => ({
        width: text.length * ([...activeFaces].some((f) => ctx.font.includes(`"${f.family}"`)) ? 10 : 8)
      })
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  });

  afterEach(() => {
    delete (document as unknown as { fonts?: unknown }).fonts;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('aggregates text samples with textComplete and infers language scripts per CAD text style without leaking text into state', async () => {
    const scFont: PreviewFontAsset = {
      id: 'noto-serif-sc',
      fontFamily: 'Noto Serif SC',
      traits: { serif: true, style: 'text', script: 'cjk-sc', weight: 400 },
      sources: [{ url: 'https://fonts.example/noto-serif-sc.woff2' }]
    };
    const jpFont: PreviewFontAsset = {
      id: 'noto-sans-jp',
      fontFamily: 'Noto Sans JP',
      traits: { serif: false, style: 'text', script: 'japanese', weight: 400 },
      sources: [{ url: 'https://fonts.example/noto-sans-jp.woff2' }]
    };

    const container = document.body.appendChild(document.createElement('div'));
    const session = createCadPreviewDriver().createSession(container, {
      fontLoading: {
        packs: [{ id: 'cjk-pack', version: '1', fonts: [scFont, jpFont] }],
        preferLocal: false
      }
    });
    const source = new TextEncoder().encode(createMultilingualDxf());
    try {
      await session.load(source, { descriptor: { source, extension: 'dxf' } });

      const refs = session.getFontReferences!();
      const cnRef = refs.find((r) => r.styleName === 'CN_LABEL');
      const jpRef = refs.find((r) => r.styleName === 'JP_NOTE');

      expect(cnRef).toBeDefined();
      expect(cnRef?.textComplete).toBe(true);
      expect(cnRef?.text).toContain('建筑平面图');
      expect(cnRef?.text).toContain('结构标注');
      expect(cnRef?.traits?.script).toBe('cjk-sc');

      expect(jpRef).toBeDefined();
      expect(jpRef?.textComplete).toBe(true);
      expect(jpRef?.text).toContain('図面のメモ');
      expect(jpRef?.traits?.script).toBe('japanese');

      // Wait for language-driven webfont loading to resolve both CJK/Japanese faces.
      await vi.waitFor(() => {
        const fonts = session.getState().fonts ?? [];
        expect(fonts.some((f) => f.resolvedFontFamily === 'Noto Serif SC')).toBe(true);
        expect(fonts.some((f) => f.resolvedFontFamily === 'Noto Sans JP')).toBe(true);
      });

      // Document text samples must never leak into public preview state.
      expect(JSON.stringify(session.getState().fonts)).not.toContain('建筑平面图');
      expect(JSON.stringify(session.getState().fonts)).not.toContain('図面のメモ');
    } finally {
      session.destroy();
      container.remove();
    }
  });
});
