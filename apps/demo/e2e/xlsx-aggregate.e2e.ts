import { expect, test } from '@playwright/test';
import { createAggregateWorkbook, createFilteredAggregateWorkbook, createForecastTimelineWorkbook, createFrequencyWorkbook, createLinearRegressionWorkbook, createModeWorkbook, createPercentileWorkbook, createPowerSeriesWorkbook, createRankingWorkbook, createStatisticalFormulaWorkbook } from '../../../packages/xlsx/test/fixtures/aggregate-workbook.mjs';

test('recalculates XLSX forecasts, periods and timeline steps through the final cell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'forecast-timeline.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createForecastTimelineWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) =>
    grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, value] of ['3', '2', '#N/A', '#NUM!', '#N/A', '997'].entries()) {
    await expect(cell(1, index + 1)).toHaveText(value);
  }
  for (const [index, value] of ['3', '3', '#NUM!', '#REF!'].entries()) {
    await expect(cell(2, index + 1)).toHaveText(value);
  }
  for (const [index, value] of ['15', '12', '#REF!', '0', '0'].entries()) {
    await expect(cell(3, index + 1)).toHaveText(value);
  }
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(1_048_576, 16_383)).toHaveText('12');
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('3');
  await expect(final).toBeInViewport();
});

test('evaluates uncached AGGREGATE and logical formulas through the final XLSX row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'aggregate.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createAggregateWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) =>
    grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, value] of ['17', '8.5', '10', '40', '#DIV/0!', '997'].entries()) {
    await expect(cell(1, index + 1)).toHaveText(value);
  }
  await expect(cell(2, 2)).toHaveText(String(16_380 * 1_048_576));
  for (const [index, value] of ['TRUE', '#REF!', 'FALSE'].entries()) {
    await expect(cell(3, index + 1)).toHaveText(value);
  }
  await expect(cell(4, 1)).toHaveText('77');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(cell(1_048_576, 16_383)).toHaveText('TRUE');
  await expect(final).toHaveText('20');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('recalculates shared quotients and sparse power series through the final XLSX cell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'power-series.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createPowerSeriesWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) =>
    grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('0.707103');
  await expect(cell(1, 2)).toHaveText('#DIV/0!');
  await expect(cell(1, 3)).toHaveText('997');
  await expect(cell(2, 1)).toHaveText('-2');
  await expect(cell(3, 1)).toHaveText('4');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  for (const [index, value] of ['4', '13', '28', '-3'].entries()) {
    await expect(cell(1_048_576, 16_381 + index)).toHaveText(value);
  }
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
});

test('aggregates the visible rows of a large filtered XLSX array', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'filtered-aggregate.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createFilteredAggregateWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) =>
    grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  await expect(cell(1, 1)).toHaveText('22151225');
  await expect(cell(1, 2)).toHaveText('22151220');
  await expect(cell(1, 3)).toHaveText('22151220');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('22151220');
  await expect(final).toBeInViewport();
});

for (const [dateSystem, date1904, dateValues] of [
  [1900, false, ['1642', '2', '4568', '60']],
  [1904, true, ['180', '2', '182', '#VALUE!']]
] as const) {
  test(`recalculates XLSX statistical summaries and dates with the ${dateSystem} calendar`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('./?view=preview&lang=en');
    await page.locator('.wb-upload input[type=file]').setInputFiles({
      name: 'statistical-formulas.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await createStatisticalFormulaWorkbook(date1904))
    });
    const grid = page.locator('.xlsxv-grid');
    const cell = (row: number, column: number) =>
      grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    for (const [index, expected] of ['27.46391572', '26.05455814', '754.26666667', '678.84', '1320'].entries()) {
      await expect(cell(1, index + 1)).toHaveText(expected);
    }
    await expect.poll(async () => Number(await cell(2, 1).textContent())).toBeCloseTo(7 / 3, 12);
    await expect.poll(async () => Number(await cell(2, 2).textContent())).toBeCloseTo(14 / 9, 12);
    await expect(cell(2, 3)).toHaveText('3');
    await expect(cell(2, 5)).toHaveText('997');
    for (const [index, expected] of ['23.72', '6788.4', '1328.34588334', '1328.09316412', '8'].entries()) {
      await expect(cell(3, index + 1)).toHaveText(expected);
    }
    for (const [index, expected] of dateValues.entries()) await expect(cell(4, index + 1)).toHaveText(expected);
    await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
    await expect(cell(1_048_576, 16_382)).toHaveText('88');
    await expect(cell(1_048_576, 16_383)).toHaveText('176');
    const final = cell(1_048_576, 16_384);
    await expect(final).toHaveText('29.46391572');
    await expect(final).toBeInViewport();
  });
}

