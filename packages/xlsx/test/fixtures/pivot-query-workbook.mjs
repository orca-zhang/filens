import JSZip from 'jszip';

const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relationships = entries => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${
  entries.map(([id, type, target]) => `<Relationship Id="${id}" Type="${office}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const fields = ids => ids.map(id => `<field x="${id}"/>`).join('');
const items = ids => ids.map(id => `<item x="${id}"/>`).join('');
const definition = content => `<pivotTableDefinition xmlns="${spreadsheet}" name="SavedPivot" cacheId="3" dataCaption="Values">${content}</pivotTableDefinition>`;

export async function createPivotQueryWorkbook({ ranged = false, cacheItems = 0, groupedItems = 0, pivotRows = 0, pivotComment = false } = {}) {
  const zip = new JSZip();
  cacheItems = Math.max(cacheItems, pivotRows);
  const products = Array.from({ length: cacheItems }, (_, index) => `<p:s v="Unused &amp; projected product ${index}"/>`).join('');
  const monthGroups = Array.from({ length: groupedItems }, (_, index) => `<p:s v="Unused &amp; grouped month ${index}"/>`).join('');
  const productItems = items([0, cacheItems + 1]);
  const extraPivotItems = Array.from({ length: pivotRows }, (_, index) => `<p:item x="${index + 1}"/>`).join('');
  const extraRowItems = Array.from({ length: pivotRows }, (_, index) => `<i><x v="${index + 2}"/></i>`).join('');
  zip.file('xl/workbook.xml', `<workbook xmlns="${spreadsheet}" xmlns:rel="${office}"><sheets>
    <sheet name="Report" sheetId="1" rel:id="summary"/><sheet name="Saved Pivot" sheetId="2" rel:id="numbers"/>
    </sheets><definedNames><definedName name="PivotOrigin">'Saved Pivot'!$A$3:$D$8</definedName></definedNames>
    <pivotCaches><pivotCache cacheId="3" rel:id="cache"/></pivotCaches></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', relationships([
    ['summary', 'worksheet', 'worksheets/sheet1.xml'], ['numbers', 'worksheet', 'worksheets/sheet2.xml'],
    ['cache', 'pivotCacheDefinition', 'pivotCache/pivotCacheDefinition1.xml']
  ]));
  zip.file('xl/worksheets/_rels/sheet2.xml.rels', relationships([
    ['pivot1', 'pivotTable', '../pivotTables/pivotTable1.xml'], ['pivot2', 'pivotTable', '/xl/pivotTables/pivotTable2.xml']
  ]));
  zip.file('xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels', relationships([
    ['records', 'pivotCacheRecords', 'pivotCacheRecords1.xml']
  ]));
  zip.file('xl/pivotCache/pivotCacheRecords1.xml', ranged ? `<unread>${' '.repeat(1024 * 1024)}</unread>` : '<unread/>');
  zip.file('xl/pivotCache/pivotCacheDefinition1.xml', `<p:pivotCacheDefinition xmlns:p="${spreadsheet}" xmlns:rel="${office}" rel:id="records">
    <p:cacheSource type="worksheet"/><p:cacheFields>
    <p:cacheField name="Region"><p:sharedItems><p:s v="North"/></p:sharedItems></p:cacheField>
    <p:cacheField name="Product"><p:sharedItems><p:s v="Apples"/>${products}<p:s v="Pears"/></p:sharedItems></p:cacheField>
    <p:cacheField name="Month"><p:sharedItems><p:s v="Original label"/></p:sharedItems><p:fieldGroup><p:groupItems>
      <p:d v="2022-01-01T00:00:00"/>${monthGroups}
      <p:s v="Prior"/>
      <p:n v="2"/>
    </p:groupItems></p:fieldGroup></p:cacheField>
    <p:cacheField name="Sales"><p:sharedItems/><p:fieldGroup><p:groupItems/></p:fieldGroup></p:cacheField>
    <p:cacheField name="Channel"><p:fieldGroup><p:groupItems><p:s v="Web"/><p:s v="Store"/></p:groupItems></p:fieldGroup></p:cacheField>
    </p:cacheFields></p:pivotCacheDefinition>`);
  zip.file('xl/pivotTables/pivotTable1.xml', definition(`
    <location ref="A3:D8" firstHeaderRow="1" firstDataRow="2" firstDataCol="1"/>
    <pivotFields><pivotField name="Sales Region"><items>${items([0])}</items></pivotField>
    <pivotField><items>${productItems}</items></pivotField>
    <pivotField><items>${items([groupedItems + 1, 0, groupedItems + 2])}</items></pivotField><pivotField dataField="1"/>
    <pivotField><items><item x="0"/><item h="1" x="1"/></items></pivotField></pivotFields>
    <rowFields>${fields([0, 1])}</rowFields><rowItems>
    <i><x/><x/></i><i r="1"><x v="1"/></i><i t="default"><x/></i><i t="grand"><x/></i></rowItems>
    <colFields>${fields([2])}</colFields><colItems><i><x/></i><i><x v="1"/></i><i t="grand"><x/></i></colItems>
    <pageFields><pageField fld="4" item="0"/></pageFields><dataFields><dataField name="Sum of Sales" fld="3"/></dataFields>`));
  zip.file('xl/pivotTables/pivotTable2.xml', definition(`
    <location ref="A12:C${15 + pivotRows}" firstHeaderRow="0" firstDataRow="1" firstDataCol="1"/>
    <pivotFields><pivotField/><pivotField><items xmlns:p="${spreadsheet}">${productItems}${extraPivotItems}</items></pivotField><pivotField/><pivotField dataField="1"/></pivotFields>
    <rowFields>${fields([1])}</rowFields><rowItems><i><x/></i><i><x v="1"/></i>${extraRowItems}${pivotComment ? '<!-- Saved axis total -->' : ''}<i t="grand"><x/></i></rowItems>
    <colFields>${fields([-2])}</colFields><colItems><i><x/></i><i i="1"><x v="1"/></i></colItems>
    <dataFields><dataField fld="3" name="Sum of Sales"/><dataField fld="3" name="Count of Sales" subtotal="count"/></dataFields>`));
  const values = [
    [5, '<c r="B5"><v>10</v></c><c r="C5"><v>11</v></c><c r="D5"><v>21</v></c>'],
    [6, '<c r="B6"><v>20</v></c><c r="C6" t="e"><v>#N/A</v></c><c r="D6"><v>42</v></c>'],
    [7, '<c r="B7"><v>30</v></c><c r="C7"><v>33</v></c><c r="D7"><v>63</v></c>'],
    [8, '<c r="B8"><v>30</v></c><c r="C8"><v>33</v></c><c r="D8"><v>63</v></c>'],
    [13, '<c r="B13"><v>20</v></c><c r="C13"><v>2</v></c>'],
    [14, '<c r="B14"><v>40</v></c><c r="C14"><v>5</v></c>'],
    ...(pivotRows ? [[14 + pivotRows, `<c r="C${14 + pivotRows}"><v>81</v></c>`]] : []),
    [15 + pivotRows, `<c r="B${15 + pivotRows}"><v>60</v></c><c r="C${15 + pivotRows}"><v>7</v></c>`]
  ];
  zip.file('xl/worksheets/sheet2.xml', `<worksheet xmlns="${spreadsheet}"><sheetData>${values.map(([row, cells]) =>
    `<row r="${row}">${cells}</row>`).join('')}</sheetData></worksheet>`);
  const queries = [
    ['A1', 'GETPIVOTDATA("Sales",PivotOrigin)'],
    ['B1', 'GETPIVOTDATA("Sum of Sales",\'Saved Pivot\'!A3,"Sales Region","north","Month",DATE(2022,1,1))'],
    ['C1', 'GETPIVOTDATA("Sales",PivotOrigin,"Product","Apples","Region","North","Month","Prior")'],
    ['D1', 'GETPIVOTDATA("Sales",PivotOrigin,"Month",44562,"Region","North","Product","Pears")'],
    ['E1', 'GETPIVOTDATA("Sales",PivotOrigin,"Channel","Web")'],
    ['F1', 'GETPIVOTDATA("Sales",PivotOrigin,"Channel","Store")'],
    ['G1', 'GETPIVOTDATA("Sales",PivotOrigin,"Product","Apples")'],
    ['H1', 'GETPIVOTDATA("Count of Sales",\'Saved Pivot\'!B14,"Product","Pears")'],
    ['I1', 'GETPIVOTDATA("Sales",\'Saved Pivot\'!$A$12:$C$15)'],
    ['J1', 'GETPIVOTDATA("Sales",\'Saved Pivot\'!A2)'],
    ['K1', 'GETPIVOTDATA("Sales",PivotOrigin,"Month",44562)', '<v>997</v>'],
    ...(pivotRows ? [['L1', `GETPIVOTDATA("Count of Sales",'Saved Pivot'!B14,"Product","Unused &amp; projected product ${pivotRows - 1}")`]] : []),
    ['A2', 'GETPIVOTDATA("Sales",PivotOrigin,"Product",{"Apples","Pears"},"Region","North","Month","Prior")', '', ' t="array" ref="A2:B2"'],
    ['A3', 'GETPIVOTDATA("Sales",PivotOrigin,"Region","North","Month","Prior")', '', ' t="shared" ref="A3:A4" si="0"'],
    ['A4', '', '', ' t="shared" si="0"'],
    ['XFD1048576', 'GETPIVOTDATA("Count of Sales",\'Saved Pivot\'!B14)']
  ];
  zip.file('xl/worksheets/sheet1.xml', `<worksheet xmlns="${spreadsheet}"><sheetData>${[1, 2, 3, 4, 1048576].map(row =>
    `<row r="${row}">${queries.filter(([ref]) => Number(ref.replace(/^\D+/, '')) === row).map(([ref, formula, cache = '', attrs = '']) =>
      `<c r="${ref}"><f${attrs}>${formula}</f>${cache}</c>`).join('')}</row>`).join('')}</sheetData></worksheet>`);
  if (ranged) zip.file('tail.txt', ' '.repeat(256 * 1024));
  return zip.generateAsync({ type: 'uint8array' });
}

