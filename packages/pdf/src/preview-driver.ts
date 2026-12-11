/// <reference types="vite/client" />

import {
  PreviewPasswordError,
  PreviewFindControls,
  bindPreviewTouchGestures,
  classifyPreviewFont,
  PREVIEW_CONTAINER_LIMITS,
  createPreviewContainerContext,
  readPreviewContainerEntry,
  waitForContainerTask,
  attachmentFilename,
  describeAttachmentSource,
  unwrapOfficeAttachment,
  type PreviewAttachment,
  type PagedPreviewState,
  type PreviewDriver,
  type PreviewEventMap,
  type PreviewEventName,
  type PreviewLoadContext,
  type PreviewOptions,
  type PreviewFontDiagnostic,
  type PreviewSession,
  type PreviewSource
} from '@filens/core';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask, TextLayer } from 'pdfjs-dist';
import { pdfContentKey, pdfPageCache, pdfPageKey } from './page-cache';
import { PDF_PAGE_GAP, PDF_SCROLL_HEIGHT, PdfPageLayout } from './page-layout';
import { budgetPdfRasters, PDF_DETAIL_RASTER_PIXELS, PDF_MAX_RASTER_PIXELS, sizePdfRaster, sizeVirtualPdfRaster } from './page-raster';
import { PDF_SEARCH_MATCH_LIMIT, PDF_SEARCH_TEXT_BATCH_UNITS, compilePdfTextMatcher, highlightPdfRanges, highlightPdfText, matchPdfTextRuns,
  pdfTextRuns, readPdfText, releasePdfTextHighlights, scanPdfText,
  type PdfTextMatch, type PdfTextMatcher, type PdfTextProgress } from './search';
import { createPdfBlobRange, pdfUrlRangeSource, PDF_RANGE_CHUNK_BYTES } from './blob-range';
import { createLocalPdfWorker, type LocalPdfWorker } from './local-worker';
import { PdfOutlineControls, pdfPageAction, type PdfAnnotationAttachment, type PdfAttachmentLink, type PdfDestination, type PdfNavigationTarget, type PdfOutlineBatch, type PdfOutlineItem } from './outline';
import { createPdfPageLinks, type PdfPageLink } from './page-links';

type PreviewListenerMap = {
  [K in PreviewEventName]: Set<(payload: PreviewEventMap[K]) => void>;
};
type PdfTextContent = Awaited<ReturnType<PDFPageProxy['getTextContent']>>;
type PdfFontStyles = Record<string, { fontFamily: string } | undefined>;
type PdfOperators = Awaited<ReturnType<PDFPageProxy['getOperatorList']>>;
type PdfDisplay = typeof import('./pdf-display');
interface PdfAttachmentInfo { id: string; filename: string; content?: Uint8Array | null }
type PdfAttachments = { entries: PdfAttachmentInfo[] } | PdfAttachmentInfo[] | Record<string, Omit<PdfAttachmentInfo, 'id'>> | null;
interface PdfAttachmentList { filens: 'list'; limit: number; progressive?: boolean }
interface PdfAttachmentRead { filens: 'read'; id: string; key?: string; target?: PdfAnnotationAttachment; limit: number; cancelRanges?: boolean }
interface PdfLinkedAttachmentData { bytes: Uint8Array; filename: string }
type PdfAttachmentStreamData = Uint8Array | PdfAttachments | PdfLinkedAttachmentData | PdfAttachmentInfo;
interface PdfAttachmentMessages {
  sendWithPromise(action: 'GetAttachments', data: { filens: 'has' }): Promise<boolean | PdfAttachments>;
  sendWithPromise(action: 'GetAttachments', data: PdfAttachmentList): Promise<PdfAttachments>;
  sendWithPromise(action: 'GetAttachments', data: PdfAttachmentRead): Promise<Uint8Array | null>;
  sendWithStream(action: 'GetAttachments', data: PdfAttachmentRead | PdfAttachmentList): ReadableStream<PdfAttachmentStreamData>;
}
interface PdfStreamMessages {
  sendWithStream(action: string, data?: Record<string, unknown>, strategy?: QueuingStrategy, transfers?: Transferable[]): ReadableStream;
}
type PdfPageLookup = (pageNumber: number, signal: AbortSignal) => Promise<PDFPageProxy>;
interface PdfSearchRead { controller: AbortController; progressAt: number; independent?: boolean }
const PDF_CONCURRENT_PAINTS = 2;
const PDF_SEARCH_INITIAL_READS = 2;
const PDF_SEARCH_MAX_READS = 4;
const PDF_SEARCH_STALL_MS = 250;
const PDF_SEARCH_CACHE_BYTES = 2304 * 1024;
const PDF_SEARCH_CACHE_PAGE_UNITS = 32 * 1024;
// PDF.js 5.4 accepts one more run before its > 100,000 selection limit.
const PDF_SELECTION_RUN_LIMIT = 100_001;
// Include cache entry and buffer overhead in the shared search budget.
const PDF_SEARCH_CACHE_PAGE_OVERHEAD = 64;
const PDF_SEARCH_CACHE_BUFFER_OVERHEAD = 96;
const PDF_SEARCH_EMPTY_GROUP_PAGES = 256;
const PDF_SEARCH_EMPTY_GROUP_BYTES = PDF_SEARCH_CACHE_PAGE_OVERHEAD + PDF_SEARCH_CACHE_BUFFER_OVERHEAD + PDF_SEARCH_EMPTY_GROUP_PAGES / 8;
const searchTextEncoder = new TextEncoder();
const searchTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });

interface PdfRendererFont {
  name?: string;
  fallbackName?: string;
  mimetype?: string;
  missingFile?: boolean;
  disableFontFace?: boolean;
  isInvalidPDFjsFont?: boolean;
  isInternalFont?: boolean;
  isType3Font?: boolean;
  charProcOperatorList?: Record<string, unknown>;
}

interface PageArea { left: number; top: number; right: number; bottom: number }
interface PageWindow { visible: ReadonlySet<number>; needed: ReadonlySet<number> }
type PdfDestinationFit = 'page' | 'width' | 'height' | 'rectangle';
const pdfDestinationFits = new Map<string, PdfDestinationFit>([
  ['Fit', 'page'], ['FitB', 'page'], ['FitH', 'width'], ['FitBH', 'width'],
  ['FitV', 'height'], ['FitBV', 'height'], ['FitR', 'rectangle']
]);
interface PdfBookmarkTarget {
  index: number;
  dest: readonly unknown[];
  positioned?: boolean;
  fit?: { mode: PdfDestinationFit; applied?: boolean };
}
type PageViewport = ReturnType<PDFPageProxy['getViewport']>;

interface PageSlot {
  index: number;
  element: HTMLDivElement;
  page?: PDFPageProxy;
  request?: AbortController;
  canvas?: HTMLCanvasElement;
  rasterScale?: number;
  rasterDensity?: number;
  rasterBudget?: number;
  task?: RenderTask;
  retry?: HTMLButtonElement;
  detailViewport?: PageViewport;
  detail?: { area: PageArea; canvas: HTMLCanvasElement; task?: RenderTask };
  textRender?: { viewport: PageViewport; cachedPixels?: boolean; started?: boolean };
  textLayer?: TextLayer;
  textElement?: HTMLDivElement;
  textProgress?: PdfTextProgress;
  textOffsets?: number[];
  /** UTF-16 length when the selection layer contains the complete page text. */
  textLength?: number;
  linkRequest?: AbortController;
  linkLayer?: HTMLDivElement;
}

export { PDF_FORMAT_ROUTES, createPdfPreviewRoutes } from './routes';

export class PdfPreviewSession implements PreviewSession<PagedPreviewState> {
  private readonly listeners: PreviewListenerMap = {
    loading: new Set(),
    rendered: new Set(),
    error: new Set(),
    statechange: new Set(),
    warnings: new Set()
  };
  private readonly root: HTMLDivElement;
  private readonly pageTrack = document.createElement('div');
  private readonly container: HTMLDivElement;
  private readonly findControls: PreviewFindControls;
  private readonly outline?: PdfOutlineControls;
  private bookmarkTarget?: PdfBookmarkTarget;
  private viewBeforeDestinationZoom?: Pick<PagedPreviewState, 'scale' | 'fit'>;
  private linkNavigation?: { slot: PageSlot; controller: AbortController };
  private searchGeneration = 0;
  private searchController?: AbortController;
  private searchFrame?: number;
  private refreshVisibleSearch?: () => void;
  private searchNavigated = false;
  private matches: PdfTextMatch[] = [];
  private readonly pageMatches = new Map<number, PdfTextMatch[]>();
  private readonly searchPageText = new Map<number, string | Uint8Array>();
  private readonly searchEmptyPages = new Map<number, Uint32Array>();
  private searchTextCacheAllowed = false;
  private searchTextBytes = 0;
  private document: PDFDocumentProxy | null = null;
  private loadingTask: PDFDocumentLoadingTask | null = null;
  private localWorker?: LocalPdfWorker;
  private loadController?: AbortController;
  private readonly pageSlots = new Map<number, PageSlot>();
  private visibleTextPages?: ReadonlySet<number>;
  private layout?: PdfPageLayout;
  private pageTargetScrollTop?: number;
  private loadGeneration = 0;
  private renderGeneration = 0;
  private rendering: Promise<void> | null = null;
  private refreshPaintWindow?: (needed: ReadonlySet<number>) => void;
  private renderAgain = false;
  private animationFrame: number | null = null;
  private resizeObserver?: ResizeObserver;
  private resizeFrame?: number;
  private removeAbortListener?: () => void;
  private viewportWidth = 0;
  private viewportHeight = 0;
  private positionedScrollRatio = 1;
  private positionedScrollLeft = 0;
  private positionedScrollWidth = 0;
  private contentKey?: string;
  private sensitive = false;
  private protectedInput?: Uint8Array;
  private cancelRangeReads = false;
  private labelRead?: { index: number; controller: AbortController };
  private labelNavigation?: AbortController;
  private attachmentIndexStreaming = false;
  private openAttachment?: PreviewLoadContext['openAttachment'];
  private pageLookup?: PdfPageLookup;
  private readonly virtual: boolean;
  private unbindTouch = () => {};
  private readonly containerContext;
  private state: PagedPreviewState;
  private pdfjs?: PdfDisplay;
  private readonly fonts = new Map<string, PreviewFontDiagnostic>();

