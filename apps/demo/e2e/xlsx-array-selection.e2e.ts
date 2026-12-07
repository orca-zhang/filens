import { expect, test } from '@playwright/test';
import { createRichErrorWorkbook } from '../../../packages/xlsx/test/fixtures/worksheet-batches.mjs';
import { createAccumulationWorkbook, createArrayPredicateWorkbook, createArraySelectionWorkbook, createArraySpillWorkbook, createBlockedSpillWorkbook, createBroadcastWorkbook, createChoiceCriteriaWorkbook, createConditionalReferencesWorkbook, createConditionalSpillAggregateWorkbook, createCoordinateFormulaWorkbook, createCountBlankWorkbook,
  createDeferredRegexWorkbook, createDistinctRecordWorkbook, createFlattenSpillWorkbook, createFormulaDisplayWorkbook, createGroupByWorkbook, createImplicitIntersectionWorkbook, createIndexSelectorWorkbook, createIndirectArrayWorkbook, createInferredSpillWorkbook, createLambdaWorkbook, createLegacyScalarWorkbook, createLegacyTableLookupWorkbook, createMakeArrayWorkbook, createMapWorkbook, createMatrixWorkbook, createOffsetWorkbook, createOrderedConditionalWorkbook, createPivotByWorkbook, createReferenceInfoWorkbook, createReferenceOperatorsWorkbook, createRegexLookupWorkbook, createRegexWorkbook, createSequenceWorkbook, createSliceSpillWorkbook,
  createRandomWorkbook, createReverseSpillLookupWorkbook, createScalarFormulaRulesWorkbook, createSortSpillWorkbook, createStackSpillWorkbook, createTextSplitWorkbook, createTrimRangeWorkbook, createUniqueOptionWorkbook, createWorkdayArrayWorkbook, createWrapExpandWorkbook, createXlookupSpillWorkbook, createXmatchWorkbook } from '../../../packages/xlsx/test/fixtures/array-selection-workbook.mjs';

test('expands anchor-only XLSX spills through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'anchor-only-spills.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createInferredSpillWorkbook(true))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 3)).toHaveText('17179869184');
  await expect(cell(1, 4)).toHaveText('17179869184');
  await expect(cell(3, 5)).toHaveText('43');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await expect(cell(1, 1)).toHaveText('1');
  await expect(grid.locator('tr[aria-rowindex="3"]')).toHaveCount(0);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('17179869184');
  await expect(final).toBeInViewport();
});

test('recalculates blocked XLSX spills through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'blocked-spills.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createBlockedSpillWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, text] of ['#REF!', '#SPILL!', '#REF!', '2', '#REF!'].entries()) {
    await expect(cell(1, index + 1)).toHaveText(text);
  }
  await expect(cell(2, 1)).toHaveText('#SPILL!');
  await expect(cell(2, 3)).toHaveText('#SPILL!');
  const final = cell(1_048_576, 16_384);
  const scrollToEnd = () => grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await scrollToEnd();
  await expect(final).toHaveText('#SPILL!');
  await expect(final).toBeInViewport();
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await expect(cell(1, 1)).toHaveText('#SPILL!');
  await scrollToEnd();
  await expect(final).toHaveText('0');
  await expect(final).toBeInViewport();
});

test('displays saved XLSX rich errors through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'rich-errors.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRichErrorWorkbook({ large: true, storedMetadata: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, text] of ['#CALC!', '42', '#SPILL!', '#VALUE!', '#VALUE!', '2', 'kept', '#VALUE!'].entries()) {
    await expect(cell(1, index + 1)).toHaveText(text);
  }
  await expect(cell(3, 1)).toHaveText('2');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1_048_576, 16_384)).toHaveText('#CONNECT!');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
});

for (const mode of ['declared', 'anchor', 'zero']) test(`keeps XLSX random spill values stable through the final cell (${mode})`, async ({ page }) => {
  await page.clock.setFixedTime(new Date('2024-01-01T12:00:00Z'));
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'random.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRandomWorkbook(mode))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect.poll(async () => {
    const value = (await cell(1, 1).textContent())?.trim();
    return Boolean(value && Number(value) >= 0 && Number(value) < 1);
  }).toBe(true);
  await expect(cell(1, 2)).toHaveText(/^-[234]$/);
  await expect(cell(1, 3)).toHaveText('TRUE');
  await expect(cell(1, 4)).toHaveText('#NUM!');
  await expect(cell(1, 5)).toHaveText('0.125');
  await expect(cell(2, 2)).toHaveText('17179869184');
  await expect(cell(2, 1)).toHaveText(/^[1-9]\d+$/);
  const referenced = await cell(2, 1).textContent();
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  const first = cell(1, 1);
  await expect(first).toHaveText(/^\d+$/);
  const original = (await first.textContent())!;
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText(referenced!);
  await expect(final).toBeInViewport();
  const last = Number(await final.textContent());
  expect(last).toBeGreaterThanOrEqual(10);
  expect(last).toBeLessThanOrEqual(1_000_000);
  await grid.evaluate(element => { element.scrollTop = 0; element.scrollLeft = 0; });
  await expect(first).toHaveText(original);
});