export async function createPivotSheetSelectionWorkbook({ anchor = 'direct', archiveItems = 0, sameSheet = false } = {}) {
  const zip = await JSZip.loadAsync(await createPivotQueryWorkbook());
  const replace = async (path, from, to) => {
    const source = await zip.file(path).async('string');
    zip.file(path, source.replace(from, to));
  };
  await replace('xl/workbook.xml', '</sheets>', '<sheet name="Archive" sheetId="3" rel:id="archive"/></sheets>');
  const archiveAnchor = sameSheet ? "'Saved Pivot'!$G$3" : "'Archive'!$A$3";
  await replace('xl/workbook.xml', '</definedNames>', `<definedName name="ArchivePivot">${archiveAnchor}</definedName></definedNames>`);
  await replace('xl/workbook.xml', '</pivotCaches>', '<pivotCache cacheId="4" rel:id="archiveCache"/></pivotCaches>');
  zip.file('xl/_rels/workbook.xml.rels', relationships([
    ['summary', 'worksheet', 'worksheets/sheet1.xml'], ['numbers', 'worksheet', 'worksheets/sheet2.xml'],
    ['archive', 'worksheet', 'worksheets/sheet3.xml'], ['cache', 'pivotCacheDefinition', 'pivotCache/pivotCacheDefinition1.xml'],
    ['archiveCache', 'pivotCacheDefinition', 'pivotCache/pivotCacheDefinition2.xml']
  ]));
  if (sameSheet) {
    await replace('xl/worksheets/_rels/sheet2.xml.rels', '</Relationships>',
      `<Relationship Id="pivot3" Type="${office}/pivotTable" Target="../pivotTables/pivotTable3.xml"/></Relationships>`);
  } else zip.file('xl/worksheets/_rels/sheet3.xml.rels', relationships([
    ['pivot3', 'pivotTable', '../pivotTables/pivotTable3.xml']
  ]));
  const table = await zip.file('xl/pivotTables/pivotTable1.xml').async('string');
  const hidden = Array.from({ length: archiveItems }, (_, index) => `<item x="${index + 2}" h="1"/>`).join('');
  const archive = table.replace('name="SavedPivot" cacheId="3"', 'name="ArchivePivot" cacheId="4"')
    .replace('<items><item x="0"/><item x="1"/></items>', `<items><item x="0"/><item x="1"/>${hidden}</items>`);
  zip.file('xl/pivotTables/pivotTable3.xml', sameSheet
    ? archive.replace('<location ref="A3:D8"', `<p:location xmlns:p="${spreadsheet}" ref="G3:J8"`) : archive);
  const cache = await zip.file('xl/pivotCache/pivotCacheDefinition1.xml').async('string');
  const products = Array.from({ length: archiveItems }, (_, index) => `<p:s v="Archived product ${index}"/>`).join('');
  zip.file('xl/pivotCache/pivotCacheDefinition2.xml', cache.replace('<p:s v="Pears"/>', '<p:s v="Pears"/>' + products));
  const sheet = await zip.file('xl/worksheets/sheet2.xml').async('string');
  zip.file('xl/worksheets/sheet3.xml', sheet.replace('<c r="D8"><v>63</v></c>', '<c r="D8"><v>83</v></c>'));
  if (sameSheet) await replace('xl/worksheets/sheet2.xml', '<c r="D8"><v>63</v></c>', '<c r="D8"><v>63</v></c><c r="J8"><v>83</v></c>');
  await replace('xl/worksheets/sheet2.xml', '<row r="13">', '<row r="10"><c r="A10"><f>GETPIVOTDATA("Sales",$A$3)</f></c></row><row r="13">');
  const formula = anchor === 'name' ? 'GETPIVOTDATA("Sales",ArchivePivot)' : anchor === 'dynamic'
    ? `GETPIVOTDATA("Sales",INDIRECT("${archiveAnchor}"))` : anchor === 'spanning'
      ? `GETPIVOTDATA("Sales",'Saved Pivot'!$A$3:$G$3)` : anchor === 'shared'
        ? `GETPIVOTDATA("Sales",'Saved Pivot'!$A3)`
        : `IF(TRUE,_xlfn.GETPIVOTDATA("Sales",'Saved Pivot'!$A$3),LEN("GETPIVOTDATA(phantom)"))`;
  const shared = anchor === 'shared' ? ' t="shared" ref="A1:A10" si="0"' : '';
  const follower = anchor === 'shared' ? '<row r="10"><c r="A10"><f t="shared" si="0"/></c></row>' : '';
  const extra = sameSheet && anchor === 'direct'
    ? `<c r="C1"><f>GETPIVOTDATA("Sales",'Saved Pivot'!B14)</f></c><c r="D1"><f>GETPIVOTDATA("Sales",'Saved Pivot'!XFD1048576)</f></c>` : '';
  zip.file('xl/worksheets/sheet1.xml', `<worksheet xmlns="${spreadsheet}"><sheetData><row r="1">
    <c r="A1"><f${shared}>${formula}</f></c><c r="B1"><v>997</v></c>${extra}</row>${follower}</sheetData></worksheet>`);
  if (archiveItems) zip.file('tail.txt', ' '.repeat(256 * 1024));
  return zip.generateAsync({ type: 'uint8array' });
}

