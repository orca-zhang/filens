import { afterEach, describe, expect, it, vi } from 'vitest';
import { countTextLines, decodePreviewText, readPreviewText, TextChunks } from '../src/preview/text-source';
afterEach(() => vi.unstubAllGlobals());

function streamBytes(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream({ pull(controller) {
    if (index === bytes.length) controller.close();
    else controller.enqueue(bytes.subarray(index, ++index));
  } });
}

describe('text preview decoding', () => {
  it.each(['utf-16le', 'utf-16be'])('uses a %s BOM before a conflicting MIME charset, including across reads', async encoding => {
    const text = '中文\r\n🌙';
    const bytes = new Uint8Array(2 + text.length * 2), view = new DataView(bytes.buffer);
    view.setUint16(0, 0xfeff, encoding === 'utf-16le');
    for (let i = 0; i < text.length; i++) view.setUint16(2 + i * 2, text.charCodeAt(i), encoding === 'utf-16le');
    expect(decodePreviewText(bytes, 'text/plain;charset=utf-8')).toEqual({ text, encoding, warnings: [] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(streamBytes(bytes))));
    expect(await readPreviewText('/source.txt', { descriptor: { contentType: 'text/plain;charset=utf-8' } }))
      .toEqual({ text, encoding, warnings: [] });
  });
  it('honors an explicit legacy charset without guessing it for undeclared input', () => {
    expect(decodePreviewText(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]), 'text/plain; charset="gb18030"'))
      .toEqual({ text: '中文', encoding: 'gb18030', warnings: [] });
    const invalid = decodePreviewText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]));
    expect(invalid.text).toBe('caf�'); expect(invalid.warnings).toHaveLength(1);
    expect(decodePreviewText(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]), 'text/plain; charset=windows-1252').text).toBe('a');
  });
  it('keeps legitimate replacement characters and escape-containing logs without an invalid-byte warning', () => {
    const text = 'replacement �\n\u001b[31merror\u001b[0m';
    expect(decodePreviewText(new TextEncoder().encode(text))).toEqual({ text, encoding: 'utf-8', warnings: [] });
  });
  it('rejects binary data, unknown charsets and unsupported UTF-32 rather than displaying misleading text', () => {
    expect(() => decodePreviewText(new Uint8Array([65, 0, 66]))).toThrow('binary data');
    expect(() => decodePreviewText(new Uint8Array([1, 2, 3, 4]))).toThrow('binary data');
    expect(() => decodePreviewText(new Uint8Array([65]), 'text/plain;charset=made-up')).toThrow('Unsupported text encoding');
    expect(() => decodePreviewText(new Uint8Array([0xff, 0xfe, 0, 0, 65, 0, 0, 0]))).toThrow('UTF-32');
  });
  it('reads only a supplied byte view and uses HTTP charset metadata', async () => {
    const bytes = new Uint8Array([0, 0x63, 0x61, 0x66, 0xe9, 0]);
    const context = { descriptor: { contentType: 'text/plain;charset=windows-1252' } };
    expect((await readPreviewText(bytes.subarray(1, 5), context)).text).toBe('café');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(bytes.subarray(1, 5), { headers: { 'content-type': 'text/plain;charset=windows-1252' } })));
    expect((await readPreviewText('/legacy.txt', { descriptor: { contentType: 'text/plain' } })).text).toBe('café');
  });
  it('decodes standard data URLs, including byte-encoded UTF-16 and percent-escaped UTF-8', async () => {
    expect((await readPreviewText('data:text/plain;charset=utf-16le;base64,//5BAGIA', { descriptor: {} })).text).toBe('Ab');
    expect((await readPreviewText('data:text/plain,%E4%B8%AD%E6%96%87', { descriptor: {} })).text).toBe('中文');
  });

  it.each([false, true])('decodes split UTF-8 and warns only for invalid bytes (invalid=%s)', async invalid => {
    const text = '\ufeffCafé � 中文 🌓\r\nlast line';
    const bytes = new Uint8Array([...new TextEncoder().encode(text), ...(invalid ? [0xf0, 0x9f] : [])]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(streamBytes(bytes))));
    const decoded = await readPreviewText('/source.txt', { descriptor: {} });
    expect(decoded).toEqual(decodePreviewText(bytes));
    expect(decoded.warnings).toHaveLength(invalid ? 1 : 0);
  });

  it('preserves stateful charset decoding across reads', async () => {
    // ISO-2022-JP switches to JIS X 0208 for the two characters, then back to ASCII.
    const bytes = new Uint8Array([0x6c, 0x6f, 0x67, 0x3a, 0x1b, 0x24, 0x42, 0x46, 0x7c, 0x4b, 0x5c, 0x1b, 0x28, 0x42]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(streamBytes(bytes), { headers: { 'content-type': 'text/plain;charset=iso-2022-jp' } })));
    expect(await readPreviewText('/source.txt', { descriptor: {} })).toEqual({ text: 'log:日本', encoding: 'iso-2022-jp', warnings: [] });
  });

  it('releases a pending body reader on abort after publishing complete lines', async () => {
    const cancel = vi.fn();
    const source = 'line\r\n'.repeat(12_000) + 'unfinished\r';
    const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(source)); }, cancel });
    const response = new Response(body), buffer = vi.spyOn(response, 'arrayBuffer');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    const controller = new AbortController(), onPrefix = vi.fn();
    const loaded = readPreviewText('/source.txt', { descriptor: {}, signal: controller.signal }, onPrefix);
    await vi.waitFor(() => expect(onPrefix).toHaveBeenCalledOnce());
    expect(onPrefix.mock.calls[0][0].text.slice(0)).toBe('line\r\n'.repeat(11_999) + 'line');
    controller.abort();
    await expect(loaded).rejects.toMatchObject({ name: 'AbortError' });
    expect(buffer).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(response.body?.locked).toBe(false);
  });

  it('cancels a still-open response once a decoded NUL makes the source binary', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([65, 66, 0, 68, 69])); }, cancel });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)));
    await expect(readPreviewText('/binary.txt', { descriptor: {} })).rejects.toThrow('binary data');
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it('keeps absolute line and slice offsets when CRLF spans decoded chunks', () => {
    const parts = ['one\r', '\ntwo\r', 'three\r', '\nfour'];
    const text = new TextChunks(parts, 19), ends: number[] = [];
    expect(countTextLines(text, offset => ends.push(offset))).toBe(4);
    expect(ends).toEqual([5, 9, 16]);
    expect(text.slice(3, 8)).toBe('\r\ntwo');
    expect(text.slice(0)).toBe('one\r\ntwo\rthree\r\nfou');
    const laterEnds: number[] = [];
    expect(countTextLines(text, offset => laterEnds.push(offset), 7)).toBe(3);
    expect(laterEnds).toEqual([9, 16]);
  });
});
