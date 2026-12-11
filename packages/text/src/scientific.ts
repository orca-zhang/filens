import './scientific.css';
import type {
  FlowPreviewState,
  PreviewDriver,
  PreviewEventMap,
  PreviewEventName,
  PreviewFitMode,
  PreviewLoadContext,
  PreviewOptions,
  PreviewSession,
  PreviewSource
} from '@filens/core';

type RenderFn = (doc: Document, source: string) => HTMLElement;
let cachedLatexRenderer: RenderFn | undefined;
let cachedNotebookRenderer: RenderFn | undefined;
let cachedWolframRenderer: RenderFn | undefined;

type PreviewListenerMap = {
  [K in PreviewEventName]: Set<(payload: PreviewEventMap[K]) => void>;
};

const SCIENTIFIC_EXTENSIONS = new Set(['tex', 'latex', 'ltx', 'nb', 'wl', 'wls']);

async function readSourceText(source: PreviewSource, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (typeof source === 'string') {
    if (/^(https?:|blob:|data:|file:|\/|\.\.?\/)/i.test(source)) {
      const response = await fetch(source, { signal });
      if (!response.ok) throw new Error(`Failed to fetch document (${response.status})`);
      return response.text();
    }
    return source;
  }
  if (ArrayBuffer.isView(source)) {
    return new TextDecoder('utf-8').decode(new Uint8Array(source.buffer, source.byteOffset, source.byteLength));
  }
  if (source instanceof ArrayBuffer) {
    return new TextDecoder('utf-8').decode(new Uint8Array(source));
  }
  if (typeof Blob !== 'undefined' && source instanceof Blob) {
    return source.text();
  }
  throw new Error('Unsupported preview source.');
}

async function resolveLatexInputs(
  text: string,
  baseSource: PreviewSource,
  signal?: AbortSignal,
  depth = 0,
  visited = new Set<string>()
): Promise<string> {
  if (depth >= 4 || visited.size >= 24 || typeof baseSource !== 'string') return text;
  if (!/^(https?:|\/|\.\.?\/)/i.test(baseSource)) return text;

  let baseUrl: URL;
  try {
    const originFallback = typeof location !== 'undefined' && /^https?:/i.test(location.href)
      ? location.href
      : 'http://localhost/';
    baseUrl = new URL(baseSource, originFallback);
  } catch {
    return text;
  }

  const re = /\\(input|include)\{([^}]+)\}/g;
  const matches: Array<{ full: string; start: number; end: number; target: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    // Skip if commented out on this line
    const lineStart = text.lastIndexOf('\n', m.index) + 1;
    const prefix = text.slice(lineStart, m.index);
    if (/(?<!\\)%/.test(prefix)) continue;
    matches.push({ full: m[0], start: m.index, end: m.index + m[0].length, target: m[2].trim() });
  }
  if (matches.length === 0) return text;

  const resolvedParts = await Promise.all(
    matches.map(async (item) => {
      const raw = item.target;
      if (!raw || /^(https?:|data:|blob:|file:|\/\/)/i.test(raw) || raw.includes('..')) {
        return item.full;
      }
      const rel = /\.[a-zA-Z0-9]+$/.test(raw) ? raw : `${raw}.tex`;
      let targetUrl: URL;
      try {
        targetUrl = new URL(rel, baseUrl);
      } catch {
        return item.full;
      }
      if (targetUrl.origin !== baseUrl.origin) return item.full;
      const key = targetUrl.href;
      if (visited.has(key) || visited.size >= 24) return item.full;
      visited.add(key);

      try {
        const res = await fetch(targetUrl.href, { signal });
        if (!res.ok) return item.full;
        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('text/html')) return item.full;
        const childText = await res.text();
        if (/^\s*<!doctype\s+html\b|^\s*<html\b/i.test(childText)) return item.full;
        return await resolveLatexInputs(childText, targetUrl.href, signal, depth + 1, visited);
      } catch {
        return item.full;
      }
    })
  );

  let out = '';
  let cursor = 0;
  for (let i = 0; i < matches.length; i++) {
    out += text.slice(cursor, matches[i].start) + resolvedParts[i];
    cursor = matches[i].end;
  }
  out += text.slice(cursor);
  return out;
}

function resolveExtension(context: PreviewLoadContext): string {
  const raw = context.route?.sourceFormat
    ?? context.descriptor.extension
    ?? context.descriptor.name?.split('.').pop()
    ?? '';
  return raw.replace(/^\./, '').toLowerCase();
}

