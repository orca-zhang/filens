import JSZip from 'jszip';

export const patternFills = [
  ['darkGray', 48], ['mediumGray', 32], ['lightGray', 16], ['gray125', 8], ['gray0625', 4],
  ['darkHorizontal', 32], ['lightHorizontal', 16], ['darkVertical', 32], ['lightVertical', 16],
  ['darkDown', 32], ['lightDown', 16], ['darkUp', 32], ['lightUp', 16],
  ['darkGrid', 32], ['lightGrid', 28], ['darkTrellis', 48], ['lightTrellis', 24]
];

export async function createPatternFillWorkbook() {
  const zip = new JSZip();
  const names = ['Patterns', 'Clipped LTR', 'Clipped RTL'];
  const add = (name, xml) => zip.file(name, xml, { date: new Date('2020-01-01T00:00:00Z') });
  const fill = (kind, fg = 'CC1010', bg = 'EEEECC') =>
    `<fill><patternFill patternType="${kind}"><fgColor rgb="FF${fg}"/><bgColor rgb="FF${bg}"/></patternFill></fill>`;
  add('xl/workbook.xml', '<workbook><sheets>' + names.map((name, i) =>
    `<sheet name="${name}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('') + '</sheets></workbook>');
  add('xl/_rels/workbook.xml.rels', '<Relationships>' + names.map((_, i) =>
    `<Relationship Id="r${i + 1}" Target="worksheets/s${i + 1}.xml"/>`).join('') + '</Relationships>');
  add('xl/styles.xml', '<styleSheet><fonts><font><name val="Courier New"/><sz val="24"/></font></fonts>'
    + '<fills><fill/>' + patternFills.map(([kind]) => fill(kind)).join('') + '</fills>'
    + '<cellXfs><xf/>' + patternFills.map((_, index) => `<xf fillId="${index + 1}"/>`).join('') + '</cellXfs>'
    + `<dxfs><dxf>${fill('lightVertical', '0044AA', 'FFDDFA')}</dxf></dxfs></styleSheet>`);
  const patterns = patternFills.map((_, index) => {
    const row = index + 1;
    const extra = row === 1 ? '<c r="B1"><v>5</v></c><c r="C1"><v>6</v></c>' : '';
    return `<row r="${row}"><c r="A${row}" s="${row}"/>${extra}</row>`;
  }).join('');
  add('xl/worksheets/s1.xml', '<worksheet><sheetFormatPr defaultColWidth="8" defaultRowHeight="16" customHeight="1"/>'
    + '<sheetData>' + patterns + '</sheetData>'
    + '<conditionalFormatting sqref="B1"><cfRule type="expression" priority="1" dxfId="0"><formula>TRUE</formula></cfRule></conditionalFormatting>'
    + '<extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"'
    + ' xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:conditionalFormattings><x14:conditionalFormatting>'
    + '<x14:cfRule type="expression" priority="2"><xm:f>TRUE</xm:f><x14:dxf>'
    + fill('darkVertical', '0044AA', 'FFDDFA') + '</x14:dxf></x14:cfRule><xm:sqref>C1</xm:sqref>'
    + '</x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst></worksheet>');
  for (const rtl of [false, true]) {
    const style = patternFills.findIndex(([name]) => name === 'gray0625') + 1;
    add(`xl/worksheets/s${rtl ? 3 : 2}.xml`, `<worksheet><sheetViews><sheetView rightToLeft="${Number(rtl)}"/></sheetViews>
      <sheetFormatPr defaultRowHeight="56.25" customHeight="1"/>
      <cols><col min="1" max="16384" width="254" customWidth="1"/></cols>
      <sheetData><row r="1"><c r="A1" s="${style}"/></row></sheetData>
      <mergeCells><mergeCell ref="A1:XFD1048576"/></mergeCells></worksheet>`);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
