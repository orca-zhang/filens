import { VisibleTracks } from './visible-tracks';

const DEFAULT_WIDTH = 96;
const BLOCK_SIZE = 128;

/** Prefix widths keep horizontal windows and merged fragments in source coordinates. */
export class ColumnWidths {
  private readonly offsets?: Float64Array;
  private blockGrowth?: Float64Array;
  widest = DEFAULT_WIDTH;

  constructor(readonly count: number, source?: readonly number[], readonly tracks = new VisibleTracks(count),
    minimums?: ReadonlyMap<number, number>) {
    if (!source) return;
    this.offsets = new Float64Array(tracks.count + 1);
    for (let index = 0; index < tracks.count; index++) {
      const column = tracks.source(index + 1);
      const width = source[column - 1];
      const resolved = Math.max(Number.isFinite(width) && width > 0 ? width : DEFAULT_WIDTH, minimums?.get(column) ?? 0);
      this.offsets[index + 1] = this.offsets[index] + resolved;
      this.widest = Math.max(this.widest, resolved);
    }
  }

  before(column: number): number {
    const index = this.tracks.before(column);
    return this.offsets ? this.offset(index) : index * DEFAULT_WIDTH;
  }

  width(column: number): number { return this.before(column + 1) - this.before(column); }

  widen(column: number, width: number): void {
    const offsets = this.offsets;
    if (!offsets || !Number.isFinite(width)) return;
    const start = this.tracks.before(column), end = this.tracks.before(column + 1);
    if (start === end) return;
    const delta = width - (this.offset(end) - this.offset(start));
    if (!(delta > 0)) return;
    this.widest = Math.max(this.widest, width);
    // Shift the local suffix and record one offset per later block.
    const block = Math.floor(end / BLOCK_SIZE), next = (block + 1) * BLOCK_SIZE;
    const stop = Math.min(next, offsets.length);
    for (let i = end; i < stop; i++) offsets[i] += delta;
    if (next >= offsets.length) return;
    const growth = this.blockGrowth ??= new Float64Array(Math.ceil(offsets.length / BLOCK_SIZE));
    for (let i = block + 1; i < growth.length; i++) growth[i] += delta;
  }

  private offset(index: number): number {
    return this.offsets![index] + (this.blockGrowth?.[Math.floor(index / BLOCK_SIZE)] ?? 0);
  }

  at(pixel: number): number {
    pixel = Math.max(0, pixel) || 0;
    const count = this.tracks.count;
    if (!count) return this.count + 1;
    if (!this.offsets) return this.tracks.source(Math.min(count, Math.floor(pixel / DEFAULT_WIDTH) + 1));
    let low = 1, high = count;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.offset(middle) <= pixel) low = middle + 1;
      else high = middle;
    }
    return this.tracks.source(low);
  }
}
