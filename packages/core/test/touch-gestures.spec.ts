import { describe, expect, it, vi } from 'vitest';
import { bindPreviewTouchGestures } from '../src/preview/touch-gestures';

function makeTouch(identifier: number, clientX: number, clientY: number): Touch {
  return { identifier, clientX, clientY } as unknown as Touch;
}

function dispatchTouch(target: EventTarget, type: 'touchstart' | 'touchmove' | 'touchend', touches: Touch[], changedTouches = touches) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'changedTouches', { value: changedTouches });
  target.dispatchEvent(event);
  return event;
}

describe('bindPreviewTouchGestures mobile scroll & tap ergonomics', () => {
  it('never calls preventDefault on single-finger scroll when pan is absent', () => {
    const el = document.body.appendChild(document.createElement('div'));
    let scale = 1;
    const dispose = bindPreviewTouchGestures(el, {
      getScale: () => scale,
      setScale: (s) => { scale = s; }
    });
    try {
      expect(el.style.touchAction).toBe('pan-x pan-y');
      const startEv = dispatchTouch(el, 'touchstart', [makeTouch(1, 100, 100)]);
      const moveEv = dispatchTouch(el, 'touchmove', [makeTouch(1, 100, 180)]);
      expect(startEv.defaultPrevented).toBe(false);
      expect(moveEv.defaultPrevented).toBe(false);
      dispatchTouch(el, 'touchend', [], [makeTouch(1, 100, 180)]);
    } finally {
      dispose();
      el.remove();
    }
  });

  it('preserves taps on links/buttons and small <6px taps in pan mode while panning on real drags', () => {
    const el = document.body.appendChild(document.createElement('div'));
    const link = el.appendChild(document.createElement('a'));
    link.href = '#section';
    const pan = vi.fn();
    const dispose = bindPreviewTouchGestures(el, {
      getScale: () => 1,
      setScale: () => {},
      pan
    });
    try {
      // Tapping a link passes through without invoking pan
      const linkStart = dispatchTouch(link, 'touchstart', [makeTouch(1, 50, 50)]);
      const linkMove = dispatchTouch(link, 'touchmove', [makeTouch(1, 70, 50)]);
      expect(linkStart.defaultPrevented).toBe(false);
      expect(linkMove.defaultPrevented).toBe(false);
      expect(pan).not.toHaveBeenCalled();

      // Small 3px jitter on canvas does not cancel tap
      const tapStart = dispatchTouch(el, 'touchstart', [makeTouch(2, 100, 100)]);
      const tapJitter = dispatchTouch(el, 'touchmove', [makeTouch(2, 102, 102)]);
      expect(tapStart.defaultPrevented).toBe(false);
      expect(tapJitter.defaultPrevented).toBe(false);
      expect(pan).not.toHaveBeenCalled();

      // Real drag >= 6px activates pan and prevents default
      const dragMove = dispatchTouch(el, 'touchmove', [makeTouch(2, 120, 110)]);
      expect(dragMove.defaultPrevented).toBe(true);
      expect(pan).toHaveBeenCalled();
      dispatchTouch(el, 'touchend', [], [makeTouch(2, 120, 110)]);
    } finally {
      dispose();
      el.remove();
    }
  });

  it('scales cleanly on 2-finger pinch and prevents browser zoom', () => {
    const el = document.body.appendChild(document.createElement('div'));
    let scale = 1;
    const dispose = bindPreviewTouchGestures(el, {
      getScale: () => scale,
      setScale: (s) => { scale = s; }
    });
    try {
      dispatchTouch(el, 'touchstart', [makeTouch(1, 100, 100), makeTouch(2, 200, 100)]);
      const pinchMove = dispatchTouch(el, 'touchmove', [makeTouch(1, 50, 100), makeTouch(2, 250, 100)]);
      expect(pinchMove.defaultPrevented).toBe(true);
      expect(scale).toBeCloseTo(2, 2);
      dispatchTouch(el, 'touchend', [], [makeTouch(1, 50, 100), makeTouch(2, 250, 100)]);
    } finally {
      dispose();
      el.remove();
    }
  });
});
