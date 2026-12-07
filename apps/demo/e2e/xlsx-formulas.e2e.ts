import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import JSZip from 'jszip';
import { createClockFormulaWorkbook } from '../../../packages/xlsx/test/fixtures/clock-formula-workbook.mjs';
import { createDatabaseFormulaWorkbook } from '../../../packages/xlsx/test/fixtures/database-formula-workbook.mjs';
import { createDataTableWorkbook } from '../../../packages/xlsx/test/fixtures/data-table-workbook.mjs';
import { createDefinedNameWorkbook } from '../../../packages/xlsx/test/fixtures/defined-name-workbook.mjs';
import { createDateFormulaWorkbook } from '../../../packages/xlsx/test/fixtures/date-formula-workbook.mjs';
import { createExternalReferenceWorkbook } from '../../../packages/xlsx/test/fixtures/external-reference-workbook.mjs';
import { createEuroConvertWorkbook, createFinanceFormulaWorkbook } from '../../../packages/xlsx/test/fixtures/finance-formula-workbook.mjs';
import { createFormulaWorkbook } from '../../../packages/xlsx/test/fixtures/formula-workbook.mjs';
import { createLookupFormulaWorkbook } from '../../../packages/xlsx/test/fixtures/lookup-formula-workbook.mjs';
import { createLocaleDateWorkbook } from '../../../packages/xlsx/test/fixtures/locale-date-workbook.mjs';
import { createNumericTextWorkbook } from '../../../packages/xlsx/test/fixtures/numeric-text-workbook.mjs';
import { createPivotQueryWorkbook } from '../../../packages/xlsx/test/fixtures/pivot-query-workbook.mjs';
import { createSharedFormulaWorkbook } from '../../../packages/xlsx/test/fixtures/shared-formula-workbook.mjs';
import { createCellFormatWorkbook, createCellStyleInformationWorkbook, createCellValueInformationWorkbook, createCellWidthWorkbook, createSheetInfoWorkbook } from '../../../packages/xlsx/test/fixtures/sheet-info-workbook.mjs';
import { createStructuredReferenceWorkbook } from '../../../packages/xlsx/test/fixtures/structured-reference-workbook.mjs';
import { createSumProductWorkbook } from '../../../packages/xlsx/test/fixtures/sum-product-workbook.mjs';
import { createByteTextWorkbook, createFilterXmlWorkbook, createLegacyCharacterWorkbook, createNumberToTextWorkbook, createPhoneticWorkbook, createTextFormulaWorkbook, createTextWidthWorkbook, createUnicodeFormulaWorkbook, createUrlFormulaWorkbook } from '../../../packages/xlsx/test/fixtures/text-formula-workbook.mjs';

const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

test('recalculates saved what-if tables without replacing workbook inputs', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'what-if.xlsx', mimeType,
    buffer: Buffer.from(await createDataTableWorkbook({ streamed: true })) });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(2, 1)).toHaveText('136');
  await expect(cell(3, 1)).toHaveText('5');
  await expect(cell(5, 6)).toHaveText('11');
  await expect(cell(5, 7)).toHaveText('99');
  await expect(cell(9, 5)).toHaveText('#N/A');
  await expect(cell(10, 5)).toHaveText('OK');
  await expect(cell(12, 5)).toHaveText('#REF!');
  await grid.evaluate(el => { el.scrollTop = el.scrollHeight; el.scrollLeft = el.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('13');
  await expect(final).toBeInViewport();
  await page.getByRole('button', { name: 'Model', exact: true }).click();
  await expect(cell(1, 1)).toHaveText('2');
});

test('recalculates GETPIVOTDATA from saved PivotTable results through the last Excel cell', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'saved-pivot.xlsx', mimeType, buffer: Buffer.from(await createPivotQueryWorkbook({ groupedItems: 40_000 }))
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, value] of ['63', '33', '10', '#N/A', '63', '#REF!', '#REF!', '5', '60', '#REF!', '997'].entries()) {
    await expect(at(1, index + 1)).toHaveText(value);
  }
  await expect(at(2, 1)).toHaveText('10');
  await expect(at(2, 2)).toHaveText('20');
  await expect(at(4, 1)).toHaveText('30');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16384)).toHaveText('7');
  await expect(at(1048576, 16384)).toBeInViewport();
});

test('recalculates PHONETIC from saved Japanese readings through the last Excel cell', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'phonetic.xlsx', mimeType, buffer: Buffer.from(await createPhoneticWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, value] of ['トウキョウト', 'トウキョウト', '#N/A', 'とうきょう 2026', 'Saved reading', 'Plain label', '#REF!', 'ハケンノマドグチ'].entries()) {
    await expect(at(1, index + 1)).toHaveText(value);
  }
  await expect(at(2, 1)).toHaveText('オオサカフ');
  await expect(at(2, 2)).toHaveText('オオサカフ');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Inputs', exact: true }).click();
  await expect(at(1, 1)).toHaveText('東京都');
  await expect(at(2, 1)).toHaveText('大阪府');
  await expect(at(1, 2).locator('ruby > span')).toHaveText(['東京', '都']);
  await expect(at(1, 2).locator('rt')).toHaveText(['トウキョウ', 'ト']);
  const inline = at(2, 2).locator('ruby').first();
  await expect(inline).toHaveAttribute('data-alignment', 'distributed');
  await expect(inline.locator('span')).toHaveText(['大', '阪']);
  await expect(inline.locator('span').first()).toHaveCSS('font-weight', '700');
  await expect(inline.locator('span').last()).toHaveCSS('font-weight', '400');
  await expect(inline.locator('rt')).toHaveText('オオサカ');
  await expect(inline.locator('rt')).toHaveCSS('font-size', '8px');
  await expect(inline.locator('rt')).toHaveCSS('color', 'rgb(18, 86, 135)');
  await expect.poll(() => inline.evaluate(ruby => {
    const base = ruby.querySelector('span')!.getBoundingClientRect();
    const reading = ruby.querySelector('rt')!.getBoundingClientRect();
    const cell = ruby.closest('td')!.getBoundingClientRect();
    return reading.top >= cell.top && reading.top < base.top && reading.bottom < (base.top + base.bottom) / 2;
  })).toBe(true);
  await expect(at(3, 2).locator('ruby')).toHaveAttribute('data-alignment', 'center');
  await expect(at(3, 2).locator('rt')).toHaveText('とうきょう');
  expect(await at(3, 2).evaluate(cell => {
    const copy = cell.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('rt').forEach(reading => reading.remove());
    return copy.textContent;
  })).toBe('[東京 2026]');
  await expect(at(4, 3).locator('rt')).toHaveText(['トウキョウ', 'ト']);
  await expect(at(4, 4)).toHaveText('東京都');
  await expect(at(4, 5)).toHaveText('東京都');
  await expect(at(5, 4).locator('rt')).toHaveText(['トウキョウ', 'ト']);
  await expect(at(5, 5)).toHaveText('東京都');
  await expect(at(6, 3)).toHaveText('東京都');
  await expect(at(6, 4).locator('rt')).toHaveText(['トウキョウ', 'ト']);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight * 1000 / 1048576; });
  const merged = grid.locator('[data-merge-ref="D500"]');
  await expect(merged.locator('rt')).toHaveText(['トウキョウ', 'ト']);
  await expect(at(500, 4)).toHaveCount(0);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16384).locator('ruby > span')).toHaveText('福岡');
  await expect(at(1048576, 16384).locator('rt')).toHaveText('フクオカ');
  await expect(at(1048576, 16384)).toBeInViewport();
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Results', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16384)).toHaveText('😀フクオカ');
  await expect(at(1048576, 16384)).toBeInViewport();
});

