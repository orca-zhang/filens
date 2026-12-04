import JSZip from 'jszip';

export async function createWideMergeWorkbook(rtl = false, { marks = false } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Merged Width" sheetId="1" r:id="s1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/></Relationships>');
  const gradient = degree => `<fill><gradientFill degree="${degree}">
    <stop position="0"><color rgb="FFFF0000"/></stop>
    <stop position="0.5"><color rgb="FF00FF00"/></stop>
    <stop position="1"><color rgb="FF0000FF"/></stop></gradientFill></fill>`;
  const borders = marks ? '<borders><border/><border diagonalUp="1" diagonalDown="1">'
    + '<diagonal style="thick"><color rgb="FFFF0000"/></diagonal></border></borders>' : '';
  zip.file('xl/styles.xml', `<styleSheet><fonts><font><name val="Courier New"/><sz val="24"/></font></fonts>
    <fills><fill><patternFill patternType="none"/></fill>${gradient(32)}${gradient(180)}</fills>
    ${borders}<cellXfs><xf fontId="0"/>
    <xf fontId="0" fillId="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf fontId="0" fillId="2" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf fontId="0" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    ${marks ? '<xf fontId="0" borderId="1" applyBorder="1"/>' : ''}
    </cellXfs></styleSheet>`);
  const row = (i, label) => `<row r="${i}" ht="42" customHeight="1"><c r="A${i}" s="${i}" t="inlineStr"><is><t>${label}</t></is></c></row>`;
  const rows = marks ? '<row r="1" ht="60" customHeight="1"><c r="A1" s="4"/></row>'
    + '<row r="2" ht="42" customHeight="1"><c r="A2"><v>60</v></c></row>'
    + '<row r="3" ht="42" customHeight="1"><c r="A3"><v>-60</v></c></row>'
    : row(1, 'Center label') + row(2, 'Left label') + row(3, 'Right label');
  const dataBars = marks ? `<extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:v="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"
    xmlns:m="http://schemas.microsoft.com/office/excel/2006/main"><v:conditionalFormattings>
    <v:conditionalFormatting><v:cfRule type="dataBar" priority="1"><v:dataBar minLength="0" maxLength="100" axisPosition="middle" showValue="0"
      direction="${rtl ? 'rightToLeft' : 'leftToRight'}" border="1" negativeBarBorderColorSameAsPositive="0">
      <v:cfvo type="num"><m:f>-100</m:f></v:cfvo><v:cfvo type="num"><m:f>100</m:f></v:cfvo>
      <v:fillColor rgb="FF0000FF"/><v:borderColor rgb="FF202020"/><v:negativeFillColor rgb="FF008000"/>
      <v:negativeBorderColor rgb="FF202020"/><v:axisColor rgb="FFFF0000"/>
    </v:dataBar></v:cfRule><m:sqref>A2:A3</m:sqref></v:conditionalFormatting>
    </v:conditionalFormattings></ext></extLst>` : '';
  zip.file('xl/worksheets/s1.xml', `<worksheet><sheetViews><sheetView rightToLeft="${Number(rtl)}"/></sheetViews>
    <cols><col min="1" max="16384" width="254" customWidth="1"/></cols>
    <sheetData>${rows}</sheetData>
    <mergeCells><mergeCell ref="A1:XFD1"/><mergeCell ref="A2:XFD2"/><mergeCell ref="A3:XFD3"/></mergeCells>${dataBars}</worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
