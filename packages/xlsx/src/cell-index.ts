import type { ParsedCell, ParsedRow, ParsedSheet } from './types';

/** Locate cells in the worksheet's ordered arrays. Consecutive rows and
 * columns use offsets. Gaps in a cell array use 32-column bitmaps. */
export class WorksheetCellIndex {
  private readonly firstRow?: number;
  private readonly rows: readonly ParsedRow[];
  private readonly rowPages?: Uint32Array;
  private readonly pages: Float64Array;
  private readonly masks: Uint32Array;
  private readonly offsets: Uint32Array;
  private lastRow = -1;

  constructor(sheet: ParsedSheet) {
    const pages: number[] = [];
    const masks: number[] = [], offsets: number[] = [];
    let firstRow: number | undefined, rows: ParsedRow[] | undefined, rowPages: number[] | undefined;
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
      const consecutive = cells[cells.length - 1].column - cells[0].column === cells.length - 1;
      if (!consecutive) rowPages ??= new Array<number>(rowCount).fill(0);
      rowPages?.push(pages.length);
      rowCount++;
      if (consecutive) continue;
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
    }
    this.firstRow = firstRow;
    this.rows = rows ?? input;
    if (rowPages) {
      rowPages.push(pages.length);
      this.rowPages = Uint32Array.from(rowPages);
    }
    this.pages = Float64Array.from(pages);
    this.masks = Uint32Array.from(masks);
    this.offsets = Uint32Array.from(offsets);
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
    const begin = this.rowPages?.[at] ?? 0, end = this.rowPages?.[at + 1] ?? 0;
    if (begin === end) {
      const offset = column - cells[0].column;
      return offset >= 0 && offset < cells.length ? cells[offset] : undefined;
    }
    const key = Math.floor((column - 1) / 32);
    const page = lowerBound(this.pages, key, begin, end);
    if (page === end || this.pages[page] !== key) return undefined;
    const bit = 1 << ((column - 1) % 32), mask = this.masks[page];
    return mask & bit ? cells[this.offsets[page] + popcount(mask & (bit - 1))] : undefined;
  }

  forEachInRange(firstRow: number, lastRow: number, firstColumn: number, lastColumn: number,
    visit: (cell: ParsedCell, row: number, column: number) => unknown, reverse = false): void {
    const first = this.findRow(firstRow);
    const endRow = this.findRow(Math.floor(lastRow) + 1, first);
    const start = reverse ? endRow - 1 : first;
    const step = reverse ? -1 : 1;
    for (let row = start; row >= first && row < endRow; row += step) {
      const { cells, index } = this.rows[row];
      let begin = 0, end = cells.length;
      // Fully covered rows already form a contiguous span. Only clipped ends
      // need a page search and bitmap rank.
      if (cells[0].column < firstColumn) begin = this.boundary(row, firstColumn, false);
      if (cells[end - 1].column > lastColumn) end = this.boundary(row, lastColumn, true);
      if (reverse) {
        for (let i = end - 1; i >= begin; i--) if (visit(cells[i], index, cells[i].column) === false) return;
      } else {
        for (let i = begin; i < end; i++) if (visit(cells[i], index, cells[i].column) === false) return;
      }
    }
  }

  *occupiedPositions(firstRow: number, lastRow: number, firstColumn: number, lastColumn: number, reverse = false): Iterable<number> {
    const width = lastColumn - firstColumn + 1;
    const first = this.findRow(firstRow);
    const endRow = this.findRow(Math.floor(lastRow) + 1, first);
    const start = reverse ? endRow - 1 : first;
    for (let row = start; row >= first && row < endRow; row += reverse ? -1 : 1) {
      const { cells, index } = this.rows[row];
      const begin = this.boundary(row, firstColumn, false), end = this.boundary(row, lastColumn, true);
      const offset = (index - firstRow) * width - firstColumn;
      if (reverse) for (let i = end - 1; i >= begin; i--) yield offset + cells[i].column;
      else for (let i = begin; i < end; i++) yield offset + cells[i].column;
    }
  }

  private findRow(row: number, start = 0): number {
    let end = this.rows.length;
    if (this.firstRow !== undefined) return Math.min(end, Math.max(start, Math.ceil(row - this.firstRow) || 0));
    while (start < end) {
      const middle = start + ((end - start) >>> 1);
      if (this.rows[middle].index < row) start = middle + 1;
      else end = middle;
    }
    return start;
  }

  private boundary(row: number, column: number, inclusive: boolean): number {
    const { cells } = this.rows[row];
    const begin = this.rowPages?.[row] ?? 0, end = this.rowPages?.[row + 1] ?? 0;
    if (begin === end) {
      const target = inclusive ? Math.floor(column) + 1 : Math.ceil(column);
      return Math.max(0, Math.min(cells.length, target - cells[0].column) || 0);
    }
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

function lowerBound(keys: Float64Array, key: number, first: number, last: number): number {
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
