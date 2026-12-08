import { lineStyleToBorder, type BorderBox, type LineStyle } from '@filens/core';
import { borderPatternImage, canPaintNativePattern, hasSpreadsheetBorderPattern, nativePatternStyle,
  type SpreadsheetPatternedBorder } from './cell-borders';
import type { ColumnWidths } from './column-widths';
import type { MergeBorderSide, MergeFragment, SheetMerges } from './merged-cells';
import type { ParsedSheet } from './types';
import type { VisibleTracks } from './visible-tracks';

interface BorderSegment { start: number; end: number; border: string; line?: LineStyle }
export interface PaintedCellBorder {
  side: MergeBorderSide;
  line: LineStyle;
  start: number;
  length: number;
  phase: number;
  element?: HTMLElement;
  replacements?: HTMLElement[];
}
export const paintedCellBorders = new WeakMap<HTMLTableCellElement, PaintedCellBorder[]>();
const sides = ['top', 'right', 'bottom', 'left'] as const;

export function paintCellBorderPatterns(cell: HTMLTableCellElement, borders: BorderBox | undefined, rtl: boolean, track: boolean): void {
  if (!borders) return;
  for (const side of sides) {
    const line = borders[side];
    let element: HTMLElement | undefined;
    if (hasSpreadsheetBorderPattern(line)) {
      if (track && canPaintNativePattern(line)) cell.classList.add('xlsxv-native-pattern');
      else {
        reservePatternWidth(cell, side, line);
        element = paintBorderPattern(cell, side, line, 0, 100, 0, rtl);
      }
    }
    if (track) recordBorder(cell, side, line, element);
  }
}

function recordBorder(cell: HTMLTableCellElement, side: MergeBorderSide, line: LineStyle | undefined,
  element?: HTMLElement, start = 0, length = 100, phase = 0): void {
  if (!line || (line.width ?? 1) <= 0) return;
  let borders = paintedCellBorders.get(cell);
  if (!borders) paintedCellBorders.set(cell, borders = []);
  borders.push({ side, line, start, length, phase, element });
}

export function reservePatternWidth(cell: HTMLTableCellElement, side: MergeBorderSide, line: SpreadsheetPatternedBorder): void {
  cell.style.setProperty(`border-${side}`, `${line.width ?? 1}px ${nativePatternStyle(line)} transparent`);
}

export function paintBorderPattern(cell: HTMLTableCellElement, side: MergeBorderSide, line: SpreadsheetPatternedBorder,
  start: number, length: number, phase: number, rtl: boolean): HTMLElement {
  const width = line.width ?? 1;
  cell.classList.add('xlsxv-has-border-pattern');
  const segment = appendBorderSegment(cell, side, start, length, '', rtl);
  const horizontal = side === 'top' || side === 'bottom';
  const dimension = horizontal ? 'width' : 'height';
  segment.classList.add('xlsxv-border-pattern', horizontal ? 'xlsxv-border-horizontal' : 'xlsxv-border-vertical');
  const perpendicular = `calc(anchor(${side}) - ${width / 2}px)`;
  // Include the corner pixels shared with perpendicular strokes.
  const offset = horizontal && rtl ? ' + .5px' : ' - .5px';
  const includeEnd = start + length >= 100 - 1e-6;
  const left = horizontal ? rtl ? `calc(anchor(right) - anchor-size(width) * ${(start + length) / 100}${offset}${includeEnd ? ' - 1px' : ''})`
    : `calc(anchor(left) + anchor-size(width) * ${start / 100}${offset})` : perpendicular;
  const top = horizontal ? perpendicular : `calc(anchor(top) + anchor-size(height) * ${start / 100}${offset})`;
  segment.style.setProperty('--xlsxv-border-insets', `${top} auto auto ${left}`);
  segment.style.setProperty('--xlsxv-border-length', `calc(anchor-size(${dimension}) * ${length / 100}${includeEnd ? ' + 1px' : ''})`);
  segment.style[horizontal ? 'height' : 'width'] = `${width}px`;
  if (length < 100) segment.style.setProperty('--xlsxv-forced-border', `${width}px ${nativePatternStyle(line)} CanvasText`);
  segment.style.backgroundImage = borderPatternImage(line, horizontal ? (rtl ? 'left' : 'right') : 'bottom', phase);
  return segment;
}

