import { webcrypto } from 'node:crypto';
import { previewModelCache } from '@filens/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildNumbersSheetAt, buildParsedDocument } from '../src/parser/semantic';
import { loadSourceBytes } from '../src/parser/load-source';
import { createIworkPreviewViewer, createIworkViewer } from '../src/viewer/create-iwork-viewer';
import * as iworkRender from '../src/viewer/render';
import type { IworkArchiveIndex, PagesLayoutMeasurements, ParsedKeynoteDocument, ParsedPagesDocument } from '../src/types';
import type { PagesLayoutResult } from '../src/worker/client';

const parseMock = vi.fn();
const parseSheetMock = vi.fn();
const reflowPagesMock = vi.fn();

vi.mock('../src/worker/client', () => ({
  IworkWorkerClient: class {
    parse = parseMock;
    parseSheet = parseSheetMock;
    reflowPages = reflowPagesMock;
    cancel(): void {}
    destroy(): void {}
  }
}));

vi.mock('../src/parser/load-source', () => ({
  loadSourceBytes: vi.fn(async () => new Uint8Array([1, 2, 3]))
}));

function createPagesDocument(): ParsedPagesDocument {
  return {
    kind: 'pages',
    archive: {
      type: 'pages',
      records: {},
      references: {
        outgoing: {},
        incoming: {}
      },
      dataEntries: {},
      warnings: []
    },
    warnings: [],
    title: 'Doc',
    media: {},
    pages: [0, 1, 2].map((index) => ({
      id: `pages-${index + 1}`,
      index,
      width: 800,
      height: 1000,
      canvas: {
        id: `pages-${index + 1}`,
        title: `Page ${index + 1}`,
        width: 800,
        height: 1000,
        slide: {
          id: `pages-${index + 1}`,
          index,
          title: `Page ${index + 1}`,
          background: {
            type: 'solid',
            color: '#ffffff',
            alpha: 1
          },
          width: 800,
          height: 1000,
          items: [],
          warnings: []
        }
      },
      blocks: []
    }))
  };
}

function createKeynoteDocument(slideCount = 1): ParsedKeynoteDocument {
  const slides = Array.from({ length: slideCount }, (_, index) => ({
    id: `key-slide-${index + 1}`,
    index,
    title: `Slide ${index + 1}`,
    background: { type: 'solid' as const, color: '#ffffff', alpha: 1 },
    width: 800,
    height: 450,
    items: [],
    warnings: []
  }));
  return {
    kind: 'key',
    archive: {
      type: 'key',
      records: {},
      references: { outgoing: {}, incoming: {} },
      dataEntries: {},
      warnings: []
    },
    warnings: [],
    presentation: {
      size: { width: 800, height: 450 },
      theme: { colors: {}, fonts: {} },
      slides,
      media: {},
      warnings: []
    },
    slides: slides.map((slide) => ({
      id: slide.id,
      title: slide.title,
      width: slide.width,
      height: slide.height,
      slide
    }))
  };
}

