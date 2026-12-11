import { PreviewPasswordError } from '../preview/password';
import { openUnencryptedZipArchive as openUnencryptedZipBytes, readEntryText, type ZipEntry, type ZipArchiveOptions } from './zip-reader';
import { openZipSource, type ZipBlobSource, type ZipSourceOptions } from './zip-source';

export type { ZipEntry, ZipArchiveOptions } from './zip-reader';
export type { ZipBlobSource, ZipSourceOptions } from './zip-source';

/** Open a ZIP whose encryption, if any, is handled by the document format. */
export function openUnencryptedZipArchive(source: Uint8Array | string | ZipBlobSource, options: ZipSourceOptions = {}): Promise<Map<string, ZipEntry>> {
  return openArchiveSource(source, options, openUnencryptedZipBytes);
}

/** Add lazy password support to the shared ordinary document ZIP reader. */
export function openZipArchive(source: Uint8Array | string | Blob, options: ZipSourceOptions = {}): Promise<Map<string, ZipEntry>> {
  return openArchiveSource(source, options, async (bytes, options) => {
    try { return await openUnencryptedZipBytes(bytes, options); }
    catch (error) {
      if (!(error instanceof PreviewPasswordError) || error.code !== 'password_required') throw error;
      return openEncryptedZip(bytes, options);
    }
  });
}

async function openArchiveSource(source: Uint8Array | string | ZipBlobSource, options: ZipSourceOptions,
  open: (bytes: Uint8Array, options: ZipArchiveOptions) => Promise<Map<string, ZipEntry>>): Promise<Map<string, ZipEntry>> {
  if (ArrayBuffer.isView(source)) return open(source, options);
  const bytes = await openZipSource(source, options);
  if (bytes instanceof Map) return bytes;
  if (!options.sensitive) return open(bytes, options);
  const { signal } = options;
  const clear = () => { bytes.fill(0); };
  signal?.addEventListener('abort', clear, { once: true });
  try {
    signal?.throwIfAborted();
    const entries = await open(bytes, options);
    signal?.throwIfAborted();
    return entries;
  } catch (error) {
    signal?.removeEventListener('abort', clear);
    clear();
    signal?.throwIfAborted();
    throw error;
  }
}

async function openEncryptedZip(bytes: Uint8Array, options: ZipArchiveOptions): Promise<Map<string, ZipEntry>> {
  const archiveSignal = options.signal;
  // Load encryption support only for encrypted ZIPs. The native entry point has
  // a JS inflate fallback and needs no worker/WASM URLs in standalone builds.
  const { ZipReader, Uint8ArrayReader, ERR_INVALID_PASSWORD, ERR_INVALID_CRC32,
    ERR_INVALID_COMPRESSED_DATA, ERR_INVALID_UNCOMPRESSED_SIZE } = await import('@zip.js/zip.js/lib/zip-core-native.js');
  archiveSignal?.throwIfAborted();
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  try {
    const entries = new Map<string, ZipEntry>();
    for (const entry of await reader.getEntries()) {
      archiveSignal?.throwIfAborted();
      let loaded: Uint8Array | undefined;
      const sensitive = options.sensitive || entry.encrypted;
      const read = async (password = options.password, signal = archiveSignal): Promise<Uint8Array> => {
        archiveSignal?.throwIfAborted();
        signal?.throwIfAborted();
        if (loaded) return loaded;
        if (entry.directory) return new Uint8Array();
        if (entry.encrypted && !password) throw new PreviewPasswordError('password_required');
        const limit = options.maxEntryBytes ?? 128 * 1024 * 1024;
        if (entry.uncompressedSize > limit) throw new Error('Archive entry exceeds the preview size limit.');
        const chunks: Uint8Array[] = [];
        try {
          let size = 0;
          await entry.getData(new WritableStream<Uint8Array>({ write(chunk) {
            if (sensitive && (archiveSignal?.aborted || signal?.aborted)) chunk.fill(0);
            archiveSignal?.throwIfAborted();
            signal?.throwIfAborted();
            size += chunk.byteLength;
            if (size > limit) {
              if (sensitive) chunk.fill(0);
              throw new Error('Archive entry exceeds the preview size limit.');
            }
            chunks.push(chunk);
          } }), {
            password, signal, checkSignature: true
          });
          archiveSignal?.throwIfAborted();
          signal?.throwIfAborted();
          const data = new Uint8Array(size);
          let offset = 0;
          for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
          // Reopening an encrypted entry must validate the supplied credential again.
          if (!sensitive && data.byteLength <= 8 * 1024 * 1024) loaded = data;
          return data;
        } catch (error) {
          archiveSignal?.throwIfAborted();
          signal?.throwIfAborted();
          // ZipCrypto's one-byte verifier can accept a wrong key before inflation or CRC validation fails.
          if (error instanceof Error && (error.message === ERR_INVALID_PASSWORD || entry.zipCrypto &&
            (error.message === ERR_INVALID_CRC32 || error.message === ERR_INVALID_COMPRESSED_DATA ||
              error.message === ERR_INVALID_UNCOMPRESSED_SIZE))) {
            throw new PreviewPasswordError('password_invalid');
          }
          throw error;
        } finally {
          if (sensitive) for (const chunk of chunks) chunk.fill(0);
        }
      };
      const file: ZipEntry = {
        name: entry.filename, directory: entry.directory, encrypted: entry.encrypted, sensitive,
        size: entry.uncompressedSize, modified: entry.lastModDate?.getTime(),
        bytes: read, text(signal) { return readEntryText(this ?? file, options, signal); }
      };
      entries.set(entry.filename, file);
    }
    return entries;
  } finally { await reader.close(); }
}
