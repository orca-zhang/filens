import type { ParsedCellStyle } from './types';

export const XLSX_PATTERN_TILE_SIZE = 8;
const images = new WeakMap<NonNullable<ParsedCellStyle['fill']>, string>();

// The SpreadsheetML patterns use the gray densities and stripe and crosshatch
// families described by the Excel FillPattern enumeration in [MS-XLS].
function foreground(pattern: string, x: number, y: number): boolean {
  const column = x & 3, row = y & 3;
  const rising = (x + y) & 3, falling = (x - y) & 3;
  const outerColumn = column === 0 || column === 3;
  switch (pattern) {
    case 'mediumGray': return ((x + y) & 1) === 0;
    case 'darkGray': return column !== 1 + 2 * (y & 1);
    case 'lightGray': return ((x + 2 * y) & 3) === 2;
    case 'gray125': return (y & 1) === 0 && rising === 0;
    case 'gray0625': return (y & 1) === 0 && ((x + 2 * y) & 7) === 2;
    case 'darkHorizontal': return row >= 2;
    case 'darkVertical': return column >= 2;
    case 'darkDown': return rising >= 2;
    case 'darkUp': return falling < 2;
    case 'darkGrid': return outerColumn === (row === 0 || row === 3);
    case 'darkTrellis': return (y & 1) === 0 || outerColumn === (row === 3);
    case 'lightHorizontal': return row === 2;
    case 'lightVertical': return column === 2;
    case 'lightDown': return rising === 3;
    case 'lightUp': return falling === 0;
    case 'lightGrid': return row === 2 || column === 2;
    case 'lightTrellis': return rising === 0 || falling === 0;
    default: return false;
  }
}

export function xlsxPatternImage(fill?: ParsedCellStyle['fill']): string | undefined {
  if (fill?.type !== 'pattern' || !fill.spreadsheetPattern) return undefined;
  const saved = images.get(fill);
  if (saved !== undefined) return saved;
  // A two-color BMP keeps the tile portable without a canvas or a codec.
  const pixels = 62, stride = 4;
  const bitmap = new Uint8Array(pixels + stride * XLSX_PATTERN_TILE_SIZE);
  const header = new DataView(bitmap.buffer);
  bitmap.set([66, 77]);
  header.setUint32(2, bitmap.length, true);
  header.setUint32(10, pixels, true);
  header.setUint32(14, 40, true);
  header.setUint32(18, XLSX_PATTERN_TILE_SIZE, true);
  header.setUint32(22, XLSX_PATTERN_TILE_SIZE, true);
  header.setUint16(26, 1, true);
  header.setUint16(28, 1, true);
  header.setUint32(34, stride * XLSX_PATTERN_TILE_SIZE, true);
  header.setUint32(46, 2, true);
  header.setUint32(54, Number.parseInt((fill.backgroundColor ?? '#FFFFFF').slice(1), 16), true);
  header.setUint32(58, Number.parseInt((fill.foregroundColor ?? '#000000').slice(1), 16), true);
  for (let y = 0; y < XLSX_PATTERN_TILE_SIZE; y++) {
    let mask = 0;
    for (let x = 0; x < XLSX_PATTERN_TILE_SIZE; x++) {
      mask = (mask << 1) | Number(foreground(fill.spreadsheetPattern, x, y));
    }
    bitmap[pixels + (XLSX_PATTERN_TILE_SIZE - 1 - y) * stride] = mask;
  }
  const image = `url("data:image/bmp;base64,${btoa(String.fromCharCode(...bitmap))}")`;
  images.set(fill, image);
  return image;
}
