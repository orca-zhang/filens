import { describe, expect, it } from 'vitest';
import { chartSliceFractions, largestSlicePercent } from '../src/chart-slices';

describe('chart slices', () => {
  it('keeps an all-zero series at zero percent', () => {
    expect(largestSlicePercent(chartSliceFractions([0, 0, 0]))).toEqual({ index: 0, fraction: 0 });
    expect(largestSlicePercent([])).toEqual({ index: 0, fraction: 0 });
  });

  it('still absorbs rounding remainder into the largest slice', () => {
    expect(largestSlicePercent([1 / 3, 1 / 3, 1 / 3])).toEqual({ index: 0, fraction: 0.34 });
  });
});