test('loads the XLSX regex engine on demand and formats the final spill cell', async ({ page }) => {
  const engineRequests: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/pcre2.wasm')) engineRequests.push(request.url());
  });
  await page.goto('./?view=preview&lang=en');
  await expect(page.locator('.wb-status')).toHaveText('Preview ready');
  expect(engineRequests).toHaveLength(0);
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'regex.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRegexWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('TRUE');
  await expect(cell(1, 2)).toHaveText('a1 b! c3');
  await expect(cell(2, 1)).toHaveText('17');
  await expect(cell(2, 2)).toHaveText('42');
  await expect(cell(3, 1)).toHaveText('TRUE');
  await expect(cell(3, 2)).toHaveText('#VALUE!');
  await expect(cell(3, 3)).toHaveText('17');
  await expect(cell(4, 3)).toHaveText('#VALUE!');
  await expect(cell(3, 4)).toHaveText('2b');
  await expect(cell(3, 5)).toHaveText('2');
  await expect(cell(3, 6)).toHaveText('#N/A');
  expect(engineRequests).toHaveLength(1);

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('ID');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  expect(engineRequests).toHaveLength(1);
});

for (const [streamed, replace] of [[false, false], [true, false], [true, true]]) test(
  `shows XLSX saved values while PCRE2 is held (streamed=${streamed}, replace=${replace})`, async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  await page.route('**/pcre2.wasm', async route => {
    requests++;
    await held;
    await route.continue();
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const upload = page.getByLabel('Import files', { exact: true });
  try {
    await page.goto('./?view=preview&lang=en');
    await upload.setInputFiles({
      name: 'deferred-regex.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await createDeferredRegexWorkbook(streamed))
    });
    await expect.poll(() => requests).toBe(1);
    await expect(page.locator('.wb-status')).toHaveText('Opening file…');
    await expect(cell(1, 1)).toHaveText('Report ID17');
    await expect(cell(1, 2)).toHaveText('99');
    await expect(cell(1, 3)).toHaveAttribute('aria-busy', 'true');
    await expect(cell(1, 3)).toHaveText('…');
    if (replace) {
      await upload.setInputFiles({ name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('Replacement preview') });
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement preview');
      const response = page.waitForResponse('**/pcre2.wasm');
      release();
      expect((await response).ok()).toBe(true);
      await expect(grid).toHaveCount(0);
      await expect(page.locator('.wb-preview-stage')).toContainText('Replacement preview');
      return;
    }
    release();
    await expect(page.locator('.wb-status')).toHaveText('Preview ready');
    await expect(cell(1, 2)).toHaveText('99');
    await expect(cell(1, 3)).toHaveText('17');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    await expect(cell(1048576, 16384)).toHaveText('17');
    await expect(cell(1048576, 16384)).toBeInViewport();
    expect(requests).toBe(1);
  } finally { release(); }
});

test('loads PCRE2 only for regex lookup and searches sparse whole columns', async ({ page }) => {
  const engineRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/pcre2.wasm')) engineRequests.push(request.url());
  });
  await page.goto('./?view=preview&lang=en');
  const input = page.locator('.wb-upload input[type=file]');
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await input.setInputFiles({
    name: 'xmatch.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createXmatchWorkbook())
  });
  await expect(cell(7, 1)).toBeVisible();
  expect(engineRequests).toHaveLength(0);

  await input.setInputFiles({
    name: 'regex-lookup.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRegexLookupWorkbook())
  });
  await expect(cell(1, 1)).toHaveText('400');
  await expect(cell(1, 2)).toHaveText('1048576');
  await expect(cell(1, 3)).toHaveText('1');
  await expect(cell(2, 1)).toHaveText('7');
  await expect(cell(2, 2)).toHaveText('North');
  await expect(cell(3, 1)).toHaveText('missing');
  expect(engineRequests).toHaveLength(1);

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('South');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
});

test('calculates XLSX MAKEARRAY coordinates on demand through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'makearray.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createMakeArrayWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('15');
  await expect(cell(1, 2)).toHaveText('16');
  await expect(cell(2, 1)).toHaveText('25');
  await expect(cell(2, 2)).toHaveText('900');
  await expect(cell(1, 3)).toHaveText('956');
  await expect(cell(4, 1)).toHaveText('TRUE');
  await expect(cell(4, 2)).toBeEmpty();
  await expect(cell(5, 1)).toHaveText('#N/A');
  await expect(cell(5, 2)).toHaveText('end');
  await expect(cell(7, 1)).toHaveText('8');
  await expect(cell(7, 2)).toHaveText('-1');
  await expect(cell(7, 3)).toHaveText('2129919');

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(root => { root.scrollTop = root.scrollHeight; root.scrollLeft = root.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('1064960');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(final).toBeInViewport();
  const maxColumns = await grid.evaluate(root =>
    Math.max(20, Math.ceil(root.clientWidth / root.querySelector('.xlsxv-col-header')!.getBoundingClientRect().width) + 10));
  expect(await grid.locator('.xlsxv-col-header').count()).toBeLessThanOrEqual(maxColumns);
  expect(await grid.locator('.xlsxv-cell').count()).toBeLessThanOrEqual(maxColumns * 100);
});

test('cross-tabulates sparse XLSX columns and displays the final formatted cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'pivotby.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createPivotByWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 2)).toHaveText('Blue');
  await expect(cell(1, 3)).toHaveText('Red');
  await expect(cell(1, 7)).toHaveText('Region, Quarter');
  await expect(cell(2, 7)).toHaveText('N');
  await expect(cell(3, 7)).toHaveText('Q2');
  await expect(cell(5, 7)).toHaveText('5');
  await expect(cell(5, 8)).toHaveText('9');
  await expect(cell(3, 3)).toBeEmpty();
  await expect(cell(4, 4)).toHaveText('55');
  await expect(cell(6, 1)).toHaveText('90');
  await expect(cell(6, 2)).toHaveText('#N/A');
  await expect(cell(6, 7)).toHaveText('1');
  await expect(cell(7, 7)).toHaveText('#VALUE!');
  await expect(cell(8, 7)).toBeEmpty();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1010, 1001)).toHaveText('7');
  await expect(cell(1010, 1000)).toBeEmpty();
  await expect(cell(1010, 1001)).toBeInViewport();
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('45');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(final).toBeInViewport();
});

