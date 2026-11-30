import { waitForContainerTask } from '@filens/core';
import type { ZipEntry } from '@filens/core/zip';

type ImagePart = { rels?: unknown[] | null };
type ImageLoader = (id: string, part?: ImagePart, signal?: AbortSignal) => Promise<string | null>;
type ResourceDocument = {
  documentPart?: ImagePart;
  numberingPart?: ImagePart;
  getPathById?: (part: ImagePart, id: string) => string | null;
  loadDocumentImage?: ImageLoader;
  loadNumberingImage?: ImageLoader;
};
type ImageRead = {
  controller: AbortController;
  result: Promise<string | null>;
  readers: Map<AbortSignal, Promise<string | null>>;
  bytes: number;
  url?: string;
  settled: boolean;
  eager: boolean;
};
const MAX_DOCX_IMAGE_READS = 4;
const MAX_IDLE_IMAGES = 24;
const MAX_IDLE_IMAGE_BYTES = 8 * 1024 * 1024;

export function manageDocumentResources(document: ResourceDocument, signal: AbortSignal, urls: Set<string>,
  entries?: ReadonlyMap<string, ZipEntry>): void {
  const active = new Set<AbortController>();
  const waiting = new Map<AbortController, () => void>();
  const idle = new Set<ImageRead>();
  let idleBytes = 0;
  signal.addEventListener('abort', () => {
    for (const controller of active) controller.abort();
    for (const controller of waiting.keys()) controller.abort();
    idle.clear();
  }, { once: true });

  function takeFromIdle(read: ImageRead): void {
    if (idle.delete(read)) idleBytes -= read.bytes;
  }

  function revokeImage(read: ImageRead): void {
    if (read.url && urls.delete(read.url)) URL.revokeObjectURL(read.url);
    read.url = undefined;
    read.controller.abort();
  }

  function retainImage(read: ImageRead): void {
    if (signal.aborted || read.eager || read.readers.size || !read.url) return;
    if (read.bytes > MAX_IDLE_IMAGE_BYTES) {
      revokeImage(read);
      return;
    }
    idle.add(read);
    idleBytes += read.bytes;
    while (idleBytes > MAX_IDLE_IMAGE_BYTES || idle.size > MAX_IDLE_IMAGES) {
      const oldest = idle.values().next().value!;
      takeFromIdle(oldest);
      revokeImage(oldest);
    }
  }

  function readImage(load: (signal: AbortSignal) => Promise<string | null>, bytes: number): ImageRead {
    const controller = new AbortController(), request = controller.signal;
    let blobUrl: string | undefined;
    const result = new Promise<string | null>((resolve, reject) => {
      const cancelQueued = () => {
        if (waiting.delete(controller)) reject(request.reason);
      };
      const start = () => {
        waiting.delete(controller);
        request.removeEventListener('abort', cancelQueued);
        active.add(controller);
        const work = Promise.resolve().then(async () => {
          request.throwIfAborted();
          const url = await load(request);
          if (url?.startsWith('blob:')) {
            if (request.aborted) URL.revokeObjectURL(url);
            else {
              blobUrl = url;
              urls.add(url);
            }
          }
          request.throwIfAborted();
          return url;
        });
        void waitForContainerTask(work, request).then(resolve, reject).finally(() => {
          active.delete(controller);
          if (!signal.aborted) waiting.values().next().value?.();
        });
      };
      if (active.size < MAX_DOCX_IMAGE_READS) start();
      else {
        waiting.set(controller, start);
        request.addEventListener('abort', cancelQueued, { once: true });
      }
    });
    const read: ImageRead = { controller, result, readers: new Map(), bytes, settled: false, eager: false };
    const complete = () => {
      read.settled = true;
      read.url = blobUrl;
      if (request.aborted) revokeImage(read);
      else retainImage(read);
    };
    void result.then(complete, complete);
    return read;
  }

  function waitForImage(read: ImageRead, reader?: AbortSignal): Promise<string | null> {
    takeFromIdle(read);
    if (!reader) {
      read.eager = true;
      return read.result;
    }
    const existing = read.readers.get(reader);
    if (existing) return existing;
    const result = read.settled ? read.result : waitForContainerTask(read.result, reader);
    read.readers.set(reader, result);
    reader.addEventListener('abort', () => {
      read.readers.delete(reader);
      if (read.settled) retainImage(read);
      else if (!read.eager && !read.readers.size) read.controller.abort();
    }, { once: true });
    return result;
  }

  // Use package paths to share reads across separate relationship tables.
  const imagesByPath = new Map<string, ImageRead>();
  for (const name of ['loadDocumentImage', 'loadNumberingImage'] as const) {
    const load = document[name];
    if (!load) continue;
    const parts = new Map<ImagePart | undefined, Map<string, ImageRead>>();
    document[name] = async (id, part, reader) => {
      signal.throwIfAborted();
      reader?.throwIfAborted();
      const owner = name === 'loadDocumentImage' ? part ?? document.documentPart : document.numberingPart;
      let cache = parts.get(owner);
      if (!cache) parts.set(owner, cache = new Map());
      let read = cache.get(id);
      if (!read || read.controller.signal.aborted) {
        const path = owner?.rels && document.getPathById?.(owner, id)?.replace(/^\//, '');
        read = path ? imagesByPath.get(path) : undefined;
        if (!read || read.controller.signal.aborted) {
          const entry = path ? entries?.get(path) ?? entries?.get(path.replace(/\//g, '\\')) : undefined;
          read = readImage(request => load.call(document, id, part, request), entry?.size ?? Infinity);
          if (path) imagesByPath.set(path, read);
        }
        cache.set(id, read);
      }
      return waitForImage(read, reader);
    };
  }
}
