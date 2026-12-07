import JSZip from 'jszip';

const escapeXml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const rule = (type, priority, style, formulas = [], attrs = '') => `<cfRule type="${type}" priority="${priority}"`
  + (style === undefined ? '' : ` dxfId="${style}"`) + attrs + '>'
  + formulas.map(formula => `<formula>${escapeXml(formula)}</formula>`).join('') + '</cfRule>';
const compare = (operator, priority, style, formulas, attrs = '') => rule('cellIs', priority, style, formulas, ` operator="${operator}"${attrs}`);
const area = (sqref, ...rules) => `<conditionalFormatting sqref="${sqref}">${rules.join('')}</conditionalFormatting>`;
const row = (index, ...cells) => `<row r="${index}">${cells.join('')}</row>`;
const n = (ref, value, style = 0) => `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${value}</v></c>`;
const t = (ref, value) => `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
const e = (ref, value) => `<c r="${ref}" t="e"><v>${value}</v></c>`;
const f = (ref, formula, style = 0, type = '') => `<c r="${ref}"${style ? ` s="${style}"` : ''}${type}>`
  + `<f>${escapeXml(formula)}</f></c>`;
const worksheet = (rows, metadata = '', general = false) => `<worksheet><sheetFormatPr defaultColWidth="13"/><sheetData>${general ? '<!-- general -->' : ''}`
  + rows.join('') + `</sheetData>${metadata}</worksheet>`;

export async function createConditionalTextWorkbook({ version = 1, streamed = false } = {}) {
  const zip = new JSZip();
  const compatibility = version === 2 ? '<extLst><ext uri="{D14903EA-33C4-47F7-8F05-3474C54BE107}">'
    + '<compat:version xmlns:compat="http://schemas.microsoft.com/office/spreadsheetml/2024/workbookCompatibilityVersion" setVersion="2"/>'
    + '</ext></extLst>' : '';
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Text Rules" sheetId="1" r:id="s1"/></sheets>' + compatibility + '</workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<styleSheet><dxfs><dxf><fill><patternFill><bgColor rgb="FFCCFFEE"/></patternFill></fill></dxf></dxfs></styleSheet>');
  const cases = [
    ['--AB', '~a~b~'], ['A😀B', 'A?B'], ['A😀B', 'A??B'], ['a~b', 'ab', true], ['--AB', '~a~b~', true],
    ['_x005F_x0041_', '_x0041_', false, null], ['x\nZ', 'x\nZ'], ['AB', 'missing', false, 'A~B']
  ];
  const rows = [], rules = [];
  for (const [index, [value, pattern, negative, savedPattern = pattern]] of cases.entries()) {
    const first = `A${index + 1}`, second = `B${index + 1}`;
    const type = negative ? 'notContainsText' : 'containsText';
    const attrs = ` text="${escapeXml(pattern).replace(/\n/g, '&#xA;')}"`;
    const search = `ISERROR(SEARCH("${savedPattern}",${second}))`;
    const saved = savedPattern === null ? [] : [negative ? search : `NOT(${search})`];
    rows.push(row(index + 1, t(first, value), t(second, value)));
    rules.push(area(first, rule(type, index * 2 + 1, 0, [], attrs)), area(second, rule(type, index * 2 + 2, 0, saved, attrs)));
  }
  if (streamed) for (let index = 10; index < 15_010; index++) rows.push(row(index, n(`A${index}`, index)));
  rows.push(row(1_048_576, t('XFD1048576', 'a~b')));
  rules.push(area('XFD1048576', rule('containsText', rules.length + 1, 0, [], ' text="A~~B"')));
  zip.file('xl/worksheets/s1.xml', worksheet(rows, rules.join('')));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createConditionalFormattingWorkbook(forceGeneral = false, { localRules = false, columnRules = false, disjointRules = false } = {}) {
  const zip = new JSZip();
  const sheets = ['Formats', 'Numeric', 'Input', ...(localRules ? ['Local Rules'] : []), ...(columnRules ? ['Column Rules'] : []),
    ...(disjointRules ? ['Disjoint Rules'] : [])];
  zip.file('xl/workbook.xml', '<workbook><sheets>' + sheets.map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="s${i + 1}"/>`).join('')
    + '</sheets><definedNames><definedName name="Limit">10</definedName></definedNames></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + sheets.map((_, i) => `<Relationship Id="s${i + 1}" Target="worksheets/s${i + 1}.xml"/>`).join('') + '</Relationships>');
  zip.file('xl/theme/theme1.xml', '<a:theme><a:themeElements><a:clrScheme><a:accent1><a:srgbClr val="336699"/></a:accent1></a:clrScheme></a:themeElements></a:theme>');
  const bg = rgb => `<fill><patternFill><bgColor rgb="FF${rgb}"/></patternFill></fill>`;
  zip.file('xl/styles.xml', '<styleSheet><fonts><font><name val="Arial"/></font><font><name val="Arial"/><i/><b/><u/><strike/></font></fonts>'
    + '<fills><fill/><fill><patternFill patternType="solid"><fgColor rgb="FFBFD7EA"/></patternFill></fill></fills>'
    + '<borders><border/><border><left style="thin"><color rgb="FF64748B"/></left></border></borders>'
    + '<cellXfs><xf fontId="0"/><xf fontId="0" numFmtId="4"/><xf fontId="1" fillId="1" borderId="1" numFmtId="10"/></cellXfs><dxfs>'
    + `<dxf><font><color rgb="FF9C0006"/></font>${bg('FFCDD2')}</dxf>`
    + `<dxf><font><i/></font>${bg('DCFCE7')}<border><bottom style="thick"><color indexed="10"/></bottom></border><numFmt numFmtId="164" formatCode="0.00"/></dxf>`
    + '<dxf><font><b/><color theme="4" rgb="FF000000"/></font></dxf>'
    + `<dxf>${bg('F1F5F9')}</dxf><dxf>${bg('FED7AA')}</dxf><dxf>${bg('FDE68A')}</dxf>`
    + '<dxf><font><i val="0"/><b val="false"/><u val="none"/><strike val="0"/></font><fill><patternFill patternType="none"/></fill><numFmt numFmtId="0"/></dxf>'
    + '</dxfs></styleSheet>');
  zip.file('xl/worksheets/s1.xml', worksheet([
    row(1, n('A1', 12, 2), n('B1', 3), t('C1', 'prefix ERR code? suffix'), n('E1', 2),
      '<c r="F1" t="inlineStr"><is><r><rPr><i/><color rgb="FFFF0000"/></rPr><t>Rich sample</t></r></is></c>',
      e('G1', '#N/A'), f('K1', 'NA()'), n('XFD1', 10)),
    row(2, n('A2', -5), n('B2', 3), t('C2', 'err code.'), t('D2', '   '), f('E2', 'UNSUPPORTED()'), t('G2', '   '), t('K2', 'plain')),
    row(3, n('A3', 7), n('B3', 3), t('C3', 'prefix:value!'), f('D3', '""', 0, ' t="str"'), e('E3', '#N/A'),
      t('G3', 'plain'), t('K3', 'prefix "ABC" suffix')),
    row(4, t('A4', '12'), t('C4', 'other'), f('G4', '""', 0, ' t="str"')),
    row(5, n('A5', 4, 2)),
    row(500, n('A500', 12)),
    row(1048575, e('XFA1048575', '#VALUE!')),
    row(1048576, n('A1048576', 25), t('XFA1048576', '"ABC"'), f('XFD1048576', 'Input!A1+2', 1))
  ], '<mergeCells><mergeCell ref="A500:BL1600"/></mergeCells>' + [
    area('A1:A5 XFD1048576', compare('between', 4, 1, [15, 5])),
    area('A1:A5 XFD1048576', compare('greaterThanOrEqual', 3, 0, [10])),
    area('A1:A3', compare('notBetween', 10, 4, [0, 99]), compare('lessThan', 1, undefined, [0], ' stopIfTrue="true"')),
    area('B1:B3 E1:F3 XFD1048576', rule('expression', 5, 2, ['AND($A1>=Limit,B$1>0)'])),
    area('A5', compare('equal', 19, 6, [4], ' stopIfTrue="1"')),
    area('C1:C3', rule('containsText', 6, 5, [], ' text="err*~?"')),
    area('C2', rule('notContainsText', 7, 3, [], ' text="err*?~?"')),
    area('C3', rule('beginsWith', 8, 2, [], ' text="PREFIX"'), rule('endsWith', 9, 4, [], ' text="!"')),
    area('C3:C4', rule('notContainsBlanks', 11, 0)),
    area('D1:D3', rule('containsBlanks', 12, 3)), area('E2:E3', rule('containsErrors', 13, 4)),
    area('E2:E3', rule('notContainsErrors', 14, 3)),
    area('F1', rule('expression', 2, 6, ['TRUE'])),
    area('A500', rule('expression', 15, 0, ['A500>10'])),
    area('B3', rule('futureRule', 16)), area('B3', compare('equal', 17, 999, [3])), area('XFE1', compare('equal', 18, 0, [1])),
    area('H1:H4 XFB1:XFB1048576', rule('expression', 20, 1, ['MOD(ROW(),2)=0'])),
    area('I1:I4 XFC1:XFC1048576', rule('expression', 21, 5, ['ISODD(ROW())'])),
    area('J1:J4 XFD1048575:XFD1048576', rule('expression', 22, 1, ['AND(ISEVEN(ROW()),MOD(J1,2)=0)'])),
    area('G1:G4 XFA1048575:XFA1048576', rule('notContainsBlanks', 23, 5, ['LEN(TRIM(G1))>0'], ' stopIfTrue="1"')),
    area('K1:K4 XFA1048575:XFA1048576', rule('notContainsText', 24, 4, ['ISERROR(SEARCH("""ABC""",K1))'], ' text="&quot;ABC&quot;"')),
    area('K1:K4', rule('containsText', 25, 3, ['NOT(ISERROR(SEARCH("""ABC""",K1)))']))
  ].join('')));
  zip.file('xl/worksheets/s2.xml', worksheet([row(1, n('A1', 5)), row(2, n('A2', 1))],
    area('A1:A1048576', compare('greaterThan', 1, 0, [3]))
    + '<extLst><ext uri="example">' + area('A2', compare('greaterThan', 1, 0, [0])) + '</ext></extLst>', forceGeneral));
  zip.file('xl/worksheets/s3.xml', worksheet([row(1, n('A1', 20))]));
  if (localRules) {
    const rows = [], rules = [
      area('A1:B1048576 XFC1:XFD1048576', rule('expression', 1, 2, ['TRUE'])),
      area('B1:B2 XFD1048575:XFD1048576', rule('expression', 2, 5, ['ISEVEN(ROW())']))
    ];
    let priority = 3;
    for (const [start, left, right] of [[1, 'A', 'B'], [1048477, 'XFC', 'XFD']]) {
      for (let index = start; index < start + 100; index++) {
        const first = left + index, second = right + index;
        rows.push(row(index, n(first, index % 2 ? -5 : 5), n(second, index)));
        rules.push(area(first, compare('lessThan', priority++, undefined, [0], ' stopIfTrue="1"'),
          rule('expression', priority++, 1, ['TRUE'])));
        rules.push(area(second, rule('expression', priority++, 0, [`${first}>0`])));
      }
    }
    zip.file('xl/worksheets/s4.xml', worksheet(rows, rules.join('')));
  }
  if (columnRules) {
    const columns = ['A', 'B', 'C', 'D', 'XFA', 'XFB', 'XFC', 'XFD'];
    const ranges = columns.map(column => `${column}1:${column}1048576`);
    const rules = [
      area('A1:D1048576 XFA1:XFD1048576', rule('expression', 1, 2, ['TRUE'])),
      area(`${ranges[1]} ${ranges[7]}`, rule('expression', 2, 5, ['ISEVEN(ROW())']))
    ];
    let priority = 3;
    for (const range of ranges) {
      rules.push(area(range, compare('lessThan', priority++, undefined, [0], ' stopIfTrue="1"'),
        compare('greaterThanOrEqual', priority++, 0, [60]), compare('greaterThan', priority++, 1, [0]),
        ...Array.from({ length: 32 }, (_, index) => compare('equal', priority++, 3, [100 + index]))));
    }
    const rows = [[1, -5], [2, 5], [3, 75], [1048575, -5], [1048576, 63]].map(([index, value]) =>
      row(index, ...columns.map(column => n(`${column}${index}`, value))));
    zip.file(`xl/worksheets/s${sheets.indexOf('Column Rules') + 1}.xml`, worksheet(rows, rules.join('')));
  }
  if (disjointRules) {
    const ranges = [];
    for (const [start, columns] of [[1, ['A', 'C', 'E', 'G', 'I', 'K', 'M', 'O', 'Q', 'S']],
      [1048477, ['XFA', 'XFB', 'XFD']]]) {
      for (let index = start; index < start + 100; index++) {
        for (const column of columns) ranges.push(column + index);
      }
    }
    const rows = [row(1, n('A1', 7), n('B1', 7), n('C1', 1)), row(2, n('A2', -5)),
      row(1048576, n('XFC1048576', 11), n('XFD1048576', 11))];
    const rules = area(ranges.join(' '), compare('lessThan', 1, undefined, [0], ' stopIfTrue="1"'),
      rule('expression', 2, 0, ['A1>2']), rule('expression', 3, 2, ['TRUE']));
    zip.file(`xl/worksheets/s${sheets.length}.xml`, worksheet(rows, rules));
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
