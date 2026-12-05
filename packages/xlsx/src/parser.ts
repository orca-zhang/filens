import type { XMLParser, X2jOptions } from 'fast-xml-parser';
import { createPreviewTextDecoder, openZipArchive, type PreviewFontReference, type ZipEntry, type PreviewLoadContext, type PreviewSource } from '@filens/core';
import type { ParsedArrayFormula, ParsedAutoFilter, ParsedCell, ParsedCellStyle, ParsedColumnStyle, ParsedColumnWidthSource, ParsedConditionalStyle, ParsedDefinedName, ParsedMerge, ParsedRichText, ParsedRichTextRun, ParsedRow, ParsedRowHeight, ParsedSheet, ParsedTableRange, ParsedTrackRange, ParsedWorkbook } from './types';
import { readSimpleRows, readSimpleWorksheet, type DeferredSharedStringCell, type WorksheetBatchState } from './simple-worksheet';
import { orderedWorksheetRows } from './cell-index';
import { xlsxColumnWidths } from './xlsx-column-widths';
import { packRowHeights, xlsxRowHeight } from './xlsx-row-heights';
import { colorReader, createCellStyleReader, readDifferentialStyle, readFontReference, readIndexedColors, styleListElements,
  type ReadStyleList } from './style-appearance';
import { conditionalFormatExtensionUri, createBaseConditionalRules, createExtendedConditionalRules,
  readConditionalRules, rightToLeftConditionalRules, type ConditionalRuleBatches } from './conditional-rules';
import { columnStyleLookup } from './column-styles';
import { decodePlainSpreadsheetXmlText, decodePlainXmlText, decodeSpreadsheetText, readLocalPath, readPath, toArray } from './xml-values';
import { decodeTableColumn } from './structured-references';
import { registerWorkbookFormulas, type ExternalWorkbookCache } from './cell-value';
import { collectExternalWorkbookReferences, FormulaError, FormulaReader, formulaMayUseRegex, formulaName, MAX_FORMULA_LENGTH, type ReferenceValue } from './formula-reader';
import { prepareFormulaRegex } from './formula-regex';
import { readSharedFormulaId, SharedFormulaReader } from './shared-formulas';
import { appendPhonetics, createRichTextReader, finishRichTextRuns, readTextValue, type PhoneticText } from './rich-text';
export { resolveCellValue } from './cell-value';
import { columnIndexToName, parseCellRef, parseSheetRange } from './columns';
import { appendTrack } from './visible-tracks';
import { indexedColor } from './indexed-colors';
import { CsvPreviewData, csvPreviewData } from './csv-preview-data';
import { copyCellText, createWorksheetCell, createWorksheetTextStore, emptyPreviewCells } from './worksheet-cell';
import { appendInternalLinkBatch, appendWorksheetLinks, resolveWorksheetLinks, type WorksheetLinkRecord } from './worksheet-links';
import { readTableStyle, readTableStyles } from './table-styles';

const XML_BATCH_CHARS = 512 * 1024;
const xmlPrefix = String.raw`(?:[^ \t\r\n<>"'=:/!?]+:)?`;
const xmlTagAttributes = String.raw`(?=[ \t\r\n/>])(?:[^<>"']|"[^"<]*"|'[^'<]*')*`;
const xmlTagTail = xmlTagAttributes + '>';
const namespaceAlias = /[ \t\r\n]xmlns:[^ \t\r\n<>"'=:/]+\s*=\s*(['"])(?:http:\/\/(?:schemas\.openxmlformats\.org\/spreadsheetml\/2006|purl\.oclc\.org\/ooxml\/spreadsheetml)\/main|[^&'"]*&[^'"]*)\1/;
const rowPath = ['worksheet', 'sheetData', 'row'];
const sharedStringPath = ['sst', 'si'];
const mergeGroupPath = ['worksheet', 'mergeCells'];
const mergeCellPath = [...mergeGroupPath, 'mergeCell'];
const hyperlinkPath = ['worksheet', 'hyperlinks', 'hyperlink'];
const conditionalGroupPath = ['worksheet', 'conditionalFormatting'];
const extendedConditionalGroupPath = ['worksheet', 'extLst', 'ext', 'conditionalFormattings', 'conditionalFormatting'];
const xmlOptions = {
  ignoreAttributes: false,
  attributeNamePrefix: '',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  // This parser also gates XML numeric character references behind htmlEntities.
  htmlEntities: true,
  processEntities: {
    enabled: true,
    maxEntitySize: 10_000,
    maxExpansionDepth: 10,
    maxTotalExpansions: 100_000,
    maxExpandedLength: 100_000,
    maxEntityCount: 100,
    // Built-in character references produce less text than their source spelling.
    // The runtime supports appliesTo before its X2jOptions declaration does.
    appliesTo: 'external'
  }
} satisfies X2jOptions & { processEntities: { appliesTo: 'external' } };

const spreadsheetNamespaces = new Set([
  'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  'http://purl.oclc.org/ooxml/spreadsheetml/main'
]);
const packageRelationshipNamespace = 'http://schemas.openxmlformats.org/package/2006/relationships';
const extendedNumberFormatNamespace = 'http://schemas.microsoft.com/office/spreadsheetml/2015/02/main';
const workbookCompatibilityNamespace = 'http://schemas.microsoft.com/office/spreadsheetml/2024/workbookCompatibilityVersion';
const workbookCompatibilityUri = '{D14903EA-33C4-47F7-8F05-3474C54BE107}';
const legacyCharacterFormula = /\b(?:CHAR|CODE)\s*\(/i;
const officeRelationshipNamespaces = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships'
]);

interface WorkbookXmlParsers {
  parser: XMLParser;
  worksheetMetadataParser: XMLParser;
  namespacedParser: XMLParser;
  validateXml(xml: string): boolean;
}

let parserPromise: Promise<WorkbookXmlParsers> | undefined;
function loadXmlParsers() {
  return parserPromise ??= import('fast-xml-parser').then(({ XMLParser, XMLValidator }) => {
    const namespaces: (ReadonlyMap<string, string> | undefined)[] = [];
    let legacyUnqualified = false;
    let relationshipPart = false;
    return {
      parser: new XMLParser(xmlOptions),
      worksheetMetadataParser: new XMLParser({ ...xmlOptions, stopNodes: ['worksheet.sheetData'] }),
      validateXml: xml => XMLValidator.validate(xml) === true,
      namespacedParser: new XMLParser({
        ...xmlOptions,
        jPath: false,
        updateTag(tag, path, attrs) {
          if (typeof path === 'string' || tag.startsWith('?')) return tag;
          const depth = path.getDepth();
          if (!depth) return tag;
          namespaces.length = depth - 1;
          const inherited = namespaces.at(-1);
          let bindings: Map<string, string> | undefined;
          for (const key in attrs) {
            if (key === 'xmlns' || key.startsWith('xmlns:')) {
              (bindings ??= new Map(inherited)).set(key.slice(6), attrs[key]);
            }
          }
          const scope = bindings ?? inherited;
          namespaces.push(scope);
          const separator = tag.indexOf(':');
          const namespace = scope?.get(separator < 0 ? '' : tag.slice(0, separator));
          const local = tag.slice(separator + 1);
          if (local === 'version' && namespace === workbookCompatibilityNamespace) return ':workbookCompatibilityVersion';
          if (depth === 1) {
            legacyUnqualified = separator < 0 && namespace === undefined;
            relationshipPart = local === 'Relationships' && namespace === packageRelationshipNamespace;
          }
          const ownNamespace = namespace === undefined ? legacyUnqualified
            : relationshipPart ? namespace === packageRelationshipNamespace : spreadsheetNamespaces.has(namespace);
          if (ownNamespace && (local === 'sheet' || local === 'hyperlink' || local === 'externalReference') && scope) {
            const conventional = scope.get('r');
            if (conventional !== undefined && !officeRelationshipNamespaces.has(conventional)) delete attrs['r:id'];
            for (const key in attrs) {
              if (!key.endsWith(':id')) continue;
              const uri = scope.get(key.slice(0, -3));
              if (uri && officeRelationshipNamespaces.has(uri)) attrs['r:id'] = attrs[key];
            }
          }
          if (ownNamespace && local === 'numFmt' && scope) {
            for (const key in attrs) {
              if (key.endsWith(':formatCode16') && scope.get(key.slice(0, key.indexOf(':'))) === extendedNumberFormatNamespace) {
                attrs.formatCode16 = attrs[key];
                break;
              }
            }
          }
          // Keep extension elements distinct from primary elements with the same local name.
          if (separator < 0) {
            return ownNamespace ? tag : ':' + tag;
          }
          if (!namespace || !ownNamespace) return tag;
          // Renames run after the XML parser has checked the original property name.
          return local in Object.prototype || local === 'prototype' ? tag : local;
        }
      })
    };
  });
}

function parseWorkbookPart(xml: string, { parser, namespacedParser }: WorkbookXmlParsers): Record<string, unknown> {
  return (xml.includes('xmlns:') ? namespacedParser : parser).parse(xml) as Record<string, unknown>;
}

interface WorkbookSheetRef {
  name: string;
  sheetId: string;
  relationshipId: string;
  hidden: boolean;
}

interface RelationshipRef {
  id: string;
  target: string;
  type?: string;
  external?: boolean;
}

export function loadXlsxWorkbook(source: PreviewSource, context?: PreviewLoadContext): Promise<ParsedWorkbook> {
  return readXlsxWorkbook(source, context);
}

export type WorksheetProgress = (sheet: ParsedSheet, sourceIndex: number) => void;

export async function readXlsxWorkbook(source: PreviewSource, context?: PreviewLoadContext,
  preview?: { onSheet?: WorksheetProgress; onRows?: WorksheetProgress }): Promise<ParsedWorkbook> {
  checkAborted(context?.signal);
  const format = normalizeFormat(context?.route?.sourceFormat ?? context?.descriptor.extension);
  if (format === 'csv') {
    return loadCsvWorkbook(source, context);
  }

  const zip = context?.zipEntries ?? await openZipArchive(
    typeof source === 'string' || source instanceof Blob ? source
      : ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source),
    { signal: context?.signal, sensitive: context?.descriptor.sensitive || context?.descriptor.password !== undefined });
  checkAborted(context?.signal);
  const warnings: string[] = [];
  const parsers = await loadXmlParsers();
  const { parser } = parsers;
  const application = zip.get('docProps/app.xml');
  const { workbook, sheets, definedNames, relationships, workbookStyles, macRomanText } =
    await readWorkbookParts(zip, parsers, warnings, preview ? undefined : application, context?.signal);
  const date1904 = ['1', 'true'].includes(String(readPath(workbook, ['workbook', 'workbookPr', 'date1904'])));
  const textCodePoints = toArray(readPath(workbook, ['workbook', 'extLst', 'ext'])).some(extension =>
    readPath(extension, ['uri']) === workbookCompatibilityUri && readPath(extension, [':workbookCompatibilityVersion', 'setVersion']) === '2');
  const readRichText = createRichTextReader(workbookStyles.theme, workbookStyles.color, workbookStyles.fonts);
  const sharedPath = resolveWorkbookTarget(relationships.find(rel => rel.type?.endsWith('/sharedStrings'))?.target ?? 'sharedStrings.xml');
  const sharedEntry = zip.get(sharedPath);
  const deferStrings = Boolean(sharedEntry && (preview?.onRows || preview?.onSheet));
  const stringBatches = readSharedStrings(sharedEntry, parsers, readRichText, context?.signal, deferStrings);
  const pendingInlineFonts: (() => void)[] = [];
  let sharedStrings: SharedStringTable = [], hasRichSharedStrings = false;
  let stringBatch: IteratorResult<SharedStringTable, SharedStringTable> | undefined;
  const registerInlineFonts = (commit: () => void) => {
    if (stringBatch?.done) commit();
    else pendingInlineFonts.push(commit);
  };
  const commitInlineFonts = () => {
    for (const commit of pendingInlineFonts) commit();
    pendingInlineFonts.length = 0;
  };
  const readStrings: ReadSharedStrings = async (through = Infinity) => {
    while (!stringBatch?.done && (stringBatch?.value.length ?? 0) <= through) stringBatch = await stringBatches.next();
    if (stringBatch?.done && stringBatch.value !== sharedStrings) {
      sharedStrings = stringBatch.value;
      hasRichSharedStrings = sharedStrings.some(value => typeof value !== 'string' && value.runs.length > 0);
      commitInlineFonts();
    }
    return stringBatch ?? { value: sharedStrings, done: false };
  };
  if (!deferStrings) await readStrings();
  const relationshipsById = new Map<string, RelationshipRef>();
  for (const relationship of relationships) {
    if (!relationshipsById.has(relationship.id)) relationshipsById.set(relationship.id, relationship);
  }
  const view = toArray(readPath(workbook, ['workbook', 'bookViews', 'workbookView']))[0];
  const activeTab = readPath(view, ['activeTab']);
  const savedIndex = typeof activeTab === 'string' && /^\d+$/.test(activeTab) ? Number(activeTab) : 0;
  const canOpen = (sheet?: WorkbookSheetRef) => {
    if (!sheet?.relationshipId || sheet.hidden) return false;
    const rel = relationshipsById.get(sheet.relationshipId);
    if (!rel || rel.external || (rel.type && !rel.type.endsWith('/worksheet'))) return false;
    const entry = zip.get(resolveWorkbookTarget(rel.target));
    return Boolean(entry && !entry.directory && entry.size !== 0);
  };
  const initialIndex = canOpen(sheets[savedIndex]) ? savedIndex : sheets.findIndex(canOpen);
  const worksheetOrder = [...sheets.entries()];
  if (preview && initialIndex > 0) worksheetOrder.unshift(worksheetOrder.splice(initialIndex, 1)[0]);
  const externalReferences = toArray(readPath(workbook, ['workbook', 'externalReferences', 'externalReference']));
  let referencedBooks = preview && externalReferences.length ? new Set<string>() : undefined;
  const euroToolReferences = new Set<string>();
  const needsExternalCache = () => externalReferences.length > 0 && referencedBooks?.size !== 0;
  let regexPreparation: Promise<void> | undefined;
  let regexPending = false;
  let needsCharacterProfile = false;
  const noteFormula = (formula: string) => {
    if ((referencedBooks || externalReferences.length && /\]\s*!\s*EUROCONVERT\s*\(/i.test(formula))
      && !collectExternalWorkbookReferences(formula, referencedBooks, euroToolReferences)) referencedBooks = undefined;
    if (preview && application && !needsCharacterProfile && legacyCharacterFormula.test(formula)) needsCharacterProfile = true;
    if (!regexPreparation && formulaMayUseRegex(formula)) {
      regexPending = true;
      regexPreparation = prepareFormulaRegex().then(loaded => {
        regexPending = false;
        if (!loaded) warnings.push('The XLSX regex engine is unavailable. Regex formulas may require saved results.');
      });
    }
  };
  for (const name of definedNames) noteFormula(name.formula);
  const waitForRegex = () => {
    const signal = context?.signal;
    if (!regexPreparation || !signal) return regexPreparation;
    checkAborted(signal);
    return new Promise<void>((resolve, reject) => {
      const abort = () => reject(new DOMException('Workbook preview aborted.', 'AbortError'));
      signal.addEventListener('abort', abort, { once: true });
      void regexPreparation!.then(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      });
    });
  };

  const parsedBySource: ParsedSheet[] = [];
  const part = (type: string) => {
    const rel = relationships.find(rel => !rel.external && rel.type?.endsWith('/' + type));
    return rel && zip.get(resolveWorkbookTarget(rel.target));
  };
  const metadataPart = part('sheetMetadata');
  const structures = metadataPart && part('rdRichValueStructure');
  const values = structures && part('rdRichValue');
  let metadata: Promise<WorkbookMetadata | undefined> | undefined;
  const loadMetadata = () => metadata ??= readWorkbookMetadata(metadataPart, Boolean(values), parsers, context?.signal);
  const richErrors = structures && values ? createRichErrorReader(loadMetadata,
    () => readRichErrorCodes(structures, values, parsers, context?.signal)) : undefined;
  let lastYield = 0, completed = 0;
  for (const [ordinal, [sourceIndex, sheet]] of worksheetOrder.entries()) {
    checkAborted(context?.signal);
    if (!sheet.relationshipId) continue;
    const relationship = relationshipsById.get(sheet.relationshipId);
    if (!relationship) {
      warnings.push(`Missing relationship for sheet ${sheet.name}.`);
      continue;
    }

    const sheetPath = resolveWorkbookTarget(relationship.target);
    let publishedRows = false;
    const onRows = preview?.onRows ? (partial: ParsedSheet) => {
      publishedRows = true;
      preview.onRows!(partial, sourceIndex);
    } : undefined;
    const parsed = await readWorksheetEntry(zip.get(sheetPath), {
      id: sheet.sheetId,
      name: sheet.name,
      sharedStrings,
      hasRichSharedStrings,
      pendingSharedStrings: stringBatch?.done ? undefined : readStrings,
      readRichText,
      styles: workbookStyles.styles,
      differentialStyles: workbookStyles.differentialStyles,
      color: workbookStyles.color,
      numberFormatPalette: workbookStyles.numberFormatPalette,
      columnWidthFont: workbookStyles.columnWidthFont,
      forPreview: Boolean(preview),
      storeFormula: preview ? createWorksheetTextStore() : undefined,
      storeCellText: preview ? createWorksheetTextStore() : undefined,
      rowHeightRecords: preview ? new Map() : undefined,
      date1904,
      textCodePoints,
      macRomanText,
      warnings,
      noteFormula,
      loadDynamicArrays: async () => (await loadMetadata())?.dynamicArrays,
      richErrors,
      loadRelationships: ids => readPartRelationships(zip, sheetPath, ids, parsers, context?.signal),
      loadTables: (ids, relationships) => readTableParts(zip, sheetPath, ids, relationships,
        parsers, workbookStyles.tableStyles, warnings, sheet.name, Boolean(preview), context?.signal)
    }, parsers, registerInlineFonts, context?.signal, onRows).catch(async error => {
      await stringBatches.return([]);
      throw error;
    });
    checkAborted(context?.signal);
    if (!parsed) {
      warnings.push(`Missing worksheet file for sheet ${sheet.name}.`);
      continue;
    }
    parsedBySource[sourceIndex] = parsed;
    completed++;
    if (preview?.onSheet && (sheets.length > 1 || publishedRows || needsCharacterProfile || regexPending || needsExternalCache())) {
      preview.onSheet(parsed, sourceIndex);
      if (ordinal + 1 < sheets.length && (completed === 1 || performance.now() - lastYield >= 16)) {
        await yieldWorksheetPreview();
        lastYield = performance.now();
      }
    }
  }

  if (stringBatch) await readStrings();
  else {
    // None of the streamed worksheets needed the table. Commit their inline fonts directly.
    commitInlineFonts();
  }
  const parsedSheets = parsedBySource.filter(Boolean);
  const activeSheetIndex = parsedSheets.indexOf(parsedBySource[initialIndex]);
  const parsed = {
    sheets: parsedSheets,
    ...(parsedSheets.length < sheets.length ? { sourceSheetNames: sheets.map(sheet => sheet.name) } : {}),
    warnings,
    fonts: workbookStyles.fonts,
    ...(activeSheetIndex > 0 ? { activeSheetIndex } : {}),
    ...(definedNames.length ? { definedNames } : {})
  };
  const [, external, previewMacRomanText] = await Promise.all([
    waitForRegex(),
    needsExternalCache()
      ? readExternalWorkbookCache(externalReferences, referencedBooks, euroToolReferences, relationshipsById, zip, parsers, date1904, context?.signal)
      : undefined,
    needsCharacterProfile ? readMacRomanText(application, parser, context?.signal) : undefined
  ]);
  checkAborted(context?.signal);
  if (previewMacRomanText) for (const sheet of parsedSheets) sheet.macRomanText = true;
  registerWorkbookFormulas(parsed, external);
  return parsed;
}

async function readWorkbookParts(zip: ReadonlyMap<string, ZipEntry>, parsers: WorkbookXmlParsers,
  warnings: string[], application?: ZipEntry, signal?: AbortSignal) {
  checkAborted(signal);
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const readRelatedParts = async () => {
    const path = 'xl/_rels/workbook.xml.rels';
    const relationships = await readRelationships(zip.get(path), parsers, controller.signal);
    if (!relationships) throw new Error(`Invalid XLSX file: missing ${path}.`);
    const [workbookStyles, macRomanText] = await Promise.all([
      readWorkbookStyles(zip, relationships, parsers, controller.signal),
      readMacRomanText(application, parsers.parser, controller.signal)
    ]);
    return { relationships, workbookStyles, macRomanText };
  };
  try {
    const [manifest, related] = await Promise.all([
      readWorkbookManifest(zip.get('xl/workbook.xml'), parsers, warnings, controller.signal),
      readRelatedParts()
    ]);
    return { ...manifest, ...related };
  } catch (error) {
    controller.abort(error);
    throw error;
  } finally { signal?.removeEventListener('abort', abort); }
}

function yieldWorksheetPreview(paint = false): Promise<void> {
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); port2.close(); resolve(); };
    const resume = () => port2.postMessage(null);
    if (!paint || typeof requestAnimationFrame !== 'function' || globalThis.document?.hidden) {
      resume();
      return;
    }
    // A tab can become hidden while waiting for its first paint.
    const frame = requestAnimationFrame(() => { clearTimeout(timeout); resume(); });
    const timeout = setTimeout(() => { cancelAnimationFrame(frame); resume(); }, 50);
  });
}

const CSV_READ_BYTES = 256 * 1024;

export function loadCsvWorkbook(source: PreviewSource, context?: PreviewLoadContext): Promise<ParsedWorkbook> {
  return readCsvWorkbook(source, context);
}

