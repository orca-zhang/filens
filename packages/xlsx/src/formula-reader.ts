import { columnIndexToName, columnNameToIndex, parseCellRef } from './columns';
import { countExcelHolidays, countExcelWorkingDays, dayMilliseconds, excelDateDifference, excelDateParts, excelDays360, excelSerialFromTimestamp,
  excelWeekday, excelWeekNumber, excelWeekStart, excelYearFraction, indexExcelHolidays, isExcelDateSerial, offsetExcelWorkingDays } from './excel-calendar';
import { parseFormulaDateText } from './local-date-text';
import { analysisAddInFunctions, analysisAddInPrefix, excelFunctionNames } from './excel-function-names';
import { readNumberText } from './local-number-text';
import { internalReturn, modifiedReturn, netPresentValue, type CashFlow } from './formula-cash-flow';
import { complexPair, complexPower, complexProductPower, complexUnary, complexUnaryNames, formatComplex, mergeComplexUnits,
  multiplyComplex, parseComplex, type ComplexNumber } from './formula-complex';
import { convertUnit } from './formula-convert';
import { bessel } from './formula-bessel';
import { betaDistribution, betaQuantile, fDistribution, fQuantile, fTestProbability, studentDistribution, studentQuantile, studentTail } from './formula-beta';
import { binomialDistribution, binomialInverse, binomialRange, hypergeometricDistribution, negativeBinomialDistribution } from './formula-discrete';
import { gamma, gammaDistribution, gammaQuantile, logGamma } from './formula-gamma';
import { erf, erfDifference, erfc, normalCdf, normalDensity, normalQuantile } from './formula-normal';
import { datedDepreciationValue, depreciationArguments, depreciationValue } from './formula-depreciation';
import { accruedCouponValue, annuityNames, annuityValue, bondNames, bondValue, compoundRateArguments, compoundRateValue, couponNames, couponValue,
  discountSecurityNames, discountSecurityValue, dollarQuoteValue, maturitySecurityNames, maturitySecurityValue,
  oddBondDateCounts, oddFirstBondValue, oddLastBondValue, treasuryBillNames, treasuryBillValue } from './formula-finance';
import { findLegacyLookupIndex, findLookupIndex, indexLookup, tableLookup, type VisitLookupKeys } from './formula-lookup';
import { captureError, chooseArray, chooseValueArray, eliminateMatrix, expandFormulaArray, filterArray, firstAfter, flattenArray, FormulaCalculationLimit, FormulaError, formulaSortComparator,
  generatedArrayPositions, identityMatrix, legacyArrayPadding, mapFormulaArray, MAX_DENSE_ARRAY_SCAN, mergeOccupiedPositions, multiplyMatrices, reorderArray, sliceArray, stackArrays, transposeArray, trimArrayBounds, uniqueArray, weightedRankReader, wrapVector,
  type FormulaArray, type SelectedInterval } from './formula-array';
import { groupFormulaRows } from './formula-groupby';
import type { GroupAggregate } from './formula-grouping';
import { pivotFormulaRows } from './formula-pivotby';
import { regressionArray } from './formula-regression';
import { forecastObservations, forecastTimeline, maxForecastPeriod, type Observation } from './formula-forecast';
import { regexFormula, runFormulaRegex, type RegexFunction } from './formula-regex';
import { formulaByteLength, formulaDoubleByteCharacters, sliceFormulaBytes } from './formula-byte-text';
import { convertJapaneseTextWidth } from './formula-text-width';
import { cellNumberFormatInformation, formatFormulaBaht, formatFormulaDollar, formatFormulaFixed, formatFormulaGeneral, formatFormulaText } from './number-formats';
import { createFormulaTranslator } from './shared-formulas';
import { structuredBracketEnd, tableReference, type TableReferenceSource } from './structured-references';
import { wildcardMatcher, wildcardSearch } from './wildcard-matcher';

export const MAX_FORMULA_LENGTH = 8192;
const MAX_TEXT_LENGTH = 32767;
const MAX_ACCUMULATED_TEXT_LENGTH = 4 * 1024 * 1024;
const MAX_NESTING = 128;
const MAX_ROW = 1_048_576;
const MAX_COLUMN = 16_384;
const cellRef = /^(\$?)[A-Z]{1,3}(\$?)[1-9]\d*$/i;
const columnRef = /^\$?[A-Z]{1,3}$/i;
const rowRef = /^\$?[1-9]\d*$/;
const numberToken = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
export const formulaName = /^[\p{L}_\\][\p{L}\p{M}\p{N}_.\\]*$/u;
const anchorArrayName = /^(?:_xlfn\.)?ANCHORARRAY$/i;
const savedFunctionPrefix = /^_(?:xlfn\.(?:_xlws\.)?|xlws\.)/i;
const savedParameterPrefix = /^_xlpm\./i;
const displayArrayFunctions = new Set(['FILTER', 'FILTERXML', 'RANDARRAY', 'SEQUENCE', 'SORT', 'SORTBY', 'TRANSPOSE', 'UNIQUE']);
const lookupReferenceNames = new Set(['INDEX', 'XLOOKUP']);
const referenceFunctionName = /^(?:_xlfn\.(?:_xlws\.)?)?(OFFSET|INDIRECT|INDEX|XLOOKUP|CHOOSE|IF|IFS|SWITCH|TRIMRANGE|_TRO_(?:ALL|LEADING|TRAILING))$/i;
const trimOperators = new Map([['.:', 1], [':.', 2], ['.:.', 3]]);
const trimReferences = new Map([['_TRO_LEADING', 1], ['_TRO_TRAILING', 2], ['_TRO_ALL', 3]]);
const statisticalAggregateModes = new Map([
  ['AVERAGEA', 1], ['MAXA', 4], ['MINA', 5],
  ['STDEV', 7], ['STDEV.S', 7], ['STDEVA', 7], ['STDEVP', 8], ['STDEV.P', 8], ['STDEVPA', 8],
  ['VAR', 10], ['VAR.S', 10], ['VARA', 10], ['VARP', 11], ['VAR.P', 11], ['VARPA', 11], ['MEDIAN', 12]
]);
const orderStatisticModes = new Map([
  ['LARGE', 14], ['SMALL', 15], ['PERCENTILE', 16], ['PERCENTILE.INC', 16], ['PERCENTILE.EXC', 18],
  ['QUARTILE', 17], ['QUARTILE.INC', 17], ['QUARTILE.EXC', 19]
]);
const rankNames = new Set(['RANK', 'RANK.EQ', 'RANK.AVG']);
const percentRankNames = new Set(['PERCENTRANK', 'PERCENTRANK.INC', 'PERCENTRANK.EXC']);
const normalDistributionNames = new Set(['NORM.DIST', 'NORM.S.DIST', 'NORM.INV', 'NORM.S.INV', 'NORMDIST', 'NORMSDIST', 'NORMINV',
  'NORMSINV', 'LOGNORM.DIST', 'LOGNORM.INV', 'LOGNORMDIST', 'LOGINV', 'PHI', 'GAUSS', 'STANDARDIZE']);
const gammaDistributionNames = new Set(['GAMMA.DIST', 'GAMMADIST', 'GAMMA.INV', 'GAMMAINV', 'CHISQ.DIST', 'CHISQ.DIST.RT',
  'CHISQ.INV', 'CHISQ.INV.RT', 'CHIDIST', 'CHIINV']);
const studentDistributionNames = new Set(['T.DIST', 'T.DIST.RT', 'T.DIST.2T', 'T.INV', 'T.INV.2T', 'TDIST', 'TINV']);
const fDistributionNames = new Set(['F.DIST', 'F.DIST.RT', 'F.INV', 'F.INV.RT', 'FDIST', 'FINV']);
const discreteDistributionNames = new Set(['POISSON', 'POISSON.DIST', 'BINOMDIST', 'BINOM.DIST', 'BINOM.DIST.RANGE', 'BINOM.INV', 'CRITBINOM',
  'NEGBINOMDIST', 'NEGBINOM.DIST']);
const pairedStatisticNames = new Set(['CORREL', 'PEARSON', 'RSQ', 'COVAR', 'COVARIANCE.P', 'COVARIANCE.S',
  'SLOPE', 'INTERCEPT', 'FORECAST', 'FORECAST.LINEAR', 'STEYX']);
const pairedSquareTerms = new Map<string, (x: number, y: number) => number>([
  ['SUMX2MY2', (x, y) => x * x - y * y],
  ['SUMX2PY2', (x, y) => x * x + y * y],
  ['SUMXMY2', (x, y) => (x - y) ** 2]
]);
const aggregateNames = new Set(['SUM', 'SUMSQ', 'PRODUCT', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'AND', 'OR', 'XOR', 'CONCAT',
  ...statisticalAggregateModes.keys()]);
const scalarNames = new Set(['TRUE', 'FALSE', 'NA']);
const cellInformationNames = new Set(['address', 'row', 'col', 'contents', 'type', 'format', 'color', 'parentheses', 'prefix', 'protect', 'width']);
const multipleRoundingNames = new Set(['CEILING', 'FLOOR', 'CEILING.MATH', 'FLOOR.MATH', 'CEILING.PRECISE', 'FLOOR.PRECISE', 'ISO.CEILING', 'MROUND']);
const unaryMathFunctions = new Map<string, (value: number) => number>([
  ['EXP', Math.exp], ['LN', Math.log], ['LOG10', Math.log10], ['SIGN', Math.sign],
  ['SQRT', Math.sqrt], ['SQRTPI', value => Math.sqrt(value * Math.PI)],
  ['FACT', value => factorial(value, 1)], ['FACTDOUBLE', value => factorial(value, 2)],
  ['SIN', Math.sin], ['COS', Math.cos], ['TAN', Math.tan],
  ['ASIN', Math.asin], ['ACOS', Math.acos], ['ATAN', Math.atan], ['ACOT', value => Math.atan2(1, value)],
  ['COT', reciprocalTrig(Math.tan)], ['CSC', reciprocalTrig(Math.sin)], ['SEC', reciprocalTrig(Math.cos)],
  ['SINH', Math.sinh], ['COSH', Math.cosh], ['TANH', Math.tanh],
  ['ASINH', Math.asinh], ['ACOSH', Math.acosh], ['ATANH', Math.atanh], ['ACOTH', value => Math.atanh(1 / value)],
  ['COTH', reciprocalTrig(Math.tanh)], ['CSCH', reciprocalTrig(Math.sinh)], ['SECH', reciprocalTrig(Math.cosh)],
  ['DEGREES', value => value * (180 / Math.PI)], ['RADIANS', value => value * (Math.PI / 180)]
]);
const legacyRadix = { BIN: 2, OCT: 8, DEC: 10, HEX: 16 } as const;
const legacyRadixName = /^(BIN|OCT|DEC|HEX)2(BIN|OCT|DEC|HEX)$/;
const bitOperationNames = new Set(['BITAND', 'BITOR', 'BITXOR', 'BITLSHIFT', 'BITRSHIFT']);
const bitValueLimit = 2 ** 48;
const typeCheckNames = new Set(['ISBLANK', 'ISERR', 'ISERROR', 'ISLOGICAL', 'ISNA', 'ISNONTEXT', 'ISNUMBER', 'ISTEXT', 'ERROR.TYPE']);
const textPositionNames = new Set(['FIND', 'SEARCH', 'LEFT', 'RIGHT', 'FINDB', 'SEARCHB', 'LEFTB', 'RIGHTB']);
const textEditArgumentCounts = new Map([['LOWER', 1], ['UPPER', 1], ['ASC', 1], ['DBCS', 1], ['JIS', 1],
  ['REPT', 2], ['MID', 3], ['REPLACE', 4], ['MIDB', 3], ['REPLACEB', 4]]);
const surrogatePair = /[\ud800-\udbff][\udc00-\udfff]/;
const dateArgumentCounts = new Map([
  ['DATE', 3], ['TIME', 3], ['YEAR', 1], ['MONTH', 1], ['DAY', 1], ['HOUR', 1], ['MINUTE', 1], ['SECOND', 1],
  ['DAYS', 2], ['DATEDIF', 3], ['EDATE', 2], ['EOMONTH', 2], ['WEEKDAY', 1], ['DATEVALUE', 1], ['TIMEVALUE', 1]
]);
const workdayNames = new Set(['NETWORKDAYS', 'NETWORKDAYS.INTL', 'WORKDAY', 'WORKDAY.INTL']);
const euroRates = new Map<string, readonly [rate: number, places: number]>([
  ['EUR', [1, 2]], ['ATS', [13.7603, 2]], ['BEF', [40.3399, 0]], ['DEM', [1.95583, 2]],
  ['ESP', [166.386, 0]], ['FIM', [5.94573, 2]], ['FRF', [6.55957, 2]], ['GRD', [340.75, 0]],
  ['IEP', [0.787564, 2]], ['ITL', [1936.27, 0]], ['LUF', [40.3399, 0]], ['NLG', [2.20371, 2]],
  ['PTE', [200.482, 0]], ['SIT', [239.64, 2]]
]);
const conditionalAggregateNames = new Set(['COUNTIFS', 'SUMIF', 'SUMIFS', 'AVERAGEIF', 'AVERAGEIFS', 'MINIFS', 'MAXIFS']);
const databaseSummaryModes = new Map([
  ['DAVERAGE', 1], ['DCOUNT', 2], ['DCOUNTA', 3], ['DMAX', 4], ['DMIN', 5], ['DPRODUCT', 6],
  ['DSTDEV', 7], ['DSTDEVP', 8], ['DSUM', 9], ['DVAR', 10], ['DVARP', 11], ['DGET', 0]
]);
const lookupNames = new Set(['MATCH', 'XMATCH', 'VLOOKUP', 'HLOOKUP', 'LOOKUP']);
const omittedLambdaArgument = new FormulaError('#VALUE!');
// Windows-1252 maps these bytes outside the corresponding Unicode positions.
const windows1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';
let macRoman: string | undefined;
type Argument = [start: number, end: number];
type VisitNumericPairs = (visit: (left: number, right: number, weight: number) => void) => void;
type StatisticalInput = ReferenceValue | FormulaArray | number;

export type Scalar = number | string | boolean | null;
type Value = Scalar | FormulaArray | FormulaLambda | undefined;

export interface Reference {
  sheet?: string;
  firstRow: number;
  lastRow: number;
  firstColumn: number;
  lastColumn: number;
}

export type PivotAnchors = Map<string, Map<string, Reference> | null>;

export interface ReferenceValue {
  areas: readonly Reference[];
  isRange: boolean;
  implicitCell?: Reference;
  threeDimensional?: true;
  zeroForBlanks?: true;
}

interface NameReference {
  name: string;
  sheet?: string | null;
  invalidAddress?: boolean;
}

type ReferenceTarget = ReferenceValue | NameReference | { table?: string; specifier: string; sheet?: string }
  | { call: string; span: Argument } | { endpoints: [ParsedReference, ParsedReference] }
  | { intersection: ParsedReference[] } | { union: Argument };
interface ParsedReference { target: ReferenceTarget; end: number; spill?: true; lastSheet?: string; trimMode?: number }
type FormulaTokens = string[] & { spaces?: Set<number> };

export interface FormulaLambda {
  parameterCount: number;
  aggregate?: string;
  invoke(args: readonly (FormulaOperand | FormulaError)[]): Value;
}

export type FormulaOperand = Scalar | ReferenceValue | FormulaLambda | FormulaArray;
type LookupArea = Reference | FormulaArray;
type MapReferences = (evaluate: (reference: ReferenceValue, value: Scalar) => Scalar, input?: Scalar | FormulaArray) => FormulaArray;
const referenceArrays = new WeakMap<FormulaArray, MapReferences>();

export interface RankSample {
  count: number;
  storedValues: number;
  rankValue: (rank: number) => number;
}

export interface DefinitionOrigin {
  sheet: string;
  currentSheet: string;
  row: number;
  column: number;
}

function isReference(value: FormulaOperand): value is ReferenceValue {
  return value !== null && typeof value === 'object' && 'areas' in value;
}

export { FormulaError };

type RangeValue = Scalar | FormulaError;
class UnresolvedFormulaName extends Error {}
interface SortKey { array: FormulaArray; order: 1 | -1 }
interface AggregateRangeFilter {
  skipHidden: boolean;
  skipFiltered?: boolean;
  skipNested?: 'subtotal' | 'both';
}
type VisitFormulaCells = (ref: Reference, visit: (value: RangeValue, row: number, column: number) => false | void,
  matches?: (row: number, column: number) => boolean, reverse?: boolean, filter?: AggregateRangeFilter) => void;
type EvaluateDatabaseCriterion = (source: Reference, formula: string, field: (name: string) => Reference | undefined) => Scalar;
interface FormulaCriterion {
  range: Reference;
  matches(value: RangeValue): boolean;
}

export class FormulaReader {
  private readonly tokens: FormulaTokens;
  private index = 0;
  private end: number;
  private depth = 0;
  private arrayContext = false;
  private declaredArrayContext = false;
  private legacyArrayContext = false;
  private spillArrayContext = false;
  private letBindings?: Map<string, FormulaOperand | FormulaError>;
  private remainingAccumulation = MAX_DENSE_ARRAY_SCAN;

  constructor(formula: string | FormulaTokens, private readonly readCell: (ref: Reference) => Scalar,
    private readonly visitCells: VisitFormulaCells,
    private readonly lookupName?: (name: string, sheet?: string | null) => FormulaOperand | undefined,
    private readonly origin?: DefinitionOrigin, private readonly resolveSheetName?: (sheet: string | undefined) => string,
    private readonly date1904?: boolean, private readonly readClock?: (dayOnly: boolean) => number,
    private readonly readFormula?: (ref: Reference, includeLegacyArray?: boolean) => string | undefined,
    private readonly lookupTable?: (name?: string, sheet?: string) => TableReferenceSource | undefined,
    private readonly position?: { row: number; column: number },
    private readonly arrayFromRange?: (range: Reference, compactOnly?: boolean) => FormulaArray | undefined,
    private readonly readSpillRange?: (anchor: Reference) => Reference | undefined,
    private readonly resolveSheetSpan?: (first: string, last: string) => readonly string[],
    private readonly visitDisplayedRangeValues?: (range: Reference, visit: (value: RangeValue, weight: number) => void) => void,
    private readonly reuseRankSample?: (range: Reference, build: () => RankSample) => RankSample,
    private readonly uncachedErrorCell = false, private readonly textCodePoints = false,
    private readonly evaluateDatabaseCriterion?: EvaluateDatabaseCriterion,
    private readonly macRomanText = false, private readonly sheetCount = 1,
    private readonly sheetNumber: (name?: string) => number | undefined = name => name === undefined ? 1 : undefined,
    private readonly readCellMetadata?: (reference: Reference, information: 'format' | 'type' | 'phonetic' | 'prefix' | 'protect') => string | number | undefined,
    private readonly readRandom: () => number = Math.random,
    private readonly tryConditionalSpillScan?: (scan: () => boolean) => boolean,
    private readonly reuseForecastHistory?: (values: Reference, timeline: Reference, build: () => Observation[]) => Observation[],
    private readonly readColumnWidth?: (reference: Reference) => readonly [number, boolean],
    private readonly euroToolBooks?: ReadonlySet<string>,
    private readonly readPivotResult?: (ref: Reference, measure: string, filters: readonly (readonly [string, Scalar])[]) => Reference | undefined) {
    this.tokens = typeof formula === 'string' ? tokenizeFormula(formula) : formula;
    this.end = this.tokens.length;
  }

  static collectPivotAnchors(formula: string, sheets: PivotAnchors, current?: string, translated?: boolean): boolean {
    try {
      const reader = new FormulaReader(formula, () => null, () => {});
      const { tokens } = reader;
      for (let index = 0; index + 1 < tokens.length; index++) {
        if (tokens[index + 1] !== '(' || tokens[index].replace(savedFunctionPrefix, '').toUpperCase() !== 'GETPIVOTDATA') continue;
        reader.index = index + 2;
        const anchor = reader.arguments()[1];
        if (!anchor) continue;
        const [start, end] = anchor;
        reader.end = end;
        const ref = reader.referenceAt(start);
        reader.end = tokens.length;
        // Names, spill references and calculated addresses can depend on other sheets.
        if (!ref || ref.end !== end || ref.lastSheet || ref.spill || !('areas' in ref.target)) return false;
        const area = ref.target.areas[0];
        const sheet = (area?.sheet ?? current)?.toLowerCase();
        if (!area || !sheet) return false;
        if (translated) {
          sheets.set(sheet, null);
          continue;
        }
        let anchors = sheets.get(sheet);
        if (anchors === null) continue;
        if (!anchors) sheets.set(sheet, anchors = new Map());
        const { firstRow, lastRow, firstColumn, lastColumn } = area;
        anchors.set(`${firstRow},${lastRow},${firstColumn},${lastColumn}`, area);
        // shortcut: above 128 distinct anchors read all PivotTables on that sheet, revisit if large anchor sets are common.
        if (anchors.size > 128) sheets.set(sheet, null);
      }
      return true;
    } catch { return false; }
  }

  read(): Scalar {
    const value = scalar(this.readResult());
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('Unsupported formula.');
    }
    return value;
  }

  static plainReference(formula: string): ReferenceValue | undefined {
    const reader = new FormulaReader(formula, () => null, () => {});
    const ref = reader.referenceTargetAt(0);
    if (ref && ref.end === reader.end && ref.lastSheet === undefined && ref.trimMode === undefined && 'areas' in ref.target) {
      return ref.target;
    }
  }

  readHyperlinkTarget(): string | undefined {
    let parentheses = 0;
    while (this.peek() === '(') {
      this.take();
      parentheses++;
      if (parentheses > MAX_NESTING) return;
    }
    if (this.take().replace(savedFunctionPrefix, '').toUpperCase() !== 'HYPERLINK') return;
    this.expect('(');
    const args = this.hyperlinkArguments();
    while (parentheses--) this.expect(')');
    if (this.index !== this.end) return;
    return this.argument(args[0], () => this.hyperlinkText(scalar(this.expression())));
  }

  readResult(array: boolean | 'legacy' = false): Scalar | FormulaArray {
    const previous = this.arrayContext, previousDeclared = this.declaredArrayContext, previousLegacy = this.legacyArrayContext;
    this.arrayContext ||= !!array;
    this.declaredArrayContext ||= !!array;
    this.legacyArrayContext ||= array === 'legacy';
    try {
      const result = this.expression();
      if (this.index !== this.end || result === undefined) throw new Error('Unsupported formula.');
      if (isLambda(result)) throw new FormulaError('#CALC!');
      return result;
    } finally {
      this.arrayContext = previous;
      this.declaredArrayContext = previousDeclared;
      this.legacyArrayContext = previousLegacy;
    }
  }

  readDefinition(): FormulaOperand {
    this.arrayContext = true;
    const operand = this.readOperand();
    if (this.origin && isReference(operand) && (operand.areas.some(area => area.sheet === undefined)
      || (operand.implicitCell && operand.implicitCell.sheet === undefined))) return this.bindReferenceSheet(operand);
    return isArray(operand) && operand.rows === 1 && operand.columns === 1 ? operand.read(0) : operand;
  }

  private readOperand(): FormulaOperand {
    // Excel permits parenthesized union references in name definitions.
    for (let nesting = 0; this.peek() === '('; nesting++) {
      if (nesting >= MAX_NESTING) throw new Error('Formula nesting exceeds the preview limit.');
      let depth = 1, next = this.index + 1;
      while (depth && next < this.end) {
        const token = this.tokens[next++];
        if (token === '(') depth++;
        else if (token === ')') depth--;
      }
      if (depth || next !== this.end) break;
      this.index++; this.end--;
    }
    const member = () => {
      const reference = this.referenceArgument(true);
      return reference === undefined ? this.expression() : reference;
    };
    const first = member();
    if (first === undefined || (typeof first === 'number' && !Number.isFinite(first))) {
      throw new Error('Unsupported formula.');
    }
    if (this.index === this.end) {
      if (isReference(first) && first.isRange && first.areas.length === 1) {
        const [area] = first.areas;
        if (area.firstRow === area.lastRow && area.firstColumn === area.lastColumn) return { ...first, isRange: false };
      }
      return first;
    }

    if (this.peek() !== ',') throw new Error('Unsupported formula.');
    if (!isReference(first)) throw new FormulaError('#VALUE!');
    const areas = [...first.areas];
    while (this.index < this.end) {
      this.expect(',');
      const value = member();
      if (this.index !== this.end && this.peek() !== ',') throw new Error('Unsupported formula.');
      if (value === undefined || !isReference(value)) throw new FormulaError('#VALUE!');
      for (const area of value.areas) {
        if (areas.length >= MAX_FORMULA_LENGTH) throw new Error('Name contains too many reference areas.');
        areas.push(area);
      }
    }
    return { areas, isRange: true };
  }

  private expression(): Value {
    let value = this.concatenate();
    while (['=', '<>', '<', '>', '<=', '>='].includes(this.peek())) {
      const operator = this.take();
      const right = this.concatenate();
      value = elementwise([value, right], read => compareFormulaValues(read(0), read(1), operator));
    }
    return value;
  }

  private concatenate(): Value {
    let value = this.add();
    while (this.peek() === '&') {
      this.take();
      const right = this.add();
      value = elementwise([value, right], read => {
        const result = text(read(0)) + text(read(1));
        checkTextLength(result.length);
        return result;
      });
    }
    return value;
  }

  private add(): Value {
    let value = this.multiply();
    while (this.peek() === '+' || this.peek() === '-') {
      const operator = this.take();
      const right = this.multiply();
      value = elementwise([value, right], read => {
        const left = this.arithmeticNumber(read(0)), right = this.arithmeticNumber(read(1));
        return operator === '+' ? left + right : left - right;
      });
    }
    return value;
  }

  private multiply(): Value {
    let value = this.power();
    while (this.peek() === '*' || this.peek() === '/') {
      const operator = this.take();
      const right = this.power();
      value = elementwise([value, right], read => {
        const left = this.arithmeticNumber(read(0)), right = this.arithmeticNumber(read(1));
        if (operator === '/' && right === 0) throw new FormulaError('#DIV/0!');
        return operator === '*' ? left * right : left / right;
      });
    }
    return value;
  }

  private power(): Value {
    let value = this.percent();
    while (this.peek() === '^') {
      this.take();
      const left = !this.arrayContext && !isArray(value) ? this.arithmeticNumber(value) : value;
      const right = this.percent();
      value = elementwise([left, right], read => excelPower(this.arithmeticNumber(read(0)), this.arithmeticNumber(read(1))));
    }
    return value;
  }

  private percent(): Value {
    let value = this.unary();
    while (this.peek() === '%') {
      this.take();
      value = elementwise([value], read => this.arithmeticNumber(read(0)) / 100);
    }
    return value;
  }

  private unary(): Value {
    if (this.peek() === '@') {
      this.take();
      const ref = this.referenceAt(this.index);
      if (ref) {
        this.index = ref.end;
        return this.singleValue(this.referenceValue(ref));
      }
      const previous = this.arrayContext;
      this.arrayContext = true;
      try { return this.singleValue(this.nested(() => this.unary())); }
      finally { this.arrayContext = previous; }
    }
    if (this.peek() !== '+' && this.peek() !== '-') return this.primary();
    const sign = this.take();
    const value = this.nested(() => this.unary());
    return sign === '+' ? value : elementwise([value], read => -this.arithmeticNumber(read(0)));
  }

  private primary(): Value {
    let value = this.atom();
    while (isLambda(value) && this.peek() === '(') {
      this.take();
      value = this.invokeLambda(value);
    }
    return value;
  }

  private atom(): Value {
    if (this.peek() === '{') {
      const array = this.arrayConstant();
      return this.arrayContext ? array : array.read(0);
    }
    const start = this.index;
    const token = this.take();
    if (this.peek() === '!' && externalWorkbookId(token) === token
      && this.tokens[this.index + 1]?.toUpperCase() === 'EUROCONVERT' && this.tokens[this.index + 2] === '(') {
      if (!this.euroToolBooks?.has(token)) throw new FormulaError('#NAME?');
      this.index += 3;
      return this.nested(() => this.euroConvert());
    }
    if (formulaName.test(token) && this.peek() === '(' && !anchorArrayName.test(token) && !referenceFunctionName.test(token)
      && !(cellRef.test(token) && this.tokens.spaces?.has(this.index))) {
      this.take();
      const name = token.toUpperCase().replace(/^_XLFN\.(?:_XLWS\.)?/, '');
      const previous = this.spillArrayContext;
      this.spillArrayContext = true;
      try { return this.nested(() => this.call(name, token)); }
      finally { this.spillArrayContext = previous; }
    }
    const ref = this.referenceAt(start);
    if (ref) {
      this.index = ref.end;
      const operand = this.referenceValue(ref);
      if (!isReference(operand)) return operand;
      if (!ref.spill && (operand.zeroForBlanks || ('call' in ref.target && lookupReferenceNames.has(ref.target.call)))) {
        if (operand.isRange && !this.arrayContext && 'call' in ref.target && ref.target.call === 'INDEX') {
          return this.intersectReference(operand, '#REF!');
        }
        return this.lookupValue(operand);
      }
      const calculated = ref.trimMode !== undefined || ('call' in ref.target && ref.target.call !== 'IF') ||
        'endpoints' in ref.target || 'intersection' in ref.target;
      if (this.arrayContext || (ref.spill && this.spillArrayContext)) {
        const array = this.arrayReference(operand);
        return calculated ? { ...array, zeroForBlanks: true } : array;
      }
      return operand.isRange ? this.intersectReference(operand) : this.readCell(operand.areas[0]);
    }
    if (token === '(') {
      const value = this.nested(() => this.expression());
      this.expect(')');
      return value;
    }
    if (token.startsWith('"')) return token.slice(1, -1).replace(/""/g, '"');
    if (numberToken.test(token)) return Number(token);
    if (token.toUpperCase() === 'TRUE') return true;
    if (token.toUpperCase() === 'FALSE') return false;
    if (token.startsWith('#') && token !== '#') throw new FormulaError(token.toUpperCase());
    throw new Error('Unsupported formula token.');
  }

  private call(name: string, token: string): Value {
    const local = this.letBindings?.get(bindingName(name));
    if (isLambda(local)) return this.invokeLambda(local);
    if (name.startsWith(analysisAddInPrefix)) {
      const functionName = name.slice(analysisAddInPrefix.length);
      if (analysisAddInFunctions.has(functionName)) name = functionName;
    }
    if (name === 'LAMBDA') return this.lambda();
    if (name === 'ISOMITTED') {
      const args = this.arguments();
      if (args.length !== 1) throw new FormulaError('#VALUE!');
      return captureError(() => this.arrayOperand(args[0])) === omittedLambdaArgument;
    }
    if (name === 'BYROW' || name === 'BYCOL') return this.byAxis(name === 'BYROW');
    if (name === 'MAP') return this.map();
    if (name === 'MAKEARRAY') return this.makeArray();
    if (name === 'SCAN' || name === 'REDUCE') return this.accumulate(name === 'SCAN');
    if (name === 'AVEDEV' || name === 'DEVSQ') return this.deviation(name === 'AVEDEV');
    if (name === 'TRIMMEAN') return this.trimmedMean();
    if (name === 'KURT' || name === 'SKEW' || name === 'SKEW.P') return this.shapeStatistic(name);
    if (name === 'GEOMEAN' || name === 'HARMEAN') return this.positiveMean(name === 'GEOMEAN');
    if (name === 'GCD' || name === 'LCM') return this.commonInteger(name === 'LCM');
    if (name === 'MULTINOMIAL') return this.multinomial();
    if (name === 'DELTA' || name === 'GESTEP') return this.numericTest(name === 'GESTEP');
    if (name === 'PERCENTOF') return this.percentOf();
    if (aggregateNames.has(name)) return this.aggregate(name);
    if (name === 'COUNTBLANK') return this.countBlank();
    if (name === 'COUNTIF') return this.countIf();
    if (conditionalAggregateNames.has(name)) return this.conditionalAggregate(name);
    const databaseMode = databaseSummaryModes.get(name);
    if (databaseMode !== undefined) return this.databaseSummary(databaseMode);
    const orderStatistic = orderStatisticModes.get(name);
    if (orderStatistic !== undefined) return this.orderStatistic(orderStatistic);
    if (name === 'MODE' || name === 'MODE.SNGL' || name === 'MODE.MULT') return this.mode(name === 'MODE.MULT');
    const percentRank = percentRankNames.has(name);
    if (percentRank || rankNames.has(name)) return this.rankOfValue(name, percentRank);
    if (pairedStatisticNames.has(name)) return this.pairedStatistic(name);
    if (name === 'FORECAST.ETS' || name === 'FORECAST.ETS.CONFINT' ||
      name === 'FORECAST.ETS.SEASONALITY' || name === 'FORECAST.ETS.STAT') return this.exponentialForecast(name);
    if (name === 'LINEST' || name === 'LOGEST' || name === 'TREND' || name === 'GROWTH') return this.regression(name);
    const squareTerm = pairedSquareTerms.get(name);
    if (squareTerm) return this.pairedSquares(squareTerm);
    if (annuityNames.has(name)) return this.annuity(name);
    const compoundRateCount = compoundRateArguments.get(name);
    if (compoundRateCount) return this.compoundRate(name, compoundRateCount);
    if (name === 'DOLLARDE' || name === 'DOLLARFR') return this.dollarQuote(name === 'DOLLARDE');
    if (name === 'EUROCONVERT') return this.euroConvert();
    if (discountSecurityNames.has(name) || treasuryBillNames.has(name)) return this.shortSecurity(name);
    if (name === 'ACCRINT' || maturitySecurityNames.has(name)) return this.interestSecurity(name);
    const oddBondDates = oddBondDateCounts.get(name);
    if (oddBondDates) return this.oddBond(name, oddBondDates);
    if (couponNames.has(name)) return this.coupon(name, 3);
    if (bondNames.has(name)) return this.coupon(name, name === 'PRICE' || name === 'YIELD' ? 6 : 5);
    const depreciationCounts = depreciationArguments.get(name);
    if (depreciationCounts) return this.depreciation(name, depreciationCounts);
    if (name === 'AMORLINC' || name === 'AMORDEGRC') return this.datedDepreciation(name === 'AMORDEGRC');
    if (name === 'ISPMT') return this.equalPrincipalInterest();
    if (name === 'FVSCHEDULE') return this.scheduledFutureValue();
    if (name === 'NPV' || name === 'IRR' || name === 'MIRR') return this.cashFlow(name);
    if (name === 'XNPV' || name === 'XIRR') return this.datedCashFlow(name === 'XNPV');
    if (name === 'IFERROR' || name === 'IFNA') return this.conditional(name);
    if (typeCheckNames.has(name)) return this.typeCheck(name);
    if (name === 'ISREF' || name === 'AREAS' || name === 'TYPE') return this.referenceInfo(name);
    if (name === 'SHEET' || name === 'SHEETS') return this.sheetInfo(name === 'SHEETS');
    if (name === 'CELL') return this.cellInformation();
    if (name === 'HYPERLINK') return this.hyperlink();
    if (name === 'N' || name === 'T') {
      const args = this.arguments();
      if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      const convert = (value: Scalar) => {
        if (typeof value === 'number') finiteMath(value);
        if (name === 'T') return typeof value === 'string' ? value : '';
        return typeof value === 'number' || typeof value === 'boolean' ? Number(value) : 0;
      };
      if (this.legacyArrayContext) {
        // Excel repeats the converted first value across a legacy array result.
        const value = this.arrayArgument(args[0]);
        return convert(isArray(value) ? value.read(0) : value);
      }
      return this.scalarFunctionArguments(args, read => convert(read(0)));
    }
    if (textPositionNames.has(name)) return this.textPosition(name);
    const textEditArgs = textEditArgumentCounts.get(name);
    if (textEditArgs) return this.editText(name, textEditArgs);
    if (name === 'TEXTBEFORE' || name === 'TEXTAFTER') return this.textAroundDelimiter(name === 'TEXTAFTER');
    if (name === 'TEXTSPLIT') return this.textSplit();
    if (name === 'REGEXTEST' || name === 'REGEXEXTRACT' || name === 'REGEXREPLACE') return this.regex(name);
    if (name === 'CHAR' || name === 'CODE') return this.characterCode(name === 'CHAR');
    if (name === 'LEN' || name === 'LENB' || name === 'UNICODE' || name === 'UNICHAR') {
      const args = this.arguments();
      if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      const doubleByte = name === 'LENB' ? formulaDoubleByteCharacters() : undefined;
      return this.liftScalar(args, read => {
        const input = read(0);
        if (name === 'UNICHAR') {
          const code = Math.trunc(number(input));
          if (!(code >= 1 && code <= 0x10FFFF)) throw new FormulaError('#VALUE!');
          if (code >= 0xD800 && code <= 0xDFFF) throw new FormulaError('#N/A');
          return String.fromCodePoint(code);
        }
        const value = text(input);
        if (name === 'LENB') return doubleByte ? formulaByteLength(value, doubleByte) : value.length;
        if (name === 'LEN') return this.textCodePoints && surrogatePair.test(value) ? codePointCount(value) : value.length;
        const code = value.codePointAt(0);
        if (code === undefined || (code >= 0xD800 && code <= 0xDFFF)) throw new FormulaError('#VALUE!');
        return code;
      });
    }
    if (name === 'TRIM' || name === 'CLEAN' || name === 'PROPER') {
      const args = this.arguments();
      if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      return elementwise([this.arrayArgument(args[0])], read => {
        const input = text(read(0));
        if (name === 'TRIM') return input.replace(/^ +| +$/g, '').replace(/ {2,}/g, ' ');
        if (name === 'CLEAN') return input.replace(/[\x00-\x1f]/g, '');
        const result = input.toLowerCase().replace(/(\p{L})([\p{L}\p{M}]*)/gu,
          (_, first: string, rest: string) => first.toUpperCase() + rest);
        checkTextLength(result.length);
        return result;
      });
    }
    if (name === 'SUBSTITUTE') return this.substitute();
    if (name === 'ENCODEURL') {
      const args = this.arguments();
      if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      return this.scalarFunctionArguments(args, read => {
        const input = text(read(0));
        checkTextLength(input.length);
        let encoded: string;
        try {
          encoded = encodeURIComponent(input).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
        } catch { throw new FormulaError('#VALUE!'); }
        checkTextLength(encoded.length);
        return encoded;
      });
    }
    if (name === 'NOT') {
      const args = this.arguments();
      if (args.length !== 1 || args[0][0] === args[0][1]) throw new Error('Invalid NOT arguments.');
      return this.liftScalar(args, read => !logical(read(0)));
    }
    if (name === 'ABS') {
      const args = this.arguments();
      if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      const span = args[0];
      const input = this.tokens[span[0]] === '{' ? this.arrayArgument(span) : this.argument(span, () => this.expression());
      const absolute = (value: Scalar) => {
        const magnitude = Math.abs(number(value));
        if (!Number.isFinite(magnitude)) throw new FormulaError('#NUM!');
        return magnitude;
      };
      return isArray(input) ? mapFormulaArray(input, (array, position) => absolute(array.read(position))) : absolute(scalar(input));
    }
    if (name === 'INT') {
      const args = this.arguments();
      if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      return this.liftScalar(args, read => {
        const value = this.arithmeticNumber(read(0));
        if (!Number.isFinite(value)) throw new FormulaError('#NUM!');
        return Math.floor(value);
      });
    }
    if (name === 'EVEN' || name === 'ODD') {
      const args = this.arguments(), parity = name === 'ODD' ? 1 : 0;
      if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      return this.liftScalar(args, read => {
        const value = number(read(0));
        if (!Number.isFinite(value)) throw new FormulaError('#NUM!');
        const magnitude = Math.ceil(Math.abs(value));
        // Above the safe-integer range a single parity step cannot be represented.
        const rounded = Number.isSafeInteger(magnitude) && magnitude % 2 !== parity ? magnitude + 1 : magnitude;
        return value < 0 ? -rounded : rounded;
      });
    }
    if (name === 'TRUNC') {
      const args = this.arguments();
      if (args.length > 2 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      return this.liftScalar(args, read => round('ROUNDDOWN',
        excelTruncationInput(number(read(0))), args.length === 1 ? 0 : number(read(1))));
    }
    if (name === 'ROUND' || name === 'ROUNDUP' || name === 'ROUNDDOWN') {
      const args = this.arguments();
      if (args.length !== 2 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
      const evaluate = (read: (index: number) => Scalar) => round(name, number(read(0)), number(read(1)));
      if (this.arrayContext || args.some(([start]) => this.tokens[start] === '{')) return this.liftScalar(args, evaluate);
      return elementwise(args.map(span => this.argument(span, () => this.expression())), evaluate);
    }
    if (multipleRoundingNames.has(name)) return this.roundToMultiple(name);
    if (name === 'PI') {
      if (this.take() !== ')') throw new FormulaError('#VALUE!');
      return Math.PI;
    }
    const unaryMath = unaryMathFunctions.get(name);
    if (unaryMath) return this.unaryMath(unaryMath, name === 'SQRTPI' || name === 'FACTDOUBLE');
    if (name === 'ATAN2') {
      const args = this.arguments();
      if (args.length !== 2 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
      return this.liftScalar(args, read => {
        const x = finiteMath(number(read(0))), y = finiteMath(number(read(1)));
        if (!x && !y) throw new FormulaError('#DIV/0!');
        // Excel orders arguments as (x, y) and uses +π on the negative x axis.
        return Math.atan2(y || 0, x);
      });
    }
    if (name === 'COMBIN' || name === 'COMBINA' || name === 'PERMUT' || name === 'PERMUTATIONA') return this.arrangementCount(name);
    if (name === 'ROMAN' || name === 'ARABIC') {
      const args = this.arguments(), roman = name === 'ROMAN';
      if (args.length > (roman ? 2 : 1) || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      return this.liftScalar(args, read => {
        const value = read(0);
        if (!roman) return readRoman(text(value));
        const form = args.length === 2 ? read(1) : null;
        return writeRoman(Math.floor(number(value)), typeof form === 'boolean' ? form ? 0 : 4 : Math.floor(number(form)));
      });
    }
    if (name === 'BASE' || name === 'DECIMAL') return this.radixConversion(name === 'BASE');
    if (name === 'BESSELI' || name === 'BESSELJ' || name === 'BESSELK' || name === 'BESSELY') {
      const args = this.arguments();
      if (args.length !== 2 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
      const numeric = (input: Scalar) => {
        if (typeof input === 'boolean') throw new FormulaError('#VALUE!');
        return finiteMath(this.arithmeticNumber(input));
      };
      return this.scalarFunctionArguments(args, read => {
        const value = numeric(read(0)), order = numeric(read(1));
        if (order < 0) throw new FormulaError('#NUM!');
        return finiteMath(bessel(name, value, Math.trunc(excelTruncationInput(order))));
      }, true);
    }
    if (normalDistributionNames.has(name)) return this.normalDistribution(name);
    if (gammaDistributionNames.has(name)) return this.gammaDistribution(name);
    if (studentDistributionNames.has(name)) return this.studentDistribution(name);
    if (name === 'CONFIDENCE' || name === 'CONFIDENCE.NORM' || name === 'CONFIDENCE.T') return this.confidence(name === 'CONFIDENCE.T');
    if (name === 'Z.TEST' || name === 'ZTEST') return this.zTest();
    if (name === 'CHISQ.TEST' || name === 'CHITEST') return this.chiSquareTest();
    if (name === 'F.TEST' || name === 'FTEST') return this.fTest();
    if (name === 'T.TEST' || name === 'TTEST') return this.tTest();
    if (name === 'FISHER' || name === 'FISHERINV') return this.fisher(name === 'FISHERINV');
    if (name === 'PROB') return this.probability();
    if (fDistributionNames.has(name)) return this.fDistribution(name);
    if (/^BETA\.?(?:DIST|INV)$/.test(name)) return this.betaDistribution(name);
    if (/^(?:EXPON\.?DIST|WEIBULL(?:\.DIST)?)$/.test(name)) return this.exponentialOrWeibull(name[0] === 'W');
    if (name === 'HYPGEOM.DIST' || name === 'HYPGEOMDIST') return this.hypergeometric(name === 'HYPGEOM.DIST');
    if (discreteDistributionNames.has(name)) return this.discreteDistribution(name);
    if (name === 'GAMMA' || name === 'GAMMALN' || name === 'GAMMALN.PRECISE') {
      const args = this.arguments(), logarithm = name !== 'GAMMA';
      if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      return this.liftScalar(args, read => {
        const value = finiteMath(this.arithmeticNumber(read(0)));
        if (value <= 0 && (logarithm || Number.isInteger(value))) throw new FormulaError('#NUM!');
        return finiteMath(logarithm ? logGamma(value) : gamma(value));
      });
    }
    if (name === 'ERF' || name === 'ERF.PRECISE' || name === 'ERFC' || name === 'ERFC.PRECISE') return this.errorFunction(name);
    if (name === 'CONVERT') {
      const args = this.arguments();
      if (args.length !== 3 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
      return this.scalarFunctionArguments(args, read => {
        const value = read(0);
        if (typeof value === 'boolean') throw new FormulaError('#VALUE!');
        return finiteMath(convertUnit(number(value), text(read(1)), text(read(2))));
      }, true);
    }
    const bases = legacyRadixName.exec(name);
    if (bases && bases[1] !== bases[2]) {
      return this.legacyRadixConversion(legacyRadix[bases[1] as keyof typeof legacyRadix], legacyRadix[bases[2] as keyof typeof legacyRadix]);
    }
    if (bitOperationNames.has(name)) return this.bitOperation(name);
    if (name === 'IMSUM' || name === 'IMPRODUCT') return this.complexAggregate(name === 'IMPRODUCT');
    if (name === 'COMPLEX' || name === 'IMPOWER' || name === 'IMDIV' || name === 'IMSUB' || complexUnaryNames.has(name)) {
      return this.complexMath(name);
    }
    if (name === 'LOG' || name === 'POWER') return this.logOrPower(name === 'LOG');
    if (name === 'SERIESSUM') return this.seriesSum();
    if (name === 'QUOTIENT') {
      const args = this.arguments();
      if (args.length !== 2 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
      return this.liftScalar(args, read => {
        const dividend = finiteMath(number(read(0))), divisor = finiteMath(number(read(1)));
        if (!divisor) throw new FormulaError('#DIV/0!');
        return Math.trunc(excelTruncationInput(finiteMath(dividend / divisor))) || 0;
      });
    }
    if (name === 'ISEVEN' || name === 'ISODD') {
      const args = this.arguments();
      if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      const parity = (read: (index: number) => Scalar) => {
        const input = read(0);
        if (typeof input === 'boolean') throw new FormulaError('#VALUE!');
        const value = finiteMath(this.arithmeticNumber(input));
        return (Math.trunc(excelTruncationInput(value)) % 2 === 0) === (name === 'ISEVEN');
      };
      return this.legacyArrayContext ? this.liftAnalysisToolPak(args, parity)
        : this.liftScalar(args, parity, null, this.arrayContext ? undefined : 'intersect');
    }
    if (name === 'MOD') {
      const args = this.arguments();
      if (args.length !== 2 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
      return this.liftScalar(args, read => {
        const value = number(read(0));
        if (!Number.isFinite(value)) throw new FormulaError('#NUM!');
        const divisor = number(read(1));
        if (!Number.isFinite(divisor)) throw new FormulaError('#NUM!');
        if (!divisor) throw new FormulaError('#DIV/0!');
        const remainder = value % divisor;
        if (!remainder) return 0;
        if (!Number.isInteger(value) || !Number.isInteger(divisor)) {
          const quotient = excelTruncationInput(value / divisor);
          // Cancel exact decimal multiples that acquired a binary rounding error.
          if (quotient && Number.isSafeInteger(quotient) && (quotient * divisor).toPrecision(15) === value.toPrecision(15)) return 0;
        }
        return (remainder < 0) === (divisor < 0) ? remainder : remainder + divisor;
      });
    }
    if (name === 'EXACT') {
      const args = this.arguments();
      if (args.length !== 2) throw new FormulaError('#VALUE!');
      return elementwise(args.map(arg => this.arrayArgument(arg)), read => text(read(0)) === text(read(1)));
    }
    if (name === 'NUMBERVALUE' || name === 'VALUE') return this.textNumber(name === 'NUMBERVALUE');
    if (name === 'FILTERXML') return this.filterXml();
    if (name === 'PHONETIC') return this.phonetic();
    if (name === 'TEXT') return this.formatText();
    if (name === 'FIXED' || name === 'BAHTTEXT' || name === 'DOLLAR') return this.numberToText(name);
    if (name === 'VALUETOTEXT' || name === 'ARRAYTOTEXT') return this.convertToText(name === 'ARRAYTOTEXT');
    if (lookupNames.has(name)) return this.lookup(name);
    if (name === 'TEXTJOIN') return this.textJoin();
    if (name === 'CONCATENATE') {
      const args = this.arguments();
      if (args.length > 255 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
      return this.scalarFunctionArguments(args, read => {
        const value = args.map((_, index) => text(read(index))).join('');
        checkTextLength(value.length);
        return value;
      });
    }
    if (name === 'FORMULATEXT') return this.formulaText();
    if (name === 'ISFORMULA') return this.isFormula();
    if (name === 'GETPIVOTDATA') return this.pivotData();
    if (name === 'SUBTOTAL') return this.subtotal();
    if (name === 'AGGREGATE') return this.aggregateByNumber();
    if (name === 'LET') return this.let();
    if (name === 'SEQUENCE') return this.sequence();
    if (name === 'RAND') {
      if (this.take() !== ')') throw new FormulaError('#VALUE!');
      return this.readRandom();
    }
    if (name === 'RANDBETWEEN') return this.randomBetween();
    if (name === 'RANDARRAY') return this.randomArray();
    if (name === 'FILTER') return this.filter();
    if (name === 'GROUPBY' || name === 'PIVOTBY') return this.groupBy(name === 'PIVOTBY');
    if (name === 'CHOOSEROWS' || name === 'CHOOSECOLS') return this.choose(name === 'CHOOSEROWS');
    if (name === 'TAKE' || name === 'DROP') return this.slice(name === 'TAKE');
    if (name === 'HSTACK' || name === 'VSTACK') return this.stack(name === 'VSTACK');
    if (name === 'UNIQUE') return { ...this.unique(), implicitFirst: true };
    if (name === 'SORT') return this.sort();
    if (name === 'SORTBY') return this.sortBy();
    if (name === 'TOCOL' || name === 'TOROW') return this.flatten(name === 'TOCOL');
    if (name === 'WRAPROWS' || name === 'WRAPCOLS') return this.wrap(name === 'WRAPROWS');
    if (name === 'EXPAND') return this.expand();
    if (name === 'TRANSPOSE') {
      const args = this.arguments();
      if (args.length !== 1) throw new FormulaError('#VALUE!');
      const source = asArray(this.arrayArgument(args[0]));
      if (source.rows > MAX_COLUMN) throw new FormulaError('#SPILL!');
      return transposeArray(source);
    }
    if (name === 'ROWS' || name === 'COLUMNS') {
      const args = this.arguments();
      if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
      const { rows, columns } = lookupShape(this.lookupArea(args[0], false, '#REF!'));
      return name === 'ROWS' ? rows : columns;
    }
    if (name === 'ROW' || name === 'COLUMN') return this.coordinateNumbers(name === 'ROW');
    if (name === 'SINGLE') {
      const args = this.arguments();
      if (args.length !== 1) throw new FormulaError('#VALUE!');
      return this.singleValue(this.arrayOperand(args[0]));
    }
    if (name === 'SUMPRODUCT') return this.sumProduct();
    if (name === 'MMULT') {
      const args = this.arguments();
      if (args.length !== 2) throw new FormulaError('#VALUE!');
      return multiplyMatrices(asArray(this.arrayArgument(args[0])), asArray(this.arrayArgument(args[1])));
    }
    if (name === 'MDETERM' || name === 'MINVERSE') {
      const args = this.arguments();
      if (args.length !== 1) throw new FormulaError('#VALUE!');
      return eliminateMatrix(asArray(this.arrayArgument(args[0])), name === 'MINVERSE');
    }
    if (name === 'MUNIT') return this.unitMatrix();
    if (name === 'FREQUENCY') return this.frequency();
    if (name === 'ADDRESS') return this.address();
    if (this.readClock && (name === 'TODAY' || name === 'NOW')) {
      this.expect(')');
      return this.checkedDateSerial(this.readClock(name === 'TODAY'));
    }
    const dateArgs = dateArgumentCounts.get(name);
    if (dateArgs !== undefined) return this.dateFunction(name, dateArgs);
    if (name === 'WEEKNUM' || name === 'ISOWEEKNUM') return this.weekNumber(name === 'ISOWEEKNUM');
    if (name === 'DAYS360' || name === 'YEARFRAC') return this.dayCount(name === 'YEARFRAC');
    if (workdayNames.has(name)) return this.workdayFunction(name);
    if (!scalarNames.has(name)) {
      const named = this.lookupName?.(name);
      if (isLambda(named)) return this.invokeLambda(named);
      if (this.uncachedErrorCell && named === undefined && local === undefined && !token.includes('.') && !excelFunctionNames.has(name)) {
        throw new FormulaError('#NAME?');
      }
      throw new Error('Unsupported formula function.');
    }
    const args: Scalar[] = [];
    if (this.peek() !== ')') {
      do {
        args.push(scalar(this.expression()));
      } while (this.peek() === ',' && this.take());
    }
    this.expect(')');
    switch (name) {
      case 'TRUE': case 'FALSE': if (!args.length) return name === 'TRUE'; break;
      case 'NA': if (!args.length) throw new FormulaError('#N/A'); break;
    }
    throw new Error('Unsupported formula function or arguments.');
  }

  private pivotData(): Value {
    const args = this.arguments();
    if (args.length < 2 || args.length > 254 || args.length % 2 || args.some(([first, last]) => first === last)) {
      throw new FormulaError('#VALUE!');
    }
    const [measure, table, ...pairs] = args;
    const source = this.argument(table, () => this.referenceArgument(true));
    if (source === undefined || !isReference(source) || source.threeDimensional || source.areas.length !== 1) throw new FormulaError('#REF!');
    return this.liftScalar([measure, ...pairs], read => {
      const name = read(0);
      if (typeof name !== 'string') throw new FormulaError('#REF!');
      const filters: [string, Scalar][] = [];
      for (let i = 1; i <= pairs.length; i += 2) {
        const field = read(i);
        if (typeof field !== 'string') throw new FormulaError('#REF!');
        filters.push([field, read(i + 1)]);
      }
      const target = this.readPivotResult?.(source.areas[0], name, filters);
      if (!target) throw new FormulaError('#REF!');
      return this.readCell(target) ?? 0;
    });
  }

  private let(): Value {
    const args = this.arguments();
    if (args.length < 3 || args.length > 253 || args.length % 2 === 0) throw new FormulaError('#VALUE!');
    const inherited = this.letBindings, previousContext = this.arrayContext;
    const bindings = this.letBindings = new Map(inherited);
    const names = new Set<string>();
    this.arrayContext = true;
    try {
      for (let i = 0; i < args.length - 1; i += 2) {
        const [first, last] = args[i];
        const name = first + 1 === last ? bindingName(this.tokens[first]) : '';
        if (!validBindingName(name) || names.has(name)) throw new FormulaError('#NAME?');
        // Bind from left to right so each expression sees the previous scope.
        const value = this.argument(args[i + 1], () => {
          try {
            const reference = this.referenceArgument(true);
            if (reference !== undefined) return reference;
            const expression = this.expression();
            if (isLambda(expression)) return expression;
            if (!isArray(expression) || expression.rows * expression.columns === 1) return scalar(expression);
            return memoizeArrayPosition(expression);
          } catch (error) {
            if (!(error instanceof FormulaError)) throw error;
            this.index = args[i + 1][1];
            return error;
          }
        });
        names.add(name);
        bindings.set(name, value);
      }
      return this.argument(args.at(-1)!, () => this.expression());
    } finally {
      this.letBindings = inherited;
      this.arrayContext = previousContext;
    }
  }

  private lambda(): FormulaLambda {
    const args = this.arguments();
    const body = args.pop()!;
    if (args.length > 253 || body[0] === body[1]) throw new FormulaError('#VALUE!');
    const parameters = args.map(([start, end]) => {
      const token = end === start + 1 ? this.tokens[start] : '';
      const brackets = /^\[([^\[\]]+)\]$/.exec(token);
      const optional = Boolean(brackets || /^_xlop\./i.test(token));
      const name = bindingName(brackets?.[1] ?? token.replace(/^_xlop\./i, ''));
      // Excel can serialize R and C as lambda parameters with explicit parameter prefixes.
      if (!(validBindingName(name) || /^_xl(?:pm|op)\.[rc]$/i.test(token)) || name.includes('.')) throw new FormulaError('#VALUE!');
      return { name, optional };
    });
    const required = parameters.filter(parameter => !parameter.optional).length;
    if (new Set(parameters.map(({ name }) => name)).size !== parameters.length
      || parameters.slice(0, required).some(parameter => parameter.optional)) {
      throw new FormulaError('#VALUE!');
    }
    const captured = new Map(this.letBindings);
    const [first, last] = body, name = this.tokens[first].toUpperCase();
    // A single built-in aggregate of the parameter has one result for all equal groups.
    const aggregate = parameters.length === 1 && last === first + 4 && aggregateNames.has(name)
      && this.tokens[first + 1] === '(' && bindingName(this.tokens[first + 2]) === parameters[0].name
      && this.tokens[first + 3] === ')' && !isLambda(captured.get(bindingName(name))) ? name : undefined;
    return { parameterCount: parameters.length, aggregate, invoke: operands => {
      if (operands.length < required || operands.length > parameters.length) throw new FormulaError('#VALUE!');
      const inherited = this.letBindings, previousContext = this.arrayContext;
      this.letBindings = new Map(captured);
      parameters.forEach(({ name }, index) => this.letBindings!.set(name, index < operands.length ? operands[index] : omittedLambdaArgument));
      this.arrayContext = true;
      try { return this.nested(() => this.argument(body, () => this.expression())); }
      finally { this.letBindings = inherited; this.arrayContext = previousContext; }
    } };
  }

  private invokeLambda(lambda: FormulaLambda): Value {
    const args = this.arguments();
    const operands = args.length === 1 && args[0][0] === args[0][1] ? [] : args.map(span => {
      if (span[0] === span[1]) return omittedLambdaArgument;
      const operand = captureError(() => this.arrayOperand(span));
      if (operand instanceof FormulaError) return operand;
      return isReference(operand) ? this.bindReferenceSheet(operand) : operand;
    });
    return lambda.invoke(operands);
  }

  private bindReferenceSheet(operand: ReferenceValue): ReferenceValue {
    if (!this.resolveSheetName) return operand;
    const sheet = this.resolveSheetName(undefined);
    const bind = (area: Reference) => area.sheet === undefined ? { ...area, sheet } : area;
    return { ...operand, areas: operand.areas.map(bind), implicitCell: operand.implicitCell && bind(operand.implicitCell) };
  }

  private byAxis(byRow: boolean): FormulaArray {
    const args = this.arguments();
    if (args.length !== 2) throw new FormulaError('#VALUE!');
    const input = this.arrayOperand(args[0]);
    const reference = isReference(input) ? input : undefined;
    const array = isReference(input) ? this.arrayReference(input) : asArray(isArray(input) ? input : scalar(input));
    const [first, last] = args[1];
    const name = last === first + 1 ? this.tokens[first].replace(/^_xleta\./i, '').toUpperCase() : '';
    const shorthand = aggregateNames.has(name) ? name : undefined;
    const operand = shorthand ? undefined : this.argument(args[1], () => this.expression());
    const callback = isLambda(operand) && operand.parameterCount === 1 ? operand : undefined;
    const aggregate = shorthand ?? callback?.aggregate;
    if (!aggregate && !callback) throw new FormulaError('#VALUE!');
    const rows = byRow ? array.rows : 1, columns = byRow ? 1 : array.columns;
    const groupRows = byRow ? 1 : array.rows, groupColumns = byRow ? array.columns : 1;
    const dense = !aggregate || array.dense;
    return {
      rows, columns, dense,
      read: position => {
        const row = byRow ? position ?? 0 : 0, column = byRow ? 0 : position ?? 0;
        if (aggregate) {
          return aggregateValues(aggregate, add => {
            if (position === undefined) add(captureError(() => array.read()), true, groupRows * groupColumns);
            else visitFormulaArray(sliceArray(array, row, column, groupRows, groupColumns), (value, count) => add(value, true, count));
          });
        }
        if (!callback || position === undefined) return null;
        const area = reference?.areas[0];
        const group = area ? this.bindReferenceSheet({ ...reference, isRange: true, areas: [{ ...area,
          firstRow: area.firstRow + row, lastRow: area.firstRow + row + groupRows - 1,
          firstColumn: area.firstColumn + column, lastColumn: area.firstColumn + column + groupColumns - 1 }] })
          : sliceArray(array, row, column, groupRows, groupColumns);
        const result = callback.invoke([group]);
        if (isArray(result) && result.rows * result.columns !== 1) throw new FormulaError('#CALC!');
        return scalar(result);
      },
      occupied: dense ? [] : [() => occupiedAxis(array, byRow)]
    };
  }

  private map(): FormulaArray {
    const args = this.arguments();
    const callbackSpan = args.pop()!;
    if (!args.length || args.length > 253 || args.some(([first, last]) => first === last)) throw new FormulaError('#VALUE!');
    const callback = this.argument(callbackSpan, () => this.expression());
    if (!isLambda(callback) || callback.parameterCount !== args.length) throw new FormulaError('#VALUE!');

    const inputs = args.map(span => {
      const input = captureError(() => this.arrayOperand(span));
      if (input instanceof FormulaError) return { array: asArray(input) };
      if (!isReference(input)) return { array: asArray(isArray(input) ? input : scalar(input)) };
      if (input.areas.length !== 1 || input.threeDimensional) throw new FormulaError('#VALUE!');
      const reference = this.bindReferenceSheet(input);
      return { array: this.arrayReference(reference), reference };
    });
    const rows = Math.min(...inputs.map(({ array }) => array.rows));
    const columns = Math.min(...inputs.map(({ array }) => array.columns));
    const maxRows = Math.max(...inputs.map(({ array }) => array.rows));
    const maxColumns = Math.max(...inputs.map(({ array }) => array.columns));
    const invoke = (operands: (FormulaOperand | FormulaError)[]) => {
      const result = callback.invoke(operands);
      if (isArray(result) && result.rows * result.columns !== 1) throw new FormulaError('#CALC!');
      return scalar(result);
    };

    // A worksheet operand can expose its position and visibility even when the cell is blank.
    const result: FormulaArray = inputs.some(({ reference }) => reference) ? {
      rows, columns, dense: true, occupied: [],
      read: position => {
        if (position === undefined) return null;
        const row = Math.floor(position / columns), column = position % columns;
        return invoke(inputs.map(({ array, reference }) => reference ? {
          areas: [atOffset(reference.areas[0], row, column)], isRange: false, zeroForBlanks: reference.zeroForBlanks
        } : captureError(() => array.read(row * array.columns + column))));
      }
    } : elementwise(inputs.map(({ array }) => sliceArray(array, 0, 0, rows, columns)),
      read => invoke(inputs.map((_, index) => captureError(() => read(index))))) as FormulaArray;
    return rows === maxRows && columns === maxColumns ? { ...result, zeroForBlanks: true }
      : stackArrays([result], true, maxColumns, undefined, maxRows);
  }

  private makeArray(): FormulaArray {
    const args = this.arguments();
    if (args.length !== 3 || args.some(([first, last]) => first === last)) throw new FormulaError('#VALUE!');
    const dimension = (span: Argument) => {
      const value = this.arrayArgument(span);
      if (isArray(value) && value.rows * value.columns !== 1) throw new FormulaError('#VALUE!');
      const size = scalar(value);
      if (typeof size === 'string') throw new FormulaError('#VALUE!');
      return Math.trunc(number(size));
    };
    const rows = dimension(args[0]), columns = dimension(args[1]);
    if (!Number.isFinite(rows) || !Number.isFinite(columns)) throw new FormulaError('#NUM!');
    if (rows < 1 || columns < 1) throw new FormulaError('#VALUE!');
    if (rows > MAX_ROW || columns > MAX_COLUMN) throw new FormulaError('#SPILL!');
    const callback = this.argument(args[2], () => this.expression());
    if (!isLambda(callback) || callback.parameterCount !== 2) throw new FormulaError('#VALUE!');
    return {
      rows, columns, dense: true, occupied: [],
      read(position) {
        if (position === undefined) return null;
        const result = callback.invoke([Math.floor(position / columns) + 1, position % columns + 1]);
        if (isArray(result) && result.rows * result.columns !== 1) throw new FormulaError('#CALC!');
        return scalar(result) ?? 0;
      }
    };
  }

  private accumulate(scan: boolean): Value {
    const args = this.arguments();
    if (args.length !== 3) throw new FormulaError('#VALUE!');
    const [seed, source, fn] = args;
    if (source[0] === source[1]) throw new FormulaError('#VALUE!');
    const [first, last] = fn;
    const token = last === first + 1 ? this.tokens[first] : '';
    const eta = /^_xleta\./i.test(token);
    const name = token.replace(/^_xleta\./i, '').toUpperCase();
    const shorthand = aggregateNames.has(name) && (eta || !this.letBindings?.has(bindingName(token)));
    const callback = shorthand ? undefined : this.arrayOperand(fn);
    if (!shorthand && (!isLambda(callback) || callback.parameterCount !== 2)) throw new FormulaError('#VALUE!');
    const input = captureError(() => this.arrayOperand(source));
    const reference = !(input instanceof FormulaError) && isReference(input) ? this.bindReferenceSheet(input) : undefined;
    if (reference?.threeDimensional) throw new FormulaError('#VALUE!');
    const array = input instanceof FormulaError ? asArray(input)
      : isReference(input) ? this.arrayReference(input) : asArray(isArray(input) ? input : scalar(input));
    const { rows, columns } = array;
    const read = (position: number): RangeValue => captureError(() => array.read(position));
    const omitted = seed[0] === seed[1];
    let next = 0;
    let accumulator: Scalar | FormulaError | FormulaArray;
    if (!omitted) accumulator = captureError(() => this.lookupValue(this.arrayOperand(seed)));
    else if (scan) accumulator = 0;
    else {
      accumulator = read(0);
      next = 1;
    }

    const advance = (position?: number) => {
      if (--this.remainingAccumulation < 0) throw new FormulaCalculationLimit('Accumulation exceeds the preview scan limit.');
      accumulator = captureError(() => {
        if (isLambda(callback) && position !== undefined) {
          const item: ReferenceValue | RangeValue = reference ? {
            areas: [atOffset(reference.areas[0], Math.floor(position / columns), position % columns)],
            isRange: false, zeroForBlanks: reference.zeroForBlanks
          } : read(position);
          const result = callback.invoke([accumulator, item]);
          if (isArray(result) && result.rows * result.columns > 1) {
            if (scan) throw new FormulaError('#CALC!');
            return result === accumulator ? result : this.snapshotAccumulator(result);
          }
          return scalar(result);
        }
        return aggregateValues(name, add => {
          if (isArray(accumulator)) visitFormulaArray(accumulator, (value, count) => add(value, true, count));
          else add(accumulator, false);
          add(position === undefined ? null : read(position), Boolean(reference));
        });
      });
      return accumulator;
    };

    if (!scan) {
      const length = rows * columns;
      const skipsBlanks = shorthand && ['SUM', 'PRODUCT', 'MIN', 'MAX'].includes(name);
      if (skipsBlanks && length - next > this.remainingAccumulation && !array.dense
        && captureError(() => array.read()) === null) {
        // These aggregates stabilize after one blank. Process each gap once in source order.
        for (const position of mergeOccupiedPositions(array.occupied)) {
          if (position < next) continue;
          if (position > next) advance();
          advance(position);
          next = position + 1;
        }
        if (next < length) advance();
      } else {
        for (let position = next; position < length; position++) advance(position);
      }
      if (accumulator instanceof FormulaError) throw accumulator;
      return accumulator;
    }

    const results: RangeValue[] = [];
    let textLength = 0;
    return { rows, columns, dense: true, occupied: [], zeroForBlanks: true, read(position) {
      if (position === undefined) return null;
      while (results.length <= position) {
        if (textLength > MAX_ACCUMULATED_TEXT_LENGTH) throw new FormulaCalculationLimit('Accumulated text exceeds the preview limit.');
        const result = advance(results.length) as RangeValue;
        if (typeof result === 'string') textLength += result.length;
        if (textLength > MAX_ACCUMULATED_TEXT_LENGTH) throw new FormulaCalculationLimit('Accumulated text exceeds the preview limit.');
        results.push(result);
      }
      const result = results[position];
      if (result instanceof FormulaError) throw result;
      return result;
    } };
  }

  private snapshotAccumulator(array: FormulaArray): FormulaArray {
    // Read each intermediate before the next lambda invocation to avoid retaining a chain of lazy arrays.
    const length = array.rows * array.columns;
    if ((this.remainingAccumulation -= length) < 0) throw new FormulaCalculationLimit('Accumulator array exceeds the preview scan limit.');
    const values: RangeValue[] = [];
    let textLength = 0;
    for (let position = 0; position < length; position++) {
      const value = captureError(() => array.read(position));
      if (typeof value === 'string') textLength += value.length;
      if (textLength > MAX_ACCUMULATED_TEXT_LENGTH) throw new FormulaCalculationLimit('Accumulator text exceeds the preview limit.');
      values.push(value);
    }
    return { rows: array.rows, columns: array.columns, dense: true, occupied: [], zeroForBlanks: array.zeroForBlanks, read(position) {
      if (position === undefined) return null;
      const value = values[position];
      if (value instanceof FormulaError) throw value;
      return value;
    } };
  }

  private arrayArgument(span: Argument, referenceMode?: 'single' | 'intersect' | 'criterion'): Scalar | FormulaArray {
    const previous = this.arrayContext;
    this.arrayContext = true;
    try {
      const result = this.argument(span, () => {
        const reference = referenceMode ? this.referenceArgument(true) : undefined;
        if (reference === undefined) return this.expression();
        if (!isReference(reference)) return reference;
        if (referenceMode === 'criterion') return mapFormulaArray(this.arrayReference(reference), (array, position) => {
          const value = captureError(() => array.read(position));
          if (!(value instanceof FormulaError)) return value;
          if (criteriaErrors.includes(value.message.toUpperCase())) return value.message;
          throw value;
        });
        const [area] = reference.areas;
        if (referenceMode === 'single' && (reference.areas.length !== 1 || area.firstRow !== area.lastRow || area.firstColumn !== area.lastColumn)) {
          throw new FormulaError('#VALUE!');
        }
        return this.intersectReference(reference);
      });
      return isArray(result) ? result : scalar(result);
    } finally { this.arrayContext = previous; }
  }

  private liftScalar(spans: Argument[], evaluate: (read: (index: number) => Scalar, single: boolean) => Scalar,
    omitted: Scalar = null, referenceMode?: 'single' | 'intersect' | 'criterion'): Value {
    const values = spans.map(span => {
      if (span[0] === span[1]) return omitted;
      const value = captureError(() => this.arrayArgument(span, referenceMode));
      return value instanceof FormulaError ? asArray(value) : value;
    });
    // Keep single-cell function results scalar, including for aggregate coercion.
    return values.some(value => isArray(value) && value.rows * value.columns > 1)
      ? elementwise(values, read => evaluate(read, false)) : evaluate(index => scalar(values[index]), true);
  }

  private liftAnalysisToolPak(args: Argument[], evaluate: (read: (index: number) => Scalar) => Scalar): Value {
    if (!this.legacyArrayContext) return this.liftScalar(args, evaluate);
    return evaluate(index => {
      const value = this.arrayArgument(args[index]);
      if (isArray(value) && value.rows * value.columns > 1) throw new FormulaError('#VALUE!');
      return scalar(value);
    });
  }

  private annuity(name: string): Value {
    const args = this.arguments();
    const cumulative = name === 'CUMIPMT' || name === 'CUMPRINC';
    const required = cumulative ? 6 : name === 'IPMT' || name === 'PPMT' ? 4 : 3;
    const optional = cumulative ? 0 : name === 'RATE' ? 3 : 2;
    if (args.length < required || args.length > required + optional) throw new FormulaError('#VALUE!');
    const evaluate = (read: (index: number) => Scalar) => {
      const result = annuityValue(name, args.map(([start, end], index) => {
        if (name === 'RATE' && index === 5 && start === end) return 0.1;
        const value = read(index);
        if (cumulative && typeof value === 'boolean') throw new FormulaError('#VALUE!');
        return this.arithmeticNumber(value);
      }));
      if (!Number.isFinite(result)) throw new FormulaError('#NUM!');
      return result;
    };
    if (!cumulative) return this.liftScalar(args, evaluate);
    if (args[5][0] === args[5][1]) throw new FormulaError('#NUM!');
    return evaluate(index => {
      const span = args[index];
      if (span[0] === span[1]) return null;
      const value = this.arrayArgument(span, 'single');
      if (isArray(value) && value.rows * value.columns > 1) throw new FormulaError('#VALUE!');
      return scalar(value);
    });
  }

  private compoundRate(name: string, count: number): Value {
    const args = this.arguments();
    if (args.length !== count) throw new FormulaError('#VALUE!');
    const toolPak = count === 2;
    const evaluate = (read: (index: number) => Scalar) => finiteMath(compoundRateValue(name, args.map((_, index) => {
      const value = read(index);
      if (toolPak && typeof value === 'boolean') throw new FormulaError('#VALUE!');
      return this.arithmeticNumber(value);
    })));
    if (!toolPak) return this.liftScalar(args, evaluate);
    return this.scalarFunctionArguments(args, evaluate, toolPak);
  }

  private scalarFunctionArguments(args: Argument[], evaluate: (read: (index: number) => Scalar) => Scalar, toolPak = false): Value {
    if (this.arrayContext) return toolPak ? this.liftAnalysisToolPak(args, evaluate) : this.liftScalar(args, evaluate);
    if (!toolPak && args.some(([start]) => this.tokens[start] === '{')) return this.liftScalar(args, evaluate);
    return evaluate(index => {
      const span = args[index];
      if (span[0] === span[1]) return null;
      const value = this.argument(span, () => this.expression());
      if (isArray(value) && value.rows * value.columns > 1) throw new FormulaError('#VALUE!');
      return scalar(value);
    });
  }

  private characterCode(decode: boolean): Value {
    const args = this.arguments();
    if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    const characters = this.macRomanText
      ? macRoman ??= new TextDecoder('macintosh').decode(Uint8Array.from({ length: 128 }, (_, index) => index + 128))
      : windows1252;
    return this.scalarFunctionArguments(args, read => {
      const value = read(0);
      if (decode) {
        const code = Math.trunc(number(value));
        if (!(code >= 1 && code <= 255)) throw new FormulaError('#VALUE!');
        return characters[code - 128] ?? String.fromCharCode(code);
      }
      const input = formulaValueText(value, false);
      if (!input.length) throw new FormulaError('#VALUE!');
      const code = input.charCodeAt(0);
      if (code < 128 || (!this.macRomanText && code >= 160 && code <= 255)) return code;
      const index = characters.indexOf(input[0]);
      return index < 0 ? 63 : index + 128;
    });
  }

  private dollarQuote(decimal: boolean): Value {
    const args = this.arguments();
    if (args.length !== 2) throw new FormulaError('#VALUE!');
    return this.scalarFunctionArguments(args, read => {
      const [quote, fraction] = args.map((_, index) => this.financialNumber(read(index)));
      if (!Number.isFinite(fraction) || fraction < 0) throw new FormulaError('#NUM!');
      const denominator = Math.trunc(fraction);
      if (!denominator) throw new FormulaError('#DIV/0!');
      return finiteMath(dollarQuoteValue(quote, denominator, decimal));
    });
  }

  private euroConvert(): number {
    const args = this.arguments();
    if (this.legacyArrayContext || args.length < 3 || args.length > 5
      || args.slice(0, 3).some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const [amount, from, to, fullPrecision = null, digits] = args.map(span => {
      if (span[0] === span[1]) return null;
      const value = this.arrayArgument(span, 'single');
      if (isArray(value) && value.rows * value.columns > 1) throw new FormulaError('#VALUE!');
      return scalar(value);
    });
    const currency = (code: Scalar) =>
      typeof code === 'string' && /^[a-z]{3}$/i.test(code) ? euroRates.get(code.toUpperCase()) : undefined;
    const source = currency(from), target = currency(to);
    if (!source || !target) throw new FormulaError('#VALUE!');
    const value = finiteMath(this.financialNumber(amount));
    const full = logical(fullPrecision);
    const precision = digits === undefined ? undefined : number(digits);
    if (precision !== undefined && (!Number.isInteger(precision) || precision < 3)) throw new FormulaError('#VALUE!');
    if (source === target) return value;
    let euros = value / source[0];
    if (source[0] !== 1 && precision !== undefined && precision < 17 && euros) {
      const intermediate = precision < 15 ? excelTruncationInput(euros) : euros;
      const exponent = Number(intermediate.toExponential().split('e')[1]);
      euros = round('ROUND', intermediate, precision - 1 - exponent);
    }
    const converted = finiteMath(euros * target[0]);
    return full ? converted : round('ROUND', converted, target[1]);
  }

  private shortSecurity(name: string): Value {
    const args = this.arguments(), bill = treasuryBillNames.has(name), interest = name === 'ACCRINTM';
    if (args.length < (bill || interest ? 3 : 4) || args.length > (bill ? 3 : 5)) throw new FormulaError('#VALUE!');
    return this.scalarFunctionArguments(args, read => {
      const values = args.map(([start, end], index) => {
        const value = read(index);
        if (index < 2) return this.financialDate(value);
        if (interest && index === 3 && start === end) return 1000;
        return this.financialNumber(value);
      });
      const [first, last, amount, other = 1000, basis = 0] = values;
      return finiteMath(bill ? treasuryBillValue(name, first, last, amount, this.date1904)
        : discountSecurityValue(name, first, last, amount, other, Math.trunc(basis), this.date1904));
    });
  }

  private interestSecurity(name: string): Value {
    const args = this.arguments(), accrue = name === 'ACCRINT';
    if (args.length < (accrue ? 6 : 5) || args.length > (accrue ? 8 : 6)) throw new FormulaError('#VALUE!');
    return this.scalarFunctionArguments(args, read => {
      const values = args.map(([start, end], index) => {
        const value = read(index);
        if (index < 3) return this.financialDate(value);
        if (accrue && index === 4 && start === end) return 1000;
        if (index === 7) return Number(start === end || logical(value));
        return this.financialNumber(value);
      });
      const [first, second, third, rate, amount, frequencyOrBasis = 0, basis = 0, accrueAll = 1] = values;
      return finiteMath(accrue ? accruedCouponValue(first, second, third, rate, amount,
        Math.trunc(frequencyOrBasis), Math.trunc(basis), Boolean(accrueAll), this.date1904)
        : maturitySecurityValue(name, first, second, third, rate, amount, Math.trunc(frequencyOrBasis), this.date1904));
    });
  }

  private oddBond(name: string, dateCount: number): Value {
    const args = this.arguments();
    if (args.length < dateCount + 4 || args.length > dateCount + 5) throw new FormulaError('#VALUE!');
    return this.scalarFunctionArguments(args, read => {
      const values = args.map((_, index) => index < dateCount ? this.financialDate(read(index)) : this.financialNumber(read(index)));
      const [settlement, maturity, interestDate] = values;
      const [rate, quote, redemption, frequencyValue, basisValue = 0] = values.slice(dateCount);
      const frequency = Math.trunc(frequencyValue), basis = Math.trunc(basisValue);
      return finiteMath(dateCount === 4 ? oddFirstBondValue(name, settlement, maturity, interestDate, values[3], rate, quote, redemption,
        frequency, basis, this.date1904) : oddLastBondValue(name, settlement, maturity, interestDate, rate, quote, redemption, frequency, basis, this.date1904));
    });
  }

  private financialDate(value: Scalar): number {
    if (typeof value === 'boolean') throw new FormulaError('#VALUE!');
    return Math.trunc(this.dateSerial(value));
  }

  private financialNumber(value: Scalar): number {
    if (typeof value === 'boolean') throw new FormulaError('#VALUE!');
    return this.arithmeticNumber(value);
  }

  private coupon(name: string, required: number): Value {
    const args = this.arguments();
    if (args.length < required || args.length > required + 1) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const values = args.map((_, index) => {
        const value = read(index);
        if (typeof value === 'boolean') throw new FormulaError('#VALUE!');
        if (index < 2) return Math.trunc(this.dateSerial(value));
        const numeric = number(value);
        return index >= required - 1 ? Math.trunc(numeric) : numeric;
      });
      const [settlement, maturity, rate, quote, redemption] = values;
      const frequency = values[required - 1], basis = values[required] ?? 0;
      return finiteMath(required === 3 ? couponValue(name, settlement, maturity, frequency, basis, this.date1904)
        : bondValue(name, settlement, maturity, rate, quote, required === 6 ? redemption : 100, frequency, basis, this.date1904));
    });
  }

  private depreciation(name: string, [required, maximum]: [number, number]): Value {
    const args = this.arguments();
    if (args.length < required || args.length > maximum) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const values = args.map((_, index) => index === 6 ? Number(logical(read(index))) : this.arithmeticNumber(read(index)));
      const result = depreciationValue(name, values);
      if (!Number.isFinite(result)) throw new FormulaError('#NUM!');
      return result;
    });
  }

  private datedDepreciation(degressive: boolean): Value {
    const args = this.arguments();
    if (args.length < 6 || args.length > 7) throw new FormulaError('#VALUE!');
    return this.scalarFunctionArguments(args, read => {
      const [cost, purchased, firstPeriod, salvage, period, rate, basis = 0] = args.map((_, index) =>
        index === 1 || index === 2 ? this.financialDate(read(index)) : this.financialNumber(read(index)));
      return finiteMath(datedDepreciationValue(degressive, cost, purchased, firstPeriod, salvage, period, rate, Math.trunc(basis), this.date1904));
    });
  }

  private equalPrincipalInterest(): Value {
    const args = this.arguments();
    if (args.length !== 4) throw new FormulaError('#VALUE!');
    return this.scalarFunctionArguments(args, read => {
      const [rate, period, periods, present] = args.map((_, index) => this.arithmeticNumber(read(index)));
      if (periods === 0) throw new FormulaError('#DIV/0!');
      return finiteMath(-present * rate * ((periods - period) / periods));
    });
  }

  private scheduledFutureValue(): Value {
    const args = this.arguments();
    if (args.length !== 2) throw new FormulaError('#VALUE!');
    const smallestNormal = 2 ** -1022;
    let growth: { factor: number; log: number; sign: number } | FormulaError | undefined;
    return this.scalarFunctionArguments(args.slice(0, 1), read => {
      const present = this.financialNumber(read(0));
      if (!Number.isFinite(present)) throw new FormulaError('#NUM!');
      growth ??= captureError(() => {
        let factor = 1, log = 0, sign = 1;
        const add = (rate: RangeValue, count: number) => {
          if (rate instanceof FormulaError) throw rate;
          if (rate === null || rate === 0) return;
          if (typeof rate !== 'number') throw new FormulaError('#VALUE!');
          if (!Number.isFinite(rate)) throw new FormulaError('#NUM!');
          const base = 1 + rate;
          const block = base ** count;
          factor = Math.abs(factor) >= smallestNormal && Math.abs(block) >= smallestNormal ? factor * block : NaN;
          if (base === 0) sign = 0;
          else {
            log += Math.log(Math.abs(base)) * count;
            if (base < 0 && count % 2) sign = -sign;
          }
        };
        const span = args[1];
        if (span[0] !== span[1]) {
          const value = this.arrayOperand(span);
          if (isReference(value)) visitFormulaArray(this.arrayReference(value), add);
          else if (isArray(value)) visitFormulaArray(value, add);
          else add(scalar(value), 1);
        }
        return { factor, log, sign };
      });
      if (growth instanceof FormulaError) throw growth;
      if (!present || !growth.sign) return 0;
      // Keep finite amounts when a long schedule's compound factor is outside the normal number range.
      const { factor, log, sign } = growth;
      return finiteMath(Number.isFinite(factor) && Math.abs(factor) >= smallestNormal
        ? present * factor : Math.sign(present) * sign * Math.exp(Math.log(Math.abs(present)) + log));
    });
  }

  private cashFlow(name: 'NPV' | 'IRR' | 'MIRR'): Value {
    const args = this.arguments();
    if (name === 'NPV' ? args.length < 2 || args.length > 255
      : name === 'IRR' ? args.length > 2 : args.length !== 3) throw new FormulaError('#VALUE!');
    if (args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    const options = name === 'NPV' ? args.slice(0, 1) : args.slice(1);
    const input = name === 'NPV' ? args.slice(1) : args.slice(0, 1);
    const flows: CashFlow[] = [];
    let periods = 0, positive = false, negative = false;
    const add = (amount: RangeValue, count: number) => {
      if (amount instanceof FormulaError) throw name === 'IRR' ? new FormulaError('#VALUE!') : amount;
      if (typeof amount === 'number') {
        if (amount) {
          const tail = flows[flows.length - 1];
          if (tail?.amount === amount && tail.first + tail.count === periods) tail.count += count;
          else flows.push({ amount, first: periods, count });
          positive ||= amount > 0;
          negative ||= amount < 0;
        }
        periods += count;
      }
    };
    let prepared: true | FormulaError | undefined;
    return this.liftScalar(options, read => {
      const first = options.length ? this.arithmeticNumber(read(0)) : 0.1;
      const second = name === 'MIRR' ? this.arithmeticNumber(read(1)) : 0;
      if (name === 'NPV' && first === -1) throw new FormulaError('#DIV/0!');
      if (!Number.isFinite(first) || !Number.isFinite(second)) throw new FormulaError('#NUM!');
      prepared ??= captureError(() => {
        for (const span of input) {
          if (span[0] === span[1]) continue;
          const value = this.arrayOperand(span);
          if (isReference(value)) {
            if (name !== 'NPV' && value.areas.length !== 1) throw new FormulaError('#VALUE!');
            for (const area of value.areas) visitFormulaArray(this.arrayReference({ ...value, areas: [area] }), add);
          } else if (isArray(value)) visitFormulaArray(value, add);
          else add(scalar(value), 1);
        }
        return true as const;
      });
      if (prepared instanceof FormulaError) throw prepared;
      if (name !== 'NPV' && !(positive && negative)) throw new FormulaError(name === 'IRR' ? '#NUM!' : '#DIV/0!');
      const result = name === 'NPV' ? netPresentValue(flows, first) : name === 'IRR' ? internalReturn(flows, first)
        : modifiedReturn(flows, periods, first, second);
      if (!Number.isFinite(result)) throw new FormulaError('#NUM!');
      return result;
    });
  }

  private datedCashFlow(netPresent: boolean): number {
    const args = this.arguments();
    if (netPresent ? args.length !== 3 : args.length < 2 || args.length > 3) throw new FormulaError('#VALUE!');
    const option = args[netPresent ? 0 : 2];
    let rate = netPresent ? 0 : 0.1;
    if (option && option[0] !== option[1]) {
      const value = this.arrayArgument(option, 'single');
      if (isArray(value) && value.rows * value.columns > 1) throw new FormulaError('#VALUE!');
      const input = scalar(value);
      if (typeof input === 'boolean') throw new FormulaError('#VALUE!');
      rate = this.arithmeticNumber(input);
    }
    if (!Number.isFinite(rate) || (netPresent ? rate <= 0 : rate <= -1)) throw new FormulaError('#NUM!');
    const series = (span: Argument) => {
      const value = this.arrayOperand(span);
      if (isReference(value)) return this.arrayReference(value);
      if (isArray(value)) return value;
      throw new FormulaError('#VALUE!');
    };
    const dates = series(args[netPresent ? 2 : 1]), values = series(args[netPresent ? 1 : 0]);
    const size = dates.rows * dates.columns;
    if (size !== values.rows * values.columns) throw new FormulaError('#NUM!');
    const amounts = new Map<number, number>();
    let origin: number | undefined, positive = false, negative = false;
    const add = (date: Scalar, value: Scalar, count: number) => {
      if (date === null && value === null) return;
      if (typeof date !== 'number' || typeof value === 'boolean') throw new FormulaError('#VALUE!');
      const day = Math.trunc(date);
      if (day < 0) throw new FormulaError('#NUM!');
      if (!isExcelDateSerial(day, this.date1904)) throw new FormulaError('#VALUE!');
      origin ??= day;
      if (day < origin) throw new FormulaError('#NUM!');
      const amount = number(value);
      if (!Number.isFinite(amount)) throw new FormulaError('#NUM!');
      if (amount) {
        amounts.set(day, (amounts.get(day) ?? 0) + amount * count);
        positive ||= amount > 0;
        negative ||= amount < 0;
      }
    };
    const positions = dates.dense || values.dense ? generatedArrayPositions(size) : mergeOccupiedPositions([...dates.occupied, ...values.occupied]);
    let next = 0;
    for (const position of positions) {
      if (position > next) add(dates.read(), values.read(), position - next);
      add(dates.read(position), values.read(position), 1);
      next = position + 1;
    }
    if (next < size) add(dates.read(), values.read(), size - next);
    const startingDay = origin;
    if (startingDay === undefined || !positive || !negative) throw new FormulaError('#NUM!');
    const flows = [...amounts].filter(([, amount]) => amount !== 0).sort(([a], [b]) => a - b)
      .map(([day, amount]) => ({ amount, first: (day - startingDay) / 365, count: 1 }));
    const result = netPresent ? netPresentValue(flows, rate, 0) : internalReturn(flows, rate, true);
    if (!Number.isFinite(result)) throw new FormulaError('#NUM!');
    return result;
  }

  private unitMatrix(): FormulaArray {
    const args = this.arguments();
    if (args.length !== 1) throw new FormulaError('#VALUE!');
    const value = this.arrayArgument(args[0]);
    const dimension = (input: Scalar) => {
      const size = Math.trunc(number(input));
      if (!(size >= 1 && Number.isFinite(size))) throw new FormulaError('#VALUE!');
      if (size > MAX_COLUMN) throw new FormulaError('#SPILL!');
      return size;
    };
    if (isArray(value) && value.rows * value.columns > 1) {
      return { ...mapFormulaArray(value, (array, position) => {
        dimension(array.read(position));
        return 1;
      }), implicitFirst: true };
    }
    return identityMatrix(dimension(scalar(value)));
  }

  private sequence(): FormulaArray {
    const args = this.arguments();
    if (args.length > 4 || args.every(([first, last]) => first === last)) throw new FormulaError('#VALUE!');
    const argument = (index: number) => args[index] && args[index][0] !== args[index][1]
      ? this.argument(args[index], () => number(this.expression())) : 1;
    const rows = Math.trunc(argument(0)), columns = Math.trunc(argument(1));
    const start = argument(2), step = argument(3);
    if (![rows, columns, start, step].every(Number.isFinite)) throw new FormulaError('#NUM!');
    if (rows < 0 || columns < 0) throw new FormulaError('#VALUE!');
    if (!rows || !columns) throw new FormulaError('#CALC!');
    if (rows > MAX_ROW || columns > MAX_COLUMN) throw new FormulaError('#SPILL!');
    const dense = step !== 0 && rows * columns > 1;
    return { rows, columns, dense, occupied: [], read: position => {
      if (!dense) return start;
      if (position === undefined) return null;
      const value = start + step * position;
      if (!Number.isFinite(value)) throw new FormulaError('#NUM!');
      return value;
    } };
  }

  private randomBetween(): Value {
    const args = this.arguments();
    if (args.length !== 2 || args.some(([first, last]) => first === last)) throw new FormulaError('#VALUE!');
    const inputs = args.map(span => {
      const value = captureError(() => this.arrayArgument(span));
      return value instanceof FormulaError ? asArray(value) : value;
    });
    const bound = (value: Scalar) => {
      if (typeof value === 'boolean') throw new FormulaError('#VALUE!');
      return finiteMath(this.arithmeticNumber(value));
    };
    const evaluate = (read: (index: number) => Scalar, random: () => number) => {
      const bottom = bound(read(0)), top = bound(read(1));
      if (top < bottom) throw new FormulaError('#NUM!');
      const minimum = Math.ceil(bottom), maximum = Math.max(minimum, Math.floor(top));
      return randomInteger(minimum, maximum, random());
    };
    let rows = 1, columns = 1;
    for (const value of inputs) {
      if (!isArray(value)) continue;
      rows = Math.max(rows, value.rows);
      columns = Math.max(columns, value.columns);
    }
    if (rows === 1 && columns === 1) {
      return evaluate(index => scalar(inputs[index]), this.readRandom);
    }
    const draws = randomGrid(rows, columns, this.readRandom);
    return elementwise([...inputs, draws], read => evaluate(read, () => Number(read(2))));
  }

  private randomArray(): Value {
    const args = this.arguments();
    if (args.length > 5) throw new FormulaError('#VALUE!');
    const argument = (index: number, fallback: Scalar) => {
      const span = args[index];
      if (!span || span[0] === span[1]) return fallback;
      const value = this.arrayArgument(span);
      if (isArray(value) && value.rows * value.columns > 1) throw new FormulaError('#VALUE!');
      return scalar(value);
    };
    const rows = Math.trunc(this.arithmeticNumber(argument(0, 1)));
    const columns = Math.trunc(this.arithmeticNumber(argument(1, 1)));
    if (rows < 1 || columns < 1) throw new FormulaError('#CALC!');
    if (rows > MAX_ROW || columns > MAX_COLUMN) throw new FormulaError('#SPILL!');
    const minimum = finiteMath(this.arithmeticNumber(argument(2, 0)));
    const maximum = finiteMath(this.arithmeticNumber(argument(3, 1)));
    const integers = logical(argument(4, false));
    const first = integers ? Math.ceil(minimum) : minimum;
    const last = integers ? Math.floor(maximum) : maximum;
    if (minimum >= maximum || first > last) throw new FormulaError('#VALUE!');
    const select = (fraction: number) => integers ? randomInteger(first, last, fraction) : randomDecimal(first, last, fraction);
    if (rows * columns === 1) return select(this.readRandom());
    return randomGrid(rows, columns, this.readRandom, select);
  }

  private coordinateNumbers(byRow: boolean): number | FormulaArray {
    const args = this.arguments();
    if (args.length !== 1) throw new FormulaError('#VALUE!');
    const span = args[0];
    if (span[0] === span[1]) {
      const coordinate = byRow ? this.position?.row : this.position?.column;
      if (coordinate === undefined) throw new FormulaError('#VALUE!');
      return coordinate;
    }
    const area = this.argument(span, () => this.referenceRange(true));
    const first = byRow ? area.firstRow : area.firstColumn;
    const length = (byRow ? area.lastRow : area.lastColumn) - first + 1;
    if (length === 1) return first;
    return {
      rows: byRow ? length : 1, columns: byRow ? 1 : length, dense: true, implicitFirst: true,
      read: position => position === undefined ? null : first + position,
      occupied: []
    };
  }

  private filter(): Scalar | FormulaArray {
    const args = this.arguments();
    if (args.length < 2 || args.length > 3) throw new FormulaError('#VALUE!');
    const source = asArray(this.arrayArgument(args[0])), include = asArray(this.arrayArgument(args[1]));
    const byRow = include.columns === 1 && include.rows === source.rows;
    if (!byRow && (include.rows !== 1 || include.columns !== source.columns)) throw new FormulaError('#VALUE!');
    let count = 0, first = 0;
    const runs: SelectedInterval[] = [];
    visitFormulaArray(include, (value, length) => {
      if (value instanceof FormulaError) throw value;
      const end = first + length;
      if (logical(value)) {
        const previous = runs.at(-1);
        if (previous?.end === first) previous.end = end;
        else runs.push({ first, end, before: count });
        count += length;
      }
      first = end;
    });
    if (count) return filterArray(source, byRow, count, runs);
    if (!args[2]) throw new FormulaError('#CALC!');
    return args[2][0] === args[2][1] ? 0 : this.arrayArgument(args[2]);
  }

  private chooseValue(): FormulaOperand {
    const [index, ...args] = this.arguments();
    if (!args.length || args.length > 254) throw new FormulaError('#VALUE!');
    const selector = this.arrayArgument(index);
    const pick = (value: Scalar) => {
      const choice = Math.trunc(number(value));
      if (!Number.isFinite(choice) || choice < 1 || choice > args.length) throw new FormulaError('#VALUE!');
      return choice - 1;
    };
    if (!isArray(selector) || selector.rows * selector.columns === 1) {
      const span = args[pick(scalar(selector))];
      const value = span[0] === span[1] ? 0 : this.arrayOperand(span);
      return isArray(value) ? { ...value, zeroForBlanks: true } : value;
    }
    const choices = args.map(span => asArray(captureError(() => span[0] === span[1] ? 0 : this.arrayArgument(span))));
    if (choices.every(choice => choice.rows * choice.columns === 1 ||
      (choice.rows === selector.rows && choice.columns === selector.columns))) {
      return { ...elementwise([selector, ...choices], value => value(1 + pick(value(0)))) as FormulaArray, zeroForBlanks: true };
    }
    return chooseValueArray(selector, choices, pick);
  }

  private choose(byRow: boolean): FormulaArray {
    const [data, ...selectors] = this.arguments();
    if (!selectors.length || selectors.length > 253) throw new FormulaError('#VALUE!');
    const source = asArray(this.arrayArgument(data));
    const indexes: number[] = [], length = byRow ? source.rows : source.columns;
    const limit = byRow ? MAX_ROW : MAX_COLUMN;
    const add = (value: RangeValue, count = 1) => {
      if (value instanceof FormulaError) throw value;
      const index = Math.trunc(this.arithmeticNumber(value));
      if (!index || Math.abs(index) > length || indexes.length + count > limit) throw new FormulaError('#VALUE!');
      const position = index < 0 ? length + index : index - 1;
      for (let n = 0; n < count; n++) indexes.push(position);
    };
    for (const span of selectors) {
      const selector = this.arrayArgument(span);
      if (isArray(selector)) {
        if (selector.rows > 1 && selector.columns > 1) throw new FormulaError('#VALUE!');
        visitFormulaArray(selector, add);
      } else add(selector);
    }
    return chooseArray(source, byRow, indexes);
  }

  private slice(take: boolean): FormulaArray {
    const args = this.arguments();
    const [data, rows, columns] = args;
    const omitted = (span?: Argument) => !span || span[0] === span[1];
    if (args.length > 3 || (omitted(rows) && omitted(columns))) throw new FormulaError('#VALUE!');
    const source = asArray(this.arrayArgument(data));
    const dimension = (length: number, value: Scalar, supplied: boolean) => {
      if (!supplied) return { start: 0, size: length };
      const count = Math.trunc(number(value));
      if (!Number.isFinite(count)) throw new FormulaError('#NUM!');
      const size = take ? Math.min(Math.abs(count), length) : length - Math.abs(count);
      if (size <= 0) throw new FormulaError('#CALC!');
      const start = take ? (count < 0 ? length - size : 0) : Math.max(0, count);
      return { start, size };
    };
    const hasRows = !omitted(rows), hasColumns = !omitted(columns);
    const readCount = (span: Argument, supplied: boolean) => {
      if (!supplied) return null;
      const value = captureError(() => this.arrayArgument(span));
      return value instanceof FormulaError ? asArray(value) : value;
    };
    const rowCount = readCount(rows, hasRows), columnCount = readCount(columns, hasColumns);
    if ([rowCount, columnCount].some(value => isArray(value) && value.rows * value.columns > 1)) {
      if (!this.arrayContext) throw new FormulaError('#VALUE!');
      // Each pair of counts contributes the first cell of its selected rectangle.
      return elementwise([rowCount, columnCount], read => {
        const row = dimension(source.rows, read(0), hasRows), column = dimension(source.columns, read(1), hasColumns);
        return blankToZero(source, row.start * source.columns + column.start);
      }) as FormulaArray;
    }
    const row = dimension(source.rows, scalar(rowCount), hasRows);
    const column = dimension(source.columns, scalar(columnCount), hasColumns);
    return mapFormulaArray(sliceArray(source, row.start, column.start, row.size, column.size), blankToZero);
  }

  private trimRange(referenceMode?: number): FormulaOperand {
    const args = this.arguments();
    if (args.length > (referenceMode === undefined ? 3 : 1)) throw new FormulaError('#VALUE!');
    const source = this.arrayOperand(args[0]);
    if (referenceMode !== undefined) return this.trimOperand(source, referenceMode, referenceMode);
    const argument = (span?: Argument) => span && span[0] !== span[1] ? this.arrayArgument(span) : 3;
    const rows = argument(args[1]), columns = argument(args[2]);
    if ([rows, columns].some(value => isArray(value) && value.rows * value.columns > 1)) {
      const error = new FormulaError('#VALUE!');
      if (!this.arrayContext) throw error;
      return elementwise([rows, columns], () => { throw error; });
    }
    const mode = (input: Value) => {
      const value = Math.trunc(number(input));
      if (!(value >= 0 && value <= 3)) throw new FormulaError('#VALUE!');
      return value;
    };
    return this.trimOperand(source, mode(rows), mode(columns));
  }

  private trimOperand(input: FormulaOperand, rowMode: number, columnMode: number): FormulaOperand {
    if (isReference(input)) return this.trimReference(input, rowMode, columnMode);
    const source = asArray(isArray(input) ? input : scalar(input));
    const { firstRow, firstColumn, rows, columns } = trimArrayBounds(source, rowMode, columnMode);
    return mapFormulaArray(sliceArray(source, firstRow, firstColumn, rows, columns), blankToZero);
  }

  private trimReference(input: ReferenceValue, rowMode: number, columnMode: number): ReferenceValue {
    if (input.areas.length !== 1 || input.threeDimensional) throw new FormulaError('#VALUE!');
    const area = { ...input.areas[0] };
    this.resolveSheetName?.(area.sheet);
    if (!rowMode && !columnMode) return input;
    const { rows, columns } = lookupShape(area);
    const edge = (range: Reference, reverse = false) => {
      let position: { row: number; column: number } | undefined;
      this.visitCells(range, (value, row, column) => {
        if (value === null) return;
        position = { row, column };
        return false;
      }, undefined, reverse);
      return position;
    };
    if (rows === 1 || columns === 1 || !columnMode) {
      const byRow = rows !== 1, mode = byRow ? rowMode : columnMode;
      const start = byRow ? 'firstRow' : 'firstColumn', end = byRow ? 'lastRow' : 'lastColumn';
      const axis = byRow ? 'row' : 'column';
      // The worksheet index visits either end directly for row-only or single-row trim.
      const leading = mode & 1, trailing = mode & 2;
      const first = edge(area, !leading && Boolean(trailing))?.[axis];
      if (first === undefined) throw new FormulaError('#REF!');
      if (leading) area[start] = first;
      if (trailing) area[end] = leading ? edge(area, true)?.[axis] ?? first : first;
    } else {
      const top = edge(area);
      if (!top) throw new FormulaError('#REF!');
      if (rowMode & 1) area.firstRow = top.row;
      const bottom = rowMode & 2 ? edge(area, true) ?? top : top;
      if (rowMode & 2) area.lastRow = bottom.row;
      // Each probe stops at its first populated cell. Empty halves skip entire column ranges.
      if (columnMode & 1) {
        let first = area.firstColumn, last = Math.min(top.column, bottom.column);
        while (first < last) {
          const middle = Math.floor((first + last) / 2);
          const hit = edge({ ...area, firstColumn: first, lastColumn: middle });
          if (hit) last = hit.column;
          else first = middle + 1;
        }
        area.firstColumn = first;
      }
      if (columnMode & 2) {
        let first = Math.max(top.column, bottom.column), last = area.lastColumn;
        while (first < last) {
          const middle = Math.ceil((first + last) / 2);
          const hit = edge({ ...area, firstColumn: middle, lastColumn: last });
          if (hit) first = hit.column;
          else last = middle - 1;
        }
        area.lastColumn = last;
      }
    }
    return { areas: [area], isRange: area.firstRow !== area.lastRow || area.firstColumn !== area.lastColumn };
  }

  private stack(byRow: boolean): FormulaArray {
    const args = this.arguments();
    if (args.length > 255 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const arrays = args.flatMap(span => {
      const result = captureError(() => {
        const value = this.arrayOperand(span);
        if (!isReference(value)) return [asArray(isArray(value) ? value : scalar(value))];
        return value.threeDimensional ? value.areas.map(area => this.arrayReference({ areas: [area], isRange: true }))
          : [this.arrayReference(value)];
      });
      return result instanceof FormulaError ? [asArray(result)] : result;
    });
    const result = stackArrays(arrays, byRow);
    if (result.rows > MAX_ROW || result.columns > MAX_COLUMN) throw new FormulaError('#SPILL!');
    return result;
  }

  private flatten(toColumn: boolean): FormulaArray {
    const args = this.arguments();
    if (args.length > 3 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    const optional = (span?: Argument) => {
      if (!span || span[0] === span[1]) return null;
      const value = captureError(() => this.arrayArgument(span));
      return value instanceof FormulaError ? asArray(value) : value;
    };
    const ignoreMask = (value: Scalar) => {
      const mode = Math.trunc(this.arithmeticNumber(value));
      if (!(mode >= 0 && mode <= 3)) throw new FormulaError('#VALUE!');
      return mode;
    };
    const multiple = (value: Scalar | FormulaArray) => isArray(value) && value.rows * value.columns > 1;
    const modes = optional(args[1]), ignore = multiple(modes) ? undefined : ignoreMask(scalar(modes));
    const order = optional(args[2]);
    const flatten = (source: FormulaArray, mode: number, byColumn: boolean) =>
      flattenArray(source, toColumn, byColumn, mode, toColumn ? MAX_ROW : MAX_COLUMN);
    if (ignore !== undefined && !multiple(order)) {
      const byColumn = logical(scalar(order));
      return flatten(asArray(this.arrayArgument(args[0])), ignore, byColumn);
    }
    const source = captureError(() => asArray(this.arrayArgument(args[0])));
    const firstValues = new Map<number, RangeValue>();
    // Each pair of options contributes the first value of its flattened result.
    return elementwise([modes, order], read => {
      const mode = ignore ?? ignoreMask(read(0)), byColumn = logical(read(1));
      if (source instanceof FormulaError) throw source;
      const key = mode * 2 + Number(byColumn);
      let first = firstValues.get(key);
      if (first === undefined) {
        first = captureError(() => flatten(source, mode, byColumn).read(0));
        firstValues.set(key, first);
      }
      if (first instanceof FormulaError) throw first;
      return first;
    }) as FormulaArray;
  }

  private wrap(byRow: boolean): FormulaArray {
    const args = this.arguments();
    if (args.length < 2 || args.length > 3) throw new FormulaError('#VALUE!');
    const source = asArray(this.arrayArgument(args[0]));
    if (source.rows !== 1 && source.columns !== 1) throw new FormulaError('#VALUE!');
    const length = source.rows * source.columns;
    const wrapWidth = (value: Scalar) => {
      const count = Math.trunc(number(value));
      if (!Number.isFinite(count) || count < 1) throw new FormulaError('#NUM!');
      const width = Math.min(count, length);
      if (width > (byRow ? MAX_COLUMN : MAX_ROW) || Math.ceil(length / width) > (byRow ? MAX_ROW : MAX_COLUMN)) {
        throw new FormulaError('#SPILL!');
      }
      return width;
    };
    const counts = this.arrayArgument(args[1]);
    if (isArray(counts) && counts.rows * counts.columns > 1) {
      // Each count contributes the first cell of its wrapped vector.
      return mapFormulaArray(counts, (array, position) => {
        wrapWidth(array.read(position));
        return blankToZero(source, 0);
      });
    }
    const width = wrapWidth(scalar(counts));
    const padding = length % width ? this.arrayPadding(args[2]) : undefined;
    return wrapVector(mapFormulaArray(source, blankToZero), width, byRow, padding);
  }

  private expand(): FormulaArray {
    const args = this.arguments();
    const provided = (span?: Argument): span is Argument => Boolean(span && span[0] !== span[1]);
    if (args.length > 4 || (!provided(args[1]) && !provided(args[2]))) throw new FormulaError('#VALUE!');
    const source = mapFormulaArray(asArray(this.arrayArgument(args[0])), blankToZero);
    const dimension = (span: Argument | undefined, current: number, maximum: number) => {
      if (!provided(span)) return current;
      const result = Math.trunc(number(this.scalarArrayArgument(span)));
      if (!Number.isFinite(result) || result > maximum) throw new FormulaError('#NUM!');
      if (result < current) throw new FormulaError('#VALUE!');
      return result;
    };
    const rows = dimension(args[1], source.rows, MAX_ROW), columns = dimension(args[2], source.columns, MAX_COLUMN);
    if (rows === source.rows && columns === source.columns) return source;
    return stackArrays([source], true, columns, this.arrayPadding(args[3]), rows);
  }

  private scalarArrayArgument(span: Argument): Scalar {
    const value = this.arrayArgument(span);
    if (isArray(value) && (value.rows !== 1 || value.columns !== 1)) throw new FormulaError('#VALUE!');
    return scalar(value);
  }

  private arrayPadding(span?: Argument): Scalar | FormulaError {
    if (!span || span[0] === span[1]) return new FormulaError('#N/A');
    return captureError(() => this.scalarArrayArgument(span) ?? 0);
  }

  private unique(): FormulaArray {
    const args = this.arguments();
    if (args.length > 3) throw new FormulaError('#VALUE!');
    const source = asArray(this.arrayArgument(args[0]));
    const option = (span?: Argument) => {
      if (!span || span[0] === span[1]) return false;
      const value = captureError(() => this.arrayArgument(span));
      return value instanceof FormulaError ? asArray(value) : value;
    };
    const values = [option(args[1]), option(args[2])];
    if (!values.some(value => isArray(value) && value.rows * value.columns > 1)) {
      return uniqueArray(source, !logical(scalar(values[0])), logical(scalar(values[1])));
    }
    if (!this.arrayContext) throw new FormulaError('#VALUE!');
    const flags = elementwise(values, read => Number(logical(read(0))) * 2 + Number(logical(read(1)))) as FormulaArray;
    let first: RangeValue | undefined;
    // Only the first option contributes a distinct value. Other positions still validate their own flags.
    return {
      ...flags, slice: undefined, occupied: [() => [0], ...flags.occupied], occupiedInWindow: undefined,
      read(position) {
        const mode = Number(flags.read(position));
        if (position !== 0) return 0;
        first ??= captureError(() => uniqueArray(source, mode < 2, Boolean(mode & 1)).read(0) ?? 0);
        if (first instanceof FormulaError) throw first;
        return first;
      }
    };
  }

  private substitute(): Value {
    const args = this.arguments();
    if (args.length < 3 || args.length > 4) throw new FormulaError('#VALUE!');
    const values = args.slice(0, 3).map(span => this.arrayArgument(span));
    const instance = args[3];
    const specified = instance && instance[0] !== instance[1];
    if (specified) values.push(this.arrayArgument(instance));
    return elementwise(values, read => {
      const input = text(read(0)), old = text(read(1)), replacement = text(read(2));
      const requested = specified ? read(3) : undefined;
      if (typeof requested === 'boolean') throw new FormulaError('#VALUE!');
      const occurrence = requested === undefined ? undefined : Math.trunc(number(requested));
      if (occurrence !== undefined && (!Number.isFinite(occurrence) || occurrence < 1)) throw new FormulaError('#VALUE!');
      if (!old) return input;
      if (occurrence === undefined) {
        const pieces = input.split(old);
        checkTextLength(input.length + (pieces.length - 1) * (replacement.length - old.length));
        return pieces.join(replacement);
      }
      let at = input.indexOf(old);
      for (let match = 1; at !== -1 && match < occurrence; match++) at = input.indexOf(old, at + old.length);
      if (at === -1) return input;
      checkTextLength(input.length + replacement.length - old.length);
      return input.slice(0, at) + replacement + input.slice(at + old.length);
    });
  }

  private regex(operation: RegexFunction): Value {
    const args = this.arguments();
    const replace = operation === 'REGEXREPLACE';
    const required = replace ? 3 : 2;
    const limit = operation === 'REGEXTEST' ? 3 : replace ? 5 : 4;
    if (args.length < required || args.length > limit || args.slice(0, required).some(([first, last]) => first === last)) {
      throw new FormulaError('#VALUE!');
    }
    const values = args.map(span => {
      if (span[0] === span[1]) return 0;
      const value = captureError(() => this.arrayArgument(span));
      return value instanceof FormulaError ? asArray(value) : value;
    });
    const multiple = values.some(value => isArray(value) && value.rows * value.columns > 1);
    const evaluate = (read: (index: number) => Scalar) => {
      const mode = operation === 'REGEXTEST' ? 0 : Math.trunc(number(read(limit - 2)));
      const sensitivity = Math.trunc(number(read(limit - 1)));
      if ((sensitivity !== 0 && sensitivity !== 1) || !Number.isSafeInteger(mode)
        || (operation === 'REGEXEXTRACT' && (mode < 0 || mode > 2))) throw new FormulaError('#VALUE!');
      // An array input has one output per position even in all-matches mode.
      const matchMode = operation === 'REGEXEXTRACT' && multiple && mode === 1 ? 0 : mode;
      return runFormulaRegex(operation, text(read(0)), text(read(1)), sensitivity === 1, matchMode, replace ? text(read(2)) : '');
    };
    const capture = (value: string | undefined) => {
      if (value === undefined) throw new FormulaError('#N/A');
      return value;
    };
    const readValue = (index: number) => index < values.length ? scalar(values[index]) : 0;
    if (multiple) return elementwise(values, read => {
      const result = evaluate(index => index < values.length ? read(index) : 0);
      return Array.isArray(result) ? capture(result[0]) : result;
    });
    const result = evaluate(readValue);
    if (!Array.isArray(result)) return result;
    return { rows: 1, columns: result.length, dense: true, occupied: [],
      read: position => position === undefined ? null : capture(result[position]) };
  }

  private textAroundDelimiter(after: boolean): Value {
    const args = this.arguments();
    const provided = (index: number) => args[index] && args[index][0] !== args[index][1];
    if (args.length > 6 || !provided(0) || !provided(1)) throw new FormulaError('#VALUE!');
    const input = this.arrayArgument(args[0]), delimiters = readTextDelimiters(this.arrayArgument(args[1]));
    const values = [input, ...[1, 0, 0].map((value, index) => provided(index + 2) ? this.arrayArgument(args[index + 2]) : value)];
    const array = values.some(isArray);
    const fallback = !provided(5) ? new FormulaError('#N/A') : array ? captureError(() => this.arrayArgument(args[5])) : null;
    const patterns: RegExp[] = [];
    return elementwise([...values, fallback instanceof FormulaError ? null : fallback], read => {
      const source = text(read(0)), occurrence = Math.trunc(number(read(1)));
      const mode = number(read(2)), matchEnd = number(read(3));
      const backwards = occurrence < 0;
      let remaining = Math.abs(occurrence);
      if (!Number.isFinite(remaining) || remaining === 0 || (source && remaining > source.length) ||
          (mode !== 0 && mode !== 1) || (matchEnd !== 0 && matchEnd !== 1)) throw new FormulaError('#VALUE!');
      if (!source || delimiters.has('')) return after === backwards ? '' : source;

      const key = mode * 2 + Number(backwards);
      const pattern = patterns[key] ??= textDelimiterPattern(delimiters, Boolean(mode), backwards);
      const search = backwards ? reverseText(source) : source;
      pattern.lastIndex = 0;
      for (let match = pattern.exec(search); match; match = pattern.exec(search)) {
        if (--remaining !== 0) continue;
        if (backwards) return after ? source.slice(source.length - match.index) : source.slice(0, source.length - pattern.lastIndex);
        return after ? source.slice(pattern.lastIndex) : source.slice(0, match.index);
      }
      if (matchEnd && remaining === 1) return after === backwards ? source : '';
      if (fallback instanceof FormulaError) throw fallback;
      return array ? read(4) : scalar(this.arrayArgument(args[5]));
    });
  }

  private textSplit(): FormulaArray {
    const args = this.arguments();
    const provided = (i: number) => args[i] && args[i][0] !== args[i][1];
    if (args.length > 6 || !provided(0) || (!provided(1) && !provided(2))) throw new FormulaError('#VALUE!');
    const input = this.arrayArgument(args[0]);
    const legacyInput = this.legacyArrayContext && isArray(input) && input.rows * input.columns > 1 ? input : undefined;
    const source = legacyInput ? '' : text(isArray(input) ? input.read(0) : input);
    const options = [false, 0].map((fallback, index) => {
      if (!provided(index + 3)) return fallback;
      const option = captureError(() => this.arrayArgument(args[index + 3]));
      return option instanceof FormulaError ? asArray(option) : option;
    });
    const matchMode = (input: Value) => {
      const mode = number(input);
      if (mode !== 0 && mode !== 1) throw new FormulaError('#VALUE!');
      return mode;
    };
    const pattern = (index: number, mode: number) => {
      if (!provided(index)) return;
      const delimiters = readTextDelimiters(this.arrayArgument(args[index]));
      if (delimiters.has('')) throw new FormulaError('#VALUE!');
      return textDelimiterPattern(delimiters, Boolean(mode));
    };
    const patterns: [RegExp | undefined, RegExp | undefined][] = [];
    const split = (value: string, delimiter?: RegExp) => delimiter ? value.split(delimiter) : [value];
    const splitText = (source: string, ignoreEmpty: boolean, mode: number) => {
      if (!source) throw new FormulaError('#VALUE!');
      checkTextLength(source.length);
      const [colDelimiter, rowDelimiter] = patterns[mode] ??= [pattern(1, mode), pattern(2, mode)];
      const rows: string[][] = [];
      let columns = 0, padded = false;
      for (const row of split(source, rowDelimiter)) {
        const fields = split(row, colDelimiter);
        const values = ignoreEmpty ? fields.filter(value => value !== '') : fields;
        if (!values.length) continue;
        if (rows.length && values.length !== columns) padded = true;
        rows.push(values);
        columns = Math.max(columns, values.length);
      }
      if (!rows.length) throw new FormulaError('#CALC!');
      if (rows.length > MAX_ROW || columns > MAX_COLUMN) throw new FormulaError('#SPILL!');
      return { rows, columns, padded };
    };
    if (legacyInput || options.some(option => isArray(option) && option.rows * option.columns > 1)) {
      // Each option pair contributes one fragment. Repeated options can reuse the last source's fragments.
      let previous: string | undefined;
      const fields: string[] = [];
      return elementwise([legacyInput ?? source, ...options], read => {
        const value = text(read(0)), ignoreEmpty = logical(read(1)), mode = matchMode(read(2));
        if (value !== previous) { fields.length = 0; previous = value; }
        return fields[mode * 2 + Number(ignoreEmpty)] ??= splitText(value, ignoreEmpty, mode).rows[0][0];
      }) as FormulaArray;
    }
    const { rows, columns, padded } = splitText(source, logical(scalar(options[0])), matchMode(options[1]));
    const pad = padded && provided(5) ? captureError(() => scalar(this.arrayArgument(args[5])) ?? 0) : new FormulaError('#N/A');
    // The source bounds the real fields, even when one wide row pads thousands of short rows.
    return { rows: rows.length, columns, occupied: [function* () {
      for (const [row, fields] of rows.entries()) {
        for (let column = 0; column < fields.length; column++) yield row * columns + column;
      }
    }], read(position) {
      const value = position === undefined ? undefined : rows[Math.floor(position / columns)][position % columns];
      if (value !== undefined) return value;
      if (pad instanceof FormulaError) throw pad;
      return pad;
    } };
  }

  private textNumber(explicit: boolean): Value {
    const [input, ...separators] = this.arguments();
    if (input[0] === input[1] || separators.length > (explicit ? 2 : 0)) throw new FormulaError('#VALUE!');
    const value = this.arrayArgument(input);
    const defaults = separators.map(span => span[0] === span[1]);
    const args = separators.map((span, index) => defaults[index] ? null : this.arrayArgument(span));
    return elementwise([value, ...args], read => {
      const raw = read(0);
      const separator = (index: number) => index < args.length && !defaults[index] ? text(read(index + 1)) : undefined;
      const decimal = separator(0), group = separator(1);
      if (typeof raw === 'boolean') throw new FormulaError('#VALUE!');
      const numeric = readNumberText(raw ?? 0, explicit, decimal, group);
      if (numeric !== undefined) return numeric;
      if (!explicit && typeof raw === 'string') {
        const parsed = this.dateText(raw, false);
        const serial = (parsed?.day ?? 0) + (parsed?.time ?? 0);
        if (parsed && isExcelDateSerial(serial, this.date1904)) return serial;
      }
      throw new FormulaError('#VALUE!');
    });
  }

  private filterXml(): Value {
    const args = this.arguments();
    if (args.length !== 2 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const [xml, xpath] = args.map(span => {
      const value = this.arrayArgument(span);
      if (isArray(value) && value.rows * value.columns !== 1) throw new FormulaError('#VALUE!');
      const source = text(scalar(value));
      checkTextLength(source.length);
      return source;
    });
    // XML supplied by a cell cannot declare entities. Preserve the same text inside CDATA or comments.
    if (xml.includes('<!DOCTYPE') &&
        xml.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>/g, '').includes('<!DOCTYPE')) {
      throw new FormulaError('#VALUE!');
    }
    try {
      const doc = new DOMParser().parseFromString(xml, 'application/xml'), root = doc.documentElement;
      if (Array.from(doc.getElementsByTagName('parsererror')).some(node => node.namespaceURI === 'http://www.w3.org/1999/xhtml'
          || node.namespaceURI === 'http://www.mozilla.org/newlayout/xml/parsererror.xml')) throw new FormulaError('#VALUE!');
      const evaluate = (type: number) => doc.evaluate(xpath, doc, prefix => root.lookupNamespaceURI(prefix), type, null);
      let matches: XPathResult;
      try { matches = evaluate(XPathResult.ORDERED_NODE_SNAPSHOT_TYPE); }
      catch { matches = evaluate(XPathResult.ANY_TYPE); }
      if (matches.resultType === XPathResult.NUMBER_TYPE) return finiteMath(matches.numberValue);
      if (matches.resultType === XPathResult.BOOLEAN_TYPE) return matches.booleanValue;
      if (matches.resultType === XPathResult.STRING_TYPE) {
        checkTextLength(matches.stringValue.length);
        return matches.stringValue;
      }
      if (!matches.snapshotLength) throw new FormulaError('#VALUE!');
      const values = Array.from({ length: matches.snapshotLength }, (_, index) => {
        const node = matches.snapshotItem(index)!;
        const value = (node === doc ? root : node).textContent ?? '';
        return readNumberText(value, false) ?? value;
      });
      return { rows: values.length, columns: 1, dense: true, implicitFirst: true, occupied: [], read: position => values[position ?? 0] };
    } catch (error) {
      if (error instanceof FormulaError) throw error;
      throw new FormulaError('#VALUE!');
    }
  }

  private phonetic(): Scalar {
    const args = this.arguments();
    if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    const value = this.arrayOperand(args[0]);
    if (!isReference(value)) return text(scalar(value));
    if (value.areas.length !== 1 || value.threeDimensional) throw new FormulaError('#N/A');
    const start = atOffset(value.areas[0], 0, 0);
    const reading = text(this.readCellMetadata?.(start, 'phonetic') ?? this.readCell(start));
    checkTextLength(reading.length);
    return reading;
  }

  private formatText(): Value {
    const args = this.arguments();
    if (args.length !== 2 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const input = read(0);
      const format = text(read(1));
      let value = typeof input === 'boolean' ? text(input) : input ?? 0;
      if (typeof input === 'string') {
        const numeric = criteriaNumber(input);
        if (numeric !== undefined) value = numeric;
        else {
          const parsed = this.dateText(input, false);
          if (parsed) value = (parsed.day ?? 0) + (parsed.time ?? 0);
        }
      }
      const result = formatFormulaText(value, format, this.date1904);
      if (result === undefined) throw new FormulaError('#VALUE!');
      checkTextLength(result.length);
      return result;
    });
  }

  private numberToText(name: 'FIXED' | 'BAHTTEXT' | 'DOLLAR'): Value {
    const args = this.arguments();
    if (args.length > (name === 'BAHTTEXT' ? 1 : name === 'DOLLAR' ? 2 : 3) || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    const numeric = (value: Scalar) => finiteMath(typeof value === 'string'
      ? readNumberText(value, false) ?? this.arithmeticNumber(value) : Number(value));
    const [start, end] = args[1] ?? [];
    return this.liftScalar(args, read => {
      const value = numeric(read(0));
      if (name === 'BAHTTEXT') return formatFormulaBaht(value);
      const places = start === end ? 2 : Math.trunc(excelTruncationInput(numeric(read(1))));
      if (places > 127) throw new FormulaError('#VALUE!');
      if (name === 'DOLLAR') return formatFormulaDollar(value, places);
      return formatFormulaFixed(value, places, args.length < 3 || !logical(read(2)));
    });
  }

  private convertToText(wholeArray: boolean): Value {
    const args = this.arguments();
    if (args.length > 2 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    if (!wholeArray) return this.liftScalar(args, read => {
      const strict = strictTextFormat(args.length === 2 ? read(1) : null);
      const converted = formulaValueText(captureError(() => read(0)), strict);
      checkTextLength(converted.length);
      return converted;
    });

    const source = asArray(captureError(() => this.arrayArgument(args[0])));
    const results = new Map<boolean, string | FormulaError>();
    const serialize = (strict: boolean) => {
      let result = results.get(strict);
      if (result === undefined) {
        result = captureError(() => formulaArrayText(source, strict));
        results.set(strict, result);
      }
      if (result instanceof FormulaError) throw result;
      return result;
    };
    return args.length === 1 ? serialize(false) : this.liftScalar([args[1]], read => serialize(strictTextFormat(read(0))));
  }

  private groupBy(pivot: boolean): FormulaArray {
    const args = this.arguments();
    const metricIndex = pivot ? 3 : 2;
    if (args.length <= metricIndex || args.length > (pivot ? 11 : 8)) throw new FormulaError('#VALUE!');
    const provided = (i: number) => args[i] && args[i][0] !== args[i][1];
    const option = (i: number) => provided(i) ? number(this.scalarArrayArgument(args[i])) : undefined;
    const array = (i: number) => asArray(this.arrayArgument(args[i]));
    const orders = (i: number) => {
      if (!provided(i)) return [];
      const sort = array(i);
      if (sort.rows > 1 && sort.columns > 1) throw new FormulaError('#VALUE!');
      return Array.from(generatedArrayPositions(sort.rows * sort.columns), at => number(sort.read(at)));
    };
    const headers = option(metricIndex + 1);
    if (headers !== undefined && ![0, 1, 2, 3].includes(headers)) throw new FormulaError('#VALUE!');
    const { metrics, vertical } = this.groupFunctions(args[metricIndex]);
    const values = array(metricIndex - 1);
    if (pivot) {
      const rows = provided(0) ? array(0) : undefined, columns = provided(1) ? array(1) : undefined;
      const rowDepth = option(5) ?? Number(Boolean(rows)), columnDepth = option(7) ?? Number(Boolean(columns));
      const relative = option(10) ?? 0;
      if (!Number.isInteger(rowDepth) || !Number.isInteger(columnDepth) || ![0, 1, 2, 3, 4].includes(relative)) {
        throw new FormulaError('#VALUE!');
      }
      return pivotFormulaRows(rows, columns, values, metrics, {
        headers, rowDepth, rowSort: orders(6), columnDepth, columnSort: orders(8),
        filter: provided(9) ? array(9) : undefined, relative, vertical
      });
    }
    const depth = option(4) ?? 1, relationship = option(7) ?? 0;
    if (!Number.isInteger(depth) || (relationship !== 0 && relationship !== 1)) throw new FormulaError('#VALUE!');
    return groupFormulaRows(array(0), values, metrics, {
      headers, depth, sort: orders(5), filter: provided(6) ? array(6) : undefined, table: relationship === 1, vertical
    });
  }

  private groupFunctions(span: Argument): { metrics: GroupAggregate[]; vertical: boolean } {
    const stack = (span: Argument) => {
      const [first] = span;
      const name = this.tokens[first].replace(/^_xlfn\./i, '').toUpperCase();
      if (this.tokens[first + 1] !== '(' || (name !== 'HSTACK' && name !== 'VSTACK')) return undefined;
      return { name, spans: this.argument(span, () => {
        this.index += 2;
        return this.arguments();
      }) };
    };
    const vector = stack(span);
    const labelled = vector?.name === 'VSTACK' && vector.spans.length === 2 ? stack(vector.spans[0]) : undefined;
    const horizontal = labelled?.name === 'HSTACK' ? labelled : undefined;
    const metrics = (horizontal?.spans ?? vector?.spans ?? [span]).map(span => this.groupAggregate(span));
    if (horizontal) {
      const labels = asArray(this.arrayArgument(vector!.spans[1]));
      if (labels.rows * labels.columns !== metrics.length || (labels.rows > 1 && labels.columns > 1)) throw new FormulaError('#VALUE!');
      metrics.forEach((metric, index) => { metric.label = text(labels.read(index)); });
    }
    return { metrics, vertical: vector?.name === 'VSTACK' && !horizontal };
  }

  private groupAggregate(span: Argument): GroupAggregate {
    const [first, last] = span;
    const token = first + 1 === last ? this.tokens[first] : '';
    const label = token.replace(/^_xleta\./i, '').toUpperCase();
    const builtIn = /^_xleta\./i.test(token) || !this.letBindings?.has(bindingName(token));
    const aggregate = (name: string, array: FormulaArray) =>
      aggregateValues(name, add => visitFormulaArray(array, (value, weight) => add(value, true, weight)));
    if (builtIn && aggregateNames.has(label)) return { label, run: group => aggregate(label, group) };
    if (builtIn && label === 'PERCENTOF') {
      const totals = new WeakMap<FormulaArray, number | FormulaError>();
      const sumArray = (source: FormulaArray) => percentSum(add => visitFormulaArray(source, (value, weight) => add(value, true, weight)));
      return { label, run: (group, total) => {
        let sum = totals.get(total);
        if (sum === undefined) {
          sum = captureError(() => sumArray(total));
          totals.set(total, sum);
        }
        if (sum instanceof FormulaError) throw sum;
        return percentRatio(sumArray(group), sum);
      } };
    }
    if (builtIn && label === 'ARRAYTOTEXT') return { label, run: group => formulaArrayText(group, false) };
    if (builtIn && label === 'IF') {
      // The single group argument leaves IF without a value for its true branch.
      const error = new FormulaError('#VALUE!');
      return { label, run: () => { throw error; } };
    }
    const fn = this.arrayOperand(span);
    // A worksheet error takes precedence when the aggregation argument refers to one cell.
    if (isReference(fn) && !fn.isRange) this.readCell(fn.areas[0]);
    if (!isLambda(fn) || (fn.parameterCount !== 1 && fn.parameterCount !== 2)) throw new FormulaError('#VALUE!');
    return { label: token || 'Lambda', run: (group, total) => {
      const result = fn.invoke(fn.parameterCount === 1 ? [group] : [group, total]);
      if (isArray(result) && result.rows * result.columns !== 1) throw new FormulaError('#CALC!');
      return scalar(result);
    } };
  }

  private sort(): FormulaArray {
    const args = this.arguments();
    if (args.length > 4) throw new FormulaError('#VALUE!');
    const source = asArray(this.arrayArgument(args[0]));
    const options = (span?: Argument) => {
      if (!span || span[0] === span[1]) return [1];
      const input = this.arrayArgument(span);
      if (!isArray(input)) return [number(input)];
      return Array.from(generatedArrayPositions(input.rows * input.columns), index => number(input.read(index)));
    };
    const byRow = !args[3] || args[3][0] === args[3][1] || !this.argument(args[3], () => logical(scalar(this.expression())));
    const indexes = options(args[1]), orders = options(args[2]).map(sortOrder);
    if (orders.length !== 1 && orders.length !== indexes.length) throw new FormulaError('#VALUE!');
    const width = byRow ? source.columns : source.rows;
    const keys = indexes.map((index, i) => {
      const at = Math.trunc(index) - 1;
      if (!(at >= 0 && at < width)) throw new FormulaError('#VALUE!');
      return { array: chooseArray(source, !byRow, [at]), order: orders.length === 1 ? orders[0] : orders[i] };
    });
    return sortFormulaArray(source, byRow, keys);
  }

  private sortBy(): FormulaArray {
    const args = this.arguments();
    if (args.length < 2 || args.length > 255) throw new FormulaError('#VALUE!');
    const source = asArray(this.arrayArgument(args[0]));
    const keys: SortKey[] = [];
    for (let i = 1; i < args.length; i += 2) {
      const array = asArray(this.arrayArgument(args[i])), direction = args[i + 1];
      const order = !direction || direction[0] === direction[1] ? 1 : this.argument(direction, () => sortOrder(number(this.expression())));
      keys.push({ array, order });
    }
    const first = keys[0].array;
    const byRow = first.columns === 1 && first.rows === source.rows;
    if (!byRow && (first.rows !== 1 || first.columns !== source.columns)) throw new FormulaError('#VALUE!');
    if (keys.some(({ array }) => array.rows !== first.rows || array.columns !== first.columns)) throw new FormulaError('#VALUE!');
    return sortFormulaArray(source, byRow, keys);
  }

  private referenceInfo(name: string): number | boolean {
    const args = this.arguments();
    if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    const [first, last] = args[0];
    const token = this.tokens[first].toUpperCase();
    if (name === 'TYPE' && first + 1 === last && token.startsWith('_XLETA.') && excelFunctionNames.has(token.slice(7))) return 128;
    const operand = captureError(() => {
      const value = this.arrayOperand(args[0]);
      if (isReference(value)) for (const area of value.areas) this.resolveSheetName?.(area.sheet);
      return name === 'TYPE' && !isLambda(value) ? this.lookupValue(value) : value;
    });
    if (name === 'ISREF') return !(operand instanceof FormulaError) && isReference(operand);
    if (name === 'AREAS') {
      if (operand instanceof FormulaError) throw operand;
      if (!isReference(operand)) throw new FormulaError('#VALUE!');
      return operand.areas.length;
    }
    if (operand instanceof FormulaError) return 16;
    if (isLambda(operand)) return 128;
    if (isArray(operand)) return 64;
    if (typeof operand === 'string') return 2;
    return typeof operand === 'boolean' ? 4 : 1;
  }

  private sheetInfo(count: boolean): number {
    const args = this.arguments();
    if (args.length !== 1) throw new FormulaError('#VALUE!');
    const span = args[0];
    const ordinal = (name?: string) => {
      const number = this.sheetNumber(name);
      if (number === undefined) throw new FormulaError('#REF!');
      return number;
    };
    if (span[0] === span[1]) return count ? this.sheetCount : ordinal();
    let operand: FormulaOperand;
    try { operand = this.arrayOperand(span); }
    catch (error) {
      if (error instanceof UnresolvedFormulaName) throw new FormulaError('#NAME?');
      throw error;
    }
    if (!isReference(operand)) {
      if (count) throw new FormulaError('#REF!');
      const number = typeof operand === 'string' ? this.sheetNumber(operand) : undefined;
      if (number === undefined) throw new FormulaError('#N/A');
      return number;
    }
    const [first] = operand.areas;
    if (!count) return ordinal(first.sheet);
    if (operand.threeDimensional) return ordinal(operand.areas.at(-1)!.sheet) - ordinal(first.sheet) + 1;
    return new Set(operand.areas.map(area => ordinal(area.sheet))).size;
  }

  private typeCheck(name: string): boolean | number | FormulaArray {
    const args = this.arguments();
    if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    const operand = captureError(() => name === 'ERROR.TYPE' ? this.arrayArgument(args[0])
      : this.argument(args[0], () => this.expression()));
    if (operand instanceof FormulaError) return checkType(name, operand);
    if (isArray(operand) && operand.rows * operand.columns > 1) {
      const result = mapFormulaArray(operand, (array, position) => checkType(name, captureError(() => array.read(position))));
      if (this.legacyArrayContext && name !== 'ERROR.TYPE') {
        legacyArrayPadding.set(result, checkType(name, new FormulaError('#N/A')));
      }
      return result;
    }
    return checkType(name, captureError(() => scalar(operand)));
  }

  private roundToMultiple(name: string): Value {
    const args = this.arguments(), ceiling = !name.startsWith('FLOOR');
    const legacy = name === 'CEILING' || name === 'FLOOR';
    const nearest = name === 'MROUND', requiredStep = legacy || nearest;
    const [stepStart, stepEnd] = args[1] ?? [];
    if (args[0][0] === args[0][1] || (requiredStep && args.length !== 2) || (nearest && stepStart === stepEnd)
      || args.length > (name.endsWith('.MATH') ? 3 : 2)) {
      throw new FormulaError('#VALUE!');
    }
    const numeric = (value: Scalar) => {
      if (nearest && typeof value === 'boolean') throw new FormulaError('#VALUE!');
      return number(value);
    };
    const evaluate = (read: (index: number) => Scalar) => {
      const value = numeric(read(0)), significance = requiredStep || stepStart !== stepEnd ? numeric(read(1)) : 1;
      const mode = args.length === 3 ? number(read(2)) : 0;
      if (!Number.isFinite(value) || !Number.isFinite(significance) || !Number.isFinite(mode)) throw new FormulaError('#NUM!');
      if (!value) return 0;
      if (!significance) {
        if (name === 'FLOOR') throw new FormulaError('#DIV/0!');
        return 0;
      }
      const differentSigns = (value < 0) !== (significance < 0);
      if (differentSigns && (nearest || (legacy && value > 0))) throw new FormulaError('#NUM!');
      const step = Math.abs(significance);
      const reverse = value < 0 && (legacy ? significance < 0 : mode !== 0);
      const ratio = value / step;
      // At this scale the increment is smaller than the spacing between representable values.
      if (!Number.isFinite(ratio)) return value;
      // Keep the binary quotient for MROUND because decimal half ties can round either way in Excel.
      const quotient = nearest ? ratio : excelTruncationInput(ratio) || Math.sign(value) * Number.MIN_VALUE;
      const multiple = nearest ? Math.sign(value) * Math.round(Math.abs(quotient))
        : ceiling !== reverse ? Math.ceil(quotient) : Math.floor(quotient);
      const result = multiple * step;
      if (!Number.isFinite(result)) throw new FormulaError('#NUM!');
      return excelTruncationInput(result);
    };
    return nearest ? this.liftAnalysisToolPak(args, evaluate) : this.liftScalar(args, evaluate);
  }

  private seriesSum(): Value {
    const args = this.arguments();
    if (args.length !== 4 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const coefficients = asArray(this.arrayArgument(args[3]));
    const length = coefficients.rows * coefficients.columns;
    return this.liftScalar(args.slice(0, 3), read => {
      const x = finiteMath(number(read(0))), start = finiteMath(number(read(1))), step = finiteMath(number(read(2)));
      if (x < 0 && (!Number.isInteger(start) || (length > 1 && !Number.isInteger(step)))) throw new FormulaError('#NUM!');
      if (x === 0) {
        const end = start + step * (length - 1);
        if (Math.min(start, end) < 0) throw new FormulaError('#DIV/0!');
        if (start === 0 || end === 0) throw new FormulaError('#NUM!');
      }
      const sum = compensatedSum();
      const ratioLog = x === 0 ? 0 : Math.log(Math.abs(x)) * step;
      const alternating = x < 0 && Math.abs(step % 2) === 1;
      let position = 0;
      visitFormulaArray(coefficients, (value, count) => {
        const first = position;
        position += count;
        if (value instanceof FormulaError) throw value;
        if (value === null || value === 0) return;
        if (typeof value !== 'number') throw new FormulaError('#VALUE!');
        if (x === 0) return;
        // Repeated coefficients share one geometric sum, in descending order of magnitude.
        const anchor = ratioLog > 0 ? position - 1 : first;
        const power = excelPower(x, start + step * anchor);
        const weight = seriesWeight(Math.abs(ratioLog), count, alternating);
        sum.add(finiteMath(value * power * weight));
      });
      return finiteMath(sum.value);
    });
  }

  private unaryMath(calculate: (value: number) => number, toolPak: boolean): Value {
    const args = this.arguments();
    if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    const evaluate = (read: (index: number) => Scalar) => {
      const value = read(0);
      if (toolPak && typeof value === 'boolean') throw new FormulaError('#VALUE!');
      return finiteMath(calculate(finiteMath(number(value))));
    };
    return toolPak ? this.liftAnalysisToolPak(args, evaluate) : this.liftScalar(args, evaluate);
  }

  private normalDistribution(name: string): Value {
    const args = this.arguments();
    const standard = name === 'PHI' || name === 'GAUSS' || name.startsWith('NORM.S.') || name.startsWith('NORMS');
    const inverse = name.endsWith('INV'), logNormal = name.startsWith('LOG');
    const hasCumulative = name.endsWith('.DIST') || name === 'NORMDIST';
    const parameterCount = standard ? 1 : 3;
    if (args.length !== parameterCount + Number(hasCumulative) || (args.length === 1 && args[0][0] === args[0][1])) {
      throw new FormulaError('#VALUE!');
    }
    return this.liftScalar(args, read => {
      const x = finiteMath(this.arithmeticNumber(read(0)));
      const mean = standard ? 0 : finiteMath(this.arithmeticNumber(read(1)));
      const deviation = standard ? 1 : finiteMath(this.arithmeticNumber(read(2)));
      const cumulative = hasCumulative ? logical(read(parameterCount)) : name !== 'PHI';
      if (!(deviation > 0)) throw new FormulaError('#NUM!');
      if (inverse) {
        if (!(x > 0 && x < 1)) throw new FormulaError('#NUM!');
        const value = mean + deviation * normalQuantile(x);
        return finiteMath(logNormal ? Math.exp(value) : value);
      }
      if (logNormal && !(x > 0)) throw new FormulaError('#NUM!');
      const value = logNormal ? Math.log(x) : x;
      const difference = value - mean;
      const z = Number.isFinite(difference) ? difference / deviation : value / deviation - mean / deviation;
      if (name === 'STANDARDIZE') return finiteMath(z);
      if (name === 'GAUSS') return erf(z * Math.SQRT1_2) / 2;
      return cumulative ? normalCdf(z) : finiteMath(normalDensity(z, deviation, logNormal ? value : 0));
    });
  }

  private errorFunction(name: string): Value {
    const args = this.arguments();
    if (args.length > (name === 'ERF' ? 2 : 1) || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    return this.scalarFunctionArguments(args, read => {
      const lower = read(0), upper = args.length === 2 ? read(1) : null;
      if (typeof lower === 'boolean' || typeof upper === 'boolean') throw new FormulaError('#VALUE!');
      const value = finiteMath(number(lower));
      if (name.startsWith('ERFC')) return erfc(value);
      return args.length === 2 ? erfDifference(value, finiteMath(number(upper))) : erf(value);
    }, true);
  }

  private gammaDistribution(name: string): Value {
    const args = this.arguments(), chiSquare = name.startsWith('CHI'), inverse = name.includes('INV');
    const upper = name.endsWith('.RT') || name === 'CHIDIST' || name === 'CHIINV';
    const hasCumulative = !inverse && !upper, parameterCount = chiSquare ? 2 : 3;
    if (args.length !== parameterCount + Number(hasCumulative)) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const value = finiteMath(this.arithmeticNumber(read(0)));
      const parameter = finiteMath(this.arithmeticNumber(read(1)));
      const degrees = chiSquare ? Math.trunc(excelTruncationInput(parameter)) : 0;
      const shape = chiSquare ? degrees / 2 : parameter;
      const scale = chiSquare ? 2 : finiteMath(this.arithmeticNumber(read(2)));
      const cumulative = hasCumulative ? logical(read(parameterCount)) : true;
      if (shape <= 0 || scale <= 0 || degrees > 1e10 || value < 0) throw new FormulaError('#NUM!');
      if (inverse) {
        if (upper ? value <= 0 || value > 1 : value >= 1) throw new FormulaError('#NUM!');
        return finiteMath(gammaQuantile(value, shape, scale, upper));
      }
      if (!cumulative && value === 0 && shape < 1) throw new FormulaError('#DIV/0!');
      return finiteMath(gammaDistribution(value, shape, scale, cumulative, upper));
    });
  }

  private betaDistribution(name: string): Value {
    const args = this.arguments(), inverse = name.endsWith('INV'), flag = name === 'BETA.DIST';
    const bounds = flag ? 4 : 3, upperArg = args[bounds + 1];
    if (args.length < bounds || args.length > bounds + 2) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const numeric = (index: number) => finiteMath(this.arithmeticNumber(read(index)));
      const value = numeric(0), a = numeric(1), b = numeric(2), cumulative = !flag || logical(read(3));
      const lower = args[bounds] ? numeric(bounds) : 0;
      const upper = upperArg && upperArg[0] !== upperArg[1] ? numeric(bounds + 1) : 1;
      if (a <= 0 || b <= 0 || lower >= upper) throw new FormulaError('#NUM!');
      if (inverse) {
        if (value <= 0 || value >= 1) throw new FormulaError('#NUM!');
        return finiteMath(betaQuantile(value, a, b, lower, upper));
      }
      if (value < lower || value > upper) throw new FormulaError('#NUM!');
      if (!cumulative && (value === lower && a < 1 || value === upper && b < 1)) throw new FormulaError('#DIV/0!');
      return finiteMath(betaDistribution(value, a, b, lower, upper, cumulative));
    });
  }

  private exponentialOrWeibull(weibull: boolean): Value {
    const args = this.arguments(), flag = weibull ? 3 : 2;
    if (args.length !== flag + 1) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const numeric = (index: number) => finiteMath(this.arithmeticNumber(read(index)));
      const value = numeric(0), shape = numeric(1), scale = weibull ? numeric(2) : 1;
      const cumulative = logical(read(flag));
      if (value < 0 || shape <= 0 || scale <= 0) throw new FormulaError('#NUM!');
      if (!weibull) {
        const power = value * shape;
        if (cumulative) return -Math.expm1(-power);
        // A large rate can keep the density representable after the exponential underflows.
        return power < 700 ? shape * Math.exp(-power) : Math.exp(Math.log(shape) - power);
      }
      if (!value) {
        if (cumulative || shape > 1) return 0;
        if (shape < 1) throw new FormulaError('#DIV/0!');
        return finiteMath(1 / scale);
      }
      const ratio = value / scale;
      // Subtract first close to the scale to preserve differences magnified by the shape.
      const logRatio = ratio >= 0.5 && ratio <= 2 ? Math.log1p((value - scale) / scale)
        : ratio >= 2 ** -1022 && Number.isFinite(ratio) ? Math.log(ratio) : Math.log(value) - Math.log(scale);
      const exponent = shape * logRatio, power = Math.exp(exponent);
      if (cumulative) return -Math.expm1(-power);
      return power === Infinity ? 0 : finiteMath(Math.exp(Math.log(shape) - Math.log(value) + exponent - power));
    });
  }

  private confidence(student: boolean): Value {
    const args = this.arguments();
    if (args.length !== 3) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const alpha = finiteMath(this.arithmeticNumber(read(0)));
      const deviation = finiteMath(this.arithmeticNumber(read(1)));
      const size = Math.trunc(excelTruncationInput(finiteMath(this.arithmeticNumber(read(2)))));
      if (!(alpha > 0 && alpha < 1) || deviation <= 0 || size < 1) throw new FormulaError('#NUM!');
      if (student && size === 1) throw new FormulaError('#DIV/0!');
      const critical = student ? studentQuantile(alpha, size - 1, true) : -normalQuantile(alpha / 2);
      return finiteMath((critical / Math.sqrt(size)) * deviation);
    });
  }

  private fisher(inverse: boolean): Value {
    const args = this.arguments();
    if (args.length !== 1 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const value = finiteMath(this.arithmeticNumber(read(0)));
      return finiteMath(inverse ? Math.tanh(value) : Math.atanh(value));
    });
  }

  private probability(): Value {
    const args = this.arguments();
    if (args.length < 3 || args.length > 4 || args.slice(0, 3).some(([start, end]) => start === end)) {
      throw new FormulaError('#VALUE!');
    }
    const [values, probabilities, lower, upper] = args;
    const hasUpper = upper && upper[0] !== upper[1];
    let visit: VisitNumericPairs | undefined;
    return this.liftScalar(hasUpper ? [lower, upper] : [lower], read => {
      const minimum = finiteMath(this.arithmeticNumber(read(0)));
      const maximum = hasUpper ? finiteMath(this.arithmeticNumber(read(1))) : minimum;
      visit ??= this.pairedSamples(values, probabilities, { firstArgumentErrors: true });
      const total = compensatedSum(), selected = compensatedSum();
      let count = 0, invalid = false;
      visit((value, weight, repeats) => {
        invalid ||= weight <= 0 || weight > 1;
        count += repeats;
        const mass = weight * repeats;
        total.add(mass);
        if (value >= minimum && value <= maximum) selected.add(mass);
      });
      if (!count) throw new FormulaError('#N/A');
      if (invalid || Math.abs(total.value - 1) > 8 * Number.EPSILON) throw new FormulaError('#NUM!');
      return Math.min(1, selected.value);
    });
  }

  private zTest(): Value {
    const [sample, ...parameters] = this.arguments();
    if (!parameters.length || parameters.length > 2 || sample[0] === sample[1]) throw new FormulaError('#VALUE!');
    const sigma = parameters[1], supplied = sigma && sigma[0] !== sigma[1];
    let samples: ReturnType<typeof numericSummary> | FormulaError | undefined;
    return this.liftScalar(parameters, read => {
      const target = finiteMath(this.arithmeticNumber(read(0)));
      const deviation = supplied ? finiteMath(this.arithmeticNumber(read(1))) : undefined;
      if (deviation !== undefined && deviation <= 0) throw new FormulaError('#NUM!');
      samples ??= captureError(() => this.numericSampleSummary(sample));
      if (samples instanceof FormulaError) throw samples;
      return normalCdf(samples.zTestScore(target, deviation));
    });
  }

  private numericSampleSummary(span: Argument, deferNullError?: (error: FormulaError) => void): ReturnType<typeof numericSummary> {
    const stats = numericSummary(7);
    const source = this.arrayOperand(span);
    if (isReference(source) || isArray(source) || typeof source === 'number') {
      this.visitStatisticalInput(source, stats.add, deferNullError);
    }
    return stats;
  }

  private chiSquareTest(): number {
    const args = this.arguments();
    if (args.length !== 2 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const actual = asArray(this.arrayArgument(args[0])), expected = asArray(this.arrayArgument(args[1]));
    const { rows, columns } = actual;
    const degrees = rows === 1 || columns === 1 ? rows * columns - 1 : (rows - 1) * (columns - 1);
    const visit = this.pairedArraySamples(actual, expected, { firstArgumentErrors: true, deferNull: true });
    if (!degrees) throw new FormulaError('#N/A');
    let statistic = 0, count = 0, zero = false;
    visit((observed, predicted, weight) => {
      if (!predicted) { zero = true; return; }
      const difference = observed - predicted;
      statistic += difference * (difference / predicted) * weight;
      count += weight;
    });
    if (zero || !count) throw new FormulaError('#DIV/0!');
    if (!(statistic >= 0)) throw new FormulaError('#NUM!');
    return gammaDistribution(statistic, degrees / 2, 2, true, true);
  }

  private independentTestSamples(first: Argument, second: Argument) {
    let nullError: FormulaError | undefined;
    const defer = (error: FormulaError) => { nullError ??= error; };
    const left = this.numericSampleSummary(first, defer), right = this.numericSampleSummary(second, defer);
    if (nullError) throw nullError;
    if (left.count < 2 || right.count < 2) throw new FormulaError('#DIV/0!');
    return [left.sampleMoments(), right.sampleMoments()] as const;
  }

  private fTest(): number {
    const args = this.arguments();
    if (args.length !== 2 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const [left, right] = this.independentTestSamples(args[0], args[1]);
    if (!left.variance || !right.variance) throw new FormulaError('#DIV/0!');
    const logRatio = 2 * Math.LN2 * (Math.log2(left.scale) - Math.log2(right.scale))
      + Math.log(left.variance) - Math.log(right.variance);
    return fTestProbability(logRatio, left.degrees, right.degrees);
  }

  private pairedTStatistic(first: Argument, second: Argument): readonly [number, number] {
    const left = asArray(this.arrayArgument(first)), right = asArray(this.arrayArgument(second));
    const visit = this.pairedArraySamples(left, right, { deferNull: true });
    let stats = numericSummary(7), overflow = false;
    visit((x, y, weight) => {
      const difference = x - y;
      if (Number.isFinite(difference)) stats.add(difference, weight);
      else overflow = true;
    });
    if (overflow) {
      stats = numericSummary(7);
      visit((x, y, weight) => stats.add(x / 2 - y / 2, weight));
    }
    const { degrees, variance, center, mean } = stats.sampleMoments();
    if (degrees < 1 || !variance) throw new FormulaError('#DIV/0!');
    return [Math.abs(center + mean) / Math.sqrt(variance) * Math.sqrt(stats.count), degrees];
  }

  private tTest(): Value {
    const args = this.arguments();
    if (args.length !== 4 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const [first, second, tails, type] = args;
    let paired: ReturnType<FormulaReader['pairedTStatistic']> | FormulaError | undefined;
    let independent: ReturnType<FormulaReader['independentTestSamples']> | FormulaError | undefined;
    return this.liftScalar([tails, type], read => {
      const sides = Math.trunc(number(read(0))), method = Math.trunc(number(read(1)));
      if ((sides !== 1 && sides !== 2) || !(method >= 1 && method <= 3)) throw new FormulaError('#NUM!');
      const tail = sides === 1 ? 'right' : 'two';
      if (method === 1) {
        paired ??= captureError(() => this.pairedTStatistic(first, second));
        if (paired instanceof FormulaError) throw paired;
        return studentDistribution(paired[0], paired[1], tail);
      }
      independent ??= captureError(() => this.independentTestSamples(first, second));
      if (independent instanceof FormulaError) throw independent;
      const [left, right] = independent, unit = Math.max(left.scale, right.scale);
      if (!left.variance && !right.variance) throw new FormulaError('#DIV/0!');
      const a = left.scale / unit, b = right.scale / unit;
      const origin = left.center * left.scale - right.center * right.scale;
      const delta = (Number.isFinite(origin) ? origin / unit : left.center * a - right.center * b) + left.mean * a - right.mean * b;
      const errorUnit = Math.max(left.variance ? left.scale : 0, right.variance ? right.scale : 0);
      const dev1 = left.variance ? Math.sqrt(left.variance) * (left.scale / errorUnit) : 0;
      const dev2 = right.variance ? Math.sqrt(right.variance) * (right.scale / errorUnit) : 0;
      const n1 = left.degrees + 1, n2 = right.degrees + 1;
      let degrees = left.degrees + right.degrees, error: number;
      if (method === 2) {
        error = Math.hypot(dev1 * Math.sqrt(left.degrees / degrees), dev2 * Math.sqrt(right.degrees / degrees))
          * Math.sqrt(1 / n1 + 1 / n2);
      } else {
        const error1 = dev1 / Math.sqrt(n1), error2 = dev2 / Math.sqrt(n2);
        error = Math.hypot(error1, error2);
        degrees = 1 / ((error1 / error) ** 4 / left.degrees + (error2 / error) ** 4 / right.degrees);
      }
      const statistic = Math.abs(delta) / error * (unit / errorUnit);
      if (Number.isFinite(statistic)) return studentDistribution(statistic, degrees, tail);
      const logStatistic = Math.log(Math.abs(delta)) - Math.log(error) + Math.LN2 * (Math.log2(unit) - Math.log2(errorUnit));
      return studentTail(logStatistic, degrees) / (sides === 1 ? 2 : 1);
    });
  }

  private studentDistribution(name: string): Value {
    const args = this.arguments(), distribution = name === 'T.DIST', legacy = name === 'TDIST';
    const inverse = name.includes('INV'), two = name.endsWith('.2T') || name === 'TINV';
    if (args.length !== (distribution || legacy ? 3 : 2)) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const value = finiteMath(this.arithmeticNumber(read(0)));
      const degrees = Math.trunc(excelTruncationInput(finiteMath(this.arithmeticNumber(read(1)))));
      const cumulative = distribution && logical(read(2));
      const tails = legacy ? Math.trunc(excelTruncationInput(finiteMath(this.arithmeticNumber(read(2))))) : two ? 2 : 1;
      if (distribution && !cumulative && degrees === 0) throw new FormulaError('#DIV/0!');
      if (degrees < 1 || (legacy && tails !== 1 && tails !== 2)) throw new FormulaError('#NUM!');
      if (inverse) {
        if (value <= 0 || (two ? value > 1 : value >= 1)) throw new FormulaError('#NUM!');
        return finiteMath(studentQuantile(value, degrees, two));
      }
      if ((two || legacy) && value < 0) throw new FormulaError('#NUM!');
      return studentDistribution(value, degrees, distribution ? cumulative ? 'left' : 'density' : tails === 2 ? 'two' : 'right');
    });
  }

  private fDistribution(name: string): Value {
    const args = this.arguments(), distribution = name === 'F.DIST';
    const inverse = name.includes('INV'), upper = name.endsWith('.RT') || !name.startsWith('F.');
    if (args.length !== (distribution ? 4 : 3)) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const value = finiteMath(this.arithmeticNumber(read(0)));
      const numerator = Math.trunc(excelTruncationInput(finiteMath(this.arithmeticNumber(read(1)))));
      const denominator = Math.trunc(excelTruncationInput(finiteMath(this.arithmeticNumber(read(2)))));
      const cumulative = !distribution || logical(read(3));
      if (numerator < 1 || denominator < 1 || numerator >= 1e10 || denominator >= 1e10 || value < 0) throw new FormulaError('#NUM!');
      if (inverse) {
        if (upper ? value <= 0 || value > 1 : value >= 1) throw new FormulaError('#NUM!');
        return finiteMath(fQuantile(value, numerator, denominator, upper));
      }
      if (!cumulative && value === 0 && numerator === 1) throw new FormulaError('#DIV/0!');
      return finiteMath(fDistribution(value, numerator, denominator, cumulative, upper));
    });
  }

  private discreteDistribution(name: string): Value {
    const args = this.arguments();
    const poisson = name.startsWith('POISSON'), negative = name.startsWith('NEG');
    const inverse = name === 'BINOM.INV' || name === 'CRITBINOM', range = name === 'BINOM.DIST.RANGE';
    const hasCumulative = !inverse && !range && name !== 'NEGBINOMDIST';
    const arity = poisson || !hasCumulative ? 3 : 4;
    if (args.length !== arity && !(range && args.length === 4)) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const numeric = (index: number) => finiteMath(this.arithmeticNumber(read(index)));
      const count = (index: number) => Math.trunc(excelTruncationInput(numeric(index)));
      const first = count(0), second = poisson || range || inverse ? numeric(1) : count(1);
      const probability = poisson || range || inverse ? second : numeric(2);
      const cumulative = hasCumulative && logical(read(poisson ? 2 : 3));
      const criterion = inverse ? numeric(2) : 0;
      const start = range ? count(2) : 0, end = range && args.length === 4 ? count(3) : start;
      if (first < 0 || second < 0 || (!poisson && probability > 1)) throw new FormulaError('#NUM!');
      if (poisson) return gammaDistribution(second, first + 1, 1, cumulative, true);
      if (probability < 0 || !Number.isSafeInteger(first)) throw new FormulaError('#NUM!');
      if (negative || inverse) {
        if (!(probability > 0 && probability < 1)) throw new FormulaError('#NUM!');
        if (inverse) {
          if (!(criterion > 0 && criterion < 1)) throw new FormulaError('#NUM!');
          return binomialInverse(first, probability, criterion);
        }
        if (second < 1 || !Number.isSafeInteger(second)) throw new FormulaError('#NUM!');
        return finiteMath(negativeBinomialDistribution(first, second, probability, cumulative));
      }
      if (range) {
        if (start < 0 || end < start || end > first) throw new FormulaError('#NUM!');
        return binomialRange(start, end, first, probability);
      }
      if (first > second || !Number.isSafeInteger(second)) throw new FormulaError('#NUM!');
      return finiteMath(binomialDistribution(first, second, probability, cumulative));
    });
  }

  private hypergeometric(modern: boolean): Value {
    const args = this.arguments();
    if (args.length !== (modern ? 5 : 4)) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const count = (index: number) => Math.trunc(excelTruncationInput(finiteMath(this.arithmeticNumber(read(index)))));
      const k = count(0), draws = count(1), successes = count(2), population = count(3);
      const cumulative = modern && logical(read(4));
      if (![k, draws, successes, population].every(value => Number.isSafeInteger(value) && value >= 0) ||
          draws > population || successes > population) throw new FormulaError('#NUM!');
      const result = hypergeometricDistribution(k, draws, successes, population, cumulative, this.remainingAccumulation);
      this.remainingAccumulation -= result.steps;
      return result.probability;
    });
  }

  private radixConversion(encode: boolean): Value {
    const args = this.arguments();
    if (args.length < 2 || args.length > (encode ? 3 : 2) ||
        args.slice(0, 2).some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const input = read(0);
      const value = encode ? Math.trunc(number(input)) : 0;
      const radix = Math.trunc(number(read(1)));
      if (!(radix >= 2 && radix <= 36)) throw new FormulaError('#NUM!');
      if (!encode) {
        const digits = text(input);
        if (digits.length > 255) throw new FormulaError('#VALUE!');
        return readRadixDigits(digits, radix);
      }
      const places = args.length === 3 ? Math.trunc(number(read(2))) : 0;
      if (!(value >= 0 && value < 2 ** 53 && places >= 0 && places <= 255)) throw new FormulaError('#NUM!');
      return value.toString(radix).toUpperCase().padStart(places, '0');
    });
  }

  private legacyRadixConversion(source: number, target: number): Value {
    const args = this.arguments();
    if (!args.length || args.length > (target === 10 ? 1 : 2) || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    const padded = args.length === 2 && args[1][0] !== args[1][1];
    return this.liftAnalysisToolPak(args, read => {
      const input = read(0);
      if (typeof input === 'boolean') throw new FormulaError('#VALUE!');
      let value: number;
      if (source === 10) value = Math.trunc(finiteMath(number(input)));
      else {
        const digits = text(input);
        if (digits.length > 10) throw new FormulaError('#NUM!');
        value = readRadixDigits(digits, source);
        const modulus = source ** 10;
        if (value >= modulus / 2) value -= modulus;
      }
      if (target === 10) return value;
      const modulus = target ** 10;
      if (value < -modulus / 2 || value >= modulus / 2) throw new FormulaError('#NUM!');
      const places = padded ? Math.trunc(number(read(1))) : 10;
      if (!(places >= 1 && places <= 10)) throw new FormulaError('#NUM!');
      if (value < 0) return (value + modulus).toString(target).toUpperCase();
      const result = value.toString(target).toUpperCase();
      if (result.length > places) throw new FormulaError('#NUM!');
      return padded ? result.padStart(places, '0') : result;
    });
  }

  private bitOperation(name: string): Value {
    const args = this.arguments();
    if (args.length !== 2 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const shift = name.endsWith('SHIFT');
    return this.liftScalar(args, read => {
      const left = number(read(0)), right = number(read(1));
      if (!Number.isInteger(left) || left < 0 || left >= bitValueLimit) throw new FormulaError('#NUM!');
      if (shift) {
        const offset = Math.trunc(right);
        if (Math.abs(offset) > 53) throw new FormulaError('#NUM!');
        const value = Math.floor(left * 2 ** (name === 'BITLSHIFT' ? offset : -offset));
        if (value >= bitValueLimit) throw new FormulaError('#NUM!');
        return value;
      }
      if (!Number.isInteger(right) || right < 0 || right >= bitValueLimit) throw new FormulaError('#NUM!');
      // Excel accepts 48-bit inputs. JavaScript number bitwise operators keep only 32 bits.
      const a = BigInt(left), b = BigInt(right);
      return Number(name === 'BITAND' ? a & b : name === 'BITOR' ? a | b : a ^ b);
    });
  }

  private complexMath(name: string): Value {
    const args = this.arguments();
    const construct = name === 'COMPLEX', count = complexUnaryNames.has(name) ? 1 : 2;
    if (args.length < count || args.length > count + Number(construct)
        || args.slice(0, count).some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const numeric = (value: Scalar) => {
      if (typeof value === 'boolean') throw new FormulaError('#VALUE!');
      return finiteMath(number(value));
    };
    return this.scalarFunctionArguments(args, read => {
      if (construct) {
        const real = numeric(read(0)), imaginary = numeric(read(1));
        const unit = args[2] && args[2][0] !== args[2][1] ? read(2) : 'i';
        if (unit !== 'i' && unit !== 'j') throw new FormulaError('#VALUE!');
        return formatComplex(real, imaginary, unit);
      }
      const input = parseComplex(read(0));
      if (name === 'IMPOWER') return complexPower(input, numeric(read(1)));
      if (name === 'IMDIV' || name === 'IMSUB') return complexPair(name, input, parseComplex(read(1)));
      return complexUnary(name, input);
    }, true);
  }

  private complexAggregate(product: boolean): string {
    const args = this.arguments();
    if (args.length > 255 || (args.length === 1 && args[0][0] === args[0][1])) throw new FormulaError('#VALUE!');
    let real = product ? 1 : 0, imaginary = 0, unit: ComplexNumber['unit'];
    const add = (value: RangeValue, weight = 1) => {
      if (value instanceof FormulaError) throw value;
      const input = parseComplex(value);
      unit = mergeComplexUnits(unit, input.unit, '#VALUE!');
      if (product) {
        const [x, y] = weight === 1 ? [input.real, input.imaginary] : complexProductPower(input.real, input.imaginary, weight);
        [real, imaginary] = multiplyComplex(real, imaginary, x, y);
      } else {
        real += input.real * weight;
        imaginary += input.imaginary * weight;
      }
    };
    const addRange = (value: RangeValue, weight: number) => { if (value !== null) add(value, weight); };
    for (const span of args) {
      const operand = span[0] === span[1] ? null : this.arrayOperand(span);
      if (isArray(operand)) visitFormulaArray(operand, addRange);
      else if (isReference(operand)) {
        if (operand.isRange) for (const area of operand.areas) this.visitReferenceValues(area, addRange);
        else add(this.intersectReference(operand));
      } else add(scalar(operand));
    }
    return formatComplex(real, imaginary, unit);
  }

  private arrangementCount(name: 'COMBIN' | 'COMBINA' | 'PERMUT' | 'PERMUTATIONA'): Value {
    const args = this.arguments();
    if (args.length !== 2 || (name === 'PERMUT' && args.some(([start, end]) => start === end))) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const population = Math.trunc(finiteMath(number(read(0))));
      const count = Math.trunc(finiteMath(number(read(1))));
      if (population < 0 || count < 0) throw new FormulaError('#NUM!');
      if (name === 'PERMUTATIONA') return finiteMath(population ** count);
      if (count > population || (name === 'PERMUT' && !population)) throw new FormulaError('#NUM!');
      if (name === 'PERMUT') return fallingProduct(population, count);
      const repeated = name === 'COMBINA';
      if (!count) return repeated && !population ? 0 : 1;
      const chosen = BigInt(count);
      const other = BigInt(population) - (repeated ? 1n : chosen);
      return Number(binomialCoefficient(chosen, other));
    });
  }

  private numericTest(atLeast: boolean): Value {
    const args = this.arguments();
    if (!args.length || args.length > 2 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    return this.scalarFunctionArguments(args, read => {
      const numeric = (index: number) => {
        const value = read(index);
        if (typeof value === 'boolean') throw new FormulaError('#VALUE!');
        return finiteMath(this.arithmeticNumber(value));
      };
      const left = numeric(0), right = args.length === 2 ? numeric(1) : 0;
      return Number(atLeast ? left >= right : left === right);
    }, true);
  }

  private logOrPower(log: boolean): Value {
    const args = this.arguments();
    const [start, end] = args[1] ?? [];
    if (args[0][0] === args[0][1] || args.length > 2 || (!log && start === end)) throw new FormulaError('#VALUE!');
    return this.liftScalar(args, read => {
      const value = number(read(0));
      const base = log && start === end ? 10 : number(read(1));
      if (!log) return excelPower(value, base);
      if (!(finiteMath(value) > 0) || !(finiteMath(base) > 0)) throw new FormulaError('#NUM!');
      if (base === 1) throw new FormulaError('#DIV/0!');
      return base === 10 ? Math.log10(value) : Math.log(value) / Math.log(base);
    });
  }

  private textPosition(name: string): Value {
    const args = this.arguments();
    const bytes = name.endsWith('B');
    const doubleByte = bytes ? formulaDoubleByteCharacters() : undefined;
    if (bytes) name = name.slice(0, -1);
    const search = name === 'SEARCH' || name === 'FIND', required = search ? 2 : 1;
    if (args.length < required || args.length > required + 1 || args.slice(0, required).some(([start, end]) => start === end)) {
      throw new FormulaError('#VALUE!');
    }
    return this.liftScalar(args, read => {
      const first = text(read(0));
      const input = search ? text(read(1)) : first;
      const amount = args.length > required ? number(read(required)) : 1;
      if (!Number.isFinite(amount) || amount < 0) throw new FormulaError('#VALUE!');
      const count = Math.trunc(amount), codePoints = !bytes && this.textCodePoints && surrogatePair.test(input);
      if (name === 'LEFT') return doubleByte ? sliceFormulaBytes(input, doubleByte, 0, count)
        : input.slice(0, codePoints ? codePointOffset(input, count) : count);
      const length = doubleByte ? formulaByteLength(input, doubleByte) : codePoints ? codePointCount(input) : input.length;
      if (name === 'RIGHT') {
        const start = Math.max(0, length - count);
        return doubleByte ? sliceFormulaBytes(input, doubleByte, start) : input.slice(codePoints ? codePointOffset(input, start) : start);
      }
      const offset = count - 1;
      if (offset < 0 || offset >= length + Number(name === 'FIND')) throw new FormulaError('#VALUE!');
      const suffix = doubleByte ? sliceFormulaBytes(input, doubleByte, offset) : input.slice(codePoints ? codePointOffset(input, offset) : offset);
      const match = name === 'FIND' ? suffix.indexOf(first) : wildcardSearch(first, suffix, codePoints);
      if (match < 0) throw new FormulaError('#VALUE!');
      return count + (doubleByte ? formulaByteLength(suffix, doubleByte, match) : codePoints ? codePointCount(suffix, match) : match);
    }, 1);
  }

  private editText(name: string, required: number): Value {
    const args = this.arguments();
    if (args.length !== required || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const bytes = name === 'MIDB' || name === 'REPLACEB';
    const doubleByte = bytes ? formulaDoubleByteCharacters() : undefined;
    if (bytes) name = name.slice(0, -1);
    const evaluate = (read: (index: number) => Scalar) => {
      const input = text(read(0));
      if (required === 1) {
        let result: string;
        if (name === 'LOWER') result = input.toLowerCase();
        else if (name === 'UPPER') result = input.toUpperCase();
        else result = convertJapaneseTextWidth(input, name !== 'ASC');
        checkTextLength(result.length);
        return result;
      }
      const position = number(read(1));
      if (!Number.isFinite(position) || position < (name === 'REPT' ? 0 : 1)) throw new FormulaError('#VALUE!');
      if (name === 'REPT') {
        const repeats = Math.trunc(position);
        checkTextLength(input.length * repeats);
        return input ? input.repeat(repeats) : '';
      }
      const count = number(read(2));
      if (!Number.isFinite(count) || count < 0) throw new FormulaError('#VALUE!');
      const first = Math.trunc(position) - 1, characters = Math.trunc(count);
      if (doubleByte) {
        const end = first + characters;
        if (name === 'MID') return sliceFormulaBytes(input, doubleByte, first, end);
        const result = sliceFormulaBytes(input, doubleByte, 0, first) + text(read(3)) + sliceFormulaBytes(input, doubleByte, end);
        checkTextLength(result.length);
        return result;
      }
      const codePoints = !bytes && this.textCodePoints && surrogatePair.test(input);
      const start = codePoints ? codePointOffset(input, first) : Math.min(first, input.length);
      const end = codePoints ? codePointOffset(input, characters, start) : Math.min(start + characters, input.length);
      if (name === 'MID') return input.slice(start, end);
      const replacement = text(read(3));
      checkTextLength(input.length - (end - start) + replacement.length);
      return input.slice(0, start) + replacement + input.slice(end);
    };
    return this.arrayContext || args.some(([start]) => this.tokens[start] === '{') ? this.liftScalar(args, evaluate)
      : elementwise(args.map(span => this.argument(span, () => this.expression())), evaluate);
  }

  private formulaText(): string {
    const args = this.arguments();
    if (args.length !== 1) throw new FormulaError('#VALUE!');
    const area = this.argument(args[0], () => {
      const operand = this.referenceArgument(true);
      if (!operand || !isReference(operand)) throw new FormulaError('#VALUE!');
      return operand.areas[0];
    });
    const formula = this.readFormula?.(area);
    if (!formula || formula.length > MAX_FORMULA_LENGTH) throw new FormulaError('#N/A');
    return formula.startsWith('=') ? formula : '=' + formula;
  }

  static displayText(source: string, legacy: boolean): string {
    if (!/_(?:xlfn|xlws|xlpm)\./i.test(source) && !(legacy && /[:#]/.test(source))) return source;
    const positions: number[] = [];
    let tokens: FormulaTokens;
    try { tokens = tokenizeFormula(source, positions); }
    catch { return source; }

    const groups = new Map<number, number>();
    const replacements = new Map<number, string>();
    const stack: { open: number; comma: boolean; operator: boolean }[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token === '(' || token === '{') {
        stack.push({ open: i, comma: false, operator: false });
        continue;
      }
      const group = stack.at(-1);
      if (token === ')' || token === '}') {
        if (!group || tokens[group.open] !== (token === ')' ? '(' : '{')) return source;
        stack.pop();
        groups.set(group.open, i);
        if (token !== ')') continue;
        const name = tokens[group.open - 1] ?? '';
        const displayName = name.replace(savedFunctionPrefix, '');
        if (displayName === name) continue;
        const upper = displayName.toUpperCase();
        if (upper === 'ANCHORARRAY' || upper === 'SINGLE') {
          if (group.comma || i === group.open + 1) continue;
          replacements.set(group.open - 1, upper === 'SINGLE' ? '@' : '');
          replacements.set(group.open, upper === 'SINGLE' && group.operator ? '(' : '');
          replacements.set(i, upper === 'ANCHORARRAY' ? '#' : group.operator ? ')' : '');
        } else replacements.set(group.open - 1, displayName);
      } else if (group) {
        if (token === ',') group.comma = true;
        if (/^(?:\*|\/|\^|&|%|=|<>|<=?|>=?)$/.test(token) ||
          ((token === '+' || token === '-') && !['(', '+', '-'].includes(tokens[i - 1]))) group.operator = true;
      }
      const next = tokens[i + 1];
      if (savedParameterPrefix.test(token) && tokens[i - 1] !== '!' && next !== '!' && !next?.startsWith('[')) {
        replacements.set(i, token.replace(savedParameterPrefix, ''));
      }
    }
    if (stack.length) return source;

    const intersections = legacy ? new FormulaReader(tokens, () => null, () => {}).displayIntersections(groups) : undefined;
    if (!replacements.size && !intersections?.size) return source;
    const fragments: string[] = [];
    let offset = 0;
    for (let i = 0; i < tokens.length; i++) {
      const replacement = replacements.get(i), intersection = intersections?.has(i);
      if (replacement === undefined && !intersection) continue;
      fragments.push(source.slice(offset, positions[i]), intersection ? '@' : '', replacement ?? tokens[i]);
      offset = positions[i] + tokens[i].length;
    }
    fragments.push(source.slice(offset));
    return fragments.join('');
  }

  private displayIntersections(groups: Map<number, number>): Set<number> {
    const intersections = new Set<number>();
    let explicit = false;
    for (let i = 0; i < this.end; i++) {
      const token = this.tokens[i];
      if (token === '@') { explicit = true; continue; }
      if (explicit && (token === '+' || token === '-')) continue;
      const close = groups.get(token === '{' ? i : i + 1);
      const call = formulaName.test(token) && !anchorArrayName.test(token) &&
        !(cellRef.test(token) && this.tokens.spaces?.has(i + 1));
      if (close !== undefined && (token === '{' || call)) {
        if (!explicit && displayArrayFunctions.has(token.replace(savedFunctionPrefix, '').toUpperCase())) intersections.add(i);
        i = close;
      } else {
        let ref: ParsedReference | undefined;
        try { ref = this.referenceAt(i); }
        catch { return new Set(); }
        if (ref) {
          const area = 'areas' in ref.target ? ref.target.areas[0] : undefined;
          if (!explicit && (ref.spill || (area && (area.firstRow !== area.lastRow || area.firstColumn !== area.lastColumn)))) {
            intersections.add(i);
          }
          i = ref.end - 1;
        }
      }
      explicit = false;
    }
    return intersections;
  }

  private isFormula(): boolean | FormulaArray {
    const args = this.arguments();
    if (args.length !== 1) throw new FormulaError('#VALUE!');
    const area = this.argument(args[0], () => this.referenceRange(true));
    const { rows, columns } = lookupShape(area);
    const hasFormula = (cell: Reference) => Boolean(this.readFormula?.(cell, true));
    if (!this.arrayContext || (rows === 1 && columns === 1)) return hasFormula(this.implicitReferenceCell(area));
    return {
      rows, columns, dense: true, occupied: [],
      read: position => position === undefined ? null : hasFormula(atOffset(area, Math.floor(position / columns), position % columns))
    };
  }

  private arrayReference(operand: ReferenceValue): FormulaArray {
    const array = operand.areas.length === 1 ? this.arrayFromRange?.(operand.areas[0]) : undefined;
    if (!array) throw new FormulaError('#VALUE!');
    return operand.zeroForBlanks ? mapFormulaArray(array, blankToZero) : array;
  }

  private arrayConstant(): FormulaArray {
    const values: RangeValue[] = [];
    const columns = this.visitArrayConstant(value => values.push(value));
    return {
      rows: values.length / columns, columns,
      read: position => {
        if (position === undefined) return null;
        const value = values[position];
        if (value instanceof FormulaError) throw value;
        return value;
      },
      occupied: [function* () { for (let i = 0; i < values.length; i++) yield i; }]
    };
  }

  private sumProduct(): number {
    const args = this.arguments();
    if (args.length > 255) throw new FormulaError('#VALUE!');
    const previous = this.arrayContext;
    this.arrayContext = true;
    let values: Value[];
    try { values = args.map(span => this.argument(span, () => this.expression())); }
    finally { this.arrayContext = previous; }

    const arrays = values.filter(isArray);
    const rows = arrays[0]?.rows ?? 1, columns = arrays[0]?.columns ?? 1;
    if (values.some(value => (isArray(value) ? value.rows !== rows || value.columns !== columns : rows * columns !== 1))) {
      // Excel can report an input error before the dimension error.
      for (const array of arrays) {
        if (array.dense && array.rows * array.columns > MAX_DENSE_ARRAY_SCAN) array.read(0);
        else visitFormulaArray(array, value => {
          if (value instanceof FormulaError) throw value;
        });
      }
      throw new FormulaError('#VALUE!');
    }
    const product = (position?: number) => {
      let result = 1;
      for (const value of values) {
        const factor = isArray(value) ? value.read(position) : scalar(value);
        result *= typeof factor === 'number' ? factor : 0;
      }
      if (!Number.isFinite(result)) throw new FormulaError('#NUM!');
      return result;
    };
    if (!arrays.length) return product(0);
    let sum = 0, next = 0;
    let blankProduct: number | undefined;
    const addBlank = (count: number) => {
      // Every unstored position in the gap has the same inputs.
      if (count) sum += count * (blankProduct ??= product());
    };
    const positions = arrays.some(array => array.dense) ? generatedArrayPositions(rows * columns)
      : mergeOccupiedPositions(arrays.flatMap(array => array.occupied));
    for (const position of positions) {
      addBlank(position - next);
      sum += product(position);
      next = position + 1;
    }
    addBlank(rows * columns - next);
    if (!Number.isFinite(sum)) throw new FormulaError('#NUM!');
    return sum;
  }

  private cellInformation(): Value {
    const args = this.arguments();
    if (args.length > 2 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    const information = this.argument(args[0], () => text(scalar(this.expression()))).toLowerCase();
    if (!args[1] || args[1][0] === args[1][1]) throw new Error('CELL requires an explicit reference in preview.');
    if (!cellInformationNames.has(information)) throw new Error('Unsupported CELL information type.');
    const reference = this.argument(args[1], () => this.referenceRange(true));
    const { firstRow, firstColumn, sheet } = reference;
    if (information === 'width') {
      const values = this.readColumnWidth?.(reference) ?? [8, true];
      if (!this.arrayContext) return values[0];
      return { rows: 1, columns: 2, dense: true, occupied: [], read: index => index === undefined ? null : values[index] ?? null };
    }
    if (information === 'row') return firstRow;
    if (information === 'col') return firstColumn;
    if (information === 'contents') return this.readCell(atOffset(reference, 0, 0)) ?? 0;
    if (information === 'type') return this.readCellMetadata?.(reference, 'type') ?? 'b';
    if (information === 'prefix') return this.readCellMetadata?.(reference, 'prefix') ?? '';
    if (information === 'protect') return this.readCellMetadata?.(reference, 'protect') ?? 1;
    if (information === 'format' || information === 'color' || information === 'parentheses') {
      return cellNumberFormatInformation(this.readCellMetadata?.(reference, 'format'), information);
    }
    const address = '$' + columnIndexToName(firstColumn) + '$' + firstRow;
    if (!sheet || (this.resolveSheetName && this.resolveSheetName(sheet) === this.resolveSheetName(undefined))) return address;
    return qualifyFormulaAddress(sheet, address);
  }

  private hyperlinkArguments(): Argument[] {
    const args = this.arguments();
    if (args.length > 2 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    return args;
  }

  private hyperlinkText(value: Scalar): string {
    const target = text(value);
    checkTextLength(target.length);
    return target;
  }

  private hyperlink(): Value {
    const args = this.hyperlinkArguments();
    const hasLabel = args[1] && args[1][0] !== args[1][1];
    return this.scalarFunctionArguments(args, read => {
      const target = this.hyperlinkText(read(0));
      return hasLabel ? read(1) ?? 0 : target;
    });
  }

  private address(): Value {
    const args = this.arguments();
    const present = (index: number) => args[index] && args[index][0] !== args[index][1];
    if (args.length > 5 || !present(0) || !present(1)) throw new FormulaError('#VALUE!');
    const format = (read: (index: number) => Scalar) => {
      const row = Math.trunc(number(read(0))), column = Math.trunc(number(read(1)));
      const mode = present(2) ? Math.trunc(number(read(2))) : 1;
      if (!(row >= 1 && row <= MAX_ROW && column >= 1 && column <= MAX_COLUMN && mode >= 1 && mode <= 4)) {
        throw new FormulaError('#VALUE!');
      }
      const a1 = !present(3) || logical(read(3));
      const rowFixed = mode <= 2, columnFixed = mode % 2 === 1;
      const address = a1 ? (columnFixed ? '$' : '') + columnIndexToName(column) + (rowFixed ? '$' : '') + row
        : 'R' + (rowFixed ? row : '[' + row + ']') + 'C' + (columnFixed ? column : '[' + column + ']');
      const result = present(4) ? qualifyFormulaAddress(text(read(4)), address) : address;
      checkTextLength(result.length);
      return result;
    };
    return this.arrayContext ? this.liftScalar(args, format) : format(index => this.argument(args[index], () => scalar(this.expression())));
  }

  private offset(): ReferenceValue {
    const args = this.arguments();
    if (args.length < 3 || args.length > 5) throw new FormulaError('#VALUE!');
    const base = this.argument(args[0], () => this.referenceRange(true));
    const integer = (index: number, fallback: number) => {
      const span = args[index];
      return span && span[0] !== span[1] ? this.argument(span, () => Math.trunc(number(this.expression()))) : fallback;
    };
    const row = base.firstRow + integer(1, 0), column = base.firstColumn + integer(2, 0);
    const height = integer(3, base.lastRow - base.firstRow + 1), width = integer(4, base.lastColumn - base.firstColumn + 1);
    const lastRow = row + height - Math.sign(height), lastColumn = column + width - Math.sign(width);
    const firstRow = Math.min(row, lastRow), firstColumn = Math.min(column, lastColumn);
    const bottom = Math.max(row, lastRow), right = Math.max(column, lastColumn);
    if (!height || !width || !(firstRow >= 1 && bottom <= MAX_ROW && firstColumn >= 1 && right <= MAX_COLUMN)) {
      throw new FormulaError('#REF!');
    }
    return { areas: [{ sheet: base.sheet, firstRow, lastRow: bottom, firstColumn, lastColumn: right }],
      isRange: firstRow !== bottom || firstColumn !== right };
  }

  private indirect(): ReferenceValue | FormulaArray {
    const args = this.arguments();
    if (args.length < 1 || args.length > 2) throw new FormulaError('#VALUE!');
    const mode = args[1] && args[1][0] !== args[1][1] ? args[1] : undefined;
    if (!this.arrayContext) return this.indirectAddress(this.argument(args[0], () => scalar(this.expression())),
      () => mode ? this.argument(mode, () => scalar(this.expression())) : true);
    const input = (span: Argument) => {
      const value = captureError(() => this.arrayArgument(span));
      return value instanceof FormulaError ? asArray(value) : value;
    };
    const address = input(args[0]), style = mode ? input(mode) : true;
    if (![address, style].some(value => isArray(value) && value.rows * value.columns > 1)) {
      return this.indirectAddress(scalar(address), () => scalar(style));
    }
    const map: MapReferences = (evaluate, input = null) => elementwise([address, style, input], read =>
      evaluate(this.indirectAddress(read(0), () => read(1)), read(2))) as FormulaArray;
    const result = map(reference => this.readCell(reference.implicitCell ?? this.singleRange(reference)) ?? 0);
    referenceArrays.set(result, map);
    return result;
  }

  private indirectAddress(address: Scalar, mode: () => Scalar): ReferenceValue {
    const value = text(address).trim();
    if (value.startsWith('=') || value.length > MAX_FORMULA_LENGTH) throw new FormulaError('#REF!');
    const a1 = logical(mode());
    const translated = a1 ? undefined : r1c1ToA1(value, this.position);
    let reader: FormulaReader, ref: ReturnType<FormulaReader['referenceAt']>;
    try {
      reader = new FormulaReader(translated ?? value, this.readCell, this.visitCells, this.lookupName,
        undefined, this.resolveSheetName, this.date1904, this.readClock, this.readFormula, this.lookupTable, this.position,
        this.arrayFromRange, this.readSpillRange);
      ref = reader.referenceAt(0, false);
    } catch {
      throw new FormulaError('#REF!');
    }
    if (!ref || ref.end !== reader.end || (!a1 && !translated && 'areas' in ref.target)) throw new FormulaError('#REF!');
    const operand = reader.referenceValue(ref, true);
    if (!isReference(operand)) throw new FormulaError('#REF!');
    return operand;
  }

  private singleValue(value: FormulaOperand | undefined): Value {
    if (value !== undefined && isReference(value)) return this.intersectReference(value);
    return isArray(value) ? value.read(0) : value;
  }

  private intersectReference(operand: ReferenceValue, error = '#VALUE!'): Scalar {
    if (operand.areas.length !== 1) throw new FormulaError('#VALUE!');
    const value = this.readCell(operand.implicitCell ?? this.implicitReferenceCell(operand.areas[0], error));
    return operand.zeroForBlanks ? value ?? 0 : value;
  }

  private implicitReferenceCell(area: Reference, error = '#VALUE!'): Reference {
    const row = area.firstRow === area.lastRow ? area.firstRow : this.position?.row;
    const column = area.firstColumn === area.lastColumn ? area.firstColumn : this.position?.column;
    if (row === undefined || column === undefined || row < area.firstRow || row > area.lastRow
      || column < area.firstColumn || column > area.lastColumn) throw new FormulaError(error);
    return atOffset(area, row - area.firstRow, column - area.firstColumn);
  }

  private subtotal(): number {
    const [functionNumber, ...args] = this.arguments();
    if (!args.length) throw new FormulaError('#VALUE!');
    const rawMode = this.argument(functionNumber, () => Math.trunc(number(this.expression())));
    const skipHidden = rawMode >= 101, mode = skipHidden ? rawMode - 100 : rawMode;
    if (!Number.isFinite(mode) || mode < 1 || mode > 11) throw new FormulaError('#VALUE!');
    const stats = numericSummary(mode);
    const filter: AggregateRangeFilter = { skipHidden, skipFiltered: true, skipNested: 'subtotal' };
    for (const span of args) this.argument(span, () => {
      const operand = this.referenceArgument(true);
      if (operand === null) return;
      if (operand === undefined || !isReference(operand)) throw new FormulaError('#VALUE!');
      for (const area of operand.areas) this.visitCells(area, value => stats.add(value), undefined, false, filter);
    });
    return stats.result();
  }

  private aggregateByNumber(): number {
    const [functionNumber, options, ...args] = this.arguments();
    if (!args.length || args.length > 253) throw new FormulaError('#VALUE!');
    const readNumber = (span: Argument) => this.argument(span, () => number(this.expression()));
    const mode = Math.trunc(readNumber(functionNumber));
    const flags = options[0] === options[1] ? 0 : Math.trunc(readNumber(options));
    if (!(mode >= 1 && mode <= 19 && flags >= 0 && flags <= 7) || (mode >= 14 && args.length !== 2)) {
      throw new FormulaError('#VALUE!');
    }
    const ignoreErrors = Boolean(flags & 2);
    const filter: AggregateRangeFilter = { skipHidden: Boolean(flags & 1), skipNested: flags < 4 ? 'both' : undefined };
    const parameter = mode >= 14 ? readNumber(args.pop()!) : undefined;
    const stats = numericSummary(mode, ignoreErrors);
    for (const span of args) this.argument(span, () => {
      let operand: FormulaOperand | undefined;
      try { operand = this.referenceArgument(true); }
      catch (error) {
        if (!(error instanceof FormulaError)) throw error;
        this.index = span[1];
        stats.add(error);
        return;
      }
      if (operand !== undefined && isReference(operand)) {
        for (const area of operand.areas) {
          if (filter.skipHidden || filter.skipNested) this.visitCells(area, value => stats.add(value), undefined, false, filter);
          else this.visitReferenceValues(area, stats.add);
        }
        return;
      }
      const addScalar = (value: RangeValue) => {
        if (mode === 3 || value === null || value instanceof FormulaError || mode >= 14) stats.add(value);
        else if (mode !== 2 || typeof value !== 'string' || numericText(value)) stats.add(captureError(() => number(value)));
      };
      if (operand !== undefined) {
        if (isArray(operand)) visitFormulaArray(operand, stats.add);
        else addScalar(scalar(operand));
        return;
      }
      // Visibility and nested-function checks require direct cell references.
      const previous = this.arrayContext;
      this.arrayContext = true;
      let value: Value;
      try { value = this.expression(); }
      catch (error) {
        if (!(error instanceof FormulaError)) throw error;
        this.index = span[1];
        stats.add(error);
        return;
      } finally { this.arrayContext = previous; }
      if (!isArray(value)) { addScalar(scalar(value)); return; }
      visitFormulaArray(value, stats.add);
    });
    const result = stats.result(parameter);
    if (!Number.isFinite(result)) throw new FormulaError('#NUM!');
    return result;
  }

  private orderStatistic(mode: number): Value {
    const args = this.arguments();
    if (args.length !== 2 || args.some(([first, last]) => first === last)) throw new FormulaError('#VALUE!');
    const input = asArray(this.arrayArgument(args[0]));
    let sample: ReturnType<typeof numericSummary> | FormulaError | undefined;
    return this.liftScalar([args[1]], read => {
      const parameter = this.arithmeticNumber(read(0));
      sample ??= captureError(() => {
        const stats = numericSummary(mode);
        visitFormulaArray(input, stats.add);
        return stats;
      });
      if (sample instanceof FormulaError) throw sample;
      // LARGE rounds fractional positions up once they reach the first valid rank.
      return sample.result(mode === 14 && parameter >= 1 ? Math.ceil(parameter) : parameter);
    });
  }

  private trimmedMean(): Value {
    const args = this.arguments();
    if (args.length !== 2 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    const input = asArray(this.arrayArgument(args[0]));
    const stats = numericSummary(12);
    visitFormulaArray(input, stats.add);
    const means = new Map<number, number>();
    return this.liftScalar([args[1]], read => {
      const value = read(0);
      const fraction = (typeof value === 'string' ? readNumberText(value, false) : undefined) ?? this.arithmeticNumber(value);
      if (!(fraction >= 0 && fraction < 1)) throw new FormulaError('#NUM!');
      if (!stats.count) throw new FormulaError('#DIV/0!');
      const trim = Math.min(Math.floor(excelTruncationInput(fraction * stats.count / 2)), Math.floor((stats.count - 1) / 2));
      let result = means.get(trim);
      if (result === undefined) {
        result = stats.trimmedMean(trim);
        means.set(trim, result);
      }
      return result;
    });
  }

  private mode(multiple: boolean): number | FormulaArray {
    const args = this.arguments();
    if (!args.length || args.length > 255 || args.some(([first, last]) => first === last)) throw new FormulaError('#VALUE!');
    const sample = modeFrequencies();
    const add = (value: RangeValue, weight: number) => {
      if (value instanceof FormulaError) throw value;
      if (typeof value !== 'number') return;
      sample.add(finiteMath(value), weight);
    };
    const visitArray = (input: FormulaArray) =>
      visitFormulaArray(input.rows > 1 && input.columns > 1 ? transposeArray(input, false) : input, add);
    for (const span of args) {
      const input = this.arrayOperand(span);
      if (isReference(input)) {
        for (const area of input.areas) {
          const array = area.firstRow !== area.lastRow && area.firstColumn !== area.lastColumn && this.arrayFromRange?.(area);
          if (array) visitArray(array);
          else this.visitReferenceValues(area, add);
        }
      } else if (isArray(input)) visitArray(input);
      else if (input !== null && input !== '') {
        const value = typeof input === 'string' ? readNumberText(input, false) ?? this.arithmeticNumber(input) : number(input);
        add(value, 1);
      }
    }
    const modes: number[] = [];
    for (const value of sample.results()) {
      if (!multiple) return value;
      modes.push(value);
      if (modes.length > MAX_ROW) throw new FormulaError('#SPILL!');
    }
    return { rows: modes.length, columns: 1, dense: true, implicitFirst: true, occupied: [], read: index => modes[index ?? 0] };
  }

  private frequency(): FormulaArray {
    const args = this.arguments();
    if (args.length !== 2 || args.some(([first, last]) => first === last)) throw new FormulaError('#VALUE!');
    const visitValues = (operand: FormulaOperand, visit: (value: RangeValue, weight: number) => void) => {
      if (isReference(operand)) {
        for (const area of operand.areas) this.visitReferenceValues(area, visit);
      } else if (isArray(operand)) visitFormulaArray(operand, visit);
      else visit(scalar(operand), 1);
    };

    const bins = new Map<number, number>();
    let binCount = 0;
    const bounds = this.arrayOperand(args[1]);
    let blankReference = isReference(bounds);
    visitValues(bounds, (value, weight) => {
      if (value !== null) blankReference = false;
      if (value instanceof FormulaError) throw value;
      if (typeof value !== 'number') return;
      // Equal bounds share the first bin and leave zero counts in later rows.
      if (!bins.has(value)) bins.set(value, binCount);
      binCount += weight;
      if (binCount >= MAX_ROW) throw new FormulaError('#SPILL!');
    });
    if (blankReference) {
      bins.set(0, 0);
      binCount = 1;
    }
    const edges = [...bins.keys()].sort((a, b) => a - b);
    const counts = new Map<number, number>();
    visitValues(this.arrayOperand(args[0]), (value, weight) => {
      if (value instanceof FormulaError) throw value;
      if (typeof value !== 'number') return;
      const edge = firstAfter(edges.length, index => edges[index] < value);
      const row = edge === edges.length ? binCount : bins.get(edges[edge])!;
      counts.set(row, (counts.get(row) ?? 0) + weight);
    });
    const occupied = [...counts.keys()].sort((a, b) => a - b);
    return { rows: binCount + 1, columns: 1, occupied: [() => occupied], read: row => row === undefined ? 0 : counts.get(row) ?? 0 };
  }

  private rankOfValue(name: string, percentRank: boolean): Value {
    const args = this.arguments();
    if (args.length < 2 || args.length > 3 || args.slice(0, 2).some(([first, last]) => first === last)) throw new FormulaError('#VALUE!');
    const input = this.arrayOperand(args[percentRank ? 0 : 1]);
    const build = (): RankSample => {
      const stats = numericSummary(12);
      if (isReference(input)) {
        for (const area of input.areas) this.visitReferenceValues(area, stats.add);
      } else if (isArray(input)) visitFormulaArray(input, stats.add);
      else stats.add(scalar(input));
      const { count, rankValue, storedValues } = stats;
      return { count, rankValue, storedValues };
    };
    const range = isReference(input) && input.areas.length === 1 ? input.areas[0] : undefined;
    let sample: RankSample | FormulaError | undefined;
    const valueSpan = args[percentRank ? 1 : 0], optionSpan = args[2];
    return this.liftScalar(optionSpan ? [valueSpan, optionSpan] : [valueSpan], read => {
      const value = this.arithmeticNumber(read(0)), option = optionSpan ? number(read(1)) : percentRank ? 3 : 0;
      if (!Number.isFinite(value) || !Number.isFinite(option)) throw new FormulaError('#NUM!');
      sample ??= captureError(() => range && this.reuseRankSample ? this.reuseRankSample(range, build) : build());
      if (sample instanceof FormulaError) throw sample;
      const { count, rankValue } = sample;
      const first = firstAfter(count, index => rankValue(index) < value);
      if (percentRank) return percentageRank(count, rankValue, first, value, option, name === 'PERCENTRANK.EXC');
      if (first === count || rankValue(first) !== value) throw new FormulaError('#N/A');
      if (option && name !== 'RANK.AVG') return first + 1;
      const after = first + firstAfter(count - first, index => rankValue(index + first) <= value);
      const rank = name === 'RANK.AVG' ? (first + 1 + after) / 2 : after;
      return option ? rank : count + 1 - rank;
    }, percentRank ? 3 : 0);
  }

  private exponentialForecast(name: string): Value {
    const args = this.arguments();
    const seasonal = name === 'FORECAST.ETS.SEASONALITY', statistic = name === 'FORECAST.ETS.STAT';
    const interval = name === 'FORECAST.ETS.CONFINT', target = !seasonal && !statistic;
    const required = seasonal ? 2 : 3;
    const maxArgs = seasonal ? 4 : interval ? 7 : 6;
    if (args.length < required || args.length > maxArgs
      || args.slice(0, required).some(([first, last]) => first === last)) throw new FormulaError('#VALUE!');
    const input = target ? 1 : 0;
    const options = target ? [args[0], ...args.slice(3)] : args.slice(2);
    const option = (read: (index: number) => Scalar, index: number, fallback: number) =>
      options[index] && options[index][0] !== options[index][1] ? this.arithmeticNumber(read(index)) : fallback;
    const settings = seasonal ? 0 : interval ? 2 : 1;
    let observations: ReturnType<typeof forecastObservations> | FormulaError | undefined;
    const history = new Map<number, ReturnType<typeof forecastTimeline> | FormulaError>();
    return this.liftScalar(options, read => {
      const time = target ? this.arithmeticNumber(read(0)) : 0;
      // Excel uses the default confidence level for both an omitted argument and a blank reference.
      const level = interval && options[1] ? this.arithmeticNumber(read(1) ?? 0.95) : 0.95;
      const type = statistic ? option(read, 0, 8) : 8;
      const seasonality = seasonal ? 1 : option(read, settings, 1);
      const completion = option(read, seasonal ? 0 : settings + 1, 1);
      const aggregation = option(read, seasonal ? 1 : settings + 2, 1);
      if (!Number.isInteger(type) || type < 1 || type > 8 || !(level > 0 && level < 1)
        || !Number.isInteger(seasonality) || seasonality < 0 || seasonality > maxForecastPeriod
        || (completion !== 0 && completion !== 1)
        || !Number.isInteger(aggregation) || aggregation < 1 || aggregation > 7) throw new FormulaError('#NUM!');
      if (statistic && type < 4) throw new Error('Unsupported ETS smoothing coefficient.');
      observations ??= captureError(() => {
        const build = () => forecastObservations(
          asArray(this.arrayArgument(args[input])), asArray(this.arrayArgument(args[input + 1])));
        const reuse = this.reuseForecastHistory;
        if (!reuse) return build();
        const values = this.directForecastRange(args[input]);
        const timeline = values && this.directForecastRange(args[input + 1]);
        return values && timeline ? reuse(values, timeline, build) : build();
      });
      if (observations instanceof FormulaError) throw observations;
      const key = completion * 8 + aggregation;
      let timeline = history.get(key);
      if (timeline === undefined) {
        const sorted = observations;
        timeline = captureError(() => forecastTimeline(sorted, completion, aggregation, this.date1904));
        history.set(key, timeline);
      }
      if (timeline instanceof FormulaError) throw timeline;
      if (seasonal) return timeline.seasonality();
      if (statistic && type === 8) return timeline.step;
      const position = target ? timeline.position(time) : 0;
      if (!Number.isSafeInteger(Math.ceil(position)) || (interval ? position < timeline.last : position <= -1)) {
        throw new FormulaError('#NUM!');
      }
      const project = timeline.fit(seasonality);
      return target && !interval ? finiteMath(project(position)) : 0;
    });
  }

  private directForecastRange([first, last]: Argument): Reference | undefined {
    const ref = this.referenceAt(first);
    if (ref?.end === last && !ref.spill && ref.lastSheet === undefined && ref.trimMode === undefined && 'areas' in ref.target) {
      return ref.target.areas[0];
    }
  }

  private pairedStatistic(name: string): Value {
    const args = this.arguments();
    const forecast = name === 'FORECAST' || name === 'FORECAST.LINEAR';
    if (args.length !== (forecast ? 3 : 2) || args.some(([first, last]) => first === last)) throw new FormulaError('#VALUE!');
    const regression = forecast || name === 'SLOPE' || name === 'INTERCEPT';
    const [first, second] = forecast ? args.slice(1) : args;
    if (name === 'STEYX') return this.regressionError(this.pairedSamples(first, second, { deferNull: true }));
    let moments: ReturnType<FormulaReader['pairedMoments']> | FormulaError | undefined;
    const calculate = (target = 0) => {
      moments ??= captureError(() => this.pairedMoments(
        this.pairedSamples(first, second, { rejectBlankScalar: forecast, deferNull: true }), regression));
      if (moments instanceof FormulaError) throw moments;
      const { count, originX, originY, meanX, meanY, spreadX, spreadY, covariance } = moments;
      let result: number;
      if (regression) {
        if (count < 2 || spreadX <= 0) throw new FormulaError('#DIV/0!');
        if (!Number.isFinite(spreadX)) throw new FormulaError('#NUM!');
        const slope = covariance / spreadX;
        if (forecast) result = originY + (meanY + slope * (target - originX - meanX));
        else if (name === 'INTERCEPT') result = (originY - slope * originX) + (meanY - slope * meanX);
        else result = slope;
      } else if (name === 'COVAR' || name === 'COVARIANCE.P' || name === 'COVARIANCE.S') {
        const divisor = count - Number(name === 'COVARIANCE.S');
        if (divisor <= 0) throw new FormulaError('#DIV/0!');
        result = covariance / divisor;
      } else {
        if (count < 2 || spreadX <= 0 || spreadY <= 0) throw new FormulaError('#DIV/0!');
        result = covariance / Math.sqrt(spreadX) / Math.sqrt(spreadY);
        if (!Number.isFinite(result)) throw new FormulaError('#NUM!');
        result = Math.max(-1, Math.min(1, result));
        if (name === 'RSQ') result *= result;
      }
      if (!Number.isFinite(result)) throw new FormulaError('#NUM!');
      return result;
    };
    return forecast ? this.liftScalar([args[0]], read => calculate(this.arithmeticNumber(read(0)))) : calculate();
  }

  private regression(name: string): FormulaArray {
    const [knownY, knownX, third, fourth, ...extra] = this.arguments();
    if (!knownY || knownY[0] === knownY[1] || extra.length) throw new FormulaError('#VALUE!');
    const predict = name === 'TREND' || name === 'GROWTH';
    const readArray = (span?: Argument) => span && span[0] !== span[1]
      ? asArray(captureError(() => this.arrayArgument(span))) : undefined;
    const option = (span: Argument | undefined, fallback: boolean) => {
      const input = readArray(span);
      if (!input) return fallback;
      if (input.rows !== 1 || input.columns !== 1) throw new FormulaError('#VALUE!');
      const value = captureError(() => logical(input.read(0)));
      if (value instanceof FormulaError) throw new FormulaError('#VALUE!');
      return value;
    };
    return regressionArray(readArray(knownY)!, readArray(knownX), {
      prediction: predict ? readArray(third) : undefined,
      predict,
      exponential: name === 'LOGEST' || name === 'GROWTH',
      intercept: option(predict ? fourth : third, true),
      statistics: !predict && option(fourth, false)
    });
  }

  private pairedSquares(term: (x: number, y: number) => number): number {
    const args = this.arguments();
    if (args.length !== 2 || args.some(([first, last]) => first === last)) throw new FormulaError('#VALUE!');
    let sum = 0, count = 0;
    this.pairedSamples(args[0], args[1], { firstArgumentErrors: true })((x, y, weight) => {
      sum += term(x, y) * weight;
      count += weight;
    });
    if (!count) throw new FormulaError('#DIV/0!');
    return finiteMath(sum);
  }

  private regressionError(visit: VisitNumericPairs): number {
    const { count, originX, originY, meanX, meanY, spreadX, covariance } = this.pairedMoments(visit, true);
    if (count < 3 || spreadX <= 0) throw new FormulaError('#DIV/0!');
    const slope = finiteMath(covariance / finiteMath(spreadX));
    let error = 0;
    // Squaring the residuals directly avoids cancellation when the fit is nearly exact.
    visit((y, x, weight) => {
      const residual = (y - originY - meanY) - slope * (x - originX - meanX);
      error = Math.hypot(error, residual * Math.sqrt(weight / (count - 2)));
    });
    return finiteMath(error);
  }

  private pairedSamples(first: Argument, second: Argument,
    { firstArgumentErrors = false, rejectBlankScalar = false, deferNull = false } = {}): VisitNumericPairs {
    const left = asArray(this.arrayArgument(first)), right = asArray(this.arrayArgument(second));
    if (rejectBlankScalar && left.rows * left.columns === 1 && right.rows * right.columns === 1) {
      const y = left.read(0), x = right.read(0);
      if (y === null || x === null) throw new FormulaError('#VALUE!');
      throw new FormulaError('#DIV/0!');
    }
    return this.pairedArraySamples(left, right, { firstArgumentErrors, deferNull });
  }

  private pairedArraySamples(left: FormulaArray, right: FormulaArray,
    { firstArgumentErrors = false, deferNull = false }: { firstArgumentErrors?: boolean; deferNull?: boolean }): VisitNumericPairs {
    const size = left.rows * left.columns;
    if (size !== right.rows * right.columns) throw new FormulaError('#N/A');
    const dense = left.dense || right.dense;
    return visit => {
      let next = 0, rightError: FormulaError | undefined, nullError: FormulaError | undefined;
      const read = (array: FormulaArray, position?: number) => {
        if (!deferNull) return array.read(position);
        const value = captureError(() => array.read(position));
        if (value instanceof FormulaError) {
          if (value.message !== '#NULL!') throw value;
          nullError ??= value;
          return undefined;
        }
        return value;
      };
      const add = (position: number | undefined, weight: number) => {
        const x = read(left, position);
        if (x === undefined) return;
        const y = firstArgumentErrors ? captureError(() => read(right, position)) : read(right, position);
        if (y instanceof FormulaError) { rightError ??= y; return; }
        if (typeof x === 'number' && typeof y === 'number') visit(finiteMath(x), finiteMath(y), weight);
      };
      const positions = dense ? generatedArrayPositions(size) : mergeOccupiedPositions([...left.occupied, ...right.occupied]);
      for (const position of positions) {
        if (position > next) add(undefined, position - next);
        add(position, 1);
        next = position + 1;
      }
      if (next < size) add(undefined, size - next);
      if (rightError) throw rightError;
      if (nullError) throw nullError;
    };
  }

  private pairedMoments(visit: VisitNumericPairs, yFirst: boolean) {
    let count = 0, originX = 0, originY = 0, meanX = 0, meanY = 0, spreadX = 0, spreadY = 0, covariance = 0;
    visit((a, b, weight) => {
      let x = yFirst ? b : a, y = yFirst ? a : b;
      // Center each series so the running means retain small differences in large values.
      if (!count) { originX = x; originY = y; }
      x -= originX;
      y -= originY;
      const dx = x - meanX, dy = y - meanY;
      const fraction = weight / (count += weight);
      meanX += dx * fraction;
      meanY += dy * fraction;
      spreadX += dx * (x - meanX) * weight;
      spreadY += dy * (y - meanY) * weight;
      covariance += dx * (y - meanY) * weight;
    });
    return { count, originX, originY, meanX, meanY, spreadX, spreadY, covariance };
  }

  private textJoin(): string {
    const [delimiter, ignore, ...items] = this.arguments();
    if (!items.length || items.length > 252) throw new FormulaError('#VALUE!');
    const ignoreEmpty = ignore[0] !== ignore[1] && this.argument(ignore, () => logical(scalar(this.expression())));
    const separators: { index: number; text: string }[] = [];
    let period = 0, separatorLength = 0;
    this.visitTextArgument(delimiter, item => {
      if (item instanceof FormulaError) throw item;
      const piece = text(item);
      // All subsequent separators would follow a result already over the cell limit.
      if (piece && separatorLength <= MAX_TEXT_LENGTH) separators.push({ index: period, text: piece });
      separatorLength += piece.length;
      period++;
    }, blanks => { period += blanks; });
    const parts: string[] = [];
    let length = 0, started = false, separatorIndex = 0, position = 0;
    const addSeparators = (count: number) => {
      if (!count || !separators.length) return;
      if (period === 1) {
        const separator = separators[0].text;
        length += count * separator.length;
        checkTextLength(length);
        parts.push(separator.repeat(count));
        return;
      }
      while (count) {
        const separator = separators[separatorIndex];
        const gap = (separator.index - position + period) % period;
        if (count <= gap) { position = (position + count) % period; return; }
        count -= gap + 1;
        position = (separator.index + 1) % period;
        separatorIndex = (separatorIndex + 1) % separators.length;
        length += separator.text.length;
        checkTextLength(length);
        parts.push(separator.text);
      }
    };
    const addBlanks = (count: number) => {
      if (!count || ignoreEmpty) return;
      addSeparators(started ? count : count - 1);
      started = true;
    };
    const add = (item: RangeValue) => {
      if (item instanceof FormulaError) throw item;
      const piece = text(item);
      if (!piece && ignoreEmpty) return;
      if (started) addSeparators(1);
      started = true;
      length += piece.length;
      checkTextLength(length);
      if (piece) parts.push(piece);
    };
    for (const span of items) this.visitTextArgument(span, add, addBlanks);
    return parts.join('');
  }

  private visitTextArgument(span: Argument, visit: (value: RangeValue) => void, blanks: (count: number) => void): void {
    if (span[0] === span[1]) { blanks(1); return; }
    if (this.tokens[span[0]] === '{') { this.argument(span, () => this.visitArrayConstant(visit)); return; }
    let operand = this.arrayOperand(span);
    if (isReference(operand) && operand.zeroForBlanks) operand = this.lookupValue(operand);
    if (isArray(operand)) {
      visitFormulaArray(operand, (value, count) => {
        if (value === null || value === '') blanks(count);
        else for (let i = 0; i < count; i++) visit(value);
      });
      return;
    }
    if (!isReference(operand)) { visit(scalar(operand)); return; }
    for (const area of operand.areas) {
      const width = area.lastColumn - area.firstColumn + 1;
      let next = 0;
      this.visitCells(area, (item, row, column) => {
        const index = (row - area.firstRow) * width + column - area.firstColumn;
        blanks(index - next);
        visit(item);
        next = index + 1;
      });
      blanks((area.lastRow - area.firstRow + 1) * width - next);
    }
  }

  private dateFunction(name: string, required: number): Value {
    const spans = this.arguments();
    if (spans.length < required || spans.length > (name === 'WEEKDAY' ? 2 : required)
      || (spans.length === 1 && spans[0][0] === spans[0][1])) throw new Error('Invalid date formula arguments.');
    if (name === 'EDATE' || name === 'EOMONTH') return this.liftAnalysisToolPak(spans, read => {
      const [start, offset] = spans.map(([first, last], index) => first === last ? null : read(index));
      if (typeof start === 'boolean' || typeof offset === 'boolean') throw new FormulaError('#VALUE!');
      const day = Math.floor(this.dateSerial(start)), date = excelDateParts(day, this.date1904);
      const months = Math.trunc(this.arithmeticNumber(offset));
      // Month shifts use Gregorian month lengths, including February 1900.
      const end = new Date(Date.UTC(date.year, date.month + months, 0));
      if (name === 'EDATE') end.setUTCDate(Math.min(date.day, end.getUTCDate()));
      return this.checkedDateSerial(excelSerialFromTimestamp(end.getTime(), this.date1904));
    });
    return this.liftScalar(spans, read => this.dateResult(name, spans.map((_, index) => read(index))));
  }

  private weekNumber(iso: boolean): Value {
    const args = this.arguments();
    if (args[0][0] === args[0][1] || args.length > (iso ? 1 : 2)) throw new FormulaError('#VALUE!');
    const returnType = args[1];
    const defaultWeek = !returnType || returnType[0] === returnType[1];
    // WEEKNUM accepts calculated arrays such as +A1:A3, while its reference operands must be single cells.
    return this.liftScalar(args, read => {
      const date = read(0), type = iso ? 21 : defaultWeek ? 1 : read(1);
      if ((!iso && typeof date === 'boolean') || typeof type === 'boolean') throw new FormulaError('#VALUE!');
      const day = Math.floor(this.dateSerial(date));
      const mode = Math.trunc(number(type));
      const start = mode === 21 ? 'iso' : excelWeekStart(mode);
      if (start === undefined) throw new FormulaError('#NUM!');
      return excelWeekNumber(day, start, this.date1904);
    }, null, iso ? undefined : 'single');
  }

  private dayCount(yearFraction: boolean): Value {
    const args = this.arguments();
    if (args.length < 2 || args.length > 3) throw new FormulaError('#VALUE!');
    if (yearFraction) {
      const evaluate = (read: (index: number) => Scalar) => {
        // A basis error takes precedence over date argument errors.
        const basis = args.length === 3 ? Math.trunc(this.financialNumber(read(2))) : 0;
        const start = this.financialDate(read(0)), end = this.financialDate(read(1));
        if (!(basis >= 0 && basis <= 4)) throw new FormulaError('#NUM!');
        return excelYearFraction(start, end, basis, this.date1904);
      };
      const references = this.legacyArrayContext ? 'single' : this.arrayContext ? undefined : 'intersect';
      return this.liftScalar(args, evaluate, null, references);
    }
    return this.liftScalar(args, read => {
      const start = Math.floor(this.dateSerial(read(0))), end = Math.floor(this.dateSerial(read(1)));
      const method = args.length === 3 ? read(2) : null;
      return excelDays360(start, end, logical(method) ? 'european' : 'us', this.date1904);
    });
  }

  private dateResult(name: string, args: Scalar[]): number {
    const midnight = (timestamp: number) => excelSerialFromTimestamp(timestamp, this.date1904);

    if (name === 'DATEVALUE' || name === 'TIMEVALUE') {
      const timeOnly = name === 'TIMEVALUE';
      const parsed = typeof args[0] === 'string' ? this.dateText(args[0], timeOnly) : undefined;
      const value = timeOnly ? parsed?.time : parsed?.day;
      if (value === undefined || (!timeOnly && (!isExcelDateSerial(value, this.date1904) || (!this.date1904 && value === 0)))) {
        throw new FormulaError('#VALUE!');
      }
      return value;
    }
    if (name === 'DATE') {
      const [rawYear, month, rawDay] = args.map(value => Math.floor(number(value)));
      if (month < -32767 || month >= 32767 || !Number.isFinite(rawYear) || !Number.isFinite(rawDay)) throw new FormulaError('#NUM!');
      // DATE clamps large years and days before applying month and day offsets.
      const year = rawYear < 1900 ? rawYear + 1900 : Math.min(rawYear, 10000);
      const day = rawDay < -32768 ? 32767 : Math.min(rawDay, 32767);
      if (year + Math.floor((month - 1) / 12) < 1) throw new FormulaError('#NUM!');
      const first = new Date(0);
      first.setUTCFullYear(year, month - 1, 1);
      // Day offsets count the serial for February 29, 1900.
      return this.checkedDateSerial(midnight(first.getTime()) + day - 1);
    }
    if (name === 'TIME') {
      const components = args.map(value => Math.floor(number(value)));
      const [hours, minutes, seconds] = components;
      const totalSeconds = hours * 3600 + minutes * 60 + seconds;
      if (totalSeconds < 0 || components.some(value => !(value <= 32767))) throw new FormulaError('#NUM!');
      return (totalSeconds % 86_400) / 86_400;
    }

    const timePart = name === 'HOUR' || name === 'MINUTE' || name === 'SECOND';
    const value = this.dateSerial(args[0], timePart), day = Math.floor(value);
    if (name === 'DAYS') return day - Math.floor(this.dateSerial(args[1]));
    if (name === 'DATEDIF') {
      const end = Math.floor(this.dateSerial(args[1]));
      const difference = excelDateDifference(day, end, text(args[2]).toUpperCase(), this.date1904);
      if (difference === undefined) throw new FormulaError('#NUM!');
      return difference;
    }
    if (name === 'WEEKDAY') {
      const mode = Math.trunc(number(args[1] ?? 1));
      const start = mode === 3 ? 1 : excelWeekStart(mode);
      if (start === undefined) throw new FormulaError('#NUM!');
      const weekday = excelWeekday(day, this.date1904);
      return (weekday - start + 7) % 7 + (mode === 3 ? 0 : 1);
    }
    if (timePart) {
      const seconds = Math.floor(Math.round((value - day) * dayMilliseconds) / 1000) % 86_400;
      if (name === 'HOUR') return Math.floor(seconds / 3600);
      return name === 'MINUTE' ? Math.floor(seconds / 60) % 60 : seconds % 60;
    }
    const date = excelDateParts(day, this.date1904);
    if (name === 'YEAR') return date.year;
    if (name === 'MONTH') return date.month;
    return date.day;
  }

  private dateText(value: string, preferTime: boolean) {
    return parseFormulaDateText(value, this.date1904, () => this.readClock
      ? excelDateParts(Math.floor(this.readClock(true)), this.date1904).year : new Date().getFullYear(), preferTime);
  }

  private arithmeticNumber(value: Value): number {
    const input = scalar(value);
    if (typeof input !== 'string' || numericText(input)) return Number(input);
    const parsed = this.dateText(input, false);
    if (parsed) return this.checkedDateSerial((parsed.day ?? 0) + (parsed.time ?? 0));
    throw new FormulaError('#VALUE!');
  }

  private dateSerial(value: Scalar, preferTime = false): number {
    if (typeof value !== 'string') return this.checkedDateSerial(number(value));
    const parsed = this.dateText(value, preferTime);
    return this.checkedDateSerial(parsed ? (parsed.day ?? 0) + (parsed.time ?? 0) : number(value));
  }

  private checkedDateSerial(serial: number): number {
    if (!isExcelDateSerial(serial, this.date1904)) throw new FormulaError('#NUM!');
    return serial;
  }

  private workdayFunction(name: string): Value {
    const args = this.arguments(), international = name.endsWith('.INTL'), countDays = name.startsWith('NETWORKDAYS');
    const holidayIndex = international ? 3 : 2;
    if (args.length < 2 || args.length > holidayIndex + 1) throw new Error('Invalid workday formula arguments.');
    const holidayArg = args[holidayIndex];
    const bindings = this.letBindings;
    const day = (date: Scalar) => {
      if (typeof date === 'boolean') throw new FormulaError('#VALUE!');
      return Math.floor(this.dateSerial(date));
    };
    const loadHolidays = (first: number, last: number, weekend: number) => {
      if (!holidayArg || holidayArg[0] === holidayArg[1]) return [];
      const dates = new Set<number>(), previous = this.letBindings;
      this.letBindings = bindings;
      try {
        this.argument(holidayArg, () => this.visitHolidays(value => {
          if (value instanceof FormulaError) throw value;
          if (value === null) return;
          const date = day(value);
          if (date >= first && date <= last && !(weekend & (1 << excelWeekday(date, this.date1904)))) dates.add(date);
        }));
      } finally { this.letBindings = previous; }
      return indexExcelHolidays(dates, this.date1904);
    };
    let holidays: number[][] | FormulaError | undefined;
    const valueArgs = args.slice(0, holidayIndex);
    const weekendArg = international ? valueArgs[2] : undefined;
    const hasWeekend = weekendArg && weekendArg[0] !== weekendArg[1];
    return this.liftScalar(valueArgs, (read, single) => {
      const start = day(read(0));
      const endOrOffset = countDays ? day(read(1)) : Math.trunc(this.arithmeticNumber(read(1)));
      if (!Number.isFinite(endOrOffset)) throw new FormulaError('#NUM!');
      const schedule = hasWeekend ? captureError(() => read(2)) : 1;
      if (schedule instanceof FormulaError) throw new FormulaError(countDays ? '#VALUE!' : '#NUM!');
      const weekend = weekendMask(schedule);
      if (weekend === 127) {
        if (countDays) return 0;
        throw new FormulaError('#VALUE!');
      }
      const first = countDays ? Math.min(start, endOrOffset) : endOrOffset > 0 ? start + 1 : 0;
      const last = countDays ? Math.max(start, endOrOffset) : endOrOffset > 0 ? Infinity : start - 1;
      const dates = holidays ??= captureError(() => loadHolidays(single ? first : 0, single ? last : Infinity, single ? weekend : 0));
      if (dates instanceof FormulaError) throw dates;
      if (countDays) {
        const workdays = countExcelWorkingDays(first, last, weekend, this.date1904) - countExcelHolidays(dates, first, last, weekend);
        return (start <= endOrOffset ? 1 : -1) * workdays;
      }
      if (endOrOffset === 0) return start;
      const result = offsetExcelWorkingDays(start, endOrOffset, weekend, dates, this.date1904);
      if (result === undefined) throw new FormulaError('#NUM!');
      return result;
    });
  }

  private visitHolidays(visit: (value: RangeValue) => void): void {
    if (this.peek() !== '{') {
      const end = this.end;
      const operand = this.readOperand();
      if (isArray(operand)) visitFormulaArray(operand, visit);
      else if (isReference(operand)) for (const area of operand.areas) this.visitReferenceValues(area, visit);
      else visit(scalar(operand));
      this.index = end;
      return;
    }
    this.visitArrayConstant(visit);
  }

  private visitArrayConstant(visit: (value: RangeValue) => void): number {
    this.expect('{');
    let width = 0, columns = 0;
    for (;;) {
      const token = this.take();
      if (token === '+' || token === '-') {
        const magnitude = this.take();
        if (!numberToken.test(magnitude)) throw new Error('Invalid array constant.');
        visit(Number(token + magnitude));
      } else if (numberToken.test(token)) visit(Number(token));
      else if (token.startsWith('"')) visit(token.slice(1, -1).replace(/""/g, '"'));
      else if (/^(?:TRUE|FALSE)$/i.test(token)) visit(token.toUpperCase() === 'TRUE');
      else if (token.startsWith('#')) visit(new FormulaError(token.toUpperCase()));
      else throw new Error('Invalid array constant.');
      columns++;
      const separator = this.take();
      if (separator === ',') continue;
      if ((separator !== ';' && separator !== '}') || (width && columns !== width)) throw new Error('Invalid array constant.');
      if (separator === '}') return columns;
      width = columns;
      columns = 0;
    }
  }

  private lookup(name: string): Value {
    const args = this.arguments();
    if (name === 'LOOKUP') return this.legacyLookup(args);
    if (name === 'XMATCH') return this.xmatch(args);
    if (name !== 'MATCH') return this.tableLookup(args, name === 'VLOOKUP');
    if (args.length < 2 || args.length > 3) throw new FormulaError('#VALUE!');
    const value = (index: number) => this.argument(args[index], () => scalar(this.expression()));
    const values = this.declaredArrayContext ? this.arrayArgument(args[0]) : value(0);
    const source = this.lookupArea(args[1], true);
    const { rows, columns } = lookupShape(source);
    if (rows !== 1 && columns !== 1) throw new FormulaError('#VALUE!');
    const type = args[2] && args[2][0] !== args[2][1] ? number(value(2)) : 1;
    if (![0, -1, 1].includes(type)) throw new FormulaError('#N/A');
    const length = Math.max(rows, columns);
    const keys = 'occupied' in source ? arrayLookupKeys(source) : this.lookupKeys(source, columns === 1);
    const multiple = isArray(values) && values.rows * values.columns > 1;
    const exact = tableLookup(length, () => keys, multiple);
    const find = (value: Scalar) => {
      const key = value ?? 0;
      const match = type === 0 ? exact(key, false) : findLegacyLookupIndex(key, length, keys, type === 1);
      if (match === undefined) throw new FormulaError('#N/A');
      return match + 1;
    };
    return multiple ? mapFormulaArray(values, (array, position) => find(array.read(position))) : find(scalar(values));
  }

  private tableLookup(args: Argument[], vertical: boolean): Value {
    if (args.length < 3 || args.length > 4) throw new FormulaError('#VALUE!');
    const input = (span: Argument | undefined, fallback: Scalar, first = false) => {
      if (!span || span[0] === span[1]) return fallback;
      const value = captureError(() => {
        let [start] = span;
        while (this.tokens[start] === '(') start++;
        const result = this.tokens[start] === '{' ? this.arrayArgument(span) : this.argument(span, () => this.expression());
        return first && isArray(result) ? result.read(0) : result;
      });
      return value instanceof FormulaError ? asArray(value) : value;
    };
    const key = input(args[0], 0);
    // A saved legacy lookup with multiple keys takes the first return index.
    const first = this.legacyArrayContext && isArray(key) && key.rows * key.columns > 1;
    const values = [key, input(args[2], 0, first), input(args[3], true)];
    const multiple = values.some(value => isArray(value) && value.rows * value.columns > 1);
    if (!multiple) scalar(key);
    const source = this.lookupArea(args[1]);
    const { rows, columns } = lookupShape(source);
    const keys = 'occupied' in source ? sliceArray(source, 0, 0, vertical ? rows : 1, vertical ? 1 : columns)
      : vertical ? { ...source, lastColumn: source.firstColumn } : { ...source, lastRow: source.firstRow };
    const find = tableLookup(vertical ? rows : columns,
      () => 'occupied' in keys ? arrayLookupKeys(keys) : this.lookupKeys(keys, vertical), multiple);
    const evaluate = (read: (index: number) => Scalar) => {
      const key = read(0) ?? 0, index = Math.trunc(number(read(1)));
      if (index < 1) throw new FormulaError('#VALUE!');
      if (index > (vertical ? columns : rows)) throw new FormulaError('#REF!');
      const match = find(key, logical(read(2)));
      if (match === undefined) throw new FormulaError('#N/A');
      return scalar(this.lookupValue(this.lookupSlice(source, vertical ? match + 1 : index, vertical ? index : match + 1))) ?? 0;
    };
    if (multiple) return { ...elementwise(values, evaluate) as FormulaArray, implicitFirst: true };
    return evaluate(index => scalar(values[index]));
  }

  private legacyLookup(args: Argument[]): Value {
    if (args.length < 2 || args.length > 3 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const source = this.lookupArea(args[1], true);
    const { rows, columns } = lookupShape(source);
    const vertical = rows >= columns, length = vertical ? rows : columns;
    const returns = args.length === 3 ? this.lookupArea(args[2]) : source;
    const resultShape = lookupShape(returns);
    const resultVertical = args.length === 3 ? resultShape.columns === 1 : vertical;
    if (args.length === 3 && ((rows !== 1 && columns !== 1) ||
      (resultShape.rows !== 1 && resultShape.columns !== 1) || Math.max(resultShape.rows, resultShape.columns) !== length)) {
      throw new FormulaError('#VALUE!');
    }
    const keys = 'occupied' in source ? arrayLookupKeys(sliceArray(source, 0, 0, vertical ? rows : 1, vertical ? 1 : columns))
      : this.lookupKeys(vertical ? { ...source, lastColumn: source.firstColumn } : { ...source, lastRow: source.firstRow }, vertical);
    const find = (key: Scalar) => {
      const index = key === null ? undefined : findLegacyLookupIndex(key, length, keys);
      if (index === undefined) throw new FormulaError('#N/A');
      const selected = this.lookupSlice(returns, resultVertical ? index + 1 : resultShape.rows,
        resultVertical ? resultShape.columns : index + 1);
      return scalar(this.lookupValue(selected)) ?? 0;
    };
    const value = this.tokens[args[0][0]] === '{' ? this.arrayArgument(args[0]) : this.argument(args[0], () => this.expression());
    return isArray(value) && value.rows * value.columns > 1
      ? mapFormulaArray(value, (array, position) => find(array.read(position) ?? 0)) : find(scalar(value));
  }

  private indexReference(): FormulaOperand {
    const args = this.arguments();
    if (args.length < 2 || args.length > 4) throw new FormulaError('#VALUE!');
    const present = (index: number) => args[index] && args[index][0] !== args[index][1];
    const operand = this.arrayOperand(args[0]);
    const reference = isReference(operand) ? operand : undefined;
    const areas = reference?.areas ?? (isArray(operand) ? [operand] : undefined);
    if (!areas) throw new FormulaError('#VALUE!');
    let sameSheet: boolean | undefined;
    const area = (index: Scalar): LookupArea => {
      const source = areas[Math.trunc(number(index)) - 1];
      if (!source) throw new FormulaError('#REF!');
      if (reference && sameSheet === undefined) {
        const sheet = this.resolveSheetName?.(reference.areas[0].sheet);
        sameSheet = reference.areas.every(item => this.resolveSheetName?.(item.sheet) === sheet);
      }
      if (sameSheet === false) throw new FormulaError('#VALUE!');
      return source;
    };
    const oneColumnArg = !present(2);
    const select = (source: LookupArea, r: Scalar, c: Scalar, single = false): FormulaOperand => {
      const { rows, columns } = lookupShape(source);
      let row = Math.trunc(number(r)), column = Math.trunc(number(c));
      if (rows === 1 && columns > 1 && oneColumnArg) { column = row; row = 1; }
      if (row < 0 || column < 0) throw new FormulaError('#VALUE!');
      if (!(row <= rows && column <= columns)) throw new FormulaError('#REF!');
      if (!row && (single || rows === 1)) row = 1;
      if (!column && (single || columns === 1)) column = 1;
      const result = this.lookupSlice(source, row, column);
      return isReference(result) && reference?.zeroForBlanks ? { ...result, zeroForBlanks: true } : result;
    };
    const inputs = [0, 0, 1].map((fallback, i) => present(i + 1) ? captureError(() => this.arrayArgument(args[i + 1])) : fallback);
    if (inputs.some((input, i) => {
      if (!isArray(input)) return false;
      if (input.rows * input.columns > 1) return true;
      // An explicit singleton array selects one result cell.
      let [start] = args[i + 1];
      while (this.tokens[start] === '(') start++;
      return this.tokens[start] === '{';
    })) {
      const values = inputs.map(input => input instanceof FormulaError ? asArray(input) : input);
      return elementwise(values, read => scalar(this.lookupValue(select(area(read(2)), read(0), read(1), true))) ?? 0);
    }
    const read = (i: number) => {
      const input = inputs[i];
      if (input instanceof FormulaError) throw input;
      return scalar(input);
    };
    return select(area(read(2)), read(0), read(1));
  }

  private xmatch(args: Argument[]): Value {
    if (args.length < 2 || args.length > 4) throw new FormulaError('#VALUE!');
    const values = this.arrayArgument(args[0]), keys = this.lookupArea(args[1], true);
    const { rows, columns } = lookupShape(keys);
    if (rows !== 1 && columns !== 1) throw new FormulaError('#VALUE!');
    const mode = (index: number, fallback: number) => args[index] && args[index][0] !== args[index][1]
      ? this.argument(args[index], () => number(this.expression())) : fallback;
    const match = mode(2, 0), search = mode(3, 1);
    validateLookupModes(match, search);
    const multiple = isArray(values) && values.rows * values.columns > 1;
    const find = this.lookupVector(keys, columns === 1, Math.max(rows, columns), match, search, multiple);
    const read = (key: Scalar) => {
      if (match === 2 && Math.abs(search) === 2) throw new FormulaError('#VALUE!');
      const position = find(key);
      if (position === undefined) throw new FormulaError('#N/A');
      return position + 1;
    };
    return multiple ? mapFormulaArray(values, (array, position) => read(array.read(position))) : read(scalar(values));
  }

  private xlookup(): FormulaOperand {
    const args = this.arguments();
    if (args.length < 3 || args.length > 6) throw new FormulaError('#VALUE!');
    const present = (index: number) => args[index] && args[index][0] !== args[index][1];
    const hasKey = present(0);
    const values = hasKey ? this.arrayArgument(args[0], this.arrayContext ? undefined : 'intersect') : null;
    const keys = this.lookupArea(args[1], true), returns = this.lookupArea(args[2]);
    const keyShape = lookupShape(keys), returnShape = lookupShape(returns);
    const vertical = keyShape.columns === 1 && returnShape.rows === keyShape.rows;
    const horizontal = keyShape.rows === 1 && returnShape.columns === keyShape.columns;
    if (!vertical && !horizontal) throw new FormulaError('#VALUE!');
    const modeInput = (index: number, fallback: number) => {
      if (!present(index)) return fallback;
      const value = captureError(() => this.arrayArgument(args[index]));
      return value instanceof FormulaError ? asArray(value) : value;
    };
    const matchInput = modeInput(4, 0), searchInput = modeInput(5, 1);
    const createFinder = (match: number, search: number, indexed: boolean): ((key: Scalar) => number | undefined) => {
      validateLookupModes(match, search);
      if (match === 2 && Math.abs(search) === 2) throw new FormulaError('#VALUE!');
      if (hasKey) return this.lookupVector(keys, vertical, Math.max(keyShape.rows, keyShape.columns), match, search, indexed);
      return () => 'occupied' in keys ? findArrayLookup(keys, null, 0, search)
        : this.findLookup(keys, vertical, null, 0, search);
    };
    const returnAt = (match: number) => this.lookupSlice(returns,
      vertical ? match + 1 : Number(returnShape.rows === 1),
      vertical ? Number(returnShape.columns === 1) : match + 1);

    const inputs = [values, matchInput, searchInput];
    if (inputs.some(value => isArray(value) && value.rows * value.columns > 1)) {
      if ((vertical ? returnShape.columns : returnShape.rows) !== 1) throw new Error('XLOOKUP requires one return per array key.');
      const finders = new Map<string, ReturnType<typeof createFinder>>();
      const bindings = this.letBindings;
      let fallback: RangeValue | undefined;
      return elementwise(inputs, read => {
        const key = read(0), matchMode = number(read(1)), searchMode = Math.floor(number(read(2)));
        const mode = `${matchMode}:${searchMode}`;
        let find = finders.get(mode);
        if (!find) {
          find = createFinder(matchMode, searchMode, true);
          finders.set(mode, find);
        }
        const match = find(key);
        if (match !== undefined) return scalar(this.lookupValue(returnAt(match))) ?? 0;
        if (!present(3)) throw new FormulaError('#N/A');
        if (fallback === undefined) {
          const previous = this.letBindings;
          this.letBindings = bindings;
          try { fallback = captureError(() => scalar(this.arrayArgument(args[3])) ?? 0); }
          finally { this.letBindings = previous; }
        }
        if (fallback instanceof FormulaError) throw fallback;
        return fallback;
      });
    }

    const key = scalar(values);
    const match = createFinder(number(matchInput), Math.floor(number(searchInput)), false)(key);
    if (match === undefined) {
      if (present(3)) return this.arrayOperand(args[3]);
      throw new FormulaError('#N/A');
    }
    const result = returnAt(match);
    if (isReference(result)) return { ...result, zeroForBlanks: true };
    return isArray(result) ? mapFormulaArray(result, blankToZero) : result ?? 0;
  }

  private lookupVector(keys: LookupArea, vertical: boolean, length: number, match: number, search: number, indexed: boolean) {
    const visit = (includeBlanks = false) => 'occupied' in keys ? arrayLookupKeys(keys) : this.lookupKeys(keys, vertical, includeBlanks);
    if (indexed && Math.abs(match) <= 1 && Math.abs(search) === 1) {
      const find = indexLookup(length, visit(match !== 0), search === -1, match);
      return match === 0 ? (key: Scalar) => find(key ?? 0) : find;
    }
    return (key: Scalar) => {
      // A blank lookup value keeps its own sort position in approximate modes.
      const value = Math.abs(match) === 1 ? key : key ?? 0;
      return findLookupIndex(value, length, visit(value === null), match, search);
    };
  }

  private lookupArea(span: Argument, readLookupValues = false, multiAreaError = '#VALUE!'): LookupArea {
    const value = this.arrayOperand(span);
    if (isArray(value)) return value;
    if (!isReference(value)) throw new FormulaError('#VALUE!');
    if (value.areas.length !== 1) throw new FormulaError(multiAreaError);
    const [area] = value.areas;
    this.resolveSheetName?.(area.sheet);
    if (readLookupValues && value.zeroForBlanks) return asArray(this.lookupValue(value));
    return area;
  }

  private arrayOperand(span: Argument): FormulaOperand {
    const previous = this.arrayContext;
    this.arrayContext = true;
    try { return this.operandArgument(span); }
    finally { this.arrayContext = previous; }
  }

  private operandArgument(span: Argument): FormulaOperand {
    return this.argument(span, () => {
      const value = this.readOperand();
      this.index = span[1];
      return value;
    });
  }

  private lookupSlice(source: LookupArea, row: number, column: number): FormulaOperand {
    if ('occupied' in source) {
      if (row && column) return source.read((row - 1) * source.columns + column - 1);
      if (row) return chooseArray(source, true, [row - 1]);
      if (column) return chooseArray(source, false, [column - 1]);
      return source;
    }
    const range = { ...source };
    if (row) range.firstRow = range.lastRow = source.firstRow + row - 1;
    if (column) range.firstColumn = range.lastColumn = source.firstColumn + column - 1;
    return { areas: [range], isRange: !row || !column };
  }

  private lookupValue(operand: FormulaOperand): Scalar | FormulaArray {
    if (!isReference(operand)) return isArray(operand) ? operand : scalar(operand);
    if (operand.isRange) return this.arrayReference(operand);
    const value = this.readCell(operand.areas[0]);
    return operand.zeroForBlanks ? value ?? 0 : value;
  }

  private findLookup(range: Reference, vertical: boolean, key: Scalar, match: number, search: number): number | undefined {
    const length = vertical ? range.lastRow - range.firstRow + 1 : range.lastColumn - range.firstColumn + 1;
    return findLookupIndex(key, length, this.lookupKeys(range, vertical), match, search);
  }

  private lookupKeys(range: Reference, vertical: boolean, includeBlanks = false): VisitLookupKeys {
    const scan: VisitLookupKeys = (first, last, reverse, found) => {
      const window = vertical ? { ...range, firstRow: range.firstRow + first, lastRow: range.firstRow + last }
        : { ...range, firstColumn: range.firstColumn + first, lastColumn: range.firstColumn + last };
      this.visitCells(window, (value, row, column) => found(value, vertical ? row - range.firstRow : column - range.firstColumn), undefined, reverse);
    };
    if (!includeBlanks) return scan;
    return (first, last, reverse, found) => {
      // Supply one blank per gap, in search order.
      const step = reverse ? -1 : 1;
      let next = reverse ? last : first, stopped = false;
      scan(first, last, reverse, (value, index) => {
        if ((index !== next && found(null, next) === false) || found(value, index) === false) {
          stopped = true;
          return false;
        }
        next = index + step;
      });
      if (!stopped && next >= first && next <= last) found(null, next);
    };
  }

  private countBlank(): number {
    const args = this.arguments();
    if (args.length !== 1) throw new FormulaError('#VALUE!');
    const range = this.argument(args[0], () => this.referenceRange(true));
    let count = (range.lastRow - range.firstRow + 1) * (range.lastColumn - range.firstColumn + 1);
    const subtractNonblank = (value: RangeValue, weight: number) => {
      if (value !== null && value !== '') count -= weight;
    };
    if (this.visitDisplayedRangeValues) this.visitDisplayedRangeValues(range, subtractNonblank);
    else this.visitReferenceValues(range, subtractNonblank);
    return count;
  }

  private criterionDate(value: string): number | undefined {
    if (!/\p{Nd}/u.test(value)) return;
    const parsed = this.dateText(value, false);
    if (!parsed) return;
    const serial = (parsed.day ?? 0) + (parsed.time ?? 0);
    if (isExcelDateSerial(serial, this.date1904)) return serial;
  }

  private countIf(): Value {
    const args = this.arguments();
    if (args.length !== 2) throw new FormulaError('#VALUE!');
    const source = this.argument(args[0], () => this.referenceArgument(true));
    const visit = (range: Reference, read: (value: RangeValue, weight: number) => void) => {
      let unstored = (range.lastRow - range.firstRow + 1) * (range.lastColumn - range.firstColumn + 1);
      this.visitReferenceValues(range, (value, weight) => {
        unstored -= weight;
        read(value, weight);
      });
      if (unstored > 0) read(null, unstored);
    };
    const readDate = (text: string) => this.criterionDate(text);
    const countRange = (range: Reference, criterion: Scalar) => {
      const matches = formulaCriterion(criterion, false, readDate);
      let total = 0;
      visit(range, (value, weight) => { if (matches(value)) total += weight; });
      return total;
    };
    const map = isArray(source) ? referenceArrays.get(source) : undefined;
    if (map) return map((reference, criterion) => countRange(this.singleRange(reference), criterion), this.arrayArgument(args[1], 'criterion'));
    const range = this.singleRange(source), criteria = this.arrayArgument(args[1], 'criterion');
    if (!isArray(criteria) || criteria.rows * criteria.columns === 1) return countRange(range, scalar(criteria));
    let count: ((criterion: Scalar) => number) | undefined;
    return mapFormulaArray(criteria, (array, position) => {
      const criterion = array.read(position);
      return (count ??= indexCountIfValues(read => visit(range, read), readDate))(criterion);
    });
  }

  private conditionalAggregate(name: string): Value {
    const multiple = name.endsWith('IFS'), countOnly = name.startsWith('COUNT');
    const args = this.arguments();
    const offset = Number(multiple && !countOnly), pairArguments = args.length - offset;
    if ((multiple ? pairArguments < 2 || pairArguments > 254 || pairArguments % 2 !== 0
      : args.length < 2 || args.length > 3) || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const readRange = (span: Argument) => this.argument(span, () => this.referenceRange(true));
    let results = offset ? readRange(args[0]) : undefined;
    const ranges: Reference[] = [], criterionArgs: Argument[] = [];
    for (let i = offset; i + 1 < args.length; i += 2) {
      ranges.push(readRange(args[i]));
      criterionArgs.push(args[i + 1]);
    }
    const first = ranges[0];
    const rows = first.lastRow - first.firstRow, columns = first.lastColumn - first.firstColumn;
    if (!multiple) {
      const start = args[2] ? readRange(args[2]) : first;
      // Single-criterion functions project the criteria shape from the result's top left.
      results = { ...start, lastRow: Math.min(MAX_ROW, start.firstRow + rows),
        lastColumn: Math.min(MAX_COLUMN, start.firstColumn + columns) };
    }
    if (multiple && [...ranges, ...(results ? [results] : [])].some(range =>
      range.lastRow - range.firstRow !== rows || range.lastColumn - range.firstColumn !== columns)) throw new FormulaError('#VALUE!');

    const readDate = (text: string) => this.criterionDate(text);
    const calculate = (values: Scalar[]) => this.conditionalAggregateResult(name, ranges.map((range, index) =>
      ({ range, matches: formulaCriterion(values[index], name === 'AVERAGEIFS', readDate) })), results);
    let cached: Map<string, number | FormulaError> | undefined;
    return this.liftScalar(criterionArgs, (read, single) => {
      const values = criterionArgs.map((_, index) => read(index));
      if (single) return calculate(values);
      // Repeated criterion tuples can share the sparse scan, including for array defaults.
      const length = values.reduce<number>((total, value) => total + (typeof value === 'string' ? value.length : 0), 0);
      const key = length <= 1024 && values.every(value => typeof value !== 'number' || Number.isFinite(value))
        ? JSON.stringify(values) : undefined;
      if (key === undefined) return calculate(values);
      const cache = cached ??= new Map();
      let result = cache.get(key);
      if (result === undefined) {
        result = captureError(() => calculate(values));
        if (key.length <= 1024 && cache.size < 256) cache.set(key, result);
      }
      if (result instanceof FormulaError) throw result;
      return result;
    }, null, 'criterion');
  }

  private conditionalAggregateResult(name: string, criteria: FormulaCriterion[], results?: Reference): number {
    const first = criteria[0].range;
    const rows = first.lastRow - first.firstRow + 1, columns = first.lastColumn - first.firstColumn + 1;
    const size = rows * columns;
    const matches = (r: number, c: number, before = criteria.length, skip = -1) => {
      for (let i = 0; i < before; i++) {
        if (i === skip) continue;
        const { range, matches } = criteria[i];
        const row = range.firstRow + r, column = range.firstColumn + c;
        let value: RangeValue;
        try { value = this.readCell({ sheet: range.sheet, firstRow: row, lastRow: row, firstColumn: column, lastColumn: column }); }
        catch (error) {
          if (!(error instanceof FormulaError)) throw error;
          value = error;
        }
        if (!matches(value)) return false;
      }
      return true;
    };
    const visitSpillMatches = (driver: FormulaArray, skip: number, qualifies: (value: RangeValue) => boolean,
      visit: (value: RangeValue, count: number) => void) => this.tryConditionalSpillScan?.(() => {
      const otherCriteria = criteria.filter((_, index) => index !== skip);
      const others = otherCriteria.map(clause => this.arrayFromRange?.(clause.range));
      if (!others.every((array): array is FormulaArray => array !== undefined)) return false;
      const test = (position: number) => matches(Math.floor(position / columns), position % columns, criteria.length, skip);
      const read = (position?: number) => captureError(() => driver.read(position));
      const scanOthers = () => {
        // A default that fails one criterion restricts matches to that criterion's occupied positions.
        const pivot = others.findIndex((array, index) => !otherCriteria[index].matches(captureError(() => array.read())));
        const candidates = pivot < 0 ? others : [others[pivot]];
        const iterator = mergeOccupiedPositions(candidates.flatMap(array =>
          array.dense ? [() => generatedArrayPositions(size)] : array.occupied))[Symbol.iterator]();
        return { iterator, next: iterator.next(), defaultsMatch: pivot < 0 };
      };
      let start = 0, defaultValue: RangeValue | undefined;
      let remaining: ReturnType<typeof scanOthers> | undefined;
      const addGap = (end: number) => {
        if (start >= end) return;
        if (defaultValue === undefined) defaultValue = read();
        const value = defaultValue;
        if (!qualifies(value)) return;
        const scan = remaining ??= scanOthers();
        let at = start;
        for (; !scan.next.done && scan.next.value < end; scan.next = scan.iterator.next()) {
          const position = scan.next.value;
          if (position < at) continue;
          if (scan.defaultsMatch && position > at) visit(value, position - at);
          if (test(position)) visit(value, 1);
          at = position + 1;
        }
        if (scan.defaultsMatch && end > at) visit(value, end - at);
      };
      // Test other criteria before reading the result at an explicitly occupied position.
      const positions = driver.dense ? generatedArrayPositions(size) : mergeOccupiedPositions(driver.occupied);
      for (const position of positions) {
        addGap(position);
        if (skip >= 0 || test(position)) {
          const value = read(position);
          if (qualifies(value) && (skip < 0 || test(position))) visit(value, 1);
        }
        start = position + 1;
      }
      addGap(size);
      return true;
    }) ?? false;
    if (!results) {
      let count = 0;
      const compact = criteria.length === 1 && this.arrayFromRange?.(first, true);
      if (compact) {
        visitFormulaArray(compact, (value, weight) => { if (criteria[0].matches(value)) count += weight; });
        return count;
      }
      const pivot = criteria.findIndex(criterion => !criterion.matches(null));
      if (size > 256) {
        // A criterion on ordinary stored cells can still drive the existing sparse scan.
        for (const index of pivot < 0 ? criteria.keys() : [pivot]) {
          const clause = criteria[index], spill = this.arrayFromRange?.(clause.range, true);
          if (!spill) continue;
          if (visitSpillMatches(spill, index, clause.matches, (_value, weight) => { count += weight; })) return count;
          count = 0;
          break;
        }
      }
      if (pivot >= 0) {
        const clause = criteria[pivot];
        this.visitCells(clause.range, (value, row, column) => {
          if (clause.matches(value) && matches(row - clause.range.firstRow, column - clause.range.firstColumn, criteria.length, pivot)) count++;
        });
      } else {
        count = (first.lastRow - first.firstRow + 1) * (first.lastColumn - first.firstColumn + 1);
        // Blank positions already match. Subtract an occupied position only at its first failing criterion.
        criteria.forEach((clause, i) => this.visitCells(clause.range, (value, row, column) => {
          if (!clause.matches(value) && matches(row - clause.range.firstRow, column - clause.range.firstColumn, i)) count--;
        }));
      }
      return count;
    }

    const target = results, average = name.startsWith('AVERAGE');
    const logicalValues = name === 'SUMIFS' || name === 'AVERAGEIFS';
    let count = 0, sum = 0, extreme: number | undefined;
    const add = (value: RangeValue, weight: number) => {
      if (value instanceof FormulaError) throw value;
      if (typeof value === 'boolean' && logicalValues) value = Number(value);
      if (typeof value !== 'number') return;
      count += weight;
      if (name === 'MINIFS') extreme = extreme === undefined ? value : Math.min(extreme, value);
      else if (name === 'MAXIFS') extreme = extreme === undefined ? value : Math.max(extreme, value);
      else sum += value * weight;
    };
    const spill = size > 256 && target.lastRow - target.firstRow + 1 === rows && target.lastColumn - target.firstColumn + 1 === columns
      && this.arrayFromRange?.(target, true);
    const visited = spill && visitSpillMatches(spill, -1, value => typeof value === 'number' || value instanceof FormulaError
      || logicalValues && typeof value === 'boolean', add);
    if (!visited) {
      count = sum = 0;
      extreme = undefined;
      this.visitCells(target, value => add(value, 1), (row, column) => matches(row - target.firstRow, column - target.firstColumn));
    }
    if (!average) return extreme ?? sum;
    if (!count) throw new FormulaError('#DIV/0!');
    return sum / count;
  }

  private referenceRange(completeArgument = false): Reference {
    return this.singleRange(this.referenceArgument(completeArgument));
  }

  private singleRange(value: FormulaOperand | undefined): Reference {
    if (value === undefined || !isReference(value) || value.areas.length !== 1) throw new FormulaError('#VALUE!');
    const area = value.areas[0];
    this.resolveSheetName?.(area.sheet);
    return area;
  }

  private databaseSummary(mode: number): Value {
    const args = this.arguments();
    if (args.length !== 3) throw new FormulaError('#VALUE!');
    const range = (arg: Argument) => this.argument(arg, () => this.referenceRange(true));
    const database = range(args[0]), criteria = range(args[2]);
    if (criteria.firstRow === criteria.lastRow) throw new FormulaError('#VALUE!');

    const cell = (source: Reference, row: number, column: number): Reference =>
      ({ sheet: source.sheet, firstRow: row, lastRow: row, firstColumn: column, lastColumn: column });
    const headers = new Map<string, number>();
    this.visitCells({ ...database, lastRow: database.firstRow }, (value, _row, column) => {
      if (value !== null && !(value instanceof FormulaError)) {
        const key = text(value).toLowerCase();
        if (!headers.has(key)) headers.set(key, column);
      }
    });
    const firstRow = database.firstRow + 1;
    const criteriaFields = new Map<number, number>();
    this.visitCells({ ...criteria, lastRow: criteria.firstRow }, (value, _row, column) => {
      if (value === null || value instanceof FormulaError) return;
      const field = headers.get(text(value).toLowerCase());
      if (field !== undefined) criteriaFields.set(column, field);
    });
    const filters = new Map<number, ((row: number | undefined) => boolean)[]>();
    const columns = new Set<number>();
    let formulaCriteria = false, criteriaBudget = MAX_DENSE_ARRAY_SCAN, formulaBudget: number;
    const addCriterion = (row: number, matches: (row: number | undefined) => boolean) => {
      if (criteriaBudget-- <= 0) {
        throw new FormulaCalculationLimit('Database criteria exceed the preview limit.');
      }
      const conditions = filters.get(row);
      if (conditions) conditions.push(matches);
      else filters.set(row, [matches]);
    };
    this.visitCells({ ...criteria, firstRow: criteria.firstRow + 1 }, (value, row, column) => {
      if (value === null) return;
      const field = criteriaFields.get(column);
      if (field === undefined) {
        addCriterion(row, () => false);
        return;
      }
      columns.add(field);
      const match = databaseCriterion(value);
      addCriterion(row, row => match(row === undefined ? null : captureError(() => this.readCell(cell(database, row, field)))));
    }, (row, column) => {
      if (criteriaFields.has(column)) return true;
      const source = cell(criteria, row, column);
      const formula = this.readFormula?.(source, true);
      const evaluate = this.evaluateDatabaseCriterion;
      if (!formula || !evaluate) return true;
      formulaCriteria = true;
      const translate = createFormulaTranslator(formula);
      addCriterion(row, row => {
        if (row === undefined) return false;
        if (formulaBudget-- <= 0) throw new FormulaCalculationLimit('Database formula criteria exceed the preview limit.');
        const result = captureError(() => evaluate(source, translate(row - firstRow, 0), name => {
          const column = headers.get(name.toLowerCase());
          return column === undefined ? undefined : cell(database, row, column);
        }));
        return result === true || (typeof result === 'number' && result !== 0);
      });
      return false;
    });
    const alternatives = [...filters.values()];
    const matchesAll = filters.size < criteria.lastRow - criteria.firstRow;
    const matches = (row?: number) => matchesAll || alternatives.some(conditions => conditions.every(test => test(row)));
    const summarize = (field: Scalar): Scalar => {
      formulaBudget = MAX_DENSE_ARRAY_SCAN;
      if (field === null && (mode === 2 || mode === 3)) {
        if (matchesAll || firstRow > database.lastRow) return database.lastRow - database.firstRow;
        let count = 0;
        if (formulaCriteria) {
          for (let row = firstRow; row <= database.lastRow; row++) if (matches(row)) count++;
        } else if (columns.size) {
          const defaultMatch = matches();
          count = defaultMatch ? database.lastRow - database.firstRow : 0;
          let previous = firstRow - 1;
          this.visitCells({ ...database, firstRow, firstColumn: Math.min(...columns), lastColumn: Math.max(...columns) },
            (_value, row) => {
              count += Number(matches(row)) - Number(defaultMatch);
              previous = row;
            }, (row, column) => row !== previous && columns.has(column));
        }
        return count;
      }
      const column = typeof field === 'string' ? headers.get(field.toLowerCase()) : typeof field === 'number' && Number.isInteger(field)
        ? database.firstColumn + field - 1 : undefined;
      if (column === undefined || column < database.firstColumn || column > database.lastColumn) throw new FormulaError('#VALUE!');
      const stats = numericSummary(mode);
      let result: RangeValue | undefined;
      if (firstRow <= database.lastRow) this.visitCells({ ...database, firstRow, firstColumn: column, lastColumn: column }, value => {
        if (mode) stats.add(value);
        else if (value !== null) {
          if (result !== undefined) throw new FormulaError('#NUM!');
          result = value;
        }
      }, row => matches(row));
      if (mode) return finiteMath(stats.result());
      if (result === undefined || result === '') throw new FormulaError('#VALUE!');
      if (result instanceof FormulaError) throw result;
      return result;
    };
    return args[1][0] === args[1][1] ? summarize(null) : this.liftScalar([args[1]], read => summarize(read(0)));
  }

  private deviation(absolute: boolean): number {
    const stats = numericSummary(11), inputs: StatisticalInput[] = [];
    for (const input of this.statisticalInputs()) {
      this.visitStatisticalInput(input, stats.add);
      if (absolute) inputs.push(input);
    }
    return finiteMath(stats.deviation(absolute ? add => {
      for (const input of inputs) this.visitStatisticalInput(input, add);
    } : undefined));
  }

  private shapeStatistic(name: string): number {
    const kurtosis = name === 'KURT', population = name === 'SKEW.P';
    const stats = numericSummary(7), inputs = [...this.statisticalInputs()];
    for (const input of inputs) this.visitStatisticalInput(input, stats.add);
    const count = stats.count, { scale, center, mean, variance } = stats.sampleMoments();
    if (count < (kurtosis ? 4 : 3) || !variance) throw new FormulaError('#DIV/0!');
    const deviation = Math.sqrt(population ? variance * ((count - 1) / count) : variance);
    const sum = compensatedSum(), power = kurtosis ? 4 : 3;
    // Reuse the scaled mean and variance, then sum the standardized central moment.
    for (const input of inputs) this.visitStatisticalInput(input, (value, weight) => {
      sum.add(((value / scale - center - mean) / deviation) ** power * (weight / count));
    });
    if (population) return sum.value;
    const correction = (count / (count - 1)) * (count / (count - 2));
    if (!kurtosis) return sum.value * correction;
    return sum.value * correction * ((count + 1) / (count - 3))
      - 3 * ((count - 1) / (count - 2)) * ((count - 1) / (count - 3));
  }

  private positiveMean(geometric: boolean): number {
    let count = 0, sum = 0, correction = 0, least = Infinity, greatest = 0, nonpositive = false;
    const add = (value: number, weight: number) => {
      if (value <= 0) { nonpositive = true; return; }
      if (geometric) {
        const term = Math.log(value) * weight - correction;
        const next = sum + term;
        correction = (next - sum) - term;
        sum = next;
      } else if (value < least) {
        // Scale reciprocals by the least observed value before adding a repeated group.
        sum = sum * (value / least) + weight;
      } else sum += least / value * weight;
      count += weight;
      least = Math.min(least, value);
      greatest = Math.max(greatest, value);
    };
    for (const input of this.statisticalInputs()) this.visitStatisticalInput(input, add);
    if (!count || nonpositive) throw new FormulaError('#NUM!');
    if (least === greatest) return least;
    return finiteMath(geometric ? Math.exp(sum / count) : least * (count / sum));
  }

  private commonInteger(multiple: boolean): number {
    const args = this.arguments();
    if (args.length > 255 || (args.length === 1 && args[0][0] === args[0][1])) throw new FormulaError('#VALUE!');
    let result = multiple ? 1 : 0;
    let invalid = false;
    const add = (input: RangeValue) => {
      if (input instanceof FormulaError) throw input;
      if (input === null || typeof input === 'boolean') throw new FormulaError('#VALUE!');
      const numeric = number(input);
      // Argument errors take precedence over a negative or out-of-range number.
      if (numeric < 0 || numeric > Number.MAX_SAFE_INTEGER || !Number.isFinite(numeric)) {
        invalid = true;
        return;
      }
      const value = Math.trunc(numeric);
      if (!multiple) result = greatestCommonDivisor(result, value);
      else if (!value) result = 0;
      else if (result && result <= Number.MAX_SAFE_INTEGER) result = result / greatestCommonDivisor(result, value) * value;
    };
    const addRangeValue = (value: RangeValue) => { if (value !== null) add(value); };
    for (const span of args) {
      const operand = span[0] === span[1] ? 0 : this.arrayOperand(span);
      if (isArray(operand)) visitFormulaArray(operand, addRangeValue);
      else if (isReference(operand)) {
        if (operand.isRange) for (const area of operand.areas) this.visitReferenceValues(area, addRangeValue);
        else add(this.intersectReference(operand));
      } else add(scalar(operand));
    }
    if (invalid || result > Number.MAX_SAFE_INTEGER) throw new FormulaError('#NUM!');
    return result;
  }

  private multinomial(): number {
    const args = this.arguments();
    if (args.length > 255 || args[0][0] === args[0][1]) throw new FormulaError('#VALUE!');
    let total = 0n, coefficient = 1n, invalid = false;
    const add = (value: RangeValue, weight = 1) => {
      if (value instanceof FormulaError) throw value;
      if (typeof value === 'boolean') throw new FormulaError('#VALUE!');
      const raw = this.arithmeticNumber(value);
      if (raw < 0 || !Number.isFinite(raw)) invalid = true;
      if (invalid) return;
      const count = BigInt(Math.trunc(excelTruncationInput(raw)));
      if (!count) return;
      // Every nonzero repetition increases the coefficient after the first term.
      while (weight-- > 0) {
        const next = captureError(() => binomialCoefficient(count, total, coefficient));
        if (next instanceof FormulaError) { invalid = true; return; }
        coefficient = next;
        total += count;
      }
    };
    for (const span of args) {
      if (span[0] === span[1]) continue;
      const operand = this.arrayOperand(span);
      if (isReference(operand)) for (const area of operand.areas) this.visitReferenceValues(area, add);
      else if (isArray(operand)) visitFormulaArray(operand, add);
      else add(scalar(operand));
    }
    if (invalid) throw new FormulaError('#NUM!');
    return Number(coefficient);
  }

  private *statisticalInputs(): Iterable<StatisticalInput> {
    const args = this.arguments();
    if (args.length > 255 || (args.length === 1 && args[0][0] === args[0][1])) throw new FormulaError('#VALUE!');
    for (const span of args) {
      if (span[0] === span[1]) continue;
      const operand = this.arrayOperand(span);
      if (isArray(operand) || isReference(operand)) yield operand;
      else if (typeof operand === 'string') yield readNumberText(operand, false) ?? this.arithmeticNumber(operand);
      else if (operand !== null) yield number(operand);
    }
  }

  private visitStatisticalInput(input: StatisticalInput, add: (value: number, weight: number) => void,
    deferNullError?: (error: FormulaError) => void): void {
    const visit = (value: RangeValue, weight: number) => {
      if (value instanceof FormulaError) {
        if (deferNullError && value.message === '#NULL!') deferNullError(value);
        else throw value;
      }
      if (typeof value === 'number') add(finiteMath(value), weight);
    };
    if (isArray(input)) visitFormulaArray(input, visit);
    else if (isReference(input)) for (const area of input.areas) this.visitReferenceValues(area, visit);
    else visit(input, 1);
  }

  private aggregate(name: string): Scalar {
    const squares = name === 'SUMSQ';
    if (squares && this.peek() === ')') throw new FormulaError('#VALUE!');
    const statistical = statisticalAggregateModes.has(name);
    const includeTextAndLogicals = statistical && name.endsWith('A');
    const logicalAggregate = name === 'AND' || name === 'OR' || name === 'XOR';
    const numeric = !logicalAggregate && name !== 'COUNTA' && name !== 'CONCAT';
    const previous = this.arrayContext;
    this.arrayContext ||= squares || statistical || logicalAggregate;
    try {
      return aggregateValues(name, add => {
        const visit = (operand: FormulaOperand | undefined) => {
          if (isArray(operand)) visitFormulaArray(operand, (value, weight) => add(value, true, weight));
          else if (operand !== undefined && isReference(operand)) {
            for (const area of operand.areas) this.visitReferenceValues(area, (value, weight) => add(value, true, weight));
          } else {
            const value = scalar(operand);
            add(numeric && typeof value === 'string'
              ? (includeTextAndLogicals ? readNumberText(value, false) : undefined) ?? this.arithmeticNumber(value)
              : value, false);
          }
        };
        if (name === 'COUNT') {
          for (const span of this.arguments()) {
            if (span[0] === span[1]) continue;
            captureError(() => visit(this.tokens[span[0]] === '{' ? this.arrayOperand(span) : this.operandArgument(span)));
          }
          return;
        }
        if (this.peek() !== ')') {
          do {
            const reference = this.referenceArgument();
            visit(reference === undefined ? this.expression() : reference);
          } while (this.peek() === ',' && this.take());
        }
        this.expect(')');
      });
    } finally { this.arrayContext = previous; }
  }

  private percentOf(): number {
    const args = this.arguments();
    if (args.length !== 2 || args.some(([start, end]) => start === end)) throw new FormulaError('#VALUE!');
    const sum = (span: Argument) => percentSum(add => {
      const operand = this.arrayOperand(span);
      const addRange = (value: RangeValue, weight: number) => add(value, true, weight);
      if (isReference(operand)) for (const area of operand.areas) this.visitReferenceValues(area, addRange);
      else if (isArray(operand)) visitFormulaArray(operand, addRange);
      else add(scalar(operand), false);
    });
    return percentRatio(sum(args[0]), sum(args[1]));
  }

  private visitReferenceValues(range: Reference, visit: (value: RangeValue, weight: number) => void): void {
    const compact = this.arrayFromRange?.(range, true);
    if (compact) visitFormulaArray(compact, visit);
    else this.visitCells(range, value => visit(value, 1));
  }

  private conditional(name: 'IF'): FormulaOperand;
  private conditional(name: 'IFERROR' | 'IFNA'): Value;
  private conditional(name: string): FormulaOperand | undefined {
    const args = this.arguments();
    const empty = ([first, last]: Argument) => first === last;
    const evaluate = (span: Argument) => this.argument(span, () => this.expression());
    const branch = (span?: Argument): Value => {
      if (!span) return false;
      if (empty(span)) return 0;
      const result = captureError(() => this.arrayArgument(span));
      return result instanceof FormulaError ? asArray(result) : result;
    };
    if (name === 'IF' && (args.length === 2 || args.length === 3)) {
      const condition = empty(args[0]) ? false : evaluate(args[0]);
      if (isArray(condition) && condition.rows * condition.columns > 1) {
        return elementwise([condition, branch(args[1]), branch(args[2])],
          read => logical(read(0)) ? read(1) : read(2));
      }
      const selected = logical(scalar(condition)) ? args[1] : args[2];
      if (!selected) return false;
      return empty(selected) ? 0 : this.operandArgument(selected);
    }
    if (args.some(empty)) throw new Error('Missing formula argument.');
    if ((name === 'IFERROR' || name === 'IFNA') && args.length === 2) {
      const catches = (error: unknown) => error instanceof FormulaError &&
        (name === 'IFERROR' || error.message.toUpperCase() === '#N/A');
      const recover = (value: RangeValue, fallback: () => Scalar) => {
        if (!(value instanceof FormulaError)) return value;
        if (!catches(value)) throw value;
        return fallback();
      };
      try {
        const value = evaluate(args[0]);
        if (isArray(value) && value.rows * value.columns > 1) {
          const alternative = branch(args[1]);
          if (!isArray(alternative) || alternative.rows * alternative.columns === 1) {
            return mapFormulaArray(value, (array, position) =>
              recover(captureError(() => array.read(position)), () => scalar(alternative)));
          }
          return elementwise([value, alternative], read => recover(captureError(() => read(0)), () => read(1)));
        }
        return scalar(value);
      }
      catch (error) {
        if (!catches(error)) throw error;
        return evaluate(args[1]);
      }
    }
    throw new Error('Invalid conditional arguments.');
  }

  private orderedConditional(hasSelector: boolean): FormulaOperand {
    const args = this.arguments();
    const first = hasSelector ? 1 : 0;
    const pairEnd = args.length - ((args.length - first) % 2);
    const isComparison = (index: number) => index >= first && index < pairEnd && (index - first) % 2 === 0;
    if (pairEnd < first + 2 || args.length > 254 || (!hasSelector && pairEnd !== args.length) ||
      args.some(([start, end], index) => start === end && !(hasSelector && isComparison(index)))) throw new FormulaError('#VALUE!');

    const pick = (read: (index: number) => Scalar) => {
      const selector = hasSelector ? read(0) : null;
      for (let index = first; index < pairEnd; index += 2) {
        const test = read(index);
        if (hasSelector ? compareFormulaValues(selector, test, '=') : logical(test)) return index + 1;
      }
      if (pairEnd < args.length) return pairEnd;
      throw new FormulaError('#N/A');
    };
    const operands = args.map(span => span[0] === span[1] ? 0 : captureError(() => this.arrayOperand(span)));
    const values = operands.map(operand => {
      if (operand instanceof FormulaError) return asArray(operand);
      const value = captureError(() => isReference(operand) ? this.arrayReference(operand)
        : isArray(operand) ? operand : scalar(operand));
      return value instanceof FormulaError ? asArray(value) : value;
    });
    const matrix = (value: Scalar | FormulaArray): value is FormulaArray => isArray(value) && value.rows * value.columns > 1;
    const matrices = values.filter(matrix);
    if (!matrices.length) {
      const index = pick(i => scalar(values[i])), operand = operands[index];
      return !(operand instanceof FormulaError) && isReference(operand) ? operand : scalar(values[index]) ?? 0;
    }
    const arrayTest = values.some((value, index) => (index < first || isComparison(index)) && matrix(value));
    if (!arrayTest) {
      const index = captureError(() => pick(i => scalar(values[i])));
      if (typeof index === 'number') {
        const operand = operands[index], value = values[index];
        // Keep the selected reference when no other argument expands its result shape.
        if (!(operand instanceof FormulaError) && isReference(operand) && isArray(value) &&
          matrices.every(array => array.rows <= value.rows && array.columns <= value.columns)) return operand;
      }
    }
    return elementwise(values, read => read(pick(read)) ?? 0);
  }

  private arguments(): Argument[] {
    const args: Argument[] = [];
    let start = this.index, depth = 0;
    for (;;) {
      const at = this.index, token = this.take();
      if (depth === 0 && (token === ',' || token === ')')) {
        args.push([start, at]);
        start = at + 1;
        if (token === ')') break;
      } else if (token === '(' || token === '{') depth++;
      else if (token === ')' || token === '}') depth--;
    }
    return args;
  }

  private argument<T>([first, last]: Argument, read: () => T): T {
    if (first === last) throw new FormulaError('#VALUE!');
    const at = this.index, end = this.end;
    this.index = first;
    this.end = last;
    try {
      const value = read();
      if (this.index !== last) throw new Error('Unsupported formula argument.');
      return value;
    } finally { this.index = at; this.end = end; }
  }

  private referenceArgument(definition = false): FormulaOperand | undefined {
    const ref = this.referenceAt(this.index);
    if (!ref) return undefined;
    const at = ref.end;
    if (at > this.end || (at === this.end ? !definition : this.tokens[at] !== ',' && this.tokens[at] !== ')')) return undefined;
    this.index = at;
    return this.referenceValue(ref);
  }

  private referenceValue(ref: ParsedReference, indirect = false): FormulaOperand {
    let operand = this.referenceTargetValue(ref.target, indirect);
    if (ref.trimMode !== undefined) {
      if (ref.lastSheet !== undefined || !isReference(operand)) throw new FormulaError('#VALUE!');
      operand = this.trimReference(operand, ref.trimMode, ref.trimMode);
    }
    if (ref.lastSheet !== undefined) {
      if (indirect || ref.spill || !isReference(operand)) throw new FormulaError('#REF!');
      const area = operand.areas[0];
      const names = area.sheet === undefined ? undefined : this.resolveSheetSpan?.(area.sheet, ref.lastSheet);
      if (!names?.length) throw new FormulaError('#REF!');
      return { areas: names.map(sheet => ({ ...area, sheet })), isRange: true, threeDimensional: true };
    }
    if (!ref.spill) return operand;
    const anchor = isReference(operand) && operand.areas.length === 1 ? operand.areas[0] : undefined;
    const range = anchor && anchor.firstRow === anchor.lastRow && anchor.firstColumn === anchor.lastColumn
      ? this.readSpillRange?.(anchor) : undefined;
    if (!range) throw new FormulaError('#REF!');
    return { areas: [range], isRange: true };
  }

  private referenceTargetValue(target: ReferenceTarget, indirect: boolean): FormulaOperand {
    if ('union' in target) return this.nested(() => this.arrayOperand(target.union));
    if ('intersection' in target) return this.referenceIntersection(target.intersection);
    if ('call' in target) {
      return this.argument(target.span, () => this.nested(() => {
        if (target.call === 'INDEX') return this.indexReference();
        if (target.call === 'XLOOKUP') return this.xlookup();
        if (target.call === 'CHOOSE') return this.chooseValue();
        if (target.call === 'IF') {
          const previous = this.spillArrayContext;
          this.spillArrayContext = true;
          try { return this.conditional('IF'); }
          finally { this.spillArrayContext = previous; }
        }
        if (target.call === 'IFS' || target.call === 'SWITCH') return this.orderedConditional(target.call === 'SWITCH');
        if (target.call === 'TRIMRANGE' || trimReferences.has(target.call)) return this.trimRange(trimReferences.get(target.call));
        return target.call === 'OFFSET' ? this.offset() : this.indirect();
      }));
    }
    if ('endpoints' in target) {
      const [left, right] = target.endpoints.map(ref => this.referenceValue(ref));
      if (!isReference(left) || !isReference(right) || left.threeDimensional || right.threeDimensional) throw new FormulaError('#VALUE!');
      const area = { ...left.areas[0] }, book = externalWorkbookId(area.sheet);
      if (left.areas.some(other => externalWorkbookId(other.sheet) !== book) ||
        right.areas.some(other => externalWorkbookId(other.sheet) !== book)) throw new FormulaError('#VALUE!');
      const sheet = this.resolveSheetName?.(area.sheet) ?? area.sheet;
      for (const source of [left, right]) for (const other of source.areas) {
        if ((this.resolveSheetName?.(other.sheet) ?? other.sheet) !== sheet) throw new FormulaError('#REF!');
        area.firstRow = Math.min(area.firstRow, other.firstRow);
        area.lastRow = Math.max(area.lastRow, other.lastRow);
        area.firstColumn = Math.min(area.firstColumn, other.firstColumn);
        area.lastColumn = Math.max(area.lastColumn, other.lastColumn);
      }
      return { areas: [area], isRange: true };
    }
    if ('specifier' in target) {
      const source = this.lookupTable?.(target.table, target.sheet);
      if (!source) throw new FormulaError('#REF!');
      return this.readTableReference(source, target.specifier);
    }
    if ('areas' in target) return target;
    if (this.letBindings && target.sheet === undefined) {
      const local = this.letBindings.get(bindingName(target.name));
      if (local instanceof FormulaError) throw local;
      if (local !== undefined) return local;
    }
    const value = this.lookupName?.(target.name, target.sheet);
    if (value !== undefined) return value;
    const source = externalWorkbookIndex.test(target.sheet ?? '') ? undefined : this.lookupTable?.(target.name, target.sheet ?? undefined);
    if (source) return this.readTableReference(source, '[]');
    if (target.invalidAddress || indirect) throw new FormulaError('#REF!');
    if (this.letBindings) throw new FormulaError('#NAME?');
    throw new UnresolvedFormulaName('Unsupported formula token.');
  }

  private readTableReference(source: TableReferenceSource, specifier: string): FormulaOperand {
    const value = tableReference(source, specifier);
    if (typeof value === 'string') throw new FormulaError(value);
    return value;
  }

  private referenceIntersection(parts: ParsedReference[]): ReferenceValue {
    const readAreas = (ref: ParsedReference) => {
      const value = this.referenceValue(ref);
      if (!isReference(value) || value.threeDimensional) throw new FormulaError('#VALUE!');
      return value.areas.map(area => ({ area, sheet: this.resolveSheetName?.(area.sheet) ?? area.sheet }));
    };
    let areas = readAreas(parts[0]), remaining = MAX_DENSE_ARRAY_SCAN;
    for (let i = 1; i < parts.length; i++) {
      const operand = readAreas(parts[i]);
      const overlaps: typeof areas = [];
      for (const { area: a, sheet } of areas) for (const { area: b, sheet: otherSheet } of operand) {
        if (--remaining < 0) throw new FormulaCalculationLimit('Reference intersection exceeds the preview scan limit.');
        if (sheet !== otherSheet) continue;
        const firstRow = Math.max(a.firstRow, b.firstRow), lastRow = Math.min(a.lastRow, b.lastRow);
        const firstColumn = Math.max(a.firstColumn, b.firstColumn), lastColumn = Math.min(a.lastColumn, b.lastColumn);
        if (firstRow > lastRow || firstColumn > lastColumn) continue;
        if (overlaps.length >= MAX_FORMULA_LENGTH) throw new FormulaCalculationLimit('Too many intersecting reference areas.');
        overlaps.push({ sheet, area: { sheet: a.sheet, firstRow, lastRow, firstColumn, lastColumn } });
      }
      if (!overlaps.length) throw new FormulaError('#NULL!');
      areas = overlaps;
    }
    const first = areas[0].area;
    return { areas: areas.map(({ area }) => area),
      isRange: areas.length > 1 || first.firstRow !== first.lastRow || first.firstColumn !== first.lastColumn };
  }

  private referenceAt(at: number, calculated = true, depth = 0): ParsedReference | undefined {
    const first = this.referenceRangeAt(at, calculated, depth);
    if (!first || !calculated || !this.tokens.spaces?.has(first.end)) return first;
    let intersection: ParsedReference[] | undefined;
    let end = first.end;
    while (end < this.end && this.tokens.spaces.has(end)) {
      const next = this.referenceRangeAt(end, true, depth);
      if (!next) break;
      (intersection ??= [first]).push(next);
      end = next.end;
    }
    return intersection ? { target: { intersection }, end } : first;
  }

  private referenceRangeAt(at: number, calculated: boolean, depth: number): ParsedReference | undefined {
    const left = this.referenceTermAt(at, calculated, depth);
    if (!left || !calculated || left.end >= this.end || this.tokens[left.end] !== ':') return left;
    const right = this.referenceTermAt(left.end + 1, true, depth);
    return right ? { target: { endpoints: [left, right] }, end: right.end } : left;
  }

  private referenceTermAt(at: number, calculated: boolean, depth: number): ParsedReference | undefined {
    if (at >= this.end) return undefined;
    if (depth >= MAX_NESTING) throw new Error('Formula nesting exceeds the preview limit.');
    const token = this.tokens[at], opening = at + 1 < this.end && this.tokens[at + 1] === '(';
    let ref: ParsedReference | undefined;
    if (opening && anchorArrayName.test(token)) {
      const anchor = this.referenceAt(at + 2, calculated, depth + 1);
      if (!anchor || anchor.end >= this.end || this.tokens[anchor.end] !== ')') return undefined;
      ref = { ...anchor, end: anchor.end + 1, spill: true };
    } else if (calculated && token === '(') {
      const inner = this.referenceAt(at + 1, true, depth + 1);
      if (inner && inner.end < this.end && this.tokens[inner.end] === ')') ref = { ...inner, end: inner.end + 1 };
      else ref = this.referenceUnionAt(at);
    } else {
      ref = calculated && opening ? this.referenceCallAt(at) : undefined;
      if (!ref && (!opening || !formulaName.test(token) || (cellRef.test(token) && this.tokens.spaces?.has(at + 1)))) {
        ref = this.referenceTargetAt(at, calculated);
      }
    }
    return ref && ref.end < this.end && this.tokens[ref.end] === '#' ? { ...ref, end: ref.end + 1, spill: true } : ref;
  }

  private referenceUnionAt(at: number): ParsedReference | undefined {
    let depth = 0, union = false;
    for (let end = at + 1; end < this.end; end++) {
      const token = this.tokens[end];
      if (token === ')' && !depth) return union ? { target: { union: [at + 1, end] }, end: end + 1 } : undefined;
      if (token === '(' || token === '{') depth++;
      else if (token === ')' || token === '}') depth--;
      else if (token === ',' && !depth) union = true;
    }
  }

  private referenceCallAt(at: number): ParsedReference | undefined {
    const match = referenceFunctionName.exec(this.tokens[at]);
    if (!match) return undefined;
    for (let close = at + 2, depth = 1; close < this.end; close++) {
      const token = this.tokens[close];
      if (token === '(') depth++;
      else if (token === ')' && --depth === 0) {
        return { target: { call: match[1].toUpperCase(), span: [at + 2, close + 1] }, end: close + 1 };
      }
    }
  }

  private referenceTargetAt(at: number, calculated = false): ParsedReference | undefined {
    const book = this.tokens[at];
    if ((book === '[0]' || externalWorkbookIndex.test(book)) && this.tokens[at + 1] === '!') {
      const name = this.tokens[at + 2] ?? '';
      if (at + 3 <= this.end && formulaName.test(name)) return { target: { name, sheet: book === '[0]' ? null : book }, end: at + 3 };
      return undefined;
    }
    let sheet: string | undefined, lastSheet: string | undefined;
    if (this.origin && this.tokens[at] === '!') {
      sheet = this.origin.currentSheet;
      at++;
    } else if (this.tokens[at + 1] === ':' && this.tokens[at + 3] === '!') {
      sheet = sheetName(this.tokens[at]);
      lastSheet = sheetName(this.tokens[at + 2]);
      at += 4;
    } else if (this.tokens[at + 1] === '!') {
      const qualifier = this.tokens[at], colon = qualifier.startsWith("'") ? qualifier.indexOf(':') : -1;
      if (colon >= 0) {
        sheet = sheetName(qualifier.slice(0, colon) + "'");
        lastSheet = sheetName("'" + qualifier.slice(colon + 1));
      } else sheet = sheetName(qualifier);
      at += 2;
    }
    if (lastSheet !== undefined && externalWorkbookId(sheet) !== externalWorkbookId(lastSheet)) throw new FormulaError('#VALUE!');
    const first = this.tokens[at] ?? '';
    if (first.startsWith('[') && lastSheet === undefined) return { target: { specifier: first, sheet }, end: at + 1 };
    const next = this.tokens[at + 1];
    if (lastSheet === undefined && next?.startsWith('[') && formulaName.test(first) && at + 2 <= this.end) {
      return { target: { table: first, specifier: next, sheet }, end: at + 2 };
    }
    const right = this.tokens[at + 2] ?? '';
    const localEndpoint = calculated && next === ':' && this.letBindings && !(columnRef.test(first) && columnRef.test(right))
      && (this.letBindings.has(bindingName(right)) || (sheet === undefined && this.letBindings.has(bindingName(first))));
    const trimMode = trimOperators.get(next);
    const calculatedEndpoint = right === '(' || (this.tokens[at + 3] === '(' &&
      (anchorArrayName.test(right) || referenceFunctionName.test(right)));
    const isRange = at + 1 < this.end && (trimMode !== undefined ||
      (next === ':' && (!calculated || (!localEndpoint && !calculatedEndpoint))));
    let end = at + 1, last = first;
    if (isRange) {
      end++;
      if (this.tokens[end + 1] === '!') {
        const secondSheet = sheetName(this.tokens[end]);
        if (externalWorkbookId(sheet) !== externalWorkbookId(secondSheet)) throw new FormulaError('#VALUE!');
        if (lastSheet !== undefined || !sheet || sheet.toLowerCase() !== secondSheet.toLowerCase()) throw new Error('Unsupported range sheets.');
        end += 2;
      }
      last = this.tokens[end++] ?? '';
    }
    if (end > this.end) return undefined;
    if (/^#REF!$/i.test(first) || /^#REF!$/i.test(last)) throw new FormulaError('#REF!');
    const firstCell = cellRef.exec(first), lastCell = isRange ? cellRef.exec(last) : firstCell;
    let bounds: Reference;
    if (firstCell && lastCell) {
      const a = parseCellRef(first.replace(/\$/g, '')), b = isRange ? parseCellRef(last.replace(/\$/g, '')) : { ...a };
      if (lastSheet === undefined && !isRange && formulaName.test(first) && (a.row > MAX_ROW || a.column > MAX_COLUMN)) {
        return { target: { name: first, sheet, invalidAddress: true }, end };
      }
      if (Math.max(a.row, b.row) > MAX_ROW || Math.max(a.column, b.column) > MAX_COLUMN) throw new FormulaError('#REF!');
      if (this.origin) {
        if (!firstCell[1]) a.column = relativeCoordinate(a.column, this.origin.column, MAX_COLUMN);
        if (!lastCell[1]) b.column = relativeCoordinate(b.column, this.origin.column, MAX_COLUMN);
        if (!firstCell[2]) a.row = relativeCoordinate(a.row, this.origin.row, MAX_ROW);
        if (!lastCell[2]) b.row = relativeCoordinate(b.row, this.origin.row, MAX_ROW);
      }
      bounds = { sheet, firstRow: Math.min(a.row, b.row), lastRow: Math.max(a.row, b.row),
        firstColumn: Math.min(a.column, b.column), lastColumn: Math.max(a.column, b.column) };
    } else if (isRange && columnRef.test(first) && columnRef.test(last)) {
      let a = columnNameToIndex(first.replace('$', '')), b = columnNameToIndex(last.replace('$', ''));
      if (Math.max(a, b) > MAX_COLUMN) throw new FormulaError('#REF!');
      if (this.origin) {
        if (!first.startsWith('$')) a = relativeCoordinate(a, this.origin.column, MAX_COLUMN);
        if (!last.startsWith('$')) b = relativeCoordinate(b, this.origin.column, MAX_COLUMN);
      }
      bounds = { sheet, firstRow: 1, lastRow: MAX_ROW, firstColumn: Math.min(a, b), lastColumn: Math.max(a, b) };
    } else if (isRange && rowRef.test(first) && rowRef.test(last)) {
      let a = Number(first.replace('$', '')), b = Number(last.replace('$', ''));
      if (Math.max(a, b) > MAX_ROW) throw new FormulaError('#REF!');
      if (this.origin) {
        if (!first.startsWith('$')) a = relativeCoordinate(a, this.origin.row, MAX_ROW);
        if (!last.startsWith('$')) b = relativeCoordinate(b, this.origin.row, MAX_ROW);
      }
      bounds = { sheet, firstRow: Math.min(a, b), lastRow: Math.max(a, b), firstColumn: 1, lastColumn: MAX_COLUMN };
    } else if (lastSheet === undefined && !isRange && formulaName.test(first) && (sheet !== undefined || !/^(?:TRUE|FALSE)$/i.test(first))) {
      return { target: { name: first, sheet }, end };
    } else return undefined;
    if (this.origin && bounds.sheet === undefined) bounds.sheet = this.origin.sheet;
    return { target: { areas: [bounds], isRange }, end, lastSheet, trimMode };
  }

  private nested<T>(run: () => T): T {
    if (this.depth >= MAX_NESTING) throw new Error('Formula nesting exceeds the preview limit.');
    this.depth++;
    try { return run(); }
    finally { this.depth--; }
  }

  private peek(): string { return this.index < this.end ? this.tokens[this.index] : ''; }
  private take(): string {
    const token = this.peek();
    if (!token) throw new Error('Unexpected end of formula.');
    this.index++;
    return token;
  }
  private expect(token: string): void {
    if (this.take() !== token) throw new Error('Expected ' + token + '.');
  }
}

function r1c1ToA1(value: string, position?: { row: number; column: number }): string | undefined {
  const spill = value.endsWith('#');
  const points = (spill ? value.slice(0, -1) : value).split(':');
  if (points.length > 2) return undefined;
  const axis = (source: string | undefined, current: number | undefined, limit: number): number => {
    if (source === undefined) return 0;
    const value = !source || source[0] === '[' ? (current ?? NaN) + Number(source.slice(1, -1)) : Number(source);
    if (!(value >= 1 && value <= limit)) throw new FormulaError('#REF!');
    return value;
  };
  const addresses = [];
  for (const point of points) {
    const end = point.lastIndexOf('!') + 1;
    const match = /^(?:R(\[[+-]?\d+\]|\d*)(?:C(\[[+-]?\d+\]|\d*))?|C(\[[+-]?\d+\]|\d*))$/i.exec(point.slice(end).trim());
    if (!match) return undefined;
    const row = axis(match[1], position?.row, MAX_ROW), column = axis(match[2] ?? match[3], position?.column, MAX_COLUMN);
    const address = (column ? columnIndexToName(column) : '') + (row || '');
    addresses.push(point.slice(0, end) + address + (points.length === 1 && (!row || !column) ? ':' + address : ''));
  }
  return addresses.join(':') + (spill ? '#' : '');
}

function atOffset(range: Reference, r: number, c: number): Reference {
  const row = range.firstRow + r, column = range.firstColumn + c;
  return { sheet: range.sheet, firstRow: row, lastRow: row, firstColumn: column, lastColumn: column };
}

function lookupShape(source: LookupArea): Pick<FormulaArray, 'rows' | 'columns'> {
  return 'occupied' in source ? source : {
    rows: source.lastRow - source.firstRow + 1, columns: source.lastColumn - source.firstColumn + 1
  };
}

function validateLookupModes(match: number, search: number): void {
  if (![0, -1, 1, 2, 3].includes(match) || ![1, -1, 2, -2].includes(search)
    || (match === 3 && Math.abs(search) === 2)) throw new FormulaError('#VALUE!');
}

function arrayLookupKeys(array: FormulaArray): VisitLookupKeys {
  const read = (position?: number) => captureError(() => array.read(position));
  let gap: RangeValue | undefined;
  const readGap = () => gap === undefined ? (gap = read()) : gap;
  let remaining = MAX_DENSE_ARRAY_SCAN;
  return (first, last, reverse, visit) => {
    const step = reverse ? -1 : 1;
    let next = reverse ? last : first;
    if (array.dense) {
      for (; next >= first && next <= last; next += step) {
        if (--remaining < 0) throw new FormulaCalculationLimit('Dense lookup array exceeds the preview scan limit.');
        if (visit(read(next), next) === false) return;
      }
      return;
    }
    const vertical = array.columns === 1, size = last - first + 1;
    const window = array.occupiedInWindow?.(vertical ? first : 0, vertical ? 0 : first,
      vertical ? size : 1, vertical ? 1 : size, reverse);
    const occupied = window ?? mergeOccupiedPositions(array.occupied);
    const positions = reverse && !window ? [...occupied].reverse() : occupied;
    for (const offset of positions) {
      const position = window ? first + offset : offset;
      if (reverse ? position > last : position < first) continue;
      if (reverse ? position < first : position > last) break;
      // Equal unstored values cannot improve a match after the first position in their gap.
      if (position !== next && visit(readGap(), next) === false) return;
      if (visit(read(position), position) === false) return;
      next = position + step;
    }
    if (next >= first && next <= last) visit(readGap(), next);
  };
}

function findArrayLookup(array: FormulaArray, key: Scalar, match: number, search: number): number | undefined {
  const length = array.rows * array.columns, visitKeys = arrayLookupKeys(array);
  if (key === null) {
    let blank: number | undefined;
    visitKeys(0, length - 1, search === -1, (value, index) => {
      if (value === null) { blank = index; return false; }
    });
    return blank;
  }
  return findLookupIndex(key, length, visitKeys, match, search);
}

const externalWorkbookPrefix = /^\[[1-9]\d*\]/;
const externalWorkbookIndex = /^\[[1-9]\d*\]$/;

function externalWorkbookId(name: string | undefined): string | undefined {
  return name?.startsWith('[') ? externalWorkbookPrefix.exec(name)?.[0] : undefined;
}

function sheetName(token: string): string {
  const quoted = token.startsWith("'");
  if (quoted || externalWorkbookPrefix.test(token)) {
    const name = quoted ? token.slice(1, -1).replace(/''/g, "'") : token;
    const label = name.replace(externalWorkbookPrefix, '');
    if (label && !/[:[\]]/.test(label)) return name;
  } else if (formulaName.test(token)) return token;
  throw new Error('Unsupported sheet reference.');
}

function relativeCoordinate(value: number, origin: number, limit: number): number {
  // Named formula coordinates are serialized relative to A1 and wrap at the grid boundary.
  return (value + origin - 2) % limit + 1;
}

export function isLambda(value: unknown): value is FormulaLambda {
  return value !== null && typeof value === 'object' && 'invoke' in value;
}

function scalar(value: Value): Scalar {
  if (isLambda(value)) throw new FormulaError('#CALC!');
  if (isArray(value)) {
    if (value.implicitFirst || (value.rows === 1 && value.columns === 1)) return value.read(0);
    throw new Error('Range cannot be used as a scalar.');
  }
  if (value === undefined) throw new Error('Range cannot be used as a scalar.');
  return value;
}

function isArray(value: unknown): value is FormulaArray {
  return value !== null && typeof value === 'object' && 'occupied' in value;
}

function asArray(value: Scalar | FormulaArray | FormulaError): FormulaArray {
  if (value instanceof FormulaError) return { rows: 1, columns: 1, occupied: [], read: () => { throw value; } };
  return isArray(value) ? value : { rows: 1, columns: 1, occupied: [], read: () => value };
}

function blankToZero(array: FormulaArray, position?: number): Scalar {
  return array.read(position) ?? 0;
}

function checkType(name: string, input: RangeValue): boolean | number {
  const value = typeof input === 'number' && !Number.isFinite(input) ? new FormulaError('#NUM!') : input;
  switch (name) {
    case 'ISBLANK': return value === null;
    case 'ISLOGICAL': return typeof value === 'boolean';
    case 'ISNUMBER': return typeof value === 'number';
    case 'ISTEXT': return typeof value === 'string';
    case 'ISNONTEXT': return typeof value !== 'string';
    case 'ISNA': return value instanceof FormulaError && value.message.toUpperCase() === '#N/A';
    case 'ISERR': return value instanceof FormulaError && value.message.toUpperCase() !== '#N/A';
    case 'ERROR.TYPE': {
      if (value instanceof FormulaError) {
        const code = value.message.toUpperCase();
        if (code === '#GETTING_DATA') return 8;
        const index = classicErrors.indexOf(code);
        if (index >= 0) return index + 1;
      }
      throw new FormulaError('#N/A');
    }
    default: return value instanceof FormulaError;
  }
}

function bindingName(name: string): string {
  return name.replace(/^_xlpm\./i, '').toLowerCase();
}

function validBindingName(name: string): boolean {
  if (!formulaName.test(name) || name.length > 255 || /^(?:r|c|r\d*c\d*|true|false)$/i.test(name)) return false;
  const address = cellRef.test(name) ? parseCellRef(name.toUpperCase()) : undefined;
  return !address || address.row > MAX_ROW || address.column > MAX_COLUMN;
}

function memoizeArrayPosition(array: FormulaArray): FormulaArray {
  let previousPosition: number | undefined;
  let value: RangeValue | undefined;
  return { ...array, read(position) {
    if (value === undefined || previousPosition !== position) {
      value = captureError(() => array.read(position));
      previousPosition = position;
    }
    if (value instanceof FormulaError) throw value;
    return value;
  } };
}

function visitFormulaArray(array: FormulaArray, visit: (value: RangeValue, count: number) => void): void {
  const size = array.rows * array.columns;
  let next = 0, gap: RangeValue | undefined;
  const addGap = (count: number) => {
    if (!count) return;
    if (gap === undefined) gap = captureError(() => array.read());
    visit(gap, count);
  };
  const positions = array.dense ? generatedArrayPositions(size) : mergeOccupiedPositions(array.occupied);
  for (const position of positions) {
    addGap(position - next);
    visit(captureError(() => array.read(position)), 1);
    next = position + 1;
  }
  addGap(size - next);
}

function* occupiedAxis(array: FormulaArray, byRow: boolean): Iterable<number> {
  const positions = mergeOccupiedPositions(array.occupied);
  if (!byRow) {
    const columns = new Set<number>();
    for (const position of positions) columns.add(position % array.columns);
    yield* [...columns].sort((a, b) => a - b);
    return;
  }
  let previous = -1;
  for (const position of positions) {
    const row = Math.floor(position / array.columns);
    if (row !== previous) yield previous = row;
  }
}

function readTextDelimiters(delimiter: Scalar | FormulaArray): Set<string> {
  const delimiters = new Set<string>();
  let length = 0;
  const add = (value: RangeValue) => {
    if (value instanceof FormulaError) throw value;
    const literal = text(value);
    if (delimiters.has(literal)) return;
    length += literal.length;
    if (length > MAX_TEXT_LENGTH) throw new FormulaCalculationLimit('Text delimiter list exceeds the preview limit.');
    delimiters.add(literal);
  };
  if (isArray(delimiter)) visitFormulaArray(delimiter, add);
  else add(delimiter);
  return delimiters;
}

function reverseText(value: string): string { return [...value].reverse().join(''); }

function textDelimiterPattern(delimiters: Set<string>, insensitive: boolean, backwards = false): RegExp {
  const pattern = [...delimiters].sort((a, b) => b.length - a.length)
    .map(value => (backwards ? reverseText(value) : value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(pattern, insensitive ? 'giu' : 'gu');
}

function sortOrder(value: number): 1 | -1 {
  if (value !== 1 && value !== -1) throw new FormulaError('#VALUE!');
  return value;
}

function sortFormulaArray(source: FormulaArray, byRow: boolean, inputs: readonly SortKey[]): FormulaArray {
  const count = byRow ? source.rows : source.columns;
  const occupied = new Set<number>();
  let denseBudget = MAX_DENSE_ARRAY_SCAN;
  const keys = inputs.map(({ array, order }) => {
    if (array.dense && (denseBudget -= count) < 0) throw new FormulaCalculationLimit('Dense sort keys exceed the preview scan limit.');
    const values = new Map<number, RangeValue>();
    const positions = array.dense ? generatedArrayPositions(count) : mergeOccupiedPositions(array.occupied);
    for (const index of positions) {
      const value = captureError(() => array.read(index));
      values.set(index, value);
      occupied.add(index);
    }
    const gap = values.size < count ? captureError(() => array.read()) : null;
    return { values, gap, order };
  });
  const compareValues = formulaSortComparator();
  const compare = (left?: number, right?: number): number => {
    for (const { values, gap, order } of keys) {
      const leftValue = left === undefined ? undefined : values.get(left);
      const rightValue = right === undefined ? undefined : values.get(right);
      const a = leftValue === undefined ? gap : leftValue, b = rightValue === undefined ? gap : rightValue;
      const sign = compareValues(a, b, order);
      if (sign) return sign;
    }
    return 0;
  };
  const ordered: number[] = [];
  let leading = 0;
  for (const position of occupied) {
    const sign = occupied.size === count ? 1 : compare(position);
    if (sign) ordered.push(position);
    if (sign < 0) leading++;
  }
  ordered.sort((a, b) => compare(a, b) || a - b);
  return mapFormulaArray(reorderArray(source, byRow, ordered, leading), blankToZero);
}

function elementwise(values: Value[], evaluate: (read: (index: number) => Scalar) => Scalar): Scalar | FormulaArray {
  const arrays = values.filter(isArray);
  if (!arrays.length) return evaluate(index => scalar(values[index]));
  let rows = 1, columns = 1;
  for (const array of arrays) {
    rows = Math.max(rows, array.rows);
    columns = Math.max(columns, array.columns);
  }
  const inputs = arrays.some(array => array.rows !== rows || array.columns !== columns)
    ? values.map(value => isArray(value) ? expandFormulaArray(value, rows, columns) : value) : values;
  const expanded = inputs === values ? arrays : inputs.filter(isArray);
  const dense = expanded.some(array => array.dense);
  const occupied = dense ? [] : [...new Set(expanded.flatMap(array => array.occupied))];
  const windowed = occupied.length && expanded.every(array => array.occupiedInWindow || !array.occupied.length);
  return {
    rows, columns, dense,
    zeroForBlanks: arrays.some(array => array.zeroForBlanks && (rows * columns === 1 || array.rows * array.columns > 1)),
    implicitFirst: arrays.every(array => array.implicitFirst),
    read: position => evaluate(index => {
      const value = inputs[index];
      return isArray(value) ? value.read(position) : scalar(value);
    }),
    occupied,
    occupiedInWindow: windowed ? (row, column, rows, columns, reverse) => mergeOccupiedPositions(expanded.flatMap(array =>
      array.occupiedInWindow ? [() => array.occupiedInWindow!(row, column, rows, columns, reverse)] : []), reverse) : undefined,
    slice: expanded.some(array => array.slice) ? (row, column, rows, columns) => elementwise(inputs.map(value =>
      isArray(value) ? sliceArray(value, row, column, rows, columns) : value), evaluate) as FormulaArray : undefined
  };
}

function randomGrid(rows: number, columns: number, source: () => number, select = (fraction: number) => fraction): FormulaArray {
  let seed: bigint | undefined;
  // SplitMix64 generates each position directly, so repeated reads need no sample cache.
  return { rows, columns, dense: true, occupied: [], read(position) {
    if (position === undefined) return null;
    // Spill geometry can be established before drawing a random value.
    seed ??= BigInt(Math.floor(source() * 2 ** 53));
    let value = BigInt.asUintN(64, seed + BigInt(position + 1) * 0x9e3779b97f4a7c15n);
    value = BigInt.asUintN(64, (value ^ (value >> 30n)) * 0xbf58476d1ce4e5b9n);
    value = BigInt.asUintN(64, (value ^ (value >> 27n)) * 0x94d049bb133111ebn);
    return select(Number((value ^ (value >> 31n)) >> 11n) / 2 ** 53);
  } };
}

function randomDecimal(minimum: number, maximum: number, fraction: number): number {
  const span = maximum - minimum;
  return Number.isFinite(span) ? minimum + span * fraction : minimum * (1 - fraction) + maximum * fraction;
}

function randomInteger(minimum: number, maximum: number, fraction: number): number {
  const count = maximum - minimum + 1;
  const value = Number.isFinite(count) ? minimum + Math.floor(count * fraction) : randomDecimal(minimum, maximum, fraction);
  return Math.min(maximum, value);
}

function aggregateValues(name: string, feed: (add: (value: RangeValue, fromReference: boolean, weight?: number) => void) => void): Scalar {
  const mode = statisticalAggregateModes.get(name);
  if (mode !== undefined) {
    const stats = numericSummary(mode), includeTextAndLogicals = name.endsWith('A');
    feed((value, fromReference, weight) => {
      if (value === null) return;
      if (fromReference && includeTextAndLogicals && typeof value === 'string') stats.add(0, weight);
      else if (!(value instanceof FormulaError) && (!fromReference || (includeTextAndLogicals && typeof value === 'boolean'))) {
        stats.add(number(value), weight);
      } else stats.add(value, weight);
    });
    const result = stats.result();
    if (!Number.isFinite(result)) throw new FormulaError('#NUM!');
    return result;
  }
  let sum = 0, product = 1, count = 0, min = Infinity, max = -Infinity, length = 0;
  let trueCount = 0, anyFalse = false;
  let invalidLogical: FormulaError | undefined;
  const exclusive = name === 'XOR', logicalAggregate = exclusive || name === 'AND' || name === 'OR';
  const strings: string[] = [];
  const add = (value: Scalar | FormulaError, fromReference: boolean, weight = 1) => {
    if (value === null) return;
    if (name === 'COUNTA') { count += weight; return; }
    if (value instanceof FormulaError) {
      if (name === 'COUNT') return;
      throw value;
    }
    if (logicalAggregate) {
      if (fromReference && typeof value === 'string') return;
      const truth = typeof value === 'string' ? captureError(() => logical(value)) : Boolean(value);
      // XOR reports invalid scalar text after checking for worksheet errors.
      if (truth instanceof FormulaError) {
        if (exclusive) invalidLogical = truth;
      } else if (truth) trueCount += weight;
      else anyFalse = true;
      return;
    }
    if (name === 'CONCAT') {
      const piece = text(value);
      length += piece.length * weight;
      checkTextLength(length);
      if (piece) strings.push(weight === 1 ? piece : piece.repeat(weight));
      return;
    }
    if (typeof value !== 'number' && fromReference) return;
    if (name === 'COUNT' && typeof value === 'string' && !numericText(value)) return;
    const n = typeof value === 'number' ? value : number(value);
    count += weight;
    if (name === 'SUM' || name === 'AVERAGE') sum += n * weight;
    else if (name === 'SUMSQ') sum += n * weight * n;
    else if (name === 'PRODUCT') product *= n ** weight;
    else if (name === 'MIN') min = Math.min(min, n);
    else if (name === 'MAX') max = Math.max(max, n);
  };
  feed(add);
  switch (name) {
    case 'COUNT': case 'COUNTA': return count;
    case 'PRODUCT': return count ? product : 0;
    case 'MIN': return count ? min : 0;
    case 'MAX': return count ? max : 0;
    case 'CONCAT': return strings.join('');
    case 'AND': case 'OR': case 'XOR':
      if (invalidLogical) throw invalidLogical;
      if (!trueCount && !anyFalse) throw new FormulaError('#VALUE!');
      return exclusive ? trueCount % 2 === 1 : name === 'AND' ? !anyFalse : trueCount > 0;
    case 'AVERAGE':
      if (!count) throw new FormulaError('#DIV/0!');
      return sum / count;
    case 'SUMSQ':
      if (!Number.isFinite(sum)) throw new FormulaError('#NUM!');
      return sum;
    default: return sum;
  }
}

function percentSum(feed: Parameters<typeof aggregateValues>[1]): number {
  try { return finiteMath(number(aggregateValues('SUM', feed))); }
  catch (error) {
    if (error instanceof FormulaError && error.message !== '#CALC!') throw new FormulaError('#NUM!');
    throw error;
  }
}

function percentRatio(subset: number, total: number): number {
  if (!total) throw new FormulaError('#DIV/0!');
  return finiteMath(subset / total);
}

function compensatedSum() {
  let sum = 0, correction = 0;
  return {
    add(value: number) {
      const term = value - correction, next = sum + term;
      correction = (next - sum) - term;
      sum = next;
    },
    get value() { return sum; }
  };
}

function modeFrequencies() {
  const counts = new Map<number, number>();
  let maximum = 0;
  return {
    add(value: number, weight: number) {
      const count = (counts.get(value) ?? 0) + weight;
      counts.set(value, count);
      maximum = Math.max(maximum, count);
    },
    *results() {
      if (maximum < 2) throw new FormulaError('#N/A');
      // Ties follow the order in which values first appeared.
      for (const [value, count] of counts) if (count === maximum) yield value;
    }
  };
}

function numericSummary(mode: number, ignoreErrors = false) {
  let count = 0, sum = 0, product = 1, min = Infinity, max = -Infinity;
  let averageOverflow = false;
  let scale = 0, center = 0, mean = 0, squaredDistance = 0;
  const frequencies = mode === 13 ? modeFrequencies() : undefined;
  const values = mode >= 12 && !frequencies ? [] as number[] : undefined;
  const gaps = values ? new Map<number, number>() : undefined;
  let readRank: ((rank: number) => number) | undefined;
  const rankValue = (rank: number) => {
    readRank ??= weightedRankReader(values!.sort((a, b) => a - b), gaps!);
    return readRank(rank);
  };
  return {
    get count() { return count; },
    get storedValues() { return (values?.length ?? 0) + (gaps?.size ?? 0); },
    rankValue,
    trimmedMean(trim: number): number {
      const low = rankValue(trim), high = rankValue(count - trim - 1);
      if (low === high) return low;
      const sorted = values!;
      const left = firstAfter(sorted.length, i => sorted[i] <= low);
      const right = firstAfter(sorted.length, i => sorted[i] < high);
      let lowCount = left, highCount = sorted.length - right;
      const scale = Math.max(Math.abs(low), Math.abs(high)), sum = compensatedSum();
      for (let i = left; i < right; i++) sum.add(sorted[i] / scale);
      for (const [value, weight] of gaps!) {
        if (value <= low) lowCount += weight;
        else if (value >= high) highCount += weight;
        else sum.add(value / scale * weight);
      }
      // Boundary values may straddle a cutoff, including values repeated by sparse gaps.
      sum.add(low / scale * (lowCount - trim));
      sum.add(high / scale * (highCount - trim));
      const normalized = sum.value / (count - 2 * trim);
      return Math.max(-1, Math.min(1, normalized)) * scale;
    },
    sampleMoments() {
      return { degrees: count - 1, scale, center, mean, variance: squaredDistance / (count - 1) };
    },
    zTestScore(target: number, deviation?: number): number {
      if (!count) throw new FormulaError('#N/A');
      if (count < 2 || (deviation === undefined && !squaredDistance)) throw new FormulaError('#DIV/0!');
      // Keep the difference and deviation in common units to avoid overflow.
      const unit = Math.max(scale, Math.abs(target), deviation ?? 0);
      const ratio = scale / unit, offset = target - center * scale;
      const delta = (Number.isFinite(offset) ? offset / unit : target / unit - center * ratio) - mean * ratio;
      const spread = deviation === undefined ? Math.sqrt(squaredDistance / (count - 1)) * ratio : deviation / unit;
      // The upper probability is the lower tail evaluated at the opposite z statistic.
      return delta ? delta / spread * Math.sqrt(count) : 0;
    },
    deviation(visit?: (add: (value: number, weight: number) => void) => void): number {
      if (!count) throw new FormulaError('#NUM!');
      if (!visit) return squaredDistance * scale * scale;
      if (!scale) return 0;
      // Keep distances centered and scaled for inputs near the numeric range limits.
      let distance = 0;
      visit((value, weight) => {
        distance += Math.abs(value / scale - center - mean) * (weight / count);
      });
      return distance * scale;
    },
    add(value: RangeValue, weight = 1) {
      if (value === null) return;
      if (typeof value === 'number' && !Number.isFinite(value)) value = new FormulaError('#NUM!');
      if (value instanceof FormulaError) {
        if (ignoreErrors || mode === 2) return;
        if (mode !== 3) throw value;
      }
      if (mode === 3) { count += weight; return; }
      if (typeof value !== 'number') return;
      count += weight;
      if (frequencies) frequencies.add(value, weight);
      else if (values) {
        readRank = undefined;
        if (weight === 1) values.push(value);
        else gaps!.set(value, (gaps!.get(value) ?? 0) + weight);
      } else if (mode === 1) {
        const total = sum + value * weight;
        if (!averageOverflow && Number.isFinite(total)) sum = total;
        else {
          // Keep the mean finite when a weighted sum exceeds the numeric range.
          const previousCount = count - weight, portion = weight / count;
          const previous = averageOverflow ? sum : previousCount ? sum / previousCount : 0;
          sum = Math.sign(previous) === Math.sign(value) ? previous + (value - previous) * portion
            : previous * (previousCount / count) + value * portion;
          averageOverflow = true;
        }
      } else if (mode === 9) sum += value * weight;
      else if (mode === 4) max = Math.max(max, value);
      else if (mode === 5) min = Math.min(min, value);
      else if (mode === 6) product *= value ** weight;
      else if (mode >= 7) {
        // Center near the observations and scale by powers of two before squaring.
        const magnitude = Math.abs(value);
        if (magnitude && (!scale || magnitude / 2 >= scale)) {
          const next = 2 ** Math.min(1023, Math.floor(Math.log2(magnitude)));
          const factor = scale / next;
          center *= factor;
          mean *= factor;
          squaredDistance *= factor * factor;
          scale = next;
        }
        const normalized = scale ? value / scale : 0;
        if (count === weight) center = normalized;
        const delta = normalized - center - mean;
        mean += delta * (weight / count);
        squaredDistance += delta * delta * ((count - weight) / count * weight);
      }
    },
    result(parameter = 0) {
      if (frequencies) return frequencies.results().next().value!;
      if (values) return orderedSummary(mode, count, parameter, rankValue);
      if (mode === 2 || mode === 3) return count;
      if (mode === 4) return count ? max : 0;
      if (mode === 5) return count ? min : 0;
      if (mode === 6) return count ? product : 0;
      if (mode === 9) return sum;
      const sample = mode === 7 || mode === 10;
      if (count <= Number(sample)) throw new FormulaError('#DIV/0!');
      if (mode === 1) return averageOverflow ? sum : sum / count;
      const variance = squaredDistance / (count - Number(sample));
      return mode <= 8 ? Math.sqrt(variance) * scale : variance * scale * scale;
    }
  };
}

function percentageRank(count: number, at: (rank: number) => number, first: number, value: number, digits: number, exclusive: boolean): number {
  if (!count || digits < 1) throw new FormulaError('#NUM!');
  if (first === count) throw new FormulaError('#N/A');
  const upper = at(first);
  let rank = first;
  if (value !== upper) {
    if (!first) throw new FormulaError('#N/A');
    const lower = at(first - 1), span = upper - lower;
    const fraction = Number.isFinite(span) ? (value - lower) / span : (value / 2 - lower / 2) / (upper / 2 - lower / 2);
    rank = first - 1 + fraction;
  }
  if (count === 1) return 1;
  return round('ROUNDDOWN', exclusive ? (rank + 1) / (count + 1) : rank / (count - 1), digits);
}

function orderedSummary(mode: number, count: number, parameter: number,
  at: (rank: number) => number): number {
  let rank: number;
  if (mode === 14 || mode === 15) {
    const k = Math.floor(parameter);
    rank = k < 1 || k > count ? -1 : mode === 14 ? count - k : k - 1;
  } else {
    const fraction = mode === 12 ? 0.5 : mode === 17 || mode === 19 ? Math.floor(parameter) / 4 : parameter;
    if (mode >= 18) {
      const intervals = count + 1;
      // A valid endpoint can multiply to just below 1 or just above count.
      rank = fraction >= 1 / intervals && fraction <= count / intervals
        ? Math.max(0, Math.min(count - 1, fraction * intervals - 1)) : -1;
    } else rank = fraction < 0 || fraction > 1 ? -1 : fraction * (count - 1);
  }
  if (!count || !(rank >= 0 && rank <= count - 1)) throw new FormulaError('#NUM!');
  const first = Math.floor(rank), offset = rank - first;
  return offset ? at(first) * (1 - offset) + at(first + 1) * offset : at(first);
}

function numericText(value: string): boolean {
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim());
}

const classicErrors = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A'];
const criteriaErrors = [...classicErrors, '#SPILL!', '#CALC!'];

function databaseCriterion(criterion: Exclude<RangeValue, null>): (value: RangeValue) => boolean {
  if (criterion instanceof FormulaError) return value => value instanceof FormulaError && value.message === criterion.message;
  const source = typeof criterion === 'string' ? criterion : undefined;
  const operator = source?.match(/^(<>|>=|<=|=|>|<)/)?.[0];
  const operand = source?.slice(operator?.length ?? 0) ?? '';
  if (operand === '' && operator === '=') return value => value === null;
  if (operand === '' && operator === '<>') return value => value !== null;
  const numeric = typeof criterion === 'boolean' ? Number(criterion)
    : typeof criterion === 'number' ? criterion : criteriaNumber(operand);
  if (numeric !== undefined) return value => {
    const number = typeof value === 'number' ? value : typeof value === 'string' ? criteriaNumber(value)
      : typeof value === 'boolean' ? Number(value) : undefined;
    return number !== undefined && compareFormulaValues(number, numeric, operator ?? '=');
  };
  const pattern = operand.toLowerCase();
  if (!operator || operator === '=' || operator === '<>') {
    const prefix = !operator && !/[*?]|~[~*?]/.test(pattern);
    const match = prefix ? (value: string) => value.startsWith(pattern) : wildcardMatcher(pattern);
    return value => typeof value === 'string' ? match(value.toLowerCase()) !== (operator === '<>') : operator === '<>';
  }
  return value => typeof value === 'string' && compareFormulaValues(value, pattern, operator);
}

function formulaCriterion(criterion: Scalar, blankAsZero: boolean, readDate: (text: string) => number | undefined): (value: RangeValue) => boolean {
  const source = typeof criterion === 'string' ? criterion : undefined;
  const prefix = source?.match(/^(<>|>=|<=|=|>|<)/)?.[0];
  const operator = prefix ?? '=';
  const operand = source?.slice(prefix?.length ?? 0);
  if (operand === '') {
    // Excel distinguishes a truly blank cell from a formula returning empty text.
    if (!prefix) return value => value === null || value === '';
    if (prefix === '=') return value => value === null;
    if (prefix === '<>') return value => value !== null;
    return () => false;
  }
  const unequal = operator === '<>';
  const boolean = typeof criterion === 'boolean' ? criterion
    : /^true$/i.test(operand ?? '') ? true : /^false$/i.test(operand ?? '') ? false : undefined;
  if (boolean !== undefined) return value => typeof value === 'boolean' ? compareFormulaValues(value, boolean, operator) : unequal;
  const numeric = criterion === null ? 0 : typeof criterion === 'number' ? criterion : operand === undefined ? undefined : criteriaNumber(operand);
  const serial = numeric ?? readDate(operand!);
  const dateText = numeric === undefined ? operand?.toLowerCase() : undefined;
  if (serial !== undefined) return value => {
    const n = typeof value === 'number' ? value : typeof value === 'string' ? criteriaNumber(value)
      ?? (dateText !== undefined && value.toLowerCase() === dateText ? serial : undefined)
      : value === null && blankAsZero && criterion !== null ? 0 : undefined;
    return n === undefined ? unequal : compareFormulaValues(n, serial, operator);
  };
  const error = criteriaErrors.indexOf(operand?.toUpperCase() ?? '');
  if (error >= 0) return value => {
    const actual = value instanceof FormulaError ? criteriaErrors.indexOf(value.message.toUpperCase()) : -1;
    return actual < 0 ? unequal : compareFormulaValues(actual, error, operator);
  };
  const text = operand!.toLowerCase();
  if (operator === '=' || unequal) {
    const match = wildcardMatcher(text);
    return value => typeof value === 'string' ? match(value.toLowerCase()) !== unequal : unequal;
  }
  return value => typeof value === 'string' && compareFormulaValues(value, text, operator);
}

function indexCountIfValues(visit: (read: (value: RangeValue, weight: number) => void) => void,
  readDate: (text: string) => number | undefined): (criterion: Scalar) => number {
  const exact = new Map<Scalar, number>(), numericText = new Map<number, number>();
  const errors = new Map<string, { value: FormulaError; weight: number }>();
  let hasNumericValues = false;
  visit((value, weight) => {
    if (value instanceof FormulaError) {
      const key = value.message.toUpperCase(), error = errors.get(key);
      if (error) error.weight += weight;
      else errors.set(key, { value, weight });
      return;
    }
    const key = typeof value === 'string' ? value.toLowerCase() : value;
    exact.set(key, (exact.get(key) ?? 0) + weight);
    if (typeof value === 'number') hasNumericValues = true;
    else if (typeof value === 'string') {
      const numeric = criteriaNumber(value);
      if (numeric !== undefined) {
        hasNumericValues = true;
        numericText.set(numeric, (numericText.get(numeric) ?? 0) + weight);
      }
    }
  });
  const numberCount = (value: number) => (exact.get(value) ?? 0) + (numericText.get(value) ?? 0);
  const computed = new Map<string, number>();
  return criterion => {
    if (typeof criterion !== 'string') return typeof criterion === 'boolean' ? exact.get(criterion) ?? 0 : numberCount(criterion ?? 0);
    if (!criterion) return (exact.get(null) ?? 0) + (exact.get('') ?? 0);
    if (criterion === '=') return exact.get(null) ?? 0;
    const literal = criterion.startsWith('=') ? criterion.slice(1) : criterion;
    if (/^true$/i.test(literal)) return exact.get(true) ?? 0;
    if (/^false$/i.test(literal)) return exact.get(false) ?? 0;
    const error = literal.toUpperCase();
    if (criteriaErrors.includes(error)) return errors.get(error)?.weight ?? 0;
    const numeric = criteriaNumber(literal);
    if (numeric !== undefined) return numberCount(numeric);
    if (!/^[<>]|[~*?]/.test(criterion)) {
      const date = hasNumericValues ? readDate(literal) : undefined;
      return (exact.get(literal.toLowerCase()) ?? 0) + (date === undefined ? 0 : numberCount(date));
    }
    const key = criterion.toLowerCase();
    let total = computed.get(key);
    if (total === undefined) {
      total = 0;
      const matches = formulaCriterion(criterion, false, readDate);
      for (const [value, weight] of exact) if (matches(value)) total += weight;
      for (const { value, weight } of errors.values()) if (matches(value)) total += weight;
      computed.set(key, total);
    }
    return total;
  };
}

function criteriaNumber(value: string): number | undefined {
  const text = value.trim(), percent = text.endsWith('%');
  const numeric = percent ? text.slice(0, -1) : text;
  if (!numericText(numeric)) return undefined;
  const number = Number(numeric) / (percent ? 100 : 1);
  return Number.isFinite(number) ? number : undefined;
}

function number(value: Value): number {
  const input = scalar(value);
  if (typeof input !== 'string' || numericText(input)) return Number(input);
  throw new FormulaError('#VALUE!');
}

function excelTruncationInput(value: number): number {
  // Keep integers and short binary fractions exact when applying Excel's 15-digit precision.
  return Number.isInteger(value) || Number.isInteger(value * 2 ** 11) ? value : Number(value.toPrecision(15));
}

function finiteMath(value: number): number {
  if (!Number.isFinite(value)) throw new FormulaError('#NUM!');
  return value;
}

const romanSymbols = 'MDCLXVI';
const romanValues = [1000, 500, 100, 50, 10, 5, 1];

function writeRoman(value: number, form: number): string {
  if (!(value >= 0 && value < 4000 && form >= 0 && form < 5)) throw new FormulaError('#VALUE!');
  let result = '';
  for (let index = 0; value && index < romanValues.length; index += 2) {
    const place = romanValues[index], digit = Math.floor(value / place);
    if (digit === 4 || digit === 9) {
      const higher = index - (digit === 4 ? 1 : 2);
      // Concise forms allow smaller subtractive symbols if the remainder can pay for the pair.
      const limit = Math.min(index + form, romanValues.length - 1);
      let lower = index;
      while (lower < limit && romanValues[higher] - romanValues[lower + 1] <= value) lower++;
      result += romanSymbols[lower] + romanSymbols[higher];
      value -= romanValues[higher] - romanValues[lower];
    } else {
      if (digit >= 5) result += romanSymbols[index - 1];
      result += romanSymbols[index].repeat(digit % 5);
      value %= place;
    }
  }
  return result;
}

function readRoman(value: string): number {
  const numeral = value.trim();
  if (value.length > 255 || !/^(?:-?[MDCLXVI]+)?$/i.test(numeral)) throw new FormulaError('#VALUE!');
  const negative = numeral.startsWith('-');
  let result = 0, largest = 0;
  for (let index = numeral.length - 1; index >= Number(negative); index--) {
    const amount = romanValues[romanSymbols.indexOf(numeral[index].toUpperCase())];
    // Excel accepts several subtractive characters before the same larger numeral.
    result += amount < largest ? -amount : amount;
    largest = Math.max(largest, amount);
  }
  return negative ? -result : result;
}

function readRadixDigits(input: string, radix: number): number {
  let value = 0;
  for (const character of input) {
    const digit = parseInt(character, 36);
    if (!(digit < radix)) throw new FormulaError('#NUM!');
    value = value * radix + digit;
  }
  return finiteMath(value);
}

function reciprocalTrig(calculate: (value: number) => number): (value: number) => number {
  return value => {
    if (Math.abs(value) >= 2 ** 27) throw new FormulaError('#NUM!');
    const denominator = calculate(value);
    if (denominator === 0) throw new FormulaError('#DIV/0!');
    return 1 / denominator;
  };
}

function greatestCommonDivisor(left: number, right: number): number {
  while (right) {
    const remainder = left % right;
    left = right;
    right = remainder;
  }
  return left;
}

function factorial(value: number, step: number): number {
  if (value < 1 - step) throw new FormulaError('#NUM!');
  const whole = Math.trunc(value);
  return fallingProduct(whole, Math.ceil(whole / step), step);
}

function fallingProduct(value: number, count: number, step = 1): number {
  // Any product with at least 171 factors here is at least 171!, which overflows.
  if (count > 170) throw new FormulaError('#NUM!');
  let product = 1;
  for (let offset = count - 1; offset >= 0; offset--) product *= value - offset * step;
  return finiteMath(product);
}

function binomialCoefficient(chosen: bigint, other: bigint, coefficient = 1n): bigint {
  const terms = chosen < other ? chosen : other;
  const base = chosen + other - terms;
  // Each iteration at least doubles the coefficient, so overflow bounds the loop.
  for (let i = 1n; i <= terms; i++) {
    coefficient = coefficient * (base + i) / i;
    finiteMath(Number(coefficient));
  }
  return coefficient;
}

function seriesWeight(decay: number, count: number, alternating: boolean): number {
  if (count === 1) return 1;
  if (alternating) {
    const total = count % 2 ? 1 + Math.exp(-decay * count) : -Math.expm1(-decay * count);
    return total / (1 + Math.exp(-decay));
  }
  return decay ? Math.expm1(-decay * count) / Math.expm1(-decay) : count;
}

function excelPower(value: number, exponent: number): number {
  finiteMath(value);
  finiteMath(exponent);
  if (value === 0) {
    if (exponent === 0) throw new FormulaError('#NUM!');
    if (exponent < 0) throw new FormulaError('#DIV/0!');
  }
  return finiteMath(value ** exponent);
}

function weekendMask(value: Scalar): number {
  if (typeof value === 'string') {
    if (!/^[01]{7}$/.test(value)) throw new FormulaError('#VALUE!');
    let mask = 0;
    for (let i = 0; i < 7; i++) if (value[i] === '1') mask |= 1 << ((i + 1) % 7);
    return mask;
  }
  const code = Math.trunc(number(value));
  if (code >= 11 && code <= 17) return 1 << (code - 11);
  if (code < 1 || code > 7 || !Number.isFinite(code)) throw new FormulaError('#NUM!');
  // Two-day weekends start at Saturday/Sunday, then move one day per code.
  return (1 << ((code + 5) % 7)) | (1 << ((code + 6) % 7));
}

function text(value: Scalar): string {
  return value === null ? '' : typeof value === 'boolean' ? value ? 'TRUE' : 'FALSE' : String(value);
}

function qualifyFormulaAddress(sheet: string, address: string): string {
  return (sheet && !formulaName.test(sheet) ? "'" + sheet.replace(/'/g, "''") + "'" : sheet) + '!' + address;
}

function strictTextFormat(value: Scalar): boolean {
  const format = Math.trunc(number(value));
  if (format !== 0 && format !== 1) throw new FormulaError('#VALUE!');
  return format === 1;
}

function formulaValueText(value: RangeValue, strict: boolean): string {
  if (value instanceof FormulaError) return value.message;
  if (typeof value === 'number') return formatFormulaGeneral(value, strict);
  if (typeof value === 'string' && strict) return '"' + value.replace(/"/g, '""') + '"';
  return text(value);
}

function formulaArrayText(source: FormulaArray, strict: boolean): string {
  const size = source.rows * source.columns;
  let length = strict ? size + 1 : (size - 1) * 2;
  // Separators alone can exceed Excel's text limit, even on an empty worksheet range.
  checkTextLength(length);
  const parts: string[] = [];
  let index = 0;
  visitFormulaArray(source, (value, weight) => {
    if (strict && size === 1 && value === null) throw new FormulaError('#VALUE!');
    const piece = formulaValueText(value, strict);
    length += piece.length * weight;
    checkTextLength(length);
    for (let repeat = 0; repeat < weight; repeat++, index++) {
      if (index) parts.push(strict ? index % source.columns ? ',' : ';' : ', ');
      parts.push(piece);
    }
  });
  const result = parts.join('');
  return strict ? '{' + result + '}' : result;
}

function codePointCount(value: string, end = value.length): number {
  let count = 0;
  for (let offset = 0; offset < end; count++) {
    offset += value.codePointAt(offset)! > 0xffff ? 2 : 1;
  }
  return count;
}

function codePointOffset(value: string, count: number, offset = 0): number {
  for (; count > 0 && offset < value.length; count--) {
    offset += value.codePointAt(offset)! > 0xffff ? 2 : 1;
  }
  return offset;
}

function checkTextLength(length: number): void {
  if (length > MAX_TEXT_LENGTH) throw new FormulaError('#VALUE!');
}

function logical(value: Scalar): boolean {
  if (typeof value !== 'string') return Boolean(value);
  if (/^true$/i.test(value)) return true;
  if (/^false$/i.test(value)) return false;
  throw new FormulaError('#VALUE!');
}

export function compareFormulaValues(left: Scalar, right: Scalar, operator: string): boolean {
  if (left === null) left = typeof right === 'string' ? '' : typeof right === 'boolean' ? false : 0;
  if (right === null) right = typeof left === 'string' ? '' : typeof left === 'boolean' ? false : 0;
  const order = (value: Scalar) => typeof value === 'boolean' ? 2 : typeof value === 'string' ? 1 : 0;
  if (typeof left === 'string') left = left.toUpperCase();
  if (typeof right === 'string') right = right.toUpperCase();
  const sign = order(left) - order(right) || (left < right ? -1 : left > right ? 1 : 0);
  switch (operator) {
    case '=': return sign === 0;
    case '<>': return sign !== 0;
    case '<': return sign < 0;
    case '>': return sign > 0;
    case '<=': return sign <= 0;
    default: return sign >= 0;
  }
}

function round(name: string, value: number, places: number): number {
  const digits = Math.trunc(places);
  if (!Number.isFinite(value) || !Number.isFinite(digits)) throw new FormulaError('#NUM!');
  if (!value || digits > 308) return value;
  if (digits < -308) return 0;
  const absolute = Math.abs(value);
  const [mantissa, exponent] = absolute.toExponential().split('e');
  const scaled = Number(mantissa + 'e' + (Number(exponent) + digits));
  if (!Number.isFinite(scaled)) return value;
  let magnitude = name === 'ROUNDUP' ? Math.ceil(scaled) : name === 'ROUNDDOWN' ? Math.floor(scaled) : Math.round(scaled);
  if (name === 'ROUND') {
    const midpoint = Math.floor(scaled) + 0.5;
    if (scaled < midpoint && midpoint - scaled <= scaled * (4 * Number.EPSILON)) {
      // Recover a decimal halfway value after a small binary arithmetic error.
      const [decimal, order] = absolute.toExponential(14).split('e');
      if (Number(decimal + 'e' + (Number(order) + digits)) === midpoint) magnitude = Math.ceil(midpoint);
    }
  }
  const [rounded, shift] = magnitude.toExponential().split('e');
  return Math.sign(value) * Number(rounded + 'e' + (Number(shift) - digits));
}

function tokenizeFormula(source: string, positions?: number[]): FormulaTokens {
  if (source.length > MAX_FORMULA_LENGTH) throw new Error('Formula exceeds the preview length limit.');
  const formula = source.trim().replace(/^=/, '').trim();
  const offset = positions ? source.indexOf(formula) : 0;
  const tokens: FormulaTokens = [];
  const pattern = /\s*("(?:[^"]|"")*"|'(?:[^']|'')*'|\[[1-9]\d*\][\p{L}_\\][\p{L}\p{M}\p{N}_.\\]*(?=\s*!)|\[|#(?:DIV\/0!|N\/A|NAME\?|NULL!|NUM!|REF!|VALUE!|SPILL!|CALC!|GETTING_DATA)|(?:\d+(?:\.(?!:)\d*)?|\.\d+)(?:E[+-]?\d+)?|\$?[A-Z]+\$?\d+(?![\p{L}\p{M}\p{N}_\\]|\.(?!:))|\$[A-Z]+|\$\d+|[\p{L}_\\](?:[\p{L}\p{M}\p{N}_\\]|\.(?!:))*|\.:\.?|:\.|<>|<=|>=|[(){};+\-*/^,:!&%=<>#@])/iyu;
  while (pattern.lastIndex < formula.length) {
    const match = pattern.exec(formula);
    if (!match) throw new Error('Unsupported formula token.');
    positions?.push(offset + pattern.lastIndex - match[1].length);
    if (match[0].length > match[1].length && match[0].slice(0, -match[1].length).includes(' ')) {
      (tokens.spaces ??= new Set()).add(tokens.length);
    }
    if (match[1] === '[') {
      const start = pattern.lastIndex - 1, end = structuredBracketEnd(formula, start);
      if (end === undefined) throw new Error('Unclosed table reference.');
      tokens.push(formula.slice(start, end));
      pattern.lastIndex = end;
    } else tokens.push(match[1]);
  }
  return tokens;
}

export function containsNestedAggregate(formula: string, includeAggregate: boolean): boolean {
  const pattern = includeAggregate ? /\b(?:SUBTOTAL|AGGREGATE)\s*\(/i : /\bSUBTOTAL\s*\(/i;
  if (!pattern.test(formula)) return false;
  try {
    const tokens = tokenizeFormula(formula);
    return tokens.some((token, index) => {
      if (tokens[index + 1] !== '(') return false;
      const name = token.toUpperCase().replace(/^_XLFN\./, '');
      return name === 'SUBTOTAL' || (includeAggregate && name === 'AGGREGATE');
    });
  } catch {
    return false;
  }
}

const savedConditionalFunctions = new Set([
  'IF', 'IFERROR', 'IFNA', 'NOT', 'ROW', 'COLUMN', 'ISFORMULA', 'FORMULATEXT', 'LEN', 'TRIM',
  'MID', 'EXACT', 'LOWER', 'UPPER', 'ABS', 'MOD', 'COUNTIF', 'COUNTBLANK', 'ANCHORARRAY'
]);

export function canReadSavedConditionalFormula(formula: string): boolean {
  try {
    return tokenizeFormula(formula).every((token, index, tokens) => {
      if (token.startsWith('[') && (!token.endsWith(']') || (tokens[index + 1] === '!' && token !== '[0]'))) return false;
      if (tokens[index + 1] !== '(' || !formulaName.test(token)) return true;
      const name = token.replace(savedFunctionPrefix, '').toUpperCase();
      return savedConditionalFunctions.has(name) || scalarNames.has(name) || aggregateNames.has(name)
        || conditionalAggregateNames.has(name) || typeCheckNames.has(name) || textPositionNames.has(name);
    });
  } catch { return false; }
}

export function collectExternalWorkbookReferences(formula: string, books: Set<string> | undefined, euroToolBooks: Set<string>): boolean {
  if (!formula.includes('[') && !/\bINDIRECT\s*\(/i.test(formula)) return true;
  try {
    const tokens = tokenizeFormula(formula);
    let complete = true;
    for (let index = 0; index + 1 < tokens.length; index++) {
      const token = tokens[index], next = tokens[index + 1];
      // INDIRECT can construct a reference without a workbook number in the formula text.
      if (next === '(' && token.replace(savedFunctionPrefix, '').toUpperCase() === 'INDIRECT') complete = false;
      if (next === '!' || next === ':') {
        const book = externalWorkbookId(token.startsWith("'") ? token.slice(1) : token);
        if (!book) continue;
        books?.add(book);
        if (token === book && next === '!' && tokens[index + 2]?.toUpperCase() === 'EUROCONVERT'
          && tokens[index + 3] === '(') euroToolBooks.add(book);
      }
    }
    return complete;
  } catch {
    return false;
  }
}

export function formulaMayUseRegex(formula: string): boolean {
  if (regexFormula.test(formula)) return true;
  if (!/\b(?:XMATCH|XLOOKUP)\s*\(/i.test(formula)) return false;
  try {
    const tokens = tokenizeFormula(formula);
    return tokens.some((token, index) => {
      if (tokens[index + 1] !== '(') return false;
      const name = token.replace(savedFunctionPrefix, '').toUpperCase();
      if (name !== 'XMATCH' && name !== 'XLOOKUP') return false;
      let argument = 0, start = index + 2, depth = 0;
      const modeIndex = name === 'XMATCH' ? 2 : 4;
      for (let at = start; at < tokens.length; at++) {
        const part = tokens[at];
        if (!depth && (part === ',' || part === ')')) {
          if (argument === modeIndex) return canUseRegexMode(tokens.slice(start, at));
          if (part === ')') break;
          argument++;
          start = at + 1;
        } else if (part === '(' || part === '{') depth++;
        else if (part === ')' || part === '}') depth--;
      }
      return false;
    });
  } catch {
    return false;
  }
}

function canUseRegexMode(tokens: string[]): boolean {
  if (!tokens.length) return false;
  const [first, second] = tokens;
  if (tokens.length === 2 && (first === '+' || first === '-') && numberToken.test(second)) {
    return Number(first + second) === 3;
  }
  if (tokens.length === 1) {
    if (numberToken.test(first)) return Number(first) === 3;
    if (first.startsWith('"')) return Number(first.slice(1, -1)) === 3;
  }
  return true;
}
