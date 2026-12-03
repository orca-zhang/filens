import type { BorderBox } from '@filens/core';
import { cellBorders } from './cell-borders';
import { RowRangeIndex } from './row-range-index';
import { readDifferentialStyle, type colorReader } from './style-appearance';
import { presetDifferentials, presetElements, tableStylePresets } from './table-style-presets';
import type { ParsedCellStyle, ParsedConditionalStyle, ParsedSheet, ParsedTableRange } from './types';
import { sheetTracks, type VisibleTracks } from './visible-tracks';
import { readLocalPath, readPath, toArray } from './xml-values';

// ISO 29500 applies the table regions in this order, regardless of the order in the styles part.
const regions = ['wholeTable', 'firstColumnStripe', 'secondColumnStripe', 'firstRowStripe', 'secondRowStripe',
  'lastColumn', 'firstColumn', 'headerRow', 'totalRow', 'firstHeaderCell', 'lastHeaderCell', 'firstTotalCell', 'lastTotalCell'] as const;
type Region = typeof regions[number];
type TableStyleElements = Partial<Record<Region, { appearance: ParsedConditionalStyle; size: number }>>;

export interface TableStyle {
  elements: TableStyleElements;
  firstColumn: boolean;
  lastColumn: boolean;
  rowStripes: boolean;
  columnStripes: boolean;
}

export function readTableStyles(sheet: unknown, differentials: readonly ParsedConditionalStyle[], color: ReturnType<typeof colorReader>) {
  const styles = new Map<string, TableStyleElements>();
  for (const entry of toArray(readLocalPath(sheet, ['tableStyles', 'tableStyle']))) {
    const name = readPath(entry, ['name']);
    const table = readPath(entry, ['table']);
    if (typeof name !== 'string' || !name || table === '0' || table === 'false') continue;
    const elements: TableStyleElements = {};
    for (const item of toArray(readLocalPath(entry, ['tableStyleElement']))) {
      const region = readPath(item, ['type']) as Region;
      const id = readPath(item, ['dxfId']);
      if (!regions.includes(region) || typeof id !== 'string' || !/^\+?\d+$/.test(id)) continue;
      const appearance = differentials[Number(id)];
      if (!appearance) continue;
      const size = Number(readPath(item, ['size']) ?? 1);
      elements[region] = { appearance, size: Number.isSafeInteger(size) && size > 0 && size <= 0xffffffff ? size : 1 };
    }
    if (Object.keys(elements).length) styles.set(name.toLowerCase(), elements);
  }
  const defaultName = String(readLocalPath(sheet, ['tableStyles', 'defaultTableStyle']) ?? 'TableStyleMedium2').toLowerCase();
  const lookup = (name: string) => {
    const saved = styles.get(name);
    if (saved) return saved;
    const preset = presetTableStyle(name, color);
    if (preset) styles.set(name, preset);
    return preset;
  };
  return (name: string) => lookup(name.toLowerCase()) ?? lookup(defaultName) ?? lookup('tablestylemedium2');
}

function presetTableStyle(name: string, color: ReturnType<typeof colorReader>): TableStyleElements | undefined {
  const match = /^tablestyle(light|medium|dark)([1-9]\d?)$/.exec(name);
  if (!match) return;
  const family = match[1] as keyof typeof tableStylePresets;
  const preset: readonly number[] | undefined = tableStylePresets[family][Number(match[2]) - 1];
  if (!preset) return;
  const [definition, ...accents] = preset;
  const resolveColor = (node: unknown) => {
    const slot = Number(readPath(node, ['theme']));
    return slot < 4 || !Number.isFinite(slot) ? color(node)
      : color({ theme: String(accents[slot - 4]), tint: readPath(node, ['tint']) });
  };
  const elements: TableStyleElements = {};
  for (const [region, id] of Object.entries(presetElements[definition])) {
    elements[region as Region] = { size: 1, appearance: readDifferentialStyle(presetDifferentials[id], resolveColor) };
  }
  return elements;
}

export function readTableStyle(info: unknown, styles: ReturnType<typeof readTableStyles>): TableStyle | undefined {
  const name = readPath(info, ['name']);
  const elements = typeof name === 'string' && name.trim() ? styles(name) : undefined;
  if (!elements) return undefined;
  const enabled = (key: string) => {
    const value = readPath(info, [key]);
    return value === '1' || value === 'true';
  };
  return { elements, firstColumn: enabled('showFirstColumn'), lastColumn: enabled('showLastColumn'),
    rowStripes: enabled('showRowStripes'), columnStripes: enabled('showColumnStripes') };
}

const tableIndexes = new WeakMap<ParsedSheet, RowRangeIndex<ParsedTableRange> | null>();

export function tableStyleWindow(sheet: ParsedSheet, firstColumn: number, lastColumn: number) {
  if (!sheet.tables?.length) return undefined;
  let index = tableIndexes.get(sheet);
  if (index === undefined) {
    const styled = sheet.tables.filter(table => table.style);
    index = styled.length ? new RowRangeIndex(styled) : null;
    tableIndexes.set(sheet, index);
  }
  if (!index) return undefined;
  const ranges = index;
  const tracks = sheetTracks(sheet), rtl = Boolean(sheet.rightToLeft);
  let previousRow = 0;
  const tables: ParsedTableRange[] = [];
  return (row: number, column: number) => {
    if (row !== previousRow) {
      tables.length = 0;
      ranges.forEach(row, row, table => { tables.push(table); }, [firstColumn, lastColumn]);
      previousRow = row;
    }
    if (column < firstColumn || column > lastColumn) {
      let found: ParsedTableRange | undefined;
      ranges.forEach(row, row, table => { found ??= table; }, [column, column]);
      return found && appearanceAt(found, row, column, tracks, rtl);
    }
    const table = tables.find(table => column >= table.firstColumn && column <= table.lastColumn);
    return table && appearanceAt(table, row, column, tracks, rtl);
  };
}

