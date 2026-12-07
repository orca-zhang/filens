import type { SlideAnimationRepeat, SlideAnimationTimingGroup, SlideObjectAnimation } from '@filens/core/presentation-support';
import { repeatedDuration } from '../animation-duration';
import { easedProgress, timeAtProgress } from './animation-timing';

interface Clock {
  delay: number;
  duration: number;
  iterations: number;
  end: number;
  alternate: boolean;
}

export interface EffectPlayback {
  clock: Clock;
  group?: { timing: SlideAnimationTimingGroup; clock: Clock };
  start: number;
  end: number;
}

function makeClock(delay: number, duration: number, repeat: SlideAnimationRepeat, limit = 60_000): Clock {
  const alternate = !!repeat.autoReverse;
  delay = Math.min(delay, limit);
  const available = limit - delay;
  if (repeat.repeatCount === undefined && repeat.repeatDurationMs === undefined) {
    duration = Math.min(duration, available / (alternate ? 2 : 1));
  }
  const active = Math.min(available, repeatedDuration(duration, repeat));
  return { delay, duration, alternate, iterations: duration ? active / duration : alternate ? 2 : 1, end: delay + active };
}

function clockProgress(clock: Clock, time: number): number {
  if (!clock.duration) return clock.alternate ? 0 : 1;
  const atEnd = time >= clock.end;
  const position = atEnd ? clock.iterations : (time - clock.delay) / clock.duration;
  let iteration = Math.floor(position), distance = position - iteration;
  if (atEnd && distance === 0 && iteration > 0) {
    iteration--;
    distance = 1;
  }
  return clock.alternate && iteration % 2 ? 1 - distance : distance;
}

export function effectPlayback(effect: SlideObjectAnimation, delayMs: number): EffectPlayback {
  const timing = effect.motion ?? effect.rotation ?? effect.scale ?? effect.opacity;
  const repeat = effect.repeat ?? { autoReverse: timing?.autoReverse };
  const group = effect.timingGroup;
  if (!group) {
    const clock = makeClock(delayMs, effect.durationMs, repeat);
    return { clock, start: clock.delay, end: clock.end };
  }
  const clock = makeClock(delayMs - group.delayMs, effect.durationMs, repeat, Infinity);
  const parent = makeClock(group.delayMs, group.durationMs, group);
  const start = parent.delay + parent.duration * timeAtProgress(group, group.durationMs ? clock.delay / group.durationMs : 0);
  return { clock, group: { timing: group, clock: parent }, start, end: parent.end };
}

export function effectProgress(playback: EffectPlayback, time: number, hold: boolean): number | undefined {
  const { clock, group } = playback;
  if (group) {
    if (time < group.clock.delay || (time >= group.clock.end && !hold)) return undefined;
    time = easedProgress(group.timing, clockProgress(group.clock, time)) * group.timing.durationMs;
  }
  if (time < clock.delay || (time >= clock.end && !hold)) return undefined;
  return clockProgress(clock, time);
}

export function comparePlayback(a: EffectPlayback, b: EffectPlayback): number {
  return a.end - b.end || (a.group?.timing && a.group.timing === b.group?.timing ? a.clock.end - b.clock.end : 0);
}

function clockOptions(clock: Clock): KeyframeAnimationOptions {
  return { delay: clock.delay, duration: clock.duration, iterations: clock.iterations, direction: clock.alternate ? 'alternate' : 'normal' };
}

export function createAnimationBatch(root: HTMLElement) {
  const animations: Animation[] = [];
  const groups = new Map<SlideAnimationTimingGroup, { clock: Clock; driver: Animation; children: { animation: Animation; hold: boolean }[] }>();
  const observers: { driver: Animation; sample: (time: number) => void }[] = [];
  const view = root.ownerDocument.defaultView;
  let frame: number | undefined;
  const update = () => {
    for (const [timing, { clock, driver, children }] of groups) {
      const now = Number(driver.currentTime ?? 0);
      const local = now < clock.delay ? -1 : easedProgress(timing, clockProgress(clock, now)) * timing.durationMs;
      for (const { animation, hold } of children) {
        const time = now >= clock.end && !hold ? -1 : local;
        if (animation.currentTime !== time) animation.currentTime = time;
      }
    }
    for (const { driver, sample } of observers) sample(Number(driver.currentTime ?? 0));
    frame = view?.requestAnimationFrame(update);
  };
  return {
    animate(element: Element, frames: Keyframe[], playback: EffectPlayback, options: KeyframeEffectOptions) {
      const { clock, group } = playback;
      const settings = { ...clockOptions(clock), ...options };
      if (!group) {
        animations.push(element.animate(frames, settings));
        return;
      }
      let entry = groups.get(group.timing);
      if (!entry) {
        // The parent clock repeats both the effects and their relative start delays.
        const driver = root.animate([], { ...clockOptions(group.clock), fill: 'forwards' });
        animations.push(driver);
        entry = { clock: group.clock, driver, children: [] };
        groups.set(group.timing, entry);
      }
      const animation = new Animation(new KeyframeEffect(element, frames, settings), null);
      animation.currentTime = -1;
      entry.children.push({ animation, hold: options.fill === 'forwards' });
    },
    observe(duration: number, sample: (time: number) => void) {
      const driver = root.animate([], { duration, fill: 'forwards' });
      animations.push(driver);
      observers.push({ driver, sample });
    },
    play() {
      if ((groups.size || observers.length) && frame === undefined) update();
      return Promise.all(animations.map(animation => animation.finished));
    },
    cancel() {
      if (frame !== undefined) view?.cancelAnimationFrame(frame);
      for (const group of groups.values()) for (const { animation } of group.children) animation.cancel();
      for (const animation of animations) animation.cancel();
    }
  };
}
