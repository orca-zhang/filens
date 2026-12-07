import { afterEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { createWebFontPacks, splitPreviewFontFamilies } from '@filens/core';
import { createXlsxPreviewDriver, loadXlsxWorkbook } from '../src';
import { workbookFontReferences } from '../src/font-usage';
import * as numberFormats from '../src/number-formats';
import type { ParsedWorkbook } from '../src/types';
import { createFontSubsetWorkbook } from './fixtures/font-subset-workbook';

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

async function workbook(sheet: string, theme?: string, bold = '') {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Fonts" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><fonts><font><name val="Book Face"/><family val="1"/></font><font><name val="Code Face"/><family val="3"/></font><font><name val="Art Face"/><family val="5"/></font></fonts><cellStyleXfs><xf fontId="1"/></cellStyleXfs><cellXfs><xf fontId="0"/><xf fontId="1"/><xf fontId="2"/><xf fontId="2" xfId="0" applyFont="0"/></cellXfs></styleSheet>');
  zip.file('xl/worksheets/sheet.xml', sheet);
  if (theme) {
    zip.file('xl/styles.xml', `<styleSheet><fonts><font><name val="Saved Font"/><scheme val="minor"/><family val="1"/>${bold}</font></fonts><cellXfs><xf fontId="0"/></cellXfs></styleSheet>`);
    zip.file('xl/theme/theme1.xml', theme);
  }
  return zip.generateAsync({ type: 'uint8array' });
}

describe('XLSX font styles', () => {
  it.each([false, true])('stops after finding the last declared font without a glyph sample (sampling: %s)', async collectSamples => {
    const source = await workbook('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c>' +
      '<c r="B1" s="1"><v>2</v></c></row><row r="2" s="2" customFormat="1"><c r="A2" t="inlineStr"><is>' +
      '<r><rPr><rFont val="Inline Face"/></rPr><t>styled</t></r></is></c></row><row r="3"><c r="A3"><v>3</v></c></row></sheetData></worksheet>');
    const model = await loadXlsxWorkbook(source);
    const last = model.sheets[0].rows[2], cells = last.cells;
    const readCells = vi.fn(() => cells);
    Object.defineProperty(last, 'cells', { get: readCells });
    const result = workbookFontReferences(model, collectSamples);
    expect(result.loading.map(font => font.fontFamily)).toEqual(['Book Face', 'Code Face', 'Art Face', 'Inline Face']);
    expect(readCells).not.toHaveBeenCalled();

    model.fonts!.push({ fontFamily: 'Unused Face' });
    expect(workbookFontReferences(model, collectSamples)).toEqual({ all: [...result.all, { fontFamily: 'Unused Face' }], loading: result.loading });
    expect(readCells).toHaveBeenCalledOnce();
  });

  it('stops after the last glyph sample shared by font aliases exceeds its limit', () => {
    const font = { fontFamily: 'Noto Sans JP' }, alias = { ...font };
    const readCells = vi.fn(() => []);
    const model: ParsedWorkbook = { fonts: [font, alias], warnings: [], sheets: [{
      id: '1', name: 'Fonts', rowCount: 3, columnCount: 1,
      rows: [
        { index: 1, cells: [{ ref: 'A1', row: 1, column: 1, font, value: '日本語', valueType: 'text' }] },
        { index: 2, cells: [{ ref: 'A2', row: 2, column: 1, font: alias, value: '日'.repeat(4097), valueType: 'text' }] },
        { index: 3, get cells() { return readCells(); } }
      ]
    }] };
    expect(workbookFontReferences(model, true)).toEqual({ all: [font, alias], loading: [font, alias] });
    expect(readCells).not.toHaveBeenCalled();
  });

  it('collects displayed glyphs across sheets without evaluating uncached formulas or expanding repeated strings', async () => {
    const source = await createFontSubsetWorkbook(1600);
    const workbook = await loadXlsxWorkbook(source);
    const { loading } = workbookFontReferences(workbook, true);
    const face = (family: string, weight = 400) => loading.find(font => font.fontFamily === family && font.traits?.weight === weight);
    expect(face('Noto Sans JP')).toMatchObject({
      text: '0123456789日本語本語日2026年遠="大阪"&B1="大阪"&B2', textComplete: true
    });
    expect(face('Noto Emoji')).toMatchObject({ text: '😀', textComplete: true });
    expect(face('Noto Sans TC')?.textComplete).toBeUndefined();
    expect(face('Noto Sans SC')?.textComplete).toBeUndefined();
    expect(face('Noto Sans SC', 700)?.textComplete).toBeUndefined();
    expect(face('Noto Sans KR')?.textComplete).toBeUndefined();
    expect(workbook.sheets[1].rows[0].cells[0]).toMatchObject({ value: '', needsCalculation: true });
    expect(workbook.fonts?.every(font => font.text === undefined)).toBe(true);
    expect(workbookFontReferences(workbook, false).loading.every(font => font.text === undefined)).toBe(true);
  });

  it('formats repeated inputs once while distinguishing types, faces and sheet date systems', () => {
    const normal = { fontFamily: 'Noto Sans JP' };
    const bold = { ...normal, traits: { weight: 700 } };
    const formats = [{ numberFormat: '0"件";0"件";"零";"文字"@', font: normal },
      { numberFormat: 'yyyy"年"', font: normal }];
    const cellStyles = { formats, columns: [], variableHeight: false };
    const rows = Array.from({ length: 128 }, (_, index) => {
      const row = index + 1;
      return { index: row, cells: [
        { ref: `A${row}`, row, column: 1, value: '0' },
        { ref: `B${row}`, row, column: 2, value: '1', styleIndex: 1 }
      ] };
    });
    const model: ParsedWorkbook = { fonts: [normal, bold], warnings: [], sheets: [
      { id: '1', name: '1900', columnCount: 2, rowCount: 129, cellStyles, rows: [...rows, { index: 129, cells: [
        { ref: 'A129', row: 129, column: 1, value: '0', valueType: 'text' },
        { ref: 'B129', row: 129, column: 2, value: '0', valueType: 'text', font: bold }
      ] }] },
      { id: '2', name: '1904', columnCount: 1, rowCount: 1, date1904: true, cellStyles, rows: [
        { index: 1, cells: [{ ref: 'A1', row: 1, column: 1, value: '1', styleIndex: 1 }] }
      ] }
    ] };
    const format = vi.spyOn(numberFormats, 'formatCellValue');
    const { loading } = workbookFontReferences(model, true);
    expect(loading).toMatchObject([
      { text: '零1900年文字01904年', textComplete: true },
      { text: '文字0', textComplete: true }
    ]);
    expect(format).toHaveBeenCalledTimes(5);
  });

  it('samples readings enabled by row and column defaults and omits overridden readings', () => {
    const font = { fontFamily: 'Noto Sans JP' };
    const annotated = (ref: string, row: number, column: number, text: string) => ({ ref, row, column, value: '字',
      richText: { value: '字', runs: [], phoneticGuide: { style: { font }, runs: [{ start: 0, end: 1, text }] } } });
    const model: ParsedWorkbook = { warnings: [], fonts: [font], sheets: [{ id: '1', name: 'Phonetics', rowCount: 3, columnCount: 2,
      phoneticColumns: [{ firstColumn: 2, lastColumn: 2 }], rows: [
        { index: 1, showPhonetic: true, cells: [annotated('A1', 1, 1, 'じ'), { ...annotated('B1', 1, 2, 'もじ'), showPhonetic: false }] },
        { index: 2, cells: [annotated('B2', 2, 2, 'あざ')] },
        { index: 3, showPhonetic: false, cells: [annotated('B3', 3, 2, 'ど')] }
      ] }] };
    expect(workbookFontReferences(model, true).loading).toMatchObject([{ fontFamily: 'Noto Sans JP', text: 'じあざ', textComplete: true }]);
  });

  it('loads subsets for complete faces and full fonts for cells with dynamic display', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const faces = new Set<FontFace>();
    vi.stubGlobal('FontFace', class { async load() { return this; } });
    Object.defineProperty(document, 'fonts', { configurable: true, value: {
      add: vi.fn((face: FontFace) => faces.add(face)), delete: vi.fn((face: FontFace) => faces.delete(face))
    } });
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('/noto-sans-jp@') && url.endsWith('/unicode.json')) {
        return Response.json({ latin: 'U+0020-007E', '[1]': 'U+65E5,U+672C,U+8A9E,U+5E74,U+5927,U+962A', '[2]': 'U+9060' });
      }
      if (url.includes('/noto-emoji@') && url.endsWith('/unicode.json')) return Response.json({ '[9]': 'U+1F600' });
      return new Response(new Uint8Array([1, 2, 3]));
    });
    vi.stubGlobal('fetch', fetcher);
    const source = await createFontSubsetWorkbook();
    const host = document.body.appendChild(document.createElement('div'));
    const session = createXlsxPreviewDriver().createSession(host, { fontLoading: {
      packs: createWebFontPacks({ mirrors: ['https://fonts.example/npm'] }), concurrency: 1
    } });
    try {
      await session.load(source, { descriptor: { source, extension: 'xlsx' } });
      await vi.waitFor(() => expect(faces.size).toBe(8));
      expect(fetcher.mock.calls.map(([url]) => url.split('/').at(-1))).toEqual([
        'unicode.json', 'noto-sans-jp-latin-400-normal.woff2', 'noto-sans-jp-1-400-normal.woff2', 'noto-sans-jp-2-400-normal.woff2',
        'noto-sans-tc-chinese-traditional-400-normal.woff2', 'noto-sans-sc-chinese-simplified-400-normal.woff2',
        'noto-sans-sc-chinese-simplified-700-normal.woff2', 'noto-sans-kr-korean-400-normal.woff2',
        'unicode.json', 'noto-emoji-9-400-normal.woff2'
      ]);
      expect(JSON.stringify(session.getState().fonts)).not.toContain('日本語');
      session.destroy();
      expect(faces.size).toBe(0);
    } finally { session.destroy(); vi.unstubAllGlobals(); delete (document as unknown as { fonts?: unknown }).fonts; }
  });

  it('refreshes loaded cells without losing the row window or scroll position', async () => {
    const context = { font: '', measureText: () => ({ width: 100 }) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>(yes => { resolve = yes; });
    vi.stubGlobal('fetch', vi.fn(() => pending));
    vi.stubGlobal('FontFace', class { async load() { return this; } });
    Object.defineProperty(document, 'fonts', { configurable: true, value: { add: vi.fn(), delete: vi.fn() } });
    const source = await workbook(`<worksheet><sheetData>${Array.from({ length: 300 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`).join('')}</sheetData></worksheet>`);
    const host = document.body.appendChild(document.createElement('div'));
    const session = createXlsxPreviewDriver().createSession(host, { fontLoading: { packs: [{ id: 'test', version: '1', fonts: [{ id: 'book', fontFamily: 'Web Book', traits: { serif: true }, sources: [{ url: 'https://fonts.example/book.woff2' }] }] }] } });
    try {
      await session.load(source, { descriptor: { source, extension: 'xlsx' } });
      const grid = host.querySelector<HTMLElement>('.xlsxv-grid')!;
      grid.dispatchEvent(new Event('scroll'));
      expect(host.querySelectorAll('tbody tr[aria-rowindex]')).toHaveLength(100);
      grid.scrollTop = 144; grid.scrollLeft = 37;
      const before = host.querySelector('table');
      resolve(new Response(new Uint8Array([1, 2, 3])));
      await vi.waitFor(() => expect(session.getState().fonts?.[0].resolvedFontFamily).toBe('Web Book'));
      expect(host.querySelector('table')).toBe(before);
      expect(host.querySelectorAll('tbody tr[aria-rowindex]')).toHaveLength(100);
      expect(grid.scrollTop).toBe(144); expect(grid.scrollLeft).toBe(37);
      expect(splitPreviewFontFamilies(host.querySelector<HTMLElement>('td.xlsxv-cell')!.style.fontFamily).slice(0, 2)).toEqual(['Book Face', 'Web Book']);
      expect(session.getFontReferences?.().map(ref => ref.fontFamily)).toEqual(['Book Face', 'Code Face']);
      expect(session.getState().fonts?.map(font => font.fontFamily)).toEqual(['Book Face', 'Code Face', 'Art Face']);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally { session.destroy(); vi.unstubAllGlobals(); delete (document as unknown as { fonts?: unknown }).fonts; }
  });
  it.each([false, true])('keeps default, cell, row and inherited font styles on the numeric/general parser (general: %s)', async general => {
    const source = await workbook(`<worksheet><sheetData${general ? ' custom="1"' : ''}>${general ? '<!-- general XML parser -->' : ''}<row r="1"><c r="A1"><v>1</v></c><c r="B1" s="1"><v>2</v></c><c r="C1" s="3"><v>3</v></c></row><row r="2" s="2" customFormat="1"><c r="A2"><v>4</v></c><c r="B2" s="0"><v>5</v></c></row></sheetData></worksheet>`);
    const result = await loadXlsxWorkbook(source);
    expect(result.fonts).toMatchObject([{ traits: { serif: true } }, { traits: { monospace: true } }, { traits: { style: 'decorative' } }]);
    expect(result.sheets[0].rows.flatMap(row => row.cells.map(cell => cell.font?.fontFamily))).toEqual(['Book Face', 'Code Face', 'Code Face', 'Art Face', 'Book Face']);
  });

  it('honors column font styles and row overrides without overriding explicit cell styles', async () => {
    const source = await workbook('<worksheet><cols><col min="2" max="3" style="2"/></cols><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c><c r="C1" s="1"><v>3</v></c></row><row r="2" customFormat="1" s="0"><c r="B2"><v>4</v></c></row></sheetData></worksheet>');
    const result = await loadXlsxWorkbook(source);
    expect(result.sheets[0].rows.flatMap(row => row.cells.map(cell => cell.font?.fontFamily))).toEqual(['Book Face', 'Art Face', 'Code Face', 'Book Face']);
  });

  it('preserves first-match overlaps, default ranges, row/cell overrides and missing fonts on both parsers', async () => {
    const columns = '<cols><col min="4" max="4" style="99"/><col min="2" max="3"/>' +
      '<col min="1" max="3" style="2"/><col min="5" max="4294967295" style="1"/></cols>';
    const rows = '<row r="1"><c r="E1"><v>5</v></c><c r="B1"><v>2</v></c><c r="A1"><v>1</v></c>' +
      '<c r="C1" s="1"><v>3</v></c><c r="D1"><v>4</v></c><c r="F1" s="0"><v>6</v></c></row>' +
      '<row r="3" s="2" customFormat="true"><c r="B3"><v>7</v></c><c r="E3" s="0"><v>8</v></c></row>' +
      '<row r="4"><c r="B4"><v>9</v></c><c r="D4"><v>10</v></c><c r="E4"><v>11</v></c></row>';
    const fast = await loadXlsxWorkbook(await workbook(`<worksheet>${columns}<sheetData>${rows}</sheetData></worksheet>`));
    const general = await loadXlsxWorkbook(await workbook(`<worksheet>${columns}<sheetData custom="1"><!-- general XML parser -->${rows}</sheetData></worksheet>`));
    expect(fast).toEqual(general);
    expect(fast.sheets[0].rows.flatMap(row => row.cells.map(cell => cell.font?.fontFamily))).toEqual([
      'Code Face', 'Book Face', 'Art Face', 'Code Face', undefined, 'Book Face',
      'Art Face', 'Book Face', 'Book Face', undefined, 'Code Face'
    ]);
  });

  it.each([
    '<cols><col min="&#50;" max="3" style="&#50;"></col></cols>',
    '<cols/>',
    '<cols><col min="2" max="3" style="2"/></cols><cols><col min="1" max="3" style="1"/></cols>',
    '<extLst><ext><cols><col min="1" max="3" style="2"/></cols></ext></extLst>'
  ])('keeps metadata XML semantics for %s', async columns => {
    const rows = '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c><c r="C1"><v>3</v></c></row>';
    const fast = await loadXlsxWorkbook(await workbook(`<worksheet>${columns}<sheetData>${rows}</sheetData></worksheet>`));
    const general = await loadXlsxWorkbook(await workbook(`<worksheet>${columns}<sheetData custom="1"><!-- general XML parser -->${rows}</sheetData></worksheet>`));
    expect(fast).toEqual(general);
  });

  it('uses the general path for column declarations after cells and for rich cell content', async () => {
    const columns = '<cols><col min="1" max="3" style="2"/></cols>';
    const rows = '<row r="1"><c r="A1" t="inlineStr"><is><t>Rich &amp; 中文</t></is></c>' +
      '<c r="B1"><f>1+2</f><v>3</v></c><c r="C1" t="b"><v>true</v></c></row>';
    for (const xml of [`${columns}<sheetData>${rows}</sheetData>`, `<sheetData>${rows}</sheetData>${columns}`]) {
      const result = await loadXlsxWorkbook(await workbook(`<worksheet>${xml}</worksheet>`));
      const cells = result.sheets[0].rows[0].cells;
      expect(cells.map(cell => cell.value)).toEqual(['Rich & 中文', '3', 'TRUE']);
      expect(cells.map(cell => cell.font?.fontFamily)).toEqual(['Art Face', 'Art Face', 'Art Face']);
      expect(cells[1].formula).toBe('1+2');
    }
    const numeric = await loadXlsxWorkbook(await workbook(`<worksheet><sheetData><row r="1"><c r="B1"><v>2</v></c></row></sheetData>${columns}</worksheet>`));
    expect(numeric.sheets[0].rows[0].cells[0]).toMatchObject({ value: '2', font: { fontFamily: 'Art Face' } });
  });

  it('resolves a theme font with a non-default XML prefix', async () => {
    const source = await workbook('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>', '<d:theme><d:themeElements><d:fontScheme><d:minorFont><d:latin typeface="Theme Serif"/></d:minorFont></d:fontScheme></d:themeElements></d:theme>');
    expect((await loadXlsxWorkbook(source)).sheets[0].rows[0].cells[0].font?.fontFamily).toBe('Theme Serif');
  });

  it.each([['', 400], ['<b/>', 700], ['<b val="0"/>', 400], ['<b val="false"/>', 400]])('reads theme PANOSE/pitch and explicit bold state %s', async (bold, weight) => {
    const source = await workbook('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>',
      '<d:theme><d:themeElements><d:fontScheme><d:minorFont><d:latin typeface="Theme Face" panose="020B0806050405020304" pitchFamily="17"/></d:minorFont></d:fontScheme></d:themeElements></d:theme>', String(bold));
    const result = await loadXlsxWorkbook(source);
    expect(result.fonts?.[0]).toMatchObject({ fontFamily: 'Theme Face', traits: { serif: false, monospace: true, stretch: 75, weight } });
  });

  it('renders the classified serif/mono/art fallbacks and reports detected automatic substitutes', async () => {
    const context = { font: '', measureText: () => ({ width: ['Liberation Serif', 'Liberation Mono', 'Papyrus'].some(name => context.font.includes(`"${name}"`)) ? 140 : 100 }) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const source = await workbook('<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1" s="1"><v>2</v></c><c r="C1" s="2"><v>3</v></c></row></sheetData></worksheet>');
    const host = document.body.appendChild(document.createElement('div')), session = createXlsxPreviewDriver().createSession(host);
    try {
      await session.load(source, { descriptor: { source, extension: 'xlsx' } });
      expect(session.getState().fonts?.map(font => font.resolvedFontFamily)).toEqual(['Liberation Serif', 'Liberation Mono', 'Papyrus']);
      const cells = [...host.querySelectorAll<HTMLElement>('td.xlsxv-cell')];
      expect(cells[0].style.fontFamily).toContain('Liberation Serif');
      expect(cells[1].style.fontFamily).toContain('Liberation Mono');
      expect(cells[2].style.fontFamily).toContain('Papyrus');
      expect(cells.map(cell => splitPreviewFontFamilies(cell.style.fontFamily).slice(0, 2))).toEqual([
        ['Book Face', 'Liberation Serif'], ['Code Face', 'Liberation Mono'], ['Art Face', 'Papyrus']
      ]);
      session.destroy(); expect(session.getState().fonts).toEqual([]);
    } finally { session.destroy(); }
  });
});
