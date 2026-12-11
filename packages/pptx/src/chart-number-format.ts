import { getSsf } from './lazy-ssf';
import type { ChartDataLabel } from '@filens/core/presentation-support';

export function formatXYLabelValue(value: number, label: ChartDataLabel, cachedFormat: string | undefined): string {
  const { formatCode, sourceLinked } = label;
  return formatChartDataValue(value, sourceLinked ? cachedFormat ?? formatCode : formatCode ?? cachedFormat);
}

export function formatChartDataValue(value: number, formatCode: string | undefined): string {
  if (!Number.isFinite(value)) return String(value);
  const scientific = /^0(?:\.(0{1,20}))?E([+-])(0{1,20})$/i.exec(formatCode ?? '');
  if (scientific) {
    const [mantissa, power] = value.toExponential(scientific[1]?.length ?? 0).split('e');
    const exponent = Number(power);
    const sign = exponent < 0 ? '-' : scientific[2] === '+' ? '+' : '';
    return `${mantissa}E${sign}${String(Math.abs(exponent)).padStart(scientific[3].length, '0')}`;
  }
  const format = /^([#,0]+)(?:\.([0#]+))?(%)?$/.exec(formatCode ?? '');
  if (!format) {
    if (formatCode && formatCode !== 'General' && formatCode.length <= 255) {
      const ssf = getSsf();
      if (ssf) {
        try {
          return ssf.format(formatCode, value).trim();
        } catch {
          // An invalid format leaves the cached value visible.
        }
      }
    }
    return String(value);
  }
  const decimals = format[2] ?? '';
  const formatted = (format[3] ? value * 100 : value).toLocaleString('en-US', {
    useGrouping: format[1].includes(','),
    minimumFractionDigits: Math.min(decimals.replace(/#/g, '').length, 20),
    maximumFractionDigits: Math.min(decimals.length, 20)
  });
  return formatted + (format[3] ?? '');
}

export function formatChartPercent(fraction: number, formatCode: string | undefined, wholePercent = fraction): string {
  const format = formatCode?.includes('%') ? formatCode : '0%';
  return formatChartDataValue(format === '0%' ? wholePercent : fraction, format);
}
