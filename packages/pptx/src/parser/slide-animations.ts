import type {
  ChartItem, SlideAnimationMediaAction, SlideAnimationRepeat, SlideAnimationSound, SlideAnimationStep, SlideChartAnimationTarget, SlideItem, SlideObjectAnimation,
  SlideMotionPath, SlideOpacity, SlideScale, SlideTransformTiming, TextFrame
} from '@filens/core/presentation-support';
import { repeatedDuration } from '../animation-duration';
import { isAnimationColor, readAnimationColor, type ResolveAnimationColor } from './animation-color';
import { readMotionPath } from './motion-path';
import { embeddedSound, type ResolveSound } from './slide-sound';
import { childElements, children, presentationRoot, type OrderedXmlNode, type XmlElement } from './xml';

const first = (node: XmlElement, name: string) => children(node, name)[0] as XmlElement | undefined;
const members = (node: XmlElement, list: string) => {
  const container = first(node, list);
  return container ? childElements(container).filter(child => child.namespace === node.namespace) : [];
};
const time = (value: unknown) => typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))
  ? Number(value) : undefined;
const drawingNamespaces = ['http://schemas.openxmlformats.org/drawingml/2006/main', 'http://purl.oclc.org/ooxml/drawingml/main'];
export type AnimationGroup = NonNullable<SlideScale['group']>;
type Point = { x: number; y: number };
type Target = { itemIndexes: number[]; frame?: TextFrame; chart?: ChartItem; group?: AnimationGroup; slideCenter?: Point };
type TextEffect = NonNullable<SlideObjectAnimation['text']>;
type TextRange = TextEffect['ranges'][number];
type AnimationResources = { sound?: ResolveSound; color?: ResolveAnimationColor };
type Iteration = {
  unit: NonNullable<TextEffect['unit']>;
  backwards: boolean;
  intervalMs?: number;
  fraction?: number;
  durationMs?: number;
};

export function readSlideAnimations(
  xml: OrderedXmlNode | null, items: SlideItem[], size: { width: number; height: number },
  groups?: ReadonlyMap<string, AnimationGroup>, resources: AnimationResources = {}
): SlideAnimationStep[] {
  const slide = presentationRoot(xml, 'sld') ?? presentationRoot(xml, 'sldLayout') ?? presentationRoot(xml, 'sldMaster');
  const timing = slide && first(slide, 'timing');
  if (!timing) return [];
  const sequences = timingSequences(members(timing, 'tnLst'));
  if (!sequences.length) return [];

  const targets = new Map<string, Target>();
  items.forEach((item, index) => {
    const drawing = item.sourceDrawing?.id;
    const frame = item.kind === 'shape' || item.kind === 'text' ? item.textFrame : undefined;
    for (const id of new Set([drawing, ...item.sourceGroups?.map(group => group.id) ?? []])) {
      if (!id) continue;
      let target = targets.get(id);
      if (!target) {
        const group = id !== drawing ? groups?.get(id) : undefined;
        const { x, y, width, height } = item.transform;
        const center = id === drawing ? { x: x + width / 2, y: y + height / 2 } : group?.center;
        target = {
          itemIndexes: [],
          frame: id === drawing ? frame : undefined,
          chart: id === drawing && item.kind === 'chart' ? item : undefined,
          group,
          slideCenter: center && { x: center.x / size.width, y: center.y / size.height }
        };
        targets.set(id, target);
      }
      target.itemIndexes.push(index);
    }
  });

  let interactive = 0;
  return sequences.flatMap(node => {
    const sequence = first(node, 'cTn')!;
    const isInteractive = sequence.attributes.nodeType === 'interactiveSeq';
    const click = isInteractive ? readTrigger(sequence, node, interactive++, targets) : undefined;
    if (isInteractive && !click) return [];
    return members(sequence, 'childTnLst').flatMap((group, groupIndex) => {
      const wrapper = first(group, 'cTn');
      if (!wrapper) return [];
      const conditions = members(wrapper, 'stCondLst');
      const startsOnOpen = !isInteractive && conditions.some(condition => condition.attributes.evt === 'onBegin' &&
        first(condition, 'tn')?.attributes.val === sequence.attributes.id);
      const triggerDelay = groupIndex === 0 ? click?.delayMs : click?.nextDelayMs;
      const delay = (triggerDelay ?? 0) + (time(conditions[0]?.attributes.delay) ?? 0);
      const sounds: SlideAnimationSound[] = [];
      const mediaActions: SlideAnimationMediaAction[] = [];
      const effects = readEffects(wrapper, delay, targets, sounds, mediaActions, resources);
      effects.sort((a, b) => a.delayMs - b.delayMs);
      sounds.sort((a, b) => a.delayMs - b.delayMs);
      mediaActions.sort((a, b) => a.delayMs - b.delayMs);
      return effects.length || sounds.length || mediaActions.length ? [{ onClick: !startsOnOpen, effects,
        ...(sounds.length && { sounds }),
        ...(mediaActions.length && { mediaActions }),
        ...(click && { trigger: click.trigger }) }] : [];
    });
  });
}

