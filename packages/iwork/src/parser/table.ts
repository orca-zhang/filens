import type { TableCell, TableItem, TextFrame, TextRun } from '@filens/core';
import type { IworkArchiveIndex, IworkTable, IworkTableCell } from '../types';
import { createNumbersCustomFormatReader, type NumbersCustomFormat } from './custom-formats';
import { createDecimalFormatter, type DecimalNumberFormat, type NumbersFormatting, type SavedDecimal } from './decimal-format';
import { createDateSymbols } from './date-symbols';
import { createDurationFormatter, type NumbersDurationFormat } from './duration';
import { approximateFraction, formatBuiltInNumber, type BuiltInNumberFormat } from './number-formats';
import { readNumbersCategoryView } from './numbers-categories';
import { readNumbersPivotView } from './numbers-pivot';
import { resolveCellBorders, resolveTableCellFill, tableRegion, type NumbersBlankCellStyles, type ResolvedTableBorderSide,
  type SourceCellPaint, type TableBorderSide, type TableGridPaint, type TableGridRegions, type TableRegion } from '../table-paint';
import { cellStrokeBorders, readTableStrokeEdges } from '../table-strokes';
import {
  asArray,
  asObject,
  buildTextFrameFromStorage,
  colorAlpha,
  colorToHex,
  fillFromValue,
  getRecord,
  getRecordValue,
  getRefId,
  lineFromValue,
  paddingFromValue,
  paintColorFromValue,
  paragraphAlignFromValue,
  readField,
  readIcuQuotedLiteral,
  resolveMergedStyle,
  resolveNumbersInheritedFont,
  shadowFromValue,
  uuidToKey,
  verticalAlignFromValue
} from './helpers';

interface TableCellInfo {
  offset: number;
  recordEnd: number;
  keyOffset: number;
  cellType: number;
  styleKey: number;
  textStyleKey?: number;
  conditionalStyleKey?: number;
  conditionalRule?: number;
  formulaErrorKey?: number;
  contentKey: number;
  formatKey: number;
  numberValue: number;
  savedDecimal?: SavedDecimal;
  hasNumber: boolean;
  usePreBnc: boolean;
  native?: boolean;
}

interface CellTextTemplate {
  style: unknown;
  key: unknown;
  frame: TextFrame;
  automatic?: boolean;
}

const MAX_CELL_TEXT_TEMPLATES = 128;
const MAX_TEMPLATE_ELEMENTS = 128;
const MAX_TEMPLATE_TEXT_UNITS = 8192;

class CellTextTemplates {
  private readonly styles = new Map<unknown, Map<unknown, CellTextTemplate>>();
  private readonly recent = new Set<CellTextTemplate>();

  get(style: unknown, key: unknown): CellTextTemplate | undefined {
    const template = this.styles.get(style)?.get(key);
    if (template) {
      this.recent.delete(template);
      this.recent.add(template);
    }
    return template;
  }

  add(style: unknown, key: unknown, frame: TextFrame, automatic?: boolean): void {
    let elements = frame.paragraphs.length, units = 0;
    for (const paragraph of frame.paragraphs) {
      elements += paragraph.runs.length;
      if (elements > MAX_TEMPLATE_ELEMENTS) return;
      for (const { text } of paragraph.runs) units += text.length;
      if (units > MAX_TEMPLATE_TEXT_UNITS) return;
    }
    if (this.recent.size >= MAX_CELL_TEXT_TEMPLATES) {
      const oldest = this.recent.values().next().value!;
      const entries = this.styles.get(oldest.style)!;
      entries.delete(oldest.key);
      if (!entries.size) this.styles.delete(oldest.style);
      this.recent.delete(oldest);
    }
    let entries = this.styles.get(style);
    if (!entries) this.styles.set(style, entries = new Map());
    const template = { style, key, frame, automatic };
    entries.set(key, template);
    this.recent.add(template);
  }
}

interface CellStorage {
  offsets: DataView;
  offsetUnit: number;
  columnCount: number;
  columns: number[];
  buffer: Uint8Array;
  view: DataView;
}

interface RowStorage { regular: CellStorage; preBnc: CellStorage }

interface NumbersHighlight {
  fill?: TableCell['fill'];
  text?: Partial<TextRun>;
}

interface TableFormatEntry extends NumbersDurationFormat, BuiltInNumberFormat, DecimalNumberFormat {
  nativeCustom?: NumbersCustomFormat;
  customFormatString?: string;
  dateTimeFormat?: string;
  suppressDateFormat?: boolean;
  suppressTimeFormat?: boolean;
  boolTrueString?: string;
  boolFalseString?: string;
  multipleChoiceListId?: number;
}

interface TableContentLookup {
  strings: Map<number, string>;
  rich: Map<number, unknown>;
  styles: Map<number, number>;
  conditionalStyles?: Map<number, NumbersHighlight[]>;
  formats: Map<number, TableFormatEntry>;
  formatsPreBnc: Map<number, TableFormatEntry>;
  controlMenus: Map<number, string[]>;
  formulaErrors: Map<number, string>;
  formatDuration: ReturnType<typeof createDurationFormatter>;
  formatDecimal: ReturnType<typeof createDecimalFormatter>;
  dateSymbols: ReturnType<typeof createDateSymbols>;
}

interface TableMergeSpan {
  rowSpan: number;
  colSpan: number;
}

interface TableMergeMap {
  starts: Map<number, Map<number, TableMergeSpan>>;
  coveredAt(row: number): (column: number) => boolean;
}

interface TableRow { row: number; rowInfo: Record<string, unknown> }

interface TableTrackHeaders {
  cellStyles: Map<number, number>;
  textStyles: Map<number, number>;
  hidden: Set<number>;
}

interface TableStyleDefaults {
  tableNameStyle?: unknown;
  tableNameShapeStyle?: unknown;
  bodyTextStyle?: unknown;
  headerRowTextStyle?: unknown;
  headerColumnTextStyle?: unknown;
  footerRowTextStyle?: unknown;
  bodyCellStyle?: number;
  headerRowStyle?: number;
  headerColumnStyle?: number;
  footerRowStyle?: number;
  tableProperties?: Record<string, unknown>;
  paint: TableGridPaint;
}

function tableTileRefs(tileStorage: Record<string, unknown> | undefined): Record<string, unknown>[] {
  return asArray(readField(tileStorage, ['tiles']));
}

export function* numbersTableTileIds(archive: IworkArchiveIndex, drawable: Record<string, unknown>): IterableIterator<number> {
  const model = getRecordValue<Record<string, unknown>>(archive, readField(drawable, ['tableModel', 'table_model']));
  if (!model) return;
  const summary = drawable.isAPivotTable === true ? getRecordValue(archive, drawable.summaryModel) : undefined;
  for (const store of [readField(model, ['baseDataStore', 'base_data_store']), summary?.dataStore]) {
    for (const ref of tableTileRefs(asObject(asObject(store)?.tiles))) {
      const id = getRefId(ref.tile);
      if (id) yield id;
    }
  }
}

export function buildTableItem(
  archive: IworkArchiveIndex,
  tableDrawable: Record<string, unknown>,
  transform: TableItem['transform'],
  order: number,
  groupPath: string[] = [],
  formatting?: NumbersFormatting
): IworkTable['item'] | undefined {
  const tableModel = getRecordValue<Record<string, unknown>>(archive, readField(tableDrawable, ['tableModel', 'table_model']));
  if (!tableModel) {
    return undefined;
  }

  const baseDataStore = asObject(readField(tableModel, ['baseDataStore', 'base_data_store']));
  const tileStorage = asObject(readField(baseDataStore, ['tiles']));
  const tileRefs = tableTileRefs(tileStorage);
  const totalRows = Number(readField<number>(tableModel, ['numberOfRows', 'number_of_rows']) ?? 0);
  const totalColumns = Number(readField<number>(tableModel, ['numberOfColumns', 'number_of_columns']) ?? 0);
  // A completely empty Numbers table can carry its dimensions and styles without any tiles.
  if (!tileRefs.length && (archive.type !== 'numbers' || !Number.isSafeInteger(totalRows) || totalRows < 1 || totalRows > 1_048_576
    || !Number.isSafeInteger(totalColumns) || totalColumns < 1 || totalColumns > 16_384)) return undefined;

  const lookup = buildContentLookup(archive, baseDataStore, formatting);
  const headerRowCount = Number(readField<number>(tableModel, ['numberOfHeaderRows', 'number_of_header_rows']) ?? 0);
  const headerColumnCount = Number(readField<number>(tableModel, ['numberOfHeaderColumns', 'number_of_header_columns']) ?? 0);
  const footerRowCount = Number(readField<number>(tableModel, ['numberOfFooterRows', 'number_of_footer_rows']) ?? 0);
  const frozenRows = archive.type === 'numbers' && readField<boolean>(tableModel, ['headerRowsFrozen', 'header_rows_frozen']) === true
    ? Math.min(headerRowCount, totalRows) : 0;
  const frozenColumns = archive.type === 'numbers' && readField<boolean>(tableModel, ['headerColumnsFrozen', 'header_columns_frozen']) === true
    ? Math.min(headerColumnCount, totalColumns) : 0;
  const fallbackWidth = positiveTableTrackSize(readField(tableModel, ['defaultColumnWidth', 'default_column_width']), 72);
  const fallbackHeight = positiveTableTrackSize(readField(tableModel, ['defaultRowHeight', 'default_row_height']), 22);
  const layout = asObject(readField(tableDrawable, ['layoutEngine', 'layout_engine']));
  const widthHeightCache = asObject(readField(layout, ['widthHeightCache', 'width_height_cache']));
  const numbersFit = archive.type === 'numbers' ? widthHeightCache : undefined;
  const fittedRows = archive.type === 'pages' ? resolveFittedRowHeights(widthHeightCache, totalRows, totalColumns) : undefined;
  const initialRowHeight = numbersFit ? 0 : fallbackHeight;
  const columnWidths = Array.from({ length: totalColumns }, () => fallbackWidth);
  const rowHeights = fittedRows ?? Array.from({ length: totalRows }, () => initialRowHeight);
  const rowHeaderStyles = applyTrackHeaders(archive, readField(baseDataStore, ['rowHeaders', 'row_headers']),
    rowHeights, totalColumns, fittedRows ? 0 : initialRowHeight, fittedRows !== undefined);
  const columnHeaderStyles = applyTrackHeaders(archive, readField(baseDataStore, ['columnHeaders', 'column_headers']),
    columnWidths, totalRows, fallbackWidth);
  const styleDefaults = resolveTableStyleDefaults(archive, tableModel);
  const regions = { rowCount: rowHeights.length, columnCount: columnWidths.length, headerRowCount, headerColumnCount, footerRowCount };
  const strokeEdges = archive.type === 'numbers' || archive.type === 'pages'
    ? readTableStrokeEdges(archive, readField(tableModel, ['strokeSidecar', 'stroke_sidecar']), regions.rowCount, regions.columnCount) : undefined;
  if (archive.type === 'pages' && strokeEdges) {
    for (const [boundary, strokes] of Object.entries(strokeEdges.horizontal)) {
      const row = Number(boundary);
      const inset = strokes.reduce((width, { line }) => Math.max(width, line.width ?? 0), 0) / 2;
      if (row > 0) rowHeights[row - 1] += inset;
      if (row < rowHeights.length) rowHeights[row] += inset;
    }
  }
  const defaultCellStyles: Record<TableRegion, number | undefined> = {
    body: getRefId(readField(tableModel, ['bodyCellStyle', 'body_cell_style']) ?? styleDefaults.bodyCellStyle),
    headerRow: getRefId(readField(tableModel, ['headerRowStyle', 'header_row_style']) ?? styleDefaults.headerRowStyle),
    headerColumn: getRefId(readField(tableModel, ['headerColumnStyle', 'header_column_style']) ?? styleDefaults.headerColumnStyle),
    footerRow: getRefId(readField(tableModel, ['footerRowStyle', 'footer_row_style']) ?? styleDefaults.footerRowStyle)
  };
  const defaultTextStyles: Record<TableRegion, unknown> = {
    body: readField(tableModel, ['bodyTextStyle', 'body_text_style']) ?? styleDefaults.bodyTextStyle,
    headerRow: readField(tableModel, ['headerRowTextStyle', 'header_row_text_style']) ?? styleDefaults.headerRowTextStyle,
    headerColumn: readField(tableModel, ['headerColumnTextStyle', 'header_column_text_style']) ?? styleDefaults.headerColumnTextStyle,
    footerRow: readField(tableModel, ['footerRowTextStyle', 'footer_row_text_style']) ?? styleDefaults.footerRowTextStyle
  };
  let hiddenColumns = mergeIndexes(columnHeaderStyles.hidden, resolveHiddenStateIndexes(archive, tableModel, 'column'));
  let hiddenRows = mergeIndexes(rowHeaderStyles.hidden, resolveHiddenStateIndexes(archive, tableModel, 'row'));
  const mergeMap = resolveTableMergeMap(archive, tableModel, baseDataStore, rowHeights.length, columnWidths.length);
  const savedPivot = archive.type === 'numbers' ? readNumbersPivotView(archive, tableDrawable, tableModel, totalRows, totalColumns) : undefined;
  const pivot = savedPivot && pivotMergesStayContiguous(mergeMap.starts, savedPivot.rows.baseToView, savedPivot.columns.baseToView)
    ? savedPivot : undefined;
  let categoryView = archive.type === 'numbers' && !pivot
    ? readNumbersCategoryView(archive, tableDrawable, tableModel, totalRows, totalColumns) : undefined;
  let categoryIndexes = categoryView?.rows.reduce<number[]>((indexes, source, index) => {
    if (typeof source === 'number') indexes[source] = index;
    return indexes;
  }, []);
  if (categoryIndexes && !categoryMergesStayContiguous(mergeMap.starts, categoryIndexes)) {
    categoryView = undefined;
    categoryIndexes = undefined;
  }
  const categoryColumnOffset = categoryView?.gutterWidth ? 1 : 0;
  if (categoryView && styleDefaults.paint.bandedFill) {
    const bands = styleDefaults.paint.categoryBands = new Uint8Array(totalRows);
    let band = 0;
    for (const source of categoryView.rows) {
      if (typeof source !== 'number') band = 0;
      else if (source >= headerRowCount && source < totalRows - footerRowCount) {
        bands[source] = band;
        band ^= 1;
      }
    }
  }
  const paintRegions: TableGridRegions = pivot ? { ...regions, rowCount: pivot.rows.viewToBase.length, columnCount: pivot.columns.viewToBase.length,
    grandTotalRow: pivot.rows.grandTotal, grandTotalColumn: pivot.columns.grandTotal,
    footerRowCount: pivot.rows.grandTotal === pivot.rows.viewToBase.length - 1 ? Math.max(1, footerRowCount) : footerRowCount
  } : regions;
  const { rowCount: paintRowCount, columnCount: paintColumnCount, footerRowCount: paintFooterCount, grandTotalRow } = paintRegions;
  let cells: IworkTableCell[] = [];
  const plainTextStyles = new CellTextTemplates();
  const richTextFrames = new CellTextTemplates();
  // Scope caches to one table build: public archive edits must be reflected
  // when the caller rebuilds the model.
  const cellStyles = new Map<number | undefined, {
    paint: SourceCellPaint;
    clearsFill: boolean;
    padding: TextFrame['padding'];
    verticalAlign: TextFrame['verticalAlign'];
    wrap: TextFrame['wrap'];
    borders: Map<number, TableCell['borders']>;
  }>();
  const getCellStyle = (id: number | undefined) => {
    let cellStyle = cellStyles.get(id);
    if (cellStyle) return cellStyle;
    const style = resolveMergedStyle(archive, id);
    const props = asObject(readField(style, ['cellProperties', 'cell_properties']));
    const fill = fillFromValue(readField(props, ['cellFill', 'cell_fill']), archive.type === 'numbers');
    const authored = archive.type === 'pages' && fill.type === 'none'
      ? asObject(readField(getRecordValue<Record<string, unknown>>(archive, id), ['cellProperties', 'cell_properties'])) : undefined;
    cellStyle = {
      paint: {
        fill,
        fallbackStroke: lineFromValue(readField(props, ['stroke'])),
        strokes: {
          top: readCellBorderStroke(props, 'top'), right: readCellBorderStroke(props, 'right'),
          bottom: readCellBorderStroke(props, 'bottom'), left: readCellBorderStroke(props, 'left')
        }
      },
      clearsFill: readField(authored, ['cellFill', 'cell_fill']) !== undefined,
      padding: paddingFromValue(readField(props, ['padding']), 4),
      verticalAlign: verticalAlignFromValue(readField(props, ['verticalAlignment', 'vertical_alignment'])),
      wrap: resolveCellTextWrap(props),
      borders: new Map()
    };
    cellStyles.set(id, cellStyle);
    return cellStyle;
  };
  const rowTree = asObject(readField(baseDataStore, ['rowTileTree', 'row_tile_tree']));
  const tableRows = readTableRows(archive, tileRefs, tileStorage, rowTree, mergeMap.starts.keys());
  const columnHeaderTexts = resolveColumnHeaderTexts(archive, tableRows(), lookup, headerRowCount, columnWidths.length, mergeMap);

  for (const { row, rowInfo } of tableRows()) {
    const displayRow = categoryIndexes ? categoryIndexes[row] : row;
    if (displayRow === undefined) continue;
    const paintRow = pivot?.rows.baseToView[row] ?? row;
    if (paintRow < 0) continue;
    const cellCount = Number(readField<number>(rowInfo, ['cellCount', 'cell_count']) ?? columnWidths.length);
    const preserveEmptyGrid = archive.type === 'pages';
    // Pages is rendered as a DOM table, so omitted empty cells would shift
    // later columns left. Numbers uses a sparse workbook grid instead.
    // cellCount counts stored cells, not the last occupied column. Sparse
    // rows can have payloads after holes, including in the final column.
    const rowColumnCount = Math.max(cellCount, totalColumns, columnWidths.length);
    const anchors = mergeMap.starts.get(row);
    const storage = readRowStorage(rowInfo);
    const sparseColumns = preserveEmptyGrid ? undefined
      : resolveSparseColumns(storage, rowColumnCount, anchors ? [...anchors.keys()] : []);
    if (sparseColumns?.length === 0) continue;
    const covered = mergeMap.coveredAt(row);
    for (let index = 0; index < (sparseColumns?.length ?? rowColumnCount); index += 1) {
      const column = sparseColumns ? sparseColumns[index] : index;
      const paintColumn = pivot?.columns.baseToView[column] ?? column;
      if (paintColumn < 0) continue;
      const cellInfo = parseTableCell(archive.type, storage, column);
      const mergeSpan = anchors?.get(column);
      const isMergedContinuation = covered(column);
      if (!preserveEmptyGrid && cellInfo.offset === 65535 && !mergeSpan) {
        continue;
      }

      const region = tableRegion(paintRow, paintColumn, paintRegions);
      const cellStyleRefId =
        lookup.styles.get(cellInfo.styleKey) ??
        rowHeaderStyles.cellStyles.get(row) ??
        columnHeaderStyles.cellStyles.get(column) ??
        defaultCellStyles[region];
      const cellStyle = getCellStyle(cellStyleRefId);
      // Every predicate used by resolveTableStyleBorders is represented here.
      // Interior cells with the same style therefore share border computation.
      const borderPosition =
        Number(paintRow === 0) | (Number(paintRow === paintRowCount - 1) << 1) |
        (Number(paintRow < headerRowCount) << 2) | (Number(paintRow === headerRowCount - 1) << 3) |
        (Number(paintFooterCount > 0 && paintRow >= paintRowCount - paintFooterCount) << 4) |
        (Number(paintRow === paintRowCount - paintFooterCount) << 5) |
        (Number(paintFooterCount > 0 && paintRow === paintRowCount - paintFooterCount - 1) << 6) |
        (Number(paintColumn === 0) << 7) | (Number(paintColumn === paintColumnCount - 1) << 8) |
        (Number(paintColumn < headerColumnCount) << 9) | (Number(paintColumn === headerColumnCount - 1) << 10);
      if (!cellStyle.borders.has(borderPosition)) {
        cellStyle.borders.set(borderPosition, resolveCellBorders(cellStyle.paint, styleDefaults.paint, paintRow, paintColumn, paintRegions));
      }
      const textStyleId = cellInfo.textStyleKey ? lookup.styles.get(cellInfo.textStyleKey) : undefined;
      const cellTextStyle = textStyleId !== undefined && getRecord(archive, textStyleId)?.typeName === 'TSWP.ParagraphStyleArchive' ? textStyleId : undefined;
      const highlight = cellInfo.conditionalStyleKey
        ? lookup.conditionalStyles?.get(cellInfo.conditionalStyleKey)?.[cellInfo.conditionalRule ?? -1] : undefined;
      const textFrame = resolveTableCellTextFrame(
        archive,
        cellInfo,
        lookup,
        cellTextStyle ??
          rowHeaderStyles.textStyles.get(row) ??
          columnHeaderStyles.textStyles.get(column) ??
          defaultTextStyles[region],
        { ...cellStyle.padding },
        cellStyle.verticalAlign,
        cellStyle.wrap,
        columnHeaderTexts[column] ?? '',
        plainTextStyles,
        richTextFrames
      );

      const inheritedBorders = cellStyle.borders.get(borderPosition);
      const authoredBorders = strokeEdges && !isMergedContinuation && (!mergeSpan || archive.type === 'pages')
        ? cellStrokeBorders(strokeEdges, row, column, mergeSpan?.rowSpan, mergeSpan?.colSpan) : undefined;
      const fill = cellStyle.clearsFill && cellStyleRefId !== defaultCellStyles[region] ? cellStyle.paint.fill
        : resolveTableCellFill(cellStyle.paint.fill, styleDefaults.paint, paintRow, headerRowCount, paintFooterCount, paintRowCount, grandTotalRow);
      cells.push({
        row: displayRow,
        column: column + categoryColumnOffset,
        rowSpan: mergeSpan?.rowSpan ?? 1,
        colSpan: mergeSpan?.colSpan ?? 1,
        isMergedContinuation,
        fill: cloneCellFill(highlight?.fill ?? fill),
        borders: cloneCellBorders(authoredBorders ? { ...inheritedBorders, ...authoredBorders } : inheritedBorders),
        textFrame: highlight?.text ? applyNumbersHighlight(textFrame, highlight.text) : textFrame
      });
    }
  }

  if (archive.type === 'pages') {
    normalizePagesTableTextFonts(cells);
    normalizePagesLayoutTable(cells, columnWidths.length);
  }

  const resolvedTransform = archive.type === 'pages'
    ? {
        ...transform,
        height: rowHeights.reduce((total, height) => total + height, 0) || transform.height
      }
    : transform;
  let blankCellStyles: NumbersBlankCellStyles | undefined;
  if (archive.type === 'numbers' && (pivot || strokeEdges || rowHeaderStyles.cellStyles.size || columnHeaderStyles.cellStyles.size
    || Object.values(defaultCellStyles).some(id => id !== undefined) || Object.values(styleDefaults.paint).some(value => value !== undefined))) {
    const defaults: NumbersBlankCellStyles['defaults'] = {};
    for (const region of Object.keys(defaultCellStyles) as TableRegion[]) {
      const id = defaultCellStyles[region];
      if (id !== undefined) defaults[region] = getCellStyle(id).paint;
    }
    const trackPaint = (headers: TableTrackHeaders, positions?: number[]) => {
      const paint: Record<number, SourceCellPaint> = {};
      for (const [index, id] of headers.cellStyles) {
        const position = positions?.[index] ?? index;
        if (position >= 0) paint[position] = getCellStyle(id).paint;
      }
      return paint;
    };
    // Reuse the resolved paint per style. Empty coordinates are resolved by the mounted grid.
    blankCellStyles = { gridPaint: styleDefaults.paint, regions: paintRegions, defaults,
      rows: trackPaint(rowHeaderStyles, pivot?.rows.baseToView), columns: trackPaint(columnHeaderStyles, pivot?.columns.baseToView) };
  }

  let displayedRows = rowHeights;
  let displayedColumns = columnWidths;
  let categorySourceRows: number[] | undefined;
  let categoryGutter: IworkTable['item']['categoryGutter'];
  let pivotSource: IworkTable['item']['pivotSource'];
  if (pivot) {
    const { store, rows: rowAxis, columns: columnAxis } = pivot;
    const summaryHeights = Array.from({ length: rowAxis.summaryToView.length }, () => initialRowHeight);
    const summaryWidths = Array.from({ length: columnAxis.summaryToView.length }, () => fallbackWidth);
    const summaryRows = applyTrackHeaders(archive, store.rowHeaders, summaryHeights, summaryWidths.length, initialRowHeight);
    const summaryColumns = applyTrackHeaders(archive, store.columnHeaders, summaryWidths, summaryHeights.length, fallbackWidth);
    if (blankCellStyles) {
      const applySummaryPaint = (headers: TableTrackHeaders, axis: typeof rowAxis, paints: Readonly<Record<number, SourceCellPaint>>) => {
        if (!headers.cellStyles.size) return paints;
        const projected = { ...paints };
        for (const [index, id] of headers.cellStyles) {
          const position = axis.summaryToView[index];
          if (axis.viewToBase[position] === -1) projected[position] = getCellStyle(id).paint;
        }
        return projected;
      };
      blankCellStyles.rows = applySummaryPaint(summaryRows, rowAxis, blankCellStyles.rows);
      blankCellStyles.columns = applySummaryPaint(summaryColumns, columnAxis, blankCellStyles.columns);
    }
    displayedRows = rowAxis.viewToBase.map(source => rowHeights[source] ?? initialRowHeight);
    displayedColumns = columnAxis.viewToBase.map(source => columnWidths[source] ?? fallbackWidth);
    summaryHeights.forEach((height, index) => {
      const row = rowAxis.summaryToView[index];
      if (rowAxis.viewToBase[row] === -1) displayedRows[row] = height;
    });
    summaryWidths.forEach((width, index) => {
      const column = columnAxis.summaryToView[index];
      if (columnAxis.viewToBase[column] === -1) displayedColumns[column] = width;
    });
    const visibleIndexes = (indexes: Iterable<number>, map: number[]) => Array.from(indexes, index => map[index]).filter(index => index >= 0);
    hiddenRows = mergeIndexes(rowAxis.hidden, visibleIndexes(rowHeaderStyles.hidden, rowAxis.baseToView),
      visibleIndexes(summaryRows.hidden, rowAxis.summaryToView));
    hiddenColumns = mergeIndexes(columnAxis.hidden, visibleIndexes(columnHeaderStyles.hidden, columnAxis.baseToView),
      visibleIndexes(summaryColumns.hidden, columnAxis.summaryToView));
    pivotSource = { rows: rowAxis.viewToBase, columns: columnAxis.viewToBase };
    cells = cells.filter(cell => {
      const row = rowAxis.baseToView[cell.row], column = columnAxis.baseToView[cell.column];
      if (!(row >= 0 && column >= 0)) return false;
      cell.row = row;
      cell.column = column;
      return true;
    });

    const summaryLookup = buildContentLookup(archive, store, formatting);
    const summaryTiles = asObject(store.tiles);
    const summaryTableRows = readTableRows(archive, tableTileRefs(summaryTiles), summaryTiles, asObject(store.rowTileTree), []);
    const summaryTextStyle = defaultTextStyles.headerRow;
    for (const { row: summaryRow, rowInfo } of summaryTableRows()) {
      const row = rowAxis.summaryToView[summaryRow];
      if (!(row >= 0)) continue;
      const storage = readRowStorage(rowInfo);
      const sparse = resolveSparseColumns(storage, summaryWidths.length);
      for (let index = 0; index < (sparse?.length ?? summaryWidths.length); index++) {
        const summaryColumn = sparse ? sparse[index] : index;
        const column = columnAxis.summaryToView[summaryColumn];
        const addedRow = rowAxis.viewToBase[row] === -1;
        if (!(column >= 0) || (!addedRow && columnAxis.viewToBase[column] !== -1)) continue;
        const info = parseTableCell('numbers', storage, summaryColumn);
        if (info.offset === 65535) continue;
        const role = tableRegion(row, column, paintRegions);
        const summaryStyle = role === 'headerRow' || role === 'footerRow' || column === columnAxis.grandTotal ? undefined
          : role === 'headerColumn' ? tableModel.pivotHeaderColumnSummaryStyle
          : addedRow ? tableModel.pivotBodySummaryRowStyle : tableModel.pivotBodySummaryColumnStyle;
        const style = getCellStyle(summaryLookup.styles.get(info.styleKey) ?? summaryRows.cellStyles.get(summaryRow)
          ?? summaryColumns.cellStyles.get(summaryColumn) ?? getRefId(summaryStyle) ?? defaultCellStyles[role]);
        const textStyle = summaryLookup.styles.get(info.textStyleKey ?? 0);
        const highlight = info.conditionalStyleKey
          ? summaryLookup.conditionalStyles?.get(info.conditionalStyleKey)?.[info.conditionalRule ?? -1] : undefined;
        const textFrame = resolveTableCellTextFrame(archive, info, summaryLookup,
          (getRecord(archive, textStyle)?.typeName === 'TSWP.ParagraphStyleArchive' ? textStyle : undefined)
            ?? summaryRows.textStyles.get(summaryRow) ?? summaryColumns.textStyles.get(summaryColumn)
            ?? (role === 'body' ? undefined : defaultTextStyles[role]) ?? summaryTextStyle,
          { ...style.padding }, style.verticalAlign, style.wrap, columnHeaderTexts[columnAxis.viewToBase[column]] ?? '', plainTextStyles, richTextFrames);
        cells.push({ row, column, rowSpan: 1, colSpan: 1, isMergedContinuation: false,
          fill: cloneCellFill(highlight?.fill ?? style.paint.fill), borders: cloneCellBorders(resolveCellBorders(style.paint, styleDefaults.paint, row, column, paintRegions)),
          textFrame: highlight?.text ? applyNumbersHighlight(textFrame, highlight.text) : textFrame });
      }
    }
    cells.sort((left, right) => left.row - right.row || left.column - right.column);
    const labelRow = pivot.aggregateHeaderRow;
    if (labelRow !== undefined && labelRow === headerRowCount - 1) {
      applyPivotAggregateHeaderSpan(cells, labelRow, headerColumnCount, columnAxis, Boolean(strokeEdges));
    }
  }
  if (categoryView && categoryIndexes) {
    const { rows: categories, gutterWidth } = categoryView;
    if (gutterWidth) {
      displayedColumns = [gutterWidth, ...columnWidths];
      categoryGutter = { headerRows: headerRowCount,
        fill: cloneCellFill(getCellStyle(defaultCellStyles.headerColumn).paint.fill) };
      hiddenColumns = hiddenColumns?.map(column => column + 1);
    }
    const headingBorders = new Map<number, Pick<IworkTableCell, 'borders' | 'categoryEndBorder'>>();
    categorySourceRows = categories.map((source, index) => {
      if (typeof source === 'number') return source;
      const style = getCellStyle(getRefId(tableModel[`categoryLevel_${source.level}Style`]));
      const label = formatPopupMenuItem(source.value, lookup);
      if (categoryGutter && !headingBorders.has(source.level)) {
        headingBorders.set(source.level, resolveCategoryHeadingBorders(source.level, style.paint, styleDefaults));
      }
      cells.push({ row: index, column: 0, rowSpan: 1, colSpan: categoryGutter ? 1 : displayedColumns.length,
        categoryExpanded: !source.collapsed, ...headingBorders.get(source.level),
        isMergedContinuation: false, fill: cloneCellFill(style.paint.fill),
        textFrame: buildPlainTextFrame(archive, label, tableModel[`categoryLevel_${source.level}TextStyle`],
          { ...style.padding, left: (style.padding?.left ?? 4) + (source.level - 1) * 12 },
          style.verticalAlign, categoryGutter ? 'none' : style.wrap, plainTextStyles, false) });
      return -1;
    });
    cells.sort((left, right) => left.row - right.row || left.column - right.column);
    hiddenRows = mergeIndexes(categoryView.hiddenRows, hiddenRows?.flatMap(source => categoryIndexes[source] ?? []));
    displayedRows = categorySourceRows.map(source => rowHeights[source] ?? initialRowHeight);
  }
  if (numbersFit) {
    const fit = matchingFittingRows(numbersFit, displayedRows.length, displayedColumns.length, Boolean(categorySourceRows));
    for (let row = 0; row < displayedRows.length; row++) {
      // A categorized layout saves the fitted height of each projected row, including headings.
      if (!displayedRows[row] || categorySourceRows) {
        displayedRows[row] = positiveTableTrackSize(readField(fit?.[row], ['fittingSize', 'fitting_size']), displayedRows[row] || fallbackHeight);
      }
    }
  }

  const savedName = readField<string>(tableModel, ['tableName', 'table_name']);
  const caption = archive.type === 'numbers' && typeof savedName === 'string' && savedName.trim()
    && readField<boolean>(tableModel, ['tableNameEnabled', 'table_name_enabled']) === true
    ? readNumbersTableCaption(archive, tableModel, styleDefaults, savedName, plainTextStyles) : undefined;
  const captionBelow = archive.type === 'numbers' ? readNumbersCaptionBelow(archive, asObject(tableDrawable.super)) : undefined;
  return {
    id: `table-${order}-${transform.x}-${transform.y}`,
    kind: 'table',
    name: String(savedName ?? 'Table'),
    transform: resolvedTransform,
    fill: {
      type: 'none'
    },
    order,
    groupPath,
    columns: displayedColumns,
    rows: displayedRows,
    ...(caption ? { caption } : {}),
    ...(captionBelow ? { captionBelow } : {}),
    ...(categorySourceRows ? { categorySourceRows } : {}),
    ...(categoryGutter ? { categoryGutter } : {}),
    ...(pivotSource ? { pivotSource } : {}),
    ...(frozenRows > 0 || frozenColumns > 0 ? { frozenPane: {
      rows: frozenRows, columns: frozenColumns > 0 && categoryGutter ? frozenColumns + 1 : frozenColumns
    } } : {}),
    ...(archive.type === 'pages' && !fittedRows ? { autoFitRows: true as const } : {}),
    hiddenColumns,
    hiddenRows,
    ...(blankCellStyles ? { blankCellStyles } : {}),
    ...(strokeEdges ? { strokeEdges } : {}),
    cells
  };
}

