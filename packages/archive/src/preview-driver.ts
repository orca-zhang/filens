import { Gunzip } from 'fflate';
import { ARCHIVE_VOLUME_LIMITS, isArchiveVolumeName, selectArchiveVolumes } from './volumes';
import type { SevenZipRequest } from './sevenzip/runtime';
import {
  openZipArchive,
  createPreviewContainerContext,
  descendPreviewContainer,
  PREVIEW_CONTAINER_LIMITS,
  readPreviewContainerEntry,
  readWithPreviewPassword,
  previewPasswordErrorCode,
  type ArchivePreviewState,
  type PreviewDriver,
  type PreviewEventMap,
  type PreviewEventName,
  type PreviewLoadContext,
  type PreviewOptions,
  type PreviewContainerContext,
  type PreviewResourceResolver,
  type PreviewSession,
  type PreviewerInstance,
  type PreviewSource
} from '@filens/core';

type ArchiveVolumeBytes = { name: string; bytes: Uint8Array };

const ARCHIVE_ROW_HEIGHT = 72;
const ARCHIVE_ROW_OVERSCAN = 8;

const COMPRESSED_STREAM_FORMATS = new Map<string, SevenZipRequest['format']>([
  ['bz2', 'bzip2'], ['bzip2', 'bzip2'], ['tbz', 'bzip2'], ['tbz2', 'bzip2'], ['xz', 'xz'], ['txz', 'xz'],
  ['lzma', 'lzma'], ['lzma86', 'lzma86'], ['tlz', 'lzma'], ['zst', 'zstd'], ['zstd', 'zstd'],
  ['tzst', 'zstd'], ['z', 'z'], ['taz', 'z']
]);
const WASM_CONTAINER_FORMATS = new Map<string, SevenZipRequest['format']>([
  ['ar', 'ar'], ['deb', 'ar'], ['cpio', 'cpio'], ['cab', 'cab'], ['iso', 'iso'],
  ['udf', 'udf'], ['lha', 'lzh'], ['lzh', 'lzh'], ['rpm', 'rpm'], ['xar', 'xar'], ['wim', 'wim'], ['esd', 'wim']
]);
const DEBIAN_TEXT_MEMBERS = new Set([
  'control', 'debian-binary', 'conffiles', 'md5sums', 'shlibs', 'symbols', 'triggers',
  'preinst', 'postinst', 'prerm', 'postrm'
]);

type PreviewListenerMap = {
  [K in PreviewEventName]: Set<(payload: PreviewEventMap[K]) => void>;
};

export interface ArchiveResourceResolverOptions {
  root?: string;
  contentTypes?: Record<string, string>;
  preferBlob?: boolean;
  requestPassword?: PreviewOptions['requestPassword'];
  archiveEngine?: PreviewOptions['archiveEngine'];
  containerContext?: PreviewContainerContext;
}

export type ZipResourceResolverOptions = ArchiveResourceResolverOptions;

export interface ArchiveResource {
  name: string;
  type: 'file' | 'directory';
  size?: number;
  modified?: number;
  encrypted?: boolean;
  contentType?: string;
  readAsArrayBuffer(): Promise<ArrayBuffer>;
  readAsBlob(): Promise<Blob>;
  readAsText(): Promise<string>;
}

export type ZipArchiveResource = ArchiveResource;

export interface ArchiveResourceIndex {
  entries: ArchiveResource[];
  files: ArchiveResource[];
  resolve: PreviewResourceResolver;
  read(name: string): ArchiveResource | undefined;
}

export type ZipArchiveResourceIndex = ArchiveResourceIndex;

type ArchiveEntryRecord = {
  name: string;
  type: 'file' | 'directory';
  size?: number;
  modified?: number;
  encrypted?: boolean;
  read(signal?: AbortSignal): Promise<Uint8Array>;
};

type ArchiveFrame = {
  label: string;
  sensitive: boolean;
  entries: ArchiveEntryRecord[];
  containerContext: PreviewContainerContext;
  ownedBytes?: Set<Uint8Array>;
  resources?: Map<string, ArchiveEntryRecord>;
  listings?: Map<string, ArchivePreviewState['entries']>;
  directories?: Map<string, ArchiveEntryRecord[]>;
};

export { ARCHIVE_FORMAT_ROUTES, createArchivePreviewRoutes, createArchiveCategoryPreviewRoutes } from './routes';

export class ArchivePreviewSession implements PreviewSession<ArchivePreviewState> {
  private readonly listeners: PreviewListenerMap = {
    loading: new Set(),
    rendered: new Set(),
    error: new Set(),
    statechange: new Set(),
    warnings: new Set()
  };
  private readonly root: HTMLDivElement;
  private readonly options: PreviewOptions;
  private archiveStack: ArchiveFrame[] = [];
  private activeEntry: { name: string; source: Uint8Array; contentType?: string } | null = null;
  private entryPreviewHost: HTMLDivElement | null = null;
  private entryPreviewer: PreviewerInstance | null = null;
  private entryPreviewUnsubscribes: Array<() => void> = [];
  private entryObjectUrl: string | null = null;
  private entryBytes?: Set<Uint8Array>;
  private loadController: AbortController | null = null;
  private entryController: AbortController | null = null;
  private listingObserver?: ResizeObserver;
  private renderVersion = 0;
  private searchQuery = '';
  private sortOrder: 'name' | 'size' | 'modified' = 'name';
  private listingPosition: { name: string; scrollTop: number } | null = null;
  private state: ArchivePreviewState = {
    loading: false,
    error: null,
    family: 'archive',
    warnings: [],
    capabilities: {
      archiveBrowse: true,
      search: true,
      download: true
    },
    route: '/',
    entries: []
  };

  constructor(private readonly host: HTMLElement, options: PreviewOptions = {}) {
    this.options = options;
    this.root = document.createElement('div');
    this.root.className = 'archivev-preview';
    this.host.replaceChildren(this.root);
  }

  async load(source: PreviewSource, context: PreviewLoadContext): Promise<void> {
    this.stopLoad();
    const controller = new AbortController(), signal = controller.signal;
    this.loadController = controller;
    const abort = () => controller.abort();
    context.signal?.addEventListener('abort', abort, { once: true });
    signal.addEventListener('abort', () => {
      context.signal?.removeEventListener('abort', abort);
      if (this.loadController !== controller) return;
      this.stopLoad();
      this.state = { ...this.state, loading: false, error: null, warnings: [], route: '/', entries: [] };
      this.emit('statechange', this.state);
    }, { once: true });
    this.state = {
      ...this.state,
      loading: true,
      error: null,
      title: context.descriptor.name,
      warnings: [],
      route: '/',
      entries: []
    };
    this.archiveStack = [];
    this.emit('loading', this.state);
    this.emit('statechange', this.state);

    const sensitive = Boolean(context.descriptor.sensitive || context.descriptor.password !== undefined);
    const owned = sensitive ? new Set<Uint8Array>() : undefined;
    let retained = false;
    try {
      if (context.signal?.aborted) controller.abort();
      checkArchiveLoadAborted(signal);
      const archive = await readSourceArchive(source, { ...context, signal }, this.options,
        this.options.containerContext ?? createPreviewContainerContext(), owned);
      checkArchiveLoadAborted(signal);
      this.archiveStack = [archive];
      retained = true;

      this.state = {
        ...this.state,
        loading: false,
        error: null
      };
      this.setRoute('/');
      this.emit('rendered', this.state);
      this.emit('statechange', this.state);
    } catch (error) {
      if (signal.aborted) {
        if (context.signal?.aborted) checkArchiveLoadAborted(signal);
        return;
      }
      this.stopLoad();
      const normalizedError = error instanceof Error ? error : new Error(String(error));
      this.state.loading = false;
      this.state.error = normalizedError.message;
      this.emit('error', normalizedError);
      this.emit('statechange', this.state);
      throw normalizedError;
    } finally {
      if (!retained) clearArchiveBuffers(owned);
    }
  }

  destroy(): void {
    this.stopLoad();
    this.state = { ...this.state, loading: false, error: null, warnings: [], route: '/', entries: [] };
    if (this.root.parentElement === this.host) this.host.replaceChildren();
    for (const handlers of Object.values(this.listeners)) handlers.clear();
  }

  private stopLoad(): void {
    const controller = this.loadController;
    const frames = this.archiveStack;
    this.loadController = null;
    this.archiveStack = [];
    controller?.abort();
    try { this.closeEntryPreview(false); }
    finally { for (const frame of frames) clearArchiveBuffers(frame.ownedBytes); }
    this.searchQuery = '';
    this.sortOrder = 'name';
    this.listingPosition = null;
    this.listingObserver?.disconnect();
    this.listingObserver = undefined;
    this.renderVersion++;
    this.root.replaceChildren();
  }

  refreshFontLayout(): void { this.entryPreviewer?.refreshFonts?.(); }

  getState(): ArchivePreviewState {
    return {
      ...this.state,
      warnings: this.state.warnings.slice(),
      entries: this.state.entries.slice()
    };
  }

