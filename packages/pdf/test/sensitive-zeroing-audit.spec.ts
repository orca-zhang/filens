import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pdfContentKey, PdfPageCache } from '../src/page-cache';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('sensitive decrypted-buffer zeroing and cache-bypass checklist audit', () => {
  it('excludes password-opened, empty-password, and container-sensitive PDFs from reusable raster cache keys', async () => {
    const sample = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const normalKey = await pdfContentKey(sample);
    expect(typeof normalKey).toBe('string');
    expect(normalKey?.length).toBe(64);

    // Explicit user password
    expect(await pdfContentKey(sample, 'secret')).toBeUndefined();
    // Owner-restricted PDF with empty user password
    expect(await pdfContentKey(sample, '')).toBeUndefined();
    // Container-sensitive PDF (e.g. extracted from encrypted ZIP) without password
    expect(await pdfContentKey(sample, undefined, true)).toBeUndefined();
  });

  it('releases cached canvas dimensions when PdfPageCache is cleared', () => {
    const cache = new PdfPageCache();
    const src = document.createElement('canvas');
    src.width = 64;
    src.height = 64;
    cache.write('k1', src);
    cache.clear();
    const dst = document.createElement('canvas');
    dst.width = 64;
    dst.height = 64;
    expect(cache.read('k1', dst)).toBe(false);
  });

  it('verifies fill(0) zeroing and sensitive cache-bypass guards across extraction, search, converter, and PDF paths', async () => {
    const checklist: Array<{ file: string; requiredPatterns: RegExp[] }> = [
      { file: 'packages/pdf/src/blob-range.ts', requiredPatterns: [/sensitive/, /\.fill\(0\)/] },
      { file: 'packages/pdf/src/page-cache.ts', requiredPatterns: [/password !== undefined \|\| sensitive/] },
      { file: 'packages/pdf/src/preview-driver.ts', requiredPatterns: [/searchTextCacheAllowed/, /entry\.fill\(0\)/, /filensSensitive/] },
      { file: 'packages/converter-client/src/search.ts', requiredPatterns: [/corpus\.fill\(0\)/, /output\?\.fill\(0\)/, /queryVector\?\.fill\(0\)/, /vector\.fill\(0\)/] },
      { file: 'packages/converter-client/src/source.ts', requiredPatterns: [/no-store/, /\.fill\(0\)/] },
      { file: 'packages/converter-client/src/wasi-runner.ts', requiredPatterns: [/sensitive/, /\.fill\(0\)/] },
      { file: 'packages/converter-client/src/wasm-client.ts', requiredPatterns: [/sensitive/, /\.fill\(0\)/] },
      { file: 'packages/core/src/parser/zip-reader.ts', requiredPatterns: [/sensitive/, /\.fill\(0\)/] },
      { file: 'packages/core/src/parser/attachments.ts', requiredPatterns: [/sensitive/, /\.fill\(0\)/] },
      { file: 'packages/iwork/src/parser/encryption.ts', requiredPatterns: [/\.fill\(0\)/] },
      { file: 'packages/iwork/src/parser/iwa.ts', requiredPatterns: [/sensitive/, /\.fill\(0\)/] },
      { file: 'packages/pptx/src/sensitive-media.ts', requiredPatterns: [/\.fill\(0\)/] },
      { file: 'packages/model3d/src/preview-driver.ts', requiredPatterns: [/sensitive/, /\.fill\(0\)/] }
    ];

    for (const item of checklist) {
      const content = await readFile(path.join(root, item.file), 'utf8');
      for (const pattern of item.requiredPatterns) {
        expect(content, `${item.file} missing required zeroing/guard pattern ${pattern}`).toMatch(pattern);
      }
    }
  });
});