export async function createPivotStyleWorkbook(pivotRows = 0, across = true) {
  const zip = await JSZip.loadAsync(await createPivotQueryWorkbook({ ranged: Boolean(pivotRows), pivotRows }));
  const names = ['Channel', 'Region', 'Store', 'Quarter', 'Year'];
  const cachePath = 'xl/pivotCache/pivotCacheDefinition1.xml';
  const cache = await zip.file(cachePath).async('string');
  zip.file(cachePath, cache.replace('</p:cacheFields>', names.slice(1).map(name =>
    `<p:cacheField name="${name}"><p:sharedItems/></p:cacheField>`).join('') + '</p:cacheFields>'));
  const workbookRelationships = 'xl/_rels/workbook.xml.rels';
  const workbook = await zip.file(workbookRelationships).async('string');
  zip.file(workbookRelationships, workbook.replace('</Relationships>',
    `<Relationship Id="styles" Type="${office}/styles" Target="styles.xml"/></Relationships>`));
  const fills = ['FF345FA3', 'FFE0F2FE', 'FF9AD4B7', 'FFFEE4C3', 'FFD7C3F3'];
  zip.file('xl/styles.xml', `<styleSheet xmlns="${spreadsheet}"><fills count="3"><fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFB8EDB4"/>
    </patternFill></fill></fills><cellXfs count="2"><xf fillId="0"/><xf fillId="2" applyFill="1"/></cellXfs>
    <dxfs count="${fills.length}">${fills.map(rgb =>
    `<dxf><fill><patternFill patternType="solid"><bgColor rgb="${rgb}"/></patternFill></fill></dxf>`).join('')}
    </dxfs><tableStyles count="1"><tableStyle name="SavedStyle" table="0" pivot="1" count="5">
    <tableStyleElement type="headerRow" dxfId="0"/><tableStyleElement type="firstRowStripe" dxfId="1" size="2"/>
    <tableStyleElement type="totalRow" dxfId="2"/><tableStyleElement type="pageFieldLabels" dxfId="3"/>
    <tableStyleElement type="pageFieldValues" dxfId="4"/></tableStyle></tableStyles></styleSheet>`);
  for (const [index, name] of ['PivotStyleLight16', 'SavedStyle'].entries()) {
    const path = `xl/pivotTables/pivotTable${index + 1}.xml`;
    let table = await zip.file(path).async('string');
    if (index === 1) {
      table = table.replace(' dataCaption=', ` pageOverThenDown="${Number(across)}" pageWrap="${across ? 3 : 2}" dataCaption=`)
        .replace('firstDataCol="1"', 'firstDataCol="1" rowPageCount="2" colPageCount="3"')
        .replace('</pivotFields>', '<pivotField axis="axisPage"/>'.repeat(names.length) + '</pivotFields>')
        .replace('<dataFields>', `<p:pageFields xmlns:p="${spreadsheet}" count="${names.length}">${names.map((_, index) =>
          `<p:pageField fld="${index + 4}"/>`).join('')}</p:pageFields><dataFields>`);
    }
    zip.file(path, table.replace('</pivotTableDefinition>', `<pivotTableStyleInfo name="${name}"
      showRowHeaders="1" showColHeaders="1" showRowStripes="1" showColStripes="${Number(index === 0)}"/></pivotTableDefinition>`));
  }
  const path = 'xl/worksheets/sheet2.xml';
  const sheet = await zip.file(path).async('string');
  const cell = (ref, value) => `<c r="${ref}" t="inlineStr"${ref === 'B10' ? ' s="1"' : ''}><is><t>${value}</t></is></c>`;
  const filters = names.map((name, index) => {
    const row = 9 + (across ? Math.floor(index / 3) : index % 2);
    const column = across ? index % 3 : Math.floor(index / 2);
    return { row, cells: cell(`${'ADG'[column]}${row}`, name) + cell(`${'BEH'[column]}${row}`, '(All)') };
  });
  const filterRows = [9, 10].map(row => `<row r="${row}">${filters.filter(filter => filter.row === row).map(filter => filter.cells).join('')}</row>`);
  zip.file(path, sheet.replace('<sheetData>', `<sheetData><row r="1">${cell('A1', 'Channel')}${cell('B1', 'Web')}</row>`)
    .replace('<row r="13">', `${filterRows.join('')}<row r="13">`)
    .replace('</sheetData>', '</sheetData><conditionalFormatting sqref="D9"><cfRule type="expression" dxfId="1" priority="1">'
      + '<formula>TRUE</formula></cfRule></conditionalFormatting>'));
  zip.file('xl/worksheets/sheet1.xml', `<worksheet xmlns="${spreadsheet}"><sheetData>
    <row r="1"><c r="A1"><v>997</v></c></row></sheetData></worksheet>`);
  return zip.generateAsync({ type: 'uint8array' });
}

