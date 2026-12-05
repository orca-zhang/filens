import { buildPreviewFontStack } from '@filens/core';
import { columnRangeLookup } from './column-styles';
import type { ParsedColumnWidthSource, ParsedSheet } from './types';
import { VisibleTracks } from './visible-tracks';

function normalFontContext(document: Document, source: ParsedColumnWidthSource): CanvasRenderingContext2D | undefined {
  const font = source.font;
  if (!font?.fontFamily) return undefined;
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return undefined;
  const stack = buildPreviewFontStack(font.fontFamily, font.traits, font.resolvedFontFamily ? [font.resolvedFontFamily] : []);
  context.font = `${font.fontStyle ?? 'normal'} ${font.traits?.weight ?? 400} ${source.fontSize * 96 / 72}px ${stack}`;
  return context;
}

export function normalSpaceWidth(sheet: ParsedSheet, document: Document): number {
  const source = sheet.columnWidthSource;
  if (source) {
    try {
      const width = normalFontContext(document, source)?.measureText(' ').width;
      if (width && Number.isFinite(width)) return width;
    } catch { /* Use the Normal-size fallback when a canvas is unavailable. */ }
  }
  return (source?.fontSize ?? 11) / 3;
}

function columnPixels(width: number, digitWidth: number): number {
  return width === 0 ? 0 : Math.max(1, Math.trunc(((256 * width + Math.trunc(128 / digitWidth)) / 256) * digitWidth));
}

/** ISO 29500 col.width includes padding in character units; baseColWidth does not. */
function defaultColumnPixels(source: ParsedColumnWidthSource, digitWidth: number): number {
  return source.defaultWidth === undefined ? Math.max(1, Math.trunc(source.baseWidth * digitWidth + 5))
    : columnPixels(source.defaultWidth, digitWidth);
}

export function xlsxColumnWidths(count: number, source: ParsedColumnWidthSource, digitWidth = 7, showFormulas = false): number[] {
  // Formula view doubles the final pixel size, including the grid padding.
  const scale = showFormulas ? 2 : 1;
  const widths = Array<number>(Math.min(Math.max(count, 1), 16_384)).fill(defaultColumnPixels(source, digitWidth) * scale);
  // A source range only touches real sheet columns, including blank merge endpoints.
  // Apply in reverse so overlapping declarations retain the first match.
  for (let index = source.ranges.length - 1; index >= 0; index--) {
    const range = source.ranges[index];
    widths.fill(columnPixels(range.width, digitWidth) * scale,
      Math.min(widths.length, range.firstColumn - 1), Math.min(widths.length, range.lastColumn));
  }
  return widths;
}

export function normalDigitWidth(source: ParsedColumnWidthSource, document: Document): number {
  let digitWidth = 7;
  if (source.font?.fontFamily) {
    try {
      const context = normalFontContext(document, source);
      if (context) {
        const measured = Math.round(Math.max(...Array.from('0123456789', digit => context.measureText(digit).width)));
        if (Number.isFinite(measured) && measured > 0) digitWidth = measured;
      }
    } catch { /* Headless hosts without a canvas retain the 11pt Calibri baseline. */ }
  }
  return digitWidth;
}

export function sheetColumnWidths(sheet: ParsedSheet, document: Document, count = sheet.columnCount): readonly number[] | undefined {
  const source = sheet.columnWidthSource;
  if (!source) return sheet.columnWidths;
  const digitWidth = normalDigitWidth(source, document);
  return xlsxColumnWidths(count, source, digitWidth, sheet.showFormulas);
}

const formulaWidthLookups = new WeakMap<ParsedSheet, (column: number) => readonly [number, boolean]>();

function savedDigitWidth(source: ParsedColumnWidthSource, measured: number): number {
  const fractions = new Set<number>();
  for (const { width, customWidth } of source.ranges) {
    const units = width * 256;
    if (customWidth && Number.isInteger(units) && units % 256) fractions.add(units % 256);
  }
  if (fractions.size < 2) return measured;
  // Excel's saved widths can retain the authoring system's integer pixel spacing.
  const savedFractions = [...fractions];
  const fits = (digit: number) => savedFractions.every(units =>
    Math.trunc(Math.ceil(units * digit / 256) * 256 / digit) === units);
  if (fits(measured)) return measured;
  let closest = measured, distance = Infinity;
  const limit = Math.min(255, Math.ceil(source.fontSize * 96 / 72));
  for (let digit = 1; digit <= limit; digit++) {
    const delta = Math.abs(measured - digit);
    if (delta < distance && fits(digit)) {
      closest = digit;
      distance = delta;
    }
  }
  return closest;
}

export function formulaColumnWidth(sheet: ParsedSheet, column: number): readonly [number, boolean] {
  let lookup = formulaWidthLookups.get(sheet);
  if (!lookup) {
    const source = sheet.columnWidthSource;
    const measured = source && typeof document !== 'undefined' ? normalDigitWidth(source, document) : 7;
    const digitWidth = source ? savedDigitWidth(source, measured) : measured;
    const fallback = source ? defaultColumnPixels(source, digitWidth) : 8 * digitWidth + 5;
    const find = columnRangeLookup(source?.ranges ?? []);
    const visible = new VisibleTracks(16_384, sheet.hiddenColumns);
    lookup = column => {
      const range = find(column);
      const pixels = range ? columnPixels(range.width, digitWidth) : fallback;
      const characters = Math.round((pixels - 5) / digitWidth * 100) / 100;
      return [visible.includes(column) ? Math.max(0, Math.round(characters)) : 0,
        range?.customWidth === undefined ? pixels === fallback : !range.customWidth];
    };
    formulaWidthLookups.set(sheet, lookup);
  }
  return lookup(column);
}
