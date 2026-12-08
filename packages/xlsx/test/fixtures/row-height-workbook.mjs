import JSZip from 'jszip';

export async function createRowHeightWorkbook({ forceGeneral = false, formula = false, fractional = false, tall = false, savedOrigin = false } = {}) {
  const zip = new JSZip(), names = ['Row heights', 'Compact', 'Expressions'];
  zip.file('xl/workbook.xml', '<workbook><sheets>' + names.map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="s${i + 1}"/>`).join('') + '</sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + names.map((_, i) => `<Relationship Id="s${i + 1}" Target="worksheets/s${i + 1}.xml"/>`).join('') + '</Relationships>');
  zip.file('xl/sharedStrings.xml', '<sst><si><t>Default</t></si><si><t xml:space="preserve">'
    + 'First line&#10;Second line&#10;Third line&#10;Fourth line&#10;Fifth line&#10;Sixth line'
    + '</t></si><si><t>Halfway</t></si>' + (tall ? '<si><t xml:space="preserve">'
      + Array.from({ length: 200 }, (_, i) => `Line ${i + 1}`).join('&#10;') + '</t></si>' : '') + '</sst>');
  zip.file('xl/styles.xml', '<styleSheet><fonts><font><sz val="11"/></font></fonts>'
    + '<cellXfs><xf fontId="0"/><xf fontId="0" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>'
    + (tall ? '<xf fontId="0" applyAlignment="1"><alignment wrapText="1" horizontal="centerContinuous"/></xf>' : '')
    + '</cellXfs></styleSheet>');
  const prefix = forceGeneral ? '<!-- general parser -->' : '';
  const long = (ref, style = 1) => `<c r="${ref}" s="${style}" t="s"><v>${tall ? 3 : 1}</v></c>`;
  const view = savedOrigin ? '<sheetViews><sheetView topLeftCell="A2" workbookViewId="0"/></sheetViews>' : '';
  zip.file('xl/worksheets/s1.xml', `<worksheet>${view}<sheetFormatPr defaultRowHeight="${fractional ? '15.5' : '15'}" defaultColWidth="14"/><sheetData>` + prefix
    + '<row r="1"><c r="A1" t="s"><v>0</v></c></row>'
    + `<row r="2" ht="6" customHeight="true">${long('A2')}</row>`
    + `<row r="3" ht="30">${long('A3')}</row>`
    + `<row r="4" ht="30" customHeight="1">${long('B4')}</row>`
    + '<row r="5" ht="26.25" customHeight="1"/>'
    + '<row r="6" ht="0" customHeight="1"><c r="A6"><v>1</v></c></row>'
    + '<row r="7" ht="99999" customHeight="false"><c r="A7"><v>7</v></c>'
    + (fractional ? '<c r="XFD7"><f>DAY(TODAY())</f></c>' : '') + '</row>'
    + (fractional ? `<row r="8">${long('A8')}<c r="XFD8" s="1"><f>IF(DAY(TODAY())=1,"short",A3&amp;CHAR(10)&amp;A3)</f></c></row>`
      + '<row r="9"><c r="XFD9" s="1"><f>IF(DAY(TODAY())=1,"short",A3)</f></c></row>' : '')
    + (tall ? `<row r="10">${long('A10')}</row><row r="11">${long('A11', 2)}<c r="B11" s="2"/></row>` : '')
    + '<row r="500001" ht="75" customHeight="1"><c r="A500001" t="s"><v>2</v></c></row>'
    + (tall ? '<row r="1048575"><c r="XFD1048575" s="1"><f>IF(DAY(TODAY())=1,A3,"short")</f></c></row>' : '')
    + '<row r="1048576" ht="33.25" customHeight="1"><c r="XFD1048576">' + (formula ? '<f>A6+70</f>' : '<v>71</v>') + '</c></row>'
    + '</sheetData><mergeCells><mergeCell ref="B4:C4"/>' + (tall ? '<mergeCell ref="A10:B10"/>' : '') + '</mergeCells></worksheet>');
  zip.file('xl/worksheets/s2.xml', '<worksheet><sheetFormatPr defaultRowHeight="3" customHeight="1"/><sheetData>' + prefix
    + '<row r="1"><c r="A1"><v>1</v></c></row>'
    + `<row r="2" customHeight="false">${fractional
      ? '<c r="A2" s="1"><f>IF(DAY(TODAY())=1,\'Row heights\'!A3,"short")</f></c>' : long('A2')}</row>`
    + '<row r="2000"><c r="A2000"><v>2</v></c></row>'
    + '</sheetData></worksheet>');
  zip.file('xl/worksheets/s3.xml', '<worksheet><sheetViews><sheetView showFormulas="1"/></sheetViews>'
    + '<sheetFormatPr defaultColWidth="14"/><cols><col min="2" max="2" width="16" bestFit="1"/></cols><sheetData>'
    + '<row r="1"><c r="A1"><v>7</v></c><c r="B1"><f>A1*2</f><v>14</v></c>'
    + '<c r="C1"><f t="shared" si="0" ref="C1:C2">A1*3</f><v>21</v></c></row>'
    + '<row r="2"><c r="A2"><v>9</v></c><c r="C2"><f t="shared" si="0"/></c></row>'
    + '<row r="1048576"><c r="XFD1048576"><f>IF(A1,A1+1,0)</f></c></row></sheetData>'
    + '<conditionalFormatting sqref="B1"><cfRule type="dataBar" priority="1"><dataBar showValue="0">'
    + '<cfvo type="min"/><cfvo type="max"/><color rgb="FF4472C4"/></dataBar></cfRule></conditionalFormatting></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createRichRowHeightWorkbook() {
  const zip = new JSZip();
  const runs = lines => '<r><rPr><b/></rPr><t>Heading</t></r>'
    + `<r><rPr><color rgb="FF9C0006"/></rPr><t xml:space="preserve">${lines}</t></r>`;
  const inline = (ref, lines) => `<c r="${ref}" t="inlineStr"><is>${runs(lines)}</is></c>`;
  const long = Array.from({ length: 200 }, (_, i) => `&#10;Line ${i + 1}`).join('');
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Rich text" sheetId="1" r:id="s1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/></Relationships>');
  zip.file('xl/sharedStrings.xml', `<sst><si>${runs(long)}</si></sst>`);
  zip.file('xl/styles.xml', '<styleSheet><fonts><font><sz val="11"/></font></fonts>'
    + '<cellXfs><xf fontId="0"/><xf fontId="0" numFmtId="49" applyNumberFormat="1"/></cellXfs></styleSheet>');
  zip.file('xl/worksheets/s1.xml', '<worksheet><sheetFormatPr defaultRowHeight="15" defaultColWidth="14"/><sheetData>'
    + `<row r="1">${inline('A1', long)}</row><row r="2"><c r="A2" s="1" t="s"><v>0</v></c></row>`
    + `<row r="3">${inline('A3', ' text')}</row><row r="1048575">${inline('XFD1048575', long)}</row>`
    + '<row r="1048576"><c r="XFD1048576"><v>71</v></c></row>'
    + '</sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createLinkedRowHeightWorkbook() {
  const zip = await JSZip.loadAsync(await createRowHeightWorkbook({ fractional: true }));
  const worksheet = await zip.file('xl/worksheets/s1.xml').async('text');
  zip.file('xl/worksheets/s1.xml', worksheet
    .replace('</sheetData>', '<row r="12"><c r="A12" s="1" t="s"><v>1</v></c></row></sheetData>')
    .replace('</worksheet>', '<hyperlinks><hyperlink ref="A12" r:id="h1"/></hyperlinks></worksheet>'));
  zip.file('xl/worksheets/_rels/s1.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="h1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" '
    + 'Target="https://example.invalid/wrapped" TargetMode="External"/></Relationships>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createFontRefreshRowHeightWorkbook() {
  const zip = await JSZip.loadAsync(await createRowHeightWorkbook());
  zip.file('xl/styles.xml', '<styleSheet><fonts><font><name val="Arial"/><sz val="11"/></font></fonts>'
    + '<cellXfs><xf fontId="0"/><xf fontId="0" applyAlignment="1"><alignment wrapText="1"/></xf></cellXfs></styleSheet>');
  const rich = ref => `<c r="${ref}" s="1" t="inlineStr"><is><r><rPr><b/></rPr><t>Wrapped heading</t></r>`
    + '<r><t xml:space="preserve">&#10;Longer lines of text in the original worksheet need enough room to wrap and keep all text visible.</t></r></is></c>';
  zip.file('xl/worksheets/s1.xml', '<worksheet><sheetFormatPr defaultRowHeight="15" defaultColWidth="12"/><sheetData>'
    + `<row r="2">${rich('A2')}</row><row r="3">${rich('XFD3')}</row>`
    + `<row r="4" ht="30" customHeight="1">${rich('XFD4')}</row>`
    + '<row r="1048576"><c r="XFD1048576"><f>2+3</f></c></row></sheetData></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createOverlappingRowHeightWorkbook(merge, { borders = false, overlay, headings = true } = {}) {
  const zip = await JSZip.loadAsync(await createRowHeightWorkbook());
  const diagonal = overlay === 'diagonal';
  const centered = merge === 'center-across';
  if (borders || diagonal || centered) {
    const path = 'xl/styles.xml';
    const styles = await zip.file(path).async('string');
    const edges = borders ? '<border><top style="thin"/><bottom style="medium"/></border><border><bottom style="thick"/></border>' : '';
    const stroke = diagonal ? '<border diagonalDown="1"><diagonal style="thin"><color rgb="FF000000"/></diagonal></border>' : '';
    const edgeStyles = borders ? '<xf fontId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>'
      + '<xf fontId="0" borderId="2" applyBorder="1"/>' : '';
    const diagonalStyle = diagonal ? `<xf fontId="0" borderId="${borders ? 3 : 1}" applyBorder="1" applyAlignment="1"><alignment wrapText="1"/></xf>` : '';
    const centeredStyle = centered ? `<xf fontId="0"${borders ? ' borderId="1" applyBorder="1"' : ''} applyAlignment="1">`
      + '<alignment horizontal="centerContinuous" wrapText="1"/></xf>' : '';
    zip.file(path, styles.replace('<cellXfs>', `<borders><border/>${edges}${stroke}</borders><cellXfs>`)
      .replace('</cellXfs>', `${edgeStyles}${diagonalStyle}${centeredStyle}</cellXfs>`));
  }
  const wrapStyle = borders ? 2 : 1;
  const formulaStyle = diagonal || centered ? borders ? 4 : 2 : wrapStyle;
  const lines = count => Array.from({ length: count }, (_, index) => `Line ${index + 1}`).join('&#10;');
  const text = (ref, value, style = '') => `<c r="${ref}"${style} t="inlineStr"><is><t>${value}</t></is></c>`;
  const value = ref => `<c r="${ref}" s="${formulaStyle}"><f>IF(DAY(TODAY())=1,"${lines(12)}","${!headings && ref === 'P3' ? '' : 'short'}")</f></c>`;
  const merges = merge === 'vertical' ? ['P5:P6'] : merge === 'horizontal' ? ['P2:AT2', 'P3:AT3'] : [];
  const mergeBorders = borders && merge === 'horizontal' ? '<c r="Q2" s="3"/><c r="AL2" s="3"/>' : '';
  const centeredColumns = centered ? Array.from({ length: 30 }, (_, index) => index < 10
    ? String.fromCharCode(81 + index) : `A${String.fromCharCode(55 + index)}`) : [];
  const centeredBlanks = row => centeredColumns.map(column => `<c r="${column}${row}" s="${formulaStyle}"/>`).join('');
  const headingView = headings ? '' : '<sheetViews><sheetView showRowColHeaders="0"/></sheetViews>';
  const bar = overlay === 'data-bar';
  const overflow = row => overlay === 'plain-overflow' ? text(`S${row}`, `Overflow ${'W'.repeat(40)}`) : '';
  zip.file('xl/worksheets/s1.xml', `<worksheet>${headingView}<sheetFormatPr defaultRowHeight="15" defaultColWidth="14"/><sheetData>`
    + (borders ? '<row r="1"><c r="P1" s="3"/></row>' : '')
    + `<row r="2">${headings ? text('A2', 'ID') : ''}${text(headings ? 'E2' : 'A2', lines(6), ` s="${wrapStyle}"`)}${value('P2')}${centeredBlanks(2)}${mergeBorders}${bar ? '<c r="Q2"><v>5</v></c>' : ''}${overflow(2)}</row>`
    + `<row r="3">${text('A3', 'ID')}${value('P3')}${centeredBlanks(3)}${overflow(3)}</row>`
    + (merge === 'vertical' ? `<row r="5">${text('P5', 'Merged section')}</row>` : '')
    + '<row r="1048576"><c r="XFD1048576"><v>71</v></c></row>'
    + '</sheetData>' + (overlay === 'filter' ? '<autoFilter ref="P2:P3"/>' : '')
    + (merges.length ? `<mergeCells>${merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '')
    + (bar ? '<conditionalFormatting sqref="Q2"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="num" val="0"/>'
      + '<cfvo type="num" val="10"/><color rgb="FF4477AA"/></dataBar></cfRule></conditionalFormatting>' : '')
    + '</worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createRotatedOverflowRowHeightWorkbook() {
  const zip = await JSZip.loadAsync(await createOverlappingRowHeightWorkbook('none'));
  const styles = await zip.file('xl/styles.xml').async('text');
  zip.file('xl/styles.xml', styles.replace('</cellXfs>', '<xf fontId="0" applyAlignment="1">'
    + '<alignment textRotation="30"/></xf></cellXfs>'));
  const worksheet = 'xl/worksheets/s1.xml';
  const xml = await zip.file(worksheet).async('text');
  zip.file(worksheet, xml.replace(/<c r="(P[23])" s="1"><f>[^<]*<\/f><\/c>/g, (_, ref) =>
    `<c r="${ref}" s="2"><f>CHOOSE(DAY(TODAY()),"${'W'.repeat(160)}","${'W'.repeat(60)}","")</f></c>`));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createTallMergeWorkbook(rowHeight = 75) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Tall merges" sheetId="1" r:id="s1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/></Relationships>');
  zip.file('xl/styles.xml', `<styleSheet><fonts><font><name val="Courier New"/><sz val="18"/></font></fonts>
    <fills><fill><patternFill patternType="none"/></fill><fill><gradientFill degree="90">
      <stop position="0"><color rgb="FFFF0000"/></stop><stop position="0.5"><color rgb="FF00FF00"/></stop>
      <stop position="1"><color rgb="FF0000FF"/></stop>
    </gradientFill></fill></fills>
    <cellXfs><xf fontId="0"/>
      <xf fontId="0" fillId="1" applyFill="1" applyAlignment="1"><alignment vertical="top"/></xf>
      <xf fontId="0" applyAlignment="1"><alignment vertical="center"/></xf>
      <xf fontId="0" applyAlignment="1"><alignment vertical="bottom" wrapText="1"/></xf>
    </cellXfs></styleSheet>`);
  const format = rowHeight === null ? '' : `<sheetFormatPr defaultRowHeight="${rowHeight}"/>`;
  zip.file('xl/worksheets/s1.xml', `<worksheet>${format}<cols><col min="1" max="3" width="16" customWidth="1"/></cols>
    <sheetData><row r="1">
      <c r="A1" s="1" t="inlineStr"><is><t>Top label</t></is></c>
      <c r="B1" s="2" t="inlineStr"><is><t>Center label</t></is></c>
      <c r="C1" s="3" t="inlineStr"><is><t>Bottom label&#10;Second line</t></is></c>
    </row></sheetData>
    <mergeCells><mergeCell ref="A1:A1048576"/><mergeCell ref="B1:B1048576"/><mergeCell ref="C1:C1048576"/></mergeCells>
    </worksheet>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
