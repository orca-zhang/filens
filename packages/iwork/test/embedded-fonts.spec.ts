import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIworkEmbeddedFonts, isIworkEmbeddedFontAllowed } from '../src/embedded-fonts';

function buildMinimalSfnt(family: string, fsType: number, weight = 400, italic = false): Uint8Array {
  const nameBytes = new Uint8Array(family.length * 2);
  for (let i = 0; i < family.length; i++) {
    const code = family.charCodeAt(i);
    nameBytes[i * 2] = (code >> 8) & 0xff;
    nameBytes[i * 2 + 1] = code & 0xff;
  }
  const nameTable = new Uint8Array(6 + 12 + nameBytes.length);
  const nameView = new DataView(nameTable.buffer);
  nameView.setUint16(0, 0); // format
  nameView.setUint16(2, 1); // count
  nameView.setUint16(4, 18); // stringOffset
  nameView.setUint16(6, 3); // platformID = Windows
  nameView.setUint16(8, 1); // encodingID = Unicode BMP
  nameView.setUint16(10, 0x0409); // languageID = en-US
  nameView.setUint16(12, 1); // nameID = Font Family
  nameView.setUint16(14, nameBytes.length);
  nameView.setUint16(16, 0);
  nameTable.set(nameBytes, 18);

  const os2Table = new Uint8Array(64);
  const os2View = new DataView(os2Table.buffer);
  os2View.setUint16(0, 4); // version
  os2View.setUint16(4, weight); // usWeightClass
  os2View.setUint16(8, fsType); // fsType
  os2View.setUint16(62, italic ? 1 : 0); // fsSelection bit 0 = ITALIC

  const tables: Array<[string, Uint8Array]> = [
    ['OS/2', os2Table],
    ['name', nameTable]
  ];
  const headerSize = 12 + tables.length * 16;
  const totalSize = headerSize + tables.reduce((s, [, data]) => s + ((data.length + 3) & ~3), 0);
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x00010000); // TrueType sfntVersion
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

describe('iWork embedded font extraction', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('checks OpenType OS/2 fsType embedding permissions', () => {
    expect(isIworkEmbeddedFontAllowed(buildMinimalSfnt('Allowed Sans', 0x0004))).toBe(true);
    expect(isIworkEmbeddedFontAllowed(buildMinimalSfnt('Installable Sans', 0x0000))).toBe(true);
    expect(isIworkEmbeddedFontAllowed(buildMinimalSfnt('Restricted Sans', 0x0002))).toBe(false);
  });

  it('registers permitted SFNT fonts, rejects restricted fonts, updates diagnostics and zeroes sensitive buffers', async () => {
    const added: Array<{ family: string; descriptors: FontFaceDescriptors }> = [];
    class FakeFontFace {
      constructor(public family: string, _source: BufferSource, public descriptors: FontFaceDescriptors = {}) {}
      async load() { return this; }
    }
    vi.stubGlobal('FontFace', FakeFontFace);
    const fakeFontSet = {
      add: vi.fn((face: FakeFontFace) => added.push({ family: face.family, descriptors: face.descriptors })),
      delete: vi.fn()
    };
    Object.defineProperty(document, 'fonts', { value: fakeFontSet, configurable: true });

    const allowedBytes = buildMinimalSfnt('Custom Keynote Sans', 0x0004, 700, true);
    const restrictedBytes = buildMinimalSfnt('Locked License Font', 0x0002);
    const controller = new AbortController();

    const embedded = createIworkEmbeddedFonts(
      {
        'Data/CustomKeynoteSans.ttf': { read: async () => allowedBytes },
        'Data/LockedLicenseFont.otf': { read: async () => restrictedBytes },
        'Data/photo.png': { data: new Uint8Array([1, 2, 3]) }
      },
      document,
      controller.signal,
      true
    );

    await expect(embedded.load()).resolves.toBe(true);
    expect(added).toEqual([
      { family: 'Custom Keynote Sans', descriptors: { weight: '700', style: 'italic' } }
    ]);
    expect(embedded.rejected).toEqual(['Data/LockedLicenseFont.otf']);
    expect(allowedBytes.every((b) => b === 0)).toBe(true);
    expect(restrictedBytes.every((b) => b === 0)).toBe(true);

    const updated = embedded.diagnostics([
      { fontFamily: 'Custom Keynote Sans', status: 'missing' },
      { fontFamily: 'Locked License Font', status: 'missing' }
    ]);
    expect(updated).toEqual([
      { fontFamily: 'Custom Keynote Sans', status: 'available', source: 'embedded' },
      { fontFamily: 'Locked License Font', status: 'missing' }
    ]);
  });
});
