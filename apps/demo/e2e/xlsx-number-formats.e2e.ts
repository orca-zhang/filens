import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createAccountingWorkbook } from '../../../packages/xlsx/test/fixtures/accounting-workbook.mjs';
import { createDbNumberWorkbook } from '../../../packages/xlsx/test/fixtures/db-number-workbook.mjs';
import { createEastAsianBuiltinWorkbook, createEastAsianCalendarWorkbook, createExtendedLocaleWorkbook, createPersianCalendarWorkbook, createSavedNumeralWorkbook, createThaiFormatWorkbook, createUmmAlQuraWorkbook, eastAsianBuiltinIds, eastAsianBuiltinText, savedNumeralFormats } from '../../../packages/xlsx/test/fixtures/extended-locale-workbook.mjs';
import { createLocalizedTextWorkbook } from '../../../packages/xlsx/test/fixtures/localized-text-workbook.mjs';
import { createClockCarryWorkbook, createDecimalAndClockFormatWorkbook, createFormattedWidthWorkbook, createFormulaGeneralWorkbook, createGeneralWidthWorkbook, createLargeGeneralWorkbook, createLastDayWorkbook, createNegativeTimeWorkbook, createNumberConditionsWorkbook, createNumberFormatWorkbook, createNumberSectionLiteralWorkbook, createTaggedGeneralWorkbook } from '../../../packages/xlsx/test/fixtures/number-format-workbook.mjs';
import { createRegionalNumberWorkbook } from '../../../packages/xlsx/test/fixtures/regional-number-workbook.mjs';
import { createSystemDateFormatWorkbook } from '../../../packages/xlsx/test/fixtures/system-date-format-workbook.mjs';

for (const [locale, expected] of Object.entries(eastAsianBuiltinText)) test.describe(`East Asian XLSX built-ins in ${locale}`, () => {
  test.use({ locale, viewport: { width: 1280, height: 900 } });
  test('formats all implied date and time styles and preserves the source serial', async ({ page }) => {
    const date1904 = locale === 'zh-TW' || locale === 'ko-KR';
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'east-asian-builtins.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await createEastAsianBuiltinWorkbook(date1904)) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    for (const [index, text] of expected.entries()) await expect(at(index + 1, 1)).toHaveText(text);
    await expect(at(1, 2)).toHaveText(date1904 ? '43889' : '45351');
    await expect(at(1, 3)).toHaveText('2024-02-29 14:30:45');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = at(1048576, 16384);
    await expect(last).toBeInViewport();
    await expect(last).toHaveText(expected[eastAsianBuiltinIds.indexOf(35)]);
    await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  });
});

for (const locale of ['th-TH', 'en-US']) test.describe(`Thai XLSX masks in ${locale}`, () => {
  test.use({ locale, viewport: { width: 1280, height: 720 } });
  test('renders Thai built-ins, explicit masks and conditional formatting', async ({ page }) => {
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'thai-formats.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await createThaiFormatWorkbook(locale === 'en-US')) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, column: number) =>
      grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    const thai = '๑,๒๓๔,๕๖๗.๕๐', date = '๒๙/๒/๒๕๖๗ ๑๔:๓๐:๔๕';
    await expect(at(1, 1)).toHaveText(locale === 'th-TH' ? thai : '1,234,567.50');
    await expect(at(1, 2)).toHaveText('๑๒๓.๕๐ R2');
    await expect(at(1, 3)).toHaveText(thai);
    if (locale === 'th-TH') {
      await expect(at(2, 1)).toHaveText('29/2/2567');
      await expect(at(3, 1)).toHaveText('38:30:45');
    }
    await expect(at(2, 2)).toHaveText('29/2/2024');
    await expect(at(2, 3)).toHaveText(date);
    await expect(at(3, 2)).toHaveText('๑๒๓.๔');
    await expect(at(3, 3)).toHaveText('2024');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = at(1_048_576, 16_384);
    await expect(last).toBeInViewport();
    await expect(last).toHaveText(date);
    await expect(last).toHaveCSS('color', 'rgb(0, 0, 255)');
    await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  });
});

for (const date1904 of [false, true]) {
  test(`carries rounded clock fields in the ${date1904 ? 1904 : 1900} date system`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'clock-carry.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createClockCarryWorkbook(date1904)) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    const expected = ['00:02:00', 'vendredi 1 mars 2024 00:00:00.00', '12:00:00 PM', '01:1.125'];
    for (const [index, text] of expected.entries()) {
      await expect(at(index + 1, 1)).toHaveText(text);
      await expect(at(index + 1, 2)).toHaveText(text);
    }
    await expect(at(5, 1)).toHaveText('86399.999');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = at(1048576, 16384);
    await expect(last).toBeInViewport();
    await expect(last).toHaveText('2024-03-01 00:00:00');
    await expect(last).toHaveCSS('color', 'rgb(0, 0, 255)');
    await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  });

  test(`shows the last day of 9999 in the ${date1904 ? 1904 : 1900} date system`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'last-day.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createLastDayWorkbook(date1904)) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    await expect(at(1, 1)).toHaveText('12/31/99 23:59');
    await expect(at(1, 2)).toHaveText('86399');
    await expect(at(1, 3)).toHaveText('9999-12-31 23:59:59.999');
    const nextDay = date1904 ? 2957004 : 2958466;
    const elapsed = [`${nextDay * 24}:00:00`, `${nextDay * 1440}:00.000`];
    for (const [index, text] of elapsed.entries()) {
      await expect(at(2, index * 2 + 1)).toHaveText(text);
      await expect(at(2, index * 2 + 2)).toHaveText(text);
    }
    await expect(at(2, 5)).toHaveText('86399.6');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = at(1048576, 16384);
    await expect(at(1048576, 16383)).toHaveText('vendredi 31 décembre 9999');
    await expect(last).toBeInViewport();
    await expect(last).toHaveText('9999-12-31 23:59:59');
    await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  });
}

test.describe('negative XLSX times', () => {
  test.use({ locale: 'en-US' });
  for (const date1904 of [false, true]) {
    test(`formats negative times in the ${date1904 ? 1904 : 1900} system through the final cell`, async ({ page }) => {
      await page.goto('./?view=preview&lang=en');
      await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'negative-time.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createNegativeTimeWorkbook(date1904)) });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      const clock = date1904 ? '-2:00' : '#';
      const expected = [clock, date1904 ? clock : '#VALUE!', '-2', date1904 ? '-36:00:00' : '#', '0.08'];
      for (const [index, text] of expected.entries()) await expect(at(1, index + 1)).toHaveText(text);
      await expect(at(1, 1).locator('.xlsxv-number-fill')).toHaveCount(date1904 ? 0 : 1);
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
      const last = at(1048576, 16384);
      await expect(last).toBeInViewport();
      await expect(last).toHaveText(clock);
      await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
      await expect(last.locator('.xlsxv-number-fill')).toHaveCount(date1904 ? 0 : 1);
    });
  }
});

