import type {
  CustomShapeCommand,
  CustomShapeGeometry,
  FillStyle,
  GradientStop,
  ItemTransform,
  LineStyle,
  PaddingBox,
  ShadowStyle,
  TextFrame,
  TextParagraph,
  TextRun
} from '@filens/core';
import type { IworkArchiveIndex, IworkArchiveRecord } from '../types';

type AnyObject = Record<string, unknown>;

// A semantic build is synchronous and reads an immutable archive. Keep caches
// within that build so subsequent edits to a public archive remain visible.
const styleResolutionCaches = new WeakMap<IworkArchiveIndex, Map<number, AnyObject>>();
const recordValueIndexes = new WeakMap<IworkArchiveIndex, WeakMap<object, IworkArchiveRecord>>();
const deferredRecordValues = new WeakMap<IworkArchiveRecord, () => unknown>();
const decodedRecordOwners = new WeakMap<object, IworkArchiveRecord>();

export function deferRecordValue(record: IworkArchiveRecord, decode: () => unknown): void {
  deferredRecordValues.set(record, decode);
  Object.defineProperty(record, 'value', {
    enumerable: true, configurable: true,
    get: readDeferredRecordValue, set: storeRecordValue
  });
}

function readDeferredRecordValue(this: IworkArchiveRecord): unknown {
  const decode = deferredRecordValues.get(this)!;
  const value = decode();
  storeRecordValue.call(this, value);
  return value;
}

function storeRecordValue(this: IworkArchiveRecord, value: unknown): void {
  Object.defineProperty(this, 'value', { value, enumerable: true, configurable: true, writable: true });
  deferredRecordValues.delete(this);
  if (value && typeof value === 'object') decodedRecordOwners.set(value, this);
}

export function withStyleResolutionCache<T>(archive: IworkArchiveIndex, build: () => T): T {
  if (styleResolutionCaches.has(archive)) return build();
  styleResolutionCaches.set(archive, new Map());
  try {
    return build();
  } finally {
    styleResolutionCaches.delete(archive);
    recordValueIndexes.delete(archive);
  }
}

export function findRecordByValue(archive: IworkArchiveIndex, value: object): IworkArchiveRecord | undefined {
  if (!styleResolutionCaches.has(archive)) {
    return Object.values(archive.records).find(record => record.value === value);
  }
  let index = recordValueIndexes.get(archive);
  if (!index) {
    index = new WeakMap();
    for (const record of Object.values(archive.records)) {
      if (deferredRecordValues.has(record)) continue;
      if (record.value && typeof record.value === 'object' && !index.has(record.value)) index.set(record.value, record);
    }
    recordValueIndexes.set(archive, index);
  }
  const cached = index.get(value);
  if (cached) return cached;
  const decoded = decodedRecordOwners.get(value);
  if (decoded && archive.records[String(decoded.id)] === decoded && decoded.value === value) {
    index.set(value, decoded);
    return decoded;
  }
  return undefined;
}

export function getRecord(archive: IworkArchiveIndex, refOrId: unknown): IworkArchiveRecord | undefined {
  const id = getRefId(refOrId);
  if (id == null) {
    return undefined;
  }
  return archive.records[String(id)];
}

export function getRecordValue<T = AnyObject>(archive: IworkArchiveIndex, refOrId: unknown): T | undefined {
  return getRecord(archive, refOrId)?.value as T | undefined;
}

export function getRefId(refOrId: unknown): number | undefined {
  if (typeof refOrId === 'number' && Number.isFinite(refOrId)) {
    return refOrId;
  }
  if (!refOrId || typeof refOrId !== 'object') {
    return undefined;
  }

  const identifier = readField(refOrId as AnyObject, ['identifier']);
  return typeof identifier === 'number' && Number.isFinite(identifier) ? identifier : undefined;
}

export function readField<T = unknown>(value: AnyObject | undefined, keys: string[]): T | undefined {
  if (!value) {
    return undefined;
  }
  for (const key of keys) {
    if (key in value) {
      return value[key] as T;
    }
  }
  return undefined;
}

export function asObject(value: unknown): AnyObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as AnyObject) : undefined;
}

export function readIcuQuotedLiteral(pattern: string, offset: number): { text: string; length: number } | undefined {
  if (pattern[offset] !== "'") {
    return undefined;
  }
  if (pattern[offset + 1] === "'") {
    return { text: "'", length: 2 };
  }

  let text = '';
  let index = offset + 1;
  while (index < pattern.length) {
    if (pattern[index] === "'") {
      if (pattern[index + 1] === "'") {
        text += "'";
        index += 2;
        continue;
      }
      return { text, length: index - offset + 1 };
    }
    text += pattern[index];
    index += 1;
  }
  return { text, length: pattern.length - offset };
}

export function uuidToKey(value: unknown): string | undefined {
  const uuid = asObject(value);
  const lower = readField<number | string>(uuid, ['lower']);
  const upper = readField<number | string>(uuid, ['upper']);
  if (lower == null && upper == null) return undefined;
  return `${String(upper ?? 0)}:${String(lower ?? 0)}`;
}

export function asArray<T = unknown>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function deepMerge<T>(parent: T | undefined, child: T | undefined): T | undefined {
  if (parent == null) {
    return child;
  }
  if (child == null) {
    return parent;
  }
  if (Array.isArray(parent) || Array.isArray(child)) {
    return child;
  }
  if (typeof parent !== 'object' || typeof child !== 'object') {
    return child;
  }

  const properties = child as AnyObject;
  const merged: AnyObject = { ...(parent as AnyObject) };
  for (const [key, value] of Object.entries(properties)) {
    const existing = merged[key];
    if (existing && value && typeof existing === 'object' && typeof value === 'object' && !Array.isArray(existing) && !Array.isArray(value)) {
      merged[key] = deepMerge(existing as AnyObject, value as AnyObject);
    } else {
      merged[key] = value;
    }
  }
  const background = readField(properties, ['backgroundColor', 'background_color']);
  const clearBackground = readField(properties, ['backgroundColorNull', 'background_color_null']) === true;
  if (background !== undefined || clearBackground) {
    // The source color and its reset flag replace the inherited pair together.
    merged.backgroundColor = clearBackground ? undefined : background;
    merged.backgroundColorNull = clearBackground;
  }
  const textBackground = readField(properties, ['textBackground', 'text_background']);
  const clearTextBackground = readField(properties, ['textBackgroundUndefined', 'text_background_undefined']) === true;
  if (textBackground !== undefined || clearTextBackground) {
    merged.textBackground = clearTextBackground ? undefined : textBackground;
    merged.textBackgroundUndefined = clearTextBackground;
  }
  for (const [colorKey, nullKey] of [
    ['fontName', 'fontNameNull'], ['fontColor', 'fontColorNull'], ['underlineColor', 'underlineColorNull'], ['strikethruColor', 'strikethruColorNull'],
    ['outlineColor', 'outlineColorNull']
  ] as const) {
    const color = readField(properties, [colorKey, colorKey.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)]);
    const clear = readField(properties, [nullKey, nullKey.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)]) === true;
    if (color !== undefined || clear) {
      merged[colorKey] = clear ? undefined : color;
      merged[nullKey] = clear;
    }
  }
  const shadow = readField(properties, ['shadow', 'shadow_']);
  const clearShadow = readField(properties, ['shadowNull', 'shadow_null']) === true;
  if (shadow !== undefined || clearShadow) {
    merged.shadow = clearShadow ? undefined : shadow;
    merged.shadowNull = clearShadow;
  }
  return merged as T;
}

export function resolveMergedStyle(archive: IworkArchiveIndex, refOrId: unknown, seen = new Set<number>()): AnyObject | undefined {
  const record = getRecord(archive, refOrId);
  const value = asObject(record?.value);
  if (!value) {
    return undefined;
  }

  const id = record?.id;
  // Only root results are context independent. A recursive result can depend
  // on the current ancestry when a document contains cyclic style references.
  const cache = seen.size === 0 ? styleResolutionCaches.get(archive) : undefined;
  const cached = id != null ? cache?.get(id) : undefined;
  if (cached) return cached;
  if (id != null) {
    if (seen.has(id)) {
      return value;
    }
    seen.add(id);
  }

  const parentRef = resolveStyleParentRef(value);
  const stylesheetRef = resolveStylesheetStyleRef(archive, value);

  const stylesheetValue = stylesheetRef ? resolveMergedStyle(archive, stylesheetRef, seen) : undefined;
  const parentValue = parentRef ? resolveMergedStyle(archive, parentRef, seen) : undefined;

  // Some iWork styles reference both an explicit parent chain and a stylesheet
  // identifier-backed style. Merge both so that we don't lose base properties
  // (e.g. Keynote shape fills) when a parent ref exists but is incomplete.
  const mergedBase = deepMerge(stylesheetValue, parentValue);
  let merged = deepMerge(mergedBase, value);
  if (record?.typeName === 'TST.CellStyleArchive' && merged && mergedBase) {
    const properties = asObject(readField(merged, ['cellProperties', 'cell_properties']));
    // A saved fill replaces the inherited fill, including an empty archive that clears it.
    for (const style of [value, parentValue, stylesheetValue]) {
      const fill = readField(asObject(readField(style, ['cellProperties', 'cell_properties'])), ['cellFill', 'cell_fill']);
      if (fill === undefined) continue;
      if (fill !== readField(properties, ['cellFill', 'cell_fill'])) merged.cellProperties = { ...properties, cellFill: fill };
      break;
    }
  }
  if (record?.typeName === 'TSWP.ColumnStyleArchive' && merged) {
    const layout = [value, parentValue, stylesheetValue]
      .map(style => asObject(readField(style, ['columnProperties', 'column_properties'])))
      .find(properties => readField(properties, ['columns']) != null || readField(properties, ['columnsNull', 'columns_null']) === true);
    if (layout) {
      // Equal columns, unequal columns and a reset replace the inherited layout as a unit.
      merged = { ...merged, columnProperties: {
        ...asObject(readField(merged, ['columnProperties', 'column_properties'])),
        columns: readField(layout, ['columns']), columnsNull: readField(layout, ['columnsNull', 'columns_null']) === true
      } };
    }
  }
  if (archive.type === 'numbers' && merged) {
    const properties = asObject(readField(merged, ['charProperties', 'char_properties']));
    const authored = asObject(readField(value, ['charProperties', 'char_properties']));
    const adjusted = resolveNumbersInheritedFont(properties, authored);
    if (adjusted !== properties) merged.charProperties = adjusted;
  }
  if (id != null && merged) cache?.set(id, merged);
  return merged;
}

export function resolveNumbersInheritedFont(properties: AnyObject | undefined, authored: AnyObject | undefined): AnyObject | undefined {
  const disableBold = readField(authored, ['bold']) === false;
  const disableItalic = readField(authored, ['italic']) === false;
  if ((!disableBold && !disableItalic) || readField(authored, ['fontName', 'font_name']) !== undefined) return properties;
  const name = readField<string>(properties, ['fontName', 'font_name']);
  // An explicit false clears an inherited face trait, even when the PostScript name encodes it.
  const face = typeof name === 'string' ? /^(.*?)[- ]((?:Semi|Demi|Extra)?Bold)?(Italic|Oblique)?(?:MT)?$/i.exec(name) : null;
  if (!face || !(disableBold && face[2]) && !(disableItalic && face[3])) return properties;
  const family = face[1] === 'HelveticaNeue' ? 'Helvetica Neue' : face[1];
  return { ...properties, fontName: family,
    ...(face[2] && !disableBold ? { bold: true } : {}), ...(face[3] && !disableItalic ? { italic: true } : {}) };
}

function resolveStyleParentRef(value: AnyObject): unknown {
  let current: AnyObject | undefined = value;
  while (current) {
    const superStyle = asObject(readField(current, ['super']));
    if (!superStyle) {
      return undefined;
    }
    const parentRef = readField(superStyle, ['parent']);
    if (parentRef != null) {
      return parentRef;
    }
    current = superStyle;
  }
  return undefined;
}

