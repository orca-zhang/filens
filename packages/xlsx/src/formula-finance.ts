import { excelDateParts, excelDays360, excelDaysInYear, excelSerialFromTimestamp, excelYearFraction } from './excel-calendar';
import { discountedMeanPeriod, internalReturn, netPresentValue } from './formula-cash-flow';

export const annuityNames = new Set(['PMT', 'PV', 'FV', 'NPER', 'IPMT', 'PPMT', 'CUMIPMT', 'CUMPRINC', 'RATE']);
export const compoundRateArguments = new Map([['EFFECT', 2], ['NOMINAL', 2], ['PDURATION', 3], ['RRI', 3]]);
export const couponNames = new Set(['COUPDAYBS', 'COUPDAYS', 'COUPDAYSNC', 'COUPNCD', 'COUPNUM', 'COUPPCD']);
export const bondNames = new Set(['PRICE', 'YIELD', 'DURATION', 'MDURATION']);
export const discountSecurityNames = new Set(['ACCRINTM', 'DISC', 'INTRATE', 'PRICEDISC', 'RECEIVED', 'YIELDDISC']);
export const treasuryBillNames = new Set(['TBILLEQ', 'TBILLPRICE', 'TBILLYIELD']);
export const maturitySecurityNames = new Set(['PRICEMAT', 'YIELDMAT']);
export const oddBondDateCounts = new Map([['ODDFPRICE', 4], ['ODDFYIELD', 4], ['ODDLPRICE', 3], ['ODDLYIELD', 3]]);

export function dollarQuoteValue(quote: number, denominator: number, decimal: boolean): number {
  const whole = Math.trunc(quote), fraction = quote - whole;
  const scale = 10 ** Math.ceil(Math.log10(denominator));
  return whole + fraction * (decimal ? scale / denominator : denominator / scale);
}

export function discountSecurityValue(name: string, first: number, last: number, amount: number, other: number, basis: number,
  date1904?: boolean): number {
  if (first >= last || !(basis >= 0 && basis <= 4) || !(amount > 0 && other > 0)
    || !Number.isFinite(amount) || !Number.isFinite(other)) return NaN;
  const period = excelYearFraction(first, last, basis, date1904);
  switch (name) {
    case 'ACCRINTM': return amount * other * period;
    case 'DISC': return (other - amount) / other / period;
    case 'INTRATE': case 'YIELDDISC': return (other - amount) / amount / period;
    case 'PRICEDISC': return other * (1 - amount * period);
    case 'RECEIVED': return other * period < 1 ? amount / (1 - other * period) : NaN;
    default: return NaN;
  }
}

export function treasuryBillValue(name: string, settlement: number, maturity: number, quote: number, date1904?: boolean): number {
  const days = maturity - settlement;
  if (days <= 0 || days > 366 || !(quote > 0) || !Number.isFinite(quote)) return NaN;
  if (days >= 365) {
    const { year, month, day } = excelDateParts(settlement, date1904);
    const anniversary = Date.UTC(year + 1, month - 1, Math.min(day, monthEnd(year + 1, month, date1904)));
    if (maturity > excelSerialFromTimestamp(anniversary, date1904)) return NaN;
  }
  if (name === 'TBILLYIELD') return (100 - quote) / quote * 360 / days;
  const discount = quote * days / 360, price = 1 - discount;
  if (price <= 0) return NaN;
  if (name === 'TBILLPRICE') return 100 * price;
  if (days <= 182) return 365 * quote / (360 * price);
  const period = days / (days === 366 ? 366 : 365), gain = discount / price;
  // Rationalize the long-dated yield to preserve small discounts.
  return 2 * gain / (Math.sqrt(period * period + (2 * period - 1) * gain) + period);
}

export function compoundRateValue(name: string, values: number[]): number {
  const [rateOrPeriods, present, future] = values;
  if (!values.every(Number.isFinite) || rateOrPeriods <= 0) return NaN;
  if (name === 'EFFECT' || name === 'NOMINAL') {
    const periods = Math.trunc(present);
    if (periods < 1) return NaN;
    if (periods === 1) return rateOrPeriods;
    return name === 'EFFECT' ? Math.expm1(periods * Math.log1p(rateOrPeriods / periods))
      : periods * Math.expm1(Math.log1p(rateOrPeriods) / periods);
  }
  if (name === 'PDURATION' && (present <= 0 || future <= 0)) return NaN;
  if (present === future) return 0;
  if (present === 0) return NaN;
  if (future === 0) return -1;
  if (Math.sign(present) !== Math.sign(future)) return NaN;
  const change = (future - present) / present;
  // Keep small changes and avoid overflowing the ratio of distant values.
  const growth = Math.abs(change) < 0.5 ? Math.log1p(change) : Math.log(Math.abs(future)) - Math.log(Math.abs(present));
  if (name === 'PDURATION') return growth / Math.log1p(rateOrPeriods);
  return rateOrPeriods === 1 ? change : Math.expm1(growth / rateOrPeriods);
}