export class ScientificPreviewSession implements PreviewSession<FlowPreviewState> {
  private readonly listeners: PreviewListenerMap = {
    loading: new Set(),
    rendered: new Set(),
    error: new Set(),
    statechange: new Set(),
    warnings: new Set()
  };
  private readonly root: HTMLDivElement;
  private readonly floatBar: HTMLDivElement;
  private readonly zoomGroup: HTMLDivElement;
  private readonly zoomOutBtn: HTMLButtonElement;
  private readonly zoomMenuTrigger: HTMLButtonElement;
  private readonly zoomInBtn: HTMLButtonElement;
  private readonly zoomMenu: HTMLDivElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly scroll: HTMLDivElement;
  private readonly page: HTMLDivElement;
  private readonly cleanupFns: Array<() => void> = [];
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private hoverBar = false;
  private zoomMenuOpen = false;
  private scale: number;
  private fitMode: PreviewFitMode;
  private showSource = false;
  private rawText = '';
  private resolvedText = '';
  private mode: 'latex' | 'notebook' | 'wolfram' = 'latex';
  private loadGeneration = 0;
  private state: FlowPreviewState = {
    family: 'flow',
    loading: false,
    error: null,
    scale: 1,
    warnings: [],
    capabilities: {
      zoom: true,
      fit: true
    }
  };