function resolveStylesheetStyleRef(archive: IworkArchiveIndex, value: AnyObject): unknown {
  let current: AnyObject | undefined = value;
  while (current) {
    const styleIdentifier = readField<string>(current, ['styleIdentifier', 'style_identifier']);
    const stylesheetRef = readField(current, ['stylesheet', 'style_sheet']);
    if (styleIdentifier && stylesheetRef != null) {
      const stylesheet = getRecordValue<AnyObject>(archive, stylesheetRef);
      const styleRef = findStyleRefByIdentifier(stylesheet, styleIdentifier);
      if (styleRef != null) {
        return styleRef;
      }
    }
    current = asObject(readField(current, ['super']));
  }
  return undefined;
}

function findStyleRefByIdentifier(stylesheet: AnyObject | undefined, identifier: string): unknown {
  if (!stylesheet) {
    return undefined;
  }

  const direct = findStyleRefInIdentifierMap(readField(stylesheet, ['identifierToStyleMap', 'identifier_to_style_map']), identifier);
  if (direct != null) {
    return direct;
  }

  for (const value of Object.values(stylesheet)) {
    const versionedStyles = asObject(value);
    const styleRef = findStyleRefInIdentifierMap(
      readField(versionedStyles, ['identifierToStyleMap', 'identifier_to_style_map']),
      identifier
    );
    if (styleRef != null) {
      return styleRef;
    }
  }

  for (const styleRef of asArray(readField(stylesheet, ['styles']))) {
    const style = asObject(styleRef);
    const inlineIdentifier = style ? readField<string>(style, ['styleIdentifier', 'style_identifier']) : undefined;
    if (inlineIdentifier === identifier) {
      return styleRef;
    }
  }

  return undefined;
}

function findStyleRefInIdentifierMap(mapLike: unknown, identifier: string): unknown {
  for (const entry of asArray<AnyObject>(mapLike)) {
    if (readField<string>(entry, ['identifier']) === identifier) {
      return readField(entry, ['style']);
    }
  }
  return undefined;
}

export function colorToHex(colorLike: unknown, fallback = '#000000'): string {
  const color = asObject(colorLike);
  if (!color) {
    return fallback;
  }

  const red = normalizeColorChannel(readField<number>(color, ['r']) ?? 0);
  const green = normalizeColorChannel(readField<number>(color, ['g']) ?? 0);
  const blue = normalizeColorChannel(readField<number>(color, ['b']) ?? 0);
  return `#${toHex(red)}${toHex(green)}${toHex(blue)}`;
}

export function colorAlpha(colorLike: unknown): number | undefined {
  const color = asObject(colorLike);
  if (!color) {
    return undefined;
  }
  const alpha = readField<number>(color, ['a']);
  if (typeof alpha !== 'number') {
    return undefined;
  }
  return Number(Math.max(0, Math.min(1, alpha)).toFixed(4));
}

function normalizeColorChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value * 255)));
}

function toHex(value: number): string {
  return value.toString(16).padStart(2, '0');
}

export function fillFromValue(fillLike: unknown, usePictureFit = false): FillStyle {
  const fill = asObject(fillLike);
  const image = fill && asObject(readField(fill, ['image']));
  const imageFill = image ? imageFillFromValue(image, usePictureFit) : undefined;
  if (imageFill) {
    return imageFill;
  }

  const gradient = fill && asObject(readField(fill, ['gradient']));
  const gradientFill = gradient ? gradientFillFromValue(gradient) : undefined;
  if (gradientFill) {
    return gradientFill;
  }

  const color = fill && asObject(readField(fill, ['color']));
  const alpha = colorAlpha(color);
  if (!fill || !color || alpha === 0) {
    return {
      type: 'none'
    };
  }

  return {
    type: 'solid',
    color: colorToHex(color),
    alpha
  };
}

function gradientFillFromValue(gradient: AnyObject): FillStyle | undefined {
  const gradientOpacity = readFiniteUnitFloat(readField<number>(gradient, ['opacity']));
  const stops = asArray<AnyObject>(readField(gradient, ['stops']))
    .map((stop) => gradientStopFromValue(stop, gradientOpacity))
    .filter((stop): stop is GradientStop => Boolean(stop));
  if (!stops.length) {
    return undefined;
  }

  const type = Number(readField<number>(gradient, ['type']) ?? 0);
  if (type === 1) {
    return {
      type: 'gradient',
      gradientType: 'path',
      gradientPath: 'circle',
      stops
    };
  }

  const angleGradient = asObject(readField(gradient, ['anglegradient']));
  return {
    type: 'gradient',
    angle: Number(readField<number>(angleGradient, ['gradientangle']) ?? 0),
    stops
  };
}

function gradientStopFromValue(stop: AnyObject, gradientOpacity: number | undefined): GradientStop | undefined {
  const color = asObject(readField(stop, ['color']));
  const baseAlpha = colorAlpha(color);
  if (!color || baseAlpha == null || baseAlpha === 0) {
    return undefined;
  }

  const fraction = Number(readField<number>(stop, ['fraction']) ?? 0);
  const alpha =
    gradientOpacity == null
      ? baseAlpha
      : Number(Math.max(0, Math.min(1, baseAlpha * gradientOpacity)).toFixed(4));

  return {
    position: Number(Math.max(0, Math.min(1, fraction)).toFixed(4)),
    color: colorToHex(color),
    alpha
  };
}

const pictureFits = ['natural', 'stretch', 'tile', 'cover', 'contain'] as const;

function imageFillFromValue(image: AnyObject, usePictureFit: boolean): FillStyle | undefined {
  const mediaId = readOptionalIdentifier(
    readField(image, ['imagedata', 'databaseImagedata', 'originalimagedata', 'databaseOriginalimagedata'])
  );
  if (!mediaId) {
    return undefined;
  }

  const technique = readField<number>(image, ['technique']);
  const alpha = readFiniteUnitFloat(readField<number>(image, ['opacity']));
  const pictureFit = usePictureFit && typeof technique === 'number' ? pictureFits[technique] : undefined;
  const size = pictureFit === 'natural' || pictureFit === 'tile' ? asObject(readField(image, ['fillsize'])) : undefined;
  const width = readFinitePositiveNumber(readField<number>(size, ['width']));
  const height = readFinitePositiveNumber(readField<number>(size, ['height']));
  const pictureTint = usePictureFit ? paintColorFromValue(readField(image, ['tint'])) : undefined;
  return {
    type: 'picture',
    mediaId,
    alpha,
    tile: Number(technique) === 2,
    ...(pictureFit ? { pictureFit } : {}),
    ...(width && height ? { pictureSize: { width, height } } : {}),
    ...(pictureTint ? { pictureTint } : {})
  };
}

export function paintColorFromValue(value: unknown): { color: string; alpha: number } | undefined {
  const paint = asObject(value);
  if (!paint) return;
  const alpha = readFiniteUnitFloat(readField<number>(paint, ['a']) ?? 1);
  if (!alpha) return;
  const channel = (key: string) => readFiniteUnitFloat(readField<number>(paint, [key])) ?? 0;
  const model = readField<number>(paint, ['model']);
  if (model === 3) {
    const white = channel('w');
    return { color: colorToHex({ r: white, g: white, b: white }), alpha };
  }
  if (model === 2) {
    const light = 1 - channel('k');
    return { color: colorToHex({ r: (1 - channel('c')) * light, g: (1 - channel('m')) * light, b: (1 - channel('y')) * light }), alpha };
  }
  if (model !== 1) return;
  const r = channel('r'), g = channel('g'), b = channel('b');
  const color = readField<number>(paint, ['rgbspace']) === 2 ? `color(display-p3 ${r} ${g} ${b})` : colorToHex({ r, g, b });
  return { color, alpha };
}

function readOptionalIdentifier(value: unknown): string | undefined {
  const objectValue = asObject(value);
  const identifier = readField<number>(objectValue, ['identifier']);
  if (typeof identifier !== 'number' || !Number.isFinite(identifier) || identifier <= 0) {
    return undefined;
  }
  return String(identifier);
}

function readFiniteUnitFloat(value: number | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }
  return Math.max(0, Math.min(1, value));
}

function readFinitePositiveNumber(value: number | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return value;
}

export function lineFromValue(strokeLike: unknown): LineStyle | undefined {
  const stroke = asObject(strokeLike);
  const color = stroke && asObject(readField(stroke, ['color']));
  if (!stroke || !color || colorAlpha(color) === 0) {
    return undefined;
  }

  const baseAlpha = colorAlpha(color) ?? 1;
  const strokeOpacity = readFiniteUnitFloat(readField<number>(stroke, ['opacity']));
  const alpha =
    strokeOpacity == null ? baseAlpha : Number(Math.max(0, Math.min(1, baseAlpha * strokeOpacity)).toFixed(4));

  const pattern = asObject(readField(stroke, ['pattern']));
  const dashPattern = lineDashPattern(pattern);
  const dashOffset = dashPattern?.length
    ? readFiniteNumber(readField<number>(pattern, ['phase']))
    : undefined;

  return {
    color: colorToHex(color),
    alpha,
    width: Number(readField<number>(stroke, ['width']) ?? 1),
    dash: mapLineDash(pattern),
    dashPattern,
    dashOffset,
    lineCap: mapLineCap(readField<number>(stroke, ['cap'])),
    lineJoin: mapLineJoin(readField<number>(stroke, ['join'])),
    miterLimit: readFinitePositiveNumber(readField<number>(stroke, ['miterLimit', 'miter_limit']))
  };
}

function lineDashPattern(pattern: AnyObject | undefined): number[] | undefined {
  if (!pattern || Number(readField<number>(pattern, ['type']) ?? 1) !== 0) {
    return undefined;
  }

  const count = Math.max(0, Math.floor(Number(readField<number>(pattern, ['count']) ?? 0)));
  if (count <= 0) {
    return undefined;
  }

  const values = asArray<number>(readField(pattern, ['pattern']))
    .slice(0, count)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0);
  return values.length ? values : undefined;
}

function readFiniteNumber(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function mapLineDash(patternLike: unknown): LineStyle['dash'] {
  const pattern = asObject(patternLike);
  if (!pattern || Number(readField<number>(pattern, ['type']) ?? 1) !== 0) {
    return undefined;
  }

  const count = Math.max(0, Math.floor(Number(readField<number>(pattern, ['count']) ?? 0)));
  if (count <= 0) {
    return undefined;
  }

  const values = asArray<number>(readField(pattern, ['pattern']))
    .slice(0, count)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0);
  if (values.length < 2) {
    return undefined;
  }

  if (values.length >= 6) {
    return isLongDash(values[0], values[1]) ? 'lgDashDotDot' : 'sysDashDotDot';
  }

  if (values.length >= 4) {
    return isLongDash(values[0], values[1]) ? 'lgDashDot' : 'dashDot';
  }

  if (isDotLikeDash(values[0], values[1])) {
    return 'dot';
  }

  return isLongDash(values[0], values[1]) ? 'lgDash' : 'dash';
}

function isDotLikeDash(onLength: number, offLength: number): boolean {
  return onLength <= 0.2 || onLength / Math.max(offLength, 0.0001) <= 0.2;
}

function isLongDash(onLength: number, offLength: number): boolean {
  return onLength / Math.max(offLength, 0.0001) >= 2.5;
}

function mapLineCap(value: number | undefined): LineStyle['lineCap'] {
  switch (value) {
    case 1:
      return 'round';
    case 2:
      return 'square';
    default:
      return 'butt';
  }
}

function mapLineJoin(value: number | undefined): LineStyle['lineJoin'] {
  switch (value) {
    case 1:
      return 'round';
    case 2:
      return 'bevel';
    default:
      return 'miter';
  }
}

export function shadowFromValue(shadowLike: unknown): ShadowStyle | undefined {
  const shadow = asObject(shadowLike);
  if (!shadow || readField<boolean>(shadow, ['isEnabled', 'is_enabled']) === false) {
    return undefined;
  }

  const color = asObject(readField(shadow, ['color']));
  const baseAlpha = colorAlpha(color);
  if (!color || baseAlpha === 0) {
    return undefined;
  }

  const shadowOpacity = readFiniteUnitFloat(readField<number>(shadow, ['opacity']));
  const alpha =
    shadowOpacity == null
      ? (baseAlpha ?? 1)
      : Number(Math.max(0, Math.min(1, (baseAlpha ?? 1) * shadowOpacity)).toFixed(4));
  if (alpha === 0) {
    return undefined;
  }

  const angle = Number(readField<number>(shadow, ['angle']) ?? 0);
  const distance = Number(readField<number>(shadow, ['offset']) ?? 0);
  const blur = Number(readField<number>(shadow, ['radius']) ?? 0);
  const radians = (angle * Math.PI) / 180;

  return {
    color: colorToHex(color),
    alpha,
    blur,
    distance,
    angle,
    offsetX: Number((Math.cos(radians) * distance).toFixed(3)),
    offsetY: Number((Math.sin(radians) * distance).toFixed(3))
  };
}

