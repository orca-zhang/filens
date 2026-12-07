import { createServer } from 'node:http';
import { deflateSync } from 'node:zlib';
import { createPdfFixture, encodePdfObjects } from './document.mjs';

export function createPdfResourcePrefetchFixture(broken = true) {
  const stream = body => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  const resources = `/Resources << /Font << /F1 9 0 R /Unused 7 ${broken ? 1 : 0} R >> >>`;
  const page = content => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 500] ${resources} /Contents ${content} 0 R >>`;
  const marker = 'Unreferenced payload inside the PDF';
  const bytes = Buffer.from(encodePdfObjects([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 5 0 R] >>',
    page(4),
    stream('0.8 0.12 0.18 rg 0 0 500 500 re f\n1 1 1 rg BT /F1 24 Tf 40 380 Td (Healthy first page) Tj ET'),
    page(6),
    stream('0.12 0.18 0.8 rg 0 0 500 500 re f\n1 1 1 rg BT /F1 24 Tf 40 380 Td (Healthy last page) Tj ET'),
    font,
    stream('x'.repeat(12 * 1024 * 1024) + marker + 'x'.repeat(12 * 1024 * 1024)),
    font,
    stream('z'.repeat(128 * 1024))
  ]));
  return { bytes, unusedOffset: bytes.indexOf(marker), fontOffset: bytes.indexOf('9 0 obj\n') };
}

export function createPdfObjectStreamRangeFixture(compressed = false, payloadMiB = 2, pages = 12, rangedFlate = false) {
  const firstPageId = 4 + pages, objectStream = firstPageId + pages, xrefId = objectStream + 1;
  const marker = 'Held body of page six';
  let halfPayload = `(${'x'.repeat(8192)})`.repeat(payloadMiB * 64);
  if (rangedFlate) {
    const bytes = Buffer.alloc(payloadMiB * 256 * 1024);
    let seed = 1299721;
    for (let index = 0; index < bytes.length; index++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      bytes[index] = seed;
    }
    halfPayload = `<${bytes.toString('hex')}>`;
  }
  const parts = [Buffer.from('%PDF-1.7\n')], offsets = new Map();
  let size = parts[0].length;
  function writeObject(id, body) {
    offsets.set(id, size);
    for (const part of [Buffer.from(`${id} 0 obj\n`), Buffer.from(body), Buffer.from('\nendobj\n')]) {
      parts.push(part);
      size += part.length;
    }
  }
  const stream = (body, metadata = '') => Buffer.concat([
    Buffer.from(`<< /Length ${body.length} ${metadata} >>\nstream\n`), Buffer.from(body), Buffer.from('\nendstream')
  ]);
  const kids = Array.from({ length: pages }, (_, i) => `${firstPageId + i} 0 R`).join(' ');
  writeObject(1, '<< /Type /Catalog /Pages 2 0 R >>');
  writeObject(2, `<< /Type /Pages /Count ${pages} /Kids [${kids}] /Resources << /Font << /F1 3 0 R >> >> >>`);
  writeObject(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let header = '', data = '';
  const packedPages = rangedFlate ? 6 : pages;
  const deferred = [];
  for (let page = 0; page < pages; page++) {
    writeObject(4 + page, stream(`BT /F1 24 Tf 40 500 Td (Object stream page ${page + 1}) Tj ET`));
    const privateText = page === 5 ? `/PrivateData [${halfPayload}(${marker})${halfPayload}]` : '';
    const dict = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 600] /Contents ${4 + page} 0 R ${privateText} >>\n`;
    if (page < packedPages) {
      header += `${firstPageId + page} ${data.length} `;
      data += dict;
    } else deferred.push([firstPageId + page, dict]);
  }
  const body = Buffer.from(header + data);
  const encoded = compressed ? deflateSync(body) : body;
  writeObject(objectStream, stream(encoded,
    `/Type /ObjStm /N ${packedPages} /First ${header.length}${compressed ? ' /Filter /FlateDecode' : ''}`));
  for (const [id, dict] of deferred) writeObject(id, dict);

  const xrefOffset = size, table = Buffer.alloc((xrefId + 1) * 7);
  table.writeUInt16BE(65535, 5);
  for (let id = 1; id <= xrefId; id++) {
    const entry = id * 7, packed = id >= firstPageId && id < firstPageId + packedPages;
    table[entry] = packed ? 2 : 1;
    table.writeUInt32BE(packed ? objectStream : id === xrefId ? xrefOffset : offsets.get(id), entry + 1);
    if (packed) table.writeUInt16BE(id - firstPageId, entry + 5);
  }
  writeObject(xrefId, stream(table, `/Type /XRef /W [1 4 2] /Size ${xrefId + 1} /Root 1 0 R`));
  parts.push(Buffer.from(`startxref\n${xrefOffset}\n%%EOF\n`));
  const bytes = Buffer.concat(parts);
  return { bytes, offset: rangedFlate ? offsets.get(objectStream) + (encoded.length >>> 1) : bytes.indexOf(marker) };
}

export function createPdfSearchImageRangeFixture() {
  const stream = (body, entries = '') => `<< ${entries} /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const pixels = 'FF0000'.repeat(4), margin = ' '.repeat(9 * 1024 * 1024);
  const image = stream(margin + pixels + margin + '>',
    '/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode');
  const label = 'Nested form text', formMarker = 'form content midpoint', padding = '% Form padding\n'.repeat(10_000);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    image,
    stream('q 180 0 0 180 60 250 cm /Photo Do Q /Inner Do',
      '/Type /XObject /Subtype /Form /BBox [0 0 500 700] /Resources 7 0 R'),
    stream(`${padding}% ${formMarker}\n${padding}BT /F1 24 Tf 40 570 Td (${label}) Tj ET`,
      '/Type /XObject /Subtype /Form /BBox [0 0 500 700]'),
    '<< /Font << /F1 3 0 R >> /XObject 8 0 R >>',
    '<< /Photo 4 0 R /Inner 6 0 R >>'
  ];
  const kids = [];
  for (let index = 1; index <= 12; index++) {
    const id = objects.length + 1;
    kids.push(`${id} 0 R`);
    const xobjects = index === 12 ? '/XObject << /Outer 5 0 R >>' : '';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Resources << /Font << /F1 3 0 R >> ${xobjects} >> /Contents ${id + 1} 0 R >>`,
      stream(index === 12 ? '/Outer Do' : `BT /F1 24 Tf 40 570 Td (Page ${index}) Tj ET`));
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, imageOffset: bytes.indexOf(pixels), formOffset: bytes.indexOf(formMarker), label };
}

export function createPdfSharedImageRangeFixture(annotations = false) {
  const stream = (body, entries = '') => `<< ${entries} /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const image = (width, height, rgb) => stream(String.fromCharCode(...rgb).repeat(width * height),
    `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8`);
  const label = 'Shared image on last page';
  const photo = image(1024, 1024, [120, 35, 20]);
  const unused = image(512, 512, [20, 35, 120]);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    photo, unused,
    '<< /Photo 4 0 R /Unused 5 0 R >>',
    stream(' '.repeat(128 * 1024))
  ];
  const annotationIds = annotations ? [false, true].map(last => {
    const id = objects.length + 1;
    objects.push(`<< /Type /Annot /Subtype /Square /Rect [60 250 240 430] /F 4 /AP << /N ${id + 1} 0 R >> >>`,
      stream(last ? '180 0 0 180 0 0 cm /Photo Do' : '0 1 0 rg 0 0 180 180 re f',
        '/Type /XObject /Subtype /Form /BBox [0 0 180 180] /Resources << /XObject 6 0 R >>'));
    return id;
  }) : [];
  const kids = [];
  for (let page = 1; page <= 12; page++) {
    const id = objects.length + 1;
    const last = page === 12;
    kids.push(`${id} 0 R`);
    const annotation = annotations && (page === 1 || last) ? ` /Annots [${annotationIds[Number(last)]} 0 R]` : '';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Contents ${id + 1} 0 R${annotation} >>`,
      stream((last && !annotations ? 'q 180 0 0 180 60 250 cm /Photo Do Q\n' : '')
        + `BT /F1 24 Tf 40 570 Td (${last ? label : `Page ${page}`}) Tj ET`));
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] /Resources << /Font << /F1 3 0 R >>${annotations ? '' : ' /XObject 6 0 R'} >> >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, label, imageOffset: bytes.indexOf('4 0 obj\n') + (photo.length >> 1),
    unusedOffset: bytes.indexOf('5 0 obj\n') + (unused.length >> 1) };
}

export function createPdfSharedPropertiesRangeFixture(nestedForm = false, extraGroups = 0, formMembership = false,
  { nestedProgram, layeredPage = 12 } = {}) {
  const stream = (body, entries = '') => `<< ${entries} /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /OCG /Name (Visible layer) >>', '<< /Type /OCG /Name (Hidden layer) >>'];
  const add = value => objects.push(value);
  const pad = () => add(' '.repeat(2 * 64 * 1024) + 'null');
  const groupNames = Array.from({ length: extraGroups }, (_, index) => `Independent optional layer ${index + 1}`);
  const groupRefs = groupNames.map(name => {
    pad();
    return `${add(`<< /Type /OCG /Name (${name}) >>`)} 0 R`;
  });
  const label = layeredPage === 12 ? 'Optional content on last page' : `Optional content on page ${layeredPage}`;
  const target = 'Dormant optional-content membership';
  const unused = 'Unused marked-content property payload';
  pad();
  const membership = add(`<< % ${target}\n/Type /OCMD /VE [/And 4 0 R [/Not 5 0 R]] >>`);
  pad();
  const payload = add(stream(' '.repeat(2 * 1024 * 1024) + unused + ' '.repeat(2 * 1024 * 1024)));
  pad();
  const unusedProperty = add(`<< /Type /OCMD /OCGs [4 0 R] /Private ${payload} 0 R >>`);
  const properties = add(`<< /Paint ${membership} 0 R /Hidden 5 0 R /Unused ${unusedProperty} 0 R >>`);
  const red = '1 0 0 rg 60 250 180 180 re f\n', blue = '0 0 1 rg 270 250 180 180 re f\n';
  const painted = `/OC /Paint BDC\n${red}EMC\n/OC /Hidden BDC\n${blue}EMC\n`;
  const form = '/Type /XObject /Subtype /Form /BBox [0 0 500 700]';
  const inner = nestedForm ? add(formMembership ? stream(red, `${form} /OC ${membership} 0 R`)
    : stream(painted, `${form} /Resources << /Properties ${properties} 0 R >>`)) : 0;
  const hidden = formMembership ? add(stream(blue, `${form} /OC 5 0 R`)) : 0;
  const unusedForm = formMembership ? add(stream(blue, `${form} /OC ${unusedProperty} 0 R`)) : 0;
  const outer = inner ? add(stream(hidden ? '/Inner Do /Hidden Do' : '/Inner Do',
    `${form} /Resources << /XObject << /Inner ${inner} 0 R${hidden ? ` /Hidden ${hidden} 0 R /Unused ${unusedForm} 0 R` : ''} >> >>`)) : 0;
  const propertyResource = `/Properties ${properties} 0 R`;
  let drawLayers = outer ? '/Outer Do\n' : painted;
  let extraResources = outer ? `/XObject << /Outer ${outer} 0 R >>` : propertyResource;
  let extraFont = '', drawPlain = '';
  if (nestedProgram === 'tiling pattern') {
    const tile = add(stream(painted, '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1'
      + ` /BBox [0 0 500 700] /XStep 500 /YStep 700 /Resources << ${propertyResource} >>`));
    extraResources = `/Pattern << /Tile ${tile} 0 R >>`;
    drawLayers = '/Pattern cs /Tile scn 0 0 500 700 re f\n';
  } else if (nestedProgram === 'Type 3 glyph') {
    const layered = add(stream('500 0 d0\n' + painted));
    const plain = add(stream('500 0 d0\n0 0 0 rg 5 5 20 20 re f\n'));
    const font = add('<< /Type /Font /Subtype /Type3 /FontBBox [0 0 500 700] /FontMatrix [.001 0 0 .001 0 0]'
      + ` /FirstChar 65 /LastChar 66 /Widths [500 500] /Encoding << /Differences [65 /A /B] >>`
      + ` /CharProcs << /A ${layered} 0 R /B ${plain} 0 R >> /Resources << ${propertyResource} >> >>`);
    extraFont = ` /F2 ${font} 0 R`;
    extraResources = '';
    drawLayers = 'BT /F2 1000 Tf (A) Tj ET\n';
    drawPlain = 'BT /F2 1000 Tf (B) Tj ET\n';
  }
  const resources = `/Font << /F1 3 0 R${extraFont} >> ${extraResources}`;
  const kids = [];
  for (let page = 1; page <= 12; page++) {
    const id = objects.length + 1, layered = page === layeredPage;
    kids.push(`${id} 0 R`);
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Contents ${id + 1} 0 R >>`);
    add(stream((layered ? drawLayers : drawPlain)
      + `0 0 0 rg BT /F1 24 Tf 40 570 Td (${layered ? label : `Properties page ${page}`}) Tj ET`));
  }
  const groups = ['4 0 R', '5 0 R', ...groupRefs].join(' ');
  objects[0] = `<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [${groups}] /D << /BaseState /ON /OFF [5 0 R] >> >> >>`;
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] /Resources << ${resources} >> >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, label, usedOffset: bytes.indexOf(target), unusedOffset: bytes.indexOf(unused),
    groupOffsets: groupNames.map(name => bytes.indexOf(`(${name})`)) };
}

