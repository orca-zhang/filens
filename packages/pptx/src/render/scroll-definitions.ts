import type { PresetShapeDefinition } from './preset-definitions';
import { add, div, guide, mul, pin, sub } from './geometry';

export function createHorizontalScrollDefinition(): PresetShapeDefinition {
  return {
    guides: [
      guide('adj', 12500),
      guide('a', pin(0, 'adj', 25000)),
      guide('ch', div(mul('ss', 'a'), 100000)),
      guide('ch2', div(mul('ch', 1), 2)),
      guide('ch4', div(mul('ch', 1), 4)),
      guide('y3', sub(add('ch', 'ch2'), 0)),
      guide('y4', sub(add('ch', 'ch'), 0)),
      guide('y6', sub(add('b', 0), 'ch')),
      guide('y7', sub(add('b', 0), 'ch2')),
      guide('y5', sub(add('y6', 0), 'ch2')),
      guide('x3', sub(add('r', 0), 'ch')),
      guide('x4', sub(add('r', 0), 'ch2'))
    ],
    textBounds: { left: 'ch', top: 'ch', right: sub('w', 'x4'), bottom: sub('h', 'y6') },
    elements: [
      { kind: 'path', stroke: 'none', defaultJoin: 'round', commands: [
        { type: 'M', x: 'r', y: 'ch2' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 0, sweepAngle: 'cd4' },
        { type: 'L', x: 'x4', y: 'ch2' },
        { type: 'OA', rx: 'ch4', ry: 'ch4', startAngle: 0, sweepAngle: 'cd2' },
        { type: 'L', x: 'x3', y: 'ch' },
        { type: 'L', x: 'ch2', y: 'ch' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: '3cd4', sweepAngle: -5400000 },
        { type: 'L', x: 'l', y: 'y7' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 'cd2', sweepAngle: -10800000 },
        { type: 'L', x: 'ch', y: 'y6' },
        { type: 'L', x: 'x4', y: 'y6' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 'cd4', sweepAngle: -5400000 },
        { type: 'Z' },
        { type: 'M', x: 'ch2', y: 'y4' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 'cd4', sweepAngle: -5400000 },
        { type: 'OA', rx: 'ch4', ry: 'ch4', startAngle: 0, sweepAngle: -10800000 },
        { type: 'Z' }
      ] },
      { kind: 'path', stroke: 'none', fill: 'darkenLess', defaultJoin: 'round', commands: [
        { type: 'M', x: 'ch2', y: 'y4' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 'cd4', sweepAngle: -5400000 },
        { type: 'OA', rx: 'ch4', ry: 'ch4', startAngle: 0, sweepAngle: -10800000 },
        { type: 'Z' },
        { type: 'M', x: 'x4', y: 'ch' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 'cd4', sweepAngle: -16200000 },
        { type: 'OA', rx: 'ch4', ry: 'ch4', startAngle: 'cd2', sweepAngle: -10800000 },
        { type: 'Z' }
      ] },
      { kind: 'path', fill: 'none', defaultJoin: 'round', commands: [
        { type: 'M', x: 'l', y: 'y3' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 'cd2', sweepAngle: 'cd4' },
        { type: 'L', x: 'x3', y: 'ch' },
        { type: 'L', x: 'x3', y: 'ch2' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 'cd2', sweepAngle: 'cd2' },
        { type: 'L', x: 'r', y: 'y5' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 0, sweepAngle: 'cd4' },
        { type: 'L', x: 'ch', y: 'y6' },
        { type: 'L', x: 'ch', y: 'y7' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 0, sweepAngle: 'cd2' },
        { type: 'Z' },
        { type: 'M', x: 'x3', y: 'ch' },
        { type: 'L', x: 'x4', y: 'ch' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 'cd4', sweepAngle: -5400000 },
        { type: 'M', x: 'x4', y: 'ch' },
        { type: 'L', x: 'x4', y: 'ch2' },
        { type: 'OA', rx: 'ch4', ry: 'ch4', startAngle: 0, sweepAngle: 'cd2' },
        { type: 'M', x: 'ch2', y: 'y4' },
        { type: 'L', x: 'ch2', y: 'y3' },
        { type: 'OA', rx: 'ch4', ry: 'ch4', startAngle: 'cd2', sweepAngle: 'cd2' },
        { type: 'OA', rx: 'ch2', ry: 'ch2', startAngle: 0, sweepAngle: 'cd2' },
        { type: 'M', x: 'ch', y: 'y3' },
        { type: 'L', x: 'ch', y: 'y6' }
      ] }
    ]
  };
}
