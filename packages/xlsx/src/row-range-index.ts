import type { ParsedMerge } from './types';

const rangesPerLeaf = 16;
const compareStarts = (a: ParsedMerge, b: ParsedMerge) => a.firstRow - b.firstRow || a.firstColumn - b.firstColumn;
export const validatedWorksheetMerges = new WeakSet<ParsedMerge[]>();

/** Visit intersecting ranges without allocating entries for covered cells. */
export class RowRangeIndex<T extends ParsedMerge> {
  private readonly ranges: T[];
  private readonly ends?: Float64Array;
  private readonly size: number;
  private columns?: { first: Uint16Array; last: Uint16Array } | 'shared' | false;

  constructor(ranges: T[], reuseOrderedRanges: boolean | 'sorted' = false) {
    if (!reuseOrderedRanges) ranges.sort(compareStarts);
    else if (reuseOrderedRanges !== 'sorted' && !ranges.every((range, i) => !i || compareStarts(ranges[i - 1], range) <= 0)) {
      ranges = ranges.slice().sort(compareStarts);
    }
    this.ranges = ranges;
    let size = 1;
    while (size * rangesPerLeaf < ranges.length) size *= 2;
    this.size = size;
    // When end rows are ordered, the final range already gives each subtree's maximum.
    if (ranges.every((range, i) => !i || range.lastRow >= ranges[i - 1].lastRow)) return;
    const ends = this.ends = new Float64Array(size * 2);
    for (let i = 0; i < ranges.length; i++) {
      const leaf = size + Math.floor(i / rangesPerLeaf);
      ends[leaf] = Math.max(ends[leaf], ranges[i].lastRow);
    }
    for (let node = size - 1; node; node--) ends[node] = Math.max(ends[node * 2], ends[node * 2 + 1]);
  }

  forEach(firstRow: number, lastRow: number, callback: (range: T) => unknown,
    columns?: readonly [firstColumn: number, lastColumn: number]): boolean {
    const firstColumn = columns?.[0] ?? -Infinity, lastColumn = columns?.[1] ?? Infinity;
    const { ranges, ends } = this, count = ranges.length;
    const columnIndex = columns && (this.columns ??= this.columnBounds());
    if (columnIndex === 'shared' && (ranges[0].firstColumn > lastColumn || ranges[0].lastColumn < firstColumn)) return true;
    const bounds = columnIndex === 'shared' ? undefined : columnIndex;
    const visit = (node: number, begin: number, end: number): boolean => {
      if (begin >= count || ranges[begin].firstRow > lastRow
        || (ends ? ends[node] : ranges[Math.min(end, count) - 1].lastRow) < firstRow
        || (bounds && (bounds.first[node] > lastColumn || bounds.last[node] < firstColumn))) return true;
      if (end - begin === rangesPerLeaf) {
        for (let index = begin, stop = Math.min(end, count); index < stop; index++) {
          const range = ranges[index];
          if (range.firstRow > lastRow) break;
          if (range.lastRow < firstRow || (columns && columnIndex !== 'shared' &&
              (range.firstColumn > lastColumn || range.lastColumn < firstColumn))) continue;
          if (callback(range) === false) return false;
        }
      } else {
        const middle = (begin + end) >>> 1;
        return visit(node * 2, begin, middle) && visit(node * 2 + 1, middle, end);
      }
      return true;
    };
    return visit(1, 0, this.size * rangesPerLeaf);
  }

  private columnBounds() {
    // Identical column spans give every branch the same bounds.
    const edge = this.ranges[0];
    if (this.ranges.length < 64) return false as const;
    if (this.ranges.every(range =>
      range.firstColumn === edge.firstColumn && range.lastColumn === edge.lastColumn)) return 'shared' as const;
    const first = new Uint16Array(this.size * 2), last = new Uint16Array(first.length);
    first.fill(0xffff);
    for (let i = 0; i < this.ranges.length; i++) {
      const { firstColumn, lastColumn } = this.ranges[i];
      if (!Number.isSafeInteger(firstColumn) || !Number.isSafeInteger(lastColumn)
        || firstColumn < 1 || firstColumn > lastColumn || lastColumn > 0xffff) return false as const;
      const leaf = this.size + Math.floor(i / rangesPerLeaf);
      first[leaf] = Math.min(first[leaf], firstColumn);
      last[leaf] = Math.max(last[leaf], lastColumn);
    }
    for (let node = this.size - 1; node > 0; node--) {
      first[node] = Math.min(first[node * 2], first[node * 2 + 1]);
      last[node] = Math.max(last[node * 2], last[node * 2 + 1]);
    }
    return { first, last };
  }
}