export async function createPivotGroupStyleWorkbook(pivotRows = 0) {
  const zip = await JSZip.loadAsync(await createPivotStyleWorkbook());
  const end = 21 + pivotRows;
  const details = '<i r="3"><x/></i>'.repeat(pivotRows);
  zip.file('xl/pivotTables/pivotTable2.xml', definition(`
    <location ref="A12:C${end}" firstHeaderRow="0" firstDataRow="1" firstDataCol="1"/>
    <pivotFields><pivotField axis="axisRow"/><pivotField axis="axisRow"/><pivotField axis="axisRow"/>
    <pivotField dataField="1"/><pivotField axis="axisRow"/></pivotFields>
    <rowFields>${fields([0, 1, 2, 4])}</rowFields><rowItems>
    <i><x/></i><i r="1"><x/></i><i t="data" r="2"><x/></i><i r="3"><x/></i>${details}
    <i t="blank"/><i><x v="1"/></i><i r="1"><x/><x/><x/></i><i t="default"><x v="1"/></i><i t="grand"><x/></i></rowItems>
    <colFields>${fields([-2])}</colFields><colItems><i><x/></i><i i="1"><x v="1"/></i></colItems>
    <dataFields><dataField fld="3" name="Sum of Sales"/><dataField fld="3" name="Count of Sales" subtotal="count"/></dataFields>
    <pivotTableStyleInfo name="SavedStyle" showRowHeaders="1" showColHeaders="1"/>`));
  const stylePath = 'xl/styles.xml', styles = await zip.file(stylePath).async('string');
  zip.file(stylePath, styles.replace('pivot="1" count="5"', 'pivot="1" count="10"').replace('</tableStyle>',
    `<tableStyleElement type="firstRowSubheading" dxfId="3"/><tableStyleElement type="secondRowSubheading" dxfId="4"/>
    <tableStyleElement type="thirdRowSubheading" dxfId="0"/><tableStyleElement type="blankRow" dxfId="1"/>
    <tableStyleElement type="firstSubtotalRow" dxfId="2"/></tableStyle>`));
  const sheetPath = 'xl/worksheets/sheet2.xml', sheet = await zip.file(sheetPath).async('string');
  const labels = [[13, 'North'], [14, 'Retail'], [15, 'Spring'], [16, 'Web'], [end - 3, 'South'], [end - 2, 'Store'],
    [end - 1, 'South Total'], [end, 'Grand Total']];
  const rows = labels.map(([row, label]) => `<row r="${row}"><c r="A${row}" t="inlineStr"><is><t>${label}</t></is></c>
    ${row === end - 2 ? `<c r="B${row}"><v>42</v></c>` : ''}</row>`);
  zip.file(sheetPath, sheet.replace(/<row r="13">.*<\/sheetData>/s, rows.join('') + '</sheetData>'));
  return zip.generateAsync({ type: 'uint8array' });
}

