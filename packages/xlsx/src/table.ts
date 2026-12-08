// Shared by XLSX and iWork; importing tables never imports a workbook parser.
import { applyTableCellPaint, applyTint, buildPreviewFontStack, lineStyleToBorder, withTextMeasurementScope, type BorderBox } from '@filens/core';
import { displaySpillCell, hasSourceValue, resolveCellValue, resolveFormulaLinkTarget, roundedGeneralValue, type SavedWorksheetValues } from './cell-value';
import { orderedWorksheetRows } from './cell-index';
import { withFormulaTime } from './formula-clock';
import { resolveSharedFormula } from './shared-formulas';
import { createShrinkTextFitter } from './shrink-text';
import { createCellTextLayout, rotatedLineWidth, type StackedNumber } from './text-rotation';
import { createVerticalCellSpacing } from './vertical-cell-spacing';
import { canOverflowRotation, canOverflowText, horizontalOverflowRow, offscreenTextHeights } from './horizontal-overflow';
import { alignedRanges, paintAlignedRange } from './across-alignment';
import { formatCellValue, formatGeneralNumber, generalNumberDigits, numberOverflow, type FormattedCellValue } from './number-formats';
import { createNumberLayout, createNumberWidthMeasurer } from './number-format-layout';
import { RowHeights } from './row-heights';
import { fixedRowHeight, sourceRowHeight, XLSX_MAX_ROW_HEIGHT } from './xlsx-row-heights';
import { ColumnWidths } from './column-widths';
import { normalSpaceWidth, sheetColumnWidths } from './xlsx-column-widths';
import { createBestFitMeasurer, type FitColumn } from './best-fit-columns';
import { columnIndexToName } from './columns';
import { sheetMerges } from './merged-cells';
import { paintCellBorderPatterns, paintMergeBorders } from './merge-borders';
import { hasSharedPatternBorders, resolveSharedPatternBorders } from './shared-borders';
import { suppressFilledGridlines } from './fill-gridlines';
import { borderPatternImage, cellBorders, hasSpreadsheetBorderPattern, nativePatternStyle } from './cell-borders';
import { XLSX_PATTERN_TILE_SIZE, xlsxPatternImage } from './cell-patterns';
import { clipPathGradient, pathGradientImage } from './path-gradient';
import { clipLinearGradient } from './merge-gradient';
import { sheetColumnStyle } from './column-styles';
import { worksheetPhoneticGuide } from './phonetic-visibility';
import { conditionalFormattingWindow } from './conditional-formatting';
import { inheritTableStyle, tableStyleWindow } from './table-styles';
import { createConditionalIcon } from './conditional-icons';
import { sheetHeadingOffset, sheetTracks, VisibleTracks } from './visible-tracks';
import { csvPreviewData } from './csv-preview-data';
import { formulaWorksheetLink, worksheetLinkAt } from './worksheet-links';
import { worksheetSelectionWindow } from './worksheet-selection';
import { createSparklinePainter } from './sparklines';
import type { DataBarAppearance } from './conditional-visuals';
import type { ParsedAutoFilter, ParsedCell, ParsedCellStyle, ParsedConditionalIcon, ParsedConditionalStyle, ParsedRichText, ParsedRichTextRun, ParsedRow, ParsedSheet } from './types';
export type { ParsedSheet } from './types';
export { addHiddenTrack, sheetTracks } from './visible-tracks';

export function rememberWorksheetFocus(root: HTMLElement): (() => void) | undefined {
  const document = root.ownerDocument;
  const active = document.activeElement;
  if (!active || !root.contains(active)) return;
  const cell = active.closest('td[aria-colindex]');
  const row = Number(cell?.parentElement?.getAttribute('aria-rowindex'));
  const column = Number(cell?.getAttribute('aria-colindex'));
  const href = active.matches('a.xlsxv-worksheet-link') ? active.getAttribute('href') : null;
  if (!row || !column || (active !== cell && href === null)) return;
  return () => {
    if (active.isConnected || document.activeElement !== document.body) return;
    const replacement = root.querySelector<HTMLTableCellElement>(
      `tr[aria-rowindex="${row}"] td[aria-colindex="${column}"]:not([aria-hidden="true"])`);
    if (!replacement) return;
    const link = href === null ? null : replacement.querySelector<HTMLAnchorElement>('a.xlsxv-worksheet-link');
    if (link && link.getAttribute('href') === href) link.focus({ preventScroll: true });
    else {
      replacement.tabIndex = -1;
      replacement.focus({ preventScroll: true });
    }
  };
}

export type SheetCellRenderer = (element: HTMLTableCellElement, cell: ParsedCell) => void;
export type SheetBlankCellRenderer = (element: HTMLTableCellElement, row: number, column: number) => void;
export interface SheetRowMeasurements {
  width?: number;
  heights: Map<number, number>;
  columnRanges?: Map<number, RowHeightMeasurement[]>;
}
export interface SheetRowWindowOptions {
  renderCell?: SheetCellRenderer;
  renderBlankCell?: SheetBlankCellRenderer;
  measurements?: SheetRowMeasurements;
  bestFitWidths?: Map<number, number>;
  numberWidths?: ReturnType<typeof createNumberWidthMeasurer>;
  calculationPending?: () => boolean;
  partialWorksheet?: boolean;
  savedConditionalValues?: boolean | SavedWorksheetValues;
  translate?: (message: string) => string;
  zoom?: number;
  initialPosition?: SheetScrollPosition;
}

interface SheetScrollPosition {
  row: number;
  rowOffset: number;
  column: number;
  columnOffset: number;
  columnCount?: number;
}

export const ROW_BATCH_SIZE = 100;
export const COLUMN_BATCH_SIZE = 20;
export const ROW_HEADER_WIDTH = 48;
const MAX_XLSX_ROWS = 1_048_576;
const MAX_XLSX_COLUMNS = 16_384;
// Gecko's RTL scroll range can saturate below its LTR layout limit.
const MAX_COLUMN_SCROLL_WIDTH = 8_000_000;

interface ColumnWindow {
  first: number;
  last: number;
  compressed?: boolean;
  cells(row: ParsedRow): ParsedCell[];
}

interface FrozenPane {
  rowEnd: number;
  columnEnd: number;
  pinnedColumns?: boolean;
}

interface RowHeightMeasurement {
  first: number;
  last: number;
  height: number;
  rangeAnchor?: string;
}

const scrollHeightLimits = new WeakMap<Document, number>();
const frozenHeightCell = 'td:is(.xlsxv-frozen-column, .xlsxv-frozen-height-source)';
const cellPaintOverlay = '.xlsxv-data-bar-clip, .xlsxv-diagonal-clip, .xlsxv-filter-indicator, .xlsxv-merge-border-segment, .xlsxv-rotated-overflow, .xlsxv-text-overflow';

function scrollHeightLimit(document: Document): number {
  const known = scrollHeightLimits.get(document);
  if (known !== undefined) return known;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;visibility:hidden;overflow:auto';
  const spacer = document.createElement('div');
  probe.append(spacer);
  document.body.append(probe);
  // Engines reject oversized CSS heights. Leave room for the header and table borders.
  let limit = Infinity;
  for (const size of [32_000_000, 16_000_000, 8_000_000]) {
    spacer.style.height = `${size}px`;
    if (probe.scrollHeight >= size) { limit = size - 8192; break; }
  }
  probe.remove();
  scrollHeightLimits.set(document, limit);
  return limit;
}

function applyFont(element: HTMLElement, font: ParsedCell['font'], stacks: Map<ParsedCell['font'], string>): void {
  if (font?.fontFamily) {
    let stack = stacks.get(font);
    if (!stack) {
      stack = buildPreviewFontStack(font.fontFamily, font.traits, font.resolvedFontFamily ? [font.resolvedFontFamily] : []);
      stacks.set(font, stack);
    }
    element.style.fontFamily = stack;
  }
  if (font?.traits?.weight) element.style.fontWeight = String(font.traits.weight);
  if (font?.fontStyle) element.style.fontStyle = font.fontStyle;
}

function applyDecoration(element: HTMLElement, underline: ParsedRichTextRun['underline'], strike?: boolean): void {
  if (underline === 'none') underline = undefined;
  if (underline) element.style.textDecorationStyle = underline === 'double' ? 'double' : 'solid';
  if (underline || strike) element.style.textDecorationLine = underline && strike ? 'underline line-through' : underline ? 'underline' : 'line-through';
}

function appendRichText(element: HTMLElement, text: ParsedRichText, style: ParsedCellStyle | undefined,
  stacks: Map<ParsedCell['font'], string>, conditional: ParsedConditionalStyle | undefined, formatted?: FormattedCellValue,
  phonetic?: NonNullable<ParsedRichText['phoneticGuide']>, phoneticDefault?: ParsedSheet['phoneticStyle']): void {
  const document = element.ownerDocument;
  const wrapper = document.createElement('span');
  const append = (parent: HTMLElement, value: string, run?: ParsedRichTextRun) => {
    if (!value) return;
    const span = document.createElement('span');
    span.textContent = value;
    applyDecoration(span, conditional?.underline ?? run?.underline ?? style?.underline, conditional?.strike ?? run?.strike ?? style?.strike);
    if (run?.fontSize) span.style.fontSize = `${run.fontSize}px`;
    if (run?.color && !conditional?.color && !formatted?.color) span.style.color = run.color;
    if (run?.verticalAlign) span.style.verticalAlign = run.verticalAlign;
    applyFont(span, run?.font, stacks);
    if (conditional && run?.font) applyConditionalFont(span, conditional);
    parent.append(span);
  };
  const appendValue = () => {
    if (!phonetic) {
      for (const run of text.runs) append(wrapper, run.text, run);
      return;
    }
    const runs = text.runs.length ? text.runs : [{ text: text.value }];
    const guideStyle = phonetic.style ?? phoneticDefault;
    let index = 0, runStart = 0, offset = 0;
    const appendThrough = (parent: HTMLElement, end: number) => {
      while (offset < end && index < runs.length) {
        const run = runs[index], runEnd = runStart + run.text.length;
        const next = Math.min(end, runEnd);
        append(parent, run.text.slice(offset - runStart, next - runStart), run);
        offset = next;
        if (offset === runEnd) { index++; runStart = offset; }
      }
    };
    for (const { start, end, text: reading } of phonetic.runs) {
      appendThrough(wrapper, start);
      const ruby = document.createElement('ruby');
      ruby.className = 'xlsxv-phonetic';
      if (guideStyle?.alignment) ruby.dataset.alignment = guideStyle.alignment;
      appendThrough(ruby, end);
      const annotation = document.createElement('rt');
      annotation.textContent = reading;
      if (guideStyle?.fontSize) annotation.style.fontSize = `${guideStyle.fontSize}px`;
      if (guideStyle?.color) annotation.style.color = guideStyle.color;
      applyFont(annotation, guideStyle?.font, stacks);
      applyDecoration(annotation, guideStyle?.underline, guideStyle?.strike);
      ruby.append(annotation);
      wrapper.append(ruby);
    }
    appendThrough(wrapper, text.value.length);
  };
  const parts = (formatted?.text ?? '\0').split('\0');
  parts.forEach((part, index) => {
    if (index) appendValue();
    append(wrapper, part);
  });
  element.append(wrapper);
}

function applyConditionalFont(element: HTMLElement, style: ParsedConditionalStyle): void {
  if (style.bold !== undefined) element.style.fontWeight = style.bold ? '700' : '400';
  if (style.italic !== undefined) element.style.fontStyle = style.italic ? 'italic' : 'normal';
}

interface MergeFragment {
  left: number;
  top: number;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
}

function appendDataBar(cell: HTMLTableCellElement, appearance: DataBarAppearance,
  geometry?: { top: string; left: string; width: string; height: string }, fragment?: MergeFragment): void {
  const document = cell.ownerDocument;
  const trackWidth = (fragment?.sourceWidth ?? 0) - 4;
  const left = fragment ? Math.max(2, fragment.left) : 0;
  const right = fragment ? Math.min(2 + trackWidth, fragment.left + fragment.width) : 0;
  const top = fragment ? Math.max(2, fragment.top) : 0;
  const bottom = fragment ? Math.min(fragment.sourceHeight - 2, fragment.top + fragment.height) : 0;
  if (fragment && (left >= right || top >= bottom)) return;
  const clip = document.createElement('span'); clip.className = 'xlsxv-data-bar-clip';
  clip.setAttribute('aria-hidden', 'true');
  const track = document.createElement('span'); track.className = 'xlsxv-data-bar-track';
  const trackBox = fragment ? {
    left: `${left - fragment.left}px`, top: `${top - fragment.top}px`,
    width: `${right - left}px`, height: `${bottom - top}px`
  } : geometry;
  if (trackBox) Object.assign(track.style, { right: 'auto', bottom: 'auto', ...trackBox });
  const barWidth = trackWidth * appearance.width / 100;
  const fillWidth = Math.max(appearance.borderColor ? 2 : 1, barWidth);
  const fillStart = 2 + trackWidth * appearance.start / 100 - (appearance.leftward ? fillWidth - barWidth : 0);
  const fillEnd = fillStart + fillWidth;
  const visibleStart = Math.max(fillStart, left), visibleEnd = Math.min(fillEnd, right);
  if (appearance.width > 0 && (!fragment || visibleStart < visibleEnd)) {
    const fill = document.createElement('span'); fill.className = 'xlsxv-data-bar-fill';
    const tint = appearance.gradient && applyTint(appearance.color, .78);
    fill.style.background = tint
      ? `linear-gradient(to ${appearance.gradient}, ${appearance.color}, ${tint})` : appearance.color;
    if (appearance.borderColor) fill.style.border = `1px solid ${appearance.borderColor}`;
    if (fragment) {
      fill.style.left = `${visibleStart - left}px`;
      fill.style.width = `${visibleEnd - visibleStart}px`;
      fill.style.minWidth = '0';
      if (appearance.borderColor) {
        if (fillStart < left) fill.style.borderLeftWidth = '0';
        if (fillEnd > right) fill.style.borderRightWidth = '0';
        if (top > 2) fill.style.borderTopWidth = '0';
        if (bottom < fragment.sourceHeight - 2) fill.style.borderBottomWidth = '0';
      }
      if (tint) fill.style.background = clipLinearGradient({
        type: 'gradient', angle: appearance.gradient === 'right' ? 0 : 180,
        stops: [{ position: 0, color: appearance.color }, { position: 1, color: tint }]
      }, fillWidth, 1, visibleStart - fillStart, 0, visibleEnd - visibleStart, 1);
    } else {
      if (appearance.leftward) fill.style.right = `${Math.max(0, 100 - appearance.start - appearance.width)}%`;
      else fill.style.left = `${appearance.start}%`;
      fill.style.width = `${appearance.width}%`;
    }
    track.append(fill);
  }
  const zero = appearance.axis ? 2 + trackWidth * appearance.axis.position / 100 : 0;
  if (appearance.axis && (!fragment || (zero >= left && zero < right))) {
    const axis = document.createElement('span'); axis.className = 'xlsxv-data-bar-axis';
    axis.style.left = fragment ? `${zero - left}px` : `${appearance.axis.position}%`;
    axis.style.borderColor = appearance.axis.color;
    track.append(axis);
  }
  clip.append(track);
  cell.classList.add('xlsxv-data-bar-cell');
  cell.append(clip);
}

