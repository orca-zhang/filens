import type { ParsedArrayFormula, ParsedCell, ParsedDefinedName, ParsedMerge, ParsedSheet, ParsedTableRange, ParsedWorkbook } from './types';
import { WorksheetCellIndex } from './cell-index';
import { sheetColumnStyle } from './column-styles';
import { formulaColumnWidth } from './xlsx-column-widths';
import { captureError, expandFormulaArray, FormulaCalculationLimit, legacyArrayPadding, MAX_DENSE_ARRAY_SCAN, mergeOccupiedPositions, sliceArray, stackArrays, type FormulaArray, type OccupiedPositions } from './formula-array';
import { canReadSavedConditionalFormula, containsNestedAggregate, FormulaError, FormulaReader, isLambda, type FormulaLambda, type FormulaOperand, type RankSample, type Reference, type ReferenceValue, type Scalar } from './formula-reader';
import { excelDateSerial, excelLocalDateSerial } from './excel-calendar';
import { formulaClock, shareFormulaClock, type FormulaClock } from './formula-clock';
import type { Observation } from './formula-forecast';
import { sheetMerges } from './merged-cells';
import { generalNumberDigits } from './number-formats';
import { findPivotResult } from './pivot-tables';
import { RowRangeIndex } from './row-range-index';
import { resolveSharedFormula } from './shared-formulas';
import type { TableReferenceSource } from './structured-references';
import { sheetTracks, VisibleTracks } from './visible-tracks';
import { WorksheetValueCell } from './worksheet-cell';

const MAX_DEPENDENCY_DEPTH = 64;
const MAX_NAME_EXPANSIONS = 1024;
const MAX_RANK_SAMPLE_RANGES = 16;
const MAX_RANK_SAMPLE_VALUES = 1_048_576;
const MAX_FORECAST_HISTORIES = 16;
const cellIndexes = new WeakMap<ParsedSheet, WorksheetCellIndex>();
const filterTracks = new WeakMap<ParsedSheet, VisibleTracks | null>();
const formulaWorkbooks = new WeakMap<ParsedSheet, FormulaWorkbook>();
const calculatedAt = new WeakMap<ParsedCell, number>();
const calculatedNumber = Symbol();
type CalculatedCell = ParsedCell & { [calculatedNumber]?: string };
const spillIndexes = new WeakMap<ParsedSheet, RowRangeIndex<SpillRange>>();
export const expandedSpillSheets = new WeakSet<ParsedSheet>();
class CircularReference extends Error {}
export const pendingWorksheetFormula = Symbol();

interface SpillRange extends ParsedArrayFormula {
  anchor: ParsedCell;
  overlaps?: boolean;
  plan?: SpillPlan;
}

interface SpillPlan {
  time: number;
  current?: Calculation;
  array?: FormulaArray;
  error?: FormulaError;
  volatile: boolean;
}

interface SpillCandidate {
  source: ParsedArrayFormula;
  spill: SpillRange;
  inferring?: boolean;
}

interface SpillLayout {
  pending: Map<ParsedCell, SpillCandidate>;
  expanded: Map<ParsedArrayFormula, SpillRange>;
  replaced: Set<SpillRange>;
  indexes: ({ ranges: SpillRange[]; index: RowRangeIndex<SpillRange> } | undefined)[];
}

interface SpillPreparation {
  sheets: Map<ParsedSheet, SpillLayout>;
  plans: WeakMap<SpillRange, SpillPlan>;
  recalculate: Set<ParsedCell>;
  ready: Set<ParsedCell>;
}

export interface ExternalWorkbookCache {
  sheets: ReadonlyMap<string, ParsedSheet>;
  names: ReadonlyMap<string, ReferenceValue | string>;
  euroToolBooks?: ReadonlySet<string>;
}

export interface SavedWorksheetValues {
  sheets: Map<string, ParsedSheet>;
  waiting: Set<string>;
  revision: number;
  names?: WorkbookNameIndex;
  tables?: WorkbookTables;
  waitingTables?: Set<string>;
}

export type WorkbookNameIndex = ReadonlyMap<string | undefined, ReadonlyMap<string, ParsedDefinedName | null>>;
type WorkbookTables = Map<string, { sheet: ParsedSheet; table: ParsedTableRange } | null>;

interface FormulaWorkbook {
  sheets: Map<string, ParsedSheet>;
  external?: ExternalWorkbookCache;
  sourceSheetNames?: readonly string[];
  sheetNumbers?: ReadonlyMap<string, number>;
  names: WorkbookNameIndex;
  tables: WorkbookTables;
}

interface Calculation {
  active: Set<ParsedCell | ParsedDefinedName | string>;
  remainingNames: number;
  remainingDenseSpillCells: number;
  lambdaDepth: number;
  clock: FormulaClock;
  time: number;
  scenario?: DataTableScenario;
  savedValuesOnly?: true | SavedWorksheetValues;
  preparation?: SpillPreparation;
  expandingSpill?: SpillRange;
  probeValues?: WeakMap<ParsedCell, Scalar>;
}

type CellPosition = Pick<ParsedCell, 'row' | 'column'>;

interface DataTableScenario {
  sheet: ParsedSheet;
  inputs: (CellPosition & { value: Scalar })[];
  values: WeakMap<ParsedCell, Scalar>;
  plans: WeakMap<SpillRange, SpillPlan>;
  parent?: DataTableScenario;
}

export function indexWorkbookNames(definedNames?: readonly ParsedDefinedName[]): WorkbookNameIndex {
  const scopes = new Map<string | undefined, Map<string, ParsedDefinedName | null>>();
  for (const name of definedNames ?? []) {
    const scope = name.sheet?.toLowerCase(), key = name.name.toLowerCase();
    let names = scopes.get(scope);
    if (!names) { names = new Map(); scopes.set(scope, names); }
    names.set(key, names.has(key) ? null : name);
  }
  return scopes;
}

/** Associate sibling sheets and name scopes without adding graph edges to the public model. */
export function registerWorkbookFormulas({ sheets, sourceSheetNames, definedNames }: ParsedWorkbook,
  external?: ExternalWorkbookCache, names?: WorkbookNameIndex): void {
  shareFormulaClock(sheets);
  if (sheets.length < 2 && !sourceSheetNames && !definedNames?.length && !external && !sheets.some(sheet => sheet.tables?.length)) return;
  const workbook: FormulaWorkbook = {
    sheets: new Map(sheets.map(sheet => [sheet.name.toLowerCase(), sheet])), external, sourceSheetNames,
    names: names ?? indexWorkbookNames(definedNames), tables: new Map()
  };
  for (const sheet of sheets) {
    formulaWorkbooks.set(sheet, workbook);
    registerSheetTables(sheet, workbook.tables);
  }
}

function registerSheetTables(sheet: ParsedSheet, tables: WorkbookTables, waiting?: Set<string>): boolean {
  let changed = false;
  for (const table of sheet.tables ?? []) {
    const name = table.name.toLowerCase(), duplicate = tables.has(name);
    tables.set(name, duplicate ? null : { sheet, table });
    if (waiting?.delete(name) || duplicate) changed = true;
  }
  return changed;
}

export function registerSavedWorksheet(saved: SavedWorksheetValues, sheet: ParsedSheet): boolean {
  const name = sheet.name.toLowerCase();
  saved.sheets.set(name, sheet);
  const sheetReady = saved.waiting.delete(name);
  const tableReady = sheet.tables?.length && registerSheetTables(sheet, saved.tables ??= new Map(), saved.waitingTables);
  if (!sheetReady && !tableReady) return false;
  saved.revision++;
  return true;
}

export function externalWorkbookCache({ sheets }: ParsedWorkbook): ExternalWorkbookCache | undefined {
  return sheets[0] && formulaWorkbooks.get(sheets[0])?.external;
}

export function resolveCellValue(sheet: ParsedSheet, cell: ParsedCell, resolving?: Set<string>): string {
  const previous = calculatedAt.get(cell);
  if (!cell.needsCalculation && previous === undefined) return cell.value;
  const calculation = newCalculation(sheet, resolving);
  if (previous !== undefined) {
    calculation.clock.reads++;
    if (previous === calculation.time && !cell.needsCalculation) return cell.value;
  }
  const formula = cell.formula ?? resolveSharedFormula(sheet, cell);
  if (!formula) return cell.value;
  if (resolving?.has(cell.ref)) return '=' + formula;
  evaluateCell(sheet, cell, formula, calculation, true);
  return cell.value;
}

