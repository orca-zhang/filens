import type { SlideItem, SlideObjectAnimation, SlideScale, SlideTransformTiming } from '@filens/core/presentation-support';
import { comparePlayback, effectPlayback, effectProgress, type createAnimationBatch, type EffectPlayback } from './animation-playback';
import { registerAnimationProperty } from './animation-property';
import { easedProgress, timedKeyframes } from './animation-timing';

const axes = ['x', 'y'] as const;
type Component = 'rotation' | (typeof axes)[number];
type Point = { x: number; y: number };
type Target = Partial<Record<Component, TransformSlot>>;
type TransformSpec = { pivot?: Point; group?: SlideScale['group']; components: Set<Component> };

interface TransformSlot {
  element: HTMLElement;
  property: string;
  component: Component;
  registered: boolean;
}

interface TransformRequest {
  slot: TransformSlot;
  timing: SlideTransformTiming;
  from?: number;
  to?: number;
  by?: number;
  playback: EffectPlayback;
}

interface TransformPlan extends TransformRequest {
  from: number;
  to: number;
  additive: boolean;
}

const identity = (component: Component) => component === 'rotation' ? 0 : 1;
const combine = (component: Component, value: number, change: number) => component === 'rotation' ? value + change : value * change;

function propertyValue(component: Component, value: number): string {
  if (component === 'rotation') return `${value}deg`;
  return `${component === 'x' ? 'scaleX' : 'scaleY'}(${value})`;
}

function registerTransform(document: Document, name: string, component: Component): boolean {
  return registerAnimationProperty(document, name, component === 'rotation' ? '<angle>' : '<transform-list>',
    propertyValue(component, identity(component)));
}

function around(transform: string, x: number, y: number): string {
  return x || y ? `translate(${x}px, ${y}px) ${transform} translate(${-x}px, ${-y}px)` : transform;
}

function onGroupAxes(transform: string, [a, b, c, d]: NonNullable<SlideScale['group']>['axes']): string {
  const det = a * d - b * c;
  if (!Number.isFinite(det) || det === 0 || (a === 1 && b === 0 && c === 0 && d === 1)) return transform;
  return `matrix(${a}, ${b}, ${c}, ${d}, 0, 0) ${transform} matrix(${d / det}, ${-b / det}, ${-c / det}, ${a / det}, 0, 0)`;
}

export function prepareTransformTargets(root: HTMLElement, items: readonly SlideItem[], effects: SlideObjectAnimation[]) {
  const byItem = new Map<number, Map<string, TransformSpec>>();
  for (const effect of effects) {
    if (!effect.rotation && !effect.scale) continue;
    for (const index of effect.itemIndexes) {
      let transforms = byItem.get(index);
      if (!transforms) byItem.set(index, transforms = new Map());
      let spec = transforms.get(effect.targetId);
      if (!spec) transforms.set(effect.targetId, spec = { components: new Set() });
      if (effect.rotation) {
        spec.components.add('rotation');
        spec.pivot = effect.rotation.pivot;
      }
      if (effect.scale) {
        spec.group = effect.scale.group;
        for (const axis of axes) {
          if (effect.scale.to?.[axis] !== undefined || effect.scale.by?.[axis] !== undefined) spec.components.add(axis);
        }
      }
    }
  }

  const byElement = new Map<Element, Map<string, Target>>();
  const slots: TransformSlot[] = [];
  const restore: (() => void)[] = [];
  for (const [index, transforms] of byItem) {
    const element = root.children[index] as HTMLElement | undefined;
    const item = items[index];
    if (!element || !item) continue;
    const ids = new Set([...(item.sourceGroups ?? []).map(group => group.id), item.sourceDrawing?.id, ...transforms.keys()]);
    const saved = element.style.transform;
    const computed = getComputedStyle(element);
    const origin = computed.transformOrigin.split(' ').map(parseFloat);
    const localX = Number.isFinite(origin[0]) ? origin[0] : item.transform.width / 2;
    const localY = Number.isFinite(origin[1]) ? origin[1] : item.transform.height / 2;
    const originX = item.transform.x + localX, originY = item.transform.y + localY;
    const targets = new Map<string, Target>();
    const before: string[] = [];
    const after: string[] = [];
    const elementSlots: TransformSlot[] = [];
    for (const id of ids) {
      if (!id) continue;
      const spec = transforms.get(id);
      if (!spec) continue;
      const target: Target = {};
      for (const component of spec.components) {
        const property = `--pptxv-${component === 'rotation' ? 'turn' : `scale-${component}`}-${targets.size}`;
        const slot = { element, property, component, registered: registerTransform(root.ownerDocument, property, component) };
        target[component] = slot;
        elementSlots.push(slot);
      }
      targets.set(id, target);
      if (target.rotation) {
        const rotation = `rotate(var(${target.rotation.property}, 0deg))`;
        before.push(spec.pivot ? around(rotation, spec.pivot.x - originX, spec.pivot.y - originY) : rotation);
      }
      const scale = axes.flatMap(axis => {
        const slot = target[axis];
        return slot ? [`var(${slot.property}, ${propertyValue(axis, 1)})`] : [];
      }).join(' ');
      if (!scale) continue;
      if (spec.group) {
        const { center, axes } = spec.group;
        before.push(around(onGroupAxes(scale, axes), center.x - originX, center.y - originY));
      } else {
        const customOrigin = element.style.transformOrigin !== 'center center';
        after.push(customOrigin ? around(scale, element.offsetWidth / 2 - localX, element.offsetHeight / 2 - localY) : scale);
      }
    }
    // Group transforms act in slide space. An individual drawing scales in its own axes.
    element.style.transform = [...before, saved, ...after].filter(Boolean).join(' ');
    byElement.set(element, targets);
    slots.push(...elementSlots);
    restore.push(() => {
      element.style.transform = saved;
      for (const slot of elementSlots) element.style.removeProperty(slot.property);
    });
  }
  return { root, byElement, slots, values: new Map<TransformSlot, number>(), restore: () => restore.forEach(callback => callback()) };
}

