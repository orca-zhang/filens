import JSZip from 'jszip';

export async function createWideColumnWorkbook(rtl = false) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Wide" sheetId="1" r:id="s1"/>'
    + '<sheet name="Other" sheetId="2" r:id="s2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/>'
    + '<Relationship Id="s2" Target="worksheets/s2.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><fonts><font><name val="Courier New"/><sz val="24"/></font></fonts>'
    + '<cellXfs><xf fontId="0"/><xf fontId="0" applyAlignment="1"><alignment horizontal="right"/></xf>'
    + '<xf fontId="0" applyAlignment="1"><alignment horizontal="centerContinuous"/></xf></cellXfs></styleSheet>');
  const value = (ref, text, style = 0) => `<c r="${ref}" s="${style}" t="inlineStr"><is><t>${text}</t></is></c>`;
  const centered = ['A', 'B', 'C', 'D'].flatMap(letter => Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', suffix => `L${letter}${suffix}`));
  zip.file('xl/worksheets/s1.xml', `<worksheet><sheetViews><sheetView rightToLeft="${Number(rtl)}">
    <pane xSplit="1" state="frozen" topLeftCell="B1"/></sheetView></sheetViews>
    <cols><col min="1" max="1" width="6" customWidth="1"/>
    <col min="2" max="16384" width="254" customWidth="1"/></cols><sheetData>
    <row r="1">${value('A1', 'Start')}${value('B1', 'First wide cell')}${value('XFD1', 'Final column', rtl ? 0 : 1)}</row>
    <row r="2" ht="15" customHeight="1">${value('LAA2', 'Center Across', 2)}${centered.slice(1).map(column => `<c r="${column}2" s="2"/>`).join('')}</row>
    <row r="3">${value('LAA3', 'Center Across', 2)}${centered.slice(1).map(column => `<c r="${column}3" s="2"/>`).join('')}</row>
    <row r="1048575">${value('XFC1048575', 'Merged at the end', rtl ? 0 : 1)}</row>
    <row r="1048576">${value('A1048576', 'Pinned')}${value('XFD1048576', 'Last cell', rtl ? 0 : 1)}</row>
    </sheetData><mergeCells><mergeCell ref="XFC1048575:XFD1048575"/></mergeCells></worksheet>`);
  zip.file('xl/worksheets/s2.xml', '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

// The proportional "1" advances by 210 units. OpenType tnum replaces it with an 800-unit digit.
export const tabularDigitFont = 'd09GRgABAAAAAAMwAAsAAAAAA9AAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAABHU1VCAAAC+AAAADgAAABEuQHB/E9TLzIAAAF4AAAALgAAAGBFAEOhY21hcAAAAcAAAAA8AAAASAB4AMJnbHlmAAACDAAAAEkAAAB8jI2CImhlYWQAAAEIAAAANgAAADYwlxWkaGhlYQAAAUAAAAAdAAAAJAZCAndobXR4AAABqAAAABYAAAAWB+kAZGxvY2EAAAH8AAAADgAAAA4AbwBWbWF4cAAAAWAAAAAYAAAAIAAIAAZuYW1lAAACWAAAAH4AAADPgUL43HBvc3QAAALYAAAAIAAAADbP+Tb2AAEAAAABAAAnSp3GXw889QADA+gAAAAA5zBpDgAAAADnMGkOABkAAAMHAqgAAAADAAIAAAAAAAB4nGNgZGBgVvhvASIZJBkkmdkZgCIogBUAMVIBwQAAAHicY2BkYGBgY2BhANEMDEwMaAAAAX4AD3icY2BmvMw4gYGVgYWBMGBE5tgDAZBSYDBkVvhvwcDArMBwAk29AgMjAOfiBSYAAAH0ABkA+gAAAPAAGQDSABkDIAAZABkAAHicY2BgYGJgYGAGYhEgyQimWRhMgDQHEILkFBj0GAz//4eyDP7////w/xUgD6SWAaiWgYGVgRkA5RQJNQAAAA0ADQAYACQAMQA+AAB4nGNgZJBkYGC8zbSCgZmBwVhRUFGS8dA/OyCXASzDcJ1hGljG2FRZct++aVDRnVD1xoLKkgsWwFUzsyOZw/TurxBeGQAtUBWuAAAAeJxVir0KwjAURk9aibjUSUfJbOlLlFJwceji3CGEQCeTvr83P6B+w73nnvsBmieKFMU5z5SGo1yFNReutKjDScyNvnJDx6Oy5s5rtCGa2UczeedjWKzbt/WdrMjihioZsQQihhmf9yTbZQ4s8nXsbKx8u6X52xv+mx+55yKEAAB4nGNgYsAP2ICYmUGQQYSRiUGYPT8vVa8kMQkADycC9XicY2BkYGDgYpBj0GFgdHHzCWHgYGABijD8/88AkmEsySvNBYoxQHhAOQjNAcRsQAyCzADsdQV2';

export async function createTabularBestFitWorkbook({ unformatted = false, manual = false, shrink = false } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Numeric Width" sheetId="1" r:id="s1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0.00?"/></numFmts>'
    + '<fonts><font><sz val="11"/></font><font><name val="Best Fit Digits"/><sz val="12"/></font></fonts>'
    + `<cellXfs><xf fontId="0"/><xf fontId="1" applyFont="1"${unformatted ? '' : ' numFmtId="164" applyNumberFormat="1"'}`
    + (shrink ? ' applyAlignment="1"><alignment horizontal="right" shrinkToFit="1"/></xf>' : '/>') + '</cellXfs></styleSheet>');
  const rows = Array.from({ length: 350 }, (_, index) => {
    const row = index + 1;
    return `<row r="${row}"><c r="A${row}" s="1"><v>1111111111.11</v></c></row>`;
  });
  const width = manual || shrink ? 'width="20"' : 'width="6" bestFit="1"';
  const last = shrink ? '<col min="16384" max="16384" width="20" customWidth="1"/>' : '';
  if (shrink) rows.push('<row r="1048576"><c r="XFD1048576" s="1"><v>1111111111.11</v></c></row>');
  zip.file('xl/worksheets/s1.xml', `<worksheet><cols><col min="1" max="1" ${width} customWidth="1"/>${last}</cols>`
    + '<sheetData>' + rows.join('') + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createRichTextBestFitWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Rich Best Fit" sheetId="1" r:id="s1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/>'
    + '<Relationship Id="strings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="strings.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><fonts><font><sz val="11"/></font></fonts><cellXfs><xf fontId="0"/></cellXfs></styleSheet>');
  zip.file('xl/strings.xml', '<sst><si><r><t>Normal label </t></r><r><rPr><sz val="40"/><b val="1"/></rPr><t>large rich text</t></r>'
    + '<rPh sb="0" eb="28"><t>' + 'extremely-long-phonetic-reading-'.repeat(8) + '</t></rPh></si></sst>');
  zip.file('xl/worksheets/s1.xml', '<worksheet><cols><col min="1" max="1" width="6" customWidth="1" bestFit="1"/></cols>'
    + '<sheetData><row r="1"><c r="A1" t="s" ph="1"><v>0</v></c></row></sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createBestFitWorkbook(rtl = false, { delayedGrowth = false } = {}) {
  const zip = new JSZip();
  const names = ['Best Fit', 'Formula View', ...(delayedGrowth ? ['Late Growth'] : [])];
  zip.file('xl/workbook.xml', '<workbook><sheets>' + names.map((name, index) =>
    `<sheet name="${name}" sheetId="${index + 1}" r:id="s${index + 1}"/>`).join('') + '</sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + names.map((_, index) =>
    `<Relationship Id="s${index + 1}" Target="worksheets/s${index + 1}.xml"/>`).join('') + '</Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="&quot;€&quot;#,##0.00_)"/>'
    + '<numFmt numFmtId="165" formatCode="0.0"/></numFmts>'
    + '<fonts><font><sz val="11"/></font></fonts><cellXfs><xf fontId="0"/><xf fontId="0" numFmtId="164" applyNumberFormat="1"/>'
    + '<xf fontId="0" applyAlignment="1"><alignment shrinkToFit="1"/></xf>'
    + '<xf fontId="0" applyAlignment="1"><alignment wrapText="1"/></xf><xf fontId="0" numFmtId="165"/>'
    + '<xf fontId="0" applyAlignment="1"><alignment horizontal="right" indent="2"/></xf></cellXfs>'
    + '<dxfs><dxf><numFmt numFmtId="166" formatCode="[Blue]&quot;€&quot;#,##0.00_)"/></dxf></dxfs></styleSheet>');

  const column = (from, bestFit = true) =>
    `<col min="${from}" max="${from}" width="6" customWidth="1"${bestFit ? ' bestFit="true"' : ''}/>`;
  const number = (ref, value, format = 1) => `<c r="${ref}" s="${format}"><v>${value}</v></c>`;
  const formula = (ref, value) => `<c r="${ref}" s="1"><f>${value}</f></c>`;
  const long = 9876543210123.5;
  zip.file('xl/worksheets/s1.xml', `<worksheet><sheetViews><sheetView rightToLeft="${Number(rtl)}">`
    + (rtl ? '<pane xSplit="1" state="frozen" topLeftCell="B1"/>' : '') + '</sheetView></sheetViews>'
    + '<sheetFormatPr defaultRowHeight="15" defaultColWidth="14"/><cols>'
    + [column(1), column(2, false), column(2), column(3), column(4), column(5), column(7),
      '<col min="8" max="8" width="14" hidden="1"/>', column(9), column(23), column(16383), column(16384)].join('')
    + '</cols><sheetData>'
    + '<row r="1">' + number('A1', long) + number('B1', long)
    + formula('C1', 'IF(DAY(TODAY())=2,9876543210123.5,2)')
    + '<c r="D1" t="inlineStr"><is><t>98765432101234567890123</t></is></c>'
    + number('E1', 123456789, 2)
    + '</row><row r="2"><c r="C2" s="3" t="inlineStr"><is><t>Columns grow and wrapped text uses the new width.</t></is></c>'
    + number('G2', long) + number('I2', long) + '</row>'
    + '<row r="1048200">' + number('XFC1048200', long, 5) + '</row>'
    + '<row r="1048576">' + number('W1048576', long) + '<c r="XFD1048576" s="4"><f>XFC1048200</f></c>'
    + '</row></sheetData><mergeCells><mergeCell ref="G2:H2"/><mergeCell ref="XFC1048200:XFC1048576"/></mergeCells>'
    + '<conditionalFormatting sqref="I2"><cfRule type="dataBar" priority="1"><dataBar showValue="0">'
    + '<cfvo type="min"/><cfvo type="max"/><color rgb="FF4472C4"/></dataBar></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="XFC1048200"><cfRule type="expression" priority="2" dxfId="0"><formula>TRUE</formula>'
    + '</cfRule></conditionalFormatting></worksheet>');
  zip.file('xl/worksheets/s2.xml', '<worksheet><sheetViews><sheetView showFormulas="1"/></sheetViews>'
    + '<cols>' + column(1) + '</cols><sheetData><row r="1">' + number('A1', long)
    + formula('B1', 'A1*2') + '</row></sheetData></worksheet>');
  if (delayedGrowth) {
    const wrapped = ref => `<c r="${ref}" s="3" t="inlineStr"><is><t>Measured wrapped content across an offscreen row.</t></is></c>`;
    zip.file('xl/worksheets/s3.xml', '<worksheet><sheetFormatPr defaultRowHeight="15"/><cols>'
      + column(1) + column(2, false) + '</cols><sheetData>'
      + `<row r="2">${wrapped('B2')}</row><row r="3">${wrapped('A3')}</row>`
      + `<row r="360">${number('A360', long)}</row><row r="1000">${number('B1000', 1, 0)}</row>`
      + '</sheetData></worksheet>');
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
