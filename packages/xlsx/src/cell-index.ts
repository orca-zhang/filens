import type { ParsedCell, ParsedRow, ParsedSheet } from './types';

const BLOCK_ROWS = 256;
// Worksheet readers record arrays with strictly increasing rows and columns.
export const orderedWorksheetRows = new WeakSet<readonly ParsedRow[]>();

/** Seek by offset or binary search on verified rows, with packed bitmaps for normalized sparse rows. */
export class WorksheetCellIndex {
  private readonly firstRow?: number;
  private readonly rows: readonly ParsedRow[];
  private readonly sourceRows: readonly ParsedRow[];
  private readonly rowPages?: Uint32Array;
  private readonly rowPageRanks?: Uint32Array;
  private readonly pages: Uint16Array | Float64Array;
  private readonly masks: Uint32Array;
  private readonly offsets: Uint16Array | Uint32Array;
  private readonly columnCount: number;
  private blockColumns?: Float64Array;
  private lastRow = -1;

  constructor(sheet: ParsedSheet) {
    this.columnCount = sheet.columnCount;
    if (orderedWorksheetRows.has(sheet.rows)) {
      this.rows = this.sourceRows = sheet.rows;
      const first = this.rows[0]?.index;
      if (first !== undefined && this.rows[this.rows.length - 1].index - first === this.rows.length - 1) this.firstRow = first;
      this.pages = this.offsets = new Uint16Array(0);
      this.masks = new Uint32Array(0);
      return;
    }
    const pages: number[] = [];
    const masks: number[] = [], offsets: number[] = [];
    let widePages = false, wideOffsets = false;
    let firstRow: number | undefined, rows: ParsedRow[] | undefined, rowPages: number[] | undefined;
    const rowMasks: number[] = [];
    let rowCount = 0;
    let input = sheet.rows, previousRow = 0;
    for (const row of input) {
      if (!validCoordinate(row.index) || row.index < previousRow) {
        input = input.filter(row => validCoordinate(row.index)).sort((a, b) => a.index - b.index);
        break;
      }
      previousRow = row.index;
    }
    for (let at = 0; at < input.length;) {
      const start = at;
      const row = input[at++];
      let cells = row.cells;
      if (input[at]?.index === row.index) {
        cells = cells.slice();
        do {
          for (const cell of input[at++].cells) cells.push(cell);
        } while (input[at]?.index === row.index);
      }
      cells = orderedCells(cells);
      // Reuse the worksheet array unless an empty row or invalid declaration needs normalization.
      if (!cells.length || cells !== row.cells) rows ??= input.slice(0, start);
      if (!cells.length) continue;
      rows?.push(cells === row.cells ? row : { index: row.index, cells });
      if (!rowCount) firstRow = row.index;
      if (firstRow !== undefined && row.index - firstRow !== rowCount) firstRow = undefined;
      const rowOffset = rowCount++;
      if (cells.length <= 4 || cells[cells.length - 1].column - cells[0].column === cells.length - 1) continue;
      (rowPages ??= []).push(pages.length);
      const word = rowOffset >>> 5;
      rowMasks[word] = (rowMasks[word] ?? 0) | (1 << (rowOffset % 32));
      let previousPage = -1;
      for (let i = 0; i < cells.length; i++) {
        const column = cells[i].column - 1, page = Math.floor(column / 32);
        if (page !== previousPage) {
          pages.push(page);
          masks.push(0);
          offsets.push(i);
          previousPage = page;
        }
        masks[masks.length - 1] |= 1 << (column % 32);
      }
      // Supplied worksheet models can exceed Excel's column limit.
      widePages ||= previousPage > 0xffff;
      wideOffsets ||= offsets[offsets.length - 1] > 0xffff;
    }
    this.firstRow = firstRow;
    this.rows = rows ?? input;
    this.sourceRows = input;
    if (rowPages) {
      // Each word of row flags shares one prefix count into the packed page starts.
      if (rowPages.length < rowCount) {
        const ranks = this.rowPageRanks = new Uint32Array(rowMasks.length * 2);
        let before = 0;
        for (let word = 0; word < rowMasks.length; word++) {
          const mask = rowMasks[word] ?? 0;
          ranks[word * 2] = mask;
          ranks[word * 2 + 1] = before;
          before += popcount(mask);
        }
      }
      rowPages.push(pages.length);
      this.rowPages = Uint32Array.from(rowPages);
    }
    this.pages = widePages ? Float64Array.from(pages) : Uint16Array.from(pages);
    this.masks = Uint32Array.from(masks);
    this.offsets = wideOffsets ? Uint32Array.from(offsets) : Uint16Array.from(offsets);
  }

