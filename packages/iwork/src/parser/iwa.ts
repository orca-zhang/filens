import type { ZipEntry } from '@filens/core/zip';
import { uncompress as snappyUncompress } from 'snappyjs';
import { decodeTypedMessage } from './protobuf';

interface MessageInfo {
  type?: number;
  length?: number;
  objectReferences?: number[];
  dataReferences?: number[];
}

interface ArchiveInfo {
  identifier?: number;
  messageInfos?: MessageInfo[];
}

export interface IwaMessage {
  archiveId: number;
  index: number;
  info: MessageInfo;
  payload: Uint8Array;
}

export const DOCUMENT_IWA_PATH = 'Index/Document.iwa';
const emptyBytes = new Uint8Array();

/** Consume the ZIP stream and Snappy frames in order. A sensitive payload
 * is valid only during its visitor call. Skipped payloads have empty views. */
export async function readIwaMessages(file: ZipEntry,
  visit: (message: IwaMessage) => void,
  { signal, readPayload = true, sensitive = Boolean(file.encrypted) }:
    { signal?: AbortSignal; readPayload?: boolean | ((typeId: number) => boolean); sensitive?: boolean } = {}): Promise<void> {
  const bytes = new ChunkReader(snappyFrames(file, signal, sensitive), signal, sensitive);
  try {
    for (;;) {
      const length = await bytes.readVarUint();
      if (length === undefined) break;
      if (length === 0) { await bytes.drain(); break; }
      const metadata = await bytes.read(length);
      let info: ArchiveInfo;
      try { info = decodeTypedMessage('TSP.ArchiveInfo', metadata) as ArchiveInfo; }
      finally { if (sensitive) metadata.fill(0); }
      const archiveId = Number(info.identifier ?? 0), messages = info.messageInfos ?? [];
      for (const [index, message] of messages.entries()) {
        const size = Number(message.length ?? 0);
        const keep = typeof readPayload === 'function' ? readPayload(message.type ?? 0) : readPayload;
        if (!keep) await bytes.skip(size);
        const payload = keep ? await bytes.read(size) : emptyBytes;
        try { visit({ archiveId, index, info: message, payload }); }
        finally { if (sensitive) payload.fill(0); }
      }
    }
  } finally { await bytes.close(); }
}

async function* zipChunks(file: ZipEntry, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
  const chunks = file.chunks?.(signal);
  if (chunks) yield* chunks;
  else {
    const bytes = await file.bytes(undefined, signal);
    try { yield bytes; }
    finally { if (file.encrypted) bytes.fill(0); }
  }
}

async function* snappyFrames(file: ZipEntry, signal: AbortSignal | undefined, sensitive: boolean): AsyncGenerator<Uint8Array> {
  const bytes = new ChunkReader(zipChunks(file, signal), signal, Boolean(file.encrypted));
  try {
    let header = await bytes.read(4, true);
    // Some packages encode edit history in LZFSE. Snapshot records provide the preview.
    if (header?.[0] === 0x62 && file.name === 'Index/OperationStorage.iwa'
      && /^bvx[-12n$]$/.test(String.fromCharCode(...header))) return;
    while (header) {
      if (header[0] !== 0) throw new Error(`Unsupported iWork snappy chunk header ${header[0]}.`);
      const length = header[1] | (header[2] << 8) | (header[3] << 16);
      const compressed = await bytes.read(length);
      let frame: Uint8Array;
      try { frame = snappyUncompress(compressed); }
      finally { if (file.encrypted) compressed.fill(0); }
      try { yield frame; }
      finally { if (sensitive) frame.fill(0); }
      header = await bytes.read(4, true);
    }
  } finally { await bytes.close(); }
}

class ChunkReader {
  private readonly source: AsyncIterator<Uint8Array>;
  private bytes: Uint8Array = emptyBytes;
  private offset = 0;

  constructor(chunks: AsyncIterable<Uint8Array>, private readonly signal?: AbortSignal, private readonly clearChunks = false) {
    this.source = chunks[Symbol.asyncIterator]();
  }

  async read(size: number): Promise<Uint8Array>;
  async read(size: number, allowEnd: true): Promise<Uint8Array | undefined>;
  async read(size: number, allowEnd = false): Promise<Uint8Array | undefined> {
    this.signal?.throwIfAborted();
    if (!size) return emptyBytes;
    if (this.offset === this.bytes.length && !await this.advance()) {
      if (allowEnd) return undefined;
      throw unexpectedEnd();
    }
    const first = this.take(size);
    if (first.length === size) return first;
    // The source can clear each protected frame as soon as it advances.
    const parts = [this.clearChunks ? new Uint8Array(first) : first];
    let read = first.length;
    try {
      while (read < size) {
        if (!await this.advance()) throw unexpectedEnd();
        const part = this.take(size - read);
        parts.push(this.clearChunks ? new Uint8Array(part) : part);
        read += part.length;
      }
      // Allocate only after confirming the full length is present.
      const output = new Uint8Array(size);
      let offset = 0;
      for (const part of parts) {
        output.set(part, offset);
        offset += part.length;
      }
      return output;
    } finally {
      if (this.clearChunks) for (const part of parts) part.fill(0);
    }
  }

  async skip(size: number): Promise<void> {
    this.signal?.throwIfAborted();
    while (size > 0) {
      if (this.offset === this.bytes.length && !await this.advance()) throw unexpectedEnd();
      const count = Math.min(size, this.bytes.length - this.offset);
      this.offset += count;
      size -= count;
    }
  }

  async readVarUint(): Promise<number | undefined> {
    this.signal?.throwIfAborted();
    if (this.offset === this.bytes.length && !await this.advance()) return undefined;
    let value = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
      if (this.offset === this.bytes.length && !await this.advance()) throw unexpectedEnd();
      const byte = this.bytes[this.offset++];
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 128 && value <= 0xffffffff) return value;
    }
    throw new Error('Invalid iWork archive length.');
  }

  async drain(): Promise<void> {
    do { this.offset = this.bytes.length; } while (await this.advance());
  }

  async close(): Promise<void> { await this.source.return?.(); }

  private take(size: number): Uint8Array {
    const end = Math.min(this.offset + size, this.bytes.length);
    const part = this.bytes.subarray(this.offset, end);
    this.offset = end;
    return part;
  }

  private async advance(): Promise<boolean> {
    for (;;) {
      this.signal?.throwIfAborted();
      const result = await this.source.next();
      this.signal?.throwIfAborted();
      if (result.done) return false;
      if (!result.value.length) continue;
      this.bytes = result.value;
      this.offset = 0;
      return true;
    }
  }
}

function unexpectedEnd(): Error { return new Error('Unexpected end of iWork archive.'); }
