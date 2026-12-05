import type { BorderBox, LineStyle } from '@filens/core';
import type { ParsedCellStyle } from './types';

export function cellBorders(style: Pick<ParsedCellStyle, 'borders' | 'rtlBorders'> | undefined, rtl: boolean): BorderBox | undefined {
  return (rtl ? style?.rtlBorders : undefined) ?? style?.borders;
}

const dashDot = [9, 3, 3, 3], dashDotDot = [9, 3, 3, 3, 3, 3];
export const spreadsheetBorderPatterns = new Map<string, number[]>([
  ['dashDot', dashDot], ['mediumDashDot', dashDot], ['dashDotDot', dashDotDot], ['mediumDashDotDot', dashDotDot],
  ['slantDashDot', [10, 2, 4, 2]], ['hair', [1, 1]]
]);
const slantDirections = { right: '45deg', left: '315deg', bottom: '135deg' };
export type SpreadsheetPatternedBorder = LineStyle & { dashPattern: number[] };

export function hasSpreadsheetBorderPattern(line: LineStyle | undefined): line is SpreadsheetPatternedBorder {
  return !!line?.dashPattern?.length && spreadsheetBorderPatterns.has(line.dash ?? '');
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