  constructor(private readonly host: HTMLElement, private readonly options: PreviewOptions = {}) {
    this.containerContext = options.containerContext ?? createPreviewContainerContext();
    this.root = document.createElement('div');
    this.root.className = 'pdfv-preview';
    this.root.tabIndex = 0;
    this.container = document.createElement('div');
    this.container.className = 'pdfv-container';
    this.container.append(this.root);
    this.host.replaceChildren(this.container);
    this.virtual = options.virtual !== false;
    if (this.virtual) this.root.classList.add('pdfv-virtual');
    this.pageTrack.className = 'pdfv-page-track';
    this.root.addEventListener('scroll', this.scheduleRender, { passive: true });
    this.root.addEventListener('keydown', this.handleKeyDown);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.layout) return;
        // Resizing the page track can change the observed scroll viewport.
        this.resizeFrame ??= requestAnimationFrame(() => {
          this.resizeFrame = undefined;
          if (this.viewportWidth !== this.root.clientWidth || this.viewportHeight !== this.root.clientHeight) this.relayout();
        });
      });
      this.resizeObserver.observe(this.root);
    }
    this.state = {
      loading: false,
      error: null,
      family: 'paged',
      warnings: [],
      capabilities: {
        paged: true,
        zoom: true,
        fit: true,
        print: !this.virtual,
        download: true,
        fullscreen: true,
        search: true
      },
      pageIndex: 0,
      pageCount: 0,
      scale: options.initialScale ?? 1,
      fit: options.fit ?? 'contain'
    };
    this.findControls = new PreviewFindControls(this.root, {
      state: () => this.state.search,
      find: query => this.find(query), reset: query => this.resetSearch(query), next: backward => this.findNext(backward),
      translate: message => this.options.translate?.(message) ?? message
    });
    this.findControls.element.classList.add('pdfv-search-controls');
    this.container.append(this.findControls.element);
    if (this.virtual) {
      this.outline = new PdfOutlineControls(this.root, message => this.options.translate?.(message) ?? message);
      this.container.append(this.outline.element);
    }
  }

  refreshTranslations(): void {
    this.findControls.refreshTranslations();
    this.outline?.refreshTranslations();
    for (const slot of this.pageSlots.values()) {
      this.labelPageRetry(slot);
      for (const link of slot.linkLayer?.querySelectorAll<HTMLElement>('[data-pdf-link-label]') ?? []) {
        const label = link.dataset.pdfLinkLabel!;
        link.setAttribute('aria-label', this.options.translate?.(label) ?? label);
      }
    }
  }

  private reportSearch(notify = true): void {
    this.findControls.update();
    if (notify) this.emit('statechange', this.getState());
  }

  private cancelSearchFrame(): void {
    if (this.searchFrame !== undefined) cancelAnimationFrame(this.searchFrame);
    this.searchFrame = undefined;
  }

  private resetSearch(query = '', notify = true): number {
    this.findControls.cancelPending();
    this.cancelSearchFrame();
    const generation = ++this.searchGeneration;
    this.refreshVisibleSearch = undefined;
    this.searchController?.abort();
    this.searchController = undefined;
    this.matches = [];
    this.searchNavigated = false;
    this.pageMatches.clear();
    this.state.search = { query, searching: false, total: 0, activeIndex: -1, pagesScanned: 0, pageCount: this.document?.numPages ?? 0, truncated: false };
    for (const slot of this.pageSlots.values()) this.highlightPage(slot);
    this.reportSearch(notify);
    return generation;
  }

  async find(query: string): Promise<void> {
    this.findControls.setQuery(query);
    const generation = this.resetSearch(query), pdf = this.document;
    if (generation !== this.searchGeneration || !pdf || !query.trim()) return;
    const controller = new AbortController();
    this.searchController = controller;
    const search = this.state.search!;
    const current = () => generation === this.searchGeneration && pdf === this.document;
    search.searching = true;
    this.reportSearch();
    if (!current()) return;
    // PDF.js normalizes extracted text before supplying it to search and selection.
    const createMatcher = compilePdfTextMatcher(this.pdfjs?.normalizeUnicode(query) ?? query);
    const visibleScanned = new Set<number>(), pending = new Map<number, PdfSearchRead>();
    controller.signal.addEventListener('abort', () => {
      for (const request of pending.values()) request.controller.abort();
    }, { once: true });
    const partialMatches = new Map<number, PdfTextMatch[]>();
    let nextPage = 0, overflowPage = Infinity, lastErrorPage = -1;
    let scanningVisible = false, refresh = false;
    const active = () => current() && !controller.signal.aborted;
    const confirmLimit = () => {
      if (nextPage < overflowPage) return;
      // Once a hit is discarded, the rest of that page cannot contribute even if earlier pages are still reading.
      let earlierPending = false;
      for (const [index, { controller: request }] of pending) {
        if (index < overflowPage) earlierPending = true;
        else if (!request.signal.aborted) {
          if (index === overflowPage) search.pagesScanned++;
          request.abort();
        }
      }
      if (!earlierPending) controller.abort();
    };
    const progress = () => {
      this.searchFrame ??= requestAnimationFrame(() => {
        this.searchFrame = undefined;
        for (const [index, found] of partialMatches) {
          if (!active()) break;
          if (index <= overflowPage) publish(index, found, false);
        }
        partialMatches.clear();
        if (current()) this.reportSearch();
      });
    };
    const publish = (index: number, found: PdfTextMatch[], complete = true) => {
      const before = this.searchMatchOffset(index), remaining = PDF_SEARCH_MATCH_LIMIT - before;
      const previous = this.pageMatches.get(index)?.length ?? 0;
      if (complete) search.pagesScanned++;
      if (found.length > remaining) overflowPage = Math.min(overflowPage, index);
      const insert = before + previous;
      const trimmedPage = this.mergeSearchMatches(found.slice(previous, remaining), insert, insert === 0 && !this.searchNavigated);
      if (!active()) return;
      overflowPage = Math.min(overflowPage, trimmedPage);
      search.truncated = overflowPage < Infinity;
      confirmLimit();
      if (complete) progress();
    };
    const replaceableRead = (index: number) => {
      const request = pending.get(index);
      return request?.independent && !request.controller.signal.aborted ? request : undefined;
    };
    const canScanVisible = (index: number) => index < overflowPage && !visibleScanned.has(index)
      && (index >= nextPage || replaceableRead(index));
    const scanVisible = async () => {
      if (!active()) return;
      refresh = true;
      if (scanningVisible) return;
      scanningVisible = true;
      try {
        while (refresh) {
          refresh = false;
          for (const { index, runs, offsets, length } of this.visibleSearchText()) {
            if (!active()) return;
            if (!canScanVisible(index)) continue;
            const limit = PDF_SEARCH_MATCH_LIMIT - this.searchMatchOffset(index) + 1;
            let found: PdfTextMatch[] | undefined;
            try {
              const matchChunk = this.cacheSearchMatcher(index, controller.signal, createMatcher(index, limit), length);
              found = await matchPdfTextRuns(runs, offsets, length, matchChunk, limit, controller.signal);
            } catch {
              // The ordered scan can retry an unavailable preview result.
            }
            if (!active()) return;
            if (!found || !canScanVisible(index) || !this.visibleTextPages?.has(index)) continue;
            visibleScanned.add(index);
            const replaced = replaceableRead(index);
            if (replaced) {
              pending.delete(index);
              partialMatches.delete(index);
              replaced.controller.abort();
            }
            publish(index, found);
          }
        }
      } finally { scanningVisible = false; }
    };
    this.refreshVisibleSearch = () => { void scanVisible(); };
    await scanVisible();

    let deadline = performance.now() + 16;
    let scanners = 0, stallTimer: ReturnType<typeof setTimeout> | undefined;
    let resolveScans!: () => void;
    let rejectScans!: (error: unknown) => void;
    const scansDone = new Promise<void>((resolve, reject) => {
      resolveScans = resolve;
      rejectScans = reject;
    });
    const canExtend = () => this.cancelRangeReads && active() && nextPage < Math.min(pdf.numPages, overflowPage)
      && pending.size >= PDF_SEARCH_INITIAL_READS && pending.size === scanners && scanners < PDF_SEARCH_MAX_READS;
    const checkStalls = () => {
      stallTimer = undefined;
      if (!canExtend()) return;
      const latest = Math.max(...Array.from(pending.values(), request => request.progressAt));
      const delay = latest + PDF_SEARCH_STALL_MS - performance.now();
      if (delay > 0) stallTimer = setTimeout(checkStalls, delay);
      else startScan();
    };
    function startScan() {
      scanners++;
      void scanPages().then(() => {
        if (--scanners === 0) resolveScans();
      }, rejectScans);
    }
    const scanPages = async () => {
      while (active() && nextPage < pdf.numPages && nextPage < overflowPage) {
        const index = nextPage++;
        if (visibleScanned.delete(index)) continue;
        const emptyEnd = this.searchEmptyPages.size
          ? this.emptySearchPageEnd(index, Math.min(pdf.numPages, overflowPage)) : index;
        if (emptyEnd > index) {
          nextPage = emptyEnd;
          let scanned = emptyEnd - index;
          for (const page of visibleScanned) {
            if (page >= index && page < emptyEnd) {
              visibleScanned.delete(page);
              scanned--;
            }
          }
          search.pagesScanned += scanned;
          confirmLimit();
          progress();
        } else {
          const limit = PDF_SEARCH_MATCH_LIMIT - this.searchMatchOffset(index) + 1;
          const cached = this.searchPageText.get(index);
          let found: PdfTextMatch[] = [];
          if (cached !== undefined) {
            const text = typeof cached === 'string' ? cached : searchTextDecoder.decode(cached);
            const matchChunk = createMatcher(index, limit);
            if (text.length <= PDF_SEARCH_TEXT_BATCH_UNITS) found = matchChunk(text, true);
            else {
              try { await scanPdfText([text], matchChunk, limit, controller.signal); }
              catch (error) { if (!active()) return; throw error; }
              found = matchChunk('', true);
            }
          } else {
            const request: PdfSearchRead = { controller: new AbortController(), progressAt: performance.now() };
            const signal = request.controller.signal;
            pending.set(index, request);
            if (stallTimer === undefined && canExtend()) stallTimer = setTimeout(checkStalls, PDF_SEARCH_STALL_MS);
            try {
              found = await this.readSearchMatches(pdf, createMatcher, index, limit, request, matches => {
                request.progressAt = performance.now();
                const reported = partialMatches.get(index)?.length ?? this.pageMatches.get(index)?.length ?? 0;
                if (!active() || signal.aborted || matches.length <= reported) return;
                partialMatches.set(index, matches);
                progress();
              });
            } catch (error) {
              if (active() && !signal.aborted && index > lastErrorPage) {
                lastErrorPage = index;
                search.error = `PDF page ${index + 1}: ${error instanceof Error ? error.message : String(error)}`;
              }
            } finally {
              pending.delete(index);
            }
            if (signal.aborted) {
              if (visibleScanned.delete(index)) continue;
              return;
            }
          }
          if (!active()) return;
          const partial = partialMatches.get(index);
          partialMatches.delete(index);
          publish(index, partial && partial.length > found.length ? partial : found);
        }
        // Cached pages can resolve in one task. Give the browser time to process cancellation and paint.
        if (performance.now() >= deadline) {
          deadline = performance.now() + 16;
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      if (active()) confirmLimit();
    };
    try {
      for (let i = 0; i < PDF_SEARCH_INITIAL_READS; i++) startScan();
      await scansDone;
    } finally {
      if (stallTimer !== undefined) clearTimeout(stallTimer);
      controller.abort();
      if (current()) {
        this.refreshVisibleSearch = undefined;
        this.searchController = undefined;
        search.searching = false;
        this.cancelSearchFrame();
        this.reportSearch();
      }
    }
  }

  private visibleSearchText() {
    const ready: { index: number; runs: readonly string[]; offsets: readonly number[]; length: number }[] = [];
    for (const index of [...(this.visibleTextPages ?? [])].sort((a, b) => a - b)) {
      const slot = this.pageSlots.get(index);
      if (!slot?.textLayer || !slot.textOffsets || slot.textLength === undefined) continue;
      ready.push({ index, runs: slot.textLayer.textContentItemsStr, offsets: slot.textOffsets, length: slot.textLength });
    }
    return ready;
  }

  private searchMatchOffset(pageIndex: number): number {
    let first = 0, last = this.matches.length;
    while (first < last) {
      const middle = (first + last) >>> 1;
      if (this.matches[middle].pageIndex < pageIndex) first = middle + 1;
      else last = middle;
    }
    return first;
  }

  private mergeSearchMatches(added: PdfTextMatch[], before: number, selectFirst: boolean): number {
    if (!added.length) return Infinity;
    const search = this.state.search!;
    const active = search.activeIndex;
    const keep = PDF_SEARCH_MATCH_LIMIT - added.length;
    let trimmedPage = Infinity;
    while (this.matches.length > keep) {
      const page = trimmedPage = this.matches.at(-1)!.pageIndex;
      const matches = this.pageMatches.get(page)!;
      const removed = Math.min(matches.length, this.matches.length - keep);
      if (removed === matches.length) this.pageMatches.delete(page);
      else this.pageMatches.set(page, matches.slice(0, -removed));
      this.matches.length -= removed;
    }
    const page = added[0].pageIndex;
    this.matches.splice(before, 0, ...added);
    const previous = this.pageMatches.get(page);
    this.pageMatches.set(page, previous ? previous.concat(added) : added);
    search.total = this.matches.length;
    const next = selectFirst ? 0 : active + (before <= active ? added.length : 0);
    if (selectFirst || next < 0 || next >= search.total) {
      this.selectSearchMatch(Math.max(0, Math.min(next, search.total - 1)));
    } else {
      search.activeIndex = next;
      for (const slot of this.pageSlots.values()) {
        if (slot.index === page || slot.index >= trimmedPage) this.highlightPage(slot, false);
      }
    }
    return trimmedPage;
  }

  private async readSearchMatches(pdf: PDFDocumentProxy, createMatcher: ReturnType<typeof compilePdfTextMatcher>, index: number, limit: number, request: PdfSearchRead,
    onMatches: (found: PdfTextMatch[]) => void): Promise<PdfTextMatch[]> {
    const signal = request.controller.signal;
    const slot = this.pageSlots.get(index);
    if (slot?.textLength === 0) {
      this.cacheSearchText(index, '');
      return [];
    }
    const progress = slot?.textProgress, offsets = progress?.offsets ?? slot?.textOffsets;
    const length = progress?.length ?? slot?.textLength;
    if (length !== undefined && slot?.textLayer && offsets) {
      const matchChunk = this.cacheSearchMatcher(index, signal, createMatcher(index, limit), length);
      const found = await matchPdfTextRuns(slot.textLayer.textContentItemsStr, offsets, length,
        matchChunk, limit, signal, progress, onMatches);
      if (found) return found;
    }

    // A replacement stream replays the same normalized runs, so published offsets survive selection eviction.
    request.independent = true;
    const matchChunk = this.cacheSearchMatcher(index, signal, createMatcher(index, limit));
    signal.throwIfAborted();
    let stream = openPdfSearchText(pdf, this.pdfjs, index);
    if (!stream) {
      const page = await waitForContainerTask(pdf.getPage(index + 1), signal);
      signal.throwIfAborted();
      stream = page.streamTextContent();
    }
    const AbortException = this.pdfjs?.AbortException ?? Error;
    const reader = stream.getReader();
    const cancel = () => { void reader.cancel(new AbortException('PDF search cancelled.')).catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      for (;;) {
        const { value, done } = await reader.read();
        signal.throwIfAborted();
        if (done) return matchChunk('', true);
        const text = readPdfText(value.items, PDF_SEARCH_TEXT_BATCH_UNITS);
        const matches = text === undefined
          ? await scanPdfText(pdfTextRuns(value.items), matchChunk, limit, signal, onMatches)
          : matchChunk(text);
        if (matches.length === limit) {
          void reader.cancel(new AbortException('PDF search result limit reached.')).catch(() => {});
          return matches;
        }
        onMatches(matches);
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      reader.releaseLock();
    }
  }

  private cacheSearchMatcher(index: number, signal: AbortSignal, matchChunk: PdfTextMatcher, length = 0): PdfTextMatcher {
    if (!this.searchTextCacheAllowed || this.searchPageText.has(index)) return matchChunk;
    // A UTF-8 representation always occupies at least as many bytes as there are UTF-16 units.
    const capacity = Math.max(0, Math.min(PDF_SEARCH_CACHE_PAGE_UNITS,
      PDF_SEARCH_CACHE_BYTES - this.searchTextBytes - PDF_SEARCH_CACHE_PAGE_OVERHEAD));
    if (length > capacity) return matchChunk;
    let completeText: string | undefined = '';
    return (chunk, final) => {
      if (completeText !== undefined) {
        completeText = completeText.length + chunk.length <= capacity ? completeText + chunk : undefined;
        if (final && completeText !== undefined && !signal.aborted) {
          this.cacheSearchText(index, completeText);
          completeText = undefined;
        }
      }
      return matchChunk(chunk, final);
    };
  }

  private isEmptySearchPage(index: number): boolean {
    const group = this.searchEmptyPages.get(Math.floor(index / PDF_SEARCH_EMPTY_GROUP_PAGES));
    return Boolean(group && (group[(index % PDF_SEARCH_EMPTY_GROUP_PAGES) >>> 5] & (1 << (index % 32))));
  }

  private emptySearchPageEnd(index: number, limit: number): number {
    const group = this.searchEmptyPages.get(Math.floor(index / PDF_SEARCH_EMPTY_GROUP_PAGES));
    if (!group) return index;
    const start = index % PDF_SEARCH_EMPTY_GROUP_PAGES;
    const end = Math.min(PDF_SEARCH_EMPTY_GROUP_PAGES, start + limit - index);
    let offset = start;
    while (offset < end) {
      const shift = offset % 32;
      const unset = ~group[offset >>> 5] >>> shift;
      if (unset) {
        // An unset bit ends the run, including when the page's text has not been read.
        offset += 31 - Math.clz32(unset & -unset);
        break;
      }
      offset += 32 - shift;
    }
    return index + Math.min(offset, end) - start;
  }

  private cacheSearchText(index: number, text: string): void {
    // A selection scan and its independent replacement can finish on the same page.
    if (!this.searchTextCacheAllowed || this.searchPageText.has(index) || this.isEmptySearchPage(index)) return;
    if (!text) {
      const key = Math.floor(index / PDF_SEARCH_EMPTY_GROUP_PAGES);
      let group = this.searchEmptyPages.get(key);
      if (!group) {
        if (this.searchTextBytes + PDF_SEARCH_EMPTY_GROUP_BYTES > PDF_SEARCH_CACHE_BYTES) return;
        group = new Uint32Array(PDF_SEARCH_EMPTY_GROUP_PAGES / 32);
        this.searchEmptyPages.set(key, group);
        this.searchTextBytes += PDF_SEARCH_EMPTY_GROUP_BYTES;
      }
      group[(index % PDF_SEARCH_EMPTY_GROUP_PAGES) >>> 5] |= 1 << (index % 32);
      return;
    }
    let value: string | Uint8Array = text;
    let cost = text.length * 2;
    if (text.length > PDF_SEARCH_CACHE_BUFFER_OVERHEAD) {
      const bytes = searchTextEncoder.encode(text);
      const packedCost = bytes.byteLength + PDF_SEARCH_CACHE_BUFFER_OVERHEAD;
      // TextEncoder replaces isolated surrogates. Keep the original string if any units would change.
      if (packedCost < cost && searchTextDecoder.decode(bytes) === text) {
        value = bytes;
        cost = packedCost;
      }
    }
    cost += PDF_SEARCH_CACHE_PAGE_OVERHEAD;
    if (this.searchTextBytes + cost > PDF_SEARCH_CACHE_BYTES) return;
    this.searchPageText.set(index, value);
    this.searchTextBytes += cost;
  }

  findNext(backward = false): void {
    const search = this.state.search;
    if (!search || !this.matches.length) return;
    this.searchNavigated = true;
    this.selectSearchMatch((search.activeIndex + (backward ? -1 : 1) + this.matches.length) % this.matches.length);
    this.reportSearch();
  }

  private selectSearchMatch(index: number): void {
    this.state.search!.activeIndex = index;
    const match = this.matches[index], page = match.pageIndex;
    const slot = this.pageSlots.get(page);
    this.outline?.cancelNavigation();
    this.cancelLinkNavigation();
    this.cancelLabelNavigation();
    if (slot && match.end <= (slot.textLength ?? slot.textProgress?.length ?? 0) && mountedPdfTextOffsets(slot)
      && (this.virtual ? this.visibleTextPages?.has(page) : page === this.state.pageIndex)) {
      // The mounted text layer can reveal the match from the current scroll position.
      this.bookmarkTarget = undefined;
      this.state.pageIndex = page;
      this.refreshPageLabel();
      this.pageTargetScrollTop = this.root.scrollTop;
    } else this.movePage(page);
    for (const slot of this.pageSlots.values()) this.highlightPage(slot);
  }

  private highlightPage(slot: PageSlot, reveal = true): void {
    if (!slot.textLayer) return;
    const progress = slot.textProgress;
    const offsets = mountedPdfTextOffsets(slot);
    if (!offsets) return;
    let matches = this.pageMatches.get(slot.index) ?? [];
    if (!slot.textOffsets && progress) {
      let count = matches.length;
      while (count && matches[count - 1].end > progress.length) count--;
      if (count !== matches.length) matches = matches.slice(0, count);
    }
    const match = this.matches[this.state.search?.activeIndex ?? -1];
    const ranges = highlightPdfRanges(slot.textLayer, offsets, matches, match);
    const active = ranges ? ranges.range : highlightPdfText(slot.textLayer, offsets, matches, match);
    if (active && reveal) {
      const keepTarget = this.hasPageTarget();
      if (keepTarget && (slot.index !== this.state.pageIndex || this.bookmarkTarget?.index === slot.index)) return;
      const root = this.root.getBoundingClientRect(), rect = active.getBoundingClientRect();
      const top = root.top + this.root.clientTop, left = root.left + this.root.clientLeft;
      const { clientWidth, clientHeight } = this.root;
      if (rect.top < top || rect.bottom > top + clientHeight) {
        const distance = rect.top - top - Math.max(0, (clientHeight - rect.height) / 2);
        this.scrollToTop(this.root.scrollTop + distance / (this.virtual ? this.scrollRatio() : 1), keepTarget);
      }
      if (rect.left < left || rect.right > left + clientWidth) {
        this.root.scrollLeft += rect.left - left - Math.max(0, (clientWidth - rect.width) / 2);
      }
    }
  }

  async hasAttachments(): Promise<boolean> {
    const pdf = this.document;
    if (!pdf) return false;
    const messages = pdf._transport?.messageHandler as PdfAttachmentMessages | undefined;
    const value = await waitForContainerTask(messages
      ? messages.sendWithPromise('GetAttachments', { filens: 'has' }) : pdf.getAttachments() as Promise<PdfAttachments>,
    this.loadController?.signal);
    if (pdf !== this.document) return false;
    this.attachmentIndexStreaming = typeof value === 'boolean' && typeof messages?.sendWithStream === 'function';
    return typeof value === 'boolean' ? value : Boolean(value && Object.keys(value).length);
  }

  private readAttachmentBytes(read: (limit: number) => Promise<Uint8Array | null | undefined>, size: number | undefined,
    signal: AbortSignal | undefined, sensitive: boolean) {
    return readPreviewContainerEntry(async () => {
      const limit = Math.min(PREVIEW_CONTAINER_LIMITS.maxEntryBytes,
        PREVIEW_CONTAINER_LIMITS.maxExpandedBytes - this.containerContext.budget.expandedBytes);
      const bytes = await read(limit);
      if (!bytes) throw new Error('Could not read the embedded PDF attachment.');
      return bytes;
    }, size, this.containerContext, signal, sensitive ? clearPdfAttachmentBytes : undefined);
  }

  async getAttachments(signal?: AbortSignal, onAttachment?: (attachment: PreviewAttachment) => void): Promise<PreviewAttachment[]> {
    const pdf = this.document;
    if (!pdf) return [];
    const loadSignal = this.loadController?.signal;
    const messages = pdf._transport?.messageHandler as PdfAttachmentMessages | undefined;
    const sensitive = this.sensitive || !(await waitForContainerTask(isUnencryptedPdf(pdf), signal ?? loadSignal));
    if (pdf !== this.document) return [];
    const createAttachment = ({ id, filename, content }: PdfAttachmentInfo, streamed: boolean, legacyArray = false): PreviewAttachment => {
      const name = attachmentFilename(filename);
      const size = content?.byteLength;
      const readRaw: NonNullable<PreviewAttachment['readRaw']> = async signal => {
        if (pdf !== this.document) throw new DOMException('PDF preview closed.', 'AbortError');
        const discard = sensitive ? clearPdfAttachmentBytes : undefined;
        const bytes = await this.readAttachmentBytes(async limit => {
          if (content) return sensitive ? new Uint8Array(content) : content;
          const request: PdfAttachmentRead = { filens: 'read', id, limit, cancelRanges: this.cancelRangeReads };
          return streamed && messages ? await readPdfAttachment<Uint8Array>(messages, request, loadSignal, signal, { discard })
            : legacyArray && messages
              ? await waitForContainerTask(messages.sendWithPromise('GetAttachments', request), loadSignal, discard) : null;
        }, size, signal ?? loadSignal, sensitive);
        return describeAttachmentSource(bytes, { name, size: bytes.byteLength }, sensitive);
      };
      return {
        id, name, size, readRaw,
        read: async signal => {
          const raw = await readRaw(signal);
          return unwrapOfficeAttachment(raw.source as Uint8Array, raw.name!, sensitive);
        }
      };
    };
    const found: PreviewAttachment[] = [];
    const publish = onAttachment && ((entry: PdfAttachmentInfo) => {
      if (found.length >= PREVIEW_CONTAINER_LIMITS.maxEntries) throw new Error('PDF contains too many attachments.');
      const attachment = createAttachment(entry, true);
      found.push(attachment);
      onAttachment(attachment);
    });
    // The bundled worker accepts the list request. Stock PDF.js returns its usual object instead.
    const request: PdfAttachmentList = { filens: 'list', limit: PREVIEW_CONTAINER_LIMITS.maxEntries, progressive: Boolean(publish) };
    const attachments = messages && signal && this.attachmentIndexStreaming
      ? await readPdfAttachment<PdfAttachments>(messages, request, loadSignal, signal, { onEntry: publish })
      : await waitForContainerTask(messages ? messages.sendWithPromise('GetAttachments', request)
        : pdf.getAttachments() as Promise<PdfAttachments>, signal ?? loadSignal);
    if (pdf !== this.document) return [];
    if (!attachments) return found;
    const streamed = Array.isArray(attachments.entries);
    const entries: PdfAttachmentInfo[] = streamed ? attachments.entries as PdfAttachmentInfo[]
      : Array.isArray(attachments) ? attachments : Object.entries(attachments).map(([id, attachment]) => ({ ...attachment, id }));
    if (found.length + entries.length > PREVIEW_CONTAINER_LIMITS.maxEntries) throw new Error('PDF contains too many attachments.');
    return found.concat(entries.map(entry => createAttachment(entry, streamed, Array.isArray(attachments))));
  }

  private openLinkedAttachment(link: PdfAttachmentLink, trigger: HTMLElement): void {
    const pdf = this.document;
    const messages = pdf?._transport?.messageHandler as PdfAttachmentMessages | undefined;
    if (!pdf || !messages?.sendWithStream || !this.openAttachment) return;
    this.cancelLinkNavigation();
    this.cancelLabelNavigation();
    this.outline?.cancelNavigation();
    const loadSignal = this.loadController?.signal;
    const name = attachmentFilename(link.label);
    const readRaw: NonNullable<PreviewAttachment['readRaw']> = async signal => {
      if (pdf !== this.document) throw new DOMException('PDF preview closed.', 'AbortError');
      const sensitive = this.sensitive || !(await waitForContainerTask(isUnencryptedPdf(pdf), signal ?? loadSignal));
      let filename = name;
      const bytes = await this.readAttachmentBytes(async limit => {
        const data = await readPdfAttachment<PdfLinkedAttachmentData>(messages,
          { filens: 'read', id: link.label, key: link.key, target: link.target, limit, cancelRanges: this.cancelRangeReads }, loadSignal, signal,
          { discard: sensitive ? value => clearPdfAttachmentBytes(value?.bytes) : undefined });
        if (data) filename = attachmentFilename(data.filename);
        return data?.bytes;
      }, undefined, signal ?? loadSignal, sensitive);
      return describeAttachmentSource(bytes, { name: filename, size: bytes.byteLength, pdfDestination: link.destination }, sensitive);
    };
    this.openAttachment({
      id: link.key ?? JSON.stringify(link.target), name, readRaw,
      read: async signal => {
        const raw = await readRaw(signal);
        return { ...await unwrapOfficeAttachment(raw.source as Uint8Array, raw.name!, raw.sensitive),
          pdfDestination: raw.pdfDestination };
      }
    }, trigger);
  }

  async load(source: PreviewSource, context: PreviewLoadContext): Promise<void> {
    const signal = context.signal;
    const generation = ++this.loadGeneration;
    this.removeAbortListener?.();
    const previous = this.releaseDocument();
    const controller = new AbortController();
    this.loadController = controller;
    this.state = {
      ...this.state,
      ...this.viewBeforeDestinationZoom,
      loading: true,
      error: null,
      title: context.descriptor.name,
      warnings: [],
      pageIndex: 0,
      pageCount: 0
    };
    this.viewBeforeDestinationZoom = undefined;
    this.emit('loading', this.state);
    this.emit('statechange', this.state);

    const abort = () => {
      if (generation !== this.loadGeneration) return;
      this.loadGeneration++;
      void this.releaseDocument().catch(() => undefined);
      this.state.loading = false;
      this.state.pageIndex = this.state.pageCount = 0;
    };
    signal?.addEventListener('abort', abort, { once: true });
    this.removeAbortListener = () => signal?.removeEventListener('abort', abort);

    const sensitive = Boolean(context.descriptor.sensitive || context.descriptor.password !== undefined);
    let protectedInput: Uint8Array | undefined;
    let loadError: Error | undefined;
    const handleReadError = (error: Error) => {
      if (generation !== this.loadGeneration) return;
      // Wake the pending loader or close an already rendered document.
      loadError = error;
      if (this.state.loading) controller.abort();
      else this.failLoad(error);
    };
    try {
      await waitForContainerTask(previous, controller.signal);
      if (signal?.aborted) throw abortError();
      if (generation !== this.loadGeneration) return;
      const [earlyInput, pdfjs, { default: workerSource }, urlRange] = await waitForContainerTask(Promise.all([
        sensitive ? undefined : toPdfSource(source, this.virtual),
        import('./pdf-display'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
        this.virtual && typeof source === 'string' ? pdfUrlRangeSource(source, controller.signal) : undefined
      ]), controller.signal);
      if (signal?.aborted) throw abortError();
      if (generation !== this.loadGeneration) return;
      // Hash before PDF.js transfers the owned input buffer to its worker.
      this.sensitive = sensitive;
      const contentKey = this.virtual && earlyInput && !(earlyInput instanceof Blob)
        ? await waitForContainerTask(pdfContentKey(earlyInput), controller.signal) : undefined;
      if (signal?.aborted) throw abortError();
      if (generation !== this.loadGeneration) return;
      const workerUrl = workerSource as string | (() => string);
      const pdfWorkerUrl = typeof workerUrl === 'function' ? workerUrl() : workerUrl;
      pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      const needsLocalWorker = typeof location !== 'undefined'
        && !pdfWorkerUrl.startsWith('blob:') && !pdfWorkerUrl.startsWith('data:') && (
          ['file:', 'vscode-webview:', 'dsh-app:'].includes(location.protocol)
          || (/^https?:$/.test(location.protocol) && (() => { try { return new URL(pdfWorkerUrl, location.href).origin !== location.origin; } catch { return false; } })())
        );
      if (needsLocalWorker) {
        const worker = await createLocalPdfWorker(pdfjs.PDFWorker, pdfWorkerUrl, controller.signal, handleReadError);
        if (controller.signal.aborted || generation !== this.loadGeneration) {
          await worker?.close();
          controller.signal.throwIfAborted();
          return;
        }
        this.localWorker = worker;
        // Preloading keeps PDF.js's main-thread fallback usable if a local
        // browser or policy blocks the direct module worker.
        if (!worker) await waitForContainerTask(import(/* @vite-ignore */ pdfWorkerUrl), controller.signal);
        if (signal?.aborted) throw abortError();
        if (generation !== this.loadGeneration) return;
      }
      // Acquire protected bytes after the worker is ready and clear a copy that arrives after cancellation.
      const input = earlyInput ?? await waitForContainerTask(toPdfSource(source, this.virtual), controller.signal, clearProtectedPdfInput);
      if (sensitive && input instanceof Uint8Array) protectedInput = input;
      controller.signal.throwIfAborted();
      const rangeSource = input instanceof Blob ? input : urlRange;
      const blobRange = rangeSource
        ? createPdfBlobRange(pdfjs.PDFDataRangeTransport, rangeSource, controller.signal, handleReadError, sensitive) : undefined;
      const sourceOptions = blobRange ? { range: blobRange, rangeChunkSize: PDF_RANGE_CHUNK_BYTES }
        : typeof input === 'string' ? { url: input } : { data: input as Uint8Array };
      const httpRanges = this.virtual && !blobRange && typeof input === 'string'
        && /^https?:$/.test(new URL(input, window.location.href).protocol);
      const useRanges = blobRange || httpRanges;
      const taskOptions = {
        ...sourceOptions,
        filensSensitive: sensitive,
        ...(this.localWorker ? { worker: this.localWorker.worker } : {}),
        // PDF.js only stops background downloads when both options are set.
        ...(useRanges ? { disableStream: true, disableAutoFetch: true } : {}),
        password: context.descriptor.password
      };
      const task = pdfjs.getDocument(taskOptions, controller.signal);
      this.loadingTask = task;
      this.protectedInput = protectedInput;
      protectedInput = undefined;
      const pdf = await waitForContainerTask(task.promise, controller.signal);
      if (generation !== this.loadGeneration) return;

      const transport = pdf._transport as typeof pdf._transport & { filensDeferOptionalContent?: boolean };
      const messages = transport?.messageHandler;
      this.cancelRangeReads = httpRanges || Boolean(blobRange);
      if (this.virtual && messages?.sendWithStream) {
        if (this.cancelRangeReads) {
          transport.filensDeferOptionalContent = true;
          bindPdfPageRangeCancellation(messages);
        }
        this.pageLookup = bindPdfPageLookup(pdf, pdfjs);
      }
      this.document = pdf;
      this.pdfjs = pdfjs;
      this.openAttachment = context.openAttachment;
      this.state.pageCount = pdf.numPages;
      this.state.pageLabels = this.virtual && pdf._pdfInfo?.filensPageLabels === true;
      this.root.setAttribute('role', 'document');
      this.root.setAttribute('aria-label', context.descriptor.name ?? 'PDF preview');
      this.root.replaceChildren();
      const initialDestination = context.descriptor.pdfDestination;
      const openAction = this.virtual && pdf._pdfInfo?.filensOpenAction === true;
      let target: PdfBookmarkTarget | undefined;
      if (initialDestination || openAction) {
        try { target = await this.resolveDestination(pdf, initialDestination?.destination, controller.signal, initialDestination?.destKey); }
        catch { controller.signal.throwIfAborted(); }
        if (generation !== this.loadGeneration) return;
        if (initialDestination && !target) this.warn(this.options.translate?.('Link destination unavailable') ?? 'Link destination unavailable');
      }
      if (this.virtual && target) this.prepareDestinationView(target);
      // An initial destination can be reached before page 1's geometry is available.
      const firstPage = this.virtual && target && target.index !== 0 ? undefined : pdf.getPage(1);
      const [first, unencrypted] = await waitForContainerTask(Promise.all([
        useRanges ? firstPage?.catch(() => undefined) : firstPage,
        !this.sensitive && isUnencryptedPdf(pdf, Boolean(contentKey))
      ]), controller.signal);
      if (generation !== this.loadGeneration) return;
      this.contentKey = unencrypted ? contentKey : undefined;
      this.searchTextCacheAllowed = unencrypted;
      // A ranged page lookup can fail after PDF.js has already opened the document.
      this.layout = new PdfPageLayout(pdf.numPages, first?.getViewport({ scale: 1 }) ?? { width: 612, height: 792 });
      if (this.virtual) this.root.append(this.pageTrack);
      if (firstPage) {
        const firstSlot = this.mountPage(0);
        if (first) firstSlot.page = first;
        else this.showPageRetry(pdf, firstSlot, generation, this.renderGeneration);
      }
      if (!this.virtual) for (let index = 1; index < pdf.numPages; index++) this.mountPage(index);
      this.scrollToTop(0, this.virtual);
      this.layoutPages();
      if (target) this.movePage(target.index, target);
      // Reveal the first page or its retry control without waiting for the rest
      // of a tall viewport. Nearby pages continue through the normal rendering queue.
      // Non-virtual (print/export) previews still finish every page before ready.
      await waitForContainerTask(this.renderVisiblePages(this.virtual), controller.signal);
      if (generation !== this.loadGeneration) return;

      this.state.loading = false;
      this.state.error = null;
      this.refreshPageLabel();
      this.outline?.setSource({
        read: (signal, outlineStart, onItem) => requestPdfNavigation<PdfOutlineBatch>(pdf, signal, { outlineStart }, onItem)
          ?? waitForContainerTask(pdf.getOutline(), signal).then(items => ({ items: items ?? [] })),
        navigate: (target, signal) => {
          this.cancelLinkNavigation();
          return this.navigatePdfTarget(pdf, target, signal);
        },
        openAttachment: this.openAttachment ? (link, trigger) => this.openLinkedAttachment(link, trigger) : undefined
      });
      this.unbindTouch = bindPreviewTouchGestures(this.root, {
        getScale: () => this.state.scale,
        setScale: scale => this.setScale(scale),
        enabled: () => !this.state.loading && !!this.document,
        minScale: this.options.minScale,
        maxScale: this.options.maxScale,
        signal
      });
      this.emit('rendered', this.state);
      this.emit('statechange', this.state);
      if (this.virtual) this.scheduleRender();
    } catch (error) {
      if (signal?.aborted) {
        abort();
        throw abortError();
      }
      if (generation !== this.loadGeneration) return;
      const normalizedError = loadError ?? ((error as { name?: string })?.name === 'PasswordException'
        ? new PreviewPasswordError((error as { code?: number }).code === 2 ? 'password_invalid' : 'password_required')
        : error instanceof Error ? error : new Error(String(error)));
      this.failLoad(normalizedError);
      throw normalizedError;
    } finally {
      clearProtectedPdfInput(protectedInput);
    }
  }

  private failLoad(error: Error): void {
    this.loadGeneration++;
    void this.releaseDocument().catch(() => undefined);
    this.state.loading = false;
    this.state.pageIndex = this.state.pageCount = 0;
    this.state.error = error.message;
    this.emit('error', error);
    this.emit('statechange', this.state);
  }

  destroy(): void {
    this.findControls.destroy();
    this.unbindTouch();
    this.loadGeneration += 1;
    this.removeAbortListener?.();
    this.root.removeEventListener('scroll', this.scheduleRender);
    this.root.removeEventListener('keydown', this.handleKeyDown);
    this.resizeObserver?.disconnect();
    void this.releaseDocument().catch(() => undefined);
    if (this.container.parentElement === this.host) {
      this.host.replaceChildren();
    }
  }

  getState(): PagedPreviewState {
    return { ...this.state, search: this.state.search ? { ...this.state.search } : undefined, fonts: this.state.fonts?.map(font => ({ ...font, classification: font.classification ? { ...font.classification } : undefined })), warnings: this.state.warnings.slice(), capabilities: { ...this.state.capabilities } };
  }

  goToPage(index: number): void {
    this.outline?.cancelNavigation();
    this.cancelLinkNavigation();
    this.movePage(index);
  }

  async goToPageLabel(label: string, caller?: AbortSignal): Promise<boolean> {
    const pdf = this.document;
    if (!pdf || this.state.loading || !this.state.pageLabels || !label || label.length > 1024) return false;
    caller?.throwIfAborted();
    this.outline?.cancelNavigation();
    this.cancelLinkNavigation();
    this.cancelLabelNavigation();
    const controller = this.labelNavigation = new AbortController(), signal = controller.signal;
    const abort = () => controller.abort(caller?.reason);
    caller?.addEventListener('abort', abort, { once: true });
    try {
      const index = await requestPdfNavigation<number>(pdf, signal, { pageLabel: label });
      signal.throwIfAborted();
      if (index == null || !Number.isInteger(index) || index < 0 || index >= pdf.numPages || this.document !== pdf) return false;
      const target = (pdfPagesMapper(pdf, this.pdfjs)?.getPageNumber(index + 1) ?? index + 1) - 1;
      this.labelNavigation = undefined;
      this.movePage(target);
      return true;
    } finally {
      caller?.removeEventListener('abort', abort);
      if (this.labelNavigation === controller) this.labelNavigation = undefined;
    }
  }

  private cancelLabelNavigation(): void {
    this.labelNavigation?.abort();
    this.labelNavigation = undefined;
  }

  private movePage(index: number, target?: PdfBookmarkTarget, scaleChanged = false): void {
    if (!Number.isFinite(index) || !this.layout?.count) return;
    this.cancelLabelNavigation();
    const next = Math.max(0, Math.min(this.layout.count - 1, Math.trunc(index)));
    this.bookmarkTarget = target;
    this.state.pageIndex = next;
    this.refreshPageLabel();
    if (this.virtual) {
      const ratio = this.scrollRatio();
      this.scrollToTop(this.layout.offset(next) / ratio, true);
      if (ratio > 1) this.positionPageWindow();
      const slot = this.pageSlots.get(next);
      if (scaleChanged || (target?.fit && slot?.canvas && slot.page
        && this.applyDestinationFit(next, slot.page.getViewport({ scale: 1 })))) {
        this.relayout();
        return;
      }
      if (slot?.canvas) this.positionBookmark(slot);
    } else this.root.scrollTop = this.pageSlots.get(next)!.element.offsetTop;
    this.emit('statechange', this.getState());
    this.scheduleRender();
  }

  private async resolveDestination(pdf: PDFDocumentProxy, destination: PdfDestination | undefined, signal: AbortSignal, destKey?: string): Promise<PdfBookmarkTarget | undefined> {
    const request = requestPdfNavigation<PdfBookmarkTarget>(pdf, signal, { destination, destKey, openAction: destination === undefined });
    let target: PdfBookmarkTarget | null;
    if (request) {
      target = await request;
      if (target) target.index = (pdfPagesMapper(pdf, this.pdfjs)?.getPageNumber(target.index + 1) ?? target.index + 1) - 1;
    } else {
      const dest = typeof destination === 'string' ? await waitForContainerTask(pdf.getDestination(destination), signal) : destination;
      if (!dest) return;
      const page = dest[0] as Parameters<PDFDocumentProxy['getPageIndex']>[0] | number;
      target = { index: typeof page === 'number' ? page : await waitForContainerTask(pdf.getPageIndex(page), signal), dest };
    }
    if (signal.aborted || pdf !== this.document || !target || !Number.isInteger(target.index) || target.index < 0 || target.index >= pdf.numPages) return;
    return target;
  }

  private refreshPageLabel(): void {
    const pdf = this.document, index = this.state.pageIndex;
    if (this.state.loading || !pdf?._pdfInfo?.filensPageLabels || this.labelRead?.index === index) return;
    this.labelRead?.controller.abort();
    delete this.state.pageLabel;
    const controller = new AbortController(), signal = controller.signal;
    const page = pdfPagesMapper(pdf, this.pdfjs)?.getPageId(index + 1) ?? index + 1;
    const request = requestPdfNavigation<string>(pdf, signal, { labelPage: page - 1 });
    this.labelRead = request ? { index, controller } : undefined;
    void request?.then(label => {
      if (signal.aborted || !label) return;
      this.state.pageLabel = label;
      this.emit('statechange', this.getState());
    }, () => {
      if (this.labelRead?.controller === controller) this.labelRead = undefined;
    });
  }

  private async navigatePdfTarget(pdf: PDFDocumentProxy, { dest, destKey, action }: PdfNavigationTarget, signal: AbortSignal): Promise<boolean> {
    this.cancelLabelNavigation();
    if (typeof dest === 'string' || Array.isArray(dest)) {
      const target = await this.resolveDestination(pdf, dest, signal, destKey);
      if (!target || signal.aborted || pdf !== this.document) return false;
      this.movePage(target.index, target, this.virtual && this.prepareDestinationView(target));
      return true;
    }
    const pageAction = pdfPageAction(action);
    if (!pageAction || signal.aborted || pdf !== this.document) return false;
    const { pageIndex, pageCount } = this.state;
    const index = pageAction(pageIndex, pageCount);
    if (index >= 0 && index < pageCount) this.movePage(index);
    return true;
  }

  private cancelLinkNavigation(slot?: PageSlot): void {
    const navigation = this.linkNavigation;
    if (!navigation || (slot && navigation.slot !== slot)) return;
    this.linkNavigation = undefined;
    navigation.controller.abort();
  }

  private async followPageLink(slot: PageSlot, target: PdfNavigationTarget): Promise<void> {
    const pdf = this.document;
    if (!pdf || this.pageSlots.get(slot.index) !== slot || !this.visibleTextPages?.has(slot.index)) return;
    this.outline?.cancelNavigation();
    this.cancelLinkNavigation();
    const controller = new AbortController(), navigation = { slot, controller };
    this.linkNavigation = navigation;
    let found = false;
    try { found = await this.navigatePdfTarget(pdf, target, controller.signal); }
    catch { /* The document remains readable if a destination cannot be resolved. */ }
    finally { if (this.linkNavigation === navigation) this.linkNavigation = undefined; }
    if (controller.signal.aborted) return;
    if (found) this.root.focus({ preventScroll: true });
    else this.warn(this.options.translate?.('Link destination unavailable') ?? 'Link destination unavailable');
  }

  private positionBookmark(slot: PageSlot): void {
    const target = this.bookmarkTarget, layout = this.layout!;
    if (!target || target.positioned || target.index !== slot.index || !slot.page || !this.hasPageTarget()) return;
    target.positioned = true;
    const kind = (target.dest[1] as { name?: string } | null)?.name;
    const fitPage = kind === 'Fit' || kind === 'FitB';
    const point = fitPage ? [0, 0] : bookmarkPoint(slot.page, layout.scaleFor(slot.index), target.dest, this.root);
    if (!point) return;
    const [x, y] = point;
    this.scrollToTop((layout.offset(slot.index) + y) / this.scrollRatio(), true);
    this.positionPageWindow();
    const left = (fitPage ? 0 : slot.element.offsetLeft) + x;
    this.scrollToLeft(getComputedStyle(this.root).direction === 'rtl'
      ? left + this.root.clientWidth - this.root.scrollWidth : left);
  }

  next(): void { this.goToPage(this.state.pageIndex + 1); }
  prev(): void { this.goToPage(this.state.pageIndex - 1); }

  setScale(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0) return;
    if (this.bookmarkTarget) this.bookmarkTarget.fit = undefined;
    if (scale === this.state.scale) return;
    this.state.scale = scale;
    this.relayout('zoom');
  }

  private prepareDestinationView(target: PdfBookmarkTarget): boolean {
    const kind = (target.dest[1] as { name?: string } | null)?.name;
    const mode = kind && pdfDestinationFits.get(kind);
    const xyz = kind === 'XYZ';
    const inheritsPoint = xyz ? target.dest[2] === null || target.dest[3] === null
      : (mode === 'width' || mode === 'height') && target.dest[2] === null;
    if (inheritsPoint) {
      const slot = this.pageSlots.get(this.state.pageIndex);
      if (slot?.page && this.layout) {
        // Resolve nulls in PDF user space before changing the page or magnification.
        const source = slot.page.getViewport({ scale: this.layout.scaleFor(slot.index) });
        const root = this.root.getBoundingClientRect(), page = slot.element.getBoundingClientRect();
        const x = Math.min(source.width, Math.max(0, root.left + this.root.clientLeft - page.left));
        const y = Math.min(source.height, Math.max(0, root.top + this.root.clientTop - page.top));
        const [left, top] = source.convertToPdfPoint(x, y);
        const dest = target.dest.slice();
        if (dest[2] === null) dest[2] = mode === 'width' ? top : left;
        if (xyz && dest[3] === null) dest[3] = top;
        target.dest = dest;
      }
    }
    if (xyz) return this.applyDestinationScale(target.dest[4]);
    if (mode) target.fit = { mode };
    return false;
  }

  private applyDestinationScale(requested: unknown): boolean {
    if (typeof requested !== 'number' || !Number.isFinite(requested) || requested <= 0) return false;
    const scale = Math.max(this.options.minScale ?? 0.1, Math.min(this.options.maxScale ?? 8, requested));
    if (!Number.isFinite(scale) || scale <= 0 || (scale === this.state.scale && this.state.fit === 'none')) return false;
    this.viewBeforeDestinationZoom ??= { fit: this.state.fit, scale: this.state.scale };
    this.state.fit = 'none';
    this.state.scale = scale;
    return true;
  }

  private applyDestinationFit(index: number, viewport: PageViewport): boolean {
    const target = this.bookmarkTarget;
    const fit = target?.fit;
    if (!fit || target.index !== index || !this.hasPageTarget()) return false;
    const { clientWidth, clientHeight } = this.root;
    if (!clientWidth || !clientHeight) return false;
    target.fit = undefined;
    const { mode } = fit;
    let { width, height } = viewport;
    if (mode === 'rectangle') {
      const rect = destinationRectangle(viewport, target.dest);
      if (!rect) return false;
      width = rect.right - rect.left;
      height = rect.bottom - rect.top;
    }
    const scaleX = clientWidth / width, scaleY = clientHeight / height;
    const scale = mode === 'width' ? scaleX : mode === 'height' ? scaleY : Math.min(scaleX, scaleY);
    // A scrollbar can shrink the viewport after fitting. Keep the smaller scale through first paint.
    if (!this.applyDestinationScale(fit.applied ? Math.min(scale, this.state.scale) : scale)) return false;
    fit.applied = true;
    target.fit = fit;
    return true;
  }

  fit(mode: PagedPreviewState['fit'] = 'contain'): void {
    if (this.bookmarkTarget) this.bookmarkTarget.fit = undefined;
    if (this.viewBeforeDestinationZoom) {
      this.state.scale = this.viewBeforeDestinationZoom.scale;
      this.viewBeforeDestinationZoom = undefined;
    }
    this.state.fit = mode;
    this.relayout();
  }

  fullscreen(): Promise<void> | undefined { return this.host.requestFullscreen?.(); }

  on<T extends PreviewEventName>(event: T, handler: (payload: PreviewEventMap[T]) => void): () => void {
    this.listeners[event].add(handler as never);
    return () => {
      this.listeners[event].delete(handler as never);
    };
  }

  private emit<T extends PreviewEventName>(event: T, payload: PreviewEventMap[T]): void {
    for (const handler of this.listeners[event]) {
      handler(payload as never);
    }
  }

  private layoutPages(change?: 'zoom'): void {
    const width = this.root.clientWidth, height = this.root.clientHeight;
    if (change !== 'zoom' || this.viewportWidth !== width || this.viewportHeight !== height) {
      const { fit } = this.state;
      this.layout?.resize((pageWidth, pageHeight) => {
        const widthScale = width > 0 ? width / pageWidth : 1;
        const heightScale = height > 0 ? height / pageHeight : 1;
        if (fit === 'width') return widthScale;
        if (fit === 'height') return heightScale;
        if (fit === 'contain') return Math.min(widthScale, heightScale, 1);
        return 1;
      });
    }
    this.layout?.setZoom(this.state.scale);
    this.viewportWidth = width;
    this.viewportHeight = height;
    if (this.virtual) this.positionPageWindow();
    else for (const slot of this.pageSlots.values()) this.sizeSlot(slot);
  }

  private sizeSlot(slot: PageSlot): number {
    const { width, height } = this.layout!.size(slot.index);
    const scale = this.layout!.scaleFor(slot.index);
    const pageWidth = width * scale;
    slot.element.style.width = `${pageWidth}px`;
    slot.element.style.height = `${height * scale}px`;
    return pageWidth;
  }

  private scrollRatio(viewportHeight = this.root.clientHeight): number {
    return Math.max(1, ((this.layout?.totalHeight ?? 0) - viewportHeight) / Math.max(1, PDF_SCROLL_HEIGHT - viewportHeight));
  }

  private atScrollEnd(): boolean {
    const top = this.root.scrollTop;
    const limit = this.root.scrollHeight - this.root.clientHeight;
    return top > 0 && limit > 0 && top >= limit - 1;
  }

  private hasPageTarget(): boolean {
    const targetTop = this.pageTargetScrollTop;
    if (targetTop === undefined) return false;
    const scrollTop = this.root.scrollTop;
    if (scrollTop === targetTop) return true;
    const limit = Math.max(0, this.root.scrollHeight - this.root.clientHeight);
    if (targetTop > limit && Math.abs(scrollTop - limit) <= 0.5) return true;
    this.pageTargetScrollTop = undefined;
    return false;
  }

  private scrollToTop(top: number, keepTarget: boolean): void {
    this.root.scrollTop = top;
    this.pageTargetScrollTop = keepTarget ? this.root.scrollTop : undefined;
  }

  private scrollToLeft(left: number): void {
    this.root.scrollLeft = left;
    this.positionedScrollLeft = this.root.scrollLeft;
    this.positionedScrollWidth = this.root.scrollWidth;
  }

  private restorePagePosition(index: number, offset: number, atEnd: boolean, keepTarget: boolean): void {
    const layout = this.layout!;
    const stickToEnd = atEnd && (!keepTarget || index === layout.count - 1);
    if (keepTarget) {
      offset = Math.max(1 - this.root.clientHeight, Math.min(offset, Math.max(0, layout.height(index) - 1)));
    }
    this.scrollToTop(stickToEnd ? this.root.scrollHeight : (layout.offset(index) + offset) / this.scrollRatio(), keepTarget);
    this.positionPageWindow();
  }

  private positionPageWindow(): void {
    const layout = this.layout;
    if (!layout) return;
    const width = this.root.clientWidth, height = this.root.clientHeight;
    const scrollTop = this.root.scrollTop;
    // A resize can clamp the native horizontal scroll before the fit is recalculated.
    if (width === this.viewportWidth) {
      this.positionedScrollLeft = this.root.scrollLeft;
      this.positionedScrollWidth = this.root.scrollWidth;
    }
    // Keep mounted pages at their normal scale when the scroll track is compressed.
    this.positionedScrollRatio = this.scrollRatio(height);
    const origin = scrollTop * (1 - this.positionedScrollRatio);
    let trackWidth = width;
    for (const slot of this.pageSlots.values()) {
      const pageWidth = this.sizeSlot(slot);
      slot.element.style.top = `${layout.offset(slot.index) + origin}px`;
      slot.element.style.left = `${Math.max(0, (width - pageWidth) / 2)}px`;
      trackWidth = Math.max(trackWidth, pageWidth);
    }
    this.pageTrack.style.width = `${trackWidth}px`;
    this.pageTrack.style.height = `${Math.min(layout.totalHeight, PDF_SCROLL_HEIGHT)}px`;
  }

  private mountPage(index: number, before: Element | null = null): PageSlot {
    const element = document.createElement('div');
    element.className = 'pdfv-page-slot';
    element.dataset.pageIndex = String(index);
    (this.virtual ? this.pageTrack : this.root).insertBefore(element, before);
    const slot = { index, element };
    this.pageSlots.set(index, slot);
    return slot;
  }

  private updatePageWindow(needed: ReadonlySet<number>, visible: ReadonlySet<number>): void {
    if (!this.virtual || !this.layout) return;
    this.visibleTextPages = visible;
    for (const [index, slot] of this.pageSlots) if (!needed.has(index)) {
      this.clearCanvas(slot);
      if (slot.page) releasePdfPage(this.document, slot.page);
      slot.element.remove();
      this.pageSlots.delete(index);
    }
    let before = this.pageTrack.firstElementChild;
    for (const index of needed) {
      const slot = this.pageSlots.get(index);
      if (slot) before = slot.element.nextElementSibling;
      else this.mountPage(index, before);
    }
    this.positionPageWindow();
    this.budgetPageWindow(needed, visible);
    for (const slot of this.pageSlots.values()) {
      const shown = visible.has(slot.index);
      if (slot.linkLayer) slot.linkLayer.hidden = !shown;
      if (shown && !this.state.loading) this.startPageLayers(slot);
      else {
        this.cancelLinkNavigation(slot);
        slot.linkRequest?.abort();
        slot.linkRequest = undefined;
        if (slot.textRender?.started && slot.textElement?.dataset.rendered !== 'true' && slot.textLength !== 0) {
          const { viewport, cachedPixels } = slot.textRender;
          // Invalidate this read before cancellation settles. Reuse the painted page on reentry.
          slot.textRender = slot.canvas?.dataset.rendered === 'true' ? { viewport, cachedPixels } : undefined;
          this.clearText(slot);
        }
      }
      if (!slot.detail) continue;
      const visibleArea = this.visiblePageArea(slot);
      const { area } = slot.detail;
      if (!visibleArea || visibleArea.left < area.left || visibleArea.top < area.top
        || visibleArea.right > area.right || visibleArea.bottom > area.bottom) this.clearDetail(slot);
    }
    this.refreshVisibleSearch?.();
  }

  private budgetPageWindow(needed: ReadonlySet<number>, visible: ReadonlySet<number>): void {
    const layout = this.layout!, density = window.devicePixelRatio || 1;
    const current = visible.has(this.state.pageIndex) ? this.state.pageIndex : (visible.size ? visible : needed).values().next().value;
    const visibleRasters = [], nearbyRasters = [];
    let currentRaster: { index: number; pixels: number } | undefined;
    for (const index of needed) {
      if (this.pageSlots.get(index)?.retry) continue;
      const { width, height } = layout.size(index), scale = layout.scaleFor(index);
      const raster = sizePdfRaster(width * scale, height * scale, density);
      const demand = { index, pixels: raster.limited ? PDF_MAX_RASTER_PIXELS : raster.width * raster.height };
      if (index === current) currentRaster = demand;
      else if (visible.has(index)) visibleRasters.push(demand);
      else nearbyRasters.push(demand);
    }
    const budgets = budgetPdfRasters(currentRaster, visibleRasters, nearbyRasters);
    for (const slot of this.pageSlots.values()) {
      const budget = budgets.get(slot.index) ?? 0;
      const previous = slot.rasterBudget ?? 0;
      slot.rasterBudget = budget;
      const base = canvasPixels(slot.canvas);
      if (base > budget || (!budget && slot.request)) {
        this.clearCanvas(slot, true);
      } else if (slot.index === current && slot.canvas && budget > previous) {
        const canvas = slot.canvas;
        const plan = sizeVirtualPdfRaster(parseFloat(canvas.style.width), parseFloat(canvas.style.height), density, budget);
        if (canvas.width !== plan.raster.width || canvas.height !== plan.raster.height
          || Boolean(slot.detailViewport) !== plan.detail) this.clearCanvas(slot, true);
        else this.clearDetail(slot);
      } else if (base + canvasPixels(slot.detail?.canvas) > budget) {
        this.clearDetail(slot);
      }
    }
  }

  private relayout(change?: 'zoom'): void {
    const layout = this.layout;
    if (!layout) return;
    const atEnd = this.virtual && this.atScrollEnd();
    const keepTarget = this.hasPageTarget();
    const top = keepTarget && !this.viewportHeight ? layout.offset(this.state.pageIndex)
      : this.root.scrollTop * this.positionedScrollRatio;
    const index = this.virtual && !keepTarget ? Math.min(layout.count - 1, layout.firstAfter(top)) : this.state.pageIndex;
    const anchorSlot = this.pageSlots.get(index);
    const anchor = anchorSlot?.element;
    const offset = this.virtual ? top - layout.offset(index)
      : this.root.scrollTop - (anchor?.offsetTop ?? 0);
    const width = this.root.clientWidth;
    const resizing = this.viewportWidth !== width;
    const rtl = this.virtual && anchor && getComputedStyle(this.root).direction === 'rtl';
    const leftScrollOrigin = (scrollWidth: number, width: number) => rtl ? Math.max(0, scrollWidth - width) : 0;
    const nativeLeft = resizing ? this.positionedScrollLeft : this.root.scrollLeft;
    const scrollWidth = resizing ? this.positionedScrollWidth : this.root.scrollWidth;
    const previousScale = layout.scaleFor(index);
    const previousLeft = Math.max(0, (this.viewportWidth - layout.size(index).width * previousScale) / 2);
    const left = nativeLeft + leftScrollOrigin(scrollWidth, this.viewportWidth) - previousLeft;
    const bookmark = this.bookmarkTarget;
    if (keepTarget && bookmark?.index === index && bookmark.fit && anchorSlot?.canvas && anchorSlot.page) {
      this.applyDestinationFit(index, anchorSlot.page.getViewport({ scale: 1 }));
    }
    this.renderAgain = true;
    this.layoutPages(change);
    const density = window.devicePixelRatio || 1;
    for (const slot of this.pageSlots.values()) {
      if (slot.canvas && (slot.rasterScale !== layout.scaleFor(slot.index) || slot.rasterDensity !== density)) {
        this.clearCanvas(slot, true);
      }
    }
    if (this.virtual) {
      const scaleChange = layout.scaleFor(index) / previousScale;
      // Page content scales while the space between pages stays fixed.
      this.restorePagePosition(index, offset > 0 ? offset * scaleChange : offset, atEnd, keepTarget);
      if (anchor && left >= 0) {
        this.scrollToLeft(anchor.offsetLeft + left * scaleChange - leftScrollOrigin(this.root.scrollWidth, this.root.clientWidth));
      }
      if (keepTarget && bookmark?.index === index) {
        bookmark.positioned = false;
        const slot = this.pageSlots.get(index);
        if (slot) this.positionBookmark(slot);
      }
    } else if (anchor) this.root.scrollTop = anchor.offsetTop + offset;
    for (const slot of this.pageSlots.values()) {
      if (!slot.textElement || !slot.page) continue;
      const scale = layout.scaleFor(slot.index);
      setTextLayerScale(slot.textElement, scale, slot.page.userUnit);
      const pending = slot.textRender;
      if (!pending || !slot.textLayer) continue;
      try {
        pending.viewport = slot.page.getViewport({ scale });
        slot.textLayer.update({ viewport: pending.viewport });
      } catch {
        slot.textRender = undefined;
        this.clearText(slot);
      }
    }
    this.emit('statechange', this.getState());
    this.scheduleRender();
  }

  private readonly scheduleRender = () => {
    if (this.animationFrame !== null) return;
    this.animationFrame = requestAnimationFrame(() => {
      this.animationFrame = null;
      const generation = this.loadGeneration;
      void this.renderVisiblePages().catch(error => {
        if (generation !== this.loadGeneration) return;
        const normalized = error instanceof Error ? error : new Error(String(error));
        this.state.error = normalized.message;
        this.emit('error', normalized);
        this.emit('statechange', this.getState());
      });
    });
  };

  private readonly handleKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
      || (event.key !== 'PageDown' && event.key !== 'PageUp') || this.state.loading || !this.layout) return;
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const height = this.root.clientHeight;
    if (!height) return;
    event.preventDefault();
    const direction = event.key === 'PageDown' ? 1 : -1;
    const logicalTop = this.root.scrollTop * this.scrollRatio(height);
    const next = Math.max(0, Math.min(this.layout.totalHeight - height, logicalTop + direction * Math.max(1, height - 32)));
    this.scrollToTop(next / this.scrollRatio(height), false);
    this.scheduleRender();
  };

  private visiblePages(): PageWindow {
    const layout = this.layout;
    const needed = new Set<number>(), visible = new Set<number>();
    if (!layout) return { needed, visible };
    const height = this.root.clientHeight;
    if (!this.virtual || !height) {
      const pages = new Set(this.virtual ? [this.state.pageIndex] : this.pageSlots.keys());
      return { needed: pages, visible: pages };
    }
    // Native scrolling cannot restore a page target until a hidden viewport opens.
    if (!this.viewportHeight && this.pageTargetScrollTop !== undefined) this.relayout();
    const top = this.root.scrollTop * this.scrollRatio(height), bottom = top + height;
    // Finish the visible preview first; nearby pages can be prepared after loading settles.
    const margin = this.state.loading ? 0 : height / 2;
    let active = this.state.pageIndex, largestOverlap = -1;
    const first = Math.max(0, layout.firstAfter(top - margin) - 1);
    let start = layout.offset(first);
    for (let index = first; index < layout.count; index++) {
      const end = start + layout.height(index);
      if (end > top - margin && start < bottom + margin) needed.add(index);
      const overlap = Math.min(end, bottom) - Math.max(start, top);
      if (overlap > 0) visible.add(index);
      if (overlap > largestOverlap) { active = index; largestOverlap = overlap; }
      if (start >= bottom + margin) break;
      start = end + PDF_PAGE_GAP;
    }
    // Several page commands can share a native scroll position, especially near the end.
    const selected = this.state.pageIndex;
    if (this.hasPageTarget() && visible.has(selected)) return { needed, visible: new Set([selected, ...visible]) };
    this.pageTargetScrollTop = undefined;
    if (visible.has(layout.count - 1) && this.atScrollEnd()) active = layout.count - 1;
    if (active !== this.state.pageIndex) {
      this.cancelLabelNavigation();
      this.state.pageIndex = active;
      this.refreshPageLabel();
      this.emit('statechange', this.getState());
    }
    return { needed, visible };
  }

  private async renderVisiblePages(firstPageOnly = false): Promise<void> {
    this.renderAgain = true;
    if (this.rendering) {
      const previous = this.state.pageIndex;
      const { needed, visible } = this.visiblePages();
      this.updatePageWindow(needed, visible);
      const needsPaint = (index: number) => {
        const slot = this.pageSlots.get(index);
        return !slot?.retry && (slot?.canvas?.dataset.rendered !== 'true' || (slot.detailViewport && !slot.detail && this.visiblePageArea(slot)));
      };
      const target = this.state.pageIndex;
      // Scrolling can select a new page while both older paints remain in view.
      const prioritizeTarget = (this.hasPageTarget() || target !== previous) && visible.has(target) && needsPaint(target);
      if (prioritizeTarget || [...visible].some(needsPaint)) {
        const active: PageSlot[] = [];
        for (const slot of this.pageSlots.values()) {
          if (!slot.detail?.task && !slot.request && !slot.task) continue;
          if (visible.has(slot.index)) active.push(slot);
          else if (slot.detail?.task) this.clearDetail(slot);
          else this.clearCanvas(slot, true);
        }
        const capacity = this.refreshPaintWindow ? PDF_CONCURRENT_PAINTS : 1;
        if (prioritizeTarget && active.length >= capacity && !active.some(slot => slot.index === target)) {
          const displaced = active.find(slot => slot.detail?.task) ?? active[active.length - 1];
          if (displaced.detail?.task) this.clearDetail(displaced);
          else this.clearCanvas(displaced, true);
        }
      }
      this.refreshPaintWindow?.(needed);
      return this.rendering;
    }
    const generation = this.loadGeneration;
    const pdf = this.document;
    if (!pdf) return;
    const rendering = (async () => {
      do {
        this.renderAgain = false;
        const epoch = this.renderGeneration;
        const { needed, visible } = this.visiblePages();
        this.updatePageWindow(needed, visible);
        if (this.virtual && !firstPageOnly) {
          await this.paintPageWindow(pdf, generation, epoch, needed);
        } else {
          const priority = this.state.pageIndex;
          const pages = firstPageOnly && this.hasPageTarget() && visible.has(priority)
            ? [priority, ...Array.from(visible).filter(index => index !== priority)] : visible.size ? visible : needed;
          for (const index of pages) {
            if (generation !== this.loadGeneration || epoch !== this.renderGeneration || this.renderAgain) break;
            const slot = this.pageSlots.get(index);
            if (firstPageOnly && slot?.retry) break;
            if (!slot || slot.retry) continue;
            try { await this.renderPage(pdf, index, generation, epoch); }
            catch (error) {
              if (!firstPageOnly) throw error;
              this.showPageRetry(pdf, slot, generation, epoch);
            }
            if (firstPageOnly && (slot.retry || slot.canvas?.dataset.rendered === 'true')) break;
          }
        }
      } while (this.renderAgain && generation === this.loadGeneration);
    })();
    this.rendering = rendering;
    try { await rendering; }
    finally { if (this.rendering === rendering) this.rendering = null; }
  }

  private async paintPageWindow(pdf: PDFDocumentProxy, generation: number, epoch: number, needed: ReadonlySet<number>): Promise<void> {
    let startedPage = new WeakSet<PageSlot>(), startedDetail = new WeakSet<PageSlot>();
    const pending = new Set<PageSlot>();
    let wake: (() => void) | undefined;
    const refresh = (window: ReadonlySet<number>) => {
      needed = window;
      startedPage = new WeakSet();
      startedDetail = new WeakSet();
      wake?.();
    };
    const settled = (slot: PageSlot) => { pending.delete(slot); wake?.(); };
    const start = (index: number, kind: 'page' | 'detail' | 'nearby') => {
      if (pending.size >= PDF_CONCURRENT_PAINTS || (kind !== 'nearby' && !this.visibleTextPages?.has(index))) return;
      const detail = kind === 'detail';
      const slot = this.pageSlots.get(index), started = detail ? startedDetail : startedPage;
      if (!slot || slot.retry || slot.rasterBudget === 0 || started.has(slot) || pending.has(slot)) return;
      const viewport = detail ? slot.detailViewport : undefined;
      if (detail ? !viewport || slot.detail || slot.canvas?.dataset.rendered !== 'true' : slot.canvas) return;
      started.add(slot);
      pending.add(slot);
      const drawing = viewport ? this.renderDetail(slot, viewport) : this.renderPage(pdf, index, generation, epoch, kind === 'page');
      void drawing.then(() => settled(slot), () => {
        if (this.showPageRetry(pdf, slot, generation, epoch)) {
          this.budgetPageWindow(needed, this.visibleTextPages!);
        }
        settled(slot);
      });
    };
    this.refreshPaintWindow = refresh;
    try {
      while (generation === this.loadGeneration && epoch === this.renderGeneration) {
        const visible = this.visibleTextPages!;
        start(this.state.pageIndex, 'page');
        start(this.state.pageIndex, 'detail');
        for (const index of visible) start(index, 'page');
        // A free slot can refine an already painted page while another base paint waits for bytes.
        for (const index of visible) start(index, 'detail');
        // Prepaint one nearby page when idle. If it becomes visible, its read still owns just one slot.
        if (!pending.size && !this.renderAgain) for (const index of needed) {
          if (!visible.has(index)) start(index, 'nearby');
          if (pending.size) break;
        }
        if (!pending.size) return;
        // A viewport change can fill a free slot even while another page is waiting on PDF.js.
        await new Promise<void>(resolve => { wake = resolve; });
        wake = undefined;
      }
    } finally {
      if (this.refreshPaintWindow === refresh) this.refreshPaintWindow = undefined;
    }
  }

  private async renderPage(pdf: PDFDocumentProxy, index: number, generation: number, epoch: number,
    concurrent = false): Promise<void> {
    const slot = this.pageSlots.get(index);
    if (!slot || slot.canvas || slot.rasterBudget === 0 || generation !== this.loadGeneration || epoch !== this.renderGeneration) return;
    let page = slot.page;
    let request: AbortController | undefined;
    if (!page) {
      request = new AbortController();
      slot.request = request;
      try { page = await (this.pageLookup?.(index + 1, request.signal) ?? waitForContainerTask(pdf.getPage(index + 1), request.signal)); }
      catch (error) {
        if (request.signal.aborted) return;
        throw error;
      } finally { if (slot.request === request) slot.request = undefined; }
      // A completed lookup belongs to the current slot, including after rapid reentry.
      if (generation === this.loadGeneration) {
        const current = this.pageSlots.get(index);
        if (current) current.page ??= page;
        else releasePdfPage(pdf, page);
      }
    }
    if (request?.signal.aborted || generation !== this.loadGeneration || epoch !== this.renderGeneration
      || this.pageSlots.get(index) !== slot || slot.rasterBudget === 0) return;
    const base = page.getViewport({ scale: 1 });
    const layout = this.layout!, anchorIndex = this.state.pageIndex;
    const anchor = this.pageSlots.get(anchorIndex)?.element;
    const anchorTop = this.virtual ? layout.offset(anchorIndex) : (anchor?.offsetTop ?? 0);
    const logicalTop = this.root.scrollTop * this.scrollRatio();
    const measured = layout.measure(index, base.width, base.height);
    if (this.applyDestinationFit(index, base)) {
      this.relayout();
      return;
    }
    if (measured) {
      if (this.virtual) {
        const atEnd = this.atScrollEnd();
        const keepTarget = this.hasPageTarget();
        this.positionPageWindow();
        this.restorePagePosition(anchorIndex, logicalTop - anchorTop, atEnd, keepTarget);
        this.positionBookmark(slot);
        // Share the budget using the measured geometry before allocating a canvas.
        this.renderAgain = true;
        if (!concurrent) return;
        const { needed, visible } = this.visiblePages();
        if (generation !== this.loadGeneration || epoch !== this.renderGeneration) return;
        this.updatePageWindow(needed, visible);
        if (!visible.has(index) || this.pageSlots.get(index) !== slot || slot.rasterBudget === 0) return;
      } else {
        this.sizeSlot(slot);
        if (anchor) this.root.scrollTop += anchor.offsetTop - anchorTop;
      }
    }
    if (this.virtual) this.positionBookmark(slot);
    const scale = layout.scaleFor(index);
    const viewport = page.getViewport({ scale });
    const outputScale = window.devicePixelRatio || 1;
    const { raster, detail } = this.virtual
      ? sizeVirtualPdfRaster(viewport.width, viewport.height, outputScale, slot.rasterBudget ?? PDF_MAX_RASTER_PIXELS)
      : { raster: sizePdfRaster(viewport.width, viewport.height, outputScale), detail: false };
    const canvas = document.createElement('canvas');
    canvas.className = 'pdfv-page';
    canvas.dataset.pageIndex = String(index);
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `Page ${index + 1}`);
    canvas.width = raster.width;
    canvas.height = raster.height;
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    slot.canvas = canvas;
    slot.rasterScale = scale;
    slot.rasterDensity = outputScale;
    slot.detailViewport = detail ? viewport : undefined;
    slot.element.insertBefore(canvas, slot.textElement ?? null);
    const cacheKey = index === 0 ? pdfPageKey(this.contentKey, viewport, canvas) : undefined;
    if (cacheKey && pdfPageCache.read(cacheKey, canvas)) {
      canvas.dataset.rendered = 'true';
      slot.textRender ??= { viewport, cachedPixels: true };
      this.startPageLayers(slot);
      return;
    }
    const transform = raster.limited ? [raster.width / viewport.width, 0, 0, raster.height / viewport.height, 0, 0] : undefined;
    const task = page.render({ canvas, viewport: transform ? viewport : page.getViewport({ scale: scale * outputScale }),
      transform, background: '#ffffff' });
    slot.task = task;
    try {
      await task.promise;
      if (slot.canvas === canvas) {
        if (cacheKey) pdfPageCache.write(cacheKey, canvas);
        canvas.dataset.rendered = 'true';
        slot.textRender ??= { viewport };
        this.startPageLayers(slot);
      }
    } catch (error) {
      if (slot.canvas !== canvas) return;
      this.clearCanvas(slot);
      if (generation === this.loadGeneration && epoch === this.renderGeneration && (error as Error)?.name !== 'RenderingCancelledException') throw error;
    } finally { if (slot.task === task) slot.task = undefined; }
  }

  private showPageRetry(pdf: PDFDocumentProxy, slot: PageSlot, generation: number, epoch: number): boolean {
    if (generation !== this.loadGeneration || epoch !== this.renderGeneration || this.pageSlots.get(slot.index) !== slot) return false;
    this.clearCanvas(slot);
    // A new proxy must rebuild the failed operator list and its resource readers.
    if (slot.page) releasePdfPage(pdf, slot.page);
    slot.page = undefined;
    const button = document.createElement('button');
    button.className = 'pdfv-page-retry';
    button.type = 'button';
    slot.retry = button;
    this.labelPageRetry(slot);
    button.addEventListener('click', () => {
      if (this.pageSlots.get(slot.index) !== slot || slot.retry !== button) return;
      if (button.ownerDocument.activeElement === button) this.root.focus({ preventScroll: true });
      slot.retry = undefined;
      button.remove();
      this.scheduleRender();
    }, { once: true });
    slot.element.append(button);
    return true;
  }

  private labelPageRetry(slot: PageSlot): void {
    if (!slot.retry) return;
    const translate = this.options.translate;
    slot.retry.textContent = translate?.('Retry') ?? 'Retry';
    slot.retry.setAttribute('aria-label', `${slot.retry.textContent} (${translate?.('Page') ?? 'Page'} ${slot.index + 1})`);
  }

  private clearCanvas(slot: PageSlot, keepLayers = false): void {
    this.clearDetail(slot);
    slot.detailViewport = undefined;
    // A pending reader belongs to the page, while its raster can be repainted independently.
    if (!keepLayers || !slot.textLayer || slot.textElement?.dataset.rendered === 'true') slot.textRender = undefined;
    slot.request?.abort();
    slot.request = undefined;
    if (!keepLayers) {
      this.clearText(slot);
      this.cancelLinkNavigation(slot);
      slot.linkRequest?.abort();
      slot.linkRequest = undefined;
      slot.linkLayer?.remove();
      slot.linkLayer = undefined;
    }
    slot.task?.cancel();
    slot.task = undefined;
    if (slot.canvas) {
      slot.canvas.width = slot.canvas.height = 0;
      slot.canvas.remove();
      slot.canvas = undefined;
    }
  }

  private clearText(slot: PageSlot): void {
    if (slot.textProgress) {
      slot.textProgress.state = 'unavailable';
      slot.textProgress.wake?.();
      slot.textProgress = undefined;
    }
    if (slot.textLayer) {
      releasePdfTextHighlights(slot.textLayer);
      slot.textLayer.cancel();
    }
    slot.textLayer = undefined;
    slot.textElement?.remove();
    slot.textElement = undefined;
    slot.textOffsets = undefined;
    slot.textLength = undefined;
  }

  private visiblePageArea(slot: PageSlot): PageArea | undefined {
    const root = this.root.getBoundingClientRect();
    const page = slot.element.getBoundingClientRect();
    const x = root.left + this.root.clientLeft - page.left, y = root.top + this.root.clientTop - page.top;
    const left = Math.max(0, x), top = Math.max(0, y);
    const right = Math.min(page.width, x + this.root.clientWidth), bottom = Math.min(page.height, y + this.root.clientHeight);
    if (right > left && bottom > top) return { left, top, right, bottom };
  }

  private async renderDetail(slot: PageSlot, viewport: PageViewport): Promise<void> {
    const visible = this.visiblePageArea(slot);
    const budget = Math.min(PDF_DETAIL_RASTER_PIXELS, (slot.rasterBudget ?? PDF_MAX_RASTER_PIXELS) - canvasPixels(slot.canvas));
    if (!slot.page || !visible || budget <= 0) return;
    const density = window.devicePixelRatio || 1;
    const visibleWidth = visible.right - visible.left, visibleHeight = visible.bottom - visible.top;
    const availableScale = Math.sqrt(budget / visibleWidth / visibleHeight) / density;
    const padding = Math.max(0, Math.min(0.25, (availableScale - 1) / 2));
    const padX = visibleWidth * padding, padY = visibleHeight * padding;
    const area = {
      left: Math.max(0, Math.floor(visible.left - padX)), top: Math.max(0, Math.floor(visible.top - padY)),
      right: Math.min(viewport.width, Math.ceil(visible.right + padX)),
      bottom: Math.min(viewport.height, Math.ceil(visible.bottom + padY))
    };
    const width = area.right - area.left, height = area.bottom - area.top;
    if (width <= 0 || height <= 0) return;
    const raster = sizePdfRaster(width, height, density, budget);
    const canvas = document.createElement('canvas');
    canvas.className = 'pdfv-page-detail';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.hidden = true;
    canvas.width = raster.width;
    canvas.height = raster.height;
    Object.assign(canvas.style, { left: `${area.left}px`, top: `${area.top}px`, width: `${width}px`, height: `${height}px` });
    slot.element.insertBefore(canvas, slot.textElement ?? null);
    const detail: NonNullable<PageSlot['detail']> = { area, canvas };
    slot.detail = detail;
    const sx = raster.width / width, sy = raster.height / height;
    try {
      detail.task = slot.page.render({ canvas, viewport, transform: [sx, 0, 0, sy, -area.left * sx, -area.top * sy], background: '#ffffff' });
      await detail.task.promise;
      if (slot.detail === detail) canvas.hidden = false;
    } catch {
      if (slot.detail === detail) this.clearDetail(slot);
    } finally { detail.task = undefined; }
  }

  private clearDetail(slot: PageSlot): void {
    const detail = slot.detail;
    if (!detail) return;
    slot.detail = undefined;
    detail.task?.cancel();
    detail.canvas.width = detail.canvas.height = 0;
    detail.canvas.remove();
  }

  private startPageLayers(slot: PageSlot): void {
    if (this.virtual && !this.visibleTextPages?.has(slot.index)) return;
    if (slot.canvas?.dataset.rendered === 'true') void this.loadPageLinks(slot);
    const { page, textRender } = slot;
    if (!page || !textRender || textRender.started) return;
    textRender.started = true;
    const generation = this.loadGeneration;
    void this.renderPageText(page, slot, textRender.viewport,
      () => slot.textRender === textRender, generation, textRender.cachedPixels);
  }

  private async loadPageLinks(slot: PageSlot): Promise<void> {
    const pdf = this.document, page = slot.page;
    if (!pdf || !page?.getAnnotations || slot.linkRequest || slot.linkLayer) return;
    const controller = slot.linkRequest = new AbortController(), signal = controller.signal;
    try {
      const pageId = pdfPagesMapper(pdf, this.pdfjs)?.getPageId(slot.index + 1);
      const request = pageId === undefined ? undefined
        : requestPdfNavigation<PdfPageLink[]>(pdf, signal, { pageIndex: pageId - 1 });
      const links = await (request ?? waitForContainerTask(page.getAnnotations(), signal).then(annotations => annotations
        .filter(({ subtype }) => subtype === 'Link').map(annotation => ({ ...annotation, label: annotation.contentsObj?.str }))));
      if (signal.aborted || !links) return;
      const layer = slot.linkLayer = createPdfPageLinks(page, links, target => { void this.followPageLink(slot, target); },
        this.options.translate?.('Go to destination') ?? 'Go to destination',
        this.openAttachment ? (link, trigger) => this.openLinkedAttachment(link, trigger) : undefined,
        this.options.translate?.('Open attachment') ?? 'Open attachment');
      if (layer.childElementCount) slot.element.append(layer);
    } catch { /* Links must not block the page's canvas or selectable text. */ }
    finally { if (slot.linkRequest === controller) slot.linkRequest = undefined; }
  }

  private async renderPageText(page: PDFPageProxy, slot: PageSlot, viewport: PageViewport,
    current: () => boolean, generation: number, cachedPixels = false): Promise<void> {
    const TextLayerConstructor = this.pdfjs?.TextLayer;
    if (!current() || !TextLayerConstructor || !page.streamTextContent) return;
    if (slot.textLength === 0) return;
    if (slot.textLayer && slot.textElement?.dataset.rendered === 'true') {
      try {
        setTextLayerScale(slot.textElement, viewport.scale, viewport.userUnit);
        slot.textLayer.update({ viewport });
        this.highlightPage(slot);
        return;
      } catch {
        this.clearText(slot);
      }
    }
    let reader: ReadableStreamDefaultReader<PdfTextContent>;
    try {
      reader = page.streamTextContent().getReader();
    } catch {
      if (current()) this.warn(`Font metadata is unavailable for PDF page ${slot.index + 1}.`);
      return;
    }
    const styles: PdfFontStyles = Object.create(null);
    const progress: PdfTextProgress = { offsets: [], length: 0 };
    const { offsets } = progress;
    slot.textProgress = progress;
    const AbortException = this.pdfjs?.AbortException ?? Error;
    let layer: TextLayer | undefined, cancelled = false, readFailed = false, capped = false;
    const cancel = (reason: unknown) => {
      cancelled = true;
      void reader.cancel(reason).catch(() => {});
      reader.releaseLock();
    };
    const textContentSource = new ReadableStream<PdfTextContent>({
      pull: async controller => {
        try {
          // With no prefetch, PDF.js has already appended the previous chunk's runs.
          if (offsets.length !== layer?.textDivs.length) progress.state = 'unavailable';
          progress.wake?.();
          if (!progress.state && this.pageMatches.has(slot.index)) this.highlightPage(slot, this.hasPageTarget());
          const { value, done } = await reader.read();
          if (cancelled) return;
          if (done) {
            reader.releaseLock();
            controller.close();
            return;
          }
          Object.assign(styles, value.styles);
          const remaining = PDF_SELECTION_RUN_LIMIT - (layer?.textDivs.length ?? 0);
          if (value.items.length >= remaining) {
            let runs = 0;
            const end = value.items.findIndex(item => 'str' in item && ++runs === remaining);
            if (end >= 0) {
              const items = value.items.slice(0, end + 1);
              if (!progress.state) readPdfText(items, progress);
              // A separate search stream can still read beyond the selectable prefix.
              capped = true;
              progress.state = 'unavailable';
              progress.wake?.();
              controller.enqueue({ ...value, items });
              controller.close();
              cancel(new AbortException('PDF text selection limit reached.'));
              return;
            }
          }
          if (!progress.state) readPdfText(value.items, progress);
          controller.enqueue(value);
        } catch (error) {
          if (cancelled) return;
          readFailed = true;
          reader.releaseLock();
          controller.error(error);
        }
      },
      cancel(reason) {
        // A PDF.js worker can close its sink before acknowledging cancellation.
        cancel(reason instanceof Error ? reason : new AbortException('PDF text selection cancelled.'));
      }
    }, { highWaterMark: 0 });
    const element = document.createElement('div');
    element.className = 'pdfv-text-layer';
    setTextLayerScale(element, viewport.scale, viewport.userUnit);
    slot.textElement = element;
    slot.element.append(element);
    try {
      layer = new TextLayerConstructor({ textContentSource, container: element, viewport });
      slot.textLayer = layer;
      await layer.render();
      if (!current()) return;
      let needOperators = capped;
      if (capped && this.pdfjs) {
        for (const { operatorList } of page._intentStates?.values() ?? []) {
          if (!operatorList?.lastChunk) continue;
          addPdfOperatorFonts(operatorList, this.pdfjs.OPS, styles);
          needOperators = false;
        }
      }
      this.recordFonts(page, styles);
      if (!current()) return;
      if (cachedPixels) void this.loadCachedPageFonts(page, styles,
        () => generation === this.loadGeneration && this.pageSlots.get(slot.index) === slot && slot.page === page, needOperators);
      if (!progress.state && offsets.length === layer.textDivs.length) {
        slot.textLength = progress.length;
        progress.state = 'complete';
      }
      if (!layer.textDivs.length) {
        element.remove();
        slot.textElement = slot.textLayer = undefined;
        return;
      }
      offsets.length = layer.textDivs.length;
      slot.textOffsets = offsets;
      element.dataset.rendered = 'true';
      this.highlightPage(slot);
      this.refreshVisibleSearch?.();
    } catch {
      if (!current()) return;
      if (layer) {
        releasePdfTextHighlights(layer);
        layer.cancel();
      }
      if (!textContentSource.locked) void textContentSource.cancel().catch(() => {});
      element.remove();
      slot.textElement = slot.textLayer = undefined;
      this.warn(`${readFailed ? 'Font metadata' : 'Text selection'} is unavailable for PDF page ${slot.index + 1}.`);
    } finally {
      if (slot.textProgress === progress) slot.textProgress = undefined;
      progress.state ??= 'unavailable';
      progress.wake?.();
    }
  }

  private recordFonts(page: PDFPageProxy, styles: PdfFontStyles): void {
    let changed = false;
    for (const [fontId, style] of Object.entries(styles)) {
      const previous = this.fonts.get(fontId);
      const font = page.commonObjs?.has(fontId) ? page.commonObjs.get(fontId) as PdfRendererFont | undefined : undefined;
      if (previous && !font) continue;
      const type3 = font?.isType3Font === true;
      const name = !font?.isInvalidPDFjsFont && typeof font?.name === 'string' && !(type3 && font.name === 'Type3')
        ? font.name.trim() : '';
      // PDF.js can clear data after binding. Its MIME type and missing-file flag
      // survive that cleanup; Type 3 fonts instead carry PDF glyph programs.
      const outline = !font?.isInvalidPDFjsFont && font?.missingFile === false && font.mimetype?.startsWith('font/');
      const fallback = outline && font?.isInternalFont === true;
      const embedded = !font?.isInvalidPDFjsFont && (type3 ? Boolean(Object.keys(font?.charProcOperatorList ?? {}).length)
        : outline && !fallback);
      const fontFamily = name || style?.fontFamily || font?.fallbackName;
      if (!fontFamily) continue;
      const source = embedded ? 'embedded' : fallback ? 'fallback' : 'unknown';
      const status = embedded && (type3 || font?.disableFontFace === false) ? 'available'
        : fallback && font?.disableFontFace === false ? 'substituted' : 'unknown';
      if (previous && previous.fontFamily === fontFamily && previous.source === source && previous.status === status) continue;
      this.fonts.set(fontId, {
        fontId, fontFamily, source, status,
        ...(embedded ? { embedded: true } : {}),
        classification: classifyPreviewFont(fontFamily.replace(/^[A-Z]{6}\+/, ''))
      });
      changed = true;
    }
    if (!changed) return;
    this.state.fonts = [...this.fonts.values()];
    this.emit('statechange', this.getState());
  }

  private async loadCachedPageFonts(page: PDFPageProxy, styles: PdfFontStyles, current: () => boolean, needOperators: boolean): Promise<void> {
    const objects = page.commonObjs, engine = this.pdfjs;
    if (!objects || !engine || (!needOperators && Object.keys(styles).every(id => objects.has(id)))) return;
    try {
      // A fresh worker can discover fonts without decoding the cached page's images.
      const options = { annotationMode: engine.AnnotationMode.DISABLE, filensSkipImages: true };
      const operators = await page.getOperatorList(options);
      if (!current()) return;
      if (needOperators) addPdfOperatorFonts(operators, engine.OPS, styles);
      this.recordFonts(page, styles);
      if (!current()) return;
      const unresolved = new Set(Object.keys(styles).filter(id => !objects.has(id)));
      for (let index = 0; index < operators.fnArray.length && unresolved.size; index++) {
        if (operators.fnArray[index] !== engine.OPS.dependency) continue;
        for (const id of operators.argsArray[index]) {
          if (!unresolved.delete(id)) continue;
          const style = styles[id];
          objects.get(id, () => { if (current()) this.recordFonts(page, { [id]: style }); });
        }
      }
    } catch {
      // Keep diagnostics derived from text styles when metadata cannot be recovered.
    }
  }

  private warn(warning: string): void {
    this.state.warnings = [...new Set([...this.state.warnings, warning])];
    this.emit('warnings', this.state.warnings);
    this.emit('statechange', this.getState());
  }

  private releaseDocument(): Promise<void> {
    const controller = this.loadController;
    this.loadController = undefined;
    controller?.abort();
    this.labelRead?.controller.abort();
    this.labelRead = undefined;
    this.cancelLabelNavigation();
    delete this.state.pageLabel;
    delete this.state.pageLabels;
    this.unbindTouch();
    if (this.animationFrame !== null) cancelAnimationFrame(this.animationFrame);
    this.animationFrame = null;
    if (this.resizeFrame !== undefined) cancelAnimationFrame(this.resizeFrame);
    this.resizeFrame = undefined;
    this.renderGeneration++;
    for (const slot of this.pageSlots.values()) this.clearCanvas(slot);
    this.pageSlots.clear();
    this.visibleTextPages = undefined;
    this.layout = undefined;
    this.bookmarkTarget = undefined;
    this.outline?.setSource();
    this.pageTargetScrollTop = undefined;
    this.pageTrack.replaceChildren();
    this.pageTrack.removeAttribute('style');
    this.fonts.clear();
    this.state.fonts = [];
    this.rendering = null;
    this.refreshPaintWindow = undefined;
    this.renderAgain = false;
    this.root.replaceChildren();
    const task = this.loadingTask, pdf = this.document, worker = this.localWorker, input = this.protectedInput;
    this.loadingTask = null;
    this.protectedInput = undefined;
    this.localWorker = undefined;
    this.document = null;
    this.cancelRangeReads = false;
    this.attachmentIndexStreaming = false;
    this.openAttachment = undefined;
    this.pageLookup = undefined;
    this.contentKey = undefined;
    this.sensitive = false;
    for (const entry of this.searchPageText.values()) {
      if (entry instanceof Uint8Array) entry.fill(0);
    }
    this.searchPageText.clear();
    this.searchEmptyPages.clear();
    this.searchTextCacheAllowed = false;
    this.searchTextBytes = 0;
    this.findControls.close();
    this.resetSearch('', false);
    this.pdfjs = undefined;
    let destroying = task ? task.destroy() : pdf?.destroy() ?? Promise.resolve();
    if (input) destroying = destroying.finally(() => clearProtectedPdfInput(input));
    return worker ? worker.close(destroying) : destroying;
  }
}

