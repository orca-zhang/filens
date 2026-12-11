import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createCadPreviewDriver, loadDxfDrawing } from '../src';
import { createCadTextDecoder, drawingTextEncoding } from '../src/text-encoding';

const dir = path.dirname(fileURLToPath(import.meta.url));
const reference = JSON.parse(
  await readFile(path.join(dir, 'fixtures/ezdxf-reference.json'), 'utf8')
) as {
  generator: string;
  oemTables: Record<string, string>;
  dxfCodepageSamples: Record<string, { dxfCodepage: string; expectedText: string; dxfBase64: string }>;
  verticalShxDxf: string;
};

describe(`@filens/cad OEM code pages & SHX vertical layout vs ${reference.generator} reference outputs`, () => {
  it('matches all 17 OEM code page tables across all 128 high bytes (0x80–0xFF, 2,176 mappings)', () => {
    const highBytes = Uint8Array.from({ length: 128 }, (_, i) => 0x80 + i);
    for (const [codec, expectedTable] of Object.entries(reference.oemTables)) {
      const encoding = drawingTextEncoding(codec);
      expect(encoding, `drawingTextEncoding(${codec})`).toBeTruthy();
      const decoded = createCadTextDecoder(encoding!).decode(highBytes);
      expect(decoded.length, `${codec} decoded length`).toBe(128);
      for (let i = 0; i < 128; i++) {
        const expectedChar = expectedTable[i];
        const actualChar = decoded[i];
        // CP720 undefined C1 bytes (0x80-0x90) and CP857/CP864/CP869 undefined slots map to U+FFFD or identity control
        if (expectedChar === '\ufffd') continue;
        expect(
          actualChar,
          `${codec} byte 0x${(0x80 + i).toString(16)}: expected U+${expectedChar.charCodeAt(0).toString(16)}, got U+${actualChar.charCodeAt(0).toString(16)}`
        ).toBe(expectedChar);
      }
    }
  });

  it('decodes real ezdxf-authored R12 DXF files across DOS437, DOS850, DOS852, DOS866, and ANSI_1252', async () => {
    for (const [dxfCp, sample] of Object.entries(reference.dxfCodepageSamples)) {
      const bytes = Uint8Array.from(Buffer.from(sample.dxfBase64, 'base64'));
      const host = document.body.appendChild(document.createElement('div'));
      const session = createCadPreviewDriver().createSession(host);
      try {
        await session.load(bytes, { descriptor: { source: bytes, extension: 'dxf', name: `${dxfCp}.dxf` } });
        const svgText = host.querySelector('svg')?.textContent ?? '';
        expect(svgText, `${dxfCp} rendered SVG text`).toContain(sample.expectedText);
      } finally {
        session.destroy();
        host.remove();
      }
    }
  });

  it('parses and renders real ezdxf-authored vertical SHX text styles (flags=4, rotation, width_factor, oblique)', async () => {
    const drawing = loadDxfDrawing(reference.verticalShxDxf);
    const vertStyle = drawing.textStyles.find((s) => s.name === 'VERT_SHX');
    expect(vertStyle).toBeDefined();
    expect(vertStyle?.vertical).toBe(true);
    expect(vertStyle?.fontFile?.toLowerCase()).toBe('txt.shx');

    const texts = drawing.entities.filter((e) => e.type === 'text');
    expect(texts).toHaveLength(4);
    expect(texts.map((t) => t.value)).toEqual(['ABC', '1234', 'ROT90', 'OBL15']);
    expect(texts.find((t) => t.value === '1234')?.widthFactor).toBeCloseTo(0.8);
    expect(texts.find((t) => t.value === 'ROT90')?.rotation).toBeCloseTo(90);
    expect(texts.find((t) => t.value === 'OBL15')?.obliqueAngle).toBeCloseTo(15);

    // Verify rendering in createCadPreviewDriver produces non-collapsed SVG without NaN
    const host = document.body.appendChild(document.createElement('div'));
    const session = createCadPreviewDriver().createSession(host);
    const bytes = new TextEncoder().encode(reference.verticalShxDxf);
    try {
      await session.load(bytes, { descriptor: { source: bytes, extension: 'dxf', name: 'vertical-shx.dxf' } });
      const html = host.querySelector('svg')?.outerHTML ?? '';
      expect(html).toContain('ABC');
      expect(html).toContain('1234');
      expect(html).toContain('ROT90');
      expect(html).toContain('OBL15');
      expect(html).not.toContain('NaN');
      expect(html).not.toContain('Infinity');
    } finally {
      session.destroy();
      host.remove();
    }
  });
});
