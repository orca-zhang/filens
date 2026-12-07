import JSZip from 'jszip';
import * as cfb from 'cfb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readOfficeAttachments, unwrapOfficeAttachment } from '../src/parser/attachments';
import * as zipReader from '../src/parser/zip';
import { createPreviewContainerContext, descendPreviewContainer, PREVIEW_CONTAINER_LIMITS, readPreviewContainerEntry, readWithPreviewPassword } from '../src/preview/containers';
import { PreviewPasswordError } from '../src/preview/password';
import { createPreviewer, createDefaultPreviewRoutes, createTextPreviewDriver } from '../src/preview';
import { createAttachmentPreviewSession } from '../src/preview/attachment-session';
import type { PreviewAttachment, PreviewAttachmentSource, PreviewDriver, PreviewerInstance, PreviewItemState, PreviewLoadContext } from '../src/preview';

vi.mock('cfb', async importOriginal => {
  const actual = await importOriginal<typeof import('cfb')>();
  return { ...actual, read: vi.fn(actual.read) };
});

const encode = (text: string) => new TextEncoder().encode(text);

function olePackage(name: string, data: Uint8Array): Uint8Array {
  const strings = encode(`${name}\0C:\\original\\${name}\0`);
  const temporary = encode(`C:\\temp\\${name}\0`);
  const stream = new Uint8Array(6 + strings.length + 4 + temporary.length + 4 + data.length);
  const view = new DataView(stream.buffer);
  view.setUint32(0, stream.length - 4, true);
  view.setUint16(4, 2, true);
  stream.set(strings, 6);
  let offset = 6 + strings.length + 4;
  stream.set(temporary, offset);
  offset += temporary.length;
  view.setUint32(offset, data.length, true);
  stream.set(data, offset + 4);
  const file = cfb.utils.cfb_new();
  cfb.utils.cfb_add(file, '\u0001Ole10Native', stream);
  return new Uint8Array(cfb.write(file, { type: 'array' }));
}

async function office(files: Record<string, Uint8Array | string>, root = 'word'): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(`${root}/document.xml`, '<document/>');
  zip.file(`${root}/media/picture.png`, 'not an attachment');
  for (const [name, source] of Object.entries(files)) zip.file(`${root}/embeddings/${name}`, source);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

