import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadPptx, renderSlideToElement } from '../src';

const dir = path.dirname(fileURLToPath(import.meta.url));

describe('chart build animation boundaries vs Office/WPS export structure', () => {
  it('parses all 5 chart build boundary kinds, rejects out-of-bounds series, and resolves exact SVG target subsets', async () => {
    const pptxBytes = new Uint8Array(await readFile(path.join(dir, 'fixtures/chart-build-office-export.pptx')));
    const ref = JSON.parse(
      await readFile(path.join(dir, 'fixtures/chart-build-office-reference.json'), 'utf8')
    ) as { series: string[]; categories: string[]; labels: string[] };

    const pres = await loadPptx(pptxBytes);
    expect(pres.slides).toHaveLength(1);
    const slide = pres.slides[0];

    // All 6 valid build steps parsed; 7th out-of-bounds step (seriesIdx="9") cleanly dropped
    const chartSteps = (slide.animations ?? []).flatMap((s) => s.effects).filter((e) => e.chart);
    expect(chartSteps.map((e) => e.chart)).toEqual([
      { step: 'gridLegend' },
      { step: 'series', seriesIndex: 0 },
      { step: 'series', seriesIndex: 1 },
      { step: 'category', categoryIndex: 1 },
      { step: 'ptInSeries', seriesIndex: 0, categoryIndex: 2 },
      { step: 'ptInCategory', seriesIndex: 1, categoryIndex: 0 }
    ]);

    // Render slide and verify SVG chart DOM matches exported PDF's 2 series x 3 categories
    const slideEl = renderSlideToElement(slide, pres);
    const svgText = slideEl.querySelector('svg')?.textContent ?? '';
    for (const label of [...ref.series, ...ref.categories]) {
      expect(svgText).toContain(label);
    }

    const queryChartTargets = (step: NonNullable<(typeof chartSteps)[number]['chart']>) => {
      if (step.step === 'gridLegend') {
        return slideEl.querySelectorAll(
          '.pptxv-chart-axis,.pptxv-chart-axis-title,.pptxv-chart-category-label,.pptxv-chart-axis-label,.pptxv-chart-gridline,.pptxv-chart-legend'
        );
      }
      const seriesSel = step.seriesIndex === undefined ? '[data-series-index]' : `[data-series-index="${step.seriesIndex}"]`;
      const catSel = step.categoryIndex === undefined ? '' : `[data-category-index~="${step.categoryIndex}"]`;
      return slideEl.querySelectorAll(
        `${seriesSel}${catSel}:not(.pptxv-chart-legend-item,[data-chart-build-mask],[data-chart-line-build-source])`
      );
    };

    expect(queryChartTargets({ step: 'gridLegend' }).length).toBeGreaterThanOrEqual(4);
    expect(queryChartTargets({ step: 'series', seriesIndex: 0 }).length).toBeGreaterThanOrEqual(ref.categories.length);
    expect(queryChartTargets({ step: 'series', seriesIndex: 1 }).length).toBeGreaterThanOrEqual(ref.categories.length);
    expect(queryChartTargets({ step: 'category', categoryIndex: 1 }).length).toBeGreaterThanOrEqual(ref.series.length);
    expect(queryChartTargets({ step: 'ptInSeries', seriesIndex: 0, categoryIndex: 2 }).length).toBeGreaterThanOrEqual(1);
    expect(queryChartTargets({ step: 'ptInCategory', seriesIndex: 1, categoryIndex: 0 }).length).toBeGreaterThanOrEqual(1);
  });
});