function applyConditionalIcon(cell: HTMLTableCellElement, reference: ParsedConditionalIcon | null, showValue: boolean): void {
  const document = cell.ownerDocument;
  const icon = reference ? createConditionalIcon(document, reference.set, reference.index) : undefined;
  if (!icon && showValue) return;
  const numberLayout = cell.firstElementChild;
  if (icon && showValue && numberLayout?.classList.contains('xlsxv-number-layout')) {
    icon.dataset.withValue = '';
    numberLayout.prepend(icon);
    return;
  }
  // Keep the icon and value on one line inside vertically aligned merged cells.
  const content = document.createElement('span');
  if (icon) {
    if (showValue) icon.dataset.withValue = '';
    content.append(icon);
  }
  if (showValue) content.append(...cell.childNodes);
  else {
    const value = document.createElement('span');
    value.className = 'xlsxv-icon-hidden-value';
    value.append(...cell.childNodes);
    content.append(value);
  }
  cell.append(content);
}

function applyCellStyle(element: HTMLTableCellElement, style: ParsedCellStyle, borders: BorderBox | undefined,
  merged: boolean, rich: boolean, indent: number, image?: string): void {
  applyTableCellPaint(element, { fill: image ? undefined : style.fill, borders });
  if (image) {
    element.style.backgroundImage = image;
    if (style.fill?.type === 'pattern') {
      element.style.backgroundSize = `${XLSX_PATTERN_TILE_SIZE}px ${XLSX_PATTERN_TILE_SIZE}px`;
      element.style.backgroundColor = style.fill.backgroundColor ?? '#FFFFFF';
    } else element.style.backgroundSize = '100% 100%';
  }
  if (borders?.right) element.style.setProperty('--xlsxv-grid-right', 'transparent');
  if (borders?.left) element.style.setProperty('--xlsxv-grid-left', 'transparent');
  if (borders?.bottom) element.style.setProperty('--xlsxv-grid-bottom', 'transparent');
  if (style.fill?.type === 'gradient') element.style.backgroundRepeat = 'no-repeat';
  if (style.fontSize) element.style.fontSize = style.fontSize + 'px';
  if (style.color) element.style.color = style.color;
  const distributed = style.horizontal === 'distributed';
  if (style.horizontal) element.style.textAlign = distributed ? 'justify' : style.horizontal;
  if (distributed || style.justifyLastLine) element.style.textAlignLast = 'justify';
  if (distributed || style.horizontal === 'justify') element.style.setProperty('text-justify', 'inter-word');
  if (style.vertical) element.style.verticalAlign = style.vertical;
  if (style.wrap) element.classList.add('xlsxv-wrap');
  if (!rich) applyDecoration(element, style.underline, style.strike);
  if (indent) {
    const padding = `${8 + indent}px`;
    if (merged) {
      element.style.setProperty('--xlsxv-merge-padding-inline', `${16 + indent * (distributed ? 2 : 1)}px`);
      if (distributed || style.horizontal === 'left') element.style.setProperty('--xlsxv-merge-padding-left', padding);
    } else if (distributed) {
      element.style.paddingLeft = padding;
      element.style.paddingRight = padding;
    } else if (style.horizontal === 'right') element.style.paddingRight = padding;
    else element.style.paddingLeft = padding;
  }
}

export function createSheetTable(sheet: ParsedSheet, rowCount = Math.max(sheet.rowCount, 1),
  renderCell?: SheetCellRenderer, renderBlankCell?: SheetBlankCellRenderer): HTMLTableElement {
  const widths = columnWidthsFor(sheet, document);
  const table = document.createElement('table');
  table.className = 'xlsxv-table';
  sizeTable(table, sheet, widths);
  const heading = sheetHeadingOffset(sheet);
  if (sheet.hiddenRows?.length || sheet.hiddenColumns?.length || !heading) {
    table.setAttribute('aria-rowcount', String(Math.max(sheet.rowCount, 1) + heading));
    table.setAttribute('aria-colcount', String(widths.count + heading));
  }

  table.append(createSheetHeader(sheet, widths));
  const tbody = document.createElement('tbody');
  withFormulaTime(sheet, () => withTextMeasurementScope(() =>
    appendRows(tbody, sheet, 1, rowCount, sheet.rows, { renderCell, renderBlankCell, widths })));
  resolveSharedPatternBorders(sheet, widths, [tbody], table);
  suppressFilledGridlines(sheet, widths, [tbody]);
  table.append(tbody);
  return table;
}

function columnWidthsFor(sheet: ParsedSheet, document: Document, count?: number, minimums?: ReadonlyMap<number, number>): ColumnWidths {
  const { columns } = sheetTracks(sheet);
  const tracks = count === undefined || count === columns.sourceCount ? columns : new VisibleTracks(count, sheet.hiddenColumns);
  return new ColumnWidths(tracks.sourceCount, sheetColumnWidths(sheet, document, tracks.sourceCount), tracks, minimums);
}

function sizeTable(table: HTMLTableElement, sheet: ParsedSheet, widths: ColumnWidths, wide = false, limit = Infinity): void {
  const sourceColumns = sheet.columnWidthSource || sheet.columnWidths;
  table.style.minWidth = `${Math.min(widths.before(widths.count + 1), limit) + sheetHeadingOffset(sheet) * ROW_HEADER_WIDTH}px`;
  if (sheet.columnWidthSource || sheet.rightToLeft) table.dir = sheet.rightToLeft ? 'rtl' : 'ltr';
  if (sheet.columnWidthSource) table.style.setProperty('--xlsxv-max-row-height', `${XLSX_MAX_ROW_HEIGHT}px`);
  if (sheet.showGridLines === false) table.classList.add('xlsxv-no-gridlines');
  if (sheet.gridLineColor) table.style.setProperty('--xlsxv-grid-color', sheet.gridLineColor);
  if (sourceColumns) table.classList.add('xlsxv-source-columns');
  if (sheet.cellStyles?.formats.some(style => style.borders)
    || sheet.conditionalRules?.some(({ style }) => style?.borders || style?.innerBorders)) {
    table.classList.add('xlsxv-custom-borders');
  }
  if (sourceColumns || wide) table.style.width = table.style.minWidth;
}

function createSheetHeader(sheet: ParsedSheet, widths: ColumnWidths, columns?: Pick<ColumnWindow, 'first' | 'last' | 'compressed'>,
  frozenEnd = 1): HTMLTableSectionElement {
  const thead = document.createElement('thead');
  const headerRow = document.createElement('tr');
  const heading = sheetHeadingOffset(sheet);
  if (heading) {
    const corner = document.createElement('th');
    corner.className = 'xlsxv-corner';
    corner.style.width = `${ROW_HEADER_WIDTH}px`;
    headerRow.appendChild(corner);
  } else {
    // The first row sets widths for fixed table layout, including columns covered by merges.
    thead.className = 'xlsxv-hidden-headings';
    thead.setAttribute('aria-hidden', 'true');
  }
  const { tracks } = widths;
  const first = tracks.before(columns?.first ?? 1), last = tracks.before((columns?.last ?? widths.count) + 1);
  const frozen = tracks.before(frozenEnd);
  const left = widths.before(columns?.first ?? 1) - widths.before(frozenEnd);
  const right = widths.before(widths.count + 1) - widths.before((columns?.last ?? widths.count) + 1);
  for (let ordinal = 1; ordinal <= last; ordinal++) {
    if (ordinal === frozen + 1) {
      if (left || frozen) headerRow.append(columnSpacer(left, 'th', columns?.compressed ? 'before' : undefined));
      ordinal = first + 1;
      if (ordinal > last) break;
    }
    const column = tracks.source(ordinal);
    const header = document.createElement('th');
    if (heading) {
      header.className = 'xlsxv-col-header';
      header.textContent = columnIndexToName(column);
      header.setAttribute('aria-colindex', String(column + heading));
      header.scope = 'col';
      if (ordinal <= frozen) pinColumn(header, widths, column, ordinal === frozen, heading);
    }
    if (columns || sheet.columnWidthSource || sheet.columnWidths) header.style.width = `${widths.width(column)}px`;
    headerRow.appendChild(header);
  }
  if (right) headerRow.append(columnSpacer(right, 'th', columns?.compressed ? 'after' : undefined));
  thead.appendChild(headerRow);
  return thead;
}

function pinColumn(cell: HTMLTableCellElement, widths: ColumnWidths, column: number, edge: boolean, heading: number): void {
  cell.classList.add('xlsxv-frozen-column');
  if (edge) cell.classList.add('xlsxv-frozen-column-edge');
  cell.style.setProperty('--xlsxv-frozen-inset', `${heading * ROW_HEADER_WIDTH + widths.before(column)}px`);
}

function columnSpacer(pixels: number, tag: 'td' | 'th', compressed?: 'before' | 'after'): HTMLTableCellElement {
  const cell = document.createElement(tag);
  cell.className = 'xlsxv-column-spacer';
  cell.setAttribute('aria-hidden', 'true');
  const width = compressed ? `var(--xlsxv-columns-${compressed}, ${pixels}px)` : `${pixels}px`;
  cell.style.cssText = `width:${width};min-width:${width};max-width:${width};padding:0;border:0`;
  if (compressed) cell.style.setProperty('--xlsxv-spacer-shift', `calc(${width} - ${pixels}px)`);
  return cell;
}

export function appendSheetRows(tbody: HTMLTableSectionElement, sheet: ParsedSheet, firstRow: number, lastRow: number,
  renderCell?: SheetCellRenderer, renderBlankCell?: SheetBlankCellRenderer): void {
  const widths = columnWidthsFor(sheet, tbody.ownerDocument);
  withFormulaTime(sheet, () => withTextMeasurementScope(() =>
    appendRows(tbody, sheet, firstRow, lastRow, sheet.rows, { renderCell, renderBlankCell, widths })));
  resolveSharedPatternBorders(sheet, widths, [tbody], tbody.closest('table'));
  suppressFilledGridlines(sheet, widths, [tbody]);
}

type AppendRowsOptions = Pick<SheetRowWindowOptions, 'renderCell' | 'renderBlankCell' | 'translate' | 'savedConditionalValues'> & {
  widths: ColumnWidths; columns?: ColumnWindow; rowTracks?: VisibleTracks; rowHeight?(row: number): number; rowOffset?(row: number): number;
  clipMerges?: boolean; calculationPending?: boolean; extendColumns?(end: number): void; pane?: FrozenPane;
  fitColumn?(...args: Parameters<FitColumn>): void;
  numberWidths?: ReturnType<typeof createNumberWidthMeasurer>;
};