function monthEnd(year: number, month: number, date1904?: boolean): number {
  return !date1904 && year === 1900 && month === 2 ? 29 : new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function couponDate(position: number, day: number, endOfMonth: boolean, date1904?: boolean): number {
  const year = Math.floor(position / 12), month = position % 12 + 1;
  const last = monthEnd(year, month, date1904);
  return excelSerialFromTimestamp(Date.UTC(year, month - 1, 1), date1904) + (endOfMonth ? last : Math.min(day, last)) - 1;
}

function couponCalendar(anchor: number, frequency: number, date1904?: boolean) {
  const end = excelDateParts(anchor, date1904);
  const months = 12 / frequency;
  const anchorMonth = end.year * 12 + end.month - 1;
  const endOfMonth = end.day === monthEnd(end.year, end.month, date1904);
  const couponAt = (periods: number) => couponDate(anchorMonth - periods * months, end.day, endOfMonth, date1904);
  const preceding = (day: number) => {
    const start = excelDateParts(day, date1904);
    const period = Math.floor((anchorMonth - (start.year * 12 + start.month - 1)) / months);
    const previous = couponAt(period);
    return previous <= day ? { period, previous } : { period: period + 1, previous: couponAt(period + 1) };
  };
  return { couponAt, preceding };
}

function couponSchedule(settlement: number, maturity: number, frequency: number, basis: number, date1904?: boolean) {
  if (settlement >= maturity || (frequency !== 1 && frequency !== 2 && frequency !== 4) || !(basis >= 0 && basis <= 4)) return;
  const { couponAt, preceding } = couponCalendar(maturity, frequency, date1904);
  const { period: remaining, previous } = preceding(settlement);
  return { previous, next: couponAt(remaining - 1), remaining };
}

function couponPeriodDays(previous: number, next: number, frequency: number, basis: number, date1904?: boolean): number {
  // Excel uses Gregorian elapsed days for the total period but serial differences for accrual.
  return basis === 1 ? next - previous - Number(!date1904 && previous < 60 && next >= 60)
    : (basis === 3 ? 365 : 360) / frequency;
}

function couponAccruedDays(previous: number, settlement: number, basis: number, date1904?: boolean): number {
  // Coupon accrual shares YEARFRAC's February adjustment for US 30/360.
  if (basis === 0) return excelDays360(previous, settlement, 'yearfrac', date1904);
  if (basis === 4) return excelDays360(previous, settlement, 'european', date1904);
  return settlement - previous;
}

function usCouponPeriod(previous: number, next: number, date1904?: boolean): number {
  const februaryAdjustment = (serial: number) => {
    const date = excelDateParts(serial, date1904);
    return date.month === 2 && date.day === monthEnd(date.year, date.month, date1904) ? 30 - date.day : 0;
  };
  return excelDays360(previous, next, 'european', date1904) + februaryAdjustment(next) - februaryAdjustment(previous);
}

function shiftCoupon(day: number, months: number, date1904?: boolean, endOfMonth = false): number {
  const date = excelDateParts(day, date1904);
  return couponDate(date.year * 12 + date.month - 1 + months, date.day, endOfMonth, date1904);
}

function rolledCoupon(anchor: number, periods: number, frequency: number, date1904?: boolean): number {
  const months = 12 / frequency, step = Math.sign(periods);
  if (!date1904 && anchor === 0 && periods) {
    anchor = shiftCoupon(anchor, step * months, date1904);
    periods -= step;
  }
  // Two calendar cycles reach the shortest month even when the first February is a leap month.
  for (let index = 0; index < 2 * frequency && periods && excelDateParts(anchor, date1904).day > 28; index++) {
    anchor = shiftCoupon(anchor, step * months, date1904);
    periods -= step;
  }
  return shiftCoupon(anchor, periods * months, date1904);
}

export function oddLastBondValue(name: string, settlement: number, maturity: number, lastInterest: number, rate: number,
  quote: number, redemption: number, frequency: number, basis: number, date1904?: boolean): number {
  const price = name === 'ODDLPRICE';
  if (!(lastInterest < settlement && settlement < maturity && rate >= 0 && redemption >= 0 && (price ? quote >= 0 : quote > 0))
    || ![rate, quote, redemption].every(Number.isFinite)) return NaN;
  const schedule = couponSchedule(lastInterest, maturity, frequency, basis, date1904);
  if (!schedule) return NaN;
  const months = 12 / frequency, count = schedule.remaining;
  // In the 1900 date system, day zero rolls from the end of December.
  const anchor = !date1904 && lastInterest === 0 ? { year: 1899, month: 12, day: 31 } : excelDateParts(lastInterest, date1904);
  const settle = excelDateParts(settlement, date1904);
  const estimate = Math.floor(((settle.year - anchor.year) * 12 + settle.month - anchor.month) / months);
  const current = estimate + Number(rolledCoupon(lastInterest, estimate, frequency, date1904) < settlement);
  const days = (first: number, last: number) => Math.max(0, couponAccruedDays(first, last, basis, date1904));
  const length = basis === 0 ? (first: number, last: number) => usCouponPeriod(first, last, date1904) : days;
  const finalStart = rolledCoupon(lastInterest, count - 1, frequency, date1904);
  const finalEnd = shiftCoupon(finalStart, months, date1904), finalLength = length(finalStart, finalEnd);
  const total = count - 1 + Math.max(0, length(finalStart, maturity)) / finalLength;
  let accrued = total, remaining = 0;
  if (current <= count) {
    let previous = rolledCoupon(lastInterest, current - 1, frequency, date1904);
    let next = shiftCoupon(previous, months, date1904);
    const period = length(previous, next);
    accrued = current - 1 + days(previous, settlement) / period;
    remaining = days(settlement, Math.min(maturity, next)) / period;
    if (current < count) {
      remaining += days(finalStart, Math.min(maturity, finalEnd)) / finalLength;
      // A US 30/360 full period can use different numerator and denominator adjustments at month-end.
      if (basis === 0 && anchor.day >= 28) {
        for (let index = current + 1; index < count; index++) {
          previous = next;
          next = shiftCoupon(previous, months, date1904);
          remaining += days(previous, next) / length(previous, next);
        }
      } else remaining += count - current - 1;
    }
  }
  const coupon = 100 * (rate / frequency), payment = redemption + coupon * total, interest = coupon * accrued;
  if (price) return payment / (1 + quote / frequency * remaining) - interest;
  const dirtyPrice = quote + interest;
  return (payment - dirtyPrice) / dirtyPrice * frequency / remaining;
}

export function oddFirstBondValue(name: string, settlement: number, maturity: number, issue: number, firstCoupon: number,
  rate: number, quote: number, redemption: number, frequency: number, basis: number, date1904?: boolean): number {
  const price = name === 'ODDFPRICE';
  if (!(issue < settlement && settlement < firstCoupon && firstCoupon < maturity && rate >= 0 && redemption >= 0
    && (price ? quote >= 0 : quote > 0)) || ![rate, quote, redemption].every(Number.isFinite)) return NaN;
  const regular = couponSchedule(firstCoupon, maturity, frequency, basis, date1904);
  if (!regular || (price && regular.previous !== firstCoupon)) return NaN;
  const { couponAt, preceding } = couponCalendar(firstCoupon, frequency, date1904);
  const { previous, period } = preceding(settlement);
  const next = couponAt(period - 1);
  const days = (first: number, last: number) => Math.max(0, couponAccruedDays(first, last, basis, date1904));
  const length = couponPeriodDays(previous, next, frequency, basis, date1904);
  const lifetime = days(issue, firstCoupon);
  const coupon = 100 * (rate / frequency);
  let firstPeriod = days(settlement, firstCoupon) / length;
  let firstAmount = lifetime / length, elapsed = days(issue, settlement) / length;
  let regularCount = regular.remaining;
  if (lifetime >= length) {
    const { period: issuePeriod } = preceding(issue);
    const months = 12 / frequency;
    const first = excelDateParts(firstCoupon, date1904), settle = excelDateParts(settlement, date1904);
    const rolled = (index: number) => rolledCoupon(firstCoupon, -index, frequency, date1904);
    const issueEnd = rolled(issuePeriod - 1);
    const fraction = (first: number, last: number, start: number, end: number) =>
      days(first, last) / (basis === 1 ? days(start, end) : length);
    firstAmount = issuePeriod - 1 + fraction(issue, issueEnd, rolled(issuePeriod), issueEnd);
    // A date rolled back through February may be earlier than the corresponding scheduled coupon.
    const beginPeriod = issuePeriod - Number(issue > issueEnd);
    const beginStart = rolled(beginPeriod), beginEnd = rolled(beginPeriod - 1);
    if (settlement <= beginEnd) {
      elapsed = fraction(issue, settlement, beginStart, beginEnd);
    } else {
      const settlePeriod = period - Number(settlement >= rolled(period - 1));
      const start = rolled(settlePeriod);
      elapsed = fraction(issue, beginEnd, beginStart, beginEnd) + fraction(start, settlement, start, rolled(settlePeriod - 1));
      if (basis === 1) elapsed += beginPeriod - settlePeriod - 1;
      else if (basis !== 0 || first.day < 28) elapsed += days(beginEnd, start) / length;
      else {
        // US 30/360 month-end adjustments need the dates of the intervening coupons.
        let end = start;
        for (let index = settlePeriod + 1; index < beginPeriod; index++) {
          const earlier = shiftCoupon(end, -months, date1904);
          elapsed += days(earlier, end) / length;
          end = earlier;
        }
      }
    }
    const untilNext = basis === 2 || basis === 3 ? days(settlement, next) : length - couponAccruedDays(previous, settlement, basis, date1904);
    const endOfMonth = first.day === monthEnd(first.year, first.month, date1904)
      || (first.month !== 2 && first.day > 28 && settle.day === monthEnd(settle.year, settle.month, date1904));
    const start = shiftCoupon(settlement, 0, date1904, endOfMonth);
    const distance = (first.year - settle.year) * 12 + first.month - settle.month;
    let full = Math.floor(distance / months);
    if (full && distance % months === 0) {
      const candidate = endOfMonth ? shiftCoupon(start, distance, date1904, true) : rolledCoupon(start, full, frequency, date1904);
      if (candidate >= firstCoupon) full--;
    }
    firstPeriod = full + Number(settlement < start) + untilNext / length;
  } else {
    regularCount = couponCalendar(maturity, frequency, date1904).preceding(settlement).period - 1;
  }
  const flows = [{ amount: redemption, first: firstPeriod + regularCount, count: 1 }];
  if (coupon && regularCount) flows.unshift({ amount: coupon, first: firstPeriod + 1, count: regularCount });
  if (coupon && firstAmount) flows.unshift({ amount: coupon * firstAmount, first: firstPeriod, count: 1 });
  const interest = coupon * elapsed;
  if (price) return netPresentValue(flows, quote / frequency, 0) - interest;
  flows.unshift({ amount: -(quote + interest), first: 0, count: 1 });
  return internalReturn(flows, 0.05 / frequency) * frequency;
}

export function maturitySecurityValue(name: string, settlement: number, maturity: number, issue: number, rate: number, quote: number,
  basis: number, date1904?: boolean): number {
  if (issue > settlement || settlement >= maturity || !(basis >= 0 && basis <= 4)
    || !(rate >= 0 && (name === 'PRICEMAT' ? quote >= 0 : quote > 0)) || !Number.isFinite(rate) || !Number.isFinite(quote)) return NaN;
  // Excel uses the issue-to-settlement year basis for all three day counts.
  const year = excelDaysInYear(issue, settlement, basis, date1904);
  const elapsed = couponAccruedDays(issue, settlement, basis, date1904);
  const lifetime = couponAccruedDays(issue, maturity, basis, date1904);
  const accrued = 100 * rate * elapsed / year, remaining = (lifetime - elapsed) / year;
  if (name === 'PRICEMAT') return (100 + 100 * rate * lifetime / year) / (1 + remaining * quote) - accrued;
  return (100 - quote + 100 * rate * remaining) / (quote + accrued) / remaining;
}

export function accruedCouponValue(issue: number, firstInterest: number, settlement: number, rate: number, par: number,
  frequency: number, basis: number, accrueAll: boolean, date1904?: boolean): number {
  if (issue >= settlement || (frequency !== 1 && frequency !== 2 && frequency !== 4) || !(basis >= 0 && basis <= 4)
    || !(rate > 0 && par > 0) || !Number.isFinite(rate) || !Number.isFinite(par)) return NaN;
  const { couponAt, preceding } = couponCalendar(firstInterest, frequency, date1904);
  const { period, previous } = accrueAll && settlement > firstInterest ? preceding(settlement) : { period: 1, previous: couponAt(1) };
  let periods = couponAccruedDays(Math.max(issue, previous), settlement, basis, date1904)
    / couponPeriodDays(previous, couponAt(period - 1), frequency, basis, date1904);
  if (issue < previous) {
    const { period: issuePeriod, previous: start } = preceding(issue);
    // Whole coupons need only their count. Measure the stub containing the issue date separately.
    if (accrueAll) periods += issuePeriod - period - Number(issue > start);
    if (issue > start) {
      const end = couponAt(issuePeriod - 1);
      const length = basis === 0 ? usCouponPeriod(start, end, date1904)
        : basis === 2 ? excelDays360(start, end, 'yearfrac', date1904) : couponPeriodDays(start, end, frequency, basis, date1904);
      periods += couponAccruedDays(issue, end, basis, date1904) / length;
    }
  }
  return par * rate * periods / frequency;
}

export function couponValue(name: string, settlement: number, maturity: number, frequency: number, basis: number,
  date1904?: boolean): number {
  const schedule = couponSchedule(settlement, maturity, frequency, basis, date1904);
  if (!schedule) return NaN;
  const { previous, next, remaining } = schedule;
  if (name === 'COUPNUM') return remaining;
  if (name === 'COUPPCD') return previous;
  if (name === 'COUPNCD') return next;
  if (name === 'COUPDAYS') return couponPeriodDays(previous, next, frequency, basis, date1904);
  if (name === 'COUPDAYBS') {
    // The 1900 epoch's synthetic day zero accrues no days before settlement.
    return !date1904 && settlement === 0 ? 0 : couponAccruedDays(previous, settlement, basis, date1904);
  }
  if (basis === 0) return usCouponPeriod(previous, next, date1904) - couponAccruedDays(previous, settlement, basis, date1904);
  return basis === 4 ? excelDays360(settlement, next, 'european', date1904) : next - settlement;
}

export function bondValue(name: string, settlement: number, maturity: number, rate: number, quote: number,
  redemption: number, frequency: number, basis: number, date1904?: boolean): number {
  if (!(rate >= 0 && redemption > 0 && (name === 'YIELD' ? quote > 0 : quote >= 0))
    || ![rate, quote, redemption].every(Number.isFinite)) return NaN;
  const schedule = couponSchedule(settlement, maturity, frequency, basis, date1904);
  if (!schedule) return NaN;
  const { previous, next, remaining } = schedule;
  const days = couponPeriodDays(previous, next, frequency, basis, date1904);
  const elapsed = couponAccruedDays(previous, settlement, basis, date1904) / days;
  const fraction = 1 - elapsed;
  const coupon = rate / frequency * 100, accrued = coupon * elapsed, lastPeriod = fraction + remaining - 1;
  const periodRate = quote / frequency;
  if (remaining === 1) {
    // Excel discounts the final payment with simple interest for clean price and yield.
    if (name === 'PRICE') return (redemption + coupon) / (1 + periodRate * fraction) - accrued;
    if (name === 'YIELD') {
      const daysToRedemption = couponAccruedDays(settlement, next, basis, date1904);
      // For one remaining payment, YIELD uses actual period days on all three actual bases.
      const daysInPeriod = basis === 0 || basis === 4 ? days : couponPeriodDays(previous, next, frequency, 1, date1904);
      const dirtyPrice = quote + coupon * elapsed * days / daysInPeriod;
      return ((redemption + coupon) / dirtyPrice - 1) * frequency * daysInPeriod / daysToRedemption;
    }
  }
  const flows = [{ amount: redemption, first: lastPeriod, count: 1 }];
  if (coupon) flows.unshift({ amount: coupon, first: fraction, count: remaining });
  if (name === 'PRICE') return netPresentValue(flows, periodRate, 0) - accrued;
  if (name === 'YIELD') {
    flows.unshift({ amount: -(quote + accrued), first: 0, count: 1 });
    return internalReturn(flows, 0.05 / frequency) * frequency;
  }
  const duration = discountedMeanPeriod(flows, periodRate) / frequency;
  return name === 'MDURATION' ? duration / (1 + periodRate) : duration;
}

function accrual(rate: number, periods: number): { factor: number; series: number } {
  if (rate === 0) return { factor: 1, series: periods };
  if (periods === 0) return { factor: 1, series: 0 };
  if (rate < -1) {
    const factor = (1 + rate) ** periods;
    return { factor, series: (factor - 1) / rate };
  }
  const exponent = periods * Math.log1p(rate);
  return { factor: Math.exp(exponent), series: Math.expm1(exponent) / rate };
}

function payment(rate: number, periods: number, present: number, future: number, timing: number): number {
  if (rate < -1 || periods === 0) return NaN;
  // Discount long schedules so an overflowing growth factor never divides itself.
  if (rate * periods > 0) {
    const { factor, series } = accrual(rate, -periods);
    return (present + future * factor) / (timing * series);
  }
  const { factor, series } = accrual(rate, periods);
  return -(present * factor + future) / (timing * series);
}

export function annuityValue(name: string, values: number[]): number {
  if (!values.every(Number.isFinite)) return NaN;
  const [rate, second, third, fourth = 0, fifth = 0, sixth = 0] = values;
  const due = Boolean(fifth), timing = due ? 1 + rate : 1;
  switch (name) {
    case 'RATE': {
      const [periods, periodic, present, future = 0, , guess = 0.1] = values;
      if (periods <= 0) return NaN;
      // Combine payments with the matching endpoint before discounting the schedule.
      const flows = [
        { amount: present + (due ? periodic : 0), first: 0, count: 1 },
        { amount: periods < 1 ? -periodic : periodic, first: Math.min(1, periods), count: Math.abs(periods - 1) },
        { amount: future + (due ? 0 : periodic), first: periods, count: 1 }
      ].filter(({ amount, count }) => amount !== 0 && count !== 0);
      return internalReturn(flows, guess);
    }
    case 'PV': {
      const { factor, series } = accrual(rate, -second);
      return third * timing * series - fourth * factor;
    }
    case 'FV': {
      const { factor, series } = accrual(rate, second);
      return -(fourth * factor + third * timing * series);
    }
    case 'NPER': {
      const balance = third + fourth;
      if (balance === 0) return 0;
      if (rate === 0) return -balance / second;
      const present = second * timing + rate * third;
      const change = -rate * balance / present;
      const logarithm = Math.abs(change) < 0.5 ? Math.log1p(change) : Math.log((second * timing - rate * fourth) / present);
      return logarithm / Math.log1p(rate);
    }
    case 'PMT': return payment(rate, second, third, fourth, timing);
    case 'IPMT': case 'PPMT': {
      const period = second, periods = third, present = fourth, future = fifth, inAdvance = Boolean(sixth);
      if (period < 1 || period > periods || rate < -1) return NaN;
      const multiplier = inAdvance ? 1 + rate : 1;
      const periodic = payment(rate, periods, present, future, multiplier);
      if (!Number.isFinite(periodic)) return NaN;
      if (rate === 0 || (inAdvance && period === 1)) return name === 'IPMT' ? 0 : periodic;
      if (rate > 0 && (period > 1 || name === 'PPMT')) {
        // Discount the remaining payments to avoid losing small principal amounts or overflowing the balance.
        const { factor, series } = accrual(rate, period - 1 - periods);
        const futureInterest = future * rate / multiplier;
        return name === 'PPMT' ? (periodic - futureInterest) * factor : futureInterest * factor - periodic * rate * series;
      }
      const { factor, series } = accrual(rate, period - 1);
      const interest = -(present * factor + periodic * multiplier * series) * rate / multiplier;
      return name === 'IPMT' ? interest : periodic - interest;
    }
    case 'CUMIPMT': case 'CUMPRINC': {
      const periods = second, present = third, first = Math.floor(fourth), last = Math.floor(fifth);
      if (rate <= 0 || present <= 0 || first < 1 || last < first || last > periods || (sixth !== 0 && sixth !== 1)) return NaN;
      const periodic = payment(rate, periods, present, 0, sixth ? 1 + rate : 1);
      const firstInAdvance = sixth === 1 && first === 1, count = last - first + 1;
      const log = Math.log1p(rate);
      // Principal increases geometrically after the first payment in advance.
      const fraction = Math.exp((last - sixth - periods) * log)
        * Math.expm1(-(count - Number(firstInAdvance)) * log) / Math.expm1(-periods * log);
      const principal = (firstInAdvance ? periodic : 0) - present * fraction;
      return name === 'CUMPRINC' ? principal : periodic * count - principal;
    }
    default: return NaN;
  }
}