export function paddingFromValue(paddingLike: unknown, fallback = 4): PaddingBox {
  const padding = asObject(paddingLike);
  return {
    top: Number(readField<number>(padding, ['top']) ?? fallback),
    right: Number(readField<number>(padding, ['right']) ?? fallback),
    bottom: Number(readField<number>(padding, ['bottom']) ?? fallback),
    left: Number(readField<number>(padding, ['left']) ?? fallback)
  };
}

export function transformFromGeometry(geometryLike: unknown): ItemTransform {
  const geometry = asObject(geometryLike);
  const position = geometry && asObject(readField(geometry, ['position']));
  const size = geometry && asObject(readField(geometry, ['size']));
  return {
    x: Number(readField<number>(position, ['x']) ?? 0),
    y: Number(readField<number>(position, ['y']) ?? 0),
    width: Number(readField<number>(size, ['width']) ?? 1),
    height: Number(readField<number>(size, ['height']) ?? 1),
    rotation: Number(readField<number>(geometry, ['angle']) ?? 0),
    flipH: readField<boolean>(geometry, ['horizontalFlip', 'horizontal_flip']) === true,
    flipV: readField<boolean>(geometry, ['verticalFlip', 'vertical_flip']) === true
  };
}

export function verticalAlignFromValue(value: unknown): TextFrame['verticalAlign'] {
  switch (value) {
    case 1:
      return 'middle';
    case 2:
      return 'bottom';
    default:
      return 'top';
  }
}

export function paragraphAlignFromValue(value: unknown): TextParagraph['align'] {
  switch (value) {
    case 1:
      return 'right';
    case 2:
      return 'center';
    case 3:
      return 'justify';
    default:
      return 'left';
  }
}

export function pathSourceToGeometry(pathSourceLike: unknown, fallbackWidth: number, fallbackHeight: number): CustomShapeGeometry | undefined {
  const pathSource = asObject(pathSourceLike);
  if (!pathSource) {
    return undefined;
  }

  const bezierPathSource = asObject(readField(pathSource, ['bezierPathSource', 'bezier_path_source']));
  if (bezierPathSource) {
    const path = asObject(readField(bezierPathSource, ['path']));
    const naturalSize = asObject(readField(bezierPathSource, ['naturalSize', 'natural_size']));
    const width = Number(readField<number>(naturalSize, ['width']) ?? fallbackWidth);
    const height = Number(readField<number>(naturalSize, ['height']) ?? fallbackHeight);
    const pathString = readField<string>(bezierPathSource, ['pathString', 'path_string']);
    if (pathString) {
      const commands = parseSvgPathString(pathString);
      if (commands.length) {
        return customPathGeometry(width, height, commands);
      }
    }
    return pathToGeometry(
      path,
      width,
      height
    );
  }

  const connectionLinePathSource = asObject(readField(pathSource, ['connectionLinePathSource', 'connection_line_path_source']));
  if (connectionLinePathSource) {
    const superValue = asObject(readField(connectionLinePathSource, ['super']));
    const path = asObject(readField(superValue, ['path']));
    const naturalSize = asObject(readField(superValue, ['naturalSize', 'natural_size']));
    const width = Number(readField<number>(naturalSize, ['width']) ?? fallbackWidth);
    const height = Number(readField<number>(naturalSize, ['height']) ?? fallbackHeight);
    const pathString = readField<string>(superValue, ['pathString', 'path_string']);
    if (pathString) {
      const commands = parseSvgPathString(pathString);
      if (commands.length) {
        return customPathGeometry(width, height, commands);
      }
    }
    return pathToGeometry(
      path,
      width,
      height
    );
  }

  const editableBezierPathSource = asObject(readField(pathSource, ['editableBezierPathSource', 'editable_bezier_path_source']));
  if (editableBezierPathSource) {
    const naturalSize = asObject(readField(editableBezierPathSource, ['naturalSize', 'natural_size']));
    return editableBezierToGeometry(
      editableBezierPathSource,
      Number(readField<number>(naturalSize, ['width']) ?? fallbackWidth),
      Number(readField<number>(naturalSize, ['height']) ?? fallbackHeight)
    );
  }

  // Pencil annotations and a few older iWork records carry a TSP.Path
  // directly instead of wrapping it in a BezierPathSourceArchive.
  const directPath = asObject(readField(pathSource, ['path']));
  if (directPath) {
    const naturalSize = asObject(readField(pathSource, ['naturalSize', 'natural_size']));
    return pathToGeometry(
      directPath,
      Number(readField<number>(naturalSize, ['width']) ?? fallbackWidth),
      Number(readField<number>(naturalSize, ['height']) ?? fallbackHeight)
    );
  }

  if (asArray(readField(pathSource, ['elements'])).length) {
    return pathToGeometry(pathSource, fallbackWidth, fallbackHeight);
  }

  return undefined;
}

function customPathGeometry(width: number, height: number, commands: CustomShapeCommand[]): CustomShapeGeometry {
  return {
    type: 'custom',
    paths: [
      {
        width: Math.max(width, 1),
        height: Math.max(height, 1),
        commands
      }
    ]
  };
}