function mountedPdfTextOffsets(slot: PageSlot): number[] | undefined {
  if (!slot.textLayer) return;
  const progress = slot.textProgress;
  return slot.textOffsets ?? (progress?.state !== 'unavailable'
    && progress?.offsets.length === slot.textLayer.textDivs.length ? progress.offsets : undefined);
}

function canvasPixels(canvas?: HTMLCanvasElement): number { return canvas ? canvas.width * canvas.height : 0; }

function addPdfOperatorFonts({ fnArray, argsArray }: PdfOperators, ops: PdfDisplay['OPS'], styles: PdfFontStyles): void {
  const add = (id: unknown) => { if (typeof id === 'string' && !(id in styles)) styles[id] = undefined; };
  for (let index = 0; index < fnArray.length; index++) {
    const operation = fnArray[index];
    if (operation === ops.setFont) add(argsArray[index][0]);
    else if (operation === ops.setGState) {
      for (const [key, value] of argsArray[index][0]) if (key === 'Font') add(value[0]);
    }
  }
}

function releasePdfPage(pdf: PDFDocumentProxy | null, page: PDFPageProxy): void {
  const transport = pdf?._transport as { releasePage?(page: PDFPageProxy): void } | undefined;
  if (transport?.releasePage) transport.releasePage(page);
  else page.cleanup?.();
}