function timingSequences(nodes: XmlElement[]): XmlElement[] {
  return nodes.flatMap(node => {
    const timing = first(node, 'cTn');
    if (!timing) return [];
    if (timing.attributes.nodeType === 'mainSeq' || timing.attributes.nodeType === 'interactiveSeq') return [node];
    return timingSequences(members(timing, 'childTnLst'));
  });
}

function readTrigger(
  timing: XmlElement, sequence: XmlElement, index: number, targets: Map<string, Target>
): { trigger: NonNullable<SlideAnimationStep['trigger']>; delayMs: number; nextDelayMs: number } | undefined {
  const conditions = members(timing, 'stCondLst');
  const [start] = conditions;
  const triggerInfo = triggerTarget(start);
  const targetId = triggerInfo?.targetId;
  const target = targetId && targets.get(targetId);
  const delayMs = time(start?.attributes.delay) ?? (start?.attributes.delay === undefined ? 0 : undefined);
  if (conditions.length !== 1 || !triggerInfo || !targetId || !target || delayMs === undefined) return undefined;
  const next = members(sequence, 'nextCondLst');
  const nextDelayMs = time(next[0]?.attributes.delay) ?? (next[0]?.attributes.delay === undefined ? 0 : undefined);
  if (nextDelayMs === undefined || (members(timing, 'childTnLst').length > 1 &&
    (next.length !== 1 || triggerTarget(next[0])?.targetId !== targetId))) return undefined;
  const authored = timing.attributes.restart;
  const restart = authored === 'never' || authored === 'whenNotActive' ? authored : 'always';
  return {
    trigger: {
      sequence: index,
      targetId,
      itemIndexes: target.itemIndexes,
      restart,
      ...(triggerInfo.event === 'onMediaBookmark' ? { event: 'onMediaBookmark' as const } : {}),
      ...(triggerInfo.bookmarkName ? { bookmarkName: triggerInfo.bookmarkName } : {})
    },
    delayMs,
    nextDelayMs
  };
}

function triggerTarget(condition: XmlElement | undefined): { targetId: string; event: 'onClick' | 'onMediaBookmark'; bookmarkName?: string } | undefined {
  if (!condition) return undefined;
  const evt = condition.attributes.evt;
  if (evt !== 'onClick' && evt !== 'onMediaBookmark') return undefined;
  const target = first(condition, 'tgtEl');
  const shape = target && first(target, 'spTgt');
  if (!shape || childElements(shape).length) return undefined;
  const bookmark = target && first(target, 'bmkTgt');
  const bookmarkName = typeof bookmark?.attributes.name === 'string' && bookmark.attributes.name.trim()
    ? bookmark.attributes.name.trim()
    : typeof condition?.attributes.bmk === 'string' && condition.attributes.bmk.trim()
      ? condition.attributes.bmk.trim()
      : undefined;
  return { targetId: drawingId(shape), event: evt, ...(bookmarkName ? { bookmarkName } : {}) };
}

function drawingId(shape: XmlElement): string {
  return String(shape.attributes.spid ?? '').replace(/^0+(?=\d)/, '');
}

