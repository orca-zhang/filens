import { parseSheetRange } from './columns';
import { appendPivotAxisItems, pivotPageLayout } from './pivot-tables';
import type { DifferentialStyleLookup } from './style-appearance';
import type { PivotAreaFormat, PivotBodyStyleRange } from './table-styles';
import type { ParsedConditionalStyle, ParsedMerge } from './types';
import { readPath, toArray } from './xml-values';

const valuesField = -2;
const signedIndex = (value: unknown) =>
  typeof value === 'string' && /^(?:-2|\+?\d+)$/.test(value) ? Number(value) : NaN;
const fieldIndex = (value: unknown) => value === '4294967294' ? valuesField : signedIndex(value);
const yes = (value: unknown) => value === '1' || value === 'true';
const no = (value: unknown) => value === '0' || value === 'false';

interface PivotReference {
  field: number;
  members?: ReadonlySet<number>;
  subtotals?: readonly string[];
  byPosition: boolean;
  subtotalContext: boolean;
}

interface PivotFormatRule {
  appearance: ParsedConditionalStyle;
  type: 'normal' | 'data' | 'all' | 'origin' | 'button';
  dataOnly: boolean;
  labelOnly: boolean;
  grandRow: boolean;
  grandColumn: boolean;
  cacheIndex: boolean;
  references: PivotReference[];
  offset?: ParsedMerge;
  button?: { axis: string; field: number; position: number };
}

export function appendPivotFormatRules(group: unknown, lookup: DifferentialStyleLookup | undefined, rules: PivotFormatRule[] = []) {
  if (!lookup) return rules;
  for (const entry of toArray(readPath(group, ['format']))) {
    const id = signedIndex(readPath(entry, ['dxfId'])), action = readPath(entry, ['action']);
    const area = readPath(entry, ['pivotArea']), type = readPath(area, ['type']) ?? 'normal';
    if (!area || !(id >= 0) || (action !== undefined && action !== 'formatting') ||
        (type !== 'normal' && type !== 'data' && type !== 'all' && type !== 'origin' && type !== 'button')) continue;
    const grandRow = yes(readPath(area, ['grandRow'])), grandColumn = yes(readPath(area, ['grandCol']));
    const dataOnly = !no(readPath(area, ['dataOnly'])), labelOnly = yes(readPath(area, ['labelOnly']));
    const cacheIndex = yes(readPath(area, ['cacheIndex']));
    const field = readPath(area, ['field']);
    if ((dataOnly && labelOnly) || (type !== 'button' && !grandRow && !grandColumn && field !== undefined)) continue;
    const referenceNodes = toArray(readPath(area, ['references', 'reference']));
    const references: PivotReference[] = [];
    for (const reference of referenceNodes) {
      const field = fieldIndex(readPath(reference, ['field']));
      const byPosition = !cacheIndex && yes(readPath(reference, ['byPosition']));
      if (!(field === valuesField || field >= 0) || byPosition && yes(readPath(reference, ['relative']))) break;
      const members = toArray(readPath(reference, ['x'])).map(item => signedIndex(readPath(item, ['v']) ?? '0'));
      if (members.some(member => !(member >= 0))) break;
      const subtotals = Object.keys(reference as object).filter(key => key.endsWith('Subtotal') && yes(readPath(reference, [key])))
        .map(key => key.slice(0, -8));
      references.push({ field, byPosition, members: members.length ? new Set(members) : undefined,
        subtotals: subtotals.length ? subtotals : undefined,
        subtotalContext: no(readPath(reference, ['selected'])) && subtotals.includes('default') && members.length > 0 });
    }
    if (references.length !== referenceNodes.length || (references.length && (type === 'origin' || type === 'button'))) continue;
    const rawOffset = readPath(area, ['offset']);
    const offset = typeof rawOffset === 'string' ? parseSheetRange(rawOffset) : undefined;
    if (rawOffset !== undefined && (!offset || labelOnly && !grandRow && !references.length)) continue;
    let button: PivotFormatRule['button'];
    if (type === 'button') {
      const axis = readPath(area, ['axis']), position = signedIndex(readPath(area, ['fieldPosition'])), index = fieldIndex(field);
      if (typeof axis !== 'string' || !Number.isSafeInteger(index) || !(position >= 0) || grandRow || grandColumn || offset) continue;
      button = { axis, field: index, position };
    }
    const appearance = lookup(id);
    if (appearance && Object.keys(appearance).length) {
      rules.push({ appearance, type, dataOnly, labelOnly, grandRow, grandColumn, cacheIndex, references, offset, button });
    }
  }
  return rules;
}

export function appendPivotFormatFields(group: unknown, fields: number[] = [], page = false): number[] {
  for (const field of toArray(readPath(group, [page ? 'pageField' : 'field']))) fields.push(fieldIndex(readPath(field, [page ? 'fld' : 'x'])));
  return fields;
}

