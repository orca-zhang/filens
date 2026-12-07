import type { ZipEntry } from '@filens/core';

const imageTypes = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['gif', 'image/gif'],
  ['bmp', 'image/bmp'], ['webp', 'image/webp'], ['tif', 'image/tiff'], ['tiff', 'image/tiff'], ['ico', 'image/x-icon']
]);

export function cellImageContentType(part: string): string | undefined {
  const extension = /\.([a-z0-9]+)$/i.exec(part)?.[1].toLowerCase();
  return extension === undefined ? undefined : imageTypes.get(extension);
}

export function watchCellImages(grid: HTMLElement, openArchive: () => Promise<ReadonlyMap<string, ZipEntry>>,
  sensitive: boolean): () => void {
  const mounted = new Set<HTMLElement>();
  const nearby = new Set<HTMLElement>();
  const awaitingVisibility = new Set<HTMLElement>();
  const reads = new Map<string, { controller: AbortController; url?: string }>();
  let archive: ReturnType<typeof openArchive> | undefined;
  let running = 0, closed = false;

  function clear(element: HTMLElement): void {
    const image = element.querySelector('img')!;
    image.hidden = true;
    image.onload = null;
    image.removeAttribute('src');
  }

  function refresh(): void {
    if (closed) return;
    const needed = new Map<string, HTMLElement[]>();
    for (const element of nearby) {
      const part = element.dataset.xlsxCellImage!;
      const elements = needed.get(part);
      if (elements) elements.push(element);
      else needed.set(part, [element]);
    }
    // A rebuilt row can replace a visible image before its new intersection is reported.
    const unresolved = new Set([...awaitingVisibility].map(element => element.dataset.xlsxCellImage));
    for (const [part, read] of reads) {
      if (needed.has(part) || unresolved.has(part)) continue;
      read.controller.abort();
      if (read.url) URL.revokeObjectURL(read.url);
      reads.delete(part);
    }
    for (const [part, elements] of needed) {
      const read = reads.get(part);
      if (read?.url) {
        for (const element of elements) {
          const image = element.querySelector('img')!;
          if (image.getAttribute('src') === read.url) continue;
          image.onload = () => { image.hidden = false; };
          image.src = read.url;
        }
      } else if (!read && running < 4) {
        const controller = new AbortController(), signal = controller.signal;
        const request: { controller: AbortController; url?: string } = { controller };
        reads.set(part, request);
        running++;
        void (async () => {
          let bytes: Uint8Array | undefined, entry: ZipEntry | undefined;
          try {
            const zip = await (archive ??= openArchive().catch(error => { archive = undefined; throw error; }));
            signal.throwIfAborted();
            entry = zip.get(part);
            const type = cellImageContentType(part);
            if (!entry || !type) return;
            bytes = await entry.bytes(undefined, signal);
            signal.throwIfAborted();
            request.url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
          } catch {
            // Keep the saved fallback value if the picture cannot be read.
          } finally {
            if (sensitive || entry?.sensitive) bytes?.fill(0);
            running--;
            refresh();
          }
        })();
      }
    }
  }

  const intersection = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const element = target as HTMLElement;
      if (!mounted.has(element)) continue;
      awaitingVisibility.delete(element);
      if (isIntersecting) nearby.add(element);
      else if (nearby.delete(element)) clear(element);
    }
    refresh();
  }, { root: grid, rootMargin: '100px' }) : undefined;
  const update = () => {
    for (const element of mounted) if (!grid.contains(element)) {
      intersection?.unobserve(element);
      mounted.delete(element);
      nearby.delete(element);
      awaitingVisibility.delete(element);
      clear(element);
    }
    for (const element of grid.querySelectorAll<HTMLElement>('[data-xlsx-cell-image]')) {
      if (mounted.has(element)) continue;
      mounted.add(element);
      if (intersection) {
        awaitingVisibility.add(element);
        intersection.observe(element);
      }
      else nearby.add(element);
    }
    refresh();
  };
  const mutations = new MutationObserver(update);
  mutations.observe(grid, { childList: true, subtree: true });
  update();
  return () => {
    closed = true;
    intersection?.disconnect();
    mutations.disconnect();
    for (const element of mounted) clear(element);
    mounted.clear();
    nearby.clear();
    awaitingVisibility.clear();
    for (const read of reads.values()) {
      read.controller.abort();
      if (read.url) URL.revokeObjectURL(read.url);
    }
    reads.clear();
    archive = undefined;
  };
}
