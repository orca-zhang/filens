import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { createCharacterProfileRangeWorkbook, createLargeFirstWorksheetFixture, createRangeWorkbookFixture, secondWorksheetMarker, thirdWorksheetMarker, workbookAttachmentText } from '../../../packages/xlsx/test/fixtures/range-workbook.mjs';
import { createManySheetWorkbook, createWorkbookFixture } from '../../../packages/xlsx/test/fixtures/workbook.mjs';
import { createMergeBatchWorkbook } from '../../../packages/xlsx/test/fixtures/merge-batch-workbook.mjs';
import { createRepeatedConditionalWorkbook } from '../../../packages/xlsx/test/fixtures/repeated-conditional-workbook.mjs';
import { createDeferredSharedStringsWorkbook, createUnusedSharedStringsWorkbook, deferredSharedString, laterWorksheetBatch, oversizedSharedStringValue } from '../../../packages/xlsx/test/fixtures/shared-strings.mjs';
import { createLargeStyleWorkbook } from '../../../packages/xlsx/test/fixtures/styled-workbook.mjs';
import { createDeferredDifferentialWorkbook, createWideTableWorkbook } from '../../../packages/xlsx/test/fixtures/styled-table-workbook.mjs';
import { createExternalReferenceWorkbook, createSavedFormulaDependencyWorkbook, createSharedFormulaDependencyWorkbook } from '../../../packages/xlsx/test/fixtures/external-reference-workbook.mjs';
import { createPivotAreaStyleWorkbook, createPivotButtonStyleWorkbook, createPivotColumnStyleWorkbook, createPivotGroupStyleWorkbook, createPivotQueryWorkbook, createPivotSheetSelectionWorkbook,
  createPivotStyleWorkbook } from '../../../packages/xlsx/test/fixtures/pivot-query-workbook.mjs';
import { createArraySpillWorkbook } from '../../../packages/xlsx/test/fixtures/array-selection-workbook.mjs';
import { createDefinedNameWorkbook } from '../../../packages/xlsx/test/fixtures/defined-name-workbook.mjs';
import { createDeferredRichValueWorkbook, createEmptyTemplateWorkbook } from '../../../packages/xlsx/test/fixtures/worksheet-batches.mjs';
import { createCellImageWorkbook } from '../../../packages/xlsx/test/fixtures/cell-image-workbook.mjs';
import { createLargeWorksheetLinksWorkbook } from '../../../packages/xlsx/test/fixtures/worksheet-links.mjs';
import { serveZipFixture } from './zip-range-fixture';

const workbookType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const formulaResult = (page: Page) => page.locator('.xlsxv-grid tr[aria-rowindex="2"] .xlsxv-cell[aria-colindex="4"]');
const entryRangeSize = 1024 * 1024;

test('reveals the saved tab in a long XLSX tab strip and retains focus on selection', async ({ page }) => {
  const count = 512, bytes = Buffer.from(await createManySheetWorkbook(count));
  await page.addInitScript(size => {
    let reads = 0;
    const slice = Blob.prototype.slice;
    Blob.prototype.slice = function (...args: Parameters<Blob['slice']>) {
      if (this.size === size) reads++;
      return slice.apply(this, args);
    };
    Object.assign(window, { countXlsxSlices: () => reads });
  }, bytes.length);
  await page.setViewportSize({ width: 760, height: 650 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'many-tabs.xlsx', mimeType: workbookType, buffer: bytes
  });
  const tabs = page.locator('.xlsxv-sheet-tabs button');
  const first = tabs.first(), beforeLast = tabs.nth(count - 2), last = tabs.last();
  const grid = page.locator('.xlsxv-grid');
  await expect(page.locator('.wb-status')).toHaveText('Preview ready');
  const reads = await page.evaluate(() => (window as unknown as { countXlsxSlices(): number }).countXlsxSlices());
  expect(reads).toBeGreaterThan(0);
  expect(reads).toBeLessThan(40);
  await expect(tabs).toHaveCount(count);
  await expect(last).toHaveClass(/is-active/);
  await expect(last).toBeInViewport();
  await expect(grid.getByText(String(count), { exact: true })).toBeVisible();
  const originalFirst = await first.elementHandle();
  await beforeLast.focus();
  await beforeLast.press('Enter');
  await expect(beforeLast).toHaveClass(/is-active/);
  await expect(beforeLast).toBeFocused();
  await expect(grid.getByText(String(count - 1), { exact: true })).toBeVisible();
  await first.click();
  await expect(first).toHaveClass(/is-active/);
  await expect(first).toBeInViewport();
  expect(await first.evaluate((element, original) => element === original, originalFirst)).toBe(true);
});

function streamedWorksheetPayload(bytes: Buffer, sheet: number | string = 2) {
  const name = typeof sheet === 'number' ? `sheet${sheet}` : sheet;
  return streamedZipPayload(bytes, `xl/worksheets/${name}.xml`);
}

function streamedZipPayload(bytes: Buffer, path: string, minimumSize = 2 * entryRangeSize) {
  let name = bytes.indexOf(path);
  while (name >= 0 && (name < 30 || bytes.readUInt32LE(name - 30) !== 0x04034b50)) {
    name = bytes.indexOf(path, name + 1);
  }
  expect(name).toBeGreaterThanOrEqual(30);
  const header = name - 30;
  const start = header + 30 + bytes.readUInt16LE(header + 26) + bytes.readUInt16LE(header + 28);
  const size = bytes.readUInt32LE(header + 18);
  expect(size).toBeGreaterThan(minimumSize);
  return { start, size };
}

test('loads XLSX cell images at the viewport and cancels an offscreen payload', async ({ page }) => {
  const bytes = Buffer.from(await createCellImageWorkbook({ ranged: true }));
  const { start } = streamedZipPayload(bytes, 'xl/media/blue.png');
  const server = await serveZipFixture(bytes, 'xlsx');
  const marker = start + entryRangeSize;
  const farReads = () => server.requests.filter(request => request.begin <= marker && request.end > marker);
  server.pause(marker);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    const grid = page.locator('.xlsxv-grid');
    const near = grid.locator('[data-xlsx-cell-image="xl/media/red.png"] img');
    await expect(near).toHaveCount(2);
    await expect(near.first()).toBeVisible();
    await expect(near.first()).toHaveAttribute('alt', 'Red & warm');
    await expect(near.nth(1)).toHaveAttribute('alt', '');
    const original = (await near.first().getAttribute('src'))!;
    await expect(near.nth(1)).toHaveAttribute('src', original);
    expect(await near.first().evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(31);
    expect(farReads()).toHaveLength(0);

    const end = () => grid.evaluate(element => { element.scrollLeft = element.scrollWidth; element.scrollTop = element.scrollHeight; });
    await end();
    const far = grid.locator('[data-xlsx-cell-image="xl/media/blue.png"] img');
    await expect(far).toHaveCount(1);
    await expect.poll(() => farReads()[0]?.sent).toBe(0);
    await expect.poll(() => page.evaluate(async url => (await fetch(url).catch(() => null)) === null, original)).toBe(true);
    await grid.evaluate(element => { element.scrollLeft = 0; element.scrollTop = 0; });
    await expect.poll(() => farReads()[0]?.cancelled).toBe(true);
    await expect(near.first()).toBeVisible();
    server.resume();
    await end();
    await expect(far).toBeVisible();
    await expect(far).toHaveAttribute('alt', 'Far blue');
    expect(await far.evaluate((image: HTMLImageElement) => image.naturalHeight)).toBe(19);
    expect(farReads()).toHaveLength(2);
  } finally { await server.close(); }
});

for (const [table, replace] of [[false, false], [false, true], [true, false], [true, true]]) test(
  `handles a pending XLSX PivotTable ${table ? 'table' : 'cache'} definition during ${replace ? 'replacement' : 'formula loading'}`, async ({ page }) => {
  const bytes = Buffer.from(await createPivotQueryWorkbook({ ranged: true, groupedItems: table ? 0 : 70_000, pivotRows: table ? 70_000 : 0 }));
  const { start } = streamedZipPayload(bytes, table ? 'xl/pivotTables/pivotTable2.xml' : 'xl/pivotCache/pivotCacheDefinition1.xml');
  const records = streamedZipPayload(bytes, 'xl/pivotCache/pivotCacheRecords1.xml', 0);
  const server = await serveZipFixture(bytes, 'xlsx');
  const pending = () => server.requests.find(request => request.begin === start + entryRangeSize);
  server.pause(start + entryRangeSize);
  try {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const at = (column: number) => page.locator(`.xlsxv-grid tr[aria-rowindex="2"] td[aria-colindex="${column + 1}"]`);
    const formula = at(1);
    await expect(at(11)).toHaveText('997');
    await expect(formula).toHaveAttribute('aria-busy', 'true');
    await expect.poll(() => pending()?.sent).toBe(0);
    if (replace) {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => pending()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
    } else {
      server.resume();
      await expect(formula).toHaveText('63');
      await expect(at(2)).toHaveText('33');
      await expect(at(3)).toHaveText('10');
      await expect(at(4)).toHaveText('#N/A');
      await expect(at(8)).toHaveText('5');
      if (table) await expect(at(12)).toHaveText('81');
    }
    expect(server.requests.filter(request => request.begin < records.start + records.size && request.end > records.start)).toHaveLength(0);
  } finally { await server.close(); }
});

for (const replace of [false, true]) test(`streams an XLSX wide table definition during ${replace ? 'replacement' : 'loading'}`, async ({ page }) => {
  const bytes = Buffer.from(await createWideTableWorkbook({ ranged: true, prefixed: true }));
  const { start, size } = streamedZipPayload(bytes, 'xl/tables/large.xml');
  const server = await serveZipFixture(bytes, 'xlsx');
  const held = start + entryRangeSize;
  const pending = () => server.requests.find(request => request.begin === held);
  server.pause(held);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => pending()?.sent).toBe(0);
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    await expect(at(3, 4)).toHaveText('local 12');
    await expect(at(3, 4)).toHaveCSS('background-color', 'rgb(185, 160, 221)');
    await expect(at(2, 2)).toHaveCSS('background-color', 'rgb(253, 230, 138)');
    await expect(at(8, 3)).toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    if (replace) {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => pending()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
    } else {
      await at(3, 4).evaluate(cell => { cell.tabIndex = -1; cell.focus(); });
      server.resume();
      await expect(page.locator('.wb-status')).toHaveText('Preview ready');
      await expect(at(3, 4)).toBeFocused();
      await expect(at(8, 3)).toHaveText('7.000');
      await grid.evaluate(el => { el.scrollLeft = el.scrollWidth; el.scrollTop = el.scrollHeight; });
      const cell = grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]');
      await expect(cell).toHaveText('4.500');
      await expect(cell).toHaveCSS('background-color', 'rgb(233, 213, 255)');
      const tableReads = server.requests.filter(request => request.begin >= start && request.end <= start + size);
      expect(tableReads.map(request => request.sent).reduce((sum, value) => sum + value, 0)).toBe(size);
    }
  } finally { await server.close(); }
});

for (const replace of [false, true]) test(`streams XLSX dynamic array metadata during ${replace ? 'replacement' : 'loading'}`, async ({ page }) => {
  const bytes = Buffer.from(await createArraySpillWorkbook({ dynamicMetadata: 24000, prefixedMetadata: true, storedMetadata: true }));
  const { start, size } = streamedZipPayload(bytes, 'xl/metadata/arrays.xml');
  const server = await serveZipFixture(bytes, 'xlsx');
  const held = start + entryRangeSize;
  const pending = () => server.requests.find(request => request.begin === held);
  server.pause(held);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => pending()?.sent).toBe(0);
    if (replace) {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => pending()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
    } else {
      server.resume();
      await expect(page.locator('.wb-status')).toHaveText('Preview ready');
      const grid = page.locator('.xlsxv-grid');
      const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
      await expect(cell(2, 5)).toHaveText('42');
      await page.getByRole('button', { name: 'Large Spill', exact: true }).click();
      await expect(cell(1, 1)).toHaveText('35');
      await grid.evaluate(el => { el.scrollTop = el.scrollHeight; el.scrollLeft = el.scrollWidth; });
      await expect(cell(1048576, 16384)).toHaveText('14');
      const reads = server.requests.filter(request => request.begin >= start && request.end <= start + size);
      expect(reads.reduce((sum, request) => sum + request.sent, 0)).toBe(size);
    }
  } finally { await server.close(); }
});

for (const anchor of ['direct', 'dynamic'] as const) test(`selects remote XLSX PivotTable sheets for a ${anchor} anchor`, async ({ page }) => {
  const bytes = Buffer.from(await createPivotSheetSelectionWorkbook({ anchor, archiveItems: 110_000 }));
  const table = streamedZipPayload(bytes, 'xl/pivotTables/pivotTable3.xml');
  const cache = streamedZipPayload(bytes, 'xl/pivotCache/pivotCacheDefinition2.xml');
  const server = await serveZipFixture(bytes, 'xlsx');
  const reads = ({ start, size }: typeof table) => server.requests.filter(request => request.begin < start + size && request.end > start);
  const held = table.start + entryRangeSize;
  server.pause(held);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const grid = page.locator('.xlsxv-grid tr[aria-rowindex="2"]');
    const formula = grid.locator('[aria-colindex="2"]');
    await expect(grid.locator('[aria-colindex="3"]')).toHaveText('997');
    if (anchor === 'dynamic') {
      await expect(formula).toHaveAttribute('aria-busy', 'true');
      await expect.poll(() => reads(table).find(request => request.begin === held)?.sent).toBe(0);
      server.resume();
      await expect(formula).toHaveText('83');
      expect(reads(cache).length).toBeGreaterThan(0);
    } else {
      await expect(formula).toHaveText('63');
      await expect(page.locator('.wb-status')).toHaveText('Preview ready');
      expect(reads(table)).toHaveLength(0);
      expect(reads(cache)).toHaveLength(0);
    }
  } finally { await server.close(); }
});

