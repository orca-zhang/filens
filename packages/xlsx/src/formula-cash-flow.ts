export interface CashFlow {
  amount: number;
  first: number;
  count: number;
}

// Sum 1 + exp(-decay) + ... + exp(-(count - 1) * decay).
function discounts(decay: number, count: number): number {
  if (count === 1) return 1;
  return decay ? Math.expm1(-decay * count) / Math.expm1(-decay) : count;
}

function discountWeight(flow: CashFlow, log: number, origin: number): number {
  const nearest = log > 0 ? flow.first + flow.count - 1 : flow.first;
  return Math.exp(log * (nearest - origin)) * discounts(Math.abs(log), flow.count);
}

export function netPresentValue(flows: CashFlow[], rate: number, firstPeriod = 1): number {
  if (rate < -1) {
    const factor = 1 / (1 + rate);
    return flows.reduce((sum, flow) => sum + flow.amount * factor ** (flow.first + firstPeriod)
      * (1 - factor ** flow.count) / (1 - factor), 0);
  }
  const log = -Math.log1p(rate);
  if (!flows.length) return 0;
  const last = flows[flows.length - 1];
  const origin = log > 0 ? last.first + last.count - 1 : flows[0].first;
  const value = flows.reduce((sum, flow) => sum + flow.amount * discountWeight(flow, log, origin), 0);
  return value === 0 ? 0 : value * Math.exp(log * (origin + firstPeriod));
}

export function discountedMeanPeriod(flows: CashFlow[], rate: number): number {
  return discountedSide(flows)(-Math.log1p(rate)).period;
}

export function modifiedReturn(flows: CashFlow[], periods: number, finance: number, reinvest: number): number {
  // Work in logarithms so long schedules can still produce a finite annualized return.
  const total = (positive: boolean, rate: number) => {
    const terms = flows.filter(flow => (flow.amount > 0) === positive);
    const log = -Math.log1p(rate), last = terms[terms.length - 1];
    const origin = log > 0 ? last.first + last.count - 1 : terms[0].first;
    let sum = 0;
    for (const term of terms) sum += Math.abs(term.amount) * discountWeight(term, log, origin);
    return Math.log(sum) + log * (origin - (positive ? periods - 1 : 0));
  };
  if (finance <= -1 || reinvest <= -1) return NaN;
  return Math.expm1((total(true, reinvest) - total(false, finance)) / (periods - 1));
}

export function internalReturn(flows: CashFlow[], guess: number, matchGuessSign = false): number {
  if (!(guess > -1) || !Number.isFinite(guess)) return NaN;
  if (!flows.length) return guess;
  const positive = flows.filter(flow => flow.amount > 0), negative = flows.filter(flow => flow.amount < 0);
  if (!positive.length || !negative.length) return NaN;
  const gains = discountedSide(positive), losses = discountedSide(negative);

  // Excel's dated return can require an initial guess on the same side of zero as the root.
  const minimum = matchGuessSign && guess < 0 ? 0 : -Infinity;
  const maximum = matchGuessSign && guess >= 0 ? 0 : Infinity;
  let log = -Math.log1p(guess), previous: { log: number; value: number } | undefined;
  let bracket: { lower: number; upper: number; lowerSign: number } | undefined;
  for (let iteration = 0; iteration < 64; iteration++) {
    const gain = gains(log), loss = losses(log);
    const value = gain.value - loss.value, slope = gain.period - loss.period;
    const step = value / slope;
    if (value === 0 || (Math.abs(value) <= 1e-13 && Math.abs(step) <= 1e-11)) return Math.expm1(-log);
    const sign = Math.sign(value);
    if (bracket) {
      if (sign === bracket.lowerSign) bracket.lower = log;
      else bracket.upper = log;
    } else if (previous && sign !== Math.sign(previous.value)) {
      bracket = log < previous.log ? { lower: log, upper: previous.log, lowerSign: sign }
        : { lower: previous.log, upper: log, lowerSign: -sign };
    }
    const next = Math.max(minimum, Math.min(maximum, log - Math.max(-1, Math.min(1, step))));
    previous = { log, value };
    if (bracket) {
      const { lower, upper } = bracket;
      const width = upper - lower;
      log = next > lower + width / 8 && next < upper - width / 8 ? next : lower + width / 2;
    } else if (Number.isFinite(step) && next !== log && Math.abs(next) < 710) {
      log = log * next < 0 ? 0 : next;
    } else {
      break;
    }
  }
  return NaN;
}

function discountedSide(flows: CashFlow[]) {
  const first = flows[0].first, tail = flows[flows.length - 1], last = tail.first + tail.count - 1;
  let largest = 0;
  for (const flow of flows) largest = Math.max(largest, Math.abs(flow.amount));
  const scale = Math.log(largest);

  // Independent scaling keeps the derivative useful when a long schedule discounts one side to zero.
  return (log: number) => {
    const origin = log > 0 ? last : first, decay = Math.abs(log);
    let total = 0, periods = 0;
    for (const flow of flows) {
      const { first, count } = flow;
      const term = Math.abs(flow.amount) / largest * discountWeight(flow, log, origin);
      const mean = decay * count < 0.001
        ? (count - 1) / 2 - (decay * count) * (count - 1 / count) / 12
        : 1 / Math.expm1(decay) - count / Math.expm1(decay * count);
      const period = log > 0 ? first + count - 1 - mean : first + mean;
      total += term;
      periods += term * (period - origin);
    }
    return { value: scale + Math.log(total) + log * origin, period: origin + periods / total };
  };
}
