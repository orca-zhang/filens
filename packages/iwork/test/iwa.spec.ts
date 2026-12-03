// @vitest-environment node
import type { ZipEntry } from '@filens/core/zip';
import JSZip from 'jszip';
import { Root, Writer } from 'protobufjs';
import { describe, expect, it, vi } from 'vitest';
import descriptor from '../src/generated/iwork-proto.json';
import { loadIwork } from '../src';
import { readIwaMessages, type IwaMessage } from '../src/parser/iwa';
import { createModernNumbersArchive, frameIwa } from './fixtures/numbers-archive.mjs';

const schema = Root.fromJSON(descriptor);
const archiveInfo = schema.lookupType('TSP.ArchiveInfo');
const objectReferences = Array.from({ length: 150 }, (_, i) => i + 1);

function archiveParts(payloadLength: number) {
  const header = archiveInfo.encode({
    identifier: 123,
    messageInfos: [{ type: 6002, length: payloadLength, objectReferences }]
  }).finish();
  return { header, prefix: Writer.create().uint32(header.length).finish() };
}

function entryFrom(chunks: ZipEntry['chunks']): ZipEntry {
  const unexpectedRead = async () => { throw new Error('Expected a streamed ZIP entry'); };
  return { name: 'Index/Document.iwa', directory: false, chunks, bytes: unexpectedRead, text: unexpectedRead };
}