function readEffects(
  node: XmlElement, offset: number, targets: Map<string, Target>, sounds: SlideAnimationSound[],
  mediaActions: SlideAnimationMediaAction[], resources: AnimationResources,
  iteration?: Iteration
): SlideObjectAnimation[] {
  const nodes = members(node, 'childTnLst');
  const repeat = readRepeat(node);
  if (node.attributes.nodeType === 'interactiveSeq' || !repeat) return [];
  if (resources.sound) {
    for (const child of [...nodes, ...members(node, 'subTnLst')]) {
      if (child.name !== 'audio') continue;
      const sound = readAnimationSound(child, node, offset, resources.sound);
      if (sound) sounds.push(sound);
    }
  }
  for (const child of nodes) {
    if (child.name !== 'cmd') continue;
    const action = readMediaCommand(child, offset, targets);
    if (action) mediaActions.push(action);
  }
  const { autoReverse, repeatCount, repeatDurationMs } = repeat;
  const repeats = repeatCount !== undefined || repeatDurationMs !== undefined;
  const iterate = first(node, 'iterate');
  if (iterate) {
    if (iteration) return [];
    iteration = readIteration(iterate, time(node.attributes.dur));
    if (!iteration) return [];
  }
  if (['clickEffect', 'withEffect', 'afterEffect'].includes(String(node.attributes.nodeType))) {
    const transforms = (child: XmlElement) => ['animMotion', 'animRot', 'animScale'].includes(child.name);
    const emphasis = (child: XmlElement) => transforms(child) || opacityBehavior(child) || isAnimationColor(child);
    const allowSets = nodes.every(child => child.name === 'set' || child.name === 'audio' || emphasis(child));
    const primitives = nodes.filter(child => emphasis(child) || (!autoReverse && !repeats &&
      (child.name === 'animEffect' || (allowSets && child.name === 'set'))));
    const singleBehavior = primitives.length === 1 ? behaviorTiming(primitives[0]) : undefined;
    const grouped = repeats || (autoReverse && (nodes.length !== 1 || !singleBehavior ||
      conditionDelay(singleBehavior) !== 0 || !!singleBehavior.attributes.autoRev ||
      !!singleBehavior.attributes.repeatCount || !!singleBehavior.attributes.repeatDur));
    const effects = primitives.flatMap(child => {
      const effect = readEffect(child, offset, targets, iteration, node, !!grouped, resources.color);
      return effect ? [effect] : [];
    });
    if (!grouped || !effects.length) return effects;
    const span = nodes.reduce((end, child) => {
      const timing = behaviorTiming(child);
      if (!timing) return end;
      const delay = conditionDelay(timing), duration = time(timing.attributes.dur), settings = readRepeat(timing);
      if (delay === undefined || !settings) return end;
      const active = repeatedDuration(child.name === 'set' && duration === 1 ? 0 : duration ?? 0, settings);
      return Math.max(end, delay + active);
    }, 0);
    const timingGroup = {
      ...repeat, delayMs: offset, durationMs: time(node.attributes.dur) ?? span,
      acceleration: timingFraction(node.attributes.accel), deceleration: timingFraction(node.attributes.decel)
    };
    return effects.map(effect => ({ ...effect, timingGroup }));
  }
  if (autoReverse || repeats) return [];

  return nodes.flatMap(child => {
    const timing = first(child, 'cTn');
    if (!timing || child.name !== 'par') return [];
    const delay = conditionDelay(timing);
    return delay === undefined ? [] : readEffects(timing, offset + delay, targets, sounds, mediaActions, resources, iteration);
  });
}

function readMediaCommand(node: XmlElement, offset: number, targets: Map<string, Target>): SlideAnimationMediaAction | undefined {
  const rawCmd = typeof node.attributes.cmd === 'string' ? node.attributes.cmd.trim() : '';
  if (!rawCmd) return undefined;
  const behavior = first(node, 'cBhvr');
  const timing = behavior && first(behavior, 'cTn');
  const targetEl = behavior && first(behavior, 'tgtEl');
  const shape = targetEl && first(targetEl, 'spTgt');
  const target = shape && targets.get(drawingId(shape));
  if (!timing || !target || !target.itemIndexes.length) return undefined;
  const delay = conditionDelay(timing) ?? 0;

  let action: SlideAnimationMediaAction['action'] | undefined;
  let fromTimeMs: number | undefined;
  const playFromMatch = /^playFrom\(\s*([+-]?\d+(?:\.\d+)?)\s*\)$/i.exec(rawCmd);
  if (playFromMatch) {
    action = 'play';
    const seconds = Number(playFromMatch[1]);
    if (Number.isFinite(seconds) && seconds >= 0) fromTimeMs = Math.round(seconds * 1000);
  } else if (/^play$/i.test(rawCmd)) {
    action = 'play';
  } else if (/^pause$/i.test(rawCmd)) {
    action = 'pause';
  } else if (/^stop$/i.test(rawCmd)) {
    action = 'stop';
  } else if (/^togglePause$/i.test(rawCmd)) {
    action = 'togglePause';
  }
  if (!action) return undefined;

  const durationMs = time(timing.attributes.dur);
  const endTimeMs = action === 'play' && durationMs !== undefined ? (fromTimeMs ?? 0) + durationMs : undefined;
  return {
    itemIndex: target.itemIndexes[0],
    action,
    delayMs: offset + delay,
    ...(fromTimeMs !== undefined ? { fromTimeMs } : {}),
    ...(endTimeMs !== undefined ? { endTimeMs } : {})
  };
}

