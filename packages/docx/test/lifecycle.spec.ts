import { Blob as NodeBlob } from 'node:buffer';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocxPreviewDriver } from '../src';
import { manageDocumentResources } from '../src/image-resources';
import type { PreviewLoadContext, PreviewSource } from '@filens/core';
import * as zipReader from '@filens/core/zip';
import type { ZipEntry } from '@filens/core/zip';

const mocks = vi.hoisted(() => ({ parse: vi.fn(), render: vi.fn(), legacyRender: vi.fn() }));
vi.mock('docx-preview', () => ({ parseAsync: mocks.parse, renderDocument: mocks.render, renderAsync: mocks.legacyRender }));
const pending = <T>() => { let resolve!: (value: T) => void; let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const context = (source: PreviewSource, name: string, signal?: AbortSignal): PreviewLoadContext => ({ descriptor: { source, name, extension: 'docx' }, signal });
const sessions: ReturnType<ReturnType<typeof createDocxPreviewDriver>['createSession']>[] = [];
const setup = () => { const host = document.createElement('div'); document.body.append(host);
  const session = createDocxPreviewDriver().createSession(host); sessions.push(session); return { host, session }; };
const render = async (doc: any, host: HTMLElement) => { const article = document.createElement('article'); article.className = 'docx'; article.textContent = doc.text; host.append(article); };
beforeEach(() => {
  mocks.parse.mockReset().mockImplementation(async () => ({ text: 'Current' }));
  mocks.render.mockReset().mockImplementation(render);
  mocks.legacyRender.mockReset().mockImplementation(async (source, host) => render(await mocks.parse(source), host));
  vi.stubGlobal('URL', class extends URL { static createObjectURL = vi.fn(() => 'blob:owned'); static revokeObjectURL = vi.fn(); });
});
afterEach(() => { sessions.splice(0).forEach(session => session.destroy()); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe('DOCX asynchronous loading and resource lifetime', () => {
  it('discards late font-table metadata when a newer document replaces the load', async () => {
    const { host, session } = setup(), metadata = pending<string>();
    const loadMetadata = vi.fn(() => metadata.promise);
    mocks.parse.mockResolvedValueOnce({ text: 'Old', fontTablePart: { path: 'word/fontTable.xml', _package: { load: loadMetadata } } });
    const first = session.load(new Blob(), context(new Blob(), 'old.docx'));
    await vi.waitFor(() => expect(loadMetadata).toHaveBeenCalledTimes(1));
    await session.load(new Blob(), context(new Blob(), 'current.docx'));
    metadata.resolve('<fonts/>'); await first;
    expect(host.textContent).toBe('Current');
    expect(mocks.render).toHaveBeenCalledTimes(1);
    expect(session.getState()).toMatchObject({ title: 'current.docx', loading: false, fonts: [] });
  });
  it('keeps a newer document when the old parser resolves late', async () => {
    const { host, session } = setup(), old = pending<any>(); mocks.parse.mockImplementationOnce(() => old.promise);
    const first = session.load(new Blob(), context(new Blob(), 'old.docx'));
    await vi.waitFor(() => expect(mocks.parse).toHaveBeenCalledTimes(1));
    await session.load(new Blob(), context(new Blob(), 'current.docx'));
    old.resolve({ text: 'Old' }); await first;
    expect(host.querySelectorAll('.docx')).toHaveLength(1); expect(host.textContent).toBe('Current');
    expect(session.getState()).toMatchObject({ title: 'current.docx', loading: false, error: null });
  });

  it('isolates a renderer already running when another document replaces it', async () => {
    const { host, session } = setup(), finish = pending<void>();
    mocks.render.mockImplementationOnce(async (doc, container) => { await finish.promise; await render({ text: 'Old' }, container); });
    mocks.legacyRender.mockImplementationOnce(async (source, container) => mocks.render(await mocks.parse(source), container));
    const first = session.load(new Blob(), context(new Blob(), 'old.docx'));
    await vi.waitFor(() => expect(mocks.render).toHaveBeenCalledTimes(1));
    await session.load(new Blob(), context(new Blob(), 'current.docx'));
    finish.resolve(); await first;
    expect(host.querySelectorAll('.docx')).toHaveLength(1); expect(host.textContent).toBe('Current');
  });

  it.each(['destroy', 'abort'] as const)('discards late rendering after %s', async action => {
    const { host, session } = setup(), finish = pending<void>(), controller = new AbortController();
    const rendered = vi.fn(), error = vi.fn(); session.on('rendered', rendered); session.on('error', error);
    mocks.render.mockImplementationOnce(async (doc, container) => { await finish.promise; await render(doc, container); });
    mocks.legacyRender.mockImplementationOnce(async (source, container) => mocks.render(await mocks.parse(source), container));
    const load = session.load(new Blob(), context(new Blob(), 'old.docx', controller.signal));
    await vi.waitFor(() => expect(mocks.render).toHaveBeenCalledTimes(1));
    if (action === 'destroy') session.destroy(); else controller.abort();
    const settled = load.catch(error => { expect(action).toBe('abort'); expect(error.name).toBe('AbortError'); });
    finish.resolve(); await settled;
    expect(host.querySelector('.docx')).toBeNull(); expect(rendered).not.toHaveBeenCalled(); expect(error).not.toHaveBeenCalled();
    expect(session.getState().loading).toBe(false);
  });

  it('does not emit an error from an obsolete parser failure', async () => {
    const { session } = setup(), old = pending<any>(), error = vi.fn(); session.on('error', error);
    mocks.parse.mockImplementationOnce(() => old.promise);
    const first = session.load(new Blob(), context(new Blob(), 'old.docx')).catch(() => {});
    await vi.waitFor(() => expect(mocks.parse).toHaveBeenCalledTimes(1));
    await session.load(new Blob(), context(new Blob(), 'current.docx'));
    old.reject(new Error('Old failure')); await first;
    expect(error).not.toHaveBeenCalled(); expect(session.getState()).toMatchObject({ title: 'current.docx', error: null });
  });

  it('cancels an obsolete network request with a session-owned signal', async () => {
    const { session } = setup(), response = pending<Response>();
    const fetch = vi.fn(() => response.promise); vi.stubGlobal('fetch', fetch);
    const first = session.load('/old.docx', context('/old.docx', 'old.docx'));
    await Promise.resolve(); const signal = (fetch.mock.calls[0] as any)[1]?.signal;
    await session.load(new Blob(), context(new Blob(), 'current.docx'));
    expect(signal).toBeInstanceOf(AbortSignal); expect(signal.aborted).toBe(true);
    response.resolve(new Response(new Uint8Array([80, 75]))); await first;
  });

  it('rejects a pre-aborted source before invoking the parser', async () => {
    const { session } = setup(), controller = new AbortController(); controller.abort();
    await expect(session.load(new Blob(), context(new Blob(), 'abort.docx', controller.signal))).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.parse).not.toHaveBeenCalled(); expect(session.getState()).toMatchObject({ loading: false, error: null });
  });

  it('clears protected document XML, image bytes and the package snapshot at their respective release points', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    const { session } = setup();
    const zip = new JSZip().file('word/document.xml', '<document>Private content</document>').file('word/media/picture.svg', '<svg/>');
    const source = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
    const original = source.slice(), observed: Uint8Array[] = [];
    const open = zipReader.openUnencryptedZipArchive;
    let snapshot: Uint8Array | undefined;
    vi.spyOn(zipReader, 'openUnencryptedZipArchive').mockImplementationOnce(async (input, options) => {
      expect(options?.sensitive).toBe(true);
      expect(input).toBeInstanceOf(Uint8Array);
      snapshot = input as Uint8Array;
      const entries = await open(input, options);
      for (const entry of entries.values()) {
        const read = entry.bytes;
        entry.bytes = async (...args) => {
          const bytes = await read(...args);
          observed.push(bytes);
          return bytes;
        };
      }
      return entries;
    });
    mocks.parse.mockImplementationOnce(async (input, options) => {
      expect(input).toBeUndefined();
      const files = options.filensZip.files;
      expect(await files['word/document.xml'].async('string')).toBe('<document>Private content</document>');
      const image = await files['word/media/picture.svg'].async('blob');
      expect(await image.text()).toBe('<svg/>');
      expect(observed).toHaveLength(2);
      for (const bytes of observed) expect(bytes.every(byte => byte === 0)).toBe(true);
      return { text: 'Private content' };
    });
    const load = context(source, 'protected.docx'); load.descriptor.sensitive = true;
    await session.load(source, load);
    expect(snapshot?.some(byte => byte !== 0)).toBe(true);
    session.destroy();
    expect(snapshot?.every(byte => byte === 0)).toBe(true);
    expect(source).toEqual(original);
  });

  it('clears a protected image that finishes reading after cancellation', async () => {
    const { session } = setup(), controller = new AbortController();
    const source = await new JSZip().file('word/media/picture.svg', '<svg/>').generateAsync({ type: 'uint8array' });
    const zipEntries = await zipReader.openUnencryptedZipArchive(source, { sensitive: true });
    const image = zipEntries.get('word/media/picture.svg')!;
    const read = image.bytes;
    let held: Uint8Array | undefined;
    image.bytes = async (...args) => {
      held = await read(...args);
      controller.abort();
      return held;
    };
    mocks.parse.mockImplementationOnce((_input, options) => options.filensZip.files[image.name].async('blob'));
    await expect(session.load(source, { ...context(source, 'protected.docx', controller.signal), zipEntries }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(held?.every(byte => byte === 0)).toBe(true);
  });

  it('releases embedded image and numbering URLs when a load is replaced', async () => {
    const { session } = setup();
    const doc = { loadDocumentImage: vi.fn(async () => 'blob:image'), loadNumberingImage: vi.fn(async () => 'blob:bullet') };
    mocks.parse.mockResolvedValueOnce(doc);
    const renderResources = async (doc: any) => { await doc.loadDocumentImage('image'); await doc.loadNumberingImage('bullet'); };
    mocks.render.mockImplementationOnce(renderResources); mocks.legacyRender.mockImplementationOnce(async source => renderResources(await mocks.parse(source)));
    await session.load(new Blob(), context(new Blob(), 'old.docx'));
    await session.load(new Blob(), context(new Blob(), 'current.docx'));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:image'); expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:bullet');
  });

  it.each([false, true])('discards an embedded font that finishes decoding after replacement (sensitive: %s)', async sensitive => {
    const { session } = setup(), decode = pending<void>(), loadFace = vi.fn(() => decode.promise);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const add = vi.fn(), descriptor = Object.getOwnPropertyDescriptor(document, 'fonts');
    Object.defineProperty(document, 'fonts', { configurable: true, value: { add, delete: vi.fn() } });
    vi.stubGlobal('FontFace', class { async load() { await loadFace(); return this; } });
    const bytes = Buffer.alloc(38), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    view.setUint32(0, 0x00010000); view.setUint16(4, 1); view.setUint32(12, 0x4f532f32);
    view.setUint32(20, 28); view.setUint32(24, 10);
    const fontTablePart = {
      fonts: [{ name: 'Late Embedded Face', embedFontRefs: [{ id: 'font', type: 'regular', key: '00000000-0000-0000-0000-000000000000' }] }],
      rels: [{ id: 'font', type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/font' }]
    };
    const source = sensitive ? await new JSZip().file('word/font.bin', bytes).generateAsync({ type: 'uint8array' }) : new Blob();
    const zipEntries = source instanceof Blob ? undefined : await zipReader.openUnencryptedZipArchive(source, { sensitive });
    let held: Uint8Array | undefined;
    mocks.parse.mockImplementationOnce((_input, options) => ({
      text: 'Old', fontTablePart, async loadResource() {
        held = sensitive ? await options.filensZip.files['word/font.bin'].async('uint8array') : bytes;
        return held;
      }
    }));
    try {
      await session.load(source, { ...context(source, 'old.docx'), zipEntries });
      await vi.waitFor(() => expect(loadFace).toHaveBeenCalledTimes(1));
      await session.load(new Blob(), context(new Blob(), 'current.docx'));
      decode.resolve();
      await decode.promise;
      await vi.waitFor(() => expect(held?.every(byte => byte === 0)).toBe(sensitive));
      expect(add).not.toHaveBeenCalled();
      expect(session.getState()).toMatchObject({ title: 'current.docx', fonts: [] });
    } finally {
      decode.resolve();
      if (descriptor) Object.defineProperty(document, 'fonts', descriptor);
      else Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('deduplicates repeated image references but keeps header/body parts distinct', async () => {
    const { session } = setup(), body = {}, header = {};
    const image = vi.fn(async (_id, part) => part === header ? 'blob:header' : 'blob:body');
    const doc = { documentPart: body, loadDocumentImage: image };
    mocks.parse.mockResolvedValueOnce(doc);
    const renderResources = async (doc: any) => { await Promise.all([doc.loadDocumentImage('rId1'), doc.loadDocumentImage('rId1', body), doc.loadDocumentImage('rId1', header)]); };
    mocks.render.mockImplementationOnce(renderResources); mocks.legacyRender.mockImplementationOnce(async source => renderResources(await mocks.parse(source)));
    await session.load(new Blob(), context(new Blob(), 'images.docx'));
    expect(image).toHaveBeenCalledTimes(2); session.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it('shares one image read and URL across relationships and numbering parts', async () => {
    const { session } = setup(), held = pending<string>();
    const body = { rels: [] }, numbering = { rels: [] };
    const loadDocumentImage = vi.fn(() => held.promise);
    const loadNumberingImage = vi.fn(async () => 'blob:bullet');
    mocks.parse.mockResolvedValueOnce({ documentPart: body, numberingPart: numbering,
      getPathById: (part: unknown) => part === body ? 'word/media/shared.png' : '/word/media/shared.png',
      loadDocumentImage, loadNumberingImage });
    let images: (string | null)[] = [];
    mocks.render.mockImplementationOnce(async doc => {
      images = await Promise.all([doc.loadDocumentImage('rId1'), doc.loadDocumentImage('rId2'), doc.loadNumberingImage('rId1')]);
    });
    const source = new Blob(), loading = session.load(source, context(source, 'images.docx'));
    await vi.waitFor(() => expect(loadDocumentImage).toHaveBeenCalledTimes(1));
    held.resolve('blob:shared');
    await loading;
    expect(loadDocumentImage).toHaveBeenCalledTimes(1);
    expect(loadNumberingImage).not.toHaveBeenCalled();
    expect(images).toEqual(['blob:shared', 'blob:shared', 'blob:shared']);
    session.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:shared');
  });

  it('shares four image read slots across body and numbering resources', async () => {
    const { session } = setup(), held = Array.from({ length: 6 }, () => pending<string>());
    const started: number[] = [];
    const read = (id: string) => {
      const index = Number(id);
      started.push(index);
      return held[index].promise;
    };
    mocks.parse.mockResolvedValueOnce({ loadDocumentImage: read, loadNumberingImage: read });
    mocks.render.mockImplementationOnce(async doc => {
      await Promise.allSettled([doc.loadDocumentImage('0'), doc.loadNumberingImage('1'),
        doc.loadDocumentImage('2'), doc.loadDocumentImage('3'), doc.loadDocumentImage('4'),
        doc.loadDocumentImage('5'), doc.loadDocumentImage('4')]);
    });
    const source = new Blob(), loading = session.load(source, context(source, 'images.docx'));
    await vi.waitFor(() => expect(started).toEqual([0, 1, 2, 3]));
    held[2].reject(new Error('Broken image'));
    await vi.waitFor(() => expect(started).toEqual([0, 1, 2, 3, 4]));
    held[4].resolve('blob:4');
    await vi.waitFor(() => expect(started).toEqual([0, 1, 2, 3, 4, 5]));
    held.forEach((entry, index) => entry.resolve(`blob:${index}`));
    await loading;
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('limits the count of idle images and drops oversized images after their last reader', async () => {
    const tiny = 26, oversized = 'oversized';
    const entries = new Map<string, ZipEntry>();
    for (const name of [...Array.from({ length: tiny }, (_, index) => String(index)), oversized]) {
      entries.set(name, { name, directory: false, size: name === oversized ? 9 * 1024 * 1024 : 1,
        bytes: async () => new Uint8Array(), text: async () => '' });
    }
    const body = { rels: [] }, urls = new Set<string>(), lifetime = new AbortController();
    const document = {
      documentPart: body,
      getPathById: (_part: unknown, id: string) => id,
      loadDocumentImage: async (id: string, _part?: unknown, _reader?: AbortSignal) => `blob:${id}`
    };
    manageDocumentResources(document, lifetime.signal, urls, entries);
    await document.loadDocumentImage('0');
    for (let index = 1; index < tiny; index++) {
      const page = new AbortController();
      await document.loadDocumentImage(String(index), body, page.signal);
      page.abort();
    }
    expect(urls.size).toBe(25);
    expect(urls.has('blob:0')).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:1');

    const page = new AbortController(), neighbor = new AbortController();
    await document.loadDocumentImage(oversized, body, page.signal);
    await document.loadDocumentImage(oversized, body, neighbor.signal);
    page.abort();
    expect(urls.has('blob:oversized')).toBe(true);
    neighbor.abort();
    expect(urls.has('blob:oversized')).toBe(false);
    expect(urls.size).toBe(25);
    expect(URL.revokeObjectURL).toHaveBeenLastCalledWith('blob:oversized');
    lifetime.abort();
  });

  it('discards queued image reads on replacement and revokes late image URLs', async () => {
    const { session } = setup(), held = pending<string>();
    const read = vi.fn(() => held.promise);
    const old = new Blob();
    mocks.parse.mockResolvedValueOnce({ loadDocumentImage: read });
    mocks.render.mockImplementationOnce(async doc => {
      await Promise.allSettled(Array.from({ length: 10 }, (_, id) => doc.loadDocumentImage(String(id))));
    });
    const loading = session.load(old, context(old, 'old.docx'));
    await vi.waitFor(() => expect(read.mock.calls).toHaveLength(4));
    const next = new Blob();
    await session.load(next, context(next, 'current.docx'));
    held.resolve('blob:cancelled');
    await loading;
    expect(read).toHaveBeenCalledTimes(4);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(4);
    expect(session.getState()).toMatchObject({ title: 'current.docx', error: null, loading: false });
  });

  it('releases a resource which resolves after cancellation', async () => {
    const { session } = setup(), late = pending<string>(), controller = new AbortController();
    mocks.parse.mockResolvedValueOnce({ loadDocumentImage: () => late.promise });
    const renderResources = async (doc: any) => { await doc.loadDocumentImage('image'); };
    mocks.render.mockImplementationOnce(renderResources); mocks.legacyRender.mockImplementationOnce(async source => renderResources(await mocks.parse(source)));
    const load = session.load(new Blob(), context(new Blob(), 'old.docx', controller.signal));
    await vi.waitFor(() => expect(mocks.parse).toHaveBeenCalledTimes(1)); await Promise.resolve(); controller.abort();
    const settled = load.catch(error => expect(error.name).toBe('AbortError'));
    late.resolve('blob:late'); await settled;
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:late');
  });
  it.each(['array-buffer', 'view', 'data-view', 'shared-view'] as const)('snapshots the exact %s input before the caller changes it', async kind => {
    const { session } = setup();
    const buffer = kind === 'shared-view' ? new SharedArrayBuffer(12) : new ArrayBuffer(12);
    const bytes = new Uint8Array(buffer); bytes.fill(91); bytes.set([80, 75, 3, 4], 3);
    const source = kind === 'array-buffer' ? buffer as ArrayBuffer : kind === 'data-view' ? new DataView(buffer, 3, 4) : new Uint8Array(buffer, 3, 4);
    const expected = kind === 'array-buffer' ? [...bytes] : [80, 75, 3, 4];
    const load = session.load(source, context(source, 'bytes.docx')); bytes.fill(0); await load;
    expect([...new Uint8Array(mocks.parse.mock.calls[0][0])]).toEqual(expected);
  });

  it('reports a current rendering failure and releases resources already created', async () => {
    const { host, session } = setup(), error = vi.fn(); session.on('error', error);
    mocks.parse.mockResolvedValueOnce({ loadDocumentImage: async () => 'blob:failed' });
    mocks.render.mockImplementationOnce(async doc => { await doc.loadDocumentImage('image'); throw new Error('Render failed'); });
    await expect(session.load(new Blob(), context(new Blob(), 'bad.docx'))).rejects.toThrow('Render failed');
    expect(error).toHaveBeenCalledTimes(1); expect(session.getState()).toMatchObject({ loading: false, error: 'Render failed' });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:failed'); expect(host.querySelector('.docxv-document')).toBeNull();
  });

});