test('recalculates FILTERXML elements and attributes through the last Excel cell', async ({ page }) => {
  const requests: string[] = [];
  await page.route('https://example.invalid/**', route => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.setViewportSize({ width: 1600, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'filterxml.xlsx', mimeType, buffer: Buffer.from(await createFilterXmlWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [column, value] of ['12', 'North & West', '22', '#VALUE!', 'Saved XML value', '#REF!', '#VALUE!', 'North & West'].entries()) {
    await expect(at(1, column + 1)).toHaveText(value);
  }
  await expect(at(2, 2)).toHaveText('Prepared');
  await expect(at(4, 1)).toHaveText('#N/A');
  await expect(at(2, 8)).toHaveText('東京');
  await expect(at(3, 8)).toHaveText('South');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16383)).toHaveText('Far & Final');
  await expect(at(1048576, 16384)).toHaveText('55');
  expect(requests).toEqual([]);
});

test('uses saved external workbook values through the final Excel cell', async ({ page }) => {
  const externalRequests: string[] = [];
  await page.route('https://example.invalid/**', route => {
    externalRequests.push(route.request().url());
    return route.abort();
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'linked-cache.xlsx', mimeType, buffer: Buffer.from(await createExternalReferenceWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(page.locator('.xlsxv-sheet-tabs button')).toHaveText(['Summary', 'Data']);
  for (const [index, value] of ['22', 'TRUE', 'Saved & 中', '7', '#N/A', '#REF!', '999', '2'].entries()) {
    await expect(at(1, index + 1)).toHaveText(value);
  }
  await expect(at(2, 2)).toHaveText('#SPILL!');
  await expect(at(4, 1)).toHaveText('5');
  for (const [index, value] of ['7', 'TRUE', '#NAME?', '#VALUE!', '#VALUE!', '#REF!', '#VALUE!'].entries()) {
    await expect(at(5, index + 1)).toHaveText(value);
  }
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16384)).toHaveText('84');
  await expect(at(1048576, 16384)).toBeInViewport();
  expect(externalRequests).toEqual([]);
});

test('recalculates CELL format codes from styled and blank references', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'cell-formats.xlsx', mimeType, buffer: Buffer.from(await createCellFormatWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(at(1, 1)).toHaveText('C0-');
  await expect(at(1, 2)).toHaveText('F3()');
  await expect(at(1, 6)).toHaveText(',4');
  await expect(at(2, 3)).toHaveText('1');
  await expect(at(3, 1)).toHaveText('F3()');
  await expect(at(3, 2)).toHaveText('D5');
  await expect(at(3, 3)).toHaveText('G');
  await expect(at(3, 7)).toHaveText('G');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = at(1048576, 16384);
  await expect(final).toHaveText('P2-');
  await expect(final).toBeInViewport();
});

test('recalculates typed CELL values and coordinates through the last Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'cell-values.xlsx', mimeType, buffer: Buffer.from(await createCellValueInformationWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(at(1, 1)).toHaveText('1048576');
  await expect(at(1, 2)).toHaveText('16384');
  await expect(at(1, 3)).toHaveText('SKU-007');
  await expect(at(1, 6)).toHaveText('#N/A');
  await expect(at(2, 5)).toHaveText('b');
  await expect(at(2, 6)).toHaveText('v');
  await expect(at(3, 1)).toHaveText('Formula text');
  await expect(at(4, 2)).toHaveText('Beta');
  await expect(at(4, 3)).toHaveText('b');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = at(1048576, 16384);
  await expect(final).toHaveText('42');
  await expect(final).toBeInViewport();
});

test('recalculates CELL width, hidden columns and the default flag in a spill', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'cell-width.xlsx', mimeType, buffer: Buffer.from(await createCellWidthWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [row, values] of [[1, ['16', '8', '8', '0', '0', '1']],
    [2, ['FALSE', 'TRUE', '12', 'FALSE', '#REF!', '99']], [3, ['12', 'FALSE', 'FALSE']]] as const) {
    for (const [index, value] of values.entries()) await expect(at(row, index + 1)).toHaveText(value);
  }
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16384)).toHaveText('22');
});

test('recalculates CELL label prefixes and lock flags through the last Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'cell-style-information.xlsx', mimeType, buffer: Buffer.from(await createCellStyleInformationWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, value] of ['^', '"', '\\', '', "'", '', '', ''].entries()) {
    await expect(at(1, index + 1)).toHaveText(value);
  }
  for (const [index, value] of ['1', '0', '0', '1', '1', '0', '1', '0'].entries()) {
    await expect(at(2, index + 1)).toHaveText(value);
  }
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16383)).toHaveText("'");
  await expect(at(1048576, 16384)).toHaveText('0');
  await expect(at(1048576, 16384)).toBeInViewport();
});

test('recalculates sheet metadata through the last Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'sheet-info.xlsx', mimeType, buffer: Buffer.from(await createSheetInfoWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(at(1, 1)).toHaveText('1');
  await expect(at(1, 2)).toHaveText('4');
  await expect(at(1, 3)).toHaveText('3');
  await expect(at(1, 5)).toHaveText('4');
  await expect(at(2, 1)).toHaveText('4');
  await expect(at(3, 1)).toHaveText('#NAME?');
  await expect(at(3, 4)).toHaveText('#DIV/0!');
  await expect(at(4, 2)).toHaveText('1');
  await expect(at(4, 4)).toHaveText('4');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16384)).toHaveText('34');
  await expect(at(1048576, 16384)).toBeInViewport();
});

test('recalculates database formulas over sparse records through the last Excel cell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 730 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'database.xlsx', mimeType, buffer: Buffer.from(await createDatabaseFormulaWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(at(1, 1)).toHaveText('45');
  await expect(at(3, 1)).toHaveText('last shipment');
  await expect(at(3, 6)).toHaveText('included');
  await expect(at(3, 2)).toHaveText('#NUM!');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = at(1048576, 16384);
  await expect(last).toHaveText('20');
  await expect(last).toBeInViewport();
});

test('honors the saved Excel text compatibility at the end of a sheet', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 730 });
  await page.goto('./?view=preview&lang=en');
  const input = page.getByLabel('Import files', { exact: true });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [version, length, search, last] of [[2, '3', '2', '3|😀B'], [1, '4', '3', '4|😀']] as const) {
    await input.setInputFiles({ name: `unicode-${version}.xlsx`, mimeType, buffer: Buffer.from(await createUnicodeFormulaWorkbook(version)) });
    await expect(at(1, 1)).toHaveText(length);
    await expect(at(1, 7)).toHaveText(search);
    await expect(at(2, 3)).toHaveText('€');
    await expect(at(3, 3)).toHaveText('😀');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    await expect(at(1048576, 16384)).toHaveText(last);
    await expect(at(1048576, 16384)).toBeInViewport();
  }
});