test('groups sparse XLSX columns, filters rows and shows totals through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'groupby.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createGroupByWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('South');
  await expect(cell(1, 3)).toHaveText('45');
  await expect(cell(2, 2)).toBeEmpty();
  await expect(cell(3, 2)).toHaveText('Blue');
  await expect(cell(5, 3)).toHaveText('10');
  await expect(cell(6, 1)).toHaveText('Grand Total');
  await expect(cell(6, 3)).toHaveText('55');
  await expect(cell(8, 1)).toHaveText('90');

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('45');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(final).toBeInViewport();
});

test('recalculates XLSX running totals and array reductions through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'accumulation.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createAccumulationWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(2, 2)).toHaveText('10');
  await expect(cell(5, 1)).toHaveText('30');
  await expect(cell(4, 2)).toHaveText('110');
  await expect(cell(6, 1)).toHaveText('6');
  await expect(cell(6, 2)).toHaveText('22');

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('10');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(final).toBeInViewport();
});

test('recalculates XLSX trim references through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'trim-range.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createTrimRangeWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('6');
  await expect(cell(1, 3)).toHaveText('7');
  await expect(cell(1, 4)).toHaveText('9');
  await expect(cell(1, 5)).toHaveText('6');
  await expect(cell(2, 2)).toHaveText('TRUE');
  await expect(cell(2, 4)).toHaveText('#N/A');
  await expect(cell(3, 3)).toHaveText('22');
  for (const [index, value] of ['300000', '5', '1500000', '300001', '6'].entries()) {
    await expect(cell(4, index + 1)).toHaveText(value);
  }
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('15');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(final).toBeInViewport();
});

test('recalculates XLSX lambda groups and sparse row aggregates through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'lambda-groups.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createLambdaWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('2');
  await expect(cell(3, 1)).toHaveText('1');
  await expect(cell(5, 3)).toHaveText('24');
  await expect(cell(7, 2)).toHaveText('120');
  await expect(cell(7, 3)).toHaveText('#NUM!');
  await expect(cell(9, 1)).toHaveText('137');
  await expect(cell(9, 2)).toHaveText('131');
  await expect(cell(9, 3)).toHaveText('130');
  await expect(cell(9, 4)).toHaveText('11');
  await expect(cell(13, 1)).toHaveText('8');
  await expect(cell(15, 1)).toHaveText('36');
  await expect(cell(15, 2)).toHaveText('30');
  await expect(cell(15, 3)).toHaveText('40');

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('130');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(final).toBeInViewport();
});

test('maps XLSX cell references and sparse arrays through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'map.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createMapWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(3, 1)).toHaveText('2');
  await expect(cell(2, 2)).toHaveText('0');
  await expect(cell(1, 3)).toHaveText('6');
  await expect(cell(5, 1)).toHaveText('68719477020');
  await expect(cell(5, 2)).toHaveText('1064960');

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('264');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(final).toBeInViewport();
});

test('wraps vectors and expands sparse XLSX arrays through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'wrap-and-expand.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createWrapExpandWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(2, 3)).toBeEmpty();
  await expect(cell(4, 2)).toHaveText('#REF!');
  await expect(cell(6, 2)).toHaveText('#N/A');
  for (const [index, value] of ['1', '1', '#NUM!', '#N/A'].entries()) await expect(cell(7, index + 1)).toHaveText(value);
  await expect(cell(10, 3)).toHaveText('FALSE');
  await expect(cell(12, 1)).toHaveText('50');
  await expect(cell(12, 2)).toHaveText('1.54619E+11');
  await expect(cell(13, 2)).toHaveText('36');

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1_048_576, 16_383)).toHaveText('11');
  await expect(cell(1_048_576, 16_384)).toHaveText('#NUM!');

  for (const [sheet, value] of [['Large Spill', '7'], ['Expand Spill', '9']]) {
    await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: sheet, exact: true }).click();
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const final = cell(1_048_576, 16_384);
    await expect(final).toHaveText(value);
    await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
    await expect(final).toBeInViewport();
  }
});

