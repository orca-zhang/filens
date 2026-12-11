import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ConverterClient } from '@filens/core';
import { createWasmConverterClient } from '../src';
import { validateOpenXmlPackage, type OpenXmlKind } from './openxml-validator';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

interface LegacyFixtureCase {
  label: string;
  relPath: string;
  sourceFormat: 'doc' | 'xls' | 'ppt';
  targetFormat: OpenXmlKind;
}

const LEGACY_OFFICE_FIXTURES: LegacyFixtureCase[] = [
  { label: 'sample.doc', relPath: 'examples/converter/fixtures/doc/sample.doc', sourceFormat: 'doc', targetFormat: 'docx' },
  { label: 'apache-poi/hyperlink.doc', relPath: 'examples/converter/fixtures/real/apache-poi/hyperlink.doc', sourceFormat: 'doc', targetFormat: 'docx' },
  { label: 'apache-poi/table-merges.doc', relPath: 'examples/converter/fixtures/real/apache-poi/table-merges.doc', sourceFormat: 'doc', targetFormat: 'docx' },
  { label: 'legacy-project-workflow.doc', relPath: 'apps/demo/public/samples/legacy-project-workflow.doc', sourceFormat: 'doc', targetFormat: 'docx' },
  { label: 'sample.xls', relPath: 'examples/converter/fixtures/xls/sample.xls', sourceFormat: 'xls', targetFormat: 'xlsx' },
  { label: 'SOLVSAMP.XLS', relPath: 'examples/converter/fixtures/xls/SOLVSAMP.XLS', sourceFormat: 'xls', targetFormat: 'xlsx' },
  { label: 'apache-poi/chinese-provinces.xls', relPath: 'examples/converter/fixtures/real/apache-poi/chinese-provinces.xls', sourceFormat: 'xls', targetFormat: 'xlsx' },
  { label: 'apache-poi/SimpleWithFormula.xls', relPath: 'examples/converter/fixtures/real/apache-poi/SimpleWithFormula.xls', sourceFormat: 'xls', targetFormat: 'xlsx' },
  { label: 'sample.ppt', relPath: 'examples/converter/fixtures/ppt/sample.ppt', sourceFormat: 'ppt', targetFormat: 'pptx' },
  { label: 'legacy-sample-show.ppt', relPath: 'apps/demo/public/samples/legacy-sample-show.ppt', sourceFormat: 'ppt', targetFormat: 'pptx' }
];

describe('legacy Office (.doc/.xls/.ppt) WASM conversion OpenXML schema validation', () => {
  let client: ConverterClient;

  beforeAll(async () => {
    const coreWasm = new Uint8Array(await readFile(path.join(root, 'wasm/converter-core/dist/converter-core.wasm')));
    client = createWasmConverterClient({ wasm: coreWasm });
  });

  for (const fixture of LEGACY_OFFICE_FIXTURES) {
    it(`converts ${fixture.label} -> ${fixture.targetFormat} with valid ECMA-376 OpenXML schema`, async () => {
      const source = new Uint8Array(await readFile(path.join(root, fixture.relPath)));
      const result = await client.convert(
        { source, sourceFormat: fixture.sourceFormat, targetFormat: fixture.targetFormat },
        { descriptor: { source, extension: fixture.sourceFormat, name: path.basename(fixture.relPath) } }
      );

      expect(result.format).toBe(fixture.targetFormat);
      expect(result.source).toBeInstanceOf(Uint8Array);

      const validation = await validateOpenXmlPackage(result.source as Uint8Array, fixture.targetFormat);
      expect(validation.errors, `${fixture.label} OpenXML validation errors`).toEqual([]);
      expect(validation.valid).toBe(true);
      expect(validation.partCount).toBeGreaterThanOrEqual(4);
      expect(validation.xmlPartCount).toBeGreaterThanOrEqual(4);
      expect(validation.relationshipCount).toBeGreaterThanOrEqual(1);
    });
  }
});
