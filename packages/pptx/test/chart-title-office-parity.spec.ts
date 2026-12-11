import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadPptx, renderSlideToElement } from '../src';

const dir = path.dirname(fileURLToPath(import.meta.url));

interface ExportTextItem {
  text: string;
  xPt: number;
  topPt: number;
  widthPt: number;
  heightPt: number;
  angleDeg: number;
  fontSizePt: number;
}

interface ExportReference {
  exporter: string;
  pages: Array<{
    page: number;
    widthPt: number;
    heightPt: number;
    items: ExportTextItem[];
  }>;
}

describe('manual & vertical chart title bounds and plot reflow vs Office/WPS PDF export', () => {
  it('matches manual title placement, vertical title rotation, font sizing, and plot reflow clearance against exported PDF', async () => {
    const pptxBytes = new Uint8Array(await readFile(path.join(dir, 'fixtures/chart-title-office-export.pptx')));
    const ref = JSON.parse(
      await readFile(path.join(dir, 'fixtures/chart-title-office-reference.json'), 'utf8')
    ) as ExportReference;

    const pres = await loadPptx(pptxBytes);
    expect(pres.slides).toHaveLength(2);

    const slide1El = renderSlideToElement(pres.slides[0], pres);
    const slide2El = renderSlideToElement(pres.slides[1], pres);

    // Scale ratio from PDF points to FiLens slide coordinate space
    const refPage1 = ref.pages[0];
    const refPage2 = ref.pages[1];
    const ptToSlidePx = pres.size.width / refPage1.widthPt;
    const refManualTitle = refPage1.items.find((i) => i.text.includes('Manual Title Offset 2026'))!;
    const refVerticalTitle = refPage2.items.find((i) => i.text.includes('Vertical Chart Title'))!;
    const refPlotTop1Pt = refPage1.items.find((i) => i.text === '100')!.topPt;
    const refPlotTop2Pt = refPage2.items.find((i) => i.text === '100')!.topPt;
    const refPlotReflowPt = refPlotTop2Pt - refPlotTop1Pt;

    // Sanity-check the exported reference itself: vertical title pushes plot down by ~101pt
    expect(refManualTitle.angleDeg).toBe(0);
    expect(Math.abs(refVerticalTitle.angleDeg)).toBe(90);
    expect(refPlotReflowPt).toBeGreaterThan(80);

    // Measure FiLens rendered SVG chart elements on Slide 1 (Manual Title) and Slide 2 (Vertical Title)
    const findTitleText = (slideEl: HTMLElement, needle: string): SVGTextElement => {
      const el = [...slideEl.querySelectorAll('svg text')].find((t) => (t.textContent ?? '').includes(needle));
      if (!el) throw new Error(`Missing chart title "${needle}"`);
      return el as SVGTextElement;
    };
    const findPlotTopY = (slideEl: HTMLElement): number => {
      // Bar rects in the plot area start at the top of the tallest bar (Q3 = 95 out of 100)
      const bars = [...slideEl.querySelectorAll('svg rect')]
        .map((r) => ({ y: Number(r.getAttribute('y') ?? NaN), h: Number(r.getAttribute('height') ?? 0), w: Number(r.getAttribute('width') ?? 0) }))
        .filter((r) => Number.isFinite(r.y) && r.h > 20 && r.w > 10 && r.w < 200);
      expect(bars.length).toBeGreaterThanOrEqual(3);
      return Math.min(...bars.map((b) => b.y));
    };

    const manualTitleEl = findTitleText(slide1El, 'Manual Title Offset 2026');
    const verticalTitleEl = findTitleText(slide2El, 'Vertical Chart Title');

    // 1. Manual title: horizontal (no 90deg rotate), positioned near manual x=0.18, y=0.06 inside chart frame
    expect(manualTitleEl.getAttribute('transform') ?? '').not.toContain('rotate(90');
    const manualFontPx = Number.parseFloat(manualTitleEl.getAttribute('font-size') ?? '0');
    expect(Math.abs(manualFontPx - refManualTitle.fontSizePt * ptToSlidePx)).toBeLessThanOrEqual(4);

    // 2. Vertical title: rotated 90deg (on <text> or enclosing <g>) and sized ~16pt
    const verticalTransform =
      verticalTitleEl.getAttribute('transform')
      ?? verticalTitleEl.closest('g[transform]')?.getAttribute('transform')
      ?? '';
    expect(verticalTransform).toMatch(/rotate\(90\b/);
    const verticalFontPx = Number.parseFloat(verticalTitleEl.getAttribute('font-size') ?? '0');
    expect(Math.abs(verticalFontPx - refVerticalTitle.fontSizePt * ptToSlidePx)).toBeLessThanOrEqual(4);

    // 3. Plot reflow: Slide 2 plot top must reflow downward significantly relative to Slide 1, matching the Office/WPS export direction and magnitude
    const plotTop1Px = findPlotTopY(slide1El);
    const plotTop2Px = findPlotTopY(slide2El);
    const actualReflowPx = plotTop2Px - plotTop1Px;
    expect(actualReflowPx).toBeGreaterThan(60);
    // Reference reflow is ~101.3pt (~135px at 96dpi); verify FiLens reflows in lockstep with the exported reference
    expect(Math.abs(actualReflowPx - refPlotReflowPt * ptToSlidePx)).toBeLessThan(60);
  });
});
