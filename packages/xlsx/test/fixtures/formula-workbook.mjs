import JSZip from 'jszip';

const escapeXml = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export async function createFormulaWorkbook() {
  const zip = new JSZip();
  const names = ['Summary', 'Input', "Data's 2026"];
  zip.file('xl/workbook.xml', '<workbook><sheets>' + names.map((name, i) =>
    '<sheet name="' + name + '" sheetId="' + (i + 1) + '" r:id="r' + (i + 1) + '"/>').join('') + '</sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + names.map((_, i) =>
    '<Relationship Id="r' + (i + 1) + '" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '</Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="4"/></cellXfs></styleSheet>');
  const formula = (ref, text, attrs = '', cached = '') =>
    '<c r="' + ref + '"' + attrs + '><f>' + escapeXml(text) + '</f>' + cached + '</c>';
  const row = (index, cells) => '<row r="' + index + '">' + cells.join('') + '</row>';
  const worksheet = rows => '<worksheet><sheetFormatPr defaultColWidth="18"/><sheetData>' + rows.join('') + '</sheetData></worksheet>';
  const data = "'Data''s 2026'!";
  zip.file('xl/worksheets/sheet1.xml', worksheet([
    row(1, [
      formula('A1', 'input!$A$1'),
      formula('B1', 'SUM(' + data + '$A:$A)'),
      formula('C1', 'AVERAGE(' + data + 'A:A)'),
      formula('D1', 'IF(B1>=15,_xlfn.CONCAT("total: ",B1),D1)', ' t="str"'),
      formula('E1', 'IFERROR(1/0,"safe")'),
      formula('F1', 'ROUND(2.675,2)'),
      formula('G1', 'IF("FiLens"="filens",100%,0)'),
      formula('H1', 'COUNT(' + data + 'A1:B4)'),
      formula('I1', 'COUNTA(' + data + '$1:$4)')
    ]),
    row(2, [
      formula('A2', 'Input!B1'),
      formula('B2', 'IFERROR(Missing!A1,"missing")'),
      formula('C2', 'SUM(' + data + 'A1:B4)'),
      formula('D2', data + 'A2 & ":" & ' + data + 'A3'),
      formula('E2', '9*9', '', '<v>5</v>'),
      formula('F2', "'[remote.xlsx]Sheet1'!A1"),
      formula('G2', '_xlfn.CEILING.MATH(Input!A1/3,0.2)'),
      formula('H2', '_xlfn.FLOOR.MATH(-Input!A1/3,0.2,1)'),
      formula('I2', 'FLOOR(Input!A1,0)')
    ]),
    row(3, [
      formula('A3', 'MROUND(Input!A1,3)'), formula('B3', 'MROUND(6.05,0.1)'), formula('C3', 'MROUND(7.05,0.1)'),
      formula('D3', 'EVEN(-Input!A1/3)'), formula('E3', 'ODD(-Input!A1/3)'), formula('F3', 'TRUNC(-Input!A1/3,2)'),
      formula('G3', 'MROUND(Input!A1,-3)'), formula('H3', 'TRUNC(-Input!A1/3)')
    ]),
    row(4, [
      '<c r="A4"><f t="array" ref="A4:B4">MROUND(A3:B3,2)</f></c>',
      '<c r="D4"><f t="array" ref="D4:E4">SQRTPI(A3:B3)</f></c>'
    ]),
    row(5, [
      formula('A5', 'ROUND(LN(EXP(Input!A1/2)),8)'), formula('B5', 'LOG(Input!A1^3)'), formula('C5', 'LOG(32,2)'),
      formula('D5', 'SQRT(POWER(Input!A1,2))'), formula('E5', 'LOG10(10000)'), formula('F5', 'SIGN(-Input!A1)'),
      formula('G5', 'ROUND(SQRTPI(Input!A1),4)'), formula('H5', 'ROUND(PI(),4)'), formula('I5', 'IFERROR(POWER(0,0),"domain")')
    ]),
    row(6, [
      formula('A6', 'FACT(Input!A1/2)'), formula('B6', 'FACTDOUBLE(Input!A1/2)'),
      '<c r="C6"><f t="array" ref="C6:D6">PERMUT(Input!A1,{2,3})</f></c>',
      '<c r="E6"><f t="array" ref="E6:F6">FACTDOUBLE({5,7})</f></c>'
    ]),
    row(7, [
      formula('A7', 'COMBIN(Input!A1,3)'), formula('B7', '_xlfn.COMBINA(Input!A1,3)'),
      '<c r="C7"><f t="array" ref="C7:D7">_xlfn.PERMUTATIONA(Input!A1,{2,3})</f></c>',
      formula('E7', 'COMBIN(1000000000,500000000)'), formula('F7', '_xlfn.COMBINA(0,0)')
    ]),
    row(8, [
      '<c r="A8"><f t="array" ref="A8:B8">GCD({24,36})</f></c>',
      formula('C8', 'LCM({16,32,24})'), formula('D8', 'GCD(-0.4,TRUE)'), formula('E8', 'LCM(0,NA())')
    ]),
    row(9, [
      formula('A9', 'ROUND(DEGREES(ATAN2(-Input!A1,Input!A1)),8)'), formula('B9', '_xlfn.CSCH(0)'),
      '<c r="C9"><f t="array" ref="C9:D9">ROUND(SIN(RADIANS({30,90})),8)</f></c>',
      formula('E9', 'ROUND(_xlfn.COTH(_xlfn.ACOTH(-2)),8)')
    ]),
    row(10, [
      formula('A10', '_xlfn.BASE(Input!A1,2,8)'), formula('B10', '_xlfn.DECIMAL(A10,2)'),
      formula('C10', 'DEC2OCT(-B10)'),
      '<c r="D10"><f t="shared" ref="D10:D11" si="0">DEC2HEX($A9,4)</f></c>',
      '<c r="E10"><f t="array" ref="E10:F10">HEX2DEC({"FF","F"})</f></c>',
      '<c r="G10"><f t="array" ref="G10:H10">_xlfn.BITXOR({140737488355328,140737488355329},2^47)</f></c>'
    ]),
    row(11, ['<c r="D11"><f t="shared" si="0"/></c>']),
    row(12, [
      formula('A12', 'COMPLEX(Input!A1,4,"j")'), formula('B12', 'IMCONJUGATE(A12)'),
      '<c r="C12"><f t="shared" ref="C12:C13" si="1">IMAGINARY($A12)</f></c>',
      '<c r="D12"><f t="array" ref="D12:E12">IMABS({"3+4j","i"})</f></c>',
      formula('F12', 'IMPRODUCT({"1+j","1-j"},Input!A1)'),
      formula('G12', 'IMDIV("5+12j","3+4i")')
    ]),
    row(13, [formula('A13', 'COMPLEX(3,2,"j")'), '<c r="C13"><f t="shared" si="1"/></c>']),
    row(1048575, [
      formula('XFB1048575', 'GCD(' + data + 'E:E)'), formula('XFC1048575', 'LCM(' + data + 'E:E)'),
      formula('XFD1048575', '_xlfn.COMBINA(' + data + 'A1048576,3)')
    ]),
    row(1048576, [
      formula('XEV1048576', `IMSUM(${data}G:G,"3j")`),
      formula('XEW1048576', `_xlfn.BITLSHIFT(INDEX(${data}A:A,1048576),45)`),
      formula('XEX1048576', `DEC2HEX(-${data}A1048576)`),
      formula('XEY1048576', `ROUND(DEGREES(ATAN2(-${data}A1048576,${data}A1048576)),8)`),
      formula('XEZ1048576', 'PERMUT(' + data + 'A1048576,3)'),
      formula('XFA1048576', 'INDEX(POWER(SEQUENCE(1048576),2),1048576)'),
      formula('XFB1048576', `MROUND(${data}A1048576+0.25,0.5)`),
      formula('XFC1048576', 'INDEX(ODD(SEQUENCE(1048576)),1048576)'),
      formula('XFD1048576', 'SUM(' + data + 'A:A)*B1+_xlfn.CEILING.PRECISE(0.21,0.25)', ' s="1"')
    ])
  ]));
  zip.file('xl/worksheets/sheet2.xml', worksheet([
    row(1, [formula('A1', data + 'A1+1'), formula('B1', 'Summary!A2')])
  ]));
  zip.file('xl/worksheets/sheet3.xml', worksheet([
    row(1, ['<c r="A1"><v>9</v></c>', '<c r="B1" t="e"><v>#N/A</v></c>']),
    row(2, ['<c r="A2" t="inlineStr"><is><t>4</t></is></c>', '<c r="B2" t="inlineStr"><is><t></t></is></c>']),
    row(3, ['<c r="A3" t="b"><v>1</v></c>', formula('B3', 'IF(FALSE,"unused","")', ' t="str"', '<v/>')]),
    row(5, ['<c r="E5"><v>84</v></c>', '<c r="G5" t="inlineStr"><is><t>2+j</t></is></c>']),
    row(524288, ['<c r="E524288"><v>126</v></c>']),
    row(1048576, [
      '<c r="A1048576"><v>6</v></c>', '<c r="E1048576"><v>210</v></c>',
      '<c r="G1048576" t="inlineStr"><is><t>6-j</t></is></c>'
    ])
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