describe('Office embedded payloads', () => {
  it.each(['word', 'xl', 'ppt'])('indexes %s payloads without expanding them, and excludes document resources', async root => {
    const bytes = await office({ 'hello.txt': 'Embedded text', 'oleObject1.bin': olePackage('bundle.zip', encode('payload')) }, root);
    const context = createPreviewContainerContext();
    const attachments = await readOfficeAttachments(bytes, context);
    expect(attachments.map(entry => entry.name)).toEqual(['hello.txt', 'oleObject1.bin']);
    expect(context.budget.expandedBytes).toBe(0);
    const text = await attachments[0].read();
    expect(text.name).toBe('hello.txt');
    expect(new TextDecoder().decode(text.source as Uint8Array)).toBe('Embedded text');
    const packaged = await attachments[1].read();
    expect(packaged.name).toBe('bundle.zip');
    expect(new TextDecoder().decode(packaged.source as Uint8Array)).toBe('payload');
  });

  it('identifies anonymous ZIP and native Office compound objects', async () => {
    const zip = new JSZip(); zip.file('inside.txt', 'nested');
    const payload = await zip.generateAsync({ type: 'uint8array' });
    expect(await unwrapOfficeAttachment(payload, 'oleObject.bin')).toMatchObject({ name: 'oleObject.zip', extension: 'zip' });
    const file = cfb.utils.cfb_new(); cfb.utils.cfb_add(file, 'Workbook', encode('legacy workbook'));
    expect(await unwrapOfficeAttachment(new Uint8Array(cfb.write(file, { type: 'array' })), 'oleObject.bin'))
      .toMatchObject({ name: 'oleObject.xls', extension: 'xls' });
  });

  it('releases a protected OLE wrapper and each attachment result independently', async () => {
    const data = encode('Protected OLE payload');
    const wrapper = olePackage('notes.txt', data);
    const input = await office({ 'oleObject1.bin': wrapper });
    const [attachment] = await readOfficeAttachments(input, createPreviewContainerContext(), undefined, undefined, true);
    const raw = await attachment.readRaw!();
    const bytes = raw.source as Uint8Array;
    expect([...bytes]).toEqual([...wrapper]);
    const unpacked = await unwrapOfficeAttachment(bytes, raw.name!, true);
    expect(bytes.every(byte => byte === 0)).toBe(true);
    expect(unpacked).toMatchObject({ name: 'notes.txt', sensitive: true });
    expect(new TextDecoder().decode(unpacked.source as Uint8Array)).toBe('Protected OLE payload');
    unpacked.releaseSensitiveSource?.();
    expect((unpacked.source as Uint8Array).every(byte => byte === 0)).toBe(true);
    const reopened = await attachment.read();
    expect(new TextDecoder().decode(reopened.source as Uint8Array)).toBe('Protected OLE payload');
    reopened.releaseSensitiveSource?.();
  });

  it('leaves borrowed package index entries intact when releasing a protected attachment', async () => {
    const name = 'word/embeddings/notes.txt';
    const borrowed = encode('Cached bytes');
    const index = new Map([[name, { name, directory: false, bytes: async () => borrowed, text: async () => '' }]]);
    const [attachment] = await readOfficeAttachments(index, createPreviewContainerContext(), undefined, undefined, true);
    const result = await attachment.readRaw!();
    result.releaseSensitiveSource!();
    expect((result.source as Uint8Array).every(byte => byte === 0)).toBe(true);
    expect(new TextDecoder().decode(borrowed)).toBe('Cached bytes');
  });

  it.each([false, true])('transfers an owned ZIP entry and protects its attachment (protected parent: %s)', async parentSensitive => {
    const name = 'word/embeddings/notes.txt';
    const packageBytes = await office({ 'notes.txt': 'Protected note' });
    const index = await zipReader.openZipArchive(packageBytes, { sensitive: true });
    const entry = index.get(name)!, read = entry.bytes;
    let expanded: Uint8Array | undefined;
    entry.bytes = async (...args) => expanded = await read(...args);
    const [attachment] = await readOfficeAttachments(index, createPreviewContainerContext(), undefined, undefined, parentSensitive);
    const first = await attachment.readRaw!();
    expect(first.source).toBe(expanded);
    expect(first.sensitive).toBe(true);
    const second = await attachment.read();
    expect(second.sensitive).toBe(true);
    expect(second.source).toBe(expanded);
    expect(second.source).not.toBe(first.source);
    first.releaseSensitiveSource!();
    expect((first.source as Uint8Array).every(byte => byte === 0)).toBe(true);
    expect(new TextDecoder().decode(second.source as Uint8Array)).toBe('Protected note');
    second.releaseSensitiveSource!();
    expect((second.source as Uint8Array).every(byte => byte === 0)).toBe(true);
  });

  it.each(['parent', 'reader'])('clears an owned entry that arrives after %s cancellation', async owner => {
    const name = 'word/embeddings/notes.txt', bytes = encode('Protected note');
    const parent = new AbortController(), reader = new AbortController();
    let deliver!: (data: Uint8Array) => void;
    const read = vi.fn(() => new Promise<Uint8Array>(resolve => { deliver = resolve; }));
    const index = new Map([[name, { name, directory: false, sensitive: true, size: bytes.length,
      bytes: read, text: async () => '' }]]);
    const context = createPreviewContainerContext();
    const [attachment] = await readOfficeAttachments(index, context, parent.signal, undefined, true);
    const pending = attachment.readRaw!(reader.signal);
    const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    (owner === 'parent' ? parent : reader).abort();
    await cancelled;
    expect(context.budget.expandedBytes).toBe(0);
    deliver(bytes);
    await vi.waitFor(() => expect(bytes.every(byte => byte === 0)).toBe(true));
  });

  it('rejects a truncated OLE payload and sanitizes embedded filenames', async () => {
    const descriptor = await unwrapOfficeAttachment(olePackage('C:\\temp\\safe.txt', encode('safe')), 'object.bin');
    expect(descriptor.name).toBe('safe.txt');
    const file = cfb.utils.cfb_new();
    cfb.utils.cfb_add(file, '\u0001Ole10Native', new Uint8Array([255, 255, 255, 255, 2, 0]));
    await expect(unwrapOfficeAttachment(new Uint8Array(cfb.write(file, { type: 'array' })), 'object.bin')).rejects.toThrow('truncated');
  });

  it.each(['wrapped', 'native', 'invalid'])('clears the CFB stream buffers after a protected %s read', async kind => {
    const spy = vi.mocked(cfb.read), cfbRead = spy.getMockImplementation()!;
    let streams: cfb.CFB$Blob[] = [];
    spy.mockImplementationOnce((...args) => {
      const parsed = cfbRead(...args);
      streams = parsed.FileIndex.flatMap(({ content }) => content?.length ? [content] : []);
      return parsed;
    });
    const file = cfb.utils.cfb_new();
    cfb.utils.cfb_add(file, 'UnselectedStream', encode('Other protected stream'));
    if (kind === 'wrapped') cfb.utils.cfb_add(file, 'Package', encode('Packaged note'));
    else if (kind === 'native') cfb.utils.cfb_add(file, 'Workbook', encode('Native workbook'));
    else cfb.utils.cfb_add(file, '\u0001Ole10Native', new Uint8Array([1, 2, 3]));
    const bytes = new Uint8Array(cfb.write(file, { type: 'array' }));
    const original = bytes.slice();
    try {
      const result = unwrapOfficeAttachment(bytes, kind === 'wrapped' ? 'note.txt' : 'object.bin', true);
      if (kind === 'invalid') await expect(result).rejects.toThrow('truncated');
      else {
        const unpacked = await result;
        if (kind === 'wrapped') {
          expect(new TextDecoder().decode(unpacked.source as Uint8Array)).toBe('Packaged note');
          expect(bytes.every(byte => byte === 0)).toBe(true);
        } else expect(unpacked.source).toEqual(original);
        unpacked.releaseSensitiveSource!();
      }
      expect(streams.length).toBeGreaterThanOrEqual(2);
      for (const stream of streams) expect(stream.every(byte => byte === 0)).toBe(true);
    } finally { spy.mockReset().mockImplementation(cfbRead); }
  });

  it.each([
    ['rar', [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 1, 0]],
    ['7z', [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]]
  ])('recognizes an anonymous embedded %s archive', async (extension, signature) => {
    expect(await unwrapOfficeAttachment(new Uint8Array(signature as number[]), 'object.bin'))
      .toMatchObject({ name: `object.${extension}`, extension });
  });

  it('preserves a split archive filename while routing it to its archive format', async () => {
    expect(await unwrapOfficeAttachment(encode('a continuation volume'), 'bundle.7z.002'))
      .toMatchObject({ name: 'bundle.7z.002', extension: '7z' });
  });
});

