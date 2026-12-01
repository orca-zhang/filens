import type { NumbersFormatting, SavedDecimal } from './decimal-format';
import { readField } from './helpers';

export interface BuiltInNumberFormat {
  formatType?: number;
  decimalPlaces?: number;
  fractionAccuracy?: number;
  base?: number;
  basePlaces?: number;
  baseUseMinusSign?: boolean;
}

export function resolveNumbersLocale(identifier?: string): string {
  const candidate = identifier?.split('@', 1)[0].replace(/_/g, '-');
  if (candidate) {
    try {
      return Intl.NumberFormat.supportedLocalesOf(candidate)[0] ?? 'en-US';
    } catch {
      // Invalid locale metadata uses the same default as an omitted locale.
    }
  }
  return 'en-US';
}

export function createScientificLocalizer(formatting?: NumbersFormatting) {
  let replacements: Map<string, string> | undefined;
  return (notation: string): string => {
    if (!formatting?.locale && !formatting?.symbols) return notation;
    if (!replacements) {
      const symbol = (camel: string, snake: string) => {
        const value = readField(formatting.symbols, [camel, snake]);
        return typeof value === 'string' && value ? value : undefined;
      };
      const system = symbol('numberingSystem', 'numbering_system');
      const numberingSystem = system && /^[a-z0-9]{3,8}$/i.test(system) ? system : undefined;
      const locale = resolveNumbersLocale(formatting.locale);
      const formatter = new Intl.NumberFormat(locale, { numberingSystem, notation: 'scientific', signDisplay: 'always' });
      const negative = formatter.formatToParts(-0.125);
      const leadingSign = (parts: Intl.NumberFormatPart[]) =>
        parts.slice(0, parts.findIndex(part => part.type === 'integer')).map(part => part.value).join('');
      const labels = new Map([
        ['.', symbol('decimalSeparator', 'decimal_separator') ?? negative.find(part => part.type === 'decimal')?.value ?? '.'],
        ['E', symbol('exponentialSymbol', 'exponential_symbol') ?? negative.find(part => part.type === 'exponentSeparator')?.value ?? 'E'],
        ['-', symbol('minusSign', 'minus_sign') ?? leadingSign(negative)],
        ['+', symbol('plusSign', 'plus_sign') ?? leadingSign(formatter.formatToParts(1))]
      ]);
      const digits = [...new Intl.NumberFormat(locale, { numberingSystem, useGrouping: false }).format(9876543210)].reverse();
      if (digits.length === 10) digits.forEach((digit, index) => labels.set(String(index), digit));
      for (const [token, display] of labels) {
        if (!display || token === display) labels.delete(token);
      }
      replacements = labels;
    }
    return replacements.size ? notation.replace(/[0-9.E+-]/g, token => replacements!.get(token) ?? token) : notation;
  };
}

export function formatBuiltInNumber(value: number, format: BuiltInNumberFormat, saved?: SavedDecimal): string {
  if (!Number.isFinite(value)) return '';
  switch (format.formatType) {
    case 259:
      return formatScientific(value, format.decimalPlaces, saved);
    case 262:
      return formatFraction(value, format.fractionAccuracy, saved);
    case 269:
      return formatRadix(value, format, saved);
    default:
      return '';
  }
}

function formatScientific(value: number, places: number | undefined, saved?: SavedDecimal): string {
  // Numbers uses 253 for automatic precision.
  const decimals = places === 253 ? undefined : places;
  if (decimals !== undefined && (!Number.isInteger(decimals) || decimals < 0 || decimals > 100)) return '';
  if (!saved) {
    const [mantissa, exponent] = value.toExponential(decimals).split('e');
    return scientificText(mantissa, Number(exponent));
  }
  const [coefficient, scale] = saved.split('e');
  const negative = coefficient[0] === '-';
  let digits = negative ? coefficient.slice(1) : coefficient;
  let exponent = digits === '0' ? 0 : Number(scale) + digits.length - 1;
  if (decimals === undefined) {
    if (digits !== '0') digits = digits.replace(/0+$/, '');
  } else {
    const length = decimals + 1;
    if (digits.length > length) {
      const head = BigInt(digits.slice(0, length));
      const rounded = (head + BigInt(digits.charCodeAt(length) >= 53)).toString();
      if (rounded.length > length) exponent++;
      digits = rounded.slice(0, length);
    } else {
      digits = digits.padEnd(length, '0');
    }
  }
  const mantissa = (negative ? '-' : '') + digits[0] + (digits.length > 1 ? '.' + digits.slice(1) : '');
  return scientificText(mantissa, exponent);
}

function scientificText(mantissa: string, exponent: number): string {
  return `${mantissa}E${exponent < 0 ? '-' : '+'}${String(Math.abs(exponent)).padStart(2, '0')}`;
}

function savedRatio(saved: SavedDecimal): [bigint, bigint] {
  const [coefficient, scale] = saved.split('e');
  const magnitude = BigInt(coefficient[0] === '-' ? coefficient.slice(1) : coefficient);
  const exponent = Number(scale);
  return exponent < 0 ? [magnitude, 10n ** BigInt(-exponent)] : [magnitude * 10n ** BigInt(exponent), 1n];
}

function roundRatioHalfEven(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  const twiceRemainder = (numerator % denominator) * 2n;
  return quotient + BigInt(twiceRemainder > denominator || (twiceRemainder === denominator && quotient % 2n === 1n));
}

function roundHalfEven(value: number): number {
  const lower = Math.floor(value);
  return value - lower === 0.5 ? lower + lower % 2 : Math.round(value);
}

