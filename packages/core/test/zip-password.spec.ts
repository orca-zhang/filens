// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { ZipReader, ZipWriter, Uint8ArrayReader, Uint8ArrayWriter, TextReader } from '@zip.js/zip.js/lib/zip-core-native.js';
import { openZipArchive } from '../src/parser/zip';
import { openUnencryptedZipArchive } from '../src/parser/zip-reader';

describe('encrypted ZIP entries', () => {
  it('retries a wrong ZipCrypto password that passes the one-byte verifier', async () => {
    // This generated entry has matching header verification bytes for the two test passwords.
    const bytes = new Uint8Array(await readFile(new URL('./fixtures/zipcrypto-verifier-collision.zip', import.meta.url)));
    const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
    try {
      const [entry] = await reader.getEntries();
      if (entry.directory) throw new Error('Missing test file');
      await expect(entry.getData(undefined, { password: 'wrong', checkPasswordOnly: true })).resolves.toBeUndefined();
    } finally { await reader.close(); }
    const archive = await openZipArchive(bytes);
    const file = archive.get('secret.txt')!;
    await expect(file.bytes('wrong')).rejects.toMatchObject({ code: 'password_invalid' });
    expect(new TextDecoder().decode(await file.bytes(' ZIP 密码🔐 '))).toBe('Decrypted ZIP preview');
    await expect(file.bytes('wrong')).rejects.toMatchObject({ code: 'password_invalid' });
  });

  it.each([true, false])('lists and retries independent entry passwords (ZipCrypto: %s)', async zipCrypto => {
    const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
    await writer.add('first.txt', new TextReader('First encrypted attachment'), { password: ' first 密码🔐 ', zipCrypto });
    await writer.add('second.txt', new TextReader('Different password'), { password: 'second', zipCrypto });
    await writer.add('public.txt', new TextReader('Public entry'));
    const bytes = await writer.close();
    await expect(openUnencryptedZipArchive(bytes)).rejects.toMatchObject({ code: 'password_required' });
    const zip = await openZipArchive(bytes);
    expect([...zip.keys()]).toEqual(['first.txt', 'second.txt', 'public.txt']);
    const first = zip.get('first.txt')!;
    expect(first.encrypted).toBe(true);
    await expect(first.bytes()).rejects.toMatchObject({ code: 'password_required' });
    await expect(first.bytes('wrong')).rejects.toMatchObject({ code: 'password_invalid' });
    const plaintext = await first.bytes(' first 密码🔐 ');
    expect(new TextDecoder().decode(plaintext)).toBe('First encrypted attachment');
    plaintext.fill(0);
    await expect(first.bytes()).rejects.toMatchObject({ code: 'password_required' });
    await expect(first.bytes('wrong')).rejects.toMatchObject({ code: 'password_invalid' });
    expect(new TextDecoder().decode(await first.bytes(' first 密码🔐 '))).toBe('First encrypted attachment');
    await expect(zip.get('second.txt')!.bytes(' first 密码🔐 ')).rejects.toMatchObject({ code: 'password_invalid' });
    expect(new TextDecoder().decode(await zip.get('second.txt')!.bytes('second'))).toBe('Different password');
    await expect(zip.get('public.txt')!.text()).resolves.toBe('Public entry');
  });

  it('accepts a supplied password, enforces entry limits and observes abort', async () => {
    const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
    await writer.add('secret.txt', new TextReader('A secret attachment'), { password: 'secret' });
    const bytes = await writer.close();
    const zip = await openZipArchive(bytes, { password: 'secret' });
    const entry = zip.get('secret.txt')!;
    await expect(entry.text()).resolves.toBe('A secret attachment');
    await expect(entry.bytes('wrong')).rejects.toMatchObject({ code: 'password_invalid' });
    const controller = new AbortController();
    const read = entry.bytes;
    let owned: Uint8Array | undefined;
    entry.bytes = async (password, signal) => {
      owned = await read(password, signal);
      if (signal === controller.signal) controller.abort();
      return owned;
    };
    await expect(entry.text(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(owned?.every(byte => byte === 0)).toBe(true);
    await expect(entry.text()).resolves.toBe('A secret attachment');
    expect(owned?.every(byte => byte === 0)).toBe(true);
    const limited = await openZipArchive(bytes, { password: 'secret', maxEntryBytes: 4 });
    await expect(limited.get('secret.txt')!.bytes()).rejects.toThrow('size limit');
    const archiveController = new AbortController();
    const snapshot = bytes.slice(), blob = new Blob([bytes]);
    vi.spyOn(blob, 'arrayBuffer').mockResolvedValue(snapshot.buffer);
    const cancelled = await openZipArchive(blob, { password: 'secret', signal: archiveController.signal, sensitive: true });
    const protectedEntry = cancelled.get('secret.txt')!;
    await expect(protectedEntry.text()).resolves.toBe('A secret attachment');
    expect(Buffer.compare(snapshot, bytes)).toBe(0);
    archiveController.abort();
    expect(snapshot.every(byte => byte === 0)).toBe(true);
    await expect(protectedEntry.bytes(undefined, new AbortController().signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
