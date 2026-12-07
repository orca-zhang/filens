import JSZip from 'jszip';
import { prefixXmlElements } from './worksheet-batches.mjs';

export async function createRepeatedConditionalWorkbook(duplicates = 2000,
  { storeWorksheet = false, prefixed = false, linkedBar = false, separateGroups = false, precedingExtensions = false,
    phoneticProperties = false, dataValidationCount = 0, precedingValidationCount = 1, trailingValidationExtension = false,
    hyperlinkCount = 0, groupExtensionRecords = 0, extendedGroupExtension = false, extendedTargetCount = 0, baseTargetCount = 0,
    ignoredErrorCount = 0, ignoredErrorsExtension } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Repeated Rules" sheetId="1" r:id="s1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/></Relationships>');
  const fill = rgb => `<fill><patternFill><bgColor rgb="FF${rgb}"/></patternFill></fill>`;
  const styles = [fill('FFCDD2'), fill('DCFCE7'), '<font><b/></font>', '<font><i/></font>',
    '<numFmt numFmtId="165" formatCode="0.0"/>', fill('CCDDFF')];
  zip.file('xl/styles.xml', `<styleSheet><dxfs>${styles.map(style => `<dxf>${style}</dxf>`).join('')}</dxfs></styleSheet>`);
  const whole = 'A1:XFD1048576';
  const target = count => count ? ['$A$1:$B$4',
    ...Array.from({ length: count }, (_, index) => `XFC${index + 10}`), 'XFD1048576'].join(' ') : whole;
  const values = 'A1:B4 XFD1048576';
  const smaller = 'D1:D2 D4:D5';
  const baseRule = (priority, style, formula, stop = false) => `<cfRule type="expression" priority="${priority}" dxfId="${style}"`
    + `${stop ? ' stopIfTrue="1"' : ''}><formula>${formula}</formula></cfRule>`;
  const group = (range, body) => `<conditionalFormatting sqref="${range}">${body}</conditionalFormatting>`;
  const red = (priority) => `<e:cfRule type="expression" priority="${priority}"><m:f>A1&gt;0</m:f>`
    + `<e:dxf>${styles[0]}</e:dxf></e:cfRule>`;
  const extensionGroup = (range, body, trailer = '') =>
    `<e:conditionalFormatting>${body}<m:sqref>${range}</m:sqref>${trailer}</e:conditionalFormatting>`;
  const bar = linkedBar ? '<cfRule type="dataBar" priority="12"><dataBar><cfvo type="min"/><cfvo type="max"/>'
    + '<color rgb="FF0000FF"/></dataBar><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}">'
    + '<e:id>{BAR}</e:id></ext></extLst></cfRule><cfRule type="expression" priority="0"/>' : '';
  const barExtension = linkedBar ? '<e:cfRule type="dataBar" id="{bar}"><e:dataBar gradient="0" direction="rightToLeft">'
    + '<e:cfvo type="autoMin"/><e:cfvo type="autoMax"/><e:fillColor rgb="FF00FF00"/></e:dataBar>'
    + '<m:f>A1&gt;0</m:f></e:cfRule><e:cfRule type="unsupported" priority="13"/>' : '';
  const repetitions = Math.floor(duplicates / 2);
  const repeatedBase = Array.from({ length: repetitions }, (_, index) => baseRule(index + 20, 0, 'A1&gt;0'));
  const repeatedExtension = Array.from({ length: duplicates - repetitions }, (_, index) => red(index + repetitions + 20));
  const groupPrefix = extendedGroupExtension ? 'e:' : '';
  const groupExtension = groupExtensionRecords ? `<${groupPrefix}extLst><ext uri="urn:fixture:rule-metadata">`
    + '<extra:properties xmlns:extra="urn:fixture:properties">'
    + '<extra:property label="a > b"/>'.repeat(groupExtensionRecords)
    + `</extra:properties></ext></${groupPrefix}extLst>` : '';
  const base = [group(target(baseTargetCount), bar + baseRule(2, 1, 'A1&gt;0') + baseRule(3, 2, 'AND(A1&gt;0,COLUMN()=2)', true)
    + baseRule(4, 3, 'A1&gt;0') + (separateGroups ? '' : repeatedBase.join('')) + (extendedGroupExtension ? '' : groupExtension)),
  ...(separateGroups ? repeatedBase.map(rule => group(whole, rule)) : []),
  group(values, '<cfRule type="top10" priority="5" rank="1" dxfId="4"/>'),
  group(smaller, baseRule(7, 5, '$C1&gt;0')), group('D4:D5 D1:D2', baseRule(8, 5, '$C1&gt;0')),
  group('F1', baseRule(9, 5, 'TRUE') + baseRule(10, 5, 'TRUE', true) + baseRule(11, 3, 'TRUE'))].join('');
  const extension = extensionGroup(target(extendedTargetCount), red(1) + (separateGroups ? '' : repeatedExtension.join('')) + barExtension,
    extendedGroupExtension ? groupExtension : '')
    + (separateGroups ? repeatedExtension.map(rule => extensionGroup(whole, rule)).join('') : '')
    + extensionGroup(values, '<e:cfRule type="aboveAverage" priority="6"><e:dxf><font><strike/></font></e:dxf></e:cfRule>');
  const validations = precedingExtensions ? `<ext uri="{CCE6A557-97BC-4B89-ADB6-D9C93CAAB3DF}"><e:dataValidations count="${precedingValidationCount}">`
    + Array.from({ length: precedingValidationCount }, (_, index) => '<e:dataValidation type="whole" operator="greaterThan">'
      + `<e:formula1><m:f>0</m:f></e:formula1><m:sqref>F${index + 1}</m:sqref></e:dataValidation>`).join('')
    + '</e:dataValidations></ext>' : '';
  const siblings = precedingExtensions ? '<ext uri="urn:fixture:empty"/>'
    + '<ext uri="urn:fixture:metadata" xmlns:e="urn:fixture:other"><e:meta><extLst><ext uri="urn:fixture:nested">'
    + '<e:item value="a > b"/></ext></extLst></e:meta></ext>' : '';
  const hyperlinks = hyperlinkCount ? '<hyperlinks>'
    + Array.from({ length: hyperlinkCount }, (_, index) =>
      `<hyperlink ref="G${index + 1}" location="'Repeated Rules'!A1" tooltip="Check inventory &amp; shipping notes."${index ? '' : ' display="Inventory start"'}/>`).join('')
    + '</hyperlinks>' : '';
  const ignoredErrors = ignoredErrorCount && !ignoredErrorsExtension ? '<ignoredErrors>'
    + Array.from({ length: ignoredErrorCount }, (_, index) => `<ignoredError sqref="G${index + 1}" numberStoredAsText="1"/>`).join('')
    + '</ignoredErrors>' : '';
  const extendedIgnoredErrors = ignoredErrorsExtension ? '<ext uri="{01252117-D84E-4E92-8308-4BE1C098FCBB}"><e:ignoredErrors>'
    + Array.from({ length: ignoredErrorCount }, (_, index) => '<e:ignoredError numberStoredAsText="1"><m:sqref>'
      + Array.from({ length: 8192 }, (_, offset) => `G${(index * 8192 + offset) * 2 + 1}`).join(' ')
      + '</m:sqref></e:ignoredError>').join('')
    + '</e:ignoredErrors></ext>' : '';
  const worksheet = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:e="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:m="http://schemas.microsoft.com/office/excel/2006/main">'
    + '<sheetData><row r="1"><c r="A1"><v>4</v></c><c r="B1"><v>5</v></c><c r="C1"><v>1</v></c><c r="F1"><v>0</v></c></row>'
    + '<row r="2"><c r="A2"><v>-1</v></c><c r="B2"><v>1</v></c></row><row r="3"><c r="A3"><v>6</v></c></row>'
    + '<row r="1048576"><c r="XFD1048576"><v>9</v></c></row></sheetData>'
    + (phoneticProperties ? '<phoneticPr fontId="0"/>' : '') + base
    + (dataValidationCount ? `<dataValidations count="${dataValidationCount}">`
      + Array.from({ length: dataValidationCount }, (_, index) =>
        `<dataValidation type="whole" operator="greaterThan" sqref="F${index + 1}"><formula1>0</formula1></dataValidation>`).join('')
      + '</dataValidations>' : '') + hyperlinks
    + (dataValidationCount ? '<pageMargins left="0.7" right="0.7"/>' : '')
    + ignoredErrors
    + '<extLst>' + (ignoredErrorsExtension === 'before' ? extendedIgnoredErrors : '') + (trailingValidationExtension ? '' : validations) + siblings
    + '<ext uri="{78C0D931-6437-407D-A8EE-F0AAD7539E65}"><e:conditionalFormattings>' + extension
    + '</e:conditionalFormattings></ext>' + (trailingValidationExtension ? validations : '')
    + (ignoredErrorsExtension === 'after' ? extendedIgnoredErrors : '') + '</extLst></worksheet>';
  zip.file('xl/worksheets/s1.xml', prefixed ? prefixXmlElements(worksheet) : worksheet,
    { compression: storeWorksheet ? 'STORE' : 'DEFLATE' });
  if (storeWorksheet) zip.file('xl/media/padding.bin', new Uint8Array(128 * 1024), { compression: 'STORE' });
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
