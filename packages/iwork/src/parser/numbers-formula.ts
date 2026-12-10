import { evaluateExtendedNumbersFunction } from './numbers-functions-ext';

export type NumbersFormulaScalar = number | string | boolean | null;

export interface NumbersCellRef {
  kind: 'cell';
  row: number;
  column: number;
}

export interface NumbersRangeRef {
  kind: 'range';
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}

export type NumbersStackValue = NumbersFormulaScalar | NumbersCellRef | NumbersRangeRef | { kind: 'error'; code: string };

export interface NumbersFormulaContext {
  row: number;
  column: number;
  getCellValue(row: number, column: number): NumbersFormulaScalar;
}

export type NumbersFormulaResult =
  | { ok: true; value: NumbersFormulaScalar }
  | { ok: false; error: string };

export const NUMBERS_FUNCTION_NAMES: Readonly<Record<number, string>> = {
  4: 'ABS',
  10: 'AND',
  15: 'AVERAGE',
  23: 'CEILING',
  26: 'CHOOSE',
  29: 'COLUMNS',
  31: 'CONCATENATE',
  32: 'COS',
  33: 'COUNT',
  34: 'COUNTA',
  35: 'COUNTBLANK',
  36: 'COUNTIF',
  40: 'DATE',
  42: 'DAY',
  56: 'EVEN',
  57: 'EXACT',
  58: 'EXP',
  62: 'FIND',
  64: 'FLOOR',
  72: 'HLOOKUP',
  74: 'IF',
  85: 'IFERROR',
  88: 'INDEX',
  90: 'INT',
  94: 'ISBLANK',
  95: 'ISERROR',
  98: 'ISNUMBER',
  100: 'ISTEXT',
  106: 'LEFT',
  107: 'LEN',
  108: 'LN',
  109: 'LOG',
  110: 'LOG10',
  111: 'LOWER',
  115: 'MATCH',
  116: 'MAX',
  117: 'MEDIAN',
  118: 'MID',
  119: 'MIN',
  122: 'MOD',
  124: 'MONTH',
  131: 'NOT',
  134: 'ODD',
  137: 'OR',
  141: 'PI',
  146: 'POWER',
  148: 'PRODUCT',
  150: 'QUOTIENT',
  155: 'REPLACE',
  156: 'REPT',
  157: 'RIGHT',
  159: 'ROUND',
  160: 'ROUNDDOWN',
  161: 'ROUNDUP',
  163: 'ROWS',
  164: 'SEARCH',
  166: 'SIGN',
  167: 'SIN',
  172: 'SQRT',
  176: 'SUBSTITUTE',
  177: 'SUM',
  178: 'SUMIF',
  179: 'SUMPRODUCT',
  24: 'CHAR',
  27: 'CODE',
  28: 'COLUMN',
  41: 'DATEDIF',
  53: 'EDATE',
  54: 'EOMONTH',
  59: 'FACT',
  66: 'FV',
  67: 'GCD',
  104: 'LARGE',
  105: 'LCM',
  125: 'MROUND',
  133: 'NPV',
  139: 'PERCENTILE',
  142: 'PMT',
  149: 'PROPER',
  151: 'PV',
  153: 'RANK',
  162: 'ROW',
  169: 'SLN',
  170: 'SMALL',
  174: 'STDEV',
  175: 'STDEVP',
  180: 'SUMSQ',
  185: 'TAN',
  192: 'TRIM',
  193: 'TRUNC',
  196: 'UPPER',
  197: 'VALUE',
  198: 'VLOOKUP',
  199: 'WEEKDAY',
  200: 'VAR',
  201: 'YEAR',
  202: 'VARP',
  209: 'AVERAGEIF',
  210: 'AVERAGEIFS',
  211: 'COUNTIFS',
  212: 'SUMIFS',
  354: 'XOR',
  356: 'DAYS',
  378: 'IFS',
  379: 'SWITCH',
  380: 'TEXTJOIN',
  381: 'XLOOKUP',
  382: 'STDEV.S',
  383: 'STDEV.P',
  384: 'VAR.S',
  385: 'VAR.P'
};

type AnyObj = Record<string, unknown>;

function asObj(value: unknown): AnyObj | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as AnyObj) : undefined;
}

function read<T>(obj: AnyObj | undefined, keys: readonly string[]): T | undefined {
  if (!obj) return undefined;
  for (const key of keys) {
    if (obj[key] !== undefined) return obj[key] as T;
  }
  return undefined;
}

