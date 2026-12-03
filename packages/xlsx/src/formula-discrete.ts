import { FormulaCalculationLimit } from './formula-array';
import { betaProbability, logBetaKernel } from './formula-beta';

function binomialMass(k: number, n: number, p: number): number {
  const q = 1 - p;
  if (!k) return p === 1 - q ? q ** n : Math.exp(n * Math.log1p(-p));
  if (k === n) return p ** n;
  if (n <= 64) {
    const count = Math.min(k, n - k), rest = n - count;
    const powers = p ** k * q ** (n - k);
    if (powers >= 2 ** -1022) {
      let combinations = 1;
      for (let i = 1; i <= count; i++) combinations = (combinations * (rest + i)) / i;
      return powers * combinations;
    }
  }
  return Math.exp(logBinomialMass(k, n, p));
}

function logBinomialMass(k: number, n: number, p: number): number {
  if (!k) return n * Math.log1p(-p);
  if (k === n) return n * Math.log(p);
  return logBetaKernel(k, n - k, p, 1 - p) + Math.log(n / k / (n - k));
}

function binomialTail(k: number, n: number, p: number, upper: boolean): number {
  if (k < 0 || k >= n || p === 0 || p === 1) return Number((k >= (p === 0 ? 0 : n)) !== upper);
  return betaProbability(k + 1, n - k, p, 1 - p, !upper);
}

export function binomialDistribution(k: number, n: number, p: number, cumulative: boolean): number {
  if (cumulative) return binomialTail(k, n, p, false);
  if (p === 0 || p === 1) return Number(k === (p === 0 ? 0 : n));
  return binomialMass(k, n, p);
}

export function binomialRange(first: number, last: number, n: number, p: number): number {
  if (p === 0 || p === 1) return Number(p === 0 ? first === 0 : last === n);
  if (last - first < 256) {
    const mode = Math.min(last, Math.max(first, Math.floor((n + 1) * p))), q = 1 - p;
    const mass = binomialMass(mode, n, p);
    let sum = mass, term = mass;
    for (let k = mode; k > first && term; k--) {
      term *= k * q / ((n - k + 1) * p);
      sum += term;
    }
    term = mass;
    for (let k = mode; k < last && term; k++) {
      term *= (n - k) * p / ((k + 1) * q);
      sum += term;
    }
    return Math.min(1, sum);
  }
  const upper = first > (p <= 0.5 ? n * p : n - n * (1 - p));
  const start = binomialTail(first - 1, n, p, upper), end = binomialTail(last, n, p, upper);
  return Math.max(0, upper ? start - end : end - start);
}

export function binomialInverse(n: number, p: number, alpha: number): number {
  let low = 0, high = n;
  const upper = alpha > 0.5, target = upper ? 1 - alpha : alpha;
  const uncertainty = (16 - 4 * Math.log(target)) * Number.EPSILON;
  const tolerance = n <= 64 ? 4 * Number.EPSILON : uncertainty;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    let tail = binomialTail(middle, n, p, upper);
    // Sum the masses when rounding the beta tail could change a small sample's inverse.
    if (n <= 64 && Math.abs(tail - target) <= target * uncertainty) {
      tail = upper ? binomialRange(middle + 1, n, n, p) : binomialRange(0, middle, n, p);
    }
    if (upper ? tail <= target * (1 + tolerance) : tail >= target * (1 - tolerance)) high = middle;
    else low = middle + 1;
  }
  return low;
}

export function negativeBinomialDistribution(failures: number, successes: number, p: number, cumulative: boolean): number {
  if (!failures) return Math.exp(successes * Math.log(p));
  const q = 1 - p;
  if (cumulative) return betaProbability(successes, failures + 1, p, q, false);
  return Math.exp(logBetaKernel(successes, failures, p, q) - Math.log(failures));
}

function logHypergeometricMass(k: number, draws: number, successes: number, population: number): number {
  // The complementary sample keeps p at most one half. Conditioning two binomials on their sum avoids cancelling log factorials.
  if (draws > population - draws) {
    draws = population - draws;
    k = successes - k;
  }
  const p = draws / population;
  return logBinomialMass(k, successes, p) + logBinomialMass(draws - k, population - successes, p)
    - logBinomialMass(draws, population, p);
}

export function hypergeometricDistribution(k: number, draws: number, successes: number, population: number,
  cumulative: boolean, limit: number): { probability: number; steps: number } {
  const failures = population - successes;
  const low = Math.max(0, draws - failures), high = Math.min(draws, successes);
  if (k < low || k > high || (cumulative && k === high) || low === high) {
    return { probability: Number(cumulative ? k >= high : k === low), steps: 0 };
  }
  if (!cumulative) return { probability: Math.min(1, Math.exp(logHypergeometricMass(k, draws, successes, population))), steps: 0 };
  // Sum away from a mode. The ratios decrease in that direction, which bounds the remaining tail.
  const upper = k >= Math.floor((draws + 1) * ((successes + 1) / (population + 2)));
  const start = upper ? k + 1 : k, end = upper ? high : low, direction = upper ? 1 : -1;
  let steps = 0, sum = 1, term = 1, compensation = 0;
  for (let at = start; at !== end; at += direction) {
    if (++steps > limit) throw new FormulaCalculationLimit('Hypergeometric tail exceeds the preview calculation limit.');
    const remainingFailures = failures - draws + at;
    const ratio = upper ? (successes - at) * (draws - at) / ((at + 1) * (remainingFailures + 1))
      : at * remainingFailures / ((successes - at + 1) * (draws - at + 1));
    term *= ratio;
    if (term <= sum * (1 - ratio) * Number.EPSILON) break;
    const addend = term - compensation, next = sum + addend;
    compensation = (next - sum) - addend;
    sum = next;
  }
  const logTail = Math.min(0, logHypergeometricMass(start, draws, successes, population) + Math.log(sum));
  return { probability: upper ? -Math.expm1(logTail) : Math.exp(logTail), steps };
}