test('flattens sparse XLSX arrays in either order and displays the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'flatten-arrays.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createFlattenSpillWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 2)).toHaveText('#DIV/0!');
  await expect(cell(3, 2)).toBeEmpty();
  await expect(cell(3, 3)).toHaveText('#DIV/0!');
  await expect(cell(6, 1)).toHaveText('0');
  await expect(cell(9, 1)).toHaveText('TRUE');
  await expect(cell(5, 8)).toHaveText('-7');
  await expect(cell(10, 1)).toHaveText('4');
  await expect(cell(10, 2)).toHaveText('6');
  await expect(cell(11, 2)).toBeEmpty();
  await expect(cell(11, 3)).toHaveText('#DIV/0!');
  for (const [index, value] of ['0', 'Code', 'Code', '#VALUE!', '#REF!', '#DIV/0!', '#N/A'].entries()) {
    await expect(cell(12, index + 1)).toHaveText(value);
  }
  await expect(cell(13, 1)).toHaveText('#DIV/0!');
  await expect(cell(13, 2)).toHaveText('Code');
  await expect(cell(18, 1)).toHaveText('Code');
  await expect(cell(18, 2)).toHaveText('#VALUE!');

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('38');
  await expect(cell(1, 2)).toHaveText('1048573');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('33');
  await expect(cell(1_048_575, 16_383)).toHaveText('-7');
  await expect(cell(1_048_576, 16_383)).toHaveText('0');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('expands mismatched XLSX arrays and reads a sparse result through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'broadcast-arrays.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createBroadcastWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 2)).toHaveText('10');
  await expect(cell(3, 2)).toHaveText('30');
  await expect(cell(6, 2)).toHaveText('1100');
  await expect(cell(6, 3)).toHaveText('#N/A');
  await expect(cell(9, 3)).toHaveText('osl');

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('1080');
  await expect(cell(2, 1)).toHaveText('1064');
  await expect(cell(3, 1)).toHaveText('1080');
  await expect(cell(4, 1)).toHaveText('1.20259E+11');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1048576, 16383)).toHaveText('16');
  await expect(cell(1048576, 16384)).toHaveText('1064');
  await expect(cell(1048576, 16384)).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('recalculates INDEX array selectors through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview');
  await page.getByLabel('导入文件', { exact: true }).setInputFiles({
    name: 'index-selectors.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createIndexSelectorWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('4|5');
  await expect(cell(2, 2)).toHaveText('4');
  await expect(cell(3, 2)).toHaveText('4');
  await expect(cell(4, 2)).toHaveText('2');
  await expect(cell(5, 1)).toHaveText('11');
  await expect(cell(6, 1)).toHaveText('2');
  await expect(cell(7, 1)).toHaveText('#REF!');
  await expect(cell(8, 2)).toHaveText('9');

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('7');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(1048576, 16384);
  await expect(last).toBeInViewport();
  await expect(last).toHaveText('7');
  await expect(cell(1048576, 16383)).toHaveText('2');
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('recalculates IFS and SWITCH through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'ordered-conditions.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createOrderedConditionalWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const expected = [['first', 'red', '42'], ['FALSE', 'TRUE'], ['#N/A', '#N/A'], ['#N/A', 'missing'],
    ['zero', 'other', 'two', '#REF!', '#N/A']];
  for (const [row, values] of expected.entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(value);
  }

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText(String((1_048_576 * 16_383 - 2) * 3 + 77 + 99));
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(1_048_576, 16_384);
  await expect(last).toHaveText('99');
  await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(last).toBeInViewport();
});

test('recalculates reference and error information and aggregates a full-height XLSX spill', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'reference-info.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createReferenceInfoWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const expected = [['TRUE', '2', 'TRUE'], ['64', '4', '53'], ['4', '#N/A', '7']];
  for (const [row, values] of expected.entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(value);
  }
  const padding = ['FALSE', 'FALSE', 'TRUE', 'FALSE', 'TRUE', 'TRUE', 'FALSE', 'FALSE', '#N/A'];
  for (const [index, value] of padding.entries()) await expect(cell(index + 4, 3)).toHaveText(value);
  await expect(cell(13, 1)).toHaveText('1048574');
  await expect(cell(16, 3)).toHaveText('FALSE');
  await expect(cell(18, 1)).toHaveText('TRUE');

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 2)).toHaveText('9');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(cell(1_048_576, 1)).toHaveText('TRUE');
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  const last = cell(1_048_576, 16_384);
  await expect(last).toHaveText(String((1_048_576 * 16_382 - 2) * 4 + 81 + 441 + 66));
  await expect(last).toBeInViewport();
});

test('intersects sparse XLSX spill and union references through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'reference-operators.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createReferenceOperatorsWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const expected = [[String(2 * 1_048_575 + 21), '1', '2', '7'], ['#NULL!', '#REF!']];
  for (const [row, values] of expected.entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(value);
  }

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 2)).toHaveText('9');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(1_048_576, 16_384);
  await expect(last).toHaveText(String((1_048_576 * 16_382 - 2) * 2 + 39));
  await expect(last).toBeInViewport();
});

test('uses XLSX conditional references in range operators through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'conditional-references.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createConditionalReferencesWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const spillTotal = (1_048_576 * 16_382 - 2) * 2 + 30;
  const expected = [[String(spillTotal + 9), '7', 'TRUE'], [String(spillTotal), '2', '=NOTIMPLEMENTED(1)']];
  for (const [row, values] of expected.entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(value);
  }

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 2)).toHaveText('9');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(1_048_576, 16_384);
  await expect(last).toHaveText(String(2 * 1_048_575 + 40));
  await expect(last).toBeInViewport();
});