test('reads only the location block of a disjoint XLSX PivotTable on the same sheet', async ({ page }) => {
  const bytes = Buffer.from(await createPivotSheetSelectionWorkbook({ sameSheet: true, archiveItems: 110_000 }));
  const table = streamedZipPayload(bytes, 'xl/pivotTables/pivotTable3.xml');
  const cache = streamedZipPayload(bytes, 'xl/pivotCache/pivotCacheDefinition2.xml');
  const server = await serveZipFixture(bytes, 'xlsx');
  const reads = ({ start, size }: typeof table) => server.requests.filter(request => request.begin < start + size && request.end > start);
  server.pause(table.start + entryRangeSize);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const row = page.locator('.xlsxv-grid tr[aria-rowindex="2"]');
    for (const [index, value] of ['63', '997', '60', '#REF!'].entries()) {
      await expect(row.locator(`[aria-colindex="${index + 2}"]`)).toHaveText(value);
    }
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    expect(reads(table)).toMatchObject([{ begin: table.start, end: table.start + entryRangeSize, sent: entryRangeSize }]);
    expect(reads(cache)).toHaveLength(0);
  } finally { await server.close(); }
});

test('loads only the selected worksheet’s PivotTable styles and retries a cancelled definition', async ({ page }) => {
  const pivotRows = 70_000;
  const bytes = Buffer.from(await createPivotStyleWorkbook(pivotRows));
  const table = streamedZipPayload(bytes, 'xl/pivotTables/pivotTable2.xml');
  const cache = streamedZipPayload(bytes, 'xl/pivotCache/pivotCacheDefinition1.xml');
  const server = await serveZipFixture(bytes, 'xlsx');
  const reads = ({ start, size }: typeof table) => server.requests.filter(request => request.begin < start + size && request.end > start);
  const marker = table.start + entryRangeSize;
  server.pause(marker);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    expect(reads(table)).toHaveLength(0);
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    const pivot = page.getByRole('button', { name: 'Saved Pivot', exact: true });
    await pivot.click();
    await expect(at(13, 2)).toHaveText('20');
    await expect.poll(() => reads(table).find(request => request.begin === marker)?.sent).toBe(0);
    await page.getByRole('button', { name: 'Report', exact: true }).click();
    await expect.poll(() => reads(table).find(request => request.begin === marker)?.cancelled).toBe(true);

    server.resume();
    await pivot.click();
    await expect(at(9, 1)).toHaveText('Channel');
    await expect(at(9, 1)).toHaveCSS('background-color', 'rgb(254, 228, 195)');
    await expect(at(10, 5)).toHaveCSS('background-color', 'rgb(215, 195, 243)');
    await expect(at(9, 7)).toHaveText('Store');
    await expect(at(9, 7)).toHaveCSS('background-color', 'rgb(254, 228, 195)');
    for (const [row, column] of [[9, 3], [10, 7], [11, 1]]) {
      await expect(at(row, column)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    await expect(at(12, 2)).toHaveCSS('background-color', 'rgb(52, 95, 163)');
    await expect(at(13, 2)).toHaveCSS('background-color', 'rgb(224, 242, 254)');
    await expect(at(14, 2)).toHaveCSS('background-color', 'rgb(224, 242, 254)');
    await grid.evaluate(node => { node.scrollTop = node.scrollHeight; });
    const total = at(15 + pivotRows, 2);
    await expect(total).toHaveText('60');
    await expect(total).toHaveCSS('background-color', 'rgb(154, 212, 183)');
    expect(reads(cache)).toHaveLength(0);
  } finally { await server.close(); }
});

test('renders vertically wrapped XLSX PivotTable report filters with saved and built-in styles', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'report-filters.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createPivotStyleWorkbook(0, false))
  });
  await page.getByRole('button', { name: 'Saved Pivot', exact: true }).click();
  const at = (row: number, column: number) =>
    page.locator(`.xlsxv-grid tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(at(1, 1)).toHaveText('Channel');
  await expect(at(1, 2)).toHaveText('Web');
  await expect(at(1, 2)).toHaveCSS('background-color', 'rgb(220, 230, 242)');
  await expect(at(10, 1)).toHaveText('Region');
  await expect(at(10, 1)).toHaveCSS('background-color', 'rgb(254, 228, 195)');
  await expect(at(10, 2)).toHaveCSS('background-color', 'rgb(184, 237, 180)');
  await expect(at(9, 4)).toHaveText('Store');
  await expect(at(9, 4)).toHaveCSS('background-color', 'rgb(224, 242, 254)');
  await expect(at(9, 8)).toHaveCSS('background-color', 'rgb(215, 195, 243)');
  for (const [row, column] of [[9, 3], [10, 8], [11, 2]]) {
    await expect(at(row, column)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }
});

for (const pivotRows of [0, 70_000]) test(`renders saved PivotTable group rows (${pivotRows} extra rows)`, async ({ page }) => {
  const bytes = Buffer.from(await createPivotGroupStyleWorkbook(pivotRows));
  const server = await serveZipFixture(bytes, 'xlsx');
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Saved Pivot', exact: true }).click();
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    for (const [index, text, fill] of [[13, 'North', 'rgb(254, 228, 195)'], [14, 'Retail', 'rgb(215, 195, 243)'],
      [15, 'Spring', 'rgb(52, 95, 163)'], [16, 'Web', 'rgba(0, 0, 0, 0)']] as const) {
      await expect(at(index, 1)).toHaveText(text);
      await expect(at(index, 2)).toHaveCSS('background-color', fill);
    }
    if (pivotRows) await grid.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await expect(at(17 + pivotRows, 1)).toHaveText('');
    await expect(at(17 + pivotRows, 2)).toHaveCSS('background-color', 'rgb(224, 242, 254)');
    await expect(at(18 + pivotRows, 2)).toHaveCSS('background-color', 'rgb(254, 228, 195)');
    await expect(at(19 + pivotRows, 2)).toHaveText('42');
    await expect(at(19 + pivotRows, 2)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(at(20 + pivotRows, 1)).toHaveText('South Total');
    await expect(at(20 + pivotRows, 2)).toHaveCSS('background-color', 'rgb(154, 212, 183)');
    await expect(at(21 + pivotRows, 1)).toHaveText('Grand Total');
  } finally { await server.close(); }
});

for (const pivotRows of [0, 70_000]) test(`renders XLSX PivotTable column subheadings (${pivotRows} extra rows)`, async ({ page }) => {
  const bytes = Buffer.from(await createPivotColumnStyleWorkbook(pivotRows));
  const server = await serveZipFixture(bytes, 'xlsx');
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Saved Pivot', exact: true }).click();
    const grid = page.locator('.xlsxv-grid');
    const cell = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    const header = 'rgb(52, 95, 163)', outer = 'rgb(254, 228, 195)', even = 'rgb(215, 195, 243)', odd = 'rgb(224, 242, 254)';
    for (const [row, column, text, fill] of [
      [12, 2, 'Month', header], [13, 1, '', header], [13, 2, 'North', outer], [13, 3, '', outer], [13, 4, '', outer],
      [13, 5, 'Grand Total', header], [14, 2, 'Sum', header], [15, 2, 'Web', even], [15, 3, '', 'rgb(154, 212, 183)'],
      [16, 2, 'Retail', odd], [17, 2, 'Products', 'rgb(184, 237, 180)'], [17, 3, '', even], [18, 2, 'Apples', odd], [19, 2, '42', 'rgba(0, 0, 0, 0)']
    ] as const) {
      await expect(cell(row, column)).toHaveText(text);
      await expect(cell(row, column)).toHaveCSS('background-color', fill);
    }
    await expect(cell(4, 2)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    if (pivotRows) {
      const cache = streamedZipPayload(bytes, 'xl/pivotCache/pivotCacheDefinition1.xml');
      expect(server.requests.some(request => request.begin < cache.start + cache.size && request.end > cache.start)).toBe(false);
    }
  } finally { await server.close(); }
});

for (const mode of ['view', 'cache', 'position'] as const) for (const pivotRows of [0, 70_000]) {
  test(`applies saved PivotTable area formats (${pivotRows} extra rows, ${mode} indexes)`, async ({ page }) => {
    const bytes = Buffer.from(await createPivotAreaStyleWorkbook(pivotRows, mode));
    const server = await serveZipFixture(bytes, 'xlsx');
    try {
      await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
      await page.getByRole('button', { name: 'Saved Pivot', exact: true }).click();
      const grid = page.locator('.xlsxv-grid');
      const cell = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      await expect(cell(6, 3)).toHaveCSS('background-color', 'rgb(254, 228, 195)');
      await expect(cell(6, 2)).not.toHaveCSS('background-color', 'rgb(254, 228, 195)');
      await expect(cell(5, 3)).toHaveCSS('background-color', 'rgb(224, 242, 254)');
      await expect(cell(3, 4)).not.toHaveCSS('background-color', 'rgb(154, 212, 183)');
      await expect(cell(4, 4)).toHaveCSS('background-color', 'rgb(154, 212, 183)');
      await expect(cell(5, 4)).toHaveCSS('background-color', 'rgb(224, 242, 254)');
      await expect(cell(6, 4)).toHaveCSS('background-color', 'rgb(215, 195, 243)');
      await expect(cell(7, 2)).toHaveCSS('background-color', 'rgb(52, 95, 163)');
      await expect(cell(7, 4)).toHaveCSS('background-color', 'rgb(224, 242, 254)');
      await expect(cell(8, 4)).toHaveCSS('background-color', 'rgb(215, 195, 243)');
      await expect(cell(12, 1)).toHaveCSS('background-color', 'rgb(52, 95, 163)');
      await expect(cell(13, 2)).toHaveText('20');
      await expect(cell(13, 2)).toHaveCSS('background-color', 'rgb(224, 242, 254)');
      await expect(cell(13, 3)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(cell(14, 3)).toHaveCSS('background-color', 'rgb(184, 237, 180)');
      if (pivotRows) {
        if (mode === 'position') await expect(cell(15, 3)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        if (mode !== 'view') await expect(cell(16, 3)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        const cache = streamedZipPayload(bytes, 'xl/pivotCache/pivotCacheDefinition1.xml');
        await grid.evaluate(node => { node.scrollTop = node.scrollHeight; });
        await expect(cell(14 + pivotRows, 3)).toHaveText('81');
        await expect(cell(14 + pivotRows, 3)).toHaveCSS('background-color', 'rgb(215, 195, 243)');
        await expect(cell(14 + pivotRows, 2)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        expect(server.requests.some(request => request.begin < cache.start + cache.size && request.end > cache.start)).toBe(false);
      }
      await expect(cell(15 + pivotRows, 1)).toHaveCSS('background-color', 'rgb(254, 228, 195)');
      await expect(cell(15 + pivotRows, 2)).toHaveCSS('background-color', 'rgb(154, 212, 183)');
      await expect(cell(15 + pivotRows, 3)).toHaveCSS('background-color', 'rgb(52, 95, 163)');
    } finally { await server.close(); }
  });
}

for (const pivotRows of [0, 70_000]) test(`styles saved PivotTable field buttons (${pivotRows} extra rows)`, async ({ page }) => {
  const server = await serveZipFixture(Buffer.from(await createPivotButtonStyleWorkbook(pivotRows)), 'xlsx');
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Saved Pivot', exact: true }).click();
    const cell = (row: number, col: number) => page.locator(`.xlsxv-grid tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    await expect(cell(1, 1)).toHaveText('Channel');
    await expect(cell(1, 1)).toHaveCSS('background-color', 'rgb(52, 95, 163)');
    await expect(cell(1, 2)).toHaveCSS('background-color', 'rgb(220, 230, 242)');
    await expect(cell(3, 2)).toHaveCSS('background-color', 'rgb(215, 195, 243)');
    await expect(cell(4, 1)).toHaveCSS('background-color', 'rgb(254, 228, 195)');
    await expect(cell(4, 2)).toHaveCSS('background-color', 'rgb(220, 230, 242)');
    if (pivotRows) {
      await expect(cell(9, 7)).toHaveText('Year');
      await expect(cell(9, 7)).toHaveCSS('background-color', 'rgb(52, 95, 163)');
      await expect(cell(9, 8)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(cell(12, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(cell(12, 2)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    } else {
      await expect(cell(10, 4)).toHaveText('Year');
      await expect(cell(10, 4)).toHaveCSS('background-color', 'rgb(52, 95, 163)');
      await expect(cell(9, 4)).toHaveCSS('background-color', 'rgb(224, 242, 254)');
      await expect(cell(12, 1)).toHaveCSS('background-color', 'rgb(254, 228, 195)');
      await expect(cell(12, 2)).toHaveCSS('background-color', 'rgb(154, 212, 183)');
    }
  } finally { await server.close(); }
});

test('styles saved PivotTable field buttons in the classic layout', async ({ page }) => {
  const server = await serveZipFixture(Buffer.from(await createPivotButtonStyleWorkbook(0, true)), 'xlsx');
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await page.getByRole('button', { name: 'Saved Pivot', exact: true }).click();
    const cell = (row: number, col: number) => page.locator(`.xlsxv-grid tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    for (const [row, column, caption, fill] of [
      [1, 1, 'Channel', 'rgb(52, 95, 163)'], [3, 1, 'Sum of Sales', 'rgb(254, 228, 195)'],
      [3, 3, 'Month', 'rgb(215, 195, 243)'], [4, 1, 'Region', 'rgb(254, 228, 195)'],
      [4, 2, 'Product', 'rgb(154, 212, 183)']
    ] as const) {
      await expect(cell(row, column)).toHaveText(caption);
      await expect(cell(row, column)).toHaveCSS('background-color', fill);
    }
    await expect(cell(4, 3)).toHaveText('January');
    await expect(cell(4, 3)).not.toHaveCSS('background-color', 'rgb(215, 195, 243)');
    await expect(cell(5, 3)).toHaveText('10');
  } finally { await server.close(); }
});

for (const scenario of ['unused', 'calculate', 'replace'] as const) test(`defers XLSX application properties (${scenario})`, async ({ page }) => {
  const bytes = Buffer.from(await createCharacterProfileRangeWorkbook(scenario !== 'unused'));
  const { start, size } = streamedZipPayload(bytes, 'docProps/app.xml', 0);
  const server = await serveZipFixture(bytes, 'xlsx');
  const reads = () => server.requests.filter(request => request.begin < start + size && request.end > start);
  server.pause(start);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const status = page.locator('.wb-status');
    await expect(page.locator('.xlsxv-grid').getByText('First 1', { exact: true })).toBeVisible();
    if (scenario === 'unused') {
      await expect(status).toHaveText('Preview ready');
      await expect(formulaResult(page)).toHaveText('21');
      expect(reads()).toHaveLength(0);
    } else {
      await expect.poll(() => reads()[0]?.sent).toBe(0);
      await expect(formulaResult(page)).toHaveAttribute('aria-busy', 'true');
      if (scenario === 'replace') {
        await page.getByLabel('Import files', { exact: true }).setInputFiles({
          name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
        });
        await expect.poll(() => reads()[0]?.cancelled).toBe(true);
        await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      } else {
        server.resume();
        await expect(status).toHaveText('Preview ready');
        await expect(formulaResult(page)).toHaveText('Ä');
        expect(reads().reduce((sum, range) => sum + range.sent, 0)).toBe(size);
      }
    }
  } finally { await server.close(); }
});

for (const replace of [false, true]) test(replace ? 'cancels a held XLSX defined name range on replacement'
  : 'streams the XLSX workbook manifest and calculates names at the end of its list', async ({ page }) => {
  const bytes = Buffer.from(await createDefinedNameWorkbook({ bulk: 30_000, prefixed: true, stored: true }));
  const { start, size } = streamedZipPayload(bytes, 'xl/workbook.xml');
  const server = await serveZipFixture(bytes, 'xlsx');
  const ranges = () => server.requests.filter(request => request.begin >= start && request.end <= start + size);
  const waiting = () => ranges().find(request => request.begin === start + entryRangeSize);
  server.pause(start + entryRangeSize);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => waiting()?.sent).toBe(0);
    expect(ranges().map(read => read.begin)).toEqual([start, start + entryRangeSize]);
    if (replace) {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => waiting()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      expect(ranges().map(read => read.begin)).toEqual([start, start + entryRangeSize]);
      return;
    }
    server.resume();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    const grid = page.locator('.xlsxv-grid');
    const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    for (const [column, value] of ['37', '11', '東京 & 🧭', '=BatchDup'].entries()) await expect(cell(7, column + 1)).toHaveText(value);
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    await expect(cell(1048576, 16384)).toHaveText('104.50');
    expect(ranges().reduce((total, range) => total + range.sent, 0)).toBe(size);
  } finally { await server.close(); }
});

for (const scenario of ['unused', 'restore', 'replace'] as const) test(`defers XLSX rich-value ranges until a saved error needs them (${scenario})`, async ({ page }) => {
  const bytes = Buffer.from(await createDeferredRichValueWorkbook({ withErrors: scenario !== 'unused', storedValues: true }));
  const { start, size } = streamedZipPayload(bytes, 'xl/custom/error-values.xml');
  const server = await serveZipFixture(bytes, 'xlsx');
  const held = start + entryRangeSize;
  const reads = () => server.requests.filter(request => request.begin < start + size && request.end > start);
  server.pause(scenario === 'unused' ? start : held);
  const grid = page.locator('.xlsxv-grid'), status = page.locator('.wb-status');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const scrollToEnd = () => grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    if (scenario === 'unused') {
      await expect(status).toHaveText('Preview ready');
      await expect(cell(2, 1)).toHaveText('18');
      await scrollToEnd();
      await expect(cell(1048576, 16384)).toHaveText('35');
      expect(reads()).toEqual([]);
      return;
    }
    const waiting = () => reads().find(request => request.begin === held);
    await expect.poll(() => waiting()?.sent).toBe(0);
    await expect(status).toHaveText('Opening file…');
    await expect(cell(1, 1)).toHaveText('17');
    const errorTab = page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Errors' });
    await expect(errorTab).toHaveCount(0);
    if (scenario === 'replace') {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => waiting()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      expect(reads().map(read => read.begin)).toEqual([start, held]);
      return;
    }
    server.resume();
    await expect(status).toHaveText('Preview ready');
    await expect(cell(2, 1)).toHaveText('18');
    await errorTab.click();
    await expect(cell(1, 1)).toHaveText('#CALC!');
    await expect(cell(1, 2)).toHaveText('42');
    await scrollToEnd();
    await expect(cell(1048576, 16384)).toHaveText('#CONNECT!');
    expect(reads().reduce((total, read) => total + read.sent, 0)).toBe(size);
  } finally { await server.close(); }
});

for (const replace of [false, true]) test(replace ? 'cancels a held empty XLSX template metadata range on replacement'
  : 'streams an empty XLSX template to the final merge in one pass', async ({ page }) => {
  const bytes = Buffer.from(await createEmptyTemplateWorkbook({ stored: true, prefixed: replace }));
  const { start, size } = streamedWorksheetPayload(bytes, 'template');
  const shared = streamedZipPayload(bytes, 'xl/sharedStrings.xml', 0);
  const held = start + entryRangeSize, server = await serveZipFixture(bytes, 'xlsx');
  const reads = () => server.requests.filter(request => request.begin >= start && request.end <= start + size);
  server.pause(held);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const waiting = () => reads().find(request => request.begin === held);
    await expect.poll(() => waiting()?.sent).toBe(0);
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    if (replace) {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => waiting()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      expect(reads().map(read => read.begin)).toEqual([start, held]);
    } else {
      server.resume();
      await expect(page.locator('.wb-status')).toHaveText('Preview ready');
      const grid = page.locator('.xlsxv-grid');
      const first = grid.locator('tr[aria-rowindex="2"] td[aria-colindex="2"]');
      await expect(first).toHaveAttribute('colspan', '2');
      await expect(first).toHaveText('');
      await expect(first).toHaveCSS('background-color', 'rgb(220, 252, 231)');
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
      const last = grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16383"]');
      await expect(last).toBeInViewport();
      await expect(last).toHaveAttribute('colspan', '3');
      await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
      const blocks = Array.from({ length: Math.ceil(size / entryRangeSize) }, (_, index) => start + index * entryRangeSize);
      expect(reads().map(read => read.begin)).toEqual(blocks);
      expect(reads().reduce((total, read) => total + read.sent, 0)).toBe(size);
    }
    expect(server.requests.filter(read => read.begin === shared.start && read.end === shared.start + shared.size)).toEqual([]);
  } finally { await server.close(); }
});

for (const replace of [false, true]) test(replace ? 'cancels a held XLSX relationship range on replacement'
  : 'streams a large XLSX relationship part and resolves its trailing table and hyperlink', async ({ page }) => {
  const bytes = Buffer.from(await createLargeWorksheetLinksWorkbook({ prefixed: replace }));
  const { start, size } = streamedZipPayload(bytes, 'xl/worksheets/_rels/sheet1.xml.rels');
  const held = start + entryRangeSize, server = await serveZipFixture(bytes, 'xlsx');
  const reads = () => server.requests.filter(read => read.begin < start + size && read.end > start);
  const waiting = () => reads().find(read => read.begin === held);
  server.pause(held);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => waiting()?.sent).toBe(0);
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    if (replace) {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => waiting()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      expect(reads().map(read => read.begin)).toEqual([start, held]);
    } else {
      server.resume();
      await expect(page.locator('.wb-status')).toHaveText('Preview ready');
      const grid = page.locator('.xlsxv-grid');
      await expect(grid.getByRole('link', { name: 'Existing label' })).toHaveAttribute('href', 'https://example.invalid/search?q=one&b=two#chapter2');
      await expect(grid.getByRole('link', { name: '7', exact: true })).toHaveAttribute('href', 'https://example.invalid/%E6%9D%B1%E4%BA%AC?q=1&r=2');
      expect(reads().map(read => read.begin)).toEqual([start, held, held + entryRangeSize]);
      expect(reads().reduce((total, read) => total + read.sent, 0)).toBe(size);
    }
  } finally { await server.close(); }
});

test('skips a large external cache when the XLSX preview references only a different workbook', async ({ page }) => {
  const summaryXml = '<worksheet><sheetFormatPr defaultColWidth="24"/><sheetData><row r="1">'
    + '<c r="A1"><f>SavedLabel</f></c><c r="B1"><f>"[1]Data!A1"</f></c>'
    + '</row></sheetData></worksheet>';
  const bytes = Buffer.from(await createExternalReferenceWorkbook({ cacheRows: 6500, storedCache: true, summaryXml }));
  const { start, size } = streamedZipPayload(bytes, 'xl/externalLinks/data.xml');
  const server = await serveZipFixture(bytes, 'xlsx');
  server.pause(start);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    const row = page.locator('.xlsxv-grid tr[aria-rowindex="2"]');
    await expect(row.locator('td[aria-colindex="2"]')).toHaveText('Saved & 中');
    await expect(row.locator('td[aria-colindex="3"]')).toHaveText('[1]Data!A1');
    expect(server.requests.filter(read => read.begin < start + size && read.end > start)).toEqual([]);
  } finally { await server.close(); }
});

for (const streamedWorksheet of [false, true]) test(`skips dependencies used only by saved scalar formulas (streamed: ${streamedWorksheet})`, async ({ page }) => {
  const bytes = Buffer.from(await createSavedFormulaDependencyWorkbook({ streamedWorksheet }));
  const { start, size } = streamedZipPayload(bytes, 'xl/externalLinks/data.xml');
  const server = await serveZipFixture(bytes, 'xlsx');
  server.pause(start);
  const regexRequests: string[] = [];
  page.on('request', request => { if (request.url().includes('pcre2.wasm')) regexRequests.push(request.url()); });
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    const grid = page.locator('.xlsxv-grid');
    const first = grid.locator('tr[aria-rowindex="2"]');
    for (const [index, value] of ['87', 'Saved text', '88', 'Saved & 中'].entries()) {
      await expect(first.locator(`td[aria-colindex="${index + 2}"]`)).toHaveText(value);
    }
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]');
    await expect(last).toHaveText('901');
    await expect(last).toBeInViewport();
    expect(server.requests.filter(read => read.begin < start + size && read.end > start)).toEqual([]);
    expect(regexRequests).toEqual([]);
  } finally { await server.close(); }
});

for (const [streamedWorksheet, uncachedFollower] of [[false, false], [true, false], [false, true], [true, true]]) {
  test(`loads XLSX shared formula dependencies on demand (streamed: ${streamedWorksheet}, missing follower: ${uncachedFollower})`, async ({ page }) => {
    const bytes = Buffer.from(await createSharedFormulaDependencyWorkbook({ streamedWorksheet, uncachedFollower }));
    const { start, size } = streamedZipPayload(bytes, 'xl/externalLinks/data.xml');
    const server = await serveZipFixture(bytes, 'xlsx');
    server.pause(start);
    const cacheReads = () => server.requests.filter(read => read.begin < start + size && read.end > start);
    const regexRequests: string[] = [];
    page.on('request', request => { if (request.url().includes('pcre2.wasm')) regexRequests.push(request.url()); });
    try {
      await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
      const status = page.locator('.wb-status'), grid = page.locator('.xlsxv-grid');
      const anchor = grid.locator('tr[aria-rowindex="2"] td[aria-colindex="2"]');
      if (uncachedFollower) {
        await expect.poll(() => cacheReads()[0]?.sent).toBe(0);
        await expect(status).toHaveText('Opening file…');
        await expect(anchor).toHaveText('87');
        server.resume();
      }
      await expect(status).toHaveText('Preview ready');
      await expect(anchor).toHaveText('87');
      await expect(grid.locator('tr[aria-rowindex="2"] td[aria-colindex="3"]')).toHaveText('Saved text');
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
      const last = grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]');
      await expect(last).toHaveText(uncachedFollower ? '1048579' : '902');
      await expect(last).toBeInViewport();
      const reads = cacheReads();
      expect(reads.length > 0).toBe(uncachedFollower);
      expect(reads.reduce((total, read) => total + read.sent, 0)).toBe(uncachedFollower ? size : 0);
      expect(regexRequests).toEqual([]);
    } finally { await server.close(); }
  });
}

for (const singleSheet of [false, true]) for (const replace of [false, true]) test((replace ? 'cancels a held XLSX external cache range on replacement'
  : 'reads XLSX external caches in batches and recalculates dependent cells') + ` (single sheet=${singleSheet})`, async ({ page }) => {
  const cacheRows = 6500;
  const bytes = Buffer.from(await createExternalReferenceWorkbook({ cacheRows, storedCache: true, singleSheet, mixedCacheRows: true }));
  const { start, size } = streamedZipPayload(bytes, 'xl/externalLinks/data.xml');
  const pendingOffset = start + entryRangeSize;
  const server = await serveZipFixture(bytes, 'xlsx');
  const waiting = () => server.requests.find(request => request.begin === pendingOffset);
  const externalRequests: string[] = [];
  await page.route('https://example.invalid/**', route => {
    externalRequests.push(route.request().url());
    return route.abort();
  });
  await page.addInitScript(size => {
    const decode = TextDecoder.prototype.decode;
    let wholeReads = 0;
    TextDecoder.prototype.decode = function (input, options) {
      if (input?.byteLength === size && !options?.stream) wholeReads++;
      return decode.call(this, input, options);
    };
    Object.assign(window, { countExternalCacheDecodes: () => wholeReads });
  }, size);
  server.pause(pendingOffset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => waiting()?.sent).toBe(0);
    const grid = page.locator('.xlsxv-grid');
    const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    await expect(cell(1, 7)).toHaveText('999');
    await expect(cell(6, 1)).toHaveText('…');
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    if (replace) {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => waiting()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      await expect(grid).toHaveCount(0);
    } else {
      const last = cell(1048576, 16384);
      if (singleSheet) {
        await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
        await expect(last).toHaveText('…');
        await expect(last).toBeInViewport();
      }
      server.resume();
      await expect(page.locator('.wb-status')).toHaveText('Preview ready');
      await expect(page.locator('.xlsxv-sheet-tabs button')).toHaveText(singleSheet ? ['Summary'] : ['Summary', 'Data']);
      if (singleSheet) {
        await expect(last).toHaveText('84');
        await expect(last).toBeInViewport();
        await grid.evaluate(element => { element.scrollTop = 0; element.scrollLeft = 0; });
      }
      await expect(cell(6, 1)).toHaveText(String(cacheRows * (cacheRows + 11) / 2));
      await expect(cell(6, 2)).toHaveText('東京 & 🧭');
      await expect(cell(6, 3)).toHaveText('8');
      await expect(cell(7, 1)).toHaveText('東京 & 🧭 中 &lt;');
      await expect(cell(7, 2)).toHaveText('TRUE');
      await expect(cell(7, 3)).toHaveText('#DIV/0!');
      await expect(cell(7, 4)).toHaveText('2024-02-29 14:30');
      await expect(cell(7, 5)).toHaveText('0');
      expect(server.requests.filter(request => request.begin >= start && request.end <= start + size)
        .reduce((total, request) => total + request.sent, 0)).toBe(size);
    }
    expect(await page.evaluate(() => (window as Window & { countExternalCacheDecodes(): number }).countExternalCacheDecodes())).toBe(0);
    expect(externalRequests).toEqual([]);
  } finally { await server.close(); }
});

for (const replace of [false, true]) test(replace ? 'cancels a held XLSX stylesheet range on replacement'
  : 'reads a large XLSX stylesheet in ranges and applies its trailing colors', async ({ page }) => {
  const bytes = Buffer.from(await createLargeStyleWorkbook({ prefixed: true, storedStyles: true }));
  const { start, size } = streamedZipPayload(bytes, 'xl/styles.xml', entryRangeSize);
  const end = start + size, pendingOffset = start + entryRangeSize;
  const server = await serveZipFixture(bytes, 'xlsx');
  const ranges = () => server.requests.filter(request => request.begin >= start && request.end <= end);
  const waiting = () => ranges().find(request => request.begin === pendingOffset);
  server.pause(pendingOffset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => waiting()?.sent).toBe(0);
    expect(ranges().map(({ begin, end, sent }) => [begin, end, sent])).toEqual([
      [start, pendingOffset, entryRangeSize], [pendingOffset, end, 0]
    ]);
    const grid = page.locator('.xlsxv-grid');
    if (replace) {
      await page.locator('.wb-upload input[type=file]').setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => waiting()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      await expect(grid).toHaveCount(0);
      return;
    }
    server.resume();
    const first = grid.locator('tr[aria-rowindex="2"] td[aria-colindex="2"]');
    await expect(first).toHaveText('7.000');
    await expect(first).toHaveCSS('background-color', 'rgb(34, 102, 187)');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]');
    await expect(last).toHaveText('42.0');
    await expect(last).toHaveCSS('background-color', 'rgb(193, 241, 191)');
    await expect(last).toBeInViewport();
    expect(ranges().reduce((total, request) => total + request.sent, 0)).toBe(size);
  } finally { await server.close(); }
});

for (const scenario of ['sparse', 'dense', 'replace'] as const) test(`publishes the XLSX overview while a sheet using differential styles loads (${scenario})`, async ({ page }) => {
  const dense = scenario === 'dense';
  const bytes = Buffer.from(await createDeferredDifferentialWorkbook({ stored: true, prefixed: true, dense }));
  const { start } = streamedZipPayload(bytes, 'xl/worksheets/sheet.xml', 0);
  const server = await serveZipFixture(bytes, 'xlsx');
  const pending = () => server.requests.find(request => request.begin === start);
  server.pause(start);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    const grid = page.locator('.xlsxv-grid');
    await expect(grid.getByText('Overview ready')).toBeVisible();
    await expect.poll(() => pending()?.sent).toBe(0);
    if (scenario === 'replace') {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => pending()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
    } else {
      server.resume();
      await expect(page.locator('.wb-status')).toHaveText('Preview ready');
      await page.getByRole('button', { name: 'Styled Tables', exact: true }).click();
      const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
      await expect(cell(3, 3)).toHaveText('USD 7.00');
      await expect(cell(4, 4)).toHaveCSS('background-color', 'rgb(232, 245, 233)');
      if (dense) {
        await expect(cell(20, 10)).toHaveCSS('background-color', 'rgb(16, 46, 223)');
        await expect(cell(21, 10)).toHaveCSS('background-color', 'rgb(16, 46, 222)');
      }
    }
  } finally { await server.close(); }
});

for (const replace of [false, true]) test(`overlaps XLSX manifest, relationship, stylesheet and theme reads (replace=${replace})`, async ({ page }) => {
  const bytes = Buffer.from(await createLargeStyleWorkbook({ prefixed: true, storedStyles: true, startupTheme: true }));
  const manifest = streamedZipPayload(bytes, 'xl/workbook.xml', 0);
  const relationships = streamedZipPayload(bytes, 'xl/_rels/workbook.xml.rels', 0);
  const styles = streamedZipPayload(bytes, 'xl/styles.xml', entryRangeSize);
  const theme = streamedZipPayload(bytes, 'xl/theme/startup.xml', 0);
  const styleTail = styles.start + entryRangeSize;
  const server = await serveZipFixture(bytes, 'xlsx');
  const requestAt = (offset: number) => server.requests.find(read => read.begin === offset);
  server.pause(manifest.start, styleTail);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => requestAt(manifest.start)?.sent).toBe(0);
    await expect.poll(() => requestAt(relationships.start)?.sent).toBe(relationships.size);
    await expect.poll(() => requestAt(styleTail)?.sent).toBe(0);
    await expect.poll(() => requestAt(theme.start)?.sent).toBe(theme.size);
    expect(requestAt(manifest.start)).toMatchObject({ sent: 0, cancelled: false });
    const grid = page.locator('.xlsxv-grid');
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    if (replace) {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => requestAt(manifest.start)?.cancelled).toBe(true);
      await expect.poll(() => requestAt(styleTail)?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      await expect(grid).toHaveCount(0);
      return;
    }
    server.resume();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    const first = grid.locator('tr[aria-rowindex="2"]');
    await expect(first.locator('td[aria-colindex="2"]')).toHaveText('7.000');
    await expect(first.locator('td[aria-colindex="2"]')).toHaveCSS('background-color', 'rgb(34, 102, 187)');
    await expect(first.locator('td[aria-colindex="3"]')).toHaveText('29.000');
    await expect(first.locator('td[aria-colindex="3"]')).toHaveCSS('background-color', 'rgb(54, 120, 178)');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]');
    await expect(last).toHaveText('42.0');
    await expect(last).toHaveCSS('background-color', 'rgb(193, 241, 191)');
    await expect(last).toBeInViewport();
  } finally { await server.close(); }
});

for (const replace of [false, true]) test(`prefetches the saved XLSX sheet while styles load (replace=${replace})`, async ({ page }) => {
  const bytes = Buffer.from(await createLargeStyleWorkbook({ storedStyles: true, largeActiveSheet: true }));
  const styles = streamedZipPayload(bytes, 'xl/styles.xml', entryRangeSize);
  const worksheet = streamedZipPayload(bytes, 'xl/worksheets/sheet.xml', entryRangeSize);
  const cover = streamedZipPayload(bytes, 'xl/worksheets/cover.xml', 0);
  const styleTail = styles.start + entryRangeSize, nextBlock = worksheet.start + entryRangeSize;
  const server = await serveZipFixture(bytes, 'xlsx');
  const readAt = (offset: number) => server.requests.find(read => read.begin === offset);
  server.pause(...(replace ? [styleTail, worksheet.start] : [styleTail]));
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => readAt(styleTail)?.sent).toBe(0);
    await expect.poll(() => readAt(worksheet.start)?.sent).toBe(replace ? 0 : entryRangeSize);
    expect(readAt(nextBlock)).toBeUndefined();
    expect(readAt(cover.start)).toBeUndefined();
    if (replace) {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => [readAt(styleTail)?.cancelled, readAt(worksheet.start)?.cancelled]).toEqual([true, true]);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      return;
    }
    server.resume(nextBlock);
    const grid = page.locator('.xlsxv-grid');
    const first = grid.locator('tr[aria-rowindex="2"] td[aria-colindex="2"]');
    await expect(first).toHaveText('7.000');
    await expect(first).toHaveCSS('background-color', 'rgb(34, 102, 187)');
    await expect.poll(() => readAt(nextBlock)?.sent).toBe(0);
    expect(server.requests.filter(read => read.begin === worksheet.start)).toHaveLength(1);
    server.resume();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await expect(page.locator('.xlsxv-sheet-tab.is-active')).toHaveText('Large Styles');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    await expect(grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]')).toHaveText('42.0');
  } finally { await server.close(); }
});

test('reads remote XLSX parts by ranges, evaluates cross-sheet formulas and opens attachments on demand', async ({ page }, testInfo) => {
  const bytes = await createRangeWorkbookFixture(), server = await serveZipFixture(bytes, 'xlsx');
  const marker = bytes.indexOf(workbookAttachmentText);
  expect(marker).toBeGreaterThan(0);
  const attachmentRequested = () => server.requests.some(request => request.begin <= marker && request.end > marker);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(formulaResult(page)).toHaveText('28');
    const attachments = page.locator('.filens-attachments');
    await expect(attachments).toBeVisible();
    expect(server.requests[0].range).toBe('bytes=0-0');
    expect(server.requests.slice(1).every(request => request.range && request.range !== 'bytes=0-0')).toBe(true);
    expect(attachmentRequested()).toBe(false);
    const startupBytes = server.requests.reduce((total, request) => total + request.sent, 0);
    expect(startupBytes).toBeLessThan(bytes.length / 8);
    await testInfo.attach('Workbook startup transfer', { body: JSON.stringify({ startupBytes, fileBytes: bytes.length }), contentType: 'application/json' });

    await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Second', exact: true }).click();
    await expect(page.locator('.xlsxv-grid')).toContainText(secondWorksheetMarker);
    await attachments.locator('summary').click();
    await attachments.getByRole('button', { name: 'notes.txt', exact: true }).click();
    await expect(page.locator('.filens-attachment-preview')).toContainText(workbookAttachmentText);
    expect(attachmentRequested()).toBe(true);
    expect(server.requests.every(request => request.range)).toBe(true);
    await page.getByRole('button', { name: 'Back to document', exact: true }).click();
    await expect(page.locator('.xlsxv-grid')).toContainText(secondWorksheetMarker);
  } finally { await server.close(); }
});

test('reads a large compressed worksheet in ranges and resolves its final-row dependency', async ({ page }) => {
  const bytes = await createRangeWorkbookFixture({ streamed: true }), server = await serveZipFixture(bytes, 'xlsx');
  const { start, size } = streamedWorksheetPayload(bytes);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(formulaResult(page)).toHaveText('28');
    const ranges = server.requests.filter(request => request.begin >= start && request.begin < start + size);
    expect(ranges.map(request => request.begin)).toEqual([start, start + entryRangeSize, start + 2 * entryRangeSize]);
    expect(ranges.map(request => request.sent)).toEqual([entryRangeSize, entryRangeSize, size - 2 * entryRangeSize]);
    expect(server.requests.every(request => request.range)).toBe(true);
  } finally { await server.close(); }
});

for (const [table, paddingCount] of [['streamed', undefined], ['buffered', 800]] as const) for (const local of [false, true])
  test(`completes an XLSX preview without reading its unused ${table} shared string table (local=${local})`, async ({ page }) => {
  const bytes = Buffer.from(await createUnusedSharedStringsWorkbook(paddingCount));
  const { start, size } = streamedZipPayload(bytes, 'xl/catalog-strings.xml', paddingCount === undefined ? 2 * entryRangeSize : 0);
  if (paddingCount !== undefined) expect(size).toBeLessThan(256 * 1024);
  const server = local ? undefined : await serveZipFixture(bytes, 'xlsx');
  try {
    if (server) {
      server.pause(start);
      await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    } else {
      await pauseLocalZipSlice(page, bytes, start, size, start);
      await page.goto('./?view=preview&lang=en');
      await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'inline-catalog.xlsx', mimeType: workbookType, buffer: bytes });
    }
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    const grid = page.locator('.xlsxv-grid');
    await expect(grid.getByText('Ready summary', { exact: true })).toHaveCSS('color', 'rgb(51, 102, 153)');
    await expect(grid.getByRole('cell', { name: '84', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Catalog', exact: true }).click();
    await expect(grid.getByText('Inline catalog', { exact: true })).toBeVisible();
    await expect(grid.getByRole('cell', { name: '43', exact: true })).toBeVisible();
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    await expect(grid.getByText('Final & 星', { exact: true })).toBeInViewport();
    const reads = server ? server.requests.filter(request => request.begin < start + size && request.end > start)
      : await page.evaluate(() => (window as Window & { zipSourceRanges: [number, number][] }).zipSourceRanges);
    expect(reads).toEqual([]);
  } finally { await server?.close(); }
});

for (const [table, paddingCount] of [['streamed', undefined], ['buffered', 800]] as const) for (const replace of [false, true])
  test(`shows a complete saved XLSX sheet before its unrelated ${table} shared string table (replace=${replace})`, async ({ page }) => {
  const bytes = Buffer.from(await createDeferredSharedStringsWorkbook({ summaryFirst: true, paddingCount }));
  const { start, size } = streamedZipPayload(bytes, 'xl/catalog-strings.xml', paddingCount === undefined ? 2 * entryRangeSize : 0);
  const server = await serveZipFixture(bytes, 'xlsx');
  const waiting = () => server.requests.find(request => request.begin === start && request.end === start + Math.min(size, entryRangeSize));
  server.pause(start);
  const grid = page.locator('.xlsxv-grid'), tabs = page.locator('.xlsxv-sheet-tabs button');
  const state = page.locator('.wb-status');
  const cell = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => waiting()?.sent).toBe(0);
    await expect(state).toHaveText('Opening file…');
    await expect(tabs).toHaveText(['Summary']);
    await expect(cell(1, 1)).toHaveText('42');
    await expect(cell(2, 1)).toHaveAttribute('colspan', '3');
    await expect(cell(2, 1)).toHaveText('Ready summary in two fonts');
    await expect(cell(2, 1).getByText('Ready summary', { exact: true })).toHaveCSS('color', 'rgb(51, 102, 153)');
    if (replace) {
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => waiting()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      await expect(grid).toHaveCount(0);
      return;
    }
    server.resume();
    await expect(state).toHaveText('Preview ready');
    await expect(tabs).toHaveText(['Catalog', 'Summary']);
    await expect(tabs.getByText('Summary', { exact: true })).toHaveClass(/is-active/);
    await expect(cell(1, 3)).toHaveText('84');
    await tabs.getByText('Catalog', { exact: true }).click();
    await expect(cell(1, 1)).toHaveText('First & 中');
  } finally { await server.close(); }
});

for (const ending of ['complete', 'fail', 'replace', 'oversized', 'replace-oversized', 'multiple-batches', 'replace-multiple-batches',
  'direct', 'replace-direct', 'layout-formulas', 'prefixed-strings', 'replace-prefixed-strings']) test(`shows ready rows before a shared string range ends (${ending})`, async ({ page }) => {
  const multipleBatches = ending.endsWith('multiple-batches');
  const plainInline = ending.endsWith('direct');
  const layoutAndFormulas = ending === 'layout-formulas';
  const tailRow = layoutAndFormulas ? 12 : multipleBatches ? 6 : 4;
  const bytes = Buffer.from(await createDeferredSharedStringsWorkbook({ oversized: ending.endsWith('oversized'), multipleBatches,
    plainInline, layoutAndFormulas, prefixedStrings: ending.endsWith('prefixed-strings') }));
  const { start, size } = streamedZipPayload(bytes, 'xl/catalog-strings.xml');
  const server = await serveZipFixture(bytes, 'xlsx');
  const waiting = () => server.requests.find(request => request.begin === start + entryRangeSize);
  server.pause(start + entryRangeSize);
  const grid = page.locator('.xlsxv-grid'), state = page.locator('.wb-status');
  const cell = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => waiting()?.sent).toBe(0);
    await expect(state).toHaveText('Opening file…');
    await expect(cell(1, 1)).toHaveText('First & 中');
    await expect(cell(1, 2)).toHaveText('17');
    await expect(cell(1, 3)).toHaveAttribute('aria-busy', 'true');
    if (layoutAndFormulas) {
      await expect(grid.locator('tr[aria-rowindex="2"]')).toHaveCSS('height', '32px');
      await expect(cell(2, 1)).toHaveCount(0);
      await expect(cell(3, 2)).toHaveAttribute('aria-busy', 'true');
      await expect(cell(3, 3)).toHaveText('1');
    } else await expect(cell(2, 1).getByText('Shared rich text')).toHaveCSS('color', 'rgb(51, 102, 153)');
    await expect(cell(3, 1)).toHaveText(plainInline ? 'Inline plain text' : 'Inline rich text');
    if (multipleBatches) {
      await expect(cell(5, 1)).toHaveText('Shared rich text');
      await expect(cell(5, 2)).toHaveText(laterWorksheetBatch);
    }
    if (layoutAndFormulas) {
      await expect(cell(4, 1)).toHaveText('');
      await expect(cell(5, 1)).toHaveCount(0);
    }
    await expect(cell(tailRow, 1)).toHaveCount(0);
    expect(waiting()?.sent).toBe(0);
    if (ending === 'fail') {
      server.disconnect();
      await expect(state).toHaveText('Preview failed');
      await expect(grid.locator('table')).toHaveCount(0);
      await expect(page.locator('.xlsxv-sheet-tabs button')).toHaveCount(0);
    } else if (ending.startsWith('replace')) {
      await page.locator('.wb-upload input[type=file]').setInputFiles({
        name: 'replacement.xlsx', mimeType: workbookType, buffer: Buffer.from(await createWorkbookFixture()),
      });
      await expect(formulaResult(page)).toHaveText('21');
      await expect.poll(() => waiting()?.cancelled).toBe(true);
      expect(server.requests.some(request => request.begin === start + 2 * entryRangeSize)).toBe(false);
    } else {
      server.resume();
      await expect(state).toHaveText('Preview ready');
      await expect(cell(tailRow, 1)).toHaveText(deferredSharedString);
      await expect(cell(1, 3)).toHaveText(String(deferredSharedString.length));
      if (layoutAndFormulas) {
        await expect(cell(3, 2)).toHaveText('3');
        await expect(grid.locator('tr[aria-rowindex="13"]')).toHaveCSS('height', '48px');
        await expect(cell(5, 3)).toHaveText('1');
        await expect(cell(11, 1)).toHaveCount(0);
      }
      if (ending === 'oversized') {
        await expect(cell(4, 4).getByText(oversizedSharedStringValue)).toHaveCSS('color', 'rgb(51, 102, 153)');
      }
      const ranges = Array.from({ length: Math.ceil(size / entryRangeSize) }, (_, index) => Math.min(entryRangeSize, size - index * entryRangeSize));
      expect(server.requests.filter(request => request.begin >= start && request.end <= start + size).map(request => request.sent)).toEqual(ranges);
      await grid.evaluate(el => { el.scrollTop = el.scrollHeight; el.scrollLeft = el.scrollWidth; });
      await expect(cell(1048576, 16384)).toHaveText(deferredSharedString);
      await expect(cell(1048576, 16384)).toBeInViewport();
      if (plainInline || layoutAndFormulas) {
        await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Summary', exact: true }).click();
        await expect(cell(1, 2)).toHaveText(String(deferredSharedString.length));
      }
    }
  } finally { await server.close(); }
});

for (const frozen of [false, true]) for (const userScrolled of [false, true]) test(`retains the XLSX origin through range loading (frozen=${frozen}, user scroll=${userScrolled})`, async ({ page }) => {
  const bytes = await createLargeFirstWorksheetFixture({ prefixed: true, ...(frozen ? { frozenOrigin: 'B3000' } : { viewOrigin: 'AD3000' }) });
  const server = await serveZipFixture(bytes, 'xlsx');
  const { start } = streamedWorksheetPayload(bytes, 1);
  server.pause(start + entryRangeSize);
  const grid = page.locator('.xlsxv-grid');
  const row = (r: number) => grid.locator(`tr[aria-rowindex="${r + 1}"]`);
  const pinned = row(2);
  const gap = (target: number) => row(target).evaluate((element, frozen) => {
    const table = element.closest('table')!;
    const header = frozen ? table.tBodies[0] : table.querySelector('.xlsxv-corner')!;
    return element.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
  }, frozen);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => server.requests.find(request => request.begin === start + entryRangeSize)?.sent).toBe(0);
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    if (frozen) await expect(pinned).toBeInViewport();
    await expect(row(3000)).toHaveCount(0);
    let readingGap = 0;
    if (userScrolled) {
      await grid.evaluate(element => { element.scrollTop = 1300; });
      await expect(row(54)).toBeInViewport();
      readingGap = await gap(54);
    }
    server.resume();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    if (frozen) await expect(pinned).toBeInViewport();
    const readingRow = userScrolled ? 54 : 3000;
    await expect.poll(async () => Math.abs(await gap(readingRow) - readingGap)).toBeLessThan(4);
    if (!frozen) {
      const target = row(readingRow).locator('td[aria-colindex="31"]');
      await expect.poll(() => target.evaluate(cell => {
        const corner = cell.closest('table')!.querySelector('.xlsxv-corner')!;
        return Math.abs(cell.getBoundingClientRect().left - corner.getBoundingClientRect().right);
      })).toBeLessThan(4);
    }
  } finally { await server.close(); }
});

for (const prefixed of [false, true]) test(`extends the first worksheet while its later ranges are still pending (prefixed=${prefixed})`, async ({ page }, testInfo) => {
  const bytes = await createLargeFirstWorksheetFixture({ prefixed, hideGridLines: prefixed, gridColorId: 2, savedSelection: true });
  const server = await serveZipFixture(bytes, 'xlsx');
  const { start, size } = streamedWorksheetPayload(bytes, 1);
  server.pause(start + entryRangeSize);
  const grid = page.locator('.xlsxv-grid');
  const table = grid.locator('table');
  const held = () => server.requests.find(request => request.begin === start + entryRangeSize);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => held()?.sent).toBe(0);
    await grid.evaluate(() => new Promise(requestAnimationFrame));
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    await expect(table).toHaveCSS('--xlsxv-grid-color', '#FF0000');
    if (prefixed) await expect(table).toHaveClass(/xlsxv-no-gridlines/);
    await expect(grid.getByText('First 1', { exact: true })).toBeInViewport();
    await expect(grid.getByText('First 1', { exact: true })).toHaveCSS('color', 'rgb(51, 102, 153)');
    await expect(formulaResult(page)).toHaveText('…');
    await expect(formulaResult(page)).toHaveAttribute('aria-busy', 'true');
    await expect(grid.locator('tr[aria-rowindex="2"] td[aria-colindex="5"]')).toHaveText('41');
    await expect(grid.locator('tr[aria-rowindex="46"]')).toHaveCount(0);
    await expect(grid.locator('[data-merge-ref="A3"]')).toHaveCount(0);
    expect(server.requests.filter(request => request.begin >= start && request.begin < start + size)
      .map(request => request.sent)).toEqual([entryRangeSize, 0]);

    await grid.evaluate(element => { element.scrollTop = 1300; });
    const reading = grid.getByText('First 54', { exact: true });
    const offset = () => reading.evaluate(cell => cell.getBoundingClientRect().top - cell.closest('.xlsxv-grid')!.getBoundingClientRect().top);
    const readingCell = grid.locator('tr[aria-rowindex="55"] td[aria-colindex="2"]');
    const focusReadingCell = () => readingCell.evaluate(cell => {
      cell.tabIndex = -1;
      cell.focus({ preventScroll: true });
    });
    await expect(reading).toBeInViewport();
    await expect(readingCell).toHaveAttribute('aria-current', 'true');
    await expect(grid.locator('tr[aria-rowindex="55"] td[aria-colindex="3"]')).toHaveAttribute('data-xlsx-selection', 'range');
    await focusReadingCell();
    const originalOffset = await offset();
    const rowCount = async () => Number(await grid.locator('table').getAttribute('aria-rowcount')) - 1;
    const firstRows = await rowCount();
    const finalRange = start + 2 * entryRangeSize;
    server.resume(finalRange);
    await expect.poll(() => server.requests.find(request => request.begin === finalRange)?.sent).toBe(0);
    await grid.evaluate(() => new Promise(requestAnimationFrame));
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    await expect.poll(rowCount).toBeGreaterThan(firstRows);
    await expect(readingCell).toBeFocused();
    await expect(readingCell).toHaveAttribute('aria-current', 'true');
    expect(Math.abs(await offset() - originalOffset)).toBeLessThan(2);
    const laterRows = await rowCount();
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
    const addedRow = grid.locator(`tr[aria-rowindex="${laterRows + 1}"] td[aria-colindex="2"]`);
    await expect(addedRow).toHaveText(/^[A-Za-z0-9+/]{1024}$/);
    await expect(addedRow).toBeInViewport();
    await grid.evaluate((element, rows) => { element.scrollTop = element.scrollHeight * 899 / rows; }, laterRows);
    await expect(grid.locator('tr[aria-rowindex="901"] td[aria-colindex="3"]')).toHaveText('North & <South> 中😃');
    await testInfo.attach('Progressive worksheet rows', {
      body: JSON.stringify({ firstRows, laterRows, worksheetBytesRead: 2 * entryRangeSize, sheetCompressedBytes: size }),
      contentType: 'application/json'
    });
    await grid.evaluate(element => { element.scrollTop = 1300; });
    await expect(reading).toBeInViewport();
    await focusReadingCell();
    server.resume();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await expect(table).toHaveCSS('--xlsxv-grid-color', '#FF0000');
    if (prefixed) await expect(table).toHaveClass(/xlsxv-no-gridlines/);
    await expect(page.locator('.xlsxv-sheet-tabs button')).toHaveCount(1);
    await expect(reading).toBeInViewport();
    await expect(readingCell).toBeFocused();
    await expect(readingCell).toHaveAttribute('aria-current', 'true');
    // WebKit may compress the final Excel row track, so compare the row's position in the grid.
    expect(Math.abs(await offset() - originalOffset)).toBeLessThan(2);
    await grid.evaluate(element => { element.scrollTop = 0; });
    await expect(grid.locator('[data-merge-ref="A3"]')).toHaveText('First 3');
    await expect(formulaResult(page)).toHaveText('28');
    await expect(formulaResult(page)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="3"]')).toHaveText('21');
    await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
  } finally { await server.close(); }
});

for (const mergeReadingRow of [false, true]) test(`keeps the reading offset inside a wrapped XLSX row as ranges arrive (merge=${mergeReadingRow})`, async ({ page }) => {
  const bytes = await createLargeFirstWorksheetFixture({ prefixed: true, wrappedReadingRow: true, mergeReadingRow });
  const { start } = streamedWorksheetPayload(bytes, 1);
  const server = await serveZipFixture(bytes, 'xlsx');
  const next = start + entryRangeSize, final = start + 2 * entryRangeSize;
  const waiting = (begin: number) => server.requests.find(request => request.begin === begin)?.sent;
  server.pause(next);
  const grid = page.locator('.xlsxv-grid');
  const row = grid.locator('tr[aria-rowindex="55"]');
  const rowCount = async () => Number(await grid.locator('table').getAttribute('aria-rowcount'));
  const offset = () => grid.evaluate(grid => {
    const row = grid.querySelector('tr[aria-rowindex="55"]'), header = grid.querySelector('.xlsxv-corner');
    return row && header ? row.getBoundingClientRect().top - header.getBoundingClientRect().bottom : Infinity;
  });
  const readAt = (inset: number) => grid.evaluate((grid, inset) => {
    const row = grid.querySelector('tr[aria-rowindex="55"]')!, header = grid.querySelector('.xlsxv-corner')!;
    grid.scrollTop += row.getBoundingClientRect().top - header.getBoundingClientRect().bottom + inset;
  }, inset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => waiting(next)).toBe(0);
    await expect(row).toContainText('Note 18');
    await expect.poll(() => row.evaluate(row => row.offsetHeight)).toBeGreaterThan(200);
    await readAt(96);
    await expect.poll(async () => Math.abs(await offset() + 96)).toBeLessThan(2);
    const readingOffset = await offset(), firstRows = await rowCount();

    server.resume(final);
    await expect.poll(() => waiting(final)).toBe(0);
    await expect.poll(rowCount).toBeGreaterThan(firstRows);
    await expect.poll(async () => Math.abs(await offset() - readingOffset)).toBeLessThan(2);

    await readAt(128);
    await expect.poll(async () => Math.abs(await offset() + 128)).toBeLessThan(2);
    const finalOffset = await offset();
    server.resume();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    if (mergeReadingRow) {
      await expect(grid.locator('[data-merge-ref="A53"]')).toContainText('First 53');
      await expect(row.getByText('Note 18')).toHaveCount(0);
      await expect(row.locator('td[aria-colindex="3"]')).toHaveText('378');
      await expect.poll(() => row.evaluate(row => row.offsetHeight)).toBeLessThan(30);
      const maximum = await row.evaluate(row => row.getBoundingClientRect().height - 1);
      await expect.poll(async () => Math.abs(await offset() + maximum)).toBeLessThan(3);
    } else await expect.poll(async () => Math.abs(await offset() - finalOffset)).toBeLessThan(2);
  } finally { await server.close(); }
});

for (const wideColumns of [false, true]) test(wideColumns
  ? 'shows XLSX rows after large column definitions while a later HTTP range is held'
  : 'shows an oversized first XLSX row before a later HTTP range arrives', async ({ page }) => {
  const bytes = await createLargeFirstWorksheetFixture({ wideFirstRow: !wideColumns, wideColumns });
  const server = await serveZipFixture(bytes, 'xlsx');
  const { start, size } = streamedWorksheetPayload(bytes, 1);
  const offset = start + entryRangeSize;
  const held = () => server.requests.find(request => request.begin <= offset && offset < request.end);
  server.pause(offset);
  const grid = page.locator('.xlsxv-grid'), status = page.locator('.wb-status');
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => held()?.sent).toBe(0);
    await expect(grid.getByText('First 1', { exact: true })).toBeInViewport();
    if (wideColumns) {
      const firstColumn = grid.locator('th[aria-colindex="2"]');
      await expect.poll(() => firstColumn.evaluate(cell => cell.getBoundingClientRect().width)).toBeGreaterThan(140);
    }
    await expect(formulaResult(page)).toHaveAttribute('aria-busy', 'true');
    await expect(status).toHaveText('Opening file…');
    expect(held()?.begin).toBe(offset);
    server.resume();
    await expect(status).toHaveText('Preview ready');
    await expect(formulaResult(page)).toHaveText('28');
    await expect(formulaResult(page)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="3"]')).toHaveText('21');
    if (wideColumns) {
      const reads = server.requests.filter(request => request.begin >= start && request.end <= start + size);
      expect(reads.reduce((total, request) => total + request.sent, 0)).toBe(size);
    }
  } finally { await server.close(); }
});

for (const [prefixed, separateGroups, trailingValidationExtension, hyperlinkCount, groupExtensionRecords = 0, ignoredErrorCount = 0,
  extendedGroupExtension = false, largeTarget] of [
  [false, false, false, 0], [false, true, false, 0], [true, true, false, 0], [false, true, true, 0],
  [false, true, false, 24_000], [false, false, false, 0, 75_000], [true, false, false, 0, 75_000],
  [false, false, false, 0, 75_000, 0, true],
  [false, false, false, 0, 0, 0, false, 'extended'], [false, false, false, 0, 0, 0, false, 'base'],
  [false, false, false, 0, 0, 80_000], [true, false, false, 0, 0, 80_000]
] as const) test(ignoredErrorCount ? `${prefixed ? 'cancels' : 'resumes'} an XLSX range inside an ignored-error table` :
  largeTarget ? `resumes an XLSX range inside a large ${largeTarget === 'base' ? 'base' : 'Office 2010'} conditional target` :
  groupExtensionRecords ? `${prefixed ? 'cancels' : 'resumes'} an XLSX range inside ${extendedGroupExtension ? 'an Office 2010' : 'a'} conditional group extension` :
  hyperlinkCount ? 'resumes an XLSX range inside a large hyperlink table' :
  trailingValidationExtension ? 'resumes an XLSX range inside trailing Office 2010 validations' : prefixed
  ? 'cancels pending large XLSX conditional metadata when replaced'
  : `shows sparse rows while ${separateGroups ? 'many small' : 'large'} XLSX conditional groups are pending without reading the sheet twice`, async ({ page }) => {
  const bytes = Buffer.from(await createRepeatedConditionalWorkbook(24_000,
    { storeWorksheet: true, prefixed, linkedBar: true, separateGroups, precedingExtensions: true, trailingValidationExtension,
      precedingValidationCount: trailingValidationExtension ? 30_000 : separateGroups ? 9_000 : 1,
      phoneticProperties: separateGroups, dataValidationCount: separateGroups ? 12_000 : 0, hyperlinkCount, groupExtensionRecords,
      extendedGroupExtension, extendedTargetCount: largeTarget === 'extended' ? 250_000 : 0,
      baseTargetCount: largeTarget === 'base' ? 250_000 : 0, ignoredErrorCount }));
  const { start, size } = streamedWorksheetPayload(bytes, 's1');
  const heldList = ignoredErrorCount ? `${prefixed ? '<main:' : '<'}ignoredErrors>`
    : largeTarget ? (largeTarget === 'base' ? 'sqref="$A$1:$B$4' : '<m:sqref>$A$1:$B$4')
    : groupExtensionRecords ? 'urn:fixture:rule-metadata' : hyperlinkCount ? '<hyperlinks>'
    : trailingValidationExtension ? '<e:dataValidations ' : undefined;
  const held = start + (heldList
    ? Math.ceil((bytes.indexOf(heldList, start) - start) / entryRangeSize)
    : Math.floor((size - 1) / entryRangeSize)) * entryRangeSize;
  if (hyperlinkCount) expect(held + entryRangeSize).toBeLessThan(bytes.indexOf('</hyperlinks>', start));
  if (trailingValidationExtension) expect(held + entryRangeSize).toBeLessThan(bytes.indexOf('</e:dataValidations>', start));
  if (groupExtensionRecords) expect(held + entryRangeSize).toBeLessThan(bytes.indexOf('</extra:properties>', start));
  if (largeTarget) expect(held + entryRangeSize).toBeLessThan(bytes.indexOf(largeTarget === 'base' ? '"' : '</m:sqref>', held));
  if (ignoredErrorCount) expect(held + entryRangeSize).toBeLessThan(bytes.indexOf(`${prefixed ? '</main:' : '</'}ignoredErrors>`, start));
  const server = await serveZipFixture(bytes, 'xlsx');
  const ranges = () => server.requests.filter(request => request.begin >= start && request.begin < start + size);
  const waiting = () => ranges().find(request => request.begin === held);
  server.pause(held);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => waiting()?.sent).toBe(0);
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    await expect(at(1, 1)).toHaveText('4');
    await expect(at(1, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    if (hyperlinkCount) await expect(grid.getByRole('link', { name: 'Inventory start' })).toHaveCount(0);
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = at(1_048_576, 16_384);
    await expect(last).toHaveText('9');

    if (prefixed) {
      await page.locator('.wb-upload input[type=file]').setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => waiting()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      await expect(grid).toHaveCount(0);
      return;
    }
    server.resume();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await expect(last).toHaveText('9.0');
    await expect(last).toHaveCSS('background-color', 'rgb(255, 205, 210)');
    await expect(last.locator('.xlsxv-data-bar-fill')).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(last).toBeInViewport();
    const blocks = Array.from({ length: Math.ceil(size / entryRangeSize) }, (_, index) => start + index * entryRangeSize);
    expect(ranges().map(range => range.begin)).toEqual(blocks);
    expect(ranges().reduce((total, range) => total + range.sent, 0)).toBe(size);
    if (hyperlinkCount) {
      await grid.evaluate(element => { element.scrollTop = element.scrollLeft = 0; });
      const link = grid.getByRole('link', { name: 'Inventory start' });
      await expect(link).toHaveAttribute('title', 'Check inventory & shipping notes.');
      await link.press('Enter');
      await expect(at(1, 1)).toBeFocused();
    }
  } finally { await server.close(); }
});

for (const rtl of [false, true]) test(`fits XLSX numbers before formulas and merges finish loading (RTL=${rtl})`, async ({ page }) => {
  const bytes = await createLargeFirstWorksheetFixture({ bestFitNumbers: true, rightToLeft: rtl });
  const server = await serveZipFixture(bytes, 'xlsx');
  const { start } = streamedWorksheetPayload(bytes, 1);
  const pending = start + entryRangeSize;
  server.pause(pending);
  const status = page.locator('.wb-status'), grid = page.locator('.xlsxv-grid');
  const header = (column: number) => grid.locator(`.xlsxv-col-header[aria-colindex="${column + 1}"]`);
  const width = (column: number) => header(column).evaluate(element => parseFloat(element.style.width));
  const cell = (column: number) => grid.locator(`tr[aria-rowindex="2"] td[aria-colindex="${column + 1}"]`);
  const readingInset = () => header(8).evaluate((element, rtl) => {
    const bounds = element.closest('.xlsxv-grid')!.getBoundingClientRect(), heading = element.getBoundingClientRect();
    return rtl ? heading.right - (bounds.right - 48) : bounds.left + 48 - heading.left;
  }, rtl);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => server.requests.find(request => request.begin === pending)?.sent).toBe(0);
    await expect(status).toHaveText('Opening file…');
    await expect(cell(2)).toHaveText('9876543210123.5');
    await expect.poll(() => width(2)).toBeGreaterThan(100);
    expect(await cell(2).evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const style = getComputedStyle(element);
      return range.getBoundingClientRect().width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) <= element.clientWidth + 1;
    })).toBe(true);
    const fittedWidth = await width(2);
    await expect(cell(3)).toHaveAttribute('aria-busy', 'true');
    expect(await width(3)).toBe(42);
    expect(await width(5)).toBeGreaterThan(100);
    await expect(header(7)).toHaveCount(0);
    const scroll = 12 - await readingInset();
    await grid.evaluate((element, left) => { element.scrollLeft += left; }, rtl ? -scroll : scroll);
    await expect.poll(async () => Math.abs(await readingInset() - 12)).toBeLessThan(1.1);

    server.resume();
    await expect(status).toHaveText('Preview ready');
    await expect.poll(async () => Math.abs(await readingInset() - 12)).toBeLessThan(1.1);
    await grid.evaluate(element => { element.scrollLeft = 0; });
    await expect(cell(3)).toHaveText('9876543210144.5');
    expect(await width(3)).toBeGreaterThan(100);
    await expect(cell(5)).toHaveAttribute('colspan', '2');
    expect(await width(5)).toBe(42);
    expect(await width(2)).toBe(fittedWidth);
    await expect(header(7)).toHaveCount(0);
  } finally { await server.close(); }
});

test('clears the first worksheet rows when the following range fails', async ({ page }) => {
  const bytes = await createLargeFirstWorksheetFixture(), server = await serveZipFixture(bytes, 'xlsx');
  const { start } = streamedWorksheetPayload(bytes, 1);
  server.pause(start + entryRangeSize);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => server.requests.find(request => request.begin === start + entryRangeSize)?.sent).toBe(0);
    await expect(page.locator('.xlsxv-grid').getByText('First 1', { exact: true })).toBeInViewport();
    server.disconnect();
    await expect(page.locator('.wb-status')).toHaveText('Preview failed');
    await expect(page.locator('.xlsxv-grid .xlsxv-table')).toHaveCount(0);
    await expect(page.locator('.xlsxv-sheet-tabs button')).toHaveCount(0);
  } finally { await server.close(); }
});

for (const beforeMerges of [false, true]) for (const replace of [false, true]) test(replace
  ? `cancels a pending XLSX merge range on replacement (filter metadata: ${beforeMerges})`
  : `applies large trailing XLSX merge metadata after the final HTTP range (filter metadata: ${beforeMerges})`, async ({ page }) => {
  const bytes = Buffer.from(await createMergeBatchWorkbook(75_000, { stored: true, prefixed: true, beforeMerges,
    filterEntries: beforeMerges ? 16_000 : 1, filterColumn: 0 }));
  const server = await serveZipFixture(bytes, 'xlsx');
  const { start, size } = streamedWorksheetPayload(bytes, 's1');
  const final = start + Math.floor((size - 1) / entryRangeSize) * entryRangeSize;
  const ranges = () => server.requests.filter(request => request.begin >= start && request.begin < start + size);
  const waiting = () => ranges().find(request => request.begin === final);
  server.pause(final);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => waiting()?.sent).toBe(0);
    const grid = page.locator('.xlsxv-grid');
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    await expect(grid.locator('tr[aria-rowindex="2"] td[aria-colindex="3"]')).toHaveText('4');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = grid.locator('tr[aria-rowindex="1048576"] td[aria-colindex="16384"]');
    await expect(last).toHaveText('8');
    await expect(last).toBeInViewport();
    await expect(last).not.toHaveAttribute('data-merge-ref');

    if (replace) {
      await page.locator('.wb-upload input[type=file]').setInputFiles({
        name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement document')
      });
      await expect.poll(() => waiting()?.cancelled).toBe(true);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement document');
      await expect(grid).toHaveCount(0);
      return;
    }
    server.resume();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await expect(last).toHaveAttribute('data-merge-ref', 'XFC1048575');
    await expect(last).toHaveAttribute('rowspan', '2');
    await expect(last).toHaveAttribute('colspan', '2');
    await expect(last).toHaveText('8');
    await expect(last).toBeInViewport();
    await expect(last).toHaveCSS('background-color', 'rgb(204, 221, 255)');
    const blocks = Array.from({ length: Math.ceil(size / entryRangeSize) }, (_, index) => start + index * entryRangeSize);
    expect(ranges().map(range => range.begin)).toEqual(blocks);
    expect(ranges().reduce((total, range) => total + range.sent, 0)).toBe(size);
    if (beforeMerges) {
      await grid.evaluate(element => { element.scrollTop = 0; element.scrollLeft = 0; });
      const header = grid.locator('tr[aria-rowindex="2"]');
      await expect(header.locator('td[aria-colindex="2"]').getByRole('img', { name: 'Filter applied, sorted ascending', exact: true })).toBeVisible();
    }
  } finally { await server.close(); }
});

for (const rtl of [false, true]) test(`retains the reading column in an extended ${rtl ? 'RTL' : 'LTR'} XLSX grid after the remaining ranges load`, async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 840 });
  const bytes = await createLargeFirstWorksheetFixture({ rotatedTitle: true, rightToLeft: rtl, prefixed: rtl });
  const server = await serveZipFixture(bytes, 'xlsx');
  const { start } = streamedWorksheetPayload(bytes, 1);
  const range = start + entryRangeSize;
  server.pause(range);
  const grid = page.locator('.xlsxv-grid'), title = grid.locator('tr[aria-rowindex="111"] .xlsxv-rotated-overflow');
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => server.requests.find(request => request.begin === range)?.sent).toBe(0);
    await expect(grid.getByText('First 1', { exact: true })).toBeInViewport();
    await expect(grid).toHaveCSS('direction', rtl ? 'rtl' : 'ltr');
    await expect(title).toHaveCount(0);
    await grid.evaluate(el => { el.scrollTop = 26 * 107; });
    await expect(title).toContainText('A rotated title');
    const direction = rtl ? -1 : 1;
    const before = await grid.evaluate((el, sign) => {
      el.scrollLeft = sign * (el.scrollWidth - el.clientWidth) / 2;
      return el.scrollLeft;
    }, direction);
    expect(before * direction).toBeGreaterThan(1000);
    await expect(title.locator('..')).toHaveClass(/xlsxv-column-spacer/);
    server.resume();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await expect(grid).toHaveCSS('direction', rtl ? 'rtl' : 'ltr');
    await expect(title).toBeInViewport();
    await expect.poll(async () => Math.abs(await grid.evaluate(el => el.scrollLeft) - before)).toBeLessThan(2);
  } finally { await server.close(); }
});

for (const local of [false, true]) test(`shows saved values and independent formatting while a later XLSX ${local ? 'Blob slice' : 'HTTP range'} is pending`, async ({ page }) => {
  const bytes = await createRangeWorkbookFixture({ progressive: true, progressiveStyles: true, firstSheetLink: true });
  const server = local ? undefined : await serveZipFixture(bytes, 'xlsx');
  const secondOffset = streamedZipPayload(bytes, 'xl/worksheets/sheet2.xml', 0).start;
  const { start, size } = streamedZipPayload(bytes, 'xl/worksheets/sheet3.xml', 0);
  const held = (offset: number) => server?.requests.find(request => request.begin === offset);
  try {
    if (server) {
      server.pause(secondOffset);
      await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
      await expect.poll(() => held(secondOffset)?.sent).toBe(0);
    } else {
      await pauseLocalZipSlice(page, bytes, start, size, start);
      await page.goto('./?view=preview&lang=en');
      await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'progressive-styles.xlsx', mimeType: workbookType, buffer: bytes });
      await expect.poll(() => page.evaluate(() => (window as Window & { zipSourceRanges: [number, number][] }).zipSourceRanges))
        .toEqual([[start, start + size]]);
    }
    const tabs = page.locator('.xlsxv-sheet-tabs');
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    const cached = at(1, 4), readyBar = at(3, 2).locator('.xlsxv-data-bar-fill');
    const pendingBar = at(6, 2).locator('.xlsxv-data-bar-fill');
    const percentileBar = at(9, 2).locator('.xlsxv-data-bar-fill');
    const spillBar = at(12, 2).locator('.xlsxv-data-bar-fill');
    const namedBar = at(15, 2).locator('.xlsxv-data-bar-fill');
    await expect(grid.getByText('First 1', { exact: true })).toBeInViewport();
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    await expect(page.locator('.pptxv-overlay.is-progress')).toBeVisible();
    await expect(formulaResult(page)).toHaveText('…');
    await expect(formulaResult(page)).toHaveAttribute('aria-busy', 'true');
    await expect(formulaResult(page)).not.toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(cached).toHaveText('101');
    await expect(cached).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    await expect(at(1, 1)).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    await expect(at(3, 1)).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    await expect(at(4, 1)).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    await expect(at(5, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(readyBar).toBeVisible();
    await expect(pendingBar).toHaveCount(0);
    await expect(at(2, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(at(7, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(at(11, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(at(12, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(at(13, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(at(14, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(at(2, 5)).toHaveText('7');
    if (server) {
      await expect(at(6, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(percentileBar).toHaveCount(0);
      await expect(spillBar).toHaveCount(0);
      await expect(namedBar).toHaveCount(0);
      await expect(at(15, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      const link = grid.getByRole('link', { name: 'First 1', exact: true });
      await link.focus();
      const scrollTop = await grid.evaluate(element => { element.scrollTop = 16; return element.scrollTop; });
      server.resume(start);
      await expect.poll(() => held(start)?.sent).toBe(0);
      await expect(at(6, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
      await expect(link).toBeFocused();
      expect(await grid.evaluate(element => element.scrollTop)).toBe(scrollTop);
    }
    await expect(at(6, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(percentileBar).toBeVisible();
    await expect(spillBar).toBeVisible();
    expect(await spillBar.evaluate(node => (node as HTMLElement).style.width)).toBe('43.6%');
    await expect(at(15, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(namedBar).toBeVisible();
    expect(await namedBar.evaluate(node => (node as HTMLElement).style.width)).toBe('52%');
    await expect(at(16, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(at(17, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(at(7, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(at(2, 1)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(tabs.getByRole('button', { name: 'Third', exact: true })).toHaveCount(0);
    await expect(page.locator('.filens-attachments')).toHaveCount(0);

    const second = tabs.getByRole('button', { name: 'Second', exact: true });
    await expect(second).toHaveCSS('background-color', 'rgb(49, 88, 128)');
    await second.click();
    await expect(second).toHaveCSS('border-bottom-color', 'rgb(49, 88, 128)');
    await expect(grid.getByText(secondWorksheetMarker, { exact: true })).toBeInViewport();
    await expect(formulaResult(page)).toHaveText('…');
    const scrollTop = await grid.evaluate(grid => { grid.scrollTop = 1300; return grid.scrollTop; });
    await expect(grid.getByText('Second 54', { exact: true })).toBeInViewport();

    if (server) server.resume();
    else await page.evaluate(() => (window as Window & { resumeZipRead: () => void }).resumeZipRead());
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await expect(second).toHaveClass(/is-active/);
    await expect(second).toHaveCSS('border-bottom-color', 'rgb(49, 88, 128)');
    await expect(grid.getByText('Second 54', { exact: true })).toBeInViewport();
    expect(await grid.evaluate(grid => grid.scrollTop)).toBe(scrollTop);
    await expect(tabs.getByRole('button', { name: 'Third', exact: true })).toHaveCSS('background-color', 'rgb(237, 187, 114)');
    await grid.evaluate(grid => { grid.scrollTop = 0; });
    await expect(formulaResult(page)).toHaveText('21');
    await tabs.getByRole('button', { name: 'First', exact: true }).click();
    await expect(formulaResult(page)).toHaveText('28');
    await expect(formulaResult(page)).not.toHaveAttribute('aria-busy', 'true');
    await expect(formulaResult(page)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(cached).toHaveText('101');
    await expect(cached).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    await expect(readyBar).toBeVisible();
    await expect(pendingBar).toBeVisible();
    await expect(at(2, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(at(5, 1)).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    await expect(at(7, 1)).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    await expect(at(11, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(at(12, 1)).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    await expect(at(13, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(at(14, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(at(15, 1)).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(at(16, 1)).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    await expect(at(17, 1)).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    await expect(at(2, 6)).toHaveText('22');
    await expect(spillBar).toBeVisible();
    expect(await namedBar.evaluate(node => (node as HTMLElement).style.width)).toBe('52%');
    await expect(page.locator('.filens-attachments')).toBeVisible();
  } finally { await server?.close(); }
});

test('waits for a complete dependency sheet before applying XLSX cross-sheet conditions', async ({ page }) => {
  const bytes = await createRangeWorkbookFixture({ progressive: true, progressiveStyles: true, streamed: true });
  const secondBlock = streamedZipPayload(bytes, 'xl/worksheets/sheet2.xml').start + entryRangeSize;
  const thirdStart = streamedZipPayload(bytes, 'xl/worksheets/sheet3.xml', 0).start;
  const server = await serveZipFixture(bytes, 'xlsx');
  const held = (offset: number) => server.requests.find(request => request.begin === offset);
  const tabs = page.locator('.xlsxv-sheet-tabs');
  const grid = page.locator('.xlsxv-grid');
  const first = tabs.getByRole('button', { name: 'First', exact: true });
  const second = tabs.getByRole('button', { name: 'Second', exact: true });
  const condition = grid.getByText('First 10', { exact: true });
  const namedCondition = grid.getByText('First 15', { exact: true });
  server.pause(secondBlock);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => held(secondBlock)?.sent).toBe(0);
    await second.click();
    await expect(grid.getByText(secondWorksheetMarker, { exact: true })).toBeInViewport();
    await first.click();
    await expect(condition).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(namedCondition).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    server.resume(thirdStart);
    await expect.poll(() => held(thirdStart)?.sent).toBe(0);
    await expect(condition).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    await expect(namedCondition).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    server.resume();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
  } finally { await server.close(); }
});

for (const local of [false, true]) test(`uses XLSX table references as dependency sheets finish (${local ? 'Blob slice' : 'HTTP range'})`, async ({ page }) => {
  const bytes = await createRangeWorkbookFixture({ progressive: true, progressiveTables: true, streamed: !local });
  const server = local ? undefined : await serveZipFixture(bytes, 'xlsx');
  const { start, size } = streamedZipPayload(bytes, 'xl/worksheets/sheet3.xml', 0);
  const grid = page.locator('.xlsxv-grid');
  const first = page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'First', exact: true });
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const bar = at(19, 2).locator('.xlsxv-data-bar-fill');
  const held = (offset: number) => server?.requests.find(request => request.begin === offset);
  const green = 'rgb(0, 255, 0)', clear = 'rgba(0, 0, 0, 0)';
  try {
    if (server) {
      const secondBlock = streamedZipPayload(bytes, 'xl/worksheets/sheet2.xml').start + entryRangeSize;
      server.pause(secondBlock);
      await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
      await expect.poll(() => held(secondBlock)?.sent).toBe(0);
      await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Second', exact: true }).click();
      await expect(grid.getByText(secondWorksheetMarker, { exact: true })).toBeInViewport();
      await first.click();
    } else {
      await pauseLocalZipSlice(page, bytes, start, size, start);
      await page.goto('./?view=preview&lang=en');
      await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'progressive-tables.xlsx', mimeType: workbookType, buffer: bytes });
      await expect.poll(() => page.evaluate(() => (window as Window & { zipSourceRanges: [number, number][] }).zipSourceRanges))
        .toEqual([[start, start + size]]);
    }
    await expect(at(18, 1)).toHaveCSS('background-color', green);
    await expect(at(19, 8)).toHaveCSS('background-color', green);
    await expect(at(20, 8)).toHaveCSS('background-color', green);
    await expect(at(21, 8)).toHaveCSS('background-color', clear);
    await expect(at(19, 8)).toHaveText('…');
    await expect(at(20, 1)).toHaveCSS('background-color', clear);
    if (server) {
      await expect(at(19, 1)).toHaveCSS('background-color', clear);
      await expect(bar).toHaveCount(0);
      server.resume(start);
      await expect.poll(() => held(start)?.sent).toBe(0);
    }
    await expect(at(19, 1)).toHaveCSS('background-color', green);
    await expect(bar).toBeVisible();
    expect(await bar.evaluate(node => (node as HTMLElement).style.width)).toBe('63.2%');
    await expect(at(20, 1)).toHaveCSS('background-color', clear);
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');

    if (server) server.resume();
    else await page.evaluate(() => (window as Window & { resumeZipRead: () => void }).resumeZipRead());
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await expect(at(19, 8)).toHaveText('21');
    await expect(at(20, 1)).toHaveCSS('background-color', 'rgb(255, 238, 221)');
    expect(await bar.evaluate(node => (node as HTMLElement).style.width)).toBe('63.2%');
  } finally { await server?.close(); }
});

test('keeps focus on a worksheet link when a pending XLSX load completes', async ({ page }) => {
  const bytes = await createRangeWorkbookFixture({ progressive: true, firstSheetLink: true });
  const server = await serveZipFixture(bytes, 'xlsx');
  const marker = bytes.indexOf(thirdWorksheetMarker);
  expect(marker).toBeGreaterThan(0);
  server.pause(marker);
  const grid = page.locator('.xlsxv-grid');
  const link = grid.getByRole('link', { name: 'First 1', exact: true });
  const status = page.locator('.wb-status');
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => server.requests.find(request => request.begin <= marker && request.end > marker)?.sent).toBe(0);
    await expect(status).toHaveText('Opening file…');
    await link.focus();
    await expect(link).toBeFocused();
    server.resume();
    await expect(status).toHaveText('Preview ready');
    await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    const target = grid.locator('tr[aria-rowindex="3"] td[aria-colindex="2"]');
    await expect(target).toBeFocused();
    await expect(target).toHaveText('First 2');
  } finally { await server.close(); }
});

for (const switchTab of [false, true]) test(`loads the saved XLSX tab before earlier tabs (switch tab=${switchTab})`, async ({ page }) => {
  const bytes = await createRangeWorkbookFixture({ progressive: true, activeTab: 1 });
  const firstOffset = bytes.indexOf('First 1</t>'), lastOffset = bytes.indexOf(thirdWorksheetMarker);
  expect(firstOffset).toBeGreaterThan(0);
  expect(lastOffset).toBeGreaterThan(firstOffset);
  const server = await serveZipFixture(bytes, 'xlsx');
  const held = (offset: number) => server.requests.find(request => request.begin <= offset && request.end > offset);
  server.pause(firstOffset);
  const grid = page.locator('.xlsxv-grid'), status = page.locator('.wb-status');
  const tabs = page.locator('.xlsxv-sheet-tabs button');
  const first = tabs.filter({ hasText: 'First' }), second = tabs.filter({ hasText: 'Second' });
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => held(firstOffset)?.sent).toBe(0);
    await expect(status).toHaveText('Opening file…');
    await expect(tabs).toHaveText(['Second']);
    await expect(second).toHaveClass(/is-active/);
    await expect(grid.getByText('Second 54', { exact: true })).toBeInViewport();
    await grid.evaluate(element => { element.scrollTop += 1100; });
    await expect(grid.getByText('Second 100', { exact: true })).toBeInViewport();
    const readingTop = await grid.evaluate(element => element.scrollTop);
    await second.focus();

    server.resume(lastOffset);
    await expect.poll(() => held(lastOffset)?.sent).toBe(0);
    await expect(tabs).toHaveText(['First', 'Second']);
    await expect(second).toBeFocused();
    await second.press('Enter');
    await expect(second).toHaveClass(/is-active/);
    expect(await grid.evaluate(element => element.scrollTop)).toBe(readingTop);
    if (switchTab) {
      await first.click();
      await expect(grid.getByText('First 1', { exact: true })).toBeInViewport();
      await expect(formulaResult(page)).toHaveText('…');
    }

    server.resume();
    await expect(status).toHaveText('Preview ready');
    await expect(tabs).toHaveText(['First', 'Second', 'Third']);
    await expect(switchTab ? first : second).toHaveClass(/is-active/);
    if (switchTab) {
      await expect(formulaResult(page)).toHaveText('28');
      await second.click();
    }
    await expect(grid.getByText('Second 100', { exact: true })).toBeInViewport();
    expect(await grid.evaluate(element => element.scrollTop)).toBe(readingTop);
  } finally { await server.close(); }
});

test('clears the partial XLSX grid if a later worksheet range fails', async ({ page }) => {
  const bytes = await createRangeWorkbookFixture(), server = await serveZipFixture(bytes, 'xlsx');
  const marker = bytes.indexOf(secondWorksheetMarker);
  expect(marker).toBeGreaterThan(0);
  server.pause(marker);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => server.requests.find(request => request.begin <= marker && request.end > marker)?.sent).toBe(0);
    await expect(page.locator('.xlsxv-grid')).toContainText('First 1');
    server.disconnect();
    await expect(page.locator('.wb-status')).toHaveText('Preview failed');
    await expect(page.locator('.xlsxv-grid .xlsxv-table')).toHaveCount(0);
  } finally { await server.close(); }
});

test('cancels a pending compressed worksheet block when the workbook is replaced', async ({ page }) => {
  const bytes = await createRangeWorkbookFixture({ streamed: true }), server = await serveZipFixture(bytes, 'xlsx');
  const { start } = streamedWorksheetPayload(bytes);
  const pendingOffset = start + entryRangeSize;
  server.pause(pendingOffset);
  const worksheetRequest = () => server.requests.find(request => request.begin === pendingOffset);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect.poll(() => worksheetRequest()?.sent).toBe(0);
    expect(server.requests.find(request => request.begin === start)?.sent).toBe(entryRangeSize);
    await expect(page.locator('.xlsxv-grid')).toContainText('First 1');
    await expect(formulaResult(page)).toHaveText('…');
    await page.locator('.wb-upload input[type=file]').setInputFiles({
      name: 'replacement.xlsx', mimeType: workbookType, buffer: Buffer.from(await createWorkbookFixture()),
    });
    await expect(page.locator('.wb-preview-title strong')).toHaveText('replacement.xlsx');
    await expect(formulaResult(page)).toHaveText('21');
    await expect.poll(() => worksheetRequest()?.cancelled).toBe(true);
    expect(server.requests.some(request => request.begin === start + 2 * entryRangeSize)).toBe(false);
    await expect(page.locator('.wb-note.is-error')).toHaveCount(0);
  } finally { await server.close(); }
});

async function pauseLocalZipSlice(page: Page, bytes: Buffer, start: number, size: number, blockedOffset: number) {
  await page.addInitScript(({ archiveSize, start, end, finalBlock }) => {
    const ranges: [number, number][] = [];
    const waiting = new WeakSet<Blob>();
    let resume!: () => void;
    const complete = new Promise<void>(resolve => { resume = resolve; });
    Object.assign(window, { zipSourceRanges: ranges, resumeZipRead: resume });
    const slice = Blob.prototype.slice, read = Blob.prototype.arrayBuffer;
    Blob.prototype.slice = function (first, last, type) {
      const result = slice.call(this, first, last, type);
      if (this.size === archiveSize && first !== undefined && first >= start && first < end && last !== undefined && last <= end) {
        ranges.push([first, last]);
        if (first === finalBlock) waiting.add(result);
      }
      return result;
    };
    Blob.prototype.arrayBuffer = function () {
      return waiting.has(this) ? complete.then(() => read.call(this)) : read.call(this);
    };
  }, { archiveSize: bytes.length, start, end: start + size, finalBlock: blockedOffset });
}

for (const prefixedStrings of [false, true]) test(`shows ready rows while a local shared string slice is pending (prefixed=${prefixedStrings})`, async ({ page }) => {
  const bytes = Buffer.from(await createDeferredSharedStringsWorkbook({ multipleBatches: true, prefixedStrings }));
  const { start, size } = streamedZipPayload(bytes, 'xl/catalog-strings.xml');
  await pauseLocalZipSlice(page, bytes, start, size, start + entryRangeSize);
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'shared-catalog.xlsx', mimeType: workbookType, buffer: bytes });
  const grid = page.locator('.xlsxv-grid');
  await expect(grid.getByText('First & 中', { exact: true })).toBeInViewport();
  await expect(grid.getByText(laterWorksheetBatch, { exact: true })).toBeInViewport();
  await expect(grid.getByText(deferredSharedString, { exact: true })).toHaveCount(0);
  await expect(page.locator('.wb-status')).toHaveText('Opening file…');
  await expect.poll(() => page.evaluate(() => (window as Window & { zipSourceRanges: [number, number][] }).zipSourceRanges))
    .toEqual([[start, start + entryRangeSize], [start + entryRangeSize, start + 2 * entryRangeSize]]);
  await page.evaluate(() => (window as Window & { resumeZipRead: () => void }).resumeZipRead());
  await expect(page.locator('.wb-status')).toHaveText('Preview ready');
  await expect(grid.getByText(deferredSharedString, { exact: true })).toBeInViewport();
});

for (const switchAway of [false, true]) test(`opens a partially read later worksheet while its final Blob slice is pending (switch away=${switchAway})`, async ({ page }) => {
  const bytes = await createRangeWorkbookFixture({ streamed: true });
  const { start, size } = streamedWorksheetPayload(bytes);
  await pauseLocalZipSlice(page, bytes, start, size, start + 2 * entryRangeSize);
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'streamed.xlsx', mimeType: workbookType, buffer: bytes });
  await expect(page.locator('.xlsxv-grid')).toContainText('First 1');
  await expect(formulaResult(page)).toHaveText('…');
  await expect(page.locator('.wb-status')).toHaveText('Opening file…');
  const selection = page.locator('.xlsxv-sheet-tabs');
  const first = selection.getByRole('button', { name: 'First', exact: true });
  const second = selection.getByRole('button', { name: 'Second', exact: true });
  await second.click();
  const grid = page.locator('.xlsxv-grid');
  await expect(grid.getByText(secondWorksheetMarker, { exact: true })).toBeInViewport();
  await expect.poll(async () => Number(await grid.locator('table').getAttribute('aria-rowcount'))).toBeGreaterThan(1800);
  await expect(page.locator('.wb-status')).toHaveText('Opening file…');
  const reading = grid.getByText('Second 54', { exact: true });
  if (switchAway) {
    await grid.evaluate(el => { el.scrollTop = 1300; });
    await expect(reading).toBeInViewport();
    await first.click();
  }
  await page.evaluate(() => (window as Window & { resumeZipRead: () => void }).resumeZipRead());
  await expect(page.locator('.wb-status')).toHaveText('Preview ready');
  await expect(switchAway ? first : second).toHaveClass(/is-active/);
  if (switchAway) {
    await second.click();
    await expect(reading).toBeInViewport();
  } else await expect(grid.getByText(secondWorksheetMarker, { exact: true })).toBeInViewport();
  await first.click();
  await expect(formulaResult(page)).toHaveText('28');
  const ranges = await page.evaluate(() => (window as Window & { zipSourceRanges: [number, number][] }).zipSourceRanges);
  expect(ranges).toEqual([
    [start, start + entryRangeSize],
    [start + entryRangeSize, start + 2 * entryRangeSize],
    [start + 2 * entryRangeSize, start + size],
  ]);
});

for (const prefixed of [false, true]) test(`replaces a partially displayed single-sheet XLSX while its next Blob slice is held (prefixed=${prefixed})`, async ({ page }) => {
  const bytes = await createLargeFirstWorksheetFixture({ prefixed }), { start, size } = streamedWorksheetPayload(bytes, 1);
  await pauseLocalZipSlice(page, bytes, start, size, start + entryRangeSize);
  await page.goto('./?view=preview&lang=en');
  const input = page.locator('.wb-upload input[type=file]');
  await input.setInputFiles({ name: 'large-first.xlsx', mimeType: workbookType, buffer: bytes });
  await expect(formulaResult(page)).toHaveText('…');
  await expect(page.locator('.wb-status')).toHaveText('Opening file…');
  await expect.poll(() => page.evaluate(() => (window as Window & { zipSourceRanges: [number, number][] }).zipSourceRanges))
    .toEqual([[start, start + entryRangeSize], [start + entryRangeSize, start + 2 * entryRangeSize]]);
  await input.setInputFiles({ name: 'replacement.xlsx', mimeType: workbookType, buffer: Buffer.from(await createWorkbookFixture()) });
  await expect(formulaResult(page)).toHaveText('21');
  await page.evaluate(() => (window as Window & { resumeZipRead: () => void }).resumeZipRead());
  await expect(page.locator('.wb-status')).toHaveText('Preview ready');
  await expect(page.locator('.wb-preview-title strong')).toHaveText('replacement.xlsx');
  await expect(formulaResult(page)).toHaveText('21');
  await expect(page.locator('.xlsxv-sheet-tabs button')).toHaveCount(2);
});

test('opens an XLSX upload by Blob slices and keeps its attachment lazy', async ({ page }) => {
  const bytes = await createRangeWorkbookFixture();
  await page.addInitScript(size => {
    const reads = { whole: 0, slices: 0 };
    Object.assign(window, { workbookSourceReads: reads });
    const arrayBuffer = Blob.prototype.arrayBuffer, slice = Blob.prototype.slice;
    Blob.prototype.arrayBuffer = function () {
      if (this.size === size) reads.whole++;
      return arrayBuffer.call(this);
    };
    Blob.prototype.slice = function (...args: Parameters<Blob['slice']>) {
      const result = slice.apply(this, args);
      if (this.size === size) reads.slices += result.size;
      return result;
    };
  }, bytes.length);
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({ name: 'sliced.xlsx', mimeType: workbookType, buffer: bytes });
  await expect(formulaResult(page)).toHaveText('28');
  await expect(page.locator('.filens-attachments')).toBeVisible();
  const reads = await page.evaluate(() => (window as Window & { workbookSourceReads?: { whole: number; slices: number } }).workbookSourceReads!);
  expect(reads.whole).toBe(0);
  expect(reads.slices).toBeGreaterThan(0);
  expect(reads.slices).toBeLessThan(bytes.length / 8);
});

test('reuses a full HTTP response for the XLSX workbook and its attachment list', async ({ page }) => {
  const bytes = await createRangeWorkbookFixture(), server = await serveZipFixture(bytes, 'xlsx', false);
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=en`);
    await expect(formulaResult(page)).toHaveText('28');
    await expect(page.locator('.filens-attachments')).toBeVisible();
    expect(server.requests).toMatchObject([{ range: 'bytes=0-0', sent: bytes.length, cancelled: false }]);
  } finally { await server.close(); }
});

test('opens a remote encrypted XLSX with the Office converter after the range probe', async ({ page }) => {
  const bytes = await readFile('packages/converter-client/test/fixtures/password/agile.xlsx');
  const server = await serveZipFixture(bytes, 'xlsx');
  try {
    await page.goto(`./?url=${encodeURIComponent(server.url)}&lang=zh_CN`);
    const field = page.getByLabel('文档密码', { exact: true });
    await expect(field).toBeVisible();
    await field.fill('wrong');
    await field.press('Enter');
    await expect(page.getByRole('alert')).toContainText('密码不正确，请重试。');
    await field.fill(' filens 密码🔐 ');
    await field.press('Enter');
    await expect(page.locator('.xlsxv-grid')).toContainText('Fixture XLSX workbook');
    expect(server.requests).toMatchObject([{ range: 'bytes=0-0', sent: 1 }, { range: undefined, sent: bytes.length }]);
  } finally { await server.close(); }
});

for (const failure of ['404', 'CORS']) {
  test(`reports ${failure} failures for a remote XLSX source`, async ({ page }) => {
    const source = 'https://files.example.test/missing.xlsx?signature=opaque';
    await page.route(source, route => failure === '404' ? route.fulfill({ status: 404 }) : route.abort('failed'));
    await page.goto(`./?url=${encodeURIComponent(source)}&lang=en`);
    await expect(page.getByRole('alert')).toContainText(failure);
    await expect(page.locator('.wb-preview-title strong')).toHaveText('missing.xlsx');
    await expect(page.locator('.wb-status')).toHaveText('Preview failed');
    await expect(page.getByRole('alert')).not.toContainText('signature');
  });
}
