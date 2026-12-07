import { parseSheetRange } from './columns';
import { excelDateSerial } from './excel-calendar';
import type { Reference, Scalar } from './formula-reader';
import { readTableStyle, type PivotStyleRange, type readTableStyles, type TableStyle } from './table-styles';
import type { ParsedMerge } from './types';
import { decodeSpreadsheetText, readPath, toArray } from './xml-values';

export type PivotCacheItems = (Scalar | undefined)[];
export interface PivotCacheDictionaries {
  sharedItems: PivotCacheItems[];
  groupItems: PivotCacheItems[];
}
interface CacheField { name: string; items: readonly (Scalar | undefined)[] }
interface PivotAxis {
  fields: readonly number[];
  values: ReadonlyMap<string, number>;
  measures: boolean;
}

interface PivotAxisItem {
  type: unknown;
  repeated: number;
  measure: number;
  path: number[];
}

export interface PivotTableItems {
  fields: number[][];
  rowItems?: PivotAxisItem[];
  colItems?: PivotAxisItem[];
}

export interface ParsedPivotTable extends ParsedMerge {
  fields: ReadonlyMap<string, number>;
  measures: ReadonlyMap<string, number>;
  rows: PivotAxis;
  columns: PivotAxis;
  pageFields: ReadonlyMap<number, Scalar | undefined>;
}

const dataAxis = -2;
const integer = (value: unknown) => typeof value === 'string' && /^(?:-2|\d+)$/.test(value) ? Number(value) : NaN;
const key = (value: Scalar) => typeof value === 'string' ? value.toUpperCase() : value;
const label = (value: unknown) => typeof value === 'string' ? decodeSpreadsheetText(value) : '';

function node(source: unknown, tag: string): unknown {
  for (const child of toArray(source)) {
    const value = readPath(child, [tag]);
    if (value !== undefined) return value;
  }
}

function appendPivotItems(list: unknown, date1904: boolean, items: PivotCacheItems = []): PivotCacheItems {
  for (const item of toArray(list)) {
    const tag = Object.keys(item as object)[0];
    if (!/^[bdenms]$/.test(tag)) continue;
    const value = readPath(item, [':@', 'v']);
    let data: Scalar | undefined;
    if (tag === 'm') data = null;
    else if (typeof value === 'string') {
      if (tag === 's') data = key(label(value));
      if (tag === 'd') data = excelDateSerial(value, date1904);
      if (tag === 'b') data = value === '1' || value === 'true';
      if (tag === 'n' && value.trim() && Number.isFinite(Number(value))) data = Number(value);
    }
    items.push(data);
  }
  return items;
}

export function appendPivotCacheItems(document: unknown, kind: keyof PivotCacheDictionaries, date1904: boolean, items: PivotCacheItems): void {
  const fields = node(node(document, 'pivotCacheDefinition'), 'cacheFields');
  const field = node(fields, 'cacheField');
  const list = node(kind === 'groupItems' ? node(field, 'fieldGroup') : field, kind);
  if (list === undefined) throw new Error('Unexpected XLSX pivot cache namespace.');
  appendPivotItems(list, date1904, items);
}

export function readPivotCacheFields(document: unknown, date1904: boolean, streamed?: PivotCacheDictionaries): CacheField[] | undefined {
  const definition = node(document, 'pivotCacheDefinition');
  const source = toArray(definition).find(entry => readPath(entry, ['cacheSource']) !== undefined);
  if (readPath(source, [':@', 'type']) !== 'worksheet') return;
  let sharedIndex = 0, groupIndex = 0;
  const fields = toArray(node(definition, 'cacheFields')).flatMap(field => {
    const content = readPath(field, ['cacheField']);
    if (content === undefined) return [];
    const shared = node(content, 'sharedItems');
    const savedShared = streamed && shared !== undefined ? streamed.sharedItems[sharedIndex++] : undefined;
    const groups = node(node(content, 'fieldGroup'), 'groupItems');
    const savedGroup = streamed && groups !== undefined ? streamed.groupItems[groupIndex++] : undefined;
    // Pivot items reference the grouped labels when a field supplies them.
    const items = groups !== undefined ? savedGroup ?? appendPivotItems(groups, date1904) : savedShared ?? appendPivotItems(shared, date1904);
    return [{ name: label(readPath(field, [':@', 'name'])), items }];
  });
  if (streamed && (sharedIndex !== streamed.sharedItems.length || groupIndex !== streamed.groupItems.length)) {
    throw new Error('Unexpected XLSX pivot cache fields.');
  }
  return fields;
}