test('recalculates legacy character codes in Mac and Windows workbooks', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  const input = page.getByLabel('Import files', { exact: true });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [application, first, next, euro] of [
    ['Microsoft Macintosh Excel', 'Ä', 'Ç', '219'], ['Microsoft Excel', '€', '‚', '128']
  ]) {
    await input.setInputFiles({
      name: `${application}.xlsx`, mimeType, buffer: Buffer.from(await createLegacyCharacterWorkbook(application))
    });
    await expect(at(1, 1)).toHaveText(first);
    await expect(at(1, 2)).toHaveText(euro);
    await expect(at(2, 3)).toHaveText(next);
    await expect(at(2, 4)).toHaveText('#VALUE!');
    await expect(at(3, 4)).toHaveText('#N/A');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    await expect(at(1048576, 16383)).toHaveText('130');
    await expect(at(1048576, 16384)).toHaveText(next);
    await expect(at(1048576, 16384)).toBeInViewport();
  }
});

test('recalculates ENCODEURL and a dependent hyperlink through the last Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'encoded-links.xlsx', mimeType, buffer: Buffer.from(await createUrlFormulaWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(at(1, 1)).toHaveText('North%20%26%20caf%C3%A9');
  await expect(at(2, 1)).toHaveText('%E6%9D%B1%E4%BA%AC%2F%F0%9F%98%80');
  await expect(at(2, 2)).toHaveText('%E6%9D%B1%E4%BA%AC%2F%F0%9F%98%80');
  await expect(at(3, 2)).toHaveText('#N/A');
  await expect(at(1, 4)).toHaveText('Saved%20result');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16383)).toHaveText('A%2BB%20%231');
  const link = at(1048576, 16384).getByRole('link', { name: 'Open encoded link' });
  await expect(link).toHaveAttribute('href', 'https://example.invalid/?q=A%2BB%20%231');
  await expect(link).toBeInViewport();
});

test('recalculates ASC, DBCS and JIS through the last Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'text-width.xlsx', mimeType, buffer: Buffer.from(await createTextWidthWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(at(1, 1)).toHaveText('ABC3 ｶﾞｯﾂﾎﾟｰｽﾞ');
  await expect(at(1, 2)).toHaveText('Ａ１ ガッツポーズ');
  await expect(at(1, 3)).toHaveText('ウ゛');
  await expect(at(1, 4)).toHaveText('Saved Ａ');
  await expect(at(2, 1)).toHaveText('ｰ｢ｶﾞ｣｡');
  await expect(at(2, 3)).toHaveText('パ');
  await expect(at(2, 4)).toHaveText('#N/A');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16383)).toHaveText('商品A99､ｶﾞﾗｽ');
  await expect(at(1048576, 16384)).toHaveText('商品Ａ９９、ガラス');
  await expect(at(1048576, 16384)).toBeInViewport();
});

for (const [locale, sharedLength] of [
  ['en-US', '4'], ['ja-JP', '5'], ['zh-CN', '7'], ['zh-TW', '6'], ['ko-KR', '7']
]) {
  test.describe(`byte-counted text in ${locale}`, () => {
    test.use({ locale, viewport: { width: 1440, height: 720 } });

    test('recalculates byte-oriented formulas through the final Excel cell', async ({ page }) => {
      await page.goto('./?view=preview&lang=en');
      await page.getByLabel('Import files', { exact: true }).setInputFiles({
        name: 'byte-text.xlsx', mimeType, buffer: Buffer.from(await createByteTextWorkbook())
      });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      const singleByte = locale === 'en-US';
      const row = singleByte ? ['4', '[Ａ]', '[中Z]', '[ｶ中Z]', '[Ａ*]', '4', '3']
        : ['6', '[ ]', '[ Z]', '[ ｶ ]', '[ * Z]', '6', '4'];
      for (const [column, value] of row.entries()) await expect(at(1, column + 1)).toHaveText(value);
      await expect(at(2, 1)).toHaveText(sharedLength);
      await expect(at(2, 3)).toHaveText('999');
      await expect(at(3, 3)).toHaveText(singleByte ? '[國]' : '[ ]');
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
      await expect(at(1048576, 16383)).toHaveText(singleByte ? '2' : '3');
      await expect(at(1048576, 16384)).toHaveText(singleByte ? '[A]' : '[ A]');
      await expect(at(1048576, 16384)).toBeInViewport();
    });
  });
}

test.describe('localized number-to-text formulas', () => {
  test.use({ locale: 'de-DE' });

  test('recalculates FIXED, BAHTTEXT and DOLLAR through the last Excel cell', async ({ page }) => {
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({
      name: 'number-to-text.xlsx', mimeType, buffer: Buffer.from(await createNumberToTextWorkbook())
    });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    await expect(at(1, 1)).toHaveText('1.230');
    await expect(at(1, 2)).toHaveText('ยี่สิบเอ็ดล้านเอ็ดบาทถ้วน');
    await expect(at(1, 3)).toHaveText('#VALUE!');
    await expect(at(1, 4)).toHaveText('1234,57');
    await expect(at(1, 5)).toHaveText('1.234,57 €');
    await expect(at(1, 6)).toHaveText('CA$7.00');
    await expect(at(2, 4)).toHaveText('0,25');
    await expect(at(2, 5)).toHaveText('0,25 €');
    await expect(at(4, 1)).toHaveText('0,25');
    await expect(at(4, 2)).toHaveText('ยี่สิบห้าสตางค์');
    await expect(at(5, 2)).toHaveText('#N/A');
    await expect(at(4, 3)).toHaveText('0,25 €');
    await expect(at(5, 3)).toHaveText('#N/A');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    await expect(at(1048576, 16382)).toHaveText('1,01 €');
    await expect(at(1048576, 16383)).toHaveText('1,01');
    await expect(at(1048576, 16384)).toHaveText('หนึ่งบาทหนึ่งสตางค์');
    await expect(at(1048576, 16384)).toBeInViewport();
  });
});