export function createPdfSharedFormRangeFixture(withMetadata = false) {
  const stream = (body, entries = '') => `<< ${entries} /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const paddedForm = (body, entries = '') => stream('% Form drawing program padding\n'.repeat(45_000) + body,
    `/Type /XObject /Subtype /Form /BBox [0 0 500 700] ${entries}`);
  const label = 'Shared nested form on last page';
  const outer = paddedForm('/Inner Do', '/Resources 8 0 R' + (withMetadata ? ' /Metadata 14 0 R' : ''));
  const inner = paddedForm('q /Multiply gs 1 0 0 rg 60 250 180 180 re f Q\n'
    + `BT /F1 24 Tf 40 570 Td (${label}) Tj ET`, '/Resources 10 0 R'
    + (withMetadata ? ' /LastModified (D:20261202000000Z) /PieceInfo << /FiLens << /LastModified (D:20261202000000Z) /Private 15 0 R >> >>' : ''));
  const unused = paddedForm('0 0 1 rg 0 0 500 700 re f');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    outer, inner, unused, unused,
    '<< /XObject 9 0 R >>', '<< /Inner 5 0 R /Unused 6 0 R >>',
    '<< /Font << /F1 3 0 R >> /ExtGState << /Multiply 11 0 R >> >>', '<< /Type /ExtGState /BM /Multiply >>',
    '<< /Outer 4 0 R /Unused 7 0 R >>', stream(' '.repeat(128 * 1024))
  ];
  if (withMetadata) {
    objects.push(
      stream('<x:xmpmeta xmlns:x="adobe:ns:meta/"><!--' + 'x'.repeat(2 * 1024 * 1024) + '--></x:xmpmeta>',
        '/Type /Metadata /Subtype /XML'),
      stream('x'.repeat(1024 * 1024)),
      stream(' '.repeat(128 * 1024))
    );
  }
  const kids = [];
  for (let page = 1; page <= 12; page++) {
    const id = objects.length + 1, last = page === 12;
    kids.push(`${id} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Contents ${id + 1} 0 R >>`,
      stream(last ? '0.8 g 0 0 500 700 re f /Outer Do' : `BT /F1 24 Tf 40 570 Td (Page ${page}) Tj ET`));
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}]`
    + ' /Resources << /Font << /F1 3 0 R >> /XObject 12 0 R >> >>';
  const bytes = Buffer.from(encodePdfObjects(objects));
  const midpoint = (ref, body) => bytes.indexOf(`${ref} 0 obj\n`) + (body.length >> 1);
  return { bytes, label, outerOffset: midpoint(4, outer), innerOffset: midpoint(5, inner),
    unusedOffsets: [midpoint(6, unused), midpoint(7, unused)],
    metadataOffsets: withMetadata ? [midpoint(14, objects[13]), midpoint(15, objects[14])] : [] };
}

export function createPdfSharedShadingRangeFixture() {
  const stream = (body, entries = '') => `<< ${entries} /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const count = 262_144;
  const samples = (first, last) => stream(first.repeat(count / 2) + last.repeat(count / 2) + '>',
    `/FunctionType 0 /Domain [0 1] /Range [0 1 0 1 0 1] /Size [${count}] /BitsPerSample 8 /Filter /ASCIIHexDecode`);
  const shading = id => `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [60 250 240 250] /Function ${id} 0 R /Extend [true true] >>`;
  const chosen = samples('FF0000', '0000FF'), unused = samples('00FF00', 'FFFFFF');
  const label = 'Shared shading on last page';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    chosen, unused, shading(4), shading(5), '<< /Gradient 6 0 R /Unused 7 0 R >>',
    stream('q 60 250 180 180 re W n /Gradient sh Q', '/Type /XObject /Subtype /Form /BBox [0 0 500 700] /Resources 10 0 R'),
    '<< /Shading 8 0 R >>', stream(' '.repeat(128 * 1024))
  ];
  const kids = [];
  for (let page = 1; page <= 12; page++) {
    const id = objects.length + 1, last = page === 12;
    kids.push(`${id} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Contents ${id + 1} 0 R >>`,
      stream((last ? '/Mark Do q 60 450 180 50 re W n /Gradient sh Q\n' : '')
        + `BT /F1 24 Tf 40 570 Td (${last ? label : `Page ${page}`}) Tj ET`));
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}]`
    + ' /Resources << /Font << /F1 3 0 R >> /XObject << /Mark 9 0 R >> /Shading 8 0 R >> >>';
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, label, shadingOffset: bytes.indexOf('4 0 obj\n') + (chosen.length >> 1),
    unusedOffset: bytes.indexOf('5 0 obj\n') + (unused.length >> 1) };
}

export function createPdfSharedPatternRangeFixture(tileImage = false) {
  const stream = (body, entries = '') => `<< ${entries} /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const count = 262_144;
  const samples = (first, last) => stream(first.repeat(count / 2) + last.repeat(count / 2) + '>',
    `/FunctionType 0 /Domain [0 1] /Range [0 1 0 1 0 1] /Size [${count}] /BitsPerSample 8 /Filter /ASCIIHexDecode`);
  const shading = id => `<< /Type /Pattern /PatternType 2 /Shading << /ShadingType 2 /ColorSpace /DeviceRGB`
    + ` /Coords [60 250 240 250] /Function ${id} 0 R /Extend [true true] >> >>`;
  const chosen = samples('FF0000', '0000FF'), unused = samples('00FF00', 'FFFFFF');
  const tiling = stream('% Tiling program padding\n'.repeat(60_000)
    + (tileImage ? '10 0 0 10 0 0 cm /Dot Do' : '0 1 0 rg 0 0 10 10 re f'),
    '/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources '
    + (tileImage ? '15 0 R' : '<< >>'));
  const label = 'Shared patterns on last page';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    chosen, shading(4), tiling, unused, shading(7), '<< /Gradient 5 0 R /Tile 6 0 R /Unused 8 0 R >>',
    stream('q /Pattern cs /Gradient scn 60 250 180 180 re f Q', '/Type /XObject /Subtype /Form /BBox [0 0 500 700] /Resources 11 0 R'),
    '<< /Pattern 9 0 R >>', stream(' '.repeat(128 * 1024))
  ];
  let tileImageOffset, tileUnusedOffset;
  if (tileImage) {
    const usedImage = stream(' '.repeat(1024 * 1024) + '00FF00'.repeat(4) + '>',
      '/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode');
    const unusedImage = stream('\0'.repeat(2048 * 2048 * 3),
      '/Type /XObject /Subtype /Image /Width 2048 /Height 2048 /ColorSpace /DeviceRGB /BitsPerComponent 8');
    objects.push(usedImage, unusedImage, '<< /XObject 16 0 R >>', '<< /Dot 13 0 R /Unused 14 0 R >>');
  }
  const kids = [];
  for (let page = 1; page <= 12; page++) {
    const id = objects.length + 1, last = page === 12;
    kids.push(`${id} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Contents ${id + 1} 0 R >>`,
      stream((last ? '/Mark Do q /Pattern CS /Tile SCN 28 w 60 480 m 240 480 l S Q\n'
        + 'q /Pattern cs /Tile scn 60 175 180 50 re f Q\n' : '')
        + `BT /F1 24 Tf 40 570 Td (${last ? label : `Page ${page}`}) Tj ET`));
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}]`
    + ' /Resources << /Font << /F1 3 0 R >> /XObject << /Mark 10 0 R >> /Pattern 9 0 R >> >>';
  const bytes = Buffer.from(encodePdfObjects(objects));
  if (tileImage) {
    tileImageOffset = bytes.indexOf('13 0 obj\n') + (objects[12].length >> 1);
    tileUnusedOffset = bytes.indexOf('14 0 obj\n') + (objects[13].length >> 1);
  }
  return { bytes, label, shadingOffset: bytes.indexOf('4 0 obj\n') + (chosen.length >> 1),
    tilingOffset: bytes.indexOf('6 0 obj\n') + (tiling.length >> 1), unusedOffset: bytes.indexOf('7 0 obj\n') + (unused.length >> 1),
    tileImageOffset, tileUnusedOffset };
}

