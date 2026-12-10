import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { previewModelCache, type PreviewLoadContext } from '@filens/core';
import { displaySpillCell } from '../src/cell-value';
import { conditionalFormattingWindow } from '../src/conditional-formatting';
import { createExtendedConditionalRules } from '../src/conditional-rules';
import { loadXlsxWorkbook, resolveCellValue } from '../src/parser';
import { loadPreviewWorkbook } from '../src/workbook-cache';
import type { ParsedCell, ParsedSheet } from '../src/types';

async function buildSingleSheetXlsx(rowsXml: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/metadata.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Edge" sheetId="1" r:id="rId1"/></sheets>
</workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata" Target="metadata.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/metadata.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray">
  <metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes>
  <futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{BDBB8CDC-FA1E-496E-A857-3C3F30C029C3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata>
  <cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata>
</metadata>`
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`
  );
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
}

function makeGridSheet(grid: Record<string, string>, formulas: Record<string, { formula: string; dynamic?: boolean; rows?: number; cols?: number }> = {}): ParsedSheet {
  const rowMap = new Map<number, ParsedCell[]>();
  const arrayFormulas: NonNullable<ParsedSheet['arrayFormulas']> = [];
  let maxRow = 1;
  let maxCol = 1;

  const parseRef = (ref: string) => {
    const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
    let col = 0;
    for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
    const row = Number(m[2]);
    maxRow = Math.max(maxRow, row);
    maxCol = Math.max(maxCol, col);
    return { row, col };
  };

  for (const [ref, value] of Object.entries(grid)) {
    const { row, col } = parseRef(ref);
    const list = rowMap.get(row) ?? [];
    list.push({ ref, row, column: col, value });
    rowMap.set(row, list);
  }

  for (const [ref, spec] of Object.entries(formulas)) {
    const { row, col } = parseRef(ref);
    const list = rowMap.get(row) ?? [];
    list.push({ ref, row, column: col, value: '', formula: spec.formula, needsCalculation: true });
    rowMap.set(row, list);
    if (spec.dynamic) {
      arrayFormulas.push({ firstRow: row, lastRow: row, firstColumn: col, lastColumn: col, dynamic: true });
    }
  }

  const rows = [...rowMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, cells]) => ({ index, cells: cells.sort((a, b) => a.column - b.column) }));

  return {
    id: 'edge',
    name: 'Edge',
    rowCount: maxRow,
    columnCount: maxCol,
    rows,
    ...(arrayFormulas.length ? { arrayFormulas } : {})
  };
}

describe('Excel dynamic-array & statistical edge cases (Track B > X0)', () => {
  it('handles FILTER empty-match fallback and #CALC!, UNIQUE exactly-once, SORTBY multi-key, and negative-step SEQUENCE', async () => {
    const xlsx = await buildSingleSheetXlsx(`
      <row r="1">
        <c r="A1" t="str"><v>Beta</v></c><c r="B1"><v>20</v></c>
        <c r="D1" cm="1"><f t="array" ref="D1">_xlfn._xlws.FILTER(A1:A4,B1:B4&gt;999,"none")</f></c>
        <c r="E1" cm="1"><f t="array" ref="E1">_xlfn.UNIQUE(A1:A4,FALSE,TRUE)</f></c>
        <c r="F1" cm="1"><f t="array" ref="F1">_xlfn.SORTBY(A1:A4,B1:B4,1,A1:A4,-1)</f></c>
        <c r="G1" cm="1"><f t="array" ref="G1">_xlfn.SEQUENCE(3,1,10,-3)</f></c>
      </row>
      <row r="2">
        <c r="A2" t="str"><v>Alpha</v></c><c r="B2"><v>10</v></c>
        <c r="D2" cm="1"><f t="array" ref="D2">_xlfn._xlws.FILTER(A1:A4,B1:B4&gt;999)</f></c>
      </row>
      <row r="3"><c r="A3" t="str"><v>Beta</v></c><c r="B3"><v>30</v></c></row>
      <row r="4"><c r="A4" t="str"><v>Gamma</v></c><c r="B4"><v>10</v></c></row>
    `);
    const workbook = await loadXlsxWorkbook(xlsx);
    const sheet = workbook.sheets[0];

    const cellAt = (row: number, col: number) =>
      sheet.rows.find((r) => r.index === row)?.cells.find((c) => c.column === col)!;

    // FILTER empty match with and without if_empty
    expect(resolveCellValue(sheet, cellAt(1, 4))).toBe('none');
    expect(resolveCellValue(sheet, cellAt(2, 4))).toBe('#CALC!');

    // UNIQUE with exactly_once = TRUE -> Alpha, Gamma (Beta appears twice)
    expect(resolveCellValue(sheet, cellAt(1, 5))).toBe('Alpha');
    expect(displaySpillCell(sheet, 2, 5)?.value).toBe('Gamma');

    // SORTBY ascending by B (10, 10, 20, 30), tie-break descending by A (Gamma before Alpha)
    expect(resolveCellValue(sheet, cellAt(1, 6))).toBe('Gamma');
    expect(displaySpillCell(sheet, 2, 6)?.value).toBe('Alpha');
    expect(displaySpillCell(sheet, 3, 6)?.value).toBe('Beta');
    expect(displaySpillCell(sheet, 4, 6)?.value).toBe('Beta');

    // SEQUENCE with negative step: 10, 7, 4
    expect(resolveCellValue(sheet, cellAt(1, 7))).toBe('10');
    expect(displaySpillCell(sheet, 2, 7)?.value).toBe('7');
    expect(displaySpillCell(sheet, 3, 7)?.value).toBe('4');
  });

  it('evaluates statistical boundary conditions and domain errors cleanly', () => {
    const sheet = makeGridSheet(
      { A1: '10', A2: '20', A3: '30', A4: '40' },
      {
        C1: { formula: 'STDEV.S(A1)' },
        C2: { formula: 'STDEV.P(A1:A4)' },
        C3: { formula: 'PERCENTILE.EXC(A1:A4, 0.25)' },
        C4: { formula: 'PERCENTILE.EXC(A1:A4, 0.1)' },
        C5: { formula: 'NORM.S.DIST(0, TRUE)' },
        C6: { formula: 'NORM.S.INV(0.5)' },
        C7: { formula: 'NORM.S.INV(1)' }
      }
    );
    const cellAt = (row: number) => sheet.rows.find((r) => r.index === row)!.cells.find((c) => c.column === 3)!;

    // Single-sample STDEV.S -> #DIV/0!
    expect(resolveCellValue(sheet, cellAt(1))).toBe('#DIV/0!');
    // Population STDEV.P of [10,20,30,40] = sqrt(125)
    expect(Number(resolveCellValue(sheet, cellAt(2)))).toBeCloseTo(Math.sqrt(125), 6);
    // PERCENTILE.EXC valid k=0.25 -> 12.5; out-of-range k=0.1 (< 1/(n+1)=0.2) -> #NUM!
    expect(Number(resolveCellValue(sheet, cellAt(3)))).toBeCloseTo(12.5, 6);
    expect(resolveCellValue(sheet, cellAt(4))).toBe('#NUM!');
    // Standard normal CDF(0) = 0.5, INV(0.5) = 0, INV(1) = #NUM!
    expect(Number(resolveCellValue(sheet, cellAt(5)))).toBeCloseTo(0.5, 6);
    expect(Number(resolveCellValue(sheet, cellAt(6)))).toBeCloseTo(0, 6);
    expect(resolveCellValue(sheet, cellAt(7))).toBe('#NUM!');
  });
});