function appendRows(tbody: HTMLTableSectionElement, sheet: ParsedSheet, firstRow: number, lastRow: number, rows: Iterable<ParsedRow>,
  options: AppendRowsOptions): void {
  const { columns, renderCell, renderBlankCell, widths } = options;
  const rtl = Boolean(sheet.rightToLeft);
  const trackBorders = hasSharedPatternBorders(sheet);
  const heading = sheetHeadingOffset(sheet);
  const gridLineColor = sheet.showGridLines === false ? undefined : sheet.gridLineColor ?? '#d8dee8';
  if (firstRow > lastRow) return;
  const rowTracks = options.rowTracks ?? sheetTracks(sheet).rows, columnTracks = widths.tracks;
  const first = rowTracks.before(firstRow), last = rowTracks.before(lastRow + 1);
  if (first === last) return;
  const leftSource = columns?.first ?? 1, rightSource = columns?.last ?? widths.count;
  const left = columnTracks.before(leftSource), right = columnTracks.before(rightSource + 1);
  const paintSelection = sheet.selection && worksheetSelectionWindow(sheet.selection, firstRow, lastRow, leftSource, rightSource);
  const { pane } = options;
  const paneStart = pane?.pinnedColumns ? 1 : pane?.columnEnd ?? 1;
  const paneEnd = pane?.pinnedColumns ? pane.columnEnd - 1 : widths.count;
  const paneStartWidth = widths.before(paneStart);
  const beforeWidth = widths.before(leftSource) - paneStartWidth, afterWidth = widths.before(paneEnd + 1) - widths.before(rightSource + 1);
  const csv = csvPreviewData.get(sheet);
  const mergeIndex = sheetMerges(sheet);
  const mergedRows = mergeIndex?.window(firstRow, lastRow, leftSource, rightSource, !options.clipMerges);
  const before = options.rowOffset ?? (row => mergeIndex!.before(row));
  const conditionalStyle = options.calculationPending && !options.savedConditionalValues ? undefined
    : conditionalFormattingWindow(sheet, firstRow, lastRow, leftSource, rightSource, options.calculationPending ? options.savedConditionalValues : false);
  const tableStyle = tableStyleWindow(sheet, leftSource, rightSource);
  const sparkline = createSparklinePainter(sheet, options.calculationPending ? options.savedConditionalValues || true : undefined);
  const filterRows = filterHeaderRows(sheet);
  const fontStacks = new Map<ParsedCell['font'], string>();
  let fitText: ReturnType<typeof createShrinkTextFitter> | undefined;
  let numberWidths = options.numberWidths;
  let layoutNumber: ReturnType<typeof createNumberLayout> | undefined;
  let textLayout: ReturnType<typeof createCellTextLayout> | undefined;
  let verticalLayout: ReturnType<typeof createVerticalCellSpacing> | undefined;
  let bidiProbe: HTMLSpanElement | undefined;
  let rtlCharacters: Map<number, boolean> | undefined;
  let spaceWidth: number | undefined;
  const formats = sheet.cellStyles?.formats;
  const sourceColumns = sheet.columnWidthSource || sheet.columnWidths;
  const textOverflow = sourceColumns && (!sheet.showFormulas || formats?.some(canOverflowRotation));
  const acrossColumns = sourceColumns && formats?.some(style => style.centerAcross || (style.fillAlignment && !sheet.showFormulas));
  const columnStyle = sheetColumnStyle(sheet);
  const phoneticGuide = worksheetPhoneticGuide(sheet);
  // Index only this batch. Preserve unordered/duplicate rows and caller edits
  // without allocating a complete-sheet map on every scroll.
  const rowMap = new Map<number, ParsedRow>();
  for (const row of rows) {
    if (row.index >= firstRow && row.index <= lastRow) rowMap.set(row.index, row);
  }
  const fragment = document.createDocumentFragment();
  for (let ordinal = first + 1; ordinal <= last; ordinal++) {
    const rowIndex = rowTracks.source(ordinal);
    const filters = filterRows?.get(rowIndex);
    const { rowHeightSource } = sheet;
    const fixed = fixedRowHeight(rowHeightSource, rowIndex);
    const row = rowMap.get(rowIndex);
    const csvStart = csv?.rowOffset(rowIndex - 1) ?? 0, csvEnd = csv?.rowOffset(rowIndex) ?? 0;
    const tr = document.createElement('tr');
    tr.setAttribute('aria-rowindex', String(rowIndex + heading));
    const height = options.rowHeight?.(rowIndex) ?? sourceRowHeight(rowHeightSource, rowIndex)
      ?? sheet.rowHeights?.[rowIndex - 1] ?? (fixed ? 26 : undefined);
    if (height !== undefined && Number.isFinite(height)) tr.style.height = `${rowHeightSource ? height : Math.max(1, height > 0 ? height : 26)}px`;
    if (rowHeightSource) tr.classList.add('xlsxv-source-row');
    if (fixed) tr.classList.add('xlsxv-fixed-row');
    if (heading) {
      const rowHeader = document.createElement('th');
      rowHeader.className = 'xlsxv-row-header';
      rowHeader.scope = 'row';
      rowHeader.setAttribute('aria-colindex', '1');
      rowHeader.style.width = `${ROW_HEADER_WIDTH}px`;
      const label = rowHeightSource ? document.createElement('span') : rowHeader;
      label.textContent = String(rowIndex);
      if (rowHeightSource) rowHeader.append(label);
      tr.appendChild(rowHeader);
    }
    // A Center Across or Fill range can carry paint into the scrolling side of the split.
    const compressed = columns?.compressed && !pane?.pinnedColumns;
    const beforeSpacer = beforeWidth || (paneStartWidth && left < right)
      ? columnSpacer(beforeWidth, 'td', compressed ? 'before' : undefined) : undefined;
    const afterSpacer = afterWidth ? columnSpacer(afterWidth, 'td', compressed ? 'after' : undefined) : undefined;
    if (beforeSpacer) tr.append(beforeSpacer);
    const ordered = row && (columns?.cells(row) ?? row.cells);
    let cells: Map<number, ParsedCell> | undefined;
    if (ordered) {
      cells = new Map();
      const visible = columns ? windowItems(ordered, columnTracks, leftSource, rightSource, cellColumn) : ordered;
      for (const cell of visible) cells.set(cell.column, cell);
    }
    const aligned = acrossColumns && row ? alignedRanges(sheet, row, widths) : [];
    const overflow = textOverflow && ordered?.length ? horizontalOverflowRow(sheet, tr, rowIndex,
      columns || ordered.every((cell, index) => !index || cell.column >= ordered[index - 1].column)
        ? ordered : [...ordered].sort((a, b) => a.column - b.column),
      widths, leftSource, rightSource, pane?.pinnedColumns ? undefined : options.extendColumns, aligned.length ? column => {
        const range = aligned[lowerBound(aligned, column, entry => entry.last)];
        return range?.anchor.column === column ? range.last : column;
      } : undefined, paneStart, paneEnd) : undefined;
    let alignedAt = lowerBound(aligned, leftSource, range => range.last);
    const carried = beforeSpacer && aligned[alignedAt]?.anchor.column < leftSource ? aligned[alignedAt].anchor : undefined;
    const beforeAnchor = carried ?? (beforeSpacer && overflow?.offscreen(-1));
    const afterAnchor = afterSpacer && overflow?.offscreen(1);
    const merges = mergedRows?.get(rowIndex) ?? [];
    let mergeAt = 0;
    for (let slot = beforeAnchor ? left : left + 1; slot <= right + Number(Boolean(afterAnchor)); slot++) {
      const outside = slot === left ? beforeAnchor : slot > right ? afterAnchor : undefined;
      const column = outside?.column ?? columnTracks.source(slot);
      const col = outside ? columnTracks.before(column) + 1 : slot;
      while (mergeAt < merges.length && merges[mergeAt].lastColumn < column) mergeAt++;
      const merge = !outside && merges[mergeAt]?.firstColumn <= column ? merges[mergeAt] : undefined;
      if (merge && (rowIndex !== merge.firstRow || column !== merge.firstColumn)) continue;
      while (aligned[alignedAt]?.last < column) alignedAt++;
      const across = !merge && aligned[alignedAt]?.anchor.column === column ? aligned[alignedAt] : undefined;
      const td = document.createElement('td');
      td.className = 'xlsxv-cell';
      if (!outside && pane?.pinnedColumns) {
        pinColumn(td, widths, column, columnTracks.before((merge?.lastColumn ?? column) + 1) === right, heading);
      }
      if (rtl) td.dir = 'ltr';
      td.setAttribute('aria-colindex', String(column + heading));
      if (columns || sourceColumns) td.style.width = `${widths.before((merge?.lastColumn ?? column) + 1) - widths.before(column)}px`;
      if (csv) {
        const index = csvStart + column - 1;
        td.textContent = index < csvEnd ? csv.valueAt(index) : '';
        tr.appendChild(td);
        continue;
      }
      const source = outside ?? (merge ? merge.cell : cells?.get(column));
      const cell = options.calculationPending || !sheet.arrayFormulas?.length ? source
        : displaySpillCell(sheet, merge?.source.firstRow ?? rowIndex, merge?.source.firstColumn ?? column, source);
      const styleIndex = source ? source.styleIndex ?? 0
        : merge ? merge.rowStyle ?? columnStyle?.(merge.source.firstColumn) ?? 0
        : row?.styleIndex ?? columnStyle?.(column) ?? 0;
      const tableAppearance = tableStyle?.(merge?.source.firstRow ?? rowIndex, merge?.source.firstColumn ?? column);
      const baseStyle = tableAppearance ? inheritTableStyle(tableAppearance, formats?.[styleIndex], formats?.[0]) : formats?.[styleIndex];
      const filter = !outside && !merge ? filters?.find(range => column >= range.firstColumn && column <= range.lastColumn) : undefined;
      const filterState = filter && (filter.columns?.get(column) ?? 'available');
      const filterInset = filterState && filterState !== 'hidden' ? 16 : 0;
      const formula = sheet.showFormulas && cell ? cell.formula ?? resolveSharedFormula(sheet, cell) : undefined;
      const picture = !formula && cell?.image;
      const sourceValue = cell && !picture && (!formula || conditionalStyle) && (!cell.missingValue || hasSourceValue(cell))
        ? options.calculationPending ? cell.value : resolveCellValue(sheet, cell) : '';
      const hideZero = sheet.showZeros === false && !formula && cell?.valueType === undefined
        && sourceValue.trim() && Number(sourceValue) === 0;
      const value = hideZero ? '' : sourceValue;
      const conditional = conditionalStyle?.(merge?.source.firstRow ?? rowIndex, merge?.source.firstColumn ?? column, cell, merge?.source);
      const style = conditional ? { ...baseStyle, ...conditional } : baseStyle;
      const distributed = style?.horizontal === 'distributed';
      const indentSpaces = 3 * (style?.indent ?? 0) + (conditional?.relativeIndent ?? 0);
      const indent = indentSpaces > 0 && (distributed || style?.horizontal === 'left' || style?.horizontal === 'right')
        ? Math.min(indentSpaces, 255 * 3) * (spaceWidth ??= normalSpaceWidth(sheet, td.ownerDocument)) : 0;
      const richText = !formula && cell?.richText?.value === value ? cell.richText : undefined;
      const phonetic = cell && richText && phoneticGuide(cell, merge ? merge.rowPhonetic : row?.showPhonetic);
      const rich = phonetic || richText?.runs.length ? richText : undefined;
      const rounded = cell && !formula ? roundedGeneralValue(cell, value, style?.numberFormat) : undefined;
      const display = rounded ?? value;
      // SpreadsheetML cannot contain a literal NUL in a format code; use it to locate @ substitutions.
      let formatted = cell && !formula && (value || rich) && style?.numberFormat !== undefined
        ? formatCellValue(rich ? '\0' : value, rich ? 'text' : cell.valueType, style.numberFormat, sheet.date1904,
          sheet.numberFormatPalette, rich ? undefined : rounded)
        : undefined;
      const order = style?.readingOrder;
      if (order === 1 || order === 2) td.dir = order === 2 ? 'rtl' : 'ltr';
      else if (sheet.columnWidthSource && value && !formula && !(options.calculationPending && cell?.needsCalculation)) {
        const displayed = rich && formatted ? formatted.text.split('\0').join(value) : formatted?.text ?? display;
        const first = displayed.codePointAt(displayed.search(/\P{White_Space}/u));
        if (first !== undefined && first > 127) {
          rtlCharacters ??= new Map();
          let rtl = rtlCharacters.get(first);
          if (rtl === undefined) {
            bidiProbe ??= td.ownerDocument.createElement('span');
            bidiProbe.dir = 'auto';
            // HTML auto would scan past leading digits if given the whole value.
            bidiProbe.textContent = String.fromCodePoint(first);
            rtl = bidiProbe.matches(':is(:dir(rtl))');
            rtlCharacters.set(first, rtl);
          }
          if (rtl) td.dir = 'rtl';
        }
      }
      const textRtl = td.dir === 'rtl';
      const baseBorders = cellBorders(baseStyle, textRtl), differential = cellBorders(conditional, textRtl);
      const borders = baseBorders && differential ? { ...baseBorders, ...differential } : differential ?? baseBorders;
      const rotation = style?.fillAlignment ? undefined : style?.textRotation;
      const inlineRotation = rotation === 255 || Math.abs(rotation ?? 0) === 90 ? rotation : undefined;
      const spacing = (!rotation || inlineRotation) && style?.verticalSpacing;
      const vertical = spacing ? 'top' : style?.vertical ?? (sheet.columnWidthSource || rotation || across ? 'bottom' : undefined);
      const shrink = style?.shrinkToFit && !style.wrap && !formula && !style.fillAlignment && !formatted?.overflow;
      const spanEnd = across?.last ?? merge?.source.lastColumn ?? column;
      if (formula) {
        td.textContent = '=' + formula.replace(/^=/, '');
        td.classList.add('xlsxv-formatted-value');
      } else if (options.calculationPending && cell?.needsCalculation) {
        td.textContent = '…';
        td.setAttribute('aria-busy', 'true');
      } else if (rich || formatted) {
        td.classList.add('xlsxv-formatted-value');
        if (!formatted?.spacing || (shrink && !phonetic)) {
          if (rich) appendRichText(td, rich, style, fontStacks, conditional, formatted, phonetic, sheet.phoneticStyle);
          else if (formatted) td.textContent = formatted.text;
        }
      } else td.textContent = cell && (rounded !== undefined || sheet.columnWidthSource) ? formatGeneralNumber(display, cell.valueType) : display;
      applyFont(td, (tableAppearance ? style?.font : cell?.font ?? style?.font), fontStacks);
      if (conditional) applyConditionalFont(td, conditional);
      const pathImage = pathGradientImage(style?.fill);
      const patternImage = style?.fill?.type === 'pattern' ? xlsxPatternImage(style.fill) : undefined;
      if (style) applyCellStyle(td, style, borders, Boolean(merge), Boolean(rich), indent, pathImage ?? patternImage);
      if (filterInset) {
        const side = rtl ? 'paddingLeft' : 'paddingRight';
        td.style[side] = `${(parseFloat(td.style[side]) || 8) + filterInset}px`;
      }
      if (gridLineColor && sheet.columnWidthSource && style?.fill && style.fill.type !== 'none') td.classList.add('xlsxv-filled');
      if (cell && sheet.columnWidthSource && vertical) td.style.verticalAlign = vertical;
      if (formatted?.alignRight) td.classList.add('xlsxv-number-tabular');
      if (!style?.horizontal && !style?.fillAlignment) {
        if (formatted?.alignRight) td.style.textAlign = 'right';
        else if (cell && value && !formula && (sheet.columnWidthSource || rotation)) {
          if (cell.valueType === 'boolean' || cell.valueType === 'error') td.style.textAlign = 'center';
          else if (cell.valueType === 'date' || (!cell.valueType && value.trim() && Number.isFinite(Number(value)))) {
            td.style.textAlign = 'right';
          } else if (sheet.columnWidthSource) td.style.textAlign = 'left';
        }
      }
      if (formatted?.color && !conditional?.color) td.style.color = formatted.color;
      const dataBar = conditional?.dataBar;
      const iconSet = conditional?.iconSet;
      if (options.fitColumn && cell && !(options.calculationPending && cell.needsCalculation)
        && !outside && (!merge || merge.source.firstColumn === merge.source.lastColumn) && !across && !style?.wrap && !rotation && !spacing
        && !shrink && !style?.fillAlignment && !formatted?.overflow && dataBar?.showValue !== false && iconSet?.showValue !== false) {
        options.fitColumn(column, td, value, formatted, Boolean(iconSet?.icon), cell.valueType);
      }
      const numeralDigits = cell && generalNumberDigits(style?.numberFormat, cell.valueType || formula || rich ? undefined : value);
      let rotationHeight: number | undefined;
      if (rotation && !spacing) {
        const source = merge?.source;
        const sourceHeight = source && rowTracks.before(source.lastRow + 1) - rowTracks.before(source.firstRow) > 1
          ? before(source.lastRow + 1) - before(source.firstRow) : fixed ? height ?? 26 : undefined;
        if (sourceHeight !== undefined) rotationHeight = Math.max(1, sourceHeight - (merge ? 8 : 4));
      }
      let stackedNumber: StackedNumber | undefined;
      const checkNumberWidth = sheet.columnWidthSource && cell && formatted?.text && numeralDigits === undefined
        && (cell.valueType === 'date' || (!cell.valueType && value.trim() && Number.isFinite(Number(value))))
        && !rich && !style?.wrap && !spacing && !across && !shrink && !style?.fillAlignment
        && !td.hasAttribute('aria-busy') && dataBar?.showValue !== false && iconSet?.showValue !== false && !/[\r\n]/.test(formatted.text);
      if (sheet.columnWidthSource && cell && !cell.valueType && value && !formula && !rich
        && (!rotation || (!style?.wrap && !spacing))
        && !shrink && !style?.fillAlignment && !td.hasAttribute('aria-busy') && numeralDigits !== undefined
        && dataBar?.showValue !== false && iconSet?.showValue !== false) {
        const rowBorder = rotationHeight === undefined || merge ? 0
          : Math.max(1, ((parseFloat(td.style.borderTopWidth) || 0) + (parseFloat(td.style.borderBottomWidth) || 0)) / 2);
        const innerHeight = rotationHeight === undefined ? undefined : rotationHeight - rowBorder;
        if (rotation === 255) {
          const text = td.firstChild as Text | null;
          if (text?.nodeType === 3 && !/[\r\n]/.test(display)) {
            stackedNumber = { raw: display, text, displayed: text.data, digits: numeralDigits, height: innerHeight };
          }
        } else {
          const cellStyle = td.style, size = parseFloat(cellStyle.fontSize) || 12;
          const padding = 16 + filterInset + indent * (distributed ? 2 : 1);
          const border = merge ? 0 : Math.max(1, (parseFloat(cellStyle.borderLeftWidth) || 0) / 2 + (parseFloat(cellStyle.borderRightWidth) || 0) / 2);
          const width = widths.before(spanEnd + 1) - widths.before(merge?.source.firstColumn ?? column);
          let available = width - padding - border;
          if (rotation) available = rotatedLineWidth(rotation, available, innerHeight, size, Boolean(rowHeightSource));
          if (iconSet?.icon) available -= 1.3 * size;
          const text = td.textContent ?? '';
          const fitted = (numberWidths ??= createNumberWidthMeasurer(td.ownerDocument)).fitGeneral(td, display, text, available, numeralDigits);
          if (fitted !== text) td.textContent = fitted;
        }
      } else if (checkNumberWidth && !rotation && formatted && !formatted.overflow) {
        const measured = (numberWidths ??= createNumberWidthMeasurer(td.ownerDocument)).measure(td, formatted.text, formatted);
        if (measured !== undefined) {
          const padding = 16 + filterInset + indent * (distributed ? 2 : 1);
          const border = merge ? 0 : Math.max(1, ((parseFloat(td.style.borderLeftWidth) || 0) + (parseFloat(td.style.borderRightWidth) || 0)) / 2);
          const iconWidth = iconSet?.icon ? 1.3 * (style?.fontSize ?? 12) : 0;
          const width = widths.before(spanEnd + 1) - widths.before(merge?.source.firstColumn ?? column) - padding - border - iconWidth;
          if (measured > width + 0.5) {
            formatted = numberOverflow();
            td.replaceChildren();
          }
        }
      }
      let shrunk = false;
      const fit = shrink && !rotation && dataBar?.showValue !== false && iconSet?.showValue !== false;
      if (fit && !phonetic && td.hasChildNodes()) {
        const width = widths.before(spanEnd + 1) - widths.before(merge?.source.firstColumn ?? column);
        const format = rich ? undefined : formatted;
        const measured = format && (format.alignRight || format.spacing?.length)
          ? (numberWidths ??= createNumberWidthMeasurer(td.ownerDocument)).measure(td, format.text, format) : undefined;
        // When the amount fills the available width, only fixed glyph reservations need to be painted.
        const paint = format?.spacing?.length ? () => {
          td.replaceChildren();
          (layoutNumber ??= createNumberLayout(td.ownerDocument))(td, format, false);
        } : undefined;
        shrunk = Boolean((fitText ??= createShrinkTextFitter(td.ownerDocument)).fit(td, width - filterInset, indent, Boolean(rich), Boolean(iconSet?.icon),
          measured === undefined ? undefined : { width: measured, paint }));
      }
      if (formatted?.spacing && !shrunk) {
        if (shrink) td.replaceChildren();
        const append = rich ? (target: HTMLElement, text: string) =>
          appendRichText(target, rich, style, fontStacks, conditional, { text, color: formatted.color }, phonetic, sheet.phoneticStyle) : undefined;
        (layoutNumber ??= createNumberLayout(td.ownerDocument))(td, formatted, formatted.overflow || (!style?.wrap && !/[\r\n]/.test(value)), append);
      }
      let rotatedNumber: ChildNode[] | undefined;
      if (rotation && checkNumberWidth) {
        // Track the numeric content before links and conditional icons are added around it.
        const numberLayout = td.firstElementChild;
        rotatedNumber = Array.from((numberLayout?.classList.contains('xlsxv-number-layout') ? numberLayout : td).childNodes);
      }
      if (fit && phonetic && td.hasChildNodes()) {
        const width = widths.before(spanEnd + 1) - widths.before(merge?.source.firstColumn ?? column);
        (fitText ??= createShrinkTextFitter(td.ownerDocument)).addAnnotated(td, width - filterInset, indent, Boolean(iconSet?.icon), Boolean(rowHeightSource));
      }
      if (cell) renderCell?.(td, cell);
      else renderBlankCell?.(td, merge?.source.firstRow ?? rowIndex, merge?.source.firstColumn ?? column);
      const link = !sheet.showFormulas && !hideZero && !td.hasAttribute('aria-busy') && dataBar?.showValue !== false && iconSet?.showValue !== false
        ? (sheet.hyperlinks?.length ? worksheetLinkAt(sheet.hyperlinks, merge?.source.firstRow ?? rowIndex,
          merge?.source.firstColumn ?? column) : undefined)
          ?? (cell && !options.calculationPending ? formulaWorksheetLink(resolveFormulaLinkTarget(sheet, cell)) : undefined)
        : undefined;
      if (link && (picture || td.textContent || link.display)) {
        const anchor = td.ownerDocument.createElement('a');
        anchor.className = 'xlsxv-worksheet-link';
        if (link.href) {
          anchor.href = link.href;
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer';
          anchor.referrerPolicy = 'no-referrer';
        } else if (link.location) {
          anchor.href = '#xlsx-' + link.location;
          anchor.dataset.xlsxLocation = link.location;
        }
        if (link.tooltip) anchor.title = link.tooltip;
        if (td.textContent) anchor.append(...td.childNodes);
        else if (!picture) anchor.textContent = link.display ?? '';
        td.append(anchor);
      }
      if (distributed && !/\S[ \t]+\S/.test(td.textContent ?? '')) {
        td.style.textAlign = 'center';
        td.style.textAlignLast = '';
      }
      if (style?.fillAlignment && !sheet.showFormulas && !style.wrap && !td.hasAttribute('aria-busy')
        && dataBar?.showValue !== false && iconSet?.showValue !== false && !formatted?.spacing?.some(item => item.kind === 'fill')
        && td.textContent && !/[\r\n]/.test(td.textContent)) {
        const start = widths.before(merge?.source.firstColumn ?? column);
        const end = widths.before(spanEnd + 1);
        const padding = 8 + filterInset + (iconSet?.icon ? 1.3 * (style.fontSize ?? 12) : 0);
        const left = widths.before(merge?.firstColumn ?? leftSource);
        const right = widths.before((merge?.lastColumn ?? rightSource) + 1);
        (textLayout ??= createCellTextLayout(td.ownerDocument)).addFill(td, end - start - padding - (merge || across ? 8 : 9),
          Math.max(0, (rtl ? end - right : left - start) - padding),
          (rtl ? end - Math.max(start, left) : Math.min(end, right) - start) - padding);
      }
      if (iconSet) applyConditionalIcon(td, iconSet.icon, Boolean(formula) || (iconSet.showValue && dataBar?.showValue !== false));
      else if (dataBar && !dataBar.showValue && !formula) {
        const value = td.ownerDocument.createElement('span');
        value.className = 'xlsxv-data-bar-hidden-value';
        value.append(...td.childNodes); td.append(value);
      }
      if (rotation && !spacing && td.hasChildNodes()) {
        td.style.verticalAlign = vertical!;
        const width = widths.before(spanEnd + 1) - widths.before(merge?.source.firstColumn ?? column) - filterInset;
        const host = slot === left ? beforeSpacer! : slot > right ? afterSpacer! : td;
        const overflowPlacement = overflow && !merge && !across && !filterInset && canOverflowRotation(style) && (formula || cell?.valueType === 'text')
          && !dataBar && !iconSet ? overflow.at(column, host, indent) : undefined;
        (textLayout ??= createCellTextLayout(td.ownerDocument)).add(td, {
          rotation, width: Math.max(1, width - 16 - indent * (distributed ? 2 : 1)),
          height: rotationHeight,
          compact: Boolean(rowHeightSource), wrap: style?.wrap, shrink: Boolean(shrink) && !/[\r\n]/.test(td.textContent ?? ''),
          overflow: overflowPlacement, stackedNumber,
          formattedNumber: rotatedNumber && { content: rotatedNumber, overflow: formatted?.overflow }
        });
      } else if (overflow && !sheet.showFormulas && !merge && !across && !filterInset && cell?.valueType === 'text' && canOverflowText(style)
        && !dataBar && !iconSet && !formatted?.spacing && td.hasChildNodes() && !/[\r\n]/.test(td.textContent ?? '')) {
        const host = slot === left ? beforeSpacer! : slot > right ? afterSpacer! : td;
        const placement = overflow.plain(column, host, indent, style?.horizontal);
        if (placement) {
          (textLayout ??= createCellTextLayout(td.ownerDocument)).add(td, {
            rotation: 0, width: widths.width(column), height: fixed ? height ?? 26 : undefined,
            compact: Boolean(rowHeightSource), shrink: false, overflow: placement
          });
        }
      }
      if (across) {
        const host = outside ? beforeSpacer! : td;
        // The anchor can invalidate an old height even when its result is empty.
        host.dataset.acrossAnchor = across.anchor.ref;
        if (td.hasChildNodes()) {
          td.style.verticalAlign = vertical!;
          if (across.anchor.column < paneStart) host.classList.add('xlsxv-frozen-height-source');
          const { clip, content, left: clipLeft } = paintAlignedRange(td, host, across, widths, leftSource, rightSource,
            fixed, Boolean(rowHeightSource), rtl, paneStart);
          if (spacing) {
            Object.assign(clip.style, { position: 'absolute', insetBlock: '0', left: clipLeft, marginLeft: '0', display: 'block', paddingBlock: '0' });
            Object.assign(content.style, { position: 'relative', height: '100%' });
            (verticalLayout ??= createVerticalCellSpacing(td.ownerDocument)).add(td, content, {
              width: widths.before(spanEnd + 1) - widths.before(across.anchor.column) - 16,
              left: 8, padding: fixed ? 2 : rowHeightSource ? 1 : 4, compact: Boolean(rowHeightSource),
              centerSingle: spacing === 'distributed', natural: fixed ? undefined : host,
              inlineRotation, height: fixed ? height : undefined
            });
          }
        }
      }
      if (outside) {
        // A cleared source releases its height. Text outside the clip keeps its last measurement.
        if (!across && !fixed && !td.hasChildNodes()) {
          offscreenTextHeights.set(slot === left ? beforeSpacer! : afterSpacer!, { column, height: 0 });
        }
        continue;
      }
      if (merge) {
        td.classList.add('xlsxv-merged-cell');
        if (merge.source.firstColumn < paneStart) td.classList.add('xlsxv-frozen-height-source');
        const top = rowTracks.before(merge.firstRow), bottom = rowTracks.before(merge.lastRow + 1);
        const sourceTop = rowTracks.before(merge.source.firstRow), sourceBottom = rowTracks.before(merge.source.lastRow + 1);
        if (pane && ((rowIndex >= pane.rowEnd && sourceTop < rowTracks.before(pane.rowEnd))
          || (column >= pane.columnEnd && columnTracks.before(merge.source.firstColumn) < columnTracks.before(pane.columnEnd)))) {
          td.setAttribute('aria-hidden', 'true');
          td.querySelectorAll<HTMLAnchorElement>('a[href]').forEach(anchor => { anchor.tabIndex = -1; });
        }
        const lastColumn = columnTracks.before(merge.lastColumn + 1);
        td.rowSpan = bottom - top; td.colSpan = lastColumn - col + 1;
        td.dataset.mergeRef = cell?.ref ?? `${columnIndexToName(merge.source.firstColumn)}${merge.source.firstRow}`;
        const clip = document.createElement('div'); clip.className = 'xlsxv-merged-clip';
        const content = document.createElement('div'); content.className = 'xlsxv-merged-content';
        const sourceWidth = widths.before(merge.source.lastColumn + 1) - widths.before(merge.source.firstColumn);
        const visibleWidth = widths.before(merge.lastColumn + 1) - widths.before(merge.firstColumn);
        const sourceLeft = rtl ? widths.before(merge.lastColumn + 1) - widths.before(merge.source.lastColumn + 1)
          : widths.before(merge.source.firstColumn) - widths.before(merge.firstColumn);
        const unit = sourceColumns ? 'px' : '%', scale = sourceColumns ? 1 : 100 / visibleWidth;
        const wideMerge = unit === 'px' && sourceWidth > MAX_COLUMN_SCROLL_WIDTH;
        const align = td.style.textAlign;
        // Anchor single-line content. Wrapping, justification and fill use the source box.
        const projectContent = wideMerge && !style?.wrap && !spacing && align !== 'justify' && !style?.fillAlignment
          && !formatted?.spacing?.some(item => item.kind === 'fill');
        const contentWidth = projectContent ? Math.max(visibleWidth, MAX_COLUMN_SCROLL_WIDTH) : sourceWidth;
        const inset = sourceLeft + (sourceWidth - contentWidth) * (align === 'center' ? .5 : align === 'right' ? 1 : 0);
        const contentLeft = projectContent ? Math.max(-contentWidth, Math.min(inset, visibleWidth)) : sourceLeft;
        content.style.width = `calc(${scale * contentWidth}${unit} - var(--xlsxv-merge-padding-inline, 16px))`;
        content.style.left = `calc(${scale * contentLeft}${unit} + var(--xlsxv-merge-padding-left, 8px))`;
        const sourceY = before(merge.source.firstRow);
        const height = before(merge.source.lastRow + 1) - sourceY;
        const fragmentTop = before(merge.firstRow) - sourceY;
        const visibleHeight = before(merge.lastRow + 1) - before(merge.firstRow);
        const tallMerge = unit === 'px' && height > MAX_COLUMN_SCROLL_WIDTH;
        const fragment = wideMerge || tallMerge ? {
          left: -sourceLeft, top: fragmentTop, width: visibleWidth, height: visibleHeight,
          sourceWidth, sourceHeight: height
        } : undefined;
        content.style.setProperty('--xlsxv-merge-paint-height', `${height}px`);
        if (picture) content.style.height = `${Math.min(height, MAX_COLUMN_SCROLL_WIDTH)}px`;
        if (pathImage) {
          if (sourceWidth !== visibleWidth || top !== sourceTop || bottom !== sourceBottom) {
            td.style.backgroundImage = clipPathGradient(pathImage, -sourceLeft / sourceWidth,
              fragmentTop / height, visibleWidth / sourceWidth, visibleHeight / height);
          }
        } else if (patternImage && unit === 'px' && (sourceLeft || fragmentTop)) {
          td.style.backgroundPosition = `${sourceLeft % XLSX_PATTERN_TILE_SIZE}px ${-fragmentTop % XLSX_PATTERN_TILE_SIZE}px`;
        } else if (fragment && style?.fill?.type === 'gradient' && style.fill.gradientType !== 'path' && style.fill.stops?.length) {
          td.style.backgroundImage = clipLinearGradient(style.fill, sourceWidth, height, -sourceLeft, fragmentTop, visibleWidth, visibleHeight);
          td.style.backgroundSize = '100% 100%';
          td.style.backgroundPosition = '0 0';
        } else if (td.style.backgroundImage && td.style.backgroundRepeat === 'no-repeat') {
          td.style.backgroundSize = `${scale * sourceWidth}${unit} ${height}px`;
          td.style.backgroundPosition = `${sourceColumns ? sourceLeft : sourceWidth > visibleWidth ? -100 * sourceLeft / (sourceWidth - visibleWidth) : 0}${unit} ${-fragmentTop}px`;
          td.style.backgroundRepeat = 'no-repeat';
        }
        if (sourceBottom - sourceTop > 1 || fixed) {
          // Keep the flex box within CSS limits and anchor it to the full merge.
          const contentHeight = tallMerge && sheet.columnWidthSource && !spacing ? Math.max(visibleHeight, MAX_COLUMN_SCROLL_WIDTH) : height;
          const verticalInset = -fragmentTop + (height - contentHeight) * (vertical === 'middle' ? .5 : vertical === 'bottom' ? 1 : 0);
          const contentTop = contentHeight === height ? verticalInset : Math.max(-contentHeight, Math.min(verticalInset, visibleHeight));
          content.style.top = `${contentTop}px`;
          content.style.maxHeight = `${contentHeight}px`;
          content.style.setProperty('--xlsxv-merge-source-height', `${contentHeight}px`);
          content.style.setProperty('--xlsxv-merge-image-height', `${Math.max(0, height - 29)}px`);
          if (vertical === 'middle' || vertical === 'bottom') {
            content.classList.add('is-vertically-aligned');
            content.style.justifyContent = vertical === 'middle' ? 'center' : 'flex-end';
          }
        } else clip.classList.add('is-single-row');
        content.append(...td.childNodes); clip.append(content); td.append(clip);
        if (spacing && content.hasChildNodes()) {
          const natural = sourceBottom - sourceTop === 1 && !fixed;
          const spacingFragment = tallMerge && sheet.columnWidthSource
            ? { top: fragmentTop, height: visibleHeight } : undefined;
          if (natural) {
            clip.classList.remove('is-single-row');
            content.style.top = '0';
            content.style.bottom = '0';
          } else if (spacingFragment) {
            content.style.top = '0';
            content.style.height = `${visibleHeight}px`;
            content.style.maxHeight = content.style.height;
          } else content.style.height = `${height}px`;
          (verticalLayout ??= createVerticalCellSpacing(td.ownerDocument)).add(td, content, {
            width: sourceWidth - 16 - indent * (distributed ? 2 : 1), left: 0, padding: 4, compact: Boolean(rowHeightSource),
            centerSingle: spacing === 'distributed', natural: natural ? td : undefined, extraHeight: 8,
            inlineRotation, height: natural ? undefined : height, fragment: spacingFragment
          });
        }
        if (dataBar) appendDataBar(td, dataBar, {
          left: `calc(${scale * sourceLeft}${unit} + 2px)`, width: `calc(${scale * sourceWidth}${unit} - 4px)`,
          top: `${2 - fragmentTop}px`, height: `${Math.max(0, height - 4)}px`
        }, fragment);
        if (style?.diagonal) appendDiagonal(td, style.diagonal, {
          ...(sourceWidth !== visibleWidth ? { left: `${scale * sourceLeft}${unit}`, width: `${scale * sourceWidth}${unit}` } : {}),
          ...(top !== sourceTop || bottom !== sourceBottom ? { top: `${-fragmentTop}px`, height: `${height}px` } : {})
        }, fragment);
        paintMergeBorders(td, merge, mergeIndex!, borders, differential, widths, rowTracks, before,
          sheet.mergeBorderRuns, rtl, textRtl, gridLineColor, trackBorders);
      } else {
        if (spacing && !across && td.hasChildNodes()) {
          td.classList.add('xlsxv-vertical-cell');
          const left = parseFloat(td.style.paddingLeft) || 8, right = parseFloat(td.style.paddingRight) || 8;
          (verticalLayout ??= createVerticalCellSpacing(td.ownerDocument)).add(td, td, {
            width: widths.width(column) - left - right, left, padding: fixed ? 2 : rowHeightSource ? 1 : 4,
            compact: Boolean(rowHeightSource), centerSingle: spacing === 'distributed', natural: fixed ? undefined : td,
            inlineRotation, height: fixed ? height : undefined
          });
        } else if (fixed && !across && td.hasChildNodes()) clipFixedCell(td, vertical);
        else if (sheet.columnWidthSource && !across && !rotation && td.hasChildNodes() && (style?.wrap || phonetic
          || (rich ? /[\r\n]/.test(td.textContent ?? '') : (formula || formatted) && /[\r\n]/.test(formatted?.text ?? formula ?? value))
          || (style?.fontSize ?? 0) > XLSX_MAX_ROW_HEIGHT / 2
          || rich?.runs.some(run => (run.fontSize ?? 0) > XLSX_MAX_ROW_HEIGHT / 2))) {
          const clip = td.ownerDocument.createElement('div');
          clip.className = 'xlsxv-auto-row-clip';
          clip.append(...td.childNodes);
          td.append(clip);
        }
        if (dataBar) appendDataBar(td, dataBar);
        if (style?.diagonal) appendDiagonal(td, style.diagonal);
        paintCellBorderPatterns(td, borders, rtl, trackBorders);
      }
      if (picture) {
        const host = td.querySelector('.xlsxv-worksheet-link')
          ?? td.querySelector('.xlsxv-merged-content') ?? td;
        const frame = td.ownerDocument.createElement('span');
        frame.className = 'xlsxv-cell-picture';
        frame.dataset.xlsxCellImage = picture.part;
        if (filterInset) frame.style.insetInlineEnd = `${filterInset}px`;
        const image = td.ownerDocument.createElement('img');
        image.alt = picture.alt ?? (options.translate?.('Image') ?? 'Image');
        image.decoding = 'async';
        image.hidden = true;
        const fallback = td.ownerDocument.createElement('span');
        fallback.textContent = cell.value;
        frame.append(image, fallback);
        td.classList.add('xlsxv-picture-cell');
        host.append(frame);
      }
      if (!picture && !formula && !outside) {
        const chart = sparkline?.(td.ownerDocument, merge?.source.firstRow ?? rowIndex, merge?.source.firstColumn ?? column);
        if (chart) {
          chart.setAttribute('role', 'img');
          chart.setAttribute('aria-label', options.translate?.('Chart') ?? 'Chart');
          td.classList.add('xlsxv-sparkline-cell');
          if (filterInset) {
            chart.style.setProperty('--xlsxv-sparkline-inset', `${filterInset}px`);
            chart.style[rtl ? 'left' : 'right'] = `${filterInset + 2}px`;
          }
          td.append(chart);
        }
      }
      if (filterInset) appendFilterIndicator(td, filterState === 'active', filter?.sortDescending?.get(column), options.translate);
      paintSelection?.(td, rowIndex, column, merge, merge?.source);
      tr.appendChild(td);
    }
    if (afterSpacer) tr.append(afterSpacer);
    fragment.appendChild(tr);
  }
  fitText?.finish();
  textLayout?.finish();
  verticalLayout?.finish();
  tbody.appendChild(fragment);
}

