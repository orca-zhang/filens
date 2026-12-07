import { randomBytes } from 'node:crypto';
import JSZip from 'jszip';
import { createWorkbookFixture } from './workbook.mjs';
import { prefixXmlElements } from './worksheet-batches.mjs';

export const workbookAttachmentText = 'Remote workbook attachment.';
export const secondWorksheetMarker = 'Second 1';
export const thirdWorksheetMarker = 'Third sheet for deferred calculation';

export async function createCharacterProfileRangeWorkbook(useCharacterProfile = false) {
  const zip = await JSZip.loadAsync(await createWorkbookFixture());
  const workbook = zip.file('xl/workbook.xml');
  const singleSheet = (await workbook.async('text')).replace(/<sheet name="Second"[^>]*\/>/, '');
  zip.file(workbook.name, useCharacterProfile ? singleSheet.replace('</workbook>',
    '<definedNames><definedName name="LegacyCharacter">CHAR(128)</definedName></definedNames></workbook>') : singleSheet);
  zip.remove('xl/worksheets/sheet2.xml');
  zip.file('docProps/app.xml', '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
    + `<Application>Microsoft Macintosh Excel</Application><Company>${'A'.repeat(256 * 1024)}</Company></Properties>`, { compression: 'STORE' });
  zip.file('xl/media/unused.bin', new Uint8Array(128 * 1024), { compression: 'STORE' });
  if (useCharacterProfile) {
    const sheet = zip.file('xl/worksheets/sheet1.xml');
    zip.file(sheet.name, (await sheet.async('text')).replace('SUM(B1:B2)', 'LegacyCharacter'));
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

function largeWorksheetRows(finalColumn = false) {
  const contents = randomBytes(2500 * 1024).toString('base64');
  const rows = Array.from({ length: Math.ceil(contents.length / 1024) }, (_, index) => {
    const row = index + 241, value = contents.slice(index * 1024, (index + 1) * 1024);
    const escaped = row === 900 ? '<c r="B900" t="inlineStr"><is><t>North &amp; &lt;South&gt; &#20013;&#x1F603;</t></is></c>' : '';
    return `<row r="${row}"><c r="A${row}" t="inlineStr"><is><t>${value}</t></is></c>${escaped}</row>`;
  });
  return rows.join('') + '<row r="1048576"><c r="B1048576"><v>21</v></c>'
    + (finalColumn ? '<c r="XFD1048576"><v>42</v></c>' : '') + '</row>';
}

export async function createLargeFirstWorksheetFixture({ rotatedTitle = false, prefixed = false, wideFirstRow = false, rightToLeft = false,
  frozenOrigin = '', viewOrigin = '', wrappedReadingRow = false, mergeReadingRow = false, bestFitNumbers = false,
  hideGridLines = false, gridColorId, wideColumns = false, savedSelection = false } = {}) {
  const zip = await JSZip.loadAsync(await createWorkbookFixture());
  const date = new Date('2020-01-01T00:00:00Z');
  const worksheet = 'xl/worksheets/sheet1.xml';
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="First" sheetId="1" r:id="rId1"/></sheets></workbook>', { date });
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>', { date });
  const formats = '<xf/>'
    + (rotatedTitle ? `<xf><alignment textRotation="1"${rightToLeft ? ' horizontal="right"' : ''}/></xf>` : '')
    + (wrappedReadingRow ? '<xf><alignment wrapText="1"/></xf>' : '')
    + (bestFitNumbers ? '<xf numFmtId="164"/>' : '');
  zip.file('xl/styles.xml', '<styleSheet>'
    + (bestFitNumbers ? '<numFmts><numFmt numFmtId="164" formatCode="0.#"/></numFmts>' : '')
    + (rotatedTitle || wrappedReadingRow || bestFitNumbers ? `<cellXfs>${formats}</cellXfs>` : '')
    + '<dxfs><dxf><fill><patternFill patternType="solid"><fgColor rgb="FF00FF00"/></patternFill></fill></dxf></dxfs></styleSheet>', { date });
  zip.remove('xl/worksheets/sheet2.xml');
  let xml = (await zip.file(worksheet).async('text'))
    .replace('<sheetData>', '<sheetFormatPr defaultRowHeight="20"/><sheetData>')
    .replace('<is><t>First 1</t></is>', '<is><r><rPr><color rgb="FF336699"/></rPr><t>First 1</t></r></is>')
    .replace('<row r="45">', '<row r="45" hidden="1">')
    .replace('<row r="46">', '<row r="46" ht="39" customHeight="1">')
    .replace('SUM(B1:B2)</f></c>', 'SUM(B1,B1048576)</f></c><c r="D1"><f>B1048576</f><v>41</v></c>')
    .replace('</sheetData>', largeWorksheetRows(Boolean(viewOrigin)) + '</sheetData><mergeCells><mergeCell ref="A3:D3"/></mergeCells>')
    .replace('</worksheet>', '<conditionalFormatting sqref="C1"><cfRule type="expression" priority="1" dxfId="0"><formula>B1048576=21</formula></cfRule></conditionalFormatting></worksheet>');
  if (rotatedTitle) xml = xml.replace('<row r="110">', '<row r="110"><c r="E110" s="1" t="str"><v>'
    + 'A rotated title opened from the first range. '.repeat(18).trimEnd() + '</v></c>');
  if (wrappedReadingRow) xml = xml.replace('<c r="A54" t="inlineStr"><is><t>First 54',
    `<c r="A54" s="${rotatedTitle ? 2 : 1}" t="inlineStr"><is><t>`
    + Array.from({ length: 18 }, (_, i) => `Note ${i + 1}`).join('&#10;'));
  if (mergeReadingRow) xml = xml.replace('</mergeCells>', '<mergeCell ref="A53:A54"/></mergeCells>');
  if (bestFitNumbers) {
    const style = 1 + Number(rotatedTitle) + Number(wrappedReadingRow);
    const columns = [2, 3, 5, 7].map(column =>
      `<col min="${column}" max="${column}" width="6" bestFit="1"${column === 7 ? ' hidden="1"' : ''}/>`).join('');
    xml = xml.replace('<sheetData>', `<cols>${columns}</cols><sheetData>`)
      .replace('<c r="B1"><v>7</v></c>', `<c r="B1" s="${style}"><v>9876543210123.5</v></c>`)
      .replace('<c r="C1"><f>', `<c r="C1" s="${style}"><f>`)
      .replace('</row>', `<c r="E1" s="${style}"><v>123456789012345</v></c><c r="G1" s="${style}"><v>123456789012345</v></c><c r="AH1"><v>5</v></c></row>`)
      .replace('</mergeCells>', '<mergeCell ref="E1:F1"/></mergeCells>');
  }
  if (rightToLeft || frozenOrigin || viewOrigin || hideGridLines || gridColorId !== undefined || savedSelection) {
    const topLeft = viewOrigin ? ` topLeftCell="${viewOrigin}"` : '';
    const gridLines = hideGridLines ? ' showGridLines="0"' : '';
    const gridColor = gridColorId === undefined ? '' : ` defaultGridColor="0" colorId="${gridColorId}"`;
    xml = xml.replace('<sheetFormatPr', `<sheetViews><sheetView workbookViewId="0" rightToLeft="${Number(rightToLeft)}"${topLeft}${gridLines}${gridColor}>`
      + (frozenOrigin ? `<pane state="frozen" ySplit="2" xSplit="1" topLeftCell="${frozenOrigin}"/>` : '')
      + (savedSelection ? '<selection activeCell="A54" sqref="A53:B55"/>' : '')
      + '</sheetView></sheetViews><sheetFormatPr');
  }
  if (wideFirstRow) {
    const value = 'Wide-row text &amp; notes. '.repeat(700);
    const cells = Array.from({ length: 40 }, (_, i) => `<c${i ? '' : ' r="CA1"'} t="inlineStr"><is><t>${value}</t></is></c>`).join('');
    xml = xml.replace('</row>', cells + '</row>');
  }
  if (wideColumns) {
    const columns = Array.from({ length: 16_384 }, (_, index) => {
      const column = index + 1, width = index ? 13 + index % 2 : 24;
      return `<col min="${column}" max="${column}" width="${width}" customWidth="1"${column === 5 ? ' hidden="1"' : ''}/>`;
    });
    xml = xml.replace('<sheetData>', `<cols>${columns.join('')}</cols><sheetData>`);
  }
  zip.file(worksheet, prefixed ? prefixXmlElements(xml) : xml, { date });
  zip.file('xl/media/unused.bin', new Uint8Array(1024 * 1024), { date, compression: 'STORE' });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function createRangeWorkbookFixture({ streamed = false, progressive = false, activeTab, firstSheetLink = false,
  progressiveStyles = false, progressiveTables = false } = {}) {
  const zip = await JSZip.loadAsync(await createWorkbookFixture());
  const first = zip.file('xl/worksheets/sheet1.xml'), second = zip.file('xl/worksheets/sheet2.xml');
  const date = new Date('2020-01-01T00:00:00Z');
  const addCells = (xml, row, cells) => xml.replace(new RegExp(`(<row r="${row}">.*?)</row>`, 's'), (_, start) => `${start}${cells}</row>`);
  const dependency = streamed && !progressive ? 'B1048576' : 'B3';
  let firstXml = (await first.async('text')).replace('SUM(B1:B2)', `SUM(B1,'${progressive ? 'Third' : 'Second'}'!${dependency})`);
  if (progressive) {
    firstXml = firstXml.replace('</row>', '<c r="D1"><f>Third!B3*2</f><v>101</v></c></row>')
      .replace('</worksheet>', '<conditionalFormatting sqref="C1"><cfRule type="expression" priority="1" dxfId="0"><formula>Third!B3=21</formula></cfRule></conditionalFormatting></worksheet>');
    for (const [path, closing, extra] of [
      ['xl/workbook.xml', '</sheets>', '<sheet name="Third" sheetId="3" r:id="rId3"/>'],
      ['xl/_rels/workbook.xml.rels', '</Relationships>', '<Relationship Id="rId3" Target="worksheets/sheet3.xml"/>']
    ]) zip.file(path, (await zip.file(path).async('text')).replace(closing, extra + closing), { date });
    zip.file('xl/worksheets/sheet3.xml',
      `<worksheet><sheetPr><tabColor rgb="FFEDBB72"/></sheetPr><sheetData><row r="3"><c r="A3" t="inlineStr"><is><t>${thirdWorksheetMarker}</t></is></c><c r="B3"><v>21</v></c></row></sheetData></worksheet>`,
      { date, compression: 'STORE' });
    const fill = color => `<dxf><fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/></patternFill></fill></dxf>`;
    zip.file('xl/styles.xml', '<styleSheet><dxfs>' + fill('00FF00') + (progressiveStyles || progressiveTables ? fill('FFEEDD') : '') + '</dxfs></styleSheet>', { date });
    if (progressiveStyles) {
      const workbook = zip.file('xl/workbook.xml');
      zip.file(workbook.name, (await workbook.async('text')).replace('</workbook>', '<definedNames>'
        + '<definedName name="RowLimit">999</definedName>'
        + '<definedName name="RowAmount" localSheetId="0">First!$B1</definedName>'
        + '<definedName name="RowLimit" localSheetId="0">RowAmount*2</definedName>'
        + '<definedName name="SpillLimit" localSheetId="1">MAX(_xlfn.ANCHORARRAY(Second!$E$1))</definedName>'
        + '<definedName name="VisualLimit">Second!SpillLimit</definedName>'
        + '<definedName name="PendingAmount">Second!$C$1</definedName>'
        + '<definedName name="DeferredAmount">OFFSET(First!$B$1,0,0)</definedName>'
        + '</definedNames></workbook>'), { date });
      const relationships = zip.file('xl/_rels/workbook.xml.rels');
      zip.file(relationships.name, (await relationships.async('text')).replace('</Relationships>',
        '<Relationship Id="metadata" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata" Target="metadata.xml"/></Relationships>'), { date });
      zip.file('xl/metadata.xml', '<metadata><metadataTypes><metadataType name="XLDAPR"/></metadataTypes>'
        + '<futureMetadata name="XLDAPR"><bk><extLst><ext><dynamicArrayProperties fDynamic="1"/></ext></extLst></bk></futureMetadata>'
        + '<cellMetadata><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>', { date });
      firstXml = addCells(firstXml, 1, '<c r="E1" cm="1"><f t="array" ref="E1:E4">{4;7;"";10}</f><v>4</v></c>'
        + '<c r="F1" cm="1"><f t="array" ref="F1:F3">_xlfn.SEQUENCE(3,1,Third!B3)</f><v>21</v></c>');
      firstXml = addCells(firstXml, 2, '<c r="E2"><v>7</v></c><c r="F2" t="n"/>');
      firstXml = addCells(firstXml, 3, '<c r="E3" t="str"><v/></c><c r="F3"><v>23</v></c>');
      firstXml = addCells(firstXml, 4, '<c r="E4"><v>10</v></c>');
      const bar = '<dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF336699"/></dataBar>';
      const finalRowCondition = streamed ? '<conditionalFormatting sqref="A10">'
        + '<cfRule type="expression" priority="15" dxfId="0" stopIfTrue="1"><formula>ISBLANK(Second!B1048576)</formula></cfRule>'
        + '<cfRule type="expression" priority="16" dxfId="1"><formula>TRUE</formula></cfRule></conditionalFormatting>' : '';
      firstXml = firstXml.replace('</worksheet>',
        '<conditionalFormatting sqref="A1"><cfRule type="containsText" priority="2" dxfId="1" text="First">'
        + '<formula>NOT(ISERROR(SEARCH("First",A1)))</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="D1"><cfRule type="cellIs" priority="3" operator="greaterThan" dxfId="1"><formula>$B$4*3</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="A2"><cfRule type="expression" priority="4" stopIfTrue="1" dxfId="0">'
        + '<formula>Third!B3=21</formula></cfRule><cfRule type="expression" priority="5" dxfId="1"><formula>TRUE</formula></cfRule></conditionalFormatting>'
        + `<conditionalFormatting sqref="B1:B4"><cfRule type="dataBar" priority="6">${bar}</cfRule></conditionalFormatting>`
        + `<conditionalFormatting sqref="B5:B7 C1"><cfRule type="dataBar" priority="7">${bar}</cfRule></conditionalFormatting>`
        + '<conditionalFormatting sqref="A3:A4"><cfRule type="expression" priority="8" dxfId="1">'
        + '<formula>AND(B3&gt;20,SUM($B$1:$B$4)=70)</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="A5"><cfRule type="expression" priority="9" dxfId="0" stopIfTrue="1">'
        + '<formula>ISERROR(C1)</formula></cfRule><cfRule type="expression" priority="10" dxfId="1"><formula>TRUE</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="A6"><cfRule type="expression" priority="11" dxfId="0">'
        + '<formula>SUM(\'SECOND\'!$B$2:$B$3)=35</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="A7"><cfRule type="expression" priority="12" dxfId="0" stopIfTrue="1">'
        + '<formula>ISERROR(Second!C1)</formula></cfRule><cfRule type="expression" priority="13" dxfId="1"><formula>TRUE</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="B8:B10"><cfRule type="dataBar" priority="14"><dataBar>'
        + '<cfvo type="min"/><cfvo type="percentile" val="Second!$B$2*5"/><color rgb="FF336699"/>'
        + '</dataBar></cfRule></conditionalFormatting>' + finalRowCondition
        + '<conditionalFormatting sqref="A11"><cfRule type="expression" priority="17" dxfId="0">'
        + '<formula>AND(SUM($E$1#)=21,COUNTBLANK($E$1#)=1)</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="A12"><cfRule type="expression" priority="18" dxfId="0" stopIfTrue="1">'
        + '<formula>ISERROR(SUM($F$1#))</formula></cfRule><cfRule type="expression" priority="19" dxfId="1">'
        + '<formula>TRUE</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="B11:B13"><cfRule type="dataBar" priority="20"><dataBar>'
        + '<cfvo type="num" val="0"/><cfvo type="formula" val="MAX(_xlfn.ANCHORARRAY(Second!$E$1))"/><color rgb="FF336699"/>'
        + '</dataBar></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="A13:A14"><cfRule type="expression" priority="21" dxfId="0">'
        + '<formula>AND(RowLimit=B13*2,[0]!RowLimit=999)</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="A15"><cfRule type="expression" priority="22" dxfId="0">'
        + '<formula>VisualLimit=200</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="B14:B16"><cfRule type="dataBar" priority="23"><dataBar>'
        + '<cfvo type="num" val="0"/><cfvo type="formula" val="VisualLimit"/><color rgb="FF336699"/>'
        + '</dataBar></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="A16"><cfRule type="expression" priority="24" dxfId="0" stopIfTrue="1">'
        + '<formula>ISERROR(PendingAmount)</formula></cfRule><cfRule type="expression" priority="25" dxfId="1">'
        + '<formula>TRUE</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="A17"><cfRule type="expression" priority="26" dxfId="0" stopIfTrue="1">'
        + '<formula>ISERROR(DeferredAmount)</formula></cfRule><cfRule type="expression" priority="27" dxfId="1">'
        + '<formula>TRUE</formula></cfRule></conditionalFormatting></worksheet>');
    }
  }
  if (activeTab !== undefined) {
    const workbook = zip.file('xl/workbook.xml');
    zip.file(workbook.name, (await workbook.async('text')).replace('<sheets>',
      `<bookViews><workbookView activeTab="${activeTab}"/></bookViews><sheets>`), { date });
  }
  if (firstSheetLink) firstXml = firstXml.replace('</worksheet>',
    '<hyperlinks><hyperlink ref="A1" location="A2"/></hyperlinks></worksheet>');
  let secondXml = await second.async('text');
  if (progressive) secondXml = secondXml.replace('<worksheet>', '<worksheet><sheetPr><tabColor rgb="FF315880"/></sheetPr>');
  if (progressive && progressiveStyles) {
    secondXml = addCells(secondXml, 1, '<c r="E1" cm="1"><f t="array" ref="E1:E2">_xlfn.SEQUENCE(2,1,150,50)</f><v>150</v></c>');
    secondXml = addCells(secondXml, 2, '<c r="E2"><v>200</v></c>');
  }
  if (progressive && progressiveTables) {
    const tableParts = '<tableParts count="1"><tablePart r:id="table"/></tableParts>';
    const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const table = (tab, name, ref, columns) => {
      zip.file(`xl/worksheets/_rels/sheet${tab}.xml.rels`, `<Relationships><Relationship Id="table" Type="${relationships}/table" Target="../tables/table${tab}.xml"/></Relationships>`, { date });
      zip.file(`xl/tables/table${tab}.xml`, `<table xmlns="${spreadsheet}" id="${tab}" name="${name}" displayName="${name}" ref="${ref}" totalsRowCount="1">`
        + `<tableColumns count="${columns.length}">${columns.map((column, index) => `<tableColumn id="${index + 1}" name="${column}"/>`).join('')}</tableColumns></table>`, { date });
    };
    table(1, 'FirstLedger', 'G18:H23', ['Amount', 'Uncached']);
    table(2, 'SecondLedger', 'G1:G4', ['Amount']);
    firstXml = addCells(firstXml, 18, '<c r="G18" t="str"><v>Amount</v></c><c r="H18" t="str"><v>Uncached</v></c>');
    firstXml = addCells(firstXml, 19, '<c r="H19"><f>Third!B3</f></c>');
    for (const [index, amount] of [4, 7, 2, 3, 16].entries()) {
      const row = index + 19;
      firstXml = addCells(firstXml, row, `<c r="G${row}"><v>${amount}</v></c>`);
    }
    firstXml = firstXml.replace('</worksheet>',
      '<conditionalFormatting sqref="H19:H22"><cfRule type="expression" priority="31" dxfId="0"><formula>[@[Amount]]&gt;3</formula></cfRule></conditionalFormatting>'
      + '<conditionalFormatting sqref="A18"><cfRule type="expression" priority="32" dxfId="0"><formula>SUM(FirstLedger[Amount])=16</formula></cfRule></conditionalFormatting>'
      + '<conditionalFormatting sqref="A19"><cfRule type="expression" priority="33" dxfId="0"><formula>SUM(SecondLedger)=350</formula></cfRule></conditionalFormatting>'
      + '<conditionalFormatting sqref="B18:B20"><cfRule type="dataBar" priority="34"><dataBar>'
      + '<cfvo type="num" val="0"/><cfvo type="formula" val="MAX(SecondLedger[Amount])"/><color rgb="FF336699"/></dataBar></cfRule></conditionalFormatting>'
      + '<conditionalFormatting sqref="A20"><cfRule type="expression" priority="35" dxfId="0" stopIfTrue="1"><formula>ISERROR(SUM(FirstLedger[Uncached]))</formula></cfRule>'
      + '<cfRule type="expression" priority="36" dxfId="1"><formula>TRUE</formula></cfRule></conditionalFormatting>'
      + tableParts + '</worksheet>');
    secondXml = addCells(secondXml, 1, '<c r="G1" t="str"><v>Amount</v></c>');
    secondXml = addCells(secondXml, 2, '<c r="G2"><v>150</v></c>');
    secondXml = addCells(secondXml, 3, '<c r="G3"><v>200</v></c>');
    secondXml = addCells(secondXml, 4, '<c r="G4"><v>350</v></c>');
    secondXml = secondXml.replace('</worksheet>', tableParts + '</worksheet>');
  }
  zip.file(first.name, firstXml, { date, compression: activeTab === undefined ? 'DEFLATE' : 'STORE' });
  if (activeTab === 1) secondXml = secondXml.replace('<sheetData>',
    '<sheetViews><sheetView workbookViewId="0" topLeftCell="A54"/></sheetViews><sheetData>');
  if (streamed) secondXml = secondXml.replace('</sheetData>', largeWorksheetRows() + '</sheetData>');
  zip.file(second.name, secondXml, { date, compression: streamed ? 'DEFLATE' : 'STORE' });
  zip.file('xl/embeddings/notes.txt', workbookAttachmentText, { date, compression: 'STORE' });
  // Keep the attachment and the worksheets outside the range containing the ZIP directory.
  zip.file('xl/media/unused.bin', new Uint8Array(1024 * 1024), { date, compression: 'STORE' });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
