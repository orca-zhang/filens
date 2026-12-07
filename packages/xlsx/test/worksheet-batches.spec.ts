import { openZipArchive } from '@filens/core';
import { XMLParser } from 'fast-xml-parser';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as formulaRegex from '../src/formula-regex';
import { displaySpillCell, externalWorkbookCache, resolveFormulaLinkTarget } from '../src/cell-value';
import { conditionalFormattingWindow } from '../src/conditional-formatting';
import { loadXlsxWorkbook, readXlsxWorkbook, resolveCellValue } from '../src/parser';
import { createDeferredRichValueWorkbook, createEmptyTemplateWorkbook, createImplicitCoordinateWorkbook, createRichErrorWorkbook, createUtf8BlockWorkbook, createWorksheetBatchWorkbook, prefixXmlElements } from './fixtures/worksheet-batches.mjs';
import { createCellImageWorkbook } from './fixtures/cell-image-workbook.mjs';
import { createColumnStyledWorkbookFixture, createManySheetWorkbook, createWorkbookFixture } from './fixtures/workbook.mjs';
import { createArraySpillWorkbook } from './fixtures/array-selection-workbook.mjs';
import { createExternalReferenceWorkbook, createSavedFormulaDependencyWorkbook, createSharedFormulaDependencyWorkbook } from './fixtures/external-reference-workbook.mjs';
import { createPivotQueryWorkbook } from './fixtures/pivot-query-workbook.mjs';
import { createSavedWorksheetViewWorkbook } from './fixtures/styled-workbook.mjs';
import { createLargeFirstWorksheetFixture } from './fixtures/range-workbook.mjs';

const chunkStart = '<worksheet><sheetData>';
const inlineBatchStart = '<inlineCells>';
afterEach(() => vi.restoreAllMocks());

