import {
  analyzePreviewFonts,
  classifyPreviewFont,
  analyzeLoadedPreviewFonts,
  bindPreviewFontLoading,
  openZipArchive,
  type PreviewFontReference,
  type PreviewFontRefresh,
  type PreviewDriver,
  type PreviewEventMap,
  type PreviewEventName,
  type PreviewLoadContext,
  type PreviewOptions,
  type PreviewSession,
  type PreviewSource,
  type WorkbookPreviewState,
  type ZipEntry
} from '@filens/core';
import { loadPreviewWorkbook } from './workbook-cache';
import { worksheetPivotStyles } from './parser';
import { setPivotStyles } from './table-styles';
import { watchCellImages } from './cell-images';
import { expandedSpillSheets, registerSavedWorksheet, type SavedWorksheetValues, type WorkbookNameIndex } from './cell-value';
import { formulaClock, type FormulaClock } from './formula-clock';
import { workbookFontReferences } from './font-usage';
import { createNumberWidthMeasurer } from './number-format-layout';
import { createSheetTable, rememberWorksheetFocus, ROW_BATCH_SIZE, COLUMN_BATCH_SIZE, SheetRowWindow, type SheetRowMeasurements } from './table';
export { appendSheetRows, createSheetTable, ROW_BATCH_SIZE } from './table';
import type { ParsedSheet, ParsedWorkbook } from './types';
import { worksheetLinkDestination } from './worksheet-links';
import { sheetMerges } from './merged-cells';
import { sheetHeadingOffset, sheetTracks } from './visible-tracks';

type PreviewListenerMap = {
  [K in PreviewEventName]: Set<(payload: PreviewEventMap[K]) => void>;
};

export { XLSX_FORMAT_ROUTES, createXlsxPreviewRoutes } from './routes';

