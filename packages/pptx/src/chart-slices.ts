export function chartSliceFractions(values: Array<number | null>): number[] {
  const magnitudes = values.map(value => value != null && Number.isFinite(value) ? Math.abs(value) : 0);
  const maximum = magnitudes.reduce((max, value) => Math.max(max, value), 0);
  if (maximum === 0) return magnitudes;
  // Normalize before summing so large, finite caches cannot overflow.
  const total = magnitudes.reduce((sum, value) => sum + value / maximum, 0);
  return magnitudes.map(value => value / maximum / total);
}

export function largestSlicePercent(fractions: readonly number[]): { index: number; fraction: number } {
  let index = 0;
  let sum = 0;
  fractions.forEach((fraction, at) => {
    if (fraction > fractions[index]) index = at;
    sum += Math.round(fraction * 100);
  });
  const largest = fractions[index] ?? 0;
  if (largest === 0) return { index, fraction: 0 };
  const whole = Math.round(largest * 100) + 100 - sum;
  return { index, fraction: whole >= 0 && whole <= 100 ? whole / 100 : largest };
}
