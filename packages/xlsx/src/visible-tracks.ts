import type { ParsedSheet, ParsedTrackRange } from './types';

/** Account for the heading track when mapping source coordinates to table coordinates. */
export function sheetHeadingOffset(sheet: ParsedSheet): number {
  return sheet.showRowColHeaders === false ? 0 : 1;
}

/** Translate between source coordinates and visible ordinals without expanding hidden intervals. */
export class VisibleTracks {
  readonly count: number;
  private readonly blocks?: Uint32Array | Float64Array;

  constructor(readonly sourceCount: number, hidden?: readonly ParsedTrackRange[]) {
    this.count = sourceCount;
    if (!hidden?.length) return;
    const valid = ({ first, last }: ParsedTrackRange) => Number.isSafeInteger(first) && Number.isSafeInteger(last)
      && first <= last && last >= 1 && first <= sourceCount;
    let previous = -Infinity, ordered = true;
    for (const interval of hidden) {
      if (!interval || interval.first < previous || !valid(interval)) { ordered = false; break; }
      previous = interval.first;
    }
    const intervals = ordered ? hidden : hidden.filter(valid).sort((a, b) => a.first - b.first);
    if (!intervals.length) return;
    let first = 1, through = 0, end = 0;
    // Each visible block stores its bounds and cumulative visible count.
    const Storage = (sourceCount >>> 0) === sourceCount ? Uint32Array : Float64Array;
    const blocks = new Storage(3 * (intervals.length + 1));
    const add = (last: number) => {
      if (first > last) return;
      through += last - first + 1;
      blocks[end++] = first;
      blocks[end++] = last;
      blocks[end++] = through;
    };
    for (const interval of intervals) {
      add(interval.first - 1);
      first = Math.max(first, interval.last + 1);
    }
    add(sourceCount);
    this.count = through;
    this.blocks = end * 2 < blocks.length ? blocks.slice(0, end) : blocks.subarray(0, end);
  }

  before(source: number): number {
    const { blocks } = this;
    if (!blocks) return Math.min(this.count, Math.max(0, source - 1));
    const offset = firstAtLeast(blocks, source, 1);
    return offset < blocks.length ? (offset ? blocks[offset - 1] : 0) + Math.max(0, source - blocks[offset]) : this.count;
  }

  source(ordinal: number): number {
    if (ordinal > this.count) return this.sourceCount + 1;
    const { blocks } = this;
    if (!blocks) return ordinal;
    const offset = firstAtLeast(blocks, ordinal, 2);
    return offset < blocks.length ? blocks[offset] + ordinal - (offset ? blocks[offset - 1] : 0) - 1 : this.sourceCount + 1;
  }

  includes(source: number): boolean {
    return this.before(source + 1) > this.before(source);
  }

  *visibleRanges(first: number, last: number): Iterable<ParsedTrackRange> {
    first = Math.max(1, first);
    last = Math.min(last, this.sourceCount);
    if (first > last) return;
    const blocks = this.blocks;
    if (!blocks) { yield { first, last }; return; }
    for (let offset = firstAtLeast(blocks, first, 1); offset < blocks.length && blocks[offset] <= last; offset += 3) {
      yield { first: Math.max(first, blocks[offset]), last: Math.min(last, blocks[offset + 1]) };
    }
  }

  *excludedRanges(first: number, last: number): Iterable<ParsedTrackRange> {
    let next = Math.max(1, first);
    last = Math.min(last, this.sourceCount);
    for (const range of this.visibleRanges(next, last)) {
      if (next < range.first) yield { first: next, last: range.first - 1 };
      next = range.last + 1;
    }
    if (next <= last) yield { first: next, last };
  }
}

function firstAtLeast(blocks: Uint32Array | Float64Array, value: number, field: 1 | 2): number {
  let low = 0, high = blocks.length / 3;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (blocks[middle * 3 + field] < value) low = middle + 1;
    else high = middle;
  }
  return low * 3;
}

const tracks = new WeakMap<ParsedSheet, { rows: VisibleTracks; columns: VisibleTracks;
  hiddenRows?: readonly ParsedTrackRange[]; hiddenColumns?: readonly ParsedTrackRange[] }>();
export function sheetTracks(sheet: ParsedSheet) {
  const rows = Math.max(1, sheet.rowCount), columns = Math.max(1, sheet.columnCount);
  const { hiddenRows, hiddenColumns } = sheet;
  const known = tracks.get(sheet);
  const knownRows = known?.rows.sourceCount === rows && known.hiddenRows === hiddenRows ? known.rows : undefined;
  const knownColumns = known?.columns.sourceCount === columns && known.hiddenColumns === hiddenColumns ? known.columns : undefined;
  if (known && knownRows && knownColumns) return known;
  const next = {
    rows: knownRows ?? new VisibleTracks(rows, hiddenRows),
    columns: knownColumns ?? new VisibleTracks(columns, hiddenColumns),
    hiddenRows, hiddenColumns
  };
  tracks.set(sheet, next);
  return next;
}

export function appendTrack(ranges: ParsedTrackRange[], index: number): void {
  const previous = ranges.at(-1);
  if (previous?.last === index - 1) previous.last = index;
  else ranges.push({ first: index, last: index });
}

export { appendTrack as addHiddenTrack };
