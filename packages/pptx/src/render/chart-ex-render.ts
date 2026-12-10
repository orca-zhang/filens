import type { ChartItem } from '@filens/core/presentation-support';
import { formatGeometryNumber } from './geometry';

export interface ChartExPlotBounds {
  width: number;
  height: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgNode<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  text?: string
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, String(value));
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatTick(value: number): string {
  if (Math.abs(value) >= 1000) return Math.round(value).toLocaleString('en-US');
  if (Number.isInteger(value)) return String(value);
  return Number(value.toFixed(2)).toString();
}

function drawGridAndYAxis(
  group: SVGGElement,
  bounds: ChartExPlotBounds,
  minValue: number,
  maxValue: number,
  ticks = 4
): (value: number) => number {
  const span = maxValue - minValue || 1;
  const plotHeight = Math.max(bounds.plotBottom - bounds.plotTop, 1);
  const mapY = (v: number) => bounds.plotBottom - ((v - minValue) / span) * plotHeight;
  const fontSize = Math.max(9, Math.min(12, bounds.height * 0.032));

  for (let i = 0; i <= ticks; i++) {
    const val = minValue + (span * i) / ticks;
    const y = mapY(val);
    group.appendChild(
      svgNode('line', {
        x1: formatGeometryNumber(bounds.plotLeft),
        y1: formatGeometryNumber(y),
        x2: formatGeometryNumber(bounds.plotRight),
        y2: formatGeometryNumber(y),
        stroke: '#D9D9D9',
        'stroke-width': 1
      })
    );
    group.appendChild(
      svgNode(
        'text',
        {
          x: formatGeometryNumber(bounds.plotLeft - 6),
          y: formatGeometryNumber(y + fontSize * 0.35),
          'text-anchor': 'end',
          'font-size': formatGeometryNumber(fontSize),
          fill: '#595959'
        },
        formatTick(val)
      )
    );
  }
  return mapY;
}

export function renderWaterfallChart(svg: SVGSVGElement, item: ChartItem, bounds: ChartExPlotBounds): void {
  const series = item.series[0];
  if (!series) return;
  const subtotals = new Set(item.waterfall?.subtotalIndices ?? []);
  const bars: Array<{ index: number; start: number; end: number; value: number; kind: 'increase' | 'decrease' | 'total' }> = [];
  let running = 0;
  series.values.forEach((raw, index) => {
    if (raw === null || !Number.isFinite(raw)) return;
    if (subtotals.has(index)) {
      bars.push({ index, start: 0, end: raw, value: raw, kind: 'total' });
      running = raw;
    } else {
      const next = running + raw;
      bars.push({ index, start: running, end: next, value: raw, kind: raw >= 0 ? 'increase' : 'decrease' });
      running = next;
    }
  });
  if (!bars.length) return;

  let minVal = 0;
  let maxVal = 0;
  for (const bar of bars) {
    minVal = Math.min(minVal, bar.start, bar.end);
    maxVal = Math.max(maxVal, bar.start, bar.end);
  }
  const pad = (maxVal - minVal || 1) * 0.1;
  const group = svgNode('g', { class: 'pptxv-chart-waterfall' });
  const mapY = drawGridAndYAxis(group, bounds, minVal < 0 ? minVal - pad : 0, maxVal + pad);

  const count = Math.max(item.categories.length, series.values.length, 1);
  const plotWidth = Math.max(bounds.plotRight - bounds.plotLeft, 1);
  const slotWidth = plotWidth / count;
  const barWidth = Math.max(4, slotWidth * 0.58);
  const fontSize = Math.max(9, Math.min(11, bounds.height * 0.03));

  const increaseColor = item.waterfall?.increaseColor ?? series.color ?? '#4472C4';
  const decreaseColor = item.waterfall?.decreaseColor ?? '#ED7D31';
  const totalColor = item.waterfall?.totalColor ?? '#A5A5A5';
  const showConnectors = item.waterfall?.showConnectorLines !== false;

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const cx = bounds.plotLeft + (bar.index + 0.5) * slotWidth;
    const x = cx - barWidth / 2;
    const yTop = Math.min(mapY(bar.start), mapY(bar.end));
    const yBottom = Math.max(mapY(bar.start), mapY(bar.end));
    const fill = bar.kind === 'total' ? totalColor : bar.kind === 'increase' ? increaseColor : decreaseColor;

    group.appendChild(
      svgNode('rect', {
        x: formatGeometryNumber(x),
        y: formatGeometryNumber(yTop),
        width: formatGeometryNumber(barWidth),
        height: formatGeometryNumber(Math.max(yBottom - yTop, 1)),
        fill,
        'data-waterfall-kind': bar.kind
      })
    );

    if (showConnectors && i + 1 < bars.length) {
      const next = bars[i + 1];
      const nextX = bounds.plotLeft + (next.index + 0.5) * slotWidth - barWidth / 2;
      const connectorY = mapY(bar.end);
      group.appendChild(
        svgNode('line', {
          x1: formatGeometryNumber(x + barWidth),
          y1: formatGeometryNumber(connectorY),
          x2: formatGeometryNumber(nextX),
          y2: formatGeometryNumber(connectorY),
          stroke: '#8C8C8C',
          'stroke-width': 1,
          'stroke-dasharray': '3 2'
        })
      );
    }

    group.appendChild(
      svgNode(
        'text',
        {
          x: formatGeometryNumber(cx),
          y: formatGeometryNumber(yTop - 4),
          'text-anchor': 'middle',
          'font-size': formatGeometryNumber(fontSize),
          fill: '#404040'
        },
        formatTick(bar.value)
      )
    );
  }

  for (let i = 0; i < count; i++) {
    const label = item.categories[i];
    if (!label) continue;
    const cx = bounds.plotLeft + (i + 0.5) * slotWidth;
    group.appendChild(
      svgNode(
        'text',
        {
          x: formatGeometryNumber(cx),
          y: formatGeometryNumber(bounds.plotBottom + fontSize + 4),
          'text-anchor': 'middle',
          'font-size': formatGeometryNumber(fontSize),
          fill: '#595959'
        },
        label
      )
    );
  }

  svg.appendChild(group);
}

