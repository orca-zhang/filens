const rootPi = Math.sqrt(Math.PI);
const root2Pi = Math.sqrt(2 * Math.PI);
const logRoot2Pi = Math.log(root2Pi);

function smallErf(x: number): number {
  const square = x * x;
  let term = 1, sum = 1;
  // Positive-term series for the lower incomplete gamma function at shape 1/2.
  for (let n = 1; term > Number.EPSILON * sum; n++) {
    term *= square / (n + 0.5);
    sum += term;
  }
  return 2 * x / rootPi * Math.exp(-square) * sum;
}

function scaledErfc(x: number): number {
  const square = x * x;
  if (x < 1.5) return Math.exp(square) * (1 - smallErf(x));
  // Lentz's continued fraction for the upper incomplete gamma function.
  let b = square + 0.5, c = Infinity, d = 1 / b, product = d;
  for (let n = 1; n <= 128; n++) {
    const term = -n * (n - 0.5);
    b += 2;
    c = b + term / c;
    d = 1 / (b + term * d);
    const factor = c * d;
    product *= factor;
    if (Math.abs(factor - 1) <= 2 * Number.EPSILON) break;
  }
  return x / rootPi * product;
}

function erfcPositive(x: number): number {
  if (x < 1.5) return 1 - smallErf(x);
  return x >= 28 ? 0 : Math.exp(-x * x + Math.log(scaledErfc(x)));
}

export function erf(value: number): number {
  const x = Math.abs(value);
  const magnitude = x < 1.5 ? smallErf(x) : 1 - erfcPositive(x);
  return value < 0 ? -magnitude : magnitude;
}

export function erfc(value: number): number {
  const tail = erfcPositive(Math.abs(value));
  return value < 0 ? 2 - tail : tail;
}

export function erfDifference(lower: number, upper: number): number {
  const width = upper - lower;
  if (Math.abs(width) * Math.max(1, Math.abs(lower), Math.abs(upper)) < 1e-3) {
    // Integrate the density over narrow intervals to avoid cancellation.
    const middle = lower + width / 2;
    return width * ((Math.exp(-lower * lower) + 4 * Math.exp(-middle * middle) + Math.exp(-upper * upper)) / (3 * rootPi));
  }
  // Subtract complementary tails when both ordinary erf values round to one.
  if (lower >= 1.5 && upper >= 1.5) return erfcPositive(lower) - erfcPositive(upper);
  if (lower <= -1.5 && upper <= -1.5) return erfcPositive(-upper) - erfcPositive(-lower);
  return erf(upper) - erf(lower);
}

export function normalCdf(x: number): number {
  if (Math.abs(x) < 1) return 0.5 + erf(x * Math.SQRT1_2) / 2;
  const tail = Math.abs(x) >= 39 ? 0 : Math.exp(normalLogTail(Math.abs(x)));
  return x < 0 ? tail : 1 - tail;
}

export function normalLogTail(x: number): number {
  return -x * (x / 2) + Math.log(scaledErfc(x * Math.SQRT1_2) / 2);
}

export function normalDensity(x: number, deviation: number, logInput: number): number {
  return Math.exp(-x * (x / 2) - Math.log(deviation) - logInput - logRoot2Pi);
}

export function normalQuantile(probability: number): number {
  const tail = Math.min(probability, 1 - probability);
  const central = tail > 0.25, target = central ? 0.5 - tail : Math.log(tail);
  let x = central ? target * root2Pi : Math.sqrt(-2 * target);
  for (let i = 0; i < 12; i++) {
    const t = x * Math.SQRT1_2, square = x * (x / 2);
    let step;
    if (central) {
      step = (target - smallErf(t) / 2) * (root2Pi * Math.exp(square));
    } else {
      // Use the log tail and the tail-to-density ratio to avoid underflow.
      const scaled = scaledErfc(t) / 2;
      step = (Math.log(scaled) - square - target) * (root2Pi * scaled);
    }
    const next = x + step;
    if (next === x) break;
    x = next;
  }
  return probability < 0.5 ? -x : x;
}
