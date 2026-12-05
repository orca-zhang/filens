import JSZip from 'jszip';
import { prefixXmlElements } from './worksheet-batches.mjs';

export const sharedStringsLastValue = '  Batch & 星表 ²';
export const deferredSharedString = 'Last & 星表';
export const oversizedSharedStringValue = 'Large & 星';
export const laterWorksheetBatch = 'Later worksheet batch';

export function oversizedSharedStringItem() {
  const emptyRun = '<r><rPr><rFont val="Courier New"/><b/><color rgb="FF336699"/><sz val="11"/></rPr><t/></r>';
  return '<si>' + emptyRun.repeat(13_000) +
    '<r><rPr><rFont val="Courier New"/><b/><color rgb="FF336699"/></rPr><t>Large &amp; 星</t></r></si>';
}

export async function createDeferredSharedStringsWorkbook({
  malformedTail = false, inlineFirst = false, plainInline = false, oversized = false, multipleBatches = false,
  tailDependency = true, prefixed = false, prefixedStrings = false, layoutAndFormulas = false, summaryFirst = false, paddingCount = 12_000
} = {}) {
  const zip = await JSZip.loadAsync(await createSharedStringsWorkbook(2));
  const padding = Array.from({ length: paddingCount }, (_, index) =>
    oversized && index === 0 ? oversizedSharedStringItem()
      : multipleBatches && index === paddingCount - 1 ? '<si><r><rPr><rFont val="Cambria"/></rPr><t>Late rich text</t></r></si>'
        : `<si><t>Catalog item ${index}: ${'A saved observation from the northern sky. '.repeat(5)}</t></si>`).join('');
  const strings = '<sst><si><t>First &amp; &#20013;</t></si>'
    + '<si><r><rPr><rFont val="Courier New"/><b/><color rgb="FF336699"/></rPr><t>Shared rich text</t></r></si>'
    + padding + '<si><t>Last &amp; 星表</t></si></sst>' + (malformedTail ? '<sst/>' : '');
  zip.file('xl/catalog-strings.xml', prefixedStrings ? prefixXmlElements(strings) : strings, { compression: 'STORE' });
  const first = inlineFirst ? '<c r="A1" t="inlineStr"><is><t>First &amp; &#20013;</t></is></c>' : '<c r="A1" t="s"><v>0</v></c>';
  const paddingCells = row => Array.from({ length: 12 }, (_, col) =>
    `<c r="X${String.fromCharCode(65 + col)}${row}" t="inlineStr"><is><t>${'x'.repeat(30_000)}</t></is></c>`).join('');
  const extraRows = multipleBatches ? `<row r="4">${paddingCells(4)}</row>`
    + '<row r="5"><c r="A5" t="s"><v>1</v></c><c r="B5" t="str"><f>"Later worksheet batch"</f><v>' + laterWorksheetBatch + '</v></c>'
    + '<c r="C5" t="inlineStr"><is><r><rPr><rFont val="Cambria"/></rPr><t>Inline Cambria</t></r></is></c>'
    + paddingCells(5) + '</row>' : '';
  const tailRow = layoutAndFormulas ? 12 : multipleBatches ? 6 : 4;
  const tailIndex = tailDependency ? paddingCount + 2 : 0;
  const inline = plainInline ? '<t>Inline plain text</t>' : '<r><rPr><rFont val="Georgia"/></rPr><t>Inline rich text</t></r>';
  let worksheet = '<worksheet><sheetFormatPr defaultColWidth="24"/><sheetData>'
    + `<row r="1">${first}<c r="B1"><f>1+2</f><v>17</v></c><c r="C1"><f>LEN(A${tailRow})</f></c></row>`
    + '<row r="2"><c r="A2" t="s"><v>1</v></c></row>'
    + `<row r="3"><c r="A3" t="inlineStr"><is>${inline}</is></c></row>`
    + extraRows + `<row r="${tailRow}"><c r="A${tailRow}" t="s"><v>${tailIndex}</v></c>`
    + (oversized ? '<c r="D4" t="s"><v>2</v></c>' : '') + (multipleBatches ? paddingCells(tailRow) : '') + '</row>'
    + `<row r="1048576"><c r="XFD1048576" t="s"><v>${tailIndex}</v></c></row>`
    + '</sheetData></worksheet>';
  if (layoutAndFormulas) worksheet = worksheet
    .replace('<sheetFormatPr ', '<sheetFormatPr zeroHeight="1" ')
    .replace('<row r="1">', '<row r="1" ht="24" customHeight="1">')
    .replace('<f>1+2</f>', '<f t="shared" si="0" ref="B1:B3">1+2</f>')
    .replace('<row r="2">', '<row r="2" hidden="1">')
    .replace('</c></row><row r="3">', '</c><c r="B2"><f t="shared" si="0"/><v>18</v></c></row><row r="3">')
    .replace('</c></row><row r="12">', '</c><c r="B3"><f t="shared" si="0"/></c>'
      + '<c r="C3"><f t="array" ref="C3:D10">1</f><v>1</v></c></row>'
      + '<row r="4"/><row r="10"/>'
      + '<row r="12" ht="36" customHeight="1">');
  zip.file('xl/worksheets/catalog.xml', prefixed ? prefixXmlElements(worksheet) : worksheet);
  if (summaryFirst) {
    const book = await zip.file('xl/workbook.xml').async('string');
    zip.file('xl/workbook.xml', book.replace('<sheets>', '<bookViews><workbookView activeTab="1"/></bookViews><sheets>'));
    zip.file('xl/worksheets/summary.xml', '<worksheet><sheetData>'
      + '<row r="1"><c r="A1"><v>42</v></c><c r="C1"><f>A1*2</f></c></row>'
      + '<row r="2"><c r="A2" t="inlineStr"><is><r><rPr><rFont val="Courier New"/><b/><color rgb="FF336699"/>'
      + '</rPr><t>Ready summary</t></r><r><rPr><rFont val="Verdana"/></rPr><t> in two fonts</t></r></is></c></row>'
      + '</sheetData><mergeCells count="1"><mergeCell ref="A2:C2"/></mergeCells></worksheet>');
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createUnusedSharedStringsWorkbook(paddingCount = 12_000) {
  const zip = await JSZip.loadAsync(await createDeferredSharedStringsWorkbook({ summaryFirst: true, paddingCount }));
  const stringsPath = 'xl/catalog-strings.xml';
  const strings = await zip.file(stringsPath).async('string');
  zip.file(stringsPath, strings.replace('</sst>', '<si><r><rPr><rFont val="Georgia"/></rPr><t>Unused font</t></r></si></sst>'),
    { compression: 'STORE' });
  zip.file('xl/worksheets/catalog.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr">'
    + '<is><r><rPr><rFont val="Courier New"/><b/></rPr><t>Inline catalog</t></r></is></c>'
    + '<c r="B1"><f>Summary!A1+1</f></c></row>'
    + '<row r="1048576"><c r="XFD1048576" t="inlineStr"><is><t>Final &amp; 星</t></is></c></row></sheetData></worksheet>');
  // Keep the tail probe away from the string-table payload.
  zip.file('xl/unused-padding.bin', new Uint8Array(128 * 1024), { compression: 'STORE' });
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createSharedStringsWorkbook(count = 12_000, { forceGeneral = false, styled = false, prefixed = false, strict = false } = {}) {
  const zip = new JSZip(), date = new Date('2020-01-01T00:00:00Z');
  const items = Array.from({ length: count }, (_, index) =>
    `<si><t>Catalog entry ${index}: observations collected by the observatory across several seasons and viewing conditions.</t></si>`);
  items[0] = '<si><t xml:space="preserve">  Northern sky &#x2605;  </t></si>';
  items[1] = '<si/>';
  items[count - 1] = '<si><r><t xml:space="preserve">  Batch &amp; </t></r>'
    + '<r><rPr><rFont val="Courier New"/><b/><color rgb="FF336699"/></rPr><t>星表 </t></r>'
    + '<r><rPr><vertAlign val="superscript"/></rPr><t>²</t></r><rPh sb="0" eb="5"><t>phonetic</t></rPh></si>';
  const rows = Array.from({ length: count - 1 }, (_, index) => {
    const row = index + 1;
    return `<row r="${row}"><c r="A${row}" t="s"><v>${index}</v></c></row>`;
  }).join('');
  const relationshipNamespace = strict ? 'http://purl.oclc.org/ooxml/officeDocument/relationships'
    : 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files = {
    'xl/workbook.xml': '<workbook>' + (styled ? '<workbookPr date1904="1"/>' : '')
      + '<sheets><sheet name="Catalog" sheetId="1" r:id="rId1"/><sheet name="Summary" sheetId="2" r:id="rId2"/></sheets>'
      + (styled ? '<definedNames><definedName name="CatalogTail">Catalog!$XFD$1048576</definedName></definedNames>' : '')
      + '</workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/catalog.xml"/>'
      + '<Relationship Id="rId2" Target="worksheets/summary.xml"/>'
      + `<Relationship Id="rId3" Type="${relationshipNamespace}/sharedStrings" Target="catalog-strings.xml"/></Relationships>`,
    'xl/catalog-strings.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n'
      + `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${count + 1}" uniqueCount="${count}">`
      + (forceGeneral ? '<!-- shared string table using the general parser -->' : '') + items.join('\r\n') + '</sst>\n',
    'xl/worksheets/catalog.xml': '<worksheet><sheetData>' + rows + '<row r="1048576">'
      + `<c r="XFD1048576" t="s"><v>${count - 1}</v></c></row></sheetData></worksheet>`,
    'xl/worksheets/summary.xml': '<worksheet><sheetData><row r="1">'
      + `<c r="A1" t="s"><v>${count - 1}</v></c>`
      + (styled ? '<c r="B1" s="1"><f>LEN(CatalogTail)</f></c>'
        : '<c r="B1"><f>LEN(Catalog!XFD1048576)</f></c>')
      + '</row></sheetData></worksheet>',
  };
  if (styled) {
    files['xl/styles.xml'] = '<styleSheet><fonts><font><name val="Arial"/></font>'
      + '<font><name val="Georgia"/><color rgb="FF123456"/></font></fonts>'
      + '<cellXfs><xf/><xf fontId="1" numFmtId="2"/></cellXfs></styleSheet>';
  }
  if (prefixed) {
    const namespace = strict ? 'http://purl.oclc.org/ooxml/spreadsheetml/main' : undefined;
    files['xl/workbook.xml'] = files['xl/workbook.xml']
      .replace('<workbook>', `<workbook xmlns:r="urn:foreign" xmlns:links="${relationshipNamespace}">`)
      .replace(/r:id="(rId[12])"/g, 'r:id="ignored" links:id="$1"');
    files['xl/_rels/workbook.xml.rels'] = prefixXmlElements(files['xl/_rels/workbook.xml.rels'],
      'http://schemas.openxmlformats.org/package/2006/relationships');
    for (const name of Object.keys(files)) {
      if (!name.endsWith('.rels')) files[name] = prefixXmlElements(files[name], namespace);
    }
  }
  for (const [name, contents] of Object.entries(files)) zip.file(name, contents, { date, createFolders: false });
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
