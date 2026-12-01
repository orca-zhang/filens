import { columnIndexToName } from './columns';
import type { ParsedCell } from './types';

/** Preview cells derive canonical A1 addresses from their coordinates. */
export class WorksheetValueCell implements ParsedCell {
  constructor(readonly row: number, readonly column: number, private stored: string | number) {}

  get ref(): string { return columnIndexToName(this.column) + this.row; }
  get value(): string { return typeof this.stored === 'string' ? this.stored : String(this.stored); }
  set value(value: string) { this.stored = value; }
  get numericValue(): number | undefined { return typeof this.stored === 'number' ? this.stored : undefined; }
}

const canonicalRef = /^[A-Z]{1,3}[1-9]\d{0,6}$/;
const canonicalInteger = /^(?:0|-?[1-9]\d{0,9})$/;

export function createWorksheetCell(ref: string | undefined, row: number, column: number, value: string,
  valueType: ParsedCell['valueType'], compact = false): ParsedCell {
  let cell: ParsedCell;
  if (compact && row <= 1_048_576 && column <= 16_384 && (ref === undefined || canonicalRef.test(ref))) {
    const integer = !valueType && canonicalInteger.test(value) ? Number(value) : NaN;
    // A signed 31-bit integer fits inline in V8's compressed-pointer representation.
    cell = new WorksheetValueCell(row, column, integer >= -0x40000000 && integer < 0x40000000 ? integer : value);
  } else cell = { ref: ref ?? columnIndexToName(column) + row, row, column, value };
  if (valueType) cell.valueType = valueType;
  return cell;
}

export function copyCellText(raw: string, units: number[]): string {
  // V8 copies slices shorter than 13 code units. Longer captures can keep
  // the whole worksheet XML block alive through a single cell value.
  if (raw.length < 13) return raw;
  let copy = '';
  for (let start = 0; start < raw.length; start += units.length) {
    units.length = Math.min(1024, raw.length - start);
    for (let i = 0; i < units.length; i++) units[i] = raw.charCodeAt(start + i);
    copy += String.fromCharCode(...units);
  }
  return copy;
}

export function createWorksheetFormulaStore(): (formula: string, column: number) => string {
  // Repeated formulas often fill a column. Keep one detached string per Excel column.
  const last: (string | undefined)[] = [];
  const units: number[] = [];
  return (formula, column) => {
    if (column < 1 || column > 16_384) return copyCellText(formula, units);
    const previous = last[column];
    if (previous === formula) return previous;
    return last[column] = copyCellText(formula, units);
  };
}
