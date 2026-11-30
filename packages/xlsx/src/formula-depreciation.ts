import { FormulaError } from './formula-array';
import { excelDateParts, excelDays360, excelDaysInYear } from './excel-calendar';

export const depreciationArguments = new Map<string, [number, number]>([
  ['SLN', [3, 3]], ['SYD', [4, 4]], ['DB', [4, 5]], ['DDB', [4, 5]], ['VDB', [5, 7]]
]);

export function datedDepreciationValue(degressive: boolean, cost: number, purchased: number, firstPeriod: number,
  salvage: number, period: number, rate: number, basis: number, date1904?: boolean): number {
  if (![cost, salvage, period, rate].every(Number.isFinite) || !(salvage >= 0 && salvage < cost && purchased < firstPeriod
    && rate >= 0 && period >= 0 && basis >= 0 && basis <= 4 && basis !== 2)) return NaN;
  if (rate === 0) return 0;
  const usefulLife = 1 / rate, life = Math.ceil(usefulLife);
  if (degressive && (usefulLife < 3 || (usefulLife > 4 && usefulLife < 5))) return NaN;
  if (period > life) return 0;
  const coefficient = life <= 4 ? 1.5 : life <= 6 ? 2 : 2.5;
  const annualRate = degressive ? rate * coefficient : rate;
  const available = cost - salvage;
  const year = excelDaysInYear(purchased, purchased, basis, date1904);
  const february29 = (serial: number) => {
    const { month, day } = excelDateParts(serial, date1904);
    return Number(month === 2 && day === 29);
  };
  const days = basis === 0 || basis === 4 ? excelDays360(purchased, firstPeriod, basis === 0 ? 'yearfrac' : 'european', date1904)
    : firstPeriod - february29(firstPeriod) - purchased + february29(purchased);
  const first = Math.min(available, cost * (annualRate * (days === 0 ? 1 : days / year)));
  const years = Math.trunc(period);
  if (!degressive) {
    if (period === 0) return first;
    const annual = cost * rate;
    return years === 0 ? annual : Math.max(0, Math.min(annual, available - first - annual * (years - 1)));
  }

  const opening = Math.round(first);
  if (period === 0) return opening;
  // The degressive schedule halves the remaining cost in its penultimate depreciation period.
  const halfPeriod = life - (days === 0 ? 3 : 2);
  if (!years || years > halfPeriod + 1) return 0;
  const balance = bookValue(cost - opening, Math.log1p(-annualRate), Math.min(years, halfPeriod) - 1)
    * (years > halfPeriod ? 0.5 : 1);
  if (balance < salvage) return 0;
  const amount = balance * (years < halfPeriod ? annualRate : years === halfPeriod ? 0.5 : 1);
  // Excel rounds the calculated depreciation, but only the opening rounding changes later book values.
  return Math.round(Number(amount.toPrecision(15)));
}

export function depreciationValue(name: string, values: number[]): number {
  if (!values.every(Number.isFinite)) return NaN;
  const [cost, salvage, life, period, option] = values;
  const basis = cost - salvage;
  if (name === 'SLN') {
    if (life === 0) throw new FormulaError('#DIV/0!');
    return basis / life;
  }
  if (name === 'SYD') {
    if (period <= 0 || period > life) return NaN;
    return basis / life * (2 * ((life - period + 1) / (life + 1)));
  }
  if (name === 'DB') return fixedDecline(cost, salvage, life, period, option ?? 12);
  if (cost < 0 || salvage < 0 || salvage > cost || life <= 0) return NaN;
  if (name === 'DDB') {
    const factor = option ?? 2;
    if (period < 1 || period > life || factor <= 0) return NaN;
    const rate = Math.min(1, factor / life);
    const book = bookValue(cost, Math.log1p(-rate), period - 1);
    return Math.max(0, Math.min(book * rate, book - salvage));
  }
  return variableDecline(cost, salvage, life, period, option, values[5] ?? 2, Boolean(values[6]));
}

function fixedDecline(cost: number, salvage: number, life: number, period: number, months: number): number {
  const year = Math.trunc(period), years = Math.trunc(life), firstMonths = Math.trunc(months);
  if (cost <= 0 || salvage < 0 || life <= 0 || year < 1 || months <= 0 || months >= 13 ||
    year > years + Number(firstMonths < 12)) return NaN;
  const unrounded = 1 - (salvage / cost) ** (1 / life);
  const rate = Math.sign(unrounded) * Math.round(Math.abs(unrounded) * 1000) / 1000;
  const first = cost * (rate * firstMonths / 12);
  if (year === 1) return first;
  const balance = (cost - first) * (1 - rate) ** (year - 2);
  return balance * rate * (year > years ? (12 - firstMonths) / 12 : 1);
}

function bookValue(cost: number, logDecay: number, elapsed: number): number {
  return elapsed === 0 ? cost : cost * Math.exp(logDecay * elapsed);
}

function variableDecline(cost: number, salvage: number, life: number, start: number, end: number, factor: number, noSwitch: boolean): number {
  if (start < 0 || end < start || end > life || factor <= 0) return NaN;
  if (start === end || cost === salvage) return 0;
  const rate = Math.min(1, factor / life);
  const logDecay = Math.log1p(-rate);
  const loss = (elapsed: number, count: number) => {
    if (count <= 0) return 0;
    const balance = bookValue(cost, logDecay, elapsed);
    return Math.max(0, Math.min(balance * -Math.expm1(logDecay * count), balance - salvage));
  };
  const decline = (from: number, to: number) => {
    const first = Math.ceil(from), last = Math.floor(to);
    if (first > last) return loss(last, 1) * (to - from);
    return loss(Math.floor(from), 1) * (first - from) + loss(first, last - first) + loss(last, 1) * (to - last);
  };
  if (noSwitch) return decline(start, end);

  const straight = (elapsed: number) => Math.max(0, bookValue(cost, logDecay, elapsed) - salvage) / (life - elapsed);
  const last = Math.ceil(end) - 1;
  const useStraight = (elapsed: number) => straight(elapsed) > loss(elapsed, 1);
  if (useStraight(0)) return straight(0) * (end - start);
  if (rate === 1 || last <= 0) return decline(start, end);

  // Before the salvage floor, the straight-line crossover satisfies
  // 1 - salvage / book(elapsed) - rate * (life - elapsed) > 0.
  // The expression is concave, so look for its first crossing before its peak.
  const peak = salvage === 0 ? last : (Math.log(cost) - Math.log(salvage) + Math.log(rate / -logDecay)) / -logDecay;
  const probe = Math.min(last, Math.max(0, Math.floor(peak)));
  let high = useStraight(probe) ? probe : Math.min(last, probe + 1);
  if (!useStraight(high)) {
    if (!useStraight(last)) return decline(start, end);
    high = last;
  }
  let low = 0;
  while (high - low > 1) {
    const middle = Math.floor(low + (high - low) / 2);
    if (middle <= low || middle >= high) break;
    if (useStraight(middle)) high = middle;
    else low = middle;
  }
  const before = start < high ? decline(start, high) : 0;
  return before + straight(high) * (end - Math.max(start, high));
}