function pdfPagesMapper(pdf: PDFDocumentProxy, pdfjs?: PdfDisplay) {
  const transport = pdf._transport as { pagesMapper?: Pick<InstanceType<PdfDisplay['PagesMapper']>, 'getPageId' | 'getPageNumber'> } | undefined;
  return transport?.pagesMapper ?? pdfjs?.PagesMapper?.instance;
}

function requestPdfNavigation<T>(pdf: PDFDocumentProxy, signal: AbortSignal,
  request: { destination?: PdfDestination; destKey?: string; pageIndex?: number; outlineStart?: string; openAction?: boolean;
    labelPage?: number; pageLabel?: string },
  onOutlineItem?: (item: PdfOutlineItem) => void): Promise<T | null> | undefined {
  const messages = pdf._transport?.messageHandler as PdfStreamMessages | undefined;
  if (!messages?.sendWithStream) return;
  return (async () => {
    signal.throwIfAborted();
    const reader = messages.sendWithStream('GetFilensNavigation', request).getReader();
    const cancel = () => { void reader.cancel(new DOMException('PDF navigation cancelled.', 'AbortError')).catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      for (;;) {
        const { value } = await reader.read();
        signal.throwIfAborted();
        if (onOutlineItem && value?.outlineItem) onOutlineItem(value.outlineItem);
        else return value ?? null;
      }
    } catch (error) {
      cancel();
      throw error;
    } finally {
      signal.removeEventListener('abort', cancel);
      reader.releaseLock();
    }
  })();
}

