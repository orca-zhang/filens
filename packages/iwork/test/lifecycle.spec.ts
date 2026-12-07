import { webcrypto } from 'node:crypto';
import { PreviewPasswordError, previewModelCache } from '@filens/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIworkViewer } from '../src/viewer/create-iwork-viewer';
import { IworkPreviewSession } from '../src/preview-driver';
import type { ParsedIworkDocument, ParsedNumbersDocument, ParsedPagesDocument } from '../src/types';
import type { NumbersSheetResult } from '../src/worker/client';

const mocks = vi.hoisted(() => ({ create: vi.fn(), parse: vi.fn(), parseSheet: vi.fn(), cancel: vi.fn(), destroy: vi.fn() }));
vi.mock('../src/worker/client', () => ({ IworkWorkerClient: class {
  constructor() { mocks.create(); }
  parse = mocks.parse; parseSheet = mocks.parseSheet; cancel = mocks.cancel; destroy = mocks.destroy;
} }));

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function pages(title = 'Current'): ParsedPagesDocument {
  return { kind: 'pages', title, warnings: [], media: {}, archive: { type: 'pages', records: {}, references: { outgoing: {}, incoming: {} }, dataEntries: {}, warnings: [] },
    pages: [{ id: title, index: 0, width: 800, height: 1000, blocks: [], canvas: { id: title, title, width: 800, height: 1000,
      slide: { id: title, index: 0, title, width: 800, height: 1000, items: [], warnings: [], background: { type: 'solid', color: '#ffffff' } } } }] };
}
function numbers(): ParsedNumbersDocument {
  const canvas = pages().pages[0].canvas;
  return { kind: 'numbers', warnings: [], media: {}, archive: { ...pages().archive, type: 'numbers' },
    sheets: [0, 1].map(index => ({ id: String(index), index, name: `Sheet ${index}`, loaded: index === 0, canvas,
      tables: [{ id: 'table', item: { id: 'table', columns: [100], rows: Array.from({ length: 200 }, () => 26),
        cells: [{ row: 0, column: 0, fill: { type: 'none' }, textFrame: { paragraphs: [{ runs: [{ text: 'Cell' }] }] } }] } as any }] })) };
}
const bytes = new Uint8Array([1, 2, 3]);
const host = () => document.body.appendChild(document.createElement('div'));
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

afterEach(() => { previewModelCache.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); Object.values(mocks).forEach(mock => mock.mockReset()); document.body.replaceChildren(); });

