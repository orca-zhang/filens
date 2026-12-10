import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzePreviewFonts } from '../src/preview/fonts';
import { analyzeLoadedPreviewFonts, bindPreviewFontLoading } from '../src/preview/font-loading';
import { rankPreviewFontCandidates } from '../src/preview/font-matching';
import { createPptxPreviewDriver } from '@filens/pptx';
import { readFixture } from './helpers';
import type {
  PreviewFontAsset,
  PreviewFontLoadingOptions,
  PreviewFontReference,
  PreviewFontRefresh,
  PreviewItemState,
  PreviewSession
} from '../src/preview/types';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const okFontResponse = () => new Response(new Uint8Array([1, 2, 3, 4]));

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

/** Deterministic width-based line wrapper & paginator driven by active FontFace metrics. */
function measureDocumentLayout(
  paragraphs: string[],
  fontFamily: string,
  containerWidthPx: number,
  pageHeightPx: number,
  lineHeightPx: number,
  fontWidthFactor: (family: string) => number
) {
  const factor = fontWidthFactor(fontFamily);
  const charWidthPx = 8 * factor;
  let totalLines = 0;
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let lineWidth = 0;
    let lines = 1;
    for (const word of words) {
      const wordWidth = word.length * charWidthPx;
      const spaceWidth = lineWidth > 0 ? charWidthPx : 0;
      if (lineWidth > 0 && lineWidth + spaceWidth + wordWidth > containerWidthPx) {
        lines += 1;
        lineWidth = wordWidth;
      } else {
        lineWidth += spaceWidth + wordWidth;
      }
    }
    totalLines += lines;
  }
  const linesPerPage = Math.max(1, Math.floor(pageHeightPx / lineHeightPx));
  const pageCount = Math.max(1, Math.ceil(totalLines / linesPerPage));
  const contentHeight = totalLines * lineHeightPx;
  const autofitScale = contentHeight > pageHeightPx ? Number((pageHeightPx / contentHeight).toFixed(4)) : 1;
  return { totalLines, pageCount, contentHeight, autofitScale };
}

let activeFaces: Set<FakeFace>;
let activeBindings: Array<ReturnType<typeof bindPreviewFontLoading>>;
let fetcher: ReturnType<typeof vi.fn>;

const dispatchFontLoad = (...fontfaces: FakeFace[]) =>
  document.fonts.dispatchEvent(Object.assign(new Event('loadingdone'), { fontfaces }));

beforeEach(() => {
  activeFaces = new Set();
  activeBindings = [];
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      add: vi.fn((face: FakeFace) => activeFaces.add(face)),
      delete: vi.fn((face: FakeFace) => activeFaces.delete(face)),
      forEach: (handler: (face: FakeFace) => void) => activeFaces.forEach(handler)
    })
  });
  vi.stubGlobal('FontFace', FakeFace);
  fetcher = vi.fn(async () => okFontResponse());
  vi.stubGlobal('fetch', fetcher);

  const canvasCtx = {
    font: '',
    measureText: (text: string) => {
      const loaded = [...activeFaces].some((face) => canvasCtx.font.includes(`"${face.family}"`));
      return { width: text.length * (loaded ? 8 : 10) };
    }
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    canvasCtx as unknown as CanvasRenderingContext2D
  );
});