test('recalculates uncached financial formulas through the final Excel row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 730 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'loan.xlsx', mimeType, buffer: Buffer.from(await createFinanceFormulaWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  for (const [row, values] of [
    [1, ['-106.62', '1200.00', '1200.00', '12']],
    [3, ['-12', '-11.05', '-10.1']],
    [4, ['-94.62', '-95.56', '-96.52']],
    [5, ['-79.42', '-1200.00', '-105.56', '0.00', '#NUM!']],
    [7, ['5|0|11']],
    [9, ['9.09', '0.21', '0.21']],
    [10, ['21', '9.09']],
    [11, ['10.00', '0.21', '0.00']],
    [12, ['0.21', '0.21', '0.21']],
    [13, ['1.00', '1.00', '4.22', '4.08']],
    [14, ['#NUM!', '-91.67', '0']],
    [16, ['200.00', '333.33', '15845.10', '288.00', '259.20']],
    [17, ['480.00', '259.2', '51.84', '#NUM!', '#DIV/0!']],
    [19, ['2024-02-29', '2024-08-31', '32', '152', '184', '4']],
    [20, ['365', '182.5', '91.25']],
    [21, ['31', '147']],
    [22, ['95.04', '6.50', '11.82', '10.94']],
    [23, ['100.00', '82.64']],
    [24, ['5.35', '5.25', '3.86', '14.87']],
    [25, ['0', '1', '-0.5']],
    [26, ['1.125', '1.02', '#DIV/0!']],
    [27, ['10.00', '10.53', '95.00', '10.53', '1000.00', '50.00']],
    [28, ['91.67', '109.09', '110.61', '38.84']],
    [29, ['1.125', '1.0625']],
    [30, ['98.86', '10.00', '116.62']],
    [31, ['160.00', '80.00', '4.70']],
    [32, ['116.6167', '116.6181', '116.7605']],
    [33, ['127.90', '3.00', '132.81', '3.00']],
    [34, ['367.6117', '367.6315', '360.6673', '367.2681', '367.6117']],
    [35, ['6.00', '43.00', '-144.00']],
    [36, ['88', '5', '0', '0']]
  ] as const) {
    for (const [column, value] of values.entries()) await expect(at(row, column + 1)).toHaveText(value);
  }
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = at(1048576, 16384);
  await expect(at(1048576, 16377)).toHaveText('1584.00');
  await expect(at(1048576, 16378)).toHaveText('99.58');
  await expect(at(1048576, 16379)).toHaveText('971400.00');
  await expect(at(1048576, 16379)).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(at(1048576, 16380)).toHaveText('1200.00');
  await expect(at(1048576, 16380)).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(at(1048576, 16381)).toHaveText('1.00');
  await expect(at(1048576, 16382)).toHaveText('10.00');
  await expect(at(1048576, 16383)).toHaveText('9.09');
  await expect(at(1048575, 16382)).toHaveText('32384');
  await expect(at(1048575, 16383)).toHaveText('2024-08-31');
  await expect(at(1048575, 16383)).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(at(1048575, 16384)).toHaveText('11.44');
  await expect(at(1048575, 16384)).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(at(1048574, 16383)).toHaveText('100.00');
  await expect(at(1048574, 16383)).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(at(1048574, 16384)).toHaveText('8095.00');
  await expect(last).toHaveText('-1200.00');
  await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(last).toBeInViewport();
});

test('recalculates legacy currency conversions through the final Excel cell', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'currency-conversions.xlsx', mimeType, buffer: Buffer.from(await createEuroConvertWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) =>
    grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, result] of ['0.61', '0.15', '0.152', '0.29728616', '#VALUE!'].entries()) {
    await expect(at(index + 2, 4)).toHaveText(result);
  }
  await expect(at(2, 5)).toHaveText('99');
  await expect(at(3, 5)).toHaveText('#VALUE!');
  await expect(at(7, 4)).toHaveText('#NAME?');
  await expect(at(7, 5)).toHaveText('#NAME?');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = at(1_048_576, 16_384);
  await expect(last).toHaveText('613.55');
  await expect(last).toBeInViewport();
});

test('renders uncached SUMPRODUCT over sparse cross-sheet ranges through the final cell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 730 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'sum-product.xlsx', mimeType, buffer: Buffer.from(await createSumProductWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  for (const [index, value] of ['60', '10', '13', '#VALUE!', '#N/A', '777', '#REF!', '#REF!'].entries()) {
    await expect(at(1, index + 1)).toHaveText(value);
  }
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = at(1048576, 16384);
  await expect(last).toHaveText(String(16_380 * 1_048_576 - 1));
  await expect(last).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('evaluates Excel table references and saved filters through the final cell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 730 });
  await page.goto('./?view=preview&lang=zh');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'structured-references.xlsx', mimeType, buffer: Buffer.from(await createStructuredReferenceWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  for (const [column, value] of ['44', '32', '5', 'Qty', '32', '29', '3', '2', '32'].entries()) {
    await expect(at(1, column + 1)).toHaveText(value);
  }
  await expect(at(2, 1)).toHaveText('North|Quiet|West|Last');
  await expect(at(2, 6)).toHaveText('=[@Qty]*[@Price]');
  await expect(at(2, 9)).toHaveText('999');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16384)).toHaveText('76');
  await expect(at(1048576, 16384)).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
  await page.getByRole('button', { name: "Team's Ledger", exact: true }).click();
  await expect(at(3, 7)).toHaveText('10');
  await expect(at(5, 7)).toHaveText('8');
  await expect(grid.locator('tr[aria-rowindex="5"]')).toHaveCount(0);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(at(1048575, 7)).toHaveText('14');
  await expect(at(1048576, 7)).toHaveText('32');
});

test('renders formatted labels and sparse joins through the last Excel cell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 730 });
  await page.goto('./?view=preview&lang=zh');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'text-formulas.xlsx', mimeType, buffer: Buffer.from(await createTextFormulaWorkbook(true))
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  const firstRow = ['February 29, 2024', 'North · South · Far', 'R1C1|||R2C2', '=D3+1', '$1,234.57', '0'];
  for (const [column, value] of firstRow.entries()) await expect(at(1, column + 1)).toHaveText(value);
  await expect.poll(() => at(2, 1).textContent()).toBe('sku 04\n00321');
  await expect(at(2, 1)).toHaveCSS('white-space', 'pre-wrap');
  await expect(at(2, 2)).toHaveText('A|B|C|TRUE|0');
  await expect(at(2, 3)).toHaveText('#VALUE!');
  await expect.poll(() => at(2, 5).textContent()).toBe('4  17/50 ');
  await expect(at(2, 7)).toHaveText('a/b:c/d');
  await expect(at(3, 1)).toHaveText('alpha');
  await expect(at(3, 2)).toHaveText('Aurora');
  await expect(at(3, 3)).toHaveText('saved');
  await expect(at(4, 2)).toHaveText('missing');
  await expect(at(5, 2)).toHaveText('#DIV/0!');
  for (const [column, value] of ['aurora', '#VALUE!', 'saved', '1048571'].entries()) {
    await expect(at(6, column + 1)).toHaveText(value);
  }
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const last = at(1048576, 16384);
  await expect(last).toHaveText('North | South | Far | 12.50% | Deep');
  await expect(at(1048576, 16383)).toHaveText('SKU: DEEP / ARCHIVE');
  await expect(at(1048576, 16383)).toBeInViewport();
  await expect(last).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

for (const [locale, date1904, expected, criteria] of [
  ['en-US', false, '2024-01-02', ['11', '2|1|2', '1', '95', '2']],
  ['en-GB', true, '2024-02-01', ['17', '2|1|1', '1', '84', '2']]
] as const) {
  test.describe(`regional date formulas in ${locale}`, () => {
    test.use({ locale, timezoneId: 'UTC' });

    test('uses the browser date order for uncached cross-sheet formulas', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2024-12-31T23:59:55Z'));
      await page.setViewportSize({ width: 1280, height: 730 });
      await page.goto('./?view=preview&lang=zh');
      await page.getByLabel('导入文件', { exact: true }).setInputFiles({
        name: 'regional-dates.xlsx', mimeType, buffer: Buffer.from(await createLocaleDateWorkbook(date1904))
      });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      const firstRow = [expected, '16:30:00', '29', '2024-03-04', '2024-02-29 16:30:00', '2024-01-01'];
      for (const [column, value] of firstRow.entries()) await expect(at(1, column + 1)).toHaveText(value);
      await expect(at(2, 1)).toHaveText('2024-02-29');
      await expect(at(2, 2)).toHaveText('1');
      for (const [column, value] of criteria.entries()) await expect(at(3, column + 1)).toHaveText(value);
      await expect(at(4, 1)).toHaveText('05:00:00');
      for (const column of [2, 3, 4]) await expect(at(4, column)).toHaveText('TRUE');
      await page.clock.setFixedTime(new Date('2025-01-01T00:00:06Z'));
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect(at(2, 1)).toHaveText('#VALUE!');
      await expect(at(2, 2)).toHaveText('0');
      await expect(at(3, 3)).toHaveText('0');
      await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
      await expect(at(1048576, 16384)).toHaveText(expected);
      await expect(at(1048576, 16384)).toBeInViewport();
      await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
    });
  });
}