/** Parse the compact path strings emitted by newer Keynote versions. */
function parseSvgPathString(value: string): CustomShapeCommand[] {
  const tokens = value.match(/[a-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const commands: CustomShapeCommand[] = [];
  let cursor = 0;
  let command = '';
  let currentX = 0;
  let currentY = 0;
  let subpathX = 0;
  let subpathY = 0;
  let lastCommand = '';
  let lastCubicControlX = 0;
  let lastCubicControlY = 0;
  let lastQuadControlX = 0;
  let lastQuadControlY = 0;

  const readNumber = (): number | undefined => {
    const token = tokens[cursor];
    if (!token || /^[a-z]$/i.test(token)) {
      return undefined;
    }
    cursor += 1;
    const number = Number(token);
    return Number.isFinite(number) ? number : undefined;
  };

  while (cursor < tokens.length) {
    if (/^[a-z]$/i.test(tokens[cursor] ?? '')) {
      command = tokens[cursor++] ?? '';
    }
    if (!command) {
      cursor += 1;
      continue;
    }

    const relative = command === command.toLowerCase();
    const normalized = command.toUpperCase();
    if (normalized === 'Z') {
      commands.push({ type: 'Z' });
      currentX = subpathX;
      currentY = subpathY;
      lastCommand = 'Z';
      command = '';
      continue;
    }

    const point = (x: number, y: number): [number, number] => [relative ? currentX + x : x, relative ? currentY + y : y];

    if (normalized === 'H' || normalized === 'V') {
      const coordinate = readNumber();
      if (coordinate == null) {
        command = '';
        continue;
      }
      const [x, y] = normalized === 'H'
        ? [relative ? currentX + coordinate : coordinate, currentY]
        : [currentX, relative ? currentY + coordinate : coordinate];
      commands.push({ type: 'L', x, y });
      currentX = x;
      currentY = y;
      lastCommand = normalized;
      continue;
    }

    const firstX = readNumber();
    const firstY = firstX == null ? undefined : readNumber();
    if (firstX == null || firstY == null) {
      command = '';
      continue;
    }

    if (normalized === 'M' || normalized === 'L') {
      const [x, y] = point(firstX, firstY);
      commands.push({ type: normalized === 'M' ? 'M' : 'L', x, y });
      currentX = x;
      currentY = y;
      lastCommand = normalized;
      if (normalized === 'M') {
        subpathX = x;
        subpathY = y;
        command = relative ? 'l' : 'L';
      }
      continue;
    }

    if (normalized === 'Q') {
      const controlX = firstX;
      const controlY = firstY;
      const endX = readNumber();
      const endY = endX == null ? undefined : readNumber();
      if (endX == null || endY == null) {
        command = '';
        continue;
      }
      const [x1, y1] = point(controlX, controlY);
      const [x, y] = point(endX, endY);
      commands.push({ type: 'Q', x1, y1, x, y });
      lastQuadControlX = x1;
      lastQuadControlY = y1;
      currentX = x;
      currentY = y;
      lastCommand = 'Q';
      continue;
    }

    if (normalized === 'T') {
      const x1 = lastCommand === 'Q' || lastCommand === 'T' ? 2 * currentX - lastQuadControlX : currentX;
      const y1 = lastCommand === 'Q' || lastCommand === 'T' ? 2 * currentY - lastQuadControlY : currentY;
      const [x, y] = point(firstX, firstY);
      commands.push({ type: 'Q', x1, y1, x, y });
      lastQuadControlX = x1;
      lastQuadControlY = y1;
      currentX = x;
      currentY = y;
      lastCommand = 'T';
      continue;
    }

    if (normalized === 'C') {
      const x2 = readNumber();
      const y2 = x2 == null ? undefined : readNumber();
      const x3 = y2 == null ? undefined : readNumber();
      const y3 = x3 == null ? undefined : readNumber();
      if (x2 == null || y2 == null || x3 == null || y3 == null) {
        command = '';
        continue;
      }
      const [x1, y1] = point(firstX, firstY);
      const [cx, cy] = point(x2, y2);
      const [x, y] = point(x3, y3);
      commands.push({ type: 'C', x1, y1, x2: cx, y2: cy, x, y });
      lastCubicControlX = cx;
      lastCubicControlY = cy;
      currentX = x;
      currentY = y;
      lastCommand = 'C';
      continue;
    }

    if (normalized === 'S') {
      const x3 = readNumber();
      const y3 = x3 == null ? undefined : readNumber();
      if (x3 == null || y3 == null) {
        command = '';
        continue;
      }
      const x1 = lastCommand === 'C' || lastCommand === 'S' ? 2 * currentX - lastCubicControlX : currentX;
      const y1 = lastCommand === 'C' || lastCommand === 'S' ? 2 * currentY - lastCubicControlY : currentY;
      const [cx, cy] = point(firstX, firstY);
      const [x, y] = point(x3, y3);
      commands.push({ type: 'C', x1, y1, x2: cx, y2: cy, x, y });
      lastCubicControlX = cx;
      lastCubicControlY = cy;
      currentX = x;
      currentY = y;
      lastCommand = 'S';
      continue;
    }

    if (normalized === 'A') {
      const rx = Math.abs(firstX);
      const ry = Math.abs(firstY);
      const rotation = readNumber();
      const largeArc = rotation == null ? undefined : readNumber();
      const sweep = largeArc == null ? undefined : readNumber();
      const endX = sweep == null ? undefined : readNumber();
      const endY = endX == null ? undefined : readNumber();
      if (rotation == null || largeArc == null || sweep == null || endX == null || endY == null) {
        command = '';
        continue;
      }
      const [x, y] = point(endX, endY);
      const arcCommands = svgArcToCubicCommands(currentX, currentY, rx, ry, rotation, largeArc !== 0, sweep !== 0, x, y);
      commands.push(...arcCommands);
      currentX = x;
      currentY = y;
      lastCommand = 'A';
      continue;
    }

    lastCommand = '';
    command = '';
  }

  return commands;
}

function svgArcToCubicCommands(
  x0: number,
  y0: number,
  rxInput: number,
  ryInput: number,
  rotationDeg: number,
  largeArc: boolean,
  sweep: boolean,
  x: number,
  y: number
): CustomShapeCommand[] {
  if (x0 === x && y0 === y) return [];
  if (rxInput === 0 || ryInput === 0) return [{ type: 'L', x, y }];

  const phi = (rotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx2 = (x0 - x) / 2;
  const dy2 = (y0 - y) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  let rx = rxInput;
  let ry = ryInput;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2;
  const coef = (largeArc === sweep ? -1 : 1) * (den === 0 ? 0 : Math.sqrt(num / den));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cosPhi * cxp - sinPhi * cyp + (x0 + x) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y0 + y) / 2;

  const angle = (ux: number, uy: number, vx: number, vy: number): number => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const ratio = len === 0 ? 1 : Math.min(1, Math.max(-1, dot / len));
    return (ux * vy - uy * vx < 0 ? -1 : 1) * Math.acos(ratio);
  };

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;
  const startAngle = angle(1, 0, ux, uy);
  let sweepAngle = angle(ux, uy, vx, vy);
  if (!sweep && sweepAngle > 0) sweepAngle -= 2 * Math.PI;
  if (sweep && sweepAngle < 0) sweepAngle += 2 * Math.PI;

  const segments = Math.max(1, Math.ceil(Math.abs(sweepAngle) / (Math.PI / 2)));
  const delta = sweepAngle / segments;
  const alpha = (4 / 3) * Math.tan(delta / 4);
  const mapPoint = (px: number, py: number): [number, number] => [
    cx + cosPhi * rx * px - sinPhi * ry * py,
    cy + sinPhi * rx * px + cosPhi * ry * py
  ];

  const result: CustomShapeCommand[] = [];
  for (let i = 0; i < segments; i++) {
    const t1 = startAngle + i * delta;
    const t2 = t1 + delta;
    const cos1 = Math.cos(t1);
    const sin1 = Math.sin(t1);
    const cos2 = Math.cos(t2);
    const sin2 = Math.sin(t2);
    const [x1, y1] = mapPoint(cos1 - alpha * sin1, sin1 + alpha * cos1);
    const [x2, y2] = mapPoint(cos2 + alpha * sin2, sin2 - alpha * cos2);
    const [ex, ey] = i === segments - 1 ? [x, y] : mapPoint(cos2, sin2);
    result.push({ type: 'C', x1, y1, x2, y2, x: ex, y: ey });
  }
  return result;
}

function pathToGeometry(pathLike: unknown, width: number, height: number): CustomShapeGeometry | undefined {
  const path = asObject(pathLike);
  const elements = asArray<AnyObject>(readField(path, ['elements']));
  if (!elements.length) {
    return undefined;
  }

  const commands: CustomShapeCommand[] = [];
  for (const element of elements) {
    const type = Number(readField<number>(element, ['type']) ?? 0);
    const points = asArray<AnyObject>(readField(element, ['points']));
    switch (type) {
      case 1:
        if (points[0]) {
          commands.push({
            type: 'M',
            x: Number(readField<number>(points[0], ['x']) ?? 0),
            y: Number(readField<number>(points[0], ['y']) ?? 0)
          });
        }
        break;
      case 2:
        if (points[0]) {
          commands.push({
            type: 'L',
            x: Number(readField<number>(points[0], ['x']) ?? 0),
            y: Number(readField<number>(points[0], ['y']) ?? 0)
          });
        }
        break;
      case 3:
        if (points[0] && points[1]) {
          commands.push({
            type: 'Q',
            x1: Number(readField<number>(points[0], ['x']) ?? 0),
            y1: Number(readField<number>(points[0], ['y']) ?? 0),
            x: Number(readField<number>(points[1], ['x']) ?? 0),
            y: Number(readField<number>(points[1], ['y']) ?? 0)
          });
        }
        break;
      case 4:
        if (points[0] && points[1] && points[2]) {
          commands.push({
            type: 'C',
            x1: Number(readField<number>(points[0], ['x']) ?? 0),
            y1: Number(readField<number>(points[0], ['y']) ?? 0),
            x2: Number(readField<number>(points[1], ['x']) ?? 0),
            y2: Number(readField<number>(points[1], ['y']) ?? 0),
            x: Number(readField<number>(points[2], ['x']) ?? 0),
            y: Number(readField<number>(points[2], ['y']) ?? 0)
          });
        }
        break;
      case 5:
        commands.push({
          type: 'Z'
        });
        break;
      default:
        break;
    }
  }

  if (!commands.length) {
    return undefined;
  }

  return customPathGeometry(width, height, commands);
}

function editableBezierToGeometry(source: AnyObject, fallbackWidth: number, fallbackHeight: number): CustomShapeGeometry | undefined {
  const subpaths = asArray<AnyObject>(readField(source, ['subpaths']));
  if (!subpaths.length) {
    return undefined;
  }

  const commands: CustomShapeCommand[] = [];
  for (const subpath of subpaths) {
    const nodes = asArray<AnyObject>(readField(subpath, ['nodes']));
    if (!nodes.length) {
      continue;
    }

    const first = asObject(readField(nodes[0], ['nodePoint', 'node_point']));
    if (!first) {
      continue;
    }

    commands.push({
      type: 'M',
      x: Number(readField<number>(first, ['x']) ?? 0),
      y: Number(readField<number>(first, ['y']) ?? 0)
    });

    for (let index = 1; index < nodes.length; index += 1) {
      const previous = nodes[index - 1];
      const current = nodes[index];
      const previousPoint = asObject(readField(previous, ['nodePoint', 'node_point']));
      const currentPoint = asObject(readField(current, ['nodePoint', 'node_point']));
      if (!previousPoint || !currentPoint) {
        continue;
      }

      const outControl = asObject(readField(previous, ['outControlPoint', 'out_control_point'])) ?? previousPoint;
      const inControl = asObject(readField(current, ['inControlPoint', 'in_control_point'])) ?? currentPoint;
      const isStraight =
        pointsEqual(outControl, previousPoint) &&
        pointsEqual(inControl, currentPoint);
      if (isStraight) {
        commands.push({
          type: 'L',
          x: Number(readField<number>(currentPoint, ['x']) ?? 0),
          y: Number(readField<number>(currentPoint, ['y']) ?? 0)
        });
      } else {
        commands.push({
          type: 'C',
          x1: Number(readField<number>(outControl, ['x']) ?? 0),
          y1: Number(readField<number>(outControl, ['y']) ?? 0),
          x2: Number(readField<number>(inControl, ['x']) ?? 0),
          y2: Number(readField<number>(inControl, ['y']) ?? 0),
          x: Number(readField<number>(currentPoint, ['x']) ?? 0),
          y: Number(readField<number>(currentPoint, ['y']) ?? 0)
        });
      }
    }

    if (readField<boolean>(subpath, ['closed'])) {
      commands.push({
        type: 'Z'
      });
    }
  }

  if (!commands.length) {
    return undefined;
  }

  return {
    type: 'custom',
    paths: [
      {
        width: fallbackWidth,
        height: fallbackHeight,
        commands
      }
    ]
  };
}

function pointsEqual(left: AnyObject | undefined, right: AnyObject | undefined): boolean {
  return Number(readField<number>(left, ['x']) ?? 0) === Number(readField<number>(right, ['x']) ?? 0) &&
    Number(readField<number>(left, ['y']) ?? 0) === Number(readField<number>(right, ['y']) ?? 0);
}

interface TextFrameOptions {
  defaultParagraphStyleRef?: unknown;
  verticalAlign?: TextFrame['verticalAlign'];
  padding?: PaddingBox;
  shapeProperties?: AnyObject;
  attachmentTextMap?: ReadonlyMap<number, string[]>;
  pagesBody?: { paragraphBreaks?: Set<number> };
  attachmentContext?: {
    pageNumber?: number;
    pageNumberAt?: (characterIndex: number) => number | undefined;
    pageCount?: number;
    pageNumberText?: string;
    pageCountText?: string;
    updatePageNumbers?: boolean;
    documentName?: string;
  };
}

export function buildTextFrameFromStorage(
  archive: IworkArchiveIndex,
  storageRefOrValue: unknown,
  options: TextFrameOptions = {}
): TextFrame | undefined {
  const storage = asObject(
    storageRefOrValue && typeof storageRefOrValue === 'object' && !('identifier' in (storageRefOrValue as AnyObject))
      ? storageRefOrValue
      : getRecordValue(archive, storageRefOrValue)
  );
  if (!storage) {
    return undefined;
  }

  const text = asArray<string>(readField(storage, ['text'])).join('');
  const pagesBody = options.pagesBody != null;
  const paragraphBreaks = options.pagesBody?.paragraphBreaks;
  const attachmentTextMap = options.attachmentTextMap ?? buildAttachmentTextMap(archive, storage, options.attachmentContext);
  const paragraphStarts = computeParagraphStarts(text, pagesBody);
  const paraStyleEntries = normalizeStyleEntries(readField(storage, ['tableParaStyle', 'table_para_style']), options.defaultParagraphStyleRef);
  const listStyleEntries = normalizeStyleEntries(readField(storage, ['tableListStyle', 'table_list_style']));
  const charStyleEntries = normalizeStyleEntries(readField(storage, ['tableCharStyle', 'table_char_style']));
  const linkEntries = readTextLinks(archive, readField(storage, ['tableSmartfield', 'table_smartfield']));
  const implicitListStyleCounts = countImplicitListStyleParagraphs(
    archive,
    text,
    paragraphStarts,
    paraStyleEntries,
    listStyleEntries,
    pagesBody
  );
  const paragraphs: TextParagraph[] = [];
  const listNumberCounts = new Map<string, number>();
  let listGeneration = 0;

  for (let index = 0; index < paragraphStarts.length; index += 1) {
    const start = pagesBody ? pagesParagraphContentStart(text, paragraphStarts[index]) : paragraphStarts[index];
    const end = paragraphStarts[index + 1] ?? text.length;
    const paragraphText = readStorageParagraphText(text, start, end);
    const paragraphStyleRef = resolveActiveStyleRef(paraStyleEntries, start, true);
    const paragraphStyle = resolveMergedStyle(archive, paragraphStyleRef);
    const paragraphCharProps = asObject(readField(paragraphStyle, ['charProperties', 'char_properties']));
    const paraProps = asObject(readField(paragraphStyle, ['paraProperties', 'para_properties']));
    if (paragraphBreaks && readField<boolean>(paraProps, ['pageBreakBefore', 'page_break_before']) === true) {
      paragraphBreaks.add(index);
    }
    const runs = buildRunsForParagraph(archive, paragraphText, start, charStyleEntries, paragraphCharProps, attachmentTextMap, linkEntries);
    const defaultFontSize = resolveParagraphDefaultFontSize(runs, paragraphCharProps);
    const normalizedLevel = normalizeOutlineLevel(readField<number>(paraProps, ['outlineLevel', 'outline_level']));
    const listStyleRef = resolveParagraphListStyleRef(paraProps, listStyleEntries, start);
    const bullet = resolveParagraphBullet(
      archive,
      listStyleRef,
      normalizedLevel,
      paragraphText,
      paraProps,
      implicitListStyleCounts
    );
    const listStyleId = getRefId(listStyleRef);
    if (bullet?.autoType && listStyleId != null) {
      const key = `${listStyleId}:${normalizedLevel}`;
      const startAt = (listNumberCounts.get(key) ?? 0) + 1;
      listNumberCounts.set(key, startAt);
      bullet.startAt = startAt;
      bullet.listId = `${listStyleId}:${listGeneration}`;
    } else if (!bullet?.autoType) {
      listNumberCounts.clear();
      listGeneration += 1;
    }
    const listIndent = bullet ? resolveParagraphListIndent(archive, listStyleRef, normalizedLevel, defaultFontSize) : undefined;
    const marginLeft = resolveParagraphIndentValue(readField<number>(paraProps, ['leftIndent', 'left_indent']), listIndent?.marginLeft);
    const marginRight = readField<number>(paraProps, ['rightIndent', 'right_indent']);
    const indent = resolveParagraphIndentValue(readField<number>(paraProps, ['firstLineIndent', 'first_line_indent']), listIndent?.indent);
    const explicitSpaceAfter = Number(readField<number>(paraProps, ['spaceAfter', 'space_after']) ?? 0);

    paragraphs.push({
      align: paragraphAlignFromValue(readField(paraProps, ['alignment'])),
      level: normalizedLevel,
      bullet,
      marginLeft,
      ...(typeof marginRight === 'number' && Number.isFinite(marginRight) && marginRight > 0 ? { marginRight } : {}),
      indent,
      spaceBefore: Number(readField<number>(paraProps, ['spaceBefore', 'space_before']) ?? 0),
      spaceAfter: bullet && archive.type !== 'numbers' && explicitSpaceAfter <= 0 ? 6 : explicitSpaceAfter,
      ...(archive.type === 'pages' ? pagesParagraphLineHeight(paraProps) : {}),
      runs: runs.length ? runs : [{ text: paragraphText }]
    });
  }

  const direction = textDirectionFromShapeProperties(options.shapeProperties);
  const columns = columnCountFromShapeProperties(options.shapeProperties);
  const autofit = textAutofitFromShapeProperties(options.shapeProperties);
  return {
    paragraphs,
    verticalAlign: options.verticalAlign ?? 'top',
    padding: options.padding ?? paddingFromValue(undefined),
    wrap: 'square',
    ...(direction ? { direction } : {}),
    ...(columns != null ? { columns } : {}),
    ...(autofit ? { autofit } : {})
  };
}

function pagesParagraphLineHeight(properties: AnyObject | undefined): Pick<TextParagraph, 'lineHeight' | 'lineHeightUnit'> {
  const spacing = readField<boolean>(properties, ['lineSpacingNull', 'line_spacing_null']) ? undefined
    : asObject(readField(properties, ['lineSpacing', 'line_spacing']));
  if (spacing) {
    const mode = readField<number>(spacing, ['mode']) ?? 0;
    const amount = readField<number>(spacing, ['amount']);
    if (mode === 0 && amount == null) return { lineHeight: 1, lineHeightUnit: 'multiple' };
    if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0) {
      if (mode === 0) return { lineHeight: amount, lineHeightUnit: 'multiple' };
      if (mode === 2) return { lineHeight: amount, lineHeightUnit: 'px' };
    }
  }
  return { lineHeight: 1.2, lineHeightUnit: 'multiple' };
}

