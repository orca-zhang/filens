import type { ChartItem, ChartSeries, FillStyle, ItemTransform, LineStyle, ShadowStyle } from '@filens/core';
import type { IworkArchiveIndex, IworkArchiveRecord } from '../types';
import { asArray, asObject, getRecord, readField } from './helpers';

const IWORK_CHART_PALETTE = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#8b5cf6',
  '#06b6d4',
  '#ec4899',
  '#84cc16'
];

interface ChartDrawableStyleOptions {
  fill?: FillStyle;
  line?: LineStyle;
  shadow?: ShadowStyle;
  opacity?: number;
  href?: string;
}

function mapIworkChartType(code: number | undefined): {
  chartType: ChartItem['chartType'];
  grouping: ChartItem['grouping'];
  holeSize?: number;
} {
  switch (code) {
    case 1:
    case 11:
      return { chartType: 'bar', grouping: 'clustered' };
    case 2:
    case 12:
      return { chartType: 'column', grouping: 'stacked' };
    case 3:
    case 13:
      return { chartType: 'bar', grouping: 'stacked' };
    case 4:
    case 14:
      return { chartType: 'area', grouping: 'clustered' };
    case 5:
    case 15:
      return { chartType: 'area', grouping: 'stacked' };
    case 6:
    case 16:
      return { chartType: 'line', grouping: 'clustered' };
    case 7:
    case 17:
      return { chartType: 'pie', grouping: 'clustered' };
    case 8:
      return { chartType: 'scatter', grouping: 'clustered' };
    case 9:
      return { chartType: 'bubble', grouping: 'clustered' };
    case 18:
    case 19:
      return { chartType: 'combo', grouping: 'clustered' };
    case 20:
    case 21:
      return { chartType: 'doughnut', grouping: 'clustered', holeSize: 50 };
    case 22:
      return { chartType: 'radar', grouping: 'clustered' };
    case 0:
    case 10:
    default:
      return { chartType: 'column', grouping: 'clustered' };
  }
}

function resolveChartArchive(
  archive: IworkArchiveIndex,
  drawable: Record<string, unknown>,
  drawableRecord?: IworkArchiveRecord
): Record<string, unknown> | undefined {
  if (
    readField(drawable, ['grid']) !== undefined ||
    readField(drawable, ['chartType', 'chart_type']) !== undefined
  ) {
    return drawable;
  }

  for (const key of ['chart', 'chartArchive', 'chart_archive', 'chartModel', 'chart_model']) {
    const raw = readField(drawable, [key]);
    const rec = getRecord(archive, raw);
    const val = asObject(rec?.value ?? raw);
    if (val && (readField(val, ['grid']) !== undefined || readField(val, ['chartType', 'chart_type']) !== undefined)) {
      return val;
    }
  }

  if (drawableRecord?.typeName === 'TSCH.ChartDrawableArchive' || drawableRecord?.typeName === 'TSCH.ChartArchive') {
    for (const refId of drawableRecord.objectReferences ?? []) {
      const refRec = archive.records[String(refId)];
      if (refRec?.typeName === 'TSCH.ChartArchive') {
        const val = asObject(refRec.value);
        if (val) return val;
      }
    }
  }

  return undefined;
}

