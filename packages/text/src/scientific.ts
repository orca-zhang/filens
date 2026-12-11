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
  private readonly bar: HTMLDivElement;
  private readonly badge: HTMLSpanElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly scroll: HTMLDivElement;
  private readonly page: HTMLDivElement;
  private scale: number;
  private fitMode: PreviewFitMode;
  private showSource = false;
  private rawText = '';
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

    this.bar = doc.createElement('div');
    this.bar.className = 'filens-sci-bar';
    this.badge = doc.createElement('span');
    this.badge.className = 'filens-sci-badge';
    this.toggleBtn = doc.createElement('button');
    this.toggleBtn.type = 'button';
    this.toggleBtn.className = 'filens-sci-toggle';
    this.toggleBtn.addEventListener('click', () => {
      this.showSource = !this.showSource;
      this.paintContent();
    });
    this.bar.append(this.badge, this.toggleBtn);

    this.scroll = doc.createElement('div');
    this.scroll.className = 'filens-sci-scroll';
    this.page = doc.createElement('div');
    this.page.className = 'filens-sci-page';
    this.scroll.appendChild(this.page);

    this.root.append(this.bar, this.scroll);
    this.container.replaceChildren(this.root);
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
      this.showSource = false;
      this.badge.textContent = this.mode === 'notebook'
        ? 'Mathematica / Mathics Notebook'
        : this.mode === 'wolfram'
          ? 'Wolfram / Mathics Simulation'
          : 'LaTeX Document';
      this.paintContent();
      this.applyZoom();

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
    const translate = this.options.translate ?? ((s: string) => s);
    this.toggleBtn.textContent = this.showSource ? translate('Rendered') : translate('Source');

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
    this.page.replaceChildren(render(doc, this.rawText));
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
    this.state = { ...this.state, scale: this.scale };
    this.emit('statechange', this.state);
  }

  fit(mode: PreviewFitMode = 'width'): void {
    this.fitMode = mode;
    if (mode !== 'none') this.scale = 1;
    this.applyZoom();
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
