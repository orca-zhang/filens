import type { NumbersFormatting } from './decimal-format';
import { readField } from './helpers';
import { resolveNumbersLocale } from './number-formats';

type Width = 'narrow' | 'short' | 'long';
const dayMilliseconds = 86_400_000;
const widths = { narrow: 'tiny', short: 'short', long: '' } as const;
const capitalize = (value: string) => value ? value[0].toUpperCase() + value.slice(1) : value;
// CLDR territories with a four-day minimum. Intl.Locale.getWeekInfo omits this field in current browsers.
const fourDayWeekRegions = new Set(('AD AN AT AX BE BG CH CZ DE DK EE ES FI FJ FO FR GB GF GG GI GP GR HU IE IM '
  + 'IS IT JE LI LT LU MC MQ NL NO PL PT RE RU SE SJ SK SM VA').split(' '));
// CLDR weekData first-day exceptions to the Monday default.
const saturdayWeekRegions = new Set('AF BH DJ DZ EG IQ IR JO KW LY OM QA SD SY'.split(' '));
const sundayWeekRegions = new Set(('AG AS BD BR BS BT BW BZ CA CO DM DO ET GT GU HK HN ID IL IN IS JM JP KE KH KR LA MH MM '
  + 'MO MT MX MZ NI NP PA PE PH PK PR PT PY SA SG SV TH TT TW UM US VE VI WS YE ZA ZW').split(' '));

export function createDateSymbols(formatting?: NumbersFormatting) {
  let locale: string | undefined;
  const getLocale = () => locale ??= resolveNumbersLocale(formatting?.locale);
  const symbols = formatting?.symbols;
  const dateFormats = new Map<string, Intl.DateTimeFormat>();
  const names = new Map<string, string>();
  let digitLabels: string[] | undefined;
  let weekRules: { firstDay: number; minimalDays: number } | undefined;
  const localPart = (date: Date, key: string, part: string, options: Intl.DateTimeFormatOptions) => {
    let formatter = dateFormats.get(key);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(getLocale(), { ...options, calendar: 'gregory', timeZone: 'UTC' });
      dateFormats.set(key, formatter);
    }
    return formatter.formatToParts(date).find(value => value.type === part)?.value;
  };

  const namedField = (date: Date, field: 'month' | 'weekday' | 'quarter', width: Width, standalone = false) => {
    const index = field === 'weekday' ? date.getUTCDay()
      : field === 'quarter' ? Math.floor(date.getUTCMonth() / 3) : date.getUTCMonth();
    const base = field + 's';
    const label = widths[width];
    const standaloneKey = standalone ? `standalone${capitalize(label)}${capitalize(base)}` : '';
    const formatKey = label ? label + capitalize(base) : base;
    const key = `${standaloneKey || formatKey}/${index}`;
    const cached = names.get(key);
    if (cached) return cached;
    const entries = standaloneKey && readField<unknown[]>(symbols, [standaloneKey]);
    const archived = (Array.isArray(entries) && entries[index]) || readField<unknown[]>(symbols, [formatKey])?.[index];
    const value = typeof archived === 'string' && archived ? archived : field === 'quarter' ? undefined
      : localPart(date, standaloneKey || formatKey, field, field === 'weekday' ? { weekday: width }
        : standalone ? { month: width } : { month: width, day: 'numeric' });
    if (value) names.set(key, value);
    return value;
  };

  const getWeekRules = () => {
    if (!weekRules) {
      const info = new Intl.Locale(getLocale()) as Intl.Locale & {
        getWeekInfo?: () => { firstDay: number; minimalDays: number };
        weekInfo?: { firstDay: number; minimalDays: number };
      };
      const runtime = info.getWeekInfo?.() ?? info.weekInfo;
      const region = info.maximize().region ?? '';
      const firstDay = sundayWeekRegions.has(region) ? 7 : saturdayWeekRegions.has(region) ? 6 : region === 'MV' ? 5 : 1;
      const minimalDays = fourDayWeekRegions.has(region) ? 4 : 1;
      weekRules = { firstDay: runtime?.firstDay ?? firstDay, minimalDays: runtime?.minimalDays ?? minimalDays };
    }
    return weekRules;
  };

  const weekStart = (year: number, month: number) => {
    const { firstDay, minimalDays } = getWeekRules();
    const first = new Date(0);
    first.setUTCFullYear(year, month, 1);
    const offset = (first.getUTCDay() - firstDay + 7) % 7;
    return first.getTime() + (7 - offset < minimalDays ? 7 - offset : -offset) * dayMilliseconds;
  };
  let weekYearRange: { year: number; start: number; end: number } | undefined;
  const yearOfWeek = (date: Date) => {
    const time = date.getTime();
    if (weekYearRange && time >= weekYearRange.start && time < weekYearRange.end) return weekYearRange;
    const year = date.getUTCFullYear(), start = weekStart(year, 0), end = weekStart(year + 1, 0);
    return weekYearRange = time < start ? { year: year - 1, start: weekStart(year - 1, 0), end: start }
      : time >= end ? { year: year + 1, start: end, end: weekStart(year + 2, 0) } : { year, start, end };
  };

  return {
    month: (date: Date, width: Width, standalone: boolean) => namedField(date, 'month', width, standalone),
    weekday: (date: Date, width: Width, standalone = false) => namedField(date, 'weekday', width, standalone),
    quarter: (date: Date, width: 'short' | 'long', standalone: boolean) => namedField(date, 'quarter', width, standalone),
    localWeekday: (date: Date) => (date.getUTCDay() - getWeekRules().firstDay + 7) % 7 + 1,
    weekYear: (date: Date) => yearOfWeek(date).year,
    era(date: Date, width: Width) {
      const index = Number(date.getUTCFullYear() > 0);
      const key = `era/${width}/${index}`;
      const cached = names.get(key);
      if (cached) return cached;
      const archived = width === 'narrow' ? undefined : readField<unknown[]>(symbols, [width === 'long' ? 'longEras' : 'eras'])?.[index];
      const era = typeof archived === 'string' && archived ? archived
        : localPart(date, `era/${width}`, 'era', { era: width }) ?? (index ? 'AD' : 'BC');
      names.set(key, era);
      return era;
    },
    period(date: Date) {
      const pm = date.getUTCHours() >= 12;
      const key = pm ? 'pmSymbol' : 'amSymbol';
      const cached = names.get(key);
      if (cached) return cached;
      const saved = readField<unknown>(symbols, [key]);
      const period = typeof saved === 'string' && saved ? saved :
        localPart(date, 'period', 'dayPeriod', { hour: 'numeric', hour12: true }) ?? (pm ? 'PM' : 'AM');
      names.set(key, period);
      return period;
    },
    digits(text: string) {
      if (!digitLabels) {
        const system = readField<unknown>(symbols, ['numberingSystem']);
        const numberingSystem = typeof system === 'string' && /^[a-z0-9]{3,8}$/i.test(system) ? system : undefined;
        const formatter = new Intl.NumberFormat(getLocale(), { useGrouping: false, numberingSystem });
        digitLabels = formatter.resolvedOptions().numberingSystem === 'latn' ? []
          : Array.from({ length: 10 }, (_, index) => formatter.format(index));
      }
      return digitLabels.length ? text.replace(/[0-9]/g, digit => digitLabels![Number(digit)]) : text;
    },
    week(date: Date, month: boolean) {
      const beginning = month ? weekStart(date.getUTCFullYear(), date.getUTCMonth()) : yearOfWeek(date).start;
      return Math.max(0, Math.floor((date.getTime() - beginning) / (7 * dayMilliseconds)) + 1);
    }
  };
}