test('selects the formula row or column with implicit intersection through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'implicit-intersection.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createImplicitIntersectionWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const expected = [['#VALUE!', '8', '#N/A', '0'], ['12', '8', '12', '19'], ['42']];
  for (const [row, values] of expected.entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(value);
  }

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(2, 1)).toHaveText('12');
  await expect(cell(2, 2)).toHaveText('12');
  await expect(cell(2, 3)).toHaveText('12');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(1_048_576, 16_384);
  await expect(last).toHaveText('40');
  await expect(last).toBeInViewport();
});

test('renders Excel formula text from shared records and spilled references through the final cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'formula-display.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createFormulaDisplayWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('=@$G$7:$G$9');
  await expect(cell(1, 2)).toHaveText('=SORT($G$7:$G$10)');
  await expect(cell(2, 1)).toHaveText('=@(B1#%)');
  await expect(cell(2, 2)).toHaveText('=FUTURE("_xlpm.x",Table[_xlfn.SINGLE])');
  await expect(cell(3, 1)).toHaveText('=LET(x,C5:C8,x)');

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(1_048_576, 16_384);
  await expect(last).toHaveText('=@$G$7:$G$9');
  await expect(last).toBeInViewport();
});

test('recalculates XLSX matrices and renders sparse arrays through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'matrix.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createMatrixWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const row of [1, 4]) {
    await expect(cell(row, 1)).toHaveText('19');
    await expect(cell(row, 2)).toHaveText('22');
    await expect(cell(row + 1, 1)).toHaveText('43');
    await expect(cell(row + 1, 2)).toHaveText('50');
  }
  await expect(cell(7, 1)).toHaveText('-1.03079E+11');
  await expect(cell(8, 1)).toHaveText('#VALUE!');
  for (const [row, values] of [[10, ['-8', '#NUM!', '16384']], [11, ['0', '0.25']],
    [12, ['0.5', '0']], [14, ['1', '0']], [15, ['0', '1']]] as const) {
    for (const [index, expected] of values.entries()) await expect(cell(row, index + 1)).toHaveText(expected);
  }
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1_048_576, 16_383)).toHaveText('0');
  await expect(cell(1_048_576, 16_384)).toHaveText('1');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('16');
  await expect(cell(1, 2)).toHaveText('8');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1_048_576, 16_384)).toHaveText('16');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
});

test('recalculates scalar references and saved formula errors through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'scalar-formulas.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createScalarFormulaRulesWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const expected = [['60', '1', '8'], ['1', '5', '#REF!', '#REF!'], ['4', '4']];
  for (const [row, values] of expected.entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(value);
  }
  await expect(cell(4, 2)).toHaveText('7');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1_048_576, 16_384)).toHaveText('65');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
});

test('recalculates COUNTBLANK and formats the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'countblank.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createCountBlankWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const size = 1_048_576 * 16_384;
  const expected = [['4', '1048572', '3', '1'], ['1', '1048574', String(size - 1_048_578)]];
  for (const [row, values] of expected.entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(value);
  }

  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(cell(1_048_576, 2)).toHaveText('0');
  await expect(cell(1_048_576, 3)).toHaveText('19');
  await grid.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  const last = cell(1_048_576, 16_384);
  await expect(last).toHaveText(String(size - 6));
  await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(last).toBeInViewport();
});