describe('streamed iWork archive messages', () => {
  it.each([true, false])('handles split ZIP and Snappy frames with readPayload=%s', async readPayload => {
    const payload = Uint8Array.of(2, 7, 1, 8, 2);
    const { header, prefix } = archiveParts(payload.length);
    expect(prefix).toHaveLength(2);
    const framed: Uint8Array = frameIwa([prefix.subarray(0, 1), prefix.subarray(1),
      header.subarray(0, 20), header.subarray(20), payload.subarray(0, 2), payload.subarray(2)]);
    const file = entryFrom(async function* () {
      for (let i = 0; i < framed.length; i += 3) yield framed.subarray(i, i + 3);
    });
    const messages: IwaMessage[] = [];
    await readIwaMessages(file, message => { messages.push(message); }, { readPayload });
    expect(messages).toMatchObject([{
      archiveId: 123, index: 0, info: { type: 6002, length: payload.length, objectReferences },
      payload: readPayload ? payload : new Uint8Array()
    }]);
  });

  it.each([false, true])('clears encrypted IWA scratch on return or cancellation (cancel=%s)', async cancel => {
    const payload = Uint8Array.of(2, 7, 1, 8, 2);
    const { header, prefix } = archiveParts(payload.length);
    const framed: Uint8Array = frameIwa([prefix, header.subarray(0, 20), header.subarray(20), payload.subarray(0, 2), payload.subarray(2)]);
    const file: ZipEntry = { ...entryFrom(undefined), encrypted: true, bytes: async () => framed };
    const controller = new AbortController();
    const reason = new Error('File replaced');
    let exposed: Uint8Array | undefined;
    const task = readIwaMessages(file, message => {
      exposed = message.payload;
      expect([...message.payload]).toEqual([...payload]);
      if (cancel) controller.abort(reason);
    }, { signal: controller.signal });
    if (cancel) await expect(task).rejects.toBe(reason);
    else await task;
    expect(exposed?.every(value => value === 0)).toBe(true);
    expect(framed.every(value => value === 0)).toBe(true);
  });

  const { prefix, header } = archiveParts(5);
  it.each([
    ['Snappy header', Uint8Array.of(0, 2, 0)],
    ['Snappy body', frameIwa([prefix]).subarray(0, -1)],
    ['archive varint', frameIwa([prefix.subarray(0, 1)])],
    ['archive metadata', frameIwa([prefix, header.subarray(0, -1)])],
    ['message payload', frameIwa([prefix, header, Uint8Array.of(1, 2)])]
  ] as const)('rejects a truncated %s', async (_name, bytes) => {
    const visit = vi.fn();
    await expect(readIwaMessages(entryFrom(async function* () { yield bytes; }), visit)).rejects.toThrow('Unexpected end');
    expect(visit).not.toHaveBeenCalled();
  });

  it('checks the declared length even when the payload is skipped', async () => {
    const bytes = frameIwa([prefix, header, Uint8Array.of(1, 2)]);
    const visit = vi.fn();
    await expect(readIwaMessages(entryFrom(async function* () { yield bytes; }), visit, { readPayload: () => false }))
      .rejects.toThrow('Unexpected end');
    expect(visit).not.toHaveBeenCalled();
  });

  it('closes the source without reading another chunk on cancellation', async () => {
    const controller = new AbortController(), closed = vi.fn(), extraRead = vi.fn();
    const first = frameIwa([prefix, header, new Uint8Array(5)]);
    const file = entryFrom(async function* () {
      try {
        yield first;
        extraRead();
        yield first;
      } finally { closed(); }
    });
    const reason = new Error('File replaced');
    await expect(readIwaMessages(file, () => controller.abort(reason), { signal: controller.signal })).rejects.toBe(reason);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(extraRead).not.toHaveBeenCalled();
  });

  it('skips LZFSE edit history and still rejects unsupported document compression', async () => {
    const file = entryFrom(async function* () {
      yield Uint8Array.of(0x62, 0x76);
      yield Uint8Array.of(0x78, 0x6e);
    });
    const visit = vi.fn();
    await readIwaMessages({ ...file, name: 'Index/OperationStorage.iwa' }, visit);
    expect(visit).not.toHaveBeenCalled();
    await expect(readIwaMessages(file, visit)).rejects.toThrow('Unsupported iWork snappy chunk header');
  });

  it('keeps ZIP path order for duplicate records when reusing type detection', async () => {
    const zip = await JSZip.loadAsync(await createModernNumbersArchive());
    const value = schema.lookupType('TSWP.StorageArchive').encode({ kind: 5, text: ['Earlier record'] }).finish();
    const header = archiveInfo.encode({ identifier: 15, messageInfos: [{ type: 2001, length: value.length }] }).finish();
    zip.file('Index/A.iwa', frameIwa([Writer.create().uint32(header.length).finish(), header, value]));
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const detected = await loadIwork(bytes), explicit = await loadIwork(bytes, { hint: 'numbers' });
    expect(detected.archive.records['15'].value).toMatchObject({ text: ['Styled text'] });
    expect(detected.archive).toEqual(explicit.archive);
  });

  it.each(['auto', 'numbers'] as const)('streams past unsupported payloads while indexing with the %s hint', async hint => {
    const zip = await JSZip.loadAsync(await createModernNumbersArchive());
    const path = 'Index/Document.iwa';
    const document = await zip.file(path)!.async('uint8array');
    const payloadLength = 192 * 1024 + 27;
    const header = archiveInfo.encode({ identifier: 899, messageInfos: [
      { type: 65535, length: payloadLength, objectReferences: [900], dataReferences: [81] }
    ] }).finish();
    const frame = new Uint8Array(64 * 1024);
    const unknown = frameIwa([Writer.create().uint32(header.length).finish(), header, frame, frame, frame, new Uint8Array(27)]);
    // Auto detection visits the document stream once. The same rule applies to other paths.
    zip.file(hint === 'auto' ? path : 'Index/Additional.iwa', hint === 'auto' ? Buffer.concat([unknown, document]) : unknown);
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    let copyBytes = 0;
    const set = Uint8Array.prototype.set;
    const probe = vi.spyOn(Uint8Array.prototype, 'set').mockImplementation(function (this: Uint8Array, source, offset) {
      if (this.length === payloadLength) copyBytes += source.length;
      set.call(this, source, offset);
    });
    try {
      const opened = await loadIwork(bytes, { hint });
      expect(opened.kind).toBe('numbers');
      expect(opened.archive.records['899']).toMatchObject({
        typeName: 'unknown:65535', value: null, objectReferences: [900], dataReferences: [81]
      });
      expect(opened.archive.references.incoming['900']).toEqual([899]);
      expect(opened.warnings).toEqual(expect.arrayContaining([expect.stringContaining('Unsupported iWork record type 65535')]));
      expect(opened.archive.records['15'].value).toMatchObject({ text: ['Styled text'] });
      expect(copyBytes).toBe(0);
    } finally {
      probe.mockRestore();
    }
  });
});
