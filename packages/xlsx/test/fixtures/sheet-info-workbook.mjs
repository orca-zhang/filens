import JSZip from 'jszip';

const rates = "'Rates O''Brien'!";
const span = "'Rates O''Brien:Summary'!A1";
const relationship = (id, kind, target) =>
  `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="${target}"/>`;
const row = (index, ...cells) => `<row r="${index}">${cells.join('')}</row>`;
const formula = (ref, value, attributes = '', cache = '') => `<c r="${ref}"><f${attributes}>${value}</f>${cache}</c>`;
const worksheet = rows => `<worksheet><sheetData>${rows.join('')}</sheetData></worksheet>`;

export async function createSheetInfoWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><sheets><sheet name="Summary" sheetId="9" r:id="summary"/>
    <sheet name="Gap" sheetId="14"/><sheet name="Chart" sheetId="2" r:id="chart"/>
    <sheet name="Rates O&apos;Brien" sheetId="4" state="veryHidden" r:id="rates"/>
    </sheets><definedNames><definedName name="NamedSpan">${span}</definedName>
    <definedName name="LocalCell" localSheetId="3">$A$1</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + [
    relationship('rates', 'worksheet', 'worksheets/rates.xml'),
    relationship('summary', 'worksheet', 'worksheets/summary.xml'),
    relationship('chart', 'chartsheet', 'chartsheets/chart.xml')
  ].join('') + '</Relationships>');
  zip.file('xl/chartsheets/chart.xml', '<chartsheet/>');
  zip.file('xl/worksheets/rates.xml', worksheet([row(1,
    formula('A1', '1/0'), formula('B1', 'SHEET()'), formula('C1', 'SHEET(LocalCell)')
  )]));
  zip.file('xl/worksheets/summary.xml', worksheet([
    row(1, formula('A1', '_xlfn.SHEET()'), formula('B1', '_xlfn.SHEETS()'), formula('C1', 'SHEET("chart")'),
      formula('D1', 'SHEET("rates o\'brien")'), formula('E1', `SHEET(${rates}A1)`)),
    row(2, formula('A2', 'SHEETS(NamedSpan)'), formula('B2', `SHEET(${span})`),
      formula('C2', `SHEETS((A1,A2,${rates}A1))`), formula('D2', `SHEET(${rates}LocalCell)`),
      formula('E2', `SHEETS(${rates}A:A)`)),
    row(3, formula('A3', 'SHEET(MissingName)'), formula('B3', 'SHEETS(12)'), formula('C3', 'SHEET("missing")'),
      formula('D3', 'SHEETS(1/0)'), formula('E3', 'SHEET(Missing!A1)'), formula('F3', 'SHEETS(A1,A2)')),
    row(4, formula('A4', 'SHEET(A1)', ' t="shared" si="0" ref="A4:B4"'),
      '<c r="B4"><f t="shared" si="0"/></c>', formula('C4', 'SHEETS()', ' t="array" ref="C4:D4"'),
      '<c r="D4"/>', formula('E4', 'SHEET()', '', '<v>99</v>')),
    row(1048576, formula('XFD1048576', 'SHEET("Chart")*10+SHEETS(NamedSpan)'))
  ]));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