function axisKey(items: readonly Scalar[], measure: number): string {
  return JSON.stringify([measure, ...items]);
}

export function pivotLocation(definition: unknown): ParsedMerge | undefined {
  return parseSheetRange(String(readPath(definition, ['location', 'ref']) ?? ''));
}

export function pivotIntersects(table: ParsedMerge, ref: ParsedMerge): boolean {
  return table.firstRow <= ref.lastRow && table.lastRow >= ref.firstRow
    && table.firstColumn <= ref.lastColumn && table.lastColumn >= ref.firstColumn;
}

export interface PivotStyleItems {
  count: number;
  special: Map<number, number>;
  headings?: Map<number, number>;
}

export function appendPivotRowFields(group: unknown, fields = { count: 0, depths: [] as number[] }) {
  for (const field of toArray(readPath(group, ['field']))) {
    // Three style levels need at most four ordinary fields to establish their parents.
    if (fields.depths.length === 4) break;
    fields.count++;
    if (integer(readPath(field, ['x'])) >= 0) fields.depths.push(fields.count);
  }
  return fields;
}

export function appendPivotStyleItems(group: unknown, items: PivotStyleItems = { count: 0, special: new Map() },
  rowFieldDepths?: readonly number[]): PivotStyleItems {
  for (const item of toArray(readPath(group, ['i']))) {
    const type = readPath(item, ['t']), position = items.count++;
    if (type === 'grand') items.special.set(position, -1);
    else if (type === 'blank' && rowFieldDepths) (items.headings ??= new Map()).set(position, -1);
    else if (typeof type === 'string' && /^(?:default|avg|count|countA|max|min|product|stdDevP?|sum|varP?)$/.test(type)) {
      const repeated = integer(readPath(item, ['r']) ?? '0');
      const depth = repeated + toArray(readPath(item, ['x'])).length - 1;
      items.special.set(position, Math.max(0, Math.min(depth || 0, 2)));
    } else if (rowFieldDepths && rowFieldDepths.length > 1 && (type === undefined || type === 'data')) {
      const repeated = integer(readPath(item, ['r']) ?? '0'), values = toArray(readPath(item, ['x'])).length;
      const level = rowFieldDepths.indexOf(repeated + values);
      if (values && level >= 0 && level < rowFieldDepths.length - 1) (items.headings ??= new Map()).set(position, level);
    }
  }
  return items;
}

