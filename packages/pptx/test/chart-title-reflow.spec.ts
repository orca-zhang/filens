import { describe, expect, it } from 'vitest';
import type { ChartItem, ParsedPresentation, SlideModel } from '@filens/core';
import { renderSlideToElement } from '../src';

function buildChartSlide(chartOverrides: Partial<ChartItem>): { slide: SlideModel; presentation: ParsedPresentation } {
  const chart: ChartItem = {
    id: 'chart-title-test',
    kind: 'chart',
    name: 'Test Chart',
    order: 0,
    groupPath: [],
    transform: { x: 40, y: 40, width: 600, height: 360, rotation: 0, flipH: false, flipV: false },
    fill: { type: 'none' },
    chartType: 'column',
    grouping: 'clustered',
    title: 'Quarterly 营收 Forecast',
    categories: ['Q1', 'Q2', 'Q3', 'Q4'],
    series: [
      { name: 'North 北区', values: [40, 65, 55, 80], color: '#2563eb', fill: { type: 'solid', color: '#2563eb' } },
      { name: 'South 南区', values: [30, 50, 70, 60], color: '#10b981', fill: { type: 'solid', color: '#10b981' } }
    ],
    legendPosition: 'top',
    ...chartOverrides
  };
  const slide: SlideModel = {
    id: 'slide-1',
    index: 0,
    title: 'Chart Title Reflow',
    background: { type: 'solid', color: '#ffffff' },
    items: [chart]
  };
  const presentation: ParsedPresentation = {
    title: 'Chart Title Reflow',
    width: 960,
    height: 540,
    slides: [slide],
    media: {},
    warnings: []
  };
  return { slide, presentation };
}

function readPlotTopFromGrid(root: HTMLElement): number {
  const lines = Array.from(root.querySelectorAll('svg line'));
  const ys = lines
    .filter((line) => line.getAttribute('y1') === line.getAttribute('y2'))
    .map((line) => Number(line.getAttribute('y1')))
    .filter(Number.isFinite);
  return Math.min(...ys);
}

describe('PPTX manual and vertical chart title bounds and plot reflow (Track E / Chart)', () => {
  it('reflows plot area downward for non-overlay vertical titles and keeps full height for overlay titles', () => {
    const { slide: nonOverlaySlide, presentation: nonOverlayPres } = buildChartSlide({
      title: 'Vertical Revenue Summary',
      titleLayout: { verticalText: 'wordArtVert', overlay: false }
    });
    const nonOverlayEl = renderSlideToElement(nonOverlaySlide, nonOverlayPres);
    const nonOverlayTitle = nonOverlayEl.querySelector('.pptxv-chart-title');
    expect(nonOverlayTitle?.getAttribute('transform')).toMatch(/translate\([^)]+\)\s+rotate\(0\)\s+scale\(([^)]+)\)/);
    const scaleMatch = /scale\(([^)]+)\)/.exec(nonOverlayTitle?.getAttribute('transform') ?? '');
    expect(Number(scaleMatch?.[1])).toBeLessThanOrEqual(1);
    expect(Number(scaleMatch?.[1])).toBeGreaterThan(0);

    const { slide: overlaySlide, presentation: overlayPres } = buildChartSlide({
      title: 'Vertical Revenue Summary',
      titleLayout: { verticalText: 'wordArtVert', overlay: true }
    });
    const overlayEl = renderSlideToElement(overlaySlide, overlayPres);

    const nonOverlayPlotTop = readPlotTopFromGrid(nonOverlayEl);
    const overlayPlotTop = readPlotTopFromGrid(overlayEl);
    expect(Number.isFinite(nonOverlayPlotTop) && Number.isFinite(overlayPlotTop)).toBe(true);
    expect(nonOverlayPlotTop).toBeGreaterThan(overlayPlotTop);
  });

  it('positions manual chart titles within bounds and preserves rotation angles', () => {
    const { slide, presentation } = buildChartSlide({
      title: 'Manual Rotated Title',
      titleLayout: {
        position: { x: { value: 0.02, mode: 'edge' }, y: { value: 0.05, mode: 'edge' } },
        rotation: -15,
        overlay: true
      }
    });
    const el = renderSlideToElement(slide, presentation);
    const title = el.querySelector('.pptxv-chart-title');
    const transform = title?.getAttribute('transform') ?? '';
    expect(transform).toContain('rotate(-15)');
    const coords = /translate\(([-\d.]+)\s+([-\d.]+)\)/.exec(transform);
    expect(coords).not.toBeNull();
    // Clamped inside [0, 600] x [0, 360] so title is never clipped off-canvas
    const tx = Number(coords![1]);
    const ty = Number(coords![2]);
    expect(tx).toBeGreaterThan(0);
    expect(tx).toBeLessThan(600);
    expect(ty).toBeGreaterThan(0);
    expect(ty).toBeLessThan(360);
  });

  it('expands side legend allocation for mixed Latin/CJK labels with eastAsia scriptFonts', () => {
    const { slide, presentation } = buildChartSlide({
      legendPosition: 'right',
      legendStyle: {
        fontSize: 12,
        scriptFonts: { eastAsia: 'Microsoft YaHei' }
      },
      series: [
        { name: '华东大区 Enterprise Q4 收入', values: [40, 65, 55, 80], color: '#2563eb', fill: { type: 'solid', color: '#2563eb' } },
        { name: '华南大区 Consumer Q4 收入', values: [30, 50, 70, 60], color: '#10b981', fill: { type: 'solid', color: '#10b981' } }
      ]
    });
    const el = renderSlideToElement(slide, presentation);
    expect(el.textContent).toContain('华东大区 Enterprise Q4 收入');
    expect(el.textContent).toContain('华南大区 Consumer Q4 收入');
  });
});
