import { openZipArchive } from '@filens/core';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { displaySpillCell } from '../src/cell-value';
import { loadXlsxWorkbook, resolveCellValue } from '../src/parser';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import type { ParsedSheet } from '../src/types';
import { createDefinedNameWorkbook } from './fixtures/defined-name-workbook.mjs';

function getCell(sheet: ParsedSheet, ref: string) {
  return sheet.rows.flatMap(row => row.cells).find(cell => cell.ref === ref)!;
}

describe('XLSX defined names', () => {
  it.each([false, true])('streams large name lists with the original scopes (Strict prefix: %s)', async prefixed => {
    const source = await createDefinedNameWorkbook({ bulk: 8_000, prefixed, stored: prefixed });
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get('xl/workbook.xml')!;
    const bytes = vi.spyOn(entry, 'bytes');
    const context = { descriptor: { source }, zipEntries };
    const streamed = await loadXlsxWorkbook(source, context);
    expect(bytes).not.toHaveBeenCalled();
    entry.chunks = undefined;
    const buffered = await loadXlsxWorkbook(source, context);
    expect(bytes).toHaveBeenCalledOnce();
    expect(streamed).toEqual(buffered);
    expect(streamed.warnings).toEqual(['Ignored 2 invalid XLSX defined name entries.', 'Found 2 duplicate XLSX defined name entries.']);
    for (const { sheets: [sheet] } of [streamed, buffered]) {
      expect(['A7', 'B7', 'C7', 'D7', 'XFD1048576'].map(ref => resolveCellValue(sheet, getCell(sheet, ref))))
        .toEqual(['37', '11', '東京 & 🧭', '=BatchDup', '104.5']);
    }
  });

  it('retries namespace aliases after discarding previously streamed definitions', async () => {
    const zip = await JSZip.loadAsync(await createDefinedNameWorkbook({ bulk: 8_000 }));
    const path = 'xl/workbook.xml';
    const xml = await zip.file(path)!.async('string');
    zip.file(path, xml.replace(/<definedName name="終端名"([^<]*)<\/definedName>/,
      '<alias:definedName xmlns:alias="http://schemas.openxmlformats.org/spreadsheetml/2006/main" name="終端名"$1</alias:definedName>'));
    const source = await zip.generateAsync({ type: 'uint8array' });
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get(path)!;
    const bytes = vi.spyOn(entry, 'bytes');
    const chunks = vi.spyOn(entry, 'chunks');
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    expect(chunks).toHaveBeenCalledOnce();
    expect(bytes).toHaveBeenCalledOnce();
    expect(workbook.warnings.at(-1)).toBe('Found 2 duplicate XLSX defined name entries.');
    const [sheet] = workbook.sheets;
    expect(resolveCellValue(sheet, getCell(sheet, 'C7'))).toBe('東京 & 🧭');
  });

  it('uses source tab order, scoped and qualified names, sparse ranges and typed expressions', async () => {
    const workbook = await loadXlsxWorkbook(await createDefinedNameWorkbook());
    const [summary, rates] = workbook.sheets;
    expect(rates.name).toBe("Rates O'Brien");
    expect(workbook.definedNames).toContainEqual({ name: 'Tax', formula: "'Rates O''Brien'!$B$1", sheet: rates.name });
    expect(workbook.warnings).toEqual(['Ignored 2 invalid XLSX defined name entries.', 'Found 1 duplicate XLSX defined name entries.']);
    const value = (ref: string) => resolveCellValue(summary, getCell(summary, ref));
    expect(['B1', 'C1', 'D1', 'E1', 'F1', 'G1', 'H1', 'I1', 'J1', 'K1'].map(value))
      .toEqual(['5', '24', '21', '5.5', '5', '99', '77', '=LoopOne', '=Dup', '=External']);
    expect(['B2', 'C2', 'D2', 'F2', 'G2', 'H2', 'I2', 'J2', 'K2'].map(value))
      .toEqual(["=SUM('Rates O''Brien'!inputs)", '7!', '31', '12', '33', '64.2', '42', '=WrongScope', '=[1]!Rate']);
    expect(['A3', 'C3', 'F3', 'K3', 'A4', 'D4', 'XFD1048576'].map(value)).toEqual(['51', '12', '21', '=Recent', '50', '13', '67.5']);
    expect(resolveCellValue(rates, getCell(rates, 'D1'))).toBe('3');
    expect(resolveCellValue(rates, getCell(rates, 'E1'))).toBe('2.5');
    expect(getCell(summary, 'C2').valueType).toBe('text');
  });

  it('uses an ordinary array constant as a scalar and as a fixed array dependency', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createDefinedNameWorkbook());
    expect(['A5', 'B5', 'F5'].map(ref => resolveCellValue(sheet, getCell(sheet, ref)))).toEqual(['1', '6', '6']);
    expect(displaySpillCell(sheet, 6, 7)?.value).toBe('6');
  });

  it('rebuilds one-sheet scopes and cross-sheet dependencies for each workbook clone', async () => {
    const original = await loadXlsxWorkbook(await createDefinedNameWorkbook());
    const copy = clonePreviewWorkbook(original);
    expect(copy.definedNames?.[0]).not.toBe(original.definedNames?.[0]);
    getCell(copy.sheets[1], 'A1').value = '4';
    expect(resolveCellValue(copy.sheets[0], getCell(copy.sheets[0], 'C1'))).toBe('17');
    expect(resolveCellValue(original.sheets[0], getCell(original.sheets[0], 'C1'))).toBe('24');

    const zip = await JSZip.loadAsync(await createDefinedNameWorkbook());
    zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Solo" r:id="summary"/></sheets><definedNames>'
      + '<definedName name="Rate">2</definedName><definedName name="Rate" localSheetId="0">5</definedName></definedNames></workbook>');
    zip.file('xl/worksheets/summary.xml', '<worksheet><sheetData><row r="1"><c r="A1"><f>Rate+[0]!Rate</f></c></row></sheetData></worksheet>');
    const solo = (await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }))).sheets[0];
    expect(resolveCellValue(solo, getCell(solo, 'A1'))).toBe('7');
  });

  it('bounds repeated name expansion without committing partial dependency results', async () => {
    const zip = await JSZip.loadAsync(await createDefinedNameWorkbook());
    const names = Array.from({ length: 14 }, (_, index) => `<definedName name="_Fan${index}">${index === 13 ? '1'
      : `_Fan${index + 1}+_Fan${index + 1}`}</definedName>`).join('');
    zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Summary" r:id="summary"/></sheets><definedNames>' + names + '</definedNames></workbook>');
    zip.file('xl/worksheets/summary.xml', '<worksheet><sheetData><row r="1">'
      + '<c r="A1"><f>_Fan0+A2</f></c><c r="B1"><f>A1+2</f></c><c r="C1"><f>_Fan8</f></c></row></sheetData></worksheet>');
    const summary = (await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }))).sheets[0];
    expect(resolveCellValue(summary, getCell(summary, 'B1'))).toBe('=A1+2');
    expect(getCell(summary, 'A1').needsCalculation).toBe(true);
    expect(resolveCellValue(summary, getCell(summary, 'C1'))).toBe('32');
  });
});
