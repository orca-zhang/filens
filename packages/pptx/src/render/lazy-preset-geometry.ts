import type { SlideItem } from '@filens/core/presentation-support';

type PresetGeometryModule = typeof import('./preset-geometry');

const DIRECT_SHAPE_TYPES = new Set(['rect', 'roundRect', 'ellipse', 'line']);

let cached: PresetGeometryModule | undefined;

export function itemsNeedPresetGeometry(items: readonly SlideItem[]): boolean {
  for (const item of items) {
    if (item.kind === 'shape' && item.geometry?.type !== 'custom' && !DIRECT_SHAPE_TYPES.has(item.shapeType)) {
      return true;
    }
    if (item.kind === 'group' && itemsNeedPresetGeometry(item.children)) {
      return true;
    }
  }
  return false;
}

export async function ensurePresetGeometry(): Promise<PresetGeometryModule> {
  return (cached ??= await import('./preset-geometry'));
}

export function getPresetGeometry(): PresetGeometryModule | undefined {
  return cached;
}
