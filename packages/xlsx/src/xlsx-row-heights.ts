import type { ParsedRowHeight, ParsedRowHeightSource } from './types';
import type { VisibleTracks } from './visible-tracks';

const maxRowHeightPoints = 409.5;
export const XLSX_MAX_ROW_HEIGHT = maxRowHeightPoints * 4 / 3;

export function xlsxRowHeight(raw: unknown, custom: unknown, records?: Map<number, ParsedRowHeight>,
  defaults?: ParsedRowHeight): ParsedRowHeight | undefined {
  const points = typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  const height = Number.isFinite(points) && points >= 0 && points <= maxRowHeightPoints ? points * 4 / 3 : undefined;
  const fixed = custom === '1' || custom === 'true' ? true
    : custom === '0' || custom === 'false' || height !== undefined ? false : undefined;
  if (height === undefined && fixed === undefined) return undefined;
  // A later declaration for the same row can reset an override to the default.
  if (height !== 0 && defaults && height === defaults.height && fixed === defaults.fixed) return undefined;
  if (!records || height === 0) return { height, fixed };
  // Zero-height rows are hidden. The sign distinguishes fixed and automatic records for other heights.
  const key = (height ?? Infinity) * (fixed ? -1 : 1);
  const existing = records.get(key);
  if (existing) return existing;
  const record = { height, fixed };
  if (records.size < 128) records.set(key, Object.freeze(record));
  return record;
}

export function sourceRowHeight(source: ParsedRowHeightSource | undefined, row: number): number | undefined {
  const height = source?.rows.get(row)?.height ?? source?.height;
  return height === undefined ? undefined : Math.max(1, height);
}

export function fixedRowHeight(source: ParsedRowHeightSource | undefined, row: number): boolean {
  return source?.rows.get(row)?.fixed ?? source?.fixed ?? false;
}

/** Read-only row records with one byte per row in the stored span. */
export class PackedXlsxRowHeights implements ReadonlyMap<number, ParsedRowHeight> {
  readonly #codes: Uint8Array;
  constructor(readonly size: number, private readonly firstRow: number, codes: Uint8Array,
    private readonly records: readonly ParsedRowHeight[]) {
    this.#codes = codes;
  }

  get byteLength(): number { return this.#codes.byteLength + this.records.length * 64; }

  get(row: number): ParsedRowHeight | undefined {
    return this.records[this.#codes[row - this.firstRow] - 1];
  }

  has(row: number): boolean { return Boolean(this.get(row)); }

  denseHeightBlocks(tracks: VisibleTracks, blockRows: number, baseline: number, threshold: number) {
    if (this.size < threshold) return;
    const heights = [baseline, ...this.records.map(record => Math.max(1, record.height ?? baseline))];
    let overrides = 0;
    const end = this.firstRow + this.#codes.length - 1;
    visible: for (const { first, last } of tracks.visibleRanges(this.firstRow, end)) {
      for (let index = first - this.firstRow; index <= last - this.firstRow; index++) {
        if (heights[this.#codes[index]] !== baseline && ++overrides === threshold) break visible;
      }
    }
    if (overrides < threshold) return;

    const sums = new Float64Array(Math.ceil(tracks.count / blockRows) + 1);
    let ordinal = 0;
    for (const { first, last } of tracks.visibleRanges(1, tracks.sourceCount)) {
      for (let row = first; row <= last; row++, ordinal++) {
        const code = this.#codes[row - this.firstRow] ?? 0;
        sums[Math.floor(ordinal / blockRows) + 1] += heights[code];
      }
    }
    const codes = this.#codes, firstRow = this.firstRow;
    return { sums, height: (row: number) => heights[codes[row - firstRow] ?? 0] };
  }

  *entries(): MapIterator<[number, ParsedRowHeight]> {
    for (let index = 0; index < this.#codes.length; index++) {
      const code = this.#codes[index];
      if (code) yield [this.firstRow + index, this.records[code - 1]];
    }
  }

  [Symbol.iterator](): MapIterator<[number, ParsedRowHeight]> { return this.entries(); }
  *keys(): MapIterator<number> { for (const [row] of this) yield row; }
  *values(): MapIterator<ParsedRowHeight> { for (const [, record] of this) yield record; }

  forEach(callback: (record: ParsedRowHeight, row: number, map: ReadonlyMap<number, ParsedRowHeight>) => void,
    thisArg?: unknown): void {
    for (const [row, record] of this) callback.call(thisArg, record, row, this);
  }

  clone(): PackedXlsxRowHeights {
    return new PackedXlsxRowHeights(this.size, this.firstRow, this.#codes, this.records.map(record => Object.freeze({ ...record })));
  }
}

export function packRowHeights(rows: ReadonlyMap<number, ParsedRowHeight>): PackedXlsxRowHeights | undefined {
  if (rows.size < 4096) return undefined;
  const ids = new Map<ParsedRowHeight, number>();
  const first = rows.keys().next().value!;
  let last = 0;
  for (const [row, record] of rows) {
    // Keep source order and avoid scanning wide gaps in sparse worksheets.
    if (row <= last || row - first >= 2 * rows.size) return undefined;
    last = row;
    if (!ids.has(record)) {
      if (ids.size === 255 || !Object.isFrozen(record)) return undefined;
      ids.set(record, ids.size + 1);
    }
  }
  const codes = new Uint8Array(last - first + 1);
  for (const [row, record] of rows) codes[row - first] = ids.get(record)!;
  return new PackedXlsxRowHeights(rows.size, first, codes, [...ids.keys()]);
}