  get(row: number, column: number): ParsedCell | undefined {
    if (!Number.isSafeInteger(row) || !Number.isSafeInteger(column) || column < 1) return undefined;
    let at: number;
    if (this.firstRow !== undefined) {
      at = row - this.firstRow;
      if (at < 0 || at >= this.rows.length) return undefined;
    } else {
      at = this.lastRow;
      if (at < 0 || this.rows[at].index !== row) {
        at = this.findRow(row);
        if (at === this.rows.length || this.rows[at].index !== row) return undefined;
        this.lastRow = at;
      }
    }
    const { cells } = this.rows[at];
    const directory = this.rowPageIndex(at);
    if (directory < 0) {
      const direct = cells[column - (cells[0]?.column ?? column)];
      if (direct?.column === column) return direct;
      const cell = cells[columnBoundary(cells, column)];
      return cell?.column === column ? cell : undefined;
    }
    const begin = this.rowPages![directory], end = this.rowPages![directory + 1];
    const key = Math.floor((column - 1) / 32);
    const page = lowerBound(this.pages, key, begin, end);
    if (page === end || this.pages[page] !== key) return undefined;
    const bit = 1 << ((column - 1) % 32), mask = this.masks[page];
    return mask & bit ? cells[this.offsets[page] + popcount(mask & (bit - 1))] : undefined;
  }

  rowStyle(row: number): number | undefined {
    const source = this.sourceRows[rowLowerBound(this.sourceRows, row + 1, 0) - 1];
    return source?.index === row ? source.styleIndex : undefined;
  }

  forEachInRange(firstRow: number, lastRow: number, firstColumn: number, lastColumn: number,
    visit: (cell: ParsedCell, row: number, column: number) => unknown, reverse = false): void {
    const step = reverse ? -1 : 1;
    for (const [first, stop] of this.rowSpans(firstRow, lastRow, firstColumn, lastColumn, reverse)) {
      const start = reverse ? stop - 1 : first;
      for (let row = start; row >= first && row < stop; row += step) {
        const { cells, index } = this.rows[row];
        if (!cells.length) continue;
        // Only clipped ends need a search within the row.
        const begin = cells[0].column < firstColumn ? this.boundary(row, firstColumn, false) : 0;
        const end = cells[cells.length - 1].column > lastColumn ? this.boundary(row, lastColumn, true) : cells.length;
        if (reverse) {
          for (let i = end - 1; i >= begin; i--) if (visit(cells[i], index, cells[i].column) === false) return;
        } else {
          for (let i = begin; i < end; i++) if (visit(cells[i], index, cells[i].column) === false) return;
        }
      }
    }
  }

  *occupiedPositions(firstRow: number, lastRow: number, firstColumn: number, lastColumn: number, reverse = false): Iterable<number> {
    const width = lastColumn - firstColumn + 1;
    const step = reverse ? -1 : 1;
    for (const [first, stop] of this.rowSpans(firstRow, lastRow, firstColumn, lastColumn, reverse)) {
      const start = reverse ? stop - 1 : first;
      for (let row = start; row >= first && row < stop; row += step) {
        const { cells, index } = this.rows[row];
        const begin = this.boundary(row, firstColumn, false), end = this.boundary(row, lastColumn, true);
        const offset = (index - firstRow) * width - firstColumn;
        if (reverse) for (let i = end - 1; i >= begin; i--) yield offset + cells[i].column;
        else for (let i = begin; i < end; i++) yield offset + cells[i].column;
      }
    }
  }

  private *rowSpans(firstRow: number, lastRow: number, firstColumn: number, lastColumn: number,
    reverse: boolean): Iterable<[number, number]> {
    const first = this.findRow(firstRow);
    const end = this.findRow(Math.floor(lastRow) + 1, first);
    if (end - first <= BLOCK_ROWS || (firstColumn <= 1 && lastColumn >= this.columnCount)) {
      yield [first, end];
      return;
    }
    const bounds = this.blockColumns ??= new Float64Array(Math.ceil(this.rows.length / BLOCK_ROWS) * 3);
    const groupWidth = Math.max(1, Math.ceil(this.columnCount / 32));
    const groups = groupMask(columnGroup(firstColumn, groupWidth), columnGroup(lastColumn, groupWidth));
    const firstBlock = Math.floor(first / BLOCK_ROWS), lastBlock = Math.floor((end - 1) / BLOCK_ROWS);
    const step = reverse ? -1 : 1;
    for (let block = reverse ? lastBlock : firstBlock; block >= firstBlock && block <= lastBlock; block += step) {
      const start = block * BLOCK_ROWS, stop = start + BLOCK_ROWS;
      const offset = 3 * block;
      if (!bounds[offset]) {
        let min = Infinity, max = 0, occupied = 0;
        const limit = Math.min(stop, this.rows.length);
        for (let row = start; row < limit; row++) {
          const { cells } = this.rows[row];
          if (!cells.length) continue;
          const left = cells[0].column, right = cells[cells.length - 1].column;
          min = Math.min(min, left);
          max = Math.max(max, right);
          if (occupied === -1) continue;
          const first = columnGroup(left, groupWidth), last = columnGroup(right, groupWidth);
          const span = groupMask(first, last);
          if (!(span & ~occupied)) continue;
          if (first === last || right - left === cells.length - 1) occupied |= span;
          else for (const cell of cells) occupied |= 1 << columnGroup(cell.column, groupWidth);
        }
        bounds[offset] = min;
        bounds[offset + 1] = max;
        // One bit per column group identifies interior gaps without expanding a row.
        bounds[offset + 2] = occupied;
      }
      if ((groups & bounds[offset + 2]) && firstColumn <= bounds[offset + 1] && lastColumn >= bounds[offset]) {
        yield [Math.max(first, start), Math.min(end, stop)];
      }
    }
  }