export function createPdfSearchGStateRangeFixture(shared = false) {
  const stream = (body, entries = '') => `<< ${entries} /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const maskMarker = 'soft mask midpoint', stateMarker = 'used text graphics state';
  const padding = '% Soft mask content padding\n'.repeat(80_000);
  const label = 'Masked Ω';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream(`${padding}% ${maskMarker}\n${padding}0.5 g 0 0 500 700 re f`,
      '/Type /XObject /Subtype /Form /BBox [0 0 500 700] /Group << /S /Transparency /CS /DeviceGray >>'),
    stream(' '.repeat(128 * 1024)),
    `<< /Type /ExtGState /Font [7 0 R 24] /SMask << /S /Luminosity /G 4 0 R >>${shared ? ' /BM 11 0 R' : ''} >> % ${stateMarker}`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 8 0 R >>',
    stream('begincmap\n/CMapName /GraphicsState def\n/CMapType 2 def\n'
      + '1 begincodespacerange\n<00> <ff>\nendcodespacerange\n2 beginbfrange\n<20> <50> <0020>\n<52> <7e> <0052>\nendbfrange\n'
      + '1 beginbfchar\n<51> <03a9>\nendbfchar\nendcmap'),
    stream(' '.repeat(128 * 1024)),
    '<< /Masked 6 0 R >>', ...(shared ? ['/Multiply'] : [])
  ];
  const kids = [];
  for (let index = 1; index <= 12; index++) {
    const id = objects.length + 1;
    const state = shared || index === 12 ? '/ExtGState 10 0 R' : '';
    kids.push(`${id} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Resources << /Font << /F1 3 0 R >> ${state} >> /Contents ${id + 1} 0 R >>`,
      stream(index === 12 ? (shared ? '0.8 g 0 0 500 700 re f\n' : '')
        + 'q /Masked gs 1 0 0 rg 60 250 180 180 re f Q\nBT /Masked gs 40 570 Td (Masked Q) Tj ET'
        : `BT /F1 24 Tf 40 570 Td (Page ${index}) Tj ET`));
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, maskOffset: bytes.indexOf(maskMarker), stateOffset: bytes.indexOf(stateMarker), label };
}

/** @param {'direct' | 'indirect'} [formFonts] */
export function createPdfSharedFontRangeFixture(formFonts) {
  const marker = 'later font CMap payload';
  const padding = '% Source font mapping padding\n'.repeat(300_000);
  const mapping = 'begincmap\n/CMapName /Later def\n/CMapType 2 def\n'
    + '1 begincodespacerange\n<00> <ff>\nendcodespacerange\n2 beginbfrange\n<20> <50> <0020>\n<52> <7e> <0052>\nendbfrange\n'
    + '1 beginbfchar\n<51> <03a9>\nendbfchar\nendcmap\n';
  const cmap = `${padding}% ${marker}\n${padding}${mapping}`;
  const stream = (body, entries = '') => `<< ${entries && entries + ' '}/Length ${body.length} >>\nstream\n${body}\nendstream`;
  const font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '',
    '<< /First 4 0 R /Later 5 0 R >>',
    font + ' >>', font + ' /ToUnicode 6 0 R >>', stream(cmap), stream('z'.repeat(128 * 1024))
  ];
  const paint = index => '0.12 0.24 0.6 rg 0 0 500 700 re f\n1 1 1 rg BT /'
    + (index === 12 ? 'Later 24 Tf 40 570 Td (Galactic Q)' : `First 24 Tf 40 570 Td (Initial font page ${index})`) + ' Tj ET';
  const unusedMarker = 'unused nested form font CMap payload';
  if (formFonts) {
    const form = '/Type /XObject /Subtype /Form /BBox [0 0 500 700]';
    const fonts = '<< /First 4 0 R /Later 5 0 R /Unused 11 0 R >>';
    objects.push(
      stream('/Inner Do', `${form} /Resources << /XObject << /Inner 9 0 R >> >>`),
      stream(paint(12), `${form} /Resources 10 0 R`),
      `<< /Font ${formFonts === 'indirect' ? '12 0 R' : fonts} >>`,
      font + ' /ToUnicode 13 0 R >>',
      fonts,
      stream(`% ${'padding '.repeat(16384)}\n% ${unusedMarker}\n${mapping}`),
      stream(' '.repeat(128 * 1024))
    );
  }
  const kids = [];
  for (let index = 1; index <= 12; index++) {
    const id = objects.length + 1;
    kids.push(`${id} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Contents ${id + 1} 0 R >>`,
      stream(formFonts && index === 12 ? '/Outer Do' : paint(index)));
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] /Resources << /Font 3 0 R`
    + (formFonts ? ' /XObject << /Outer 8 0 R >>' : '') + ' >> >>';
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offset: bytes.indexOf(marker), unusedOffset: bytes.indexOf(unusedMarker) };
}

export function createPdfInheritedGlyphFontRangeFixture() {
  const stream = body => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica';
  const map = marker => stream('% padding\n'.repeat(200_000) + `% ${marker}\n`
    + 'begincmap\n/CMapName /GlyphMap def\n/CMapType 2 def\n1 begincodespacerange\n<00> <ff>\nendcodespacerange\n'
    + '1 beginbfchar\n<4d> <004d>\nendbfchar\nendcmap');
  const used = 'Selected inherited glyph font', unused = 'Unused inherited glyph font';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '', font + ' >>',
    '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 600 700] /FontMatrix [.001 0 0 .001 0 0]'
      + ' /CharProcs << /A 5 0 R >> /Encoding << /Differences [65 /A] >> /FirstChar 65 /LastChar 65 /Widths [600] >>',
    stream('600 0 d0 0 1 0 rg BT /Nested 640 Tf 30 30 Td (M) Tj ET'),
    font + ' /ToUnicode 7 0 R >>', map(used),
    font + ' /ToUnicode 9 0 R >>', map(unused),
    '<< /Regular 3 0 R /Glyph 4 0 R /Nested 6 0 R /Unused 8 0 R >>',
    stream(' '.repeat(2 * 64 * 1024))
  ];
  const kids = [];
  for (let index = 0; index < 12; index++) {
    const id = objects.length + 1;
    kids.push(`${id} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Contents ${id + 1} 0 R >>`,
      stream(index === 5 ? 'BT /Glyph 260 Tf 100 300 Td (A) Tj ET' : `BT /Regular 24 Tf 40 570 Td (Page ${index + 1}) Tj ET`));
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] /Resources << /Font 10 0 R >> >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offset: bytes.indexOf(used) - 128 * 1024, unusedOffset: bytes.indexOf(unused) - 128 * 1024 };
}

export function createPdfSharedColorSpaceRangeFixture(use = 'path') {
  const stream = (body, entries = '') => '<< ' + entries + ' /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream';
  const count = 260_000;
  const tint = rgb => stream(rgb.repeat(count) + '>', '/FunctionType 0 /Domain [0 1] /Range [0 1 0 1 0 1]'
    + ' /Size [' + count + '] /BitsPerSample 8 /Filter /ASCIIHexDecode');
  const label = 'Named color on last page';
  const alias = use.endsWith('-alias');
  const image = (width, height) => 'q 180 0 0 180 60 250 cm BI /W ' + width + ' /H ' + height
    + ' /BPC 8 /CS /Ink /F /AHx ID ' + '80'.repeat(width * height) + '> EI Q';
  const drawing = {
    path: 'q /Ink CS .5 SC 12 w 60 460 m 240 460 l S /Ink cs .5 sc 60 250 180 180 re f Q',
    shading: '/Ramp sh',
    pattern: 'q /Pattern cs /RampPattern scn 60 250 180 180 re f Q',
    inline: image(2, 2),
    'large-inline': image(120, 100)
  }[use.replace(/-alias$/, '')];
  const nested = use !== 'path';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    alias ? '<< /Ink /Selected /Selected 5 0 R /Unused 6 0 R >>' : '<< /Ink 5 0 R /Unused 6 0 R >>',
    '[/Separation /Selected /DeviceRGB 7 0 R]', '[/Separation /Unused /DeviceRGB 8 0 R]',
    tint('FF0000'), tint('0000FF'),
    '<< /ShadingType 2 /ColorSpace ' + (alias ? '/Ink' : '5 0 R') + ' /BBox [60 250 240 430] /Coords [60 250 240 250] /Extend [true true]'
      + ' /Function << /FunctionType 2 /Domain [0 1] /C0 [0] /C1 [1] /N 1 >> >>',
    '<< /Type /Pattern /PatternType 2 /Shading 9 0 R >>',
    stream(drawing, '/Type /XObject /Subtype /Form /BBox [0 0 500 700] /Resources 12 0 R'),
    '<< /ColorSpace 4 0 R /Shading << /Ramp 9 0 R >> /Pattern << /RampPattern 10 0 R >> >>',
    stream(' '.repeat(128 * 1024))
  ];
  const kids = [];
  for (let page = 1; page <= 12; page++) {
    const id = objects.length + 1;
    kids.push(id + ' 0 R');
    const text = 'BT /F1 24 Tf 40 570 Td (' + (page === 12 ? label : 'Color resource page ' + page) + ') Tj ET';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Contents ' + (id + 1) + ' 0 R >>',
      stream(page === 12 ? text + '\n' + (nested ? '/Drawing Do' : drawing) : text));
  }
  const colors = nested ? '/XObject << /Drawing 11 0 R >>' : '/ColorSpace 4 0 R';
  objects[1] = '<< /Type /Pages /Count 12 /Kids [' + kids.join(' ') + '] /Resources << /Font << /F1 3 0 R >> ' + colors + ' >> >>';
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offset: bytes.indexOf('\n7 0 obj\n') + count * 3, unusedOffset: bytes.indexOf('\n8 0 obj\n') + count * 3, label };
}

export function createPdfSharedGStateFontRangeFixture(nested = false) {
  const stream = (body, entries = '') => '<< ' + entries + ' /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream';
  const font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica';
  const padding = '% Source font mapping padding\n'.repeat(65_000);
  const marker = 'selected graphics-state CMap payload', unusedMarker = 'unused graphics-state CMap payload';
  const cmap = padding + '% ' + marker + '\n' + padding + 'begincmap\n/CMapName /Later def\n/CMapType 2 def\n'
    + '1 begincodespacerange\n<00> <ff>\nendcodespacerange\n2 beginbfrange\n<20> <50> <0020>\n<52> <7e> <0052>\nendbfrange\n'
    + '1 beginbfchar\n<51> <03a9>\nendbfchar\nendcmap';
  const drawing = 'q /Later gs 1 0 0 rg 60 250 180 180 re f Q\nBT /Later gs 40 570 Td (Galactic Q) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '', font + ' >>',
    '<< /Later 5 0 R /Unused 6 0 R >>',
    '<< /Type /ExtGState /Font 7 0 R /BM 8 0 R /ca .5 >>',
    '<< /Type /ExtGState /Font [10 0 R 24] >>',
    '[9 0 R 24]', '/Multiply',
    font + ' /ToUnicode 11 0 R >>', font + ' /ToUnicode 12 0 R >>',
    stream(cmap), stream(cmap.replace(marker, unusedMarker)),
    stream(drawing, '/Type /XObject /Subtype /Form /BBox [0 0 500 700] /Resources 14 0 R'),
    '<< /ExtGState 4 0 R >>'
  ];
  const kids = [];
  for (let page = 1; page <= 12; page++) {
    const id = objects.length + 1;
    kids.push(id + ' 0 R');
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Contents ' + (id + 1) + ' 0 R >>',
      stream(page === 12 ? '0.8 g 0 0 500 700 re f\n' + (nested ? '/Drawing Do' : drawing)
        : 'BT /F1 24 Tf 40 570 Td (Graphics state page ' + page + ') Tj ET'));
  }
  const resources = nested ? '/XObject << /Drawing 13 0 R >>' : '/ExtGState 4 0 R';
  objects[1] = '<< /Type /Pages /Count 12 /Kids [' + kids.join(' ') + ']'
    + ' /Resources << /Font << /F1 3 0 R >> ' + resources + ' >> >>';
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offset: bytes.indexOf(marker), unusedOffset: bytes.indexOf(unusedMarker), label: 'Galactic Ω' };
}

