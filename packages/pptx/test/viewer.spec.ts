import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openZipArchive } from '@filens/core/zip';
import type { ParsedPresentation } from '../../core/src/types';
import { createViewer, PptxViewer } from '../src/viewer';
import { readFixture } from '../../core/test/helpers';
import { embeddedFontDeck, eotFont } from './fixtures/embedded-font-deck';
import { buildOleObjectsFixture } from './fixtures/ole-objects';
import { buildSpeakerNotesFixture, firstSpeakerNotes, secondSpeakerNotes } from './fixtures/speaker-notes';
import { buildSlideCommentsFixture, legacyComment, modernComment } from './fixtures/slide-comments';
import { toPagedPreviewState } from '../src/preview/pptx-driver';

class MockResizeObserver {
  observe(): void {}
  disconnect(): void {}
}

class MockIntersectionObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}

  observe(target: Element): void {
    this.callback(
      [
        {
          isIntersecting: true,
          intersectionRatio: 1,
          target
        } as IntersectionObserverEntry
      ],
      this as unknown as IntersectionObserver
    );
  }

  disconnect(): void {}
}

beforeAll(() => {
  Object.defineProperty(globalThis, 'ResizeObserver', {
    value: MockResizeObserver,
    configurable: true
  });
  Object.defineProperty(globalThis, 'IntersectionObserver', {
    value: MockIntersectionObserver,
    configurable: true
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    value: vi.fn(),
    configurable: true
  });
});

afterAll(() => {
  vi.restoreAllMocks();
});

