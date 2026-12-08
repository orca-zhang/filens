// Deterministic, uncompressed PDF with varying page sizes, vector art and searchable text.
export function createPdfFixture(pageCount = 100, mixedSizes = false, rotation = 0, textCommands, pagesPerGroup = 0, artItems = 60, userUnit = 1) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const groups = [];
  if (pagesPerGroup) for (let index = 0; index < pageCount; index += pagesPerGroup) {
    groups.push(objects.push(''));
  }
  const pages = [];
  for (let index = 0; index < pageCount; index++) {
    const width = mixedSizes && index % 3 === 1 ? 800 : 600;
    const height = mixedSizes && index % 3 === 1 ? 600 : mixedSizes && index % 3 === 2 ? 1000 : 800;
    const pageId = objects.length + 1;
    pages.push(`${pageId} 0 R`);
    const art = Array.from({ length: artItems }, (_, item) => {
      const x = 40 + (item % 6) * 80, y = 90 + Math.floor(item / 6) * 36;
      return `${(item % 7) / 7} 0.4 0.7 rg ${x} ${y} 62 22 re f`;
    }).join('\n');
    const textArt = textCommands ? textCommands(index, height) : `1 1 1 rg BT /F1 24 Tf 40 ${height - 60} Td (Document page ${index + 1}) Tj ET\n`;
    const stream = `0.08 0.18 0.3 rg 0 0 ${width} ${height} re f\n${art}\n${textArt}`;
    const parent = pagesPerGroup ? groups[Math.floor(index / pagesPerGroup)] : 2;
    const units = userUnit === 1 ? '' : ` /UserUnit ${userUnit}`;
    objects.push(`<< /Type /Page /Parent ${parent} 0 R /MediaBox [0 0 ${width} ${height}] /Rotate ${rotation}${units} /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId + 1} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  }
  for (const [index, id] of groups.entries()) {
    const kids = pages.slice(index * pagesPerGroup, (index + 1) * pagesPerGroup);
    objects[id - 1] = `<< /Type /Pages /Parent 2 0 R /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
  }
  const rootKids = groups.length ? groups.map(id => `${id} 0 R`) : pages;
  objects[1] = `<< /Type /Pages /Count ${pageCount} /Kids [${rootKids.join(' ')}] >>`;
  return encodePdfObjects(objects, userUnit === 1 ? '1.4' : '1.7');
}

