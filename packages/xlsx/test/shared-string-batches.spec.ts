import { openZipArchive } from '@filens/core';
import { XMLParser } from 'fast-xml-parser';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadXlsxWorkbook, readXlsxWorkbook, resolveCellValue } from '../src/parser';
import type { ParsedSheet } from '../src/types';
import { createDeferredSharedStringsWorkbook, createSharedStringsWorkbook, createUnusedSharedStringsWorkbook, deferredSharedString, laterWorksheetBatch, oversizedSharedStringItem, oversizedSharedStringValue, sharedStringsLastValue } from './fixtures/shared-strings.mjs';
import { prefixXmlElements } from './fixtures/worksheet-batches.mjs';

afterEach(() => vi.restoreAllMocks());

describe('large XLSX shared string tables', () => {
  it.each([undefined, 800])('leaves an unused shared string table unread and registers inline fonts (padding=%s)', async paddingCount => {
    const bytes = await createUnusedSharedStringsWorkbook(paddingCount);
    const zipEntries = await openZipArchive(bytes);
    const entry = zipEntries.get('xl/catalog-strings.xml')!;
    expect(Boolean(entry.chunks)).toBe(paddingCount === undefined);
    const chunks = entry.chunks && vi.spyOn(entry, 'chunks'), read = vi.spyOn(entry, 'bytes');
    const workbook = await readXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries }, { onRows() {} });
    if (chunks) expect(chunks).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    const [catalog, summary] = workbook.sheets;
    expect(workbook.activeSheetIndex).toBe(1);
    expect(workbook.fonts?.map(font => font.fontFamily)).toEqual(['Courier New', 'Verdana']);
    expect(catalog.rows[0].cells[0].richText?.runs[0].font).toBe(workbook.fonts?.[0]);
    expect(summary.rows[1].cells[0].richText?.runs[0].font).toBe(workbook.fonts?.[0]);
    expect(catalog.rows[1].cells[0].value).toBe('Final & 星');
    const publicWorkbook = await loadXlsxWorkbook(bytes);
    expect(publicWorkbook.fonts?.map(font => font.fontFamily)).toContain('Georgia');
    expect(resolveCellValue(catalog, catalog.rows[0].cells[1])).toBe('43');
  });

  it.each([[false, undefined], [true, undefined], [false, 800]] as const)('finishes an independent saved sheet before reading the string table (fallback=%s, padding=%s)', async (malformedTail, paddingCount) => {
    const bytes = await createDeferredSharedStringsWorkbook({ summaryFirst: true, malformedTail, paddingCount });
    const zipEntries = await openZipArchive(bytes);
    const entry = zipEntries.get('xl/catalog-strings.xml')!;
    let wait!: () => void, release!: () => void;
    const held = new Promise<void>(resolve => { wait = resolve; });
    const paused = new Promise<void>(resolve => { release = resolve; });
    if (entry.chunks) {
      const original = entry.chunks.bind(entry);
      entry.chunks = async function* (signal, options) {
        wait();
        await paused;
        yield* original(signal, options)!;
      };
    } else {
      const original = entry.bytes.bind(entry);
      entry.bytes = async (password, signal) => {
        wait();
        await paused;
        return original(password, signal);
      };
    }
    const onSheet = vi.fn<(sheet: ParsedSheet, sourceIndex: number) => void>();
    const loaded = readXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries },
      paddingCount === undefined ? { onSheet, onRows() {} } : { onSheet });
    try {
      await held;
      expect(onSheet).toHaveBeenCalledTimes(1);
      const [summary, sourceIndex] = onSheet.mock.calls[0];
      expect(sourceIndex).toBe(1);
      expect(summary.rows[0].cells[0].value).toBe('42');
      expect(summary.merges).toEqual([{ firstRow: 2, lastRow: 2, firstColumn: 1, lastColumn: 3 }]);
      release();
      const workbook = await loaded;
      const [catalog, completedSummary] = workbook.sheets;
      expect(completedSummary).toBe(summary);
      expect(workbook.activeSheetIndex).toBe(1);
      expect(workbook.fonts?.map(font => font.fontFamily)).toEqual(['Courier New', 'Verdana', 'Georgia']);
      expect(summary.rows[1].cells[0].richText?.runs[0].font).toBe(workbook.fonts?.[0]);
      if (!malformedTail) expect(catalog.rows[1].cells[0].richText?.runs[0].font).toBe(workbook.fonts?.[0]);
      expect(resolveCellValue(summary, summary.rows[0].cells[1])).toBe('84');
      expect(catalog.rows.at(-1)?.cells[0].value).toBe(malformedTail ? '' : deferredSharedString);
    } finally {
      release();
      await loaded.catch(() => {});
    }
  });

  it('shares inline and shared font references before the string table closes', async () => {
    const bytes = await createDeferredSharedStringsWorkbook({ summaryFirst: true });
    const zipEntries = await openZipArchive(bytes);
    const entry = zipEntries.get('xl/catalog-strings.xml')!;
    const original = entry.chunks!.bind(entry);
    let wait!: () => void, release!: () => void;
    const held = new Promise<void>(resolve => { wait = resolve; });
    const paused = new Promise<void>(resolve => { release = resolve; });
    entry.chunks = async function* (signal, options) {
      let blocks = 0;
      for await (const chunk of original(signal, options)!) {
        if (blocks++ === 1) { wait(); await paused; }
        yield chunk;
      }
    };
    const onSheet = vi.fn<(sheet: ParsedSheet, sourceIndex: number) => void>();
    const onRows = vi.fn<(sheet: ParsedSheet, sourceIndex: number) => void>();
    const loaded = readXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries }, { onSheet, onRows });
    try {
      await held;
      const summary = onSheet.mock.calls[0][0];
      const catalog = onRows.mock.calls.find(([sheet]) => sheet.name === 'Catalog')![0];
      const inlineFace = summary.rows[1].cells[0].richText?.runs[0].font;
      const sharedFace = catalog.rows[1].cells[0].richText?.runs[0].font;
      expect(inlineFace?.fontFamily).toBe('Courier New');
      expect(sharedFace).toBe(inlineFace);
      release();
      const workbook = await loaded;
      expect(workbook.fonts?.map(font => font.fontFamily)).toEqual(['Courier New', 'Verdana', 'Georgia']);
      expect(workbook.fonts?.[0]).toBe(inlineFace);
    } finally {
      release();
      await loaded.catch(() => {});
    }
  });

  it('discards staged font registrations when a worksheet falls back to the buffered reader', async () => {
    const bytes = await createUnusedSharedStringsWorkbook();
    const zipEntries = await openZipArchive(bytes);
    const entry = zipEntries.get('xl/worksheets/catalog.xml')!;
    const original = new TextDecoder().decode(await entry.bytes());
    const read = vi.spyOn(entry, 'bytes');
    entry.chunks = async function* () {
      yield new TextEncoder().encode(original.replace('Courier New', 'Obsolete Face').replace('</worksheet>', '</invalid>'));
    };
    const workbook = await readXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries }, { onRows() {} });
    expect(read).toHaveBeenCalledTimes(1);
    const [catalog, summary] = workbook.sheets;
    expect(workbook.fonts?.map(font => font.fontFamily)).not.toContain('Obsolete Face');
    const face = catalog.rows[0].cells[0].richText?.runs[0].font;
    expect(face?.fontFamily).toBe('Courier New');
    expect(face).toBe(summary.rows[1].cells[0].richText?.runs[0].font);
  });

  it.each(['complete', 'fallback', 'abort', 'inline-first', 'oversized', 'abort-oversized', 'direct-complete', 'direct-fallback', 'direct-abort', 'direct-inline-first', 'layout-formulas', 'layout-fallback'])('previews ready rows while a shared string block is held (%s)', async mode => {
    const inlineFirst = mode.endsWith('inline-first'), direct = mode.startsWith('direct-'), fallback = mode.endsWith('fallback');
    const layoutAndFormulas = mode.startsWith('layout-');
    const bytes = await createDeferredSharedStringsWorkbook({ malformedTail: fallback, inlineFirst,
      plainInline: direct, oversized: mode.endsWith('oversized'), layoutAndFormulas });
    const zipEntries = await openZipArchive(bytes);
    const entry = zipEntries.get('xl/catalog-strings.xml')!;
    const read = vi.spyOn(entry, 'bytes'), original = entry.chunks!.bind(entry);
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const parsedCatalogRows = () => parse.mock.calls.some(([xml]) => typeof xml === 'string' && xml.includes('<c r="XFD1048576"'));
    let release!: () => void, waiting!: () => void, closed = false;
    const pause = new Promise<void>(resolve => { release = resolve; });
    const held = new Promise<void>(resolve => { waiting = resolve; });
    entry.chunks = async function* (signal, options) {
      let blocks = 0;
      try {
        for await (const chunk of original(signal, options)!) {
          if (blocks++ === (inlineFirst ? 0 : 1)) { waiting(); await pause; }
          yield chunk;
        }
      } finally { closed = true; }
    };
    const controller = new AbortController(), onRows = vi.fn<(sheet: ParsedSheet) => void>(), onSheet = vi.fn<(sheet: ParsedSheet) => void>();
    const loaded = readXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries, signal: controller.signal }, { onRows, onSheet });
    try {
      await held;
      expect(onRows).toHaveBeenCalledTimes(1);
      const snapshot = onRows.mock.calls[0][0];
      const ready = ['First & 中', 'Shared rich text', direct ? 'Inline plain text' : 'Inline rich text'];
      expect(snapshot.rows.map(row => row.cells[0].value)).toEqual(inlineFirst ? ready.slice(0, 1) : ready);
      expect(snapshot).toMatchObject({ rowCount: layoutAndFormulas ? 10 : inlineFirst ? 1 : 3, columnCount: layoutAndFormulas ? 4 : 3 });
      expect(snapshot.rows[0].cells[1]).toMatchObject({ value: '17', needsCalculation: false });
      expect(snapshot.rows[0].cells[2]).toMatchObject({ value: '', needsCalculation: true });
      if (!inlineFirst) expect(snapshot.rows[1].cells[0].richText?.runs[0]).toMatchObject({ color: '#336699' });
      if (layoutAndFormulas) {
        expect(snapshot.hiddenRows).toEqual([{ first: 2, last: 2 }, { first: 5, last: 9 }]);
        expect([...snapshot.rowHeightSource!.rows]).toEqual([[1, { height: 32, fixed: true }]]);
        expect(snapshot.rows[1].cells[1]).toMatchObject({ sharedFormulaId: 0, value: '18', needsCalculation: false });
        expect(snapshot.rows[2].cells[1]).toMatchObject({ sharedFormulaId: 0, needsCalculation: true });
        expect(snapshot.rows[2].cells[2]).toMatchObject({ arrayFormula: true, value: '1' });
      }
      expect(parsedCatalogRows()).toBe(false);
      expect(onSheet).not.toHaveBeenCalled();
      if (mode.includes('abort')) {
        controller.abort();
        release();
        await expect(loaded).rejects.toMatchObject({ name: 'AbortError' });
        expect(onRows).toHaveBeenCalledTimes(1);
        expect(onSheet).not.toHaveBeenCalled();
        expect(closed).toBe(true);
        return;
      }
      release();
      const workbook = await loaded;
      if (inlineFirst) expect(onRows.mock.calls[1][0].rows.map(row => row.cells[0].value)).toEqual(ready);
      expect(read).toHaveBeenCalledTimes(fallback ? 1 : 0);
      expect(closed).toBe(true);
      const expectedFonts = [...(fallback ? [] : ['Courier New']), ...(direct ? [] : ['Georgia'])];
      expect(workbook.fonts?.map(font => font.fontFamily)).toEqual(expectedFonts);
      const catalog = workbook.sheets[0], tail = fallback ? '' : deferredSharedString;
      expect(parsedCatalogRows()).toBe(fallback);
      expect(snapshot.rows.map(row => row.cells[0].value)).toEqual(inlineFirst ? ready.slice(0, 1) : ready);
      for (const [index, row] of snapshot.rows.entries()) {
        expect(catalog.rows[index] === row).toBe(!fallback);
      }
      expect(workbook).toEqual(await readXlsxWorkbook(bytes, undefined, {}));
      if (layoutAndFormulas) {
        expect(catalog.rowHeightSource?.rows.get(12)).toEqual({ height: 48, fixed: true });
        expect(catalog.hiddenRows).toEqual([{ first: 2, last: 2 }, { first: 11, last: 11 }, { first: 13, last: 1048575 }]);
        expect(resolveCellValue(catalog, catalog.rows[2].cells[1])).toBe('3');
      }
      expect(catalog.rows.at(-1)?.cells[0].value).toBe(tail);
      expect(resolveCellValue(catalog, catalog.rows[0].cells[2])).toBe(String(tail.length));
      expect(catalog.rows[3].cells[0].value).toBe(tail);
      const summary = workbook.sheets[1];
      expect(resolveCellValue(summary, summary.rows[0].cells[1])).toBe(String(tail.length));
    } finally {
      release();
      await loaded.catch(() => {});
    }
  });

  it.each(['late dependency', 'unused tail', 'fallback', 'prefixed'])('publishes later worksheet batches before the shared strings finish (%s)', async mode => {
    const bytes = await createDeferredSharedStringsWorkbook({ multipleBatches: true,
      malformedTail: mode === 'fallback', tailDependency: mode !== 'unused tail', prefixed: mode === 'prefixed' });
    const zipEntries = await openZipArchive(bytes);
    const strings = zipEntries.get('xl/catalog-strings.xml')!;
    const sheetEntry = zipEntries.get('xl/worksheets/catalog.xml')!;
    const readSheet = vi.spyOn(sheetEntry, 'bytes'), streamSheet = vi.spyOn(sheetEntry, 'chunks');
    const original = strings.chunks!.bind(strings);
    let hold!: () => void, resume!: () => void;
    const held = new Promise<void>(resolve => { hold = resolve; });
    const paused = new Promise<void>(resolve => { resume = resolve; });
    strings.chunks = async function* (signal, options) {
      let blocks = 0;
      for await (const chunk of original(signal, options)!) {
        if (blocks++ === 1) { hold(); await paused; }
        yield chunk;
      }
    };
    const onRows = vi.fn<(sheet: ParsedSheet) => void>();
    const loaded = readXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries }, { onRows });
    try {
      await held;
      expect(onRows.mock.calls.map(([sheet]) => sheet.rows.length)).toEqual(mode === 'unused tail' ? [4, 5, 7] : [4, 5]);
      const partial = onRows.mock.lastCall![0];
      expect(partial.rows[4].cells.slice(0, 3).map(cell => cell.value)).toEqual(['Shared rich text', laterWorksheetBatch, 'Inline Cambria']);
      expect(partial.rows[4].cells[1].needsCalculation).toBe(false);
      expect(partial.rows[0].cells[2].needsCalculation).toBe(true);
      expect(partial.cellStyles?.variableHeight).toBe(true);
      resume();
      const workbook = await loaded;
      const catalog = workbook.sheets[0];
      const fallback = mode === 'fallback';
      expect(streamSheet).toHaveBeenCalledTimes(1);
      expect(readSheet).toHaveBeenCalledTimes(fallback ? 1 : 0);
      expect(workbook).toEqual(await readXlsxWorkbook(bytes, undefined, {}));
      expect(workbook.fonts?.map(font => font.fontFamily)).toEqual(fallback ? ['Georgia', 'Cambria'] : ['Courier New', 'Cambria', 'Georgia']);
      expect(catalog.rows[4].cells[2].richText?.runs[0].font).toBe(workbook.fonts?.find(font => font.fontFamily === 'Cambria'));
      expect(catalog.rows[1].cells[0].value).toBe(fallback ? '' : 'Shared rich text');
      const tail = fallback ? '' : mode === 'unused tail' ? 'First & 中' : deferredSharedString;
      expect(catalog.rows[5].cells[0].value).toBe(tail);
      expect(resolveCellValue(catalog, catalog.rows[0].cells[2])).toBe(String(tail.length));
    } finally {
      resume();
      await loaded.catch(() => {});
    }
  });

  it.each([false, true])('streams an oversized shared string with a split closing tag (prefixed=%s)', async prefixed => {
    const path = 'xl/catalog-strings.xml';
    const zip = await JSZip.loadAsync(await createSharedStringsWorkbook(4));
    const wide = oversizedSharedStringItem()
      .replace('<si>', '<si><r><t xml:space="preserve">Lead </t></r>')
      .replace('</si>', '<r><t xml:space="preserve"> Tail</t></r><rPh sb="13" eb="14"><t>ホシ</t></rPh>'
        + '<phoneticPr fontId="0" type="Hiragana"/></si \t\n>');
    let xml = '<sst><si><t>Before wide</t></si>' + wide
      + '<si><t>After wide</t></si><si><t>Final string</t></si></sst>';
    if (prefixed) xml = prefixXmlElements(xml).replaceAll('main:', 'sheet.ml:').replace('xmlns:main=', 'xmlns:sheet.ml=');
    zip.file(path, xml);
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source), entry = zipEntries.get(path)!;
    const raw = Buffer.from(xml), tag = prefixed ? '</sheet.ml:si' : '</si';
    const end = raw.indexOf(tag + ' \t\n>');
    expect(end).toBeGreaterThan(1024 * 1024);
    entry.chunks = async function* () {
      let start = 0;
      for (const limit of [raw.indexOf('星') + 1, end + 3, end + tag.length, end + tag.length + 3, raw.length]) {
        while (start < limit) {
          const next = Math.min(start + 16_384, limit);
          yield raw.subarray(start, next);
          start = next;
        }
      }
    };
    const read = vi.spyOn(entry, 'bytes'), parse = vi.spyOn(XMLParser.prototype, 'parse');
    const streamed = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    expect(read).not.toHaveBeenCalled();
    const wideBatches = parse.mock.calls.flatMap(([xml]) =>
      typeof xml === 'string' && /<(?:sheet\.ml:)?rPr>/.test(xml) && xml.length > 256 * 1024 ? [xml] : []);
    expect(wideBatches.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...wideBatches.map(batch => batch.length))).toBeLessThan(512 * 1024 + 1024);
    expect(wideBatches.join('')).not.toMatch(/Before wide|After wide|Final string/);
    entry.chunks = async function* () { yield raw; };
    expect(await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries })).toEqual(streamed);
    expect(read).not.toHaveBeenCalled();
    const published: ParsedSheet[] = [];
    let checkedPrefix = false;
    entry.chunks = async function* () {
      const beforeClose = end + tag.length + 3;
      for (let offset = 0; offset < beforeClose; offset += 32 * 1024) {
        yield raw.subarray(offset, Math.min(offset + 32 * 1024, beforeClose));
      }
      expect(published.at(-1)?.rows.map(row => row.cells[0].value)).toEqual(['Before wide']);
      checkedPrefix = true;
      yield raw.subarray(beforeClose);
    };
    await readXlsxWorkbook(source, { descriptor: { source }, zipEntries }, {
      onRows: (sheet, index) => { if (!index) published.push(sheet); }
    });
    expect(checkedPrefix).toBe(true);
    expect(published.at(-1)?.rows[1].cells[0].value).toBe(`Lead ${oversizedSharedStringValue} Tail`);
    expect(published.at(-1)?.rows[1].cells[0].richText?.phonetic).toBe('Lead Large & ほし Tail');
    expect(read).not.toHaveBeenCalled();
    zip.file(path, xml.replace(/<\/(?:sheet\.ml:)?sst>$/, '<!-- full parser -->$&'));
    const general = await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
    expect(streamed).toEqual(general);
    const [catalog, summary] = streamed.sheets;
    expect(catalog.rows.map(row => row.cells[0].value)).toEqual(['Before wide', `Lead ${oversizedSharedStringValue} Tail`, 'After wide', 'Final string']);
    const { runs, phonetic, phoneticGuide } = catalog.rows[1].cells[0].richText!;
    expect(phonetic).toBe('Lead Large & ほし Tail');
    expect(phoneticGuide?.runs).toEqual([{ start: 13, end: 14, text: 'ほし' }]);
    expect(runs.map(run => run.text)).toEqual(['Lead ', oversizedSharedStringValue, ' Tail']);
    const run = runs[1];
    expect(run.color).toBe('#336699');
    expect(run.font).toBe(streamed.fonts?.find(font => font.fontFamily === 'Courier New'));
    expect(resolveCellValue(summary, summary.rows[0].cells[1])).toBe('12');
  });

  it.each([false, true])('preserves a single oversized rich run and its trailing item semantics (plain: %s)', async plain => {
    const path = 'xl/catalog-strings.xml';
    const zip = await JSZip.loadAsync(await createSharedStringsWorkbook(2));
    const text = '&#000000000000000000000000097;'.repeat(20_000);
    const raw = Buffer.from('<sst><si><r><rPr><rFont val="Wide Run Font"/></rPr><t>' + text
      + '</t></r \n>' + (plain ? '<t>Saved plain value</t>' : '<r><t>Z</t></r>')
      + '</si><si><t>Last</t></si></sst>');
    const split = raw.indexOf('</r \n>') + 5;
    expect(split).toBeGreaterThan(512 * 1024);
    zip.file(path, raw);
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source), entry = zipEntries.get(path)!;
    entry.chunks = async function* () {
      for (let offset = 0; offset < split; offset += 64 * 1024) {
        yield raw.subarray(offset, Math.min(offset + 64 * 1024, split));
      }
      yield raw.subarray(split);
    };
    const read = vi.spyOn(entry, 'bytes');
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    const [first, last] = workbook.sheets[0].rows.map(row => row.cells[0]);
    expect(first.value).toBe(plain ? 'Saved plain value' : 'a'.repeat(20_000) + 'Z');
    expect(last.value).toBe('Last');
    expect(read).toHaveBeenCalledTimes(plain ? 1 : 0);
    if (plain) expect(workbook.fonts).toEqual([]);
    else expect(first.richText?.runs[0].font).toBe(workbook.fonts?.find(font => font.fontFamily === 'Wide Run Font'));
  });

  it.each(['streamed', 'buffered'])('retains shared indices, rich runs, fonts and formula values across %s batches', async mode => {
    const path = 'xl/catalog-strings.xml';
    const zip = await JSZip.loadAsync(await createSharedStringsWorkbook());
    const original = (index: number) => `Catalog entry ${index}: observations collected by the observatory across several seasons and viewing conditions.`;
    const plainText = '  Catalog label 星表 🪐 &lt; < >\nsecond line\r_x0001_  ';
    const encodedText = '  Catalog label &#x661F;&#34920; &#x1FA90; &amp;lt; &lt; &gt;\nsecond line&#13;_x005F_x0001_  ';
    const middleRun = '<r><rPr><rFont val="Cambria"/><color rgb="FF336699"/></rPr><t>Early &amp; 星</t></r>';
    const xml = (await zip.file(path)!.async('string'))
      .replace(`<t>${original(20)}</t>`, middleRun)
      .replace(`<t>${original(21)}</t>`, `<t xml:space="preserve">${encodedText}</t>`)
      .replace(`<t>${original(6000)}</t>`, `<t xml:space="preserve">${encodedText}</t>`);
    const makeSource = () => zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    zip.file(path, xml);
    const bytes = await makeSource();
    const zipEntries = await openZipArchive(bytes);
    const entry = zipEntries.get(path)!;
    expect(entry.chunks).toBeDefined();
    if (mode === 'buffered') entry.chunks = undefined;
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const workbook = await loadXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries });
    const batches = parse.mock.calls.map(([xml]) => xml)
      .filter((xml): xml is string => typeof xml === 'string' && xml.startsWith('<sst>'));
    expect(batches).toHaveLength(2);
    expect(batches[0]).toContain('<si/>');
    expect(batches[0]).toContain(middleRun);
    expect(batches[1]).toContain('phonetic');
    expect(batches.every(xml => xml.length < 1024)).toBe(true);
    expect(batches.some(xml => xml.includes(encodedText))).toBe(false);
    parse.mockRestore();
    zip.file(path, xml.replace('</sst>', '<!-- general parser --></sst>'));
    const general = await loadXlsxWorkbook(await makeSource());
    expect(workbook).toEqual(general);

    const [catalog, summary] = workbook.sheets;
    expect(catalog.rows[0].cells[0].value).toBe('  Northern sky ★  ');
    expect(catalog.rows[1].cells[0].value).toBe('');
    const early = catalog.rows[20].cells[0];
    expect(early.value).toBe('Early & 星');
    expect(early.richText?.runs[0].font).toBe(workbook.fonts?.find(font => font.fontFamily === 'Cambria'));
    expect(catalog.rows[21].cells[0].value).toBe(plainText);
    expect(catalog.rows[6000].cells[0].value).toBe(plainText);
    const anchor = catalog.rows.at(-1)!.cells[0];
    expect(anchor).toMatchObject({ ref: 'XFD1048576', value: sharedStringsLastValue, richText: { value: sharedStringsLastValue } });
    expect(anchor.richText?.runs.map(run => run.text)).toEqual(['  Batch & ', '星表 ', '²']);
    expect(anchor.richText?.runs[1].font).toBe(workbook.fonts?.find(font => font.fontFamily === 'Courier New'));
    expect(summary.rows[0].cells[0].richText).toBe(anchor.richText);
    expect(resolveCellValue(summary, summary.rows[0].cells[1])).toBe(String(sharedStringsLastValue.length));
  });

  it.each([
    { buffered: false, strict: false }, { buffered: true, strict: true }
  ])('reads plain shared strings directly with explicit namespace prefixes (%o)', async ({ buffered, strict }) => {
    const canonical = await loadXlsxWorkbook(await createSharedStringsWorkbook(12_000, { styled: true }));
    const bytes = await createSharedStringsWorkbook(12_000, { styled: true, prefixed: true, strict });
    const zipEntries = await openZipArchive(bytes);
    const entry = zipEntries.get('xl/catalog-strings.xml')!;
    const source = Buffer.from(await entry.bytes());
    const read = vi.spyOn(entry, 'bytes'), parse = vi.spyOn(XMLParser.prototype, 'parse');
    if (buffered) entry.chunks = undefined;
    else entry.chunks = async function* () {
      const splits = [source.indexOf('<main:sst ') + 4, source.indexOf('星') + 1, source.indexOf('</main:sst>') + 5];
      let start = 0;
      for (const end of [...splits, source.length]) {
        while (start < end) {
          const next = Math.min(start + 32_768, end);
          yield source.subarray(start, next);
          start = next;
        }
      }
    };
    const workbook = await loadXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries });
    expect(read).toHaveBeenCalledTimes(buffered ? 1 : 0);
    expect(workbook).toEqual(canonical);
    const batches = parse.mock.calls.map(([xml]) => xml)
      .filter((xml): xml is string => typeof xml === 'string' && xml.includes('<main:si'));
    expect(batches).toHaveLength(2);
    expect(batches[0]).toContain('<main:si/>');
    expect(batches[1]).toContain('<main:rFont val="Courier New"/>');
    expect(batches.every(xml => xml.length < 1024 && !xml.includes('Catalog entry'))).toBe(true);
    const [catalog, summary] = workbook.sheets;
    expect(summary.date1904).toBe(true);
    expect(catalog.rows.at(-1)?.cells[0].richText).toBe(summary.rows[0].cells[0].richText);
    const result = summary.rows[0].cells[1];
    expect(result.font?.fontFamily).toBe('Georgia');
    expect(resolveCellValue(summary, result)).toBe(String(sharedStringsLastValue.length));
  });

  it('preserves shared string indices when the worksheet namespace is rebound locally', async () => {
    const path = 'xl/catalog-strings.xml';
    const zip = await JSZip.loadAsync(await createSharedStringsWorkbook(12_000, { prefixed: true }));
    const namespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const xml = (await zip.file(path)!.async('string')).replaceAll('main:', 'catalog.ml:').replace('xmlns:main=', 'xmlns:catalog.ml=')
      .replace('</catalog.ml:si>', '$&<catalog.ml:si xmlns:catalog.ml="urn:other"><catalog.ml:t>Foreign item</catalog.ml:t></catalog.ml:si>')
      .replace(/<catalog\.ml:t>Catalog entry 6000:[^<]*<\/catalog\.ml:t>/,
        '<catalog.ml:t xmlns:catalog.ml="urn:other">Foreign text</catalog.ml:t>'
        + `<alias:t xmlns:alias="${namespace}" xml:space="preserve">  Shared &amp; &#x661F;  </alias:t>`);
    zip.file(path, xml);
    const workbook = await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
    zip.file(path, xml.replace('</catalog.ml:sst>', '<!-- use original parser --></catalog.ml:sst>'));
    const general = await loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
    expect(workbook).toEqual(general);
    const [catalog, summary] = workbook.sheets;
    expect(catalog.rows[0].cells[0].value).toBe('  Northern sky ★  ');
    expect(catalog.rows[1].cells[0].value).toBe('');
    expect(catalog.rows[6000].cells[0].value).toBe('  Shared & 星  ');
    expect(catalog.rows.at(-1)!.cells[0].richText).toBe(summary.rows[0].cells[0].richText);
  });

  it.each([false, true])('skips worksheets after cancellation between string batches (prefixed=%s)', async prefixed => {
    const bytes = await createSharedStringsWorkbook(12_000, { prefixed });
    const controller = new AbortController(), parse = XMLParser.prototype.parse;
    let batches = 0, now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now += 20);
    const spy = vi.spyOn(XMLParser.prototype, 'parse').mockImplementation(function (this: XMLParser, xml, options) {
      if (typeof xml === 'string' && (prefixed ? xml.includes('<main:si') : xml.startsWith('<sst>')) && ++batches === 1) {
        setTimeout(() => controller.abort(), 0);
      }
      return parse.call(this, xml, options);
    });
    await expect(loadXlsxWorkbook(bytes, { descriptor: { source: bytes }, signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(batches).toBe(1);
    expect(spy.mock.calls.some(([xml]) => typeof xml === 'string'
      && (xml.startsWith('<worksheet>') || xml.includes('<main:worksheet')))).toBe(false);
  });

  it('decodes characters and tags split across chunks without reading the expanded entry', async () => {
    const bytes = await createSharedStringsWorkbook();
    const zipEntries = await openZipArchive(bytes);
    const file = zipEntries.get('xl/catalog-strings.xml')!;
    const xml = Buffer.from(await file.bytes());
    const read = vi.spyOn(file, 'bytes').mockRejectedValue(new Error('Expected a streamed XML read'));
    const split = [1, 525_001, xml.indexOf('星') + 1, xml.indexOf('</sst>') + 3, xml.length];
    file.chunks = async function* () {
      let start = 0;
      for (const end of split) {
        yield xml.subarray(start, end);
        start = end;
      }
    };
    const workbook = await loadXlsxWorkbook(bytes, { descriptor: { source: bytes }, zipEntries });
    expect(workbook.sheets[0].rows.at(-1)?.cells[0].value).toBe(sharedStringsLastValue);
    expect(read).not.toHaveBeenCalled();
  });

  it('discards sampled fonts when late XML framing requires the full parser', async () => {
    const zip = await JSZip.loadAsync(await createSharedStringsWorkbook(2));
    const item = '<si><r><rPr><rFont val="Temporary Face"/></rPr><t>abc</t></r></si>';
    zip.file('xl/catalog-strings.xml', `<sst>${item.repeat(10_000)}</sst><sst/>`);
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const parse = vi.spyOn(XMLParser.prototype, 'parse');
    const workbook = await loadXlsxWorkbook(bytes);
    expect(parse.mock.calls.some(([xml]) => typeof xml === 'string' && xml.startsWith('<sst>') && xml.includes('Temporary Face') && !xml.endsWith('<sst/>'))).toBe(true);
    expect(workbook.fonts).toEqual([]);
  });

  it('preserves shared string indices across batches with more than 100,000 standard references', async () => {
    const count = 31, path = 'xl/catalog-strings.xml';
    const zip = await JSZip.loadAsync(await createSharedStringsWorkbook(count));
    const text = '&#x661F;&#34920;&amp;&lt;'.repeat(900);
    const items = Array.from({ length: count }, (_, i) => `<si><t>${text} ${i}</t></si>`).join('');
    zip.file(path, `<sst>${items}</sst>`);
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const zipEntries = await openZipArchive(source), entry = zipEntries.get(path)!;
    const read = vi.spyOn(entry, 'bytes'), parse = vi.spyOn(XMLParser.prototype, 'parse');
    const workbook = await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries });
    expect(read).not.toHaveBeenCalled();
    const batches = parse.mock.calls.map(([xml]) => xml)
      .filter((xml): xml is string => typeof xml === 'string' && xml.startsWith('<sst>') && xml.includes('<si>'));
    expect(batches).toHaveLength(0);
    entry.chunks = undefined;
    expect(await loadXlsxWorkbook(source, { descriptor: { source }, zipEntries })).toEqual(workbook);
    const [catalog, summary] = workbook.sheets;
    const last = '星表&<'.repeat(900) + ' 30';
    expect(catalog.rows[0].cells[0].value).toBe('星表&<'.repeat(900) + ' 0');
    expect(catalog.rows.at(-1)?.cells[0].value).toBe(last);
    expect(resolveCellValue(summary, summary.rows[0].cells[1])).toBe(String(last.length));
  });

  it('enforces the expanded length limit for a declared shared string entity', async () => {
    const zip = await JSZip.loadAsync(await createSharedStringsWorkbook(2));
    const item = `<si><t>${'&label;'.repeat(2000)}</t></si>`;
    zip.file('xl/catalog-strings.xml', '<!DOCTYPE sst [<!ENTITY label "a sample value for a text cell">]>'
      + `<sst>${item.repeat(3)}</sst>`);
    await expect(loadXlsxWorkbook(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })))
      .rejects.toThrow(/expanded content length limit exceeded/i);
  });
});