test('fills cells rejected by all number-format conditions', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'number-conditions.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createNumberConditionsWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  for (const [index, text] of ['#', '1000', '(25)', 'ID item', '(2.50)', 'zero', 'ID item'].entries()) {
    await expect(at(1, index + 1)).toHaveText(text);
  }
  await expect(at(1, 2)).toHaveCSS('color', 'rgb(0, 0, 255)');
  await expect(at(1, 3)).toHaveCSS('color', 'rgb(255, 0, 0)');
  const fill = (row: number, col: number) => at(row, col).locator('.xlsxv-number-fill');
  await expect(at(2, 1)).toHaveText('#');
  for (const row of [1, 2]) {
    await expect(fill(row, 1)).toBeVisible();
    expect(await fill(row, 1).evaluate(element => getComputedStyle(element, '::after').backgroundImage)).toContain('data:image/png');
  }
  expect((await fill(2, 1).boundingBox())!.width).toBeGreaterThan((await fill(1, 1).boundingBox())!.width * 3);
  await expect(at(3, 1)).toHaveText('10');
  await expect(at(3, 2)).toHaveText('1000');
  await expect(at(3, 3)).toHaveText('(2.50)');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  await expect(at(1048576, 16384)).toHaveText('#');
  await expect(at(1048576, 16384)).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  await expect(fill(1048576, 16384)).toBeInViewport();
});

for (const [locale, decimal] of [['en-US', '.'], ['de-DE', ',']]) {
  test.describe(`calculated XLSX General values in ${locale}`, () => {
    test.use({ locale, viewport: { width: 1280, height: 720 } });
    test('uses rounded display text for best-fit and keeps full precision for later formulas', async ({ page }) => {
      await page.goto('./?view=preview&lang=en');
      await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'formula-general.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createFormulaGeneralWorkbook()) });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
      const width = (column: number) => grid.locator(`.xlsxv-col-header[aria-colindex="${column + 1}"]`)
        .evaluate(element => parseFloat(element.style.width));
      for (const [index, text] of [`0${decimal}3`, `0${decimal}3`, `0${decimal}30000000000000004`,
        `0${decimal}30000000000000004`, `0${decimal}3000`, 'raw'].entries()) {
        await expect(at(1, index + 1)).toHaveText(text);
      }
      await expect(at(3, 1)).toHaveText(`0${decimal}3`);
      await expect(at(3, 2)).toHaveText(`0${decimal}8`);
      await expect.poll(async () => await width(3) - await width(1)).toBeGreaterThan(60);
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
      const last = at(1048576, 16384);
      await expect(last).toBeInViewport();
      await expect(last).toHaveText(`0${decimal}3`);
      await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
    });
  });
}

test.describe('XLSX General format in narrow columns', () => {
  test.use({ locale: 'de-DE', viewport: { width: 1280, height: 720 } });
  test('fits General numbers to the source width and leaves calculations intact', async ({ page }) => {
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'general-width.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createGeneralWidthWorkbook()) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    await expect(at(1, 1)).toHaveText(/^12,\d{1,3}$/);
    await expect(at(1, 2)).toHaveText(/^#+$/);
    await expect(at(1, 3)).toHaveText('12,3456789');
    await expect(at(1, 4)).toHaveText('123456789');
    await expect(at(1, 5)).toHaveText(/^1(?:,\d+)?E\+08$/);
    await expect(at(1, 6)).toHaveText('TRUE');
    await expect(at(2, 1)).toHaveText(/^#+$/);
    await expect(at(2, 5)).toHaveText(/^1(?:,2)?E-07$/);
    await expect(at(3, 1)).toHaveText('123456789');
    await expect(at(3, 5)).toHaveText('12,3457');
    await expect(at(4, 5)).toHaveText('123456789');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = at(1048576, 16384);
    await expect(last).toBeInViewport();
    await expect(last).toHaveText(/^-1(?:,\d+)?E\+08$/);
    await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  });

  test('uses scientific General display for 12-digit integers even in wide cells', async ({ page }) => {
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'general-large.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createLargeGeneralWorkbook()) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    const first = ['99999999999', '1E+11', '-1,23457E+11', '1,23457E+11', '123456789012,5000',
      '123456789012', '2,46914E+11', /^1(?:,\d{1,4})?E\+11$/, /^#+$/, '1E+11'];
    for (const [index, expected] of first.entries()) await expect(at(1, index + 1)).toHaveText(expected);
    const fitted = grid.locator('.xlsxv-col-header[aria-colindex="11"]');
    const width = await fitted.evaluate(element => Number.parseFloat((element as HTMLElement).style.width));
    expect(width).toBeGreaterThan(20);
    expect(width).toBeLessThan(80);
    await expect(at(2, 1)).toHaveText('TRUE');
    await expect(at(2, 2)).toHaveText('1');
    await expect(at(2, 3)).toHaveText('-1,23457E+11');
    await expect(at(3, 1)).toHaveText('1E+12');
    await expect(at(3, 1)).toHaveAttribute('colspan', '2');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = at(1048576, 16384);
    await expect(last).toBeInViewport();
    await expect(last).toHaveText('-1,23457E+11');
    await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  });

  test('fits locale-tagged General values and preserves the selected numeral system', async ({ page }) => {
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'tagged-general.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createTaggedGeneralWorkbook()) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    await expect(at(1, 1)).toHaveText(/^12,\d{1,5}$/);
    await expect(at(1, 2)).toHaveText(await at(1, 1).textContent() ?? '');
    await expect(at(1, 3)).toHaveText(/^١٢,[٠-٩]{1,5}$/);
    await expect(at(1, 4)).toHaveText('1,23457E+11');
    await expect(at(1, 5)).toHaveText('١E+١١');
    for (const cell of [at(1, 2), at(1, 3), at(1, 5)]) {
      expect(await cell.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const style = getComputedStyle(element);
        return range.getBoundingClientRect().width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
          <= element.clientWidth + 1;
      })).toBe(true);
    }
    await expect(at(1, 6)).toHaveText('€123,45');
    await expect(at(1, 7)).toHaveText('1');
    await expect(at(2, 3)).toHaveText(/^١(?:,[٠-٩]{1,4})?E\+١١$/);
    await expect(at(2, 7)).toHaveText('123456789012');
    await expect(at(2, 8)).toHaveText('0,3');
    await expect(at(3, 1)).toHaveText('12,3456789');
    await expect(at(3, 1)).toHaveAttribute('colspan', '3');
    await expect(at(4, 1)).toHaveText(await at(1, 3).textContent() ?? '');
    await expect(at(4, 1)).toHaveCSS('color', 'rgb(0, 0, 255)');
    await expect(at(4, 2)).toHaveText('1,25');
    await expect(at(4, 3)).toHaveText('TRUE');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const last = at(1048576, 16384);
    await expect(last).toBeInViewport();
    await expect(last).toHaveText(/^-١(?:,[٠-٩]{1,4})?E\+١١$/);
    await expect(last).toHaveCSS('color', 'rgb(255, 0, 0)');
    await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
  });
});

