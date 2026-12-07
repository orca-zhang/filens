import { visitWorksheetRangeNumbers, worksheetRangeSource, type SavedWorksheetValues } from './cell-value';
import { memoizeWithFormulaTime } from './formula-clock';
import type { ParsedSparkline, ParsedSparklineGroup } from './sparkline-data';
import type { ParsedSheet } from './types';
import { VisibleTracks } from './visible-tracks';

const svgNamespace = 'http://www.w3.org/2000/svg';
// A 34-bit cell address and a 19-bit ordinal fit in an exact JS integer.
const indexBlockSize = 2 ** 19;
type SparklineIndex = { blocks: Float64Array[]; groupStarts: Uint32Array };
const positions = new WeakMap<ParsedSheet, SparklineIndex>();
const sourceTracks = new WeakMap<ParsedSheet, { rows: VisibleTracks; columns: VisibleTracks }>();
const position = (row: number, column: number) => ((row - 1) * 16_384 + column - 1) * indexBlockSize;

function indexSparklines(groups: readonly ParsedSparklineGroup[]): SparklineIndex {
  const groupStarts = new Uint32Array(groups.length);
  let count = 0;
  for (let index = 0; index < groups.length; index++) {
    groupStarts[index] = count;
    count += groups[index].entries.length;
  }
  const blocks: Float64Array[] = [];
  let block: Float64Array, ordinal = 0;
  for (const { entries } of groups) for (const { row, column } of entries) {
    const slot = ordinal % indexBlockSize;
    if (!slot) {
      block = new Float64Array(Math.min(indexBlockSize, count - ordinal));
      blocks.push(block);
    }
    block![slot] = position(row, column) + slot;
    ordinal++;
  }
  for (const block of blocks) block.sort();
  return { blocks, groupStarts };
}

function upperBound(keys: Float64Array | Uint32Array, address: number): number {
  let first = 0, last = keys.length;
  while (first < last) {
    const middle = first + ((last - first) >>> 1);
    if (keys[middle] <= address) first = middle + 1;
    else last = middle;
  }
  return first;
}

function sparklineOrdinal(blocks: readonly Float64Array[], address: number): number {
  // Search the newest declarations first, then select the last duplicate in that block.
  for (let index = blocks.length - 1; index >= 0; index--) {
    const block = blocks[index];
    const record = block[upperBound(block, address + (indexBlockSize - 1)) - 1];
    if (record >= address) return index * indexBlockSize + record % indexBlockSize;
  }
  return -1;
}

type Source = ParsedSparkline['source'];
type Point = { slot: number; value: number; date?: number };
type Bounds = { min: number; max: number };
type Series = Bounds & { points: readonly Point[]; length: number };
type SavedValues = true | SavedWorksheetValues | undefined;
const noPoints: readonly Point[] = [];
const sharedScales = new WeakMap<ParsedSheet, {
  saved: SavedValues;
  revision?: number;
  bounds: Map<ParsedSparklineGroup, () => Bounds>;
}>();

