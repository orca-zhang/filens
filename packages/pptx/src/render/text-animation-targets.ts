import type { SlideItem, SlideObjectAnimation } from '@filens/core/presentation-support';

export const animationParagraphs = ':scope > .pptxv-text-frame > .pptxv-paragraph';
export interface TimedTarget { element: HTMLElement | SVGElement; delayMs: number }
type Piece = { element: HTMLElement; start: number; end: number };

export function prepareTextAnimationTargets(root: HTMLElement, effects: SlideObjectAnimation[], items: readonly SlideItem[]) {
  const targets = new Map<SlideObjectAnimation, TimedTarget[]>();
  const restore: (() => void)[] = [];
  const byItem = new Map<number, SlideObjectAnimation[]>();
  for (const effect of effects) {
    if (!effect.text) continue;
    const index = effect.itemIndexes[0];
    const group = byItem.get(index);
    if (group) group.push(effect);
    else byItem.set(index, [effect]);
  }

  for (const [index, group] of byItem) {
    const item = items[index];
    const element = root.children[index] as HTMLElement | undefined;
    if (!element || (item?.kind !== 'shape' && item?.kind !== 'text') || !item.textFrame) continue;
    const cuts = [...new Set(group.flatMap(effect => effect.text!.ranges.flatMap(({ start, end }) => [start, end])))].sort((a, b) => a - b);
    const paragraphs = element.querySelectorAll<HTMLElement>(animationParagraphs);
    if (paragraphs.length !== item.textFrame.paragraphs.length) continue;
    const pieces: Piece[] = [];
    let offset = 0, cut = 0;
    for (const [index, { runs }] of item.textFrame.paragraphs.entries()) {
      const nodes = paragraphs[index].querySelectorAll<HTMLElement>(':scope > .pptxv-run:not(.pptxv-run--bullet)');
      for (const [index, { text }] of runs.entries()) {
        const start = offset;
        offset += text.length;
        const node = nodes[index];
        if (!node || !text || nodes.length !== runs.length) continue;
        while (cut < cuts.length && cuts[cut] <= start) cut++;
        const boundaries = [start];
        while (cut < cuts.length && cuts[cut] < offset) boundaries.push(cuts[cut++]);
        if (boundaries.length === 1 || node.firstChild?.nodeType !== 3 || node.textContent !== text) {
          pieces.push({ element: node, start, end: offset });
          continue;
        }
        boundaries.push(offset);
        splitRun(node, text, boundaries, pieces, restore);
      }
      offset++;
    }
    for (const effect of group) {
      const { ranges, intervalMs } = effect.text!;
      const delays = new Map<HTMLElement, number>();
      for (const [order, { start, end }] of ranges.entries()) {
        for (let i = firstPieceAfter(pieces, start); i < pieces.length && pieces[i].start < end; i++) {
          const { element } = pieces[i];
          if (!delays.has(element)) delays.set(element, effect.delayMs + intervalMs * order);
        }
      }
      targets.set(effect, Array.from(delays, ([element, delayMs]) => ({ element, delayMs })));
    }
  }
  return { root, targets, restore: () => restore.forEach(run => run()) };
}

function firstPieceAfter(pieces: Piece[], position: number): number {
  let start = 0, end = pieces.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (pieces[middle].end <= position) start = middle + 1;
    else end = middle;
  }
  return start;
}

function splitRun(node: HTMLElement, text: string, cuts: number[], pieces: Piece[], restore: (() => void)[]): void {
  const original = node.firstChild!;
  const { backgroundColor, textDecorationLine } = node.style;
  const decoration = textDecorationLine || (node.classList.contains('pptxv-run--link') ? 'underline' : '');
  const fragment = node.ownerDocument.createDocumentFragment();
  for (let index = 1; index < cuts.length; index++) {
    const start = cuts[index - 1], end = cuts[index];
    const element = node.ownerDocument.createElement('span');
    element.className = 'pptxv-animation-text';
    element.textContent = text.slice(start - cuts[0], end - cuts[0]);
    element.style.backgroundColor = backgroundColor;
    element.style.textDecorationLine = decoration;
    fragment.appendChild(element);
    pieces.push({ element, start, end });
  }
  // Paint highlights and underlines on the same elements as the animated glyphs.
  node.style.backgroundColor = '';
  if (decoration) node.style.textDecorationLine = 'none';
  node.replaceChildren(fragment);
  restore.push(() => {
    node.replaceChildren(original);
    node.style.backgroundColor = backgroundColor;
    node.style.textDecorationLine = textDecorationLine;
  });
}