describe('PptxViewer', () => {
  it('keeps review threads in active state and opens comments independently of slide artwork', async () => {
    const base = await readFixture('../../apps/demo/public/samples/sample-deck.pptx');
    const container = document.body.appendChild(document.createElement('div'));
    const viewer = createViewer(container, { fit: 'none' });
    await viewer.preview(await buildSlideCommentsFixture(base));
    const panel = container.querySelector<HTMLDetailsElement>('.pptxv-slide-comments')!;
    const body = panel.querySelector('.pptxv-slide-comments-text')!;
    expect(panel.hidden).toBe(false);
    expect(panel.open).toBe(false);
    expect(toPagedPreviewState(viewer.getState()).comments?.[0].text).toBe(legacyComment);
    expect(body.textContent).toBe('');
    panel.open = true;
    panel.dispatchEvent(new Event('toggle'));
    expect(body.querySelector('.pptxv-comment-text')?.textContent).toBe(legacyComment);
    expect(body.querySelector('em')).toBeNull();
    expect(body.querySelector('.pptxv-comment-replies')?.textContent).toContain('Reply to the reply.');
    viewer.next();
    expect(toPagedPreviewState(viewer.getState()).comments?.[0].text).toBe(modernComment);
    expect(body.querySelector('.pptxv-comment-status')?.textContent).toBe('Resolved');
    viewer.next();
    expect(panel.open).toBe(true);
    expect(body.textContent).toBe('No comments on this slide.');
    expect(toPagedPreviewState(viewer.getState()).comments).toBeUndefined();
    viewer.destroy();
    expect(body.textContent).toBe('');
    container.remove();
  });

  it('repaints a located comment and keeps slide focus when fonts change', async () => {
    const base = await readFixture('../../apps/demo/public/samples/sample-deck.pptx');
    const container = document.body.appendChild(document.createElement('div'));
    const viewer = new PptxViewer(container, { fit: 'none' });
    const geometry = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('pptxv-slide') ? new DOMRect(0, 0, 960, 540) : new DOMRect();
    });
    try {
      await viewer.preview(await buildSlideCommentsFixture(base));
      const panel = container.querySelector<HTMLDetailsElement>('.pptxv-slide-comments')!;
      panel.open = true;
      panel.dispatchEvent(new Event('toggle'));
      const locate = panel.querySelector<HTMLButtonElement>('.pptxv-comment-locate')!;
      locate.click();
      const highlight = () => container.querySelector('.pptxv-comment-highlight[data-kind="point"]');
      const before = highlight();
      expect(before).not.toBeNull();
      const stage = before!.closest<HTMLElement>('.pptxv-slide-stage')!;
      stage.tabIndex = -1;
      stage.focus();
      expect(document.activeElement).toBe(stage);
      viewer.refreshFonts();
      expect(before?.isConnected).toBe(false);
      expect(highlight()?.isConnected).toBe(true);
      expect(highlight()?.closest('.pptxv-slide-stage')).toBe(stage);
      expect(document.activeElement).toBe(stage);
      expect(locate.getAttribute('aria-pressed')).toBe('true');
      await viewer.preview(base);
      expect(highlight()).toBeNull();
    } finally {
      geometry.mockRestore();
      viewer.destroy();
      container.remove();
    }
  });

  it('keeps notes closed by default, exposes the active note and clears the panel on replacement', async () => {
    const base = await readFixture('../../apps/demo/public/samples/sample-deck.pptx');
    const container = document.body.appendChild(document.createElement('div'));
    let prefix = 'Translated ';
    const viewer = createViewer(container, { fit: 'none', translate: text => prefix + text });
    await viewer.preview(await buildSpeakerNotesFixture(base));
    const panel = container.querySelector<HTMLDetailsElement>('.pptxv-speaker-notes')!;
    const text = panel.querySelector('.pptxv-speaker-notes-text')!;
    expect(panel.hidden).toBe(false);
    expect(panel.open).toBe(false);
    expect(text.textContent).toBe('');
    expect(toPagedPreviewState(viewer.getState()).speakerNotes).toBe(firstSpeakerNotes);
    panel.open = true;
    panel.dispatchEvent(new Event('toggle'));
    expect(text.textContent).toBe(firstSpeakerNotes);
    expect(text.querySelector('em')).toBeNull();
    viewer.next();
    expect(panel.open).toBe(true);
    expect(text.textContent).toBe(secondSpeakerNotes);
    viewer.next();
    expect(toPagedPreviewState(viewer.getState()).speakerNotes).toBeUndefined();
    expect(text.textContent).toBe('Translated No speaker notes on this slide.');
    prefix = 'Updated ';
    viewer.refreshTranslations?.();
    expect(panel.querySelector('summary')?.textContent).toBe('Updated Speaker notes');
    expect(text.textContent).toBe('Updated No speaker notes on this slide.');
    const load = viewer.preview(base);
    expect(panel.hidden).toBe(true);
    expect(panel.open).toBe(false);
    expect(text.textContent).toBe('');
    await load;
    expect(panel.hidden).toBe(true);
    viewer.destroy();
    expect(container.children).toHaveLength(0);
    container.remove();
  });

  it.each([false, true])('drops a pending embedded face when its presentation is replaced (sensitive: %s)', async sensitive => {
    const container = document.body.appendChild(document.createElement('div'));
    const viewer = new PptxViewer(container);
    const descriptor = Object.getOwnPropertyDescriptor(document, 'fonts');
    const add = vi.fn();
    Object.defineProperty(document, 'fonts', { configurable: true, value: { add, delete: vi.fn() } });
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const decode = vi.fn(() => pending);
    let fontData: Uint8Array | undefined, fontPart: Uint8Array | undefined;
    vi.stubGlobal('FontFace', class {
      constructor(_alias: string, bytes: Uint8Array) { fontData = bytes; }
      async load() { await decode(); return this; }
    });
    try {
      const bytes = await readFixture('../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf');
      const source = await embeddedFontDeck([{ family: 'Pending Face', bytes: eotFont(bytes, { flags: 0x10000000 }) }]);
      const zipEntries = await openZipArchive(source, { sensitive });
      const entry = zipEntries.get('ppt/fonts/font0.fntdata')!, read = entry.bytes;
      entry.bytes = async (...args) => fontPart = await read(...args);
      await viewer.preview(source, undefined, zipEntries);
      await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1));
      expect(fontData?.some(byte => byte !== 0)).toBe(true);
      await viewer.preview(await embeddedFontDeck([{ family: 'Current Face' }]));
      release();
      await pending;
      await vi.waitFor(() => {
        expect(fontData?.every(byte => byte === 0)).toBe(sensitive);
        expect(fontPart?.every(byte => byte === 0)).toBe(sensitive);
      });
      expect(add).not.toHaveBeenCalled();
      expect(container.querySelector('.pptxv-run')?.getAttribute('style')).toContain('Current Face');
    } finally {
      release();
      viewer.destroy();
      container.remove();
      vi.unstubAllGlobals();
      if (descriptor) Object.defineProperty(document, 'fonts', descriptor);
      else Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('clears rendered protected media on replacement while keeping ordinary presentation data readable', async () => {
    const container = document.body.appendChild(document.createElement('div'));
    const viewer = new PptxViewer(container, { virtual: false });
    const base = await readFixture('../../apps/demo/public/samples/sample-deck.pptx');
    const source = await buildOleObjectsFixture(base, new Uint8Array([1]), true);
    const path = 'ppt/media/ole-preview.emf';
    try {
      await viewer.preview(source, undefined, undefined, undefined, true);
      const protectedAsset = viewer.getState().presentation!.media[path];
      expect(new TextDecoder().decode(protectedAsset.data.subarray(40, 44))).toBe(' EMF');
      expect(new TextDecoder().decode(protectedAsset.preview?.data)).toContain('Embedded EMF');
      await viewer.preview(source);
      expect(protectedAsset.data.every(byte => byte === 0)).toBe(true);
      expect(protectedAsset.preview?.data.every(byte => byte === 0)).toBe(true);
      const ordinary = viewer.getState().presentation!.media[path];
      viewer.destroy();
      expect(new TextDecoder().decode(ordinary.data.subarray(40, 44))).toBe(' EMF');
    } finally {
      viewer.destroy();
      container.remove();
    }
  });

  it('keeps rapid navigation relative to the target while scrolling, then lets manual scrolling take over', () => {
    const container = document.createElement('div'); document.body.append(container);
    const viewer = createViewer(container, { fit: 'none' });
    const internal = viewer as unknown as {
      applyPresentation(presentation: ParsedPresentation): void;
      syncCurrentSlideToViewport(): void;
    };
    internal.applyPresentation(createPresentationWithSlideCount(4));
    const area = container.querySelector('.pptxv-scroll-area') as HTMLDivElement;
    area.getBoundingClientRect = () => createRect({ top: 20, bottom: 380, height: 360 });
    let visibleSlide = 0;
    [...container.querySelectorAll('.pptxv-slide-shell')].forEach((shell, index) => {
      shell.getBoundingClientRect = () => {
        const top = 20 + (index - visibleSlide) * 400;
        return createRect({ top, bottom: top + 360, height: 360 });
      };
    });
    viewer.next();
    internal.syncCurrentSlideToViewport();
    expect(viewer.getState().currentSlide).toBe(1);
    viewer.next();
    visibleSlide = 1; internal.syncCurrentSlideToViewport();
    expect(viewer.getState().currentSlide).toBe(2);
    expect(container.querySelector('.pptxv-slide-shell[data-slide-index="1"] .pptxv-slide-stage')).toBeTruthy();
    expect(container.querySelector('.pptxv-slide-shell[data-slide-index="2"] .pptxv-slide-stage')).toBeTruthy();
    area.dispatchEvent(new Event('wheel'));
    internal.syncCurrentSlideToViewport();
    expect(viewer.getState().currentSlide).toBe(1);
    viewer.destroy(); container.remove();
  });

  it('mounts the first slide and then every visible short slide without offscreen pre-rendering', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const viewer = createViewer(container, { fit: 'none', virtual: true });
    const internal = viewer as unknown as {
      applyPresentation(presentation: ParsedPresentation): void;
      syncCurrentSlideToViewport(): void;
    };
    internal.applyPresentation(createPresentationWithSlideCount(8));
    expect(container.querySelectorAll('.pptxv-slide-stage')).toHaveLength(1);
    const area = container.querySelector('.pptxv-scroll-area') as HTMLDivElement;
    area.getBoundingClientRect = () => createRect({ top: 20, bottom: 380, height: 360 });
    const shells = [...container.querySelectorAll('.pptxv-slide-shell')] as HTMLDivElement[];
    shells.forEach((shell, index) => {
      const top = 20 + index * 120;
      shell.getBoundingClientRect = () => createRect({ top, bottom: top + 100, height: 100 });
    });
    internal.syncCurrentSlideToViewport();
    expect(container.querySelectorAll('.pptxv-slide-stage')).toHaveLength(3);
    expect(shells[3].querySelector('.pptxv-slide-stage')).toBeNull();
    viewer.goToSlide(7);
    expect(shells[7].querySelector('.pptxv-slide-stage')).toBeTruthy();
    expect(shells[0].querySelector('.pptxv-slide-stage')).toBeTruthy();
    internal.syncCurrentSlideToViewport();
    expect(shells[7].querySelector('.pptxv-slide-stage')).toBeTruthy();
    viewer.destroy();
    container.remove();
  });

  it('reuses mounted slide DOM when the scale changes', async () => {
    const bytes = await readFixture('fixtures-text-theme.pptx');
    const container = document.createElement('div');
    document.body.appendChild(container);

    const viewer = createViewer(container, {
      fit: 'none',
      initialScale: 1
    });

    await viewer.preview(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

    const stageBefore = container.querySelector('.pptxv-slide-stage');
    const slideBefore = container.querySelector('.pptxv-slide');

    expect(stageBefore).toBeTruthy();
    expect(slideBefore).toBeTruthy();

    viewer.setScale(1.45);

    expect(container.querySelector('.pptxv-slide-stage')).toBe(stageBefore);
    expect(container.querySelector('.pptxv-slide')).toBe(slideBefore);

    viewer.destroy();
    container.remove();
  });

  it('clears stale presentation state and renders an error placeholder on failure', async () => {
    const bytes = await readFixture('fixtures-text-theme.pptx');
    const container = document.createElement('div');
    document.body.appendChild(container);

    const viewer = createViewer(container, {
      fit: 'none'
    });

    await viewer.preview(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    await viewer.preview(42 as unknown as ArrayBuffer);

    const state = viewer.getState();
    expect(state.presentation).toBeNull();
    expect(state.slideCount).toBe(0);
    expect(state.error).toContain('Unsupported PPTX source type');
    expect(container.textContent).toContain('Unable to load presentation');

    viewer.destroy();
    container.remove();
  });

  it('renders an explicit empty state for presentations with no slides', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const viewer = createViewer(container, {
      fit: 'none'
    });

    (viewer as unknown as { applyPresentation(presentation: ParsedPresentation): void }).applyPresentation(
      createPresentationWithSlideCount(0)
    );

    expect(viewer.getState().slideCount).toBe(0);
    expect(container.querySelector('.pptxv-loading--empty')?.textContent).toBe('No slides in presentation.');
    expect(container.querySelector('.pptxv-slide-shell')).toBeNull();

    viewer.destroy();
    container.remove();
  });

  it('recalculates fit scale when the current slide size changes', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const viewer = createViewer(container, {
      fit: 'width',
      minScale: 0.1,
      maxScale: 10
    });

    const scrollArea = container.querySelector('.pptxv-scroll-area');
    Object.defineProperties(scrollArea ?? {}, {
      clientWidth: {
        value: 400,
        configurable: true
      },
      clientHeight: {
        value: 300,
        configurable: true
      }
    });

    const scaleChanges: number[] = [];
    viewer.on('scalechange', (state) => {
      scaleChanges.push(state.scale);
    });

    (viewer as unknown as { applyPresentation(presentation: ParsedPresentation): void }).applyPresentation(
      createPresentationWithMixedSlideSizes()
    );

    const initialScale = viewer.getState().scale;
    viewer.goToSlide(1);

    expect(viewer.getState().currentSlide).toBe(1);
    expect(viewer.getState().scale).toBeLessThan(initialScale);
    expect(scaleChanges.at(-1)).toBe(viewer.getState().scale);

    viewer.destroy();
    container.remove();
  });

  it('aborts stale URL previews when a newer request starts', async () => {
    const bytes = await readFixture('fixtures-text-theme.pptx');
    const container = document.createElement('div');
    document.body.appendChild(container);

    let firstSignal: AbortSignal | undefined;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        firstSignal = init?.signal;
        return new Promise((_, reject) => {
          firstSignal?.addEventListener(
            'abort',
            () => {
              reject(createAbortError());
            },
            { once: true }
          );
        });
      })
      .mockResolvedValueOnce(new Response(new Uint8Array(bytes)));

    Object.defineProperty(globalThis, 'fetch', {
      value: fetchMock,
      configurable: true
    });

    const viewer = createViewer(container, {
      fit: 'none'
    });
    const errors: Error[] = [];
    viewer.on('error', (error) => {
      errors.push(error);
    });

    const firstPreview = viewer.preview('/first.pptx');
    const secondPreview = viewer.preview('/second.pptx');

    await secondPreview;
    await firstPreview.catch(() => undefined);

    expect(firstSignal?.aborted).toBe(true);
    expect(errors).toHaveLength(0);
    expect(viewer.getState().presentation?.slides).toHaveLength(1);

    viewer.destroy();
    container.remove();
  });

  it('tracks the visible slide when the page scrolls instead of the inner scroll area', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const viewer = createViewer(container, {
      fit: 'none',
      virtual: true
    });

    (viewer as unknown as { applyPresentation(presentation: ParsedPresentation): void }).applyPresentation(
      createPresentationWithSlideCount(8)
    );

    Object.defineProperty(window, 'innerHeight', {
      value: 420,
      configurable: true
    });

    const scrollArea = container.querySelector('.pptxv-scroll-area') as HTMLDivElement | null;
    const shells = [...container.querySelectorAll('.pptxv-slide-shell')] as HTMLDivElement[];
    expect(scrollArea).toBeTruthy();
    expect(shells).toHaveLength(8);

    scrollArea!.getBoundingClientRect = () => createRect({ top: 20, bottom: 380, height: 360 });
    shells.forEach((shell, index) => {
      const top = -420 + index * 120;
      shell.getBoundingClientRect = () => createRect({ top, bottom: top + 100, height: 100 });
    });

    (viewer as unknown as { syncCurrentSlideToViewport(): void }).syncCurrentSlideToViewport();

    expect(viewer.getState().currentSlide).toBe(5);
    expect(container.querySelector('.pptxv-slide-shell[data-slide-index="5"] .pptxv-slide-stage')).toBeTruthy();
    expect(container.querySelector('.pptxv-slide-shell[data-slide-index="2"] .pptxv-slide-stage')).toBeNull();

    viewer.destroy();
    container.remove();
  });

  it('navigates to the linked slide when an internal slide link is clicked', async () => {
    const bytes = await readFixture('../../apps/demo/public/samples/sample-deck.pptx');
    const container = document.createElement('div');
    document.body.appendChild(container);

    const viewer = createViewer(container, {
      fit: 'none'
    });

    await viewer.preview(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

    const link = container.querySelector('[data-slide-index="2"]') as HTMLAnchorElement | null;
    expect(link).toBeTruthy();

    link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(viewer.getState().currentSlide).toBe(2);

    viewer.destroy();
    container.remove();
  });

  it('tracks a viewport deep in a long presentation without measuring every slide', () => {
    const container = document.createElement('div'); document.body.append(container);
    const viewer = createViewer(container, { fit: 'none' });
    const internal = viewer as unknown as { applyPresentation(p: ParsedPresentation): void; findTrackedSlideIndex(): number | null };
    internal.applyPresentation(createPresentationWithSlideCount(1024));
    const area = container.querySelector('.pptxv-scroll-area') as HTMLDivElement;
    area.getBoundingClientRect = () => createRect({ top: 20, bottom: 380, height: 360 });
    const shells = [...container.querySelectorAll('.pptxv-slide-shell')];
    let reads = 0;
    shells.forEach((shell, index) => {
      shell.getBoundingClientRect = () => {
        reads++;
        const top = (index - 750) * 120 + 100;
        return createRect({ top, bottom: top + 100, height: 100 });
      };
    });
    expect(internal.findTrackedSlideIndex()).toBe(750);
    expect(reads).toBeLessThan(30);
    viewer.destroy(); container.remove();
  });

  it('navigates with PowerPoint action links', async () => {
    const bytes = await readFixture('../../apps/demo/public/samples/sample-deck.pptx');
    const container = document.createElement('div');
    document.body.appendChild(container);

    const viewer = createViewer(container, {
      fit: 'none'
    });

    await viewer.preview(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    viewer.goToSlide(2);

    const link = container.querySelector('[data-slide-action="first"]') as HTMLAnchorElement | null;
    expect(link).toBeTruthy();

    link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(viewer.getState().currentSlide).toBe(0);

    viewer.destroy();
    container.remove();
  });

  it('returns to the last viewed slide when the action link is clicked', async () => {
    const bytes = await readFixture('../../apps/demo/public/samples/sample-deck.pptx');
    const container = document.createElement('div');
    document.body.appendChild(container);

    const viewer = createViewer(container, {
      fit: 'none'
    });

    await viewer.preview(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

    const jumpLink = container.querySelector('[data-slide-index="2"]') as HTMLAnchorElement | null;
    expect(jumpLink).toBeTruthy();

    jumpLink?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(viewer.getState().currentSlide).toBe(2);

    const lastViewedLink = container.querySelector('[data-slide-action="lastViewed"]') as HTMLAnchorElement | null;
    expect(lastViewedLink).toBeTruthy();
    lastViewedLink?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(viewer.getState().currentSlide).toBe(0);

    viewer.destroy();
    container.remove();
  });

  it('navigates to the linked slide when an image link is clicked', async () => {
    const bytes = await readFixture('../../apps/demo/public/samples/sample-deck.pptx');
    const container = document.createElement('div');
    document.body.appendChild(container);

    const viewer = createViewer(container, {
      fit: 'none'
    });

    await viewer.preview(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    viewer.goToSlide(1);

    const link = container.querySelector('.pptxv-item--image .pptxv-item-link[data-slide-index="2"]') as HTMLAnchorElement | null;
    expect(link).toBeTruthy();

    link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(viewer.getState().currentSlide).toBe(2);

    viewer.destroy();
    container.remove();
  });

  it('does not intercept item-level external link clicks', async () => {
    const bytes = await readFixture('../../apps/demo/public/samples/sample-deck.pptx');
    const container = document.createElement('div');
    document.body.appendChild(container);

    const viewer = createViewer(container, {
      fit: 'none'
    });

    await viewer.preview(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    viewer.goToSlide(1);

    const link = container.querySelector(
      '.pptxv-slide-shell[data-slide-index="1"] .pptxv-item--shape .pptxv-item-link[href="https://example.com/pptx-previewer/grouped-media"]'
    ) as HTMLAnchorElement | null;
    expect(link).toBeTruthy();

    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    const dispatchResult = link?.dispatchEvent(clickEvent);

    expect(dispatchResult).toBe(true);
    expect(clickEvent.defaultPrevented).toBe(false);
    expect(viewer.getState().currentSlide).toBe(1);

    viewer.destroy();
    container.remove();
  });
});

function createPresentationWithMixedSlideSizes(): ParsedPresentation {
  return {
    size: {
      width: 100,
      height: 100
    },
    theme: {
      colors: {},
      fonts: {}
    },
    slides: [
      {
        id: 'slide-1',
        index: 0,
        title: 'Small slide',
        background: {
          type: 'solid',
          color: '#FFFFFF'
        },
        width: 100,
        height: 100,
        items: [],
        warnings: []
      },
      {
        id: 'slide-2',
        index: 1,
        title: 'Large slide',
        background: {
          type: 'solid',
          color: '#FFFFFF'
        },
        width: 200,
        height: 100,
        items: [],
        warnings: []
      }
    ],
    media: {},
    warnings: []
  };
}

function createPresentationWithSlideCount(count: number): ParsedPresentation {
  return {
    size: {
      width: 100,
      height: 100
    },
    theme: {
      colors: {},
      fonts: {}
    },
    slides: Array.from({ length: count }, (_, index) => ({
      id: `slide-${index + 1}`,
      index,
      title: `Slide ${index + 1}`,
      background: {
        type: 'solid' as const,
        color: '#FFFFFF'
      },
      width: 100,
      height: 100,
      items: [],
      warnings: []
    })),
    media: {},
    warnings: []
  };
}

function createRect({
  top,
  bottom,
  height
}: {
  top: number;
  bottom: number;
  height: number;
}): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    bottom,
    left: 0,
    right: 100,
    width: 100,
    height,
    toJSON: () => ({})
  } as DOMRect;
}

function createAbortError(): Error {
  try {
    return new DOMException('The operation was aborted.', 'AbortError');
  } catch {
    const error = new Error('The operation was aborted.');
    error.name = 'AbortError';
    return error;
  }
}
