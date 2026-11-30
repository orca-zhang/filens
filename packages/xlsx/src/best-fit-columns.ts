import { cellTextContext, cellTextFont } from './cell-text-metrics';
import type { FormattedCellValue } from './number-formats';
import type { ParsedCell, ParsedSheet } from './types';
import { normalDigitWidth } from './xlsx-column-widths';

export type FitColumn = (column: number, cell: HTMLTableCellElement, value: string,
  format: FormattedCellValue | undefined, icon: boolean, type: ParsedCell['valueType']) => number;

const decimalDigits = /\p{Nd}/gu;
const maxCachedWidths = 2048;
const maxCachedFonts = 64;

export function createBestFitMeasurer(sheet: ParsedSheet, document: Document, minimums?: Map<number, number>): FitColumn | undefined {
  const source = sheet.columnWidthSource;
  if (!source || sheet.showFormulas || !source.ranges.some(range => range.bestFit)) return;
  const context = cellTextContext(document);
  if (!context) return;
  const columns = new Uint8Array(16_385);
  for (let index = source.ranges.length - 1; index >= 0; index--) {
    const range = source.ranges[index];
    // Widths and best-fit eligibility use the same precedence when ranges overlap.
    columns.fill(Number(Boolean(range.bestFit)), range.firstColumn, range.lastColumn + 1);
  }
  if (minimums) for (const column of minimums.keys()) if (!columns[column]) minimums.delete(column);
  const maximum = 255 * normalDigitWidth(source, document);
  const textWidths = new Map<string, number>();
  const digitAdjustments = new Map<string, Map<string, number>>();
  return (column, cell, value, format, icon, type) => {
    if (!columns[column] || (type !== 'date' && (type !== undefined || !value.trim() || !Number.isFinite(Number(value))))) return 0;
    const text = format?.text ?? cell.textContent ?? value;
    if (!text || /[\r\n]/.test(text)) return 0;
    const style = cell.style, size = Number.parseFloat(style.fontSize) || 12;
    const font = cellTextFont(style, size), tabular = Boolean(format?.alignRight);
    const direction = cell.dir === 'rtl' ? 'rtl' : 'ltr';
    const key = text.length <= 256 && (format?.spacing?.length ?? 0) <= 16
      ? JSON.stringify([font, direction, tabular, text, format?.spacing]) : '';
    let measured = key ? textWidths.get(key) : undefined;
    if (measured === undefined) {
      context.font = font;
      context.direction = direction;
      if ('fontKerning' in context) context.fontKerning = tabular ? 'none' : 'auto';
      let adjustments: Map<string, number> | undefined;
      if (tabular) {
        adjustments = digitAdjustments.get(font);
        if (!adjustments) {
          if (digitAdjustments.size >= maxCachedFonts) digitAdjustments.delete(digitAdjustments.keys().next().value!);
          digitAdjustments.set(font, adjustments = new Map());
        }
        const glyphs = new Set(text.match(decimalDigits));
        if (!adjustments.size) for (const digit of '0123456789') glyphs.add(digit);
        for (const glyph of adjustments.keys()) glyphs.delete(glyph);
        if (glyphs.size) measureTabularDigits(document, context, font, glyphs, adjustments);
      }
      const measure = (part: string) => {
        if (!part) return 0;
        let width = context.measureText(part).width;
        if (adjustments) for (const glyph of part.match(decimalDigits) ?? []) width += adjustments.get(glyph) ?? 0;
        return width;
      };
      measured = 0;
      let start = 0;
      for (const space of format?.spacing ?? []) {
        if (space.kind === 'fill') continue;
        const pad = space.glyph === '0' ? measure('0') : context.measureText(space.glyph).width;
        measured += measure(text.slice(start, space.offset)) + pad;
        start = space.offset + 1;
      }
      measured += measure(text.slice(start));
      if (key && key.length <= 512) {
        if (textWidths.size >= maxCachedWidths) textWidths.delete(textWidths.keys().next().value!);
        textWidths.set(key, measured);
      }
    }
    const padding = (Number.parseFloat(style.paddingLeft) || 8) + (Number.parseFloat(style.paddingRight) || 8);
    const border = (Number.parseFloat(style.borderLeftWidth) || 0) + (Number.parseFloat(style.borderRightWidth) || 0);
    return Math.min(maximum, Math.ceil(measured + (icon ? 1.3 * size : 0) + padding + Math.max(1, border)));
  };
}

function measureTabularDigits(document: Document, context: CanvasRenderingContext2D, font: string,
  glyphs: ReadonlySet<string>, adjustments: Map<string, number>): void {
  const probe = document.createElement('span');
  // Canvas cannot select tabular figures. Shape the digits in the DOM once per font.
  probe.style.cssText = 'all:initial;position:fixed;top:0;left:0;visibility:hidden;white-space:pre;pointer-events:none';
  probe.style.font = font;
  probe.style.fontVariantNumeric = 'tabular-nums';
  probe.style.fontKerning = 'none';
  probe.setAttribute('aria-hidden', 'true');
  const samples = Array.from(glyphs, glyph => {
    const digit = document.createElement('span');
    digit.style.cssText = 'display:inline-block;padding:0;border:0';
    digit.textContent = glyph.repeat(16);
    probe.append(digit);
    return { glyph, digit };
  });
  (document.body ?? document.documentElement).append(probe);
  try {
    for (const { glyph, digit } of samples) {
      const width = Number.parseFloat(document.defaultView?.getComputedStyle(digit).width ?? '');
      const difference = width / 16 - context.measureText(glyph).width;
      adjustments.set(glyph, Number.isFinite(difference) && Math.abs(difference) >= 1 / 64 ? difference : 0);
    }
  } finally {
    probe.remove();
  }
}