function readAnimationSound(node: XmlElement, parent: XmlElement, offset: number, resolveSound: ResolveSound): SlideAnimationSound | undefined {
  const media = first(node, 'cMediaNode');
  const timing = media && first(media, 'cTn');
  const target = media && first(media, 'tgtEl');
  if (!media || !timing || !target || enabled(media.attributes.mute) || timing.attributes.repeatCount || timing.attributes.repeatDur) return undefined;
  let delay = conditionDelay(timing);
  if (delay === undefined) {
    const conditions = members(timing, 'stCondLst');
    const start = conditions[0];
    if (conditions.length !== 1 || (start.attributes.evt !== 'begin' && start.attributes.evt !== 'onBegin') ||
      typeof parent.attributes.id !== 'string' || first(start, 'tn')?.attributes.val !== parent.attributes.id) return undefined;
    delay = start.attributes.delay === undefined ? 0 : time(start.attributes.delay);
    if (delay === undefined) return undefined;
  }
  const mediaId = embeddedSound(first(target, 'sndTgt'), resolveSound);
  if (!mediaId) return undefined;
  const durationMs = time(timing.attributes.dur);
  const volume = media.attributes.vol === undefined ? undefined : percentage(media.attributes.vol);
  return { mediaId, delayMs: offset + delay,
    ...(durationMs !== undefined && { durationMs }),
    ...(volume !== undefined && { volume: Math.min(1, Math.max(0, volume)) }) };
}

function behaviorTiming(node: XmlElement): XmlElement | undefined {
  const behavior = first(node, 'cBhvr');
  return behavior && first(behavior, 'cTn');
}

function readRepeat(node: XmlElement): SlideAnimationRepeat | null {
  const { repeatCount, repeatDur, autoRev } = node.attributes;
  const count = time(repeatCount), duration = time(repeatDur);
  if (count === 0 || duration === 0 || ((repeatCount === 'indefinite' || repeatDur === 'indefinite') &&
    count === undefined && duration === undefined)) return null;
  return {
    ...(count !== undefined && { repeatCount: count / 1000 }),
    ...(duration !== undefined && { repeatDurationMs: duration }),
    ...(enabled(autoRev) && { autoReverse: true })
  };
}

function conditionDelay(node: XmlElement): number | undefined {
  const conditions = members(node, 'stCondLst');
  if (!conditions.length) return 0;
  const values = conditions.flatMap(condition => {
    const delay = time(condition.attributes.delay);
    return condition.attributes.evt === undefined && !childElements(condition).length && delay !== undefined ? [delay] : [];
  });
  return values.length ? Math.min(...values) : undefined;
}

function opacityBehavior(node: XmlElement): boolean {
  if (node.name !== 'set' && node.name !== 'anim') return false;
  const behavior = first(node, 'cBhvr');
  return !!behavior && members(behavior, 'attrNameLst')[0]?.entries[0]?.['#text'] === 'style.opacity';
}