function readNumbersCaptionBelow(archive: IworkArchiveIndex, drawable: Record<string, unknown> | undefined): TextFrame | undefined {
  if (readField(drawable, ['captionHidden', 'caption_hidden']) === true) return;
  const record = getRecord(archive, drawable?.caption);
  if (record?.typeName !== 'TSA.CaptionInfoArchive') return;
  const info = asObject(asObject(record.value)?.super);
  const style = resolveMergedStyle(archive, asObject(info?.super)?.style);
  const shape = asObject(readField(style, ['shapeProperties', 'shape_properties']));
  const storage = readField(info, ['ownedStorage', 'owned_storage']) ?? readField(info, ['deprecatedStorage', 'deprecated_storage']);
  const frame = buildTextFrameFromStorage(archive, storage, {
    defaultParagraphStyleRef: readField(shape, ['paragraphStyle', 'paragraph_style']),
    padding: paddingFromValue(shape?.padding, 4),
    verticalAlign: verticalAlignFromValue(readField(shape, ['verticalAlignment', 'vertical_alignment'])),
    shapeProperties: shape
  });
  return frame?.paragraphs.some(paragraph => paragraph.runs.some(run => run.text.trim())) ? frame : undefined;
}

function readNumbersTableCaption(archive: IworkArchiveIndex, tableModel: Record<string, unknown>, defaults: TableStyleDefaults,
  name: string, textStyles: CellTextTemplates): NonNullable<TableItem['caption']> {
  const style = resolveMergedStyle(archive, readField(tableModel, ['tableNameShapeStyle', 'table_name_shape_style']) ?? defaults.tableNameShapeStyle);
  const shape = asObject(readField(style, ['shapeProperties', 'shape_properties']));
  const paragraph = readField(tableModel, ['tableNameStyle', 'table_name_style'])
    ?? defaults.tableNameStyle ?? readField(shape, ['paragraphStyle', 'paragraph_style']);
  const textFrame = buildPlainTextFrame(archive, name, paragraph, paddingFromValue(readField(shape, ['padding'])),
    verticalAlignFromValue(readField(shape, ['verticalAlignment', 'vertical_alignment'])), 'square', textStyles, false);
  const graphic = asObject(readField(asObject(readField(style, ['super'])), ['shapeProperties', 'shape_properties']));
  const border = readField<boolean>(tableModel, ['tableNameBorderEnabled', 'table_name_border_enabled']) === true
    ? lineFromValue(readField(graphic, ['stroke'])) : undefined;
  const height = positiveTableTrackSize(readField(tableModel, ['tableNameHeight', 'table_name_height']), 0) || undefined;
  return { textFrame, height, border };
}

function resolveCategoryHeadingBorders(level: number, style: SourceCellPaint, { tableProperties, paint }: TableStyleDefaults):
  Pick<IworkTableCell, 'borders' | 'categoryEndBorder'> {
  const { strokes, fallbackStroke } = style;
  const saved = (side: string) => lineFromValue(tableProperties?.[`categoryLevel${level}${side}Stroke`]);
  const visible = (line: ResolvedTableBorderSide, enabled?: boolean) => enabled === false || line === false ? { width: 0 } : line;
  const vertical = paint.vStrokesVisible;
  const exterior = vertical !== false && paint.tableBorderVisible;
  const edge = paint.bodyVerticalBorderStroke ?? paint.bodyVerticalStroke ?? fallbackStroke;
  return {
    borders: {
      top: visible(strokes.top ?? saved('Top') ?? paint.bodyHorizontalStroke ?? fallbackStroke, paint.hStrokesVisible),
      bottom: visible(strokes.bottom ?? saved('Bottom') ?? paint.bodyHorizontalStroke ?? fallbackStroke, paint.hStrokesVisible),
      left: visible(strokes.left ?? edge, exterior),
      right: visible(saved('Interior') ?? paint.bodyVerticalStroke ?? fallbackStroke, vertical)
    },
    categoryEndBorder: visible(strokes.right ?? edge, exterior)
  };
}

function applyPivotAggregateHeaderSpan(cells: IworkTableCell[], row: number, column: number,
  axis: { viewToBase: number[]; grandTotal?: number }, hasAuthoredStrokes: boolean): void {
  const count = axis.viewToBase.length;
  if (axis.grandTotal !== undefined && axis.grandTotal !== count - 1) return;
  const end = axis.grandTotal ?? count;
  if (end - column < 2) return;
  if (hasAuthoredStrokes && axis.viewToBase.slice(column, end).some((source, index) =>
    source < 0 || source !== axis.viewToBase[column] + index)) return;

  let heading: IworkTableCell | undefined;
  for (const cell of cells) {
    if (cell.row > row) break;
    if (cell.row + cell.rowSpan <= row || cell.column + cell.colSpan <= column || cell.column >= end) continue;
    if (cell.row !== row || cell.column !== column || cell.rowSpan !== 1 || cell.colSpan !== 1 || cell.isMergedContinuation) return;
    if (heading) return;
    heading = cell;
  }
  if (heading?.textFrame.paragraphs.some(p => p.runs.some(run => run.text))) heading.colSpan = end - column;
}

function mappedTrackRuns(indexes: number[], countOmitted = false): Uint32Array {
  const lengths = new Uint32Array(indexes.length);
  for (let index = indexes.length - 1; index >= 0; index--) {
    const position = indexes[index], next = indexes[index + 1];
    if (position === undefined || position < 0) {
      if (countOmitted) lengths[index] = 1 + (next === undefined || next < 0 ? lengths[index + 1] ?? 0 : 0);
    } else lengths[index] = next === position + 1 ? lengths[index + 1] + 1 : 1;
  }
  return lengths;
}

function categoryMergesStayContiguous(starts: TableMergeMap['starts'], rows: number[]): boolean {
  let runs: Uint32Array | undefined;
  for (const [row, spans] of starts) {
    for (const { rowSpan } of spans.values()) {
      if (rowSpan <= 1 || row >= rows.length) continue;
      // The saved collapsed view may omit every row of a merge, including a trailing run.
      const span = rows[row] === undefined ? Math.min(rowSpan, rows.length - row) : rowSpan;
      if ((runs ??= mappedTrackRuns(rows, true))[row] < span) return false;
    }
  }
  return true;
}

function pivotMergesStayContiguous(starts: TableMergeMap['starts'], rows: number[], columns: number[]): boolean {
  if (!starts.size) return true;
  const rowRuns = mappedTrackRuns(rows), columnRuns = mappedTrackRuns(columns);
  for (const [row, spans] of starts) {
    for (const [column, span] of spans) {
      if (rowRuns[row] < span.rowSpan || columnRuns[column] < span.colSpan) return false;
    }
  }
  return true;
}

function normalizePagesTableTextFonts(cells: TableCell[]): void {
  const tableFontSize = selectDominantTableFontSize(
    cells.flatMap((cell) => cell.textFrame.paragraphs.flatMap((paragraph) => paragraph.runs))
  );
  if (tableFontSize == null) {
    return;
  }

  for (const cell of cells) {
    const cellRuns = cell.textFrame.paragraphs.flatMap((paragraph) => paragraph.runs);
    const cellFontSize = selectDominantTableFontSize(cellRuns) ?? tableFontSize;
    for (const paragraph of cell.textFrame.paragraphs) {
      const paragraphFontSize = selectDominantTableFontSize(paragraph.runs) ?? cellFontSize;
      paragraph.runs = paragraph.runs.map((run) => run.fontSize == null
        ? { ...run, fontSize: paragraphFontSize }
        : run);
    }
  }
}

function normalizePagesLayoutTable(cells: TableCell[], columnCount: number): void {
  const visibleCells = cells.filter((cell) => !cell.isMergedContinuation);
  const isSingleFlowColumn = visibleCells.length > 0 && visibleCells.every((cell) =>
    cell.column === 0 && cell.colSpan === columnCount
  );
  if (!isSingleFlowColumn) {
    return;
  }

  for (const cell of cells) {
    cell.fill = { type: 'none' };
    cell.borders = normalizePagesLayoutBorders(cell.borders);
  }

  const titleCell = visibleCells.find((cell) => cell.row === 0);
  const titleText = titleCell?.textFrame.paragraphs
    .flatMap((paragraph) => paragraph.runs)
    .map((run) => run.text)
    .join('')
    .trim() ?? '';
  if (!titleCell || !titleText || titleText.length > 20 || titleText.includes('\t')) {
    return;
  }

  titleCell.fill = { type: 'solid', color: '#e7e6e6', alpha: 1 };
  titleCell.textFrame.verticalAlign = 'middle';
  titleCell.textFrame.paragraphs = titleCell.textFrame.paragraphs.map((paragraph) => ({
    ...paragraph,
    align: 'center',
    runs: paragraph.runs.map((run) => ({
      ...run,
      fontSize: 11
    }))
  }));
}

function normalizePagesLayoutBorders(borders: TableCell['borders']): NonNullable<TableCell['borders']> {
  const fallback = {
    color: '#dddddd',
    alpha: 1,
    width: 0.5
  };
  return {
    top: normalizePagesLayoutBorderSide(borders?.top, fallback),
    right: normalizePagesLayoutBorderSide(borders?.right, fallback),
    bottom: normalizePagesLayoutBorderSide(borders?.bottom, fallback),
    left: normalizePagesLayoutBorderSide(borders?.left, fallback)
  };
}

function normalizePagesLayoutBorderSide(
  border: TableBorderSide,
  fallback: NonNullable<TableBorderSide>
): NonNullable<TableBorderSide> {
  const color = border?.color?.toLowerCase();
  if (!border || border.alpha === 0 || color === '#ffffff' || color === '#fff') {
    return { ...fallback };
  }
  return border;
}

function selectDominantTableFontSize(runs: TextFrame['paragraphs'][number]['runs']): number | undefined {
  const weights = new Map<number, number>();
  for (const run of runs) {
    if (run.fontSize == null || !Number.isFinite(run.fontSize) || run.fontSize <= 0) {
      continue;
    }
    weights.set(run.fontSize, (weights.get(run.fontSize) ?? 0) + Math.max(run.text.length, 1));
  }
  return [...weights.entries()]
    .sort((left, right) => right[1] - left[1] || left[0] - right[0])[0]?.[0];
}

function resolveTableMergeMap(
  archive: IworkArchiveIndex,
  tableModel: Record<string, unknown>,
  baseDataStore: Record<string, unknown> | undefined,
  rowCount: number,
  columnCount: number
): TableMergeMap {
  const starts = new Map<number, Map<number, TableMergeSpan>>();
  const ranges: Array<TableMergeSpan & { row: number; column: number }> = [];
  let invalid = 0;
  const add = (range: typeof ranges[number] | undefined) => {
    if (!range || ![range.row, range.column, range.rowSpan, range.colSpan].every(Number.isSafeInteger)
      || range.row < 0 || range.column < 0 || range.rowSpan < 1 || range.colSpan < 1
      || range.row + range.rowSpan > rowCount || range.column + range.colSpan > columnCount) { invalid++; return; }
    const columns = starts.get(range.row) ?? new Map<number, TableMergeSpan>();
    columns.set(range.column, { rowSpan: range.rowSpan, colSpan: range.colSpan });
    starts.set(range.row, columns); ranges.push(range);
  };

  const mergeRegionMap = getRecordValue<Record<string, unknown>>(
    archive,
    readField(baseDataStore, ['mergeRegionMap', 'merge_region_map'])
  );
  for (const cellRange of asArray<Record<string, unknown>>(readField(mergeRegionMap, ['cellRange', 'cell_range']))) {
    add(resolveMergeCellRange(cellRange));
  }

  // Recent iWork archives also store merge ranges in the table's MergeOwner.
  const mergeOwner = asObject(readField(tableModel, ['mergeOwner', 'merge_owner']));
  const formulaStore = asObject(readField(mergeOwner, ['formulaStore', 'formula_store']));
  for (const entry of asArray<Record<string, unknown>>(readField(formulaStore, ['formulas']))) {
    add(resolveFormulaMergeRange(entry));
  }
  if (invalid) archive.warnings.push(`Ignored ${invalid} invalid table merge range(s).`);
  if (!ranges.length) return { starts, coveredAt: () => () => false };
  ranges.sort((a, b) => a.row - b.row);
  let next = 0, active: typeof ranges = [];
  return { starts, coveredAt(row) {
    // Table rows are visited in order; retain ranges, never their covered cells.
    while (next < ranges.length && ranges[next].row <= row) active.push(ranges[next++]);
    active = active.filter(range => range.row + range.rowSpan > row);
    const intervals = active.map(range => ({ first: range.column + Number(row === range.row), last: range.column + range.colSpan }))
      .filter(range => range.first < range.last).sort((a, b) => a.first - b.first);
    const union: typeof intervals = [];
    for (const range of intervals) {
      const previous = union[union.length - 1];
      if (previous && previous.last >= range.first) previous.last = Math.max(previous.last, range.last);
      else union.push(range);
    }
    return column => {
      let low = 0, high = union.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (union[middle].first <= column) low = middle + 1;
        else high = middle;
      }
      return low > 0 && union[low - 1].last > column;
    };
  } };
}