for (const [locale, numberValue, value] of [['en-US', '125', '1234'], ['de-DE', '1.25', '1.234']]) {
  test.describe(`numeric text formulas in ${locale}`, () => {
    test.use({ locale, timezoneId: 'UTC' });

    test('parses numeric text and formats uncached results through the final Excel cell', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 730 });
      await page.goto('./?view=preview&lang=zh');
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      const green = 'rgb(220, 252, 231)';
      const display = (number: string) => locale === 'de-DE' ? number.replace('.', ',') : number;
      for (const date1904 of [false, true]) {
        await page.getByLabel('导入文件', { exact: true }).setInputFiles({
          name: `numeric-text-${date1904 ? 1904 : 1900}.xlsx`, mimeType,
          buffer: Buffer.from(await createNumericTextWorkbook(date1904))
        });
        const firstRow = [display('2500.27'), display(numberValue), display(value), '2024-02-29 12:00', '71', '#VALUE!', display('0.0009')];
        for (const [index, text] of firstRow.entries()) await expect(at(1, index + 1)).toHaveText(text);
        await expect(at(2, 1)).toHaveText(display(date1904 ? '43889.5' : '45351.5'));
        await expect(at(2, 2)).toHaveText(display('2500.27'));
        await expect(at(3, 2)).toHaveText('3000');
        await expect(at(4, 2)).toHaveText('#N/A');
        await expect(at(2, 2)).toHaveCSS('background-color', green);
        await expect(at(3, 2)).toHaveCSS('background-color', green);
        for (const row of [2, 3]) {
          await expect(at(row, 5)).toHaveText(display('-0.250027'));
          await expect(at(row, 6)).toHaveText('#VALUE!');
          await expect(at(row, 7)).toHaveText('#N/A');
        }
        await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
        const last = at(1048576, 16384);
        await expect(last).toHaveText(display('6500.29'));
        await expect(last).toHaveCSS('background-color', green);
        await expect(last).toBeInViewport();
        await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
      }
    });
  });
}

test.describe('workbook clock rollover', () => {
  test.use({ timezoneId: 'America/New_York' });

  for (const date1904 of [false, true]) {
    test(`refreshes clock formulas and styles at local midnight (1904=${date1904})`, async ({ page }) => {
      await page.clock.install({ time: new Date('2024-01-02T04:59:38Z') });
      await page.setViewportSize({ width: 1290, height: 730 });
      await page.goto('./?view=preview');
      await page.getByLabel('导入文件', { exact: true }).setInputFiles({
        name: 'clock.xlsx', mimeType, buffer: Buffer.from(await createClockFormulaWorkbook(date1904))
      });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      const green = 'rgb(0, 128, 0)';
      await expect(at(1, 1)).toHaveText('2024-01-01');
      const initialTime = await at(1, 2).textContent();
      expect(initialTime).toMatch(/^2024-01-01 23:59:/);
      await expect(at(1, 5)).toHaveText('#DIV/0!');
      await expect(at(2, 1)).toHaveCSS('color', green);
      await expect(at(2, 2)).not.toHaveCSS('color', green);
      await expect(at(2, 4)).toHaveCSS('color', green);
      await expect(at(2, 5)).toHaveCSS('background-color', 'rgb(128, 128, 128)');
      await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
      await expect(at(1048576, 16383)).toHaveText('2024-01-01');
      await expect(at(1048576, 16384)).toHaveText(initialTime!);
      await page.clock.fastForward(30_000);
      await expect(at(1048576, 16383)).toHaveText('2024-01-02');
      await expect(at(1048576, 16384)).toHaveText(/^2024-01-02 00:00:/);
      await expect(at(1048576, 16384)).toBeInViewport();
      await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);

      await grid.evaluate(grid => { grid.scrollTop = grid.scrollLeft = 0; });
      await expect(at(1, 1)).toHaveText('2024-01-02');
      await expect(at(1, 3)).toHaveText('2024-01-03');
      await expect(at(1, 4)).toHaveText('2023-12-31');
      await expect(at(1, 5)).toHaveText('42');
      await expect(at(1, 6)).toHaveText('2023-12-31 06:00:00');
      await expect(at(2, 1)).not.toHaveCSS('color', green);
      await expect(at(2, 2)).toHaveCSS('color', green);
      await expect(at(2, 3)).toHaveCSS('color', green);
      await expect(at(2, 4)).not.toHaveCSS('color', green);
      await expect(at(2, 5)).toHaveCSS('background-color', 'rgb(0, 0, 0)');

      await page.clock.setSystemTime(new Date('2024-01-02T15:05:00Z'));
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect(at(1, 2)).toHaveText(/^2024-01-02 10:05:/);
      await page.clock.setSystemTime(new Date('2024-01-02T16:28:00Z'));
      await page.getByRole('button', { name: 'Clock Source', exact: true }).click();
      await page.getByRole('button', { name: 'Calendar', exact: true }).click();
      await expect(at(1, 2)).toHaveText(/^2024-01-02 11:28:/);
    });
  }

  test('uses the new day when a clock formula is first reached after midnight', async ({ page }) => {
    await page.clock.install({ time: new Date('2024-01-02T04:59:39Z') });
    await page.goto('./?view=preview');
    await page.getByLabel('导入文件', { exact: true }).setInputFiles({
      name: 'clock-offscreen.xlsx', mimeType, buffer: Buffer.from(await createClockFormulaWorkbook(false, { clockOffscreen: true }))
    });
    const grid = page.locator('.xlsxv-grid');
    await expect(grid.getByText('Static', { exact: true })).toBeVisible();
    await page.clock.fastForward(30_000);
    await expect(grid.getByText('Static', { exact: true })).toBeVisible();
    await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
    await expect(grid.locator('tr[aria-rowindex="1048577"] td[aria-colindex="16385"]')).toHaveText('2024-01-02');
  });
});

