import { conditionalIcons, isConditionalIconSet } from './conditional-icons';
import { MAX_FORMULA_LENGTH } from './formula-reader';
import { readTextValue } from './rich-text';
import type { colorReader } from './style-appearance';
import type { ConditionalThreshold, ParsedConditionalIcon, ParsedConditionalVisual, ParsedDataBar, ParsedIconSet } from './types';
import { readLocalPath, readPath, toArray } from './xml-values';

type ReadColor = ReturnType<typeof colorReader>;
const isFalse = (value: unknown) => value === '0' || value === 'false';
const isTrue = (value: unknown) => value === '1' || value === 'true';
const office2010Icons = new Set(['3Stars', '3Triangles', '5Boxes']);
const numericThreshold = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function readThreshold(node: unknown, extension = false): ConditionalThreshold | undefined {
  const type = readPath(node, ['type']);
  const formulaNode = extension ? readLocalPath(node, ['f']) : undefined;
  // Older LibreOffice exports stored x14 thresholds in a value attribute.
  const value = formulaNode === undefined ? readPath(node, ['val']) ?? (extension ? readPath(node, ['value']) : undefined)
    : readTextValue(formulaNode);
  const useDefault = extension && value === undefined;
  switch (type) {
    case 'autoMin': case 'autoMax': return extension ? { type } : undefined;
    case 'min': case 'max': return { type };
    case 'num': case 'percent': case 'percentile': {
      if (useDefault) return { type, value: 0 };
      const parameter = typeof value === 'string' ? value.trim() : '';
      if (!parameter || parameter.length > MAX_FORMULA_LENGTH) return undefined;
      // Excel also saves cell references and expressions as numeric CFVO parameters.
      if (!numericThreshold.test(parameter)) return { type: type === 'num' ? 'formula' : type, formula: parameter };
      const number = Number(parameter);
      return Number.isFinite(number) && (type === 'num' || number >= 0 && number <= 100) ? { type, value: number } : undefined;
    }
    case 'formula': {
      if (useDefault) return { type: 'num', value: 0 };
      if (typeof value !== 'string') return undefined;
      const formula = value.trim();
      if (!formula || formula.length > MAX_FORMULA_LENGTH) return undefined;
      // [MS-XLSX] §2.7.9 also uses zero when xm:f is a numerical constant alone.
      if (formulaNode !== undefined && /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) {
        return { type: 'num', value: 0 };
      }
      return { type, formula };
    }
    default: return undefined;
  }
}

export function readColorScale(node: unknown, color: ReadColor, extension = false): ParsedConditionalVisual | undefined {
  const read = extension ? readLocalPath : readPath;
  const thresholds = toArray(read(node, ['cfvo'])).map(entry => readThreshold(entry, extension));
  const colors = toArray(read(node, ['color'])).map(color);
  if ((thresholds.length !== 2 && thresholds.length !== 3) || thresholds.length !== colors.length
    || !thresholds.every(value => value !== undefined) || !colors.every(value => value !== undefined)) return undefined;
  return { type: 'colorScale', thresholds, colors };
}

export function readIconSet(node: unknown, extension = false): ParsedIconSet | undefined {
  const set = readPath(node, ['iconSet']) ?? '3TrafficLights1';
  const children = toArray((extension ? readLocalPath : readPath)(node, ['cfvo']));
  const custom = extension && isTrue(readPath(node, ['custom']));
  if (children.length < 3 || children.length > 5) return undefined;
  // The lowest icon covers everything below the first boundary. Its cfvo is a placeholder.
  const boundaries = children.slice(1);
  const thresholds = boundaries.map(entry => readThreshold(entry, extension));
  if (!thresholds.every(threshold => threshold !== undefined)) return undefined;
  const inclusive = boundaries.map(entry => !isFalse(readPath(entry, ['gte'])));
  const showValue = !isFalse(readPath(node, ['showValue']));
  let icons: (ParsedConditionalIcon | null)[];
  if (custom) {
    const entries = toArray(readLocalPath(node, ['cfIcon']));
    const specified = entries.map(readCustomIcon);
    if (specified.length !== children.length || !specified.every(icon => icon !== undefined)) return undefined;
    icons = specified;
  } else if (extension && set === 'NoIcons') {
    icons = children.map(() => null);
  } else {
    if (!isConditionalIconSet(set) || (!extension && office2010Icons.has(set)) || conditionalIcons[set].length !== children.length) return undefined;
    icons = children.map((_, index) => ({ set, index }));
    if (isTrue(readPath(node, ['reverse']))) icons.reverse();
  }
  return { type: 'iconSet', thresholds, inclusive, icons, showValue };
}

