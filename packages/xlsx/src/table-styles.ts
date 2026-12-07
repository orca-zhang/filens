import type { BorderBox } from '@filens/core';
import { cellBorders } from './cell-borders';
import { RowRangeIndex } from './row-range-index';
import { readDifferentialStyle, type colorReader, type DifferentialStyleLookup } from './style-appearance';
import { presetDifferentials, presetElements, tableStylePresets } from './table-style-presets';
import type { ParsedCellStyle, ParsedConditionalStyle, ParsedMerge, ParsedSheet, ParsedTableRange } from './types';
import { sheetTracks, type VisibleTracks } from './visible-tracks';
import { readLocalPath, readPath, toArray } from './xml-values';

// ISO 29500 applies the table regions in this order, regardless of the order in the styles part.
const tableRegions = ['wholeTable', 'firstColumnStripe', 'secondColumnStripe', 'firstRowStripe', 'secondRowStripe',
  'lastColumn', 'firstColumn', 'headerRow', 'totalRow', 'firstHeaderCell', 'lastHeaderCell', 'firstTotalCell', 'lastTotalCell'] as const;
const subtotalRows = ['firstSubtotalRow', 'secondSubtotalRow', 'thirdSubtotalRow'] as const;
const subtotalColumns = ['firstSubtotalColumn', 'secondSubtotalColumn', 'thirdSubtotalColumn'] as const;
const rowSubheadings = ['firstRowSubheading', 'secondRowSubheading', 'thirdRowSubheading'] as const;
const columnSubheadings = ['firstColumnSubheading', 'secondColumnSubheading', 'thirdColumnSubheading'] as const;
const pageFieldRegions = ['pageFieldLabels', 'pageFieldValues'] as const;
const pivotRegions = [...tableRegions, ...subtotalRows, ...subtotalColumns, ...rowSubheadings, ...columnSubheadings, ...pageFieldRegions, 'blankRow'] as const;
type Region = typeof pivotRegions[number];
type TableStyleElements = Partial<Record<Region, { appearance: ParsedConditionalStyle; size: number }>>;

export interface TableStyle {
  elements: TableStyleElements;
  firstColumn: boolean;
  lastColumn: boolean;
  rowStripes: boolean;
  columnStripes: boolean;
}

export interface PivotBodyStyleRange extends ParsedMerge {
  style?: TableStyle;
  headerRows: number;
  totalRows: number;
  totalColumns: number;
  firstDataColumn: number;
  showColumnHeaders: boolean;
  rowSubtotals: ReadonlyMap<number, number>;
  columnSubtotals: ReadonlyMap<number, number>;
  rowHeadings?: ReadonlyMap<number, number>;
  columnHeadings?: readonly number[];
  formats?: PivotAreaFormat[];
  differentialStyles?: never;
}

export interface PivotAreaFormat extends ParsedMerge {
  appearance: ParsedConditionalStyle;
  rowRuns?: readonly number[];
  columnRuns?: readonly number[];
}

interface PivotPageStyleRange extends ParsedMerge {
  style?: TableStyle;
  pageFieldRegion: typeof pageFieldRegions[number];
  formats?: PivotAreaFormat[];
}

export type PivotStyleRange = PivotBodyStyleRange | PivotPageStyleRange;

interface TableRowDifferentials {
  header?: ParsedConditionalStyle;
  data?: ParsedConditionalStyle;
  total?: ParsedConditionalStyle;
}

export interface TableDifferentialStyles {
  rows?: TableRowDifferentials;
  columns?: ReadonlyMap<number, TableRowDifferentials>;
  tableBorder?: ParsedConditionalStyle;
  headerBorder?: ParsedConditionalStyle;
  totalBorder?: ParsedConditionalStyle;
}

