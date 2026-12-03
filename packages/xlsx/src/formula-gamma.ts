import { normalLogTail } from './formula-normal';

const logRoot2Pi = Math.log(2 * Math.PI) / 2;
const logGammaOnePlus = [-0.5772156649015329, 0.8224670334241132, -0.4006856343865314, 0.2705808084277845,
  -0.207385551028674, 0.1695571769974082, -0.1440498967688461, 0.125509669524743, -0.1113342658695647,
  0.1000994575127818, -0.090954017145829, 0.083353840546109];
const stirlingTerms = [1 / 12, -1 / 360, 1 / 1260, -1 / 1680, 1 / 1188, -691 / 360360, 1 / 156, -3617 / 122400];
// The first three coefficient polynomials of the uniform expansion in DLMF 8.12.
const centralTerms = [
  [-1 / 3, 1 / 12, -2 / 135, 1 / 864, 0.0003527336860670194, -0.0001787551440329218,
    0.00003919263178522438, -0.000002185448510679992, -0.00000185406221071516],
  [-1 / 540, -1 / 288, 0.002645502645502645, -0.0009902263374485597, 0.000205761316872428],
  [0.004133597883597884, -0.002681327160493827, 0.000771604938271605]
];

function polynomial(x: number, coefficients: readonly number[]): number {
  let sum = 0;
  for (let i = coefficients.length - 1; i >= 0; i--) sum = sum * x + coefficients[i];
  return sum;
}

export function stirlingCorrection(x: number): number {
  return polynomial((1 / x) ** 2, stirlingTerms) / x;
}

export function logGamma(x: number): number {
  if (x <= 0.05) return x * polynomial(x, logGammaOnePlus) - Math.log(x);
  if (Math.abs(x - 1) <= 0.05) return (x - 1) * polynomial(x - 1, logGammaOnePlus);
  if (Math.abs(x - 2) <= 0.05) return (x - 2) * polynomial(x - 2, logGammaOnePlus) + Math.log1p(x - 2);
  let shift = 0;
  while (x < 8) { shift -= Math.log(x); x++; }
  return (x - 0.5) * Math.log(x) - x + logRoot2Pi + stirlingCorrection(x) + shift;
}

export function gamma(x: number): number {
  if (x > 0) {
    if (!Number.isInteger(x) || x > 171) return Math.exp(logGamma(x));
    let value = 1;
    for (let n = 2; n < x; n++) value *= n;
    return value;
  }
  const integer = Math.round(x), fraction = x - integer;
  const sine = Math.sin(Math.PI * fraction);
  const sign = (integer % 2 ? -1 : 1) * Math.sign(sine);
  return sign * Math.exp(Math.log(Math.PI) - Math.log(Math.abs(sine)) - logGamma(1 - x));
}

export function log1pMinus(x: number): number {
  if (Math.abs(x) > 0.025) return Math.log1p(x) - x;
  let term = -x * x / 2, sum = term;
  for (let n = 3; n <= 12; n++) { term *= -x * (n - 1) / n; sum += term; }
  return sum;
}

function logKernel(shape: number, x: number, logX: number): number {
  if (shape < 8) return shape * logX - x - logGamma(shape);
  const ratio = (x - shape) / shape;
  const deviance = Math.abs(ratio) <= 0.5 ? shape * log1pMinus(ratio) : shape * (logX - Math.log(shape) + 1) - x;
  return deviance + Math.log(shape) / 2 - logRoot2Pi - stirlingCorrection(shape);
}

export function logComplement(logProbability: number): number {
  return logProbability < -Math.LN2 ? Math.log1p(-Math.exp(logProbability)) : Math.log(-Math.expm1(Math.min(0, logProbability)));
}