test('recalculates paired statistics and a weighted sum of squares through the last XLSX row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'linear-regression.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createLinearRegressionWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) =>
    grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, expected] of ['2', '2', '18', '1', '9.33333333', '14'].entries()) {
    await expect(cell(1, index + 1)).toHaveText(expected);
  }
  await expect(cell(2, 1)).toHaveText('997');
  await expect(cell(2, 2)).toHaveText('14');
  for (const [index, expected] of ['-138', '190', '62', '0', '2.04124145'].entries()) {
    await expect(cell(3, index + 1)).toHaveText(expected);
  }
  await expect(cell(4, 1)).toHaveText('001');
  await expect(cell(4, 2)).toHaveText('TRUE');
  await expect(cell(4, 3)).toHaveText('#NUM!');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(1_048_576, 16_380)).toHaveText('#NUM!');
  await expect(cell(1_048_576, 16_381)).toHaveText(String(16_384 * 1_048_576));
  await expect(cell(1_048_576, 16_382)).toHaveText('2');
  await expect(cell(1_048_576, 16_383)).toHaveText('20');
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('102');
  await expect(final).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('displays XLSX order statistics through the final spill cell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'percentiles.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createPercentileWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) =>
    grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [row, values] of [
    ['1.9', '1.5', '3.25', '1.25'], ['4', '2.5', '#NUM!', '997'],
    ['4', '#DIV/0!', '#N/A', '#REF!', '#DIV/0!'], ['4', '2', '#NUM!', '#NUM!']
  ].entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(value);
  }
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  for (const [index, value] of ['1', '2', '2', '4'].entries()) await expect(cell(1_048_576, 16_381 + index)).toHaveText(value);
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
});

test('displays XLSX tied ranks, interpolated percent ranks and sparse spill errors', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'ranks.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createRankingWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) =>
    grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [row, values] of [
    ['1', '1.5', '1', '0.5'], ['0.666', '0.6', '3', '#N/A', '997'], ['0.99999999', '1', '#N/A', '0.333']
  ].entries()) {
    for (const [column, value] of values.entries()) await expect(cell(row + 1, column + 1)).toHaveText(value);
  }
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  const ranks = ['8589934590.5', '#N/A', '17179869182.5', '17179869182.5'];
  for (const [index, rank] of ranks.entries()) await expect(cell(1_048_576, 16_381 + index)).toHaveText(rank);
  await expect(cell(1_048_576, 16_384)).toBeInViewport();
});

test('recalculates XLSX histograms and reads the overflow bin at the final grid cell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'histogram.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createFrequencyWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const cell = (row: number, column: number) =>
    grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, expected] of ['0', '2', '0', '1', '1'].entries()) {
    await expect(cell(index + 1, 1)).toHaveText(expected);
  }
  await expect(cell(2, 2)).toHaveText('17179869176');
  await expect(cell(3, 2)).toHaveText('4');
  await expect(cell(4, 2)).toHaveText('997');
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(1_048_575, 16_383)).toHaveText('0');
  await expect(cell(1_048_576, 16_383)).toHaveText('1');
  await expect(cell(1_048_575, 16_384)).toHaveText('0');
  const final = cell(1_048_576, 16_384);
  await expect(final).toHaveText('4');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('calculates tied XLSX modes over entire sheets and displays the final spill cell', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./?view=preview&lang=en');
  await page.locator('.wb-upload input[type=file]').setInputFiles({
    name: 'modes.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createModeWorkbook())
  });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) =>
    grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [column, expected] of ['9', '9', '9', '12', '997'].entries()) await expect(at(1, column + 1)).toHaveText(expected);
  await expect(at(2, 1)).toHaveText('#REF!');
  await expect(at(2, 2)).toHaveText('2');
  await expect(at(2, 3)).toHaveText('3');
  await expect(at(3, 1)).toHaveText('8|5');
  await expect(at(3, 3)).toHaveText('#N/A');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1_048_575, 16_384)).toHaveText('2');
  await expect(at(1_048_576, 16_383)).toHaveText('6');
  const final = at(1_048_576, 16_384);
  await expect(final).toHaveText('4');
  await expect(final).toBeInViewport();
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});