  constructor(
    private readonly container: HTMLElement,
    private readonly options: PreviewOptions = {}
  ) {
    const doc = container.ownerDocument;
    this.scale = options.initialScale ?? 1;
    this.fitMode = options.fit ?? 'width';
    this.state.scale = this.scale;

    this.root = doc.createElement('div');
    this.root.className = 'filens-sci-root';

    this.scroll = doc.createElement('div');
    this.scroll.className = 'filens-sci-scroll';
    this.page = doc.createElement('div');
    this.page.className = 'filens-sci-page';
    this.scroll.appendChild(this.page);

    // DSH-style auto-hiding bottom floating zoom & source toolbar
    this.floatBar = doc.createElement('div');
    this.floatBar.className = 'filens-sci-floatbar is-visible';

    this.zoomGroup = doc.createElement('div');
    this.zoomGroup.className = 'filens-sci-zoom-group';

    this.zoomOutBtn = doc.createElement('button');
    this.zoomOutBtn.type = 'button';
    this.zoomOutBtn.className = 'filens-sci-icon-btn';
    this.zoomOutBtn.setAttribute('aria-label', 'Zoom out');
    this.zoomOutBtn.textContent = '−';
    this.zoomOutBtn.addEventListener('click', () => {
      this.setScale(Math.round((this.scale - 0.25) * 100) / 100);
      this.showFloatBar();
    });

    this.zoomMenuTrigger = doc.createElement('button');
    this.zoomMenuTrigger.type = 'button';
    this.zoomMenuTrigger.className = 'filens-sci-zoom-trigger';
    this.zoomMenuTrigger.setAttribute('aria-haspopup', 'menu');
    this.zoomMenuTrigger.setAttribute('aria-expanded', 'false');
    this.zoomMenuTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setZoomMenuOpen(!this.zoomMenuOpen);
    });

    this.zoomInBtn = doc.createElement('button');
    this.zoomInBtn.type = 'button';
    this.zoomInBtn.className = 'filens-sci-icon-btn';
    this.zoomInBtn.setAttribute('aria-label', 'Zoom in');
    this.zoomInBtn.textContent = '+';
    this.zoomInBtn.addEventListener('click', () => {
      this.setScale(Math.round((this.scale + 0.25) * 100) / 100);
      this.showFloatBar();
    });

    this.zoomMenu = doc.createElement('div');
    this.zoomMenu.className = 'filens-sci-zoom-menu';
    this.zoomMenu.setAttribute('role', 'menu');
    this.zoomMenu.hidden = true;
    this.zoomMenu.addEventListener('click', (e) => e.stopPropagation());

    const divider = doc.createElement('span');
    divider.className = 'filens-sci-divider';
    divider.setAttribute('aria-hidden', 'true');

    this.zoomGroup.append(this.zoomOutBtn, this.zoomMenuTrigger, this.zoomInBtn, divider);

    this.toggleBtn = doc.createElement('button');
    this.toggleBtn.type = 'button';
    this.toggleBtn.className = 'filens-sci-toggle';
    this.toggleBtn.addEventListener('click', () => {
      this.showSource = !this.showSource;
      this.paintContent();
      this.showFloatBar();
    });

    this.floatBar.append(this.zoomMenu, this.zoomGroup, this.toggleBtn);
    this.floatBar.addEventListener('mouseenter', () => {
      this.hoverBar = true;
      this.clearHideTimer();
    });
    this.floatBar.addEventListener('mouseleave', () => {
      this.hoverBar = false;
      this.scheduleHideFloatBar();
    });

    const onActivity = () => this.showFloatBar();
    const onDocClick = () => {
      if (this.zoomMenuOpen) this.setZoomMenuOpen(false);
    };
    this.root.addEventListener('pointermove', onActivity, { passive: true });
    this.root.addEventListener('pointerdown', onActivity, { passive: true });
    this.root.addEventListener('wheel', onActivity, { passive: true });
    this.root.addEventListener('touchstart', onActivity, { passive: true });
    doc.addEventListener('click', onDocClick);
    this.cleanupFns.push(() => {
      this.root.removeEventListener('pointermove', onActivity);
      this.root.removeEventListener('pointerdown', onActivity);
      this.root.removeEventListener('wheel', onActivity);
      this.root.removeEventListener('touchstart', onActivity);
      doc.removeEventListener('click', onDocClick);
    });

    this.root.append(this.scroll, this.floatBar);
    this.container.replaceChildren(this.root);
    this.syncZoomControls();
  }

  private clearHideTimer(): void {
    if (this.hideTimer !== undefined) {
      clearTimeout(this.hideTimer);
      this.hideTimer = undefined;
    }
  }

  private scheduleHideFloatBar(): void {
    this.clearHideTimer();
    if (this.hoverBar || this.zoomMenuOpen) return;
    this.hideTimer = setTimeout(() => {
      this.hideTimer = undefined;
      if (!this.hoverBar && !this.zoomMenuOpen) {
        this.floatBar.classList.remove('is-visible');
      }
    }, 2600);
  }

  private showFloatBar(): void {
    this.floatBar.classList.add('is-visible');
    this.scheduleHideFloatBar();
  }

  private setZoomMenuOpen(open: boolean): void {
    this.zoomMenuOpen = open;
    this.zoomMenu.hidden = !open;
    this.zoomMenuTrigger.setAttribute('aria-expanded', String(open));
    if (open) {
      this.floatBar.classList.add('is-visible');
      this.clearHideTimer();
      this.syncZoomControls();
    } else {
      this.scheduleHideFloatBar();
    }
  }

  private translate(key: string): string {
    return this.options.translate ? this.options.translate(key) : key;
  }

  refreshTranslations(): void {
    this.syncZoomControls();
  }

  private syncZoomControls(): void {
    const doc = this.container.ownerDocument;
    const pct = `${Math.round(this.scale * 100)}%`;
    this.zoomMenuTrigger.innerHTML = '';
    this.zoomMenuTrigger.append(
      doc.createTextNode(pct),
      Object.assign(doc.createElement('span'), { className: 'filens-sci-caret', textContent: '▾' })
    );
    this.zoomOutBtn.setAttribute('aria-label', this.translate('Zoom out'));
    this.zoomInBtn.setAttribute('aria-label', this.translate('Zoom in'));
    this.toggleBtn.textContent = this.showSource ? this.translate('Rendered') : this.translate('Source');
    const min = this.options.minScale ?? 0.25;
    const max = this.options.maxScale ?? 4;
    this.zoomOutBtn.disabled = this.scale <= min + 0.001;
    this.zoomInBtn.disabled = this.scale >= max - 0.001;

    const fitLabel = this.translate('Fit width');
    const presets = [0.25, 0.5, 1, 1.5, 2];
    this.zoomMenu.replaceChildren();

    const makeItem = (label: string, active: boolean, onClick: () => void) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = active ? 'filens-sci-zoom-item is-active' : 'filens-sci-zoom-item';
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('aria-checked', String(active));
      const text = doc.createElement('span');
      text.textContent = label;
      btn.appendChild(text);
      if (active) {
        const check = doc.createElement('span');
        check.className = 'filens-sci-check';
        check.textContent = '✓';
        btn.appendChild(check);
      }
      btn.addEventListener('click', () => {
        onClick();
        this.setZoomMenuOpen(false);
        this.showFloatBar();
      });
      return btn;
    };

    this.zoomMenu.appendChild(makeItem(fitLabel, this.fitMode === 'width', () => this.fit('width')));
    const sep = doc.createElement('div');
    sep.className = 'filens-sci-zoom-sep';
    this.zoomMenu.appendChild(sep);
    for (const p of presets) {
      const active = this.fitMode === 'none' && Math.abs(this.scale - p) < 0.01;
      this.zoomMenu.appendChild(makeItem(`${Math.round(p * 100)}%`, active, () => this.setScale(p)));
    }
  }

  async load(source: PreviewSource, context: PreviewLoadContext): Promise<void> {
    const gen = ++this.loadGeneration;
    this.state = { ...this.state, loading: true, error: null, warnings: [] };
    this.emit('loading', this.state);
    this.emit('statechange', this.state);

    try {
      const text = await readSourceText(source, context.signal);
      if (gen !== this.loadGeneration || context.signal?.aborted) return;

      const ext = resolveExtension(context);
      this.mode = ext === 'nb' ? 'notebook' : (ext === 'wl' || ext === 'wls') ? 'wolfram' : 'latex';
      if (this.mode === 'notebook' && !cachedNotebookRenderer) {
        cachedNotebookRenderer = (await import('./notebook-renderer')).renderNotebookDocument;
      } else if (this.mode === 'wolfram' && !cachedWolframRenderer) {
        cachedWolframRenderer = (await import('./wolfram-eval')).renderWolframScriptDocument;
      } else if (this.mode === 'latex' && !cachedLatexRenderer) {
        cachedLatexRenderer = (await import('./latex-renderer')).renderLatexDocument;
      }
      if (gen !== this.loadGeneration || context.signal?.aborted) return;
      this.rawText = text;
      this.resolvedText = this.mode === 'latex'
        ? await resolveLatexInputs(text, source, context.signal)
        : text;
      if (gen !== this.loadGeneration || context.signal?.aborted) return;
      this.showSource = false;
      this.paintContent();
      this.applyZoom();
      this.syncZoomControls();
      this.showFloatBar();

      this.state = {
        ...this.state,
        loading: false,
        error: null,
        scale: this.scale
      };
      this.emit('rendered', this.state);
      this.emit('statechange', this.state);
    } catch (error) {
      if (gen !== this.loadGeneration) return;
      if (error instanceof DOMException && error.name === 'AbortError') return;
      const err = error instanceof Error ? error : new Error(String(error));
      this.state = { ...this.state, loading: false, error: err.message };
      this.emit('error', err);
      this.emit('statechange', this.state);
    }
  }

  private paintContent(): void {
    const doc = this.container.ownerDocument;
    this.toggleBtn.textContent = this.showSource ? this.translate('Rendered') : this.translate('Source');

    if (this.showSource) {
      const pre = doc.createElement('pre');
      pre.className = 'filens-sci-code';
      pre.textContent = this.rawText;
      this.page.replaceChildren(pre);
      return;
    }

    const render = this.mode === 'notebook'
      ? cachedNotebookRenderer
      : this.mode === 'wolfram'
        ? cachedWolframRenderer
        : cachedLatexRenderer;
    if (!render) return;
    this.page.replaceChildren(render(doc, this.resolvedText));
  }

  private applyZoom(): void {
    this.page.style.transform = this.scale === 1 ? '' : `scale(${this.scale})`;
  }

  setScale(scale: number): void {
    const min = this.options.minScale ?? 0.25;
    const max = this.options.maxScale ?? 4;
    this.scale = Math.min(max, Math.max(min, scale));
    this.fitMode = 'none';
    this.applyZoom();
    this.syncZoomControls();
    this.state = { ...this.state, scale: this.scale };
    this.emit('statechange', this.state);
  }

  fit(mode: PreviewFitMode = 'width'): void {
    this.fitMode = mode;
    if (mode !== 'none') this.scale = 1;
    this.applyZoom();
    this.syncZoomControls();
    this.state = { ...this.state, scale: this.scale };
    this.emit('statechange', this.state);
  }

  getState(): FlowPreviewState {
    return { ...this.state };
  }

  on<T extends PreviewEventName>(event: T, handler: (payload: PreviewEventMap[T]) => void): () => void {
    this.listeners[event].add(handler as never);
    return () => {
      this.listeners[event].delete(handler as never);
    };
  }

  destroy(): void {
    this.loadGeneration++;
    this.clearHideTimer();
    for (const fn of this.cleanupFns) fn();
    this.cleanupFns.length = 0;
    for (const set of Object.values(this.listeners)) set.clear();
    this.container.replaceChildren();
  }

  private emit<T extends PreviewEventName>(event: T, payload: PreviewEventMap[T]): void {
    for (const handler of this.listeners[event]) {
      handler(payload as never);
    }
  }
}

export function createScientificPreviewDriver(): PreviewDriver {
  return {
    id: 'scientific',
    family: 'flow',
    supports(format: string) {
      return SCIENTIFIC_EXTENSIONS.has(format.replace(/^\./, '').toLowerCase());
    },
    createSession(container: HTMLElement, options?: PreviewOptions) {
      return new ScientificPreviewSession(container, options);
    }
  };
}