describe('Excel conditional formatting extension (x14) rules (Track B > X0)', () => {
  it('parses x14 dataBar (negative fill, axis position) and x14 iconSet and evaluates visual geometry', () => {
    const readColor = (node: unknown) => {
      if (node && typeof node === 'object' && 'rgb' in node) {
        const rgb = String((node as { rgb: string }).rgb);
        return `#${rgb.slice(-6).toLowerCase()}`;
      }
      return undefined;
    };

    const extended = createExtendedConditionalRules(readColor, false, false);
    extended.group({ sqref: 'A1:A3' })([
      {
        type: 'dataBar',
        priority: '1',
        dataBar: {
          minLength: '0',
          maxLength: '100',
          gradient: '0',
          negativeBarColorSameAsPositive: '0',
          axisPosition: 'automatic',
          cfvo: [{ type: 'autoMin' }, { type: 'autoMax' }],
          fillColor: { rgb: 'FF2563EB' },
          negativeFillColor: { rgb: 'FFDC2626' },
          axisColor: { rgb: 'FF111827' }
        }
      },
      {
        type: 'iconSet',
        priority: '2',
        iconSet: {
          iconSet: '3Arrows',
          reverse: '1',
          cfvo: [
            { type: 'percent', f: '0' },
            { type: 'percent', f: '33' },
            { type: 'percent', f: '67' }
          ]
        }
      }
    ]);

    const rules = [...(extended.finish().rules ?? [])];
    expect(rules).toHaveLength(2);
    const sheet: ParsedSheet = {
      id: 'cf-x14',
      name: 'CFX14',
      rowCount: 3,
      columnCount: 1,
      rows: [
        { index: 1, cells: [{ ref: 'A1', row: 1, column: 1, value: '-50' }] },
        { index: 2, cells: [{ ref: 'A2', row: 2, column: 1, value: '0' }] },
        { index: 3, cells: [{ ref: 'A3', row: 3, column: 1, value: '100' }] }
      ],
      conditionalRules: rules
    };

    const windowEval = conditionalFormattingWindow(sheet, 1, 3, 1, 1)!;
    const negCell = windowEval(1, 1, sheet.rows[0].cells[0]);
    const posCell = windowEval(3, 1, sheet.rows[2].cells[0]);

    expect(negCell?.dataBar?.leftward).toBe(true);
    expect(negCell?.dataBar?.color).toBe('#dc2626');
    expect(negCell?.dataBar?.axis?.color).toBe('#111827');
    expect(posCell?.dataBar?.leftward).toBe(false);
    expect(posCell?.dataBar?.color).toBe('#2563eb');
    expect(negCell?.iconSet?.icon).toBeDefined();
    expect(posCell?.iconSet?.icon).toBeDefined();
  });
});

describe('Large-sheet parsing memory caps (Track B > X0)', () => {
  it('enforces previewModelCache entry byte budget on large CSV/workbook loads without leaking cache entries', async () => {
    previewModelCache.clear();
    // Generate a 12,000-row CSV payload and verify bounded streaming parse + zero cache bloat.
    const lines = ['colA,colB,colC,colD'];
    for (let i = 1; i <= 12_000; i++) {
      lines.push(`Row${i},${i * 1.5},Category${i % 10},PayloadText_${i}`);
    }
    const bytes = new TextEncoder().encode(lines.join('\n'));
    const context: PreviewLoadContext = {
      descriptor: { source: bytes, extension: 'csv', name: 'large.csv' }
    };

    const workbook = await loadPreviewWorkbook(bytes, context);
    expect(workbook.sheets).toHaveLength(1);
    expect(workbook.sheets[0].rowCount).toBe(12_001);
    // CSV streaming path must not bloat the shared previewModelCache.
    expect(previewModelCache.size).toBe(0);
    expect(previewModelCache.accountedBytes).toBeLessThanOrEqual(previewModelCache.maxEntryBytes);
  });
});
