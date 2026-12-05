const MAX_RANGE_BYTES = 2 * 1024 * 1024;
const MAX_PARALLEL_RANGES = 4;
const backgroundPdfRanges = new WeakSet();

// The PDF.js chunk manager coalesces readers of the same source range.
export class PdfRangeRequests {
  static #failedTransfers = new WeakSet();
  flights = new Map();
  #fullRead;
  #backgroundReads = 0;
  #backgroundQueue = new Map();

  constructor(manager) {
    this.manager = manager;
  }

  static isTransferFailure(error) {
    return this.#failedTransfers.has(error);
  }

  get maxChunks() {
    return Math.max(1, Math.floor(MAX_RANGE_BYTES / this.manager.chunkSize));
  }

  get #parallel() {
    // Each local range pulls one Blob slice at a time. Preserve that order across ranges.
    return this.manager.pdfStream.filensBlobRanges ? 1 : MAX_PARALLEL_RANGES;
  }

  shouldQueue(chunks) {
    if (chunks.length > this.maxChunks) return true;
    const parallel = this.#parallel;
    if (chunks.length <= parallel) return false;
    const { stream, _requestsByChunk } = this.manager;
    let groups = 0, next = -1;
    for (const chunk of chunks) {
      if (stream.hasChunk(chunk) || _requestsByChunk.has(chunk)) continue;
      if (chunk !== next && ++groups > parallel) return true;
      next = chunk + 1;
    }
    return false;
  }

  readAll() {
    return this.#fullRead ??= this.readChunks(this.manager.stream.getMissingChunks(), undefined, true)
      .finally(() => { this.#fullRead = undefined; });
  }

  #takeBackgroundSlot(signal, waiting, canJoin) {
    if (this.#backgroundReads < MAX_PARALLEL_RANGES) {
      this.#backgroundReads++;
      return;
    }
    return new Promise((resolve, reject) => {
      const remove = () => {
        this.#backgroundQueue.delete(resume);
        waiting.delete(resume);
        signal.removeEventListener('abort', abort);
      };
      const resume = reserved => {
        remove();
        resolve(reserved);
      };
      const abort = () => {
        remove();
        reject(signal.reason);
      };
      this.#backgroundQueue.set(resume, canJoin);
      waiting.add(resume);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  #releaseBackgroundSlot() {
    const resume = this.#backgroundQueue.keys().next().value;
    if (resume) resume(true);
    else this.#backgroundReads--;
  }

  async readChunks(chunks, parentSignal, background = backgroundPdfRanges.has(parentSignal)) {
    parentSignal?.throwIfAborted();
    const { manager, flights } = this;
    const { stream, chunkSize } = manager;
    const maxChunks = this.maxChunks;
    const controller = new AbortController();
    const { signal } = controller;
    const abort = () => controller.abort(parentSignal.reason);
    parentSignal?.addEventListener('abort', abort, { once: true });
    const waiting = background ? new Set() : undefined;
    let next = 0;
    const skipLoaded = () => { while (next < chunks.length && stream.hasChunk(chunks[next])) next++; };
    const canJoin = () => flights.has(chunks[next]);
    const resumeUnneeded = () => { if (waiting && next === chunks.length) for (const resume of waiting) resume(false); };
    const readNext = async () => {
      while (next < chunks.length && !signal.aborted && !manager.aborted) {
        skipLoaded();
        if (next === chunks.length) { resumeUnneeded(); return; }
        let reserved = false;
        if (waiting && !canJoin()) {
          const pending = this.#takeBackgroundSlot(signal, waiting, canJoin);
          if (pending && !await pending) continue;
          reserved = true;
        }
        try {
          if (signal.aborted || manager.aborted) return;
          skipLoaded();
          if (next === chunks.length) return;
          const first = chunks[next++], flight = flights.get(first);
          let end = first + 1;
          // Check the chunk cache again after waiting so page loads can cover queued chunks.
          while (end - first < maxChunks && chunks[next] === end
            && !stream.hasChunk(end) && flights.get(end) === flight) {
            end++;
            next++;
          }
          if (flight) flight.canCancel = true;
          const request = manager.requestRange(first * chunkSize, end * chunkSize, signal, true);
          const started = reserved && !flight && flights.get(first);
          if (started) {
            // A coalesced reader can keep the transfer alive after its initiator cancels.
            started.background = true;
            reserved = false;
          }
          await request;
        } finally {
          resumeUnneeded();
          if (reserved) this.#releaseBackgroundSlot();
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(this.#parallel, chunks.length) }, readNext));
      signal.throwIfAborted();
    } catch (error) {
      controller.abort(error);
      throw error;
    } finally {
      parentSignal?.removeEventListener('abort', abort);
    }
  }

  async send(begin, end, canCancel) {
    const manager = this.manager;
    const first = manager.getBeginChunk(begin), last = manager.getEndChunk(end);
    const controller = new AbortController();
    const flight = { first, last, canCancel, controller, reader: undefined };
    for (let chunk = first; chunk < last; chunk++) this.flights.set(chunk, flight);
    try {
      flight.reader = manager.pdfStream.getRangeReader(begin, end);
      for (const [resume, canJoin] of this.#backgroundQueue) if (canJoin()) resume(false);
      await manager.sendRequest(begin, end, flight.reader, controller.signal);
    } catch (error) {
      if (manager.aborted || controller.signal.aborted) return;
      // Parser recovery must distinguish missing source bytes from malformed PDF objects.
      if (error instanceof Error) PdfRangeRequests.#failedTransfers.add(error);
      const waiters = new Set();
      for (let chunk = first; chunk < last; chunk++) {
        for (const id of manager._requestsByChunk.get(chunk) ?? []) waiters.add(id);
        manager._requestsByChunk.delete(chunk);
        this.flights.delete(chunk);
      }
      for (const id of waiters) this.removeWaiter(id, error, true);
    } finally {
      for (let chunk = first; chunk < last; chunk++) {
        if (this.flights.get(chunk) === flight) this.flights.delete(chunk);
      }
      if (flight.background) this.#releaseBackgroundSlot();
    }
  }

  removeWaiter(id, reason, transferFailed = false) {
    const manager = this.manager, needed = manager._chunksNeededByRequest.get(id);
    if (!needed) return;
    manager._chunksNeededByRequest.delete(id);
    const capability = manager._promisesByRequest.get(id);
    manager._promisesByRequest.delete(id);
    capability?.reject(reason);
    const candidates = new Set();
    for (const chunk of needed) {
      const waiters = manager._requestsByChunk.get(chunk);
      const index = waiters?.indexOf(id) ?? -1;
      if (index >= 0) waiters.splice(index, 1);
      const flight = this.flights.get(chunk);
      // A failed read releases its hold on sibling transfers, including ones still shared.
      if (flight && transferFailed) flight.canCancel = true;
      if (flight?.canCancel) candidates.add(flight);
    }
    for (const flight of candidates) {
      const { first, last, controller, reader } = flight;
      let chunk = first;
      for (; chunk < last; chunk++) if (manager._requestsByChunk.get(chunk)?.length) break;
      if (chunk < last) continue;
      for (chunk = first; chunk < last; chunk++) {
        manager._requestsByChunk.delete(chunk);
        this.flights.delete(chunk);
      }
      controller.abort();
      if (!manager.aborted) reader?.cancel(reason);
    }
  }
}