export function createPdfAttachmentRangeFixture(linkToAttachment = false, compressed = true, largeSize = 4 * 1024 * 1024,
  compressLarge = false, filterArray = false, associated) {
  const text = 'Small attachment decoded from the PDF.';
  const marker = 'final payload belongs to the large attachment';
  const large = Buffer.alloc(largeSize, 0x61);
  if (compressLarge) {
    let state = 1;
    for (let index = 0; index < large.length / 5; index++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      large[index] = state & 255;
    }
  }
  large.write(marker, large.length / 2);
  const stored = compressLarge ? deflateSync(large) : large;
  const stream = (dict, bytes) => Buffer.concat([Buffer.from(`<< ${dict} /Length ${bytes.length} >>\nstream\n`),
    bytes, Buffer.from('\nendstream')]);
  const action = linkToAttachment ? '/S /GoToE /T << /R /C /N (notes.txt) >> /D [0 /Fit]'
    : '/S /URI /URI (https://example.com/)';
  const index = associated === 'only' ? '/AF 10 0 R'
    : associated === 'mixed' ? '/Names << /EmbeddedFiles << /Names [(AF:0) 5 0 R] >> >> /AF [5 0 R 6 0 R 6 0 R]'
      : '/Names << /EmbeddedFiles << /Names [(large.bin) 6 0 R (notes.txt) 5 0 R] >> >>';
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${index} >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Annots [9 0 R] /Resources << >> /Contents 4 0 R >>',
    stream('', Buffer.from('0 0 1 rg 30 30 240 240 re f')),
    '<< /Type /Filespec /F (notes.txt) /EF << /F 7 0 R >> >>',
    '<< /Type /Filespec /F (large.bin) /EF << /F 8 0 R >> >>',
    stream(compressed ? '/Type /EmbeddedFile /Filter /FlateDecode' : '/Type /EmbeddedFile',
      compressed ? deflateSync(text) : Buffer.from(text)),
    stream('/Type /EmbeddedFile' + (compressLarge ? filterArray
      ? ' /Filter [/FlateDecode] /DecodeParms [null]' : ' /Filter /FlateDecode' : ''), stored),
    `<< /Type /Annot /Subtype /Link /Rect [30 30 100 60] /A << ${action} >> >>`,
    ...(associated === 'only' ? ['[6 0 R 5 0 R 6 0 R]'] : [])
  ];
  const chunks = [Buffer.from('%PDF-1.7\n')], offsets = [];
  let length = chunks[0].length;
  for (const [index, object] of objects.entries()) {
    offsets.push(length);
    const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(object), Buffer.from('\nendobj\n')]);
    chunks.push(chunk);
    length += chunk.length;
  }
  chunks.push(Buffer.from(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`
    + offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
    + `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  const bytes = Buffer.concat(chunks);
  const storedOffset = compressLarge ? bytes.indexOf(stored, offsets[7]) : -1;
  return { bytes, text, payloadOffset: compressLarge ? storedOffset + Math.floor(stored.length / 2) : bytes.indexOf(marker),
    ...(compressLarge ? { payload: large, storedOffset, storedLength: stored.length } : {}) };
}

export function createPdfAttachmentIndexFixture(linkToAttachment = false, embeddedPdf = false, fallback) {
  const text = 'Named attachment content.';
  const marker = 'held PDF attachment FileSpec';
  const branchMarker = 'later PDF attachment name-tree leaf';
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(16);
  const stream = (body, slack = '') => `<< /Length ${body.length}\n${slack}>>\nstream\n${body}\nendstream`;
  const page = number => stream(`BT /F1 24 Tf 40 380 Td (Attachment index page ${number}) Tj ET`);
  const name = embeddedPdf ? 'child.pdf' : 'notes.txt';
  const key = embeddedPdf ? '<EFBBBF6368696C642D7265636F7264>' : `(${name})`;
  const unrelated = embeddedPdf && fallback !== 'decoded' ? '<FEFF006300680069006C0064002D007200650063006F00720064>' : '(unrelated.txt)';
  const targetKey = fallback === 'decoded' ? '(child-record)' : key;
  const limitKey = fallback === 'exact' ? '<FFFF>' : key;
  const chapter = '<FEFF0063006800610070007400650072>';
  const embedded = embeddedPdf ? new TextDecoder().decode(encodePdfObjects([
    `<< /Type /Catalog /Pages 2 0 R /Names << /Dests << /Names [${chapter} [6 0 R /XYZ 18 420 null]] >> >> >>`,
    '<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...[1, 2, 3].flatMap((number, index) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      stream(`BT /F1 24 Tf 40 400 Td (Embedded document page ${number}) Tj ET`)
    ])
  ])) : text;
  const action = destination => `/A << /S /GoToE /T << /R /C /N ${targetKey} >> /D ${destination} >>`;
  const bytes = Buffer.from(encodePdfObjects([
    `<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles 10 0 R >> ${embeddedPdf ? '/Outlines 18 0 R' : ''} >>`,
    '<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 500] /Resources << /Font << /F1 3 0 R >> >>
      /Contents 5 0 R /Annots [8 0 R ${linkToAttachment ? '9 0 R' : ''}] >>`,
    page(1),
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 500] /Resources << /Font << /F1 3 0 R >> >> /Contents 7 0 R >>',
    page(2),
    '<< /Type /Annot /Subtype /Link /Rect [30 30 150 60] /A << /S /URI /URI (https://example.com/) >> >>',
    `<< /Type /Annot /Subtype /Link /Rect [30 70 150 100] /Contents (Open linked attachment)
      ${action(embeddedPdf ? '[2 /XYZ 20 440 null]' : '[0 /Fit]')} >>`,
    '<< /Kids [11 0 R 12 0 R] >>',
    `<< /Limits [${limitKey} ${limitKey}] /Names [${key} 13 0 R] >>`,
    `<< ${fallback ? `\n${padding}% ${branchMarker}\n${padding}` : ''}/Limits [${unrelated} ${unrelated}] /Names [${unrelated} 15 0 R] >>`,
    `<< /Type /Filespec /F (${name}) /EF << /F 14 0 R >> >>`,
    stream(embedded, linkToAttachment ? padding : ''),
    `<<\n${padding}% ${marker}\n${padding}/Type /Filespec /F (unrelated.txt) /EF << /F 16 0 R >> >>`,
    stream('Other attachment'),
    `${padding}null`,
    '<< /Type /Outlines /First 19 0 R /Last 19 0 R /Count 1 >>',
    `<< /Parent 18 0 R /Title (Open embedded chapter) ${action(chapter)} >>`
  ]));
  return { bytes, text, offset: bytes.indexOf(marker), targetOffset: bytes.indexOf(embedded),
    branchOffset: bytes.indexOf(branchMarker) };
}

export function createPdfWideAttachmentIndexFixture() {
  const count = 12, text = 'Payload for the last listed attachment.';
  const stream = value => `<< /Length ${value.length} >>\nstream\n${value}\nendstream`;
  const padding = stream('x'.repeat(128 * 1024));
  const branchId = index => 8 + 2 * index;
  const specId = index => branchId(count + index);
  const payloadId = specId(count);
  const names = Array.from({ length: count }, (_, index) => `notes-${String(index).padStart(2, '0')}.txt`);
  const body = 'BT /F1 24 Tf 40 380 Td (Wide attachment index) Tj ET';
  const bytes = Buffer.from(encodePdfObjects([
    '<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles 6 0 R >> >>',
    '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 500] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
    stream(body),
    `<< /Kids [${names.map((_, index) => `${branchId(index)} 0 R`).join(' ')}] >>`, padding,
    ...names.flatMap((name, index) => [`<< /Limits [(${name}) (${name})] /Names [(${name}) ${specId(index)} 0 R] >>`, padding]),
    ...names.flatMap(name => [`<< /Type /Filespec /F (${name}) /EF << /F ${payloadId} 0 R >> >>`, padding]),
    stream(text), padding
  ]));
  return { bytes, names, text, payloadOffset: bytes.indexOf(text),
    branchOffsets: names.map(name => bytes.indexOf(`/Limits [(${name})`)),
    specOffsets: names.map(name => bytes.indexOf(`/F (${name})`)) };
}

export function createPdfFileAnnotationFixture() {
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(20);
  const stream = (text, options = '') => `<< ${options} /Length ${text.length} >>\nstream\n${text}\nendstream`;
  const text = label => stream(`BT /F1 24 Tf 40 380 Td (${label}) Tj ET`);
  const resources = '/Resources << /Font << /F1 3 0 R >> >>';
  const chapter = '<FEFF0063006800610070007400650072>';
  const child = new TextDecoder().decode(encodePdfObjects([
    `<< /Type /Catalog /Pages 2 0 R /Names << /Dests << /Names [${chapter} [6 0 R /XYZ 0 450 null]] >> >> >>`,
    '<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R 10 0 R] /Count 4 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...[1, 2, 3, 4].flatMap((number, index) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 800] ${resources} /Contents ${5 + index * 2} 0 R >>`,
      text(`Attached page ${number}`)
    ]),
    stream('x'.repeat(4 * 1024 * 1024))
  ]));
  const name = '<EFBBBF7461726765742D70616765>';
  const attachment = '/Type /Annot /Subtype /FileAttachment /FS 13 0 R';
  const byIndex = '/P 1 /A 1';
  const byName = `/P ${name} /A <FEFF00700069006E>`;
  const action = (target, dest) => `/A << /S /GoToE /T << /R /C ${target} >> /D ${dest} >>`;
  const bytes = Buffer.from(encodePdfObjects([
    '<< /Type /Catalog /Pages 2 0 R /Names << /Dests 16 0 R >> /Outlines 19 0 R >>',
    '<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 500] ${resources} /Contents 5 0 R /Annots [8 0 R 9 0 R 10 0 R] >>`,
    text('File annotation page 1'),
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 500] ${resources} /Contents 7 0 R /Annots [11 0 R
      << ${attachment} /Rect [30 90 54 114] /NM (pin) >>] >>`,
    text('File annotation page 2'),
    `<< ${attachment} /Rect [30 90 54 114] /Name /Paperclip /ca 0.75 >>`,
    `<< /Type /Annot /Subtype /Link /Rect [30 130 150 156] /Contents (Open numbered annotation) ${action(byIndex, '[2 /XYZ 0 440 null]')} >>`,
    `<< /Type /Annot /Subtype /Link /Rect [30 166 150 192] /Contents (Open named annotation) ${action(byName, chapter)} >>`,
    '<< /Type /Annot /Subtype /Link /Rect [30 130 150 156] /A << /S /URI /URI (https://example.com/) >> >>',
    `${padding}null`,
    '<< /Type /Filespec /F (annotated-child.pdf) /EF << /F 14 0 R >> >>',
    stream(child, '/Type /EmbeddedFile\n' + padding),
    `${padding}null`,
    '<< /Kids [17 0 R 18 0 R 21 0 R] >>',
    `<< /Limits [(a) (a)] /Names [${padding}% unrelated destination branch\n${padding}(a) [4 0 R /Fit]] >>`,
    `<< /Limits [${name} ${name}] /Names [${name} [6 0 R /Fit]] >>`,
    '<< /Type /Outlines /First 20 0 R /Last 20 0 R /Count 1 >>',
    `<< /Parent 19 0 R /Title (Open attachment bookmark) ${action(byName, chapter)} >>`,
    '<< /Limits [<FEFF007A> <FEFF007A>] /Names [<FEFF007A> [4 0 R /Fit]] >>'
  ]));
  return { bytes, specOffset: bytes.indexOf('13 0 obj\n'), payloadOffset: bytes.indexOf(child), payloadSize: child.length,
    unrelatedOffset: bytes.indexOf('unrelated destination branch') };
}

export function createPdfOutlineFixture({ extraBookmarks = 0, pageLinks = false, deferOutline = false, encodedDestination = false,
  deferBookmarkAt = 99, namedActions = false, indirectActions = false, chapterView = '/XYZ 0 380 null', rotatedView = '/XYZ 200 350 null' } = {}) {
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const groups = [], pages = [];
  for (let index = 0; index < 24; index++) {
    if (index % 6 === 0) groups.push({ id: objects.push(''), pages: [] });
    const group = groups.at(-1), id = objects.length + 1;
    group.pages.push(id);
    pages.push(id);
    const rotation = index === 22 ? '/Rotate 90 /UserUnit 2' : '';
    const text = `BT /F1 24 Tf 210 340 Td (Document page ${index + 1}) Tj ET\n`;
    objects.push(`<< /Type /Page /Parent ${group.id} 0 R /MediaBox [0 0 600 800] ${rotation} /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`,
      `<< /Length ${text.length} >>\nstream\n${text}endstream`);
  }
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const outlineMarker = 'held PDF outline', destinationMarker = 'held PDF named destination';
  const childMarker = 'held PDF child bookmark', nextMarker = 'held PDF next bookmark batch';
  const hold = marker => deferOutline ? `\n${padding}% ${marker}\n${padding}` : '';
  const outline = objects.push(''), chapter = objects.push(''), sub = objects.push('');
  const link = objects.push(''), names = objects.push('');
  const actions = namedActions ? ['FirstPage', 'PrevPage', 'NextPage', 'LastPage', 'Print'] : [];
  const namedAction = action => `/A << /S /Named /N /${action} >>`;
  const extra = Array.from({ length: extraBookmarks + actions.length }, () => objects.push(''));
  const actionMarkers = [];
  const destinationName = encodedDestination ? '<FEFF7AE08282>' : '(rotated)';
  const unrelatedMarker = 'unrelated PDF named destination';
  objects[0] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${outline} 0 R /Names << /Dests ${names} 0 R >> >>`;
  objects[1] = `<< /Type /Pages /Count 24 /Kids [${groups.map(group => `${group.id} 0 R`).join(' ')}] >>`;
  for (const group of groups) objects[group.id - 1] = `<< /Type /Pages /Parent 2 0 R /Count 6 /Kids [${group.pages.map(id => `${id} 0 R`).join(' ')}] >>`;
  objects[outline - 1] = `<< /Type /Outlines\n${padding}% ${outlineMarker}\n${padding}/First ${chapter} 0 R /Last ${extra.at(-1) ?? link} 0 R /Count ${2 + extra.length} >>`;
  objects[chapter - 1] = `<< /Title (Main chapter) /Parent ${outline} 0 R /Next ${link} 0 R /First ${sub} 0 R /Last ${sub} 0 R /Count -1 /Dest [${pages[5]} 0 R ${chapterView}] >>`;
  objects[sub - 1] = `<<${hold(childMarker)} /Title (Rotated subject) /Parent ${chapter} 0 R /Dest ${destinationName} >>`;
  objects[link - 1] = `<< /Title (Online reference) /Parent ${outline} 0 R /Prev ${chapter} 0 R /A << /S /URI /URI (https://example.com/spec) >> ${extra.length ? `/Next ${extra[0]} 0 R` : ''} >>`;
  for (const [index, ref] of extra.entries()) {
    const next = index + 1 < extra.length ? `/Next ${extra[index + 1]} 0 R` : '';
    const action = actions[index - extraBookmarks];
    const title = action ? `Bookmark ${action}` : `Extra bookmark ${index + 1}`;
    let destination = action ? namedAction(action) : `/Dest [${pages[0]} 0 R /Fit]`;
    if (indirectActions && !action) {
      const marker = `isolated outline action ${index + 1}\n`;
      actionMarkers.push(marker);
      objects.push(`${padding}${padding}null`);
      const target = objects.push(`<< % ${marker}/S /GoTo /D [${pages[(index + 7) % pages.length]} 0 R /Fit] >>`);
      destination = `/A ${target} 0 R`;
    }
    objects[ref - 1] = `<<${index + 1 === deferBookmarkAt ? hold(nextMarker) : ''} /Title (${title}) /Parent ${outline} 0 R /Prev ${extra[index - 1] ?? link} 0 R ${next} ${destination} >>`;
  }
  const target = `[${pages[22]} 0 R ${rotatedView}]`;
  const destination = `${destinationName} ${target}`;
  const heldDestination = `${padding}% ${destinationMarker}\n${padding}`;
  if (encodedDestination) {
    const first = objects.push(`<< /Limits [(aaa) (aaa)] /Names [(aaa) [${pages[0]} 0 R /Fit]] >>`);
    const middle = objects.push(`<<\n${heldDestination}/Limits [${destinationName} ${destinationName}] /Names [${destination}] >>`);
    const last = objects.push(`<<\n${padding}% ${unrelatedMarker}\n${padding}/Limits [<FEFF7B2C> <FEFF7B2C>]
      /Names [<FEFF7B2C> [${pages[0]} 0 R /Fit]] >>`);
    objects[names - 1] = `<< /Kids [${first} 0 R ${middle} 0 R ${last} 0 R] >>`;
  } else objects[names - 1] = `<<\n${heldDestination}/Names [${destination}] >>`;
  if (pageLinks) {
    const addLinks = (page, links) => {
      const ids = links.map(data => objects.push(`<< /Type /Annot /Subtype /Link ${data} >>`));
      objects[page - 1] = objects[page - 1].slice(0, -2) + `/Annots [${ids.map(id => `${id} 0 R`).join(' ')}] >>`;
    };
    const actionLink = (action, y) => `/Rect [24 ${y} 200 ${y + 32}] /Contents (Link ${action}) ${namedAction(action)}`;
    addLinks(pages[0], [
      `/Rect [24 696 200 760] /QuadPoints [24 760 180 760 24 740 180 740 24 720 120 720 24 700 120 700]
        /Contents (Jump to chapter) /Dest [${pages[5]} 0 R ${chapterView}]`,
      `/Rect [24 640 210 672] /Contents (Jump to rotated page) /A << /S /GoTo /D ${destinationName} >>`,
      '/Rect [24 575 200 608] /Contents (Web reference) /A << /S /URI /URI (https://example.com/spec) >>',
      '/Rect [24 524 200 556] /Contents (Unactionable protocol) /A << /S /URI /URI (javascript:void%280%29) >>',
      `/F 2 /Rect [24 480 200 512] /Contents (Hidden link) /Dest [${pages[5]} 0 R /Fit]`,
      ...(encodedDestination ? ['/Rect [24 440 210 472] /Contents (Alternate destination encoding) /Dest <EFBBBFE7ABA0E88A82>'] : []),
      ...(namedActions ? [actionLink('PrevPage', 390), actionLink('NextPage', 345), actionLink('LastPage', 300), actionLink('Print', 255)] : [])
    ]);
    addLinks(pages[22], [`/Rect [210 370 245 420] /Contents (Return to first page) /Dest [${pages[0]} 0 R /XYZ null null 0]`]);
    if (namedActions) {
      addLinks(pages[1], [actionLink('PrevPage', 730)]);
      addLinks(pages[23], [actionLink('NextPage', 730), actionLink('FirstPage', 685)]);
    }
  }
  // Separate the named index from the final xref range, which is read during open.
  objects.push(`${padding}null`);
  const bytes = Buffer.from(encodePdfObjects(objects, encodedDestination ? '2.0' : '1.7'));
  return { bytes, outlineOffset: bytes.indexOf(outlineMarker), destinationOffset: bytes.indexOf(destinationMarker),
    childOffset: bytes.indexOf(childMarker), nextOffset: bytes.indexOf(nextMarker), unrelatedOffset: bytes.indexOf(unrelatedMarker),
    actionOffsets: actionMarkers.map(marker => bytes.indexOf(marker)) };
}

export function createPdfDestinationFallbackFixture(missingLimits = false) {
  const utf16 = '<FEFF7AE08282>', utf8 = '<EFBBBFE7ABA0E88A82>', alternate = '<FFFEE07A8282>';
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const pages = [];
  for (let index = 1; index <= 3; index++) {
    const body = `BT /F1 24 Tf 30 700 Td (Destination page ${index}) Tj ET\n`;
    const page = objects.length + 1;
    pages.push(page);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${page + 1} 0 R >>`,
      `<< /Length ${body.length} >>\nstream\n${body}endstream`);
  }
  const add = object => `${objects.push(object)} 0 R`;
  const links = [[utf16, 'Exact destination'], [utf8, 'Distinct byte key'], [alternate, 'Decoded alias']].map(([key, label], index) =>
    add(`<< /Type /Annot /Subtype /Link /Rect [20 ${650 - 40 * index} 240 ${680 - 40 * index}] /Contents (${label}) /Dest ${key} >>`));
  objects[pages[0] - 1] = objects[pages[0] - 1].slice(0, -2) + `/Annots [${links.join(' ')}] >>`;
  const outlines = objects.push('');
  const bookmark = add(`<< /Title (Exact destination bookmark) /Parent ${outlines} 0 R /Dest ${utf16} >>`);
  objects[outlines - 1] = `<< /Type /Outlines /First ${bookmark} /Last ${bookmark} /Count 1 >>`;
  const leaf = objects.push('');
  const pad = `% ${'d'.repeat(8192)}\n`.repeat(16);
  const unrelatedMarker = 'unrelated destination value', destinationMarker = 'selected destination value';
  const branchMarker = 'unrelated destination name-tree leaf';
  add(`${pad}null`);
  const unrelated = add(`<<\n${pad}% ${unrelatedMarker}\n${pad}/D [${pages[0]} 0 R /Fit] >>`);
  const target = add(`<<\n${pad}% ${destinationMarker}\n${pad}/D [${pages[2]} 0 R /XYZ 0 720 null] >>`);
  const branch = add(`<<\n${pad}% ${branchMarker}\n${pad}/Limits [(other) (other)] /Names [(other) [${pages[0]} 0 R /Fit]] >>`);
  add(`${pad}null`);
  objects[0] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${outlines} 0 R /Names << /Dests << /Kids [${leaf} 0 R ${branch}] >> >> >>`;
  objects[1] = `<< /Type /Pages /Count 3 /Kids [${pages.map(page => `${page} 0 R`).join(' ')}] >>`;
  objects[leaf - 1] = `<< ${missingLimits ? '' : '/Limits [<FFFF> <FFFF>]'} /Names [(aaa) ${unrelated}
    ${utf8} [${pages[1]} 0 R /Fit] ${utf16} ${target}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects, '2.0'));
  return { bytes, destinationOffset: bytes.indexOf(destinationMarker), unrelatedOffset: bytes.indexOf(unrelatedMarker),
    branchOffset: bytes.indexOf(branchMarker) };
}

export function createPdfCachedNameScanFixture() {
  const utf16 = '<FEFF0043006800610070007400650072>', utf8 = '<EFBBBF43686170746572>';
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const pages = [];
  for (let i = 1; i <= 3; i++) {
    const body = `0.2 0.4 ${i / 4} rg 0 0 500 550 re f\n1 1 1 rg BT /F1 24 Tf 30 500 Td (Named page ${i}) Tj ET\n`;
    const ref = objects.length + 1;
    pages.push(ref);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 550] /Resources << /Font << /F1 3 0 R >> >> /Contents ${ref + 1} 0 R >>`,
      `<< /Length ${body.length} >>\nstream\n${body}endstream`);
  }
  const add = object => `${objects.push(object)} 0 R`;
  const link = add(`<< /Type /Annot /Subtype /Link /Rect [20 30 240 70] /Contents (Open cached name) /Dest ${utf8} >>`);
  objects[pages[0] - 1] = objects[pages[0] - 1].slice(0, -2) + `/Annots [${link}] >>`;
  const pad = `% ${'d'.repeat(8192)}\n`.repeat(32);
  add(pad + 'null');
  const marker = 'Cached name destination value';
  const target = add(`<< /D [${pages[2]} 0 R /Fit] /Marker (${marker}) >>`);
  add(pad + 'null');

  const leaves = 128, perLeaf = 1024;
  const name = index => `(destination entry ${String(index).padStart(6, '0')} in a large document name tree)`;
  const refs = [];
  for (let leaf = 0; leaf < leaves; leaf++) {
    const first = leaf * perLeaf, last = first + perLeaf - 1;
    const names = Array.from({ length: perLeaf }, (_, index) => name(first + index) + ' null');
    if (leaf === leaves - 1) names.push(`${utf16} ${target}`);
    refs.push(add(`<< /Limits [${name(first)} ${leaf === leaves - 1 ? utf16 : name(last)}] /Names [${names.join('\n')}] >>`));
  }
  objects[0] = `<< /Type /Catalog /Pages 2 0 R /Names << /Dests << /Kids [${refs.join(' ')}] >> >> >>`;
  objects[1] = `<< /Type /Pages /Count 3 /Kids [${pages.map(page => `${page} 0 R`).join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects, '2.0'));
  return { bytes, targetOffset: bytes.indexOf(marker), nameCount: leaves * perLeaf + 1 };
}

export function createPdfSearchRangeFixture(heldResource = false, { disjoint = false } = {}) {
  const padding = '% padding before and after the held offset\n'.repeat(10_000);
  const marker = 'text search range marker';
  const blocked = `${padding}% ${marker}\n${padding}`;
  const stream = body => `<< /Length ${body.length} >>\nstream\n${body}endstream`;
  const cmap = 'begincmap\n/CMapName /Identity def\n/CMapType 2 def\n'
    + '1 begincodespacerange\n<00> <ff>\nendcodespacerange\n1 beginbfrange\n<20> <7e> <0020>\nendbfrange\nendcmap\n';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  if (heldResource) {
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 5 0 R >>');
    objects.push(stream(blocked + cmap));
  }
  const kids = [];
  const additionalMarkers = ['first disjoint content range', 'last disjoint content range'];
  for (let index = 1; index <= 12; index++) {
    const page = objects.length + 1;
    const font = heldResource && index === 6 ? 4 : 3;
    kids.push(`${page} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${page + 1} 0 R >>`);
    const content = '0.08 0.18 0.3 rg 0 0 600 800 re f\n1 1 1 rg\n'
      + `BT /F1 24 Tf 40 740 Td (Document page ${index}) Tj ET\n`;
    const extra = disjoint && (index === 3 ? additionalMarkers[0] : index === 9 ? additionalMarkers[1] : undefined);
    objects.push(stream(extra ? `${padding}% ${extra}\n${padding}${content}`
      : !heldResource && index === 6 ? blocked + content : content));
  }
  objects[1] = `<< /Type /Pages /Count 12 /Kids [${kids.join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offset: bytes.indexOf(marker), match: 'Document page 6',
    ...(disjoint ? { firstOffset: bytes.indexOf(additionalMarkers[0]), lastOffset: bytes.indexOf(additionalMarkers[1]) } : {}) };
}

export function createPdfBulkRangeFixture() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const stream = body => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const kids = [];
  const mebibyte = 1024 * 1024;
  const target = 'Visible page 4', tail = 'Held part of the full PDF read';
  for (let page = 1; page <= 8; page++) {
    if (page === 4) objects.push(stream('a'.repeat(mebibyte)));
    if (page === 5) objects.push(stream('b'.repeat(2 * mebibyte) + tail + 'c'.repeat(16 * mebibyte)));
    const ref = objects.length + 1;
    kids.push(`${ref} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${ref + 1} 0 R >>`);
    objects.push(stream(`BT /F1 24 Tf 40 740 Td (${page === 4 ? target : `Page ${page}`}) Tj ET`));
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, pageOffset: bytes.indexOf(target), heldOffset: bytes.indexOf(tail), target };
}