  on<T extends PreviewEventName>(event: T, handler: (payload: PreviewEventMap[T]) => void): () => void {
    this.listeners[event].add(handler as never);
    return () => {
      this.listeners[event].delete(handler as never);
    };
  }

  private render(): void {
    this.listingObserver?.disconnect();
    this.listingObserver = undefined;
    const version = ++this.renderVersion;
    const isCurrent = () => version === this.renderVersion && Boolean(this.loadController && !this.loadController.signal.aborted);
    const t = (message: string) => this.options.translate?.(message) ?? message;
    const summary = document.createElement('div');
    summary.className = 'archivev-summary';
    summary.append(createArchiveIcon('archive'), this.createBreadcrumbs(isCurrent));
    const itemCount = document.createElement('span');
    itemCount.className = 'archivev-item-count';
    itemCount.setAttribute('role', 'status');
    itemCount.textContent = this.activeEntry ? formatBytes(this.activeEntry.source.byteLength)
      : `${this.state.entries.length} ${t(this.state.entries.length === 1 ? 'item' : 'items')}`;
    summary.appendChild(itemCount);

    const toolbar = document.createElement('div');
    toolbar.className = 'archivev-toolbar';
    toolbar.dataset.previewControls = '';

    const upButton = document.createElement('button');
    upButton.type = 'button';
    upButton.className = 'archivev-button archivev-icon-button';
    upButton.title = t('Up');
    upButton.setAttribute('aria-label', upButton.title);
    upButton.append(createArchiveIcon('up'));
    upButton.disabled = !canNavigateUp(this.state.route);
    upButton.addEventListener('click', () => { if (isCurrent()) this.navigateUp(); });

    const rootButton = document.createElement('button');
    rootButton.type = 'button';
    rootButton.className = 'archivev-button archivev-icon-button';
    rootButton.title = t('Root');
    rootButton.setAttribute('aria-label', rootButton.title);
    rootButton.append(createArchiveIcon('home'));
    rootButton.disabled = this.state.route === '/';
    rootButton.addEventListener('click', () => { if (isCurrent()) this.setRoute('/'); });

    const closeNestedButton = document.createElement('button');
    closeNestedButton.type = 'button';
    closeNestedButton.className = 'archivev-button archivev-icon-button';
    closeNestedButton.title = this.entryController ? t('Back to archive') : 'Back';
    closeNestedButton.setAttribute('aria-label', closeNestedButton.title);
    closeNestedButton.append(createArchiveIcon('back'));
    closeNestedButton.disabled = !this.entryController && this.archiveStack.length <= 1;
    closeNestedButton.addEventListener('click', () => {
      if (isCurrent()) this.entryController ? this.closeEntryPreview() : this.popArchive();
    });

    const navigation = document.createElement('div');
    navigation.className = 'archivev-navigation';
    if (this.entryController || this.archiveStack.length > 1) navigation.append(closeNestedButton);
    if (!this.activeEntry) navigation.append(upButton, rootButton);
    toolbar.append(navigation);
    if (this.activeEntry && typeof URL.createObjectURL === 'function') {
      this.entryObjectUrl ??= URL.createObjectURL(archiveBlob(this.activeEntry.source, this.activeEntry.contentType ?? 'application/octet-stream'));
      const download = document.createElement('a');
      download.className = 'archivev-button archivev-download';
      download.append(createArchiveIcon('download'), t('Download attachment'));
      download.href = this.entryObjectUrl;
      download.download = this.activeEntry.name.split('/').pop() ?? 'attachment.bin';
      toolbar.append(download);
    }

    if (this.activeEntry && this.entryPreviewHost) {
      this.root.replaceChildren(summary, toolbar, this.entryPreviewHost);
      closeNestedButton.focus({ preventScroll: true });
      return;
    }

    const tools = document.createElement('div');
    tools.className = 'archivev-tools';
    const search = document.createElement('div');
    search.className = 'archivev-search';
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = t('Search files');
    input.setAttribute('aria-label', t('Search this folder'));
    input.value = this.searchQuery;
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'archivev-clear-search';
    clear.setAttribute('aria-label', t('Clear search'));
    clear.append(createArchiveIcon('close'));
    clear.hidden = !this.searchQuery;
    search.append(createArchiveIcon('search'), input, clear);

    const sort = document.createElement('select');
    sort.className = 'archivev-sort';
    sort.setAttribute('aria-label', t('Sort files'));
    for (const [value, label] of [['name', 'Name: A–Z'], ['size', 'Size: largest first'], ['modified', 'Modified: newest first']]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = t(label);
      sort.append(option);
    }
    sort.value = this.sortOrder;
    tools.append(search, sort);
    toolbar.append(tools);

    const listing = document.createElement('div');
    listing.className = 'archivev-listing';
    listing.setAttribute('aria-label', t('Archive contents'));
    const table = document.createElement('table');
    table.className = 'archivev-table';
    table.setAttribute('aria-label', t('Archive contents'));
    table.appendChild(createTableHead(t));
    const body = document.createElement('tbody');
    const empty = document.createElement('div');
    empty.className = 'archivev-empty';
    const emptyTitle = document.createElement('strong');
    const emptyHint = document.createElement('p');
    empty.append(createArchiveIcon('folder'), emptyTitle, emptyHint);
    table.appendChild(body);
    listing.append(table, empty);

    let entries = this.state.entries;
    let sortedEntries = this.state.entries;
    let sortedOrder = 'name';
    let windowed = false;
    const mounted = new Map<number, HTMLTableRowElement>();
    const [before, after] = [0, 1].map(() => {
      const row = body.insertRow();
      row.className = 'archivev-spacer';
      row.setAttribute('aria-hidden', 'true');
      row.insertCell().colSpan = 4;
      row.remove();
      return row;
    });
    const rowTop = () => body.getBoundingClientRect().top - listing.getBoundingClientRect().top;
    const createRow = (entry: ArchivePreviewState['entries'][number], index: number) => {
      const row = document.createElement('tr');
      row.className = 'archivev-row';
      row.tabIndex = 0;
      row.dataset.type = entry.type;
      row.setAttribute('aria-rowindex', String(index + 2));

      const name = document.createElement('td');
      name.className = 'archivev-name';
      name.dataset.type = entry.type;
      const content = document.createElement('div');
      content.className = 'archivev-name-content';
      const kind = archiveEntryKind(entry);
      const icon = document.createElement('span');
      icon.className = 'archivev-file-icon';
      icon.dataset.kind = kind;
      icon.append(createArchiveIcon(kind));
      const filename = document.createElement('span');
      filename.className = 'archivev-filename';
      filename.textContent = entry.name;
      filename.title = entry.name;
      content.append(icon, filename);
      if (entry.type === 'directory' || kind === 'archive') {
        const openIcon = createArchiveIcon('forward');
        openIcon.classList.add('archivev-open-icon');
        content.append(openIcon);
      }
      name.append(content);
      row.appendChild(name);

      const type = document.createElement('td');
      type.className = 'archivev-type';
      const extension = extensionFromName(entry.name);
      type.textContent = entry.type === 'directory' ? t('Folder') : extension ? `${extension.toUpperCase()} ${t('file')}` : t('File');
      type.title = type.textContent;
      row.appendChild(type);

      const size = document.createElement('td');
      size.className = 'archivev-size';
      size.textContent = entry.type === 'directory' ? '—' : entry.size === undefined ? '—' : formatBytes(entry.size);
      row.appendChild(size);

      const modified = document.createElement('td');
      modified.className = 'archivev-modified';
      modified.textContent = entry.modified ? new Date(entry.modified).toLocaleString() : '—';
      modified.title = modified.textContent;
      row.appendChild(modified);

      const isMounted = () => isCurrent() && mounted.get(index) === row;
      row.addEventListener('click', () => { if (isMounted()) this.activateEntry(entry); });
      row.addEventListener('keydown', event => {
        if (!isMounted()) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          this.activateEntry(entry);
        } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const last = entries.length - 1;
          focusRow(event.key === 'Home' ? 0 : event.key === 'End' ? last
            : Math.max(0, Math.min(last, index + (event.key === 'ArrowDown' ? 1 : -1))));
        }
      });
      return row;
    };
    const paint = () => {
      const top = windowed ? rowTop() : 0;
      const scroll = listing.scrollTop;
      const first = windowed ? Math.max(0, Math.min(entries.length - 1,
        Math.floor(-top / ARCHIVE_ROW_HEIGHT) - ARCHIVE_ROW_OVERSCAN)) : 0;
      const end = windowed ? Math.min(entries.length, Math.max(first + 1,
        Math.ceil((listing.clientHeight - top) / ARCHIVE_ROW_HEIGHT) + ARCHIVE_ROW_OVERSCAN)) : entries.length;
      let focus = false;
      for (const [index, row] of mounted) if (index < first || index >= end) {
        focus ||= row === document.activeElement;
        row.remove();
        mounted.delete(index);
      }
      after.cells[0].style.height = `${(entries.length - end) * ARCHIVE_ROW_HEIGHT}px`;
      if (end < entries.length) body.append(after);
      else after.remove();
      let next = after.parentNode ? after : null;
      for (let index = end - 1; index >= first; index--) {
        const row = mounted.get(index) ?? createRow(entries[index], index);
        if (row.parentNode !== body || row.nextSibling !== next) body.insertBefore(row, next);
        mounted.set(index, row);
        next = row;
      }
      before.cells[0].style.height = `${first * ARCHIVE_ROW_HEIGHT}px`;
      if (first) body.prepend(before);
      else before.remove();
      // WebKit can clamp the scroll position while replacing a spacer.
      if (windowed && listing.scrollTop !== scroll) listing.scrollTop = scroll;
      if (focus) mounted.get(Math.max(first, Math.floor(-top / ARCHIVE_ROW_HEIGHT)))?.focus({ preventScroll: true });
    };
    const focusRow = (index: number) => {
      if (windowed && !mounted.has(index)) {
        listing.scrollTop += rowTop() + index * ARCHIVE_ROW_HEIGHT - table.tHead!.offsetHeight;
        paint();
      }
      mounted.get(index)?.focus();
    };
    const updateListing = () => {
      const query = this.searchQuery.trim().toLocaleLowerCase();
      // Each route already has a canonical name order. Sort only when the
      // selected order changes; filtering that order preserves stable ties.
      if (sortedOrder !== this.sortOrder) {
        sortedOrder = this.sortOrder;
        sortedEntries = sortedOrder === 'name' ? this.state.entries : [...this.state.entries].sort((left, right) => {
          if (left.type !== right.type) return compareArchiveEntries(left, right);
          const difference = sortedOrder === 'size' ? (right.size ?? 0) - (left.size ?? 0)
            : (right.modified ?? 0) - (left.modified ?? 0);
          return difference || compareArchiveEntries(left, right);
        });
      }
      entries = query ? sortedEntries.filter(entry => entry.name.toLocaleLowerCase().includes(query)) : sortedEntries;
      itemCount.textContent = query
        ? `${entries.length} / ${this.state.entries.length} ${t('items')}`
        : `${entries.length} ${t(entries.length === 1 ? 'item' : 'items')}`;
      clear.hidden = !this.searchQuery;
      body.replaceChildren();
      mounted.clear();
      windowed = entries.length > 250 && this.options.virtual !== false;
      listing.classList.toggle('archivev-windowed', windowed);
      table.setAttribute('aria-rowcount', String(entries.length + 1));
      empty.hidden = entries.length > 0;
      table.hidden = entries.length === 0;
      emptyTitle.textContent = t(query ? 'No matching files' : 'This folder is empty');
      emptyHint.textContent = t(query ? 'Try another name or clear the search.' : 'Use the path above to return to another folder.');
      listing.scrollTop = 0;
      paint();
    };
    const updateSearch = () => {
      if (!isCurrent()) return;
      this.searchQuery = input.value;
      updateListing();
    };
    input.addEventListener('input', updateSearch);
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape' && isCurrent()) {
        event.preventDefault();
        input.value = '';
        updateSearch();
      } else if (event.key === 'ArrowDown' && isCurrent()) {
        event.preventDefault();
        focusRow(0);
      }
    });
    clear.addEventListener('click', () => {
      if (!isCurrent()) return;
      input.value = '';
      updateSearch();
      input.focus();
    });
    sort.addEventListener('change', () => {
      if (!isCurrent()) return;
      this.sortOrder = sort.value as typeof this.sortOrder;
      updateListing();
    });
    this.root.replaceChildren(summary, toolbar, listing);
    updateListing();
    if (windowed) {
      const refresh = () => { if (isCurrent() && windowed) paint(); };
      listing.addEventListener('scroll', refresh, { passive: true });
      if (typeof ResizeObserver !== 'undefined') {
        this.listingObserver = new ResizeObserver(refresh);
        this.listingObserver.observe(listing);
      }
    }
    if (this.listingPosition) {
      listing.scrollTop = this.listingPosition.scrollTop;
      paint();
      const index = entries.findIndex(entry => entry.name === this.listingPosition?.name);
      mounted.get(index)?.focus({ preventScroll: true });
    }
  }

  private createBreadcrumbs(isCurrentRender: () => boolean): HTMLElement {
    const breadcrumbs = document.createElement('nav');
    breadcrumbs.className = 'archivev-breadcrumbs';
    breadcrumbs.setAttribute('aria-label', 'Archive path');

    const route = normalizeArchiveRoute(this.state.route);
    const hasCurrentEntry = this.entryController !== null;

    this.archiveStack.forEach((frame, index) => {
      if (index > 0) breadcrumbs.appendChild(createBreadcrumbSeparator());
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'archivev-breadcrumb';
      button.textContent = frame.label;
      const isCurrentArchive = index === this.archiveStack.length - 1;
      button.disabled = isCurrentArchive && route === '/' && !hasCurrentEntry;
      button.title = frame.label;
      if (button.disabled) button.setAttribute('aria-current', 'page');
      button.addEventListener('click', () => {
        if (!isCurrentRender()) return;
        if (isCurrentArchive) {
          this.setRoute('/');
        } else {
          this.popToArchive(index);
        }
      });
      breadcrumbs.appendChild(button);
    });

    const parts = route === '/' ? [] : route.slice(1, -1).split('/').filter(Boolean);

    let nextRoute = '/';
    for (const part of parts) {
      nextRoute = joinArchiveRoute(nextRoute, `${part}/`);
      breadcrumbs.appendChild(createBreadcrumbSeparator());
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'archivev-breadcrumb';
      button.textContent = part;
      button.disabled = nextRoute === route && !hasCurrentEntry;
      button.title = part;
      if (button.disabled) button.setAttribute('aria-current', 'page');
      const targetRoute = nextRoute;
      button.addEventListener('click', () => { if (isCurrentRender()) this.setRoute(targetRoute); });
      breadcrumbs.appendChild(button);
    }
    if (this.activeEntry) {
      breadcrumbs.appendChild(createBreadcrumbSeparator());
      const current = document.createElement('span');
      current.className = 'archivev-breadcrumb-current';
      current.textContent = this.activeEntry.name.split('/').pop() ?? this.activeEntry.name;
      current.title = current.textContent;
      current.setAttribute('aria-current', 'page');
      breadcrumbs.appendChild(current);
    }
    return breadcrumbs;
  }

  private activateEntry(entry: ArchivePreviewState['entries'][number]): void {
    if (entry.type === 'directory') {
      this.setRoute(joinArchiveRoute(this.state.route, entry.name));
      return;
    }

    this.listingPosition = { name: entry.name, scrollTop: this.root.querySelector('.archivev-listing')?.scrollTop ?? 0 };

    if (isSupportedArchiveFile(entry.name)) {
      void this.openNestedArchive(entry.name);
      return;
    }

    void this.openEntryPreview(entry.name);
  }

  private async openEntryPreview(name: string): Promise<void> {
    const entry = this.findCurrentEntry(name);
    const frame = this.archiveStack[this.archiveStack.length - 1];
    if (!entry || !frame) {
      return;
    }
    const controller = this.startEntryOperation();
    if (!controller) return;
    const signal = controller.signal;
    const owned = this.entryBytes = new Set<Uint8Array>();
    const sensitive = frame.sensitive || entry.encrypted;
    const isCurrent = () => this.entryController === controller && !signal.aborted;

    this.state = { ...this.state, loading: true, error: null };
    this.emit('loading', this.state);
    this.emit('statechange', this.state);
    this.render();

    try {
      const source = await readArchiveEntryBytes(entry, signal, sensitive ? owned : undefined);
      checkArchiveLoadAborted(signal);
      this.activeEntry = {
        name,
        source,
        contentType: resolveZipContentType(name, undefined)
      };
      this.entryPreviewHost = document.createElement('div');
      this.entryPreviewHost.className = 'archivev-entry-preview';
      this.render();

      const previewerFactory = this.options.previewerFactory;
      if (previewerFactory) {
        const previewer = previewerFactory(this.entryPreviewHost, {
          ...this.options,
          containerContext: descendPreviewContainer(frame.containerContext),
          resourceResolver: this.createEntryResourceResolver(frame, entry.name, signal, owned)
        });
        this.entryPreviewer = previewer;
        this.entryPreviewUnsubscribes = [
          previewer.on('error', (error) => { if (isCurrent()) this.setEntryPreviewError(error); }),
          previewer.on('warnings', (warnings) => {
            if (!isCurrent()) return;
            this.state = { ...this.state, warnings };
            this.emit('warnings', warnings);
            this.emit('statechange', this.state);
          })
        ];
        await waitForArchiveLoad(previewer.preview(source, {
          name,
          extension: extensionFromName(name),
          contentType: this.activeEntry.contentType,
          ...(sensitive ? { sensitive: true } : {})
        }), signal);
        checkArchiveLoadAborted(signal);
      } else {
        this.renderFallbackEntryPreview(this.entryPreviewHost, source, name, this.activeEntry.contentType);
      }

      this.state = {
        ...this.state,
        loading: false,
        error: null
      };
      this.emit('statechange', this.state);
    } catch (error) {
      if (!isCurrent()) return;
      if (previewPasswordErrorCode(error) === 'password_cancelled') { this.closeEntryPreview(); return; }
      const normalizedError = error instanceof Error ? error : new Error(String(error));
      this.setEntryPreviewError(normalizedError);
    }
  }

  private setEntryPreviewError(error: Error): void {
    if (previewPasswordErrorCode(error) === 'password_cancelled') { this.closeEntryPreview(); return; }
    this.state = { ...this.state, loading: false, error: null };
    const host = this.entryPreviewHost ?? this.root;
    host.querySelector('.archivev-entry-error')?.remove();
    const message = document.createElement('p');
    message.className = 'archivev-entry-error';
    message.setAttribute('role', 'alert');
    message.textContent = error.message;
    host.append(message);
    this.emit('statechange', this.state);
  }

  private closeEntryPreview(shouldRender = true): void {
    const controller = this.entryController;
    const owned = this.entryBytes;
    const previewer = this.entryPreviewer;
    this.entryController = null;
    this.entryBytes = undefined;
    this.entryPreviewer = null;
    controller?.abort();
    try {
      this.entryPreviewUnsubscribes.splice(0).forEach((unsubscribe) => unsubscribe());
    } finally {
      try { previewer?.destroy(); }
      finally { clearArchiveBuffers(owned); }
    }
    for (const media of this.entryPreviewHost?.querySelectorAll('audio, video') ?? []) {
      const element = media as HTMLMediaElement;
      element.pause();
      element.removeAttribute('src');
      element.load();
    }
    this.entryPreviewHost?.replaceChildren();
    this.entryPreviewHost = null;
    this.activeEntry = null;
    if (this.entryObjectUrl) {
      URL.revokeObjectURL(this.entryObjectUrl);
      this.entryObjectUrl = null;
    }
    if (shouldRender && this.loadController && !this.loadController.signal.aborted) {
      this.state = { ...this.state, loading: false, error: null, warnings: [] };
      this.render();
      this.emit('statechange', this.state);
    }
  }

  private startEntryOperation(): AbortController | null {
    this.closeEntryPreview(false);
    const parent = this.loadController?.signal;
    if (!parent || parent.aborted) return null;
    const controller = new AbortController(), abort = () => controller.abort();
    this.entryController = controller;
    parent.addEventListener('abort', abort, { once: true });
    controller.signal.addEventListener('abort', () => parent.removeEventListener('abort', abort), { once: true });
    return controller;
  }

  private popToArchive(index: number): void {
    if (index < 0 || index >= this.archiveStack.length - 1) {
      return;
    }
    this.closeEntryPreview(false);
    for (const frame of this.archiveStack.splice(index + 1)) clearArchiveBuffers(frame.ownedBytes);
    this.setRoute('/');
  }

  private navigateUp(): void {
    const nextRoute = parentArchiveRoute(this.state.route);
    if (nextRoute !== this.state.route) {
      this.setRoute(nextRoute);
    }
  }

  private setRoute(route: string): void {
    if (this.entryController) {
      this.closeEntryPreview(false);
    }
    const current = this.archiveStack[this.archiveStack.length - 1];
    if (!current) {
      return;
    }

    const normalized = normalizeArchiveRoute(route);
    this.searchQuery = '';
    this.listingPosition = null;
    current.listings ??= new Map();
    let entries = current.listings.get(normalized);
    if (!entries) {
      const candidates = normalized === '/' ? current.entries
        : (current.directories ??= indexArchiveDirectories(current.entries)).get(normalized.slice(1)) ?? [];
      entries = listEntriesForRoute(candidates, normalized);
      current.listings.set(normalized, entries);
    }
    this.state = {
      ...this.state,
      loading: false,
      error: null,
      warnings: [],
      route: normalized,
      entries: entries.map(entry => ({ ...entry }))
    };
    this.render();
    this.emit('statechange', this.state);
  }

  private findCurrentEntry(name: string): ArchiveEntryRecord | undefined {
    const current = this.archiveStack[this.archiveStack.length - 1];
    if (!current) {
      return undefined;
    }
    const routePrefix = this.state.route === '/' ? '' : this.state.route.slice(1);
    return current.entries.find((entry) => entry.type === 'file' && entry.name === `${routePrefix}${name}`);
  }

  private createEntryResourceResolver(frame: ArchiveFrame, name: string, signal: AbortSignal, owned: Set<Uint8Array>): PreviewResourceResolver {
    const externalResolver = this.options.resourceResolver;
    const directory = name.slice(0, name.lastIndexOf('/') + 1);
    const entries = frame.resources ??= new Map(frame.entries.filter(entry => entry.type === 'file').map(entry => [normalizeZipEntryName(entry.name), entry]));
    return async (request) => {
      checkArchiveLoadAborted(signal);
      const source = request.source ?? request.name;
      if (source && !/^[a-z][a-z\d+.-]*:/i.test(source)) {
        const rooted = /^[\\/]/.test(source);
        const entry = (!rooted ? entries.get(normalizeZipEntryName(directory + source)) : undefined)
          ?? entries.get(normalizeZipEntryName(source));
        if (entry) {
          const bytes = await readArchiveEntryBytes(entry, signal, frame.sensitive || entry.encrypted ? owned : undefined);
          checkArchiveLoadAborted(signal);
          return {
            source: bytes,
            warnings: []
          };
        }
      }
      return externalResolver ? waitForArchiveLoad(Promise.resolve(externalResolver(request)), signal) : undefined;
    };
  }

  private renderFallbackEntryPreview(host: HTMLElement, source: Uint8Array, name: string, contentType?: string): void {
    const extension = extensionFromName(name);
    const type = contentType ?? '';
    if (type.startsWith('image/')) {
      this.entryObjectUrl ??= URL.createObjectURL(archiveBlob(source, type));
      const image = document.createElement('img');
      image.className = 'archivev-entry-image';
      image.alt = name;
      image.src = this.entryObjectUrl;
      host.replaceChildren(image);
      return;
    }
    if (type === 'application/pdf' || extension === 'pdf') {
      this.entryObjectUrl ??= URL.createObjectURL(archiveBlob(source, 'application/pdf'));
      const frame = document.createElement('iframe');
      frame.className = 'archivev-entry-frame';
      frame.title = name;
      frame.src = this.entryObjectUrl;
      host.replaceChildren(frame);
      return;
    }
    if (type.startsWith('audio/') || type.startsWith('video/')) {
      this.entryObjectUrl ??= URL.createObjectURL(archiveBlob(source, type));
      const media = document.createElement(type.startsWith('audio/') ? 'audio' : 'video');
      media.className = 'archivev-entry-media';
      media.controls = true;
      media.src = this.entryObjectUrl;
      host.replaceChildren(media);
      return;
    }

    const pre = document.createElement('pre');
    pre.className = 'archivev-entry-text';
    pre.textContent = new TextDecoder().decode(source);
    host.replaceChildren(pre);
  }

  private async openNestedArchive(name: string): Promise<void> {
    const current = this.archiveStack[this.archiveStack.length - 1];
    if (!current) {
      return;
    }

    const routePrefix = this.state.route === '/' ? '' : this.state.route.replace(/^\//, '');
    const archiveEntry = current.entries.find((entry) => entry.type === 'file' && entry.name === `${routePrefix}${name}`);
    if (!archiveEntry) {
      return;
    }
    const controller = this.startEntryOperation();
    if (!controller) return;
    const signal = controller.signal;

    this.state = {
      ...this.state,
      loading: true,
      error: null
    };
    this.emit('loading', this.state);
    this.emit('statechange', this.state);
    this.render();

    let owned: Set<Uint8Array> | undefined;
    let retained = false;
    try {
      const set = selectArchiveVolumes(archiveEntry.name, current.entries.filter(entry => entry.type === 'file'));
      const primary = set?.primary ?? archiveEntry;
      const label = primary.name.split('/').pop() ?? primary.name;
      const nestedContext = descendPreviewContainer(current.containerContext);
      if (current.sensitive || primary.encrypted || set?.files.some(part => part.encrypted)) owned = new Set();
      const read = (part: ArchiveEntryRecord) => readArchiveEntryBytes(part, signal, owned, !current.sensitive && !part.encrypted);
      const bytes = await read(primary);
      const volumes: ArchiveVolumeBytes[] = [];
      let total = bytes.byteLength;
      for (const part of set?.files.slice(1) ?? []) {
        if (total + (part.size ?? 0) > ARCHIVE_VOLUME_LIMITS.maxBytes) throw new Error('Archive volumes exceed the preview input size limit.');
        const data = await read(part);
        total += data.byteLength;
        if (total > ARCHIVE_VOLUME_LIMITS.maxBytes) throw new Error('Archive volumes exceed the preview input size limit.');
        volumes.push({ name: part.name.split('/').pop()!, bytes: data });
      }
      checkArchiveLoadAborted(signal);
      const archive = await readArchive(bytes, detectArchiveFormat(label), label, signal,
        this.options, nestedContext, undefined, volumes, this.loadController?.signal, owned);
      checkArchiveLoadAborted(signal);
      this.closeEntryPreview(false);
      this.archiveStack.push(archive);
      retained = true;
      this.state = {
        ...this.state,
        loading: false,
        error: null
      };
      this.setRoute('/');
      this.emit('rendered', this.state);
    } catch (error) {
      if (signal.aborted) return;
      if (previewPasswordErrorCode(error) === 'password_cancelled') { this.closeEntryPreview(); return; }
      const normalizedError = error instanceof Error ? error : new Error(String(error));
      this.setEntryPreviewError(normalizedError);
    } finally {
      if (!retained) clearArchiveBuffers(owned);
    }
  }

  private popArchive(): void {
    if (this.archiveStack.length <= 1) {
      return;
    }
    this.popToArchive(this.archiveStack.length - 2);
  }

  private emit<T extends PreviewEventName>(event: T, payload: PreviewEventMap[T]): void {
    for (const handler of this.listeners[event]) {
      handler(payload as never);
    }
  }
}