function isErrorValue(v: unknown): v is { kind: 'error'; code: string } {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v) && (v as { kind?: unknown }).kind === 'error');
}

function isCellRef(v: NumbersStackValue): v is NumbersCellRef {
  return Boolean(v && typeof v === 'object' && v.kind === 'cell');
}

function isRangeRef(v: NumbersStackValue): v is NumbersRangeRef {
  return Boolean(v && typeof v === 'object' && v.kind === 'range');
}

function toScalar(value: NumbersStackValue, ctx: NumbersFormulaContext): NumbersFormulaScalar | { kind: 'error'; code: string } {
  if (isErrorValue(value)) return value;
  if (isCellRef(value)) return ctx.getCellValue(value.row, value.column);
  if (isRangeRef(value)) return ctx.getCellValue(value.startRow, value.startColumn);
  return value;
}

function toNumber(value: NumbersStackValue, ctx: NumbersFormulaContext): number | { kind: 'error'; code: string } {
  const scalar = toScalar(value, ctx);
  if (isErrorValue(scalar)) return scalar;
  if (scalar === null || scalar === '') return 0;
  if (typeof scalar === 'boolean') return scalar ? 1 : 0;
  if (typeof scalar === 'number') return Number.isFinite(scalar) ? scalar : { kind: 'error', code: '#NUM!' };
  const parsed = Number(scalar);
  return Number.isFinite(parsed) ? parsed : { kind: 'error', code: '#VALUE!' };
}

function toBoolean(value: NumbersStackValue, ctx: NumbersFormulaContext): boolean | { kind: 'error'; code: string } {
  const scalar = toScalar(value, ctx);
  if (isErrorValue(scalar)) return scalar;
  if (typeof scalar === 'boolean') return scalar;
  if (typeof scalar === 'number') return scalar !== 0;
  if (scalar === null || scalar === '') return false;
  const lower = scalar.trim().toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  return { kind: 'error', code: '#VALUE!' };
}

function toText(value: NumbersStackValue, ctx: NumbersFormulaContext): string | { kind: 'error'; code: string } {
  const scalar = toScalar(value, ctx);
  if (isErrorValue(scalar)) return scalar;
  if (scalar === null) return '';
  if (typeof scalar === 'boolean') return scalar ? 'TRUE' : 'FALSE';
  return String(scalar);
}

function flattenArgs(args: NumbersStackValue[], ctx: NumbersFormulaContext): Array<NumbersFormulaScalar | { kind: 'error'; code: string }> {
  const out: Array<NumbersFormulaScalar | { kind: 'error'; code: string }> = [];
  for (const arg of args) {
    if (isRangeRef(arg)) {
      const r0 = Math.min(arg.startRow, arg.endRow);
      const r1 = Math.max(arg.startRow, arg.endRow);
      const c0 = Math.min(arg.startColumn, arg.endColumn);
      const c1 = Math.max(arg.startColumn, arg.endColumn);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          out.push(ctx.getCellValue(r, c));
        }
      }
    } else {
      out.push(toScalar(arg, ctx));
    }
  }
  return out;
}

function collectNumericArgs(args: NumbersStackValue[], ctx: NumbersFormulaContext): number[] | { kind: 'error'; code: string } {
  const nums: number[] = [];
  for (const arg of args) {
    if (isRangeRef(arg)) {
      const r0 = Math.min(arg.startRow, arg.endRow);
      const r1 = Math.max(arg.startRow, arg.endRow);
      const c0 = Math.min(arg.startColumn, arg.endColumn);
      const c1 = Math.max(arg.startColumn, arg.endColumn);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const v = ctx.getCellValue(r, c);
          if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
        }
      }
    } else if (isCellRef(arg)) {
      const v = ctx.getCellValue(arg.row, arg.column);
      if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
    } else {
      const n = toNumber(arg, ctx);
      if (isErrorValue(n)) return n;
      nums.push(n);
    }
  }
  return nums;
}

function resolveAxisCoordinate(axisNode: AnyObj | undefined, key: 'row' | 'column', origin: number): number | undefined {
  if (!axisNode) return undefined;
  const raw = read<number>(axisNode, [key]);
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const absolute = read<boolean>(axisNode, ['absolute']);
  return absolute === false ? origin + raw : raw;
}