export async function createPivotColumnStyleWorkbook(pivotRows = 0) {
  const zip = await JSZip.loadAsync(await createPivotStyleWorkbook(pivotRows));
  const end = 19 + pivotRows;
  const pivotPath = 'xl/pivotTables/pivotTable1.xml';
  const first = await zip.file(pivotPath).async('string');
  zip.file(pivotPath, first.replace('name="PivotStyleLight16"', 'name="SavedStyle"').replace('showColHeaders="1"', 'showColHeaders="0"'));
  zip.file('xl/pivotTables/pivotTable2.xml', definition(`
    <location ref="A12:E${end}" firstHeaderRow="1" firstDataRow="7" firstDataCol="1"/>
    <pivotFields>${'<pivotField axis="axisCol"/>'.repeat(5)}<pivotField axis="axisRow"/><pivotField dataField="1"/></pivotFields>
    <rowFields>${fields([5])}</rowFields><rowItems>${'<i><x/></i>'.repeat(pivotRows + 1)}</rowItems>
    <colFields>${fields([0, -2, 1, 2, 3, 4])}</colFields><colItems>
    <i><x/><x/><x/><x/><x/><x/></i><i r="1" i="1"><x v="1"/><x/><x/><x/><x/></i>
    <i t="default"><x/></i><i t="grand"><x/></i></colItems>
    <dataFields><dataField fld="6" name="Sum"/><dataField fld="6" name="Count" subtotal="count"/></dataFields>
    <pivotTableStyleInfo name="SavedStyle" showRowHeaders="1" showColHeaders="1"/>`));
  const stylePath = 'xl/styles.xml', styles = await zip.file(stylePath).async('string');
  zip.file(stylePath, styles.replace('pivot="1" count="5"', 'pivot="1" count="8"').replace('</tableStyle>',
    `<tableStyleElement type="firstColumnSubheading" dxfId="3"/><tableStyleElement type="secondColumnSubheading" dxfId="4"/>
    <tableStyleElement type="thirdColumnSubheading" dxfId="1"/></tableStyle>`));
  const sheetPath = 'xl/worksheets/sheet2.xml', sheet = await zip.file(sheetPath).async('string');
  const captions = ['Month', 'North', 'Sum', 'Web', 'Retail', 'Products', 'Apples'];
  const rows = captions.map((caption, index) => {
    const row = 12 + index;
    const extra = row === 13 ? '<c r="E13" t="inlineStr"><is><t>Grand Total</t></is></c>' : '';
    return `<row r="${row}"><c r="B${row}" t="inlineStr"${row === 17 ? ' s="1"' : ''}><is><t>${caption}</t></is></c>${extra}</row>`;
  });
  rows.push('<row r="19"><c r="B19"><v>42</v></c></row>');
  zip.file(sheetPath, sheet.replace(/<row r="13">.*<\/sheetData>/s, rows.join('') + '</sheetData>').replace('sqref="D9"', 'sqref="C15"')
    .replace('dxfId="1" priority=', 'dxfId="2" priority='));
  return zip.generateAsync({ type: 'uint8array' });
}

