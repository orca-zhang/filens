import type { SourceDescriptor } from '@filens/core';

export type PdfDestination = string | readonly unknown[];

export interface PdfNavigationTarget {
  dest?: PdfDestination | null;
  destKey?: string;
  action?: string | null;
}

const pageActions = new Map<string, (index: number, count: number) => number>([
  ['FirstPage', () => 0],
  ['PrevPage', index => index - 1],
  ['NextPage', index => index + 1],
  ['LastPage', (_index, count) => count - 1]
]);

export function pdfPageAction(action: string | null | undefined) {
  return action ? pageActions.get(action) : undefined;
}

export interface PdfAnnotationAttachment {
  page: number | string;
  annotation: number | string;
}

export type PdfAttachmentLink = ({ key: string; target?: never } | { key?: never; target: PdfAnnotationAttachment }) & {
  label: string;
  destination?: SourceDescriptor['pdfDestination'];
};

export interface PdfOutlineItem extends PdfNavigationTarget {
  title: string;
  url: string | null;
  attachment?: PdfAttachmentLink;
  bold?: boolean;
  italic?: boolean;
  ref?: string;
  child?: string;
  items?: PdfOutlineItem[];
}

export interface PdfOutlineBatch {
  items: PdfOutlineItem[];
  next?: string;
}

interface OutlineSource {
  read(signal: AbortSignal, start: string | undefined, onItem: (item: PdfOutlineItem) => void): Promise<PdfOutlineBatch | null>;
  navigate(target: PdfNavigationTarget, signal: AbortSignal): Promise<boolean>;
  openAttachment?(attachment: PdfAttachmentLink, trigger: HTMLElement): void;
}

export class PdfOutlineControls {
  readonly element = document.createElement('details');
  private readonly summary = document.createElement('summary');
  private readonly panel = document.createElement('div');
  private readonly status = document.createElement('p');
  private readonly retry = document.createElement('button');
  private readonly seen = new Set<string>();
  private readonly listReads = new Map<HTMLUListElement, { controller: AbortController; load: () => Promise<void> }>();
  private source?: OutlineSource;
  private rootList?: HTMLUListElement;
  private loading?: AbortController;
  private navigating?: AbortController;
  private loaded = false;
  private message = '';