function readEffect(
  node: XmlElement, offset: number, targets: Map<string, Target>, iteration: Iteration | undefined, action: XmlElement, grouped: boolean,
  resolveColor?: ResolveAnimationColor
): SlideObjectAnimation | undefined {
  const behavior = first(node, 'cBhvr');
  const timing = behavior && first(behavior, 'cTn');
  const target = behavior && first(behavior, 'tgtEl');
  const shape = target && first(target, 'spTgt');
  if (!behavior || !timing || !shape) return undefined;
  const targetId = drawingId(shape);
  const drawing = targets.get(targetId);
  const delay = conditionDelay(timing);
  const duration = time(timing.attributes.dur);
  const isOpacity = opacityBehavior(node);
  const isColor = isAnimationColor(node);
  const indefiniteSet = (isOpacity || isColor) && node.name === 'set' && duration === undefined;
  const repeat = readRepeat(timing);
  if (!drawing || !repeat || delay === undefined || (duration === undefined && !indefiniteSet)) return undefined;
  const repeated = repeat.repeatCount !== undefined || repeat.repeatDurationMs !== undefined;
  const durationMs = duration ?? 0;
  const timingFields = repeated ? { repeat } : {};
  const { itemIndexes, frame } = drawing;
  if (node.name === 'animRot' || node.name === 'animScale') {
    if (iteration || childElements(shape).length || (itemIndexes.length > 1 && !drawing.group)) return undefined;
    const base = { targetId, itemIndexes, enter: true, delayMs: offset + delay, durationMs, ...timingFields };
    const settings = transformTiming(timing, action, grouped);
    if (node.name === 'animScale') {
      const from = factors(first(node, 'from')), to = factors(first(node, 'to')), by = factors(first(node, 'by'));
      if (!to && !by) return undefined;
      return { ...base, effect: 'scale', scale: { from, to, by, ...settings, group: drawing.group } };
    }
    const from = angle(node.attributes.from), to = angle(node.attributes.to), by = angle(node.attributes.by);
    if (to === undefined && by === undefined) return undefined;
    return {
      ...base, effect: 'rotate', rotation: { from, to, by, ...settings, ...(drawing.group && { pivot: drawing.group.center }) }
    };
  }
  if (node.name === 'animMotion') {
    if (iteration || childElements(shape).length) return undefined;
    const commands = readMotionCommands(node, behavior, drawing);
    if (!commands) return undefined;
    return {
      targetId, itemIndexes, effect: 'motion', enter: true, delayMs: offset + delay, durationMs, ...timingFields,
      motion: { commands, ...transformTiming(timing, action, grouped) }
    };
  }
  let paragraphs: SlideObjectAnimation['paragraphs'];
  let characters: TextRange | undefined;
  let chart: SlideChartAnimationTarget | undefined;
  let background = false;
  const subtargets = childElements(shape);
  if (subtargets.length) {
    const [text] = subtargets;
    if (subtargets.length !== 1 || text.namespace !== shape.namespace || itemIndexes.length !== 1) return undefined;
    if ((isOpacity || isColor) && text.name === 'bg' && !childElements(text).length) {
      background = true;
    } else if (text.name === 'graphicEl' && drawing.chart) {
      const target = children(text, 'chart', drawingNamespaces)[0];
      chart = target && readChartTarget(drawing.chart, target);
      if (!chart) return undefined;
    } else if (text.name === 'txEl' && frame?.paragraphs.length) {
      const ranges = childElements(text);
      if (!ranges.length) {
        paragraphs = { start: 0, end: frame.paragraphs.length - 1 };
      } else {
        const [range] = ranges;
        if (ranges.length !== 1 || range.namespace !== text.namespace) return undefined;
        const start = time(range.attributes.st), end = time(range.attributes.end);
        if (start === undefined || end === undefined || end < start) return undefined;
        if (range.name === 'pRg' && end < frame.paragraphs.length) paragraphs = { start, end };
        else if (range.name === 'charRg') characters = { start, end: end + 1 };
        else return undefined;
      }
    } else return undefined;
  }
  let text: TextEffect | undefined;
  if (iteration || characters) {
    if (!frame || chart || itemIndexes.length !== 1) return undefined;
    text = readTextEffect(frame, paragraphs, characters, iteration, durationMs);
    if (!text) return undefined;
  }
  const base = {
    targetId, itemIndexes, delayMs: offset + delay,
    ...(paragraphs ? { paragraphs } : {}), ...(chart ? { chart } : {}), ...(text ? { text } : {})
  };
  if (isOpacity) {
    if (chart || (background && text)) return undefined;
    const values = readOpacity(node);
    if (!values) return undefined;
    const settings = transformTiming(timing, action, grouped);
    const hold = indefiniteSet ? action.attributes.fill !== 'remove' : settings.hold;
    return { ...base, effect: 'opacity', enter: true, durationMs, ...timingFields,
      opacity: { ...values, ...settings, hold, ...(background && { background }) } };
  }
  if (isColor) {
    const color = readAnimationColor(node, resolveColor);
    if (!color || chart || ((paragraphs || text) && color.part !== 'text') || (background && color.part === 'text')) return undefined;
    const settings = transformTiming(timing, action, grouped);
    const hold = indefiniteSet ? action.attributes.fill !== 'remove' : settings.hold;
    return { ...base, effect: 'color', enter: true, durationMs, ...timingFields,
      color: { ...color, ...settings, hold, ...(background && { background }) } };
  }
  if (repeated || repeat.autoReverse) return undefined;
  if (node.name === 'set') {
    const attribute = members(behavior!, 'attrNameLst')[0];
    const to = first(node, 'to');
    const value = to && first(to, 'strVal')?.attributes.val;
    if (attribute?.entries[0]?.['#text'] === 'style.visibility' && (value === 'visible' || value === 'hidden')) {
      return { ...base, effect: 'appear', enter: value === 'visible', durationMs: 0 };
    }
  } else {
    const { transition, filter } = node.attributes;
    if (transition !== 'in' && transition !== 'out') return undefined;
    const enter = transition === 'in';
    if (filter === 'fade') return { ...base, effect: 'fade', enter, durationMs };
    const wipe = typeof filter === 'string' && /^wipe\((up|down|left|right)\)$/.exec(filter);
    if (wipe && !chart && itemIndexes.length === 1) {
      return { ...base, effect: 'wipe', enter, direction: wipe[1] as SlideObjectAnimation['direction'], durationMs };
    }
  }
}