function evaluateFunction(fnIndex: number, args: NumbersStackValue[], ctx: NumbersFormulaContext): NumbersStackValue {
  const name = NUMBERS_FUNCTION_NAMES[fnIndex];
  if (!name) return { kind: 'error', code: '#NAME?' };

  if (name === 'ISERROR') {
    const primary = toScalar(args[0] ?? null, ctx);
    return isErrorValue(primary);
  }
  if (name === 'IFERROR') {
    if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
    const primary = toScalar(args[0], ctx);
    return isErrorValue(primary) ? toScalar(args[1], ctx) : primary;
  }
  if (name === 'IF') {
    if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
    const cond = toBoolean(args[0], ctx);
    if (isErrorValue(cond)) return cond;
    return cond ? toScalar(args[1], ctx) : args.length >= 3 ? toScalar(args[2], ctx) : false;
  }

  for (const arg of args) {
    if (isErrorValue(arg)) return arg;
  }

  switch (name) {
    case 'SUM': {
      const nums = collectNumericArgs(args, ctx);
      return isErrorValue(nums) ? nums : nums.reduce((a, b) => a + b, 0);
    }
    case 'AVERAGE': {
      const nums = collectNumericArgs(args, ctx);
      if (isErrorValue(nums)) return nums;
      return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : { kind: 'error', code: '#DIV/0!' };
    }
    case 'MIN': {
      const nums = collectNumericArgs(args, ctx);
      if (isErrorValue(nums)) return nums;
      return nums.length ? Math.min(...nums) : 0;
    }
    case 'MAX': {
      const nums = collectNumericArgs(args, ctx);
      if (isErrorValue(nums)) return nums;
      return nums.length ? Math.max(...nums) : 0;
    }
    case 'MEDIAN': {
      const nums = collectNumericArgs(args, ctx);
      if (isErrorValue(nums)) return nums;
      if (!nums.length) return { kind: 'error', code: '#NUM!' };
      const sorted = [...nums].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
    case 'PRODUCT': {
      const nums = collectNumericArgs(args, ctx);
      if (isErrorValue(nums)) return nums;
      return nums.length ? nums.reduce((a, b) => a * b, 1) : 0;
    }
    case 'COUNT': {
      const nums = collectNumericArgs(args, ctx);
      return isErrorValue(nums) ? nums : nums.length;
    }
    case 'COUNTA': {
      const flat = flattenArgs(args, ctx);
      return flat.filter((v) => !isErrorValue(v) && v !== null && v !== '').length;
    }
    case 'COUNTBLANK': {
      const flat = flattenArgs(args, ctx);
      return flat.filter((v) => !isErrorValue(v) && (v === null || v === '')).length;
    }
    case 'ABS': {
      const n = toNumber(args[0] ?? 0, ctx);
      return isErrorValue(n) ? n : Math.abs(n);
    }
    case 'SQRT': {
      const n = toNumber(args[0] ?? 0, ctx);
      if (isErrorValue(n)) return n;
      return n < 0 ? { kind: 'error', code: '#NUM!' } : Math.sqrt(n);
    }
    case 'POWER': {
      const a = toNumber(args[0] ?? 0, ctx);
      const b = toNumber(args[1] ?? 0, ctx);
      if (isErrorValue(a)) return a;
      if (isErrorValue(b)) return b;
      const res = Math.pow(a, b);
      return Number.isFinite(res) ? res : { kind: 'error', code: '#NUM!' };
    }
    case 'MOD': {
      const a = toNumber(args[0] ?? 0, ctx);
      const b = toNumber(args[1] ?? 0, ctx);
      if (isErrorValue(a)) return a;
      if (isErrorValue(b)) return b;
      if (b === 0) return { kind: 'error', code: '#DIV/0!' };
      return a - b * Math.floor(a / b);
    }
    case 'ROUND':
    case 'ROUNDUP':
    case 'ROUNDDOWN': {
      const n = toNumber(args[0] ?? 0, ctx);
      const digits = toNumber(args[1] ?? 0, ctx);
      if (isErrorValue(n)) return n;
      if (isErrorValue(digits)) return digits;
      const factor = Math.pow(10, Math.trunc(digits));
      if (!Number.isFinite(factor) || factor === 0) return { kind: 'error', code: '#NUM!' };
      if (name === 'ROUND') return Math.round(n * factor) / factor;
      if (name === 'ROUNDUP') return (n >= 0 ? Math.ceil(n * factor) : Math.floor(n * factor)) / factor;
      return Math.trunc(n * factor) / factor;
    }
    case 'AND':
    case 'OR': {
      const flat = flattenArgs(args, ctx);
      const bools: boolean[] = [];
      for (const item of flat) {
        if (isErrorValue(item)) return item;
        if (item === null || item === '') continue;
        if (typeof item === 'boolean') bools.push(item);
        else if (typeof item === 'number') bools.push(item !== 0);
      }
      if (!bools.length) return { kind: 'error', code: '#VALUE!' };
      return name === 'AND' ? bools.every(Boolean) : bools.some(Boolean);
    }
    case 'NOT': {
      const b = toBoolean(args[0] ?? false, ctx);
      return isErrorValue(b) ? b : !b;
    }
    case 'CONCATENATE': {
      let result = '';
      for (const arg of args) {
        const t = toText(arg, ctx);
        if (isErrorValue(t)) return t;
        result += t;
      }
      return result;
    }
    case 'LEN': {
      const t = toText(args[0] ?? '', ctx);
      return isErrorValue(t) ? t : t.length;
    }
    case 'LOWER': {
      const t = toText(args[0] ?? '', ctx);
      return isErrorValue(t) ? t : t.toLowerCase();
    }
    case 'UPPER': {
      const t = toText(args[0] ?? '', ctx);
      return isErrorValue(t) ? t : t.toUpperCase();
    }
    default: {
      const extended = evaluateExtendedNumbersFunction(name, args, ctx, {
        isErrorValue,
        isRangeRef,
        toScalar,
        toNumber,
        toBoolean,
        toText,
        flattenArgs
      });
      return extended !== undefined ? extended : { kind: 'error', code: '#NAME?' };
    }
  }
}

export function evaluateNumbersFormula(formula: unknown, ctx: NumbersFormulaContext): NumbersFormulaResult {
  const formulaObj = asObj(formula);
  const nodeArray = asObj(read(formulaObj, ['ASTNodeArray', 'ast_node_array'])) ?? formulaObj;
  const rawNodes = read<unknown[]>(nodeArray, ['ASTNode', 'ast_node']);
  if (!Array.isArray(rawNodes) || !rawNodes.length) {
    return { ok: false, error: '#VALUE!' };
  }

  const stack: NumbersStackValue[] = [];
  for (const rawNode of rawNodes) {
    const node = asObj(rawNode);
    if (!node) continue;
    const nodeType = Number(read<number>(node, ['ASTNodeType', 'AST_node_type', 'ast_node_type']));

    switch (nodeType) {
      case 1: // ADDITION
      case 2: // SUBTRACTION
      case 3: // MULTIPLICATION
      case 4: // DIVISION
      case 5: { // POWER
        const rhs = stack.pop();
        const lhs = stack.pop();
        if (lhs === undefined || rhs === undefined) return { ok: false, error: '#VALUE!' };
        const a = toNumber(lhs, ctx);
        const b = toNumber(rhs, ctx);
        if (isErrorValue(a)) { stack.push(a); break; }
        if (isErrorValue(b)) { stack.push(b); break; }
        if (nodeType === 4 && b === 0) { stack.push({ kind: 'error', code: '#DIV/0!' }); break; }
        const val = nodeType === 1 ? a + b : nodeType === 2 ? a - b : nodeType === 3 ? a * b : nodeType === 4 ? a / b : Math.pow(a, b);
        stack.push(Number.isFinite(val) ? val : { kind: 'error', code: '#NUM!' });
        break;
      }
      case 6: { // CONCATENATION
        const rhs = stack.pop();
        const lhs = stack.pop();
        if (lhs === undefined || rhs === undefined) return { ok: false, error: '#VALUE!' };
        const a = toText(lhs, ctx);
        const b = toText(rhs, ctx);
        stack.push(isErrorValue(a) ? a : isErrorValue(b) ? b : a + b);
        break;
      }
      case 7: // >
      case 8: // >=
      case 9: // <
      case 10: // <=
      case 11: // =
      case 12: { // <>
        const rhs = stack.pop();
        const lhs = stack.pop();
        if (lhs === undefined || rhs === undefined) return { ok: false, error: '#VALUE!' };
        const a = toScalar(lhs, ctx);
        const b = toScalar(rhs, ctx);
        if (isErrorValue(a)) { stack.push(a); break; }
        if (isErrorValue(b)) { stack.push(b); break; }
        const cmp = typeof a === 'number' && typeof b === 'number'
          ? a - b
          : String(a ?? '').toLowerCase().localeCompare(String(b ?? '').toLowerCase());
        stack.push(
          nodeType === 7 ? cmp > 0
            : nodeType === 8 ? cmp >= 0
              : nodeType === 9 ? cmp < 0
                : nodeType === 10 ? cmp <= 0
                  : nodeType === 11 ? cmp === 0
                    : cmp !== 0
        );
        break;
      }
      case 13: // NEGATION
      case 14: // PLUS_SIGN
      case 15: { // PERCENT
        const operand = stack.pop();
        if (operand === undefined) return { ok: false, error: '#VALUE!' };
        const n = toNumber(operand, ctx);
        if (isErrorValue(n)) { stack.push(n); break; }
        stack.push(nodeType === 13 ? -n : nodeType === 15 ? n / 100 : n);
        break;
      }
      case 16: { // FUNCTION_NODE
        const fnIndex = Number(read<number>(node, ['ASTFunctionNodeIndex', 'AST_function_node_index', 'ast_function_node_index']));
        const numArgs = Number(read<number>(node, ['ASTFunctionNodeNumArgs', 'AST_function_node_numArgs', 'ast_function_node_numArgs']) ?? 0);
        if (!Number.isInteger(numArgs) || numArgs < 0 || stack.length < numArgs) {
          return { ok: false, error: '#VALUE!' };
        }
        const args = numArgs > 0 ? stack.splice(stack.length - numArgs, numArgs) : [];
        stack.push(evaluateFunction(fnIndex, args, ctx));
        break;
      }
      case 17: { // NUMBER_NODE
        const num = Number(read<number>(node, ['ASTNumberNodeNumber', 'AST_number_node_number', 'ast_number_node_number']));
        stack.push(Number.isFinite(num) ? num : { kind: 'error', code: '#NUM!' });
        break;
      }
      case 18: { // BOOLEAN_NODE
        stack.push(Boolean(read<boolean>(node, ['ASTBooleanNodeBoolean', 'AST_boolean_node_boolean', 'ast_boolean_node_boolean'])));
        break;
      }
      case 19: { // STRING_NODE
        stack.push(String(read<string>(node, ['ASTStringNodeString', 'AST_string_node_string', 'ast_string_node_string']) ?? ''));
        break;
      }
      case 24: { // EMPTY_ARGUMENT_NODE
        stack.push(null);
        break;
      }
      case 31: { // CELL_REFERENCE_NODE
        const row = resolveAxisCoordinate(asObj(read(node, ['ASTRow', 'ast_row'])), 'row', ctx.row);
        const col = resolveAxisCoordinate(asObj(read(node, ['ASTColumn', 'ast_column'])), 'column', ctx.column);
        if (row === undefined || col === undefined) {
          stack.push({ kind: 'error', code: '#REF!' });
        } else {
          stack.push({ kind: 'cell', row, column: col });
        }
        break;
      }
      case 32: { // COLON_NODE
        const end = stack.pop();
        const start = stack.pop();
        if (!start || !end || !isCellRef(start) || !isCellRef(end)) {
          stack.push({ kind: 'error', code: '#REF!' });
        } else {
          stack.push({
            kind: 'range',
            startRow: start.row,
            endRow: end.row,
            startColumn: start.column,
            endColumn: end.column
          });
        }
        break;
      }
      case 68: { // COLON_TRACT_NODE
        const tract = asObj(read(node, ['ASTColonTract', 'AST_colon_tract', 'ast_colon_tract']));
        const rows = read<AnyObj[]>(tract, ['absoluteRow', 'absolute_row']);
        const cols = read<AnyObj[]>(tract, ['absoluteColumn', 'absolute_column']);
        const r0 = rows?.[0] ? Number(read<number>(rows[0], ['rangeBegin', 'range_begin'])) : undefined;
        const r1 = rows?.[0] ? Number(read<number>(rows[0], ['rangeEnd', 'range_end']) ?? r0) : undefined;
        const c0 = cols?.[0] ? Number(read<number>(cols[0], ['rangeBegin', 'range_begin'])) : undefined;
        const c1 = cols?.[0] ? Number(read<number>(cols[0], ['rangeEnd', 'range_end']) ?? c0) : undefined;
        if (r0 !== undefined && r1 !== undefined && c0 !== undefined && c1 !== undefined) {
          stack.push({ kind: 'range', startRow: r0, endRow: r1, startColumn: c0, endColumn: c1 });
        } else {
          stack.push({ kind: 'error', code: '#REF!' });
        }
        break;
      }
      default:
        return { ok: false, error: '#VALUE!' };
    }
  }

  if (stack.length !== 1) return { ok: false, error: '#VALUE!' };
  const finalValue = toScalar(stack[0], ctx);
  if (isErrorValue(finalValue)) return { ok: false, error: finalValue.code };
  return { ok: true, value: finalValue };
}