export async function createPivotAreaStyleWorkbook(pivotRows = 0, mode = 'view') {
  const zip = await JSZip.loadAsync(await createPivotStyleWorkbook(pivotRows));
  const cacheIndexes = mode === 'cache', positions = mode === 'position';
  const ref = (field, members, positional = positions) => `<reference field="${field}" count="${members.length}"${positional ? ' byPosition="1"' : ''}>${
    members.map(v => `<x v="${v}"/>`).join('')}</reference>`;
  const rule = (id, attrs, references = []) => `<format dxfId="${id}"><pivotArea ${attrs}>${references.length ?
    `<references count="${references.length}">${references.join('')}</references>` : ''}</pivotArea></format>`;
  const indexMode = cacheIndexes ? 'cacheIndex="1"' : '';
  const products = positions && pivotRows ? [1, pivotRows - 1] : cacheIndexes && pivotRows ? [pivotRows + 1, pivotRows] : [1, pivotRows + 1];
  for (const [index, rules] of [
    [1, [rule(3, indexMode, [ref(0, [0], false), ref(2, [cacheIndexes ? 0 : 1]), ref('4294967294', [0], false)]),
      rule(0, '', ['<reference field="0" count="1" defaultSubtotal="1"><x/></reference>']),
      rule(2, 'grandCol="1" dataOnly="0" labelOnly="1"'),
      rule(1, 'grandCol="1"', ['<reference field="0" count="1" defaultSubtotal="1"><x/></reference>']),
      rule(4, 'grandCol="1"', [ref(1, [1], false)]), rule(4, 'grandRow="1"')]],
    [2, [rule(0, 'type="origin" dataOnly="0"'), rule(1, 'type="data" offset="A1"'),
      rule(4, indexMode, [ref(1, products), ref('4294967294', [1])]), rule(3, 'grandRow="1" dataOnly="0" labelOnly="1" offset="A256"'),
      rule(2, 'grandRow="1"'), rule(0, 'grandRow="1"', [ref('4294967294', [1], false)]),
      ...(cacheIndexes && pivotRows ? [rule(3, indexMode, [ref(1, [2])])] : [])]]
  ]) {
    const path = `xl/pivotTables/pivotTable${index}.xml`;
    let table = await zip.file(path).async('string');
    table = table.replace('<pivotTableStyleInfo', `<p:formats xmlns:p="${spreadsheet}" count="${rules.length}">${rules.join('')}</p:formats><pivotTableStyleInfo`);
    if (index === 1 && pivotRows && mode === 'view') {
      const hidden = Array.from({ length: pivotRows }, (_, i) => `<item x="${i + 1}" h="1"/>`).join('');
      table = table.replace(`<item x="${pivotRows + 1}"/></items>`, `<item x="${pivotRows + 1}"/>${hidden}</items>`);
    }
    if (index === 2) table = table.replace(' name="SavedStyle"\n', ' name=""\n');
    if (index === 2 && (cacheIndexes || positions)) table = table.replace('<p:item x="2"/>', '<p:item x="2" h="1"/>');
    if (positions) {
      if (index === 1) table = table.replace(/(<pivotField><items>)(<item x="1"\/><item x="0"\/>)/, '$1<item x="3" h="1"/>$2')
        .replace('<colItems><i><x/></i><i><x v="1"/></i>', '<colItems><i><x v="1"/></i><i><x v="2"/></i>');
      else table = table.replace('<pivotField><items xmlns:p=', '<pivotField showAll="0"><items xmlns:p=')
        .replace('<p:item x="1"/>', '<p:item x="1" m="1"/>');
    }
    zip.file(path, table);
  }
  const path = 'xl/worksheets/sheet2.xml';
  const sheet = await zip.file(path).async('string');
  zip.file(path, sheet.replace('<c r="C14">', '<c r="C14" s="1">')
    .replace('sqref="D9"', 'sqref="D9 C5"'));
  return zip.generateAsync({ type: 'uint8array' });
}

