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

export function createPdfJpeg2000Fixture() {
  // An 8 by 8 RGB tile encoded by macOS sips with format jp2 and best quality.
  const codestream = 'ff4fff51002f000000000008000000080000000000000000000000080000000800000000000000000003070101070101070101'
    + 'ff52000c00000001010504040001ff5c00132050585860585860585860585858505058ff64001100014b616b6164752d76352e322e31'
    + 'ff90000a00000000002b0001ff93c3ea0107cfc0080481c3ea02087f808080808080808080808080808080ffd9>';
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

export function samplePdfJbig2Canvas(canvas) {
  const context = canvas.getContext('2d');
  return [[4, 12], [16, 12], [4, 32], [16, 32]].map(([x, y]) =>
    context.getImageData(Math.floor(canvas.width * x / 64), Math.floor(canvas.height * y / 64), 1, 1).data[0]);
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

export function createPdfImagePageFixture(imagePages = [4]) {
  const image = 'FF0000'.repeat(4) + '>';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '',
    `<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8
    /Filter /ASCIIHexDecode /Length ${image.length} >>\nstream\n${image}\nendstream`];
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
