import JSZip from 'jszip';

const escapeXml = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export async function createFormulaWorkbook({ regression = false } = {}) {
  const zip = new JSZip();
  const names = ['Summary', 'Input', "Data's 2026"];
  zip.file('xl/workbook.xml', '<workbook><sheets>' + names.map((name, i) =>
    '<sheet name="' + name + '" sheetId="' + (i + 1) + '" r:id="r' + (i + 1) + '"/>').join('') + '</sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + names.map((_, i) =>
    '<Relationship Id="r' + (i + 1) + '" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '</Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="4"/><xf numFmtId="1"/></cellXfs></styleSheet>');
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
      formula('G3', 'MROUND(Input!A1,-3)'), formula('H3', 'TRUNC(-Input!A1/3)'), formula('I3', 'ROUND(305.71/400,5)')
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
    row(14, [
      '<c r="A14"><f t="array" ref="A14:E14">ROMAN(499,{0,1,2,3,4})</f></c>',
      formula('F14', '_xlfn.ARABIC(" -IL ")'), formula('G14', '_xlfn.ARABIC("invalid")')
    ]),
    row(15, [
      '<c r="A15"><f t="shared" ref="A15:A16" si="2">CONVERT(Input!A1,"kibyte","bit")</f></c>',
      '<c r="B15"><f t="array" ref="B15:C15">CONVERT(Input!A1:A2,"cm","m")</f></c>',
      formula('D15', 'CONVERT(68,"F","C")')
    ]),
    row(16, ['<c r="A16"><f t="shared" si="2"/></c>']),
    row(17, [
      '<c r="A17"><f t="shared" ref="A17:A18" si="3">ROUND(NORMSDIST(Input!A1/10-1),6)</f></c>',
      '<c r="B17"><f t="array" ref="B17:D17">ROUND(_xlfn.NORM.S.DIST({0,1,2},TRUE),6)</f></c>',
      formula('E17', 'ROUND(ERF(-0.5,0.5),6)')
    ]),
    row(18, ['<c r="A18"><f t="shared" si="3"/></c>']),
    row(19, [
      '<c r="A19"><f t="shared" ref="A19:A20" si="4">_xlfn.GAMMA(3+LEN(Input!A1))</f></c>',
      '<c r="B19"><f t="array" ref="B19:D19">ROUND(_xlfn.CHISQ.DIST({-1,2,4},2,TRUE),6)</f></c>'
    ]),
    row(20, ['<c r="A20"><f t="shared" si="4"/></c>']),
    row(21, [
      '<c r="A21"><f t="shared" ref="A21:A22" si="5">_xlfn.BINOM.DIST(LEN(Input!A1),2,0.5,TRUE)</f></c>',
      '<c r="B21"><f t="array" ref="B21:D21">ROUND(_xlfn.POISSON.DIST({-1,2,5},5,TRUE),6)</f></c>',
      formula('E21', '_xlfn.NEGBINOM.DIST(10,5,0.25,TRUE)', ' s="1"')
    ]),
    row(22, ['<c r="A22"><f t="shared" si="5"/></c>']),
    row(23, [
      `<c r="A23"><f t="shared" ref="A23:A24" si="6">ROUND(_xlfn.T.DIST((${data}A1-4)/5,1,TRUE),6)</f></c>`,
      '<c r="B23"><f t="array" ref="B23:D23">ROUND(_xlfn.F.DIST({-1,0,1},2,2,TRUE),6)</f></c>'
    ]),
    row(24, ['<c r="A24"><f t="shared" si="6"/></c>']),
    row(25, [
      `<c r="A25"><f t="shared" ref="A25:A26" si="7">ROUND(BETADIST(${data}A1+1,2,2,0,20),6)</f></c>`,
      '<c r="B25"><f t="array" ref="B25:D25">ROUND(_xlfn.BETA.INV({0,0.25,0.5},1,1,0,4),6)</f></c>'
    ]),
    row(26, ['<c r="A26"><f t="shared" si="7"/></c>']),
    row(27, [
      `<c r="A27"><f t="shared" ref="A27:A28" si="8">ROUND(EXPONDIST(${data}A1,0.25,TRUE),6)</f></c>`,
      '<c r="B27"><f t="array" ref="B27:D27">ROUND(_xlfn.WEIBULL.DIST({-1,0,2},2,2,TRUE),6)</f></c>',
      formula('E27', 'WEIBULL(0,1,2,FALSE)')
    ]),
    row(28, ['<c r="A28"><f t="shared" si="8"/></c>']),
    row(29, [
      `<c r="A29"><f t="shared" ref="A29:A30" si="9">ROUND(ZTEST(${data}$A:$A,${data}A1,3),6)</f></c>`,
      '<c r="B29"><f t="array" ref="B29:D29">ROUND(_xlfn.CONFIDENCE.T({0,0.05,0.5},2,5),6)</f></c>',
      `<c r="E29"><f t="array" ref="E29:G29">ROUND(_xlfn.Z.TEST(${data}A:A,{6,7.5,9},3),6)</f></c>`
    ]),
    row(30, ['<c r="A30"><f t="shared" si="9"/></c>']),
    row(31, [
      formula('A31', 'ROUND(CHITEST({8,12},{10,10}),6)'),
      '<c r="B31"><f t="array" ref="B31:D32">ROUND(_xlfn.T.TEST({1,2,4},{0,1,2},{1;2},{1;3}),6)</f></c>',
      formula('E31', `ROUND(FTEST(${data}E:E,{1,2,3}),6)`)
    ]),
    row(33, [
      `<c r="A33"><f t="shared" ref="A33:A34" si="10">ROUND(FISHER(${data}$E5/100),6)</f></c>`,
      '<c r="B33"><f t="array" ref="B33:D33">PROB({1,2,3},{0.1,0.2,0.7},{1,2,3})</f></c>',
      formula('E33', `ROUND(SKEW(${data}E:E),6)`),
      formula('F33', `ROUND(_xlfn.SKEW.P(${data}E:E),6)`),
      formula('G33', 'ROUND(KURT({1,2,3,8}),6)')
    ]),
    row(34, ['<c r="A34"><f t="shared" si="10"/></c>']),
    ...(regression ? [
      row(35, [
        '<c r="A35"><f t="array" ref="A35:C39">ROUND(LINEST({3;5;8;11;14},{0,0;1,1;2,0;3,2;4,1},TRUE,TRUE),6)</f></c>',
        '<c r="E35"><f t="array" ref="E35:F35">ROUND(GROWTH({2,4,8},,{4,5}),6)</f></c>',
        '<c r="G35"><f t="array" ref="G35:H35">ROUND(LOGEST({3,6,12},,FALSE),6)</f></c>'
      ]),
      row(40, ['<c r="A40"><f t="shared" ref="A40:A41" si="11">ROUND(TREND({2;4;6},,ROW(A1)),6)</f></c>']),
      row(41, ['<c r="A41"><f t="shared" si="11"/></c>'])
    ] : []),
    row(42, [
      '<c r="A42"><f t="shared" ref="A42:A43" si="12">ROUND(HYPGEOMDIST(ROW(A1),4,8,20),6)</f></c>',
      '<c r="B42"><f t="array" ref="B42:D42">ROUND(_xlfn.HYPGEOM.DIST({-1,1,6},4,8,20,TRUE),6)</f></c>'
    ]),
    row(43, ['<c r="A43"><f t="shared" si="12"/></c>']),
    row(44, [
      '<c r="A44"><f t="shared" ref="A44:A45" si="13">TRIMMEAN({0;4;4;7;100},(ROW(A1)-1)*0.4)</f></c>',
      '<c r="B44"><f t="array" ref="B44:E44">TRIMMEAN({0;4;4;7;100},{0,0.4,0.8,1})</f></c>'
    ]),
    row(45, ['<c r="A45"><f t="shared" si="13"/></c>']),
    row(46, [
      `<c r="A46"><f t="shared" ref="A46:A47" si="14">DELTA(ROW(A1),${data}$A$1048576-5)</f></c>`,
      formula('B46', `GESTEP(${data}A1048576,"6")`),
      formula('C46', 'MULTINOMIAL({2;3;4})'),
      '<c r="D46"><f t="array" ref="D46:E46">_xlfn.PERCENTOF({7,3},20)</f></c>',
      formula('F46', '_xlfn.PERCENTOF(NA(),20)')
    ]),
    row(47, [
      '<c r="A47"><f t="shared" si="14"/></c>',
      '<c r="B47"><f t="array" ref="B47:D47">N({TRUE,4,#REF!})</f></c>',
      formula('E47', 'N(#REF!)'),
      formula('F47', 'T(4)'),
      '<c r="G47"><f t="array" ref="G47:H47">T({"042",#DIV/0!})</f></c>',
      formula('I47', 'T(#DIV/0!)')
    ]),
    row(48, [
      formula('A48', `AVERAGEA(${data}A1:A3,2)`),
      formula('B48', 'MAXA({-9;"3";FALSE})'),
      formula('C48', `MINA(${data}A1:A3)`),
      '<c r="D48"><f t="shared" ref="D48:D49" si="15">_xlfn.XOR(ROW(A1)&gt;1,TRUE)</f></c>',
      '<c r="E48"><f t="array" ref="E48:F48">_xlfn.XOR({TRUE;FALSE;2},TRUE)</f></c>',
      formula('G48', '_xlfn.XOR(TRUE,"0",#REF!)'),
      formula('H48', `AVERAGEA(${data}F:F)`)
    ]),
    row(49, ['<c r="D49"><f t="shared" si="15"/></c>']),
    row(50, [
      `<c r="A50"><f t="shared" ref="A50:A51" si="16">_xlfn.VALUETOTEXT(${data}G$5,ROW(A1)-1)</f></c>`,
      '<c r="B50"><f t="array" ref="B50:D50">_xlfn.ARRAYTOTEXT({1.9,2;TRUE,#N/A},{0,1,2})</f></c>',
      '<c r="E50"><f t="array" ref="E50:F50">_xlfn.VALUETOTEXT({#REF!,"a""b"},1)</f></c>',
      formula('G50', `_xlfn.ARRAYTOTEXT(${data}A:A)`)
    ]),
    row(51, ['<c r="A51"><f t="shared" si="16"/></c>']),
    row(52, [
      '<c r="A52"><f t="shared" ref="A52:A53" si="17">ROUND(BESSELJ(ROW(A2),0),6)</f></c>',
      '<c r="B52"><f t="array" ref="B52:C52">BESSELK({1,2},0)</f></c>',
      formula('D52', 'ROUND(BESSELI(-3,3.9),6)'),
      formula('E52', 'ROUND(BESSELY(2.3,2),6)'),
      '<c r="F52"><f t="array" ref="F52:G52">ROUND(BESSELK(1,0),6)</f></c>'
    ]),
    row(53, ['<c r="A53"><f t="shared" si="17"/></c>']),
    row(1048572, [formula('XFD1048572', `ROUND(BESSELJ(INDEX(${data}A:A,1048576),2),6)`)]),
    row(1048573, [
      formula('XFA1048573', `_xlfn.ARRAYTOTEXT(${data}A1048574:A1048576,1)`),
      formula('XFB1048573', `_xlfn.VALUETOTEXT(${data}G1048576,1)`)
    ]),
    row(1048574, [
      formula('XEZ1048574', `AVERAGEA(${data}A:A)`),
      formula('XFA1048574', `_xlfn.XOR(${data}E:E-126)`),
      formula('XFB1048574', `_xlfn.PERCENTOF(${data}E1048576,${data}E:E)`),
      formula('XFC1048574', `TRIMMEAN(${data}E:E,0.8)`),
      formula('XFD1048574', `ROUND(_xlfn.HYPGEOM.DIST(4,${data}A1048576,9,20,TRUE),6)`)
    ]),
    row(1048575, [
      formula('XEZ1048575', '_xlfn.ARABIC(XFA1048575)'), formula('XFA1048575', `ROMAN(${data}A1048576+993,FALSE)`),
      formula('XFB1048575', 'GCD(' + data + 'E:E)'), formula('XFC1048575', 'LCM(' + data + 'E:E)'),
      formula('XFD1048575', '_xlfn.COMBINA(' + data + 'A1048576,3)')
    ]),
    row(1048576, [
      ...(regression ? [formula('XEK1048576', `ROUND(TREND({2;4;6},,${data}A1048576),6)`)] : []),
      formula('XEL1048576', `PROB(${data}E:E,${data}E:E/420,${data}E1048576)`),
      formula('XEM1048576', `ROUND(_xlfn.T.TEST(${data}A:A,{3,6,12},2,3),6)`),
      formula('XEN1048576', `ROUND(_xlfn.Z.TEST(${data}A:A,${data}A1048576,3),6)`),
      formula('XEO1048576', `ROUND(_xlfn.EXPON.DIST(${data}A1048576,0.25,TRUE),6)`),
      formula('XEP1048576', `ROUND(_xlfn.BETA.INV(0.75,1,1,0,${data}A1048576),6)`),
      formula('XEQ1048576', `ROUND(TINV(0.5,1)+_xlfn.F.INV(1/(1+${data}A1048576),2,2),6)`),
      formula('XER1048576', `_xlfn.BINOM.INV(${data}A1048576,0.5,0.75)`),
      formula('XES1048576', `ROUND(_xlfn.CHISQ.INV.RT(EXP(-${data}A1048576),2),6)`),
      formula('XET1048576', `INDEX(_xlfn.NORM.S.DIST(_xlfn.SEQUENCE(1048576,16384,0,0),${data}A1048576>0),1048576,16384)`),
      formula('XEU1048576', `CONVERT(${data}A1048576,"dm^3","l")`),
      formula('XEV1048576', `IMSUM(${data}G:G,"3j")`),
      formula('XEW1048576', `_xlfn.BITLSHIFT(INDEX(${data}A:A,1048576),45)`, ' s="2"'),
      formula('XEX1048576', `DEC2HEX(-${data}A1048576)`),
      formula('XEY1048576', `ROUND(DEGREES(ATAN2(-${data}A1048576,${data}A1048576)),8)`),
      formula('XEZ1048576', 'PERMUT(' + data + 'A1048576,3)'),
      formula('XFA1048576', 'INDEX(POWER(SEQUENCE(1048576),2),1048576)', ' s="2"'),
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