  constructor(private readonly root: HTMLElement, private readonly translate: (message: string) => string) {
    this.element.className = 'pdfv-outline';
    this.element.dataset.previewControls = '';
    this.element.hidden = true;
    this.panel.className = 'pdfv-outline-panel';
    this.status.setAttribute('role', 'status');
    this.retry.type = 'button';
    this.retry.hidden = true;
    this.retry.addEventListener('click', () => { this.summary.focus(); void this.load(); });
    this.panel.append(this.status, this.retry);
    this.element.append(this.summary, this.panel);
    this.element.addEventListener('toggle', () => {
      if (this.element.open) {
        void this.load();
        this.resumeListReads(this.panel);
      } else this.cancelReads();
    });
    this.element.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      this.element.open = false;
      this.cancelReads();
      this.summary.focus();
    });
    this.refreshTranslations();
  }

  setSource(source?: OutlineSource): void {
    this.cancelReads();
    this.listReads.clear();
    this.source = source;
    this.rootList = undefined;
    this.loaded = false;
    this.seen.clear();
    this.element.open = false;
    this.element.hidden = !source;
    this.panel.replaceChildren(this.status, this.retry);
    this.setMessage('');
  }

  refreshTranslations(): void {
    this.summary.textContent = this.translate('Table of contents');
    this.retry.textContent = this.translate('Retry');
    this.status.textContent = this.message ? this.translate(this.message) : '';
    for (const label of this.panel.querySelectorAll<HTMLElement>('[data-outline-label]')) {
      const key = label.dataset.outlineLabel!;
      if (label.hasAttribute('aria-expanded')) label.setAttribute('aria-label', `${this.translate(key)} ${label.dataset.outlineTitle ?? ''}`.trim());
      else label.textContent = this.translate(key);
    }
  }

  cancelNavigation(): void {
    if (!this.navigating) return;
    this.navigating.abort();
    this.navigating = undefined;
    this.setMessage('');
  }

  private cancelReads(): void {
    this.loading?.abort();
    this.loading = undefined;
    this.cancelListReads(this.panel);
    this.cancelNavigation();
    this.panel.removeAttribute('aria-busy');
  }

  private cancelListReads(container: HTMLElement): void {
    for (const [list, { controller }] of this.listReads) if (container.contains(list)) controller.abort();
  }

  private resumeListReads(container: HTMLElement): void {
    for (const [list, { controller, load }] of this.listReads) {
      if (controller.signal.aborted && container.contains(list)) void load();
    }
  }

  private setMessage(message: string, retry = false): void {
    this.message = message;
    this.status.textContent = message ? this.translate(message) : '';
    this.status.hidden = !message;
    this.retry.hidden = !retry;
  }

  private async load(): Promise<void> {
    const source = this.source;
    if (!source || this.loaded || this.loading) return;
    const controller = this.loading = new AbortController();
    this.setMessage('Loading document...');
    this.panel.setAttribute('aria-busy', 'true');
    const list = this.rootList ?? document.createElement('ul');
    const showList = () => {
      if (this.rootList) return;
      this.rootList = list;
      this.panel.append(list);
      this.setMessage('');
    };
    try {
      const batch = await source.read(controller.signal, undefined, item => {
        if (controller.signal.aborted) return;
        showList();
        this.appendItems(list, [item]);
      });
      if (controller.signal.aborted) return;
      if (!this.rootList && !batch?.items.length) this.setMessage('No table of contents');
      else {
        showList();
        if (batch) this.appendBatch(list, batch);
        if (!this.navigating && this.message === 'Loading document...') this.setMessage('');
      }
      this.loaded = true;
    } catch {
      if (!controller.signal.aborted) this.setMessage('Table of contents unavailable', true);
    } finally {
      if (this.loading === controller) {
        this.loading = undefined;
        this.panel.removeAttribute('aria-busy');
      }
    }
  }

  private appendBatch(list: HTMLUListElement, { items, next }: PdfOutlineBatch): void {
    this.appendItems(list, items);
    if (next && !this.seen.has(next)) this.appendRemoteItems(list, next);
  }

  private appendItems(list: HTMLUListElement, items: PdfOutlineItem[], start = 0, before: HTMLLIElement | null = null): void {
    const end = Math.min(items.length, start + 100);
    for (const item of items.slice(start, end)) {
      if (item.ref) {
        if (this.seen.has(item.ref)) continue;
        this.seen.add(item.ref);
      }
      const entry = document.createElement('li'), row = document.createElement('div');
      const attachment = this.source?.openAttachment ? item.attachment : undefined;
      const navigate = item.dest != null || pdfPageAction(item.action);
      const title = document.createElement(navigate || attachment ? 'button' : safePdfUrl(item.url) ? 'a' : 'span');
      title.textContent = item.title || this.translate('Untitled');
      if (!item.title) title.dataset.outlineLabel = 'Untitled';
      if (item.bold) title.style.fontWeight = 'bold';
      if (item.italic) title.style.fontStyle = 'italic';
      if (title instanceof HTMLButtonElement) {
        title.type = 'button';
        title.addEventListener('click', () => {
          if (attachment) this.source?.openAttachment?.(attachment, title);
          else void this.navigate(item);
        });
      } else if (title instanceof HTMLAnchorElement) {
        title.href = item.url!;
        title.rel = 'noopener noreferrer';
        title.target = '_blank';
      }
      const child = item.child && !this.seen.has(item.child) ? item.child : undefined;
      if (child || item.items?.length) {
        const toggle = document.createElement('button'), children = document.createElement('ul');
        let readChildren: (() => Promise<void>) | undefined;
        toggle.type = 'button';
        toggle.className = 'pdfv-outline-expand';
        toggle.textContent = '›';
        toggle.dataset.outlineTitle = item.title;
        const expand = (open: boolean) => {
          toggle.setAttribute('aria-expanded', String(open));
          toggle.dataset.outlineLabel = open ? 'Collapse' : 'Expand';
          toggle.setAttribute('aria-label', `${this.translate(toggle.dataset.outlineLabel)} ${item.title}`.trim());
          children.hidden = !open;
          if (!open) this.cancelListReads(children);
          else {
            if (!children.childElementCount) {
              if (child) readChildren ??= this.appendRemoteItems(children, child);
              else this.appendItems(children, item.items!);
            }
            void readChildren?.();
            this.resumeListReads(children);
          }
        };
        expand(false);
        toggle.addEventListener('click', () => expand(children.hidden));
        row.append(toggle);
        entry.append(row, children);
      } else entry.append(row);
      row.append(title);
      list.insertBefore(entry, before);
    }
    if (end < items.length) {
      const { row, more } = this.appendMoreButton(list);
      more.addEventListener('click', () => {
        const previous = row.previousElementSibling;
        row.remove();
        this.appendItems(list, items, end);
        previous?.nextElementSibling?.querySelector<HTMLElement>('button, a')?.focus();
      }, { once: true });
    }
  }

  private appendMoreButton(list: HTMLUListElement) {
    const row = document.createElement('li'), more = document.createElement('button');
    more.type = 'button';
    more.dataset.outlineLabel = 'Show more';
    more.textContent = this.translate('Show more');
    row.append(more);
    list.append(row);
    return { row, more };
  }

  private appendRemoteItems(list: HTMLUListElement, start: string): () => Promise<void> {
    const { row, more } = this.appendMoreButton(list);
    let started = false;
    const setLabel = (label: string) => { more.dataset.outlineLabel = label; more.textContent = this.translate(label); };
    const load = async () => {
      const source = this.source;
      if (!source || !this.element.open || row.parentElement !== list || !this.panel.contains(list) || list.closest('ul[hidden]')) return;
      if (this.listReads.get(list)?.controller.signal.aborted === false) return;
      if (!started && this.seen.has(start)) {
        this.listReads.delete(list);
        list.removeAttribute('aria-busy');
        row.remove();
        return;
      }
      const controller = new AbortController();
      this.listReads.set(list, { controller, load });
      list.setAttribute('aria-busy', 'true');
      setLabel('Loading document...');
      try {
        const previous = row.previousElementSibling;
        const batch = await source.read(controller.signal, start, item => {
          if (controller.signal.aborted) return;
          started = true;
          this.appendItems(list, [item], 0, row);
        });
        if (controller.signal.aborted) return;
        const focused = more === more.ownerDocument.activeElement;
        row.remove();
        if (batch) this.appendBatch(list, batch);
        if (focused) (previous ? previous.nextElementSibling : list.firstElementChild)?.querySelector<HTMLElement>('button, a')?.focus();
      } catch {
        if (!controller.signal.aborted) setLabel('Retry');
      } finally {
        if (this.listReads.get(list)?.controller === controller) {
          list.removeAttribute('aria-busy');
          if (controller.signal.aborted) setLabel('Show more');
          else this.listReads.delete(list);
        }
      }
    };
    more.addEventListener('click', () => { void load(); });
    return load;
  }

  private async navigate(target: PdfNavigationTarget): Promise<void> {
    const source = this.source;
    if (!source) return;
    this.cancelNavigation();
    const controller = this.navigating = new AbortController();
    this.setMessage('Loading document...');
    try {
      const found = await source.navigate(target, controller.signal);
      if (controller.signal.aborted) return;
      if (found) {
        this.setMessage('');
        this.element.open = false;
        this.root.focus({ preventScroll: true });
      } else this.setMessage('Bookmark unavailable');
    } catch {
      if (!controller.signal.aborted) this.setMessage('Bookmark unavailable');
    } finally { if (this.navigating === controller) this.navigating = undefined; }
  }
}

export function safePdfUrl(url: unknown): url is string {
  return typeof url === 'string' && /^(?:https?:|mailto:|tel:)/i.test(url);
}
