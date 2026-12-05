import JSZip from 'jszip';

const rates = "'Rates O''Brien'!";
const span = "'Rates O''Brien:Summary'!A1";
const relationship = (id, kind, target) =>
  `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="${target}"/>`;
const row = (index, ...cells) => `<row r="${index}">${cells.join('')}</row>`;
const formula = (ref, value, attributes = '', cache = '') => `<c r="${ref}"><f${attributes}>${value}</f>${cache}</c>`;
const worksheet = rows => `<worksheet><sheetData>${rows.join('')}</sheetData></worksheet>`;

export async function createSheetInfoWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><sheets><sheet name="Summary" sheetId="9" r:id="summary"/>
    <sheet name="Gap" sheetId="14"/><sheet name="Chart" sheetId="2" r:id="chart"/>
    <sheet name="Rates O&apos;Brien" sheetId="4" state="veryHidden" r:id="rates"/>
    </sheets><definedNames><definedName name="NamedSpan">${span}</definedName>
    <definedName name="LocalCell" localSheetId="3">$A$1</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + [
    relationship('rates', 'worksheet', 'worksheets/rates.xml'),
    relationship('summary', 'worksheet', 'worksheets/summary.xml'),
    relationship('chart', 'chartsheet', 'chartsheets/chart.xml')
  ].join('') + '</Relationships>');
  zip.file('xl/chartsheets/chart.xml', '<chartsheet/>');
  zip.file('xl/worksheets/rates.xml', worksheet([row(1,
    formula('A1', '1/0'), formula('B1', 'SHEET()'), formula('C1', 'SHEET(LocalCell)')
  )]));
  zip.file('xl/worksheets/summary.xml', worksheet([
    row(1, formula('A1', '_xlfn.SHEET()'), formula('B1', '_xlfn.SHEETS()'), formula('C1', 'SHEET("chart")'),
      formula('D1', 'SHEET("rates o\'brien")'), formula('E1', `SHEET(${rates}A1)`)),
    row(2, formula('A2', 'SHEETS(NamedSpan)'), formula('B2', `SHEET(${span})`),
      formula('C2', `SHEETS((A1,A2,${rates}A1))`), formula('D2', `SHEET(${rates}LocalCell)`),
      formula('E2', `SHEETS(${rates}A:A)`)),
    row(3, formula('A3', 'SHEET(MissingName)'), formula('B3', 'SHEETS(12)'), formula('C3', 'SHEET("missing")'),
      formula('D3', 'SHEETS(1/0)'), formula('E3', 'SHEET(Missing!A1)'), formula('F3', 'SHEETS(A1,A2)')),
    row(4, formula('A4', 'SHEET(A1)', ' t="shared" si="0" ref="A4:B4"'),
      '<c r="B4"><f t="shared" si="0"/></c>', formula('C4', 'SHEETS()', ' t="array" ref="C4:D4"'),
      '<c r="D4"/>', formula('E4', 'SHEET()', '', '<v>99</v>')),
    row(1048576, formula('XFD1048576', 'SHEET("Chart")*10+SHEETS(NamedSpan)'))
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createCellWidthWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Summary" sheetId="1" r:id="summary"/>'
    + '<sheet name="Widths" sheetId="2" r:id="widths"/></sheets>'
    + '<definedNames><definedName name="SourceRange">Widths!$F$1:$H$3</definedName></definedNames></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + [
    relationship('summary', 'worksheet', 'worksheets/summary.xml'),
    relationship('widths', 'worksheet', 'worksheets/widths.xml'),
    relationship('metadata', 'sheetMetadata', 'metadata.xml')
  ].join('') + '</Relationships>');
  zip.file('xl/metadata.xml', '<metadata xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray">'
    + '<metadataTypes><metadataType name="XLDAPR" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR">'
    + '<bk><extLst><ext><xda:dynamicArrayProperties fDynamic="1"/></ext></extLst></bk></futureMetadata>'
    + '<cellMetadata><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>');
  zip.file('xl/worksheets/summary.xml', worksheet([
    row(1, formula('A1', 'CELL("width",Widths!A1)', ' t="shared" si="0" ref="A1:D1"'),
      ...['B', 'C', 'D'].map(col => `<c r="${col}1"><f t="shared" si="0"/></c>`),
      formula('E1', 'N(CELL("width",Widths!D1)&gt;0)'), formula('F1', 'N(CELL("width",Widths!C1)&gt;0)')),
    row(2, formula('A2', 'INDEX(CELL("width",Widths!B1),1,2)'), formula('B2', 'INDEX(CELL("width",Widths!C1),1,2)'),
      formula('C2', 'CELL("width",SourceRange)'), formula('D2', 'INDEX(CELL("width",Widths!H1),1,2)'),
      formula('E2', 'CELL("width",Missing!A1)'), formula('F2', 'CELL("width",Widths!A1)', '', '<v>99</v>')),
    row(3, '<c r="A3" cm="1"><f t="array" ref="A3:B3">CELL("width",Widths!F1)</f></c>',
      '<c r="B3"/>', formula('C3', 'INDEX(A3#,1,2)'),
      formula('E3', 'CELL("width",Widths!C1)', ' t="array" ref="E3:F3"'), '<c r="F3"/>'),
    row(1048576, formula('XFD1048576', 'CELL("width",Widths!XFD1048576)'))
  ]));
  zip.file('xl/worksheets/widths.xml', '<worksheet><sheetViews><sheetView showFormulas="1"/></sheetViews>'
    + '<sheetFormatPr defaultColWidth="9.140625"/><cols>'
    + '<col min="1" max="1" width="16.7109375" customWidth="1"/><col min="2" max="2" width="9.140625" customWidth="1"/>'
    + '<col min="3" max="3" width="9.140625" customWidth="0"/><col min="4" max="4" width="12.7109375" hidden="1" customWidth="1"/>'
    + '<col min="6" max="6" width="12.28515625" bestFit="1"/><col min="8" max="8" width="8.7109375"/>'
    + '<col min="16384" max="16384" width="22.7109375" customWidth="1"/></cols>'
    + '<sheetData>' + row(1, formula('A1', '1/0')) + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createCellFormatWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Summary" sheetId="1" r:id="summary"/>'
    + '<sheet name="Formats" sheetId="2" r:id="formats"/></sheets>'
    + '<definedNames><definedName name="StyledRange">Formats!$A$1:$F$1</definedName></definedNames></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + [
    relationship('summary', 'worksheet', 'worksheets/summary.xml'),
    relationship('formats', 'worksheet', 'worksheets/formats.xml')
  ].join('') + '</Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><numFmts>'
    + '<numFmt numFmtId="164" formatCode="(0.###)"/><numFmt numFmtId="165" formatCode="0.00%;[Blue]0.00%"/>'
    + '<numFmt numFmtId="166" formatCode="0.000E+00"/><numFmt numFmtId="167" formatCode="mm/dd"/>'
    + '<numFmt numFmtId="168" formatCode="#,###.####"/><numFmt numFmtId="169" formatCode="# ??/16"/>'
    + '</numFmts><cellXfs>' + [0, 6, 164, 165, 166, 167, 168, 169].map(numFmtId => `<xf numFmtId="${numFmtId}"/>`).join('')
    + '</cellXfs></styleSheet>');
  zip.file('xl/worksheets/summary.xml', worksheet([
    row(1, formula('A1', 'CELL("format",Formats!A1)', ' t="shared" si="0" ref="A1:F1"'),
      ...['B', 'C', 'D', 'E', 'F'].map(col => `<c r="${col}1"><f t="shared" si="0"/></c>`)),
    row(2, formula('A2', 'CELL("format",StyledRange)'), formula('B2', 'CELL("format",INDEX(StyledRange,1,2))'),
      formula('C2', 'CELL("COLOR",Formats!C1)'), formula('D2', 'CELL("parentheses",Formats!B1)'),
      formula('E2', 'CELL("parentheses",Formats!A1)'), formula('F2', 'CELL("color",Formats!B1)')),
    row(3, formula('A3', 'CELL("format",Formats!Z3)'), formula('B3', 'CELL("format",Formats!Z4)'),
      formula('C3', 'CELL("format",Formats!Z5)'), formula('D3', 'CELL("format",Formats!G1)'),
      formula('E3', 'CELL("format",Formats!A1)', '', '<v>99</v>'), formula('F3', 'CELL("format",12)'),
      formula('G3', 'CELL("format",Formats!H1)')),
    row(1048576, formula('XFD1048576', 'CELL("format",Formats!XFD1048576)'))
  ]));
  zip.file('xl/worksheets/formats.xml', '<worksheet><cols><col min="26" max="26" style="2"/></cols><sheetData>'
    + row(1, ...['A', 'B', 'C', 'D', 'E', 'F'].map((col, index) => `<c r="${col}1" s="${index + 1}"><v>1</v></c>`),
      '<c r="G1" s="1"><f>1/0</f></c>', '<c r="H1" s="7"><v>0.5</v></c>')
    + '<row r="4" s="5" customFormat="1"/>' + row(5, '<c r="Z5" s="0"><v>5</v></c>')
    + row(1048576, '<c r="XFD1048576" s="3"/>') + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createCellValueInformationWorkbook() {
  const zip = new JSZip();
  const source = "'Source Data'!";
  const cell = (info, ref) => `CELL("${info}",${source}${ref})`;
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Summary" sheetId="1" r:id="summary"/>'
    + '<sheet name="Source Data" sheetId="2" r:id="source"/></sheets>'
    + '<definedNames><definedName name="WholeSheet">\'Source Data\'!$A$1:$XFD$1048576</definedName></definedNames></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + [
    relationship('summary', 'worksheet', 'worksheets/summary.xml'),
    relationship('source', 'worksheet', 'worksheets/source.xml'),
    relationship('metadata', 'sheetMetadata', 'metadata.xml')
  ].join('') + '</Relationships>');
  zip.file('xl/metadata.xml', '<metadata xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray">'
    + '<metadataTypes><metadataType name="XLDAPR" cellMeta="1"/></metadataTypes>'
    + '<futureMetadata name="XLDAPR"><bk><extLst><ext><xda:dynamicArrayProperties fDynamic="1"/></ext></extLst></bk></futureMetadata>'
    + '<cellMetadata><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>');
  zip.file('xl/worksheets/summary.xml', worksheet([
    row(1, formula('A1', `CELL("ROW",${source}XFC1048576:XFD1048576)`),
      formula('B1', 'CELL("col",INDEX(WholeSheet,1048576,16384))'), formula('C1', 'CELL("contents",WholeSheet)'),
      formula('D1', cell('contents', 'B1'), ' t="shared" si="0" ref="D1:G1"'),
      ...['E','F','G'].map(col => `<c r="${col}1"><f t="shared" si="0"/></c>`)),
    row(2, ...['A', 'B', 'C', 'D', 'E', 'F', 'H'].map((col, index) =>
      formula(String.fromCharCode(65 + index) + '2', cell('type', col + '1')))),
    row(3, formula('A3', cell('contents','F1')), formula('B3', cell('contents','H1')),
      formula('C3', 'CELL("row",Missing!A1)'), formula('D3', 'CELL("contents",17)'),
      formula('E3', cell('contents','B1'), '', '<v>99</v>'), formula('F3', cell('type','XFD1048575'))),
    row(4, formula('A4', cell('type','J1')), formula('B4', cell('contents','J1')),
      formula('C4', cell('type','J2')), formula('D4', cell('type','H2'))),
    row(1048576, formula('XFD1048576', cell('contents','XFD1048576')))
  ]).replace('<worksheet>', '<worksheet><cols><col min="1" max="2" width="18" customWidth="1"/></cols>'));
  zip.file('xl/worksheets/source.xml', worksheet([
    row(1, '<c r="A1" t="inlineStr"><is><t>SKU-007</t></is></c>', '<c r="B1"><v>12.5</v></c>',
      '<c r="C1" t="b"><v>1</v></c>', '<c r="D1" t="e"><v>#N/A</v></c>', '<c r="E1"/>',
      formula('F1','"Formula text"'), formula('G1','{"Head","Tail"}', ' t="array" ref="G1:H1"'),
      '<c r="H1" t="str"><v>Tail</v></c>', '<c r="I1" cm="1"><f t="array" ref="I1:J1">{"Alpha","Beta"}</f></c>'),
    row(2, formula('G2', '7', ' t="array" ref="G2:H2"'), '<c r="I2" cm="1"><f t="array" ref="I2:J2">NA()</f></c>'),
    row(1048576, formula('XFD1048576', '40+2'))
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createCellStyleInformationWorkbook() {
  const zip = new JSZip();
  const source = "'Source Data'!";
  const info = (name, ref) => `CELL("${name}",${source}${ref})`;
  const text = (ref, value, style = 0) => `<c r="${ref}" s="${style}" t="inlineStr"><is><t>${value}</t></is></c>`;
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Summary" sheetId="1" r:id="summary"/>'
    + '<sheet name="Source Data" sheetId="2" r:id="source"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + [
    relationship('summary', 'worksheet', 'worksheets/summary.xml'),
    relationship('source', 'worksheet', 'worksheets/source.xml')
  ].join('') + '</Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><cellStyleXfs><xf/><xf><protection locked="0"/></xf></cellStyleXfs><cellXfs>'
    + '<xf xfId="0"/>' + ['center', 'right', 'fill'].map(alignment =>
      `<xf xfId="0" applyAlignment="1"><alignment horizontal="${alignment}"/></xf>`).join('')
    + '<xf xfId="0" applyProtection="1"><protection locked="0" hidden="1"/></xf>'
    + '<xf xfId="1" applyProtection="0"><protection locked="1"/></xf>'
    + '<xf xfId="1" applyProtection="1"><protection locked="1"/></xf>'
    + '<xf xfId="0" applyProtection="0"><protection locked="0"/></xf>'
    + '<xf xfId="0"><protection locked="false"/></xf>'
    + '<xf xfId="0" applyProtection="1"><protection hidden="1"/></xf></cellXfs></styleSheet>');
  zip.file('xl/worksheets/summary.xml', worksheet([
    row(1, formula('A1', info('PREFIX', 'A1'), ' t="shared" si="0" ref="A1:H1"'),
      ...[...'BCDEFGH'].map(col => `<c r="${col}1"><f t="shared" si="0"/></c>`)),
    row(2, ...['A1', 'A2', 'B2', 'C2', 'D2', 'Z2', 'Z3', 'E2', 'F2', 'G2'].map((ref, i) =>
      formula(`${String.fromCharCode(65 + i)}2`, info('protect', ref)))),
    row(3, formula('A3', `CELL("prefix",INDEX(${source}A1:H1,1,2))`), formula('B3', 'CELL("prefix",17)'),
      formula('C3', 'CELL("protect",Missing!A1)'), formula('D3', info('protect', 'A2'), '', '<v>99</v>'),
      formula('E3', info('protect', 'A2:A1048576'))),
    row(1048576, formula('XFC1048576', info('prefix', 'XFD1048576')), formula('XFD1048576', info('protect', 'XFD1048576')))
  ]));
  zip.file('xl/worksheets/source.xml', '<worksheet><cols><col min="26" max="26" style="4"/></cols><sheetData>'
    + row(1, text('A1', 'Apple', 1), text('B1', 'Right', 2), text('C1', 'Repeat', 3), '<c r="D1" s="1"><v>12</v></c>',
      text('E1', 'Plain'), '<c r="F1" s="2"><f>"Formula text"</f></c>', formula('G1', '1/0'))
    + row(2, text('A2', 'Unlocked', 4), text('B2', 'Inherited', 5), text('C2', 'Relocked', 6), text('D2', 'Default', 7),
      '<c r="E2" s="4"><f>1/0</f></c>', '<c r="F2" s="8"/>', '<c r="G2" s="9"/>')
    + '<row r="3" s="6" customFormat="1"/>' + row(1048576, text('XFD1048576', 'Final label', 4))
    + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