function formatFraction(value: number, accuracy: number | undefined, saved?: SavedDecimal): string {
  if (accuracy === undefined || !Number.isInteger(accuracy)) return '';
  const limit = accuracy >= 0xfffffffd && accuracy <= 0xffffffff ? 10 ** (0x1_0000_0000 - accuracy) - 1 : 0;
  if (!limit && (accuracy <= 0 || accuracy > 999)) return '';
  const magnitude = Math.abs(value);
  // This is below half the smallest nonzero fraction with any supported denominator.
  if (magnitude < 0.0001) return '0';
  if (saved) {
    const [numerator, denominator] = savedRatio(saved);
    const whole = numerator / denominator;
    let fraction: bigint, divisor: bigint;
    if (limit) {
      [fraction, divisor] = approximateSavedFraction(numerator % denominator, denominator, BigInt(limit));
    } else {
      divisor = BigInt(accuracy);
      const rounded = roundRatioHalfEven(numerator * divisor, denominator);
      return mixedFraction(value < 0, rounded / divisor, rounded % divisor, divisor);
    }
    return fraction === divisor ? mixedFraction(value < 0, whole + 1n, 0n, divisor)
      : mixedFraction(value < 0, whole, fraction, divisor);
  }
  let whole = Math.floor(magnitude);
  const remainder = magnitude - whole;
  let numerator: number;
  let denominator: number;
  if (limit) {
    ({ numerator, denominator } = approximateFraction(remainder, limit));
  } else {
    denominator = accuracy;
    const scaled = magnitude * denominator;
    numerator = scaled < Number.MAX_SAFE_INTEGER ? roundHalfEven(scaled) - whole * denominator
      : roundHalfEven(remainder * denominator);
  }
  if (numerator === denominator) {
    whole += 1;
    numerator = 0;
  }
  return mixedFraction(value < 0, whole, numerator, denominator);
}

function mixedFraction(negative: boolean, whole: number | bigint, numerator: number | bigint, denominator: number | bigint): string {
  const sign = negative && (whole || numerator) ? '-' : '';
  if (!numerator) return sign + String(whole);
  const fraction = `${numerator}/${denominator}`;
  return sign + (whole ? `${whole} ${fraction}` : fraction);
}

function formatRadix(value: number, { base, basePlaces = 0, baseUseMinusSign }: BuiltInNumberFormat, saved?: SavedDecimal): string {
  if (base === undefined || !Number.isInteger(base) || base < 2 || base > 36
    || !Number.isInteger(basePlaces) || basePlaces < 0 || basePlaces > 1024) return '';
  const absolute = Math.abs(value);
  const magnitude = saved && absolute >= 0.5 ? roundRatioHalfEven(...savedRatio(saved)) : BigInt(roundHalfEven(absolute));
  const negative = value < 0 && magnitude !== 0n;
  if (negative && baseUseMinusSign === false && (base === 2 || base === 8 || base === 16)) {
    const width = Math.max(32, (magnitude - 1n).toString(2).length + 1);
    return BigInt.asUintN(width, -magnitude).toString(base).toUpperCase();
  }
  return (negative ? '-' : '') + magnitude.toString(base).toUpperCase().padStart(basePlaces, '0');
}

function approximateSavedFraction(value: bigint, denominator: bigint, limit: bigint): [bigint, bigint] {
  let previousNumerator = 0n, previousDenominator = 1n, numerator = 1n, divisor = 0n;
  let dividend = value, remainder = denominator;
  while (remainder) {
    const term = dividend / remainder;
    const nextDivisor = previousDenominator + term * divisor;
    if (nextDivisor > limit) break;
    [previousNumerator, numerator] = [numerator, previousNumerator + term * numerator];
    [previousDenominator, divisor] = [divisor, nextDivisor];
    [dividend, remainder] = [remainder, dividend % remainder];
  }
  if (!remainder) return [numerator, divisor];
  const scale = (limit - previousDenominator) / divisor;
  const boundaryNumerator = previousNumerator + scale * numerator;
  const boundaryDivisor = previousDenominator + scale * divisor;
  const abs = (value: bigint) => value < 0n ? -value : value;
  const boundaryError = abs(value * boundaryDivisor - denominator * boundaryNumerator) * divisor;
  const convergentError = abs(value * divisor - denominator * numerator) * boundaryDivisor;
  return boundaryError < convergentError ? [boundaryNumerator, boundaryDivisor] : [numerator, divisor];
}

/** Find the closest fraction with a bounded denominator using continued fractions. */
export function approximateFraction(value: number, limit: number): { numerator: number; denominator: number } {
  if (Number.isInteger(value)) return { numerator: value, denominator: 1 };
  const maxDenominator = Math.min(limit, Math.floor(Number.MAX_SAFE_INTEGER / (Math.floor(value) + 1)));
  let previousNumerator = 0, previousDenominator = 1, numerator = 1, denominator = 0;
  let current = value;
  for (;;) {
    const term = Math.floor(current);
    const nextDenominator = previousDenominator + term * denominator;
    if (nextDenominator > maxDenominator) break;
    const nextNumerator = previousNumerator + term * numerator;
    previousNumerator = numerator;
    previousDenominator = denominator;
    numerator = nextNumerator;
    denominator = nextDenominator;
    const remainder = current - term;
    if (!remainder) return { numerator, denominator };
    current = 1 / remainder;
  }
  const scale = Math.floor((maxDenominator - previousDenominator) / denominator);
  const boundaryNumerator = previousNumerator + scale * numerator;
  const boundaryDenominator = previousDenominator + scale * denominator;
  const boundaryError = Math.abs(value - boundaryNumerator / boundaryDenominator);
  const convergentError = Math.abs(value - numerator / denominator);
  if (boundaryError < convergentError || (boundaryError === convergentError && boundaryDenominator < denominator)) {
    return { numerator: boundaryNumerator, denominator: boundaryDenominator };
  }
  return { numerator, denominator };
}
