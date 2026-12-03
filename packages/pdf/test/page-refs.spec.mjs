import { expect, it, vi } from 'vitest';
import { PdfPageRefs } from '../src/page-refs.mjs';

it('packs populated page groups and preserves sparse and nonstandard references', () => {
  const getRef = vi.fn((num, gen) => ({ num, gen }));
  const refs = new PdfPageRefs(getRef);
  const distant = 2 ** 32 + 19;
  const outside = { num: 2 ** 32, gen: 0 };
  refs.set(distant, outside);
  refs.set(0, outside);
  for (let index = 1; index < 64; index++) refs.set(index, { num: 0xffffffff - index, gen: index + 65000 });
  expect(refs.get(0)).toBe(outside);
  expect(refs.get(63)).toEqual({ num: 0xffffffc0, gen: 65063 });
  expect(getRef).toHaveBeenCalledExactlyOnceWith(0xffffffc0, 65063);
  expect(refs.get(64)).toBeUndefined();
  refs.delete(63);
  expect(refs.get(63)).toBeUndefined();
  refs.set(63, outside);
  expect(refs.get(63)).toBe(outside);
  refs.set(63, { num: 7, gen: 65535 });
  expect(refs.get(63)).toEqual({ num: 7, gen: 65535 });
  refs.delete(63);
  expect(refs.get(63)).toBeUndefined();
  expect(refs.get(distant)).toBe(outside);
  refs.delete(distant);
  expect(refs.get(distant)).toBeUndefined();
});

it('keeps repetitions and deletions from filling a sparse group', () => {
  const getRef = vi.fn();
  const refs = new PdfPageRefs(getRef);
  for (let index = 0; index < 100; index++) {
    refs.set(index, { num: index + 1, gen: 0 });
    refs.delete(index);
    refs.set(255, { num: index + 1, gen: 0 });
  }
  expect(refs.get(255)).toEqual({ num: 100, gen: 0 });
  expect(getRef).not.toHaveBeenCalled();
});
