import type { SlideAnimationMediaAction, SlideAnimationStep, SlideModel, SlideObjectAnimation } from '@filens/core/presentation-support';
import { comparePlayback, createAnimationBatch, effectPlayback, effectProgress } from './animation-playback';
import { easedProgress } from './animation-timing';
import { prepareColorTargets } from './color-animation';
import { motionEnd, motionKeyframes, originalMotionStyle } from './motion-animation';
import { fadeOpacityProperty, prepareOpacityTargets } from './opacity-animation';
import type { SlideSoundPlayer } from './slide-sound';
import { animationParagraphs, prepareTextAnimationTargets } from './text-animation-targets';
import { animateTransforms, finishTransforms, paintTransforms, prepareTransformTargets, transformRequests } from './transform-animation';

const wipe = { up: '100% 0 0', down: '0 0 100%', left: '0 0 0 100%', right: '0 100% 0 0' };
type AnimatedElement = HTMLElement | SVGElement;
type Trigger = NonNullable<SlideAnimationStep['trigger']>;
type TriggerSequence = { trigger: Trigger; steps: SlideAnimationStep[]; next: number };
type EffectTarget = { element: AnimatedElement; delayMs: number; effect: SlideObjectAnimation };
type RunningStep = { step: SlideAnimationStep; cancel: () => void; targets: EffectTarget[] };