const headerFilters = new WeakMap<ParsedSheet, ReadonlyMap<number, ParsedAutoFilter[]> | null>();

function filterHeaderRows(sheet: ParsedSheet) {
  if (!sheet.autoFilter && !sheet.tables?.length) return;
  let headers = headerFilters.get(sheet);
  if (headers !== undefined) return headers;
  const rows = new Map<number, ParsedAutoFilter[]>();
  const add = (filter: ParsedAutoFilter | undefined) => {
    if (!filter) return;
    const row = rows.get(filter.firstRow);
    if (row) row.push(filter);
    else rows.set(filter.firstRow, [filter]);
  };
  for (const table of sheet.tables ?? []) add(table.autoFilter);
  add(sheet.autoFilter);
  headers = rows.size ? rows : null;
  headerFilters.set(sheet, headers);
  return headers;
}

function appendFilterIndicator(cell: HTMLTableCellElement, active: boolean, descending: boolean | undefined,
  translate?: (message: string) => string) {
  const icon = cell.ownerDocument.createElement('span');
  icon.className = 'xlsxv-filter-indicator';
  if (active) icon.classList.add('is-active');
  icon.setAttribute('role', 'img');
  const message = active ? 'Filter applied' : 'Filter available';
  let label = translate?.(message) ?? message;
  if (descending !== undefined) {
    icon.dataset.sort = descending ? '↓' : '↑';
    const direction = descending ? 'sorted descending' : 'sorted ascending';
    label += ', ' + (translate?.(direction) ?? direction);
  }
  icon.setAttribute('aria-label', label);
  cell.classList.add('xlsxv-filter-header');
  cell.append(icon);
}

