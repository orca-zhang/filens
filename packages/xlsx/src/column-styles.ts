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
  return column => cache[column] ??= ranges.find(range => column >= range.firstColumn && column <= range.lastColumn)?.styleIndex ?? 0;
}