const decimal = /^[+-]?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$/;

function numericValue(value: unknown): number | undefined {
  return typeof value === 'string' && decimal.test(value) && Number.isFinite(Number(value)) ? Number(value) : undefined;
}

function opacityValue(container: XmlElement | undefined): number | undefined {
  if (!container) return undefined;
  const value = childElements(container)[0];
  if (!value || value.namespace !== container.namespace || !['fltVal', 'intVal', 'strVal'].includes(value.name)) return undefined;
  return numericValue(value.attributes.val);
}

function readOpacity(node: XmlElement): Pick<SlideOpacity, 'from' | 'to' | 'by' | 'values' | 'discrete'> | undefined {
  if (node.name === 'set') {
    const value = opacityValue(first(node, 'to'));
    return value === undefined ? undefined : { from: value, to: value };
  }
  const { valueType, calcmode } = node.attributes;
  if ((valueType !== undefined && valueType !== 'num') || (calcmode !== undefined && calcmode !== 'lin' && calcmode !== 'discrete')) return undefined;
  const discrete = calcmode === 'discrete';
  const keys = members(node, 'tavLst');
  if (keys.length) {
    const values: NonNullable<SlideOpacity['values']> = [];
    for (const [index, key] of keys.entries()) {
      const { tm, fmla } = key.attributes;
      const offset = tm === undefined ? index / Math.max(1, keys.length - 1) : percentage(tm);
      const value = opacityValue(first(key, 'val'));
      if (key.name !== 'tav' || fmla || value === undefined || offset === undefined ||
        offset < (values.at(-1)?.offset ?? 0) || offset > 1) return undefined;
      values.push({ offset, value });
    }
    return { values, discrete };
  }
  const from = numericValue(node.attributes.from), to = numericValue(node.attributes.to), by = numericValue(node.attributes.by);
  return from !== undefined || to !== undefined || by !== undefined ? { from, to, by, discrete } : undefined;
}

function percentage(value: unknown): number | undefined {
  const explicitPercent = typeof value === 'string' && value.endsWith('%');
  const number = numericValue(explicitPercent ? value.slice(0, -1) : value);
  return number === undefined ? undefined : number / (explicitPercent ? 100 : 100_000);
}

function angle(value: unknown): number | undefined {
  return typeof value === 'string' && /^[+-]?\d+$/.test(value) && Number.isSafeInteger(Number(value))
    ? Number(value) / 60_000 : undefined;
}

function factors(node: XmlElement | undefined): SlideScale['by'] {
  const x = percentage(node?.attributes.x), y = percentage(node?.attributes.y);
  return x === undefined && y === undefined ? undefined : { x, y };
}

function motionPoint(node: XmlElement): Point | undefined {
  const { x, y } = factors(node) ?? {};
  return x !== undefined && y !== undefined && Math.abs(x) <= 21_474.83625 && Math.abs(y) <= 21_474.83625 ? { x, y } : undefined;
}

