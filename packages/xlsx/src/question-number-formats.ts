type Pad = (glyph: string) => string;
interface QuestionNumber { text: string; nonzero: boolean }
const decimalFormatters = new Map<number, Intl.NumberFormat>();
const fractionLiteral = String.raw`(?:[ \u00a0\u202f]|"[^"]*"|\\[\s\S])`;
const fractionMask = new RegExp(String.raw`^(?:([#0?]+(?:,[#0?]+)*)(${fractionLiteral}+))?([#0?]+)(${fractionLiteral}*)/(${fractionLiteral}*)([#0?]+|[1-9]\d*)$`);

function integerDigits(digits: string, mask: string, pad: Pad, grouping = false): string {
  const firstZero = mask.indexOf('0');
  if (firstZero >= 0) digits = digits.padStart(mask.length - firstZero, '0');
  const leading = mask.slice(0, Math.max(0, mask.length - digits.length));
  return leading.replace(/#/g, '').replace(/\?/g, () => pad('0'))
    + (grouping ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : digits);
}

export function roundedDecimal(value: number, places: number): string {
  const precision = Math.min(places, 100);
  let formatter = decimalFormatters.get(precision);
  if (!formatter) {
    try { formatter = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: precision }); }
    catch {
      // Older Intl implementations accept a maximum of 20 fraction digits.
      formatter = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: Math.min(precision, 20) });
    }
    decimalFormatters.set(precision, formatter);
  }
  return formatter.format(value);
}

function maskedDecimal(digits: string, integerMask: string, fractionalMask: string | undefined, pad: Pad): string {
  const [whole, fractional = ''] = digits.split('.');
  const integer = integerDigits(whole === '0' ? '' : whole, integerMask.replace(/,/g, ''), pad, integerMask.includes(','));
  if (fractionalMask === undefined) return integer;
  const decimal = fractionalMask;
  const places = fractional.padEnd(decimal.lastIndexOf('0') + 1, '0');
  let suffix = places;
  for (const token of decimal.slice(places.length)) if (token === '?') suffix += pad('0');
  return integer + '.' + suffix;
}

