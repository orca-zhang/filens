/*!
 * Umm al-Qura month length data from .NET 10.
 *
 * The MIT License (MIT)
 *
 * Copyright (c) .NET Foundation and Contributors
 *
 * All rights reserved.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { dayMilliseconds } from './excel-calendar';

const firstDay = Date.UTC(1900, 3, 30);
const firstYear = 1318;
// One bit per month, starting with Muharram at the least significant bit. Set bits mean 30 days.
// https://github.com/dotnet/runtime/blob/v10.0.0/src/libraries/System.Private.CoreLib/src/System/Globalization/UmAlQuraCalendar.cs
const monthLengths = [
  0x2ea, 0x6e9, 0xed2, 0xea4, 0xd4a, 0xa96, 0x536, 0xab5, 0xdaa, 0xba4, 0xb49, 0xa93,
  0x52b, 0xa57, 0x4b6, 0xab5, 0x5aa, 0xd55, 0xd2a, 0xa56, 0x4ae, 0x95d, 0x2ec, 0x6d5,
  0x6aa, 0x555, 0x4ab, 0x95b, 0x2ba, 0x575, 0xbb2, 0x764, 0x749, 0x655, 0x2ab, 0x55b,
  0xada, 0x6d4, 0xec9, 0xd92, 0xd25, 0xa4d, 0x2ad, 0x56d, 0xb6a, 0xb52, 0xaa5, 0xa4b,
  0x497, 0x937, 0x2b6, 0x575, 0xd6a, 0xd52, 0xa96, 0x92d, 0x25d, 0x4dd, 0xada, 0x5d4,
  0xda9, 0xd52, 0xaaa, 0x4d6, 0x9b6, 0x374, 0x769, 0x752, 0x6a5, 0x54b, 0xaab, 0x55a,
  0xad5, 0xdd2, 0xda4, 0xd49, 0xa95, 0x52d, 0xa5d, 0x55a, 0xad5, 0x6aa, 0x695, 0x52b,
  0xa57, 0x4ae, 0x976, 0x56c, 0xb55, 0xaaa, 0xa55, 0x4ad, 0x95d, 0x2da, 0x5d9, 0xdb2,
  0xba4, 0xb4a, 0xa55, 0x2b5, 0x575, 0xb6a, 0xbd2, 0xbc4, 0xb89, 0xa95, 0x52d, 0x5ad,
  0xb6a, 0x6d4, 0xdc9, 0xd92, 0xaa6, 0x956, 0x2ae, 0x56d, 0x36a, 0xb55, 0xaaa, 0x94d,
  0x49d, 0x95d, 0x2ba, 0x5b5, 0x5aa, 0xd55, 0xa9a, 0x92e, 0x26e, 0x55d, 0xada, 0x6d4,
  0x6a5, 0x54b, 0xa97, 0x54e, 0xaae, 0x5ac, 0xba9, 0xd92, 0xb25, 0x64b, 0xcab, 0x55a,
  0xb55, 0x6d2, 0xea5, 0xe4a, 0xa95, 0x52d, 0xaad, 0x36c, 0x759, 0x6d2, 0x695, 0x52d,
  0xa5b, 0x4ba, 0x9ba, 0x3b4, 0xb69, 0xb52, 0xaa6, 0x4b6, 0x96d, 0x2ec, 0x6d9, 0xeb2,
  0xd54, 0xd2a, 0xa56, 0x4ae, 0x96d, 0xd6a, 0xb54, 0xb29, 0xa93, 0x52b, 0xa57, 0x536,
  0xab5, 0x6aa, 0xe93,
];

const yearStarts = [0];
for (const flags of monthLengths) {
  let days = 29 * 12;
  for (let month = 0; month < 12; month++) days += (flags >> month) & 1;
  yearStarts.push(yearStarts[yearStarts.length - 1] + days);
}

export function ummAlQuraDateParts(timestamp: number): { year: number; month: number; day: number } | null {
  const days = Math.floor((timestamp - firstDay) / dayMilliseconds);
  if (days < 0 || days >= yearStarts[monthLengths.length]) return null;

  let low = 0, high = monthLengths.length;
  while (low + 1 < high) {
    const middle = (low + high) >>> 1;
    if (yearStarts[middle] <= days) low = middle;
    else high = middle;
  }

  let remaining = days - yearStarts[low];
  const flags = monthLengths[low];
  for (let month = 0; month < 12; month++) {
    const length = 29 + ((flags >> month) & 1);
    if (remaining < length) return { year: firstYear + low, month: month + 1, day: remaining + 1 };
    remaining -= length;
  }
  return null;
}
