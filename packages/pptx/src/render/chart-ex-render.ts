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

function resolveBoxStatsForSeries(series: ChartItem['series'][number]) {
  if (series.boxStats?.length) return series.boxStats;
  const nums = series.values.filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return [];
  const quantile = (p: number) => {
    const pos = (nums.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return lo === hi ? nums[lo] : nums[lo] + (nums[hi] - nums[lo]) * (pos - lo);
  };
  const mean = nums.reduce((acc, v) => acc + v, 0) / nums.length;
  return [{ min: nums[0], q1: quantile(0.25), median: quantile(0.5), q3: quantile(0.75), max: nums[nums.length - 1], mean, outliers: [] as number[] }];
}

export function renderBoxWhiskerChart(svg: SVGSVGElement, item: ChartItem, bounds: ChartExPlotBounds): void {
  const allValues: number[] = [];
  const resolvedSeriesStats = item.series.map(resolveBoxStatsForSeries);
  for (const stats of resolvedSeriesStats) {
    for (const stat of stats) {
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

  const count = Math.max(item.categories.length, ...resolvedSeriesStats.map((s) => s.length), 1);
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
    resolvedSeriesStats[sIndex].forEach((stat, cIndex) => {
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

interface HierarchyNode {
  label: string;
  value: number;
  color: string;
  children: HierarchyNode[];
}

const DEFAULT_HIERARCHY_PALETTE = ['#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47'];

function buildHierarchyRoots(item: ChartItem): { roots: HierarchyNode[]; maxDepth: number } {
  const series = item.series[0];
  if (!series) return { roots: [], maxDepth: 0 };
  const levels = series.hierarchyLevels?.length
    ? series.hierarchyLevels
    : [item.categories];
  const palette = (idx: number) => series.pointStyles?.[idx]?.color ?? DEFAULT_HIERARCHY_PALETTE[idx % DEFAULT_HIERARCHY_PALETTE.length];

  const rootMap = new Map<string, HierarchyNode>();
  const roots: HierarchyNode[] = [];
  let maxDepth = 1;

  series.values.forEach((raw, index) => {
    if (raw === null || !Number.isFinite(raw) || raw <= 0) return;
    const path = levels
      .map((lvl, lIdx) => (lvl[index] ?? (lIdx === levels.length - 1 ? item.categories[index] : '') ?? '').trim())
      .filter((segment) => segment.length > 0);
    if (!path.length) path.push(String(index + 1));
    maxDepth = Math.max(maxDepth, path.length);

    let parentList = roots;
    let parentMap = rootMap;
    let branchColor = '';
    path.forEach((segment, depth) => {
      let node = parentMap.get(segment);
      if (!node) {
        if (depth === 0) branchColor = palette(roots.length);
        node = { label: segment, value: 0, color: branchColor, children: [] };
        parentMap.set(segment, node);
        parentList.push(node);
      } else if (depth === 0) {
        branchColor = node.color;
      }
      node.value += raw;
      if (depth < path.length - 1) {
        const nextMap = new Map<string, HierarchyNode>();
        for (const child of node.children) nextMap.set(child.label, child);
        parentMap = nextMap;
        parentList = node.children;
      }
    });
  });

  return { roots, maxDepth };
}

function layoutTreemapNodes(
  nodes: HierarchyNode[],
  x: number,
  y: number,
  width: number,
  height: number,
  group: SVGGElement,
  depth: number
): void {
  const total = nodes.reduce((sum, n) => sum + n.value, 0);
  if (total <= 0 || width <= 0 || height <= 0) return;
  const sorted = [...nodes].sort((a, b) => b.value - a.value);
  let cursorX = x;
  let cursorY = y;
  let remW = width;
  let remH = height;
  let remTotal = total;

  for (const node of sorted) {
    const share = node.value / remTotal;
    const horizontal = remW >= remH;
    const rectW = horizontal ? remW * share : remW;
    const rectH = horizontal ? remH : remH * share;

    if (node.children.length) {
      group.appendChild(
        svgNode('rect', {
          x: formatGeometryNumber(cursorX),
          y: formatGeometryNumber(cursorY),
          width: formatGeometryNumber(rectW),
          height: formatGeometryNumber(rectH),
          fill: node.color,
          'fill-opacity': 0.2,
          stroke: '#FFFFFF',
          'stroke-width': 2
        })
      );
      const headerH = rectH > 26 ? 14 : 0;
      if (headerH && rectW > 28) {
        group.appendChild(
          svgNode(
            'text',
            {
              x: formatGeometryNumber(cursorX + 4),
              y: formatGeometryNumber(cursorY + 11),
              'font-size': 10,
              'font-weight': '600',
              fill: '#1F2937'
            },
            node.label
          )
        );
      }
      layoutTreemapNodes(node.children, cursorX + 2, cursorY + headerH + 2, Math.max(rectW - 4, 0), Math.max(rectH - headerH - 4, 0), group, depth + 1);
    } else {
      group.appendChild(
        svgNode('rect', {
          x: formatGeometryNumber(cursorX),
          y: formatGeometryNumber(cursorY),
          width: formatGeometryNumber(rectW),
          height: formatGeometryNumber(rectH),
          fill: node.color,
          'fill-opacity': Math.max(0.55, 0.92 - depth * 0.12),
          stroke: '#FFFFFF',
          'stroke-width': 1.5,
          'data-treemap-leaf': node.label
        })
      );
      if (rectW > 28 && rectH > 16) {
        group.appendChild(
          svgNode(
            'text',
            {
              x: formatGeometryNumber(cursorX + rectW / 2),
              y: formatGeometryNumber(cursorY + rectH / 2 + 3.5),
              'text-anchor': 'middle',
              'font-size': 10,
              fill: '#FFFFFF'
            },
            node.label
          )
        );
      }
    }

    if (horizontal) {
      cursorX += rectW;
      remW -= rectW;
    } else {
      cursorY += rectH;
      remH -= rectH;
    }
    remTotal -= node.value;
  }
}

export function renderTreemapChart(svg: SVGSVGElement, item: ChartItem, bounds: ChartExPlotBounds): void {
  const { roots } = buildHierarchyRoots(item);
  if (!roots.length) return;
  const group = svgNode('g', { class: 'pptxv-chart-treemap' });
  const plotW = Math.max(bounds.plotRight - bounds.plotLeft, 1);
  const plotH = Math.max(bounds.plotBottom - bounds.plotTop, 1);
  layoutTreemapNodes(roots, bounds.plotLeft, bounds.plotTop, plotW, plotH, group, 0);
  svg.appendChild(group);
}

function annularArcPath(cx: number, cy: number, rInner: number, rOuter: number, startAngle: number, endAngle: number): string {
  const sweep = Math.min(endAngle - startAngle, Math.PI * 2 - 0.0001);
  const a0 = startAngle - Math.PI / 2;
  const a1 = a0 + sweep;
  const large = sweep > Math.PI ? 1 : 0;
  const ox0 = cx + rOuter * Math.cos(a0);
  const oy0 = cy + rOuter * Math.sin(a0);
  const ox1 = cx + rOuter * Math.cos(a1);
  const oy1 = cy + rOuter * Math.sin(a1);
  const ix1 = cx + rInner * Math.cos(a1);
  const iy1 = cy + rInner * Math.sin(a1);
  const ix0 = cx + rInner * Math.cos(a0);
  const iy0 = cy + rInner * Math.sin(a0);
  return [
    `M ${formatGeometryNumber(ox0)} ${formatGeometryNumber(oy0)}`,
    `A ${formatGeometryNumber(rOuter)} ${formatGeometryNumber(rOuter)} 0 ${large} 1 ${formatGeometryNumber(ox1)} ${formatGeometryNumber(oy1)}`,
    `L ${formatGeometryNumber(ix1)} ${formatGeometryNumber(iy1)}`,
    `A ${formatGeometryNumber(rInner)} ${formatGeometryNumber(rInner)} 0 ${large} 0 ${formatGeometryNumber(ix0)} ${formatGeometryNumber(iy0)}`,
    'Z'
  ].join(' ');
}

export function renderSunburstChart(svg: SVGSVGElement, item: ChartItem, bounds: ChartExPlotBounds): void {
  const { roots, maxDepth } = buildHierarchyRoots(item);
  if (!roots.length || maxDepth <= 0) return;
  const group = svgNode('g', { class: 'pptxv-chart-sunburst' });
  const cx = (bounds.plotLeft + bounds.plotRight) / 2;
  const cy = (bounds.plotTop + bounds.plotBottom) / 2;
  const outerMax = Math.max(Math.min(bounds.plotRight - bounds.plotLeft, bounds.plotBottom - bounds.plotTop) * 0.46, 12);
  const innerHole = outerMax * 0.22;
  const ringStep = (outerMax - innerHole) / maxDepth;

  const drawLevel = (nodes: HierarchyNode[], depth: number, startAngle: number, endAngle: number) => {
    const total = nodes.reduce((sum, n) => sum + n.value, 0);
    if (total <= 0) return;
    let angle = startAngle;
    const rInner = innerHole + depth * ringStep;
    const rOuter = rInner + ringStep;

    for (const node of nodes) {
      const span = ((endAngle - startAngle) * node.value) / total;
      const nextAngle = angle + span;
      group.appendChild(
        svgNode('path', {
          d: annularArcPath(cx, cy, rInner, rOuter, angle, nextAngle),
          fill: node.color,
          'fill-opacity': Math.max(0.45, 0.95 - depth * 0.2),
          stroke: '#FFFFFF',
          'stroke-width': 1.2,
          'data-sunburst-depth': depth,
          'data-sunburst-label': node.label
        })
      );
      if (span > 0.28 && ringStep > 14) {
        const midAngle = (angle + nextAngle) / 2 - Math.PI / 2;
        const rMid = (rInner + rOuter) / 2;
        group.appendChild(
          svgNode(
            'text',
            {
              x: formatGeometryNumber(cx + rMid * Math.cos(midAngle)),
              y: formatGeometryNumber(cy + rMid * Math.sin(midAngle) + 3),
              'text-anchor': 'middle',
              'font-size': 9,
              fill: '#FFFFFF'
            },
            node.label
          )
        );
      }
      if (node.children.length) {
        drawLevel(node.children, depth + 1, angle, nextAngle);
      }
      angle = nextAngle;
    }
  };

  drawLevel(roots, 0, 0, Math.PI * 2);
  svg.appendChild(group);
}

const SURFACE_BAND_COLORS = ['#2B5C8F', '#4E89AE', '#68B0AB', '#9FD8CB', '#F4D35E', '#EE964B', '#D95D39'];

export function renderSurfaceChart(svg: SVGSVGElement, item: ChartItem, bounds: ChartExPlotBounds): void {
  const rows = item.series.length;
  const cols = item.series.reduce((max, s) => Math.max(max, s.values.length), item.categories.length);
  if (rows === 0 || cols === 0) return;

  const numericValues: number[] = [];
  for (const series of item.series) {
    for (const v of series.values) {
      if (v !== null && Number.isFinite(v)) numericValues.push(v);
    }
  }
  if (!numericValues.length) return;

  const minVal = Math.min(...numericValues);
  const maxVal = Math.max(...numericValues);
  const span = maxVal - minVal || 1;
  const wireframe = Boolean(item.surface?.wireframe);

  const group = svgNode('g', { class: 'pptxv-chart-surface', 'data-wireframe': wireframe ? 'true' : 'false' });
  const plotW = Math.max(bounds.plotRight - bounds.plotLeft, 1);
  const plotH = Math.max(bounds.plotBottom - bounds.plotTop, 1);
  const cellW = plotW / cols;
  const cellH = plotH / rows;
  const fontSize = Math.max(9, Math.min(11, bounds.height * 0.03));

  for (let r = 0; r < rows; r++) {
    const series = item.series[r];
    const y = bounds.plotTop + (rows - 1 - r) * cellH;
    for (let c = 0; c < cols; c++) {
      const val = series.values[c];
      if (val === null || val === undefined || !Number.isFinite(val)) continue;
      const ratio = Math.min(1, Math.max(0, (val - minVal) / span));
      const bandIdx = Math.min(SURFACE_BAND_COLORS.length - 1, Math.floor(ratio * SURFACE_BAND_COLORS.length));
      const bandColor = SURFACE_BAND_COLORS[bandIdx];
      const x = bounds.plotLeft + c * cellW;
      group.appendChild(
        svgNode('rect', {
          x: formatGeometryNumber(x),
          y: formatGeometryNumber(y),
          width: formatGeometryNumber(cellW),
          height: formatGeometryNumber(cellH),
          fill: wireframe ? 'none' : bandColor,
          stroke: wireframe ? bandColor : '#FFFFFF',
          'stroke-width': wireframe ? 1.5 : 0.75,
          'data-surface-band': bandIdx
        })
      );
    }
    group.appendChild(
      svgNode(
        'text',
        {
          x: formatGeometryNumber(bounds.plotLeft - 6),
          y: formatGeometryNumber(y + cellH / 2 + fontSize * 0.35),
          'text-anchor': 'end',
          'font-size': formatGeometryNumber(fontSize),
          fill: '#595959'
        },
        series.name
      )
    );
  }

  for (let c = 0; c < cols; c++) {
    const label = item.categories[c];
    if (!label) continue;
    const cx = bounds.plotLeft + (c + 0.5) * cellW;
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