function destinationRectangle(viewport: PageViewport, destination: readonly unknown[]): PageArea | undefined {
  const coordinates = destination.slice(2, 6);
  if (coordinates.length !== 4 || !coordinates.every(value => typeof value === 'number' && Number.isFinite(value))) return;
  const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(coordinates as number[]);
  if (x1 === x2 || y1 === y2 || !Number.isFinite(x2 - x1) || !Number.isFinite(y2 - y1)) return;
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), right: Math.max(x1, x2), bottom: Math.max(y1, y2) };
}

function bookmarkPoint(page: PDFPageProxy, scale: number, destination: readonly unknown[],
  { clientWidth, clientHeight }: HTMLElement): [number, number] | undefined {
  const [, command, first, second] = destination;
  const kind = (command as { name?: string } | null)?.name;
  const viewport = page.getViewport({ scale });
  if (kind === 'FitR') {
    const rect = destinationRectangle(viewport, destination);
    if (!rect) return;
    const x = rect.left - Math.max(0, clientWidth - (rect.right - rect.left)) / 2;
    const y = rect.top - Math.max(0, clientHeight - (rect.bottom - rect.top)) / 2;
    return [Math.max(1 - clientWidth, Math.min(x, viewport.width - 1)),
      Math.max(1 - clientHeight, Math.min(y, viewport.height - 1))];
  }
  const horizontal = kind === 'FitH' || kind === 'FitBH';
  if (!horizontal && kind !== 'XYZ' && kind !== 'FitV' && kind !== 'FitBV') return;
  const [left, , , top] = page.view;
  const number = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const [x, y] = viewport.convertToViewportPoint(horizontal ? left : number(first, left), number(horizontal ? first : second, top));
  return [Math.max(0, Math.min(x, viewport.width - 1)), Math.max(0, Math.min(y, viewport.height - 1))];
}

