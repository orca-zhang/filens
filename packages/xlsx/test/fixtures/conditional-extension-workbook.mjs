import JSZip from 'jszip';
import { prefixXmlElements } from './worksheet-batches.mjs';

const row = (index, ...cells) => `<row r="${index}">${cells.join('')}</row>`;
const number = (ref, value) => `<c r="${ref}"><v>${value}</v></c>`;
const text = (ref, value) => `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${value}</t></is></c>`;
const formula = source => `<m:f>${source}</m:f>`;
const rule = (type, priority, body, attrs = '') => `<e:cfRule type="${type}" priority="${priority}"${attrs}>${body}</e:cfRule>`;
const group = (range, ...rules) => `<e:conditionalFormatting>${rules.join('')}<m:sqref>${range}</m:sqref></e:conditionalFormatting>`;
const fill = color => `<s:fill><s:patternFill><s:bgColor rgb="FF${color}"/></s:patternFill></s:fill>`;
const dxf = (...parts) => `<e:dxf>${parts.join('')}</e:dxf>`;

export async function createConditionalExtendedNumberWorkbook({ fillerRules = 0, prefixed = false } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Conditional Numerals" sheetId="1" r:id="s1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/></Relationships>');
  const ns = 'http://schemas.microsoft.com/office/spreadsheetml/2015/02/main';
  const localized = '[Blue][$-th-TH,0D00]0';
  const numberFormat = (attrs = '') => dxf(`<numFmt numFmtId="164" formatCode="0.00"${attrs}/>`);
  const expression = (range, priority, attrs) => group(range, rule('expression', priority, formula('TRUE') + numberFormat(attrs)));
  const filler = Array.from({ length: fillerRules }, (_, index) => expression(`A${index + 4}`, index + 5, ''));
  const extensions = [
    expression('A1', 1, ` num:formatCode16="${localized}"`),
    expression('B1', 2, ' xmlns:num="urn:unrelated" num:formatCode16="0.000"'),
    expression('C1', 3, ` xmlns:local="${ns}" local:formatCode16="${localized}"`),
    ...filler,
    expression('XFD1048576', 4, ` num:formatCode16="${localized}"`)
  ].join('');
  const worksheet = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:e="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"'
    + ' xmlns:m="http://schemas.microsoft.com/office/excel/2006/main">'
    + '<sheetFormatPr defaultColWidth="12"/><sheetData>'
    + row(1, number('A1', 39), number('B1', 42), number('C1', 73))
    + row(1048576, '<c r="XFD1048576"><f>A1+C1</f></c>') + '</sheetData>'
    + `<extLst><ext xmlns:num="${ns}" uri="{78C0D931-6437-407D-A8EE-F0AAD7539E65}">`
    + `<e:conditionalFormattings>${extensions}</e:conditionalFormattings></ext></extLst></worksheet>`;
  zip.file('xl/worksheets/s1.xml', prefixed ? prefixXmlElements(worksheet) : worksheet);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createConditionalExtensionWorkbook({ streamed = false, prefixed = false } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Extended Rules" sheetId="1" r:id="s1"/>'
    + '<sheet name="Settings" sheetId="2" r:id="s2"/></sheets><definedNames><definedName name="Cap">Settings!$A$1</definedName>'
    + '</definedNames></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/>'
    + '<Relationship Id="s2" Target="worksheets/s2.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><dxfs><dxf><font><i/><color rgb="FF990099"/></font></dxf></dxfs></styleSheet>');
  const scale = '<e:colorScale><e:cfvo type="min"/>'
    + `<e:cfvo type="formula">${formula('Cap')}</e:cfvo><e:color rgb="FF000000"/><e:color rgb="FFFFFFFF"/></e:colorScale>`;
  const extensions = [
    group('XFD1048576 A1:A3', rule('colorScale', 1, formula('A1>=20') + scale, ' activePresent="1"')),
    group('M3 B1:B3', rule('cellIs', 2, formula('C1') + formula('$C$2+10') + dxf(
      '<s:font><s:b/><s:color rgb="FF006644"/></s:font>', '<s:numFmt numFmtId="164" formatCode="0.00&quot; units&quot;"/>',
      fill('CCFFCC'), '<s:border><s:top style="thin"><s:color rgb="FF112233"/></s:top></s:border>'),
    ' operator="between" stopIfTrue="1"')),
    group('D1:D2', rule('expression', 3, formula('AND($B1>20,ISEVEN(ROW()))') + dxf(fill('FFEEDD')))),
    group('E1:E3', rule('containsBlanks', 4, formula('LEN(TRIM(E1))=0') + dxf(fill('DDFFEE')))),
    group('F1:F3', rule('top10', 5, dxf(fill('CCDDFF')), ' rank="1"'),
      rule('aboveAverage', 6, dxf('<s:font><s:b/></s:font>'))),
    group('G1', rule('colorScale', 7, scale, ' activePresent="1"')),
    group('G1', rule('cellIs', 8, formula('0'), ' operator="between"'),
      rule('expression', 22, formula('TRUE') + formula('1')),
      rule('containsText', 23, formula('TRUE') + formula('1') + formula('2'))),
    group('G2', rule('futureType', 10, '')),
    group('XFC1048576 H1:H3', rule('containsText', 11, formula('NOT(ISERROR(SEARCH(Settings!$A$2,H1)))')
      + formula('Settings!$A$2') + dxf(fill('CCFFEE')))),
    group('H1:H3', rule('notContainsText', 12, formula('ISERROR(SEARCH(Settings!$A$2,H1))')
      + formula('Settings!$A$2') + dxf(fill('FFEECC')))),
    group('I1:I3', rule('beginsWith', 13, formula('LEFT(I1,LEN("SKU"))="SKU"') + formula('"SKU"') + dxf('<s:font><s:b/></s:font>')),
      rule('endsWith', 14, formula('RIGHT(I1,LEN("end"))="end"') + formula('"end"') + dxf(fill('DDCCFF')))),
    group('J1:J3', rule('containsErrors', 15, formula('ISERROR(J1)') + dxf(fill('FFCCCC'))),
      rule('notContainsErrors', 16, formula('NOT(ISERROR(J1))') + dxf(fill('CCFFCC')))),
    group('XFB1048576 J1:J3', rule('expression', 17, formula('_xlfn.ISFORMULA(J1)') + dxf('<s:font><s:b/></s:font>'))),
    group('K1:K3', rule('colorScale', 19, '<e:colorScale><e:cfvo type="percentile"/><e:cfvo type="percent"/>'
      + '<e:cfvo type="max"/><e:color rgb="FF000000"/><e:color rgb="FFFF0000"/><e:color rgb="FFFFFFFF"/></e:colorScale>')),
    group('L1:L3', rule('iconSet', 20, '<e:iconSet iconSet="3Arrows"><e:cfvo type="num"/><e:cfvo type="formula"/>'
      + `<e:cfvo type="formula" gte="0">${formula('-2.5e+1')}</e:cfvo></e:iconSet>`))
  ].join('');
  const extraRows = streamed ? Array.from({ length: 14_000 }, (_, i) => row(i + 8, number(`H${i + 8}`, 1))).join('') : '';
  const worksheet = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:s="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:e="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"'
    + ' xmlns:m="http://schemas.microsoft.com/office/excel/2006/main">'
    + '<sheetFormatPr defaultColWidth="16"/><sheetData>'
    + row(1, number('A1', 10), number('B1', 15), number('C1', 9), number('D1', 0), text('E1', ' '), number('F1', 4),
      text('H1', 'has A? marker'), text('I1', 'SKU-start'), '<c r="J1"><f>NA()</f></c>', number('K1', -10), number('L1', -1))
    + row(2, number('A2', 20), number('B2', 25), number('C2', 12), number('D2', 1), text('E2', 'x'), number('F2', 7),
      text('H2', 'has Ax marker'), text('I2', 'other-END'), number('J2', 7), number('K2', 0), number('L2', 0))
    + row(3, number('A3', 30), number('B3', 8), number('C3', 5), number('F3', 5), number('H3', 123),
      text('I3', 'sKu-end'), '<c r="J3" t="e"><v>#VALUE!</v></c>', number('K3', 10), number('L3', 1))
    + extraRows + row(1048576, '<c r="XFB1048576"><f>1/0</f></c>', text('XFC1048576', 'Last a? marker'), number('XFD1048576', 40))
    + '</sheetData><conditionalFormatting sqref="B1:B3">'
    + '<cfRule type="expression" priority="9" dxfId="0"><formula>TRUE</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="J1:J3"><cfRule type="expression" priority="18" dxfId="0">'
    + '<formula>_xlfn.ISFORMULA(J1)</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="D2 C3"><cfRule type="expression" priority="21" dxfId="0">'
    + '<formula>C2&gt;3</formula></cfRule></conditionalFormatting>'
    + `<extLst><ext uri="{78C0D931-6437-407D-A8EE-F0AAD7539E65}"><e:conditionalFormattings>${extensions}`
    + '</e:conditionalFormattings></ext></extLst></worksheet>';
  zip.file('xl/worksheets/s1.xml', prefixed ? prefixXmlElements(worksheet) : worksheet);
  zip.file('xl/worksheets/s2.xml', `<worksheet><sheetData>${row(1, number('A1', 40))}${row(2, text('A2', 'a~?*'))}</sheetData></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createAttributeConditionalExtensionWorkbook({ streamed = false } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Attribute Rules" sheetId="1" r:id="s1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><dxfs><dxf><fill><patternFill><bgColor rgb="FFFFCCCC"/></patternFill></fill></dxf></dxfs></styleSheet>');
  const highlight = dxf(fill('CCEEDD'));
  const extensions = [
    group('A1:A2 XFD1048576', rule('containsText', 1, highlight, ' text="a~?*" stopIfTrue="1"')),
    group('B1:B2', rule('notContainsText', 2, highlight, ' text="*end"')),
    group('C1:C2', rule('beginsWith', 3, highlight, ' text="+"')),
    group('D1:D2', rule('endsWith', 4, highlight, ' text="-"')),
    group('E1:E3', rule('containsBlanks', 5, highlight)),
    group('F1:F2', rule('notContainsBlanks', 6, highlight)),
    group('G1:G2', rule('containsErrors', 7, highlight)),
    group('H1:H2', rule('notContainsErrors', 8, highlight)),
    group('I1', rule('containsText', 9, formula('FALSE') + highlight, ' text="yes"')),
    group('I2', rule('containsText', 10, formula('') + highlight, ' text="yes"'))
  ].join('');
  const extraRows = streamed ? Array.from({ length: 14_000 }, (_, index) => row(index + 8, number(`A${index + 8}`, 1))).join('') : '';
  const error = ref => `<c r="${ref}" t="e"><v>#N/A</v></c>`;
  const xml = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:s="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:e="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"'
    + ' xmlns:m="http://schemas.microsoft.com/office/excel/2006/main"><sheetData>'
    + row(1, text('A1', 'has A? marker'), text('B1', 'matches the end'), text('C1', '+start'), text('D1', 'tail-'),
      text('E1', '  '), text('F1', 'filled'), '<c r="G1"><f>NA()</f></c>', number('H1', 7), text('I1', 'yes'))
    + row(2, text('A2', 'has AX marker'), text('B2', 'first'), text('C2', 'mid+text'), text('D2', '-tail'),
      text('E2', 'filled'), text('F2', '  '), number('G2', 7), error('H2'), text('I2', 'yes'))
    + extraRows + row(1048576, text('XFD1048576', 'last a? marker')) + '</sheetData>'
    + '<conditionalFormatting sqref="A1:A2"><cfRule type="expression" priority="11" dxfId="0">'
    + '<formula>TRUE</formula></cfRule></conditionalFormatting>'
    + `<extLst><ext uri="{78C0D931-6437-407D-A8EE-F0AAD7539E65}"><e:conditionalFormattings>${extensions}`
    + '</e:conditionalFormattings></ext></extLst></worksheet>';
  zip.file('xl/worksheets/s1.xml', streamed ? prefixXmlElements(xml) : xml);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createConditionalBorderWorkbook({ streamed = false, prefixed = false, rtl = false } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Conditional Borders" sheetId="1" r:id="s1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><dxfs><dxf><border><vertical style="thin"><color rgb="FF004488"/></vertical>'
    + '<horizontal style="thin"><color rgb="FFAA2200"/></horizontal></border></dxf><dxf><border>'
    + '<top style="thin"><color rgb="FF556677"/></top></border></dxf></dxfs></styleSheet>');
  const extraRows = streamed ? Array.from({ length: 14_000 }, (_, i) => row(i + 8, number(`A${i + 8}`, 1))).join('') : '';
  const extensions = group('A1:B1', rule('expression', 1, formula('TRUE') + dxf('<s:border><s:vertical style="none"/></s:border>')))
    + group('XFC1048575:XFD1048576', rule('expression', 4, formula('TRUE') + dxf('<s:border>'
      + '<s:vertical style="thin"><s:color rgb="FF667788"/></s:vertical>'
      + '<s:horizontal style="thin"><s:color rgb="FF334455"/></s:horizontal></s:border>')));
  const worksheet = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:s="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:e="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"'
    + ' xmlns:m="http://schemas.microsoft.com/office/excel/2006/main">'
    + `<sheetViews><sheetView workbookViewId="0" rightToLeft="${Number(rtl)}"/></sheetViews>`
    + '<sheetFormatPr defaultColWidth="10"/><sheetData>'
    + row(1, number('A1', 1), number('B1', 2), number('C1', 3), number('E1', 4))
    + row(2, number('A2', 5)) + row(5, number('A5', 6))
    + extraRows + row(1048576, number('XFD1048576', 7)) + '</sheetData>'
    + '<mergeCells><mergeCell ref="A2:B3"/><mergeCell ref="E1:F2"/><mergeCell ref="A5:XFC5"/></mergeCells>'
    + '<conditionalFormatting sqref="A1:C3 C3:D4 E1:F2 A5:XFD5">'
    + '<cfRule type="expression" priority="2" dxfId="0"><formula>TRUE</formula></cfRule></conditionalFormatting>'
    + '<conditionalFormatting sqref="A1"><cfRule type="expression" priority="3" dxfId="1">'
    + '<formula>TRUE</formula></cfRule></conditionalFormatting>'
    + `<extLst><ext uri="{78C0D931-6437-407D-A8EE-F0AAD7539E65}"><e:conditionalFormattings>${extensions}`
    + '</e:conditionalFormattings></ext></extLst></worksheet>';
  zip.file('xl/worksheets/s1.xml', prefixed ? prefixXmlElements(worksheet) : worksheet);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createConditionalExtensionTargets(count = 3, { prefixed = false, unique = false } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Rule Targets" sheetId="1" r:id="s1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><dxfs><dxf><font><i/></font></dxf></dxfs></styleSheet>');
  const style = dxf(fill('CCFFCC'), '<s:font><s:b/><s:color rgb="FF006644"/></s:font>',
    '<s:numFmt numFmtId="164" formatCode="0.00"/>', '<s:border><s:bottom style="thin"><s:color rgb="FF112233"/></s:bottom></s:border>');
  const target = (range, priority, predicate = '$B$1') => group(range, rule('cellIs', priority, formula(predicate) + style,
    ' operator="greaterThan"'));
  const repeated = Array.from({ length: count }, (_, index) => target(`A${index + 1}`, index + 2, unique ? `$B$1+${index}` : undefined));
  const worksheet = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:s="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:e="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"'
    + ' xmlns:m="http://schemas.microsoft.com/office/excel/2006/main"><sheetData>'
    + row(1, number('A1', 4), number('B1', 2)) + row(2, number('A2', 1))
    + row(1048576, number('XFD1048576', 9)) + '</sheetData><conditionalFormatting sqref="A1">'
    + '<cfRule type="expression" priority="1" dxfId="0"><formula>TRUE</formula></cfRule></conditionalFormatting>'
    + '<extLst><ext uri="{78C0D931-6437-407D-A8EE-F0AAD7539E65}"><e:conditionalFormattings>'
    + repeated.join('') + target('XFD1048576', count + 2) + '</e:conditionalFormattings></ext></extLst></worksheet>';
  zip.file('xl/worksheets/s1.xml', prefixed ? prefixXmlElements(worksheet) : worksheet);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