export function renderFunnelChart(svg: SVGSVGElement, item: ChartItem, bounds: ChartExPlotBounds): void {
  const series = item.series[0];
  if (!series) return;
  const entries = series.values
    .map((value, index) => ({ index, value, label: item.categories[index] ?? String(index + 1) }))
    .filter((entry): entry is { index: number; value: number; label: string } => entry.value !== null && Number.isFinite(entry.value));
  if (!entries.length) return;

  const maxAbs = Math.max(...entries.map((entry) => Math.abs(entry.value)), 1);
  const group = svgNode('g', { class: 'pptxv-chart-funnel' });
  const plotWidth = Math.max(bounds.plotRight - bounds.plotLeft, 1);
  const plotHeight = Math.max(bounds.plotBottom - bounds.plotTop, 1);
  const rowHeight = plotHeight / entries.length;
  const barHeight = Math.max(4, rowHeight * 0.72);
  const centerX = bounds.plotLeft + plotWidth / 2;
  const fontSize = Math.max(9, Math.min(12, bounds.height * 0.034));

  entries.forEach((entry, rowIndex) => {
    const ratio = Math.abs(entry.value) / maxAbs;
    const barWidth = Math.max(4, plotWidth * 0.85 * ratio);
    const x = centerX - barWidth / 2;
    const y = bounds.plotTop + rowIndex * rowHeight + (rowHeight - barHeight) / 2;

    group.appendChild(
      svgNode('rect', {
        x: formatGeometryNumber(x),
        y: formatGeometryNumber(y),
        width: formatGeometryNumber(barWidth),
        height: formatGeometryNumber(barHeight),
        fill: series.color ?? '#4472C4',
        rx: 2
      })
    );
    group.appendChild(
      svgNode(
        'text',
        {
          x: formatGeometryNumber(bounds.plotLeft - 6),
          y: formatGeometryNumber(y + barHeight / 2 + fontSize * 0.35),
          'text-anchor': 'end',
          'font-size': formatGeometryNumber(fontSize),
          fill: '#595959'
        },
        entry.label
      )
    );
    group.appendChild(
      svgNode(
        'text',
        {
          x: formatGeometryNumber(centerX),
          y: formatGeometryNumber(y + barHeight / 2 + fontSize * 0.35),
          'text-anchor': 'middle',
          'font-size': formatGeometryNumber(fontSize),
          fill: '#FFFFFF'
        },
        formatTick(entry.value)
      )
    );
  });

  svg.appendChild(group);
}