describe('iWork parsed model reuse', () => {
  beforeEach(() => { vi.stubGlobal('crypto', webcrypto); previewModelCache.clear(); });
  const zip = () => new Uint8Array([0x50, 0x4b, 3, 4, 1]);
  it('opens a cached document without a worker and isolates mutable document and media state', async () => {
    const doc = pages(); doc.media.photo = { id: 'photo', path: 'photo.png', contentType: 'image/png', data: new Uint8Array([1, 2]) };
    mocks.parse.mockResolvedValue(doc);
    const first = createIworkViewer(host()); await first.preview(zip());
    (first.getState().document as ParsedPagesDocument).pages[0].canvas.title = 'Tab 1'; doc.media.photo.data.fill(9);
    first.destroy(); const second = createIworkViewer(host()); await second.preview(zip());
    expect(mocks.create).toHaveBeenCalledOnce(); expect(mocks.parse).toHaveBeenCalledOnce();
    const cached = second.getState().document as ParsedPagesDocument;
    expect(cached.pages[0].canvas.title).toBe('Current'); expect([...cached.media.photo.data]).toEqual([1, 2]);
    second.destroy();
  });
  it('restores the Numbers archive on the first lazy sheet after a cache hit', async () => {
    mocks.parse.mockResolvedValue(numbers()); const first = createIworkViewer(host()); await first.preview(zip()); first.destroy();
    const second = createIworkViewer(host()); await second.preview(zip());
    expect(mocks.create).toHaveBeenCalledOnce(); expect(mocks.parse).toHaveBeenCalledOnce();
    const doc = second.getState().document as ParsedNumbersDocument;
    mocks.parseSheet.mockResolvedValue({ sheet: { ...numbers().sheets[1], loaded: true } }); second.goToSheet(1);
    await vi.waitFor(() => expect(second.getState().document?.kind === 'numbers' && second.getState().document.sheets[1].loaded).toBe(true));
    expect(mocks.create).toHaveBeenCalledTimes(2); expect(mocks.parseSheet).toHaveBeenCalledWith(1, doc);
    second.destroy();
  });
  it('keys all bytes and parsing hints, bypasses opt-out, and rejects an aborted hit', async () => {
    mocks.parse.mockResolvedValue(pages()); const viewer = createIworkViewer(host());
    await viewer.preview(zip()); const changed = zip(); changed[4] = 2; await viewer.preview(changed);
    await viewer.preview(zip(), { cache: false }); expect(mocks.parse).toHaveBeenCalledTimes(3);
    const protectedSession = new IworkPreviewSession(host());
    const source = zip();
    try {
      await protectedSession.load(source, { descriptor: { source, sensitive: true } });
      expect(mocks.parse).toHaveBeenCalledTimes(4);
    } finally { protectedSession.destroy(); }
    const controller = new AbortController(); controller.abort();
    await expect(viewer.preview(zip(), { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    viewer.destroy();
  });
  it('requires the worker to reopen a document previously unlocked with a password', async () => {
    mocks.parse.mockResolvedValueOnce(pages()).mockRejectedValueOnce(new PreviewPasswordError('password_required'));
    const viewer = createIworkViewer(host());
    try {
      await viewer.preview(zip(), { password: 'test' });
      expect(mocks.parse).toHaveBeenLastCalledWith(expect.any(Uint8Array), undefined, undefined, 'test', true, undefined);
      await expect(viewer.preview(zip())).rejects.toMatchObject({ code: 'password_required' });
      expect(viewer.getState().document).toBeNull();
      expect(mocks.parse).toHaveBeenCalledTimes(2);
    } finally { viewer.destroy(); }
  });
});

describe('iWork load ownership', () => {
  it('releases protected media after viewer teardown without clearing an ordinary model', async () => {
    const ordinary = pages(), secret = pages();
    for (const doc of [ordinary, secret]) doc.media.photo = { id: 'photo', path: 'photo.png', contentType: 'image/png', data: new Uint8Array([1, 2, 3]) };
    mocks.parse.mockResolvedValueOnce(secret).mockResolvedValueOnce(ordinary);
    const viewer = createIworkViewer(host());
    await viewer.preview(bytes, { sensitive: true });
    expect([...secret.media.photo.data]).toEqual([1, 2, 3]);
    await viewer.preview(bytes);
    expect([...secret.media.photo.data]).toEqual([0, 0, 0]);
    viewer.destroy();
    expect([...ordinary.media.photo.data]).toEqual([1, 2, 3]);
  });

  it('clears a protected worker result that lands after replacement', async () => {
    const pending = deferred<ParsedIworkDocument>(), secret = pages('Obsolete');
    secret.media.photo = { id: 'photo', path: 'photo.png', contentType: 'image/png', data: new Uint8Array([2, 3]) };
    mocks.parse.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(pages());
    const viewer = createIworkViewer(host());
    const old = viewer.preview(bytes, { password: 'test' });
    await vi.waitFor(() => expect(mocks.parse).toHaveBeenCalledOnce());
    await viewer.preview(bytes);
    await old;
    pending.resolve(secret);
    await flush();
    expect([...secret.media.photo.data]).toEqual([0, 0]);
    viewer.destroy();
  });

  it('clears late media from a protected Numbers sheet when its viewer closes', async () => {
    const document = numbers(), pending = deferred<NumbersSheetResult>();
    const data = new Uint8Array([2, 3]);
    mocks.parse.mockResolvedValueOnce(document);
    mocks.parseSheet.mockReturnValueOnce(pending.promise);
    const viewer = createIworkViewer(host());
    await viewer.preview(bytes, { sensitive: true });
    viewer.goToSheet(1);
    expect(mocks.parseSheet).toHaveBeenCalledOnce();
    viewer.destroy();
    pending.resolve({ sheet: document.sheets[1], media: { photo: { id: 'photo', path: 'photo.png', contentType: 'image/png', data } } });
    await flush();
    expect([...data]).toEqual([0, 0]);
  });
  for (const failure of [false, true]) {
    it(`ignores a replaced Blob's late ${failure ? 'failure' : 'success'}`, async () => {
      const pending = deferred<ArrayBuffer>(), blob = { size: 3, arrayBuffer: vi.fn(() => pending.promise) } as unknown as Blob;
      mocks.parse.mockResolvedValue(pages());
      const viewer = createIworkViewer(host()), rendered = vi.fn(), error = vi.fn();
      viewer.on('rendered', rendered); viewer.on('error', error);
      const old = viewer.preview(blob);
      await viewer.preview(bytes);
      await old;
      if (failure) pending.reject(new Error('Obsolete read')); else pending.resolve(bytes.buffer);
      await flush();
      expect(mocks.parse).toHaveBeenCalledTimes(1); expect(rendered).toHaveBeenCalledTimes(1); expect(error).not.toHaveBeenCalled();
      expect(viewer.getState().document).toMatchObject({ title: 'Current' }); viewer.destroy();
    });
  }
  for (const action of ['replace', 'abort', 'destroy'] as const) for (const failure of [false, true]) {
    it(`ignores a late worker ${failure ? 'error' : 'result'} after ${action}`, async () => {
      const pending = deferred<ParsedIworkDocument>(); mocks.parse.mockReturnValueOnce(pending.promise).mockResolvedValue(pages());
      const container = host(), viewer = createIworkViewer(container), controller = new AbortController(), error = vi.fn(), rendered = vi.fn();
      viewer.on('error', error); viewer.on('rendered', rendered);
      const old = viewer.preview(bytes, { signal: controller.signal }).then(() => 'done', error => error.name);
      await vi.waitFor(() => expect(mocks.parse).toHaveBeenCalledTimes(1));
      if (action === 'replace') await viewer.preview(bytes); else if (action === 'abort') controller.abort(); else viewer.destroy();
      expect(await old).toBe(action === 'abort' ? 'AbortError' : 'done');
      if (failure) pending.reject(new Error('Obsolete worker error')); else pending.resolve(pages('Obsolete'));
      await flush();
      expect(error).not.toHaveBeenCalled(); expect(rendered).toHaveBeenCalledTimes(action === 'replace' ? 1 : 0);
      expect(viewer.getState().document).toEqual(action === 'replace' ? pages() : null);
      if (action !== 'replace') expect(container.querySelector('.iworkv-page-shell')).toBeNull();
      viewer.destroy();
    });
  }
  it('never reads a pre-aborted source or leaves the session loading', async () => {
    const session = new IworkPreviewSession(host()), controller = new AbortController(), arrayBuffer = vi.fn(); controller.abort();
    await expect(session.load({ size: 3, arrayBuffer } as unknown as Blob, { signal: controller.signal, descriptor: {} })).rejects.toMatchObject({ name: 'AbortError' });
    expect(arrayBuffer).not.toHaveBeenCalled(); expect(mocks.parse).not.toHaveBeenCalled();
    expect(session.getState()).toMatchObject({ loading: false, error: null, pageCount: 0 }); session.destroy();
  });
  it('passes an absolute remote URL to the worker and cancels the previous load on replacement', async () => {
    const pending = deferred<ParsedIworkDocument>(), fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    mocks.parse.mockReturnValueOnce(pending.promise).mockResolvedValue(pages());
    const viewer = createIworkViewer(host());
    const old = viewer.preview('/old.pages?token=a%2Fb');
    expect(mocks.parse).toHaveBeenCalledWith(new URL('/old.pages?token=a%2Fb', document.baseURI).href,
      undefined, 'old.pages', undefined, false, undefined);
    await viewer.preview(bytes);
    await old;
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.cancel).toHaveBeenCalledOnce();
    viewer.destroy();
  });
  it('snapshots caller-owned ArrayBuffers before the first await', async () => {
    mocks.parse.mockResolvedValue(pages()); const viewer = createIworkViewer(host()), source = new Uint8Array([9, 8, 7]);
    const task = viewer.preview(source.buffer); source.fill(0); await task;
    expect([...mocks.parse.mock.calls[0][0]]).toEqual([9, 8, 7]); expect(source.byteLength).toBe(3); viewer.destroy();
  });
  for (const action of ['replace', 'abort', 'destroy'] as const) {
    it(`releases document image URLs on ${action}`, async () => {
      const create = vi.fn(() => 'blob:owned'), revoke = vi.fn();
      vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke; });
      const doc = pages(); doc.media = { photo: { id: 'photo', path: 'photo.png', contentType: 'image/png', data: bytes } };
      doc.pages[0].canvas.slide.background = { type: 'picture', mediaId: 'photo' };
      mocks.parse.mockResolvedValueOnce(doc).mockResolvedValue(pages());
      const viewer = createIworkViewer(host()), controller = new AbortController(); await viewer.preview(bytes, { signal: controller.signal });
      expect(create).toHaveBeenCalledTimes(1);
      if (action === 'replace') await viewer.preview(bytes); else if (action === 'abort') controller.abort(); else viewer.destroy();
      expect(revoke).toHaveBeenCalledWith('blob:owned'); expect(revoke).toHaveBeenCalledTimes(1); viewer.destroy();
    });
  }
  it('updates the wrapper state when an already displayed workbook is cancelled', async () => {
    mocks.parse.mockResolvedValue(numbers()); const container = host(), session = new IworkPreviewSession(container), controller = new AbortController();
    const change = vi.fn(), error = vi.fn(); session.on('statechange', change); session.on('error', error);
    await session.load(bytes, { signal: controller.signal, descriptor: {} }); expect(session.getState().family).toBe('workbook');
    controller.abort(); expect(session.getState()).toMatchObject({ family: 'paged', pageCount: 0, loading: false, error: null });
    expect(container.querySelector('.xlsxv-grid')).toBeNull(); expect(change.mock.lastCall?.[0]).toEqual(session.getState()); expect(error).not.toHaveBeenCalled(); session.destroy();
  });
  it('clears destroyed state and prevents navigation or late source reads from reviving it', async () => {
    mocks.parse.mockResolvedValue(pages()); const container = host(), viewer = createIworkViewer(container);
    await viewer.preview(bytes); viewer.destroy(); viewer.goToPage(3); viewer.goToSheet(1); viewer.fit(); viewer.setScale(2);
    const arrayBuffer = vi.fn(); await expect(viewer.preview({ size: 3, arrayBuffer } as unknown as Blob)).rejects.toThrow('destroyed');
    expect(arrayBuffer).not.toHaveBeenCalled(); expect(container.childElementCount).toBe(0);
    expect(viewer.getState()).toMatchObject({ document: null, loading: false, pageCount: 0, sheetCount: 0 });
  });
  it('keeps ordinary parse errors in the existing error event API', async () => {
    mocks.parse.mockRejectedValue(new Error('Bad document')); const viewer = createIworkViewer(host()), error = vi.fn(); viewer.on('error', error);
    await expect(viewer.preview(bytes)).resolves.toBeUndefined(); expect(viewer.getState()).toMatchObject({ error: 'Bad document', loading: false, document: null });
    expect(error).toHaveBeenCalledTimes(1); viewer.destroy();
  });
});

