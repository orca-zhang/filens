import { openZipArchive, type ZipEntry } from '@filens/core/zip';
import { loadSourceBytes, throwIfAborted, type LoadSourceOptions, type PptxSource } from '@filens/core/presentation-support';

const MAX_CACHED_XML_PARTS = 32;
const MAX_CACHED_XML_BYTES = 4 * 1024 * 1024;
const decoder = new TextDecoder();

export class PptxArchiveEntry {
  private loaded?: Promise<Uint8Array>;
  constructor(private readonly data: Uint8Array | ((signal?: AbortSignal) => Promise<Uint8Array>),
    private readonly signal?: AbortSignal, readonly sensitive = false) {}

  async(type: 'text', reader?: AbortSignal): Promise<string>;
  async(type: 'uint8array', reader?: AbortSignal): Promise<Uint8Array>;
  async async(type: 'text' | 'uint8array', reader?: AbortSignal): Promise<string | Uint8Array> {
    throwIfAborted(this.signal);
    throwIfAborted(reader);
    let work = reader || this.sensitive ? this.read(reader ?? this.signal) : this.loaded;
    if (!work) {
      const load = this.loaded = this.read(this.signal);
      void load.catch(() => { if (this.loaded === load) this.loaded = undefined; });
      work = load;
    }
    const data = await work;
    try {
      throwIfAborted(this.signal);
      throwIfAborted(reader);
      return type === 'text' ? decoder.decode(data) : data;
    } finally {
      if (this.sensitive && (type === 'text' || this.signal?.aborted || reader?.aborted)) data.fill(0);
    }
  }

  private read(signal?: AbortSignal): Promise<Uint8Array> {
    return typeof this.data === 'function' ? this.data(signal) : Promise.resolve(this.data);
  }
}

export interface PptxArchive {
  file(name: string): PptxArchiveEntry | null;
  xml(name: string): PptxArchiveEntry | null;
  clearCache(): void;
  releaseSource?: () => void;
}

export interface PptxArchiveOptions extends LoadSourceOptions {
  zipEntries?: ReadonlyMap<string, ZipEntry>;
  sensitive?: boolean;
}

export async function loadPptxArchive(source: PptxSource, { signal, zipEntries, sensitive }: PptxArchiveOptions = {}): Promise<PptxArchive> {
  throwIfAborted(signal);
  // Index once and inflate only parts requested by the parser. Most decks
  // carry unused layouts, thumbnails and other non-preview attachments.
  const input = zipEntries ? undefined : typeof source === 'string' || (typeof Blob !== 'undefined' && source instanceof Blob)
    ? source : await loadSourceBytes(source, { signal });
  const snapshot = sensitive && ArrayBuffer.isView(source) && input instanceof Uint8Array ? input : undefined;
  const releaseSource = snapshot && (() => {
    snapshot.fill(0);
    signal?.removeEventListener('abort', releaseSource!);
  });
  let indexed: ReadonlyMap<string, ZipEntry>;
  try {
    throwIfAborted(signal);
    indexed = zipEntries ?? await openZipArchive(input!, { signal, sensitive, minRemoteRangeBytes: 16 * 1024 * 1024 });
    throwIfAborted(signal);
    if (releaseSource) signal?.addEventListener('abort', releaseSource, { once: true });
  } catch (error) {
    releaseSource?.();
    throw error;
  }
  const files = new Map<string, PptxArchiveEntry>();
  const xml = new Map<string, { file: PptxArchiveEntry; bytes: number }>();
  let xmlBytes = 0;
  const wrap = (entry: ZipEntry) => new PptxArchiveEntry(reader => entry.bytes(undefined, reader), signal, entry.sensitive);
  return {
    releaseSource,
    clearCache() {
      files.clear();
      xml.clear();
      xmlBytes = 0;
    },
    file(name) {
      let file = files.get(name);
      if (!file) {
        const entry = indexed.get(name);
        if (!entry) return null;
        file = wrap(entry);
        files.set(name, file);
      }
      return file;
    },
    xml(name) {
      const existing = xml.get(name);
      if (existing) {
        xml.delete(name);
        xml.set(name, existing);
        return existing.file;
      }
      const entry = indexed.get(name);
      if (!entry) return null;
      const file = wrap(entry);
      const bytes = entry.size ?? MAX_CACHED_XML_BYTES;
      xml.set(name, { file, bytes });
      xmlBytes += bytes;
      // The cache keys also keep both parsed XML views alive. Allow the
      // newest part to exceed the budget while its caller is working on it.
      while (xml.size > 1 && (xml.size > MAX_CACHED_XML_PARTS || xmlBytes > MAX_CACHED_XML_BYTES)) {
        const [oldest, part] = xml.entries().next().value!;
        xml.delete(oldest);
        xmlBytes -= part.bytes;
      }
      return file;
    }
  };
}