export function readPivotStyle(document: unknown, styles: ReturnType<typeof readTableStyles>, columnFields: readonly number[],
  streamed?: { rows: PivotStyleItems; columns: PivotStyleItems; pageFields: number }, areaFormats = false): PivotStyleRange[] {
  const definition = readPath(document, ['pivotTableDefinition']), range = pivotLocation(definition);
  const info = readPath(definition, ['pivotTableStyleInfo']), style = readTableStyle(info, styles, true);
  if (!range || (!style && !areaFormats)) return [];
  const location = readPath(definition, ['location']);
  const headerRows = integer(readPath(location, ['firstDataRow']));
  const firstDataColumn = range.firstColumn + integer(readPath(location, ['firstDataCol']));
  const firstDataRow = range.firstRow + headerRows;
  if (!(firstDataRow >= range.firstRow && firstDataRow <= range.lastRow &&
        firstDataColumn >= range.firstColumn && firstDataColumn <= range.lastColumn)) return [];
  const axis = (items: PivotStyleItems, start: number, end: number) => {
    const subtotals = new Map<number, number>();
    let totals = 0;
    if (items.count === end - start + 1) {
      while (items.special.get(items.count - totals - 1) === -1) totals++;
      for (const [position, level] of items.special) if (level >= 0) subtotals.set(start + position, level);
    }
    return { totals, subtotals };
  };
  const rowItems = streamed?.rows ?? appendPivotStyleItems(readPath(definition, ['rowItems']), undefined,
    appendPivotRowFields(readPath(definition, ['rowFields'])).depths);
  const rows = axis(rowItems, firstDataRow, range.lastRow);
  const columns = axis(streamed?.columns ?? appendPivotStyleItems(readPath(definition, ['colItems'])), firstDataColumn, range.lastColumn);
  const headers = readPath(info, ['showColHeaders']);
  const firstHeader = integer(readPath(location, ['firstHeaderRow']));
  let columnLevel = 0;
  const columnHeadings = firstHeader >= 0 && firstHeader + columnFields.length === headerRows
    ? columnFields.map(field => {
      if (!(field >= 0)) return -1;
      // After the outermost field, the even and odd levels alternate.
      const level = columnLevel++;
      return level === 0 ? 0 : 2 - level % 2;
    }) : undefined;
  const ranges: PivotStyleRange[] = [{ ...range, style, headerRows, firstDataColumn, showColumnHeaders: headers === '1' || headers === 'true',
    totalRows: rows.totals, totalColumns: columns.totals, rowSubtotals: rows.subtotals, columnSubtotals: columns.subtotals,
    rowHeadings: rowItems.count === range.lastRow - firstDataRow + 1 ? rowItems.headings : undefined, columnHeadings }];
  const pageFields = streamed?.pageFields ?? toArray(readPath(definition, ['pageFields', 'pageField'])).length;
  if (style) appendPageFieldStyles(ranges, definition, range, style, pageFields);
  return ranges;
}

export function pivotPageLayout(definition: unknown, body: ParsedMerge, count: number) {
  if (!count) return;
  const order = readPath(definition, ['pageOverThenDown']), across = order === '1' || order === 'true';
  const wrap = integer(readPath(definition, ['pageWrap']));
  const primary = wrap > 0 ? Math.min(wrap, count) : count;
  const secondary = Math.ceil(count / primary);
  const rows = across ? secondary : primary, columns = across ? primary : secondary;
  const firstRow = body.firstRow - rows - 1;
  // Leave one column between filter pairs and one row above the PivotTable body.
  if (firstRow < 1 || body.firstColumn + (columns - 1) * 3 + 1 > 16_384) return;
  return { firstRow, rows, columns, across };
}

function appendPageFieldStyles(ranges: PivotStyleRange[], definition: unknown, body: ParsedMerge, style: TableStyle, count: number): void {
  if (!(style.elements.pageFieldLabels || style.elements.pageFieldValues)) return;
  const layout = pivotPageLayout(definition, body, count);
  if (!layout) return;
  const { firstRow, rows, columns, across } = layout;
  for (let index = 0; index < columns; index++) {
    const height = across ? Math.ceil((count - index) / columns) : Math.min(rows, count - index * rows);
    const labelColumn = body.firstColumn + index * 3, valueColumn = labelColumn + 1;
    const lastRow = firstRow + height - 1;
    if (style.elements.pageFieldLabels) ranges.push({ firstRow, lastRow, firstColumn: labelColumn, lastColumn: labelColumn,
      style, pageFieldRegion: 'pageFieldLabels' });
    if (style.elements.pageFieldValues) ranges.push({ firstRow, lastRow, firstColumn: valueColumn, lastColumn: valueColumn,
      style, pageFieldRegion: 'pageFieldValues' });
  }
}

