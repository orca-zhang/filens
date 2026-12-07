/*!
 * Chinese and Korean lunisolar calendar data from .NET 10.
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

// Days from January 1 to lunar New Year, leap month number, then 13 month length bits.
// The least significant bit describes the first month. Set bits mean 30 days.
// https://github.com/dotnet/runtime/blob/v10.0.0/src/libraries/System.Private.CoreLib/src/System/Globalization/KoreanLunisolarCalendar.cs
const koreanYears = [
  0x500ad5, 0x3d16d2, 0x620752, 0x4c0ea5, 0x38b64a, 0x5c064b, 0x440a9b, 0x309556, 0x56056a, 0x400b59,
  0x2a5752, 0x500752, 0x3adb25, 0x600b25, 0x480a4b, 0x32b29b, 0x580aad, 0x44056a, 0x2c4b69, 0x520ba9,
  0x3efb52, 0x640d92, 0x4c0d25, 0x36ba4d, 0x5c0956, 0x4602b5, 0x2e95ad, 0x5606d4, 0x400da9, 0x2c5d92,
  0x500e92, 0x3acd26, 0x5e0527, 0x480a57, 0x32b2b6, 0x580ada, 0x4406d4, 0x2e6ea9, 0x520749, 0x3cf693,
  0x620a93, 0x4c052b, 0x34ca5b, 0x5a096d, 0x460b6a, 0x329b54, 0x560ba4, 0x400b49, 0x2a5a93, 0x500a95,
  0x38f52b, 0x5e052d, 0x480aad, 0x34b56a, 0x580db2, 0x440da4, 0x2e7d49, 0x540d4a, 0x3d1a95, 0x620a96,
  0x4c0556, 0x36cab5, 0x5a0ad5, 0x4606d2, 0x308ea5, 0x560ea5, 0x400e4a, 0x2a6c96, 0x4e0a9b, 0x3af556,
  0x5e056a, 0x480b59, 0x34b752, 0x5a0752, 0x420725, 0x2c964b, 0x520a4b, 0x3d12ab, 0x6002ad, 0x4a056b,
  0x36cb69, 0x5c0da9, 0x460d92, 0x309b25, 0x560d25, 0x415a4d, 0x640a56, 0x4e02b6, 0x38d5ad, 0x6006d4,
  0x480da9, 0x34bd92, 0x5a0e92, 0x440d26, 0x2c6a56, 0x500a57, 0x3d12b6, 0x620b5a, 0x4c06d4, 0x36aec9,
  0x5c0749, 0x460693, 0x2e9527, 0x54052b, 0x3e0a5b, 0x2a555a, 0x4e036a, 0x38fb55, 0x600ba4, 0x4a0b49,
  0x32ba93, 0x580a95, 0x42052d, 0x2c6a5d, 0x500aad, 0x3d35aa, 0x6205d2, 0x4c0da5, 0x36bd4a, 0x5c0d4a,
  0x460a95, 0x30952d, 0x540556, 0x3e0ab5, 0x2a55aa, 0x5006d2, 0x38cea5, 0x5e0ea5, 0x4a0e4a, 0x34ac96,
  0x560c9b, 0x42055a, 0x2c6ad5, 0x520b69, 0x3d7752, 0x620752, 0x4c0b25, 0x36d64b, 0x5a0a4b, 0x4404ab,
  0x2ea55b, 0x54056d, 0x3e0b69, 0x2a5b52, 0x500d92, 0x3afd25, 0x5e0d25, 0x480a4d, 0x32b4ad, 0x5802b6,
  0x4005b5, 0x2c6da9,
];

// https://github.com/dotnet/runtime/blob/v10.0.0/src/libraries/System.Private.CoreLib/src/System/Globalization/ChineseLunisolarCalendar.cs
const chineseYears = [
  0x620752, 0x4c0ea5, 0x38b64a, 0x5c064b, 0x440a9b, 0x309556, 0x56056a, 0x400b59, 0x2a5752, 0x500752,
  0x3adb25, 0x600b25, 0x480a4b, 0x32b4ab, 0x5802ad, 0x42056b, 0x2c4b69, 0x520da9, 0x3efd92, 0x640e92,
  0x4c0d25, 0x36ba4d, 0x5c0a56, 0x4602b6, 0x2e95b5, 0x5606d4, 0x400ea9, 0x2c5e92, 0x500e92, 0x3acd26,
  0x5e052b, 0x480a57, 0x32b2b6, 0x580b5a, 0x4406d4, 0x2e6ec9, 0x520749, 0x3cf693, 0x620a93, 0x4c052b,
  0x34ca5b, 0x5a0aad, 0x46056a, 0x309b55, 0x560ba4, 0x400b49, 0x2a5a93, 0x500a95, 0x38f52d, 0x5e0536,
  0x480aad, 0x34b5aa, 0x5805b2, 0x420da5, 0x2e7d4a, 0x540d4a, 0x3d0a95, 0x600a97, 0x4c0556, 0x36cab5,
  0x5a0ad5, 0x4606d2, 0x308ea5, 0x560ea5, 0x40064a, 0x286c97, 0x4e0a9b, 0x3af55a, 0x5e056a, 0x480b69,
  0x34b752, 0x5a0b52, 0x420b25, 0x2c964b, 0x520a4b, 0x3d14ab, 0x6002ad, 0x4a056d, 0x36cb69, 0x5c0da9,
  0x460d92, 0x309d25, 0x560d25, 0x415a4d, 0x640a56, 0x4e02b6, 0x38c5b5, 0x5e06d5, 0x480ea9, 0x34be92,
  0x5a0e92, 0x440d26, 0x2c6a56, 0x500a57, 0x3d14d6, 0x62035a, 0x4a06d5, 0x36b6c9, 0x5c0749, 0x460693,
  0x2e952b, 0x54052b, 0x3e0a5b, 0x2a555a, 0x4e056a, 0x38fb55, 0x600ba4, 0x4a0b49, 0x32ba93, 0x580a95,
  0x42052d, 0x2c8aad, 0x500ab5, 0x3d35aa, 0x6205d2, 0x4c0da5, 0x36dd4a, 0x5c0d4a, 0x460c95, 0x30952e,
  0x540556, 0x3e0ab5, 0x2a55b2, 0x5006d2, 0x38cea5, 0x5e0725, 0x48064b, 0x32ac97, 0x560cab, 0x42055a,
  0x2c6ad6, 0x520b69, 0x3d7752, 0x620b52, 0x4c0b25, 0x36da4b, 0x5a0a4b, 0x4404ab, 0x2ea55b, 0x5405ad,
  0x3e0b6a, 0x2a5b52, 0x500d92, 0x3afd25, 0x5e0d25, 0x480a55, 0x32b4ad, 0x5804b6, 0x4005b5, 0x2c6daa,
  0x520ec9, 0x3f1e92, 0x620e92, 0x4c0d26, 0x36ca56, 0x5a0a57, 0x4404d6, 0x2e86d5, 0x540755, 0x400749,
  0x286e93, 0x4e0693, 0x38f52b, 0x5e052b, 0x460a5b, 0x32b55a, 0x58056a, 0x420b65, 0x2c974a, 0x520b4a,
  0x3d1a95, 0x620a95, 0x4a052d, 0x34caad, 0x5a0ab5, 0x4605aa, 0x2e8ba5, 0x540da5, 0x400d4a, 0x2a7c95,
  0x4e0c96, 0x38f94e, 0x5e0556, 0x480ab5, 0x32b5b2, 0x5806d2, 0x420ea5, 0x2e8e4a, 0x50068b, 0x3b0c97,
  0x6004ab, 0x4a055b, 0x34cad6, 0x5a0b6a, 0x460752, 0x309725, 0x540b45, 0x3e0a8b, 0x28549b, 0x4e04ab,
];

const chineseMonths = ('2024-02-24 2024-03-24 2024-04-23 2024-05-22 2024-06-20 2024-07-20 2024-08-18 '
  + '2024-09-17 2024-10-17 2024-11-15 2024-12-15 2025-01-14').split(' ');
// Representative dates for leap months 2 through 11 in the table.
const chineseLeapMonths = ('2023-04-05 1993-05-06 2020-06-06 2009-07-07 2017-08-06 '
  + '2006-09-07 1995-10-09 2014-11-07 1984-12-07 2034-01-05').split(' ');

export function chineseLunarMonthSample(month: number, leap: boolean): number | undefined {
  // Some ICU versions disagree with the table on which month is the leap month.
  const sample = leap ? chineseLeapMonths[month - 2] : chineseMonths[month - 1];
  return sample ? Date.parse(sample) : undefined;
}

export function eastAsianLunarDateParts(timestamp: number, calendar: 'chinese' | 'dangi'):
  { year: number; month: number; day: number; leap: boolean } | null {
  const firstYear = calendar === 'chinese' ? 1901 : 1899;
  const yearData = calendar === 'chinese' ? chineseYears : koreanYears;
  let year = new Date(timestamp).getUTCFullYear();
  const january = Date.UTC(year, 0, 1);
  let day = Math.floor((timestamp - january) / dayMilliseconds);
  let data = yearData[year - firstYear];
  if (data === undefined || day < (data >>> 17)) {
    year--;
    day += (january - Date.UTC(year, 0, 1)) / dayMilliseconds;
    data = yearData[year - firstYear];
  }
  if (data === undefined) return null;
  day -= data >>> 17;
  const leap = (data >>> 13) & 15;
  for (let index = 0; index < (leap ? 13 : 12); index++) {
    const length = 29 + ((data >>> index) & 1);
    if (day < length) {
      return { year, month: index + 1 - Number(leap > 0 && index >= leap), day: day + 1, leap: leap > 0 && index === leap };
    }
    day -= length;
  }
  return null;
}
