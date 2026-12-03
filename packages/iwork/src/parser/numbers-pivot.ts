import type { IworkArchiveIndex } from '../types';
import { asArray, asObject, getRecordValue, uuidToKey } from './helpers';

interface PivotAxis {
  baseToView: number[];
  summaryToView: number[];
  viewToBase: number[];
  hidden: number[];
  grandTotal?: number;
}

function readPivotAxis(base: Record<string, unknown>, summary: Record<string, unknown>, view: Record<string, unknown>,
  axis: 'row' | 'column', count: number, limit: number, extent: Record<string, unknown> | undefined): PivotAxis | undefined {
  const indexField = axis === 'row' ? 'rowUidForIndex' : 'columnUidForIndex';
  const uuidField = axis === 'row' ? 'sortedRowUids' : 'sortedColumnUids';
  const ordered = (record: Record<string, unknown>) => {
    const ids = asArray(record[uuidField]);
    const indexes = asArray<number>(record[indexField]);
    if (indexes.length > limit) return undefined;
    const values = indexes.map(index => uuidToKey(ids[index]));
    return values.every((uid): uid is string => uid !== undefined) && new Set(values).size === values.length ? values : undefined;
  };
  const baseIds = ordered(base), summaryIds = ordered(summary), viewIds = ordered(view);
  if (baseIds?.length !== count || !summaryIds || !viewIds?.length) return undefined;
  const hiddenUids = new Set<string>();
  for (const value of [...asArray(extent?.baseHiddenStates), ...asArray(extent?.summaryHiddenStates)]) {
    const state = asObject(value);
    const uid = uuidToKey(state?.rowOrColumnUid);
    if (uid && (state?.userHidden || state?.filtered || state?.pivotHidden)) hiddenUids.add(uid);
  }
  const positions = new Map(viewIds.map((uid, index) => [uid, index]));
  const baseToView = baseIds.map(uid => positions.get(uid) ?? -1);
  if (baseToView.some((position, index) => position < 0 && !hiddenUids.has(baseIds[index]))) return undefined;
  const summaryToView = summaryIds.map(uid => positions.get(uid) ?? -1);
  const viewToBase = Array<number>(viewIds.length).fill(-1);
  baseToView.forEach((position, index) => { if (position >= 0) viewToBase[position] = index; });
  const summaryPositions = new Set(summaryToView);
  if (viewToBase.some((baseIndex, index) => baseIndex < 0 && !summaryPositions.has(index))) return undefined;

  const hidden = Array.from(hiddenUids, uid => positions.get(uid) ?? -1).filter(position => position >= 0);
  // Numbers uses the reserved UUID (upper 0, lower 1) for grand total tracks.
  return { baseToView, summaryToView, viewToBase, hidden, grandTotal: positions.get('0:1') };
}

export function readNumbersPivotView(archive: IworkArchiveIndex, drawable: Record<string, unknown>,
  model: Record<string, unknown>, rows: number, columns: number) {
  if (drawable.isAPivotTable !== true) return undefined;
  const read = (ref: unknown) => getRecordValue<Record<string, unknown>>(archive, ref);
  const summary = read(drawable.summaryModel);
  const store = asObject(summary?.dataStore), summaryUids = read(summary?.columnRowUids);
  const base = read(model.baseColumnRowUids), view = read(drawable.viewColumnRowUids);
  if (!store || !base || !view || !summaryUids) return undefined;
  const owner = asObject(model.hiddenStatesOwner);
  const selected = uuidToKey(drawable.hiddenStatesUuid ?? owner?.ownerUid);
  const active = asArray<Record<string, unknown>>(owner?.hiddenStates).find(state => selected && uuidToKey(state.hiddenStatesUid) === selected);
  const rowAxis = readPivotAxis(base, summaryUids, view, 'row', rows, 1_048_576, asObject(active?.rowHiddenStateExtent));
  const columnAxis = readPivotAxis(base, summaryUids, view, 'column', columns, 16_384, asObject(active?.columnHiddenStateExtent));
  if (!rowAxis || !columnAxis) return undefined;
  const pivotOwner = read(model.pivotOwner);
  const columnGroups = asArray(asObject(pivotOwner?.groupingColumnsForColumns)?.groupColumn).length;
  const aggregateHeaderRow = columnGroups > 0 && pivotOwner?.flatteningDimension === 1
    && asArray(asObject(pivotOwner.aggregateColumns)?.aggregates).length === 1 ? columnGroups : undefined;
  return { rows: rowAxis, columns: columnAxis, store, aggregateHeaderRow };
}