export function transformRequests(
  targets: ReturnType<typeof prepareTransformTargets>, element: Element, effect: SlideObjectAnimation, delayMs: number
): TransformRequest[] {
  const timing = effect.rotation ?? effect.scale;
  const target = timing && targets.byElement.get(element)?.get(effect.targetId);
  if (!timing || !target) return [];
  const base = { timing, playback: effectPlayback(effect, delayMs) };
  if (effect.rotation && target.rotation) {
    const { from, to, by } = effect.rotation;
    return [{ ...base, slot: target.rotation, from, to, by }];
  }
  const scale = effect.scale;
  return axes.flatMap(axis => {
    const slot = target[axis];
    const to = scale?.to?.[axis], by = scale?.by?.[axis];
    return slot && (to !== undefined || by !== undefined) ? [{ ...base, slot, from: scale?.from?.[axis], to, by }] : [];
  });
}

function planTransforms(requests: TransformRequest[], values: Map<TransformSlot, number>): TransformPlan[] {
  const tracks = new Map<TransformSlot, TransformPlan[]>();
  return requests.flatMap(request => {
    const { slot, playback } = request;
    const { component } = slot;
    let track = tracks.get(slot);
    if (!track) tracks.set(slot, track = []);
    const additive = request.from === undefined && request.to === undefined;
    const initial = identity(component);
    const from = additive ? initial : request.from ?? valueAt(track, values.get(slot) ?? initial, playback.start);
    const to = request.to ?? combine(component, from, request.by ?? initial);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return [];
    const plan = { ...request, from, to, additive };
    track.push(plan);
    return [plan];
  });
}

function valueAt(plans: TransformPlan[], prior: number, time: number): number {
  let value = prior;
  for (const plan of plans) {
    const position = effectProgress(plan.playback, time, plan.timing.hold);
    if (position === undefined) continue;
    const progress = easedProgress(plan.timing, position);
    const next = plan.from + (plan.to - plan.from) * progress;
    value = plan.additive ? combine(plan.slot.component, value, next) : next;
  }
  return value;
}

export function finishTransforms(requests: TransformRequest[], values: Map<TransformSlot, number>): void {
  for (const plan of planTransforms(requests, values).sort((a, b) => comparePlayback(a.playback, b.playback))) {
    if (!plan.timing.hold) continue;
    const { slot } = plan;
    const { component } = slot;
    const progress = effectProgress(plan.playback, plan.playback.end, true);
    if (progress === undefined) continue;
    const final = plan.from + (plan.to - plan.from) * easedProgress(plan.timing, progress);
    const held = plan.additive ? combine(component, values.get(slot) ?? identity(component), final) : final;
    if (Number.isFinite(held)) values.set(slot, component === 'rotation' ? held % 360 : held);
  }
}

export function paintTransforms({ slots, values }: ReturnType<typeof prepareTransformTargets>): void {
  for (const slot of slots) {
    slot.element.style.setProperty(slot.property, propertyValue(slot.component, values.get(slot) ?? identity(slot.component)));
  }
}

export function animateTransforms(
  requests: TransformRequest[], values: Map<TransformSlot, number>, batch: ReturnType<typeof createAnimationBatch>
): void {
  for (const { slot, timing, from, to, playback, additive } of planTransforms(requests, values)) {
    if (!slot.registered) continue;
    const frames = timedKeyframes(timing, progress => ({ [slot.property]: propertyValue(slot.component, from + (to - from) * progress) }));
    batch.animate(slot.element, frames, playback, {
      fill: timing.hold ? 'forwards' : 'none', composite: additive ? 'add' : 'replace'
    });
  }
}
