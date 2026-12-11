import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ConverterClient } from '@filens/core';
import { createWasmConverterClient } from '../src';
import { validateOpenXmlPackage, type OpenXmlKind } from './openxml-validator';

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
  let splitClient: ConverterClient;
  let fullClient: ConverterClient;

  beforeAll(async () => {
    const coreWasm = new Uint8Array(await readFile(path.join(root, 'wasm/converter-core/dist/converter-core.wasm')));
    const officeWasm = new Uint8Array(await readFile(path.join(root, 'wasm/converter-core/dist/converter-office.wasm')));
    const fullWasm = new Uint8Array(await readFile(path.join(root, 'wasm/converter-core/dist/converter-core-full.wasm')));
    splitClient = createWasmConverterClient({ wasm: coreWasm, officeWasm });
    fullClient = createWasmConverterClient({ wasm: fullWasm });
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

  const cases: Array<{ file: string; sourceFormat: string; targetFormat: OpenXmlKind; expectedText: string }> = [
    { file: 'real-encrypted.wps', sourceFormat: 'wps', targetFormat: 'docx', expectedText: 'FiLens real WPS encrypted test 2026 中文内容' },
    { file: 'real-encrypted.et', sourceFormat: 'et', targetFormat: 'xlsx', expectedText: 'FiLens ET 2026' },
    { file: 'real-encrypted.dps', sourceFormat: 'dps', targetFormat: 'pptx', expectedText: 'FiLens DPS 2026 中文测试' }
  ];

  for (const fx of cases) {
    it(`decrypts and converts ${fx.file} (${fx.sourceFormat} -> ${fx.targetFormat}) in both split and combined WASM cores`, async () => {
      const source = new Uint8Array(await readFile(path.join(wpsDir, fx.file)));
      for (const client of [splitClient, fullClient]) {
        await expect(
          client.convert(
            { source, sourceFormat: fx.sourceFormat, targetFormat: fx.targetFormat },
            { descriptor: { source, extension: fx.sourceFormat, name: fx.file } }
          )
        ).rejects.toMatchObject({ result: { errorCode: 'password_required' } });

        await expect(
          client.convert(
            { source, sourceFormat: fx.sourceFormat, targetFormat: fx.targetFormat, password: 'wrong-password' },
            { descriptor: { source, extension: fx.sourceFormat, name: fx.file } }
          )
        ).rejects.toMatchObject({ result: { errorCode: 'password_invalid' } });

        const result = await client.convert(
          { source, sourceFormat: fx.sourceFormat, targetFormat: fx.targetFormat, password: 'wps-pass-2026' },
          { descriptor: { source, extension: fx.sourceFormat, name: fx.file } }
        );
        expect(result.format).toBe(fx.targetFormat);
        const outBytes = result.source as Uint8Array;

        const schema = await validateOpenXmlPackage(outBytes, fx.targetFormat);
        expect(schema.errors).toEqual([]);
        expect(schema.valid).toBe(true);

        const zip = await JSZip.loadAsync(outBytes);
        const xmlParts = await Promise.all(
          Object.values(zip.files)
            .filter((f) => !f.dir && f.name.endsWith('.xml'))
            .map((f) => f.async('string'))
        );
        expect(xmlParts.join('\n')).toContain(fx.expectedText);
      }
    });
  }
});
