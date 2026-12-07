import JSZip from 'jszip';
import { createManySheetWorkbook } from './workbook.mjs';

export async function createFrozenPanesWorkbook({ frozen = true, zoomScales = [], savedSelections = false } = {}) {
  const zip = new JSZip();
  const directions = ['LTR', 'RTL'];
  zip.file('xl/workbook.xml', '<workbook><sheets>' + directions.map((name, i) =>
    `<sheet name="${name}" sheetId="${i + 1}" r:id="s${i + 1}"/>`).join('') + '</sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + directions.map((_, i) =>
    `<Relationship Id="s${i + 1}" Target="worksheets/s${i + 1}.xml"/>`).join('') + '</Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><fills><fill/><fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill></fills>'
    + '<cellXfs><xf/><xf fillId="1" applyFill="1"/><xf><alignment horizontal="centerContinuous"/></xf></cellXfs></styleSheet>');
  const cell = (ref, text, style = '') => `<c r="${ref}" t="inlineStr"${style}><is><t>${text}</t></is></c>`;
  for (const [i, direction] of directions.entries()) {
    const originRow = !frozen && i ? 1048510 : 65;
    const origin = `AD${originRow}`;
    const zoom = zoomScales[i] === undefined ? '' : ` zoomScale="${zoomScales[i]}"`;
    const activePane = savedSelections && i ? 'topLeft' : 'bottomRight';
    const position = frozen
      ? `><pane state="${i ? 'frozenSplit' : 'frozen'}" xSplit="3" ySplit="3" topLeftCell="${origin}" activePane="${activePane}"/>`
      : ` topLeftCell="${origin}">`;
    const selection = !savedSelections ? '' : i
      ? '<selection pane="bottomRight" activeCell="AD65" sqref="AD65"/><selection activeCell="C3" sqref="C3:E5 XFD1048576"/>'
      : '<selection pane="topRight" activeCell="AD1" sqref="AD1"/>'
        + '<selection pane="bottomRight" activeCell="AE65" sqref="AD65:AF66 XFC1048576:XFD1048576"/>';
    zip.file(`xl/worksheets/s${i + 1}.xml`, `<worksheet><sheetViews><sheetView workbookViewId="0" rightToLeft="${Number(i > 0)}"${zoom}${position}
      ${selection}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>
      <cols><col min="1" max="1" width="15"/><col min="2" max="2" hidden="1"/><col min="3" max="3" width="12"/></cols>
      <sheetData><row r="1" ht="28" customHeight="1">${cell('A1', `${direction} summary`)}${cell('C1', 'Frozen C')}${cell('AD1', 'Top AD')}</row>
      <row r="2" hidden="1">${cell('A2', 'Hidden row')}</row>
      <row r="3">${cell('C3', 'Across panes', ' s="1"')}</row>
      <row r="4">${cell('A4', 'After split')}</row>
      <row r="6">${cell('C6', 'Spans both panes', ' s="2"')}<c r="D6" s="2"/><c r="E6" s="2"/></row>
      <row r="${originRow}">${cell(`A${originRow}`, 'Side 65')}${cell(origin, 'Saved origin')}</row>
      <row r="1048576">${cell('A1048576', 'Final side')}${cell('XFD1048576', 'Final cell')}</row></sheetData>
      <mergeCells count="1"><mergeCell ref="C3:E5"/></mergeCells>
      <hyperlinks><hyperlink ref="C3" location="A4"/></hyperlinks></worksheet>`);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createFrozenRowHeightWorkbook() {
  const zip = await JSZip.loadAsync(await createFrozenPanesWorkbook());
  zip.file('xl/styles.xml', '<styleSheet><fonts><font><sz val="11"/></font></fonts>'
    + '<borders><border/><border><top style="thick"/><bottom style="thick"/></border></borders>'
    + '<cellXfs><xf fontId="0"/><xf fontId="0"><alignment wrapText="1"/></xf>'
    + '<xf fontId="0" borderId="1" applyBorder="1"><alignment wrapText="1"/></xf></cellXfs></styleSheet>');
  const text = (ref, content) => `<c r="${ref}" s="1" t="inlineStr"><is><t xml:space="preserve">${content}</t></is></c>`;
  const tall = ref => `<c r="${ref}" s="1"><f>IF(DAY(TODAY())=1,REPT("Frozen line"&amp;CHAR(10),12)&amp;"End","short")</f></c>`;
  const rich = (ref, style = 1) => `<c r="${ref}" s="${style}" t="inlineStr"><is><r><rPr><b/></rPr><t>Rich heading</t></r>`
    + '<r><t xml:space="preserve">&#10;Second line&#10;Third line&#10;Fourth line&#10;Fifth line&#10;Sixth line</t></r></is></c>';
  for (const rtl of [false, true]) {
    zip.file(`xl/worksheets/s${rtl ? 2 : 1}.xml`, `<worksheet><sheetViews><sheetView rightToLeft="${Number(rtl)}">`
      + '<pane state="frozen" xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight"/>'
      + '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15" defaultColWidth="16"/><sheetData>'
      + `<row r="1">${tall('A1')}${text('B1', 'Left header')}${text('XFD1', 'Right header')}</row>`
      + `<row r="2">${tall('A2')}${rich('B2')}${text('XFD2', 'Right label')}</row>`
      + `<row r="3">${text('A3', 'Short')}${rich('B3')}${text('XFD3', 'Control')}</row>`
      + `<row r="4">${tall('A4')}${rich('B4', 2)}</row>`
      + `<row r="5">${tall('A5')}</row>`
      + `<row r="6">${text('A6', 'short')}</row>`
      + `<row r="7">${text('A7', 'Short')}${rich('B7', 2)}</row>`
      + `<row r="1048576">${text('A1048576', 'Final side')}${text('XFD1048576', 'Final cell')}</row>`
      + '</sheetData><mergeCells><mergeCell ref="A5:D5"/><mergeCell ref="A6:D6"/></mergeCells></worksheet>');
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createBlankOriginWorkbook() {
  const zip = await JSZip.loadAsync(await createManySheetWorkbook(3));
  const views = [
    '<sheetView workbookViewId="0" topLeftCell="AD500000"/>',
    '<sheetView workbookViewId="0" rightToLeft="1" zoomScale="125">'
      + '<pane xSplit="1" ySplit="1" topLeftCell="AZ900000" activePane="bottomRight" state="frozen"/></sheetView>',
    '<sheetView workbookViewId="0" topLeftCell="A900000"/>'
  ];
  for (const [index, view] of views.entries()) {
    zip.file(`xl/worksheets/${index + 1}.xml`, `<worksheet><dimension ref="A1"/><sheetViews>${view}</sheetViews>`
      + `<sheetFormatPr defaultRowHeight="15"${index === 2 ? ' zeroHeight="1"' : ''}/>`
      + `<sheetData><row r="1"><c r="A1"><v>${index + 1}</v></c></row></sheetData></worksheet>`);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
