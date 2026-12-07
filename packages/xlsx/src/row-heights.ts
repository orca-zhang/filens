import { VisibleTracks } from './visible-tracks';
import { fixedRowHeight, sourceRowHeight } from './xlsx-row-heights';
import type { ParsedRowHeightSource } from './types';

const DENSE_BLOCK_ROWS = 16;

/** Prefix heights support sparse measurement updates and pixel-to-row lookup without a full scan on scroll. */
export class RowHeights {
  private readonly values?: Float64Array;
  private readonly tree?: Float64Array;
  private readonly measured = new Map<number, number>();
  private readonly deltas = new Map<number, number>();
  private readonly baseline: number;

  constructor(readonly count: number, private readonly source?: readonly number[], measured?: ReadonlyMap<number, number>,
    private readonly tracks = new VisibleTracks(count), private readonly xlsxSource?: ParsedRowHeightSource) {
    this.baseline = Math.max(1, xlsxSource?.height ?? 26);
    if (!source && !this.hasDenseOverrides()) {
      for (const [row, { height }] of xlsxSource?.rows ?? []) {
        if (height === undefined || !tracks.includes(row)) continue;
        const pixels = Math.max(1, height);
        if (pixels !== this.baseline) this.update(tracks.before(row + 1), pixels, pixels - this.baseline);
      }
      for (const [row, height] of measured ?? []) this.set(row, height);
      return;
    }
    this.values = new Float64Array(tracks.count);
    this.tree = new Float64Array(Math.ceil(tracks.count / DENSE_BLOCK_ROWS) + 1);
    let ordinal = 1;
    for (const { first, last } of tracks.visibleRanges(1, tracks.sourceCount)) {
      for (let row = first; row <= last; row++, ordinal++) {
        const minimum = this.minimum(row);
        const height = source && measured?.get(row);
        const value = height !== undefined && Number.isFinite(height) && !fixedRowHeight(xlsxSource, row)
          ? Math.max(minimum, height) : minimum;
        this.values[ordinal - 1] = value;
        this.tree[Math.ceil(ordinal / DENSE_BLOCK_ROWS)] += value;
      }
    }
    // Retain exact row heights and index just the block totals.
    for (let block = 1; block < this.tree.length; block++) {
      const parent = block + (block & -block);
      if (parent < this.tree.length) this.tree[parent] += this.tree[block];
    }
    if (!source) for (const [row, height] of measured ?? []) this.set(row, height);
  }

  private hasDenseOverrides(): boolean {
    const rows = this.xlsxSource?.rows;
    // Packed heights cost less than the sparse maps once enough visible rows differ.
    const threshold = Math.max(64, Math.ceil(this.tracks.count / 4));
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
    return index < this.tracks.before(row + 1) ? this.values?.[index] ?? this.measured.get(index + 1) ?? this.baseline : 0;
  }

  before(row: number): number {
    let index = this.tracks.before(row);
    let sum = 0;
    if (this.values) {
      const end = index;
      index = Math.floor(index / DENSE_BLOCK_ROWS);
      for (let i = index * DENSE_BLOCK_ROWS; i < end; i++) sum += this.values[i];
    } else sum = index * this.baseline;
    for (; index > 0; index -= index & -index) sum += this.tree?.[index] ?? this.deltas.get(index) ?? 0;
    return sum;
  }

  set(row: number, height: number): boolean {
    if (!Number.isInteger(row) || row < 1 || row > this.count || !Number.isFinite(height) || fixedRowHeight(this.xlsxSource, row)) return false;
    const ordinal = this.tracks.before(row + 1);
    if (ordinal === this.tracks.before(row)) return false;
    height = Math.max(this.minimum(row), height);
    const delta = height - (this.values?.[ordinal - 1] ?? this.measured.get(ordinal) ?? this.baseline);
    if (Math.abs(delta) < .25) return false;
    this.update(ordinal, height, delta);
    return true;
  }

  minimum(row: number): number {
    const height = this.source?.[row - 1];
    return sourceRowHeight(this.xlsxSource, row) ?? (height !== undefined && height > 0 && Number.isFinite(height)
      ? Math.max(1, height) : this.baseline);
  }

  private update(ordinal: number, height: number, delta: number): void {
    if (this.values && this.tree) {
      this.values[ordinal - 1] = height;
      for (let index = Math.ceil(ordinal / DENSE_BLOCK_ROWS); index < this.tree.length; index += index & -index) {
        this.tree[index] += delta;
      }
      return;
    }
    if (height === this.baseline) this.measured.delete(ordinal);
    else this.measured.set(ordinal, height);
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
    if (this.values) {
      index *= DENSE_BLOCK_ROWS;
      const end = Math.min(index + DENSE_BLOCK_ROWS, count);
      while (index < end && sum + this.values[index] <= pixel) sum += this.values[index++];
    }
    return this.tracks.source(Math.min(count, index + 1));
  }
}
