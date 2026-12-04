import { previewContentKey, previewModelCache, snapshotPreviewBytes, type PreviewFontReference, type PreviewLoadContext, type PreviewSource } from '@filens/core';
import { readXlsxWorkbook, readCsvWorkbook, type WorksheetProgress } from './parser';
import { registerWorkbookFormulas, wasCalculatedWithClock } from './cell-value';
import type { ParsedAutoFilter, ParsedCell, ParsedCellStyle, ParsedConditionalStyle, ParsedMerge, ParsedRichText, ParsedSheet, ParsedWorkbook } from './types';
import { createWorksheetValueCell, emptyPreviewCells, WorksheetValueCell } from './worksheet-cell';
import { PackedXlsxRowHeights } from './xlsx-row-heights';

const MAX_WORKBOOK_DIGEST_BYTES = 16 * 1024 * 1024;

// Preserve font aliases within each workbook while isolating mutable preview data.
export function clonePreviewWorkbook(workbook: ParsedWorkbook): ParsedWorkbook {
  const fonts = new Map<PreviewFontReference, PreviewFontReference>();
  const copyFont = (font: PreviewFontReference) => {
    let copy = fonts.get(font);
    if (!copy) { copy = structuredClone(font); fonts.set(font, copy); }
    return copy;
  };
  const formats = new Map<readonly ParsedCellStyle[], ParsedCellStyle[]>();
  const copyFormats = (source: readonly ParsedCellStyle[]) => {
    let copy = formats.get(source);
    if (!copy) {
      copy = structuredClone(source.map(({ font, ...style }) => style));
      for (let index = 0; index < copy.length; index++) {
        const font = source[index].font;
        if (font) copy[index].font = copyFont(font);
      }
      formats.set(source, copy);
    }
    return copy;
  };
  const richTexts = new Map<ParsedRichText, ParsedRichText>();
  const copyRichText = (text: ParsedRichText) => {
    let copy = richTexts.get(text);
    if (!copy) {
      copy = { value: text.value, runs: text.runs.map(run => ({ ...run, ...(run.font ? { font: copyFont(run.font) } : {}) })) };
      richTexts.set(text, copy);
    }
    return copy;
  };
  const copyCell = (cell: ParsedCell): ParsedCell => {
    const copy: ParsedCell = cell instanceof WorksheetValueCell
      ? Object.assign(createWorksheetValueCell(cell.row, cell.column, cell.numericValue ?? cell.value, cell.styleIndex,
        cell.valueType, cell.formula ?? cell.sharedFormulaId, cell.needsCalculation, cell.richText), cell)
      : { ...cell };
    if (wasCalculatedWithClock(cell)) copy.needsCalculation = true;
    if (cell.font) copy.font = copyFont(cell.font);
    if (cell.richText) copy.richText = copyRichText(cell.richText);
    return copy;
  };
  const worksheetStyles = workbook.sheets.some(sheet => sheet.conditionalRules || sheet.tables)
    ? structuredClone(workbook.sheets.map(({ conditionalRules, tables }) => ({ conditionalRules, tables }))) : undefined;
  const clone: ParsedWorkbook = {
    warnings: workbook.warnings.slice(),
    ...(workbook.sourceSheetNames ? { sourceSheetNames: workbook.sourceSheetNames.slice() } : {}),
    ...(workbook.activeSheetIndex !== undefined ? { activeSheetIndex: workbook.activeSheetIndex } : {}),
    ...(workbook.definedNames ? { definedNames: workbook.definedNames.map(name => ({ ...name })) } : {}),
    ...(workbook.fonts ? { fonts: workbook.fonts.map(copyFont) } : {}),
    sheets: workbook.sheets.map((sheet, index) => ({ ...sheet,
      ...(sheet.topLeft ? { topLeft: { ...sheet.topLeft } } : {}),
      ...(sheet.hiddenRows ? { hiddenRows: sheet.hiddenRows.map(range => ({ ...range })) } : {}),
      ...(sheet.hiddenColumns ? { hiddenColumns: sheet.hiddenColumns.map(range => ({ ...range })) } : {}),
      ...(sheet.rowHeightSource ? { rowHeightSource: sheet.rowHeightSource.rows instanceof PackedXlsxRowHeights
        ? { ...sheet.rowHeightSource, rows: sheet.rowHeightSource.rows.clone() } : structuredClone(sheet.rowHeightSource) } : {}),
      ...(sheet.sharedFormulas ? { sharedFormulas: structuredClone(sheet.sharedFormulas) } : {}),
      ...(sheet.merges ? { merges: sheet.merges.map(range => ({ ...range })) } : {}),
      ...(sheet.arrayFormulas ? { arrayFormulas: sheet.arrayFormulas.map(range => ({ ...range })) } : {}),
      ...(worksheetStyles?.[index].tables ? { tables: worksheetStyles[index].tables } : {}),
      ...(sheet.hyperlinks ? { hyperlinks: sheet.hyperlinks.map(link => ({ ...link })) } : {}),
      ...(sheet.autoFilter ? { autoFilter: structuredClone(sheet.autoFilter) } : {}),
      ...(sheet.autoFilterRows ? { autoFilterRows: { ...sheet.autoFilterRows } } : {}),
      ...(worksheetStyles?.[index].conditionalRules ? { conditionalRules: worksheetStyles[index].conditionalRules } : {}),
      ...(sheet.columnWidthSource ? { columnWidthSource: { ...sheet.columnWidthSource,
        ...(sheet.columnWidthSource.font ? { font: copyFont(sheet.columnWidthSource.font) } : {}) } } : {}),
      ...(sheet.cellStyles ? { cellStyles: { ...sheet.cellStyles, formats: copyFormats(sheet.cellStyles.formats),
        columns: sheet.cellStyles.columns.map(range => ({ ...range })) } } : {}),
      rows: sheet.rows.map(row => ({ ...row, cells: row.cells === emptyPreviewCells ? emptyPreviewCells : row.cells.map(copyCell) })) }))
  };
  registerWorkbookFormulas(clone);
  return clone;
}

