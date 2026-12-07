import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDocument, PagesMapper, type TextLayer } from 'pdfjs-dist';
import { PdfPreviewSession } from '../src';
import { PDF_SEARCH_MATCH_LIMIT, PDF_SEARCH_TEXT_BATCH_UNITS, compilePdfTextMatcher, highlightPdfRanges, highlightPdfText, matchPdfTextRuns,
  pdfTextRuns, readPdfText, scanPdfText, type PdfTextProgress } from '../src/search';

const selectionLimit = vi.hoisted(() => ({ runs: Infinity }));

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'pdf-worker.mjs' }));
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {}, getDocument: vi.fn(), normalizeUnicode: (query: string) => query,
  PagesMapper: { instance: { getPageId: (pageNumber: number) => pageNumber } },
  AbortException: class extends Error { name = 'AbortException'; },
  TextLayer: vi.fn(function ({ container, textContentSource }: { container: HTMLElement; textContentSource: ReadableStream<{ items: Array<{ str: string }> }> }) {
    const textDivs: HTMLElement[] = [], textContentItemsStr: string[] = [];
    const reader = textContentSource.getReader();
    return { textDivs, textContentItemsStr, cancel() { void reader.cancel().catch(() => {}); }, async render() {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        for (const item of value.items) {
          if (textDivs.length >= selectionLimit.runs) break;
          const span = document.createElement('span'); span.textContent = item.str;
          textDivs.push(span); textContentItemsStr.push(item.str); container.append(span);
        }
      }
    } };
  })
}));

afterEach(() => { selectionLimit.runs = Infinity; document.body.replaceChildren(); vi.restoreAllMocks(); vi.clearAllMocks(); });

type TextRun = { str: string; hasEOL?: boolean };

function textStream(...chunks: TextRun[][]) {
  return new ReadableStream({ start(controller) {
    for (const items of chunks) controller.enqueue({ items });
    controller.close();
  } });
}

function heldText(...prefix: TextRun[]) {
  let pending!: ReadableStreamDefaultController<{ items: TextRun[] }>;
  const cancel = vi.fn();
  const stream = new ReadableStream({
    start(controller) { pending = controller; controller.enqueue({ items: prefix }); },
    cancel
  }, { highWaterMark: 0 });
  return { stream, cancel,
    push(...items: TextRun[]) { pending.enqueue({ items }); },
    finish(...items: TextRun[]) { pending.enqueue({ items }); pending.close(); },
    fail(error: Error) { pending.error(error); }
  };
}

function findPdfText(text: string, query: string, pageIndex: number, limit: number) {
  return compilePdfTextMatcher(query)(pageIndex, limit)(text, true);
}

async function open(texts: (string | TextRun[][])[], sensitive = false, encrypted: boolean | null = false,
  source: Uint8Array | string = new Uint8Array()) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const pages = texts.map(text => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale, scale }),
    render: vi.fn(() => ({ promise: Promise.resolve() })),
    streamTextContent: vi.fn(() => typeof text === 'string' ? textStream(text ? [{ str: text }] : []) : textStream(...text))
  }));
  const destroy = vi.fn(async () => undefined), getPage = vi.fn(async (page: number) => pages[page - 1]);
  const pdf = { numPages: pages.length, destroy, getPage,
    _pdfInfo: encrypted === null ? {} : { filensEncrypted: encrypted },
    getMetadata: vi.fn(async () => ({ info: { EncryptFilterName: encrypted ? 'Standard' : null } })),
    _transport: undefined as { messageHandler: { sendWithStream(action: string, data: { pageIndex: number }): ReadableStream } } | undefined };
  vi.mocked(getDocument).mockReturnValueOnce({ destroy, promise: Promise.resolve(pdf) } as never);
  const host = document.body.appendChild(document.createElement('div'));
  const session = new PdfPreviewSession(host);
  await session.load(source, { descriptor: { source, name: 'find.pdf', sensitive } });
  return { host, session, pages, getPage, pdf };
}