export function createArchivePreviewDriver(): PreviewDriver<ArchivePreviewState> {
  return {
    id: 'archive',
    family: 'archive',
    supports: (format) => isSupportedArchiveFormat(normalizeFormat(format)),
    createSession: (host, options) => new ArchivePreviewSession(host, options)
  };
}

export async function createArchiveResourceIndex(
  source: PreviewSource,
  context: PreviewLoadContext,
  options: ArchiveResourceResolverOptions = {}
): Promise<ArchiveResourceIndex> {
  const archive = await readSourceArchive(source, context, options, options.containerContext ?? createPreviewContainerContext());
  checkArchiveLoadAborted(context.signal);
  const root = normalizeZipEntryName(options.root ?? '');
  // readArchive already sorts entries. Build every lookup from the same
  // normalized path instead of repeating path/URI parsing for each map.
  const entries: ArchiveResource[] = [];
  const files: ArchiveResource[] = [];
  const exact = new Map<string, ArchiveResource>();
  const rooted = new Map<string, ArchiveResource>();
  const basename = new Map<string, ArchiveResource | null>();
  const rootPrefix = root ? `${root}/` : '';
  for (const record of archive.entries) {
    const name = normalizeZipEntryName(record.name);
    const entry = createArchiveResource(record, options.contentTypes, name, context.signal);
    entries.push(entry);
    if (entry.type !== 'file') continue;
    files.push(entry);
    exact.set(name, entry);
    if (rootPrefix && name.startsWith(rootPrefix)) rooted.set(name.slice(rootPrefix.length), entry);
    const base = name.slice(name.lastIndexOf('/') + 1);
    if (base) basename.set(base, basename.has(base) ? null : entry);
  }

  return {
    entries,
    files,
    resolve: async (request) => {
      if (context.signal?.aborted) {
        throw new DOMException('Archive resource resolution aborted.', 'AbortError');
      }
      const entry = findZipResourceEntry(request.source ?? request.name ?? '', exact, rooted, basename);
      if (!entry || entry.type !== 'file') {
        return undefined;
      }
      return { source: options.preferBlob ? await entry.readAsBlob() : await entry.readAsArrayBuffer() };
    },
    read: (name) => findZipResourceEntry(name, exact, rooted, basename)
  };
}