export class SlideAnimationPlayer {
  readonly controls: HTMLDivElement;
  private readonly label: HTMLSpanElement;
  private readonly play: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly motion?: MediaQueryList;
  private model?: SlideModel;
  private steps: readonly SlideAnimationStep[] = [];
  private main: SlideAnimationStep[] = [];
  private nextMain = 0;
  private presenting = false;
  private readonly played = new Map<SlideAnimationStep, boolean>();
  private readonly active = new Map<number | undefined, RunningStep>();
  private readonly sequences = new Map<number, TriggerSequence>();
  private readonly triggerItems = new Map<HTMLElement, TriggerSequence[]>();
  private readonly triggerButtons = new Map<number, HTMLButtonElement>();
  private triggerRoot?: HTMLElement;
  private lastTrigger?: number;
  private textTargets?: ReturnType<typeof prepareTextAnimationTargets>;
  private transformTargets?: ReturnType<typeof prepareTransformTargets>;
  private opacityTargets?: ReturnType<typeof prepareOpacityTargets>;
  private colorTargets?: ReturnType<typeof prepareColorTargets>;
  private readonly mediaTimers = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    doc: Document, private readonly slide: () => HTMLElement | undefined, private readonly translate: (key: string) => string,
    private readonly beforePlay: () => void, private readonly onSettled: () => void, private readonly sounds: SlideSoundPlayer,
    onReset?: () => void
  ) {
    this.controls = doc.createElement('div');
    this.controls.className = 'pptxv-animation-controls';
    this.controls.setAttribute('role', 'group');
    this.label = doc.createElement('span');
    this.play = doc.createElement('button');
    this.resetButton = doc.createElement('button');
    this.play.type = this.resetButton.type = 'button';
    this.controls.append(this.label, this.play, this.resetButton);
    this.motion = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.play.addEventListener('click', () => this.playNext());
    this.resetButton.addEventListener('click', () => {
      const trigger = this.lastTrigger ?? this.triggerButtons.keys().next().value;
      onReset?.();
      this.reset();
      const focus = !this.main.length && trigger !== undefined ? this.triggerButtons.get(trigger) ?? this.play : this.play;
      focus?.focus({ preventScroll: true });
    });
    this.syncControls();
  }

  get playing(): boolean { return this.active.size > 0; }

  prepareSlideShow(): void {
    if (!this.presenting && this.steps.length && this.slide()) {
      this.presenting = true;
      this.paint();
      this.syncControls();
    }
  }

  playSlideShowStep(onClick: boolean): boolean {
    const step = this.main[this.nextMain];
    if (!step || (!onClick && step.onClick) || !this.slide()) return false;
    this.playNext();
    return true;
  }

  get hasPendingMain(): boolean { return this.nextMain < this.main.length; }

  select(model?: SlideModel): void {
    this.reset();
    this.clearTriggers();
    this.model = model;
    this.steps = model?.animations ?? [];
    this.main = this.steps.filter(step => !step.trigger);
    this.sequences.clear();
    for (const step of this.steps) {
      if (!step.trigger) continue;
      const sequence = this.sequences.get(step.trigger.sequence);
      if (sequence) sequence.steps.push(step);
      else this.sequences.set(step.trigger.sequence, { trigger: step.trigger, steps: [step], next: 0 });
    }
    this.syncControls();
  }

  syncControls(): void {
    const label = this.translate('Slide animations');
    this.controls.hidden = !this.steps.length;
    this.controls.setAttribute('aria-label', label);
    this.label.textContent = label;
    this.play.hidden = !this.main.length && this.presenting;
    this.play.textContent = this.translate(this.nextMain > 0 && this.nextMain < this.main.length ? 'Next effect' : 'Play');
    this.resetButton.hidden = !this.presenting;
    this.resetButton.textContent = this.translate('Reset view');
    for (const button of this.triggerButtons.values()) this.labelTrigger(button);
  }

  handleTrigger(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    const control = target.closest('a,button,input,select,textarea,video,audio,[contenteditable="true"]');
    if (control && !control.classList.contains('pptxv-animation-trigger')) return false;
    const item = target.closest<HTMLElement>('.pptxv-slide > .pptxv-item');
    const sequences = item && this.triggerItems.get(item);
    if (!sequences || item.parentElement !== this.slide()) return false;
    this.beforePlay();
    for (const sequence of sequences) {
      const { trigger, steps } = sequence;
      const completed = sequence.next === steps.length;
      if (completed && (trigger.restart === 'never' ||
        (trigger.restart === 'whenNotActive' && (this.active.has(trigger.sequence) || this.sounds.hasAnimation(trigger.sequence))))) continue;
      this.finishStep(trigger.sequence);
      if (completed) {
        for (const step of steps) this.played.delete(step);
        sequence.next = 0;
      }
      this.lastTrigger = trigger.itemIndexes[0];
      this.runStep(steps[sequence.next++]);
    }
    return true;
  }

  private clearTriggers(): void {
    for (const item of this.triggerItems.keys()) item.classList.remove('pptxv-item--animation-trigger');
    for (const button of this.triggerButtons.values()) button.remove();
    this.triggerItems.clear();
    this.triggerButtons.clear();
    this.triggerRoot = undefined;
  }

  private prepareTriggers(root: HTMLElement): void {
    if (this.triggerRoot === root) return;
    this.clearTriggers();
    this.triggerRoot = root;
    for (const sequence of this.sequences.values()) {
      const { itemIndexes } = sequence.trigger;
      for (const index of itemIndexes) {
        const item = root.children[index] as HTMLElement | undefined;
        if (!item) continue;
        const sequences = this.triggerItems.get(item);
        if (sequences) sequences.push(sequence);
        else this.triggerItems.set(item, [sequence]);
        item.classList.add('pptxv-item--animation-trigger');
        if (index !== itemIndexes[0] || this.triggerButtons.has(index)) continue;
        const button = root.ownerDocument.createElement('button');
        button.className = 'pptxv-animation-trigger';
        button.type = 'button';
        button.dataset.animationTrigger = String(index);
        button.dataset.label = item.querySelector('.pptxv-paragraph')?.textContent?.trim() ||
          this.model?.items[index]?.name || sequence.trigger.targetId;
        this.labelTrigger(button);
        item.appendChild(button);
        this.triggerButtons.set(index, button);
      }
    }
  }

  private labelTrigger(button: HTMLButtonElement): void {
    button.setAttribute('aria-label', `${this.translate('Play')} ${button.dataset.label}`);
  }

  paint(): void {
    const root = this.slide();
    if (!root) {
      this.clearTriggers();
      this.textTargets = undefined;
      this.transformTargets?.restore();
      this.transformTargets = undefined;
      this.colorTargets?.restore();
      this.colorTargets = undefined;
      this.opacityTargets?.restore();
      this.opacityTargets = undefined;
      return;
    }
    this.prepareTriggers(root);
    if (this.presenting && this.model && this.textTargets?.root !== root) {
      this.textTargets = prepareTextAnimationTargets(root, this.steps.flatMap(step => step.effects), this.model.items);
    }
    if (this.presenting && this.model && this.transformTargets?.root !== root) {
      this.transformTargets?.restore();
      this.transformTargets = prepareTransformTargets(root, this.model.items, this.steps.flatMap(step => step.effects));
    }
    const hidden = new Map<AnimatedElement, boolean>();
    const positions = new Map<AnimatedElement, typeof originalMotionStyle>();
    const transforms = this.transformTargets;
    transforms?.values.clear();
    const targets = new Map(this.steps.map(step => [step, this.targets(root, step)]));
    if (this.colorTargets && this.colorTargets.root !== root) {
      this.colorTargets.restore();
      this.colorTargets = undefined;
    }
    if (this.presenting && this.opacityTargets?.root !== root) {
      this.opacityTargets?.restore();
      this.opacityTargets = prepareOpacityTargets(root, [...targets.values()].flat());
    }
    if (this.presenting && this.model && !this.colorTargets) {
      const textBuilds = new Set(this.main.flatMap(step => step.effects.flatMap(effect => effect.paragraphs || effect.text ? effect.itemIndexes : [])));
      this.colorTargets = prepareColorTargets(root, this.model.items, [...targets.values()].flat(), textBuilds);
    }
    const opacity = this.opacityTargets;
    opacity?.clear();
    const color = this.colorTargets;
    color?.clear();
    for (const elements of targets.values()) {
      for (const { element, effect } of elements) {
        if (effect.motion) positions.set(element, originalMotionStyle);
        else if (!effect.rotation && !effect.scale && !effect.opacity && !effect.color && !hidden.has(element)) hidden.set(element, effect.enter);
      }
    }
    for (const [step, finished] of this.played) {
      if (!finished) continue;
      const effects = targets.get(step) ?? [];
      for (const { element, effect } of effects) {
        if (!effect.motion && !effect.rotation && !effect.scale && !effect.opacity && !effect.color) hidden.set(element, !effect.enter);
      }
      if (this.model) {
        const { width, height } = this.model;
        const motions = effects.flatMap(({ element, effect, delayMs }) => effect.motion?.hold
          ? [{ element, motion: effect.motion, playback: effectPlayback(effect, delayMs) }] : []);
        for (const { element, motion, playback } of motions.sort((a, b) => comparePlayback(a.playback, b.playback))) {
          const progress = effectProgress(playback, playback.end, true);
          if (progress !== undefined) positions.set(element, motionEnd(motion, width, height, easedProgress(motion, progress)));
        }
      }
      if (transforms?.slots.length) finishTransforms(this.transforms(transforms, effects), transforms.values);
      opacity?.finish(effects);
      color?.finish(effects);
    }
    if (transforms) paintTransforms(transforms);
    opacity?.paint();
    color?.paint();
    for (const [element, style] of positions) Object.assign(element.style, style);
    for (const [element, hide] of hidden) {
      const visibility = this.presenting && hide ? 'hidden' : '';
      element.style.visibility = visibility;
      if (element.parentElement === root) element.style.contentVisibility = visibility;
    }
    const animating = new Set([...this.active.values()].flatMap(run => run.targets.map(({ element }) => element)));
    for (const path of root.querySelectorAll<SVGElement>('[data-chart-build-mask]')) {
      const reference = path.getAttribute('data-chart-build-mask')!;
      const mask = path.ownerSVGElement?.querySelector<SVGMaskElement>(reference.slice(4, -1));
      const partial = this.presenting && mask && [...mask.children].some(element => {
        const piece = element as SVGElement;
        return hidden.get(piece) || animating.has(piece);
      });
      if (partial) path.setAttribute('mask', reference);
      else path.removeAttribute('mask');
    }
    for (const build of root.querySelectorAll<SVGElement>('[data-chart-line-build]')) {
      const partial = this.presenting && [...build.querySelectorAll<SVGPathElement>('path')]
        .some(path => hidden.get(path) || animating.has(path));
      showChartLineBuild(build, partial);
    }
    if (!this.presenting) {
      this.textTargets?.restore();
      this.textTargets = undefined;
      this.transformTargets?.restore();
      this.transformTargets = undefined;
      color?.restore();
      this.colorTargets = undefined;
      opacity?.restore();
      this.opacityTargets = undefined;
    }
  }

  private targets(root: HTMLElement, step: SlideAnimationStep): EffectTarget[] {
    return step.effects.flatMap(effect => {
      const targets = effect.text ? this.textTargets?.targets.get(effect) ?? []
        : elements(root, effect).map(element => ({ element, delayMs: effect.delayMs }));
      return targets.map(target => ({ ...target, effect }));
    }).sort((a, b) => a.delayMs - b.delayMs);
  }

  private transforms(transforms: NonNullable<SlideAnimationPlayer['transformTargets']>, targets: EffectTarget[]) {
    return targets.flatMap(({ element, effect, delayMs }) => transformRequests(transforms, element, effect, delayMs));
  }

  reset(): void {
    this.clearMediaTimers();
    this.sounds.stopAnimations();
    if (!this.presenting) return;
    this.presenting = false;
    this.nextMain = 0;
    this.lastTrigger = undefined;
    this.played.clear();
    for (const sequence of this.sequences.values()) sequence.next = 0;
    const running = [...this.active.values()];
    this.active.clear();
    this.paint();
    this.syncControls();
    for (const run of running) run.cancel();
    if (running.length) this.onAllSettled();
  }

  triggerMediaBookmark(itemIndex: number, bookmarkName?: string): boolean {
    const root = this.slide();
    if (!root) return false;
    let triggered = false;
    for (const sequence of this.sequences.values()) {
      const { trigger, steps } = sequence;
      if (trigger.event !== 'onMediaBookmark' || !trigger.itemIndexes.includes(itemIndex)) continue;
      if (bookmarkName && trigger.bookmarkName && trigger.bookmarkName !== bookmarkName) continue;
      const completed = sequence.next === steps.length;
      if (completed && (trigger.restart === 'never' || (trigger.restart === 'whenNotActive' && this.active.has(trigger.sequence)))) continue;
      this.beforePlay();
      this.finishStep(trigger.sequence);
      if (completed) {
        for (const step of steps) this.played.delete(step);
        sequence.next = 0;
      }
      const step = steps[sequence.next++];
      if (!step) continue;
      this.runStep(step);
      triggered = true;
    }
    return triggered;
  }

  private clearMediaTimers(): void {
    for (const timer of this.mediaTimers) clearTimeout(timer);
    this.mediaTimers.clear();
  }

  private runMediaActions(root: HTMLElement, actions: readonly SlideAnimationMediaAction[] | undefined): void {
    if (!actions?.length) return;
    const items = root.querySelectorAll<HTMLElement>(':scope > .pptxv-item');
    for (const action of actions) {
      const execute = () => {
        const media = items[action.itemIndex]?.querySelector<HTMLMediaElement>('video, audio');
        if (!media) return;
        if (action.action === 'play') {
          if (action.fromTimeMs !== undefined) {
            try { media.currentTime = action.fromTimeMs / 1000; } catch { /* ignore unready seek */ }
          }
          try { void media.play?.(); } catch { /* ignore autoplay restriction */ }
          if (action.endTimeMs !== undefined) {
            const spanMs = Math.max(0, action.endTimeMs - (action.fromTimeMs ?? 0));
            const stopTimer = setTimeout(() => {
              this.mediaTimers.delete(stopTimer);
              try { media.pause?.(); } catch { /* ignore */ }
            }, spanMs);
            this.mediaTimers.add(stopTimer);
          }
        } else if (action.action === 'pause') {
          try { media.pause?.(); } catch { /* ignore */ }
        } else if (action.action === 'stop') {
          try { media.pause?.(); } catch { /* ignore */ }
          try { media.currentTime = 0; } catch { /* ignore */ }
        } else if (action.action === 'togglePause') {
          try {
            if (media.paused) void media.play?.();
            else media.pause?.();
          } catch { /* ignore */ }
        }
      };
      if (action.delayMs > 0) {
        const timer = setTimeout(() => {
          this.mediaTimers.delete(timer);
          execute();
        }, action.delayMs);
        this.mediaTimers.add(timer);
      } else {
        execute();
      }
    }
  }

  private playNext(): void {
    this.beforePlay();
    this.finishStep(undefined);
    if (!this.slide() || !this.steps.length) return;
    if (!this.main.length) {
      this.presenting = true;
      this.paint();
      this.syncControls();
      [...this.triggerButtons.values()].find(button => button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden')
        ?.focus({ preventScroll: true });
      return;
    }
    if (this.nextMain === this.main.length) {
      for (const step of this.main) this.played.delete(step);
      this.nextMain = 0;
    }
    this.runStep(this.main[this.nextMain++]);
  }

  private runStep(step: SlideAnimationStep): void {
    let root = this.slide();
    if (!root || !this.steps.includes(step)) return;
    const sequence = step.trigger?.sequence;
    this.presenting = true;
    this.played.delete(step);
    this.played.set(step, false);
    this.paint();
    let targets = this.targets(root, step);
    const affected = new Map<AnimatedElement, Set<string>>();
    for (const { element, effect } of targets) {
      const channel = animationChannel(effect);
      const channels = affected.get(element);
      if (channels) channels.add(channel);
      else affected.set(element, new Set([channel]));
    }
    for (const [key, active] of this.active) {
      if (active.targets.some(({ element, effect }) => affected.get(element)?.has(animationChannel(effect)))) this.finishStep(key, active);
    }
    if (root !== this.slide()) {
      root = this.slide();
      if (!root || !this.steps.includes(step)) return;
      targets = this.targets(root, step);
    }
    this.sounds.playAnimation(step.sounds, sequence);
    this.runMediaActions(root, step.mediaActions);
    if (this.motion?.matches || typeof root.animate !== 'function') {
      this.played.set(step, true);
      this.paint();
      this.syncControls();
      if (!this.active.size) this.onAllSettled();
      return;
    }
    const maskIds = new Set(targets.flatMap(({ element }) => element.closest('mask[id]')?.id ?? []));
    for (const id of maskIds) {
      const reference = `url(#${id})`;
      root.querySelector(`[data-chart-build-mask="${reference}"]`)?.setAttribute('mask', reference);
    }
    const lineBuilds = new Set(targets.flatMap(({ element }) => {
      const build = element.closest<SVGElement>('[data-chart-line-build]');
      return build ? [build] : [];
    }));
    for (const build of lineBuilds) showChartLineBuild(build, true);
    const playback = createAnimationBatch(root);
    for (const { element, effect, delayMs } of targets) {
      if (effect.motion && this.model) {
        playback.animate(element, motionKeyframes(effect.motion, this.model.width, this.model.height), effectPlayback(effect, delayMs),
          { fill: effect.motion.hold ? 'forwards' : 'none' });
      } else if (effect.effect === 'appear' || effect.effect === 'fade' || effect.effect === 'wipe') {
        playback.animate(element, keyframes(element, effect, this.opacityTargets?.composesFade(element)), effectPlayback(effect, delayMs),
          { fill: 'forwards' });
      }
    }
    const transforms = this.transformTargets;
    if (transforms?.slots.length) animateTransforms(this.transforms(transforms, targets), transforms.values, playback);
    this.opacityTargets?.animate(targets, playback);
    this.colorTargets?.animate(targets, playback);
    const batch = { step, cancel: playback.cancel, targets };
    this.active.set(sequence, batch);
    this.syncControls();
    this.motion?.addEventListener('change', this.handleMotionChange);
    const settle = () => this.finishStep(sequence, batch);
    void playback.play().then(settle, settle);
  }

  private readonly handleMotionChange = () => {
    if (this.motion?.matches) {
      for (const [key, batch] of this.active) this.finishStep(key, batch);
    }
  };

  private finishStep(key: number | undefined, batch = this.active.get(key)): void {
    if (!batch || this.active.get(key) !== batch) return;
    this.active.delete(key);
    this.played.set(batch.step, true);
    this.paint();
    this.syncControls();
    batch.cancel();
    if (!this.active.size) this.onAllSettled();
  }

  private onAllSettled(): void {
    this.motion?.removeEventListener('change', this.handleMotionChange);
    this.onSettled();
  }
}

