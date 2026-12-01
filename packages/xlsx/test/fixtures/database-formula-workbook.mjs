import JSZip from 'jszip';

const escapeXml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const row = (index, ...cells) => `<row r="${index}">${cells.join('')}</row>`;
const cell = (ref, value, type = 'n') => `<c r="${ref}" t="${type}"><v>${escapeXml(value)}</v></c>`;
const formula = (ref, value) => `<c r="${ref}"><f>${escapeXml(value)}</f></c>`;
const sheet = rows => '<worksheet><sheetFormatPr defaultColWidth="16"/><sheetData>' + rows.join('') + '</sheetData></worksheet>';

export async function createDatabaseFormulaWorkbook() {
  const zip = new JSZip();
  const names = ['Summary', 'Data', 'Criteria'];
  zip.file('xl/workbook.xml', '<workbook><sheets>' + names.map((name, i) =>
    `<sheet name="${name}" sheetId="${i + 1}" r:id="s${i + 1}"/>`).join('') + '</sheets>'
    + '<definedNames><definedName name="Records">Data!$A:$C</definedName></definedNames></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + names.map((_, i) =>
    `<Relationship Id="s${i + 1}" Target="worksheets/s${i + 1}.xml"/>`).join('') + '</Relationships>');
  const filter = 'Criteria!A1:C3';
  const run = (name, field, criteria = filter) => `${name}(Records,${field},${criteria})`;
  zip.file('xl/worksheets/s1.xml', sheet([
    row(1, formula('A1', run('DSUM', '"Amount"')), formula('B1', run('DAVERAGE', 2)), formula('C1', run('DCOUNT', 2)),
      formula('D1', run('DCOUNTA', '"Note"')), formula('E1', run('DMAX', 2)), formula('F1', run('DMIN', 2))),
    row(2, formula('A2', run('DPRODUCT', 2)), formula('B2', `ROUND(${run('DSTDEV', 2)},6)`),
      formula('C2', `ROUND(${run('DSTDEVP', 2)},6)`), formula('D2', run('DVAR', 2)), formula('E2', run('DVARP', 2))),
    row(3, formula('A3', run('DGET', '"Note"', 'Criteria!A5:A6')), formula('B3', run('DGET', 2)),
      formula('C3', run('DCOUNT', '', 'Criteria!A5:A6')), formula('D3', run('DCOUNTA', '', 'Criteria!A1:C3')),
      formula('E3', 'DSUM(Data!A1:C6,"Amount",Criteria!E1:E2)'), formula('F3', 'DGET(Data!A1:C6,"Note",Criteria!G1:G2)')),
    row(4, formula('A4', run('DSUM', '"missing"')), formula('B4', run('DGET', 3, 'Criteria!A8:A9')),
      formula('C4', run('DCOUNT', 2, 'Criteria!A10:A11')), formula('D4', run('DSUM', 2, 'Criteria!A10:A11')),
      formula('E4', run('DCOUNTA', 2, 'Criteria!A10:A11')), formula('F4', run('DSUM', 2, 'Criteria!A1:A1'))),
    row(5, formula('A5', run('DCOUNT', '', 'Criteria!I1:I2')), formula('B5', run('DCOUNTA', '', 'Criteria!I1:I3')),
      formula('C5', run('DGET', 3, 'Criteria!J1:J2')), formula('D5', 'DCOUNT(Data!A1:C6,,Criteria!E1:E2)')),
    row(1048576, formula('XFD1048576', run('DGET', '"Amount"', 'Criteria!A5:A6')))
  ]));
  zip.file('xl/worksheets/s2.xml', sheet([
    row(1, cell('A1', 'Region', 'str'), cell('B1', 'Amount', 'str'), cell('C1', 'Note', 'str')),
    row(2, cell('A2', 'East coast', 'str'), cell('B2', 5), cell('C2', 'lower', 'str')),
    row(3, cell('A3', 'east lake', 'str'), cell('B3', 10), cell('C3', 'included', 'str')),
    row(4, cell('A4', 'East ridge', 'str'), cell('B4', 30), cell('C4', 'higher', 'str')),
    row(5, cell('A5', 'West', 'str'), cell('B5', 80)),
    row(6, cell('A6', 'East bay', 'str'), cell('B6', 15), cell('C6', '', 'str')),
    row(7, cell('A7', 'Final~', 'str'), cell('B7', 22), cell('C7', 'literal tilde', 'str')),
    row(1048575, cell('A1048575', 'Error', 'str'), cell('B1048575', '#N/A', 'e')),
    row(1048576, cell('A1048576', 'Final*', 'str'), cell('B1048576', 20), cell('C1048576', 'last shipment', 'str'))
  ]));
  zip.file('xl/worksheets/s3.xml', sheet([
    row(1, cell('A1', 'Region', 'str'), cell('B1', 'Amount', 'str'), cell('C1', 'Amount', 'str'),
      cell('E1', 'Computed', 'str'), cell('G1', 'Computed', 'str'), cell('I1', 'Region', 'str'), cell('J1', 'Region', 'str')),
    row(2, cell('A2', 'East', 'str'), cell('B2', '>=10', 'str'), cell('C2', '<20', 'str'),
      formula('E2', 'AND(Data!$B2>6,Data!$B2<$H$2)'), formula('G2', 'Amount=10'), cell('H2', 16),
      cell('I2', '=', 'str'), cell('J2', '=Final~~', 'str')),
    row(3, cell('A3', 'Final~*', 'str')),
    row(5, cell('A5', 'Region', 'str')),
    row(6, cell('A6', '=Final~*', 'str')),
    row(8, cell('A8', 'Region', 'str')),
    row(9, cell('A9', '=West', 'str')),
    row(10, cell('A10', 'Region', 'str')),
    row(11, cell('A11', '=Error', 'str'))
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