export async function readCsvWorkbook(source: PreviewSource, context?: PreviewLoadContext,
  onRows?: (sheet: ParsedSheet) => void): Promise<ParsedWorkbook> {
  const signal = context?.signal;
  checkAborted(signal);
  const preview = onRows ? new CsvPreviewData() : undefined;
  const csv = createCsvReader(preview);
  const header = new Uint8Array(4);
  let headerLength = 0, decoder: TextDecoder | undefined;
  let contentType = context?.descriptor.contentType;
  const useSourceType = (sourceType?: string | null) => {
    if (sourceType && !/charset\s*=/i.test(contentType ?? '')) contentType = sourceType;
  };
  const name = inferCsvSheetName(context?.descriptor.name);
  const currentSheet = (): ParsedSheet => {
    const sheet = { id: 'csv', name, rows: csv.rows, columnCount: csv.columnCount, rowCount: csv.rowCount };
    if (preview) csvPreviewData.set(sheet, preview);
    return sheet;
  };
  const writeBytes = (bytes: Uint8Array) => {
    checkAborted(signal);
    if (!decoder) {
      const count = Math.min(bytes.length, header.length - headerLength);
      header.set(bytes.subarray(0, count), headerLength);
      headerLength += count;
      if (headerLength < header.length) return;
      decoder = createPreviewTextDecoder(header, contentType);
      csv.write(decoder.decode(header, { stream: true }));
      bytes = bytes.subarray(count);
    }
    for (let start = 0; start < bytes.length; start += CSV_READ_BYTES) {
      csv.write(decoder.decode(bytes.subarray(start, start + CSV_READ_BYTES), { stream: true }));
    }
  };
  let reportedRows = 0;
  const writeChunk = (bytes: Uint8Array) => {
    writeBytes(bytes);
    if (onRows && csv.rowCount > reportedRows) {
      reportedRows = csv.rowCount;
      onRows(currentSheet());
    }
  };
  let buffered: Uint8Array | undefined;
  let batches: Iterable<[Uint8Array, boolean]> | undefined;
  if (typeof source === 'string') {
    const dataUrl = source.trimStart();
    if (dataUrl.slice(0, 5).toLowerCase() === 'data:') {
      const comma = dataUrl.indexOf(',');
      if (comma < 0) csv.write(source);
      else {
        const metadata = dataUrl.slice(5, comma);
        useSourceType(metadata);
        batches = readCsvDataUrl(dataUrl.slice(comma + 1), /;base64$/i.test(metadata));
      }
    } else {
      const response = await fetch(source, { signal });
      checkAborted(signal);
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw Object.assign(new Error(`Failed to load CSV source: ${response.status} ${response.statusText}`.trim()), {
          name: 'CsvSourceHttpError', status: response.status
        });
      }
      useSourceType(response.headers.get('content-type'));
      if (response.body?.getReader) await readCsvResponse(response.body, writeChunk, signal);
      else buffered = new Uint8Array(await response.arrayBuffer());
    }
  } else if (source instanceof Blob) {
    useSourceType(source.type);
    if (source.size <= CSV_READ_BYTES) writeBytes(new Uint8Array(await source.arrayBuffer()));
    else {
      for (let start = 0; start < source.size; start += CSV_READ_BYTES) {
        checkAborted(signal);
        writeChunk(new Uint8Array(await source.slice(start, start + CSV_READ_BYTES).arrayBuffer()));
      }
    }
  } else if (ArrayBuffer.isView(source)) {
    buffered = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  } else if (source instanceof ArrayBuffer) {
    buffered = new Uint8Array(source);
  } else {
    csv.write(String(source));
  }
  if (buffered && onRows && buffered.length > CSV_READ_BYTES) {
    // The caller can reuse its buffer as soon as the preview yields.
    batches = csvBufferChunks(typeof source === 'string' ? buffered : buffered.slice());
  } else if (buffered) writeBytes(buffered);
  if (batches) {
    let lastYield = performance.now();
    let incremental = false;
    for (const [bytes, more] of batches) {
      incremental ||= more;
      const hadRows = reportedRows > 0;
      if (onRows && incremental) writeChunk(bytes);
      else writeBytes(bytes);
      const firstBatch = !hadRows && reportedRows > 0;
      if (more && (firstBatch || ((onRows || signal) && performance.now() - lastYield >= 16))) {
        await yieldWorksheetPreview(firstBatch);
        checkAborted(signal);
        lastYield = performance.now();
      }
    }
  }
  checkAborted(signal);
  if (decoder) csv.write(decoder.decode());
  else if (headerLength) {
    const prefix = header.subarray(0, headerLength);
    csv.write(createPreviewTextDecoder(prefix, contentType).decode(prefix));
  }
  csv.finish();
  preview?.finishBlock();
  return { sheets: [currentSheet()], warnings: [] };
}

async function readCsvResponse(body: ReadableStream<Uint8Array>, write: (bytes: Uint8Array) => void, signal?: AbortSignal) {
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  let lastYield = signal ? performance.now() : 0;
  try {
    for (;;) {
      checkAborted(signal);
      const { value, done } = await reader.read();
      checkAborted(signal);
      if (done) break;
      write(value);
      if (signal && performance.now() - lastYield >= 16) {
        await new Promise(resolve => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

function* csvBufferChunks(bytes: Uint8Array): Generator<[Uint8Array, boolean]> {
  for (let start = 0; start < bytes.length; start += CSV_READ_BYTES) {
    const end = start + CSV_READ_BYTES;
    yield [bytes.subarray(start, end), end < bytes.length];
  }
}

function* readCsvDataUrl(payload: string, base64: boolean): Generator<[Uint8Array, boolean]> {
  const size = base64 ? Math.floor(CSV_READ_BYTES / 3) * 4 : CSV_READ_BYTES;
  let carry = '';
  for (let start = 0; start < payload.length;) {
    let end = Math.min(start + size, payload.length);
    const more = end < payload.length;
    if (more) {
      if (payload[end - 1] === '%') end--;
      else if (payload[end - 2] === '%') end -= 2;
      const last = payload.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end--;
    }
    const part = payload.slice(start, end);
    start = end;
    if (!base64) {
      yield [decodeCsvDataUrlText(part), more];
      continue;
    }
    const encoded = carry + decodeURIComponent(part).replace(/[\t\n\f\r ]/g, '');
    const padding = encoded.indexOf('=');
    // Hold the final quartet, including any padding, until all input is known.
    const complete = more ? (padding < 0 ? encoded.length : padding) & ~3 : encoded.length;
    carry = encoded.slice(complete);
    if (carry.length > 4) throw new DOMException('Invalid base64 data.', 'InvalidCharacterError');
    const decoded = atob(encoded.slice(0, complete));
    const bytes = new Uint8Array(decoded.length);
    for (let index = 0; index < decoded.length; index++) bytes[index] = decoded.charCodeAt(index);
    yield [bytes, more];
  }
}

function decodeCsvDataUrlText(payload: string): Uint8Array {
  const bytes = new TextEncoder().encode(payload);
  if (!payload.includes('%')) return bytes;
  let offset = 0;
  for (let index = 0; index < bytes.length; index++) {
    if (bytes[index] !== 37) bytes[offset++] = bytes[index];
    else {
      const hex = String.fromCharCode(bytes[index + 1], bytes[index + 2]);
      if (!/^[\da-f]{2}$/i.test(hex)) throw new URIError('URI malformed');
      bytes[offset++] = parseInt(hex, 16);
      index += 2;
    }
  }
  return bytes.subarray(0, offset);
}

function createCsvReader(preview?: CsvPreviewData) {
  const rows: ParsedRow[] = [];
  const columnNames: string[] = [];
  const parts: string[] = [];
  const fieldEnd = /[,\r\n]/g;
  const plainRecord = /[^\r\n]*(?:\r\n?|\n)/y;
  const row: string[] = [];
  let state: 'start' | 'unquoted' | 'quoted' | 'quote' = 'start';
  let first = true, skipLf = false, recordStarted = false;
  let rowCount = 0, columnCount = 0;

  const appendRow = (record: string[]) => {
    const row = ++rowCount;
    columnCount = Math.max(columnCount, record.length);
    if (preview) {
      preview.appendRow(record);
      return;
    }
    while (columnNames.length < record.length) columnNames.push(columnIndexToName(columnNames.length + 1));
    const suffix = String(row);
    const cells: ParsedCell[] = new Array(record.length);
    for (let column = 0; column < record.length; column++) {
      cells[column] = { ref: columnNames[column] + suffix, row, column: column + 1, value: record[column] };
    }
    rows.push({ index: row, cells });
  };
  return {
    rows,
    get rowCount() { return rowCount; },
    get columnCount() { return columnCount; },
    write(text: string) {
      if (!text.length) return;
      const plainChunk = !text.includes('"');
      let index = first && text[0] === '\uFEFF' ? 1 : 0;
      first = false;
      let start = index;
      while (index < text.length) {
        const char = text[index];
        if (skipLf) {
          skipLf = false;
          if (char === '\n') { start = ++index; continue; }
        }
        if (plainChunk && state === 'start' && !row.length && !parts.length) {
          plainRecord.lastIndex = index;
          if (plainRecord.test(text)) {
            const next = plainRecord.lastIndex;
            const crlf = text[next - 1] === '\n' && next - index > 1 && text[next - 2] === '\r';
            appendRow(text.slice(index, next - (crlf ? 2 : 1)).split(','));
            skipLf = text[next - 1] === '\r';
            start = index = next;
            continue;
          }
        }
        // A quote can close a field or begin an escape split across two reads.
        if (state === 'quote') {
          if (char === '"') {
            parts.push('"');
            state = 'quoted';
            start = ++index;
            continue;
          }
          state = 'unquoted';
        }
        if (state === 'quoted') {
          const quote = text.indexOf('"', index);
          if (quote < 0) break;
          if (quote > start) parts.push(text.slice(start, quote));
          state = 'quote';
          start = index = quote + 1;
          continue;
        }
        recordStarted = true;
        if (state === 'start' && char === '"') {
          state = 'quoted';
          start = ++index;
          continue;
        }
        if (char !== ',' && char !== '\r' && char !== '\n') {
          fieldEnd.lastIndex = index + 1;
          if (!fieldEnd.test(text)) {
            state = 'unquoted';
            break;
          }
          index = fieldEnd.lastIndex - 1;
        }
        const separator = text[index];
        const tail = text.slice(start, index);
        row.push(parts.length ? parts.join('') + tail : tail);
        parts.length = 0;
        state = 'start';
        start = ++index;
        if (separator !== ',') {
          appendRow(row);
          row.length = 0;
          recordStarted = false;
          skipLf = separator === '\r';
        }
      }
      if (start < text.length) parts.push(text.slice(start));
    },
    finish() {
      if (recordStarted || !rowCount) {
        row.push(parts.join(''));
        appendRow(row);
      }
    }
  };
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Workbook preview aborted.', 'AbortError');
}

function workbookZipChunks(file: ZipEntry | undefined, signal?: AbortSignal): AsyncIterable<Uint8Array> | undefined {
  return file?.chunks?.(signal, { temporary: true });
}

async function* workbookXmlBlocks(chunks: AsyncIterable<Uint8Array> | Iterable<string>, signal?: AbortSignal, blockSize = 128 * 1024) {
  const decoder = new TextDecoder();
  // Stored ZIP blocks can be much larger than the inflated chunks consumed by the XML readers.
  for await (const chunk of chunks) {
    for (let start = 0; start < chunk.length; start += blockSize) {
      checkAborted(signal);
      const end = start + blockSize;
      yield typeof chunk === 'string' ? chunk.slice(start, end) : decoder.decode(chunk.subarray(start, end), { stream: true });
    }
  }
  checkAborted(signal);
  yield decoder.decode();
}

async function readZipText(file: ZipEntry | undefined, signal?: AbortSignal): Promise<string | undefined> {
  checkAborted(signal);
  if (!file) return undefined;
  const text = await file.text(signal);
  checkAborted(signal);
  return text;
}

async function readMacRomanText(entry: ZipEntry | undefined, parser: XMLParser, signal?: AbortSignal): Promise<boolean> {
  if (!entry || entry.directory) return false;
  try {
    const source = await readZipText(entry, signal);
    const application = source && readLocalPath(parser.parse(source), ['Properties', 'Application']);
    return typeof application === 'string' && /^(?:Microsoft Macintosh Excel|Microsoft Excel for Mac)$/i.test(application.trim());
  } catch {
    checkAborted(signal);
    return false;
  }
}

const sharedStringOpening = new RegExp(String.raw`^[ \t\r\n]*(?:<\?xml[ \t\r\n][^?]*\?>[ \t\r\n]*)?<(${xmlPrefix}sst)${xmlTagTail}`);
const sharedStringClosing = new RegExp(String.raw`^[ \t\r\n]*</(${xmlPrefix}sst)[ \t\r\n]*>[ \t\r\n]*$`);
const sharedItemOpening = new RegExp(String.raw`^[ \t\r\n]*<(${xmlPrefix}si)${xmlTagTail}`);
const sharedItemClosing = new RegExp(String.raw`^[ \t\r\n]*</(${xmlPrefix}si)[ \t\r\n]*>`);
const sharedItemEnd = new RegExp(String.raw`</${xmlPrefix}si[ \t\r\n]*>`);
const sharedRichChildOpening = new RegExp(String.raw`^[ \t\r\n]*<(${xmlPrefix}(?:r|rPh|phoneticPr))${xmlTagTail}`);
const sharedRunEnd = xmlChildEnd('r', true);
const phoneticRunEnd = xmlChildEnd('rPh', true);
const phoneticPropertiesEnd = xmlChildEnd('phoneticPr', true);

interface StreamedRichSharedString {
  tag: string;
  opening: string;
  runs: ParsedRichTextRun[];
  styled: boolean;
  phonetics?: PhoneticText;
}

function sharedRichChildEnd(xml: string, offset: number): number | undefined {
  return sharedRunEnd(xml, offset) ?? phoneticRunEnd(xml, offset) ?? phoneticPropertiesEnd(xml, offset);
}

function plainSharedStringTags(prefix: string) {
  const qualified = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    start: new RegExp(String.raw`\s*<${qualified}si\s*>\s*<${qualified}t(?:\s+xml:space\s*=\s*(?:"(?:preserve|default)"|'(?:preserve|default)'))?\s*>`, 'y'),
    end: new RegExp(String.raw`</${qualified}t\s*>\s*</${qualified}si\s*>`, 'y')
  };
}

function readPlainSharedString(xml: string, offset: number, tags: ReturnType<typeof plainSharedStringTags>): string | undefined {
  tags.start.lastIndex = offset;
  if (!tags.start.test(xml)) return undefined;
  const begin = tags.start.lastIndex, end = xml.indexOf('<', begin);
  if (end < 0) return undefined;
  tags.end.lastIndex = end;
  if (!tags.end.test(xml)) return undefined;
  const text = xml.slice(begin, end);
  return /[\r>]/.test(text) ? undefined : decodePlainSpreadsheetXmlText(text);
}

function appendDirectSharedStrings(xml: string, values: SharedStringTable, tags: ReturnType<typeof plainSharedStringTags>,
  parse: (xml: string, validate?: boolean) => unknown, readRichText: ReturnType<typeof createRichTextReader>,
  childEnd: ReturnType<typeof xmlChildEnd>): boolean {
  const start = values.length;
  let complex: { index: number; xml: string }[] | undefined;
  let offset = 0;
  while (offset < xml.length) {
    const value = readPlainSharedString(xml, offset, tags);
    if (value !== undefined) {
      values.push(value);
      offset = tags.end.lastIndex;
    } else {
      const end = childEnd(xml, offset);
      if (end === undefined) break;
      (complex ??= []).push({ index: values.length, xml: xml.slice(offset, end) });
      values.push('');
      offset = end;
    }
  }
  if (offset === xml.length) {
    let items: unknown[] | undefined;
    if (complex && complex.length < values.length - start) {
      try {
        const document = parse(complex.map(item => item.xml).join(''), true);
        items = toArray(readPath(document, sharedStringPath));
      } catch { /* Retry the batch in its original context before publishing indices. */ }
    }
    if (!complex || items?.length === complex.length) {
      const parts = values.slice(start);
      // A one-string join can retain its original XML, so include a trailing character.
      parts.push('\n');
      const text = parts.join('');
      let begin = 0;
      for (let index = start; index < values.length; index++) {
        const end = begin + (values[index] as string).length;
        values[index] = text.slice(begin, end);
        begin = end;
      }
      if (complex && items) for (const [index, entry] of complex.entries()) values[entry.index] = readRichText(items[index]);
      return true;
    }
  }
  values.length = start;
  return false;
}

type SharedStringTable = (string | ParsedRichText)[];
type ReadSharedStrings = (through?: number) => Promise<IteratorResult<SharedStringTable, SharedStringTable>>;

async function* readSharedStrings(file: ZipEntry | undefined, parsers: WorkbookXmlParsers,
  readRichText: ReturnType<typeof createRichTextReader>,
  signal?: AbortSignal, exposePrefix = false): AsyncGenerator<SharedStringTable, SharedStringTable> {
  checkAborted(signal);
  if (!file) return [];
  const chunks = workbookZipChunks(file, signal);
  if (chunks) {
    // A late fallback must discard fonts found in the partial table as well as strings.
    const discardFonts = readRichText.checkpoint();
    const values = yield* readStreamedSharedStrings(chunks, parsers, readRichText, signal, exposePrefix);
    if (values) return values;
    discardFonts();
  }
  const xml = await readZipText(file, signal);
  if (xml === undefined) return [];
  if (!chunks && canBatchXml(xml)) {
    const discardFonts = readRichText.checkpoint();
    const values = yield* readStreamedSharedStrings(xmlTextBlocks(xml), parsers, readRichText, signal);
    if (values) return values;
    discardFonts();
  }
  return toArray(readPath(parseWorkbookPart(xml, parsers), sharedStringPath)).map(readRichText);
}

async function* readStreamedSharedStrings(chunks: AsyncIterable<Uint8Array> | Iterable<string>,
  { parser, namespacedParser }: WorkbookXmlParsers,
  readRichText: ReturnType<typeof createRichTextReader>, signal?: AbortSignal,
  exposePrefix = false): AsyncGenerator<SharedStringTable, SharedStringTable | undefined> {
  const childEnd = xmlChildEnd('si');
  let qualifiedChildEnd: ReturnType<typeof xmlChildEnd> | undefined;
  let directTags: ReturnType<typeof plainSharedStringTags>;
  let wideItem: StreamedRichSharedString | undefined;
  let bufferedChild: ReturnType<typeof bufferXmlChild>;
  const values: (string | ParsedRichText)[] = [];
  let pending = '', opening = '', closing = '', tag = '', rootHasAliases = false;
  let lastYield = signal ? performance.now() : 0;
  function appendChunk(text: string): void {
    if (!bufferedChild) pending += text;
    else {
      const completed = bufferedChild(text);
      if (completed !== undefined) {
        pending = completed;
        bufferedChild = undefined;
      }
    }
  }

  function readWideItem(item: StreamedRichSharedString, final: boolean): boolean {
    const end = xmlBatchEnd(pending, sharedRichChildEnd, true);
    if (end) {
      const batch = item.opening + pending.slice(0, end) + `</${item.tag}>`;
      // Local bindings can change how the original item selects its XML parser.
      if (namespaceDeclaration.test(batch)) return false;
      try {
        const xmlParser = rootHasAliases ? namespacedParser : parser;
        const entry = readPath(xmlParser.parse(opening + batch + closing), sharedStringPath);
        if (entry == null || Array.isArray(entry) || readPath(entry, ['t']) != null) return false;
        item.styled = readRichText.appendRuns(entry, item.runs) || item.styled;
        item.phonetics = appendPhonetics(entry, item.phonetics);
      } catch { return false; }
      pending = pending.slice(end);
    }
    const close = sharedItemClosing.exec(pending);
    if (close) {
      if (close[1] !== item.tag) return false;
      // Consumers must see one complete value at the original shared-string index.
      values.push(finishRichTextRuns(item.runs, item.styled, item.phonetics));
      pending = pending.slice(close[0].length);
      wideItem = undefined;
      return true;
    }
    if (!end && !final && pending.length >= XML_BATCH_CHARS) {
      const child = sharedRichChildOpening.exec(pending);
      if (!child || child[0].endsWith('/>')) return false;
      bufferedChild = bufferXmlChild(pending, child[1]);
      if (!bufferedChild) return false;
      pending = '';
      return true;
    }
    return end > 0 || (!final && pending.length < XML_BATCH_CHARS);
  }

  function readBatch(final: boolean): boolean {
    if (pending.includes('<!')) return false;
    if (!opening) {
      const root = sharedStringOpening.exec(pending);
      if (!root || root[0].endsWith('/>') || root[0].length > XML_BATCH_CHARS) return false;
      [opening, tag] = root;
      closing = `</${tag}>`;
      rootHasAliases = tag !== 'sst' || namespaceAlias.test(opening);
      const metadata = (rootHasAliases ? namespacedParser : parser).parse(opening + closing);
      if (readPath(metadata, ['sst']) === undefined || readPath(metadata, sharedStringPath) !== undefined) return false;
      directTags = plainSharedStringTags(tag.slice(0, -3));
      pending = pending.slice(opening.length);
    }
    if (pending.includes('<?')) return false;
    if (wideItem) {
      const read = readWideItem(wideItem, final);
      if (!read || wideItem) return read;
    }
    const namespaced = rootHasAliases || namespaceAlias.test(pending);
    const itemEnd = namespaced ? qualifiedChildEnd ??= xmlChildEnd('si', true) : childEnd;
    const offset = xmlBatchEnd(pending, itemEnd, true);
    if (offset > XML_BATCH_CHARS || (!offset && !final && pending.length >= XML_BATCH_CHARS)) {
      const item = sharedItemOpening.exec(pending);
      if (item && !item[0].endsWith('/>') && (namespaced || item[1] === 'si')) {
        const content = pending.slice(item[0].length);
        const first = sharedRichChildOpening.exec(content);
        if (first && (first[1] === 'r' || first[1].endsWith(':r'))) {
          wideItem = { tag: item[1], opening: item[0], runs: [], styled: false };
          pending = content;
          return readWideItem(wideItem, final);
        }
        if (!offset) {
          bufferedChild = bufferXmlChild(pending, item[1]);
          if (!bufferedChild) return false;
          pending = '';
          return true;
        }
      }
    }
    if (offset) {
      const batch = pending.slice(0, offset);
      const parse = (xml: string, validate = false) => namespaced ? namespacedParser.parse(opening + xml + closing, validate)
        : parser.parse('<sst>' + xml + '</sst>', validate);
      if ((namespaced && !rootHasAliases) || !appendDirectSharedStrings(batch, values, directTags, parse, readRichText, itemEnd)) {
        const document = parse(batch);
        for (const item of toArray(readPath(document, sharedStringPath))) values.push(readRichText(item));
      }
      pending = pending.slice(offset);
    }
    if (final) return sharedStringClosing.exec(pending)?.[1] === tag;
    return offset > 0 || pending.length < XML_BATCH_CHARS;
  }
  for await (const text of workbookXmlBlocks(chunks, signal)) {
    appendChunk(text);
    while (pending.length >= XML_BATCH_CHARS || (wideItem && sharedItemEnd.test(pending))) {
      const before = pending.length;
      if (!readBatch(false) || pending.length === before) return undefined;
      if (exposePrefix && !wideItem && !bufferedChild) yield values;
      if (signal && performance.now() - lastYield >= 16) {
        await new Promise(resolve => setTimeout(resolve, 0));
        checkAborted(signal);
        lastYield = performance.now();
      }
    }
    if (bufferedChild && signal && performance.now() - lastYield >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0));
      checkAborted(signal);
      lastYield = performance.now();
    }
  }
  return !bufferedChild && readBatch(true) && !wideItem ? values : undefined;
}

const simpleRelationshipRoot = /^<(?:(\w+):)?Relationships(?:\s+xmlns(?::(\w+))?="([^"]+)")?\s*>/;
const simpleRelationship = /\s*<(?:(\w+):)?Relationship\s+Id="([^"&<>\t\r\n]*)"\s+Type="([^"&<>\t\r\n]*)"\s+Target="([^"<\t\r\n]*)"(?:\s+TargetMode="([^"&<>\t\r\n]*)")?\s*\/>/y;

function appendSimpleRelationships(xml: string, body: string, relationships: RelationshipRef[], ids?: ReadonlySet<string>): boolean {
  const root = simpleRelationshipRoot.exec(xml);
  if (!root || root[1] !== root[2] || root[3] !== undefined && root[3] !== packageRelationshipNamespace) return false;
  const first = relationships.length;
  let offset = 0;
  while (offset < body.length) {
    simpleRelationship.lastIndex = offset;
    const record = simpleRelationship.exec(body);
    if (!record || record[1] !== root[1]) break;
    const [, , id, type, rawTarget, mode] = record;
    const target = decodePlainXmlText(rawTarget);
    if (target === undefined) break;
    if (id && target && (!ids || ids.has(id))) relationships.push({ id, type, target, external: mode === 'External' });
    offset = simpleRelationship.lastIndex;
  }
  if (!body.slice(offset).trim()) return true;
  relationships.length = first;
  return false;
}

async function readRelationships(entry: ZipEntry | undefined, parsers: WorkbookXmlParsers, signal?: AbortSignal,
  ids?: ReadonlySet<string>): Promise<RelationshipRef[] | undefined> {
  const relationships: RelationshipRef[] = [];
  const read = (xml: string, body?: string) => {
    // A namespace declaration inside a batch can affect parser selection for the entire part.
    if (body?.includes('xmlns:')) throw new Error('Read relationship namespace declarations together.');
    if (body !== undefined && appendSimpleRelationships(xml, body, relationships, ids)) return;
    const document = parseWorkbookPart(xml, parsers);
    for (const node of toArray(readPath(document, ['Relationships', 'Relationship']))) {
      const id = String(readPath(node, ['Id']) ?? '');
      if (!id || ids && !ids.has(id)) continue;
      const target = String(readPath(node, ['Target']) ?? '');
      if (target) relationships.push({ id, target, type: String(readPath(node, ['Type']) ?? ''),
        external: readPath(node, ['TargetMode']) === 'External' });
    }
  };
  const chunks = (entry?.size ?? 0) >= XML_BATCH_CHARS ? workbookZipChunks(entry, signal) : undefined;
  if (chunks && await batchWorkbookPart(chunks, parsers, 'Relationships', () => undefined, signal, read)) return relationships;
  relationships.length = 0;
  const xml = await readZipText(entry, signal);
  if (xml === undefined) return;
  read(xml);
  return relationships;
}

async function readExternalWorkbookCache(references: unknown[], referencedBooks: ReadonlySet<string> | undefined,
  euroToolReferences: ReadonlySet<string>, relationships: ReadonlyMap<string, RelationshipRef>,
  zip: ReadonlyMap<string, ZipEntry>, parsers: WorkbookXmlParsers, date1904: boolean, signal?: AbortSignal): Promise<ExternalWorkbookCache | undefined> {
  const sheets = new Map<string, ParsedSheet>();
  const names = new Map<string, ReferenceValue | string>();
  let euroToolBooks: Set<string> | undefined;
  const bookPath = ['externalLink', 'externalBook'], sheetPath = ['sheetDataSet', 'sheetData'];
  const readBook = (xml: string) => readPath(parsers.namespacedParser.parse(xml, true), bookPath);
  for (const [index, reference] of references.entries()) {
    const prefix = `[${index + 1}]`;
    if (referencedBooks && !referencedBooks.has(prefix)) continue;
    const id = readPath(reference, ['r:id']);
    const relationship = typeof id === 'string' ? relationships.get(id) : undefined;
    if (!relationship || relationship.external || !relationship.type?.endsWith('/externalLink')) continue;
    try {
      // The numbered reference identifies a package part. Its external URL is unnecessary for reading cached cells.
      const path = resolveWorkbookTarget(relationship.target);
      const part = zip.get(path);
      const chunks = (part?.size ?? 0) >= XML_BATCH_CHARS ? workbookZipChunks(part, signal) : undefined;
      const batched = new Map<number, ExternalSheetRows>();
      const reduced = chunks && await batchWorkbookPart(chunks, parsers, 'externalLink', (local, _tag, _opening, parents) => {
        if (local !== 'sheetData' || [bookPath[1], sheetPath[0]].some((name, index) => {
          const tag = parents[index + 1];
          return tag.slice(tag.indexOf(':') + 1) !== name;
        })) return;
        return xml => {
          const entry = readPath(readBook(xml), sheetPath);
          const ordinal = metadataIndex(readPath(entry, ['sheetId']));
          if (ordinal >= 0) batched.set(ordinal, readExternalSheetRows(entry, batched.get(ordinal)));
        };
      }, signal, undefined, bookPath.length + sheetPath.length);
      if (!reduced) batched.clear();
      const xml = reduced?.metadata ?? await readZipText(part, signal);
      if (!xml) continue;
      const book = readBook(xml);
      const libraryId = euroToolReferences.has(prefix) && readPath(book, ['r:id']);
      if (typeof libraryId === 'string' && libraryId) {
        const link = (await readPartRelationships(zip, path, new Set([libraryId]), parsers, signal)).get(libraryId);
        if (link?.external && link.type === 'http://schemas.microsoft.com/office/2006/relationships/xlExternalLinkPath/xlLibrary'
          && /^eurotool\.xlam?$/i.test(link.target)) (euroToolBooks ??= new Set()).add(prefix);
      }
      const labels = toArray(readPath(book, ['sheetNames', 'sheetName'])).map(entry => {
        const raw = readPath(entry, ['val']);
        const label = typeof raw === 'string' ? decodeSpreadsheetText(raw) : '';
        return label && !/[:\[\]]/.test(label) ? label : undefined;
      });
      const cached = new Map<string, ParsedSheet | null>();
      for (const entry of toArray(readPath(book, sheetPath))) {
        const ordinal = metadataIndex(readPath(entry, ['sheetId']));
        const label = labels[ordinal];
        if (!label) continue;
        const name = prefix + label, key = name.toLowerCase();
        if (cached.has(key)) { cached.set(key, null); continue; }
        const data = batched.get(ordinal) ?? readExternalSheetRows(entry);
        cached.set(key, !data.rows.length && xmlTrue(readPath(entry, ['refreshError'])) ? null : { id: name, name, ...data, date1904 });
      }
      for (const [key, sheet] of cached) if (sheet) sheets.set(key, sheet);
      for (const entry of toArray(readPath(book, ['definedNames', 'definedName']))) {
        const name = readPath(entry, ['name']), ordinal = readPath(entry, ['sheetId']);
        const scope = labels[metadataIndex(ordinal)];
        if (typeof name !== 'string' || name.length > 255 || !formulaName.test(name) || (ordinal !== undefined && !scope)) continue;
        const key = `${prefix}${scope ?? ''}!${name}`.toLowerCase();
        const formula = readPath(entry, ['refersTo']);
        names.set(key, names.has(key) ? '#NAME?' : readExternalName(formula, prefix, scope));
      }
    } catch { checkAborted(signal); }
  }
  return sheets.size || names.size || euroToolBooks ? { sheets, names, ...(euroToolBooks && { euroToolBooks }) } : undefined;
}

function readExternalName(formula: unknown, prefix: string, scope: string | undefined): ReferenceValue | string {
  if (typeof formula !== 'string' || !formula.trim() || formula.length > MAX_FORMULA_LENGTH) return '#NAME?';
  try {
    const ref = FormulaReader.plainReference(formula);
    if (ref) {
      const [area] = ref.areas, label = area.sheet ?? scope;
      return label ? { ...ref, areas: [{ ...area, sheet: prefix + label }] } : '#REF!';
    }
  } catch (error) {
    if (error instanceof FormulaError) return error.message;
  }
  return '#NAME?';
}

type ExternalSheetRows = Pick<ParsedSheet, 'rows' | 'rowCount' | 'columnCount'>;

function readExternalSheetRows(entry: unknown, data: ExternalSheetRows = { rows: [], rowCount: 0, columnCount: 0 }): ExternalSheetRows {
  const units: number[] = [];
  for (const cachedRow of toArray(readPath(entry, ['row']))) {
    const index = metadataIndex(readPath(cachedRow, ['r']));
    if (index < 1 || index > 1_048_576) continue;
    const cells: ParsedCell[] = [];
    for (const source of toArray(readPath(cachedRow, ['cell']))) {
      const ref = readPath(source, ['r']), raw = readPath(source, ['v']);
      if (raw === undefined || typeof ref !== 'string' || !/^[A-Z]{1,3}[1-9]\d*$/i.test(ref)) continue;
      const { row, column } = parseCellRef(ref);
      if (row !== index || column > 16_384) continue;
      let value = readTextValue(raw), valueType: ParsedCell['valueType'];
      const type = readPath(source, ['t']);
      if (type === 'str') {
        value = decodeSpreadsheetText(value);
        valueType = 'text';
      } else if (type === 'b' && /^(?:0|1|false|true)$/.test(value.trim())) {
        value = /^(?:1|true)$/.test(value.trim()) ? 'TRUE' : 'FALSE';
        valueType = 'boolean';
      } else if (type === 'e' && value.trim()) valueType = 'error';
      else if (type === 'd' && value.trim()) valueType = 'date';
      else if ((type === undefined || type === 'n') && value.trim() && Number.isFinite(Number(value))) valueType = undefined;
      else continue;
      cells.push(createWorksheetCell(undefined, row, column, value, valueType, true, undefined, undefined, undefined, units));
      data.columnCount = Math.max(data.columnCount, column);
    }
    if (cells.length) {
      data.rows.push({ index, cells });
      data.rowCount = Math.max(data.rowCount, index);
    }
  }
  return data;
}

const richErrorLabels = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#GETTING_DATA',
  '#SPILL!', '#CONNECT!', '#BLOCKED!', '#UNKNOWN!', '#FIELD!', '#CALC!', '#BUSY!', undefined, undefined,
  // External errors use a service-specific label, so retain the saved text.
  '#BUSY!', undefined, '#TIMEOUT!'];