function textDirectionFromShapeProperties(shapeProperties: AnyObject | undefined): TextFrame['direction'] | undefined {
  if (!shapeProperties) {
    return undefined;
  }
  if (readField(shapeProperties, ['verticalText40', 'vertical_text_40']) === true) {
    return 'vertical270';
  }
  if (readField(shapeProperties, ['verticalText', 'vertical_text']) === true) {
    return 'vertical';
  }
  return undefined;
}

function columnCountFromShapeProperties(shapeProperties: AnyObject | undefined): number | undefined {
  const columns = asObject(readField(shapeProperties, ['columns']));
  const equalColumns = asObject(readField(columns, ['equalColumns', 'equal_columns']));
  const count = Number(readField<number>(equalColumns, ['count']) ?? NaN);
  if (!Number.isFinite(count) || count <= 1) {
    return undefined;
  }
  return Math.max(2, Math.round(count));
}

function textAutofitFromShapeProperties(shapeProperties: AnyObject | undefined): TextFrame['autofit'] | undefined {
  return readField(shapeProperties, ['shrinkToFit', 'shrink_to_fit']) === true
    ? { type: 'normal' }
    : undefined;
}

export function computeParagraphStarts(text: string, pagesBody = false): number[] {
  const starts = [0];
  for (let index = 0; index + 1 < text.length; index += 1) {
    const current = text[index];
    if (current === '\n' || (current === '\r' && text[index + 1] !== '\n')) {
      starts.push(index + 1);
    } else if (pagesBody && isPagesParagraphControl(current) && index > 0) {
      // At the beginning of a paragraph, keep layout controls with the following text.
      const previous = text[index - 1];
      if (previous !== '\n' && previous !== '\r' && !isPagesParagraphControl(previous)) starts.push(index + 1);
    }
  }
  return starts;
}

function isPagesParagraphControl(character: string | undefined): boolean {
  return character === '\u0004' || character === '\u0005' || character === '\u000c';
}

export function pagesParagraphContentStart(text: string, start: number): number {
  while (isPagesParagraphControl(text[start])) start += 1;
  return start;
}

export function readStorageParagraphText(text: string, start: number, end: number): string {
  if (text[end - 1] === '\n' && text[end - 2] === '\r') return text.slice(start, end - 2);
  if (text[end - 1] === '\n' || text[end - 1] === '\r') return text.slice(start, end - 1);
  return text.slice(start, end);
}

interface StyleEntry {
  index: number;
  refId?: number;
  inheritedRefId?: number;
  href?: string;
}

interface StyleEntries {
  entries: StyleEntry[];
  ordered: boolean;
}

function normalizeStyleEntries(styleTableLike: unknown, leadingRef?: unknown): StyleEntries {
  const table = asObject(styleTableLike);
  const entries: StyleEntry[] = asArray<AnyObject>(readField(table, ['entries'])).map((entry) => ({
    index: Number(readField<number>(entry, ['characterIndex', 'character_index']) ?? 0),
    refId: getRefId(readField(entry, ['object']))
  }));

  if (leadingRef != null) {
    entries.unshift({
      index: 0,
      refId: getRefId(leadingRef)
    });
  }

  entries.sort((left, right) => left.index - right.index);
  let inheritedRefId: number | undefined;
  let ordered = true;
  for (const entry of entries) {
    if (entry.refId != null) inheritedRefId = entry.refId;
    entry.inheritedRefId = inheritedRefId;
    if (Number.isNaN(entry.index)) ordered = false;
  }
  return { entries, ordered };
}

function findStyleEntryEnd(table: StyleEntries, offset: number): number {
  const { entries } = table;
  // A malformed NaN index can prevent sorting. Preserve the original prefix scan.
  if (!table.ordered || entries.length < 8) {
    for (let index = 0; index < entries.length; index += 1) {
      if (entries[index].index > offset) return index;
    }
    return entries.length;
  }
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (entries[middle].index > offset) high = middle;
    else low = middle + 1;
  }
  return low;
}

function resolveActiveStyleRef(
  table: StyleEntries,
  offset: number,
  preservePreviousOnEmpty = false
): number | undefined {
  if (!table.entries.length) return undefined;
  const entry = table.entries[findStyleEntryEnd(table, offset) - 1];
  return preservePreviousOnEmpty ? entry?.inheritedRefId : entry?.refId;
}

function readTextLinks(archive: IworkArchiveIndex, smartFields: unknown): StyleEntries | undefined {
  if (!smartFields) return;
  const fields = normalizeStyleEntries(smartFields);
  if (!fields.ordered) return;
  const entries: StyleEntry[] = [];
  for (const { index, refId } of fields.entries) {
    if (!Number.isSafeInteger(index) || index < 0) continue;
    const href = textLinkTarget(getRecord(archive, refId));
    if (href !== entries.at(-1)?.href) entries.push({ index, href });
  }
  if (entries.length) return { entries, ordered: true };
}

function textLinkTarget(record: IworkArchiveRecord | undefined): string | undefined {
  if (record?.typeName !== 'TSWP.HyperlinkFieldArchive' && record?.typeName !== 'TSWP.UnsupportedHyperlinkFieldArchive') return;
  const value = asObject(record.value);
  const target = readField(value, ['urlOriginalRef', 'url_original_ref']) ?? readField(value, ['urlRef', 'url_ref']);
  if (typeof target !== 'string' || /[\u0000-\u001f\u007f]/.test(target)) return;
  const url = target.trim();
  if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(url)) return;
  try { return new URL(url).href; } catch { return undefined; }
}

function appendRunBoundaries(boundaries: number[], table: StyleEntries, start: number, end: number): void {
  const first = table.ordered ? findStyleEntryEnd(table, start) : 0;
  for (let index = first; index < table.entries.length; index += 1) {
    const entry = table.entries[index];
    if (table.ordered && entry.index >= end) break;
    if (entry.index > start && entry.index < end && entry.index !== boundaries[boundaries.length - 1]) boundaries.push(entry.index);
  }
}

function buildRunsForParagraph(
  archive: IworkArchiveIndex,
  paragraphText: string,
  paragraphStart: number,
  entries: StyleEntries,
  baseCharProps: AnyObject | undefined,
  attachmentTextMap: ReadonlyMap<number, string[]>,
  links?: StyleEntries
): TextRun[] {
  if (!paragraphText.length) {
    if (archive.type !== 'pages') return [{ text: '' }];
    const style = resolveMergedStyle(archive, resolveActiveStyleRef(entries, paragraphStart));
    const authored = asObject(readField(style, ['charProperties', 'char_properties']));
    return [buildTextRun('', deepMerge(baseCharProps, authored))];
  }
  if (!entries.entries.length && !links) {
    const text = expandAttachmentText(paragraphText, paragraphStart, attachmentTextMap);
    return text.length ? [buildTextRun(text, baseCharProps)] : [];
  }

  const paragraphEnd = paragraphStart + paragraphText.length;
  const boundaries = [paragraphStart];
  appendRunBoundaries(boundaries, entries, paragraphStart, paragraphEnd);
  if (links) appendRunBoundaries(boundaries, links, paragraphStart, paragraphEnd);
  boundaries.push(paragraphEnd);
  const sorted = entries.ordered && !links ? boundaries : [...new Set(boundaries)].sort((left, right) => left - right);
  const runs: TextRun[] = [];
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const start = sorted[index];
    const end = sorted[index + 1];
    const text = expandAttachmentText(
      paragraphText.slice(start - paragraphStart, end - paragraphStart),
      start,
      attachmentTextMap
    );
    const refId = resolveActiveStyleRef(entries, start);
    const charStyle = resolveMergedStyle(archive, refId);
    const authored = asObject(readField(charStyle, ['charProperties', 'char_properties']));
    const merged = deepMerge(baseCharProps, authored);
    const charProps = archive.type === 'numbers' ? resolveNumbersInheritedFont(merged, authored) : merged;
    if (!text.length && paragraphText.length) {
      continue;
    }
    const run = buildTextRun(text, charProps);
    const href = links?.entries[findStyleEntryEnd(links, start) - 1]?.href;
    if (href) run.href = href;
    runs.push(run);
  }

  return runs;
}

function resolveParagraphDefaultFontSize(runs: TextRun[], paragraphCharProps: AnyObject | undefined): number {
  for (const run of runs) {
    if (typeof run.fontSize === 'number' && run.fontSize > 0) {
      return run.fontSize;
    }
  }
  const fontSize = readField<number>(paragraphCharProps, ['fontSize', 'font_size']);
  return typeof fontSize === 'number' && fontSize > 0 ? Number(fontSize) : 16;
}

function resolveParagraphIndentValue(explicitValue: number | undefined, fallbackValue: number | undefined): number {
  if (typeof explicitValue === 'number' && Number.isFinite(explicitValue) && explicitValue !== 0) {
    return Number(explicitValue);
  }
  if (typeof fallbackValue === 'number' && Number.isFinite(fallbackValue)) {
    return Number(fallbackValue);
  }
  if (typeof explicitValue === 'number' && Number.isFinite(explicitValue)) {
    return Number(explicitValue);
  }
  return 0;
}

function normalizeOutlineLevel(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 8) {
    return 0;
  }
  return Math.trunc(value);
}

function resolveParagraphListStyleRef(
  paraProps: AnyObject | undefined,
  listStyleEntries: StyleEntries,
  offset: number
): unknown {
  if (readField<boolean>(paraProps, ['listStyleNull', 'list_style_null'])) {
    return undefined;
  }

  return resolveActiveStyleRef(listStyleEntries, offset) ?? readField(paraProps, ['listStyle', 'list_style']);
}

function resolveParagraphBullet(
  archive: IworkArchiveIndex,
  listStyleRef: unknown,
  level: number,
  paragraphText: string,
  paraProps: AnyObject | undefined,
  implicitListStyleCounts: Map<number, number>
): TextParagraph['bullet'] | undefined {
  const listStyle = resolveMergedStyle(archive, listStyleRef);
  if (!listStyle) {
    return undefined;
  }

  const labelTypes = asArray<number>(readField(listStyle, ['labelTypes', 'label_types']));
  const labelType = labelTypes[level] ?? labelTypes[0];
  const implicitBullet = labelType == null && paragraphSupportsImplicitBullet(
    archive,
    listStyleRef,
    paragraphText,
    paraProps,
    implicitListStyleCounts
  );
  if (labelType == null && !implicitBullet) {
    return undefined;
  }

  const fontFamily = readField<string>(listStyle, ['fontName', 'font_name']);
  const colorValue = readField(listStyle, ['fontColor', 'font_color']);
  const color = colorToHex(colorValue, '#111827');
  const colorOpacity = colorAlpha(colorValue);
  const baseBullet = {
    fontFamily: typeof fontFamily === 'string' && fontFamily.trim().length ? fontFamily : undefined,
    color: isMeaningfulColorValue(colorValue) ? color : undefined,
    colorAlpha: isMeaningfulColorValue(colorValue) ? colorOpacity : undefined
  };

  if (implicitBullet) {
    return {
      ...baseBullet,
      char: '•'
    };
  }

  if (labelType === 2) {
    const strings = asArray<string>(readField(listStyle, ['strings']));
    const bulletChar = strings[level] ?? strings[0];
    if (!bulletChar) {
      return undefined;
    }
    return {
      ...baseBullet,
      char: bulletChar
    };
  }

  if (labelType === 3) {
    const numberTypes = asArray<number>(readField(listStyle, ['numberTypes', 'number_types']));
    return {
      ...baseBullet,
      autoType: mapListNumberTypeToAutoType(numberTypes[level] ?? numberTypes[0] ?? 0),
      startAt: 1
    };
  }

  return undefined;
}

