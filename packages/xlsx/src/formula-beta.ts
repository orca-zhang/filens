import { log1pMinus, logComplement, logGamma, stirlingCorrection } from './formula-gamma';
import { normalCdf } from './formula-normal';

const logRoot2Pi = Math.log(2 * Math.PI) / 2;

function stirlingError(x: number): number {
  return x >= 8 ? stirlingCorrection(x) : logGamma(x) - (x - 0.5) * Math.log(x) + x - logRoot2Pi;
}

function betaDeviance(shape: number, offset: number, logRatio: number): number {
  return Math.abs(offset) <= shape / 2 ? shape * log1pMinus(offset / shape) : shape * logRatio - offset;
}

function betaOffset(a: number, b: number, p: number, q: number): number {
  if (p === q) return (b - a) / 2;
  const total = a + b, probability = Math.min(p, q), shape = p < q ? a : b;
  const product = total * probability;
  // Recover the multiplication residual before subtracting nearly equal large counts.
  const split = 2 ** 27 + 1, totalSplit = split * total, probSplit = split * probability;
  const totalHigh = totalSplit - (totalSplit - total), probHigh = probSplit - (probSplit - probability);
  const totalLow = total - totalHigh, probLow = probability - probHigh;
  const residual = ((totalHigh * probHigh - product) + totalHigh * probLow + totalLow * probHigh) + totalLow * probLow;
  const countResidual = Math.max(a, b) - total + Math.min(a, b);
  const offset = (product - shape) + (residual + countResidual * probability);
  return p < q ? offset : -offset;
}

export function logBetaKernel(a: number, b: number, p: number, q: number, offset = betaOffset(a, b, p, q), logSmall?: number): number {
  const total = a + b, logTotal = Math.log(total), logA = Math.log(a), logB = Math.log(b);
  const logP = p <= q ? logSmall ?? Math.log(p) : Math.log1p(-q);
  const logQ = p <= q ? Math.log1p(-p) : logSmall ?? Math.log(q);
  return betaDeviance(a, offset, logP + logTotal - logA) + betaDeviance(b, -offset, logQ + logTotal - logB)
    + (logA + logB - logTotal) / 2 - logRoot2Pi + stirlingError(total) - stirlingError(a) - stirlingError(b);
}

function betaFraction(a: number, b: number, p: number, offset: number): number {
  // Pair the Lentz steps (DLMF 8.17.22) to retain precision when the odd coefficient is near -1.
  let c = 1, d = (a + 1) / (1 - offset), product = d;
  for (let m = 1; m <= 20_000; m++) {
    const step = a + 2 * m;
    const even = (m / step) * ((b - m) / (step - 1)) * p;
    const oddPlusOne = ((2 - p) * m + 1 - offset + (m / step) * (a + offset + p * m)) / (step + 1);
    const cAdd = even / c, dAdd = even * d;
    c = (cAdd + oddPlusOne) / (1 + cAdd);
    d = (1 + dAdd) / (dAdd + oddPlusOne);
    const factor = (cAdd + oddPlusOne) / (dAdd + oddPlusOne);
    product *= factor;
    if (Math.abs(factor - 1) <= 2 * Number.EPSILON) break;
  }
  return product;
}

function betaTailResult(logTail: number, direct: boolean, logarithmic: boolean): number {
  logTail = Math.min(0, logTail);
  if (logarithmic) return direct ? logTail : logComplement(logTail);
  return direct ? Math.exp(logTail) : -Math.expm1(logTail);
}

