import { expect, it } from 'vitest';
import { PdfXRefEntries } from '../src/xref-entries.mjs';

it('keeps newest xref entries and supports recovery across packed and sparse groups', () => {
  const entries = new PdfXRefEntries();
  entries.set(0, 0, 65535, 0, true);
  entries.set(1, 0x7ffffffff, 65535, 1, true);
  entries.set(2, 11, 2, 2, true);
  entries.set(3, 2 ** 35, 65536, 1, true);
  entries.set(300, 0, 0, 0);
  for (let index = 4; index < 80; index++) entries.set(index, 1000 + index, 0, 1);
  entries.set(0, 0, 0, 1, true);
  entries.set(2, 71, 0, 1, true);
  expect(entries.get(0)).toMatchObject({ offset: 0, gen: 65535, free: true });
  expect(entries.get(1)).toMatchObject({ offset: 0x7ffffffff, gen: 65535, uncompressed: true });
  expect(entries.get(2)).toMatchObject({ offset: 11, gen: 2, type: 2 });
  expect(entries.get(3)).toMatchObject({ offset: 2 ** 35, gen: 65536, uncompressed: true });
  expect(entries.get(79)).toMatchObject({ offset: 1079, gen: 0 });
  expect(entries.get(80)).toBeUndefined();

  entries.set(2, -4, 70000, 2);
  expect(entries.get(2)).toMatchObject({ offset: -4, gen: 70000, type: 2 });
  entries.set(2, 11, 14, 2);
  expect(entries.get(2)).toMatchObject({ offset: 11, gen: 14, type: 2 });
  entries.set(-1, 45, 0, 1);
  entries.set(0xffffffff, 66, 0, 1);
  expect(entries.keys()).toEqual([...Array.from({ length: 80 }, (_, index) => index), 300, -1, 0xffffffff]);
  expect(entries.length).toBe(301);
  entries.clear();
  expect(entries.keys()).toEqual([]);
  expect(entries.get(79)).toBeUndefined();
  expect(entries.length).toBe(0);
});
