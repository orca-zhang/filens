import JSZip from 'jszip';

const escapeXml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const cell = (ref, value, type = 'str') => `<c r="${ref}" t="${type}"><v>${escapeXml(value)}</v></c>`;
const formula = (ref, expression, attrs = '', cached = '') =>
  `<c r="${ref}"${attrs}><f>${escapeXml(expression)}</f>${cached}</c>`;
const row = (index, ...cells) => `<row r="${index}">${cells.join('')}</row>`;
const worksheet = rows => `<worksheet><sheetFormatPr defaultColWidth="25"/><sheetData>${rows.join('')}</sheetData></worksheet>`;

export async function createTextFormulaWorkbook(date1904 = false) {
  const zip = new JSZip();
  const source = "'Data''s Text'!";
  zip.file('xl/workbook.xml', `<workbook><workbookPr date1904="${Number(date1904)}"/><sheets>
    <sheet name="Labels" sheetId="1" r:id="rId1"/><sheet name="Data's Text" sheetId="2" r:id="rId2"/>
    </sheets><definedNames><definedName name="Tags">${source}$A:$A</definedName>
    <definedName name="Pair">${source}$B$1:$C$2</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships>
    <Relationship Id="rId1" Target="worksheets/labels.xml"/>
    <Relationship Id="rId2" Target="worksheets/inputs.xml"/></Relationships>`);
  zip.file('xl/styles.xml', '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="0"><alignment wrapText="1"/></xf></cellXfs></styleSheet>');
  zip.file('xl/worksheets/labels.xml', worksheet([
    row(1, formula('A1', `TEXT(${source}D1,"mmmm d, yyyy")`),
      formula('B1', '_xlfn.TEXTJOIN(" · ",TRUE,Tags)'), formula('C1', '_xlfn.TEXTJOIN("|",FALSE,Pair)'),
      formula('D1', `_xlfn.FORMULATEXT(${source}E3)`), formula('E1', 'TEXT("1234.567","$#,##0.00")'),
      formula('F1', 'TEXT(DATE(1904,1,1),"0")')),
    row(2, formula('A2', 'TRIM("  sku   04  ")&CHAR(10)&TEXT(321,"00000")', ' s="1"'),
      formula('B2', '_xlfn.TEXTJOIN("|",TRUE,{"A","";"B","C"},TRUE,0)'),
      formula('C2', `_xlfn.TEXTJOIN(",",FALSE,${source}F:F)`),
      formula('D2', '_xlfn.FORMULATEXT(D2)'),
      formula('E2', 'TEXT(4.34,"# ???/???")', ' t="str"', '<v xml:space="preserve">4  17/50 </v>'),
      formula('F2', `_xlfn.FORMULATEXT(${source}G1)`),
      formula('G2', `_xlfn.TEXTJOIN(${source}H1:I1,TRUE,{"a","b","c","d"})`)),
    row(3, formula('A3', '_xlfn.TEXTBEFORE("alpha--beta",{"-","--"},-1)'),
      `<c r="B3"><f t="array" ref="B3:B5">_xlfn.TEXTAFTER(${source}J1:J3,{":",": "},,,,"missing")</f></c>`,
      formula('C3', '_xlfn.TEXTBEFORE("none",":")', ' t="str"', '<v>saved</v>')),
    row(6, formula('A6', `LOWER(MID(${source}J1,6,30))`), formula('B6', 'REPT("ab",16384)'),
      formula('C6', 'UPPER("uncached")', ' t="str"', '<v>saved</v>'),
      formula('D6', 'COUNTIF(XFC6:XFC1048576,"SKU:*")'),
      `<c r="XFC6"><f t="array" ref="XFC6:XFC1048576">UPPER(REPLACE(${source}J6:J1048576,1,0,"sku: "))</f></c>`),
    row(1048576, formula('XFD1048576', `_xlfn.TEXTJOIN(" | ",TRUE,Tags,TEXT(${source}D1048576,"0.00%"),_xlfn.TEXTBEFORE(${source}J1048576," / "))`))
  ]));
  zip.file('xl/worksheets/inputs.xml', worksheet([
    row(1, cell('A1', 'North'), cell('B1', 'R1C1'), cell('D1', '2024-02-29', 'd'), formula('G1', '1/0'),
      cell('H1', '/'), cell('I1', ':'), cell('J1', 'sku: Aurora')),
    row(2, cell('A2', 'South'), cell('C2', 'R2C2'), cell('D2', '1', 'n'),
      '<c r="E2"><f t="shared" si="0" ref="E2:E3">D2+1</f></c>', cell('J2', 'No separator')),
    row(3, cell('D3', '2', 'n'), '<c r="E3"><f t="shared" si="0"/></c>', cell('J3', '#DIV/0!', 'e')),
    row(1048576, cell('A1048576', 'Far'), formula('D1048576', '1/8'), cell('J1048576', 'Deep / Archive'))
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createUrlFormulaWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Results" sheetId="1" r:id="r1"/>'
    + '<sheet name="Inputs" sheetId="2" r:id="r2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r1" Target="worksheets/results.xml"/>'
    + '<Relationship Id="r2" Target="worksheets/inputs.xml"/></Relationships>');
  zip.file('xl/worksheets/results.xml', worksheet([
    row(1, '<c r="A1"><f t="shared" si="0" ref="A1:A2">_xlfn.ENCODEURL(Inputs!A1)</f></c>',
      '<c r="B1"><f t="array" ref="B1:B3">_xlfn.ENCODEURL(Inputs!A1:A3)</f></c>',
      formula('C1', '_xlfn.ENCODEURL("http://contoso.sharepoint.com/Finance/Profit and Loss Statement.xlsx")'),
      formula('D1', '_xlfn.ENCODEURL("Ignore this formula")', ' t="str"', '<v>Saved%20result</v>')),
    row(2, '<c r="A2"><f t="shared" si="0"/></c>'),
    row(1048576, formula('XFC1048576', 'INDEX(_xlfn.ENCODEURL(Inputs!A:A),1048576)'),
      formula('XFD1048576', 'HYPERLINK("https://example.invalid/?q="&_xlfn.ENCODEURL(Inputs!A1048576),"Open encoded link")'))
  ]));
  zip.file('xl/worksheets/inputs.xml', worksheet([
    row(1, cell('A1', 'North & café')), row(2, cell('A2', '東京/😀')), row(3, cell('A3', '#N/A', 'e')),
    row(1048576, cell('A1048576', 'A+B #1'))
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createUnicodeFormulaWorkbook(version, versionNamespace = 'http://schemas.microsoft.com/office/spreadsheetml/2024/workbookCompatibilityVersion') {
  const zip = new JSZip();
  const compatibility = version === undefined ? '' : `<extLst><ext uri="{D14903EA-33C4-47F7-8F05-3474C54BE107}">
    <compat:version xmlns:compat="${versionNamespace}" setVersion="${version}"/></ext></extLst>`;
  zip.file('xl/workbook.xml', `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
    <sheets><sheet name="Results" sheetId="1" r:id="rId1"/><sheet name="Inputs" sheetId="2" r:id="rId2"/></sheets>
    ${compatibility}</workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships>
    <Relationship Id="rId1" Target="worksheets/results.xml"/>
    <Relationship Id="rId2" Target="worksheets/inputs.xml"/>
    </Relationships>`);
  zip.file('xl/worksheets/results.xml', worksheet([
    row(1, formula('A1', 'LEN(Inputs!A1)'), formula('B1', 'LEFT(Inputs!A2,2)'),
      formula('C1', 'RIGHT("A😀",2)'), formula('D1', 'MID(Inputs!A2,2,2)'),
      formula('E1', 'REPLACE(Inputs!A2,2,2,"!")'), formula('F1', 'FIND("B",Inputs!A2,3)'),
      formula('G1', 'SEARCH("?b",Inputs!A2,2)')),
    row(2, '<c r="A2"><f t="shared" si="0" ref="A2:A3">LEN(Inputs!A1)</f></c>',
      '<c r="B2"><f t="array" ref="B2:B3">MID(Inputs!A1:A2,2,2)</f></c>',
      '<c r="C2"><f t="array" ref="C2:C3">_xlfn.UNICHAR(Inputs!B1:B2)</f></c>'),
    row(3, '<c r="A3"><f t="shared" si="0"/></c>'),
    row(1048576, formula('XFD1048576', 'LEN(Inputs!A1048576)&"|"&MID(Inputs!A1048576,2,2)'))
  ]));
  zip.file('xl/worksheets/inputs.xml', worksheet([
    row(1, cell('A1', '😀☀️'), cell('B1', 8364, 'n')), row(2, cell('A2', 'A😀B'), cell('B2', 128512, 'n')),
    row(1048576, formula('A1048576', '"A"&_xlfn.UNICHAR(B2)&"B"'))
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createLegacyCharacterWorkbook(application) {
  const zip = new JSZip();
  if (application) zip.file('docProps/app.xml', `<p:Properties xmlns:p="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
    <p:Application>${escapeXml(application)}</p:Application></p:Properties>`);
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Results" sheetId="1" r:id="r1"/>'
    + '<sheet name="Inputs" sheetId="2" r:id="r2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r1" Target="worksheets/results.xml"/>'
    + '<Relationship Id="r2" Target="worksheets/inputs.xml"/></Relationships>');
  zip.file('xl/worksheets/results.xml', worksheet([
    row(1, formula('A1', 'CHAR(128)'), formula('B1', 'CODE("€")'), formula('C1', 'CODE(CHAR(157))')),
    row(2, '<c r="A2"><f t="shared" si="0" ref="A2:A3">CHAR(Inputs!A1)</f></c>',
      '<c r="B2"><f t="array" ref="B2:D2">CHAR({128,130,0})</f></c>'),
    row(3, '<c r="A3"><f t="shared" si="0"/></c>',
      '<c r="B3"><f t="array" ref="B3:D3">CODE({"€","Z",#N/A})</f></c>'),
    row(1048576, formula('XFC1048576', 'INDEX(CODE(CHAR(Inputs!A:A+128)),1048576)'),
      formula('XFD1048576', 'CHAR(Inputs!A1048576+128)'))
  ]));
  zip.file('xl/worksheets/inputs.xml', worksheet([
    row(1, cell('A1', 130, 'n')),
    row(2, cell('A2', 128, 'n')),
    row(1048576, cell('A1048576', 2, 'n'))
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createNumberToTextWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Results" sheetId="1" r:id="r1"/>'
    + '<sheet name="Inputs" sheetId="2" r:id="r2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r1" Target="worksheets/results.xml"/>'
    + '<Relationship Id="r2" Target="worksheets/inputs.xml"/></Relationships>');
  zip.file('xl/worksheets/results.xml', worksheet([
    row(1, formula('A1', 'FIXED(1234.567,-1)'), formula('B1', 'BAHTTEXT(21000001)'),
      formula('C1', 'FIXED(1,128)'), '<c r="D1"><f t="shared" si="0" ref="D1:D2">FIXED(Inputs!A1,2,TRUE)</f></c>'),
    row(2, '<c r="D2"><f t="shared" si="0"/></c>'),
    row(3, '<c r="A3"><f t="array" ref="A3:A5">FIXED(Inputs!A1:A3,2)</f></c>',
      '<c r="B3"><f t="array" ref="B3:B5">BAHTTEXT(Inputs!A1:A3)</f></c>'),
    row(1048576, formula('XFC1048576', 'INDEX(FIXED(Inputs!A:A,2,TRUE),1048576)'),
      formula('XFD1048576', 'BAHTTEXT(Inputs!A1048576)'))
  ]));
  zip.file('xl/worksheets/inputs.xml', worksheet([
    row(1, cell('A1', '1234.567', 'n')), row(2, cell('A2', '0.25', 'n')), row(3, cell('A3', '#N/A', 'e')),
    row(1048576, cell('A1048576', '1.0049999999999999', 'n'))
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createTextWidthWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Results" sheetId="1" r:id="r1"/>'
    + '<sheet name="Inputs" sheetId="2" r:id="r2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r1" Target="worksheets/results.xml"/>'
    + '<Relationship Id="r2" Target="worksheets/inputs.xml"/></Relationships>');
  zip.file('xl/worksheets/results.xml', worksheet([
    row(1, '<c r="A1"><f t="shared" si="0" ref="A1:A2">ASC(Inputs!A1)</f></c>',
      formula('B1', 'DBCS("A1 ｶﾞｯﾂﾎﾟｰｽﾞ")'), formula('C1', 'JIS("ｳﾞ")'),
      formula('D1', 'ASC("Ａ")', ' t="str"', '<v>Saved Ａ</v>')),
    row(2, '<c r="A2"><f t="shared" si="0"/></c>',
      '<c r="B2"><f t="array" ref="B2:D2">DBCS({"ｶﾞ","ﾊﾟ",#N/A})</f></c>'),
    row(1048576, formula('XFC1048576', 'INDEX(ASC(Inputs!A:A),1048576)'),
      formula('XFD1048576', 'DBCS(ASC(Inputs!A1048576))'))
  ]));
  zip.file('xl/worksheets/inputs.xml', worksheet([
    row(1, cell('A1', 'ＡＢＣ３ ガッツポーズ')),
    row(2, cell('A2', '―「ガ」。')),
    row(1048576, cell('A1048576', '商品Ａ９９、ガラス'))
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createByteTextWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Results" sheetId="1" r:id="r1"/>'
    + '<sheet name="Inputs" sheetId="2" r:id="r2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r1" Target="worksheets/results.xml"/>'
    + '<Relationship Id="r2" Target="worksheets/inputs.xml"/></Relationships>');
  zip.file('xl/worksheets/results.xml', worksheet([
    row(1, '<c r="A1"><f t="shared" si="0" ref="A1:A2">LENB(Inputs!A1)</f></c>',
      formula('B1', '"["&LEFTB(Inputs!A1,1)&"]"'), formula('C1', '"["&RIGHTB(Inputs!A1,2)&"]"'),
      formula('D1', '"["&MIDB(Inputs!A1,2,3)&"]"'), formula('E1', '"["&REPLACEB(Inputs!A1,2,3,"*")&"]"'),
      formula('F1', 'FINDB("Z",Inputs!A1)'), formula('G1', 'SEARCHB("?z",Inputs!A1)')),
    row(2, '<c r="A2"><f t="shared" si="0"/></c>',
      '<c r="B2"><f t="array" ref="B2:B3">MIDB(Inputs!A1:A2,2,1)</f></c>',
      formula('C2', 'LENB("uncached")', '', '<v>999</v>')),
    row(3, formula('C3', '"["&B3&"]"')),
    row(1048576, formula('XFC1048576', 'INDEX(LENB(Inputs!A:A),1048576)'),
      formula('XFD1048576', '"["&MIDB(Inputs!A1048576,2,2)&"]"'))
  ]));
  zip.file('xl/worksheets/inputs.xml', worksheet([
    row(1, cell('A1', 'Ａｶ中Z')),
    row(2, cell('A2', '汉國한頰')),
    row(1048576, cell('A1048576', '中A'))
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