const rangeBytes = 70;
const filterBytes = (filter: ParsedAutoFilter) => rangeBytes + (filter.columns?.size ?? 0) * 40;

function workbookBytes(workbook: ParsedWorkbook, limit: number): number {
  let bytes = 256;
  // The fixed cost alone can rule out a large workbook before reading cells or styles.
  for (const sheet of workbook.sheets) {
    bytes += sheet.rows.length * 80;
    if (sheet.merges) bytes += 48 + sheet.merges.length * rangeBytes;
    if (bytes > limit) return bytes;
    for (const row of sheet.rows) {
      bytes += row.cells.length * 192;
      if (bytes > limit) return bytes;
    }
  }
  bytes += (workbook.sheets.find(sheet => sheet.numberFormatPalette)?.numberFormatPalette?.length ?? 0) * 24;
  for (const name of workbook.definedNames ?? []) bytes += 160 + (name.name.length + name.formula.length + (name.sheet?.length ?? 0)) * 2;
  const formats = new Set<readonly ParsedCellStyle[]>();
  const richTexts = new Set<ParsedRichText>();
  const conditionalStyles = new Set<ParsedConditionalStyle>();
  const conditionalRanges = new Set<readonly ParsedMerge[]>();
  for (const sheet of workbook.sheets) {
    bytes += 256 + sheet.name.length * 2;
    bytes += (sheet.columnWidths?.length ?? 0) * 8 + (sheet.columnWidthSource?.ranges.length ?? 0) * 32;
    bytes += ((sheet.hiddenRows?.length ?? 0) + (sheet.hiddenColumns?.length ?? 0)) * 48;
    const heights = sheet.rowHeightSource?.rows;
    if (heights) bytes += 80 + (heights instanceof PackedXlsxRowHeights ? heights.byteLength : heights.size * 64);
    if (sheet.sharedFormulas) for (const group of Object.values(sheet.sharedFormulas)) bytes += 96 + group.formula.length * 2;
    bytes += (sheet.arrayFormulas?.length ?? 0) * 64;
    for (const link of sheet.hyperlinks ?? []) {
      bytes += 96 + ((link.href ?? link.location ?? '').length + (link.tooltip?.length ?? 0) + (link.display?.length ?? 0)) * 2;
      if (bytes > limit) return bytes;
    }
    for (const table of sheet.tables ?? []) {
      bytes += 128 + table.name.length * 2 + table.columns.reduce((size, name) => size + 24 + name.length * 2, 0);
      if (table.autoFilter) bytes += filterBytes(table.autoFilter);
      if (table.style) for (const { appearance } of Object.values(table.style.elements)) {
        bytes += 64;
        conditionalStyles.add(appearance);
      }
    }
    if (sheet.autoFilter) bytes += filterBytes(sheet.autoFilter);
    for (const rule of sheet.conditionalRules ?? []) {
      bytes += 160 + (JSON.stringify(rule.condition).length + (rule.activeFormula?.length ?? 0)) * 2;
      if (bytes > limit) return bytes;
      conditionalRanges.add(rule.ranges);
      if (rule.style) conditionalStyles.add(rule.style);
    }
    if (sheet.cellStyles) {
      formats.add(sheet.cellStyles.formats);
      bytes += sheet.cellStyles.columns.length * 32;
    }
    for (const row of sheet.rows) {
      for (const cell of row.cells) {
        const refLength = cell instanceof WorksheetValueCell ? 0 : cell.ref.length;
        const number = cell instanceof WorksheetValueCell ? cell.numericValue : undefined;
        const valueBytes = number === undefined ? cell.value.length * 2
          : Number.isInteger(number) && number >= -0x40000000 && number < 0x40000000 ? 0 : 16;
        bytes += (refLength + (cell.formula?.length ?? 0)) * 2 + valueBytes;
        if (bytes > limit) return bytes;
        if (cell.richText) richTexts.add(cell.richText);
      }
    }
  }
  for (const styles of formats) bytes += JSON.stringify(styles).length * 2;
  for (const style of conditionalStyles) bytes += 80 + JSON.stringify(style).length * 2;
  for (const ranges of conditionalRanges) bytes += 48 + ranges.length * rangeBytes;
  for (const text of richTexts) {
    bytes += 64;
    for (const run of text.runs) bytes += 128 + run.text.length * 2;
  }
  for (const font of workbook.fonts ?? []) bytes += 512 + JSON.stringify(font).length * 2;
  for (const warning of workbook.warnings) bytes += 32 + warning.length * 2;
  return bytes;
}