export class XlsxPreviewSession implements PreviewSession<WorkbookPreviewState> {
  private readonly listeners: PreviewListenerMap = {
    loading: new Set(),
    rendered: new Set(),
    error: new Set(),
    statechange: new Set(),
    warnings: new Set()
  };
  private readonly root: HTMLDivElement;
  private readonly tabs: HTMLDivElement;
  private readonly grid: HTMLDivElement;
  private workbook: ParsedWorkbook | null = null;
  private releaseCellImages?: () => void;
  private pivotStyleLoad?: { sheet: ParsedSheet; controller: AbortController };
  private loadGeneration = 0;
  private loadController?: AbortController;
  private removeAbortListener?: () => void;
  private state: WorkbookPreviewState;
  private readonly fontLoading: ReturnType<typeof bindPreviewFontLoading>;
  private readonly sampleFonts: boolean;
  private fontReferences: PreviewFontReference[] = [];
  private allFontReferences: PreviewFontReference[] = [];
  private rowWindow?: SheetRowWindow;
  private sheetPositions = new WeakMap<ParsedSheet, ReturnType<SheetRowWindow['scrollPosition']>>();
  private rowMeasurements = new WeakMap<ParsedSheet, SheetRowMeasurements>();
  private readonly bestFitWidths = new Map<string, Map<number, number>>();
  private numberWidths?: ReturnType<typeof createNumberWidthMeasurer>;
  private csvUpdateFrame: number | null = null;
  private pendingCsvSheet?: ParsedSheet;
  private readonly worksheetSourceIndices: number[] = [];
  private readonly completedSheets = new WeakSet<ParsedSheet>();
  private savedWorksheetValues?: SavedWorksheetValues;
  private worksheetUpdateFrame: number | null = null;
  private pendingWorksheetRows?: ParsedSheet;
  private clock?: FormulaClock;
  private midnightTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly host: HTMLElement, private readonly options: PreviewOptions = {}) {
    this.root = document.createElement('div');
    this.root.className = 'xlsxv-preview';
    this.tabs = document.createElement('div');
    this.tabs.className = 'xlsxv-sheet-tabs';
    this.tabs.setAttribute('aria-label', 'Worksheets');
    this.tabs.dataset.previewControls = '';
    this.grid = document.createElement('div');
    this.grid.className = 'xlsxv-grid';
    this.grid.addEventListener('click', this.followWorksheetLink);
    this.root.replaceChildren(this.grid, this.tabs);
    this.host.replaceChildren(this.root);
    this.state = {
      loading: false,
      error: null,
      family: 'workbook',
      warnings: [],
      capabilities: {
        workbook: true,
        sheets: true,
        search: true,
        download: true
      },
      activeSheetIndex: 0,
      sheets: [],
      scale: options.initialScale ?? 1
    };
    this.fontLoading = bindPreviewFontLoading(this, host.ownerDocument, options);
    this.sampleFonts = Boolean(options.fontLoading);
  }

  async load(source: PreviewSource, context: PreviewLoadContext): Promise<void> {
    this.fontLoading.reset(context.signal, context.route?.targetFormat ?? context.descriptor.extension ?? 'xlsx');
    const generation = ++this.loadGeneration;
    this.loadController?.abort();
    this.removeAbortListener?.();
    this.releaseWorkbook();
    const controller = new AbortController();
    this.loadController = controller;
    const signal = context.signal;
    const abort = () => {
      controller.abort();
      if (generation === this.loadGeneration) {
        this.releaseWorkbook();
        this.state.loading = false;
        this.emit('statechange', this.state);
      }
    };
    signal?.addEventListener('abort', abort, { once: true });
    this.removeAbortListener = () => signal?.removeEventListener('abort', abort);
    this.state = {
      ...this.state,
      loading: true,
      error: null,
      title: context.descriptor.name,
      warnings: []
    };
    this.emit('loading', this.state);
    this.emit('statechange', this.state);

    try {
      if (signal?.aborted) abort();
      const canPublish = () => generation === this.loadGeneration && !controller.signal.aborted;
      const imageEntries = (entries?: ReadonlyMap<string, ZipEntry>) => {
        if (!canPublish() || this.releaseCellImages) return;
        const sensitive = Boolean(context.descriptor.sensitive || context.descriptor.password !== undefined);
        this.releaseCellImages = watchCellImages(this.grid, async () => entries ?? context.zipEntries ?? openZipArchive(
          source instanceof ArrayBuffer ? new Uint8Array(source) : source, { signal: controller.signal, sensitive }), sensitive);
      };
      let finishingSheet: { sheet: ParsedSheet; sourceIndex: number } | undefined;
      const workbook = await loadPreviewWorkbook(source, { ...context, signal: controller.signal }, {
        csvRows: sheet => { if (canPublish()) this.previewCsvRows(sheet); },
        worksheet: (sheet, index, names, finishingWorkbook) => {
          if (!canPublish()) return;
          if (finishingWorkbook && this.rowWindow && this.worksheetSourceIndices[this.state.activeSheetIndex] === index) {
            this.cancelWorksheetUpdate();
            finishingSheet = { sheet, sourceIndex: index };
          } else this.previewWorksheet(sheet, index, false, names);
        },
        worksheetRows: (sheet, index) => { if (canPublish()) this.previewWorksheet(sheet, index, true); },
        imageEntries
      });
      if (generation !== this.loadGeneration) return;
      if (controller.signal.aborted) throw new DOMException('Workbook preview aborted.', 'AbortError');
      if (workbook.hasCellImages) imageEntries();
      const partialWorkbook = this.workbook;
      const isCsv = normalizeFormat(context.route?.sourceFormat ?? context.descriptor.extension ?? '') === 'csv';
      const csvSheet = isCsv ? partialWorkbook?.sheets[0] : undefined;
      if (csvSheet) {
        this.cancelCsvUpdate();
        this.updateCsvDimensions(csvSheet, workbook.sheets[0]);
        workbook.sheets[0] = csvSheet;
      }
      const activeIndex = this.state.activeSheetIndex;
      const finishingActive = finishingSheet && finishingSheet.sourceIndex === this.worksheetSourceIndices[activeIndex]
        ? finishingSheet.sheet : undefined;
      const currentSheet = finishingActive ?? partialWorkbook?.sheets[activeIndex];
      const currentIndex = currentSheet ? workbook.sheets.indexOf(currentSheet) : -1;
      const rebuildActive = currentSheet && (finishingActive || expandedSpillSheets.has(currentSheet));
      const position = rebuildActive ? this.rowWindow?.scrollPosition() : undefined;
      const restoreFocus = rebuildActive ? rememberWorksheetFocus(this.grid) : undefined;
      this.workbook = workbook;
      if (workbook.sheets.length) {
        this.clock = formulaClock(workbook.sheets[0]);
        this.clock.time = Date.now();
        this.host.ownerDocument.addEventListener('visibilitychange', this.resumeClock);
        this.scheduleMidnight();
      }
      const fontReferences = workbookFontReferences(workbook, this.sampleFonts);
      this.allFontReferences = fontReferences.all;
      this.fontReferences = fontReferences.loading;
      const fontAnalysis = analyzePreviewFonts(workbook.fonts ?? [], this.host.ownerDocument, { substitute: true });
      // These references belong to this parsed workbook and are shared by its cells.
      const targets = new Map(fontAnalysis.fonts.map(font => [JSON.stringify([font.fontFamily, font.classification]), font.resolvedFontFamily]));
      for (const reference of workbook.fonts ?? []) {
        const target = targets.get(JSON.stringify([reference.fontFamily, classifyPreviewFont(reference.fontFamily ?? '', reference.traits)]));
        if (target) reference.resolvedFontFamily = target;
      }
      this.state = {
        ...this.state,
        loading: false,
        activeSheetIndex: currentIndex >= 0 ? currentIndex : workbook.activeSheetIndex ?? 0,
        error: null,
        warnings: [...new Set([...this.workbook.warnings, ...fontAnalysis.warnings])],
        fonts: fontAnalysis.fonts,
        sheets: this.workbook.sheets.map((sheet, index) => ({
          id: sheet.id || String(index + 1),
          name: sheet.name
        }))
      };
      this.clearSavedWorksheetValues();
      if (rebuildActive) {
        if (currentIndex !== activeIndex || partialWorkbook?.sheets.length !== workbook.sheets.length) this.renderTabs();
        else {
          const tab = this.tabs.children[activeIndex];
          if (tab instanceof HTMLElement) applySheetTabColor(tab, currentSheet.tabColor);
        }
        this.numberWidths?.reset();
        this.rowMeasurements.delete(currentSheet);
        this.bestFitWidths.clear();
        this.renderActiveSheet(position);
        restoreFocus?.();
      } else if (currentIndex < 0 || partialWorkbook?.sheets.length !== workbook.sheets.length) {
        this.numberWidths?.reset();
        this.rowMeasurements = new WeakMap();
        this.bestFitWidths.clear();
        this.render();
      } else if (!csvSheet) this.refreshActiveSheet('fonts');
      this.loadActivePivotStyles();
      this.revealActiveTab();
      if (this.state.warnings.length) {
        this.emit('warnings', this.state.warnings);
      }
      this.emit('rendered', this.state);
      this.emit('statechange', this.state);
    } catch (error) {
      if (generation !== this.loadGeneration) return;
      this.releaseWorkbook();
      this.state.loading = false;
      if (controller.signal.aborted) throw new DOMException('Workbook preview aborted.', 'AbortError');
      const normalizedError = error instanceof Error ? error : new Error(String(error));
      this.state.error = normalizedError.message;
      this.emit('error', normalizedError);
      this.emit('statechange', this.state);
      throw normalizedError;
    }
  }

  destroy(): void {
    this.grid.removeEventListener('click', this.followWorksheetLink);
    this.fontLoading.destroy();
    this.loadGeneration++;
    this.loadController?.abort();
    this.removeAbortListener?.();
    this.releaseWorkbook();
    this.state.loading = false;
    this.root.replaceChildren();
    if (this.root.parentElement === this.host) {
      this.host.replaceChildren();
    }
    for (const listeners of Object.values(this.listeners)) listeners.clear();
  }

  getState(): WorkbookPreviewState {
    return {
      ...this.state,
      warnings: this.state.warnings.slice(),
      fonts: this.state.fonts?.map(font => ({ ...font, classification: font.classification ? { ...font.classification } : undefined })),
      sheets: this.state.sheets.slice()
    };
  }

  getFontReferences(): readonly PreviewFontReference[] { return this.fontReferences; }

  refreshFontLayout(): void { this.fontLoading.refresh(); }

  refreshFonts(update: PreviewFontRefresh): void {
    if (!this.workbook || this.state.loading || this.loadController?.signal.aborted) return;
    this.fontReferences = update.references;
    const replacementFor = (ref: PreviewFontReference) => update.references.find(item => item.fontFamily === ref.fontFamily
      && item.traits?.weight === ref.traits?.weight && (item.fontStyle ?? 'normal') === (ref.fontStyle ?? 'normal'));
    this.allFontReferences = this.allFontReferences.map(ref => replacementFor(ref) ?? ref);
    const analysis = analyzeLoadedPreviewFonts({ ...update, references: this.allFontReferences }, this.host.ownerDocument);
    const targets = new Map(analysis.fonts.map(font => [JSON.stringify([font.fontFamily, font.classification]), font.resolvedFontFamily]));
    for (const ref of this.workbook.fonts ?? []) {
      const replacement = replacementFor(ref);
      if (replacement) ref.resolvedFontFamily = replacement.resolvedFontFamily
        ?? targets.get(JSON.stringify([ref.fontFamily, classifyPreviewFont(ref.fontFamily ?? '', ref.traits)]));
    }
    this.state.fonts = analysis.fonts;
    this.state.warnings = [...new Set([...this.workbook.warnings, ...analysis.warnings])];
    if (update.loaded.length || update.relayout) this.refreshActiveSheet('fonts');
    this.emit('warnings', this.state.warnings);
    this.emit('rendered', this.getState()); this.emit('statechange', this.getState());
  }

  on<T extends PreviewEventName>(event: T, handler: (payload: PreviewEventMap[T]) => void): () => void {
    this.listeners[event].add(handler as never);
    return () => {
      this.listeners[event].delete(handler as never);
    };
  }

  goToPage(index: number): void {
    this.goToSheet(index);
  }

  next(): void {
    this.goToSheet(Math.min(this.state.activeSheetIndex + 1, Math.max(this.state.sheets.length - 1, 0)));
  }

  prev(): void {
    this.goToSheet(Math.max(this.state.activeSheetIndex - 1, 0));
  }

  private goToSheet(index: number): void {
    if (!Number.isInteger(index) || !this.workbook) return;
    const nextIndex = Math.max(0, Math.min(index, Math.max(this.state.sheets.length - 1, 0)));
    if (nextIndex === this.state.activeSheetIndex) {
      return;
    }
    if (this.rowWindow) this.sheetPositions.set(this.workbook.sheets[this.state.activeSheetIndex], this.rowWindow.scrollPosition());
    this.tabs.children[this.state.activeSheetIndex]?.classList.remove('is-active');
    this.tabs.children[this.state.activeSheetIndex]?.removeAttribute('aria-current');
    this.state.activeSheetIndex = nextIndex;
    this.tabs.children[nextIndex]?.classList.add('is-active');
    this.tabs.children[nextIndex]?.setAttribute('aria-current', 'page');
    if (this.clock) {
      this.clock.time = Date.now();
      this.scheduleMidnight();
    }
    this.renderActiveSheet(this.sheetPositions.get(this.workbook.sheets[nextIndex]));
    this.loadActivePivotStyles();
    this.revealActiveTab();
    this.emit('statechange', this.state);
  }

  private followWorksheetLink = (event: MouseEvent): void => {
    const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[data-xlsx-location]');
    const location = anchor?.dataset.xlsxLocation;
    if (!anchor || !location) return;
    event.preventDefault();
    const workbook = this.workbook;
    if (!workbook || this.state.loading) return;
    const current = this.state.activeSheetIndex;
    const sourceCell = anchor.closest('td');
    const sourceRow = sourceCell?.parentElement;
    if (!sourceCell || !sourceRow) return;
    const sourceHeading = sheetHeadingOffset(workbook.sheets[current]);
    const source = { row: Number(sourceRow.getAttribute('aria-rowindex')) - sourceHeading,
      column: Number(sourceCell.getAttribute('aria-colindex')) - sourceHeading };
    sheetMerges(workbook.sheets[current])?.forEachAtRow(source.row, [source.column, source.column], merge => {
      source.row = merge.firstRow;
      source.column = merge.firstColumn;
    });
    const destination = worksheetLinkDestination(workbook, current, location, source);
    if (!destination) return;
    const { index } = destination;
    let { row, column } = destination;
    const sheet = workbook.sheets[index];
    sheetMerges(sheet)?.forEachAtRow(row, [column, column], merge => {
      row = merge.firstRow;
      column = merge.firstColumn;
    });
    const expand = row > sheet.rowCount || column > sheet.columnCount;
    if (expand) {
      sheet.rowCount = Math.max(row, sheet.rowCount);
      sheet.columnCount = Math.max(column, sheet.columnCount);
    }
    if (index !== this.state.activeSheetIndex) this.goToSheet(index);
    else if (expand) this.renderActiveSheet();
    const tracks = sheetTracks(sheet);
    row = tracks.rows.source(Math.min(tracks.rows.count, tracks.rows.before(row) + 1));
    column = tracks.columns.source(Math.min(tracks.columns.count, tracks.columns.before(column) + 1));
    if (!row || !column) return;
    this.rowWindow?.restoreScrollPosition({ row, column, rowOffset: 0, columnOffset: 0 });
    const heading = sheetHeadingOffset(sheet);
    const cell = this.grid.querySelector<HTMLTableCellElement>(`tr[aria-rowindex="${row + heading}"] td[aria-colindex="${column + heading}"]`);
    if (cell) {
      cell.tabIndex = -1;
      cell.focus({ preventScroll: true });
    }
  };

  private revealActiveTab(): void {
    const tab = this.tabs.children[this.state.activeSheetIndex];
    if (!tab || this.tabs.scrollWidth <= this.tabs.clientWidth) return;
    const visible = this.tabs.getBoundingClientRect(), bounds = tab.getBoundingClientRect();
    if (bounds.left < visible.left) this.tabs.scrollLeft += bounds.left - visible.left;
    else if (bounds.right > visible.right) this.tabs.scrollLeft += bounds.right - visible.right;
  }

  private render(): void {
    this.renderTabs();
    this.renderActiveSheet();
  }

  private previewCsvRows(sheet: ParsedSheet): void {
    const visible = this.workbook?.sheets[0];
    if (!visible) {
      this.workbook = { sheets: [sheet], warnings: [] };
      this.state.sheets = [{ id: sheet.id, name: sheet.name }];
      this.renderTabs();
      this.rowWindow = new SheetRowWindow(sheet, this.grid);
      this.emit('statechange', this.state);
      return;
    }
    this.pendingCsvSheet = sheet;
    if (this.csvUpdateFrame !== null) return;
    this.csvUpdateFrame = requestAnimationFrame(() => {
      this.csvUpdateFrame = null;
      const pending = this.pendingCsvSheet;
      this.pendingCsvSheet = undefined;
      if (pending) this.updateCsvDimensions(visible, pending);
    });
  }

  private previewWorksheet(sheet: ParsedSheet, sourceIndex: number, pending = false, names?: WorkbookNameIndex): void {
    const workbook = this.workbook ??= { sheets: [], warnings: [] };
    let dependencyReady = false;
    if (!pending) {
      this.completedSheets.add(sheet);
      const saved = this.savedWorksheetValues ??= { sheets: new Map(), waiting: new Set(), revision: 0, names };
      dependencyReady = registerSavedWorksheet(saved, sheet);
    }
    const indices = this.worksheetSourceIndices;
    // Usually the next parsed tab appends. Opening a saved late tab first can shift its index.
    let index = indices.length;
    while (index && indices[index - 1] >= sourceIndex) index--;
    if (this.worksheetSourceIndices[index] === sourceIndex) {
      if (pending) {
        this.pendingWorksheetRows = sheet;
        if (this.worksheetUpdateFrame === null) {
          this.worksheetUpdateFrame = requestAnimationFrame(() => {
            this.worksheetUpdateFrame = null;
            const latest = this.pendingWorksheetRows;
            this.pendingWorksheetRows = undefined;
            if (latest) this.replaceWorksheet(workbook, index, latest);
          });
        }
      } else {
        this.cancelWorksheetUpdate();
        this.replaceWorksheet(workbook, index, sheet);
        if (dependencyReady && index !== this.state.activeSheetIndex) this.rowWindow?.refresh('values');
      }
      return;
    }
    const first = workbook.sheets.length === 0;
    if (!first && index <= this.state.activeSheetIndex) this.state.activeSheetIndex++;
    this.worksheetSourceIndices.splice(index, 0, sourceIndex);
    workbook.sheets.splice(index, 0, sheet);
    const tabs = [...this.state.sheets];
    tabs.splice(index, 0, { id: sheet.id || String(index + 1), name: sheet.name });
    this.state.sheets = tabs;
    this.insertSheetTab(sheet, index);
    if (first) this.renderActiveSheet();
    else if (dependencyReady) this.rowWindow?.refresh('values');
    this.emit('statechange', this.state);
  }

  private replaceWorksheet(workbook: ParsedWorkbook, index: number, sheet: ParsedSheet): void {
    const previous = workbook.sheets[index];
    const position = this.sheetPositions.get(previous);
    workbook.sheets[index] = sheet;
    const tab = this.tabs.children[index];
    if (tab instanceof HTMLElement && previous.tabColor !== sheet.tabColor) applySheetTabColor(tab, sheet.tabColor);
    if (position) this.sheetPositions.set(sheet, position);
    if (index !== this.state.activeSheetIndex) return;
    const restoreFocus = rememberWorksheetFocus(this.grid);
    this.renderActiveSheet(this.rowWindow?.scrollPosition());
    restoreFocus?.();
  }

  private cancelWorksheetUpdate(): void {
    if (this.worksheetUpdateFrame !== null) cancelAnimationFrame(this.worksheetUpdateFrame);
    this.worksheetUpdateFrame = null;
    this.pendingWorksheetRows = undefined;
  }

  private updateCsvDimensions(visible: ParsedSheet, latest: ParsedSheet): void {
    visible.rowCount = latest.rowCount;
    visible.columnCount = latest.columnCount;
    this.rowWindow?.refreshCsvDimensions();
  }

  private cancelCsvUpdate(): void {
    if (this.csvUpdateFrame !== null) cancelAnimationFrame(this.csvUpdateFrame);
    this.csvUpdateFrame = null;
    this.pendingCsvSheet = undefined;
  }

  private renderTabs(): void {
    this.tabs.replaceChildren();
    for (const [index, sheet] of (this.workbook?.sheets ?? []).entries()) {
      this.insertSheetTab(sheet, index);
    }
  }

  private insertSheetTab(sheet: ParsedSheet, index: number): void {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'xlsxv-sheet-tab';
    button.classList.toggle('is-active', index === this.state.activeSheetIndex);
    if (index === this.state.activeSheetIndex) button.setAttribute('aria-current', 'page');
    button.textContent = sheet.name;
    if (sheet.tabColor) applySheetTabColor(button, sheet.tabColor);
    button.addEventListener('click', () => this.goToSheet(Array.from(this.tabs.children).indexOf(button)));
    button.addEventListener('keydown', event => {
      const tabs = Array.from(this.tabs.children);
      const current = tabs.indexOf(button);
      let next = current;
      if (event.key === 'ArrowLeft') next = Math.max(0, current - 1);
      else if (event.key === 'ArrowRight') next = Math.min(tabs.length - 1, current + 1);
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      const target = tabs[next];
      if (target instanceof HTMLButtonElement) {
        target.focus();
        target.click();
      }
    });
    this.tabs.insertBefore(button, this.tabs.children[index] ?? null);
  }

  private renderActiveSheet(position?: ReturnType<SheetRowWindow['scrollPosition']>): void {
    const sheet = this.workbook?.sheets[this.state.activeSheetIndex];
    this.rowWindow?.destroy();
    this.rowWindow = undefined;
    this.grid.replaceChildren();
    this.grid.removeAttribute('dir');
    this.grid.scrollTop = this.grid.scrollLeft = 0;
    const zoom = (sheet?.zoomScale ?? 100) / 100;
    this.grid.style.zoom = zoom === 1 ? '' : String(zoom);
    this.state.scale = sheet?.zoomScale === undefined ? this.options.initialScale ?? 1 : zoom;
    if (!sheet) {
      return;
    }
    if (this.state.loading || sheet.columnWidthSource || sheet.rightToLeft || sheet.rowCount > ROW_BATCH_SIZE || sheet.columnCount > COLUMN_BATCH_SIZE) {
      let bestFitWidths: Map<number, number> | undefined;
      if (sheet.columnWidthSource?.ranges.some(range => range.bestFit) && !sheet.showFormulas) {
        const key = sheet.id || sheet.name;
        bestFitWidths = this.bestFitWidths.get(key);
        if (!bestFitWidths) {
          bestFitWidths = new Map();
          this.bestFitWidths.set(key, bestFitWidths);
        }
      }
      let measurements = this.rowMeasurements.get(sheet);
      if (!measurements && (sheet.rowHeights || sheet.rowHeightSource || sheet.cellStyles?.variableHeight)) {
        measurements = { heights: new Map() };
        this.rowMeasurements.set(sheet, measurements);
      }
      if (sheet.columnWidthSource) this.numberWidths ??= createNumberWidthMeasurer(this.grid.ownerDocument);
      const origin = sheet.frozenPane?.topLeft ?? sheet.topLeft;
      this.rowWindow = new SheetRowWindow(sheet, this.grid, this.grid, {
        calculationPending: () => this.state.loading, bestFitWidths, measurements, numberWidths: this.numberWidths, translate: this.options.translate,
        partialWorksheet: this.state.loading && !this.completedSheets.has(sheet),
        savedConditionalValues: this.completedSheets.has(sheet) ? this.savedWorksheetValues : undefined,
        zoom, initialPosition: position ?? (origin && { ...origin, rowOffset: 0, columnOffset: 0 })
      });
    } else this.grid.appendChild(createSheetTable(sheet));
  }

  private refreshActiveSheet(reason: 'fonts' | 'values'): void {
    const sheet = this.workbook?.sheets[this.state.activeSheetIndex];
    if (reason === 'fonts') {
      // Final worksheet styles and newly loaded fonts can make earlier measurements too wide.
      for (const widths of this.bestFitWidths.values()) widths.clear();
    }
    if (this.rowWindow) this.rowWindow.refresh(reason);
    else if (sheet) {
      if (reason === 'fonts') this.numberWidths?.reset();
      const restoreFocus = rememberWorksheetFocus(this.grid);
      const top = this.grid.scrollTop, left = this.grid.scrollLeft;
      this.grid.replaceChildren(createSheetTable(sheet));
      this.grid.scrollTop = top;
      this.grid.scrollLeft = left;
      restoreFocus?.();
    }
  }

  private loadActivePivotStyles(): void {
    const sheet = this.workbook?.sheets[this.state.activeSheetIndex];
    if (this.pivotStyleLoad?.sheet === sheet) return;
    this.pivotStyleLoad?.controller.abort();
    this.pivotStyleLoad = undefined;
    if (!sheet || this.state.loading) return;
    const load = worksheetPivotStyles.get(sheet);
    if (!load) return;
    const controller = new AbortController();
    this.pivotStyleLoad = { sheet, controller };
    void load(controller.signal).then(styles => {
      if (controller.signal.aborted) return;
      worksheetPivotStyles.delete(sheet);
      if (!styles.length) return;
      const position = this.rowWindow?.scrollPosition(), restoreFocus = rememberWorksheetFocus(this.grid);
      for (const range of styles) {
        sheet.rowCount = Math.max(sheet.rowCount, range.lastRow);
        sheet.columnCount = Math.max(sheet.columnCount, range.lastColumn);
      }
      setPivotStyles(sheet, styles);
      this.rowMeasurements.delete(sheet);
      this.bestFitWidths.delete(sheet.id || sheet.name);
      this.renderActiveSheet(position);
      restoreFocus?.();
    }).catch(() => {}).finally(() => {
      if (this.pivotStyleLoad?.controller === controller) this.pivotStyleLoad = undefined;
    });
  }

  private scheduleMidnight(): void {
    clearTimeout(this.midnightTimer);
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    this.midnightTimer = setTimeout(this.refreshClock, Math.max(1, next.getTime() - now.getTime()));
  }

  private readonly refreshClock = () => {
    if (!this.clock) return;
    const time = Date.now();
    if (time !== this.clock.time) {
      this.clock.time = time;
      if (this.clock.reads) this.refreshActiveSheet('values');
    }
    this.scheduleMidnight();
  };

  private readonly resumeClock = () => {
    if (this.host.ownerDocument.visibilityState === 'visible') this.refreshClock();
  };

  private clearSavedWorksheetValues(): void {
    this.savedWorksheetValues?.sheets.clear();
    this.savedWorksheetValues?.waiting.clear();
    this.savedWorksheetValues?.tables?.clear();
    this.savedWorksheetValues?.waitingTables?.clear();
    this.savedWorksheetValues = undefined;
  }

  private releaseWorkbook(): void {
    this.releaseCellImages?.();
    this.releaseCellImages = undefined;
    this.pivotStyleLoad?.controller.abort();
    this.pivotStyleLoad = undefined;
    clearTimeout(this.midnightTimer);
    this.midnightTimer = undefined;
    if (this.clock) this.host.ownerDocument.removeEventListener('visibilitychange', this.resumeClock);
    this.clock = undefined;
    this.cancelCsvUpdate();
    this.cancelWorksheetUpdate();
    this.worksheetSourceIndices.length = 0;
    this.clearSavedWorksheetValues();
    this.bestFitWidths.clear();
    this.numberWidths = undefined;
    this.sheetPositions = new WeakMap();
    this.rowMeasurements = new WeakMap();
    this.rowWindow?.destroy();
    this.rowWindow = undefined;
    this.fontReferences = [];
    this.allFontReferences = [];
    this.workbook = null;
    this.tabs.replaceChildren();
    this.grid.replaceChildren();
    this.grid.removeAttribute('dir');
    this.grid.style.zoom = '';
    this.grid.scrollTop = this.grid.scrollLeft = 0;
    this.state.scale = this.options.initialScale ?? 1;
    this.state.activeSheetIndex = 0;
    this.state.sheets = [];
    this.state.fonts = [];
  }

  private emit<T extends PreviewEventName>(event: T, payload: PreviewEventMap[T]): void {
    for (const handler of this.listeners[event]) {
      handler(payload as never);
    }
  }
}

export function createXlsxPreviewDriver(): PreviewDriver<WorkbookPreviewState> {
  return {
    id: 'xlsx',
    family: 'workbook',
    supports: (format) => ['xlsx', 'csv'].includes(normalizeFormat(format)),
    createSession: (host, options) => new XlsxPreviewSession(host, options)
  };
}

function applySheetTabColor(tab: HTMLElement, color?: string): void {
  if (!color) {
    tab.style.removeProperty('--xlsxv-tab-color');
    tab.style.removeProperty('--xlsxv-tab-text');
    return;
  }
  const rgb = Number.parseInt(color.slice(1), 16);
  const [red, green, blue] = [16, 8, 0].map(shift => {
    const channel = ((rgb >> shift) & 255) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  tab.style.setProperty('--xlsxv-tab-color', color);
  tab.style.setProperty('--xlsxv-tab-text', luminance > 0.179 ? '#000' : '#fff');
}

function normalizeFormat(format: string): string {
  return format.trim().replace(/^\./, '').toLowerCase();
}