function readSeries(sheet: ParsedSheet, source: Source, group: ParsedSparklineGroup, saved: SavedValues,
  dates?: Map<number, number>, plot = true): Series | undefined {
  const target = worksheetRangeSource(sheet, source.sheet, saved);
  if (!target || (group.dateAxis && !dates)) return undefined;
  const vertical = source.firstColumn === source.lastColumn;
  const first = vertical ? source.firstRow : source.firstColumn, last = vertical ? source.lastRow : source.lastColumn;
  let tracks: VisibleTracks | undefined;
  if (!group.displayHidden && (target.hiddenRows?.length || target.hiddenColumns?.length)) {
    let layout = sourceTracks.get(target);
    if (!layout) sourceTracks.set(target, layout = {
      rows: new VisibleTracks(1_048_576, target.hiddenRows), columns: new VisibleTracks(16_384, target.hiddenColumns)
    });
    if (vertical ? !layout.columns.includes(source.firstColumn) : !layout.rows.includes(source.firstRow)) return undefined;
    tracks = vertical ? layout.rows : layout.columns;
  }
  const visible = (coordinate: number) => !tracks || tracks.includes(coordinate);
  const offset = tracks?.before(first) ?? first - 1;
  const length = tracks ? tracks.before(last + 1) - offset : last - first + 1;
  const points: Point[] | undefined = plot ? [] : undefined;
  let min = Infinity, max = -Infinity;
  function add(slot: number, value: number, date?: number) {
    points?.push({ slot, value, date });
    if (Number.isFinite(value)) { min = Math.min(min, value); max = Math.max(max, value); }
  }
  let next = 0;
  function zeros(end: number) {
    if (group.empty !== 'zero' || end <= next) return;
    // Two endpoints represent a whole blank run, even for a nearly empty million-row range.
    add(next, 0);
    if (end - next > 1) add(end - 1, 0);
  }
  const datedValues = dates && new Map<number, number>();
  const ready = visitWorksheetRangeNumbers(target, source, (row, column, value) => {
    const coordinate = vertical ? row : column;
    if (!visible(coordinate)) return;
    if (datedValues) { datedValues.set(coordinate - first, value); return; }
    const slot = tracks ? tracks.before(coordinate) - offset : coordinate - first;
    zeros(slot);
    add(slot, value);
    next = slot + 1;
  }, saved);
  if (!ready) return undefined;
  if (dates) {
    for (const [index, date] of dates) {
      if (index > last - first || !visible(first + index)) continue;
      add(index, datedValues?.get(index) ?? (group.empty === 'zero' ? 0 : NaN), date);
    }
    points?.sort((a, b) => a.date! - b.date! || a.slot - b.slot);
    points?.forEach((point, index) => { point.slot = index; });
  } else zeros(length);
  return { min, max, points: points ?? noPoints, length };
}

function readDates(sheet: ParsedSheet, axis: Source, saved: SavedValues): Map<number, number> | undefined {
  const source = worksheetRangeSource(sheet, axis.sheet, saved);
  if (!source) return undefined;
  const values = new Map<number, number>();
  const ready = visitWorksheetRangeNumbers(source, axis, (row, column, value) => {
    if (Number.isFinite(value)) values.set(row - axis.firstRow + column - axis.firstColumn, value);
  }, saved);
  return ready ? values : undefined;
}

function measureGroup(sheet: ParsedSheet, group: ParsedSparklineGroup, saved: SavedValues): Bounds {
  const dates = group.dateAxis && readDates(sheet, group.dateAxis, saved);
  let min = Infinity, max = -Infinity, previous: Source | undefined;
  for (const { source } of group.entries) {
    if (source === previous) continue;
    previous = source;
    const data = readSeries(sheet, source, group, saved, dates, false);
    if (data) { min = Math.min(min, data.min); max = Math.max(max, data.max); }
  }
  return { min, max };
}

export function createSparklinePainter(sheet: ParsedSheet, saved?: true | SavedWorksheetValues) {
  const groups = sheet.sparklines;
  if (!groups?.length) return undefined;
  let index = positions.get(sheet);
  if (!index) {
    index = indexSparklines(groups);
    positions.set(sheet, index);
  }
  const { blocks, groupStarts } = index;
  const revision = typeof saved === 'object' ? saved.revision : undefined;
  let scales = sharedScales.get(sheet);
  if (!scales || scales.saved !== saved || scales.revision !== revision) {
    scales = { saved, revision, bounds: new Map() };
    sharedScales.set(sheet, scales);
  }
  const groupBounds = scales.bounds;
  const dateAxes = new Map<Source, Map<number, number> | undefined>();
  return (document: Document, row: number, column: number): SVGSVGElement | undefined => {
    const ordinal = sparklineOrdinal(blocks, position(row, column));
    if (ordinal < 0) return undefined;
    const groupIndex = upperBound(groupStarts, ordinal) - 1;
    const group = groups[groupIndex];
    const entry = group.entries[ordinal - groupStarts[groupIndex]];
    const axis = group.dateAxis;
    let dates: Map<number, number> | undefined;
    if (axis) {
      if (!dateAxes.has(axis)) dateAxes.set(axis, readDates(sheet, axis, saved));
      dates = dateAxes.get(axis);
    }
    const series = readSeries(sheet, entry.source, group, saved, dates);
    if (!series || series.min > series.max) return undefined;

    let bounds: Bounds | undefined;
    if (group.type !== 'stacked' && (group.minimum === 'group' || group.maximum === 'group')) {
      let measure = groupBounds.get(group);
      if (!measure) {
        measure = memoizeWithFormulaTime(sheet, () => measureGroup(sheet, group, saved));
        groupBounds.set(group, measure);
      }
      bounds = measure();
    }
    return drawSparkline(document, group, series, bounds);
  };
}