function appendDiagonal(cell: HTMLTableCellElement, { line, up, down }: NonNullable<ParsedCellStyle['diagonal']>,
  geometry?: Partial<Pick<CSSStyleDeclaration, 'top' | 'left' | 'width' | 'height'>>, fragment?: MergeFragment): void {
  if (!line.width || (!up && !down)) return;
  const doc = cell.ownerDocument;
  const clip = doc.createElement('div'), source = doc.createElement('div');
  cell.classList.add('xlsxv-has-diagonal');
  clip.className = 'xlsxv-diagonal-clip';
  clip.setAttribute('aria-hidden', 'true');
  source.className = 'xlsxv-diagonal-source';
  if (geometry && !fragment) Object.assign(source.style, geometry);
  const border = lineStyleToBorder(line);
  for (const direction of ['up', 'down'] as const) if (direction === 'up' ? up : down) {
    const stroke = doc.createElement('span');
    stroke.className = `is-${direction}`;
    let phase = 0;
    if (fragment) {
      const { left, top, width, height, sourceWidth, sourceHeight } = fragment;
      const upward = direction === 'up';
      const y = upward ? sourceHeight - top - height : top;
      // Intersect the two axes in source-line coordinates, with room for the stroke.
      const pad = line.width;
      const start = Math.max(0, (left - pad) / sourceWidth, (y - pad) / sourceHeight);
      const end = Math.min(1, (left + width + pad) / sourceWidth, (y + height + pad) / sourceHeight);
      if (start >= end) continue;
      const middle = (start + end) / 2;
      const dy = upward ? -sourceHeight : sourceHeight;
      const sourceLength = Math.hypot(sourceWidth, sourceHeight);
      stroke.style.left = `${middle * sourceWidth - left}px`;
      stroke.style.top = `${(upward ? 1 - middle : middle) * sourceHeight - top}px`;
      stroke.style.width = `${(end - start) * sourceLength}px`;
      stroke.style.transform = `translate(-50%, -50%) rotate(${Math.atan2(dy, sourceWidth)}rad)`;
      phase = start * sourceLength;
    }
    if (hasSpreadsheetBorderPattern(line)) {
      stroke.style.height = `${line.width}px`;
      stroke.style.backgroundImage = borderPatternImage(line, 'right', phase);
      stroke.style.setProperty('--xlsxv-forced-border', `${line.width}px ${nativePatternStyle(line)} CanvasText`);
    } else stroke.style.borderTop = border;
    source.append(stroke);
  }
  clip.append(source);
  cell.append(clip);
}

function clipFixedCell(cell: HTMLTableCellElement, vertical?: ParsedCellStyle['vertical']): void {
  const clip = cell.ownerDocument.createElement('div');
  clip.className = 'xlsxv-fixed-clip';
  if (vertical === 'middle' || vertical === 'bottom') clip.style.alignContent = vertical === 'middle' ? 'center' : 'end';
  if (cell.style.paddingLeft) { clip.style.paddingLeft = cell.style.paddingLeft; cell.style.paddingLeft = ''; }
  if (cell.style.paddingRight) { clip.style.paddingRight = cell.style.paddingRight; cell.style.paddingRight = ''; }
  const value = cell.ownerDocument.createElement('div');
  value.append(...cell.childNodes);
  clip.append(value);
  cell.append(clip);
}

/** Keep a viewport and overscan in the DOM, indexing sparse rows and wide-sheet cells. */
export class SheetRowWindow {
  readonly table: HTMLTableElement;
  private readonly rows: ParsedRow[];
  private readonly observer?: ResizeObserver;
  private frame: number | null = null;
  private first = 0;
  private last = 0;
  private rowHeight = 26;
  private columnFirst = 0;
  private columnLast = 0;
  private frozenRowEnd = 1;
  private frozenColumnEnd = 1;
  private pendingPosition?: { row?: number; column?: number; top: number; left: number };
  private wide: boolean;
  private rowTracks: VisibleTracks;
  private widths: ColumnWidths;
  private overflowWidths?: ColumnWidths;
  private readonly bestFitWidths?: Map<number, number>;
  private readonly numberWidths?: ReturnType<typeof createNumberWidthMeasurer>;
  private readonly heading: number;
  private readonly zoom: number;
  private measureBestFit?: FitColumn;
  private readonly cellRows = new WeakMap<ParsedRow, ParsedCell[]>();
  private heights?: RowHeights;
  private readonly measurements: SheetRowMeasurements;
  private readonly naturalRowHeights = new WeakMap<HTMLTableRowElement, string>();
  private measuredBody?: HTMLTableSectionElement;
  private previousScrollHeight = 0;
  private destroyed = false;