export async function createArchiveResourceResolver(
  source: PreviewSource,
  context: PreviewLoadContext,
  options: ArchiveResourceResolverOptions = {}
): Promise<PreviewResourceResolver> {
  return (await createArchiveResourceIndex(source, context, options)).resolve;
}

export async function createZipArchiveResourceIndex(
  source: PreviewSource,
  context: PreviewLoadContext,
  options: ZipResourceResolverOptions = {}
): Promise<ZipArchiveResourceIndex> {
  return createArchiveResourceIndex(source, context, options);
}

export async function createZipResourceResolver(
  source: PreviewSource,
  context: PreviewLoadContext,
  options: ZipResourceResolverOptions = {}
): Promise<PreviewResourceResolver> {
  const index = await createZipArchiveResourceIndex(source, context, options);
  return index.resolve;
}

async function readSourceArchive(
  source: PreviewSource, context: PreviewLoadContext, options: Pick<PreviewOptions, 'requestPassword' | 'archiveEngine'>,
  containerContext: PreviewContainerContext, owned?: Set<Uint8Array>
): Promise<ArchiveFrame> {
  const { descriptor, route, signal } = context;
  const label = descriptor.name ?? 'archive';
  const format = detectArchiveFormat(label, route?.sourceFormat ?? descriptor.extension);
  const { input, volumes } = await readArchiveInput(source, context, format, owned);
  return readArchive(input, format, label, signal, options, containerContext, descriptor.password, volumes, signal, owned);
}

