import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ConverterClient } from '@filens/core';
import { createWasmConverterClient } from '../src';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const wpsDir = path.join(root, 'packages/converter-client/test/fixtures/password/wps-native');
const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function hasUtf16LeName(bytes: Uint8Array, asciiName: string): boolean {
  const needle = new Uint8Array(asciiName.length * 2);
  for (let i = 0; i < asciiName.length; i++) {
    needle[i * 2] = asciiName.charCodeAt(i);
    needle[i * 2 + 1] = 0;
  }
  outer: for (let i = 0; i <= bytes.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (bytes[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

describe('real WPS-native encrypted fixtures (.wps / .et / .dps)', () => {
  let client: ConverterClient;

  beforeAll(async () => {
    const coreWasm = new Uint8Array(await readFile(path.join(root, 'wasm/converter-core/dist/converter-core.wasm')));
    client = createWasmConverterClient({ wasm: coreWasm });
  });

  it('validates authentic OLE2 CFB container signatures and WPS-native streams', async () => {
    const wps = new Uint8Array(await readFile(path.join(wpsDir, 'real-encrypted.wps')));
    const et = new Uint8Array(await readFile(path.join(wpsDir, 'real-encrypted.et')));
    const dps = new Uint8Array(await readFile(path.join(wpsDir, 'real-encrypted.dps')));

    for (const bytes of [wps, et, dps]) {
      expect([...bytes.subarray(0, 8)]).toEqual(OLE2_MAGIC);
    }
    expect(hasUtf16LeName(wps, 'WordDocument')).toBe(true);
    expect(hasUtf16LeName(wps, 'WpsCustomData')).toBe(true);
    expect(hasUtf16LeName(et, 'EncryptionInfo')).toBe(true);
    expect(hasUtf16LeName(et, 'EncryptedPackage')).toBe(true);
    expect(hasUtf16LeName(dps, 'PowerPoint Document')).toBe(true);
    expect(hasUtf16LeName(dps, 'Current User')).toBe(true);
  });

  it('detects real WPS-native .et (MS-OFFCRYPTO Standard v4.2) encryption and rejects missing/wrong passwords safely', async () => {
    const source = new Uint8Array(await readFile(path.join(wpsDir, 'real-encrypted.et')));
    await expect(
      client.convert(
        { source, sourceFormat: 'et', targetFormat: 'xlsx' },
        { descriptor: { source, extension: 'et', name: 'real-encrypted.et' } }
      )
    ).rejects.toMatchObject({ result: { errorCode: 'password_required' } });

    await expect(
      client.convert(
        { source, sourceFormat: 'et', targetFormat: 'xlsx', password: 'wrong-password' },
        { descriptor: { source, extension: 'et', name: 'real-encrypted.et' } }
      )
    ).rejects.toMatchObject({ result: { errorCode: 'password_invalid' } });
  });

  it('records current compatibility boundary for real WPS-native binary .wps and .dps encryption without crashing', async () => {
    const wps = new Uint8Array(await readFile(path.join(wpsDir, 'real-encrypted.wps')));
    await expect(
      client.convert(
        { source: wps, sourceFormat: 'wps', targetFormat: 'docx', password: 'wps-pass-2026' },
        { descriptor: { source: wps, extension: 'wps', name: 'real-encrypted.wps' } }
      )
    ).rejects.toMatchObject({ result: { errorCode: 'engine_unavailable' } });

    const dps = new Uint8Array(await readFile(path.join(wpsDir, 'real-encrypted.dps')));
    await expect(
      client.convert(
        { source: dps, sourceFormat: 'dps', targetFormat: 'pptx', password: 'wps-pass-2026' },
        { descriptor: { source: dps, extension: 'dps', name: 'real-encrypted.dps' } }
      )
    ).rejects.toMatchObject({ result: { errorCode: 'engine_unavailable' } });
  });
});