export function createPdfLongPageRangeFixture() {
  const padding = ' '.repeat(1024 * 1024);
  const markers = Array.from({ length: 4 }, (_, index) => `% Held portion ${index + 1}\n`);
  const content = padding + markers.join(padding + padding) + padding.repeat(11);
  const bytes = Buffer.from(createPdfFixture(12, false, 0, (index, height) =>
    `${index === 5 ? content : ''}1 1 1 rg BT /F1 24 Tf 40 ${height - 60} Td (Document page ${index + 1}) Tj ET\n`, 0, 0));
  return { bytes, heldOffsets: markers.map(marker => bytes.indexOf(marker)) };
}

export function createPdfContentArrayRangeFixture() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const pages = [];
  const stream = (body, marker = '') => `<< ${marker}/Length ${body.length} >>\nstream\n${body}endstream`;
  const contentArray = objects.push('');
  for (let page = 1; page <= 12; page++) {
    const ref = objects.length + 1;
    pages.push(`${ref} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> `
      + `/Contents ${page === 6 ? contentArray : ref + 1} 0 R >>`);
    if (page !== 6) objects.push(stream(`BT /F1 24 Tf 40 740 Td (Page ${page}) Tj ET\n`));
  }
  const padding = ' '.repeat(2 * 64 * 1024) + 'null';
  const markers = Array.from({ length: 8 }, (_, index) => `Disjoint content stream ${index + 1}`);
  const streams = [];
  for (let index = markers.length - 1; index >= 0; index--) {
    const start = index === 0 ? '1 0 0 rg 60 540 70 55 re f\nBT /F1 24 Tf 40 740 Td ' : '0 -30 Td ';
    const end = index === markers.length - 1 ? 'ET\n0 0 1 rg 60 540 70 55 re f\n' : '';
    objects.push(padding);
    streams.unshift(`${objects.push(stream(`${start}(Part ${index + 1}) Tj\n${end}`, `% ${markers[index]}\n`))} 0 R`);
  }
  objects.push(padding);
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.join(' ')}] >>`;
  objects[contentArray - 1] = `[${streams.join(' ')}]`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offsets: markers.map(marker => bytes.indexOf(marker)).toSorted((first, second) => first - second),
    text: markers.map((_, index) => `Part ${index + 1}`) };
}

export function createPdfLargeContentArrayFixture() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const pages = [];
  const stream = (body, entries = '') => `<< ${entries}/Length ${body.length} >>\nstream\n${body}\nendstream`;
  const array = objects.push('');
  const target = 'Text across content streams';
  for (let page = 1; page <= 12; page++) {
    const ref = objects.length + 1;
    pages.push(`${ref} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> `
      + `/Contents ${page === 6 ? array : ref + 1} 0 R >>`);
    if (page !== 6) objects.push(stream(`BT /F1 24 Tf 40 740 Td (Page ${page}) Tj ET`));
  }
  const padding = ' '.repeat(9 * 1024 * 1024);
  const gap = ' '.repeat(2 * 64 * 1024) + 'null';
  const marker = '% Held large content stream\n';
  const pixels = String.fromCharCode(17, 99, 55).repeat(4);
  const compressed = deflateSync(target.slice(12) + ') Tj ET\nq 80 0 0 80 60 520 cm\nBI /W 2 /H 2 /BPC 8 /CS /RGB ID '
    + pixels.slice(0, 5)).toString('hex') + '>';
  const streams = [
    stream(padding + 'BT /F1 24 Tf 40 740 Td (' + target.slice(0, 12)),
    stream(compressed, '/Filter [/ASCIIHexDecode /FlateDecode] '),
    stream(pixels.slice(5) + ' EI Q\n' + padding + marker)
  ].map(body => {
    objects.push(gap);
    return objects.push(body) + ' 0 R';
  });
  objects.push(gap);
  objects[array - 1] = `[${streams.join(' ')}]`;
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, target, offset: bytes.indexOf(marker) };
}

export function createPdfDisjointGraphicsStateRangeFixture() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [];
  const markers = Array.from({ length: 8 }, (_, index) => `Disjoint graphics state ${index + 1}`);
  const padding = ' '.repeat(2 * 64 * 1024);
  const states = markers.map((marker, index) => {
    objects.push(padding + 'null');
    const ref = objects.push(`<< % ${marker}\n/Type /ExtGState /BM /Normal >>`);
    return `/P${index + 1} ${ref} 0 R`;
  }).join(' ');
  objects.push(padding + 'null');
  for (let page = 1; page <= 12; page++) {
    const ref = objects.length + 1;
    kids.push(`${ref} 0 R`);
    const resources = page === 6 ? `/ExtGState << ${states} >>` : '';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> ${resources} >> /Contents ${ref + 1} 0 R >>`);
    const text = `BT /F1 24 Tf 40 740 Td (Graphics states page ${page}) Tj ET\n`;
    const body = page === 6 ? `/P1 gs\n${text}` : text;
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}endstream`);
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offsets: markers.map(marker => bytes.indexOf(marker)) };
}

export function createPdfConcurrentOutlineFixture() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R >>', '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', ''];
  const add = value => objects.push(value);
  const padding = () => add('null\n' + ' '.repeat(128 * 1024));
  const pages = Array.from({ length: 12 }, () => add(''));
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map(id => `${id} 0 R`).join(' ')}] >>`;
  let targetId;
  pages.forEach((id, index) => {
    const isTarget = index === pages.length - 1;
    if (isTarget) padding();
    const text = `BT /F1 24 Tf 40 480 Td (Outline fixture page ${index + 1}) Tj ET`;
    const content = add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
    objects[id - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 600]
      /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`;
    if (isTarget) targetId = content;
  });
  padding();
  const parents = Array.from({ length: 8 }, () => add(''));
  const children = parents.map((parent, index) => {
    padding();
    return add(`<< /Title (Section ${index + 1}) /Parent ${parent} 0 R /Dest [${pages[index + 1]} 0 R /Fit] >>`);
  });
  for (const [index, parent] of parents.entries()) {
    const prev = index ? `/Prev ${parents[index - 1]} 0 R` : '';
    const next = index + 1 < parents.length ? `/Next ${parents[index + 1]} 0 R` : '';
    objects[parent - 1] = `<< /Title (Chapter ${index + 1}) /Parent 4 0 R ${prev} ${next}
      /First ${children[index]} 0 R /Last ${children[index]} 0 R /Count -1 /Dest [${pages[index]} 0 R /Fit] >>`;
  }
  objects[3] = `<< /Type /Outlines /First ${parents[0]} 0 R /Last ${parents.at(-1)} 0 R /Count ${parents.length} >>`;
  padding();
  const bytes = Buffer.from(encodePdfObjects(objects));
  const offset = id => bytes.indexOf(`\n${id} 0 obj\n`) + 1;
  return { bytes, branchOffsets: children.map(offset), targetOffset: offset(targetId) };
}

export function createPdfConcurrentBulkRangeFixture() {
  const padding = ' '.repeat(1024 * 1024);
  const markers = name => Array.from({ length: 4 }, (_, index) => `% ${name} held range ${index + 1}\n`);
  const search = [markers('First search'), markers('Second search')], attachment = markers('Attachment');
  const body = markers => padding + markers.join(padding + padding) + padding;
  const payload = body(attachment), hit = 'Search marker on page 5', target = 'Navigated page 12';
  const stream = (text, entries = '') => `<< ${entries} /Length ${text.length} >>\nstream\n${text}\nendstream`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [(bulk.bin) 4 0 R] >> >> >>', '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Type /Filespec /F (bulk.bin) /EF << /F 5 0 R >> >>',
    stream(payload, '/Type /EmbeddedFile')];
  const kids = [];
  for (let page = 1; page <= 12; page++) {
    const lateContent = page === 12;
    const ref = objects.length + 1;
    kids.push(`${ref} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${ref + (lateContent ? 2 : 1)} 0 R >>`);
    if (lateContent) objects.push(stream(padding));
    const searchBody = search[page - 5];
    objects.push(stream(`${searchBody ? body(searchBody) : ''}BT /F1 24 Tf 40 740 Td (${page === 5 ? hit : lateContent ? target : `Page ${page}`}) Tj ET`));
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
  objects.push(stream(padding));
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, payload, hit, target, targetOffset: bytes.indexOf(target), searchOffsets: search.flat().map(marker => bytes.indexOf(marker)),
    attachmentOffsets: attachment.map(marker => bytes.indexOf(marker)) };
}

export function createPdfSearchCutoffRangeFixture() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const stream = body => `<< /Length ${body.length} >>\nstream\n${body}endstream`;
  const markers = ['Earlier search body font', 'Earlier search tail font', 'Cutoff search tail font'];
  const padding = `% ${'p'.repeat(8192)}\n`.repeat(56);
  const fonts = markers.map(marker => {
    const font = objects.length + 1;
    objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode ${font + 1} 0 R >>`);
    objects.push(stream(`${padding}% ${marker}\n${padding}begincmap\n/CMapName /Identity def\n/CMapType 2 def\n`
      + '1 begincodespacerange\n<00> <ff>\nendcodespacerange\n1 beginbfrange\n<20> <7e> <0020>\nendbfrange\nendcmap\n'));
    return font;
  });
  const line = (text, font = 'F1', index = 0) => `BT /${font} 8 Tf 40 ${720 - index % 38 * 17} Td (${text}) Tj ET\n`;
  const hits = (rows, count, font = 'F1') => Array.from({ length: rows }, (_, i) => line('x '.repeat(count), font, i)).join('');
  const pages = 13, cutoffPage = 12, kids = [];
  for (let page = 1; page <= pages; page++) {
    const id = objects.length + 1;
    kids.push(`${id} 0 R`);
    const resources = page === 2 ? `/Body ${fonts[0]} 0 R /Tail ${fonts[1]} 0 R` : page === cutoffPage ? `/Tail ${fonts[2]} 0 R` : '';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R ${resources} >> >> /Contents ${id + 1} 0 R >>`);
    const content = page === 2 ? hits(130, 1) + hits(230, 30, 'Body') + line('Earlier page ending', 'Tail')
      : page === cutoffPage ? hits(195, 30) + line('Tail remains searchable', 'Tail') : line(`Document page ${page}`);
    objects.push(stream(content));
  }
  objects[1] = `<< /Type /Pages /Count ${pages} /Kids [${kids.join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, cutoffPage, offsets: markers.map(marker => bytes.indexOf(marker)) };
}

export function createPdfPageTreeRangeFixture(indirectBox = false, targetPage = 6, openAction, openingView = null) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const groups = Array.from({ length: 4 }, () => ({ ref: objects.push(''), kids: [] }));
  const marker = `held geometry for page ${targetPage}`;
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const held = `${padding}% ${marker}\n${padding}`;
  const boxRef = indirectBox ? objects.push(`${held}[0 0 420 630]`) : 0;
  for (let page = 1; page <= 12; page++) {
    const group = groups[Math.floor((page - 1) / 3)], id = objects.length + 1;
    group.kids.push(`${id} 0 R`);
    const box = page === targetPage ? indirectBox ? `${boxRef} 0 R` : '[0 0 420 630]' : '[0 0 600 800]';
    objects.push(`<< /Type /Page /Parent ${group.ref} 0 R\n${page === targetPage && !indirectBox ? held : ''}`
      + `/MediaBox ${box} /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`);
    const body = `BT /F1 24 Tf 40 240 Td (Page ${page}) Tj ET\n`;
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}endstream`);
  }
  for (const { ref, kids } of groups) objects[ref - 1] = `<< /Type /Pages /Parent 2 0 R /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
  objects[1] = `<< /Type /Pages /Count 12 /Kids [${groups.map(({ ref }) => `${ref} 0 R`).join(' ')}] >>`;
  const view = typeof openingView === 'string' ? openingView : `/XYZ 0 700 ${openingView}`;
  const destination = `[${groups.at(-1).kids.at(-1)} ${view}]`;
  const actionMarker = 'held document open action';
  if (openAction === 'array') {
    objects[0] = `<< /Type /Catalog /Pages 2 0 R /OpenAction ${destination} >>`;
  } else if (openAction === 'named') {
    const action = objects.push(`<<\n${padding}% ${actionMarker}\n${padding}/S /GoTo /D <FEFF00410042> >>`);
    objects[0] = `<< /Type /Catalog /Pages 2 0 R /OpenAction ${action} 0 R
      /Names << /Dests << /Names [ (AB) [${groups[0].kids[1]} /Fit] <FEFF00410042> ${destination} ] >> >> >>`;
  } else if (openAction === 'link') {
    const link = objects.push(`<< /Type /Annot /Subtype /Link /Rect [30 720 220 770] /Contents (Jump to fitted page) /Dest ${destination} >>`);
    const first = parseInt(groups[0].kids[0], 10);
    objects[first - 1] = objects[first - 1].slice(0, -2) + `/Annots [${link} 0 R] >>`;
  }
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offset: bytes.indexOf(marker), actionOffset: bytes.indexOf(actionMarker) };
}

