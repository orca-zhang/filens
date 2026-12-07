import type { BorderBox, FillStyle, LineStyle, PreviewFontReference } from '@filens/core';
import type { ConditionalIconSetName } from './conditional-icons';
import type { ParsedPivotTable } from './pivot-tables';
import type { ParsedSparklineGroup } from './sparkline-data';
import type { PivotStyleRange, TableDifferentialStyles, TableStyle } from './table-styles';

export interface ParsedWorkbook {
  /** The workbook has embedded pictures referenced by rich-value metadata. */
  hasCellImages?: true;
  sheets: ParsedSheet[];
  warnings: string[];
  /** Source tab order when some declared sheets have no parsed grid. */
  sourceSheetNames?: readonly string[];
  /** Saved active worksheet index in the parsed sheet order. Defaults to zero. */
  activeSheetIndex?: number;
  fonts?: PreviewFontReference[];
  definedNames?: readonly ParsedDefinedName[];
}

export interface ParsedDefinedName {
  name: string;
  formula: string;
  /** Source worksheet name for a sheet-local definition. */
  sheet?: string;
}

export interface ParsedSheet {
  id: string;
  name: string;
  /** Saved worksheet tab color resolved through the workbook palette and theme. */
  tabColor?: string;
  rows: ParsedRow[];
  columnCount: number;
  rowCount: number;
  hiddenRows?: readonly ParsedTrackRange[];
  hiddenColumns?: readonly ParsedTrackRange[];
  /** The worksheet hides rows without source records by default. */
  hideUnusedRows?: true;
  /** Source row minimum heights in CSS pixels, indexed from zero. */
  rowHeights?: readonly number[];
  /** XLSX row height metadata in CSS pixels, with sparse one-based overrides. */
  rowHeightSource?: ParsedRowHeightSource;
  /** Source widths in CSS pixels, indexed from zero. The public XLSX reader uses a 7px digit baseline. */
  columnWidths?: readonly number[];
  /** XLSX character units retained for remeasurement when the Normal font becomes available. */
  columnWidthSource?: ParsedColumnWidthSource;
  /** Saved zoom percentage for the current XLSX worksheet view. */
  zoomScale?: number;
  /** Saved XLSX worksheet view displays expressions at twice the normal column widths. */
  showFormulas?: boolean;
  /** Worksheet defaults for phonetic guides without string-level properties. */
  phoneticStyle?: ParsedPhoneticStyle;
  /** Source column intervals with phonetic guides enabled by default. */
  phoneticColumns?: readonly Pick<ParsedColumnStyle, 'firstColumn' | 'lastColumn'>[];
  /** Saved XLSX worksheet view hides the default cell gridlines. */
  showGridLines?: false;
  /** Saved XLSX worksheet view hides numeric zero values. */
  showZeros?: false;
  /** Saved XLSX worksheet view hides the row and column headings. */
  showRowColHeaders?: false;
  /** Custom gridline color from the worksheet's indexed palette entry. */
  gridLineColor?: string;
  /** Saved XLSX worksheet view starts with column A on the right. */
  rightToLeft?: boolean;
  /** Saved origin of an XLSX worksheet without frozen panes, in source coordinates. */
  topLeft?: { row: number; column: number };
  /** Saved XLSX freeze counts and the origin of the scrolling pane, in source coordinates. */
  frozenPane?: { rows: number; columns: number; topLeft?: { row: number; column: number } };
  /** Active pane's saved selection in one-based worksheet coordinates. */
  selection?: ParsedWorksheetSelection;
  /** Whether numeric dates are measured from 1904-01-01. */
  date1904?: boolean;
  /** Excel Compatibility Version 2 counts a surrogate pair as one character in text formulas. */
  textCodePoints?: true;
  /** Excel for Mac uses Mac Roman for the legacy CHAR and CODE functions. */
  macRomanText?: true;
  /** Workbook RGB overrides for indexed number-format colors. */
  numberFormatPalette?: readonly (string | undefined)[];
  /** Workbook formats and sheet-local column defaults. Indices refer to cellXfs. */
  cellStyles?: { formats: readonly ParsedCellStyle[]; columns: readonly ParsedColumnStyle[]; variableHeight: boolean };
  merges?: ParsedMerge[];
  sparklines?: readonly ParsedSparklineGroup[];
  /** Optional authored border runs on a merged edge, in one-based inclusive source tracks. */
  mergeBorderRuns?: (merge: ParsedMerge, side: keyof BorderBox, first: number, last: number) =>
    readonly (readonly [first: number, last: number, line: LineStyle])[];
  /** Worksheet-local shared formula definitions, addressed by the source si. */
  sharedFormulas?: Readonly<Record<number, ParsedSharedFormula>>;
  /** Result bounds declared by worksheet array formulas. */
  arrayFormulas?: readonly ParsedArrayFormula[];
  /** Excel table definitions used by structured references and grid styling. */
  tables?: readonly ParsedTableRange[];
  /** Saved PivotTable coordinates and item indexes used by GETPIVOTDATA. */
  pivotTables?: readonly ParsedPivotTable[];
  pivotStyles?: readonly PivotStyleRange[];
  autoFilter?: ParsedAutoFilter;
  autoFilterRows?: ParsedTrackRange;
  hyperlinks?: readonly ParsedWorksheetHyperlink[];
  conditionalRules?: readonly ParsedConditionalRule[];
}