function openPdfSearchText(pdf: PDFDocumentProxy, pdfjs: PdfDisplay | undefined,
  pageIndex: number): ReadableStream<PdfTextContent> | undefined {
  const messages = pdf._transport?.messageHandler as PdfStreamMessages | undefined;
  const pageId = pdfPagesMapper(pdf, pdfjs)?.getPageId(pageIndex + 1);
  if (!messages?.sendWithStream || pageId === undefined) return;
  // Match PDFPageProxy.streamTextContent's request and queuing strategy.
  return messages.sendWithStream('GetTextContent', { pageId: pageId - 1, pageIndex, filensSearch: true,
    includeMarkedContent: false, disableNormalization: false }, { highWaterMark: 100, size: (chunk: PdfTextContent) => chunk.items.length });
}

function bindPdfPageRangeCancellation(messages: PdfStreamMessages): void {
  const send = messages.sendWithStream.bind(messages);
  messages.sendWithStream = (action, data, strategy, transfers) => send(action,
    action === 'GetTextContent' || action === 'GetOperatorList' ? { ...data, filensCancelRanges: true } : data, strategy, transfers);
}

function bindPdfPageLookup(pdf: PDFDocumentProxy, pdfjs: PdfDisplay): PdfPageLookup | undefined {
  const transport = pdf._transport as (typeof pdf._transport & { hasFilensPage?(pageNumber: number, pageIndex: number): boolean }) | undefined;
  const messages = transport?.messageHandler as (PdfStreamMessages & {
    sendWithPromise(action: string, data?: Record<string, unknown>, transfers?: Transferable[]): Promise<unknown>;
  }) | undefined;
  const mapper = pdfPagesMapper(pdf, pdfjs);
  if (!messages?.sendWithPromise || !mapper) return;
  const send = messages.sendWithPromise.bind(messages);
  let metadata: { index: number; value: unknown } | undefined;
  // Feed completed metadata to PDF.js's own proxy factory and cache in the same call stack.
  messages.sendWithPromise = (action, data, transfers) => action === 'GetPage' && metadata && data?.pageIndex === metadata.index
    ? Promise.resolve(metadata.value) : send(action, data, transfers);
  return async (pageNumber, signal) => {
    signal.throwIfAborted();
    const index = mapper.getPageId(pageNumber) - 1;
    if (transport?.hasFilensPage?.(pageNumber, index)) return pdf.getPage(pageNumber);
    const reader = messages.sendWithStream('GetPage', { pageIndex: index }).getReader();
    const abort = () => { void reader.cancel(new pdfjs.AbortException('PDF page lookup cancelled.')).catch(() => {}); };
    signal.addEventListener('abort', abort, { once: true });
    let page: Promise<PDFPageProxy>;
    try {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) throw new Error('PDF page lookup returned no metadata.');
      metadata = { index, value };
      try { page = pdf.getPage(pageNumber); }
      finally { metadata = undefined; }
    } finally {
      signal.removeEventListener('abort', abort);
      reader.releaseLock();
    }
    return page;
  };
}

