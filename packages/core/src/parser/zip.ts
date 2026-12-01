import { PreviewPasswordError } from '../preview/password';
import { openUnencryptedZipArchive as openUnencryptedZipBytes, type ZipEntry, type ZipArchiveOptions } from './zip-reader';
import { openZipSource, type ZipBlobSource } from './zip-source';

export type { ZipEntry, ZipArchiveOptions } from './zip-reader';
export type { ZipBlobSource } from './zip-source';

/** Open a ZIP whose encryption, if any, is handled by the document format. */
export async function openUnencryptedZipArchive(source: Uint8Array | string | ZipBlobSource, options: ZipArchiveOptions = {}): Promise<Map<string, ZipEntry>> {
  const bytes = ArrayBuffer.isView(source) ? source : await openZipSource(source, options);
  return bytes instanceof Map ? bytes : openUnencryptedZipBytes(bytes, options);
}

/** Add lazy password support to the shared ordinary document ZIP reader. */
export async function openZipArchive(source: Uint8Array | string | Blob, options: ZipArchiveOptions = {}): Promise<Map<string, ZipEntry>> {
  const bytes = ArrayBuffer.isView(source) ? source : await openZipSource(source, options);
  if (bytes instanceof Map) return bytes;
  try { return await openUnencryptedZipBytes(bytes, options); }
  catch (error) {
    if (!(error instanceof PreviewPasswordError) || error.code !== 'password_required') throw error;
    return openEncryptedZip(bytes, options);
  }
}

const decoder = new TextDecoder();

async function openEncryptedZip(bytes: Uint8Array, options: ZipArchiveOptions): Promise<Map<string, ZipEntry>> {
  // Load encryption support only for encrypted ZIPs. The native entry point has
  // a JS inflate fallback and needs no worker/WASM URLs in standalone builds.
  const { ZipReader, Uint8ArrayReader, ERR_INVALID_PASSWORD } = await import('@zip.js/zip.js/lib/zip-core-native.js');
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  try {
    const entries = new Map<string, ZipEntry>();
    for (const entry of await reader.getEntries()) {
      let loaded: Uint8Array | undefined;
      const read = async (password = options.password, signal = options.signal): Promise<Uint8Array> => {
        signal?.throwIfAborted();
        if (loaded) return loaded;
        if (entry.directory) return new Uint8Array();
        if (entry.encrypted && !password) throw new PreviewPasswordError('password_required');
        const sensitive = options.sensitive || entry.encrypted;
        const limit = options.maxEntryBytes ?? 128 * 1024 * 1024;
        if (entry.uncompressedSize > limit) throw new Error('Archive entry exceeds the preview size limit.');
        const chunks: Uint8Array[] = [];
        try {
          let size = 0;
          await entry.getData(new WritableStream<Uint8Array>({ write(chunk) {
            size += chunk.byteLength;
            if (size > limit) {
              if (sensitive) chunk.fill(0);
              throw new Error('Archive entry exceeds the preview size limit.');
            }
            chunks.push(chunk);
          } }), {
            password, signal, checkSignature: true
          });
          signal?.throwIfAborted();
          const data = new Uint8Array(size);
          let offset = 0;
          for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
          // Reopening an encrypted entry must validate the supplied credential again.
          if (!sensitive && data.byteLength <= 8 * 1024 * 1024) loaded = data;
          return data;
        } catch (error) {
          if (error instanceof Error && error.message === ERR_INVALID_PASSWORD) throw new PreviewPasswordError('password_invalid');
          throw error;
        } finally {
          if (sensitive) for (const chunk of chunks) chunk.fill(0);
        }
      };
      entries.set(entry.filename, {
        name: entry.filename, directory: entry.directory, encrypted: entry.encrypted,
        size: entry.uncompressedSize, modified: entry.lastModDate?.getTime(),
        bytes: read, async text() {
          const data = await read();
          try { return decoder.decode(data); }
          finally { if (options.sensitive || entry.encrypted) data.fill(0); }
        }
      });
    }
    return entries;
  } finally { await reader.close(); }
}
