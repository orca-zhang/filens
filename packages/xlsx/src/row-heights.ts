import { VisibleTracks } from './visible-tracks';
import { fixedRowHeight, PackedXlsxRowHeights, sourceRowHeight } from './xlsx-row-heights';
import type { ParsedRowHeightSource } from './types';

const DENSE_BLOCK_ROWS = 16;

/** Prefix heights support sparse measurement updates and pixel-to-row lookup without a full scan on scroll. */
export class RowHeights {
  private readonly values?: Float64Array;
  private readonly tree?: Float64Array;
  private readonly packedHeight?: (row: number) => number;
  private readonly measured = new Map<number, number>();
  private readonly deltas = new Map<number, number>();
  private readonly baseline: number;

  constructor(readonly count: number, private readonly source?: readonly number[], measured?: ReadonlyMap<number, number>,
    private readonly tracks = new VisibleTracks(count), private readonly xlsxSource?: ParsedRowHeightSource) {
    this.baseline = Math.max(1, xlsxSource?.height ?? 26);
    const threshold = Math.max(64, Math.ceil(tracks.count / 4));
    const packed = !source && xlsxSource?.rows instanceof PackedXlsxRowHeights ? xlsxSource.rows : undefined;
    const blockHeights = packed?.denseHeightBlocks(tracks, DENSE_BLOCK_ROWS, this.baseline, threshold);
    if (!source && !blockHeights && (packed || !this.hasDenseOverrides(threshold))) {
      for (const [row, { height }] of xlsxSource?.rows ?? []) {
        if (height === undefined || !tracks.includes(row)) continue;
        const pixels = Math.max(1, height);
        if (pixels !== this.baseline) this.update(tracks.before(row + 1), pixels, pixels - this.baseline);
      }
      for (const [row, height] of measured ?? []) this.set(row, height);
      return;
    }
    this.packedHeight = blockHeights?.height;
    const tree = this.tree = blockHeights?.sums ?? new Float64Array(Math.ceil(tracks.count / DENSE_BLOCK_ROWS) + 1);
    if (!blockHeights) {
      const values = this.values = new Float64Array(tracks.count);
      let ordinal = 1;
      for (const { first, last } of tracks.visibleRanges(1, tracks.sourceCount)) {
        for (let row = first; row <= last; row++, ordinal++) {
          const minimum = this.minimum(row);
          const height = source && measured?.get(row);
          const value = height !== undefined && Number.isFinite(height) && !fixedRowHeight(xlsxSource, row)
            ? Math.max(minimum, height) : minimum;
          values[ordinal - 1] = value;
          tree[Math.ceil(ordinal / DENSE_BLOCK_ROWS)] += value;
        }
      }
    }
    for (let block = 1; block < tree.length; block++) {
      const parent = block + (block & -block);
      if (parent < tree.length) tree[parent] += tree[block];
    }
    if (!source) for (const [row, height] of measured ?? []) this.set(row, height);
  }

  private hasDenseOverrides(threshold: number): boolean {
    const rows = this.xlsxSource?.rows;
    // Packed heights cost less than the sparse maps once enough visible rows differ.
    if (!rows || rows.size < threshold) return false;
    let overrides = 0;
    for (const [row, { height }] of rows) {
      if (height !== undefined && Math.max(1, height) !== this.baseline && this.tracks.includes(row)
        && ++overrides >= threshold) return true;
    }
    return false;
  }

  height(row: number): number {
    const index = this.tracks.before(row);
    return index < this.tracks.before(row + 1)
      ? this.values?.[index] ?? this.measured.get(index + 1) ?? (this.tree ? this.minimum(row) : this.baseline) : 0;
  }

  before(row: number): number {
    let index = this.tracks.before(row);
    let sum = 0;
    if (this.tree) {
      const end = index;
      index = Math.floor(index / DENSE_BLOCK_ROWS);
      const start = index * DENSE_BLOCK_ROWS;
      const sourceOffset = this.sourceOffset(start, end);
      for (let i = start; i < end; i++) sum += this.indexedHeight(i, sourceOffset);
    } else sum = index * this.baseline;
    for (; index > 0; index -= index & -index) sum += this.tree?.[index] ?? this.deltas.get(index) ?? 0;
    return sum;
  }

  set(row: number, height: number): boolean {
    if (!Number.isInteger(row) || row < 1 || row > this.count || !Number.isFinite(height) || fixedRowHeight(this.xlsxSource, row)) return false;
    const ordinal = this.tracks.before(row + 1);
    if (ordinal === this.tracks.before(row)) return false;
    const minimum = this.minimum(row);
    height = Math.max(minimum, height);
    const delta = height - (this.values?.[ordinal - 1] ?? this.measured.get(ordinal) ?? (this.tree ? minimum : this.baseline));
    if (Math.abs(delta) < .25) return false;
    this.update(ordinal, height, delta, minimum);
    return true;
  }

  minimum(row: number): number {
    if (this.packedHeight) return this.packedHeight(row);
    const height = this.source?.[row - 1];
    return sourceRowHeight(this.xlsxSource, row) ?? (height !== undefined && height > 0 && Number.isFinite(height)
      ? Math.max(1, height) : this.baseline);
  }

  private sourceOffset(first: number, end: number): number | undefined {
    if (!this.packedHeight || first >= end) return;
    const { tracks } = this;
    if (tracks.count === tracks.sourceCount) return 1;
    const row = tracks.source(first + 1);
    // Most block fragments contain no hidden rows and can use consecutive source positions.
    if (tracks.source(end) - row === end - first - 1) return row - first;
  }

  private indexedHeight(index: number, sourceOffset: number | undefined): number {
    return this.values?.[index] ?? this.measured.get(index + 1)
      ?? this.packedHeight!(sourceOffset === undefined ? this.tracks.source(index + 1) : index + sourceOffset);
  }

  private update(ordinal: number, height: number, delta: number, minimum = this.baseline): void {
    if (this.values) this.values[ordinal - 1] = height;
    else if (height === (this.tree ? minimum : this.baseline)) this.measured.delete(ordinal);
    else this.measured.set(ordinal, height);
    if (this.tree) {
      for (let index = Math.ceil(ordinal / DENSE_BLOCK_ROWS); index < this.tree.length; index += index & -index) {
        this.tree[index] += delta;
      }
      return;
    }
    for (let index = ordinal; index <= this.tracks.count; index += index & -index) {
      const next = (this.deltas.get(index) ?? 0) + delta;
      if (next) this.deltas.set(index, next);
      else this.deltas.delete(index);
    }
  }

  at(pixel: number): number {
    const count = this.tracks.count;
    if (!count) return this.count + 1;
    const blocks = this.tree ? this.tree.length - 1 : count;
    let index = 0, sum = 0, bit = 1;
    while (bit * 2 <= blocks) bit *= 2;
    for (; bit; bit >>= 1) {
      const next = index + bit;
      if (next > blocks) continue;
      const height = this.tree?.[next] ?? bit * this.baseline + (this.deltas.get(next) ?? 0);
      if (sum + height <= pixel) { index = next; sum += height; }
    }
    if (this.tree) {
      index *= DENSE_BLOCK_ROWS;
      const end = Math.min(index + DENSE_BLOCK_ROWS, count);
      const sourceOffset = this.sourceOffset(index, end);
      for (; index < end; index++) {
        const height = this.indexedHeight(index, sourceOffset);
        if (!(sum + height <= pixel)) break;
        sum += height;
      }
    }
    return this.tracks.source(Math.min(count, index + 1));
  }
}
