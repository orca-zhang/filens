import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createXlsxEmbeddedFonts,
  deobfuscateOdttfFont,
  isXlsxEmbeddedFontAllowed,
  isXlsxFontPath
} from '../src/embedded-fonts';

function buildMinimalSfnt(family: string, fsType: number, weight = 400, italic = false): Uint8Array {
  const nameBytes = new Uint8Array(family.length * 2);
  for (let i = 0; i < family.length; i++) {
    const code = family.charCodeAt(i);
    nameBytes[i * 2] = (code >> 8) & 0xff;
    nameBytes[i * 2 + 1] = code & 0xff;
  }
  const nameTable = new Uint8Array(6 + 12 + nameBytes.length);
  const nameView = new DataView(nameTable.buffer);
  nameView.setUint16(2, 1);
  nameView.setUint16(4, 18);
  nameView.setUint16(6, 3);
  nameView.setUint16(8, 1);
  nameView.setUint16(10, 0x0409);
  nameView.setUint16(12, 1);
  nameView.setUint16(14, nameBytes.length);
  nameTable.set(nameBytes, 18);

  const os2Table = new Uint8Array(64);
  const os2View = new DataView(os2Table.buffer);
  os2View.setUint16(0, 4);
  os2View.setUint16(4, weight);
  os2View.setUint16(8, fsType);
  os2View.setUint16(62, italic ? 1 : 0);

  const tables: Array<[string, Uint8Array]> = [
    ['OS/2', os2Table],
    ['name', nameTable]
  ];
  const headerSize = 12 + tables.length * 16;
  const totalSize = headerSize + tables.reduce((s, [, data]) => s + ((data.length + 3) & ~3), 0);
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, tables.length);

  let offset = headerSize;
  tables.forEach(([tag, data], index) => {
    const rec = 12 + index * 16;
    for (let i = 0; i < 4; i++) out[rec + i] = tag.charCodeAt(i);
    view.setUint32(rec + 8, offset);
    view.setUint32(rec + 12, data.length);
    out.set(data, offset);
    offset += (data.length + 3) & ~3;
  });
  return out;
}

describe('XLSX embedded font extraction', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('recognizes xl/fonts paths and enforces OpenType fsType embedding permissions', () => {
    expect(isXlsxFontPath('xl/fonts/12345678-1234-1234-1234-123456789abc.odttf')).toBe(true);
    expect(isXlsxFontPath('xl/fonts/ReportSans.ttf')).toBe(true);
    expect(isXlsxFontPath('xl/worksheets/sheet1.xml')).toBe(false);
    expect(isXlsxEmbeddedFontAllowed(buildMinimalSfnt('Editable Sans', 0x0008))).toBe(true);
    expect(isXlsxEmbeddedFontAllowed(buildMinimalSfnt('Restricted Sans', 0x0002))).toBe(false);
  });

  it('deobfuscates ODTTF fonts, skips restricted fonts, updates diagnostics and zeroes sensitive buffers', async () => {
    const added: Array<{ family: string; descriptors: FontFaceDescriptors }> = [];
    class FakeFontFace {
      constructor(public family: string, _source: BufferSource, public descriptors: FontFaceDescriptors = {}) {}
      async load() { return this; }
    }
    vi.stubGlobal('FontFace', FakeFontFace);
    Object.defineProperty(document, 'fonts', {
      value: {
        add: vi.fn((face: FakeFontFace) => added.push({ family: face.family, descriptors: face.descriptors })),
        delete: vi.fn()
      },
      configurable: true
    });

    const guid = '12345678-9ABC-DEF0-1234-56789ABCDEF0';
    const odttfBytes = buildMinimalSfnt('Workbook Brand Sans', 0x0004, 600, true);
    expect(deobfuscateOdttfFont(odttfBytes, guid)).toBe(true); // XOR obfuscate for fixture
    const restrictedBytes = buildMinimalSfnt('Restricted Workbook Font', 0x0002);

    const controller = new AbortController();
    const embedded = createXlsxEmbeddedFonts(
      [
        { path: `xl/fonts/${guid}.odttf`, read: async () => odttfBytes },
        { path: 'xl/fonts/Restricted.ttf', read: async () => restrictedBytes }
      ],
      document,
      controller.signal,
      true
    );

    await expect(embedded.load()).resolves.toBe(true);
    expect(added).toEqual([
      { family: 'Workbook Brand Sans', descriptors: { weight: '600', style: 'italic' } }
    ]);
    expect(embedded.rejected).toEqual(['xl/fonts/Restricted.ttf']);
    expect(odttfBytes.every((b) => b === 0)).toBe(true);
    expect(restrictedBytes.every((b) => b === 0)).toBe(true);
    expect(
      embedded.diagnostics([
        { fontFamily: 'Workbook Brand Sans', status: 'missing' },
        { fontFamily: 'Restricted Workbook Font', status: 'missing' }
      ])
    ).toEqual([
      { fontFamily: 'Workbook Brand Sans', status: 'available', source: 'embedded' },
      { fontFamily: 'Restricted Workbook Font', status: 'missing' }
    ]);
  });
});
