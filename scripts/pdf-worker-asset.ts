import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { minify } from 'terser';
import type { Plugin } from 'vite';

const workerEntry = 'pdfjs-dist/build/pdf.worker.min.mjs';
const workerName = 'pdf.worker.min.mjs';
const developmentName = 'filens-pdf.worker.mjs';
const require = createRequire(import.meta.url);

export function isPdfWorker(file: string): boolean {
  return file.replaceAll('\\', '/').endsWith('/' + workerEntry);
}

export async function readPdfWorker(minified: boolean): Promise<Buffer> {
  const [upstream, storage, rangeRequests] = await Promise.all([
    readFile(require.resolve('pdfjs-dist/build/pdf.worker.mjs'), 'utf8'),
    readFile(new URL('../packages/pdf/src/range-bytes.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../packages/pdf/src/range-requests.mjs', import.meta.url), 'utf8')
  ]);
  let source = patchRangeStorage(upstream, storage);
  source = patchRangeRequests(source, rangeRequests);
  source = replace(source, '    this._reader.cancel(reason);', '    this._reader.cancel(reason).catch(() => {});', 2);
  source = patchTextRanges(source);
  source = patchPageLookupRanges(source);
  source = patchNavigationRanges(source);
  source = patchOperatorRanges(source);
  source = patchAnnotationRanges(source);
  source = patchAttachments(source);
  if (!minified) return Buffer.from(source);
  const { code } = await minify(source, {
    module: true, ecma: 2020, format: { comments: /@license|@licstart|@preserve|^!|pdfjsVersion/ }
  });
  return Buffer.from(code!);
}

export function pdfWorkerAsset(): Plugin {
  let developmentUrl = '';
  let source: Promise<Buffer> | undefined;
  return {
    name: 'filens-pdf-worker',
    enforce: 'pre',
    configureServer(server) {
      developmentUrl = server.config.base + developmentName;
      server.middlewares.use(async (request, response, next) => {
        if (request.url?.split('?', 1)[0] !== developmentUrl) return next();
        try {
          const bytes = await (source ??= readPdfWorker(false));
          response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          response.end(bytes);
        } catch (error) { next(error); }
      });
    },
    async load(id) {
      if (!id.endsWith('?url') || !isPdfWorker(id.slice(0, -4))) return;
      if (developmentUrl) return `export default ${JSON.stringify(developmentUrl)};`;
      const reference = this.emitFile({ type: 'asset', name: workerName, source: await (source ??= readPdfWorker(true)) });
      return `export default import.meta.ROLLUP_FILE_URL_${reference};`;
    }
  };
}

