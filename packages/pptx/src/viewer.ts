import type {
  FitMode,
  ParsedPresentation,
  SlideCommentAnchor,
  ViewerEventMap,
  ViewerEventName,
  ViewerInstance,
  ViewerOptions,
  ViewerState
} from '@filens/core/presentation-support';
import {
  bindPreviewTouchGestures, clamp, collectSlideFontReferences, fontFamilyKey, MediaRegistry, observeHostFontLoads, renderEmbeddedTexMath, throwIfAborted
} from '@filens/core/presentation-support';
import { preparePptxEmbeddedFonts } from './embedded-fonts';
import { commentAnchors, slidesWithCommentSources } from './comment-references';
import type { PptxArchiveOptions } from './parser/archive';
import { readPptxPresentation, type SlideMediaReader } from './parser/load-pptx';
import type { CommentLocation } from './render/comment-location';
import { renderSlideToElement, translateOleItem, type RenderSlideOptions } from './render/dom';
import { SlideSoundPlayer } from './render/slide-sound';
import { SlideMediaCache } from './slide-media-cache';
import { clearSensitiveMedia } from './sensitive-media';

type CommentLocationModule = typeof import('./render/comment-location');
type SlideCommentsModule = typeof import('./render/slide-comments');
type SlideTransitionModule = typeof import('./render/slide-transition');
type SlideAnimationsModule = typeof import('./render/slide-animations');
type SlideAnimationPlayerInstance = InstanceType<SlideAnimationsModule['SlideAnimationPlayer']>;

let cachedCommentLocation: CommentLocationModule | undefined;
let cachedSlideComments: SlideCommentsModule | undefined;
let cachedSlideTransition: SlideTransitionModule | undefined;
let cachedSlideAnimations: SlideAnimationsModule | undefined;

type ListenerMap = {
  [K in ViewerEventName]: Set<(payload: ViewerEventMap[K]) => void>;
};

interface SlidePanel {
  details: HTMLDetailsElement;
  summary: HTMLElement;
  body: HTMLDivElement;
  label: string;
}

export class PptxViewer implements ViewerInstance {
  private readonly options: Required<ViewerOptions>;
  private readonly root: HTMLDivElement;
  private readonly scrollArea: HTMLDivElement;
  private readonly speakerNotes: SlidePanel;
  private readonly comments: SlidePanel;
  private animation?: SlideAnimationPlayerInstance;
  private readonly animationControlsSlot: HTMLDivElement;
  private readonly sound: SlideSoundPlayer;
  private readonly timingControls: HTMLDivElement;
  private readonly timingButton: HTMLButtonElement;
  private timedSlides: number[] = [];
  private timedPlayback = false;
  private timedUpdateQueued = false;
  private timedAdvance?: number;
  private unbindTouch = () => {};
  private readonly unbindHostFonts: () => void;
  private readonly listeners: ListenerMap = {
    rendered: new Set(),
    error: new Set(),
    slidechange: new Set(),
    scalechange: new Set(),
    warnings: new Set()
  };

  private resizeObserver?: ResizeObserver;
  private shells: HTMLDivElement[] = [];
  private mountedSlides = new Set<number>();
  private mountedStages = new Map<number, HTMLDivElement>();
  private slideRoots = new Map<number, HTMLElement>();
  private readonly loadingSlides = new Map<number, { ready: Promise<void>; controller: AbortController }>();
  private readSlideMedia?: SlideMediaReader;
  private slideMediaCache?: SlideMediaCache;
  private requestToken = 0;
  private fallbackScrollRaf = 0;
  private activeAbortController: AbortController | null = null;
  private releasePresentationResources?: () => void;
  private mediaRegistry: MediaRegistry | null = null;
  private presentation: ParsedPresentation | null = null;
  private lastViewedSlide: number | null = null;
  private navigationSourceSlide: number | null = null;
  private navigationTargetSlide: number | null = null;
  private navigationSettleTimer = 0;
  private stopSlideTransition?: () => void;
  private pendingSlideTransition?: () => void;
  private releaseTransitionMedia?: () => void;
  private pendingFontRefresh = false;
  private locatedComment?: { anchor: SlideCommentAnchor; location: CommentLocation };
  private commentHighlight?: HTMLElement;
  private commentSource?: {
    refresh: () => void;
    close: () => void;
  };
  private openAttachment?: RenderSlideOptions['openAttachment'];

  private state: ViewerState = {
    loading: false,
    error: null,
    currentSlide: 0,
    slideCount: 0,
    scale: 1,
    fit: 'contain',
    warnings: [],
    presentation: null,
    mediaRegistry: null
  };

  constructor(private readonly container: HTMLElement, options: ViewerOptions = {}, observeHostFonts = true) {
    this.options = {
      width: options.width ?? 0,
      height: options.height ?? 0,
      fit: options.fit ?? 'contain',
      initialScale: options.initialScale ?? 1,
      minScale: options.minScale ?? 0.4,
      maxScale: options.maxScale ?? 4,
      virtual: options.virtual ?? true,
      translate: options.translate ?? (message => message)
    };
    this.state.fit = this.options.fit;
    this.state.scale = clamp(this.options.initialScale, this.options.minScale, this.options.maxScale);

    this.root = document.createElement('div');
    this.root.className = 'pptxv-viewer';
    if (this.options.width) {
      this.root.style.width = `${this.options.width}px`;
    }
    if (this.options.height) {
      this.root.style.height = `${this.options.height}px`;
    }

    this.scrollArea = document.createElement('div');
    this.scrollArea.className = 'pptxv-scroll-area';
    const doc = this.root.ownerDocument;
    this.timingControls = doc.createElement('div');
    this.timingControls.className = 'pptxv-timing-controls';
    this.timingControls.hidden = true;
    this.timingButton = doc.createElement('button');
    this.timingButton.type = 'button';
    this.timingButton.setAttribute('aria-pressed', 'false');
    this.timingButton.addEventListener('click', this.toggleTimedPlayback);
    this.timingControls.append(this.timingButton);
    this.speakerNotes = this.createSlidePanel('pptxv-speaker-notes', 'Speaker notes');
    this.comments = this.createSlidePanel('pptxv-slide-comments', 'Comments');
    this.sound = new SlideSoundPlayer(doc, id => this.presentation?.media[id]?.data, () => {
      if (this.sound.animationPlaying) this.clearTimedAdvance();
      this.queueTimedUpdate();
    });
    this.animationControlsSlot = doc.createElement('div');
    this.animationControlsSlot.hidden = true;
    this.root.append(this.scrollArea, this.animationControlsSlot, this.timingControls, this.speakerNotes.details, this.comments.details);
    this.root.addEventListener('click', this.handleSlideClick);
    this.root.addEventListener('keydown', this.handleTimedKeydown);
    this.refreshTranslations();

    this.container.innerHTML = '';
    this.container.appendChild(this.root);

    this.bindResizeObserver();
    this.unbindHostFonts = observeHostFonts ? observeHostFontLoads(container.ownerDocument.fonts, families => {
      if (!this.presentation) return;
      const loaded = new Set(families);
      if (collectSlideFontReferences(slidesWithCommentSources(this.presentation)).some(ref => loaded.has(fontFamilyKey(ref.fontFamily)))) this.refreshFonts();
    }) : () => {};
  }