function resolveFormulaMergeRange(entry: Record<string, unknown>): { row: number; column: number; rowSpan: number; colSpan: number } | undefined {
  const formula = asObject(readField(entry, ['formula']));
  const nodeArray = asObject(readField(formula, ['ASTNodeArray', 'ast_node_array']));
  const nodes = asArray<Record<string, unknown>>(readField(nodeArray, ['ASTNode', 'ast_node']));
  const tract = asObject(readField(nodes[0], ['ASTColonTract', 'AST_colon_tract', 'ast_colon_tract']));
  if (tract) {
    const axis = (keys: string[]) => {
      const ranges = asArray<Record<string, unknown>>(readField(tract, keys));
      if (ranges.length !== 1) return undefined;
      const first = Number(readField(ranges[0], ['rangeBegin', 'range_begin']));
      const last = Number(readField(ranges[0], ['rangeEnd', 'range_end']) ?? first);
      return { first, span: last - first + 1 };
    };
    const row = axis(['absoluteRow', 'absolute_row']);
    const column = axis(['absoluteColumn', 'absolute_column']);
    return row && column ? { row: row.first, column: column.first, rowSpan: row.span, colSpan: column.span } : undefined;
  }
  const coordinates = nodes
    .map((node) => {
      const row = readField<number>(asObject(readField(node, ['ASTRow', 'ast_row'])), ['row']);
      const column = readField<number>(asObject(readField(node, ['ASTColumn', 'ast_column'])), ['column']);
      return typeof row === 'number' && Number.isFinite(row) && typeof column === 'number' && Number.isFinite(column)
        ? { row, column }
        : undefined;
    })
    .filter((coordinate): coordinate is { row: number; column: number } => Boolean(coordinate));
  if (coordinates.length < 2) {
    return undefined;
  }

  const first = coordinates[0];
  const last = coordinates[coordinates.length - 1];
  const row = Math.min(first.row, last.row);
  const column = Math.min(first.column, last.column);
  return {
    row,
    column,
    rowSpan: Math.abs(last.row - first.row) + 1,
    colSpan: Math.abs(last.column - first.column) + 1
  };
}

function resolveMergeCellRange(cellRange: Record<string, unknown>): { row: number; column: number; rowSpan: number; colSpan: number } | undefined {
  const origin = asObject(readField(cellRange, ['origin']));
  const size = asObject(readField(cellRange, ['size']));
  if (!origin || !size) {
    return undefined;
  }

  const coordinate = readExpandedCellCoordinate(asObject(readField(origin, ['expandedCoord', 'expanded_coord']))) ?? readPackedCellCoordinate(origin);
  if (!coordinate) {
    return undefined;
  }

  const resolvedSize = readTableSize(size);
  if (!resolvedSize || resolvedSize.rowSpan <= 0 || resolvedSize.colSpan <= 0) {
    return undefined;
  }

  return {
    row: coordinate.row,
    column: coordinate.column,
    rowSpan: resolvedSize.rowSpan,
    colSpan: resolvedSize.colSpan
  };
}

export function readPackedCellCoordinate(value: Record<string, unknown>): { row: number; column: number } | undefined {
  const packed = readField<number>(value, ['packedData', 'packed_data']);
  if (typeof packed !== 'number' || !Number.isFinite(packed)) {
    return readExpandedCellCoordinate(value);
  }

  // Packed TST table coordinates and sizes put the row in the low word.
  return {
    row: packed & 0xffff,
    column: packed >>> 16
  };
}

function readExpandedCellCoordinate(value: Record<string, unknown> | undefined): { row: number; column: number } | undefined {
  const row = readField<number>(value, ['row']);
  const column = readField<number>(value, ['column']);
  if (typeof row !== 'number' || !Number.isFinite(row) || typeof column !== 'number' || !Number.isFinite(column)) {
    return undefined;
  }

  return {
    row,
    column
  };
}

function readTableSize(value: Record<string, unknown>): { rowSpan: number; colSpan: number } | undefined {
  const directRows = readField<number>(value, ['numRows', 'num_rows']);
  const directColumns = readField<number>(value, ['numColumns', 'num_columns']);
  if (
    typeof directRows === 'number' &&
    Number.isFinite(directRows) &&
    typeof directColumns === 'number' &&
    Number.isFinite(directColumns)
  ) {
    return {
      rowSpan: directRows,
      colSpan: directColumns
    };
  }

  const packed = readField<number>(value, ['packedData', 'packed_data']);
  if (typeof packed !== 'number' || !Number.isFinite(packed)) {
    return undefined;
  }

  return {
    rowSpan: packed & 0xffff,
    colSpan: packed >>> 16
  };
}

function buildContentLookup(archive: IworkArchiveIndex, baseDataStore: Record<string, unknown> | undefined,
  formatting?: NumbersFormatting): TableContentLookup {
  const readCustom = archive.type === 'numbers' ? createNumbersCustomFormatReader(formatting) : undefined;
  const formatDecimal = createDecimalFormatter(formatting);
  const dateSymbols = createDateSymbols(formatting);
  return {
    strings: createStringLookup(archive, readField(baseDataStore, ['stringTable', 'string_table'])),
    rich: createRichLookup(archive, readField(baseDataStore, ['richTextTable', 'rich_text_table'])),
    styles: createStyleLookup(archive, readField(baseDataStore, ['styleTable', 'style_table'])),
    conditionalStyles: archive.type === 'numbers'
      ? createNumbersHighlightLookup(archive, readField(baseDataStore, ['conditionalstyletable', 'conditionalStyleTable'])) : undefined,
    formats: createFormatLookup(archive, readField(baseDataStore, ['formatTable', 'format_table']), readCustom),
    formatsPreBnc: createFormatLookup(archive, readField(baseDataStore, ['formatTablePreBnc', 'format_table_pre_bnc']), readCustom),
    controlMenus: createControlMenus(archive, readField(baseDataStore, ['multipleChoiceListFormatTable', 'multiple_choice_list_format_table']),
      { formatDecimal, dateSymbols }, readCustom),
    formulaErrors: archive.type === 'numbers'
      ? createFormulaErrorLookup(archive, readField(baseDataStore, ['formulaErrorTable', 'formula_error_table'])) : new Map(),
    formatDuration: createDurationFormatter(formatting?.locale),
    formatDecimal,
    dateSymbols
  };
}

function createStringLookup(archive: IworkArchiveIndex, ref: unknown): Map<number, string> {
  const result = new Map<number, string>();
  const entries = resolveTableDataListEntries(archive, ref);
  for (const entry of entries) {
    const key = Number(readField<number>(entry, ['key']) ?? 0);
    const value = readField<string>(entry, ['string']);
    if (key && typeof value === 'string') {
      result.set(key, value);
    }
  }
  return result;
}

function createRichLookup(archive: IworkArchiveIndex, ref: unknown): Map<number, unknown> {
  const result = new Map<number, unknown>();
  const entries = resolveTableDataListEntries(archive, ref);
  for (const entry of entries) {
    const key = Number(readField<number>(entry, ['key']) ?? 0);
    const payloadRef = readField(entry, ['richTextPayload', 'rich_text_payload']);
    if (key && payloadRef) {
      result.set(key, payloadRef);
    }
  }
  return result;
}

function createStyleLookup(archive: IworkArchiveIndex, ref: unknown): Map<number, number> {
  const result = new Map<number, number>();
  const entries = resolveTableDataListEntries(archive, ref);
  for (const entry of entries) {
    const key = Number(readField<number>(entry, ['key']) ?? 0);
    const refId = getRefId(readField(entry, ['reference']));
    if (key && refId) {
      result.set(key, refId);
    }
  }
  return result;
}

function createNumbersHighlightLookup(archive: IworkArchiveIndex, ref: unknown): TableContentLookup['conditionalStyles'] {
  if (!ref) return undefined;
  const highlights = new Map<number, NumbersHighlight[]>();
  for (const [key, id] of createStyleLookup(archive, ref)) {
    const record = getRecord(archive, id);
    if (record?.typeName !== 'TST.ConditionalStyleSetArchive') continue;
    const value = asObject(record.value);
    const modern = asArray(readField(asObject(readField(value, ['rules'])), ['rule']));
    const rules = modern.length ? modern : asArray(readField(value, ['rulesPrepivot', 'rules_prepivot']));
    highlights.set(key, rules.map(rule => {
      const entry = asObject(rule);
      const cell = resolveMergedStyle(archive, readField(entry, ['cellStyle', 'cell_style']));
      const rawFill = readField(asObject(readField(cell, ['cellProperties', 'cell_properties'])), ['cellFill', 'cell_fill']);
      const style = resolveMergedStyle(archive, readField(entry, ['textStyle', 'text_style']));
      const props = asObject(readField(style, ['charProperties', 'char_properties']));
      const color = readField(asObject(readField(props, ['tsdFill', 'tsd_fill'])), ['color'])
        ?? readField(props, ['fontColor', 'font_color']);
      const bold = readField<boolean>(props, ['bold']), italic = readField<boolean>(props, ['italic']);
      const kerning = readField<number>(props, ['kerning']);
      const ligatures = readField<number>(props, ['ligatures']);
      const emphasis = readField<string>(props, ['emphasisMarks', 'emphasis_marks']);
      const underline = readField<number>(props, ['underline']), strike = readField<number>(props, ['strikethru']);
      const text: Partial<TextRun> = {};
      if (color) Object.assign(text, { color: colorToHex(color), colorAlpha: colorAlpha(color) });
      if (typeof bold === 'boolean') text.bold = bold;
      if (typeof italic === 'boolean') text.italic = italic;
      if (typeof kerning === 'number' && Number.isFinite(kerning)) text.fontKerning = kerning > 0 ? 'normal' : 'none';
      if (ligatures === 0) text.fontVariantLigatures = 'normal';
      else if (ligatures === 1) text.fontVariantLigatures = 'common-ligatures';
      else if (ligatures === 2) text.fontVariantLigatures = 'common-ligatures discretionary-ligatures historical-ligatures contextual-ligatures';
      if (typeof underline === 'number') text.underline = underline > 0;
      if (typeof strike === 'number') text.strike = strike > 0;
      const textBackground = readField(props, ['textBackground', 'text_background']);
      const textBackgroundUndefined = readField<boolean>(props, ['textBackgroundUndefined', 'text_background_undefined']) === true;
      if (!textBackgroundUndefined && textBackground !== undefined) {
        const highlight = paintColorFromValue(textBackground);
        if (highlight) Object.assign(text, { highlightColor: highlight.color, highlightAlpha: highlight.alpha });
      }
      if (typeof emphasis === 'string') {
        const emphasisKey = emphasis.toLowerCase();
        if (emphasisKey === 'filled' || emphasisKey === 'open' || /^(?:dot|circle|double-circle|triangle|sesame)$/.test(emphasisKey)) {
          text.emphasisMark = emphasisKey === 'filled' ? 'dot' : emphasisKey === 'open' ? 'circle' : emphasisKey;
        }
      }
      const underlineColor = asObject(readField(props, ['underlineColor', 'underline_color']));
      const underlineWidth = readField<number>(props, ['underlineWidth', 'underline_width']);
      if (underlineColor && typeof underlineWidth === 'number' && Number.isFinite(underlineWidth)) Object.assign(text, {
        underlineColor: colorToHex(underlineColor), underlineAlpha: colorAlpha(underlineColor), underlineWidth
      });
      const strikeColor = asObject(readField(props, ['strikethruColor', 'strikethru_color']));
      const strikeWidth = readField<number>(props, ['strikethruWidth', 'strikethru_width']);
      if (strikeColor && typeof strikeWidth === 'number' && Number.isFinite(strikeWidth)) Object.assign(text, {
        strikeColor: colorToHex(strikeColor), strikeAlpha: colorAlpha(strikeColor), strikeWidth
      });
      const shadow = shadowFromValue(readField(props, ['shadow']));
      if (shadow) text.shadow = shadow;
      const outlineColor = asObject(readField(props, ['outlineColor', 'outline_color']));
      const outlineWidth = readField<number>(props, ['outline', 'outlineWidth', 'outline_width']);
      if (outlineColor && typeof outlineWidth === 'number' && Number.isFinite(outlineWidth)) Object.assign(text, {
        outlineColor: colorToHex(outlineColor), outlineAlpha: colorAlpha(outlineColor), outlineWidth
      });
      return { fill: rawFill != null ? fillFromValue(rawFill, true) : undefined, text: Object.keys(text).length ? text : undefined };
    }));
  }
  return highlights;
}

function applyNumbersHighlight(frame: TextFrame, text: Partial<TextRun>): TextFrame {
  return { ...frame, paragraphs: frame.paragraphs.map(paragraph => ({
    ...paragraph, runs: paragraph.runs.map(run => {
      const styled = { ...run, ...text };
      if (run.fontFamily && (text.bold === false || text.italic === false)) {
        styled.fontFamily = readField<string>(resolveNumbersInheritedFont({ fontName: run.fontFamily }, text), ['fontName']);
      }
      return styled;
    })
  })) };
}

function createFormatLookup(archive: IworkArchiveIndex, ref: unknown,
  readCustom?: ReturnType<typeof createNumbersCustomFormatReader>): Map<number, TableFormatEntry> {
  const result = new Map<number, TableFormatEntry>();
  const entries = resolveTableDataListEntries(archive, ref);
  for (const entry of entries) {
    const key = Number(readField<number>(entry, ['key']) ?? 0);
    const format = asObject(readField(entry, ['format']));
    if (!key || !format) {
      continue;
    }
    result.set(key, readTableFormat(format, readCustom));
  }
  return result;
}

function readTableFormat(format: Record<string, unknown>,
  readCustom?: ReturnType<typeof createNumbersCustomFormatReader>): TableFormatEntry {
  const nativeCustom = readCustom?.(format);
  return {
    formatType: readOptionalNumber(format, ['formatType', 'format_type']),
    nativeCustom,
    decimalPlaces: readOptionalNumber(format, ['decimalPlaces', 'decimal_places']),
    fractionAccuracy: readOptionalNumber(format, ['fractionAccuracy', 'fraction_accuracy']),
    base: readOptionalNumber(format, ['base']),
    basePlaces: readOptionalNumber(format, ['basePlaces', 'base_places']),
    baseUseMinusSign: readOptionalBoolean(format, ['baseUseMinusSign', 'base_use_minus_sign']),
    currencyCode: readOptionalString(format, ['currencyCode', 'currency_code']),
    negativeStyle: readOptionalNumber(format, ['negativeStyle', 'negative_style']),
    showThousandsSeparator: readOptionalBoolean(format, ['showThousandsSeparator', 'show_thousands_separator']),
    useAccountingStyle: readOptionalBoolean(format, ['useAccountingStyle', 'use_accounting_style']),
    scaleFactor: readOptionalNumber(format, ['scaleFactor', 'scale_factor']),
    customFormatString: readOptionalString(format, ['customFormatString', 'custom_format_string']),
    dateTimeFormat: nativeCustom?.date ?? readOptionalString(format, ['dateTimeFormat', 'date_time_format']),
    durationStyle: readOptionalNumber(format, ['durationStyle', 'duration_style']),
    durationUnitLargest: readOptionalNumber(format, ['durationUnitLargest', 'duration_unit_largest']),
    durationUnitSmallest: readOptionalNumber(format, ['durationUnitSmallest', 'duration_unit_smallest']),
    useAutomaticDurationUnits: readOptionalBoolean(format, ['useAutomaticDurationUnits', 'use_automatic_duration_units']),
    suppressDateFormat: readOptionalBoolean(format, ['suppressDateFormat', 'suppress_date_format']),
    suppressTimeFormat: readOptionalBoolean(format, ['suppressTimeFormat', 'suppress_time_format']),
    usesPlusSign: readOptionalBoolean(format, ['usesPlusSign', 'uses_plus_sign']),
    boolTrueString: readOptionalString(format, ['boolTrueString', 'bool_true_string']),
    boolFalseString: readOptionalString(format, ['boolFalseString', 'bool_false_string']),
    multipleChoiceListId: readOptionalNumber(format, ['multipleChoiceListId', 'multiple_choice_list_id'])
  };
}

function createControlMenus(archive: IworkArchiveIndex, ref: unknown,
  formatting: Pick<TableContentLookup, 'formatDecimal' | 'dateSymbols'>,
  readCustom?: ReturnType<typeof createNumbersCustomFormatReader>): Map<number, string[]> {
  const menus = new Map<number, string[]>();
  for (const entry of resolveTableDataListEntries(archive, ref)) {
    const key = readOptionalNumber(entry, ['key']);
    const popup = getRecordValue<Record<string, unknown>>(archive, readField(entry, ['reference']));
    if (key === undefined || !popup) continue;
    const tsceItems = asArray<Record<string, unknown>>(readField(popup, ['tsceItem', 'tsce_item']));
    const items = tsceItems.length ? tsceItems : asArray<Record<string, unknown>>(readField(popup, ['item']));
    if (!items.length) continue;
    const values = items.map(item => formatPopupMenuItem(item, formatting, readCustom));
    // Older menu models can omit the explicit nil option at index zero.
    if (readField(items[0], ['cellValueType', 'cell_value_type']) !== 1) values.unshift('');
    menus.set(key, values);
  }
  return menus;
}

function createFormulaErrorLookup(archive: IworkArchiveIndex, ref: unknown): Map<number, string> {
  const formulas = new Map<number, string>();
  for (const entry of resolveTableDataListEntries(archive, ref)) {
    const key = readOptionalNumber(entry, ['key']);
    const storage = getRecordValue<Record<string, unknown>>(archive, readField(entry, ['reference']));
    const text = asArray<string>(readField(storage, ['text'])).filter(part => typeof part === 'string').join('');
    if (key && text) formulas.set(key, text);
  }
  return formulas;
}

function resolveTableDataListEntries(archive: IworkArchiveIndex, ref: unknown): Array<Record<string, unknown>> {
  const list = getRecordValue<Record<string, unknown>>(archive, ref);
  if (!list) {
    return [];
  }
  const entries = asArray<Record<string, unknown>>(readField(list, ['entries']));
  const segmentRefs = asArray<Record<string, unknown>>(readField(list, ['segments']));
  const segmentedEntries = segmentRefs.flatMap((segmentRef) => {
    const segment = getRecordValue<Record<string, unknown>>(archive, segmentRef);
    return asArray<Record<string, unknown>>(readField(segment, ['entries']));
  });
  return [...entries, ...segmentedEntries];
}

function matchingFittingRows(cache: Record<string, unknown> | undefined, rowCount: number, columnCount: number, allowMissingWidth: boolean) {
  const columns = readField<number>(cache, ['columnsCount', 'columns_count']);
  if (columns !== columnCount && !(allowMissingWidth && columns == null)) return;
  const rows = asArray<Record<string, unknown>>(readField(cache, ['rowsFittingEntries', 'rows_fitting_entries']));
  if (rows.length === rowCount) return rows;
}

function resolveFittedRowHeights(cache: Record<string, unknown> | undefined, rowCount: number, columnCount: number): number[] | undefined {
  const heights = matchingFittingRows(cache, rowCount, columnCount, true)
    ?.map(entry => positiveTableTrackSize(readField(entry, ['fittingSize', 'fitting_size']), 0));
  if (heights?.every(height => height > 0)) return heights;
}

function positiveTableTrackSize(value: unknown, fallback: number): number {
  const size = Number(value);
  return Number.isFinite(size) && size > 0 ? size : fallback;
}

function applyTrackHeaders(
  archive: IworkArchiveIndex,
  ref: unknown,
  sizes: number[],
  perpendicularCount: number,
  fallbackSize: number,
  fitted = false
): TableTrackHeaders {
  const storage = getRecordValue<Record<string, unknown>>(archive, ref) ?? asObject(ref);
  const buckets = asArray(readField(storage, ['headers'])).length ? [storage]
    : asArray(readField(storage, ['buckets'])).map(bucket => getRecordValue<Record<string, unknown>>(archive, bucket));
  const usesIndex = (record: Record<string, unknown> | undefined) => readField(record, ['bucketHashFunction', 'bucket_hash_function']) === 1;
  const indexedStorage = archive.type === 'numbers' && usesIndex(storage);
  const cellStyles = new Map<number, number>();
  const textStyles = new Map<number, number>();
  const hidden = new Set<number>();
  for (const bucket of buckets) {
    const indexed = indexedStorage || (archive.type === 'numbers' && usesIndex(bucket));
    for (const header of asArray<Record<string, unknown>>(readField(bucket, ['headers']))) {
      const index = Number(readField<number>(header, ['index']) ?? -1);
      if (!Number.isInteger(index) || index < 0 || index >= sizes.length) continue;
      // Indexed Numbers headers count cells across one track, including partially occupied tracks.
      const cells = Number(readField(header, ['numberOfCells', 'number_of_cells']));
      const span = !indexed && cells !== perpendicularCount && Number.isFinite(cells) && cells >= 1 ? Math.trunc(cells) : 1;
      const end = Math.min(sizes.length, index + span);
      const size = positiveTableTrackSize(readField(header, ['size']), fallbackSize);
      const cellStyle = getRefId(readField(header, ['cellStyle', 'cell_style']));
      const textStyle = getRefId(readField(header, ['textStyle', 'text_style']));
      const hidingState = readField<number>(header, ['hidingState', 'hiding_state']);
      const isHidden = typeof hidingState === 'number' && Number.isFinite(hidingState) && hidingState !== 0;
      for (let track = index; track < end; track++) {
        sizes[track] = fitted ? Math.max(sizes[track], size) : size;
        if (cellStyle) cellStyles.set(track, cellStyle);
        if (textStyle) textStyles.set(track, textStyle);
        if (isHidden) hidden.add(track);
      }
    }
  }
  return { cellStyles, textStyles, hidden };
}

