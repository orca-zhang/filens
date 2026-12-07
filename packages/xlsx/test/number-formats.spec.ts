import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadXlsxWorkbook, resolveCellValue } from '../src/parser';
import { createSheetTable, SheetRowWindow } from '../src/table';
import { fitGeneralNumber, formatCellValue as format, formatFormulaText, formatWorkbookValue } from '../src/number-formats';
import { clonePreviewWorkbook } from '../src/workbook-cache';
import { createFormulaGeneralWorkbook, createNumberFormatWorkbook } from './fixtures/number-format-workbook.mjs';
import { createSystemDateFormatWorkbook } from './fixtures/system-date-format-workbook.mjs';
import { createExtendedLocaleWorkbook, createPersianCalendarWorkbook, createUmmAlQuraWorkbook, eastAsianBuiltinIds, eastAsianBuiltinText, savedNumeralFormats } from './fixtures/extended-locale-workbook.mjs';

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

const select = (table: HTMLElement, row: number, column: number) =>
  table.querySelector<HTMLTableCellElement>(`tr[aria-rowindex="${row + 1}"] td[aria-colindex="${column + 1}"]`);
const formatCellValue = (...args: Parameters<typeof format>) => format(...args).text;

describe('XLSX number formats', () => {
  it.each([
    [1.005, '0.00', '1.01'], [2.675, '#,##0.00', '2.68'], [1.005, 2, '1.01'], [2.675, 4, '2.68'],
    [2.675, '$#,##0.00', '$2.68'], [-2.675, '#,##0.00;[Red](#,##0.00)', '(2.68)'],
    [1.005, '[$€-407]#,##0.00', '€1.01'], [0.02675, '0.00%', '2.68%'],
    [2.67499, '0.00', '2.67'], [-2.675, '0.00', '-2.68'], [2675, '0.00,', '2.68'],
    [-0.004, '0.00', '0.00'], [-0.004, '#,##0.00', '-0.00']
  ] as const)('rounds %s with the saved decimal format %s', (value, mask, expected) => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    expect(formatCellValue(String(value), undefined, mask)).toBe(expected);
    if (typeof mask === 'string') expect(formatFormulaText(value, mask)).toBe(expected);
  });

  it('formats the private Euro and Bitcoin currency tags in the authored position', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    expect(formatFormulaText(1234.5, '[$-x-euro2]#,##0.00')).toBe('€1,234.50');
    expect(formatFormulaText(-1234.5, '#,##0.00 [$-x-euro1]')).toBe('-1,234.50 €');
    expect(formatFormulaText(0.125, '[$-x-xbt2]0.0000')).toBe('₿0.1250');
    expect(formatFormulaText(0.125, '0.0000" "[$-x-xbt1]')).toBe('0.1250 ₿');
    expect(formatFormulaText(42, '[$-x-euro2,0200]0')).toBe('€٤٢');
    expect(formatFormulaText(42, '0 [$EUR-x-euro1]')).toBe('42 EUR');
    expect(formatFormulaText(42, '0" [$-x-euro1]"')).toBe('42 [$-x-euro1]');
  });

  it.each(Object.entries(eastAsianBuiltinText))('uses the %s table for East Asian date and time built-ins', (locale, expected) => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale);
    for (const date1904 of [false, true]) {
      const serial = String((date1904 ? 43889 : 45351) + 52245 / 86400);
      for (const [index, id] of eastAsianBuiltinIds.entries()) {
        expect(formatCellValue(serial, undefined, id, date1904), `built-in ${id}, 1904: ${date1904}`).toBe(expected[index]);
      }
    }
  });

  it('keeps the neutral built-in fallback and handles explicit Chinese script tags', () => {
    const language = vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    expect(formatCellValue('45351', undefined, 27)).toBe('2/29/24');
    expect(formatCellValue('0.125', undefined, 32)).toBe('0.125');
    language.mockReturnValue('zh-Hant-HK');
    expect(formatCellValue('45351', undefined, 27)).toBe('113/2/29');
    expect(formatCellValue('0.125', undefined, 35)).toBe('上午03時00分00秒');
    language.mockReturnValue('zh-Hans-TW');
    expect(formatCellValue('45351', undefined, 27)).toBe('2024年2月');
    expect(formatCellValue('0.125', undefined, 35)).toBe('上午3时00分00秒');
    expect(format('-0.5', undefined, 32)).toEqual({ text: '#', overflow: true, spacing: [{ kind: 'fill', glyph: '#', offset: 0 }] });
    expect(formatCellValue('-0.5', undefined, 32, true)).toBe('-12时00分');
  });

  it('uses the Thai locale table for built-in number and date formats', () => {
    const language = vi.spyOn(navigator, 'language', 'get').mockReturnValue('th-TH');
    const date = String(45351 + 52245 / 86400);
    const formats: [number, string, string][] = [
      [59, '1234', '๑๒๓๔'], [60, '1234.5', '๑๒๓๔.๕๐'], [61, '1234', '๑,๒๓๔'], [62, '1234.5', '๑,๒๓๔.๕๐'],
      [67, '0.125', '๑๓%'], [68, '0.125', '๑๒.๕๐%'], [69, '12.375', '๑๒ ๓/๘'], [70, '12.375', '๑๒  ๓/๘ '],
      [71, date, '29/2/2567'], [72, date, '29-ก.พ.-67'], [73, date, '29-ก.พ.'], [74, date, 'ก.พ.-67'],
      [75, date, '14:30'], [76, date, '14:30:45'], [77, date, '29/2/2567 14:30'],
      [78, date, '30:45'], [79, String(1 + 52245 / 86400), '38:30:45'], [80, date, '30:45.0'], [81, date, '29/2/67'],
    ];
    for (const [code, raw, expected] of formats) expect(formatCellValue(raw, undefined, code), `built-in ${code}`).toBe(expected);
    language.mockReturnValue('en-US');
    expect(formatCellValue('1234.5', undefined, 62)).toBe('1,234.50');
  });

  it.each([false, true])('formats explicit Thai masks in a non-Thai viewer (1904: %s)', date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    const date = (date1904 ? 43889 : 45351) + 52245 / 86400;
    expect(formatCellValue('1234567.5', undefined, '[$฿-41E]t#,##0.00')).toBe('฿๑,๒๓๔,๕๖๗.๕๐');
    expect(format('-12.5', undefined, '0.00;[Red]t(0.00) "R2"')).toEqual({ text: '(๑๒.๕๐) R2', color: '#FF0000' });
    expect(formatCellValue('123.4', undefined, 'tGeneral')).toBe('๑๒๓.๔');
    expect(formatCellValue('42', undefined, '0" ว ด ป t2024"')).toBe('42 ว ด ป t2024');
    expect(formatCellValue('raw', 'text', 't0;0;0;"R2 "@')).toBe('R2 raw');
    expect(formatFormulaText(date, 'tว/ด/ปปปป ช:นน:ทท', date1904)).toBe('๒๙/๒/๒๕๖๗ ๑๔:๓๐:๔๕');
    expect(formatFormulaText(date, '[$-th-TH,01]ว/ด/ปปปป', date1904)).toBe('29/2/2024');
    expect(formatFormulaText(date, 'yyyy" / "bbbb', date1904)).toBe('2024 / 2567');
    expect(formatFormulaText(date, '[$-th-TH,0707]tdd/mm/yyyy', date1904)).toBe('૨૯/૦૨/૨૫૬૭');
    expect(formatFormulaText(1.5, 't[ช]:นน:ทท', date1904)).toBe('๓๖:๐๐:๐๐');
    expect(formatFormulaText(-0.5, 'tช:นน', date1904)).toBe(date1904 ? '-๑๒:๐๐' : undefined);
  });

  it.each([false, true])('formats the full last day of 9999 (1904: %s)', date1904 => {
    const day = date1904 ? 2957003 : 2958465;
    const serial = day + 86399.125 / 86400;
    const date = '9999-12-31 23:59:59.125';
    expect(formatCellValue(String(serial), undefined, 22, date1904)).toBe('12/31/99 23:59');
    expect(formatCellValue('9999-12-31T23:59:59.999', 'date', 'yyyy-mm-dd hh:mm:ss.000', date1904))
      .toBe('9999-12-31 23:59:59.999');
    expect(formatCellValue(String(serial), undefined, '[$-fr-FR]dddd d mmmm yyyy hh:mm:ss.000', date1904))
      .toBe('vendredi 31 décembre 9999 23:59:59.125');
    expect(formatCellValue(String(serial), undefined, '[h]:mm:ss.000', date1904)).toBe(`${24 * day + 23}:59:59.125`);
    const mask = `[>=${day}.99][Blue]yyyy-mm-dd hh:mm:ss.000;0.00`;
    expect(format(String(serial), undefined, mask, date1904)).toEqual({ text: date, color: '#0000FF' });
    expect(formatFormulaText(serial, mask, date1904)).toBe(date);
    expect(formatFormulaText(serial, '0.000000', date1904)).toBe(`${day}.999990`);
  });

  it.each([false, true])('carries rounded elapsed seconds across minutes and days (1904: %s)', date1904 => {
    const day = date1904 ? 43889 : 45351;
    for (const [offset, mask, expected] of [
      [59.49 / 86400, '[h]:mm:ss', `${day * 24}:00:59`],
      [59.50 / 86400, '[h]:mm:ss', `${day * 24}:01:00`],
      [86399.6 / 86400, '[h]:mm:ss', `${(day + 1) * 24}:00:00`],
      [59.949 / 86400, '[hh]:mm:ss.0', `${day * 24}:00:59.9`],
      [59.95 / 86400, '[hh]:mm:ss.0', `${day * 24}:01:00.0`],
      [59.995 / 86400, '[m]:ss.00', `${day * 1440 + 1}:00.00`],
      [86399.9994 / 86400, '[m]:ss.000', `${(day + 1) * 1440 - 1}:59.999`],
      [86399.9996 / 86400, '[m]:ss.000', `${(day + 1) * 1440}:00.000`],
      [86399.9996 / 86400, '[ss].000', `${(day + 1) * 86400}.000`],
    ] as const) {
      const value = day + offset;
      expect(formatCellValue(String(value), undefined, mask, date1904)).toBe(expected);
      expect(formatFormulaText(value, mask, date1904)).toBe(expected);
    }
    const beforeMidnight = day + 86399.6 / 86400;
    const conditional = `[Blue][<${day + 1}][h]:mm:ss;[Red]0`;
    expect(format(String(beforeMidnight), undefined, conditional, date1904))
      .toEqual({ text: `${(day + 1) * 24}:00:00`, color: '#0000FF' });
    expect(formatCellValue(String(beforeMidnight), undefined, 46, date1904)).toBe(`${(day + 1) * 24}:00:00`);
    const lastDay = date1904 ? 2957003 : 2958465;
    expect(formatFormulaText(lastDay + 86399.6 / 86400, '[h]:mm:ss', date1904)).toBe(`${(lastDay + 1) * 24}:00:00`);
  });

  it.each([false, true])('carries rounded clock seconds through the displayed calendar and day period (1904: %s)', date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    const day = date1904 ? 43889 : 45351;
    for (const [value, mask, expected] of [
      [119.99 / 86400, 'hh:mm:ss', '00:02:00'],
      [day + 3599.4 / 86400, 'hh:mm:ss', '00:59:59'],
      [day + 3599.6 / 86400, 'hh:mm:ss', '01:00:00'],
      [day + 43199.6 / 86400, 'h:mm:ss AM/PM', '12:00:00 PM'],
      [day + 86399.6 / 86400, 'h:mm:ss AM/PM', '12:00:00 AM'],
      [day + 86399.6 / 86400, 'yyyy-mm-dd hh:mm', '2024-03-01 00:00'],
      [day + 86399.6 / 86400, 'dddd, d mmmm yyyy hh:mm:ss', 'Friday, 1 March 2024 00:00:00'],
      [day + 86399.9994 / 86400, 'yyyy-mm-dd hh:mm:ss.000', '2024-02-29 23:59:59.999'],
      [day + 86399.9996 / 86400, '[$-40C]dddd d mmmm yyyy hh:mm:ss.000', 'vendredi 1 mars 2024 00:00:00.000'],
      [day + 86399.9996 / 86400, '[$-411][DBNum3]yyyy/mm/dd hh:mm:ss.000', '２０２４/０３/０１ ００:００:００.０００'],
      [day + 61.125 / 86400, 'mm:s.000', '01:1.125'],
      [day + 86399.6 / 86400, '"hh:mm:ss" yyyy-mm-dd', 'hh:mm:ss 2024-02-29'],
    ] as const) {
      expect(formatCellValue(String(value), undefined, mask, date1904)).toBe(expected);
      expect(formatFormulaText(value, mask, date1904)).toBe(expected);
    }
    const beforeMidnight = day + 86399.6 / 86400;
    const conditional = `[Blue][<${day + 1}]yyyy-mm-dd hh:mm:ss;[Red]0`;
    expect(format(String(beforeMidnight), undefined, conditional, date1904))
      .toEqual({ text: '2024-03-01 00:00:00', color: '#0000FF' });
    expect(formatFormulaText(beforeMidnight, conditional, date1904)).toBe('2024-03-01 00:00:00');
    for (const [id, expected] of [[20, '0:00'], [76, '0:00'], [77, '0:00:00'], [78, '3/1/24 0:00'], [79, '00:00']] as const) {
      expect(formatCellValue(String(beforeMidnight), undefined, id, date1904)).toBe(expected);
    }
    const lastDay = date1904 ? 2957003 : 2958465;
    expect(formatFormulaText(lastDay + 86399.6 / 86400, 'hh:mm:ss', date1904)).toBe('00:00:00');
  });

  it('carries through Excel’s synthetic leap day on the 1900 date axis', () => {
    const mask = 'yyyy-mm-dd hh:mm:ss';
    expect(formatFormulaText(59 + 86399.6 / 86400, mask)).toBe('1900-02-29 00:00:00');
    expect(formatFormulaText(60 + 86399.6 / 86400, mask)).toBe('1900-03-01 00:00:00');
  });

  it('fills negative dates and times in the 1900 system and returns an error from TEXT', () => {
    const fill = { text: '#', overflow: true, spacing: [{ kind: 'fill', glyph: '#', offset: 0 }] };
    for (const mask of [14, 20, 46, 71, 76, 'yyyy-mm-dd hh:mm', '[$-F400]h:mm:ss', '[$-F800]',
      '0;[Red]h:mm;0;@', '[<-.1]h:mm;0.0', '[ss].000']) {
      expect(format('-0.5', undefined, mask)).toEqual(fill);
      if (typeof mask === 'string') expect(formatFormulaText(-0.5, mask)).toBeUndefined();
    }
    expect(format('-0.5', undefined, 'h:mm;0.00')).toEqual({ text: '0.50' });
    expect(format('-0.5', undefined, '"h:mm "0.00')).toEqual({ text: '-h:mm 0.50' });
    expect(format('-0.5', undefined, '[Red]0.00E+00')).toEqual({ text: '-5.00E-01', color: '#FF0000' });
    expect(format('-0.5', undefined, 'h:mm;;0')).toEqual({ text: '' });
  });

  it('renders signed clock and elapsed formats in the 1904 system using the original section', () => {
    expect(formatCellValue('-0.08333333333333333', undefined, 76, true)).toBe('-2:00');
    expect(formatCellValue('-1.5', undefined, 46, true)).toBe('-36:00:00');
    expect(formatCellValue('-1.5', undefined, '[m]:ss', true)).toBe('-2160:00');
    expect(formatCellValue('-0.5', undefined, '[$-F400]h:mm:ss', true)).toBe('-12:00:00 PM');
    expect(format('-0.5', undefined, '[Blue]0;[Red](h:mm)', true)).toEqual({ text: '(12:00)', color: '#FF0000' });
    expect(format('-0.5', undefined, '[<-.1][Red](mm:ss);0', true)).toEqual({ text: '(00:00)', color: '#FF0000' });
    expect(formatCellValue('-0.5', undefined, 'h:mm mmm', true)).toBe('');
    expect(formatFormulaText(-1.5, '[h]:mm', true)).toBe('-36:00');
    expect(formatFormulaText(-59.6 / 86400, '[h]:mm:ss', true)).toBe('-0:01:00');
    expect(formatFormulaText(-119.99 / 86400, 'hh:mm:ss', true)).toBe('-00:02:00');
  });

  it('fills the cell when every numeric condition rejects the value', () => {
    const fill = { text: '#', overflow: true, spacing: [{ kind: 'fill', glyph: '#', offset: 0 }] };
    expect(format('5', undefined, '[>100]0;[<0]0')).toEqual(fill);
    expect(format('0', undefined, '[>0]0')).toEqual(fill);
    expect(format('-5', undefined, '[>=0]0;@')).toEqual(fill);
    expect(format('5', undefined, '[Red][>100]0;[Blue][<0]0;;"ID "@')).toEqual({ text: '' });
    expect(format('5', 'text', '[Red][>100]0;[Blue][<0]0;;"ID "@')).toEqual({ text: 'ID 5' });
    expect(format('0', undefined, '[>0]0;"fallback"')).toEqual({ text: 'fallback' });
  });

  it('keeps the remaining sections when General is the first number format', () => {
    const mask = 'General;[Red](0.00);"zero";"ID "@';
    expect(format('5', undefined, mask)).toEqual({ text: '5' });
    expect(format('-5.5', undefined, mask)).toEqual({ text: '(5.50)', color: '#FF0000' });
    expect(format('0', undefined, mask)).toEqual({ text: 'zero' });
    expect(format('A', 'text', mask)).toEqual({ text: 'ID A' });
    expect(formatFormulaText(-5.5, mask)).toBe('(5.50)');
    expect(formatFormulaText(0, mask)).toBe('zero');
  });

  it('uses General display only when the original number selects that section', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
    const mask = '[Blue][>=1E+1][$-ar-SA,0200]General;[Red][<0]General;0.00;"ID "@';
    expect(format('12.3456789', undefined, mask)).toEqual({ text: '١٢,٣٤٥٦٧٨٩', color: '#0000FF' });
    expect(format('-123456789012', undefined, mask)).toEqual({ text: '-1,23457E+11', color: '#FF0000' });
    expect(format('9.999999999999998', undefined, mask, false, undefined, '10')).toEqual({ text: '10,00' });
    expect(format('10.000000000000002', undefined, mask, false, undefined, '10')).toEqual({ text: '١٠', color: '#0000FF' });
    expect(format('A', 'text', mask)).toEqual({ text: 'ID A' });
    expect(format('12.3456789', undefined, '[Blue]"General "0.00')).toEqual({ text: 'General 12,35', color: '#0000FF' });
  });

  it.each([
    [1000, '[>=1E+3][Blue]0;[Red]0', '1000', '#0000FF'],
    [999, '[>=1E+3][Blue]0;[Red]0', '999', '#FF0000'],
    [0.5, '[>=+.5][Blue]0.0;[Red]0.0', '0.5', '#0000FF'],
    [-0.006, '[<-.005][Blue](0.000);[Red]0.000', '(0.006)', '#0000FF'],
    [0, '[=+0][Blue]0;[Red]0', '0', '#0000FF'],
    [0.5, '[<>5e-1][Blue]0.0;[Red]0.0', '0.5', '#FF0000']
  ] as const)('chooses the numeric section for %s with %s', (value, mask, text, color) => {
    expect(format(String(value), undefined, mask)).toEqual({ text, color });
    expect(formatFormulaText(value, mask)).toBe(text);
  });

  it('keeps the most useful General digits that fit without rounding a tiny result to zero', () => {
    const measure = (text: string) => text.length;
    const fit = (raw: string, width: number) => fitGeneralNumber(raw, formatCellValue(raw, undefined, 0), width, 1, measure);
    expect(fit('12.3456789', 5)).toBe('12.35');
    expect(fit('99999999', 5)).toBe('1E+08');
    expect(fit('0.00012345', 7)).toBe('0.00012');
    expect(fit('0.000012345', 7)).toBe('1.2E-05');
    expect(fit('0.000012345', 4)).toBe('####');
    expect(fit('0.30000000000000004', 19)).toBe('0.30000000000000004');
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
    expect(fit('-0.00000012', 8)).toBe('-1,2E-07');
  });

  it('shows General values with at least 12 integer digits in scientific notation', () => {
    const measure = (text: string) => text.length;
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
    expect(formatCellValue('99999999999', undefined, 0)).toBe('99999999999');
    expect(formatCellValue('100000000000', undefined, 0)).toBe('1E+11');
    expect(formatCellValue('1e11', undefined, 0)).toBe('1E+11');
    expect(formatCellValue('-123456789012', undefined, 'General')).toBe('-1,23457E+11');
    expect(formatCellValue('999999999999', undefined, 0)).toBe('1E+12');
    expect(formatCellValue('1.7976931348623157e308', undefined, 0)).toBe('1,79769E+308');
    expect(formatCellValue('123456789012', 'text', 0)).toBe('123456789012');
    expect(formatCellValue('123456789012', undefined, '0')).toBe('123456789012');
    const fit = (width: number) => fitGeneralNumber('123456789012', '1,23457E+11', width, 1, measure);
    expect(fit(8)).toBe('1,23E+11');
    expect(fit(4)).toBe('####');
    const wideExponent = (text: string) => text.length + (text.includes('E') ? 16 : 0);
    expect(fitGeneralNumber('123456789012', '1,23457E+11', 12, 1, wideExponent)).toBe('############');
  });

  it('uses General display for locale-only masks and shapes explicitly selected digits', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
    for (const code of ['[$-409]General', '[$-00000409]General', '[$-en-US]General', 'General[$-en-US]',
      '[$-ja-JP,03]General']) {
      expect(formatCellValue('0.30000000000000004', undefined, code)).toBe('0,30000000000000004');
      expect(formatCellValue('-123456789012', undefined, code)).toBe('-1,23457E+11');
      expect(formatCellValue('2024-02-29', 'date', code)).toBe('2024-02-29');
    }
    for (const code of ['[$-02000401]General', '[$-ar-SA,0200]General', 'General[$-ar-SA,0200]']) {
      expect(formatCellValue('0.30000000000000004', undefined, code)).toBe('٠,٣٠٠٠٠٠٠٠٠٠٠٠٠٠٠٠٤');
      expect(formatCellValue('-123456789012', undefined, code)).toBe('-١,٢٣٤٥٧E+١١');
      expect(formatCellValue('123456789012', 'text', code)).toBe('123456789012');
    }
    expect(formatCellValue('123.45', undefined, '[$€-407]General')).toBe('€123,45');
    expect(formatCellValue('1000000000000', undefined, '[DBNum1][$-411]General')).toBe('一兆');
    expect(formatCellValue('12', undefined, '[$-zh-CN,1B00]General')).toBe('十二');
    expect(formatCellValue('45351', undefined, '[$-F800]General')).toContain('2024');
  });

  it('rounds calculated General text while retaining stored numbers and formula dependencies', async () => {
    const workbook = await loadXlsxWorkbook(await createFormulaGeneralWorkbook({ far: false }));
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
    const check = ([sheet]: typeof workbook.sheets) => {
      const table = createSheetTable(sheet, 3);
      expect(Array.from({ length: 6 }, (_, i) => select(table, 1, i + 1)?.textContent)).toEqual([
        '0,3', '0,3', '0,30000000000000004', '0,30000000000000004', '0,3000', 'raw'
      ]);
      expect(select(table, 3, 1)?.textContent).toBe('0,3');
      expect(select(table, 3, 2)?.textContent).toBe('0,8');
      expect(sheet.rows[0].cells.slice(0, 4).map(cell => cell.value)).toEqual(Array(4).fill('0.30000000000000004'));
    };
    check(workbook.sheets);
    check(clonePreviewWorkbook(workbook).sheets);
  });

  it('uses the host separators for numbers and preserves explicit punctuation, date fields, and raw text', () => {
    const language = vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
    expect(formatCellValue('1234.56', undefined, 4)).toBe('1.234,56');
    expect(formatCellValue('1234.56', undefined, 62)).toBe('1.234,56');
    expect(formatCellValue('1234.56', undefined, '[$S/. -fr-FR]#,##0.00')).toBe('S/. 1.234,56');
    expect(formatCellValue('1234.56', undefined, '"v1.2, total "#,##0.00\\.')).toBe('v1.2, total 1.234,56.');
    expect(formatCellValue('1234.56', undefined, 'General')).toBe('1234,56');
    expect(formatCellValue('1234.56', 'text', 4)).toBe('1234.56');
    expect(formatCellValue('1234.56', 'text', 'General')).toBe('1234.56');
    expect(formatCellValue('45351', undefined, 'yyyy.mm.dd')).toBe('2024.02.29');
    const mixed = '[>=1000][$-en-US]#,##0.00;yyyy.mm.dd';
    expect(formatCellValue('1234.56', undefined, mixed)).toBe('1.234,56');
    expect(formatCellValue('61', undefined, mixed)).toBe('1900.03.01');
    expect(formatCellValue('0.125', undefined, '0.0%')).toBe('12,5%');
    expect(formatCellValue('5.25', undefined, '# ?/?')).toBe('5 1/4');
    expect(formatCellValue('1200', undefined, '0.0?e+?0')).toBe('1,2 e+ 3');
    expect(format('1234.5', undefined, '0.00_.\\,')).toEqual({
      text: '1234,50 ,', spacing: [{ kind: 'pad', glyph: '.', offset: 7 }]
    });
    expect(formatWorkbookValue(1234.56, '#,##0.00')?.text).toBe('1.234,56');
    language.mockReturnValue('fr-FR');
    expect(formatCellValue('1234.56', undefined, 4)).toBe('1\u202f234,56');
    expect(formatCellValue('1234.56', undefined, '"v1.2, total "#,##0.00\\.')).toBe('v1.2, total 1\u202f234,56.');
    language.mockReturnValue('en-US');
    expect(formatCellValue('1234.56', undefined, 4)).toBe('1,234.56');
  });

  it('keeps repeated TEXT masks tied to their locale and separator rules', () => {
    const language = vi.spyOn(navigator, 'language', 'get').mockReturnValue('es-ES');
    const mask = 'DDDD, DD/MM/AAAA';
    expect(formatFormulaText(45351, mask)).toBe('jueves, 29/02/2024');
    expect(formatFormulaText(1234.567, '#,##0.00')).toBe('1.234,57');
    language.mockReturnValue('pt-PT');
    expect(formatFormulaText(45351, mask)).toBe('quinta-feira, 29/02/2024');
    expect(formatFormulaText(1234.567, '#,##0.00')).toBe('1\u00a0234,57');
    language.mockReturnValue('es-MX');
    expect(formatFormulaText(45351, mask)).toBe('jueves, 29/02/2024');
    expect(formatFormulaText(1234.567, '#,##0.00')).toBe('1,234.57');
  });

  it.each([
    ['ja-JP', '木曜日', '2月'], ['zh-CN', '星期四', '二月'], ['ko-KR', '목요일', '2월']
  ])('localizes canonical date names in cells and TEXT in %s', (locale, weekday, month) => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale);
    expect(formatCellValue('45351.5', undefined, 'DDDD, MMMM DD YYYY HH:MM')).toBe(`${weekday}, ${month} 29 2024 12:00`);
    expect(formatCellValue('43889', undefined, '[>=40000]dddd;[>0][$-409]mmmm;0', true)).toBe(weekday);
    expect(formatCellValue('43889', undefined, '[>=45000]dddd;[>0][$-409]mmmm;0', true)).toBe('February');
    expect(formatCellValue('45351', undefined, '[$-FFFF]dddd, mmmm')).toBe('Thursday, February');
    expect(formatCellValue('2', undefined, '"dddd mmmm "00')).toBe('dddd mmmm 02');
    expect(formatCellValue('45351.5', undefined, 'dddd hh:mm AM/PM')).toBe(`${weekday} 12:00 PM`);
    expect(formatFormulaText(45351.5, 'DDDD, MMMM DD YYYY HH:MM')).toBe(`${weekday}, ${month} 29 2024 12:00`);
    expect(formatFormulaText(45351.5, 'dddd hh:mm AM/PM')).toBe(formatFormulaText(45351.5, `[$-${locale}]dddd hh:mm AM/PM`));
    expect(formatFormulaText(43889, '[>=40000]dddd;[>0][$-409]mmmm;0', true)).toBe(weekday);
    expect(formatFormulaText(43889, '[>=45000]dddd;[>0][$-409]mmmm;0', true)).toBe('February');
    expect(formatFormulaText(45351, '[$-en-US]dddd, mmmm')).toBe('Thursday, February');
    expect(formatFormulaText(45351, '[$-FFFF]dddd, mmmm')).toBe('Thursday, February');
    expect(formatFormulaText(2, '"dddd mmmm "00')).toBe('dddd mmmm 02');
    expect(formatFormulaText(0.5, 'hh:mm AM/PM')).toBe('12:00 PM');
  });

  it('accepts Russian TEXT fields, scale separators and number sections', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('ru-RU');
    expect(formatFormulaText(45351.5, 'ДДДД, ДД.ММ.ГГГГ ЧЧ:ММ')).toBe('четверг, 29.02.2024 12:00');
    expect(formatFormulaText(45351, '[$-0409]ДДДД ММММ')).toBe('Thursday February');
    expect(formatFormulaText(60.5, 'ДД.ММ.ГГГГ')).toBe('29.02.1900');
    expect(formatFormulaText(60.5, 'ДД.ММ.ГГГГ', true)).toBe('01.03.1904');
    expect(formatFormulaText(1.5, '[ч]:мм:сс')).toBe('36:00:00');
    expect(formatFormulaText(0.04324074074074074, '[мм]:сс')).toBe('62:16');
    expect(formatFormulaText(0.043238425925925923, '[сс],00')).toBe('3735,80');
    expect(formatFormulaText(12_200_000, '# ##0,0 ')).toBe('12\u00a0200,0');
    expect(formatFormulaText(12_200_000, '0,0  ')).toBe('12,2');
    expect(formatFormulaText(12_200_000, '0" "')).toBe('12200000 ');
    expect(formatFormulaText(1.5, 'Общий')).toBe('1,5');
    expect(formatFormulaText(1.5, '0,0 "Общий"')).toBe('1,5 Общий');
    expect(formatWorkbookValue(-1234.56, '[Синий]# ##0,00;[Красный](# ##0,00);0,00', false, undefined, undefined, 'ru-RU'))
      .toEqual({ text: '(1\u00a0234,56)', color: '#FF0000' });
  });

  it.each([false, true])('recalculates Greek clock and date masks (1904: %s)', date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('el-GR');
    const serial = (date1904 ? 43889 : 45351) + (13 * 3600 + 29 * 60 + 15) / 86400;
    expect(formatFormulaText(serial, 'ΗΗΗΗ, ηη/μμ/εεεε ΩΩ:ΛΛ:ΔΔ', date1904)).toBe('Πέμπτη, 29/02/2024 13:29:15');
    expect(formatFormulaText(serial, 'ω:λλ πμ/μμ', date1904)).toBe('1:29 ΜΜ');
    expect(formatFormulaText(3.5 / 24, 'Ω:ΛΛ Π/Μ', date1904)).toBe('3:30 Π');
    expect(formatFormulaText(1.5, '[ΩΩ]:ΛΛ:ΔΔ,00', date1904)).toBe('36:00:00,00');
    expect(formatFormulaText(serial, '[$-409]ΗΗΗΗ Ω:ΛΛ ΠΜ/ΜΜ', date1904)).toBe('Thursday 1:29 PM');
    expect(formatFormulaText(serial, '"ΗΗΗΗ ΠΜ/ΜΜ" ΗΗ/ΜΜ/ΕΕ', date1904)).toBe('ΗΗΗΗ ΠΜ/ΜΜ 29/02/24');
    expect(formatFormulaText(1234.567, '#.##0,00 €', date1904)).toBe('1.234,57 €');
    expect(formatFormulaText(1.5, 'ΓΕΝΙΚΆ', date1904)).toBe('1,5');
  });

  it.each(['nb-NO', 'no-NO'])('recalculates Norwegian clock and date masks in %s', locale => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale);
    expect(formatFormulaText(45351.5, 'DDDD, DD/MM/ÅÅÅÅ TT:MM')).toBe('torsdag, 29/02/2024 12:00');
    expect(formatFormulaText(43889, 'dd/mm/åå', true)).toBe('29/02/24');
    expect(formatFormulaText(1.5, '[TT]:MM:SS')).toBe('36:00:00');
    expect(formatFormulaText(45351, '[$-409]DDDD DD/MM/ÅÅ')).toBe('Thursday 29/02/24');
    expect(formatFormulaText(1234.567, '# ##0,00 kr')).toBe('1\u00a0234,57 kr');
    expect(formatFormulaText(1.5, 'Generelt')).toBe('1,5');
  });

  it.each([
    ['uk-UA', '###0,00 ₴', '1234,57 ₴', 'ДДДД, ДД.ММ.РРРР', 'четвер, 29.02.2024', 'ГГ:ХХ:СС,00', '[ГГ]:ХХ:СС,00'],
    ['ro-RO', '#.##0,00 lei', '1.234,57 lei', 'dddd, dd.mm.yyyy', 'joi, 29.02.2024', 'HH:MM:SS,00', '[HH]:MM:SS,00'],
    ['sk-SK', '# ##0,00 €', '1\u00a0234,57 €', 'dddd, dd/mm/rrrr', 'štvrtok, 29/02/2024', 'HH:MM:SS,00', '[HH]:MM:SS,00'],
    ['bg-BG', '# ##0,00 лв.', '1\u00a0234,57 лв.', 'dddd, dd/mm/yyyy', 'четвъртък, 29/02/2024', 'ЧЧ:ММ:СС,00', '[ЧЧ]:ММ:СС,00'],
    ['sl-SI', '#.##0,00 €', '1.234,57 €', 'DDDD, DD.MM.LLLL', 'četrtek, 29.02.2024', 'HH:MM:SS,00', '[HH]:MM:SS,00'],
    ['hr-HR', '#.##0,00 USD', '1.234,57 USD', 'DDDD, DD.MM.GGGG.', 'četvrtak, 29.02.2024.', 'HH:MM:SS,00', '[HH]:MM:SS,00'],
    ['lt-LT', '# ##0,00 €', '1\u00a0234,57 €', 'DDDD, YYYY-MM-DD', 'ketvirtadienis, 2024-02-29', 'HH:MM:SS,00', '[HH]:MM:SS,00'],
    ['lv-LV', '# ##0,00 €', '1\u00a0234,57 €', 'DDDD, DD.MM.GGGG.', 'Ceturtdiena, 29.02.2024.', 'HH:MM:SS,00', '[HH]:MM:SS,00'],
    ['et-EE', '# ##0,00 €', '1\u00a0234,57 €', 'PPPP, PP.KK.AAAA', 'neljapäev, 29.02.2024', 'HH:MM:SS,00', '[HH]:MM:SS,00']
  ])('recalculates regional TEXT masks in %s', (locale, currency, amount, date, dateText, clock, elapsed) => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale);
    for (const date1904 of [false, true]) {
      const day = date1904 ? 43889 : 45351;
      expect(formatFormulaText(1234.567, currency, date1904)).toBe(amount);
      expect(formatFormulaText(day, date, date1904)).toBe(dateText);
      expect(formatFormulaText(0.5, clock, date1904)).toBe('12:00:00,00');
      expect(formatFormulaText(1.5, elapsed, date1904)).toBe('36:00:00,00');
      expect(formatFormulaText(0.285, '0,0%', date1904)).toBe('28,5%');
      expect(formatFormulaText(12_200_000, '0,00E+00', date1904)).toBe('1,22E+07');
    }
  });

  it.each([
    ['sl-SI', 'Splošno', 'LL'], ['hr-HR', 'Općenito', 'GG'], ['lv-LV', 'Vispārīgi', 'GG'], ['et-EE', 'Üldine', 'AA']
  ])('retains literal tokens, explicit display languages and the General alias in %s', (locale, general, year) => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale);
    expect(formatFormulaText(1.5, general)).toBe('1,5');
    expect(formatFormulaText(45351, `"${year}" [$-409]MMMM ${year}`)).toBe(`${year} February 24`);
    expect(formatFormulaText(45351, '[$-411]ggge"年"')).toBe('令和6年');
  });

  it('honors explicit locale tags and quoted text in Ukrainian date masks', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('uk-UA');
    expect(formatFormulaText(45351, '"ДДДД РРРР" [$-409]ДДДД ММММ')).toBe('ДДДД РРРР Thursday February');
    expect(formatFormulaText(62 / 1440 + 16 / 86400, '[ХХ]:СС')).toBe('62:16');
  });

  it.each([
    ['10', '[DBNum1][$-411]General', '十'],
    ['10', '[DBNum1][$-411]0', '一〇'],
    ['1012', '[DBNum1][$-411]General', '千十二'],
    ['1000000000000', '[DBNum1][$-411]General', '一兆'],
    ['1012', '[DBNum2][$-411]General', '壱阡壱拾弐'],
    ['1010', '[DBNum1][$-804]General', '一千〇一十'],
    ['110001010', '[DBNum1][$-804]General', '一亿一千万一千〇一十'],
    ['1012', '[DBNum2][$-804]General', '壹仟零壹拾贰'],
    ['1012', '[DBNum2][$-404]General', '壹仟零壹拾貳'],
    ['1000', '[DBNum2][$-412]General', '壹阡'],
    ['110', '[DBNum2][$-412]General', '壹百壹拾'],
    ['1234567890', '[DBNum3][$-412]General', '十２億３千４百５十６万７千８百９十'],
    ['1012', '[DBNum4][$-412]General', '일천일십이'],
    ['10', '[DBNum3][$-404]0', '１０'],
    ['0', '[DBNum1][$-804]General', '〇'],
    ['-12', '[DBNum1][$-411]General', '-十二'],
    ['123.456', '[DBNum3][$-411]"Q2 "000.00\\7', 'Q2 １２３.４６7'],
    ['12.34567', '[DBNum3][$-411]000,000.000##', '０００,０１２.３４５６７'],
    ['12', '[DBNum3][$T1-411]0', 'T1１２'],
    ['0.125', '[DBNum3][$-411]0.0%', '１２.５%'],
    ['-12', '[DBNum1][$-411]General;[DBNum2][$-804](General)', '(壹拾贰)'],
  ])('renders %s with %s', (value, mask, expected) => {
    expect(formatCellValue(value, undefined, mask)).toBe(expected);
  });

  it('resolves DBNum from the selected section and keeps layout markers, literal digits and types', () => {
    expect(format('1200', undefined, '[DBNum3][$-411]"V2 "0.0?e+?0_7')).toEqual({
      text: 'V2 １.２ e+ ３ ', alignRight: true,
      spacing: [{ kind: 'pad', glyph: '０', offset: 6 }, { kind: 'pad', glyph: '０', offset: 9 },
        { kind: 'pad', glyph: '7', offset: 11 }]
    });
    const sections = '[>=100][Blue][DBNum2][$-804]General;[DBNum1][$-411]General;0;"ID 3 "@';
    expect(format('120', undefined, sections)).toEqual({ text: '壹佰贰拾', color: '#0000FF' });
    expect(formatCellValue('10', undefined, sections)).toBe('十');
    expect(formatCellValue('10', 'text', sections)).toBe('ID 3 10');
    expect(formatCellValue('1', 'boolean', sections)).toBe('1');
    expect(formatCellValue('#VALUE!', 'error', sections)).toBe('#VALUE!');
    expect(formatCellValue('-12', undefined, 'General;[DBNum3][$-411](0)')).toBe('(１２)');
    expect(formatCellValue('12', undefined, '[DBNum1][$-409]0')).toBe('12');
    expect(formatCellValue('45351', undefined, '[DBNum1][$-804]yyyy-mm-dd')).toBe('二〇二四-二-二十九');
    const dateSections = '[>=45000][Blue][DBNum1][$-804]yyyy年m月d日;[DBNum3][$-411]yyyy-mm-dd_7';
    expect(format('45351', undefined, dateSections)).toEqual({ text: '二〇二四年二月二十九日', color: '#0000FF' });
    expect(format('37972', undefined, dateSections)).toEqual({ text: '２００３-１２-１７ ',
      spacing: [{ kind: 'pad', glyph: '7', offset: 10 }] });
  });

  it.each([
    ['37972', '[DBNum1][$-411]yyyy"年"', false, '二〇〇三年'],
    ['42736', '[DBNum2][$-ja-JP]yyyy年m月d日', false, '弐〇壱七年壱月壱日'],
    ['41423', '[$-804][DBNum2]yyyy年m月d日', false, '贰零壹叁年伍月贰拾玖日'],
    ['45351', '[DBNum2][$-404]yyyy年m月d日', false, '貳零貳肆年貳月貳拾玖日'],
    ['45351', '[DBNum4][$-412]yyyy년 m월 d일', false, '이영이사년 이월 이십구일'],
    ['39817', '[DBNum3][$-411]yyyy"年"mm"月"dd"日"', false, '２００９年０１月０４日'],
    ['39817', '[DBNum3][$-411]ggge年m月d日', false, '平成２１年１月４日'],
    ['37972', '[DBNum1][$-411]ggge年m月d日', false, '平成十五年十二月十七日'],
    ['43585', '[DBNum1][$-411]ggge年m月d日', false, '平成三十一年四月三十日'],
    ['43586', '[DBNum1][$-411]ggge年m月d日', false, '令和一年五月一日'],
    ['0.13055555555555556', '[DBNum3][$-411]hh"時"mm"分"', false, '０３時０８分'],
    ['45000.6', '[DBNum1][$-804]yyyy年m月d日 上午/下午h:mm:ss', false, '二〇二三年三月十五日 下午二:二四:〇〇'],
    ['45000.6', '上午/下午h时mm分ss秒', false, '下午2时24分00秒'],
    ['2', '[DBNum3][$-411]"FY 2 "yyyy-mm-dd\\1', true, 'FY 2 １９０４-０１-０３1'],
    ['60', '[DBNum3][$-411]yyyy-mm-dd', false, '１９００-０２-２９'],
    ['0.000171875', '[DBNum3][$-411][ss].000', false, '１４.８５０'],
  ] as const)('localizes date and time fields in %s with %s', (value, mask, date1904, expected) => {
    expect(formatCellValue(value, undefined, mask, date1904)).toBe(expected);
  });

  it('uses the browser locale for DBNum without an explicit locale tag', () => {
    const language = vi.spyOn(navigator, 'language', 'get');
    for (const [tag, expected] of [['zh-CN', '壹佰贰拾 '], ['zh-Hant', '壹佰貳拾 '], ['en-US', '120 ']]) {
      language.mockReturnValue(tag);
      expect(formatCellValue('120', undefined, '[DBNum2]General\\ ')).toBe(expected);
    }
    language.mockReturnValue('ja-JP');
    expect(formatCellValue('39817', undefined, '[DBNum3]m"月"d"日"')).toBe('１月４日');
  });

  it('reuses grouped decimal formatters across amounts and equivalent currency masks', () => {
    const NativeNumberFormat = Intl.NumberFormat;
    const numberFormat = vi.spyOn(Intl, 'NumberFormat').mockImplementation(function (locale, options) {
      return new NativeNumberFormat(locale, options);
    });
    expect(formatCellValue('12.34', undefined, '000,000.00##')).toBe('000,012.34');
    expect(formatCellValue('-1234.56784', undefined, '$000,000.00##')).toBe('-$001,234.5678');
    expect(formatCellValue('12', undefined, '000,000.00##')).toBe('000,012.00');
    expect(formatCellValue('12.3499', undefined, '000,000.00#')).toBe('000,012.35');
    expect(numberFormat).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['1000000', '##,00.00', '1,000,000.00'],
    ['10000', '#000000.##', '010000.'],
    ['1', '000000.##', '000001.'],
    ['0', '000000.##', '000000.'],
    ['-12.345', '$000000.##', '-$000012.35'],
    ['12', '000,000.##', '000,012.'],
    ['-0.004', '000000.##', '000000.'],
    ['999.995', '##,00.00', '1,000.00'],
    ['1000000', '#,##0.00', '1,000,000.00'],
    ['1000000', '#,##0,', '1,000']
  ])('formats %s with decimal mask %s in cells and TEXT', (value, mask, expected) => {
    expect(formatCellValue(value, undefined, mask)).toBe(expected);
    expect(formatFormulaText(Number(value), mask)).toBe(expected);
  });

  it.each([
    ['1.000000001', '00###.##.0000.00', '001..0000.00'],
    ['10.93', '#".505#"°F"#"', '11.505#°F#'],
    ['1.23', '# ### %%%', '1230 000 %%%'],
    ['1234567890', '0,## ##, ##', '1,234,56 7,8 90'],
    ['1234567890', '+0,## ## ##', '+1,234,56 7,8 90'],
    ['1234567890', '0,## ## ,##', '1,234,56 7,8 ,90'],
    ['1000000.555', '0 .  # ,0.00.0,00', '1000000 .  5 ,5.50.000'],
    ['1234567.555', '#,##000######## .  # ,0.00.0,00', '00,01,234,567 .  5 ,5.50.000'],
    ['1234578.555', '#,##000000070###### .  # ,0.00.0,00', '00,000,0071,234,578 .  5 ,5.50.000'],
    ['1234578.555', '#,##00000,  ,00 , 0########    .  # ,0.00.0,00', '0,000,0  ,00, , 01,234,578    .  5 ,5.50.000'],
    ['1234578.555', '0cc###,00', '1,2cc34,579'],
    ['1234', '5000700', '5012734'],
    ['1234500', '0"-"0,.0', '123-4.5'],
    ['12.3', '0"."0.0"/"0', '1.2.3/0'],
    ['-12.3', '0"."0.0"/"0;(0"."0.0"/"0);"zero"', '(1.2.3/0)'],
    ['0', '0"."0.0"/"0;(0"."0.0"/"0);"zero"', 'zero']
  ])('formats %s with interleaved decimal mask %s', (value, mask, expected) => {
    expect(formatCellValue(value, undefined, mask)).toBe(expected);
    expect(formatFormulaText(Number(value), mask)).toBe(expected);
  });

  it('applies regional separators to padded and irregularly grouped decimals', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
    expect(formatCellValue('1000000', undefined, '##,00.00')).toBe('1.000.000,00');
    expect(formatFormulaText(1000000, '##.00,00')).toBe('1.000.000,00');
    expect(formatFormulaText(1, '000000,##')).toBe('000001,');
    expect(formatCellValue('12.3', undefined, '0"."0.0"/"0')).toBe('1.2,3/0');
    expect(formatFormulaText(12.3, '0"."0,0"/"0')).toBe('1.2,3/0');
  });

  it.each([
    ['130.31322', 's ss sss ssss', '2 02 02 02'],
    ['130.63332', 'h hh hhh hhhh', '15 15 15 15'],
    ['130.33332', 'h hh hhh hhhh', '7 07 07 07'],
    ['130.33332', '"hhh" hh HHH:mm:ssss \\ssss AM/PM', 'hhh 07 07:59:59 s59 AM'],
    ['130.33332', '[$-409]hhh:mm:ssss', '07:59:59'],
    ['130.33332', '[hh]:mm:ssss', '3127:59:59']
  ])('allows extra hour and second placeholders in %s with %s', (value, mask, expected) => {
    expect(formatCellValue(value, undefined, mask)).toBe(expected);
    expect(formatFormulaText(Number(value), mask)).toBe(expected);
  });

  it.each([
    ['130.33332', 'hm hmm hmmm hmmmm', false, '759 759 7May 7May'],
    ['60.5', 'hh:mm mmm mmmm mmmmm', false, '12:00 Feb February F'],
    ['60.5', 'hh:mm mmm mmmm mmmmm', true, '12:00 Mar March M'],
    ['60.5', 'mmmm:ss', false, 'February:00'],
    ['60.5', '[$-fr-FR]hh:mm mmmm', false, '12:00 février'],
    ['60.5', '[$-ru-RU-x-genlower]hh:mm mmmm', false, '12:00 февраля'],
    ['60.5', '[>=100]0;hh:mm mmmm', false, '12:00 February'],
    ['100', '[>=100]0;hh:mm mmmm', false, '100'],
    ['60.5', 'hh:mm "mmmm"', false, '12:00 mmmm']
  ] as const)('distinguishes month names and minutes in %s with %s (1904: %s)', (value, mask, date1904, expected) => {
    expect(formatCellValue(value, undefined, mask, date1904)).toBe(expected);
    expect(formatFormulaText(Number(value), mask, date1904)).toBe(expected);
  });

  it('preserves the month and time boundary without a viewer locale', () => {
    vi.stubGlobal('navigator', undefined);
    try {
      const mask = 'hm hmm hmmm hmmmm';
      // EXTRA!A43 in the Excel-authored formulas reference workbook.
      expect(formatFormulaText(130.33332, mask)).toBe('759 759 7May 7May');
      expect(formatCellValue('130.33332', undefined, mask)).toBe('759 759 7May 7May');
      expect(formatFormulaText(60.5, 'hh:mm mmmm')).toBe('12:00 February');
      expect(formatFormulaText(60.5, 'hh:mm mmmm', true)).toBe('12:00 March');
    } finally { vi.unstubAllGlobals(); }
  });

  it('localizes overlong month and weekday fields as full names while preserving literals', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR');
    const mask = 'hm hmmmmmm ddddddd "mmmmmm"';
    expect(formatFormulaText(130.33332, mask)).toBe('759 7mai mercredi mmmmmm');
    expect(formatCellValue('130.33332', undefined, mask)).toBe('759 7mai mercredi mmmmmm');
    expect(formatFormulaText(130.33332, '[$-de-DE]' + mask)).toBe('759 7Mai Mittwoch mmmmmm');
  });

  it.each([
    ['8.9', '0.0?', '8.9 ', [3]], ['88.99', '0.0?', '88.99', []],
    ['44.398', '???.???', ' 44.398', [0]], ['102.65', '???.???', '102.65 ', [6]],
    ['2.8', '???.???', '  2.8  ', [0, 1, 5, 6]], ['0', '0.???', '0.   ', [2, 3, 4]],
    ['1234.5', '#,##0.??', '1,234.5 ', [7]], ['12200500', '#.0?,', '12200.5 ', [7]],
    ['0.0899', '0.0? %', '8.99 %', []], ['0.089', '0.0?%', '8.9 %', [3]],
    ['-8.9', '"USD "0.0?;@', '-USD 8.9 ', [8]], ['-8.9', '0.0?;(0.0?)', '(8.9 )', [4]],
    ['5.25', '# ???/???', '5   1/4  ', [2, 3, 7, 8]], ['5.3', '# ???/???', '5   3/10 ', [2, 3, 8]],
    ['0.125', '# ?/?', ' 1/8', []], ['-1.75', '??/??', '- 7/4 ', [1, 5]],
    ['5.25', '# ??/16', '5  4/16', [2]], ['0.25', '? ?/??', '  1/4 ', [0, 5]],
    [String(Math.PI), '0.00E+?0', '3.14E+ 0', [6]], [String(Math.PI), '0.00E+??', '3.14E+ 0', [6]],
    ['1200', '0.0?E+?0', '1.2 E+ 3', [3, 6]], ['12300000000', '0.0?E+?0', '1.23E+10', []],
    ['-0.0012', '0.0?e-?0', '-1.2 e- 3', [4, 7]], ['0', '0.0?E+?0', '0.0 E+ 0', [3, 6]],
    ['0.00123454', '??0.00E+00', '  1.23E-03', [0, 1]], ['999.995', '??0.00E+?0', '  1.00E+ 3', [0, 1, 8]]
  ])('formats digit reservations in %s with %s', (value, code, expected, offsets) => {
    const result = format(value, undefined, code);
    expect(result.text).toBe(expected);
    expect(result.alignRight).toBe(true);
    expect((result.spacing ?? []).map(item => item.offset)).toEqual(offsets);
    expect((result.spacing ?? []).every(item => item.kind === 'pad' && item.glyph === '0')).toBe(true);
  });

  it.each([
    ['12.3', '??"-"0.0"·"?', ' 1-2.3· ', [0, 7]],
    ['123.34', '?0"."0.0\\/?', '12.3.3/4', []],
    ['1.2', '#"  "?/?', '1  1/5', []],
    ['-12.3', '0;[Red](??"-"0.0"/"?);0', '( 1-2.3/ )', [1, 8]],
    ['0', '??"-"0.0"/"?', '  -0.0/ ', [0, 1, 7]],
    ['12.3', '.0"·"?', '12.3· ', [5]],
    ['1200', '0.0"·"?E+?0', '1.2· E+ 3', [4, 7]],
    ['999.995', '??"·"0.00E+?0', '  ·1.00E+ 3', [0, 1, 9]],
    ['0.0012', '0."["0?"]"e-?0', '1.[2 ]e- 3', [4, 8]],
    ['1200', '0.0?E+?0"·"0', '1.2 E+ 0·3', [3, 6]]
  ] as const)('reserves digit widths between literals in %s with %s', (value, code, expected, offsets) => {
    const result = format(value, undefined, code);
    expect(result.text).toBe(expected);
    expect(result.alignRight).toBe(true);
    expect(result.spacing ?? []).toEqual(offsets.map(offset => ({ kind: 'pad', glyph: '0', offset })));
    expect(formatFormulaText(Number(value), code)).toBe(expected);
  });

  it('preserves a quoted fraction gap when the fractional part is hidden', () => {
    const code = '#"  "??/16';
    expect(format('5', undefined, code)).toEqual({ text: '5       ', alignRight: true, spacing: [
      { kind: 'pad', glyph: '0', offset: 3 }, { kind: 'pad', glyph: '0', offset: 4 },
      { kind: 'pad', glyph: '/', offset: 5 }, { kind: 'pad', glyph: '1', offset: 6 }, { kind: 'pad', glyph: '6', offset: 7 }
    ] });
    expect(formatFormulaText(5, code)).toBe('5       ');
  });

  it.each([
    [Math.PI, '000" "000/000', '003 016/113'],
    [Math.PI, '#" string "?/???', '3 string 16/113'],
    [-Math.PI, '#\\ ?/?;[Red]\\-#\\ #/#####', '-3 14093/99532'],
    [1.2345667, '"before "?/?" after"', 'before 11/9 after'],
    [1.2345667, '# ?/" divisor "?', '1 2/ divisor 9'],
    [1.2345667, '# ?/"divided by "?', '1 2/divided by 9'],
    [1.2345667, '?/" "12', '15/ 12'],
    [1.2345667, '?/\\ 12', '15/ 12'],
    [2.379, '# ?/16" inch"', '2 6/16 inch'],
    [1e-19, '#/?', '0/1'],
    [2.05, '0/8', '16/8'],
    [2.05, '# ?/10', '2 1/10'],
    [1234.25, '#,##0 ?/?', '1,234 1/4'],
    [1.96, '# #/#', '2'],
    [1.96, '# ?/ ?', '2     '],
    [1.5, '#"; "?/\\"?', '1; 1/"2'],
    [2, '0 0/00', '2 0/01']
  ] as const)('renders fraction %s with %s', (value, mask, expected) => {
    expect(formatCellValue(String(value), undefined, mask)).toBe(expected);
    expect(formatFormulaText(value, mask)).toBe(expected);
  });

  it('preserves numeral glyphs, colors, percentage and locale punctuation across interleaved slots', () => {
    expect(format('12.3', undefined, '[Blue][DBNum3][$-411]??"-"0.0"·"?_7')).toEqual({
      text: ' １-２.３·  ', color: '#0000FF', alignRight: true, spacing: [
        { kind: 'pad', glyph: '０', offset: 0 }, { kind: 'pad', glyph: '０', offset: 7 }, { kind: 'pad', glyph: '7', offset: 8 }
      ]
    });
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
    expect(formatCellValue('0.089', undefined, '0.0"·"?%')).toBe('8,9· %');
    expect(formatFormulaText(0.089, '0,0"·"?%')).toBe('8,9· %');
    expect(formatCellValue('1200', undefined, '[$-409]0.0"."?e+?0')).toBe('1,2. e+ 3');
    expect(formatFormulaText(1200, '0,0"."?e+?0')).toBe('1,2. e+ 3');
  });

  it('reserves the missing fraction glyphs while retaining literal spaces and section colors', () => {
    expect(format('5', undefined, '# ??/16')).toEqual({ text: '5      ', alignRight: true, spacing: [
      { kind: 'pad', glyph: '0', offset: 2 }, { kind: 'pad', glyph: '0', offset: 3 },
      { kind: 'pad', glyph: '/', offset: 4 }, { kind: 'pad', glyph: '1', offset: 5 }, { kind: 'pad', glyph: '6', offset: 6 }
    ] });
    const result = format('-12.3', undefined, '[Red][<0](0.0?);[Blue]0.0?;0;"ID "@');
    expect(result).toMatchObject({ text: '(12.3 )', color: '#FF0000', spacing: [{ kind: 'pad', glyph: '0', offset: 5 }] });
    expect(format('0', undefined, '0.00;(0.00);"–"??_);@')).toEqual({ text: '–   ', alignRight: true, spacing: [
      { kind: 'pad', glyph: '0', offset: 1 }, { kind: 'pad', glyph: '0', offset: 2 }, { kind: 'pad', glyph: ')', offset: 3 }
    ] });
    expect(format('x', 'text', '0.0?;0;0;"ID ? "@')).toEqual({ text: 'ID ? x' });
    expect(format('10', undefined, '0" literal ?"')).toEqual({ text: '10 literal ?' });
    expect(format('1234.5', undefined, '0.??E+00')).toEqual({ text: '1.23E+03', alignRight: true });
  });

  it.each([
    [99.995, '100.00E+00'], [100, '100.00E+00'], [199.99, '199.99E+00'], [1000, '1.00E+03'],
    [0.000894549, '894.55E-06'], [0.000999991, '999.99E-06'], [0.000999999, '1.00E-03']
  ])('rounds engineering values without losing their exponent group (%s)', (value, expected) => {
    expect(formatCellValue(String(value), undefined, '##0.00E+00')).toBe(expected);
    expect(formatCellValue(String(-value), undefined, '##0.00E+00')).toBe('-' + expected);
  });

  it('honors the exponent marker, its sign rule and the active format section', () => {
    expect(formatCellValue('12200000', undefined, '#0.0E+0')).toBe('12.2E+6');
    expect(formatCellValue('0.01', undefined, '0E-0')).toBe('1E-2');
    expect(formatCellValue('1200', undefined, '0e-00')).toBe('1e03');
    expect(formatCellValue('1e-310', undefined, '0.0?E+?0')).toBe('1.0 E-310');
    expect(format('-1200', undefined, '0.0?E+?0;[Red](0.0?E+?0);0')).toMatchObject({ text: '(1.2 E+ 3)', color: '#FF0000' });
    expect(formatCellValue('1200', undefined, '0" e+00 literal"')).toBe('1200 e+00 literal');
  });

  it('retains the active accounting section as plain text and width directives', () => {
    expect(format('1234.5', undefined, 44)).toEqual({ text: ' $1,234.50 ', spacing: [
      { kind: 'pad', glyph: '(', offset: 0 }, { kind: 'fill', glyph: ' ', offset: 2 }, { kind: 'pad', glyph: ')', offset: 10 }
    ] });
    expect(formatCellValue('-1234.5', undefined, 44)).toBe(' $(1,234.50)');
    expect(format('0', undefined, 44)).toEqual({ text: ' $-   ', alignRight: true, spacing: [
      { kind: 'pad', glyph: '(', offset: 0 }, { kind: 'fill', glyph: ' ', offset: 2 },
      { kind: 'pad', glyph: '0', offset: 3 }, { kind: 'pad', glyph: '0', offset: 4 }, { kind: 'pad', glyph: ')', offset: 5 }
    ] });
    expect(formatCellValue('label', 'text', 44)).toBe(' label ');
    expect(format('5', undefined, '[Blue][>0]0*🙂;[Red](0)*·;0;"ID "@_W')).toEqual({
      text: '5', color: '#0000FF', spacing: [{ kind: 'fill', glyph: '🙂', offset: 1 }]
    });
    expect(format('label', 'text', '0*.;0;0;"ID "@_W')).toEqual({
      text: 'ID label ', spacing: [{ kind: 'pad', glyph: 'W', offset: 8 }]
    });
    expect(format('10', undefined, '0" *_ literal"\\*_W')).toEqual({
      text: '10 *_ literal* ', spacing: [{ kind: 'pad', glyph: 'W', offset: 14 }]
    });
  });

  it('uses source formats with both worksheet parsers, without changing stored values or types', async () => {
    const fast = await loadXlsxWorkbook(await createNumberFormatWorkbook());
    expect(await loadXlsxWorkbook(await createNumberFormatWorkbook({ general: true }))).toEqual(fast);
    const sheet = fast.sheets[0];
    const table = createSheetTable(sheet, 2);
    expect(Array.from({ length: 20 }, (_, i) => select(table, 1, i + 1)?.textContent?.trim())).toEqual([
      '1,234.50', '12.5%', '1900-02-29 12:00:00', '36:00:00', '(1,234.50)', '—', 'ID 00123', '42', '', '00123',
      '$34.50', '1 1/2', '1.23E+03', '€1,234.50', '0007', '50.0%', 'TRUE', '', 'ID <b>literal</b>', '00123'
    ]);
    expect(select(table, 1, 19)?.children).toHaveLength(0);
    expect(select(table, 1, 5)?.style.color).toBe('rgb(255, 0, 0)');
    expect(select(table, 2, 1)?.textContent).toBe('35.0%');
    expect(select(table, 2, 9)?.textContent).toBe('jeudi 29 février 2024');
    expect(select(table, 2, 16)?.textContent).toBe('0.5');
    expect(sheet.rows[0].cells.find(cell => cell.ref === 'J1')).toMatchObject({ value: '00123', valueType: 'text' });
    expect(sheet.rows[0].cells.find(cell => cell.ref === 'B1')?.value).toBe('0.125');
    expect(sheet.rows[0].cells.find(cell => cell.ref === 'I1')?.value).toBe('35');
  });

  it.each([false, true])('uses workbook date epochs and formats cached or evaluated formulas (1904: %s)', async date1904 => {
    const sheet = (await loadXlsxWorkbook(await createNumberFormatWorkbook({ date1904, formulas: true }))).sheets[0];
    const table = createSheetTable(sheet, 2);
    expect(sheet.date1904).toBe(date1904 || undefined);
    expect(select(table, 1, 3)?.textContent).toBe(date1904 ? '1904-03-01 12:00:00' : '1900-02-29 12:00:00');
    expect(select(table, 1, 4)?.textContent).toBe('36:00:00');
    expect(Array.from({ length: 7 }, (_, i) => select(table, 2, i + 2)?.textContent)).toEqual([
      '37.6%', '2024-02-29 14:30:00', '=UNKNOWN(A1)', '#DIV/0!', 'ID 00123', '', '5.00'
    ]);
    expect(select(table, 2, 9)?.textContent).toBe('jeudi 29 février 2024');
    expect(select(table, 2, 10)?.textContent).toBe('2024年3月 金曜日 午後 2:30');
    expect(sheet.rows[1].cells.find(cell => cell.ref === 'B2')?.value).toBe('0.376');
    const last = sheet.rows.at(-1)!.cells[0];
    expect(resolveCellValue(sheet, last)).toBe('2470');
    expect(last.value).toBe('2470');
  });

  it('keeps custom format definitions isolated between workbooks with the same format ID', async () => {
    const first = await loadXlsxWorkbook(await createNumberFormatWorkbook());
    const second = await loadXlsxWorkbook(await createNumberFormatWorkbook({ percentCode: '0.00%', paletteColor: 'FF995533' }));
    const secondTable = createSheetTable(second.sheets[0], 2);
    const firstTable = createSheetTable(clonePreviewWorkbook(first).sheets[0], 2);
    expect(select(secondTable, 1, 2)?.textContent).toBe('12.50%');
    expect(select(firstTable, 1, 2)?.textContent).toBe('12.5%');
    expect(select(secondTable, 2, 11)?.style.color).toBe('rgb(153, 85, 51)');
    expect(select(firstTable, 2, 11)?.style.color).toBe('rgb(21, 122, 110)');
  });

  it('applies selected section colors to formulas, rich runs and conditional number formats', async () => {
    const sheet = (await loadXlsxWorkbook(await createNumberFormatWorkbook({ formulas: true }))).sheets[0];
    const table = createSheetTable(sheet, 2);
    expect(select(table, 2, 2)?.style.color).toBe('rgb(0, 255, 0)');
    expect(select(table, 2, 10)?.style.color).toBe('rgb(255, 0, 255)');
    expect(select(table, 2, 12)?.style.color).toBe('rgb(0, 0, 255)');
    const conditional = select(table, 2, 13);
    expect(conditional?.textContent).toBe('0.00');
    expect(conditional?.style.color).toBe('rgb(102, 51, 153)');
    const rich = select(table, 2, 14);
    expect(rich?.textContent).toBe('ID Abcd');
    expect(rich?.style.color).toBe('rgb(0, 255, 255)');
    expect(rich?.querySelector<HTMLElement>('span[style]')?.style.color).toBe('');
    expect(select(table, 2, 15)?.style.color).toBe('rgb(255, 0, 0)');
    sheet.showFormulas = true;
    const formula = select(createSheetTable(sheet, 2), 2, 10);
    expect(formula?.textContent).toBe('=I2+1');
    expect(formula?.style.color).toBe('');
  });

  it('formats clipped merge anchors and distant calculated cells within bounded windows', async () => {
    const sheet = (await loadXlsxWorkbook(await createNumberFormatWorkbook({ formulas: true }))).sheets[0];
    const grid = document.body.appendChild(document.createElement('div'));
    Object.defineProperty(grid, 'clientWidth', { value: 800 });
    const view = new SheetRowWindow(sheet, grid);
    try {
      grid.scrollLeft = 4400;
      grid.scrollTop = 26 * 1000;
      grid.dispatchEvent(new Event('scroll'));
      await vi.waitFor(() => {
        const anchor = view.table.querySelector<HTMLElement>('[data-merge-ref="A500"]');
        expect(anchor?.textContent).toBe('(1,234.50)');
        expect(anchor?.style.color).toBe('rgb(255, 0, 0)');
      });
      grid.scrollLeft = 12_000;
      grid.scrollTop = 26 * 2000;
      grid.dispatchEvent(new Event('scroll'));
      await vi.waitFor(() => expect(select(view.table, 2000, 64)?.textContent).toBe('2,470.00'));
      expect(view.table.querySelectorAll('tbody tr[aria-rowindex]')).toHaveLength(100);
      expect(sheet.rows.at(-1)!.cells[0].value).toBe('2470');
    } finally { view.destroy(); }
  });

  it('falls back safely for malformed, excessively long or non-numeric inputs', () => {
    expect(formatCellValue('0x10', undefined, 2)).toBe('0x10');
    expect(formatCellValue('2.6', undefined, '0'.repeat(256))).toBe('2.6');
    expect(formatCellValue('2024 not an ISO date', 'date', 'yyyy-mm-dd')).toBe('2024 not an ISO date');
    expect(formatCellValue('2025-02-29', 'date', 'yyyy-mm-dd')).toBe('2025-02-29');
    expect(formatCellValue('1e1000', undefined, 2)).toBe('1e1000');
    expect(formatCellValue('5', undefined, '[>2]0.0;"under"')).toBe('5.0');
    expect(formatCellValue('1', undefined, '[>2]0.0;"under"')).toBe('under');
  });

  it('localizes date names within the selected format section and preserves quoted text', () => {
    const code = '[>=45000][$-407]dddd "mmmm" d mmmm yyyy;[$-040C]dddd d mmmm yyyy';
    expect(formatCellValue('2024-02-29', 'date', code)).toBe('Donnerstag mmmm 29 Februar 2024');
    expect(formatCellValue('60.5', undefined, code)).toBe('mercredi 29 février 1900');
    expect(formatCellValue('60.5', undefined, code, true)).toBe('mardi 1 mars 1904');
    expect(formatCellValue('2024-07-04', 'date', '[$-00000804]mmmmm')).toBe('七');
    expect(formatCellValue('60.5', undefined, '[$-FFFF]"[$-411]" d mmmm')).toBe('[$-411] 29 February');
    expect(formatCellValue('1234.5', undefined, '[$€-407]#,##0.00')).toBe('€1,234.50');
  });

  it.each([
    ['2024-05-28', 'date', '[$-ja-JP-x-gannen]ggge"年"m"月"d"日";@', false, '令和6年5月28日'],
    ['2019-05-01', 'date', '[$-ja-JP-x-gannen]ggge"年"m"月"d"日"', false, '令和元年5月1日'],
    ['2019-04-30', 'date', '[$-411]ggge"年"m"月"d"日"', false, '平成31年4月30日'],
    ['2020-02-11', 'date', '[$-1030411]dd\\-mm\\-ee', false, '11-02-02'],
    ['2020-02-11', 'date', '[$-1B030411]dd\\-mm\\-ee', false, '十一-二-二'],
    ['2020-02-11', 'date', '[$-107041E]dd\\-mm\\-yyyy', false, '11-02-2563'],
    ['2020-02-11', 'date', '[$-D07041E]dd\\-mm\\-yyyy', false, '๑๑-๐๒-๒๕๖๓'],
    ['2020-02-11', 'date', '[$-th-TH,0D07]dd\\-mm\\-yyyy', true, '๑๑-๐๒-๒๕๖๓'],
    ['2020-02-11', 'date', '[$-1050412]yyyy/mm/dd', false, '4353/02/11'],
    ['2024-02-29', 'date', '[$-1040404]ggge"年"m"月"d"日"', true, '民國113年2月29日'],
    ['60', undefined, '[$-107041E]yyyy-mm-dd', false, '2443-02-29'],
    ['60', undefined, '[$-107041E]yyyy-mm-dd', true, '2447-03-01'],
    ['1234.5', undefined, '[$-409]#,##0.00', false, '1,234.50'],
    ['1234.5', undefined, '[$-de-DE]#,##0.00', false, '1,234.50'],
    ['1234.5', undefined, '[$T1-th-TH,D00]#,##0.00', false, 'T1๑,๒๓๔.๕๐'],
    ['-12', undefined, '[$-th-TH,D00]0;[Red][$-ar-SA,200]"V2 "0\\7', false, 'V2 ١٢7'],
    ['0.5', undefined, '[$-th-TH,D00]hh:mm:ss "Q2"', false, '๑๒:๐๐:๐๐ Q2'],
    ['2024-02-29', 'date', '[$-ru-RU-x-genlower]mmmm yyyy', false, 'февраля 2024'],
    ['2024-02-29', 'date', '[$-ru-RU-x-genupper]dd mmmm yyyy', true, '29 ФЕВРАЛЯ 2024'],
    ['2024-02-29', 'date', '[$-RU-ru-X-NOMLOWER]dd mmmm yyyy', false, '29 февраль 2024'],
    ['60', undefined, '[$-ru-RU-x-genlower]dd mmmm yyyy', false, '29 февраля 1900'],
    ['2024-02-29', 'date', '[$-en-US-x-genupper]mmmm', false, 'February'],
  ] as const)('renders calendar and numeral directives for %s with %s', (value, type, code, date1904, expected) => {
    expect(formatCellValue(value, type, code, date1904)).toBe(expected);
  });

  it.each(savedNumeralFormats)('uses Excel numeral glyphs for %s and %s', (legacy, named, expected) => {
    const value = 1234567890;
    for (const code of [legacy, named, (parseInt(legacy, 16) + 0x80000000).toString(16)]) {
      expect(formatCellValue(String(value), undefined, `[$-${code}]0`)).toBe(expected);
      expect(formatFormulaText(value, `[$-${code}]"ID 2 "0\\7`)).toBe(`ID 2 ${expected}7`);
    }
  });

  it('keeps authored numerals and uses the saved glyphs for digit reservations', () => {
    expect(format('6', undefined, '[$-ko-KR,2500]"ID 6 "?0')).toEqual({
      text: 'ID 6  六', alignRight: true, spacing: [{ kind: 'pad', glyph: '零', offset: 5 }]
    });
    expect(formatFormulaText(6, '[DBNum2][$-25000412]00')).toBe('零六');
  });

  it.each([false, true])('formats explicit Japanese era years and Chinese lunar dates (1904: %s)', date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR');
    const serial = date1904 ? 41151 : 42613;
    for (const calendar of ['003', '083']) {
      expect(formatFormulaText(serial, `[$-${calendar}0401]jj-mm-aaaa`, date1904)).toBe('31-08-28');
    }
    for (const calendar of ['00F', '011', '08F', '091']) {
      expect(formatFormulaText(serial, `[$-${calendar}0401]jj-mm-aaaa`, date1904)).toBe('29-07-2016');
    }
    expect(formatCellValue('2019-04-30', 'date', '[$-ja-JP,03]yyyy-mm-dd', date1904)).toBe('31-04-30');
    expect(formatCellValue('2019-05-01', 'date', '[$-ja-JP,03]yyyy-mm-dd', date1904)).toBe('1-05-01');
    expect(formatCellValue('2019-05-01', 'date', '[$-ja-JP-x-gannen,03]yyyy-mm-dd', date1904)).toBe('元-05-01');
    expect(formatCellValue('2019-05-01', 'date', '[$-ja-JP]yyyy-mm-dd', date1904)).toBe('2019-05-01');
    for (const [iso, expected] of [
      ['2023-03-21', '2023-02-30'], ['2023-03-22', '2023-02-01'], ['2023-04-19', '2023-02-29'],
      ['2023-04-20', '2023-03-01'], ['2024-02-09', '2023-12-30'], ['2024-02-10', '2024-01-01']
    ]) {
      expect(formatCellValue(iso, 'date', '[$-zh-CN,0F]yyyy-mm-dd', date1904)).toBe(expected);
    }
    expect(formatCellValue('2023-03-22T14:30:45Z', 'date', '[$-zh-CN,0211]yyyy mmmm dd hh:mm:ss "Q2"', date1904))
      .toBe('٢٠٢٣ 闰二月 ٠١ ١٤:٣٠:٤٥ Q2');
  });

  it.each([false, true])('uses Chinese lunar month boundaries from the calendar table (1904: %s)', date1904 => {
    // Hong Kong Observatory Gregorian-Lunar Calendar Conversion Tables for the listed years.
    for (const [iso, numeric, named] of [
      ['1917-04-01', '1917-02-10', '1917 闰二月 10'],
      ['1922-07-01', '1922-05-07', '1922 闰五月 07'],
      ['1987-08-01', '1987-06-07', '1987 闰六月 07'],
      ['1987-08-24', '1987-07-01', '1987 七月 01'],
      ['2018-12-01', '2018-10-24', '2018 十月 24'],
      ['2027-03-01', '2027-01-24', '2027 正月 24']
    ]) {
      expect(formatCellValue(iso, 'date', '[$-F0804]yyyy-mm-dd', date1904)).toBe(numeric);
      expect(formatCellValue(iso, 'date', '[$-zh-CN,11]yyyy mmmm dd', date1904)).toBe(named);
    }
    const code = '[$-zh-CN,0F]yyyy-mm-dd';
    expect(formatCellValue('2101-01-28', 'date', code, date1904)).toBe('2100-12-29');
    expect(formatCellValue('2101-01-29', 'date', code, date1904)).toBe('2101-01-01');
  });

  it('uses the first table date and preserves earlier dates in the 1900 date system', () => {
    const code = '[$-zh-CN,0F]yyyy-mm-dd';
    expect(formatCellValue('1901-02-18', 'date', code)).toBe('1900-12-30');
    expect(formatCellValue('1901-02-19', 'date', code)).toBe('1901-01-01');
    expect(formatCellValue('60', undefined, code)).toBe('1900-02-29');
  });

  it.each([false, true])('formats Korean lunar dates in styles and TEXT (1904: %s)', date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR');
    const serial = date1904 ? 41151 : 42613;
    // Excel's fixed results in the Calendars sheet of TDF attachment 127253, E13 and E25.
    for (const calendar of ['012', '092']) {
      expect(formatFormulaText(serial, `[$-${calendar}0401]jj-mm-aaaa`, date1904)).toBe('29-07-2016');
    }
    for (const [iso, expected] of [
      ['2017-02-25', '2017-01-29'], ['2017-02-26', '2017-02-01'], ['2017-03-27', '2017-02-30'], ['2017-03-28', '2017-03-01'],
      ['2023-03-21', '2023-02-30'], ['2023-03-22', '2023-02-01'], ['2023-04-20', '2023-03-01'],
      ['2024-02-09', '2023-12-30'], ['2024-02-10', '2024-01-01']
    ]) {
      expect(formatCellValue(iso, 'date', '[$-ko-KR,12]yyyy-mm-dd', date1904)).toBe(expected);
    }
    expect(formatCellValue('2023-03-22T14:30:45Z', 'date', '[$-ko-KR,0212]yyyy mmmm dd hh:mm:ss "Q2"', date1904))
      .toBe('٢٠٢٣ 윤٢월 ٠١ ١٤:٣٠:٤٥ Q2');
    expect(formatCellValue('60', undefined, '[$-ko-KR,12]yyyy-mm-dd')).toBe('1900-02-29');
  });

  it.each([false, true])('formats Japanese lunar months with the saved calendar code (1904: %s)', date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR');
    const serial = date1904 ? 41151 : 42613;
    // Cached results in the Calendars sheet of TDF attachment 127253.
    for (const calendar of ['00E', '08E', '013', '093']) {
      expect(formatFormulaText(serial, `[$-${calendar}0401]jj-mm-aaaa`, date1904)).toBe('29-07-2016');
    }
    for (const [iso, expected] of [
      ['1966-01-21', '1965-12-30'], ['1966-01-22', '1966-01-01'],
      ['2017-02-26', '2017-02-01'], ['2017-06-24', '2017-05-01'], ['2017-07-23', '2017-06-01']
    ]) {
      expect(formatCellValue(iso, 'date', '[$-ja-JP,0E]yyyy-mm-dd', date1904)).toBe(expected);
    }
    expect(formatCellValue('2012-04-21', 'date', '[$-E0000]mmmm d yyyy', date1904)).toBe('閏三月 1 2012');
    expect(formatCellValue('2017-06-24T14:30:45Z', 'date', '[$-ja-JP,0213]yyyy mmmm dd hh:mm:ss "Q2"', date1904))
      .toBe('٢٠١٧ 閏五月 ٠١ ١٤:٣٠:٤٥ Q2');
    expect(formatCellValue('60', undefined, '[$-ja-JP,13]yyyy-mm-dd')).toBe('1900-02-29');
  });

  it.each([false, true])('formats Saka dates and preserves clock fields (1904: %s)', date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR');
    // Excel's fixed results in the Calendars sheet of TDF attachment 127253, E11 and E23.
    const serial = date1904 ? 41151 : 42613;
    for (const calendar of ['010', '090']) {
      expect(formatFormulaText(serial, `[$-${calendar}0401]jj-mm-aaaa`, date1904)).toBe('09-06-1938');
    }
    const fields = '[$-en-IN,10]yyyy-mm-dd';
    for (const [iso, expected] of [
      ['2023-03-21', '1944-12-30'], ['2023-03-22', '1945-01-01'],
      ['2024-03-20', '1945-12-30'], ['2024-03-21', '1946-01-01'], ['2024-04-21', '1946-02-01']
    ]) {
      expect(formatCellValue(iso, 'date', fields, date1904)).toBe(expected);
    }
    expect(formatCellValue('2007-12-17', 'date', '[$-en-US,10]d mmmm yyyy', date1904)).toBe('26 Agrahayana 1929');
    expect(formatCellValue('2024-03-21T14:30:45Z', 'date', '[$-hi-IN,0410]dd mmmm yyyy hh:mm:ss "Q2"', date1904))
      .toBe('०१ चैत्र १९४६ १४:३०:४५ Q2');
    expect(formatCellValue('2024-03-21T14:30:45Z', 'date', '[$-en-US,10]yy m dd mm:ss hh:mm', date1904))
      .toBe('46 1 01 30:45 14:30');
    expect(formatCellValue('2024-03-21T14:30:45Z', 'date', '[$-en-US,10]mmm hh:mm mmmmm', date1904))
      .toBe('Chaitra 14:30 C');
    const sections = '[>=40000][Red][$-100401]d/m/yyyy;[>0][Blue][$-409]d/m/yyyy;0';
    expect(format(String(serial), undefined, sections, date1904)).toEqual({ text: '9/6/1938', color: '#FF0000' });
    expect(format('1', undefined, sections, date1904)).toEqual({
      text: date1904 ? '2/1/1904' : '1/1/1900', color: '#0000FF'
    });
    expect(formatCellValue('60', undefined, fields, date1904)).toBe(date1904 ? '1825-12-11' : '1900-02-29');
    expect(formatCellValue('0', undefined, fields, date1904)).toBe(date1904 ? '1825-10-11' : '1900-01-00');
  });

  it.each([false, true])('formats Hebrew month boundaries and leap Adar (1904: %s)', date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR');
    // Excel's fixed results in the Calendars sheet of TDF attachment 127253, E8 and E20.
    const serial = date1904 ? 41151 : 42613;
    for (const calendar of ['008', '088']) {
      expect(formatFormulaText(serial, `[$-${calendar}0401]jj-mm-aaaa`, date1904)).toBe('27-12-5776');
    }
    const fields = '[$-he-IL,08]yyyy-mm-dd';
    for (const [iso, expected] of [
      ['2023-03-23', '5783-07-01'], ['2023-09-16', '5784-01-01'],
      ['2024-02-09', '5784-05-30'], ['2024-02-10', '5784-06-01'],
      ['2024-03-10', '5784-06-30'], ['2024-03-11', '5784-07-01'],
      ['2024-04-08', '5784-07-29'], ['2024-04-09', '5784-08-01']
    ]) {
      expect(formatCellValue(iso, 'date', fields, date1904)).toBe(expected);
    }
    expect(formatCellValue('2024-02-10', 'date', '[$-he-IL,08]d mmmm yyyy', date1904)).toBe('1 אדר א׳ 5784');
    expect(formatCellValue('2024-03-11', 'date', '[$-he-IL,08]d mmmm yyyy', date1904)).toBe('1 אדר ב׳ 5784');
    expect(formatCellValue('2007-12-17', 'date', '[$-en-US,08]d mmmm yyyy', date1904)).toBe('8 Tevet 5768');
    expect(formatCellValue('2024-03-11T14:30:45Z', 'date', '[$-en-US,0208]dd mmmm yyyy hh:mm:ss "Q2"', date1904))
      .toBe('٠١ Adar II ٥٧٨٤ ١٤:٣٠:٤٥ Q2');
    expect(formatCellValue('60', undefined, fields, false)).toBe('1900-02-29');
  });

  it.each([false, true])('formats tabular Hijri dates and legacy B2 masks (1904: %s)', date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR');
    const serial = date1904 ? 41151 : 42613;
    // Excel's fixed results in the Calendars sheet of TDF attachment 127253, E6 and E18.
    for (const calendar of ['006', '086']) {
      expect(formatFormulaText(serial, `[$-${calendar}0401]jj-mm-aaaa`, date1904)).toBe('28-11-1437');
    }
    expect(formatFormulaText(serial, 'b2jj-mm-aaaa', date1904)).toBe('28-11-1437');
    expect(formatFormulaText(serial, 'B1jj-mm-aaaa', date1904)).toBe('31-08-2016');
    const fields = '[$-ar-SA,06]yyyy-mm-dd';
    for (const [iso, expected] of [
      ['2024-03-09', '1445-08-29'], ['2024-03-10', '1445-09-01'],
      ['2024-04-08', '1445-09-30'], ['2024-04-09', '1445-10-01']
    ]) {
      expect(formatCellValue(iso, 'date', fields, date1904)).toBe(expected);
    }
    expect(formatCellValue('2024-03-10T14:30:45Z', 'date', '[$-en-US,0206]dd mmmm yyyy hh:mm:ss "Q2"', date1904))
      .toBe('٠١ Ramadan ١٤٤٥ ١٤:٣٠:٤٥ Q2');
    expect(formatCellValue('2024-03-10', 'date', '[$-ar-SA]B2d mmmm yyyy', date1904)).toBe('1 رمضان 1445');
    const sections = '[>=40000][Red]B2dd-mm-yyyy;[>0][Blue]B1dd-mm-yyyy;0';
    expect(format(String(serial), undefined, sections, date1904)).toEqual({ text: '28-11-1437', color: '#FF0000' });
    expect(format('1', undefined, sections, date1904)).toEqual({
      text: date1904 ? '02-01-1904' : '01-01-1900', color: '#0000FF'
    });
    expect(formatCellValue('0', undefined, '"B2 "0;B2dd-mm-yyyy', date1904)).toBe('B2 0');
    expect(formatCellValue('0', undefined, 'B2dd-mm-yyyy', false)).toBe('29-08-1317');
    expect(formatCellValue('60', undefined, 'B2dd-mm-yyyy', false)).toBe('29-10-1317');
  });

  it.each([false, true])('formats Persian new year and leap Esfand (1904: %s)', async date1904 => {
    const fields = '[$-fa-IR,16]yyyy/mm/dd';
    for (const [iso, expected] of [
      ['2024-03-19', '1402/12/29'], ['2024-03-20', '1403/01/01'],
      ['2025-03-20', '1403/12/30'], ['2025-03-21', '1404/01/01']
    ]) {
      expect(formatCellValue(iso, 'date', fields, date1904)).toBe(expected);
    }
    expect(formatCellValue('2024-03-20T14:30:45Z', 'date', '[$-en-US,0316]dd mmmm yyyy hh:mm:ss "Q2"', date1904))
      .toBe('۰۱ Farvardin ۱۴۰۳ ۱۴:۳۰:۴۵ Q2');
    expect(formatCellValue('60', undefined, fields)).toBe('1900/02/29');
    const sheet = (await loadXlsxWorkbook(await createPersianCalendarWorkbook(date1904))).sheets[0];
    const table = createSheetTable(sheet, 1);
    expect(Array.from({ length: 4 }, (_, i) => select(table, 1, i + 1)?.textContent)).toEqual([
      '1403/01/01', '1403/01/01', '۰۱ فروردین ۱۴۰۴ ۱۴:۳۰:۴۵', date1904 ? '43910' : '45372'
    ]);
  });

  it.each([false, true])('uses Microsoft month boundaries for Umm al-Qura (1904: %s)', date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR');
    const serial = date1904 ? 41154 : 42616;
    // The dates in the Calendars sheet of Excel attachment 127136 distinguish these IDs.
    expect(formatFormulaText(serial, '[$-0060401]jj-mm-aaaa', date1904)).toBe('01-12-1437');
    for (const calendar of ['017', '097']) {
      expect(formatFormulaText(serial, `[$-${calendar}0401]jj-mm-aaaa`, date1904)).toBe('02-12-1437');
    }
    const fields = '[$-ar-SA,17]yyyy-mm-dd';
    for (const [iso, expected] of [
      ['1905-03-06', '1322-12-30'], ['1905-03-07', '1323-01-01'],
      ['2024-03-10', '1445-08-29'], ['2024-03-11', '1445-09-01'],
      ['2077-11-16', '1500-12-30'], ['2077-11-17', '1501-01-01']
    ]) {
      expect(formatCellValue(iso, 'date', fields, date1904)).toBe(expected);
    }
    expect(formatCellValue('1905-03-07T14:30:45Z', 'date', '[$-en-US,0217]dd mmmm yyyy hh:mm:ss "Q2"', date1904))
      .toBe('٠١ Muharram ١٣٢٣ ١٤:٣٠:٤٥ Q2');
    expect(formatCellValue('1900-04-29', 'date', fields)).toBe('1317-12-29');
    expect(formatCellValue('1900-04-30', 'date', fields)).toBe('1318-01-01');
    expect(formatCellValue('1900-05-29', 'date', '[$-en-US,17]d mmmm yyyy')).toBe('1 Safar 1318');
    expect(formatCellValue('60', undefined, fields)).toBe('1900-02-29');
  });

  it.each([false, true])('renders Umm al-Qura styles and uncached TEXT with raw serials (1904: %s)', async date1904 => {
    const sheet = (await loadXlsxWorkbook(await createUmmAlQuraWorkbook(date1904))).sheets[0];
    const table = createSheetTable(sheet, 1);
    expect(Array.from({ length: 6 }, (_, i) => select(table, 1, i + 1)?.textContent)).toEqual([
      '02-12-1437', '02-12-1437', '01-12-1437', '1 Muharram 1323', date1904 ? '41155' : '42617',
      '٠١ Muharram ١٣٢٣ ١٤:٣٠:٤٥'
    ]);
    expect(select(table, 1, 6)?.style.color).toBe('rgb(0, 0, 255)');
  });

  it('takes Russian month forms from the active section and changes only full month fields', () => {
    const code = '[>45000][Blue][$-ru-RU-x-genupper]mmmm;[>0][Red][$-ru-RU-x-genlower]mmmm;0;"mmmm "@';
    expect(format('45351', undefined, code)).toEqual({ text: 'ФЕВРАЛЯ', color: '#0000FF' });
    expect(format('43872', undefined, code)).toEqual({ text: 'февраля', color: '#FF0000' });
    expect(formatCellValue('0', undefined, code)).toBe('0');
    expect(formatCellValue('Дата', 'text', code)).toBe('mmmm Дата');
    const fields = 'mmm mmmmm "mmmm" mm hh:mm dddd';
    expect(formatCellValue('45351.5', undefined, '[$-ru-RU-x-genupper]' + fields))
      .toBe(formatCellValue('45351.5', undefined, '[$-ru-RU]' + fields));
  });

  it.each([false, true])('uses formatCode16 with styles, TEXT and original serials (1904: %s)', async date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-GB');
    const sheet = (await loadXlsxWorkbook(await createExtendedLocaleWorkbook(date1904))).sheets[0];
    const table = createSheetTable(sheet, 4);
    expect(Array.from({ length: 6 }, (_, i) => select(table, 1, i + 1)?.textContent)).toEqual([
      '令和元年5月1日', '๑๑-๐๒-๒๕๖๓', '令和元', 'Thursday, 29 February 2024', '14:30:45', '42.00'
    ]);
    expect(select(table, 1, 5)?.style.color).toBe('rgb(0, 0, 255)');
    expect(select(table, 2, 1)?.textContent).toBe('平成31年4月30日');
    expect(select(table, 2, 2)?.textContent).toBe(date1904 ? '42411' : '43873');
    expect(select(table, 2, 3)?.textContent).toBe('๑๑-๐๒-๒๕๖๓');
    expect(Array.from({ length: 3 }, (_, i) => select(table, 2, i + 4)?.textContent)).toEqual([
      '1 אדר ב׳ 5784', '27-12-5776', '٠١ Adar II ٥٧٨٤ ١٤:٣٠:٤٥'
    ]);
    expect(select(table, 2, 6)?.style.color).toBe('rgb(0, 0, 255)');
    expect(Array.from({ length: 4 }, (_, i) => select(table, 3, i + 1)?.textContent)).toEqual([
      '29 февраля 2024', '29 февраль 2024', '29 ФЕВРАЛЯ 2024', '29 ФЕВРАЛЯ 2024'
    ]);
    expect(select(table, 3, 4)?.style.color).toBe('rgb(255, 0, 0)');
    expect(resolveCellValue(sheet, sheet.rows[2].cells[0])).toBe(date1904 ? '43889' : '45351');
    expect(select(table, 3, 5)?.textContent).toBe('28-11-1437');
    expect(select(table, 3, 6)?.textContent).toBe('28-11-1437');
    expect(Array.from({ length: 4 }, (_, i) => select(table, 4, i + 1)?.textContent)).toEqual([
      '09-06-1938', '09-06-1938', '०१ चैत्र १९४६ १४:३०:४५', date1904 ? '41152' : '42614'
    ]);
    expect(select(table, 4, 3)?.style.color).toBe('rgb(0, 0, 255)');
    expect(select(table, 4, 6)?.textContent).toBe('٠١ Ramadan ١٤٤٥ ١٤:٣٠:٤٥');
    expect(select(table, 4, 6)?.style.color).toBe('rgb(0, 0, 255)');
  });

  it.each([false, true])('renders system formats from the workbook and differential styles (1904: %s)', async date1904 => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-GB');
    const sheet = (await loadXlsxWorkbook(await createSystemDateFormatWorkbook(date1904))).sheets[0];
    const table = createSheetTable(sheet, 1);
    expect(Array.from({ length: 7 }, (_, i) => select(table, 1, i + 1)?.textContent)).toEqual([
      date1904 ? 'Tuesday, 1 March 1904' : 'Wednesday, 29 February 1900', '14:30:45',
      'Thursday, 29 February 2024', '02:30:45', '29/02/2024', '2/29/24', date1904 ? '43890' : '45352'
    ]);
    expect(select(table, 1, 4)?.style.color).toBe('rgb(0, 0, 255)');
    expect(resolveCellValue(sheet, sheet.rows[0].cells[2])).toBe(date1904 ? '43889' : '45351');
  });

  it('uses only the active system directive and preserves Excel calendar boundaries', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-GB');
    const date = '[$-F800]', time = '[$-00f400]';
    const code = `[Blue][>=100]${time}h:mm:ss AM/PM;[Red][>0]${date}dddd, mmmm d, yyyy;0;[Cyan]"ID "@`;
    expect(format('100.5', undefined, code)).toEqual({ text: '12:00:00', color: '#0000FF' });
    expect(format('60.5', undefined, code)).toEqual({ text: 'Wednesday, 29 February 1900', color: '#FF0000' });
    expect(format('0', undefined, code)).toEqual({ text: '0' });
    expect(format('001', 'text', code)).toEqual({ text: 'ID 001', color: '#00FFFF' });
    expect(formatCellValue('3', undefined, `"${date}" 0`)).toBe('[$-F800] 3');
    expect(formatCellValue('0', undefined, date)).toBe('Saturday, 0 January 1900');
    expect(formatCellValue('1', undefined, date)).toBe('Sunday, 1 January 1900');
    expect(formatCellValue('0', undefined, date, true)).toBe('Friday, 1 January 1904');
    expect(formatCellValue('2958465.999999', undefined, date)).toBe('Friday, 31 December 9999');
    expect(formatCellValue('2958465.999999', undefined, time)).toBe('00:00:00');
    expect(formatCellValue('2958466', undefined, date)).toBe('2958466');
  });

  it('localizes the built-in short date and keeps an explicit date mask fixed', () => {
    const language = vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-GB');
    expect(formatCellValue('45351.75', undefined, 14)).toBe('29/02/2024');
    expect(formatCellValue('43889', undefined, 14, true)).toBe('29/02/2024');
    expect(formatCellValue('2024-02-29', 'date', 14)).toBe('29/02/2024');
    expect(formatCellValue('45351', undefined, 'm/d/yy')).toBe('2/29/24');
    expect(formatFormulaText(45351, 'm/d/yy')).toBe('2/29/24');
    expect(formatCellValue('60.5', undefined, 14)).toBe('29/02/1900');
    expect(formatCellValue('0', undefined, 14)).toBe('00/01/1900');
    expect(formatCellValue('0', undefined, 14, true)).toBe('01/01/1904');
    expect(formatCellValue('2958465.9', undefined, 14)).toBe('31/12/9999');
    expect(formatCellValue('-1', undefined, 14)).toBe('#');
    expect(formatCellValue('not a date', 'text', 14)).toBe('not a date');
    language.mockReturnValue('ja-JP');
    expect(formatCellValue('45351', undefined, 14)).toBe('2024/02/29');
    language.mockReturnValue('en-US');
    expect(formatCellValue('45351', undefined, 14)).toBe('2/29/24');
  });

  it('keeps literal brackets and scientific notation intact when selecting colors', () => {
    const code = '[Red][<=100]0.0;[Blue][>100]0.0;[Color56]0;[Magenta]"ID "@';
    expect(format('100', undefined, code)).toEqual({ text: '100.0', color: '#FF0000' });
    expect(format('101', undefined, code)).toEqual({ text: '101.0', color: '#0000FF' });
    expect(format('004', 'text', code)).toEqual({ text: 'ID 004', color: '#FF00FF' });
    expect(format('-10.05', undefined, '[Red][<=100];[Blue][>100]')).toEqual({ text: '-10.05', color: '#FF0000' });
    expect(format('101', undefined, '[Red][<=100];[Blue][>100]')).toEqual({ text: '101', color: '#0000FF' });
    expect(format('20', undefined, '[Color56]0')).toEqual({ text: '20', color: '#333333' });
    expect(format('25', undefined, '"[Red]" 0')).toEqual({ text: '[Red] 25' });
    expect(format('25', undefined, '[Red]"unterminated')).toEqual({ text: '25' });
    expect(format('-123.5', undefined, '[Red]0.00E+00')).toEqual({ text: '-1.24E+02', color: '#FF0000' });
  });

  it('uses only actual placeholders and comparisons to select a section', () => {
    const at = '[Blue]0;[Red]"@"0';
    const comparison = '[Blue]0;[Red]"[<2] "0';
    expect(format('-125', undefined, at)).toEqual({ text: '@125', color: '#FF0000' });
    expect(format('001', 'text', at)).toEqual({ text: '001' });
    expect(formatCellValue('-125', undefined, '0;\\@0')).toBe('@125');
    expect(formatCellValue('-125', undefined, '0;[$@-409]0')).toBe('@125');
    expect(format('125', undefined, comparison)).toEqual({ text: '125', color: '#0000FF' });
    expect(format('-125', undefined, comparison)).toEqual({ text: '[<2] 125', color: '#FF0000' });
    const conditioned = '[>=100][Blue]"[<10] "0;[Red][<0]"@"0;0;"@ "@';
    expect(format('125', undefined, conditioned)).toEqual({ text: '[<10] 125', color: '#0000FF' });
    expect(format('99', undefined, conditioned)).toEqual({ text: '99' });
    expect(formatCellValue('id', 'text', conditioned)).toBe('@ id');
    expect(formatFormulaText(-125, '0;"@"0')).toBe('@125');
    expect(format('-125', undefined, '0;"@"0.0?_@')).toEqual({ text: '@125.0  ', alignRight: true, spacing: [
      { kind: 'pad', glyph: '0', offset: 6 }, { kind: 'pad', glyph: '@', offset: 7 }
    ] });
  });

  it('keeps shared format sections independent across values and workbook palettes', () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    const code = '[>=1E+3][Color3]0.00E+00;[Red]0.0?;"zero";"Part "@';
    const palette = Array(64).fill('#245678');
    const first = { text: '1.25E+03', color: '#245678' };
    expect(format('1250', undefined, code, false, palette)).toEqual(first);
    expect(format('-12.5', undefined, code)).toEqual({
      text: '12.5 ', color: '#FF0000', alignRight: true, spacing: [{ kind: 'pad', glyph: '0', offset: 4 }]
    });
    expect(formatFormulaText(2450, code)).toBe('2.45E+03');
    expect(format('2450', undefined, code, false, Array(64).fill('#AB1234')))
      .toEqual({ text: '2.45E+03', color: '#AB1234' });
    expect(format('A', 'text', code)).toEqual({ text: 'Part A' });
    expect(format('1250', undefined, code, false, palette)).toEqual(first);
  });
});