const richErrorCell = new RegExp(String.raw`<${xmlPrefix}c(?=[ \t\r\n])(?=[^<>]*\s+vm\s*=)[^<>]*\s+t\s*=\s*(?:"e"|'e')`);
const richFutureRecord = new RegExp(
  String.raw`\s*<${xmlPrefix}bk>\s*<${xmlPrefix}extLst>\s*<${xmlPrefix}ext\s+uri=(?:"\{[a-fA-F\d-]+\}"|'\{[a-fA-F\d-]+\}')>`
  + String.raw`\s*<${xmlPrefix}rvb\s+i=(?:"(\d+)"|'(\d+)')\s*\/>\s*</${xmlPrefix}ext>\s*</${xmlPrefix}extLst>\s*</${xmlPrefix}bk>`, 'y');
const richValueRecord = new RegExp(String.raw`\s*<${xmlPrefix}bk>\s*<${xmlPrefix}rc\s+t=(?:"(\d+)"|'(\d+)')\s+v=(?:"(\d+)"|'(\d+)')\s*\/>\s*</${xmlPrefix}bk>`, 'y');

interface WorkbookMetadata {
  dynamicArrays?: ReadonlySet<number>;
  richValueIndices?: Uint8Array | Uint32Array;
}

function metadataIndex(value: unknown): number {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return -1;
  const index = Number(value);
  return Number.isSafeInteger(index) ? index : -1;
}

class MetadataValues {
  private bytes: Uint8Array | Uint32Array = new Uint8Array(64);
  length = 0;

  get(index: number): number {
    return index < this.length ? this.bytes[index] ?? 0 : 0;
  }

  push(value: number): void {
    const widen = value > 255 && this.bytes instanceof Uint8Array;
    if (widen || this.length === this.bytes.length) {
      const length = this.length === this.bytes.length ? this.length * 2 : this.bytes.length;
      const expanded = widen || this.bytes instanceof Uint32Array ? new Uint32Array(length) : new Uint8Array(length);
      expanded.set(this.bytes);
      this.bytes = expanded;
    }
    this.bytes[this.length++] = value;
  }

  view(): Uint8Array | Uint32Array {
    return this.bytes.subarray(0, this.length);
  }
}

function appendMetadataValues(xml: string, pattern: RegExp, values: MetadataValues, read: (record: RegExpExecArray) => number): boolean {
  const first = values.length;
  let offset = 0;
  while (offset < xml.length) {
    pattern.lastIndex = offset;
    const item = pattern.exec(xml);
    if (!item) {
      if (!xml.slice(offset).trim()) return true;
      values.length = first;
      return false;
    }
    values.push(read(item));
    offset = pattern.lastIndex;
  }
  return true;
}

function createRichErrorReader(loadMetadata: () => Promise<WorkbookMetadata | undefined>,
  loadCodes: () => ReturnType<typeof readRichErrorCodes>) {
  let ready = false, loading: Promise<void> | undefined;
  let indices: WorkbookMetadata['richValueIndices'], codes: Awaited<ReturnType<typeof readRichErrorCodes>>;
  return {
    prepare: (xml: string) => {
      if (!ready && richErrorCell.test(xml)) return loading ??= loadMetadata().then(async metadata => {
        indices = metadata?.richValueIndices;
        if (indices) codes = await loadCodes();
        ready = true;
      });
    },
    get(index: unknown) {
      if (!codes || !indices) return;
      const value = indices[metadataIndex(index) - 1];
      return richErrorLabels[codes[value - 1] - 1];
    }
  };
}

async function readRichRecords(entry: ZipEntry, root: string, child: string, parsers: WorkbookXmlParsers,
  records: number[] | MetadataValues, read: (record: unknown) => number, signal?: AbortSignal): Promise<void> {
  const append = (xml: string) => {
    const nodes = readLocalPath(parsers.parser.parse(xml, true), [root, child]);
    for (const node of toArray(nodes)) records.push(read(node));
  };
  const chunks = (entry.size ?? 0) >= XML_BATCH_CHARS ? workbookZipChunks(entry, signal) : undefined;
  if (chunks && await batchWorkbookPart(chunks, parsers, root, () => undefined, signal, append)) return;
  records.length = 0;
  const xml = await readZipText(entry, signal);
  if (xml) append(xml);
}

async function readRichErrorCodes(structures: ZipEntry, values: ZipEntry, parsers: WorkbookXmlParsers, signal?: AbortSignal) {
  try {
    const slots: number[] = [];
    await readRichRecords(structures, 'rvStructures', 's', parsers, slots, structure => {
      if (readLocalPath(structure, ['t']) !== '_error') return -1;
      return toArray(readLocalPath(structure, ['k'])).findIndex(key =>
        readLocalPath(key, ['n']) === 'errorType' && readLocalPath(key, ['t']) === 'i');
    }, signal);
    if (!slots.some(slot => slot >= 0)) return;
    const codes = new MetadataValues();
    await readRichRecords(values, 'rvData', 'rv', parsers, codes, record => {
      const slot = slots[metadataIndex(readLocalPath(record, ['s']))];
      const value = toArray(readLocalPath(record, ['v']))[slot];
      const code = metadataIndex(readTextValue(value).trim());
      return richErrorLabels[code] ? code + 1 : 0;
    }, signal);
    const view = codes.view();
    if (view.some(Boolean)) return view;
  } catch { checkAborted(signal); }
}

async function readWorkbookMetadata(entry: ZipEntry | undefined, readRichValues: boolean,
  parsers: WorkbookXmlParsers, signal?: AbortSignal): Promise<WorkbookMetadata | undefined> {
  if (!entry) return;
  const { parser } = parsers;
  try {
    const types: unknown[] = [];
    const futureValues = new MetadataValues(), valueIndices = new MetadataValues();
    // Keep the zero-based value index plus one so it can be resolved after a sheet actually encounters a rich error.
    const valueIndex = (index: number) => index >= 0 && index < 0xffffffff ? index + 1 : 0;
    const readTypes = (metadata: unknown) => {
      for (const type of toArray(readLocalPath(metadata, ['metadataTypes', 'metadataType']))) types.push(type);
    };
    const readFutureValues = (future: unknown) => {
      for (const block of toArray(readLocalPath(future, ['bk']))) {
        const extensions = toArray(readLocalPath(block, ['extLst', 'ext']));
        const rich = extensions.map(extension => readLocalPath(extension, ['rvb'])).find(value => value !== undefined);
        futureValues.push(valueIndex(metadataIndex(readLocalPath(rich, ['i']))));
      }
    };
    const readValueIndices = (metadata: unknown) => {
      const richType = types.findIndex(type => readLocalPath(type, ['name']) === 'XLRICHVALUE') + 1;
      for (const block of toArray(readLocalPath(metadata, ['valueMetadata', 'bk']))) {
        const record = toArray(readLocalPath(block, ['rc'])).find(record =>
          richType > 0 && metadataIndex(readLocalPath(record, ['t'])) === richType);
        valueIndices.push(futureValues.get(metadataIndex(readLocalPath(record, ['v']))));
      }
    };
    const readBatch = (read: (metadata: unknown) => void) => (xml: string) => read(readLocalPath(parser.parse(xml, true), ['metadata']));
    let readsRichFuture = false;
    const chunks = (entry.size ?? 0) >= XML_BATCH_CHARS ? workbookZipChunks(entry, signal) : undefined;
    const reduced = chunks && await batchWorkbookPart(chunks, parsers, 'metadata', (local, tag, opening) => {
      if (local === 'metadataTypes' && readRichValues) return readBatch(readTypes);
      if (local === 'valueMetadata') {
        const richType = types.findIndex(type => readLocalPath(type, ['name']) === 'XLRICHVALUE') + 1;
        if (!richType) return 'discard';
        return (xml, body) => {
          if (!appendMetadataValues(body, richValueRecord, valueIndices,
            match => Number(match[1] ?? match[2]) === richType ? futureValues.get(Number(match[3] ?? match[4])) : 0)) {
            readBatch(readValueIndices)(xml);
          }
        };
      }
      if (local === 'futureMetadata' && !opening.endsWith('/>')) {
        const header = parser.parse(opening + `</${tag}>`);
        if (readLocalPath(header, ['futureMetadata', 'name']) === 'XLRICHVALUE') {
          if (!readRichValues || readsRichFuture) return 'discard';
          readsRichFuture = true;
          return (xml, body) => {
            if (!appendMetadataValues(body, richFutureRecord, futureValues, match => valueIndex(Number(match[1] ?? match[2])))) {
              readBatch(metadata => readFutureValues(readLocalPath(metadata, ['futureMetadata'])))(xml);
            }
          };
        }
      }
    }, signal);
    const xml = reduced?.metadata ?? await readZipText(entry, signal);
    if (!xml) return undefined;
    const metadata = readLocalPath(parser.parse(xml, true), ['metadata']);
    const futures = toArray(readLocalPath(metadata, ['futureMetadata']));
    if (!reduced || !readRichValues) {
      types.length = futureValues.length = valueIndices.length = 0;
      readTypes(metadata);
      if (readRichValues) {
        readFutureValues(futures.find(group => readLocalPath(group, ['name']) === 'XLRICHVALUE'));
        readValueIndices(metadata);
      }
    }
    const future = futures.find(group => readLocalPath(group, ['name']) === 'XLDAPR');
    const dynamic = toArray(readLocalPath(future, ['bk'])).map(block =>
      toArray(readLocalPath(block, ['extLst', 'ext'])).some(extension =>
        xmlTrue(readLocalPath(extension, ['dynamicArrayProperties', 'fDynamic']))));
    const indexes = new Set<number>();
    for (const [index, block] of toArray(readLocalPath(metadata, ['cellMetadata', 'bk'])).entries()) {
      const found = toArray(readLocalPath(block, ['rc'])).some(record => {
        const type = Number(readLocalPath(record, ['t'])), value = Number(readLocalPath(record, ['v']));
        return readLocalPath(types[type - 1], ['name']) === 'XLDAPR' && dynamic[value];
      });
      // The worksheet cm and record t attributes are one-based. The future metadata v is zero-based.
      if (found) indexes.add(index + 1);
    }
    const richValueIndices = valueIndices.view();
    return { dynamicArrays: indexes, richValueIndices: richValueIndices.some(Boolean) ? richValueIndices : undefined };
  } catch {
    checkAborted(signal);
    return undefined;
  }
}

type WorksheetRelationships = ReadonlyMap<string, RelationshipRef | null>;

const tableOpening = new RegExp(String.raw`^(?:<\?xml[ \t\r\n][^<>]*\?>)?[ \t\r\n]*<(${xmlPrefix}table)${xmlTagTail}`);
const tableSiblingNames = new Set(['autoFilter']);

