const MAX_FULL_READ_RANGE_BYTES = 2 * 1024 * 1024;
const MAX_FULL_READ_RANGES = 4;

// The PDF.js chunk manager coalesces readers of the same source range.
export class PdfRangeRequests {
  flights = new Map();
  #fullRead;

  constructor(manager) {
    this.manager = manager;
  }

  readAll() {
    return this.#fullRead ??= this.#readMissing().finally(() => { this.#fullRead = undefined; });
  }

  async #readMissing() {
    const { manager, flights } = this;
    const { stream, chunkSize } = manager;
    const missing = stream.getMissingChunks();
    const maxChunks = Math.max(1, Math.floor(MAX_FULL_READ_RANGE_BYTES / chunkSize));
    const controller = new AbortController();
    const { signal } = controller;
    let next = 0;
    const readNext = async () => {
      while (!signal.aborted && !manager.aborted) {
        while (next < missing.length && stream.hasChunk(missing[next])) next++;
        if (next === missing.length) return;
        const first = missing[next++], flight = flights.get(first);
        let end = first + 1;
        // Build the next range after earlier reads, so page loads can cover queued chunks.
        while (end - first < maxChunks && missing[next] === end
          && !stream.hasChunk(end) && flights.get(end) === flight) {
          end++;
          next++;
        }
        if (flight) flight.canCancel = true;
        await manager.requestRange(first * chunkSize, end * chunkSize, signal, true);
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(MAX_FULL_READ_RANGES, missing.length) }, readNext));
    } catch (error) {
      controller.abort(error);
      throw error;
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
      await manager.sendRequest(begin, end, flight.reader, controller.signal);
    } catch (error) {
      if (manager.aborted || controller.signal.aborted) return;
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
