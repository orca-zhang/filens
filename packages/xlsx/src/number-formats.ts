import SSF from 'ssf';
import { dbNumberProfile, formatDbDateField, formatDbGeneral, type DbNumberProfile } from './db-number-formats';
import { dayMilliseconds, excelDateParts, excelDateSerial, excelWeekday, isExcelDateSerial } from './excel-calendar';
import { indexedColor } from './indexed-colors';
import { chineseLunarMonthSample, eastAsianLunarDateParts } from './east-asian-lunar-calendar';
import { currencyForLocale, numberFormatLocales } from './number-format-locales';
import { formatLayoutNumber, roundedDecimal, roundedScientific, signedExponent } from './question-number-formats';
import type { ParsedCell, ParsedSheet } from './types';
import { ummAlQuraDateParts } from './umm-al-qura-calendar';

const numericValue = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const generalScientificThreshold = 1e11;
const generalScientificPlaces = 5;
const localeDirective = /^\[\$[^\]]*?-([0-9a-f]{3,8})\]$/i;
const namedLocaleDirective = /^\[\$[^\]]*?-([a-z]{2,3}(?:-[a-z0-9]{1,8})*)(?:,([0-9a-f]{1,4}))?\]$/i;
const genericCurrencyDirective = /\[\$([^\]]*?)-x-(euro|xbt)[12](,[0-9a-f]{1,4})?\]/i;
const dateName = /^(?:m{3,5}|d{3,4}|am\/pm|a\/p)$/i;
const calendarName = /^(?:m{3,5}|d{3,4})$/i;
const monthName = /^m{3,5}$/i;
const clockField = /^(?:h{1,2}|s{1,2}|\[(?:h{1,2}|s{1,2})\](?:\.0{1,3})?)$/i;
const dateField = /^(?:y{1,4}|[mdhs]{1,2}|\[[hms]{1,2}\](?:\.0{1,3})?|\.0{1,3})$/i;
const eraField = /^(?:g{1,3}|e{1,2})$/i;
const cjkLiteral = /[\p{Script=Han}\p{Script=Hangul}]/u;
const dateNameFormatters = new Map<string, Intl.DateTimeFormat | undefined>();
const MAX_CACHED_NUMBER_FORMATS = 64;
type FormatSections = readonly (readonly string[])[];
const sectionCaches = new WeakMap<RegExp, Map<string, FormatSections>>();
const sectionProbes = new WeakMap<FormatSections, string>();
const regionalMasks = new Map<string, { code: string; sections: FormatSections; numeric: boolean[] }>();
const normalizedTextMasks = new Map<string, string>();
const thaiMasks = new Map<string, string>();
let lastNumberLocale: string | undefined;
let lastSeparators: { decimal: string; group: string } | undefined;
const systemDateTimeDirective = /\[\$-(?:0*f[84]00|x-sys(?:date|time))\]/i;
const systemDateTimeFormatters = new Map<string, Intl.DateTimeFormat>();
const formatTokens = /"[^"]*"|[\\_*][\s\S]|\[[^\]]*\]|general|am\/pm|b[12]|[Ee][+-]|m+|d+|[\s\S]/giu;
const thaiFormatTokens = new RegExp(`ว+|ด+|ป+|ช+|น+|ท+|${formatTokens.source}`, 'giu');
const thaiFields: Readonly<Partial<Record<string, readonly [string, number]>>> = {
  ว: ['d', 4], ด: ['m', 5], ป: ['y', 4], ช: ['h', 2], น: ['m', 2], ท: ['s', 2]
};
const thaiNumeral = 0x0d;
// The th-TH table in ISO/IEC 29500-1 §18.8.30.
const thaiBuiltins: Readonly<Partial<Record<number, string>>> = {
  59: 't0', 60: 't0.00', 61: 't#,##0', 62: 't#,##0.00', 67: 't0%', 68: 't0.00%', 69: 't# ?/?', 70: 't# ??/??',
  71: 'ว/ด/ปปปป', 72: 'ว-ดดด-ปป', 73: 'ว-ดดด', 74: 'ดดด-ปป', 75: 'ช:นน', 76: 'ช:นน:ทท',
  77: 'ว/ด/ปปปป ช:นน', 78: 'นน:ทท', 79: '[ช]:นน:ทท', 80: 'นน:ทท.0', 81: 'd/m/bb'
};
// The zh-CN, zh-TW, ja-JP and ko-KR tables in ISO/IEC 29500-1 §18.8.30.
const eastAsianBuiltins: Partial<Record<string, Partial<Record<number, string>>>> = {
  'zh-CN': {
    27: 'yyyy"年"m"月"', 28: 'm"月"d"日"', 30: 'm-d-yy', 31: 'yyyy"年"m"月"d"日"',
    32: 'h"时"mm"分"', 33: 'h"时"mm"分"ss"秒"', 34: '[$-804]AM/PMh"时"mm"分"', 35: '[$-804]AM/PMh"时"mm"分"ss"秒"'
  },
  'zh-TW': {
    27: '[$-404]e/m/d', 28: '[$-404]e"年"m"月"d"日"', 30: 'm/d/yy', 31: 'yyyy"年"m"月"d"日"',
    32: 'hh"時"mm"分"', 33: 'hh"時"mm"分"ss"秒"', 34: '[$-404]AM/PMhh"時"mm"分"', 35: '[$-404]AM/PMhh"時"mm"分"ss"秒"'
  },
  ja: {
    27: '[$-411]ge.m.d', 28: '[$-411]ggge"年"m"月"d"日"', 30: 'm/d/yy', 31: 'yyyy"年"m"月"d"日"',
    32: 'h"時"mm"分"', 33: 'h"時"mm"分"ss"秒"', 34: 'yyyy"年"m"月"', 35: 'm"月"d"日"'
  },
  ko: {
    27: 'yyyy"年" mm"月" dd"日"', 28: 'mm-dd', 30: 'mm-dd-yy', 31: 'yyyy"년" mm"월" dd"일"',
    32: 'h"시" mm"분"', 33: 'h"시" mm"분" ss"초"', 34: 'yyyy-mm-dd', 35: 'yyyy-mm-dd'
  }
};
const eastAsianAliases: Readonly<Partial<Record<number, number>>> = {
  29: 28, 36: 27, 50: 27, 51: 28, 52: 34, 53: 35, 54: 28, 55: 34, 56: 35, 57: 27, 58: 28
};
const simplifiedChineseAliases: Partial<Record<number, number>> = { 52: 27, 53: 28 };

function eastAsianBuiltinFormat(id: number): string | undefined {
  if (!(id >= 27 && id <= 36 || id >= 50 && id <= 58)) return;
  const locale = globalThis.navigator?.language.toLowerCase() ?? '';
  const language = locale.split('-', 1)[0];
  const key = /^zh-(?:hant|tw|hk|mo)(?:-|$)/.test(locale) ? 'zh-TW' : language === 'zh' ? 'zh-CN' : language;
  const alias = (key === 'zh-CN' ? simplifiedChineseAliases[id] : undefined) ?? eastAsianAliases[id] ?? id;
  return eastAsianBuiltins[key]?.[alias];
}

