import { columnIndexToName } from './columns';
import type { ParsedCell } from './types';

export const emptyPreviewCells: ParsedCell[] = [];
Object.freeze(emptyPreviewCells);

/** Preview cells derive canonical A1 addresses from their coordinates. */
export class WorksheetValueCell implements ParsedCell {
  declare styleIndex?: number;
  declare valueType?: ParsedCell['valueType'];
  declare formula?: string;
  declare sharedFormulaId?: number;
  declare needsCalculation?: boolean;

  constructor(readonly row: number, readonly column: number, private stored: string | number) {}

  get ref(): string { return columnIndexToName(this.column) + this.row; }
  get value(): string { return typeof this.stored === 'string' ? this.stored : String(this.stored); }
  set value(value: string) { this.stored = value; }
  get numericValue(): number | undefined { return typeof this.stored === 'number' ? this.stored : undefined; }
}

// Initializing the style in the constructor avoids a separate property array after plain cells.
class StyledWorksheetValueCell extends WorksheetValueCell {
  constructor(row: number, column: number, stored: string | number, public styleIndex: number) {
    super(row, column, stored);
  }
}

// Initialize formula metadata in the constructor so it fits in the cell object.
class WorksheetFormulaCell extends WorksheetValueCell {
  public needsCalculation: boolean;

  constructor(row: number, column: number, stored: string | number, expression: string | number, uncached: boolean) {
    super(row, column, stored);
    if (typeof expression === 'number') this.sharedFormulaId = expression;
    else this.formula = expression;
    this.needsCalculation = uncached;
  }
}

class StyledWorksheetFormulaCell extends WorksheetFormulaCell {
  constructor(row: number, column: number, stored: string | number, expression: string | number, uncached: boolean, public styleIndex: number) {
    super(row, column, stored, expression, uncached);
  }
}

class TypedWorksheetFormulaCell extends WorksheetFormulaCell {
  constructor(row: number, column: number, stored: string | number, expression: string | number, uncached: boolean,
    public valueType: NonNullable<ParsedCell['valueType']>) {
    super(row, column, stored, expression, uncached);
  }
}

class StyledTypedWorksheetFormulaCell extends StyledWorksheetFormulaCell {
  constructor(row: number, column: number, stored: string | number, expression: string | number, uncached: boolean,
    styleIndex: number, public valueType: NonNullable<ParsedCell['valueType']>) {
    super(row, column, stored, expression, uncached, styleIndex);
  }
}

export function createWorksheetValueCell(row: number, column: number, stored: string | number, styleIndex?: number,
  valueType?: ParsedCell['valueType'], expression?: string | number, uncached?: boolean): ParsedCell {
  if (expression !== undefined && uncached !== undefined) {
    if (styleIndex === undefined) return valueType
      ? new TypedWorksheetFormulaCell(row, column, stored, expression, uncached, valueType)
      : new WorksheetFormulaCell(row, column, stored, expression, uncached);
    return valueType
      ? new StyledTypedWorksheetFormulaCell(row, column, stored, expression, uncached, styleIndex, valueType)
      : new StyledWorksheetFormulaCell(row, column, stored, expression, uncached, styleIndex);
  }
  const cell: ParsedCell = styleIndex === undefined ? new WorksheetValueCell(row, column, stored)
    : new StyledWorksheetValueCell(row, column, stored, styleIndex);
  if (valueType) cell.valueType = valueType;
  return cell;
}

const canonicalRef = /^[A-Z]{1,3}[1-9]\d{0,6}$/;
const canonicalInteger = /^(?:0|-?[1-9]\d{0,9})$/;

export function createWorksheetCell(ref: string | undefined, row: number, column: number, value: string,
  valueType: ParsedCell['valueType'], compact = false, styleIndex?: number, expression?: string | number, uncached?: boolean): ParsedCell {
  if (compact && row <= 1_048_576 && column <= 16_384 && (ref === undefined || canonicalRef.test(ref))) {
    const integer = !valueType && canonicalInteger.test(value) ? Number(value) : NaN;
    // A signed 31-bit integer fits inline in V8's compressed-pointer representation.
    return createWorksheetValueCell(row, column, integer >= -0x40000000 && integer < 0x40000000 ? integer : value, styleIndex,
      valueType, expression, uncached);
  }
  const cell: ParsedCell = { ref: ref ?? columnIndexToName(column) + row, row, column, value };
  if (styleIndex !== undefined) cell.styleIndex = styleIndex;
  if (valueType) cell.valueType = valueType;
  if (typeof expression === 'number') cell.sharedFormulaId = expression;
  else if (expression !== undefined) cell.formula = expression;
  if (expression !== undefined) cell.needsCalculation = uncached;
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

export function createWorksheetTextStore(): (text: string, column: number) => string {
  // Keep one detached string per Excel column when values repeat.
  const last: (string | undefined)[] = [];
  const units: number[] = [];
  return (text, column) => {
    if (column < 1 || column > 16_384) return copyCellText(text, units);
    const previous = last[column];
    if (previous === text) return previous;
    return last[column] = copyCellText(text, units);
  };
}
