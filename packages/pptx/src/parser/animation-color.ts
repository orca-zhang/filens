import { applyLinearTint, applyLumMod, applyLumOff, applyShade, clamp, hexToRgb, hslToRgb, rgbToHex, rgbToHsl } from '@filens/core/presentation-support';
import type { SlideColorAnimation } from '@filens/core/presentation-support';
import { childElements, children, type XmlElement } from './xml';

type ColorValue = NonNullable<SlideColorAnimation['to']>;
type ColorSettings = Omit<SlideColorAnimation, 'hold' | 'autoReverse' | 'acceleration' | 'deceleration' | 'background'>;
export type ResolveAnimationColor = (color: XmlElement, schemeBase: boolean) => ColorValue | undefined;

const drawingNamespaces = [
  'http://schemas.openxmlformats.org/drawingml/2006/main', 'http://purl.oclc.org/ooxml/drawingml/main'
];

function number(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  return typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) && Number.isFinite(Number(value))
    ? Number(value) : undefined;
}

function fraction(value: unknown): number | undefined {
  if (typeof value === 'string' && value.endsWith('%')) {
    const percent = number(value.slice(0, -1));
    return percent === undefined ? undefined : percent / 100;
  }
  const amount = number(value);
  return amount === undefined ? undefined : amount / 100_000;
}

export function applyColorTransform(base: ColorValue, name: string, value: unknown): ColorValue {
  const amount = fraction(value);
  if (amount === undefined) return base;
  const { color, alpha } = base;
  switch (name) {
    case 'tint': return { ...base, color: applyLinearTint(color, amount) };
    case 'shade': return { ...base, color: applyShade(color, amount) };
    case 'lumMod': return { ...base, color: applyLumMod(color, amount) };
    case 'lumOff': return { ...base, color: applyLumOff(color, amount) };
    case 'alpha': return { color, alpha: clamp(amount, 0, 1) };
    case 'alphaMod': return { color, alpha: clamp((alpha ?? 1) * amount, 0, 1) };
    case 'alphaOff': return { color, alpha: clamp((alpha ?? 1) + amount, 0, 1) };
    case 'satMod': case 'satOff': case 'hueMod': case 'hueOff': {
      const [r, g, b] = hexToRgb(color);
      let [h, s, l] = rgbToHsl(r / 255, g / 255, b / 255);
      if (name === 'satMod') s *= amount;
      else if (name === 'satOff') s += amount;
      else if (name === 'hueMod') h *= amount;
      else h += (number(value) ?? 0) / 21_600_000;
      const [red, green, blue] = hslToRgb(h, clamp(s, 0, 1), l);
      return { ...base, color: rgbToHex([red * 255, green * 255, blue * 255]) };
    }
    default: return base;
  }
}

export function animationColorModifiers(base: ColorValue, node: XmlElement, schemeBase: boolean): ColorValue {
  if (schemeBase && node.name === 'schemeClr') return base;
  return childElements(node).reduce((color, modifier) => modifier.namespace === node.namespace
    ? applyColorTransform(color, modifier.name, modifier.attributes.val) : color, base);
}

function first(node: XmlElement, name: string): XmlElement | undefined {
  return children(node, name)[0];
}

function propertyNames(node: XmlElement): string[] {
  const behavior = first(node, 'cBhvr');
  const list = behavior && first(behavior, 'attrNameLst');
  return list ? children(list, 'attrName').flatMap(name => {
    const value = name.entries[0]?.['#text'];
    return typeof value === 'string' ? [value] : [];
  }) : [];
}

export function isAnimationColor(node: XmlElement): boolean {
  return node.name === 'animClr' || (node.name === 'set' && ['fill.type', 'fill.on', 'stroke.on'].includes(propertyNames(node)[0]));
}

function partFor(name: string): ColorSettings['part'] | undefined {
  switch (name.toLowerCase()) {
    case 'fillcolor': case 'fill.color': return 'fill';
    case 'stroke.color': return 'line';
    case 'style.color': return 'text';
    default: return undefined;
  }
}

function offset(node: XmlElement | undefined): ColorSettings['by'] {
  const value = node && childElements(node).find(child => child.namespace === node.namespace);
  if (!value || (value.name !== 'rgb' && value.name !== 'hsl')) return undefined;
  const { r, g, b, h, s, l } = value.attributes;
  const channels = value.name === 'rgb' ? [fraction(r), fraction(g), fraction(b)]
    : [(number(h) ?? 0) / 21_600_000, fraction(s), fraction(l)];
  return { space: value.name, channels: [channels[0] ?? 0, channels[1] ?? 0, channels[2] ?? 0] };
}

export function readAnimationColor(node: XmlElement, resolve?: ResolveAnimationColor): ColorSettings | undefined {
  const names = propertyNames(node);
  if (node.name === 'set') {
    const to = first(node, 'to');
    const value = to && childElements(to)[0];
    if (!value || value.namespace !== node.namespace || (value.name !== 'strVal' && value.name !== 'boolVal')) return undefined;
    const { val } = value.attributes;
    if (names[0] === 'fill.type' && value.name === 'strVal' && val === 'solid') return { part: 'fill', solid: true };
    if (names[0] !== 'fill.on' && names[0] !== 'stroke.on') return undefined;
    if (val !== 'true' && val !== 'false' && (value.name !== 'boolVal' || (val !== '1' && val !== '0'))) return undefined;
    return { part: names[0] === 'fill.on' ? 'fill' : 'line', visible: val === 'true' || val === '1' };
  }
  const part = names.map(partFor).find(Boolean);
  if (!part) return undefined;
  const colorAt = (name: 'from' | 'to') => {
    const container = first(node, name);
    const value = container && childElements(container).find(child => drawingNamespaces.includes(child.namespace ?? ''));
    return value && resolve?.(value, name === 'to');
  };
  const from = colorAt('from'), to = colorAt('to'), by = offset(first(node, 'by'));
  if (!to && !by) return undefined;
  const { clrSpc, dir } = node.attributes;
  return { part, from, to, by, space: clrSpc === 'hsl' ? 'hsl' : 'rgb', direction: dir === 'ccw' ? 'ccw' : 'cw' };
}
