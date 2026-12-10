import type { ChartItem, ChartSeries } from '@filens/core/presentation-support';

type XmlRecord = Record<string, unknown>;

interface ChartExDataSet {
  categories: string[];
  hierarchyLevels: string[][];
  values: Array<number | null>;
  valueFormatCode?: string;
}

export interface ParsedChartEx {
  chartType: ChartItem['chartType'];
  title?: string;
  categories: string[];
  series: ChartSeries[];
  legendPosition: ChartItem['legendPosition'];
  waterfall?: ChartItem['waterfall'];
  boxWhisker?: ChartItem['boxWhisker'];
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function asRecord(value: unknown): XmlRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as XmlRecord) : undefined;
}

function readText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  const record = asRecord(value);
  if (!record) return undefined;
  if (typeof record['#text'] === 'string') return record['#text'];
  if (typeof record['#text'] === 'number') return String(record['#text']);
  return undefined;
}

function readRichText(node: unknown): string | undefined {
  const record = asRecord(node);
  if (!record) return readText(node);
  const paragraphs = asArray(record['a:p']);
  if (!paragraphs.length) return readText(record['cx:v']);
  const lines = paragraphs
    .map((p) => {
      const pRec = asRecord(p);
      if (!pRec) return '';
      const runs = asArray(pRec['a:r']);
      return runs.map((r) => readText(asRecord(r)?.['a:t']) ?? '').join('');
    })
    .filter((line) => line.length > 0);
  return lines.length ? lines.join('\n') : undefined;
}

function collectDimensionLevelPoints(lvlNode: XmlRecord | undefined): Array<{ idx: number; text: string }> {
  if (!lvlNode) return [];
  const rawPoints = asArray(lvlNode['cx:pt']);
  const points: Array<{ idx: number; text: string }> = [];
  rawPoints.forEach((pt, fallbackIdx) => {
    const ptRec = asRecord(pt);
    const idxValue = ptRec?.idx !== undefined ? Number(ptRec.idx) : fallbackIdx;
    const text = readText(ptRec ?? pt);
    if (Number.isInteger(idxValue) && idxValue >= 0 && text !== undefined) {
      points.push({ idx: idxValue, text });
    }
  });
  return points;
}

function collectDimensionPoints(dimNode: XmlRecord | undefined): Array<{ idx: number; text: string }> {
  if (!dimNode) return [];
  const levels = asArray(dimNode['cx:lvl']);
  if (levels.length) {
    return collectDimensionLevelPoints(asRecord(levels[0]));
  }
  return collectDimensionLevelPoints(dimNode);
}