const dbDateTokens = new RegExp(String.raw`\[ss?\]\.0{1,3}(?!0)|\.0{1,3}(?!0)|y+|h+|s+|g+|e+|上午/下午|a/p|${formatTokens.source}`, 'giu');
const localCurrency = /r\$|zł|kč|ft|kr\.?|lei|usd|лв\.|₺|₴/.source;
const textCurrency = new RegExp(`^(?:${localCurrency})$`, 'i');
const textFormatTokens = new RegExp(String.raw`standaard|standard|allmänt|generelt|general(?:e)?|geral|γενικά|общий|obecný|ogólne|yleinen|általános|genel|splošno|općenito|vispārīgi|üldine|${localCurrency}|am/pm|fm/em|de\./du\.|πμ/μμ|π/μ|a/p|t+|j+|a+|g+|u+|å+|r+|p+|k+|l+|v+|n+|é+|ó+|h+|s+|д+|г+|ч+|м+|с+|р+|х+|η+|μ+|ε+|ω+|λ+|δ+|${formatTokens.source}`, 'giu');
const scientificFormat = /[Ee][+-][#0?]/;
const exponentMarker = /^[Ee][+-]$/;
const spacedPercent = /[ \u00a0\u202f]%/;
const decimalPlaces = /\.[#0?]|[0#]%/;
const wrappedDecimal = /[";\[$]/;
const decimalFormatters = new Map<string, Intl.NumberFormat>();
const decimalScales = new Map<string, number[]>();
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
  month?: string;
  clock?: Partial<Record<string, 'h' | 'm' | 's'>>;
  dayPeriod?: string;
  shortDayPeriod?: string;
  colors?: string[];
  spaceScale?: boolean;
}
const norwegianTextFormat: TextFormatLocale = { day: 'd', year: 'å', clock: { t: 'h' }, general: 'generelt' };
const textFormatLocales = new Map<string, TextFormatLocale>([
  ['de', { day: 't', year: 'j', general: 'standard', colors: ['schwarz', 'weiß', 'rot', 'grün', 'blau', 'gelb', 'magenta', 'cyan'] }],
  ['fr', { day: 'j', year: 'a', general: 'standard', colors: ['noir', 'blanc', 'rouge', 'vert', 'bleu', 'jaune', 'magenta', 'cyan'] }],
  ['es', { day: 'd', year: 'a', general: 'general', colors: ['negro', 'blanco', 'rojo', 'verde', 'azul', 'amarillo', 'magenta', 'cian'] }],
  ['it', { day: 'g', year: 'a', general: 'generale', colors: ['nero', 'bianco', 'rosso', 'verde', 'blu', 'giallo', 'magenta', 'ciano'] }],
  ['pt', { day: 'd', year: 'a', general: 'geral', colors: ['preto', 'branco', 'vermelho', 'verde', 'azul', 'amarelo', 'magenta', 'ciano'] }],
  ['nl', { day: 'd', year: 'j', clock: { u: 'h' }, general: 'standaard' }],
  ['sv', { day: 'd', year: 'å', clock: { t: 'h' }, dayPeriod: 'fm/em', general: 'allmänt' }],
  ['nb', norwegianTextFormat], ['no', norwegianTextFormat],
  ['el', { day: 'η', month: 'μ', year: 'ε', clock: { ω: 'h', λ: 'm', δ: 's' },
    dayPeriod: 'πμ/μμ', shortDayPeriod: 'π/μ', general: 'γενικά' }],
  ['cs', { day: 'd', year: 'r', general: 'obecný' }],
  ['sk', { day: 'd', year: 'r', general: 'general' }],
  ['ro', { day: 'd', year: 'y', general: 'general' }],
  ['bg', { day: 'd', year: 'y', clock: { ч: 'h', м: 'm', с: 's' }, general: 'general' }],
  ['sl', { day: 'd', year: 'l', general: 'splošno' }],
  ['hr', { day: 'd', year: 'g', general: 'općenito' }],
  ['lt', { day: 'd', year: 'y', general: 'general' }],
  ['lv', { day: 'd', year: 'g', general: 'vispārīgi' }],
  ['et', { day: 'p', month: 'k', year: 'a', general: 'üldine' }],
  ['da', { day: 'd', year: 'å', clock: { t: 'h' }, general: 'standard' }],
  ['fi', { day: 'p', month: 'k', year: 'v', clock: { t: 'h' }, general: 'yleinen' }],
  ['hu', { day: 'n', month: 'h', year: 'é', clock: { ó: 'h', p: 'm' }, dayPeriod: 'de./du.', general: 'általános' }],
  ['pl', { day: 'd', year: 'r', clock: { g: 'h' }, general: 'ogólne' }],
  ['tr', { day: 'g', month: 'a', year: 'y', general: 'genel' }],
  ['uk', { day: 'д', year: 'р', clock: { г: 'h', х: 'm', м: 'm', с: 's' }, general: 'general' }],
  ['ru', { day: 'д', year: 'г', clock: { ч: 'h', м: 'm', с: 's' }, general: 'общий', spaceScale: true,
    colors: ['черный', 'белый', 'красный', 'зеленый', 'синий', 'желтый', 'пурпурный', 'голубой'] }]
]);
// Excel's decimal numeral IDs with ten consecutive Unicode digits.
const decimalNumerals = new Map(
  [...'٠۰०০੦૦୦௦౦೦൦๐໐༠၀ ០᠐'].flatMap((zero, index): [number, string][] => zero === ' ' ? [] :
    [[index + 2, Array.from({ length: 10 }, (_, digit) => String.fromCodePoint(zero.codePointAt(0)! + digit)).join('')]])
);
// Excel uses ASCII zero for these two numeral systems.
decimalNumerals.set(0x09, '0௧௨௩௪௫௬௭௮௯');
decimalNumerals.set(0x11, '0፩፪፫፬፭፮፯፰፱');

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
  if ((id >= 1 && id <= 22) || (id >= 27 && id <= 81)) return id;
  return undefined;
}

const cellDateFormatCodes = new Map([
  ['d-mmm-yy', 'D1'], ['dd-mmm-yy', 'D1'], ['d-mmm', 'D2'], ['dd-mmm', 'D2'], ['mmm-yy', 'D3'],
  ['m/d/yy', 'D4'], ['mm/dd/yy', 'D4'], ['m/d/yy h:mm', 'D4'], ['mm/dd', 'D5'],
  ['h:mm:ss am/pm', 'D6'], ['h:mm am/pm', 'D7'], ['h:mm:ss', 'D8'], ['h:mm', 'D9']
]);

export function cellNumberFormatInformation(code: string | number | undefined,
  information: 'format' | 'color' | 'parentheses'): string | number {
  if (typeof code === 'number') {
    const builtin = builtinNumberFormat(code);
    code = typeof builtin === 'string' ? builtin : SSF.get_table()[code] ?? accountingFormats[code - 41];
  }
  if (!code || code.length > 255) return information === 'format' ? 'G' : 0;
  const conditional = /\[[<>=]/.test(code);
  const maskAt = (value: number) => conditional ? prepareConditionalMask(code, value, false) ?? code : code;
  const colored = () => formatColor.test(code) && Boolean(selectNumberFormat(maskAt(-1), -1)?.color);
  if (information === 'color') return Number(colored());
  const sections = formatSections(maskAt(1));
  const positive = sections[sections.length === 1 ? 0 : activeSection(sections, 1)] ?? [];
  const content = positive.filter(token => !/^[_*]/.test(token) && (token[0] !== '[' || /^\[\$[^-\]]/.test(token)));
  const display = content.map(token => token.replace(/^"([^"]*)"$/, '$1').replace(/^\\/, '')).join('').trim();
  const parentheses = display.startsWith('(') && display.endsWith(')');
  if (information === 'parentheses') return Number(parentheses);
  let label = cellDateFormatCodes.get(display.toLowerCase()) ?? 'G';
  if (label === 'G' && !isDateMask(positive)) {
    const numbers = content.filter(token => /^[#\d?,.%/]$|^e[+-]$/i.test(token)).join('');
    if (/[#0?]/.test(numbers) && !fractionFormat.test(numbers)) {
      const [mantissa, exponent] = numbers.split(/e[+-]/i);
      const [whole, fraction = ''] = mantissa.split('.');
      const places = (fraction.match(/[#0?]/g) ?? []).length;
      const currency = content.some(token => /\p{Sc}/u.test(token) || /^\[\$[^-\]]/.test(token));
      const kind = exponent !== undefined ? 'S' : numbers.includes('%') ? 'P' : currency ? 'C' : /,[#0?]/.test(whole) ? ',' : 'F';
      label = kind + places;
    }
  }
  return label + (colored() ? '-' : '') + (parentheses ? '()' : '');
}

interface NumberSpacing {
  kind: 'pad' | 'fill';
  glyph: string;
  offset: number;
}

export interface FormattedCellValue { text: string; color?: string; spacing?: NumberSpacing[]; alignRight?: boolean; overflow?: true }

export function numberOverflow(): FormattedCellValue {
  return { text: '#', overflow: true, spacing: [{ kind: 'fill', glyph: '#', offset: 0 }] };
}

interface DbDateFormat { section: number; locale: string; kind: number; profile: DbNumberProfile }
interface LocaleFormat { locale?: string; calendar: number; numeral: number; gannen: boolean }
type ConvertedDateCalendar = 'chinese' | 'dangi' | 'hebrew' | 'indian' | 'islamic-tbla' | 'islamic-umalqura' | 'persian';
const convertedDateCalendars: Partial<Record<number, ConvertedDateCalendar>> = {
  // The .NET Japanese and Korean lunar tables agree throughout their overlap.
  0x06: 'islamic-tbla', 0x08: 'hebrew', 0x0e: 'dangi', 0x0f: 'chinese', 0x10: 'indian',
  0x11: 'chinese', 0x12: 'dangi', 0x13: 'dangi', 0x16: 'persian', 0x17: 'islamic-umalqura'
};
const convertedDateLocales: Record<ConvertedDateCalendar, string> = {
  chinese: 'zh-CN', dangi: 'ko-KR', hebrew: 'he-IL', indian: 'en-IN', 'islamic-tbla': 'ar-SA',
  'islamic-umalqura': 'ar-SA', persian: 'fa-IR'
};

// An empty string denotes General with the default digits. Undefined denotes a different mask.
export function generalNumberDigits(code?: string | number, raw?: string): string | undefined {
  if (code === undefined || code === 0) return '';
  // These five locale-dependent indices have no neutral mask in SSF.
  if (typeof code === 'number' && code >= 32 && code <= 36 && !eastAsianBuiltinFormat(code)) return '';
  if (typeof code !== 'string' || code.length > 255) return;
  if (/^[tT]/.test(code) && code.toLowerCase() === 'tgeneral') return decimalNumerals.get(thaiNumeral);
  const match = /^(\[\$-[^\]]+\])?general(\[\$-[^\]]+\])?$/i.exec(code);
  if (!match) {
    if (raw === undefined || !/general/i.test(code) || !numericValue.test(raw.trim())) return;
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    const mask = /\[[<>=]/.test(code) ? prepareConditionalMask(code, value, true) : code;
    if (mask === undefined) return;
    const sections = formatSections(mask);
    if (sections.length > 4) return;
    const active = sections[activeSection(sections, value)];
    if (!active) return;
    const format = active.filter(token => !formatCondition.test(token) && formatColor.exec(token)?.[0] !== token).join('');
    return generalNumberDigits(format);
  }
  const [, before, after] = match;
  const tag = before ?? after;
  if (!tag) return '';
  if ((before && after) || systemDateTimeDirective.test(tag)) return;
  const locale = numberFormatLocale(tag);
  if (locale) return locale.numeral <= 1 ? '' : decimalNumerals.get(locale.numeral);
}

export function formatCellValue(raw: string, type: ParsedCell['valueType'], code: string | number,
  date1904 = false, palette?: ParsedSheet['numberFormatPalette'], display = raw): FormattedCellValue {
  // Number format codes in Excel can be up to 255 characters.
  const digits = generalNumberDigits(code);
  if (digits !== undefined) return { text: formatGeneralNumber(display, type, digits) };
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
  const formatted = formatWorkbookValue(value, code, date1904, palette, raw);
  const sectionDigits = type === undefined ? generalNumberDigits(code, raw) : undefined;
  if (sectionDigits !== undefined) return { ...formatted, text: formatGeneralNumber(display, type, sectionDigits) };
  return formatted ?? { text: raw };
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

function shapeDigits(text: string, digits: string): string {
  return digits ? text.replace(/\d/g, digit => digits[Number(digit)]) : text;
}

export function formatGeneralNumber(value: string, type: ParsedCell['valueType'], numeralDigits = ''): string {
  if (type !== undefined) return value;
  const number = Number(value), magnitude = Math.abs(number);
  if (magnitude >= generalScientificThreshold && Number.isFinite(number) && numericValue.test(value.trim())) {
    const { digits, exponent } = roundedScientific(magnitude, 1, generalScientificPlaces);
    return shapeDigits((number < 0 ? '-' : '') + digits.replace('.', numberSeparators()?.decimal ?? '.') + 'E+' + exponent, numeralDigits);
  }
  const decimal = value.includes('.') ? numberSeparators()?.decimal : undefined;
  if (!(decimal || numeralDigits) || !numericValue.test(value.trim())) return value;
  return shapeDigits(decimal ? value.replace('.', decimal) : value, numeralDigits);
}

export function fitGeneralNumber(raw: string, text: string, width: number, digitWidth: number, measure: (text: string) => number,
  numeralDigits = ''): string {
  if (measure(text) <= width || !numericValue.test(raw.trim())) return text;
  const value = Number(raw), magnitude = Math.abs(value);
  if (!Number.isFinite(value)) return text;
  const [coefficient, power] = magnitude.toExponential().split('e');
  const exponent = Number(power), precision = Math.min(15, coefficient.replace('.', '').length);
  const separator = numberSeparators()?.decimal ?? '.';
  const forceScientific = magnitude >= generalScientificThreshold;
  let fixed = '', fixedDigits = 0;
  // Leave a glyph of headroom and measure the actual candidate for rounding carry and kerning.
  const decimalPlaces = Math.floor(width / digitWidth) - Math.max(0, exponent);
  // A decimal that rounds a nonzero number to zero cannot represent it at this width.
  const initialPlaces = forceScientific ? -1 : Math.max(0, Math.min(decimalPlaces, precision - 1 - exponent));
  for (let places = initialPlaces; places >= 0 && exponent >= -15; places--) {
    const decimal = roundedDecimal(value, places);
    if (magnitude && !Number(decimal)) break;
    const candidate = shapeDigits(decimal.replace('.', separator), numeralDigits);
    if (candidate === text || measure(candidate) > width) continue;
    if (exponent >= -3) return candidate;
    fixed = candidate;
    fixedDigits = decimal.replace(/\D/g, '').replace(/^0+/, '').length;
    break;
  }
  const suffix = (power: number) => signedExponent('E+', power) + String(Math.abs(power)).padStart(2, '0');
  const sign = value < 0 ? '-' : '', tail = suffix(exponent), mantissa = Number(coefficient);
  const scientificPlaces = Math.max(0, Math.floor((width - measure(shapeDigits(sign + tail, numeralDigits))) / digitWidth));
  const maxPlaces = forceScientific ? generalScientificPlaces : precision - 1;
  for (let places = Math.min(maxPlaces, scientificPlaces); magnitude && places >= fixedDigits; places--) {
    const digits = roundedDecimal(mantissa, places);
    const candidate = shapeDigits(sign + (digits === '10' ? '1' + suffix(exponent + 1) : digits.replace('.', separator) + tail), numeralDigits);
    if (measure(candidate) <= width) return candidate;
  }
  return fixed || '#'.repeat(Math.max(1, Math.floor(width / (measure('#') || 1))));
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

function normalizeTextFormat(code: string, locale: string, profile: TextFormatLocale | undefined,
  separators: ReturnType<typeof numberSeparators>): string {
  const group = separators?.group;
  const key = `${locale}\0${separators?.decimal ?? ''}\0${group ?? ''}\0${code}`;
  const cached = normalizedTextMasks.get(key);
  if (cached !== undefined) return cached;
  const groupIsSpace = group === '\u00a0' || group === '\u202f' || group === ' ';
  const normalized = formatSections(code, profile ? textFormatTokens : dbDateTokens).map(section => {
    const directive = section.find(token => token.startsWith('[$') && numberFormatLocale(token));
    if (!profile) {
      const format = section.join('');
      return !directive && section.some(token => calendarName.test(token)) ? `[$-${locale}]${format}` : format;
    }
    const savedLocale = directive ? numberFormatLocale(directive) : undefined;
    const era = savedLocale && numberFormatEra(savedLocale.locale, savedLocale.calendar);
    const turkish = /^tr(?:-|$)/i.test(locale) && (!savedLocale?.locale || /^tr(?:-|$)/i.test(savedLocale.locale));
    const hungarianDate = profile.month === 'h' && (/^hu(?:-|$)/i.test(savedLocale?.locale ?? '') ||
      section.some(token => /^(?:n{1,4}|éé(?:éé)?|h{3,5})$/i.test(token)));
    const tokens = section.map((token, index) => {
      const lower = token.toLowerCase();
      if (lower === profile.general) return 'General';
      if (textCurrency.test(token)) return `"${token}"`;
      if (separators?.decimal === ',' && token.includes(',')) {
        const canonical = token.replace(',', '.');
        if (extendedFormatCondition.test(canonical)) return canonical;
      }
      if (era && eraField.test(lower)) return token;
      if (turkish) {
        const clock = turkishTextClock(section, index, lower);
        if (clock) return clock;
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
      if (lower === profile.shortDayPeriod) return 'A/P';
      if (profile.colors && token[0] === '[' && token.endsWith(']')) {
        const color = namedColors[profile.colors.indexOf(lower.slice(1, -1))];
        if (color) return `[${color}]`;
      }
      if (token.length <= 4 && lower === profile.day.repeat(token.length)) return 'd'.repeat(token.length);
      if ((token.length === 2 || token.length === 4) && lower === profile.year.repeat(token.length)) return 'y'.repeat(token.length);
      if (profile.month && token.length <= 5 && lower === profile.month.repeat(token.length)) {
        // Hungarian H is also the canonical hour token. Use the surrounding date or clock fields to disambiguate.
        const separator = section[index + 1] ?? '', next = section[index + 2] ?? '';
        const hour = profile.month === 'h' && token.length <= 2 && (!hungarianDate ||
          (separator === ':' && /^[ms]{1,2}$/i.test(next)) || isDayPeriod(separator) || isDayPeriod(next));
        if (!hour) return 'm'.repeat(token.length);
      }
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

function isDayPeriod(token: string): boolean {
  return /^(?:am\/pm|a\/p|de\.\/du\.)$/i.test(token);
}

function turkishTextClock(tokens: readonly string[], index: number, field: string): string | undefined {
  const previous = tokens[index - 1] === ':' ? tokens[index - 2] ?? '' : '';
  const next = tokens[index + 1] === ':' ? tokens[index + 2] ?? '' : '';
  const elapsed = field.startsWith('[') && field.endsWith(']');
  const token = elapsed ? field.slice(1, -1) : field;
  // Turkish S denotes hours, and D denotes minutes in a clock. S after the minutes is seconds.
  if (/^d{1,2}$/.test(token) && (elapsed || /^\[?s{1,2}\]?$/i.test(previous) || /^s{1,2}$/i.test(next))) {
    const minutes = 'm'.repeat(token.length);
    return elapsed ? `[${minutes}]` : minutes;
  }
  const separator = tokens[index + 1] ?? '';
  if (/^s{1,2}$/.test(token) && !/^\[?[mdh]{1,2}\]?$/i.test(previous) &&
    (/^[dm]{1,2}$/i.test(next) || isDayPeriod(separator) || isDayPeriod(tokens[index + 2] ?? '') ||
      (elapsed && !separator))) {
    const hours = 'h'.repeat(token.length);
    return elapsed ? `[${hours}]` : hours;
  }
}

export function formatFormulaText(value: string | number, code: string, date1904 = false): string | undefined {
  const text = formatWorkbookValue(value, code, date1904, undefined, undefined, globalThis.navigator?.language)?.text;
  if (typeof value === 'number' && text?.includes(textFractionMarker) && !code.includes(textFractionMarker)) {
    return text.replace(/\.(.{1,3})\u0007/gu, ',$1');
  }
  return text;
}

export function formatFormulaGeneral(value: number, invariant: boolean): string {
  if (!Number.isFinite(value)) return '#NUM!';
  const general = SSF.format('General', value);
  const decimal = invariant ? undefined : numberSeparators()?.decimal;
  return decimal ? general.replace('.', decimal) : general;
}

function fixedFormulaParts(value: number, places: number) {
  // Excel formats at most 15 significant digits. Keep the shift in decimal
  // digits so tiny values and decimal half ties survive the second rounding.
  const [mantissa, exponent] = Math.abs(value).toExponential(14).split('e');
  const digits = mantissa.replace('.', '');
  const kept = Number(exponent) + places + 1;
  const scaled = !value || kept < 0 ? '0' : kept >= digits.length ? digits.padEnd(kept, '0')
    : String(Number(digits.slice(0, kept)) + Number(digits[kept] >= '5'));
  const fractionLength = Math.max(0, places);
  const fixed = places < 0 && scaled !== '0' ? scaled + '0'.repeat(-places) : scaled.padStart(fractionLength + 1, '0');
  const split = fixed.length - fractionLength;
  return { whole: fixed.slice(0, split), fraction: fixed.slice(split), negative: value < 0 && scaled !== '0' };
}

export function formatFormulaFixed(value: number, places: number, grouping: boolean): string {
  const { whole, fraction, negative } = fixedFormulaParts(value, places);
  const { decimal = '.', group = ',' } = numberSeparators() ?? {};
  const integer = grouping ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, () => group) : whole;
  return (negative ? '-' : '') + integer + (fraction ? decimal + fraction : '');
}

let formulaCurrency: { locale: string; formatter: Intl.NumberFormat; digits: string[] } | undefined;

export function formatFormulaDollar(value: number, places: number): string {
  const locale = globalThis.navigator?.language ?? 'en-US';
  if (formulaCurrency?.locale !== locale) {
    let language = locale, currency: string;
    try { currency = currencyForLocale(locale); }
    catch { language = 'en-US'; currency = 'USD'; }
    const formatter = new Intl.NumberFormat(language, { style: 'currency', currency,
      currencyDisplay: 'narrowSymbol', minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const digits = Array.from(new Intl.NumberFormat(language, { useGrouping: false }).format(9876543210)).reverse();
    formulaCurrency = { locale, formatter, digits };
  }

  const { formatter, digits } = formulaCurrency;
  const { whole, fraction, negative } = fixedFormulaParts(value, places);
  // Give Intl the integral digits for the currency pattern. Substitute the
  // exact decimal fraction to retain Excel precision and widths above Intl's limit.
  const formatted = formatter.formatToParts(BigInt(whole)).map(({ type, value }) => {
    if (type === 'decimal' && !fraction) return '';
    if (type === 'fraction') return fraction.replace(/\d/g, digit => digits[Number(digit)]);
    return value;
  }).join('');
  return negative ? `(${formatted})` : formatted;
}

const thaiDigits = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const thaiPlaces = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];

function thaiNumber(digits: string): string {
  let result = '';
  const last = digits.length - 1;
  for (let index = 0; index <= last; index++) {
    const digit = Number(digits[index]), place = (last - index) % 6;
    if (digit) {
      const word = place === 1 && digit < 3 ? digit === 1 ? '' : 'ยี่'
        : place === 0 && digit === 1 && result ? 'เอ็ด' : thaiDigits[digit];
      result += word + thaiPlaces[place];
    }
    if (place === 0 && index < last) result += 'ล้าน';
  }
  return result || thaiDigits[0];
}

export function formatFormulaBaht(value: number): string {
  const { whole, fraction, negative } = fixedFormulaParts(value, 2);
  const integral = fraction === '00';
  const baht = whole !== '0' || integral ? thaiNumber(whole) + 'บาท' : '';
  return (negative ? 'ลบ' : '') + baht + (integral ? 'ถ้วน' : thaiNumber(fraction) + 'สตางค์');
}

export function formatWorkbookValue(value: string | number, code: string | number, date1904 = false,
  palette?: ParsedSheet['numberFormatPalette'], cellFallback?: string, textLocale?: string): FormattedCellValue | undefined {
  if ((typeof code === 'string' && code.length > 255) || (typeof value === 'number' && !Number.isFinite(value))) return undefined;
  try {
    // Excel localizes built-in 14. A workbook's explicit date masks keep their authored tokens.
    if (code === 14 && typeof value === 'number' && isExcelDateSerial(value, date1904)) {
      return { text: formatSystemDateTime('shortDate', value, date1904) };
    }
    const separators = typeof value === 'number' ? numberSeparators() : undefined;
    const profile = textLocale ? textFormatLocales.get(textLocale.split('-')[0].toLowerCase()) : undefined;
    if (typeof code === 'string' && /m{6}|d{5}/i.test(code)) {
      code = code.replace(formatTokens, token => {
        if (/^m{6,}$/i.test(token)) return 'mmmm';
        if (/^d{5,}$/i.test(token)) return 'dddd';
        return token;
      });
    }
    if (textLocale && code && typeof code === 'string' && (profile || /m{3}|d{3}/i.test(code))) {
      code = normalizeTextFormat(code, textLocale, profile, separators);
    }
    const thai = typeof code === 'number' && /^th(?:-|$)/i.test(globalThis.navigator?.language ?? '') ? thaiBuiltins[code] : undefined;
    const resolved = typeof code === 'number'
      ? thai ?? eastAsianBuiltinFormat(code) ?? SSF.get_table()[code] ?? (code >= 76 ? builtinDateAlias(code) : undefined)
        ?? accountingFormats[code - 41] ?? code : code;
    let saved = typeof resolved === 'string' ? normalizeThaiFormat(resolved) : resolved;
    if (typeof saved === 'string' && genericCurrencyDirective.test(saved)) {
      saved = saved.replace(formatTokens, token => {
        const match = genericCurrencyDirective.exec(token);
        if (match?.[0] !== token) return token;
        const symbol = match[1] || (match[2].toLowerCase() === 'euro' ? '€' : '₿');
        return `[$${symbol}]${match[3] ? `[$-und${match[3]}]` : ''}`;
      });
    }
    const mask = typeof saved === 'string' && sectionLiteral.test(saved) && !sectionLiteralMarkers.test(saved)
      && !(typeof value === 'string' && sectionLiteralMarkers.test(value)) ? protectSectionLiterals(saved) : saved;
    const conditionalMask = typeof mask === 'string' && typeof value === 'number' && /\[[<>=]/.test(mask)
      ? prepareConditionalMask(mask, value, cellFallback !== undefined) : mask;
    if (conditionalMask === undefined) return numberOverflow();
    const regional = separators && typeof conditionalMask === 'string' && typeof value === 'number'
      ? regionalNumericMask(conditionalMask, value) : undefined;
    let original = regional ?? conditionalMask;
    let minus = false;
    if (typeof value === 'number' && value < 0) {
      const dateMask = typeof original === 'number' ? builtinDateAlias(original) : original;
      if (dateMask) {
        const sections = formatSections(dateMask);
        const tokens = sections[sections.length === 1 ? 0 : activeSection(sections, value)];
        const system = tokens?.find(token => systemDateTimeDirective.exec(token)?.[0] === token);
        if (tokens && (system || isDateMask(tokens))) {
          if (!date1904) return cellFallback === undefined ? undefined : numberOverflow();
          if (system ? /f400|systime/i.test(system) : isClockMask(tokens)) {
            // Select on the signed value, then format the magnitude within that section.
            minus = sections.length === 1 || (sections.length === 2 && hasTextPlaceholder(sections[1]));
            original = tokens.filter(token => !formatCondition.test(token)).join('');
            value = -value;
          }
        }
      }
    }
    // SSF checks a leading General before choosing a section.
    if (typeof original === 'string' && /^general;/i.test(original)) original = '""' + original;
    if (typeof original === 'string' && /h{3}|s{3}/i.test(original)) {
      // Excel treats longer hour and second fields as their two-digit forms.
      original = original.replace(dbDateTokens, token => /^(?:h{3,}|s{3,})$/i.test(token) ? token.slice(0, 2) : token);
    }
    const viewerDateLocale = !textLocale && typeof original === 'string' && /m{3}|d{3}/i.test(original)
      ? globalThis.navigator?.language : undefined;
    const locale = typeof original === 'string' && (viewerDateLocale || original.includes('[$') || /b2/i.test(original))
      ? activeLocale(original, value, viewerDateLocale) : undefined;
    const extendedDb = locale && locale.numeral >= 0x1b && locale.numeral <= 0x27;
    const dbNumber = typeof original === 'string' && typeof value === 'number' && (extendedDb || dbNumberDirective.test(original))
      ? prepareDbNumberFormat(original, value, extendedDb ? locale?.numeral : undefined) : undefined;
    const nativeDigits = typeof value === 'number' && !dbNumber && locale ? decimalNumerals.get(locale.numeral) : undefined;
    const prepared = dbNumber?.code ?? (nativeDigits && typeof original === 'string'
      ? original.replace(formatTokens, protectFormatDigits) : original);
    const digits = dbNumber?.digits ?? nativeDigits;
    const layout = typeof prepared === 'string' && (/[_*?]/.test(prepared) || scientificFormat.test(prepared)
      || (typeof value === 'number' && wrappedDecimal.test(prepared) && nearDecimalMidpoint(prepared, value))
      || spacedPercent.test(prepared) || fractionFormat.test(prepared))
      ? prepareNumberLayout(prepared, value, digits) : undefined;
    const source = layout?.code ?? prepared;
    const selection = typeof source === 'string' && (formatColor.test(source) || systemDateTimeDirective.test(source))
      ? selectNumberFormat(source, value, palette) : undefined;
    const selected = selection?.code ?? source;
    const carry = typeof value === 'number' && typeof selected === 'string' && !selection?.systemFormat
      ? prepareClockCarry(selected, value, date1904) : undefined;
    const displayValue = carry?.value ?? value;
    const displayMask = carry?.code ?? selected;
    const dbDate = dbNumber?.date && carry ? { ...dbNumber.date, section: 0 } : dbNumber?.date;
    const format = typeof displayMask === 'string' && !dbDate ? normalizeFormatLiterals(displayMask, value, date1904) : displayMask;
    let text: string, questionNumber = layout?.questionNumber;
    if (typeof value === 'number' && selection?.systemFormat) {
      if (isExcelDateSerial(value, date1904)) text = formatSystemDateTime(selection.systemFormat, value, date1904);
      else if (cellFallback !== undefined) text = cellFallback;
      else return undefined;
    } else if (typeof displayValue === 'number' && typeof format === 'string' && (dbDate || locale?.date
      || (/m{3}/i.test(format) && /[hs]/i.test(format)))) {
      text = formatLocalizedDate(format, displayValue, date1904, dbDate, viewerDateLocale);
    } else {
      const numericFormat = typeof format === 'string' && format.includes('[$-') ? format.replace(formatTokens, token =>
        token.startsWith('[$-') && numberFormatLocale(token) ? '' : token) : format;
      const number = typeof value === 'number' && typeof numericFormat === 'string' ? formatDecimal(numericFormat, value, layout?.pad) : undefined;
      text = number?.text ?? SSF.format(numericFormat, displayValue, { date1904 });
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
    if (minus && text) text = '-' + text;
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

function nearDecimalMidpoint(code: string, value: number): boolean {
  // Keep literal and section parsing on the existing path for ordinary values.
  let scales = decimalScales.get(code);
  if (!scales) {
    scales = Array.from(code.matchAll(/\.([#0?]+)(,*)(%?)|[#0]%/g), ([, digits, commas, percent]) =>
      10 ** (digits ? digits.length - (commas?.length ?? 0) * 3 + (percent ? 2 : 0) : 2));
    if (decimalScales.size >= MAX_CACHED_NUMBER_FORMATS) decimalScales.delete(decimalScales.keys().next().value!);
    decimalScales.set(code, scales);
  }
  for (const scale of scales) {
    const magnitude = Math.abs(value * scale);
    if (magnitude < 2 ** 51 && Math.abs(magnitude % 1 - 0.5) <= magnitude * 2 * Number.EPSILON) return true;
  }
  return false;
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
  if (typeof value === 'number' && (decimalPlaces.test(code) || code.includes('?') || scientificFormat.test(code) || spacedPercent.test(code) || fractionFormat.test(code))) {
    const sections = formatSections(code);
    const index = sections.length <= 4 ? activeSection(sections, value) : -1;
    const tokens = sections[index];
    const first = tokens?.findIndex(token => /^[#0?.]$/.test(token)) ?? -1;
    if (tokens && first >= 0 && !tokens.slice(0, first).includes('%')) {
      const fraction = tokens.includes('/');
      let end = first + 1;
      while (end < tokens.length && (/^(?:[#0-9?., /%\u00a0\u202f]|[Ee][+-])$/.test(tokens[end])
        || (fraction && /^["\\][\s\S]+$/.test(tokens[end])))) end++;
      while (end > first && (fraction ? /^[ "\\\u00a0\u202f]/.test(tokens[end - 1]) : /^[ \u00a0\u202f]$/.test(tokens[end - 1]))) end--;
      const mask = tokens.slice(first, end).join('');
      const scientific = scientificFormat.test(mask);
      const decimal = decimalPlaces.test(mask) && !tokens.slice(end).includes('%');
      if ((decimal || tokens.includes('?') || scientific || fraction || spacedPercent.test(mask)) && !isDateMask(tokens) &&
        !tokens.slice(end).some(token => /^[#0?]$/.test(token))) {
        const number = formatLayoutNumber(mask, Math.abs(value), pad);
        if (number) {
          questionNumber = tokens.slice(first, end).includes('?');
          const part = tokens.slice();
          part.splice(first, end - first, `"${number.text.replace(/[;"\\]/g, character => `"\\${character}"`)}"`);
          const count = sections.length < 4 && hasTextPlaceholder(sections.at(-1)!) ? sections.length - 1 : sections.length;
          if (number.nonzero && value < 0 && count === 1) part.unshift('"-"');
          code = sections.map((section, at) => (at === index ? part : section).join('')).join(';');
        }
      }
    }
  }
  return { code, controls, questionNumber, pad };
}

function formatDecimal(code: string, value: number, pad?: (glyph: string) => string): { text: string; questionNumber?: boolean } | undefined {
  const match = /^(\$?)([#0]+(?:,[#0]+)*)(?:\.([#0]+))?(%?)$/.exec(code);
  if (!match) return formatCompoundDecimal(code, value, pad);
  const [, prefix, integerMask, fraction = '', percent] = match;
  if (!fraction && !percent) return undefined;
  const useGrouping = integerMask.includes(',');
  const integer = integerMask.replace(/,/g, ''), firstZero = integer.indexOf('0');
  const minimumIntegerDigits = firstZero < 0 ? 0 : integer.length - firstZero;
  if (minimumIntegerDigits > 21 || fraction.length > 20) return undefined;
  const integerDigits = Math.max(1, minimumIntegerDigits);
  const minimumFractionDigits = fraction.lastIndexOf('0') + 1, maximumFractionDigits = fraction.length;
  const key = `${useGrouping}/${integerDigits}/${minimumFractionDigits}/${maximumFractionDigits}${percent}`;
  let formatter = decimalFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', { useGrouping, minimumIntegerDigits: integerDigits, minimumFractionDigits, maximumFractionDigits,
      style: percent ? 'percent' : 'decimal' });
    if (decimalFormatters.size >= MAX_CACHED_NUMBER_FORMATS) {
      decimalFormatters.delete(decimalFormatters.keys().next().value!);
    }
    decimalFormatters.set(key, formatter);
  }
  const formatted = formatter.format(Math.abs(value));
  const unsigned = percent ? formatted.slice(0, -1) : formatted;
  const [whole, decimals = ''] = unsigned.split('.');
  const nonzero = /[1-9]/.test(unsigned);
  if (value < 0 && !nonzero && !percent && minimumIntegerDigits <= 1 && !fraction.includes('#')
    && /^[#0]{1,3}(?:,[#0]{3})+$/.test(integerMask)) return undefined;
  const sign = value < 0 && nonzero ? '-' : '';
  return { text: sign + prefix + (whole === '0' && !minimumIntegerDigits ? '' : whole) + (fraction ? '.' + decimals : '') + percent };
}

function decimalSlot(token: string | undefined): boolean { return token === '#' || token === '0' || token === '?'; }

function findExponent(tokens: readonly string[]): number {
  const index = tokens.findIndex((token, at) => exponentMarker.test(token) && decimalSlot(tokens[at + 1]));
  return index > 0 && tokens.slice(0, index).some(decimalSlot) ? index : -1;
}

function isDateMask(tokens: readonly string[]): boolean {
  const exponent = findExponent(tokens);
  // SSF reads an exponent as an era field after an interleaved literal or a question mark.
  return SSF.is_date(exponent < 0 ? tokens.join('') : tokens.slice(0, exponent).join('') + tokens.slice(exponent + 1).join(''));
}

function builtinDateAlias(id: number): string | undefined {
  // SSF resolves these built-in aliases internally.
  if ((id >= 27 && id <= 31) || (id >= 50 && id <= 58) || id === 71) return 'm/d/yy';
  if (id >= 72 && id <= 81) return SSF.get_table()[id - (id <= 75 ? 58 : id <= 78 ? 56 : 34)];
}

function isClockMask(tokens: readonly string[]): boolean {
  const fields = tokens.filter(token => /^(?:[dygehs]|d+|m+|b[12]|\[[hms]{1,2}\]|am\/pm)$/i.test(token));
  return !fields.some((field, index) => /^(?:[dyge]|b[12])/i.test(field)
    || (/^m/i.test(field) && (field.length > 2 || (!/^(?:h|\[h)/i.test(fields[index - 1] ?? '')
      && !/^s/i.test(fields[index + 1] ?? '')))));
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
  if (!/[#0?]/.test(code) || !/[1-9]|[#0?.][^#0?.,][\s\S]*[#0?]|\.[\s\S]*\.|%(?:[^;]*[#0?]|[\s\S]*%)/.test(code)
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
  if (!internalLiteral && !tokens.slice(0, start).includes('%') && !tokens.slice(point + 1).includes('.') && tokens.filter(token => token === '%').length < 2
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

function prepareClockCarry(code: string, value: number, date1904: boolean): { code: string; value: number } | undefined {
  if (!/[hs]/i.test(code) || !isExcelDateSerial(value, date1904)) return;
  const secondsPerDay = dayMilliseconds / 1000, minutesPerDay = secondsPerDay / 60;
  const minute = Math.round(value * minutesPerDay);
  const rounded = minute / minutesPerDay;
  if (rounded <= value || (rounded - value) * secondsPerDay > 1) return;
  const sections = formatSections(code, dbDateTokens);
  if (sections.length > 4) return;
  const tokens = sections[sections.length === 1 ? 0 : activeSection(sections, value)];
  if (!tokens?.some(token => clockField.test(token)) || tokens.some(token => /^\[[hms]{1,2}\]/i.test(token))) return;
  let places = 0;
  for (const token of tokens) {
    if (/^\.0{1,3}$/.test(token)) places = Math.max(places, token.length - 1);
  }
  const scale = 10 ** places;
  if (Math.round(value * secondsPerDay * scale) !== minute * 60 * scale) return;
  // Pick the section on the original serial, then give every display field the carried time.
  const active = tokens.filter(token => !formatCondition.test(token)).join('');
  if (isExcelDateSerial(rounded, date1904)) return { code: active, value: rounded };
  if (isClockMask(formatSections(active)[0])) return { code: active, value: 0 };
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

function formatSections(code: string, tokenizer = formatTokens): FormatSections {
  let cache = sectionCaches.get(tokenizer);
  if (!cache) sectionCaches.set(tokenizer, cache = new Map());
  const cached = cache.get(code);
  if (cached) return cached;
  const sections: string[][] = [[]];
  for (const token of code.match(tokenizer)!) {
    if (token === ';') sections.push([]);
    else sections[sections.length - 1].push(token);
  }
  if (code.length <= 255) {
    if (cache.size >= MAX_CACHED_NUMBER_FORMATS) cache.delete(cache.keys().next().value!);
    cache.set(code, sections);
  }
  return sections;
}

function hasTextPlaceholder(tokens: readonly string[]): boolean { return tokens.includes('@'); }

function prepareConditionalMask(code: string, value: number, showOverflow: boolean): string | undefined {
  const sections = formatSections(code);
  if (sections.length > 4) return code;
  const count = sections.length - Number(sections.length === 4 || hasTextPlaceholder(sections.at(-1)!));
  if (!count) return code;
  let eligible = false, adjusted: (readonly string[])[] | undefined;
  for (let section = 0; section < count; section++) {
    const tokens = sections[section];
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
        const part = tokens.slice();
        part[index] = matches === (value >= 0) ? '[>=0]' : '[<0]';
        (adjusted ??= sections.slice())[section] = part;
      }
      break;
    }
    eligible ||= matches !== false;
  }
  if (!eligible && showOverflow) return undefined;
  return adjusted ? adjusted.map(tokens => tokens.join('')).join(';') : code;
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

function activeSection(sections: FormatSections, value: string | number): number {
  let probe = sectionProbes.get(sections);
  if (probe === undefined) {
    probe = sections.map((tokens, index) => `${tokens.filter(token => formatCondition.test(token)).join('')}`
      + `"${index}${hasTextPlaceholder(tokens) ? '@' : ''}"`).join(';');
    sectionProbes.set(sections, probe);
  }
  return Number(SSF.format(probe, typeof value === 'string' ? 'text' : value)[0]);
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
  const profile = dbNumberProfile(locale, kind, directive ? undefined : numeral);
  if (isDateMask(tokens)) {
    if (!locale || !profile || (!/^ja(?:-|$)/i.test(locale) && tokens.some(token => /^[ge]$/i.test(token)))) return undefined;
    return { code, date: { section: index, locale, kind, profile } };
  }
  const numericSections = sections.length - Number(sections.length < 4 && hasTextPlaceholder(sections.at(-1)!));
  const adjusted = sections.slice();
  adjusted[index] = tokens.map(token => {
    // SSF inserts a dollar sign for a locale-only tag in a numeric format.
    if (token === localeTag && token.startsWith('[$-')) return '';
    if (!profile) return token;
    if (token === directive) return '';
    if (/^general$/i.test(token)) return `"${formatDbGeneral(numericSections > 1 ? Math.abs(value) : value, profile)}"`;
    return protectFormatDigits(token);
  });
  // SSF short-circuits on a leading General before selecting a section.
  if (/^general$/i.test(adjusted[0][0])) adjusted[0] = ['[DBNum0]', ...adjusted[0]];
  return { code: adjusted.map(section => section.join('')).join(';'), digits: profile?.digits };
}

function selectNumberFormat(code: string, value: string | number, palette?: ParsedSheet['numberFormatPalette']):
  { code: string; color?: string; systemFormat?: 'date' | 'time' } | undefined {
  const sections = formatSections(code);
  if (sections.length > 4) return undefined;
  const colors: (string | undefined)[] = [];
  const systemFormats: ('date' | 'time' | undefined)[] = [];
  const formatted: string[] = [];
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
    formatted.push(tokens.join('') + (color && tokens.length === conditions.length + 1 ? 'General' : ''));
  }
  if (!colors.some(Boolean) && !systemFormats.some(Boolean)) return undefined;
  // Let SSF select the section, while keeping the original numeric rendering intact.
  const index = activeSection(sections, value);
  return { code: formatted.join(';'), color: colors[index], systemFormat: systemFormats[index] };
}

function formatSystemDateTime(kind: 'date' | 'shortDate' | 'time', value: number, date1904: boolean): string {
  const locale = globalThis.navigator?.language;
  const key = `${locale}/${kind}`;
  let formatter = systemDateTimeFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale || undefined, {
      timeZone: 'UTC', calendar: 'gregory',
      dateStyle: kind === 'time' ? undefined : kind === 'shortDate' ? 'short' : 'full',
      timeStyle: kind === 'time' ? 'medium' : undefined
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
  const weekdayOffset = kind === 'date' ? excelWeekday(serial, date1904) - date.getUTCDay() : 0;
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
    ?? (calendar === 3 || calendar === 0x0e || calendar === 0x13 ? 'ja-JP'
      : calendar === 4 ? 'zh-TW' : calendar === 5 ? 'ko-KR' : calendar === 7 ? 'th-TH' : undefined);
  return { locale, calendar, numeral, gannen: /^ja(?:-|$).*?-x-gannen(?:-|$)/i.test(locale ?? '') };
}

function normalizeThaiFormat(code: string): string {
  if (!/[วดปชนท]|(?:^|[;\]])t/i.test(code)) return code;
  const cached = thaiMasks.get(code);
  if (cached !== undefined) return cached;

  const normalized = formatSections(code, thaiFormatTokens).map(tokens => {
    let localDate = false, localYear = false;
    const fields = tokens.map(token => {
      const elapsed = token.startsWith('[') && token.endsWith(']');
      const text = elapsed ? token.slice(1, -1) : token;
      const field = thaiFields[text[0]], length = text.length;
      if (!field || text !== text[0].repeat(length) || length > field[1]
        || (elapsed && !'ชนท'.includes(text[0]))) return token;
      localDate = true;
      localYear ||= field[0] === 'y';
      const translated = field[0].repeat(length);
      return elapsed ? `[${translated}]` : translated;
    });
    const first = fields.findIndex(token => !token.startsWith('[$') && !extendedFormatCondition.test(token)
      && formatColor.exec(token)?.[0] !== token);
    const native = /^t$/i.test(fields[first] ?? '') && (fields.some(token => decimalSlot(token) || /^general$/i.test(token))
      || isDateMask(fields.slice(first + 1)));
    if (!native && !localDate) return tokens.join('');
    const tagIndex = fields.findIndex(token => numberFormatLocale(token));
    const tag = fields[tagIndex], setting = tag ? numberFormatLocale(tag) : undefined;
    const calendar = setting?.calendar || (localYear ? 7 : 0);
    const numeral = setting?.numeral || (native ? thaiNumeral : 0);
    const extensions = (numeral << 8 | calendar).toString(16);
    const prefix = tag?.match(/^\[\$[^-\]]*/)?.[0] ?? '[$';
    const directive = `${prefix}-${setting?.locale ?? 'th-TH'},${extensions}]`;
    if (tagIndex >= 0) fields[tagIndex] = directive;
    if (native) fields.splice(first, 1);
    if (tagIndex < 0) fields.unshift(directive);
    return fields.join('');
  }).join(';');
  if (thaiMasks.size >= MAX_CACHED_NUMBER_FORMATS) thaiMasks.delete(thaiMasks.keys().next().value!);
  thaiMasks.set(code, normalized);
  return normalized;
}

function activeLocale(code: string, value: string | number, viewerDateLocale?: string): (LocaleFormat & { date: boolean }) | undefined {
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
  if (viewerDateLocale && tokens.some(token => calendarName.test(token))) {
    return { locale: viewerDateLocale, calendar: 0, numeral: 0, gannen: false, date: true };
  }
}

function numberFormatEra(locale?: string, calendar?: number): 'japanese' | 'roc' | undefined {
  if (calendar === 3 || (!calendar && /^ja(?:-|$)/i.test(locale ?? ''))) return 'japanese';
  if (calendar === 4 || (!calendar && /^zh-(?:hant-)?tw(?:-|$)/i.test(locale ?? ''))) return 'roc';
}

function formatLocalizedDate(code: string, value: number, date1904: boolean, dbDate?: DbDateFormat, viewerDateLocale?: string): string {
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
    const nameLocale = locale ?? (directive ? undefined : viewerDateLocale);
    const monthWithClock = tokens.some(token => monthName.test(token)) && tokens.some(token => clockField.test(token));
    if (!nameLocale && !monthWithClock) return tokens.join('');
    const eraCalendar = numberFormatEra(locale, calendar);
    const yearOffset = calendar === 7 ? 543 : calendar === 5 ? 2333 : undefined;
    let previous = '';
    return tokens.map((token, at) => {
      if (token === directive && token.startsWith('[$-')) return '';
      if (legacyHijri && /^b2$/i.test(token)) return '';
      const monthFromSerial = monthWithClock && monthName.test(token);
      const name = locale ? dateName.test(token) : Boolean(nameLocale && calendarName.test(token));
      if (!locale && !name && !monthFromSerial) return token;
      const japaneseYear = calendar === 3 && /^y{1,4}$/i.test(token);
      const era = eraCalendar && (japaneseYear || eraField.test(token)) ? eraCalendar : undefined;
      const offsetYear = yearOffset && /^y{1,4}$/i.test(token) ? yearOffset : undefined;
      const numericField = dateField.test(token);
      const numeric = native && (era || numericField);
      const field = token.toLowerCase();
      const minutes = (numeric || convertedCalendar) && /^m{1,2}$/.test(field) && (/^(?:h|\[h)/.test(previous)
        || /^s/i.test(tokens.slice(at + 1).find(part => dateField.test(part) || dateName.test(part)) ?? ''));
      const fieldCalendar = convertedCalendar && !minutes && /^(?:[yd]{1,4}|m{1,5})$/.test(field) ? convertedCalendar : undefined;
      if (numericField || name || era || /^(?:a\/p|上午\/下午)$/i.test(token)) previous = field;
      if (!numeric && !era && !offsetYear && !fieldCalendar && !name && !monthFromSerial) return token;
      // Keep the field so SSF still selects sections, resolves minutes and rounds time.
      const index = fields.length;
      fields.push({ locale: nameLocale, token: japaneseYear ? 'e' : field, era, gannen: regional?.gannen, yearOffset: offsetYear, monthFromSerial, native: numeric ? native : undefined,
        calendarUnit: Boolean(numeric && /^[mde]/.test(field) && !minutes), calendar: fieldCalendar });
      // SSF treats long month fields next to clock fields as minutes. A day field keeps their date boundary.
      return `"\u0000${index}:"${monthFromSerial ? 'd' : token}"\u0001"`;
    }).join('');
  }).join(';');
  const formatted = SSF.format(dbDate ? normalizeFormatLiterals(localized, value, date1904) : localized, value, { date1904 });
  if (!fields.length || !formatted.includes('\u0000')) return formatted;
  let calendarTimestamp: number | undefined, calendarParts: Intl.DateTimeFormatPart[] | undefined;
  let tableDate: ReturnType<typeof ummAlQuraDateParts> | ReturnType<typeof eastAsianLunarDateParts> | undefined;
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
      const calendar = field.calendar;
      const eastAsianLunar = calendar === 'chinese' || calendar === 'dangi';
      if (tableDate === undefined) {
        tableDate = calendar === 'islamic-umalqura' ? ummAlQuraDateParts(calendarTimestamp)
          : eastAsianLunar ? eastAsianLunarDateParts(calendarTimestamp, calendar) : null;
      }
      if (field.locale && monthName.test(field.token)) {
        // Use the middle of the table's month so ICU's different start day cannot select its neighbor.
        const sample = tableDate ? calendarTimestamp + (15 - tableDate.day) * dayMilliseconds : calendarTimestamp;
        const chineseSample = calendar === 'chinese' && tableDate && 'leap' in tableDate
          ? chineseLunarMonthSample(tableDate.month, tableDate.leap) : undefined;
        return localizedDateName(field.locale, field.token, date, fallback, chineseSample ?? sample, calendar);
      }
      if (!tableDate && !calendarParts) {
        const key = `${calendar}/numeric`;
        let formatter = dateNameFormatters.get(key);
        if (!formatter) {
          // Arabic's numeric Hebrew pattern emits civil month numbers, including both Adars.
          formatter = new Intl.DateTimeFormat(calendar === 'hebrew' ? 'ar-SA' : 'en-US', {
            calendar, numberingSystem: 'latn', timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric'
          });
          dateNameFormatters.set(key, formatter);
        }
        calendarParts = formatter.formatToParts(calendarTimestamp);
      }
      const kind = field.token[0] === 'y' ? 'year' : field.token[0] === 'm' ? 'month' : 'day';
      const partType: string = eastAsianLunar && kind === 'year' ? 'relatedYear' : kind;
      const raw = tableDate ? String(tableDate[kind]) : calendarParts?.find(item => item.type === partType)?.value;
      // The numeric month keeps its number in a leap month. Localized names retain the leap marker.
      const part = eastAsianLunar && kind === 'month' ? raw?.match(/^\d+/)?.[0] : raw;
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
  const part = token === 'am/pm' || token === 'a/p' ? 'dayPeriod' : token[0] === 'm' ? 'month' : 'weekday';
  if (part === 'dayPeriod') {
    const language = locale.split('-')[0].toLowerCase();
    if (language === 'el') {
      const initial = fallback.startsWith('P') ? 'Μ' : 'Π';
      return token === 'a/p' ? initial : initial + 'Μ';
    }
    if (token === 'a/p') return fallback;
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