export function paintMergeBorders(cell: HTMLTableCellElement, merge: MergeFragment, index: SheetMerges,
  borders: BorderBox | undefined, differential: BorderBox | undefined, widths: ColumnWidths,
  rows: VisibleTracks, beforeRow: (row: number) => number, authoredRuns: ParsedSheet['mergeBorderRuns'], rtl: boolean, textRtl: boolean,
  gridLineColor: string | undefined, track: boolean): void {
  const { source } = merge, columns = widths.tracks;
  const clippedStart = columns.before(merge.firstColumn) > columns.before(source.firstColumn);
  const clippedEnd = columns.before(merge.lastColumn + 1) < columns.before(source.lastColumn + 1);
  const terminalSide = rtl ? 'left' : 'right';
  const clipped = {
    top: rows.before(merge.firstRow) > rows.before(source.firstRow),
    right: rtl ? clippedStart : clippedEnd,
    bottom: rows.before(merge.lastRow + 1) < rows.before(source.lastRow + 1),
    left: rtl ? clippedEnd : clippedStart
  };
  const terminal = index.hasStoredBorders && ((!clipped[terminalSide] && !borders?.[terminalSide]) || (!clipped.bottom && !borders?.bottom))
    ? index.terminalBorders(source, textRtl) : undefined;
  for (const side of sides) {
    if (clipped[side]) {
      cell.style.setProperty(`border-${side}`, '0px solid transparent');
      hideGridLine(cell, side);
      continue;
    }
    const horizontal = side === 'top' || side === 'bottom';
    const first = horizontal ? merge.firstColumn : merge.firstRow, last = horizontal ? merge.lastColumn : merge.lastRow;
    const differentialLine = differential?.[side];
    if (differentialLine && !hasSpreadsheetBorderPattern(differentialLine)) {
      if (track) recordBorder(cell, side, differentialLine);
      continue;
    }
    const authored = differentialLine ? undefined : authoredRuns?.(source, side, first, last);
    const fallback = borders?.[side] ?? (side === terminalSide || side === 'bottom' ? terminal?.[side] : undefined);
    const fallbackPattern = hasSpreadsheetBorderPattern(fallback) ? fallback : undefined;
    if (!differentialLine && !index.hasStoredBorders && !authored?.length && !fallbackPattern) {
      if (track) recordBorder(cell, side, borders?.[side]);
      continue;
    }
    const before = horizontal ? (column: number) => widths.before(column) : beforeRow;
    const origin = before(first), length = before(last + 1) - origin;
    const phase = () => origin - before(horizontal ? source.firstColumn : source.firstRow);
    if (differentialLine) {
      reservePatternWidth(cell, side, differentialLine);
      const offset = phase();
      const element = paintBorderPattern(cell, side, differentialLine, 0, 100, offset, rtl);
      if (track) recordBorder(cell, side, differentialLine, element, 0, 100, offset);
      continue;
    }
    const defaultBorder = fallback ? lineStyleToBorder(fallback) : authored ? cell.style.getPropertyValue(`border-${side}`) : '';
    const segments: BorderSegment[] = [];
    const add = (start: number, end: number, border: string, line: LineStyle | undefined) => {
      if (start >= end) return;
      const previous = segments.at(-1);
      if (previous?.border === border && previous.end === start && previous.line?.dash === line?.dash) previous.end = end;
      else segments.push({ start, end, border, line });
    };
    let cursor = 0;
    for (const [firstTrack, lastTrack, line] of authored ?? index.edgeBorders(merge, side, textRtl)) {
      const start = before(firstTrack) - origin, end = before(lastTrack + 1) - origin;
      const border = lineStyleToBorder(line);
      const pattern = hasSpreadsheetBorderPattern(line) ? line : undefined;
      if (start >= end || (border === defaultBorder && pattern?.dash === fallbackPattern?.dash)) continue;
      add(cursor, start, defaultBorder, fallback);
      add(start, end, border, line);
      cursor = end;
    }
    add(cursor, length, defaultBorder, fallback);
    if (segments.length === 1) {
      const [{ border, line }] = segments;
      if (border) {
        let element: HTMLElement | undefined, offset = 0;
        if (hasSpreadsheetBorderPattern(line)) {
          reservePatternWidth(cell, side, line);
          offset = phase();
          element = paintBorderPattern(cell, side, line, 0, 100, offset, rtl);
        } else cell.style.setProperty(`border-${side}`, border);
        if (track) recordBorder(cell, side, line, element, 0, 100, offset);
        hideGridLine(cell, side);
      }
    } else if (segments.length > 1) {
      cell.style.setProperty(`border-${side}`, '0px solid transparent');
      hideGridLine(cell, side);
      for (const { start, end, border, line } of segments) {
        const from = start / length * 100, span = (end - start) / length * 100;
        if (hasSpreadsheetBorderPattern(line)) {
          const offset = phase() + start;
          const element = paintBorderPattern(cell, side, line, from, span, offset, rtl);
          if (track) recordBorder(cell, side, line, element, from, span, offset);
          continue;
        }
        const stroke = border || (gridLineColor && !authored && (side === terminalSide || side === 'bottom') ? `1px solid ${gridLineColor}` : '');
        if (!stroke) continue;
        const segment = appendBorderSegment(cell, side, from, span, stroke, rtl);
        if (track) recordBorder(cell, side, line, segment, from, span);
        if (!border) segment.dataset.gridline = side;
      }
    }
  }
}

export function appendBorderSegment(cell: HTMLTableCellElement, side: MergeBorderSide, start: number, length: number, border: string, rtl: boolean): HTMLElement {
  const segment = cell.ownerDocument.createElement('span');
  const horizontal = side === 'top' || side === 'bottom';
  segment.className = 'xlsxv-merge-border-segment';
  segment.setAttribute('aria-hidden', 'true');
  segment.style.setProperty(side, '0');
  segment.style.setProperty(`border-${side}`, border);
  segment.style[horizontal ? (rtl ? 'right' : 'left') : 'top'] = `${start}%`;
  segment.style[horizontal ? 'width' : 'height'] = `${length}%`;
  cell.append(segment);
  return segment;
}

function hideGridLine(cell: HTMLTableCellElement, side: MergeBorderSide): void {
  if (side !== 'top') cell.style.setProperty(`--xlsxv-grid-${side}`, 'transparent');
}