  constructor(private readonly sheet: ParsedSheet, private readonly grid: HTMLElement, private readonly mount: HTMLElement = grid, private readonly options: SheetRowWindowOptions = {}) {
    this.heading = sheetHeadingOffset(sheet);
    this.zoom = options.zoom ?? 1;
    this.measurements = options.measurements ?? { heights: new Map() };
    const tracks = sheetTracks(sheet);
    // A saved origin can be outside the used range. Wait for the complete sheet before treating unread cells as blank.
    const origin = mount === grid && sheet.columnWidthSource && !options.partialWorksheet
      ? sheet.frozenPane?.topLeft ?? sheet.topLeft : undefined;
    this.rowTracks = tracks.rows;
    if (origin && !sheet.hideUnusedRows && origin.row > tracks.rows.sourceCount) {
      const height = sourceRowHeight(sheet.rowHeightSource, origin.row) ?? this.rowHeight;
      const trailing = Math.max(ROW_BATCH_SIZE, Math.ceil(grid.clientHeight / height));
      const count = Math.min(MAX_XLSX_ROWS, origin.row + trailing - 1);
      this.rowTracks = new VisibleTracks(count, sheet.hiddenRows);
    }
    if (sheet.rowHeights || sheet.rowHeightSource || sheet.cellStyles?.variableHeight) {
      this.heights = new RowHeights(this.rowTracks.sourceCount, sheet.rowHeights, this.measurements.heights, this.rowTracks, sheet.rowHeightSource);
    }
    const rows = sheet.rows;
    this.rows = orderedWorksheetRows.has(rows) || rows.every((row, index) => !index || row.index >= rows[index - 1].index)
      ? rows : [...rows].sort((a, b) => a.index - b.index);
    this.numberWidths = options.numberWidths ?? (sheet.columnWidthSource ? createNumberWidthMeasurer(grid.ownerDocument) : undefined);
    if (this.numberWidths) this.measureBestFit = createBestFitMeasurer(sheet, grid.ownerDocument, this.numberWidths.measure, options.bestFitWidths);
    if (this.measureBestFit) this.bestFitWidths = options.bestFitWidths ?? new Map();
    let columnCount: number | undefined;
    if (origin && origin.column > tracks.columns.sourceCount) {
      const full = this.overflowWidths = columnWidthsFor(sheet, grid.ownerDocument, MAX_XLSX_COLUMNS, this.bestFitWidths);
      const ordinal = full.tracks.before(origin.column) + COLUMN_BATCH_SIZE;
      const buffered = full.tracks.source(Math.min(ordinal, full.tracks.count));
      const viewportEdge = full.at(full.before(origin.column) + grid.clientWidth);
      columnCount = Math.min(MAX_XLSX_COLUMNS, Math.max(origin.column, buffered, viewportEdge));
    }
    this.widths = columnWidthsFor(sheet, grid.ownerDocument, columnCount, this.bestFitWidths);
    this.wide = this.widths.tracks.count > COLUMN_BATCH_SIZE;
    if (mount === grid && (sheet.columnWidthSource || sheet.rightToLeft)) grid.dir = sheet.rightToLeft ? 'rtl' : 'ltr';
    if (this.wide || columnCount !== undefined) {
      this.table = document.createElement('table');
      this.table.className = 'xlsxv-table';
      sizeTable(this.table, sheet, this.widths, this.wide, this.columnWidthLimit);
      this.table.append(this.wide ? document.createElement('thead') : createSheetHeader(sheet, this.widths), document.createElement('tbody'));
    } else this.table = createSheetTable(sheet, 0);
    if (sheet.frozenPane) this.table.classList.add('xlsxv-has-panes', 'xlsxv-custom-borders');
    this.table.setAttribute('aria-rowcount', String(this.rowTracks.sourceCount + this.heading));
    this.table.setAttribute('aria-colcount', String(this.widths.count + this.heading));
    this.table.style.overflowAnchor = 'none';
    if (mount === grid) grid.replaceChildren(this.table);
    else mount.appendChild(this.table);
    const position = options.initialPosition;
    if (position && this.heights && sheet.columnWidthSource && mount === grid) {
      // Establish the native scroll range before resolving or measuring any cells.
      if (this.wide) this.table.tHead!.replaceWith(createSheetHeader(sheet, this.widths, { first: 1, last: 1 }));
      const headerHeight = this.headerHeight;
      this.table.tBodies[0].append(this.spacer(this.scrollTrack(headerHeight).height));
      this.frozenRowEnd = this.firstScrollingRow(headerHeight);
      this.frozenColumnEnd = this.firstScrollingColumn();
      this.previousScrollHeight = grid.scrollHeight;
    } else this.update();
    if (position) this.restoreScrollPosition(position);
    grid.addEventListener('scroll', this.schedule, { passive: true });
    if (this.heights) {
      this.table.addEventListener('load', this.schedule, true);
      this.table.addEventListener('error', this.schedule, true);
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(this.schedule);
      this.observer.observe(grid);
      if (this.heights) {
        this.observer.observe(this.table);
        // Sibling tables can reveal content after this table reaches the bottom.
        if (mount !== grid && mount.parentElement) this.observer.observe(mount.parentElement);
      }
    }
  }

  refresh(reason: 'fonts' | 'values' = 'fonts'): void {
    if (this.destroyed) return;
    if (reason === 'fonts') this.numberWidths?.reset();
    if (reason === 'fonts' && this.sheet.columnWidthSource) {
      const left = this.columnOffset + this.widths.before(this.frozenColumnEnd);
      const column = this.widths.at(left);
      const width = this.widths.width(column);
      const fraction = width ? (left - this.widths.before(column)) / width : 0;
      if (this.measureBestFit) this.measureBestFit = createBestFitMeasurer(this.sheet, this.grid.ownerDocument, this.numberWidths!.measure, this.bestFitWidths);
      this.widths = columnWidthsFor(this.sheet, this.grid.ownerDocument, this.widths.count, this.bestFitWidths);
      this.overflowWidths = undefined;
      sizeTable(this.table, this.sheet, this.widths, this.wide, this.columnWidthLimit);
      this.table.tHead!.replaceWith(createSheetHeader(this.sheet, this.widths,
        this.wide || this.frozenColumnEnd > 1 ? {
          first: this.columnFirst, last: this.columnLast, compressed: this.widths.before(this.widths.count + 1) > this.columnWidthLimit
        } : undefined, this.frozenColumnEnd));
      this.columnOffset = this.widths.before(column) + fraction * this.widths.width(column) - this.widths.before(this.firstScrollingColumn());
    }
    this.first = 0;
    this.update();
  }

  /** Refresh the dimensions of a CSV after the parser appends to its existing rows. */
  refreshCsvDimensions(): void {
    if (this.destroyed) return;
    const tracks = sheetTracks(this.sheet);
    if (tracks.rows === this.rowTracks && tracks.columns === this.widths.tracks) return;
    const headerHeight = this.headerHeight;
    const topInRows = this.grid.scrollTop * this.scrollTrack(headerHeight).scale / this.rowHeight;
    this.rowTracks = tracks.rows;
    if (tracks.columns !== this.widths.tracks) {
      this.widths = columnWidthsFor(this.sheet, this.grid.ownerDocument);
      this.wide = tracks.columns.count > COLUMN_BATCH_SIZE;
      sizeTable(this.table, this.sheet, this.widths, this.wide);
      if (!this.wide) this.table.tHead!.replaceWith(createSheetHeader(this.sheet, this.widths));
      this.columnFirst = this.columnLast = 0;
    }
    this.table.setAttribute('aria-rowcount', String(tracks.rows.sourceCount + this.heading));
    this.table.setAttribute('aria-colcount', String(tracks.columns.sourceCount + this.heading));
    this.update(topInRows);
  }

  scrollPosition(): SheetScrollPosition {
    const headerHeight = this.headerHeight;
    const { scale } = this.scrollTrack(headerHeight);
    // Read the scrolling content directly below and beside the pinned tracks.
    const y = Math.max(0, this.grid.scrollTop * scale) + this.rowOffset(this.frozenRowEnd);
    const x = this.columnOffset + this.widths.before(this.frozenColumnEnd);
    const row = this.heights?.at(y) ?? this.rowTracks.source(Math.floor(y / this.rowHeight) + 1);
    const column = this.widths.at(x);
    const pending = this.pendingPosition;
    const savedRow = pending && Math.abs(pending.top - this.grid.scrollTop) < 1 ? pending.row : undefined;
    const savedColumn = pending && Math.abs(pending.left - this.columnOffset) < 1 ? pending.column : undefined;
    return { row: savedRow ?? row, rowOffset: savedRow ? 0 : y - this.rowOffset(row), column: savedColumn ?? column,
      columnOffset: savedColumn ? 0 : x - this.widths.before(column), columnCount: this.widths.count };
  }