export function renderBoxWhiskerChart(svg: SVGSVGElement, item: ChartItem, bounds: ChartExPlotBounds): void {
  const allValues: number[] = [];
  for (const series of item.series) {
    for (const stat of series.boxStats ?? []) {
      if (!stat) continue;
      allValues.push(stat.min, stat.max, stat.mean, ...(stat.outliers ?? []));
    }
  }
  if (!allValues.length) return;

  const minVal = Math.min(...allValues);
  const maxVal = Math.max(...allValues);
  const pad = (maxVal - minVal || 1) * 0.1;
  const group = svgNode('g', { class: 'pptxv-chart-box-whisker' });
  const mapY = drawGridAndYAxis(group, bounds, minVal - pad, maxVal + pad);

  const count = Math.max(item.categories.length, 1);
  const seriesCount = Math.max(item.series.length, 1);
  const plotWidth = Math.max(bounds.plotRight - bounds.plotLeft, 1);
  const slotWidth = plotWidth / count;
  const boxGroupWidth = slotWidth * 0.64;
  const boxWidth = Math.max(6, (boxGroupWidth / seriesCount) * 0.8);
  const fontSize = Math.max(9, Math.min(11, bounds.height * 0.03));
  const showMean = item.boxWhisker?.showMeanMarker !== false;
  const showOutliers = item.boxWhisker?.showOutliers !== false;

  item.series.forEach((series, sIndex) => {
    const color = series.color ?? '#4472C4';
    (series.boxStats ?? []).forEach((stat, cIndex) => {
      if (!stat) return;
      const groupLeft = bounds.plotLeft + (cIndex + 0.5) * slotWidth - boxGroupWidth / 2;
      const cx = groupLeft + (sIndex + 0.5) * (boxGroupWidth / seriesCount);
      const yMin = mapY(stat.min);
      const yQ1 = mapY(stat.q1);
      const yMed = mapY(stat.median);
      const yQ3 = mapY(stat.q3);
      const yMax = mapY(stat.max);
      const half = boxWidth / 2;
      const cap = half * 0.6;

      // Whiskers & caps
      group.appendChild(svgNode('line', { x1: formatGeometryNumber(cx), y1: formatGeometryNumber(yMax), x2: formatGeometryNumber(cx), y2: formatGeometryNumber(yQ3), stroke: color, 'stroke-width': 1.5 }));
      group.appendChild(svgNode('line', { x1: formatGeometryNumber(cx), y1: formatGeometryNumber(yQ1), x2: formatGeometryNumber(cx), y2: formatGeometryNumber(yMin), stroke: color, 'stroke-width': 1.5 }));
      group.appendChild(svgNode('line', { x1: formatGeometryNumber(cx - cap), y1: formatGeometryNumber(yMax), x2: formatGeometryNumber(cx + cap), y2: formatGeometryNumber(yMax), stroke: color, 'stroke-width': 1.5 }));
      group.appendChild(svgNode('line', { x1: formatGeometryNumber(cx - cap), y1: formatGeometryNumber(yMin), x2: formatGeometryNumber(cx + cap), y2: formatGeometryNumber(yMin), stroke: color, 'stroke-width': 1.5 }));

      // IQR box
      group.appendChild(
        svgNode('rect', {
          x: formatGeometryNumber(cx - half),
          y: formatGeometryNumber(Math.min(yQ3, yQ1)),
          width: formatGeometryNumber(boxWidth),
          height: formatGeometryNumber(Math.max(Math.abs(yQ1 - yQ3), 1)),
          fill: color,
          'fill-opacity': 0.35,
          stroke: color,
          'stroke-width': 1.5
        })
      );

      // Median line
      group.appendChild(
        svgNode('line', {
          x1: formatGeometryNumber(cx - half),
          y1: formatGeometryNumber(yMed),
          x2: formatGeometryNumber(cx + half),
          y2: formatGeometryNumber(yMed),
          stroke: color,
          'stroke-width': 2
        })
      );

      // Mean X marker
      if (showMean) {
        const yMean = mapY(stat.mean);
        const r = Math.max(2.5, Math.min(4.5, boxWidth * 0.2));
        group.appendChild(
          svgNode('path', {
            d: `M ${formatGeometryNumber(cx - r)} ${formatGeometryNumber(yMean - r)} L ${formatGeometryNumber(cx + r)} ${formatGeometryNumber(yMean + r)} M ${formatGeometryNumber(cx + r)} ${formatGeometryNumber(yMean - r)} L ${formatGeometryNumber(cx - r)} ${formatGeometryNumber(yMean + r)}`,
            stroke: color,
            'stroke-width': 1.5,
            fill: 'none'
          })
        );
      }

      // Outliers
      if (showOutliers && stat.outliers?.length) {
        for (const outlier of stat.outliers) {
          group.appendChild(
            svgNode('circle', {
              cx: formatGeometryNumber(cx),
              cy: formatGeometryNumber(mapY(outlier)),
              r: 3,
              fill: color,
              'fill-opacity': 0.8
            })
          );
        }
      }
    });
  });

  for (let i = 0; i < count; i++) {
    const label = item.categories[i];
    if (!label) continue;
    const cx = bounds.plotLeft + (i + 0.5) * slotWidth;
    group.appendChild(
      svgNode(
        'text',
        {
          x: formatGeometryNumber(cx),
          y: formatGeometryNumber(bounds.plotBottom + fontSize + 4),
          'text-anchor': 'middle',
          'font-size': formatGeometryNumber(fontSize),
          fill: '#595959'
        },
        label
      )
    );
  }

  svg.appendChild(group);
}