  private findRow(row: number, start = 0): number {
    if (this.firstRow !== undefined) return Math.min(this.rows.length, Math.max(start, Math.ceil(row - this.firstRow) || 0));
    return rowLowerBound(this.rows, row, start);
  }

  private boundary(row: number, column: number, inclusive: boolean): number {
    const { cells } = this.rows[row];
    const directory = this.rowPageIndex(row);
    if (directory < 0) {
      const target = inclusive ? Math.floor(column) + 1 : Math.ceil(column);
      return columnBoundary(cells, target);
    }
    const begin = this.rowPages![directory], end = this.rowPages![directory + 1];
    const key = Math.floor((column - 1) / 32);
    const page = lowerBound(this.pages, key, begin, end);
    if (page === end) return cells.length;
    let offset = this.offsets[page];
    if (this.pages[page] === key) {
      // Arithmetic powers also handle the unsigned high bit and a full word.
      const bits = 2 ** ((column - 1) % 32 + Number(inclusive)) - 1;
      offset += popcount(this.masks[page] & bits);
    }
    return offset;
  }

  private rowPageIndex(row: number): number {
    if (!this.rowPages) return -1;
    const ranks = this.rowPageRanks;
    if (!ranks) return row;
    const word = (row >>> 5) * 2;
    const mask = ranks[word], bit = 1 << (row % 32);
    return mask & bit ? ranks[word + 1] + popcount(mask & (bit - 1)) : -1;
  }
}

function columnBoundary(cells: readonly ParsedCell[], column: number): number {
  // Gaps can only move a boundary before its offset in a consecutive row.
  let high = Math.max(0, Math.min(cells.length, column - (cells[0]?.column ?? column)) || 0);
  if (!high || cells[high - 1].column < column) return high;
  let low = 0;
  while (low < high) {
    const middle = low + ((high - low) >>> 1);
    if (cells[middle].column < column) low = middle + 1;
    else high = middle;
  }
  return low;
}

function columnGroup(column: number, width: number): number {
  return Math.min(31, Math.max(0, Math.floor((column - 1) / width)));
}

function groupMask(first: number, last: number): number {
  return (-1 << first) & (-1 >>> (31 - last));
}

function orderedCells(cells: ParsedCell[]): ParsedCell[] {
  let previousColumn = 0;
  for (const { column } of cells) {
    if (!validCoordinate(column) || column <= previousColumn) {
      // Stable sorting keeps the last declaration for each column. Copy just
      // this row's references and preserve the cells used for calculation.
      const sorted = cells.filter(cell => validCoordinate(cell.column)).sort((a, b) => a.column - b.column);
      let size = 0;
      for (const cell of sorted) {
        if (size && sorted[size - 1].column === cell.column) sorted[size - 1] = cell;
        else sorted[size++] = cell;
      }
      sorted.length = size;
      return sorted;
    }
    previousColumn = column;
  }
  return cells;
}

function validCoordinate(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function rowLowerBound(rows: readonly ParsedRow[], row: number, first: number): number {
  let last = rows.length;
  while (first < last) {
    const middle = first + ((last - first) >>> 1);
    if (rows[middle].index < row) first = middle + 1;
    else last = middle;
  }
  return first;
}

function lowerBound(keys: Uint16Array | Float64Array, key: number, first: number, last: number): number {
  while (first < last) {
    const middle = first + Math.floor((last - first) / 2);
    if (keys[middle] < key) first = middle + 1;
    else last = middle;
  }
  return first;
}

function popcount(value: number): number {
  value -= (value >>> 1) & 0x55555555;
  value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
  return (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
