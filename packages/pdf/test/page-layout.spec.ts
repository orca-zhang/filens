import { expect, it, vi } from 'vitest';
import { PDF_PAGE_GAP, PdfPageLayout } from '../src/page-layout';

it('scales fitted page heights and offsets while keeping physical page gaps fixed', () => {
  const fit = vi.fn((width: number, height: number) => Math.min(720 / width, 720 / height, 1));
  const layout = new PdfPageLayout(8, { width: 600, height: 800 });
  layout.resize(fit);
  layout.measure(2, 800, 600);

  fit.mockClear();
  layout.setZoom(1.25);
  expect(layout.offset(3)).toBe(2523);
  expect(layout.totalHeight).toBe(7087);
  expect(fit).not.toHaveBeenCalled();
  expect(layout.height(2)).toBe(675);
  expect(layout.height(7)).toBe(900);
  const boundary = layout.offset(3) - PDF_PAGE_GAP;
  expect(layout.firstAfter(boundary - 0.1)).toBe(2);
  expect(layout.firstAfter(boundary)).toBe(3);

  layout.measure(6, 600, 300);
  expect(layout.height(6)).toBe(375);
  expect(layout.totalHeight).toBe(6562);

  layout.resize(() => .5);
  expect(layout.scaleFor(2)).toBe(.625);
  expect(layout.height(6)).toBe(187.5);
  expect(layout.totalHeight).toBe(3674.5);
});

it('rebuilds fitted offsets from mixed page sizes measured out of order', () => {
  const formats = [
    { width: 600, height: 800 }, { width: 800, height: 600 }, { width: 600, height: 1000 }
  ];
  const sizes = Array.from({ length: 37 }, (_, index) => formats[index % formats.length]);
  const layout = new PdfPageLayout(sizes.length, sizes[0]);
  const zoom = 1.35;
  layout.setZoom(zoom);
  for (let index = sizes.length - 1; index >= 0; index--) {
    layout.measure(index, sizes[index].width, sizes[index].height);
  }
  for (const fit of [
    () => 1,
    (width: number, height: number) => Math.min(719 / width, 557 / height, 1),
    (width: number) => 581 / width,
    (_: number, height: number) => 593 / height
  ]) {
    layout.resize(fit);
    sizes[5] = formats[0];
    layout.measure(5, sizes[5].width, sizes[5].height);
    let top = 0;
    for (const [index, { width, height }] of sizes.entries()) {
      const fitted = height * fit(width, height) * zoom;
      expect(layout.offset(index)).toBeCloseTo(top, 8);
      expect(layout.height(index)).toBeCloseTo(fitted, 8);
      expect(layout.firstAfter(top + fitted / 2)).toBe(index);
      const end = layout.offset(index + 1) - PDF_PAGE_GAP;
      expect(layout.firstAfter(end - 1e-7)).toBe(index);
      expect(layout.firstAfter(end)).toBe(index + 1);
      expect(layout.firstAfter(end + PDF_PAGE_GAP / 2)).toBe(index + 1);
      top += fitted + PDF_PAGE_GAP;
    }
    expect(layout.totalHeight).toBeCloseTo(top - PDF_PAGE_GAP, 8);
  }
});

it('packs measured dimensions and the height index and rebuilds them across fits', () => {
  const count = 513;
  const layout = new PdfPageLayout(count, { width: 600, height: 800 });
  const widthAt = (index: number) => index % 3 === 1 ? 800.125 : 600;
  const heightAt = (index: number) => index % 3 === 0 ? 800 : index % 3 === 1 ? 400 : 1600;
  let measuredFrom = count;
  const compare = (fit: (height: number) => number, zoom = 1) => {
    let top = 0;
    for (let index = 0; index < count; index++) {
      const height = fit(index >= measuredFrom ? heightAt(index) : 800) * zoom;
      expect(layout.offset(index)).toBe(top);
      expect(layout.firstAfter(top + height - 0.25)).toBe(index);
      expect(layout.firstAfter(top + height)).toBe(index + 1);
      top += height + PDF_PAGE_GAP;
    }
    expect(layout.totalHeight).toBe(top - PDF_PAGE_GAP);
  };
  layout.measure(count - 1, widthAt(count - 1), heightAt(count - 1));
  measuredFrom--;
  expect(layout['sizes']).toBeInstanceOf(Map);
  expect(layout['denseDeltas']).toBeUndefined();
  compare(height => height);
  while (measuredFrom) {
    measuredFrom--;
    layout.measure(measuredFrom, widthAt(measuredFrom), heightAt(measuredFrom));
  }
  expect(layout['sizes']).toBeInstanceOf(Float64Array);
  expect(layout.size(1)).toEqual({ width: 800.125, height: 400 });
  expect(layout.size(3)).toEqual({ width: 600, height: 800 });
  expect(layout['denseDeltas']?.length).toBe(count + 1);
  compare(height => height);
  layout.setZoom(1.25);
  layout.resize((_, height) => 600 / height);
  expect(layout['denseDeltas']).toBeUndefined();
  compare(() => 600, 1.25);
  expect(layout.measure(1, 600, 800)).toBe(true);
  expect(layout.size(1)).toEqual({ width: 600, height: 800 });
  expect(layout.measure(1, widthAt(1), heightAt(1))).toBe(true);
  layout.resize(() => .5);
  expect(layout['denseDeltas']?.length).toBe(count + 1);
  compare(height => height / 2, 1.25);
});

it('rebuilds offsets for a few known sizes in a very long document', () => {
  const count = 2_000_000;
  const layout = new PdfPageLayout(count, { width: 600, height: 800 });
  layout.measure(1, 800, 600);
  layout.measure(count - 1, 600, 1000);
  expect(layout['sizes']).toBeInstanceOf(Map);
  layout.resize(() => .625);
  layout.setZoom(1.2);
  expect(layout.offset(count - 1)).toBe((count - 1) * 616 - 150);
  expect(layout.totalHeight).toBe(count * 616 - PDF_PAGE_GAP);
  expect(layout.firstAfter(layout.offset(count - 1))).toBe(count - 1);
});

it('finds boundaries beyond 32-bit page indices', () => {
  const count = 2 ** 32 + 9;
  const layout = new PdfPageLayout(count, { width: 600, height: 800 });
  layout.measure(2 ** 32, 600, 720);
  for (const index of [0, 2 ** 31, 2 ** 32, count - 1]) {
    const end = layout.offset(index + 1) - PDF_PAGE_GAP;
    expect(layout.firstAfter(end - 1)).toBe(index);
    expect(layout.firstAfter(end)).toBe(index + 1);
  }
});

it('clamps uniform page positions and uses the same fractional boundaries as offsets', () => {
  const layout = new PdfPageLayout(15_000, { width: 600, height: 801.123 });
  layout.setZoom(1.275);
  expect(layout.firstAfter(-500)).toBe(0);
  expect(layout.firstAfter(layout.totalHeight + 500)).toBe(layout.count);
  for (const index of [0, 15, 8183, layout.count - 1]) {
    const end = layout.offset(index + 1) - PDF_PAGE_GAP;
    expect(layout.firstAfter(end - 0.1)).toBe(index);
    expect(layout.firstAfter(end)).toBe(index + 1);
  }
});
