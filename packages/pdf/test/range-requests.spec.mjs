import { describe, expect, it, vi } from 'vitest';
import { PdfRangeRequests } from '../src/range-requests.mjs';

function rangeManager() {
  const requests = [];
  const manager = {
    getBeginChunk: begin => begin,
    getEndChunk: end => end,
    _chunksNeededByRequest: new Map(),
    _promisesByRequest: new Map(),
    _requestsByChunk: new Map(),
    pdfStream: { getRangeReader: () => ({ cancel: vi.fn() }) },
    sendRequest(begin, end, reader, signal) {
      return new Promise((resolve, reject) => requests.push({ begin, end, reader, signal, resolve, reject }));
    }
  };
  function wait(id, chunks) {
    const reject = vi.fn();
    manager._chunksNeededByRequest.set(id, new Set(chunks));
    manager._promisesByRequest.set(id, { reject });
    for (const chunk of chunks) {
      const waiters = manager._requestsByChunk.get(chunk) ?? [];
      waiters.push(id);
      manager._requestsByChunk.set(chunk, waiters);
    }
    return reject;
  }
  return { manager, requests, wait, ranges: new PdfRangeRequests(manager) };
}

describe('PDF range cancellation', () => {
  it('keeps a shared transfer alive and allows a new request before the cancelled one settles', async () => {
    const { manager, requests, wait, ranges } = rangeManager();
    const reason = new Error('Read cancelled');
    const first = wait(1, [8, 9]);
    const sending = ranges.send(8, 10, true);
    const second = wait(2, [9]);

    ranges.removeWaiter(1, reason);
    expect(first).toHaveBeenCalledWith(reason);
    expect(requests[0].reader.cancel).not.toHaveBeenCalled();
    expect(manager._requestsByChunk.get(9)).toEqual([2]);

    ranges.removeWaiter(2, reason);
    expect(second).toHaveBeenCalledWith(reason);
    expect(requests[0].reader.cancel).toHaveBeenCalledOnce();
    expect(requests[0].signal.aborted).toBe(true);
    expect(manager._requestsByChunk.size).toBe(0);
    expect(manager._promisesByRequest.size).toBe(0);
    expect(manager._chunksNeededByRequest.size).toBe(0);

    wait(3, [8, 9]);
    const reopened = ranges.send(8, 10, true);
    requests[0].resolve();
    await sending;
    ranges.removeWaiter(3, reason);
    expect(requests[1].reader.cancel).toHaveBeenCalledOnce();
    requests[1].resolve();
    await reopened;
  });

  it.each([false, true])('rejects all readers on a failed transfer (can cancel: %s)', async canCancel => {
    const { manager, requests, wait, ranges } = rangeManager();
    const error = new Error('Range read failed');
    const first = wait(1, [8, 9]);
    const sending = ranges.send(8, 10, canCancel);
    const second = wait(2, [9, 10]);
    const remaining = ranges.send(10, 11, true);
    requests[0].reject(error);
    await sending;
    expect(first).toHaveBeenCalledWith(error);
    expect(second).toHaveBeenCalledWith(error);
    expect(requests[1].reader.cancel).toHaveBeenCalledWith(error);
    expect(manager._requestsByChunk.size).toBe(0);
    expect(manager._promisesByRequest.size).toBe(0);
    expect(manager._chunksNeededByRequest.size).toBe(0);
    requests[1].resolve();
    await remaining;
  });

  it('releases orphaned sibling transfers of a failed full-document read', async () => {
    const { manager, requests, wait, ranges } = rangeManager();
    const error = new Error('Range read failed');
    const full = wait(1, [8, 10, 12]);
    const failed = ranges.send(8, 9, false);
    const shared = ranges.send(10, 11, false);
    const orphan = ranges.send(12, 13, false);
    const page = wait(2, [10]);

    requests[0].reject(error);
    await failed;
    expect(full).toHaveBeenCalledWith(error);
    expect(page).not.toHaveBeenCalled();
    expect(requests[1].reader.cancel).not.toHaveBeenCalled();
    expect(requests[2].reader.cancel).toHaveBeenCalledWith(error);
    expect(requests[2].signal.aborted).toBe(true);
    expect(manager._requestsByChunk.has(12)).toBe(false);

    wait(3, [12]);
    const retry = ranges.send(12, 13, true);
    requests[2].resolve();
    await orphan;
    expect(ranges.flights.get(12)?.reader).toBe(requests[3].reader);
    const displaced = new Error('Page left the viewport');
    ranges.removeWaiter(2, displaced);
    expect(page).toHaveBeenCalledWith(displaced);
    expect(requests[1].reader.cancel).toHaveBeenCalledWith(displaced);
    requests[1].resolve();
    requests[3].resolve();
    await Promise.all([shared, retry]);
  });
});

it('shares a bounded full read, skips chunks read by pages and cancels siblings on failure', async () => {
  const mebibyte = 1024 * 1024;
  const indices = Array.from({ length: 16 }, (_, i) => i);
  const loaded = new Set();
  const requests = [];
  const manager = {
    chunkSize: mebibyte,
    stream: { getMissingChunks: () => indices.filter(index => !loaded.has(index)), hasChunk: index => loaded.has(index) },
    requestRange(begin, end, signal) {
      return new Promise((resolve, reject) => {
        const chunks = [begin / mebibyte, end / mebibyte];
        requests.push({ chunks, signal, reject, finish() {
          for (let i = chunks[0]; i < chunks[1]; i++) loaded.add(i);
          resolve();
        } });
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
  };
  const ranges = new PdfRangeRequests(manager);
  const existing = { canCancel: false };
  ranges.flights.set(4, existing);
  ranges.flights.set(5, existing);
  const first = ranges.readAll();
  expect(ranges.readAll()).toBe(first);
  expect(requests.map(request => request.chunks)).toEqual([[0, 2], [2, 4], [4, 6], [6, 8]]);
  expect(existing.canCancel).toBe(true);
  loaded.add(8);
  requests[1].finish();
  await Promise.resolve();
  expect(requests[4].chunks).toEqual([9, 11]);
  const error = new Error('Range read failed');
  requests[0].reject(error);
  await expect(first).rejects.toBe(error);
  expect(requests.every(request => request.signal.aborted)).toBe(true);

  const retry = ranges.readAll();
  expect(retry).not.toBe(first);
  expect(requests.slice(5).map(request => request.chunks)).toEqual([[0, 2], [4, 6], [6, 8], [9, 11]]);
  for (let i = 5; i < requests.length; i++) {
    requests[i].finish();
    await Promise.resolve();
  }
  await retry;
  expect(manager.stream.getMissingChunks()).toEqual([]);
});