function clip(base: ParsedMerge, patch: Partial<ParsedMerge>): ParsedMerge | undefined {
  const result = { ...base, ...patch };
  return result.firstRow <= result.lastRow && result.firstColumn <= result.lastColumn ? result : undefined;
}

type AxisOffset = readonly [from: number, to: number, label: boolean];

function offsetRange(first: number, last: number, [from, to, label]: AxisOffset): [number, number] {
  // Excel uses 256 as the trailing edge of a PivotTable label selection.
  return [label && from === 256 ? last : first + from - 1,
    label && to === 256 ? last : Math.min(last, first + to - 1)];
}

export function createPivotFormatPlan(body: PivotBodyStyleRange, rules: readonly PivotFormatRule[], definition: unknown,
  rowFields: readonly number[], columnFields: readonly number[], pageFields: readonly number[],
  dataFields = toArray(readPath(definition, ['dataFields', 'dataField'])).length) {
  const firstRow = body.firstRow + body.headerRows, firstColumn = body.firstDataColumn;
  const rowEnd = body.lastRow - body.totalRows, columnEnd = body.lastColumn - body.totalColumns;
  const rows = createAxis(firstRow, body.lastRow, rowFields), columns = createAxis(firstColumn, body.lastColumn, columnFields);
  const implicitMeasure = dataFields === 1 && !rowFields.includes(valuesField) && !columnFields.includes(valuesField);
  const formats: PivotAreaFormat[] = [];
  type Selectors = Map<number, Set<number>[]>;
  const fieldItems = new Map<number, { viewIndex: number; position: number; cache: Selectors; positions: Selectors }>();
  const toViewIndex = (reference: PivotReference, cacheIndex: boolean) => {
    const { field, members, byPosition } = reference;
    if (field === valuesField || !members || !(byPosition || cacheIndex)) return reference;
    let mapping = fieldItems.get(field);
    if (!mapping) fieldItems.set(field, mapping = { viewIndex: 0, position: 0, cache: new Map(), positions: new Map() });
    const lookup = byPosition ? mapping.positions : mapping.cache;
    const view = new Set<number>();
    for (const index of members) {
      let selectors = lookup.get(index);
      if (!selectors) lookup.set(index, selectors = []);
      selectors.push(view);
    }
    return { ...reference, members: view };
  };
  for (const rule of rules) {
    const { appearance, dataOnly, labelOnly, grandRow, grandColumn, offset, type, button } = rule;
    if (button) {
      const cell = locatePivotButton(body, definition, rowFields, columnFields, pageFields, button);
      if (cell) formats.push({ firstRow: cell.row, lastRow: cell.row, firstColumn: cell.column, lastColumn: cell.column, appearance });
      continue;
    }
    const dataRule = dataOnly || type === 'data';
    const references = implicitMeasure && dataRule ? rule.references.filter(reference =>
      reference.field !== valuesField || reference.subtotals || reference.members && !reference.members.has(0)) : rule.references;
    const rowRefs = references.filter(reference => rowFields.includes(reference.field));
    const colRefs = references.filter(reference => columnFields.includes(reference.field));
    if (rowRefs.length + colRefs.length !== references.length || grandRow && rowRefs.length || grandColumn && colRefs.length) continue;
    const data = { firstRow: grandRow ? rowEnd + 1 : firstRow, lastRow: body.lastRow,
      firstColumn: grandColumn ? columnEnd + 1 : firstColumn, lastColumn: body.lastColumn };
    const rowLabel = (column: number) => ({ ...data, firstColumn: column, lastColumn: column });
    const columnLabel = (row: number) => ({ ...data, firstRow: row, lastRow: row });
    const bounds: (ParsedMerge | undefined)[] = [];
    if (type === 'origin') {
      bounds.push(clip(body, { lastRow: body.firstRow, lastColumn: body.firstColumn }));
    } else if (type === 'all' && !references.length && !grandRow && !grandColumn && !dataOnly && !labelOnly) {
      bounds.push(body);
    } else {
      const rowLabels = firstColumn - body.firstColumn, columnLabels = body.headerRows;
      let rowLabelColumn: number | undefined, columnLabelRow: number | undefined;
      if (!dataOnly && type !== 'data') {
        if (rowRefs.length === 1 && !colRefs.length && rowLabels === rowFields.length) {
          rowLabelColumn = body.firstColumn + rowFields.indexOf(rowRefs[0].field);
        } else if (colRefs.length === 1 && !rowRefs.length && columnLabels >= columnFields.length) {
          columnLabelRow = firstRow - columnFields.length + columnFields.indexOf(colRefs[0].field);
        } else if (!references.length) {
          if (!grandColumn && rowLabels) bounds.push(clip(data, { firstColumn: body.firstColumn, lastColumn: firstColumn - 1 }));
          if (!grandRow && columnLabels) {
            const grandLabel = grandColumn && labelOnly;
            const header = grandLabel ? signedIndex(readPath(definition, ['location', 'firstHeaderRow'])) : 0;
            const top = body.firstRow + (header >= 0 ? Math.min(header, columnLabels - 1) : 0);
            bounds.push(clip(data, { firstRow: top, lastRow: grandLabel ? top : firstRow - 1 }));
          }
        }
      }
      if (labelOnly || rowLabelColumn !== firstColumn - 1) {
        if (rowLabelColumn !== undefined) bounds.push(clip(data, rowLabel(rowLabelColumn)));
      } else data.firstColumn = rowLabelColumn;
      if (labelOnly || columnLabelRow !== firstRow - 1) {
        if (columnLabelRow !== undefined) bounds.push(clip(data, columnLabel(columnLabelRow)));
      } else data.firstRow = columnLabelRow;
      if (!labelOnly) bounds.push(clip(data, {}));
    }
    if (!bounds.some(Boolean)) continue;
    const rowOffset = offset && [offset.firstRow, offset.lastRow, labelOnly] as const;
    const columnOffset = offset && [offset.firstColumn, offset.lastColumn, labelOnly] as const;
    const preferExact = dataRule && !grandRow && !grandColumn;
    const singleton = dataOnly && rowRefs.length > 0 && colRefs.length > 0 && references.every(reference => reference.subtotalContext);
    const rowRuns = rows.match(rowRefs.map(reference => toViewIndex(reference, rule.cacheIndex)), grandColumn, rowOffset, preferExact, singleton);
    const columnRuns = columns.match(colRefs.map(reference => toViewIndex(reference, rule.cacheIndex)), grandRow, columnOffset, preferExact);
    for (const bound of bounds) {
      if (!bound) continue;
      const [top, bottom] = rowOffset && !rowRuns ? offsetRange(bound.firstRow, bound.lastRow, rowOffset) : [bound.firstRow, bound.lastRow];
      const [left, right] = columnOffset && !columnRuns ? offsetRange(bound.firstColumn, bound.lastColumn, columnOffset) : [bound.firstColumn, bound.lastColumn];
      if (top <= bottom && left <= right) formats.push({ firstRow: top, lastRow: bottom, firstColumn: left, lastColumn: right, appearance, rowRuns, columnRuns });
    }
  }
  return {
    rows, columns, fieldItems,
    appendFieldItems(field: number, definition: unknown) {
      const mapping = fieldItems.get(field);
      if (!mapping) return;
      const showAll = !no(readPath(definition, ['showAll']));
      for (const item of toArray(readPath(definition, ['items', 'item']))) {
        const viewIndex = mapping.viewIndex++;
        if (yes(readPath(item, ['h']))) continue;
        const cached = mapping.cache.size && mapping.cache.get(signedIndex(readPath(item, ['x'])));
        if (cached) for (const selected of cached) selected.add(viewIndex);
        // Positions count displayed ordinary items, even when an item has no cache index.
        if (mapping.positions.size && (readPath(item, ['t']) ?? 'data') === 'data' && (showAll || !yes(readPath(item, ['m'])))) {
          const positioned = mapping.positions.get(mapping.position++);
          if (positioned) for (const selected of positioned) selected.add(viewIndex);
        }
      }
    },
    finish() {
      rows.finish();
      columns.finish();
      return formats.filter(format => (!format.rowRuns || rows.complete && format.rowRuns.length) &&
        (!format.columnRuns || columns.complete && format.columnRuns.length));
    }
  };
}