test('fills narrow XLSX dates and amounts without changing formulas or best-fit widths', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'formatted-width.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createFormattedWidthWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  for (const [row, column] of [[1, 1], [1, 2], [1, 7], [2, 1], [3, 1]]) {
    await expect(at(row, column)).toHaveText('#');
    const fill = at(row, column).locator('.xlsxv-number-fill');
    await expect(fill).toBeVisible();
    expect(await fill.evaluate(element => getComputedStyle(element, '::after').backgroundImage)).toContain('data:image/png');
  }
  for (const cell of [at(1, 3), at(1, 4), at(1, 6), at(1, 9), at(2, 2), at(2, 5)]) {
    await expect(cell).toHaveText('2024-02-29');
  }
  await expect(at(1, 5)).toHaveText('TRUE');
  await expect(at(1, 8)).toHaveText('1');
  await expect(at(1, 8).locator('.xlsxv-number-fill')).toBeVisible();
  const bestFit = grid.locator('.xlsxv-col-header[aria-colindex="7"]');
  await expect.poll(() => bestFit.evaluate(element => parseFloat(element.style.width))).toBeGreaterThan(65);

  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const clippedMerge = grid.locator('[data-merge-ref="A1048575"]');
  await expect(clippedMerge).not.toHaveAttribute('aria-colindex', '2');
  await expect(clippedMerge).toHaveText('2024-02-29');
  await expect(at(1048576, 16383)).toContainText('1,234.56');
  const last = at(1048576, 16384);
  await expect(last).toBeInViewport();
  await expect(last).toHaveText('#');
  await expect(last).toHaveCSS('background-color', 'rgb(220, 252, 231)');
});

for (const [locale, amount, currency, date, percent, scientific, clock, bothEpochs] of [
  ['en-US', '1,234.57', '1,234.57 €', 'Thursday, 29/02/2024', '28.5 %', '1.22E+07'],
  ['ja-JP', '1,234.57', '1,234.57 €', '木曜日, 2月 29, 2024', '28.5 %', '1.22E+07', undefined, true],
  ['zh-CN', '1,234.57', '1,234.57 €', '星期四, 二月 29, 2024', '28.5 %', '1.22E+07', undefined, true],
  ['ko-KR', '1,234.57', '1,234.57 €', '목요일, 2월 29, 2024', '28.5 %', '1.22E+07', undefined, true],
  ['de-DE', '1.234,57', '1.234,57 €', 'Donnerstag, 29.02.2024', '28,5\u00a0%', '1,22E+07'],
  ['fr-FR', '1\u202f234,57', '1\u202f234,57\u00a0€', 'jeudi, 29/02/2024', '28,5\u00a0%', '1,22E+07'],
  ['es-ES', '1.234,57', '1.234,57 €', 'jueves, 29/02/2024', '28,5 %', '1,22E+07'],
  ['it-IT', '1.234,57', '€ 1.234,57', 'giovedì, 29/02/2024', '28,5%', '1,22E+07'],
  ['pt-BR', '1.234,57', 'R$ 1.234,57', 'quinta-feira, 29/02/2024', '28,5%', '1,22E+07'],
  ['pt-PT', '1\u00a0234,57', '1\u00a0234,57 €', 'quinta-feira, 29/02/2024', '28,5 %', '1,22E+07'],
  ['nl-NL', '1.234,57', '€ 1.234,57', 'donderdag, 29-02-2024', '28,5%', '1,22E+07', '1:29 PM'],
  ['sv-SE', '1\u00a0234,57', '$1\u00a0234,57', 'torsdag, 2024-02-29', '28,5\u00a0%', '1,22E+07', '1:29 EM'],
  ['el-GR', '1.234,57', '1.234,57 €', 'Πέμπτη, 29/02/2024', '28,5%', '1,22E+07', '1:29 ΜΜ', true],
  ['nb-NO', '1\u00a0234,57', '1\u00a0234,57 kr', 'torsdag, 29/02/2024', '28,5%', '1,22E+07', '13:29', true],
  ['cs-CZ', '1\u00a0234,57', '1\u00a0234,57 Kč', '29. 02. 2024', '28,5%', '1,22E+07', '13:29', true],
  ['sk-SK', '1\u00a0234,57', '1\u00a0234,57 €', 'štvrtok, 29/02/2024', '28,5%', '1,22E+07', '13:29', true],
  ['ro-RO', '1.234,57', '1.234,57 lei', 'joi, 29.02.2024', '28,5%', '1,22E+07', '13:29', true],
  ['bg-BG', '1\u00a0234,57', '1\u00a0234,57 лв.', 'четвъртък, 29/02/2024', '28,5%', '1,22E+07', '13:29', true],
  ['uk-UA', '1\u00a0234,57', '1234,57 ₴', 'четвер, 29.02.2024', '28,5%', '1,22E+07', '13:29', true],
  ['sl-SI', '1.234,57', '1.234,57 €', 'četrtek, 29.02.2024', '28,5%', '1,22E+07', '13:29', true],
  ['hr-HR', '1.234,57', '1.234,57 USD', 'četvrtak, 29.02.2024.', '28,5%', '1,22E+07', '13:29', true],
  ['lt-LT', '1\u00a0234,57', '1\u00a0234,57 €', 'ketvirtadienis, 2024-02-29', '28,5%', '1,22E+07', '13:29', true],
  ['lv-LV', '1\u00a0234,57', '1\u00a0234,57 €', 'Ceturtdiena, 29.02.2024.', '28,5%', '1,22E+07', '13:29', true],
  ['et-EE', '1\u00a0234,57', '1\u00a0234,57 €', 'neljapäev, 29.02.2024', '28,5%', '1,22E+07', '13:29', true],
  ['da-DK', '1.234,57', '1.234,57 kr.', '29-02-24', '28,5%', '1,22E+07', '13:29', true],
  ['fi-FI', '1\u00a0234,57', '1\u00a0234,57 €', 'torstai, 29.2.2024', '28,5%', '1,22E+07', '13:29', true],
  ['hu-HU', '1\u00a0234,57', '1\u00a0234,57 Ft', '2024.02.29.', '28,5%', '1,22E+07', '1:29 du.', true],
  ['pl-PL', '1\u00a0234,57', '1\u00a0234,57 zł', '24-02-29', '28,5%', '1,22E+07', '1:29 PM', true],
  ['tr-TR', '1.234,57', '₺1.234,57', 'Perşembe, 29/02/24', '%28,5', '1,22E+07', '13:29:00', true],
  ['ru-RU', '1\u00a0234,57', '1\u00a0234,57 €', 'четверг, 29.02.2024', '28,5 %', '1,22E+07', '37:29:00']
] as const) {
  test.describe(`TEXT format arguments in ${locale}`, () => {
    test.use({ locale, viewport: { width: 1320, height: 740 } });
    for (const date1904 of bothEpochs ? [false, true] : [false]) {
      test(`evaluates referenced masks through the final cell in the ${date1904 ? 1904 : 1900} date system`, async ({ page }) => {
        await page.goto('./?view=preview&lang=en');
        await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'localized-text.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          buffer: Buffer.from(await createLocalizedTextWorkbook(locale, date1904)) });
        const grid = page.locator('.xlsxv-grid');
        const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
        for (const [index, text] of [amount, currency, date, percent, 'Saved 1,234.57 €', amount].entries()) {
          await expect.poll(() => at(1, index + 1).textContent()).toBe(text);
        }
        if (clock) await expect(at(1, 7)).toHaveText(clock);
        await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
        const last = at(1048576, 16384);
        await expect(last).toBeInViewport();
        await expect.poll(() => last.textContent()).toBe(scientific);
      });
    }
  });
}

