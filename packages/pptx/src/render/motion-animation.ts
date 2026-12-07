import type { SlideMotionPath } from '@filens/core/presentation-support';
import { timedKeyframes } from './animation-timing';
import { buildCustomShapePathData } from './dom';

function motionPathStyle(path: SlideMotionPath, width: number, height: number) {
  const svg = buildCustomShapePathData({ width: 1, height: 1, commands: path.commands }, width, height);
  return { offsetPath: `path("${svg}")`, offsetPosition: 'normal', offsetAnchor: '0 0',
    offsetRotate: '0deg', translate: '0px 0px' };
}

export function motionKeyframes(path: SlideMotionPath, width: number, height: number): Keyframe[] {
  const properties = motionPathStyle(path, width, height);
  return timedKeyframes(path, progress => ({ ...properties, offsetDistance: `${progress * 100}%` }));
}

export const originalMotionStyle = { translate: '', offsetPath: '', offsetPosition: '', offsetAnchor: '', offsetRotate: '', offsetDistance: '' };

export function motionEnd(path: SlideMotionPath, width: number, height: number, progress: number): typeof originalMotionStyle {
  if (progress > 0 && progress < 1) return { ...motionPathStyle(path, width, height), offsetDistance: `${progress * 100}%` };
  let end = progress === 0 ? path.commands[0] : path.commands.at(-1);
  if (end?.type === 'Z') {
    for (let index = path.commands.length - 2; index >= 0; index--) {
      if (path.commands[index].type === 'M') {
        end = path.commands[index];
        break;
      }
    }
  }
  const translate = end && end.type !== 'Z' && (end.x || end.y) ? `${end.x * width}px ${end.y * height}px` : '';
  return { ...originalMotionStyle, translate };
}
