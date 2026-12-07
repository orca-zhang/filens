import { clamp, hexToRgb, hslToRgb, rgbToHsl } from '@filens/core/presentation-support';
import type { FillStyle, SlideColorAnimation, SlideItem, SlideObjectAnimation } from '@filens/core/presentation-support';
import { comparePlayback, effectPlayback, effectProgress, type createAnimationBatch, type EffectPlayback } from './animation-playback';
import { easedProgress } from './animation-timing';

type Element = HTMLElement | SVGElement;
type Rgba = [number, number, number, number];
type PaintProperty = 'fill' | 'stroke' | 'color' | 'backgroundColor' | 'borderColor';
type Paint = { rgba: Rgba; visible: boolean; solid: boolean; changed: boolean };
type Target = { element: Element; effect: SlideObjectAnimation; delayMs: number };
type Slot = { paint: Paint; write(paint: Paint): void; restore(): void };
type Plan = { slot: Slot; color: SlideColorAnimation; playback: EffectPlayback; from: Rgba; to: Rgba };

const unit = (value: number) => clamp(value, 0, 1);
const turn = (value: number) => ((value % 1) + 1) % 1;

function rgba(value: string, alpha = 1): Rgba {
  if (value.startsWith('#')) {
    const [r, g, b] = hexToRgb(value);
    return [r / 255, g / 255, b / 255, alpha];
  }
  const channels = /^rgba?\((.+)\)$/.exec(value)?.[1].match(/[\d.]+/g)?.map(Number);
  return channels && channels.length >= 3 ? [channels[0] / 255, channels[1] / 255, channels[2] / 255, channels[3] ?? 1]
    : [0, 0, 0, alpha];
}

function fallbackFill(fill: FillStyle): Rgba {
  if (fill.type === 'solid' && fill.color) return rgba(fill.color, fill.alpha);
  const stop = fill.type === 'gradient' ? fill.stops?.[0] : undefined;
  if (stop) return rgba(stop.color, stop.alpha);
  if (fill.type === 'pattern' && fill.foregroundColor) return rgba(fill.foregroundColor, fill.foregroundAlpha);
  return [0, 0, 0, fill.type === 'picture' ? 0 : 1];
}

function varied(base: Rgba, by: NonNullable<SlideColorAnimation['by']>, progress: number): Rgba {
  const [x, y, z] = by.channels;
  const [r, g, b, alpha] = base;
  if (by.space === 'rgb') return [unit(r + x * progress), unit(g + y * progress), unit(b + z * progress), alpha];
  const [h, s, l] = rgbToHsl(r, g, b);
  const [red, green, blue] = hslToRgb(h + x * progress, unit(s + y * progress), unit(l + z * progress));
  return [red, green, blue, alpha];
}

function interpolate(from: Rgba, to: Rgba, progress: number, color: SlideColorAnimation): Rgba {
  if (progress === 0) return from;
  if (progress === 1) return to;
  const mix = (a: number, b: number) => a + (b - a) * progress;
  if (color.space !== 'hsl') return [mix(from[0], to[0]), mix(from[1], to[1]), mix(from[2], to[2]), mix(from[3], to[3])];
  const [h1, s1, l1] = rgbToHsl(from[0], from[1], from[2]);
  const [h2, s2, l2] = rgbToHsl(to[0], to[1], to[2]);
  const delta = color.direction === 'ccw' ? -turn(h1 - h2) : turn(h2 - h1);
  return [...hslToRgb(h1 + delta * progress, mix(s1, s2), mix(l1, l2)), mix(from[3], to[3])];
}

function cssColor([r, g, b, alpha]: Rgba): string {
  return `rgba(${Math.round(unit(r) * 255)}, ${Math.round(unit(g) * 255)}, ${Math.round(unit(b) * 255)}, ${unit(alpha)})`;
}

