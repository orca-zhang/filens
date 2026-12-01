import { FormulaError } from './formula-array';
import type { Scalar } from './formula-reader';

export interface ComplexNumber {
  real: number;
  imaginary: number;
  unit?: 'i' | 'j';
}

export const complexUnaryNames = new Set([
  'IMABS', 'IMAGINARY', 'IMARGUMENT', 'IMCONJUGATE', 'IMCOS', 'IMCOSH', 'IMCOT', 'IMCSC', 'IMCSCH',
  'IMEXP', 'IMLN', 'IMLOG10', 'IMLOG2', 'IMREAL', 'IMSEC', 'IMSECH', 'IMSIN', 'IMSINH', 'IMSQRT', 'IMTAN'
]);

const magnitudePattern = String.raw`(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?`;
const realPattern = new RegExp(`^[+-]?${magnitudePattern}$`);
const complexPattern = new RegExp(`^(?:([+-]?${magnitudePattern})(?=[+-]))?([+-]?(?:${magnitudePattern})?)([ij])$`);

function finite(value: number): number {
  if (!Number.isFinite(value)) throw new FormulaError('#NUM!');
  return value;
}

export function parseComplex(value: Scalar): ComplexNumber {
  if (typeof value === 'boolean') throw new FormulaError('#VALUE!');
  if (typeof value !== 'string') return { real: finite(value ?? 0), imaginary: 0 };
  const input = value.trim();
  if (realPattern.test(input)) return { real: finite(Number(input)), imaginary: 0 };
  const parts = complexPattern.exec(input);
  if (!parts) throw new FormulaError('#NUM!');
  const [, real, coefficient, unit] = parts;
  const imaginary = coefficient === '' || coefficient === '+' ? 1 : coefficient === '-' ? -1 : Number(coefficient);
  return { real: finite(Number(real ?? 0)), imaginary: finite(imaginary), unit: unit === 'j' ? 'j' : 'i' };
}

function coefficientText(value: number): string {
  if (finite(value) === 0) return '0';
  const [significand, exponent] = value.toExponential(14).split('e');
  const power = Number(exponent);
  if (power >= -5 && power < 15) return String(Number(`${significand}e${exponent}`));
  const digits = significand.replace(/0+$/, '').replace(/\.$/, '');
  return `${digits}E${exponent[0]}${exponent.slice(1).padStart(2, '0')}`;
}

export function formatComplex(real: number, imaginary: number, unit = 'i'): string {
  const ordinary = coefficientText(real);
  if (finite(imaginary) === 0) return ordinary;
  const coefficient = coefficientText(Math.abs(imaginary));
  return (real ? ordinary : '') + (imaginary < 0 ? '-' : real ? '+' : '') + (coefficient === '1' ? '' : coefficient) + unit;
}

export function mergeComplexUnits(left: ComplexNumber['unit'], right: ComplexNumber['unit'], error: string): ComplexNumber['unit'] {
  if (left && right && left !== right) throw new FormulaError(error);
  return left ?? right;
}

type Components = [real: number, imaginary: number];

function divide(a: number, b: number, c: number, d: number): Components {
  const scale = Math.max(Math.abs(c), Math.abs(d));
  if (!scale) throw new FormulaError('#NUM!');
  c /= scale;
  d /= scale;
  const norm = c * c + d * d;
  const denominator = scale * norm;
  a = Number.isFinite(denominator) ? a / denominator : a / norm / scale;
  b = Number.isFinite(denominator) ? b / denominator : b / norm / scale;
  return [a * c + b * d, b * c - a * d];
}

export function complexPair(name: 'IMDIV' | 'IMSUB', left: ComplexNumber, right: ComplexNumber): string {
  const unit = mergeComplexUnits(left.unit, right.unit, '#NUM!');
  const { real: a, imaginary: b } = left, { real: c, imaginary: d } = right;
  const [real, imaginary] = name === 'IMDIV' ? divide(a, b, c, d) : [a - c, b - d];
  return formatComplex(real, imaginary, unit);
}

export function multiplyComplex(a: number, b: number, c: number, d: number): Components {
  return [a * c - b * d, a * d + b * c];
}

export function complexProductPower(real: number, imaginary: number, count: number): Components {
  let a = 1, b = 0;
  while (count) {
    if (count % 2) [a, b] = multiplyComplex(a, b, real, imaginary);
    count = Math.floor(count / 2);
    if (count) [real, imaginary] = multiplyComplex(real, imaginary, real, imaginary);
  }
  return [a, b];
}

function argument(real: number, imaginary: number): number {
  // A real number on the negative axis uses the principal angle +π.
  return Math.atan2(imaginary || 0, real);
}