function resolveCellUidListUids(cellUidList: Record<string, unknown> | undefined, axis: 'row' | 'column'): string[] {
  const directUids = readUuidList(readField(cellUidList, [axis === 'row' ? 'rowUids' : 'columnUids', axis === 'row' ? 'row_uids' : 'column_uids']));
  if (directUids.length) {
    return directUids;
  }

  const lookupList = asObject(readField(cellUidList, ['uncompressedLookupList', 'uncompressed_lookup_list']));
  const axisLookup = asObject(readField(lookupList, [axis === 'row' ? 'rowUids' : 'columnUids', axis === 'row' ? 'row_uids' : 'column_uids']));
  const lookupUids = readUuidList(readField(axisLookup, ['uuids']));
  const compressedIndexes = asArray<number>(
    readField(cellUidList, [
      axis === 'row' ? 'compressedRowIndexes' : 'compressedColumnIndexes',
      axis === 'row' ? 'compressed_row_indexes' : 'compressed_column_indexes'
    ])
  );
  if (!compressedIndexes.length) {
    return lookupUids;
  }

  return compressedIndexes
    .map((index) => lookupUids[index])
    .filter((uid): uid is string => Boolean(uid));
}

function createUidLookup(uids: string[]): Map<string, number> {
  const lookup = new Map<string, number>();
  uids.forEach((uid, index) => {
    if (uid) {
      lookup.set(uid, index);
    }
  });
  return lookup;
}

function resolveHiddenStateIndexes(
  archive: IworkArchiveIndex,
  tableModel: Record<string, unknown>,
  axis: 'row' | 'column'
): number[] | undefined {
  const hiddenStatesOwner = asObject(readField(tableModel, ['hiddenStatesOwner', 'hidden_states_owner']));
  if (!hiddenStatesOwner) {
    return undefined;
  }

  const hiddenIndexes = new Set<number>();
  // Large UUID lists are irrelevant until an active hidden state names one.
  // Resolve only the affected axis, within this build so edits remain visible.
  let uidIndexes: Map<string, number> | undefined;
  const getUidIndexes = () => uidIndexes ??= createUidLookup(resolveCellUidListUids(
    getRecordValue(archive, readField(tableModel, ['baseColumnRowUids', 'base_column_row_uids'])), axis
  ));
  const hiddenStates = asArray<Record<string, unknown>>(readField(hiddenStatesOwner, ['hiddenStates', 'hidden_states']));
  for (const hiddenState of hiddenStates) {
    const extent = asObject(
      readField(hiddenState, [
        axis === 'row' ? 'rowHiddenStateExtent' : 'columnHiddenStateExtent',
        axis === 'row' ? 'row_hidden_state_extent' : 'column_hidden_state_extent'
      ])
    );
    if (!extent) {
      continue;
    }

    collectHiddenRowColumnStates(hiddenIndexes, getUidIndexes, readField(extent, ['baseHiddenStates', 'base_hidden_states']));
    collectHiddenRowColumnStates(
      hiddenIndexes,
      getUidIndexes,
      readField(extent, ['summaryHiddenStates', 'summary_hidden_states'])
    );
  }

  return hiddenIndexes.size ? [...hiddenIndexes].sort((left, right) => left - right) : undefined;
}

function collectHiddenRowColumnStates(hiddenIndexes: Set<number>, getUidIndexes: () => Map<string, number>, statesValue: unknown): void {
  for (const state of asArray<Record<string, unknown>>(statesValue)) {
    if (!isHiddenStateActive(state)) {
      continue;
    }

    const uid = uuidToKey(readField(state, ['rowOrColumnUid', 'row_or_column_uid']));
    if (!uid) {
      continue;
    }

    const index = getUidIndexes().get(uid);
    if (index != null) {
      hiddenIndexes.add(index);
    }
  }
}

function isHiddenStateActive(state: Record<string, unknown>): boolean {
  return Boolean(
    readField(state, ['userHidden', 'user_hidden']) ||
      readField(state, ['filtered']) ||
      readField(state, ['pivotHidden', 'pivot_hidden'])
  );
}

function readUuidList(value: unknown): string[] {
  return asArray<unknown>(value)
    .map((entry) => uuidToKey(entry))
    .filter((entry): entry is string => Boolean(entry));
}

function mergeIndexes(...indexes: Array<Iterable<number> | undefined>): number[] | undefined {
  const merged = new Set<number>();
  for (const values of indexes) {
    for (const value of values ?? []) {
      merged.add(value);
    }
  }
  return merged.size ? [...merged].sort((left, right) => left - right) : undefined;
}

function readTableRows(archive: IworkArchiveIndex, tileRefs: Record<string, unknown>[], tileStorage: Record<string, unknown> | undefined,
  rowTree: Record<string, unknown> | undefined, anchorRows: Iterable<number>): () => Iterable<TableRow> {
  const tileSize = Number(readField(tileStorage, ['tileSize', 'tile_size']) ?? 0);
  const rowNodes = asArray<Record<string, unknown>>(readField(rowTree, ['nodes']));
  const rowIndexFields = ['tileRowIndex', 'tile_row_index'];
  const tileId = (ref: Record<string, unknown>) => Number(readField(ref, ['tileid', 'tileId', 'tile_id']) ?? 0);
  const localIndex = (row: Record<string, unknown>) => Number(readField(row, rowIndexFields) ?? 0);
  // The row tree maps absolute row starts to positions in the tile list.
  const tileOrder = rowNodes.length
    ? rowNodes.map(node => ({ ref: tileRefs[Number(node.value)], start: Number(node.key) }))
    : [...tileRefs].sort((left, right) => tileId(left) - tileId(right))
      .map(ref => ({ ref, start: tileSize > 0 ? tileId(ref) * tileSize : undefined }));
  const missingAnchors = new Set(anchorRows);
  const tiles: { start: number; rows: Record<string, unknown>[] }[] = [];
  let base = 0, previous = -Infinity, ordered = true;
  for (const { ref, start } of tileOrder) {
    if (!ref) continue;
    if (start !== undefined) base = start;
    const tile = getRecordValue<Record<string, unknown>>(archive, readField(ref, ['tile']));
    if (!tile) continue;
    const rows = asArray<Record<string, unknown>>(readField(tile, ['rowInfos', 'row_infos']));
    if (rows.length) tiles.push({ start: base, rows });
    let inferredLength = 0;
    for (const rowInfo of rows) {
      const index = localIndex(rowInfo), row = base + index;
      ordered &&= row >= previous;
      previous = row;
      if (missingAnchors.size) missingAnchors.delete(row);
      inferredLength = Math.max(inferredLength, index + 1);
    }
    base += Number(readField(tile, ['numrows']) ?? inferredLength);
  }

  function* storedRows(): IterableIterator<TableRow> {
    for (const { start, rows } of tiles) {
      for (const rowInfo of rows) yield { row: start + localIndex(rowInfo), rowInfo };
    }
  }
  if (!ordered) {
    const rows = [...storedRows()];
    for (const row of missingAnchors) rows.push({ row, rowInfo: {} });
    rows.sort((left, right) => left.row - right.row);
    return () => rows;
  }
  if (!missingAnchors.size) return storedRows;
  const anchors = [...missingAnchors].sort((left, right) => left - right);
  // Merge coverage advances with the rows. Insert missing anchors in that same order.
  return function* () {
    let next = 0;
    for (const stored of storedRows()) {
      while (next < anchors.length && anchors[next] < stored.row) yield { row: anchors[next++], rowInfo: {} };
      yield stored;
    }
    while (next < anchors.length) yield { row: anchors[next++], rowInfo: {} };
  };
}

function resolveColumnHeaderTexts(
  archive: IworkArchiveIndex,
  tableRows: Iterable<TableRow>,
  lookup: TableContentLookup,
  headerRowCount: number,
  columnCount: number,
  mergeMap?: TableMergeMap
): string[] {
  const headers = Array.from({ length: columnCount }, () => '');
  if (headerRowCount <= 0) {
    return headers;
  }

  for (const tableRow of tableRows) {
    if (tableRow.row >= headerRowCount) {
      break;
    }
    // cellCount is a count of stored records, not the last occupied column.
    // Header text after a sparse hole still supplies date/number context.
    const storage = readRowStorage(tableRow.rowInfo);
    const sparseColumns = resolveSparseColumns(storage, columnCount);
    for (let index = 0; index < (sparseColumns?.length ?? columnCount); index += 1) {
      const column = sparseColumns ? sparseColumns[index] : index;
      if (headers[column]) {
        continue;
      }
      const cellInfo = parseTableCell(archive.type, storage, column);
      const text = resolveDecimalDisplay(archive, cellInfo, lookup)?.text ?? resolveCellPlainText(archive, cellInfo, lookup, '');
      if (text.trim().length) {
        const merge = mergeMap?.starts.get(tableRow.row)?.get(column);
        const lastColumn = Math.min(columnCount, column + (merge?.colSpan ?? 1));
        for (let target = column; target < lastColumn; target += 1) {
          if (!headers[target]) headers[target] = text;
        }
      }
    }
  }

  return headers;
}

function cloneCellFill(fill: TableCell['fill']): TableCell['fill'] {
  const cloned = { ...fill };
  if (fill.stops) cloned.stops = fill.stops.map(stop => ({ ...stop }));
  if (fill.crop) cloned.crop = { ...fill.crop };
  if (fill.pictureSize) cloned.pictureSize = { ...fill.pictureSize };
  if (fill.pictureTint) cloned.pictureTint = { ...fill.pictureTint };
  if (fill.gradientFillToRect) cloned.gradientFillToRect = { ...fill.gradientFillToRect };
  if (fill.gradientTileRect) cloned.gradientTileRect = { ...fill.gradientTileRect };
  return cloned;
}

function cloneCellBorder(side: TableBorderSide): TableBorderSide {
  if (!side) return undefined;
  const cloned = { ...side };
  if (side.dashPattern) cloned.dashPattern = [...side.dashPattern];
  return cloned;
}

function cloneCellBorders(borders: TableCell['borders']): TableCell['borders'] {
  if (!borders) return undefined;
  return { top: cloneCellBorder(borders.top), right: cloneCellBorder(borders.right), bottom: cloneCellBorder(borders.bottom), left: cloneCellBorder(borders.left) };
}

function readCellBorderStroke(
  cellProps: Record<string, unknown> | undefined,
  side: 'top' | 'right' | 'bottom' | 'left'
): ResolvedTableBorderSide {
  const direct = lineFromValue(readField(cellProps, [`${side}Stroke`, `${side}_stroke`]));
  if (direct) {
    return direct;
  }

  const deprecated = asObject(readField(cellProps, [`deprecated${capitalize(side)}Stroke`, `deprecated_${side}_stroke`]));
  return readDeprecatedTableStroke(deprecated);
}

function readTableStyleStroke(
  tableProperties: Record<string, unknown> | undefined,
  directKeys: string[],
  deprecatedKeys: string[]
): ResolvedTableBorderSide {
  const direct = lineFromValue(readField(tableProperties, directKeys));
  if (direct) {
    return direct;
  }

  return readDeprecatedTableStroke(readField(tableProperties, deprecatedKeys));
}

function readDeprecatedTableStroke(strokeWrapperLike: unknown): ResolvedTableBorderSide {
  const strokeWrapper = asObject(strokeWrapperLike);
  if (!strokeWrapper) {
    return undefined;
  }
  if (readField<boolean>(strokeWrapper, ['empty']) === true) {
    return false;
  }

  const stroke = lineFromValue(readField(strokeWrapper, ['stroke']));
  if (!stroke) {
    return undefined;
  }

  const opacity = readField<number>(strokeWrapper, ['opacity']);
  if (typeof opacity !== 'number' || !Number.isFinite(opacity)) {
    return stroke;
  }
  if (opacity <= 0) {
    return false;
  }

  return {
    ...stroke,
    alpha: Number(Math.max(0, Math.min(1, (stroke.alpha ?? 1) * opacity)).toFixed(4))
  };
}

function readTableStrokePreset(
  tableProperties: Record<string, unknown> | undefined
): { horizontalStroke?: ResolvedTableBorderSide; verticalStroke?: ResolvedTableBorderSide; exteriorStroke?: ResolvedTableBorderSide; visibleMask?: number } | undefined {
  const presetList = asObject(readField(tableProperties, ['strokePresetList', 'stroke_preset_list']));
  if (!presetList) {
    return undefined;
  }

  const preset = asArray<Record<string, unknown>>(readField(presetList, ['preset']))[0];
  if (preset) {
    return {
      horizontalStroke: lineFromValue(readField(preset, ['horizontalStroke', 'horizontal_stroke'])),
      verticalStroke: lineFromValue(readField(preset, ['verticalStroke', 'vertical_stroke'])),
      exteriorStroke: lineFromValue(readField(preset, ['exteriorStroke', 'exterior_stroke'])),
      visibleMask: readOptionalNumber(preset, ['visibleMask', 'visible_mask'])
    };
  }

  const deprecatedPreset = asArray<Record<string, unknown>>(readField(presetList, ['deprecatedPreset', 'deprecated_preset']))[0];
  if (!deprecatedPreset) {
    return undefined;
  }

  return {
    horizontalStroke: readDeprecatedTableStroke(readField(deprecatedPreset, ['deprecatedHorizontalStroke', 'deprecated_horizontal_stroke'])),
    verticalStroke: readDeprecatedTableStroke(readField(deprecatedPreset, ['deprecatedVerticalStroke', 'deprecated_vertical_stroke'])),
    exteriorStroke: readDeprecatedTableStroke(readField(deprecatedPreset, ['deprecatedExteriorStroke', 'deprecated_exterior_stroke'])),
    visibleMask: readOptionalNumber(deprecatedPreset, ['deprecatedVisibleMask', 'deprecated_visible_mask'])
  };
}

function capitalize(value: string): string {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}

function resolveTableStyleDefaults(archive: IworkArchiveIndex, tableModel: Record<string, unknown>): TableStyleDefaults {
  const styleNetwork = resolveTableStyleNetwork(archive, tableModel);
  const directStyle = archive.type === 'numbers' ? resolveMergedStyle(archive, readField(tableModel, ['tableStyle', 'table_style'])) : undefined;
  if (!styleNetwork && !directStyle) return { paint: {} };
  const tableStyle = directStyle ?? resolveMergedStyle(archive, readField(styleNetwork, ['tableStyle', 'table_style']));
  const tableProperties = asObject(readField(tableStyle, ['tableProperties', 'table_properties']));
  const strokePreset = readTableStrokePreset(tableProperties);
  const bandedFill = fillFromValue(readField(tableProperties, ['bandedFill', 'banded_fill']), archive.type === 'numbers');

  return {
    tableProperties,
    tableNameStyle: readField(styleNetwork, ['tableNameStyle', 'table_name_style']),
    tableNameShapeStyle: readField(styleNetwork, ['tableNameShapeStyle', 'table_name_shape_style']),
    bodyTextStyle: readField(styleNetwork, ['bodyTextStyle', 'body_text_style']),
    headerRowTextStyle: readField(styleNetwork, ['headerRowTextStyle', 'header_row_text_style']),
    headerColumnTextStyle: readField(styleNetwork, ['headerColumnTextStyle', 'header_column_text_style']),
    footerRowTextStyle: readField(styleNetwork, ['footerRowTextStyle', 'footer_row_text_style']),
    bodyCellStyle: getRefId(readField(styleNetwork, ['bodyCellStyle', 'body_cell_style'])),
    headerRowStyle: getRefId(readField(styleNetwork, ['headerRowStyle', 'header_row_style'])),
    headerColumnStyle: getRefId(readField(styleNetwork, ['headerColumnStyle', 'header_column_style'])),
    footerRowStyle: getRefId(readField(styleNetwork, ['footerRowStyle', 'footer_row_style'])),
    paint: {
      bandedFill: readField(tableProperties, ['bandedRows', 'banded_rows']) && bandedFill.type !== 'none' ? bandedFill : undefined,
      bodyHorizontalStroke: readTableStyleStroke(tableProperties, ['tableBodyHorizontalStroke', 'table_body_horizontal_stroke'], ['deprecatedTableBodyHorizontalStroke', 'deprecated_table_body_horizontal_stroke']) ?? strokePreset?.horizontalStroke,
      bodyVerticalStroke: readTableStyleStroke(tableProperties, ['tableBodyVerticalStroke', 'table_body_vertical_stroke'], ['deprecatedTableBodyVerticalStroke', 'deprecated_table_body_vertical_stroke']) ?? strokePreset?.verticalStroke,
      bodyHorizontalBorderStroke:
        readTableStyleStroke(
          tableProperties,
          ['tableBodyHorizontalBorderStroke', 'table_body_horizontal_border_stroke'],
          ['deprecatedTableBodyHorizontalBorderStroke', 'deprecated_table_body_horizontal_border_stroke']
        ) ?? strokePreset?.exteriorStroke,
      bodyVerticalBorderStroke:
        readTableStyleStroke(
          tableProperties,
          ['tableBodyVerticalBorderStroke', 'table_body_vertical_border_stroke'],
          ['deprecatedTableBodyVerticalBorderStroke', 'deprecated_table_body_vertical_border_stroke']
        ) ?? strokePreset?.exteriorStroke,
      headerRowHorizontalStroke: readTableStyleStroke(tableProperties, ['headerRowHorizontalStroke', 'header_row_horizontal_stroke'], ['deprecatedHeaderRowHorizontalStroke', 'deprecated_header_row_horizontal_stroke']),
      headerRowVerticalStroke: readTableStyleStroke(tableProperties, ['headerRowVerticalStroke', 'header_row_vertical_stroke'], ['deprecatedHeaderRowVerticalStroke', 'deprecated_header_row_vertical_stroke']),
      headerRowBorderStroke: readTableStyleStroke(tableProperties, ['headerRowBorderStroke', 'header_row_border_stroke'], ['deprecatedHeaderRowBorderStroke', 'deprecated_header_row_border_stroke']),
      headerRowSeparatorStroke: readTableStyleStroke(tableProperties, ['headerRowSeparatorStroke', 'header_row_separator_stroke'], ['deprecatedHeaderRowSeparatorStroke', 'deprecated_header_row_separator_stroke']),
      headerColumnHorizontalStroke: readTableStyleStroke(
        tableProperties,
        ['headerColumnHorizontalStroke', 'header_column_horizontal_stroke'],
        ['deprecatedHeaderColumnHorizontalStroke', 'deprecated_header_column_horizontal_stroke']
      ),
      headerColumnVerticalStroke: readTableStyleStroke(tableProperties, ['headerColumnVerticalStroke', 'header_column_vertical_stroke'], ['deprecatedHeaderColumnVerticalStroke', 'deprecated_header_column_vertical_stroke']),
      headerColumnBorderStroke: readTableStyleStroke(tableProperties, ['headerColumnBorderStroke', 'header_column_border_stroke'], ['deprecatedHeaderColumnBorderStroke', 'deprecated_header_column_border_stroke']),
      headerColumnSeparatorStroke: readTableStyleStroke(
        tableProperties,
        ['headerColumnSeparatorStroke', 'header_column_separator_stroke'],
        ['deprecatedHeaderColumnSeparatorStroke', 'deprecated_header_column_separator_stroke']
      ),
      footerRowHorizontalStroke: readTableStyleStroke(tableProperties, ['footerRowHorizontalStroke', 'footer_row_horizontal_stroke'], ['deprecatedFooterRowHorizontalStroke', 'deprecated_footer_row_horizontal_stroke']),
      footerRowVerticalStroke: readTableStyleStroke(tableProperties, ['footerRowVerticalStroke', 'footer_row_vertical_stroke'], ['deprecatedFooterRowVerticalStroke', 'deprecated_footer_row_vertical_stroke']),
      footerRowBorderStroke: readTableStyleStroke(tableProperties, ['footerRowBorderStroke', 'footer_row_border_stroke'], ['deprecatedFooterRowBorderStroke', 'deprecated_footer_row_border_stroke']),
      footerRowSeparatorStroke: readTableStyleStroke(tableProperties, ['footerRowSeparatorStroke', 'footer_row_separator_stroke'], ['deprecatedFooterRowSeparatorStroke', 'deprecated_footer_row_separator_stroke']),
      vStrokesVisible: readOptionalBoolean(tableProperties ?? {}, ['vStrokesVisible', 'v_strokes_visible']),
      hStrokesVisible: readOptionalBoolean(tableProperties ?? {}, ['hStrokesVisible', 'h_strokes_visible']),
      hrSeparatorVisible: readOptionalBoolean(tableProperties ?? {}, ['hrSeparatorVisible', 'hr_separator_visible']),
      hcSeparatorVisible: readOptionalBoolean(tableProperties ?? {}, ['hcSeparatorVisible', 'hc_separator_visible']),
      footerSeparatorVisible: readOptionalBoolean(tableProperties ?? {}, ['footerSeparatorVisible', 'footer_separator_visible']),
      tableBorderVisible: readOptionalBoolean(tableProperties ?? {}, ['tableBorderVisible', 'table_border_visible']),
      tableHeaderBorderVisible: readOptionalBoolean(tableProperties ?? {}, ['tableHeaderBorderVisible', 'table_header_border_visible']),
      tableHcDividerVisible: readOptionalBoolean(tableProperties ?? {}, ['tableHcDividerVisible', 'table_hc_divider_visible']),
      tableHrDividerVisible: readOptionalBoolean(tableProperties ?? {}, ['tableHrDividerVisible', 'table_hr_divider_visible']),
      tableFooterDividerVisible: readOptionalBoolean(tableProperties ?? {}, ['tableFooterDividerVisible', 'table_footer_divider_visible']),
      presetVisibleMask: strokePreset?.visibleMask
    }
  };
}

function resolveTableStyleNetwork(
  archive: IworkArchiveIndex,
  tableModel: Record<string, unknown>
): Record<string, unknown> | undefined {
  const directNetwork =
    getRecordValue<Record<string, unknown>>(archive, readField(tableModel, ['tableStyleNetwork', 'table_style_network', 'styleNetwork', 'style_network'])) ??
    resolveTableStylePresetNetwork(archive, readField(tableModel, ['tableStylePreset', 'table_style_preset']));
  if (directNetwork) {
    return directNetwork;
  }

  for (const referenceId of tableModelObjectReferences(tableModel)) {
    const record = archive.records[String(referenceId)];
    if (record?.typeName === 'TST.TableStyleNetworkArchive') {
      return asObject(record.value);
    }
    if (record?.typeName === 'TST.TableStylePresetArchive') {
      const presetNetwork = resolveTableStylePresetNetwork(archive, { identifier: referenceId });
      if (presetNetwork) {
        return presetNetwork;
      }
    }
  }

  return undefined;
}

function resolveTableStylePresetNetwork(archive: IworkArchiveIndex, presetRef: unknown): Record<string, unknown> | undefined {
  const preset = getRecordValue<Record<string, unknown>>(archive, presetRef);
  if (!preset) {
    return undefined;
  }
  return getRecordValue<Record<string, unknown>>(archive, readField(preset, ['styleNetwork', 'style_network']));
}

function tableModelObjectReferences(tableModel: Record<string, unknown>): number[] {
  const refIds = new Set<number>();
  for (const value of Object.values(tableModel)) {
    const refId = getRefId(value);
    if (refId) {
      refIds.add(refId);
    }
  }
  return [...refIds];
}