function parseChartExDataMap(chartData: XmlRecord | undefined): Map<string, ChartExDataSet> {
  const map = new Map<string, ChartExDataSet>();
  if (!chartData) return map;
  for (const dataNode of asArray(chartData['cx:data'])) {
    const record = asRecord(dataNode);
    if (!record) continue;
    const id = String(record.id ?? '0');
    const strDims = asArray(record['cx:strDim']).map(asRecord).filter((n): n is XmlRecord => Boolean(n));
    const numDims = asArray(record['cx:numDim']).map(asRecord).filter((n): n is XmlRecord => Boolean(n));
    const catDim = strDims.find((d) => d.type === 'cat') ?? strDims[0];
    const valDim = numDims.find((d) => d.type === 'val') ?? numDims[0];

    const rawLevels = asArray(catDim?.['cx:lvl']).map(asRecord).filter((n): n is XmlRecord => Boolean(n));
    const levelPointLists = rawLevels.length
      ? rawLevels.map((lvl) => collectDimensionLevelPoints(lvl))
      : [collectDimensionPoints(catDim)];
    const valPoints = collectDimensionPoints(valDim);
    const maxLen = Math.max(
      ...levelPointLists.map((pts) => pts.reduce((m, p) => Math.max(m, p.idx + 1), 0)),
      valPoints.reduce((m, p) => Math.max(m, p.idx + 1), 0)
    );
    // OOXML chartEx stores innermost (leaf) level first and outermost (branch) level last.
    const hierarchyLevels = levelPointLists
      .slice()
      .reverse()
      .map((pts, lvlIdx) => {
        const arr = Array.from({ length: maxLen }, () => '');
        for (const pt of pts) arr[pt.idx] = pt.text;
        // Forward-fill sparse parent labels
        if (lvlIdx < levelPointLists.length - 1) {
          let last = '';
          for (let i = 0; i < arr.length; i++) {
            if (arr[i]) last = arr[i];
            else arr[i] = last;
          }
        }
        return arr;
      });
    const leafLevel = hierarchyLevels[hierarchyLevels.length - 1] ?? [];
    const categories = Array.from({ length: maxLen }, (_, i) => leafLevel[i] || String(i + 1));
    const values: Array<number | null> = Array.from({ length: maxLen }, () => null);
    for (const pt of valPoints) {
      const parsed = Number(pt.text);
      values[pt.idx] = Number.isFinite(parsed) ? parsed : null;
    }
    const levels = asArray(valDim?.['cx:lvl']);
    const formatCode =
      (typeof asRecord(levels[0])?.formatCode === 'string' ? String(asRecord(levels[0])?.formatCode) : undefined) ??
      (typeof valDim?.formatCode === 'string' ? String(valDim.formatCode) : undefined);

    map.set(id, { categories, hierarchyLevels, values, valueFormatCode: formatCode });
  }
  return map;
}

function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * p;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
}

function computeBoxStats(samples: number[]) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const q1 = quantile(sorted, 0.25);
  const median = quantile(sorted, 0.5);
  const q3 = quantile(sorted, 0.75);
  const iqr = q3 - q1;
  const lowerFence = q1 - 1.5 * iqr;
  const upperFence = q3 + 1.5 * iqr;
  const inliers = sorted.filter((v) => v >= lowerFence && v <= upperFence);
  const outliers = sorted.filter((v) => v < lowerFence || v > upperFence);
  const min = inliers.length ? inliers[0] : sorted[0];
  const max = inliers.length ? inliers[inliers.length - 1] : sorted[sorted.length - 1];
  const mean = sorted.reduce((sum, v) => sum + v, 0) / sorted.length;
  return { min, q1, median, q3, max, mean, ...(outliers.length ? { outliers } : {}) };
}

function mapLegendPosition(legendNode: XmlRecord | undefined): ChartItem['legendPosition'] {
  if (!legendNode) return 'none';
  switch (String(legendNode.pos ?? 't')) {
    case 't': return 'top';
    case 'b': return 'bottom';
    case 'l': return 'left';
    case 'r': return 'right';
    default: return 'top';
  }
}

