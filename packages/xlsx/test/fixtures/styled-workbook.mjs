import JSZip from 'jszip';
import { prefixXmlElements } from './worksheet-batches.mjs';

export async function createSavedWorksheetViewWorkbook() {
  const zip = new JSZip();
  const sheets = [
    ['Visible', '', 'auto="1"'],
    ['Hidden', ' showZeros="0" showRowColHeaders="0"', 'rgb="FF285AAB"'],
    ['Hidden RTL', ' showZeros="false" showRowColHeaders="false" rightToLeft="true"', 'theme="4" tint="0.5" rgb="FF000000"'],
    ['Formulas', ' showZeros="0" showRowColHeaders="0" showFormulas="1"', 'indexed="0"']
  ];
  const workbook = sheets.map(([name], index) => `<sheet name="${name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`);
  const relationships = sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Target="worksheets/view${index + 1}.xml"/>`);
  zip.file('xl/workbook.xml', `<workbook><sheets>${workbook.join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships>${relationships.join('')}`
    + '<Relationship Id="theme" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/saved.xml"/></Relationships>');
  zip.file('xl/theme/saved.xml', '<a:theme><a:themeElements><a:clrScheme>'
    + '<a:accent1><a:srgbClr val="006600"/></a:accent1></a:clrScheme></a:themeElements></a:theme>');
  zip.file('xl/styles.xml', [
    '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0;0;&quot;zero&quot;"/></numFmts>',
    '<cellXfs><xf/><xf numFmtId="1"/><xf numFmtId="164"/><xf numFmtId="14"/></cellXfs>',
    '<dxfs><dxf><fill><patternFill patternType="solid"><fgColor rgb="FFBBEEDD"/></patternFill></fill></dxf></dxfs>',
    '<colors><indexedColors><rgbColor rgb="FFF5CB5C"/></indexedColors></colors>',
    '</styleSheet>'
  ].join(''));
  for (const [index, [, view, color]] of sheets.entries()) {
    zip.file(`xl/worksheets/view${index + 1}.xml`, [
      `<worksheet><sheetPr><tabColor ${color}/></sheetPr><sheetViews><sheetView workbookViewId="0"${view}>`,
      '<pane xSplit="1" ySplit="1" topLeftCell="B2" state="frozen"/></sheetView></sheetViews>',
      '<sheetFormatPr defaultColWidth="14" defaultRowHeight="20"/>',
      '<sheetData><row r="1">',
      '<c r="A1"><v>0</v></c><c r="B1" t="inlineStr"><is><t>0</t></is></c>',
      '<c r="C1" t="b"><v>0</v></c><c r="D1" t="e"><v>#DIV/0!</v></c>',
      '<c r="E1" s="1"><v>0.125</v></c><c r="F1"><v>-0.0E+0</v></c>',
      '<c r="G1"><f>A1</f></c><c r="H1" s="2"><v>0</v></c>',
      '<c r="I1" s="3"><v>0</v></c><c r="J1" t="inlineStr"><is><t>Jump</t></is></c>',
      '</row><row r="2"><c r="A2"><v>5</v></c><c r="D2"><v>0</v></c></row>',
      '<row r="1048576"><c r="XFC1048576"><v>0</v></c><c r="XFD1048576"><f>COUNT(A1)</f></c></row></sheetData>',
      '<mergeCells><mergeCell ref="D2:F2"/></mergeCells>',
      '<conditionalFormatting sqref="A1"><cfRule type="cellIs" operator="equal" dxfId="0" priority="1">',
      '<formula>0</formula></cfRule></conditionalFormatting>',
      '<hyperlinks><hyperlink ref="J1" location="XFD1048576"/></hyperlinks></worksheet>'
    ].join(''));
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
export async function createStyleResourceWorkbook(prefixed = false, buffered = false) {
  const zip = new JSZip(), count = 8000;
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Resources" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  const fill = '<fill><patternFill patternType="solid"><fgColor indexed="0"/></patternFill></fill>';
  const border = '<border><left style="thin"><color indexed="0"/></left><right style="thick"/></border>';
  const base = '<xf fontId="0" fillId="0" borderId="0" numFmtId="164"><alignment horizontal="left"/></xf>';
  const normal = `<cellStyle name="Normal" builtinId="0" xfId="${count}"/>`;
  const xml = '<styleSheet><numFmts>' + '<numFmt numFmtId="164" formatCode="&quot;Batch resource number &quot;0.00"/>'.repeat(count)
    + '<numFmt numFmtId="164" formatCode="&quot;Tail &quot;0.000"/></numFmts>'
    + '<fonts>' + '<font><name val="Calibri"/><sz val="10"/><color indexed="0"/><family val="2"/></font>'.repeat(count)
    + '<font><name val="尾行字体"/><sz val="16"/><b/><color indexed="2"/></font></fonts>'
    + '<fills>' + fill.repeat(count) + fill.replace('indexed="0"', 'indexed="1"') + '</fills>'
    + '<borders>' + border.repeat(count) + border.replace('indexed="0"', 'indexed="2"') + '</borders>'
    + '<cellStyleXfs>' + base.repeat(count) + `<xf fontId="${count}" fillId="${count}" borderId="${count}" numFmtId="164"><alignment horizontal="right"/></xf></cellStyleXfs>`
    + '<cellXfs><xf/>' + `<xf xfId="${count}" fontId="0" applyFont="0"/></cellXfs>`
    + '<cellStyles>' + Array.from({ length: count }, (_, index) => `<cellStyle name="Source style resources ${index}" xfId="${index}" builtinId="3"/>`).join('')
    + normal + '</cellStyles>'
    + '<colors><indexedColors><rgbColor rgb="FFEEDDCC"/><rgbColor rgb="FF3678B2"/><rgbColor rgb="FF172E48"/></indexedColors></colors></styleSheet>';
  let styles = prefixed ? prefixXmlElements(xml, 'http://purl.oclc.org/ooxml/spreadsheetml/main') : xml;
  if (prefixed) styles = styles.replace('</main:fonts>', '<ext:font xmlns:ext="urn:ignored"/></main:fonts>');
  if (buffered) styles = styles.replace(/<\/(?:main:)?styleSheet>$/, '<!-- buffered -->$&');
  zip.file('xl/styles.xml', styles);
  zip.file('xl/worksheets/sheet.xml', '<worksheet><cols><col min="16384" max="16384" width="22" customWidth="1"/></cols>'
    + '<sheetData><row r="1"><c r="A1" s="0"><v>7</v></c></row>'
    + '<row r="1048576"><c r="XFD1048576" s="1"><v>42</v></c></row></sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createLargeStyleWorkbook({ prefixed = false, buffered = false, storedStyles = false,
  startupTheme = false, largeActiveSheet = false } = {}) {
  const zip = new JSZip(), count = 8000;
  if (startupTheme || largeActiveSheet) zip.comment = ' '.repeat(65_535);
  zip.file('xl/workbook.xml', '<workbook>'
    + (largeActiveSheet ? '<bookViews><workbookView activeTab="1"/></bookViews><sheets><sheet name="Cover" sheetId="2" r:id="cover"/>' : '<sheets>')
    + '<sheet name="Large Styles" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/>'
    + (largeActiveSheet ? '<Relationship Id="cover" Target="worksheets/cover.xml"/>' : '')
    + (startupTheme ? '<Relationship Id="theme" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/startup.xml"/>' : '')
    + '</Relationships>');
  if (startupTheme) zip.file('xl/theme/startup.xml', '<a:theme><a:themeElements><a:clrScheme>'
    + '<a:accent1><a:srgbClr val="3678B2"/></a:accent1></a:clrScheme></a:themeElements></a:theme>');
  const xml = '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0.000"/></numFmts>'
    + '<fonts><font/><font><b/><name val="Calibri"/></font></fonts>'
    + '<fills><fill/><fill><patternFill patternType="solid"><fgColor indexed="2"/></patternFill></fill>'
    + (startupTheme ? '<fill><patternFill patternType="solid"><fgColor theme="4"/></patternFill></fill>' : '') + '</fills>'
    + '<cellStyleXfs><xf fontId="1" numFmtId="164"/></cellStyleXfs><cellXfs><xf/>'
    + '<xf numFmtId="1" xfId="0"><alignment vertical="center" wrapText="0"/></xf>'.repeat(count)
    + '<xf fontId="0" applyFont="0" fillId="1" xfId="0"><alignment horizontal="right"/></xf>'
    + (startupTheme ? '<xf fillId="2"/>' : '') + '</cellXfs>'
    + '<dxfs><dxf><font><i/></font></dxf>'
    + '<dxf><fill><patternFill><bgColor rgb="FFFDE68A"/></patternFill></fill></dxf>'.repeat(count)
    + '<dxf><fill><patternFill><bgColor indexed="3"/></patternFill></fill><numFmt numFmtId="165" formatCode="0.0"/></dxf></dxfs>'
    + '<colors><indexedColors><rgbColor rgb="FF000000"/><rgbColor rgb="FFFFFFFF"/>'
    + '<rgbColor rgb="FF2266BB"/><rgbColor rgb="FFC1F1BF"/></indexedColors></colors></styleSheet>';
  const styles = prefixed ? prefixXmlElements(xml, 'http://purl.oclc.org/ooxml/spreadsheetml/main')
    .replace('</main:cellXfs>', '<ext:xf xmlns:ext="urn:ignored"/></main:cellXfs>') : xml;
  zip.file('xl/styles.xml', buffered ? styles.replace(/<\/(?:main:)?styleSheet>$/, '<!-- whole stylesheet -->$&') : styles,
    storedStyles ? { compression: 'STORE' } : undefined);
  if (largeActiveSheet) zip.file('xl/worksheets/cover.xml',
    '<worksheet><sheetData><row r="1"><c r="A1" t="str"><v>Cover</v></c></row></sheetData></worksheet>');
  const rows = largeActiveSheet ? Array.from({ length: 24_000 }, (_, index) => {
    const row = index + 2;
    return `<row r="${row}"><c r="A${row}"><v>${row}</v></c></row>`;
  }).join('') : '';
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetData>'
    + `<row r="1"><c r="A1" s="${count + 1}"><v>7</v></c>`
    + (startupTheme ? `<c r="B1" s="${count + 2}"><v>29</v></c>` : '') + '</row>'
    + rows
    + `<row r="1048576"><c r="XFD1048576" s="${count + 1}"><v>42</v></c></row></sheetData>`
    + `<conditionalFormatting sqref="XFD1048576"><cfRule type="expression" priority="1" dxfId="${count + 1}">`
    + '<formula>TRUE</formula></cfRule></conditionalFormatting></worksheet>',
  largeActiveSheet ? { compression: 'STORE' } : undefined);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createMergeBorderWorkbook({ includeTail = true, patterned = false } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Merge borders" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  const edge = (side, style, rgb) => `<${side} style="${style}"><color rgb="FF${rgb}"/></${side}>`;
  const blue = '1847C7', green = '127E22', red = 'CF1A1A';
  const borders = ['', edge('top', patterned ? 'dashDot' : 'thick', red) + edge('left', 'thick', red),
    edge('bottom', patterned ? 'dashDotDot' : 'double', blue) + edge('right', 'medium', green),
    edge('top', patterned ? 'mediumDashDotDot' : 'thick', blue), edge('left', patterned ? 'slantDashDot' : 'thick', green),
    edge('bottom', 'thick', red), edge('right', 'thick', red), edge('top', patterned ? 'slantDashDot' : 'thick', 'E78B12')];
  const styles = '<styleSheet><borders>' + borders.map(border => `<border>${border}</border>`).join('')
    + '</borders><cellXfs>' + borders.map((_, index) => `<xf borderId="${index}"/>`).join('') + '</cellXfs>'
    + `<dxfs><dxf><border><bottom style="none"/>${edge('right', patterned ? 'mediumDashDot' : 'thick', '8139BB')}</border></dxf></dxfs></styleSheet>`;
  zip.file('xl/styles.xml', patterned === 'standard'
    ? styles.replace(/style="(dashDot|(?:slantDashDot|dashDotDot)|mediumDashDot(?:Dot)?)"/g,
      (_, style) => `style="${style === 'dashDot' ? 'dashed' : style.startsWith('medium') ? 'mediumDashed' : 'dotted'}"`)
    : styles);
  const cell = (ref, style, text) => `<c r="${ref}" s="${style}"${text ? ` t="str"><v>${text}</v></c>` : '/>'}`;
  const row = (index, ...cells) => `<row r="${index}">${cells.join('')}</row>`;
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="12" defaultRowHeight="22.5" customHeight="1"/>'
    + '<cols><col min="2" max="2" width="18"/><col min="4" max="4" hidden="1"/></cols><sheetData>'
    + row(1, cell('A1', 1, 'Uniform'), '<c r="E1" s="1"><v>1</v></c>')
    + row(3, cell('C3', 2), cell('G3', 2))
    + (patterned ? row(4, cell('E4', 7, 'Slant'), cell('F4', 1, 'Pattern')) : '')
    + row(5, cell('A5', 1, 'Segmented'), cell('B5', 3), cell('C5', 3), cell('D5', 7), cell('AT5', 3))
    + row(8, cell('A8', 4)) + row(50, cell('J50', 7)) + row(110, cell('BA110', 6)) + row(150, cell('A150', 4))
    + row(204, cell('A204', 5), cell('AO204', 5), cell('BA204', 2))
    + (includeTail ? row(1048575, cell('XFB1048575', 1, 'Tail')) + row(1048576, cell('XFD1048576', 2)) : '')
    + '</sheetData><mergeCells><mergeCell ref="A1:C3"/><mergeCell ref="E1:G3"/><mergeCell ref="A5:BA204"/>'
    + (includeTail ? '<mergeCell ref="XFB1048575:XFD1048576"/>' : '') + '</mergeCells>'
    + '<conditionalFormatting sqref="E1"><cfRule type="cellIs" operator="equal" priority="1" dxfId="0"><formula>1</formula></cfRule></conditionalFormatting>'
    + '</worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createDiagonalBorderWorkbook({ patterned = false } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Diagonal borders" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  const red = '<diagonal style="thick"><color rgb="FFB91C1C"/></diagonal>';
  const green = `<diagonal style="${patterned ? 'mediumDashDot' : 'mediumDashed'}"><color indexed="17"/></diagonal>`;
  zip.file('xl/styles.xml', '<styleSheet><fills><fill/><fill><patternFill patternType="solid">'
    + '<fgColor rgb="FFFFF7DE"/></patternFill></fill></fills><borders><border/>'
    + `<border diagonalDown="true"><right style="thin"/>${red}</border>`
    + '<border diagonalUp="1"><diagonal style="double"><color theme="4"/></diagonal></border>'
    + `<border diagonalUp="1" diagonalDown="1">${green}</border><border>${red}</border></borders>`
    + '<cellStyleXfs><xf borderId="1"/></cellStyleXfs><cellXfs><xf borderId="0"/><xf borderId="1"/>'
    + '<xf borderId="2" fillId="1"/><xf borderId="3"/><xf borderId="4"/>'
    + '<xf xfId="0" applyBorder="0" borderId="0"/></cellXfs>'
    + `<dxfs><dxf><border diagonalUp="1">${green}</border></dxf><dxf><border><diagonal style="none"/></border></dxf></dxfs>`
    + '</styleSheet>');
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="10" defaultRowHeight="24" customHeight="1"/>'
    + '<sheetData><row r="1" ht="33" customHeight="1"><c r="A1" s="1" t="str"><v>Label</v></c>'
    + '<c r="B1" s="2"/><c r="C1" s="3"/><c r="D1" s="4"/><c r="E1" s="5"/></row>'
    + '<row r="2"><c r="B2" s="1"><v>21</v></c><c r="C2" s="1"><v>22</v></c></row>'
    + '<row r="10"><c r="A10" s="1" t="str"><v>Diagonal merge</v></c></row>'
    + '<row r="1048576"><c r="XFD1048576" s="2"><v>42</v></c></row></sheetData>'
    + '<mergeCells><mergeCell ref="A10:BA209"/></mergeCells>'
    + '<conditionalFormatting sqref="B2"><cfRule type="cellIs" operator="equal" priority="1" dxfId="0"><formula>21</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="C2"><cfRule type="cellIs" operator="equal" priority="2" dxfId="1"><formula>22</formula></cfRule></conditionalFormatting>'
    + '</worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createSharedBorderWorkbook({ rtl = false, frozen = false } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Shared borders" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  const stroke = (side, style, color) => `<${side} style="${style}"><color rgb="FF${color}"/></${side}>`;
  const end = rtl ? 'left' : 'right', start = rtl ? 'right' : 'left';
  const red = 'CC2222', blue = '2244CC', green = '197331', violet = '761E9C';
  const borders = ['', stroke(end, 'mediumDashDot', red) + stroke('bottom', 'mediumDashDot', red),
    stroke(start, 'dashDotDot', blue), stroke('top', 'dashDotDot', blue), stroke('bottom', 'mediumDashDotDot', violet),
    stroke('top', 'thick', green), stroke('top', 'thin', blue), stroke(start, 'mediumDashDot', blue),
    stroke(end, 'thin', blue), stroke('top', 'mediumDashDotDot', violet)];
  zip.file('xl/styles.xml', '<styleSheet><borders>' + borders.map(border => `<border>${border}</border>`).join('')
    + '</borders><cellXfs>' + borders.map((_, index) => `<xf borderId="${index}"/>`).join('')
    + `</cellXfs><dxfs><dxf><border>${stroke(start, 'mediumDashDot', violet)}</border></dxf></dxfs></styleSheet>`);
  const cell = (ref, style) => `<c r="${ref}" s="${style}"><v>1</v></c>`;
  zip.file('xl/worksheets/sheet.xml', `<worksheet><sheetViews><sheetView rightToLeft="${Number(rtl)}" showGridLines="0">`
    + (frozen ? '<pane xSplit="1" ySplit="1" topLeftCell="B3" state="frozen"/>' : '')
    + '</sheetView></sheetViews><sheetFormatPr defaultColWidth="12" defaultRowHeight="22.5" customHeight="1"/>'
    + '<cols><col min="3" max="3" hidden="1"/></cols><sheetData>'
    + `<row r="1">${cell('A1', 1)}${cell('B1', 2)}${cell('D1', 1)}${cell('E1', 7)}</row>`
    + '<row r="2" hidden="1"/>'
    + `<row r="3">${cell('A3', 3)}${cell('B3', 8)}${cell('D3', 2)}</row>`
    + `<row r="4">${cell('A4', 4)}</row>`
    + `<row r="6">${cell('A6', 6)}${cell('B6', 5)}${cell('D6', 9)}</row>`
    + `<row r="1048576">${cell('XFC1048576', 1)}${cell('XFD1048576', 2)}</row>`
    + '</sheetData><mergeCells><mergeCell ref="A4:D5"/></mergeCells>'
    + '<conditionalFormatting sqref="D3"><cfRule type="expression" priority="1" dxfId="0">'
    + '<formula>TRUE</formula></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createHairBorderWorkbook(rtl = false, style = 'hair') {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Hairline borders" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  const outline = ['left', 'right', 'top', 'bottom'].map(side => `<${side} style="${style}"/>`).join('');
  zip.file('xl/styles.xml', `<styleSheet><borders><border/><border>${outline}</border>`
    + '<border><top style="dotted"><color rgb="FF2244CC"/></top></border></borders>'
    + '<cellXfs><xf borderId="0"/><xf borderId="1"/><xf borderId="2"/></cellXfs></styleSheet>');
  const rows = [1, 2, 3, 4].map(row => `<row r="${row}"><c r="A${row}" s="1"/><c r="B${row}" s="1"/><c r="C${row}" s="1"/></row>`).join('');
  zip.file('xl/worksheets/sheet.xml', `<worksheet><sheetViews><sheetView rightToLeft="${Number(rtl)}" showGridLines="0"/></sheetViews>`
    + '<sheetFormatPr defaultColWidth="9.857421875" defaultRowHeight="13.5" customHeight="1"/>'
    + '<cols><col min="3" max="3" width="10" customWidth="1"/></cols>'
    + `<sheetData>${rows}<row r="5"><c r="B5" s="2"/></row></sheetData></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createStyledWorkbookFixture(general = false) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Styled" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="sheet" Target="worksheets/sheet.xml"/></Relationships>');
  zip.file('xl/theme/theme1.xml', '<a:theme><a:themeElements><a:clrScheme>'
    + '<a:dk1><a:sysClr val="windowText" lastClr="191919"/></a:dk1><a:accent1><a:srgbClr val="336699"/></a:accent1>'
    + '</a:clrScheme></a:themeElements></a:theme>');
  zip.file('xl/styles.xml', '<styleSheet>'
    + '<fonts><font><name val="Arial"/></font>'
    + '<font><name val="Courier New"/><sz val="12"/><i/><b/><u val="double"/><strike/><color theme="4" rgb="FFFFFFFF" tint="-0.5"/></font>'
    + '<font><name val="Georgia"/><color indexed="1"/></font></fonts>'
    + '<fills><fill><patternFill patternType="none"/></fill>'
    + '<fill><patternFill patternType="solid"><fgColor theme="" rgb="00FDE68A"/><bgColor rgb="FF000000"/></patternFill></fill>'
    + '<fill><patternFill patternType="solid"><fgColor theme="4" rgb="FF000000" indexed="1" tint="0.5"/></patternFill></fill>'
    + '<fill><gradientFill degree="90"><stop position="1"><color theme="1" rgb="FFFFFFFF"/></stop><stop position="0"><color indexed="8"/></stop></gradientFill></fill>'
    + '<fill><patternFill patternType="lightGrid"><fgColor rgb="FF114477"/><bgColor indexed="9"/></patternFill></fill></fills>'
    + '<borders><border/><border><top style="thin"><color rgb="FFB91C1C"/></top>'
    + '<right style="mediumDashed"><color indexed="12"/></right><bottom style="double"><color theme="4"/></bottom><left style="dotted"/></border></borders>'
    + '<cellStyleXfs><xf fontId="0"/><xf fontId="1" fillId="1" borderId="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellStyleXfs>'
    + '<cellXfs><xf fontId="0"/><xf fillId="1" fontId="0"><alignment horizontal="right" vertical="bottom" indent="1"/></xf>'
    + '<xf fillId="2" fontId="2"/><xf xfId="1" fontId="0" fillId="0" borderId="0" applyFont="0" applyFill="0" applyBorder="false" applyAlignment="0"><alignment horizontal="right"/></xf>'
    + '<xf fillId="3"/><xf fillId="4"/><xf xfId="1" fillId="3"><alignment horizontal="center" vertical="center"/></xf></cellXfs>'
    + '<colors><indexedColors><rgbColor rgb="FF000000"/><rgbColor rgb="FF0D332C"/></indexedColors></colors>'
    + '</styleSheet>');
  zip.file('xl/sharedStrings.xml', '<sst><si><t>Six short words should wrap into multiple lines even under narrow column constraints</t></si>'
    + '<si><t>Centered merged text</t></si></sst>');
  zip.file('xl/worksheets/sheet.xml', '<worksheet><sheetFormatPr defaultColWidth="12"/><cols>'
    + '<col min="1" max="1" width="8"/><col min="2" max="4" style="2" width="12"/><col min="4" max="5" style="4" width="12"/>'
    + '<col min="48" max="64" style="2" width="16"/></cols><sheetData>' + (general ? '<!-- general -->' : '')
    + '<row r="1"><c r="A1" s="3" t="s"><v>0</v></c><c r="C1" s="0"/><c r="D1" s="5"/><c r="E1" s="4"><v>4</v></c></row>'
    + '<row r="2" s="1" customFormat="1"><c r="B2" s="2"><v>7</v></c><c r="C2"/><c r="D2" s="3"><v>42</v></c></row>'
    + '<row r="90" s="3" customFormat="1"/><row r="500"><c r="A500" s="6" t="s"><v>1</v></c></row>'
    + '<row r="2000"><c r="BL2000"><v>15</v></c></row></sheetData>'
    + '<mergeCells><mergeCell ref="B90:AB130"/><mergeCell ref="A500:BL1700"/></mergeCells></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