for (const locale of ['de-DE', 'ru-RU']) {
  test.describe(`regional XLSX separators for ${locale}`, () => {
    test.use({ locale });
    test('formats the visible values and TEXT while retaining source literals and arithmetic', async ({ page }) => {
      await page.setViewportSize({ width: 1420, height: 740 });
      await page.goto('./?view=preview&lang=en');
      await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'regional-numbers.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createRegionalNumberWorkbook()) });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
      const group = locale === 'de-DE' ? '.' : '\u00a0';
      const amount = `1${group}234,56`;
      const contents = (row: number, column: number) => at(row, column).textContent();
      await expect.poll(() => contents(1, 1)).toBe(amount);
      await expect.poll(() => contents(1, 2)).toBe(amount);
      expect(await contents(1, 3)).toBe(`2${group}469,12`);
      expect(await contents(1, 4)).toBe(`v1.2, total ${amount}.`);
      expect(await contents(1, 5)).toBe('2024.02.29');
      expect(await contents(1, 6)).toContain(`1${group}234,50`);
      await expect(at(1, 6).locator('.xlsxv-number-fill')).toHaveCount(1);
      expect(await contents(1, 7)).toBe('1234.56');
      expect(await contents(1, 8)).toBe('5,25');
      expect(await contents(1, 9)).toBe('1,2 e+ 3');
      await expect(at(1, 9).locator('.xlsxv-number-pad')).toHaveCount(2);
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
      const last = at(1048576, 16384);
      await expect(last).toBeInViewport();
      await expect.poll(() => contents(1048576, 16384)).toBe(`1${group}239,81 Q1.2`);
      await expect(last).toHaveCSS('color', 'rgb(255, 0, 0)');
    });
  });
}

test('keeps literal at signs and comparisons in number sections, formulas and differential styles', async ({ page }) => {
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'section-literals.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createNumberSectionLiteralWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
  for (const [index, text] of ['@125', '125', '00123', '@125', '[<2] 125', '-124'].entries()) {
    await expect(at(1, index + 1)).toHaveText(text);
  }
  await expect(at(1, 1)).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(at(1, 2)).toHaveCSS('color', 'rgb(0, 0, 255)');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = at(1048576, 16384);
  await expect(last).toBeInViewport();
  await expect(last).toHaveText('@124');
  await expect(last).toHaveCSS('color', 'rgb(255, 0, 0)');
});

for (const [locale, decimal, group, month, weekday] of [['en-US', '.', ',', 'May', 'Wednesday'], ['de-DE', ',', '.', 'Mai', 'Mittwoch']]) {
  test.describe(`XLSX decimal and clock masks in ${locale}`, () => {
    test.use({ locale, viewport: { width: 1280, height: 720 } });
    test('displays compound decimals, digit reservations and mixed date and clock fields in cells and TEXT', async ({ page }) => {
      await page.goto('./?view=preview&lang=en');
      await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'decimal-and-clock.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from(await createDecimalAndClockFormatWorkbook()) });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      for (const [index, value] of [`1${group}000${group}000${decimal}00`, `010000${decimal}`, '2 02 02 02', '7 07 07 07'].entries()) {
        await expect(at(index + 1, 1)).toHaveText(value);
        await expect(at(index + 1, 2)).toHaveText(value);
      }
      await expect(at(5, 1)).toHaveText(`759 759 7${month} 7${month}`);
      await expect(at(5, 2)).toHaveText(`759 759 7${month} 7${month}`);
      await expect(at(12, 1)).toHaveText(`759 7${month} ${weekday}`);
      await expect(at(12, 2)).toHaveText(`759 7${month} ${weekday}`);
      const compound = `1.2${decimal}3/0`;
      await expect(at(6, 1)).toHaveText(compound);
      await expect(at(6, 2)).toHaveText(compound);
      const scientific = `1${decimal}2. e+ 3`;
      for (const [row, value] of [[7, ` 1-2${decimal}3· `], [8, scientific], [9, '1  1/5'],
        [10, '1 2/ divisor 9'], [11, '003 016/113']] as const) {
        await expect.poll(() => at(row, 1).textContent()).toBe(value);
        await expect.poll(() => at(row, 2).textContent()).toBe(value);
      }
      await expect(at(7, 1).locator('.xlsxv-number-pad')).toHaveCount(2);
      await expect(at(7, 2).locator('.xlsxv-number-pad')).toHaveCount(0);
      const widthDifference = await at(7, 1).evaluate(cell => {
        const digit = document.createElement('span');
        digit.style.display = 'inline-block';
        digit.textContent = '0';
        cell.append(digit);
        const width = digit.getBoundingClientRect().width;
        digit.remove();
        const padWidth = cell.querySelector('.xlsxv-number-pad')!.getBoundingClientRect().width;
        return Math.abs(padWidth - width);
      });
      expect(widthDifference).toBeLessThan(0.25);
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
      await expect(at(1048576, 16376)).toHaveText('1 2/ divisor 9');
      const fraction = at(1048576, 16377);
      await expect(fraction).toHaveText('1 2/ divisor 9');
      await expect(fraction).toHaveCSS('color', 'rgb(255, 0, 0)');
      await expect.poll(() => at(1048576, 16378).textContent()).toBe(scientific);
      await expect.poll(() => at(1048576, 16379).textContent()).toBe(scientific);
      await expect(at(1048576, 16379).locator('.xlsxv-number-pad')).toHaveCount(2);
      await expect(at(1048576, 16379)).toHaveCSS('color', 'rgb(0, 255, 0)');
      await expect(at(1048576, 16381)).toHaveText(compound);
      await expect(at(1048576, 16382)).toHaveText(compound);
      await expect(at(1048576, 16382)).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(at(1048576, 16383)).toHaveText(`000001${decimal}`);
      const last = at(1048576, 16384);
      await expect(last).toBeInViewport();
      await expect(last).toHaveText(`000001${decimal}`);
      await expect(last).toHaveCSS('color', 'rgb(102, 51, 153)');
    });
  });
}

