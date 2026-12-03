import type { IworkArchiveIndex } from '../types';
import { asArray, asObject, getRecordValue, uuidToKey } from './helpers';

export interface NumbersGroupRow {
  level: number;
  value: Record<string, unknown>;
  collapsed: boolean;
}

export function readNumbersCategoryView(archive: IworkArchiveIndex, drawable: Record<string, unknown>,
  model: Record<string, unknown>, rowCount: number, columnCount: number): {
  rows: Array<number | NumbersGroupRow>;
  hiddenRows: Set<number>;
  gutterWidth: number;
} | undefined {
  const read = (ref: unknown) => getRecordValue<Record<string, unknown>>(archive, ref);
  const active = uuidToKey(drawable.groupByUuid);
  const owner = read(model.categoryOwner) ?? asObject(model.categoryOwnerDeprecated);
  const group = asArray(owner?.groupBy).map(ref => read(ref) ?? asObject(ref)).find(value =>
    value?.isEnabled === true && (!active || uuidToKey(value.groupByUid) === active));
  if (!group) return undefined;
  const stateOwner = asObject(model.hiddenStatesOwner);
  const stateId = uuidToKey(drawable.hiddenStatesUuid ?? stateOwner?.ownerUid);
  const state = asArray<Record<string, unknown>>(stateOwner?.hiddenStates).find(entry => stateId && uuidToKey(entry.hiddenStatesUid) === stateId);
  const collapsed = new Set(asArray(asObject(state?.rowHiddenStateExtent)?.collapsedGroupUids).map(uuidToKey));
  const categories = new Map<string, NumbersGroupRow>();
  const visit = (node: Record<string, unknown> | undefined, level: number) => {
    if (level > 5) return;
    for (const candidate of [...asArray(node?.child), ...asArray(node?.childRef).map(read)]) {
      const child = asObject(candidate);
      const key = uuidToKey(child?.groupUid);
      if (!key || categories.has(key)) continue;
      categories.set(key, { level, value: asObject(child?.groupCellValue) ?? {}, collapsed: collapsed.has(key) });
      visit(child, level + 1);
    }
  };
  visit(read(group.groupNodeRootRef) ?? asObject(group.groupNodeRoot), 1);
  if (!categories.size) return undefined;
  const rowIndexes = new Map<string, number>();
  asArray(asObject(group.rowUidLookup)?.uuids).forEach((uid, index) => {
    const key = uuidToKey(uid);
    if (key && index < rowCount) rowIndexes.set(key, index);
  });
  const order = read(drawable.categoryOrder);
  const savedView = read(drawable.viewColumnRowUids);
  const summary = read(drawable.summaryModel);
  const width = Number(summary?.categoryColumnWidth);
  const columns = savedView ?? read(summary?.columnRowUids);
  const gutterWidth = Number.isFinite(width) && width > 0 && asArray(columns?.columnUidForIndex).length === columnCount + 1 ? width : 0;
  const readRows = (view: Record<string, unknown> | undefined) => {
    const uids = asArray(view?.sortedRowUids);
    const rows = asArray<number>(view?.rowUidForIndex).map(index => {
      const key = uuidToKey(uids[index]);
      return key === undefined ? undefined : categories.get(key) ?? rowIndexes.get(key);
    });
    if (rows.some(row => typeof row === 'object') && new Set(rows).size === rows.length
      && rows.every((row): row is number | NumbersGroupRow => row !== undefined)) return rows;
    return undefined;
  };
  const complete = (rows: Array<number | NumbersGroupRow>) => rows.filter(row => typeof row === 'number').length === rowCount;
  const headers = Number(model.numberOfHeaderRows ?? 0), footerStart = rowCount - Number(model.numberOfFooterRows ?? 0);
  const hiddenIn = (rows: Array<number | NumbersGroupRow>) => {
    const hidden = new Set<number>();
    if (!collapsed.size) return hidden;
    let collapsedLevel = Infinity;
    for (const [index, row] of rows.entries()) {
      if (typeof row === 'number') {
        if (collapsedLevel < Infinity && row >= headers && row < footerStart) hidden.add(index);
      } else if (row.level > collapsedLevel) {
        hidden.add(index);
      } else {
        collapsedLevel = row.collapsed ? row.level : Infinity;
      }
    }
    return hidden;
  };
  const rows = readRows(savedView);
  if (rows && complete(rows)) return { rows, gutterWidth, hiddenRows: hiddenIn(rows) };
  const ordered = readRows(read(order?.uidMap));
  if (ordered && complete(ordered)) {
    const hiddenRows = hiddenIn(ordered);
    // Some saved views omit the descendants of a collapsed group. Only keep
    // such a view when the complete order accounts for every omission.
    if (rows && hiddenRows.size) {
      const included = new Set(rows);
      if (ordered.every((row, index) => included.has(row) || hiddenRows.has(index))) {
        return { rows, gutterWidth, hiddenRows: hiddenIn(rows) };
      }
    }
    return { rows: ordered, gutterWidth, hiddenRows };
  }
  return undefined;
}
