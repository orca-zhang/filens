/// <reference lib="es2023.intl" />

import { asArray, asObject, readField } from './helpers';
import { createScientificLocalizer, formatBuiltInNumber, resolveNumbersLocale } from './number-formats';

export interface NumbersFormatting {
  locale?: string;
  symbols?: Record<string, unknown>;
  customFormats?: ReadonlyMap<string, Record<string, unknown>>;
}

export interface DecimalNumberFormat {
  formatType?: number;
  decimalPlaces?: number;
  currencyCode?: string;
  negativeStyle?: number;
  showThousandsSeparator?: boolean;
  useAccountingStyle?: boolean;
  scaleFactor?: number;
  usesPlusSign?: boolean;
}

export interface FormattedDecimal {
  text: string;
  red?: boolean;
  accounting?: [string, string];
}

export type SavedDecimal = `${bigint}e${number}`;

export function scaleSavedDecimal(decimal: SavedDecimal, factor: number, shift = 0): SavedDecimal {
  const [coefficient, exponent] = decimal.split('e');
  const [mantissa, scaleExponent] = factor.toExponential().split('e');
  const fraction = mantissa.split('.')[1]?.length ?? 0;
  return `${BigInt(coefficient) * BigInt(mantissa.replace('.', ''))}e${Number(exponent) + Number(scaleExponent) - fraction + shift}`;
}

export function savedDecimalMagnitude(value: number, saved?: SavedDecimal): number | Intl.StringNumericLiteral {
  return saved ? (saved[0] === '-' ? saved.slice(1) : saved) as Intl.StringNumericLiteral : Math.abs(value);
}

export function readNumbersCurrencySymbols(symbols: NumbersFormatting['symbols']): Map<string, string> {
  const currencies = new Map<string, string>();
  for (const item of asArray(readField(symbols, ['currencySymbols', 'currency_symbols']))) {
    const data = asObject(item);
    const code = readField(data, ['code']), label = readField(data, ['symbol']);
    if (typeof code === 'string' && typeof label === 'string' && label) currencies.set(code.toUpperCase(), label);
  }
  return currencies;
}