async function readTablePartText(part: ZipEntry, validateXml: WorkbookXmlParsers['validateXml'] | undefined,
  signal?: AbortSignal): Promise<string | undefined> {
  const chunks = validateXml && (part.size ?? 0) >= XML_BATCH_CHARS ? workbookZipChunks(part, signal) : undefined;
  if (!chunks) return readZipText(part, signal);
  const decoder = new TextDecoder(), metadata: string[] = [];
  let pending = '', passthrough = false, lastYield = performance.now();
  let readSiblings: ReturnType<typeof createMetadataSiblingReader> | undefined;
  function append(text: string, final = false) {
    if (passthrough) { metadata.push(text); return; }
    pending += text;
    if (pending.length < XML_BATCH_CHARS && !final) return;
    if (!readSiblings) {
      const root = tableOpening.exec(pending);
      if (root && !root[0].endsWith('/>')) {
        metadata.push(root[0]);
        readSiblings = createMetadataSiblingReader(root[1].slice(0, -'table'.length), tableSiblingNames, metadata, validateXml);
        pending = pending.slice(root[0].length);
      }
    }
    if (readSiblings) {
      pending = readSiblings(pending, final);
      if (pending.length < XML_BATCH_CHARS && !final) return;
    }
    metadata.push(pending);
    pending = '';
    passthrough = true;
  }
  for await (const chunk of chunks) {
    checkAborted(signal);
    append(decoder.decode(chunk, { stream: true }));
    if (signal && performance.now() - lastYield >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
  checkAborted(signal);
  append(decoder.decode(), true);
  return metadata.join('');
}

async function readPartRelationships(zip: ReadonlyMap<string, ZipEntry>, partPath: string, ids: ReadonlySet<string>, parsers: WorkbookXmlParsers,
  signal?: AbortSignal): Promise<WorksheetRelationships> {
  const split = partPath.lastIndexOf('/') + 1;
  const relsPath = `${partPath.slice(0, split)}_rels/${partPath.slice(split)}.rels`;
  const relationships = new Map<string, RelationshipRef | null>();
  try {
    for (const rel of await readRelationships(zip.get(relsPath), parsers, signal, ids) ?? []) {
      relationships.set(rel.id, relationships.has(rel.id) ? null : rel);
    }
  } catch { checkAborted(signal); }
  return relationships;
}

async function readTableParts(zip: ReadonlyMap<string, ZipEntry>, sheetPath: string, ids: readonly string[], relationships: WorksheetRelationships,
  parsers: WorkbookXmlParsers, styles: ReturnType<typeof readTableStyles>, warnings: string[],
  sheetName: string, preview: boolean, signal?: AbortSignal): Promise<ParsedTableRange[]> {
  const tables: ParsedTableRange[] = [];
  for (const id of new Set(ids)) {
    const relationship = relationships.get(id);
    const target = relationship?.target.replace(/\\/g, '/');
    const part = target && !relationship?.external && relationship?.type?.endsWith('/table')
      && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target) ? zip.get(resolveSheetTarget(sheetPath, target)) : undefined;
    let table: ParsedTableRange | undefined;
    try {
      const source = part && await readTablePartText(part, preview ? parsers.validateXml : undefined, signal);
      if (source) table = readTablePart(source, parsers.parser, styles);
    } catch { checkAborted(signal); }
    if (table) tables.push(table);
    else warnings.push(`Ignored invalid table part ${id} in sheet ${sheetName}.`);
  }
  return tables;
}

function resolveSheetTarget(sheetPath: string, target: string): string {
  const parts = target.startsWith('/') ? [] : sheetPath.split('/').slice(0, -1);
  for (const segment of target.split('/')) {
    if (segment === '..') parts.pop();
    else if (segment && segment !== '.') parts.push(segment);
  }
  return parts.join('/');
}

function readTablePart(xml: string, parser: XMLParser, styles: ReturnType<typeof readTableStyles>): ParsedTableRange | undefined {
  let table: unknown;
  try { table = readLocalPath(parser.parse(xml, true), ['table']); }
  catch { return undefined; }
  const name = String(readPath(table, ['displayName']) ?? readPath(table, ['name']) ?? '');
  const range = parseSheetRange(String(readPath(table, ['ref']) ?? ''));
  if (!range || !formulaName.test(name)) return undefined;
  const headerRows = Number(readPath(table, ['headerRowCount']) ?? 1);
  const totalRows = Number(readPath(table, ['totalsRowCount']) ?? 0);
  if (!Number.isSafeInteger(headerRows) || !Number.isSafeInteger(totalRows) || headerRows < 0 || totalRows < 0
    || headerRows + totalRows > range.lastRow - range.firstRow + 1) return undefined;
  const columns = toArray(readLocalPath(table, ['tableColumns', 'tableColumn']))
    .map(column => decodeTableColumn(String(readPath(column, ['name']) ?? '')));
  if (columns.length !== range.lastColumn - range.firstColumn + 1 || columns.some(column => !column)
    || new Set(columns.map(column => column.toLowerCase())).size !== columns.length) return undefined;
  const filter = readAutoFilter(table);
  const autoFilter = filter?.range;
  const showFilter = headerRows > 0 && autoFilter && autoFilter.firstRow === range.firstRow
    && autoFilter.lastRow <= range.lastRow - totalRows
    && autoFilter.firstColumn >= range.firstColumn && autoFilter.lastColumn <= range.lastColumn;
  const style = readTableStyle(readLocalPath(table, ['tableStyleInfo']), styles);
  return { name, ...range, headerRows, totalRows, columns, ...(showFilter ? { autoFilter } : {}),
    ...(filter?.activeRows ? { autoFilterRows: filter.activeRows } : {}), ...(style ? { style } : {}) };
}

function readAutoFilter(document: unknown): { range: ParsedAutoFilter; activeRows?: ParsedTrackRange } | undefined {
  const filter = readLocalPath(document, ['autoFilter']);
  const range = parseSheetRange(String(readPath(filter, ['ref']) ?? ''));
  if (!range) return;
  let columns: Map<number, 'active' | 'hidden'> | undefined, active = false;
  for (const entry of toArray(readLocalPath(filter, ['filterColumn']))) {
    const id = readPath(entry, ['colId']);
    if (typeof id !== 'string' || !/^\+?\d+$/.test(id)) continue;
    const column = range.firstColumn + Number(id);
    if (column > range.lastColumn) continue;
    const filtered = ['filters', 'customFilters', 'dynamicFilter', 'top10', 'colorFilter', 'iconFilter']
      .some(key => readLocalPath(entry, [key]) !== undefined);
    active ||= filtered;
    const hidden = xmlTrue(readPath(entry, ['hiddenButton'])) || xmlFalse(readPath(entry, ['showButton']));
    if (hidden || filtered && columns?.get(column) !== 'hidden') (columns ??= new Map()).set(column, hidden ? 'hidden' : 'active');
  }
  return { range: columns ? { ...range, columns } : range,
    ...(active && range.firstRow < range.lastRow ? { activeRows: { first: range.firstRow + 1, last: range.lastRow } } : {}) };
}

function readWorkbookSheets(workbook: Record<string, unknown>): WorkbookSheetRef[] {
  return toArray(readPath(workbook, ['workbook', 'sheets', 'sheet']))
    .map(sheet => {
      const state = readPath(sheet, ['state']);
      return {
        name: String(readPath(sheet, ['name']) ?? 'Sheet'),
        sheetId: String(readPath(sheet, ['sheetId']) ?? readPath(sheet, ['name']) ?? 'sheet'),
        relationshipId: String(readPath(sheet, ['r:id']) ?? ''),
        hidden: state === 'hidden' || state === 'veryHidden'
      };
    });
}

const simpleNameGroup = /^<workbook(?: xmlns="http:\/\/schemas\.openxmlformats\.org\/spreadsheetml\/2006\/main"(?: xmlns:r="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships")?)?><definedNames>/;
const simpleNameRecord = /[ \t\r\n]*<definedName[ \t\r\n]+name="([^"&<>\t\r\n]*)"(?:[ \t\r\n]+localSheetId="(\d+)")?[ \t\r\n]*>([^<&\r]*)<\/definedName>/y;

async function readWorkbookManifest(entry: ZipEntry | undefined, parsers: WorkbookXmlParsers, warnings: string[], signal?: AbortSignal) {
  const names: (ParsedDefinedName & { sheetIndex?: number })[] = [];
  const units: number[] = [];
  let lastFormula: string | undefined;
  let invalid = 0;
  const appendName = (name: unknown, ordinal: unknown, text: string, detached: boolean) => {
    const formula = text.trim();
    if (typeof name !== 'string' || name.length > 255 || !formulaName.test(name) || !formula || formula.length > MAX_FORMULA_LENGTH
      || (ordinal !== undefined && (typeof ordinal !== 'string' || !/^\d+$/.test(ordinal)))) {
      invalid++;
      return;
    }
    const label = detached ? copyCellText(name, units) : name;
    const expression = detached ? formula === lastFormula ? lastFormula : (lastFormula = copyCellText(formula, units)) : formula;
    names.push(ordinal === undefined ? { name: label, formula: expression } : { name: label, formula: expression, sheetIndex: Number(ordinal) });
  };
  const appendNames = (document: Record<string, unknown>, detached = false) => {
    for (const node of toArray(readPath(document, ['workbook', 'definedNames', 'definedName']))) {
      appendName(readPath(node, ['name']), readPath(node, ['localSheetId']), readTextValue(node), detached);
    }
  };
  const appendSimpleNames = (body: string) => {
    const initialLength = names.length, initialInvalid = invalid;
    let offset = 0;
    while (offset < body.length) {
      simpleNameRecord.lastIndex = offset;
      const match = simpleNameRecord.exec(body);
      if (!match) break;
      appendName(match[1], match[2], match[3], true);
      offset = simpleNameRecord.lastIndex;
    }
    if (!body.slice(offset).trim()) return true;
    names.length = initialLength;
    invalid = initialInvalid;
    return false;
  };
  const chunks = (entry?.size ?? 0) >= XML_BATCH_CHARS ? workbookZipChunks(entry, signal) : undefined;
  let nameGroups = 0, batchUsesPrefixes: boolean | undefined;
  const reduced = chunks && await batchWorkbookPart(chunks, parsers, 'workbook', local => {
    if (local !== 'definedNames') return;
    nameGroups++;
    return (xml, body) => {
      // Keep parser selection consistent across the entire manifest.
      if (body.includes('xmlns:')) throw new Error('Read workbook namespace declarations together.');
      batchUsesPrefixes = xml.includes('xmlns:');
      if (!simpleNameGroup.test(xml) || !appendSimpleNames(body)) appendNames(parseWorkbookPart(xml, parsers), true);
    };
  }, signal);

  let workbook: Record<string, unknown>;
  if (reduced && nameGroups <= 1 && (batchUsesPrefixes === undefined || batchUsesPrefixes === reduced.metadata.includes('xmlns:'))) {
    workbook = parseWorkbookPart(reduced.metadata, parsers);
  } else {
    names.length = 0;
    invalid = 0;
    const xml = await readZipText(entry, signal);
    if (xml === undefined) throw new Error('Invalid XLSX file: missing xl/workbook.xml.');
    workbook = parseWorkbookPart(xml, parsers);
    appendNames(workbook);
  }

  const sheets = readWorkbookSheets(workbook);
  const keys = new Map<string | undefined, Set<string>>();
  let duplicates = 0, kept = 0;
  for (const entry of names) {
    const { name, formula, sheetIndex } = entry;
    const sheet = sheetIndex === undefined ? undefined : sheets[sheetIndex]?.name;
    if (sheetIndex !== undefined && sheet === undefined) { invalid++; continue; }
    const scope = sheet?.toLowerCase(), key = name.toLowerCase();
    let seen = keys.get(scope);
    if (!seen) keys.set(scope, seen = new Set());
    if (seen.has(key)) duplicates++;
    else seen.add(key);
    names[kept++] = sheet === undefined ? entry : { name, formula, sheet };
  }
  names.length = kept;
  if (invalid) warnings.push(`Ignored ${invalid} invalid XLSX defined name entries.`);
  if (duplicates) warnings.push(`Found ${duplicates} duplicate XLSX defined name entries.`);
  return { workbook, sheets, definedNames: names };
}