function resolveTableCellTextFrame(
  archive: IworkArchiveIndex,
  cellInfo: TableCellInfo,
  lookup: TableContentLookup,
  defaultTextStyleRef: unknown,
  padding: TextFrame['padding'],
  verticalAlign: TextFrame['verticalAlign'],
  wrap: TextFrame['wrap'],
  headerText: string,
  plainTextStyles: CellTextTemplates,
  richTextFrames: CellTextTemplates
): IworkTableCell['textFrame'] {
  // Pages uses a separate cell type for rich payloads. Plain text cells can
  // reuse the same numeric key as a rich-text entry, so consulting the rich
  // table unconditionally replaces ordinary values with unrelated text.
  const richPayloadRef = ((archive.type === 'numbers' && !cellInfo.native) || cellInfo.cellType === 9)
    ? lookup.rich.get(cellInfo.contentKey)
    : undefined;
  if (richPayloadRef) {
    const payload = getRecordValue<Record<string, unknown>>(archive, richPayloadRef);
    const storageRef = readField(payload, ['storage']);
    const styleKey = getRefId(defaultTextStyleRef) ?? defaultTextStyleRef;
    const storageKey = getRefId(storageRef) ?? storageRef;
    const cached = richTextFrames.get(styleKey, storageKey)?.frame;
    let template = cached;
    if (!template) {
      template = buildTextFrameFromStorage(archive, storageRef, {
        defaultParagraphStyleRef: defaultTextStyleRef,
        padding,
        verticalAlign
      });
      if (template) richTextFrames.add(styleKey, storageKey, template);
    }
    if (template) {
      const formats = cellInfo.usePreBnc ? lookup.formatsPreBnc : lookup.formats;
      const segments = formats.get(cellInfo.formatKey)?.nativeCustom?.text;
      const [prefix, suffix] = segments?.length === 2 ? segments : [];
      // A newly parsed frame can supply the first cell's runs. Later cells and
      // custom-format edits take copies before they can modify those runs.
      const frame = cached || prefix || suffix ? cloneCellTextFrame(template, padding, verticalAlign, wrap)
        : { ...template, padding, verticalAlign, wrap };
      if (prefix || suffix) {
        const first = frame.paragraphs[0], last = frame.paragraphs.at(-1);
        if (prefix && first) first.runs.unshift({ ...first.runs[0], text: prefix, href: undefined });
        if (suffix && last) last.runs.push({ ...last.runs.at(-1), text: suffix, href: undefined });
      }
      return frame;
    }
  }

  const control = archive.type === 'numbers' ? resolveNumbersCellControl(cellInfo, lookup) : undefined;
  const decimal = resolveDecimalDisplay(archive, cellInfo, lookup);
  const text = control?.kind === 'checkbox' ? (control.checked ? '☑' : '☐')
    : control?.kind === 'rating' ? '★'.repeat(control.stars)
    : decimal?.text ?? resolveCellPlainText(archive, cellInfo, lookup, headerText);
  const { cellType, hasNumber, native, usePreBnc, formatKey } = cellInfo;
  // A legacy pop-up stores a choice index, even when the displayed choice is text.
  const automaticRight = archive.type === 'numbers' && hasNumber && (cellType === 2 || cellType === 5 || cellType === 7 || cellType === 10)
    && (native || cellType !== 2 || (usePreBnc ? lookup.formatsPreBnc : lookup.formats).get(formatKey)?.formatType !== 266);
  const frame = buildPlainTextFrame(archive, text, defaultTextStyleRef, padding, verticalAlign, wrap, plainTextStyles, automaticRight);
  if (control) return { ...frame, control };
  if (cellInfo.formulaErrorKey) {
    const errorFormula = lookup.formulaErrors.get(cellInfo.formulaErrorKey);
    if (errorFormula) return { ...frame, errorFormula };
  }
  if (!decimal || (!decimal.red && !decimal.accounting)) return frame;
  const paragraph = frame.paragraphs[0];
  if (frame.paragraphs.length !== 1 || paragraph.runs.length !== 1) return frame;
  const run = { ...paragraph.runs[0] };
  if (decimal.red) {
    run.color = '#ff0000';
    run.colorAlpha = undefined;
  }
  const runs = decimal.accounting?.map(text => ({ ...run, text })) ?? [run];
  return { ...frame, accounting: decimal.accounting ? true : undefined, paragraphs: [{ ...paragraph, runs }] };
}

function cloneCellTextFrame(template: TextFrame, padding: TextFrame['padding'], verticalAlign: TextFrame['verticalAlign'], wrap: TextFrame['wrap']): TextFrame {
  const cloned = {
    ...template, padding, verticalAlign, wrap,
    paragraphs: template.paragraphs.map(paragraph => {
      const clonedParagraph = { ...paragraph, runs: paragraph.runs.map(run => ({ ...run })) };
      if (paragraph.bullet) clonedParagraph.bullet = { ...paragraph.bullet };
      if (paragraph.tabStops) clonedParagraph.tabStops = [...paragraph.tabStops];
      return clonedParagraph;
    })
  };
  if (template.autofit) cloned.autofit = { ...template.autofit };
  return cloned;
}

function buildPlainTextFrame(
  archive: IworkArchiveIndex,
  text: string,
  defaultTextStyleRef: unknown,
  padding: TextFrame['padding'],
  verticalAlign: TextFrame['verticalAlign'],
  wrap: TextFrame['wrap'],
  styles: CellTextTemplates,
  automaticRight: boolean
): TextFrame {
  const plainNumbers = archive.type === 'numbers' && !text.includes('\uFFFC');
  const multiline = plainNumbers && /[\r\n]/.test(text);
  const styleKey = getRefId(defaultTextStyleRef) ?? defaultTextStyleRef;
  const key = multiline ? text : text.length ? 'text' : 'empty';
  const template = plainNumbers ? styles.get(styleKey, key) : undefined;
  if (template && multiline) {
    const frame = cloneCellTextFrame(template.frame, padding, verticalAlign, wrap);
    if (automaticRight && template.automatic) for (const paragraph of frame.paragraphs) paragraph.align = 'right';
    return frame;
  }
  if (template) {
    const paragraph = template.frame.paragraphs[0];
    const align = automaticRight && template.automatic ? 'right' : paragraph.align;
    const clonedParagraph = { ...paragraph, align, runs: [{ ...paragraph.runs[0], text }] };
    if (paragraph.tabStops) clonedParagraph.tabStops = [...paragraph.tabStops];
    return {
      ...template.frame, padding, verticalAlign, wrap,
      paragraphs: [clonedParagraph]
    };
  }
  const mergedStyle = resolveMergedStyle(archive, defaultTextStyleRef);
  const paraProps = asObject(readField(mergedStyle, ['paraProperties', 'para_properties']));
  const alignment = readField<number>(paraProps, ['alignment']);
  const automatic = alignment === 4;
  const charProps = asObject(readField(mergedStyle, ['charProperties', 'char_properties']));
  const baseFrame = buildTextFrameFromStorage(
    archive,
    {
      text: [text],
      tableParaStyle: {
        entries: []
      },
      tableCharStyle: {
        entries: []
      }
    },
    {
      defaultParagraphStyleRef: defaultTextStyleRef,
      padding,
      verticalAlign
    }
  );

  if (baseFrame) {
    baseFrame.wrap = wrap;
    if (plainNumbers && (multiline || (baseFrame.paragraphs.length === 1 && baseFrame.paragraphs[0].runs.length === 1
      && !baseFrame.paragraphs[0].bullet))) {
      styles.add(styleKey, key, baseFrame, automatic);
    }
    // Keep the shared template independent of the current cell's value type.
    return automaticRight && automatic ? { ...baseFrame, paragraphs: baseFrame.paragraphs.map(p => ({ ...p, align: 'right' })) } : baseFrame;
  }

  return {
    paragraphs: [
      {
        align: automaticRight && automatic ? 'right' : paragraphAlignFromValue(alignment),
        runs: [
          {
            text,
            bold: Boolean(readField(charProps, ['bold'])),
            italic: Boolean(readField(charProps, ['italic'])),
            fontFamily: readField<string>(charProps, ['fontName', 'font_name']),
            fontSize: readField<number>(charProps, ['fontSize', 'font_size']),
            color: colorToHex(readField(charProps, ['fontColor', 'font_color']), '#111827')
          }
        ]
      }
    ],
    verticalAlign,
    padding,
    wrap
  };
}

function resolveCellTextWrap(cellProps: Record<string, unknown> | undefined): TextFrame['wrap'] {
  return readField<boolean>(cellProps, ['textWrap', 'text_wrap']) === false ? 'none' : 'square';
}

function resolveDecimalDisplay(archive: IworkArchiveIndex, cell: TableCellInfo, lookup: TableContentLookup) {
  if (archive.type !== 'numbers' || !cell.hasNumber || (cell.cellType !== 2 && cell.cellType !== 10)) return undefined;
  const format = (cell.usePreBnc ? lookup.formatsPreBnc : lookup.formats).get(cell.formatKey);
  return formatNumbersDecimal(cell.numberValue, format, lookup.formatDecimal, cell.savedDecimal);
}

function formatNumbersDecimal(value: number, format: TableFormatEntry | undefined, formatDecimal: TableContentLookup['formatDecimal'],
  saved?: SavedDecimal) {
  if (!format || format.nativeCustom || format.customFormatString || format.dateTimeFormat) return undefined;
  return formatDecimal(value, format, saved);
}

function resolveNumbersCellControl(cell: TableCellInfo, lookup: TableContentLookup): IworkTableCell['textFrame']['control'] {
  if (!cell.hasNumber || (cell.cellType !== 6 && cell.cellType !== 2)) return undefined;
  const format = (cell.usePreBnc ? lookup.formatsPreBnc : lookup.formats).get(cell.formatKey);
  if (cell.cellType === 6 && format?.formatType === 263) return { kind: 'checkbox', checked: cell.numberValue > 0 };
  if (cell.cellType === 2 && format?.formatType === 267 && cell.numberValue >= 0 && cell.numberValue <= 5) {
    return { kind: 'rating', stars: Math.trunc(cell.numberValue) };
  }
}

function resolveCellPlainText(
  archive: IworkArchiveIndex,
  cellInfo: TableCellInfo,
  lookup: TableContentLookup,
  headerText: string
): string {
  const formatLookup = cellInfo.usePreBnc ? lookup.formatsPreBnc : lookup.formats;
  const format = formatLookup.get(cellInfo.formatKey);
  if (archive.type === 'numbers' && !cellInfo.native && cellInfo.cellType === 2 && cellInfo.hasNumber && format?.formatType === 266) {
    const label = lookup.controlMenus.get(format.multipleChoiceListId ?? 0)?.[cellInfo.numberValue];
    if (label !== undefined) return label;
  }
  if (archive.type === 'numbers' && cellInfo.cellType === 7 && cellInfo.hasNumber) {
    const seconds = cellInfo.numberValue;
    return (format && (formatDurationWithFormat(seconds / 86_400, format) || lookup.formatDuration(seconds, format)))
      || `${formatNumber(seconds)} s`;
  }
  if (cellInfo.native) {
    const value = cellInfo.numberValue;
    if (cellInfo.hasNumber && (cellInfo.cellType === 2 || cellInfo.cellType === 10)) {
      return formatNumericCellValue(value, format, '', cellInfo.savedDecimal);
    }
    if (cellInfo.cellType === 5 && cellInfo.hasNumber) {
      return formatNativeNumbersDate(value, format, lookup.dateSymbols);
    }
    if (cellInfo.cellType === 6 && cellInfo.hasNumber) {
      return value ? format?.boolTrueString ?? 'TRUE' : format?.boolFalseString ?? 'FALSE';
    }
    if (cellInfo.cellType === 8) return '#ERROR!';
    if (cellInfo.cellType === 3) return formatTextCellValue(lookup.strings.get(cellInfo.contentKey) ?? '', format);
  }
  switch (cellInfo.cellType) {
    case 0:
      return resolveControlCellText(cellInfo.contentKey, lookup);
    case 2:
      if (cellInfo.hasNumber) {
        return formatNumericCellValue(cellInfo.numberValue, format, headerText);
      }
      if (cellInfo.contentKey !== 0) {
        return String(cellInfo.contentKey);
      }
      return '';
    case 3:
      return formatTextCellValue(resolveCellStringContent(archive, cellInfo.contentKey, lookup), format);
    case 5:
      if (cellInfo.hasNumber) {
        const dateText = formatExcelSerialDateTime(cellInfo.numberValue);
        if (dateText) {
          return dateText;
        }
      }
      return formatTextCellValue(resolveCellStringContent(archive, cellInfo.contentKey, lookup), format);
    case 9:
      return formatTextCellValue(resolveCellStringContent(archive, cellInfo.contentKey, lookup), format);
    default:
      if (cellInfo.hasNumber) {
        return formatNumericCellValue(cellInfo.numberValue, format, headerText);
      }
      return formatTextCellValue(resolveCellStringContent(archive, cellInfo.contentKey, lookup), format);
  }
}

function hasRenderablePayload(cellInfo: TableCellInfo): boolean {
  return cellInfo.hasNumber || (cellInfo.contentKey !== 0 && cellInfo.contentKey !== 65535);
}

function formatNumber(value: number): string {
  return Number.isFinite(value) ? String(value) : '';
}

function resolveCellStringContent(archive: IworkArchiveIndex, key: number, lookup: TableContentLookup): string {
  if (key && lookup.strings.has(key)) {
    return lookup.strings.get(key) ?? '';
  }

  const richPayloadRef = lookup.rich.get(key);
  if (!richPayloadRef) {
    return '';
  }

  const payload = getRecordValue<Record<string, unknown>>(archive, richPayloadRef);
  const storage = getRecordValue<Record<string, unknown>>(archive, readField(payload, ['storage']));
  return normalizeStoragePlainText(asArray<string>(readField(storage, ['text'])).join(''));
}

function formatTextCellValue(text: string, format: TableFormatEntry | undefined): string {
  if (format?.nativeCustom?.text) return format.nativeCustom.text.join(text);
  const customFormat = format?.customFormatString;
  if (!customFormat) {
    return text;
  }

  const textSection = splitCustomNumberSections(customFormat)[3];
  if (textSection == null) {
    return text;
  }
  return renderCustomTextSection(textSection, text);
}

function renderCustomTextSection(section: string, text: string): string {
  const body = stripLeadingCustomNumberMarkers(section);
  let output = '';
  let inQuotedText = false;
  let escaped = false;
  let bracketDepth = 0;

  for (let index = 0; index < body.length; index += 1) {
    const char = body[index] ?? '';
    if (escaped) {
      output += char;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotedText = !inQuotedText;
      continue;
    }
    if (!inQuotedText && char === '[') {
      bracketDepth += 1;
      continue;
    }
    if (!inQuotedText && char === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
      continue;
    }
    if (bracketDepth > 0) {
      continue;
    }
    if (!inQuotedText && char === '_') {
      index += 1;
      continue;
    }
    if (!inQuotedText && char === '*') {
      index += 1;
      continue;
    }
    if (!inQuotedText && char === '@') {
      output += text;
      continue;
    }
    if (
      !inQuotedText &&
      body.slice(index, index + 7).toLowerCase() === 'general' &&
      isCustomTextSectionTokenBoundary(body, index - 1) &&
      isCustomTextSectionTokenBoundary(body, index + 7)
    ) {
      output += text;
      index += 6;
      continue;
    }
    output += char;
  }

  if (escaped) {
    output += '\\';
  }
  return output;
}

function isCustomTextSectionTokenBoundary(section: string, index: number): boolean {
  const char = section[index];
  return char == null || !/[A-Za-z]/.test(char);
}

function formatNumericCellValue(value: number, format: TableFormatEntry | undefined, headerText: string, saved?: SavedDecimal): string {
  if (format) {
    if (format.nativeCustom?.number) return format.nativeCustom.number(value, saved) ?? formatNumber(value);
    const boolText = formatBooleanWithFormat(value, format);
    if (boolText) {
      return boolText;
    }

    const durationText = formatDurationWithFormat(value, format);
    if (durationText) {
      return durationText;
    }

    const dateText = formatDateTimeWithFormat(value, format);
    if (dateText) {
      return dateText;
    }

    if (!format.customFormatString) {
      const builtInNumber = formatBuiltInNumber(value, format, saved);
      if (builtInNumber) return builtInNumber;
    }
  }

  if (headerSuggestsDateTime(headerText)) {
    const dateText = formatExcelSerialDateTime(value);
    if (dateText) {
      return dateText;
    }
  }

  if (format) {
    return formatNumberWithFormat(value, format);
  }

  return formatNumber(value);
}

function headerSuggestsDateTime(text: string): boolean {
  const normalized = text.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!normalized.length) {
    return false;
  }
  return [
    'date', 'time', 'datum', 'fecha', 'data', 'tarih', 'heure', 'hora', 'uhrzeit', 'tijd', 'saat', 'ora',
    'дата', 'время', '日付', '時間', '날짜', '시간', '日期', '时间'
  ].some((keyword) => normalized.includes(keyword));
}

function looksLikeExcelSerialDateTime(value: number): boolean {
  return Number.isFinite(value) && value >= 20000 && value < 80000;
}

function formatExcelSerialDateTime(value: number): string {
  if (!looksLikeExcelSerialDateTime(value)) {
    return '';
  }

  const parts = excelSerialDateTimeParts(value);
  if (!parts) {
    return '';
  }
  const { dateText, timeText, hasTime } = parts;
  return hasTime ? `${dateText} ${timeText}` : dateText;
}

function formatDateTimeWithFormat(value: number, format: TableFormatEntry): string {
  if (!hasExplicitDateTimeFormat(format)) {
    return '';
  }

  const parts = excelSerialDateTimeParts(value);
  return parts ? formatDateTimeParts(parts, format) : '';
}

function formatNativeNumbersDate(seconds: number, format: TableFormatEntry | undefined, symbols: TableContentLookup['dateSymbols']): string {
  const floor = Math.floor(seconds);
  const micros = Math.round((seconds - floor) * 1_000_000);
  const parts = dateTimeParts(new Date(Date.UTC(2001, 0, 1) + floor * 1000 + Math.floor(micros / 1000)));
  const fraction = String(micros % 1_000_000).padStart(6, '0');
  return parts ? formatDateTimeParts(parts, format, symbols, fraction) : '';
}

function formatDateTimeParts(parts: NonNullable<ReturnType<typeof dateTimeParts>>, format?: TableFormatEntry,
  symbols?: ReturnType<typeof createDateSymbols>, fraction?: string): string {
  const pattern = format?.dateTimeFormat || (format?.formatType === 272 ? format.customFormatString : undefined);
  if (!pattern) return parts.hasTime ? `${parts.dateText} ${parts.timeText}` : parts.dateText;
  const wantsDate = !format?.suppressDateFormat && dateTimeFormatIncludesDate(pattern);
  const wantsTime = !format?.suppressTimeFormat && dateTimeFormatIncludesTime(pattern);
  const formatted = renderDateTimePattern(pattern, parts, wantsDate, wantsTime, symbols, fraction);
  if (formatted) {
    return formatted;
  }

  if (wantsDate && wantsTime) {
    return `${parts.dateText} ${parts.timeText}`;
  }
  if (wantsTime && !wantsDate) {
    return parts.timeText;
  }
  return parts.dateText;
}

function formatDurationWithFormat(value: number, format: TableFormatEntry): string {
  if (!hasExplicitDateTimeFormat(format) || !format.dateTimeFormat || !Number.isFinite(value)) {
    return '';
  }
  if (!dateTimeFormatIncludesDuration(format.dateTimeFormat)) {
    return '';
  }

  return renderDurationPattern(format.dateTimeFormat, value);
}

function renderDurationPattern(pattern: string, value: number): string {
  const totalMilliseconds = Math.round(Math.abs(value) * 24 * 60 * 60 * 1000);
  const totalSeconds = Math.floor(totalMilliseconds / 1000);
  const totalDays = Math.floor(totalSeconds / (24 * 60 * 60));
  const totalHours = Math.floor(totalSeconds / (60 * 60));
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const millisecond = totalMilliseconds % 1000;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / (60 * 60)) % 24;
  const sign = value < 0 ? '-' : '';
  let output = '';
  let index = 0;

  while (index < pattern.length) {
    const char = pattern[index];
    if (char === '\\') {
      const escapedBracketLiteral = readEscapedBracketLiteral(pattern, index);
      if (escapedBracketLiteral) {
        output += escapedBracketLiteral.text;
        index += escapedBracketLiteral.length;
        continue;
      }
      output += pattern[index + 1] ?? '';
      index += pattern[index + 1] == null ? 1 : 2;
      continue;
    }
    if (char === '"') {
      const end = pattern.indexOf('"', index + 1);
      if (end < 0) {
        output += pattern.slice(index + 1);
        break;
      }
      output += pattern.slice(index + 1, end);
      index = end + 1;
      continue;
    }
    const quotedLiteral = readIcuQuotedLiteral(pattern, index);
    if (quotedLiteral) {
      output += quotedLiteral.text;
      index += quotedLiteral.length;
      continue;
    }
    if (char === '[') {
      const end = pattern.indexOf(']', index + 1);
      if (end > index) {
        const token = pattern.slice(index + 1, end);
        const rendered = renderDurationElapsedToken(token, totalDays, totalHours, totalMinutes, totalSeconds);
        if (rendered != null) {
          output += rendered;
          index = end + 1;
          continue;
        }
      }
    }
    const fractionalSecond = renderFractionalSecondToken(pattern, index, output, millisecond, { allowElapsedSeconds: true });
    if (fractionalSecond) {
      output += fractionalSecond.text;
      index += fractionalSecond.length;
      continue;
    }
    const icuFractionalSecond = renderIcuFractionalSecondToken(pattern, index, millisecond);
    if (icuFractionalSecond && output.endsWith('.')) {
      output += icuFractionalSecond.text;
      index += icuFractionalSecond.length;
      continue;
    }

    const token = ['hh', 'HH', 'h', 'H', 'mm', 'm', 'ss', 's'].find((candidate) => pattern.startsWith(candidate, index));
    if (token) {
      output += renderDurationRemainderToken(token, hours, minutes, seconds);
      index += token.length;
      continue;
    }

    output += char;
    index += 1;
  }

  return output.length ? `${sign}${output}` : '';
}

function renderDurationElapsedToken(
  token: string,
  totalDays: number,
  totalHours: number,
  totalMinutes: number,
  totalSeconds: number
): string | undefined {
  const normalized = token.toLowerCase();
  if (/^d+$/.test(normalized)) {
    return formatDurationInteger(totalDays, token.length);
  }
  if (/^h+$/.test(normalized)) {
    return formatDurationInteger(totalHours, token.length);
  }
  if (/^m+$/.test(normalized)) {
    return formatDurationInteger(totalMinutes, token.length);
  }
  if (/^s+$/.test(normalized)) {
    return formatDurationInteger(totalSeconds, token.length);
  }
  return undefined;
}

function renderDurationRemainderToken(token: string, hours: number, minutes: number, seconds: number): string {
  switch (token) {
    case 'hh':
    case 'HH':
      return padNumber(hours);
    case 'h':
    case 'H':
      return String(hours);
    case 'mm':
      return padNumber(minutes);
    case 'm':
      return String(minutes);
    case 'ss':
      return padNumber(seconds);
    case 's':
      return String(seconds);
    default:
      return token;
  }
}

