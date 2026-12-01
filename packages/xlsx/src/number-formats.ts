import SSF from 'ssf';
import { dbNumberProfile, formatDbDateField, formatDbGeneral, type DbNumberProfile } from './db-number-formats';
import { dayMilliseconds, excelDateParts, excelDateSerial, excelWeekday, isExcelDateSerial } from './excel-calendar';
import { indexedColor } from './indexed-colors';
import { numberFormatLocales } from './number-format-locales';
import { formatLayoutNumber, roundedDecimal, roundedScientific, signedExponent } from './question-number-formats';
import type { ParsedCell, ParsedSheet } from './types';
import { ummAlQuraDateParts } from './umm-al-qura-calendar';

const numericValue = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const localeDirective = /^\[\$[^\]]*?-([0-9a-f]{3,8})\]$/i;
const namedLocaleDirective = /^\[\$[^\]]*?-([a-z]{2,3}(?:-[a-z0-9]{1,8})*)(?:,([0-9a-f]{1,4}))?\]$/i;
const dateName = /^(?:m{3,5}|d{3,4}|am\/pm)$/i;
const monthName = /^m{3,5}$/i;
const clockField = /^(?:h{1,2}|s{1,2}|\[(?:h{1,2}|s{1,2})\](?:\.0{1,3})?)$/i;
const dateField = /^(?:y{1,4}|[mdhs]{1,2}|\[[hms]{1,2}\](?:\.0{1,3})?|\.0{1,3})$/i;
const eraField = /^(?:g{1,3}|e{1,2})$/i;
const cjkLiteral = /[\p{Script=Han}\p{Script=Hangul}]/u;
const dateNameFormatters = new Map<string, Intl.DateTimeFormat | undefined>();
const decimalFormatters = new Map<string, Intl.NumberFormat>();
const MAX_CACHED_NUMBER_FORMATS = 64;
const regionalMasks = new Map<string, { code: string; sections: string[][]; numeric: boolean[] }>();
const normalizedTextMasks = new Map<string, string>();
let lastNumberLocale: string | undefined;
let lastSeparators: { decimal: string; group: string } | undefined;
const systemDateTimeDirective = /\[\$-(?:0*f[84]00|x-sys(?:date|time))\]/i;
const systemDateTimeFormatters = new Map<string, Intl.DateTimeFormat>();
const formatTokens = /"[^"]*"|[\\_*][\s\S]|\[[^\]]*\]|general|am\/pm|b[12]|[Ee][+-]|m+|d+|[\s\S]/giu;
const dbDateTokens = new RegExp(String.raw`\[ss?\]\.0{1,3}(?!0)|\.0{1,3}(?!0)|y+|h+|s+|g+|e+|上午/下午|a/p|${formatTokens.source}`, 'giu');
const textFormatTokens = new RegExp(String.raw`standaard|standard|allmänt|general(?:e)?|geral|общий|r\$|am/pm|fm/em|a/p|t+|j+|a+|g+|u+|å+|д+|г+|ч+|м+|с+|${formatTokens.source}`, 'giu');
const scientificFormat = /[Ee][+-][#0?]/;
const exponentMarker = /^[Ee][+-]$/;
const spacedPercent = /[ \u00a0\u202f]%/;
const fractionFormat = /[#0?][\s\S]*\/[\s\S]*[#0-9?]/;
const dbNumberDirective = /\[DBNum([1-4])\]/i;
const calendarSwitch = /^b[12]$/i;
const formatColor = /\[(black|white|red|green|blue|yellow|magenta|cyan|color *(\d{1,2}))\]/i;
const namedColors = ['black', 'white', 'red', 'green', 'blue', 'yellow', 'magenta', 'cyan'];
const formatCondition = /^\[(?:<=?|>=?|<>|=)-?\d+(?:\.\d*)?\]$/;
const extendedFormatCondition = /^\[(<=?|>=?|<>|=)([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\]$/i;
const sectionLiteral = /"[^"]*[@[]|\\[@[]|\[\$[^-\]]*@/;
const sectionLiteralMarkers = /[\u0008\u000b]/;
const sectionLiteralAt = '\u0008', sectionLiteralBracket = '\u000b';
const textFractionMarker = '\u0007';
interface TextFormatLocale {
  day: string;
  year: string;
  general: string;
  clock?: Partial<Record<string, 'h' | 'm' | 's'>>;
  dayPeriod?: string;
  colors?: string[];
  spaceScale?: boolean;
}
const textFormatLocales = new Map<string, TextFormatLocale>([
  ['de', { day: 't', year: 'j', general: 'standard', colors: ['schwarz', 'weiß', 'rot', 'grün', 'blau', 'gelb', 'magenta', 'cyan'] }],
  ['fr', { day: 'j', year: 'a', general: 'standard', colors: ['noir', 'blanc', 'rouge', 'vert', 'bleu', 'jaune', 'magenta', 'cyan'] }],
  ['es', { day: 'd', year: 'a', general: 'general', colors: ['negro', 'blanco', 'rojo', 'verde', 'azul', 'amarillo', 'magenta', 'cian'] }],
  ['it', { day: 'g', year: 'a', general: 'generale', colors: ['nero', 'bianco', 'rosso', 'verde', 'blu', 'giallo', 'magenta', 'ciano'] }],
  ['pt', { day: 'd', year: 'a', general: 'geral', colors: ['preto', 'branco', 'vermelho', 'verde', 'azul', 'amarelo', 'magenta', 'ciano'] }],
  ['nl', { day: 'd', year: 'j', clock: { u: 'h' }, general: 'standaard' }],
  ['sv', { day: 'd', year: 'å', clock: { t: 'h' }, dayPeriod: 'fm/em', general: 'allmänt' }],
  ['ru', { day: 'д', year: 'г', clock: { ч: 'h', м: 'm', с: 's' }, general: 'общий', spaceScale: true,
    colors: ['черный', 'белый', 'красный', 'зеленый', 'синий', 'желтый', 'пурпурный', 'голубой'] }]
]);
// Excel's decimal numeral IDs with ten consecutive Unicode digits.
const decimalNumerals = new Map(
  [...'٠۰०০੦૦୦௦౦೦൦๐໐༠၀ ០᠐'].flatMap((zero, index): [number, string][] => zero === ' ' ? [] :
    [[index + 2, Array.from({ length: 10 }, (_, digit) => String.fromCodePoint(zero.codePointAt(0)! + digit)).join('')]])
);

// SSF maps these four currency IDs to non-currency aliases in its default table.
const dollarFormats = [
  '$#,##0_);($#,##0)', '$#,##0_);[Red]($#,##0)',
  '$#,##0.00_);($#,##0.00)', '$#,##0.00_);[Red]($#,##0.00)'
];

// SSF's built-in accounting codes are private.
const accountingFormats = [
  '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)',
  '_("$"* #,##0_);_("$"* \\(#,##0\\);_("$"* "-"_);_(@_)',
  '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)',
  '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)'
];

export function builtinNumberFormat(id: number): number | string | undefined {
  if (!Number.isInteger(id)) return undefined;
  if (id >= 5 && id <= 8) return dollarFormats[id - 5];
  if (id === 64 || id === 66) return dollarFormats[id - 63];
  if ((id >= 1 && id <= 22) || (id >= 27 && id <= 31) || (id >= 37 && id <= 81)) return id;
  return undefined;
}

interface NumberSpacing {
  kind: 'pad' | 'fill';
  glyph: string;
  offset: number;
}

export interface FormattedCellValue { text: string; color?: string; spacing?: NumberSpacing[]; alignRight?: boolean; overflow?: true }
interface DbDateFormat { section: number; locale: string; kind: number; profile: DbNumberProfile }
interface LocaleFormat { locale?: string; calendar: number; numeral: number; gannen: boolean }
type ConvertedDateCalendar = 'hebrew' | 'indian' | 'islamic-tbla' | 'islamic-umalqura';
const convertedDateCalendars: Partial<Record<number, ConvertedDateCalendar>> = {
  0x06: 'islamic-tbla', 0x08: 'hebrew', 0x10: 'indian', 0x17: 'islamic-umalqura'
};
const convertedDateLocales: Record<ConvertedDateCalendar, string> = {
  hebrew: 'he-IL', indian: 'en-IN', 'islamic-tbla': 'ar-SA', 'islamic-umalqura': 'ar-SA'
};

export function isGeneralNumberFormat(code?: string | number): boolean {
  return code === undefined || code === 0 || (typeof code === 'string' && /^general$/i.test(code));
}

export function formatCellValue(raw: string, type: ParsedCell['valueType'], code: string | number,
  date1904 = false, palette?: ParsedSheet['numberFormatPalette']): FormattedCellValue {
  // Number format codes in Excel can be up to 255 characters.
  if (isGeneralNumberFormat(code)) return { text: formatGeneralNumber(raw, type) };
  if (!raw || type === 'boolean' || type === 'error' || (typeof code === 'string' && (!code || code.length > 255))) return { text: raw };
  let value: string | number = raw;
  if (type === 'date') {
    const serial = excelDateSerial(raw, date1904);
    if (serial === undefined || serial < 0) return { text: raw };
    value = serial;
  } else if (type !== 'text') {
    const trimmed = raw.trim();
    if (!numericValue.test(trimmed)) return { text: raw };
    value = Number(trimmed);
    if (!Number.isFinite(value)) return { text: raw };
  }
  return formatWorkbookValue(value, code, date1904, palette, raw) ?? { text: raw };
}

function numberSeparators() {
  const locale = globalThis.navigator?.language;
  if (!locale || locale === 'en-US') return;
  if (locale !== lastNumberLocale) {
    lastNumberLocale = locale;
    try {
      const parts = new Intl.NumberFormat(locale).formatToParts(123456.7);
      const decimal = parts.find(part => part.type === 'decimal')?.value ?? '.';
      const group = parts.find(part => part.type === 'group')?.value ?? ',';
      lastSeparators = decimal === '.' && group === ',' ? undefined : { decimal, group };
    } catch { lastSeparators = undefined; }
  }
  return lastSeparators;
}

export function formatGeneralNumber(value: string, type: ParsedCell['valueType']): string {
  if (type !== undefined || !value.includes('.')) return value;
  const separators = numberSeparators();
  return separators && numericValue.test(value.trim()) ? value.replace('.', separators.decimal) : value;
}

export function fitGeneralNumber(raw: string, text: string, width: number, digitWidth: number, canvas: CanvasRenderingContext2D): string {
  if (canvas.measureText(text).width <= width || !numericValue.test(raw.trim())) return text;
  const value = Number(raw), magnitude = Math.abs(value);
  if (!Number.isFinite(value)) return text;
  const [coefficient, power] = magnitude.toExponential().split('e');
  const exponent = Number(power), precision = Math.min(15, coefficient.replace('.', '').length);
  const separator = numberSeparators()?.decimal ?? '.';
  let fixed = '', fixedDigits = 0;
  // Leave a glyph of headroom and measure the actual candidate for rounding carry and kerning.
  const decimalPlaces = Math.floor(width / digitWidth) - Math.max(0, exponent);
  // A decimal that rounds a nonzero number to zero cannot represent it at this width.
  for (let places = Math.max(0, Math.min(decimalPlaces, precision - 1 - exponent)); places >= 0 && exponent >= -15; places--) {
    const decimal = roundedDecimal(value, places);
    if (magnitude && !Number(decimal)) break;
    const candidate = decimal.replace('.', separator);
    if (candidate === text || canvas.measureText(candidate).width > width) continue;
    if (exponent >= -3) return candidate;
    fixed = candidate;
    fixedDigits = decimal.replace(/\D/g, '').replace(/^0+/, '').length;
    break;
  }
  const suffix = (power: number) => signedExponent('E+', power) + String(Math.abs(power)).padStart(2, '0');
  const sign = value < 0 ? '-' : '', tail = suffix(exponent), mantissa = Number(coefficient);
  const scientificPlaces = Math.max(0, Math.floor((width - canvas.measureText(sign + tail).width) / digitWidth));
  for (let places = Math.min(precision - 1, scientificPlaces); magnitude && places >= fixedDigits; places--) {
    const digits = roundedDecimal(mantissa, places);
    const candidate = sign + (digits === '10' ? '1' + suffix(exponent + 1) : digits.replace('.', separator) + tail);
    if (canvas.measureText(candidate).width <= width) return candidate;
  }
  return fixed || '#'.repeat(Math.max(1, Math.floor(width / (canvas.measureText('#').width || 1))));
}

function regionalNumericMask(code: string, value: number): string | undefined {
  if (!code) return code;
  let mask = regionalMasks.get(code);
  if (!mask) {
    const sections = formatSections(code);
    const numeric = sections.map(tokens => !isDateMask(tokens));
    // Keep authored literals separate from separators produced by the numeric mask.
    const protect = (token: string) => token.replace(/[.,]/g, mark => mark === '.' ? '\u0005' : '\u0006');
    const prepared = sections.map((tokens, index) => tokens.map(token => numeric[index]
      && (token.startsWith('"') || token.startsWith('\\') || token.startsWith('[$'))
      ? token.startsWith('[$') ? token.replace(/^\[\$[^-\]]*/, protect) : protect(token)
      : token).join('')).join(';');
    mask = { code: prepared, sections, numeric };
    if (regionalMasks.size >= MAX_CACHED_NUMBER_FORMATS) regionalMasks.delete(regionalMasks.keys().next().value!);
    regionalMasks.set(code, mask);
  }
  if (mask.numeric.every(Boolean)) return mask.code;
  if (!mask.numeric.some(Boolean)) return undefined;
  return mask.numeric[activeSection(mask.sections, value)] ? mask.code : undefined;
}

function normalizeTextFormat(code: string, locale: string, profile: TextFormatLocale,
  separators: ReturnType<typeof numberSeparators>): string {
  const group = separators?.group;
  const key = `${locale}\0${separators?.decimal ?? ''}\0${group ?? ''}\0${code}`;
  const cached = normalizedTextMasks.get(key);
  if (cached !== undefined) return cached;
  const groupIsSpace = group === '\u00a0' || group === '\u202f' || group === ' ';
  const normalized = formatSections(code, textFormatTokens).map(section => {
    const directive = section.find(token => token.startsWith('[$') && numberFormatLocale(token));
    const savedLocale = directive && numberFormatLocale(directive);
    const day = profile.day === 'g' && savedLocale && numberFormatEra(savedLocale.locale, savedLocale.calendar) ? 'd' : profile.day;
    const tokens = section.map(token => {
      const lower = token.toLowerCase();
      if (lower === profile.general) return 'General';
      if (lower === 'r$') return `"${token}"`;
      if (separators?.decimal === ',' && token.includes(',')) {
        const canonical = token.replace(',', '.');
        if (extendedFormatCondition.test(canonical)) return canonical;
      }
      if (profile.clock) {
        const elapsed = lower[0] === '[' && lower.endsWith(']');
        const source = elapsed ? lower.slice(1, -1) : lower;
        const field = profile.clock[source[0]];
        if (field && source.length <= (field === 'm' && !elapsed ? 5 : 2) && source === source[0].repeat(source.length)) {
          const translated = field.repeat(source.length);
          return elapsed ? `[${translated}]` : translated;
        }
      }
      if (lower === profile.dayPeriod) return 'AM/PM';
      if (profile.colors && token[0] === '[' && token.endsWith(']')) {
        const color = namedColors[profile.colors.indexOf(lower.slice(1, -1))];
        if (color) return `[${color}]`;
      }
      if (token.length <= 4 && lower === day.repeat(token.length)) return 'd'.repeat(token.length);
      if ((token.length === 2 || token.length === 4) && lower === profile.year.repeat(token.length)) return 'y'.repeat(token.length);
      return token;
    });
    if (isDateMask(tokens)) {
      const clock = tokens.map(token => /^[\u00a0\u202f]$/.test(token) ? `"${token}"` : token).join('');
      // Keep SSF's time rounding while preserving a comma authored before fractional seconds.
      const format = separators?.decimal === ',' ? clock.replace(
        /"[^"]*"|[\\_*][\s\S]|(\[ss?\]|ss?),(0{1,3})(?!0)|\[[^\]]*\]/gi,
        (token, seconds?: string, fraction?: string) => seconds ? `${seconds}.${fraction}"${textFractionMarker}"` : token
      ) : clock;
      if (savedLocale || !tokens.some(token => dateName.test(token))) return format;
      // A TEXT formula uses the viewer's date names unless it requests a specific locale.
      return `[$-${locale}]${format}`;
    }
    // Inspect only bare placeholders and separators. Preserve conventional workbook masks
    // such as #,##0 and #,##0.00 when the formula can be read in either notation.
    const mask = tokens.map(token => token.length === 1 ? token : '|').join('');
    const canonical = /[#0?](?:,[#0?]+)+\.[#0?]/.test(mask);
    const localGroup = group === '.' ? /#\.[#0?]{3}(?![#0?])|[#0?]\.[#0?]{3}\.[#0?]{3}|[#0?]\.(?![#0?])/.test(mask)
      : groupIsSpace && /[#0?][ \u00a0\u202f][#0?]{3}(?![#0?])/.test(mask);
    const localDecimal = /,[#0?]/.test(mask) && !/#(?:,[#0?]{3})+(?![#0?,])/.test(mask);
    const regional = separators?.decimal === ',' && !canonical && (localGroup || localDecimal);
    const scales = groupIsSpace && profile.spaceScale && !canonical ? /[#0?]([ \u00a0\u202f]+)$/.exec(mask)?.[1].length ?? 0 : 0;
    return tokens.map((token, index) => {
      if (index >= tokens.length - scales) return ',';
      if (regional && token === ',') return '.';
      if (regional && group === '.' && token === '.') return ',';
      if (groupIsSpace && /^[ \u00a0\u202f]$/.test(token) && /[#0?]/.test(mask[index - 1] ?? '') &&
        /^[#0?]{3}(?![#0?]| *\/)/.test(mask.slice(index + 1))) return ',';
      if (/^[\u00a0\u202f]$/.test(token) && tokens[index + 1] !== '%') return `"${token}"`;
      return token;
    }).join('');
  }).join(';');
  if (normalizedTextMasks.size >= MAX_CACHED_NUMBER_FORMATS) normalizedTextMasks.delete(normalizedTextMasks.keys().next().value!);
  normalizedTextMasks.set(key, normalized);
  return normalized;
}

export function formatFormulaText(value: string | number, code: string, date1904 = false): string | undefined {
  const text = formatWorkbookValue(value, code, date1904, undefined, undefined, globalThis.navigator?.language)?.text;
  if (typeof value === 'number' && text?.includes(textFractionMarker) && !code.includes(textFractionMarker)) {
    return text.replace(/\.(.{1,3})\u0007/gu, ',$1');
  }
  return text;
}

export function formatWorkbookValue(value: string | number, code: string | number, date1904 = false,
  palette?: ParsedSheet['numberFormatPalette'], cellFallback?: string, textLocale?: string): FormattedCellValue | undefined {
  if ((typeof code === 'string' && code.length > 255) || (typeof value === 'number' && !Number.isFinite(value))) return undefined;
  try {
    const separators = typeof value === 'number' ? numberSeparators() : undefined;
    const profile = textLocale && textFormatLocales.get(textLocale.split('-')[0].toLowerCase());
    if (textLocale && profile && code && typeof code === 'string') {
      code = normalizeTextFormat(code, textLocale, profile, separators);
    }
    const saved = typeof code === 'number' ? SSF.get_table()[code] ?? accountingFormats[code - 41] ?? code : code;
    const mask = typeof saved === 'string' && sectionLiteral.test(saved) && !sectionLiteralMarkers.test(saved)
      && !(typeof value === 'string' && sectionLiteralMarkers.test(value)) ? protectSectionLiterals(saved) : saved;
    const conditionalMask = typeof mask === 'string' && typeof value === 'number' && /\[[<>=]/.test(mask)
      ? prepareConditionalMask(mask, value, cellFallback !== undefined) : mask;
    if (conditionalMask === undefined) {
      return { text: '#', overflow: true, spacing: [{ kind: 'fill', glyph: '#', offset: 0 }] };
    }
    const regional = separators && typeof conditionalMask === 'string' && typeof value === 'number'
      ? regionalNumericMask(conditionalMask, value) : undefined;
    let original = regional ?? conditionalMask;
    // SSF checks a leading General before choosing a section.
    if (typeof original === 'string' && /^general;/i.test(original)) original = '""' + original;
    if (typeof original === 'string' && /h{3}|s{3}/i.test(original)) {
      // Excel treats longer hour and second fields as their two-digit forms.
      original = original.replace(dbDateTokens, token => /^(?:h{3,}|s{3,})$/i.test(token) ? token.slice(0, 2) : token);
    }
    const locale = typeof original === 'string' && (original.includes('[$') || /b2/i.test(original))
      ? activeLocale(original, value) : undefined;
    const extendedDb = locale && locale.numeral >= 0x1b && locale.numeral <= 0x27;
    const dbNumber = typeof original === 'string' && typeof value === 'number' && (extendedDb || dbNumberDirective.test(original))
      ? prepareDbNumberFormat(original, value, extendedDb ? locale?.numeral : undefined) : undefined;
    const nativeDigits = typeof value === 'number' && !dbNumber && locale ? decimalNumerals.get(locale.numeral) : undefined;
    const prepared = dbNumber?.code ?? (nativeDigits && typeof original === 'string'
      ? original.replace(formatTokens, protectFormatDigits) : original);
    const digits = dbNumber?.digits ?? nativeDigits;
    const layout = typeof prepared === 'string' && (/[_*?]/.test(prepared) || scientificFormat.test(prepared)
      || spacedPercent.test(prepared) || fractionFormat.test(prepared))
      ? prepareNumberLayout(prepared, value, digits) : undefined;
    const source = layout?.code ?? prepared;
    const selection = typeof source === 'string' && (formatColor.test(source) || systemDateTimeDirective.test(source))
      ? selectNumberFormat(source, value, palette) : undefined;
    const selected = selection?.code ?? source;
    const format = typeof selected === 'string' && !dbNumber?.date ? normalizeFormatLiterals(selected, value, date1904) : selected;
    let text: string, questionNumber = layout?.questionNumber;
    if (typeof value === 'number' && selection?.systemFormat) {
      if (isExcelDateSerial(value, date1904)) text = formatSystemDateTime(selection.systemFormat, value, date1904);
      else if (cellFallback !== undefined) text = cellFallback;
      else return undefined;
    } else if (typeof value === 'number' && typeof format === 'string' && (dbNumber?.date || locale?.date
      || (/m{3}/i.test(format) && /[hs]/i.test(format)))) {
      text = formatLocalizedDate(format, value, date1904, dbNumber?.date);
    } else {
      const numericFormat = typeof format === 'string' && format.includes('[$-') ? format.replace(formatTokens, token =>
        token.startsWith('[$-') && numberFormatLocale(token) ? '' : token) : format;
      const number = typeof value === 'number' && typeof numericFormat === 'string' ? formatDecimal(numericFormat, value, layout?.pad) : undefined;
      text = number?.text ?? SSF.format(numericFormat, value, { date1904 });
      if (number?.questionNumber) questionNumber = true;
    }
    // SSF resolves these legacy built-in aliases internally.
    if (separators && (regional !== undefined || (typeof saved === 'number' && saved >= 59 && saved <= 70))) {
      text = text.replace(/[.,\u0005\u0006]/g, mark => mark === '.' ? separators.decimal : mark === ',' ? separators.group
        : mark === '\u0005' ? '.' : ',');
    }
    if (digits) {
      text = text.replace(/\u0002\d+\u0003|\u0004\d|\d/g, token => token.length === 1 ? digits[Number(token)]
        : token[0] === '\u0004' ? token[1] : token);
    }
    if (mask !== saved) text = text.replace(/[\u0008\u000b]/g, mark => mark === sectionLiteralAt ? '@' : '[');
    const result: FormattedCellValue = text && selection?.color ? { text, color: selection.color } : { text };
    if (layout?.controls.length) {
      const spacing: NumberSpacing[] = [];
      let removed = 0;
      result.text = text.replace(/\u0002(\d+)\u0003/g, (marker, rawIndex: string, offset: number) => {
        const control = layout.controls[Number(rawIndex)];
        if (!control) return marker;
        spacing.push({ ...control, offset: offset - removed });
        const fallback = control.kind === 'pad' ? ' ' : '';
        removed += marker.length - fallback.length;
        return fallback;
      });
      if (spacing.length) result.spacing = spacing;
    }
    if (questionNumber) result.alignRight = true;
    return result;
  } catch {
    return undefined;
  }
}

function prepareNumberLayout(code: string, value: string | number, digits?: string) {
  const controls: Omit<NumberSpacing, 'offset'>[] = [];
  let questionNumber = false;
  const marker = (kind: NumberSpacing['kind'], glyph: string) => {
    const index = controls.push({ kind, glyph }) - 1;
    // Controls excluded from SpreadsheetML literals let SSF carry layout through formatting.
    return `\u0002${index}\u0003`;
  };
  const pad = (glyph: string) => marker('pad', digits?.[Number(glyph)] ?? glyph);
  code = code.replace(formatTokens, token => {
    if (token.length < 2 || (token[0] !== '_' && token[0] !== '*')) return token;
    return `"${marker(token[0] === '_' ? 'pad' : 'fill', token.slice(1))}"`;
  });
  if (typeof value === 'number' && (code.includes('?') || scientificFormat.test(code) || spacedPercent.test(code) || fractionFormat.test(code))) {
    const sections = formatSections(code);
    const index = sections.length <= 4 ? activeSection(sections, value) : -1;
    const tokens = sections[index];
    const first = tokens?.findIndex(token => /^[#0?.]$/.test(token)) ?? -1;
    if (tokens && first >= 0) {
      const fraction = tokens.includes('/');
      let end = first + 1;
      while (end < tokens.length && (/^(?:[#0-9?., /%\u00a0\u202f]|[Ee][+-])$/.test(tokens[end])
        || (fraction && /^["\\][\s\S]+$/.test(tokens[end])))) end++;
      while (end > first && (fraction ? /^[ "\\\u00a0\u202f]/.test(tokens[end - 1]) : /^[ \u00a0\u202f]$/.test(tokens[end - 1]))) end--;
      const mask = tokens.slice(first, end).join('');
      const scientific = scientificFormat.test(mask);
      if ((tokens.includes('?') || scientific || fraction || spacedPercent.test(mask)) && !isDateMask(tokens) &&
        !tokens.slice(end).some(token => /^[#0?]$/.test(token))) {
        const number = formatLayoutNumber(mask, Math.abs(value), pad);
        if (number) {
          questionNumber = tokens.slice(first, end).includes('?');
          tokens.splice(first, end - first, `"${number.text.replace(/[;"\\]/g, character => `"\\${character}"`)}"`);
          const count = sections.length < 4 && hasTextPlaceholder(sections.at(-1)!) ? sections.length - 1 : sections.length;
          if (number.nonzero && value < 0 && count === 1) tokens.unshift('"-"');
          code = sections.map(section => section.join('')).join(';');
        }
      }
    }
  }
  return { code, controls, questionNumber, pad };
}

function formatDecimal(code: string, value: number, pad?: (glyph: string) => string): { text: string; questionNumber?: boolean } | undefined {
  const match = /^(\$?)([#0]+(?:,[#0]+)*)(?:\.([#0]+))?$/.exec(code);
  if (!match) return formatCompoundDecimal(code, value, pad);
  const [, prefix, integerMask, fraction = ''] = match;
  const useGrouping = integerMask.includes(',');
  const integer = integerMask.replace(/,/g, ''), firstZero = integer.indexOf('0');
  const minimumIntegerDigits = firstZero < 0 ? 0 : integer.length - firstZero;
  // Excel groups by threes even if a grouping comma is elsewhere in the mask.
  if (useGrouping) {
    if (minimumIntegerDigits <= 1 && !fraction.includes('#') && /^[#0]{1,3}(?:,[#0]{3})+$/.test(integerMask)) return undefined;
  } else if (minimumIntegerDigits <= 1 || !fraction.includes('#')) return undefined;
  if (minimumIntegerDigits > 21 || fraction.length > 20) return undefined;
  const integerDigits = Math.max(1, minimumIntegerDigits);
  const minimumFractionDigits = fraction.lastIndexOf('0') + 1, maximumFractionDigits = fraction.length;
  const key = `${useGrouping}/${integerDigits}/${minimumFractionDigits}/${maximumFractionDigits}`;
  let formatter = decimalFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', { useGrouping, minimumIntegerDigits: integerDigits, minimumFractionDigits, maximumFractionDigits });
    if (decimalFormatters.size >= MAX_CACHED_NUMBER_FORMATS) {
      decimalFormatters.delete(decimalFormatters.keys().next().value!);
    }
    decimalFormatters.set(key, formatter);
  }
  const unsigned = formatter.format(Math.abs(value));
  const [whole, decimals = ''] = unsigned.split('.');
  const sign = value < 0 && /[1-9]/.test(unsigned) ? '-' : '';
  return { text: sign + prefix + (whole === '0' && !minimumIntegerDigits ? '' : whole) + (fraction ? '.' + decimals : '') };
}

function decimalSlot(token: string | undefined): boolean { return token === '#' || token === '0' || token === '?'; }

function findExponent(tokens: string[]): number {
  const index = tokens.findIndex((token, at) => exponentMarker.test(token) && decimalSlot(tokens[at + 1]));
  return index > 0 && tokens.slice(0, index).some(decimalSlot) ? index : -1;
}

function isDateMask(tokens: string[]): boolean {
  const exponent = findExponent(tokens);
  // SSF reads an exponent as an era field after an interleaved literal or a question mark.
  return SSF.is_date(exponent < 0 ? tokens.join('') : tokens.slice(0, exponent).join('') + tokens.slice(exponent + 1).join(''));
}

function writeIntegerSlots(parts: string[], tokens: string[], slots: number[], whole: string, pad: (glyph: string) => string, grouping = false) {
  const digits = (grouping ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole).match(/,?\d/g) ?? [];
  for (let at = slots.length - 1; at >= 0; at--) {
    const index = slots[at], remaining = slots.length - 1 - at;
    const digit = digits.pop();
    if (digit !== undefined) parts[index] = digit;
    else if (tokens[index] === '?') parts[index] = pad('0');
    else if (tokens[index] === '0') parts[index] = grouping && remaining > 0 && remaining % 3 === 0 ? '0,' : '0';
    else parts[index] = '';
  }
  parts[slots[0]] = digits.join('') + parts[slots[0]];
}

function formatCompoundDecimal(code: string, value: number, pad: (glyph: string) => string = () => ' '):
  { text: string; questionNumber: boolean } | undefined {
  if (!/[#0?]/.test(code) || !/[1-9]|[#0?.][^#0?.,][\s\S]*[#0?]|\.[\s\S]*\.|%[\s\S]*%/.test(code)
    || /^general/i.test(code)) return undefined;
  const sections = formatSections(code);
  if (sections.length > 4) return undefined;
  const tokens = sections[sections.length === 1 ? 0 : activeSection(sections, value)]?.filter(token =>
    !formatCondition.test(token) && formatColor.exec(token)?.[0] !== token);
  if (!tokens) return undefined;
  const exponentAt = findExponent(tokens);
  if (tokens.some((token, index) => token.startsWith('[') || /^(?:[@/"\\]|general|e)$/i.test(token)
    || (index !== exponentAt && exponentMarker.test(token)))) return undefined;
  const slots = tokens.flatMap((token, index) => decimalSlot(token) ? [index] : []);
  const first = slots[0], last = slots.at(-1);
  if (first === undefined || last === undefined) return undefined;
  const mantissaEnd = exponentAt < 0 ? tokens.length : exponentAt;
  const point = tokens.findIndex((token, index) => token === '.' && index < mantissaEnd);
  const mantissaSlots = exponentAt < 0 ? slots : slots.filter(index => index < exponentAt);
  const integerSlots = point < 0 ? mantissaSlots : mantissaSlots.filter(index => index < point);
  const fractionSlots = mantissaSlots.slice(integerSlots.length);
  const start = point >= 0 && point < first ? point : first;
  const internalLiteral = tokens.slice(start + 1, last).some(token => !/^[#0?.,]$/.test(token));
  if (!internalLiteral && !tokens.slice(point + 1).includes('.') && tokens.filter(token => token === '%').length < 2
    && !tokens.some(token => /^[1-9A-Za-z]$/.test(token))) return undefined;
  if (isDateMask(tokens)) return undefined;

  const parts = tokens.map(token => token[0] === '"' ? token.slice(1, -1) : token[0] === '\\' ? token.slice(1) : token);
  const lastInteger = integerSlots.at(-1), lastMantissa = mantissaSlots.at(-1);
  let grouping = false, scaleCommas = 0, percentSigns = 0;
  for (let index = 0; index < tokens.length; index++) {
    if (tokens[index] === '%') percentSigns++;
    if (index >= mantissaEnd || tokens[index] !== ',' || !decimalSlot(tokens[index - 1])) continue;
    let end = index + 1;
    while (tokens[end] === ',') end++;
    // An integer comma between slots groups the digits. A run after the last slot scales the value.
    const group = (point < 0 || end < point) && end === index + 1 && decimalSlot(tokens[end]);
    grouping ||= group;
    if (!group && (index - 1 === lastInteger || index - 1 === lastMantissa)) scaleCommas += end - index;
    parts.fill('', index, end);
    index = end - 1;
  }
  let scaled = Math.abs(value);
  for (let i = 0; i < scaleCommas; i++) scaled /= 1000;
  for (let i = 0; i < percentSigns; i++) scaled *= 100;
  if (!Number.isFinite(scaled)) return undefined;
  const scientific = exponentAt >= 0 ? roundedScientific(scaled, Math.max(1, integerSlots.length), fractionSlots.length) : undefined;
  const [whole, fraction = ''] = (scientific?.digits ?? roundedDecimal(scaled, fractionSlots.length)).split('.');
  const integer = whole === '0' ? '' : whole;
  if (integerSlots.length) writeIntegerSlots(parts, tokens, integerSlots, integer, pad, grouping);
  else parts[point] = integer + parts[point];
  for (const [at, index] of fractionSlots.entries()) {
    parts[index] = fraction[at] ?? (tokens[index] === '?' ? pad('0') : tokens[index] === '0' ? '0' : '');
  }
  if (scientific) {
    const exponentSlots = slots.slice(mantissaSlots.length);
    const firstZero = exponentSlots.findIndex(index => tokens[index] === '0');
    const exponent = String(Math.abs(scientific.exponent)).padStart(firstZero < 0 ? 0 : exponentSlots.length - firstZero, '0');
    parts[exponentAt] = signedExponent(tokens[exponentAt], scientific.exponent);
    writeIntegerSlots(parts, tokens, exponentSlots, exponent, pad);
  }
  const numericSections = sections.length - Number(sections.length < 4 && hasTextPlaceholder(sections.at(-1)!));
  const sign = value < 0 && numericSections === 1 && /[1-9]/.test(whole + fraction) ? '-' : '';
  return { text: sign + parts.join(''), questionNumber: tokens.includes('?') };
}

function normalizeFormatLiterals(code: string, value: string | number, date1904: boolean): string {
  // In a date, a bare dot separates fields unless it introduces fractional seconds.
  if (/[ymdhs]\.(?!0)|\.[ymdhs]/i.test(code)) {
    code = formatSections(code, dbDateTokens).map(section => {
      const format = section.join('');
      return SSF.is_date(format) ? section.map(token => token === '.' ? '"."' : token).join('') : format;
    }).join(';');
  }
  if (!code.includes('°') && !/\[ss?\]\.0/i.test(code) && !cjkLiteral.test(code)) return code;
  return code.replace(/"[^"]*"|[\\_*][\s\S]|\[ss?\]\.0{1,3}(?!0)|\[[^\]]*\]|上午\/下午|[°\p{Script=Han}\p{Script=Hangul}]/giu, token => {
    if (token === '°' || ([...token].length === 1 && cjkLiteral.test(token))) return `"${token}"`;
    if (typeof value !== 'number' || !isExcelDateSerial(value, date1904) || !/^\[ss?\]\.0/i.test(token)) return token;
    const [seconds, decimals] = token.split('.');
    // Round the total seconds and fractional part together to keep their carry in sync.
    const scale = 10 ** decimals.length, ticks = Math.round(value * (dayMilliseconds / 1000) * scale);
    const whole = String(Math.floor(ticks / scale)).padStart(seconds.length - 2, '0');
    return `"${whole}.${String(ticks % scale).padStart(decimals.length, '0')}"`;
  });
}

function formatSections(code: string, tokenizer = formatTokens): string[][] {
  const sections: string[][] = [[]];
  for (const token of code.match(tokenizer)!) {
    if (token === ';') sections.push([]);
    else sections[sections.length - 1].push(token);
  }
  return sections;
}

function hasTextPlaceholder(tokens: string[]): boolean { return tokens.includes('@'); }

function prepareConditionalMask(code: string, value: number, showOverflow: boolean): string | undefined {
  const sections = formatSections(code);
  if (sections.length > 4) return code;
  const count = sections.length - Number(sections.length === 4 || hasTextPlaceholder(sections.at(-1)!));
  if (!count) return code;
  let eligible = false, changed = false;
  for (const tokens of sections.slice(0, count)) {
    let matches: boolean | undefined;
    for (const [index, token] of tokens.entries()) {
      const condition = extendedFormatCondition.exec(token);
      if (!condition) continue;
      const threshold = Number(condition[2]);
      if (!Number.isFinite(threshold)) continue;
      switch (condition[1]) {
        case '<': matches = value < threshold; break;
        case '<=': matches = value <= threshold; break;
        case '>': matches = value > threshold; break;
        case '>=': matches = value >= threshold; break;
        case '<>': matches = value !== threshold; break;
        default: matches = value === threshold;
      }
      if (!formatCondition.test(token)) {
        // Encode the result as a condition SSF understands, without changing the formatted value.
        tokens[index] = matches === (value >= 0) ? '[>=0]' : '[<0]';
        changed = true;
      }
      break;
    }
    eligible ||= matches !== false;
  }
  if (!eligible && showOverflow) return undefined;
  return changed ? sections.map(tokens => tokens.join('')).join(';') : code;
}

function protectSectionLiterals(code: string): string {
  // SSF searches raw section text for placeholders and conditions before parsing literals.
  return code.replace(formatTokens, token => {
    if (token[0] === '"' || token[0] === '\\') {
      return token.replace(/[@[]/g, character => character === '@' ? sectionLiteralAt : sectionLiteralBracket);
    }
    return token.startsWith('[$') ? token.replace(/^\[\$[^-\]]*/, symbol => symbol.replace(/@/g, sectionLiteralAt)) : token;
  });
}

function activeSection(sections: string[][], value: string | number): number {
  const probes = sections.map((tokens, index) => `${tokens.filter(token => formatCondition.test(token)).join('')}`
    + `"${index}${hasTextPlaceholder(tokens) ? '@' : ''}"`);
  return Number(SSF.format(probes.join(';'), typeof value === 'string' ? 'text' : value)[0]);
}

function protectFormatDigits(token: string): string {
  const protect = (literal: string) => literal.replace(/\d/g, digit => `\u0004${digit}`);
  if (token.startsWith('"')) return protect(token);
  if (/^\\\d$/.test(token)) return `"${protect(token[1])}"`;
  return token.startsWith('[$') ? token.replace(/^\[\$[^-\]]*/, protect) : token;
}

function prepareDbNumberFormat(code: string, value: number, numeral?: number):
  { code: string; digits?: string; date?: DbDateFormat } | undefined {
  const sections = formatSections(code);
  if (sections.length > 4) return undefined;
  const index = activeSection(sections, value), tokens = sections[index];
  const directive = tokens?.find(token => dbNumberDirective.exec(token)?.[0] === token);
  if (!tokens || (!directive && numeral === undefined)) return undefined;
  if (tokens.some(token => systemDateTimeDirective.test(token))) return undefined;
  const localeTag = tokens.find(token => numberFormatLocale(token));
  const extendedLocale = numeral === 0x27 ? 'ko-KR' : numeral === undefined ? undefined
    : ['ja-JP', 'zh-CN', 'zh-TW', 'ko-KR'][Math.floor((numeral - 0x1b) / 3)];
  const locale = (directive ? undefined : extendedLocale)
    ?? (localeTag ? numberFormatLocale(localeTag)?.locale : globalThis.navigator?.language);
  const kind = directive ? Number(directive.at(-2)) : numeral === 0x27 ? 4 : (numeral! - 0x1b) % 3 + 1;
  const profile = dbNumberProfile(locale, kind);
  if (isDateMask(tokens)) {
    if (!locale || !profile || (!/^ja(?:-|$)/i.test(locale) && tokens.some(token => /^[ge]$/i.test(token)))) return undefined;
    return { code, date: { section: index, locale, kind, profile } };
  }
  const numericSections = sections.length - Number(sections.length < 4 && hasTextPlaceholder(sections.at(-1)!));
  sections[index] = tokens.map(token => {
    // SSF inserts a dollar sign for a locale-only tag in a numeric format.
    if (token === localeTag && token.startsWith('[$-')) return '';
    if (!profile) return token;
    if (token === directive) return '';
    if (/^general$/i.test(token)) return `"${formatDbGeneral(numericSections > 1 ? Math.abs(value) : value, profile)}"`;
    return protectFormatDigits(token);
  });
  // SSF short-circuits on a leading General before selecting a section.
  if (/^general$/i.test(sections[0][0])) sections[0].unshift('[DBNum0]');
  return { code: sections.map(section => section.join('')).join(';'), digits: profile?.digits };
}

function selectNumberFormat(code: string, value: string | number, palette?: ParsedSheet['numberFormatPalette']):
  { code: string; color?: string; systemFormat?: 'date' | 'time' } | undefined {
  const sections = formatSections(code);
  if (sections.length > 4) return undefined;
  const colors: (string | undefined)[] = [];
  const systemFormats: ('date' | 'time' | undefined)[] = [];
  for (const tokens of sections) {
    const conditions = tokens.filter(token => formatCondition.test(token));
    const system = typeof value === 'number' && tokens.find(token => systemDateTimeDirective.exec(token)?.[0] === token);
    systemFormats.push(system ? (/f800|sysdate/i.test(system) ? 'date' : 'time') : undefined);
    const directive = tokens.find(token => formatColor.exec(token)?.[0] === token);
    const match = directive ? formatColor.exec(directive) : undefined;
    let color: string | undefined;
    if (match && match[2] === undefined) color = indexedColor(namedColors.indexOf(match[1].toLowerCase()));
    else if (match) {
      const paletteIndex = Number(match[2]);
      if (paletteIndex >= 1 && paletteIndex <= 56) color = indexedColor(paletteIndex + 7, palette);
    }
    colors.push(color);
    // A section with only color and conditions displays its value in General format.
    if (color && tokens.length === conditions.length + 1) tokens.push('General');
  }
  if (!colors.some(Boolean) && !systemFormats.some(Boolean)) return undefined;
  // Let SSF select the section, while keeping the original numeric rendering intact.
  const index = activeSection(sections, value);
  return { code: sections.map(tokens => tokens.join('')).join(';'), color: colors[index], systemFormat: systemFormats[index] };
}

function formatSystemDateTime(kind: 'date' | 'time', value: number, date1904: boolean): string {
  const locale = globalThis.navigator?.language;
  const key = `${locale}/${kind}`;
  let formatter = systemDateTimeFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale || undefined, {
      timeZone: 'UTC', calendar: 'gregory', ...(kind === 'date' ? { dateStyle: 'full' } : { timeStyle: 'medium' })
    });
    systemDateTimeFormatters.set(key, formatter);
  }
  if (kind === 'time') {
    const secondsPerDay = dayMilliseconds / 1000;
    return formatter.format(Math.round(value * secondsPerDay) % secondsPerDay * 1000);
  }
  const serial = Math.floor(value);
  const { year, month, day } = excelDateParts(serial, date1904);
  const synthetic = !date1904 && (serial === 0 || serial === 60);
  const sampleDay = synthetic && serial === 60 ? 28 : day || 1;
  const date = new Date(Date.UTC(year, month - 1, sampleDay));
  const weekdayOffset = excelWeekday(serial, date1904) - date.getUTCDay();
  if (!synthetic && !weekdayOffset) return formatter.format(date);
  // Intl uses the Gregorian calendar, so restore Excel's early weekdays and synthetic days.
  const weekday = weekdayOffset && formatter.formatToParts(+date + weekdayOffset * dayMilliseconds)
    .find(part => part.type === 'weekday')?.value;
  const options = formatter.resolvedOptions();
  return formatter.formatToParts(date).map(part => {
    if (part.type === 'weekday' && weekday) return weekday;
    if (part.type === 'day' && synthetic) {
      return new Intl.NumberFormat(options.locale, {
        numberingSystem: options.numberingSystem, useGrouping: false, minimumIntegerDigits: [...part.value].length
      }).format(day);
    }
    return part.value;
  }).join('');
}

function numberFormatLocale(directive: string): LocaleFormat | undefined {
  if (!directive.startsWith('[$')) return undefined;
  const id = localeDirective.exec(directive)?.[1];
  const named = id ? undefined : namedLocaleDirective.exec(directive);
  if (!id && !named) return undefined;
  const legacy = parseInt(id ?? '0', 16);
  // Modern tags put the same calendar and numeral bytes after the comma.
  const extensions = named ? parseInt(named[2] ?? '0', 16) : legacy >>> 16;
  const calendar = extensions & 0x7f, numeral = (extensions >>> 8) & 0x7f;
  const locale = named?.[1] ?? numberFormatLocales[legacy & 0xffff]
    ?? (calendar === 3 ? 'ja-JP' : calendar === 4 ? 'zh-TW' : calendar === 5 ? 'ko-KR' : calendar === 7 ? 'th-TH' : undefined);
  return { locale, calendar, numeral, gannen: /^ja(?:-|$).*?-x-gannen(?:-|$)/i.test(locale ?? '') };
}

function activeLocale(code: string, value: string | number): (LocaleFormat & { date: boolean }) | undefined {
  const sections = formatSections(code);
  if (sections.length > 4) return undefined;
  const tokens = sections[sections.length === 1 ? 0 : activeSection(sections, value)] ?? [];
  for (const token of tokens) {
    const locale = numberFormatLocale(token);
    if (locale) return { ...locale, date: isDateMask(tokens) };
  }
  if (tokens.find(token => calendarSwitch.test(token))?.toLowerCase() === 'b2') {
    return { calendar: 6, numeral: 0, gannen: false, date: true };
  }
  return undefined;
}

function numberFormatEra(locale?: string, calendar?: number): 'japanese' | 'roc' | undefined {
  if (calendar === 3 || (!calendar && /^ja(?:-|$)/i.test(locale ?? ''))) return 'japanese';
  if (calendar === 4 || (!calendar && /^zh-(?:hant-)?tw(?:-|$)/i.test(locale ?? ''))) return 'roc';
}

function formatLocalizedDate(code: string, value: number, date1904: boolean, dbDate?: DbDateFormat): string {
  const fields: { locale?: string; token: string; native?: DbDateFormat; calendarUnit?: boolean; monthFromSerial?: boolean;
    era?: 'japanese' | 'roc'; gannen?: boolean; yearOffset?: number; calendar?: ConvertedDateCalendar }[] = [];
  const date = SSF.parse_date_code(value, { date1904 });
  const syntheticDay = !date1904 && (date?.D === 0 || date?.D === 60);
  const localized = formatSections(code, dbDateTokens).map((tokens, section) => {
    const native = dbDate?.section === section ? dbDate : undefined;
    const directive = tokens.find(token => numberFormatLocale(token));
    const regional = directive ? numberFormatLocale(directive) : undefined;
    const marker = tokens.find(token => calendarSwitch.test(token));
    const legacyHijri = marker?.toLowerCase() === 'b2';
    // The B2 formatter already carries the legacy values for Excel's synthetic days.
    if (legacyHijri && syntheticDay) return tokens.join('');
    const calendar = regional?.calendar || (legacyHijri ? 6 : 0);
    const convertedCalendar = convertedDateCalendars[calendar];
    const locale = native?.locale ?? regional?.locale ?? (convertedCalendar && convertedDateLocales[convertedCalendar]);
    const monthWithClock = tokens.some(token => monthName.test(token)) && tokens.some(token => clockField.test(token));
    if (!locale && !monthWithClock) return tokens.join('');
    const eraCalendar = numberFormatEra(locale, calendar);
    const yearOffset = calendar === 7 ? 543 : calendar === 5 ? 2333 : undefined;
    let previous = '';
    return tokens.map((token, at) => {
      if (token === directive && token.startsWith('[$-')) return '';
      if (legacyHijri && /^b2$/i.test(token)) return '';
      const monthFromSerial = monthWithClock && monthName.test(token);
      if (!locale && !monthFromSerial) return token;
      const era = eraCalendar && eraField.test(token) ? eraCalendar : undefined;
      const offsetYear = yearOffset && /^y{1,4}$/i.test(token) ? yearOffset : undefined;
      const numericField = dateField.test(token), name = dateName.test(token);
      const numeric = native && (era || numericField);
      const field = token.toLowerCase();
      const minutes = (numeric || convertedCalendar) && /^m{1,2}$/.test(field) && (/^(?:h|\[h)/.test(previous)
        || /^s/i.test(tokens.slice(at + 1).find(part => dateField.test(part) || dateName.test(part)) ?? ''));
      const fieldCalendar = convertedCalendar && !minutes && /^(?:[yd]{1,4}|m{1,5})$/.test(field) ? convertedCalendar : undefined;
      if (numericField || name || era || /^(?:a\/p|上午\/下午)$/i.test(token)) previous = field;
      if (!numeric && !era && !offsetYear && !fieldCalendar && !name) return token;
      // Keep the field so SSF still selects sections, resolves minutes and rounds time.
      const index = fields.length;
      fields.push({ locale, token: field, era, gannen: regional?.gannen, yearOffset: offsetYear, monthFromSerial, native: numeric ? native : undefined,
        calendarUnit: Boolean(numeric && /^[mde]/.test(field) && !minutes), calendar: fieldCalendar });
      // SSF treats long month fields next to clock fields as minutes. A day field keeps their date boundary.
      return `"\u0000${index}:"${monthFromSerial ? 'd' : token}"\u0001"`;
    }).join('');
  }).join(';');
  const formatted = SSF.format(dbDate ? normalizeFormatLiterals(localized, value, date1904) : localized, value, { date1904 });
  if (!fields.length || !formatted.includes('\u0000')) return formatted;
  let calendarTimestamp: number | undefined, calendarParts: Intl.DateTimeFormatPart[] | undefined;
  let ummAlQuraDate: ReturnType<typeof ummAlQuraDateParts> | undefined;
  return formatted.replace(/\u0000(\d+):([^\u0001]*)\u0001/g, (_, index: string, fallback: string) => {
    const field = fields[Number(index)];
    if (!field) return fallback;
    if (date && field.monthFromSerial) fallback = SSF.format(field.token, value, { date1904 });
    if (date && field.era) {
      fallback = localizedEraField(field.token, date, field.era, field.gannen) ?? fallback;
      if (field.token.startsWith('g') || fallback === '元') return fallback;
    } else if (date && field.yearOffset) {
      const year = date.y + field.yearOffset;
      fallback = field.token.length <= 2 ? String(year % 100).padStart(2, '0') : String(year).padStart(4, '0');
    } else if (date && field.calendar && !syntheticDay) {
      // Keep the workbook's synthetic Gregorian days instead of rolling them into real dates.
      if (field.token.startsWith('d') && field.token.length >= 3 && field.locale) {
        return localizedDateName(field.locale, field.token, { ...date, q: excelWeekday(date.D, date1904) }, fallback);
      }
      if (calendarTimestamp === undefined) {
        const { year, month, day } = excelDateParts(date.D, date1904);
        calendarTimestamp = Date.UTC(year, month - 1, day);
      }
      if (field.calendar === 'islamic-umalqura' && ummAlQuraDate === undefined) {
        ummAlQuraDate = ummAlQuraDateParts(calendarTimestamp);
      }
      if (field.locale && monthName.test(field.token)) {
        // Use the middle of the table's month so ICU's different start day cannot select its neighbor.
        const sample = ummAlQuraDate ? calendarTimestamp + (15 - ummAlQuraDate.day) * dayMilliseconds : calendarTimestamp;
        return localizedDateName(field.locale, field.token, date, fallback, sample, field.calendar);
      }
      if (!ummAlQuraDate && !calendarParts) {
        const key = `${field.calendar}/numeric`;
        let formatter = dateNameFormatters.get(key);
        if (!formatter) {
          // Arabic's numeric Hebrew pattern emits civil month numbers, including both Adars.
          formatter = new Intl.DateTimeFormat(field.calendar === 'hebrew' ? 'ar-SA' : 'en-US', {
            calendar: field.calendar, numberingSystem: 'latn', timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric'
          });
          dateNameFormatters.set(key, formatter);
        }
        calendarParts = formatter.formatToParts(calendarTimestamp);
      }
      const kind = field.token[0] === 'y' ? 'year' : field.token[0] === 'm' ? 'month' : 'day';
      const part = ummAlQuraDate ? String(ummAlQuraDate[kind]) : calendarParts?.find(item => item.type === kind)?.value;
      if (part) {
        const shortYear = kind === 'year' && field.token.length <= 2;
        const width = kind === 'year' ? (shortYear ? 2 : 4) : field.token.length;
        fallback = (shortYear ? part.slice(-2) : part).padStart(width, '0');
      }
    }
    if (field.native) {
      const { profile, locale, kind } = field.native;
      return formatDbDateField(fallback, profile, locale, kind, Boolean(field.calendarUnit));
    }
    return date && field.locale && dateName.test(field.token) ? localizedDateName(field.locale, field.token, date, fallback) : fallback;
  });
}

function localizedEraField(token: string, date: SSF.SSF$Date, calendar: 'japanese' | 'roc', gannen?: boolean): string | undefined {
  const narrow = token === 'g', era = narrow ? 'narrow' : 'long';
  const key = `${calendar}/era/${era}`;
  let formatter = dateNameFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(calendar === 'japanese' ? 'ja-JP' : 'zh-TW',
      { timeZone: 'UTC', calendar, year: 'numeric', era });
    dateNameFormatters.set(key, formatter);
  }
  const year = token.startsWith('e');
  const part = formatter.formatToParts(Date.UTC(date.y, date.m - 1, Math.max(1, date.d)))
    .find(item => item.type === (year ? 'year' : 'era'))?.value;
  if (!part) return undefined;
  if (year) {
    const value = part === '元' ? '1' : part;
    return calendar === 'japanese' && gannen && value === '1' ? '元' : value.padStart(token.length, '0');
  }
  return token === 'gg' ? [...part][0] : part;
}

function localizedDateName(locale: string, token: string, date: SSF.SSF$Date, fallback: string,
  calendarTimestamp?: number, calendar: ConvertedDateCalendar | 'gregory' = 'gregory'): string {
  if (calendarTimestamp === undefined && /^\d+$/.test(fallback)) return fallback;
  const part = token === 'am/pm' ? 'dayPeriod' : token[0] === 'm' ? 'month' : 'weekday';
  if (part === 'dayPeriod') {
    const language = locale.split('-')[0].toLowerCase();
    if (language === 'nl') return fallback;
    if (language === 'sv') return fallback === 'PM' ? 'EM' : 'FM';
  }
  const width = token.length === 3 ? 'short' : 'long';
  const monthForm = token === 'mmmm' && calendar === 'gregory'
    ? /^ru(?:-[a-z0-9]{1,8})*?-x-(genlower|genupper|nomlower)(?:-|$)/i.exec(locale)?.[1].toLowerCase()
    : undefined;
  const genitive = monthForm === 'genlower' || monthForm === 'genupper';
  const key = `${locale}/${part}/${width}/${calendar}${genitive ? '/genitive' : ''}`;
  if (!dateNameFormatters.has(key)) {
    const options: Intl.DateTimeFormatOptions = {
      timeZone: 'UTC',
      calendar,
      // ICU uses the contextual (genitive) month when the day is included.
      ...(genitive ? { day: 'numeric' } : {}),
      ...(part === 'dayPeriod' ? { hour: 'numeric', hour12: true } : { [part]: width }),
    };
    dateNameFormatters.set(key, Intl.DateTimeFormat.supportedLocalesOf(locale).length
      ? new Intl.DateTimeFormat(locale, options) : undefined);
  }
  const formatter = dateNameFormatters.get(key);
  if (!formatter) return fallback;
  // Use representative dates so Excel's fictitious February 29, 1900 keeps its names.
  const sample = calendarTimestamp ?? (part === 'month' ? Date.UTC(2024, date.m - 1, 1)
    : part === 'weekday' ? Date.UTC(2024, 0, 7 + date.q)
    : Date.UTC(2024, 0, 1, fallback === 'PM' ? 15 : 3));
  if (part === 'dayPeriod') return formatter.formatToParts(sample).find(item => item.type === part)?.value ?? fallback;
  if (monthForm) {
    const month = formatter.formatToParts(sample).find(item => item.type === 'month')?.value;
    if (!month) return fallback;
    return monthForm === 'genupper' ? month.toUpperCase() : month.toLowerCase();
  }
  const name = formatter.format(sample);
  return token === 'mmmmm' ? [...name][0] ?? fallback : name;
}
