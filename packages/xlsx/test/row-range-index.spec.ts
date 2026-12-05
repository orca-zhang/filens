import { describe, expect, it } from 'vitest';
import { RowRangeIndex } from '../src/row-range-index';

describe('worksheet range windows', () => {
  it.each([false, true])('queries ordered end rows across a partial final subtree (varied columns: %s)', varied => {
    const ranges = Array.from({ length: 129 }, (_, id) => {
      const firstRow = Math.floor(id / 3) * 2 + 1;
      const firstColumn = varied ? id % 3 * 5 + 1 : 1;
      return { id, firstRow, lastRow: firstRow + 2, firstColumn, lastColumn: firstColumn + 1 };
    });
    const input = ranges.slice();
    if (varied) input.reverse();
    const index = new RowRangeIndex(input);
    for (const [first, last] of [[1, 1], [82, 84], [85, 86], [87, 87], [88, 90]]) {
      for (const columns of [undefined, [1, 2], [4, 8], [7, 11]] as const) {
        const found: number[] = [];
        index.forEach(first, last, range => found.push(range.id), columns);
        const expected = ranges.filter(range => range.firstRow <= last && range.lastRow >= first
          && (!columns || (range.firstColumn <= columns[1] && range.lastColumn >= columns[0]))).map(range => range.id);
        expect(found).toEqual(expected);
      }
    }
  });

  it('preserves intersection and callback order with overlapping and duplicate ranges', () => {
    const ranges = Array.from({ length: 77 }, (_, id) => {
      const firstRow = id % 9 + 1, firstColumn = (id * 13) % 31 + 1;
      return { id, firstRow, lastRow: firstRow + id % 7, firstColumn, lastColumn: firstColumn + id % 5 };
    });
    ranges.push({ ...ranges[0], id: 77 });
    ranges.push({ id: 78, firstRow: 1, lastRow: 1_048_576, firstColumn: 24, lastColumn: 16_384 });
    const index = new RowRangeIndex(ranges);
    for (const [first, last] of [[1, 3], [6, 10], [14, 15], [1_048_576, 1_048_576]]) {
      for (const [left, right] of [[1, 2], [9, 17], [24, 24], [16_378, 16_384]]) {
        const found: number[] = [];
        index.forEach(first, last, range => found.push(range.id), [left, right]);
        expect(found).toEqual(ranges.filter(range => range.firstRow <= last && range.lastRow >= first
          && range.firstColumn <= right && range.lastColumn >= left).map(range => range.id));
      }
      const rowOnly: number[] = [];
      index.forEach(first, last, range => rowOnly.push(range.id));
      expect(rowOnly).toEqual(ranges.filter(range => range.firstRow <= last && range.lastRow >= first).map(range => range.id));
    }
  });

  it('can query larger caller-supplied columns without truncating the coordinates', () => {
    const ranges = Array.from({ length: 64 }, (_, i) => ({
      firstRow: 1, lastRow: 1, firstColumn: 65_535 + i, lastColumn: 65_536 + i
    }));
    const index = new RowRangeIndex(ranges);
    const columns: number[] = [];
    index.forEach(1, 1, range => columns.push(range.firstColumn), [65_540, 65_540]);
    expect(columns).toEqual([65_539, 65_540]);
  });

  it('filters individual rectangles when the bounds of a block span unrelated columns and rows', () => {
    const start = 2 ** 32;
    const ranges = Array.from({ length: 129 }, (_, id) => ({
      id, firstRow: start + id, lastRow: start + (id === 4 || id === 66 ? 129 : id),
      firstColumn: id % 2 === 0 ? 1 : 16_384, lastColumn: id % 2 === 0 ? 1 : 16_384
    }));
    const index = new RowRangeIndex(ranges.slice());
    const ids = (row: number, column: number) => {
      const result: number[] = [];
      index.forEach(start + row, start + row, range => result.push(range.id), [column, column]);
      return result;
    };
    expect(ids(67, 1)).toEqual([4, 66]);
    expect(ids(67, 16_384)).toEqual([67]);
    expect(ids(67, 8_192)).toEqual([]);
    expect(ids(128, 1)).toEqual([4, 66, 128]);
    expect(ids(129, 1)).toEqual([4, 66]);
    expect(ids(130, 1)).toEqual([]);
  });

  it('skips overlapping ranges when the shared column span is outside the window', () => {
    let columnReads = 0;
    const ranges = Array.from({ length: 512 }, (_, id) => ({
      id, firstRow: id + 1, lastRow: 1_048_576 - id,
      get firstColumn() { columnReads++; return 16_383; },
      get lastColumn() { columnReads++; return 16_384; }
    }));
    const index = new RowRangeIndex(ranges);
    const found: number[] = [];
    const collect = (range: typeof ranges[number]) => found.push(range.id);
    index.forEach(1_048_575, 1_048_576, collect, [16_384, 16_384]);
    expect(found).toEqual([0, 1]);
    found.length = 0;
    columnReads = 0;
    index.forEach(512, 512, collect, [1, 16_382]);
    expect(found).toEqual([]);
    expect(columnReads).toBeLessThanOrEqual(2);
    index.forEach(512, 512, collect);
    expect(found).toEqual(ranges.map(range => range.id));
  });
});