export function betaProbability(a: number, b: number, p: number, q: number, upper: boolean, logarithmic = false, logSmall?: number): number {
  if (a === b && p === q) return logarithmic ? -Math.LN2 : 0.5;
  if (logSmall !== undefined && Math.min(p, q) < 2 ** -1022) {
    // In this range the leading incomplete beta term suffices, even when the input ratio underflows.
    const lower = p < q;
    const logTail = logBetaKernel(a, b, p, q, undefined, logSmall) - Math.log(lower ? a : b);
    return betaTailResult(logTail, lower !== upper, logarithmic);
  }
  if (a === 1 || b === 1) {
    const logTail = b === 1 ? a * (p < q ? Math.log(p) : Math.log1p(-q)) : b * (p < q ? Math.log1p(-p) : Math.log(q));
    return betaTailResult(logTail, upper === (a === 1 && b !== 1), logarithmic);
  }
  let offset = betaOffset(a, b, p, q);
  const total = a + b, deviation = Math.sqrt(a * (b / total));
  if (deviation >= 200_000) {
    // The first uniform saddlepoint correction avoids an ill-conditioned central fraction at large shapes.
    const z = offset / deviation;
    if (Math.abs(z) > 40) return betaTailResult(-Infinity, (z > 0) === upper, logarithmic);
    const exponent = a * log1pMinus(offset / a) + b * log1pMinus(-offset / b);
    const w = Math.sign(z) * Math.sqrt(-2 * exponent);
    const correction = Math.abs(z) < 0.01 ? (b - a) / total / (3 * deviation) : 1 / w - 1 / z;
    const adjustment = Math.exp(exponent - logRoot2Pi) * correction;
    const result = upper ? normalCdf(-w) - adjustment : normalCdf(w) + adjustment;
    return logarithmic ? Math.log(result) : result;
  }
  const flip = offset > q - p;
  if (flip) {
    [a, b] = [b, a];
    [p, q] = [q, p];
    offset = -offset;
  }
  const logTail = logBetaKernel(a, b, p, q, offset) - Math.log(a) + Math.log(betaFraction(a, b, p, offset));
  return betaTailResult(logTail, upper === flip, logarithmic);
}

function betaLogOdds(a: number, b: number, odds: number, upper: boolean, mode: 'probability' | 'logProbability' | 'kernel'): number {
  const ratio = Math.exp(-Math.abs(odds)), denominator = 1 + ratio;
  const small = ratio / denominator, large = 1 / denominator;
  const [p, q] = odds < 0 ? [small, large] : [large, small];
  const logSmall = small < 2 ** -1022 ? -Math.abs(odds) - Math.log1p(ratio) : undefined;
  if (mode === 'kernel') return logBetaKernel(a, b, p, q, undefined, logSmall);
  return betaProbability(a, b, p, q, upper, mode === 'logProbability', logSmall);
}