function animationChannel(effect: SlideObjectAnimation): string {
  if (effect.motion) return 'motion';
  if (effect.rotation) return `rotation:${effect.targetId}`;
  if (effect.scale) return `scale:${effect.targetId}`;
  if (effect.opacity) return 'opacity';
  if (effect.color) return `color:${effect.color.part}`;
  return 'visibility';
}

function showChartLineBuild(build: SVGElement, enabled: boolean): void {
  const source = build.previousElementSibling!;
  if (!enabled) {
    source.removeAttribute('display');
    build.setAttribute('display', 'none');
    return;
  }
  source.setAttribute('display', 'none');
  build.removeAttribute('display');
  for (const run of build.querySelectorAll('[data-chart-line-dash-offset]')) {
    try {
      const paths = [...run.querySelectorAll('path')];
      const lengths = paths.map(path => path.getTotalLength());
      if (lengths.some(length => !Number.isFinite(length))) continue;
      let offset = Number(run.getAttribute('data-chart-line-dash-offset'));
      paths.forEach((path, index) => {
        path.setAttribute('stroke-dashoffset', String(offset));
        offset += lengths[index];
      });
      run.removeAttribute('data-chart-line-dash-offset');
    } catch {
      // A hidden SVG can be unmeasurable until its containing drawing becomes visible.
    }
  }
}