describe('PDF full-document search', () => {
  it('keeps two reads while chunks arrive and opens another after both reads stall', async () => {
    const { session, pages } = await open(['opening', '', '', 'needle'], false, false, 'https://example.test/find.pdf');
    const first = heldText({ str: 'prefix' }), second = heldText({ str: 'prefix' });
    pages[1].streamTextContent.mockReturnValueOnce(first.stream);
    pages[2].streamTextContent.mockReturnValueOnce(second.stream);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const searching = session.find('needle');
      await vi.advanceTimersByTimeAsync(150);
      expect(pages[1].streamTextContent).toHaveBeenCalledOnce();
      expect(pages[2].streamTextContent).toHaveBeenCalledOnce();
      first.push({ str: 'continued text with no match' });
      await vi.advanceTimersByTimeAsync(150);
      expect(pages[3].streamTextContent).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(150);
      expect(pages[3].streamTextContent).toHaveBeenCalled();
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 2, searching: true });
      first.finish();
      second.finish();
      await vi.runAllTimersAsync();
      await searching;
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 4, searching: false });
    } finally {
      session.destroy();
      vi.useRealTimers();
    }
  });

  it('uses literal case-insensitive Unicode matches and preserves split-run offsets', () => {
    const chunks = [[{ type: 'beginMarkedContent' }, { str: 'Hello' }, { str: '', hasEOL: true }], [{ str: '[世界] 😀 HELLO' }]];
    const progress: PdfTextProgress = { offsets: [], length: 0 };
    for (const items of chunks) readPdfText(items, progress);
    const text = chunks.map(items => readPdfText(items)).join('');
    expect(text).toBe('Hello\n[世界] 😀 HELLO');
    expect(progress).toEqual({ length: text.length, offsets: [0, 5, 6] });
    expect(findPdfText(text, 'hello', 3, 10)).toEqual([{ pageIndex: 3, start: 0, end: 5 }, { pageIndex: 3, start: 14, end: 19 }]);
    expect(findPdfText(text, '[世界] 😀', 3, 10)).toEqual([{ pageIndex: 3, start: 6, end: 13 }]);
    expect(findPdfText(text, 'Hello [世界]', 3, 10)).toHaveLength(1);
    expect(findPdfText('.*+?^${}()|[]\\', '.*+?^${}()|[]\\', 0, 10)).toHaveLength(1);
    expect(findPdfText('xxxx', 'x', 0, 2)).toHaveLength(2);
  });

  it('highlights matches across text runs without interpreting document text as HTML', () => {
    const strings = ['Hello ', '<world>', ' 中文😀'];
    const textDivs = strings.map(text => { const span = document.createElement('span'); span.textContent = text; return span; });
    const layer = { textDivs, textContentItemsStr: strings } as TextLayer;
    const items = strings.map(str => ({ str }));
    const progress: PdfTextProgress = { offsets: [], length: 0 };
    readPdfText(items, progress);
    const matches = findPdfText(readPdfText(items), 'o <wo', 0, 10);
    highlightPdfText(layer, progress.offsets, matches, matches[0]);
    expect(textDivs.map(div => div.textContent)).toEqual(strings);
    expect(textDivs.flatMap(div => [...div.querySelectorAll('mark.is-active')].map(mark => mark.textContent))).toEqual(['o ', '<wo']);
    expect(textDivs[1].querySelector('world')).toBeNull();
    highlightPdfText(layer, progress.offsets, []);
    expect(textDivs.some(div => div.querySelector('mark'))).toBe(false);
    expect(textDivs.map(div => div.textContent)).toEqual(strings);
  });

  it('updates active fragments in place and restores only previously marked runs', () => {
    const items = [{ str: 'Target' }, { str: '', hasEOL: true }, { str: 'phrase + Target phrase' },
      { str: ' untouched ' }, { str: 'Tail', hasEOL: true }];
    const strings = items.map(item => item.str);
    const textDivs = strings.map(text => { const span = document.createElement('span'); span.textContent = text; return span; });
    const layer = { textDivs, textContentItemsStr: strings } as TextLayer;
    const untouched = textDivs[3].firstChild;
    const progress: PdfTextProgress = { offsets: [], length: 0 };
    readPdfText(items, progress);
    const { offsets } = progress, text = readPdfText(items);
    const matches = findPdfText(text, 'Target phrase', 0, 10);
    const marks = () => textDivs.flatMap(div => [...div.querySelectorAll('mark')]);
    expect(highlightPdfText(layer, offsets, matches, matches[0])?.textContent).toBe('Target');
    const first = marks();
    expect(first.map(mark => mark.classList.contains('is-active'))).toEqual([true, true, false]);
    expect(highlightPdfText(layer, offsets, matches, matches[1])).toBe(first[2]);
    expect(marks().every((mark, i) => mark === first[i])).toBe(true);
    expect(first.map(mark => mark.classList.contains('is-active'))).toEqual([false, false, true]);

    const tail = findPdfText(text, 'Tail ', 0, 10);
    expect(highlightPdfText(layer, offsets, tail, tail[0])?.textContent).toBe('Tail');
    expect(marks()).toHaveLength(1);
    highlightPdfText(layer, offsets, []);
    expect(marks()).toHaveLength(0);
    expect(textDivs[3].firstChild).toBe(untouched);
    expect(textDivs.map(div => div.textContent)).toEqual(strings);
  });

  it('appends streamed hits without replacing earlier marks, including in the same text run', () => {
    const strings = ['Target', ' phrase. Target phrase again', ' Target phrase'];
    const textDivs = strings.map(text => document.body.appendChild(document.createElement('span')));
    textDivs.forEach((div, index) => { div.textContent = strings[index]; });
    const layer = { textDivs, textContentItemsStr: strings } as TextLayer;
    const offsets = [0, strings[0].length, strings[0].length + strings[1].length];
    const matches = findPdfText(strings.join(''), 'Target phrase', 0, 10);
    highlightPdfText(layer, offsets, matches.slice(0, 1), matches[0]);
    const existing = [...document.querySelectorAll('mark')];

    const tail = textDivs[1].lastChild!;
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(tail, 15, tail, 2);
    const text = selection.toString();
    expect(highlightPdfText(layer, offsets, matches, matches[2])?.textContent).toBe('Target phrase');
    expect(textDivs[0].querySelector('mark')).toBe(existing[0]);
    expect(textDivs[1].querySelector('mark')).toBe(existing[1]);
    expect(existing.every(mark => !mark.classList.contains('is-active'))).toBe(true);
    expect(selection.toString()).toBe(text);
    expect(selection.anchorNode === selection.getRangeAt(0).endContainer).toBe(true);
    expect(textDivs.map(div => div.textContent)).toEqual(strings);
    highlightPdfText(layer, offsets, []);
    expect(selection.toString()).toBe(text);
    expect(document.querySelectorAll('mark')).toHaveLength(0);
    expect(highlightPdfText(layer, offsets, matches.slice(0, 1), matches[2])).toBeUndefined();
    expect(highlightPdfText(layer, offsets, matches, matches[2])?.classList.contains('is-active')).toBe(true);
  });

  it('activates a selected CSS highlight when its text arrives in a later chunk', () => {
    const highlights = new Map<string, Set<StaticRange>>();
    vi.stubGlobal('CSS', { highlights });
    vi.stubGlobal('Highlight', Set);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Chrome/159');
    try {
      const prefix = 'x '.repeat(512), strings = [prefix, 'x'];
      const textDivs = strings.map(text => { const span = document.createElement('span'); span.textContent = text; return span; });
      const layer = { textDivs, textContentItemsStr: strings } as TextLayer;
      const matches = findPdfText(prefix + 'x', 'x', 0, 1_000), target = matches.at(-1);
      const offsets = [0, prefix.length];
      expect(highlightPdfRanges(layer, offsets, matches.slice(0, -1), target)?.range).toBeUndefined();
      expect(highlights.get('filens-pdf-search-active')?.size).toBe(0);
      const range = highlightPdfRanges(layer, offsets, matches, target)?.range;
      expect(range?.startContainer).toBe(textDivs[1].firstChild);
      expect(range?.toString()).toBe('x');
      expect(highlights.get('filens-pdf-search-active')?.size).toBe(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it('finds unrendered pages, counts all results, wraps navigation and copies state safely', async () => {
    const { session, host } = await open(Array.from({ length: 80 }, (_, index) => [1, 79].includes(index) ? 'Needle' : 'Other text'));
    try {
      await session.find('needle');
      expect(session.getState().search).toMatchObject({ total: 2, pagesScanned: 80, pageCount: 80, activeIndex: 0, searching: false, truncated: false });
      expect(session.getState().pageIndex).toBe(1);
      session.findNext(true);
      await vi.waitFor(() => expect(host.querySelector('.pdfv-page-slot[data-page-index="79"] mark.is-active')?.textContent).toBe('Needle'));
      expect(host.querySelectorAll('canvas').length).toBeLessThanOrEqual(2);
      session.findNext(); expect(session.getState().pageIndex).toBe(1);
      const snapshot = session.getState(); snapshot.search!.total = 900;
      expect(session.getState().search?.total).toBe(2);
      await session.find('');
      expect(session.getState().search).toMatchObject({ query: '', total: 0, activeIndex: -1 });
      expect(host.querySelector('mark')).toBeNull();
    } finally { session.destroy(); }
  });

  it('opens mapped text streams for offscreen pages and loads page geometry when navigating to a hit', async () => {
    const { session, pages, getPage, pdf, host } = await open(['Opening', 'Other', 'Another', 'Far needle']);
    const pending = heldText();
    const sendWithStream = vi.fn((_action: string, { pageIndex }: { pageIndex: number }) => pages[pageIndex].streamTextContent());
    pdf._transport = { messageHandler: { sendWithStream }, pagesMapper: { getPageId: (number: number) => number + 10 } };
    vi.spyOn(PagesMapper.instance, 'getPageId');
    pages[3].streamTextContent.mockReturnValueOnce(pending.stream);
    getPage.mockClear();
    try {
      const search = session.find('missing');
      await vi.waitFor(() => expect(pending.stream.locked).toBe(true));
      expect(sendWithStream).toHaveBeenCalledWith('GetTextContent', expect.objectContaining({ pageId: 13, pageIndex: 3, filensSearch: true }),
        expect.objectContaining({ highWaterMark: 100 }));
      expect(PagesMapper.instance.getPageId).not.toHaveBeenCalled();
      expect(getPage).not.toHaveBeenCalledWith(4);
      await session.find('');
      await search;
      expect(pending.cancel).toHaveBeenCalledOnce();
      await session.find('needle');
      await vi.waitFor(() => expect(host.querySelector('.pdfv-page-slot[data-page-index="3"] mark.is-active')?.textContent).toBe('needle'));
      expect(getPage).toHaveBeenCalledWith(4);
    } finally { session.destroy(); }
  });

  it.each([false, true])('publishes visible hits before a held page and keeps explicit match navigation (%s)', async navigated => {
    const { session, host, pages, getPage } = await open(['Opening', 'Earlier needle', 'Visible needle']);
    let resume!: () => void;
    const held = new Promise<typeof pages[number]>(resolve => { resume = () => resolve(pages[1]); });
    try {
      session.goToPage(2);
      await vi.waitFor(() => expect(host.querySelector('.pdfv-text-layer[data-rendered="true"]')?.textContent).toBe('Visible needle'));
      getPage.mockImplementation(index => index === 2 ? held : Promise.resolve(pages[index - 1]));
      const result = session.find('needle');
      await vi.waitFor(() => expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 2, searching: true }));
      expect(session.getState().pageIndex).toBe(2);
      expect(host.querySelector('mark.is-active')?.textContent).toBe('needle');
      if (navigated) session.findNext();
      resume();
      await result;
      expect(session.getState()).toMatchObject({ pageIndex: navigated ? 2 : 1,
        search: { total: 2, pagesScanned: 3, activeIndex: navigated ? 1 : 0, searching: false } });
      expect(pages[2].streamTextContent).toHaveBeenCalledOnce();
      session.findNext();
      expect(session.getState().pageIndex).toBe(navigated ? 1 : 2);
    } finally { resume(); session.destroy(); }
  });

  it('adds newly rendered visible pages in order while both search reads wait', async () => {
    const { session, host, pages, getPage } = await open(['Opening', 'Held needle', 'Blocked page', 'Second needle', 'Last needle']);
    let resume!: () => void;
    const held = new Promise<void>(resolve => { resume = resolve; });
    try {
      getPage.mockImplementation(async index => {
        if (index === 2 || index === 3) await held;
        return pages[index - 1];
      });
      const result = session.find('needle');
      await vi.waitFor(() => expect(getPage).toHaveBeenCalledWith(3));
      expect(session.getState().search).toMatchObject({ total: 0, pagesScanned: 1, searching: true });
      session.goToPage(4);
      await vi.waitFor(() => expect(host.querySelector('.pdfv-page-slot[data-page-index="4"] mark.is-active')?.textContent).toBe('needle'));
      session.findNext();
      session.goToPage(3);
      await vi.waitFor(() => expect(host.querySelector('.pdfv-page-slot[data-page-index="3"] mark')?.textContent).toBe('needle'));
      expect(session.getState().search).toMatchObject({ total: 2, activeIndex: 1, pagesScanned: 3, searching: true });
      resume();
      await result;
      expect(session.getState().search).toMatchObject({ total: 3, activeIndex: 2, pagesScanned: 5, searching: false });
      expect(pages[3].streamTextContent).toHaveBeenCalledOnce();
      expect(pages[4].streamTextContent).toHaveBeenCalledOnce();
      session.findNext();
      expect(session.getState().pageIndex).toBe(1);
    } finally { resume(); session.destroy(); }
  });

  it('keeps the first 10,000 matches in document order when earlier results displace visible hits', async () => {
    const { session, host, pages, getPage } = await open(['x '.repeat(PDF_SEARCH_MATCH_LIMIT - 1), 'x x', 'Later x']);
    let resume!: () => void;
    const held = new Promise<typeof pages[number]>(resolve => { resume = () => resolve(pages[0]); });
    const later = heldText();
    try {
      session.goToPage(1);
      await vi.waitFor(() => expect(host.querySelector('.pdfv-text-layer[data-rendered="true"]')?.textContent).toBe('x x'));
      getPage.mockImplementation(index => index === 1 ? held : Promise.resolve(pages[index - 1]));
      pages[2].streamTextContent.mockReturnValueOnce(later.stream);
      const result = session.find('x');
      await vi.waitFor(() => expect(later.stream.locked).toBe(true));
      expect(session.getState().search).toMatchObject({ total: 2, pagesScanned: 1, searching: true });
      session.findNext();
      expect(host.querySelectorAll('mark')).toHaveLength(2);
      expect(host.querySelectorAll('mark')[1].classList.contains('is-active')).toBe(true);
      resume();
      await result;
      expect(session.getState()).toMatchObject({ pageIndex: 1,
        search: { total: PDF_SEARCH_MATCH_LIMIT, pagesScanned: 2, activeIndex: PDF_SEARCH_MATCH_LIMIT - 1, truncated: true, searching: false } });
      expect(host.querySelectorAll('mark')).toHaveLength(1);
      expect(host.querySelector('mark.is-active')?.textContent).toBe('x');
      expect(later.cancel).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortException' }));
      expect(later.stream.locked).toBe(false);
    } finally { resume(); session.destroy(); }
  });

  it('waits for earlier pages when an offscreen page reaches the result limit first', async () => {
    const { session, pages, getPage } = await open(['Opening', 'First x', 'Later x']);
    let resume!: () => void;
    const held = new Promise<typeof pages[number]>(resolve => { resume = () => resolve(pages[1]); });
    try {
      getPage.mockImplementation(index => index === 2 ? held : Promise.resolve(pages[index - 1]));
      pages[2].streamTextContent.mockReturnValueOnce(textStream([{ str: 'x '.repeat(PDF_SEARCH_MATCH_LIMIT + 1) }]));
      const result = session.find('x');
      await vi.waitFor(() => expect(session.getState()).toMatchObject({ pageIndex: 2,
        search: { total: PDF_SEARCH_MATCH_LIMIT, pagesScanned: 2, truncated: true, searching: true } }));
      resume();
      await result;
      expect(session.getState()).toMatchObject({ pageIndex: 1,
        search: { total: PDF_SEARCH_MATCH_LIMIT, activeIndex: 0, pagesScanned: 3, truncated: true, searching: false } });
    } finally { resume(); session.destroy(); }
  });

  it.each(['replace', 'clear', 'destroy'])('cancels both pending text streams when asked to %s the search', async action => {
    const { session, pages } = await open(['First page', 'old new', 'Last page']);
    const streams = [heldText(), heldText()];
    try {
      for (const [i, { stream }] of streams.entries()) pages[i + 1].streamTextContent.mockReturnValueOnce(stream);
      const old = session.find('old');
      await vi.waitFor(() => expect(streams.every(({ stream }) => stream.locked)).toBe(true));
      if (action === 'destroy') session.destroy();
      else await session.find(action === 'replace' ? 'new' : '');
      await old;
      for (const { cancel, stream } of streams) {
        expect(cancel).toHaveBeenCalledOnce();
        expect(cancel).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortException' }));
        expect(stream.locked).toBe(false);
      }
      expect(session.getState().search).toMatchObject(action === 'replace'
        ? { query: 'new', total: 1, searching: false } : { query: '', total: 0, searching: false });
    } finally { session.destroy(); }
  });

  it('batches progress and settles when search is cleared during a page lookup', async () => {
    const { session, pages, getPage } = await open([...Array(40).fill('Other text'), 'Needle']);
    let rejectPage!: (error: Error) => void;
    const held = new Promise<never>((_, reject) => { rejectPage = reject; });
    const progress: number[] = [];
    session.on('statechange', state => { if (state.search?.searching) progress.push(state.search.pagesScanned); });
    try {
      vi.spyOn(performance, 'now').mockReturnValue(0);
      getPage.mockImplementation(index => index === 41 ? held : Promise.resolve(pages[index - 1]));
      const search = session.find('needle');
      await vi.waitFor(() => expect(progress).toEqual([0, 40]));
      expect(getPage).toHaveBeenCalledWith(41);
      await session.find('');
      await search;
      rejectPage(new Error('Late page error'));
      expect(session.getState().search).toMatchObject({ query: '', total: 0, searching: false });
      expect(session.getState().search?.error).toBeUndefined();
    } finally { session.destroy(); }
  });

  it('keeps matches and offsets across PDF text stream chunks', async () => {
    const { session, host, pages } = await open(['Other text', 'Hello world']);
    try {
      pages[1].streamTextContent.mockReturnValueOnce(textStream([{ str: 'Hello', hasEOL: true }], [{ str: 'world' }]));
      await session.find('lo world');
      expect(session.getState().search).toMatchObject({ total: 1, activeIndex: 0, pagesScanned: 2 });
      await vi.waitFor(() => expect(host.querySelector('mark.is-active')?.textContent).toBe('lo world'));
    } finally { session.destroy(); }
  });

  it('publishes hits from a pending search stream and preserves the selected hit on completion', async () => {
    const { session, pages } = await open(['Other text', 'Needle and needle Needle']);
    const held = heldText({ str: 'Needle and needle ' });
    try {
      pages[1].streamTextContent.mockReturnValueOnce(held.stream).mockReturnValueOnce(heldText().stream);
      const search = session.find('needle');
      await vi.waitFor(() => expect(session.getState().search).toMatchObject({ total: 2, pagesScanned: 1, searching: true }));
      session.findNext();
      expect(session.getState().search?.activeIndex).toBe(1);
      held.finish({ str: 'Needle' });
      await search;
      expect(session.getState().search).toMatchObject({ total: 3, pagesScanned: 2, activeIndex: 1, searching: false });
    } finally { session.destroy(); }
  });

  it('retains earlier hits when a pending page stream fails', async () => {
    const { session, pages } = await open(['Other text', 'Needle']);
    const held = heldText({ str: 'Needle' });
    try {
      pages[1].streamTextContent.mockReturnValueOnce(held.stream).mockReturnValueOnce(heldText().stream);
      const search = session.find('needle');
      await vi.waitFor(() => expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 1, searching: true }));
      held.fail(new Error('Missing tail'));
      await search;
      expect(session.getState().search).toMatchObject({ total: 1, activeIndex: 0, pagesScanned: 2, searching: false,
        error: 'PDF page 2: Missing tail' });
      expect(held.stream.locked).toBe(false);
    } finally { session.destroy(); }
  });

  it('cancels a pending prefix after earlier results confirm the document-order limit', async () => {
    const { session, pages } = await open(['', '', 'x x']);
    const earlier = heldText(), later = heldText({ str: 'x x' });
    try {
      pages[1].streamTextContent.mockReturnValueOnce(earlier.stream);
      pages[2].streamTextContent.mockReturnValueOnce(later.stream).mockReturnValueOnce(heldText().stream);
      const search = session.find('x');
      await vi.waitFor(() => expect(session.getState().search).toMatchObject({ total: 2, pagesScanned: 1, searching: true }));
      session.findNext(true);
      session.findNext();
      earlier.finish({ str: 'x '.repeat(PDF_SEARCH_MATCH_LIMIT - 1) });
      await search;
      expect(session.getState().search).toMatchObject({ total: PDF_SEARCH_MATCH_LIMIT,
        activeIndex: PDF_SEARCH_MATCH_LIMIT - 1, pagesScanned: 3, truncated: true, searching: false });
      expect(later.cancel).toHaveBeenCalledOnce();
      expect(later.stream.locked).toBe(false);
    } finally { session.destroy(); }
  });

  it('releases the cutoff page when earlier results prove its unread tail cannot contribute', async () => {
    const { session, pages } = await open(['', 'Earlier page', 'Cutoff page', 'Beyond cutoff']);
    const earlier = heldText(), cutoff = heldText({ str: 'x '.repeat(4_500) });
    try {
      pages[1].streamTextContent.mockReturnValueOnce(earlier.stream);
      pages[2].streamTextContent.mockReturnValueOnce(cutoff.stream).mockReturnValueOnce(heldText().stream);
      const search = session.find('x');
      await vi.waitFor(() => expect(session.getState().search).toMatchObject({ total: 4_500, searching: true }));
      session.findNext(true);
      earlier.push({ str: 'x '.repeat(6_501) });
      await vi.waitFor(() => expect(cutoff.cancel).toHaveBeenCalledOnce());
      expect(cutoff.stream.locked).toBe(false);
      expect(earlier.stream.locked).toBe(true);
      expect(earlier.cancel).not.toHaveBeenCalled();
      expect(pages[3].streamTextContent).not.toHaveBeenCalled();
      expect(session.getState().search).toMatchObject({ total: PDF_SEARCH_MATCH_LIMIT, searching: true, pagesScanned: 2, truncated: true });
      earlier.finish({ str: 'x' });
      await search;
      expect(session.getState().search).toMatchObject({ total: PDF_SEARCH_MATCH_LIMIT, searching: false, pagesScanned: 3, truncated: true });
      expect(session.getState().search?.error).toBeUndefined();
    } finally { session.destroy(); }
  });

  it.each([[false, false], [true, false], [false, true], [false, null]] as const)(
    'reuses offscreen text and empty pages only for ordinary PDFs (sensitive=%s, encrypted=%s)', async (sensitive, encrypted) => {
    const { session, pages, getPage, pdf } = await open(['Opening page', [[{ str: 'Prefix', hasEOL: true }], [{ str: '世界 😀' }]], ''],
      sensitive, encrypted, 'https://example.test/find.pdf');
    try {
      await session.find('missing');
      getPage.mockClear();
      await session.find('other absent');
      const cache = !sensitive && encrypted === false;
      expect(pages[1].streamTextContent).toHaveBeenCalledTimes(cache ? 1 : 2);
      expect(pages[2].streamTextContent).toHaveBeenCalledTimes(cache ? 1 : 2);
      expect(getPage.mock.calls.filter(([page]) => page === 2)).toHaveLength(cache ? 0 : 1);
      expect(pdf.getMetadata).not.toHaveBeenCalled();
      await session.find('FIX 世界 😀');
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 3, activeIndex: 0 });

      pages[1].streamTextContent.mockImplementation(() => textStream([{ str: 'Replacement text' }]));
      pages[2].streamTextContent.mockImplementation(() => textStream([{ str: 'Recovered from a blank page' }]));
      const destroy = vi.fn(async () => undefined);
      vi.mocked(getDocument).mockReturnValueOnce({ destroy, promise: Promise.resolve({ numPages: 3, destroy, getPage }) } as never);
      const source = new Uint8Array([1]);
      await session.load(source, { descriptor: { source } });
      await session.find('FIX 世界 😀');
      expect(session.getState().search).toMatchObject({ total: 0, pagesScanned: 3 });
      await session.find('Replacement');
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 3 });
      await session.find('Recovered from a blank page');
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 3 });
    } finally { session.destroy(); }
  });

  it('keeps a bounded set of short pages and does not reuse incomplete text', async () => {
    const shortPage = '漢'.repeat(32_768);
    const { session, pages } = await open(['Opening page', 'needle', shortPage + 'x', ...Array<string>(36).fill(shortPage)]);
    try {
      const cancelling = heldText({ str: 'incomplete' }), other = heldText();
      pages[1].streamTextContent.mockReturnValueOnce(cancelling.stream);
      pages[2].streamTextContent.mockReturnValueOnce(other.stream);
      const scan = session.find('absent');
      await vi.waitFor(() => expect(cancelling.stream.locked && other.stream.locked).toBe(true));
      await session.find('');
      await scan;
      expect(cancelling.cancel).toHaveBeenCalledOnce();

      await session.find('missing');
      await session.find('another missing term');
      expect(pages[1].streamTextContent).toHaveBeenCalledTimes(2);
      expect(pages[2].streamTextContent).toHaveBeenCalledTimes(3);
      expect(pages.slice(3).filter(page => page.streamTextContent.mock.calls.length === 1)).toHaveLength(35);
      await session.find('needle');
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: pages.length });
    } finally { session.destroy(); }
  });

  it('fits more complete pages in the search cache and preserves every UTF-16 unit', async () => {
    const text = 'English text '.repeat(2_500);
    const { session, pages } = await open(['Opening page', ...Array<string>(40).fill(text),
      '\ufeffStart ' + text + '世界 😀', text + ' Raw \ud800 surrogate']);
    try {
      await session.find('missing');
      await session.find('still absent');
      expect(session.getState().search).toMatchObject({ total: 0, pagesScanned: pages.length });
      for (const page of pages.slice(1)) expect(page.streamTextContent).toHaveBeenCalledOnce();
      for (const query of ['\ufeffStart', '世界 😀', 'Raw \ud800 surrogate']) {
        await session.find(query);
        expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: pages.length });
      }
    } finally { session.destroy(); }
  });

  it('reuses short offscreen pages past the former 4096-page limit', async () => {
    const { session, pages } = await open(['Opening page', ...Array<string>(4351).fill('Short page')]);
    try {
      await session.find('missing');
      await session.find('still absent');
      expect(session.getState().search).toMatchObject({ total: 0, pagesScanned: pages.length });
      expect(pages.at(-1)?.streamTextContent).toHaveBeenCalledOnce();
    } finally { session.destroy(); }
  });

  it('uses one cache allocation for textless pages in a group and respects the shared budget', async () => {
    const budget = 1152 * 1024, entryCost = 32, emptyGroupCost = 96;
    const fullPage = '漢'.repeat(32_768);
    const pagesBeforeEmpty = 35;
    const opening = 'Opening page';
    const nonemptyCost = opening.length + entryCost + pagesBeforeEmpty * (fullPage.length + entryCost);
    const lastPage = '界'.repeat(budget - nonemptyCost - entryCost - emptyGroupCost);
    const firstEmpty = pagesBeforeEmpty + 2;
    const { host, session, pages } = await open([opening, ...Array<string>(pagesBeforeEmpty).fill(fullPage), lastPage,
      ...Array<string>(258 - firstEmpty).fill('')]);
    try {
      await vi.waitFor(() => expect(host.querySelector('.pdfv-text-layer[data-rendered="true"]')).not.toBeNull());
      const first = heldText(), second = heldText();
      pages[firstEmpty].streamTextContent.mockReturnValueOnce(first.stream);
      pages[firstEmpty + 1].streamTextContent.mockReturnValueOnce(second.stream);
      const scan = session.find('missing');
      await vi.waitFor(() => expect(session.getState().search?.pagesScanned).toBe(firstEmpty));
      first.finish();
      second.finish();
      await scan;
      await session.find('still absent');
      expect(session.getState().search).toMatchObject({ total: 0, pagesScanned: pages.length });
      expect(pages.slice(firstEmpty, 256).every(page => page.streamTextContent.mock.calls.length === 1)).toBe(true);
      expect(pages.slice(256).map(page => page.streamTextContent.mock.calls.length)).toEqual([2, 2]);
    } finally { session.destroy(); }
  });

  it('counts cached runs of textless pages while preserving matches across bitmap boundaries', async () => {
    const hits = [31, 32, 63, 64, 255, 256, 511, 512, 1026];
    const texts = Array<string | TextRun[][]>(1027).fill('');
    for (const page of hits) texts[page] = 'needle';
    texts[448] = [[{ str: '' }]];
    const { host, session, pages } = await open(texts);
    try {
      await session.find('missing');
      session.goToPage(448);
      const displayed = '.pdfv-page-slot[data-page-index="448"] .pdfv-text-layer[data-rendered="true"]';
      await vi.waitFor(() => expect(host.querySelector(displayed)).not.toBeNull());
      const reads = pages.map(page => page.streamTextContent.mock.calls.length);
      const offsets = vi.spyOn(session as unknown as { searchMatchOffset(page: number): number }, 'searchMatchOffset');

      await session.find('needle');
      expect(session.getState().search).toMatchObject({ total: hits.length, pagesScanned: pages.length });
      expect(pages.map(page => page.streamTextContent.mock.calls.length)).toEqual(reads);
      expect(offsets).toHaveBeenCalledWith(448);
      expect(offsets.mock.calls.length).toBeLessThan(40);
      for (const page of hits) {
        expect(session.getState().pageIndex).toBe(page);
        session.findNext();
      }
      expect(session.getState().pageIndex).toBe(hits[0]);
    } finally { session.destroy(); }
  });

  it('counts cached textless runs before a visible page reaches the search limit', async () => {
    const cutoff = 257;
    const { host, session, pages } = await open([...Array<string>(cutoff).fill(''),
      'x '.repeat(PDF_SEARCH_MATCH_LIMIT + 1), 'later x']);
    try {
      await session.find('missing');
      session.goToPage(cutoff);
      const displayed = `.pdfv-page-slot[data-page-index="${cutoff}"] .pdfv-text-layer[data-rendered="true"]`;
      await vi.waitFor(() => expect(host.querySelector(displayed)).not.toBeNull());
      const reads = pages.map(page => page.streamTextContent.mock.calls.length);

      await session.find('x');
      expect(session.getState().search).toMatchObject({ total: PDF_SEARCH_MATCH_LIMIT, pagesScanned: cutoff + 1,
        truncated: true, searching: false });
      expect(pages.map(page => page.streamTextContent.mock.calls.length)).toEqual(reads);
    } finally { session.destroy(); }
  });

  it.each(['cancel', 'error'])('reopens a page with an empty prefix after %s', async interruption => {
    const { session, pages } = await open(['Opening page', 'recovered text']);
    const held = heldText();
    pages[1].streamTextContent.mockReturnValueOnce(held.stream);
    try {
      const scan = session.find('absent');
      await vi.waitFor(() => expect(held.stream.locked).toBe(true));
      if (interruption === 'cancel') await session.find('');
      else held.fail(new Error('Range interrupted'));
      await scan;
      await session.find('recovered text');
      expect(pages[1].streamTextContent).toHaveBeenCalledTimes(2);
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 2 });
    } finally { session.destroy(); }
  });

  it('finds text beyond a previous query cutoff', async () => {
    const { session } = await open(['Opening page', [[{ str: 'x '.repeat(PDF_SEARCH_MATCH_LIMIT + 1) }], [{ str: 'late phrase' }]]]);
    try {
      await session.find('x');
      expect(session.getState().search).toMatchObject({ total: PDF_SEARCH_MATCH_LIMIT, truncated: true });
      await session.find('late phrase');
      expect(session.getState().search).toMatchObject({ total: 1, truncated: false });
    } finally { session.destroy(); }
  });

  it('reuses complete selection runs across line breaks and matches a trailing separator', async () => {
    const { session, host, pages, getPage } = await open([[[{ str: 'Préfixe' }, { str: '', hasEOL: true }],
      [{ str: '世界 😀 tail', hasEOL: true }]]]);
    try {
      await vi.waitFor(() => expect(host.querySelector('.pdfv-text-layer[data-rendered="true"]')).not.toBeNull());
      getPage.mockClear();
      await session.find('FIXE 世界 😀');
      expect(session.getState().search?.total).toBe(1);
      expect([...host.querySelectorAll('mark.is-active')].map(mark => mark.textContent)).toEqual(['fixe', '世界 😀']);
      await session.find('tail ');
      expect(session.getState().search?.total).toBe(1);
      expect(host.querySelector('mark.is-active')?.textContent).toBe('tail');
      expect(pages[0].streamTextContent).toHaveBeenCalledOnce();
      expect(getPage).not.toHaveBeenCalled();
    } finally { session.destroy(); }
  });

  it.each([[false, false], [true, false], [false, true], [false, null]] as const)(
    'reuses selection text after a distant jump only for an ordinary PDF (sensitive=%s, encrypted=%s)', async (sensitive, encrypted) => {
      const { host, session, pages } = await open([[[{ str: '\ufeffPrefix', hasEOL: true }, { str: '', hasEOL: true }],
        [{ str: '世界 😀 tail', hasEOL: true }]], ...Array<string>(8).fill('Other page')], sensitive, encrypted,
        'https://example.test/selection.pdf');
      try {
        await vi.waitFor(() => expect(host.querySelector('.pdfv-text-layer[data-rendered="true"]')).not.toBeNull());
        await session.find('absent');
        session.goToPage(8);
        await vi.waitFor(() => expect(host.querySelector('.pdfv-page-slot[data-page-index="0"]')).toBeNull());
        await session.find('still absent');
        expect(pages[0].streamTextContent).toHaveBeenCalledTimes(!sensitive && encrypted === false ? 1 : 2);
        await session.find('Prefix  世界 😀');
        expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 9, activeIndex: 0 });
        await vi.waitFor(() => expect([...host.querySelectorAll('mark.is-active')].map(mark => mark.textContent))
          .toEqual(['Prefix', '世界 😀']));
      } finally { session.destroy(); }
    });

  it('reuses text from a selection stream that completes during a search', async () => {
    const { host, session, pages } = await open(['Other page', 'Hello world', ...Array<string>(7).fill('Other page')]);
    const held = heldText({ str: 'Hello', hasEOL: true });
    try {
      pages[1].streamTextContent.mockReturnValueOnce(held.stream);
      session.goToPage(1);
      await vi.waitFor(() => expect(host.querySelector('.pdfv-page-slot[data-page-index="1"] .pdfv-text-layer')?.textContent)
        .toBe('Hello'));
      const first = session.find('absent');
      await vi.waitFor(() => expect(session.getState().search).toMatchObject({ searching: true, pagesScanned: 8 }));
      held.finish({ str: 'world' });
      await first;
      session.goToPage(8);
      await vi.waitFor(() => expect(host.querySelector('.pdfv-page-slot[data-page-index="1"]')).toBeNull());
      await session.find('still absent');
      expect(pages[1].streamTextContent).toHaveBeenCalledOnce();
      await session.find('lo world');
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 9, activeIndex: 0 });
    } finally { session.destroy(); }
  });

  it('reopens an evicted selection page when a previous search stopped in its prefix', async () => {
    const { host, session, pages } = await open([[[{ str: 'x '.repeat(PDF_SEARCH_MATCH_LIMIT + 1) }], [{ str: 'late anchor' }]],
      ...Array<string>(8).fill('Other page')]);
    try {
      await vi.waitFor(() => expect(host.querySelector('.pdfv-text-layer[data-rendered="true"]')).not.toBeNull());
      await session.find('x');
      expect(session.getState().search).toMatchObject({ total: PDF_SEARCH_MATCH_LIMIT, truncated: true });
      session.goToPage(8);
      await vi.waitFor(() => expect(host.querySelector('.pdfv-page-slot[data-page-index="0"]')).toBeNull());
      await session.find('still absent');
      expect(pages[0].streamTextContent).toHaveBeenCalledTimes(2);
      await session.find('late anchor');
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 9, truncated: false });
    } finally { session.destroy(); }
  });

  it('shares pending selection runs with a replacement search and keeps offsets across the live boundary', async () => {
    const { host, session, pages } = await open(['Other page', 'Hello world']);
    const held = heldText({ str: 'Hello', hasEOL: true });
    try {
      pages[1].streamTextContent.mockReturnValueOnce(held.stream);
      session.goToPage(1);
      await vi.waitFor(() => expect(host.querySelector('.pdfv-text-layer')?.textContent).toBe('Hello'));
      const first = session.find('absent');
      await vi.waitFor(() => expect(session.getState().search).toMatchObject({ searching: true, pagesScanned: 1 }));
      await session.find('');
      await first;
      expect(held.stream.locked).toBe(true);
      expect(held.cancel).not.toHaveBeenCalled();
      const second = session.find('lo world');
      await vi.waitFor(() => expect(session.getState().search).toMatchObject({ searching: true, pagesScanned: 1 }));
      expect(pages[1].streamTextContent).toHaveBeenCalledOnce();
      held.finish({ str: 'world' });
      await second;
      expect(pages[1].streamTextContent).toHaveBeenCalledOnce();
      expect(session.getState().search).toMatchObject({ total: 1, activeIndex: 0, searching: false });
      expect([...host.querySelectorAll('mark.is-active')].map(mark => mark.textContent)).toEqual(['lo', 'world']);
      expect(held.stream.locked).toBe(false);
    } finally { session.destroy(); }
  });

  it('falls back to page text when pending selection is evicted without counting the same match twice', async () => {
    const { host, session, pages } = await open(['Other page', 'One needle', 'Final page']);
    const held = heldText({ str: 'One needle' });
    try {
      pages[1].streamTextContent.mockReturnValueOnce(held.stream);
      session.goToPage(1);
      await vi.waitFor(() => expect(host.querySelector('.pdfv-text-layer')?.textContent).toBe('One needle'));
      const search = session.find('needle');
      await vi.waitFor(() => expect(session.getState().search).toMatchObject({ total: 1, searching: true, pagesScanned: 2 }));
      expect(host.querySelector('mark.is-active')?.textContent).toBe('needle');
      session.goToPage(2);
      await search;
      expect(held.cancel).toHaveBeenCalledOnce();
      expect(pages[1].streamTextContent.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 3, searching: false });
    } finally { session.destroy(); }
  });

  it('stops a search at the confirmed limit while its shared selection reader stays pending', async () => {
    const { host, session, pages } = await open(['Other page', 'needle']);
    const held = heldText({ str: 'x '.repeat(PDF_SEARCH_MATCH_LIMIT + 1) });
    try {
      pages[1].streamTextContent.mockReturnValueOnce(held.stream);
      session.goToPage(1);
      await vi.waitFor(() => expect(host.querySelector('.pdfv-text-layer')?.textContent).toContain('x'));
      await session.find('x');
      expect(session.getState().search).toMatchObject({ total: PDF_SEARCH_MATCH_LIMIT, truncated: true, searching: false });
      expect(pages[1].streamTextContent).toHaveBeenCalledOnce();
      expect(held.stream.locked).toBe(true);
      expect(held.cancel).not.toHaveBeenCalled();
    } finally { session.destroy(); }
  });

  it('searches past the PDF.js selection limit using the source stream', async () => {
    selectionLimit.runs = 1;
    const { session, host, pages } = await open([[[{ str: 'visible text' }, { str: 'offscreen result' }]]]);
    try {
      await vi.waitFor(() => expect(host.querySelector('.pdfv-text-layer[data-rendered="true"]')?.textContent).toBe('visible text'));
      await session.find('offscreen result');
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 1 });
      expect(pages[0].streamTextContent).toHaveBeenCalledTimes(2);
    } finally { session.destroy(); }
  });

  it('yields and cancels inside a single large rendered run', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now += 20);
    const controller = new AbortController();
    const text = 'x'.repeat(180_000) + 'needle';
    const matcher = vi.fn(compilePdfTextMatcher('needle')(0, 10));
    const scan = matchPdfTextRuns([text], [0], text.length, matcher, 10, controller.signal);
    expect(matcher.mock.calls.map(([block]) => block.length)).toEqual([PDF_SEARCH_TEXT_BATCH_UNITS]);
    controller.abort();
    await expect(scan).rejects.toMatchObject({ name: 'AbortError' });
    expect(matcher).toHaveBeenCalledOnce();
  });

  it('bounds worker text batches and matches across split surrogate and line boundaries', async () => {
    const prefix = 'x'.repeat(PDF_SEARCH_TEXT_BATCH_UNITS - 1);
    const items = [{ str: prefix + '😀Non-', hasEOL: true }, { str: 'negative' }];
    expect(readPdfText(items, PDF_SEARCH_TEXT_BATCH_UNITS)).toBeUndefined();
    expect(readPdfText([{ str: 'a', hasEOL: true }, { str: 'b' }], 3)).toBe('a\nb');
    const matcher = vi.fn(compilePdfTextMatcher('😀nonnegative')(3, 10));
    const matches = await scanPdfText(pdfTextRuns(items), matcher, 10, new AbortController().signal);
    expect(matcher.mock.calls.map(([block]) => block.length)).toEqual([PDF_SEARCH_TEXT_BATCH_UNITS, 14]);
    expect(matches).toEqual([{ pageIndex: 3, start: prefix.length, end: prefix.length + 15 }]);
  });

  it.each([
    { query: 'aa', chunks: ['xA', 'aa', 'aAA', 'aA'], offsets: [[1, 3], [3, 5], [5, 7], [7, 9]] },
    { query: 'ab', chunks: ['😀', 'a', '😀ab'], offsets: [[5, 7]] },
    { query: '😀a', chunks: ['x\uD83D', '\uDE00A\uD83D', '\uDE00a'], offsets: [[1, 4], [4, 7]] },
    { query: '\uD83D', chunks: ['x\uD83D', '\uDE00\uD83D'], offsets: [[3, 4]] },
    { query: 'nonnegative', chunks: ['😀Non-', '\n', 'Neg', 'ative non-negative non\nnegative'], offsets: [[2, 15]] },
    { query: 'word', chunks: ['pre-', '\nwor', 'd-\nwo', 'rd'], offsets: [[5, 9], [11, 15]] },
    { query: 'kite', chunks: ['Ki-', '\n', 'Te'], offsets: [[0, 6]] },
    { query: ' bcd', chunks: ['a-', '\nbcd'], offsets: [[2, 6]] },
    { query: 'cross-platform', chunks: ['cross-', '\nplatform cross-platform'], offsets: [[0, 15], [16, 30]] },
    { query: 'typeset', chunks: ['ty\u00ad', 'pe\u2010', '\nset'], offsets: [[0, 10]] },
    { query: 'non- negative', chunks: ['non-', '\n', 'negative'], offsets: [[0, 13]] },
    { query: 'PDF 2', chunks: ['PD-', '\nF 2 PDF-', '\n2'], offsets: [[0, 7]] }
  ])('preserves non-overlapping UTF-16 offsets across split chunks ($chunks)', ({ query, chunks, offsets }) => {
    const match = compilePdfTextMatcher(query)(2, 100);
    for (const chunk of chunks) match(chunk);
    expect(match('', true)).toEqual(offsets.map(([start, end]) => ({ pageIndex: 2, start, end })));
  });

  it('keeps chunk tails and offsets independent for interleaved pages of one query', () => {
    const createMatcher = compilePdfTextMatcher('[😀]');
    const first = createMatcher(2, 1), second = createMatcher(8, 2);
    expect(first('before [\uD83D')).toEqual([]);
    expect(second('[😀]')).toEqual([{ pageIndex: 8, start: 0, end: 4 }]);
    expect(first('\uDE00]')).toEqual([{ pageIndex: 2, start: 7, end: 11 }]);
    expect(second(' extra [😀]', true)).toEqual([
      { pageIndex: 8, start: 0, end: 4 }, { pageIndex: 8, start: 11, end: 15 }
    ]);
  });

  it('matches long literal phrases across chunks, with overlapping prefixes and Unicode case folding', () => {
    const padding = 16_384;
    const phrase = 'a'.repeat(padding) + '[Kſςᾀﬅ𐐀]';
    const source = 'A'.repeat(padding * 2) + '[ksΣᾈﬆ𐐨]';
    const createMatcher = compilePdfTextMatcher(phrase);
    const find = createMatcher(7, 2), other = createMatcher(9, 1);
    for (let start = 0; start < source.length; start += 31) {
      find(source.slice(start, start + 31));
      other(source.slice(start, start + 31).replace('Σ', 'İ'));
    }
    expect(other('', true)).toEqual([]);
    expect(find('', true)).toEqual([{ pageIndex: 7, start: padding, end: source.length }]);
    expect(find(source)).toEqual([{ pageIndex: 7, start: padding, end: source.length },
      { pageIndex: 7, start: source.length + padding, end: source.length * 2 }]);
  });

  it('keeps ordinary line separators in a long literal query', () => {
    const prefix = 'x'.repeat(3_000);
    expect(findPdfText(prefix + '\nend', prefix + ' end', 0, 10)).toEqual([{ pageIndex: 0, start: 0, end: 3004 }]);
    expect(findPdfText('top-\n' + prefix, ' ' + prefix, 0, 10)).toEqual([{ pageIndex: 0, start: 4, end: 3005 }]);
  });

  it.each([2044, 2045, 4096])('finds a phrase with %s repeated letters across typeset wraps', count => {
    const head = 'a'.repeat(count), query = head + 'kite';
    const before = '😀near ', first = head + '\u00adKi-\nTe', second = head + '\u2010\nki\u00ad\nte';
    const between = ' / ' + head + '-kite / near-\n';
    const match = compilePdfTextMatcher(query)(4, 10);
    for (const chunk of [before, head, '\u00ad', 'Ki-', '\n', 'Te', between, head + '\u2010', '\n', 'ki\u00ad', '\n', 'te-', '\nnext']) {
      match(chunk);
    }
    const start = before.length + first.length + between.length;
    expect(match('', true)).toEqual([
      { pageIndex: 4, start: before.length, end: before.length + first.length },
      { pageIndex: 4, start, end: start + second.length }
    ]);
  });

  it.each([1, 2, 31])('preserves UTF-16 offsets across Unicode wraps in %s-unit chunks', size => {
    const letters = '𐐨'.repeat(1200), tail = 'Étoile';
    const query = '[' + letters.toUpperCase() + tail + ']';
    const near = '[' + letters + '-étoile]';
    const first = '[' + letters.slice(0, 600) + '-\n' + letters.slice(600, 1200)
      + '\u2010\n' + letters.slice(1200) + 'é\u00adtoile]';
    const second = '[' + letters + '\u00ad\nétoile]';
    const before = '😀 ' + near + ' ';
    const source = before + first + ' / ' + second;
    const match = compilePdfTextMatcher(query)(3, 10);
    for (let start = 0; start < source.length; start += size) match(source.slice(start, start + size));
    expect(match('', true)).toEqual([
      { pageIndex: 3, start: before.length, end: before.length + first.length },
      { pageIndex: 3, start: source.length - second.length, end: source.length }
    ]);
  });

  it('does not match overlapping long phrases or lone surrogates inside a pair', () => {
    const prefix = 'x'.repeat(4_096);
    const repeated = compilePdfTextMatcher(prefix)(0, 10);
    expect(repeated(prefix.repeat(2) + 'x', true)).toEqual([
      { pageIndex: 0, start: 0, end: 4096 }, { pageIndex: 0, start: 4096, end: 8192 }
    ]);
    const lone = compilePdfTextMatcher(prefix + '\uD83D')(0, 10);
    expect(lone(prefix + '\uD83D')).toEqual([]);
    expect(lone('\uDE00' + prefix + '\uD83D')).toEqual([]);
    expect(lone('', true)).toEqual([{ pageIndex: 0, start: 4098, end: 8195 }]);
  });

  it('publishes a long hit while an earlier page is blocked and cancels on a short replacement query', async () => {
    const prefix = 'Long literal [text]. '.repeat(1_024), suffix = 'final text limit';
    const { session, pages } = await open(['Opening page', 'Earlier unavailable page',
      [[{ str: prefix.slice(0, 8_192) }], [{ str: prefix.slice(8_192) }, { str: suffix }]]]);
    const held = heldText({ str: prefix });
    pages[1].streamTextContent.mockReturnValueOnce(held.stream);
    try {
      const long = session.find((prefix + suffix).toUpperCase());
      await vi.waitFor(() => expect(session.getState().search).toMatchObject({ total: 1, searching: true, activeIndex: 0 }));
      expect(session.getState().pageIndex).toBe(2);
      expect(held.stream.locked).toBe(true);
      await session.find(suffix);
      await long;
      expect(held.cancel).toHaveBeenCalledOnce();
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 3, query: suffix, searching: false });
    } finally { session.destroy(); }
  });

  it('reports partial page failures separately from preview errors and keeps other results', async () => {
    const { session, pages } = await open(['First', 'bad', 'needle']);
    try {
      pages[1].streamTextContent.mockReturnValueOnce(new ReadableStream({ start(controller) { controller.error(new Error('Damaged text')); } }));
      await session.find('needle');
      expect(session.getState().search).toMatchObject({ total: 1, pagesScanned: 3, error: 'PDF page 2: Damaged text', searching: false });
      expect(session.getState().error).toBeNull();
    } finally { session.destroy(); }
  });

  it.each([false, true])('distinguishes an exact result limit from overflow (%s)', async truncated => {
    const { session, pages } = await open(['', '']);
    try {
      pages[1].streamTextContent.mockReturnValueOnce(textStream([{ str: 'x '.repeat(PDF_SEARCH_MATCH_LIMIT + Number(truncated)) }]));
      await session.find('x');
      expect(session.getState().search).toMatchObject({ total: PDF_SEARCH_MATCH_LIMIT, truncated, searching: false });
    } finally { session.destroy(); }
  });

  it('stops at a confirmed overflow without waiting for more text', async () => {
    const { session, pages } = await open(['', '', 'x']);
    const cancel = vi.fn(), pull = vi.fn();
    try {
      const stream = new ReadableStream({
        start(controller) { controller.enqueue({ items: [{ str: 'x '.repeat(PDF_SEARCH_MATCH_LIMIT + 1) }] }); },
        pull,
        cancel
      }, { highWaterMark: 0 });
      pages[1].streamTextContent.mockReturnValueOnce(stream);
      await session.find('x');
      expect(session.getState().search).toMatchObject({
        total: PDF_SEARCH_MATCH_LIMIT, pagesScanned: 2, searching: false, truncated: true
      });
      expect(pull).not.toHaveBeenCalled();
      expect(cancel).toHaveBeenCalledOnce();
      expect(cancel).toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortException' }));
      expect(stream.locked).toBe(false);
    } finally { session.destroy(); }
  });
});
