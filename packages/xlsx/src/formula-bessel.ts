import { logGamma } from './formula-gamma';

type BesselName = 'BESSELI' | 'BESSELJ' | 'BESSELK' | 'BESSELY';
const euler = 0.5772156649015329;
const twoOverPi = 2 / Math.PI;
const maxRecurrenceOrder = 100_000;

function firstKindSeries(x: number, order: number, modified: boolean): number {
  const logLeading = order ? order * (Math.log(x) - Math.LN2) - logGamma(order + 1) : 0;
  const ratio = (modified ? 1 : -1) * (x / 2) ** 2;
  let term = 1, sum = 1, logScale = 0;
  for (let k = 1; ; k++) {
    term *= ratio / (k * (order + k));
    sum += term;
    if (Math.abs(term) <= Number.EPSILON * Math.abs(sum)) break;
    if (sum > 1e150) {
      term *= 1e-150;
      sum *= 1e-150;
      logScale += 150 * Math.LN10;
    }
  }
  return Math.sign(sum) * Math.exp(logLeading + logScale + Math.log(Math.abs(sum)));
}

// DLMF 10.8.2 and 10.31.2, differentiated for order one.
function logarithmicSeeds(x: number, modified: boolean): [number, number] {
  const square = (modified ? 1 : -1) * (x / 2) ** 2;
  let term = 1, harmonic = 0, sum = 1, derivative = 0, correction = 0, correctionDerivative = 0;
  for (let k = 1; ; k++) {
    term *= square / (k * k);
    harmonic += 1 / k;
    sum += term;
    derivative += 2 * k * term;
    correction += harmonic * term;
    correctionDerivative += 2 * k * harmonic * term;
    if (Math.abs(term) * k * harmonic < Number.EPSILON) break;
  }
  const logarithm = Math.log(x) - Math.LN2 + euler;
  const zero = logarithm * sum - correction;
  const one = (correctionDerivative - sum - logarithm * derivative) / x;
  return modified ? [-zero, -one] : [twoOverPi * zero, twoOverPi * one];
}

// DLMF 10.17.3–4. Stop at the least term of the asymptotic series.
function ordinaryTail(x: number, order: number, secondKind: boolean): number {
  let term = 1, even = 1, odd = 0;
  for (let k = 1; ; k++) {
    const next = term * ((2 * order - (2 * k - 1)) * (2 * order + (2 * k - 1)) / (8 * k) / x);
    if (Math.abs(next) > Math.abs(term) || Math.abs(next) < Number.EPSILON) break;
    term = next;
    if (k % 2) odd += k % 4 === 1 ? term : -term;
    else even += k % 4 === 0 ? term : -term;
  }
  // Rotate sin(x) and cos(x) without subtracting a phase from a large x.
  const s = Math.sin(x), c = Math.cos(x);
  const u = (c + s) * Math.SQRT1_2, v = (s - c) * Math.SQRT1_2;
  const cosine = order % 2 ? v : u, sine = order % 2 ? -u : v;
  const scale = (order % 4 < 2 ? 1 : -1) * Math.sqrt(twoOverPi / x);
  return scale * (secondKind ? sine * even + cosine * odd : cosine * even - sine * odd);
}

function ordinaryBessel(x: number, order: number, secondKind: boolean): number {
  if (!secondKind && x < Math.sqrt(2 * (order + 1))) return firstKindSeries(x, order, false);
  if (x >= Math.max(13, order * order)) return ordinaryTail(x, order, secondKind);
  if (order > maxRecurrenceOrder) return NaN;

  if (!secondKind && x <= order) {
    // Miller's backward recurrence normalizes with J0 + 2(J2 + J4 + …) = 1.
    const start = 2 * Math.floor((order + Math.ceil(Math.sqrt(64 * order))) / 2);
    let current = 1, next = 0, sum = 0, selected = 0;
    for (let index = start; index > 0; index--) {
      if (index % 2 === 0) sum += current;
      const previous = (2 * index / x) * current - next;
      next = current;
      current = previous;
      if (index === order) selected = next;
      if (Math.abs(current) > 1e100) {
        current *= 1e-100;
        next *= 1e-100;
        sum *= 1e-100;
        selected *= 1e-100;
      }
    }
    return selected / (current + 2 * sum);
  }

  let [previous, current] = x >= 13 ? [ordinaryTail(x, 0, secondKind), ordinaryTail(x, 1, secondKind)]
    : secondKind ? logarithmicSeeds(x, false) : [firstKindSeries(x, 0, false), firstKindSeries(x, 1, false)];
  if (!order) return previous;
  for (let index = 1; index < order && Number.isFinite(current); index++) {
    [previous, current] = [current, (2 * index / x) * current - previous];
  }
  return current;
}

// DLMF 10.41.3–4. The first four Debye polynomials cover large orders
// without overflowing an intermediate I or underflowing a K seed.
function modifiedLargeOrder(x: number, order: number, secondKind: boolean): number {
  const h = Math.hypot(x, order), ratio = order / x;
  const exponent = h - order * (Number.isFinite(ratio) ? Math.asinh(ratio) : Math.log(order) - Math.log(x) + Math.LN2);
  const z = (order / h) ** 2, p = (secondKind ? -1 : 1) / h;
  const correction = 1 + p * ((3 - 5 * z) / 24 + p * ((81 + z * (-462 + 385 * z)) / 1152
    + p * ((30375 + z * (-369603 + z * (765765 - 425425 * z))) / 414720
    + p * (4465125 + z * (-94121676 + z * (349922430 + z * (-446185740 + 185910725 * z)))) / 39813120)));
  return Math.exp((secondKind ? -exponent + Math.log(Math.PI / 2) / 2 : exponent - Math.log(2 * Math.PI) / 2)
    - Math.log(h) / 2 + Math.log(correction));
}

function secondModified(x: number, order: number): number {
  if (x < 1) {
    let [previous, current] = logarithmicSeeds(x, true);
    if (!order) return previous;
    for (let index = 1; index < order && Number.isFinite(current); index++) {
      [previous, current] = [current, (2 * index / x) * current + previous];
    }
    return current;
  }
  // In the integral for exp(x) K, substitute u = sqrt(2x) sinh(t/2).
  // The Gaussian weight permits a fixed trapezoid rule over [0, 7].
  let previous = 0.5, current = 0.5;
  for (let i = 1; i <= 28; i++) {
    const u2 = (i / 4) ** 2;
    const weight = Math.exp(-u2) / Math.sqrt(1 + u2 / (2 * x));
    previous += weight;
    current += weight * (1 + u2 / x);
  }
  for (let index = 1; index < order; index++) {
    [previous, current] = [current, (2 * index / x) * current + previous];
  }
  return Math.exp(Math.log((order ? current : previous) / 4) + (Math.LN2 - Math.log(x)) / 2 - x);
}

export function bessel(name: BesselName, value: number, order: number): number {
  const secondKind = name === 'BESSELK' || name === 'BESSELY';
  if (!Number.isSafeInteger(order) || order < 0 || (secondKind && value <= 0)) return NaN;
  if (!value) return Number(order === 0);
  const x = Math.abs(value);
  let result: number;
  if (name === 'BESSELJ' || name === 'BESSELY') result = ordinaryBessel(x, order, secondKind);
  else if (order >= 128) result = modifiedLargeOrder(x, order, secondKind);
  else if (secondKind) result = secondModified(x, order);
  else result = x > 1000 ? Infinity : firstKindSeries(x, order, true);
  return value < 0 && order % 2 ? -result : result;
}