function logGammaProbability(shape: number, x: number, logX: number, upper: boolean): number {
  if (logX === -Infinity) return upper ? 0 : -Infinity;
  if (x === Infinity) return upper ? -Infinity : 0;
  if (shape === 1) return upper ? -x : x ? Math.log(-Math.expm1(-x)) : logX;
  const relative = (x - shape) / shape;
  if (shape >= 100_000 && Math.abs(relative) <= 0.15) {
    const deviation = log1pMinus(relative), exponent = shape * deviation;
    const upperDirect = relative >= 0;
    if (exponent < -800) return upper === upperDirect ? -Infinity : 0;
    const eta = Math.sign(relative) * Math.sqrt(-2 * deviation);
    const normal = normalLogTail(Math.sqrt(-2 * exponent));
    const correction = polynomial(eta, centralTerms[0]) + (polynomial(eta, centralTerms[1]) + polynomial(eta, centralTerms[2]) / shape) / shape;
    const relativeCorrection = (upperDirect ? correction : -correction) * Math.exp(exponent - logRoot2Pi - Math.log(shape) / 2 - normal);
    const direct = normal + Math.log1p(relativeCorrection);
    return upper === upperDirect ? direct : logComplement(direct);
  }
  if (shape < 0.5 && x <= 1.1) {
    // The alternating series computes the upper tail without subtracting a rounded lower tail from 1.
    const logOnePlus = shape <= 0.05 ? shape * polynomial(shape, logGammaOnePlus) : logGamma(1 + shape);
    const leading = shape * logX - logOnePlus;
    let term = -x, sum = term / (shape + 1);
    for (let n = 2; Math.abs(term) > Number.EPSILON * Math.abs(sum); n++) {
      term *= -x / n;
      sum += term / (shape + n);
    }
    const correction = shape * sum;
    return upper ? Math.log(-Math.expm1(leading) - Math.exp(leading) * correction) : leading + Math.log1p(correction);
  }
  const prefix = logKernel(shape, x, logX);
  if (x < shape + 1) {
    let term = 1, sum = 1;
    for (let n = 1; n <= 20_000 && term > Number.EPSILON * sum; n++) {
      term *= x / (shape + n);
      sum += term;
    }
    const direct = prefix - Math.log(shape) + Math.log(sum);
    return upper ? logComplement(direct) : direct;
  }
  if (prefix < -800) return upper ? -Infinity : 0;
  // Lentz's continued fraction for the upper incomplete gamma function.
  let b = x - shape + 1, c = Infinity, d = 1 / b, product = d;
  for (let n = 1; n <= 20_000; n++) {
    const term = n * (shape - n);
    b += 2;
    c = b + term / c;
    d = 1 / (b + term * d);
    const factor = c * d;
    product *= factor;
    if (Math.abs(factor - 1) <= 2 * Number.EPSILON) break;
  }
  const direct = prefix + Math.log(product);
  return upper ? direct : logComplement(direct);
}

export function gammaDistribution(value: number, shape: number, scale: number, cumulative: boolean, upper: boolean): number {
  if (!value) return cumulative ? Number(upper) : shape === 1 ? 1 / scale : shape > 1 ? 0 : Infinity;
  const x = value / scale;
  const logX = x && Number.isFinite(x) ? Math.log(x) : Math.log(value) - Math.log(scale);
  if (cumulative) return Math.min(1, Math.exp(logGammaProbability(shape, x, logX, upper)));
  return x === Infinity ? 0 : Math.exp(logKernel(shape, x, logX) - Math.log(value));
}

export function gammaQuantile(probability: number, shape: number, scale: number, upper: boolean): number {
  if (upper ? probability === 1 : probability === 0) return 0;
  if (shape === 1) return scale * (upper ? -Math.log(probability) : -Math.log1p(-probability));
  if (probability > 0.5) { probability = 1 - probability; upper = !upper; }
  const target = Math.log(probability);
  // Solve for the logarithm of the unscaled quantile so a large scale can rescue a tiny tail.
  let low = -1536, high = 752;
  for (let i = 0; i < 64; i++) {
    const middle = (low + high) / 2;
    if (middle === low || middle === high) break;
    const tail = logGammaProbability(shape, Math.exp(middle), middle, upper);
    if (upper ? tail > target : tail < target) low = middle;
    else high = middle;
  }
  return Math.exp((low + high) / 2 + Math.log(scale));
}