export function appendPivotFieldItems(group: unknown, items: number[] = []): number[] {
  for (const item of toArray(readPath(group, ['item']))) {
    const hidden = readPath(item, ['h']);
    items.push(hidden === '1' || hidden === 'true' ? NaN : integer(readPath(item, ['x'])));
  }
  return items;
}

export function appendPivotAxisItems(group: unknown, items: PivotAxisItem[] = []): PivotAxisItem[] {
  for (const item of toArray(readPath(group, ['i']))) {
    items.push({
      type: readPath(item, ['t']) ?? 'data',
      repeated: integer(readPath(item, ['r']) ?? '0'),
      measure: integer(readPath(item, ['i']) ?? '0'),
      path: toArray(readPath(item, ['x'])).map(entry => integer(readPath(entry, ['v']) ?? '0'))
    });
  }
  return items;
}

export function readPivotDefinition(document: unknown, streamed?: PivotTableItems) {
  const definition = readPath(document, ['pivotTableDefinition']);
  const cacheId = readPath(definition, ['cacheId']);
  if (typeof cacheId !== 'string') return;
  const pivotFields = toArray(readPath(definition, ['pivotFields', 'pivotField']));
  let lists = 0;
  const items = pivotFields.map(field => {
    const group = readPath(field, ['items']);
    if (!streamed || group === undefined) return appendPivotFieldItems(group);
    if (Array.isArray(group) || lists >= streamed.fields.length) throw new Error('Unexpected XLSX pivot field items.');
    return streamed.fields[lists++];
  });
  const axes = (['rowItems', 'colItems'] as const).map(axis => {
    const group = readPath(definition, [axis]);
    if (!streamed) return appendPivotAxisItems(group);
    if (Array.isArray(group) || (group === undefined) !== (streamed[axis] === undefined)) {
      throw new Error('Unexpected XLSX pivot axis items.');
    }
    return streamed[axis] ?? [];
  });
  if (streamed && lists !== streamed.fields.length) throw new Error('Unexpected XLSX pivot fields.');
  return { cacheId, definition, pivotFields, items, axes };
}

function readAxis(definition: unknown, axis: 'row' | 'col', start: number, size: number, measureCount: number,
  fieldValue: (field: number, item: number) => Scalar | undefined, fieldCount: number,
  items: readonly PivotAxisItem[]): PivotAxis | undefined {
  const fields = toArray(readPath(definition, [`${axis}Fields`, 'field'])).map(field => integer(readPath(field, ['x'])));
  if (new Set(fields).size !== fields.length || fields.some(field => field !== dataAxis && !(field >= 0 && field < fieldCount))) return;
  const measures = fields.includes(dataAxis);
  if (items.length !== size && (items.length || fields.length || size !== 1)) return;
  const parts = new Map<string, number>();
  const values = { fields: fields.filter(field => field !== dataAxis), values: parts, measures };
  if (!items.length) parts.set(axisKey([], 0), start);
  let previous: number[] = [];
  for (const [position, item] of items.entries()) {
    const { type, repeated } = item;
    const path = previous.slice(0, repeated).concat(item.path);
    const valid = repeated >= 0 && repeated <= previous.length;
    previous = type === 'grand' || !valid ? [] : path;
    if (!valid || (type !== 'data' && type !== 'default' && type !== 'grand')) continue;
    const measure = measures ? item.measure : 0;
    if (!(measure >= 0 && measure < measureCount)) continue;
    const names: Scalar[] = [];
    let matched = true;
    for (const [index, field] of fields.entries()) {
      if (type === 'grand' || index >= path.length) break;
      if (field === dataAxis) continue;
      const value = fieldValue(field, path[index]);
      if (value === undefined) { matched = false; break; }
      names.push(value);
    }
    if (!matched || (type === 'data' && names.length !== values.fields.length)) continue;
    const lookup = axisKey(names, measure);
    // Ambiguous saved items cannot identify a single worksheet result.
    parts.set(lookup, parts.has(lookup) ? 0 : start + position);
  }
  return values;
}