function countImplicitListStyleParagraphs(
  archive: IworkArchiveIndex,
  text: string,
  paragraphStarts: number[],
  paraStyleEntries: StyleEntries,
  listStyleEntries: StyleEntries,
  pagesBody: boolean
): Map<number, number> {
  const counts = new Map<number, number>();
  if (archive.type !== 'pages') {
    return counts;
  }

  for (let index = 0; index < paragraphStarts.length; index += 1) {
    const start = pagesBody ? pagesParagraphContentStart(text, paragraphStarts[index]) : paragraphStarts[index];
    const end = paragraphStarts[index + 1] ?? text.length;
    const paragraphText = readStorageParagraphText(text, start, end);
    if (!hasMeaningfulParagraphText(paragraphText)) {
      continue;
    }

    const paragraphStyleRef = resolveActiveStyleRef(paraStyleEntries, start, true);
    const paragraphStyle = resolveMergedStyle(archive, paragraphStyleRef);
    const paraProps = asObject(readField(paragraphStyle, ['paraProperties', 'para_properties']));
    const listStyleRef = resolveParagraphListStyleRef(paraProps, listStyleEntries, start);
    const listStyleId = getRefId(listStyleRef);
    const listStyle = resolveMergedStyle(archive, listStyleRef);
    const labelTypes = asArray<number>(readField(listStyle, ['labelTypes', 'label_types']));
    if (listStyleId == null || !listStyle || labelTypes.length) {
      continue;
    }
    counts.set(listStyleId, (counts.get(listStyleId) ?? 0) + 1);
  }

  return counts;
}

function paragraphSupportsImplicitBullet(
  archive: IworkArchiveIndex,
  listStyleRef: unknown,
  paragraphText: string,
  paraProps: AnyObject | undefined,
  implicitListStyleCounts: Map<number, number>
): boolean {
  if (archive.type !== 'pages' || !hasMeaningfulParagraphText(paragraphText)) {
    return false;
  }

  const listStyleId = getRefId(listStyleRef);
  if (listStyleId == null) {
    return false;
  }
  if ((implicitListStyleCounts.get(listStyleId) ?? 0) > 1) {
    return true;
  }

  const firstLineIndent = Number(readField<number>(paraProps, ['firstLineIndent', 'first_line_indent']) ?? 0);
  const leftIndent = Number(readField<number>(paraProps, ['leftIndent', 'left_indent']) ?? 0);
  if (Math.abs(firstLineIndent) > 0.001 || Math.abs(leftIndent) > 0.001) {
    return true;
  }

  const spaceBefore = Number(readField<number>(paraProps, ['spaceBefore', 'space_before']) ?? 0);
  const spaceAfter = Number(readField<number>(paraProps, ['spaceAfter', 'space_after']) ?? 0);
  return Math.abs(spaceBefore) <= 0.001 && Math.abs(spaceAfter) <= 0.001;
}

function hasMeaningfulParagraphText(text: string): boolean {
  return text.replace(/[\u0000-\u0020\u00a0\uFFFC]/g, '').length > 0;
}

function resolveParagraphListIndent(
  archive: IworkArchiveIndex,
  listStyleRef: unknown,
  level: number,
  fontSize: number
): { marginLeft: number; indent: number } | undefined {
  const listStyle = resolveMergedStyle(archive, listStyleRef);
  if (!listStyle) {
    return undefined;
  }

  const indents = asArray<number>(readField(listStyle, ['indents']));
  const textIndents = asArray<number>(readField(listStyle, ['textIndents', 'text_indents']));
  const marginLeft = Number(indents[level] ?? indents[0] ?? 0);
  const textIndentEm = Number(textIndents[level] ?? textIndents[0] ?? 0);
  if (!Number.isFinite(marginLeft) || marginLeft <= 0) {
    return undefined;
  }

  const hangingIndent = Number((textIndentEm * fontSize).toFixed(3));
  return {
    marginLeft,
    indent: hangingIndent > 0 ? -hangingIndent : 0
  };
}

function mapListNumberTypeToAutoType(value: number): string {
  switch (value) {
    case 1:
      return 'arabicParenBoth';
    case 2:
      return 'arabicParenR';
    case 3:
      return 'romanUcPeriod';
    case 4:
      return 'romanUcParenBoth';
    case 5:
      return 'romanUcParenR';
    case 6:
      return 'romanLcPeriod';
    case 7:
      return 'romanLcParenBoth';
    case 8:
      return 'romanLcParenR';
    case 9:
      return 'alphaUcPeriod';
    case 10:
      return 'alphaUcParenBoth';
    case 11:
      return 'alphaUcParenR';
    case 12:
      return 'alphaLcPeriod';
    case 13:
      return 'alphaLcParenBoth';
    case 14:
      return 'alphaLcParenR';
    case 48:
      return 'circleNumDbPlain';
    case 15: return 'cjkPeriod';
    case 16: return 'cjkParenBoth';
    case 17: return 'cjkParenR';
    case 18: return 'hiraganaPeriod';
    case 19: return 'hiraganaParenBoth';
    case 20: return 'hiraganaParenR';
    case 21: return 'katakanaPeriod';
    case 22: return 'katakanaParenBoth';
    case 23: return 'katakanaParenR';
    case 24: return 'irohaHiraganaPeriod';
    case 25: return 'irohaHiraganaParenBoth';
    case 26: return 'irohaHiraganaParenR';
    case 27: return 'irohaKatakanaPeriod';
    case 28: return 'irohaKatakanaParenBoth';
    case 29: return 'irohaKatakanaParenR';
    case 30:
    case 33:
    case 36:
    case 39:
    case 42:
      return 'cjkPeriod';
    case 31:
    case 34:
    case 37:
    case 40:
    case 43:
      return 'cjkParenBoth';
    case 32:
    case 35:
    case 38:
    case 41:
    case 44:
      return 'cjkParenR';
    case 0:
    default:
      return 'arabicPeriod';
  }
}

function isMeaningfulColorValue(colorValue: unknown): boolean {
  const color = asObject(colorValue);
  return Boolean(color && colorAlpha(color) !== 0);
}

export function buildAttachmentTextMap(
  archive: IworkArchiveIndex,
  storage: AnyObject,
  context: TextFrameOptions['attachmentContext']
): Map<number, string[]> {
  const map = new Map<number, string[]>();
  for (const entry of collectStorageObjectAttributeEntries(storage, [
    'tableAttachment',
    'table_attachment',
    'tableSmartfield',
    'table_smartfield',
    'tableBookmark',
    'table_bookmark',
    'tableFootnote',
    'table_footnote',
    'tableRubyfield',
    'table_rubyfield'
  ])) {
    const characterIndex = Number(readField<number>(entry, ['characterIndex', 'character_index']) ?? -1);
    if (characterIndex < 0) {
      continue;
    }
    const text = resolveAttachmentText(archive, readField(entry, ['object']), context, characterIndex);
    if (text == null) {
      continue;
    }
    const current = map.get(characterIndex) ?? [];
    current.push(text);
    map.set(characterIndex, current);
  }
  return map;
}

export function collectStorageObjectAttributeEntries(
  storage: AnyObject | undefined,
  tableNames: string[]
): AnyObject[] {
  if (!storage) {
    return [];
  }
  const entryTables = tableNames.map((tableName) => readField(storage, [tableName]));
  return entryTables.flatMap((table) => asArray<AnyObject>(readField(asObject(table), ['entries'])));
}

function resolveAttachmentText(
  archive: IworkArchiveIndex,
  refOrId: unknown,
  context: TextFrameOptions['attachmentContext'],
  characterIndex: number
): string | undefined {
  const record = getRecord(archive, refOrId);
  const value = asObject(record?.value);
  if (!record || !value) {
    return undefined;
  }

  switch (record.typeName) {
    case 'TSWP.NumberAttachmentArchive': {
      const attachment = asObject(readField(value, ['super']));
      if (context?.updatePageNumbers) {
        const name = readField<string>(value, ['numberFormatName', 'number_format_name']);
        const format = readField<number>(value, ['numberFormat', 'number_format']);
        const kind = readField<number>(attachment, ['kind']) ?? 0;
        const number = kind === 0
          ? context.pageNumberAt?.(characterIndex) ?? context.pageNumber
          : kind === 1 ? context.pageCount : undefined;
        if (number != null) {
          if (name === 'decimal' || (!name && format === 0)) return String(number);
          const formatted = formatPagesNumber(number, format);
          if (formatted != null) return formatted;
        }
      }
      return resolveTextualAttachmentText(
        attachment,
        context,
        readField<string>(value, ['stringValue', 'string_value'])
      );
    }
    case 'TSWP.FootnoteReferenceAttachmentArchive':
      return (
        normalizeAttachmentText(readField<string>(value, ['customMarkString', 'custom_mark_string'])) ??
        resolveTextualAttachmentText(asObject(readField(value, ['super'])), context)
      );
    case 'KN.SlideNumberAttachmentArchive':
      return resolveTextualAttachmentText(asObject(readField(value, ['super'])), context);
    case 'TSWP.TSWPTOCPageNumberAttachmentArchive':
      return (
        readField<string>(value, ['pageNumber', 'page_number']) ??
        resolveTextualAttachmentText(asObject(readField(value, ['super'])), context)
      );
    case 'TSWP.TextualAttachmentArchive':
      return resolveTextualAttachmentText(value, context);
    case 'TSWP.HyperlinkFieldArchive':
      return resolveSmartFieldString(value, ['urlRef', 'url_ref']);
    case 'TSWP.UnsupportedHyperlinkFieldArchive':
      return resolveSmartFieldString(value, ['urlOriginalRef', 'url_original_ref', 'urlRef', 'url_ref', 'scriptTag', 'script_tag']);
    case 'TSWP.BookmarkFieldArchive':
      return resolveSmartFieldString(value, ['name']);
    case 'TSWP.BibliographySmartFieldArchive':
    case 'TSWP.CitationSmartFieldArchive':
      return resolveCitationSmartFieldText(archive, value);
    case 'TSWP.DateTimeSmartFieldArchive':
      return resolveDateTimeSmartFieldText(value);
    case 'TSWP.MergeSmartFieldArchive':
      return resolveSmartFieldString(value, [
        'contactsLabel',
        'contacts_label',
        'contactsProperty',
        'contacts_property',
        'contactsKey',
        'contacts_key',
        'tableKey',
        'table_key',
        'scriptTag',
        'script_tag'
      ]);
    case 'TSWP.TOCSmartFieldArchive':
      return resolveTocSmartFieldText(value);
    case 'TSWP.RubyFieldArchive':
      return resolveSmartFieldString(value, ['rubyText', 'ruby_text']);
    case 'TSWP.FilenameSmartFieldArchive':
      return resolveFilenameSmartFieldText(archive, value, context);
    case 'TSWP.PlaceholderSmartFieldArchive':
      return resolveSmartFieldString(value, ['scriptTag', 'script_tag']);
    default:
      return undefined;
  }
}