function elements(root: HTMLElement, effect: SlideObjectAnimation): AnimatedElement[] {
  return effect.itemIndexes.flatMap<AnimatedElement>(index => {
    const item = root.children[index] as HTMLElement | undefined;
    if (!item) return [];
    if (effect.chart) {
      const { step, seriesIndex, categoryIndex } = effect.chart;
      const series = seriesIndex === undefined ? '[data-series-index]' : `[data-series-index="${seriesIndex}"]`;
      const category = categoryIndex === undefined ? '' : `[data-category-index~="${categoryIndex}"]`;
      const selector = step === 'gridLegend'
        ? '.pptxv-chart-axis,.pptxv-chart-axis-title,.pptxv-chart-category-label,.pptxv-chart-axis-label,.pptxv-chart-gridline,.pptxv-chart-legend'
        : `${series}${category}:not(.pptxv-chart-legend-item,[data-chart-build-mask],[data-chart-line-build-source])`;
      return [...item.querySelectorAll<SVGElement>(selector)]
        .map(node => node.closest<SVGElement>('.pptxv-chart-label') ?? node);
    }
    const range = effect.paragraphs;
    if (!range) {
      if (effect.opacity && (effect.opacity.background || 'opacityTextSplit' in item.dataset)) {
        return [item.querySelector<AnimatedElement>(':scope > :is(.pptxv-animation-surface, .pptxv-shape-svg)') ?? item];
      }
      return [item];
    }
    return Array.from(item.querySelectorAll<HTMLElement>(animationParagraphs))
      .slice(range.start, range.end + 1);
  });
}

function keyframes(element: AnimatedElement, effect: SlideObjectAnimation, composeOpacity = false): Keyframe[] {
  const subset = effect.paragraphs || effect.chart || effect.text;
  const visible: Keyframe = { visibility: subset ? 'inherit' : 'visible' };
  const hidden: Keyframe = { visibility: 'hidden' };
  // A descendant's running paragraph effect cannot reveal a hidden drawing.
  if (!subset) {
    visible.contentVisibility = 'visible';
    hidden.contentVisibility = 'hidden';
  }
  if (effect.effect === 'appear') return [effect.enter ? visible : hidden];
  if (effect.effect === 'fade') {
    const property = composeOpacity ? fadeOpacityProperty : 'opacity';
    visible[property] = composeOpacity ? 1 : element.style.opacity || 1;
    hidden[property] = 0;
  } else {
    visible.clipPath = 'inset(0)';
    hidden.clipPath = `inset(${wipe[effect.direction!]})`;
  }
  return effect.enter ? [hidden, visible] : [visible, hidden];
}