  restoreScrollPosition({ row, rowOffset, column, columnOffset, columnCount }: SheetScrollPosition): void {
    if (this.sheet.columnWidthSource && column > this.widths.count && columnCount && columnCount > this.widths.count) {
      this.setColumnExtent(Math.min(columnCount, MAX_XLSX_COLUMNS));
    }
    const rowInset = () => Math.min(rowOffset, Math.max(0, this.rowOffset(row + 1) - this.rowOffset(row) - 1));
    const scrollTop = (inset: number) => {
      const headerHeight = this.headerHeight;
      return Math.max(0, this.rowOffset(row) + inset - this.rowOffset(this.frozenRowEnd)) / this.scrollTrack(headerHeight).scale;
    };
    const inset = rowInset();
    let top = scrollTop(inset);
    const x = this.widths.before(column) + Math.min(columnOffset, Math.max(0, this.widths.width(column) - 1));
    const left = Math.max(0, x - this.widths.before(this.frozenColumnEnd));
    this.grid.scrollTop = top;
    this.columnOffset = left;
    this.update();
    if (this.heights && inset < rowOffset) {
      // The saved height can clip the inset before the wrapped row enters the window.
      const changed = this.measureRows();
      const measuredTop = scrollTop(rowInset());
      if (changed || measuredTop !== top) {
        if (changed) this.first = 0;
        top = measuredTop;
        this.grid.scrollTop = top;
        this.update();
      }
    }
    if (this.sheet.frozenPane || this.sheet.topLeft) {
      // A later worksheet batch may extend a saved origin that currently clamps at the edge.
      this.pendingPosition = {
        row: row > this.rowTracks.sourceCount || top - this.grid.scrollTop > 1 ? row : undefined,
        column: column > this.widths.count || this.mapColumnOffset(left, true) - this.columnScrollLeft > 1 ? column : undefined,
        top: this.grid.scrollTop, left: this.columnOffset
      };
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.grid.removeEventListener('scroll', this.schedule);
    this.table.removeEventListener('load', this.schedule, true);
    this.table.removeEventListener('error', this.schedule, true);
    this.observer?.disconnect();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  private readonly schedule = () => {
    if (this.frame !== null || this.destroyed) return;
    this.frame = requestAnimationFrame(() => { this.frame = null; this.update(); });
  };

  private orderedCells(row: ParsedRow): ParsedCell[] {
    let cells = this.cellRows.get(row);
    if (!cells) {
      const source = row.cells;
      cells = source.every((cell, index) => !index || cell.column >= source[index - 1].column)
        ? source : [...source].sort((a, b) => a.column - b.column);
      this.cellRows.set(row, cells);
    }
    return cells;
  }

  private measureRows(): boolean {
    const heights = this.heights;
    if (!heights) return false;
    const bodies = this.table.tBodies, body = bodies[bodies.length - 1];
    const xlsx = this.sheet.columnWidthSource && this.columnFirst > 0;
    const measureNatural = xlsx && this.measuredBody !== body;
    this.measuredBody = xlsx ? body : undefined;
    const xlsxLayout = this.sheet.rowHeightSource || this.sheet.cellStyles?.variableHeight;
    const view = this.table.ownerDocument.defaultView;
    const reset: Array<[HTMLTableRowElement, number]> = [];
    const rows = (bodies.length > 1 ? this.table : body).querySelectorAll<HTMLTableRowElement>('tr[aria-rowindex]');
    if (measureNatural) {
      // Clear the saved DOM floor for this pass while retaining heights from other columns in the index.
      for (const row of rows) {
        const natural = this.naturalRowHeights.get(row);
        if (natural === undefined) continue;
        reset.push([row, Number(row.getAttribute('aria-rowindex')) - this.heading]);
        row.style.height = natural;
      }
    }
    let changed = false;
    const split = xlsx && this.wide && this.frozenColumnEnd > 1
      ? [] as { row: HTMLTableRowElement; index: number; height: number }[] : undefined;
    const measureCells = xlsx && this.wide && this.sheet.rowHeightSource && !this.options.renderCell && !this.options.renderBlankCell;
    // Only rows covered by the same spanning cell share its height constraints.
    let spanningRows: Set<Element> | undefined;
    if (measureCells) for (const cell of this.table.querySelectorAll<HTMLTableCellElement>('tbody td[rowspan]:not([rowspan="1"])')) {
      let row: Element | null = cell.parentElement;
      for (let remaining = cell.rowSpan; row && remaining > 0; remaining--) {
        (spanningRows ??= new Set()).add(row);
        row = row.nextElementSibling;
      }
    }
    const customBorders = this.table.classList.contains('xlsxv-custom-borders');
    const borderedRows = measureCells && customBorders
      ? [] as { row: HTMLTableRowElement; index: number; height: number }[] : undefined;
    const cellPadding = customBorders ? 2 : 3;
    const readHeight = (row: HTMLTableRowElement) => {
      if (!xlsxLayout) return row.getBoundingClientRect().height / this.zoom;
      // The used height retains subpixels without depending on the row's distant Y coordinate.
      const pixels = row.offsetHeight;
      return pixels && (parseFloat(view?.getComputedStyle(row).height ?? '') || pixels);
    };
    const save = (row: HTMLTableRowElement, index: number, natural: number, scrolling = natural, cells?: RowHeightMeasurement[]) => {
      const minimum = heights.minimum(index);
      const height = xlsx && this.wide ? this.mergeRowHeightMeasurements(row, index, natural, scrolling, minimum, cells) : natural;
      if (!heights.set(index, height)) return;
      const updated = heights.height(index);
      if (xlsx && updated === minimum) this.measurements.heights.delete(index);
      else this.measurements.heights.set(index, updated);
      changed = true;
    };
    const measureRow = (row: HTMLTableRowElement, index: number, height: number, measureBorders = false) => {
      const minimum = heights.minimum(index);
      const grows = height - minimum >= .25;
      const scrolling = grows && measureCells && view && !spanningRows?.has(row)
        ? this.readScrollingCellHeights(row, view, cellPadding, minimum, measureBorders) : undefined;
      if (split && grows && row.querySelector(`:scope > ${frozenHeightCell}`)) {
        if (!scrolling || scrolling.height > height + .25) split.push({ row, index, height });
        else save(row, index, height, Math.min(height, scrolling.height), scrolling.cells);
      } else {
        // Preserve native layout as the fallback for coupled or unsupported cell boxes.
        const cells = scrolling && Math.abs(height - scrolling.height) < .25 ? scrolling.cells : undefined;
        save(row, index, height, height, cells);
      }
    };
    for (const row of rows) {
      const index = Number(row.getAttribute('aria-rowindex')) - this.heading;
      if (fixedRowHeight(this.sheet.rowHeightSource, index)) continue;
      const height = readHeight(row);
      if (height <= 0 || (xlsx && !measureNatural && height <= heights.height(index))) continue;
      if (borderedRows && height - heights.minimum(index) >= .25 && !spanningRows?.has(row)) borderedRows.push({ row, index, height });
      else measureRow(row, index, height);
    }
    if (borderedRows?.length) {
      // Attach the padding-box probes together to avoid alternating layout writes and reads.
      for (const { row } of borderedRows) row.classList.add('xlsxv-measure-cell-borders');
      try {
        for (const { row, index, height } of borderedRows) measureRow(row, index, height, true);
      } finally { for (const { row } of borderedRows) row.classList.remove('xlsxv-measure-cell-borders'); }
    }
    if (split?.length) {
      // Frozen cells always reflow in the live row. Cache only the scrolling cells' independent height.
      const probes = measureCells && split.length < rows.length && !split.some(({ row }) => spanningRows?.has(row))
        ? split.map(({ row }) => row) : [this.table];
      for (const probe of probes) probe.classList.add('xlsxv-measure-scrolling-rows');
      try {
        if (!measureNatural) for (const { row, index } of split) {
          const natural = this.naturalRowHeights.get(row);
          if (natural === undefined) continue;
          reset.push([row, index]);
          row.style.height = natural;
        }
        for (const { row, index, height } of split) save(row, index, height, Math.min(height, readHeight(row)));
      } finally { for (const probe of probes) probe.classList.remove('xlsxv-measure-scrolling-rows'); }
    }
    for (const [row, index] of reset) row.style.height = `${heights.height(index)}px`;
    return changed;
  }

  private readScrollingCellHeights(row: HTMLTableRowElement, view: Window, padding: number, minimum: number, measureBorders: boolean) {
    let height = parseFloat(this.naturalRowHeights.get(row) ?? row.style.height) || 1;
    const cells = row.cells;
    const measurements: RowHeightMeasurement[] = [];
    for (let i = this.heading; i < cells.length; i++) {
      const cell = cells[i], classes = cell.classList;
      if (cell.matches(frozenHeightCell)) continue;
      const spacer = classes.contains('xlsxv-column-spacer');
      if (spacer) {
        const overflow = offscreenTextHeights.get(cell);
        if (overflow) {
          height = Math.max(height, overflow.height);
          if (overflow.height - minimum >= .25) {
            measurements.push({ first: overflow.column, last: overflow.column, height: overflow.height });
          }
          continue;
        }
        if (!cell.hasChildNodes()) continue;
      } else if (!classes.contains('xlsxv-cell') || (!measureBorders && (cell.style.borderTop || cell.style.borderBottom))) return;
      if (!cell.hasChildNodes() && !measureBorders) {
        height = Math.max(height, padding);
        continue;
      }
      let contentNode: ChildNode | undefined;
      for (let child = cell.firstChild; child; child = child.nextSibling) {
        // These elements paint inside the cell without contributing to its natural height.
        if (child.nodeType === 1 && (child as Element).matches(cellPaintOverlay)) continue;
        if (contentNode) return;
        contentNode = child;
      }
      // Worksheet links wrap the row clip after cell layout. Measure the clip
      // inside the link instead of treating the anchor itself as an unknown
      // block, which would discard the automatic row-height measurement.
      const measuredNode = contentNode?.nodeType === 1 && (contentNode as Element).matches('.xlsxv-worksheet-link')
        && contentNode.childNodes.length === 1 ? contentNode.firstChild : contentNode;
      const clip = measuredNode?.nodeType === 1 ? measuredNode as HTMLElement : undefined;
      const mergeRef = clip?.classList.contains('is-single-row') ? cell.dataset.mergeRef : undefined;
      const acrossAnchor = clip?.classList.contains('xlsxv-center-across') && clip.style.position !== 'absolute'
        ? cell.dataset.acrossAnchor : undefined;
      if (spacer && !acrossAnchor) return;
      const style = measureBorders || spacer ? view.getComputedStyle(cell) : undefined;
      const content = clip && (mergeRef || acrossAnchor || clip.matches('.xlsxv-auto-row-clip, .xlsxv-rotated-text')) ? parseFloat(view.getComputedStyle(clip).height)
        : measuredNode?.nodeType === 3 ? parseFloat((style ?? view.getComputedStyle(cell)).lineHeight) : measuredNode ? NaN : 0;
      // The inset probe uses the padding box, after the browser resolves collapsed borders.
      const border = style && !spacer ? Math.max(0, parseFloat(style.height) - parseFloat(view.getComputedStyle(cell, '::before').height)) : 0;
      const space = style ? parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + border : padding - (mergeRef ? 2 : 0);
      const cellHeight = space + content;
      if (!Number.isFinite(cellHeight)) return;
      height = Math.max(height, cellHeight);
      if (cellHeight - minimum >= .25) {
        const column = spacer ? this.columnFirst : Number(cell.getAttribute('aria-colindex')) - this.heading;
        const measurement: RowHeightMeasurement = { first: column, last: column, height: cellHeight };
        const rangeAnchor = mergeRef ?? acrossAnchor;
        if (rangeAnchor) measurement.rangeAnchor = rangeAnchor;
        measurements.push(measurement);
      }
    }
    return { height, cells: measurements };
  }

  private mergeRowHeightMeasurements(row: HTMLTableRowElement, index: number, height: number, scrollingHeight: number,
    minimum: number, cells?: RowHeightMeasurement[]): number {
    const { columnFirst, columnLast, frozenColumnEnd } = this;
    const ranges = this.measurements.columnRanges;
    const previous = ranges?.get(index);
    const grows = scrollingHeight - minimum >= .25;
    if (!previous && !grows) return height;
    // Both clipped ranges measure their content at the full source width.
    const visibleRanges = previous?.some(entry => entry.rangeAnchor) ? new Set(Array.from(
      row.querySelectorAll<HTMLElement>(':scope > [data-merge-ref], :scope > [data-across-anchor]'),
      element => element.dataset.mergeRef ?? element.dataset.acrossAnchor)) : undefined;
    const overflowColumns = previous && new Set(Array.from(
      row.querySelectorAll<HTMLTableCellElement>(':scope > .xlsxv-column-spacer'), cell => offscreenTextHeights.get(cell)?.column));
    // A resized host can pin columns that previously contributed to a scrolling window.
    const measurements = (previous ?? []).filter(entry => {
      if (entry.first < frozenColumnEnd) return false;
      if (entry.rangeAnchor) return !visibleRanges?.has(entry.rangeAnchor);
      if (entry.first === entry.last && overflowColumns?.has(entry.first)) return false;
      return entry.first < columnFirst || entry.last > columnLast;
    });
    if (cells) measurements.push(...cells);
    else if (grows) {
      let first = columnLast, last = columnFirst;
      for (const cell of row.cells) {
        if (cell.tagName !== 'TD' || (!cell.hasChildNodes() && !cell.style.borderTop && !cell.style.borderBottom)) continue;
        if (cell.matches(frozenHeightCell)) continue;
        if (cell.classList.contains('xlsxv-column-spacer') && !cell.hasChildNodes()) continue;
        const col = Number(cell.getAttribute('aria-colindex')) - this.heading;
        if (col < columnFirst || cell.rowSpan > 1 || cell.colSpan > 1) {
          first = columnFirst; last = columnLast;
          break;
        }
        first = Math.min(first, col);
        last = Math.max(last, col);
      }
      measurements.push({ first: first <= last ? first : columnFirst, last: first <= last ? last : columnLast, height: scrollingHeight });
    }
    if (measurements.length) (this.measurements.columnRanges ??= new Map()).set(index, measurements);
    else ranges?.delete(index);
    return measurements.reduce((tallest, entry) => Math.max(tallest, entry.height), height);
  }

  private rowOffset(row: number): number {
    return this.heights?.before(row) ?? this.rowTracks.before(row) * this.rowHeight;
  }

  private get headerHeight(): number {
    return this.heading ? this.table.tHead!.getBoundingClientRect().height / this.zoom || 26 : 0;
  }

  private firstScrollingRow(headerHeight: number): number {
    const count = this.sheet.frozenPane?.rows;
    if (!count) return 1;
    // Preserve space for scrollable content in a small viewport.
    const available = Math.max(0, this.grid.clientHeight - headerHeight - this.rowHeight);
    const row = this.heights?.at(available) ?? this.rowTracks.source(Math.floor(available / this.rowHeight) + 1);
    return Math.min(count + 1, this.rowTracks.sourceCount + 1, row + Number(this.rowOffset(row + 1) <= available));
  }

  private firstScrollingColumn(): number {
    const count = this.sheet.frozenPane?.columns;
    if (!count) return 1;
    const available = Math.max(0, this.grid.clientWidth - this.heading * ROW_HEADER_WIDTH - 48);
    const column = this.widths.at(available);
    return Math.min(count + 1, this.widths.count + 1, column + Number(this.widths.before(column + 1) <= available));
  }

  private get columnWidthLimit(): number {
    return this.wide && this.mount === this.grid && this.sheet.columnWidthSource ? MAX_COLUMN_SCROLL_WIDTH / Math.max(1, this.zoom) : Infinity;
  }

  private get columnScrollLeft(): number {
    return Math.max(0, this.grid.scrollLeft * (this.sheet.rightToLeft ? -1 : 1));
  }

  private mapColumnOffset(offset: number, toPhysical: boolean): number {
    const logical = this.widths.before(this.widths.count + 1), physical = this.columnWidthLimit;
    if (logical <= physical) return offset;
    const viewport = Math.max(0, this.grid.clientWidth - this.heading * ROW_HEADER_WIDTH);
    const physicalEnd = Math.max(1, physical - viewport), logicalEnd = logical - viewport;
    const from = toPhysical ? logicalEnd : physicalEnd, to = toPhysical ? physicalEnd : logicalEnd;
    // Keep the visible window and its overscan at full size near each end.
    const edge = Math.min(physicalEnd / 4, viewport + this.widths.widest * COLUMN_BATCH_SIZE);
    if (offset <= edge) return offset;
    if (offset >= from - edge) return to - Math.max(0, from - offset);
    return edge + (offset - edge) * (to - 2 * edge) / (from - 2 * edge);
  }

  private get columnOffset(): number {
    return this.mapColumnOffset(this.columnScrollLeft, false);
  }

  private set columnOffset(offset: number) {
    const physical = this.mapColumnOffset(offset, true);
    this.grid.scrollLeft = this.sheet.rightToLeft ? -physical : physical;
  }

  private setColumnExtent(count: number): void {
    this.widths = count === this.overflowWidths?.count ? this.overflowWidths
      : columnWidthsFor(this.sheet, this.grid.ownerDocument, count, this.bestFitWidths);
    this.wide = this.widths.tracks.count > COLUMN_BATCH_SIZE;
    this.columnFirst = this.columnLast = 0;
    sizeTable(this.table, this.sheet, this.widths, this.wide, this.columnWidthLimit);
    this.table.setAttribute('aria-colcount', String(count + this.heading));
  }

  private extendTextColumns(right: number): boolean {
    if (!right || !this.sheet.columnWidthSource || this.widths.count >= MAX_XLSX_COLUMNS || right <= this.widths.before(this.widths.count + 1)) return false;
    const all = this.overflowWidths ??= columnWidthsFor(this.sheet, this.grid.ownerDocument, MAX_XLSX_COLUMNS, this.bestFitWidths);
    const count = all.at(Math.ceil(right) - 1);
    if (count <= this.widths.count || count > MAX_XLSX_COLUMNS) return false;
    this.setColumnExtent(count);
    return true;
  }

  private scrollTrack(headerHeight: number): { height: number; scale: number } {
    const logicalHeight = this.rowOffset(this.rowTracks.sourceCount + 1);
    const limit = this.mount === this.grid && logicalHeight > 1_000_000 ? scrollHeightLimit(this.grid.ownerDocument) : Infinity;
    // Sticky table sections and hit testing saturate before the scroll height does.
    const stickyLimit = this.sheet.frozenPane || this.sheet.topLeft ? 8_000_000 : Infinity;
    const height = Math.min(logicalHeight, Math.min(limit, stickyLimit) / Math.max(1, this.zoom));
    const visible = Math.max(0, this.grid.clientHeight - headerHeight);
    return { height, scale: height < logicalHeight ? (logicalHeight - visible) / Math.max(1, height - visible) : 1 };
  }

  private update(topInRows?: number): void {
    if (this.destroyed) return;
    if (!this.heights) {
      // Far-offscreen client rectangles lose precision at million-row offsets.
      const measured = this.table.querySelector<HTMLTableRowElement>('tbody tr:not(.xlsxv-spacer)')?.offsetHeight;
      if (measured && measured !== this.rowHeight) { this.rowHeight = measured; this.first = 0; }
    }
    // Numbers mounts several tables (and headings) inside one scroll viewport.
    const viewport = this.mount === this.grid ? undefined : this.grid.getBoundingClientRect();
    const bounds = viewport || this.heights ? this.table.getBoundingClientRect() : undefined;
    const scrollTop = this.grid.scrollTop;
    const top = viewport && bounds ? viewport.top + this.grid.clientTop - bounds.top : scrollTop;
    let left = viewport && bounds ? viewport.left + this.grid.clientLeft - bounds.left : this.columnOffset;
    let restoreLeft = false;
    const atRight = this.measureBestFit && left > 0 && this.columnScrollLeft + this.grid.clientWidth >= this.grid.scrollWidth - 1;
    const rowTracks = this.rowTracks;
    const { columnWidths, columnCount: sourceColumnCount } = this.sheet;
    const total = rowTracks.count, end = rowTracks.sourceCount + 1;
    const headerHeight = this.headerHeight;
    const frozen = Boolean(this.sheet.frozenPane);
    const savedView = frozen || Boolean(this.sheet.topLeft);
    let track = this.scrollTrack(headerHeight);
    const logicalTop = topInRows === undefined ? undefined : topInRows * this.rowHeight;
    let rowTop = logicalTop ?? (frozen ? top * track.scale + this.rowOffset(this.frozenRowEnd)
      : track.scale > 1 ? top * track.scale : top - (this.heights ? headerHeight : 0));
    let restoreTop = logicalTop === undefined ? undefined : logicalTop / track.scale;
    const atBottom = scrollTop > 0 && this.grid.clientHeight > 0 && this.previousScrollHeight > 0
      && scrollTop + this.grid.clientHeight >= this.previousScrollHeight - 2;
    if (this.heights) {
      const y = Math.max(0, rowTop), oldTotal = this.heights.before(end);
      const anchor = y >= oldTotal ? end : this.heights.at(y), oldOffset = this.heights.before(anchor);
      let changed = false;
      if (!this.sheet.columnWidthSource) {
        const width = columnWidths ? this.widths.before(Math.max(1, sourceColumnCount) + 1)
          : (this.table.querySelector('.xlsxv-col-header')?.getBoundingClientRect().width ?? 0) / this.zoom;
        if (width > 0 && this.measurements.width !== undefined && Math.abs(width - this.measurements.width) > .5) {
          this.measurements.heights.clear();
          this.heights = new RowHeights(rowTracks.sourceCount, this.sheet.rowHeights, undefined, rowTracks, this.sheet.rowHeightSource);
          for (const row of this.table.querySelectorAll<HTMLTableRowElement>('tbody tr[aria-rowindex]')) {
            row.style.height = `${this.heights.height(Number(row.getAttribute('aria-rowindex')) - this.heading)}px`;
          }
          changed = true;
        }
        if (width > 0) this.measurements.width = width;
      }
      // After a refresh, measure the rebuilt XLSX rows with their new fonts and widths.
      if (!this.sheet.columnWidthSource || this.first > 0) changed = this.measureRows() || changed;
      if (changed) {
        const within = y - oldOffset;
        const delta = this.heights.before(anchor) - oldOffset
          + (anchor < end ? Math.min(within, Math.max(0, this.heights.height(anchor) - 1)) - within : 0);
        const nextTrack = this.scrollTrack(headerHeight);
        if (frozen) {
          rowTop = Math.max(this.rowOffset(this.frozenRowEnd), y + delta);
          restoreTop = (rowTop - this.rowOffset(this.frozenRowEnd)) / nextTrack.scale;
        } else if (track.scale > 1 || nextTrack.scale > 1) {
          rowTop = Math.max(0, y + delta);
          restoreTop = nextTrack.scale > 1 ? rowTop / nextTrack.scale : rowTop + headerHeight;
        } else {
          this.grid.scrollTop = (this.mount === this.grid ? top : this.grid.scrollTop) + delta;
          rowTop += delta;
        }
        track = nextTrack; this.first = 0;
      }
    }
    const rowEnd = this.firstScrollingRow(headerHeight), pinnedRows = rowTracks.before(rowEnd);
    const pinnedHeight = this.rowOffset(rowEnd);
    if (savedView && track.scale > 1 && logicalTop === undefined) {
      const trackEnd = Math.max(0, track.height - Math.max(0, this.grid.clientHeight - headerHeight));
      const atTableBottom = viewport && bounds && top < bounds.height && top >= trackEnd - 1;
      // A row can grow while the thumb stays at the physical end of the track.
      if (atBottom || atTableBottom) {
        restoreTop = atTableBottom ? Math.max(top, trackEnd) : trackEnd;
        rowTop = restoreTop * track.scale + this.rowOffset(this.frozenRowEnd);
      }
    }
    if (frozen) rowTop += pinnedHeight - this.rowOffset(this.frozenRowEnd);
    const visibleHeight = Math.max(0, this.grid.clientHeight - (frozen ? headerHeight + pinnedHeight : 0));
    const rowAt = (pixel: number) => this.heights?.at(pixel) ?? rowTracks.source(Math.floor(pixel / this.rowHeight) + 1);
    const rowAtTop = this.heights ? rowTracks.before(this.heights.at(Math.max(0, rowTop))) + 1 : Math.floor(rowTop / this.rowHeight) + 1;
    const visibleCount = this.sheet.rowHeightSource && this.heights
      ? rowTracks.before(this.heights.at(Math.max(0, rowTop) + visibleHeight)) - rowAtTop + 2
      : Math.ceil(visibleHeight / this.rowHeight);
    const count = Math.max(ROW_BATCH_SIZE, visibleCount + 20);
    let firstOrdinal = Math.min(Math.max(pinnedRows + 1, rowAtTop - 10), Math.max(pinnedRows + 1, total - count + 1));
    const physicalTop = restoreTop ?? top;
    const start = rowTop - physicalTop;
    if (savedView && track.scale > 1 && this.rowOffset(rowTracks.source(firstOrdinal)) < start) {
      const row = rowAt(start);
      firstOrdinal = Math.min(rowAtTop, rowTracks.before(row) + 1 + Number(this.rowOffset(row) < start));
    }
    let lastOrdinal = Math.min(total, firstOrdinal + count - 1);
    const lastOffset = start + track.height - pinnedHeight;
    if (savedView && track.scale > 1 && this.rowOffset(rowTracks.source(lastOrdinal) + 1) > lastOffset + 1) {
      // Remove trailing overscan before it displaces visible rows on the compressed track.
      const row = rowAt(lastOffset);
      lastOrdinal = Math.min(total, Math.max(rowAtTop, rowTracks.before(row) + Number(this.rowOffset(row + 1) <= lastOffset + 1)));
    }
    const first = rowTracks.source(firstOrdinal), last = total ? rowTracks.source(lastOrdinal) : 0;
    let before = this.rowOffset(first) - pinnedHeight, after = this.rowOffset(end) - this.rowOffset(last + 1);
    if (track.scale > 1) {
      // Compress only unmounted rows. Align full-height visible rows to the logical scroll position.
      const empty = Math.max(0, track.height - (this.rowOffset(last + 1) - before));
      before = Math.max(0, Math.min(empty, before + physicalTop - (rowTop - pinnedHeight)));
      after = empty - before;
    }
    let restoreFocus: (() => void) | undefined;
    for (;;) {
      const columnTracks = this.widths.tracks;
      const columnEnd = this.firstScrollingColumn(), pinnedColumns = columnTracks.before(columnEnd);
      const visibleFirst = columnTracks.before(this.widths.at(left + this.widths.before(columnEnd))) + 1;
      const visibleLast = columnTracks.before(this.widths.at(left + Math.max(0, this.grid.clientWidth - this.heading * ROW_HEADER_WIDTH))) + 1;
      const columnCount = Math.max(COLUMN_BATCH_SIZE, visibleLast - visibleFirst + 1 + 8);
      const firstColumnOrdinal = this.wide ? Math.min(Math.max(pinnedColumns + 1, visibleFirst - 4),
        Math.max(pinnedColumns + 1, columnTracks.count - columnCount + 1)) : pinnedColumns + 1;
      const firstColumn = this.wide || pinnedColumns ? columnTracks.source(firstColumnOrdinal) : 1;
      const lastColumn = this.wide ? columnTracks.source(Math.min(columnTracks.count, firstColumnOrdinal + columnCount - 1)) : columnTracks.sourceCount;
      const compressed = this.widths.before(this.widths.count + 1) > this.columnWidthLimit;
      if (compressed) {
        const start = this.widths.before(firstColumn), end = this.widths.before(lastColumn + 1);
        const pinned = this.widths.before(columnEnd), physicalLeft = this.mapColumnOffset(left, true);
        const empty = Math.max(0, this.columnWidthLimit - pinned - (end - start));
        const before = Math.max(0, Math.min(empty, start - pinned - (left - physicalLeft)));
        this.table.style.setProperty('--xlsxv-columns-before', `${before}px`);
        this.table.style.setProperty('--xlsxv-columns-after', `${empty - before}px`);
      }
      if (first === this.first && last === this.last && firstColumn === this.columnFirst && lastColumn === this.columnLast
        && rowEnd === this.frozenRowEnd && columnEnd === this.frozenColumnEnd) {
        if (track.scale > 1 || logicalTop !== undefined) {
          const bodies = this.table.tBodies, rows = bodies[bodies.length - 1].rows;
          rows[0].cells[0].style.height = `${before}px`;
          rows[rows.length - 1].cells[0].style.height = `${after}px`;
        }
        break;
      }
      const columns: ColumnWindow | undefined = this.wide || pinnedColumns || columnTracks.count < columnTracks.sourceCount
        ? { first: firstColumn, last: lastColumn, compressed, cells: row => this.orderedCells(row) } : undefined;
      const body = document.createElement('tbody');
      const pinned = pinnedRows ? document.createElement('tbody') : undefined;
      const xlsxHeights = this.sheet.columnWidthSource && this.heights;
      let right = 0;
      const fitWidths = this.bestFitWidths, measure = this.measureBestFit;
      let widened: Set<number> | undefined;
      const calculationPending = this.options.calculationPending?.();
      const fitColumn: AppendRowsOptions['fitColumn'] = fitWidths && measure ? (...args) => {
        const [column] = args;
        const width = measure(...args);
        if (width <= this.widths.width(column) || width <= (fitWidths.get(column) ?? 0)) return;
        fitWidths.set(column, width);
        (widened ??= new Set()).add(column);
      } : undefined;
      const append = (body: HTMLTableSectionElement, first: number, last: number) => {
        const rows = () => windowItems(this.rows, rowTracks, first, last, rowIndex);
        const options: AppendRowsOptions = { widths: this.widths, columns, rowTracks, renderCell: this.options.renderCell, renderBlankCell: this.options.renderBlankCell,
          rowHeight: xlsxHeights ? row => xlsxHeights.minimum(row) : this.heights ? row => this.heights!.height(row) : undefined,
          rowOffset: row => this.rowOffset(row), clipMerges: true, calculationPending,
          savedConditionalValues: this.options.savedConditionalValues,
          extendColumns: end => { right = Math.max(right, end); }, pane: frozen ? { rowEnd, columnEnd } : undefined,
          fitColumn, numberWidths: this.numberWidths, translate: this.options.translate };
        appendRows(body, this.sheet, first, last, rows(), options);
        if (pinnedColumns && columns) {
          const start = document.createElement('tbody');
          appendRows(start, this.sheet, first, last, rows(), { ...options, columns: { ...columns, first: 1, last: columnEnd - 1 },
            pane: { rowEnd, columnEnd, pinnedColumns: true } });
          // One native row keeps both column ranges aligned as its content reflows.
          for (const [index, row] of Array.from(start.rows).entries()) {
            const target = body.rows[index];
            if (parseFloat(row.style.height) > (parseFloat(target.style.height) || 0)) target.style.height = row.style.height;
            if (this.heading) target.cells[0].after(...Array.from(row.cells).slice(1));
            else target.prepend(...Array.from(row.cells));
          }
        }
      };
      withFormulaTime(this.sheet, () => withTextMeasurementScope(() => {
        if (pinned) append(pinned, 1, rowEnd - 1);
        append(body, first, last);
      }));
      if (widened && fitWidths) {
        const x = left + this.widths.before(columnEnd);
        const column = this.widths.at(x), inset = x - this.widths.before(column);
        for (const changed of widened) this.widths.widen(changed, fitWidths.get(changed)!);
        this.overflowWidths = undefined;
        this.columnFirst = this.columnLast = 0;
        sizeTable(this.table, this.sheet, this.widths, this.wide, this.columnWidthLimit);
        left = Math.max(0, atRight ? this.heading * ROW_HEADER_WIDTH + this.widths.before(this.widths.count + 1) - this.grid.clientWidth
          : this.widths.before(column) + inset - this.widths.before(this.firstScrollingColumn()));
        restoreLeft = true;
        continue;
      }
      // Measure source labels before committing the horizontal window. Growth adds only blank columns at the end.
      if (this.extendTextColumns(right)) {
        if (this.widths.before(this.widths.count + 1) > this.columnWidthLimit) restoreLeft = true;
        continue;
      }
      const mountedBodies = pinned ? [pinned, body] : [body];
      const rowOffset = (row: number) => this.rowOffset(row);
      resolveSharedPatternBorders(this.sheet, this.widths, mountedBodies, this.table, rowOffset);
      suppressFilledGridlines(this.sheet, this.widths, mountedBodies, rowOffset);
      if (xlsxHeights) {
        for (const row of pinned ? [...pinned.rows, ...body.rows] : body.rows) {
          const index = Number(row.getAttribute('aria-rowindex')) - this.heading;
          const previous = this.measurements.heights.get(index);
          if (previous === undefined || previous <= (Number.parseFloat(row.style.height) || 0)) continue;
          // Offscreen labels can set a row minimum during rendering.
          this.naturalRowHeights.set(row, row.style.height);
          row.style.height = `${previous}px`;
        }
      }
      if (firstColumn !== this.columnFirst || lastColumn !== this.columnLast || columnEnd !== this.frozenColumnEnd) {
        this.table.tHead!.replaceWith(createSheetHeader(this.sheet, this.widths, columns, columnEnd));
      }
      this.first = first; this.last = last;
      this.columnFirst = firstColumn; this.columnLast = lastColumn;
      this.frozenRowEnd = rowEnd; this.frozenColumnEnd = columnEnd;
      body.prepend(this.spacer(before));
      body.append(this.spacer(after));
      if (pinned) {
        pinned.classList.add('xlsxv-frozen-rows');
        pinned.style.top = `${this.headerHeight}px`;
      }
      const bodies = this.table.tBodies;
      restoreFocus = rememberWorksheetFocus(this.table);
      // Measure above so layout cannot clamp scrolling while the frozen rows are detached.
      if (bodies.length > 1) bodies[0].remove();
      if (pinned) bodies[0].replaceWith(pinned, body);
      else bodies[0].replaceWith(body);
      if (xlsxHeights) this.schedule();
      break;
    }
    // The browser can clamp to a fractional endpoint even when scrollHeight is rounded.
    if (logicalTop === undefined && atBottom && (this.heights || track.scale > 1)) this.grid.scrollTop = this.grid.scrollHeight;
    else if (restoreTop !== undefined) {
      // A table inside a Numbers sheet restores an offset relative to its own start.
      this.grid.scrollTop = scrollTop + restoreTop - top;
    }
    if (restoreLeft) this.columnOffset = atRight ? this.widths.before(this.widths.count + 1) : left;
    this.previousScrollHeight = this.grid.scrollHeight;
    restoreFocus?.();
  }

  private spacer(height: number): HTMLTableRowElement {
    const row = document.createElement('tr'); row.className = 'xlsxv-spacer'; row.setAttribute('aria-hidden', 'true');
    const cell = document.createElement('td'); cell.colSpan = this.table.tHead!.rows[0].cells.length;
    cell.style.cssText = `height:${height}px;padding:0;border:0`; row.append(cell); return row;
  }

}

const cellColumn = (cell: ParsedCell) => cell.column;
const rowIndex = (row: ParsedRow) => row.index;

function* windowItems<T>(items: readonly T[], tracks: VisibleTracks, first: number, last: number,
  coordinate: (item: T) => number): Iterable<T> {
  for (const range of tracks.visibleRanges(first, last)) {
    const end = lowerBound(items, range.last + 1, coordinate);
    for (let index = lowerBound(items, range.first, coordinate); index < end; index++) yield items[index];
  }
}

function lowerBound<T>(items: readonly T[], value: number, coordinate: (item: T) => number): number {
  let low = 0, high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (coordinate(items[middle]) < value) low = middle + 1;
    else high = middle;
  }
  return low;
}