export function createTableDifferentialReader(differentials: DifferentialStyleLookup) {
  const lookup = (node: unknown, attribute: string) => {
    const id = readPath(node, [attribute]);
    return typeof id === 'string' && /^\+?\d+$/.test(id) ? differentials(Number(id)) : undefined;
  };
  const readRows = (node: unknown) => {
    const header = lookup(node, 'headerRowDxfId');
    const data = lookup(node, 'dataDxfId');
    const total = lookup(node, 'totalsRowDxfId');
    return header || data || total ? { header, data, total } : undefined;
  };
  let columns: Map<number, TableRowDifferentials> | undefined;
  return {
    readColumn(entry: unknown, index: number) {
      const styles = readRows(entry);
      if (styles) (columns ??= new Map()).set(index, styles);
    },
    finish(table: unknown): TableDifferentialStyles | undefined {
      const rows = readRows(table);
      const tableBorder = lookup(table, 'tableBorderDxfId');
      const headerBorder = lookup(table, 'headerRowBorderDxfId');
      const totalBorder = lookup(table, 'totalsRowBorderDxfId');
      return rows || columns || tableBorder || headerBorder || totalBorder ? { rows, columns, tableBorder, headerBorder, totalBorder } : undefined;
    }
  };
}

export function readTableStyles(sheet: unknown, differentials: DifferentialStyleLookup | undefined, color: ReturnType<typeof colorReader>) {
  const styles = new Map<string, TableStyleElements>();
  const custom = new Map<string, unknown[]>();
  for (const entry of toArray(readLocalPath(sheet, ['tableStyles', 'tableStyle']))) {
    const name = readPath(entry, ['name']);
    if (typeof name !== 'string' || !name) continue;
    const key = name.toLowerCase();
    let definitions = custom.get(key);
    if (!definitions) custom.set(key, definitions = []);
    definitions.push(entry);
  }
  const readElements = (entry: unknown, pivot: boolean) => {
    const applies = readPath(entry, [pivot ? 'pivot' : 'table']);
    if (applies === '0' || applies === 'false') return;
    const allowed: readonly Region[] = pivot ? pivotRegions : tableRegions;
    const elements: TableStyleElements = {};
    for (const item of toArray(readLocalPath(entry, ['tableStyleElement']))) {
      const region = readPath(item, ['type']) as Region;
      const id = readPath(item, ['dxfId']);
      if (!allowed.includes(region) || typeof id !== 'string' || !/^\+?\d+$/.test(id)) continue;
      const appearance = differentials?.(Number(id));
      if (!appearance) continue;
      const size = Number(readPath(item, ['size']) ?? 1);
      elements[region] = { appearance, size: Number.isSafeInteger(size) && size > 0 && size <= 0xffffffff ? size : 1 };
    }
    return Object.keys(elements).length ? elements : undefined;
  };
  const defaultName = String(readLocalPath(sheet, ['tableStyles', 'defaultTableStyle']) ?? 'TableStyleMedium2').toLowerCase();
  const lookup = (name: string, pivot = false) => {
    const key = (pivot ? '1' : '0') + name;
    const saved = styles.get(key);
    if (saved) return saved;
    const definitions = custom.get(name);
    let elements: TableStyleElements | undefined;
    for (let i = (definitions?.length ?? 0) - 1; definitions && i >= 0 && !elements; i--) elements = readElements(definitions[i], pivot);
    elements ??= presetTableStyle(name, pivot, color);
    if (elements) styles.set(key, elements);
    return elements;
  };
  return (name: string, pivot = false) => lookup(name.toLowerCase(), pivot)
    ?? (pivot ? undefined : lookup(defaultName) ?? lookup('tablestylemedium2'));
}

