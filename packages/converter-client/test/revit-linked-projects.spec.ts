import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createWasmConverterClient } from '../src';

const root = path.resolve(__dirname, '../../..');

function parseGlbJson(bytes: Uint8Array): {
  nodes: Array<{ name?: string; matrix?: number[]; children?: number[]; mesh?: number }>;
  meshes: unknown[];
  scenes: Array<{ nodes: number[] }>;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('glTF');
  expect(view.getUint32(4, true)).toBe(2);
  expect(view.getUint32(8, true)).toBe(bytes.byteLength);
  const jsonLen = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(0x4e4f534a);
  const jsonText = new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen));
  return JSON.parse(jsonText);
}

describe('Revit linked project extraction (converter-revit.wasm)', () => {
  it('merges linked RVT projects with transform wrappers and skips corrupt links gracefully', async () => {
    const [coreBytes, revitBytes, sampleRvt] = await Promise.all([
      readFile(path.join(root, 'wasm/converter-core/dist/converter-core.wasm')),
      readFile(path.join(root, 'wasm/converter-core/dist/converter-revit.wasm')),
      readFile(path.join(root, 'examples/converter/fixtures/graphics/sample.rvt'))
    ]);

    const [wasm, revitWasm] = await Promise.all([
      WebAssembly.compile(coreBytes),
      WebAssembly.compile(revitBytes)
    ]);
    const client = createWasmConverterClient({ wasm, revitWasm });

    const hostOnly = await client.convert(
      {
        sourceFormat: 'rvt',
        targetFormat: 'glb',
        source: new Uint8Array(sampleRvt),
        name: 'host.rvt'
      },
      {}
    );
    expect(hostOnly.source).toBeInstanceOf(Uint8Array);
    const hostGlb = parseGlbJson(hostOnly.source as Uint8Array);
    expect(hostGlb.meshes.length).toBeGreaterThan(0);

    const withLink = await client.convert(
      {
        sourceFormat: 'rvt',
        targetFormat: 'glb',
        source: new Uint8Array(sampleRvt),
        name: 'host.rvt',
        linkedFiles: [
          {
            name: 'campus-annex.rvt',
            source: new Uint8Array(sampleRvt),
            translation: [20, 0, 0]
          },
          {
            name: 'corrupt-link.rvt',
            source: new Uint8Array([0x00, 0x01, 0x02, 0x03])
          }
        ]
      },
      {}
    );
    expect(withLink.source).toBeInstanceOf(Uint8Array);
    const mergedGlb = parseGlbJson(withLink.source as Uint8Array);
    expect(mergedGlb.meshes.length).toBe(hostGlb.meshes.length * 2);
    expect(mergedGlb.nodes.length).toBe(hostGlb.nodes.length * 2 + 1);

    const wrapper = mergedGlb.nodes.find(n => n.name === 'RevitLink:campus-annex.rvt');
    expect(wrapper).toBeDefined();
    expect(wrapper?.children?.length).toBeGreaterThan(0);
    expect(wrapper?.matrix?.slice(12, 15)).toEqual([20, 0, 0]);
    expect(withLink.warnings?.some(w => w.includes('Included 1 linked Revit project(s): campus-annex.rvt'))).toBe(true);
    expect(withLink.warnings?.some(w => w.includes("Skipped linked Revit project 'corrupt-link.rvt'"))).toBe(true);
  }, 60_000);
});
