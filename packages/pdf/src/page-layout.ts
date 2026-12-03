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
  private sizes: Map<number, PageSize> | Float64Array = new Map();
  private readonly deltas = new Map<number, number>();
  private denseDeltas?: Float64Array;
  private fitScale: PageScale = () => 1;
  private zoom = 1;
  private defaultHeight: number;

  constructor(readonly count: number, private readonly first: PageSize) {
    this.defaultHeight = first.height;
  }

  size(index: number): PageSize {
    const sizes = this.sizes;
    if (sizes instanceof Map) return sizes.get(index) ?? this.first;
    const width = sizes[index * 2], height = sizes[index * 2 + 1];
    return width === undefined || (width === this.first.width && height === this.first.height) ? this.first : { width, height };
  }

  scaleFor(index: number): number {
    const { width, height } = this.size(index);
    return this.fitScale(width, height) * this.zoom;
  }

  height(index: number): number { return this.fittedHeight(index) * this.zoom; }

  private fittedHeight(index: number): number {
    const size = this.size(index);
    return size === this.first ? this.defaultHeight : size.height * this.fitScale(size.width, size.height);
  }

  offset(index: number): number {
    let height = index * this.defaultHeight;
    for (let at = this.denseDeltas || this.deltas.size ? index : 0; at > 0; at -= lowBit(at)) height += this.deltaAt(at);
    return height * this.zoom + index * PDF_PAGE_GAP;
  }

  get totalHeight(): number { return this.offset(this.count) - PDF_PAGE_GAP; }

  resize(scale: PageScale): void {
    this.fitScale = scale;
    this.defaultHeight = this.first.height * scale(this.first.width, this.first.height);
    this.deltas.clear();
    // A linear rebuild examines at most twice as many nodes as known size variations.
    const sizes = this.sizes;
    const useLinearBuild = sizes instanceof Float64Array || this.count <= 2 * sizes.size;
    if (useLinearBuild) this.denseDeltas?.fill(0);
    else this.denseDeltas = undefined;
    let changed = false;
    const storeDelta = (index: number, width: number, height: number) => {
      const delta = height * scale(width, height) - this.defaultHeight;
      if (!delta) return;
      changed = true;
      if (useLinearBuild) this.addDelta(index + 1, delta);
      else this.addHeight(index, delta);
    };
    if (sizes instanceof Float64Array) {
      for (let index = 0; index < this.count; index++) {
        const width = sizes[index * 2], height = sizes[index * 2 + 1];
        if (width !== this.first.width || height !== this.first.height) storeDelta(index, width, height);
      }
    } else {
      for (const [index, { width, height }] of sizes) storeDelta(index, width, height);
    }
    if (!changed) { this.denseDeltas = undefined; return; }
    this.packDeltas();
    if (useLinearBuild) {
      for (let at = 1; at <= this.count; at++) {
        const delta = this.deltaAt(at);
        if (!delta) continue;
        // A node's children have already contributed their sums.
        const parent = at + lowBit(at);
        if (parent <= this.count) this.addDelta(parent, delta);
      }
      this.packDeltas();
    }
  }

  setZoom(zoom: number): void { this.zoom = zoom; }

  measure(index: number, width: number, height: number): boolean {
    const previous = this.size(index);
    if (previous.width === width && previous.height === height) return false;
    const oldHeight = this.fittedHeight(index);
    const sizes = this.sizes;
    if (sizes instanceof Float64Array) {
      sizes[index * 2] = width;
      sizes[index * 2 + 1] = height;
    } else {
      if (width === this.first.width && height === this.first.height) sizes.delete(index);
      else sizes.set(index, { width, height });
    }
    this.addHeight(index, this.fittedHeight(index) - oldHeight);
    this.packDeltas();
    if (sizes instanceof Map && sizes.size >= Math.max(64, this.count / 2) && this.count < 0x40000000) this.packSizes(sizes);
    return true;
  }

  private packSizes(sizes: Map<number, PageSize>): void {
    // Reserve two doubles per page only once at least half the pages have measured differences.
    const packed = new Float64Array(this.count * 2);
    for (let index = 0; index < this.count; index++) {
      packed[index * 2] = this.first.width;
      packed[index * 2 + 1] = this.first.height;
    }
    for (const [index, { width, height }] of sizes) {
      packed[index * 2] = width;
      packed[index * 2 + 1] = height;
    }
    this.sizes = packed;
  }

  private addHeight(index: number, delta: number): void {
    if (!delta) return;
    for (let at = index + 1; at <= this.count; at += lowBit(at)) {
      this.addDelta(at, delta);
    }
  }

  private addDelta(at: number, delta: number): void {
    if (this.denseDeltas) { this.denseDeltas[at] += delta; return; }
    const sum = (this.deltas.get(at) ?? 0) + delta;
    if (sum) this.deltas.set(at, sum);
    else this.deltas.delete(at);
  }

  private deltaAt(at: number): number {
    return this.denseDeltas?.[at] ?? this.deltas.get(at) ?? 0;
  }

  private packDeltas(): void {
    if (this.denseDeltas || this.count >= 0x80000000 || this.deltas.size < Math.max(64, this.count / 4)) return;
    // With enough populated nodes, contiguous doubles cost less than Map entries.
    const dense = new Float64Array(this.count + 1);
    for (const [at, delta] of this.deltas) dense[at] = delta;
    this.denseDeltas = dense;
    this.deltas.clear();
  }

  firstAfter(pixel: number): number {
    let index = 0;
    if (!this.denseDeltas && !this.deltas.size) {
      const spacing = this.defaultHeight * this.zoom + PDF_PAGE_GAP;
      index = Math.max(0, Math.min(this.count, Math.floor((pixel + PDF_PAGE_GAP) / spacing)));
    } else {
      let prefixDelta = 0;
      // Each aligned block extends the prefix with a single stored delta.
      for (let step = 2 ** Math.floor(Math.log2(this.count)); step >= 1; step /= 2) {
        const next = index + step;
        if (next > this.count) continue;
        const delta = prefixDelta + this.deltaAt(next);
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
