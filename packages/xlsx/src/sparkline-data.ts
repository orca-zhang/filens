import { parseSheetRange } from './columns';
import { readTextValue } from './rich-text';
import type { colorReader } from './style-appearance';
import type { ParsedMerge } from './types';
import { readLocalPath, readPath, readXmlBoolean, toArray } from './xml-values';

export const sparklineExtensionUri = '{05c60535-1f16-4fd2-b633-f4f36f0b64e0}';
export const sparklineBatchAttribute = 'filensSparklineBatch';

interface SparklineSource extends ParsedMerge { sheet?: string }

export interface ParsedSparkline {
  row: number;
  column: number;
  source: SparklineSource;
}

const pointStyles = ['markers', 'negative', 'high', 'low', 'first', 'last'] as const;
type PointStyle = typeof pointStyles[number];

export interface ParsedSparklineGroup {
  entries: ParsedSparkline[];
  type: 'line' | 'column' | 'stacked';
  empty: 'gap' | 'span' | 'zero';
  dateAxis?: SparklineSource;
  displayHidden: boolean;
  rightToLeft: boolean;
  axis?: string;
  minimum?: 'group' | number;
  maximum?: 'group' | number;
  weight: number;
  color: string;
  points: Partial<Record<PointStyle, string>>;
}

function readSource(node: unknown): SparklineSource | undefined {
  const formula = readTextValue(node).trim();
  if (formula.length > 100) return undefined;
  const separator = formula.lastIndexOf('!');
  const reference = parseSheetRange(formula.slice(separator + 1));
  if (!reference || (reference.firstRow !== reference.lastRow && reference.firstColumn !== reference.lastColumn)) return;
  if (separator < 0) return reference;
  const token = formula.slice(0, separator);
  const name = /^'((?:[^']|'')+)'$/.exec(token)?.[1].replace(/''/g, "'") ?? token;
  if (!name || name.length > 31 || /[\[\]:/\\?*]/.test(name)) return;
  return { ...reference, sheet: name.toLowerCase() };
}

export function appendSparklineEntries(entries: ParsedSparkline[], list: unknown): void {
  let previousText: unknown, previous: SparklineSource | undefined;
  for (const entry of toArray(readLocalPath(list, ['sparkline']))) {
    const destination = parseSheetRange(readTextValue(readLocalPath(entry, ['sqref'])).trim());
    if (!destination || destination.firstRow !== destination.lastRow || destination.firstColumn !== destination.lastColumn) continue;
    const formula = readLocalPath(entry, ['f']);
    if (formula !== previousText) {
      previousText = formula;
      previous = readSource(formula);
    }
    if (previous) entries.push({ row: destination.firstRow, column: destination.firstColumn, source: previous });
  }
}

export function readSparklineGroups(document: unknown, color: ReturnType<typeof colorReader>, batches: ParsedSparkline[][] = []): ParsedSparklineGroup[] {
  const groups: ParsedSparklineGroup[] = [];
  for (const extension of toArray(readPath(document, ['worksheet', 'extLst', 'ext']))) {
    if (String(readPath(extension, ['uri'])).toLowerCase() !== sparklineExtensionUri) continue;
    for (const node of toArray(readLocalPath(extension, ['sparklineGroups', 'sparklineGroup']))) {
      const list = readLocalPath(node, ['sparklines']);
      const batch = readPath(list, [sparklineBatchAttribute]);
      const entries = typeof batch === 'string' && /^\d+$/.test(batch) ? batches[Number(batch)] ?? [] : [];
      appendSparklineEntries(entries, list);
      if (!entries.length) continue;
      const saved = (name: string) => readPath(node, [name]);
      const enabled = (name: string) => readXmlBoolean(saved(name)) === true;
      const bound = (side: 'min' | 'max') => {
        const type = saved(side + 'AxisType');
        if (type === 'group') return type;
        const value = Number(saved(side === 'min' ? 'manualMin' : 'manualMax'));
        return type === 'custom' && Number.isFinite(value) ? value : undefined;
      };
      const pointColor = (name: string) => color(readLocalPath(node, ['color' + name]));
      const type = saved('type'), empty = saved('displayEmptyCellsAs'), weight = Number(saved('lineWeight'));
      const points: ParsedSparklineGroup['points'] = {};
      for (const point of pointStyles) {
        if (enabled(point)) points[point] = pointColor(point[0].toUpperCase() + point.slice(1)) ?? '#C00000';
      }
      groups.push({ entries, type: type === 'column' || type === 'stacked' ? type : 'line',
        empty: empty === 'gap' || empty === 'span' ? empty : 'zero',
        dateAxis: enabled('dateAxis') ? readSource(readLocalPath(node, ['f'])) : undefined,
        displayHidden: enabled('displayHidden'), rightToLeft: enabled('rightToLeft'),
        axis: enabled('displayXAxis') ? pointColor('Axis') ?? '#000000' : undefined,
        minimum: bound('min'), maximum: bound('max'),
        weight: weight > 0 ? Math.min(weight, 12) : 0.75, color: pointColor('Series') ?? '#376092', points });
    }
  }
  return groups;
}