describe('nested preview limits and password lifetime', () => {
  it('limits depth and shares the expanded-byte budget across mixed container types', async () => {
    const context = createPreviewContainerContext();
    let nested = context;
    for (let i = 0; i < PREVIEW_CONTAINER_LIMITS.maxDepth; i++) nested = descendPreviewContainer(nested);
    expect(() => descendPreviewContainer(nested)).toThrow('depth');
    context.budget.expandedBytes = PREVIEW_CONTAINER_LIMITS.maxExpandedBytes - 2;
    const read = vi.fn(async () => new Uint8Array(4));
    await expect(readPreviewContainerEntry(read, 4, nested)).rejects.toThrow('limit');
    expect(read).not.toHaveBeenCalled();
    expect(nested.budget).toBe(context.budget);
  });

  it('clears owned bytes rejected by the measured limit and rolls back the reservation', async () => {
    const context = createPreviewContainerContext();
    const previous = context.budget.expandedBytes = PREVIEW_CONTAINER_LIMITS.maxExpandedBytes - 2;
    const bytes = encode('payload');
    await expect(readPreviewContainerEntry(async () => bytes, 1, context, undefined, data => data.fill(0))).rejects.toThrow('limit');
    expect(bytes.every(byte => byte === 0)).toBe(true);
    expect(context.budget.expandedBytes).toBe(previous);
  });

  it('retries a wrong password without retaining it in preview state and cancels a held callback', async () => {
    const requestPassword = vi.fn().mockResolvedValueOnce('wrong').mockResolvedValueOnce(' secret ');
    const read = vi.fn(async (password?: string) => {
      if (!password) throw new PreviewPasswordError('password_required');
      if (password !== ' secret ') throw new PreviewPasswordError('password_invalid');
      return 'opened';
    });
    await expect(readWithPreviewPassword(read, { requestPassword }, 'outer.zip › file.txt')).resolves.toBe('opened');
    expect(requestPassword.mock.calls.map(([request]) => [request.reason, request.attempt])).toEqual([['password_required', 1], ['password_invalid', 2]]);
    const controller = new AbortController();
    const pending = readWithPreviewPassword(read, { requestPassword: () => new Promise(() => {}) }, 'file.txt', controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('document attachment navigation', () => {
  const previewers: PreviewerInstance[] = [];
  afterEach(() => { previewers.splice(0).forEach(previewer => previewer.destroy()); document.body.replaceChildren(); });

  function setup() {
    const host = document.createElement('div'); document.body.append(host);
    const load = vi.fn((_context: PreviewLoadContext) => {});
    const driver: PreviewDriver = {
      id: 'document', family: 'flow', supports: format => format === 'docx',
      createSession(documentHost) {
        const state: PreviewItemState = { loading: false, error: null, family: 'flow', warnings: [], capabilities: {} };
        return { load: async (_source, context) => { load(context); documentHost.textContent = 'Parent document'; }, destroy: () => documentHost.replaceChildren(),
          getState: () => state, on: () => () => {} };
      }
    };
    const previewer = createPreviewer(host, { drivers: [driver, createTextPreviewDriver()],
      routes: createDefaultPreviewRoutes([{ extensions: ['docx'], family: 'flow', driverId: 'document', targetFormat: 'docx' }]) });
    previewers.push(previewer);
    return { host, previewer, load };
  }
  const click = (host: HTMLElement, text: string) => {
    const button = [...host.querySelectorAll('button')].find(element => element.textContent === text);
    expect(button).toBeDefined(); button!.click();
  };

  it('opens an embedded file, retains the parent document and returns without reloading', async () => {
    const { host, previewer, load } = setup();
    await previewer.preview(await office({ 'notes.txt': 'Child document text' }), { name: 'parent.docx' });
    expect(host.textContent).toContain('Attachments (1)');
    const documentHost = host.querySelector<HTMLElement>('.filens-attachments-document')!;
    documentHost.scrollTop = 123;
    const trigger = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'notes.txt')!;
    trigger.focus();
    click(host, 'notes.txt');
    await vi.waitFor(() => expect(host.querySelector('.filens-attachment-preview')?.textContent).toContain('Child document text'));
    expect(documentHost.hidden).toBe(true);
    click(host, 'Back to document');
    expect(documentHost.hidden).toBe(false);
    expect(documentHost.scrollTop).toBe(123);
    expect(document.activeElement).toBe(trigger);
    expect(load).toHaveBeenCalledOnce();
    expect(previewer.getState().error).toBeNull();
  });

  it('keeps unsupported attachment errors local, with download and return controls', async () => {
    const { host, previewer } = setup();
    await previewer.preview(await office({ 'unknown.custom-format': 'opaque payload' }), { name: 'parent.docx' });
    click(host, 'unknown.custom-format');
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Unsupported preview format'));
    expect(previewer.getState().error).toBeNull();
    expect(host.textContent).toContain('Download attachment');
    click(host, 'Back to document');
    expect(host.querySelector('.filens-attachment-panel')).toBeNull();
    expect(host.textContent).toContain('Parent document');
  });

  it('loads a protected document attachment as sensitive without its parent credential', async () => {
    const { host, previewer, load } = setup();
    const document = await office({ 'child.docx': await office({}) });
    await previewer.preview(document, { name: 'parent.docx', password: 'parent credential' });
    click(host, 'child.docx');
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    const descriptor = load.mock.calls[1][0].descriptor;
    expect(descriptor).toMatchObject({ name: 'child.docx', sensitive: true });
    expect(descriptor).not.toHaveProperty('password');
  });

  it.each(['view', 'buffer'])('keeps one protected index and releases its owned package snapshot (%s source)', async kind => {
    const original = await office({ 'one.txt': 'First note' }, 'ppt');
    const source = kind === 'view' ? original.slice() : new Uint8Array(original).buffer;
    const bytes = new Uint8Array(source instanceof ArrayBuffer ? source : source.buffer);
    const host = document.body.appendChild(document.createElement('div'));
    const open = zipReader.openZipArchive;
    const copies: Uint8Array[] = [];
    const spy = vi.spyOn(zipReader, 'openZipArchive').mockImplementation((input, options) => {
      if (ArrayBuffer.isView(input)) copies.push(input);
      return open(input, options);
    });
    const child = { preview: vi.fn(), destroy: vi.fn(), on: () => () => {}, getState: () => state } as unknown as PreviewerInstance;
    const state: PreviewItemState = { family: 'paged', loading: false, error: null, warnings: [], capabilities: {} };
    let openInline: PreviewLoadContext['openAttachment'];
    const trigger = document.createElement('button');
    const session = createAttachmentPreviewSession(host, { previewerFactory: () => child }, 'pptx', documentHost => ({
      load: async (_source, context) => { openInline = context.openAttachment; documentHost.append(trigger); },
      destroy: vi.fn(), getState: () => state, on: () => () => {}
    }));
    try {
      await session.load(source, { descriptor: { source, sensitive: true, name: 'protected.pptx' } });
      openInline!('ppt/media/picture.png', trigger);
      await vi.waitFor(() => expect(child.preview).toHaveBeenCalledOnce());
      expect(copies).toHaveLength(1);
      expect(copies[0]).toEqual(original);
      session.destroy();
      expect(copies[0].every(byte => byte === 0)).toBe(kind === 'view');
      expect(bytes).toEqual(original);
    } finally { session.destroy(); spy.mockRestore(); }
  });

  it.each(['blob', 'fetch', 'buffer'])('snapshots protected download content and clears only owned bytes (%s source)', async kind => {
    const host = document.body.appendChild(document.createElement('div'));
    const bytes = encode('Protected download'), original = bytes.slice();
    const body = { size: bytes.length, arrayBuffer: async () => bytes.buffer } as Blob;
    const source = kind === 'blob' ? body : kind === 'fetch' ? '/attachment.bin' : bytes.buffer;
    vi.stubGlobal('fetch', vi.fn(async () => ({ ...body, ok: true })));
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:protected-download');
    vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL; static revokeObjectURL = vi.fn(); });
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const state: PreviewItemState = { family: 'paged', loading: false, error: null, warnings: [], capabilities: {} };
    const session = createAttachmentPreviewSession(host, {}, 'pdf', () => ({
      load: async () => {}, destroy: vi.fn(), getState: () => state, on: () => () => {},
      getAttachments: async () => [{ id: 'file', name: 'file.bin', read: async () => ({ source, sensitive: true }) }]
    }));
    try {
      await session.load(new Uint8Array(), { descriptor: { source: new Uint8Array() } });
      click(host, 'Download attachment');
      await vi.waitFor(() => expect(clicked).toHaveBeenCalledOnce());
      const saved = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = reject;
        reader.readAsArrayBuffer(createObjectURL.mock.calls[0][0]);
      });
      expect([...new Uint8Array(saved)]).toEqual([...original]);
      expect([...bytes]).toEqual(kind === 'buffer' ? [...original] : Array(bytes.length).fill(0));
    } finally { session.destroy(); clicked.mockRestore(); vi.unstubAllGlobals(); }
  });

  it('aborts a held attachment read on return and ignores a late payload', async () => {
    const host = document.createElement('div');
    let resolve!: (value: PreviewAttachmentSource) => void;
    const pending = new Promise<PreviewAttachmentSource>(yes => { resolve = yes; });
    const read = vi.fn((_signal?: AbortSignal) => pending);
    const factory = vi.fn();
    const parent: PreviewItemState = { family: 'paged', loading: false, error: null, warnings: [], capabilities: {} };
    const session = createAttachmentPreviewSession(host, { previewerFactory: factory }, 'pdf', documentHost => ({
      load: async () => { documentHost.textContent = 'Retained parent'; }, destroy: vi.fn(), getState: () => parent,
      on: () => () => {}, getAttachments: async () => [{ id: 'one', name: 'held.txt', read }]
    }));
    try {
      await session.load(new Uint8Array(), { descriptor: { source: new Uint8Array(), name: 'parent.pdf' } });
      click(host, 'held.txt');
      await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
      click(host, 'Back to document');
      expect(read.mock.calls[0][0]?.aborted).toBe(true);
      const bytes = encode('Late child');
      const releaseSensitiveSource = vi.fn(() => bytes.fill(0));
      resolve({ source: bytes, name: 'held.txt', sensitive: true, releaseSensitiveSource });
      await new Promise(yes => setTimeout(yes, 0));
      expect(releaseSensitiveSource).toHaveBeenCalledOnce();
      expect(bytes.every(byte => byte === 0)).toBe(true);
      expect(factory).not.toHaveBeenCalled();
      expect(host.querySelector('.filens-attachment-panel')).toBeNull();
      expect(host.textContent).toContain('Retained parent');
    } finally { session.destroy(); }
  });

  it('settles a held attachment index when destroyed and does not restore its controls', async () => {
    const host = document.createElement('div');
    let resolve!: (value: []) => void;
    const getAttachments = vi.fn(() => new Promise<[]>(yes => { resolve = yes; }));
    const parent: PreviewItemState = { family: 'paged', loading: false, error: null, warnings: [], capabilities: {} };
    const session = createAttachmentPreviewSession(host, {}, 'pdf', () => ({
      load: async () => {}, destroy: vi.fn(), getState: () => parent, on: () => () => {}, getAttachments
    }));
    const result = session.load(new Uint8Array(), { descriptor: { source: new Uint8Array() } });
    await vi.waitFor(() => expect(getAttachments).toHaveBeenCalledOnce());
    session.destroy();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    resolve([]);
    await new Promise(yes => setTimeout(yes, 0));
    expect(host.childNodes).toHaveLength(0);
  });

  it('retains attachment metadata failures as parent warnings', async () => {
    const host = document.createElement('div');
    const parent: PreviewItemState = { family: 'paged', loading: false, error: null, warnings: ['Renderer warning'], capabilities: {} };
    const session = createAttachmentPreviewSession(host, {}, 'pdf', () => ({
      load: async () => {}, destroy: vi.fn(), getState: () => parent, on: () => () => {},
      getAttachments: async () => { throw new Error('Broken metadata'); }
    }));
    try {
      await session.load(new Uint8Array(), { descriptor: { source: new Uint8Array() } });
      expect(session.getState().error).toBeNull();
      expect(session.getState().warnings).toEqual(['Renderer warning', 'Some document attachments could not be read.']);
    } finally { session.destroy(); }
  });

  it('waits for sibling names before opening an archive from a partial attachment list', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const parent: PreviewItemState = { family: 'paged', loading: false, error: null, warnings: [], capabilities: {} };
    const preview = vi.fn(async (_descriptor: unknown) => {});
    const child = { preview, destroy: vi.fn(), getState: () => parent, on: () => () => {} } as unknown as PreviewerInstance;
    const tail = encode('last ZIP disk'), first = encode('first ZIP disk');
    const readArchive = vi.fn(async () => ({ name: 'split.zip', source: tail }));
    const archive = { id: 'archive', name: 'split.zip', read: readArchive };
    const volume = { id: 'volume', name: 'split.z01', read: async () => ({ name: 'split.z01', source: first }) };
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const getAttachments = vi.fn(async (signal?: AbortSignal, onAttachment?: (attachment: PreviewAttachment) => void) => {
      onAttachment?.(archive);
      await held;
      signal?.throwIfAborted();
      return [archive, volume];
    });
    const session = createAttachmentPreviewSession(host, { previewerFactory: () => child }, 'pdf', () => ({
      load: async () => {}, destroy: vi.fn(), getState: () => parent, on: () => () => {},
      hasAttachments: async () => true, getAttachments
    }));
    try {
      const source = new Uint8Array();
      await session.load(source, { descriptor: { source, name: 'parent.pdf' } });
      await vi.waitFor(() => expect(host.querySelector('details')).not.toBeNull());
      const details = host.querySelector('details')!;
      details.open = true;
      await vi.waitFor(() => expect(details.querySelector('li button')?.textContent).toBe(archive.name));
      click(host, archive.name);
      await vi.waitFor(() => expect(readArchive).toHaveBeenCalledOnce());
      expect(getAttachments.mock.calls[0][0]?.aborted).toBe(true);
      await vi.waitFor(() => expect(getAttachments).toHaveBeenCalledTimes(2));
      expect(preview).not.toHaveBeenCalled();
      finish();
      await vi.waitFor(() => expect(preview).toHaveBeenCalledOnce());
      expect(preview.mock.calls[0][0]).toMatchObject({ source: tail, name: 'split.zip',
        archiveVolumes: [{ name: 'split.z01', source: first }] });
      expect([...details.querySelectorAll('li button:first-child')].map(button => button.textContent)).toEqual([archive.name, volume.name]);
    } finally {
      finish();
      session.destroy();
      host.remove();
    }
  });

  it.each(['return', 'abort'])('collects an anonymous RAR continuation and releases volumes on %s', async action => {
    const host = document.createElement('div');
    const controller = new AbortController();
    const parent: PreviewItemState = { family: 'paged', loading: false, error: null, warnings: [], capabilities: {} };
    const preview = vi.fn(async (_descriptor: unknown) => {});
    const primary = encode('first volume'), companion = encode('second volume');
    const releasePrimary = vi.fn(() => primary.fill(0)), releaseCompanion = vi.fn(() => companion.fill(0));
    const child = { preview, destroy: vi.fn(() => {
      expect(releasePrimary).not.toHaveBeenCalled();
      expect(releaseCompanion).not.toHaveBeenCalled();
    }), getState: () => parent, on: () => () => {} } as unknown as PreviewerInstance;
    const session = createAttachmentPreviewSession(host, { previewerFactory: () => child }, 'pdf', () => ({
      load: async () => {}, destroy: vi.fn(), getState: () => parent, on: () => () => {},
      getAttachments: async () => [
        { id: 'first', name: 'oleObject1.bin', read: async () => ({ name: 'old.rar', source: primary, releaseSensitiveSource: releasePrimary }) },
        { id: 'second', name: 'oleObject2.bin', read: async () => ({ name: 'old.r00', source: companion, releaseSensitiveSource: releaseCompanion }) }
      ]
    }));
    try {
      await session.load(new Uint8Array(), { descriptor: { source: new Uint8Array() }, signal: controller.signal });
      click(host, 'oleObject1.bin');
      await vi.waitFor(() => expect(preview).toHaveBeenCalledOnce());
      expect(preview.mock.calls[0][0]).toMatchObject({ name: 'old.rar', sensitive: true, archiveVolumes: [{ name: 'old.r00', source: companion }] });
      if (action === 'return') click(host, 'Back to document');
      else controller.abort();
      expect(child.destroy).toHaveBeenCalledOnce();
      expect(releasePrimary).toHaveBeenCalledOnce();
      expect(releaseCompanion).toHaveBeenCalledOnce();
    } finally { session.destroy(); }
  });

  it('allows downloading a corrupt OLE attachment after its preview fails', async () => {
    const { host, previewer } = setup();
    const file = cfb.utils.cfb_new();
    cfb.utils.cfb_add(file, '\u0001Ole10Native', new Uint8Array([255, 255, 255, 255, 2, 0]));
    const bytes = new Uint8Array(cfb.write(file, { type: 'array' }));
    await previewer.preview(await office({ 'broken.bin': bytes }), { name: 'parent.docx', sensitive: true });
    const createUrl = vi.fn((_blob: Blob) => 'blob:raw-attachment');
    vi.stubGlobal('URL', class extends URL { static createObjectURL = createUrl; static revokeObjectURL = vi.fn(); });
    let filename = '';
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { filename = this.download; });
    try {
      click(host, 'broken.bin');
      await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('truncated'));
      const panel = host.querySelector<HTMLElement>('.filens-attachment-panel')!;
      click(panel, 'Download attachment');
      await vi.waitFor(() => expect(clicked).toHaveBeenCalledOnce());
      const blob = createUrl.mock.calls[0][0];
      const saved = new Uint8Array(await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = reject;
        reader.readAsArrayBuffer(blob);
      }));
      expect([...saved]).toEqual([...bytes]);
      expect(filename).toBe('broken.bin');
      expect(previewer.getState().error).toBeNull();
    } finally { clicked.mockRestore(); previewer.destroy(); vi.unstubAllGlobals(); }
  });
});
