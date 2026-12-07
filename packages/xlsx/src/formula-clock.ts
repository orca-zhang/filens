import type { ParsedSheet } from './types';
import type { RankSample } from './formula-reader';
import type { Observation } from './formula-forecast';
import { withFormulaRegexCache } from './formula-regex';

export interface FormulaClock {
  time?: number;
  reads: number;
  rankSamples?: {
    sheets: Map<ParsedSheet, Map<string, { sample: RankSample; volatile: boolean }>>;
    ranges: number;
    storedValues: number;
  };
  forecastHistories?: {
    sheets: Map<ParsedSheet, Map<string, { observations: Observation[]; volatile: boolean }>>;
    ranges: number;
    points: number;
  };
}

const clocks = new WeakMap<ParsedSheet, FormulaClock>();

export function shareFormulaClock(sheets: readonly ParsedSheet[]): void {
  const clock: FormulaClock = { reads: 0 };
  for (const sheet of sheets) clocks.set(sheet, clock);
}

export function formulaClock(sheet: ParsedSheet): FormulaClock {
  let clock = clocks.get(sheet);
  if (!clock) clocks.set(sheet, clock = { reads: 0 });
  return clock;
}

export function withFormulaTime<T>(sheet: ParsedSheet, run: () => T): T {
  const clock = formulaClock(sheet);
  if (clock.rankSamples) return run();
  // The preview can pin the formula time across several render windows.
  const pinned = clock.time !== undefined;
  if (!pinned) clock.time = Date.now();
  clock.rankSamples = { sheets: new Map(), ranges: 0, storedValues: 0 };
  clock.forecastHistories = { sheets: new Map(), ranges: 0, points: 0 };
  try { return withFormulaRegexCache(run); }
  finally {
    if (!pinned) clock.time = undefined;
    clock.rankSamples = undefined;
    clock.forecastHistories = undefined;
  }
}

/** A cached range or threshold only expires if its evaluation read the clock. */
export function memoizeWithFormulaTime<T>(sheet: ParsedSheet, calculate: () => T): () => T {
  let cached: { value: T; time?: number } | undefined;
  return () => {
    if (cached && cached.time === undefined) return cached.value;
    return withFormulaTime(sheet, () => {
      const clock = formulaClock(sheet);
      if (cached && cached.time === clock.time) {
        clock.reads++;
        return cached.value;
      }
      const reads = clock.reads;
      const value = calculate();
      cached = { value, time: clock.reads === reads ? undefined : clock.time };
      return value;
    });
  };
}
