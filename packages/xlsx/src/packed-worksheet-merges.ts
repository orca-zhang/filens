import { RowRangeIndex } from './row-range-index';
import type { ParsedMerge, ParsedSheet } from './types';

const rangesPerBlock = 16;
type MergeBlock = ParsedMerge & { offset: number };

export const packedWorksheetMerges = new WeakMap<ParsedSheet, PackedWorksheetMerges>();

export function sheetWithoutPackedMerges(sheet: ParsedSheet): ParsedSheet {
  if (!packedWorksheetMerges.has(sheet)) return sheet;
  const { merges, ...properties } = Object.getOwnPropertyDescriptors(sheet);
  return Object.defineProperties({}, properties) as ParsedSheet;
}

/** Stream validated Excel coordinates in source order. Columns fit in one word. */
export class PackedWorksheetMerges {
  private coordinates = new Uint32Array(3 * 1024);
  private ordered = true;
  private lastRow = 0;
  private lastColumn = 0;
  private index?: RowRangeIndex<MergeBlock>;
  private order?: Uint32Array;
  length = 0;

  push({ firstRow, lastRow, firstColumn, lastColumn }: ParsedMerge): void {
    const offset = this.length++ * 3;
    if (offset === this.coordinates.length) {
      const grown = new Uint32Array(offset * 2);
      grown.set(this.coordinates);
      this.coordinates = grown;
    }
    const coordinates = this.coordinates;
    if (this.ordered && offset) {
      const previousRow = coordinates[offset - 3];
      this.ordered = firstRow > previousRow || firstRow === previousRow && firstColumn >= (coordinates[offset - 1] >>> 16);
    }
    coordinates[offset] = firstRow;
    coordinates[offset + 1] = lastRow;
    coordinates[offset + 2] = (firstColumn << 16) | lastColumn;
    this.lastRow = Math.max(this.lastRow, lastRow);
    this.lastColumn = Math.max(this.lastColumn, lastColumn);
  }

  attach(sheet: ParsedSheet): void {
    sheet.rowCount = Math.max(sheet.rowCount, this.lastRow);
    sheet.columnCount = Math.max(sheet.columnCount, this.lastColumn);
    packedWorksheetMerges.set(sheet, this);
    const set = (value: ParsedMerge[] | undefined) => {
      packedWorksheetMerges.delete(sheet);
      Object.defineProperty(sheet, 'merges', { value, enumerable: true, configurable: true, writable: true });
    };
    Object.defineProperty(sheet, 'merges', { enumerable: true, configurable: true, set, get: () => {
      const ranges = Array.from({ length: this.length }, (_, index) => this.read(index * 3));
      set(ranges);
      return ranges;
    } });
  }

  forEach(firstRow: number, lastRow: number, callback: (range: ParsedMerge) => unknown,
    columns?: readonly [firstColumn: number, lastColumn: number]): boolean {
    const index = this.index ??= this.buildIndex();
    const { coordinates, order, length } = this;
    const firstColumn = columns?.[0] ?? 1, lastColumn = columns?.[1] ?? 16_384;
    return index.forEach(firstRow, lastRow, block => {
      const end = Math.min(block.offset + rangesPerBlock, length);
      for (let i = block.offset; i < end; i++) {
        const offset = order ? order[i] : i * 3;
        if (coordinates[offset] > lastRow) break;
        const span = coordinates[offset + 2];
        if (coordinates[offset + 1] >= firstRow && (span >>> 16) <= lastColumn && (span & 0xffff) >= firstColumn
          && callback(this.read(offset)) === false) return false;
      }
    }, columns);
  }

  private read(offset: number): ParsedMerge {
    const coordinates = this.coordinates, span = coordinates[offset + 2];
    return { firstRow: coordinates[offset], lastRow: coordinates[offset + 1], firstColumn: span >>> 16, lastColumn: span & 0xffff };
  }

  private buildIndex(): RowRangeIndex<MergeBlock> {
    const { coordinates, length } = this;
    const order = this.ordered ? undefined : this.order = Uint32Array.from({ length }, (_, i) => i * 3)
      .sort((a, b) => coordinates[a] - coordinates[b] || (coordinates[a + 2] >>> 16) - (coordinates[b + 2] >>> 16));
    const blocks: MergeBlock[] = [];
    for (let start = 0; start < length; start += rangesPerBlock) {
      const firstRow = coordinates[order ? order[start] : start * 3];
      let lastRow = 0, firstColumn = 16_384, lastColumn = 0;
      const end = Math.min(start + rangesPerBlock, length);
      for (let i = start; i < end; i++) {
        const offset = order ? order[i] : i * 3, span = coordinates[offset + 2];
        lastRow = Math.max(lastRow, coordinates[offset + 1]);
        firstColumn = Math.min(firstColumn, span >>> 16);
        lastColumn = Math.max(lastColumn, span & 0xffff);
      }
      blocks.push({ offset: start, firstRow, lastRow, firstColumn, lastColumn });
    }
    // The bounds' left edges can differ from their first range's start column.
    return new RowRangeIndex(blocks, 'sorted');
  }
}
