import type { ParsedCellStyle } from './types';

export function clipLinearGradient(fill: NonNullable<ParsedCellStyle['fill']>, width: number, height: number,
  left: number, top: number, visibleWidth: number, visibleHeight: number): string {
  const stops = fill.stops!;
  const angle = Number((((90 - (fill.angle ?? 0)) % 360 + 360) % 360).toFixed(3));
  const radians = angle * Math.PI / 180;
  const x = Math.sin(radians), y = -Math.cos(radians);
  const length = Math.abs(x) * width + Math.abs(y) * height;
  const start = (x * (left + (x < 0 ? visibleWidth - width : 0))
    + y * (top + (y < 0 ? visibleHeight - height : 0))) / length;
  const span = (Math.abs(x) * visibleWidth + Math.abs(y) * visibleHeight) / length;
  const end = start + span;
  // Clip to the fragment before assigning CSS stops. Huge stop offsets can saturate too.
  const colorAt = (position: number, ending: boolean) => {
    const index = stops.findIndex(stop => ending ? stop.position >= position : stop.position > position);
    if (index === -1) return stops[stops.length - 1].color;
    const next = stops[index];
    if (index === 0 || next.position === position) return next.color;
    const previous = stops[index - 1];
    const weight = (next.position - position) / (next.position - previous.position) * 100;
    return `color-mix(in srgb, ${previous.color} ${weight.toFixed(6)}%, ${next.color})`;
  };
  const inside = stops.filter(stop => stop.position > start && stop.position < end)
    .map(stop => `${stop.color} ${(stop.position - start) / span * 100}%`);
  return `linear-gradient(${angle}deg in srgb, ${[colorAt(start, false), ...inside, colorAt(end, true)].join(', ')})`;
}
