// @vitest-environment node
import { randomBytes } from 'node:crypto';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { detectIworkType, loadIwork } from '../src';
import { openIworkPackage } from '../src/parser/encryption';
import { encryptIworkFixture, readFixture, repackageIworkFixture } from './helpers';
import { createModernNumbersArchive, frameIwa } from './fixtures/numbers-archive.mjs';

const readEncryptedNumbers = () => readFixture('test/fixtures/password/encrypted-non-latin.numbers');
const options = { password: '秘密' };

describe('iWork package encryption', () => {
  it('clears Web Crypto plaintext if a member read is cancelled just before decryption finishes', async () => {
    const source = await readEncryptedNumbers();
    const archive = await openIworkPackage(source, options);
    const member = archive.get('Index/Document.iwa')!;
    const controller = new AbortController();
    const decrypted = Uint8Array.from({ length: 36 }, (_, i) => i + 1);
    const decrypt = vi.spyOn(globalThis.crypto.subtle, 'decrypt').mockImplementationOnce(async () => {
      controller.abort();
      return decrypted.buffer;
    });
    try {
      await expect(member.bytes(undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
      expect(decrypted.every(byte => byte === 0)).toBe(true);
    } finally { decrypt.mockRestore(); }
  });
  it('requires a password and uses it for unnamed Numbers detection and content', async () => {
    const source = await readEncryptedNumbers();
    await expect(loadIwork(source, { hint: 'numbers' })).rejects.toMatchObject({ code: 'password_required' });
    await expect(detectIworkType(source)).rejects.toMatchObject({ code: 'password_required' });
    await expect(loadIwork(source, { password: 'wrong' })).rejects.toMatchObject({ code: 'password_invalid' });
    await expect(loadIwork(source, { password: '' })).rejects.toMatchObject({ code: 'password_invalid' });
    await expect(detectIworkType(source, options)).resolves.toBe('numbers');
    const document = await loadIwork(source, options);
    expect(document.kind).toBe('numbers');
    if (document.kind !== 'numbers') throw new Error('Expected a Numbers workbook');
    const cell = document.sheets[0].tables[0].item.cells.find(cell => cell.row === 0 && cell.column === 0);
    expect(cell?.textFrame.paragraphs.flatMap(paragraph => paragraph.runs.map(run => run.text)).join('')).toBe('Decryption');
  });

  it('uses the wrapper verifier for a nested index of encrypted IWA entries', async () => {
    const original = await readEncryptedNumbers();
    const source = await repackageIworkFixture(original, 'Workbook.numbers', true);
    await expect(detectIworkType(source)).rejects.toMatchObject({ code: 'password_required' });
    await expect(loadIwork(source, { password: 'wrong' })).rejects.toMatchObject({ code: 'password_invalid' });
    expect(await loadIwork(source, options)).toEqual(await loadIwork(original, options));
  });

  it.each(['pages', 'key'] as const)('parses an encrypted %s fixture and preserves its media bytes', async format => {
    const source = await readFixture(`vendor/iwork-converter/testdata/a.${format}`);
    const original = await loadIwork(source, { hint: format });
    const opened = await loadIwork(await encryptIworkFixture(source, options.password), { ...options, hint: format });
    expect(opened.kind).toBe(format);
    if (opened.kind === 'numbers' || original.kind === 'numbers') throw new Error('Expected paged documents');
    expect(opened.kind === 'key' ? opened.slides.length : opened.pages.length).toBeGreaterThan(0);
    expect(Object.keys(opened.archive.records)).toEqual(Object.keys(original.archive.records));
    const media = Object.values(original.kind === 'key' ? original.presentation.media : original.media);
    const openedMedia = opened.kind === 'key' ? opened.presentation.media : opened.media;
    expect(media.length).toBeGreaterThan(0);
    expect(Object.keys(openedMedia)).toEqual(media.map(asset => asset.id));
    for (const asset of media) expect(Buffer.compare(openedMedia[asset.id].data, asset.data)).toBe(0);
  });

  it('opens encrypted packages without an optional hint and rejects a missing verifier', async () => {
    const zip = await JSZip.loadAsync(await readEncryptedNumbers());
    const hint = await zip.file('.iwph')!.async('uint8array');
    zip.remove('.iwph');
    await expect(loadIwork(await zip.generateAsync({ type: 'uint8array' }), options)).resolves.toMatchObject({ kind: 'numbers' });
    zip.file('.iwph', hint).remove('.iwpv2');
    await expect(loadIwork(await zip.generateAsync({ type: 'uint8array' }), options)).rejects.toThrow('verifier is missing');
  });

  it('decrypts a large stored IWA entry before reading its Snappy frames', async () => {
    const zip = await JSZip.loadAsync(await createModernNumbersArchive());
    const entry = zip.file('Index/Document.iwa')!;
    const frames = Buffer.concat([await entry.async('nodebuffer'), frameIwa([new Uint8Array([0]), randomBytes(300 * 1024)])]);
    zip.file(entry.name, frames);
    const source = new Blob([new Uint8Array(await encryptIworkFixture(await zip.generateAsync({ type: 'uint8array' }), options.password))]);
    const document = await loadIwork(source, { ...options, hint: 'numbers' });
    expect(document.kind).toBe('numbers');
    if (document.kind === 'numbers') expect(document.sheets[0].tables[0].item.cells).toHaveLength(2110);
  });

  it.each([
    ['a truncated verifier', '.iwpv2', new Uint8Array(103), 'verifier is damaged'],
    ['an unsupported verifier', '.iwpv2', new Uint8Array(104), 'encryption format is unsupported'],
    ['an excessive key derivation count', '.iwpv2', new Uint8Array([2, 0, 1, 0, 0xff, 0xff, 0xff, 0xff, ...new Uint8Array(96)]), 'derivation count is outside'],
    ['a truncated encrypted entry', 'Index/Document.iwa', new Uint8Array(60), 'entry is damaged']
  ] as const)('rejects %s as a format error', async (_name, path, payload, message) => {
    const zip = await JSZip.loadAsync(await readEncryptedNumbers());
    zip.file(path, payload);
    await expect(loadIwork(await zip.generateAsync({ type: 'uint8array' }), options)).rejects.toThrow(message);
  });

  it.each([
    ['Keynote 09', 'index.apxl.iwencrypted'],
    ['Pages 09', 'index.xml.iwencrypted'],
    ['Numbers 09', 'index.xml.gz.iwencrypted']
  ] as const)('explicitly reports unsupported legacy %s encryption instead of missing modern IWA', async (_label, marker) => {
    const zip = new JSZip();
    zip.file(marker, new Uint8Array([0x01, 0x02, 0x03, 0x04]));
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    await expect(loadIwork(bytes, options)).rejects.toThrow(/Legacy iWork '09 encryption is not supported/);
  });
});