function appearanceAt(table: ParsedTableRange, row: number, column: number, tracks: ReturnType<typeof sheetTracks>,
  rtl: boolean): ParsedConditionalStyle | undefined {
  const { firstRow, lastRow, firstColumn, lastColumn, headerRows, totalRows } = table;
  const { elements, rowStripes, columnStripes, firstColumn: highlightFirst, lastColumn: highlightLast } = table.style!;
  const firstData = firstRow + headerRows, lastData = lastRow - totalRows;
  const data = row >= firstData && row <= lastData;
  const first = column === firstColumn, last = column === lastColumn;
  let result: ParsedConditionalStyle | undefined;
  const apply = (region: Region, top = firstRow, bottom = lastRow, left = firstColumn, right = lastColumn) => {
    const appearance = elements[region]?.appearance;
    if (!appearance) return;
    const { borders, rtlBorders, innerBorders, ...style } = appearance;
    result ??= {};
    Object.assign(result, style);
    if (borders || innerBorders) {
      const outer = (rtl ? rtlBorders : undefined) ?? borders;
      const sides = result.borders ??= {};
      const edges: BorderBox = {
        top: row === top ? outer?.top : innerBorders?.horizontal,
        bottom: row === bottom ? outer?.bottom : innerBorders?.horizontal,
        left: (rtl ? column === right : column === left) ? outer?.left : innerBorders?.vertical,
        right: (rtl ? column === left : column === right) ? outer?.right : innerBorders?.vertical
      };
      for (const side of ['top', 'bottom', 'left', 'right'] as const) if (edges[side]) sides[side] = edges[side];
    }
  };
  const stripe = (track: VisibleTracks, at: number, start: number, end: number, one: Region, two: Region) => {
    const a = elements[one]?.size ?? 1, b = elements[two]?.size ?? 1;
    const ordinal = track.before(at), endOrdinal = track.before(end + 1);
    const offset = (ordinal - track.before(start)) % (a + b);
    const band = ordinal - offset;
    return offset < a ? [one, track.source(band + 1), track.source(Math.min(endOrdinal, band + a))] as const
      : [two, track.source(band + a + 1), track.source(Math.min(endOrdinal, band + a + b))] as const;
  };
  apply('wholeTable');
  if (data && columnStripes) {
    const [region, left, right] = stripe(tracks.columns, column, firstColumn, lastColumn, 'firstColumnStripe', 'secondColumnStripe');
    apply(region, firstData, lastData, left, right);
  }
  if (data && rowStripes) {
    const [region, top, bottom] = stripe(tracks.rows, row, firstData, lastData, 'firstRowStripe', 'secondRowStripe');
    apply(region, top, bottom);
  }
  if (last && highlightLast) apply('lastColumn', firstRow, lastRow, lastColumn, lastColumn);
  if (first && highlightFirst) apply('firstColumn', firstRow, lastRow, firstColumn, firstColumn);
  if (row < firstData) {
    apply('headerRow', firstRow, firstData - 1);
    if (first) apply('firstHeaderCell', firstRow, firstData - 1, firstColumn, firstColumn);
    if (last) apply('lastHeaderCell', firstRow, firstData - 1, lastColumn, lastColumn);
  } else if (row > lastData) {
    apply('totalRow', lastData + 1, lastRow);
    if (first) apply('firstTotalCell', lastData + 1, lastRow, firstColumn, firstColumn);
    if (last) apply('lastTotalCell', lastData + 1, lastRow, lastColumn, lastColumn);
  }
  return result;
}

export function inheritTableStyle(appearance: ParsedConditionalStyle, base: ParsedCellStyle | undefined,
  normal: ParsedCellStyle | undefined): ParsedCellStyle {
  const result = { ...base };
  const inherit = <K extends keyof ParsedCellStyle & keyof ParsedConditionalStyle>(key: K) => {
    if (appearance[key] !== undefined && (!base || base[key] === normal?.[key])) result[key] = appearance[key];
  };
  for (const key of ['fill', 'color', 'numberFormat', 'underline', 'strike', 'diagonal'] as const) inherit(key);
  const font = base?.font;
  const weight = appearance.bold === undefined || font?.traits?.weight !== normal?.font?.traits?.weight
    ? undefined : appearance.bold ? 700 : 400;
  const italic = appearance.italic === undefined || font?.fontStyle !== normal?.font?.fontStyle
    ? undefined : appearance.italic ? 'italic' : 'normal';
  if (weight !== undefined || italic) {
    result.font = { ...font, fontStyle: italic ?? font?.fontStyle,
      traits: weight === undefined ? font?.traits : { ...font?.traits, weight } };
  }
  if (appearance.borders) {
    result.borders = { ...appearance.borders, ...(base?.borders !== normal?.borders ? base?.borders : undefined) };
    const directRtl = cellBorders(base, true);
    result.rtlBorders = { ...appearance.borders, ...(directRtl !== cellBorders(normal, true) ? directRtl : undefined) };
  }
  return result;
}
