import JSZip from 'jszip';

export function prefixXmlElements(xml, namespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main') {
  return xml.replace(/<(\/?)([A-Za-z][\w.-]*)(?=[ \t\r\n/>])/g, '<$1main:$2')
    .replace(/(<main:[\w.-]+)(?: xmlns="[^"]+")?/, `$1 xmlns:main="${namespace}"`);
}

export async function createEmptyTemplateWorkbook({ prefixed = false, stored = false, validationCount = 12_000 } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Template" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/template.xml"/></Relationships>');
  const message = 'Enter a whole number between 1 and 1000. '.repeat(5).trimEnd();
  const validations = Array.from({ length: validationCount }, (_, index) =>
    `<dataValidation type="whole" sqref="D${index + 1}" prompt="${message}"><formula1>1</formula1><formula2>1000</formula2></dataValidation>`);
  let worksheet = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">'
    + '<sheetViews><sheetView showGridLines="0"/></sheetViews><sheetFormatPr defaultColWidth="15"/><sheetData />'
    + '<mergeCells count="2"><mergeCell ref="A1:B1"/><mergeCell ref="XFB1048576:XFD1048576"/></mergeCells>'
    + `<dataValidations count="${validationCount}">${validations.join('')}</dataValidations>`
    + '<extLst><ext uri="{78C0D931-6437-407D-A8EE-F0AAD7539E65}"><x14:conditionalFormattings>'
    + '<x14:conditionalFormatting><x14:cfRule type="expression" priority="1"><xm:f>TRUE</xm:f>'
    + '<x14:dxf><fill><patternFill patternType="solid"><bgColor rgb="FFDCFCE7"/></patternFill></fill></x14:dxf></x14:cfRule>'
    + '<xm:sqref>A1 XFB1048576</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst></worksheet>';
  if (prefixed) worksheet = prefixXmlElements(worksheet, 'http://purl.oclc.org/ooxml/spreadsheetml/main');
  zip.file('xl/worksheets/template.xml', worksheet, { compression: stored ? 'STORE' : 'DEFLATE' });
  zip.file('xl/sharedStrings.xml', '<sst><si><t>Unused label</t></si></sst>', { compression: 'STORE' });
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createUtf8BlockWorkbook() {
  const zip = new JSZip();
  const encoder = new TextEncoder();
  const boundary = 128 * 1024;
  const straddlingText = (root, opening, content) =>
    root + ' '.repeat(boundary - 1 - root.length - opening.length) + opening + content;
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Unicode" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/rows.xml"/></Relationships>');
  const strings = straddlingText('<sst>', '<si><t>', '𠮷 &amp; 星</t></si>')
    + '<si><t>padding</t></si>'.repeat(24_000) + '<si><t>最後</t></si></sst>';
  zip.file('xl/sharedStrings.xml', encoder.encode(strings));
  const first = straddlingText('<worksheet><sheetData><row r="1">', '<c r="A1" t="inlineStr"><is><t>', '中文 🧭</t></is></c>')
    + '<c r="B1" t="s"><v>0</v></c></row>';
  const rows = Array.from({ length: 10_000 }, (_, offset) => {
    const row = offset + 2;
    return `<row r="${row}"><c r="A${row}"><v>${row}</v></c><c r="B${row}" t="s"><v>1</v></c></row>`;
  }).join('');
  zip.file('xl/worksheets/rows.xml', encoder.encode(first + rows
    + '<row r="1048576"><c r="XFD1048576" t="s"><v>24001</v></c></row></sheetData></worksheet>'));
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

export async function createRichErrorWorkbook({ prefixed = false, large = false, storedMetadata = false,
  padding = large ? 16_000 : 0, storedValues = false } = {}) {
  const zip = new JSZip();
  const richNamespace = 'http://schemas.microsoft.com/office/spreadsheetml/2017/richdata';
  const richRelationship = 'http://schemas.microsoft.com/office/2017/06/relationships';
  const sheetRelationship = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const relationship = (type, target) => `<Relationship Id="${type}" Type="${richRelationship}/${type}" Target="${target}"/>`;
  const value = (ref, vm, content = '<v>#VALUE!</v>', type = 'e') => `<c r="${ref}" vm="${vm}" t="${type}">${content}</c>`;
  const future = index => '<bk><extLst><ext uri="{3e2802c4-a4d2-4d8b-9148-e3be6c30e623}">'
    + `<r:rvb i="${index}"/></ext></extLst></bk>`;
  const binding = index => `<bk><rc t="2" v="${index}"/></bk>`;
  const add = (path, xml, namespace, compression) =>
    zip.file(path, prefixed ? prefixXmlElements(xml, namespace) : xml, { compression });
  add('xl/workbook.xml', '<workbook><sheets><sheet name="Errors" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/rows.xml"/>'
    + `<Relationship Id="metadata" Type="${sheetRelationship}/sheetMetadata" Target="metadata/records.xml"/>`
    + relationship('rdRichValueStructure', 'custom/error-structures.xml')
    + relationship('rdRichValue', 'custom/error-values.xml') + '</Relationships>');
  add('xl/metadata/records.xml', `<metadata xmlns:r="${richNamespace}"><metadataTypes>`
    + '<metadataType name="XLDAPR"/><metadataType name="XLRICHVALUE"/></metadataTypes>'
    + '<futureMetadata name="XLDAPR"><bk><extLst><ext><dynamicArrayProperties fDynamic="1"/></ext></extLst></bk></futureMetadata>'
    + '<futureMetadata name="XLRICHVALUE">' + future(0) + future(1) + '<bk/>' + future(2)
    + future(0).repeat(padding) + future(padding + 3) + '</futureMetadata>'
    + '<cellMetadata><bk><rc t="1" v="0"/></bk></cellMetadata>'
    + '<valueMetadata>' + binding(0) + '<bk><rc t="1" v="0"/><rc t="2" v="1"/></bk>'
    + binding(2) + binding(3) + binding(0).repeat(padding) + binding(padding + 4) + '</valueMetadata></metadata>',
    undefined, storedMetadata ? 'STORE' : undefined);
  add('xl/custom/error-structures.xml', `<rvStructures xmlns="${richNamespace}">`
    + '<s t="_error"><k n="subType" t="i"/><k n="errorType" t="i"/></s><s t="other"><k n="errorType" t="i"/></s>'
    + '</rvStructures>', richNamespace);
  add('xl/custom/error-values.xml', `<rvData xmlns="${richNamespace}">`
    + '<rv s="0"><v>4</v><v>13</v></rv><rv s="0"><v>4</v><v>8</v></rv><rv s="1"><v>9</v></rv>'
    + '<rv s="0"><v>0000000000000000000000000000000000000</v><v>999</v></rv>'.repeat(padding)
    + '<rv s="0"><v/><v>9</v></rv></rvData>', richNamespace, storedValues ? 'STORE' : undefined);
  const filler = large ? Array.from({ length: 6000 }, (_, i) =>
    `<row r="${i + 10}"><c r="A${i + 10}"><v>${i}</v></c>${' '.repeat(60)}</row>`).join('') : '';
  add('xl/worksheets/rows.xml', '<worksheet><sheetFormatPr defaultColWidth="16"/><sheetData><row r="1">'
    + value('A1', 1, '<f>1+1</f><v>#VALUE!</v>') + '<c r="B1"><f>IFERROR(A1,42)</f></c>' + value('C1', 2)
    + value('D1', 3) + value('E1', 4)
    + value('F1', 1, '<f>1+1</f>') + value('G1', 1, '<v>kept</v>', 'str') + value('H1', 999999)
    + '</row><row r="2"><c r="A2" cm="1"><f t="array" ref="A2:A3">{1;2}</f></c></row>'
    + filler + '<row r="1048576">' + value('XFD1048576', padding + 5) + '</row></sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createDeferredRichValueWorkbook({ withErrors = true, padding = 36_000, prefixed = false,
  storedValues = false } = {}) {
  const zip = await JSZip.loadAsync(await createRichErrorWorkbook({ prefixed, large: true, padding, storedValues }));
  const dynamic = '<sheet name="Dynamic" sheetId="2" r:id="dynamic"/>';
  const workbook = `<workbook><sheets>${dynamic}${withErrors ? '<sheet name="Errors" sheetId="1" r:id="sheet"/>' : ''}</sheets></workbook>`;
  zip.file('xl/workbook.xml', workbook);
  const path = 'xl/_rels/workbook.xml.rels';
  const relationships = await zip.file(path).async('string');
  zip.file(path, relationships.replace('</Relationships>', '<Relationship Id="dynamic" Target="worksheets/dynamic.xml"/></Relationships>'));
  if (!withErrors) zip.remove('xl/worksheets/rows.xml');
  zip.file('xl/worksheets/dynamic.xml', '<worksheet><sheetFormatPr defaultColWidth="18"/><sheetData>'
    + '<row r="1"><c r="A1" cm="1"><f t="array" ref="A1:A2">_xlfn.SEQUENCE(2,1,17)</f><v>17</v></c></row>'
    + '<row r="1048576"><c r="XFD1048576"><f>SUM(A1#)</f></c></row></sheetData></worksheet>');
  if (storedValues) {
    const values = 'xl/custom/error-values.xml';
    zip.file(values, await zip.file(values).async('uint8array'), { compression: 'STORE' });
    // Keep the initial ZIP directory read from overlapping the rich-value payload.
    zip.comment = ' '.repeat(65_535);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createWorksheetBatchWorkbook(rowCount = 6400, {
  forceGeneral = false, sheetDataAttributes = ' custom="a>b"', extraInlineRuns = false
} = {}) {
  const zip = new JSZip(), date = new Date('2020-01-01T00:00:00Z');
  const add = (name, xml) => zip.file(name, xml, { date });
  add('xl/workbook.xml', '<workbook><sheets><sheet name="Batches" sheetId="1" r:id="rows"/></sheets></workbook>');
  add('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rows" Target="worksheets/rows.xml"/></Relationships>');
  add('xl/styles.xml', '<styleSheet><fonts><font><name val="Arial"/></font><font><name val="Courier New"/></font></fonts>'
    + '<cellXfs><xf/><xf fontId="1" numFmtId="2"/></cellXfs></styleSheet>');
  const first = '<row r="1"><c r="A1"><v>2</v></c><c r="B1" t="inlineStr"><is><r><rPr><b/></rPr>'
    + '<t>North &amp; 南</t></r><r><t xml:space="preserve"> branch</t></r></is></c>'
    + '<c r="C1"><f t="shared" si="7"/></c>'
    + (extraInlineRuns ? '<c r="D1" t="inlineStr"><is><r><rPr><i/></rPr><t>First detail</t></r></is></c>' : '') + '</row>';
  const rows = Array.from({ length: rowCount - 1 }, (_, index) => {
    const r = index + 2;
    if (r === 17) return '<row r="17" hidden="1" ht="22" customHeight="1"/>';
    const attributes = r === 4000 ? '' : ` r="${r}"`;
    const label = r % 29 === 0 ? 'East &amp; West' : 'East and West';
    return `<row${attributes}><c r="A${r}"><v>${r}</v></c><c r="B${r}" t="inlineStr"><is><t>${label} ${r}</t></is></c>`
      + `<c r="D${r}" s="1"><f>A${r}*2</f><v>${r * 2}</v></c><c r="E${r}" t="b"><v>1</v></c></row>`;
  });
  const last = '<row r="1048576"><c r="A1048576"><v>12</v></c>'
    + '<c r="C1048576"><f t="shared" si="7" ref="C1:C1048576">A1048576*2</f></c>'
    + (extraInlineRuns ? '<c r="E1048576" t="inlineStr"><is><r><rPr><b/><color rgb="FF336699"/></rPr><t>Last &amp; 南</t></r></is></c>' : '')
    + `<c r="XFD1048576" s="1"><f>A1+A${rowCount}+C1+C1048576</f></c></row>`;
  add('xl/worksheets/rows.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<sheetFormatPr defaultColWidth="14"/><cols><col min="2" max="2" width="20" style="1"/></cols>'
    + `<sheetData${sheetDataAttributes}>` + (forceGeneral ? '<!-- full worksheet parser -->' : '')
    + first + rows.join('\r\n') + last + '</sheetData>'
    + '<mergeCells><mergeCell ref="B1:B2"/></mergeCells></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createImplicitCoordinateWorkbook({ omit = true, large = false, mixed = false, prefixed = false } = {}) {
  const zip = new JSZip();
  const row = (index, cells, implicit = false, attrs = '') =>
    `<row${omit && implicit ? '' : ` r="${index}"`}${attrs}>${cells}</row>`;
  const cell = (ref, value, implicit = false, attrs = '') =>
    `<c${omit && implicit ? '' : ` r="${ref}"`}${attrs}>${value}</c>`;
  const value = number => `<v>${number}</v>`;
  const filler = large ? Array.from({ length: 14_000 }, (_, offset) => {
    const index = offset + 11;
    const second = mixed && offset === 2
      ? cell(`B${index}`, '<is><t>East &amp; West</t></is>', true, ' t="inlineStr"')
      : cell(`B${index}`, value(index * 2), true);
    return row(index, cell(`A${index}`, value(index), true) + second, true);
  }).join('') : '';
  const data = '<worksheet><sheetFormatPr defaultRowHeight="15"/><sheetData>'
    + row(1, cell('A1', value(2), true) + (omit ? '<c> \r\n </c>' : '<c r="B1"/>') + cell('C1', value(6), true)
      + cell('E1', value(3)) + cell('F1', value(0), true, ' t="s"'), true)
    + row(9, cell('A9', value(4)), false, ' hidden="1"')
    + row(10, cell('A10', value(10), true) + cell('C10', value(8)) + cell('D10', value(12), true, ' s="1"'), true, ' ht="24" customHeight="1"')
    + filler + row(1048575, cell('XFC1048575', value(21)))
    + row(1048576, cell('XFC1048576', value(20)) + cell('XFD1048576', value(22), true), true)
    + '</sheetData><mergeCells><mergeCell ref="F1:G1"/></mergeCells></worksheet>';
  const summary = '<worksheet><sheetData>'
    + row(1, cell('A1', '<f>SUM(Data!A1:F1,Data!A9:A10,Data!D10,Data!XFD1048576)</f>', true), true)
    + row(4, cell('C4', value(5)) + cell('D4', '<f t="shared" si="1" ref="D4:D5">ROW()+C4</f>', true))
    + row(5, cell('C5', value(7)) + cell('D5', '<f t="shared" si="1"/>', true), true)
    + '</sheetData></worksheet>';
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Data" sheetId="1" r:id="data"/>'
    + '<sheet name="Summary" sheetId="2" r:id="summary"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="data" Target="worksheets/data.xml"/>'
    + '<Relationship Id="summary" Target="worksheets/summary.xml"/></Relationships>');
  zip.file('xl/sharedStrings.xml', '<sst><si><t>Heading</t></si></sst>');
  zip.file('xl/styles.xml', '<styleSheet><fonts><font><name val="Arial"/></font></fonts>'
    + '<cellXfs><xf/><xf numFmtId="2"/></cellXfs></styleSheet>');
  zip.file('xl/worksheets/data.xml', prefixed ? prefixXmlElements(data) : data);
  zip.file('xl/worksheets/summary.xml', prefixed ? prefixXmlElements(summary) : summary);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
