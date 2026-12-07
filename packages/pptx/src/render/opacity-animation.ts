import type { SlideObjectAnimation, SlideOpacity } from '@filens/core/presentation-support';
import { registerAnimationProperty } from './animation-property';
import { comparePlayback, effectPlayback, effectProgress, type createAnimationBatch, type EffectPlayback } from './animation-playback';
import { easedProgress, numericTimedKeyframes } from './animation-timing';
import type { TimedTarget } from './text-animation-targets';

const emphasisProperty = '--pptxv-emphasis-opacity';
export const fadeOpacityProperty = '--pptxv-fade-opacity';
type Target = TimedTarget & { effect: SlideObjectAnimation };
type Element = Target['element'];
type Key = NonNullable<SlideOpacity['values']>[number];
type Plan = { element: Element; settings: SlideOpacity; keys: Key[]; playback: EffectPlayback };

const clamp = (value: number) => Math.max(0, Math.min(1, value));

function valueAt(keys: Key[], progress: number, discrete: boolean): number {
  const next = keys.findIndex(key => key.offset > progress);
  if (next <= 0) return clamp(keys[next === 0 ? 0 : keys.length - 1].value);
  const a = keys[next - 1], b = keys[next];
  const mix = discrete ? 0 : (progress - a.offset) / (b.offset - a.offset);
  return clamp(a.value * (1 - mix) + b.value * mix);
}

function previousValue(plans: Plan[], original: number, time: number): number {
  let value = original;
  for (const plan of plans) {
    const position = effectProgress(plan.playback, time, plan.settings.hold);
    if (position === undefined) continue;
    const progress = easedProgress(plan.settings, position);
    value = valueAt(plan.keys, progress, !!plan.settings.discrete);
  }
  return value;
}

function separateTextSurface(surface: HTMLElement, drawing: HTMLElement): () => void {
  const style = drawing.style;
  const { backgroundColor, backgroundImage, borderColor, isolation } = style;
  const bounds = getComputedStyle(drawing);
  const insets = [bounds.borderTopWidth, bounds.borderRightWidth, bounds.borderBottomWidth, bounds.borderLeftWidth];
  Object.assign(surface.style, {
    backgroundColor, backgroundImage, backgroundPosition: style.backgroundPosition,
    backgroundRepeat: style.backgroundRepeat, backgroundSize: style.backgroundSize, border: style.border,
    position: 'absolute', inset: insets.map(width => `${-(parseFloat(width) || 0)}px`).join(' '),
    pointerEvents: 'none', zIndex: '-1'
  });
  const picture = drawing.querySelector(':scope > .pptxv-fill-layer');
  const next = picture?.nextSibling ?? null;
  if (picture) surface.appendChild(picture);
  Object.assign(style, { backgroundColor: 'transparent', backgroundImage: 'none', borderColor: 'transparent', isolation: 'isolate' });
  surface.hidden = false;
  return () => {
    surface.hidden = true;
    surface.removeAttribute('style');
    Object.assign(style, { backgroundColor, backgroundImage, borderColor, isolation });
    if (picture) drawing.insertBefore(picture, next);
  };
}

export function prepareOpacityTargets(root: HTMLElement, targets: Target[]) {
  const slots = new Map<Element, { original: string; base: number; value: number }>();
  const restoreSurfaces: (() => void)[] = [];
  const opacityTargets = targets.filter(({ effect }) => effect.opacity);
  const composed = opacityTargets.length > 0 &&
    registerAnimationProperty(root.ownerDocument, emphasisProperty, '<number>', '1') &&
    registerAnimationProperty(root.ownerDocument, fadeOpacityProperty, '<number>', '1');
  for (const { element } of opacityTargets) {
    if (slots.has(element)) continue;
    if (element instanceof HTMLElement && element.classList.contains('pptxv-animation-surface') && element.parentElement) {
      restoreSurfaces.push(separateTextSurface(element, element.parentElement));
    }
    const original = element.style.opacity;
    const computed = parseFloat(getComputedStyle(element).opacity);
    const base = Number.isFinite(computed) ? computed : 1;
    slots.set(element, { original, base, value: base });
    if (composed) element.style.opacity = `calc(clamp(0, var(${emphasisProperty}), 1) * var(${fadeOpacityProperty}))`;
  }
  const property = composed ? emphasisProperty : 'opacity';

  function plans(effects: Target[]): Plan[] {
    if (!slots.size) return [];
    const tracks = new Map<Element, Plan[]>();
    return effects.flatMap(({ element, effect, delayMs }) => {
      const settings = effect.opacity;
      const slot = slots.get(element);
      if (!settings || !slot) return [];
      const playback = effectPlayback(effect, delayMs);
      let track = tracks.get(element);
      if (!track) tracks.set(element, track = []);
      const keys = [...(settings.values ?? [])];
      if (keys.length) {
        const first = keys[0], last = keys[keys.length - 1];
        if (first.offset > 0) keys.unshift({ offset: 0, value: first.value });
        if (last.offset < 1) keys.push({ offset: 1, value: last.value });
      } else {
        const previous = previousValue(track, slot.value, playback.start);
        const from = settings.from ?? previous;
        const to = settings.to ?? (settings.by === undefined ? previous : from + settings.by);
        if (!Number.isFinite(to)) return [];
        keys.push({ offset: 0, value: from }, { offset: 1, value: to });
      }
      const plan = { element, settings, keys, playback };
      track.push(plan);
      return [plan];
    });
  }

  return {
    root,
    composesFade: (element: Element) => composed && slots.has(element),
    clear: () => { for (const slot of slots.values()) slot.value = slot.base; },
    finish(effects: Target[]) {
      for (const { element, settings, keys, playback } of plans(effects).sort((a, b) => comparePlayback(a.playback, b.playback))) {
        if (!settings.hold) continue;
        const progress = effectProgress(playback, playback.end, true);
        if (progress !== undefined) slots.get(element)!.value = valueAt(keys, easedProgress(settings, progress), !!settings.discrete);
      }
    },
    paint: () => { for (const [element, slot] of slots) element.style.setProperty(property, String(slot.value)); },
    animate(effects: Target[], batch: ReturnType<typeof createAnimationBatch>) {
      for (const { element, settings, keys, playback } of plans(effects)) {
        batch.animate(element, numericTimedKeyframes(settings, keys, !!settings.discrete, property), playback,
          { fill: settings.hold ? 'forwards' : 'none' });
      }
    },
    restore: () => {
      for (const [element, slot] of slots) {
        element.style.opacity = slot.original;
        if (composed) element.style.removeProperty(emphasisProperty);
      }
      for (const restore of restoreSurfaces) restore();
    }
  };
}
