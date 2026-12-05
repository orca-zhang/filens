import type { ColumnWidths } from './column-widths';
import { appendBorderSegment } from './merge-borders';
import { sheetMerges } from './merged-cells';
import type { ParsedSheet } from './types';
import { sheetHeadingOffset, sheetTracks } from './visible-tracks';

type Span = [first: number, end: number];

/** Paint shared edges once, using visible track ordinals across frozen panes and hidden tracks. */
export function suppressFilledGridlines(sheet: ParsedSheet, widths: ColumnWidths, bodies: readonly HTMLTableSectionElement[], rowOffset?: (row: number) => number): void {
  if (!sheet.columnWidthSource || sheet.showGridLines === false) return;
  const filled = bodies.flatMap(body => Array.from(body.querySelectorAll<HTMLTableCellElement>('.xlsxv-filled')));
  if (!filled.length) return;
  const { rows } = sheetTracks(sheet), columns = widths.tracks, rtl = Boolean(sheet.rightToLeft);
  const heading = sheetHeadingOffset(sheet);
  const horizontal = new Map<number, Span[]>(), vertical = new Map<number, Span[]>();
  const position = (cell: HTMLTableCellElement) => ({
    row: rows.before(Number(cell.parentElement!.getAttribute('aria-rowindex')) - heading),
    column: columns.before(Number(cell.getAttribute('aria-colindex')) - heading)
  });
  const add = (edges: Map<number, Span[]>, edge: number, first: number, end: number) => {
    let spans = edges.get(edge);
    if (!spans) edges.set(edge, spans = []);
    spans.push([first, end]);
  };
  for (const cell of filled) {
    const { row, column } = position(cell), bottom = row + cell.rowSpan, right = column + cell.colSpan;
    add(horizontal, row, column, right);
    add(horizontal, bottom, column, right);
    add(vertical, column, row, bottom);
    add(vertical, right, row, bottom);
  }
  for (const edges of [horizontal, vertical]) for (const spans of edges.values()) {
    spans.sort((a, b) => a[0] - b[0]);
    let count = 0;
    for (const span of spans) {
      const previous = spans[count - 1];
      if (previous && previous[1] >= span[0]) previous[1] = Math.max(previous[1], span[1]);
      else spans[count++] = span;
    }
    spans.length = count;
  }
  const border = `1px solid ${sheet.gridLineColor ?? '#d8dee8'}`;
  const offsetRow = rowOffset ?? (row => sheetMerges(sheet)?.before(row) ?? rows.before(row) * 26);
  const top = (at: number) => offsetRow(rows.source(at + 1));
  const start = (at: number) => widths.before(columns.source(at + 1));
  const trailing = rtl ? 'left' : 'right';
  for (const body of bodies) {
    body.classList.add('xlsxv-fill-gridlines');
    for (const cell of body.querySelectorAll<HTMLTableCellElement>('.xlsxv-cell')) {
      const { row, column } = position(cell), bottom = row + cell.rowSpan, right = column + cell.colSpan;
      hideGridline(cell, 'bottom', horizontal.get(bottom), column, right, start, border, rtl);
      hideGridline(cell, trailing, vertical.get(right), row, bottom, top, border, rtl);
    }
  }
}

function hideGridline(cell: HTMLTableCellElement, side: 'bottom' | 'right' | 'left', spans: Span[] | undefined,
  first: number, end: number, offset: (at: number) => number, border: string, rtl: boolean): void {
  if (!spans) return;
  let index = 0, last = spans.length;
  while (index < last) {
    const middle = (index + last) >>> 1;
    if (spans[middle][1] <= first) index = middle + 1;
    else last = middle;
  }
  if (!spans[index] || spans[index][0] >= end) return;
  const variable = `--xlsxv-grid-${side}`;
  const hadShadow = !cell.style.getPropertyValue(variable);
  cell.style.setProperty(variable, 'transparent');
  if (end - first === 1) return;
  const segments = Array.from(cell.querySelectorAll<HTMLElement>(`[data-gridline="${side}"]`));
  if (!hadShadow && !segments.length) return;
  const origin = offset(first), length = offset(end) - origin;
  const percent = (at: number) => (offset(at) - origin) / length * 100;
  const paint = (from: number, to: number) => {
    for (let i = index; i < spans.length && spans[i][0] < end; i++) {
      const [low, high] = spans[i];
      const left = percent(Math.max(first, low));
      if (left >= to) break;
      if (left > from) appendBorderSegment(cell, side, from, left - from, border, rtl).dataset.gridline = side;
      from = Math.max(from, percent(Math.min(end, high)));
    }
    if (from < to) appendBorderSegment(cell, side, from, to - from, border, rtl).dataset.gridline = side;
  };
  if (hadShadow) paint(0, 100);
  for (const segment of segments) {
    const from = parseFloat(side === 'bottom' ? segment.style[rtl ? 'right' : 'left'] : segment.style.top);
    const size = parseFloat(side === 'bottom' ? segment.style.width : segment.style.height);
    segment.remove();
    paint(from, from + size);
  }
}
