import { countTextLines, type TextChunks } from './text-source';

const BLOCK_LINES = 128;
const TEXT_PADDING = 18;
const TEXT_SCROLL_HEIGHT = 8_000_000;

interface TextBlock { firstLine: number; lastLine: number; start: number; end: number; height: number }
export interface TextWindowView { body: HTMLDivElement; pre: HTMLPreElement; start: number }

/** Bound layout to visible text blocks; measured wrapped heights replace initial estimates. */
export class TextWindow {
  private starts: Uint32Array;
  private readonly blocks: TextBlock[] = [];
  private prefix: number[] = [0];
  private readonly shell = document.createElement('div');
  private readonly before = document.createElement('div');
  private readonly content = document.createElement('div');
  private readonly after = document.createElement('div');
  private readonly mounted = new Map<number, TextWindowView>();
  private readonly controller = new AbortController();
  private readonly observer?: ResizeObserver;
  private frame: number | null = null;
  private width = 0;
  private viewportHeight = 0;
  private lineHeight = 20.15;
  private charWidth = 7.8;
  private gutterWidth = 0;
  private widest = 1;
  private allSelected = false;
  private destroyed = false;
  private anchor = 0;
  private firstBlock = 0;
  private compressed = false;

  constructor(private readonly root: HTMLElement, private text: string | TextChunks, private readonly options: {
    family: 'text' | 'code'; wrap: boolean; language?: string; lineCount: number;
    render(pre: HTMLPreElement, gutter: HTMLElement, text: string, firstLine: number, lineCount: number, offset: number): void;
    changed(): void;
  }) {
    this.starts = new Uint32Array(options.lineCount);
    let line = 1;
    countTextLines(text, offset => { this.starts[line++] = offset; });
    this.appendBlocks(0);
    this.shell.className = 'pptxv-native-text-shell'; this.shell.dataset.virtual = 'true';
    this.shell.dataset.family = options.family; this.shell.dataset.wrap = String(options.wrap);
    this.content.className = 'pptxv-text-window';
    for (const spacer of [this.before, this.after]) { spacer.className = 'pptxv-text-spacer'; spacer.setAttribute('aria-hidden', 'true'); }
    this.shell.append(this.before, this.content, this.after); root.replaceChildren(this.shell);
    const probe = document.createElement('pre'); probe.className = 'pptxv-native-text'; probe.textContent = '0000000000';
    probe.style.cssText = 'position:absolute;visibility:hidden;min-width:0;width:max-content;padding:0;white-space:pre';
    root.append(probe); const rect = probe.getBoundingClientRect(); probe.remove();
    this.charWidth = rect.width / 10 || this.charWidth; this.lineHeight = rect.height || this.lineHeight;
    this.updateGutter();
    this.viewportHeight = root.clientHeight;
    this.estimateHeights();
    const signal = this.controller.signal;
    root.addEventListener('scroll', this.schedule, { passive: true, signal });
    root.addEventListener('pointerdown', () => { this.allSelected = false; }, { signal });
    root.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault(); event.stopPropagation(); this.allSelected = true; this.selectVisible();
      } else if (!['Control', 'Meta', 'Shift'].includes(event.key) && !((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c')) this.allSelected = false;
    }, { signal });
    root.addEventListener('copy', event => {
      if (!event.clipboardData) return;
      const selection = root.ownerDocument.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
      const start = range && this.selectionOffset(range.startContainer, range.startOffset);
      const end = range && this.selectionOffset(range.endContainer, range.endOffset);
      if (this.allSelected || (start !== undefined && end !== undefined && end > start)) {
        event.preventDefault(); event.clipboardData.setData('text/plain', this.allSelected ? this.text.slice(0) : this.text.slice(start, end));
      }
    }, { signal });
    root.ownerDocument.addEventListener('selectionchange', () => {
      if (!this.allSelected) return;
      const selection = root.ownerDocument.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
      this.allSelected = Boolean(range && range.startContainer === this.content && range.startOffset === 0
        && range.endContainer === this.content && range.endOffset === this.content.childNodes.length);
    }, { signal });
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(this.schedule); this.observer.observe(root);
    }
  }

  append(text: string | TextChunks): number {
    let start = this.text.length;
    this.text = text;
    if (start === text.length) return this.starts.length;
    const logicalTop = this.root.scrollTop * this.scrollRatio();
    const anchor = logicalTop > 0 ? this.anchorOffset() : undefined;
    // A CR at the end of the previous view may be the first half of a newline.
    if (text.charCodeAt(start - 1) === 13 && text.charCodeAt(start) === 10) this.starts[this.starts.length - 1] = ++start;
    const added = countTextLines(text, undefined, start) - 1;
    if (added > 0) {
      const starts = new Uint32Array(this.starts.length + added);
      starts.set(this.starts);
      let line = this.starts.length;
      countTextLines(text, offset => { starts[line++] = offset; }, start);
      this.starts = starts;
    }
    const { firstLine } = this.blocks.pop()!, tail = this.blocks.length;
    this.appendBlocks(firstLine);
    const view = this.mounted.get(tail);
    if (view) {
      this.observer?.unobserve(view.body);
      view.body.remove();
      this.mounted.delete(tail);
    }
    const gutterChanged = this.updateGutter(), resized = (this.root.clientWidth || 800) !== this.width;
    this.estimateHeights(gutterChanged || resized ? 0 : tail);
    this.root.scrollTop = logicalTop / this.scrollRatio();
    if ((gutterChanged || resized) && anchor !== undefined) this.reveal(anchor, true);
    else this.update();
    return this.starts.length;
  }

  private appendBlocks(from: number): void {
    for (let first = from; first < this.starts.length; first += BLOCK_LINES) {
      const last = Math.min(this.starts.length, first + BLOCK_LINES);
      this.blocks.push({ firstLine: first, lastLine: last, start: this.starts[first], end: this.starts[last] ?? this.text.length, height: 0 });
    }
  }

  private updateGutter(): boolean {
    const width = Math.max(52, String(this.starts.length).length * this.charWidth + 15);
    if (width === this.gutterWidth) return false;
    this.gutterWidth = width;
    this.shell.style.setProperty('--pptxv-text-gutter-width', `${width}px`);
    return true;
  }

  views(): TextWindowView[] { return [...this.mounted].sort(([a], [b]) => a - b).map(([, view]) => view); }

  rememberPosition(): void { if (!this.destroyed) this.anchor = this.anchorOffset(); }

  anchorOffset(): number {
    const top = this.root.getBoundingClientRect().top;
    for (const { body } of this.views()) {
      for (const line of body.querySelectorAll<HTMLElement>('.pptxv-text-line')) {
        const rect = line.getBoundingClientRect();
        if (rect.height && rect.bottom > top) return Number(line.dataset.textStart);
      }
    }
    const y = this.logicalTop(), index = this.blockAt(y), block = this.blocks[index];
    const line = block.firstLine + Math.floor((y - this.prefix[index]) / this.lineHeight);
    return this.starts[Math.min(block.lastLine - 1, line)];
  }

  reveal(offset: number, align = false): void {
    const line = Math.max(0, upperBound(this.starts, offset) - 1), index = Math.floor(line / BLOCK_LINES);
    if (!this.mounted.has(index) || align) {
      this.root.scrollTop = (TEXT_PADDING + this.prefix[index]) / this.scrollRatio(); this.update();
    }
    if (align) this.alignLine(this.starts[line]);
    this.rememberPosition();
  }

  scrollBy(distance: number, alignToLine = false): void {
    const top = this.root.scrollTop + distance / this.scrollRatio();
    this.root.scrollTop = alignToLine && this.compressed ? Math.ceil(top) : top;
    if (this.compressed) this.positionContent();
  }

  private alignLine(offset: number): void {
    const line = this.content.querySelector<HTMLElement>(`.pptxv-text-line[data-text-start="${offset}"]`);
    if (line) this.scrollBy(line.getBoundingClientRect().top - this.root.getBoundingClientRect().top + 1, true);
  }

  refresh(): void { this.update(true); }

  destroy(): void {
    this.destroyed = true; this.controller.abort(); this.observer?.disconnect();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null; this.mounted.clear(); this.blocks.length = 0; this.prefix = [];
  }

  private readonly schedule = () => {
    if (this.frame !== null || this.destroyed) return;
    this.frame = requestAnimationFrame(() => { this.frame = null; this.update(); });
  };

  private selectVisible(): void {
    if (!this.allSelected) return;
    const selection = this.root.ownerDocument.getSelection();
    const range = this.root.ownerDocument.createRange(); range.selectNodeContents(this.content);
    selection?.removeAllRanges(); selection?.addRange(range);
  }

  private selectionOffset(node: Node, offset: number): number | undefined {
    const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
    const line = element?.closest<HTMLElement>('.pptxv-text-line');
    if (!line || !this.content.contains(line)) return undefined;
    const range = this.root.ownerDocument.createRange(); range.selectNodeContents(line); range.setEnd(node, offset);
    return Number(line.dataset.textStart) + range.toString().length;
  }

  private estimateHeights(from = 0): void {
    this.width = this.root.clientWidth || 800;
    const columns = Math.max(1, Math.floor((this.width - 36 - this.gutterWidth - 14) / this.charWidth));
    let widest = from ? this.widest : 1;
    for (let index = from; index < this.blocks.length; index++) {
      const block = this.blocks[index];
      let rows = 0;
      for (let line = block.firstLine; line < block.lastLine; line++) {
        const start = this.starts[line];
        let end = this.starts[line + 1] ?? this.text.length;
        if (end > start) {
          const last = this.text.charCodeAt(end - 1);
          if (last === 10 || last === 13) end--;
          if (last === 10 && end > start && this.text.charCodeAt(end - 1) === 13) end--;
        }
        const length = end - start; widest = Math.max(widest, length);
        rows += this.options.wrap ? Math.max(1, Math.ceil(length / columns)) : 1;
      }
      block.height = rows * this.lineHeight;
    }
    this.widest = widest;
    this.shell.style.minWidth = this.options.wrap ? '100%' : `${Math.max(this.width, widest * this.charWidth + this.gutterWidth + 50)}px`;
    this.reindex(from);
    this.positionWindow(this.firstBlock, this.firstBlock + this.mounted.size - 1);
  }

  private reindex(from = 0): void {
    this.prefix.length = from + 1;
    for (let index = from; index < this.blocks.length; index++) {
      this.prefix.push(this.prefix[index] + this.blocks[index].height);
    }
    const compressed = this.prefix[this.blocks.length] + 2 * TEXT_PADDING > TEXT_SCROLL_HEIGHT;
    if (compressed !== this.compressed) {
      this.compressed = compressed;
      this.shell.toggleAttribute('data-compressed', compressed);
      this.shell.style.height = compressed ? `${TEXT_SCROLL_HEIGHT}px` : '';
      if (!compressed) this.content.style.top = '';
    }
  }

  private scrollRatio(): number {
    if (!this.compressed) return 1;
    const height = this.viewportHeight;
    return (this.prefix[this.blocks.length] + 2 * TEXT_PADDING - height) / Math.max(1, TEXT_SCROLL_HEIGHT - height);
  }

  private logicalTop(): number { return Math.max(0, this.root.scrollTop * this.scrollRatio() - TEXT_PADDING); }

  private positionContent(): void {
    const physical = this.root.scrollTop;
    // Map the visible blocks onto the track without shrinking their line height.
    this.content.style.top = `${TEXT_PADDING + this.prefix[this.firstBlock] + physical * (1 - this.scrollRatio())}px`;
  }

  private positionWindow(first: number, last: number): void {
    this.firstBlock = first;
    if (this.compressed) this.positionContent();
    else {
      this.before.style.height = `${this.prefix[first]}px`;
      this.after.style.height = `${this.prefix[this.blocks.length] - this.prefix[last + 1]}px`;
    }
  }

  private blockAt(pixel: number): number { return Math.min(this.blocks.length - 1, Math.max(0, upperBound(this.prefix, pixel) - 1)); }

  private update(force = false): void {
    if (this.destroyed) return;
    const height = this.root.clientHeight, resizedHeight = this.compressed && height !== this.viewportHeight;
    const resizedWidth = (this.root.clientWidth || 800) !== this.width;
    const atBottom = this.root.scrollTop > 0 && height > 0 && this.root.scrollHeight > 0
      && this.root.scrollTop + height >= this.root.scrollHeight - 2;
    this.viewportHeight = height;
    let y = this.logicalTop();
    let resizedLine: number | undefined;
    if (resizedWidth || resizedHeight) {
      const line = Math.max(0, upperBound(this.starts, this.anchor) - 1), index = Math.floor(line / BLOCK_LINES);
      resizedLine = this.starts[line];
      if (resizedWidth) this.estimateHeights();
      this.root.scrollTop = (TEXT_PADDING + this.prefix[index]) / this.scrollRatio();
      y = this.logicalTop(); force = true;
    }
    const first = Math.max(0, this.blockAt(y) - 1);
    const last = Math.min(this.blocks.length - 1, this.blockAt(y + (height || 600)) + 1);
    let changed = force;
    for (const [index, view] of this.mounted) {
      if (index < first || index > last) { this.observer?.unobserve(view.body); view.body.remove(); this.mounted.delete(index); changed = true; }
    }
    let next = this.content.firstChild;
    for (let index = first; index <= last; index++) {
      let view = this.mounted.get(index);
      if (!view) {
        const block = this.blocks[index], body = document.createElement('div'), gutter = document.createElement('div'), pre = document.createElement('pre');
        body.className = 'pptxv-native-text-body';
        gutter.className = 'pptxv-native-text-gutter'; gutter.setAttribute('aria-hidden', 'true');
        pre.className = 'pptxv-native-text'; pre.dataset.family = this.options.family; pre.dataset.wrap = String(this.options.wrap);
        if (this.options.language) pre.dataset.language = this.options.language;
        this.options.render(pre, gutter, this.text.slice(block.start, block.end), block.firstLine, block.lastLine - block.firstLine, block.start);
        body.append(gutter, pre); view = { body, pre, start: block.start }; this.mounted.set(index, view);
        this.observer?.observe(body); changed = true;
      }
      if (next !== view.body) this.content.insertBefore(view.body, next);
      next = view.body.nextSibling;
    }
    this.positionWindow(first, last);
    if (changed) this.options.changed();
    const anchor = this.blockAt(y), oldTop = this.prefix[anchor];
    const scrollTop = this.root.scrollTop * this.scrollRatio();
    let measured = false;
    for (const [index, { body }] of this.mounted) {
      const height = body.getBoundingClientRect().height;
      if (height && Math.abs(height - this.blocks[index].height) > .5) { this.blocks[index].height = height; measured = true; }
    }
    if (measured) {
      this.reindex(); this.positionWindow(first, last);
      this.root.scrollTop = atBottom ? this.root.scrollHeight : (scrollTop + this.prefix[anchor] - oldTop) / this.scrollRatio();
      if (this.compressed) this.positionContent();
      this.schedule();
    }
    if (resizedLine !== undefined) {
      this.alignLine(resizedLine);
      this.schedule();
    }
    if (changed) this.selectVisible();
    this.rememberPosition();
  }
}

function upperBound(values: ArrayLike<number>, value: number): number {
  let low = 0, high = values.length;
  while (low < high) { const mid = (low + high) >>> 1; if (values[mid] <= value) low = mid + 1; else high = mid; }
  return low;
}
