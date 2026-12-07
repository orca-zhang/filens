import { columnRangeLookup } from './column-styles';
import type { ParsedCell, ParsedSheet } from './types';

export function worksheetPhoneticGuide(sheet: ParsedSheet) {
  const columns = sheet.phoneticColumns?.length ? columnRangeLookup(sheet.phoneticColumns) : undefined;
  return (cell: ParsedCell, rowDefault: boolean | undefined) => {
    const guide = cell.richText?.phoneticGuide;
    return guide && (cell.showPhonetic ?? rowDefault ?? Boolean(columns?.(cell.column))) ? guide : undefined;
  };
}
