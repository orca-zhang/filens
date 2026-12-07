import { parseSheetRange } from './columns';
import { RowRangeIndex } from './row-range-index';
import type { ParsedMerge, ParsedWorksheetSelection } from './types';
import { readPath, toArray } from './xml-values';

export function readWorksheetSelection(view: unknown, pane: unknown): ParsedWorksheetSelection | undefined {
  const activePane = readPath(pane, ['activePane']) ?? 'topLeft';
  const selection = toArray(readPath(view, ['selection'])).find(candidate =>
    (readPath(candidate, ['pane']) ?? 'topLeft') === activePane);
  if (!selection) return;
  const reference = readPath(selection, ['activeCell']);
  const cell = typeof reference === 'string' && !reference.includes(':') ? parseSheetRange(reference) : undefined;
  const identifier = readPath(selection, ['activeCellId']);
  const activeIndex = typeof identifier === 'string' && /^\d+$/.test(identifier) ? Number(identifier) : 0;
  const ranges: ParsedMerge[] = [];
  let activeRange: ParsedMerge | undefined;
  let index = 0;
  const references = readPath(selection, ['sqref']);
  if (typeof references === 'string') for (const [token] of references.matchAll(/\S+/g)) {
    const range = parseSheetRange(token);
    if (range) {
      ranges.push(range);
      if (index === activeIndex) activeRange = range;
    }
    index++;
  }
  const active = cell ?? activeRange ?? ranges[0];
  if (active) return { active: { row: active.firstRow, column: active.firstColumn }, ranges };
}

const indexes = new WeakMap<readonly ParsedMerge[], RowRangeIndex<ParsedMerge>>();

export function worksheetSelectionWindow(selection: ParsedWorksheetSelection,
  firstRow: number, lastRow: number, firstColumn: number, lastColumn: number) {
  let { ranges } = selection;
  if (ranges.length > 1) {
    let index = indexes.get(ranges);
    if (!index) {
      index = new RowRangeIndex(ranges.slice());
      indexes.set(ranges, index);
    }
    const visible: ParsedMerge[] = [];
    index.forEach(firstRow, lastRow, range => visible.push(range), [firstColumn, lastColumn]);
    ranges = visible;
  }
  const { row: activeRow, column: activeColumn } = selection.active;
  return (cell: HTMLTableCellElement, row: number, column: number, fragment?: ParsedMerge, source = fragment) => {
    if (source ? contains(source, activeRow, activeColumn) : row === activeRow && column === activeColumn) {
      cell.dataset.xlsxSelection = 'active';
      if (!cell.hasAttribute('aria-hidden')) cell.setAttribute('aria-current', 'true');
    } else if (ranges.some(range => fragment
      ? range.firstRow <= fragment.lastRow && range.lastRow >= fragment.firstRow
        && range.firstColumn <= fragment.lastColumn && range.lastColumn >= fragment.firstColumn
      : contains(range, row, column))) cell.dataset.xlsxSelection = 'range';
  };
}

function contains(range: ParsedMerge, row: number, column: number): boolean {
  return row >= range.firstRow && row <= range.lastRow && column >= range.firstColumn && column <= range.lastColumn;
}