function rotateMotionCommands(
  commands: SlideMotionPath['commands'],
  angleDegrees: number
): SlideMotionPath['commands'] {
  const firstPoint = commands.find((c): c is Exclude<SlideMotionPath['commands'][number], { type: 'Z' }> => c.type !== 'Z');
  if (!firstPoint) return commands;
  const rad = (angleDegrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const ox = firstPoint.x;
  const oy = firstPoint.y;
  const rot = (x: number, y: number): Point => {
    const dx = x - ox;
    const dy = y - oy;
    return { x: ox + dx * cos - dy * sin, y: oy + dx * sin + dy * cos };
  };
  return commands.map((command) => {
    if (command.type === 'Z') return command;
    const end = rot(command.x, command.y);
    if (command.type === 'C') {
      const c1 = rot(command.x1, command.y1);
      const c2 = rot(command.x2, command.y2);
      return { type: 'C', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: end.x, y: end.y };
    }
    return { type: command.type, x: end.x, y: end.y };
  });
}

function readMotionCommands(node: XmlElement, behavior: XmlElement, drawing: Target): SlideMotionPath['commands'] | undefined {
  const { origin = 'parent', path, rAng } = node.attributes;
  const relativeAngle = rAng === undefined ? 0 : angle(rAng);
  if ((origin !== 'parent' && origin !== 'layout') || relativeAngle === undefined) return undefined;
  if (origin === 'parent' && drawing.itemIndexes.length > 1 && !drawing.group) return undefined;
  // PowerPoint places parent-origin paths at the slide's upper-left corner, even for grouped drawings.
  const center = origin === 'layout' ? { x: 0, y: 0 } : drawing.slideCenter;
  if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.y)) return undefined;

  let commands: SlideMotionPath['commands'] | undefined;
  if (typeof path === 'string' && path.trim()) {
    commands = readMotionPath(path);
  } else {
    const axes = members(behavior, 'attrNameLst');
    if (axes.slice(0, 2).some((axis, index) => axis.entries[0]?.['#text'] !== (index === 0 ? 'ppt_x' : 'ppt_y'))) return undefined;
    const from = first(node, 'from'), to = first(node, 'to'), by = first(node, 'by');
    const start = from ? motionPoint(from) : center;
    if (!start) return undefined;
    const delta = !to && by ? motionPoint(by) : undefined;
    const end = to ? motionPoint(to) : delta && { x: start.x + delta.x, y: start.y + delta.y };
    if (!end) return undefined;
    commands = [{ type: 'M', ...start }, { type: 'L', ...end }];
  }
  if (!commands) return undefined;
  const translated: SlideMotionPath['commands'] = origin === 'layout' ? commands : commands.map(command => {
    if (command.type === 'Z') return command;
    const x = command.x - center.x, y = command.y - center.y;
    return command.type === 'C'
      ? { type: 'C' as const, x, y, x1: command.x1 - center.x, y1: command.y1 - center.y, x2: command.x2 - center.x, y2: command.y2 - center.y }
      : { type: command.type, x, y };
  });
  return relativeAngle !== 0 ? rotateMotionCommands(translated, relativeAngle) : translated;
}

function transformTiming(timing: XmlElement, action: XmlElement, grouped: boolean): SlideTransformTiming {
  const fill = timing.attributes.fill;
  const hold = action.attributes.fill !== 'remove' && (fill === 'hold' || fill === 'freeze');
  const inherited = grouped ? {} : action.attributes;
  const autoReverse = enabled(timing.attributes.autoRev ?? inherited.autoRev);
  return { hold, ...(autoReverse && { autoReverse }),
    acceleration: timingFraction(timing.attributes.accel ?? inherited.accel),
    deceleration: timingFraction(timing.attributes.decel ?? inherited.decel) };
}

function enabled(value: unknown): boolean {
  return value === '1' || value === 'true';
}

function timingFraction(value: unknown): number {
  const fraction = typeof value === 'string' && /^\d+(\.\d+)?%$/.test(value)
    ? Number(value.slice(0, -1)) / 100 : (time(value) ?? 0) / 100_000;
  return Math.min(1, fraction);
}