  async preview(source: Parameters<ViewerInstance['preview']>[0], signal?: AbortSignal,
    zipEntries?: PptxArchiveOptions['zipEntries'], openAttachment?: RenderSlideOptions['openAttachment'], sensitive = false): Promise<void> {
    this.unbindTouch();
    const token = ++this.requestToken;
    this.activeAbortController?.abort();
    const controller = this.activeAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (signal && controller) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', () => controller.abort(), { once: true, signal: controller.signal });
    }
    this.beginLoadingState();
    this.openAttachment = openAttachment;
    this.renderLoadingState();

    try {
      const sourceBytes = source instanceof Uint8Array ? source.byteLength
        : source instanceof ArrayBuffer ? source.byteLength
        : typeof Blob !== 'undefined' && source instanceof Blob ? source.size
        : 0;
      const { presentation, embeddedFonts, readSlideMedia, releaseSource } = await readPptxPresentation(source, {
        signal: controller?.signal,
        zipEntries,
        sensitive,
        deferSlideMedia: (Boolean(zipEntries) || sensitive || sourceBytes > 2 * 1024 * 1024) && this.options.virtual
      });
      const release = () => {
        releaseSource?.();
        for (const asset of Object.values(presentation.media)) clearSensitiveMedia(asset);
      };
      if (token !== this.requestToken) { release(); return; }
      this.releasePresentationResources = release;
      throwIfAborted(controller?.signal);
      const loadFonts = preparePptxEmbeddedFonts(presentation, embeddedFonts, this.container.ownerDocument, controller?.signal);
      const preload: Promise<unknown>[] = [];
      if (!this.animation && presentation.slides.some(slide => slide.animations?.length)) {
        preload.push(this.ensureAnimationPlayer());
      }
      if ((!cachedSlideComments || !cachedCommentLocation) && presentation.slides.some(slide => slide.comments?.length)) {
        preload.push(
          import('./render/slide-comments').then(m => { cachedSlideComments = m; }),
          import('./render/comment-location').then(m => { cachedCommentLocation = m; })
        );
      }
      if (!cachedSlideTransition && presentation.slides.some(slide => slide.transition)) {
        preload.push(import('./render/slide-transition').then(m => { cachedSlideTransition = m; }));
      }
      if (preload.length) {
        await Promise.all(preload);
        if (token !== this.requestToken) { release(); return; }
        throwIfAborted(controller?.signal);
      }
      this.readSlideMedia = readSlideMedia;
      this.applyPresentation(presentation);
      if (loadFonts) void loadFonts().then(loaded => {
        if (token !== this.requestToken || controller?.signal.aborted) return;
        if (loaded) this.refreshFonts();
        else this.emit('rendered', this.getState());
      });
    } catch (error) {
      if (token !== this.requestToken) {
        return;
      }
      controller?.abort();
      this.releaseMedia();
      if (isAbortError(error)) {
        this.state.loading = false;
        this.clearRenderedSlides();
        return;
      }
      const normalizedError = error instanceof Error ? error : new Error(String(error));
      this.state.loading = false;
      this.state.error = normalizedError.message;
      this.renderErrorState(normalizedError.message);
      this.emit('error', normalizedError);
    }
  }

  destroy(): void {
    this.unbindTouch();
    this.unbindHostFonts();
    this.requestToken += 1;
    this.activeAbortController?.abort();
    this.activeAbortController = null;
    this.resizeObserver?.disconnect();
    this.releaseMedia();
    this.root.removeEventListener('click', this.handleSlideClick);
    this.root.removeEventListener('keydown', this.handleTimedKeydown);
    this.timingButton.removeEventListener('click', this.toggleTimedPlayback);
    for (const panel of [this.speakerNotes, this.comments]) {
      panel.details.removeEventListener('toggle', this.handleSlidePanelToggle);
      panel.details.removeEventListener('keydown', this.handleSlidePanelKeydown);
    }
    this.resetSlidePanels();
    this.clearRenderedSlides();
    this.container.innerHTML = '';
    this.presentation = null;
    this.readSlideMedia = undefined;
    this.slideMediaCache = undefined;
    this.openAttachment = undefined;
    this.mediaRegistry = null;
    this.state.presentation = null;
    this.state.mediaRegistry = null;
    this.state.loading = false;
    this.state.error = null;
    this.state.slideCount = 0;
    this.state.currentSlide = 0;
    this.state.warnings = [];
    this.lastViewedSlide = null;
    this.navigationSourceSlide = null;
    this.clearNavigationSettleTimer();
  }

  setScale(scale: number): void {
    const nextScale = clamp(scale, this.options.minScale, this.options.maxScale);
    const shouldEmit = this.state.fit !== 'none' || nextScale !== this.state.scale;
    if (nextScale !== this.state.scale) this.clearSlideTransition();
    this.state.fit = 'none';
    this.state.scale = nextScale;
    if (!shouldEmit) {
      return;
    }
    this.layoutSlides();
    this.emit('scalechange', this.getState());
  }

  fit(mode?: FitMode): void {
    const nextFit = mode ?? this.state.fit;
    const fitChanged = nextFit !== this.state.fit;
    this.state.fit = nextFit;
    this.applyFitScale();
    if (!fitChanged && !this.presentation) {
      return;
    }
    this.layoutSlides();
    this.emit('scalechange', this.getState());
  }

  goToSlide(index: number): void {
    const normalized = clamp(index, 0, Math.max(this.shells.length - 1, 0));
    const shell = this.shells[normalized];
    if (!shell) {
      return;
    }

    const presentation = this.presentation;
    const previous = this.state.currentSlide;
    const previousReady = this.slideRoots.has(previous);
    const transition = normalized !== previous ? cachedSlideTransition?.playableSlideTransition(presentation?.slides[normalized]?.transition) : undefined;
    const preferred = getPreferredScrollBehavior();
    const timed = this.timedPlayback;
    const behavior = transition || timed ? 'instant' : preferred;
    this.beginProgrammaticNavigation(behavior);
    const animate = transition && preferred !== 'instant' && previousReady
      && (transition.effect !== 'cut' || transition.throughBlack) && transition.durationMs !== 0 ? transition : undefined;
    const releaseMedia = animate && presentation ? this.slideMediaCache?.hold(presentation.slides[previous]) : undefined;
    this.navigationTargetSlide = normalized;
    const scroll = () => shell.scrollIntoView({ behavior, block: 'start' });
    if (timed && normalized !== previous) {
      const focused = this.root.ownerDocument.activeElement;
      if (this.animation?.controls.contains(focused) || this.slideRoots.get(previous)?.contains(focused)) {
        this.timingButton.focus({ preventScroll: true });
      }
    }
    if (!timed) scroll();
    this.setCurrentSlide(normalized);
    // Slide-specific controls can change the viewport height during timed navigation.
    if (timed) scroll();
    const stage = this.mountedStages.get(normalized);
    const loading = this.loadingSlides.get(normalized)?.ready;
    if (normalized !== previous && presentation === this.presentation && this.state.currentSlide === normalized) {
      this.sound.playTransition(presentation?.slides[normalized]?.transition?.sound, loading);
    }
    if (!animate || !presentation || this.presentation !== presentation || this.state.currentSlide !== normalized || !stage) {
      releaseMedia?.();
      return;
    }
    this.releaseTransitionMedia = releaseMedia;
    const play = () => {
      const incoming = this.slideRoots.get(normalized);
      if (this.state.currentSlide !== normalized || this.mountedStages.get(normalized) !== stage || !this.mediaRegistry
        || !incoming || typeof incoming.animate !== 'function') {
        this.releaseSlideTransition();
        return;
      }
      const outgoing = renderSlideToElement(presentation.slides[previous], presentation, {
        mediaRegistry: this.mediaRegistry, thumbnail: true, translate: this.options.translate
      });
      outgoing.style.transform = incoming.style.transform;
      outgoing.style.transformOrigin = 'top left';
      this.stopSlideTransition = cachedSlideTransition?.playSlideTransition(stage, incoming, outgoing, animate, this.releaseSlideTransition);
    };
    if (loading) {
      this.pendingSlideTransition = play;
      void loading.then(() => {
        if (this.pendingSlideTransition !== play) return;
        this.pendingSlideTransition = undefined;
        play();
        if (!this.stopSlideTransition) this.flushFontRefresh();
      });
    } else play();
  }

  next(): void {
    if (this.timedPlayback) {
      if (!this.animation?.playSlideShowStep(true)) this.advanceTimedSlide();
      return;
    }
    this.goToSlide(this.state.currentSlide + 1);
  }

  prev(): void {
    if (this.timedPlayback) {
      const position = this.timedSlides.indexOf(this.state.currentSlide);
      if (position > 0) this.goToSlide(this.timedSlides[position - 1]);
      return;
    }
    this.goToSlide(this.state.currentSlide - 1);
  }

  private readonly toggleTimedPlayback = () => {
    if (this.timedPlayback) {
      this.stopTimedPlayback();
      return;
    }
    const presentation = this.presentation;
    if (!presentation || this.timingControls.hidden) return;
    this.timedPlayback = true;
    this.timingButton.setAttribute('aria-pressed', 'true');
    if (this.timedSlides.some(index => {
      const { transition, animations } = presentation.slides[index];
      return (transition?.sound && 'mediaId' in transition.sound) || animations?.some(step => step.sounds?.length);
    })) this.sound.unlock();
    if (presentation.slideShow?.showAnimation === false) this.animation?.select();
    if (!this.timedSlides.includes(this.state.currentSlide)) this.goToSlide(this.timedSlides[0]);
    this.queueTimedUpdate();
  };

  private readonly handleTimedKeydown = (event: KeyboardEvent) => {
    if (!this.timedPlayback || event.defaultPrevented || event.key !== 'Escape') return;
    this.stopTimedPlayback();
    event.preventDefault();
  };

  private stopTimedPlayback(): void {
    if (!this.timedPlayback) return;
    this.timedPlayback = false;
    this.timingButton.setAttribute('aria-pressed', 'false');
    this.clearTimedAdvance();
    if (this.presentation?.slideShow?.showAnimation === false) {
      this.animation?.select(this.presentation.slides[this.state.currentSlide]);
      this.animation?.paint();
    }
  }

  private clearTimedAdvance(): void {
    if (this.timedAdvance === undefined) return;
    window.clearTimeout(this.timedAdvance);
    this.timedAdvance = undefined;
  }

  private queueTimedUpdate(): void {
    if (!this.timedPlayback || this.timedUpdateQueued) return;
    this.timedUpdateQueued = true;
    queueMicrotask(() => {
      this.timedUpdateQueued = false;
      this.updateTimedPlayback();
    });
  }

  private updateTimedPlayback(): void {
    const index = this.state.currentSlide;
    if (!this.timedPlayback || this.timedAdvance !== undefined || this.pendingSlideTransition ||
      this.stopSlideTransition || !this.slideRoots.has(index) || this.animation?.playing) return;
    this.animation?.prepareSlideShow();
    if (this.animation?.playSlideShowStep(false) || this.animation?.hasPendingMain || this.sound.animationPlaying) return;
    const duration = this.presentation?.slides[index]?.transition?.advanceAfterMs;
    if (duration === undefined) return;
    // PPTX milliseconds are unsigned, while a browser timer accepts a signed 32-bit delay.
    const deadline = performance.now() + duration;
    const tick = () => {
      this.timedAdvance = undefined;
      if (!this.timedPlayback || this.state.currentSlide !== index) return;
      const remaining = deadline - performance.now();
      if (remaining > 0) this.timedAdvance = window.setTimeout(tick, Math.min(0x7fff_ffff, Math.ceil(remaining)));
      else this.advanceTimedSlide();
    };
    this.timedAdvance = window.setTimeout(tick, Math.min(0x7fff_ffff, duration));
  }

  private advanceTimedSlide(): void {
    const index = this.state.currentSlide;
    const presentation = this.presentation;
    const next = this.timedSlides[this.timedSlides.indexOf(index) + 1] ??
      (presentation?.slideShow?.loop ? this.timedSlides[0] : undefined);
    if (next === undefined) this.stopTimedPlayback();
    else if (next !== index) this.goToSlide(next);
    else if (presentation?.slideShow?.showAnimation !== false && presentation?.slides[index].animations?.length) {
      this.clearTimedAdvance();
      this.animation?.select(presentation.slides[index]);
      this.queueTimedUpdate();
    }
  }

  getState(): ViewerState {
    return {
      ...this.state,
      presentation: this.presentation,
      mediaRegistry: this.mediaRegistry
    };
  }

  refreshTranslations(): void {
    this.animation?.syncControls();
    this.timingButton.textContent = this.options.translate('Timed playback');
    for (const panel of [this.speakerNotes, this.comments]) {
      const label = this.options.translate(panel.label);
      panel.summary.textContent = label;
      panel.body.setAttribute('aria-label', label);
    }
    this.syncSlidePanels();
    this.commentSource?.refresh();
    for (const item of this.root.querySelectorAll<HTMLElement>('.pptxv-item--ole')) translateOleItem(item, this.options.translate);
  }

  on<T extends ViewerEventName>(event: T, handler: (payload: ViewerEventMap[T]) => void): () => void {
    this.listeners[event].add(handler as never);
    return () => {
      this.listeners[event].delete(handler as never);
    };
  }

  private async ensureAnimationPlayer(): Promise<SlideAnimationPlayerInstance> {
    if (this.animation) return this.animation;
    cachedSlideAnimations ??= await import('./render/slide-animations');
    if (this.animation) return this.animation;
    const player = new cachedSlideAnimations.SlideAnimationPlayer(
      this.root.ownerDocument,
      () => this.slideRoots.get(this.state.currentSlide),
      this.options.translate,
      () => {
        this.clearSlideTransition();
        this.clearTimedAdvance();
        this.queueTimedUpdate();
      },
      () => {
        this.flushFontRefresh();
        this.queueTimedUpdate();
      },
      this.sound,
      () => this.stopTimedPlayback()
    );
    this.animation = player;
    this.animationControlsSlot.replaceWith(player.controls);
    return player;
  }

  private emit<T extends ViewerEventName>(event: T, payload: ViewerEventMap[T]): void {
    for (const handler of this.listeners[event]) {
      handler(payload as never);
    }
  }

  private applyPresentation(presentation: ParsedPresentation): void {
    this.mediaRegistry?.destroy();
    this.presentation = presentation;
    this.lastViewedSlide = null;
    this.mediaRegistry = new MediaRegistry(presentation);
    this.state.loading = false;
    this.state.error = null;
    this.state.presentation = presentation;
    this.state.mediaRegistry = this.mediaRegistry;
    this.state.slideCount = presentation.slides.length;
    this.state.currentSlide = 0;
    this.state.warnings = presentation.warnings;
    const hasNotes = presentation.slides.some(slide => slide.speakerNotes);
    const hasComments = presentation.slides.some(slide => slide.comments?.length);
    const hasAnimations = presentation.slides.some(slide => slide.animations?.length);
    const range = presentation.slideShow?.range;
    this.timedSlides = presentation.slides.flatMap((slide, index) => !slide.hiddenInSlideShow &&
      (!range || (index >= range.start - 1 && index < range.end)) ? [index] : []);
    this.timingControls.hidden = presentation.slideShow?.useTimings === false ||
      !this.timedSlides.some(index => presentation.slides[index].transition?.advanceAfterMs !== undefined);
    this.speakerNotes.details.hidden = !hasNotes;
    this.comments.details.hidden = !hasComments;
    this.root.classList.toggle('pptxv-viewer--slide-panels', hasNotes || hasComments || hasAnimations || !this.timingControls.hidden);
    this.animation?.select(presentation.slides[0]);

    // Measuring the viewport should not lay out stale slides/loading text.
    this.clearRenderedSlides();
    if (this.readSlideMedia) this.slideMediaCache = new SlideMediaCache(presentation, this.mediaRegistry);
    if (this.state.fit !== 'none') {
      this.applyFitScale();
    } else {
      this.state.scale = clamp(this.state.scale, this.options.minScale, this.options.maxScale);
    }

    this.scrollArea.scrollTop = 0;
    this.renderSlideShells();
    this.unbindTouch = bindPreviewTouchGestures(this.scrollArea, {
      getScale: () => this.state.scale,
      setScale: scale => this.setScale(scale),
      enabled: () => !this.state.loading && !!this.presentation,
      minScale: this.options.minScale,
      maxScale: this.options.maxScale
    });
    this.emit('warnings', presentation.warnings);
    this.emit('rendered', this.getState());
  }

  private renderLoadingState(): void {
    this.clearRenderedSlides();
    const loading = document.createElement('div');
    loading.className = 'pptxv-loading';
    loading.textContent = 'Loading presentation...';
    this.scrollArea.appendChild(loading);
  }

  private renderErrorState(message: string): void {
    this.clearRenderedSlides();
    const error = document.createElement('div');
    error.className = 'pptxv-loading pptxv-loading--error';
    error.textContent = `Unable to load presentation: ${message}`;
    this.scrollArea.appendChild(error);
  }

  private createSlidePanel(className: string, label: string): SlidePanel {
    const doc = this.container.ownerDocument;
    const details = doc.createElement('details');
    details.className = `pptxv-slide-panel ${className}`;
    details.hidden = true;
    const summary = doc.createElement('summary');
    const body = doc.createElement('div');
    body.className = `pptxv-slide-panel-body ${className}-text`;
    body.tabIndex = 0;
    body.dir = 'auto';
    body.setAttribute('role', 'region');
    details.append(summary, body);
    details.addEventListener('toggle', this.handleSlidePanelToggle);
    details.addEventListener('keydown', this.handleSlidePanelKeydown);
    return { details, summary, body, label };
  }

  private syncSlidePanels(): void {
    const { presentation } = this;
    const index = this.state.currentSlide;
    const slide = presentation?.slides[index];
    const text = !this.speakerNotes.details.open || !slide ? ''
      : slide.speakerNotes ?? this.options.translate('No speaker notes on this slide.');
    if (this.speakerNotes.body.textContent !== text) {
      this.speakerNotes.body.textContent = text;
      this.speakerNotes.body.scrollTop = 0;
    }

    const body = this.comments.body;
    if (!this.comments.details.open || !slide || !presentation) {
      this.clearCommentLocation();
      body.replaceChildren();
    } else if (slide.comments?.length && cachedSlideComments && cachedCommentLocation) {
      const scrollTop = body.scrollTop;
      const { resolveCommentLocation } = cachedCommentLocation;
      body.replaceChildren(cachedSlideComments.renderSlideComments(body.ownerDocument, slide.comments, this.options.translate, comment =>
        commentAnchors(comment).flatMap(anchor => {
          const location = resolveCommentLocation(presentation, index, anchor);
          if (!location) return [];
          const label = location.source
            ? anchor.layout ? 'Locate on slide layout' : 'Locate on slide master'
            : 'Locate on slide';
          return [{
            label, opensDialog: !!location.source, selected: this.locatedComment?.anchor === anchor,
            activate: button => {
              if (location.source) this.openCommentSource(location.source, location, label, button);
              else this.locateComment(anchor, location, button);
            }
          }];
        })
      ));
      body.scrollTop = scrollTop;
    } else {
      body.textContent = this.options.translate('No comments on this slide.');
    }
  }

  private resetSlidePanels(): void {
    this.clearCommentLocation();
    this.stopTimedPlayback();
    this.timedSlides = [];
    this.timingControls.hidden = true;
    this.animation?.select();
    for (const { details, body } of [this.speakerNotes, this.comments]) {
      details.open = false;
      details.hidden = true;
      body.replaceChildren();
    }
    this.root.classList.remove('pptxv-viewer--slide-panels');
  }

  private readonly handleSlidePanelKeydown = (event: KeyboardEvent) => {
    const panel = event.currentTarget === this.speakerNotes.details ? this.speakerNotes : this.comments;
    if (event.key !== 'Escape' || !panel.details.open) return;
    event.preventDefault();
    event.stopPropagation();
    panel.details.open = false;
    panel.summary.focus();
  };

  private readonly handleSlidePanelToggle = (event: Event) => {
    const panel = event.currentTarget as HTMLDetailsElement;
    if (event.target !== panel || !this.presentation || panel.hidden) return;
    if (panel.open) {
      const other = panel === this.speakerNotes.details ? this.comments.details : this.speakerNotes.details;
      other.open = false;
    }
    this.syncSlidePanels();
    const anchor = this.shells[this.state.currentSlide];
    const top = anchor?.getBoundingClientRect().top;
    const previousScale = this.state.scale;
    if (this.state.fit !== 'none') this.applyFitScale();
    if (this.state.scale !== previousScale) {
      this.layoutSlides();
      if (anchor && top !== undefined) {
        const scrollTop = this.scrollArea.scrollTop + anchor.getBoundingClientRect().top - top;
        if (this.scrollArea.scrollTo) this.scrollArea.scrollTo({ top: scrollTop, behavior: 'instant' });
        else this.scrollArea.scrollTop = scrollTop;
      }
      this.emit('scalechange', this.getState());
    } else {
      this.syncMountedSlides();
    }
  };

  private renderSlideShells(): void {
    this.clearRenderedSlides();

    if (!this.presentation) {
      return;
    }

    if (this.presentation.slides.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'pptxv-loading pptxv-loading--empty';
      empty.textContent = 'No slides in presentation.';
      this.scrollArea.appendChild(empty);
      return;
    }

    this.presentation.slides.forEach((slide, index) => {
      const shell = document.createElement('div');
      shell.className = 'pptxv-slide-shell';
      shell.dataset.slideIndex = String(index);

      this.scrollArea.appendChild(shell);
      this.shells.push(shell);
    });

    this.layoutSlides();
    this.bindSlideTracking();
  }

  private layoutSlides(): void {
    if (!this.presentation) {
      return;
    }

    this.presentation.slides.forEach((slide, index) => {
      const shell = this.shells[index];
      if (!shell) {
        return;
      }

      shell.style.width = `${slide.width * this.state.scale}px`;
      shell.style.minHeight = `${slide.height * this.state.scale}px`;
      shell.style.height = `${slide.height * this.state.scale}px`;
    });

    this.syncMountedSlides();
    this.paintCommentLocation();
    this.handleFallbackScroll();
  }

  private syncMountedSlides(): void {
    if (!this.presentation || !this.mediaRegistry) {
      return;
    }

    const allowed = new Set<number>();
    if (!this.options.virtual) {
      for (let index = 0; index < this.presentation.slides.length; index += 1) {
        allowed.add(index);
      }
    } else {
      allowed.add(this.state.currentSlide);
      if (this.navigationTargetSlide != null) allowed.add(this.navigationTargetSlide);
      const fastInitialTop = this.state.currentSlide === 0 && this.navigationTargetSlide == null
        && this.mountedSlides.size === 0 && this.scrollArea.scrollTop === 0;
      const viewportHeight = fastInitialTop ? this.scrollArea.clientHeight : 0;
      if (fastInitialTop && viewportHeight > 0) {
        // Compute initial visible slides from known slide heights without forcing a full-document
        // getBoundingClientRect() layout right after inserting all slide shells.
        const gap = 24;
        let y = 0;
        for (let index = 0; index < this.presentation.slides.length; index += 1) {
          const slide = this.presentation.slides[index];
          const height = (slide.height ?? this.presentation.size.height) * this.state.scale;
          if (y >= viewportHeight && index > 0) break;
          allowed.add(index);
          y += height + gap;
        }
      } else {
        const viewport = this.getTrackingViewport();
        if (viewport) {
          let anchor = this.state.currentSlide;
          const currentRect = this.shells[anchor]?.getBoundingClientRect();
          if (currentRect && (currentRect.bottom <= viewport.top || currentRect.top >= viewport.bottom)) {
            anchor = this.findTrackedSlideIndex() ?? anchor;
            allowed.add(anchor);
          }
          // Render every visible neighbor, including short slides at low zoom,
          // without making offscreen fonts/images part of the first preview.
          for (const direction of [-1, 1]) {
            for (let index = anchor + direction; index >= 0 && index < this.shells.length; index += direction) {
              const rect = this.shells[index].getBoundingClientRect();
              if (rect.height <= 0 || rect.bottom <= viewport.top || rect.top >= viewport.bottom) break;
              allowed.add(index);
            }
          }
        }
      }
    }

    for (const index of allowed) {
      if (this.mountedSlides.has(index)) {
        this.updateMountedSlide(index);
        continue;
      }

      this.mountSlide(index);
    }
    for (const mounted of [...this.mountedSlides]) {
      if (!allowed.has(mounted)) this.unmountSlide(mounted);
    }
    const { slides } = this.presentation;
    this.slideMediaCache?.update(Array.from(this.mountedSlides, index => slides[index]));
  }

  refreshFonts(): void {
    if (!this.presentation || this.state.loading) return;
    if (this.pendingSlideTransition || this.stopSlideTransition || this.animation?.playing) {
      // Font relayout replaces artwork. Keep the animated elements until playback settles.
      this.pendingFontRefresh = true;
      return;
    }
    const top = this.scrollArea.scrollTop, left = this.scrollArea.scrollLeft;
    // A pending slide renders with the updated font mappings when its media arrives.
    for (const index of this.slideRoots.keys()) this.renderMountedSlide(index);
    this.scrollArea.scrollTop = top; this.scrollArea.scrollLeft = left;
    this.paintCommentLocation();
    this.commentSource?.refresh();
    this.emit('rendered', this.getState());
  }

  private mountSlide(index: number): void {
    const presentation = this.presentation;
    if (!presentation || !this.mediaRegistry) {
      return;
    }

    const shell = this.shells[index];
    if (!shell) {
      return;
    }

    const stage = document.createElement('div');
    stage.className = 'pptxv-slide-stage';

    shell.appendChild(stage);
    this.mountedStages.set(index, stage);
    this.mountedSlides.add(index);
    this.updateMountedSlide(index);

    const slide = presentation.slides[index];
    const controller = this.readSlideMedia ? new AbortController() : undefined;
    const loading = controller && this.readSlideMedia?.(slide, controller.signal);
    if (!loading || !controller) {
      this.renderMountedSlide(index);
      return;
    }

    const signal = this.activeAbortController?.signal;
    const current = () => this.mountedStages.get(index) === stage && !signal?.aborted && !controller.signal.aborted;
    const warn = (error: unknown) => {
      if (!current()) return;
      presentation.warnings.push(`Unable to load media for slide ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
      this.emit('warnings', presentation.warnings);
    };
    stage.setAttribute('aria-busy', 'true');
    const placeholder = document.createElement('div');
    placeholder.className = 'pptxv-loading';
    placeholder.textContent = this.options.translate('Loading preview...');
    stage.appendChild(placeholder);
    const ready = loading.catch(warn).then(() => {
      if (!current()) return;
      this.renderMountedSlide(index);
      this.paintCommentLocation();
    }).catch(warn).finally(() => {
      if (!current()) return;
      stage.removeAttribute('aria-busy');
      if (placeholder.isConnected) placeholder.remove();
      this.loadingSlides.delete(index);
    });
    this.loadingSlides.set(index, { ready, controller });
  }

  private renderMountedSlide(index: number): void {
    const presentation = this.presentation, registry = this.mediaRegistry, stage = this.mountedStages.get(index);
    if (!presentation || !registry || !stage) return;
    const slide = renderSlideToElement(presentation.slides[index], presentation, {
      mediaRegistry: registry,
      translate: this.options.translate,
      openAttachment: this.openAttachment
    });
    void renderEmbeddedTexMath(slide);
    const focused = stage.ownerDocument.activeElement as HTMLElement | null;
    const trigger = stage.contains(focused) ? focused?.dataset.animationTrigger : undefined;
    stage.replaceChildren(slide);
    this.slideRoots.set(index, slide);
    this.updateMountedSlide(index);
    if (this.state.currentSlide === index) {
      this.animation?.paint();
      this.queueTimedUpdate();
      if (trigger !== undefined) {
        slide.querySelector<HTMLElement>(`[data-animation-trigger="${trigger}"]`)?.focus({ preventScroll: true });
      }
    }
  }

  private updateMountedSlide(index: number): void {
    if (!this.presentation) {
      return;
    }

    const stage = this.mountedStages.get(index);
    const slideElement = this.slideRoots.get(index);
    const slide = this.presentation.slides[index];
    if (!stage || !slide) {
      return;
    }

    stage.style.width = `${slide.width * this.state.scale}px`;
    stage.style.height = `${slide.height * this.state.scale}px`;
    if (!slideElement) return;
    slideElement.style.transform = `scale(${this.state.scale})`;
    slideElement.style.transformOrigin = 'top left';
  }

  private unmountSlide(index: number): void {
    this.loadingSlides.get(index)?.controller.abort();
    this.mountedStages.get(index)?.remove();
    this.mountedStages.delete(index);
    this.loadingSlides.delete(index);
    this.slideRoots.delete(index);
    this.mountedSlides.delete(index);
  }

  private openCommentSource(
    slide: NonNullable<CommentLocation['source']>, location: CommentLocation, label: string, trigger: HTMLButtonElement
  ): void {
    const presentation = this.presentation;
    if (!presentation || !this.mediaRegistry || this.commentSource) return;
    const registry = this.mediaRegistry;
    const doc = this.root.ownerDocument;
    const dialog = doc.createElement('dialog');
    dialog.className = 'pptxv-comment-source';
    if (typeof dialog.showModal !== 'function') return;
    const back = doc.createElement('button');
    back.className = 'pptxv-comment-locate';
    back.type = 'button';
    back.autofocus = true;
    const stage = doc.createElement('div');
    stage.className = 'pptxv-slide-stage';
    stage.style.setProperty('--slide-width', `${slide.width}px`);
    stage.style.setProperty('--slide-ratio', String(slide.width / slide.height));
    stage.style.aspectRatio = `${slide.width} / ${slide.height}`;
    dialog.append(back, stage);
    this.root.append(dialog);

    const fit = () => {
      const scene = stage.firstElementChild as HTMLElement | null;
      if (scene) scene.style.transform = `scale(${stage.getBoundingClientRect().width / slide.width})`;
    };
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit);
    const translate = () => {
      dialog.setAttribute('aria-label', this.options.translate(label));
      back.textContent = this.options.translate('Back to document');
    };
    const refresh = () => {
      translate();
      const scene = renderSlideToElement(slide, presentation, { mediaRegistry: registry, translate: this.options.translate });
      for (const link of scene.querySelectorAll('a')) {
        for (const attr of ['href', 'tabindex', 'data-slide-index', 'data-slide-action']) link.removeAttribute(attr);
      }
      scene.style.transformOrigin = 'top left';
      stage.replaceChildren(scene);
      fit();
      const highlight = cachedCommentLocation?.renderCommentLocation(slide, scene, location);
      if (highlight) scene.append(highlight.element);
    };
    const close = () => {
      this.commentSource = undefined;
      resize?.disconnect();
      dialog.close();
      dialog.remove();
    };
    const backToDocument = () => {
      close();
      (trigger.isConnected ? trigger : this.comments.summary).focus({ preventScroll: true });
    };
    back.addEventListener('click', backToDocument);
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      backToDocument();
    });
    this.commentSource = { refresh, close };
    translate();
    dialog.showModal();
    refresh();
    resize?.observe(stage);
  }

  private locateComment(anchor: SlideCommentAnchor, location: CommentLocation, button: HTMLButtonElement): void {
    const { slideIndex } = location;
    const presentation = this.presentation;
    const crossSlide = slideIndex !== this.state.currentSlide;
    this.animation?.reset();
    this.beginProgrammaticNavigation('instant');
    this.navigationTargetSlide = slideIndex;
    this.setCurrentSlide(slideIndex);
    if (presentation !== this.presentation || slideIndex !== this.state.currentSlide || !this.comments.details.open) return;
    this.locatedComment = { anchor, location };
    this.scrollArea.classList.add('pptxv-scroll-area--comment-location');
    this.paintCommentLocation();
    if (crossSlide) {
      // The target must be in view even while deferred media keeps its artwork unmounted.
      if (!this.commentHighlight) this.shells[slideIndex]?.scrollIntoView({ behavior: 'instant', block: 'start' });
      const stage = this.mountedStages.get(slideIndex);
      if (stage) {
        stage.tabIndex = -1;
        stage.focus({ preventScroll: true });
      }
    } else {
      this.comments.body.querySelector('.pptxv-comment-locate[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-pressed', 'true');
    }
  }

  private paintCommentLocation(): void {
    if (!this.locatedComment) return;
    this.commentHighlight?.remove();
    this.commentHighlight = undefined;
    const { location } = this.locatedComment;
    const slide = this.presentation?.slides[location.slideIndex];
    const root = this.slideRoots.get(location.slideIndex);
    if (!slide || !root) return;
    const highlight = cachedCommentLocation?.renderCommentLocation(slide, root, location);
    if (!highlight) return;
    this.commentHighlight = highlight.element;
    root.appendChild(highlight.element);

    const area = this.scrollArea;
    const viewport = area.getBoundingClientRect();
    const slideBox = root.getBoundingClientRect();
    const { left, top, right, bottom } = highlight.bounds;
    // Keep the target slide in view and show the leading edge of oversized highlights.
    const centerInSlide = (first: number, last: number, start: number, end: number, size: number) => {
      const target = first + Math.min(last - first, size) / 2;
      return end - start <= size ? (start + end) / 2 : clamp(target, start + size / 2, end - size / 2);
    };
    const x = centerInSlide(left, right, slideBox.left, slideBox.right, area.clientWidth);
    const y = centerInSlide(top, bottom, slideBox.top, slideBox.bottom, area.clientHeight);
    const scrollLeft = area.scrollLeft + x - viewport.left - area.clientLeft - area.clientWidth / 2;
    const scrollTop = area.scrollTop + y - viewport.top - area.clientTop - area.clientHeight / 2;
    if (area.scrollTo) area.scrollTo({ left: scrollLeft, top: scrollTop, behavior: 'instant' });
    else { area.scrollLeft = scrollLeft; area.scrollTop = scrollTop; }
  }

  private clearCommentLocation(): void {
    this.commentSource?.close();
    if (!this.locatedComment) return;
    this.locatedComment = undefined;
    this.commentHighlight?.remove();
    this.commentHighlight = undefined;
    this.scrollArea.classList.remove('pptxv-scroll-area--comment-location');
  }

  private bindResizeObserver(): void {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    this.resizeObserver = new ResizeObserver(() => {
      if (this.presentation && this.state.fit !== 'none') {
        this.applyFitScale();
        this.layoutSlides();
      }
    });
    this.resizeObserver.observe(this.root);
  }

  private bindSlideTracking(): void {
    this.scrollArea.removeEventListener('scroll', this.handleFallbackScroll);
    this.scrollArea.addEventListener('scroll', this.handleFallbackScroll, { passive: true });
    for (const event of ['wheel', 'touchstart', 'pointerdown']) {
      this.scrollArea.removeEventListener(event, this.handleNavigationInterruption);
      this.scrollArea.addEventListener(event, this.handleNavigationInterruption, { passive: true });
    }

    if (typeof window !== 'undefined') {
      window.removeEventListener('scroll', this.handleFallbackScroll);
      window.removeEventListener('resize', this.handleFallbackScroll);
      window.addEventListener('scroll', this.handleFallbackScroll, { passive: true });
      window.addEventListener('resize', this.handleFallbackScroll, { passive: true });
    }
  }

  private readonly handleFallbackScroll = () => {
    if (this.fallbackScrollRaf) {
      return;
    }

    this.fallbackScrollRaf = requestAnimationFrame(() => {
      this.fallbackScrollRaf = 0;
      this.syncCurrentSlideToViewport();
    });
  };

  private readonly handleNavigationInterruption = () => {
    this.clearSlideTransition();
    if (this.navigationTargetSlide == null) return;
    this.navigationSourceSlide = null;
    this.clearNavigationSettleTimer();
    this.handleFallbackScroll();
  };

  private syncCurrentSlideToViewport(): void {
    // Smooth scrolling crosses other slides; keep rapid Next/Prev actions
    // relative to the requested destination until navigation settles.
    if (this.navigationTargetSlide != null) {
      this.syncMountedSlides();
      return;
    }
    const trackedIndex = this.findTrackedSlideIndex();
    if (trackedIndex == null) {
      return;
    }

    this.setCurrentSlide(trackedIndex);
  }

  private findTrackedSlideIndex(): number | null {
    if (!this.shells.length) {
      return null;
    }

    const viewport = this.getTrackingViewport();
    if (!viewport) {
      return null;
    }

    let bestVisibleIndex: number | null = null;
    let bestVisibleRatio = -1;
    let bestVisibleDistance = Number.POSITIVE_INFINITY;
    let nearestIndex = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;

    // Slide shells form an ordered vertical stack. Locate the viewport with
    // logarithmic layout reads instead of measuring every slide on each scroll.
    const rects = new Map<number, DOMRect>();
    const readRect = (index: number) => {
      let rect = rects.get(index);
      if (!rect) { rect = this.shells[index].getBoundingClientRect(); rects.set(index, rect); }
      return rect;
    };
    let low = 0, high = this.shells.length, scanAll = false;
    while (low < high) {
      const middle = Math.floor((low + high) / 2), rect = readRect(middle);
      if (!Number.isFinite(rect.top) || !Number.isFinite(rect.height) || rect.height <= 0) {
        scanAll = true;
        break;
      }
      if (rect.bottom <= viewport.top) low = middle + 1;
      else high = middle;
    }
    for (let index = scanAll ? 0 : Math.max(0, low - 1); index < this.shells.length; index++) {
      const rect = readRect(index);
      if (!Number.isFinite(rect.top) || !Number.isFinite(rect.height) || rect.height <= 0) {
        continue;
      }

      const shellCenter = rect.top + rect.height / 2;
      const centerDistance = Math.abs(shellCenter - viewport.center);
      if (centerDistance < nearestDistance) {
        nearestDistance = centerDistance;
        nearestIndex = index;
      }

      const visibleTop = Math.max(rect.top, viewport.top);
      const visibleBottom = Math.min(rect.bottom, viewport.bottom);
      const visibleHeight = visibleBottom - visibleTop;
      if (visibleHeight <= 0) {
        if (!scanAll && rect.top >= viewport.bottom) break;
        continue;
      }

      const visibleRatio = visibleHeight / rect.height;
      const visibleCenter = visibleTop + visibleHeight / 2;
      const visibleDistance = Math.abs(visibleCenter - viewport.center);

      if (
        visibleRatio > bestVisibleRatio + 0.0001 ||
        (Math.abs(visibleRatio - bestVisibleRatio) <= 0.0001 && visibleDistance < bestVisibleDistance)
      ) {
        bestVisibleIndex = index;
        bestVisibleRatio = visibleRatio;
        bestVisibleDistance = visibleDistance;
      }
    }

    return bestVisibleIndex ?? nearestIndex;
  }

  private getTrackingViewport(): { top: number; bottom: number; center: number } | null {
    const rect = this.scrollArea.getBoundingClientRect();
    if (!Number.isFinite(rect.top) || !Number.isFinite(rect.bottom)) {
      return null;
    }

    const viewportHeight =
      typeof window !== 'undefined'
        ? window.innerHeight || document.documentElement.clientHeight || rect.height
        : rect.height;

    const top = Math.max(rect.top, 0);
    const bottom = Math.min(rect.bottom, viewportHeight);
    if (bottom <= top) {
      return null;
    }

    return {
      top,
      bottom,
      center: top + (bottom - top) / 2
    };
  }

  private readonly handleSlideClick = (event: MouseEvent) => {
    if (!event.defaultPrevented &&
      !(this.timedPlayback && this.presentation?.slideShow?.showAnimation === false) &&
      this.animation?.handleTrigger(event.target)) {
      event.preventDefault();
      return;
    }
    const target = event.target instanceof Element ? event.target.closest('[data-slide-index], [data-slide-action]') : null;
    if (!(target instanceof HTMLAnchorElement)) {
      const click = event.target;
      const slide = this.presentation?.slides[this.state.currentSlide];
      if (!this.timedPlayback || event.defaultPrevented || !(click instanceof Element) ||
        !this.slideRoots.get(this.state.currentSlide)?.contains(click) ||
        click.closest('a,button,input,select,textarea,video,audio,[contenteditable]') ||
        this.root.ownerDocument.getSelection()?.isCollapsed === false) return;
      if (this.animation?.playSlideShowStep(true)) event.preventDefault();
      else if (slide?.transition?.advanceOnClick !== false) {
        event.preventDefault();
        this.advanceTimedSlide();
      }
      return;
    }

    const navigationAction = target.dataset.slideAction;
    if (navigationAction) {
      event.preventDefault();

      switch (navigationAction) {
        case 'next':
          this.next();
          return;
        case 'previous':
          this.prev();
          return;
        case 'first':
          this.goToSlide(0);
          return;
        case 'last':
          this.goToSlide(Math.max((this.presentation?.slides.length ?? 1) - 1, 0));
          return;
        case 'lastViewed':
          if (this.lastViewedSlide != null) {
            this.goToSlide(this.lastViewedSlide);
          }
          return;
        default:
          return;
      }
    }

    const slideIndex = Number(target.dataset.slideIndex);
    if (!Number.isFinite(slideIndex)) {
      return;
    }

    event.preventDefault();
    this.goToSlide(slideIndex);
  };

  private setCurrentSlide(index: number): void {
    if (index === this.state.currentSlide) {
      this.syncMountedSlides();
      return;
    }

    this.clearSlideTransition();
    this.clearTimedAdvance();
    if (this.timedPlayback && !this.timedSlides.includes(index)) this.stopTimedPlayback();
    this.sound.cancelPendingTransition();
    const previousScale = this.state.scale;
    const previousSlide = this.state.currentSlide;
    this.lastViewedSlide = this.navigationSourceSlide ?? previousSlide;
    this.animation?.select(this.timedPlayback && this.presentation?.slideShow?.showAnimation === false
      ? undefined : this.presentation?.slides[index]);
    this.state.currentSlide = index;
    this.clearCommentLocation();
    this.speakerNotes.body.scrollTop = 0;
    this.comments.body.scrollTop = 0;
    this.syncSlidePanels();
    if (this.state.fit !== 'none') {
      this.applyFitScale();
      this.layoutSlides();
    } else {
      this.syncMountedSlides();
    }
    this.animation?.paint();
    this.queueTimedUpdate();
    this.emit('slidechange', this.getState());
    if (this.state.scale !== previousScale) {
      this.emit('scalechange', this.getState());
    }
  }

  private beginProgrammaticNavigation(behavior = getPreferredScrollBehavior()): void {
    this.clearSlideTransition();
    this.navigationSourceSlide = this.state.currentSlide;
    this.clearNavigationSettleTimer();
    if (typeof window === 'undefined') {
      return;
    }

    const releaseDelay = behavior === 'smooth' ? 700 : 50;
    this.navigationSettleTimer = window.setTimeout(() => {
      this.navigationSettleTimer = 0;
      this.navigationSourceSlide = null;
      this.navigationTargetSlide = null;
      this.syncCurrentSlideToViewport();
    }, releaseDelay);
  }

  private clearNavigationSettleTimer(): void {
    this.navigationTargetSlide = null;
    if (!this.navigationSettleTimer) {
      return;
    }

    clearTimeout(this.navigationSettleTimer);
    this.navigationSettleTimer = 0;
  }

  private clearSlideTransition(): void {
    if (!this.pendingSlideTransition && !this.stopSlideTransition) return;
    this.pendingSlideTransition = undefined;
    this.stopSlideTransition?.();
    this.releaseSlideTransition();
  }

  private readonly releaseSlideTransition = () => {
    this.stopSlideTransition = undefined;
    this.releaseTransitionMedia?.();
    this.releaseTransitionMedia = undefined;
    this.flushFontRefresh();
    this.queueTimedUpdate();
  };

  private flushFontRefresh(): void {
    if (this.pendingFontRefresh) {
      this.pendingFontRefresh = false;
      const presentation = this.presentation;
      queueMicrotask(() => {
        if (this.presentation === presentation) this.refreshFonts();
      });
    }
  }

  private applyFitScale(): void {
    if (!this.presentation?.slides.length) {
      return;
    }

    const slide = this.presentation.slides[this.state.currentSlide] ?? this.presentation.slides[0];
    const usableWidth = Math.max(this.scrollArea.clientWidth - 24, 120);
    const usableHeight = Math.max(this.scrollArea.clientHeight - 24, 120);
    const widthScale = usableWidth / slide.width;
    const containScale = Math.min(widthScale, usableHeight / slide.height);

    const scale = clamp(
      this.state.fit === 'width' ? widthScale : containScale,
      this.options.minScale,
      this.options.maxScale
    );
    if (scale !== this.state.scale) this.clearSlideTransition();
    this.state.scale = scale;
  }

  private beginLoadingState(): void {
    this.readSlideMedia = undefined;
    this.slideMediaCache = undefined;
    this.releaseMedia();
    this.mediaRegistry = null;
    this.presentation = null;
    this.resetSlidePanels();
    this.lastViewedSlide = null;
    this.navigationSourceSlide = null;
    this.clearNavigationSettleTimer();
    this.state.loading = true;
    this.state.error = null;
    this.state.presentation = null;
    this.state.mediaRegistry = null;
    this.state.currentSlide = 0;
    this.state.slideCount = 0;
    this.state.warnings = [];
  }

  private releaseMedia(): void {
    this.sound.destroy();
    this.mediaRegistry?.destroy();
    this.releasePresentationResources?.();
    this.releasePresentationResources = undefined;
  }

  private clearRenderedSlides(): void {
    this.clearSlideTransition();
    this.clearNavigationSettleTimer();
    this.navigationSourceSlide = null;
    if (this.fallbackScrollRaf) {
      cancelAnimationFrame(this.fallbackScrollRaf);
      this.fallbackScrollRaf = 0;
    }
    this.scrollArea.removeEventListener('scroll', this.handleFallbackScroll);
    for (const event of ['wheel', 'touchstart', 'pointerdown']) {
      this.scrollArea.removeEventListener(event, this.handleNavigationInterruption);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('scroll', this.handleFallbackScroll);
      window.removeEventListener('resize', this.handleFallbackScroll);
    }
    this.shells = [];
    this.mountedSlides.clear();
    this.mountedStages.clear();
    for (const { controller } of this.loadingSlides.values()) controller.abort();
    this.loadingSlides.clear();
    this.slideRoots.clear();
    this.scrollArea.innerHTML = '';
  }
}

export function createViewer(container: HTMLElement, options?: ViewerOptions): ViewerInstance {
  return new PptxViewer(container, options);
}

export const init = createViewer;

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function getPreferredScrollBehavior(): ScrollBehavior {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'smooth';
  }

  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}
