import JSZip from 'jszip';
import { prefixXmlElements } from './worksheet-batches.mjs';

const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relate = (id, kind, target) => `<Relationship Id="${id}" Type="${relationships}/${kind}" Target="${target}"/>`;
const row = (index, ...cells) => `<row r="${index}">${cells.join('')}</row>`;
const text = (ref, value) => `<c r="${ref}" t="str"><v>${value}</v></c>`;
const number = (ref, value, style = '') => `<c r="${ref}"${style}><v>${value}</v></c>`;
const fill = (rgb, attribute = 'bgColor') => `<fill><patternFill patternType="solid"><${attribute} rgb="FF${rgb}"/></patternFill></fill>`;
const line = (side, color, style) => `<${side} style="${style}"><color rgb="FF${color}"/></${side}>`;

export async function createStyledTableWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook xmlns="${spreadsheet}" xmlns:r="${relationships}"><sheets>
    <sheet name="Styled Tables" sheetId="1" r:id="sheet"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships>${relate('sheet', 'worksheet', 'worksheets/sheet.xml')}</Relationships>`);
  zip.file('xl/worksheets/_rels/sheet.xml.rels', `<Relationships>${relate('small', 'table', '../tables/small.xml')}${relate('large', 'table', '../tables/large.xml')}</Relationships>`);
  const tablePart = (id, name, ref, names, options) => `<table xmlns="${spreadsheet}" id="${id}" name="${name}"
    displayName="${name}" ref="${ref}" totalsRowCount="1"><tableColumns count="${names.length}">${names.map((label, index) =>
      `<tableColumn id="${index + 1}" name="${label}"/>`).join('')}</tableColumns>
    <tableStyleInfo name="Custom Ledger" ${options}/></table>`;
  zip.file('xl/tables/small.xml', tablePart(1, 'Ledger', 'B2:E8', ['Description', 'Amount', 'Manual', 'Status'],
    'showRowStripes="1" showColumnStripes="1" showFirstColumn="1" showLastColumn="1"'));
  zip.file('xl/tables/large.xml', tablePart(2, 'LargeLedger', 'XFA2:XFD1048576', ['Type', 'Entry', 'Hidden', 'Value'],
    'showRowStripes="0" showColumnStripes="1"'));
  const differentials = [
    fill('E8F5E9'), fill('D0D5DB'), fill('DCEBFF'), fill('FFF2CC'),
    '<font><b/><color rgb="FFFFFFFF"/></font>' + fill('203060'), fill('1843AE'), fill('F3A243'),
    fill('CCA8EE'), fill('CDF5DB'), fill('C87597'), fill('8AC1CC'),
    '<border>' + ['top', 'left', 'bottom', 'right'].map(side => line(side, 'B91C1C', 'medium')).join('')
      + line('horizontal', '156582', 'thin') + line('vertical', '156582', 'thin') + '</border>'
      + '<numFmt numFmtId="165" formatCode="0.0"/>'
  ];
  const elements = [
    ['totalRow', 7], ['firstHeaderCell', 5], ['lastHeaderCell', 6], ['firstColumn', 8], ['lastColumn', 9],
    ['firstRowStripe', 2, 2], ['secondRowStripe', 3], ['firstColumnStripe', 0], ['secondColumnStripe', 1, 2],
    ['headerRow', 4], ['lastTotalCell', 10], ['wholeTable', 11]
  ];
  zip.file('xl/styles.xml', `<styleSheet xmlns="${spreadsheet}">
    <numFmts><numFmt numFmtId="164" formatCode="&quot;local &quot;0"/></numFmts>
    <fonts><font><name val="Calibri"/></font></fonts><fills>${fill('FFFFFF', 'fgColor')}${fill('B9A0DD', 'fgColor')}</fills>
    <cellXfs><xf/><xf fillId="1" numFmtId="164" applyFill="1" applyNumberFormat="1"/><xf numFmtId="2" applyNumberFormat="1"/></cellXfs>
    <dxfs>${differentials.map(style => '<dxf>' + style + '</dxf>').join('')}</dxfs>
    <tableStyles><tableStyle name="Custom Ledger" pivot="0">${elements.map(([region, id, size]) =>
      `<tableStyleElement type="${region}" dxfId="${id}"${size ? ` size="${size}"` : ''}/>`).join('')}</tableStyle></tableStyles>
    </styleSheet>`);
  zip.file('xl/worksheets/sheet.xml', `<worksheet xmlns="${spreadsheet}" xmlns:r="${relationships}">
    <sheetFormatPr defaultColWidth="16"/><cols><col min="16383" max="16383" hidden="1"/></cols><sheetData>
    ${row(2, text('B2', 'Description'), text('C2', 'Amount'), text('D2', 'Manual'), text('E2', 'Status'),
      text('XFA2', 'Type'), text('XFB2', 'Entry'), text('XFC2', 'Hidden'), text('XFD2', 'Value'))}
    ${row(3, text('B3', 'Record'), number('C3', 7), number('D3', 12, ' s="1"'))}
    ${row(4, number('D4', 20))}
    <row r="5" hidden="1"/>
    ${row(6, number('D6', 4.5, ' s="2"'))}
    ${row(8, text('B8', 'Total'), '<c r="C8"><f>SUM(Ledger[Amount])</f></c>')}
    </sheetData><conditionalFormatting sqref="D4"><cfRule type="expression" priority="1" dxfId="0"><formula>TRUE</formula></cfRule></conditionalFormatting>
    <tableParts count="2"><tablePart r:id="small"/><tablePart r:id="large"/></tableParts></worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createPresetTableWorkbook() {
  const zip = await JSZip.loadAsync(await createStyledTableWorkbook());
  for (const [part, preset] of [['small', 'TableStyleMedium2'], ['large', 'TableStyleDark11']]) {
    const path = `xl/tables/${part}.xml`;
    const table = await zip.file(path).async('string');
    zip.file(path, table.replace('name="Custom Ledger"', `name="${preset}"`));
  }
  zip.file('xl/theme/theme1.xml', '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
    + '<a:themeElements><a:clrScheme name="Test">'
    + '<a:lt1><a:srgbClr val="F8FCFF"/></a:lt1><a:dk1><a:srgbClr val="152238"/></a:dk1>'
    + '<a:accent1><a:srgbClr val="2468AC"/></a:accent1><a:accent5><a:srgbClr val="008899"/></a:accent5>'
    + '<a:accent6><a:srgbClr val="C36324"/></a:accent6></a:clrScheme></a:themeElements></a:theme>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createDeferredDifferentialWorkbook({ count = 12_000, stored = false, prefixed = false, mixed = false, dense = false } = {}) {
  const zip = await JSZip.loadAsync(await createTableDifferentialWorkbook());
  const addFirstSheet = async (path, end, xml) => {
    const original = await zip.file(path).async('string');
    zip.file(path, original.replace(end, end + xml));
  };
  await addFirstSheet('xl/workbook.xml', '<sheets>', '<sheet name="Overview" sheetId="2" r:id="overview"/>');
  await addFirstSheet('xl/_rels/workbook.xml.rels', '<Relationships>', relate('overview', 'worksheet', 'worksheets/overview.xml'));
  zip.file('xl/worksheets/overview.xml', `<worksheet xmlns="${spreadsheet}"><sheetData>${row(1, text('A1', 'Overview ready'))}</sheetData></worksheet>`);
  const stylePath = 'xl/styles.xml';
  const differential = rgb => `<dxf><font><b/><color rgb="FF${rgb}"/></font>${fill(rgb)}</dxf>`;
  const padding = '<dxf/>' + (dense ? Array.from({ length: count - 1 }, (_, index) =>
    differential((0x100001 + index).toString(16))).join('') : differential('AA0101').repeat(count - 1));
  let styles = await zip.file(stylePath).async('string');
  styles = styles.replace(/( dxfId=")(\d+)/g, (_, start, id) => start + (Number(id) + count))
    .replace('<dxfs>', '<dxfs>' + padding)
    .replace('<tableStyles>', '<tableStyles><tableStyle name="Unused"><tableStyleElement type="wholeTable" dxfId="1"/></tableStyle>');
  if (mixed) styles = styles.replace('<dxfs>', '<dxfs><other:dxf xmlns:other="urn:foreign"/>')
    .replace('<dxf/>', `<alt:dxf xmlns:alt="${spreadsheet}"/>`);
  if (prefixed) styles = prefixXmlElements(styles, spreadsheet);
  zip.file(stylePath, styles, { compression: stored ? 'STORE' : 'DEFLATE' });
  const sheetPath = 'xl/worksheets/sheet.xml';
  const sheet = await zip.file(sheetPath).async('string');
  const denseRules = dense ? Array.from({ length: count }, (_, index) =>
    `<conditionalFormatting sqref="J${index + 20}"><cfRule type="expression" priority="${index + 3}" dxfId="${count - index - 1}">`
      + '<formula>TRUE</formula></cfRule></conditionalFormatting>').join('') : '';
  zip.file(sheetPath, sheet.replace('dxfId="0"', `dxfId="${count}"`).replace('<tableParts', denseRules + '<tableParts')
    .replace('</conditionalFormatting>', '</conditionalFormatting>'
      + `<conditionalFormatting sqref="E4"><cfRule type="expression" priority="2" dxfId="${count + 21}"><formula>TRUE</formula></cfRule></conditionalFormatting>`));
  for (const name of ['small', 'large']) {
    const path = `xl/tables/${name}.xml`;
    const table = await zip.file(path).async('string');
    zip.file(path, table.replace(/(DxfId=")(\d+)/g, (_, start, id) => start + (Number(id) + count)));
  }
  if (stored) zip.file('tail.txt', ' '.repeat(256 * 1024), { compression: 'STORE' });
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createTableDifferentialWorkbook({ prefixed = false } = {}) {
  const zip = await JSZip.loadAsync(await createStyledTableWorkbook());
  const extraStyles = [
    fill('FDE68A'), fill('CCFBF1'), fill('FDE2E4'),
    fill('DBEAFE') + '<numFmt numFmtId="166" formatCode="&quot;USD &quot;0.00"/>',
    fill('FED7AA'), fill('E9D5FF') + '<numFmt numFmtId="167" formatCode="0.000"/>',
    fill('FF0000') + '<border>' + ['top', 'left', 'bottom', 'right'].map(side => line(side, 'B45309', 'thin')).join('') + '</border>',
    '<border>' + line('bottom', '0891B2', 'thin') + '</border>',
    '<border>' + line('bottom', 'A21CAF', 'thin') + '</border>'
  ];
  const stylesPath = 'xl/styles.xml';
  const styles = await zip.file(stylesPath).async('string');
  zip.file(stylesPath, styles.replace('</dxfs>', extraStyles.map(style => `<dxf>${style}</dxf>`).join('') + '</dxfs>'));
  const tableFormats = ' headerRowDxfId="12" dataDxfId="13" totalsRowDxfId="14" tableBorderDxfId="18"'
    + ' headerRowBorderDxfId="19" totalsRowBorderDxfId="20"';
  const columnFormats = ' headerRowDxfId="16" dataDxfId="15" totalsRowDxfId="17"';
  for (const [part, column] of [['small', 'Amount'], ['large', 'Value']]) {
    const path = `xl/tables/${part}.xml`;
    let table = (await zip.file(path).async('string')).replace(' totalsRowCount="1"', ' totalsRowCount="1"' + tableFormats)
      .replace(` name="${column}"/>`, ` name="${column}"${columnFormats}/>`);
    if (part === 'large') table = table.replace(/<tableStyleInfo[^>]*\/>/, '');
    zip.file(path, prefixed ? prefixXmlElements(table, 'http://purl.oclc.org/ooxml/spreadsheetml/main') : table);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createWideTableWorkbook({ prefixed = false, commented = false, ranged = false } = {}) {
  const zip = await JSZip.loadAsync(await createTableDifferentialWorkbook());
  const addedColumns = 16_384 - 4 - 11;
  const formula = 'IFERROR(IF([@Type]="Approved",[@[Value &amp; Tax]]*1.125,[@[Value &amp; Tax]]),0)';
  const columns = Array.from({ length: addedColumns }, (_, index) =>
    `<tableColumn id="${index + 1}" name="Saved amount ${index + 1}"><calculatedColumnFormula>${formula}</calculatedColumnFormula></tableColumn>`);
  if (commented) columns[8_000] += '<!-- Saved calculation columns -->';
  const filter = '<autoFilter ref="L2:XFD1048575">'
    + `<filterColumn colId="${addedColumns + 3}"><filters><filter val="4.5"/></filters></filterColumn>`
    + '<sortState ref="L3:XFD1048575"><sortCondition ref="XFD3:XFD1048575" descending="1"/></sortState></autoFilter>';
  const path = 'xl/tables/large.xml';
  const table = (await zip.file(path).async('string')).replace('ref="XFA2:', 'ref="L2:')
    .replace(/<tableColumn id="([1-4])"/g, (_, id) => `<tableColumn id="${Number(id) + addedColumns}"`)
    .replace(' name="Value"', ' name="Value &amp; Tax"')
    .replace('<tableColumns count="4">', `${filter}<tableColumns count="${addedColumns + 4}">${columns.join('')}`);
  zip.file(path, prefixed ? prefixXmlElements(table, 'http://purl.oclc.org/ooxml/spreadsheetml/main') : table);
  const sheetPath = 'xl/worksheets/sheet.xml';
  const sheet = (await zip.file(sheetPath).async('string'))
    .replace('<c r="XFD2" t="str"><v>Value</v></c>', text('XFD2', 'Value &amp; Tax'))
    .replace(number('D3', 12, ' s="1"'), number('D3', 12, ' s="1"') + number('XFD3', 4.5))
    .replace('</sheetData>', '<row r="1048576"><c r="XFD1048576"><f>SUBTOTAL(9,LargeLedger[Value &amp; Tax])</f></c></row></sheetData>');
  zip.file(sheetPath, sheet);
  if (ranged) zip.file('tail.txt', ' '.repeat(256 * 1024));
  return zip.generateAsync({ type: 'uint8array', compression: ranged ? 'STORE' : 'DEFLATE' });
}

export async function createFilterHeaderWorkbook({ large = false, prefixedTable = false } = {}) {
  const zip = await JSZip.loadAsync(await createStyledTableWorkbook());
  const workbook = await zip.file('xl/workbook.xml').async('string');
  zip.file('xl/workbook.xml', workbook.replace('</sheets>', '<sheet name="Filters RTL" sheetId="2" r:id="rtl"/></sheets>'));
  const links = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  zip.file('xl/_rels/workbook.xml.rels', links.replace('</Relationships>', relate('rtl', 'worksheet', 'worksheets/rtl.xml') + '</Relationships>'));
  const sheetPath = 'xl/worksheets/sheet.xml';
  const sheet = await zip.file(sheetPath).async('string');
  zip.file(sheetPath, sheet.replace('<sheetFormatPr', '<sheetViews><sheetView workbookViewId="0">'
    + '<pane xSplit="2" ySplit="2" topLeftCell="C3" state="frozen"/></sheetView></sheetViews><sheetFormatPr')
    .replace('<row r="5" hidden="1"/>', '<row r="5" hidden="1"><c r="C5"><v>50</v></c></row>')
    .replace('SUM(Ledger[Amount])', 'SUBTOTAL(9,Ledger[Amount])'));
  const active = (id, extra = '') => `<filterColumn colId="${id}"><filters><filter val="keep"/>${extra}</filters></filterColumn>`;
  const hide = '<filterColumn colId="2" hiddenButton="1"/><filterColumn colId="3" showButton="0"/>';
  const sort = (ref, conditions) => `<sortState ref="${ref}">${conditions}</sortState>`;
  const condition = (ref, props = '') => `<sortCondition ref="${ref}"${props}/>`;
  const extra = large ? Array.from({ length: 13_000 }, (_, index) =>
    `<filter val="Saved report code ${index} &amp; another selected value"/>`).join('') : '';
  for (const [name, ref, entries] of [
    ['small', 'B2:E7', active(0, extra) + hide + sort('B3:E7', condition('B2:B7', ' descending="1"')
      + condition('C3:C7') + condition('E3:E7', ' sortBy="cellColor" dxfId="0"') + condition('F3:F7'))],
    ['large', 'XFA2:XFD1048575', active(3) + sort('XFA3:XFD1048575', condition('XFD3:XFD1048575'))]
  ]) {
    const path = `xl/tables/${name}.xml`;
    const table = await zip.file(path).async('string');
    const metadata = table.replace('<tableColumns', `<autoFilter ref="${ref}">${entries}</autoFilter><tableColumns`);
    zip.file(path, !prefixedTable || name !== 'small' ? metadata
      : '<?xml version="1.0" encoding="UTF-8"?>\n' + prefixXmlElements(metadata, 'http://purl.oclc.org/ooxml/spreadsheetml/main'));
  }
  zip.file('xl/worksheets/rtl.xml', `<worksheet xmlns="${spreadsheet}">
    <sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews>
    <sheetFormatPr defaultColWidth="13" defaultRowHeight="15"/>
    <sheetData>${row(1, text('B1', 'الحالة'), text('C1', 'Description'), text('D1', 'Hidden'), text('E1', 'Visible'))}
    ${row(2, number('B2', 1), '<c r="G2"><f>SUBTOTAL(9,B2:B4)</f></c>')}
    <row r="3" hidden="1">${number('B3', 50)}</row>${row(4, number('B4', 5))}
    </sheetData><autoFilter ref="B1:F8">${active(0, extra)}${hide}${active(50)}</autoFilter>
    ${sort('B2:F8', condition('B2:B8', ' descending="true"') + condition('D2:D8') + condition('C3:D8'))}</worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
