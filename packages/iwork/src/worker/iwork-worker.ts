import { previewPasswordErrorCode, type PreviewPasswordErrorCode } from '@filens/core/zip';
import { indexArchiveMedia, indexArchivePackage, readArchiveMedia, type NumbersTileScope } from '../parser/archive';
import { buildNumbersSheetAt, buildParsedDocument, numbersSheetTileIds, type SemanticBuildContext } from '../parser/semantic';
import type { IworkArchiveSource } from '../parser/load-source';
import type { IworkTypeHint, PagesLayoutMeasurements, ParsedIworkDocument } from '../types';
import type { IworkArchiveOmission, NumbersSheetResult, PagesLayoutResult } from './client';
import { readWorkerFile, type WorkerFileSource } from './file-source';
import { IworkPreviewMedia, numbersMediaIds, slideMediaIds } from './preview-media';
import { clearIworkBytes, clearIworkMedia } from '../media-bytes';

interface DocumentRequest {
  kind: 'document';
  id: number;
  source: ArrayBuffer | string | Blob | WorkerFileSource;
  hint?: IworkTypeHint;
  sourceName?: string;
  password?: string;
  sensitive?: boolean;
  omitArchive?: IworkArchiveOmission;
}

interface SheetRequest {
  kind: 'sheet';
  id: number;
  index: number;
  context?: SemanticBuildContext;
}

interface PagesLayoutRequest {
  kind: 'pages-layout';
  id: number;
  measurements: PagesLayoutMeasurements;
  context?: SemanticBuildContext;
}

type WorkerRequest = DocumentRequest | SheetRequest | PagesLayoutRequest | { kind: 'clear' };

interface ParseResponse {
  id: number;
  document?: ParsedIworkDocument;
  sheetResult?: NumbersSheetResult;
  pagesResult?: PagesLayoutResult;
  error?: string;
  errorCode?: PreviewPasswordErrorCode;
  errorName?: string;
  status?: number;
}

let context: SemanticBuildContext | null = null;
let contextSensitive = false;
let previewMedia: IworkPreviewMedia | undefined;
let withNumbersTiles: NumbersTileScope | undefined;
let sourcePort: MessagePort | undefined;

function closeSourcePort(): void {
  sourcePort?.close();
  sourcePort = undefined;
}