test('fits accounting symbols, repeated glyphs and reserved spacing to source widths', async ({ page }) => {
  await page.setViewportSize({ width: 1060, height: 780 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'accounting.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createAccountingWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  const slot = (row: number, col: number) => at(row, col).locator('.xlsxv-number-fill');
  const width = (row: number, col: number) => slot(row, col).evaluate(element => element.getBoundingClientRect().width);
  await expect(at(1, 1)).toHaveText('$1,234.50');
  await expect(at(2, 1)).toHaveText('$(1,234.50)');
  await expect(at(3, 1)).toHaveText('$-');
  expect(await width(1, 2) - await width(1, 1)).toBeCloseTo(84, 0);
  expect(await width(1, 1)).toBeGreaterThan(10);
  const amountRight = (row: number) => at(row, 1).evaluate(cell => {
    const node = Array.from(cell.querySelector('.xlsxv-number-layout')!.childNodes).find(item => item.textContent?.includes('1,234.50'))!;
    const range = cell.ownerDocument.createRange();
    range.selectNodeContents(node);
    range.setEnd(node, node.textContent!.indexOf('1,234.50') + '1,234.50'.length);
    return range.getBoundingClientRect().right;
  });
  expect(Math.abs(await amountRight(1) - await amountRight(2))).toBeLessThan(1);
  await expect(at(3, 1).locator('.xlsxv-number-pad')).toHaveCount(4);
  expect(await at(3, 1).locator('.xlsxv-number-pad').nth(1).evaluate(element => element.clientWidth)).toBeGreaterThan(6);
  await expect(at(4, 1)).toHaveText('Note');
  await expect(at(4, 1).locator('.xlsxv-number-fill')).toHaveCount(0);

  await expect(at(1, 3)).toHaveText('€12.30');
  await expect(at(1, 3)).toHaveCSS('color', 'rgb(255, 0, 0)');
  const glyphs = await slot(1, 3).evaluate(span => {
    const paint = getComputedStyle(span, '::after');
    return { image: paint.backgroundImage, count: parseFloat(paint.width) / parseFloat(paint.backgroundSize) };
  });
  expect(glyphs.image).toMatch(/^url\("data:image\/png;base64,/);
  expect(glyphs.count).toBeGreaterThan(3);
  expect(glyphs.count).toBeCloseTo(Math.round(glyphs.count), 2);
  await expect(at(1, 4)).toHaveText('ID Label');
  await expect(at(1, 4).getByText('Label', { exact: true })).toHaveCSS('color', 'rgb(0, 51, 153)');
  await expect(at(1, 5).locator('.xlsxv-number-layout > .xlsxv-conditional-icon')).toHaveCount(1);
  expect(await width(1, 5)).toBeLessThan(await width(1, 1));

  const merge = grid.locator('[data-merge-ref="A5"]');
  const fill = merge.locator('.xlsxv-number-fill');
  const mergedWidth = await fill.evaluate(span => span.getBoundingClientRect().width);
  expect(mergedWidth).toBeGreaterThan(6000);
  await expect(merge).toHaveAttribute('aria-colindex', '2');
  await grid.evaluate(element => { element.scrollLeft = 3200; });
  await expect(merge).not.toHaveAttribute('aria-colindex', '2');
  expect(await fill.evaluate(span => span.getBoundingClientRect().width)).toBeCloseTo(mergedWidth, 0);
  await expect(merge).toHaveText('12.30');
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const last = at(1048576, 16384);
  await expect(last).toHaveText('$2,469.00');
  await expect(last).toBeInViewport();
  expect(await width(1048576, 16384)).toBeGreaterThan(10);
  await page.getByRole('button', { name: 'Formulas', exact: true }).click();
  await expect(at(1, 1)).toHaveText('=2+3');
  await expect(slot(1, 1)).toHaveCount(0);
});

test('aligns decimal, fraction and scientific placeholders with the displayed digits', async ({ page }) => {
  await page.setViewportSize({ width: 1060, height: 780 });
  await page.goto('./?view=preview&lang=en');
  await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'digit-placeholders.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createAccountingWorkbook()) });
  const grid = page.locator('.xlsxv-grid');
  const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
  const position = (row: number, column: number, symbol: string) => at(row, column).evaluate((cell, character) => {
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const offset = node.textContent?.indexOf(character) ?? -1;
      if (offset < 0) continue;
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      return range.getBoundingClientRect().left - cell.getBoundingClientRect().left;
    }
    throw new Error(`Missing formatted character ${character}`);
  }, symbol);

  await expect(at(7, 1)).toHaveText('8.9');
  await expect(at(8, 1)).toHaveText('88.99');
  await expect(at(7, 1)).toHaveCSS('text-align', 'right');
  await expect(at(7, 3)).toHaveCSS('text-align', 'center');
  expect(Math.abs(await position(7, 1, '.') - await position(8, 1, '.'))).toBeLessThan(1);
  await expect(at(7, 2)).toHaveText('5 1/4');
  await expect(at(8, 2)).toHaveText('5 3/10');
  expect(Math.abs(await position(7, 2, '/') - await position(8, 2, '/'))).toBeLessThan(1);
  await expect(at(9, 2)).toHaveText('5');
  await expect(at(9, 2).locator('.xlsxv-number-pad')).toHaveCount(7);

  await expect(at(12, 1)).toHaveText('1.2 E+ 3');
  await expect(at(12, 1).locator('.xlsxv-number-pad')).toHaveCount(2);
  await expect(at(13, 1)).toHaveText('1.23E+10');
  expect(Math.abs(await position(12, 1, '.') - await position(13, 1, '.'))).toBeLessThan(1);
  expect(Math.abs(await position(12, 1, 'E') - await position(13, 1, 'E'))).toBeLessThan(1);
  await expect(at(12, 2)).toHaveText('100.00E+ 0');
  await expect(at(13, 2)).toHaveText('1.00E- 3');
  await expect(at(12, 3)).toHaveText('(1.2 e- 3)');
  await expect(at(12, 3)).toHaveCSS('color', 'rgb(0, 0, 255)');
  await expect(at(12, 4)).toHaveText('3.14E+ 0');
  await expect(at(12, 4).locator('.xlsxv-number-pad')).toHaveCount(1);
  await expect(at(12, 4)).toHaveCSS('color', 'rgb(0, 255, 0)');
  expect(await at(13, 3).textContent()).toBe('1.2 E+ 3');

  const merge = grid.locator('[data-merge-ref="A10"]');
  await expect(merge).toHaveText('5 1/4');
  await expect(merge.locator('.xlsxv-number-pad')).toHaveCount(4);
  await grid.evaluate(element => { element.scrollLeft = 3200; });
  await expect(merge).not.toHaveAttribute('aria-colindex', '2');
  await expect(merge.locator('.xlsxv-number-pad')).toHaveCount(4);
  const scientificMerge = grid.locator('[data-merge-ref="A14"]');
  await expect(scientificMerge).toHaveText('1.2 E+ 3');
  await expect(scientificMerge).not.toHaveAttribute('aria-colindex', '2');
  await expect(scientificMerge.locator('.xlsxv-number-pad')).toHaveCount(2);
  await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
  const far = at(1048576, 16383);
  await expect(far).toHaveText('88.9');
  await expect(far.locator('.xlsxv-number-pad')).toHaveCount(1);
  await expect(far).toBeInViewport();
  await expect(at(1048576, 16382)).toHaveText('1.2 E+ 4');
  await expect(at(1048576, 16382).locator('.xlsxv-number-pad')).toHaveCount(2);
  await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
});

test('preserves XLSX date, percent and number formats through virtual windows and file replacement', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./?view=preview');
  const input = page.getByLabel('导入文件', { exact: true });
  const open = async (date1904: boolean) => input.setInputFiles({
    name: date1904 ? 'formats-1904.xlsx' : 'formats-1900.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await createNumberFormatWorkbook({ date1904, formulas: true }))
  });
  const grid = page.locator('.xlsxv-grid');
  const table = grid.locator('table');
  const cell = (row: number, col: number) => table.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);

  await open(false);
  await expect(cell(1, 1)).toHaveText('1,234.50');
  await expect(cell(1, 2)).toHaveText('12.5%');
  await expect(cell(1, 3)).toHaveText('1900-02-29 12:00:00');
  await expect(cell(1, 4)).toHaveText('36:00:00');
  await expect(cell(1, 5)).toHaveText('(1,234.50)');
  await expect(cell(1, 5)).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(cell(1, 7)).toHaveText('ID 00123');
  await expect(cell(1, 9)).toHaveText('');
  await expect(cell(2, 2)).toHaveText('37.6%');
  await expect(cell(2, 2)).toHaveCSS('color', 'rgb(0, 255, 0)');
  await expect(cell(2, 8)).toHaveText('5.00');
  await expect(cell(2, 9)).toHaveText('jeudi 29 février 2024');
  await expect(cell(2, 10)).toHaveText('2024年3月 金曜日 午後 2:30');
  await expect(cell(2, 10)).toHaveCSS('color', 'rgb(255, 0, 255)');
  await expect(cell(2, 11)).toHaveCSS('color', 'rgb(21, 122, 110)');
  await expect(cell(2, 13)).toHaveCSS('color', 'rgb(102, 51, 153)');
  await expect(cell(2, 14)).toHaveText('ID Abcd');
  await expect(cell(2, 14).locator('span > span').nth(1)).toHaveCSS('color', 'rgb(0, 255, 255)');
  await expect(cell(3, 1)).toHaveText('2.68');
  await expect(cell(3, 2)).toHaveText('(2.68)');
  await expect(cell(3, 2)).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(cell(3, 3)).toHaveText('2.68');

  await grid.evaluate(grid => { grid.scrollTop = 26 * 1000; grid.scrollLeft = grid.scrollWidth / 2; });
  const merge = table.locator('[data-merge-ref="A500"]');
  await expect(merge).toHaveText('(1,234.50)');
  await expect(merge).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(merge).toBeInViewport();
  await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
  await expect(cell(2000, 64)).toHaveText('2,470.00');
  await expect(cell(2000, 64)).toBeInViewport();
  expect(await table.locator('.xlsxv-cell').count()).toBeLessThanOrEqual(2200);

  await open(true);
  await expect(cell(1, 3)).toHaveText('1904-03-01 12:00:00');
  await expect(cell(1, 4)).toHaveText('36:00:00');
  await expect(cell(2, 3)).toHaveText('2024-02-29 14:30:00');
  await expect(cell(2, 4)).toHaveText('=UNKNOWN(A1)');
  await expect(cell(2, 5)).toHaveText('#DIV/0!');
  await expect(cell(2, 9)).toHaveText('jeudi 29 février 2024');
  await expect(cell(2, 10)).toHaveText('2024年3月 金曜日 午後 2:30');
  expect(await grid.evaluate(grid => [grid.scrollTop, grid.scrollLeft])).toEqual([0, 0]);
  expect(errors).toEqual([]);
});

for (const [locale, date] of [['en-US', '5/17/16'], ['en-GB', '17/05/2016'], ['ja-JP', '2016/05/17'], ['zh-CN', '2016/5/17']]) {
  test.describe(`built-in short dates in ${locale}`, () => {
    test.use({ locale });
    test('renders the built-in date in the XLSX data types sample', async ({ page }) => {
      await page.goto('./?view=preview&lang=en');
      await page.getByLabel('Import files', { exact: true })
        .setInputFiles(resolve('apps/demo/public/samples/rich-xlsx-data-types.xlsx'));
      await expect(page.locator('.xlsxv-table tr[aria-rowindex="5"] td[aria-colindex="3"]')).toHaveText(date);
    });
  });
}

test.describe('East Asian XLSX number formats', () => {
  test.use({ locale: 'zh-Hant-TW', viewport: { width: 1340, height: 780 } });

  test('formats values and TEXT across conditional styles and virtual windows', async ({ page }) => {
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'east-asian-numbers.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await createDbNumberWorkbook()) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    await expect(at(1, 1)).toHaveText('壹佰贰拾');
    await expect(at(1, 2)).toHaveText('壹佰貳拾');
    await expect(at(1, 3)).toHaveText('240');
    await expect(at(1, 4)).toHaveText('二百四十');
    await expect(at(1, 5)).toHaveText('Q2 ０１２.３');
    await expect(at(1, 5).locator('.xlsxv-number-pad')).toHaveCount(2);
    await expect(at(1, 6)).toHaveText('百一');
    await expect(at(1, 6)).toHaveCSS('color', 'rgb(0, 0, 255)');
    await expect(at(1, 7)).toHaveText('120');
    await expect(at(2, 1)).toHaveText('平成十五年十二月十七日');
    await expect(at(2, 2)).toHaveText('０３時０８分');
    await expect(at(2, 3)).toHaveText('貳零貳肆年貳月貳拾玖日');
    await expect(at(2, 4)).toHaveText('平成１５年１２月１７日');
    await expect(at(2, 5)).toHaveText('37973');

    const merge = grid.locator('[data-merge-ref="A5"]');
    await expect(merge).toHaveAttribute('aria-colindex', '2');
    await grid.evaluate(element => { element.scrollLeft = 3200; });
    await expect(merge).not.toHaveAttribute('aria-colindex', '2');
    await expect(merge).toHaveText('일천일십이');
    const dateMerge = grid.locator('[data-merge-ref="A7"]');
    await expect(dateMerge).not.toHaveAttribute('aria-colindex', '2');
    await expect(dateMerge).toHaveText('이영이사년 이월 이십구일');
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    await expect(at(1048576, 16383)).toHaveText('二〇二四年二月二十九日');
    await expect(at(1048576, 16383)).toHaveCSS('color', 'rgb(0, 0, 255)');
    await expect(at(1048576, 16384)).toHaveText('贰佰肆拾壹');
    await expect(at(1048576, 16384)).toBeInViewport();
    await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
  });
});

test.describe('XLSX extended locale formats', () => {
  test.use({ locale: 'en-GB', timezoneId: 'Pacific/Apia', viewport: { width: 1340, height: 780 } });

  test('uses saved numeral glyphs in cell formats, TEXT and differential formats', async ({ page }) => {
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'saved-numerals.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await createSavedNumeralWorkbook()) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
    for (const [index, [, , expected]] of savedNumeralFormats.entries()) {
      await expect(at(index + 1, 1)).toHaveText(expected);
      await expect(at(index + 1, 2)).toHaveText(expected);
      await expect(at(index + 1, 3)).toHaveText('1234567891');
    }
    await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
    const final = at(1048576, 16384);
    await expect(final).toHaveText('壹貳參四伍六七八九零');
    await expect(final).toHaveCSS('color', 'rgb(0, 0, 255)');
    await expect(final).toBeInViewport();
  });

  for (const date1904 of [false, true]) {
    test(`uses Japanese era and East Asian lunar formats through the final cell (1904: ${date1904})`, async ({ page }) => {
      await page.goto('./?view=preview&lang=en');
      await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'east-asian-calendars.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from(await createEastAsianCalendarWorkbook(date1904)) });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      const date = '٢٠٢٤-٠١-٠١ ١٤:٣٠:٤٥';
      for (const [index, expected] of ['31-08-28', '2023 闰二月 01 14:30:45', '29-07-2016', date, '52245',
        '2017-02-01', '01-02-2017'].entries()) {
        await expect(at(1, index + 1)).toHaveText(expected);
      }
      await expect(at(2, 1)).toHaveText('元-05-01');
      await expect(at(2, 2)).toHaveText('2017 閏五月 01 14:30:45');
      await expect(at(2, 3)).toHaveText('2017-05-01');
      await expect(at(3, 1)).toHaveText('1987 闰六月 07 14:30:45');
      await expect(at(3, 2)).toHaveText('1987-06-07');
      await expect(at(3, 3)).toHaveText('801');
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
      const final = at(1048576, 16384);
      await expect(final).toHaveText(date);
      await expect(final).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(final).toBeInViewport();
      await expect(at(1048576, 16383)).toHaveText('٢٠٢٣ 윤٢월 ٠١ ١٤:٣٠:٤٥');
      await expect(at(1048576, 16383)).toHaveCSS('color', 'rgb(255, 0, 0)');
      await expect(at(1048576, 16382)).toHaveText('٢٠١٧ 閏五月 ٠١ ١٤:٣٠:٤٥');
      await expect(at(1048576, 16382)).toHaveCSS('color', 'rgb(255, 0, 0)');
      await expect(at(1048576, 16381)).toHaveText('٢٠١٨-١٠-٢٤ ٠٠:٠٠:٠٠');
      await expect(at(1048576, 16381)).toHaveCSS('color', 'rgb(0, 0, 255)');
    });

    test(`uses Persian calendar dates in styles and TEXT (1904: ${date1904})`, async ({ page }) => {
      await page.goto('./?view=preview&lang=en');
      await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'persian-calendar.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from(await createPersianCalendarWorkbook(date1904)) });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      for (const [index, expected] of [
        '1403/01/01', '1403/01/01', '۰۱ فروردین ۱۴۰۴ ۱۴:۳۰:۴۵', date1904 ? '43910' : '45372'
      ].entries()) {
        await expect(at(1, index + 1)).toHaveText(expected);
      }
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
      const final = at(1048576, 16384);
      await expect(final).toHaveText('۳۰ اسفند ۱۴۰۳ ۱۴:۳۰:۴۵');
      await expect(final).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(final).toBeInViewport();
    });

    test(`uses Umm al-Qura dates in styles and TEXT (1904: ${date1904})`, async ({ page }) => {
      await page.goto('./?view=preview&lang=en');
      await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'umm-al-qura.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from(await createUmmAlQuraWorkbook(date1904)) });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      const clock = '٠١ Muharram ١٣٢٣ ١٤:٣٠:٤٥';
      for (const [index, expected] of [
        '02-12-1437', '02-12-1437', '01-12-1437', '1 Muharram 1323', date1904 ? '41155' : '42617', clock
      ].entries()) {
        await expect(at(1, index + 1)).toHaveText(expected);
      }
      await expect(at(1, 6)).toHaveCSS('color', 'rgb(0, 0, 255)');
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
      const final = at(1048576, 16384);
      await expect(final).toHaveText(clock);
      await expect(final).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(final).toBeInViewport();
    });

    test(`retains alternate calendars and formatCode16 through the final cell (1904: ${date1904})`, async ({ page }) => {
      await page.goto('./?view=preview&lang=en');
      await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'extended-locale.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from(await createExtendedLocaleWorkbook(date1904)) });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      await expect(at(1, 1)).toHaveText('令和元年5月1日');
      await expect(at(1, 2)).toHaveText('๑๑-๐๒-๒๕๖๓');
      await expect(at(1, 3)).toHaveText('令和元');
      await expect(at(1, 4)).toHaveText('Thursday, 29 February 2024');
      await expect(at(1, 5)).toHaveText('14:30:45');
      await expect(at(1, 5)).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(at(1, 6)).toHaveText('42.00');
      await expect(at(2, 1)).toHaveText('平成31年4月30日');
      await expect(at(2, 2)).toHaveText(date1904 ? '42411' : '43873');
      await expect(at(2, 3)).toHaveText('๑๑-๐๒-๒๕๖๓');
      await expect(at(2, 4)).toHaveText('1 אדר ב׳ 5784');
      await expect(at(2, 5)).toHaveText('27-12-5776');
      await expect(at(2, 6)).toHaveText('٠١ Adar II ٥٧٨٤ ١٤:٣٠:٤٥');
      await expect(at(2, 6)).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(at(3, 1)).toHaveText('29 февраля 2024');
      await expect(at(3, 2)).toHaveText('29 февраль 2024');
      await expect(at(3, 3)).toHaveText('29 ФЕВРАЛЯ 2024');
      await expect(at(3, 4)).toHaveText('29 ФЕВРАЛЯ 2024');
      await expect(at(3, 4)).toHaveCSS('color', 'rgb(255, 0, 0)');
      await expect(at(3, 5)).toHaveText('28-11-1437');
      await expect(at(3, 6)).toHaveText('28-11-1437');
      await expect(at(4, 1)).toHaveText('09-06-1938');
      await expect(at(4, 2)).toHaveText('09-06-1938');
      await expect(at(4, 3)).toHaveText('०१ चैत्र १९४६ १४:३०:४५');
      await expect(at(4, 3)).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(at(4, 4)).toHaveText(date1904 ? '41152' : '42614');
      await expect(at(4, 5)).toHaveText('Friday 9 Pausa 1933');
      await expect(at(4, 6)).toHaveText('٠١ Ramadan ١٤٤٥ ١٤:٣٠:٤٥');
      await expect(at(4, 6)).toHaveCSS('color', 'rgb(0, 0, 255)');
      const merge = grid.locator('[data-merge-ref="A5"]');
      await expect(merge).toHaveAttribute('aria-colindex', '2');
      await grid.evaluate(element => { element.scrollLeft = 3200; });
      await expect(merge).not.toHaveAttribute('aria-colindex', '2');
      await expect(merge).toHaveText('令和6年5月28日');
      await grid.evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = element.scrollWidth; });
      await expect(at(1048576, 16379)).toHaveText('٠١ Ramadan ١٤٤٥ ١٤:٣٠:٤٥');
      await expect(at(1048576, 16379)).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(at(1048576, 16380)).toHaveText('٠١ Adar II ٥٧٨٤ ١٤:٣٠:٤٥');
      await expect(at(1048576, 16380)).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(at(1048576, 16381)).toHaveText('०१ चैत्र १९४६ १४:३०:४५');
      await expect(at(1048576, 16381)).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(at(1048576, 16382)).toHaveText('29 ФЕВРАЛЯ 2024');
      await expect(at(1048576, 16382)).toHaveCSS('color', 'rgb(255, 0, 0)');
      await expect(at(1048576, 16383)).toHaveText('令和元年5月1日');
      await expect(at(1048576, 16384)).toHaveText('๒๙-๐๒-๒๕๖๗');
      await expect(at(1048576, 16384)).toBeInViewport();
    });
  }
});