function formatPagesNumber(value: number, format: number | undefined): string | undefined {
  if (!Number.isInteger(value) || value < 1 || format == null) return undefined;
  switch (format) {
    case 1: return `(${value})`;
    case 2: return `${value})`;
    case 3: return `${toRoman(value)}.`;
    case 4: return `(${toRoman(value)})`;
    case 5: return `${toRoman(value)})`;
    case 6: return `${toRoman(value).toLowerCase()}.`;
    case 7: return `(${toRoman(value).toLowerCase()})`;
    case 8: return `${toRoman(value).toLowerCase()})`;
    case 9: return `${toAlpha(value)}.`;
    case 10: return `(${toAlpha(value)})`;
    case 11: return `${toAlpha(value)})`;
    case 12: return `${toAlpha(value).toLowerCase()}.`;
    case 13: return `(${toAlpha(value).toLowerCase()})`;
    case 14: return `${toAlpha(value).toLowerCase()})`;
    case 15:
    case 30:
    case 33:
    case 36:
    case 39:
    case 42: return `${toCjkCounting(value)}.`;
    case 16:
    case 31:
    case 34:
    case 37:
    case 40:
    case 43: return `(${toCjkCounting(value)})`;
    case 17:
    case 32:
    case 35:
    case 38:
    case 41:
    case 44: return `${toCjkCounting(value)})`;
    case 18: return `${toJapaneseSyllable(value, false, false)}.`;
    case 19: return `(${toJapaneseSyllable(value, false, false)})`;
    case 20: return `${toJapaneseSyllable(value, false, false)})`;
    case 21: return `${toJapaneseSyllable(value, true, false)}.`;
    case 22: return `(${toJapaneseSyllable(value, true, false)})`;
    case 23: return `${toJapaneseSyllable(value, true, false)})`;
    case 24: return `${toJapaneseSyllable(value, false, true)}.`;
    case 25: return `(${toJapaneseSyllable(value, false, true)})`;
    case 26: return `${toJapaneseSyllable(value, false, true)})`;
    case 27: return `${toJapaneseSyllable(value, true, true)}.`;
    case 28: return `(${toJapaneseSyllable(value, true, true)})`;
    case 29: return `${toJapaneseSyllable(value, true, true)})`;
    default: return undefined;
  }
}

export function toRoman(value: number): string {
  if (!Number.isFinite(value) || value < 1 || value >= 4000) return String(value);
  let remaining = Math.floor(value);
  const symbols: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'],
    [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let result = '';
  for (const [unit, symbol] of symbols) {
    while (remaining >= unit) {
      result += symbol;
      remaining -= unit;
    }
  }
  return result;
}

export function toAlpha(value: number): string {
  if (!Number.isFinite(value) || value < 1) return String(value);
  let remaining = Math.floor(value);
  let result = '';
  while (remaining > 0) {
    remaining--;
    result = String.fromCharCode(65 + remaining % 26) + result;
    remaining = Math.floor(remaining / 26);
  }
  return result;
}

export function toCjkCounting(value: number): string {
  const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  if (value <= 0 || value >= 10000 || !Number.isFinite(value)) return String(value);
  const n = Math.floor(value);
  if (n < 10) return digits[n];
  if (n === 10) return '十';
  if (n < 20) return `十${digits[n % 10]}`;
  if (n < 100) return `${digits[Math.floor(n / 10)]}十${n % 10 ? digits[n % 10] : ''}`;
  const units = ['', '十', '百', '千'];
  const parts = [Math.floor(n / 1000), Math.floor((n % 1000) / 100), Math.floor((n % 100) / 10), n % 10];
  let result = '';
  let pendingZero = false;
  for (let i = 0; i < parts.length; i++) {
    const digit = parts[i];
    if (digit === 0) {
      if (result) pendingZero = true;
      continue;
    }
    if (pendingZero) {
      result += '零';
      pendingZero = false;
    }
    result += `${digits[digit]}${units[3 - i]}`;
  }
  return result;
}

function toJapaneseSyllable(value: number, katakana: boolean, iroha: boolean): string {
  const hiragana = iroha
    ? 'いろはにほへとちりぬるをわかよたれそつねならむうゐのおくやまけふこえてあさきゆめみしゑひもせす'
    : 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん';
  const symbol = hiragana[Math.max(1, Math.floor(value)) - 1];
  if (!symbol) return String(value);
  return katakana ? String.fromCodePoint(symbol.codePointAt(0)! + 0x60) : symbol;
}

function resolveTextualAttachmentText(
  attachment: AnyObject | undefined,
  context: TextFrameOptions['attachmentContext'],
  explicitText?: string
): string {
  const fromExplicit = typeof explicitText === 'string' ? explicitText : undefined;
  const fromEquivalent = typeof readField<string>(attachment, ['stringEquivalent', 'string_equivalent']) === 'string'
    ? readField<string>(attachment, ['stringEquivalent', 'string_equivalent'])
    : undefined;
  const directText = fromExplicit ?? fromEquivalent;
  if (directText && directText.length) {
    return directText;
  }

  switch (Number(readField<number>(attachment, ['kind']) ?? 0)) {
    case 0:
      return String(context?.pageNumberText ?? context?.pageNumber ?? 1);
    case 1:
      return String(context?.pageCountText ?? context?.pageCount ?? 1);
    case 2:
      return '*';
    default:
      return '';
  }
}

function resolveSmartFieldString(value: AnyObject | undefined, fieldNames: string[]): string | undefined {
  if (!value) {
    return undefined;
  }

  const explicit = findSmartFieldString(value, fieldNames);
  if (explicit) {
    return explicit;
  }

  return findSmartFieldString(value, [
    'stringValue',
    'string_value',
    'stringEquivalent',
    'string_equivalent',
    'displayName',
    'display_name',
    'name',
    'bookmarkName',
    'bookmark_name',
    'urlOriginalRef',
    'url_original_ref',
    'urlRef',
    'url_ref',
    'scriptTag',
    'script_tag'
  ]);
}

function findSmartFieldString(
  value: AnyObject | undefined,
  fieldNames: string[],
  seen = new Set<AnyObject>()
): string | undefined {
  if (!value || seen.has(value)) {
    return undefined;
  }
  seen.add(value);

  for (const fieldName of fieldNames) {
    const candidate = normalizeAttachmentText(readField<string>(value, [fieldName]));
    if (candidate) {
      return candidate;
    }
  }

  return (
    findSmartFieldString(asObject(readField(value, ['super'])), fieldNames, seen) ??
    findSmartFieldString(asObject(readField(value, ['oldSuper', 'old_super'])), fieldNames, seen)
  );
}

function resolveDateTimeSmartFieldText(value: AnyObject | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  const directText = resolveSmartFieldString(value, ['stringValue', 'string_value', 'stringEquivalent', 'string_equivalent']);
  if (directText) {
    return directText;
  }

  const date = tspDateToUtcDate(asObject(readField(value, ['date'])));
  if (!date) {
    return resolveSmartFieldString(value, ['format', 'scriptTag', 'script_tag']);
  }

  const format = normalizeAttachmentText(readField<string>(value, ['format']));
  if (format) {
    const formatted = formatAppleDatePattern(date, format, readField<string>(value, ['localeIdentifier', 'locale_identifier']));
    if (formatted) {
      return formatted;
    }
  }

  const styleFormatted = formatDateTimeSmartFieldStyles(
    date,
    Number(readField<number>(value, ['dateStyle', 'date_style']) ?? 0),
    Number(readField<number>(value, ['timeStyle', 'time_style']) ?? 0),
    readField<string>(value, ['localeIdentifier', 'locale_identifier'])
  );
  if (styleFormatted) {
    return styleFormatted;
  }

  return defaultUtcDateTimeText(date);
}

function resolveCitationSmartFieldText(
  archive: IworkArchiveIndex,
  value: AnyObject | undefined
): string | undefined {
  if (!value) {
    return undefined;
  }

  const records = asArray<unknown>(readField(value, ['citationRecords', 'citation_records']))
    .map((recordRef) => getRecordValue<AnyObject>(archive, recordRef))
    .filter((record): record is AnyObject => Boolean(record));
  const renderedRecords = records
    .map((record) => formatCitationRecord(record))
    .filter((recordText): recordText is string => Boolean(recordText));
  if (renderedRecords.length) {
    return renderedRecords.join('; ');
  }

  return resolveSmartFieldString(value, ['scriptTag', 'script_tag']);
}

function resolveFilenameSmartFieldText(
  archive: IworkArchiveIndex,
  value: AnyObject | undefined,
  context: TextFrameOptions['attachmentContext']
): string | undefined {
  const documentName = normalizeDocumentName(
    context?.documentName ??
    archive.sourceName ??
    resolvePackageDocumentName(archive.packageMetadata)
  );
  if (documentName) {
    return documentName;
  }

  return resolveSmartFieldString(value, ['displayName', 'display_name', 'name', 'scriptTag', 'script_tag']);
}

function formatCitationRecord(record: AnyObject | undefined): string | undefined {
  if (!record) {
    return undefined;
  }

  const prefix = normalizeAttachmentText(readField<string>(record, ['prefix']));
  const suffix = normalizeAttachmentText(readField<string>(record, ['suffix']));
  const pageRange = normalizeAttachmentText(readField<string>(record, ['pageRange', 'page_range']));
  const title = normalizeAttachmentText(readField<string>(record, ['title']));
  const authors = Boolean(readField<boolean>(record, ['hideAuthorNames', 'hide_author_names']))
    ? undefined
    : normalizeAttachmentText(readField<string>(record, ['authorsString', 'authors_string']));
  const year = Boolean(readField<boolean>(record, ['hideYear', 'hide_year']))
    ? undefined
    : normalizeAttachmentText(readField<string>(record, ['year']));

  const segments = [authors, year, title, pageRange].filter((segment): segment is string => Boolean(segment));
  const body = segments.join(', ');
  const text = [prefix, body, suffix].filter((segment): segment is string => Boolean(segment)).join(' ');
  return text || undefined;
}

function resolveTocSmartFieldText(value: AnyObject | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  const entries = asArray<AnyObject>(readField(value, ['tocEntries', 'toc_entries']));
  const bookmarkNames = Array.from(
    new Set(
      entries
        .map((entry) => normalizeAttachmentText(readField<string>(entry, ['bookmarkName', 'bookmark_name'])))
        .filter((bookmarkName): bookmarkName is string => Boolean(bookmarkName))
    )
  );
  if (bookmarkNames.length) {
    return bookmarkNames.join(', ');
  }

  return resolveSmartFieldString(value, ['scriptTag', 'script_tag']);
}

function resolvePackageDocumentName(packageMetadata: unknown): string | undefined {
  const metadata = asObject(packageMetadata);
  if (!metadata) {
    return undefined;
  }

  const candidates = [
    readField<string>(metadata, ['displayName', 'display_name']),
    readField<string>(metadata, ['preferredFileName', 'preferred_file_name']),
    readField<string>(metadata, ['fileName', 'file_name']),
    ...asArray<AnyObject>(readField(metadata, ['datas'])).flatMap((item) => [
      readField<string>(item, ['displayName', 'display_name']),
      readField<string>(item, ['preferredFileName', 'preferred_file_name']),
      readField<string>(item, ['fileName', 'file_name']),
      readField<string>(item, ['documentResourceLocator', 'document_resource_locator']),
      readField<string>(item, ['appRelativePath', 'app_relative_path'])
    ])
  ];

  for (const candidate of candidates) {
    const normalized = normalizeDocumentName(candidate);
    if (normalized) {
      return normalized;
    }
  }

  return undefined;
}

function normalizeDocumentName(value: string | undefined): string | undefined {
  const normalized = normalizeAttachmentText(value);
  if (!normalized) {
    return undefined;
  }

  const basename = normalized.split(/[\\/]/).filter(Boolean).at(-1) ?? normalized;
  return basename.replace(/\.(key|pages|numbers)$/i, '') || basename;
}

function normalizeAttachmentText(value: string | undefined): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  return normalized.length ? normalized : undefined;
}

const APPLE_REFERENCE_DATE_MS = Date.UTC(2001, 0, 1, 0, 0, 0);

function tspDateToUtcDate(value: AnyObject | undefined): Date | undefined {
  const seconds = readField<number>(value, ['seconds']);
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
    return undefined;
  }

  return new Date(APPLE_REFERENCE_DATE_MS + seconds * 1000);
}

function formatDateTimeSmartFieldStyles(
  date: Date,
  dateStyle: number,
  timeStyle: number,
  localeIdentifier: string | undefined
): string | undefined {
  const resolvedDateStyle = mapDateTimeFormatterStyle(dateStyle);
  const resolvedTimeStyle = mapDateTimeFormatterStyle(timeStyle);
  if (!resolvedDateStyle && !resolvedTimeStyle) {
    return undefined;
  }

  try {
    return new Intl.DateTimeFormat(normalizeLocaleIdentifier(localeIdentifier), {
      timeZone: 'UTC',
      ...(resolvedDateStyle ? { dateStyle: resolvedDateStyle } : {}),
      ...(resolvedTimeStyle ? { timeStyle: resolvedTimeStyle } : {})
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      ...(resolvedDateStyle ? { dateStyle: resolvedDateStyle } : {}),
      ...(resolvedTimeStyle ? { timeStyle: resolvedTimeStyle } : {})
    }).format(date);
  }
}