export async function createPivotButtonStyleWorkbook(pivotRows = 0, classic = false) {
  const across = !pivotRows;
  const zip = await JSZip.loadAsync(await createPivotStyleWorkbook(pivotRows, across));
  const button = (id, axis, field, position) => `<format dxfId="${id}"><pivotArea type="button" axis="axis${axis}"
    field="${field}" fieldPosition="${position}" dataOnly="0" labelOnly="1"/></format>`;
  const tables = [
    classic ? [button(3, 'Row', 0, 0), button(2, 'Row', 1, 1), button(4, 'Col', 2, 0),
      button(0, 'Page', 4, 0), button(3, 'Values', -2, 0)] :
      [button(3, 'Row', 1, 0), button(4, 'Col', 2, 0), button(0, 'Page', 4, 0), button(3, 'Row', 1, 1)],
    [button(3, 'Row', 1, 0), button(2, 'Col', -2, 0), button(0, 'Page', 8, 4), button(2, 'Page', 5, 1)]
  ];
  for (const [index, formats] of tables.entries()) {
    const path = `xl/pivotTables/pivotTable${index + 1}.xml`;
    let table = await zip.file(path).async('string');
    if (classic && index === 0) table = table.replace(' dataCaption=', ' gridDropZones="1" dataCaption=')
      .replace('ref="A3:D8"', 'ref="A3:E8"').replace('firstDataCol="1"', 'firstDataCol="2"');
    if (index === 1 && !across) table = table.replace(' name="SavedPivot"', ' name="SavedPivot" showHeaders="0"')
      .replace('name="SavedStyle"', 'name=""');
    zip.file(path, table.replace('<pivotTableStyleInfo',
      `<p:formats xmlns:p="${spreadsheet}" count="${formats.length}">${formats.join('')}</p:formats><pivotTableStyleInfo`));
  }
  if (classic) {
    const path = 'xl/worksheets/sheet2.xml';
    const sheet = await zip.file(path).async('string');
    const cell = (ref, caption) => `<c r="${ref}" t="inlineStr"><is><t>${caption}</t></is></c>`;
    zip.file(path, sheet.replace(/(<row r="[5-8]">)(.*?)<\/row>/g, (_row, opening, cells) =>
      opening + cells.replace(/r="([BCD])([5-8])"/g, (_ref, column, row) => `r="${'CDE'['BCD'.indexOf(column)]}${row}"`) + '</row>')
      .replace('<row r="5">', `<row r="3">${cell('A3', 'Sum of Sales')}${cell('C3', 'Month')}</row>` +
        `<row r="4">${cell('A4', 'Region')}${cell('B4', 'Product')}${cell('C4', 'January')}</row><row r="5">`));
  }
  return zip.generateAsync({ type: 'uint8array' });
}