describe('Numbers render and lazy-sheet ownership', () => {
  it('reflows Numbers with loaded webfonts while preserving rows, sheet, zoom and scroll', async () => {
    const context = { font: '', measureText: () => ({ width: 100 }) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const pending = deferred<Response>(); vi.stubGlobal('fetch', vi.fn(() => pending.promise));
    vi.stubGlobal('FontFace', class { async load() { return this; } });
    Object.defineProperty(document, 'fonts', { configurable: true, value: { add: vi.fn(), delete: vi.fn() } });
    const doc = numbers(); doc.sheets[0].tables[0].item.kind = 'table';
    doc.sheets[0].tables[0].item.cells[0].textFrame.paragraphs[0].runs[0].fontFamily = 'Missing Serif';
    mocks.parse.mockResolvedValue(doc);
    const container = host(), session = new IworkPreviewSession(container, {
      fontLoading: { packs: [{ id: 'test', version: '1', fonts: [{ id: 'web', fontFamily: 'Web Numbers', traits: { serif: true }, sources: [{ url: 'https://fonts.example/numbers.woff2' }] }] }] }
    });
    try {
      await session.load(bytes, { descriptor: { source: bytes } }); session.setScale(1.3);
      const scale = session.getState().scale;
      const grid = container.querySelector<HTMLElement>('.xlsxv-grid')!;
      grid.dispatchEvent(new Event('scroll')); grid.scrollTop = 111; container.scrollTop = 88;
      expect(container.querySelectorAll('tbody tr[aria-rowindex]')).toHaveLength(100);
      const before = container.querySelector('table');
      pending.resolve(new Response(new Uint8Array([1, 2, 3])));
      await vi.waitFor(() => expect(session.getState().fonts?.[0].resolvedFontFamily).toBe('Web Numbers'));
      expect(container.querySelector('table')).not.toBe(before);
      expect(container.querySelectorAll('tbody tr[aria-rowindex]')).toHaveLength(100);
      expect(container.querySelector<HTMLElement>('.xlsxv-grid')?.scrollTop).toBe(111);
      expect(container.scrollTop).toBe(88);
      expect(session.getState()).toMatchObject({ activeSheetIndex: 0, scale });
      expect(session.getState().fonts?.[0].fontFamily).toBe('Missing Serif');
      expect(container.querySelector<HTMLElement>('.xlsxv-cell .pptxv-run')!.style.fontFamily).toContain('Web Numbers');
    } finally { session.destroy(); delete (document as unknown as { fonts?: unknown }).fonts; }
  });
  it('updates font diagnostics and warning events after a lazy Numbers sheet arrives', async () => {
    const context = { font: '', measureText: () => ({ width: 100 }) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const doc = numbers(), sheet = numbers().sheets[1];
    doc.sheets[0].tables[0].item.kind = sheet.tables[0].item.kind = 'table';
    doc.sheets[0].tables[0].item.cells[0].textFrame.paragraphs[0].runs[0].fontFamily = 'Initial Font';
    sheet.tables[0].item.cells[0].textFrame.paragraphs[0].runs[0].fontFamily = 'Lazy Font';
    sheet.loaded = true;
    const pending = deferred<NumbersSheetResult>();
    mocks.parse.mockResolvedValue(doc); mocks.parseSheet.mockReturnValue(pending.promise);
    const container = host(), session = new IworkPreviewSession(container), warnings = vi.fn(), changes = vi.fn();
    session.on('warnings', warnings); session.on('statechange', changes);
    try {
      await session.load(bytes, { descriptor: { source: bytes } });
      expect(session.getState().fonts).toMatchObject([{ fontFamily: 'Initial Font', status: 'missing', source: 'fallback' }]);
      session.goToPage(1); pending.resolve({ sheet }); await flush();
      expect(session.getState().fonts?.map((font) => font.fontFamily)).toEqual(['Initial Font', 'Lazy Font']);
      expect(warnings).toHaveBeenLastCalledWith(session.getState().warnings);
      expect(changes.mock.lastCall?.[0].fonts).toEqual(session.getState().fonts);
      session.destroy(); expect(session.getState().fonts).toEqual([]);
    } finally { session.destroy(); container.remove(); }
  });

  it('preserves sheet controls on rerender and detaches them on replacement', async () => {
    mocks.parse.mockResolvedValue(numbers()); const container = host(), viewer = createIworkViewer(container); await viewer.preview(bytes);
    const tab = container.querySelectorAll<HTMLButtonElement>('.xlsxv-sheet-tab')[1];
    const grid = container.querySelector('.xlsxv-grid')!, table = container.querySelector<HTMLTableElement>('table')!;
    viewer.goToSheet(0);
    expect(container.querySelectorAll('.xlsxv-sheet-tab')[1]).toBe(tab);
    grid.dispatchEvent(new Event('scroll'));
    expect(table.querySelectorAll('tbody tr[aria-rowindex]')).toHaveLength(100);
    await viewer.preview(bytes);
    tab.click();
    expect(viewer.getState().currentSheet).toBe(0);
    expect(mocks.parseSheet).not.toHaveBeenCalled();
    viewer.destroy();
  });
  it('does not let old sheet completion delete the new document sheet request', async () => {
    const oldSheet = deferred<NumbersSheetResult>(), newSheet = deferred<NumbersSheetResult>(), oldDoc = numbers(), newDoc = numbers();
    mocks.parse.mockResolvedValueOnce(oldDoc).mockResolvedValueOnce(newDoc);
    mocks.parseSheet.mockReturnValueOnce(oldSheet.promise).mockReturnValueOnce(newSheet.promise);
    const viewer = createIworkViewer(host()); await viewer.preview(bytes); viewer.goToSheet(1);
    await viewer.preview(bytes); viewer.goToSheet(1); oldSheet.resolve({ sheet: { ...oldDoc.sheets[1], loaded: true, name: 'Obsolete' } }); await flush();
    viewer.goToSheet(1); expect(mocks.parseSheet).toHaveBeenCalledTimes(2);
    newSheet.resolve({ sheet: { ...newDoc.sheets[1], loaded: true, name: 'Current sheet' } }); await flush();
    expect(viewer.getState().document).toMatchObject({ sheets: [{}, { name: 'Current sheet', loaded: true }] }); viewer.destroy();
  });
});
