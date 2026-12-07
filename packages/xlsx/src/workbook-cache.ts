import { estimatePreviewModelBytes, previewContentKey, previewModelCache, snapshotPreviewBytes, type PreviewFontReference, type PreviewLoadContext, type PreviewSource, type ZipEntry } from '@filens/core';
import { readXlsxWorkbook, readCsvWorkbook, worksheetPivotStyles, type WorksheetProgress } from './parser';
import { orderedWorksheetRows } from './cell-index';
import { validatedWorksheetMerges } from './row-range-index';
import { packedWorksheetMerges, sheetWithoutPackedMerges } from './packed-worksheet-merges';
import { externalWorkbookCache, registerWorkbookFormulas, wasCalculatedWithClock } from './cell-value';
import type { ParsedCell, ParsedCellStyle, ParsedPhoneticStyle, ParsedRichText, ParsedSheet, ParsedWorkbook } from './types';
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
  const formats = new Map<readonly ParsedCellStyle[], readonly ParsedCellStyle[]>();
  const copyFormats = (source: readonly ParsedCellStyle[]) => {
    let copy = formats.get(source);
    if (!copy) {
      copy = structuredClone(source);
      for (let index = 0; index < copy.length; index++) {
        const font = source[index].font;
        if (font) copy[index].font = copyFont(font);
      }
      formats.set(source, copy);
    }
    return copy;
  };
  const richTexts = new Map<ParsedRichText, ParsedRichText>();
  const copyPhoneticStyle = (style: ParsedPhoneticStyle): ParsedPhoneticStyle =>
    ({ ...style, ...(style.font ? { font: copyFont(style.font) } : {}) });
  const copyRichText = (text: ParsedRichText) => {
    let copy = richTexts.get(text);
    if (!copy) {
      copy = { ...text, runs: text.runs.map(run => ({ ...run, ...(run.font ? { font: copyFont(run.font) } : {}) })) };
      const guide = text.phoneticGuide;
      if (guide) copy.phoneticGuide = { runs: guide.runs.map(run => ({ ...run })),
        ...(guide.style ? { style: copyPhoneticStyle(guide.style) } : {}) };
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
  const worksheetStyles = workbook.sheets.some(sheet => sheet.conditionalRules || sheet.tables || sheet.pivotStyles)
    ? structuredClone(workbook.sheets.map(({ conditionalRules, tables, pivotStyles }) => ({ conditionalRules, tables, pivotStyles }))) : undefined;
  const clone: ParsedWorkbook = {
    warnings: workbook.warnings.slice(),
    ...(workbook.hasCellImages ? { hasCellImages: true } : {}),
    ...(workbook.sourceSheetNames ? { sourceSheetNames: workbook.sourceSheetNames.slice() } : {}),
    ...(workbook.activeSheetIndex !== undefined ? { activeSheetIndex: workbook.activeSheetIndex } : {}),
    ...(workbook.definedNames ? { definedNames: workbook.definedNames.map(name => ({ ...name })) } : {}),
    ...(workbook.fonts ? { fonts: workbook.fonts.map(copyFont) } : {}),
    sheets: workbook.sheets.map((sheet, index) => ({ ...sheetWithoutPackedMerges(sheet),
      ...(sheet.topLeft ? { topLeft: { ...sheet.topLeft } } : {}),
      ...(sheet.selection ? { selection: structuredClone(sheet.selection) } : {}),
      ...(sheet.phoneticStyle ? { phoneticStyle: copyPhoneticStyle(sheet.phoneticStyle) } : {}),
      ...(sheet.phoneticColumns ? { phoneticColumns: sheet.phoneticColumns.map(range => ({ ...range })) } : {}),
      ...(sheet.hiddenRows ? { hiddenRows: sheet.hiddenRows.map(range => ({ ...range })) } : {}),
      ...(sheet.hiddenColumns ? { hiddenColumns: sheet.hiddenColumns.map(range => ({ ...range })) } : {}),
      ...(sheet.rowHeightSource ? { rowHeightSource: sheet.rowHeightSource.rows instanceof PackedXlsxRowHeights
        ? { ...sheet.rowHeightSource, rows: sheet.rowHeightSource.rows.clone() } : structuredClone(sheet.rowHeightSource) } : {}),
      ...(sheet.sharedFormulas ? { sharedFormulas: structuredClone(sheet.sharedFormulas) } : {}),
      ...(sheet.arrayFormulas ? { arrayFormulas: sheet.arrayFormulas.map(range => ({ ...range })) } : {}),
      ...(sheet.pivotTables ? { pivotTables: structuredClone(sheet.pivotTables) } : {}),
      ...(worksheetStyles?.[index].pivotStyles ? { pivotStyles: worksheetStyles[index].pivotStyles } : {}),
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
  for (const [index, sheet] of workbook.sheets.entries()) {
    const copy = clone.sheets[index];
    if (orderedWorksheetRows.has(sheet.rows)) orderedWorksheetRows.add(copy.rows);
    const packed = packedWorksheetMerges.get(sheet);
    if (packed) packed.attach(copy);
    else if (sheet.merges) {
      copy.merges = sheet.merges.map(range => ({ ...range }));
      if (validatedWorksheetMerges.has(sheet.merges)) validatedWorksheetMerges.add(copy.merges);
    }
  }
  registerWorkbookFormulas(clone, externalWorkbookCache(workbook));
  return clone;
}

const rangeBytes = 70;

function workbookBytes(workbook: ParsedWorkbook, limit: number): number {
  let bytes = 256;
  const external = externalWorkbookCache(workbook);
  const sheets = external ? [...workbook.sheets, ...external.sheets.values()] : workbook.sheets;
  // The fixed cost alone can rule out a large workbook before reading cells or styles.
  for (const sheet of sheets) {
    bytes += sheet.rows.length * 80;
    const mergeCount = packedWorksheetMerges.get(sheet)?.length ?? sheet.merges?.length;
    if (mergeCount) bytes += 48 + mergeCount * rangeBytes;
    if (bytes > limit) return bytes;
    for (const row of sheet.rows) {
      bytes += row.cells.length * 192;
      if (bytes > limit) return bytes;
    }
  }
  // Account for shared metadata once and stop walking it when the budget is used.
  const { sheets: _, ...header } = workbook;
  const metadata: unknown[] = [header, external?.names];
  for (const source of sheets) {
    const { rows, merges, rowHeightSource, ...sheet } = sheetWithoutPackedMerges(source);
    metadata.push(sheet);
    if (rowHeightSource?.rows instanceof PackedXlsxRowHeights) {
      bytes += 80 + rowHeightSource.rows.byteLength;
    } else if (rowHeightSource) metadata.push(rowHeightSource);
  }
  bytes += estimatePreviewModelBytes(metadata, limit - bytes);
  if (bytes > limit) return bytes;

  const richTexts = new Set<ParsedRichText>();
  for (const sheet of sheets) {
    for (const row of sheet.rows) {
      for (const cell of row.cells) {
        const refLength = cell instanceof WorksheetValueCell ? 0 : cell.ref.length;
        const number = cell instanceof WorksheetValueCell ? cell.numericValue : undefined;
        const valueBytes = number === undefined ? cell.value.length * 2
          : Number.isInteger(number) && number >= -0x40000000 && number < 0x40000000 ? 0 : 16;
        bytes += (refLength + (cell.formula?.length ?? 0)) * 2 + valueBytes;
        if (cell.image) bytes += 64 + 2 * (cell.image.part.length + (cell.image.alt?.length ?? 0));
        const richText = cell.richText;
        if (richText && !richTexts.has(richText)) {
          richTexts.add(richText);
          bytes += 64 + (richText.phonetic?.length ?? 0) * 2;
          for (const run of richText.runs) bytes += 128 + run.text.length * 2;
          if (richText.phoneticGuide) {
            bytes += 160;
            for (const run of richText.phoneticGuide.runs) bytes += 64 + run.text.length * 2;
          }
        }
        if (bytes > limit) return bytes;
      }
    }
  }
  return bytes;
}

export async function loadPreviewWorkbook(source: PreviewSource, context: PreviewLoadContext,
  progress?: { csvRows(sheet: ParsedSheet): void; worksheet: WorksheetProgress; worksheetRows?: WorksheetProgress;
    imageEntries?: (zip: ReadonlyMap<string, ZipEntry>) => void }): Promise<ParsedWorkbook> {
  const format = (context.route?.sourceFormat ?? context.descriptor.extension)?.trim().replace(/^\./, '').toLowerCase();
  if (format === 'csv') return readCsvWorkbook(source, context, progress?.csvRows);
  const parse = (input: PreviewSource) => readXlsxWorkbook(input, context, {
    onSheet: progress?.worksheet, onRows: progress?.worksheetRows, onImageEntries: progress?.imageEntries
  });
  // Hashing Blob or ranged inputs would require materializing the whole package.
  if (typeof source === 'string' || source instanceof Blob || context.zipEntries ||
      context.descriptor.sensitive || context.descriptor.password !== undefined) return parse(source);
  const bytes = await snapshotPreviewBytes(source, context.signal);
  if (!bytes) return parse(source);
  // Web Crypto copies the entire archive before hashing it.
  const key = bytes.byteLength <= MAX_WORKBOOK_DIGEST_BYTES
    ? await previewContentKey(bytes, 'xlsx-preview-v21', context.signal) : undefined;
  const cached = previewModelCache.get<ParsedWorkbook>(key);
  if (cached) return cached;
  const workbook = await parse(bytes);
  context.signal?.throwIfAborted();
  // Pending PivotTable styles still depend on this workbook's open ZIP source.
  if (key && !workbook.sheets.some(sheet => worksheetPivotStyles.has(sheet))) {
    const accountedBytes = workbookBytes(workbook, previewModelCache.maxEntryBytes);
    previewModelCache.put(key, workbook, { bytes: accountedBytes, clone: clonePreviewWorkbook });
  }
  return workbook;
}
