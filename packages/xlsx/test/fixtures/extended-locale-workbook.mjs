import JSZip from 'jszip';

// Cached masks and results from the TestsNumerals sheet in TDF attachment 127253.
export const savedNumeralFormats = [
  ['09000449', 'ta-IN,0900', '௧௨௩௪௫௬௭௮௯0'],
  ['11000473', 'ti-ET,1100', '፩፪፫፬፭፮፯፰፱0'],
  ['1C000411', 'ja-JP,1C00', '壱弐参四伍六七八九〇'],
  ['1E000804', 'zh-CN,1E00', '一二三四五六七八九○'],
  ['21000404', 'zh-TW,2100', '一二三四五六七八九○'],
  ['24000412', 'ko-KR,2400', '一二三四五六七八九０'],
  ['25000412', 'ko-KR,2500', '壹貳參四伍六七八九零']
];

export async function createSavedNumeralWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Numerals" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  zip.file('xl/styles.xml', `<styleSheet xmlns:fmt="http://schemas.microsoft.com/office/spreadsheetml/2015/02/main">
    <numFmts>${savedNumeralFormats.map(([legacy], index) =>
      `<numFmt numFmtId="${164 + index}" formatCode="[$-${legacy}]0"/>`).join('')}</numFmts>
    <cellXfs><xf numFmtId="0"/>${savedNumeralFormats.map((_, index) => `<xf numFmtId="${164 + index}"/>`).join('')}</cellXfs>
    <dxfs><dxf><numFmt numFmtId="180" formatCode="0" fmt:formatCode16="[Blue][$-ko-KR,2500]0"/></dxf></dxfs>
    </styleSheet>`);
  zip.file('xl/worksheets/sheet.xml', `<worksheet><sheetFormatPr defaultColWidth="28"/><sheetData>
    ${savedNumeralFormats.map(([, named], index) => {
      const row = index + 1;
      return `<row r="${row}"><c r="A${row}" s="${row}"><v>1234567890</v></c>
        <c r="B${row}"><f>TEXT(A${row},"[$-${named}]0")</f></c><c r="C${row}"><f>A${row}+1</f></c></row>`;
    }).join('')}
    <row r="1048576"><c r="XFD1048576"><f>A7</f></c></row>
    </sheetData><conditionalFormatting sqref="XFD1048576">
      <cfRule type="cellIs" operator="greaterThan" priority="1" dxfId="0"><formula>0</formula></cfRule>
    </conditionalFormatting></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createExtendedLocaleWorkbook(date1904 = false) {
  const zip = new JSZip();
  const era = '[$-ja-JP-x-gannen]ggge&quot;年&quot;m&quot;月&quot;d&quot;日&quot;';
  const thai = '[$-th-TH,0D07]dd-mm-yyyy';
  const russianGenitive = '[$-ru-RU-x-genlower]d mmmm yyyy';
  const russianNominative = '[$-ru-RU-x-nomlower]d mmmm yyyy';
  const russianUpper = '[$-ru-RU-x-genupper]d mmmm yyyy';
  const saka = '[$-ar-SA,10]dd-mm-yyyy';
  const sakaClock = '[$-hi-IN,0410]dd mmmm yyyy hh:mm:ss';
  const sakaSerial = date1904 ? 41151 : 42613;
  zip.file('xl/workbook.xml', `<workbook><workbookPr date1904="${Number(date1904)}"/>
    <sheets><sheet name="Formats" sheetId="1" r:id="sheet"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  zip.file('xl/styles.xml', `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
     xmlns:fmt="http://schemas.microsoft.com/office/spreadsheetml/2015/02/main" xmlns:other="urn:unrelated">
    <numFmts>
      <numFmt numFmtId="164" formatCode="0" fmt:formatCode16="${era}"/>
      <numFmt numFmtId="165" formatCode="yyyy/mm/dd" other:formatCode16="0" fmt:formatCode16="${thai}"/>
      <numFmt numFmtId="166" formatCode="0" fmt:formatCode16="[$-x-sysdate]mmmm d, yyyy"/>
      <numFmt numFmtId="167" formatCode="0.00" other:formatCode16="[$-th-TH,0D00]0"/>
      <numFmt numFmtId="169" formatCode="yyyy/mm/dd" fmt:formatCode16="${russianGenitive}"/>
      <numFmt numFmtId="170" formatCode="yyyy/mm/dd" fmt:formatCode16="${russianNominative}"/>
      <numFmt numFmtId="172" formatCode="dd-mm-yyyy" fmt:formatCode16="${saka}"/>
      <numFmt numFmtId="174" formatCode="[$-101009]dddd d mmmm yyyy"/>
      <numFmt numFmtId="175" formatCode="dd-mm-yyyy" fmt:formatCode16="[$-he-IL,08]d mmmm yyyy"/>
      <numFmt numFmtId="177" formatCode="dd-mm-yyyy" fmt:formatCode16="[$-ar-SA,06]dd-mm-yyyy"/>
    </numFmts>
    <cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="167"/>
      <xf numFmtId="169"/><xf numFmtId="170"/><xf numFmtId="172"/><xf numFmtId="174"/><xf numFmtId="175"/><xf numFmtId="177"/></cellXfs>
    <dxfs>
      <dxf><numFmt numFmtId="168" formatCode="0.0" fmt:formatCode16="[Blue][$-x-systime]h:mm:ss"/></dxf>
      <dxf><numFmt numFmtId="171" formatCode="0" fmt:formatCode16="[Red]${russianUpper}"/></dxf>
      <dxf><numFmt numFmtId="173" formatCode="0" fmt:formatCode16="[Blue]${sakaClock}"/></dxf>
      <dxf><numFmt numFmtId="176" formatCode="0" fmt:formatCode16="[Blue][$-en-US,0208]dd mmmm yyyy hh:mm:ss"/></dxf>
      <dxf><numFmt numFmtId="178" formatCode="0" fmt:formatCode16="[Blue][$-en-US,0206]dd mmmm yyyy hh:mm:ss"/></dxf>
    </dxfs>
    </styleSheet>`);
  zip.file('xl/worksheets/sheet.xml', `<worksheet><sheetFormatPr defaultColWidth="34"/><sheetData>
    <row r="1">
      <c r="A1" s="1"><f>DATE(2019,5,1)</f></c>
      <c r="B1" s="2"><f>DATE(2020,2,11)</f><v>${date1904 ? 42410 : 43872}</v></c>
      <c r="C1"><f>TEXT(A1,"[$-ja-JP-x-gannen]ggge")</f></c>
      <c r="D1" s="3"><f>DATE(2024,2,29)</f></c>
      <c r="E1"><f>TIME(14,30,45)</f></c>
      <c r="F1" s="4"><v>42</v></c>
    </row>
    <row r="2">
      <c r="A2" s="1"><f>DATE(2019,4,30)</f></c>
      <c r="B2"><f>B1+1</f></c>
      <c r="C2"><f>TEXT(B1,"${thai}")</f></c>
      <c r="D2" s="9"><f>DATE(2024,3,11)+TIME(14,30,45)</f></c>
      <c r="E2"><f>TEXT(DATE(2016,8,31),"[$-80401]dd-mm-yyyy")</f></c>
      <c r="F2"><f>D2</f></c>
    </row>
    <row r="3">
      <c r="A3" s="5"><f>DATE(2024,2,29)</f></c>
      <c r="B3" s="6" t="d"><v>2024-02-29</v></c>
      <c r="C3"><f>TEXT(A3,"${russianUpper}")</f></c>
      <c r="D3"><f>A3</f><v>${date1904 ? 43889 : 45351}</v></c>
      <c r="E3" s="10"><f>DATE(2016,8,31)</f></c>
      <c r="F3"><f>TEXT(E3,"B2dd-mm-yyyy")</f></c>
    </row>
    <row r="4">
      <c r="A4" s="7"><v>${sakaSerial}</v></c>
      <c r="B4"><f>TEXT(A4,"[$-100401]dd-mm-yyyy")</f></c>
      <c r="C4"><f>DATE(2024,3,21)+TIME(14,30,45)</f></c>
      <c r="D4"><f>A4+1</f></c>
      <c r="E4" s="8" t="d"><v>2011-12-30</v></c>
      <c r="F4"><f>DATE(2024,3,10)+TIME(14,30,45)</f></c>
    </row>
    <row r="5"><c r="A5" s="1" t="d"><v>2024-05-28</v></c></row>
    <row r="1048576"><c r="XEY1048576"><f>F4</f></c><c r="XEZ1048576"><f>D2</f></c><c r="XFA1048576"><f>C4</f></c><c r="XFB1048576"><f>A3</f></c><c r="XFC1048576" s="1"><f>DATE(2019,5,1)</f></c>
      <c r="XFD1048576" s="2"><f>DATE(2024,2,29)</f></c></row>
    </sheetData><mergeCells><mergeCell ref="A5:BL1500"/></mergeCells>
    <conditionalFormatting sqref="E1"><cfRule type="cellIs" operator="greaterThan" priority="1" dxfId="0">
      <formula>0</formula></cfRule></conditionalFormatting>
    <conditionalFormatting sqref="D3 XFB1048576"><cfRule type="cellIs" operator="greaterThan" priority="2" dxfId="1">
      <formula>0</formula></cfRule></conditionalFormatting>
    <conditionalFormatting sqref="C4 XFA1048576"><cfRule type="cellIs" operator="greaterThan" priority="3" dxfId="2">
      <formula>0</formula></cfRule></conditionalFormatting>
    <conditionalFormatting sqref="F2 XEZ1048576"><cfRule type="cellIs" operator="greaterThan" priority="4" dxfId="3">
      <formula>0</formula></cfRule></conditionalFormatting>
    <conditionalFormatting sqref="F4 XEY1048576"><cfRule type="cellIs" operator="greaterThan" priority="5" dxfId="4">
      <formula>0</formula></cfRule></conditionalFormatting></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createPersianCalendarWorkbook(date1904 = false) {
  const zip = new JSZip();
  const numeric = '[$-fa-IR,16]yyyy/mm/dd';
  const clock = '[$-fa-IR,0316]dd mmmm yyyy hh:mm:ss';
  zip.file('xl/workbook.xml', `<workbook><workbookPr date1904="${Number(date1904)}"/>
    <sheets><sheet name="Persian Calendar" sheetId="1" r:id="sheet"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  zip.file('xl/styles.xml', `<styleSheet xmlns:fmt="http://schemas.microsoft.com/office/spreadsheetml/2015/02/main">
    <numFmts><numFmt numFmtId="164" formatCode="[$-160429]yyyy/mm/dd"/>
      <numFmt numFmtId="165" formatCode="dd mmmm yyyy hh:mm:ss" fmt:formatCode16="${clock}"/></numFmts>
    <cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs>
    <dxfs><dxf><numFmt numFmtId="166" formatCode="0" fmt:formatCode16="[Blue]${clock}"/></dxf></dxfs>
    </styleSheet>`);
  zip.file('xl/worksheets/sheet.xml', `<worksheet><sheetFormatPr defaultColWidth="30"/><sheetData>
    <row r="1"><c r="A1" s="1"><v>${date1904 ? 43909 : 45371}</v></c>
      <c r="B1"><f>TEXT(A1,"${numeric}")</f></c><c r="C1" s="2" t="d"><v>2025-03-21T14:30:45Z</v></c>
      <c r="D1"><f>A1+1</f></c></row>
    <row r="1048576"><c r="XFD1048576"><f>DATE(2025,3,20)+TIME(14,30,45)</f></c></row>
    </sheetData><conditionalFormatting sqref="XFD1048576">
      <cfRule type="cellIs" operator="greaterThan" priority="1" dxfId="0"><formula>0</formula></cfRule>
    </conditionalFormatting></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createUmmAlQuraWorkbook(date1904 = false) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><workbookPr date1904="${Number(date1904)}"/>
    <sheets><sheet name="Calendar" sheetId="1" r:id="sheet"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  zip.file('xl/styles.xml', `<styleSheet xmlns:fmt="http://schemas.microsoft.com/office/spreadsheetml/2015/02/main">
    <numFmts>
      <numFmt numFmtId="164" formatCode="dd-mm-yyyy" fmt:formatCode16="[$-ar-SA,17]dd-mm-yyyy"/>
      <numFmt numFmtId="165" formatCode="[$-170409]d mmmm yyyy"/>
    </numFmts>
    <cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs>
    <dxfs><dxf><numFmt numFmtId="166" formatCode="0"
      fmt:formatCode16="[Blue][$-en-US,0217]dd mmmm yyyy hh:mm:ss"/></dxf></dxfs>
    </styleSheet>`);
  zip.file('xl/worksheets/sheet.xml', `<worksheet><sheetFormatPr defaultColWidth="28"/><sheetData>
    <row r="1">
      <c r="A1" s="1"><v>${date1904 ? 41154 : 42616}</v></c>
      <c r="B1"><f>TEXT(A1,"[$-170401]dd-mm-yyyy")</f></c>
      <c r="C1"><f>TEXT(A1,"[$-60401]dd-mm-yyyy")</f></c>
      <c r="D1" s="2" t="d"><v>1905-03-07</v></c>
      <c r="E1"><f>A1+1</f></c>
      <c r="F1"><f>DATE(1905,3,7)+TIME(14,30,45)</f></c>
    </row>
    <row r="1048576"><c r="XFD1048576"><f>F1</f></c></row>
    </sheetData><conditionalFormatting sqref="F1 XFD1048576">
      <cfRule type="cellIs" operator="greaterThan" priority="1" dxfId="0"><formula>0</formula></cfRule>
    </conditionalFormatting></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createEastAsianCalendarWorkbook(date1904 = false) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><workbookPr date1904="${Number(date1904)}"/>
    <sheets><sheet name="Calendar" sheetId="1" r:id="sheet"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  zip.file('xl/styles.xml', `<styleSheet xmlns:fmt="http://schemas.microsoft.com/office/spreadsheetml/2015/02/main">
    <numFmts>
      <numFmt numFmtId="164" formatCode="[$-30411]dd-mm-yyyy"/>
      <numFmt numFmtId="165" formatCode="yyyy-mm-dd" fmt:formatCode16="[$-zh-CN,0F]yyyy mmmm dd hh:mm:ss"/>
      <numFmt numFmtId="167" formatCode="yyyy-mm-dd" fmt:formatCode16="[$-ko-KR,12]yyyy-mm-dd"/>
      <numFmt numFmtId="169" formatCode="yyyy-mm-dd" fmt:formatCode16="[$-ja-JP,0E]yyyy mmmm dd hh:mm:ss"/>
    </numFmts>
    <cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="167"/><xf numFmtId="169"/></cellXfs>
    <dxfs><dxf><numFmt numFmtId="166" formatCode="0"
      fmt:formatCode16="[Blue][$-zh-CN,0211]yyyy-mm-dd hh:mm:ss"/></dxf>
      <dxf><numFmt numFmtId="168" formatCode="0"
      fmt:formatCode16="[Red][$-ko-KR,0212]yyyy mmmm dd hh:mm:ss"/></dxf>
      <dxf><numFmt numFmtId="170" formatCode="0"
      fmt:formatCode16="[Red][$-ja-JP,0213]yyyy mmmm dd hh:mm:ss"/></dxf></dxfs>
    </styleSheet>`);
  zip.file('xl/worksheets/sheet.xml', `<worksheet><sheetFormatPr defaultColWidth="32"/><sheetData>
    <row r="1">
      <c r="A1" s="1"><f>DATE(2016,8,31)</f></c>
      <c r="B1" s="2" t="d"><v>2023-03-22T14:30:45Z</v></c>
      <c r="C1"><f>TEXT(A1,"[$-110401]dd-mm-yyyy")</f></c>
      <c r="D1"><f>DATE(2024,2,10)+TIME(14,30,45)</f></c>
      <c r="E1"><f>ROUND((D1-DATE(2024,2,10))*86400,0)</f></c>
      <c r="F1" s="3"><f>DATE(2017,2,26)</f></c>
      <c r="G1"><f>TEXT(F1,"[$-920412]dd-mm-yyyy")</f></c>
    </row>
    <row r="2">
      <c r="A2"><f>TEXT(DATE(2019,5,1),"[$-ja-JP-x-gannen,03]yyyy-mm-dd")</f></c>
      <c r="B2" s="4" t="d"><v>2017-06-24T14:30:45Z</v></c>
      <c r="C2"><f>TEXT(B2,"[$-130411]yyyy-mm-dd")</f></c>
    </row>
    <row r="3">
      <c r="A3" s="2"><f>DATE(1987,8,1)+TIME(14,30,45)</f></c>
      <c r="B3"><f>TEXT(A3,"[$-110804]yyyy-mm-dd")</f></c>
      <c r="C3"><f>MONTH(A3)*100+DAY(A3)</f></c>
    </row>
    <row r="1048576"><c r="XFA1048576"><f>DATE(2018,12,1)</f></c><c r="XFB1048576"><f>B2</f></c>
      <c r="XFC1048576"><f>DATE(2023,3,22)+TIME(14,30,45)</f></c><c r="XFD1048576"><f>D1</f></c></row>
    </sheetData><conditionalFormatting sqref="D1 XFA1048576 XFD1048576">
      <cfRule type="cellIs" operator="greaterThan" priority="1" dxfId="0"><formula>0</formula></cfRule>
    </conditionalFormatting><conditionalFormatting sqref="XFC1048576">
      <cfRule type="cellIs" operator="greaterThan" priority="2" dxfId="1"><formula>0</formula></cfRule>
    </conditionalFormatting><conditionalFormatting sqref="XFB1048576">
      <cfRule type="cellIs" operator="greaterThan" priority="3" dxfId="2"><formula>0</formula></cfRule>
    </conditionalFormatting></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createThaiFormatWorkbook(date1904 = false) {
  const zip = new JSZip();
  const date = 'tว/ด/ปปปป ช:นน:ทท';
  zip.file('xl/workbook.xml', `<workbook><workbookPr date1904="${Number(date1904)}"/>
    <sheets><sheet name="Formats" sheetId="1" r:id="sheet"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  zip.file('xl/styles.xml', `<styleSheet xmlns:fmt="http://schemas.microsoft.com/office/spreadsheetml/2015/02/main">
    <numFmts><numFmt numFmtId="164" formatCode="0.00" fmt:formatCode16="t0.00 &quot;R2&quot;"/>
      <numFmt numFmtId="165" formatCode="[$-th-TH,01]ว/ด/ปปปป"/><numFmt numFmtId="166" formatCode="tGeneral"/></numFmts>
    <cellXfs><xf numFmtId="0"/><xf numFmtId="62"/><xf numFmtId="71"/><xf numFmtId="79"/>
      <xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/></cellXfs>
    <dxfs><dxf><numFmt numFmtId="167" formatCode="0" fmt:formatCode16="[Blue]${date}"/>
      <fill><patternFill patternType="solid"><bgColor rgb="FFDCFCE7"/></patternFill></fill></dxf></dxfs>
    </styleSheet>`);
  zip.file('xl/worksheets/sheet.xml', `<worksheet><sheetFormatPr defaultColWidth="28"/><sheetData>
    <row r="1"><c r="A1" s="1"><v>1234567.5</v></c><c r="B1" s="4"><v>123.5</v></c>
      <c r="C1"><f>TEXT(A1,"t#,##0.00")</f></c></row>
    <row r="2"><c r="A2" s="2"><f>DATE(2024,2,29)+TIME(14,30,45)</f></c>
      <c r="B2" s="5"><f>A2</f></c><c r="C2"><f>TEXT(A2,"${date}")</f></c></row>
    <row r="3"><c r="A3" s="3"><f>1+TIME(14,30,45)</f></c>
      <c r="B3" s="6"><v>123.4</v></c><c r="C3"><f>YEAR(A2)</f></c></row>
    <row r="1048576"><c r="XFD1048576"><f>A2</f></c></row>
    </sheetData><conditionalFormatting sqref="XFD1048576">
      <cfRule type="cellIs" operator="greaterThan" priority="1" dxfId="0"><formula>0</formula></cfRule>
    </conditionalFormatting></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export const eastAsianBuiltinIds = [27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58];
export const eastAsianBuiltinText = {
  'zh-CN': ['2024年2月', '2月29日', '2月29日', '2-29-24', '2024年2月29日', '14时30分', '14时30分45秒', '下午2时30分', '下午2时30分45秒',
    '2024年2月', '2024年2月', '2月29日', '2024年2月', '2月29日', '2月29日', '下午2时30分', '下午2时30分45秒', '2024年2月', '2月29日'],
  'zh-TW': ['113/2/29', '113年2月29日', '113年2月29日', '2/29/24', '2024年2月29日', '14時30分', '14時30分45秒', '下午02時30分', '下午02時30分45秒',
    '113/2/29', '113/2/29', '113年2月29日', '下午02時30分', '下午02時30分45秒', '113年2月29日', '下午02時30分', '下午02時30分45秒', '113/2/29', '113年2月29日'],
  'ja-JP': ['R6.2.29', '令和6年2月29日', '令和6年2月29日', '2/29/24', '2024年2月29日', '14時30分', '14時30分45秒', '2024年2月', '2月29日',
    'R6.2.29', 'R6.2.29', '令和6年2月29日', '2024年2月', '2月29日', '令和6年2月29日', '2024年2月', '2月29日', 'R6.2.29', '令和6年2月29日'],
  'ko-KR': ['2024年 02月 29日', '02-29', '02-29', '02-29-24', '2024년 02월 29일', '14시 30분', '14시 30분 45초', '2024-02-29', '2024-02-29',
    '2024年 02月 29日', '2024年 02月 29日', '02-29', '2024-02-29', '2024-02-29', '02-29', '2024-02-29', '2024-02-29', '2024年 02月 29日', '02-29']
};

export async function createEastAsianBuiltinWorkbook(date1904 = false) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><workbookPr date1904="${Number(date1904)}"/>
    <sheets><sheet name="Formats" sheetId="1" r:id="sheet"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  const formats = [0, ...eastAsianBuiltinIds, 164];
  zip.file('xl/styles.xml', `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts>
    <cellXfs>${formats.map(id => `<xf numFmtId="${id}"/>`).join('')}</cellXfs>
    <dxfs><dxf><numFmt numFmtId="35"/><fill><patternFill patternType="solid"><bgColor rgb="FFDCFCE7"/></patternFill></fill></dxf></dxfs></styleSheet>`);
  const rows = eastAsianBuiltinIds.map((id, index) => {
    const row = index + 1;
    const value = id === 31 ? ' t="d"><v>2024-02-29T14:30:45</v>' : '><f>DATE(2024,2,29)+TIME(14,30,45)</f>';
    const check = row === 1 ? `<c r="B1"><f>INT(A1)</f></c><c r="C1" s="${formats.length - 1}"><f>A1</f></c>` : '';
    return `<row r="${row}"><c r="A${row}" s="${row}"${value}</c>${check}</row>`;
  });
  zip.file('xl/worksheets/sheet.xml', `<worksheet><sheetFormatPr defaultColWidth="28"/><sheetData>${rows.join('')}
    <row r="1048576"><c r="XFD1048576"><f>A1</f></c></row></sheetData>
    <conditionalFormatting sqref="XFD1048576">
      <cfRule type="cellIs" operator="greaterThan" priority="1" dxfId="0"><formula>0</formula></cfRule>
    </conditionalFormatting></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