export function pdfDocumentPages(): Plugin {
  return {
    name: 'filens-pdf-document-pages',
    enforce: 'pre',
    config: () => ({ optimizeDeps: { exclude: ['pdfjs-dist'] } }),
    transform(code, id) {
      if (!id.split('?')[0].replaceAll('\\', '/').endsWith('/pdfjs-dist/build/pdf.mjs')) return;
      // The display module is imported privately by the preview and uses ES exports.
      const globals = /\{\n  globalThis\._pdfjsTestingUtils = \{[\s\S]*?\n\}\nglobalThis\.pdfjsLib = \{[\s\S]*?\n\};/.exec(code)?.[0];
      if (!globals) throw new Error('PDF.js changed its display globals.');
      code = replace(code, globals, '');
      const mapper = /class PagesMapper \{[\s\S]*?\n\}/.exec(code)?.[0];
      if (!mapper) throw new Error('PDF.js changed its page mapper.');
      // Each transport owns its page count, mapping and cache listener.
      let source = replace(code, mapper, mapper.replace(/^  static (#\w+)/gm, '  $1').replaceAll('PagesMapper.#', 'this.#'));
      source = replace(source, '  #pagesMapper = PagesMapper.instance;\n  constructor(pageIndex,',
        '  get #pagesMapper() { return this._transport.pagesMapper; }\n  constructor(pageIndex,');
      source = replace(source, '  #pagesMapper = PagesMapper.instance;\n  constructor(messageHandler,',
        '  #pagesMapper = new PagesMapper();\n  get pagesMapper() { return this.#pagesMapper; }\n  constructor(messageHandler,');
      return '/*! FiLens modification: document-local page state, offscreen proxy release and range cleanup. */\n'
        + patchPageProxies(patchHttpRangeResponses(patchDisplayRangeCleanup(source)));
    }
  };
}

function patchDisplayRangeCleanup(source: string): string {
  // A fetch reader can already be errored when the transport cancels it.
  source = replace(source, `    this._reader?.cancel(reason);
    this._abortController.abort();`, `    this._reader?.cancel(reason).catch(() => {});
    this._abortController.abort();`, 2);
  source = replace(source, `  getRangeReader(begin, end) {
    const reader = super.getRangeReader(begin, end);
    if (reader) {
      reader.onDone = () => this._rangeReaders.delete(reader);`, `  getRangeReader(begin, end) {
    const transport = this._source.pdfDataRangeTransport;
    if (transport.openBlobRange) {
      const reader = transport.openBlobRange(begin, end);
      this._rangeReaders.add(reader);
      return reader;
    }
    const reader = super.getRangeReader(begin, end);
    if (reader) {
      reader.onDone = () => this._rangeReaders.delete(reader);`);
  const start = source.indexOf('    messageHandler.on("GetRangeReader",'), end = source.indexOf('    messageHandler.on("GetDoc",', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its range reader handler.');
  const original = source.slice(start, end);
  let handler = replace(original, '      const rangeReader = this.#networkStream.getRangeReader(data.begin, data.end);',
    `      const stream = this.#networkStream;
      const rangeReader = stream.getRangeReader(data.begin, data.end);`);
  handler = replace(handler, '        rangeReader.read().then(function ({', '        return rangeReader.read().then(function ({');
  handler = replace(handler, '          if (done) {\n            sink.close();',
    '          if (done) {\n            stream._rangeReaders.delete(rangeReader);\n            sink.close();');
  handler = replace(handler, '        }).catch(reason => {\n          sink.error(reason);',
    '        }).catch(reason => {\n          stream._rangeReaders.delete(rangeReader);\n          sink.error(reason);');
  handler = replace(handler, `        rangeReader.cancel(reason);
        sink.ready.catch(readyReason => {
          if (this.destroyed) {
            return;
          }
          throw readyReason;
        });`, `        stream._rangeReaders.delete(rangeReader);
        rangeReader.cancel(reason);
        // The worker intentionally rejects backpressure when it cancels this stream.
        sink.ready.catch(() => {});`);
  return replace(source, original, handler);
}

function patchHttpRangeResponses(source: string): string {
  source = replace(source, '      this._filename = extractFilenameFromHeader(responseHeaders);',
    `      this._filename = extractFilenameFromHeader(responseHeaders);
      if (allowRangeRequests) {
        stream._rangeValidators = ["ETag", "Last-Modified"].map(name => [name, responseHeaders.get(name)]);
      }`);
  const start = source.indexOf('class PDFFetchStreamRangeReader extends'), end = source.indexOf(';// ./src/display/network.js', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its HTTP range reader.');
  const original = source.slice(start, end);
  let reader = replace(original, '    super(stream, begin, end);',
    `    super(stream, begin, end);
    this._remaining = end - begin;
    // The response can fail before the worker asks the reader for its first chunk.
    this._readCapability.promise.catch(() => {});`);
  reader = replace(reader, '      ensureResponseStatus(response.status, url);',
    String.raw`      ensureResponseStatus(response.status, url);
      const contentRange = response.headers.get("Content-Range");
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(contentRange ?? "");
      // A CORS response can hide Content-Range; status and length still apply.
      const matches = contentRange === null && response.type === "cors" || range &&
        Number(range[1]) === begin && Number(range[2]) === end - 1 && Number(range[3]) === stream._fullReader.contentLength;
      const length = response.headers.get("Content-Length");
      const encoding = response.headers.get("Content-Encoding");
      if (response.status !== 206 || !matches || length !== null && Number(length) !== this._remaining ||
          encoding && encoding.toLowerCase() !== "identity") {
        throw new Error("Invalid PDF byte range response.");
      }
      if (stream._rangeValidators?.some(([name, value]) => value && response.headers.get(name) !== value)) {
        throw new Error("PDF byte range belongs to a different document revision.");
      }`);
  reader = replace(reader, '    }).catch(this._readCapability.reject);', `    }).catch(reason => {
      this.cancel(reason);
      this._readCapability.reject(reason);
    });`);
  reader = replace(reader, '    if (done) {', `    this._remaining -= value?.byteLength ?? 0;
    if (!this._abortController.signal.aborted && (this._remaining < 0 || done && this._remaining !== 0)) {
      const error = new Error("Invalid PDF byte range response length.");
      this.cancel(error);
      throw error;
    }
    if (done) {`);
  return replace(source, original, reader);
}

function patchPageProxies(source: string): string {
  source = replace(source, '  #pagePromises = new Map();', '  #pagePromises = new Map();\n  #pageMetadata = new Map();\n  #nextPageId = 0;');
  source = replace(source, '    this.#pageRefCache.clear();', '    this.#pageRefCache.clear();\n    this.#pageMetadata.clear();');
  source = replace(source, `    const promise = this.messageHandler.sendWithPromise("GetPage", {
      pageIndex: newPageIndex
    }).then(pageInfo => {`, `    const metadata = this.#pageMetadata.get(newPageIndex);
    const promise = (metadata ? Promise.resolve(metadata) : this.messageHandler.sendWithPromise("GetPage", {
      pageIndex: newPageIndex
    })).then(pageInfo => {`);
  source = replace(source, '      this.#pageCache.set(pageIndex, page);',
    '      page.filensPage = ++this.#nextPageId;\n      this.#pageCache.set(pageIndex, page);');
  source = replace(source, '  async getPageIndex(ref) {', `  releasePage(page) {
    const index = page.pageNumber - 1;
    if (this.destroyed || this.#pageCache.get(index) !== page) return;
    const pageIndex = this.#pagesMapper.getPageId(index + 1) - 1;
    this.#pageMetadata.set(pageIndex, page._pageInfo);
    this.#pageCache.delete(index);
    this.#pagePromises.delete(index);
    void page._destroy();
    page._intentStates.clear();
    this.messageHandler.send("ReleasePage", { pageIndex, ref: page.ref });
  }
  async getPageIndex(ref) {`);
  source = replace(source, '      intent: renderingIntent,\n      cacheKey,',
    '      intent: renderingIntent,\n      cacheKey,\n      filensPage: this.filensPage,');
  source = replace(source, '      page._startRenderPage(data.transparency, data.cacheKey);',
    '      if (page && page.filensPage === data.filensPage) page._startRenderPage(data.transparency, data.cacheKey);');
  source = replace(source, 'messageHandler.on("obj", ([id, pageIndex, type, imageData]) => {',
    'messageHandler.on("obj", ([id, pageIndex, type, imageData, filensPage]) => {');
  source = replace(source, '      if (pageProxy.objs.has(id)) {', `      if (!pageProxy || pageProxy.filensPage !== filensPage) {
        imageData?.bitmap?.close();
        return;
      }
      if (pageProxy.objs.has(id)) {`);
  const start = source.indexOf('  _pumpOperatorList({'), end = source.indexOf('  _abortOperatorList({', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its operator-list reader.');
  const pump = source.slice(start, end);
  return replace(source, pump, replace(pump, 'if (this._transport.destroyed) {', 'if (this.destroyed || this._transport.destroyed) {', 2));
}

function patchRangeStorage(upstream: string, storage: string): string {
  const start = 'class ChunkedStream extends Stream {';
  const end = 'class ChunkedStreamManager {';
  const first = upstream.indexOf(start), last = upstream.indexOf(end);
  if (first < 0 || last <= first) throw new Error('PDF.js changed its range stream.');
  let stream = upstream.slice(first, last);
  // Keep the original fast contiguous storage for smaller files.
  stream = replace(stream, 'super(new Uint8Array(length), 0, length, null);', `const sparse = length > 16 * 1024 * 1024;
    super(new Uint8Array(sparse ? 0 : length), 0, length, null);
    if (sparse) this.bytes = new PdfRangeBytes(length, chunkSize);`);
  stream = replace(stream, '    this.bytes.set(new Uint8Array(chunk), begin);',
    `    if (chunk instanceof PdfRangeBytes) this.bytes.commitRange(chunk, begin);
    else this.bytes.set(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk), begin);`);
  stream = replace(stream, 'return this.bytes[this.pos++];',
    'return this.bytes instanceof PdfRangeBytes ? this.bytes.byteAt(this.pos++) : this.bytes[this.pos++];');
  stream = replace(stream, '  getBaseStreams() {', `  clone() {
    if (!(this.bytes instanceof PdfRangeBytes)) return super.clone();
    return new Stream(this.getByteRange(this.start, this.end).slice(), 0, this.length, this.dict.clone());
  }
  getBaseStreams() {`);
  let source = upstream.slice(0, first) + '/*! FiLens modification: allocate PDF range storage by received chunk. */\n'
    + storage.replace('export class', 'class') + '\n' + stream + upstream.slice(last);
  source = replace(source, 'new Uint8Array(stream.bytes.buffer, stream.start, stream.end - stream.start)',
    'stream.getByteRange(stream.start, stream.end)');
  source = replace(source, 'length: stream.bytes.byteLength', 'length: stream.end');
  source = replace(source, 'then(stream => stream.bytes)', 'then(stream => stream.getByteRange(0, stream.end))');
  source = replace(source, 'return stream.bytes;', 'return stream.getByteRange(0, stream.end);', 2);
  source = replace(source, 'originalData: stream.bytes,', 'originalData: stream.getByteRange(0, stream.end),');
  return source.replace(/^\/\/# sourceMappingURL=.*$/m, '');
}

function replace(source: string, original: string, replacement: string, count = 1): string {
  const parts = source.split(original);
  if (parts.length !== count + 1) throw new Error(`PDF.js source changed near "${original}".`);
  return parts.join(replacement);
}

function patchRangeRequests(source: string, requests: string): string {
  source = replace(source, 'class ChunkedStreamManager {', requests.replace('export class', 'class') + `
class ChunkedStreamManager {
  #rangeRequests = new PdfRangeRequests(this);`);
  const start = source.indexOf('  sendRequest(begin, end) {');
  const end = source.indexOf('  requestAllChunks(', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its range request manager.');
  source = replace(source, source.slice(start, end), `  async sendRequest(begin, end, rangeReader, signal) {
    const chunkSize = this.stream.bytes instanceof PdfRangeBytes ? this.chunkSize : 0;
    try {
      const chunk = await PdfRangeBytes.read(rangeReader, end - begin, chunkSize, signal);
      if (!this.aborted && !signal?.aborted) this.onReceiveData({ chunk, begin });
    } finally {
      this.pdfStream._rangeReaders.delete(rangeReader);
    }
  }
`);
  source = replace(source, `    if (!noFetch) {
      const missingChunks = this.stream.getMissingChunks();
      this._requestChunks(missingChunks);
    }
    return this._loadedStreamCapability.promise;`, `    if (noFetch) return this._loadedStreamCapability.promise;
    // Scope transfer failures to this call so a later read can fetch the missing bytes.
    return this._requestChunks(this.stream.getMissingChunks()).then(() => {
      if (this.aborted) throw new AbortException("PDF byte range reads cancelled.");
      return this.stream;
    });`);
  source = replace(source, '        this._requestChunks([nextEmptyChunk]);',
    '        void this._requestChunks([nextEmptyChunk]).catch(() => {});');
  source = replace(source, '  _requestChunks(chunks) {', '  _requestChunks(chunks, signal, canCancel) {\n    signal?.throwIfAborted();');
  source = replace(source, '    if (chunksNeeded.size === 0) {\n      return Promise.resolve();',
    '    if (chunksNeeded.size === 0) {\n      this._chunksNeededByRequest.delete(requestId);\n      return Promise.resolve();');
  source = replace(source, '        this.sendRequest(begin, end).catch(capability.reject);',
    '        void this.#rangeRequests.send(begin, end, Boolean(signal && canCancel));');
  source = replace(source, '    return capability.promise.catch(reason => {\n      if (this.aborted) {', `    let ready = capability.promise;
    if (signal) {
      const abort = () => this.#rangeRequests.removeWaiter(requestId, signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      ready = ready.finally(() => signal.removeEventListener("abort", abort));
    }
    return ready.catch(reason => {
      if (this.aborted && !signal) {`);
  source = replace(source, '  requestRange(begin, end) {\n    end = Math.min', '  requestRange(begin, end, signal, canCancel) {\n    end = Math.min');
  source = replace(source, 'return this._requestChunks(chunks);\n  }\n  requestRanges', 'return this._requestChunks(chunks, signal, canCancel);\n  }\n  requestRanges');
  source = replace(source, '  requestRanges(ranges = []) {', '  requestRanges(ranges = [], signal, canCancel) {');
  source = replace(source, 'return this._requestChunks(chunksToRequest);', 'return this._requestChunks(chunksToRequest, signal, canCancel);');
  source = replace(source, '            loadDocument(true).then(onSuccess, onFailure);\n          });',
    `            loadDocument(true).then(onSuccess, onFailure);
          }, error => {
            if (!terminated) onFailure(error);
          });`);
  return replace(source, '    for (const requestId of loadedRequests) {', '    for (const requestId of loadedRequests) {\n      this._chunksNeededByRequest.delete(requestId);');
}

function patchTextRanges(source: string): string {
  // A signal belongs to one text stream, including when another reader needs the same range.
  source = replace(source, '  async ensure(obj, prop, args) {\n    try {',
    '  async ensure(obj, prop, args, signal) {\n    signal?.throwIfAborted();\n    try {');
  source = replace(source, '      await this.requestRange(ex.begin, ex.end);\n      return this.ensure(obj, prop, args);',
    '      await this.streamManager.requestRange(ex.begin, ex.end, signal, true);\n      return this.ensure(obj, prop, args, signal);');
  source = replace(source, '  ensureCatalog(prop, args) {\n    return this.ensure(this.pdfDocument.catalog, prop, args);',
    '  ensureCatalog(prop, args, signal) {\n    return this.ensure(this.pdfDocument.catalog, prop, args, signal);');
  source = replace(source, '  async getContentStream() {\n    const content = await this.pdfManager.ensure(this, "content");',
    '  async getContentStream(signal) {\n    const content = await this.pdfManager.ensure(this, "content", undefined, signal);');
  source = replace(source, `  async loadResources(keys) {
    await (this.#resourcesPromise ??= this.pdfManager.ensure(this, "resources"));
    await ObjectLoader.load(this.resources, keys, this.xref);
  }
  async #getMergedResources(streamDict, keys) {`, `  async loadResources(keys, signal) {
    // Only requests without a cancellation signal reuse the document-lifetime promise.
    if (signal) await this.pdfManager.ensure(this, "resources", undefined, signal);
    else await (this.#resourcesPromise ??= this.pdfManager.ensure(this, "resources"));
    await ObjectLoader.load(this.resources, keys, this.xref, signal);
  }
  async #getMergedResources(streamDict, keys, signal) {`);
  source = replace(source, 'await ObjectLoader.load(localResources, keys, this.xref);',
    'await ObjectLoader.load(localResources, keys, this.xref, signal);');
  source = replace(source, '  async #getMergedResources(streamDict, keys, signal) {\n    const localResources',
    '  async #getMergedResources(streamDict, keys, signal) {\n    signal?.throwIfAborted();\n    const localResources');
  source = replace(source, '    this.xref = xref;\n  }\n  async load() {\n    const {\n      keys,\n      dict',
    '    this.xref = xref;\n  }\n  async load(signal) {\n    const {\n      keys,\n      dict');
  source = replace(source, 'await this.#walk(nodesToVisit);', 'await this.#walk(nodesToVisit, signal);');
  source = replace(source, '  async #walk(nodesToVisit) {', '  async #walk(nodesToVisit, signal) {\n    signal?.throwIfAborted();');
  source = replace(source, '            await this.xref.stream.manager.requestAllChunks();', `            const manager = this.xref.stream.manager;
            if (signal) await manager.requestRange(0, manager.length, signal, true);
            else await manager.requestAllChunks();`);
  source = replace(source, 'await this.xref.stream.manager.requestRanges(pendingRequests);',
    'await this.xref.stream.manager.requestRanges(pendingRequests, signal, true);');
  source = replace(source, 'await this.#walk(nodesToRevisit);', 'await this.#walk(nodesToRevisit, signal);');
  source = replace(source, '  static async load(obj, keys, xref) {', '  static async load(obj, keys, xref, signal) {');
  source = replace(source, 'await objLoader.load();', 'await objLoader.load(signal);');
  source = replace(source, `    intersector = null
  }) {
    const contentStreamPromise = this.getContentStream();
    const resourcesPromise = this.loadResources(RESOURCES_KEYS_TEXT_CONTENT);
    const langPromise = this.pdfManager.ensureCatalog("lang");
    const [contentStream,, lang] = await Promise.all([contentStreamPromise, resourcesPromise, langPromise]);
    const resources = await this.#getMergedResources(contentStream.dict, RESOURCES_KEYS_TEXT_CONTENT);`,
    `    intersector = null,
    signal
  }) {
    const contentStreamPromise = this.getContentStream(signal);
    const resourcesPromise = this.loadResources(RESOURCES_KEYS_TEXT_CONTENT, signal);
    const langPromise = this.pdfManager.ensureCatalog("lang", undefined, signal);
    const [contentStream,, lang] = await Promise.all([contentStreamPromise, resourcesPromise, langPromise]);
    signal?.throwIfAborted();
    const resources = await this.#getMergedResources(contentStream.dict, RESOURCES_KEYS_TEXT_CONTENT, signal);`);
  source = replace(source, '  getPage(pageIndex) {\n    const cachedPromise = this.#pagePromises.get(pageIndex);',
    '  getPage(pageIndex, cache = true, signal) {\n    signal?.throwIfAborted();\n    const cachedPromise = this.#pagePromises.get(pageIndex);');
  source = replace(source, '  #pagePromises = new Map();', '  #pagePromises = new Map();\n  #searchPageRefs = new Map();');
  source = replace(source, '    let promise;\n    if (xfaFactory) {\n      promise = Promise.resolve([Dict.empty, null]);',
    `    let promise;
    const searchRef = this.#searchPageRefs.get(pageIndex);
    if (searchRef) {
      promise = this.xref.fetchAsync(searchRef, undefined, signal).then(dict => [dict, searchRef]);
    } else if (xfaFactory) {
      promise = Promise.resolve([Dict.empty, null]);`);
  source = replace(source, '    promise = promise.then(([pageDict, ref]) => new Page({',
    `    const createPage = ([pageDict, ref]) => new Page({`);
  source = replace(source, '    }));\n    this.#pagePromises.set(pageIndex, promise);\n    return promise;\n  }\n  async checkFirstPage',
    `    });
    promise = promise.then(entry => {
      signal?.throwIfAborted();
      const existing = this.#pagePromises.get(pageIndex);
      if (signal && existing) return existing;
      const ref = entry[1];
      if (!cache && ref && !existing) this.#searchPageRefs.set(pageIndex, ref);
      const page = createPage(entry);
      if (signal && cache) {
        this.#searchPageRefs.delete(pageIndex);
        this.#pagePromises.set(pageIndex, Promise.resolve(page));
      }
      return page;
    });
    // A cancelled lookup is safe to retry because the worker caches only its completed page.
    if (cache && !signal) {
      this.#searchPageRefs.delete(pageIndex);
      this.#pagePromises.set(pageIndex, promise);
    }
    return promise;
  }
  async checkFirstPage`);
  source = replace(source, '  getPage(pageIndex) {\n    return this.pdfDocument.getPage(pageIndex);',
    '  getPage(pageIndex, cache, signal) {\n    return this.pdfDocument.getPage(pageIndex, cache, signal);');
  source = replace(source, `      pdfManager.getPage(pageId).then(function (page) {
        const task = new WorkerTask("GetTextContent: page " + pageIndex);
        startWorkerTask(task);
        const start = verbosity >= VerbosityLevel.INFOS ? Date.now() : 0;
        page.extractTextContent({
          handler,
          task,
          sink,
          includeMarkedContent,
          disableNormalization
        }).then(function () {
          finishWorkerTask(task);
          if (start) {
            info(\`page=\${pageIndex + 1} - getTextContent: time=\` + \`\${Date.now() - start}ms\`);
          }
          sink.close();
        }, function (reason) {
          finishWorkerTask(task);
          if (task.terminated) {
            return;
          }
          sink.error(reason);
        });
      });`, `      const controller = data.filensCancelRanges ? new AbortController() : undefined;
      let task;
      sink.onCancel = () => {
        task?.terminate();
        controller?.abort(new AbortException("PDF text read cancelled."));
      };
      // Reuse a page the renderer already opened. A search alone need not keep it.
      void pdfManager.getPage(pageId, false, controller?.signal).then(async page => {
        if (sink.isCancelled || terminated) return;
        task = new WorkerTask("GetTextContent: page " + pageIndex);
        startWorkerTask(task);
        const start = verbosity >= VerbosityLevel.INFOS ? Date.now() : 0;
        await page.extractTextContent({
          handler,
          task,
          sink,
          includeMarkedContent,
          disableNormalization,
          signal: controller?.signal
        });
        if (task.terminated) return;
        if (start) info("page=" + (pageIndex + 1) + " - getTextContent: time=" + (Date.now() - start) + "ms");
        sink.close();
      }).catch(reason => {
        if (!sink.isCancelled && !task?.terminated && !terminated) sink.error(reason);
      }).finally(() => {
        controller?.abort();
        if (task) finishWorkerTask(task);
      });`);
  source = replace(source, '      if (this.options.ignoreErrors) {\n        warn(`getTextContent - ignoring errors during',
    '      if (task.terminated) return;\n      if (this.options.ignoreErrors) {\n        warn(`getTextContent - ignoring errors during');
  return source;
}

function patchPageLookupRanges(source: string): string {
  source = replace(source, '  async fetchAsync(ref, suppressEncryption) {\n    try {',
    '  async fetchAsync(ref, suppressEncryption, signal) {\n    signal?.throwIfAborted();\n    try {');
  source = replace(source, '      await this.pdfManager.requestRange(ex.begin, ex.end);\n      return this.fetchAsync(ref, suppressEncryption);',
    `      if (signal && this.pdfManager.streamManager) await this.pdfManager.streamManager.requestRange(ex.begin, ex.end, signal, true);
      else await this.pdfManager.requestRange(ex.begin, ex.end);
      return this.fetchAsync(ref, suppressEncryption, signal);`);
  const start = source.indexOf('  async getPageDict(pageIndex) {');
  const end = source.indexOf('  async getAllPageDicts(', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its page tree lookup.');
  const original = source.slice(start, end);
  let lookup = replace(original, 'getPageDict(pageIndex)', 'getPageDict(pageIndex, signal)');
  for (const reference of ['currentNode', 'type', 'count', 'kids']) lookup = replace(lookup,
    `xref.fetchAsync(${reference})`, `xref.fetchAsync(${reference}, undefined, signal)`, reference === 'type' ? 2 : 1);
  lookup = replace(lookup, 'if (currentNode === this.toplevelPagesDict &&', 'if (!signal && currentNode === this.toplevelPagesDict &&');
  source = replace(source, original, lookup);
  source = replace(source, 'async #getLinearizationPage(pageIndex) {', 'async #getLinearizationPage(pageIndex, signal) {');
  source = replace(source, '      const obj = await xref.fetchAsync(ref);\n      if (obj instanceof Dict) {\n        let type = obj.getRaw("Type");\n        if (type instanceof Ref) {\n          type = await xref.fetchAsync(type);',
    '      const obj = await xref.fetchAsync(ref, undefined, signal);\n      if (obj instanceof Dict) {\n        let type = obj.getRaw("Type");\n        if (type instanceof Ref) {\n          type = await xref.fetchAsync(type, undefined, signal);');
  source = replace(source, '      warn(`_getLinearizationPage: "${reason.message}".`);\n      return catalog.getPageDict(pageIndex);',
    '      signal?.throwIfAborted();\n      warn(`_getLinearizationPage: "${reason.message}".`);\n      return catalog.getPageDict(pageIndex, signal);');
  source = replace(source, 'promise = this.#getLinearizationPage(pageIndex);', 'promise = this.#getLinearizationPage(pageIndex, signal);');
  source = replace(source, 'promise = catalog.getPageDict(pageIndex);', 'promise = catalog.getPageDict(pageIndex, signal);');
  return replace(source, `    handler.on("GetPage", function (data) {
      return pdfManager.getPage(data.pageIndex).then(function (page) {
        return Promise.all([pdfManager.ensure(page, "rotate"), pdfManager.ensure(page, "ref"), pdfManager.ensure(page, "userUnit"), pdfManager.ensure(page, "view")]).then(function ([rotate, ref, userUnit, view]) {
          return {
            rotate,
            ref,
            refStr: ref?.toString() ?? null,
            userUnit,
            view
          };
        });
      });
    });`, `    handler.on("GetPage", function (data, sink) {
      const read = async signal => {
        const page = await pdfManager.getPage(data.pageIndex, !signal, signal);
        const [rotate, ref, userUnit, view] = await Promise.all(
          ["rotate", "ref", "userUnit", "view"].map(key => pdfManager.ensure(page, key, undefined, signal)));
        return { rotate, ref, refStr: ref?.toString() ?? null, userUnit, view };
      };
      if (!sink) return read();
      const controller = new AbortController();
      sink.onCancel = () => controller.abort(new AbortException("PDF page lookup cancelled."));
      void read(controller.signal).then(info => {
        if (sink.isCancelled || terminated) return;
        sink.enqueue(info);
        sink.close();
      }, reason => {
        if (!sink.isCancelled && !terminated) sink.error(reason);
      }).finally(() => controller.abort());
    });
    handler.on("ReleasePage", ({ pageIndex, ref }) => pdfManager.pdfDocument.releasePage(pageIndex, ref));`);
}

function patchNavigationRanges(source: string): string {
  // Name trees are ordered by stored bytes. Decoded names alone can force a full scan.
  source = replace(source, '        resultObj.dest = stringToPDFString(dest, true);', `        resultObj.dest = stringToPDFString(dest, true);
        if (dest !== resultObj.dest) resultObj.filensDestinationKey = dest;`);
  source = replace(source, '  getDestination(id) {', '  getDestination(id, key) {');
  source = replace(source, '        const dest = fetchDest(obj.get(id));', `        const exact = key === undefined ? null : fetchDest(obj.get(key));
        const dest = exact ?? fetchDest(obj.get(id));`);
  source = replace(source, '  get documentOutline() {', `  async getFilensOutlineBatch(start, signal) {
    let ref;
    if (start) ref = Ref.fromString(start);
    else {
      const outline = await this.pdfManager.ensure(this.#catDict, "get", ["Outlines"], signal);
      ref = outline instanceof Dict ? outline.getRaw("First") : null;
    }
    const items = [], seen = new RefSet();
    while (ref instanceof Ref && !seen.has(ref) && items.length < 100) {
      seen.put(ref);
      const dict = await this.xref.fetchAsync(ref, undefined, signal);
      if (!(dict instanceof Dict)) return { items };
      items.push(await this.pdfManager.ensure(this, "readFilensOutlineItem", [dict, ref], signal));
      ref = dict.getRaw("Next");
    }
    return { items, next: ref instanceof Ref && !seen.has(ref) ? ref.toString() : undefined };
  }
  readFilensOutlineItem(dict, ref) {
    const data = { dest: null, url: null };
    Catalog.parseDestDictionary({ destDict: dict, resultObj: data, docBaseUrl: this.baseUrl, deferAttachment: true });
    const title = dict.get("Title"), flags = dict.get("F") || 0, child = dict.getRaw("First");
    return { ref: ref.toString(), child: child instanceof Ref ? child.toString() : undefined,
      title: typeof title === "string" ? stringToPDFString(title) : "", dest: data.dest, destKey: data.filensDestinationKey, url: data.url,
      attachment: data.filensAttachment, action: data.action,
      bold: !!(flags & 2), italic: !!(flags & 1) };
  }
  get documentOutline() {`);
  const start = source.indexOf('  getPageIndex(pageRef) {'), end = source.indexOf('  get baseUrl() {', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its outline page lookup.');
  const original = source.slice(start, end);
  let lookup = replace(original, 'getPageIndex(pageRef)', 'getPageIndex(pageRef, signal)');
  lookup = replace(lookup, '    const xref = this.xref;', '    const { xref, pdfManager } = this;');
  for (const ref of ['kidRef', 'kid']) lookup = replace(lookup, `xref.fetchAsync(${ref})`, `xref.fetchAsync(${ref}, undefined, signal)`);
  lookup = replace(lookup, 'return node.getAsync("Parent");', 'return pdfManager.ensure(node, "get", ["Parent"], signal);');
  lookup = replace(lookup, 'return parent.getAsync("Kids");', 'return pdfManager.ensure(parent, "get", ["Kids"], signal);');
  lookup = replace(lookup, 'kidPromises.push(xref.fetchAsync(kid, undefined, signal).then(function (obj) {',
    'kidPromises.push(xref.fetchAsync(kid, undefined, signal).then(async function (obj) {');
  lookup = replace(lookup, 'total += obj.get("Count");', 'const count = await pdfManager.ensure(obj, "get", ["Count"], signal);\n              total += count;');
  lookup = replace(lookup, '    const next = ref => pagesBeforeRef(ref).then(args => {', `    const visited = new RefSet();
    const next = ref => {
      signal?.throwIfAborted();
      if (!(ref instanceof Ref) || visited.has(ref)) throw new FormatError("Invalid bookmark page tree.");
      visited.put(ref);
      return pagesBeforeRef(ref).then(args => {`);
  lookup = replace(lookup, '      return next(parentRef);\n    });', '        return next(parentRef);\n      });\n    };');
  source = replace(source, original, lookup);
  return replace(source, '    handler.on("GetOptionalContentConfig", function (data) {', `    handler.on("GetFilensNavigation", function ({ destination, destKey, pageIndex, outlineStart }, sink) {
      const controller = new AbortController(), signal = controller.signal;
      const task = new WorkerTask("PDF navigation");
      startWorkerTask(task);
      sink.onCancel = reason => controller.abort(reason);
      const read = async () => {
        if (pageIndex !== undefined) {
          const page = await pdfManager.getPage(pageIndex, false, signal);
          const annotations = await page._loadParsedAnnotations(signal);
          return annotations.flatMap(annotation => {
            const { data } = annotation;
            if ((data.filensFileIndex === undefined && data.subtype !== "Link") || !annotation.mustBeViewed()) return [];
            if (data.filensFileIndex !== undefined) return [{
              rect: data.rect, label: data.contentsObj?.str,
              attachment: { target: { page: pageIndex, annotation: data.filensFileIndex }, label: "" },
              attachmentIcon: data.hasAppearance || data.fillAlpha === 0 ? undefined : /paperclip/i.test(data.name) ? "paperclip" : "pushpin",
              attachmentOpacity: data.fillAlpha ?? undefined
            }];
            if (!(data.dest || data.url || data.filensAttachment || data.action)) return [];
            return [{ rect: data.rect, quadPoints: data.quadPoints, dest: data.dest, destKey: data.filensDestinationKey, url: data.url,
              label: data.contentsObj?.str, attachment: data.filensAttachment, action: data.action }];
          });
        }
        if (destination === undefined) return pdfManager.ensureCatalog("getFilensOutlineBatch", [outlineStart, signal], signal);
        const dest = typeof destination === "string" ? await pdfManager.ensureCatalog("getDestination", [destination, destKey], signal) : destination;
        if (!Array.isArray(dest)) return null;
        const target = dest[0];
        const index = Number.isInteger(target) ? target : target && Number.isInteger(target.num) && Number.isInteger(target.gen)
          ? await pdfManager.ensureCatalog("getPageIndex", [Ref.get(target.num, target.gen), signal], signal) : -1;
        return index < 0 ? null : { index, dest };
      };
      void read().then(result => {
        if (sink.isCancelled || terminated) return;
        sink.enqueue(result);
        sink.close();
      }, reason => {
        if (!sink.isCancelled && !terminated) sink.error(reason);
      }).finally(() => {
        controller.abort();
        finishWorkerTask(task);
      });
    });
    handler.on("GetOptionalContentConfig", function (data) {`);
}

function patchOperatorRanges(source: string): string {
  source = replace(source, '  async checkFirstPage(recoveryMode = false) {', `  releasePage(pageIndex, ref) {
    this.#pagePromises.delete(pageIndex);
    if (ref) this.#searchPageRefs.set(pageIndex, Ref.get(ref.num, ref.gen));
  }
  async checkFirstPage(recoveryMode = false) {`);
  source = replace(source, `    modifiedIds = null
  }) {
    const contentStreamPromise = this.getContentStream();
    const resourcesPromise = this.loadResources(RESOURCES_KEYS_OPERATOR_LIST);`, `    modifiedIds = null,
    signal
  }) {
    const contentStreamPromise = this.getContentStream(signal);
    const resourcesPromise = this.loadResources(RESOURCES_KEYS_OPERATOR_LIST, signal);`);
  source = replace(source, 'const resources = await this.#getMergedResources(contentStream.dict, RESOURCES_KEYS_OPERATOR_LIST);',
    'const resources = await this.#getMergedResources(contentStream.dict, RESOURCES_KEYS_OPERATOR_LIST, signal);\n      signal?.throwIfAborted();');
  return replace(source, `      pdfManager.getPage(pageId).then(function (page) {
        const task = new WorkerTask(\`GetOperatorList: page \${pageIndex}\`);
        startWorkerTask(task);
        const start = verbosity >= VerbosityLevel.INFOS ? Date.now() : 0;
        page.getOperatorList({
          handler,
          sink,
          task,
          intent: data.intent,
          cacheKey: data.cacheKey,
          annotationStorage: data.annotationStorage,
          modifiedIds: data.modifiedIds,
          pageIndex
        }).then(function (operatorListInfo) {
          finishWorkerTask(task);
          if (start) {
            info(\`page=\${pageIndex + 1} - getOperatorList: time=\` + \`\${Date.now() - start}ms, len=\${operatorListInfo.length}\`);
          }
          sink.close();
        }, function (reason) {
          finishWorkerTask(task);
          if (task.terminated) {
            return;
          }
          sink.error(reason);
        });
      });`, `      const controller = data.filensCancelRanges ? new AbortController() : undefined;
      let task;
      // The evaluator can hold shared work, such as a cached Type 3 font promise.
      if (controller) sink.onCancel = () => controller.abort(new AbortException("PDF page drawing cancelled."));
      void pdfManager.getPage(pageId).then(async page => {
        if (sink.isCancelled || terminated) return;
        task = new WorkerTask("GetOperatorList: page " + pageIndex);
        task.annotationSignal = controller?.signal;
        startWorkerTask(task);
        const start = verbosity >= VerbosityLevel.INFOS ? Date.now() : 0;
        const pageHandler = data.filensPage === undefined ? handler : {
          send(action, value, transfers) {
            // Image decoding can finish after the document worker handler has closed.
            if (terminated) {
              for (const transfer of transfers ?? []) transfer.close?.();
              return;
            }
            if (action === "StartRenderPage") value.filensPage = data.filensPage;
            if (action === "obj") value.push(data.filensPage);
            return handler.send(action, value, transfers);
          },
          sendWithPromise: handler.sendWithPromise.bind(handler)
        };
        const operators = await page.getOperatorList({
          handler: pageHandler,
          sink,
          task,
          intent: data.intent,
          cacheKey: data.cacheKey,
          annotationStorage: data.annotationStorage,
          modifiedIds: data.modifiedIds,
          pageIndex,
          signal: controller?.signal
        });
        if (sink.isCancelled || task.terminated) return;
        if (start) info("page=" + (pageIndex + 1) + " - getOperatorList: time=" + (Date.now() - start) + "ms, len=" + operators.length);
        sink.close();
      }).catch(reason => {
        if (!sink.isCancelled && !task?.terminated && !terminated) sink.error(reason);
      }).finally(() => {
        controller?.abort();
        if (task) finishWorkerTask(task);
      });`);
}

function patchAnnotationRanges(source: string): string {
  source = replace(source, 'static async create(xref, ref, annotationGlobals, idFactory, collectFields, orphanFields, collectByType, pageRef) {',
    'static async create(xref, ref, annotationGlobals, idFactory, collectFields, orphanFields, collectByType, pageRef, signal) {');
  source = replace(source, 'annotationGlobals.pdfManager.ensure(this, "_create", [xref, ref, annotationGlobals, idFactory, collectFields, orphanFields, collectByType, pageIndex, pageRef]);',
    'annotationGlobals.pdfManager.ensure(this, "_create", [xref, ref, annotationGlobals, idFactory, collectFields, orphanFields, collectByType, pageIndex, pageRef], signal);');
  source = replace(source, `  get _parsedAnnotations() {
    const promise = this.pdfManager.ensure(this, "annotations").then(async annots => {`, `  get _parsedAnnotations() {
    return this._loadParsedAnnotations();
  }
  _loadParsedAnnotations(signal) {
    if (this.#areAnnotationsCached) return this._parsedAnnotations;
    const promise = this.pdfManager.ensure(this, "annotations", undefined, signal).then(async annots => {`);
  source = replace(source, '      const orphanFields = fieldObjects?.orphanFields;\n      const annotationPromises = [];',
    '      signal?.throwIfAborted();\n      const orphanFields = fieldObjects?.orphanFields;\n      const annotationPromises = [];');
  source = replace(source, 'this._localIdFactory, false, orphanFields, null, this.ref).catch(function (reason) {',
    'this._localIdFactory, false, orphanFields, null, this.ref, signal).catch(function (reason) {\n          signal?.throwIfAborted();');
  source = replace(source, `    this.#areAnnotationsCached = true;
    return shadow(this, "_parsedAnnotations", promise);`, `    const cache = value => {
      this.#areAnnotationsCached = true;
      return shadow(this, "_parsedAnnotations", value);
    };
    // A scoped draw can abandon its read without putting a rejected promise in the page cache.
    return signal ? promise.then(annotations => {
      signal.throwIfAborted();
      return this.#areAnnotationsCached ? this._parsedAnnotations : cache(Promise.resolve(annotations));
    }) : cache(promise);`);
  source = replace(source, 'await Promise.all([pageListPromise, this._parsedAnnotations, newAnnotationsPromise]);',
    'await Promise.all([pageListPromise, this._loadParsedAnnotations(signal), newAnnotationsPromise]);\n    signal?.throwIfAborted();');
  source = replace(source, '        opListPromises.push(annotation.getOperatorList(partialEvaluator, task, intent, annotationStorage).catch(function (reason) {',
    '        opListPromises.push(annotation.getOperatorList(partialEvaluator, task, intent, annotationStorage).catch(function (reason) {\n          signal?.throwIfAborted();');
  source = replace(source, '    const opLists = await Promise.all(opListPromises);',
    '    const opLists = await Promise.all(opListPromises);\n    signal?.throwIfAborted();');
  source = replace(source, '  async getAsync(key1, key2, key3) {', '  async getAsync(key1, key2, key3, signal) {');
  source = replace(source, 'return this.xref.fetchAsync(value, this.suppressEncryption);',
    'return this.xref.fetchAsync(value, this.suppressEncryption, signal);');
  source = replace(source, `  async loadResources(keys, appearance) {
    const resources = await appearance.dict.getAsync("Resources");
    if (resources) {
      await ObjectLoader.load(resources, keys, resources.xref);`, `  async loadResources(keys, appearance, signal) {
    const resources = await appearance.dict.getAsync("Resources", undefined, undefined, signal);
    if (resources) {
      await ObjectLoader.load(resources, keys, resources.xref, signal);`);
  return replace(source, '    const resources = await this.loadResources(RESOURCES_KEYS_OPERATOR_LIST, appearance);',
    '    const resources = await this.loadResources(RESOURCES_KEYS_OPERATOR_LIST, appearance, task.annotationSignal);\n    task.annotationSignal?.throwIfAborted();');
}

function patchAttachments(source: string): string {
  source = replace(source, '  getAll(isRaw = false) {', '  getAll(isRaw = false, maxEntries = Infinity) {');
  source = replace(source, '        map.set(xref.fetchIfRef(entries[i]), isRaw ? entries[i + 1] : xref.fetchIfRef(entries[i + 1]));', `
        const key = xref.fetchIfRef(entries[i]);
        if (map.size >= maxEntries && !map.has(key)) throw new FormatError("PDF contains too many attachments.");
        map.set(key, isRaw ? entries[i + 1] : xref.fetchIfRef(entries[i + 1]));`);
  source = replace(source, `  get attachments() {
    const obj = this.#catDict.get("Names");
    let attachments = null;
    if (obj instanceof Dict && obj.has("EmbeddedFiles")) {
      const nameTree = new NameTree(obj.getRaw("EmbeddedFiles"), this.xref);
      for (const [key, value] of nameTree.getAll()) {`, `
  /*! FiLens modification: resolve named attachment payloads on demand. */
  get filensAttachmentTree() {
    const names = this.#catDict.get("Names");
    const root = names instanceof Dict ? names.getRaw("EmbeddedFiles") : null;
    return shadow(this, "filensAttachmentTree", root ? new NameTree(root, this.xref) : null);
  }
  get hasFilensAttachments() {
    return !!this.filensAttachmentTree;
  }
  get attachmentSpecs() {
    return this.readFilensAttachmentSpecs();
  }
  readFilensAttachmentSpecs(limit) {
    if (Object.hasOwn(this, "attachmentSpecs")) return this.attachmentSpecs;
    const tree = this.filensAttachmentTree;
    let attachments = null;
    if (tree) {
      for (const [key, value] of tree.getAll(false, limit)) {`);
  source = replace(source, 'attachments[stringToPDFString(key, true)] = fs.serializable;',
    'attachments[stringToPDFString(key, true)] = fs;');
  source = replace(source, '    return shadow(this, "attachments", attachments);\n  }', `    return shadow(this, "attachmentSpecs", attachments);
  }
  get attachments() {
    const specs = this.attachmentSpecs;
    const attachments = specs && Object.create(null);
    if (specs) for (const id of Object.keys(specs)) attachments[id] = specs[id].serializable;
    return shadow(this, "attachments", attachments);
  }
  readFilensAttachmentList(limit) {
    const specs = Object.entries(this.readFilensAttachmentSpecs(limit) ?? {});
    if (specs.length > limit) throw new FormatError("PDF contains too many attachments.");
    return { entries: specs.map(([id, spec]) => ({ id, filename: stripPath(spec.filename) || "unnamed" })) };
  }
  readFilensAttachmentSpec(name) {
    try {
      const value = this.filensAttachmentTree?.get(name);
      if (value instanceof Dict) return new FileSpec(value);
    } catch (error) {
      if (error instanceof MissingDataException) throw error;
    }
    // Some PDFs omit name-tree limits or use a different encoding for a link target.
    return this.attachmentSpecs?.[stringToPDFString(name, true)];
  }
  async readFilensAnnotationSpec({ page, annotation }, signal) {
    const { pdfManager, xref } = this;
    let index = page;
    if (typeof page === "string") {
      const destination = await pdfManager.ensureCatalog("getDestination", [stringToPDFString(page, true), page], signal);
      const ref = destination?.[0];
      index = ref instanceof Ref ? await this.getPageIndex(ref, signal) : ref;
    }
    if (!Number.isInteger(index) || index < 0) return null;
    const source = await pdfManager.getPage(index, false, signal);
    const annots = await pdfManager.ensure(source, "annotations", undefined, signal);
    const named = typeof annotation === "string";
    const name = named ? stringToPDFString(annotation, true) : null;
    for (const ref of named ? annots : [annots[annotation]]) {
      signal?.throwIfAborted();
      const dict = ref instanceof Ref ? await xref.fetchAsync(ref, undefined, signal) : ref;
      if (!(dict instanceof Dict) || !isName(await pdfManager.ensure(dict, "get", ["Subtype"], signal), "FileAttachment")) continue;
      if (named) {
        const id = await pdfManager.ensure(dict, "get", ["NM"], signal);
        if (typeof id !== "string" || stringToPDFString(id, true) !== name) continue;
      }
      const spec = await pdfManager.ensure(dict, "get", ["FS"], signal);
      return spec instanceof Dict ? new FileSpec(spec) : null;
    }
    return null;
  }
  async readFilensLinkedAttachment({ key, target }) {
    const spec = target ? await this.readFilensAnnotationSpec(target) : this.readFilensAttachmentSpec(key);
    return spec?.serializable;
  }
  readFilensAttachment(id, limit, key, targetSpec) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("Invalid PDF attachment size limit.");
    if (key === undefined && !targetSpec) return this.attachmentSpecs?.[id]?.readContent(limit) ?? null;
    const spec = targetSpec ?? this.readFilensAttachmentSpec(key);
    const bytes = spec?.readContent(limit);
    return bytes ? { bytes, filename: stripPath(spec.filename) || "unnamed" } : null;
  }`);
  source = replace(source, '  get content() {\n    if (!this.#contentAvailable)', `  get content() {
    return this.readContent();
  }
  readContent(limit) {
    if (!this.#contentAvailable)`);
  source = replace(source, '    if (ef instanceof BaseStream) {\n      return ef.getBytes();\n    }', `    if (ef instanceof BaseStream) {
      if (limit === undefined) return ef.getBytes().slice();
      const tooLarge = () => new Error("Attachment exceeds the expanded preview size limit.");
      if (ef instanceof Stream) {
        if (ef.length > limit) throw tooLarge();
        return ef.getBytes().slice();
      }
      let size = 0;
      for (;;) {
        const length = Math.min(65536, limit - size + 1);
        const bytes = ef.getBytes(length);
        size += bytes.byteLength;
        if (size > limit) throw tooLarge();
        if (bytes.byteLength < length) break;
      }
      ef.reset();
      return size ? ef.getBytes(size).slice() : new Uint8Array(0);
    }`);
  // Page paint and link geometry need no attachment bytes. Explicit annotation requests still resolve the GoToE target.
  source = replace(source, 'docAttachments: this.attachments', 'docAttachments: name => this.readFilensAttachmentSpec(name)');
  source = replace(source, 'pdfManager.ensureCatalog("attachments"), ', '');
  source = replace(source, ', baseUrl, attachments, globalColorSpaceCache])', ', baseUrl, globalColorSpaceCache])');
  source = replace(source, '      attachments,\n      globalColorSpaceCache', '      globalColorSpaceCache');
  source = replace(source, 'docAttachments: annotationGlobals.attachments', 'deferAttachment: true', 2);
  source = replace(source, '    docAttachments = null\n  }) {', '    docAttachments = null,\n    deferAttachment = false\n  }) {');
  source = replace(source, `          if (docAttachments && target instanceof Dict) {
            const relationship = target.get("R");
            const name = target.get("N");
            if (isName(relationship, "C") && typeof name === "string") {
              attachment = docAttachments[stringToPDFString(name, true)];
            }
          }`, `          if ((docAttachments || deferAttachment) && target instanceof Dict && isName(target.get("R"), "C")) {
            const name = target.get("N");
            if (deferAttachment) {
              if (!action.has("F") && !target.has("T")) {
                let location;
                if (typeof name === "string") location = { key: name, label: stringToPDFString(name, true) };
                else {
                  const page = target.get("P"), annotation = target.get("A");
                  if ((typeof page === "string" || Number.isInteger(page) && page >= 0) &&
                    (typeof annotation === "string" || Number.isInteger(annotation) && annotation >= 0)) {
                    location = { target: { page, annotation }, label: "" };
                  }
                }
                if (location) {
                  const raw = action.get("D");
                  const key = raw instanceof Name ? raw.name : raw;
                  const destination = typeof key === "string" ? { destination: stringToPDFString(key, true), destKey: key }
                    : isValidExplicitDest(key) && Number.isInteger(key[0]) ? { destination: key } : undefined;
                  resultObj.filensAttachment = { ...location, destination };
                }
              }
            } else if (typeof name === "string") attachment = docAttachments(name)?.serializable;
          }`);
  source = replace(source, '          if (attachment) {\n            resultObj.attachment = attachment;', `
          if (attachment || resultObj.filensAttachment) {
            if (attachment) resultObj.attachment = attachment;`);
  // Drawing needs only the annotation and its appearance. The explicit PDF.js annotation API still returns content.
  source = replace(source, '    const file = new FileSpec(dict.get("FS"));', '    const file = dict.getRaw("FS");');
  source = replace(source, '    this.data.file = file.serializable;', '    this.filensFileDict = dict;\n    this.hasFilensFile = file instanceof Ref || file instanceof Dict;');
  source = replace(source, `    this.data.fillAlpha = typeof fillAlpha === "number" && fillAlpha >= 0 && fillAlpha <= 1 ? fillAlpha : null;
  }
}`, `    this.data.fillAlpha = typeof fillAlpha === "number" && fillAlpha >= 0 && fillAlpha <= 1 ? fillAlpha : null;
  }
  getFilensFileData() {
    const { filensFileIndex, ...data } = this.data;
    return { ...data, file: new FileSpec(this.filensFileDict.get("FS")).serializable };
  }
}`);
  source = replace(source, '      for (const annotation of await Promise.all(annotationPromises)) {',
    '      for (const [index, annotation] of (await Promise.all(annotationPromises)).entries()) {\n        if (annotation?.hasFilensFile) annotation.data.filensFileIndex = index;');
  source = replace(source, '        annotationsData.push(annotation.data);', `        annotationsData.push(annotation instanceof FileAttachmentAnnotation
          ? await this.pdfManager.ensure(annotation, "getFilensFileData") : annotation.data);`);
  source = replace(source, `      for (const {
        data
      } of cachedAnnotations) {
        if (!types || types.has(data.annotationType)) {
          data.pageIndex = pageIndex;
          promises.push(Promise.resolve(data));`, `      for (const annotation of cachedAnnotations) {
        const { data } = annotation;
        if (!types || types.has(data.annotationType)) {
          data.pageIndex = pageIndex;
          promises.push(annotation instanceof FileAttachmentAnnotation
            ? this.pdfManager.ensure(annotation, "getFilensFileData") : Promise.resolve(data));`);
  source = replace(source, '        return annotation.data;\n      }).catch(function (reason) {\n        warn(`collectAnnotationsByType:',
    '        return annotation instanceof FileAttachmentAnnotation ? await this.pdfManager.ensure(annotation, "getFilensFileData") : annotation.data;\n      }).catch(function (reason) {\n        warn(`collectAnnotationsByType:');
  source = replace(source, '    return annotationsData;\n  }\n  get annotations() {', `
    return Promise.all(annotationsData.map(async data => {
      if (!data.filensAttachment) return data;
      const { filensAttachment, ...properties } = data;
      try {
        const attachment = await this.pdfManager.ensureCatalog("readFilensLinkedAttachment", [filensAttachment]);
        if (attachment) return { ...properties, attachment };
      } catch (error) {
        task.ensureNotTerminated();
        warn("Could not read the linked PDF attachment.");
      }
      return properties;
    }));
  }
  get annotations() {`);
  return replace(source, 'handler.on("GetAttachments", function (data) {', `handler.on("GetAttachments", function (data, sink) {
      if (data?.filens === "has") return pdfManager.ensureCatalog("hasFilensAttachments");
      if (data?.filens === "list") {
        if (!sink) return pdfManager.ensureCatalog("readFilensAttachmentList", [data.limit]);
        const controller = new AbortController();
        sink.onCancel = reason => controller.abort(reason);
        void pdfManager.ensureCatalog("readFilensAttachmentList", [data.limit], controller.signal).then(list => {
          sink.enqueue(list);
          sink.close();
        }, error => sink.error(error));
        return;
      }
      if (data?.filens === "read") {
        const controller = sink ? new AbortController() : undefined;
        if (sink) sink.onCancel = reason => controller.abort(reason);
        const read = async () => {
          const signal = controller?.signal, manager = pdfManager.streamManager;
          const spec = data.target ? await pdfManager.ensureCatalog("readFilensAnnotationSpec", [data.target, signal], signal) : undefined;
          if (data.target && !spec) return null;
          for (;;) {
            signal?.throwIfAborted();
            try {
              return pdfManager.pdfDocument.catalog.readFilensAttachment(data.id, data.limit, data.key, spec);
            } catch (error) {
              if (!(error instanceof MissingDataException) || !manager || manager.aborted) throw error;
              await manager.requestRange(error.begin, error.end, signal, data.cancelRanges);
            }
          }
        };
        if (!sink) return read();
        void read().then(result => {
          if (result) sink.enqueue(result, 0, [(result.bytes ?? result).buffer]);
          sink.close();
        }, error => sink.error(error));
        return;
      }`);
}
