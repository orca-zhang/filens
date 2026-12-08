import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { RowHeights } from '../src/row-heights';
import { loadXlsxWorkbook, readXlsxWorkbook } from '../src/parser';
import { createSheetTable } from '../src/table';
import type { ParsedSheet } from '../src/types';
import { sheetTracks, VisibleTracks } from '../src/visible-tracks';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import { packRowHeights, PackedXlsxRowHeights } from '../src/xlsx-row-heights';
import { createRowHeightWorkbook } from './fixtures/row-height-workbook.mjs';

describe('variable row heights', () => {
  it('indexes mixed source heights, sparse measurements and pixel boundaries', () => {
    const heights = new RowHeights(5, [26, 90, 40.5, 0, NaN], new Map([[4, 180]]));
    expect([1, 2, 3, 4, 5, 6].map(row => heights.before(row))).toEqual([0, 26, 116, 156.5, 336.5, 362.5]);
    expect([-10, 0, 25.9, 26, 115.9, 116, 156.5, 999].map(pixel => heights.at(pixel))).toEqual([1, 1, 1, 2, 2, 3, 4, 5]);
    expect(heights.set(2, 120)).toBe(true);
    expect(heights.before(3)).toBe(146);
    expect(heights.at(140)).toBe(2);
    expect(heights.set(2, 120.1)).toBe(false);
    expect(heights.set(0, 50)).toBe(false);
    expect(heights.set(6, 50)).toBe(false);
    expect(heights.set(2, Infinity)).toBe(false);
    expect(heights.set(2, 20)).toBe(true);
    expect(heights.height(2)).toBe(90);
  });

  it('keeps dense height offsets and row lookups across blocks and hidden rows', () => {
    const count = 70;
    const hidden = [{ first: 2, last: 3 }, { first: 48, last: 50 }];
    const rows = new Map(Array.from({ length: count }, (_, index) => [index + 1,
      { height: index % 2 ? 21.5 : 18.25, fixed: index === 19 }]));
    const measured = new Map([[19, 70.75]]);
    const heights = new RowHeights(count, undefined, measured, new VisibleTracks(count, hidden), { height: 20, rows });
    const check = () => {
      let top = 0;
      for (const [row, { height }] of rows) {
        expect(heights.before(row)).toBe(top);
        const visible = !hidden.some(({ first, last }) => first <= row && row <= last);
        if (!visible) {
          expect(heights.height(row)).toBe(0);
          continue;
        }
        const expected = measured.get(row) ?? height;
        expect(heights.height(row)).toBe(expected);
        expect(heights.at(top)).toBe(row);
        top += expected;
        expect(heights.at(top - 0.125)).toBe(row);
      }
      expect(heights.before(count + 1)).toBe(top);
      expect(heights.at(top + 1)).toBe(count);
    };
    check();
    expect(heights.set(19, 1)).toBe(true);
    expect(heights.set(20, 80)).toBe(false);
    expect(heights.set(70, 86.125)).toBe(true);
    measured.delete(19);
    measured.set(70, 86.125);
    check();
  });

  it('updates a distant row without losing a million-row sheet’s cumulative position', () => {
    const heights = new RowHeights(1_048_576, [], new Map([[500_000, 200]]));
    expect(heights.before(1_048_577)).toBe(26 * 1_048_576 + 174);
    heights.set(1_000_000, 80);
    const offset = 26 * 999_999 + 174;
    expect(heights.before(1_000_000)).toBe(offset);
    expect(heights.at(offset + 79)).toBe(1_000_000);
    expect(heights.at(offset + 80)).toBe(1_000_001);
  });

  it('indexes compact heights from a dense source row array', () => {
    const heights = new RowHeights(4, [18.25, 34.75, 0, 51]);
    expect(heights.before(3)).toBe(53);
    expect(heights.at(18.24)).toBe(1);
    expect(heights.at(18.25)).toBe(2);
    expect(heights.height(3)).toBe(26);
  });

  it('locates measured sparse XLSX rows without a dense source array', () => {
    const count = 1_048_576;
    const heights = new RowHeights(count, undefined, new Map([[3, 64], [count, 70]]));
    expect(heights.before(count)).toBe(26 * (count - 1) + 38);
    expect(heights.at(52 + 63)).toBe(3);
    expect(heights.at(52 + 64)).toBe(4);
    expect(heights.at(heights.before(count + 1) - 1)).toBe(count);
    heights.set(3, 26);
    expect(heights.before(count + 1)).toBe(26 * count + 44);
  });

  it('preserves source coordinates and measurement rules in a dense XLSX height index', () => {
    const count = 256;
    const tracks = new VisibleTracks(count, [{ first: 1, last: 1 }, { first: 4, last: 6 }, { first: 256, last: 256 }]);
    const rows = new Map(Array.from({ length: 100 }, (_, i) => [i + 2, { height: 12.5, fixed: i === 0 }]));
    const heights = new RowHeights(count, undefined, new Map([[2, 80], [3, 30], [5, 60], [7, 12.625], [102, 26.25]]),
      tracks, { height: 26, rows });
    expect([1, 2, 3, 5, 7, 102, 256].map(row => heights.height(row))).toEqual([0, 12.5, 30, 0, 12.5, 26.25, 0]);
    expect([2, 3, 4, 7, 8, 102, 257].map(row => heights.before(row))).toEqual([0, 12.5, 42.5, 42.5, 55, 1230, 5234.25]);
    expect([0, 12.375, 12.5, 42.375, 42.5, 1229.875, 1230, 5234.25].map(pixel => heights.at(pixel)))
      .toEqual([2, 2, 3, 3, 7, 101, 102, 255]);
    expect(heights.set(2, 40)).toBe(false);
    expect(heights.set(5, 40)).toBe(false);
    expect(heights.set(7, 20)).toBe(true);
    expect(heights.before(8)).toBe(62.5);
    expect(heights.at(62.5)).toBe(8);
    expect(heights.set(3, 10)).toBe(true);
    expect(heights.before(7)).toBe(25);
    expect(heights.at(25)).toBe(7);
  });

  it('packs height records across bounded gaps and preserves iteration order', () => {
    const record = Object.freeze({ height: 16, fixed: true });
    const rows = new Map(Array.from({ length: 4096 }, (_, index) => [2 + 2 * index, record]));
    const packed = packRowHeights(rows)!;
    expect(packed.get(2)).toBe(record);
    expect(packed.has(3)).toBe(false);
    expect(packed.get(8192)).toBe(record);
    expect([...packed]).toEqual([...rows]);
    expect(packed.byteLength).toBeLessThan(2 * rows.size + 64);

    rows.set(1048576, record);
    expect(packRowHeights(rows)).toBeUndefined();
    rows.delete(1048576);
    rows.delete(2);
    rows.set(2, record);
    expect(packRowHeights(rows)).toBeUndefined();
  });

  it('uses packed row minima across hidden rows and updates only automatic height overrides', () => {
    const count = 12_000;
    const fixed = Object.freeze({ height: 19.25, fixed: true });
    const automatic = Object.freeze({ height: 39.5, fixed: false });
    const inherited = Object.freeze({ fixed: true });
    const rows = new Map(Array.from({ length: 5700 }, (_, i) =>
      [i * 2 + 11, [fixed, automatic, inherited][i % 3]] as const));
    const tracks = new VisibleTracks(count, [{ first: 13, last: 16 }, { first: 43, last: 80 }, { first: 11996, last: 12000 }]);
    const source = { height: 26, fixed: false };
    const measured = new Map([[11, 70], [19, 80.25], [102, 33.125]]);
    const plain = new RowHeights(count, undefined, measured, tracks, { ...source, rows });
    const packed = new RowHeights(count, undefined, measured, tracks, { ...source, rows: packRowHeights(rows)! });
    for (const [row, height] of [[11, 90], [19, 95.125], [19, 9], [13, 45], [12000, 40], [11044, 88.25]]) {
      expect(packed.set(row, height)).toBe(plain.set(row, height));
    }
    for (const row of [1, 11, 13, 17, 19, 21, 42, 43, 80, 81, 102, 159, 11044, 11995, 12001]) {
      expect(packed.height(row)).toBe(plain.height(row));
      const top = plain.before(row);
      expect(packed.before(row)).toBe(top);
      expect(packed.at(top - .125)).toBe(plain.at(top - .125));
      expect(packed.at(top)).toBe(plain.at(top));
    }
  });

  it('retains the same sparse height data in both XML readers and independent cached models', async () => {
    const [fast, general] = await Promise.all([false, true].map(async forceGeneral =>
      loadXlsxWorkbook(await createRowHeightWorkbook({ forceGeneral }))));
    expect(fast).toEqual(general);
    expect(fast.warnings).toEqual([]);
    const sheet = fast.sheets[0], source = sheet.rowHeightSource!;
    expect(source.height).toBe(20);
    expect([...source.rows.keys()]).toEqual([2, 3, 4, 5, 7, 500001, 1048576]);
    expect(sheet.rowHeights).toBeUndefined();
    expect(sheet.hiddenRows).toEqual([{ first: 6, last: 6 }]);
    const cached = clonePreviewWorkbook(fast).sheets[0].rowHeightSource!;
    expect(cached).toEqual(source);
    expect(cached.rows.get(2)).not.toBe(source.rows.get(2));
  });

  it.each([[false, false], [false, true], [true, false], [true, true]])
  ('elides preview row heights that match the sheet default (streamed: %s, general: %s)', async (streamed, general) => {
    const zip = new JSZip();
    zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Rows" sheetId="1" r:id="s1"/></sheets></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/></Relationships>');
    const count = streamed ? 24_000 : 1;
    const rows = Array.from({ length: count }, (_, i) => `<row r="${i + 5}" ht="15.00" customHeight="false"/>`).join('');
    zip.file('xl/worksheets/s1.xml', '<worksheet><sheetFormatPr defaultRowHeight="15" zeroHeight="1"/><sheetData>'
      + '<row r="1" ht="15"><c r="A1"><v>1</v></c></row>'
      + (general ? '<row r="2" ht="15" customHeight="1"><c r="A2" t="inlineStr"><is><t>A</t></is></c></row>'
        : '<row r="2" ht="15" customHeight="1"/>')
      + '<row r="3" ht="30"/><row r="4" ht="0"/>' + rows
      + '<row r="3" ht="15"/><row r="1048576" customHeight="1"><c r="XFD1048576"><v>71</v></c></row></sheetData></worksheet>');
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const snapshots: ParsedSheet[] = [];
    const workbook = await readXlsxWorkbook(bytes, undefined, { onRows: sheet => snapshots.push(sheet) });
    const sheet = workbook.sheets[0];
    const overrides = [[2, { height: 20, fixed: true }], [3, { height: 20, fixed: false }],
      [1048576, { height: undefined, fixed: true }]];
    expect([...sheet.rowHeightSource!.rows]).toEqual(overrides);
    expect([...clonePreviewWorkbook(workbook).sheets[0].rowHeightSource!.rows]).toEqual(overrides);
    for (const partial of snapshots) {
      expect(partial.rowHeightSource!.height).toBe(20);
      expect(partial.rowHeightSource!.rows.has(1)).toBe(false);
      expect(partial.rowHeightSource!.rows.has(5)).toBe(false);
      expect(partial.rowHeightSource!.rows.size).toBeLessThanOrEqual(3);
    }
    const tracks = sheetTracks(sheet).rows;
    expect([4, 5, count + 4, count + 5, 1048576].map(row => tracks.includes(row))).toEqual([false, true, true, false, true]);
    expect(sheet.rows.at(-1)?.cells[0]).toMatchObject({ ref: 'XFD1048576', value: '71' });
    const publicSheet = (await loadXlsxWorkbook(bytes)).sheets[0];
    expect(publicSheet.rowHeightSource!.rows.get(count + 4)).toEqual({ height: 20, fixed: false });
    expect(publicSheet.rowHeightSource!.rows.size).toBe(count + 4);
  });

  it.each([false, true])('shares repeated preview row metadata across batches (general: %s)', async general => {
    const zip = await JSZip.loadAsync(await createRowHeightWorkbook());
    const emptyRows = Array.from({ length: 16_000 }, (_, index) => `<row r="${index + 9}" ht="12" customHeight="1"/>`).join('');
    zip.file('xl/worksheets/s1.xml', '<worksheet><sheetFormatPr defaultRowHeight="15" zeroHeight="1"/><sheetData>'
      + (general ? '<!-- general parser -->' : '')
      + '<row r="1" ht="12" customHeight="true"/><row r="2" ht="12" customHeight="0"/>'
      + '<row r="3" customHeight="1"/><row r="4" customHeight="true"/>'
      + '<row r="5" ht="0" customHeight="1"/><row r="7" customFormat="1" s="1"/>' + emptyRows
      + '<row r="16010" customFormat="1" s="1"/>'
      + '<row r="1048576"><c r="XFD1048576"><v>71</v></c></row></sheetData></worksheet>');
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const snapshots: ParsedSheet[] = [];
    const preview = await readXlsxWorkbook(bytes, undefined, { onRows: sheet => snapshots.push(sheet) });
    const sheet = preview.sheets[0], heights = sheet.rowHeightSource!.rows;
    expect(heights).toBeInstanceOf(PackedXlsxRowHeights);
    expect(sheet.rows.map(row => row.index)).toEqual([7, 16010, 1048576]);
    expect(sheet.rows[0].cells).toBe(sheet.rows.at(-2)!.cells);
    expect(Object.isFrozen(sheet.rows[0].cells)).toBe(true);
    expect(sheet.rows.find(row => row.index === 7)).toMatchObject({ styleIndex: 1, cells: [] });
    expect(heights.get(1)).toBe(heights.get(16008));
    expect(heights.get(1)).toEqual({ height: 16, fixed: true });
    expect(Object.isFrozen(heights.get(1))).toBe(true);
    expect(heights.get(2)).toEqual({ height: 16, fixed: false });
    expect(heights.get(3)).toBe(heights.get(4));
    expect(heights.get(3)).toEqual({ height: undefined, fixed: true });
    expect(heights.has(5)).toBe(false);
    expect(sheet.hiddenRows).toEqual(expect.arrayContaining([{ first: 5, last: 5 }, { first: 6, last: 6 }, { first: 8, last: 8 }]));
    expect([1, 5, 9, 16008, 16009, 16010, 1048576].map(row => sheetTracks(sheet).rows.includes(row)))
      .toEqual([true, false, true, true, false, true, true]);
    expect(sheet.rows.at(-1)?.cells[0]).toMatchObject({ ref: 'XFD1048576', value: '71' });
    if (!general) {
      const first = snapshots[0];
      expect(first.rows.map(row => row.index)).toEqual([7]);
      expect(first.rowHeightSource!.rows.get(1)).toBe(heights.get(1));
      expect(sheetTracks(first).rows.includes(8)).toBe(false);
      expect(sheetTracks(first).rows.includes(9)).toBe(true);
    }
    for (const snapshot of snapshots) {
      const partial = snapshot.rowHeightSource!.rows;
      if (partial.size >= 4096) expect(partial).toBeInstanceOf(PackedXlsxRowHeights);
      if (!partial.has(16008)) expect(partial.size).toBeLessThan(heights.size);
    }
    const cached = clonePreviewWorkbook(preview).sheets[0];
    expect(cached.rows[0].cells).toBe(sheet.rows[0].cells);
    expect(cached.rowHeightSource!.rows.get(1)).not.toBe(heights.get(1));
    expect(cached.rowHeightSource!.rows.get(1)).toBe(cached.rowHeightSource!.rows.get(16008));
    const publicSheet = (await loadXlsxWorkbook(bytes)).sheets[0];
    expect(publicSheet.rows).toHaveLength(16_008);
    expect(publicSheet.hiddenRows).toEqual(sheet.hiddenRows);
    expect(publicSheet.rowHeightSource!.rows).toBeInstanceOf(Map);
    expect([...publicSheet.rowHeightSource!.rows]).toEqual([...heights]);
    expect(publicSheet.rowHeightSource!.height).toBe(sheet.rowHeightSource!.height);
    expect(publicSheet.rows[0].cells).not.toBe(publicSheet.rows[1].cells);
    expect(publicSheet.rowHeightSource!.rows.get(1)).not.toBe(publicSheet.rowHeightSource!.rows.get(16008));
  });

  it.each([
    [false, false], [false, true], [true, false], [true, true]
  ].flatMap(([streamed, namespaced]) => [[streamed, namespaced, false], [streamed, namespaced, true]]))
  ('stores empty row layout separately (streamed: %s, namespaced: %s, zeroHeight: %s)', async (streamed, namespaced, zeroHeight) => {
    const zip = await JSZip.loadAsync(await createRowHeightWorkbook());
    const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const root = namespaced ? `<worksheet xmlns="${ns}" xmlns:x="${ns}">` : '<worksheet>';
    const rowTag = namespaced ? 'x:row' : 'row';
    const count = streamed ? 24_000 : 1, next = count + 5;
    const rows = [
      `<${rowTag}><c><v>11</v></c></${rowTag}>`,
      `<${rowTag} ht="25" customHeight="1"/>`,
      `<${rowTag} hidden="1"/>`,
      `<${rowTag} customFormat="1" s="1"/>`,
      `<${rowTag} ht="12" customHeight="1"/>`.repeat(count),
      `<${rowTag}><c><v>37</v></c></${rowTag}>`,
      `<${rowTag} r="1048576"/>`
    ];
    zip.file('xl/worksheets/s1.xml', root + `<sheetFormatPr defaultRowHeight="15" zeroHeight="${Number(zeroHeight)}"/><sheetData>`
      + rows.join('') + '</sheetData></worksheet>');
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const snapshots: ParsedSheet[] = [];
    const preview = await readXlsxWorkbook(bytes, undefined, { onRows: sheet => snapshots.push(sheet) });
    const sheet = preview.sheets[0];
    expect(sheet.rows.map(row => row.index)).toEqual([1, 4, next]);
    expect(sheet.rows[1]).toMatchObject({ styleIndex: 1, cells: [] });
    expect(sheet.rows.at(-1)?.cells[0]).toMatchObject({ ref: 'A' + next, value: '37' });
    expect(sheet.rowCount).toBe(1048576);
    expect(sheet.hiddenRows).toEqual([{ first: 3, last: 3 }, ...(zeroHeight ? [{ first: next + 1, last: 1048575 }] : [])]);
    expect(sheet.rowHeightSource!.rows.get(2)).toEqual({ height: 100 / 3, fixed: true });
    expect(sheet.rowHeightSource!.rows.get(next - 1)).toEqual({ height: 16, fixed: true });
    if (streamed) {
      expect(snapshots.length).toBeGreaterThan(0);
      expect(snapshots[0].rows.map(row => row.index)).toEqual([1, 4]);
      expect(snapshots[0].rowCount).toBeGreaterThan(snapshots[0].rows.length);
      expect(snapshots[0].rowHeightSource!.rows.has(next - 1)).toBe(false);
    }
    const copy = clonePreviewWorkbook(preview).sheets[0];
    expect(copy.rows.map(row => row.index)).toEqual([1, 4, next]);
    expect(copy.rowHeightSource!.rows).toEqual(sheet.rowHeightSource!.rows);
    const original = (await loadXlsxWorkbook(bytes)).sheets[0];
    expect(original.rows).toHaveLength(count + 6);
    expect(original.rows.at(-1)).toEqual({ index: 1048576, cells: [] });
    expect(original.hiddenRows).toEqual(sheet.hiddenRows);
  });

  it('indexes a million rows with source lengths, skips hidden rows and measures only automatic rows', async () => {
    const { sheets: [sheet, compact] } = await loadXlsxWorkbook(await createRowHeightWorkbook());
    const heights = new RowHeights(sheet.rowCount, undefined, new Map([[2, 80], [3, 60], [6, 70]]), sheetTracks(sheet).rows, sheet.rowHeightSource);
    expect([1, 2, 3, 4, 5, 6, 7, 500001].map(row => heights.height(row))).toEqual([20, 8, 60, 40, 35, 0, 20, 100]);
    expect(heights.set(2, 40)).toBe(false);
    expect(heights.set(3, 10)).toBe(true);
    expect(heights.height(3)).toBe(40);
    expect(heights.at(heights.before(7))).toBe(7);
    expect(heights.at(heights.before(500001) + 99)).toBe(500001);
    expect(heights.at(heights.before(sheet.rowCount + 1) - 1)).toBe(sheet.rowCount);
    const small = new RowHeights(compact.rowCount, undefined, new Map([[1, 80], [2, 50]]), sheetTracks(compact).rows, compact.rowHeightSource);
    expect([small.height(1), small.height(2), small.before(4)]).toEqual([4, 50, 58]);
  });

  it('uses source heights in the standalone table and clips fixed merged content', async () => {
    const { sheets: [sheet] } = await loadXlsxWorkbook(await createRowHeightWorkbook());
    const table = createSheetTable({ ...sheet, columnCount: 3, columnWidths: sheet.columnWidths?.slice(0, 3) }, 7);
    const rows = [...table.tBodies[0].rows];
    expect(rows.map(row => row.style.height)).toEqual(['20px', '8px', '40px', '40px', '35px', '20px']);
    const fixed = rows[1].querySelector<HTMLElement>('.xlsxv-fixed-clip')!;
    expect(fixed.textContent).toContain('Sixth line');
    const merge = table.querySelector<HTMLElement>('[data-merge-ref="B4"]')!;
    expect(merge.querySelector('.xlsxv-merged-content')?.textContent).toContain('Sixth line');
    expect(merge.querySelector('.xlsxv-merged-clip')?.classList.contains('is-single-row')).toBe(false);
  });
});