function readUnitAffixes(pattern: string | undefined, marker: string, negative = false) {
  const match = pattern?.match(/^([\p{Zs}\p{Cf}¤%\-]*)[#0,]+(?:\.[#0]+)?([\p{Zs}\p{Cf}¤%\-]*)$/u);
  if (!match) return undefined;
  const tokens = (match[1] + match[2]).replace(/[^¤%\-]/g, '');
  if (negative ? tokens !== '-' + marker && tokens !== marker + '-' : tokens !== marker) return undefined;
  return { before: match[1], after: match[2] };
}

function readIntlSignedAffixes(formatter: Intl.NumberFormat, marker: string) {
  const parts = formatter.formatToParts(-1);
  const first = parts.findIndex(part => part.type === 'integer');
  let last = first;
  while (last + 1 < parts.length && ['integer', 'decimal', 'fraction', 'group'].includes(parts[last + 1].type)) last++;
  const affix = (items: Intl.NumberFormatPart[]) => items.map(part =>
    part.type === 'minusSign' ? '-' : part.type === 'currency' || part.type === 'percentSign' ? marker : part.value).join('');
  return { before: affix(parts.slice(0, first)), after: affix(parts.slice(last + 1)) };
}

export function createDecimalFormatter(formatting?: NumbersFormatting) {
  const localizeScientific = createScientificLocalizer(formatting);
  const cache = new WeakMap<DecimalNumberFormat, {
    formatter: Intl.NumberFormat;
    style: 'decimal' | 'currency' | 'percent';
    currency?: string;
    zero: string;
    signedAffixes?: ReturnType<typeof readIntlSignedAffixes>;
  } | null>();
  const symbols = formatting?.symbols;
  const symbol = (camel: string, snake: string) => {
    const value = readField(symbols, [camel, snake]);
    return typeof value === 'string' && value ? value : undefined;
  };
  const decimal = symbol('decimalSeparator', 'decimal_separator');
  const grouping = symbol('groupingSeparator', 'grouping_separator');
  const currencyDecimal = symbol('currencyDecimalSeparator', 'currency_decimal_separator') ?? decimal;
  const currencyGrouping = symbol('currencyGroupingSeparator', 'currency_grouping_separator') ?? grouping;
  const percent = symbol('percentSymbol', 'percent_symbol');
  const [percentPattern, negativePercentPattern] = symbol('percentPattern', 'percent_pattern')?.split(';') ?? [];
  const [currencyPattern, negativeCurrencyPattern] = symbol('currencyPattern', 'currency_pattern')?.split(';') ?? [];
  const percentAffixes = readUnitAffixes(percentPattern, '%');
  const currencyAffixes = readUnitAffixes(currencyPattern, '¤');
  const negativePercentAffixes = readUnitAffixes(negativePercentPattern, '%', true);
  const negativeCurrencyAffixes = readUnitAffixes(negativeCurrencyPattern, '¤', true);
  const numberingSystem = symbol('numberingSystem', 'numbering_system');
  let minusSign = symbol('minusSign', 'minus_sign');
  let plusSign = symbol('plusSign', 'plus_sign');
  let locale: string | undefined;
  let signs: Intl.NumberFormat | undefined;
  let currencies: Map<string, string> | undefined;

  return (value: number, format: DecimalNumberFormat, saved?: SavedDecimal): FormattedDecimal | undefined => {
    if (format.formatType === 259) {
      const notation = formatBuiltInNumber(value, format, saved);
      return notation ? { text: localizeScientific(notation) } : undefined;
    }
    if (!Number.isFinite(value) || (format.formatType !== 256 && format.formatType !== 257 && format.formatType !== 258)) {
      return undefined;
    }
    let entry = cache.get(format);
    if (entry === undefined) {
      const style = format.formatType === 257 ? 'currency' : format.formatType === 258 ? 'percent' : 'decimal';
      const currency = style === 'currency' ? format.currencyCode?.trim().toUpperCase() || symbol('currencyCode', 'currency_code') : undefined;
      const places = format.decimalPlaces ?? (style === 'currency' ? 2 : 253);
      locale ??= resolveNumbersLocale(formatting?.locale);
      try {
        const formatter = new Intl.NumberFormat(locale, {
          style, currency, numberingSystem, useGrouping: format.showThousandsSeparator === true,
          ...(places === 253 ? { maximumSignificantDigits: 15 } : { minimumFractionDigits: places, maximumFractionDigits: places })
        });
        const zero = formatter.formatToParts(0).find(part => part.type === 'integer')?.value ?? '0';
        entry = { formatter, style, currency, zero };
      } catch {
        entry = null;
      }
      cache.set(format, entry);
    }
    if (!entry) return undefined;

    const { formatter, style, currency, zero } = entry;
    if (currency) currencies ??= readNumbersCurrencySymbols(symbols);
    const factor = style === 'percent' && format.scaleFactor && Number.isFinite(format.scaleFactor) ? format.scaleFactor : 100;
    const scaled = factor === 100 ? value : value * (factor / 100);
    if (!Number.isFinite(scaled)) return undefined;
    // The Intl percent style applies its own multiplier of 100.
    const exact = saved && factor !== 100 ? scaleSavedDecimal(saved, factor, -2) : saved;
    const negative = exact ? exact.startsWith('-') : scaled < 0;
    let prefix = '', number = '', suffix = '', unit = '', nonzero = false, currencyBefore = false;
    for (const part of formatter.formatToParts(savedDecimalMagnitude(scaled, exact))) {
      if (part.type === 'integer' || part.type === 'fraction') {
        number += part.value;
        nonzero ||= part.value !== zero.repeat(part.value.length / zero.length);
      } else if (part.type === 'decimal') {
        number += (currency ? currencyDecimal : decimal) ?? part.value;
      } else if (part.type === 'group') {
        number += (currency ? currencyGrouping : grouping) ?? part.value;
      } else {
        let label = part.value;
        if (part.type === 'currency' && currency) {
          currencyBefore = !number;
          label = unit = currencies?.get(currency) ?? part.value;
        } else if (part.type === 'percentSign') {
          label = unit = percent ?? part.value;
        }
        if (number) suffix += label;
        else prefix += label;
      }
    }
    const red = negative && nonzero && (format.negativeStyle === 1 || format.negativeStyle === 3);
    const accounting = !!currency && format.useAccountingStyle === true;
    // Rounded zero drops its fractional digits in parentheses-only and accounting formats.
    if (!nonzero && (accounting || format.negativeStyle === 2)) {
      number = accounting && negative ? '' : zero;
    }
    const parentheses = negative && (accounting || format.negativeStyle === 2 || format.negativeStyle === 3);
    let sign = '';
    if (nonzero && !parentheses && !red && (negative || format.usesPlusSign)) {
      if (negative ? !minusSign : !plusSign) {
        signs ??= new Intl.NumberFormat(locale, { signDisplay: 'always', numberingSystem });
        const sign = negative ? 'minusSign' : 'plusSign';
        const mark = signs.formatToParts(negative ? -1 : 1)
          .filter(part => part.type === sign || part.type === 'literal').map(part => part.value).join('');
        if (negative) minusSign = mark || '-';
        else plusSign = mark || '+';
      }
      sign = (negative ? minusSign : plusSign) ?? '';
    }
    const marker = currency ? '¤' : '%';
    const affixes = currency ? currencyAffixes : style === 'percent' ? percentAffixes : undefined;
    const savedNegative = currency ? negativeCurrencyAffixes : negativePercentAffixes;
    const signedLayout = sign && unit && !accounting
      ? (negative && savedNegative) || (!affixes ? entry.signedAffixes ??= readIntlSignedAffixes(formatter, marker) : undefined)
      : undefined;
    const layout = signedLayout ?? affixes;
    if (layout && unit) {
      const { before, after } = layout;
      const savedLayout = layout === affixes || layout === savedNegative;
      // The Intl template already includes the locale's directional marks.
      const mark = savedLayout ? sign : sign.replace(/\p{Cf}/gu, '');
      const render = (pattern: string) => pattern.replace('-', () => mark).replace(marker, () => unit);
      prefix = render(before);
      suffix = render(after);
      if (currency) {
        currencyBefore = before.includes(marker);
        // Currency codes and abbreviations get ICU's nonbreaking space next to the digits.
        if (savedLayout && before.endsWith(marker) && /[^\p{S}\p{Z}\p{Cf}]$/u.test(unit)) prefix += '\u00a0';
        if (savedLayout && after.startsWith(marker) && /^[^\p{S}\p{Z}\p{Cf}]/u.test(unit)) suffix = '\u00a0' + suffix;
      }
    }
    if (sign && !signedLayout) {
      if (unit && !accounting) prefix = sign + prefix;
      else number = sign + number;
    }
    if (currency && parentheses) number = `(${number})`;
    if (accounting) {
      const parts: [string, string] = currencyBefore ? [prefix.trim() + ' ', number + suffix] : [prefix + number + ' ', suffix.trim()];
      return { text: parts.join(''), red, accounting: parts };
    }
    const text = prefix + number + suffix;
    return { text: parentheses && !currency ? `(${text})` : text, red };
  };
}