async function readArchive(
  input: Uint8Array | string | Blob, format: string, label: string, signal: AbortSignal | undefined,
  options: Pick<PreviewOptions, 'requestPassword' | 'archiveEngine'>, containerContext: PreviewContainerContext, password?: string,
  volumes: readonly ArchiveVolumeBytes[] = [], archiveSignal = signal, owned?: Set<Uint8Array>
): Promise<ArchiveFrame> {
  checkArchiveLoadAborted(signal);
  const discard = owned ? clearArchiveBuffer : undefined;
  const frame = (entries: ArchiveEntryRecord[], sensitive = false): ArchiveFrame => {
    if (entries.length > PREVIEW_CONTAINER_LIMITS.maxEntries) throw new Error('Archive contains too many entries.');
    return { label, sensitive: Boolean(owned) || sensitive, containerContext, ownedBytes: owned, entries: entries.map(entry => ({ ...entry,
      read: (readSignal = archiveSignal) => readPreviewContainerEntry(() => entry.read(readSignal), entry.size, containerContext, readSignal,
        sensitive || entry.encrypted ? clearArchiveBuffer : discard)
    })) };
  };
  const bytes = ArrayBuffer.isView(input) ? input : undefined;
  const volumeSet = bytes && selectArchiveVolumes(label, [{ name: label, bytes }, ...volumes]);
  if (!volumeSet && isZipFormat(format)) {
    // Indexed ZIP entries outlive the navigation operation that opened their frame.
    const zip = await waitForArchiveLoad(openZipArchive(input, {
      password, signal: archiveSignal, maxEntryBytes: PREVIEW_CONTAINER_LIMITS.maxEntryBytes, sensitive: Boolean(owned)
    }).catch(error => {
      if (error instanceof Error && /multi.?volume|multi.?disk/i.test(error.message)) {
        throw new Error('Archive volumes are missing. Select the .zip file and all .z01, .z02 parts together.');
      }
      throw error;
    }), signal);
    checkArchiveLoadAborted(signal);
    return frame([...zip.values()].map(entry => ({
      name: entry.name,
      type: entry.directory ? 'directory' as const : 'file' as const,
      size: entry.directory ? undefined : entry.size,
      modified: entry.modified,
      encrypted: entry.encrypted,
      read: (readSignal = signal) => readWithPreviewPassword(value => entry.bytes(value, readSignal), options, `${label} › ${entry.name}`,
        readSignal, password, entry.encrypted ? clearArchiveBuffer : discard)
    })).sort(compareArchiveEntries));
  }
  if (!bytes) throw new Error(`Archive preview does not support streaming ${format} files.`);
  const streamFormat = COMPRESSED_STREAM_FORMATS.get(format);
  if (streamFormat) {
    const { runArchiveWorker } = await import('./sevenzip/client');
    const expanded = await readPreviewContainerEntry(async () => {
      const result = await runArchiveWorker({ bytes, format: streamFormat, stream: true }, signal, options.archiveEngine);
      return result.bytes!;
    }, undefined, containerContext, signal, discard);
    owned?.add(expanded);
    checkArchiveLoadAborted(signal);
    const name = label.replace(/\.(tbz2?|txz|tlz|tzst|taz)$/i, '.tar').replace(/\.(bz2|bzip2|xz|lzma|lzma86|zst|zstd|z)$/i, '') || 'file';
    if (['tbz', 'tbz2', 'txz', 'tlz', 'tzst', 'taz'].includes(format) || /\.tar$/i.test(name) || looksLikeTar(expanded)) {
      if (expanded.byteLength < 512) throw new Error('Truncated TAR archive in compressed stream.');
      return frame(readTarEntries(expanded));
    }
    if (/\.cpio$/i.test(name)) return readArchive(expanded, 'cpio', label, signal, options, containerContext, undefined, [], archiveSignal, owned);
    return frame([{ name, type: 'file', size: expanded.byteLength, read: async () => expanded.slice() }]);
  }
  const containerFormat = WASM_CONTAINER_FORMATS.get(format);
  if (format === 'rar' || format === '7z' || format === 'zipx' || containerFormat || volumeSet) {
    const { runArchiveWorker } = await import('./sevenzip/client');
    const primary = volumeSet?.primary ?? { name: label, bytes };
    const archiveFormat: SevenZipRequest['format'] = volumeSet?.format ?? containerFormat ?? (format === 'zipx' ? 'zip' : format as 'rar' | '7z');
    const input = { bytes: primary.bytes, format: archiveFormat,
      ...(volumeSet ? { name: primary.name, volumes: volumeSet.files.slice(1) } : {}) };
    let archivePassword = password;
    const result = await readWithPreviewPassword(async value => {
      let listing;
      try { listing = await runArchiveWorker({ ...input, password: value }, signal, options.archiveEngine); }
      catch (error) {
        if (format !== 'iso' || input.format !== 'iso' || signal?.aborted || previewPasswordErrorCode(error)) throw error;
        // Disc images named .iso can contain a UDF-only filesystem. Keep the
        // selected reader for entry extraction after the successful fallback.
        listing = await runArchiveWorker({ ...input, format: 'udf', password: value }, signal, options.archiveEngine);
        input.format = 'udf';
      }
      archivePassword = value;
      return listing;
    }, options, label, signal, password);
    return frame(result.entries!.map(entry => ({
      name: entry.directory ? `${entry.path.replace(/\/+$/, '')}/` : entry.path,
      type: entry.directory ? 'directory' as const : 'file' as const,
      size: entry.directory ? undefined : entry.size,
      modified: entry.modified,
      encrypted: entry.encrypted,
      read: (readSignal = signal) => readWithPreviewPassword(async value => {
        const extracted = await runArchiveWorker({ ...input, entry, password: value }, readSignal, options.archiveEngine);
        return extracted.bytes!;
      }, options, `${label} › ${entry.path}`, readSignal, archivePassword,
        archivePassword !== undefined || entry.encrypted ? clearArchiveBuffer : discard)
    })).sort(compareArchiveEntries), archivePassword !== undefined);
  }
  if (format === 'tar') {
    return frame(readTarEntries(bytes));
  }

  if (format === 'gz' || format === 'tgz') {
    const expanded = await readPreviewContainerEntry(() => decompressGzip(bytes, discard), undefined, containerContext, signal, discard);
    owned?.add(expanded);
    checkArchiveLoadAborted(signal);
    if (format === 'tgz' || looksLikeTar(expanded)) {
      return frame(readTarEntries(expanded));
    }
    const name = label.replace(/\.gz$/i, '') || 'file';
    return frame([{ name, type: 'file', size: expanded.byteLength, read: async () => expanded.slice() }]);
  }

  throw new Error(`Archive preview does not support ${format || 'unknown'} files.`);
}