export function evaluateWorksheetFormula(sheet: ParsedSheet, formula: string, position: CellPosition): Scalar | undefined {
  try {
    const calculation = newCalculation(sheet);
    return formulaReader(sheet, formula, () => calculation, sheet, position).read();
  } catch {
    return undefined;
  }
}

export function evaluateSavedWorksheetFormula(sheet: ParsedSheet, formula: string, position: CellPosition,
  savedValues: true | SavedWorksheetValues = true): Scalar | undefined {
  const calculation = newCalculation(sheet);
  calculation.savedValuesOnly = savedValues;
  try { return formulaReader(sheet, formula, () => calculation, sheet, position).read(); }
  catch (error) {
    if (error === pendingWorksheetFormula) throw error;
    return undefined;
  }
}

export function resolveDefinedNameCell(sheet: ParsedSheet, name: string, caller: ParsedSheet, position: CellPosition) {
  try {
    const calculation = newCalculation(sheet);
    const value = readDefinedName(sheet, name, undefined, () => calculation, caller, position);
    if (!value || typeof value !== 'object' || !('areas' in value) || value.threeDimensional || value.areas.length !== 1) return;
    const area = value.areas[0];
    return { sheet: referenceSheet(sheet, area.sheet), row: area.firstRow, column: area.firstColumn };
  } catch {
    return undefined;
  }
}