function locatePivotButton(body: PivotBodyStyleRange, definition: unknown, rowFields: readonly number[], columnFields: readonly number[],
  pageFields: readonly number[], { axis, field, position }: NonNullable<PivotFormatRule['button']>) {
  if (axis === 'axisPage') {
    if (pageFields[position] !== field) return;
    const layout = pivotPageLayout(definition, body, pageFields.length);
    if (!layout) return;
    const offset = layout.across ? Math.floor(position / layout.columns) : position % layout.rows;
    const group = layout.across ? position % layout.columns : Math.floor(position / layout.rows);
    return { row: layout.firstRow + offset, column: body.firstColumn + group * 3 };
  }
  if (!body.headerRows || no(readPath(definition, ['showHeaders']))) return;
  const firstHeader = signedIndex(readPath(definition, ['location', 'firstHeaderRow']));
  const compact = !no(readPath(definition, ['compact'])) && !yes(readPath(definition, ['gridDropZones']));
  if (axis === 'axisRow') {
    const width = body.firstDataColumn - body.firstColumn;
    const matches = compact && width === 1 ? position === 0 && rowFields.includes(field) :
      width === rowFields.length && rowFields[position] === field;
    if (matches) return { row: body.firstRow + body.headerRows - 1, column: body.firstColumn + position };
  } else if (axis === 'axisCol') {
    const matches = compact ? position === 0 && columnFields.includes(field) : columnFields[position] === field;
    const column = body.firstDataColumn + position;
    if (matches && column <= body.lastColumn && (firstHeader > 0 || field === valuesField && columnFields.length === 1)) {
      return { row: body.firstRow, column };
    }
  } else if (axis === 'axisValues' && field === valuesField && position === 0 &&
      !rowFields.includes(valuesField) && !columnFields.includes(valuesField)) {
    if (firstHeader > 0 && body.firstDataColumn > body.firstColumn) return { row: body.firstRow, column: body.firstColumn };
    if (columnFields.length === 0) return { row: body.firstRow, column: body.firstDataColumn };
  }
}