function formatDurationInteger(value: number, width: number): string {
  return width > 1 ? String(value).padStart(width, '0') : String(value);
}

function excelSerialDateTimeParts(value: number): ReturnType<typeof dateTimeParts> {
  if (!looksLikeExcelSerialDateTime(value)) return undefined;
  return dateTimeParts(new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86_400_000)));
}

function dateTimeParts(time: Date):
  | {
      time: Date;
      year: number;
      month: number;
      day: number;
      dayOfYear: number;
      weekOfYear: number;
      weekday: number;
      hour: number;
      minute: number;
      second: number;
      millisecond: number;
      dateText: string;
      timeText: string;
      hasTime: boolean;
    }
  | undefined {
  if (!Number.isFinite(time.getTime())) return undefined;
  const year = time.getUTCFullYear();
  const month = time.getUTCMonth() + 1;
  const day = time.getUTCDate();
  const yearStart = new Date(0);
  yearStart.setUTCFullYear(year, 0, 1);
  const dayOfYear = Math.floor((time.getTime() - yearStart.getTime()) / 86_400_000) + 1;
  const weekOfYear = Math.floor((dayOfYear + yearStart.getUTCDay()) / 7) + 1;
  const weekday = time.getUTCDay();
  const hour = time.getUTCHours();
  const minute = time.getUTCMinutes();
  const second = time.getUTCSeconds();
  const millisecond = time.getUTCMilliseconds();
  const dateText = `${year}-${padNumber(month)}-${padNumber(day)}`;
  const timeText = `${padNumber(hour)}:${padNumber(minute)}:${padNumber(second)}`;
  return {
    time,
    year,
    month,
    day,
    dayOfYear,
    weekOfYear,
    weekday,
    hour,
    minute,
    second,
    millisecond,
    dateText,
    timeText,
    hasTime: !!(hour || minute || second || millisecond)
  };
}

function renderDateTimePattern(
  pattern: string,
  parts: NonNullable<ReturnType<typeof excelSerialDateTimeParts>>,
  wantsDate: boolean,
  wantsTime: boolean,
  symbols?: ReturnType<typeof createDateSymbols>,
  fraction?: string
): string {
  const normalized = stripDateTimeFormatMarkers(pattern).trim();
  if (!normalized.length) {
    return '';
  }

  const usesMeridiem = !symbols && dateTimePatternUsesMeridiem(normalized);
  const rendered = renderDateTimeTokens(normalized, parts, usesMeridiem, symbols, fraction);
  if (symbols) return rendered;

  if (!wantsDate && wantsTime) {
    return stripDatePatternFragments(rendered).trim();
  }
  if (wantsDate && !wantsTime) {
    return stripTimePatternFragments(rendered).trim();
  }
  return rendered;
}

const dateTimeTokens = [
    'AM/PM',
    'am/pm',
    'A/P',
    'a/p',
    'aaaaa',
    'aaaa',
    'aaa',
    'aa',
    'a',
    'yyyy',
    'YYYY',
    'yyy',
    'yy',
    'YY',
    'y',
    'GGGGG',
    'GGGG',
    'GGG',
    'GG',
    'G',
    'LLLLL',
    'MMMMM',
    'mmmmm',
    'LLLL',
    'MMMM',
    'mmmm',
    'LLL',
    'MMM',
    'mmm',
    'EEEEE',
    'EEEE',
    'EEE',
    'EE',
    'E',
    'dddd',
    'ddd',
    'hh',
    'HH',
    'kk',
    'KK',
    'h',
    'H',
    'k',
    'K',
    'QQQQQ',
    'QQQQ',
    'QQQ',
    'QQ',
    'Q',
    'qq',
    'q',
    'ww',
    'w',
    'W',
    'F',
    'mm',
    'LL',
    'L',
    'MM',
    'M',
    'm',
    'DDD',
    'dd',
    'DD',
    'D',
    'd',
    'SSS',
    'SS',
    'S',
    'ss',
    's'
] as const;

function renderDateTimeTokens(pattern: string, parts: NonNullable<ReturnType<typeof excelSerialDateTimeParts>>, usesMeridiem: boolean,
  symbols?: ReturnType<typeof createDateSymbols>, fraction?: string): string {
  let output = '';
  let index = 0;

  while (index < pattern.length) {
    const char = pattern[index];
    if (char === '\\') {
      const escapedBracketLiteral = readEscapedBracketLiteral(pattern, index);
      if (escapedBracketLiteral) {
        output += escapedBracketLiteral.text;
        index += escapedBracketLiteral.length;
        continue;
      }
      output += pattern[index + 1] ?? '';
      index += pattern[index + 1] == null ? 1 : 2;
      continue;
    }
    if (char === '"') {
      const end = pattern.indexOf('"', index + 1);
      if (end < 0) {
        output += pattern.slice(index + 1);
        break;
      }
      output += pattern.slice(index + 1, end);
      index = end + 1;
      continue;
    }
    const quotedLiteral = readIcuQuotedLiteral(pattern, index);
    if (quotedLiteral) {
      output += quotedLiteral.text;
      index += quotedLiteral.length;
      continue;
    }
    if (symbols && 'YQqec'.includes(char)) {
      let end = index + 1;
      while (pattern[end] === char) end++;
      output += symbols.digits(renderNumbersCalendarToken(char, end - index, parts.time, symbols));
      index = end;
      continue;
    }
    if (symbols && fraction && char === 'S') {
      const width = pattern.slice(index).match(/^S{1,9}/)![0].length;
      output += symbols.digits(fraction.slice(0, width).padEnd(width, '0'));
      index += width;
      continue;
    }
    const fractionalSecond = renderFractionalSecondToken(pattern, index, output, parts.millisecond);
    if (fractionalSecond) {
      output += fractionalSecond.text;
      index += fractionalSecond.length;
      continue;
    }
    const icuFractionalSecond = renderIcuFractionalSecondToken(pattern, index, parts.millisecond);
    if (icuFractionalSecond && output.endsWith('.')) {
      output += icuFractionalSecond.text;
      index += icuFractionalSecond.length;
      continue;
    }

    const token = dateTimeTokens.find((candidate) => pattern.startsWith(candidate, index));
    if (token) {
      const rendered = renderDateTimeToken(token, pattern, index, parts, usesMeridiem, symbols);
      output += symbols ? symbols.digits(rendered) : rendered;
      index += token.length;
      continue;
    }

    output += char;
    index += 1;
  }

  return output;
}

function renderNumbersCalendarToken(token: string, width: number, date: Date, symbols: ReturnType<typeof createDateSymbols>): string {
  if (token === 'Y') {
    const year = symbols.weekYear(date);
    const digits = String(Math.abs(year));
    if (width === 2) return digits.slice(-2).padStart(2, '0');
    return (year < 0 ? '-' : '') + digits.padStart(width, '0');
  }
  if (width > 5) return token.repeat(width);
  if (token === 'Q' || token === 'q') {
    const quarter = String(Math.floor(date.getUTCMonth() / 3) + 1);
    if (width === 3) return symbols.quarter(date, 'short', token === 'q') ?? 'Q' + quarter;
    if (width === 4) return symbols.quarter(date, 'long', token === 'q') ?? 'Quarter ' + quarter;
    return width === 2 ? quarter.padStart(2, '0') : quarter;
  }
  if (width < 3) return String(symbols.localWeekday(date)).padStart(token === 'e' ? width : 1, '0');
  const size = width === 5 ? 'narrow' : width === 4 ? 'long' : 'short';
  return symbols.weekday(date, size, token === 'c') ?? weekdayName(date.getUTCDay(), size);
}

function readEscapedBracketLiteral(pattern: string, offset: number): { text: string; length: number } | undefined {
  if (pattern[offset] !== '\\' || pattern[offset + 1] !== '[') {
    return undefined;
  }

  let text = '[';
  let index = offset + 2;
  while (index < pattern.length) {
    if (pattern[index] === '\\' && pattern[index + 1] === ']') {
      text += ']';
      return {
        text,
        length: index - offset + 2
      };
    }
    text += pattern[index] ?? '';
    index += 1;
  }
  return undefined;
}

function renderDateTimeToken(
  token: string,
  pattern: string,
  offset: number,
  parts: NonNullable<ReturnType<typeof excelSerialDateTimeParts>>,
  usesMeridiem: boolean,
  symbols?: ReturnType<typeof createDateSymbols>
): string {
  const date = parts.time;
  const year = symbols && parts.year <= 0 ? 1 - parts.year : parts.year;
  switch (token) {
    case 'AM/PM':
    case 'am/pm':
    case 'A/P':
    case 'a/p':
    case 'aaaaa':
    case 'aaaa':
    case 'aaa':
    case 'aa':
    case 'a':
      if (symbols && token.startsWith('a') && !token.includes('/')) {
        const name = symbols.period(date);
        return token === 'aaaaa' ? Array.from(name)[0] ?? '' : name;
      }
      return meridiemText(token, parts.hour);
    case 'yyyy':
    case 'YYYY':
      return symbols ? String(year).padStart(4, '0') : String(year);
    case 'yyy':
      return symbols ? String(year).padStart(3, '0') : `${padNumber(year % 100)}y`;
    case 'y':
      return symbols ? String(year) : token;
    case 'yy':
    case 'YY':
      return padNumber(year % 100);
    case 'G':
    case 'GG':
    case 'GGG':
    case 'GGGG':
    case 'GGGGG':
      return symbols?.era(date, token.length === 5 ? 'narrow' : token.length === 4 ? 'long' : 'short') ?? token;
    case 'EEEE':
    case 'dddd':
      return symbols?.weekday(date, 'long') ?? weekdayName(parts.weekday, 'long');
    case 'EEEEE':
      return symbols?.weekday(date, 'narrow') ?? weekdayName(parts.weekday, 'narrow');
    case 'EEE':
    case 'EE':
    case 'E':
    case 'ddd':
      return symbols?.weekday(date, 'short') ?? weekdayName(parts.weekday, 'short');
    case 'dd':
      return padNumber(parts.day);
    case 'd':
      return String(parts.day);
    case 'DDD':
      return String(parts.dayOfYear).padStart(3, '0');
    case 'DD':
      return padNumber(parts.dayOfYear);
    case 'D':
      return String(parts.dayOfYear);
    case 'SSS':
      return String(parts.millisecond).padStart(3, '0');
    case 'SS':
      return String(parts.millisecond).padStart(3, '0').slice(0, 2);
    case 'S':
      return String(parts.millisecond).padStart(3, '0').slice(0, 1);
    case 'LLLL':
    case 'MMMM':
    case 'mmmm':
      return symbols?.month(date, 'long', token[0] === 'L') ?? monthName(parts.month, 'long');
    case 'LLLLL':
    case 'MMMMM':
    case 'mmmmm':
      return symbols?.month(date, 'narrow', token[0] === 'L') ?? monthName(parts.month, 'narrow');
    case 'LLL':
    case 'MMM':
    case 'mmm':
      return symbols?.month(date, 'short', token[0] === 'L') ?? monthName(parts.month, 'short');
    case 'LL':
    case 'MM':
      return padNumber(parts.month);
    case 'L':
    case 'M':
      return String(parts.month);
    case 'hh':
    case 'HH':
      return padNumber(usesMeridiem || (symbols && token === 'hh') ? hour12(parts.hour) : parts.hour);
    case 'h':
    case 'H':
      return String(usesMeridiem || (symbols && token === 'h') ? hour12(parts.hour) : parts.hour);
    case 'kk':
    case 'k':
      return symbols ? String(parts.hour || 24).padStart(token.length, '0') : token;
    case 'KK':
    case 'K':
      return symbols ? String(parts.hour % 12).padStart(token.length, '0') : token;
    case 'QQQQQ':
      return String(Math.ceil(parts.month / 3));
    case 'QQQQ':
      return `Quarter ${Math.ceil(parts.month / 3)}`;
    case 'QQQ':
      return `Q${Math.ceil(parts.month / 3)}`;
    case 'QQ':
    case 'qq':
      return padNumber(Math.ceil(parts.month / 3));
    case 'Q':
    case 'q':
      return String(Math.ceil(parts.month / 3));
    case 'ww':
      return padNumber(symbols?.week(date, false) ?? parts.weekOfYear);
    case 'w':
      return String(symbols?.week(date, false) ?? parts.weekOfYear);
    case 'W':
      return symbols ? String(symbols.week(date, true)) : token;
    case 'F':
      return symbols ? String(Math.ceil(parts.day / 7)) : token;
    case 'ss':
      return padNumber(parts.second);
    case 's':
      return String(parts.second);
    case 'mm':
      return symbols || shouldRenderMinutes(pattern, offset) ? padNumber(parts.minute) : padNumber(parts.month);
    case 'm':
      return symbols || shouldRenderMinutes(pattern, offset) ? String(parts.minute) : String(parts.month);
    default:
      return token;
  }
}

function weekdayName(weekday: number, style: 'short' | 'long' | 'narrow'): string {
  const shortNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const longNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  if (style === 'narrow') {
    return (shortNames[weekday] ?? String(weekday)).slice(0, 1);
  }
  return (style === 'short' ? shortNames : longNames)[weekday] ?? String(weekday);
}

function monthName(month: number, style: 'short' | 'long' | 'narrow'): string {
  const shortNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const longNames = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December'
  ];
  if (style === 'narrow') {
    return (shortNames[month - 1] ?? String(month)).slice(0, 1);
  }
  return (style === 'short' ? shortNames : longNames)[month - 1] ?? String(month);
}

function hour12(hour: number): number {
  const normalized = hour % 12;
  return normalized === 0 ? 12 : normalized;
}

function meridiemText(token: string, hour: number): string {
  const isPm = hour >= 12;
  if (token === 'aaaaa') {
    return isPm ? 'p' : 'a';
  }
  if (token === 'A/P') {
    return isPm ? 'P' : 'A';
  }
  if (token === 'a/p') {
    return isPm ? 'p' : 'a';
  }
  if (token === 'am/pm') {
    return isPm ? 'pm' : 'am';
  }
  return isPm ? 'PM' : 'AM';
}

function dateTimePatternUsesMeridiem(pattern: string): boolean {
  return /am\/pm|a\/p/i.test(pattern) || /(^|[^a-z])a{1,5}($|[^a-z])/i.test(pattern);
}

function renderFractionalSecondToken(
  pattern: string,
  offset: number,
  renderedPrefix: string,
  millisecond: number,
  options: { allowElapsedSeconds?: boolean } = {}
): { text: string; length: number } | undefined {
  if (pattern[offset] !== '.') {
    return undefined;
  }
  const match = pattern.slice(offset + 1).match(/^0{1,3}/);
  if (
    !match ||
    (!/(^|[:\s])\d{1,2}:\d{2}:\d{2}$|\d{1,2}:\d{2}$/.test(renderedPrefix) &&
      !(options.allowElapsedSeconds && /^\d+$/.test(renderedPrefix)))
  ) {
    return undefined;
  }

  const width = match[0].length;
  const millisecondsText = String(millisecond).padStart(3, '0').slice(0, width);
  return {
    text: `.${millisecondsText}`,
    length: 1 + width
  };
}

function renderIcuFractionalSecondToken(pattern: string, offset: number, millisecond: number): { text: string; length: number } | undefined {
  const match = pattern.slice(offset).match(/^S{1,3}/);
  if (!match) {
    return undefined;
  }
  const width = match[0].length;
  return {
    text: String(millisecond).padStart(3, '0').slice(0, width),
    length: width
  };
}

function shouldRenderMinutes(pattern: string, offset: number): boolean {
  const before = pattern.slice(0, offset);
  const after = pattern.slice(offset);
  return /h{1,2}[^ymd]*$/i.test(before) || /^[^ymd]*(h{1,2}|s{1,2})/i.test(after);
}

function stripDatePatternFragments(text: string): string {
  return text.replace(/\b\d{2,4}[/-]\d{1,2}[/-]\d{1,2}\b/g, '').replace(/^[\s,/-]+|[\s,/-]+$/g, '');
}

function stripTimePatternFragments(text: string): string {
  return text.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, '').replace(/^[\s,/-]+|[\s,/-]+$/g, '');
}

function stripDateTimeFormatMarkers(pattern: string): string {
  let output = '';
  let inQuotedText = false;
  let escaped = false;

  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index] ?? '';
    if (escaped) {
      output += `\\${char}`;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotedText = !inQuotedText;
      output += char;
      continue;
    }
    if (!inQuotedText && char === '[') {
      const end = pattern.indexOf(']', index + 1);
      if (end > index) {
        const content = pattern.slice(index + 1, end).trim();
        if (isDateTimeLocaleMarker(content)) {
          index = end;
          continue;
        }
      }
    }
    output += char;
  }

  if (escaped) {
    output += '\\';
  }
  return output;
}

function isDateTimeLocaleMarker(content: string): boolean {
  return /^\$-?[a-z0-9]+$/i.test(content) || /^[$\w-]+-[a-f0-9]+$/i.test(content);
}

function formatNumberWithFormat(value: number, format: TableFormatEntry): string {
  if (!Number.isFinite(value)) {
    return '';
  }

  const isPercent = isPercentFormat(format);
  const isPermille = isPermilleFormat(format);
  const isCurrency = isCurrencyFormat(format);
  const scaledValue = isPermille ? value * 1000 : isPercent ? value * resolvePercentScale(format) : value;
  const customUnitSymbol = isPermille ? '\u2030' : isPercent ? '%' : '';
  const customPattern = customNumberPattern(format.customFormatString, scaledValue);
  const displayValue = customPattern.scaleDivisor ? scaledValue / customPattern.scaleDivisor : scaledValue;
  const scientificText = formatScientificNumber(displayValue, format.customFormatString, {
    omitPercentLiteral: isPercent,
    omitPermilleLiteral: isPermille,
    unitSymbol: customUnitSymbol
  });
  if (scientificText) {
    return decorateFormattedNumber(scientificText, format, false, isCurrency, { omitCustomAffixes: true });
  }
  const fractionText = formatFractionNumber(displayValue, format.customFormatString, {
    omitPercentLiteral: isPercent,
    omitPermilleLiteral: isPermille,
    unitSymbol: customUnitSymbol
  });
  if (fractionText) {
    return decorateFormattedNumber(fractionText, format, false, isCurrency, { omitCustomAffixes: true });
  }
  const decimals = format.decimalPlaces ?? customPattern.decimalPlaces;
  const usesExplicitDecimalPlaces = format.decimalPlaces != null;
  if (typeof decimals !== 'number' || !Number.isFinite(decimals) || decimals < 0 || decimals > 12 || decimals === 253) {
    return formatNumberWithDecorations(displayValue, format, isPercent, isCurrency, isPermille);
  }
  if (decimals === 0) {
    const rounded = Math.round(displayValue);
    if (usesExplicitDecimalPlaces && Math.abs(displayValue - rounded) >= 1e-9) {
      return formatNumberWithDecorations(displayValue, format, isPercent, isCurrency, isPermille);
    }
  }

  let text = displayValue.toFixed(decimals);
  if (format.decimalPlaces == null && customPattern.requiredDecimalPlaces != null) {
    text = trimOptionalDecimalPlaces(text, customPattern.requiredDecimalPlaces);
  }
  if (format.decimalPlaces == null) {
    text = applyNumberPlaceholderPadding(text, customPattern);
  }
  if (text.startsWith('-') && Number(text) === 0) {
    text = text.slice(1);
  }
  if (format.showThousandsSeparator || customPattern.showThousandsSeparator) {
    text = addThousandsSeparators(text);
  }
  return decorateFormattedNumber(text, format, isPercent, isCurrency, { isPermille });
}

function formatNumberWithDecorations(
  value: number,
  format: TableFormatEntry,
  isPercent: boolean,
  isCurrency: boolean,
  isPermille = false
): string {
  let text = formatNumber(value);
  if (format.showThousandsSeparator || customNumberPattern(format.customFormatString, value).showThousandsSeparator) {
    text = addThousandsSeparators(text);
  }
  return decorateFormattedNumber(text, format, isPercent, isCurrency, { isPermille });
}

function decorateFormattedNumber(
  text: string,
  format: TableFormatEntry,
  isPercent: boolean,
  isCurrency: boolean,
  options: { isPermille?: boolean; omitCustomAffixes?: boolean } = {}
): string {
  if (!text.length) {
    return text;
  }

  const negative = text.startsWith('-');
  let body = negative ? text.slice(1) : text;
  const numericValue = Number(text.replace(/,/g, ''));
  const affixes = options.omitCustomAffixes
    ? { prefix: '', suffix: '', hasCustomCurrency: hasCustomCurrencyMarker(format.customFormatString ?? '') }
    : customNumberAffixes(format.customFormatString, numericValue, { omitPercentLiteral: isPercent, omitPermilleLiteral: options.isPermille });
  if (affixes.replacementText && Math.abs(numericValue) < 1e-9) {
    return affixes.replacementText;
  }
  if (isCurrency && !affixes.hasCustomCurrency) {
    body = `${currencyPrefix(format.currencyCode)}${body}`;
  }
  if (isPercent) {
    body = `${body}%`;
  }
  if (options.isPermille) {
    body = `${body}\u2030`;
  }
  body = `${affixes.prefix}${body}${affixes.suffix}`;

  if (!negative && numericValue > 0 && format.usesPlusSign) {
    return `+${body}`;
  }
  if (!negative) {
    return body;
  }
  if (affixes.handlesNegative) {
    return body;
  }
  return usesParenthesesForNegative(format.negativeStyle, format) ? `(${body})` : `-${body}`;
}

function isPercentFormat(format: TableFormatEntry): boolean {
  if (format.formatType === 3 || format.formatType === 258) {
    return true;
  }
  return hasUnescapedPercent(format.customFormatString);
}

function isPermilleFormat(format: TableFormatEntry): boolean {
  return hasUnescapedPermille(format.customFormatString);
}

function isCurrencyFormat(format: TableFormatEntry): boolean {
  return typeof format.currencyCode === 'string' && format.currencyCode.trim().length > 0;
}

function formatBooleanWithFormat(value: number, format: TableFormatEntry): string {
  if (!format.boolTrueString && !format.boolFalseString) {
    return '';
  }
  if (Math.abs(value) < 1e-9) {
    return format.boolFalseString ?? 'FALSE';
  }
  if (Math.abs(value - 1) < 1e-9) {
    return format.boolTrueString ?? 'TRUE';
  }
  return '';
}