export type WorksheetHyperlink = { tooltip?: string; display?: string } &
  ({ href: string; location?: never } | { location: string; href?: never });

export type ParsedWorksheetHyperlink = ParsedMerge & WorksheetHyperlink;

export interface ParsedArrayFormula extends ParsedMerge {
  /** The anchor's cell metadata identifies an Excel dynamic array. */
  dynamic?: true;
  dataTable?: {
    readonly rowInput?: Readonly<Pick<ParsedCell, 'row' | 'column'>>;
    readonly columnInput?: Readonly<Pick<ParsedCell, 'row' | 'column'>>;
    readonly deleted?: true;
  };
}

export interface ParsedTableRange extends ParsedMerge {
  name: string;
  headerRows: number;
  totalRows: number;
  columns: readonly string[];
  autoFilter?: ParsedAutoFilter;
  autoFilterRows?: ParsedTrackRange;
  style?: TableStyle;
  differentialStyles?: TableDifferentialStyles;
}

export interface ParsedAutoFilter extends ParsedMerge {
  /** Absolute column numbers with a saved filter or an explicitly hidden indicator. */
  columns?: ReadonlyMap<number, 'active' | 'hidden'>;
  /** Absolute columns sorted by value, with true for descending and false for ascending. */
  sortDescending?: ReadonlyMap<number, boolean>;
}

export interface ParsedRowHeight {
  height?: number;
  fixed?: boolean;
}

export interface ParsedRowHeightSource extends ParsedRowHeight {
  rows: ReadonlyMap<number, ParsedRowHeight>;
}

/** Inclusive, one-based source coordinates. */
export interface ParsedTrackRange { first: number; last: number }

export interface ParsedColumnWidthSource {
  ranges: readonly { firstColumn: number; lastColumn: number; width: number; bestFit?: true; customWidth?: boolean }[];
  defaultWidth?: number;
  /** Character count excluding the five pixels of cell/grid padding. */
  baseWidth: number;
  font?: PreviewFontReference;
  /** Normal style size in points. */
  fontSize: number;
}

/** Inclusive, one-based source coordinates; never expand a merged range into cells. */
export interface ParsedMerge {
  firstRow: number;
  lastRow: number;
  firstColumn: number;
  lastColumn: number;
}

export interface ParsedWorksheetSelection {
  active: Readonly<{ row: number; column: number }>;
  ranges: readonly ParsedMerge[];
}

export interface ParsedSharedFormula extends ParsedMerge {
  row: number;
  column: number;
  formula: string;
}

export type ConditionalComparison = '=' | '<>' | '<' | '<=' | '>' | '>=' | 'between' | 'notBetween';

export type ConditionalThreshold =
  | { type: 'min' | 'max' | 'autoMin' | 'autoMax' }
  | { type: 'num' | 'percent' | 'percentile'; value: number }
  | { type: 'formula' | 'percent' | 'percentile'; formula: string };

export type ParsedConditionalVisual =
  | { type: 'colorScale'; thresholds: readonly ConditionalThreshold[]; colors: readonly string[] }
  | ParsedDataBar
  | ParsedIconSet;

export interface ParsedConditionalIcon {
  set: ConditionalIconSetName;
  index: number;
}

export interface ParsedIconSet {
  type: 'iconSet';
  thresholds: readonly ConditionalThreshold[];
  inclusive: readonly boolean[];
  icons: readonly (ParsedConditionalIcon | null)[];
  showValue: boolean;
}

export interface ParsedDataBar {
  type: 'dataBar';
  thresholds: readonly [ConditionalThreshold, ConditionalThreshold];
  color: string;
  negativeColor?: string;
  borderColor?: string;
  negativeBorderColor?: string;
  axisColor?: string;
  axis: 'automatic' | 'middle' | 'none';
  minLength: number;
  maxLength: number;
  gradient: boolean;
  rightToLeft: boolean;
  showValue: boolean;
}

export type ConditionalDatePeriod = 'yesterday' | 'today' | 'tomorrow' | 'last7Days'
  | 'lastWeek' | 'thisWeek' | 'nextWeek' | 'lastMonth' | 'thisMonth' | 'nextMonth';