export function createPdfPageLabelsFixture(heldBranch, staleLimits = false) {
  const marker = 'Held PDF page label dictionary';
  const branchMarker = 'Held PDF page label branch';
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const branch = (index, contents) => index === heldBranch
    ? `<<\n${padding}% ${branchMarker}\n${padding}${contents} >>` : `<< ${contents} >>`;
  const longLabel = 'Appendix with a longer printed label';
  const objects = [`<< /Type /Catalog /Pages 2 0 R /PageLabels 4 0 R${heldBranch === 0 ? ' /OpenAction [11 /Fit]' : ''} >>`, '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Kids [6 0 R 7 0 R] >>',
    `<<\n${padding}% ${marker}\n${padding}/S /R /St 4 >>`,
    branch(0, `/Limits [0 ${staleLimits ? 4 : 5}] /Nums [0 << /S /r >> 2 << /S /D /P (A-) /St 7 >> 5 5 0 R]`),
    branch(1, `/Limits [7 11] /Nums [7 << /S /a /St 27 >> 9 << /S /A /St 26 >> 10 << /P <FEFF96444EF6> >> 11 << /P (${longLabel}) >>]`)];
  if (heldBranch !== undefined) {
    objects[3] = '<< /Kids [8 0 R 9 0 R] >>';
    objects.push('<< /Limits [0 5] /Kids [6 0 R] >>', '<< /Limits [7 11] /Kids [7 0 R] >>');
  }
  const pages = [];
  for (let page = 1; page <= 12; page++) {
    const id = objects.length + 1;
    const content = `BT /F1 24 Tf 40 500 Td (Page ${page}) Tj ET`;
    pages.push(`${id} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, longLabel, offset: bytes.indexOf(marker), branchOffset: bytes.indexOf(branchMarker) };
}

export function createPdfNestedLinkRangeFixture(grouped = false) {
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', ''];
  const add = object => `${objects.push(object)} 0 R`;
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(9);
  const markers = [], kids = [];
  const page = (number, parent) => {
    const body = `BT /F1 24 Tf 40 740 Td (Nested page ${number}) Tj ET\n`;
    const content = add(`<< /Length ${body.length} >>\nstream\n${body}endstream`);
    return add(`<< /Type /Page /Parent ${parent} /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} >>`);
  };
  const first = page(1, '2 0 R');
  for (let number = 2; number <= 35; number++) {
    const marker = `nested navigation sibling ${number}\n`;
    markers.push(marker);
    add(`${padding}% ${marker}null`);
    const child = page(number, '4 0 R');
    const index = parseInt(child, 10) - 1;
    objects[index] = objects[index].replace('/Type', `% ${marker}/Type`);
    kids.push(child);
  }
  const last = page(36, '2 0 R');
  const link = add(`<< /Type /Annot /Subtype /Link /Rect [30 715 250 760]
    /Contents (Jump into branch) /Dest [${kids.at(-1)} /Fit] >>`);
  const firstIndex = parseInt(first, 10) - 1;
  objects[firstIndex] = objects[firstIndex].slice(0, -2) + `/Annots [${link}] >>`;
  const outline = add('');
  const bookmark = add(`<< /Title (Bookmark inside branch) /Parent ${outline} /Dest [${kids.at(-1)} /Fit] >>`);
  objects[parseInt(outline, 10) - 1] = `<< /Type /Outlines /First ${bookmark} /Last ${bookmark} /Count 1 >>`;
  const countMarkers = [];
  if (grouped) {
    const groups = [[18, 23], [14, 18], [10, 14]];
    const counts = groups.map(([start, end]) => {
      const marker = `indirect navigation count for sibling ${start}\n`;
      countMarkers.unshift(marker);
      return add(`${padding}% ${marker}${end - start}`);
    });
    add(padding + 'null');
    for (const [index, [start, end]] of groups.entries()) {
      const leaves = kids.slice(start, end);
      const branch = add(`<< /Type /Pages /Parent 4 0 R /Count ${counts[index]} /Kids [${leaves.join(' ')}] >>`);
      for (const ref of leaves) {
        const index = parseInt(ref, 10) - 1;
        objects[index] = objects[index].replace('/Parent 4 0 R', `/Parent ${branch}`);
      }
      kids.splice(start, leaves.length, branch);
    }
  }
  objects[0] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${outline} >>`;
  objects[1] = `<< /Type /Pages /Count 36 /Kids [${first} 4 0 R ${last}] >>`;
  objects[3] = `<< /Type /Pages /Parent 2 0 R /Count 34 /Kids [${kids.join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  const offsets = markers.map(marker => bytes.lastIndexOf(marker));
  return { bytes, held: offsets[2], failing: offsets[5], slow: offsets[6], following: offsets[11],
    later: offsets.slice(12, -2), beyondWindow: offsets.slice(15, -2), branchCounts: countMarkers.map(marker => bytes.indexOf(marker)) };
}

export function createPdfFlatPageRangeFixture(count = 12, mixed = false, links = false,
  { pages = 12, destinationPage = 11, padDictionaries = false, branchAt = 9, labelEvery = 0, pageOrder = 'ascending' } = {}) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let kids = [];
  const dictionaryMarkers = [];
  const marker = 'held flat page dictionary';
  const destinationMarker = 'held flat destination dictionary';
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(14);
  const pageAt = Array.from({ length: pages }, (_, index) => index + 1);
  if (pageOrder === 'descending') pageAt.reverse();
  if (pageOrder === 'unordered') [pageAt[pages - 2], pageAt[pages - 1]] = [pageAt[pages - 1], pageAt[pages - 2]];
  const target = pageAt[destinationPage - 1];
  for (let page = 1; page <= pages; page++) {
    const comment = padDictionaries ? `flat page dictionary ${page}`
      : page === 6 ? marker : links && page === target ? destinationMarker : '';
    if (padDictionaries) dictionaryMarkers.push(comment + '\n');
    if (comment) objects.push(padding + 'null');
    const ref = objects.length + 1;
    const held = comment ? `% ${comment}\n` : '';
    kids.push(`${ref} 0 R`);
    objects.push(`<< ${held}/Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${ref + 1} 0 R >>`);
    const body = `BT /F1 24 Tf 40 740 Td (Flat page ${page}) Tj ET\n`;
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}endstream`);
    if (comment) objects.push(padding + 'null');
  }
  if (pageOrder !== 'ascending') kids = pageAt.map(page => kids[page - 1]);
  if (links) {
    const destination = kids[destinationPage - 1];
    const direct = objects.push(`<< /Type /Annot /Subtype /Link /Rect [35 700 260 760]
      /Contents (Jump near end) /Dest [${destination} /Fit] >>`);
    const first = parseInt(kids[0], 10) - 1;
    objects[first] = objects[first].slice(0, -2) + `/Annots [${direct} 0 R] >>`;
    const outline = objects.push('');
    const bookmark = objects.push(`<< /Title (Bookmark near end) /Parent ${outline} 0 R /Dest (near-end) >>`);
    objects[outline - 1] = `<< /Type /Outlines /First ${bookmark} 0 R /Last ${bookmark} 0 R /Count 1 >>`;
    objects[0] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${outline} 0 R /Names << /Dests << /Names [(near-end) [${destination} /Fit]] >> >> >>`;
  }
  if (mixed) {
    const branch = objects.length + 1;
    const children = kids.slice(branchAt, branchAt + 2);
    for (const ref of children) {
      const index = parseInt(ref, 10) - 1;
      objects[index] = objects[index].replace('/Parent 2 0 R', `/Parent ${branch} 0 R`);
    }
    objects.push(`<< /Type /Pages /Parent 2 0 R /Count 2 /Kids [${children.join(' ')}] >>`,
      '<< /Type /Pages /Parent 2 0 R /Count 0 /Kids [] >>');
    kids.splice(branchAt, 2, `${branch} 0 R`, `${branch + 1} 0 R`);
  }
  if (labelEvery) {
    const entries = [];
    for (let index = 0; index < pages; index += labelEvery) {
      entries.push(`${index} << /S /D /P (R${index}-) >>`);
    }
    const labels = objects.push(`<< /Nums [${entries.join(' ')}] >>`);
    objects[0] = objects[0].slice(0, -2) + `/PageLabels ${labels} 0 R >>`;
  }
  objects[1] = `<< /Type /Pages /Count ${count} /Kids [${kids.join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offset: bytes.indexOf(marker), destinationOffset: bytes.indexOf(destinationMarker),
    dictionaryOffsets: dictionaryMarkers.map(marker => bytes.indexOf(marker)) };
}

export function createPdfAnnotationRangeFixture(part = 'dictionary') {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [];
  const marker = `held annotation ${part}`;
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const hold = key => key === part ? `${padding}% ${marker}\n${padding}` : '';
  const count = 12;
  const annotation = objects.length + count * 2 + 1, appearance = annotation + 1, assets = appearance + 1;
  for (let page = 1; page <= count; page++) {
    const id = objects.length + 1;
    kids.push(`${id} 0 R`);
    const annots = page === 6 ? ` /Annots [${annotation} 0 R]` : '';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R${annots} >>`);
    const body = `BT /F1 24 Tf 40 740 Td (Page ${page}) Tj ET\n`;
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}endstream`);
  }
  objects[1] = `<< /Type /Pages /Count ${count} /Kids [${kids.join(' ')}] >>`;
  objects.push(`<< /Type /Annot /Subtype /Square\n${hold('dictionary')}/Rect [60 570 120 630] /F 4 /AP << /N ${appearance} 0 R >> >>`);
  const paint = `${hold('appearance')}/Opacity gs 1 0 0 rg 0 0 60 60 re f\n`;
  objects.push(`<< /Type /XObject /Subtype /Form /BBox [0 0 60 60] /Resources ${assets} 0 R /Length ${paint.length} >>\nstream\n${paint}endstream`);
  objects.push(`<<\n${hold('resources')}/ExtGState << /Opacity << /Type /ExtGState /CA 1 /ca 1 >> >> >>`);
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offset: bytes.indexOf(marker) };
}