function customNumberAffixes(
  pattern: string | undefined,
  value = 1,
  options: { omitPercentLiteral?: boolean; omitPermilleLiteral?: boolean } = {}
): { prefix: string; suffix: string; handlesNegative?: boolean; replacementText?: string; hasCustomCurrency?: boolean } {
  if (!pattern) {
    return { prefix: '', suffix: '' };
  }

  const selectedSection = selectCustomNumberSection(pattern, value);
  const leadingCurrency = leadingCustomNumberCurrencyMarker(selectedSection);
  const hasCustomCurrency = hasCustomCurrencyMarker(selectedSection);
  const firstSection = stripLeadingCustomNumberMarkers(selectedSection);
  const numberPlaceholder = findCustomNumberPlaceholder(firstSection);
  const generalPlaceholder = numberPlaceholder ? undefined : findCustomGeneralPlaceholder(firstSection);
  if (!numberPlaceholder && !generalPlaceholder) {
    const replacementText = customNumberLiteralText(firstSection);
    return replacementText ? { prefix: '', suffix: '', replacementText } : { prefix: '', suffix: '' };
  }

  const placeholderStart = numberPlaceholder?.index ?? generalPlaceholder?.index ?? 0;
  const placeholderEnd = placeholderStart + (numberPlaceholder?.length ?? generalPlaceholder?.length ?? 0);
  const prefix = `${leadingCurrency}${customNumberLiteralText(firstSection.slice(0, placeholderStart), options)}`;
  const suffix = customNumberLiteralText(firstSection.slice(placeholderEnd), options);
  return {
    prefix,
    suffix,
    hasCustomCurrency,
    handlesNegative: value < 0 && (prefix.includes('-') || suffix.includes('-') || prefix.includes('(') || suffix.includes(')'))
  };
}

function findCustomNumberPlaceholder(section: string): { index: number; length: number } | undefined {
  let inQuotedText = false;
  let escaped = false;
  let bracketDepth = 0;
  for (let index = 0; index < section.length; index += 1) {
    const char = section[index] ?? '';
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotedText = !inQuotedText;
      continue;
    }
    if (!inQuotedText && char === '[') {
      bracketDepth += 1;
      continue;
    }
    if (!inQuotedText && char === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
      continue;
    }
    if (inQuotedText || bracketDepth > 0 || !/[#,0?]/.test(char)) {
      continue;
    }

    const match = section.slice(index).match(/^[#,0?]+(?:\.[#,0?]+)?/);
    return {
      index,
      length: match?.[0]?.length ?? 1
    };
  }
  return undefined;
}

function findCustomGeneralPlaceholder(section: string): { index: number; length: number } | undefined {
  let inQuotedText = false;
  let escaped = false;
  let bracketDepth = 0;
  for (let index = 0; index < section.length; index += 1) {
    const char = section[index] ?? '';
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotedText = !inQuotedText;
      continue;
    }
    if (!inQuotedText && char === '[') {
      bracketDepth += 1;
      continue;
    }
    if (!inQuotedText && char === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
      continue;
    }
    if (inQuotedText || bracketDepth > 0) {
      continue;
    }
    if (
      section.slice(index, index + 7).toLowerCase() === 'general' &&
      isCustomGeneralTokenBoundary(section, index - 1) &&
      isCustomGeneralTokenBoundary(section, index + 7)
    ) {
      return { index, length: 7 };
    }
  }
  return undefined;
}

function isCustomGeneralTokenBoundary(section: string, index: number): boolean {
  const char = section[index];
  return char == null || !/[A-Za-z]/.test(char);
}

function customNumberLiteralText(text: string, options: { omitPercentLiteral?: boolean; omitPermilleLiteral?: boolean } = {}): string {
  return renderCustomNumberLiteralText(text, options);
}

function renderCustomNumberLiteralText(text: string, options: { omitPercentLiteral?: boolean; omitPermilleLiteral?: boolean } = {}): string {
  const chars: Array<{ char: string; protected: boolean }> = [];
  let inQuotedText = false;
  let escaped = false;
  let bracketDepth = 0;
  let bracketContent = '';

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? '';
    if (escaped) {
      if (bracketDepth > 0) {
        bracketContent += char;
      } else {
        chars.push({ char, protected: true });
      }
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotedText = !inQuotedText;
      continue;
    }
    if (!inQuotedText && char === '[') {
      bracketDepth += 1;
      if (bracketDepth === 1) {
        bracketContent = '';
      } else {
        bracketContent += char;
      }
      continue;
    }
    if (!inQuotedText && char === ']' && bracketDepth > 0) {
      if (bracketDepth === 1) {
        const currencySymbol = currencySymbolFromCustomNumberMarker(bracketContent);
        if (currencySymbol) {
          chars.push({ char: currencySymbol, protected: false });
        }
        bracketContent = '';
      } else {
        bracketContent += char;
      }
      bracketDepth -= 1;
      continue;
    }
    if (bracketDepth > 0) {
      bracketContent += char;
      continue;
    }
    if (!inQuotedText && (char === '_' || char === '*')) {
      index += 1;
      continue;
    }
    chars.push({ char, protected: inQuotedText });
  }

  if (escaped) {
    chars.push({ char: '\\', protected: true });
  }

  let start = 0;
  while (start < chars.length && !chars[start]?.protected && /\s/.test(chars[start]?.char ?? '')) {
    start += 1;
  }
  let end = chars.length;
  while (end > start && !chars[end - 1]?.protected && /\s/.test(chars[end - 1]?.char ?? '')) {
    end -= 1;
  }
  const filtered = chars.slice(start, end).filter((entry) => {
      if (entry.protected) {
        return true;
      }
      if (options.omitPercentLiteral && entry.char === '%') {
        return false;
      }
      if (options.omitPermilleLiteral && entry.char === '\u2030') {
        return false;
      }
      return true;
    });

  let filteredStart = 0;
  while (filteredStart < filtered.length && !filtered[filteredStart]?.protected && /\s/.test(filtered[filteredStart]?.char ?? '')) {
    filteredStart += 1;
  }
  let filteredEnd = filtered.length;
  while (filteredEnd > filteredStart && !filtered[filteredEnd - 1]?.protected && /\s/.test(filtered[filteredEnd - 1]?.char ?? '')) {
    filteredEnd -= 1;
  }
  return filtered
    .slice(filteredStart, filteredEnd)
    .map((entry) => entry.char)
    .join('');
}

function currencySymbolFromCustomNumberMarker(content: string): string {
  const trimmed = content.trim();
  if (!trimmed.startsWith('$') || trimmed.length <= 1) {
    return '';
  }
  return trimmed.slice(1).split('-', 1)[0]?.trim() ?? '';
}

function hasUnescapedPercent(pattern: string | undefined): boolean {
  return hasUnescapedFormatLiteral(pattern, '%');
}

function hasUnescapedPermille(pattern: string | undefined): boolean {
  return hasUnescapedFormatLiteral(pattern, '\u2030');
}

function hasUnescapedFormatLiteral(pattern: string | undefined, literal: string): boolean {
  if (!pattern) {
    return false;
  }

  let inQuotedText = false;
  let escaped = false;
  let bracketDepth = 0;
  for (const char of pattern) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotedText = !inQuotedText;
      continue;
    }
    if (!inQuotedText && char === '[') {
      bracketDepth += 1;
      continue;
    }
    if (!inQuotedText && char === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
      continue;
    }
    if (char === literal && !inQuotedText && bracketDepth === 0) {
      return true;
    }
  }
  return false;
}

function customNumberPattern(
  pattern: string | undefined,
  value = 1
): {
  decimalPlaces?: number;
  requiredDecimalPlaces?: number;
  showThousandsSeparator?: boolean;
  scaleDivisor?: number;
  integerToken?: string;
  decimalToken?: string;
} {
  if (!pattern) {
    return {};
  }

  const firstSection = stripLeadingCustomNumberMarkers(selectCustomNumberSection(pattern, value));
  const placeholderRef = findCustomNumberPlaceholder(firstSection);
  if (!placeholderRef) {
    return {};
  }

  const placeholder = firstSection.slice(placeholderRef.index, placeholderRef.index + placeholderRef.length);
  const scaleCommas = placeholder.match(/,+$/)?.[0]?.length ?? 0;
  const placeholderWithoutScale = placeholder.replace(/,+$/, '');
  const integerPart = placeholderWithoutScale.split('.', 2)[0] ?? '';
  const scaleDivisor = scaleCommas > 0 ? Math.pow(1000, scaleCommas) : undefined;
  const decimalPart = placeholderWithoutScale.split('.', 2)[1];
  const decimalTokens = decimalPart ? decimalPart.replace(/[^0#?]/g, '') : '';
  return {
    decimalPlaces: decimalPart != null ? decimalTokens.length : 0,
    requiredDecimalPlaces: decimalTokens ? decimalTokens.replace(/[^0]/g, '').length : undefined,
    showThousandsSeparator: integerPart.includes(','),
    scaleDivisor,
    integerToken: integerPart,
    decimalToken: decimalTokens
  };
}

function formatScientificNumber(
  value: number,
  pattern: string | undefined,
  literalOptions: { omitPercentLiteral?: boolean; omitPermilleLiteral?: boolean; unitSymbol?: string } = {}
): string {
  if (!pattern || !Number.isFinite(value)) {
    return '';
  }

  const section = stripLeadingCustomNumberMarkers(selectCustomNumberSection(pattern, value));
  const scientificMatch = findScientificNumberPlaceholder(section);
  if (!scientificMatch) {
    return '';
  }

  const mantissaPattern = scientificMatch.mantissaPattern;
  const exponentSign = scientificMatch.exponentSign;
  const exponentPattern = scientificMatch.exponentPattern;
  const placeholderStart = scientificMatch.index;
  const placeholderEnd = placeholderStart + scientificMatch.length;
  const prefix = customNumberLiteralText(section.slice(0, placeholderStart), literalOptions);
  const suffix = customNumberLiteralText(section.slice(placeholderEnd), literalOptions);
  const decimalPart = mantissaPattern.split('.', 2)[1] ?? '';
  const decimalPlaces = decimalPart.replace(/[^0#?]/g, '').length;
  const requiredDecimalPlaces = decimalPart.replace(/[^0]/g, '').length;
  const [mantissaRaw = '0', exponentRaw = '0'] = Math.abs(value).toExponential(decimalPlaces).split('e');
  const mantissa = trimOptionalDecimalPlaces(mantissaRaw, requiredDecimalPlaces);
  const exponent = Number(exponentRaw);
  const exponentPrefix = exponent < 0 ? '-' : exponentSign === '+' ? '+' : '';
  const exponentDigits = String(Math.abs(exponent)).padStart(exponentPattern.length, '0');
  const body = `${mantissa}E${exponentPrefix}${exponentDigits}`;
  const handlesNegative = value < 0 && (prefix.includes('-') || suffix.includes('-') || prefix.includes('(') || suffix.includes(')'));
  return `${handlesNegative || value >= 0 ? '' : '-'}${prefix}${body}${literalOptions.unitSymbol ?? ''}${suffix}`;
}

function formatFractionNumber(
  value: number,
  pattern: string | undefined,
  literalOptions: { omitPercentLiteral?: boolean; omitPermilleLiteral?: boolean; unitSymbol?: string } = {}
): string {
  if (!pattern || !Number.isFinite(value)) {
    return '';
  }

  const section = stripLeadingCustomNumberMarkers(selectCustomNumberSection(pattern, value));
  const fractionMatch = findFractionNumberPlaceholder(section);
  if (!fractionMatch) {
    return '';
  }

  const placeholder = fractionMatch.placeholder;
  const parts = placeholder.trim().split(/\s+/, 2);
  const mixed = parts.length === 2;
  const wholeToken = mixed ? (parts[0] ?? '') : '';
  const fractionPart = mixed ? (parts[1] ?? '') : placeholder;
  const numeratorToken = fractionPart.split('/', 2)[0] ?? '';
  const denominatorToken = fractionPart.split('/', 2)[1] ?? '';
  if (!denominatorToken) {
    return '';
  }

  const absolute = Math.abs(value);
  let whole = mixed ? Math.floor(absolute) : 0;
  const fractional = mixed ? absolute - whole : absolute;
  const fixedDenominator = /^\d+$/.test(denominatorToken) ? Math.max(1, Number(denominatorToken)) : undefined;
  const fraction = fixedDenominator
    ? approximateFixedDenominatorFraction(fractional, fixedDenominator)
    : approximateFraction(fractional, Math.max(1, Math.pow(10, denominatorToken.length) - 1));
  if (mixed && fraction.numerator >= fraction.denominator) {
    whole += Math.floor(fraction.numerator / fraction.denominator);
    fraction.numerator %= fraction.denominator;
  }
  const placeholderStart = fractionMatch.index;
  const placeholderEnd = placeholderStart + placeholder.length;
  const prefix = customNumberLiteralText(section.slice(0, placeholderStart), literalOptions);
  const suffix = customNumberLiteralText(section.slice(placeholderEnd), literalOptions);

  let body: string;
  const numeratorText = formatFractionPlaceholderNumber(fraction.numerator, numeratorToken);
  const denominatorText = formatFractionPlaceholderNumber(fraction.denominator, denominatorToken);
  const wholeText = formatWholePlaceholderNumber(whole, wholeToken);
  if (fraction.numerator === 0) {
    body = mixed ? wholeText || '0' : '0';
  } else if (mixed && wholeText) {
    body = `${wholeText} ${numeratorText}/${denominatorText}`;
  } else {
    body = `${numeratorText}/${denominatorText}`;
  }

  const handlesNegative = value < 0 && (prefix.includes('-') || suffix.includes('-') || prefix.includes('(') || suffix.includes(')'));
  return `${handlesNegative || value >= 0 ? '' : '-'}${prefix}${body}${literalOptions.unitSymbol ?? ''}${suffix}`;
}

function findScientificNumberPlaceholder(
  section: string
): { index: number; length: number; mantissaPattern: string; exponentSign: string; exponentPattern: string } | undefined {
  return findCustomPatternMatch(section, /^([#,0?]+(?:\.[#,0?]+)?)[Ee]([+-])([0#]+)/, (match, index) => ({
    index,
    length: match[0]?.length ?? 0,
    mantissaPattern: match[1] ?? '0',
    exponentSign: match[2] ?? '+',
    exponentPattern: match[3] ?? '0'
  }));
}

function findFractionNumberPlaceholder(section: string): { index: number; placeholder: string } | undefined {
  return findCustomPatternMatch(section, /^[#0?]+(?:\s+[#0?]+)?\/(?:[#0?]+|\d+)/, (match, index) => ({
    index,
    placeholder: match[0] ?? ''
  }));
}

function findCustomPatternMatch<T>(section: string, pattern: RegExp, map: (match: RegExpMatchArray, index: number) => T): T | undefined {
  let inQuotedText = false;
  let escaped = false;
  let bracketDepth = 0;
  for (let index = 0; index < section.length; index += 1) {
    const char = section[index] ?? '';
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotedText = !inQuotedText;
      continue;
    }
    if (!inQuotedText && char === '[') {
      bracketDepth += 1;
      continue;
    }
    if (!inQuotedText && char === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
      continue;
    }
    if (inQuotedText || bracketDepth > 0) {
      continue;
    }

    const match = section.slice(index).match(pattern);
    if (match) {
      return map(match, index);
    }
  }
  return undefined;
}

function approximateFixedDenominatorFraction(value: number, denominator: number): { numerator: number; denominator: number } {
  return {
    numerator: Math.max(0, Math.round(value * denominator)),
    denominator
  };
}

function formatWholePlaceholderNumber(value: number, token: string): string {
  if (!token) {
    return value > 0 ? String(value) : '';
  }
  if (value === 0 && !token.includes('0')) {
    return token.includes('?') ? ' '.repeat(token.length) : '';
  }
  return formatFractionPlaceholderNumber(value, token);
}

function formatFractionPlaceholderNumber(value: number, token: string): string {
  const text = String(value);
  if (!token.includes('?')) {
    return text;
  }
  return text.padStart(Math.max(token.length, text.length), ' ');
}

function selectCustomNumberSection(pattern: string, value: number): string {
  const sections = splitCustomNumberSections(pattern);
  const conditionedSections = sections
    .map((section) => ({ section, condition: customNumberSectionCondition(section) }))
    .filter((entry): entry is { section: string; condition: CustomNumberCondition } => entry.condition != null);
  if (conditionedSections.length) {
    const matching = conditionedSections.find((entry) => evaluateCustomNumberCondition(value, entry.condition));
    if (matching) {
      return matching.section;
    }

    const fallback = sections.find((section) => !customNumberSectionCondition(section));
    if (fallback != null && fallback !== '') {
      return fallback;
    }
  }

  if (value < 0 && sections[1] != null && sections[1] !== '') {
    return sections[1] ?? '';
  }
  if (Math.abs(value) < 1e-9 && sections[2] != null && sections[2] !== '') {
    return sections[2] ?? '';
  }
  return sections[0] ?? '';
}

function splitCustomNumberSections(pattern: string): string[] {
  const sections: string[] = [];
  let current = '';
  let inQuotedText = false;
  let bracketDepth = 0;
  let escaped = false;

  for (const char of pattern) {
    if (escaped) {
      current += `\\${char}`;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotedText = !inQuotedText;
      current += char;
      continue;
    }
    if (!inQuotedText && char === '[') {
      bracketDepth += 1;
      current += char;
      continue;
    }
    if (!inQuotedText && char === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
      current += char;
      continue;
    }
    if (char === ';' && !inQuotedText && bracketDepth === 0) {
      sections.push(current);
      current = '';
      continue;
    }
    current += char;
  }

  if (escaped) {
    current += '\\';
  }
  sections.push(current);
  return sections;
}

function stripLeadingCustomNumberMarkers(section: string): string {
  return section.slice(readLeadingCustomNumberMarkers(section).bodyStart);
}

function leadingCustomNumberCurrencyMarker(section: string): string {
  for (const content of readLeadingCustomNumberMarkers(section).markers) {
    if (content.startsWith('$') && content.length > 1) {
      const symbol = content.slice(1).split('-', 1)[0]?.trim() ?? '';
      if (symbol.length > 0) {
        return symbol;
      }
    }
  }
  return '';
}

function hasCustomCurrencyMarker(section: string): boolean {
  return findCustomNumberBracketMarkers(section).some((content) => currencySymbolFromCustomNumberMarker(content).length > 0);
}

function readCustomNumberMarkersBeforePlaceholder(section: string): string[] {
  const markers: string[] = [];
  let inQuotedText = false;
  let escaped = false;
  let markerStart = -1;

  for (let index = 0; index < section.length; index += 1) {
    const char = section[index] ?? '';
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotedText = !inQuotedText;
      continue;
    }
    if (inQuotedText) {
      continue;
    }
    if (char === '[') {
      markerStart = index + 1;
      continue;
    }
    if (char === ']' && markerStart >= 0) {
      markers.push(section.slice(markerStart, index).trim());
      markerStart = -1;
      continue;
    }
    if (markerStart >= 0) {
      continue;
    }
    if (
      /[#0?]/.test(char) ||
      (section.slice(index, index + 7).toLowerCase() === 'general' &&
        isCustomGeneralTokenBoundary(section, index - 1) &&
        isCustomGeneralTokenBoundary(section, index + 7))
    ) {
      break;
    }
  }

  return markers;
}

function readLeadingCustomNumberMarkers(section: string): { markers: string[]; bodyStart: number } {
  const markers: string[] = [];
  let index = 0;

  while (index < section.length) {
    while (section[index] === ' ') {
      index += 1;
    }
    if (section[index] !== '[') {
      break;
    }

    const start = index + 1;
    let end = start;
    let escaped = false;
    while (end < section.length) {
      const char = section[end] ?? '';
      if (escaped) {
        escaped = false;
        end += 1;
        continue;
      }
      if (char === '\\') {
        escaped = true;
        end += 1;
        continue;
      }
      if (char === ']') {
        break;
      }
      end += 1;
    }
    if (end >= section.length || section[end] !== ']') {
      break;
    }

    markers.push(section.slice(start, end).trim());
    index = end + 1;
  }

  return {
    markers,
    bodyStart: index
  };
}

interface CustomNumberCondition {
  operator: '<' | '<=' | '>' | '>=' | '=' | '<>';
  value: number;
}

function customNumberSectionCondition(section: string): CustomNumberCondition | undefined {
  for (const content of findCustomNumberBracketMarkers(section)) {
    const conditionMatch = content.match(/^(<=|>=|<>|<|>|=)\s*(-?(?:\d+\.?\d*|\.\d+))$/);
    if (!conditionMatch) {
      continue;
    }

    const value = Number(conditionMatch[2]);
    if (!Number.isFinite(value)) {
      continue;
    }
    return {
      operator: conditionMatch[1] as CustomNumberCondition['operator'],
      value
    };
  }
  return undefined;
}

function findCustomNumberBracketMarkers(section: string): string[] {
  const markers: string[] = [];
  let inQuotedText = false;
  let escaped = false;
  let markerStart = -1;

  for (let index = 0; index < section.length; index += 1) {
    const char = section[index] ?? '';
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotedText = !inQuotedText;
      continue;
    }
    if (inQuotedText) {
      continue;
    }
    if (char === '[') {
      markerStart = index + 1;
      continue;
    }
    if (char === ']' && markerStart >= 0) {
      markers.push(section.slice(markerStart, index).trim());
      markerStart = -1;
    }
  }

  return markers;
}

function evaluateCustomNumberCondition(value: number, condition: CustomNumberCondition): boolean {
  switch (condition.operator) {
    case '<':
      return value < condition.value;
    case '<=':
      return value <= condition.value;
    case '>':
      return value > condition.value;
    case '>=':
      return value >= condition.value;
    case '=':
      return Math.abs(value - condition.value) < 1e-9;
    case '<>':
      return Math.abs(value - condition.value) >= 1e-9;
    default:
      return false;
  }
}

function trimOptionalDecimalPlaces(text: string, requiredDecimalPlaces: number): string {
  if (!text.includes('.')) {
    return text;
  }

  const sign = text.startsWith('-') ? '-' : '';
  const unsigned = sign ? text.slice(1) : text;
  const [integerPart, decimalPart = ''] = unsigned.split('.', 2);
  let decimals = decimalPart;
  while (decimals.length > requiredDecimalPlaces && decimals.endsWith('0')) {
    decimals = decimals.slice(0, -1);
  }
  return decimals.length ? `${sign}${integerPart}.${decimals}` : `${sign}${integerPart}`;
}

function applyNumberPlaceholderPadding(
  text: string,
  pattern: {
    integerToken?: string;
    decimalToken?: string;
  }
): string {
  const sign = text.startsWith('-') ? '-' : '';
  const unsigned = sign ? text.slice(1) : text;
  const [integerPartRaw, decimalPartRaw] = unsigned.split('.', 2);
  const integerPart = applyIntegerPlaceholderPadding(integerPartRaw, pattern.integerToken ?? '');
  const decimalPart =
    decimalPartRaw != null && pattern.decimalToken
      ? applyDecimalPlaceholderPadding(decimalPartRaw, pattern.decimalToken)
      : decimalPartRaw;
  return `${sign}${decimalPart != null && decimalPart.length ? `${integerPart}.${decimalPart}` : integerPart}`;
}

function applyIntegerPlaceholderPadding(text: string, token: string): string {
  if (!token.includes('?') && !(Number(text) === 0 && !token.includes('0'))) {
    return text;
  }
  const cleanToken = token.replace(/,/g, '');
  if (Number(text) === 0 && !cleanToken.includes('0')) {
    return cleanToken.includes('?') ? ' '.repeat(cleanToken.length) : '';
  }
  return cleanToken.includes('?') ? text.padStart(Math.max(cleanToken.length, text.length), ' ') : text;
}

function applyDecimalPlaceholderPadding(text: string, token: string): string {
  let output = text;
  while (output.length < token.length) {
    const placeholder = token[output.length];
    if (placeholder === '?') {
      output += ' ';
    } else if (placeholder === '0') {
      output += '0';
    } else {
      break;
    }
  }
  return output;
}

function hasExplicitDateTimeFormat(format: TableFormatEntry): boolean {
  return typeof format.dateTimeFormat === 'string' && format.dateTimeFormat.trim().length > 0;
}

function dateTimeFormatIncludesDate(format: string | undefined): boolean {
  if (!format) {
    return true;
  }
  const normalized = format.toLowerCase();
  return /y|d|q/.test(normalized);
}

function dateTimeFormatIncludesTime(format: string | undefined): boolean {
  if (!format) {
    return false;
  }
  const normalized = format.toLowerCase();
  return /h|s|am\/pm|a\/p/.test(normalized);
}

function dateTimeFormatIncludesDuration(format: string | undefined): boolean {
  if (!format) {
    return false;
  }
  let inQuotedText = false;
  let escaped = false;
  let index = 0;

  while (index < format.length) {
    const char = format[index] ?? '';
    if (escaped) {
      escaped = false;
      index += 1;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      index += 1;
      continue;
    }
    if (char === '"') {
      inQuotedText = !inQuotedText;
      index += 1;
      continue;
    }
    if (!inQuotedText && char === "'") {
      const quotedLiteral = readIcuQuotedLiteral(format, index);
      if (quotedLiteral) {
        index += quotedLiteral.length;
        continue;
      }
    }
    if (!inQuotedText && char === '[') {
      const end = format.indexOf(']', index + 1);
      if (end > index) {
        const token = format.slice(index + 1, end).trim();
        if (/^(?:d+|h+|m+|s+)$/i.test(token)) {
          return true;
        }
        index = end + 1;
        continue;
      }
    }
    index += 1;
  }
  return false;
}

function resolvePercentScale(format: TableFormatEntry): number {
  const scale = format.scaleFactor;
  return typeof scale === 'number' && Number.isFinite(scale) && scale !== 0 ? scale : 100;
}

function currencyPrefix(code: string | undefined): string {
  const normalized = code?.trim().toUpperCase();
  switch (normalized) {
    case 'CNY':
    case 'RMB':
    case 'JPY':
      return '\u00a5';
    case 'EUR':
      return '\u20ac';
    case 'GBP':
      return '\u00a3';
    case 'USD':
      return '$';
    default:
      return normalized ? `${normalized} ` : '';
  }
}

function usesParenthesesForNegative(style: number | undefined, format?: TableFormatEntry): boolean {
  return format?.useAccountingStyle === true || style === 1 || style === 3;
}

function addThousandsSeparators(text: string): string {
  if (!text.length) {
    return text;
  }

  const sign = text.startsWith('-') ? '-' : '';
  const unsigned = sign ? text.slice(1) : text;
  const [integerPart, decimalPart] = unsigned.split('.', 2);
  const grouped = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return decimalPart != null ? `${sign}${grouped}.${decimalPart}` : `${sign}${grouped}`;
}

function normalizeStoragePlainText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\uFFFC/g, '');
}