export type ParsedCondition =
  | { type: 'cellIs'; operator: ConditionalComparison; formulas: readonly string[] }
  | { type: 'expression'; formula: string }
  | { type: 'containsText' | 'notContainsText' | 'beginsWith' | 'endsWith'; text: string; formula?: string }
  | { type: 'containsBlanks' | 'notContainsBlanks' | 'containsErrors' | 'notContainsErrors'; formula?: string }
  | { type: 'top10'; rank: number; bottom: boolean; percent: boolean }
  | { type: 'aboveAverage'; above: boolean; equal: boolean; deviations: number }
  | { type: 'duplicateValues' | 'uniqueValues' }
  | { type: 'timePeriod'; period: ConditionalDatePeriod }
  | ParsedConditionalVisual;

export interface ParsedConditionalRule {
  /** Relative rule formulas are anchored at the top-left of the combined range bounds. */
  ranges: readonly ParsedMerge[];
  priority: number;
  stopIfTrue: boolean;
  condition: ParsedCondition;
  style?: ParsedConditionalStyle;
  activeFormula?: string;
}

export interface ParsedConditionalStyle extends Pick<ParsedCellStyle, 'color' | 'fill' | 'borders' | 'rtlBorders' | 'diagonal' | 'numberFormat' | 'underline' | 'strike'> {
  bold?: boolean;
  italic?: boolean;
  /** Signed adjustment in Normal-font spaces. */
  relativeIndent?: number;
  innerBorders?: { horizontal?: LineStyle; vertical?: LineStyle };
}

export interface ParsedRow {
  index: number;
  cells: ParsedCell[];
  styleIndex?: number;
  /** An explicit phonetic display default for this row. */
  showPhonetic?: boolean;
}

export interface ParsedCellImage {
  readonly part: string;
  readonly alt?: string;
}

export interface ParsedCell {
  ref: string;
  row: number;
  column: number;
  value: string;
  /** Omitted for numeric XLSX cells and grids without typed values. */
  valueType?: 'text' | 'boolean' | 'error' | 'date';
  richText?: ParsedRichText;
  image?: ParsedCellImage;
  /** An explicit override for display of this cell's phonetic guides. */
  showPhonetic?: boolean;
  formula?: string;
  /** The source formula declared an array, even if its result range was invalid. */
  arrayFormula?: true;
  sharedFormulaId?: number;
  needsCalculation?: boolean;
  /** The source cell declared a value type without storing a value. */
  missingValue?: true;
  font?: PreviewFontReference;
  styleIndex?: number;
}

export interface ParsedRichText {
  value: string;
  runs: readonly ParsedRichTextRun[];
  /** The source text with its saved phonetic hints substituted. */
  phonetic?: string;
  phoneticGuide?: { runs: readonly ParsedPhoneticRun[]; style?: ParsedPhoneticStyle };
}

export interface ParsedPhoneticRun {
  start: number;
  end: number;
  text: string;
}

export interface ParsedPhoneticStyle extends Pick<ParsedCellStyle, 'font' | 'fontSize' | 'color' | 'underline' | 'strike'> {
  alignment?: 'left' | 'center' | 'distributed' | 'noControl';
}

export interface ParsedRichTextRun {
  text: string;
  font?: PreviewFontReference;
  fontSize?: number;
  color?: string;
  underline?: 'single' | 'double' | 'none';
  strike?: boolean;
  verticalAlign?: 'baseline' | 'sub' | 'super';
}

export interface ParsedColumnStyle {
  firstColumn: number;
  lastColumn: number;
  styleIndex: number;
}

export interface ParsedCellStyle {
  font?: PreviewFontReference;
  fontSize?: number;
  color?: string;
  underline?: 'single' | 'double' | 'none';
  strike?: boolean;
  fill?: FillStyle & { spreadsheetPattern?: string; pathRectangle?: { left: number; right: number; top: number; bottom: number } };
  borders?: BorderBox;
  /** Alternate physical edges when logical start/end are displayed right-to-left. */
  rtlBorders?: BorderBox;
  diagonal?: { line: LineStyle; up: boolean; down: boolean };
  horizontal?: 'left' | 'center' | 'right' | 'justify' | 'distributed';
  readingOrder?: 0 | 1 | 2;
  justifyLastLine?: boolean;
  centerAcross?: boolean;
  fillAlignment?: boolean;
  vertical?: 'top' | 'middle' | 'bottom';
  verticalSpacing?: 'justify' | 'distributed';
  wrap?: boolean;
  shrinkToFit?: boolean;
  clipText?: boolean;
  /** CSS rotation in degrees, or 255 for upright stacked text. */
  textRotation?: number;
  indent?: number;
  /** Built-in format ID or workbook-local custom format code. */
  numberFormat?: number | string;
  /** The effective cell lock flag defaults to true. */
  locked?: boolean;
}