function readTarEntries(bytes: Uint8Array): ArchiveEntryRecord[] {
  const entries: ArchiveEntryRecord[] = [];
  const globalAttributes = new Map<string, string>();
  let localAttributes = new Map<string, string>();
  let longName: string | undefined;
  for (let offset = 0; offset + 512 <= bytes.byteLength;) {
    if (entries.length > PREVIEW_CONTAINER_LIMITS.maxEntries) throw new Error('Archive contains too many entries.');
    const header = bytes.subarray(offset, offset + 512);
    if (header.every((value) => value === 0)) break;
    if (!hasValidTarChecksum(header)) throw new Error('Invalid TAR header checksum.');

    const typeFlag = String.fromCharCode(header[156] ?? 0);
    const extension = ['x', 'g', 'L', 'K'].includes(typeFlag);
    const attribute = (key: string) => localAttributes.get(key) ?? globalAttributes.get(key);
    const extendedSize = extension ? undefined : attribute('size');
    const size = extendedSize ? readPaxNumber(extendedSize, true) : readTarNumber(header, 124, 12);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid TAR entry size.');
    const dataOffset = offset + 512;
    const nextOffset = dataOffset + Math.ceil(size / 512) * 512;
    if (!Number.isSafeInteger(nextOffset) || nextOffset > bytes.byteLength) throw new Error('Truncated TAR entry.');

    if (extension) {
      const data = bytes.subarray(dataOffset, dataOffset + size);
      if (typeFlag === 'L') {
        const end = data.indexOf(0);
        longName = new TextDecoder().decode(end < 0 ? data : data.subarray(0, end));
      } else if (typeFlag !== 'K') {
        const attributes = readPaxAttributes(data);
        for (const [key, value] of attributes) {
          if (typeFlag === 'g') {
            if (value) globalAttributes.set(key, value);
            else globalAttributes.delete(key);
          } else localAttributes.set(key, value);
        }
      }
      offset = nextOffset;
      continue;
    }

    const prefix = readTarString(header, 345, 155);
    const rawName = readTarString(header, 0, 100);
    const normalizedName = normalizeZipEntryName(attribute('path') || longName || (prefix ? `${prefix}/${rawName}` : rawName));
    const extendedModified = attribute('mtime');
    const modifiedSeconds = extendedModified ? readPaxNumber(extendedModified, false) : readTarNumber(header, 136, 12);
    localAttributes = new Map();
    longName = undefined;

    if (normalizedName && (typeFlag === '\0' || typeFlag === '0' || typeFlag === '5')) {
      const directory = typeFlag === '5';
      const name = directory ? `${normalizedName.replace(/\/+$/, '')}/` : normalizedName;
      entries.push({
        name,
        type: directory ? 'directory' : 'file',
        size: directory ? undefined : size,
        modified: extendedModified || modifiedSeconds > 0 ? modifiedSeconds * 1000 : undefined,
        read: async () => directory ? new Uint8Array() : bytes.slice(dataOffset, dataOffset + size)
      });
    }
    offset = nextOffset;
  }
  return entries.sort(compareArchiveEntries);
}

function readPaxAttributes(bytes: Uint8Array): Map<string, string> {
  const attributes = new Map<string, string>();
  const decoder = new TextDecoder();
  for (let offset = 0; offset < bytes.length;) {
    const space = bytes.indexOf(32, offset);
    if (space < 0) throw new Error('Invalid TAR extended header length.');
    const length = readPaxNumber(decoder.decode(bytes.subarray(offset, space)), true);
    const end = offset + length;
    if (end <= space + 1 || end > bytes.length || bytes[end - 1] !== 10) throw new Error('Truncated TAR extended header.');
    const field = decoder.decode(bytes.subarray(space + 1, end - 1));
    const equals = field.indexOf('=');
    if (equals <= 0) throw new Error('Invalid TAR extended header field.');
    attributes.set(field.slice(0, equals), field.slice(equals + 1));
    offset = end;
  }
  return attributes;
}

function readPaxNumber(value: string, integer: boolean): number {
  const result = Number(value);
  if (!(integer ? /^\d+$/ : /^-?\d+(?:\.\d+)?$/).test(value) ||
      !Number.isFinite(result) || (integer && !Number.isSafeInteger(result))) {
    throw new Error('Invalid TAR extended header number.');
  }
  return result;
}

async function decompressGzip(bytes: Uint8Array, discard?: (bytes: Uint8Array) => void): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const gzip = new Gunzip(chunk => {
    size += chunk.byteLength;
    chunks.push(chunk);
    if (size > PREVIEW_CONTAINER_LIMITS.maxEntryBytes) throw new Error('Expanded GZIP exceeds the preview size limit.');
  });
  try {
    for (let offset = 0; offset < bytes.length; offset += 4096) {
      gzip.push(bytes.subarray(offset, offset + 4096), offset + 4096 >= bytes.length);
    }
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
    return result;
  } finally {
    if (discard) chunks.forEach(discard);
  }
}

function looksLikeTar(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 512 && !bytes.subarray(0, 512).every((value) => value === 0) && hasValidTarChecksum(bytes.subarray(0, 512));
}

function hasValidTarChecksum(header: Uint8Array): boolean {
  const expected = readTarNumber(header, 148, 8);
  let actual = 0;
  for (let index = 0; index < 512; index += 1) {
    actual += index >= 148 && index < 156 ? 32 : header[index] ?? 0;
  }
  return expected === actual;
}

function readTarString(bytes: Uint8Array, offset: number, length: number): string {
  const field = bytes.subarray(offset, offset + length);
  const end = field.indexOf(0);
  return new TextDecoder().decode(end >= 0 ? field.subarray(0, end) : field).trim();
}

function readTarNumber(bytes: Uint8Array, offset: number, length: number): number {
  const value = readTarString(bytes, offset, length).replace(/^0+/, '').trim();
  return value ? Number.parseInt(value, 8) : 0;
}

function normalizeArchiveRoute(route: string): string {
  const normalized = String(route || '/').trim().replace(/\\/g, '/');
  if (!normalized || normalized === '/') {
    return '/';
  }
  const cleaned = normalized.replace(/^\/+/, '').replace(/\/+$/, '');
  return cleaned ? `/${cleaned}/` : '/';
}

function canNavigateUp(route: string): boolean {
  const normalized = normalizeArchiveRoute(route);
  return normalized !== '/';
}

function parentArchiveRoute(route: string): string {
  const normalized = normalizeArchiveRoute(route);
  if (normalized === '/') {
    return '/';
  }
  const trimmed = normalized.replace(/^\/|\/$/g, '');
  const parts = trimmed.split('/').filter(Boolean);
  parts.pop();
  return parts.length ? `/${parts.join('/')}/` : '/';
}