function logMagnitude(real: number, imaginary: number): number {
  const magnitude = Math.hypot(real, imaginary);
  if (Number.isFinite(magnitude)) return Math.log(magnitude);
  const scale = Math.max(Math.abs(real), Math.abs(imaginary));
  return Math.log(scale) + Math.log(Math.hypot(real / scale, imaginary / scale));
}

function scaledExp(factor: number, exponent: number): number {
  const half = Math.exp(exponent / 2);
  return half * (half * factor);
}

export function complexPower({ real, imaginary, unit }: ComplexNumber, exponent: number): string {
  if (!real && !imaginary) {
    if (exponent <= 0) throw new FormulaError('#NUM!');
    return '0';
  }
  const angle = exponent * argument(real, imaginary);
  const magnitude = Math.hypot(real, imaginary);
  const radius = Math.pow(magnitude, exponent);
  const x = Math.cos(angle), y = Math.sin(angle);
  if (Number.isFinite(magnitude) && Number.isFinite(radius)) return formatComplex(radius * x, radius * y, unit);
  const scale = exponent * logMagnitude(real, imaginary);
  return formatComplex(scaledExp(x, scale), scaledExp(y, scale), unit);
}

function principalRoot(real: number, imaginary: number): Components {
  const scale = Math.max(Math.abs(real), Math.abs(imaginary));
  if (!scale) return [0, 0];
  const normalized = Math.hypot(real / scale, imaginary / scale);
  const root = Math.sqrt(scale) * Math.sqrt((normalized + Math.abs(real) / scale) / 2);
  return real >= 0 ? [root, imaginary / root / 2] : [Math.abs(imaginary) / root / 2, imaginary < 0 ? -root : root];
}

function tangent(real: number, imaginary: number, cotangent: boolean): Components {
  const sine = Math.sin(real), cosine = Math.cos(real), direction = cotangent ? -1 : 1;
  if (Math.abs(imaginary) > 350) {
    const decay = Math.exp(-2 * Math.abs(imaginary));
    return [4 * sine * cosine * decay, direction * Math.sign(imaginary)];
  }
  const hyperbolicSine = Math.sinh(imaginary);
  const norm = (cotangent ? sine : cosine) ** 2 + hyperbolicSine ** 2;
  if (cotangent && norm < 1e-300) return divide(cosine, 0, sine, cosine * hyperbolicSine);
  return [sine * cosine / norm, direction * hyperbolicSine * Math.cosh(imaginary) / norm];
}

function trig(name: string, real: number, imaginary: number): Components {
  const hyperbolic = name.endsWith('H');
  const angle = hyperbolic ? imaginary : real, hyper = hyperbolic ? real : imaginary;
  const cosine = Math.cos(angle), sine = Math.sin(angle);
  const scale = Math.abs(hyper) > 350 ? Math.abs(hyper) : 0;
  const ch = scale ? 0.5 : Math.cosh(hyper), sh = scale ? Math.sign(hyper) * 0.5 : Math.sinh(hyper);
  const sineFunction = name.startsWith('IMSIN') || name.startsWith('IMCSC');
  const reciprocal = name.startsWith('IMSEC') || name.startsWith('IMCSC');
  let a = sineFunction ? (hyperbolic ? sh * cosine : ch * sine) : ch * cosine;
  let b = sineFunction ? (hyperbolic ? ch * sine : sh * cosine) : (hyperbolic ? sh * sine : -sh * sine);
  if (reciprocal) [a, b] = divide(1, 0, a, b);
  if (!scale) return [a, b];
  const exponent = reciprocal ? -scale : scale;
  return [scaledExp(a, exponent), scaledExp(b, exponent)];
}

export function complexUnary(name: string, { real, imaginary, unit }: ComplexNumber): number | string {
  switch (name) {
    case 'IMABS': return finite(Math.hypot(real, imaginary));
    case 'IMREAL': return real;
    case 'IMAGINARY': return imaginary;
    case 'IMARGUMENT':
      if (!real && !imaginary) throw new FormulaError('#DIV/0!');
      return argument(real, imaginary);
    case 'IMCONJUGATE': return formatComplex(real, -imaginary, unit);
    case 'IMLN': case 'IMLOG10': case 'IMLOG2': {
      const base = name === 'IMLN' ? 1 : name === 'IMLOG10' ? Math.LN10 : Math.LN2;
      return formatComplex(logMagnitude(real, imaginary) / base, argument(real, imaginary) / base, unit);
    }
    case 'IMEXP': return formatComplex(scaledExp(Math.cos(imaginary), real), scaledExp(Math.sin(imaginary), real), unit);
  }
  const [x, y] = name === 'IMSQRT' ? principalRoot(real, imaginary)
    : name === 'IMTAN' || name === 'IMCOT' ? tangent(real, imaginary, name === 'IMCOT') : trig(name, real, imaginary);
  return formatComplex(x, y, unit);
}