function readCustomIcon(entry: unknown): ParsedConditionalIcon | null | undefined {
  const set = readPath(entry, ['iconSet']), id = readPath(entry, ['iconId']);
  if (typeof id !== 'string' || !/^\d+$/.test(id)) return undefined;
  const index = Number(id);
  if (set === 'NoIcons') return index === 0 ? null : undefined;
  return isConditionalIconSet(set) && index < conditionalIcons[set].length ? { set, index } : undefined;
}

type DataBarSettings = Omit<ParsedDataBar, 'color' | 'showValue'> & {
  color?: string;
  showValue?: boolean;
  border?: boolean;
  separateNegativeBorder?: boolean;
};

type DataBarPresentation = Pick<DataBarSettings, 'color' | 'showValue'>;

export function readDataBarPresentation(node: unknown, color: ReadColor, extension = false): DataBarPresentation {
  const fill = color(extension ? readLocalPath(node, ['fillColor']) : readPath(node, ['color']));
  const show = readPath(node, ['showValue']);
  return { color: fill, showValue: show === undefined ? undefined : !isFalse(show) };
}

export function readDataBarSettings(node: unknown, color: ReadColor, rightToLeft: boolean,
  extension: boolean): DataBarSettings | undefined {
  const child = (key: string) => (extension ? readLocalPath : readPath)(node, [key]);
  const thresholds = toArray(child('cfvo')).map(entry => readThreshold(entry, extension));
  const minLength = Number(readPath(node, ['minLength']) ?? 10), maxLength = Number(readPath(node, ['maxLength']) ?? 90);
  if (thresholds.length !== 2 || !thresholds[0] || !thresholds[1]
    || !Number.isInteger(minLength) || !Number.isInteger(maxLength) || minLength < 0 || minLength > maxLength || maxLength > 100) return undefined;
  const result: DataBarSettings = {
    type: 'dataBar', thresholds: [thresholds[0], thresholds[1]], axis: 'none',
    minLength, maxLength, gradient: true, rightToLeft, ...readDataBarPresentation(node, color, extension)
  };
  if (!extension) return result;

  const axis = readPath(node, ['axisPosition']);
  result.axis = axis === 'middle' || axis === 'none' ? axis : 'automatic';
  const direction = readPath(node, ['direction']);
  if (direction === 'leftToRight' || direction === 'rightToLeft') result.rightToLeft = direction === 'rightToLeft';
  result.gradient = !isFalse(readPath(node, ['gradient']));
  if (!isTrue(readPath(node, ['negativeBarColorSameAsPositive']))) result.negativeColor = color(child('negativeFillColor')) ?? '#FF0000';
  if (isTrue(readPath(node, ['border']))) {
    result.border = true;
    result.borderColor = color(child('borderColor'));
    if (isFalse(readPath(node, ['negativeBarBorderColorSameAsPositive']))) {
      result.separateNegativeBorder = true;
      result.negativeBorderColor = color(child('negativeBorderColor'));
    }
  }
  if (result.axis !== 'none') result.axisColor = color(child('axisColor')) ?? '#000000';
  return result;
}

export function resolveDataBar(settings: DataBarSettings | undefined, base?: DataBarPresentation): ParsedDataBar | undefined {
  const fill = settings?.color ?? base?.color;
  if (!settings || !fill) return undefined;
  const { type, thresholds, axis, minLength, maxLength, gradient, rightToLeft, showValue,
    negativeColor, border, borderColor, separateNegativeBorder, negativeBorderColor, axisColor } = settings;
  return {
    type, thresholds, color: fill, axis, minLength, maxLength, gradient, rightToLeft, showValue: showValue ?? base?.showValue ?? true,
    ...(negativeColor ? { negativeColor } : {}),
    ...(border ? { borderColor: borderColor ?? fill } : {}),
    ...(separateNegativeBorder ? { negativeBorderColor: negativeBorderColor ?? negativeColor ?? fill } : {}),
    ...(axisColor ? { axisColor } : {})
  };
}

export function readDataBar(node: unknown, color: ReadColor, rightToLeft: boolean, extension: boolean): ParsedDataBar | undefined {
  return resolveDataBar(readDataBarSettings(node, color, rightToLeft, extension));
}