for (const analysisAddIn of [false, true]) test(`calculates dates, day counts, week numbers and workdays in both workbook epochs through the final cells${analysisAddIn ? ' with Analysis add-in names' : ''}`, async ({ page }) => {
  await page.goto('./?view=preview');
  await page.setViewportSize({ width: 1250, height: 730 });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  for (const date1904 of [false, true]) {
    await page.getByLabel('导入文件', { exact: true }).setInputFiles({
      name: date1904 ? 'calendar-1904.xlsx' : 'calendar-1900.xlsx', mimeType,
      buffer: Buffer.from(await createDateFormulaWorkbook(date1904, analysisAddIn))
    });
    const expected = ['2024-02-29', '2024-03-31', '4', '2024-02-29', '02:02:01', 'invalid'];
    for (const [index, value] of expected.entries()) await expect(at(1, index + 1)).toHaveText(value);
    await expect(at(1, 1)).toHaveCSS('color', 'rgb(0, 128, 0)');
    await expect(at(2, 1)).toHaveText(date1904 ? '0' : '1462');
    await expect(at(2, 2)).toHaveText(date1904 ? '6' : '7');
    const workingDays = ['3', '2024-03-05', '2024-02-29', '2', '2024-03-01', 'invalid weekend'];
    for (const [index, value] of workingDays.entries()) await expect(at(3, index + 1)).toHaveText(value);
    const weeks = ['1', '53', '1', date1904 ? '53' : '52', '20'];
    for (const [index, value] of weeks.entries()) await expect(at(4, index + 1)).toHaveText(value);
    for (const [index, value] of ['2', '1', '53', '#NUM!'].entries()) await expect(at(5, index + 1)).toHaveText(value);
    await expect(at(6, 4)).toHaveText('#N/A');
    await expect(at(7, 3)).toHaveText('#VALUE!');
    await expect(at(8, 1)).toHaveText('9');
    await expect(at(9, 1)).toHaveText(date1904 ? '53' : '52');
    for (const [index, value] of ['1', '2', '57.65%', '#NUM!', '17'].entries()) await expect(at(10, index + 1)).toHaveText(value);
    for (const [index, value] of ['4', '48', '1462', '0', '1', '1'].entries()) await expect(at(11, index + 1)).toHaveText(value);
    for (const [index, value] of ['0', '-1', '-2', '206', '66', '#NUM!'].entries()) await expect(at(12, index + 1)).toHaveText(value);
    const fractions = date1904 ? ['449.45%', '449.452555'] : ['449.66%', '449.657691'];
    for (const [index, value] of [...fractions, '#VALUE!', '#N/A', '#VALUE!', '#VALUE!'].entries()) {
      await expect(at(13, index + 1)).toHaveText(value);
    }
    for (const [index, value] of ['#VALUE!', '#VALUE!', '#VALUE!', '#VALUE!', '2024-01-29', '2024-01-31'].entries()) {
      await expect(at(14, index + 1)).toHaveText(value);
    }
    await expect(at(15, 1)).toHaveText('2024-02-29|2024-03-29');
    await expect(at(15, 2)).toHaveText('2024-02-29|2024-03-31');
    for (const [index, value] of ['00:00:00', '#NUM!', '00:59:59'].entries()) await expect(at(16, index + 1)).toHaveText(value);
    await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
    await expect(at(1048574, 16384)).toHaveText('#VALUE!');
    await expect(at(1048575, 16384)).toHaveText('366');
    await expect(at(1048575, 16384)).toHaveCSS('color', 'rgb(0, 128, 0)');
    await expect(at(1048576, 16381)).toHaveText('8.47%');
    await expect(at(1048576, 16381)).toHaveCSS('color', 'rgb(0, 128, 0)');
    await expect(at(1048576, 16382)).toHaveText('9');
    await expect(at(1048576, 16382)).toHaveCSS('color', 'rgb(0, 128, 0)');
    await expect(at(1048576, 16383)).toHaveText('2024-03-05');
    await expect(at(1048576, 16384)).toHaveText('2025-02-28 23:59:59');
    await expect(at(1048576, 16384)).toBeInViewport();
    await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
  }
});

test('evaluates uncached lookup formulas across named ranges and the final cell', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1330, height: 760 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'lookup.xlsx', mimeType, buffer: Buffer.from(await createLookupFormulaWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  for (const [index, value] of ['Pallet A', '20', '3', 'TRUE', '55', 'Tier B', '#N/A', 'none'].entries()) {
    await expect(at(1, index + 1)).toHaveText(value);
  }
  for (const [index, value] of ['#DIV/0!', '1048576', 'Tier B', 'Tier C', 'Middle', '777', 'Tier B', '200'].entries()) {
    await expect(at(2, index + 1)).toHaveText(value);
  }
  for (const [index, value] of ['TRUE', '=Rates!A1*2', '2', '75', '18', '=Rates!A1*2', '18'].entries()) {
    await expect(at(3, index + 1)).toHaveText(value);
  }
  for (const [index, value] of ['#N/A', 'Tier B', 'Tier C'].entries()) {
    await expect(at(4, index + 1)).toHaveText(value);
  }
  for (const [index, value] of ['#N/A', '4', '#REF!', '#VALUE!', 'Tier B', '#N/A'].entries()) {
    await expect(at(5, index + 1)).toHaveText(value);
  }
  for (const [index, value] of ['1', '3', '3', '#N/A', '#REF!', '1', '2', '3'].entries()) {
    await expect(at(6, index + 1)).toHaveText(value);
  }
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(at(1048576, 16380)).toHaveText('1048576');
  await expect(at(1048576, 16381)).toHaveText('1');
  await expect(at(1048576, 16382)).toHaveText('1048576');
  await expect(at(1048576, 16383)).toHaveText('120.00');
  await expect(at(1048576, 16384)).toHaveText('20.00');
  await expect(at(1048576, 16384)).toHaveCSS('color', 'rgb(0, 102, 68)');
  await expect(at(1048576, 16384)).toHaveCSS('font-weight', '700');
  await expect(at(1048576, 16384)).toBeInViewport();
  await page.getByRole('button', { name: "Team's Stock", exact: true }).click();
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; });
  await expect(at(1048576, 2)).toHaveText('20');
  expect(errors).toEqual([]);
});