export function parseChartExSpace(
  chartSpace: XmlRecord,
  accentPalette: (index: number) => string
): ParsedChartEx | undefined {
  const chartNode = asRecord(chartSpace['cx:chart']);
  const plotArea = asRecord(chartNode?.['cx:plotArea']);
  const region = asRecord(plotArea?.['cx:plotAreaRegion']);
  const seriesNodes = asArray(region?.['cx:series']).map(asRecord).filter((n): n is XmlRecord => Boolean(n));
  if (!seriesNodes.length) return undefined;

  const dataMap = parseChartExDataMap(asRecord(chartSpace['cx:chartData']));
  const firstLayout = String(seriesNodes[0].layoutId ?? 'clusteredColumn');
  const chartType: ChartItem['chartType'] =
    firstLayout === 'waterfall' ? 'waterfall'
      : firstLayout === 'funnel' ? 'funnel'
        : firstLayout === 'boxWhisker' ? 'boxWhisker'
          : firstLayout === 'treemap' ? 'treemap'
            : firstLayout === 'sunburst' ? 'sunburst'
              : 'column';

  const titleNode = asRecord(chartNode?.['cx:title']);
  const txNode = asRecord(titleNode?.['cx:tx']);
  const title = readRichText(txNode?.['cx:rich']) ?? readText(asRecord(txNode?.['cx:txData'])?.['cx:v']);

  let categories: string[] = [];
  const series: ChartSeries[] = [];
  let waterfall: ChartItem['waterfall'];
  let boxWhisker: ChartItem['boxWhisker'];

  seriesNodes.forEach((sNode, index) => {
    const dataId = String(asRecord(sNode['cx:dataId'])?.val ?? index);
    const data = dataMap.get(dataId) ?? dataMap.values().next().value;
    if (!data) return;

    const tx = asRecord(sNode['cx:tx']);
    const name = readRichText(tx?.['cx:rich']) ?? readText(asRecord(tx?.['cx:txData'])?.['cx:v']) ?? `Series ${index + 1}`;
    const color = accentPalette(index);

    if (chartType === 'boxWhisker') {
      const grouped = new Map<string, number[]>();
      const order: string[] = [];
      data.values.forEach((v, i) => {
        if (v === null) return;
        const cat = data.categories[i] ?? String(i + 1);
        if (!grouped.has(cat)) {
          grouped.set(cat, []);
          order.push(cat);
        }
        grouped.get(cat)!.push(v);
      });
      if (!categories.length) categories = order;
      const boxStats = categories.map((cat) => computeBoxStats(grouped.get(cat) ?? []));
      const layoutPr = asRecord(sNode['cx:layoutPr']);
      const visibility = asRecord(layoutPr?.['cx:visibility']);
      boxWhisker = {
        showMeanMarker: visibility?.meanMarker !== '0' && visibility?.meanMarker !== 'false',
        showOutliers: visibility?.outliers !== '0' && visibility?.outliers !== 'false'
      };
      series.push({
        name,
        values: boxStats.map((st) => st?.median ?? null),
        boxStats,
        color,
        ...(data.valueFormatCode ? { valueFormatCode: data.valueFormatCode } : {})
      });
      return;
    }

    if (!categories.length) categories = [...data.categories];

    if (chartType === 'waterfall' && index === 0) {
      const layoutPr = asRecord(sNode['cx:layoutPr']);
      const subtotalsNode = asRecord(layoutPr?.['cx:subtotals']);
      const subtotalIndices = asArray(subtotalsNode?.['cx:idx'])
        .map((entry) => Number(asRecord(entry)?.val))
        .filter((idx) => Number.isInteger(idx) && idx >= 0);
      const visibility = asRecord(layoutPr?.['cx:visibility']);
      waterfall = {
        subtotalIndices,
        showConnectorLines: visibility?.connectorLines !== '0' && visibility?.connectorLines !== 'false',
        increaseColor: accentPalette(0),
        decreaseColor: accentPalette(1),
        totalColor: accentPalette(2)
      };
    }

    const hierarchyPalette =
      chartType === 'treemap' || chartType === 'sunburst'
        ? data.categories.map((_, i) => accentPalette(i))
        : undefined;

    series.push({
      name,
      values: [...data.values],
      color,
      ...(hierarchyPalette ? { pointStyles: hierarchyPalette.map((c) => ({ color: c })) } : {}),
      ...(chartType === 'treemap' || chartType === 'sunburst' ? { hierarchyLevels: data.hierarchyLevels } : {}),
      ...(data.valueFormatCode ? { valueFormatCode: data.valueFormatCode } : {})
    });
  });

  if (!series.length) return undefined;

  return {
    chartType,
    ...(title ? { title } : {}),
    categories,
    series,
    legendPosition: mapLegendPosition(asRecord(chartNode?.['cx:legend'])),
    ...(waterfall ? { waterfall } : {}),
    ...(boxWhisker ? { boxWhisker } : {})
  };
}