export function encodePdfObjects(objects, version = '1.7') {
  let text = `%PDF-${version}\n`, offsets = [0];
  for (let index = 0; index < objects.length; index++) {
    offsets.push(text.length);
    text += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  text += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(text);
}

export function createPdfCMapFixture() {
  const latin = 'BT /F1 24 Tf 24 140 Td (Latin page) Tj ET\n';
  // GBK bytes for 中文. The font uses its predefined encoding and CID collection.
  const chinese = 'BT /F1 24 Tf 24 140 Td <D6D0CEC4> Tj ET\n';
  return encodePdfObjects([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Resources << /Font << /F1 6 0 R >> >> /Contents 8 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /GBKp-EUC-H /DescendantFonts [9 0 R] >>',
    `<< /Length ${latin.length} >>\nstream\n${latin}endstream`,
    `<< /Length ${chinese.length} >>\nstream\n${chinese}endstream`,
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /DW 1000 /FontDescriptor 10 0 R'
      + ' /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> >>',
    '<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0'
      + ' /Ascent 880 /Descent -120 /CapHeight 880 /StemV 80 >>'
  ]);
}

export function createPdfStandardSymbolFixture() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '',
    ...['Helvetica', 'Symbol', 'ZapfDingbats'].map(name => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} >>`)];
  const pages = [];
  const commands = ['(Standard fonts)', '<616257>', '<333437>'];
  for (let index = 0; index < 9; index++) {
    const font = index === 4 ? 1 : index === 8 ? 2 : 0;
    const content = `BT /F 72 Tf 40 600 Td ${commands[font]} Tj ET\n`;
    const id = objects.length + 1;
    pages.push(`${id} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 700 700] /Resources << /Font << /F ${font + 3} 0 R >> >> /Contents ${id + 1} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}endstream`);
  }
  objects[1] = `<< /Type /Pages /Kids [${pages.join(' ')}] /Count ${pages.length} >>`;
  return encodePdfObjects(objects);
}

export function createPdfMeshShadingFixture(rows = 1024) {
  const mesh = new Uint8Array(rows * 14);
  const coordinates = new DataView(mesh.buffer);
  for (let row = 0; row < rows; row++) {
    const start = row * 14, y = Math.round(row * 65535 / (rows - 1));
    coordinates.setUint16(start + 2, y);
    mesh.set([240, 0, 20], start + 4);
    coordinates.setUint16(start + 7, 65535);
    coordinates.setUint16(start + 9, y);
    mesh.set([25, 0, 240], start + 11);
  }
  const contents = 'q /Shade sh Q\n';
  const text = 'BT /F 256 Tf (A) Tj ET\n';
  const stream = (data, dict = '') => `<< /Length ${data.length} ${dict} >>\nstream\n${data}endstream`;
  const page = (resources, content) => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 256 256]'
    + ` /Resources ${resources} /Contents ${content} 0 R >>`;
  const shade = '<< /Shading << /Shade 8 0 R >> >>';
  const fonts = '<< /Font << /F 9 0 R >> >>';
  const hex = Array.from(mesh, byte => byte.toString(16).padStart(2, '0')).join('') + '>\n';
  return encodePdfObjects([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] >>',
    page(shade, 6), page(fonts, 7), page(fonts, 7),
    stream(contents),
    stream(text),
    stream(hex, '/ShadingType 5 /ColorSpace /DeviceRGB /BitsPerCoordinate 16 /BitsPerComponent 8'
      + ' /VerticesPerRow 2 /Decode [0 256 0 256 0 1 0 1 0 1] /Filter /ASCIIHexDecode'),
    '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 256 256] /FontMatrix [.00390625 0 0 .00390625 0 0]'
      + ' /CharProcs << /A 10 0 R >> /Encoding << /Type /Encoding /Differences [65 /A] >>'
      + ` /FirstChar 65 /LastChar 65 /Widths [256] /Resources ${shade} >>`,
    stream('256 0 d0\n' + contents)
  ]);
}

// An 8 by 8 RGB tile encoded by macOS sips as jp2 with best quality.
export const pdfJpeg2000Tile = 'ff4fff51002f000000000008000000080000000000000000000000080000000800000000000000000003070101070101070101'
    + 'ff52000c00000001010504040001ff5c00132050585860585860585860585858505058ff64001100014b616b6164752d76352e322e31'
    + 'ff90000a00000000002b0001ff93c3ea0107cfc0080481c3ea02087f808080808080808080808080808080ffd9';

export function createPdfJpeg2000Fixture() {
  const codestream = pdfJpeg2000Tile + '>';
  const content = 'q 120 0 0 120 40 40 cm /Tile Do Q\n';
  return encodePdfObjects([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /Tile 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    `<< /Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceRGB /BitsPerComponent 8` +
      ` /Filter [/ASCIIHexDecode /JPXDecode] /Length ${codestream.length} >>\nstream\n${codestream}\nendstream`
  ]);
}

export function createPdfJbig2Fixture() {
  // Page information, then two 64 × 64 MMR regions with OR and XNOR composition.
  const codestream = '000000003000010000001300000040000000400000004800000048400000'
    + '000000012700010000003a00000040000000400000000000000000000126a29a81b3'
    + 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffc0040040'
    + '000000022700010000002e00000040000000400000000000000000030126a0786'
    + 'ffffffffffff9d9a86ffffc9a81e1bfffffffffffe0020020>';
  const content = 'q 64 0 0 64 0 0 cm /Tile Do Q\n';
  return encodePdfObjects([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 64 64] /Resources << /XObject << /Tile 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    `<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 1` +
      ` /Filter [/ASCIIHexDecode /JBIG2Decode] /Length ${codestream.length} >>\nstream\n${codestream}\nendstream`
  ]);
}

// Pillow progressive grayscale JPEG with levels 45 and 183 and an EXIF description.
export const pdfDctJpeg = 'ffd8ffe000104a46494600010100000100010000ffe100364578696600004d4d002a000000080001010e'
  + '0002000000140000001a0000000046694c656e73204a504547206669787475726500ffdb004300010101'
  + '010101010101010101010202030202020202040303020305040505050404040506070605050706040406'
  + '09060708080808080506090a09080a07080808ffc2000b080010001001011100ffc40015000101000000'
  + '00000000000000000000000a09ffda00080101000000019668a0eba28fffc40014100100000000000000'
  + '000000000000000020ffda00080101000105021fffc40014100100000000000000000000000000000020'
  + 'ffda0008010100063f021fffc40014100100000000000000000000000000000020ffda0008010100013f'
  + '211fffda00080101000000100fffc40014100100000000000000000000000000000020ffda0008010100'
  + '013f101fffd9';

export function createPdfDctFixture() {
  const content = 'q 160 0 0 160 0 0 cm /Tile Do Q\n';
  return encodePdfObjects([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 160 160] /Resources << /XObject << /Tile 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    `<< /Type /XObject /Subtype /Image /Width 16 /Height 16 /ColorSpace /DeviceGray /BitsPerComponent 8`
      + ` /Filter [/ASCIIHexDecode /DCTDecode] /Length ${pdfDctJpeg.length + 1} >>\nstream\n${pdfDctJpeg}>\nendstream`
  ]);
}

export function samplePdfJbig2Canvas(canvas) {
  const context = canvas.getContext('2d');
  return [[4, 12], [16, 12], [4, 32], [16, 32]].map(([x, y]) =>
    context.getImageData(Math.floor(canvas.width * x / 64), Math.floor(canvas.height * y / 64), 1, 1).data[0]);
}

export function createPdfIccFixture() {
  // Linear-sRGB matrix and identity curves generated with Little CMS.
  const profileHex = '000002606c636d73021000006d6e74725247422058595a2007ea00010001000000000000616373704150504c'
    + '0000000000000000000000000000000000000000000000000000f6d6000100000000d32d6c636d7300000000'
    + '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000b'
    + '646573630000010800000084637072740000018c0000002177747074000001b00000001463686164000001c4'
    + '0000002c7258595a000001f0000000146258595a00000204000000146758595a000002180000001472545243'
    + '0000022c0000000e675452430000022c0000000e625452430000022c0000000e6368726d0000023c00000024'
    + '64657363000000000000000d524742206275696c742d696e00000000000000000d0052004700420020006200'
    + '750069006c0074002d0069006e00000000000000000000000000000000000000000000000000000000000000'
    + '0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000'
    + '74657874000000004e6f20636f707972696768742c2075736520667265656c790000000058595a2000000000'
    + '0000f6d6000100000000d32d736633320000000000010c42000005defffff325000007930000fd90fffffba1'
    + 'fffffda2000003dc0000c06e58595a200000000000006fa0000038f50000039058595a20000000000000249f'
    + '00000f840000b6c358595a2000000000000062970000b787000018d963757276000000000000000101000000'
    + '6368726d00000000000300000000a3d70000547b00004ccd0000999a0000266600000f5c>';
  const profile = '[/ICCBased 7 0 R]';
  const color = '0.25098039 0.0627451 0.50196078';
  const stream = (data, dict = '') => `<< /Length ${data.length} ${dict} >>\nstream\n${data}\nendstream`;
  return encodePdfObjects([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 192 64] /Contents 4 0 R ' +
      '/Resources << /XObject << /Tile 5 0 R >> /ColorSpace << /ICC 6 0 R >> /Shading << /Shade 8 0 R >> >> >>',
    stream(`q 64 0 0 64 0 0 cm /Tile Do Q q /ICC cs ${color} sc 64 0 64 64 re f Q q 128 0 64 64 re W n /Shade sh Q`),
    stream('401080>', `/Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace ${profile} /Filter /ASCIIHexDecode`),
    profile,
    stream(profileHex, '/N 3 /Alternate /DeviceRGB /Filter /ASCIIHexDecode'),
    '<< /ShadingType 2 /ColorSpace 6 0 R /Coords [128 0 192 0] /Extend [true true] ' +
      `/Function << /FunctionType 2 /Domain [0 1] /C0 [${color}] /C1 [${color}] /N 1 >> >>`
  ]);
}

export function samplePdfIccCanvas(canvas) {
  const context = canvas.getContext('2d');
  return [1, 3, 5].map(x => {
    const rgb = context.getImageData(Math.floor(canvas.width * x / 6), canvas.height >> 1, 1, 1).data.subarray(0, 3);
    return Math.max(...rgb.map((value, index) => Math.abs(value - [137, 71, 188][index])));
  });
}

export function createWrappedPdfSearchFixture() {
  const pages = 150;
  const bytes = createPdfFixture(pages, false, 0, (index, height) =>
    `1 1 1 rg BT /F1 18 Tf 40 ${height - 60} Td ` + (index === pages - 1
      ? '(non-) Tj 0 -25 Td (negative) Tj 0 -25 Td (cross-) Tj 0 -25 Td (platform) Tj ET\n'
      : `(${index === 0 ? 'nonnegative' : 'non-negative'}) Tj ET\n`));
  return { bytes, pages };
}

export function createPdfSoftMaskFixture(rotation = 0) {
  const stream = (body, entries = '') => `<< ${entries} /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const group = (bbox, body, space = 'DeviceGray') => stream(body,
    `/Type /XObject /Subtype /Form /BBox [${bbox}] /Group << /S /Transparency /I true /CS /${space} >> /Resources << /ExtGState << /Quarter << /ca 0.25 >> >> >>`);
  const invert = '/TR << /FunctionType 2 /Domain [0 1] /C0 [1] /C1 [0] /N 1 >>';
  return encodePdfObjects([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Rotate ${rotation} /Resources << /ExtGState 5 0 R >> /Contents 4 0 R >>`,
    stream('1 0 0 rg\nq /Lum gs 30 430 250 330 re f Q\nq /MappedAlpha gs 315 430 250 330 re f Q\n'
      + 'q /Backdrop gs 20 40 270 330 re f Q\nq /Alpha gs 315 40 250 330 re f Q'),
    '<< /Lum << /SMask << /S /Luminosity /G 6 0 R >> >>'
      + ` /MappedAlpha << /SMask << /S /Alpha /G 7 0 R ${invert} >> >>`
      + ` /Backdrop << /SMask << /S /Luminosity /G 8 0 R /BC [0.25] ${invert} >> >>`
      + ' /Alpha << /SMask << /S /Alpha /G 9 0 R >> >> >>',
    group('30 430 280 760', '0.5 g 30 430 125 330 re f\n0 1 0 rg 155 430 125 330 re f', 'DeviceRGB'),
    group('315 430 565 760', '/Quarter gs 0 g 315 430 250 330 re f'),
    group('30 40 280 370', '0 g 30 40 125 330 re f'),
    group('315 40 565 370', '/Quarter gs 0 g 315 40 250 330 re f')
  ]);
}

export function createDensePdfSearchFixture() {
  return createPdfFixture(12, false, 0, (index, height) => {
    if (index) return `1 1 1 rg BT /F1 12 Tf 40 ${height - 50} Td (Unrelated page ${index + 1}) Tj ET\n`;
    const hits = 'X '.repeat(100);
    return '1 1 1 rg\n' + Array.from({ length: 101 }, (_, line) =>
      `BT /F1 5 Tf 40 ${height - 55 - line * 7} Td (${hits}) Tj ET\n`).join('');
  }, 0, 0);
}

export function createDensePdfSelectionFixture() {
  return createPdfFixture(3, false, 0, (index, height) => {
    if (index !== 1) return `BT /F1 12 Tf 40 ${height - 50} Td (Document page ${index + 1}) Tj ET\n`;
    return '1 1 1 rg BT /F1 8 Tf 20 700 Td (PREFIX ANCHOR) Tj\n'
      + '0 -15 Td (x) Tj\n0 15 Td (x) Tj\n'.repeat(90_000)
      + '0 -15 Td (TAIL ANCHOR) Tj ET\n';
  }, 0, 0);
}

export function createLongPdfSearchFixture(wrapped = false) {
  const unicode = wrapped === 'unicode';
  const label = unicode ? 'Œuvre' : 'Entry';
  const word = unicode ? 'cœur' : 'paragraph';
  const lines = Array.from({ length: 384 }, (_, line) =>
    `${label} [${line + 1}] copies a long ${word} with literal brackets and punctuation for the search check.`);
  const phrase = lines.join(' ');
  if (wrapped) {
    const [before, after] = lines[191].split(word);
    const split = unicode ? 2 : 4;
    lines.splice(191, 1, before + word.slice(0, split) + '-', word.slice(split) + after);
  }
  const pages = 18;
  const bytes = createPdfFixture(pages, false, 0, (index, height) => {
    if (index !== pages - 1) return `BT /F1 12 Tf 40 ${height - 50} Td (Unrelated page ${index + 1}) Tj ET\n`;
    return lines.map((line, index) => `BT /F1 7 Tf 40 ${height - 55 - index % 40 * 15} Td (${line.replaceAll('Œ', '\\352').replaceAll('œ', '\\372')}) Tj ET\n`).join('');
  });
  return { bytes, pages, lines, phrase, label };
}

export function createOversizedPdfSearchRunFixture() {
  const pages = 4, runUnits = 180_002, phrase = 'a'.repeat(1023) + 'b';
  const letters = ('(' + 'A'.repeat(30_000) + ')').repeat(6);
  const bytes = createPdfFixture(pages, false, 0, (index, height) => {
    if (index !== pages - 1) return `BT /F1 12 Tf 40 ${height - 50} Td (Opening page ${index + 1}) Tj ET\n`;
    return 'BT /F1 12 Tf 40 750 Td (A-) Tj 0 -18 Td 0.03 Tz [' + letters + '(B)] TJ ET\n'
      + 'BT /F1 12 Tf 100 Tz 40 700 Td (Tail anchor) Tj ET\n';
  }, 0, 0);
  return { bytes, pages, runUnits, phrase };
}

export function createPdfImagePageFixture(imagePages = [4], raw = false) {
  const image = raw ? 'x@!'.repeat(4) : 'FF0000'.repeat(4) + '>';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '',
    `<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8
    ${raw ? '' : '/Filter /ASCIIHexDecode '}/Length ${image.length} >>\nstream\n${image}\nendstream`];
  const pages = [];
  for (let index = 0; index < 12; index++) {
    const id = objects.length + 1;
    const content = imagePages.includes(index) ? 'q 240 0 0 240 180 440 cm /Image Do Q\n' : '0.1 0.2 0.3 rg 0 0 600 800 re f\n';
    pages.push(`${id} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /XObject << /Image 3 0 R >> >>
      /Contents ${id + 1} 0 R >>`, `<< /Length ${content.length} >>\nstream\n${content}endstream`);
  }
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.join(' ')}] >>`;
  return encodePdfObjects(objects);
}
