// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { unzipSync, zipSync } from 'fflate';
import * as zipReader from '@filens/core/zip';
import { loadPptxArchive, PptxArchiveEntry } from '../src/parser/archive';
import { loadPptx } from '../src/parser/load-pptx';
import { readFixture } from '../../core/test/helpers';

describe('presentation archive', () => {
  it('rejects a cancelled archive before ZIP indexing', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(loadPptxArchive(new Uint8Array(4), { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
  });

  it('does not inflate a cancelled entry', async () => {
    const controller = new AbortController();
    const read = vi.fn(async () => new Uint8Array(4));
    const entry = new PptxArchiveEntry(read, controller.signal);
    controller.abort();
    await expect(entry.async('text')).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).not.toHaveBeenCalled();
  });

  it('discards an entry that finishes inflating after cancellation', async () => {
    const controller = new AbortController();
    let resolve!: (value: Uint8Array) => void;
    const entry = new PptxArchiveEntry(() => new Promise(done => { resolve = done; }), controller.signal);
    const loaded = entry.async('text');
    controller.abort();
    resolve(new TextEncoder().encode('<slide/>'));
    await expect(loaded).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('reuses successful bytes after retrying an interrupted entry read', async () => {
    const read = vi.fn(async () => new TextEncoder().encode('<slide/>'))
      .mockRejectedValueOnce(new Error('Range interrupted'));
    const entry = new PptxArchiveEntry(read);
    await expect(entry.async('text')).rejects.toThrow('Range interrupted');
    await expect(entry.async('text')).resolves.toBe('<slide/>');
    await expect(entry.async('text')).resolves.toBe('<slide/>');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('clears protected XML reads throughout a presentation without changing its package', async () => {
    const source = await readFixture('fixtures-text-theme.pptx');
    const original = new Uint8Array(source);
    const zipEntries = await zipReader.openZipArchive(source, { sensitive: true });
    const observed = new Map<string, Uint8Array>();
    for (const [name, entry] of zipEntries) {
      if (!/\.(?:xml|rels)$/.test(name)) continue;
      const read = entry.bytes;
      entry.bytes = async (...args) => {
        const bytes = await read(...args);
        expect(bytes[0]).toBe(60);
        observed.set(name, bytes);
        return bytes;
      };
    }
    const model = await loadPptx(source, { zipEntries });
    expect(model.slides).toHaveLength(1);
    expect(observed.has('ppt/slides/slide1.xml')).toBe(true);
    expect(observed.has('ppt/theme/theme1.xml')).toBe(true);
    for (const [name, bytes] of observed) expect(bytes.every(byte => byte === 0), name).toBe(true);
    expect(Buffer.compare(source, original)).toBe(0);
  });

  it('does not cache protected raw bytes and clears late results after cancellation', async () => {
    const payload = new TextEncoder().encode('<slide/>');
    const source = zipSync({ 'slide.xml': payload });
    const zipEntries = await zipReader.openZipArchive(source, { sensitive: true });
    const part = zipEntries.get('slide.xml')!, read = part.bytes;
    const controller = new AbortController();
    const archive = await loadPptxArchive(source, { zipEntries, signal: controller.signal });
    const entry = archive.file('slide.xml')!;
    const first = await entry.async('uint8array');
    const other = await entry.async('uint8array');
    expect(first).not.toBe(other);
    first.fill(0);
    expect(other).toEqual(payload);
    let late: Uint8Array | undefined;
    part.bytes = async (...args) => {
      late = await read(...args);
      controller.abort();
      return late;
    };
    await expect(entry.async('uint8array')).rejects.toMatchObject({ name: 'AbortError' });
    expect(late?.every(byte => byte === 0)).toBe(true);
  });

  it.each([false, true])('clears the owned snapshot after a protected public read (invalid: %s)', async invalid => {
    const source = invalid ? zipSync({ 'unused.xml': new Uint8Array([1]) }) : await readFixture('fixtures-text-theme.pptx');
    const original = new Uint8Array(source);
    const open = zipReader.openZipArchive;
    let snapshot: Uint8Array | undefined;
    const spy = vi.spyOn(zipReader, 'openZipArchive').mockImplementationOnce((input, options) => {
      expect(options?.sensitive).toBe(true);
      snapshot = input as Uint8Array;
      expect(snapshot.buffer).not.toBe(source.buffer);
      return open(input, options);
    });
    try {
      const result = loadPptx(source, { sensitive: true });
      if (invalid) await expect(result).rejects.toThrow('presentation.xml is missing');
      else expect((await result).slides).toHaveLength(1);
      expect(snapshot?.every(byte => byte === 0)).toBe(true);
      expect(Buffer.compare(source, original)).toBe(0);
    } finally { spy.mockRestore(); }
  });

  it.each([false, true])('cancels later and cached reads in the %s fallback archive', async fallback => {
    const bytes = zipSync({ 'slide.xml': new TextEncoder().encode('<slide/>'), 'unused.bin': new Uint8Array(16) });
    if (fallback) {
      const view = new DataView(bytes.buffer);
      for (let offset = 0; offset + 46 < bytes.length; offset++) {
        if (view.getUint32(offset, true) !== 0x02014b50) continue;
        const size = view.getUint16(offset + 28, true);
        if (new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + size)) === 'unused.bin') {
          view.setUint16(offset + 10, 99, true);
          break;
        }
      }
    }
    const controller = new AbortController();
    const archive = await loadPptxArchive(bytes, { signal: controller.signal });
    expect(await archive.file('slide.xml')!.async('text')).toBe('<slide/>');
    controller.abort();
    await expect(archive.file('slide.xml')!.async('text')).rejects.toMatchObject({ name: 'AbortError' });
    await expect(archive.file('unused.bin')!.async('uint8array')).rejects.toMatchObject({ name: 'AbortError' });
  });

  it.each([128, 17 * 1024 * 1024])('does not inflate an unsupported %i-byte attachment when reading XML', async size => {
    const bytes = zipSync({ 'slide.xml': new TextEncoder().encode('<slide/>'), 'unused.bin': new Uint8Array(size) });
    // Make this unused entry unsupported to prove that it is never inflated.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let offset = 0; offset + 46 < bytes.length; offset++) {
      if (view.getUint32(offset, true) !== 0x02014b50) continue;
      const length = view.getUint16(offset + 28, true);
      if (new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + length)) === 'unused.bin') {
        view.setUint16(offset + 10, 99, true);
        break;
      }
    }
    const archive = await loadPptxArchive(bytes);
    expect(await archive.file('slide.xml')!.async('text')).toBe('<slide/>');
    expect(archive.file('missing.xml')).toBeNull();
    await expect(archive.file('unused.bin')!.async('uint8array')).rejects.toThrow();
  });

  it('defers corrupt unused payloads until they are requested', async () => {
    const bytes = zipSync({ 'unused.bin': new Uint8Array(128), 'slide.xml': new TextEncoder().encode('<slide/>') });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const start = 30 + view.getUint16(26, true) + view.getUint16(28, true);
    bytes[start] = 7; // Invalid DEFLATE block type in the first entry.
    const archive = await loadPptxArchive(bytes);
    expect(await archive.file('slide.xml')!.async('text')).toBe('<slide/>');
    await expect(archive.file('unused.bin')!.async('uint8array')).rejects.toThrow();
  });

  it('previews a complete presentation despite a corrupt unrelated attachment', async () => {
    const original = await readFixture('fixtures-text-theme.pptx');
    const bytes = zipSync({ 'unused.bin': new Uint8Array(128), ...unzipSync(original) });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const start = 30 + view.getUint16(26, true) + view.getUint16(28, true);
    bytes[start] = 7;
    // Generated IDs increase between loads; compare all parsed content.
    const content = (presentation: Awaited<ReturnType<typeof loadPptx>>) => ({
      ...presentation,
      slides: presentation.slides.map(({ id, ...slide }) => ({
        ...slide,
        items: slide.items.map(({ id, ...item }) => item)
      }))
    });
    expect(content(await loadPptx(bytes))).toEqual(content(await loadPptx(original)));
  });

  it('uses Blob slices for the public PPTX reader without downloading unused parts', async () => {
    const original = await readFixture('fixtures-text-theme.pptx');
    const bytes = zipSync({ 'ppt/embeddings/unused.bin': new Uint8Array(2 * 1024 * 1024), ...unzipSync(original) }, { level: 0 });
    const source = new Blob([new Uint8Array(bytes)]);
    const whole = vi.spyOn(source, 'arrayBuffer').mockRejectedValue(new Error('Unexpected full archive read'));
    const slice = vi.spyOn(source, 'slice');
    const file = await loadPptx(source);
    expect(file.slides.map(slide => slide.title)).toEqual((await loadPptx(original)).slides.map(slide => slide.title));
    expect(whole).not.toHaveBeenCalled();
    expect(slice.mock.results.reduce((total, result) => total + result.value.size, 0)).toBeLessThan(bytes.length / 4);
  });

});