function createSlot(element: Element, property: PaintProperty, model: SlideItem): Slot {
  const style = element.style;
  const original = style[property];
  const computed = getComputedStyle(element);
  const background = property === 'backgroundColor';
  const line = property === 'borderColor';
  const initial = computed[property];
  const visible = background ? model.fill.type !== 'none' : line ? computed.borderTopStyle !== 'none' : initial !== 'none';
  const color = property === 'fill' || background ? fallbackFill(model.fill) : rgba(model.line?.color ?? '#000000', model.line?.alpha);
  const paint = { rgba: /^rgba?\(|^#/.test(initial) && (!background || !computed.backgroundImage || computed.backgroundImage === 'none')
    ? rgba(initial) : color, visible, solid: false, changed: false };
  const image = background ? element.querySelector<HTMLElement>(':scope > .pptxv-fill-layer') : null;
  const visibility = image?.style.visibility ?? '';
  const backgroundImage = style.backgroundImage;
  const outline = style.outline;
  const outlineOffset = style.outlineOffset;
  let last: string | undefined;
  const restore = () => {
    style[property] = original;
    if (background) style.backgroundImage = backgroundImage;
    if (image) image.style.visibility = visibility;
    if (line) { style.outline = outline; style.outlineOffset = outlineOffset; }
    last = undefined;
  };
  return {
    paint, restore,
    write(next) {
      if (!next.changed && !next.solid && next.visible === paint.visible) {
        if (last !== undefined) restore();
        return;
      }
      const color = next.visible ? cssColor(next.rgba) : background || line ? 'transparent' : 'none';
      if (color === last) return;
      last = color;
      style[property] = color;
      if (background) {
        style.backgroundImage = 'none';
        if (image) image.style.visibility = 'hidden';
      }
      if (line && !paint.visible) {
        style.outline = next.visible ? `1px solid ${color}` : outline;
        style.outlineOffset = next.visible ? '-1px' : outlineOffset;
      }
    }
  };
}

function paintElements(item: Element, target: Element, part: SlideColorAnimation['part'], model: SlideItem): [Element, PaintProperty][] {
  if (part === 'text') {
    const runs = target.matches('.pptxv-run, .pptxv-animation-text') ? [target]
      : [...target.querySelectorAll<HTMLElement>('.pptxv-run')];
    return runs.map(run => [run, 'color']);
  }
  if (model.kind !== 'shape' && model.kind !== 'text') return [];
  const svg = item.querySelector(':scope > .pptxv-shape-svg');
  if (!svg) {
    const surface = item.querySelector<HTMLElement>(':scope > .pptxv-animation-surface:not([hidden])') ?? item;
    return [[surface, part === 'fill' ? 'backgroundColor' : 'borderColor']];
  }
  const property = part === 'fill' ? 'fill' : 'stroke';
  const elements = [...svg.querySelectorAll<SVGElement>(`[${property}]`)].filter(element => !element.closest('defs') &&
    (part === 'line' || element.localName !== 'line'));
  const painted = elements.filter(element => element.getAttribute(property) !== 'none');
  const paints: [Element, PaintProperty][] = (painted.length ? painted : elements.slice(0, 1)).map(element => [element, property]);
  if (part === 'line') {
    for (const marker of svg.querySelectorAll<SVGElement>('marker [fill], marker [stroke]')) {
      for (const paint of ['fill', 'stroke'] as const) {
        if (marker.hasAttribute(paint) && marker.getAttribute(paint) !== 'none') paints.push([marker, paint]);
      }
    }
  }
  return paints;
}

function applyPaint(paint: Paint, plan: Plan, progress: number): Paint {
  const { color, from, to } = plan;
  if (color.solid || color.visible !== undefined) return { ...paint, solid: color.solid ?? paint.solid,
    visible: color.visible ?? paint.visible };
  let rgba = interpolate(from, to, progress, color);
  if (color.by && !color.to) rgba = varied(color.from ? from : paint.rgba, color.by, progress);
  return { ...paint, rgba, changed: true };
}

function paintAt(plans: Plan[], base: Paint, time: number): Paint {
  let paint = base;
  for (const plan of plans) {
    const progress = effectProgress(plan.playback, time, plan.color.hold);
    if (progress === undefined) continue;
    paint = applyPaint(paint, plan, easedProgress(plan.color, progress));
  }
  return paint;
}

export function prepareColorTargets(root: HTMLElement, items: readonly SlideItem[], targets: Target[], textBuilds: Set<number>) {
  const slots = new Map<Element, Map<PaintProperty, Slot>>();
  const byTarget = new Map<Element, Map<SlideObjectAnimation, Slot[]>>();
  const indexes = new Map([...root.children].map((item, index) => [item, index]));
  const values = new Map<Slot, Paint>();
  for (const { element, effect } of targets) {
    const { color } = effect;
    if (!color) continue;
    const item = element.closest<HTMLElement>('.pptxv-slide > .pptxv-item');
    const index = item && indexes.get(item);
    if (!item || index === undefined || index === null) continue;
    if (color.part === 'text' && !effect.paragraphs && !effect.text && textBuilds.has(index)) continue;
    let effects = byTarget.get(element);
    if (!effects) byTarget.set(element, effects = new Map());
    effects.set(effect, paintElements(item, element, color.part, items[index]).map(([node, property]) => {
      let properties = slots.get(node);
      if (!properties) slots.set(node, properties = new Map());
      let slot = properties.get(property);
      if (!slot) {
        properties.set(property, slot = createSlot(node, property, items[index]));
        values.set(slot, slot.paint);
      }
      return slot;
    }));
  }

  function plans(targets: Target[]): Map<Slot, Plan[]> {
    const tracks = new Map<Slot, Plan[]>();
    for (const { element, effect, delayMs } of targets) {
      const color = effect.color;
      if (!color) continue;
      for (const slot of byTarget.get(element)?.get(effect) ?? []) {
        let track = tracks.get(slot);
        if (!track) tracks.set(slot, track = []);
        const playback = effectPlayback(effect, delayMs);
        const prior = paintAt(track, values.get(slot) ?? slot.paint, playback.start).rgba;
        const from = color.from ? rgba(color.from.color, color.from.alpha) : prior;
        const to = color.to ? rgba(color.to.color, color.to.alpha) : from;
        track.push({ slot, color, playback, from, to });
      }
    }
    return tracks;
  }

  return {
    root,
    clear() { for (const slot of values.keys()) values.set(slot, slot.paint); },
    finish(effects: Target[]) {
      for (const track of plans(effects).values()) {
        for (const plan of track.sort((a, b) => comparePlayback(a.playback, b.playback))) {
          const { playback, color, slot } = plan;
          if (!color.hold || effectProgress(playback, playback.end, true) !== 1) continue;
          values.set(slot, applyPaint(values.get(slot) ?? slot.paint, plan, 1));
        }
      }
    },
    paint() { for (const [slot, value] of values) slot.write(value); },
    animate(effects: Target[], batch: ReturnType<typeof createAnimationBatch>) {
      const tracks = plans(effects);
      if (!tracks.size) return;
      const end = Math.max(...[...tracks.values()].flatMap(track => track.map(plan => plan.playback.end)));
      batch.observe(end, time => {
        for (const [slot, track] of tracks) slot.write(paintAt(track, values.get(slot) ?? slot.paint, time));
      });
    },
    restore() { for (const slot of values.keys()) slot.restore(); }
  };
}
