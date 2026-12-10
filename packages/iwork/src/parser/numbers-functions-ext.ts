import type { NumbersFormulaContext, NumbersFormulaScalar, NumbersRangeRef, NumbersStackValue } from './numbers-formula';

export type ErrorValue = { kind: 'error'; code: string };

export interface NumbersEvalHelpers {
  isErrorValue(v: unknown): v is ErrorValue;
  isRangeRef(v: NumbersStackValue): v is NumbersRangeRef;
  toScalar(value: NumbersStackValue, ctx: NumbersFormulaContext): NumbersFormulaScalar | ErrorValue;
  toNumber(value: NumbersStackValue, ctx: NumbersFormulaContext): number | ErrorValue;
  toBoolean(value: NumbersStackValue, ctx: NumbersFormulaContext): boolean | ErrorValue;
  toText(value: NumbersStackValue, ctx: NumbersFormulaContext): string | ErrorValue;
  flattenArgs(args: NumbersStackValue[], ctx: NumbersFormulaContext): Array<NumbersFormulaScalar | ErrorValue>;
}

function wildcardToRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

export function matchesCriteria(cellValue: NumbersFormulaScalar, criteria: NumbersFormulaScalar): boolean {
  if (criteria === null) return cellValue === null || cellValue === '';
  if (typeof criteria === 'number') {
    return typeof cellValue === 'number' ? cellValue === criteria : Number(cellValue) === criteria && cellValue !== null && cellValue !== '';
  }
  if (typeof criteria === 'boolean') return cellValue === criteria;
  const raw = String(criteria);
  const opMatch = /^(>=|<=|<>|>|<|=)(.*)$/.exec(raw);
  if (opMatch) {
    const [, op, rhsText] = opMatch;
    const rhsNum = rhsText.trim() !== '' ? Number(rhsText) : NaN;
    if (Number.isFinite(rhsNum) && typeof cellValue === 'number') {
      if (op === '>') return cellValue > rhsNum;
      if (op === '>=') return cellValue >= rhsNum;
      if (op === '<') return cellValue < rhsNum;
      if (op === '<=') return cellValue <= rhsNum;
      if (op === '=') return cellValue === rhsNum;
      return cellValue !== rhsNum;
    }
    const lhsStr = String(cellValue ?? '').toLowerCase();
    const rhsStr = rhsText.toLowerCase();
    const cmp = lhsStr.localeCompare(rhsStr);
    if (op === '>') return cmp > 0;
    if (op === '>=') return cmp >= 0;
    if (op === '<') return cmp < 0;
    if (op === '<=') return cmp <= 0;
    if (op === '=') return rhsText.includes('*') || rhsText.includes('?') ? wildcardToRegex(rhsText).test(String(cellValue ?? '')) : cmp === 0;
    return rhsText.includes('*') || rhsText.includes('?') ? !wildcardToRegex(rhsText).test(String(cellValue ?? '')) : cmp !== 0;
  }
  if (raw.includes('*') || raw.includes('?')) {
    return wildcardToRegex(raw).test(String(cellValue ?? ''));
  }
  const asNum = raw.trim() !== '' ? Number(raw) : NaN;
  if (Number.isFinite(asNum) && typeof cellValue === 'number') return cellValue === asNum;
  return String(cellValue ?? '').toLowerCase() === raw.toLowerCase();
}

function readRangeMatrix(range: NumbersRangeRef, ctx: NumbersFormulaContext): NumbersFormulaScalar[][] {
  const r0 = Math.min(range.startRow, range.endRow);
  const r1 = Math.max(range.startRow, range.endRow);
  const c0 = Math.min(range.startColumn, range.endColumn);
  const c1 = Math.max(range.startColumn, range.endColumn);
  const rows: NumbersFormulaScalar[][] = [];
  for (let r = r0; r <= r1; r++) {
    const row: NumbersFormulaScalar[] = [];
    for (let c = c0; c <= c1; c++) row.push(ctx.getCellValue(r, c));
    rows.push(row);
  }
  return rows;
}

const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);

function serialToUtcDate(serial: number): Date {
  return new Date(EXCEL_EPOCH_MS + Math.trunc(serial) * 86_400_000);
}

function dateToSerial(year: number, month: number, day: number): number {
  const utc = Date.UTC(year, month - 1, day);
  return Math.round((utc - EXCEL_EPOCH_MS) / 86_400_000);
}