function joinArchiveRoute(baseRoute: string, entryName: string): string {
  const normalizedBase = normalizeArchiveRoute(baseRoute);
  const base = normalizedBase === '/' ? '' : normalizedBase.replace(/^\/|\/$/g, '');
  const cleanEntry = String(entryName).replace(/\\/g, '/').replace(/\/+$/g, '').replace(/^\/+/, '');
  const joined = [base, cleanEntry].filter(Boolean).join('/');
  return joined ? `/${joined}/` : '/';
}

// Build this only when a non-root directory is opened. Keep archive order and
// explicit directory records so duplicate metadata and locale sorting stay the
// same. Store direct children and one representative per implicit directory,
// rather than keeping every descendant under every ancestor.
function indexArchiveDirectories(entries: ArchiveEntryRecord[]): Map<string, ArchiveEntryRecord[]> {
  const directories = new Map<string, ArchiveEntryRecord[]>();
  for (const entry of entries) {
    let parent = '';
    for (let slash = entry.name.indexOf('/'); slash >= 0; slash = entry.name.indexOf('/', slash + 1)) {
      const prefix = entry.name.slice(0, slash + 1);
      const known = directories.has(prefix);
      if (!known) directories.set(prefix, []);
      if (parent && (!known || slash === entry.name.length - 1)) {
        directories.get(parent)!.push(entry);
      }
      parent = prefix;
    }
    if (parent && !entry.name.endsWith('/')) directories.get(parent)!.push(entry);
  }
  return directories;
}

function listEntriesForRoute(
  entries: Array<{ name: string; type: 'file' | 'directory'; size?: number; modified?: number }>,
  route: string
): ArchivePreviewState['entries'] {
  const normalizedRoute = normalizeArchiveRoute(route);
  const prefix = normalizedRoute === '/' ? '' : normalizedRoute.slice(1);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const listing = new Map<string, ArchivePreviewState['entries'][number]>();

  for (const entry of entries) {
    if (prefix && !entry.name.startsWith(prefix)) {
      continue;
    }
    const remainder = prefix ? entry.name.slice(prefix.length) : entry.name;
    if (!remainder) {
      continue;
    }
    const segment = remainder.split('/', 1)[0] ?? remainder;
    if (!segment) {
      continue;
    }
    const hasMore = remainder.length > segment.length;
    const name = hasMore ? `${segment}/` : segment;
    if (listing.has(name)) {
      continue;
    }

    if (hasMore) {
      const explicitDir = byName.get(`${prefix}${name}`);
      listing.set(name, {
        name,
        type: 'directory',
        modified: explicitDir?.modified
      });
      continue;
    }

    listing.set(name, {
      name,
      type: 'file',
      size: entry.size,
      modified: entry.modified
    });
  }

  return [...listing.values()].sort(compareArchiveEntries);
}

function detectArchiveFormat(name: string, format?: string): string {
  const normalizedName = String(name).trim().toLowerCase().split(/[?#]/, 1)[0] ?? '';
  if (normalizedName.endsWith('.tar.gz') || normalizedName.endsWith('.tgz')) return 'tgz';
  const split = /\.(7z|zip)\.\d{3,}$/.exec(normalizedName);
  if (split) return split[1];
  if (/\.[r-y]\d{2}$/.test(normalizedName)) return 'rar';
  if (/\.z\d{2,}$/.test(normalizedName)) return 'zip';
  const extension = normalizeFormat(format || normalizedName.split('.').pop());
  return ({ cbr: 'rar', cb7: '7z', cbt: 'tar' } as Record<string, string>)[extension] ?? extension;
}

function isSupportedArchiveFile(name: string): boolean {
  return isArchiveVolumeName(name) || isSupportedArchiveFormat(detectArchiveFormat(name));
}

async function readArchiveInput(source: PreviewSource, context: PreviewLoadContext, format: string, owned?: Set<Uint8Array>):
  Promise<{ input: Uint8Array | string | Blob; volumes: ArchiveVolumeBytes[] }> {
  checkArchiveLoadAborted(context.signal);
  const companions = context.descriptor.archiveVolumes ?? [];
  if (companions.length >= ARCHIVE_VOLUME_LIMITS.maxVolumes) throw new Error('Archive contains too many volumes.');
  const label = context.descriptor.name ?? 'archive';
  const sources = [{ name: label, source }, ...companions];
  const sourceSize = (value: PreviewSource) => value instanceof Blob ? value.size : typeof value === 'string' ? 0 : value.byteLength;
  if (sources.reduce((sum, part) => sum + sourceSize(part.source), 0) > ARCHIVE_VOLUME_LIMITS.maxBytes) throw new Error('Archive volumes exceed the preview input size limit.');
  const set = selectArchiveVolumes(label, sources);
  if (companions.length && (!set || set.files.length !== sources.length)) throw new Error('Archive volumes do not belong to the same archive.');
  if (!set && !owned && !context.descriptor.sensitive && context.descriptor.password === undefined && isZipFormat(format)
    && (typeof source === 'string' || (source instanceof Blob && source.size > 128 * 1024))) {
    return { input: source, volumes: [] };
  }
  const read = async (part: { source: PreviewSource }) => {
    const bytes = new Uint8Array(await sourceToArrayBuffer(part.source, context, Boolean(owned)));
    owned?.add(bytes);
    checkArchiveLoadAborted(context.signal);
    return bytes;
  };
  const bytes = await read(sources[0]);
  let total = bytes.byteLength;
  const volumes: ArchiveVolumeBytes[] = [];
  for (const part of companions) {
    const size = sourceSize(part.source);
    if (total + size > ARCHIVE_VOLUME_LIMITS.maxBytes) throw new Error('Archive volumes exceed the preview input size limit.');
    const data = await read(part);
    total += data.byteLength;
    if (total > ARCHIVE_VOLUME_LIMITS.maxBytes) throw new Error('Archive volumes exceed the preview input size limit.');
    volumes.push({ name: part.name, bytes: data });
  }
  return { input: bytes, volumes };
}

function isSupportedArchiveFormat(format: string): boolean {
  return isZipFormat(format) || COMPRESSED_STREAM_FORMATS.has(format) || WASM_CONTAINER_FORMATS.has(format) ||
    ['tar', 'tgz', 'gz', 'rar', '7z', 'zipx', 'cbr', 'cb7', 'cbt'].includes(format);
}

function isZipFormat(format: string): boolean {
  return ['zip', 'jar', 'war', 'ear', 'apk', 'ipa', 'xpi', 'crx'].includes(format);
}

async function sourceToArrayBuffer(source: PreviewSource, context: PreviewLoadContext, sensitive: boolean): Promise<ArrayBuffer> {
  const signal = context.signal;
  checkArchiveLoadAborted(signal);
  const discard = sensitive ? (bytes: ArrayBuffer) => clearArchiveBuffer(new Uint8Array(bytes)) : undefined;
  if (typeof source === 'string') {
    const release = (response: Response): void => { void response.body?.cancel().catch(() => {}); };
    const response = await waitForArchiveLoad(fetch(source, { signal }), signal, release);
    try {
      checkArchiveLoadAborted(signal);
      if (!response.ok) {
        throw new Error(`Failed to load archive source: ${response.status} ${response.statusText}`.trim());
      }
      return await waitForArchiveLoad(response.arrayBuffer(), signal, discard);
    } catch (error) {
      release(response);
      throw error;
    }
  }
  if (ArrayBuffer.isView(source)) {
    const bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer as ArrayBuffer;
  }
  if (source instanceof ArrayBuffer) {
    return source.slice(0);
  }
  if (source instanceof Blob) {
    return waitForArchiveLoad(source.arrayBuffer(), signal, discard);
  }
  return new TextEncoder().encode(String(source)).buffer as ArrayBuffer;
}

function checkArchiveLoadAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Archive preview aborted.', 'AbortError');
}

function clearArchiveBuffer(bytes: Uint8Array): void {
  if (bytes.byteLength) bytes.fill(0);
}

function clearArchiveBuffers(buffers?: Set<Uint8Array>): void {
  buffers?.forEach(clearArchiveBuffer);
  buffers?.clear();
}

async function readArchiveEntryBytes(entry: ArchiveEntryRecord, signal: AbortSignal, owned?: Set<Uint8Array>, borrow = false): Promise<Uint8Array> {
  checkArchiveLoadAborted(signal);
  const clear = owned && !borrow ? clearArchiveBuffer : undefined;
  const bytes = await waitForArchiveLoad(entry.read(signal), signal, clear);
  if (signal.aborted) {
    clear?.(bytes);
    checkArchiveLoadAborted(signal);
  }
  const result = owned && borrow ? new Uint8Array(bytes) : bytes;
  owned?.add(result);
  return result;
}

function waitForArchiveLoad<T>(pending: Promise<T>, signal?: AbortSignal, discard?: (value: T) => void): Promise<T> {
  if (!signal) return pending;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const abort = (): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      reject(new DOMException('Archive preview aborted.', 'AbortError'));
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void pending.then(value => {
      if (settled) { discard?.(value); return; }
      settled = true;
      signal.removeEventListener('abort', abort);
      resolve(value);
    }, error => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      reject(error);
    }).catch(() => { /* Observe failures from discarding a late response. */ });
  });
}

