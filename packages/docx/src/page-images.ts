export type DocxImageLoader = (signal?: AbortSignal) => Promise<string | null>;
export type DocxPageImage = HTMLImageElement | SVGImageElement;

interface PageImages {
  images: { element: DocxPageImage; source: 'src' | 'href'; load: DocxImageLoader }[];
  reader?: AbortController;
}

const fixedLength = /^\d*\.?\d+(?:pt|px|in|cm|mm)$/;

export function deferDocxImage(images: DocxImageLoader[], image: DocxPageImage, load: DocxImageLoader,
  bounds: DocxPageImage | SVGSVGElement = image): boolean {
  const { width, height } = bounds.style;
  if (![width, height].every(size => fixedLength.test(size) && parseFloat(size) > 0)) return false;
  // Keep the loader identity across the DOM clones made during pagination.
  image.dataset.docxvImage = String(images.push(load) - 1);
  return true;
}

export function observeDocxPageImages(root: HTMLElement, container: HTMLElement, loaders: DocxImageLoader[],
  first = container.querySelector('section.docx')) {
  const pages = new Map<Element | null, PageImages>();
  const initialPage = container.querySelector('section.docx');
  let pending = false;
  for (const image of container.querySelectorAll<DocxPageImage>('img[data-docxv-image], image[data-docxv-image]')) {
    const page = image.closest('section.docx');
    if (page && page !== initialPage) pending = true;
    let state = pages.get(page);
    if (!state) pages.set(page, state = { images: [] });
    state.images.push({ element: image, source: image.localName === 'image' ? 'href' : 'src',
      load: loaders[Number(image.dataset.docxvImage)] });
    delete image.dataset.docxvImage;
  }
  loaders.length = 0;

  const observer = new IntersectionObserver(entries => {
    // Register new consumers before releasing pages leaving this viewport.
    for (const entry of entries) if (entry.isIntersecting) void loadPage(entry.target);
    for (const entry of entries) if (!entry.isIntersecting) hidePage(entry.target);
  }, { root });

  function hidePage(page: Element | null): void {
    const state = pages.get(page);
    if (!state?.reader) return;
    for (const { element, source } of state.images) element.removeAttribute(source);
    state.reader.abort();
    state.reader = undefined;
  }

  async function loadPage(page: Element | null): Promise<void> {
    const state = pages.get(page);
    if (!state || state.reader) return;
    const { signal } = state.reader = new AbortController();
    const track = pending && page !== null;
    await Promise.allSettled(state.images.map(async ({ element, source, load }) => {
      const src = await load(track ? signal : undefined);
      if (!signal.aborted && src) element.setAttribute(source, src);
    }));
    if (!track && !signal.aborted) pages.delete(page);
  }

  const ready = Promise.all([loadPage(pending ? first : initialPage), loadPage(null)]);
  if (pending) for (const page of pages.keys()) if (page) observer.observe(page);
  return {
    ready,
    pending,
    stop() {
      observer.disconnect();
      for (const page of pages.keys()) hidePage(page);
      pages.clear();
    }
  };
}