function presetTableStyle(name: string, pivot: boolean, color: ReturnType<typeof colorReader>): TableStyleElements | undefined {
  const match = /^(table|pivot)style(light|medium|dark)([1-9]\d?)$/.exec(name);
  if (!match || (match[1] === 'pivot') !== pivot) return;
  const family = ((pivot ? 'pivot' : '') + match[2]) as keyof typeof tableStylePresets;
  const preset: readonly number[] | undefined = tableStylePresets[family][Number(match[3]) - 1];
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

export function readTableStyle(info: unknown, styles: ReturnType<typeof readTableStyles>, pivot = false): TableStyle | undefined {
  const name = readPath(info, ['name']);
  const elements = typeof name === 'string' && name.trim() ? styles(name, pivot) : undefined;
  if (!elements) return undefined;
  const enabled = (key: string) => {
    const value = readPath(info, [key]);
    return value === '1' || value === 'true';
  };
  return { elements, firstColumn: enabled(pivot ? 'showRowHeaders' : 'showFirstColumn'), lastColumn: enabled('showLastColumn'),
    rowStripes: enabled('showRowStripes'), columnStripes: enabled(pivot ? 'showColStripes' : 'showColumnStripes') };
}

type StyledTableRange = ParsedTableRange | PivotStyleRange;
const tableIndexes = new WeakMap<ParsedSheet, RowRangeIndex<StyledTableRange> | null>();

export function setPivotStyles(sheet: ParsedSheet, styles: readonly PivotStyleRange[]): void {
  if (!styles.length) return;
  sheet.pivotStyles = styles;
  tableIndexes.delete(sheet);
}

export function tableStyleWindow(sheet: ParsedSheet, firstColumn: number, lastColumn: number) {
  if (!sheet.tables?.length && !sheet.pivotStyles?.length) return undefined;
  let index = tableIndexes.get(sheet);
  if (index === undefined) {
    const styled = [...sheet.tables?.filter(table => table.style || table.differentialStyles) ?? [], ...sheet.pivotStyles ?? []];
    index = styled.length ? new RowRangeIndex(styled) : null;
    tableIndexes.set(sheet, index);
  }
  if (!index) return undefined;
  const ranges = index;
  const tracks = sheetTracks(sheet), rtl = Boolean(sheet.rightToLeft);
  let previousRow = 0;
  const tables: StyledTableRange[] = [];
  return (row: number, column: number) => {
    if (row !== previousRow) {
      tables.length = 0;
      ranges.forEach(row, row, table => { tables.push(table); }, [firstColumn, lastColumn]);
      previousRow = row;
    }
    if (column < firstColumn || column > lastColumn) {
      let found: StyledTableRange | undefined;
      ranges.forEach(row, row, table => { found ??= table; }, [column, column]);
      return found && appearanceAt(found, row, column, tracks, rtl);
    }
    const table = tables.find(table => column >= table.firstColumn && column <= table.lastColumn);
    return table && appearanceAt(table, row, column, tracks, rtl);
  };
}

function appearanceAt(table: StyledTableRange, row: number, column: number, tracks: ReturnType<typeof sheetTracks>,
  rtl: boolean): ParsedConditionalStyle | undefined {
  const { firstRow, lastRow, firstColumn, lastColumn } = table;
  const { elements, rowStripes, columnStripes, firstColumn: highlightFirst, lastColumn: highlightLast } = table.style ?? {};
  let result: ParsedConditionalStyle | undefined;
  const apply = (source: Region | ParsedConditionalStyle | undefined, top = firstRow, bottom = lastRow,
    left = firstColumn, right = lastColumn, borderOnly = false) => {
    const appearance = typeof source === 'string' ? elements?.[source]?.appearance : source;
    if (!appearance) return;
    const { borders, rtlBorders, innerBorders, ...style } = appearance;
    result ??= {};
    if (!borderOnly) Object.assign(result, style);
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
  if ('pageFieldRegion' in table) {
    apply(table.pageFieldRegion);
    if (table.formats) for (const format of table.formats) {
      if (row === format.firstRow && column === format.firstColumn) apply(format.appearance, row, row, column, column);
    }
    return result;
  }
  const { headerRows, totalRows, differentialStyles } = table;
  const firstData = firstRow + headerRows, lastData = lastRow - totalRows;
  const data = row >= firstData && row <= lastData;
  const first = column === firstColumn, last = column === lastColumn;
  const stripe = (track: VisibleTracks, at: number, start: number, end: number, one: Region, two: Region) => {
    const a = elements?.[one]?.size ?? 1, b = elements?.[two]?.size ?? 1;
    const ordinal = track.before(at), endOrdinal = track.before(end + 1);
    const offset = (ordinal - track.before(start)) % (a + b);
    const band = ordinal - offset;
    return offset < a ? [one, track.source(band + 1), track.source(Math.min(endOrdinal, band + a))] as const
      : [two, track.source(band + a + 1), track.source(Math.min(endOrdinal, band + a + b))] as const;
  };
  apply('wholeTable');
  const pivot = 'firstDataColumn' in table ? table : undefined;
  const firstValueColumn = pivot?.firstDataColumn ?? firstColumn, lastValueColumn = lastColumn - (pivot?.totalColumns ?? 0);
  if (data && columnStripes && column >= firstValueColumn && column <= lastValueColumn) {
    const [region, left, right] = stripe(tracks.columns, column, firstValueColumn, lastValueColumn, 'firstColumnStripe', 'secondColumnStripe');
    apply(region, firstData, lastData, left, right);
  }
  if (data && rowStripes) {
    const [region, top, bottom] = stripe(tracks.rows, row, firstData, lastData, 'firstRowStripe', 'secondRowStripe');
    apply(region, top, bottom);
  }
  if (last && highlightLast) apply('lastColumn', firstRow, lastRow, lastColumn, lastColumn);
  if (first && highlightFirst) apply('firstColumn', firstRow, lastRow, firstColumn, firstColumn);
  if (pivot) {
    const columnSubtotal = pivot.columnSubtotals.get(column);
    if (columnSubtotal !== undefined) apply(subtotalColumns[columnSubtotal], firstRow, lastData, column, column);
    const rowSubtotal = pivot.rowSubtotals.get(row);
    if (rowSubtotal !== undefined) apply(subtotalRows[rowSubtotal], row, row);
    const heading = pivot.rowHeadings?.get(row - firstData);
    if (heading !== undefined) apply(heading < 0 ? 'blankRow' : rowSubheadings[heading], row, row);
  }
  if (row < firstData && (!pivot || pivot.showColumnHeaders)) {
    apply('headerRow', firstRow, firstData - 1);
    if (first) apply('firstHeaderCell', firstRow, firstData - 1, firstColumn, firstColumn);
    if (last) apply('lastHeaderCell', firstRow, firstData - 1, lastColumn, lastColumn);
    const headings = pivot?.columnHeadings;
    if (headings && column >= firstValueColumn && column <= lastValueColumn) {
      const level = headings[row - firstData + headings.length];
      if (level >= 0) apply(columnSubheadings[level], row, row, firstValueColumn, lastValueColumn);
    }
  } else if (row > lastData) {
    apply('totalRow', lastData + 1, lastRow);
    if (first) apply('firstTotalCell', lastData + 1, lastRow, firstColumn, firstColumn);
    if (last) apply('lastTotalCell', lastData + 1, lastRow, lastColumn, lastColumn);
  }
  if (pivot?.formats) {
    for (const format of pivot.formats) {
      if (row < format.firstRow || row > format.lastRow || column < format.firstColumn || column > format.lastColumn) continue;
      const r = pivotFormatRun(format.rowRuns, row), c = pivotFormatRun(format.columnRuns, column);
      if (r < 0 || c < 0) continue;
      apply(format.appearance, format.rowRuns?.[r] ?? format.firstRow, format.rowRuns?.[r + 1] ?? format.lastRow,
        format.columnRuns?.[c] ?? format.firstColumn, format.columnRuns?.[c + 1] ?? format.lastColumn);
    }
  }
  if (differentialStyles) {
    const area = data ? 'data' : row < firstData ? 'header' : 'total';
    const top = area === 'header' ? firstRow : area === 'data' ? firstData : lastData + 1;
    const bottom = area === 'total' ? lastRow : area === 'data' ? lastData : firstData - 1;
    apply(differentialStyles.tableBorder, firstRow, lastRow, firstColumn, lastColumn, true);
    apply(differentialStyles.rows?.[area], top, bottom);
    const rowBorder = area === 'header' ? differentialStyles.headerBorder : area === 'total' ? differentialStyles.totalBorder : undefined;
    apply(rowBorder, top, bottom, firstColumn, lastColumn, true);
    apply(differentialStyles.columns?.get(column - firstColumn)?.[area], top, bottom, column, column);
  }
  return result;
}

function pivotFormatRun(runs: readonly number[] | undefined, position: number): number {
  if (!runs) return 0;
  let start = 0, end = runs.length / 2;
  while (start < end) {
    const middle = (start + end) >>> 1, index = middle * 2;
    if (position < runs[index]) end = middle;
    else if (position > runs[index + 1]) start = middle + 1;
    else return index;
  }
  return -1;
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
