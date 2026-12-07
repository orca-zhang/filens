import JSZip from 'jszip';

export async function createSystemDateFormatWorkbook(date1904 = false) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><workbookPr date1904="${Number(date1904)}"/>
    <sheets><sheet name="Formats" sheetId="1" r:id="sheet"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  zip.file('xl/styles.xml', String.raw`<styleSheet><numFmts>
    <numFmt numFmtId="164" formatCode="[$-F800]dddd\,\ mmmm\ dd\,\ yyyy"/>
    <numFmt numFmtId="165" formatCode="[$-F400]h:mm:ss AM/PM"/>
    <numFmt numFmtId="166" formatCode="m/d/yy"/>
    <numFmt numFmtId="168" formatCode="dddd mmmm d"/>
    <numFmt numFmtId="169" formatCode="[$-409]dddd mmmm d"/>
    </numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="14"/><xf numFmtId="166"/>
    <xf numFmtId="168"/><xf numFmtId="16"/><xf numFmtId="169"/></cellXfs>
    <dxfs><dxf><numFmt numFmtId="167" formatCode="[Blue][$-F400]h:mm:ss AM/PM"/></dxf>
    <dxf><numFmt numFmtId="14" formatCode=""/></dxf>
    <dxf><numFmt numFmtId="170" formatCode="[Blue]ddd"/></dxf></dxfs></styleSheet>`);
  zip.file('xl/worksheets/sheet.xml', `<worksheet><sheetFormatPr defaultColWidth="37"/><sheetData>
    <row r="1"><c r="A1" s="1"><v>60.5</v></c><c r="B1" s="2"><f>TIME(14,30,45)</f></c>
    <c r="C1" s="1"><f>DATE(2030,1,1)</f><v>${date1904 ? 43889 : 45351}</v></c>
    <c r="D1"><f>DATE(2024,3,10)+TIME(2,30,45)</f></c>
    <c r="E1" s="3" t="d"><v>2024-02-29T14:30:45</v></c><c r="F1" s="4"><f>DATE(2024,2,29)</f></c>
    <c r="G1"><f>INT(E1)+1</f></c></row>
    <row r="2"><c r="A2" s="5"><v>${date1904 ? 43889 : 45351}</v></c><c r="B2" s="6"><f>A2</f></c>
    <c r="C2" s="7" t="d"><v>2024-02-29</v></c><c r="D2"><f>A2+1</f></c></row>
    <row r="5"><c r="A5" s="1" t="d"><v>2024-02-29T14:30:45</v></c></row>
    <row r="1048576"><c r="XFB1048576"><f>A2</f></c><c r="XFC1048576"><f>DATE(2024,2,29)</f></c>
    <c r="XFD1048576" s="1"><f>DATE(9999,12,31)+TIME(23,59,59)</f></c></row>
    </sheetData><mergeCells><mergeCell ref="A5:BL1500"/></mergeCells>
    <conditionalFormatting sqref="D1"><cfRule type="cellIs" operator="greaterThan" priority="1" dxfId="0">
    <formula>0</formula></cfRule></conditionalFormatting>
    <conditionalFormatting sqref="XFC1048576"><cfRule type="expression" priority="2" dxfId="1"><formula>TRUE</formula></cfRule></conditionalFormatting>
    <conditionalFormatting sqref="XFB1048576"><cfRule type="expression" priority="3" dxfId="2"><formula>TRUE</formula></cfRule></conditionalFormatting></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