async function readPdfAttachment<T extends PdfAttachmentStreamData>(messages: PdfAttachmentMessages,
  request: PdfAttachmentRead | PdfAttachmentList, loadSignal?: AbortSignal, readSignal?: AbortSignal,
  { discard, onEntry }: { discard?: (value: T) => void; onEntry?: (entry: PdfAttachmentInfo) => void } = {}): Promise<T | undefined> {
  loadSignal?.throwIfAborted();
  readSignal?.throwIfAborted();
  const reader = (messages.sendWithStream('GetAttachments', request) as ReadableStream<T | PdfAttachmentInfo>).getReader();
  let cancelled = false;
  const abort = () => {
    if (cancelled) return;
    cancelled = true;
    void reader.cancel(new DOMException('PDF attachment read cancelled.', 'AbortError')).catch(() => {});
  };
  loadSignal?.addEventListener('abort', abort, { once: true });
  readSignal?.addEventListener('abort', abort, { once: true });
  try {
    for (;;) {
      const { value } = await reader.read();
      if (value !== undefined && (loadSignal?.aborted || readSignal?.aborted)) discard?.(value as T);
      loadSignal?.throwIfAborted();
      readSignal?.throwIfAborted();
      if (onEntry && value && 'id' in value && typeof value.id === 'string') onEntry(value as PdfAttachmentInfo);
      else return value as T | undefined;
    }
  } catch (error) {
    abort();
    throw error;
  } finally {
    loadSignal?.removeEventListener('abort', abort);
    readSignal?.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

function clearPdfAttachmentBytes(bytes?: Uint8Array | null): void {
  if (bytes?.byteLength) bytes.fill(0);
}

function clearProtectedPdfInput(input?: string | Uint8Array | Blob): void {
  if (input instanceof Uint8Array) clearPdfAttachmentBytes(input);
}

function setTextLayerScale(element: HTMLElement, scale: number, userUnit = 1): void {
  element.style.setProperty('--total-scale-factor', String(scale * userUnit));
}

function abortError(): DOMException { return new DOMException('PDF loading was aborted.', 'AbortError'); }

async function isUnencryptedPdf(pdf: PDFDocumentProxy, readMetadata = true): Promise<boolean> {
  const encrypted: unknown = pdf._pdfInfo?.filensEncrypted;
  if (typeof encrypted === 'boolean') return !encrypted;
  if (!readMetadata) return false;
  try {
    // PDF.js reports the active encryption handler here even when the user password is empty.
    const { info } = await pdf.getMetadata();
    return (info as { EncryptFilterName?: string | null }).EncryptFilterName === null;
  } catch {
    return false;
  }
}

export function createPdfPreviewDriver(): PreviewDriver<PagedPreviewState> {
  return {
    id: 'pdf',
    family: 'paged',
    supports: (format) => normalizeFormat(format) === 'pdf',
    createSession: (host, options) => new PdfPreviewSession(host, options)
  };
}

function normalizeFormat(format: string): string {
  return format.trim().replace(/^\./, '').toLowerCase();
}

async function toPdfSource(source: PreviewSource, virtual: boolean): Promise<string | Uint8Array | Blob> {
  if (typeof source === 'string') return source;
  if (source instanceof Blob) {
    return virtual && source.size > 2 * PDF_RANGE_CHUNK_BYTES && typeof FileReader === 'function'
      ? source : new Uint8Array(await source.arrayBuffer());
  }
  if (ArrayBuffer.isView(source)) {
    const bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy;
  }
  return new Uint8Array(source.slice(0));
}
