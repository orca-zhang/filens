import type { SlideTransition } from '@filens/core/presentation-support';
import { registerAnimationProperty } from './animation-property';

const clip = { l: '0 100% 0 0', r: '0 0 0 100%', u: '0 0 100% 0', d: '100% 0 0 0' };
const wipeDirections = { l: 'left', r: 'right', u: 'top', d: 'bottom' };
const supportedEffects = new Set([
  'fade', 'push', 'wipe', 'split', 'cut', 'cover', 'pull',
  'zoom', 'circle', 'diamond', 'plus', 'newsflash', 'dissolve'
]);
const maskEdge = '--pptxv-transition-mask-edge';
// The gradient covers 98% of one wipe's travel, or 98% of each half in a split.
const maskStops = Array.from({ length: 17 }, (_, index) => {
  const fraction = index / 16;
  const alpha = fraction * fraction * (3 - 2 * fraction);
  return `rgba(0,0,0,${alpha}) calc(var(${maskEdge}) + ${98 * fraction}%)`;
}).join(', ');

export function playableSlideTransition(transition?: SlideTransition): SlideTransition | undefined {
  return [transition, transition?.fallback].find(candidate => candidate?.effect && supportedEffects.has(candidate.effect));
}

export function playSlideTransition(
  stage: HTMLElement, incoming: HTMLElement, outgoing: HTMLElement, transition: SlideTransition, onFinish: () => void
): () => void {
  const { effect, throughBlack } = transition;
  const duration = Math.min(60_000, transition.durationMs ?? (transition.speed === 'slow' ? 1000 : transition.speed === 'med' ? 750 : 500));
  const split = effect === 'split';
  const feathered = (effect === 'wipe' || split) && 'maskImage' in stage.style &&
    registerAnimationProperty(stage.ownerDocument, maskEdge, '<percentage>', '-99%');
  const splitIn = transition.direction === 'in';
  const verticalSplit = transition.orientation === 'vert';
  const revealCenter = (split && !feathered && !splitIn)
    || effect === 'circle' || effect === 'diamond' || effect === 'plus' || effect === 'newsflash'
    || (effect === 'zoom' && transition.direction !== 'out');

  const backdrop = stage.ownerDocument.createElement('div');
  backdrop.className = 'pptxv-slide-transition';
  backdrop.dataset.effect = effect;
  backdrop.inert = true;
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.appendChild(outgoing);
  stage.insertBefore(backdrop, effect === 'cover' || revealCenter ? incoming : null);
  const effects: Animation[] = [];
  const animate = (target: HTMLElement, frames: Keyframe[]) =>
    effects.push(target.animate(frames, { duration, fill: 'both' }));

  const dir = transition.direction;
  const direction = dir === 'r' || dir === 'u' || dir === 'd' ? dir : 'l';
  if (feathered) {
    const gradient = (side: string) => `linear-gradient(to ${side}, ${maskStops})`;
    backdrop.style.maskRepeat = 'no-repeat';
    if (split) {
      const first = verticalSplit ? 'left' : 'top';
      const second = verticalSplit ? 'right' : 'bottom';
      backdrop.style.maskImage = splitIn ? `${gradient(second)}, ${gradient(first)}` : `${gradient(first)}, ${gradient(second)}`;
      backdrop.style.maskSize = verticalSplit ? '50% 100%' : '100% 50%';
      backdrop.style.maskPosition = `${first}, ${second}`;
    } else {
      backdrop.style.maskImage = gradient(wipeDirections[direction]);
    }
    animate(backdrop, [{ [maskEdge]: '-99%' }, { [maskEdge]: '101%' }]);
  } else if (effect === 'wipe') {
    animate(backdrop, [{ clipPath: 'inset(0)' }, { clipPath: `inset(${clip[direction]})` }]);
  } else if (split) {
    const full = { clipPath: 'inset(0)' };
    const center = { clipPath: verticalSplit ? 'inset(0 50%)' : 'inset(50% 0)' };
    animate(splitIn ? backdrop : incoming, splitIn ? [full, center] : [center, full]);
  } else if (effect === 'push' || effect === 'cover' || effect === 'pull') {
    const width = parseFloat(stage.style.width), height = parseFloat(stage.style.height);
    const travel = effect !== 'push' && dir && /^[lr][ud]$/.test(dir) ? dir : direction;
    const x = travel.includes('r') ? width : travel.includes('l') ? -width : 0;
    const y = travel.includes('d') ? height : travel.includes('u') ? -height : 0;
    const enter = `${-x}px ${-y}px`, leave = `${x}px ${y}px`, rest = '0px 0px';
    const movingSlide = 'brightness(0.977)';
    if (effect === 'cover') {
      animate(incoming, [
        { translate: enter, filter: movingSlide },
        { translate: enter, filter: movingSlide, offset: 0.12, easing: 'ease-in-out' },
        { translate: rest, filter: movingSlide }
      ]);
    } else if (effect === 'pull') {
      animate(backdrop, [
        { translate: rest, filter: movingSlide, easing: 'ease-in-out' },
        { translate: leave, filter: movingSlide }
      ]);
    } else {
      animate(incoming, [{ translate: enter }, { translate: rest }]);
      animate(backdrop, [{ translate: rest }, { translate: leave }]);
    }
  } else if (effect === 'circle') {
    animate(incoming, [
      { clipPath: 'circle(0% at 50% 50%)' },
      { clipPath: 'circle(75% at 50% 50%)' }
    ]);
  } else if (effect === 'diamond') {
    animate(incoming, [
      { clipPath: 'polygon(50% 50%, 50% 50%, 50% 50%, 50% 50%)' },
      { clipPath: 'polygon(50% -50%, 150% 50%, 50% 150%, -50% 50%)' }
    ]);
  } else if (effect === 'plus') {
    animate(incoming, [
      { clipPath: 'polygon(50% 50%, 50% 50%, 50% 50%, 50% 50%, 50% 50%, 50% 50%, 50% 50%, 50% 50%, 50% 50%, 50% 50%, 50% 50%, 50% 50%)' },
      { clipPath: 'polygon(0% 0%, 100% 0%, 100% 0%, 100% 0%, 100% 100%, 100% 100%, 100% 100%, 0% 100%, 0% 100%, 0% 100%, 0% 0%, 0% 0%)' }
    ]);
  } else if (effect === 'zoom') {
    if (transition.direction === 'out') {
      animate(backdrop, [
        { transform: 'scale(1)', opacity: 1, easing: 'ease-in' },
        { transform: 'scale(0.1)', opacity: 0 }
      ]);
    } else {
      animate(incoming, [
        { transform: 'scale(0.1)', opacity: 0, easing: 'ease-out' },
        { transform: 'scale(1)', opacity: 1 }
      ]);
    }
  } else if (effect === 'newsflash') {
    animate(incoming, [
      { transform: 'scale(0.05) rotate(-360deg)', opacity: 0, easing: 'ease-out' },
      { transform: 'scale(1) rotate(0deg)', opacity: 1 }
    ]);
  } else if (effect === 'dissolve') {
    animate(backdrop, [
      { opacity: 1, filter: 'contrast(1)' },
      { opacity: 0.5, filter: 'contrast(1.15)', offset: 0.5 },
      { opacity: 0, filter: 'contrast(1)' }
    ]);
  } else if (throughBlack) {
    backdrop.style.background = 'black';
    const easing = effect === 'cut' ? 'steps(1, end)' : 'linear';
    animate(outgoing, [{ opacity: 1, easing }, { opacity: 0, offset: 0.5 }, { opacity: 0 }]);
    animate(backdrop, [{ opacity: 1 }, { opacity: 1, offset: 0.5, easing }, { opacity: 0 }]);
  } else {
    animate(backdrop, [{ opacity: 1 }, { opacity: 0 }]);
  }
  const finish = () => {
    stop();
    onFinish();
  };
  const reducedMotion = stage.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const stop = () => {
    effects[0].removeEventListener('finish', finish);
    reducedMotion?.removeEventListener('change', finish);
    effects.forEach(animation => animation.cancel());
    backdrop.remove();
  };
  effects[0].addEventListener('finish', finish, { once: true });
  reducedMotion?.addEventListener('change', finish, { once: true });
  return stop;
}
