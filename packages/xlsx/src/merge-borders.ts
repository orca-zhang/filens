import { lineStyleToBorder, type BorderBox, type LineStyle } from '@filens/core';
import { borderPatternImage, hasSpreadsheetBorderPattern, type SpreadsheetPatternedBorder } from './cell-borders';
import type { ColumnWidths } from './column-widths';
import type { MergeBorderSide, MergeFragment, SheetMerges } from './merged-cells';
import type { ParsedSheet } from './types';
import type { VisibleTracks } from './visible-tracks';

interface BorderSegment { start: number; end: number; border: string; pattern?: SpreadsheetPatternedBorder }
const sides = ['top', 'right', 'bottom', 'left'] as const;

export function paintCellBorderPatterns(cell: HTMLTableCellElement, borders: BorderBox | undefined, rtl: boolean): void {
  if (!borders) return;
  for (const side of sides) {
    const line = borders[side];
    if (hasSpreadsheetBorderPattern(line)) {
      reservePatternWidth(cell, side, line);
      paintBorderPattern(cell, side, line, 0, 100, 0, rtl);
    }
  }
}

function reservePatternWidth(cell: HTMLTableCellElement, side: MergeBorderSide, line: LineStyle): void {
  cell.style.setProperty(`border-${side}`, `${line.width ?? 1}px solid transparent`);
}

function paintBorderPattern(cell: HTMLTableCellElement, side: MergeBorderSide, line: SpreadsheetPatternedBorder,
  start: number, length: number, phase: number, rtl: boolean): void {
  const width = line.width ?? 1;
  cell.classList.add('xlsxv-has-border-pattern');
  const segment = appendBorderSegment(cell, side, start, length, '', rtl);
  const horizontal = side === 'top' || side === 'bottom';
  segment.classList.add('xlsxv-border-pattern');
  segment.style[horizontal ? 'height' : 'width'] = `${width}px`;
  segment.style.backgroundImage = borderPatternImage(line, horizontal ? (rtl ? 'left' : 'right') : 'bottom', phase);
}

export function paintMergeBorders(cell: HTMLTableCellElement, merge: MergeFragment, index: SheetMerges,
  borders: BorderBox | undefined, differential: BorderBox | undefined, widths: ColumnWidths,
  rows: VisibleTracks, beforeRow: (row: number) => number, authoredRuns: ParsedSheet['mergeBorderRuns'], rtl: boolean, textRtl: boolean,
  gridLineColor: string | undefined): void {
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
    if (differentialLine && !hasSpreadsheetBorderPattern(differentialLine)) continue;
    const authored = differentialLine ? undefined : authoredRuns?.(source, side, first, last);
    const fallback = borders?.[side] ?? (side === terminalSide || side === 'bottom' ? terminal?.[side] : undefined);
    const fallbackPattern = hasSpreadsheetBorderPattern(fallback) ? fallback : undefined;
    if (!differentialLine && !index.hasStoredBorders && !authored?.length && !fallbackPattern) continue;
    const before = horizontal ? (column: number) => widths.before(column) : beforeRow;
    const origin = before(first), length = before(last + 1) - origin;
    const phase = () => origin - before(horizontal ? source.firstColumn : source.firstRow);
    if (differentialLine) {
      reservePatternWidth(cell, side, differentialLine);
      paintBorderPattern(cell, side, differentialLine, 0, 100, phase(), rtl);
      continue;
    }
    const defaultBorder = fallback ? lineStyleToBorder(fallback) : authored ? cell.style.getPropertyValue(`border-${side}`) : '';
    const segments: BorderSegment[] = [];
    const add = (start: number, end: number, border: string, pattern: SpreadsheetPatternedBorder | undefined) => {
      if (start >= end) return;
      const previous = segments.at(-1);
      if (previous?.border === border && previous.end === start && previous.pattern?.dash === pattern?.dash) previous.end = end;
      else segments.push({ start, end, border, pattern });
    };
    let cursor = 0;
    for (const [firstTrack, lastTrack, line] of authored ?? index.edgeBorders(merge, side, textRtl)) {
      const start = before(firstTrack) - origin, end = before(lastTrack + 1) - origin;
      const border = lineStyleToBorder(line);
      const pattern = hasSpreadsheetBorderPattern(line) ? line : undefined;
      if (start >= end || (border === defaultBorder && pattern?.dash === fallbackPattern?.dash)) continue;
      add(cursor, start, defaultBorder, fallbackPattern);
      add(start, end, border, pattern);
      cursor = end;
    }
    add(cursor, length, defaultBorder, fallbackPattern);
    if (segments.length === 1) {
      const [{ border, pattern }] = segments;
      if (border) {
        if (pattern) {
          reservePatternWidth(cell, side, pattern);
          paintBorderPattern(cell, side, pattern, 0, 100, phase(), rtl);
        } else cell.style.setProperty(`border-${side}`, border);
        hideGridLine(cell, side);
      }
    } else if (segments.length > 1) {
      cell.style.setProperty(`border-${side}`, '0px solid transparent');
      hideGridLine(cell, side);
      for (const { start, end, border, pattern } of segments) {
        if (pattern) {
          paintBorderPattern(cell, side, pattern, start / length * 100, (end - start) / length * 100, phase() + start, rtl);
          continue;
        }
        const stroke = border || (gridLineColor && !authored && (side === terminalSide || side === 'bottom') ? `1px solid ${gridLineColor}` : '');
        if (!stroke) continue;
        const segment = appendBorderSegment(cell, side, start / length * 100, (end - start) / length * 100, stroke, rtl);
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