function clearDocument(): void {
  if (contextSensitive) clearIworkMedia(context?.media);
  context = null;
  contextSensitive = false;
  previewMedia?.close();
  previewMedia = undefined;
  withNumbersTiles = undefined;
  closeSourcePort();
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.kind === 'clear') {
    clearDocument();
    return;
  }
  let buffered: Uint8Array | undefined;
  const sensitive = request.kind === 'document' && Boolean(request.sensitive || request.password !== undefined);
  try {
    if (request.kind === 'pages-layout') {
      if (request.context) {
        clearDocument();
        context = request.context;
      }
      if (context?.archive.type !== 'pages') throw new Error('No Pages document is loaded.');
      const document = buildParsedDocument(context, { pagesLayoutMeasurements: request.measurements });
      if (document.kind !== 'pages') throw new Error('The Pages layout could not be rebuilt.');
      const { pages, title, warnings } = document;
      if (previewMedia) {
        try {
          await previewMedia.publish(slideMediaIds(pages.map(page => page.canvas.slide)), media => {
            self.postMessage({ id: request.id, pagesResult: { pages, title, warnings, media } } satisfies ParseResponse);
          });
          return;
        } catch (error) {
          warnings.push(`Unable to load media for Pages layout: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      self.postMessage({ id: request.id, pagesResult: { pages, title, warnings } } satisfies ParseResponse);
      return;
    }
    if (request.kind === 'sheet') {
      if (request.context) {
        clearDocument();
        context = request.context;
      }
      if (context?.archive.type !== 'numbers') {
        throw new Error('No Numbers document is loaded.');
      }
      const numbersContext = context;
      const build = () => buildNumbersSheetAt(numbersContext, request.index);
      const sheet = withNumbersTiles
        ? await withNumbersTiles(numbersSheetTileIds(numbersContext.archive, request.index), build)
        : build();
      if (!sheet) {
        throw new Error(`Numbers sheet ${request.index + 1} was not found.`);
      }
      if (previewMedia) await previewMedia.publish(numbersMediaIds([sheet]), media => {
        self.postMessage({ id: request.id, sheetResult: { sheet, media } } satisfies ParseResponse);
      });
      else self.postMessage({ id: request.id, sheetResult: { sheet } } satisfies ParseResponse);
      return;
    }

    clearDocument();
    contextSensitive = sensitive;
    const input = request.source;
    let source: IworkArchiveSource;
    if (input instanceof ArrayBuffer) source = buffered = new Uint8Array(input);
    else if (typeof input === 'object' && 'port' in input) {
      sourcePort = input.port;
      source = readWorkerFile(input);
    } else source = input;
    const indexed = await indexArchivePackage(source, request.hint, {
      sourceName: request.sourceName,
      password: request.password,
      sensitive,
      reuseNumbersTileBytes: request.omitArchive === 'all',
      deferNumbersTiles: request.omitArchive === 'all'
    });
    const { archive, zip, type } = indexed;
    withNumbersTiles = indexed.withNumbersTiles;
    const buildOptions = type === 'numbers' ? { numbersSheetIndexes: new Set([0]) } : undefined;
    let document: ParsedIworkDocument;
    if (!(source instanceof Uint8Array) && request.password === undefined && (type === 'numbers' || !sensitive)) {
      const build = () => {
        const mediaEntries = indexArchiveMedia(zip, archive);
        previewMedia = new IworkPreviewMedia(mediaEntries, sensitive);
        context = { archive, media: {}, indexedMedia: mediaEntries };
        return buildParsedDocument(context, buildOptions);
      };
      document = withNumbersTiles ? await withNumbersTiles(numbersSheetTileIds(archive, 0), build) : build();
    } else {
      const mediaEntries = indexArchiveMedia(zip, archive);
      context = { archive, media: await readArchiveMedia(mediaEntries, undefined, sensitive) };
      document = buildParsedDocument(context, buildOptions);
      if (sensitive && document.kind !== 'key') {
        // Later sheet builds and Pages reflow only need media metadata.
        context.indexedMedia = new Map([...mediaEntries].map(([id, { asset }]) => [id, { asset }]));
      }
    }
    // Protected Pages keep a reflow fallback without retaining the password in the viewer.
    if ((request.omitArchive === 'all' && (type !== 'pages' || !sensitive)) ||
      (request.omitArchive === 'keynote' && type === 'key')) {
      // Structured clone would evaluate every deferred record, including records used only by worker reflow.
      document.archive = { type, sourceName: archive.sourceName, warnings: archive.warnings,
        records: {}, references: { incoming: {}, outgoing: {} }, dataEntries: {} };
    }
    if (previewMedia) {
      const ids = document.kind === 'numbers' ? numbersMediaIds(document.sheets)
        : slideMediaIds(document.kind === 'pages' ? document.pages.map(page => page.canvas.slide) : document.presentation.slides);
      await previewMedia.publish(ids, media => {
        if (document.kind === 'key') document.presentation.media = media;
        else document.media = media;
        self.postMessage({ id: request.id, document } satisfies ParseResponse);
      });
    } else {
      closeSourcePort();
      self.postMessage({ id: request.id, document } satisfies ParseResponse);
      if (context && sensitive && document.kind !== 'key') {
        clearIworkMedia(context.media);
        context.media = {};
      }
    }
    if (document.kind === 'key') clearDocument();
  } catch (error) {
    if (request.kind === 'document') clearDocument();
    const response: ParseResponse = {
      id: request.id,
      error: error instanceof Error ? error.message : String(error),
      errorCode: previewPasswordErrorCode(error),
      ...(error instanceof Error ? {
        errorName: error.name,
        ...('status' in error && typeof error.status === 'number' ? { status: error.status } : {})
      } : {})
    };
    self.postMessage(response);
  } finally {
    if (sensitive && buffered) clearIworkBytes(buffered);
  }
});