async function readWorkbookStyles(zip: ReadonlyMap<string, ZipEntry>, relationships: RelationshipRef[], parsers: WorkbookXmlParsers, signal?: AbortSignal): Promise<{
  fonts: PreviewFontReference[]; styles: ParsedCellStyle[];
  differentialStyles: ParsedConditionalStyle[];
  tableStyles: ReturnType<typeof readTableStyles>;
  columnWidthFont?: Pick<ParsedColumnWidthSource, 'font' | 'fontSize'>;
  theme: unknown; color: ReturnType<typeof colorReader>; numberFormatPalette?: ParsedSheet['numberFormatPalette'];
}> {
  const stylePath = resolveWorkbookTarget(relationships.find(rel => rel.type?.endsWith('/styles'))?.target ?? 'styles.xml');
  const styleEntry = zip.get(stylePath);
  const themePath = resolveWorkbookTarget(relationships.find(rel => rel.type?.endsWith('/theme'))?.target ?? 'theme/theme1.xml');
  const readStyleXml = async () => {
    // A trailing indexed palette can affect any batch, so retain the separated batches until the metadata is ready.
    const chunks = workbookZipChunks(styleEntry, signal);
    const selectGroup = (local: string) => Object.prototype.hasOwnProperty.call(styleListElements, local) ? 'batch' : undefined;
    let batches = chunks && await batchWorkbookPart(chunks, parsers, 'styleSheet', selectGroup, signal);
    const xml = batches ? undefined : await readZipText(styleEntry, signal);
    if (!chunks && xml && canBatchXml(xml)) batches = await batchWorkbookPart([xml], parsers, 'styleSheet', selectGroup, signal);
    return { batches, xml };
  };
  const [{ batches, xml }, themeXml] = await Promise.all([readStyleXml(), readZipText(zip.get(themePath), signal)]);
  const theme = themeXml ? parsers.parser.parse(themeXml) : undefined;
  const styles = batches ? batches.parse(batches.metadata) : xml ? parseWorkbookPart(xml, parsers) : undefined;
  const styleSheet = readPath(styles, ['styleSheet']);
  const indexedColors = readIndexedColors(styleSheet);
  const color = colorReader(indexedColors, theme);
  if (!batches && !xml) return { fonts: [], styles: [], differentialStyles: [], tableStyles: readTableStyles(undefined, [], color), theme, color };
  const readList: ReadStyleList = async (group, read) => {
    const path = ['styleSheet', group, styleListElements[group]];
    const batch = batches && batches.groups.get(group);
    if (!batches || !batch) return toArray(readPath(styles, path)).map(read);
    const result: ReturnType<typeof read>[] = [];
    let lastYield = performance.now();
    for (let index = 0; index < batch.entries.length; index++) {
      checkAborted(signal);
      const wrapped = batches.opening + batch.opening + batch.entries[index] + `</${batch.tag}>` + batches.closing;
      batch.entries[index] = '';
      for (const value of toArray(readPath(batches.parse(wrapped), path))) result.push(read(value, result.length));
      if (signal && performance.now() - lastYield >= 16) {
        await new Promise(resolve => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
    checkAborted(signal);
    return result;
  };
  const { fonts, columnWidthFont, read } = await createCellStyleReader(readList, color, theme);
  const cellFormats = await readList('cellXfs', read);
  const differentialStyles = await readList('dxfs', entry => readDifferentialStyle(entry, color));
  return {
    fonts,
    theme,
    color,
    ...(indexedColors.length ? { numberFormatPalette: Object.freeze(indexedColors.slice(0, 64)) } : {}),
    columnWidthFont,
    styles: cellFormats,
    differentialStyles,
    tableStyles: readTableStyles(styleSheet, differentialStyles, color)
  };
}

async function batchWorkbookPart(chunks: AsyncIterable<Uint8Array> | Iterable<string>,
  parsers: WorkbookXmlParsers, root: string,
  selectGroup: (local: string, tag: string, opening: string, parents: readonly string[]) =>
    'batch' | 'discard' | ((xml: string, body: string) => void) | undefined,
  signal?: AbortSignal, readRoot?: (xml: string, body: string) => void, depthOfGroup = 2) {
  type Section = { tag: string; opening: string; entries: string[] };
  const groups = new Map<string, Section>();
  const seen = new Set<string>();
  const metadata: string[] = [];
  const names: string[] = [];
  const ancestorOpenings = depthOfGroup > 2 ? [] as string[] : undefined;
  let rootTag = '', rootOpening = '', namespaced = false;
  let pending = '', cursor = 0, batchStart = 0, lastChild = 0;
  let group: Section | { tag: string; opening: string; depth: number; prefix?: string; suffix?: string;
    read?: (xml: string, body: string) => void } | undefined;
  let scanned = 0, lastYield = performance.now();
  const finishBatch = (end: number): boolean => {
    if (!group) return false;
    const batch = pending.slice(batchStart, end);
    if ('entries' in group) group.entries.push(batch);
    else {
      const xml = group.opening + batch + `</${group.tag}>`;
      if (group.read) {
        try { group.read((group.prefix ?? '') + xml + (group.suffix ?? ''), batch); }
        catch { return false; }
      } else if (!parsers.validateXml(xml)) return false;
    }
    batchStart = end;
    return true;
  };
  const finishChild = (end: number) => {
    if (group && end - batchStart > XML_BATCH_CHARS && lastChild > batchStart && !finishBatch(lastChild)) return false;
    lastChild = end;
    return true;
  };
  const scan = async () => {
    for (;;) {
      const at = pending.indexOf('<', cursor);
      if (at < 0) { cursor = pending.length; break; }
      cursor = at;
      const depth = names.length;
      let end: number;
      if (pending[at + 1] === '/') {
        end = pending.indexOf('>', at) + 1;
        if (!end) break;
        if (names.pop() !== pending.slice(at + 2, end - 1).trim()) return false;
        ancestorOpenings?.pop();
        const groupDepth = group && 'depth' in group ? group.depth : depthOfGroup;
        if (depth === groupDepth + 1 && !finishChild(end)) return false;
        if (depth === groupDepth && group) {
          if (!finishBatch(at)) return false;
          group = undefined;
        }
      } else if (pending[at + 1] === '?') {
        end = pending.indexOf('?>', at) + 2;
        if (end === 1) break;
        if (rootTag || !/^<\?xml[ \t\r\n]/.test(pending.slice(at, end))) return false;
      } else {
        if (pending[at + 1] === '!') return false;
        xmlOpeningAt.lastIndex = at;
        const opening = xmlOpeningAt.exec(pending);
        if (!opening) break;
        end = xmlOpeningAt.lastIndex;
        const selfClosing = pending[end - 2] === '/';
        const tag = opening[1], local = tag.slice(tag.indexOf(':') + 1);
        namespaced ||= opening[0].includes('xmlns:');
        if (depth === 0) {
          if (rootTag || local !== root) return false;
          rootTag = tag;
          rootOpening = opening[0];
          if (readRoot && !selfClosing) {
            metadata.push(pending.slice(batchStart, end));
            batchStart = lastChild = end;
            group = { tag, opening: opening[0], depth: 1, read: readRoot };
          }
        } else if (depth === depthOfGroup - 1 && !group) {
          const action = selectGroup(local, tag, opening[0], names);
          if (action === 'batch') {
            if (seen.has(local)) return false;
            seen.add(local);
          }
          if (action && !selfClosing) {
            metadata.push(pending.slice(batchStart, end));
            batchStart = lastChild = end;
            if (action === 'batch') {
              const section = { tag, opening: opening[0], entries: [] };
              group = section;
              groups.set(local, section);
            } else group = { tag, opening: opening[0], depth: depthOfGroup, read: action === 'discard' ? undefined : action,
              prefix: ancestorOpenings?.join('') ?? rootOpening,
              suffix: ancestorOpenings ? names.slice().reverse().map(name => `</${name}>`).join('') : `</${rootTag}>` };
          }
        } else if (selfClosing && depth === (group && 'depth' in group ? group.depth : depthOfGroup) && !finishChild(end)) return false;
        if (!selfClosing) {
          names.push(tag);
          ancestorOpenings?.push(opening[0]);
        }
      }
      cursor = end;
      if (signal && ++scanned % 4096 === 0 && performance.now() - lastYield >= 16) {
        await new Promise(resolve => setTimeout(resolve, 0));
        checkAborted(signal);
        lastYield = performance.now();
      }
    }
    if (!group) {
      metadata.push(pending.slice(batchStart, cursor));
      batchStart = cursor;
    }
    if (batchStart) {
      pending = pending.slice(batchStart);
      cursor -= batchStart;
      lastChild -= batchStart;
      batchStart = 0;
    }
    return true;
  };
  for await (const text of workbookXmlBlocks(chunks, signal, 64 * 1024)) {
    pending += text;
    if (!await scan()) return undefined;
  }
  if (!rootTag || names.length || pending.length) return undefined;
  const parser = namespaced ? parsers.namespacedParser : parsers.parser;
  return { opening: rootOpening, closing: `</${rootTag}>`, metadata: metadata.join(''), groups,
    parse: (source: string) => parser.parse(source) };
}

interface WorksheetOptions {
  id: string;
  name: string;
  sharedStrings: (string | ParsedRichText)[];
  hasRichSharedStrings: boolean;
  pendingSharedStrings?: ReadSharedStrings;
  forPreview: boolean;
  storeFormula?: (formula: string, column: number) => string;
  storeCellText?: (text: string, column: number) => string;
  rowHeightRecords?: Map<number, ParsedRowHeight>;
  readRichText: ReturnType<typeof createRichTextReader>;
  styles: ParsedCellStyle[];
  differentialStyles: ParsedConditionalStyle[];
  color: ReturnType<typeof colorReader>;
  numberFormatPalette?: ParsedSheet['numberFormatPalette'];
  columnWidthFont?: Pick<ParsedColumnWidthSource, 'font' | 'fontSize'>;
  date1904: boolean;
  textCodePoints: boolean;
  macRomanText?: boolean;
  warnings: string[];
  noteFormula(formula: string): void;
  loadDynamicArrays(): Promise<ReadonlySet<number> | undefined>;
  richErrors?: ReturnType<typeof createRichErrorReader>;
  loadRelationships(ids: ReadonlySet<string>): Promise<WorksheetRelationships>;
  loadTables(ids: readonly string[], relationships: WorksheetRelationships): Promise<ParsedTableRange[]>;
}

const worksheetOpening = new RegExp(`<(${xmlPrefix}worksheet)${xmlTagTail}`);
const sheetDataOpening = new RegExp(`<(${xmlPrefix}sheetData)${xmlTagTail}`);
const worksheetRowOpening = new RegExp(`^[ \\t\\r\\n]*<(${xmlPrefix}row)${xmlTagTail}`);
const worksheetRowClosing = new RegExp(`^[ \\t\\r\\n]*</(${xmlPrefix}row)[ \\t\\r\\n]*>`);
const worksheetRowEnd = new RegExp(`</${xmlPrefix}row[ \\t\\r\\n]*>`);
const worksheetCellOpening = new RegExp(`^[ \\t\\r\\n]*<(${xmlPrefix}c)${xmlTagTail}`);
const sheetDataClosing = new RegExp(`^[ \\t\\r\\n]*</(${xmlPrefix}sheetData)[ \\t\\r\\n]*>`);
const sheetDataEnd = new RegExp(`</${xmlPrefix}sheetData[ \\t\\r\\n]*>`);
const worksheetEnd = new RegExp(`</${xmlPrefix}worksheet[ \\t\\r\\n]*>[ \\t\\r\\n]*$`);
const lateWorksheetMetadata = new RegExp(`<${xmlPrefix}(?:sheetData|cols|sheetFormatPr)\\b`);
const inlineFormatting = new RegExp(`<${xmlPrefix}rPr\\b`);
const mergeGroupTags = new RegExp(`<(/?)${xmlPrefix}mergeCells${xmlTagTail}`, 'g');
const unusedWorksheetGroupTags = new RegExp(`<(/?)${xmlPrefix}(?:dataValidations|sparklineGroups)${xmlTagTail}`, 'g');
const worksheetHyperlinkTag = new RegExp(`<${xmlPrefix}hyperlinks\\b`);
const validationExtensionUri = '{cce6a557-97bc-4b89-adb6-d9c93caab3df}';
const sparklineExtensionUri = '{05c60535-1f16-4fd2-b633-f4f36f0b64e0}';
const unusedWorksheetExtensionUris = new Set([validationExtensionUri, sparklineExtensionUri]);
const beforeMerges = new Set(['sheetCalcPr', 'sheetProtection', 'protectedRanges', 'scenarios', 'autoFilter',
  'sortState', 'dataConsolidate', 'customSheetViews']);
const beforeConditionalRules = new Set(['phoneticPr']);
const beforeExtensions = new Set(['printOptions', 'pageMargins', 'pageSetup',
  'headerFooter', 'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags',
  'drawing', 'legacyDrawing', 'legacyDrawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts']);
const mergeTailOpening = new RegExp(String.raw`^[ \t\r\n]*<(${xmlPrefix}mergeCells)(?:[ \t\r\n]+count[ \t\r\n]*=[ \t\r\n]*(?:"[0-9]+"|'[0-9]+'))?[ \t\r\n]*>`);
const mergeTailClosing = new RegExp(String.raw`^[ \t\r\n]*</(${xmlPrefix}mergeCells)[ \t\r\n]*>`);
const conditionalGroupTags = new RegExp(`<(/?)${xmlPrefix}conditionalFormatting${xmlTagTail}`, 'g');
const conditionalTailOpening = new RegExp(`^[ \\t\\r\\n]*<(${xmlPrefix}conditionalFormatting)${xmlTagTail}`);
const conditionalTailClosing = new RegExp(`^[ \\t\\r\\n]*</(${xmlPrefix}conditionalFormatting)[ \\t\\r\\n]*>`);
const extensionListClosing = new RegExp(`^[ \\t\\r\\n]*</(${xmlPrefix}conditionalFormattings)[ \\t\\r\\n]*>`);
const unusedListClosing = new RegExp(`^[ \\t\\r\\n]*</(${xmlPrefix}(?:dataValidations|hyperlinks|sparklines))[ \\t\\r\\n]*>`);
const sparklineListOpening = new RegExp(`<(${xmlPrefix}sparklines)${xmlTagTail}`, 'y');
const filterListOpening = new RegExp(`<(${xmlPrefix}filters)${xmlTagTail}`, 'y');
const filterListClosing = new RegExp(`[ \\t\\r\\n]*</(${xmlPrefix}filters)[ \\t\\r\\n]*>`, 'y');
const filterValue = new RegExp(String.raw`[ \t\r\n]*<(${xmlPrefix}(?:filter|dateGroupItem))${xmlTagAttributes}(?:/>|>[ \t\r\n]*</\1[ \t\r\n]*>)`, 'y');
const namespaceDeclaration = /\bxmlns(?:[:\s=])/;
// Some writers declare x14 on every linked data bar. That binding cannot create a SpreadsheetML alias.
const baseRuleNamespaceDeclaration = /\bxmlns(?!:x14\s*=\s*(['"])http:\/\/schemas\.microsoft\.com\/office\/spreadsheetml\/2009\/9\/main\1)(?:[:\s=])/;
const xmlTagName = `${xmlPrefix}[^ \\t\\r\\n<>"'=:/!?]+`;
const worksheetSiblingOpening = new RegExp(`[ \\t\\r\\n]*<(${xmlTagName})${xmlTagTail}`, 'y');
const xmlOpeningAt = new RegExp(`<(${xmlTagName})${xmlTagTail}`, 'y');
const xmlClosingAt = new RegExp(`</${xmlTagName}[ \\t\\r\\n]*>`, 'y');
const conditionalRuleOpening = new RegExp(`[ \\t\\r\\n]*<(${xmlPrefix}cfRule)${xmlTagTail}`, 'y');
const mergeCellRef = new RegExp(String.raw`[ \t\r\n]*<(${xmlPrefix}mergeCell)[ \t\r\n]+ref[ \t\r\n]*=[ \t\r\n]*(?:"([^"<>&]*)"|'([^'<>&]*)')[ \t\r\n]*/>`, 'y');
const conditionalBatchAttribute = 'filensConditionalBatch';
const mergeBatchAttribute = 'filensMergeBatch';
// These spellings are accepted by the direct value reader but can differ under general XML parsing.
const ambiguousSimpleRows = /<v\s*>[^<]*\r|<(?:row|c)\b[^<>]*\b(?:c|v|f|is)\s*=/;

function* xmlTextBlocks(xml: string): Generator<string> {
  for (let offset = 0; offset < xml.length; offset += XML_BATCH_CHARS) yield xml.slice(offset, offset + XML_BATCH_CHARS);
}

function compactWorksheetColumns(header: string, sheetData: RegExpExecArray): string | undefined {
  if (sheetData.index < XML_BATCH_CHARS) return undefined;
  const prefix = sheetData[1].slice(0, -'sheetData'.length);
  const startTag = `<${prefix}cols>`, endTag = `</${prefix}cols>`;
  const opening = header.indexOf(startTag);
  if (opening < 0) return undefined;
  const start = opening + startTag.length;
  const end = header.indexOf(endTag, start);
  if (end - start < XML_BATCH_CHARS || header.slice(end + endTag.length, sheetData.index).trim()) return undefined;
  let offset = start;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const column = new RegExp(String.raw`[ \t\r\n]*<${escaped}col${xmlTagAttributes}/>`, 'y');
  column.lastIndex = start;
  while (column.test(header)) offset = column.lastIndex;
  if (offset > end || header.slice(offset, end).trim()) return undefined;
  // These complete column declarations were validated with the header. Keep the surrounding scope for the tail parse.
  return header.slice(0, start) + header.slice(end);
}

interface StreamedWorksheetRow {
  tag: string;
  opening: string;
  column: number;
  namespaced: boolean;
  cellEnd: ReturnType<typeof xmlChildEnd>;
  sheet?: ParsedSheet;
  formulas?: WorksheetBatchState['formulaEntries'];
}

async function readStreamedWorksheet(chunks: AsyncIterable<Uint8Array> | Iterable<string>, options: WorksheetOptions,
  parsers: WorkbookXmlParsers, signal?: AbortSignal,
  onRows?: (sheet: ParsedSheet) => void): Promise<ParsedSheet | undefined> {
  const { parser, namespacedParser } = parsers;
  const childEnd = xmlChildEnd('row');
  let qualifiedChildEnd: ReturnType<typeof xmlChildEnd> | undefined;
  let rows: ReturnType<typeof createWorksheetRows> | undefined;
  let columnStyles: ParsedColumnStyle[] = [], columnStyle: (column: number) => number;
  let headerMetadata: object | undefined;
  let compactHeader: string | undefined, columnLayout: ReturnType<typeof readWorksheetColumnLayout> | undefined;
  let headerParts: string[] | undefined = [];
  let header = '', pending = '', closed = false, simple = false, ambiguous = false, typedValues = false, general = false, styled = false;
  let wideRow: StreamedWorksheetRow | undefined;
  let bufferedChild: ReturnType<typeof bufferXmlChild>;
  const trailingXml: string[] = [];
  let mergeTail: ReturnType<typeof readWorksheetMergeTail> | undefined;
  let conditionalTail: ReturnType<typeof readWorksheetConditionalTail> | undefined;
  let extensionTail: ReturnType<typeof readWorksheetExtensionTail> | undefined;
  let invalidTail = false;
  let sheetDataTag = '', sheetDataClose = '', batchHeader = '', batchFooter = '', headerHasAliases = false;
  let removeRowPrefix: ((batch: string) => string | undefined) | undefined;
  let publishedRowCount = 0, nextRowUpdate = 1;
  let hideUnusedRows = false;
  let usedStrings: SharedStringTable | undefined;
  let lastYield = signal ? performance.now() : 0;

  async function resolveStrings(through: number): Promise<boolean> {
    if (!options.pendingSharedStrings) return true;
    if (through >= options.sharedStrings.length) {
      await loadSharedStrings(options, through);
      checkAborted(signal);
    }
    // The general shared-string parser can replace the prefix after seeing the table's tail.
    if (usedStrings && usedStrings !== options.sharedStrings) return false;
    if (through >= 0 && options.sharedStrings.length) usedStrings = options.sharedStrings;
    return true;
  }

  async function publishRows(snapshot: ParsedSheet, withRichText: boolean, sourceRows: number, emptyRows?: readonly ParsedTrackRange[]) {
    const first = publishedRowCount === 0;
    publishedRowCount = sourceRows;
    // Geometric snapshots keep the total number of copied row references linear.
    nextRowUpdate = publishedRowCount + Math.ceil(publishedRowCount / 4);
    columnLayout ??= readWorksheetColumnLayout(headerMetadata, options);
    const finish = await finishWorksheet(headerMetadata, headerMetadata, columnStyles, { ...options, warnings: [] }, withRichText, columnLayout);
    const partial = await finish(snapshot, emptyRows);
    checkAborted(signal);
    onRows!(partial);
    if (first) {
      await yieldWorksheetPreview();
      checkAborted(signal);
      lastYield = performance.now();
    }
  }

  async function publishDirectSharedRows(sheet: ParsedSheet, missing: DeferredSharedStringCell[], loader: ReadSharedStrings,
    formulaEntries: WorksheetBatchState['formulaEntries']): Promise<number> {
    const dependencies = new Array<number>(sheet.rows.length).fill(-1);
    for (const { rowOffset, index } of missing) dependencies[rowOffset] = Math.max(dependencies[rowOffset], index);
    for (let i = 1; i < dependencies.length; i++) dependencies[i] = Math.max(dependencies[i - 1], dependencies[i]);
    let resolved = 0, nextFormula = 0, nextHidden = 0;
    const prefix = createWorksheetRows({ ...options, noteFormula() {} }, columnStyle, hideUnusedRows);
    await previewSharedStringPrefixes(dependencies, loader, async (start, end, strings) => {
      for (; resolved < missing.length && missing[resolved].rowOffset < end; resolved++) {
        const { cell, index } = missing[resolved];
        setTextCell(cell, strings[index]);
        usedStrings = strings;
      }
      const ready = sheet.rows.slice(start, end);
      if (orderedWorksheetRows.has(sheet.rows)) orderedWorksheetRows.add(ready);
      const first = ready[0].index, last = ready[ready.length - 1].index;
      const hiddenRows: ParsedTrackRange[] = [];
      for (let range: ParsedTrackRange | undefined; (range = sheet.hiddenRows?.[nextHidden]) && range.first <= last; nextHidden++) {
        if (range.last >= first) hiddenRows.push({ first: Math.max(first, range.first), last: Math.min(last, range.last) });
        if (range.last > last) break;
      }
      const heights = sheet.rowHeightSource && new Map<number, ParsedRowHeight>();
      let columnCount = 0;
      for (const row of ready) {
        for (const cell of row.cells) columnCount = Math.max(columnCount, cell.column);
        const height = sheet.rowHeightSource?.rows.get(row.index);
        if (height) heights!.set(row.index, height);
      }
      const formulaStart = nextFormula;
      while (formulaEntries?.[nextFormula] && formulaEntries[nextFormula].rowOffset < end) nextFormula++;
      prefix.append({ ...sheet, rows: ready, rowCount: last, columnCount, hiddenRows,
        rowHeightSource: heights && { rows: heights } }, formulaEntries?.slice(formulaStart, nextFormula));
      await publishRows(prefix.snapshot(), true, prefix.count, prefix.emptyRows);
    });
    return resolved;
  }

  function readRowEntries(batch: string, namespaced: boolean): unknown[] | undefined {
    try {
      const document = namespaced ? namespacedParser.parse(batchHeader + batch + batchFooter)
        : parser.parse('<worksheet><sheetData>' + batch + '</sheetData></worksheet>');
      return toArray(readPath(document, rowPath));
    } catch { return undefined; }
  }

  function readInlineItems(entries: NonNullable<WorksheetBatchState['inlineEntries']>) {
    const indices = options.forPreview ? new Map<string, number>() : undefined;
    const fragments: string[] = [];
    // Streamed direct fragments share one XML scope. Validate each distinct spelling in source order.
    for (const { xml } of entries) {
      if (indices?.has(xml)) continue;
      indices?.set(xml, fragments.length);
      fragments.push(xml);
    }
    try {
      const xml = '<inlineCells>' + fragments.join('') + '</inlineCells>';
      const items = toArray(readPath(parser.parse(xml, true), ['inlineCells', 'is']));
      if (items.length === fragments.length) return { items, indices };
    } catch { /* Retry the batch in its original worksheet context. */ }
    return undefined;
  }

  function appendMetadata(text: string, final = false): boolean {
    if (conditionalTail) return conditionalTail.append(text, final);
    trailingXml.push(text);
    return true;
  }

  function appendTail(text: string, final = false): void {
    invalidTail ||= mergeTail ? !mergeTail.append(text, final) : !appendMetadata(text, final);
    if (mergeTail && final) invalidTail ||= !appendMetadata('', true);
    if (extensionTail && final) invalidTail ||= !extensionTail.append('', true);
  }

  function appendChunk(text: string): void {
    if (closed) appendTail(text);
    else if (bufferedChild) {
      const completed = bufferedChild(text);
      if (completed !== undefined) {
        pending = completed;
        bufferedChild = undefined;
      }
    } else pending += text;
  }

  async function appendRowsBatch(batch: string, namespaced: boolean, fragment?: StreamedWorksheetRow): Promise<boolean> {
    const target = rows!;
    const richErrors = options.richErrors?.prepare(batch);
    if (richErrors) await richErrors;
    let entries: unknown[] | undefined;
    const directXml = namespaced ? removeRowPrefix?.(batch) : simple ? batch : undefined;
    const formulas = directXml !== undefined && /<f\b/.test(directXml);
    const ambiguousBatch = directXml !== undefined && ambiguousSimpleRows.test(directXml);
    // Registration stays local until the entire batch has passed direct parsing.
    const batchState: WorksheetBatchState = {
      formulaEntries: formulas ? [] : undefined,
      sharedStrings: options.pendingSharedStrings ? { through: -1 } : undefined
    };
    const direct = directXml !== undefined && !(ambiguousBatch && (formulas || namespaced))
      ? readSimpleRows(directXml, { ...options, columnStyle }, target.lastRow, batchState, fragment) : undefined;
    const ambiguousValues = ambiguousBatch || batchState.ambiguousValues === true;
    const typedBatch = batchState.usesTypedValues === true || (direct !== undefined && /<is\b/.test(directXml!));
    const canAppend = direct && !(ambiguousValues && (namespaced || general || typedValues || formulas || typedBatch));
    const { formulaEntries, inlineEntries, sharedStrings: strings } = batchState;
    const inlineItems = canAppend && inlineEntries ? readInlineItems(inlineEntries) : undefined;
    const directSheet = canAppend && (!inlineEntries || inlineItems) ? direct : undefined;
    if (fragment && !directSheet) return false;
    let resolved = 0;
    if (directSheet) {
      ambiguous ||= ambiguousValues;
      typedValues ||= typedBatch;
      general ||= formulas || inlineItems !== undefined;
      // Once a worksheet needs general XML semantics, earlier ambiguous values must be reread.
      if (ambiguous && (typedValues || general)) return false;
      if (inlineEntries && inlineItems) {
        styled ||= inlineFormatting.test(batch);
        const { items, indices } = inlineItems;
        const decoded = indices && items.map(options.readRichText);
        for (const [index, { cell, xml }] of inlineEntries.entries()) {
          setTextCell(cell, indices ? decoded![indices.get(xml)!] : options.readRichText(items[index]));
        }
      }
    }
    if (!fragment && options.pendingSharedStrings && onRows && !target.count) {
      if (directSheet && strings && !ambiguousValues && !options.sharedStrings.length
        && directSheet.rows.every((row, index, ordered) => !index || row.index > ordered[index - 1].index)) {
        resolved = await publishDirectSharedRows(directSheet, strings.missing ?? [], options.pendingSharedStrings, formulaEntries);
      } else {
        entries = readRowEntries(batch, namespaced);
        if (entries?.length) await previewRowsBeforeSharedStrings(entries, columnStyle, options, hideUnusedRows,
          (sheet, sourceRows, emptyRows) => publishRows(sheet, true, sourceRows, emptyRows));
      }
    }
    if (directSheet) {
      if (strings && !await resolveStrings(strings.through)) return false;
      const missing = strings?.missing;
      if (missing) for (; resolved < missing.length; resolved++) {
        const { cell, index } = missing[resolved];
        setTextCell(cell, options.sharedStrings[index] ?? '');
      }
      if (fragment) {
        if (fragment.sheet) {
          if (!orderedWorksheetRows.has(directSheet.rows)) orderedWorksheetRows.delete(fragment.sheet.rows);
          const row = fragment.sheet.rows[0], next = directSheet.rows[0];
          if (row && next) {
            if (row.cells.length) for (const cell of next.cells) row.cells.push(cell);
            else row.cells = next.cells;
          }
          fragment.sheet.columnCount = Math.max(fragment.sheet.columnCount, directSheet.columnCount);
        } else fragment.sheet = directSheet;
        if (formulaEntries) (fragment.formulas ??= []).push(...formulaEntries);
      } else target.append(directSheet, formulaEntries);
    } else {
      if (ambiguous) return false;
      general = true;
      styled ||= inlineFormatting.test(batch);
      entries ??= readRowEntries(batch, namespaced);
      if (!entries) return false;
      if (options.pendingSharedStrings) {
        let through = -1;
        for (const entry of entries) through = lastSharedStringIndex(entry, through);
        if (!await resolveStrings(through)) return false;
      }
      target.read(entries);
    }
    return true;
  }

  async function readWideRow(row: StreamedWorksheetRow, final: boolean): Promise<boolean> {
    const end = xmlBatchEnd(pending, row.cellEnd, true);
    if (end) {
      const batch = row.opening + pending.slice(0, end) + `</${row.tag}>`;
      if (!await appendRowsBatch(batch, row.namespaced || namespaceAlias.test(batch), row)) return false;
      pending = pending.slice(end);
    }
    const closing = worksheetRowClosing.exec(pending);
    if (closing) {
      if (closing[1] !== row.tag) return false;
      if (!row.sheet && !await appendRowsBatch(row.opening + closing[0], row.namespaced, row)) return false;
      // Publish the row and register its formulas only after its closing tag.
      rows!.append(row.sheet!, row.formulas);
      pending = pending.slice(closing[0].length);
      wideRow = undefined;
      return true;
    }
    if (!end && !final && pending.length >= XML_BATCH_CHARS) {
      const cell = worksheetCellOpening.exec(pending);
      if (!cell || cell[0].endsWith('/>') || (!row.namespaced && cell[1] !== 'c')) return false;
      bufferedChild = bufferXmlChild(pending, cell[1]);
      if (!bufferedChild) return false;
      pending = '';
      return true;
    }
    return end > 0 || (!final && pending.length < XML_BATCH_CHARS);
  }

  async function readBatch(final: boolean): Promise<boolean> {
    if (pending.includes('<!')) return false;
    if (!rows) {
      const opening = sheetDataOpening.exec(pending);
      if (!opening) return false;
      const end = opening.index + opening[0].length;
      header = pending.slice(0, end);
      const root = worksheetOpening.exec(header);
      if (!root || root.index >= opening.index) return false;
      const rootTag = root[1];
      sheetDataTag = opening[1];
      closed = opening[0].endsWith('/>');
      sheetDataClose = closed ? '' : `</${sheetDataTag}>`;
      batchHeader = root[0] + opening[0];
      batchFooter = sheetDataClose + `</${rootTag}>`;
      headerHasAliases = rootTag !== 'worksheet' || sheetDataTag !== 'sheetData' || namespaceAlias.test(header);
      const xml = header + batchFooter;
      const document = worksheetMetadata(xml, headerHasAliases ? namespacedParser : parser);
      if (!document) return false;
      const worksheet = readPath(document, ['worksheet']) as { cols?: unknown };
      if (options.forPreview) {
        const rightToLeft = rightToLeftConditionalRules(worksheet);
        const metadataParser = headerHasAliases ? namespacedParser : parser;
        extensionTail = readWorksheetExtensionTail(root, metadataParser, options, rightToLeft, trailingXml, parsers);
        conditionalTail = readWorksheetConditionalTail(root, metadataParser, options, rightToLeft, trailingXml, extensionTail.append);
        mergeTail = readWorksheetMergeTail(root, parsers, headerHasAliases, trailingXml, appendMetadata);
      }
      columnStyles = options.styles.length ? readColumnStyles(document) : [];
      compactHeader = compactWorksheetColumns(header, opening);
      if (compactHeader) {
        columnLayout = readWorksheetColumnLayout(document, options);
        delete worksheet.cols;
      }
      if (onRows) headerMetadata = document;
      columnStyle = columnStyleLookup(columnStyles);
      hideUnusedRows = worksheetHidesUnusedRows(document);
      rows = createWorksheetRows(options, columnStyle, hideUnusedRows);
      simple = !closed && !headerHasAliases && Boolean(readSimpleWorksheet(xml, { ...options, columnStyle }));
      if (sheetDataTag !== 'sheetData' && !/\ssheetData\s*=/.test(root[0])) {
        const prefix = sheetDataTag.slice(0, -'sheetData'.length);
        const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const otherNamespace = new RegExp(String.raw`<(?!/?${escaped})|[ \t\r\n]xmlns(?=[:= \t\r\n])`);
        const prefixedTag = new RegExp(`(</?)${escaped}`, 'g');
        // The validated sheetData binds this prefix. A batch with other names or bindings needs the original scope.
        removeRowPrefix = batch => otherNamespace.test(batch) ? undefined : batch.replace(prefixedTag, '$1');
      }
      pending = pending.slice(end);
    }
    if (closed) return true;
    if (pending.includes('<?')) return false;
    if (wideRow) {
      const read = await readWideRow(wideRow, final);
      if (!read || wideRow) return read;
    }
    const namespaced = headerHasAliases || namespaceAlias.test(pending);
    const offset = xmlBatchEnd(pending, namespaced ? qualifiedChildEnd ??= xmlChildEnd('row', true) : childEnd, true);
    if (offset > XML_BATCH_CHARS || (!offset && !final && pending.length >= XML_BATCH_CHARS)) {
      const opening = worksheetRowOpening.exec(pending);
      if (opening && !opening[0].endsWith('/>') && (namespaced || opening[1] === 'row')) {
        const [prefix, tag] = opening;
        if (prefix.length <= XML_BATCH_CHARS && (namespaced ? removeRowPrefix?.(prefix) !== undefined : simple)) {
          wideRow = { tag, opening: prefix, column: 0, namespaced, cellEnd: xmlChildEnd('c', namespaced) };
          pending = pending.slice(prefix.length);
          return readWideRow(wideRow, final);
        }
        if (!offset) {
          bufferedChild = bufferXmlChild(pending, tag);
          if (!bufferedChild) return false;
          pending = '';
          return true;
        }
      }
    }
    if (offset) {
      const batch = pending.slice(0, offset);
      pending = pending.slice(offset);
      if (!await appendRowsBatch(batch, namespaced)) return false;
    }
    const closing = sheetDataClosing.exec(pending);
    if (closing) {
      if (closing[1] !== sheetDataTag) return false;
      if (ambiguous && !closing[0].endsWith('</sheetData>')) return false;
      pending = pending.slice(closing[0].length);
      closed = true;
    }
    return closed || offset > 0 || (!final && pending.length < XML_BATCH_CHARS);
  }

  for await (const text of workbookXmlBlocks(chunks, signal)) {
    if (headerParts) {
      const block = pending + text;
      if (block.includes('<!')) return undefined;
      if (!sheetDataOpening.test(block)) {
        // Keep a split tag for the next block and join the full worksheet header once.
        const lastTag = block.lastIndexOf('<');
        const tag = block[lastTag + 1] === '/' ? xmlClosingAt : xmlOpeningAt;
        tag.lastIndex = lastTag;
        const end = lastTag < 0 || tag.test(block) ? block.length : lastTag;
        if (block.length - end > XML_BATCH_CHARS) return undefined;
        if (end) headerParts.push(block.slice(0, end));
        pending = block.slice(end);
        continue;
      }
      headerParts.push(block);
      pending = headerParts.join('');
      headerParts = undefined;
    } else appendChunk(text);
    if (invalidTail) return undefined;
    while (!closed && (pending.length >= XML_BATCH_CHARS || (wideRow && worksheetRowEnd.test(pending))
      || (onRows && sheetDataEnd.test(pending)))) {
      const before = pending.length;
      if (!await readBatch(false) || (!closed && pending.length === before)) return undefined;
      if (!wideRow && onRows && headerMetadata && rows && (closed
        ? rows.count > publishedRowCount && (options.pendingSharedStrings || !worksheetEnd.test(pending)) : rows.count >= nextRowUpdate)) {
        await publishRows(rows.snapshot(), styled || Boolean(options.pendingSharedStrings), rows.count, rows.emptyRows);
      }
      if (signal && performance.now() - lastYield >= 16) {
        await new Promise(resolve => setTimeout(resolve, 0));
        checkAborted(signal);
        lastYield = performance.now();
      }
    }
    if (closed && pending) {
      appendTail(pending);
      if (invalidTail) return undefined;
      pending = '';
    }
    if ((closed || bufferedChild) && signal && performance.now() - lastYield >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0));
      checkAborted(signal);
      lastYield = performance.now();
    }
  }
  checkAborted(signal);
  if (headerParts || bufferedChild) return undefined;
  if (!closed) {
    while (!closed) {
      const before = pending.length;
      if (!await readBatch(true) || (!closed && pending.length === before)) return undefined;
    }
    appendTail(pending);
  }
  appendTail('', true);
  if (invalidTail) return undefined;
  if (!rows) return undefined;
  if (options.pendingSharedStrings) {
    if (onRows && rows.count > publishedRowCount) await publishRows(rows.snapshot(), true, rows.count, rows.emptyRows);
    // Validate the tail before accepting a sheet that consumed provisional text.
    if (usedStrings && !await resolveStrings(Infinity)) return undefined;
  }
  const layoutHeader = compactHeader ?? header;
  const xml = [layoutHeader, sheetDataClose, ...trailingXml].join('');
  trailingXml.length = 0;
  pending = '';
  const tail = xml.slice(layoutHeader.length + sheetDataClose.length);
  if (tail.includes('<!') || lateWorksheetMetadata.test(tail)) return undefined;
  const metadataParser = headerHasAliases || mergeTail?.hasAliases() || namespaceAlias.test(tail)
    || (worksheetHyperlinkTag.test(tail) && (header.includes('xmlns:') || tail.includes('xmlns:'))) ? namespacedParser : parser;
  const sameParser = metadataParser === (headerHasAliases ? namespacedParser : parser);
  // A late namespace can change how the original column declarations are interpreted.
  const metadataXml = !sameParser && compactHeader ? header + sheetDataClose + tail : xml;
  const hasInlineFormatting = general && (styled || inlineFormatting.test(header) || inlineFormatting.test(tail));
  const batched = options.forPreview && tail.length >= XML_BATCH_CHARS &&
    (hasLargeMetadata(tail, unusedWorksheetGroupTags) || hasLargeMetadata(tail, mergeGroupTags)
      || hasLargeMetadata(tail, conditionalGroupTags))
    ? batchWorksheetMetadata(metadataXml, metadataParser, parsers, signal) : undefined;
  const metadata = batched?.metadata ?? worksheetMetadata(metadataXml, metadataParser);
  if (!metadata) return undefined;
  const streamedMerges = mergeTail?.merges();
  if (streamedMerges && readPath(metadata, mergeGroupPath) !== undefined) return undefined;
  const streamedRules = conditionalTail?.rules();
  const streamedExtensions = extensionTail?.rules();
  const rightToLeft = (streamedRules ?? streamedExtensions)?.rightToLeft;
  if (rightToLeft !== undefined && rightToLeft !== rightToLeftConditionalRules(readPath(metadata, ['worksheet']))) return undefined;
  const finish = await finishWorksheet(metadata, metadata, columnStyles, options, hasInlineFormatting,
    sameParser ? columnLayout : undefined, batched, streamedMerges, streamedRules, streamedExtensions, extensionTail?.links);
  return finish(await rows.finish(), rows.emptyRows);
}

function bufferXmlChild(xml: string, tag: string): ((text: string) => string | undefined) | undefined {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const end = new RegExp(`</${escaped}[ \\t\\r\\n]*(>|$)`);
  let overlap = '', awaitingBracket = false;
  // Search only new text and the split closing tag, then join the item once.
  function complete(text: string): boolean {
    if (awaitingBracket) {
      const first = /[^ \t\r\n]/.exec(text);
      if (!first) return false;
      if (first[0] === '>') return true;
    }
    const block = overlap + text, match = end.exec(block);
    if (match?.[1]) return true;
    awaitingBracket = Boolean(match);
    overlap = awaitingBracket ? '' : block.slice(-(tag.length + 1));
    return false;
  }
  if (complete(xml)) return undefined;
  const parts = [xml];
  return text => {
    if (text) parts.push(text);
    return complete(text) ? parts.join('') : undefined;
  };
}

async function loadSharedStrings(options: WorksheetOptions, through = Infinity): Promise<void> {
  if (!options.pendingSharedStrings) return;
  const { value, done } = await options.pendingSharedStrings(through);
  options.sharedStrings = value;
  if (done) {
    options.hasRichSharedStrings = value.some(text => typeof text !== 'string' && text.runs.length > 0);
    options.pendingSharedStrings = undefined;
  }
}

function lastSharedStringIndex(entry: unknown, through: number): number {
  for (const cell of toArray(readPath(entry, ['c']))) {
    if (readPath(cell, ['t']) !== 's') continue;
    const raw = readTextValue(readPath(cell, ['v'])).trim(), index = Number(raw);
    if (raw && Number.isSafeInteger(index) && index >= 0) through = Math.max(through, index);
  }
  return through;
}

async function previewRowsBeforeSharedStrings(entries: unknown[], columnStyle: (column: number) => number,
  options: WorksheetOptions, hideUnusedRows: boolean,
  publish: (sheet: ParsedSheet, sourceRows: number, emptyRows?: readonly ParsedTrackRange[]) => Promise<void>) {
  const loader = options.pendingSharedStrings!;
  let through = -1;
  const dependencies = entries.map(entry => through = lastSharedStringIndex(entry, through));
  // A late shared-string fallback can replace text or fonts from the prefix.
  const previewOptions: WorksheetOptions = { ...options, pendingSharedStrings: undefined, warnings: [],
    readRichText: options.readRichText.fork(), noteFormula() {} };
  const rows = createWorksheetRows(previewOptions, columnStyle, hideUnusedRows);
  await previewSharedStringPrefixes(dependencies, loader, async (start, end, strings) => {
    previewOptions.sharedStrings = strings;
    rows.read(entries.slice(start, end));
    await publish(rows.snapshot(), rows.count, rows.emptyRows);
  });
}

async function previewSharedStringPrefixes(dependencies: number[], loader: ReadSharedStrings,
  publish: (start: number, end: number, strings: SharedStringTable) => Promise<void>): Promise<void> {
  let start = 0, next = 1;
  while (start < dependencies.length) {
    const prefix = await loader(dependencies[next - 1]);
    if (prefix.done) return;
    let end = next;
    while (end < dependencies.length && dependencies[end] < prefix.value.length) end++;
    await publish(start, end, prefix.value);
    start = end;
    next = Math.min(dependencies.length, end + Math.ceil(end / 4));
  }
}

function setTextCell(cell: ParsedCell, text: SharedStringTable[number]): void {
  cell.value = typeof text === 'string' ? text : text.value;
  if (typeof text !== 'string') cell.richText = text;
}

function hasLargeMetadata(xml: string, tags: RegExp): boolean {
  let start: number | undefined, length = 0;
  for (const tag of xml.matchAll(tags)) {
    if (tag[1]) {
      if (start !== undefined && (length += tag.index + tag[0].length - start) >= XML_BATCH_CHARS) return true;
      start = undefined;
    } else if (!tag[0].endsWith('/>')) start = tag.index;
  }
  return false;
}

function directMergeReferences(xml: string, child: string): string[] | undefined {
  const refs: string[] = [];
  mergeCellRef.lastIndex = 0;
  let offset = 0;
  for (let match; (match = mergeCellRef.exec(xml)) && match[1] === child;) {
    refs.push(match[2] ?? match[3]);
    offset = mergeCellRef.lastIndex;
  }
  return offset === xml.length ? refs : undefined;
}

function createMetadataSiblingReader(prefix: string, names: ReadonlySet<string>, metadata: string[],
  validateXml?: WorkbookXmlParsers['validateXml']) {
  const state = { offset: 0, depth: 0 };
  let filter = false, list: string | undefined;
  return (xml: string, final = false): string => {
    state.offset = 0;
    let retained = 0;
    for (;;) {
      if (list) {
        filterListClosing.lastIndex = state.offset;
        if (filterListClosing.exec(xml)?.[1] === list) state.offset = filterListClosing.lastIndex;
        else {
          if (!final && xml.length - state.offset < XML_BATCH_CHARS) break;
          filterValue.lastIndex = state.offset;
          let end = state.offset;
          while (filterValue.test(xml) && filterValue.lastIndex - state.offset <= XML_BATCH_CHARS) end = filterValue.lastIndex;
          const batch = xml.slice(state.offset, end);
          if (batch && !namespaceDeclaration.test(batch) && validateXml!(`<${list}>${batch}</${list}>`)) {
            // Keep the criterion and its enclosing column. Preview only needs their presence and attributes.
            if (state.offset > retained) metadata.push(xml.slice(retained, state.offset));
            retained = state.offset = end;
            continue;
          }
          state.depth++;
        }
        list = undefined;
      }
      if (state.depth) {
        list = scanWorksheetElement(xml, state, filter ? filterListOpening : undefined, 2);
        if (list) continue;
        if (state.depth) break;
      }
      worksheetSiblingOpening.lastIndex = state.offset;
      const sibling = worksheetSiblingOpening.exec(xml);
      if (!sibling) break;
      const separator = sibling[1].indexOf(':') + 1;
      if (sibling[1].slice(0, separator) !== prefix || !names.has(sibling[1].slice(separator))) break;
      filter = Boolean(validateXml) && sibling[1] === prefix + 'autoFilter';
      state.offset = worksheetSiblingOpening.lastIndex;
      state.depth = sibling[0].endsWith('/>') ? 0 : 1;
    }
    // Keep the original XML for the final metadata validation.
    if (state.offset > retained) metadata.push(xml.slice(retained, state.offset));
    return xml.slice(state.offset);
  };
}

function readWorksheetMergeTail(root: RegExpExecArray, { parser, namespacedParser, validateXml }: WorkbookXmlParsers,
  rootHasAliases: boolean, metadata: string[], appendMetadata: (text: string) => boolean) {
  const prefix = root[1].slice(0, -'worksheet'.length);
  const tag = prefix + 'mergeCells';
  const close = `</${tag}></${root[1]}>`;
  const childEnd = xmlChildEnd('mergeCell', true);
  const readSiblings = createMetadataSiblingReader(prefix, beforeMerges, metadata, validateXml);
  let pending = '', opening = '', passthrough = false, aliases = false;
  let ranges: WorksheetMergeRanges | undefined;

  function append(text: string, final: boolean): boolean {
    if (passthrough) {
      return !text || appendMetadata(text);
    }
    pending += text;
    if (!opening) {
      if (pending.length < XML_BATCH_CHARS && !final) return true;
      pending = readSiblings(pending, final);
      if (pending.length < XML_BATCH_CHARS && !final) return true;
      const group = pending.length >= XML_BATCH_CHARS ? mergeTailOpening.exec(pending) : null;
      if (group?.[1] !== tag || readPath(namespacedParser.parse(root[0] + group[0] + close, true), mergeGroupPath) === undefined) {
        passthrough = true;
        const remainder = pending;
        pending = '';
        return appendMetadata(remainder);
      }
      opening = root[0] + group[0];
      pending = pending.slice(group[0].length);
      ranges = { ranges: [], invalid: 0 };
    }
    while (pending.length >= XML_BATCH_CHARS || final) {
      const end = xmlBatchEnd(pending, childEnd);
      if (end) {
        const batch = pending.slice(0, end);
        if (batch.includes('<!') || batch.includes('<?') || lateWorksheetMetadata.test(batch) || inlineFormatting.test(batch)) return false;
        aliases ||= namespaceAlias.test(batch);
        const refs = directMergeReferences(batch, tag.slice(0, -1));
        try {
          appendMergeRanges(ranges!, refs ?? readMergeReferences(
            (rootHasAliases || aliases ? namespacedParser : parser).parse(opening + batch + close, true)));
        } catch { return false; }
        pending = pending.slice(end);
      }
      const closing = mergeTailClosing.exec(pending);
      if (closing?.[1] === tag) {
        const remainder = pending.slice(closing[0].length);
        pending = '';
        passthrough = true;
        return appendMetadata(remainder);
      }
      if (!end) return false;
    }
    return true;
  }
  return { append, hasAliases: () => aliases, merges: () => ranges };
}

function readWorksheetConditionalTail(root: RegExpExecArray, parser: XMLParser, options: WorksheetOptions,
  rightToLeft: boolean, metadata: string[], appendRemainder: (text: string) => boolean) {
  const prefix = root[1].slice(0, -'worksheet'.length);
  const tag = prefix + 'conditionalFormatting';
  const close = `</${root[1]}>`;
  const groupEnd = xmlChildEnd('conditionalFormatting', true);
  const ruleEnd = xmlChildEnd('cfRule', true);
  const readSiblings = createMetadataSiblingReader(prefix, beforeConditionalRules, metadata);
  let pending = '', passthrough = false;
  let reader: ReturnType<typeof createBaseConditionalRules> | undefined;
  let current: { opening: string; add: (entries: unknown[]) => void } | undefined;

  function append(text: string, final: boolean): boolean {
    if (passthrough) return !text || appendRemainder(text);
    pending += text;
    if (!reader && (pending.length >= XML_BATCH_CHARS || final)) {
      pending = readSiblings(pending);
    }
    while (pending.length >= XML_BATCH_CHARS || final) {
      try {
        const end = xmlBatchEnd(pending, current ? ruleEnd : (xml, offset) => groupEnd(xml, offset, tag));
        if (end) {
          const xml = pending.slice(0, end);
          // Preserve original framing for locally rebound names, document-wide syntax and embedded row markup.
          if (baseRuleNamespaceDeclaration.test(xml) || /<[!?]/.test(xml) || lateWorksheetMetadata.test(xml) || inlineFormatting.test(xml)) {
            if (current) return false;
            break;
          }
          if (current) {
            const parsed = parser.parse(root[0] + current.opening + xml + `</${tag}>` + close, true);
            current.add(toArray(readPath(readPath(parsed, conditionalGroupPath), ['cfRule'])));
          } else {
            const parsed = parser.parse(root[0] + xml + close, true);
            reader ??= createBaseConditionalRules(options.differentialStyles, options.color, rightToLeft, true);
            for (const node of toArray(readPath(parsed, conditionalGroupPath))) reader.group(node)(toArray(readPath(node, ['cfRule'])));
          }
          pending = pending.slice(end);
        }
        if (current) {
          const closing = conditionalTailClosing.exec(pending);
          if (closing?.[1] === tag) {
            current = undefined;
            pending = pending.slice(closing[0].length);
          } else if (!end) return false;
        } else if (!end) {
          const group = !final && conditionalTailOpening.exec(pending);
          if (!group || group[1] !== tag || namespaceDeclaration.test(group[0])) break;
          const opening = group[0];
          const node = readPath(parser.parse(root[0] + opening + `</${tag}>` + close, true), conditionalGroupPath);
          if (node === undefined) break;
          reader ??= createBaseConditionalRules(options.differentialStyles, options.color, rightToLeft, true);
          current = { opening, add: reader.group(node) };
          pending = pending.slice(opening.length);
        }
      } catch { return false; }
    }
    if (final || pending.length >= XML_BATCH_CHARS) {
      const remainder = pending;
      pending = '';
      passthrough = true;
      return appendRemainder(remainder);
    }
    return true;
  }
  return { append, rules: () => reader };
}

function scanWorksheetElement(xml: string, state: { offset: number; depth: number }, listOpening?: RegExp, listDepth = 3): string | undefined {
  // Count nested tags here. The retained XML is validated in its original scope.
  for (let at = xml.indexOf('<', state.offset); at >= 0; at = xml.indexOf('<', state.offset)) {
    const closing = xml[at + 1] === '/';
    const tag = closing ? xmlClosingAt : xmlOpeningAt;
    tag.lastIndex = at;
    if (!tag.test(xml)) { state.offset = at; return; }
    state.offset = tag.lastIndex;
    if (closing && --state.depth === 0) return;
    if (!closing && xml[state.offset - 2] !== '/') {
      if (listOpening && state.depth === listDepth) {
        // The caller keeps the list framing and can release its validated records.
        listOpening.lastIndex = at;
        const list = listOpening.exec(xml);
        if (list) return list[1];
      }
      state.depth++;
    }
  }
  state.offset = xml.length;
}

function readWorksheetExtensionTail(root: RegExpExecArray, parser: XMLParser, options: WorksheetOptions,
  rightToLeft: boolean, tail: string[], { validateXml, namespacedParser }: WorkbookXmlParsers) {
  const prefix = root[1].slice(0, -'worksheet'.length);
  const extTag = prefix + 'ext', extListTag = prefix + 'extLst';
  const extClosing = `</${extTag}></${extListTag}></${root[1]}>`;
  const groupEnd = xmlChildEnd('conditionalFormatting', true);
  const ruleEnd = xmlChildEnd('cfRule', true);
  const rangeEnd = xmlChildEnd('sqref', true);
  const validationEnd = xmlChildEnd('dataValidation', true);
  const hyperlinkEnd = xmlChildEnd('hyperlink', true);
  const sparklineEnd = xmlChildEnd('sparkline', true);
  const sheetValidationTag = prefix + 'dataValidations';
  const sheetHyperlinkTag = prefix + 'hyperlinks';
  const readSiblings = createMetadataSiblingReader(prefix, beforeExtensions, tail);
  const links: WorksheetLinkRecord[] = [];
  let pending = '', passthrough = false, entryList = '';
  let hyperlinkOpening = '';
  let directHyperlinks = false;
  let listOpening = '';
  let sibling: { offset: number; depth: number; sparklines?: boolean } | undefined;
  let scope: { opening: string; closing: string; tag: string; listTag: string } | undefined;
  let reader: ReturnType<typeof createExtendedConditionalRules> | undefined;
  let current: { opening: string; rules: ReturnType<NonNullable<typeof reader>['pendingGroup']> } | undefined;

  function pass() {
    if (pending) tail.push(pending);
    pending = '';
    passthrough = true;
    return true;
  }

  function preservePrefix(end: number): void {
    if (end) tail.push(pending.slice(0, end));
    pending = pending.slice(end);
  }

  function readUnusedEntries(final: boolean): boolean {
    while (entryList) {
      const closing = unusedListClosing.exec(pending);
      if (closing?.[1] === entryList) {
        preservePrefix(closing[0].length);
        entryList = '';
        break;
      }
      if (pending.length < XML_BATCH_CHARS && !final) return true;
      const childEnd = entryList === sheetHyperlinkTag ? hyperlinkEnd
        : entryList.endsWith('sparklines') ? sparklineEnd : validationEnd;
      const end = xmlBatchEnd(pending, childEnd);
      const batch = pending.slice(0, end);
      if (!end || /<[!?]/.test(batch) || lateWorksheetMetadata.test(batch) || inlineFormatting.test(batch)) {
        if (!sibling) return pass();
        sibling.depth++;
        entryList = '';
        break;
      }
      // Preserve the group framing and release only complete, validated entries.
      if (!validateXml(`<${entryList}>${batch}</${entryList}>`)) return false;
      if (entryList === sheetHyperlinkTag && (!directHyperlinks || !appendInternalLinkBatch(links, batch, prefix + 'hyperlink'))) {
        const document = namespacedParser.parse(root[0] + hyperlinkOpening + batch + `</${entryList}></${root[1]}>`);
        appendWorksheetLinks(links, readPath(document, hyperlinkPath));
      }
      pending = pending.slice(end);
    }
    return true;
  }

  function readSheetMetadata(final: boolean): boolean {
    for (;;) {
      if (!readUnusedEntries(final)) return false;
      if (passthrough || entryList || pending.length < XML_BATCH_CHARS) return true;
      pending = readSiblings(pending);
      if (pending.length < XML_BATCH_CHARS) return true;
      worksheetSiblingOpening.lastIndex = 0;
      const opening = worksheetSiblingOpening.exec(pending);
      if (!opening || (opening[1] !== sheetValidationTag && opening[1] !== sheetHyperlinkTag)
        || worksheetSiblingOpening.lastIndex > XML_BATCH_CHARS) return true;
      if (!opening[0].endsWith('/>')) entryList = opening[1];
      if (entryList === sheetHyperlinkTag) {
        hyperlinkOpening = opening[0];
        const scope = namespacedParser.parse(root[0] + hyperlinkOpening + `</${entryList}></${root[1]}>`, true);
        directHyperlinks = readPath(scope, hyperlinkPath.slice(0, -1)) !== undefined;
      }
      preservePrefix(worksheetSiblingOpening.lastIndex);
    }
  }

  function findScope(final: boolean): typeof scope | false | null {
    if (!listOpening) {
      if (pending.length < XML_BATCH_CHARS) return;
      worksheetSiblingOpening.lastIndex = 0;
      const list = worksheetSiblingOpening.exec(pending);
      if (list?.[1] !== extListTag || list[0].endsWith('/>') || namespaceAlias.test(list[0])) return false;
      listOpening = root[0] + list[0];
      preservePrefix(worksheetSiblingOpening.lastIndex);
    }
    for (;;) {
      if (!readUnusedEntries(final)) return null;
      if (passthrough || entryList) return;
      if (sibling) {
        const sparklineList = scanWorksheetElement(pending, sibling, sibling.sparklines ? sparklineListOpening : undefined);
        preservePrefix(sibling.offset);
        if (sparklineList) {
          entryList = sparklineList;
          sibling.offset = 0;
          continue;
        }
        if (sibling.depth) {
          sibling.offset = 0;
          return pending.length >= XML_BATCH_CHARS ? false : undefined;
        }
        sibling = undefined;
      }
      worksheetSiblingOpening.lastIndex = 0;
      const ext = worksheetSiblingOpening.exec(pending);
      if (!ext) return !pending.trimStart().startsWith('</') && pending.length < XML_BATCH_CHARS ? undefined : false;
      if (ext[1] !== extTag) return false;
      const offset = worksheetSiblingOpening.lastIndex;
      if (ext[0].endsWith('/>')) {
        preservePrefix(offset);
        continue;
      }
      const opening = listOpening + ext[0];
      let node: unknown;
      try { node = readPath(parser.parse(opening + extClosing, true), ['worksheet', 'extLst', 'ext']); }
      catch { return false; }
      const rawUri = readPath(node, ['uri']);
      if (typeof rawUri !== 'string') return false;
      const uri = rawUri.toLowerCase();
      if (!reader && uri === conditionalFormatExtensionUri) {
        const groups = worksheetSiblingOpening.exec(pending);
        if (!groups) return pending.length - offset >= XML_BATCH_CHARS ? false : undefined;
        if (!/(?:^|:)conditionalFormattings$/.test(groups[1]) || groups[0].endsWith('/>')
          || namespaceAlias.test(ext[0]) || namespaceAlias.test(groups[0])) return false;
        preservePrefix(worksheetSiblingOpening.lastIndex);
        return { opening: opening + groups[0], closing: `</${groups[1]}>` + extClosing,
          tag: groups[1].slice(0, -1), listTag: groups[1] };
      }
      if (uri === validationExtensionUri) {
        const group = worksheetSiblingOpening.exec(pending);
        if (!group && !final && pending.length - offset < XML_BATCH_CHARS) return;
        if (group && /(?:^|:)dataValidations$/.test(group[1]) && !group[0].endsWith('/>')
          && worksheetSiblingOpening.lastIndex - offset <= XML_BATCH_CHARS) {
          entryList = group[1];
          preservePrefix(worksheetSiblingOpening.lastIndex);
          sibling = { offset: 0, depth: 1 };
          continue;
        }
      }
      sibling = { offset, depth: 1, sparklines: uri === sparklineExtensionUri };
    }
  }

  function append(text: string, final = false): boolean {
    if (passthrough) { if (text) tail.push(text); return true; }
    pending += text;
    if (pending.length < XML_BATCH_CHARS) {
      if (!final) return true;
      if (!scope && !entryList) return pass();
    }
    try {
      if (!listOpening && !readSheetMetadata(final)) return false;
      if (passthrough || (!listOpening && entryList)) return true;
      if (!scope) {
        const next = findScope(final);
        if (next === null) return false;
        if (next === false) return pass();
        if (!next) return !final || pass();
        scope = next;
        reader = createExtendedConditionalRules(options.color, rightToLeft, true);
      }
      const { tag, opening, closing, listTag } = scope;
      const groupClose = `</${tag}>`;
      const readGroups = (xml: string) => readLocalPath(parser.parse(opening + xml + closing, true), extendedConditionalGroupPath);
      while (pending.length >= XML_BATCH_CHARS || final) {
        const end = xmlBatchEnd(pending, current ? ruleEnd : (xml, offset) => groupEnd(xml, offset, tag));
        if (end) {
          const xml = pending.slice(0, end);
          if (namespaceAlias.test(xml) || /<[!?]/.test(xml) || lateWorksheetMetadata.test(xml) || inlineFormatting.test(xml)) return false;
          if (current) current.rules.read(toArray(readLocalPath(readGroups(current.opening + xml + groupClose), ['cfRule'])));
          else for (const node of toArray(readGroups(xml))) reader!.group(node)(toArray(readLocalPath(node, ['cfRule'])));
          pending = pending.slice(end);
        }
        if (current) {
          const range = rangeEnd(pending, 0) ?? 0;
          const group = conditionalTailClosing.exec(pending.slice(range));
          if (group?.[1] === tag) {
            const xml = pending.slice(0, range);
            if (namespaceAlias.test(xml) || /<[!?]/.test(xml) || lateWorksheetMetadata.test(xml) || inlineFormatting.test(xml)) return false;
            current.rules.finish(readGroups(current.opening + xml + groupClose));
            current = undefined;
            pending = pending.slice(range + group[0].length);
          } else if (!end) return false;
        } else if (!end) {
          const listEnd = extensionListClosing.exec(pending);
          if (listEnd?.[1] === listTag) {
            preservePrefix(listEnd[0].length);
            scope = undefined;
            sibling = { offset: 0, depth: 1 };
            return append('', final);
          }
          const group = !final && conditionalTailOpening.exec(pending);
          if (!group || group[1] !== tag || namespaceAlias.test(group[0])) return false;
          current = { opening: group[0], rules: reader!.pendingGroup() };
          pending = pending.slice(group[0].length);
        }
      }
      return true;
    } catch { return false; }
  }
  return { append, rules: () => reader, links };
}

interface WorksheetMetadataBatches {
  metadata: object;
  rules: ConditionalRuleBatches;
  mergeReferences?: AsyncIterable<Iterable<string>>;
}

function batchWorksheetMetadata(xml: string, parser: XMLParser, parsers: WorkbookXmlParsers,
  signal?: AbortSignal): WorksheetMetadataBatches | undefined {
  if (xml.includes('<!') || /<\?(?!xml[ \t\r\n])/.test(xml) || xml.includes(conditionalBatchAttribute)
    || xml.includes(mergeBatchAttribute)) return undefined;
  if (!parsers.validateXml(xml)) return undefined;
  const ruleEnd = xmlChildEnd('cfRule', true);
  const rangeEnd = xmlChildEnd('sqref', true);
  type Scope = { header: string; footer: string; path: string[]; extended: boolean };
  type Group = { tag: string; start: number; firstRule: number; ends?: number[]; close: number; end: number; scope: Scope };
  const batches: Group[] = [];
  const edits: { start: number; end: number; text: string }[] = [];
  type MergeGroup = { root: RegExpExecArray; opening: RegExpExecArray; start: number; close: number; end: number; ends: number[] };
  let mergeGroup: MergeGroup | undefined;

  function collect(scope: Scope, opening: RegExpExecArray, close: number, groupEnd: number) {
    const firstRule = opening.index + opening[0].length;
    const source = { tag: opening[1], start: opening.index, firstRule, close, end: groupEnd, scope };
    if (source.end - source.start <= XML_BATCH_CHARS) {
      // Keep locally rebound group names in the original metadata.
      if (/\bxmlns(?:[:\s=])/.test(opening[0])) return;
      const previous = batches.at(-1);
      if (previous && !previous.ends && previous.tag === source.tag && previous.scope === scope
        && source.end - previous.start <= XML_BATCH_CHARS && !xml.slice(previous.end, source.start).trim()) {
        previous.end = source.end;
      } else batches.push(source);
      return;
    }
    conditionalRuleOpening.lastIndex = firstRule;
    const tag = conditionalRuleOpening.exec(xml)?.[1];
    if (!tag) return;
    const ends: number[] = [];
    let start = firstRule, end = start;
    for (let next; (next = ruleEnd(xml, end, tag)) !== undefined && next <= close;) {
      if (next - start > XML_BATCH_CHARS) {
        if (start === end || next - end > XML_BATCH_CHARS) return;
        ends.push(end);
        start = end;
      }
      end = next;
    }
    const remainder = scope.extended ? rangeEnd(xml, end) ?? end : end;
    if (remainder > close || xml.slice(remainder, close).trim() || end === firstRule) return;
    ends.push(end);
    // A changed binding can give identical source tags different parsed names within the group.
    if (scope.extended && /\bxmlns(?:[:\s=])/.test(xml.slice(firstRule, end))) return;
    batches.push({ ...source, ends });
  }

  function collectMerges(root: RegExpExecArray, opening: RegExpExecArray, close: number, end: number) {
    if (mergeGroup || close - opening.index < XML_BATCH_CHARS || /\smergeCell\s*=/.test(opening[0])) return;
    const childEnd = xmlChildEnd('mergeCell', true);
    const start = opening.index + opening[0].length;
    const ends: number[] = [];
    let batchStart = start, offset = start;
    for (let next; (next = childEnd(xml, offset)) !== undefined && next <= close;) {
      if (next - batchStart > XML_BATCH_CHARS) {
        if (offset === batchStart || next - offset > XML_BATCH_CHARS) return;
        ends.push(offset);
        batchStart = offset;
      }
      offset = next;
    }
    if (!ends.length || xml.slice(offset, close).trim()) return;
    ends.push(offset);
    mergeGroup = { root, opening, start, close, end, ends };
  }

  function unusedExtension(opening: RegExpExecArray): boolean {
    try {
      const node = parsers.parser.parse(opening[0] + `</${opening[1]}>`);
      const uri = readLocalPath(node, ['ext', 'uri']);
      return typeof uri === 'string' && unusedWorksheetExtensionUris.has(uri.toLowerCase());
    } catch { return false; }
  }

  // The document has been validated. Walk tag positions without materializing one node per group.
  const ancestors: { opening: RegExpExecArray; local: string; scope?: Scope; childScope?: Scope }[] = [];
  for (let at = xml.indexOf('<'); at >= 0;) {
    const kind = xml[at + 1];
    let end: number;
    if (kind === '/') {
      end = xml.indexOf('>', at) + 1;
      const closed = ancestors.pop();
      if (closed?.scope) collect(closed.scope, closed.opening, at, end);
      if (closed?.local === 'mergeCells' && ancestors.length === 1 && ancestors[0].local === 'worksheet') {
        collectMerges(ancestors[0].opening, closed.opening, at, end);
      }
    } else if (kind === '?') {
      end = xml.indexOf('?>', at) + 2;
    } else {
      xmlOpeningAt.lastIndex = at;
      const opening = xmlOpeningAt.exec(xml);
      if (!opening) return undefined;
      end = xmlOpeningAt.lastIndex;
      if (xml[end - 2] !== '/') {
        const local = opening[1].slice(opening[1].indexOf(':') + 1);
        const worksheet = ancestors[0]?.local === 'worksheet';
        const unused = worksheet && ((ancestors.length === 1 && local === 'dataValidations')
          || (ancestors.length === 2 && ancestors[1].local === 'extLst' && local === 'ext' && unusedExtension(opening)));
        if (unused) {
          const state = { offset: end, depth: 1 };
          scanWorksheetElement(xml, state);
          if (state.depth) return undefined;
          if (state.offset - at >= XML_BATCH_CHARS) edits.push({ start: at, end: state.offset, text: '' });
          at = xml.indexOf('<', state.offset);
          continue;
        }
        let scope: Scope | undefined;
        if (local === 'conditionalFormatting') {
          const extended = ancestors.length === 4;
          const path = extended ? extendedConditionalGroupPath : conditionalGroupPath;
          const parent = ancestors.at(-1);
          if (parent && ancestors.length === path.length - 1 && ancestors.every((node, index) => node.local === path[index])) {
            scope = parent.childScope ??= { extended, path,
              header: ancestors.map(node => node.opening[0]).join(''),
              footer: ancestors.map(node => `</${node.opening[1]}>`).reverse().join('') };
          }
        }
        ancestors.push({ opening, local, scope });
      }
    }
    if (end <= at) return undefined;
    at = xml.indexOf('<', end);
  }
  for (const [index, group] of batches.entries()) {
    edits.push({
      start: group.firstRule - 1,
      end: group.ends?.at(-1) ?? group.end,
      text: ` ${conditionalBatchAttribute}="${index}">${group.ends ? '' : `</${group.tag}>`}`
    });
  }
  if (mergeGroup) {
    edits.push({ start: mergeGroup.start - 1, end: mergeGroup.close, text: ` ${mergeBatchAttribute}="1">` });
  }
  if (!edits.length) return undefined;
  edits.sort((first, second) => first.start - second.start);
  let offset = 0;
  const parts: string[] = [];
  for (const edit of edits) {
    parts.push(xml.slice(offset, edit.start), edit.text);
    offset = edit.end;
  }
  const metadata = worksheetMetadata(parts.join('') + xml.slice(offset), parser);
  if (!metadata) return undefined;
  let lastYield = performance.now();

  async function yieldAfterBatch() {
    if (performance.now() - lastYield >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
    checkAborted(signal);
  }

  async function* mergeReferences(group: MergeGroup) {
    const header = group.root[0] + group.opening[0];
    const footer = xml.slice(group.close, group.end) + `</${group.root[1]}>`;
    const child = group.opening[1].slice(0, -1);
    let start = group.start;
    for (const end of group.ends) {
      checkAborted(signal);
      const batch = xml.slice(start, end);
      // A child that inherits the group's qualified name can be read without an XML tree.
      yield directMergeReferences(batch, child) ?? readMergeReferences(parser.parse(header + batch + footer));
      start = end;
      await yieldAfterBatch();
    }
  }

  return {
    metadata,
    mergeReferences: mergeGroup && readPath(readPath(metadata, mergeGroupPath), [mergeBatchAttribute]) === '1'
      ? mergeReferences(mergeGroup) : undefined,
    rules(node) {
      const id = readPath(node, [conditionalBatchAttribute]);
      if (typeof id !== 'string') return undefined;
      const group = batches[Number(id)];
      if (!group) return undefined;
      const { scope, ends } = group;
      const read = scope.extended ? readLocalPath : readPath;
      return (async function* () {
        checkAborted(signal);
        if (!ends) {
          const document = parser.parse(scope.header + xml.slice(group.start, group.end) + scope.footer);
          for (const parsed of toArray(read(document, scope.path))) {
            checkAborted(signal);
            yield { group: parsed, entries: [toArray(read(parsed, ['cfRule']))] };
          }
          await yieldAfterBatch();
          return;
        }
        const header = scope.header + xml.slice(group.start, group.firstRule);
        const footer = xml.slice(group.close, group.end) + scope.footer;
        const entries = (async function* () {
          let start = group.firstRule;
          for (const end of ends) {
            checkAborted(signal);
            const document = parser.parse(header + xml.slice(start, end) + footer);
            yield toArray(read(read(document, scope.path), ['cfRule']));
            start = end;
            await yieldAfterBatch();
          }
        })();
        yield { group: node, entries };
      })();
    }
  };
}

function worksheetMetadata(xml: string, parser: XMLParser): object | undefined {
  try {
    const document = parser.parse(xml, true);
    const sheetData = readPath(document, ['worksheet', 'sheetData']);
    if (sheetData !== undefined && !Array.isArray(sheetData) && readPath(sheetData, ['row']) === undefined) return document;
  } catch { /* Preserve the original parser for unsupported XML framing. */ }
  return undefined;
}

async function readWorksheetEntry(file: ZipEntry | undefined, options: WorksheetOptions,
  parsers: WorkbookXmlParsers, registerInlineFonts: (commit: () => void) => void, signal?: AbortSignal,
  onRows?: (sheet: ParsedSheet) => void): Promise<ParsedSheet | undefined> {
  const stream = async (parts: AsyncIterable<Uint8Array> | Iterable<string>, publish?: typeof onRows) => {
    if (options.pendingSharedStrings) {
      // Register inline fonts after the validated shared strings, in workbook order.
      const stage = options.readRichText.stage();
      let keep = false;
      try {
        const sheet = await readStreamedWorksheet(parts, { ...options, readRichText: stage.reader }, parsers, signal, publish);
        if (sheet && stage.hasFonts) {
          registerInlineFonts(stage.commit);
          keep = true;
        }
        return sheet;
      } finally {
        if (!keep) stage.discard();
      }
    }
    const discardFonts = options.readRichText.checkpoint();
    const sheet = await readStreamedWorksheet(parts, options, parsers, signal, publish);
    if (!sheet) discardFonts();
    return sheet;
  };
  const chunks = workbookZipChunks(file, signal);
  if (chunks) {
    const sheet = await stream(chunks, onRows);
    if (sheet) return sheet;
  }
  const xml = await readZipText(file, signal);
  if (!xml) return undefined;
  const root = worksheetOpening.exec(xml);
  const namespaced = Boolean(root && root[1] !== 'worksheet') || namespaceAlias.test(xml)
    || (worksheetHyperlinkTag.test(xml) && xml.includes('xmlns:'));
  if (!chunks && (options.pendingSharedStrings || (namespaced && canBatchXml(xml)))) {
    const sheet = await stream(xmlTextBlocks(xml), options.pendingSharedStrings ? onRows : undefined);
    if (sheet) return sheet;
  }
  await loadSharedStrings(options);
  return readWorksheet(xml, options, parsers, namespaced, signal);
}

async function readWorksheet(xml: string, options: WorksheetOptions,
  parsers: WorkbookXmlParsers, namespaced: boolean, signal?: AbortSignal
): Promise<ParsedSheet> {
  const richErrorsReady = options.richErrors?.prepare(xml);
  if (richErrorsReady) await richErrorsReady;
  const { worksheetMetadataParser } = parsers;
  const parser = namespaced ? parsers.namespacedParser : parsers.parser;
  let metadata: unknown;
  const hasColumnMetadata = /<(?:cols|sheetFormatPr)\b/.test(xml);
  if (!namespaced && hasColumnMetadata && !xml.includes('<!')) {
    const dataStart = /<sheetData\b/.exec(xml)?.index;
    if (dataStart !== undefined && xml.lastIndexOf('<cols') < dataStart && xml.lastIndexOf('<sheetFormatPr') < dataStart) {
      // Parse only metadata with the existing XML parser, without creating an
      // intermediate XML object tree for every numeric/shared-string cell.
      metadata = parser.parse(xml.slice(0, dataStart) + '</worksheet>');
    }
  }
  let columnStyles = options.styles.length ? readColumnStyles(metadata) : [];
  const simple = namespaced || (hasColumnMetadata && !metadata) ? undefined
    : readSimpleWorksheet(xml, { ...options, columnStyle: columnStyleLookup(columnStyles) });
  let batchedDocument: unknown;
  if (!namespaced && !simple && canBatchXml(xml)) {
    try { batchedDocument = worksheetMetadataParser.parse(xml); }
    catch { /* Let the usual parser handle malformed worksheet structure. */ }
  }
  const rowXml = readTextValue(readPath(batchedDocument, ['worksheet', 'sheetData']));
  const batches = rowXml.length >= XML_BATCH_CHARS ? await worksheetRowBatchEnds(rowXml, signal) : undefined;
  // Keep worksheet metadata in its source structure while leaving fast-path rows out of the XML tree.
  const dataStart = simple ? /<sheetData\b/.exec(xml)!.index : 0;
  const dataEnd = simple ? xml.indexOf('</sheetData>', dataStart) + '</sheetData>'.length : 0;
  const document = batches ? batchedDocument : parser.parse(simple ? xml.slice(0, dataStart) + xml.slice(dataEnd) : xml);
  if (!simple && options.styles.length) columnStyles = readColumnStyles(document);
  const layout = simple ? metadata : document;
  const hideUnusedRows = worksheetHidesUnusedRows(layout);
  const finish = await finishWorksheet(document, layout, columnStyles, options, !simple && inlineFormatting.test(xml));
  if (simple) {
    if (hideUnusedRows) await finish(simple);
    if (options.forPreview && simple.rows.some(row => !worksheetRowHasContent(row))) simple.rows = simple.rows.filter(worksheetRowHasContent);
    return hideUnusedRows ? simple : finish(simple);
  }
  const rowGroups = batches ? readXmlBatches(rowXml, batches, parser, rowPath) : [toArray(readPath(document, rowPath))];
  const rows = createWorksheetRows(options, columnStyleLookup(columnStyles), hideUnusedRows);
  let lastYield = signal && batches ? performance.now() : 0;
  for (const rowEntries of rowGroups) {
    rows.read(rowEntries);
    if (signal && batches && performance.now() - lastYield >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0));
      checkAborted(signal);
      lastYield = performance.now();
    }
  }
  return finish(await rows.finish(), rows.emptyRows);
}

async function finishWorksheet(document: unknown, layout: unknown, columnStyles: ParsedColumnStyle[],
  options: WorksheetOptions, hasInlineFormatting: boolean, columnLayout?: ReturnType<typeof readWorksheetColumnLayout>,
  batches?: WorksheetMetadataBatches, streamedMerges?: WorksheetMergeRanges,
  streamedRules?: ReturnType<typeof createBaseConditionalRules>, streamedExtensions?: ReturnType<typeof createExtendedConditionalRules>,
  streamedLinks?: WorksheetLinkRecord[]) {
  const { ranges: merges, invalid } = streamedMerges ?? await readMergedRanges(document, batches?.mergeReferences);
  if (invalid) options.warnings.push(`Ignored ${invalid} invalid merged range(s) in sheet ${options.name}.`);
  const conditionalRules = await readConditionalRules(document, options.differentialStyles, options.color, options.warnings,
    options.name, options.forPreview, batches?.rules, streamedRules, streamedExtensions);
  for (const { condition, activeFormula } of conditionalRules) {
    if (activeFormula) options.noteFormula(activeFormula);
    if ('formula' in condition && condition.formula) options.noteFormula(condition.formula);
    if ('formulas' in condition) for (const formula of condition.formulas) options.noteFormula(formula);
    if ('thresholds' in condition) for (const threshold of condition.thresholds) {
      if ('formula' in threshold) options.noteFormula(threshold.formula);
    }
  }
  const { columnWidthSource, hiddenColumns, widthWarning } = columnLayout ?? readWorksheetColumnLayout(layout, options);
  if (widthWarning) options.warnings.push(widthWarning);
  const sheetView = toArray(readPath(document, ['worksheet', 'sheetViews', 'sheetView']))[0];
  const showFormulas = xmlTrue(readPath(sheetView, ['showFormulas']));
  const hideGridLines = xmlFalse(readPath(sheetView, ['showGridLines']));
  const gridColorId = String(readPath(sheetView, ['colorId']) ?? '').trim();
  const gridLineColor = xmlFalse(readPath(sheetView, ['defaultGridColor'])) && /^\+?\d+$/.test(gridColorId) && Number(gridColorId) < 64
    ? indexedColor(Number(gridColorId), options.numberFormatPalette) : undefined;
  const pane = readPath(sheetView, ['pane']);
  const paneState = readPath(pane, ['state']);
  const frozen = paneState === 'frozen' || paneState === 'frozenSplit';
  const ref = (frozen ? readPath(pane, ['topLeftCell']) : undefined) ?? readPath(sheetView, ['topLeftCell']);
  const cell = typeof ref === 'string' && /^\$?[A-Z]{1,3}\$?[1-9]\d{0,6}$/i.test(ref)
    ? parseCellRef(ref.replace(/\$/g, '')) : undefined;
  const topLeft = cell && cell.row <= 1_048_576 && cell.column <= 16_384 ? cell : undefined;
  let frozenPane: ParsedSheet['frozenPane'];
  if (frozen) {
    const count = (axis: string, max: number) => {
      const value = Number(readPath(pane, [axis]));
      return Number.isInteger(value) && value > 0 && value < max ? value : 0;
    };
    const rows = count('ySplit', 1_048_576), columns = count('xSplit', 16_384);
    if (rows || columns) frozenPane = { rows, columns, ...(topLeft ? { topLeft } : {}) };
  }
  const sheetFormat = readPath(layout, ['worksheet', 'sheetFormatPr']);
  const hideUnusedRows = xmlTrue(readPath(sheetFormat, ['zeroHeight']));
  const defaultRowHeight = xlsxRowHeight(readPath(sheetFormat, ['defaultRowHeight']), readPath(sheetFormat, ['customHeight']));
  const variableHeight = options.styles.some(style => style.wrap || style.textRotation || style.borders || (style.fontSize ?? 0) * 1.3 + 9 > 26)
    || conditionalRules.some(rule => rule.style?.borders);
  const tableIds = toArray(readLocalPath(document, ['worksheet', 'tableParts', 'tablePart']))
    .map(part => readLocalPath(part, ['id'])).filter((id): id is string => typeof id === 'string' && Boolean(id));
  const autoFilter = readAutoFilter(readLocalPath(document, ['worksheet']));
  const linkRecords = streamedLinks ?? [];
  appendWorksheetLinks(linkRecords, readPath(document, hyperlinkPath));
  const relationshipIds = new Set(tableIds);
  for (const link of linkRecords) if ('id' in link) relationshipIds.add(link.id);
  return async (sheet: ParsedSheet, emptyRows?: readonly ParsedTrackRange[]): Promise<ParsedSheet> => {
    const relationships = relationshipIds.size ? await options.loadRelationships(relationshipIds) : undefined;
    let tableBorders = false;
    if (relationships && tableIds.length) {
      const tables = await options.loadTables(tableIds, relationships);
      if (tables.length) sheet.tables = tables;
      for (const table of tables) {
        sheet.rowCount = Math.max(sheet.rowCount, table.lastRow);
        sheet.columnCount = Math.max(sheet.columnCount, table.lastColumn);
        tableBorders ||= Boolean(table.style && Object.values(table.style.elements)
          .some(({ appearance }) => appearance.borders || appearance.innerBorders));
      }
    }
    if (autoFilter) {
      sheet.autoFilter = autoFilter.range;
      if (autoFilter.activeRows) sheet.autoFilterRows = autoFilter.activeRows;
      sheet.rowCount = Math.max(sheet.rowCount, autoFilter.range.firstRow);
      sheet.columnCount = Math.max(sheet.columnCount, autoFilter.range.lastColumn);
    }
    if (linkRecords.length) {
      const hyperlinks = resolveWorksheetLinks(linkRecords, relationships);
      if (hyperlinks.length) {
        sheet.hyperlinks = hyperlinks;
        for (const range of hyperlinks) {
          sheet.rowCount = Math.max(sheet.rowCount, range.lastRow);
          sheet.columnCount = Math.max(sheet.columnCount, range.lastColumn);
        }
      }
    }
    if (merges.length) {
      sheet.merges = merges;
      for (const range of merges) {
        sheet.rowCount = Math.max(sheet.rowCount, range.lastRow);
        sheet.columnCount = Math.max(sheet.columnCount, range.lastColumn);
      }
    }
    sheet.columnCount = Math.min(sheet.columnCount, 16_384);
    sheet.rowCount = Math.min(sheet.rowCount, 1_048_576);
    sheet.columnWidthSource = columnWidthSource;
    if (!options.forPreview) sheet.columnWidths = xlsxColumnWidths(sheet.columnCount, columnWidthSource, undefined, showFormulas);
    if (showFormulas) sheet.showFormulas = true;
    if (hideGridLines) sheet.showGridLines = false;
    if (xmlFalse(readPath(sheetView, ['showZeros']))) sheet.showZeros = false;
    if (xmlFalse(readPath(sheetView, ['showRowColHeaders']))) sheet.showRowColHeaders = false;
    if (gridLineColor) sheet.gridLineColor = gridLineColor;
    if (xmlTrue(readPath(sheetView, ['rightToLeft']))) sheet.rightToLeft = true;
    if (frozenPane) sheet.frozenPane = frozenPane;
    else if (topLeft && (topLeft.row > 1 || topLeft.column > 1)) sheet.topLeft = topLeft;
    if (defaultRowHeight && defaultRowHeight.height !== 0 && (defaultRowHeight.height !== undefined || defaultRowHeight.fixed)) {
      sheet.rowHeightSource = { ...defaultRowHeight, rows: sheet.rowHeightSource?.rows ?? new Map() };
    }
    const heightSource = sheet.rowHeightSource;
    if (options.forPreview && heightSource?.rows instanceof Map) {
      const packed = packRowHeights(heightSource.rows);
      if (packed) sheet.rowHeightSource = { ...heightSource, rows: packed };
    }
    if (hiddenColumns) sheet.hiddenColumns = hiddenColumns;
    if (hideUnusedRows) hideUnstoredRows(sheet, emptyRows);
    if (options.date1904) sheet.date1904 = true;
    if (options.textCodePoints) sheet.textCodePoints = true;
    if (options.macRomanText) sheet.macRomanText = true;
    if (options.numberFormatPalette) sheet.numberFormatPalette = options.numberFormatPalette;
    if (conditionalRules.length) sheet.conditionalRules = conditionalRules;
    const measureRows = variableHeight || tableBorders || ((options.hasRichSharedStrings || hasInlineFormatting)
      && sheet.rows.some(row => row.cells.some(cell => cell.richText?.runs.length)));
    if (options.styles.length || measureRows) sheet.cellStyles = { formats: options.styles, columns: columnStyles, variableHeight: measureRows };
    return sheet;
  };
}

function worksheetHidesUnusedRows(layout: unknown): boolean {
  return xmlTrue(readPath(layout, ['worksheet', 'sheetFormatPr', 'zeroHeight']));
}

function worksheetRowHasContent(row: ParsedRow): boolean {
  return row.cells.length > 0 || row.styleIndex !== undefined;
}

function createWorksheetRows(options: WorksheetOptions, columnStyle: (column: number) => number, hideUnusedRows: boolean) {
  const rows: ParsedRow[] = [];
  const hiddenRows: ParsedTrackRange[] = [];
  const keepEmptyRows = !options.forPreview;
  const emptyRows: ParsedTrackRange[] | undefined = !keepEmptyRows && hideUnusedRows ? [] : undefined;
  const heights = new Map<number, ParsedRowHeight>();
  const shared = new SharedFormulaReader();
  const declaredArrays: { range: ParsedMerge; metadataIndex?: number }[] = [];
  let maxColumn = 0;
  let maxRow = 0;
  // Inference and snapshot timing follow the source rows, including empty rows.
  let lastRow = 0, sourceRows = 0;
  let ordered = options.forPreview;

  function sheet(copy = false): ParsedSheet {
    const source = copy ? rows.slice() : rows;
    if (ordered) orderedWorksheetRows.add(source);
    return {
      id: options.id, name: options.name, rows: source, columnCount: maxColumn, rowCount: maxRow,
      ...(hiddenRows.length ? { hiddenRows: copy ? hiddenRows.map(range => ({ ...range })) : hiddenRows } : {}),
      ...(heights.size ? { rowHeightSource: { rows: copy ? packRowHeights(heights) ?? new Map(heights) : heights } } : {})
    };
  }

  function addArray(cell: ParsedCell, ref: unknown, cm: unknown): void {
    cell.arrayFormula = true;
    const range = parseSheetRange(String(ref ?? '').trim());
    if (!range || range.firstRow !== cell.row || range.firstColumn !== cell.column) return;
    const index = Number(cm);
    const metadataIndex = Number.isSafeInteger(index) && index > 0 ? index : undefined;
    declaredArrays.push({ range, metadataIndex });
    maxRow = Math.max(maxRow, range.lastRow);
    maxColumn = Math.max(maxColumn, range.lastColumn);
  }

  function read(rowEntries: unknown[]): void {
    const cells: ParsedCell[] = [];
    for (const rowEntry of rowEntries) {
      const sourceIndex = readPath(rowEntry, ['r']);
      const rowIndex = Number(sourceIndex ?? lastRow + 1);
      if (sourceIndex === undefined && rowIndex > 1_048_576) continue;
      if (ordered && (!Number.isInteger(rowIndex) || rowIndex <= lastRow || rowIndex > 1_048_576)) ordered = false;
      lastRow = rowIndex;
      sourceRows++;
      maxRow = Math.max(maxRow, rowIndex);
      const height = xlsxRowHeight(readPath(rowEntry, ['ht']), readPath(rowEntry, ['customHeight']), options.rowHeightRecords);
      if (xmlTrue(readPath(rowEntry, ['hidden'])) || height?.height === 0) appendTrack(hiddenRows, rowIndex);
      if (height && height.height !== 0 && Number.isInteger(rowIndex) && rowIndex >= 1 && rowIndex <= 1_048_576) heights.set(rowIndex, height);
      const rowStyle = xmlTrue(readPath(rowEntry, ['customFormat'])) ? readPath(rowEntry, ['s']) : undefined;
      let cellCount = 0, column = 0;
      for (const cellEntry of toArray(readPath(rowEntry, ['c']))) {
        const cell = readCell(cellEntry, options, shared, rowIndex, column, rowStyle, columnStyle);
        if (!cell) continue;
        if (ordered && (!Number.isInteger(cell.column) || cell.column <= column || cell.column > 16_384)) ordered = false;
        column = cell.column;
        cells[cellCount++] = cell;
        maxColumn = Math.max(maxColumn, cell.column);
        if (cell.formula && cell.row === rowIndex && readPath(cellEntry, ['f', 't']) === 'array') {
          addArray(cell, readPath(cellEntry, ['f', 'ref']), readPath(cellEntry, ['cm']));
        }
      }
      const styleIndex = options.styles.length && rowStyle !== undefined ? Number(rowStyle) : undefined;
      if (keepEmptyRows || cellCount || styleIndex !== undefined) {
        rows.push({ index: rowIndex, cells: options.forPreview && !cellCount ? emptyPreviewCells : cells.slice(0, cellCount),
          ...(styleIndex !== undefined ? { styleIndex } : {}) });
      } else if (emptyRows && Number.isSafeInteger(rowIndex)) appendTrack(emptyRows, rowIndex);
    }
  }
  return {
    emptyRows,
    get count() { return sourceRows; },
    get lastRow() { return lastRow; },
    read,
    snapshot: () => sheet(true),
    append(batch: ParsedSheet, formulaEntries: WorksheetBatchState['formulaEntries']) {
      if (ordered && (!orderedWorksheetRows.has(batch.rows) || (batch.rows.length && batch.rows[0].index <= lastRow))) ordered = false;
      sourceRows += batch.rows.length;
      lastRow = batch.rows.at(-1)?.index ?? lastRow;
      for (const row of batch.rows) {
        if (keepEmptyRows || worksheetRowHasContent(row)) rows.push(row);
        else if (emptyRows) appendTrack(emptyRows, row.index);
        if (formulaEntries) for (const cell of row.cells) {
          if (cell.formula) options.noteFormula(cell.formula);
          else if (cell.sharedFormulaId !== undefined) shared.addFollower();
        }
      }
      for (const entry of formulaEntries ?? []) {
        if (entry.type === 'shared') shared.add(entry.sharedId, entry.ref, entry.cell, entry.uncached);
        else addArray(entry.cell, entry.ref, entry.cm);
      }
      maxColumn = Math.max(maxColumn, batch.columnCount);
      maxRow = Math.max(maxRow, batch.rowCount);
      for (const range of batch.hiddenRows ?? []) {
        appendTrack(hiddenRows, range.first);
        hiddenRows.at(-1)!.last = range.last;
      }
      for (const [index, height] of batch.rowHeightSource?.rows ?? []) heights.set(index, height);
    },
    async finish(): Promise<ParsedSheet> {
      const sharedFormulas = shared.finish(rows, options.warnings, options.name);
      const metadata = declaredArrays.some(entry => entry.metadataIndex !== undefined) ? await options.loadDynamicArrays() : undefined;
      const arrayFormulas: ParsedArrayFormula[] = [];
      for (const { range, metadataIndex } of declaredArrays) {
        if (metadataIndex !== undefined && metadata?.has(metadataIndex)) arrayFormulas.push({ ...range, dynamic: true });
        else arrayFormulas.push(range);
      }
      return {
        ...sheet(),
        ...(arrayFormulas.length ? { arrayFormulas } : {}),
        ...(sharedFormulas ? { sharedFormulas } : {})
      };
    }
  };
}

function canBatchXml(xml: string): boolean {
  // Document-defined entities need a single parse with document-wide limits.
  return xml.length >= XML_BATCH_CHARS && !xml.includes('<!');
}

function xmlChildEnd(tag: 'row' | 'si' | 'r' | 'rPh' | 'phoneticPr' | 'cfRule' | 'sqref' | 'mergeCell'
  | 'conditionalFormatting' | 'dataValidation' | 'hyperlink' | 'sparkline' | 'c', qualified = false) {
  const name = qualified ? `(${xmlPrefix}${tag})` : tag;
  const opening = new RegExp(`[ \\t\\r\\n]*<${name}${xmlTagTail}`, 'y');
  const closing = new RegExp(`</${name}[ \\t\\r\\n]*>`, 'g');
  return (xml: string, offset: number, expectedTag?: string): number | undefined => {
    opening.lastIndex = offset;
    const start = qualified ? opening.exec(xml) : undefined;
    if (qualified ? !start : !opening.test(xml)) return undefined;
    if (expectedTag && start?.[1] !== expectedTag) return undefined;
    const end = opening.lastIndex;
    if (xml[end - 2] === '/') return end;
    closing.lastIndex = end;
    if (start) return closing.exec(xml)?.[1] === start[1] ? closing.lastIndex : undefined;
    return closing.test(xml) ? closing.lastIndex : undefined;
  };
}

function xmlBatchEnd(xml: string, childEnd: ReturnType<typeof xmlChildEnd>, allowOversizedChild = false): number {
  let offset = 0;
  for (;;) {
    const end = childEnd(xml, offset);
    if (end === undefined) return offset;
    if (end > XML_BATCH_CHARS) return allowOversizedChild && !offset ? end : offset;
    offset = end;
  }
}

async function worksheetRowBatchEnds(xml: string, signal?: AbortSignal): Promise<number[] | undefined> {
  if (xml.includes('<?')) return undefined;
  const childEnd = xmlChildEnd('row');
  const ends: number[] = [];
  let offset = 0, start = 0, scanned = 0;
  let lastYield = signal ? performance.now() : 0;
  while (offset < xml.length) {
    const end = childEnd(xml, offset);
    if (end === undefined) {
      if (xml.slice(offset).trim()) return undefined;
      break;
    }
    if (end - start > XML_BATCH_CHARS && offset > start) {
      ends.push(offset);
      start = offset;
    }
    offset = end;
    if (signal && ++scanned % 4096 === 0 && performance.now() - lastYield >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0));
      checkAborted(signal);
      lastYield = performance.now();
    }
  }
  if (offset > start) ends.push(offset);
  return ends.length > 1 ? ends : undefined;
}

function* readXmlBatches(xml: string, ends: readonly number[], parser: XMLParser, path: readonly string[]): Generator<unknown[]> {
  const parents = path.slice(0, -1);
  const opening = parents.map(tag => `<${tag}>`).join('');
  const closing = parents.reverse().map(tag => `</${tag}>`).join('');
  let start = 0;
  for (const end of ends) {
    const chunk = parser.parse(opening + xml.slice(start, end) + closing);
    yield toArray(readPath(chunk, path));
    start = end;
  }
}

const xmlTrue = (value: unknown) => value === '1' || value === 'true';
const xmlFalse = (value: unknown) => value === '0' || value === 'false';

function hideUnstoredRows(sheet: ParsedSheet, emptyRows: readonly ParsedTrackRange[] = []): void {
  const count = Math.max(1, sheet.rowCount), hidden = [...(sheet.hiddenRows ?? [])];
  const rows = sheet.rows.every((row, index, rows) => !index || row.index >= rows[index - 1].index)
    ? sheet.rows : [...sheet.rows].sort((a, b) => a.index - b.index);
  const empty = emptyRows.every((range, index) => !index || range.first >= emptyRows[index - 1].first)
    ? emptyRows : [...emptyRows].sort((a, b) => a.first - b.first);
  const arrays = sheet.arrayFormulas?.slice().sort((a, b) => a.firstRow - b.firstRow) ?? [];
  let next = 1, row = 0, array = 0, blank = 0;
  while (row < rows.length || array < arrays.length || blank < empty.length) {
    const index = rows[row]?.index ?? Infinity;
    if (row < rows.length && !Number.isSafeInteger(index)) { row++; continue; }
    const emptyStart = empty[blank]?.first ?? Infinity;
    const first = Math.min(index, arrays[array]?.firstRow ?? Infinity, emptyStart);
    if (first > count) break;
    const last = first === index ? rows[row++].index : first === emptyStart ? empty[blank++].last : arrays[array++].lastRow;
    if (last < next) continue;
    if (first > next) hidden.push({ first: next, last: first - 1 });
    next = last + 1;
  }
  if (next <= count) hidden.push({ first: next, last: count });
  if (hidden.length) sheet.hiddenRows = hidden;
}

function readHiddenColumns(columns: unknown[]): ParsedTrackRange[] | undefined {
  const isHidden = (column: unknown) => xmlTrue(readPath(column, ['hidden'])) || savedColumnWidth(column) === 0;
  let count = 0;
  for (const column of columns) {
    const last = Number(readPath(column, ['max']));
    if (Number.isInteger(last) && last <= 16_384 && isHidden(column)) count = Math.max(count, last);
  }
  if (!count) return undefined;
  const hidden = new Uint8Array(count);
  // Match the width lookup's precedence when column declarations overlap.
  for (let index = columns.length - 1; index >= 0; index--) {
    const column = columns[index];
    const first = Number(readPath(column, ['min'])), last = Number(readPath(column, ['max']));
    if (Number.isInteger(first) && Number.isInteger(last) && first >= 1 && first <= last && last <= 16_384) {
      hidden.fill(Number(isHidden(column)), first - 1, last);
    }
  }
  const ranges: ParsedTrackRange[] = [];
  for (let index = 0; index < hidden.length; index++) if (hidden[index]) appendTrack(ranges, index + 1);
  return ranges.length ? ranges : undefined;
}

function savedColumnWidth(column: unknown): number | undefined {
  const value = readPath(column, ['width']);
  if (value === undefined) return undefined;
  return typeof value === 'string' && value.trim() ? Number(value) : NaN;
}

function readWorksheetColumnLayout(document: unknown, { name, columnWidthFont }: Pick<WorksheetOptions, 'name' | 'columnWidthFont'>) {
  const columns = toArray(readPath(document, ['worksheet', 'cols', 'col']));
  const ranges: ParsedColumnWidthSource['ranges'][number][] = [];
  let invalid = 0;
  for (const column of columns) {
    const width = savedColumnWidth(column);
    if (width === undefined) continue;
    const firstColumn = Number(readPath(column, ['min'])), lastColumn = Number(readPath(column, ['max']));
    if (!Number.isInteger(firstColumn) || !Number.isInteger(lastColumn) || firstColumn < 1 || firstColumn > lastColumn
      || lastColumn > 16_384 || !Number.isFinite(width * 256) || width < 0) { invalid++; continue; }
    const customWidth = readPath(column, ['customWidth']);
    ranges.push({ firstColumn, lastColumn, width, ...(xmlTrue(readPath(column, ['bestFit'])) ? { bestFit: true } : {}),
      ...(xmlTrue(customWidth) || xmlFalse(customWidth) ? { customWidth: xmlTrue(customWidth) } : {}) });
  }
  const format = readPath(document, ['worksheet', 'sheetFormatPr']);
  const readWidth = (name: string, allowZero = false) => {
    const value = readPath(format, [name]);
    if (value === undefined) return undefined;
    const width = Number(value);
    if (Number.isFinite(width * 256) && (allowZero ? Number.isInteger(width) && width >= 0 : width > 0)) return width;
    invalid++; return undefined;
  };
  const defaultWidth = readWidth('defaultColWidth'), baseWidth = readWidth('baseColWidth', true);
  const columnWidthSource: ParsedColumnWidthSource = { ranges, defaultWidth, baseWidth: baseWidth ?? 8, fontSize: 11, ...columnWidthFont };
  const widthWarning = invalid ? `Ignored ${invalid} invalid or unsupported column width declaration(s) in sheet ${name}.` : undefined;
  return { columnWidthSource, hiddenColumns: readHiddenColumns(columns), widthWarning };
}

function* readMergeReferences(document: unknown): Generator<string> {
  for (const entry of toArray(readPath(document, mergeCellPath))) yield String(readPath(entry, ['ref']) ?? '');
}

interface WorksheetMergeRanges { ranges: ParsedMerge[]; invalid: number }

function appendMergeRanges(target: WorksheetMergeRanges, refs: Iterable<string>): void {
  for (const ref of refs) {
    const range = parseSheetRange(ref.trim());
    if (range) target.ranges.push(range);
    else target.invalid++;
  }
}

async function readMergedRanges(document: unknown, batches?: AsyncIterable<Iterable<string>>): Promise<WorksheetMergeRanges> {
  const result: WorksheetMergeRanges = { ranges: [], invalid: 0 };
  for await (const refs of batches ?? [readMergeReferences(document)]) appendMergeRanges(result, refs);
  return result;
}

function readColumnStyles(document: unknown): ParsedColumnStyle[] {
  return toArray(readPath(document, ['worksheet', 'cols', 'col'])).map(column => ({
    firstColumn: Number(readPath(column, ['min'])), lastColumn: Number(readPath(column, ['max'])), styleIndex: Number(readPath(column, ['style']) ?? 0)
  }));
}

function readCell(cellEntry: unknown, { sharedStrings, readRichText, styles, forPreview, noteFormula, storeFormula,
  storeCellText, richErrors }: WorksheetOptions,
  shared: SharedFormulaReader, row: number, previousColumn: number, rowStyle: unknown, columnStyle: (column: number) => number): ParsedCell | null {
  // An empty <c/> still occupies a position in the row.
  const entry = (typeof cellEntry === 'string' && !cellEntry.trim() ? {} : cellEntry) as Record<string, unknown> | undefined;
  if (!entry || typeof entry !== 'object') return null;
  const ref = entry.r === undefined ? undefined : String(entry.r ?? '');
  if (ref === '' || (ref === undefined
    && (previousColumn >= 16_384 || !Number.isInteger(row) || row < 1 || row > 1_048_576))) return null;
  const position = ref === undefined ? { row, column: previousColumn + 1 } : parseCellRef(ref);
  const valueType = String(entry.t ?? '');
  const rawValue = entry.v == null ? null : typeof entry.v === 'object' ? readTextValue(entry.v) : String(entry.v);
  const formula = readTextValue(entry.f);
  let value = rawValue ?? '';
  let parsedType: ParsedCell['valueType'];
  let richText: ParsedRichText | undefined;

  if (valueType === 's' || valueType === 'inlineStr') {
    parsedType = 'text';
    const text = valueType === 'inlineStr' ? readRichText(entry.is) : rawValue?.trim() ? sharedStrings[Number(rawValue)] ?? '' : '';
    if (typeof text === 'string') value = valueType === 'inlineStr' && text && storeCellText ? storeCellText(text, position.column) : text;
    else { richText = text; value = text.value; }
  } else if (valueType === 'b') {
    parsedType = 'boolean';
    const boolean = rawValue?.trim();
    value = boolean === '1' || boolean === 'true' ? 'TRUE' : 'FALSE';
  } else if (valueType === 'str') {
    parsedType = 'text';
    value = decodeSpreadsheetText(value);
    if (value && storeCellText) value = storeCellText(value, position.column);
  } else if (valueType === 'e') {
    parsedType = 'error';
    if (value.trim() && entry.vm !== undefined) value = richErrors?.get(entry.vm) ?? value;
  } else if (valueType === 'd') {
    parsedType = 'date';
  }

  const uncached = rawValue == null || (!parsedType && rawValue.trim() === '');
  const isShared = readPath(entry.f, ['t']) === 'shared';
  const sharedId = isShared ? readSharedFormulaId(readPath(entry.f, ['si'])) : undefined;
  const waitingForFormula = uncached && (formula || isShared);
  const styleIndex = styles.length ? Number(entry.s ?? rowStyle ?? columnStyle(position.column)) : 0;
  const expression = sharedId !== undefined && !formula.trim() ? sharedId : formula
    ? storeFormula ? storeFormula(formula, position.column) : formula : undefined;
  const cell = createWorksheetCell(ref, position.row, position.column, waitingForFormula ? '' : value, parsedType, forPreview,
    forPreview && styleIndex !== 0 ? styleIndex : undefined, expression, uncached, undefined, waitingForFormula ? undefined : richText);
  if (!formula && parsedType && rawValue === null && entry.is === undefined) cell.missingValue = true;
  if (cell.formula) noteFormula(cell.formula);
  if (isShared) shared.add(sharedId, readPath(entry.f, ['ref']), cell, uncached);
  if (!forPreview) {
    const font = styles[styleIndex]?.font;
    if (font) cell.font = font;
    if (styleIndex !== 0) cell.styleIndex = styleIndex;
  }
  return cell;
}

function inferCsvSheetName(name: string | undefined): string {
  const baseName = String(name ?? '').split(/[?#]/, 1)[0]?.split(/[\\/]/).pop() ?? '';
  return baseName.replace(/\.[^.]+$/, '') || 'CSV';
}

function normalizeFormat(format: string | undefined): string {
  return String(format ?? '').trim().replace(/^\./, '').toLowerCase();
}

function resolveWorkbookTarget(target: string): string {
  const normalized = target.replace(/\\/g, '/').replace(/^\//, '');
  return normalized.startsWith('xl/') ? normalized : `xl/${normalized}`;
}