function resolveControlCellText(key: number, lookup: TableContentLookup): string {
  if (!Number.isInteger(key) || key <= 0 || key === 65535 || lookup.controlMenus.size !== 1) return '';
  // Some older generic cells store an index without a format key.
  return lookup.controlMenus.values().next().value?.[key] ?? '';
}

function formatPopupMenuItem(item: Record<string, unknown>,
  formatting: Pick<TableContentLookup, 'formatDecimal' | 'dateSymbols'>,
  readCustom?: ReturnType<typeof createNumbersCustomFormatReader>): string {
  const kind = readOptionalNumber(item, ['cellValueType', 'cell_value_type']);
  if (kind === 1) return '';
  const label = readField(item, ['stringValue', 'string_value']);
  if (typeof label === 'string') return normalizeStoragePlainText(label);
  const stringValue = readField(asObject(label), ['value']);
  if (typeof stringValue === 'string') return normalizeStoragePlainText(stringValue);
  const payload = asObject(kind === 4 ? readField(item, ['numberValue', 'number_value'])
    : kind === 3 ? readField(item, ['dateValue', 'date_value']) : readField(item, ['booleanValue', 'boolean_value']));
  const formatValue = asObject(readField(payload, ['format']));
  const format = formatValue && readTableFormat(formatValue, readCustom);
  if (kind === 2) {
    const checked = readField<boolean>(payload, ['value']);
    return checked === true ? format?.boolTrueString ?? 'TRUE' : checked === false ? format?.boolFalseString ?? 'FALSE' : '';
  }
  const value = readOptionalNumber(payload ?? {}, ['value']);
  if (value === undefined) return '';
  if (kind === 3) return formatNativeNumbersDate(value, format, formatting.dateSymbols);
  const decimal = formatNumbersDecimal(value, format, formatting.formatDecimal);
  return decimal?.text ?? formatNumericCellValue(value, format, '');
}

function padNumber(value: number): string {
  return String(value).padStart(2, '0');
}

function readOptionalNumber(value: Record<string, unknown>, keys: string[]): number | undefined {
  const raw = readField<number>(value, keys);
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
}

function readOptionalBoolean(value: Record<string, unknown>, keys: string[]): boolean | undefined {
  const raw = readField<boolean>(value, keys);
  return typeof raw === 'boolean' ? raw : undefined;
}

function readOptionalString(value: Record<string, unknown>, keys: string[]): string | undefined {
  const raw = readField<string>(value, keys);
  return typeof raw === 'string' && raw.length ? raw : undefined;
}

function readRowStorage(rowInfo: Record<string, unknown>): RowStorage {
  const wide = readField<boolean>(rowInfo, ['hasWideOffsets', 'has_wide_offsets']);
  return {
    regular: createCellStorage(readField(rowInfo, ['cellOffsets', 'cell_offsets']),
      readField(rowInfo, ['cellStorageBuffer', 'cell_storage_buffer']), wide ? 4 : 1),
    preBnc: createCellStorage(readField(rowInfo, ['cellOffsetsPreBnc', 'cell_offsets_pre_bnc']),
      readField(rowInfo, ['cellStorageBufferPreBnc', 'cell_storage_buffer_pre_bnc']))
  };
}

function resolveSparseColumns({ regular, preBnc }: RowStorage, columnCount: number, anchorColumns: number[] = []): number[] | undefined {
  // Dense rows keep the direct loop. Sparse rows visit only stored records
  // and merge anchors, avoiding a parsed empty object for every grid position.
  if (regular.columns.length + preBnc.columns.length + anchorColumns.length >= columnCount / 2) return undefined;
  const columns = new Set<number>();
  for (const source of [regular.columns, preBnc.columns, anchorColumns]) {
    for (const column of source) {
      if (column >= 0 && column < columnCount) columns.add(column);
    }
  }
  return [...columns].sort((left, right) => left - right);
}

function parseTableCell(type: IworkArchiveIndex['type'], { regular, preBnc }: RowStorage, column: number): TableCellInfo {
  if (type === 'numbers') {
    const cell = column < regular.columnCount ? parseTableCellFromBuffer(type, regular, column, false) : emptyCell();
    if (cell.native) return cell;
    const fallback =
      column < preBnc.columnCount
        ? parseTableCellFromBuffer(type, preBnc, column, true)
        : emptyCell();
    return mergeNumbersCellInfo(cell, fallback);
  }

  if (column < regular.columnCount) {
    const info = parseTableCellFromBuffer(type, regular, column, false);
    if (info.offset !== 65535) {
      return info;
    }
  }

  if (column < preBnc.columnCount) {
    const info = parseTableCellFromBuffer(type, preBnc, column, true);
    if (info.offset !== 65535) {
      return info;
    }
  }

  return emptyCell();
}

function emptyCell(): TableCellInfo {
  return {
    offset: 65535,
    recordEnd: 0,
    keyOffset: -1,
    cellType: 0,
    styleKey: 0,
    contentKey: 0,
    formatKey: 0,
    numberValue: 0,
    hasNumber: false,
    usePreBnc: false
  };
}

function createCellStorage(rawOffsets: unknown, rawBuffer: unknown, offsetUnit = 1): CellStorage {
  const buffer = rawBuffer instanceof Uint8Array ? rawBuffer : rawBuffer ? Uint8Array.from(rawBuffer as number[]) : new Uint8Array(0);
  const bytes = rawOffsets instanceof Uint8Array ? rawOffsets : rawOffsets ? Uint8Array.from(rawOffsets as number[]) : new Uint8Array(0);
  const offsets = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const columnCount = Math.floor(offsets.byteLength / 2);
  const columns: number[] = [];
  for (let column = 0; column < columnCount; column += 1) {
    const offset = offsets.getUint16(column * 2, true);
    if (offset !== 65535 && offset * offsetUnit < buffer.length) columns.push(column);
  }
  return { offsets, offsetUnit, columnCount, columns, buffer, view: new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength) };
}

function parseTableCellFromBuffer(
  type: IworkArchiveIndex['type'],
  storage: CellStorage,
  column: number,
  usePreBnc: boolean
): TableCellInfo {
  const { offsets, offsetUnit, columnCount, buffer, view } = storage;
  const info: TableCellInfo = {
    offset: 65535,
    recordEnd: buffer.length,
    keyOffset: -1,
    cellType: 0,
    styleKey: 0,
    contentKey: 0,
    formatKey: 0,
    numberValue: 0,
    hasNumber: false,
    usePreBnc
  };

  if (column < 0 || column >= columnCount) {
    return info;
  }

  const rawOffset = offsets.getUint16(column * 2, true);
  const offset = rawOffset * offsetUnit;
  if (rawOffset === 65535 || offset >= buffer.length) {
    return info;
  }

  info.offset = offset;
  info.recordEnd = Math.min(nextCellBoundary(storage, column, rawOffset), buffer.length);
  info.cellType = buffer[offset + 1] ?? 0;

  const recordType = buffer[offset];
  if (recordType === 5 && info.recordEnd >= offset + 12) {
    const fields = view.getUint32(offset + 8, true);
    if (type === 'numbers' ? fields || info.recordEnd === offset + 12
      : fields && !usePreBnc && (info.cellType !== 9 || fields & 16)) {
      if (readNativeTableCell(view, info, fields)) return info;
      if (type === 'numbers') return emptyCell();
    }
  }

  if (type !== 'numbers') {
    if (recordType === 4) {
      if (offset + 16 <= buffer.length) {
        info.styleKey = view.getUint32(offset + 12, true);
      }

      let candidateKeyOffset = -1;
      if (offset + 6 <= buffer.length) {
        const flags = view.getUint16(offset + 4, true);
        const keyOffset = popcount(flags) * 4 + 8 + offset;
        if (keyOffset + 4 <= info.recordEnd && keyOffset + 4 <= buffer.length) {
          candidateKeyOffset = keyOffset;
        }
      }

      const candidate16 = offset + 20 <= Math.min(info.recordEnd, buffer.length) ? view.getUint32(offset + 16, true) : 0;
      const candidate20 = offset + 24 <= Math.min(info.recordEnd, buffer.length) ? view.getUint32(offset + 20, true) : 0;

      if (info.cellType === 2) {
        if (usePreBnc && candidateKeyOffset >= 0 && candidateKeyOffset + 12 <= info.recordEnd && candidate16 !== 0) {
          const trailingFormatKey = view.getUint32(candidateKeyOffset + 8, true);
          if (trailingFormatKey === candidate16) {
            info.keyOffset = candidateKeyOffset;
            info.formatKey = candidate16;
            info.numberValue = view.getFloat64(candidateKeyOffset, true);
            info.hasNumber = Number.isFinite(info.numberValue);
            info.contentKey = view.getUint32(candidateKeyOffset, true);
            return info;
          }
        }

        const decoded = decodeLegacyNumericCellValue(candidate16, candidate20);
        if (decoded != null) {
          info.keyOffset = offset + 16;
          info.numberValue = decoded;
          info.hasNumber = true;
          if (candidate20 === 0) {
            info.contentKey = candidate16;
          }
        } else if (candidate20 !== 0) {
          info.keyOffset = offset + 20;
          info.contentKey = candidate20;
        } else if (!usePreBnc && candidate16 !== 0) {
          info.keyOffset = offset + 16;
          info.contentKey = candidate16;
        }
      } else if (candidate20 !== 0) {
        info.keyOffset = offset + 20;
        info.contentKey = candidate20;
      } else if (candidate16 !== 0) {
        info.keyOffset = offset + 16;
        info.contentKey = candidate16;
      }
    } else if (recordType === 5) {
      const keyOffset = offset + 12;
      if (keyOffset + 4 <= info.recordEnd && keyOffset + 4 <= buffer.length) {
        info.keyOffset = keyOffset;
        info.contentKey = view.getUint32(keyOffset, true);
        info.styleKey = info.contentKey;
      }
    } else if (offset + 16 <= buffer.length) {
      info.keyOffset = offset + 12;
      info.contentKey = view.getUint32(info.keyOffset, true);
      info.styleKey = info.contentKey;
    }
    return info;
  }

  if (recordType === 4) {
    const flags = offset + 6 <= info.recordEnd ? view.getUint16(offset + 4, true) : 0;
    const textStyleOffset = offset + (flags & 0x2 ? 16 : 12);
    if (flags & 0x2 && offset + 16 <= info.recordEnd) info.styleKey = view.getUint32(offset + 12, true);
    if (flags & 0x80 && textStyleOffset + 4 <= info.recordEnd) info.textStyleKey = view.getUint32(textStyleOffset, true);
    const conditionalOffset = textStyleOffset + (flags & 0x80 ? 4 : 0);
    if ((flags & 0xc00) === 0xc00 && conditionalOffset + 8 <= info.recordEnd) {
      setNumbersHighlight(info, view.getUint32(conditionalOffset, true), view.getUint32(conditionalOffset + 4, true));
    }
    if (info.cellType === 2 || info.cellType === 5 || info.cellType === 6 || info.cellType === 7) {
      readLegacyNumbersValue(view, info, flags);
      if (info.hasNumber || info.cellType === 7) return info;
    }
    let keyOffset = info.recordEnd - 4;
    if (offset + 6 <= info.recordEnd) {
      const candidateKeyOffset = popcount(flags) * 4 + 8 + offset;
      if (candidateKeyOffset + 4 <= info.recordEnd) {
        keyOffset = candidateKeyOffset;
      }
    }
    if (keyOffset < offset || keyOffset + 4 > info.recordEnd) {
      return info;
    }

    info.keyOffset = keyOffset;
    const rawValue = view.getUint32(keyOffset, true);
    if (usePreBnc && offset + 16 <= info.recordEnd) {
      info.formatKey = view.getUint32(offset + 12, true);
    }
    if (info.cellType === 2 || info.cellType === 5) {
      if (keyOffset + 8 <= info.recordEnd) {
        info.numberValue = view.getFloat64(keyOffset, true);
        info.hasNumber = Number.isFinite(info.numberValue);
      }
      if (info.cellType === 5) {
        info.contentKey = rawValue;
      }
    } else {
      info.contentKey = rawValue;
    }
    if (!(flags & (0x2 | 0x80))) {
      const styleKeys = collectStyleKeys(view, offset, keyOffset, info.contentKey);
      info.styleKey = styleKeys[0] ?? 0;
    }
  } else if (recordType === 5) {
    const keyOffset = offset + 12;
    if (keyOffset + 4 > info.recordEnd) {
      return info;
    }
    info.keyOffset = keyOffset;
    if (info.cellType === 2) {
      info.numberValue = view.getInt32(keyOffset, true);
      info.hasNumber = true;
    } else if (info.cellType === 3 || info.cellType === 9) {
      info.contentKey = view.getUint32(keyOffset, true);
    } else if (info.cellType === 5) {
      info.contentKey = view.getUint32(keyOffset, true);
      info.numberValue = info.contentKey;
      info.hasNumber = true;
    } else {
      info.contentKey = view.getUint32(keyOffset, true);
    }

    if (keyOffset + 8 <= info.recordEnd && (info.cellType === 3 || info.cellType === 9)) {
      const candidateStyle = view.getUint32(keyOffset + 4, true);
      if (candidateStyle !== 0 && candidateStyle !== info.contentKey) {
        info.styleKey = candidateStyle;
      }
    }

    if (keyOffset + 8 <= info.recordEnd && (info.cellType === 2 || info.cellType === 5)) {
      info.numberValue = view.getInt32(keyOffset, true);
      info.hasNumber = true;
    }
  }

  return info;
}

function readLegacyNumbersValue(view: DataView, info: TableCellInfo, flags: number): void {
  const { offset, recordEnd } = info;
  if (offset + 12 > recordEnd) return;
  const formatOffset = offset + 12 + popcount(flags & (0x2 | 0x80 | 0x400 | 0x800)) * 4;
  const date = info.cellType === 5;
  const valueOffset = formatOffset + popcount(flags & (0x4 | 0x8 | 0x10 | 0x1000)) * 4 + (date && (flags & 0x20) ? 8 : 0);
  if (!(flags & (date ? 0x40 : 0x20)) || valueOffset + 8 > recordEnd) return;
  info.keyOffset = valueOffset;
  info.numberValue = view.getFloat64(valueOffset, true);
  info.hasNumber = Number.isFinite(info.numberValue);
  if ((date || info.cellType === 6) && info.hasNumber) info.native = true;
  if (flags & 0x4) {
    info.formatKey = view.getUint32(formatOffset, true);
  } else if ((view.getUint16(offset + 10, true) & 0xff) && valueOffset + 12 <= recordEnd) {
    info.formatKey = view.getUint32(valueOffset + 8, true);
  }
}

// The six v5 format keys follow the cached result kind rather than the order of cell types.
const numbersResultKinds: Record<number, number> = { 2: 1, 3: 5, 5: 3, 6: 6, 7: 4, 9: 5, 10: 2 };

function readNativeTableCell(view: DataView, info: TableCellInfo, fields: number): boolean {
  const decimalOffset = info.offset + 12;
  const doubleOffset = decimalOffset + (fields & 1 ? 16 : 0);
  const dateOffset = doubleOffset + (fields & 2 ? 8 : 0);
  const keyOffset = dateOffset + (fields & 4 ? 8 : 0);
  if (keyOffset + popcount(fields & 0xffff8) * 4 > info.recordEnd) return false;
  const key = (field: number) => fields & field
    ? view.getUint32(keyOffset + popcount(fields & (field - 1) & ~7) * 4, true) : 0;
  const type = info.cellType;
  if ((type === 2 || type === 10) && (fields & 1)) {
    const high = view.getBigUint64(decimalOffset + 8, true);
    const coefficient = ((high & 0x1ffffffffffffn) << 64n) | view.getBigUint64(decimalOffset, true);
    const exponent = Number((high >> 49n) & 0x3fffn) - 6176;
    info.savedDecimal = `${high >> 63n ? -coefficient : coefficient}e${exponent}`;
    info.numberValue = Number(info.savedDecimal);
    info.hasNumber = Number.isFinite(info.numberValue);
  } else if ((type === 6 || type === 7) && (fields & 2)) {
    info.numberValue = view.getFloat64(doubleOffset, true);
    info.hasNumber = Number.isFinite(info.numberValue);
  } else if (type === 5 && (fields & 4)) {
    info.numberValue = view.getFloat64(dateOffset, true);
    info.hasNumber = Number.isFinite(info.numberValue);
  } else if (type === 3 || type === 9) {
    info.contentKey = key(type === 3 ? 8 : 16);
  } else if (type === 8 && (fields & 0x800)) {
    info.formulaErrorKey = key(0x800);
  }
  info.styleKey = key(0x20);
  if (fields & 0x40) info.textStyleKey = key(0x40);
  if ((fields & 0x180) === 0x180) setNumbersHighlight(info, key(0x80), key(0x100));
  const resultKind = key(0x1000);
  const formatKind = resultKind >= 1 && resultKind <= 6 ? resultKind : numbersResultKinds[type];
  if (formatKind) info.formatKey = key(1 << (12 + formatKind));
  info.native = true;
  return true;
}

function setNumbersHighlight(info: TableCellInfo, key: number, rule: number): void {
  // Numbers stores 15 for a cell without a matching rule.
  if (key && rule < 15) {
    info.conditionalStyleKey = key;
    info.conditionalRule = rule;
  }
}

function collectStyleKeys(view: DataView, offset: number, keyOffset: number, key: number): number[] {
  if (keyOffset - offset < 8) {
    return [];
  }

  const keys: number[] = [];
  for (let position = keyOffset - 4; position >= offset + 8; position -= 4) {
    const value = view.getUint32(position, true);
    if (value === 0 || value === key || keys.includes(value)) {
      continue;
    }
    keys.push(value);
    if (keys.length === 2) {
      break;
    }
  }
  return keys;
}

function mergeNumbersCellInfo(primary: TableCellInfo, fallback: TableCellInfo): TableCellInfo {
  if (primary.offset === 65535) {
    return fallback;
  }
  if (fallback.offset === 65535) {
    return primary;
  }

  const merged = primary;
  if (fallback.native || (!hasRenderablePayload(merged) && hasRenderablePayload(fallback))) {
    fallback.styleKey ||= primary.styleKey;
    if (primary.textStyleKey) fallback.textStyleKey ||= primary.textStyleKey;
    return fallback;
  }
  if (fallback.hasNumber) {
    merged.hasNumber = true;
    merged.numberValue = fallback.numberValue;
    merged.savedDecimal = fallback.savedDecimal;
    if (fallback.formatKey) {
      merged.formatKey = fallback.formatKey;
    }
    merged.keyOffset = fallback.keyOffset;
    merged.usePreBnc = fallback.usePreBnc;
  }
  if ((!merged.contentKey || merged.contentKey === 65535) && fallback.contentKey && fallback.contentKey !== 65535) {
    merged.contentKey = fallback.contentKey;
  }
  if (!merged.styleKey && fallback.styleKey) {
    merged.styleKey = fallback.styleKey;
  }
  if (!merged.textStyleKey && fallback.textStyleKey) merged.textStyleKey = fallback.textStyleKey;
  return merged;
}

function nextCellBoundary({ offsets, offsetUnit, columnCount, buffer }: CellStorage, column: number, current: number): number {
  for (let index = column + 1; index < columnCount; index += 1) {
    const next = offsets.getUint16(index * 2, true);
    if (next !== 65535 && next > current) {
      return next * offsetUnit;
    }
  }
  return buffer.length;
}

function popcount(value: number): number {
  let current = value;
  let total = 0;
  while (current !== 0) {
    current &= current - 1;
    total += 1;
  }
  return total;
}

function decodeLegacyNumericCellValue(lowBits: number, highBits: number): number | undefined {
  if (highBits !== 0) {
    const raw = new Uint8Array(8);
    const view = new DataView(raw.buffer);
    view.setUint32(0, lowBits, true);
    view.setUint32(4, highBits, true);
    const value = view.getFloat64(0, true);
    return Number.isFinite(value) ? value : undefined;
  }
  if (lowBits !== 0) {
    const raw = new Uint8Array(4);
    new DataView(raw.buffer).setUint32(0, lowBits, true);
    return new DataView(raw.buffer).getInt32(0, true);
  }
  return undefined;
}