function createAxis(first: number, last: number, fields: readonly number[]) {
  type Record = { path: number[]; type: unknown; measure: number; shared: number };
  const matches: { tests: { position: number; members?: ReadonlySet<number>; subtotals?: readonly string[] }[];
    runs: number[]; includeDetails: boolean; singleton: boolean; depth: number; offset?: AxisOffset;
    covered?: number; exact: boolean }[] = [];
  const measurePosition = fields.indexOf(valuesField);
  let position = first, previous: Record | undefined, pending: Record | undefined, trackPrefix = false;
  const visit = ({ path, type, measure, shared }: Record, nextShared: number) => {
    if (!path.length || typeof type !== 'string' || type === 'blank') return;
    // A default subtotal can include its adjacent detail when the group has no other members.
    const leading = type === 'data' && previous?.type === 'default' && shared === previous.path.length &&
      previous.shared < shared && nextShared < shared ? previous : undefined;
    const trailing = type === 'default' && previous?.type === 'data' && shared === path.length &&
      previous.shared < shared && nextShared < shared;
    const at = position - 1;
    for (const match of matches) {
      const { tests, runs, includeDetails, singleton, depth, offset, covered } = match;
      const kind = singleton && leading ? 'default' : type;
      const length = singleton && leading ? leading.path.length : path.length;
      if (kind !== 'data' && !tests.some(test => test.subtotals)) continue;
      if (!tests.every(test => test.position < length &&
          (!test.subtotals || (kind === 'data' ? includeDetails && test.members : test.position === length - 1 && test.subtotals.includes(kind))) &&
          (!test.members || test.members.has(test.position === measurePosition ? measure : path[test.position])))) continue;
      // Data rules prefer rows or columns containing only the referenced fields.
      if (covered !== undefined) {
        if (kind === 'data' && length > covered) {
          if (match.exact) continue;
        } else if (!match.exact) {
          runs.length = 0;
          match.exact = true;
        }
      }
      const start = singleton && trailing ? at - 1 : at;
      if (runs[runs.length - 1] === start - 1 && (!offset || shared >= depth)) runs[runs.length - 1] = at;
      else runs.push(start, at);
    }
  };
  return {
    get needed() { return matches.length > 0; },
    get complete() { return position === last + 1; },
    match(references: PivotReference[], includeDetails: boolean, offset: AxisOffset | undefined, preferExact: boolean, singleton = false) {
      if (!references.length) return;
      const runs: number[] = [];
      const tests = references.map(({ field, members, subtotals }) => ({ position: fields.indexOf(field), members, subtotals }));
      const depth = Math.max(...tests.map(test => test.position)) + 1;
      let covered = 0;
      if (preferExact) while (tests.some(test => test.position === covered)) covered++;
      matches.push({ tests, runs, includeDetails, singleton, depth, offset, covered: preferExact ? covered : undefined, exact: false });
      trackPrefix ||= singleton || !!offset;
      return runs;
    },
    append(group: unknown) {
      if (!matches.length) return;
      for (const item of appendPivotAxisItems(group)) {
        const prefix = pending?.path ?? [], { type, measure, repeated } = item;
        const path = repeated >= 0 && repeated <= prefix.length && type !== 'grand' ? prefix.slice(0, repeated).concat(item.path) : [];
        let shared = 0;
        if (trackPrefix) while (shared < path.length && path[shared] === prefix[shared]) shared++;
        if (pending) visit(pending, shared);
        previous = pending;
        pending = { path, type, measure, shared };
        position++;
      }
    },
    finish() {
      if (position !== last + 1 || !pending) return;
      visit(pending, 0);
      for (const { runs, offset } of matches) {
        if (!offset) continue;
        let size = 0;
        for (let index = 0; index < runs.length; index += 2) {
          const [start, end] = offsetRange(runs[index], runs[index + 1], offset);
          if (start <= end) { runs[size++] = start; runs[size++] = end; }
        }
        runs.length = size;
      }
    }
  };
}
