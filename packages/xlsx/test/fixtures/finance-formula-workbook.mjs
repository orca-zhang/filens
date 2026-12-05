import JSZip from 'jszip';

const amount = (ref, formula) => `<c r="${ref}" s="1"><f>${formula}</f></c>`;
const couponDate = (ref, formula) => `<c r="${ref}" s="2"><f>${formula}</f></c>`;
const row = (index, ...cells) => `<row r="${index}">${cells.join('')}</row>`;

export async function createFinanceFormulaWorkbook(date1904 = false) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><workbookPr date1904="${Number(date1904)}"/><sheets><sheet name="Loan Overview" sheetId="1" r:id="rId1"/>
    <sheet name="Terms" sheetId="2" r:id="rId2"/></sheets>
    <definedNames><definedName name="LoanAmount">Terms!$B$1048576</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/loan.xml"/>'
    + '<Relationship Id="rId2" Target="worksheets/terms.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>'
    + '<cellXfs><xf numFmtId="0"/><xf numFmtId="2"/><xf numFmtId="164"/></cellXfs>'
    + '<dxfs><dxf><fill><patternFill><bgColor rgb="FFDCFCE7"/></patternFill></fill></dxf></dxfs></styleSheet>');
  zip.file('xl/worksheets/loan.xml', '<worksheet><sheetFormatPr defaultColWidth="22"/><sheetData>'
    + row(1, amount('A1', 'PMT(0.01,12,LoanAmount)'), amount('B1', 'PV(0.01,12,A1)'),
      amount('C1', 'FV(0,12,-100)'), '<c r="D1"><f>NPER(0,-100,LoanAmount)</f></c>')
    + row(3, '<c r="A3"><f t="array" ref="A3:C3">ROUND(IPMT(0.01,{1,2,3},12,LoanAmount),2)</f></c>')
    + row(4, '<c r="A4"><f t="array" ref="A4:C4">ROUND(PPMT(0.01,{1,2,3},12,LoanAmount),2)</f></c>')
    + row(5, amount('A5', 'CUMIPMT(0.01,12,LoanAmount,1,12,0)'), amount('B5', 'CUMPRINC(0.01,12,LoanAmount,1,12,0)'),
      amount('C5', 'PMT(0.01,12,LoanAmount,0,1)'), amount('D5', 'IPMT(0.01,1,12,LoanAmount,0,1)'),
      '<c r="E5"><f>IPMT(0.01,13,12,LoanAmount)</f></c>')
    + row(7, '<c r="A7"><f>TEXTJOIN("|",TRUE,INDEX(Terms!A:A,{1;2;1048576}))</f></c>')
    + row(9, amount('A9', 'NPV(0.1,Terms!C:C)'), amount('B9', 'IRR(Terms!C:C)'), amount('C9', 'MIRR(Terms!C:C,0.1,0.1)'))
    + row(10, '<c r="A10"><f t="array" ref="A10:B10">ROUND(NPV({0,0.1},Terms!C:C),2)</f></c>')
    + row(11, amount('A11', 'XNPV(0.1,Terms!C:C,Terms!D:D)'), amount('B11', 'XIRR(Terms!C:C,Terms!D:D)'),
      amount('C11', 'ROUND(XNPV(B11,Terms!C:C,Terms!D:D),10)'))
    + row(12, '<c r="A12"><f t="array" ref="A12:C12">ROUND(XIRR(Terms!C:C,Terms!D:D),4)</f></c>')
    + row(13, amount('A13', 'RATE(12,A1,LoanAmount)*100'), amount('B13', 'RATE(12,C5,LoanAmount,0,1)*100'),
      amount('C13', 'RATE(60,-1500,,100000)*1200'), amount('D13', 'RATE(60,-1500,0,100000,1,0.06)*1200'))
    + row(14, '<c r="A14"><f t="array" ref="A14:C14">ROUND(RATE({0,1,12},-100,LoanAmount)*100,2)</f></c>')
    + row(16, amount('A16', 'SLN(LoanAmount,200,5)'), amount('B16', 'SYD(LoanAmount,200,5,1)'),
      amount('C16', 'DB(1000000,100000,6,7,7)'), amount('D16', 'DDB(LoanAmount,200,5,2)'),
      amount('E16', 'VDB(LoanAmount,0,5,3,5)'))
    + row(17, '<c r="A17" s="1"><f t="array" ref="A17:C17">VDB(LoanAmount,0,5,{0,3,3.25},{1,5,3.75},2,{FALSE,FALSE,TRUE})</f></c>',
      '<c r="D17"><f>VDB(LoanAmount,0,5,0,6)</f></c>', '<c r="E17"><f>SLN(LoanAmount,0,0)</f></c>')
    + row(19, couponDate('A19', 'COUPPCD(Terms!E1048576,Terms!F1048576,2,1)'),
      couponDate('B19', 'COUPNCD(Terms!E1048576,Terms!F1048576,2,1)'),
      '<c r="C19"><f>COUPDAYBS(Terms!E1048576,Terms!F1048576,2,1)</f></c>',
      '<c r="D19"><f>COUPDAYSNC(Terms!E1048576,Terms!F1048576,2,1)</f></c>',
      '<c r="E19"><f>COUPDAYS(Terms!E1048576,Terms!F1048576,2,1)</f></c>',
      '<c r="F19"><f>COUPNUM(Terms!E1048576,Terms!F1048576,2)</f></c>')
    + row(20, '<c r="A20"><f t="array" ref="A20:C20">COUPDAYS(Terms!E1048576,Terms!F1048576,{1,2,4},3)</f></c>')
    + row(21, '<c r="A21"><f>COUPDAYBS(DATE(1981,3,31),DATE(2000,2,28),2,0)</f></c>',
      '<c r="B21"><f>COUPDAYSNC(DATE(1981,3,31),DATE(2000,2,28),2,0)</f></c>')
    + row(22, amount('A22', 'PRICE(Terms!E1048575,Terms!F1048575,5.75%,6.5%,100,2)'),
      amount('B22', 'YIELD(Terms!E1048575,Terms!F1048575,5.75%,A22,100,2)*100'),
      amount('C22', 'DURATION(DATE(1987,8,11),DATE(2018,5,12),9%,8%,1)'),
      amount('D22', 'MDURATION(DATE(1987,8,11),DATE(2018,5,12),9%,8%,1)'))
    + row(23, '<c r="A23" s="1"><f t="array" ref="A23:B23">PRICE(DATE(2024,1,1),DATE(2026,1,1),0,{0,0.1},100,1)</f></c>',
      '<c r="B23" s="1"/>')
    + row(24, amount('A24', 'EFFECT(5.25%,4.9)*100'), amount('B24', 'NOMINAL(A24/100,4)*100'),
      amount('C24', '_xlfn.PDURATION(2.5%,2000,2200)'), amount('D24', '_xlfn.RRI(5,LoanAmount,LoanAmount*2)*100'))
    + row(25, '<c r="A25"><f t="array" ref="A25:C25">ROUND(_xlfn.RRI(2,2,{2,8,0.5}),8)</f></c>')
    + row(26, '<c r="A26"><f>ROUND(DOLLARDE(1.02,16.9),8)</f></c>', amount('B26', 'DOLLARFR(A26,16)'),
      '<c r="C26"><f>DOLLARDE(1.02,0)</f></c>')
    + row(27, amount('A27', 'DISC(DATE(2024,1,1),DATE(2024,7,1),95,100)*100'),
      amount('B27', 'INTRATE(DATE(2024,1,1),DATE(2024,7,1),95,100)*100'),
      amount('C27', 'PRICEDISC(DATE(2024,1,1),DATE(2024,7,1),10%,100)'),
      amount('D27', 'YIELDDISC(DATE(2024,1,1),DATE(2024,7,1),C27,100)*100'),
      amount('E27', 'RECEIVED(DATE(2024,1,1),DATE(2024,7,1),950,10%)'),
      amount('F27', 'ACCRINTM(DATE(2024,1,1),DATE(2024,7,1),10%,,4)'))
    + row(28, amount('A28', 'TBILLPRICE(12.9,42.8,1)'), amount('B28', 'TBILLYIELD(12,42,A28)*100'),
      amount('C28', 'TBILLEQ(12,42,1)*100'), amount('D28', 'TBILLEQ(DATE(2024,4,1),DATE(2025,3,4),30%)*100'))
    + row(29, '<c r="A29"><f t="array" ref="A29:B29">ROUND(DOLLARDE(1.02,{16,32}),8)</f></c>')
    + row(30, amount('A30', 'PRICEMAT(DATE(2024,7,1),DATE(2025,1,1),DATE(2024,1,1),8%,10%)'),
      amount('B30', 'YIELDMAT(DATE(2024,7,1),DATE(2025,1,1),DATE(2024,1,1),8%,A30)*100'),
      amount('C30', 'PRICEMAT(DATE(1993,12,31),DATE(2000,2,28),DATE(1990,3,4),7%,3%,1)'))
    + row(31, amount('A31', 'ACCRINT(DATE(2023,1,1),DATE(2024,7,1),DATE(2025,1,1),8%,,2)'),
      amount('B31', 'ACCRINT(DATE(2023,1,1),DATE(2024,7,1),DATE(2025,1,1),8%,,2,0,FALSE)'),
      amount('C31', 'ACCRINT(DATE(2000,2,14),DATE(2005,4,15),DATE(2009,7,27),1,1,4,0,0)'))
    + row(32, '<c r="A32"><f t="array" ref="A32:C32">ROUND(PRICEMAT(DATE(1993,12,31),DATE(2000,2,28),DATE(1990,3,4),7%,3%,{0,1,2}),4)</f></c>')
    + row(33, amount('A33', 'ODDFPRICE(DATE(1999,2,28),DATE(2010,6,30),DATE(1998,2,28),DATE(2009,6,30),7%,3%,LoanAmount/12,1,2)'),
      amount('B33', 'ODDFYIELD(DATE(1999,2,28),DATE(2010,6,30),DATE(1998,2,28),DATE(2009,6,30),7%,A33,LoanAmount/12,1,2)*100'),
      amount('C33', 'ODDLPRICE(DATE(1999,2,28),DATE(2000,2,28),DATE(1998,2,28),7%,3%,130,2,2)'),
      amount('D33', 'ODDLYIELD(DATE(1999,2,28),DATE(2000,2,28),DATE(1998,2,28),7%,C33,130,2,2)*100'))
    + row(34, '<c r="A34"><f t="array" ref="A34:E34">ROUND(ODDFPRICE(DATE(2005,4,15),DATE(2009,7,30),DATE(2000,6,13),DATE(2007,7,30),1,6.5%,100,4,{0,1,2,3,4}),4)</f></c>')
    + row(35, amount('A35', 'AMORLINC(100,DATE(1998,2,28),DATE(2000,2,29),10,11.3,7%,3)'),
      amount('B35', 'AMORDEGRC(LoanAmount*100000,DATE(2024,1,1),DATE(2025,1,1),0,1000000,0.0000005)'),
      amount('C35', 'ISPMT(12%,0,12,LoanAmount)'))
    + row(36, '<c r="A36"><f t="array" ref="A36:D36">AMORDEGRC(100,DATE(2005,1,15),DATE(2009,4,15),12,{0,1,2.1,3.3},20%)</f></c>')
    + row(1048574, amount('XFC1048574', 'PRICE(DATE(1904,1,1),DATE(9999,1,1),5%,5%,100,4,1)'),
      amount('XFD1048574', 'DURATION(DATE(1904,1,1),DATE(9999,1,1),0,100%,4,1)'))
    + row(1048575, '<c r="XFB1048575"><f>COUPNUM(DATE(1904,1,1),DATE(9999,12,31),4)</f></c>',
      couponDate('XFC1048575', 'COUPNCD(Terms!E1048576,Terms!F1048576,2,1)'),
      amount('XFD1048575', 'VDB(LoanAmount*10000,0,1048576,1048575,1048576,1)'))
    + row(1048576, amount('XEW1048576', 'FVSCHEDULE(LoanAmount,Terms!G:G)'),
      amount('XEX1048576', 'ODDLPRICE(DATE(1904,2,1),DATE(9999,1,1),DATE(1904,1,1),5%,5%,LoanAmount/12,4)'),
      amount('XEY1048576', 'ACCRINT(DATE(1904,1,1),DATE(1904,4,1),DATE(9999,1,1),10%,LoanAmount,4)'),
      amount('XEZ1048576', 'RECEIVED(DATE(2024,1,1),DATE(2024,7,1),LoanAmount*0.95,10%)'),
      amount('XFA1048576', 'RATE(1048576,-12,LoanAmount)*100'),
      amount('XFB1048576', 'XNPV(0.1,Terms!C:C,Terms!D:D)'), amount('XFC1048576', 'NPV(0.1,Terms!C:C)'),
      amount('XFD1048576', 'CUMPRINC(0.01,1048576,LoanAmount,1,1048576,0)'))
    + '</sheetData><conditionalFormatting sqref="XFD1048576"><cfRule type="expression" dxfId="0" priority="1">'
    + '<formula>XFD1048576&lt;0</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="XFC1048575"><cfRule type="cellIs" operator="equal" dxfId="0" priority="3">'
    + '<formula>DATE(2024,8,31)</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="XFC1048574"><cfRule type="cellIs" operator="greaterThan" dxfId="0" priority="4">'
    + '<formula>99.99</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="XEZ1048576"><cfRule type="cellIs" operator="greaterThan" dxfId="0" priority="5">'
    + '<formula>1199.99</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="XEY1048576"><cfRule type="cellIs" operator="greaterThan" dxfId="0" priority="6">'
    + '<formula>971399.99</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="XFD1048575"><cfRule type="expression" dxfId="0" priority="2">'
    + '<formula>XFD1048575&gt;0</formula></cfRule></conditionalFormatting></worksheet>');
  zip.file('xl/worksheets/terms.xml', '<worksheet><sheetData>'
    + row(1, '<c r="A1"><v>5</v></c>', '<c r="C1"><v>-100</v></c>', '<c r="D1"><v>1.75</v></c>', '<c r="G1"><v>0.1</v></c>')
    + row(1048575, '<c r="E1048575"><f>DATE(1999,2,15)</f></c>', '<c r="F1048575"><f>DATE(2007,11,15)</f></c>')
    + row(1048576, '<c r="A1048576"><v>11</v></c>', '<c r="B1048576"><v>1200</v></c>',
      '<c r="C1048576"><v>121</v></c>', '<c r="D1048576"><v>366.25</v></c>',
      '<c r="E1048576"><f>DATE(2024,4,1)</f></c>', '<c r="F1048576"><f>DATE(2026,2,28)</f></c>', '<c r="G1048576"><v>0.2</v></c>')
    + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createEuroConvertWorkbook() {
  const zip = new JSZip();
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const library = 'http://schemas.microsoft.com/office/2006/relationships/xlExternalLinkPath/xlLibrary';
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Conversions" sheetId="1" r:id="rId1"/>'
    + '<sheet name="Amounts" sheetId="2" r:id="rId2"/></sheets><externalReferences>'
    + '<externalReference r:id="tool"/><externalReference r:id="other"/><externalReference r:id="document"/>'
    + '</externalReferences></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/conversions.xml"/>'
    + '<Relationship Id="rId2" Target="worksheets/amounts.xml"/>'
    + ['tool', 'other', 'document'].map(name => `<Relationship Id="${name}" Type="${rel}/externalLink" Target="externalLinks/${name}.xml"/>`).join('')
    + '</Relationships>');
  for (const [name, type, target] of [
    ['tool', library, 'EUROTOOL.XLAM'],
    ['other', library, 'OTHER.XLAM'],
    ['document', rel + '/externalLinkPath', 'https://example.invalid/EUROTOOL.XLAM']
  ]) {
    zip.file(`xl/externalLinks/${name}.xml`, `<externalLink xmlns:r="${rel}"><externalBook r:id="rId1"/></externalLink>`);
    zip.file(`xl/externalLinks/_rels/${name}.xml.rels`, '<Relationships>'
      + `<Relationship Id="rId1" Type="${type}" Target="${target}" TargetMode="External"/></Relationships>`);
  }
  const input = (ref, value, type = 'n') => `<c r="${ref}" t="${type}"><v>${value}</v></c>`;
  zip.file('xl/worksheets/conversions.xml', '<worksheet><sheetFormatPr defaultColWidth="16"/><sheetData>'
    + row(2, input('A2', 1.2), input('B2', 'DEM', 'str'), input('C2', 'EUR', 'str'),
      '<c r="D2"><f t="shared" si="0" ref="D2:D3">[1]!EUROCONVERT(A2,B2,C2)</f></c>',
      '<c r="E2"><f>EUROCONVERT(1,"DEM","EUR")</f><v>99</v></c>')
    + row(3, input('A3', 1), input('B3', 'FRF', 'str'), input('C3', 'EUR', 'str'),
      '<c r="D3"><f t="shared" si="0"/></c>',
      '<c r="E3"><f t="array" ref="E3:E4">EUROCONVERT({1;2},"EUR","DEM")</f></c>')
    + row(4, input('A4', 1), input('B4', 'FRF', 'str'), input('C4', 'EUR', 'str'),
      '<c r="D4"><f>EUROCONVERT(A4,B4,C4,TRUE,3)</f></c>')
    + row(5, input('A5', 1), input('B5', 'FRF', 'str'), input('C5', 'DEM', 'str'),
      '<c r="D5"><f>EUROCONVERT(A5,B5,C5,TRUE,3)</f></c>')
    + row(6, '<c r="D6"><f>EUROCONVERT(1,"CHF","EUR")</f></c>')
    + row(7, '<c r="D7"><f>[2]!EUROCONVERT(1,"DEM","EUR")</f></c>',
      '<c r="E7"><f>[3]!EUROCONVERT(1,"DEM","EUR")</f></c>')
    + row(1048576, '<c r="XFD1048576"><f>[1]!EUROCONVERT(Amounts!A1048576,"dem","EUR")</f></c>')
    + '</sheetData></worksheet>');
  zip.file('xl/worksheets/amounts.xml', '<worksheet><sheetData>'
    + row(1048576, input('A1048576', 1200)) + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