function drawSparkline(document: Document, group: ParsedSparklineGroup, series: Series, bounds?: Bounds): SVGSVGElement {
  const { points, length, min, max } = series;
  const line = group.type === 'line';
  const automaticMin = group.minimum === 'group' ? Math.min(min, bounds?.min ?? min) : min;
  const automaticMax = group.maximum === 'group' ? Math.max(max, bounds?.max ?? max) : max;
  let bottom = typeof group.minimum === 'number' ? group.minimum : automaticMin;
  let top = typeof group.maximum === 'number' ? group.maximum : automaticMax;
  if (bottom > top) { bottom = automaticMin; top = automaticMax; }
  if (!line && bottom === top) { bottom = Math.min(0, bottom); top = Math.max(0, top); }
  if (group.type === 'stacked') { bottom = -1; top = 1; }
  // Normalize before subtracting opposite extremes to keep the plot finite.
  const scale = Math.max(Math.abs(top), Math.abs(bottom)) || 1;
  const extent = top / scale - bottom / scale;
  const y = (value: number) => 8 + 84 * (extent
    ? 1 - (Math.max(bottom, Math.min(top, value)) / scale - bottom / scale) / extent : 0.5);
  const start = points[0].date ?? 0;
  const end = points.at(-1)!.date ?? (length - 1);
  let interval = 1;
  if (points[0].date !== undefined && start < end) {
    interval = end - start;
    for (let i = 1; i < points.length; i++) {
      const distance = points[i].date! - points[i - 1].date!;
      if (distance > 0) interval = Math.min(interval, distance);
    }
  }
  const plot = end - start + interval;
  const barWidth = 96 * interval * 0.68 / plot;
  const axis = y(0);
  const svg = document.createElementNS(svgNamespace, 'svg');
  svg.classList.add('xlsxv-sparkline');
  svg.dataset.xlsxSparkline = group.type;
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  const paths = new Map<string, string>();
  const add = (color: string, path: string) => paths.set(color, (paths.get(color) ?? '') + path);
  const draw = (color: string, data: string, width = 0) => {
    if (!data) return;
    const path = document.createElementNS(svgNamespace, 'path');
    path.setAttribute('d', data);
    path.setAttribute('fill', width ? 'none' : color);
    if (width) {
      path.setAttribute('stroke', color);
      path.setAttribute('stroke-width', String(width));
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('vector-effect', 'non-scaling-stroke');
    }
    svg.append(path);
  };
  if (group.axis && min < 0 && max > 0 && bottom < 0 && top > 0) draw(group.axis, `M0 ${axis}H100`, 1);
  const first = points.findIndex(({ value }) => Number.isFinite(value));
  let last = points.length - 1;
  while (!Number.isFinite(points[last].value)) last--;
  const styles = group.points;
  let previous = -1, path = '';
  function marker(index: number, value: number): string | undefined {
    return (index === first ? styles.first : undefined) ?? (index === last ? styles.last : undefined)
      ?? (value === max ? styles.high : undefined) ?? (value === min ? styles.low : undefined)
      ?? (value < 0 ? styles.negative : undefined) ?? styles.markers;
  }
  for (let index = first; index <= last; index++) {
    const { slot, date, value } = points[index];
    if (!Number.isFinite(value)) continue;
    const ratio = ((date ?? slot) - start + interval / 2) / plot;
    const x = 2 + 96 * (group.rightToLeft ? 1 - ratio : ratio);
    let height = y(group.type === 'stacked' ? Math.sign(value) : value);
    const color = marker(index, value);
    if (line) {
      const connect = group.empty === 'span' || (previous >= 0 &&
        (group.empty === 'zero' ? previous + 1 === index : points[previous].slot + 1 === slot));
      path += `${path && connect ? 'L' : 'M'}${x} ${height}`;
      if (color || first === last) add(color ?? group.color, `M${x} ${height}h0`);
    } else if (value) {
      if (height === axis) height -= 2.5 * Math.sign(value);
      add(color ?? group.color, `M${x - barWidth / 2} ${axis}V${height}h${barWidth}V${axis}Z`);
    }
    previous = index;
  }
  if (line) draw(group.color, path, group.weight * 4 / 3);
  for (const [color, path] of paths) draw(color, path, line ? 3 : 0);
  return svg;
}
