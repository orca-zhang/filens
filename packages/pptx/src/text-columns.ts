import type { TextFrame } from '@filens/core/presentation-support';

export function canFlowTextColumns(frame: TextFrame): boolean {
  // Fixed-height CSS columns cannot apply vertical anchoring to their contents.
  return frame.verticalAlign === 'top' && (frame.direction ?? 'horizontal') === 'horizontal' &&
    !frame.anchorCenter && !frame.fromWordArt;
}
