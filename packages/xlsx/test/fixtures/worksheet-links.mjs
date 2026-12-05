import JSZip from 'jszip';

export async function createWorksheetLinksWorkbook(formulas = false) {
  const zip = new JSZip();
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageNamespace = 'http://schemas.openxmlformats.org/package/2006/relationships';
  zip.file('xl/workbook.xml', `<workbook xmlns="${main}" xmlns:r="${office}"><sheets>
    <sheet name="Summary" sheetId="1" r:id="s1"/><sheet name="O'Brien" sheetId="2" r:id="s2"/>
    </sheets><definedNames><definedName name="Destination">'O''Brien'!$XFD$1048576</definedName>
    ${formulas ? `<definedName name="Window">OFFSET('O''Brien'!$XFC$1048575,Summary!$B$16,1)</definedName>
    <definedName name="Window" localSheetId="0">INDEX($C$2:$C$4,$B$16+1)</definedName>
    <definedName name="Window" localSheetId="1">INDIRECT("$XFC$1048576")</definedName>
    <definedName name="WindowAlias">[0]!Window</definedName>
    <definedName name="RemoteAlias">'O''Brien'!Window</definedName>
    <definedName name="RelativeJump">!B$3</definedName>
    <definedName name="ScalarDestination">"D5"</definedName>
    <definedName name="UnionDestination">($A$1,$B$2)</definedName>
    <definedName name="CircularDestination">CircularDestination</definedName>` : ''}
    </definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${packageNamespace}">
    <Relationship Id="s1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/>
    <Relationship Id="s2" Type="${office}/worksheet" Target="worksheets/sheet2.xml"/>
    </Relationships>`);
  const formulaRows = formulas ? `
    <row r="7"><c r="A7"><f>HYPERLINK("https://example.invalid/"&amp;"cost sheet","Open cost sheet")</f></c></row>
    <row r="8"><c r="A8"><f t="shared" si="0" ref="A8:A9">HYPERLINK(B8,C8)</f></c>
    <c r="B8" t="str"><v>#Destination</v></c><c r="C8" t="str"><v>Formula jump</v></c></row>
    <row r="9"><c r="A9"><f t="shared" si="0"/></c>
    <c r="B9" t="str"><v>https://example.invalid/expense</v></c><c r="C9"><v>42</v></c></row>
    <row r="10"><c r="A10" t="str"><f>HYPERLINK("https://example.invalid/live","Recalculated label")</f>
    <v>Saved label</v></c></row>
    <row r="11"><c r="A11"><f>HYPERLINK("javascript:void(0)","Unsupported target")</f></c></row>
    <row r="12"><c r="A12"><f>HYPERLINK("#"&amp;CELL("address",INDEX(B2:B3,2)),"Indexed jump")</f></c></row>
    <row r="13"><c r="A13"><f>HYPERLINK("https://example.invalid/",1/0)</f></c></row>
    <row r="14"><c r="A14"><f>MID(HYPERLINK("https://example.invalid/","Extract label"),1,7)</f></c></row>
    <row r="15"><c r="A15"><f>HYPERLINK(NA(),"broken")</f></c></row>
    <row r="16"><c r="A16"><f>HYPERLINK("#Window","Local dynamic window")</f></c><c r="B16"><v>1</v></c></row>
    <row r="17"><c r="A17" t="str"><v>Saved dynamic window</v></c></row>
    <row r="18"><c r="A18"><f>HYPERLINK("#RemoteAlias","Remote scoped window")</f></c></row>
    <row r="19"><c r="D19"><f>HYPERLINK("#RelativeJump","Relative named destination")</f></c></row>` : '';
  zip.file('xl/worksheets/sheet1.xml', `<worksheet xmlns="${main}" xmlns:rel="${office}" xmlns:r="urn:foreign">
    <cols><col min="1" max="2" width="25" customWidth="1"/></cols>
    <sheetData><row r="1"><c r="A1" t="str"><v>Existing label</v></c></row>
    <row r="3"><c r="A3" t="str"><v>Blocked target</v></c></row>
    <row r="4"><c r="A4" t="str"><v>Foreign relationship</v></c></row>
    <row r="5"><c r="A5" t="str"><v>Last cell</v></c></row>
    <row r="6"><c r="A6" t="str"><v>Local destination</v></c></row>${formulaRows}</sheetData>
    <mergeCells count="1"><mergeCell ref="A5:B5"/></mergeCells>
    <hyperlinks>
      <hyperlink ref="A1" rel:id="web" location="chapter2" display="Different display" tooltip="Search &amp; notes"/>
      <hyperlink ref="A2:B2" location="Destination" display="Named destination"/>
      <hyperlink ref="A3" rel:id="blocked" location="B1"/>
      <hyperlink ref="A4" r:id="web"/>
      <hyperlink ref="A5" location="'O''Brien'!$XFD$1048576"/>
      <hyperlink ref="A6" location="$B$3"/>
      ${formulas ? '<hyperlink ref="A17" location="WindowAlias"/>' : ''}
    </hyperlinks></worksheet>`);
  zip.file('xl/worksheets/_rels/sheet1.xml.rels', `<p:Relationships xmlns:p="${packageNamespace}">
    <p:Relationship Id="web" Type="${office}/hyperlink" Target="https://example.invalid/search?q=one&amp;b=two" TargetMode="External"/>
    <p:Relationship Id="blocked" Type="${office}/hyperlink" Target="javascript:void(0)" TargetMode="External"/>
    </p:Relationships>`);
  zip.file('xl/worksheets/sheet2.xml', `<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews>
    <sheetData><row r="1048576">${formulas ? '<c r="XFC1048576"><f>HYPERLINK("#Summary!A8","Back to formula")</f></c>' : ''}
    <c r="XFD1048576" t="str"><v>Destination reached</v></c></row></sheetData>
    </worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createLargeWorksheetLinksWorkbook({ records = 16_000, prefixed = true, duplicate = false,
  localNamespace = false, largeWorkbookRels = false } = {}) {
  const zip = await JSZip.loadAsync(await createWorksheetLinksWorkbook());
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const namespace = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const prefix = prefixed ? 'p:' : '';
  async function extend(path, tagPrefix, tail) {
    const source = await zip.file(path).async('string');
    const relationship = tagPrefix + 'Relationship';
    const recordsXml = Array.from({ length: records }, (_, index) =>
      `<${relationship} Id="unused${index}" Type="${office}/customXml" Target="../customXml/unused-${index}.xml"/>`).join('');
    zip.file(path, source.replace(`</${relationship}s>`, recordsXml + tail + `</${relationship}s>`), { compression: 'STORE' });
  }
  const path = 'xl/worksheets/_rels/sheet1.xml.rels';
  if (!prefixed) {
    const source = await zip.file(path).async('string');
    zip.file(path, source.replaceAll('<p:', '<').replaceAll('</p:', '</').replace('xmlns:p=', 'xmlns='));
  }
  const tag = prefix + 'Relationship';
  const table = `<${tag} Id="table" Type="${office}/table" Target="../tables/amounts.xml"/>`;
  const tailLink = `<${tag} Id="tail" Type="${office}/hyperlink" Target="https://example.invalid/東京?q=1&amp;r=2" TargetMode="External"/>`;
  const duplicateLink = duplicate ? `<${tag} Id="web" Type="${office}/hyperlink" Target="https://example.invalid/duplicate" TargetMode="External"/>` : '';
  const alternate = localNamespace ? `<alternate:Relationship xmlns:alternate="${namespace}" Id="alternate" Target="ignored.xml"/>` : '';
  await extend(path, prefix, table + tailLink + duplicateLink + alternate);
  if (largeWorkbookRels) await extend('xl/_rels/workbook.xml.rels', '', '');
  const sheet = await zip.file('xl/worksheets/sheet1.xml').async('string');
  zip.file('xl/worksheets/sheet1.xml', sheet.replace('<v>Existing label</v></c></row>', '<v>Existing label</v></c>'
    + '<c r="C1" t="str"><v>Amount</v></c></row><row r="2"><c r="C2"><v>7</v></c></row>')
    .replace('</sheetData>', '<row r="7"><c r="D7"><f>SUM(Amounts[Amount])</f></c></row></sheetData>')
    .replace('</hyperlinks>', '<hyperlink ref="D7" rel:id="tail"/></hyperlinks><tableParts count="1"><tablePart rel:id="table"/></tableParts>'));
  zip.file('xl/tables/amounts.xml', `<table xmlns="${main}" id="1" name="Amounts" displayName="Amounts" ref="C1:C2">`
    + '<tableColumns count="1"><tableColumn id="1" name="Amount"/></tableColumns></table>');
  // Keep the ZIP directory probe out of the relationship payload.
  zip.comment = ' '.repeat(65_535);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