export function readPivotTable({ definition, pivotFields, items, axes }: NonNullable<ReturnType<typeof readPivotDefinition>>,
  cache: readonly CacheField[]): ParsedPivotTable | undefined {
  const location = readPath(definition, ['location']);
  const range = pivotLocation(definition);
  if (!range) return;
  const dataRow = range.firstRow + integer(readPath(location, ['firstDataRow']));
  const dataColumn = range.firstColumn + integer(readPath(location, ['firstDataCol']));
  if (!(dataRow >= range.firstRow && dataRow <= range.lastRow && dataColumn >= range.firstColumn && dataColumn <= range.lastColumn)) return;

  const fieldValue = (field: number, item: number) => cache[field]?.items[items[field]?.[item]];
  const data = toArray(readPath(definition, ['dataFields', 'dataField']));
  if (!data.length) return;
  const rows = readAxis(definition, 'row', dataRow, range.lastRow - dataRow + 1, data.length, fieldValue, cache.length, axes[0]);
  const columns = readAxis(definition, 'col', dataColumn, range.lastColumn - dataColumn + 1, data.length, fieldValue, cache.length, axes[1]);
  if (!rows || !columns || rows.measures && columns.measures || data.length > 1 && !rows.measures && !columns.measures) return;

  const fields = new Map<string, number>(), measures = new Map<string, number>(), pageFields = new Map<number, Scalar | undefined>();
  for (const page of toArray(readPath(definition, ['pageFields', 'pageField']))) {
    const field = integer(readPath(page, ['fld']));
    if (field >= 0 && field < cache.length) pageFields.set(field, fieldValue(field, integer(readPath(page, ['item']))));
  }
  for (const index of [...rows.fields, ...columns.fields, ...pageFields.keys()]) {
    const name = cache[index]?.name;
    const caption = label(readPath(pivotFields[index], ['name']));
    if (name) fields.set(name.toUpperCase(), index);
    if (caption) fields.set(caption.toUpperCase(), index);
  }
  for (const [index, measure] of data.entries()) {
    const source = cache[integer(readPath(measure, ['fld']))]?.name;
    if (source && !measures.has(source.toUpperCase())) measures.set(source.toUpperCase(), index);
  }
  for (const [index, measure] of data.entries()) {
    const caption = label(readPath(measure, ['name']));
    if (caption) measures.set(caption.toUpperCase(), index);
  }
  return { ...range, fields, measures, rows, columns, pageFields };
}

export function findPivotResult(tables: readonly ParsedPivotTable[], ref: Reference, dataField: string,
  filters: readonly (readonly [string, Scalar])[]): Reference | undefined {
  let pivot: ParsedPivotTable | undefined;
  for (const table of tables) {
    if (!pivotIntersects(table, ref)) continue;
    if (pivot) return;
    pivot = table;
  }
  if (!pivot) return;
  const measure = pivot.measures.get(dataField.toUpperCase());
  if (measure === undefined) return;
  const selections = new Map<number, Scalar>();
  for (const [name, item] of filters) {
    const field = pivot.fields.get(name.toUpperCase());
    if (field === undefined || selections.has(field)) return;
    const value = key(item);
    if (pivot.pageFields.has(field)) {
      if (pivot.pageFields.get(field) !== value) return;
    }
    selections.set(field, value);
  }
  const offset = (axis: PivotAxis) => {
    const items: Scalar[] = [];
    for (const field of axis.fields) {
      if (!selections.has(field)) break;
      items.push(selections.get(field)!);
    }
    if (axis.fields.slice(items.length).some(field => selections.has(field))) return;
    return axis.values.get(axisKey(items, axis.measures ? measure : 0));
  };
  const row = offset(pivot.rows), column = offset(pivot.columns);
  if (row && column) return { sheet: ref.sheet, firstRow: row, lastRow: row, firstColumn: column, lastColumn: column };
}
