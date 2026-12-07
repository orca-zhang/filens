import type { SlideMotionPath } from '@filens/core/presentation-support';

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

export function readMotionPath(value: unknown): SlideMotionPath['commands'] | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const tokens = value.trim().split(/[\t\r\n ,]+/);
  const commands: SlideMotionPath['commands'] = [];
  let x = 0, y = 0, startX = 0, startY = 0;
  let command = '';
  for (let index = 0; index < tokens.length;) {
    if (/^[a-z]$/i.test(tokens[index])) command = tokens[index++];
    const type = command.toUpperCase();
    if (type === 'E') break;
    if (!commands.length && type !== 'M') return undefined;
    if (type === 'Z') {
      commands.push({ type });
      x = startX;
      y = startY;
      command = '';
      continue;
    }
    if (type !== 'M' && type !== 'L' && type !== 'C') return undefined;
    const arity = type === 'C' ? 6 : 2;
    const coordinates = tokens.slice(index, index + arity);
    if (coordinates.length !== arity || !coordinates.every(token => decimal.test(token))) return undefined;
    const relative = command !== type;
    const values = coordinates.map(Number);
    if (relative) {
      for (let axis = 0; axis < arity; axis += 2) {
        values[axis] += x;
        values[axis + 1] += y;
      }
    }
    if (!values.every(Number.isFinite)) return undefined;
    index += arity;
    x = values[arity - 2];
    y = values[arity - 1];
    if (type === 'M') {
      startX = x;
      startY = y;
      command = relative ? 'l' : 'L';
    }
    commands.push(type === 'C'
      ? { type, x1: values[0], y1: values[1], x2: values[2], y2: values[3], x, y }
      : { type, x, y });
  }
  return commands.some(command => command.type === 'L' || command.type === 'C') ? commands : undefined;
}