afterEach(() => {
  activeBindings.forEach((b) => b.destroy());
  delete (document as unknown as { fonts?: unknown }).fonts;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('post-load font reflow convergence (Track E > F2)', () => {
  it('converges wrapping, pagination, and autofit scale after host and embedded fonts finish loading', async () => {
    const paragraphs = Array.from(
      { length: 6 },
      () => 'Quarterly financial forecast summary with metric-sensitive typography across columns'
    );
    const widthFactor = (family: string) =>
      [...activeFaces].some((face) => face.family.toLowerCase() === family.toLowerCase()) ? 1.0 : 1.28;

    let currentFamily = 'Calibri';
    const layoutHistory: Array<ReturnType<typeof measureDocumentLayout>> = [];
    const refs: PreviewFontReference[] = [{ fontFamily: 'Calibri' }];
    const handlers = new Map<string, Set<(value: any) => void>>();
    const state: PreviewItemState = {
      loading: false,
      error: null,
      family: 'flow',
      capabilities: {},
      ...analyzePreviewFonts(refs, document, { substitute: true })
    };

    const runLayout = () => {
      const metrics = measureDocumentLayout(paragraphs, currentFamily, 420, 220, 18, widthFactor);
      layoutHistory.push(metrics);
      return metrics;
    };

    const beforeMetrics = runLayout();
    expect(beforeMetrics.pageCount).toBeGreaterThan(1);
    expect(beforeMetrics.autofitScale).toBeLessThan(1);

    let references = refs;
    const refreshFonts = vi.fn(async (update: PreviewFontRefresh) => {
      references = update.references;
      const analysis = analyzeLoadedPreviewFonts(update, document);
      Object.assign(state, analysis);
      currentFamily = analysis.fonts[0]?.resolvedFontFamily ?? analysis.fonts[0]?.fontFamily ?? currentFamily;
      if (update.relayout) {
        runLayout();
      }
      handlers.get('statechange')?.forEach((fn) => fn(state));
    });

    const session: PreviewSession = {
      load: async () => {},
      destroy() {},
      getState: () => state,
      getFontReferences: () => references,
      refreshFonts,
      on(event, handler) {
        let set = handlers.get(event);
        if (!set) handlers.set(event, (set = new Set()));
        set.add(handler);
        return () => set!.delete(handler);
      }
    };

    const binding = bindPreviewFontLoading(session, document, {});
    activeBindings.push(binding);
    binding.reset();

    // Simulate host/embedded font finishing load asynchronously.
    const hostCalibri = await new FakeFace('Calibri', new Uint8Array([1]).buffer).load();
    activeFaces.add(hostCalibri);
    dispatchFontLoad(hostCalibri);

    await vi.waitFor(() => expect(refreshFonts).toHaveBeenCalledTimes(1));
    const afterMetrics = layoutHistory[layoutHistory.length - 1];

    expect(afterMetrics.totalLines).toBeLessThan(beforeMetrics.totalLines);
    expect(afterMetrics.pageCount).toBe(1);
    expect(afterMetrics.autofitScale).toBe(1);
    expect(state.fonts?.[0]?.status).toBe('available');

    // Verify convergence: a subsequent relayout with the same loaded face produces identical metrics.
    binding.refresh();
    await vi.waitFor(() => expect(refreshFonts).toHaveBeenCalledTimes(2));
    const convergedMetrics = layoutHistory[layoutHistory.length - 1];
    expect(convergedMetrics).toEqual(afterMetrics);
  });

  it('converges PPTX slide DOM without redundant rebuilds after substitute font loads', async () => {
    const pending = deferred<Response>();
    fetcher.mockReturnValueOnce(pending.promise);
    const carlito: PreviewFontAsset = {
      id: 'carlito-400',
      fontFamily: 'Carlito',
      traits: { serif: false, style: 'text', script: 'latin', weight: 400 },
      sources: [{ url: 'https://fonts.example/carlito.woff2' }]
    };
    const fontLoading: PreviewFontLoadingOptions = {
      packs: [{ id: 'office-metrics', version: '1', fonts: [carlito] }],
      preferLocal: false
    };

    const host = document.body.appendChild(document.createElement('div'));
    const viewer = createPptxPreviewDriver().createSession(host, {
      fontLoading,
      fit: 'none',
      initialScale: 1
    });
    try {
      const source = await readFixture('fixtures-text-theme.pptx');
      await viewer.load(source, { descriptor: { source } });
      const initialSlide = host.querySelector('.pptxv-slide');
      expect(initialSlide).not.toBeNull();

      pending.resolve(okFontResponse());
      await vi.waitFor(() =>
        expect(viewer.getState().fonts?.some((f) => f.resolvedFontFamily === 'Carlito')).toBe(true)
      );
      const reflowedSlide = host.querySelector('.pptxv-slide');
      expect(reflowedSlide).not.toBe(initialSlide);

      // Dispatching an unrelated host font load must not cause redundant DOM rebuilds.
      const unrelated = await new FakeFace('Unrelated Decorative', new Uint8Array([1]).buffer).load();
      activeFaces.add(unrelated);
      dispatchFontLoad(unrelated);
      await new Promise((r) => setTimeout(r, 20));
      expect(host.querySelector('.pptxv-slide')).toBe(reflowedSlide);
    } finally {
      viewer.destroy();
      host.remove();
    }
  });
});

describe('before-and-after substitute font wrapping and pagination metrics (Track E > F4)', () => {
  const officePairs: Array<{
    officeFamily: string;
    substituteFamily: string;
    traits: PreviewFontAsset['traits'];
    genericFactor: number;
    substituteFactor: number;
  }> = [
    {
      officeFamily: 'Calibri',
      substituteFamily: 'Carlito',
      traits: { serif: false, style: 'text', script: 'latin', weight: 400 },
      genericFactor: 1.24,
      substituteFactor: 1.0
    },
    {
      officeFamily: 'Cambria',
      substituteFamily: 'Caladea',
      traits: { serif: true, style: 'text', script: 'latin', weight: 400 },
      genericFactor: 1.22,
      substituteFactor: 1.0
    },
    {
      officeFamily: 'Palatino Linotype',
      substituteFamily: 'TeX Gyre Pagella',
      traits: { serif: true, style: 'text', script: 'latin', weight: 400 },
      genericFactor: 1.25,
      substituteFactor: 1.01
    },
    {
      officeFamily: 'Century Gothic',
      substituteFamily: 'TeX Gyre Adventor',
      traits: { serif: false, style: 'text', script: 'latin', weight: 400 },
      genericFactor: 1.26,
      substituteFactor: 1.0
    }
  ];

  it.each(officePairs)(
    'improves wrapping, pagination, and match score when $substituteFamily loads for missing $officeFamily',
    async ({ officeFamily, substituteFamily, traits, genericFactor, substituteFactor }) => {
      const substituteAsset: PreviewFontAsset = {
        id: substituteFamily.toLowerCase().replace(/\s+/g, '-'),
        fontFamily: substituteFamily,
        traits,
        sources: [{ url: `https://fonts.example/${encodeURIComponent(substituteFamily)}.woff2` }]
      };
      const genericFallbackAsset: PreviewFontAsset = {
        id: 'generic-fallback',
        fontFamily: traits?.serif ? 'Generic Serif' : 'Generic Sans',
        traits,
        sources: [{ url: 'https://fonts.example/generic.woff2' }]
      };

      const ranked = rankPreviewFontCandidates(
        { fontFamily: officeFamily, traits },
        [genericFallbackAsset, substituteAsset]
      );
      expect(ranked[0]?.candidate.fontFamily).toBe(substituteFamily);
      expect(ranked[0]?.score).toBeGreaterThan(ranked[1]?.score ?? 0);

      const paragraphs = Array.from(
        { length: 7 },
        () => 'Consistent cross-platform office pagination requires metric-compatible font substitutes'
      );
      const before = measureDocumentLayout(
        paragraphs,
        genericFallbackAsset.fontFamily,
        400,
        260,
        18,
        () => genericFactor
      );

      let references: PreviewFontReference[] = [{ fontFamily: officeFamily, traits }];
      const state: PreviewItemState = {
        loading: false,
        error: null,
        family: 'flow',
        capabilities: {},
        ...analyzePreviewFonts(references, document, { substitute: true })
      };
      const handlers = new Map<string, Set<(value: any) => void>>();
      const emit = (event: 'rendered' | 'statechange') =>
        handlers.get(event)?.forEach((fn) => fn(state));

      let after: ReturnType<typeof measureDocumentLayout> | undefined;
      const refreshFonts = vi.fn(async (update: PreviewFontRefresh) => {
        references = update.references;
        const analysis = analyzeLoadedPreviewFonts(update, document);
        Object.assign(state, analysis);
        const resolvedFamily = analysis.fonts[0]?.resolvedFontFamily ?? officeFamily;
        after = measureDocumentLayout(
          paragraphs,
          resolvedFamily,
          400,
          260,
          18,
          (family) => (family === substituteFamily ? substituteFactor : genericFactor)
        );
        emit('statechange');
      });

      const session: PreviewSession = {
        load: async () => {},
        destroy() {},
        getState: () => state,
        getFontReferences: () => references,
        refreshFonts,
        on(event, handler) {
          let set = handlers.get(event);
          if (!set) handlers.set(event, (set = new Set()));
          set.add(handler);
          return () => set!.delete(handler);
        }
      };

      const binding = bindPreviewFontLoading(session, document, {
        fontLoading: {
          packs: [{ id: 'office-subs', version: '1', fonts: [genericFallbackAsset, substituteAsset] }],
          preferLocal: false
        }
      });
      activeBindings.push(binding);
      binding.reset();
      emit('rendered');

      await vi.waitFor(() => expect(refreshFonts).toHaveBeenCalledTimes(1));
      expect(after).toBeDefined();

      // Verify measurable before-and-after improvements in wrapping, pagination, and autofit.
      const lineCountDelta = before.totalLines - after!.totalLines;
      const pageCountDelta = before.pageCount - after!.pageCount;
      expect(lineCountDelta).toBeGreaterThan(0);
      expect(pageCountDelta).toBeGreaterThanOrEqual(1);
      expect(after!.autofitScale).toBeGreaterThan(before.autofitScale);

      // Verify font diagnostics reflect the loaded metric-compatible substitute.
      expect(state.fonts?.[0]).toMatchObject({
        fontFamily: officeFamily,
        resolvedFontFamily: substituteFamily,
        status: 'substituted',
        source: 'fallback'
      });
      expect(state.fonts?.[0]?.matchScore).toBeGreaterThanOrEqual(ranked[0]!.score);
    }
  );
});
