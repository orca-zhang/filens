import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { displaySpillCell, resolveCellValue } from '../src/cell-value';
import { loadXlsxWorkbook } from '../src/parser';
import type { ParsedSheet } from '../src/types';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import { createSheetInfoWorkbook } from './fixtures/sheet-info-workbook.mjs';
import { createStructuredReferenceWorkbook } from './fixtures/structured-reference-workbook.mjs';

function getCell(sheet: ParsedSheet, ref: string) {
  return sheet.rows.flatMap(row => row.cells).find(cell => cell.ref === ref)!;
}

it('recalculates sheet metadata in workbook order without reading referenced cell values', async () => {
  const workbook = await loadXlsxWorkbook(await createSheetInfoWorkbook());
  const clone = clonePreviewWorkbook(workbook);
  expect(workbook.sourceSheetNames).toEqual(['Summary', 'Gap', 'Chart', "Rates O'Brien"]);
  expect(clone.sourceSheetNames).not.toBe(workbook.sourceSheetNames);
  for (const { sheets: [summary, chart, rates] } of [workbook, clone]) {
    expect([summary.id, chart.id, rates.id]).toEqual(['9', '2', '4']);
    const value = (ref: string) => resolveCellValue(summary, getCell(summary, ref));
    expect(['A1', 'B1', 'C1', 'D1', 'E1'].map(value)).toEqual(['1', '4', '3', '4', '4']);
    expect(['A2', 'B2', 'C2', 'D2', 'E2'].map(value)).toEqual(['4', '1', '2', '4', '1']);
    expect(['A3', 'B3', 'C3', 'D3', 'E3', 'F3'].map(ref => [value(ref), getCell(summary, ref).valueType])).toEqual(
      ['#NAME?', '#REF!', '#N/A', '#DIV/0!', '#REF!', '#VALUE!'].map(error => [error, 'error'])
    );
    expect(['A4', 'B4', 'C4', 'E4', 'XFD1048576'].map(value)).toEqual(['1', '1', '4', '99', '34']);
    expect(displaySpillCell(summary, 4, 4)?.value).toBe('4');
    expect(resolveCellValue(rates, getCell(rates, 'B1'))).toBe('4');
    expect(resolveCellValue(rates, getCell(rates, 'C1'))).toBe('4');
    expect(getCell(rates, 'A1').needsCalculation).toBe(true);
  }
});

it('reads the owning sheet of structured table references', async () => {
  const zip = await JSZip.loadAsync(await createStructuredReferenceWorkbook());
  zip.file('xl/worksheets/summary.xml', '<worksheet><sheetData><row r="1">'
    + '<c r="A1"><f>SHEET(Sales)</f></c><c r="B1"><f>SHEETS(Revenue)</f></c>'
    + '<c r="C1"><f>SHEET(FilteredRows[Value])</f></c></row></sheetData></worksheet>');
  const { sheets: [summary] } = await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }));
  expect(['A1', 'B1', 'C1'].map(ref => resolveCellValue(summary, getCell(summary, ref)))).toEqual(['2', '1', '3']);
});