function mapDateTimeFormatterStyle(value: number): 'short' | 'medium' | 'long' | 'full' | undefined {
  switch (value) {
    case 1:
      return 'short';
    case 2:
      return 'medium';
    case 3:
      return 'long';
    case 4:
      return 'full';
    default:
      return undefined;
  }
}

function normalizeLocaleIdentifier(value: string | undefined): string {
  const normalized = normalizeAttachmentText(value)?.replace(/_/g, '-');
  return normalized || 'en-US';
}

function formatAppleDatePattern(date: Date, pattern: string, localeIdentifier: string | undefined): string {
  const locale = normalizeLocaleIdentifier(localeIdentifier);
  const tokenMatchers = [
    'QQQQQ',
    'QQQQ',
    'QQQ',
    'QQ',
    'Q',
    'yyyy',
    'YYYY',
    'yy',
    'YY',
    'LLLLL',
    'MMMMM',
    'LLLL',
    'MMMM',
    'LLL',
    'MMM',
    'LL',
    'L',
    'MM',
    'M',
    'DDD',
    'DD',
    'dd',
    'd',
    'EEEEE',
    'EEEE',
    'EEE',
    'EE',
    'E',
    'ww',
    'w',
    'HH',
    'H',
    'hh',
    'h',
    'mm',
    'm',
    'ss',
    's',
    'a'
  ];

  let output = '';
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index];
    if (char === "'") {
      if (pattern[index + 1] === "'") {
        output += "'";
        index += 2;
        continue;
      }

      const end = pattern.indexOf("'", index + 1);
      if (end < 0) {
        output += pattern.slice(index + 1);
        break;
      }
      output += pattern.slice(index + 1, end);
      index = end + 1;
      continue;
    }

    const token = tokenMatchers.find((candidate) => pattern.startsWith(candidate, index));
    if (!token) {
      output += char;
      index += 1;
      continue;
    }

    output += renderAppleDateToken(date, token, locale);
    index += token.length;
  }

  return output.trim();
}

function renderAppleDateToken(date: Date, token: string, locale: string): string {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const dayOfYear = Math.floor((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / (24 * 60 * 60 * 1000)) + 1;
  const weekOfYear = Math.floor((dayOfYear + new Date(Date.UTC(year, 0, 1)).getUTCDay()) / 7) + 1;
  const hour = date.getUTCHours();
  const minute = date.getUTCMinutes();
  const second = date.getUTCSeconds();

  switch (token) {
    case 'yyyy':
    case 'YYYY':
      return String(year).padStart(4, '0');
    case 'yy':
    case 'YY':
      return String(year % 100).padStart(2, '0');
    case 'QQQQQ':
      return String(Math.ceil(month / 3));
    case 'QQQQ':
      return `Quarter ${Math.ceil(month / 3)}`;
    case 'QQQ':
      return `Q${Math.ceil(month / 3)}`;
    case 'QQ':
      return String(Math.ceil(month / 3)).padStart(2, '0');
    case 'Q':
      return String(Math.ceil(month / 3));
    case 'LLLLL':
    case 'MMMMM':
      return formatDatePart(date, locale, { month: 'narrow' });
    case 'LLLL':
    case 'MMMM':
      return formatDatePart(date, locale, { month: 'long' });
    case 'LLL':
    case 'MMM':
      return formatDatePart(date, locale, { month: 'short' });
    case 'LL':
    case 'MM':
      return String(month).padStart(2, '0');
    case 'L':
    case 'M':
      return String(month);
    case 'DDD':
      return String(dayOfYear).padStart(3, '0');
    case 'DD':
      return String(dayOfYear).padStart(2, '0');
    case 'dd':
      return String(day).padStart(2, '0');
    case 'd':
      return String(day);
    case 'EEEEE':
      return formatDatePart(date, locale, { weekday: 'narrow' });
    case 'EEEE':
      return formatDatePart(date, locale, { weekday: 'long' });
    case 'EE':
    case 'E':
    case 'EEE':
      return formatDatePart(date, locale, { weekday: 'short' });
    case 'ww':
      return String(weekOfYear).padStart(2, '0');
    case 'w':
      return String(weekOfYear);
    case 'HH':
      return String(hour).padStart(2, '0');
    case 'H':
      return String(hour);
    case 'hh': {
      const twelveHour = hour % 12 || 12;
      return String(twelveHour).padStart(2, '0');
    }
    case 'h':
      return String(hour % 12 || 12);
    case 'mm':
      return String(minute).padStart(2, '0');
    case 'm':
      return String(minute);
    case 'ss':
      return String(second).padStart(2, '0');
    case 's':
      return String(second);
    case 'a':
      return hour < 12 ? 'AM' : 'PM';
    default:
      return token;
  }
}

function formatDatePart(
  date: Date,
  locale: string,
  options: Intl.DateTimeFormatOptions
): string {
  try {
    return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(date);
  }
}

function defaultUtcDateTimeText(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hour = String(date.getUTCHours()).padStart(2, '0');
  const minute = String(date.getUTCMinutes()).padStart(2, '0');
  const second = String(date.getUTCSeconds()).padStart(2, '0');
  const hasTime = hour !== '00' || minute !== '00' || second !== '00';
  return hasTime ? `${year}-${month}-${day} ${hour}:${minute}:${second}` : `${year}-${month}-${day}`;
}

function expandAttachmentText(text: string, absoluteStart: number, attachmentTextMap: ReadonlyMap<number, string[]>): string {
  if (!text.includes('\uFFFC')) {
    return text;
  }

  let output = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char !== '\uFFFC') {
      output += char;
      continue;
    }
    output += (attachmentTextMap.get(absoluteStart + index) ?? []).join('');
  }
  return output;
}

const characterCapitalizations = [undefined, 'uppercase', 'small-caps', 'capitalize'] as const;

function buildTextRun(text: string, charProps: AnyObject | undefined): TextRun {
  const colorObject = asObject(readField(charProps, ['fontColor', 'font_color'])) ?? asObject(readField(charProps, ['tsdFill', 'tsd_fill']))?.color;
  const textBackground = readField(charProps, ['textBackground', 'text_background']);
  const clearTextBackground = readField<boolean>(charProps, ['textBackgroundUndefined', 'text_background_undefined']) === true;
  const background = textBackground !== undefined ? textBackground : readField(charProps, ['backgroundColor', 'background_color']);
  const clearBackground = textBackground !== undefined || clearTextBackground
    ? clearTextBackground
    : readField(charProps, ['backgroundColorNull', 'background_color_null']) === true;
  const highlight = clearBackground ? undefined : paintColorFromValue(background);
  const fontName = String(readField<string>(charProps, ['fontName', 'font_name']) ?? '');
  const capitalization = characterCapitalizations[readField<number>(charProps, ['capitalization']) ?? 0];
  const emphasis = readField<string>(charProps, ['emphasisMarks', 'emphasis_marks']);
  const emphasisKey = typeof emphasis === 'string' ? emphasis.toLowerCase() : undefined;
  const emphasisMark = emphasisKey === 'filled' ? 'dot' : emphasisKey === 'open' ? 'circle'
    : emphasisKey && /^(?:dot|circle|double-circle|triangle|sesame)$/.test(emphasisKey) ? emphasisKey : undefined;
  const fontSize = readField<number>(charProps, ['fontSize', 'font_size']);
  const tracking = readField<number>(charProps, ['tracking']);
  // Numbers stores tracking as a fraction of the character size. TextRun uses
  // CSS pixels, matching the existing iWork font-size representation.
  const letterSpacing = typeof tracking === 'number' && Number.isFinite(tracking) && typeof fontSize === 'number'
    && Number.isFinite(fontSize) ? tracking * fontSize : undefined;
  const kerningValue = readField<number>(charProps, ['kerning']);
  const fontKerning = typeof kerningValue === 'number' && Number.isFinite(kerningValue)
    ? kerningValue > 0 ? 'normal' : 'none' : undefined;
  const ligatures = readField<number>(charProps, ['ligatures']);
  // CSS has no required-ligature keyword. Keep Apple's required mode on the
  // browser default, and expose the two optional modes explicitly.
  const fontVariantLigatures = ligatures === 0 ? 'normal'
    : ligatures === 1 ? 'common-ligatures'
      : ligatures === 2 ? 'common-ligatures discretionary-ligatures historical-ligatures contextual-ligatures' : undefined;
  const shadow = shadowFromValue(readField(charProps, ['shadow']));
  const outlineColorValue = readField(charProps, ['outlineColor', 'outline_color']);
  const outlineColorNull = readField<boolean>(charProps, ['outlineColorNull', 'outline_color_null']) === true;
  const outlineColorObject = !outlineColorNull ? asObject(outlineColorValue) : undefined;
  const outlineWidthValue = readField<number>(charProps, ['outline']);
  const outlineWidth = outlineColorObject && typeof outlineWidthValue === 'number' && Number.isFinite(outlineWidthValue)
    ? outlineWidthValue : undefined;
  const underlineColorValue = readField(charProps, ['underlineColor', 'underline_color']);
  const underlineColorNull = readField<boolean>(charProps, ['underlineColorNull', 'underline_color_null']) === true;
  const underlineColorObject = !underlineColorNull ? asObject(underlineColorValue) : undefined;
  const underlineWidthValue = readField<number>(charProps, ['underlineWidth', 'underline_width']);
  const underlineWidth = underlineColorObject && typeof underlineWidthValue === 'number' && Number.isFinite(underlineWidthValue)
    ? underlineWidthValue : undefined;
  const strikeColorValue = readField(charProps, ['strikethruColor', 'strikethru_color']);
  const strikeColorNull = readField<boolean>(charProps, ['strikethruColorNull', 'strikethru_color_null']) === true;
  const strikeColorObject = !strikeColorNull ? asObject(strikeColorValue) : undefined;
  const strikeWidthValue = readField<number>(charProps, ['strikethruWidth', 'strikethru_width']);
  const strikeWidth = strikeColorObject && typeof strikeWidthValue === 'number' && Number.isFinite(strikeWidthValue)
    ? strikeWidthValue : undefined;
  return {
    text,
    bold: Boolean(readField(charProps, ['bold'])) || /bold/i.test(fontName),
    italic: Boolean(readField(charProps, ['italic'])) || /italic/i.test(fontName),
    underline: Number(readField<number>(charProps, ['underline']) ?? 0) > 0,
    ...(underlineWidth !== undefined ? {
      underlineColor: colorToHex(underlineColorObject), underlineAlpha: colorAlpha(underlineColorObject), underlineWidth
    } : {}),
    strike: Number(readField<number>(charProps, ['strikethru']) ?? 0) > 0,
    ...(strikeWidth !== undefined ? {
      strikeColor: colorToHex(strikeColorObject), strikeAlpha: colorAlpha(strikeColorObject), strikeWidth
    } : {}),
    color: colorToHex(colorObject, '#111827'),
    colorAlpha: colorAlpha(colorObject),
    ...(highlight ? { highlightColor: highlight.color, highlightAlpha: highlight.alpha } : {}),
    fontSize: typeof fontSize === 'number'
      ? Number(fontSize)
      : undefined,
    fontFamily: fontName || undefined,
    ...(capitalization ? { capitalization } : {}),
    ...(emphasisMark ? { emphasisMark } : {}),
    ...(letterSpacing !== undefined ? { letterSpacing } : {}),
    ...(fontKerning ? { fontKerning } : {}),
    ...(fontVariantLigatures ? { fontVariantLigatures } : {}),
    ...(shadow ? { shadow } : {}),
    ...(outlineWidth !== undefined ? {
      outlineColor: colorToHex(outlineColorObject), outlineAlpha: colorAlpha(outlineColorObject), outlineWidth
    } : {}),
    baselineShift: typeof readField<number>(charProps, ['baselineShift', 'baseline_shift']) === 'number'
      ? Number(readField<number>(charProps, ['baselineShift', 'baseline_shift']))
      : undefined
  };
}