export function createPdfDenseAnnotationRangeFixture(part) {
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const pages = Array.from({ length: 12 }, (_, index) => {
    const page = objects.push('');
    const text = `BT /F1 24 Tf 40 740 Td (Page ${index + 1}) Tj ET\n`;
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}endstream`);
    return page;
  });
  const annotations = [], markers = [];
  const padding = `% ${'x'.repeat(64 * 1024)}\nnull`;
  for (let index = 0; index < 20; index++) {
    const marker = `held ${part} ${String(index).padStart(2, '0')}\n`;
    markers.push(marker);
    // Separate the held objects by more than one 64 KiB PDF.js range.
    objects.push(padding);
    const annotation = objects.length + 1, appearance = annotation + 1, resources = appearance + 2;
    annotations.push(`${annotation} 0 R`);
    const held = key => key === part ? `% ${marker}` : '';
    const color = index === 19 ? '0 0 1' : '1 0 0';
    const paint = `/Opacity gs ${color} rg 0 0 60 60 re f\n`;
    objects.push(`${held('dictionary')}<< /Type /Annot /Subtype /Square /Rect [60 570 120 630] /F 4 /Contents (Mark ${index}) /AP << /N ${appearance} 0 R >> >>`,
      `<< /Type /XObject /Subtype /Form /BBox [0 0 60 60] /Resources ${resources} 0 R /Length ${paint.length} >>\nstream\n${paint}endstream`,
      padding,
      `${held('resources')}<< /ExtGState << /Opacity << /Type /ExtGState /CA 1 /ca 1 >> >> >>`);
  }
  objects.push(padding);
  pages.forEach((page, index) => {
    objects[page - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${page + 1} 0 R`
      + (index === 5 ? ` /Annots [${annotations.join(' ')}] >>` : ' >>');
  });
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map(page => page + ' 0 R').join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offsets: markers.map(marker => bytes.indexOf(marker)) };
}