export async function loadPreviewWorkbook(source: PreviewSource, context: PreviewLoadContext,
  progress?: { csvRows(sheet: ParsedSheet): void; worksheet: WorksheetProgress; worksheetRows?: WorksheetProgress }): Promise<ParsedWorkbook> {
  const format = (context.route?.sourceFormat ?? context.descriptor.extension)?.trim().replace(/^\./, '').toLowerCase();
  if (format === 'csv') return readCsvWorkbook(source, context, progress?.csvRows);
  const parse = (input: PreviewSource) => readXlsxWorkbook(input, context, {
    onSheet: progress?.worksheet, onRows: progress?.worksheetRows
  });
  // Hashing Blob or ranged inputs would require materializing the whole package.
  if (typeof source === 'string' || source instanceof Blob || context.zipEntries ||
      context.descriptor.sensitive || context.descriptor.password !== undefined) return parse(source);
  const bytes = await snapshotPreviewBytes(source, context.signal);
  if (!bytes) return parse(source);
  // Web Crypto copies the entire archive before hashing it.
  const key = bytes.byteLength <= MAX_WORKBOOK_DIGEST_BYTES
    ? await previewContentKey(bytes, 'xlsx-preview-v20', context.signal) : undefined;
  const cached = previewModelCache.get<ParsedWorkbook>(key);
  if (cached) return cached;
  const workbook = await parse(bytes);
  context.signal?.throwIfAborted();
  if (key) {
    const accountedBytes = workbookBytes(workbook, previewModelCache.maxEntryBytes);
    previewModelCache.put(key, workbook, { bytes: accountedBytes, clone: clonePreviewWorkbook });
  }
  return workbook;
}
