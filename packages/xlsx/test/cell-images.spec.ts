import { expect, it, vi } from 'vitest';
import { watchCellImages } from '../src/cell-images';

it('keeps a shared cell image request through a visible row replacement', async () => {
  const grid = document.createElement('div');
  const part = 'xl/media/picture.png';
  const frame = () => {
    const element = document.createElement('span');
    element.dataset.xlsxCellImage = part;
    element.append(document.createElement('img'));
    return element;
  };
  let notify!: (entries: { target: HTMLElement; isIntersecting: boolean }[]) => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof notify) { notify = callback; }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const bytes = vi.fn((_password?: string, signal?: AbortSignal) => new Promise<Uint8Array>((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const gridImage = frame();
  grid.append(gridImage);
  const close = watchCellImages(grid, async () => new Map([[part, { name: part, directory: false, bytes, text: async () => '' }]]), false);
  try {
    notify([{ target: gridImage, isIntersecting: true }]);
    await vi.waitFor(() => expect(bytes).toHaveBeenCalledTimes(1));
    const signal = bytes.mock.calls[0][1]!;
    const newImage = frame();
    grid.replaceChildren(newImage);
    await Promise.resolve();
    expect(signal.aborted).toBe(false);
    notify([{ target: newImage, isIntersecting: true }]);
    expect(bytes).toHaveBeenCalledTimes(1);
    notify([{ target: newImage, isIntersecting: false }]);
    expect(signal.aborted).toBe(true);
  } finally {
    close();
    vi.unstubAllGlobals();
  }
});
