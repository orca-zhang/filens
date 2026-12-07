import type { ChartErrorBar } from '@filens/core/presentation-support';

export interface ChartErrorInterval {
  center: number;
  minus?: number;
  plus?: number;
}

export interface PreparedChartErrorBar {
  style: ChartErrorBar;
  interval: (index: number, value: number, plottedValue?: number, normalize?: (value: number) => number) => ChartErrorInterval | undefined;
}

export function prepareChartErrorBar(
  style: ChartErrorBar, count: number, valueAt: (index: number) => number | null
): PreparedChartErrorBar {
  let mean = 0;
  let statisticalError = 0;
  if (style.type === 'stdDev' || style.type === 'stdErr') {
    let size = 0;
    let squares = 0;
    for (let index = 0; index < count; index++) {
      const value = valueAt(index);
      if (value == null) continue;
      const delta = value - mean;
      mean += delta / ++size;
      squares += delta * (value - mean);
    }
    if (size > 1) {
      const deviation = Math.sqrt(squares / (size - 1));
      statisticalError = style.type === 'stdDev' ? deviation * style.value : deviation / Math.sqrt(size);
    }
  }
  return {
    style,
    interval(index, value, plottedValue = value, normalize = Number) {
      const error = style.type === 'percentage' ? Math.abs(value) * (style.value / 100)
        : style.type === 'fixedVal' ? style.value : statisticalError;
      const center = style.type === 'stdDev' ? normalize(mean) + (plottedValue - normalize(value)) : plottedValue;
      const minus = style.direction === 'plus' ? null : style.type === 'cust' ? style.minus[index] : error;
      const plus = style.direction === 'minus' ? null : style.type === 'cust' ? style.plus[index] : error;
      const endpoint = (amount: number | null | undefined, sign: number) => {
        if (amount == null || amount === 0) return undefined;
        const end = center + normalize(sign * amount);
        return Number.isFinite(end) && end !== center ? end : undefined;
      };
      const lower = endpoint(minus, -1), upper = endpoint(plus, 1);
      if (lower === undefined && upper === undefined) return undefined;
      return { center, minus: lower, plus: upper };
    }
  };
}