function readGridCellNumber(cell: unknown): number {
  const obj = asObject(cell);
  if (!obj) {
    return typeof cell === 'number' && Number.isFinite(cell) ? cell : 0;
  }
  const value =
    readField<number>(obj, ['numericValue', 'numeric_value']) ??
    readField<number>(obj, ['durationValue', 'duration_value']) ??
    readField<number>(obj, ['dateValue', 'date_value', 'dateValue_1_0']);
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readChartTitle(
  archive: IworkArchiveIndex,
  chartArchive: Record<string, unknown>
): string | undefined {
  const direct = readField<string>(chartArchive, ['title', 'chartTitle', 'chart_title']);
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const nonStyleRef = readField(chartArchive, ['chartNonStyle', 'chart_non_style']);
  const nonStyle = asObject(getRecord(archive, nonStyleRef)?.value ?? nonStyleRef);
  const nonStyleTitle = readField<string>(nonStyle, ['title', 'defaultTitle', 'default_title']);
  if (typeof nonStyleTitle === 'string' && nonStyleTitle.trim()) return nonStyleTitle.trim();
  return undefined;
}

export function buildIworkChartItem(
  archive: IworkArchiveIndex,
  drawable: Record<string, unknown>,
  drawableRecord: IworkArchiveRecord | undefined,
  transform: ItemTransform,
  order: number,
  style: ChartDrawableStyleOptions = {}
): (ChartItem & { opacity?: number }) | undefined {
  const chartArchive = resolveChartArchive(archive, drawable, drawableRecord);
  if (!chartArchive) return undefined;

  const grid = asObject(readField(chartArchive, ['grid']));
  const rowNames = asArray<string>(readField(grid, ['rowName', 'row_name'])).map((s) => String(s ?? ''));
  const columnNames = asArray<string>(readField(grid, ['columnName', 'column_name'])).map((s) => String(s ?? ''));
  const gridRows = asArray<Record<string, unknown>>(readField(grid, ['gridRow', 'grid_row'])).map((row) =>
    asArray(readField(row, ['value'])).map(readGridCellNumber)
  );

  if (!gridRows.length && !rowNames.length && !columnNames.length) {
    return undefined;
  }

  const chartTypeCode = readField<number>(chartArchive, ['chartType', 'chart_type']);
  const { chartType, grouping, holeSize } = mapIworkChartType(chartTypeCode);
  const seriesDirection = readField<number>(chartArchive, ['seriesDirection', 'series_direction']) ?? 1;
  const seriesByRow = seriesDirection === 0;

  let categories: string[];
  const series: ChartSeries[] = [];

  if (seriesByRow) {
    const colCount = Math.max(columnNames.length, ...gridRows.map((r) => r.length), 0);
    categories = Array.from({ length: colCount }, (_, i) => columnNames[i] || `Category ${i + 1}`);
    const rowCount = Math.max(rowNames.length, gridRows.length);
    for (let r = 0; r < rowCount; r++) {
      const color = IWORK_CHART_PALETTE[r % IWORK_CHART_PALETTE.length];
      const values = Array.from({ length: colCount }, (_, c) => gridRows[r]?.[c] ?? 0);
      series.push({
        name: rowNames[r] || `Series ${r + 1}`,
        values,
        color,
        fill: { type: 'solid', color }
      });
    }
  } else {
    const rowCount = Math.max(rowNames.length, gridRows.length);
    categories = Array.from({ length: rowCount }, (_, i) => rowNames[i] || `Category ${i + 1}`);
    const colCount = Math.max(columnNames.length, ...gridRows.map((r) => r.length), 0);
    for (let c = 0; c < colCount; c++) {
      const color = IWORK_CHART_PALETTE[c % IWORK_CHART_PALETTE.length];
      const values = Array.from({ length: rowCount }, (_, r) => gridRows[r]?.[c] ?? 0);
      series.push({
        name: columnNames[c] || `Series ${c + 1}`,
        values,
        color,
        fill: { type: 'solid', color }
      });
    }
  }

  const title = readChartTitle(archive, chartArchive);
  const hasLegend = readField(chartArchive, ['legendFrame', 'legend_frame']) !== undefined || series.length > 1;

  return {
    id: `chart-${drawableRecord?.id ?? order}-${order}`,
    kind: 'chart',
    name: title ?? 'Chart',
    order,
    groupPath: [],
    transform: {
      ...transform,
      width: transform.width > 0 ? transform.width : 360,
      height: transform.height > 0 ? transform.height : 240
    },
    fill: style.fill ?? { type: 'none' },
    line: style.line,
    shadow: style.shadow,
    href: style.href,
    opacity: style.opacity,
    chartType,
    grouping,
    ...(holeSize !== undefined ? { holeSize } : {}),
    ...(title ? { title } : {}),
    legendPosition: hasLegend ? 'bottom' : 'none',
    categories,
    series
  };
}
