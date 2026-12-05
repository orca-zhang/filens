import type { ParsedColumnStyle, ParsedSheet } from './types';

const sheetLookups = new WeakMap<ParsedSheet, (column: number) => number>();

export function sheetColumnStyle(sheet: ParsedSheet): ((column: number) => number) | undefined {
  if (!sheet.cellStyles) return undefined;
  let lookup = sheetLookups.get(sheet);
  if (!lookup) {
    lookup = columnStyleLookup(sheet.cellStyles.columns);
    sheetLookups.set(sheet, lookup);
  }
  return lookup;
}

/** Cache only requested columns, including columns with no style declaration. */
export function columnStyleLookup(ranges: readonly ParsedColumnStyle[]): (column: number) => number {
  if (!ranges.length) return () => 0;
  const cache: number[] = [];
  const find = columnRangeLookup(ranges);
  return column => cache[column] ??= find(column)?.styleIndex ?? 0;
}

export function columnRangeLookup<T extends Pick<ParsedColumnStyle, 'firstColumn' | 'lastColumn'>>(ranges: readonly T[]): (column: number) => T | undefined {
  // Excel writers normally emit ordered, disjoint runs. For overlapping or
  // unordered runs, keep the first matching declaration in source order.
  if (ranges.length < 32 || !ranges.every((range, i) => range.firstColumn <= range.lastColumn
    && (i === 0 || ranges[i - 1].lastColumn < range.firstColumn))) {
    return column => ranges.find(range => column >= range.firstColumn && column <= range.lastColumn);
  }
  return column => {
    let low = 0, high = ranges.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (ranges[middle].lastColumn < column) low = middle + 1;
      else high = middle;
    }
    const range = ranges[low];
    return range && column >= range.firstColumn ? range : undefined;
  };
}