export function evaluateExtendedNumbersFunction(
  name: string,
  args: NumbersStackValue[],
  ctx: NumbersFormulaContext,
  h: NumbersEvalHelpers
): NumbersStackValue | undefined {
  switch (name) {
    case 'ISBLANK': {
      const s = h.toScalar(args[0] ?? null, ctx);
      return !h.isErrorValue(s) && (s === null || s === '');
    }
    case 'ISERROR': {
      const s = h.toScalar(args[0] ?? null, ctx);
      return h.isErrorValue(s);
    }
    case 'ISNUMBER': {
      const s = h.toScalar(args[0] ?? null, ctx);
      return !h.isErrorValue(s) && typeof s === 'number';
    }
    case 'ISTEXT': {
      const s = h.toScalar(args[0] ?? null, ctx);
      return !h.isErrorValue(s) && typeof s === 'string';
    }
    case 'XOR': {
      const flat = h.flattenArgs(args, ctx);
      let trueCount = 0;
      let seen = 0;
      for (const item of flat) {
        if (h.isErrorValue(item)) return item;
        if (item === null || item === '') continue;
        if (typeof item === 'boolean') { seen++; if (item) trueCount++; }
        else if (typeof item === 'number') { seen++; if (item !== 0) trueCount++; }
      }
      return seen ? trueCount % 2 === 1 : { kind: 'error', code: '#VALUE!' };
    }
    case 'IFS': {
      for (let i = 0; i + 1 < args.length; i += 2) {
        const cond = h.toBoolean(args[i], ctx);
        if (h.isErrorValue(cond)) return cond;
        if (cond) return h.toScalar(args[i + 1], ctx);
      }
      return { kind: 'error', code: '#N/A' };
    }
    case 'SWITCH': {
      if (args.length < 3) return { kind: 'error', code: '#VALUE!' };
      const expr = h.toScalar(args[0], ctx);
      if (h.isErrorValue(expr)) return expr;
      let i = 1;
      for (; i + 1 < args.length; i += 2) {
        const candidate = h.toScalar(args[i], ctx);
        if (h.isErrorValue(candidate)) return candidate;
        if (candidate === expr || (typeof candidate === 'string' && typeof expr === 'string' && candidate.toLowerCase() === expr.toLowerCase())) {
          return h.toScalar(args[i + 1], ctx);
        }
      }
      return i < args.length ? h.toScalar(args[i], ctx) : { kind: 'error', code: '#N/A' };
    }
    case 'CHOOSE': {
      const idx = h.toNumber(args[0] ?? 0, ctx);
      if (h.isErrorValue(idx)) return idx;
      const n = Math.trunc(idx);
      if (n < 1 || n >= args.length) return { kind: 'error', code: '#VALUE!' };
      return h.toScalar(args[n], ctx);
    }
    case 'ROWS': {
      const target = args[0];
      if (!target) return { kind: 'error', code: '#VALUE!' };
      if (h.isRangeRef(target)) return Math.abs(target.endRow - target.startRow) + 1;
      return 1;
    }
    case 'COLUMNS': {
      const target = args[0];
      if (!target) return { kind: 'error', code: '#VALUE!' };
      if (h.isRangeRef(target)) return Math.abs(target.endColumn - target.startColumn) + 1;
      return 1;
    }
    case 'INDEX': {
      const target = args[0];
      if (!target || !h.isRangeRef(target)) return { kind: 'error', code: '#REF!' };
      const rIdx = h.toNumber(args[1] ?? 1, ctx);
      const cIdx = h.toNumber(args[2] ?? 1, ctx);
      if (h.isErrorValue(rIdx)) return rIdx;
      if (h.isErrorValue(cIdx)) return cIdx;
      const matrix = readRangeMatrix(target, ctx);
      const r = Math.trunc(rIdx) - 1;
      const c = Math.trunc(cIdx) - 1;
      if (r < 0 || r >= matrix.length || c < 0 || c >= (matrix[0]?.length ?? 0)) return { kind: 'error', code: '#REF!' };
      return matrix[r][c];
    }
    case 'MATCH': {
      if (args.length < 2 || !h.isRangeRef(args[1])) return { kind: 'error', code: '#N/A' };
      const lookup = h.toScalar(args[0], ctx);
      if (h.isErrorValue(lookup)) return lookup;
      const matchType = args.length >= 3 ? h.toNumber(args[2], ctx) : 1;
      if (h.isErrorValue(matchType)) return matchType;
      const values = h.flattenArgs([args[1]], ctx);
      if (matchType === 0) {
        for (let i = 0; i < values.length; i++) {
          const v = values[i];
          if (!h.isErrorValue(v) && matchesCriteria(v, lookup)) return i + 1;
        }
        return { kind: 'error', code: '#N/A' };
      }
      let best = -1;
      for (let i = 0; i < values.length; i++) {
        const v = values[i];
        if (h.isErrorValue(v) || typeof v !== typeof lookup) continue;
        if (matchType > 0 && (v as number | string) <= (lookup as number | string)) best = i;
        if (matchType < 0 && (v as number | string) >= (lookup as number | string)) best = i;
      }
      return best >= 0 ? best + 1 : { kind: 'error', code: '#N/A' };
    }
    case 'VLOOKUP':
    case 'HLOOKUP': {
      if (args.length < 3 || !h.isRangeRef(args[1])) return { kind: 'error', code: '#N/A' };
      const lookup = h.toScalar(args[0], ctx);
      if (h.isErrorValue(lookup)) return lookup;
      const indexArg = h.toNumber(args[2], ctx);
      if (h.isErrorValue(indexArg)) return indexArg;
      const offset = Math.trunc(indexArg) - 1;
      const approx = args.length >= 4 ? h.toBoolean(args[3], ctx) : true;
      if (h.isErrorValue(approx)) return approx;
      const matrix = readRangeMatrix(args[1], ctx);
      if (name === 'VLOOKUP') {
        if (offset < 0 || offset >= (matrix[0]?.length ?? 0)) return { kind: 'error', code: '#REF!' };
        let bestRow = -1;
        for (let r = 0; r < matrix.length; r++) {
          const key = matrix[r][0];
          if (!approx) {
            if (matchesCriteria(key, lookup)) return matrix[r][offset];
          } else if (typeof key === typeof lookup && (key as number | string) <= (lookup as number | string)) {
            bestRow = r;
          }
        }
        return approx && bestRow >= 0 ? matrix[bestRow][offset] : { kind: 'error', code: '#N/A' };
      } else {
        if (offset < 0 || offset >= matrix.length) return { kind: 'error', code: '#REF!' };
        const header = matrix[0] ?? [];
        let bestCol = -1;
        for (let c = 0; c < header.length; c++) {
          const key = header[c];
          if (!approx) {
            if (matchesCriteria(key, lookup)) return matrix[offset][c];
          } else if (typeof key === typeof lookup && (key as number | string) <= (lookup as number | string)) {
            bestCol = c;
          }
        }
        return approx && bestCol >= 0 ? matrix[offset][bestCol] : { kind: 'error', code: '#N/A' };
      }
    }
    case 'COUNTIF':
    case 'SUMIF':
    case 'AVERAGEIF': {
      if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
      const criteria = h.toScalar(args[1], ctx);
      if (h.isErrorValue(criteria)) return criteria;
      const testVals = h.flattenArgs([args[0]], ctx);
      const sumVals = args.length >= 3 ? h.flattenArgs([args[2]], ctx) : testVals;
      let count = 0;
      let sum = 0;
      for (let i = 0; i < testVals.length; i++) {
        const tv = testVals[i];
        if (h.isErrorValue(tv)) continue;
        if (!matchesCriteria(tv, criteria)) continue;
        if (name === 'COUNTIF') {
          count++;
        } else {
          const sv = sumVals[i];
          if (typeof sv === 'number' && Number.isFinite(sv)) {
            sum += sv;
            count++;
          }
        }
      }
      if (name === 'COUNTIF') return count;
      if (name === 'SUMIF') return sum;
      return count > 0 ? sum / count : { kind: 'error', code: '#DIV/0!' };
    }
    case 'SUMSQ': {
      const flat = h.flattenArgs(args, ctx);
      let total = 0;
      for (const v of flat) {
        if (h.isErrorValue(v)) return v;
        if (typeof v === 'number' && Number.isFinite(v)) total += v * v;
      }
      return total;
    }
    case 'SUMPRODUCT': {
      if (!args.length) return { kind: 'error', code: '#VALUE!' };
      const arrays = args.map((a) => h.flattenArgs([a], ctx));
      const len = arrays[0].length;
      if (arrays.some((arr) => arr.length !== len)) return { kind: 'error', code: '#VALUE!' };
      let total = 0;
      for (let i = 0; i < len; i++) {
        let prod = 1;
        for (const arr of arrays) {
          const v = arr[i];
          if (h.isErrorValue(v)) return v;
          prod *= typeof v === 'number' ? v : 0;
        }
        total += prod;
      }
      return total;
    }
    case 'LEFT':
    case 'RIGHT': {
      const t = h.toText(args[0] ?? '', ctx);
      if (h.isErrorValue(t)) return t;
      const count = args.length >= 2 ? h.toNumber(args[1], ctx) : 1;
      if (h.isErrorValue(count)) return count;
      const n = Math.trunc(count);
      if (n < 0) return { kind: 'error', code: '#VALUE!' };
      return name === 'LEFT' ? t.slice(0, n) : n === 0 ? '' : t.slice(-n);
    }
    case 'MID': {
      const t = h.toText(args[0] ?? '', ctx);
      const start = h.toNumber(args[1] ?? 1, ctx);
      const count = h.toNumber(args[2] ?? 0, ctx);
      if (h.isErrorValue(t)) return t;
      if (h.isErrorValue(start)) return start;
      if (h.isErrorValue(count)) return count;
      const s = Math.trunc(start);
      const n = Math.trunc(count);
      if (s < 1 || n < 0) return { kind: 'error', code: '#VALUE!' };
      return t.slice(s - 1, s - 1 + n);
    }
    case 'TRIM': {
      const t = h.toText(args[0] ?? '', ctx);
      return h.isErrorValue(t) ? t : t.trim().replace(/\s+/g, ' ');
    }
    case 'FIND':
    case 'SEARCH': {
      const needle = h.toText(args[0] ?? '', ctx);
      const hay = h.toText(args[1] ?? '', ctx);
      const start = args.length >= 3 ? h.toNumber(args[2], ctx) : 1;
      if (h.isErrorValue(needle)) return needle;
      if (h.isErrorValue(hay)) return hay;
      if (h.isErrorValue(start)) return start;
      const from = Math.trunc(start) - 1;
      if (from < 0 || from > hay.length) return { kind: 'error', code: '#VALUE!' };
      const idx = name === 'FIND' ? hay.indexOf(needle, from) : hay.toLowerCase().indexOf(needle.toLowerCase(), from);
      return idx >= 0 ? idx + 1 : { kind: 'error', code: '#VALUE!' };
    }
    case 'SUBSTITUTE': {
      const text = h.toText(args[0] ?? '', ctx);
      const oldText = h.toText(args[1] ?? '', ctx);
      const newText = h.toText(args[2] ?? '', ctx);
      if (h.isErrorValue(text)) return text;
      if (h.isErrorValue(oldText)) return oldText;
      if (h.isErrorValue(newText)) return newText;
      if (!oldText) return text;
      if (args.length >= 4) {
        const inst = h.toNumber(args[3], ctx);
        if (h.isErrorValue(inst)) return inst;
        const target = Math.trunc(inst);
        if (target < 1) return { kind: 'error', code: '#VALUE!' };
        let occurrence = 0;
        let pos = 0;
        while ((pos = text.indexOf(oldText, pos)) !== -1) {
          occurrence++;
          if (occurrence === target) return text.slice(0, pos) + newText + text.slice(pos + oldText.length);
          pos += oldText.length;
        }
        return text;
      }
      return text.split(oldText).join(newText);
    }
    case 'REPLACE': {
      const text = h.toText(args[0] ?? '', ctx);
      const start = h.toNumber(args[1] ?? 1, ctx);
      const count = h.toNumber(args[2] ?? 0, ctx);
      const repl = h.toText(args[3] ?? '', ctx);
      if (h.isErrorValue(text)) return text;
      if (h.isErrorValue(start)) return start;
      if (h.isErrorValue(count)) return count;
      if (h.isErrorValue(repl)) return repl;
      const s = Math.trunc(start);
      const n = Math.trunc(count);
      if (s < 1 || n < 0) return { kind: 'error', code: '#VALUE!' };
      return text.slice(0, s - 1) + repl + text.slice(s - 1 + n);
    }
    case 'REPT': {
      const text = h.toText(args[0] ?? '', ctx);
      const times = h.toNumber(args[1] ?? 0, ctx);
      if (h.isErrorValue(text)) return text;
      if (h.isErrorValue(times)) return times;
      const n = Math.trunc(times);
      if (n < 0 || n * text.length > 32767) return { kind: 'error', code: '#VALUE!' };
      return text.repeat(n);
    }
    case 'EXACT': {
      const a = h.toText(args[0] ?? '', ctx);
      const b = h.toText(args[1] ?? '', ctx);
      return h.isErrorValue(a) ? a : h.isErrorValue(b) ? b : a === b;
    }
    case 'VALUE': {
      const t = h.toText(args[0] ?? '', ctx);
      if (h.isErrorValue(t)) return t;
      const cleaned = t.trim().replace(/,/g, '');
      const n = Number(cleaned);
      return cleaned !== '' && Number.isFinite(n) ? n : { kind: 'error', code: '#VALUE!' };
    }
    case 'DATE': {
      const y = h.toNumber(args[0] ?? 0, ctx);
      const m = h.toNumber(args[1] ?? 1, ctx);
      const d = h.toNumber(args[2] ?? 1, ctx);
      if (h.isErrorValue(y)) return y;
      if (h.isErrorValue(m)) return m;
      if (h.isErrorValue(d)) return d;
      return dateToSerial(Math.trunc(y), Math.trunc(m), Math.trunc(d));
    }
    case 'YEAR':
    case 'MONTH':
    case 'DAY':
    case 'WEEKDAY': {
      const serial = h.toNumber(args[0] ?? 0, ctx);
      if (h.isErrorValue(serial)) return serial;
      const dt = serialToUtcDate(serial);
      if (name === 'YEAR') return dt.getUTCFullYear();
      if (name === 'MONTH') return dt.getUTCMonth() + 1;
      if (name === 'DAY') return dt.getUTCDate();
      const returnType = args.length >= 2 ? h.toNumber(args[1], ctx) : 1;
      if (h.isErrorValue(returnType)) return returnType;
      const dow = dt.getUTCDay(); // 0=Sun..6=Sat
      if (returnType === 2) return dow === 0 ? 7 : dow;
      if (returnType === 3) return dow === 0 ? 6 : dow - 1;
      return dow + 1;
    }
    case 'DAYS': {
      const end = h.toNumber(args[0] ?? 0, ctx);
      const start = h.toNumber(args[1] ?? 0, ctx);
      if (h.isErrorValue(end)) return end;
      if (h.isErrorValue(start)) return start;
      return Math.trunc(end) - Math.trunc(start);
    }
    case 'INT': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      return h.isErrorValue(n) ? n : Math.floor(n);
    }
    case 'TRUNC': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      const digits = args.length >= 2 ? h.toNumber(args[1], ctx) : 0;
      if (h.isErrorValue(n)) return n;
      if (h.isErrorValue(digits)) return digits;
      const factor = Math.pow(10, Math.trunc(digits));
      return Math.trunc(n * factor) / factor;
    }
    case 'FLOOR':
    case 'CEILING': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      const sig = h.toNumber(args[1] ?? 1, ctx);
      if (h.isErrorValue(n)) return n;
      if (h.isErrorValue(sig)) return sig;
      if (sig === 0) return name === 'FLOOR' ? { kind: 'error', code: '#DIV/0!' } : 0;
      return name === 'FLOOR' ? Math.floor(n / sig) * sig : Math.ceil(n / sig) * sig;
    }
    case 'SIGN': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      return h.isErrorValue(n) ? n : n > 0 ? 1 : n < 0 ? -1 : 0;
    }
    case 'PI':
      return Math.PI;
    case 'EXP': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      return h.isErrorValue(n) ? n : Math.exp(n);
    }
    case 'LN':
    case 'LOG10':
    case 'LOG': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      if (h.isErrorValue(n)) return n;
      if (n <= 0) return { kind: 'error', code: '#NUM!' };
      if (name === 'LN') return Math.log(n);
      if (name === 'LOG10') return Math.log10(n);
      const base = args.length >= 2 ? h.toNumber(args[1], ctx) : 10;
      if (h.isErrorValue(base)) return base;
      if (base <= 0 || base === 1) return { kind: 'error', code: '#NUM!' };
      return Math.log(n) / Math.log(base);
    }
    case 'SIN':
    case 'COS':
    case 'TAN': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      if (h.isErrorValue(n)) return n;
      return name === 'SIN' ? Math.sin(n) : name === 'COS' ? Math.cos(n) : Math.tan(n);
    }
    case 'QUOTIENT': {
      const a = h.toNumber(args[0] ?? 0, ctx);
      const b = h.toNumber(args[1] ?? 0, ctx);
      if (h.isErrorValue(a)) return a;
      if (h.isErrorValue(b)) return b;
      return b === 0 ? { kind: 'error', code: '#DIV/0!' } : Math.trunc(a / b);
    }
    case 'EVEN': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      if (h.isErrorValue(n)) return n;
      const absCeil = Math.ceil(Math.abs(n) / 2) * 2;
      return n < 0 ? -absCeil : absCeil;
    }
    case 'ODD': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      if (h.isErrorValue(n)) return n;
      if (n === 0) return 1;
      const absVal = Math.ceil(Math.abs(n));
      const odd = absVal % 2 === 0 ? absVal + 1 : absVal;
      return n < 0 ? -odd : odd;
    }
    case 'VAR':
    case 'VAR.S':
    case 'VARP':
    case 'VAR.P':
    case 'STDEV':
    case 'STDEV.S':
    case 'STDEVP':
    case 'STDEV.P': {
      const flat = h.flattenArgs(args, ctx);
      const nums: number[] = [];
      for (const item of flat) {
        if (h.isErrorValue(item)) return item;
        if (typeof item === 'number') nums.push(item);
      }
      const isPopulation = name === 'VARP' || name === 'VAR.P' || name === 'STDEVP' || name === 'STDEV.P';
      const denom = isPopulation ? nums.length : nums.length - 1;
      if (denom <= 0) return { kind: 'error', code: '#DIV/0!' };
      const mean = nums.reduce((acc, v) => acc + v, 0) / nums.length;
      const variance = nums.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / denom;
      return name.startsWith('STDEV') ? Math.sqrt(variance) : variance;
    }
    case 'LARGE':
    case 'SMALL': {
      if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
      const flat = h.flattenArgs([args[0]], ctx);
      const k = h.toNumber(args[1], ctx);
      if (h.isErrorValue(k)) return k;
      const nums: number[] = [];
      for (const item of flat) {
        if (h.isErrorValue(item)) return item;
        if (typeof item === 'number') nums.push(item);
      }
      const idx = Math.trunc(k);
      if (idx < 1 || idx > nums.length) return { kind: 'error', code: '#NUM!' };
      nums.sort((a, b) => (name === 'LARGE' ? b - a : a - b));
      return nums[idx - 1];
    }
    case 'RANK': {
      if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
      const target = h.toNumber(args[0], ctx);
      if (h.isErrorValue(target)) return target;
      const order = args.length >= 3 ? h.toNumber(args[2], ctx) : 0;
      if (h.isErrorValue(order)) return order;
      const flat = h.flattenArgs([args[1]], ctx);
      const nums: number[] = [];
      for (const item of flat) {
        if (h.isErrorValue(item)) return item;
        if (typeof item === 'number') nums.push(item);
      }
      if (!nums.includes(target)) return { kind: 'error', code: '#N/A' };
      const ascending = order !== 0;
      let rank = 1;
      for (const n of nums) {
        if (ascending ? n < target : n > target) rank++;
      }
      return rank;
    }
    case 'PERCENTILE': {
      if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
      const k = h.toNumber(args[1], ctx);
      if (h.isErrorValue(k)) return k;
      if (k < 0 || k > 1) return { kind: 'error', code: '#NUM!' };
      const flat = h.flattenArgs([args[0]], ctx);
      const nums: number[] = [];
      for (const item of flat) {
        if (h.isErrorValue(item)) return item;
        if (typeof item === 'number') nums.push(item);
      }
      if (!nums.length) return { kind: 'error', code: '#NUM!' };
      nums.sort((a, b) => a - b);
      const pos = k * (nums.length - 1);
      const lo = Math.floor(pos);
      const hi = Math.ceil(pos);
      return lo === hi ? nums[lo] : nums[lo] + (pos - lo) * (nums[hi] - nums[lo]);
    }
    case 'COUNTIFS': {
      if (args.length < 2 || args.length % 2 !== 0) return { kind: 'error', code: '#VALUE!' };
      const pairs: Array<{ values: Array<NumbersFormulaScalar | ErrorValue>; criteria: NumbersFormulaScalar }> = [];
      for (let i = 0; i < args.length; i += 2) {
        const values = h.flattenArgs([args[i]], ctx);
        const crit = h.toScalar(args[i + 1], ctx);
        if (h.isErrorValue(crit)) return crit;
        pairs.push({ values, criteria: crit });
      }
      const len = pairs[0].values.length;
      if (pairs.some((p) => p.values.length !== len)) return { kind: 'error', code: '#VALUE!' };
      let count = 0;
      for (let idx = 0; idx < len; idx++) {
        let allMatch = true;
        for (const p of pairs) {
          const val = p.values[idx];
          if (h.isErrorValue(val) || !matchesCriteria(val, p.criteria)) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) count++;
      }
      return count;
    }
    case 'SUMIFS':
    case 'AVERAGEIFS': {
      if (args.length < 3 || (args.length - 1) % 2 !== 0) return { kind: 'error', code: '#VALUE!' };
      const targetValues = h.flattenArgs([args[0]], ctx);
      const pairs: Array<{ values: Array<NumbersFormulaScalar | ErrorValue>; criteria: NumbersFormulaScalar }> = [];
      for (let i = 1; i < args.length; i += 2) {
        const values = h.flattenArgs([args[i]], ctx);
        const crit = h.toScalar(args[i + 1], ctx);
        if (h.isErrorValue(crit)) return crit;
        if (values.length !== targetValues.length) return { kind: 'error', code: '#VALUE!' };
        pairs.push({ values, criteria: crit });
      }
      let sum = 0;
      let count = 0;
      for (let idx = 0; idx < targetValues.length; idx++) {
        let allMatch = true;
        for (const p of pairs) {
          const val = p.values[idx];
          if (h.isErrorValue(val) || !matchesCriteria(val, p.criteria)) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          const v = targetValues[idx];
          if (h.isErrorValue(v)) return v;
          if (typeof v === 'number') {
            sum += v;
            count++;
          }
        }
      }
      if (name === 'SUMIFS') return sum;
      return count === 0 ? { kind: 'error', code: '#DIV/0!' } : sum / count;
    }
    case 'PMT': {
      if (args.length < 3) return { kind: 'error', code: '#VALUE!' };
      const rate = h.toNumber(args[0], ctx);
      const nper = h.toNumber(args[1], ctx);
      const pv = h.toNumber(args[2], ctx);
      const fv = args.length >= 4 ? h.toNumber(args[3], ctx) : 0;
      const type = args.length >= 5 ? h.toNumber(args[4], ctx) : 0;
      if (h.isErrorValue(rate)) return rate;
      if (h.isErrorValue(nper)) return nper;
      if (h.isErrorValue(pv)) return pv;
      if (h.isErrorValue(fv)) return fv;
      if (h.isErrorValue(type)) return type;
      if (nper === 0) return { kind: 'error', code: '#NUM!' };
      if (rate === 0) return -(pv + fv) / nper;
      const pvif = Math.pow(1 + rate, nper);
      let pmt = (rate * (pv * pvif + fv)) / (pvif - 1);
      if (type !== 0) pmt /= 1 + rate;
      return -pmt;
    }
    case 'FV': {
      if (args.length < 3) return { kind: 'error', code: '#VALUE!' };
      const rate = h.toNumber(args[0], ctx);
      const nper = h.toNumber(args[1], ctx);
      const pmt = h.toNumber(args[2], ctx);
      const pv = args.length >= 4 ? h.toNumber(args[3], ctx) : 0;
      const type = args.length >= 5 ? h.toNumber(args[4], ctx) : 0;
      if (h.isErrorValue(rate)) return rate;
      if (h.isErrorValue(nper)) return nper;
      if (h.isErrorValue(pmt)) return pmt;
      if (h.isErrorValue(pv)) return pv;
      if (h.isErrorValue(type)) return type;
      if (rate === 0) return -(pv + pmt * nper);
      const factor = Math.pow(1 + rate, nper);
      return -(pv * factor + pmt * (1 + rate * (type !== 0 ? 1 : 0)) * ((factor - 1) / rate));
    }
    case 'PV': {
      if (args.length < 3) return { kind: 'error', code: '#VALUE!' };
      const rate = h.toNumber(args[0], ctx);
      const nper = h.toNumber(args[1], ctx);
      const pmt = h.toNumber(args[2], ctx);
      const fv = args.length >= 4 ? h.toNumber(args[3], ctx) : 0;
      const type = args.length >= 5 ? h.toNumber(args[4], ctx) : 0;
      if (h.isErrorValue(rate)) return rate;
      if (h.isErrorValue(nper)) return nper;
      if (h.isErrorValue(pmt)) return pmt;
      if (h.isErrorValue(fv)) return fv;
      if (h.isErrorValue(type)) return type;
      if (rate === 0) return -(fv + pmt * nper);
      const factor = Math.pow(1 + rate, nper);
      return -(fv + pmt * (1 + rate * (type !== 0 ? 1 : 0)) * ((factor - 1) / rate)) / factor;
    }
    case 'NPV': {
      if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
      const rate = h.toNumber(args[0], ctx);
      if (h.isErrorValue(rate)) return rate;
      if (rate === -1) return { kind: 'error', code: '#DIV/0!' };
      const cashflows = h.flattenArgs(args.slice(1), ctx);
      let npv = 0;
      let period = 1;
      for (const cf of cashflows) {
        if (h.isErrorValue(cf)) return cf;
        if (typeof cf === 'number') {
          npv += cf / Math.pow(1 + rate, period++);
        }
      }
      return npv;
    }
    case 'SLN': {
      if (args.length < 3) return { kind: 'error', code: '#VALUE!' };
      const cost = h.toNumber(args[0], ctx);
      const salvage = h.toNumber(args[1], ctx);
      const life = h.toNumber(args[2], ctx);
      if (h.isErrorValue(cost)) return cost;
      if (h.isErrorValue(salvage)) return salvage;
      if (h.isErrorValue(life)) return life;
      return life === 0 ? { kind: 'error', code: '#DIV/0!' } : (cost - salvage) / life;
    }
    case 'XLOOKUP': {
      if (args.length < 3) return { kind: 'error', code: '#VALUE!' };
      const lookupVal = h.toScalar(args[0], ctx);
      if (h.isErrorValue(lookupVal)) return lookupVal;
      const lookupArr = h.flattenArgs([args[1]], ctx);
      const returnArr = h.flattenArgs([args[2]], ctx);
      if (lookupArr.length !== returnArr.length) return { kind: 'error', code: '#VALUE!' };
      const notFound = args.length >= 4 ? h.toScalar(args[3], ctx) : ({ kind: 'error', code: '#N/A' } as ErrorValue);
      const matchMode = args.length >= 5 ? h.toNumber(args[4], ctx) : 0;
      const searchMode = args.length >= 6 ? h.toNumber(args[5], ctx) : 1;
      if (h.isErrorValue(matchMode)) return matchMode;
      if (h.isErrorValue(searchMode)) return searchMode;
      const indices = Array.from({ length: lookupArr.length }, (_, i) => i);
      if (searchMode === -1) indices.reverse();
      for (const idx of indices) {
        const candidate = lookupArr[idx];
        if (h.isErrorValue(candidate)) continue;
        if (matchMode === 2) {
          if (matchesCriteria(candidate, lookupVal)) return returnArr[idx];
        } else if (
          (typeof candidate === 'number' && typeof lookupVal === 'number' && candidate === lookupVal) ||
          String(candidate ?? '').toLowerCase() === String(lookupVal ?? '').toLowerCase()
        ) {
          return returnArr[idx];
        }
      }
      return notFound;
    }
    case 'ROW': {
      if (!args.length) return ctx.row + 1;
      const arg = args[0];
      if (h.isRangeRef(arg)) return Math.min(arg.startRow, arg.endRow) + 1;
      if (arg && typeof arg === 'object' && 'kind' in arg && arg.kind === 'cell') return arg.row + 1;
      return ctx.row + 1;
    }
    case 'COLUMN': {
      if (!args.length) return ctx.column + 1;
      const arg = args[0];
      if (h.isRangeRef(arg)) return Math.min(arg.startColumn, arg.endColumn) + 1;
      if (arg && typeof arg === 'object' && 'kind' in arg && arg.kind === 'cell') return arg.column + 1;
      return ctx.column + 1;
    }
    case 'PROPER': {
      const text = h.toText(args[0] ?? '', ctx);
      if (h.isErrorValue(text)) return text;
      return text.toLowerCase().replace(/(^|[^a-zA-Z\u00C0-\u024F])([a-zA-Z\u00C0-\u024F])/g, (_, sep, ch) => sep + ch.toUpperCase());
    }
    case 'TEXTJOIN': {
      if (args.length < 3) return { kind: 'error', code: '#VALUE!' };
      const delim = h.toText(args[0], ctx);
      const ignoreEmpty = h.toBoolean(args[1], ctx);
      if (h.isErrorValue(delim)) return delim;
      if (h.isErrorValue(ignoreEmpty)) return ignoreEmpty;
      const items = h.flattenArgs(args.slice(2), ctx);
      const parts: string[] = [];
      for (const item of items) {
        if (h.isErrorValue(item)) return item;
        const text = item === null ? '' : String(item);
        if (ignoreEmpty && text === '') continue;
        parts.push(text);
      }
      return parts.join(delim);
    }
    case 'CHAR': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      if (h.isErrorValue(n)) return n;
      const code = Math.trunc(n);
      if (code < 1 || code > 255) return { kind: 'error', code: '#VALUE!' };
      return String.fromCharCode(code);
    }
    case 'CODE': {
      const text = h.toText(args[0] ?? '', ctx);
      if (h.isErrorValue(text)) return text;
      return text.length ? text.charCodeAt(0) : { kind: 'error', code: '#VALUE!' };
    }
    case 'MROUND': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      const mult = h.toNumber(args[1] ?? 1, ctx);
      if (h.isErrorValue(n)) return n;
      if (h.isErrorValue(mult)) return mult;
      if (mult === 0) return 0;
      if ((n > 0 && mult < 0) || (n < 0 && mult > 0)) return { kind: 'error', code: '#NUM!' };
      return Math.round(n / mult) * mult;
    }
    case 'FACT': {
      const n = h.toNumber(args[0] ?? 0, ctx);
      if (h.isErrorValue(n)) return n;
      const k = Math.trunc(n);
      if (k < 0 || k > 170) return { kind: 'error', code: '#NUM!' };
      let res = 1;
      for (let i = 2; i <= k; i++) res *= i;
      return res;
    }
    case 'GCD':
    case 'LCM': {
      const flat = h.flattenArgs(args, ctx);
      const nums: number[] = [];
      for (const item of flat) {
        if (h.isErrorValue(item)) return item;
        if (typeof item === 'number') {
          if (item < 0) return { kind: 'error', code: '#NUM!' };
          nums.push(Math.trunc(item));
        }
      }
      if (!nums.length) return { kind: 'error', code: '#VALUE!' };
      const gcdTwo = (a: number, b: number): number => {
        let x = Math.abs(a), y = Math.abs(b);
        while (y !== 0) { const t = x % y; x = y; y = t; }
        return x;
      };
      if (name === 'GCD') return nums.reduce((acc, v) => gcdTwo(acc, v));
      return nums.reduce((acc, v) => {
        if (acc === 0 || v === 0) return 0;
        return Math.abs((acc / gcdTwo(acc, v)) * v);
      });
    }
    case 'EDATE':
    case 'EOMONTH': {
      if (args.length < 2) return { kind: 'error', code: '#VALUE!' };
      const start = h.toNumber(args[0], ctx);
      const months = h.toNumber(args[1], ctx);
      if (h.isErrorValue(start)) return start;
      if (h.isErrorValue(months)) return months;
      const d = serialToUtcDate(start);
      const targetYear = d.getUTCFullYear();
      const targetMonth = d.getUTCMonth() + Math.trunc(months);
      if (name === 'EOMONTH') {
        const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0));
        return dateToSerial(lastDay.getUTCFullYear(), lastDay.getUTCMonth() + 1, lastDay.getUTCDate());
      }
      const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
      const clampedDay = Math.min(d.getUTCDate(), maxDay);
      const shifted = new Date(Date.UTC(targetYear, targetMonth, clampedDay));
      return dateToSerial(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
    }
    case 'DATEDIF': {
      if (args.length < 3) return { kind: 'error', code: '#VALUE!' };
      const start = h.toNumber(args[0], ctx);
      const end = h.toNumber(args[1], ctx);
      const unit = h.toText(args[2], ctx);
      if (h.isErrorValue(start)) return start;
      if (h.isErrorValue(end)) return end;
      if (h.isErrorValue(unit)) return unit;
      if (start > end) return { kind: 'error', code: '#NUM!' };
      const d1 = serialToUtcDate(start);
      const d2 = serialToUtcDate(end);
      const u = unit.trim().toUpperCase();
      if (u === 'D') return Math.trunc(end) - Math.trunc(start);
      if (u === 'Y') {
        let years = d2.getUTCFullYear() - d1.getUTCFullYear();
        if (d2.getUTCMonth() < d1.getUTCMonth() || (d2.getUTCMonth() === d1.getUTCMonth() && d2.getUTCDate() < d1.getUTCDate())) years--;
        return years;
      }
      if (u === 'M') {
        let months = (d2.getUTCFullYear() - d1.getUTCFullYear()) * 12 + (d2.getUTCMonth() - d1.getUTCMonth());
        if (d2.getUTCDate() < d1.getUTCDate()) months--;
        return months;
      }
      return { kind: 'error', code: '#NUM!' };
    }
    default:
      return undefined;
  }
}
