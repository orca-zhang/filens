import JSZip from 'jszip';

export async function createNumberFormatWorkbook({
  date1904 = false, general = false, formulas = false, percentCode = '0.0%', paletteColor = 'FF157A6E',
} = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook>' + (date1904 ? '<workbookPr date1904="true"/>' : '')
    + '<sheets><sheet name="Formats" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  zip.file('xl/sharedStrings.xml', '<sst><si><t>00123</t></si><si><t>&lt;b&gt;literal&lt;/b&gt;</t></si></sst>');
  const formats = [
    [164, percentCode],
    [165, 'yyyy-mm-dd hh:mm:ss'],
    [166, '#,##0.00;[Red](#,##0.00);"—";"ID "@'],
    [167, '"unterminated'],
    [168, ';;;'],
    [169, '[$€-407]#,##0.00'],
    [170, '[$-40C]dddd d mmmm yyyy'],
    [171, '[Magenta]yyyy"年"mmmm" "dddd[$-411] AM/PM h:mm'],
    [172, '[Color 10][>=100]0.0;[Blue][<0](0.0);[Yellow]0.0;[Cyan]"ID "@'],
  ];
  const ids = [0, 4, 164, 165, 46, 166, 167, 168, 49, 0, 7, 12, 11, 169, 250, 170, 171, 172, 40];
  zip.file('xl/styles.xml', '<styleSheet><numFmts>'
    + formats.map(([id, code]) => '<numFmt numFmtId="' + id + '" formatCode="'
      + code.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;') + '"/>').join('')
    + '</numFmts><cellStyleXfs><xf numFmtId="164"/></cellStyleXfs><cellXfs>'
    + ids.map((id, index) => index === 9 ? '<xf numFmtId="14" xfId="0" applyNumberFormat="0"/>' : '<xf numFmtId="' + id + '"/>').join('')
    + '</cellXfs><dxfs><dxf><numFmt numFmtId="173" formatCode="[Green]0.0%"/></dxf>'
    + '<dxf><font><color rgb="FF663399"/></font><numFmt numFmtId="174" formatCode="[Red]0.00"/></dxf></dxfs>'
    + '<colors><indexedColors>' + '<rgbColor rgb="FF000000"/>'.repeat(17) + '<rgbColor rgb="' + paletteColor + '"/>'
    + '</indexedColors></colors></styleSheet>');
  const cells = ([column, style, value, type]) => '<c r="' + column + '" s="' + style + '"' + (type ? ' t="' + type + '"' : '')
    + '>' + (value === undefined ? '' : '<v>' + value + '</v>') + '</c>';
  const first = [
    ['A1', 1, '1234.5'], ['B1', 2, '0.125'], ['C1', 3, '60.5'], ['D1', 4, '1.5'], ['E1', 5, '-1234.5'],
    ['F1', 5, '0'], ['G1', 5, '0', 's'], ['H1', 6, '42'], ['I1', 7, '35'], ['J1', 1, '0', 's'],
    ['K1', 10, '34.5'], ['L1', 11, '1.5'], ['M1', 12, '1234'], ['N1', 13, '1234.5'], ['O1', 14, '0007'],
    ['Q1', 7, '1', 'b'], ['R1', 2, undefined, 's'], ['S1', 5, '1', 's'], ['T1', 8, '0', 's']
  ].map(cells).join('') + '<c r="P1"><v>0.5</v></c>';
  const second = formulas ? '<c r="B2" s="2"><f>B1+1</f><v>0.376</v></c>'
    + '<c r="C2" s="3" t="d"><v>2024-02-29T14:30:00</v></c>'
    + '<c r="D2" s="2"><f>UNKNOWN(A1)</f></c>'
    + '<c r="E2" s="7" t="e"><v>#DIV/0!</v></c>'
    + '<c r="F2" s="5" t="str"><f>TEXT(A1,"0")</f><v>00123</v></c>'
    + '<c r="G2" s="5" t="str"><f>IF(A1,"","unused")</f><v/></c>'
    + '<c r="H2" s="1"><f>2+3</f><v/></c>' : '';
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="21"/>'
    + '<cols><col min="10" max="10" width="30"/><col min="16" max="16" style="2" width="21"/></cols><sheetData>'
    + (general ? '<!-- force the general worksheet parser -->' : '')
    + '<row r="1">' + first + '</row>'
    + '<row r="2" s="9" customFormat="1"><c r="A2"><v>0.35</v></c>' + second
    + cells(['I2', 15, '2024-02-29T14:30:00', 'd']) + (formulas ? '<c r="J2" s="16"><f>I2+1</f></c>' : '')
    + [['K2', 17, '100'], ['L2', 17, '-5'], ['M2', 17, '0']].map(cells).join('')
    + (formulas ? '<c r="N2" s="17" t="inlineStr"><is><r><rPr><b/><color rgb="FFFF0000"/></rPr><t>Ab</t></r>'
      + '<r><t>cd</t></r></is></c>' : '')
    + cells(['O2', 18, '-2']) + '<c r="P2" s="0"><v>0.5</v></c></row>'
    + (formulas ? '<row r="3"><c r="A3" s="1"><f>2.675</f><v>2.6749999999999998</v></c>'
      + '<c r="B3" s="5"><v>-2.675</v></c><c r="C3"><f>TEXT(A3,"0.00")</f></c></row>' : '')
    + '<row r="500"><c r="A500" s="5"><v>-1234.5</v></c></row>'
    + '<row r="2000"><c r="BL2000" s="1">' + (formulas ? '<f>A1*2+B1*8</f>' : '<v>2470</v>') + '</c></row>'
    + '</sheetData><mergeCells><mergeCell ref="A500:BL1700"/></mergeCells>'
    + '<conditionalFormatting sqref="B2"><cfRule type="cellIs" operator="greaterThan" priority="1" dxfId="0"><formula>0</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="M2"><cfRule type="cellIs" operator="equal" priority="2" dxfId="1"><formula>0</formula></cfRule></conditionalFormatting>'
    + '</worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createNumberSectionLiteralWorkbook() {
  const zip = await JSZip.loadAsync(await createNumberFormatWorkbook());
  const at = '[Blue]0;[Red]&quot;@&quot;0';
  const comparison = '[Blue]0;[Red]&quot;[&lt;2] &quot;0';
  zip.file('xl/styles.xml', '<styleSheet><numFmts>'
    + `<numFmt numFmtId="164" formatCode="${at}"/><numFmt numFmtId="165" formatCode="${comparison}"/>`
    + '</numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs>'
    + `<dxfs><dxf><numFmt numFmtId="164" formatCode="${at}"/></dxf></dxfs></styleSheet>`);
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="19"/><sheetData>'
    + '<row r="1"><c r="A1" s="1"><v>-125</v></c><c r="B1" s="2"><v>125</v></c>'
    + '<c r="C1" s="1" t="s"><v>0</v></c><c r="D1"><f>TEXT(A1,"0;""@""0")</f></c>'
    + '<c r="E1" s="2"><v>-125</v></c><c r="F1"><f>A1+1</f></c></row>'
    + '<row r="1048576"><c r="XFD1048576"><f>F1</f></c></row></sheetData>'
    + '<conditionalFormatting sqref="XFD1048576"><cfRule type="expression" priority="1" dxfId="0">'
    + '<formula>TRUE</formula></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createGeneralAlignmentWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="General LTR" sheetId="1" r:id="s1"/>'
    + '<sheet name="General RTL" sheetId="2" r:id="s2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/>'
    + '<Relationship Id="s2" Target="worksheets/s2.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><cellXfs><xf/><xf numFmtId="10"><alignment horizontal="general"/></xf>'
    + '<xf numFmtId="14"/><xf><alignment horizontal="left" vertical="top"/></xf>'
    + '<xf><alignment horizontal="right" vertical="center"/></xf></cellXfs></styleSheet>');
  const rows = '<row r="1" ht="45" customHeight="1"><c r="A1"><v>123.5</v></c><c r="B1" s="1"><v>0.125</v></c>'
    + '<c r="C1" t="inlineStr"><is><t>00123</t></is></c><c r="D1"><f>A1&gt;0</f></c><c r="E1"><f>1/0</f></c>'
    + '<c r="F1" t="d" s="2"><v>2024-02-29</v></c><c r="G1"><f>A1+1</f></c>'
    + '<c r="H1" s="3"><v>12</v></c><c r="I1" s="4" t="inlineStr"><is><t>Manual</t></is></c>'
    + '<c r="J1"><f>"00123"</f></c></row>'
    + '<row r="2"><c r="B2"><f>A1+B1</f></c></row>'
    + '<row r="1048576"><c r="XFD1048576"><f>G1*2</f></c></row>';
  for (const [index, direction] of ['0', '1'].entries()) {
    zip.file(`xl/worksheets/s${index + 1}.xml`, `<worksheet><sheetViews><sheetView rightToLeft="${direction}"/></sheetViews>`
      + '<sheetFormatPr defaultRowHeight="19" defaultColWidth="13"/><sheetData>' + rows + '</sheetData>'
      + '<mergeCells><mergeCell ref="B2:D4"/></mergeCells></worksheet>');
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createNumberConditionsWorkbook() {
  const zip = await JSZip.loadAsync(await createNumberFormatWorkbook());
  const conditional = '[Blue][&gt;=1E+3]0;[Red][&lt;0](0);&quot;ID &quot;@';
  const general = 'General;[Red](0.00);&quot;zero&quot;;&quot;ID &quot;@';
  zip.file('xl/styles.xml', '<styleSheet><numFmts>'
    + `<numFmt numFmtId="164" formatCode="${conditional}"/><numFmt numFmtId="165" formatCode="${general}"/>`
    + '</numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/>'
    + '<xf numFmtId="164"><alignment wrapText="1"/></xf><xf numFmtId="165"/></cellXfs>'
    + `<dxfs><dxf><numFmt numFmtId="164" formatCode="${conditional}"/>`
    + '<fill><patternFill><bgColor rgb="FFDCFCE7"/></patternFill></fill></dxf></dxfs></styleSheet>');
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="16"/><sheetData>'
    + '<row r="1"><c r="A1" s="1"><v>5</v></c><c r="B1" s="1"><v>1000</v></c>'
    + '<c r="C1" s="1"><v>-25</v></c><c r="D1" s="1" t="str"><v>item</v></c>'
    + '<c r="E1" s="3"><v>-2.5</v></c><c r="F1" s="3"><v>0</v></c><c r="G1" s="3" t="str"><v>item</v></c></row>'
    + '<row r="2"><c r="A2" s="2"><v>5</v></c></row>'
    + '<row r="3"><c r="A3"><f>A1+A2</f></c><c r="B3"><f>TEXT(B1,"[&gt;=1E+3]0;[&lt;0](0);""other""")</f></c>'
    + '<c r="C3"><f>TEXT(E1,"General;(0.00);""zero""")</f></c></row>'
    + '<row r="1048576"><c r="XFD1048576"><f>A1</f></c></row></sheetData>'
    + '<mergeCells><mergeCell ref="A2:D2"/></mergeCells>'
    + '<conditionalFormatting sqref="XFD1048576"><cfRule type="expression" priority="1" dxfId="0">'
    + '<formula>TRUE</formula></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createNegativeTimeWorkbook(date1904 = false) {
  const zip = await JSZip.loadAsync(await createNumberFormatWorkbook({ date1904 }));
  zip.file('xl/styles.xml', '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="h:mm;0.00"/></numFmts>'
    + '<cellXfs><xf numFmtId="0"/><xf numFmtId="20"/><xf numFmtId="46"/><xf numFmtId="164"/></cellXfs>'
    + '<dxfs><dxf><numFmt numFmtId="20" formatCode="h:mm"/>'
    + '<fill><patternFill><bgColor rgb="FFDCFCE7"/></patternFill></fill></dxf></dxfs></styleSheet>');
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="16"/><sheetData>'
    + '<row r="1"><c r="A1" s="1"><f>TIME(9,0,0)-TIME(11,0,0)</f></c>'
    + '<c r="B1"><f>TEXT(A1,"h:mm")</f></c><c r="C1"><f>ROUND(A1*24,0)</f></c>'
    + '<c r="D1" s="2"><v>-1.5</v></c><c r="E1" s="3"><f>A1</f></c></row>'
    + '<row r="1048576"><c r="XFD1048576"><f>A1</f></c></row></sheetData>'
    + '<conditionalFormatting sqref="XFD1048576"><cfRule type="expression" priority="1" dxfId="0">'
    + '<formula>XFD1048576&lt;0</formula></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createLastDayWorkbook(date1904 = false) {
  const zip = await JSZip.loadAsync(await createNumberFormatWorkbook({ date1904 }));
  const day = date1904 ? 2957003 : 2958465;
  zip.file('xl/styles.xml', '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm:ss.000"/>'
    + '<numFmt numFmtId="166" formatCode="[m]:ss.000"/></numFmts>'
    + '<cellXfs><xf numFmtId="0"/><xf numFmtId="22"/><xf numFmtId="164"/><xf numFmtId="46"/><xf numFmtId="166"/></cellXfs>'
    + `<dxfs><dxf><numFmt numFmtId="165" formatCode="[&gt;=${day}.99]yyyy-mm-dd hh:mm:ss;0.00"/>`
    + '<fill><patternFill><bgColor rgb="FFDCFCE7"/></patternFill></dxf></dxfs></styleSheet>');
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="34"/><sheetData>'
    + '<row r="1"><c r="A1" s="1"><f>DATE(9999,12,31)+TIME(23,59,59)</f></c>'
    + '<c r="B1"><f>ROUND((A1-INT(A1))*86400,0)</f></c>'
    + '<c r="C1" s="2" t="d"><v>9999-12-31T23:59:59.999</v></c></row>'
    + `<row r="2"><c r="A2" s="3"><v>${day + 86399.6 / 86400}</v></c>`
    + '<c r="B2"><f>TEXT(A2,"[h]:mm:ss")</f></c>'
    + `<c r="C2" s="4"><v>${day + 86399.9996 / 86400}</v></c>`
    + '<c r="D2"><f>TEXT(C2,"[m]:ss.000")</f></c>'
    + '<c r="E2"><f>ROUND(MOD(A2,1)*86400,3)</f></c></row>'
    + '<row r="1048576"><c r="XFC1048576"><f>TEXT(A1,"[$-fr-FR]dddd d mmmm yyyy")</f></c>'
    + '<c r="XFD1048576"><f>A1</f></c></row></sheetData>'
    + '<conditionalFormatting sqref="XFD1048576"><cfRule type="expression" priority="1" dxfId="0">'
    + `<formula>A1&gt;${day}</formula></cfRule></conditionalFormatting></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createClockCarryWorkbook(date1904 = false) {
  const zip = await JSZip.loadAsync(await createNumberFormatWorkbook({ date1904 }));
  const day = date1904 ? 43889 : 45351;
  const clocks = [
    [119.99 / 86400, 'hh:mm:ss'],
    [day + 86399.999 / 86400, '[$-fr-FR]dddd d mmmm yyyy hh:mm:ss.00'],
    [day + 43199.6 / 86400, 'h:mm:ss AM/PM'],
    [day + 61.125 / 86400, 'mm:s.000'],
  ];
  zip.file('xl/styles.xml', '<styleSheet><numFmts>'
    + clocks.map(([, format], index) => `<numFmt numFmtId="${164 + index}" formatCode="${format}"/>`).join('')
    + '</numFmts><cellXfs><xf numFmtId="0"/>'
    + clocks.map((_, index) => `<xf numFmtId="${164 + index}"/>`).join('') + '</cellXfs>'
    + `<dxfs><dxf><numFmt numFmtId="168" formatCode="[Blue][&lt;${day + 1}]yyyy-mm-dd hh:mm:ss;0"/>`
    + '<fill><patternFill><bgColor rgb="FFDCFCE7"/></patternFill></fill></dxf></dxfs></styleSheet>');
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="42"/><sheetData>'
    + clocks.map(([value, format], index) => {
      const row = index + 1;
      return `<row r="${row}"><c r="A${row}" s="${row}"><v>${value}</v></c>`
        + `<c r="B${row}"><f>TEXT(A${row},"${format}")</f></c></row>`;
    }).join('') + '<row r="5"><c r="A5"><f>ROUND(MOD(A2,1)*86400,3)</f></c></row>'
    + '<row r="1048576"><c r="XFD1048576"><f>A2</f></c></row></sheetData>'
    + '<conditionalFormatting sqref="XFD1048576"><cfRule type="expression" priority="1" dxfId="0">'
    + '<formula>TRUE</formula></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createFormulaGeneralWorkbook({ far = true } = {}) {
  const zip = await JSZip.loadAsync(await createNumberFormatWorkbook());
  const conditionalCell = far ? 'XFD1048576' : 'F5';
  zip.file('xl/styles.xml', '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="General"/>'
    + '<numFmt numFmtId="165" formatCode="0.0000"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/>'
    + '<xf numFmtId="165"/></cellXfs><dxfs><dxf><numFmt numFmtId="166" formatCode="General"/>'
    + '<fill><patternFill><bgColor rgb="FFDCFCE7"/></patternFill></fill></dxf></dxfs></styleSheet>');
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="25"/>'
    + '<cols><col min="1" max="1" width="1" bestFit="1"/><col min="3" max="3" width="1" bestFit="1"/></cols><sheetData>'
    + '<row r="1"><c r="A1"><f>0.1+0.2</f></c><c r="B1" s="1"><f>0.1+0.2</f></c>'
    + '<c r="C1"><v>0.30000000000000004</v></c><c r="D1"><f>NA()</f><v>0.30000000000000004</v></c>'
    + '<c r="E1" s="2"><f>0.1+0.2</f></c><c r="F1"><f>IF(A1&gt;0.3,"raw","rounded")</f></c></row>'
    + '<row r="3"><c r="A3"><f t="array" ref="A3:B3">0.1+{0.2,0.7}</f></c></row>'
    + `<row r="${far ? 1048576 : 5}"><c r="${conditionalCell}" s="2"><f>0.1+0.2</f></c></row></sheetData>`
    + `<conditionalFormatting sqref="${conditionalCell}"><cfRule type="expression" priority="1" dxfId="0">`
    + '<formula>A1&gt;0.3</formula></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createGeneralWidthWorkbook() {
  const zip = await JSZip.loadAsync(await createFormulaGeneralWorkbook({ far: false }));
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="25"/>'
    + '<cols><col min="1" max="1" width="6"/><col min="2" max="2" width="3"/>'
    + '<col min="4" max="4" width="6" bestFit="1"/><col min="5" max="5" width="9"/>'
    + '<col min="16384" max="16384" width="9"/></cols><sheetData>'
    + '<row r="1"><c r="A1"><v>12.3456789</v></c><c r="B1"><v>123456789</v></c>'
    + '<c r="C1" s="1"><v>12.3456789</v></c><c r="D1"><v>123456789</v></c>'
    + '<c r="E1" s="1"><v>123456789</v></c><c r="F1"><f>A1=12.3456789</f></c></row>'
    + '<row r="2"><c r="A2"><v>0.00000012</v></c><c r="E2"><v>0.00000012</v></c></row>'
    + '<row r="3"><c r="A3"><v>123456789</v></c><c r="E3" s="2"><v>12.3456789</v></c></row>'
    + '<row r="4"><c r="E4" t="inlineStr"><is><t>123456789</t></is></c></row>'
    + '<row r="1048576"><c r="XFD1048576" s="2"><f>-E1</f></c></row></sheetData>'
    + '<mergeCells><mergeCell ref="A3:C3"/></mergeCells>'
    + '<conditionalFormatting sqref="XFD1048576"><cfRule type="expression" priority="1" dxfId="0">'
    + '<formula>TRUE</formula></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createLargeGeneralWorkbook() {
  const zip = await JSZip.loadAsync(await createFormulaGeneralWorkbook({ far: false }));
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="25"/>'
    + '<cols><col min="8" max="8" width="10"/><col min="9" max="9" width="4"/>'
    + '<col min="10" max="10" width="2" bestFit="1"/></cols><sheetData>'
    + '<row r="1"><c r="A1"><v>99999999999</v></c><c r="B1" s="1"><v>100000000000</v></c>'
    + '<c r="C1"><v>-123456789012</v></c><c r="D1"><f>NA()</f><v>123456789012</v></c>'
    + '<c r="E1" s="2"><v>123456789012.5</v></c><c r="F1" t="inlineStr"><is><t>123456789012</t></is></c>'
    + '<c r="G1"><f>D1-C1</f></c><c r="H1"><v>123456789012</v></c><c r="I1"><v>123456789012</v></c>'
    + '<c r="J1"><v>100000000001</v></c></row>'
    + '<row r="2"><c r="A2"><f>G1=246913578024</f></c><c r="B2"><f>J1-B1</f></c>'
    + '<c r="C2"><f>C1</f></c></row><row r="3"><c r="A3"><v>999999999999</v></c></row>'
    + '<row r="1048576"><c r="XFD1048576" s="2"><f>C1</f></c></row></sheetData>'
    + '<mergeCells><mergeCell ref="A3:B3"/></mergeCells>'
    + '<conditionalFormatting sqref="XFD1048576"><cfRule type="expression" priority="1" dxfId="0">'
    + '<formula>TRUE</formula></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createTaggedGeneralWorkbook() {
  const zip = await JSZip.loadAsync(await createFormulaGeneralWorkbook({ far: false }));
  zip.file('xl/styles.xml', '<styleSheet xmlns:x16r2="http://schemas.microsoft.com/office/spreadsheetml/2015/02/main">'
    + '<numFmts><numFmt numFmtId="164" formatCode="[$-409]General"/>'
    + '<numFmt numFmtId="165" formatCode="0.00" x16r2:formatCode16="[$-ar-SA,0200]General"/>'
    + '<numFmt numFmtId="166" formatCode="[$-02000401]General"/>'
    + '<numFmt numFmtId="167" formatCode="[$€-407]0.00"/>'
    + '<numFmt numFmtId="168" formatCode="[Blue][>=10]General;0.00"'
    + ' x16r2:formatCode16="[Blue][>=10][$-ar-SA,0200]General;0.00"/></numFmts>'
    + '<cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="167"/><xf numFmtId="168"/></cellXfs>'
    + '<dxfs><dxf><numFmt numFmtId="169" formatCode="0.00" x16r2:formatCode16="[Red][&lt;0]General[$-ar-SA,0200];0.00"/>'
    + '<fill><patternFill><bgColor rgb="FFDCFCE7"/></patternFill></dxf></dxfs></styleSheet>');
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="20"/>'
    + '<cols><col min="1" max="3" width="8"/><col min="4" max="5" width="2" bestFit="1"/>'
    + '<col min="16384" max="16384" width="10"/></cols><sheetData>'
    + '<row r="1"><c r="A1"><v>12.3456789</v></c><c r="B1" s="1"><v>12.3456789</v></c>'
    + '<c r="C1" s="2"><v>12.3456789</v></c><c r="D1" s="1"><v>123456789012</v></c>'
    + '<c r="E1" s="3"><v>100000000001</v></c><c r="F1" s="4"><v>123.45</v></c>'
    + '<c r="G1"><f>E1-100000000000</f></c></row>'
    + '<row r="2"><c r="C2" s="2"><v>123456789012</v></c><c r="G2" s="1" t="inlineStr"><is><t>123456789012</t></is></c>'
    + '<c r="H2" s="1"><f>0.1+0.2</f></c></row>'
    + '<row r="3"><c r="A3" s="1"><v>12.3456789</v></c></row>'
    + '<row r="4"><c r="A4" s="5"><f>A1</f></c><c r="B4" s="5"><v>1.25</v></c>'
    + '<c r="C4"><f>A4=A1</f></c></row>'
    + '<row r="1048576"><c r="XFD1048576"><f>-123456789012</f></c></row></sheetData>'
    + '<mergeCells><mergeCell ref="A3:C3"/></mergeCells>'
    + '<conditionalFormatting sqref="XFD1048576"><cfRule type="expression" priority="1" dxfId="0">'
    + '<formula>TRUE</formula></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createFormattedWidthWorkbook() {
  const zip = await JSZip.loadAsync(await createNumberFormatWorkbook());
  zip.file('xl/styles.xml', '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>'
    + '<numFmt numFmtId="165" formatCode="$#,##0.00"/><numFmt numFmtId="166" formatCode="_W_W_W_W0"/>'
    + '<numFmt numFmtId="167" formatCode="0*."/></numFmts>'
    + '<fills><fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill></fills>'
    + '<cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="167"/>'
    + '<xf numFmtId="164"><alignment shrinkToFit="1"/></xf></cellXfs>'
    + '<dxfs><dxf><numFmt numFmtId="165" formatCode="$#,##0.00"/>'
    + '<fill><patternFill patternType="solid"><bgColor rgb="FFDCFCE7"/></patternFill></fill></dxf></dxfs></styleSheet>');
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="18"/>'
    + '<cols><col min="1" max="3" width="6"/><col min="6" max="6" width="7" bestFit="1"/>'
    + '<col min="7" max="9" width="8"/><col min="16384" max="16384" width="6"/></cols><sheetData>'
    + '<row r="1"><c r="A1" s="1"><v>45351</v></c><c r="B1" s="2"><f>123456/100</f></c>'
    + '<c r="C1" s="1" t="str"><v>2024-02-29</v></c><c r="D1" s="1" t="d"><v>2024-02-29</v></c>'
    + '<c r="E1"><f>B1=1234.56</f></c><c r="F1" s="1"><v>45351</v></c>'
    + '<c r="G1" s="3"><v>1</v></c><c r="H1" s="4"><v>1</v></c><c r="I1" s="5"><v>45351</v></c></row>'
    + '<row r="2"><c r="A2" s="1" t="d"><v>2024-02-29</v></c><c r="B2" s="1"><v>45351</v></c>'
    + '<c r="E2"><f>TEXT(A1,"yyyy-mm-dd")</f></c></row>'
    + '<row r="3"><c r="A3" s="1"><v>45351</v></c></row>'
    + '<row r="1048575"><c r="A1048575" s="1"><v>45351</v></c></row>'
    + '<row r="1048576"><c r="XFC1048576" s="2"><f>B1</f></c><c r="XFD1048576"><f>A1+B1</f></c></row></sheetData>'
    + '<mergeCells><mergeCell ref="B2:D2"/><mergeCell ref="A3:A4"/><mergeCell ref="A1048575:XFD1048575"/></mergeCells>'
    + '<conditionalFormatting sqref="XFD1048576"><cfRule type="expression" dxfId="0" priority="1">'
    + '<formula>TRUE</formula></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createDecimalAndClockFormatWorkbook() {
  const zip = await JSZip.loadAsync(await createNumberFormatWorkbook());
  const compound = '0"."0.0"/"0';
  const scientific = '0.0"."?e+?0';
  const fraction = '# ?/" divisor "?';
  const masks = ['##,00.00', '#000000.##', 's ss sss ssss', 'h hh hhh hhhh', 'hm hmm hmmm hmmmm', compound,
    '??"-"0.0"·"?', scientific, '#"  "?/?', fraction, '000" "000/000', 'hm hmmmmmm ddddddd'];
  const attribute = mask => mask.replaceAll('"', '&quot;');
  const argument = mask => '"' + mask.replaceAll('"', '""') + '"';
  zip.file('xl/styles.xml', '<styleSheet><numFmts>'
    + masks.map((mask, index) => `<numFmt numFmtId="${164 + index}" formatCode="${attribute(mask)}"/>`).join('')
    + '</numFmts><cellXfs><xf numFmtId="0"/>' + masks.map((_, index) => `<xf numFmtId="${164 + index}"/>`).join('')
    + '</cellXfs><dxfs><dxf><font><color rgb="FF663399"/></font>'
    + '<numFmt numFmtId="180" formatCode="000000.##"/></dxf>'
    + `<dxf><numFmt numFmtId="181" formatCode="[Blue]${attribute(compound)}"/></dxf>`
    + `<dxf><numFmt numFmtId="182" formatCode="[Green]${attribute(scientific)}"/></dxf>`
    + `<dxf><numFmt numFmtId="183" formatCode="[Red]${attribute(fraction)}"/></dxf></dxfs></styleSheet>`);
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="21"/><sheetData>'
    + [1000000, 10000, 130.31322, 130.33332, 130.33332, 12.3, 12.3, 1200, 1.2, 1.2345667, Math.PI, 130.33332].map((value, index) => {
      const row = index + 1;
      return `<row r="${row}"><c r="A${row}" s="${row}"><v>${value}</v></c>`
        + `<c r="B${row}"><f>TEXT(A${row},${argument(masks[index])})</f></c></row>`;
    }).join('')
    + `<row r="1048576"><c r="XEV1048576"><f>TEXT(A10,${argument(fraction)})</f></c><c r="XEW1048576"><f>A10</f></c>`
    + `<c r="XEX1048576"><f>TEXT(A8,${argument(scientific)})</f></c><c r="XEY1048576"><f>A8</f></c>`
    + `<c r="XFA1048576"><f>TEXT(A6,${argument(compound)})</f></c><c r="XFB1048576"><f>A6</f></c>`
    + '<c r="XFC1048576"><f>TEXT(A2/10000,"000000.##")</f></c>'
    + '<c r="XFD1048576"><f>A2/10000</f></c></row></sheetData>'
    + '<conditionalFormatting sqref="XFD1048576"><cfRule type="cellIs" operator="equal" priority="1" dxfId="0">'
    + '<formula>1</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="XFB1048576"><cfRule type="cellIs" operator="equal" priority="2" dxfId="1">'
    + '<formula>12.3</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="XEY1048576"><cfRule type="cellIs" operator="equal" priority="3" dxfId="2">'
    + '<formula>1200</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="XEW1048576"><cfRule type="cellIs" operator="equal" priority="4" dxfId="3">'
    + '<formula>1.2345667</formula></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
