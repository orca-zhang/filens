import type { SlideTransformTiming } from '@filens/core/presentation-support';

const acceleration = 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)';
const deceleration = 'cubic-bezier(0.3333333333, 0.6666666667, 0.6666666667, 1)';
type Pace = Pick<SlideTransformTiming, 'acceleration' | 'deceleration'>;

function pace(timing: Pace) {
  const total = Math.max(1, timing.acceleration + timing.deceleration);
  const start = timing.acceleration / total;
  const stop = Math.max(start, 1 - timing.deceleration / total);
  return { start, stop, rate: 1 / (1 - (start + 1 - stop) / 2) };
}

export function easedProgress(timing: Pace, position: number): number {
  const { start, stop, rate } = pace(timing);
  if (position < start) return rate * position ** 2 / (2 * start);
  if (position > stop) return 1 - rate * (1 - position) ** 2 / (2 * (1 - stop));
  return rate * (position - start / 2);
}

export function timeAtProgress(timing: Pace, progress: number): number {
  const { start, stop, rate } = pace(timing);
  if (progress <= 0 || progress >= 1) return Math.min(1, Math.max(0, progress));
  if (progress < rate * start / 2) return Math.sqrt(2 * start * progress / rate);
  if (progress > 1 - rate * (1 - stop) / 2) return 1 - Math.sqrt(2 * (1 - stop) * (1 - progress) / rate);
  return progress / rate + start / 2;
}

export function timedKeyframes(timing: SlideTransformTiming, values: (progress: number) => Keyframe): Keyframe[] {
  const { start, stop, rate } = pace(timing);
  const frame = (offset: number, progress: number, easing = 'linear'): Keyframe => ({ ...values(progress), offset, easing });
  const frames = [frame(0, 0, start > 0 ? acceleration : stop === 0 ? deceleration : 'linear')];
  if (start > 0 && start < 1) frames.push(frame(start, rate * start / 2, stop === start ? deceleration : 'linear'));
  if (stop > start && stop < 1) frames.push(frame(stop, 1 - rate * (1 - stop) / 2, deceleration));
  frames.push(frame(1, 1));
  return frames;
}

export function numericTimedKeyframes(
  timing: SlideTransformTiming, keys: { offset: number; value: number }[], discrete: boolean, property: string
): Keyframe[] {
  const { start, stop, rate } = pace(timing);
  const slope = (time: number) => time < start ? rate * time / start : time > stop ? rate * (1 - time) / (1 - stop) : rate;
  const frames: Keyframe[] = [];
  const frame = (offset: number, value: number, easing = 'linear') => ({ offset, easing, [property]: value });
  for (let index = 0; index < keys.length - 1; index++) {
    const left = keys[index], right = keys[index + 1];
    const begin = timeAtProgress(timing, left.offset), end = timeAtProgress(timing, right.offset);
    if (discrete || begin >= end) {
      frames.push(frame(begin, left.value, discrete ? 'steps(1, end)' : 'linear'));
      continue;
    }
    const points = [begin, ...new Set([start, stop].filter(point => begin < point && point < end)), end];
    for (let part = 0; part < points.length - 1; part++) {
      const from = points[part], to = points[part + 1];
      const progress = part ? easedProgress(timing, from) : left.offset;
      const mix = (progress - left.offset) / (right.offset - left.offset);
      const span = easedProgress(timing, to) - progress;
      // Each span is linear or quadratic, so its endpoint slopes give the exact Bézier curve.
      const factor = span > 0 ? (to - from) / (3 * span) : 0;
      const easing = from >= start && to <= stop || !factor ? 'linear'
        : `cubic-bezier(0.3333333333, ${slope(from) * factor}, 0.6666666667, ${1 - slope(to) * factor})`;
      frames.push(frame(from, left.value * (1 - mix) + right.value * mix, easing));
    }
  }
  const last = keys[keys.length - 1];
  frames.push(frame(timeAtProgress(timing, last.offset), last.value));
  return frames;
}