function betaLogOddsQuantile(a: number, b: number, probability: number, upper: boolean): number {
  if (probability > 0.5) { probability = 1 - probability; upper = !upper; }
  const target = Math.log(probability);
  let low = -1536, high = 1536;
  for (let i = 0; i < 64; i++) {
    const middle = (low + high) / 2;
    if (middle === low || middle === high) break;
    const tail = betaLogOdds(a, b, middle, upper, 'logProbability');
    if (upper ? tail > target : tail < target) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export function betaDistribution(value: number, a: number, b: number, lower: number, upper: number, cumulative: boolean): number {
  const scale = Number.isFinite(upper - lower) ? 1 : 0.5;
  const width = upper * scale - lower * scale;
  if (value === lower || value === upper) {
    if (cumulative) return Number(value === upper);
    const shape = value === lower ? a : b;
    return shape === 1 ? (value === lower ? b : a) * scale / width : shape < 1 ? Infinity : 0;
  }
  const left = value * scale - lower * scale, right = upper * scale - value * scale;
  const p = left / width, q = right / width;
  const logWidth = Math.log(width);
  const logSmall = Math.min(p, q) < 2 ** -1022 ? Math.log(Math.min(left, right)) - logWidth : undefined;
  return cumulative ? betaProbability(a, b, p, q, false, false, logSmall)
    : Math.exp(logBetaKernel(a, b, p, q, undefined, logSmall) + Math.log(scale) + logWidth - Math.log(left) - Math.log(right));
}

export function betaQuantile(probability: number, a: number, b: number, lower: number, upper: number): number {
  if (a === b && probability === 0.5) {
    const center = lower + upper;
    return Number.isFinite(center) ? center / 2 : lower / 2 + upper / 2;
  }
  const odds = betaLogOddsQuantile(a, b, probability, false), logRatio = -Math.abs(odds);
  const ratio = Math.exp(logRatio), width = upper - lower;
  const offset = Number.isFinite(width) && ratio >= 2 ** -1022 ? width * (ratio / (1 + ratio))
    : Math.exp(Math.log(upper / 2 - lower / 2) + Math.LN2 + logRatio - Math.log1p(ratio));
  return odds < 0 ? lower + offset : upper - offset;
}

export function fDistribution(value: number, numerator: number, denominator: number, cumulative: boolean, upper: boolean): number {
  const a = numerator / 2, b = denominator / 2;
  if (!value) return cumulative ? Number(upper) : a === 1 ? 1 : a < 1 ? Infinity : 0;
  const scale = a / b, scaled = value * scale;
  const odds = scaled >= 2 ** -1022 && Number.isFinite(scaled) ? Math.log(scaled) : Math.log(value) + Math.log(scale);
  return cumulative ? betaLogOdds(a, b, odds, upper, 'probability')
    : Math.exp(betaLogOdds(a, b, odds, upper, 'kernel') - Math.log(value));
}

export function fQuantile(probability: number, numerator: number, denominator: number, upper: boolean): number {
  if (upper ? probability === 1 : probability === 0) return 0;
  return Math.exp(betaLogOddsQuantile(numerator / 2, denominator / 2, probability, upper) + Math.log(denominator / numerator));
}

export function fTestProbability(logRatio: number, numerator: number, denominator: number): number {
  const a = numerator / 2, b = denominator / 2;
  const odds = logRatio + Math.log(numerator / denominator);
  return 2 * Math.min(betaLogOdds(a, b, odds, true, 'probability'),
    betaLogOdds(a, b, odds, false, 'probability'));
}

export function studentTail(logAbsoluteValue: number, degrees: number): number {
  // Beyond this point, capping the degrees preserves the normal limit at worksheet precision.
  degrees = Math.min(degrees, 1e20);
  return betaLogOdds(0.5, degrees / 2, 2 * logAbsoluteValue - Math.log(degrees), true, 'probability');
}

export function studentDistribution(value: number, degrees: number, mode: 'density' | 'left' | 'right' | 'two'): number {
  if (mode !== 'density') {
    const tail = value === 0 ? 1 : studentTail(Math.log(Math.abs(value)), degrees);
    if (mode === 'two') return tail;
    return (mode === 'right') === (value >= 0) ? tail / 2 : 1 - tail / 2;
  }
  degrees = Math.min(degrees, 1e20);
  const a = degrees / 2;
  const odds = 2 * Math.log(Math.abs(value)) - Math.log(degrees);
  const total = a + 0.5;
  const logNormalization = a * Math.log1p(0.5 / a) - 0.5 - logRoot2Pi + stirlingError(total) - stirlingError(a);
  const logDenominator = Math.max(odds, 0) + Math.log1p(Math.exp(-Math.abs(odds)));
  return Math.exp(logNormalization - total * logDenominator);
}

export function studentQuantile(probability: number, degrees: number, twoTailed: boolean): number {
  degrees = Math.min(degrees, 1e20);
  const distance = twoTailed ? 1 - probability : 2 * Math.abs(probability - 0.5);
  if (!distance) return 0;
  const central = distance <= 0.5;
  const target = central ? distance : twoTailed ? probability : 2 * Math.min(probability, 1 - probability);
  const odds = betaLogOddsQuantile(0.5, degrees / 2, target, !central);
  return (twoTailed || probability >= 0.5 ? 1 : -1) * Math.exp((odds + Math.log(degrees)) / 2);
}