test('recalculates lookup arrays through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'lookup-arrays.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createXmatchWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 2)).toHaveText('East');
  await expect(cell(1, 5)).toHaveText('2');
  await expect(cell(2, 2)).toHaveText('0');
  await expect(cell(2, 3)).toHaveText('TRUE');
  await expect(cell(4, 2)).toHaveText('#N/A');
  await expect(cell(5, 1)).toHaveText('1048576');
  await expect(cell(7, 2)).toHaveText('5');
  await expect(cell(8, 1)).toHaveText('2');
  await expect(cell(8, 2)).toHaveText('2');
  await expect(cell(8, 3)).toHaveText('#VALUE!');
  await expect(cell(9, 1)).toHaveText('4');
  await expect(cell(9, 2)).toHaveText('2');
  await expect(cell(9, 3)).toHaveText('missing');
  await expect(cell(10, 2)).toHaveText('first');
  await expect(cell(11, 2)).toHaveText('last');
  for (const [i, value] of ['2', '3', '4'].entries()) await expect(cell(12, i + 1)).toHaveText(value);
  for (const [i, value] of ['4', '2', '5'].entries()) await expect(cell(13, i + 1)).toHaveText(value);

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1_048_576, 16_382)).toHaveText('1048576');
  await expect(cell(1_048_576, 16_383)).toHaveText('5');
  await expect(cell(1_048_576, 16_384)).toHaveText('1048576');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText(String((1_048_576 * 16_383 - 3) * 4 + 1_048_576));
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('1048576');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('spills TEXTSPLIT fields and padding through the final Excel cell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 730 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'text-split.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createTextSplitWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(2, 5)).toHaveText('sku/saved/Harbor/Latitude//62/single/pad/pad');
  await expect(cell(2, 3)).toHaveText('saved');
  await expect(cell(3, 3)).toBeEmpty();
  await expect(cell(3, 5)).toHaveText('2');
  await expect(cell(4, 4)).toHaveText('pad');
  for (const [row, values] of [['Aurora', 'Bay', 'TRUE', '#DIV/0!', '#N/A'], ['Polar', '#VALUE!', '12.3', '#CALC!', '#N/A']].entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 5, column + 1)).toHaveText(value);
  }
  for (const [row, values] of [['AB', '#VALUE!'], ['X', ''], ['X', 'End'], ['x-a', '#VALUE!', '#REF!']].entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 7, column + 1)).toHaveText(value);
  }
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(1_048_575, 16_381)).toHaveText('Far');
  await expect(cell(1_048_576, 16_383)).toHaveText('Station');
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('End');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('evaluates XLSX formulas that consume FILTER and selected rows or columns through the final cell', async ({ page }) => {
  await page.setViewportSize({ width: 1370, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'array-selection.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createArraySelectionWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, expected] of ['28', '5', '2|3|2|5|7|5', '-', '90', '8'].entries()) {
    await expect(cell(1, index + 1)).toHaveText(expected);
  }
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('14');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('shows uncached XLSX array results in the visible grid and at the final coordinate', async ({ page }) => {
  await page.setViewportSize({ width: 1370, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'array-spill.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createArraySpillWorkbook({ richMetadata: 22000, dynamicMetadata: 24000, prefixedMetadata: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('3');
  await expect(cell(1, 2)).toHaveText('saved');
  await expect(cell(1, 5)).toHaveText('42');
  await expect(cell(2, 1)).toHaveText('8');
  await expect(cell(2, 1)).toHaveCSS('background-color', 'rgb(46, 46, 46)');
  await expect(cell(2, 2)).toHaveText('North');
  await expect(cell(2, 3)).toHaveText('-');
  await expect(cell(2, 5)).toHaveText('42');
  await expect(cell(2, 6)).toHaveText('North');
  await expect(cell(2, 7)).toHaveText('14');
  await expect(cell(4, 1)).toHaveText('999');
  await expect(cell(4, 2)).toHaveText('4.00');
  await expect(cell(4, 5)).toHaveText('#N/A');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('35');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('14');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('calculates XLSX SEQUENCE spills through the final coordinate without expanding the worksheet', async ({ page }) => {
  await page.setViewportSize({ width: 1370, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'sequences.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createSequenceWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('1');
  await expect(cell(1, 6)).toHaveText('210');
  await expect(cell(4, 5)).toHaveText('20');
  await expect(cell(6, 1)).toHaveText('700');
  await expect(cell(6, 4)).toHaveText('727.5');
  await expect(cell(7, 3)).toHaveText('4.5');
  await expect(cell(11, 1)).toHaveText('18');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('17178820608');
  await expect(cell(2, 1)).toHaveText('34357641215');
  await expect(cell(3, 1)).toHaveText('1048576');
  await expect(cell(4, 1)).toHaveText('34357641215');
  await expect(cell(5, 1)).toHaveText('34357641215');
  await expect(cell(6, 1)).toHaveText('TRUE|TRUE');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('17178820608');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('slices XLSX arrays and projects sparse DROP results through the last row and column', async ({ page }) => {
  await page.setViewportSize({ width: 1370, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'take-drop.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createSliceSpillWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 3)).toHaveText('1|South|6|Saved');
  await expect(cell(2, 2)).toHaveText('Saved');
  await expect(cell(5, 2)).toHaveText('South');
  await expect(cell(6, 1)).toHaveText('8');
  await expect(cell(8, 1)).toHaveText('#CALC!');
  for (const [index, value] of ['3', '4', '#CALC!', '#REF!', '#REF!'].entries()) {
    await expect(cell(10, index + 1)).toHaveText(value);
  }
  for (const [index, value] of ['7', '#VALUE!', '#VALUE!', '1048576'].entries()) {
    await expect(cell(11, index + 1)).toHaveText(value);
  }
  await expect(cell(12, 3)).toHaveText('#VALUE!');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1_048_576, 16_383)).toHaveText('16384');
  await expect(cell(1_048_576, 16_384)).toHaveText('17179869184');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('35');
  await expect(cell(2, 1)).toHaveText(String(1_048_576 * 16_383 - 5));
  await expect(cell(3, 1)).toHaveText('14');
  await expect(cell(4, 1)).toHaveText('21');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('14');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('stacks XLSX arrays and reads padded and sparse spill values through the final cell', async ({ page }) => {
  await page.setViewportSize({ width: 1370, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'stack.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createStackSpillWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 4)).toHaveText('3|North|10|7|South|99|8|North|pad');
  await expect(cell(2, 3)).toHaveText('99');
  await expect(cell(3, 3)).toHaveText('#N/A');
  await expect(cell(6, 2)).toHaveText('#N/A');
  await expect(cell(11, 1)).toHaveText('0');
  await expect(cell(14, 1)).toHaveText('');
  await expect(cell(17, 1)).toHaveText('4');
  await expect(cell(18, 1)).toHaveText('0');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  for (const [index, value] of ['35', '6', '14', '17'].entries()) await expect(cell(index + 1, 1)).toHaveText(value);
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('14');
  await expect(final).toBeInViewport();
  await expect(cell(1_048_576, 16_383)).toHaveText('0');
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('deduplicates XLSX rows across a sheet span and spills sparse records to the final column', async ({ page }) => {
  await page.setViewportSize({ width: 1370, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'distinct-records.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createDistinctRecordWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, value] of ['jeans', 'Shirt', 'coat', 'Hat'].entries()) await expect(cell(index + 1, 1)).toHaveText(value);
  for (const [index, value] of ['19', '15', '#REF!', 'jeans|JEANS|Hat', 'jeans|JEANS|Hat'].entries()) {
    await expect(cell(1, index + 4)).toHaveText(value);
  }
  await expect(cell(7, 1)).toHaveText('coat');
  await expect(cell(8, 1)).toHaveText('Hat');
  await expect(cell(8, 4)).toHaveText('HAt');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(9, 1)).toHaveText('17');
  await grid.evaluate(grid => { grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(6, 16_384)).toHaveText('0');
  await expect(cell(7, 16_384)).toHaveText('14');
  await expect(cell(7, 16_384)).toBeInViewport();
});

test('recalculates UNIQUE option arrays with typed errors through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'unique-options.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createUniqueOptionWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const expected = { 1: ['1', '#VALUE!', '0', '#VALUE!'], 2: ['0', '0', '0', '0'], 4: ['2', '0', '0'], 5: ['2', '0', '0'], 6: ['2'] };
  for (const [row, values] of Object.entries(expected)) {
    for (const [column, value] of values.entries()) await expect(cell(Number(row), column + 1)).toHaveText(value);
  }
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(1_048_576, 16_384);
  await expect(last).toBeInViewport();
  await expect(last).toHaveText('#REF!');
  await expect(cell(1_048_576, 16_383)).toHaveText('0');
});

test('aggregates matching repeated spill values through the final XLSX cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'conditional-spill.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createConditionalSpillAggregateWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [row, values] of [
    ['2097162', '2097153', '1048574'],
    ['2.000011444', '2.000004768', '1048574'],
    ['-3', '10', '#DIV/0!'],
    ['2', '1048574|1', '1'],
    ['954']
  ].entries()) {
    for (const [column, expected] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(expected);
  }
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toBeInViewport();
  await expect(final).toHaveText('2097153');
});

test('counts array criteria and chooses sparse columns through the final Excel cell', async ({ page }) => {
  await page.setViewportSize({ width: 1370, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'choice-criteria.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createChoiceCriteriaWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('3');
  await expect(cell(2, 1)).toHaveText('7');
  await expect(cell(5, 4)).toHaveText('North');
  await expect(cell(5, 5)).toHaveText('6');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  for (const [index, value] of ['11', '49', '1', '1048576', '1'].entries()) await expect(cell(index + 1, 1)).toHaveText(value);
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(1_048_576, 16_383)).toHaveText('0');
  await expect(cell(1_048_576, 16_384)).toHaveText('14');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('recalculates HLOOKUP and VLOOKUP arrays through the last cell', async ({ page }) => {
  await page.setViewportSize({ width: 1370, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'table-lookup-arrays.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createLegacyTableLookupWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const expected = [['5', '6', '8', '#DIV/0!', '#N/A'], ['10', '11'], ['20', '21'], ['TRUE', 'literal', 'TRUE'], ['33', '6']];
  for (const [row, values] of expected.entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(value);
  }
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('0');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = cell(1_048_576, 16_384);
  await expect(last).toBeInViewport();
  await expect(last).toHaveText('31');
  await expect(cell(1_048_576, 16_383)).toHaveText('2');
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('spills typed XLOOKUP results for scalar and array keys through the last cell', async ({ page }) => {
  await page.setViewportSize({ width: 1370, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'lookup-spill.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createXlookupSpillWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, expected] of ['Bea', 'Saved dept', 'FALSE', '0'].entries()) {
    await expect(cell(1, index + 1)).toHaveText(expected);
  }
  await expect(cell(1, 6)).toHaveText('Bea|Saved dept|FALSE|0');
  for (const [index, expected] of ['West', '9', '#N/A'].entries()) {
    await expect(cell(index + 3, 1)).toHaveText(expected);
  }
  await expect(cell(4, 6)).toHaveText('88');
  await expect(cell(5, 6)).toHaveText('Ops');
  await expect(cell(7, 2)).toHaveText('record');
  await expect(cell(9, 2)).toHaveText('FALSE');
  await expect(cell(9, 3)).toHaveText('missing');
  await expect(cell(10, 4)).toHaveText('#DIV/0!');
  await expect(cell(12, 1)).toHaveText('unlisted');
  await expect(cell(12, 2)).toHaveText('131');
  await expect(cell(16, 1)).toHaveText('Cy');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('138');
  await expect(cell(2, 1)).toHaveText('131');
  await expect(cell(3, 1)).toHaveText('7');
  await expect(cell(4, 1)).toHaveText('138');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('131');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('searches sparse XLSX spills backwards through the final row and column', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'reverse-spill-lookup.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createReverseSpillLookupWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('1048574');
  await expect(cell(1, 2)).toHaveText('1048574');
  await expect(cell(2, 1)).toHaveText('1048576|1048574|1048573|1048572');
  await expect(cell(2, 2)).toHaveText('16383|16381|16380');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill', exact: true }).click();
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toBeInViewport();
  await expect(final).toHaveText('1048574');
});

test('combines XLSX array predicates and recalculates months across a sparse spill', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'array-predicates.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createArrayPredicateWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, expected] of ['X3000-050', 'East', '43962', '4500'].entries()) {
    await expect(cell(1, index + 1)).toHaveText(expected);
  }
  await expect(cell(3, 1)).toHaveText('TRUE');
  await expect(cell(3, 3)).toHaveText('#N/A');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText(String(1_048_576 * 16_380 + 4));
  await expect(cell(1, 2)).toHaveText('1');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(1_048_576, 16_384)).toHaveText('5');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('recalculates XLSX workday arrays and reaches the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'workday-arrays.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createWorkdayArrayWorkbook(true))
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [column, expected] of ['43992', '43986', '43990'].entries()) {
    await expect(cell(1, column + 1)).toHaveText(expected);
  }
  for (const [column, expected] of ['2', '-1', '2', '0'].entries()) {
    await expect(cell(4, column + 1)).toHaveText(expected);
  }
  for (const [column, expected] of ['93504', '#NUM!', '#NUM!'].entries()) {
    await expect(cell(6, column + 1)).toHaveText(expected);
  }
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('4');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(1_048_576, 16_384)).toHaveText('4');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('spills row and column coordinates and resolves cell addresses through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'coordinate-arrays.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createCoordinateFormulaWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 3)).toHaveText('6');
  await expect(cell(2, 1)).toHaveText('22');
  await expect(cell(2, 2)).toHaveText('2');
  await expect(cell(3, 1)).toHaveText('Ledger!R1048576C16384');
  await expect(cell(3, 2)).toHaveText('131');
  await expect(cell(3, 3)).toHaveText('16384');
  await expect(cell(3, 4)).toHaveText('131');
  await expect(cell(4, 5)).toHaveText('16384');
  await expect(cell(6, 1)).toHaveText('1048576');
  await expect(cell(6, 7)).toHaveText('XFD1048576');
  await expect(cell(6, 8)).toHaveText('!XFD1048576');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('2097151');
  await expect(cell(2, 1)).toHaveText('32767');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; });
  await expect(cell(1_048_576, 4)).toHaveText('1048576');
  await grid.evaluate(grid => { grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(1_048_576, 16_384)).toHaveText('16384');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('resolves XLSX OFFSET names and spills at the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'offset.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createOffsetWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('255');
  await expect(cell(1, 2)).toHaveText('135');
  await expect(cell(2, 1)).toHaveText('10');
  await expect(cell(2, 4)).toHaveText('20');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('135');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(1_048_575, 16_384)).toHaveText('Station');
  await expect(cell(1_048_576, 16_383)).toHaveText('0');
  await expect(cell(1_048_576, 16_384)).toHaveText('131');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('counts ranges returned by INDIRECT arrays through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'indirect-ranges.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createIndirectArrayWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [row, column, text] of [[1, 1, '2'], [1, 2, '2'], [2, 2, '0'], [3, 2, '#REF!'],
    [1, 4, '2'], [1, 5, '0'], [2, 4, '0'], [2, 5, '1'], [4, 1, '3']] as const) {
    await expect(cell(row, column)).toHaveText(text);
  }
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('1');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1_048_576, 16_383)).toHaveText('2');
  await expect(cell(1_048_576, 16_384)).toHaveText('1');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('recalculates parity and CONCATENATE formulas through the final Excel cell', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({
    name: 'legacy-functions.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createLegacyScalarWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  const expected = [['FALSE', '#VALUE!', 'FALSE'], ['#VALUE!', '#VALUE!', '#VALUE!'], ['#VALUE!', '#VALUE!', '#VALUE!'],
    ['1x', '2', '#DIV/0!', '#N/A'], ['1'], ['TRUE', 'FALSE', 'TRUE']];
  for (const [row, values] of expected.entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(value);
  }
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('1');
  await expect(cell(1, 2)).toHaveText('!|83!');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(cell(1_048_576, 16_383)).toHaveText('!');
  await expect(cell(1_048_576, 16_384)).toHaveText('83!');
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('spills XLSX SORT and SORTBY results and reorders sparse full-height arrays', async ({ page }) => {
  await page.setViewportSize({ width: 1370, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'sort-spill.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createSortSpillWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 5)).toHaveText('Cy|Di|Ana|Bea|Eva');
  await expect(cell(5, 1)).toHaveText('0');
  await expect(cell(9, 3)).toHaveText('three');
  await expect(cell(13, 3)).toHaveText('Ana');
  await expect(cell(18, 3)).toHaveText('one');
  await page.locator('.xlsxv-sheet-tabs').getByRole('button', { name: 'Large Spill' }).click();
  await expect(cell(1, 1)).toHaveText('149');
  await expect(cell(1, 5)).toHaveText('8');
  await expect(cell(2, 1)).toHaveText('131');
  const size = 1_048_576 * 16_380;
  for (const [index, expected] of [149, size, size + 149, size - 4, 149].entries()) {
    await expect(cell(index + 5, 1)).toHaveText(String(expected));
  }
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('131');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});
