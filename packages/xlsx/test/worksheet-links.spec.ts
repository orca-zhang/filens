import { expect, it } from 'vitest';
import { openZipArchive } from '@filens/core';
import { readXlsxWorkbook, resolveCellValue } from '../src/parser';
import { resolveFormulaLinkTarget } from '../src/cell-value';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import { formulaWorksheetLink, worksheetLinkAt, worksheetLinkDestination } from '../src/worksheet-links';
import { createWorksheetLinksWorkbook } from './fixtures/worksheet-links.mjs';

it('resolves scoped relationships, maintains range links and preserves the cached workbook model', async () => {
  const source = await createWorksheetLinksWorkbook();
  const streamed = await readXlsxWorkbook(source, undefined, {});
  const entries = await openZipArchive(source);
  const part = entries.get('xl/worksheets/sheet1.xml')!;
  part.chunks = undefined;
  const buffered = await readXlsxWorkbook(source, { descriptor: { source }, zipEntries: entries });
  expect(streamed.sheets[0].hyperlinks).toEqual(buffered.sheets[0].hyperlinks);
  expect(streamed.sheets[0].hyperlinks).toHaveLength(4);
  const clone = clonePreviewWorkbook(streamed);
  const links = clone.sheets[0].hyperlinks!;
  expect(links).toEqual(streamed.sheets[0].hyperlinks);
  expect(links[0]).not.toBe(streamed.sheets[0].hyperlinks?.[0]);
  expect(links[0]).toMatchObject({ href: 'https://example.invalid/search?q=one&b=two#chapter2',
    tooltip: 'Search & notes', display: 'Different display' });
  expect(clone.sheets[0].rows[0].cells[0].value).toBe('Existing label');
  expect(worksheetLinkAt(links, 2, 2)).toMatchObject({ location: 'Destination' });
  expect(worksheetLinkAt(links, 3, 1)).toBeUndefined();
  expect(worksheetLinkAt(links, 4, 1)).toBeUndefined();
  expect(worksheetLinkDestination(clone, 0, 'destination')).toEqual({ index: 1, row: 1048576, column: 16384 });
  expect(worksheetLinkDestination(clone, 0, "'O''Brien'!$XFD$1048576")).toEqual({ index: 1, row: 1048576, column: 16384 });
});

it('recalculates typed labels and resolves formula links with or without saved results', async () => {
  const source = await createWorksheetLinksWorkbook(true);
  const workbook = await readXlsxWorkbook(source);
  for (const { sheets: [sheet] } of [workbook, clonePreviewWorkbook(workbook)]) {
    for (const [row, label, type, link] of [
      [7, 'Open cost sheet', 'text', { href: 'https://example.invalid/cost%20sheet' }],
      [8, 'Formula jump', 'text', { location: 'Destination' }],
      [9, '42', undefined, { href: 'https://example.invalid/expense' }],
      [10, 'Saved label', 'text', { href: 'https://example.invalid/live' }],
      [11, 'Unsupported target', 'text', undefined],
      [12, 'Indexed jump', 'text', { location: '$B$3' }],
      [13, '#DIV/0!', 'error', undefined],
      [14, 'Extract', 'text', undefined],
      [15, '#N/A', 'error', undefined]
    ] as const) {
      const cell = sheet.rows.find(entry => entry.index === row)!.cells[0];
      expect(resolveCellValue(sheet, cell)).toBe(label);
      expect(cell.valueType).toBe(type);
      expect(formulaWorksheetLink(resolveFormulaLinkTarget(sheet, cell))).toEqual(link);
    }
  }
});

it('follows single-range names with worksheet scope, relative coordinates and dynamic formulas', async () => {
  const workbook = await readXlsxWorkbook(await createWorksheetLinksWorkbook(true));
  for (const model of [workbook, clonePreviewWorkbook(workbook)]) {
    const destination = (name: string) => worksheetLinkDestination(model, 0, name, { row: 19, column: 4 });
    expect(destination('wINDOw')).toEqual({ index: 0, row: 3, column: 3 });
    expect(destination('WindowAlias')).toEqual({ index: 1, row: 1048576, column: 16384 });
    expect(destination("'O''Brien'!Window")).toEqual({ index: 1, row: 1048576, column: 16383 });
    expect(destination('RemoteAlias')).toEqual({ index: 1, row: 1048576, column: 16383 });
    expect(destination('RelativeJump')).toEqual({ index: 0, row: 3, column: 5 });
    for (const name of ['ScalarDestination', 'UnionDestination', 'CircularDestination', 'Missing', 'OFFSET($A$1,1,0)']) {
      expect(destination(name)).toBeUndefined();
    }
    const offset = model.sheets[0].rows.find(row => row.index === 16)!.cells[1];
    offset.value = '0';
    expect(destination('Window')).toEqual({ index: 0, row: 2, column: 3 });
    expect(destination('WindowAlias')).toEqual({ index: 1, row: 1048575, column: 16384 });
  }
});