describe('iWork viewer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    parseMock.mockReset();
    parseSheetMock.mockReset();
    reflowPagesMock.mockReset();
    document.body.innerHTML = '';
  });

  it('maps Pages clipped text offsets after an embedded tab run is split', () => {
    const frame = document.createElement('div');
    const paragraph = document.createElement('p');
    for (const value of ['A', '\t', 'B']) {
      const run = document.createElement('span');
      run.textContent = value;
      paragraph.append(run);
    }
    frame.append(paragraph);
    let endOffset = -1;
    const range = {
      selectNodeContents: vi.fn(() => { endOffset = 3; }),
      setEnd: vi.fn((node: Node, offset: number) => { endOffset = (node.textContent?.startsWith('A') ? 0 : 1) + offset; }),
      setEndAfter: vi.fn(),
      getBoundingClientRect: vi.fn(() => ({ bottom: endOffset >= 2 ? 30 : 10 }))
    };
    vi.spyOn(document, 'createRange').mockReturnValue(range as unknown as Range);
    const source = { start: 40, visibleStart: 1 };
    expect(iworkRender.findClippedPagesText(frame, [{ runs: [{ text: 'A\tB' }] }], [source], 20)).toBe(42);
  });

  it('supports fit height scaling', async () => {
    parseMock.mockResolvedValue(createPagesDocument());
    const container = document.createElement('div');
    Object.defineProperty(container, 'clientWidth', {
      configurable: true,
      value: 900
    });
    Object.defineProperty(container, 'clientHeight', {
      configurable: true,
      value: 600
    });
    document.body.appendChild(container);

    const viewer = createIworkViewer(container, {
      fit: 'height'
    });
    await viewer.preview(new Uint8Array([1, 2, 3]));

    expect(viewer.getState().fit).toBe('height');
    expect(viewer.getState().scale).toBeGreaterThan(0);
    viewer.destroy();
  });

  it('uses width fit for Keynote only when fit was not explicitly provided', async () => {
    parseMock.mockResolvedValue(createKeynoteDocument());
    const container = document.body.appendChild(document.createElement('div'));
    const defaultViewer = createIworkViewer(container);
    await defaultViewer.preview(new Uint8Array([1, 2, 3]));
    expect(defaultViewer.getState().fit).toBe('width');
    defaultViewer.destroy();

    parseMock.mockResolvedValue(createKeynoteDocument());
    const explicitViewer = createIworkViewer(container, { fit: 'contain' });
    await explicitViewer.preview(new Uint8Array([1, 2, 3]));
    expect(explicitViewer.getState().fit).toBe('contain');
    explicitViewer.destroy();
  });

  it('renders every Keynote slide in a continuous stack', async () => {
    parseMock.mockResolvedValue(createKeynoteDocument(3));
    const container = document.body.appendChild(document.createElement('div'));
    Object.defineProperty(container, 'clientHeight', { configurable: true, value: 600 });
    container.getBoundingClientRect = () => ({ top: 0, bottom: 600, height: 600 } as DOMRect);
    const viewer = createIworkViewer(container, { fit: 'contain' });
    await viewer.preview(new Uint8Array([1, 2, 3]));

    const shells = Array.from(container.querySelectorAll<HTMLElement>('.iworkv-page-shell'));
    expect(shells).toHaveLength(3);
    expect(shells.map((shell) => shell.childElementCount)).toEqual([1, 1, 1]);
    shells[0]!.getBoundingClientRect = () => ({ top: -1500, bottom: -1050, height: 450 } as DOMRect);
    shells[1]!.getBoundingClientRect = () => ({ top: 40, bottom: 490, height: 450 } as DOMRect);
    shells[2]!.getBoundingClientRect = () => ({ top: 1400, bottom: 1850, height: 450 } as DOMRect);

    container.dispatchEvent(new Event('scroll'));
    await vi.waitFor(() => expect(viewer.getState().currentPage).toBe(1));
    expect(shells.map((shell) => shell.childElementCount)).toEqual([1, 1, 1]);

    const scrollSpy = vi.fn();
    shells[2]!.scrollIntoView = scrollSpy;

    viewer.goToPage(2);

    expect(viewer.getState().currentPage).toBe(2);
    expect(shells.map((shell) => shell.childElementCount)).toEqual([1, 1, 1]);
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    viewer.destroy();
  });

  it('passes source file name to the worker parser', async () => {
    parseMock.mockResolvedValue(createPagesDocument());
    const container = document.createElement('div');
    Object.defineProperty(container, 'clientWidth', {
      configurable: true,
      value: 900
    });
    Object.defineProperty(container, 'clientHeight', {
      configurable: true,
      value: 600
    });
    document.body.appendChild(container);

    const viewer = createIworkViewer(container);
    const url = 'https://example.com/files/Quarterly%20Report.pages?download=1';
    await viewer.preview(url);

    expect(parseMock).toHaveBeenCalledWith(url, undefined, 'Quarterly Report.pages', undefined, false, undefined);
    expect(viewer.getState().fit).toBe('width');
    viewer.destroy();
  });

  it('clamps goToSheet to sheet bounds', async () => {
    parseMock.mockResolvedValue({
      kind: 'numbers',
      archive: {
        type: 'numbers',
        records: {},
        references: {
          outgoing: {},
          incoming: {}
        },
        dataEntries: {},
        warnings: []
      },
      warnings: [],
      media: {},
      sheets: [0, 1].map((index) => ({
        id: `sheet-${index + 1}`,
        index,
        name: `Sheet ${index + 1}`,
        canvas: {
          id: `sheet-${index + 1}`,
          title: `Sheet ${index + 1}`,
          width: 800,
          height: 600,
          slide: {
            id: `sheet-${index + 1}`,
            index,
            title: `Sheet ${index + 1}`,
            background: {
              type: 'solid',
              color: '#ffffff',
              alpha: 1
            },
            width: 800,
            height: 600,
            items: [],
            warnings: []
          }
        },
        tables: []
      }))
    });

    const container = document.createElement('div');
    Object.defineProperty(container, 'clientWidth', {
      configurable: true,
      value: 900
    });
    Object.defineProperty(container, 'clientHeight', {
      configurable: true,
      value: 600
    });
    document.body.appendChild(container);

    const viewer = createIworkViewer(container);
    await viewer.preview(new Uint8Array([1, 2, 3]));
    viewer.goToSheet(99);
    expect(viewer.getState().currentSheet).toBe(1);
    viewer.goToSheet(-10);
    expect(viewer.getState().currentSheet).toBe(0);
    viewer.destroy();
  });

  it('renders Numbers sheets with the XLSX workbook grid', async () => {
    parseMock.mockResolvedValue({
      kind: 'numbers',
      archive: {
        type: 'numbers',
        records: {},
        references: { outgoing: {}, incoming: {} },
        dataEntries: {},
        warnings: []
      },
      warnings: [],
      media: {
        photo: {
          id: 'photo',
          path: 'Data/photo.png',
          contentType: 'image/png',
          data: new Uint8Array([137, 80, 78, 71])
        }
      },
      sheets: [{
        id: 'sheet-1',
        index: 0,
        name: 'Sheet 1',
        canvas: {
          id: 'sheet-1',
          title: 'Sheet 1',
          width: 800,
          height: 1200,
          slide: {
            id: 'sheet-1',
            index: 0,
            title: 'Sheet 1',
            background: { type: 'solid', color: '#ffffff', alpha: 1 },
            width: 800,
            height: 1200,
            items: [{
              id: 'floating-photo',
              kind: 'image',
              name: 'Floating photo',
              order: 1,
              groupPath: [],
              transform: { x: 20, y: 40, width: 160, height: 90, rotation: 0, flipH: false, flipV: false },
              fill: { type: 'none' },
              mediaId: 'photo'
            }],
            warnings: []
          }
        },
        tables: [{
          id: 'table-1',
          item: {
            id: 'table-1',
            columns: [120, 120],
            rows: [26],
            cells: [{
              row: 0,
              column: 0,
              rowSpan: 1,
              colSpan: 1,
              isMergedContinuation: false,
              fill: { type: 'picture', mediaId: 'photo' },
              textFrame: {
                paragraphs: [{ runs: [{ text: 'Revenue' }] }]
              }
            }]
          }
        }]
      }]
    });

    const container = document.body.appendChild(document.createElement('div'));
    const viewer = createIworkViewer(container);
    await viewer.preview(new Uint8Array([1, 2, 3]));

    expect(container.querySelector('.xlsxv-sheet-tab')?.textContent).toBe('Sheet 1');
    expect(container.querySelector('.xlsxv-table')?.textContent).toContain('Revenue');
    expect(container.querySelector<HTMLImageElement>('.iworkv-cell-image')?.loading).toBe('lazy');
    expect(container.querySelector('.iworkv-numbers-objects .pptxv-item--image')).not.toBeNull();
    viewer.destroy();
  });

  it('preserves scrolled Numbers rows while resizing floating sheet objects', async () => {
    let notifyResize!: ResizeObserverCallback;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { notifyResize = callback; }
      observe(): void {}
      disconnect(): void {}
    });
    let width = 832;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      const top = this.tagName === 'TABLE' ? -(this.closest('.xlsxv-grid')?.scrollTop ?? 0) : 0;
      const height = this.tagName === 'TR' ? 26 : 600;
      return { x: 0, y: top, top, left: 0, width, height, right: width, bottom: top + height } as DOMRect;
    });
    const canvas = createPagesDocument().pages[0].canvas;
    canvas.slide.items.push({
      id: 'shape', kind: 'shape', shapeType: 'rect', order: 0, groupPath: [],
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0, flipH: false, flipV: false },
      fill: { type: 'solid', color: '#ff0000' }
    });
    const offscreenText = vi.fn(() => 'Last');
    parseMock.mockResolvedValue({
      kind: 'numbers', archive: { records: {} }, media: {}, warnings: [],
      sheets: [{ id: 'one', name: 'One', index: 0, canvas, tables: [{ id: 'table', item: {
        id: 'table', columns: [100], rows: Array.from({ length: 200 }, () => 26),
        cells: [199, 0].map(row => ({
          row, column: 0, fill: { type: 'none' },
          textFrame: { paragraphs: [{ runs: [{ get text() { return row === 0 ? 'First' : offscreenText(); } }] }] }
        }))
      } }] }]
    });
    const container = document.body.appendChild(document.createElement('div'));
    const viewer = createIworkViewer(container);
    await viewer.preview(new Uint8Array([1, 2, 3]));
    const table = container.querySelector<HTMLTableElement>('.xlsxv-table')!;
    const grid = container.querySelector<HTMLElement>('.xlsxv-grid')!;
    expect(table.querySelectorAll('tbody tr[aria-rowindex]')).toHaveLength(100);
    expect(table.querySelector('tr[aria-rowindex="2"]')?.textContent).toContain('First');
    expect(offscreenText).not.toHaveBeenCalled();
    Object.defineProperties(grid, { scrollHeight: { value: 6000 }, clientHeight: { value: 800 } });
    grid.scrollTop = 5200;
    grid.dispatchEvent(new Event('scroll'));
    await vi.waitFor(() => expect(table.querySelector('tr[aria-rowindex="201"]')?.textContent).toContain('Last'));
    expect(offscreenText).toHaveBeenCalled();
    const resized = () => notifyResize([], {} as ResizeObserver);
    resized();
    width = 432;
    resized();
    expect(container.querySelector('.xlsxv-table')).toBe(table);
    expect(table.querySelectorAll('tbody tr[aria-rowindex]')).toHaveLength(100);
    expect(table.querySelector('tr[aria-rowindex="201"]')?.textContent).toContain('Last');
    expect(grid.scrollTop).toBe(5200);
    const shell = container.querySelector<HTMLElement>('.iworkv-numbers-objects .iworkv-page-shell')!;
    await vi.waitFor(() => expect(shell.style.width).toBe('400px'));
    expect((shell.firstElementChild as HTMLElement).style.transform).toBe('scale(0.5)');
    viewer.destroy();
  });

  it('resizes mounted pages without replacing their content or resetting visible pages', async () => {
    let notifyResize!: ResizeObserverCallback;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { notifyResize = callback; }
      observe(): void {}
      disconnect(): void {}
    });
    let width = 832;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() =>
      ({ top: 0, left: 0, width, height: 600, right: width, bottom: 600 }) as DOMRect);
    parseMock.mockResolvedValue(createPagesDocument());
    const container = document.body.appendChild(document.createElement('div'));
    const viewer = createIworkViewer(container);
    await viewer.preview(new Uint8Array([1, 2, 3]));
    const shells = Array.from(container.querySelectorAll<HTMLElement>('.iworkv-page-shell'));
    shells[2].scrollIntoView = vi.fn();
    viewer.goToPage(2);
    const content = shells[2].firstElementChild as HTMLElement;
    width = 432;
    notifyResize([], {} as ResizeObserver);
    expect(viewer.getState().currentPage).toBe(2);
    expect(shells[2].firstElementChild).toBe(content);
    expect(shells.map(shell => shell.childElementCount)).toEqual([0, 0, 1]);
    await vi.waitFor(() => expect(shells[2].style.width).toBe('400px'));
    expect(content.style.transform).toBe('scale(0.5)');
    expect(viewer.getState().scale).toBe(0.5);
    viewer.destroy();
  });

  it('retains new media from a superseded Pages layout', async () => {
    let measure!: (measurements: PagesLayoutMeasurements) => void;
    vi.spyOn(iworkRender, 'observePagesTableGrowth').mockImplementation((_content, _canvas, _previous, _probes, update) => {
      measure = update;
    });
    const original = createPagesDocument();
    const updated = createPagesDocument();
    updated.pages[0].canvas.slide.items.push({
      id: 'new-image', kind: 'image', mediaId: 'new-image', order: 0, groupPath: [], fill: { type: 'none' },
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0, flipH: false, flipV: false }
    });
    let finishFirst!: (result: PagesLayoutResult) => void;
    parseMock.mockResolvedValue(original);
    reflowPagesMock.mockImplementationOnce(() => new Promise<PagesLayoutResult>(resolve => { finishFirst = resolve; }));
    reflowPagesMock.mockResolvedValueOnce({ pages: updated.pages, title: 'Final layout', warnings: [] });
    const container = document.body.appendChild(document.createElement('div'));
    const viewer = createIworkViewer(container);
    try {
      await viewer.preview(new Uint8Array([1, 2, 3]));
      const updateHeight = (height: number) => measure({ tables: new Map([['table', { width: 100, height, rows: [height] }]]), sourceRows: new Map() });
      updateHeight(20);
      await vi.waitFor(() => expect(reflowPagesMock).toHaveBeenCalledOnce());
      updateHeight(25);
      finishFirst({ pages: original.pages, title: 'Superseded layout', warnings: [], media: {
        'new-image': { id: 'new-image', path: 'Data/new.png', contentType: 'image/png', data: Uint8Array.of(1, 2, 3) }
      } });
      await vi.waitFor(() => expect(viewer.getState().document).toMatchObject({ title: 'Final layout' }));
      expect(container.querySelector('img.pptxv-image')?.getAttribute('src')).toBeTruthy();
    } finally { viewer.destroy(); }
  });

  it('keeps large buffered Pages archives in the worker without hashing the source', async () => {
    const digest = vi.fn();
    vi.stubGlobal('crypto', { subtle: { digest } });
    const bytes = new Uint8Array(16 * 1024 * 1024 + 1);
    bytes.set([0x50, 0x4b]);
    vi.mocked(loadSourceBytes).mockResolvedValueOnce(bytes);
    parseMock.mockResolvedValue(createPagesDocument());
    const viewer = createIworkPreviewViewer(document.body.appendChild(document.createElement('div')), {}, true);
    try {
      await viewer.preview(bytes);
      expect(digest).not.toHaveBeenCalled();
      expect(parseMock).toHaveBeenCalledTimes(1);
      expect(parseMock.mock.calls[0][0] === bytes).toBe(true);
      expect(parseMock.mock.calls[0].slice(1)).toEqual([undefined, undefined, undefined, false, 'all']);
    } finally { viewer.destroy(); }
  });

  it('keeps cached Keynote display models separate from the public archive', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const bytes = Uint8Array.of(0x50, 0x4b, 3, 4);
    for (let i = 0; i < 3; i++) vi.mocked(loadSourceBytes).mockResolvedValueOnce(bytes.slice());
    const compact = createKeynoteDocument(), full = createKeynoteDocument();
    full.archive.records['1'] = { id: 1, archiveId: 1, messageIndex: 0, typeId: 1, typeName: 'KN.DocumentArchive',
      value: {}, objectReferences: [], dataReferences: [] };
    parseMock.mockResolvedValueOnce(compact).mockResolvedValueOnce(full);
    const preview = createIworkPreviewViewer(document.body.appendChild(document.createElement('div')), {}, true);
    const viewer = createIworkViewer(document.body.appendChild(document.createElement('div')));
    try {
      await preview.preview(bytes);
      expect(parseMock.mock.calls[0][5]).toBe('keynote');
      await preview.preview(bytes);
      expect(parseMock).toHaveBeenCalledTimes(1);
      await viewer.preview(bytes);
      expect(parseMock).toHaveBeenCalledTimes(2);
      expect(viewer.getState().document?.archive.records['1']?.typeName).toBe('KN.DocumentArchive');
    } finally { preview.destroy(); viewer.destroy(); previewModelCache.clear(); }
  });

  it('reopens an uncached Pages archive for reflow after a worker failure', async () => {
    let measure!: (measurements: PagesLayoutMeasurements) => void;
    vi.spyOn(iworkRender, 'observePagesTableGrowth').mockImplementation((_content, _canvas, _previous, _probes, update) => {
      measure = update;
    });
    const model = createPagesDocument();
    parseMock.mockResolvedValue(model);
    reflowPagesMock.mockRejectedValueOnce(new Error('Worker stopped.'))
      .mockResolvedValueOnce({ pages: model.pages, title: 'Recovered layout', warnings: [] });
    const source = 'https://example.com/reflow.pages';
    const viewer = createIworkPreviewViewer(document.body.appendChild(document.createElement('div')), {}, true);
    try {
      await viewer.preview(source);
      const update = (height: number) => measure({ tables: new Map([['table', { width: 100, height, rows: [height] }]]), sourceRows: new Map() });
      update(20);
      await vi.waitFor(() => expect(reflowPagesMock).toHaveBeenCalledTimes(1));
      update(25);
      await vi.waitFor(() => expect(viewer.getState().document).toMatchObject({ title: 'Recovered layout' }));
      expect(parseMock).toHaveBeenCalledTimes(2);
      expect(parseMock).toHaveBeenLastCalledWith(source, undefined, 'reflow.pages', undefined, false, 'all');
      expect(reflowPagesMock).toHaveBeenLastCalledWith(expect.any(Object), undefined);
    } finally { viewer.destroy(); }
  });

  it('loads placeholder Numbers sheets on demand', async () => {
    const archive: IworkArchiveIndex = {
      type: 'numbers',
      records: {
        '1': { id: 1, archiveId: 1, messageIndex: 0, typeId: 1, typeName: 'TN.DocumentArchive', value: { sheets: [{ identifier: 2 }, { identifier: 3 }] }, objectReferences: [], dataReferences: [] },
        '2': { id: 2, archiveId: 1, messageIndex: 1, typeId: 2, typeName: 'TN.SheetArchive', value: { name: 'One', drawableInfos: [] }, objectReferences: [], dataReferences: [] },
        '3': { id: 3, archiveId: 1, messageIndex: 2, typeId: 2, typeName: 'TN.SheetArchive', value: { name: 'Two', drawableInfos: [] }, objectReferences: [], dataReferences: [] }
      },
      references: { outgoing: {}, incoming: {} },
      dataEntries: {},
      warnings: []
    };
    const context = { archive, media: {} };
    const numbersDocument = buildParsedDocument(context, { numbersSheetIndexes: new Set([0]) });
    if (numbersDocument.kind !== 'numbers') {
      throw new Error('Expected Numbers document.');
    }
    const secondSheet = buildNumbersSheetAt(context, 1);
    expect(numbersDocument.sheets.map((sheet) => sheet.loaded)).toEqual([true, false]);
    parseMock.mockResolvedValue(numbersDocument);
    parseSheetMock.mockResolvedValue({ sheet: secondSheet });

    const container = document.body.appendChild(document.createElement('div'));
    const viewer = createIworkViewer(container);
    await viewer.preview(new Uint8Array([1, 2, 3]));
    expect(parseSheetMock).not.toHaveBeenCalled();
    const tab = container.querySelectorAll<HTMLButtonElement>('.xlsxv-sheet-tab')[1]!;
    tab.focus();
    tab.click();
    await vi.waitFor(() => expect(viewer.getState().document?.kind === 'numbers' && viewer.getState().document.sheets[1]?.loaded).toBe(true));

    expect(parseSheetMock).toHaveBeenCalledWith(1);
    viewer.refreshFonts();
    expect(container.querySelector('.xlsxv-sheet-tab.is-active')).toBe(tab);
    expect(document.activeElement).toBe(tab);
    viewer.destroy();
  });

  it('scrolls to target pages in pages mode when goToPage is called', async () => {
    parseMock.mockResolvedValue(createPagesDocument());
    const container = document.createElement('div');
    Object.defineProperty(container, 'clientWidth', {
      configurable: true,
      value: 1200
    });
    Object.defineProperty(container, 'clientHeight', {
      configurable: true,
      value: 900
    });
    document.body.appendChild(container);

    const viewer = createIworkViewer(container, {
      fit: 'contain'
    });
    await viewer.preview(new Uint8Array([1, 2, 3]));

    const shells = Array.from(container.querySelectorAll<HTMLElement>('.iworkv-page-shell'));
    expect(shells).toHaveLength(3);
    expect(shells.map((shell) => shell.childElementCount)).toEqual([1, 0, 0]);
    const scrollSpy = vi.fn();
    shells[2].scrollIntoView = scrollSpy;

    viewer.goToPage(2);

    expect(viewer.getState().currentPage).toBe(2);
    expect(shells.map((shell) => shell.childElementCount)).toEqual([0, 0, 1]);
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    viewer.destroy();
  });

  it('mounts Pages content when an outer scroll container reveals its shell', async () => {
    parseMock.mockResolvedValue(createPagesDocument());
    const container = document.body.appendChild(document.createElement('div'));
    Object.defineProperty(container, 'clientHeight', { configurable: true, value: 3000 });
    container.getBoundingClientRect = () => ({ top: -1000, bottom: 2000, height: 3000 } as DOMRect);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900);

    const viewer = createIworkViewer(container, { virtual: true });
    await viewer.preview(new Uint8Array([1, 2, 3]));
    const shells = Array.from(container.querySelectorAll<HTMLElement>('.iworkv-page-shell'));
    expect(shells.map((shell) => shell.childElementCount)).toEqual([1, 0, 0]);
    shells[0]!.getBoundingClientRect = () => ({ top: -2100, bottom: -1100, height: 1000 } as DOMRect);
    shells[1]!.getBoundingClientRect = () => ({ top: 20, bottom: 1020, height: 1000 } as DOMRect);
    shells[2]!.getBoundingClientRect = () => ({ top: 2000, bottom: 3000, height: 1000 } as DOMRect);

    document.dispatchEvent(new Event('scroll'));
    await vi.waitFor(() => expect(shells[1]!.childElementCount).toBe(1));
    expect(shells.map((shell) => shell.childElementCount)).toEqual([0, 1, 0]);

    viewer.destroy();
  });
});