export function createPdfFormRangeFixture() {
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const pages = Array.from({ length: 12 }, (_, index) => {
    const page = objects.push('');
    const text = `BT /F1 24 Tf 40 740 Td (Form page ${index + 1}) Tj ET\n`;
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}endstream`);
    return page;
  });
  const add = content => `${objects.push(content)} 0 R`;
  const widget = (rect, properties) => `<< /Type /Annot /Subtype /Widget /Rect [${rect}] /F 4 ${properties} >>`;
  const link = add('<< /Type /Annot /Subtype /Link /Rect [40 650 200 680] /A << /S /URI /URI (https://example.com/) >> >>');
  const root = add(widget('40 650 200 680', '/FT /Tx /T (Root field) /V (Saved root value)'));
  const branch = objects.push(''), orphanBranch = objects.push('');
  const child = add(widget('40 600 200 630', `/Parent ${branch} 0 R`));
  const orphan = add(widget('40 650 200 680', ''));
  objects[branch - 1] = `<< /FT /Tx /T (Parent field) /V (Inherited child value) /Kids [${child}] >>`;
  objects[orphanBranch - 1] = `<< /FT /Tx /T (Orphan parent) /V (Recovered orphan value) /Kids [${orphan}] >>`;
  const marker = 'held distant widget';
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  const distant = add(padding + widget('40 650 200 680', `% ${marker}\n/FT /Tx /T (Distant field) /V (Distant value)`));
  add(padding + 'null');
  const annotations = new Map([[0, link], [1, root + ' ' + child], [5, distant], [8, orphan]]);
  pages.forEach((page, index) => {
    const annots = annotations.get(index);
    objects[page - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${page + 1} 0 R`
      + (annots ? ` /Annots [${annots}] >>` : ' >>');
  });
  objects[0] = `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${root} ${branch} 0 R ${orphanBranch} 0 R ${distant}] `
    + '/NeedAppearances true /DA (/F1 16 Tf 0 g) /DR << /Font << /F1 3 0 R >> >> >> >>';
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map(page => page + ' 0 R').join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offset: bytes.indexOf(marker) };
}

export function createPdfAnnotationGlobalsFixture() {
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const add = body => `${objects.push(body)} 0 R`;
  const stream = (text, header = '') => `<< ${header} /Length ${text.length} >>\nstream\n${text}\nendstream`;
  const padding = () => add(stream('x'.repeat(128 * 1024)));
  const pages = Array.from({ length: 12 }, (_, index) => ({
    page: objects.push(''),
    content: add(stream(`BT /F1 24 Tf 40 740 Td (Annotation page ${index + 1}) Tj ET`))
  }));
  const link = (name, extra = '') => add(`<< /Type /Annot /Subtype /Link /Rect [40 650 200 680]
    /A << /S /URI /URI (https://example.com/${name}) >> ${extra} >>`);
  const widget = properties => add(`<< /Type /Annot /Subtype /Widget /Rect [40 650 200 680] /F 4 /FT /Tx ${properties} >>`);
  const plain = link('plain'), tagged = link('tagged', '/StructParent 7');
  const saved = widget('/T (saved) /V (Saved form value)'), missing = widget('/T (customer)');
  const annots = new Map([[0, plain], [3, saved], [6, missing], [9, tagged]]);
  const markers = { form: 'held AcroForm dictionary', data: 'held XFA datasets packet', structure: 'held structure tree root' };
  padding();
  const dataset = add(stream('<xfa:datasets xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/"><xfa:data>'
    + '<customer>Value from XFA</customer></xfa:data></xfa:datasets>', `% ${markers.data}\n`));
  padding();
  const form = add(`<< % ${markers.form}\n/Fields [${saved} ${missing}] /XFA [(preamble) null (datasets) ${dataset} (end) null]
    /NeedAppearances true /DA (/F1 16 Tf 0 g) /DR << /Font << /F1 3 0 R >> >> >>`);
  padding();
  const treeRoot = objects.push('');
  const tag = add(`<< /Type /StructElem /S /Link /P ${treeRoot} 0 R /Pg ${pages[9].page} 0 R
    /K << /Type /OBJR /Obj ${tagged} /Pg ${pages[9].page} 0 R >> >>`);
  objects[treeRoot - 1] = `<< % ${markers.structure}\n/Type /StructTreeRoot /K [${tag}] /ParentTree << /Nums [7 ${tag}] >> /ParentTreeNextKey 8 >>`;
  padding();
  pages.forEach(({ page, content }, index) => {
    objects[page - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >>
      /Contents ${content}${annots.has(index) ? ` /Annots [${annots.get(index)}]` : ''} >>`;
  });
  objects[0] = `<< /Type /Catalog /Pages 2 0 R /AcroForm ${form} /StructTreeRoot ${treeRoot} 0 R /MarkInfo << /Marked true >> >>`;
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map(({ page }) => page + ' 0 R').join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offsets: Object.fromEntries(Object.entries(markers).map(([key, marker]) => [key, bytes.indexOf(marker)])) };
}

export function createWidePdfRangeFixture() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [];
  const marker = 'held content on the second wide page';
  const padding = `% ${'x'.repeat(8192)}\n`.repeat(12);
  for (let page = 1; page <= 4; page++) {
    const id = objects.length + 1;
    kids.push(`${id} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 12000 300] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`);
    const paint = '0.08 0.18 0.3 rg 0 0 12000 300 re f\n1 0 0 rg 4690 150 20 20 re f\n'
      + `1 1 1 rg BT /F1 24 Tf 40 200 Td (Wide page ${page}) Tj ET\n`;
    const body = page === 2 ? `${padding}% ${marker}\n${padding}${paint}` : paint;
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}endstream`);
  }
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
  const bytes = Buffer.from(encodePdfObjects(objects));
  return { bytes, offset: bytes.indexOf(marker) };
}

export async function servePdfFixture(bytes, { ranges = true, rangeResponse, fullResponse } = {}) {
  const requests = [];
  const pending = new Map();
  let pause, prefixBytes = 0;
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Range',
    'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Range, Content-Encoding, ETag',
    ETag: '"fixture-v1"',
    'Last-Modified': 'Wed, 01 Jan 2020 00:00:00 GMT',
  };
  const server = createServer((request, response) => {
    if (request.method === 'OPTIONS') { response.writeHead(204, cors).end(); return; }
    const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
    const begin = ranges && range ? Number(range[1]) : 0;
    const end = ranges && range ? Math.min(Number(range[2]) + 1, bytes.length) : bytes.length;
    if (begin >= end) { response.writeHead(416, cors).end(); return; }
    const partial = Boolean(ranges && range);
    const record = { partial, begin, end, bytesSent: 0, cancelled: false };
    requests.push(record);
    response.once('close', () => {
      pending.delete(response);
      record.cancelled = !response.writableFinished;
    });
    const override = partial ? rangeResponse?.({ begin, end }) : fullResponse;
    const body = override?.body ?? bytes.subarray(begin, end);
    const send = () => {
      response.end(body.subarray(record.bytesSent));
      record.bytesSent = body.length;
    };
    const headers = {
      ...cors, 'Content-Type': 'application/pdf', 'Content-Length': end - begin, 'Cache-Control': 'no-store',
      ...(ranges ? { 'Accept-Ranges': 'bytes' } : {}),
      ...(partial ? { 'Content-Range': `bytes ${begin}-${end - 1}/${bytes.length}` } : {}),
      ...override?.headers
    };
    for (const name of Object.keys(headers)) if (headers[name] === undefined) delete headers[name];
    response.writeHead(override?.status ?? (partial ? 206 : 200), headers);
    if (ranges && !partial) {
      // A range client can cancel this response as soon as it sees its headers.
      record.bytesSent = Math.min(bytes.length, 16 * 1024);
      response.write(bytes.subarray(0, record.bytesSent));
    } else if (pause === 'all' || pause?.some(offset => begin <= offset && offset < end)) {
      pending.set(response, { send, record });
      record.bytesSent = Math.min(prefixBytes, body.length);
      if (record.bytesSent) response.write(body.subarray(0, record.bytesSent));
      else response.flushHeaders();
    } else send();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}/remote.pdf?signature=test%2Bkey`,
    requests,
    pauseRanges(offset = 'all', prefix = 0) {
      pause = offset === 'all' ? offset : [offset].flat();
      prefixBytes = prefix;
    },
    disconnectRange(offset) {
      for (const [response, { record }] of pending) {
        if (record.begin <= offset && offset < record.end) response.destroy();
      }
    },
    resumeRanges(offset) {
      if (offset === undefined) pause = undefined;
      else if (Array.isArray(pause)) pause = pause.filter(value => value !== offset);
      for (const [response, { send, record }] of pending) {
        if (offset !== undefined && (record.begin > offset || offset >= record.end)) continue;
        pending.delete(response);
        send();
      }
    },
    close: () => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    }),
  };
}
