import { lineStyleToBorder, type BorderBox, type LineStyle } from '@filens/core';
import { borderPatternImage, canPaintNativePattern, hasSpreadsheetBorderPattern } from './cell-borders';
import type { ColumnWidths } from './column-widths';
import { appendBorderSegment, paintBorderPattern, paintedCellBorders, reservePatternWidth, type PaintedCellBorder } from './merge-borders';
import { sheetMerges } from './merged-cells';
import { RowHeights } from './row-heights';
import type { ParsedSheet } from './types';
import { sheetHeadingOffset, sheetTracks } from './visible-tracks';

const patternSources = new WeakMap<readonly unknown[], boolean>();
function containsPattern<T>(items: readonly T[] | undefined, check: (item: T) => boolean): boolean {
  if (!items) return false;
  const cached = patternSources.get(items);
  if (cached !== undefined) return cached;
  const found = items.some(check);
  patternSources.set(items, found);
  return found;
}

function patternedBox(borders: BorderBox | undefined): boolean {
  return !!borders && Object.values(borders).some(hasSpreadsheetBorderPattern);
}

export function hasSharedPatternBorders(sheet: ParsedSheet): boolean {
  return containsPattern(sheet.cellStyles?.formats, style => patternedBox(style.borders) || patternedBox(style.rtlBorders))
    || containsPattern(sheet.conditionalRules, ({ style }) => patternedBox(style?.borders) || patternedBox(style?.rtlBorders)
      || hasSpreadsheetBorderPattern(style?.innerBorders?.horizontal) || hasSpreadsheetBorderPattern(style?.innerBorders?.vertical))
    || containsPattern(sheet.tables, table => Object.values(table.style?.elements ?? {})
      .some(element => patternedBox(element.appearance.borders) || patternedBox(element.appearance.rtlBorders)));
}

interface Edge {
  cell: HTMLTableCellElement;
  paint: PaintedCellBorder;
  origin: number;
  size: number;
  first: number;
  last: number;
  covered?: [number, number][];
}

const pixelEpsilon = 1e-6;
const maxAnchoredStrokes = 512;
const densePatternTables = new WeakSet<HTMLTableElement>();