describe('large worksheet XML parsing', () => {
  it.each([false, true])('streams rows after wide column metadata across a split sheetData opening (prefixed: %s)', async prefixed => {
    const source = await createLargeFirstWorksheetFixture({ wideColumns: true, prefixed });
    const path = 'xl/worksheets/sheet1.xml';
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get(path)!;
    const bytes = await entry.bytes();
    const opening = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).indexOf(prefixed ? '<main:sheetData>' : '<sheetData>');
    expect(opening).toBeGreaterThan(512 * 1024);
    const split = opening + 4, next = split + 768 * 1024;
    const read = vi.spyOn(entry, 'bytes');
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const onRows = vi.fn();
    entry.chunks = async function* () {
      yield bytes.subarray(0, split);
      yield bytes.subarray(split, next);
      expect(onRows.mock.calls[0]?.[0].rows[0].cells[0].value).toBe('First 1');
      yield bytes.subarray(next);
    };
    const context = { descriptor: { source }, zipEntries };
    const streamed = await readXlsxWorkbook(source, context, { onRows });
    expect(read).not.toHaveBeenCalled();
    const columns = prefixed ? '<main:cols><main:col ' : '<cols><col ';
    expect(parse.mock.calls.filter(([xml]) => typeof xml === 'string' && xml.includes(columns))).toHaveLength(1);
    const first = onRows.mock.calls[0][0];
    expect(first.rows[0].cells[0].value).toBe('First 1');
    expect(first.columnWidthSource.ranges).toHaveLength(16_384);
    expect(first.columnWidthSource.ranges[0]).toEqual({ firstColumn: 1, lastColumn: 1, width: 24, customWidth: true });
    expect(first.hiddenColumns).toEqual([{ first: 5, last: 5 }]);
    expect(streamed.sheets[0]).toMatchObject({
      columnWidthSource: first.columnWidthSource,
      hiddenColumns: first.hiddenColumns,
      merges: [{ firstRow: 3, lastRow: 3, firstColumn: 1, lastColumn: 4 }],
      conditionalRules: [{ style: { fill: { color: '#00FF00' } } }]
    });
    entry.chunks = async function* () {
      yield bytes;
      yield new TextEncoder().encode(prefixed ? '</main:worksheet>' : '</worksheet>');
    };
    expect(await readXlsxWorkbook(source, context, {})).toEqual(streamed);
    expect(read).toHaveBeenCalledOnce();
  });

  it('resolves wide column metadata again when the worksheet tail changes parser scope', async () => {
    const zip = await JSZip.loadAsync(await createLargeFirstWorksheetFixture({ wideColumns: true }));
    const path = 'xl/worksheets/sheet1.xml';
    const namespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const xml = (await zip.file(path)!.async('string'))
      .replace('<col min="5" ', '<col xmlns="urn:foreign" min="5" ')
      .replace('</worksheet>', `<s:hyperlinks xmlns:s="${namespace}"><s:hyperlink ref="A1" location="A2"/></s:hyperlinks></worksheet>`);
    zip.file(path, xml);
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get(path)!;
    const read = vi.spyOn(entry, 'bytes');
    const onRows = vi.fn();
    const { sheets: [sheet] } = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, { onRows });
    expect(read).not.toHaveBeenCalled();
    expect(onRows.mock.calls[0][0].hiddenColumns).toEqual([{ first: 5, last: 5 }]);
    expect(sheet.hiddenColumns).toBeUndefined();
    expect(sheet.columnWidthSource?.ranges).toHaveLength(16_383);
    expect(sheet.hyperlinks).toHaveLength(1);
  });

  it('publishes saved view settings before a prefixed worksheet finishes streaming', async () => {
    const zip = await JSZip.loadAsync(await createSavedWorksheetViewWorkbook());
    const path = 'xl/worksheets/view2.xml';
    const worksheet = (await zip.file(path)!.async('string')).replace('<sheetView ', '<sheetView zoomScale="175" ')
      .replace('</sheetView>', '<selection pane="bottomRight" activeCell="B2" sqref="B2"/>'
        + '<selection activeCellId="2" sqref="A1 XFE1 D2:F2 XFD1048576"/></sheetView>')
      .replace('<row r="1048576">', Array.from({ length: 12_000 }, (_, index) => {
        const row = index + 3;
        return `<row r="${row}"><c r="A${row}"><v>0</v></c></row>`;
      }).join('') + '<row r="1048576">');
    const xml = prefixXmlElements(worksheet);
    zip.file(path, xml);
    const outOfRange = 'xl/worksheets/view3.xml';
    zip.file(outOfRange, (await zip.file(outOfRange)!.async('string')).replace('<sheetView ', '<sheetView zoomScale="401" '));
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get(path)!;
    const bytes = new TextEncoder().encode(xml);
    const read = vi.spyOn(entry, 'bytes');
    const onRows = vi.fn();
    entry.chunks = async function* () {
      for (let offset = 0; offset < bytes.length; offset += 32_768) {
        if (offset > 600_000) {
          expect(onRows.mock.calls.some(([sheet, index]) => index === 1 && sheet.tabColor === '#285AAB' && sheet.showRowColHeaders === false
            && sheet.showZeros === false && sheet.zoomScale === 175 && sheet.selection?.active.column === 4
            && sheet.rows[0]?.cells[0]?.value === '0')).toBe(true);
        }
        yield bytes.subarray(offset, offset + 32_768);
      }
    };
    const streamed = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, { onRows });
    expect(read).not.toHaveBeenCalled();
    expect(streamed.sheets[0].showZeros).toBeUndefined();
    expect(streamed.sheets[0].showRowColHeaders).toBeUndefined();
    expect(streamed.sheets[1].selection).toEqual({
      active: { row: 2, column: 4 },
      ranges: [{ firstRow: 1, lastRow: 1, firstColumn: 1, lastColumn: 1 },
        { firstRow: 2, lastRow: 2, firstColumn: 4, lastColumn: 6 },
        { firstRow: 1048576, lastRow: 1048576, firstColumn: 16384, lastColumn: 16384 }]
    });
    expect(streamed.sheets.map(sheet => sheet.tabColor)).toEqual([undefined, '#285AAB', '#33FF33', '#F5CB5C']);
    expect(streamed.sheets.map(sheet => sheet.zoomScale)).toEqual([undefined, 175, undefined, undefined]);
    for (const sheet of streamed.sheets.slice(1)) {
      expect(sheet).toMatchObject({ showZeros: false, showRowColHeaders: false });
      expect(resolveCellValue(sheet, sheet.rows.at(-1)!.cells.at(-1)!)).toBe('1');
    }
  });

  it('keeps a worksheet-sized saved selection sparse in the preview', async () => {
    const zip = await JSZip.loadAsync(await createWorkbookFixture());
    zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetViews><sheetView><selection activeCell="A1" sqref="A1:XFD1048576"/>'
      + '</sheetView></sheetViews><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>');
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const buffered = (await loadXlsxWorkbook(source)).sheets[0];
    const preview = (await readXlsxWorkbook(source, { descriptor: { source } }, {})).sheets[0];
    expect(buffered).toMatchObject({ rowCount: 1, columnCount: 1, selection: preview.selection });
    expect(preview).toMatchObject({ rowCount: 1048576, columnCount: 16384,
      selection: { active: { row: 1, column: 1 },
        ranges: [{ firstRow: 1, firstColumn: 1, lastRow: 1048576, lastColumn: 16384 }] }
    });
    expect(preview.rows).toHaveLength(1);
    expect(preview.rows[0].cells).toHaveLength(1);
  });

  it.each(['success', 'invalid XML', 'abort'])('clears protected buffered XML after a workbook read (%s)', async outcome => {
    let source = await createWorkbookFixture();
    if (outcome === 'invalid XML') {
      const zip = await JSZip.loadAsync(source);
      zip.file('xl/workbook.xml', '<workbook><!-- unfinished');
      source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    }
    const zipEntries = await openZipArchive(source, { sensitive: true });
    const observed = new Map<string, Uint8Array>();
    const controller = new AbortController();
    for (const [name, entry] of zipEntries) {
      if (entry.directory) continue;
      const read = entry.bytes.bind(entry);
      entry.bytes = async (password, signal) => {
        const bytes = await read(password, signal);
        expect(bytes[0]).toBe(60);
        observed.set(name, bytes);
        if (outcome === 'abort') controller.abort();
        return bytes;
      };
    }

    const load = loadXlsxWorkbook(source, { descriptor: { source, sensitive: true }, zipEntries, signal: controller.signal });
    if (outcome === 'success') {
      expect((await load).sheets.map(sheet => sheet.rows[0].cells[0].value)).toEqual(['First 1', 'Second 1']);
      expect(observed.has('xl/worksheets/sheet1.xml')).toBe(true);
      expect(observed.has('xl/worksheets/sheet2.xml')).toBe(true);
    } else if (outcome === 'abort') await expect(load).rejects.toMatchObject({ name: 'AbortError' });
    else await expect(load).rejects.toThrow('Comment is not closed');
    expect(observed.has('xl/workbook.xml')).toBe(true);
    for (const bytes of observed.values()) expect(bytes.every(byte => byte === 0)).toBe(true);
  });

  it.each([false, true])('streams template metadata after a self-closing sheetData node (Strict prefix: %s)', async prefixed => {
    const source = await createEmptyTemplateWorkbook({ prefixed, stored: prefixed, validationCount: 3500 });
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get('xl/worksheets/template.xml')!;
    const bytes = vi.spyOn(entry, 'bytes');
    const readStrings = vi.spyOn(zipEntries.get('xl/sharedStrings.xml')!, 'bytes');
    const context = { descriptor: { source }, zipEntries };
    const onRows = vi.fn();
    const streamed = await readXlsxWorkbook(source, context, { onRows });
    expect(bytes).not.toHaveBeenCalled();
    expect(readStrings).not.toHaveBeenCalled();
    expect(onRows).not.toHaveBeenCalled();
    const [sheet] = streamed.sheets;
    expect(sheet.rows).toEqual([]);
    expect(sheet).toMatchObject({ showGridLines: false, rowCount: 1048576, columnCount: 16384, merges: [
      { firstRow: 1, lastRow: 1, firstColumn: 1, lastColumn: 2 },
      { firstRow: 1048576, lastRow: 1048576, firstColumn: 16382, lastColumn: 16384 }
    ] });
    expect(sheet.conditionalRules).toMatchObject([{ style: { fill: { type: 'solid', color: '#DCFCE7' } } }]);
    entry.chunks = undefined;
    zipEntries.delete('xl/sharedStrings.xml');
    expect(await readXlsxWorkbook(source, context, {})).toEqual(streamed);
    expect(bytes).toHaveBeenCalledOnce();
  });

  it.each([false, true])('streams large cached external sheets (stored: %s)', async storedCache => {
    const cacheRows = 6200;
    const source = await createExternalReferenceWorkbook({ cacheRows, storedCache, mixedCacheRows: true });
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get('xl/externalLinks/data.xml')!;
    const bytes = vi.spyOn(entry, 'bytes');
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const context = { descriptor: { source }, zipEntries };
    const streamed = await loadXlsxWorkbook(source, context);
    expect(bytes).not.toHaveBeenCalled();
    expect(parse.mock.calls.some(([xml]) => typeof xml === 'string' && xml.includes('<x:row r="3000">'))).toBe(false);
    expect(parse.mock.calls.some(([xml]) => typeof xml === 'string' && xml.includes('<x:cell r="B1" t="b">'))).toBe(false);
    expect(parse.mock.calls.some(([xml]) => typeof xml === 'string' && xml.includes('東京 &amp; 🧭'))).toBe(false);
    parse.mockRestore();

    entry.chunks = undefined;
    const buffered = await loadXlsxWorkbook(source, context);
    expect(bytes).toHaveBeenCalledOnce();
    const calculate = ({ sheets: [sheet] }: typeof streamed) => sheet.rows.flatMap(row =>
      row.cells.map(cell => [resolveCellValue(sheet, cell), cell.valueType]));
    expect(calculate(streamed)).toEqual(calculate(buffered));
    expect(calculate(streamed).slice(-9)).toEqual([
      [String(cacheRows * (cacheRows + 11) / 2), undefined], ['東京 & 🧭', 'text'], ['8', undefined],
      ['  東京 & 🧭 中 &lt;  ', 'text'], ['TRUE', 'boolean'], ['#DIV/0!', 'error'], ['2024-02-29 14:30', 'text'],
      ['0', undefined], ['84', undefined]
    ]);
    expect(streamed.sheets.map(sheet => sheet.name)).toEqual(['Summary', 'Data']);
  });

  it('loads the external cache when INDIRECT takes a workbook address from a cell', async () => {
    const summaryXml = '<worksheet><sheetData><row r="1">'
      + '<c r="A1"><f>INDIRECT(B1)</f></c><c r="B1" t="inlineStr"><is><t>[1]Data!A1</t></is></c>'
      + '</row></sheetData></worksheet>';
    const { sheets: [sheet] } = await readXlsxWorkbook(await createExternalReferenceWorkbook({ summaryXml }), undefined, {});
    expect(resolveCellValue(sheet, sheet.rows[0].cells[0])).toBe('2');
  });

  it.each([false, true])('uses saved scalar results without preparing unused dependencies (streamed: %s)', async streamedWorksheet => {
    const source = await createSavedFormulaDependencyWorkbook({ streamedWorksheet });
    const zipEntries = await openZipArchive(source);
    const cache = zipEntries.get('xl/externalLinks/data.xml')!;
    const chunks = vi.spyOn(cache, 'chunks');
    const bytes = vi.spyOn(cache, 'bytes');
    const regex = vi.spyOn(formulaRegex, 'prepareFormulaRegex').mockResolvedValue(true);
    const context = { descriptor: { source }, zipEntries };
    const { sheets: [sheet] } = await readXlsxWorkbook(source, context, {});
    expect(chunks).not.toHaveBeenCalled();
    expect(bytes).not.toHaveBeenCalled();
    expect(regex).not.toHaveBeenCalled();
    expect(sheet.rows[0].cells.map(cell => resolveCellValue(sheet, cell))).toEqual(['87', 'Saved text', '88', 'Saved & 中']);
    expect(sheet.rows.at(-1)?.cells[0]).toMatchObject({ ref: 'XFD1048576', value: '901', formula: 'SUM([1]Data!C:C)' });

    const { sheets: [complete] } = await loadXlsxWorkbook(source, context);
    expect(chunks).toHaveBeenCalled();
    expect(regex).toHaveBeenCalled();
    expect(complete.rows[0].cells.map(cell => resolveCellValue(complete, cell))).toEqual(['87', 'Saved text', '88', 'Saved & 中']);
  });

  it.each([false, true])('prepares shared formula dependencies only for groups with missing values (streamed: %s)', async streamedWorksheet => {
    const regex = vi.spyOn(formulaRegex, 'prepareFormulaRegex').mockResolvedValue(true);
    for (const uncachedFollower of [false, true]) {
      const source = await createSharedFormulaDependencyWorkbook({ streamedWorksheet, uncachedFollower });
      const zipEntries = await openZipArchive(source);
      const cache = vi.spyOn(zipEntries.get('xl/externalLinks/data.xml')!, 'chunks');
      const context = { descriptor: { source }, zipEntries };
      const { sheets: [sheet] } = await readXlsxWorkbook(source, context, {});
      expect(cache).toHaveBeenCalledTimes(uncachedFollower ? 1 : 0);
      expect(regex).not.toHaveBeenCalled();
      expect(sheet.rows[1].cells[0]).toMatchObject({ value: '', valueType: 'text', needsCalculation: false });
      expect(sheet.rows[0].cells.map(cell => resolveCellValue(sheet, cell))).toEqual(['87', 'Saved text', '88', 'Saved & 中']);
      expect(sheet.rows.at(-1)?.cells.map(cell => resolveCellValue(sheet, cell)))
        .toEqual(uncachedFollower ? ['1048578', '1048579'] : ['901', '902']);
      expect(sheet.sharedFormulas?.[0]?.formula).toBe('[1]Data!$A$1+ROW()');
      if (!uncachedFollower) {
        await loadXlsxWorkbook(source, context);
        expect(cache).toHaveBeenCalledOnce();
        expect(regex).toHaveBeenCalled();
        regex.mockClear();
      }
    }
  });

  it('prepares destinations for shared hyperlinks whose labels are all saved', async () => {
    const summaryXml = '<worksheet><sheetData><row r="1">'
      + '<c r="A1" t="str"><f t="shared" si="0" ref="A1:A2">HYPERLINK("https://example.invalid/item/"&amp;[1]Data!$A$1&amp;ROW(),"Label")</f>'
      + '<v>First</v></c></row><row r="2"><c r="A2" t="str"><f t="shared" si="0"/><v>Second</v></c></row>'
      + '</sheetData></worksheet>';
    const source = await createExternalReferenceWorkbook({ summaryXml });
    const { sheets: [sheet] } = await readXlsxWorkbook(source, { descriptor: { source } }, {});
    expect(sheet.rows.map(row => resolveFormulaLinkTarget(sheet, row.cells[0])))
      .toEqual(['https://example.invalid/item/21', 'https://example.invalid/item/22']);
  });

  it('loads a translated PivotTable anchor when only the shared master has a saved result', async () => {
    const zip = await JSZip.loadAsync(await createPivotQueryWorkbook());
    for (const uncachedFollower of [false, true]) {
      zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="A1">'
        + '<f t="shared" si="0" ref="A1:A10">GETPIVOTDATA("Sales",\'Saved Pivot\'!$A3)</f><v>997</v></c></row>'
        + '<row r="10"><c r="A10"><f t="shared" si="0"/>' + (uncachedFollower ? '' : '<v>60</v>')
        + '</c></row></sheetData></worksheet>');
      const source = await zip.generateAsync({ type: 'uint8array' });
      const zipEntries = await openZipArchive(source);
      const pivot = vi.spyOn(zipEntries.get('xl/pivotTables/pivotTable2.xml')!, 'bytes');
      const { sheets: [sheet] } = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, {});
      expect(pivot).toHaveBeenCalledTimes(uncachedFollower ? 1 : 0);
      expect(sheet.rows.map(row => resolveCellValue(sheet, row.cells[0]))).toEqual(['997', '60']);
    }
  });

  it.each(['shared', 'array', 'hyperlink'] as const)('prepares the dependencies of a saved %s formula when its expression is still used', async type => {
    const rows = {
      shared: '<row r="1"><c r="A1"><f t="shared" si="0" ref="A1:A2">[1]Data!$A$1</f><v>2</v></c></row>'
        + '<row r="2"><c r="A2"><f t="shared" si="0"/></c></row>',
      array: '<row r="1"><c r="A1"><f t="array" ref="A1:C1">TRANSPOSE([1]Data!A1:A3)</f><v>2</v></c></row>',
      hyperlink: '<row r="1"><c r="A1" t="str"><f>HYPERLINK("https://example.invalid/item/"&amp;[1]Data!A1,"Label")</f>'
        + '<v>Label</v></c></row>'
    };
    const summaryXml = '<worksheet><sheetData>' + rows[type] + '</sheetData></worksheet>';
    const source = await createExternalReferenceWorkbook({ summaryXml });
    const { sheets: [sheet] } = await readXlsxWorkbook(source, { descriptor: { source } }, {});
    if (type === 'shared') expect(resolveCellValue(sheet, sheet.rows[1].cells[0])).toBe('2');
    else if (type === 'array') expect(displaySpillCell(sheet, 1, 3)?.value).toBe('5');
    else expect(resolveFormulaLinkTarget(sheet, sheet.rows[0].cells[0])).toBe('https://example.invalid/item/2');
  });

  it('loads the external cache referenced only by a conditional-formatting percentage formula', async () => {
    const summaryXml = '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row>'
      + '<row r="2"><c r="A2"><v>3</v></c></row><row r="3"><c r="A3"><v>5</v></c></row></sheetData>'
      + '<conditionalFormatting sqref="A1:A3"><cfRule type="colorScale" priority="1"><colorScale>'
      + '<cfvo type="min"/><cfvo type="percent" val="[1]Data!A1*25"/><cfvo type="max"/>'
      + '<color rgb="FFFF0000"/><color rgb="FF00FF00"/><color rgb="FF0000FF"/>'
      + '</colorScale></cfRule></conditionalFormatting></worksheet>';
    const { sheets: [sheet] } = await readXlsxWorkbook(await createExternalReferenceWorkbook({ summaryXml }), undefined, {});
    expect(conditionalFormattingWindow(sheet, 2, 2, 1, 1)?.(2, 1, sheet.rows[1].cells[0])?.fill?.color).toBe('#00FF00');
  });

  it('cancels a large external cache read without restarting from buffered XML', async () => {
    const source = await createExternalReferenceWorkbook({ cacheRows: 2400 });
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get('xl/externalLinks/data.xml')!;
    const bytes = vi.spyOn(entry, 'bytes');
    const chunks = entry.chunks!.bind(entry);
    const controller = new AbortController();
    entry.chunks = async function* (signal, options) {
      for await (const chunk of chunks(signal, options)!) {
        yield chunk;
        controller.abort();
        return;
      }
    };
    const context = { descriptor: { source }, zipEntries, signal: controller.signal };
    await expect(loadXlsxWorkbook(source, context)).rejects.toMatchObject({ name: 'AbortError' });
    expect(bytes).not.toHaveBeenCalled();
  });

  it('discards partial external cache batches when the XML needs a buffered retry', async () => {
    const zip = await JSZip.loadAsync(await createExternalReferenceWorkbook({ cacheRows: 2400 }));
    const path = 'xl/externalLinks/data.xml';
    const xml = await zip.file(path)!.async('string');
    zip.file(path, xml.replace('</x:sheetData>', '<!-- Trailing comment. --></x:sheetData>'));
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source);
    const read = vi.spyOn(zipEntries.get(path)!, 'bytes');
    const { sheets: [sheet] } = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    expect(read).toHaveBeenCalledOnce();
    expect(sheet.rows.find(row => row.index === 6)?.cells.map(cell => resolveCellValue(sheet, cell)))
      .toEqual(['2893200', '東京 & 🧭', '8']);
  });

  it('resumes direct external cache reads after a batch with a local namespace declaration', async () => {
    const zip = await JSZip.loadAsync(await createExternalReferenceWorkbook({ cacheRows: 4500, mixedCacheRows: true }));
    const path = 'xl/externalLinks/data.xml';
    const xml = await zip.file(path)!.async('string');
    zip.file(path, xml.replace('<x:v>  東京', '<y:v xmlns:y="http://schemas.openxmlformats.org/spreadsheetml/2006/main">  東京')
      .replace('&amp;lt;  </x:v>', '&amp;lt;  </y:v>'));
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source);
    const bytes = vi.spyOn(zipEntries.get(path)!, 'bytes');
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const context = { descriptor: { source }, zipEntries };
    const streamed = await loadXlsxWorkbook(source, context);
    expect(bytes).not.toHaveBeenCalled();
    expect(parse.mock.calls.some(([part]) => typeof part === 'string' && part.includes('<y:v xmlns:y='))).toBe(true);
    expect(parse.mock.calls.some(([part]) => typeof part === 'string' && part.includes('<x:row r="3000">'))).toBe(false);
    parse.mockRestore();
    zipEntries.get(path)!.chunks = undefined;
    const buffered = await loadXlsxWorkbook(source, context);
    expect(externalWorkbookCache(streamed)).toEqual(externalWorkbookCache(buffered));
  });

  it('decodes and clears protected stored workbook XML across UTF-8 block boundaries', async () => {
    const source = await createUtf8BlockWorkbook();
    const zipEntries = await openZipArchive(source, { sensitive: true });
    const worksheet = zipEntries.get('xl/worksheets/rows.xml')!;
    const strings = zipEntries.get('xl/sharedStrings.xml')!;
    const reads = [worksheet, strings].map(entry => vi.spyOn(entry, 'bytes'));
    const decode = vi.spyOn(TextDecoder.prototype, 'decode');
    const onRows = vi.fn();
    const { sheets: [sheet] } = await readXlsxWorkbook(source, { descriptor: { source, sensitive: true }, zipEntries }, { onRows });
    const blocks = decode.mock.calls.flatMap(([input, options]) => input instanceof Uint8Array && options?.stream ? [input] : []);
    expect(Math.max(...blocks.map(block => block.byteLength))).toBe(128 * 1024);
    for (const block of blocks) expect(block.every(byte => byte === 0)).toBe(true);
    for (const read of reads) expect(read).not.toHaveBeenCalled();
    expect(onRows.mock.calls[0][0].rows[0].cells.map(cell => cell.value)).toEqual(['中文 🧭', '𠮷 & 星']);
    expect(sheet.rows[0].cells.map(cell => cell.value)).toEqual(['中文 🧭', '𠮷 & 星']);
    expect(sheet.rows.at(-1)?.cells[0]).toMatchObject({ ref: 'XFD1048576', value: '最後' });
  });

  it.each([false, true])('resolves saved cell image relationships without reading media (prefixed=%s)', async prefixed => {
    const source = await createCellImageWorkbook({ large: true, prefixed });
    const zipEntries = await openZipArchive(source);
    const context = { descriptor: { source }, zipEntries };
    const onRows = vi.fn(), onImageEntries = vi.fn();
    const mediaReads = [...zipEntries.entries()].filter(([name]) => name.endsWith('.png'))
      .map(([, entry]) => vi.spyOn(entry, 'bytes'));
    const streamed = await readXlsxWorkbook(source, context, { onRows, onImageEntries });
    expect(streamed.hasCellImages).toBe(true);
    expect(onImageEntries).toHaveBeenCalledExactlyOnceWith(zipEntries);
    expect(onRows.mock.calls[0][0].rows[0].cells.map(cell => cell.image)).toEqual([
      { part: 'xl/media/red.png', alt: 'Red & warm' }, { part: 'xl/media/red.png', alt: '' }, undefined
    ]);
    const [sheet] = streamed.sheets;
    expect(sheet.rows.at(-1)?.cells[0]).toMatchObject({ ref: 'XFD1048576', image: { part: 'xl/media/blue.png', alt: 'Far blue' } });
    expect(sheet.rows[0].cells[2].value).toBe('#VALUE!');
    zipEntries.get('xl/worksheets/pictures.xml')!.chunks = undefined;
    expect(await readXlsxWorkbook(source, context, {})).toEqual(streamed);
    for (const read of mediaReads) expect(read).not.toHaveBeenCalled();
  });

  it.each([
    { prefixed: false, storedMetadata: false },
    { prefixed: true, storedMetadata: true }
  ])('restores rich cached errors in streamed and buffered worksheets (%o)', async settings => {
    const source = await createRichErrorWorkbook({ ...settings, large: true });
    const zipEntries = await openZipArchive(source);
    const parts = ['xl/metadata/records.xml', 'xl/custom/error-values.xml', 'xl/worksheets/rows.xml'];
    const bytes = parts.map(part => vi.spyOn(zipEntries.get(part)!, 'bytes'));
    const context = { descriptor: { source }, zipEntries };
    const onRows = vi.fn();
    const streamed = await readXlsxWorkbook(source, context, { onRows });
    for (const read of bytes) expect(read).not.toHaveBeenCalled();
    expect(onRows.mock.calls[0][0].rows[0].cells[0]).toMatchObject({ value: '#CALC!', valueType: 'error', needsCalculation: false });
    for (const part of parts) zipEntries.get(part)!.chunks = undefined;
    const buffered = await readXlsxWorkbook(source, context, {});
    expect(buffered).toEqual(streamed);
    const [sheet] = buffered.sheets;
    expect(sheet.arrayFormulas?.[0]).toMatchObject({ firstRow: 2, lastRow: 3, dynamic: true });
    expect(sheet.rows[0].cells.map(cell => resolveCellValue(sheet, cell)))
      .toEqual(['#CALC!', '42', '#SPILL!', '#VALUE!', '#VALUE!', '2', 'kept', '#VALUE!']);
    expect(sheet.rows.at(-1)?.cells[0]).toMatchObject({ ref: 'XFD1048576', value: '#CONNECT!', valueType: 'error' });
    expect(displaySpillCell(sheet, 3, 1)?.value).toBe('2');
  });

  it.each([false, true])('reads rich values only for saved error cells and reuses workbook metadata (errors: %s)', async withErrors => {
    const source = await createDeferredRichValueWorkbook({ withErrors, padding: withErrors ? 66_000 : 9_000, prefixed: withErrors });
    const zipEntries = await openZipArchive(source);
    const metadata = zipEntries.get('xl/metadata/records.xml')!;
    const structures = zipEntries.get('xl/custom/error-structures.xml')!;
    const values = zipEntries.get('xl/custom/error-values.xml')!;
    const metadataChunks = vi.spyOn(metadata, 'chunks');
    const metadataBytes = vi.spyOn(metadata, 'bytes');
    const structureBytes = vi.spyOn(structures, 'bytes');
    const valueChunks = vi.spyOn(values, 'chunks');
    const valueBytes = vi.spyOn(values, 'bytes');
    const published = vi.fn();
    const workbook = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, {
      onRows() {}, onSheet(sheet) {
        if (sheet.name === 'Dynamic') {
          expect(structureBytes).not.toHaveBeenCalled();
          expect(valueChunks).not.toHaveBeenCalled();
          expect(valueBytes).not.toHaveBeenCalled();
        }
        published(sheet.name);
      }
    });
    expect(metadataChunks).toHaveBeenCalledOnce();
    expect(metadataBytes).not.toHaveBeenCalled();
    expect(structureBytes).toHaveBeenCalledTimes(Number(withErrors));
    expect(valueChunks).toHaveBeenCalledTimes(Number(withErrors));
    expect(valueBytes).not.toHaveBeenCalled();
    const [dynamic, errors] = workbook.sheets;
    expect(dynamic.arrayFormulas?.[0].dynamic).toBe(true);
    expect(displaySpillCell(dynamic, 2, 1)?.value).toBe('18');
    expect(resolveCellValue(dynamic, dynamic.rows.at(-1)!.cells[0])).toBe('35');
    if (withErrors) {
      expect(published.mock.calls.map(([name]) => name)).toEqual(['Dynamic', 'Errors']);
      expect(errors.rows[0].cells[0].value).toBe('#CALC!');
      expect(errors.rows.at(-1)?.cells[0]).toMatchObject({ ref: 'XFD1048576', value: '#CONNECT!' });
    }
  });

  it('propagates cancellation from a rich-value part without reading the full entry', async () => {
    const source = await createRichErrorWorkbook({ large: true });
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get('xl/custom/error-values.xml')!;
    const bytes = vi.spyOn(entry, 'bytes');
    const chunks = entry.chunks!.bind(entry);
    const controller = new AbortController();
    entry.chunks = async function* (signal, options) {
      for await (const chunk of chunks(signal, options)!) {
        yield chunk;
        controller.abort();
        return;
      }
    };
    const context = { descriptor: { source }, zipEntries, signal: controller.signal };
    await expect(loadXlsxWorkbook(source, context)).rejects.toMatchObject({ name: 'AbortError' });
    expect(bytes).not.toHaveBeenCalled();
  });

  it.each([false, true])('streams workbook metadata before classifying spills (prefixed: %s)', async prefixedMetadata => {
    const source = await createArraySpillWorkbook({ richMetadata: 22000, dynamicMetadata: 24000, prefixedMetadata });
    const zipEntries = await openZipArchive(source);
    const entry = zipEntries.get('xl/metadata/arrays.xml')!;
    const read = vi.spyOn(entry, 'bytes');
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const context = { descriptor: { source }, zipEntries };
    const workbook = await readXlsxWorkbook(source, context, {});
    expect(read).not.toHaveBeenCalled();
    const xml = parse.mock.calls.flatMap(([source]) => typeof source === 'string' ? [source] : []);
    for (const batches of [xml.filter(part => part.includes('<xda:dynamicArrayProperties')),
      xml.filter(part => /<(?:s:)?cellMetadata[\s>]/.test(part) && /<(?:s:)?rc\s/.test(part))]) {
      expect(batches).toHaveLength(1);
      expect(Math.max(...batches.map(part => part.length))).toBeLessThanOrEqual(512 * 1024 + 1024);
    }
    expect(parse.mock.calls.some(([xml]) => typeof xml === 'string' && xml.includes('xlrd:rvb'))).toBe(false);
    expect(workbook.sheets[0].arrayFormulas?.[0]).toMatchObject({ firstRow: 1, firstColumn: 1, dynamic: true });
    expect(workbook.sheets[0].arrayFormulas?.find(range => range.firstRow === 4 && range.firstColumn === 7)?.dynamic).toBeUndefined();
    expect(workbook.sheets[2].arrayFormulas?.[0]).toMatchObject({ lastRow: 1048576, lastColumn: 16384, dynamic: true });
    entry.chunks = undefined;
    expect(await readXlsxWorkbook(source, context, {})).toEqual(workbook);
    expect(read).toHaveBeenCalledOnce();
  });

  it.each([false, true])('retries workbook metadata in the buffered parser (late types: %s)', async lateTypes => {
    const zip = await JSZip.loadAsync(await createArraySpillWorkbook({ richMetadata: 22000, dynamicMetadata: 24000 }));
    const path = 'xl/metadata/arrays.xml';
    const metadata = await zip.file(path)!.async('string');
    const types = metadata.match(/<metadataTypes>.*?<\/metadataTypes>/)![0];
    zip.file(path, lateTypes ? metadata.replace(types, '').replace('</cellMetadata>', '</cellMetadata>' + types)
      : metadata.replace('</cellMetadata>', '<!-- Preserve the original XML scope. --></cellMetadata>'));
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source);
    const read = vi.spyOn(zipEntries.get(path)!, 'bytes');
    const workbook = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, {});
    expect(read).toHaveBeenCalledOnce();
    expect(workbook.sheets[2].arrayFormulas?.[0]).toMatchObject({ lastRow: 1048576, lastColumn: 16384, dynamic: true });
  });

  it.each([false, true])('clears protected metadata chunks on cancellation (dynamic: %s)', async dynamic => {
    const source = await createArraySpillWorkbook(dynamic ? { dynamicMetadata: 24000 } : { richMetadata: 22000 });
    const zipEntries = await openZipArchive(source, { sensitive: true });
    const entry = zipEntries.get('xl/metadata/arrays.xml')!;
    const read = vi.spyOn(entry, 'bytes');
    const chunks = entry.chunks!.bind(entry);
    const controller = new AbortController();
    let held: Uint8Array | undefined;
    entry.chunks = async function* (signal, options) {
      for await (const chunk of chunks(signal, options)!) {
        held = chunk;
        yield chunk;
        controller.abort();
        return;
      }
    };
    const context = { descriptor: { source, sensitive: true }, zipEntries, signal: controller.signal };
    await expect(readXlsxWorkbook(source, context, {})).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).not.toHaveBeenCalled();
    expect(held?.every(byte => byte === 0)).toBe(true);
  });

  it('opens the saved tab first while keeping workbook order and first relationship targets', async () => {
    const source = await createManySheetWorkbook(12, { irregularRelationships: true });
    const published: number[] = [];
    const workbook = await readXlsxWorkbook(source, undefined, {
      onSheet: (_, sourceIndex) => published.push(sourceIndex)
    });
    expect(published).toEqual([11, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(workbook.sheets.map(sheet => sheet.id)).toEqual(['1', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
    expect(workbook.activeSheetIndex).toBe(10);
    expect(workbook.sheets[10].rows[0].cells[0].value).toBe('12');
    expect(workbook.warnings).toContain('Missing relationship for sheet Sheet 2.');
  });

  it.each([
    { large: false }, { large: true }, { large: true, mixed: true }, { large: true, prefixed: true }
  ])('infers XLSX row and cell positions in source order (%o)', async settings => {
    const source = await createImplicitCoordinateWorkbook(settings);
    const entries = await openZipArchive(source), entry = entries.get('xl/worksheets/data.xml')!;
    if (!settings.large) entry.chunks = undefined;
    const read = vi.spyOn(entry, 'bytes');
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries: entries });
    expect(read).toHaveBeenCalledTimes(settings.large ? 0 : 1);
    const [data, summary] = workbook.sheets;
    expect(data.rows[0].cells.map(cell => [cell.ref, cell.value])).toEqual([
      ['A1', '2'], ['B1', ''], ['C1', '6'], ['E1', '3'], ['F1', 'Heading']
    ]);
    expect(data.hiddenRows).toEqual([{ first: 9, last: 9 }]);
    expect(data.rowHeightSource?.rows.get(10)).toEqual({ height: 32, fixed: true });
    expect(data.rows.at(-1)!.cells.at(-1)).toMatchObject({ ref: 'XFD1048576', row: 1048576, column: 16384, value: '22' });
    if (settings.large) expect(data.rows.at(-3)).toMatchObject({ index: 14010, cells: [{ ref: 'A14010' }, { ref: 'B14010' }] });
    expect(workbook).toEqual(await loadXlsxWorkbook(await createImplicitCoordinateWorkbook({ ...settings, omit: false })));
    expect(summary.rows.map(row => [row.index, resolveCellValue(summary, row.cells.at(-1)!)]))
      .toEqual([[1, '59'], [4, '9'], [5, '12']]);
  });

  it.each([false, true])('does not infer coordinates outside the Excel grid (general: %s)', async general => {
    const zip = await JSZip.loadAsync(await createImplicitCoordinateWorkbook());
    const path = 'xl/worksheets/data.xml';
    const source = (await zip.file(path)!.async('string')).replace('</row></sheetData>',
      '<c><v>998</v></c></row><row><c><v>999</v></c></row></sheetData>');
    zip.file(path, general ? prefixXmlElements(source) : source);
    const [sheet] = (await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }))).sheets;
    expect([sheet.rowCount, sheet.columnCount]).toEqual([1048576, 16384]);
    expect(sheet.rows.at(-1)?.cells.map(cell => [cell.ref, cell.value])).toEqual([['XFC1048576', '20'], ['XFD1048576', '22']]);
  });

  it.each([false, true])('keeps independent cell arrays when stored row widths change (general: %s)', async general => {
    const zip = await JSZip.loadAsync(await createColumnStyledWorkbookFixture(1, 4, { general }));
    const path = 'xl/worksheets/sheet.xml';
    const xml = await zip.file(path)!.async('string');
    zip.file(path, xml.replace('</sheetData>', '<row r="2"><c r="D2"><v>20</v></c></row><row r="3"/>'
      + '<row r="4"><c r="B4" t="s"><v>0</v></c><c r="D4"><v>40</v></c></row></sheetData>'));
    const [sheet] = (await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array' }))).sheets;
    const cells = sheet.rows.map(row => row.cells);
    expect(cells.map(row => row.map(cell => [cell.ref, cell.value]))).toEqual([
      [['A1', '4'], ['B1', 'Names & notes'], ['C1', '6'], ['D1', '7']],
      [['D2', '20']], [], [['B4', 'Shared 中文'], ['D4', '40']]
    ]);
    expect(new Set(cells).size).toBe(4);
  });

  it.each([false, true])('reads an oversized XLSX row in bounded cell batches (prefixed: %s)', async prefixed => {
    const zip = await JSZip.loadAsync(await createColumnStyledWorkbookFixture(1, 4));
    const path = 'xl/worksheets/sheet.xml';
    const source = await zip.file(path)!.async('string');
    const label = '研究 &amp; observations '.repeat(23);
    const fields = Array.from({ length: 3600 }, (_, index) =>
      `<c t="inlineStr"><is><r><rPr><b/></rPr><t>${label}${index}</t></r></is></c>`).join('');
    const rows = '<row r="10"><c><v>5</v></c></row><row ht="30" customHeight="1">'
      + '<c><f t="shared" si="0" ref="A11:XFC11">ROW()+COLUMN()</f></c>' + fields
      + '<c r="XFC11"><f t="shared" si="0"/></c><c><f>LEN(B11)</f></c></row>'
      + '<row><c><v>29</v></c></row>';
    const xml = source.replace(/<sheetData>[\s\S]*?<\/sheetData>/, `<sheetData>${rows}</sheetData>`);
    const worksheet = prefixed ? prefixXmlElements(xml) : xml;
    zip.file(path, worksheet);
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(bytes), entry = zipEntries.get(path)!;
    const parse = vi.spyOn(XMLParser.prototype, 'parse'), read = vi.spyOn(entry, 'bytes');
    const workbook = await loadXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries });
    const batches = parse.mock.calls.flatMap(([text]) => typeof text === 'string' && text.startsWith(inlineBatchStart) ? [text] : []);
    expect(read).not.toHaveBeenCalled();
    expect(batches.length).toBeGreaterThan(2);
    expect(Math.max(...batches.map(text => text.length))).toBeLessThan(512 * 1024);
    const [sheet] = workbook.sheets;
    expect(sheet.rows.map(row => [row.index, row.cells.length])).toEqual([[10, 1], [11, 3603], [12, 1]]);
    expect(sheet.rowHeightSource?.rows.get(11)).toEqual({ height: 40, fixed: true });
    const cells = sheet.rows[1].cells;
    const labelText = label.replaceAll('&amp;', '&') + '0';
    expect(cells[1]).toMatchObject({ ref: 'B11', value: labelText, richText: { runs: [{ font: { traits: { weight: 700 } } }] } });
    expect(cells.at(-2)).toMatchObject({ ref: 'XFC11' });
    expect(cells.at(-1)).toMatchObject({ ref: 'XFD11' });
    entry.chunks = undefined;
    expect(workbook).toEqual(await loadXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries }));
    expect([cells[0], cells.at(-2)!, cells.at(-1)!].map(cell => resolveCellValue(sheet, cell)))
      .toEqual(['12', '16394', String(labelText.length)]);
    expect(sheet.rows.at(-1)?.cells[0]).toMatchObject({ ref: 'A12', value: '29' });

    const raw = Buffer.from(worksheet), split = raw.indexOf('LEN(B11)') + 4;
    const partialRows: Array<[number, number]> = [];
    let inspected = false;
    entry.chunks = async function* () {
      for (let offset = 0; offset < split; offset += 64 * 1024) {
        yield raw.subarray(offset, Math.min(split, offset + 64 * 1024));
      }
      expect(partialRows).toContainEqual([10, 1]);
      expect(partialRows.every(([index]) => index === 10)).toBe(true);
      inspected = true;
      yield raw.subarray(split);
    };
    read.mockClear();
    await readXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries }, {
      onRows: partial => partialRows.push(...partial.rows.map(row => [row.index, row.cells.length] as [number, number]))
    });
    expect(inspected).toBe(true);
    expect(partialRows).toContainEqual([11, 3603]);
    expect(read).not.toHaveBeenCalled();
  });

  it.each([false, true])('streams an oversized inline rich cell in run batches (prefixed: %s)', async prefixed => {
    const zip = await JSZip.loadAsync(await createColumnStyledWorkbookFixture(1, 4));
    const path = 'xl/worksheets/sheet.xml';
    const source = await zip.file(path)!.async('string');
    const rich = '<r><rPr><rFont val="Courier New"/><sz val="11"/><color rgb="FF123456"/></rPr><t>字</t></r>'.repeat(12_000);
    const rows = '<row><c><v>2</v></c></row><row ph="1"><c><v>3</v></c>'
      + `<c t="inlineStr"><is>${rich}<r><t>&amp;尾</t></r><rPh sb="0" eb="1"><t>じ</t></rPh>`
      + '<phoneticPr type="Hiragana"/></is></c \n><c><f>LEN(B2)</f></c></row>'
      + '<row r="1048576"><c r="XFD1048576"><v>5</v></c></row>';
    const xml = source.replace(/<sheetData>[\s\S]*?<\/sheetData>/, `<sheetData>${rows}</sheetData>`);
    const worksheet = prefixed ? prefixXmlElements(xml) : xml;
    zip.file(path, worksheet);
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(bytes), entry = zipEntries.get(path)!;
    const raw = Buffer.from(worksheet), split = raw.indexOf(prefixed ? '</main:c \n>' : '</c \n>') + 4;
    const published: number[][] = [];
    let publishedPhonetics: boolean | undefined;
    entry.chunks = async function* () {
      for (let offset = 0; offset < split; offset += 64 * 1024) {
        yield raw.subarray(offset, Math.min(split, offset + 64 * 1024));
      }
      expect(published).toEqual([[1]]);
      yield raw.subarray(split);
    };
    const read = vi.spyOn(entry, 'bytes');
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const context = { descriptor: { source: bytes }, zipEntries };
    const workbook = await readXlsxWorkbook(bytes, context, {
      onRows: sheet => {
        published.push(sheet.rows.map(row => row.index));
        publishedPhonetics = sheet.rows.find(row => row.index === 2)?.showPhonetic;
      }
    });
    expect(read).not.toHaveBeenCalled();
    const runBatches = parse.mock.calls.flatMap(([text]) => typeof text === 'string' && text.includes('<rPr>') ? [text.length] : []);
    expect(runBatches.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...runBatches)).toBeLessThanOrEqual(512 * 1024 + '<is></is>'.length);
    const [sheet] = workbook.sheets, [first, notes, result] = sheet.rows[1].cells;
    expect([first.ref, notes.ref, result.ref]).toEqual(['A2', 'B2', 'C2']);
    expect(notes.value).toBe('字'.repeat(12_000) + '&尾');
    expect(notes.richText?.runs).toHaveLength(12_001);
    expect(notes.richText?.runs[0]).toMatchObject({ color: '#123456', fontSize: 11 * 4 / 3 });
    expect(notes.richText?.runs.at(-1)).toEqual({ text: '&尾' });
    expect(notes.richText?.phonetic).toBe('じ' + notes.value.slice(1));
    expect(notes.richText?.phoneticGuide?.runs).toEqual([{ start: 0, end: 1, text: 'じ' }]);
    expect(sheet.rows[1].showPhonetic).toBe(true);
    expect(publishedPhonetics).toBe(true);
    expect(sheet.rows.at(-1)?.cells[0]).toMatchObject({ ref: 'XFD1048576', value: '5' });
    entry.chunks = async function* () {
      yield raw;
      yield Buffer.from(prefixed ? '</main:worksheet>' : '</worksheet>');
    };
    expect(await readXlsxWorkbook(bytes, context, {})).toEqual(workbook);
    expect(read).toHaveBeenCalledOnce();
    expect(resolveCellValue(sheet, result)).toBe('12002');
  });

  it('registers followers and ordinary regex formulas from separate oversized rows', async () => {
    const path = 'xl/worksheets/rows.xml';
    const zip = await JSZip.loadAsync(await createWorksheetBatchWorkbook(2));
    const fields = `<c t="inlineStr"><is><t>${'x'.repeat(160)}</t></is></c>`.repeat(3600);
    zip.file(path, '<worksheet><sheetData>'
      + '<row><c><f t="shared" si="3"/></c><c><f t="shared" si="3"> \t </f><v>42</v></c>'
      + '<c t="str"><f t="shared" si="99"/></c>' + fields + '</row>'
      + '<row><c><f t="shared" si="3" ref="A1:B2">ROW()</f></c></row>'
      + '<row><c><f>_xlfn.REGEXTEST("case","c.*")</f></c>' + fields + '</row>'
      + '</sheetData></worksheet>');
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source), entry = zipEntries.get(path)!;
    const read = vi.spyOn(entry, 'bytes');
    const prepare = vi.spyOn(formulaRegex, 'prepareFormulaRegex').mockResolvedValue(true);
    const workbook = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, {});
    const [sheet] = workbook.sheets;
    const [uncached, cached, orphan] = sheet.rows[0].cells;
    expect(read).not.toHaveBeenCalled();
    expect(uncached).toMatchObject({ sharedFormulaId: 3, needsCalculation: true });
    expect(cached).toMatchObject({ sharedFormulaId: 3, needsCalculation: false });
    expect(resolveCellValue(sheet, uncached)).toBe('1');
    expect(resolveCellValue(sheet, cached)).toBe('42');
    expect(orphan.sharedFormulaId).toBeUndefined();
    expect(orphan.valueType).toBeUndefined();
    expect(orphan.needsCalculation).toBeUndefined();
    expect(workbook.warnings).toEqual([`Ignored 1 invalid shared formula entries in sheet ${sheet.name}.`]);
    expect(prepare).toHaveBeenCalledOnce();
  });

  it('reads standard references directly and preserves other named entities through the general parser', async () => {
    const path = 'xl/worksheets/sheet.xml';
    const zip = await JSZip.loadAsync(await createColumnStyledWorkbookFixture(9500, 4));
    const xml = await zip.file(path)!.async('string');
    const text = ' 跨块\ntext with 😀 and >\t ';
    const encoded = ' &amp;lt;&lt;&gt;&quot;&apos;&#x26;amp;&#13;&#10;&#9; &#95;x0041_ _x005F_x0041_ &#x1F603; ';
    zip.file(path, xml.replace(/<c r="C(\d+)"><v>\d+<\/v><\/c>/g, (_, row) => {
      const value = row === '2' ? '' : row === '4' ? encoded : row === '4500' ? 'Named&nbsp;entity' : text;
      return `<c r="C${row}" t="inlineStr"><is><t xml:space='preserve'>${value}</t></is></c>`;
    }));
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source), entry = zipEntries.get(path)!;
    const read = vi.spyOn(entry, 'bytes'), parse = vi.spyOn(XMLParser.prototype, 'parse');
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    expect(read).not.toHaveBeenCalled();
    const parsedRows = parse.mock.calls.flatMap(([xml]) => typeof xml === 'string' && xml.includes('<row r=') ? [xml] : []);
    expect(parsedRows).toHaveLength(1);
    expect(parsedRows[0]).toContain('Named&nbsp;entity');
    expect(parsedRows[0]).not.toContain(encoded);
    expect(parsedRows[0]).not.toMatch(/<row r="(?:1|9500)"/);
    entry.chunks = undefined;
    expect(workbook).toEqual(await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries }));
    const [first, second] = workbook.sheets[0].rows;
    expect(first.cells[2]).toMatchObject({ value: text, valueType: 'text', font: { fontFamily: 'Times New Roman' } });
    expect(second.cells[2]).toMatchObject({ value: '', valueType: 'text' });
    expect(second.cells[2].missingValue).toBeUndefined();
    expect(workbook.sheets[0].rows[3].cells[2].value).toBe(' &lt;<>"\'&amp;\r\n\t A _x0041_ 😃 ');
    expect(workbook.sheets[0].rows[4499].cells[2].value).toBe('Named\u00a0entity');
  });

  it.each(['simple', 'inline', 'date'])('preserves empty value and line endings when later rows are %s', async tail => {
    const path = 'xl/worksheets/sheet.xml';
    const zip = await JSZip.loadAsync(await createColumnStyledWorkbookFixture(6000, 4));
    const xml = await zip.file(path)!.async('string');
    const last = tail === 'inline' ? '<c r="C6000" t="inlineStr"><is><t>Late text</t></is>'
      : tail === 'date' ? '<c r="C6000" t="d"><v>2024-02-29</v>' : '<c r="C6000"><v>24002</v>';
    const rows = tail === 'date' ? xml : xml.replace('<c r="A1" s="0"><v>4</v>', '<c r="A1" s="0"><v>4\r\n</v>');
    zip.file(path, rows
      .replace('<c r="B1" t="s"><v>1</v>', '<c r="B1" t="s"><v/>')
      .replace('<c r="D1"><v>7</v>', '<c r="D1" t="b"><v />')
      .replace('<c r="C6000"><v>24002</v>', last));
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const { sheets: [sheet] } = await loadXlsxWorkbook(source);
    expect(sheet.rows[0].cells[0].value).toBe(tail === 'simple' ? '4\r\n' : tail === 'inline' ? '4\n' : '4');
    expect(sheet.rows[0].cells[1]).toMatchObject({ value: '', valueType: 'text' });
    expect(sheet.rows[0].cells[1].missingValue).toBe(tail === 'simple' ? true : undefined);
    expect(sheet.rows[0].cells[3]).toMatchObject({ value: 'FALSE', valueType: 'boolean' });
    expect(sheet.rows[0].cells[3].missingValue).toBe(tail === 'simple' ? true : undefined);
    expect(sheet.rows.at(-1)?.cells[2].value).toBe(tail === 'simple' ? '24002' : tail === 'inline' ? 'Late text' : '2024-02-29');
  });

  it('streams literal dates, errors, and empty or escaped text without parsing row objects', async () => {
    const path = 'xl/worksheets/sheet.xml';
    const zip = await JSZip.loadAsync(await createColumnStyledWorkbookFixture(9500, 4));
    const xml = await zip.file(path)!.async('string');
    zip.file(path, xml.replace(/<c r="C(\d+)"><v>\d+<\/v><\/c>/g, (_, row) => {
      const value = row === '1' ? 't="str"><v>_x0041_ &amp; &#x1F603;</v>'
        : row === '2' ? 't="str"><v/>' : 't="d"><v>2024-02-29T14:30:00</v>';
      return `<c r="C${row}" ${value}</c>`;
    }).replace('<c r="D1"><v>7</v></c>', '<c r="D1" t="e"><v>#N/A</v></c>')
      .replace('<c r="D2"><v>11</v></c>', '<c r="D2" t="inlineStr"><is><t xml:space="preserve"/></is></c>')
      .replace('<c r="D3"><v>15</v></c>', '<c r="D3" t="inlineStr"><is/></c>')
      .replace('<c r="D4"><v>19</v></c>', '<c r="D4" t="inlineStr"></c>')
      .replace('<c r="D9500"><v>38003</v></c>', '<c r="D9500" t="str"/>'));
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source), entry = zipEntries.get(path)!;
    const read = vi.spyOn(entry, 'bytes'), parse = vi.spyOn(XMLParser.prototype, 'parse');
    const context = { descriptor: { source }, zipEntries };
    const workbook = await loadXlsxWorkbook(source, context);
    expect(read).not.toHaveBeenCalled();
    expect(parse.mock.calls.some(([xml]) => typeof xml === 'string' && xml.includes('<row r='))).toBe(false);
    entry.chunks = undefined;
    expect(workbook).toEqual(await loadXlsxWorkbook(source, context));
    const [sheet] = workbook.sheets;
    expect(sheet.rows[0].cells[2]).toMatchObject({ value: 'A & 😃', valueType: 'text', font: { fontFamily: 'Times New Roman' } });
    expect(sheet.rows[0].cells[3]).toMatchObject({ value: '#N/A', valueType: 'error' });
    expect(sheet.rows[1].cells[2]).toMatchObject({ value: '', valueType: 'text' });
    expect(sheet.rows[1].cells[2].missingValue).toBeUndefined();
    expect(sheet.rows[1].cells[3].missingValue).toBeUndefined();
    expect(sheet.rows[2].cells[3].missingValue).toBeUndefined();
    expect(sheet.rows[3].cells[3]).toMatchObject({ value: '', valueType: 'text', missingValue: true });
    expect(sheet.rows.at(-1)?.cells[2]).toMatchObject({ value: '2024-02-29T14:30:00', valueType: 'date' });
    expect(sheet.rows.at(-1)?.cells[3]).toMatchObject({ value: '', valueType: 'text', missingValue: true });
  });

  it('streams ordinary, shared and array formulas across a batch that requires XML fallback', async () => {
    const path = 'xl/worksheets/rows.xml';
    const zip = await JSZip.loadAsync(await createWorksheetBatchWorkbook(2));
    const first = '<row r="1"><c r="A1"><v>2</v></c><c r="B1"><f t="normal">A1*2</f></c>'
      + '<c r="C1" t="str"><f>IF(A1&lt;3,&quot;_x0041_&quot;,&quot;&quot;)</f><v>_x0042_ &amp; &#x1F603;</v></c>'
      + '<c r="D1" t="b"><f>A1&gt;0</f><v>1</v></c><c r="E1" t="e"><f>1/0</f><v>#DIV/0!</v></c>'
      + '<c r="F1" t="d"><f>DATE(2024,2,29)</f><v>2024-02-29</v></c>'
      + '<c r="G1" t="str"><f>""</f><v/></c><c r="H1" t="b"><f>A1&gt;0</f></c>'
      + '<c r="I1"><f>_xlfn.REGEXTEST("case","c.*")</f></c>'
      + '<c r="J1"><f ref="J1:K1" t="array" aca="1">{5,6}</f></c></row>';
    const rows = Array.from({ length: 12_000 }, (_, offset) => {
      const row = offset + 2;
      let formula = `<f>A${row}+1</f><v>${row + 1}</v>`, extra = '';
      if (row === 2) formula = '<f t="shared" si="4" ref="B2:B12000">A2+1</f><v>3</v>';
      if (row === 3) formula = '<f t="shared" si="4"></f><v>40</v>';
      if (row === 6000) {
        formula = '<f t="shared" si="5" ref="B6000:B6001">A6000+1</f>';
        extra = '<c><f t="array" ref="C6000:D6000">{8,9}</f></c>';
      } else if (row === 6001) {
        formula = '<f t="shared" si="5"/>';
        extra = '<c t="inlineStr"><is><t>Requires general XML&nbsp;</t></is></c>';
      } else if (row === 12000) formula = '<f t="shared" si="4"/>';
      else if (row === 12001) extra = '<c cm="1"><f t="array" ref="C12001:F12001">_xlfn.SEQUENCE(1,4)</f></c>';
      if (row === 4 || row === 6001 || row === 11999) {
        const saved = row === 6001 ? '' : `<v>${row * 7}</v>`;
        extra += `<c r="G${row}"><f>ROW()*COLUMN()+0</f>${saved}</c>`;
      } else if (row === 12001) extra += '<c r="G12001"><f>ROW()*COLUMN()+1</f></c>';
      return `<row${row === 12000 ? '' : ` r="${row}"`}><c r="A${row}"><v>${row}</v></c>`
        + `<c${row === 12000 ? ' t="str"' : ` r="B${row}"`}>${formula}</c>${extra}</row>` + ' '.repeat(65);
    });
    const relationships = 'xl/_rels/workbook.xml.rels';
    zip.file(relationships, (await zip.file(relationships)!.async('string')).replace('</Relationships>',
      '<Relationship Id="metadata" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata"'
      + ' Target="metadata.xml"/></Relationships>'));
    zip.file('xl/metadata.xml', '<metadata xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray">'
      + '<metadataTypes><metadataType name="XLDAPR"/></metadataTypes>'
      + '<futureMetadata name="XLDAPR"><bk><extLst><ext><xda:dynamicArrayProperties fDynamic="1"/></ext></extLst></bk></futureMetadata>'
      + '<cellMetadata><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>');
    zip.file(path, '<worksheet><sheetData>' + first + rows.join('') + '</sheetData></worksheet>');
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source), entry = zipEntries.get(path)!;
    const read = vi.spyOn(entry, 'bytes'), parse = vi.spyOn(XMLParser.prototype, 'parse');
    const prepare = vi.spyOn(formulaRegex, 'prepareFormulaRegex').mockResolvedValue(true);
    const context = { descriptor: { source }, zipEntries };
    const workbook = await readXlsxWorkbook(source, context, { onRows: vi.fn() });
    const parsedBatches = parse.mock.calls.flatMap(([xml]) => typeof xml === 'string' && xml.startsWith(chunkStart)
      && xml.includes('<row ') ? [xml] : []);
    expect(read).not.toHaveBeenCalled();
    expect(prepare).toHaveBeenCalledOnce();
    expect(parsedBatches).toHaveLength(1);
    expect(parsedBatches[0]).toContain('Requires general XML');
    expect(parsedBatches[0]).toContain('si="5" ref=');
    expect(parsedBatches[0]).toContain('r="G6001"');
    expect(parsedBatches[0]).not.toMatch(/r="G(?:4|11999|12001)"/);
    expect(parsedBatches[0]).not.toMatch(/r="B(?:2|12000)"|cm="1"/);
    entry.chunks = undefined;
    expect(workbook).toEqual(await readXlsxWorkbook(source, context, {}));
    expect(workbook.warnings).toEqual([]);
    const [sheet] = workbook.sheets;
    const cells = sheet.rows[0].cells;
    expect(cells[2]).toMatchObject({ formula: 'IF(A1<3,"_x0041_","")', value: 'B & 😃', valueType: 'text', needsCalculation: false });
    expect(cells[6]).toMatchObject({ value: '', valueType: 'text', needsCalculation: false });
    expect(resolveCellValue(sheet, cells[1])).toBe('4');
    expect(resolveCellValue(sheet, cells[7])).toBe('TRUE');
    expect(resolveCellValue(sheet, sheet.rows[6000].cells[1])).toBe('6002');
    expect(resolveCellValue(sheet, sheet.rows[2].cells[1])).toBe('40');
    for (const row of [4, 6001, 11999, 12001]) {
      const cell = sheet.rows[row - 1].cells.at(-1)!;
      const uncached = row === 6001 || row === 12001;
      expect(cell).toMatchObject({ ref: `G${row}`, value: uncached ? '' : String(row * 7), needsCalculation: uncached,
        formula: `ROW()*COLUMN()+${row === 12001 ? 1 : 0}` });
      expect(resolveCellValue(sheet, cell)).toBe(String(row * 7 + Number(row === 12001)));
    }
    const follower = sheet.rows[11999].cells[1];
    expect(follower).toMatchObject({ ref: 'B12000', sharedFormulaId: 4, value: '', valueType: 'text', missingValue: true, needsCalculation: true });
    expect(resolveCellValue(sheet, follower)).toBe('12001');
    expect(sheet.arrayFormulas).toEqual([
      { firstRow: 1, lastRow: 1, firstColumn: 10, lastColumn: 11 },
      { firstRow: 6000, lastRow: 6000, firstColumn: 3, lastColumn: 4 },
      { firstRow: 12001, lastRow: 12001, firstColumn: 3, lastColumn: 6, dynamic: true }
    ]);
    expect(sheet.columnCount).toBe(11);
    expect(displaySpillCell(sheet, 1, 11)?.value).toBe('6');
    expect(displaySpillCell(sheet, 12001, 6)?.value).toBe('4');
  });

  it('parses only inline rich text through the general XML reader in streamed row batches', async () => {
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const source = await createWorksheetBatchWorkbook(6400, { sheetDataAttributes: '', extraInlineRuns: true });
    const zipEntries = await openZipArchive(source);
    const read = vi.spyOn(zipEntries.get('xl/worksheets/rows.xml')!, 'bytes').mockRejectedValue(new Error('Unexpected expanded sheet read'));
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    const chunks = parse.mock.calls.flatMap(([xml]) => typeof xml === 'string' && xml.startsWith(inlineBatchStart) ? [xml] : []);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain('North &amp; 南');
    expect(chunks[0]).toContain('First detail');
    expect(chunks[1]).toContain('Last &amp; 南');
    expect(parse.mock.calls.some(([xml]) => typeof xml === 'string' && /<row\b/.test(xml))).toBe(false);
    expect(read).not.toHaveBeenCalled();
    parse.mockRestore();
    const general = await loadXlsxWorkbook(await createWorksheetBatchWorkbook(6400, { forceGeneral: true, extraInlineRuns: true }));
    expect(workbook).toEqual(general);
    const sheet = workbook.sheets[0];
    expect(sheet.rows[3999].index).toBe(4000);
    expect(sheet.hiddenRows).toEqual([{ first: 17, last: 17 }]);
    expect(sheet.rowHeightSource?.rows.get(17)).toMatchObject({ fixed: true });
    expect(sheet.rows[0].cells[1]).toMatchObject({ value: 'North & 南 branch', richText: { value: 'North & 南 branch' },
      font: { fontFamily: 'Courier New' }, styleIndex: 1 });
    expect(sheet.rows[0].cells[3].richText?.runs[0]).toMatchObject({ text: 'First detail', font: { fontStyle: 'italic' } });
    expect(sheet.rows.at(-1)?.cells[2].richText?.runs[0]).toMatchObject({ text: 'Last & 南', color: '#336699' });
    expect(resolveCellValue(sheet, sheet.rows[0].cells[2])).toBe('4');
    expect(resolveCellValue(sheet, sheet.rows.at(-1)!.cells.at(-1)!)).toBe('6430');
  });

  it.each([false, true])('reuses two alternating inline values per column across preview batches (general: %s)', async general => {
    const zip = await JSZip.loadAsync(await createWorksheetBatchWorkbook(2));
    const labels = ['  Southern & 中 order / branch  ', '  Northern & 西 order / branch  ', '  Distinct & 東 order / branch  '];
    const escaped = labels.map(label => label.replace('&', '&amp;'));
    const rows = Array.from({ length: 7000 }, (_, i) => `<row r="${i + 1}"><c t="inlineStr">`
      + `<is><t xml:space="preserve">${escaped[i === 3500 ? 2 : i % 2]}</t></is></c></row>`).join('');
    zip.file('xl/worksheets/rows.xml', `<worksheet><sheetData>${general ? '<!-- general parser -->' : ''}${rows}</sheetData></worksheet>`);
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const copy = vi.spyOn(String, 'fromCharCode');
    const onRows = vi.fn();
    const { sheets: [sheet] } = await readXlsxWorkbook(source, { descriptor: { source } }, { onRows });
    const copies = labels.map(label => copy.mock.calls.filter(units =>
      units.length === label.length && units[2] === label.charCodeAt(2)).length);
    copy.mockRestore();
    expect(copies).toEqual([2, 1, 1]);
    if (!general) expect(onRows.mock.calls[0][0].rowCount).toBeLessThan(7000);
    const cells = sheet.rows.map(row => row.cells[0]);
    expect(cells[0]).not.toBe(cells.at(-1));
    expect(cells[0]).toMatchObject({ ref: 'A1', value: labels[0], valueType: 'text' });
    expect(cells[3500]).toMatchObject({ ref: 'A3501', value: labels[2] });
    expect(cells.at(-1)).toMatchObject({ ref: 'A7000', value: labels[1] });
    cells[0].value = 'changed';
    expect(cells[2].value).toBe(labels[0]);
  });

  it.each([false, true])('reuses matching text and expressions across columns (general: %s)', async general => {
    const zip = await JSZip.loadAsync(await createWorksheetBatchWorkbook(2));
    const rowCount = 4200;
    const label = (prefix: string, row: number) => `${prefix} & 物流 ticket ${String(row).padStart(4, '0')}`;
    const expression = (row: number) => `LEN("Warehouse tracking ${String(row).padStart(4, '0')}")`;
    const escaped = (value: string) => value.replace('&', '&amp;');
    const inline = (value: string) => `<c t="inlineStr"><is><t>${escaped(value)}</t></is></c>`;
    const cached = (value: string) => `<c t="str"><f>"not the saved result"</f><v>${escaped(value).replace('物', '_x7269_')}</v></c>`;
    const rows = Array.from({ length: rowCount }, (_, index) => {
      const order = label('Order', index), route = label('Route', index);
      const a = inline(order), b = inline(route);
      const formula = `<c><f>${expression(index)}</f></c>`;
      return `<row r="${index + 1}">${general ? '<!-- general parser -->' : ''}${a}${b}${a}${b}${formula}${formula}${cached(order)}${cached(route)}</row>`;
    }).join('');
    zip.file('xl/worksheets/rows.xml', `<worksheet><sheetData>${rows}</sheetData></worksheet>`);
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const copy = vi.spyOn(String, 'fromCharCode');
    const onRows = vi.fn();
    const { sheets: [sheet] } = await readXlsxWorkbook(source, { descriptor: { source } }, { onRows });
    const copies = [label('Order', 0), label('Route', 0), expression(0)].map(text =>
      copy.mock.calls.filter(units => units.length === text.length && units[0] === text.charCodeAt(0)).length);
    const parsedRows = parse.mock.calls.some(([xml]) => typeof xml === 'string' && /<row\b/.test(xml));
    copy.mockRestore();
    parse.mockRestore();
    expect(copies).toEqual([rowCount, rowCount, rowCount]);
    expect(parsedRows).toBe(general);
    if (!general) expect(onRows.mock.calls[0][0].rowCount).toBeLessThan(rowCount);
    const [a, b, c, d, e, f, g, h] = sheet.rows.at(-1)!.cells;
    expect([a.value, b.value, c.value, d.value]).toEqual(['Order', 'Route', 'Order', 'Route'].map(prefix => label(prefix, rowCount - 1)));
    a.value = 'edited';
    expect(c).toMatchObject({ ref: 'C4200', value: label('Order', rowCount - 1) });
    expect([e.formula, f.formula]).toEqual([expression(rowCount - 1), expression(rowCount - 1)]);
    expect(resolveCellValue(sheet, f)).toBe('23');
    expect([g, h].map(cell => resolveCellValue(sheet, cell))).toEqual(['Order', 'Route'].map(prefix => label(prefix, rowCount - 1)));
  });

  it.each([false, true])('parses identical inline rich text once per preview batch (prefixed: %s)', async prefixed => {
    const zip = await JSZip.loadAsync(await createWorksheetBatchWorkbook(2));
    const rows = Array.from({ length: 4000 }, (_, index) => {
      const color = index === 2 ? '008844' : '336699';
      return `<row r="${index + 1}"><c t="inlineStr"><is><r><t>Order </t></r>`
        + `<r><rPr><rFont val="Courier New"/><color rgb="FF${color}"/></rPr><t>中文 &amp; paid</t></r></is></c></row>`;
    });
    const xml = '<worksheet><sheetData>' + rows.join('') + '</sheetData></worksheet>';
    zip.file('xl/worksheets/rows.xml', prefixed ? prefixXmlElements(xml, 'http://purl.oclc.org/ooxml/spreadsheetml/main') : xml);
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const context = { descriptor: { source } };
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const preview = await readXlsxWorkbook(source, context, { onRows: vi.fn() });
    const batches = parse.mock.calls.filter(([input]) => typeof input === 'string' && input.startsWith(inlineBatchStart));
    expect(batches.length).toBeGreaterThan(1);
    for (const [index, [input, validate]] of batches.entries()) {
      expect(String(input).match(/<is>/g)).toHaveLength(index === 0 ? 2 : 1);
      expect(validate).toBe(true);
    }
    parse.mockRestore();
    const workbook = await loadXlsxWorkbook(source, context);
    const previewRows = preview.sheets[0].rows, publicRows = workbook.sheets[0].rows;
    const [first, repeat, other] = previewRows.slice(0, 3).map(row => row.cells[0]);
    expect(first).not.toBe(repeat);
    expect(first.richText).toBe(repeat.richText);
    expect(other.richText).not.toBe(first.richText);
    expect(first.richText?.runs[1]).toMatchObject({ text: '中文 & paid', color: '#336699', font: { fontFamily: 'Courier New' } });
    expect(other.richText?.runs[1].color).toBe('#008844');
    expect(publicRows[0].cells[0].richText).not.toBe(publicRows[1].cells[0].richText);
    expect(previewRows.map(row => row.cells[0].richText)).toEqual(publicRows.map(row => row.cells[0].richText));
  });

  it.each([false, true])('streams a row larger than the XML batch even when its closing tag splits (prefixed: %s)', async prefixed => {
    const path = 'xl/worksheets/rows.xml';
    const zip = await JSZip.loadAsync(await createWorksheetBatchWorkbook(10));
    const text = '南 North &amp; West '.repeat(1250);
    const cells = Array.from({ length: 40 }, (_, i) => `<c${i ? '' : ' r="CA1"'} t="inlineStr"><is><t>${text}</t></is></c>`).join('');
    let xml = (await zip.file(path)!.async('string')).replace('</row>', cells + '</row \t\n>');
    if (prefixed) xml = prefixXmlElements(xml).replaceAll('main:', 'sheet.ml:').replace('xmlns:main=', 'xmlns:sheet.ml=');
    zip.file(path, xml);
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source), entry = zipEntries.get(path)!;
    const raw = Buffer.from(xml), close = prefixed ? '</sheet.ml:row' : '</row';
    const offset = raw.indexOf(close + ' \t\n>');
    expect(offset).toBeGreaterThan(512 * 1024);
    entry.chunks = async function* () {
      let start = 0;
      for (const limit of [offset + 3, offset + close.length + 1, offset + close.length + 3, raw.length]) {
        while (start < limit) {
          const end = Math.min(start + 16_384, limit);
          yield raw.subarray(start, end);
          start = end;
        }
      }
    };
    const read = vi.spyOn(entry, 'bytes');
    const context = { descriptor: { source }, zipEntries };
    const streamed = await loadXlsxWorkbook(source, context);
    expect(read).not.toHaveBeenCalled();
    entry.chunks = undefined;
    expect(streamed).toEqual(await loadXlsxWorkbook(source, context));
    const [sheet] = streamed.sheets;
    expect(sheet.rows[0].cells.at(-1)).toMatchObject({ column: 118, value: '南 North & West '.repeat(1250) });
    expect(resolveCellValue(sheet, sheet.rows.at(-1)!.cells.at(-1)!)).toBe('40');
  });

  it.each([false, true])('reads prefixed rows directly around a namespace fallback (Strict: %s)', async strict => {
    const canonical = await createWorksheetBatchWorkbook();
    const zip = await JSZip.loadAsync(canonical), path = 'xl/worksheets/rows.xml';
    const namespace = strict ? 'http://purl.oclc.org/ooxml/spreadsheetml/main' : undefined;
    const xml = prefixXmlElements(await zip.file(path)!.async('string'), namespace)
      .replaceAll('main:', 'sheet.ml:').replace('xmlns:main=', 'xmlns:sheet.ml=')
      .replace('<sheet.ml:v>3500</sheet.ml:v>', '$&<sheet.ml:v xmlns:sheet.ml="urn:other">9999</sheet.ml:v>');
    zip.file(path, xml);
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const entries = await openZipArchive(bytes), entry = entries.get(path)!;
    const read = vi.spyOn(entry, 'bytes'), parse = vi.spyOn(XMLParser.prototype, 'parse');
    const onRows = vi.fn();
    const context = { descriptor: { source: bytes }, zipEntries: entries };
    const streamed = await readXlsxWorkbook(bytes, context, { onRows });
    expect(read).not.toHaveBeenCalled();
    expect(onRows.mock.calls.length).toBeGreaterThan(1);
    expect(onRows.mock.calls[0][0].rows[0].cells[1].value).toBe('North & 南 branch');
    expect(onRows.mock.calls.at(-1)![0].rowCount).toBeLessThan(1_048_576);
    expect(streamed).toEqual(await readXlsxWorkbook(canonical, undefined, {}));

    entry.chunks = undefined;
    const expected = await loadXlsxWorkbook(canonical);
    parse.mockClear();
    expect(await loadXlsxWorkbook(bytes, context)).toEqual(expected);
    expect(read).toHaveBeenCalledOnce();
    const batches = parse.mock.calls.map(([xml]) => xml)
      .filter((xml): xml is string => typeof xml === 'string' && xml.includes('<sheet.ml:row'));
    expect(batches).toHaveLength(1);
    expect(batches[0]).toContain('xmlns:sheet.ml="urn:other"');
    expect(batches[0].length).toBeLessThan(513 * 1024);
    expect(batches[0]).not.toContain('XFD1048576');
    expect(parse.mock.calls.filter(([xml]) => typeof xml === 'string' && xml.startsWith(inlineBatchStart))).toHaveLength(1);
  });

  it.each([false, true])('uses in-scope SpreadsheetML aliases with buffered fallback=%s', async fallback => {
    const zip = await JSZip.loadAsync(await createWorksheetBatchWorkbook(2));
    const path = 'xl/worksheets/rows.xml';
    const namespace = 'http://purl.oclc.org/ooxml/spreadsheetml/main';
    zip.file(path, `<worksheet xmlns="${namespace}" xmlns:s="${namespace}" xmlns:ext="urn:foreign">`
      + `<s:sheetData xmlns:cells="${namespace}">`
      + (fallback ? '<!-- Keep the XML parser’s ordinary buffered path. -->' : '')
      + '<cells:row r="1"><s:c r="A1"><v>2</v><s:v xmlns:s="urn:foreign">999</s:v></s:c></cells:row>'
      + '<ext:row r="88"><s:c r="A88"><s:v>999</s:v></s:c></ext:row>'
      + '<row xmlns="urn:foreign" r="99"><c r="A99"><v>999</v></c></row>'
      + '<row xmlns="" r="100"><c r="A100"><v>999</v></c></row>'
      + `<q:row xmlns:q="${namespace}" r="2"><q:c r="A2"><q:f>A1*2</q:f></q:c></q:row>`
      + '</s:sheetData></worksheet>');
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const entries = await openZipArchive(bytes);
    const entry = entries.get(path)!;
    const xml = await entry.bytes();
    entry.chunks = async function* () {
      for (let offset = 0; offset < xml.length; offset += 31) yield xml.subarray(offset, offset + 31);
    };
    const read = vi.spyOn(entry, 'bytes');
    const { sheets: [sheet], warnings } = await loadXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries: entries });
    expect(read).toHaveBeenCalledTimes(fallback ? 1 : 0);
    expect(warnings).toEqual([]);
    expect(sheet.rows.map(row => row.index)).toEqual([1, 2]);
    expect(sheet.rows[0].cells[0].value).toBe('2');
    expect(resolveCellValue(sheet, sheet.rows[1].cells[0])).toBe('4');
  });

  it('keeps foreign rows out when a worksheet attribute is named sheetData', async () => {
    const zip = await JSZip.loadAsync(await createWorksheetBatchWorkbook(2));
    zip.file('xl/worksheets/rows.xml', '<m:worksheet xmlns:m="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
      + ' xmlns:ext="urn:foreign" sheetData="other"><ext:sheetData>'
      + '<ext:row r="1"><ext:c r="A1"><ext:v>42</ext:v></ext:c></ext:row>'
      + '</ext:sheetData></m:worksheet>');
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const [sheet] = (await loadXlsxWorkbook(source)).sheets;
    expect(sheet.rows).toEqual([]);
  });

  it.each([false, true])('streams numeric rows across UTF-8 and tag boundaries, with final formula %s', async formula => {
    const path = 'xl/worksheets/sheet.xml';
    const zip = await JSZip.loadAsync(await createColumnStyledWorkbookFixture(8000, 6));
    const xml = await zip.file(path)!.async('string');
    const longNumbers = [' +0001.1920928955078125E-07\t ', ' 0.' + '0'.repeat(15_000) + '1 '];
    const tail = (formula ? '<row r="1048576"><c r="XFD1048576"><f>A1+A2</f></c></row>' : '')
      + '</sheetData><mergeCells><mergeCell ref="B1:B2"/></mergeCells>'
      + '<conditionalFormatting sqref="B1:B8000"><cfRule type="colorScale" priority="1"><colorScale>'
      + '<cfvo type="min"/><cfvo type="max"/><color rgb="FF0000FF"/><color rgb="FFFF0000"/>'
      + '</colorScale></cfRule></conditionalFormatting></worksheet>';
    zip.file(path, xml.replace('<worksheet>', '<worksheet label="边界">')
      .replace('<c r="C1"><v>8</v></c>', `<c r="C1"><v>${longNumbers[0]}</v></c>`)
      .replace('<c r="C7001"><v>42008</v></c>', `<c r="C7001"><v>${longNumbers[1]}</v></c>`)
      .replace('<row r="7001"', '<row').replace('</sheetData></worksheet>', tail));
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source), entry = zipEntries.get(path)!;
    const bytes = Buffer.from(await entry.bytes());
    const read = vi.spyOn(entry, 'bytes').mockRejectedValue(new Error('Unexpected expanded sheet read'));
    entry.chunks = async function* () {
      const cuts = [bytes.indexOf('边界') + 1, bytes.indexOf('<sheetData>') + 5, bytes.indexOf('</sheetData>') + 4, bytes.length];
      let start = 0;
      for (const limit of cuts) while (start < limit) {
        const end = Math.min(start + 16_384, limit);
        yield bytes.subarray(start, end);
        start = end;
      }
    };
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    entry.chunks = undefined;
    expect(workbook).toEqual(await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries }));
    const sheet = workbook.sheets[0];
    expect([sheet.rows[0].cells[2].value, sheet.rows[7000].cells[2].value]).toEqual(longNumbers);
    expect(sheet.rows[7000].index).toBe(7001);
    expect(sheet.conditionalRules).toHaveLength(1);
    expect(sheet.merges).toEqual([{ firstRow: 1, lastRow: 2, firstColumn: 2, lastColumn: 2 }]);
    if (formula) expect(resolveCellValue(sheet, sheet.rows.at(-1)!.cells[0])).toBe('18');
  });

  it('discards partially read rows and inline fonts on a late fallback', async () => {
    const path = 'xl/worksheets/rows.xml';
    const zip = await JSZip.loadAsync(await createWorksheetBatchWorkbook(6400, { sheetDataAttributes: '' }));
    const xml = (await zip.file(path)!.async('string')).replace('<b/>', '<rFont val="Staged-only font"/>')
      .replace('</is>', '<r><rPr><rFont val="Reused face"/></rPr><t>More</t></r></is>');
    zip.file(path, xml + '<worksheet/>');
    for (const [name, tag, extra] of [
      ['xl/workbook.xml', '</sheets>', '<sheet name="Next" sheetId="2" r:id="next"/>'],
      ['xl/_rels/workbook.xml.rels', '</Relationships>', '<Relationship Id="next" Target="worksheets/next.xml"/>']
    ]) zip.file(name, (await zip.file(name)!.async('string')).replace(tag, extra + tag));
    zip.file('xl/worksheets/next.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr">'
      + '<is><r><rPr><rFont val="Reused face"/></rPr><t>New</t></r></is></c></row></sheetData></worksheet>');
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source);
    const read = vi.spyOn(zipEntries.get(path)!, 'bytes');
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    expect(parse.mock.calls.some(([xml]) => typeof xml === 'string' && xml.startsWith(inlineBatchStart) && xml.includes('Staged-only font'))).toBe(true);
    expect(read).toHaveBeenCalledOnce();
    expect(workbook.sheets[0].rows).toEqual([]);
    expect(workbook.fonts?.map(font => font.fontFamily)).toEqual(['Arial', 'Courier New', 'Reused face']);
    expect(workbook.sheets[1].rows[0].cells[0].richText?.runs[0].font).toBe(workbook.fonts?.[2]);
  });

  it('yields and aborts before parsing a second batch', async () => {
    const bytes = await createWorksheetBatchWorkbook(6400, { sheetDataAttributes: '' });
    const controller = new AbortController();
    const parse = XMLParser.prototype.parse;
    let batches = 0, now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now += 20);
    vi.spyOn(XMLParser.prototype, 'parse').mockImplementation(function (this: XMLParser, xml, options) {
      if (typeof xml === 'string' && xml.startsWith(inlineBatchStart) && ++batches === 1) {
        setTimeout(() => controller.abort(), 0);
      }
      return parse.call(this, xml, options);
    });
    const outcome = await loadXlsxWorkbook(bytes, {
      descriptor: { source: bytes, extension: 'xlsx' }, signal: controller.signal
    }).then(() => undefined, error => error);
    expect(outcome).toMatchObject({ name: 'AbortError' });
    expect(batches).toBe(1);
  });

  it('decodes more than 100,000 standard character references in streamed worksheet batches', async () => {
    const zip = await JSZip.loadAsync(await createWorksheetBatchWorkbook(2));
    const path = 'xl/worksheets/rows.xml';
    const text = '&#20013;&#x1F603;&amp;&lt;'.repeat(1001);
    const rows = Array.from({ length: 26 }, (_, i) =>
      `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>${text} ${i} &amp;#20013;</t></is></c></row>`).join('');
    zip.file(path, '<worksheet><sheetData>' + rows + '</sheetData></worksheet>');
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source), entry = zipEntries.get(path)!;
    const read = vi.spyOn(entry, 'bytes'), parse = vi.spyOn(XMLParser.prototype, 'parse');
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    expect(read).not.toHaveBeenCalled();
    const batches = parse.mock.calls.map(([xml]) => xml)
      .filter((xml): xml is string => typeof xml === 'string' && xml.startsWith(chunkStart) && xml.includes('<row '));
    expect(batches).toHaveLength(0);
    expect(workbook.sheets[0].rows.map(row => row.cells[0].value)).toEqual(
      Array.from({ length: 26 }, (_, i) => '中😃&<'.repeat(1001) + ` ${i} &#20013;`));
    entry.chunks = undefined;
    expect(await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries })).toEqual(workbook);
  });

  it('enforces the worksheet expansion count for entities declared by the document', async () => {
    const zip = await JSZip.loadAsync(await createWorksheetBatchWorkbook(2));
    const text = '&label;'.repeat(10_001);
    const rows = Array.from({ length: 11 }, (_, i) =>
      `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>${text}</t></is></c></row>`).join('');
    zip.file('xl/worksheets/rows.xml', '<!DOCTYPE worksheet [<!ENTITY label "x">]>'
      + '<worksheet><sheetData>' + rows + '</sheetData></worksheet>');
    await expect(loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })))
      .rejects.toThrow(/entity expansion count limit exceeded/i);
  });
});