function readIteration(node: XmlElement, durationMs: number | undefined): Iteration | undefined {
  const { type, backwards } = node.attributes;
  if (type !== 'wd' && type !== 'lt') return undefined;
  const intervalMs = time(first(node, 'tmAbs')?.attributes.val);
  const value = first(node, 'tmPct')?.attributes.val;
  const fraction = typeof value === 'string' && /^\d+(\.\d+)?%$/.test(value)
    ? Number(value.slice(0, -1)) / 100 : (time(value) ?? NaN) / 100_000;
  if (intervalMs === undefined && !Number.isFinite(fraction)) return undefined;
  return { unit: type === 'wd' ? 'word' : 'character', backwards: backwards === '1' || backwards === 'true',
    intervalMs, fraction, durationMs };
}

let wordSegmenter: Intl.Segmenter | undefined;
let characterSegmenter: Intl.Segmenter | undefined;

function readTextEffect(
  frame: TextFrame, paragraphs: SlideObjectAnimation['paragraphs'], characters: TextRange | undefined,
  iteration: Iteration | undefined, durationMs: number
): TextEffect | undefined {
  const lines = frame.paragraphs.map(paragraph => paragraph.runs.map(run => run.text).join(''));
  const start = characters?.start ?? lines.slice(0, paragraphs?.start ?? 0).reduce((sum, line) => sum + line.length + 1, 0);
  const end = characters?.end ?? start + lines.slice(paragraphs?.start ?? 0, (paragraphs?.end ?? lines.length - 1) + 1).join('\r').length;
  const full = lines.join('\r') + '\r';
  if (end > full.length || start >= end) return undefined;
  const content = full.slice(start, end);
  if (!content.trim()) return undefined;
  const range = { start, end };
  if (!iteration) return { ranges: [range], intervalMs: 0 };
  const { unit, backwards } = iteration;
  const intervalMs = iteration.intervalMs ?? (iteration.durationMs ?? durationMs) * iteration.fraction!;
  if (!Number.isFinite(intervalMs)) return undefined;
  const ranges: TextRange[] = [];
  const fallback = { unit, ranges: [range], intervalMs };
  // shortcut: animate long selections together, until playback can schedule large ranges without per-unit DOM nodes.
  if (content.length > 32_768) return fallback;
  if (typeof Intl.Segmenter === 'function') {
    const segmenter = unit === 'word' ? (wordSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'word' }))
      : (characterSegmenter ??= new Intl.Segmenter());
    for (const { index, segment, isWordLike } of segmenter.segment(content)) {
      if (!segment.trim()) continue;
      const previous = ranges.at(-1);
      if (unit === 'word' && !isWordLike && /^\p{P}+$/u.test(segment) && previous?.end === start + index) {
        previous.end += segment.length;
      } else ranges.push({ start: start + index, end: start + index + segment.length });
      if (ranges.length > 512) return fallback;
    }
  } else {
    const pattern = unit === 'word' ? /\S+/gu : /\S\p{M}*/gu;
    for (const match of content.matchAll(pattern)) {
      ranges.push({ start: start + match.index!, end: start + match.index! + match[0].length });
      if (ranges.length > 512) return fallback;
    }
  }
  if (backwards) ranges.reverse();
  return { unit, ranges, intervalMs };
}

function readChartTarget(chart: ChartItem, target: XmlElement): SlideChartAnimationTarget | undefined {
  const { bldStep: step, seriesIdx, categoryIdx } = target.attributes;
  if (step === 'allPts' || step === 'gridLegend') return { step };
  const point = step === 'ptInCategory' || step === 'ptInSeries';
  if (!point && step !== 'series' && step !== 'category') return undefined;

  let seriesIndex: number | undefined;
  if (point || step === 'series') {
    const authored = time(seriesIdx);
    if (authored === undefined) return undefined;
    const found = chart.series.findIndex(series => series.sourceIndex === authored);
    seriesIndex = found >= 0 ? found : authored;
    if (!chart.series[seriesIndex] || (found < 0 && chart.series[seriesIndex].sourceIndex !== undefined)) return undefined;
  }
  if (step === 'series') return { step, seriesIndex };

  const categoryIndex = time(categoryIdx);
  if (categoryIndex === undefined) return undefined;
  const matches = chart.series.some((series, index) => {
    const count = chart.chartType === 'scatter' ? Math.max(series.values.length, series.xValues?.length ?? 0) : series.values.length;
    return (seriesIndex === undefined || seriesIndex === index) && categoryIndex < count;
  });
  return matches ? { step, seriesIndex, categoryIndex } : undefined;
}