function decimalQuestionNumber(mask: string, value: number, pad: Pad): QuestionNumber | undefined {
  const match = /^([#0?]+(?:,[#0?]+)*|)(?:\.([#0?]*))?(,*)([ \u00a0\u202f]*%+|)$/.exec(mask);
  if (!match) return undefined;
  const [, integerMask, fractionalMask, commas, percent] = match;
  const shift = 2 * percent.trimStart().length - 3 * commas.length;
  let scaled = value;
  if (shift) {
    const [coefficient, exponent] = value.toExponential().split('e');
    scaled = Number(`${coefficient}e${Number(exponent) + shift}`);
  }
  if (!Number.isFinite(scaled)) return undefined;
  const digits = roundedDecimal(scaled, fractionalMask?.length ?? 0);
  return { text: maskedDecimal(digits, integerMask, fractionalMask, pad) + percent, nonzero: /[1-9]/.test(digits) };
}

export function roundedScientific(value: number, width: number, places: number) {
  const [coefficient, rawExponent] = value.toExponential().split('e');
  let exponent = Math.floor(Number(rawExponent) / width) * width;
  // Move the decimal in its string form to avoid overflowing or underflowing a power of ten.
  const mantissa = Number(`${coefficient}e${Number(rawExponent) - exponent}`);
  let digits = roundedDecimal(mantissa, places);
  if (digits.split('.')[0].length > width) {
    // Rounding can carry into the next group of engineering digits.
    digits = '1';
    exponent += width;
  }
  return { digits, exponent };
}

export function signedExponent(marker: string, exponent: number): string {
  return marker[0] + (exponent < 0 ? '-' : marker[1] === '+' ? '+' : '');
}

function scientificNumber(mask: string, value: number, pad: Pad): QuestionNumber | undefined {
  const match = /^([#0?]+)(?:\.([#0?]*))?([Ee][+-])([#0?]+)$/.exec(mask);
  if (!match) return undefined;
  const [, integerMask, fractionalMask, marker, exponentMask] = match;
  const { digits, exponent } = roundedScientific(value, integerMask.length, fractionalMask?.length ?? 0);
  const exponentDigits = integerDigits(String(Math.abs(exponent)), exponentMask, pad);
  return { text: maskedDecimal(digits, integerMask, fractionalMask, pad) + signedExponent(marker, exponent) + exponentDigits,
    nonzero: value > 0 };
}

function closestFraction(value: number, limit: number): [number, number] {
  let numerator = 0, denominator = 1, previousNumerator = 1, previousDenominator = 0;
  let remainder = value;
  while (remainder > 0) {
    const reciprocal = 1 / remainder, term = Math.floor(reciprocal);
    const nextDenominator = term * denominator + previousDenominator;
    if (nextDenominator > limit) {
      // The last convergent and the term clipped to the available denominator bound are the two candidates.
      const multiplier = Math.floor((limit - previousDenominator) / denominator);
      const candidateNumerator = multiplier * numerator + previousNumerator;
      const candidateDenominator = multiplier * denominator + previousDenominator;
      if (Math.abs(value - candidateNumerator / candidateDenominator) < Math.abs(value - numerator / denominator)) {
        return [candidateNumerator, candidateDenominator];
      }
      break;
    }
    [previousNumerator, numerator] = [numerator, term * numerator + previousNumerator];
    [previousDenominator, denominator] = [denominator, nextDenominator];
    remainder = reciprocal - term;
  }
  return [numerator, denominator];
}

function fractionQuestionNumber(mask: string, value: number, pad: Pad): QuestionNumber | undefined {
  const match = fractionMask.exec(mask);
  if (!match) return undefined;
  const [, wholeMask, separator = '', numeratorMask, beforeSlash, afterSlash, denominatorMask] = match;
  const literal = (code: string) => code.replace(/"([^"]*)"|\\([\s\S])/gu, (_, quoted, escaped) => quoted ?? escaped);
  const fixed = /^[1-9]/.test(denominatorMask), base = fixed ? Number(denominatorMask) : 0;
  let whole = Math.floor(value);
  let numerator: number, denominator: number;
  if (fixed) {
    const ticks = Math.round(value * base);
    if (!Number.isSafeInteger(base) || !Number.isSafeInteger(ticks)) return undefined;
    whole = Math.floor(ticks / base);
    numerator = ticks % base;
    denominator = base;
  } else {
    // Keep the existing seven-digit approximation bound for variable denominators.
    [numerator, denominator] = closestFraction(value - whole, 10 ** Math.min(denominatorMask.length, 7) - 1);
    if (numerator === denominator) {
      whole++;
      numerator = 0;
      denominator = 1;
    }
  }
  if (!wholeMask) {
    numerator += whole * denominator;
    if (!Number.isSafeInteger(numerator)) return undefined;
  }
  const integer = wholeMask ? integerDigits(whole || !numerator ? roundedDecimal(whole, 0) : '',
    wholeMask.replace(/,/g, ''), pad, wholeMask.includes(',')) : '';
  const between = literal(separator), left = literal(beforeSlash), right = literal(afterSlash);
  const hide = wholeMask && numerator === 0 && !numeratorMask.includes('0') && (fixed || !denominatorMask.includes('0'));
  if (hide) {
    if (!`${wholeMask}${numeratorMask}${denominatorMask}`.includes('?')) return { text: integer, nonzero: whole > 0 };
    return { text: integer + between + numeratorMask.replace(/#/g, '').replace(/\?/g, () => pad('0')) + left + pad('/') + right
      + [...denominatorMask].filter(char => char !== '#').map(char => pad(char === '?' ? '0' : char)).join(''), nonzero: whole > 0 };
  }
  const missing = fixed ? '' : denominatorMask.slice(0, Math.max(0, denominatorMask.length - String(denominator).length));
  const bottom = missing.replace(/[^0]/g, '') + denominator + missing.replace(/[^?]/g, '').replace(/\?/g, () => pad('0'));
  return { text: integer + between + integerDigits(String(numerator), numeratorMask, pad) + left + '/' + right + bottom,
    nonzero: whole > 0 || numerator > 0 };
}

export function formatLayoutNumber(mask: string, value: number, pad: Pad): QuestionNumber | undefined {
  if (mask.includes('/')) return fractionQuestionNumber(mask, value, pad);
  if (/[Ee][+-]/.test(mask)) return scientificNumber(mask, value, pad);
  return decimalQuestionNumber(mask, value, pad);
}
