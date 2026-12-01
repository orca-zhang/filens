export const PDF_PAGE_GAP = 16;
// Keep the physical scroll track within browser layout limits.
export const PDF_SCROLL_HEIGHT = 8_000_000;

interface PageSize { width: number; height: number }
type PageScale = (width: number, height: number) => number;

function lowBit(index: number): number {
  const low = (index & -index) >>> 0;
  const high = index / 0x100000000;
  return low || 0x100000000 * (high & -high);
}

/** Unknown pages use the first page's dimensions. Track fitted height differences before zoom. */
export class PdfPageLayout {
  private readonly sizes = new Map<number, PageSize>();
  private readonly deltas = new Map<number, number>();
  private fitScale: PageScale = () => 1;
  private zoom = 1;
  private defaultHeight: number;

  constructor(readonly count: number, private readonly first: PageSize) {
    this.defaultHeight = first.height;
  }

  size(index: number): PageSize { return this.sizes.get(index) ?? this.first; }

  scaleFor(index: number): number {
    const { width, height } = this.size(index);
    return this.fitScale(width, height) * this.zoom;
  }

  height(index: number): number { return this.fittedHeight(index) * this.zoom; }

  private fittedHeight(index: number): number {
    const size = this.sizes.get(index);
    return size ? size.height * this.fitScale(size.width, size.height) : this.defaultHeight;
  }

  offset(index: number): number {
    let height = index * this.defaultHeight;
    for (let at = this.deltas.size ? index : 0; at > 0; at -= lowBit(at)) height += this.deltas.get(at) ?? 0;
    return height * this.zoom + index * PDF_PAGE_GAP;
  }

  get totalHeight(): number { return this.offset(this.count) - PDF_PAGE_GAP; }

  resize(scale: PageScale): void {
    this.fitScale = scale;
    this.defaultHeight = this.first.height * scale(this.first.width, this.first.height);
    this.deltas.clear();
    // A linear rebuild examines at most twice as many nodes as known size variations.
    const useLinearBuild = this.count <= 2 * this.sizes.size;
    for (const index of this.sizes.keys()) {
      const delta = this.fittedHeight(index) - this.defaultHeight;
      if (useLinearBuild) {
        if (delta) this.deltas.set(index + 1, delta);
      } else this.addHeight(index, delta);
    }
    if (!useLinearBuild || !this.deltas.size) return;
    for (let at = 1; at <= this.count; at++) {
      const delta = this.deltas.get(at);
      if (!delta) continue;
      // A node's children have already contributed their sums.
      const parent = at + lowBit(at);
      if (parent <= this.count) this.addDelta(parent, delta);
    }
  }

  setZoom(zoom: number): void { this.zoom = zoom; }

  measure(index: number, width: number, height: number): boolean {
    const previous = this.size(index);
    if (previous.width === width && previous.height === height) return false;
    const oldHeight = this.fittedHeight(index);
    if (width === this.first.width && height === this.first.height) this.sizes.delete(index);
    else this.sizes.set(index, { width, height });
    this.addHeight(index, this.fittedHeight(index) - oldHeight);
    return true;
  }

  private addHeight(index: number, delta: number): void {
    if (!delta) return;
    for (let at = index + 1; at <= this.count; at += lowBit(at)) {
      this.addDelta(at, delta);
    }
  }

  private addDelta(at: number, delta: number): void {
    const sum = (this.deltas.get(at) ?? 0) + delta;
    if (sum) this.deltas.set(at, sum);
    else this.deltas.delete(at);
  }

  firstAfter(pixel: number): number {
    let index = 0;
    if (!this.deltas.size) {
      const spacing = this.defaultHeight * this.zoom + PDF_PAGE_GAP;
      index = Math.max(0, Math.min(this.count, Math.floor((pixel + PDF_PAGE_GAP) / spacing)));
    } else {
      let prefixDelta = 0;
      // Each aligned block extends the prefix with a single stored delta.
      for (let step = 2 ** Math.floor(Math.log2(this.count)); step >= 1; step /= 2) {
        const next = index + step;
        if (next > this.count) continue;
        const delta = prefixDelta + (this.deltas.get(next) ?? 0);
        const end = (next * this.defaultHeight + delta) * this.zoom + next * PDF_PAGE_GAP - PDF_PAGE_GAP;
        if (end <= pixel) {
          index = next;
          prefixDelta = delta;
        }
      }
    }
    // Match offset() rounding at exact page boundaries.
    if ((!index || this.offset(index) - PDF_PAGE_GAP <= pixel)
      && (index === this.count || this.offset(index + 1) - PDF_PAGE_GAP > pixel)) return index;

    let low = 0, high = this.count;
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      if (this.offset(middle + 1) - PDF_PAGE_GAP <= pixel) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}
