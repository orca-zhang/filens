import type { SlideAnimationRepeat } from '@filens/core/presentation-support';

export function repeatedDuration(duration: number, repeat: SlideAnimationRepeat): number {
  if (!duration) return 0;
  const count = repeat.repeatCount ?? (repeat.repeatDurationMs === undefined ? 1 : Infinity);
  return Math.min(duration * count * (repeat.autoReverse ? 2 : 1), repeat.repeatDurationMs ?? Infinity);
}
