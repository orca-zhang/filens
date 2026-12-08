import type { BorderBox, LineStyle } from '@filens/core';
import type { ParsedCellStyle } from './types';

export function cellBorders(style: Pick<ParsedCellStyle, 'borders' | 'rtlBorders'> | undefined, rtl: boolean): BorderBox | undefined {
  return (rtl ? style?.rtlBorders : undefined) ?? style?.borders;
}

const dashDot = [9, 3, 3, 3], dashDotDot = [9, 3, 3, 3, 3, 3];
export const spreadsheetBorderPatterns = new Map<string, number[]>([
  ['dotted', [2, 2]], ['dashed', [3, 1]], ['mediumDashed', [9, 3]],
  ['dashDot', dashDot], ['mediumDashDot', dashDot], ['dashDotDot', dashDotDot], ['mediumDashDotDot', dashDotDot],
  ['slantDashDot', [10, 2, 4, 2]], ['hair', [1, 1]]
]);
const slantDirections = { right: '45deg', left: '315deg', bottom: '135deg' };
export type SpreadsheetPatternedBorder = LineStyle & { dashPattern: number[] };

export function hasSpreadsheetBorderPattern(line: LineStyle | undefined): line is SpreadsheetPatternedBorder {
  const dash = line?.dash;
  return !!line?.dashPattern?.length && (dash === 'dot' || dash === 'dash' || spreadsheetBorderPatterns.has(dash ?? ''));
}

export function canPaintNativePattern(line: SpreadsheetPatternedBorder): boolean {
  return line.dash === 'hair' || line.dash === 'dot' || line.dash === 'dash';
}

export function nativePatternStyle(line: SpreadsheetPatternedBorder): 'dotted' | 'dashed' {
  return line.dash === 'hair' || line.dash === 'dot' ? 'dotted' : 'dashed';
}

export function borderPatternImage(line: SpreadsheetPatternedBorder, direction: keyof typeof slantDirections, phase: number): string {
  const pattern = line.dashPattern;
  const slant = line.dash === 'slantDashDot';
  const scale = slant ? Math.SQRT1_2 : 1;
  const period = pattern.reduce((total, length) => total + length, 0);
  let position = -(phase % period) * scale;
  const stops = pattern.map((length, index) => {
    const start = position;
    position += length * scale;
    return `${index % 2 ? 'transparent' : line.color ?? '#000000'} ${start}px ${position}px`;
  });
  return `repeating-linear-gradient(${slant ? slantDirections[direction] : `to ${direction}`}, ${stops.join(', ')})`;
}