function createTableHead(t: (message: string) => string): HTMLTableSectionElement {
  const head = document.createElement('thead');
  const row = document.createElement('tr');
  for (const [label, className] of [['Name', 'name'], ['Type', 'type'], ['Size', 'size'], ['Modified', 'modified']]) {
    const header = document.createElement('th');
    header.className = `archivev-column-${className}`;
    header.scope = 'col';
    header.textContent = t(label);
    row.appendChild(header);
  }
  head.appendChild(row);
  return head;
}

const ARCHIVE_ICON_PATHS = {
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10H3Z'],
  archive: ['M5 3h10l4 4v14H5Z', 'M14 3v5h5M10 3v3m0 3v2m0 3v3m0 2v2'],
  file: ['M5 3h9l5 5v13H5Z', 'M14 3v6h5'],
  document: ['M5 3h9l5 5v13H5Z', 'M14 3v6h5M9 13h6m-6 4h6'],
  image: ['M4 4h16v16H4Z', 'm4 16 5-5 4 4 3-3 4 4M9 8h.01'],
  code: ['m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16'],
  media: ['M5 3h14v18H5Z', 'm10 9 5 3-5 3Z'],
  up: ['m6 11 6-6 6 6M12 5v14'],
  home: ['m3 10 9-7 9 7M5 9v12h14V9M9 21v-8h6v8'],
  back: ['m10 5-7 7 7 7M3 12h18'],
  forward: ['m9 5 7 7-7 7'],
  download: ['M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5'],
  search: ['M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6'],
  close: ['m6 6 12 12M18 6 6 18']
} as const;

function createArchiveIcon(kind: keyof typeof ARCHIVE_ICON_PATHS): SVGSVGElement {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.classList.add('archivev-icon');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('stroke-width', '1.7');
  icon.setAttribute('stroke-linecap', 'round');
  icon.setAttribute('stroke-linejoin', 'round');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('focusable', 'false');
  for (const data of ARCHIVE_ICON_PATHS[kind]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', data);
    icon.append(path);
  }
  return icon;
}

function archiveEntryKind(entry: ArchivePreviewState['entries'][number]): 'folder' | 'archive' | 'image' | 'code' | 'document' | 'media' | 'file' {
  if (entry.type === 'directory') return 'folder';
  if (isSupportedArchiveFile(entry.name)) return 'archive';
  const extension = extensionFromName(entry.name);
  if (/^(png|jpe?g|gif|webp|svg|avif|bmp|tiff?|heic|heif|ico|psd|tga|exr|jxl|qoi)$/.test(extension)) return 'image';
  if (/^(json|xml|ya?ml|toml|ini|csv|js|jsx|ts|tsx|html?|css|py|go|rs|sh|sql)$/.test(extension)) return 'code';
  if (/^(txt|md|markdown|pdf|docx?|odt|rtf|pptx?|xlsx?|ods|odp|epub)$/.test(extension)) return 'document';
  if (/^(mp[34]|m4[av]|wav|flac|ogg|opus|aac|webm|mov|mkv|avi)$/.test(extension)) return 'media';
  return 'file';
}

function createBreadcrumbSeparator(): HTMLSpanElement {
  const separator = document.createElement('span');
  separator.className = 'archivev-breadcrumb-separator';
  separator.textContent = '›';
  separator.setAttribute('aria-hidden', 'true');
  return separator;
}

function extensionFromName(name: string): string {
  const normalized = name.toLowerCase().split(/[?#]/, 1)[0] ?? '';
  const segment = normalized.split(/[\\/]/).pop() ?? '';
  const dot = segment.lastIndexOf('.');
  return dot >= 0 ? segment.slice(dot + 1) : '';
}

function compareArchiveEntries(
  left: ArchivePreviewState['entries'][number],
  right: ArchivePreviewState['entries'][number]
): number {
  if (left.type !== right.type) {
    return left.type === 'directory' ? -1 : 1;
  }
  return left.name.localeCompare(right.name);
}

function formatBytes(size: number): string {
  if (size < 1024) {
    return `${size} B`;
  }
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = size / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}

function normalizeFormat(format: string | undefined): string {
  return String(format ?? '').trim().replace(/^\./, '').toLowerCase();
}

function createArchiveResource(
  entry: ArchiveEntryRecord,
  contentTypes: Record<string, string> | undefined,
  normalizedName: string,
  signal?: AbortSignal
): ArchiveResource {
  const contentType = entry.type === 'directory' ? undefined : resolveZipContentType(normalizedName, contentTypes, true);
  return {
    name: entry.name,
    type: entry.type,
    size: entry.size,
    modified: entry.modified,
    encrypted: entry.encrypted,
    contentType,
    readAsArrayBuffer: async () => {
      checkArchiveLoadAborted(signal);
      const bytes = await waitForArchiveLoad(entry.read(signal), signal);
      checkArchiveLoadAborted(signal);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return copy.buffer;
    },
    readAsBlob: async () => {
      checkArchiveLoadAborted(signal);
      const bytes = await waitForArchiveLoad(entry.read(signal), signal);
      checkArchiveLoadAborted(signal);
      return archiveBlob(bytes, contentType);
    },
    readAsText: async () => {
      checkArchiveLoadAborted(signal);
      const bytes = await waitForArchiveLoad(entry.read(signal), signal);
      checkArchiveLoadAborted(signal);
      return new TextDecoder().decode(bytes);
    }
  };
}

function findZipResourceEntry(
  name: string,
  exact: Map<string, ArchiveResource>,
  rooted: Map<string, ArchiveResource>,
  basename: Map<string, ArchiveResource | null>
): ArchiveResource | undefined {
  const normalized = normalizeZipEntryName(name);
  if (!normalized) {
    return undefined;
  }
  return exact.get(normalized) ?? rooted.get(normalized) ?? basename.get(normalized.slice(normalized.lastIndexOf('/') + 1)) ?? undefined;
}

function normalizeZipEntryName(name: string): string {
  const source = String(name ?? '');
  // Ordinary relative paths need neither URI decoding nor segment cleanup.
  if (!/[\\%?#:]|(?:^|\/)\.\.?(?:\/|$)|\/\/|^\/|\/$|^\s|\s$/.test(source)) return source;
  const trimmed = source
    .trim()
    .replace(/\\/g, '/')
    .replace(/^[a-z]+:\/\/[^/]+\//i, '')
    .replace(/^[a-z]:\//i, '')
    .replace(/^\/+/, '')
    .split(/[?#]/)[0] ?? '';
  const parts: string[] = [];
  for (const part of trimmed.split('/')) {
    if (!part || part === '.') {
      continue;
    }
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(decodeUriPart(part));
  }
  return parts.join('/');
}

function archiveBlob(bytes: Uint8Array, type?: string): Blob {
  const buffer = bytes.buffer;
  if (buffer instanceof ArrayBuffer) return new Blob([new Uint8Array(buffer, bytes.byteOffset, bytes.byteLength)], { type });
  const copy = new Uint8Array(bytes);
  try { return new Blob([copy], { type }); }
  finally { copy.fill(0); }
}

function decodeUriPart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

function resolveZipContentType(name: string, contentTypes: Record<string, string> | undefined, alreadyNormalized = false): string | undefined {
  const normalized = alreadyNormalized ? name : normalizeZipEntryName(name);
  const extension = normalizeFormat(normalized.split('?')[0]?.split('.').pop());
  const basename = normalized.split('/').pop()?.toLowerCase() ?? '';
  return contentTypes?.[normalized] ?? contentTypes?.[extension] ?? defaultContentTypeForExtension(extension) ??
    (DEBIAN_TEXT_MEMBERS.has(basename) ? 'text/plain' : undefined);
}

function defaultContentTypeForExtension(extension: string): string | undefined {
  const types: Record<string, string> = {
    aac: 'audio/aac',
    avif: 'image/avif',
    bin: 'application/octet-stream',
    bmp: 'image/bmp',
    css: 'text/css',
    gif: 'image/gif',
    flac: 'audio/flac',
    gltf: 'model/gltf+json',
    html: 'text/html',
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    json: 'application/json',
    ktx2: 'image/ktx2',
    m4a: 'audio/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    mp3: 'audio/mpeg',
    mp4: 'video/mp4',
    obj: 'model/obj',
    oga: 'audio/ogg',
    ogg: 'audio/ogg',
    ogv: 'video/ogg',
    opus: 'audio/ogg',
    pdf: 'application/pdf',
    png: 'image/png',
    svg: 'image/svg+xml',
    txt: 'text/plain',
    wav: 'audio/wav',
    webm: 'video/webm',
    webp: 'image/webp',
    xhtml: 'application/xhtml+xml'
  };
  return types[extension];
}