test('evaluates uncached cross-sheet formulas through Excel’s final cell', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'cross-sheet-formulas.xlsx', mimeType, buffer: Buffer.from(await createFormulaWorkbook({ regression: true }))
  });
  const grid = page.locator('.xlsxv-grid'), table = grid.locator('table');
  const at = (row: number, col: number) => table.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(at(1, 1)).toHaveText('10');
  await expect(at(1, 2)).toHaveText('15');
  await expect(at(1, 3)).toHaveText('7.5');
  await expect(at(1, 4)).toHaveText('total: 15');
  await expect(at(1, 5)).toHaveText('safe');
  await expect(at(2, 1)).toHaveText('=Input!B1');
  await expect(at(2, 3)).toHaveText('#N/A');
  await expect(at(2, 5)).toHaveText('5');
  await expect(at(2, 7)).toHaveText('3.4');
  await expect(at(2, 8)).toHaveText('-3.2');
  await expect(at(2, 9)).toHaveText('#DIV/0!');
  for (const [column, value] of ['9', '6', '7.1', '-4', '-5', '-3.33', '#NUM!', '-3', '0.76428'].entries()) {
    await expect(at(3, column + 1)).toHaveText(value);
  }
  await expect(at(4, 1)).toHaveText('#VALUE!');
  await expect(at(4, 2)).toHaveText('#VALUE!');
  await expect(at(4, 4)).toHaveText('#VALUE!');
  await expect(at(4, 5)).toHaveText('#VALUE!');
  for (const [column, value] of ['5', '3', '5', '10', '4', '-1', '5.605', '3.1416', 'domain'].entries()) {
    await expect(at(5, column + 1)).toHaveText(value);
  }
  for (const [column, value] of ['120', '15', '90', '720', '#VALUE!', '#VALUE!'].entries()) {
    await expect(at(6, column + 1)).toHaveText(value);
  }
  for (const [column, value] of ['120', '220', '100', '1000', '#NUM!', '0'].entries()) {
    await expect(at(7, column + 1)).toHaveText(value);
  }
  for (const [column, value] of ['12', '12', '96', '#VALUE!', '#N/A'].entries()) {
    await expect(at(8, column + 1)).toHaveText(value);
  }
  for (const [column, value] of ['135', '#DIV/0!', '0.5', '1', '-2'].entries()) {
    await expect(at(9, column + 1)).toHaveText(value);
  }
  for (const [column, value] of ['00001010', '10', '7777777766', '0087', '#VALUE!', '#VALUE!', '0', '1'].entries()) {
    await expect(at(10, column + 1)).toHaveText(value);
  }
  await expect(at(11, 4)).toHaveText('03F2');
  for (const [column, value] of ['10+4j', '10-4j', '4', '#VALUE!', '#VALUE!', '20', '#NUM!'].entries()) {
    await expect(at(12, column + 1)).toHaveText(value);
  }
  await expect(at(13, 3)).toHaveText('2');
  for (const [column, value] of ['CDXCIX', 'LDVLIV', 'XDIX', 'VDIV', 'ID', '-49', '#VALUE!'].entries()) {
    await expect(at(14, column + 1)).toHaveText(value);
  }
  for (const [column, value] of ['81920', '#VALUE!', '#VALUE!', '20'].entries()) {
    await expect(at(15, column + 1)).toHaveText(value);
  }
  await expect(at(16, 1)).toHaveText('0');
  for (const [column, value] of ['0.5', '0.5', '0.841345', '0.97725', '1.041'].entries()) {
    await expect(at(17, column + 1)).toHaveText(value);
  }
  await expect(at(18, 1)).toHaveText('0.158655');
  for (const [column, value] of ['24', '#NUM!', '0.632121', '0.864665'].entries()) {
    await expect(at(19, column + 1)).toHaveText(value);
  }
  await expect(at(20, 1)).toHaveText('2');
  for (const [column, value] of ['1', '#NUM!', '0.124652', '0.615961', '0.31'].entries()) {
    await expect(at(21, column + 1)).toHaveText(value);
  }
  await expect(at(22, 1)).toHaveText('0.25');
  for (const [column, value] of ['0.75', '#NUM!', '0', '0.5'].entries()) {
    await expect(at(23, column + 1)).toHaveText(value);
  }
  await expect(at(24, 1)).toHaveText('0.5');
  for (const [column, value] of ['0.5', '#NUM!', '1', '2'].entries()) {
    await expect(at(25, column + 1)).toHaveText(value);
  }
  await expect(at(26, 1)).toHaveText('0.15625');
  for (const [column, value] of ['0.894601', '#NUM!', '0', '0.632121', '0.5'].entries()) {
    await expect(at(27, column + 1)).toHaveText(value);
  }
  await expect(at(28, 1)).toHaveText('0.632121');
  await grid.evaluate(grid => { grid.scrollTop = 400; });
  for (const [column, value] of ['0.76025', '#NUM!', '2.483328', '0.6625', '0.23975', '0.5', '0.76025'].entries()) {
    await expect(at(29, column + 1)).toHaveText(value);
  }
  await expect(at(30, 1)).toHaveText('0.04948');
  for (const [column, value] of ['0.371093', '0.028595', '0.028595', '0.028595', '0.000486'].entries()) {
    await expect(at(31, column + 1)).toHaveText(value);
  }
  await expect(at(32, 4)).toHaveText('0.284627');
  for (const [column, value] of ['1.221174', '0.1', '0.2', '0.7', '0.93522', '0.381802', '2.703924'].entries()) {
    await expect(at(33, column + 1)).toHaveText(value);
  }
  await expect(at(34, 1)).toHaveText('0');
  await expect(at(35, 1)).toHaveText('-0.105263');
  await expect(at(35, 3)).toHaveText('2.621053');
  await expect(at(35, 6)).toHaveText('32');
  await expect(at(38, 1)).toHaveText('206.944444');
  await expect(at(39, 3)).toHaveText('#N/A');
  await expect(at(41, 1)).toHaveText('4');
  for (const [column, value] of ['0.363261', '#NUM!', '0.465428', '1'].entries()) {
    await expect(at(42, column + 1)).toHaveText(value);
  }
  await expect(at(43, 1)).toHaveText('0.381424');
  for (const [column, value] of ['23', '23', '5', '4', '#NUM!'].entries()) {
    await expect(at(44, column + 1)).toHaveText(value);
  }
  await expect(at(45, 1)).toHaveText('5');
  for (const [column, value] of ['1', '1', '1260', '0.5', '0.5', '#NUM!'].entries()) {
    await expect(at(46, column + 1)).toHaveText(value);
  }
  await expect(at(47, 1)).toHaveText('0');
  await expect(at(47, 3)).toHaveText('1');
  await expect(at(47, 5)).toHaveText('#REF!');
  await expect(at(47, 6)).toHaveText('');
  await expect(at(47, 8)).toHaveText('042');
  await expect(at(47, 9)).toHaveText('#DIV/0!');
  await grid.evaluate(grid => { grid.scrollTop = 610; });
  for (const [column, value] of ['3', '0', '0', 'TRUE', 'TRUE', 'TRUE', '#REF!', '#DIV/0!'].entries()) {
    await expect(at(48, column + 1)).toHaveText(value);
  }
  await expect(at(49, 4)).toHaveText('FALSE');
  for (const [column, value] of ['2+j', '1.9, 2, TRUE, #N/A', '{1.9,2;TRUE,#N/A}', '#VALUE!', '#REF!', '"a""b"', '#VALUE!'].entries()) {
    await expect(at(50, column + 1)).toHaveText(value);
  }
  await expect(at(51, 1)).toHaveText('"2+j"');
  for (const [column, value] of ['0.223891', '#VALUE!', '#VALUE!', '-0.959754', '-0.472617', '0.421024', '0.421024'].entries()) {
    await expect(at(52, column + 1)).toHaveText(value);
  }
  await expect(at(53, 1)).toHaveText('-0.260052');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(at(1048572, 16384)).toHaveText('-0.242873');
  await expect(at(1048573, 16381)).toHaveText('{;;6}');
  await expect(at(1048573, 16382)).toHaveText('"6-j"');
  await expect(at(1048574, 16380)).toHaveText('4');
  await expect(at(1048574, 16381)).toHaveText('TRUE');
  await expect(at(1048574, 16382)).toHaveText('0.5');
  await expect(at(1048574, 16383)).toHaveText('126');
  await expect(at(1048574, 16384)).toHaveText('0.962074');
  await expect(at(1048575, 16380)).toHaveText('999');
  await expect(at(1048575, 16381)).toHaveText('IM');
  await expect(at(1048575, 16382)).toHaveText('42');
  await expect(at(1048575, 16383)).toHaveText('1260');
  await expect(at(1048575, 16384)).toHaveText('56');
  await expect(at(1048576, 16365)).toHaveText('12');
  await expect(at(1048576, 16366)).toHaveText('0.5');
  await expect(at(1048576, 16367)).toHaveText('0.880223');
  await expect(at(1048576, 16368)).toHaveText('0.23975');
  await expect(at(1048576, 16369)).toHaveText('0.77687');
  await expect(at(1048576, 16370)).toHaveText('4.5');
  await expect(at(1048576, 16371)).toHaveText('1.166667');
  await expect(at(1048576, 16372)).toHaveText('4');
  await expect(at(1048576, 16373)).toHaveText('12');
  await expect(at(1048576, 16374)).toHaveText('0.5');
  await expect(at(1048576, 16375)).toHaveText('6');
  await expect(at(1048576, 16376)).toHaveText('8+3j');
  await expect(at(1048576, 16377)).toHaveText('211106232532992');
  await expect(at(1048576, 16378)).toHaveText('FFFFFFFFFA');
  await expect(at(1048576, 16379)).toHaveText('135');
  await expect(at(1048576, 16380)).toHaveText('120');
  await expect(at(1048576, 16381)).toHaveText('1099511627776');
  await expect(at(1048576, 16382)).toHaveText('6.5');
  await expect(at(1048576, 16383)).toHaveText('1048577');
  await expect(at(1048576, 16384)).toHaveText('225.25');
  await expect(at(1048576, 16384)).toBeInViewport();
  await expect(table.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
  expect(await table.locator('.xlsxv-cell').count()).toBeLessThanOrEqual(2200);

  await page.getByRole('button', { name: 'Input', exact: true }).click();
  await expect(at(1, 1)).toHaveText('10');
  await expect(at(1, 2)).toHaveText('=Summary!A2');
  expect(await grid.evaluate(grid => [grid.scrollTop, grid.scrollLeft])).toEqual([0, 0]);
  await page.getByRole('button', { name: 'Summary', exact: true }).click();
  await expect(at(1048576, 16384)).toBeInViewport();
  await expect(at(1048576, 16384)).toHaveText('225.25');
  expect(errors).toEqual([]);
});