export const hyperlinkFormula = /^\s*=?\s*(?:\(\s*)*(?:_xlfn\.)?HYPERLINK\s*\(/i;

export function resolveFormulaLinkTarget(sheet: ParsedSheet, cell: ParsedCell): string | undefined {
  if (cell.valueType === 'error') return;
  const definition = cell.formula ?? (cell.sharedFormulaId === undefined ? undefined : sheet.sharedFormulas?.[cell.sharedFormulaId]?.formula);
  if (!definition || !hyperlinkFormula.test(definition)) return;
  try {
    const formula = cell.formula ?? resolveSharedFormula(sheet, cell);
    if (!formula) return;
    const calculation = newCalculation(sheet, new Set([cell]));
    return formulaReader(sheet, formula, () => calculation, sheet, cell).readHyperlinkTarget();
  } catch {
    // The saved display value can remain usable when its destination cannot be resolved.
    return undefined;
  }
}

export function wasCalculatedWithClock(cell: ParsedCell): boolean { return calculatedAt.has(cell); }

export function roundedGeneralValue(cell: ParsedCell, raw: string, format?: string | number): string | undefined {
  if (raw.length <= 15 || cell.valueType || (cell as CalculatedCell)[calculatedNumber] !== raw || generalNumberDigits(format, raw) === undefined) return;
  const rounded = Number(Number(raw).toPrecision(15));
  if (Number.isFinite(rounded)) return String(rounded);
}

function newCalculation(sheet: ParsedSheet, active?: Calculation['active']): Calculation {
  const clock = formulaClock(sheet);
  return { active: active ?? new Set(), remainingNames: MAX_NAME_EXPANSIONS, remainingDenseSpillCells: MAX_DENSE_ARRAY_SCAN, lambdaDepth: 0,
    clock, time: clock.time ?? Date.now() };
}

export function displaySpillCell(sheet: ParsedSheet, row: number, column: number, cell?: ParsedCell): ParsedCell | undefined {
  if (!sheet.arrayFormulas?.length || hasSourceValue(cell)) return cell;
  const spill = spillAt(sheet, row, column);
  if (!spill) return cell;
  const value = previewSpillValue(sheet, spill, row, column, newCalculation(sheet), true);
  if (value === undefined || (value === null && !cell)) return cell;
  const output: ParsedCell = cell ? { ...cell, ref: cell.ref } : new WorksheetValueCell(row, column, '');
  if (value instanceof FormulaError) {
    output.value = value.message;
    output.valueType = 'error';
  } else writeValue(output, value);
  delete output.missingValue;
  return output;
}

export function worksheetValuePending(sheet: ParsedSheet, row: number, column: number, cell?: ParsedCell): boolean {
  return Boolean(cell?.needsCalculation || (sheet.arrayFormulas?.length && !hasSourceValue(cell) && spillAt(sheet, row, column)));
}

export function forEachWorksheetRangeValue(sheet: ParsedSheet, range: ParsedMerge, visit: (value: Scalar, weight: number) => void,
  savedValuesOnly = false): boolean {
  if (savedValuesOnly) {
    const index = formulaIndex(sheet);
    if (sheet.arrayFormulas?.length && spillsInRange(sheet, range, index).length) return false;
    let ready = true;
    index.forEachInRange(range.firstRow, range.lastRow, range.firstColumn, range.lastColumn, cell => {
      if (cell.needsCalculation) { ready = false; return false; }
      const value = resolvedCellScalar(sheet, cell, true);
      if (value != null) visit(value, 1);
    });
    return ready;
  }
  const calculation = newCalculation(sheet);
  const gaps = sheet.arrayFormulas?.length ? new Map<SpillRange, number>() : undefined;
  try {
    visitRangeCells(sheet, range, calculation, (cell, row, column, spill) => {
      const projected = spill && previewSpillValue(sheet, spill, row, column, calculation);
      if (projected instanceof FormulaError) return;
      const value = projected === undefined && cell ? resolvedCellScalar(sheet, cell) : projected;
      if (value != null) visit(value, 1);
    }, false, formulaIndex(sheet), gaps);
    if (gaps) for (const [spill, weight] of gaps) {
      if (!weight) continue;
      let value: Scalar;
      try { value = readSpillDefault(sheet, spill, calculation); }
      catch (error) {
        if (error instanceof FormulaError) continue;
        throw error;
      }
      if (value !== null) visit(value, weight);
    }
    return true;
  } catch (error) {
    if (error instanceof FormulaCalculationLimit || error instanceof CircularReference) return false;
    throw error;
  }
}

export function resolvedCellScalar(sheet: ParsedSheet, cell: ParsedCell, savedValuesOnly = false): Scalar | undefined {
  if (!savedValuesOnly) resolveCellValue(sheet, cell);
  try { return readCellScalar(sheet, cell); }
  catch { return undefined; }
}

export function worksheetRangeSource(sheet: ParsedSheet, name?: string, saved?: true | SavedWorksheetValues): ParsedSheet | undefined {
  try { return referenceSheet(sheet, name, saved); }
  catch (error) {
    if (error === pendingWorksheetFormula || error instanceof FormulaError) return undefined;
    throw error;
  }
}

export function visitWorksheetRangeNumbers(sheet: ParsedSheet, range: ParsedMerge,
  visit: (row: number, column: number, value: number) => void, saved?: true | SavedWorksheetValues): boolean {
  const calculation = newCalculation(sheet);
  calculation.savedValuesOnly = saved;
  try {
    visitRangeCells(sheet, range, calculation, (cell, row, column, spill) => {
      if (saved && cell?.needsCalculation) throw pendingWorksheetFormula;
      const projected = spill && previewSpillValue(sheet, spill, row, column, calculation);
      const value = projected === undefined && cell ? resolvedCellScalar(sheet, cell, Boolean(saved)) : projected;
      if (typeof value === 'number' && Number.isFinite(value)) visit(row, column, value);
      else if (value instanceof FormulaError || cell?.valueType === 'error') visit(row, column, NaN);
    });
    return true;
  } catch (error) {
    if (error === pendingWorksheetFormula || error instanceof FormulaCalculationLimit || error instanceof CircularReference) return false;
    throw error;
  }
}

function evaluateCell(sheet: ParsedSheet, cell: ParsedCell, formula: string, calculation: Calculation, root = false): void {
  const clockReads = calculation.clock.reads;
  let cacheResult = true;
  try {
    const spill = spillAt(sheet, cell.row, cell.column, calculation);
    let value = spill?.anchor === cell ? readSpill(sheet, spill, cell.row, cell.column, calculation) : undefined;
    if (value === undefined) {
      calculation.active.add(cell);
      value = formulaReader(sheet, formula, () => calculation, sheet, cell).read();
    }
    writeValue(cell, value ?? 0);
  } catch (error) {
    if (error instanceof FormulaCalculationLimit && !root) {
      cacheResult = false;
      throw error;
    }
    if (error instanceof FormulaError) {
      cell.value = error.message;
      cell.valueType = 'error';
    } else {
      cell.value = '=' + formula.replace(/^=/, '');
      delete cell.valueType;
    }
  } finally {
    calculation.active.delete(cell);
    if (cacheResult) {
      if (calculation.clock.reads !== clockReads) calculatedAt.set(cell, calculation.time);
      else calculatedAt.delete(cell);
      cell.needsCalculation = false;
    }
  }
}

function formulaReader(sheet: ParsedSheet, formula: string, current: () => Calculation, caller: ParsedSheet,
  cell: CellPosition, definition = false, databaseField?: (name: string) => Reference | undefined): FormulaReader {
  const savedValuesOnly = current().savedValuesOnly;
  const workbook = formulaWorkbooks.get(sheet);
  const dependencySheet = (name?: string) => referenceSheet(sheet, name, savedValuesOnly);
  return new FormulaReader(formula, ref => {
    const target = dependencySheet(ref.sheet);
    return readPosition(target, ref.firstRow, ref.firstColumn, current());
  }, (ref, visit, matches, reverse, filter) => {
    const target = dependencySheet(ref.sheet);
    const calculation = current();
    const visibleRows = (filter?.skipHidden || filter?.skipFiltered) && target.hiddenRows?.length
      ? filter.skipHidden ? sheetTracks(target).rows : filteredRows(target)
      : undefined;
    let stopped = false;
    const read = (dependency: ParsedCell | undefined, row: number, column: number, spill?: SpillRange) => {
      if (matches && !matches(row, column)) return;
      if (filter?.skipNested && dependency) {
        const formula = dependency.formula ?? resolveSharedFormula(target, dependency);
        if (formula && containsNestedAggregate(formula, filter.skipNested === 'both')) return;
      }
      let value: Scalar | FormulaError;
      try {
        const projected = scenarioInput(target, row, column, calculation)
          ?? (spill && readSpill(target, spill, row, column, calculation));
        value = projected === undefined ? readValue(target, dependency, calculation) : projected;
      }
      catch (error) {
        if (!(error instanceof FormulaError)) throw error;
        value = error;
      }
      if (visit(value, row, column) === false) { stopped = true; return false; }
    };
    const { firstRow, lastRow } = ref;
    if (!visibleRows || visibleRows.before(lastRow + 1) - visibleRows.before(firstRow) === lastRow - firstRow + 1) {
      visitRangeCells(target, ref, calculation, read, reverse);
      return;
    }
    let bands = visibleRows.visibleRanges(firstRow, lastRow);
    if (!target.arrayFormulas?.length) {
      // Dense runs of short visibility bands can use one stored-cell scan.
      const ranges = [];
      for (const band of bands) {
        ranges.push(band);
        if (ranges.length >= 32) {
          visitRangeCells(target, ref, calculation, (cell, row, column) => {
            if (visibleRows.includes(row)) return read(cell, row, column);
          }, reverse);
          return;
        }
      }
      bands = ranges;
    }
    for (const { first, last } of reverse ? [...bands].reverse() : bands) {
      visitRangeCells(target, { ...ref, firstRow: first, lastRow: last }, calculation, read, reverse);
      if (stopped) break;
    }
  }, (name, qualifier) => {
    const field = qualifier === undefined ? databaseField?.(name) : undefined;
    return field ? { areas: [field], isRange: false } : readDefinedName(sheet, name, qualifier, current, caller, cell);
  },
  definition ? { sheet: sheet.name, currentSheet: caller.name, row: cell.row, column: cell.column } : undefined,
  name => dependencySheet(name).name.toLowerCase(), sheet.date1904, dayOnly => {
    const calculation = current();
    calculation.clock.reads++;
    return excelLocalDateSerial(new Date(calculation.time), dayOnly, sheet.date1904);
  }, (ref, includeLegacyArray) => {
    const target = dependencySheet(ref.sheet);
    const source = formulaIndex(target).get(ref.firstRow, ref.firstColumn);
    const formula = source ? source.formula ?? resolveSharedFormula(target, source) : undefined;
    if (formula !== undefined) {
      if (includeLegacyArray) return formula;
      const spill = spillAt(target, ref.firstRow, ref.firstColumn, current());
      const isBlockedSpill = source?.valueType === 'error' && source.value === '#SPILL!';
      return FormulaReader.displayText(formula, spill?.anchor !== source && !isBlockedSpill);
    }
    if (!includeLegacyArray) return undefined;
    const spill = spillAt(target, ref.firstRow, ref.firstColumn, current());
    return spill && !spill.dynamic ? spill.anchor.formula : undefined;
  }, (name, qualifier) => readTableSource(sheet, caller, cell, name, qualifier, savedValuesOnly), cell, (ref, compactOnly) =>
    formulaRangeArray(dependencySheet(ref.sheet), ref, current, compactOnly), ref => {
    const target = dependencySheet(ref.sheet);
    const calculation = current();
    const candidate = calculation.preparation?.sheets.has(target) ? formulaIndex(target).get(ref.firstRow, ref.firstColumn) : undefined;
    const spill = spillAt(target, ref.firstRow, ref.firstColumn, calculation, candidate);
    if (spill) {
      if (!spill.dynamic || spill.firstRow !== ref.firstRow || spill.firstColumn !== ref.firstColumn) return;
      const anchor = spill.anchor;
      if (savedValuesOnly && anchor.needsCalculation) throw pendingWorksheetFormula;
      // Excel can save a blocked spill with a declared range of only its anchor.
      const checkResult = !savedValuesOnly && spill.firstRow === spill.lastRow && spill.firstColumn === spill.lastColumn
        && (anchor.needsCalculation || calculation.scenario || calculatedAt.has(anchor) || calculation.preparation?.recalculate.has(anchor));
      const blocked = checkResult ? withSpill(target, spill, calculation, plan => plan.error?.message === '#SPILL!')
        : !anchor.needsCalculation && anchor.valueType === 'error' && anchor.value === '#SPILL!';
      if (blocked) return;
      return { ...ref, lastRow: spill.lastRow, lastColumn: spill.lastColumn };
    }
    if (savedValuesOnly) throw pendingWorksheetFormula;
    const source = candidate ?? formulaIndex(target).get(ref.firstRow, ref.firstColumn);
    if (!source || source.arrayFormula || (source.valueType === 'error' && source.value === '#SPILL!')) return undefined;
    if (source.formula || (source.sharedFormulaId !== undefined && target.sharedFormulas?.[source.sharedFormulaId])) return ref;
  }, (first, last) => {
    if (savedValuesOnly) throw pendingWorksheetFormula;
    return referenceSheetSpan(sheet, first, last);
  }, (ref, visit) => visitDisplayedRangeValues(dependencySheet(ref.sheet), ref, current(), visit),
  (ref, build) => reuseRankSample(sheet, cell, ref, current(), build),
  'needsCalculation' in cell && cell.needsCalculation === true && 'valueType' in cell && cell.valueType === 'error',
  sheet.textCodePoints, (source, formula, field) => {
    const target = referenceSheet(sheet, source.sheet), calculation = current();
    const key = 'database:' + target.name.toLowerCase() + ':' + source.firstRow + ':' + source.firstColumn;
    if (calculation.active.has(key)) throw new CircularReference('Circular database criterion.');
    if (calculation.active.size >= MAX_DEPENDENCY_DEPTH) throw new FormulaCalculationLimit('Formula dependencies exceed the preview limit.');
    calculation.active.add(key);
    try {
      return formulaReader(target, formula, current, target, { row: source.firstRow, column: source.firstColumn },
        false, name => {
          const ref = field(name);
          return ref && { ...ref, sheet: ref.sheet ?? sheet.name };
        }).read();
    } finally { calculation.active.delete(key); }
  }, sheet.macRomanText, workbook?.sourceSheetNames?.length ?? workbook?.sheets.size ?? 1, name => {
    const key = (name ?? sheet.name).toLowerCase();
    if (!workbook) return key === sheet.name.toLowerCase() ? 1 : undefined;
    const numbers = workbook.sheetNumbers ??= new Map(Array.from(workbook.sourceSheetNames ?? workbook.sheets.keys(),
      (source, index) => [source.toLowerCase(), index + 1]));
    return numbers.get(key);
  }, (ref, information) => {
    const target = referenceSheet(sheet, ref.sheet);
    const formats = target.cellStyles?.formats;
    if (information === 'format' && !formats) return undefined;
    const index = formulaIndex(target);
    const { firstRow: row, firstColumn: column } = ref;
    const source = index.get(row, column);
    if (information === 'phonetic') {
      const rich = source?.richText;
      return rich && rich.value === source?.value ? rich.phonetic : undefined;
    }
    if (information === 'type' || information === 'prefix') {
      const stored = hasSourceValue(source);
      const label = stored && source?.valueType === 'text' && source.formula === undefined && source.sharedFormulaId === undefined;
      if (information === 'prefix') {
        if (!label || spillAt(target, row, column, current())) return '';
      } else {
        if (stored && !label) return 'v';
        const spill = spillAt(target, row, column, current());
        if (stored) return spill ? 'v' : 'l';
        if (!spill) return 'b';
        if (!spill.dynamic) return 'v';
        // A dynamic output with a saved extent may still fail to spill on recalculation.
        const value = captureError(() => readSpill(target, spill, row, column, current()));
        return value === undefined ? 'b' : 'v';
      }
    }
    const style = source ? source.styleIndex ?? 0
      : index.rowStyle(row) ?? sheetColumnStyle(target)?.(column) ?? 0;
    const appearance = formats?.[style];
    if (information === 'protect') return appearance?.locked === false ? 0 : 1;
    if (information === 'prefix') {
      if (appearance?.fillAlignment) return '\\';
      return appearance?.horizontal === 'center' ? '^' : appearance?.horizontal === 'right' ? '"' : "'";
    }
    return appearance?.numberFormat;
  }, () => {
    current().clock.reads++;
    return Math.random();
  }, scan => {
    const calculation = current();
    const { remainingDenseSpillCells, remainingNames } = calculation;
    try {
      return scan();
    } catch (error) {
      // The result-driven scan can skip dependencies that an aligned scan needs.
      if (!(error instanceof FormulaCalculationLimit || error instanceof CircularReference)) throw error;
      calculation.remainingDenseSpillCells = remainingDenseSpillCells;
      calculation.remainingNames = remainingNames;
      return false;
    }
  }, (values, timeline, build) => reuseForecastHistory(sheet, cell, values, timeline, current(), build),
  ref => formulaColumnWidth(referenceSheet(sheet, ref.sheet), ref.firstColumn), workbook?.external?.euroToolBooks,
  (ref, measure, filters) => findPivotResult(referenceSheet(sheet, ref.sheet).pivotTables ?? [], ref, measure, filters));
}

function rangeReadsOutput(sheet: ParsedSheet, cell: CellPosition, range: Reference, target: ParsedSheet): boolean {
  if (target !== sheet) return false;
  const spill = spillAt(sheet, cell.row, cell.column);
  return range.firstRow <= (spill?.lastRow ?? cell.row) && range.lastRow >= (spill?.firstRow ?? cell.row)
    && range.firstColumn <= (spill?.lastColumn ?? cell.column) && range.lastColumn >= (spill?.firstColumn ?? cell.column);
}

function reuseForecastHistory(sheet: ParsedSheet, cell: CellPosition, values: Reference, timeline: Reference,
  { clock, time, active, scenario }: Calculation, build: () => Observation[]): Observation[] {
  const cache = clock.forecastHistories;
  if (scenario || !cache || clock.time !== time || active.size !== 1) return build();
  const inputs = [values, timeline];
  if (inputs.some(range => rangeReadsOutput(sheet, cell, range, referenceSheet(sheet, range.sheet)))) return build();
  const key = JSON.stringify(inputs.map(({ sheet: qualifier, firstRow, lastRow, firstColumn, lastColumn }) =>
    [(qualifier ?? sheet.name).toLowerCase(), firstRow, lastRow, firstColumn, lastColumn]));
  const histories = cache.sheets.get(sheet);
  const entry = histories?.get(key);
  if (entry) {
    if (entry.volatile) clock.reads++;
    return entry.observations;
  }
  const { reads } = clock;
  const observations = build();
  if (cache.ranges < MAX_FORECAST_HISTORIES && cache.points + observations.length <= MAX_DENSE_ARRAY_SCAN) {
    const entries = histories ?? new Map();
    if (!histories) cache.sheets.set(sheet, entries);
    entries.set(key, { observations, volatile: clock.reads !== reads });
    cache.points += observations.length;
    cache.ranges++;
  }
  return observations;
}

function reuseRankSample(sheet: ParsedSheet, cell: CellPosition, range: Reference, calculation: Calculation,
  build: () => RankSample): RankSample {
  const { clock, time, active, scenario } = calculation;
  const cache = clock.rankSamples;
  // Nested evaluations still pass through the dependency and circular-reference checks.
  if (scenario || !cache || clock.time !== time || active.size !== 1) return build();
  const target = referenceSheet(sheet, range.sheet);
  const { firstRow, lastRow, firstColumn, lastColumn } = range;
  if (rangeReadsOutput(sheet, cell, range, target)) return build();
  const key = `${firstRow}:${lastRow}:${firstColumn}:${lastColumn}`;
  const ranges = cache.sheets.get(target);
  const entry = ranges?.get(key);
  if (entry) {
    if (entry.volatile) clock.reads++;
    return entry.sample;
  }
  const { reads } = clock;
  const sample = build();
  if (cache.ranges < MAX_RANK_SAMPLE_RANGES && cache.storedValues + sample.storedValues <= MAX_RANK_SAMPLE_VALUES) {
    const targetRanges = ranges ?? new Map();
    if (!ranges) cache.sheets.set(target, targetRanges);
    targetRanges.set(key, { sample, volatile: clock.reads !== reads });
    cache.ranges++;
    cache.storedValues += sample.storedValues;
  }
  return sample;
}

function filteredRows(sheet: ParsedSheet): VisibleTracks | null {
  const known = filterTracks.get(sheet);
  if (known !== undefined) return known;
  const active = sheet.autoFilterRows ? [sheet.autoFilterRows] : [];
  for (const table of sheet.tables ?? []) if (table.autoFilterRows) active.push(table.autoFilterRows);
  const rows = sheetTracks(sheet).rows;
  const covered = new VisibleTracks(rows.sourceCount, active);
  const hidden = [];
  for (const { first, last } of covered.excludedRanges(1, rows.sourceCount)) {
    for (const range of rows.excludedRanges(first, last)) hidden.push(range);
  }
  const tracks = hidden.length ? new VisibleTracks(rows.sourceCount, hidden) : null;
  filterTracks.set(sheet, tracks);
  return tracks;
}

function readTableSource(sheet: ParsedSheet, caller: ParsedSheet, cell: CellPosition,
  name?: string, qualifier?: string, saved?: Calculation['savedValuesOnly']): TableReferenceSource | undefined {
  const qualifiedSheet = qualifier === undefined ? undefined : referenceSheet(sheet, qualifier, saved);
  if (name === undefined) {
    const target = qualifiedSheet ?? caller;
    const { row, column } = cell;
    let found: ParsedTableRange | undefined;
    for (const table of target.tables ?? []) {
      if (row < table.firstRow || row > table.lastRow || column < table.firstColumn || column > table.lastColumn) continue;
      if (found) throw new FormulaError('#REF!');
      found = table;
    }
    return found ? { table: found, sheet: target.name, row, column, sameSheet: target === caller } : undefined;
  }
  const partial = typeof saved === 'object' ? saved : undefined;
  const tables = partial ? partial.tables : saved ? undefined : formulaWorkbooks.get(sheet)?.tables;
  const key = name.toLowerCase();
  const entry = tables?.get(key);
  if (entry === null) throw new FormulaError('#REF!');
  if (entry) {
    return !qualifiedSheet || qualifiedSheet === entry.sheet
      ? { table: entry.table, sheet: entry.sheet.name, row: cell.row, column: cell.column, sameSheet: entry.sheet === caller } : undefined;
  }
  if (partial) {
    if (qualifiedSheet) return undefined;
    (partial.waitingTables ??= new Set()).add(key);
    throw pendingWorksheetFormula;
  }
  if (tables) return undefined;
  const target = qualifiedSheet ?? sheet;
  const table = target.tables?.find(table => table.name.toLowerCase() === key);
  if (saved && !table) throw pendingWorksheetFormula;
  return table ? { table, sheet: target.name, row: cell.row, column: cell.column, sameSheet: target === caller } : undefined;
}

function readDefinedName(sheet: ParsedSheet, name: string, qualifier: string | null | undefined, current: () => Calculation,
  caller: ParsedSheet, cell: CellPosition): FormulaOperand | undefined {
  const workbook = formulaWorkbooks.get(sheet);
  const calculation = current(), saved = calculation.savedValuesOnly;
  if (qualifier?.startsWith('[')) {
    if (saved) throw pendingWorksheetFormula;
    const value = workbook?.external?.names.get(`${qualifier}!${name}`.toLowerCase());
    if (typeof value === 'string') throw new FormulaError(value);
    return value;
  }
  const names = typeof saved === 'object' ? saved.names : workbook?.names;
  const key = name.toLowerCase();
  const scope = qualifier?.toLowerCase() ?? sheet.name.toLowerCase();
  const local = names?.get(scope)?.get(key);
  const definition = qualifier === null || (local === undefined && qualifier === undefined) ? names?.get(undefined)?.get(key) : local;
  if (definition === undefined) return undefined;
  if (saved && (!definition || !canReadSavedConditionalFormula(definition.formula))) throw pendingWorksheetFormula;
  if (!definition) throw new Error('Ambiguous defined name.');
  if (calculation.active.has(definition)) throw new Error('Circular defined name.');
  if (calculation.active.size >= MAX_DEPENDENCY_DEPTH || calculation.remainingNames-- <= 0) {
    throw new FormulaCalculationLimit('Defined names exceed the preview calculation limit.');
  }
  const target = referenceSheet(sheet, definition.sheet, saved);
  calculation.active.add(definition);
  try {
    const value = formulaReader(target, definition.formula, current, caller, cell, true).readDefinition();
    if (isLambda(value)) return scopedLambda(value, current);
    return value !== null && typeof value === 'object' && 'occupied' in value ? scopedNameArray(value) : value;
  }
  finally { calculation.active.delete(definition); }

  function scopedNameArray(array: FormulaArray): FormulaArray {
    const read = <T>(run: () => T): T => {
      const calculation = current();
      if (calculation.active.has(definition!)) throw new Error('Circular defined name.');
      if (calculation.active.size >= MAX_DEPENDENCY_DEPTH) throw new FormulaCalculationLimit('Defined names exceed the preview calculation limit.');
      calculation.active.add(definition!);
      try { return run(); }
      finally { calculation.active.delete(definition!); }
    };
    function* scopedPositions(positions: OccupiedPositions): Iterable<number> {
      const iterator = read(() => positions()[Symbol.iterator]());
      for (let next = read(() => iterator.next()); !next.done; next = read(() => iterator.next())) yield next.value;
    }
    return {
      ...array,
      read: position => read(() => array.read(position)),
      occupied: array.occupied.map(positions => () => scopedPositions(positions)),
      occupiedInWindow: array.occupiedInWindow && ((...args) => scopedPositions(() => array.occupiedInWindow!(...args))),
      slice: array.slice && ((row, column, rows, columns) =>
        scopedNameArray(read(() => array.slice!(row, column, rows, columns))))
    };
  }
}

function scopedLambda(lambda: FormulaLambda, current: () => Calculation): FormulaLambda {
  return { ...lambda, invoke(args) {
    const calculation = current();
    if (calculation.lambdaDepth >= MAX_DEPENDENCY_DEPTH) throw new FormulaError('#NUM!');
    calculation.lambdaDepth++;
    try {
      const result = lambda.invoke(args);
      return isLambda(result) ? scopedLambda(result, current) : result;
    } finally { calculation.lambdaDepth--; }
  } };
}

function referenceSheet(sheet: ParsedSheet, name?: string, saved?: Calculation['savedValuesOnly']): ParsedSheet {
  const key = name?.toLowerCase();
  if (!key || key === sheet.name.toLowerCase()) return sheet;
  if (saved) {
    if (saved !== true) {
      const target = saved.sheets.get(key);
      if (target) return target;
      saved.waiting.add(key);
    }
    throw pendingWorksheetFormula;
  }
  const workbook = formulaWorkbooks.get(sheet);
  const target = workbook?.sheets.get(key) ?? workbook?.external?.sheets.get(key);
  if (!target) throw new FormulaError('#REF!');
  return target;
}

function referenceSheetSpan(sheet: ParsedSheet, first: string, last: string): string[] {
  const workbook = formulaWorkbooks.get(sheet);
  const names = workbook ? [...workbook.sheets.keys()] : [sheet.name.toLowerCase()];
  const start = names.indexOf(first.toLowerCase()), end = names.indexOf(last.toLowerCase());
  if (start < 0 || end < 0) throw new FormulaError('#REF!');
  return names.slice(Math.min(start, end), Math.max(start, end) + 1);
}

function formulaIndex(sheet: ParsedSheet): WorksheetCellIndex {
  let index = cellIndexes.get(sheet);
  if (!index) {
    index = new WorksheetCellIndex(sheet);
    cellIndexes.set(sheet, index);
  }
  return index;
}

function spillIndex(sheet: ParsedSheet): RowRangeIndex<SpillRange> | undefined {
  if (!sheet.arrayFormulas?.length) return undefined;
  let spills = spillIndexes.get(sheet);
  if (!spills) {
    const index = formulaIndex(sheet);
    const ranges: SpillRange[] = [];
    for (const range of sheet.arrayFormulas) {
      const { firstRow, lastRow, firstColumn, lastColumn } = range;
      if (![firstRow, lastRow, firstColumn, lastColumn].every(Number.isSafeInteger) || firstRow < 1 || firstColumn < 1
        || lastRow < firstRow || lastRow > 1_048_576 || lastColumn < firstColumn || lastColumn > 16_384) continue;
      const anchor = index.get(firstRow, firstColumn);
      if (!anchor || (!range.dataTable && (!anchor.formula
        || (!anchor.needsCalculation && anchor.valueType === 'error' && anchor.value === '#SPILL!')))) continue;
      ranges.push({ ...range, anchor });
    }
    spills = new RowRangeIndex(ranges);
    spillIndexes.set(sheet, spills);
  }
  return spills;
}

export async function prepareDynamicSpills(sheets: ParsedSheet[], recalculateZeros: boolean, signal?: AbortSignal): Promise<void> {
  const preparation: SpillPreparation = { sheets: new Map(), plans: new WeakMap(), recalculate: new Set(), ready: new Set() };
  for (const sheet of sheets) {
    let layout: SpillLayout | undefined;
    for (const range of sheet.arrayFormulas ?? []) {
      const { firstRow, firstColumn } = range;
      if (!range.dynamic || range.lastRow !== firstRow || range.lastColumn !== firstColumn) continue;
      const anchor = formulaIndex(sheet).get(firstRow, firstColumn);
      if (!anchor || (!anchor.needsCalculation && !(recalculateZeros && !anchor.valueType && anchor.value === '0'))) continue;
      const spill = spillAt(sheet, firstRow, firstColumn);
      if (!spill?.dynamic || spill.anchor !== anchor) continue;
      if (!layout) {
        layout = { pending: new Map(), expanded: new Map(), replaced: new Set(), indexes: [] };
        preparation.sheets.set(sheet, layout);
      }
      layout.pending.set(anchor, { source: range, spill });
      if (!anchor.needsCalculation) preparation.recalculate.add(anchor);
    }
  }

  const time = Date.now();
  let yielded = performance.now();
  for (const [sheet, layout] of preparation.sheets) {
    for (const [anchor, candidate] of layout.pending) {
      inferSpillExtent(sheet, layout, candidate, { ...newCalculation(sheet), time, preparation });
      layout.pending.delete(anchor);
      if (signal && performance.now() - yielded >= 16) {
        await new Promise(resolve => setTimeout(resolve, 0));
        signal.throwIfAborted();
        yielded = performance.now();
      }
    }
  }
  signal?.throwIfAborted();
  for (const [sheet, layout] of preparation.sheets) {
    if (!layout.expanded.size) continue;
    sheet.arrayFormulas = sheet.arrayFormulas!.map(range => {
      const expanded = layout.expanded.get(range);
      if (!expanded) return range;
      const { lastRow, lastColumn } = expanded;
      sheet.rowCount = Math.max(sheet.rowCount, lastRow);
      sheet.columnCount = Math.max(sheet.columnCount, lastColumn);
      return { ...range, lastRow, lastColumn };
    });
    expandedSpillSheets.add(sheet);
    spillIndexes.delete(sheet);
    filterTracks.delete(sheet);
  }
  for (const anchor of preparation.ready) anchor.needsCalculation = true;
}

function inferSpillExtent(sheet: ParsedSheet, layout: SpillLayout, candidate: SpillCandidate, calculation: Calculation): void {
  if (candidate.inferring) return;
  candidate.inferring = true;
  const { source, spill } = candidate;
  const { preparation, expandingSpill, clock } = calculation;
  calculation.expandingSpill = spill;
  const reads = clock.reads;
  try {
    withSpill(sheet, spill, calculation, plan => {
      const { array, error } = plan;
      if ((array || error) && preparation!.recalculate.has(spill.anchor)) preparation!.ready.add(spill.anchor);
      // Layout is established once. Array elements may still recalculate on the clock.
      if (clock.reads !== reads) return;
      if (!array || (array.rows === 1 && array.columns === 1)) return;
      const expanded = { ...spill, lastRow: spill.firstRow + array.rows - 1, lastColumn: spill.firstColumn + array.columns - 1 };
      layout.expanded.set(source, expanded);
      layout.replaced.add(spill);
      preparation!.plans.set(expanded, plan);
      // Merge similarly sized indexes so a sequence of expansions does not rebuild the entire index.
      let ranges = [expanded], level = 0;
      for (; layout.indexes[level]; level++) {
        ranges = layout.indexes[level]!.ranges.concat(ranges);
        layout.indexes[level] = undefined;
      }
      layout.indexes[level] = { ranges, index: new RowRangeIndex(ranges) };
    });
    layout.pending.delete(spill.anchor);
  } catch (error) {
    // A speculative lookup may find a candidate which depends on the current spill.
    if (!(error instanceof FormulaCalculationLimit || error instanceof CircularReference)) throw error;
  } finally {
    candidate.inferring = false;
    calculation.expandingSpill = expandingSpill;
  }
}

function intersectsInferredSpills(layout: SpillLayout, { firstRow, lastRow, firstColumn, lastColumn }: ParsedMerge,
  visit: (spill: SpillRange) => unknown): boolean {
  return layout.indexes.some(block => block?.index.forEach(firstRow, lastRow, visit, [firstColumn, lastColumn]) === false);
}

function intersectSpills(sheet: ParsedSheet, range: ParsedMerge, visit: (spill: SpillRange) => void,
  calculation?: Calculation, anchor?: ParsedCell): void {
  const { firstRow, lastRow, firstColumn, lastColumn } = range;
  const layout = calculation?.preparation?.sheets.get(sheet);
  if (layout) {
    if (anchor) {
      const candidate = layout.pending.get(anchor);
      if (candidate) inferSpillExtent(sheet, layout, candidate, calculation!);
    } else for (const candidate of layout.pending.values()) {
      if (candidate.source.firstRow <= lastRow && candidate.source.firstColumn <= lastColumn) {
        inferSpillExtent(sheet, layout, candidate, calculation!);
      }
    }
  }
  const index = spillIndex(sheet);
  index?.forEach(firstRow, lastRow, spill => {
    if (layout?.replaced.has(spill)) return;
    if (spill.overlaps) return;
    if (spill.overlaps === undefined) {
      spill.overlaps = false;
      index.forEach(spill.firstRow, spill.lastRow, other => {
        if (other !== spill) {
          other.overlaps = spill.overlaps = true;
        }
      }, [spill.firstColumn, spill.lastColumn]);
    }
    if (!spill.overlaps) visit(spill);
  }, [firstColumn, lastColumn]);
  if (layout) intersectsInferredSpills(layout, range, visit);
}

function spillAt(sheet: ParsedSheet, row: number, column: number, calculation?: Calculation, anchor?: ParsedCell): SpillRange | undefined {
  if (!sheet.arrayFormulas?.length) return undefined;
  let result: SpillRange | undefined;
  intersectSpills(sheet, { firstRow: row, lastRow: row, firstColumn: column, lastColumn: column }, spill => { result = spill; }, calculation, anchor);
  return result;
}

export function hasSourceValue(cell?: ParsedCell): boolean {
  return cell !== undefined && (cell.formula !== undefined || cell.sharedFormulaId !== undefined ||
    (!cell.missingValue && Boolean(cell.valueType ||
      (cell instanceof WorksheetValueCell && cell.numericValue !== undefined) || cell.value.trim())));
}

function blocksDynamicSpill(sheet: ParsedSheet, spill: SpillRange, result: FormulaArray, layout?: SpillLayout): boolean {
  const { firstRow, firstColumn } = spill;
  const lastRow = firstRow + result.rows - 1, lastColumn = firstColumn + result.columns - 1;
  if (lastRow > 1_048_576 || lastColumn > 16_384) return true;
  if (lastRow <= spill.lastRow && lastColumn <= spill.lastColumn) return false;
  const index = formulaIndex(sheet);
  let blocked = false;
  const checkCell = (cell: ParsedCell) => {
    if (cell.image || hasSourceValue(cell)) {
      blocked = true;
      return false;
    }
  };
  // The saved rectangle may already hold legitimate values from this spill.
  if (lastColumn > spill.lastColumn) index.forEachInRange(firstRow, Math.min(lastRow, spill.lastRow), spill.lastColumn + 1, lastColumn, checkCell);
  if (!blocked && lastRow > spill.lastRow) index.forEachInRange(spill.lastRow + 1, lastRow, firstColumn, lastColumn, checkCell);
  if (blocked) return true;
  const columns = [firstColumn, lastColumn] as const;
  return spillIndex(sheet)?.forEach(firstRow, lastRow, other => other === spill, columns) === false
    || Boolean(layout && intersectsInferredSpills(layout, { firstRow, lastRow, firstColumn, lastColumn }, () => false))
    || sheetMerges(sheet)?.intersects(firstRow, lastRow, columns) === true;
}

function withSpill<T>(sheet: ParsedSheet, spill: SpillRange, calculation: Calculation, read: (plan: SpillPlan) => T): T {
  requireInactive(spill.anchor, calculation);
  const plans = calculation.scenario?.plans ?? calculation.preparation?.plans;
  const previous = plans ? plans.get(spill) : spill.plan;
  const fresh = !previous || (previous.volatile && previous.time !== calculation.time);
  const plan: SpillPlan = fresh ? { time: calculation.time, volatile: false } : previous;
  if (plan.volatile) calculation.clock.reads++;
  const reads = calculation.clock.reads;
  calculation.active.add(spill.anchor);
  plan.current = calculation;
  try {
    if (fresh) {
      const rows = spill.lastRow - spill.firstRow + 1, columns = spill.lastColumn - spill.firstColumn + 1;
      try {
        const value = spill.dataTable ? dataTableArray(sheet, spill, rows, columns, () => plan.current!)
          : formulaReader(sheet, spill.anchor.formula!, () => plan.current!, sheet, spill.anchor).readResult(spill.dynamic ? true : 'legacy');
        if (value !== null && typeof value === 'object') {
          if (spill.dynamic && blocksDynamicSpill(sheet, spill, value, calculation.preparation?.sheets.get(sheet))) {
            plan.error = new FormulaError('#SPILL!');
          } else if (calculation.expandingSpill === spill || (value.rows === rows && value.columns === columns)) plan.array = value;
          else if (!spill.dynamic) {
            const padding = legacyArrayPadding.get(value);
            const clipped = sliceArray(value, 0, 0, Math.min(rows, value.rows), Math.min(columns, value.columns));
            // Repeat singleton axes before padding the remaining positions.
            plan.array = clipped.rows === 1 || clipped.columns === 1 ? expandFormulaArray(clipped, rows, columns, padding)
              : clipped.rows === rows && clipped.columns === columns ? clipped : stackArrays([clipped], true, columns, padding, rows);
          }
        } else if (!spill.dynamic || (rows === 1 && columns === 1)) {
          plan.array = { rows, columns, occupied: [], read: () => value ?? 0 };
        }
      } catch (error) {
        if (error instanceof FormulaCalculationLimit || error instanceof CircularReference) throw error;
        if (error instanceof FormulaError) {
          if (spill.dynamic) plan.error = error;
          else plan.array = { rows, columns, occupied: [], read: () => { throw error; } };
        }
      }
      if (plans) plans.set(spill, plan);
      else spill.plan = plan;
    }
    return read(plan);
  } finally {
    // Deferred LET bindings can reuse a previously read position in the same render.
    if (calculation.clock.reads !== reads) plan.volatile = true;
    plan.time = calculation.time;
    plan.current = undefined;
    calculation.active.delete(spill.anchor);
  }
}

function dataTableArray(sheet: ParsedSheet, spill: SpillRange, rows: number, columns: number, current: () => Calculation): FormulaArray {
  const { rowInput, columnInput, deleted } = spill.dataTable!;
  const { firstRow, firstColumn } = spill;
  return { rows, columns, dense: true, occupied: [], read(position) {
    if (position === undefined) return null;
    if (deleted) throw new FormulaError('#REF!');
    const row = firstRow + Math.floor(position / columns), column = firstColumn + position % columns;
    const calculation = current(), parent = calculation.scenario, inputs: DataTableScenario['inputs'] = [];
    if (rowInput) inputs.push({ ...rowInput, value: readPosition(sheet, firstRow - 1, column, calculation) ?? 0 });
    if (columnInput) inputs.push({ ...columnInput, value: readPosition(sheet, row, firstColumn - 1, calculation) ?? 0 });
    calculation.scenario = { sheet, inputs, parent, values: new WeakMap(), plans: new WeakMap() };
    try {
      return readPosition(sheet, columnInput ? firstRow - 1 : row, rowInput ? firstColumn - 1 : column, calculation) ?? 0;
    } finally { calculation.scenario = parent; }
  } };
}

function scenarioInput(sheet: ParsedSheet, row: number, column: number, calculation: Calculation): Scalar | undefined {
  for (let scenario = calculation.scenario; scenario; scenario = scenario.parent) {
    if (scenario.sheet !== sheet) continue;
    const input = scenario.inputs.find(input => input.row === row && input.column === column);
    if (input) return input.value;
  }
}

function readSpill(sheet: ParsedSheet, spill: SpillRange, row: number, column: number, calculation: Calculation,
  forDisplay = false): Scalar | undefined {
  return withSpill(sheet, spill, calculation, ({ array, error }) => {
    if (error && row === spill.firstRow && column === spill.firstColumn) throw error;
    if (array) {
      return readSpillValue(array, (row - spill.firstRow) * array.columns + column - spill.firstColumn, forDisplay);
    }
  });
}

function readSpillValue(array: FormulaArray, position?: number, forDisplay = false): Scalar {
  const value = array.read(position);
  if (typeof value === 'number' && !Number.isFinite(value)) throw new FormulaError('#NUM!');
  return value === null && forDisplay && array.zeroForBlanks ? 0 : value;
}

function readSpillDefault(sheet: ParsedSheet, spill: SpillRange, calculation: Calculation, forDisplay = false): Scalar {
  return withSpill(sheet, spill, calculation, ({ array }) => array && !array.dense ? readSpillValue(array, undefined, forDisplay) : null);
}

function writeValue(cell: ParsedCell, value: Scalar): void {
  if (typeof value === 'boolean') {
    cell.valueType = 'boolean';
    cell.value = value ? 'TRUE' : 'FALSE';
  } else if (typeof value === 'string') {
    cell.valueType = 'text';
    cell.value = value;
  } else {
    delete cell.valueType;
    cell.value = value === null ? '' : String(value);
    // Keep the arithmetic value and apply precision only when rendering General text.
    if (cell.value.length > 15) (cell as CalculatedCell)[calculatedNumber] = cell.value;
  }
}

function previewSpillValue(sheet: ParsedSheet, spill: SpillRange, row: number, column: number,
  calculation: Calculation, forDisplay = false): Scalar | FormulaError | undefined {
  try {
    return readSpill(sheet, spill, row, column, calculation, forDisplay);
  } catch (error) {
    if (error instanceof FormulaError) return error;
  }
}

function rangeHasSavedValues({ firstRow, lastRow, firstColumn, lastColumn }: ParsedMerge, index: WorksheetCellIndex): boolean {
  const width = lastColumn - firstColumn + 1;
  let saved = 0;
  index.forEachInRange(firstRow, lastRow, firstColumn, lastColumn, (cell, row, column) => {
    if ((row - firstRow) * width + column - firstColumn !== saved || !hasSourceValue(cell)) return false;
    saved++;
  });
  return saved === (lastRow - firstRow + 1) * width;
}

export function hasUncachedDataTable(sheet: ParsedSheet): boolean {
  return sheet.arrayFormulas?.some(range => range.dataTable && !range.dataTable.deleted
    && !rangeHasSavedValues(range, formulaIndex(sheet))) ?? false;
}

function spillsInRange(sheet: ParsedSheet, range: ParsedMerge, index: WorksheetCellIndex, calculation?: Calculation): SpillRange[] {
  const spills: SpillRange[] = [];
  intersectSpills(sheet, range, spill => {
    if (!rangeHasSavedValues(clipToSpill(range, spill), index)) spills.push(spill);
  }, calculation);
  return spills;
}

function clipToSpill(range: ParsedMerge, spill: SpillRange): ParsedMerge {
  return {
    firstRow: Math.max(range.firstRow, spill.firstRow), lastRow: Math.min(range.lastRow, spill.lastRow),
    firstColumn: Math.max(range.firstColumn, spill.firstColumn), lastColumn: Math.min(range.lastColumn, spill.lastColumn)
  };
}

function formulaRangeArray(sheet: ParsedSheet, range: ParsedMerge, current: () => Calculation, compactOnly = false): FormulaArray | undefined {
  const { firstRow, firstColumn, lastRow, lastColumn } = range;
  const calculation = current();
  const start = calculation.savedValuesOnly ? undefined : spillAt(sheet, firstRow, firstColumn, calculation);
  // A single spill covering the range supplies one default for every unstored position.
  const compactSpill = start && start.lastRow >= lastRow && start.lastColumn >= lastColumn ? start : undefined;
  if (compactOnly && !compactSpill) return undefined;
  const compact = Boolean(compactSpill);
  const columns = lastColumn - firstColumn + 1;
  const window = (rowOffset: number, columnOffset: number, rows: number, columns: number): ParsedMerge => {
    const row = firstRow + rowOffset, column = firstColumn + columnOffset;
    return { firstRow: row, lastRow: row + rows - 1, firstColumn: column, lastColumn: column + columns - 1 };
  };
  return {
    rows: lastRow - firstRow + 1,
    columns,
    read(position) {
      if (position !== undefined) {
        return readPosition(sheet, firstRow + Math.floor(position / columns), firstColumn + position % columns, current());
      }
      if (!compactSpill) return null;
      return readSpillDefault(sheet, compactSpill, current());
    },
    occupied: [() => rangePositions(sheet, range, current(), { compact })],
    occupiedInWindow(row, column, rows, columns, reverse) {
      return rangePositions(sheet, window(row, column, rows, columns), current(), { reverse, compact });
    },
    slice(rowOffset, columnOffset, rows, columns) {
      return formulaRangeArray(sheet, window(rowOffset, columnOffset, rows, columns), current)!;
    }
  };
}

interface RangePositionOptions {
  reverse?: boolean;
  index?: WorksheetCellIndex;
  spills?: SpillRange[];
  compact?: boolean;
}

function rangePositions(sheet: ParsedSheet, range: ParsedMerge, calculation: Calculation, {
  reverse = false, index = formulaIndex(sheet), spills = spillsInRange(sheet, range, index, calculation), compact = false
}: RangePositionOptions = {}): Iterable<number> {
  if (calculation.savedValuesOnly && spills.length) throw pendingWorksheetFormula;
  const { firstRow, lastRow, firstColumn, lastColumn } = range;
  const stored = () => index.occupiedPositions(firstRow, lastRow, firstColumn, lastColumn, reverse);
  if (!spills.length && !calculation.scenario) return stored();
  const sources = [stored, ...spills.map(spill => () => spillPositions(sheet, spill, range, calculation, reverse, index, compact))];
  const inputs: number[] = [];
  for (let scenario = calculation.scenario; scenario; scenario = scenario.parent) {
    if (scenario.sheet !== sheet) continue;
    for (const { row, column } of scenario.inputs) {
      if (row >= firstRow && row <= lastRow && column >= firstColumn && column <= lastColumn) {
        inputs.push((row - firstRow) * (lastColumn - firstColumn + 1) + column - firstColumn);
      }
    }
  }
  if (inputs.length) sources.push(() => [...new Set(inputs)].sort((a, b) => reverse ? b - a : a - b));
  if (sources.length === 1) return stored();
  // Balance iterator merges so visiting many independent declarations stays proportional to their stored results.
  function merge(first: number, end: number): Iterable<number> {
    if (end - first === 1) return sources[first]();
    const middle = (first + end) >>> 1;
    return mergeOccupiedPositions([() => merge(first, middle), () => merge(middle, end)], reverse);
  }
  return merge(0, sources.length);
}

function* spillPositions(sheet: ParsedSheet, spill: SpillRange, range: ParsedMerge, calculation: Calculation,
  reverse: boolean, index: WorksheetCellIndex, compact: boolean): Iterable<number> {
  const { firstRow, lastRow, firstColumn, lastColumn } = clipToSpill(range, spill);
  const rows = lastRow - firstRow + 1, columns = lastColumn - firstColumn + 1;
  const width = range.lastColumn - range.firstColumn + 1;
  const offset = (row: number, column: number) => (row - range.firstRow) * width + column - range.firstColumn;
  const source = withSpill(sheet, spill, calculation, ({ array }) => {
    if (!array) return undefined;
    let dense: boolean;
    // A short clipped range is cheaper to read directly than scanning the source from its first occupied cell.
    try {
      dense = Boolean(array.dense) || rows * columns <= 256 || (!compact && array.read() !== null);
    }
    catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      dense = true;
    }
    if (dense) return { dense };
    const positions = array.occupiedInWindow?.(firstRow - spill.firstRow, firstColumn - spill.firstColumn, rows, columns, reverse);
    if (positions) return { dense, windowed: true, columns, positions: positions[Symbol.iterator]() };
    return { dense, windowed: false, columns: array.columns, positions: mergeOccupiedPositions(array.occupied)[Symbol.iterator]() };
  });
  if (!source) return;
  if (source.dense) {
    const step = reverse ? -1 : 1;
    const endRow = reverse ? firstRow - 1 : lastRow + 1, endColumn = reverse ? firstColumn - 1 : lastColumn + 1;
    for (let row = reverse ? lastRow : firstRow; row !== endRow; row += step) {
      for (let column = reverse ? lastColumn : firstColumn; column !== endColumn; column += step) {
        if (hasSourceValue(index.get(row, column))) continue;
        if (--calculation.remainingDenseSpillCells < 0) {
          throw new FormulaCalculationLimit('Dense array formula range exceeds the preview scan limit.');
        }
        yield offset(row, column);
      }
    }
    return;
  }
  const reversed: number[] = [];
  for (;;) {
    const next = withSpill(sheet, spill, calculation, () => source.positions.next());
    if (next.done) break;
    if (source.windowed) {
      yield offset(firstRow + Math.floor(next.value / columns), firstColumn + next.value % columns);
      continue;
    }
    const row = spill.firstRow + Math.floor(next.value / source.columns);
    if (row > lastRow) break;
    const column = spill.firstColumn + next.value % source.columns;
    if (row < firstRow || column < firstColumn || column > lastColumn) continue;
    if (reverse) reversed.push(offset(row, column));
    else yield offset(row, column);
  }
  for (let at = reversed.length - 1; at >= 0; at--) yield reversed[at];
}

function visitRangeCells(sheet: ParsedSheet, range: ParsedMerge, calculation: Calculation,
  visit: (cell: ParsedCell | undefined, row: number, column: number, spill?: SpillRange) => unknown,
  reverse = false, index = formulaIndex(sheet), gaps?: Map<SpillRange, number>): void {
  const spills = spillsInRange(sheet, range, index, calculation);
  if (calculation.savedValuesOnly && spills.length) throw pendingWorksheetFormula;
  const { firstRow, lastRow, firstColumn, lastColumn } = range;
  if (!spills.length && !calculation.scenario) {
    index.forEachInRange(firstRow, lastRow, firstColumn, lastColumn, visit, reverse);
    return;
  }
  if (gaps) for (const spill of spills) {
    const clipped = clipToSpill(range, spill);
    gaps.set(spill, (clipped.lastRow - clipped.firstRow + 1) * (clipped.lastColumn - clipped.firstColumn + 1));
  }
  const width = lastColumn - firstColumn + 1;
  for (const position of rangePositions(sheet, range, calculation, { reverse, index, spills, compact: Boolean(gaps) })) {
    const row = firstRow + Math.floor(position / width), column = firstColumn + position % width;
    const cell = index.get(row, column);
    const saved = hasSourceValue(cell);
    const spill = saved && !gaps ? undefined : spillAt(sheet, row, column, calculation);
    if (spill && gaps) {
      const remaining = gaps.get(spill);
      if (remaining !== undefined) gaps.set(spill, remaining - 1);
    }
    if (visit(cell, row, column, saved ? undefined : spill) === false) return;
  }
}

function visitDisplayedRangeValues(sheet: ParsedSheet, range: ParsedMerge, calculation: Calculation,
  visit: (value: Scalar | FormulaError, weight: number) => void): void {
  const gaps = sheet.arrayFormulas?.length ? new Map<SpillRange, number>() : undefined;
  visitRangeCells(sheet, range, calculation, (cell, row, column, spill) => {
    const value = captureError(() => {
      const projected = scenarioInput(sheet, row, column, calculation)
        ?? (spill && readSpill(sheet, spill, row, column, calculation, true));
      return projected === undefined ? readValue(sheet, cell, calculation) : projected;
    });
    visit(value, 1);
  }, false, formulaIndex(sheet), gaps);
  if (gaps) for (const [spill, weight] of gaps) {
    if (weight) visit(captureError(() => readSpillDefault(sheet, spill, calculation, true)), weight);
  }
}

function readPosition(sheet: ParsedSheet, row: number, column: number, calculation: Calculation): Scalar {
  const input = scenarioInput(sheet, row, column, calculation);
  if (input !== undefined) return input;
  const cell = formulaIndex(sheet).get(row, column);
  if (calculation.savedValuesOnly) {
    if (worksheetValuePending(sheet, row, column, cell)) throw pendingWorksheetFormula;
    return readCellScalar(sheet, cell);
  }
  if (sheet.arrayFormulas?.length && !hasSourceValue(cell)) {
    const spill = spillAt(sheet, row, column, calculation);
    if (spill) {
      const value = readSpill(sheet, spill, row, column, calculation);
      if (value !== undefined) return value;
    }
  }
  return readValue(sheet, cell, calculation);
}

function requireInactive(cell: ParsedCell, calculation: Calculation): void {
  if (calculation.active.has(cell) || (calculation.active.size && calculation.active.has(cell.ref))) {
    throw new CircularReference('Circular formula reference.');
  }
  if (calculation.active.size >= MAX_DEPENDENCY_DEPTH) throw new FormulaCalculationLimit('Formula dependencies exceed the preview limit.');
}

function readValue(sheet: ParsedSheet, cell: ParsedCell | undefined, calculation: Calculation): Scalar {
  if (!cell) return null;
  if (calculation.savedValuesOnly) {
    if (cell.needsCalculation) throw pendingWorksheetFormula;
    return readCellScalar(sheet, cell);
  }
  const probe = calculation.preparation && (cell.needsCalculation || calculation.preparation.recalculate.has(cell));
  if (calculation.scenario || probe) {
    const formula = cell.formula ?? resolveSharedFormula(sheet, cell);
    if (formula) {
      const values = calculation.scenario?.values ?? (calculation.probeValues ??= new WeakMap());
      const cached = values.get(cell);
      if (cached !== undefined) return cached;
      requireInactive(cell, calculation);
      const spill = spillAt(sheet, cell.row, cell.column, calculation, cell);
      let value = spill?.anchor === cell ? readSpill(sheet, spill, cell.row, cell.column, calculation) : undefined;
      if (value === undefined) {
        calculation.active.add(cell);
        try { value = formulaReader(sheet, formula, () => calculation, sheet, cell).read(); }
        finally { calculation.active.delete(cell); }
      }
      values.set(cell, value);
      return value;
    }
  }
  const previous = calculatedAt.get(cell);
  if (previous !== undefined) calculation.clock.reads++;
  if (cell.needsCalculation || (previous !== undefined && previous !== calculation.time)) {
    requireInactive(cell, calculation);
    const formula = cell.formula ?? resolveSharedFormula(sheet, cell);
    if (formula) evaluateCell(sheet, cell, formula, calculation);
  }
  return readCellScalar(sheet, cell);
}

export function readCellScalar(sheet: ParsedSheet, cell?: ParsedCell): Scalar {
  if (!cell || cell.missingValue) return null;
  if (cell.valueType) {
    switch (cell.valueType) {
      case 'error': throw new FormulaError(cell.value);
      case 'text': return cell.value;
      case 'date': return excelDateSerial(cell.value, sheet.date1904) ?? cell.value;
      case 'boolean': return cell.value === 'TRUE';
    }
  }
  const packed = cell instanceof WorksheetValueCell ? cell.numericValue : undefined;
  if (packed !== undefined) return packed;
  const value = cell.value.trim();
  if (!value) return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  // Public callers can still supply untyped sheets with the previous boolean representation.
  if (/^true$/i.test(value)) return 1;
  if (/^false$/i.test(value)) return 0;
  throw new Error('Unrecognized formula value.');
}