test.describe('saved date labels in a Japanese locale', () => {
  test.use({ locale: 'ja-JP', viewport: { width: 1280, height: 740 } });

  for (const date1904 of [false, true]) test(`localizes saved styles and differential formats in the ${date1904 ? 1904 : 1900} date system`, async ({ page }) => {
    await page.goto('./?view=preview&lang=en');
    await page.getByLabel('Import files', { exact: true }).setInputFiles({ name: 'date-labels.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await createSystemDateFormatWorkbook(date1904)) });
    const grid = page.locator('.xlsxv-grid');
    const at = (row: number, column: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
    await expect(at(2, 1)).toHaveText('木曜日 2月 29');
    await expect(at(2, 2)).toHaveText('29-2月');
    await expect(at(2, 3)).toHaveText('Thursday February 29');
    await expect(at(2, 4)).toHaveText(date1904 ? '43890' : '45352');
    await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
    const formatted = at(1048576, 16382);
    await expect(formatted).toHaveText('木');
    await expect(formatted).toHaveCSS('color', 'rgb(0, 0, 255)');
  });
});

for (const [locale, leapDay, shortDate, clock, daylightClock, finalDate] of [
  ['en-US', 'Thursday, February 29, 2024', '2/29/24', '2:30:45 PM', '2:30:45 AM', 'Friday, December 31, 9999'],
  ['en-GB', 'Thursday, 29 February 2024', '29/02/2024', '14:30:45', '02:30:45', 'Friday, 31 December 9999'],
]) {
  test.describe(`system date and time formats in ${locale}`, () => {
    test.use({ locale, timezoneId: 'America/New_York' });

    test('follows the browser locale across calculation and virtual windows', async ({ page }) => {
      await page.goto('./?view=preview&lang=zh');
      await page.getByLabel('导入文件', { exact: true }).setInputFiles({
        name: 'system-formats.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from(await createSystemDateFormatWorkbook()),
      });
      const grid = page.locator('.xlsxv-grid');
      const at = (row: number, col: number) => grid.locator(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${col + 1}"]`);
      await expect(at(1, 2)).toHaveText(clock);
      await expect(at(1, 3)).toHaveText(leapDay);
      await expect(at(1, 4)).toHaveText(daylightClock);
      await expect(at(1, 4)).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(at(1, 5)).toHaveText(shortDate);
      await expect(at(1, 6)).toHaveText('2/29/24');
      await expect(at(1, 7)).toHaveText('45352');
      await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight * 1000 / 1048576; grid.scrollLeft = 4400; });
      const anchor = grid.locator('[data-merge-ref="A5"]');
      await expect(anchor).toHaveText(leapDay);
      await expect(anchor).toBeInViewport();
      await grid.evaluate(grid => { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; });
      await expect(at(1048576, 16383)).toHaveText(shortDate);
      await expect(at(1048576, 16384)).toHaveText(finalDate);
      await expect(at(1048576, 16384)).toBeInViewport();
      await expect(grid.locator('tbody tr[aria-rowindex]')).toHaveCount(100);
    });
  });
}