/** Reconcile only boundaries touched by a patterned border in the current grid. */
export function resolveSharedPatternBorders(sheet: ParsedSheet, widths: ColumnWidths,
  bodies: readonly HTMLTableSectionElement[], table: HTMLTableElement | null, rowOffset?: (row: number) => number): void {
  const patternCells = bodies.flatMap(body => [...body.querySelectorAll<HTMLTableCellElement>('.xlsxv-has-border-pattern, .xlsxv-native-pattern')]);
  if (!patternCells.length) return;
  if (table && !densePatternTables.has(table)) {
    let candidates = 0;
    for (const cell of patternCells) {
      if (!cell.classList.contains('xlsxv-native-pattern')) continue;
      for (const { line } of paintedCellBorders.get(cell) ?? []) {
        if (hasSpreadsheetBorderPattern(line) && canPaintNativePattern(line)) candidates++;
      }
      // A shared boundary can discard one of its two authored edges.
      if (candidates > 2 * maxAnchoredStrokes) {
        densePatternTables.add(table);
        table.classList.remove('xlsxv-pattern-borders');
        break;
      }
    }
  }
  const preferNative = table && densePatternTables.has(table);
  const { rows } = sheetTracks(sheet), columns = widths.tracks, rtl = Boolean(sheet.rightToLeft);
  const heading = sheetHeadingOffset(sheet);
  const sourceHeights = rowOffset ? undefined : sheetMerges(sheet) ?? ((sheet.rowHeights || sheet.rowHeightSource)
    ? new RowHeights(rows.sourceCount, sheet.rowHeights, undefined, rows, sheet.rowHeightSource) : undefined);
  const rowPixel = rowOffset ?? (row => sourceHeights?.before(row) ?? rows.before(row) * 26);
  const groups = new Map<number, [Edge[], Edge[]]>();
  const boundary = (side: PaintedCellBorder['side'], top: number, bottom: number, left: number, right: number) => {
    if (side === 'top' || side === 'bottom') return 2 * (side === 'bottom' ? bottom : top);
    return 2 * (side === (rtl ? 'left' : 'right') ? right : left) + 1;
  };
  for (const cell of patternCells) {
    if (preferNative && !cell.classList.contains('xlsxv-has-border-pattern')) continue;
    const borders = paintedCellBorders.get(cell);
    if (!borders) continue;
    const top = rows.before(Number(cell.parentElement!.getAttribute('aria-rowindex')) - heading);
    const left = columns.before(Number(cell.getAttribute('aria-colindex')) - heading);
    for (const paint of borders) {
      const { side, line } = paint;
      if (!hasSpreadsheetBorderPattern(line)) continue;
      if (canPaintNativePattern(line) && cell.classList.contains('xlsxv-native-pattern')) {
        if (preferNative) {
          if (paint.element) {
            restoreBorder(cell, paint);
            paint.element.remove();
            paint.element = undefined;
            cell.style.setProperty(`border-${side}`, lineStyleToBorder(line));
          }
          continue;
        }
        if (!paint.element) {
          reservePatternWidth(cell, side, line);
          paint.element = paintBorderPattern(cell, side, line, paint.start, paint.length, paint.phase, rtl);
        }
      }
      const key = boundary(side, top, top + cell.rowSpan, left, left + cell.colSpan);
      if (!groups.has(key)) groups.set(key, [[], []]);
    }
  }
  if (!groups.size) return;
  for (const body of bodies) for (const row of body.rows) {
    const top = rows.before(Number(row.getAttribute('aria-rowindex')) - heading);
    for (const cell of row.cells) {
      const borders = paintedCellBorders.get(cell);
      if (!borders) continue;
      const left = columns.before(Number(cell.getAttribute('aria-colindex')) - heading);
      const right = left + cell.colSpan, bottom = top + cell.rowSpan;
      for (const paint of borders) {
        restoreBorder(cell, paint);
        const pair = groups.get(boundary(paint.side, top, bottom, left, right));
        if (!pair) continue;
        const horizontal = paint.side === 'top' || paint.side === 'bottom';
        const trailing = horizontal ? paint.side === 'bottom' : paint.side === (rtl ? 'left' : 'right');
        const origin = horizontal ? widths.before(columns.source(left + 1)) : rowPixel(rows.source(top + 1));
        const end = horizontal ? widths.before(columns.source(right + 1)) : rowPixel(rows.source(bottom + 1));
        const size = end - origin;
        const first = origin + size * paint.start / 100;
        if (paint.line.dash === 'hair' && paint.element && hasSpreadsheetBorderPattern(paint.line)) {
          const cross = horizontal ? rowPixel(rows.source((trailing ? bottom : top) + 1))
            : widths.before(columns.source((trailing ? right : left) + 1));
          // Match the ink at intersections of horizontal and vertical hairlines.
          paint.phase = Math.round(first) + Math.round(cross);
          paint.element.style.backgroundImage = borderPatternImage(paint.line, horizontal ? (rtl ? 'left' : 'right') : 'bottom', paint.phase);
        }
        pair[trailing ? 0 : 1].push({ cell, paint, origin, size, first, last: first + size * paint.length / 100 });
      }
    }
  }
  for (const [trailing, leading] of groups.values()) {
    if (!trailing.length || !leading.length) continue;
    trailing.sort((a, b) => a.first - b.first);
    leading.sort((a, b) => a.first - b.first);
    for (let a = 0, b = 0; a < trailing.length && b < leading.length;) {
      const previous = trailing[a], next = leading[b];
      const first = Math.max(previous.first, next.first), last = Math.min(previous.last, next.last);
      if (last - first > pixelEpsilon && (hasSpreadsheetBorderPattern(previous.paint.line) || hasSpreadsheetBorderPattern(next.paint.line))) {
        const loser = borderOrder(previous.paint.line, next.paint.line) >= 0 ? next : previous;
        (loser.covered ??= []).push([first, last]);
      }
      if (previous.last <= next.last + pixelEpsilon) a++;
      if (next.last <= previous.last + pixelEpsilon) b++;
    }
    for (const face of [trailing, leading]) for (const edge of face) {
      if (edge.covered) hideCoveredBorder(edge, edge.covered, rtl);
    }
  }
  if (table && !densePatternTables.has(table)) {
    const visible = bodies.reduce((count, body) => count + body.querySelectorAll('.xlsxv-border-pattern:not([hidden])').length, 0);
    // Keep the faster inset paint once a dense window would make anchor layout expensive.
    if (visible > maxAnchoredStrokes) densePatternTables.add(table);
    table.classList.toggle('xlsxv-pattern-borders', !densePatternTables.has(table));
  }
}

function borderOrder(a: LineStyle, b: LineStyle): number {
  // Use the grid's collapsed-border weights for competing saved styles.
  const style = (line: LineStyle) => line.compound && line.compound !== 'single' ? 4
    : line.dash === 'hair' ? 0 : line.dash === 'dot' || line.dash === 'sysDot' ? 1 : line.dash ? 2 : 3;
  return (a.width ?? 1) - (b.width ?? 1) || style(a) - style(b);
}

function restoreBorder(cell: HTMLTableCellElement, paint: PaintedCellBorder): void {
  if (!paint.replacements) return;
  for (const element of paint.replacements) element.remove();
  if (paint.element) paint.element.hidden = false;
  else cell.style.setProperty(`border-${paint.side}`, lineStyleToBorder(paint.line));
  paint.replacements = undefined;
}

function hideCoveredBorder({ cell, paint, origin, size, first, last }: Edge, covered: readonly [number, number][], rtl: boolean): void {
  if (paint.element) paint.element.hidden = true;
  else cell.style.setProperty(`border-${paint.side}-color`, 'transparent');
  const replacements: HTMLElement[] = paint.replacements = [];
  const append = (from: number, to: number) => {
    if (to - from <= pixelEpsilon) return;
    const start = (from - origin) / size * 100, length = (to - from) / size * 100;
    const { line, side } = paint;
    const phase = line.dash === 'hair' ? Math.round(from) - Math.round(first) : from - first;
    const replacement = hasSpreadsheetBorderPattern(line) && paint.element
      ? paintBorderPattern(cell, side, line, start, length, paint.phase + phase, rtl)
      : appendBorderSegment(cell, side, start, length, lineStyleToBorder(line), rtl);
    replacements.push(replacement);
  };
  let start = first;
  for (const [from, to] of covered) {
    append(start, from);
    start = Math.max(start, to);
  }
  append(start, last);
}
