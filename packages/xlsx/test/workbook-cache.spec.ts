import { webcrypto } from 'node:crypto';
import { Blob as NodeBlob } from 'node:buffer';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { previewModelCache, type PreviewLoadContext } from '@filens/core';
import * as parser from '../src/parser';
import { CsvPreviewData, csvPreviewData } from '../src/csv-preview-data';
import { XlsxPreviewSession } from '../src/preview-driver';
import { readCellScalar } from '../src/cell-value';
import { WorksheetValueCell } from '../src/worksheet-cell';
import { createSheetTable } from '../src/table';
import { loadPreviewWorkbook } from '../src/workbook-cache';
import { createColumnStyledWorkbookFixture, createWorkbookFixture } from './fixtures/workbook.mjs';
import { createRangeWorkbookFixture } from './fixtures/range-workbook.mjs';

const context = (extension = 'xlsx'): PreviewLoadContext => ({ descriptor: { extension, name: `same.${extension}` } });
beforeEach(() => {
  previewModelCache.clear();
  vi.stubGlobal('crypto', webcrypto);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { previewModelCache.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('workbook preview reuse', () => {
  it.each([
    { activeTab: '1', expected: 'Second' },
    { activeTab: '1', hidden: 'Second', expected: 'First' },
    { activeTab: '0', hidden: 'First', expected: 'Second' },
    { activeTab: '42', expected: 'First' },
    { activeTab: '1', missing: true, expected: 'Second' }
  ])('opens the saved worksheet in source order after a cache hit (%j)', async ({ activeTab, hidden, missing, expected }) => {
    const zip = await JSZip.loadAsync(await createWorkbookFixture());
    const path = 'xl/workbook.xml';
    let xml = (await zip.file(path)!.async('string')).replace('<sheets>',
      `<bookViews><workbookView activeTab="${activeTab}"/></bookViews><sheets>`);
    if (hidden) xml = xml.replace(`<sheet name="${hidden}"`, `<sheet name="${hidden}" state="veryHidden"`);
    if (missing) zip.remove('xl/worksheets/sheet1.xml');
    zip.file(path, xml);
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const names = missing ? ['Second'] : ['First', 'Second'];
    const parse = vi.spyOn(parser, 'readXlsxWorkbook');
    const host = document.createElement('div');
    const session = new XlsxPreviewSession(host);
    try {
      for (let pass = 0; pass < 2; pass++) {
        await session.load(bytes, context());
        expect(session.getState().sheets.map(sheet => sheet.name)).toEqual(names);
        expect(session.getState().activeSheetIndex).toBe(names.indexOf(expected));
        expect(host.querySelector('.xlsxv-sheet-tab.is-active')?.textContent).toBe(expected);
        expect(host.querySelector('.xlsxv-grid')?.textContent).toContain(`${expected} 1`);
        if (names.length > 1) session.goToPage(1 - names.indexOf(expected));
      }
      expect(parse).toHaveBeenCalledOnce();
    } finally { session.destroy(); }
  });

  it.each([false, true])('reuses parsing while isolating cells, formulas and font aliases (general XML: %s)', async general => {
    const bytes = await createColumnStyledWorkbookFixture(11, 8, { general });
    const { sheets: [publicSheet] } = await parser.loadXlsxWorkbook(bytes, context());
    const parse = vi.spyOn(parser, 'readXlsxWorkbook');
    const first = await loadPreviewWorkbook(bytes, context()), expected = structuredClone(first);
    first.sheets[0].rows[0].cells[0].value = 'tab 1'; first.fonts![0].resolvedFontFamily = 'tab font';
    const second = await loadPreviewWorkbook(bytes, context());
    expect(second).toEqual(expected); expect(parse).toHaveBeenCalledOnce();
    expect(second.fonts![0]).not.toBe(first.fonts![0]);
    const [sheet] = second.sheets;
    expect(sheet.cellStyles!.formats.map(style => style.font)).toEqual(second.fonts);
    expect(sheet.cellStyles!.formats[0].font).toBe(second.fonts![0]);
    expect(sheet.rows.every(row => row.cells.every(cell => !Object.hasOwn(cell, 'font')))).toBe(true);
    expect(publicSheet.rows[0].cells.map(cell => cell.font?.fontFamily)).toEqual([
      'Arial', 'Courier New', 'Times New Roman', 'Arial', 'Courier New', 'Times New Roman', 'Arial', 'Arial'
    ]);
    expect(createSheetTable(sheet).outerHTML).toBe(createSheetTable(publicSheet).outerHTML);
    const formulas = await createWorkbookFixture(), one = await loadPreviewWorkbook(formulas, context());
    const formula = one.sheets[0].rows[0].cells.find(cell => cell.formula)!;
    formula.value = 'calculated'; formula.needsCalculation = false;
    const two = await loadPreviewWorkbook(formulas, context());
    expect(two.sheets[0].rows[0].cells.find(cell => cell.formula)).toMatchObject({ value: '', needsCalculation: true });
  });
  it('invalidates by content even for identical filenames and preserves borrowed input', async () => {
    const source = await createWorkbookFixture(), saved = source.slice();
    const task = loadPreviewWorkbook(source, context()); source.fill(0); const first = await task;
    expect(first.sheets[0].name).toBe('First');
    const zip = await JSZip.loadAsync(saved); zip.file('xl/workbook.xml', (await zip.file('xl/workbook.xml')!.async('string')).replace('First', 'Changed'));
    const next = await loadPreviewWorkbook(await zip.generateAsync({ type: 'uint8array' }), context());
    expect(next.sheets[0].name).toBe('Changed');
  });

  it('accounts for shared workbook styles without serializing the style table', async () => {
    const bytes = await createColumnStyledWorkbookFixture(11, 8);
    const serialize = vi.spyOn(JSON, 'stringify');
    const first = await loadPreviewWorkbook(bytes, context());
    const source = first.sheets[0].cellStyles!.formats;
    expect(previewModelCache.size).toBe(1);
    expect(serialize.mock.calls.some(([value]) => value === source)).toBe(false);

    source[0].fontSize = 81;
    const cached = await loadPreviewWorkbook(bytes, context());
    const format = cached.sheets[0].cellStyles!.formats[0];
    expect(format.fontSize).not.toBe(81);
    expect(format.font).toBe(cached.fonts![0]);
  });
  it('bypasses protected and CSV input and refuses a pre-aborted cache hit', async () => {
    const bytes = await createWorkbookFixture(); await loadPreviewWorkbook(bytes, context());
    const parse = vi.spyOn(parser, 'readXlsxWorkbook');
    await loadPreviewWorkbook(bytes, { descriptor: { extension: 'xlsx', password: 'secret' } });
    expect(parse).toHaveBeenCalledOnce();
    await loadPreviewWorkbook(bytes, { descriptor: { source: bytes, extension: 'xlsx', sensitive: true } });
    expect(parse).toHaveBeenCalledTimes(2);
    await loadPreviewWorkbook(new TextEncoder().encode('a,b'), context('.CSV')); expect(previewModelCache.size).toBe(1);
    const controller = new AbortController(); controller.abort();
    await expect(loadPreviewWorkbook(bytes, { ...context(), signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it.each(['cells', 'merges', 'styles'])('skips cell text accounting when %s already exceed the cache budget', async kind => {
    let reads = 0;
    const cell = { ref: 'A1', row: 1, column: 1, get value() { reads++; return 'identifier'; } };
    const rows = kind === 'cells' ? Array(20_000).fill({ index: 1, cells: Array(20).fill(cell) })
      : [{ index: 1, cells: [cell] }];
    const merges = kind === 'merges' ? Array(1_000_000).fill({ firstRow: 1, lastRow: 2, firstColumn: 1, lastColumn: 1 }) : undefined;
    const style = { numberFormat: '"' + 'x'.repeat(250) + '"0', color: '#234567', fontSize: 12, underline: 'double',
      strike: true, horizontal: 'center', readingOrder: 1, justifyLastLine: true, vertical: 'middle',
      wrap: true, shrinkToFit: true, textRotation: 30, indent: 2 } as const;
    const cellStyles = kind === 'styles'
      ? { formats: Array.from({ length: 65_000 }, () => ({ ...style })), columns: [], variableHeight: true }
      : undefined;
    const model = { sheets: [{ id: 'data', name: 'Data', columnCount: 20, rowCount: 1_048_576, rows, merges, cellStyles }], warnings: [] };
    const parse = vi.spyOn(parser, 'readXlsxWorkbook').mockResolvedValue(model);
    const bytes = new Uint8Array([80, 75]);
    for (let pass = 0; pass < 2; pass++) expect(await loadPreviewWorkbook(bytes, context())).toBe(model);
    expect(parse).toHaveBeenCalledTimes(2);
    expect(reads).toBe(0);
    expect(previewModelCache.size).toBe(0);
  });

  it('renders compact CSV preview records with the same values as the public workbook', async () => {
    const bytes = new TextEncoder().encode('\uFEFF"甲\r\n乙","say ""hi""",\r\n\r\n,,7\r\nlast');
    const format = context('csv');
    const { sheets: [preview] } = await loadPreviewWorkbook(bytes, format, { csvRows: vi.fn(), worksheet: vi.fn() });
    const { sheets: [workbook] } = await parser.loadCsvWorkbook(bytes, format);
    expect(preview).toMatchObject({ rowCount: 4, columnCount: 3, rows: [] });
    const data = csvPreviewData.get(preview)!;
    expect([0, 1, 2, 3, 4].map(row => data.rowOffset(row))).toEqual([0, 3, 4, 7, 8]);
    expect(Array.from({ length: 8 }, (_, index) => data.valueAt(index)))
      .toEqual(['甲\r\n乙', 'say "hi"', '', '', '', '', '7', 'last']);
    expect(csvPreviewData.has(workbook)).toBe(false);
    expect(workbook.rows.at(-1)?.cells).toEqual([{ ref: 'A4', row: 4, column: 1, value: 'last' }]);
    expect(createSheetTable(preview).outerHTML).toBe(createSheetTable(workbook).outerHTML);
    expect(previewModelCache.size).toBe(0);
  });

  it.each(['view', 'buffer', 'base64 data URL', 'percent-encoded data URL'])('publishes large CSV %s records in batches without losing split fields', async kind => {
    const chunkUnits = 256 * 1024 / 2;
    const prefix = '\uFEFFFirst,complete\r\nSplit,"';
    const start = 'x'.repeat(chunkUnits - prefix.length - 1) + '😀\r\n';
    const field = start + 'y'.repeat(2 * chunkUnits - prefix.length - start.length - 1) + '"done';
    const encoded = Buffer.from(prefix + field.replace('"', '""') + '"\r\nFinal,EOF', 'utf16le').swap16();
    const bytes = new Uint8Array(encoded.length + 2);
    bytes.set(encoded, 1);
    const view = bytes.subarray(1, -1);
    const source = kind === 'view' ? view : kind === 'buffer' ? view.slice().buffer
      : kind === 'base64 data URL' ? `data:text/csv;base64,${encoded.toString('base64')}`
      : `data:text/csv,${Array.from(encoded, byte => '%' + byte.toString(16).padStart(2, '0')).join('')}`;
    const format = context('csv');
    const rowCounts: number[] = [];
    const task = loadPreviewWorkbook(source, format, {
      csvRows: sheet => rowCounts.push(sheet.rowCount), worksheet: vi.fn()
    });
    expect(rowCounts).toEqual([1]);
    if (typeof source !== 'string') new Uint8Array(source instanceof ArrayBuffer ? source : source.buffer).fill(0);
    const { sheets: [preview] } = await task;
    const { sheets: [workbook] } = await parser.loadCsvWorkbook(encoded, format);
    const data = csvPreviewData.get(preview)!;
    const fields = ['First', 'complete', 'Split', field, 'Final', 'EOF'];
    expect(preview.rowCount).toBe(3);
    expect(fields.map((_, index) => data.valueAt(index))).toEqual(fields);
    expect(workbook.rows.flatMap(row => row.cells.map(cell => cell.value))).toEqual(fields);
  });

  it('cancels CSV base64 decoding after publishing complete records from the first block', async () => {
    const source = `data:text/csv;base64,${Buffer.from('Record,value\r\n'.repeat(60_000)).toString('base64')}`;
    const controller = new AbortController();
    const decode = vi.spyOn(globalThis, 'atob');
    const csvRows = vi.fn(() => controller.abort());
    const result = loadPreviewWorkbook(source, { ...context('csv'), signal: controller.signal }, { csvRows, worksheet: vi.fn() });
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(csvRows).toHaveBeenCalledOnce();
    expect(decode).toHaveBeenCalledOnce();
    expect(decode.mock.calls[0][0].length).toBeLessThan(source.length / 2);
  });

  it('cancels a byte buffer CSV preview after its first batch', async () => {
    const source = new TextEncoder().encode('Record,value\r\n'.repeat(60_000));
    const controller = new AbortController();
    const csvRows = vi.fn();
    const result = loadPreviewWorkbook(source, { ...context('csv'), signal: controller.signal }, { csvRows, worksheet: vi.fn() });
    expect(csvRows).toHaveBeenCalledOnce();
    expect(csvRows.mock.calls[0][0].rowCount).toBeLessThan(60_000);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(csvRows).toHaveBeenCalledOnce();
  });

  it('finishes a byte buffer CSV preview if the first animation frame is suspended', async () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const request = vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(42);
    const cancel = vi.spyOn(globalThis, 'cancelAnimationFrame');
    const source = new TextEncoder().encode('Record,value\r\n'.repeat(30_000));
    const { sheets: [sheet] } = await loadPreviewWorkbook(source, context('csv'), { csvRows: vi.fn(), worksheet: vi.fn() });
    expect(sheet.rowCount).toBe(30_000);
    expect(request).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledWith(42);
  });

  it('reads compact CSV records across field and text block boundaries during loading', () => {
    const data = new CsvPreviewData();
    const fields = Array.from({ length: 4097 }, (_, index) => `Field ${index}`);
    fields[4095] = '';
    fields[4096] = ' 甲😀 ';
    const wideField = '甲\r\n😀'.repeat(60_000);
    const tail = ['', 'x'.repeat(0xffff), 'y'.repeat(0x10000), wideField, '"last"', ''];
    data.appendRow(fields);
    expect(data.valueAt(4095)).toBe('');
    expect(data.valueAt(4096)).toBe(' 甲😀 ');
    data.appendRow(tail);
    expect([0, 1, 2].map(row => data.rowOffset(row))).toEqual([0, fields.length, fields.length + tail.length]);
    const expected = fields.concat(tail);
    const read = () => expected.map((_, index) => data.valueAt(index));
    expect(read()).toEqual(expected);
    data.finishBlock();
    expect(read()).toEqual(expected);
  });

  it('keeps CSV row offsets across fixed-width blocks and late ragged records', () => {
    const data = new CsvPreviewData();
    const lastRow = 8193;
    let end = 0;
    for (let row = 1; row <= lastRow; row++) {
      const record = row === 4096 ? ['short'] : row === lastRow ? ['wide', 'tail', ''] : [String(row), ''];
      data.appendRow(record);
      expect(data.rowOffset(row - 1)).toBe(end);
      end += record.length;
      expect(data.rowOffset(row)).toBe(end);
    }
    expect([4094, 4095, 4096, 4097, 8192, lastRow].map(row => data.rowOffset(row)))
      .toEqual([8188, 8190, 8191, 8193, 16_383, 16_386]);
    expect(data.valueAt(data.rowOffset(4095))).toBe('short');
    expect(data.valueAt(data.rowOffset(4096))).toBe('4097');
    expect(data.valueAt(data.rowOffset(8192))).toBe('wide');
    data.finishBlock();
    expect(data.valueAt(data.rowOffset(lastRow) - 1)).toBe('');
  });

  it('preserves cell addresses, merge anchors and cross-sheet formulas in compact XLSX previews and cache copies', async () => {
    const zip = new JSZip();
    zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Simple" sheetId="1" r:id="simple"/>' +
      '<sheet name="General" sheetId="2" r:id="general"/></sheets></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="simple" Target="worksheets/simple.xml"/>' +
      '<Relationship Id="general" Target="worksheets/general.xml"/></Relationships>');
    zip.file('xl/worksheets/simple.xml', '<worksheet><cols><col min="4" max="16383" hidden="1"/></cols>' +
      '<sheetData><row r="1"><c r="A1"><v>5</v></c>' +
      '<c r="b1"><v>6</v></c></row><row r="1048576"><c r="XFD1048576"><v>8</v></c></row></sheetData>' +
      '<mergeCells><mergeCell ref="A1:A2"/><mergeCell ref="B1:C1"/></mergeCells></worksheet>');
    zip.file('xl/worksheets/general.xml', '<worksheet><sheetData><row r="1"><c r="A1">' +
      '<f>Simple!A1+Simple!B1+Simple!XFD1048576</f></c><c r="B1" t="inlineStr"><is><t>label</t></is></c>' +
      '<c r="C01"><v>9</v></c><c r="D1"><f>1+2</f><v>17</v></c>' +
      '<c r="e1"><f>1+3</f><v>0004</v></c></row></sheetData></worksheet>');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const publicWorkbook = await parser.loadXlsxWorkbook(bytes, context());
    const parse = vi.spyOn(parser, 'readXlsxWorkbook');
    const first = await loadPreviewWorkbook(bytes, context());
    const second = await loadPreviewWorkbook(bytes, context());
    expect(parse).toHaveBeenCalledOnce();
    expect(second.sheets[0].rows[0].cells[0]).not.toBe(first.sheets[0].rows[0].cells[0]);
    const firstMerges = first.sheets[0].merges!, secondMerges = second.sheets[0].merges!;
    expect(secondMerges).not.toBe(firstMerges);
    expect(secondMerges[0]).not.toBe(firstMerges[0]);
    const expected = [['A1', 'b1', 'XFD1048576'], ['A1', 'B1', 'C01', 'D1', 'e1']];
    for (const workbook of [publicWorkbook, first, second]) {
      expect(workbook.sheets.map(sheet => sheet.rows.flatMap(row => row.cells.map(cell => cell.ref)))).toEqual(expected);
      for (const index of [0, 1]) {
        expect(createSheetTable(workbook.sheets[index], 2).outerHTML)
          .toBe(createSheetTable(publicWorkbook.sheets[index], 2).outerHTML);
      }
      const general = workbook.sheets[1];
      expect(parser.resolveCellValue(general, general.rows[0].cells[0])).toBe('19');
      expect(general.rows[0].cells.slice(3).map(cell => parser.resolveCellValue(general, cell))).toEqual(['17', '0004']);
    }
    const ownRefs = (sheet: ParsedSheet) => sheet.rows.flatMap(row => row.cells.map(cell => Object.keys(cell).includes('ref')));
    expect(ownRefs(publicWorkbook.sheets[0])).toEqual([true, true, true]);
    expect(ownRefs(second.sheets[0])).toEqual([false, true, false]);
    expect(ownRefs(second.sheets[1])).toEqual([false, false, true, false, true]);
    expect(second.sheets[1].rows[0].cells[3]).toBeInstanceOf(WorksheetValueCell);
    expect((second.sheets[1].rows[0].cells[3] as WorksheetValueCell).numericValue).toBe(17);
    firstMerges[0].lastRow = 17;
    secondMerges.pop();
    const third = await loadPreviewWorkbook(bytes, context());
    expect(third.sheets[0].merges).toEqual(publicWorkbook.sheets[0].merges);
    expect(parse).toHaveBeenCalledOnce();
  });

  it('preserves numeric spelling and compacts round-trippable decimals in both worksheet readers', async () => {
    const numbers: [spelling: string, compact?: number][] = [
      ['0', 0], ['-1073741824', -1073741824], ['1073741823', 1073741823], ['1073741824'], ['-1073741825'],
      ['000123'], ['-0'], [' 17 '], ['1e3'], ['17.0'], ['1.25', 1.25], ['+123'], ['-0.125', -0.125],
      ['0.000001', 0.000001], ['999999999.999999', 999999999.999999], ['1.123456789012345', 1.123456789012345],
      ['0.10000000000000001'], ['-0.0'], ['.25'], ['1.25E-3']
    ];
    const raw = numbers.map(([spelling]) => spelling);
    const zip = await JSZip.loadAsync(await createWorkbookFixture());
    const rows = raw.map((value, index) => `<row r="${index + 1}"><c r="A${index + 1}"><v>${value}</v></c></row>`).join('');
    const textRow = raw.length + 1, formulaRow = textRow + 1;
    const xml = '<worksheet><sheetData>' + rows
      + `<row r="${textRow}"><c r="A${textRow}" t="s"><v>0</v></c></row>`
      + `<row r="${formulaRow}"><c r="A${formulaRow}"><f>PI()</f><v>3.14</v></c></row></sheetData></worksheet>`;
    zip.file('xl/sharedStrings.xml', '<sst><si><t>42</t></si></sst>');
    zip.file('xl/worksheets/sheet1.xml', xml);
    zip.file('xl/worksheets/sheet2.xml', xml.replace('<sheetData>', '<sheetData><!-- general reader -->'));
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const workbook = await parser.loadXlsxWorkbook(bytes, context());
    const preview = await loadPreviewWorkbook(bytes, context());
    const cached = await loadPreviewWorkbook(bytes, context());

    for (const model of [workbook, preview, cached]) for (const sheet of model.sheets) {
      const cells = sheet.rows.flatMap(row => row.cells);
      expect(cells.map(cell => cell.value)).toEqual([...raw, '42', '3.14']);
      expect(cells.map(cell => readCellScalar(sheet, cell))).toEqual([...raw.map(Number), '42', 3.14]);
      expect(cells.at(-1)?.formula).toBe('PI()');
    }
    for (const model of [preview, cached]) for (const sheet of model.sheets) {
      const cells = sheet.rows.flatMap(row => row.cells) as WorksheetValueCell[];
      expect(cells.map(cell => cell.numericValue)).toEqual([...numbers.map(([, compact]) => compact), undefined, 3.14]);
    }
    preview.sheets[0].rows[0].cells[0].value = '0005';
    expect(readCellScalar(preview.sheets[0], preview.sheets[0].rows[0].cells[0])).toBe(5);
    expect(cached.sheets[0].rows[0].cells[0].value).toBe('0');
  });

  it('keeps styled and typed value cells compact through both worksheet readers and cache copies', async () => {
    const zip = await JSZip.loadAsync(await createWorkbookFixture());
    zip.file('xl/styles.xml', '<styleSheet><fonts><font><name val="Arial"/></font><font><name val="Courier New"/></font></fonts>'
      + '<cellXfs><xf fontId="0"/><xf fontId="1" numFmtId="2"/><xf fontId="0" numFmtId="1"/></cellXfs></styleSheet>');
    const xml = '<worksheet><cols><col min="1" max="1" style="2"/></cols><sheetData>'
      + '<row r="1" s="1" customFormat="1"><c r="A1"><v>5</v></c><c r="B1" s="2"><v>6</v></c><c r="C1" s="0"><v>7</v></c></row>'
      + '<row r="2"><c r="A2"><v>8</v></c><c r="B2" s="1"><v>10</v></c><c r="c2" s="2"><v>9</v></c></row>'
      + '<row r="3"><c r="A3" s="0" t="inlineStr"><is><t>42</t></is></c><c r="B3" s="2" t="b"><v>1</v></c>'
      + '<c r="C3" s="1" t="d"><v>2024-02-29</v></c><c r="D3" t="e"><v>#DIV/0!</v></c></row>'
      + '</sheetData></worksheet>';
    zip.file('xl/worksheets/sheet1.xml', xml);
    zip.file('xl/worksheets/sheet2.xml', xml.replace('<sheetData>', '<sheetData><!-- general reader -->').replace('<v>10</v>', '<f>A1*2</f>'));
    const source = await zip.generateAsync({ type: 'uint8array' });
    const publicWorkbook = await parser.loadXlsxWorkbook(source, context());
    const parse = vi.spyOn(parser, 'readXlsxWorkbook');
    const first = await loadPreviewWorkbook(source, context());
    const cached = await loadPreviewWorkbook(source, context());
    expect(parse).toHaveBeenCalledOnce();

    for (const [index, sheet] of cached.sheets.entries()) {
      const cells = sheet.rows.flatMap(row => row.cells);
      const original = first.sheets[index].rows[0].cells[0];
      const styled = Object.getPrototypeOf(cells[0]);
      expect(styled).not.toBe(WorksheetValueCell.prototype);
      expect(Object.getPrototypeOf(original)).toBe(styled);
      expect(Object.getPrototypeOf(cells[3])).toBe(styled);
      expect(Object.getPrototypeOf(cells[2])).toBe(WorksheetValueCell.prototype);
      expect(cells[5].ref).toBe('c2');
      expect(cells.map(cell => cell.styleIndex)).toEqual([1, 2, undefined, 2, 1, 2, undefined, 2, 1, undefined]);
      expect(createSheetTable(sheet, 3).outerHTML).toBe(createSheetTable(publicWorkbook.sheets[index], 3).outerHTML);
      expect(parser.resolveCellValue(sheet, cells[4])).toBe('10');
      const typed = sheet.rows[2].cells;
      expect(typed.map(cell => [cell.value, cell.valueType])).toEqual([
        ['42', 'text'], ['TRUE', 'boolean'], ['2024-02-29', 'date'], ['#DIV/0!', 'error']
      ]);
      for (const cell of typed) {
        expect(cell).toBeInstanceOf(WorksheetValueCell);
        expect(Object.getPrototypeOf(cell)).not.toBe(cell.styleIndex === undefined ? WorksheetValueCell.prototype : styled);
      }
      first.sheets[index].rows[2].cells[0].value = 'changed';
      expect(typed[0].value).toBe('42');
      original.styleIndex = 2;
      expect(cells[0].styleIndex).toBe(1);
    }
  });

  it.each([false, true])('preserves compact formula cells and recalculation on cache hits (general XML: %s)', async general => {
    const zip = await JSZip.loadAsync(await createColumnStyledWorkbookFixture(1, 4, { columnStyles: false }));
    zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetData>' + (general ? '<!-- general XML parser -->' : '')
      + '<row r="1"><c r="A1" s="1"><f>2+3</f><v>9</v></c>'
      + '<c r="B1" s="1" t="str"><f>"new"</f><v>saved</v></c>'
      + '<c r="C1" s="1"><f t="shared" si="0" ref="C1:C3">A1+1</f></c>'
      + '<c r="D1" t="str"><f>4+5</f></c><c r="e1"><f>7</f><v>7</v></c></row>'
      + '<row r="2"><c r="A2" s="1"><v>4</v></c><c r="C2" s="1"><f t="shared" si="000"> </f><v>8</v></c>'
      + '<c r="D2" s="1" t="b"><f t="shared" si="4294967296"/></c></row>'
      + '<row r="3"><c r="A3"><v>6</v></c><c r="C3" s="1" t="str"><f t="shared" si="0"/></c>'
      + '<c r="D3" t="e"><f t="shared" si="0"/></c></row></sheetData></worksheet>');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const parse = vi.spyOn(parser, 'readXlsxWorkbook');
    const first = await loadPreviewWorkbook(bytes, context());
    const [sheet] = first.sheets;
    sheet.rows[2].cells[0].value = '12';
    expect(parser.resolveCellValue(sheet, sheet.rows[2].cells[1])).toBe('13');

    const cached = await loadPreviewWorkbook(bytes, context());
    expect(parse).toHaveBeenCalledOnce();
    expect(cached.warnings).toEqual(['Ignored 2 invalid shared formula entries in sheet Column styles.']);
    const [copy] = cached.sheets;
    const [[ordinary, text, master, typed, lowercase], [styled, savedFollower, invalid], [, follower, outside]] = copy.rows.map(row => row.cells);
    expect(ordinary).toMatchObject({ formula: '2+3', needsCalculation: false, styleIndex: 1 });
    expect(text).toMatchObject({ formula: '"new"', valueType: 'text', needsCalculation: false, styleIndex: 1 });
    expect(savedFollower).toMatchObject({ sharedFormulaId: 0, needsCalculation: false, styleIndex: 1 });
    expect(savedFollower).not.toHaveProperty('formula');
    expect({ ...follower }).toMatchObject({ sharedFormulaId: 0, needsCalculation: true, valueType: 'text', styleIndex: 1 });
    for (const cell of [ordinary, text, master, typed, savedFollower, follower]) expect(cell).toBeInstanceOf(WorksheetValueCell);
    expect(Object.getPrototypeOf(ordinary)).not.toBe(Object.getPrototypeOf(styled));
    expect(Object.getPrototypeOf(savedFollower)).toBe(Object.getPrototypeOf(sheet.rows[1].cells[1]));
    expect(lowercase).toMatchObject({ ref: 'e1', formula: '7', value: '7' });
    for (const cell of [invalid, outside]) {
      expect(cell).toMatchObject({ value: '', missingValue: true });
      for (const key of ['sharedFormulaId', 'needsCalculation', 'valueType']) expect(cell).not.toHaveProperty(key);
    }
    expect([ordinary, text, master, typed, savedFollower, follower].map(cell => parser.resolveCellValue(copy, cell)))
      .toEqual(['9', 'saved', '10', '9', '8', '7']);
    expect(follower).not.toHaveProperty('valueType');
    expect(typed).not.toHaveProperty('valueType');
    expect(follower.needsCalculation).toBe(false);
  });

  it('parses a large local XLSX directly from slices without hashing its archive', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    const bytes = await createRangeWorkbookFixture();
    const source = new NodeBlob([new Uint8Array(bytes)]) as unknown as Blob;
    const readWhole = vi.spyOn(source, 'arrayBuffer'), slice = vi.spyOn(source, 'slice');
    const workbook = await loadPreviewWorkbook(source, context());
    expect(workbook.sheets[1].rows[0].cells[0].value).toBe('Second 1');
    expect(readWhole).not.toHaveBeenCalled();
    expect(slice.mock.results.reduce((sum, result) => sum + result.value.size, 0)).toBeLessThan(bytes.length / 8);
    expect(previewModelCache.size).toBe(0);
  });

  it.each(['view', 'buffer'])('skips hashing a large XLSX %s while preserving its snapshot', async kind => {
    const zip = await JSZip.loadAsync(await createWorkbookFixture());
    zip.file('xl/media/unused.bin', new Uint8Array(16 * 1024 * 1024), { compression: 'STORE' });
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const backing = new Uint8Array(bytes.length + (kind === 'view' ? 8 : 0));
    const view = kind === 'view' ? backing.subarray(4, -4) : backing;
    view.set(bytes);
    const digest = vi.spyOn(webcrypto.subtle, 'digest');
    const read = loadPreviewWorkbook(kind === 'view' ? view : backing.buffer, context());
    view.fill(0);
    const { sheets } = await read;
    expect(sheets[0].rows[0].cells[0].value).toBe('First 1');
    expect(sheets[1].rows.at(-1)?.cells[0].value).toBe('Second 240');
    expect(digest.mock.calls.length).toBe(0);
    expect(previewModelCache.size).toBe(0);
  });
});