test('calculates CONCAT in the shipped formula sample after removing its cached values', async ({ page }) => {
  const zip = await JSZip.loadAsync(await readFile('apps/demo/public/samples/rich-xlsx-formulas.xlsx'));
  const path = 'xl/worksheets/sheet1.xml';
  const xml = await zip.file(path)!.async('string');
  const cached = /(<f>_xlfn\.CONCAT[^<]*<\/f>)<v>someone@example\.com<\/v>/g;
  expect([...xml.matchAll(cached)]).toHaveLength(2);
  zip.file(path, xml.replace(cached, '$1'));
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'uncached-formulas.xlsx', mimeType, buffer: await zip.generateAsync({ type: 'nodebuffer' })
  });
  await expect(page.locator('.xlsxv-cell[aria-colindex="2"]').filter({ hasText: 'someone@example.com' })).toHaveCount(2);
});

test('calculates shared formula followers in both axes while preserving cached values', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 900, height: 720 });
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'shared-formulas.xlsx', mimeType, buffer: Buffer.from(await createSharedFormulaWorkbook())
  });
  const grid = page.locator('.xlsxv-grid'), table = grid.locator('table');
  const at = (row: number, col: number) => table.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(at(2, 4)).toHaveText('57');
  await expect(at(2, 5)).toHaveText('90');
  await expect(at(2, 6)).toHaveText('76');
  await expect(at(3, 4)).toHaveText('99');
  await expect(at(3, 5)).toBeEmpty();
  await expect(at(3, 7)).toHaveText('=UNKNOWN(A3,"A2")');
  await expect(at(3, 10)).toHaveText('42');
  await expect(at(4, 4)).toHaveText('75');

  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(at(1048576, 16384)).toHaveText('12.00');
  await expect(at(1048576, 16384)).toBeInViewport();
  await expect(table.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
  expect(await table.locator('.xlsxv-cell').count()).toBeLessThanOrEqual(2200);

  await page.getByRole('button', { name: 'Rates 2026', exact: true }).click();
  await expect(at(2, 3)).toHaveText('14');
  await page.getByRole('button', { name: 'Summary', exact: true }).click();
  await expect(at(1048576, 16384)).toBeInViewport();
  await expect(at(1048576, 16384)).toHaveText('12.00');
  expect(errors).toEqual([]);
});

test('resolves XLSX defined names in both scopes and through Excel’s final cell', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto('./?view=preview');
  const input = page.getByLabel('导入文件', { exact: true });
  const source = { name: 'defined-names.xlsx', mimeType, buffer: Buffer.from(await createDefinedNameWorkbook()) };
  await input.setInputFiles(source);
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  await expect(at(1, 2)).toHaveText('5');
  await expect(at(1, 3)).toHaveText('24');
  await expect(at(1, 4)).toHaveText('21');
  await expect(at(1, 7)).toHaveText('99');
  await expect(at(2, 4)).toHaveText('31');
  await expect(at(2, 8)).toHaveText('64.2');
  await expect(at(3, 3)).toHaveText('12');
  await expect(at(3, 6)).toHaveText('21');
  for (const [index, value] of ['1', '6', '128', '0', '#VALUE!', '6'].entries()) {
    await expect(at(5, index + 1)).toHaveText(value);
  }
  await expect(at(5, 8)).toHaveText('2');
  await expect(at(6, 7)).toHaveText('6');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(at(1048576, 16384)).toHaveText('67.50');
  await expect(at(1048576, 16384)).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
  await page.getByRole('button', { name: "Rates O'Brien", exact: true }).click();
  await expect(at(1, 4)).toHaveText('3');
  await expect(at(1, 5)).toHaveText('2.5');
  await input.setInputFiles(source);
  await expect(page.getByRole('button', { name: 'Summary', exact: true })).toHaveClass(/is-active/);
  await expect(at(1, 3)).toHaveText('24');
  expect(errors).toEqual([]);
});
