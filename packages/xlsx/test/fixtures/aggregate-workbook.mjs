import JSZip from 'jszip';

const row = (index, ...cells) => `<row r="${index}">${cells.join('')}</row>`;
const cell = (ref, value, type = 'n') => `<c r="${ref}" t="${type}"><v>${value}</v></c>`;
const formula = (ref, expression, cached) =>
  `<c r="${ref}"><f>${expression.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</f>${cached === undefined ? '' : `<v>${cached}</v>`}</c>`;
const sheet = (...rows) => `<worksheet><sheetFormatPr defaultColWidth="24"/><sheetData>${rows.join('')}</sheetData></worksheet>`;

export async function createForecastTimelineWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Summary" sheetId="1" r:id="s1"/><sheet name="History" sheetId="2" r:id="s2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/summary.xml"/><Relationship Id="s2" Target="worksheets/history.xml"/></Relationships>');
  zip.file('xl/worksheets/summary.xml', sheet(
    row(1, formula('A1', '_xlfn.FORECAST.ETS.SEASONALITY(History!B1:G1,History!B2:G2)'),
      formula('B1', '_xlfn.FORECAST.ETS.STAT(History!B1:G1,History!B2:G2,8)'),
      formula('C1', '_xlfn.FORECAST.ETS.SEASONALITY({1,2,3},{1,2})'),
      formula('D1', '_xlfn.FORECAST.ETS.SEASONALITY({1,2,3},{1,2,20})'),
      formula('E1', '_xlfn.FORECAST.ETS.SEASONALITY({1,2,3},{1,2,3},NA())'),
      formula('F1', '_xlfn.FORECAST.ETS.SEASONALITY({1,2,3},{1,2,3})', 997)),
    row(2, '<c r="A2"><f t="array" ref="A2:D2">_xlfn.FORECAST.ETS.SEASONALITY(History!B1:G1,History!B2:G2,{1,0,2,#REF!})</f></c>'),
    row(3, '<c r="A3"><f t="array" ref="A3:C3">_xlfn.FORECAST.ETS({14,15,#REF!},History!B1:G1,History!B2:G2)</f></c>',
      formula('D3', '_xlfn.FORECAST.ETS.CONFINT(14,History!B1:G1,History!B2:G2)'),
      formula('E3', '_xlfn.FORECAST.ETS.STAT(History!B1:G1,History!B2:G2,7)')),
    row(1048576, formula('XFC1048576', '_xlfn.FORECAST.ETS(18,History!B1:G1,History!B2:G2)'),
      formula('XFD1048576', '_xlfn.FORECAST.ETS.SEASONALITY(History!B1:G1,History!B2:G2)'))));
  zip.file('xl/worksheets/history.xml', sheet(
    row(1, ...[15, 15, 12, 9, 9, 12].map((value, index) => cell('BCDEFG'[index] + '1', value))),
    row(2, ...[8, 2, 6, 4, 10, 12].map((value, index) => cell('BCDEFG'[index] + '2', value)))));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createAggregateWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><sheets><sheet name="Summary" sheetId="1" r:id="s1"/>
    <sheet name="Ledger" sheetId="2" r:id="s2"/></sheets><definedNames>
    <definedName name="Revenue">Ledger!$A:$A</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships><Relationship Id="s1" Target="worksheets/summary.xml"/>
    <Relationship Id="s2" Target="worksheets/ledger.xml"/></Relationships>`);
  zip.file('xl/worksheets/summary.xml', sheet(
    row(1, formula('A1', '_xlfn.AGGREGATE(9,3,Revenue)'), formula('B1', '_xlfn.AGGREGATE(12,3,Revenue)'),
      formula('C1', '_xlfn.AGGREGATE(14,7,Revenue,2)'), formula('D1', '_xlfn.AGGREGATE(4,6,Revenue)'),
      formula('E1', '_xlfn.AGGREGATE(9,4,Revenue)'), formula('F1', '_xlfn.AGGREGATE(9,4,Missing!A1)', 997)),
    row(2, formula('B2', '_xlfn.AGGREGATE(2,6,Ledger!E:XFD+0)')),
    row(3, formula('A3', 'AND(TRUE,"0")'), formula('B3', 'OR(TRUE,"0",#REF!)'),
      formula('C3', 'AND({TRUE;FALSE},"0")')),
    row(4, formula('A4', '_xlfn.AGGREGATE(13,4,Ledger!E:E*0+77,Ledger!F:F*0+28)')),
    row(1048576, formula('XFC1048576', 'OR("0",Ledger!XFD:XFD)'),
      formula('XFD1048576', '_xlfn.AGGREGATE(14,6,Ledger!XFD:XFD+0,1)'))));
  zip.file('xl/worksheets/ledger.xml', sheet(
    row(1, cell('A1', 10)),
    '<row r="2" hidden="1">' + cell('A2', 40) + '</row>',
    row(3, cell('A3', '#DIV/0!', 'e')),
    row(4, formula('A4', '_xlfn.AGGREGATE(9,6,A1)')),
    row(5, formula('A5', 'SUBTOTAL(9,A1)')),
    row(1048576, formula('A1048576', '3+4'), cell('XFD1048576', 20))));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createFilteredAggregateWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Summary" sheetId="1" r:id="s1"/>'
    + '<sheet name="Ledger" sheetId="2" r:id="s2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/summary.xml"/>'
    + '<Relationship Id="s2" Target="worksheets/ledger.xml"/></Relationships>');
  zip.file('xl/worksheets/summary.xml', sheet(
    row(1, formula('A1', 'SUBTOTAL(9,Ledger!A:AZ)'), formula('B1', 'SUBTOTAL(109,Ledger!A:AZ)'),
      formula('C1', '_xlfn.AGGREGATE(9,5,Ledger!A:AZ)')),
    row(1048576, formula('XFD1048576', 'SUBTOTAL(109,Ledger!A:AZ)'))));
  const hidden = Array.from({ length: 8190 }, (_, index) => `<row r="${index + 3}" hidden="1"/>`).join('');
  zip.file('xl/worksheets/ledger.xml', '<worksheet><sheetFormatPr defaultColWidth="16"/><sheetData>'
    + row(1, cell('A1', 'Amount', 'str'))
    + row(2, '<c r="A2"><f t="array" ref="A2:AZ8193">_xlfn.SEQUENCE(8192,52)</f></c>')
    + hidden + '<row r="8194" hidden="1">' + cell('A8194', 5) + '</row>'
    + '</sheetData><autoFilter ref="A1:AZ8193"><filterColumn colId="0"><filters>'
    + '<filter val="1"/><filter val="425933"/></filters></filterColumn></autoFilter></worksheet>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createPowerSeriesWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><sheets><sheet name="Summary" sheetId="1" r:id="s1"/>
    <sheet name="Data" sheetId="2" r:id="s2"/></sheets><definedNames>
    <definedName name="Coefficients">Data!$B$1:$B$3</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships><Relationship Id="s1" Target="worksheets/summary.xml"/>
    <Relationship Id="s2" Target="worksheets/data.xml"/></Relationships>`);
  zip.file('xl/worksheets/summary.xml', sheet(
    row(1, formula('A1', 'ROUND(SERIESSUM(PI()/4,0,2,{1;-0.5;0.0416666666666667;-0.00138888888888889}),6)'),
      formula('B1', 'QUOTIENT(5,0)'), formula('C1', 'QUOTIENT(5,0)', 997)),
    row(2, '<c r="A2"><f t="shared" si="0" ref="A2:A3">QUOTIENT(Data!A2,2)</f></c>'),
    row(3, '<c r="A3"><f t="shared" si="0"/></c>'),
    row(1048576, '<c r="XFA1048576"><f t="array" ref="XFA1048576:XFC1048576">SERIESSUM({1,2,3},0,1,Coefficients)</f></c>',
      formula('XFD1048576', 'SERIESSUM(-1,0,1,Data!C:XFD)'))));
  zip.file('xl/worksheets/data.xml', sheet(row(1, cell('B1', 1), cell('C1', 4)),
    row(2, cell('A2', -5)), row(3, cell('A3', 9), cell('B3', 3)), row(1048576, cell('XFD1048576', 7))));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createStatisticalFormulaWorkbook(date1904 = false) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><workbookPr date1904="${date1904 ? 1 : 0}"/>
    <sheets><sheet name="Summary" sheetId="1" r:id="s1"/>
    <sheet name="Data" sheetId="2" r:id="s2"/></sheets><definedNames>
    <definedName name="Strength">Data!$A:$A</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships><Relationship Id="s1" Target="worksheets/summary.xml"/>
    <Relationship Id="s2" Target="worksheets/data.xml"/></Relationships>`);
  zip.file('xl/worksheets/summary.xml', sheet(
    row(1, formula('A1', 'ROUND(_xlfn.STDEV.S(Strength),8)'), formula('B1', 'ROUND(_xlfn.STDEV.P(Strength),8)'),
      formula('C1', 'ROUND(_xlfn.VAR.S(Strength),8)'), formula('D1', 'ROUND(_xlfn.VAR.P(Strength),8)'), formula('E1', 'MEDIAN(Strength)')),
    row(2, formula('A2', 'VARA(Data!B:B)'), formula('B2', 'VARPA(Data!B:B)'), formula('C2', 'MEDIAN(Data!B:B)'),
      formula('D2', '_xlfn.VAR.P(IF(ISNUMBER(Data!A:XFD),6,2))'), formula('E2', 'MEDIAN(Strength)', 997)),
    row(3, formula('A3', 'ROUND(AVEDEV(Strength),8)'), formula('B3', 'DEVSQ(Strength)'),
      formula('C3', 'ROUND(GEOMEAN(Strength),8)'), formula('D3', 'ROUND(HARMEAN(Strength),8)'),
      formula('E3', `DEVSQ(58,"${date1904 ? '1904-03-01' : '1900-02-29'}",62)`)),
    row(4, formula('A4', 'SUM(59,61,"1904-03-01")'),
      formula('B4', 'COUNT({1,"1904-03-01"},Data!C4,"1904-03-01")'),
      formula('C4', '_xlfn.FORECAST.LINEAR(Data!C4,{5;8;11},{1;2;3})'),
      formula('D4', 'SUM("1900-02-29")')),
    row(1048576,
      formula('XFB1048576', 'ROUND(AVEDEV(IF(ISNUMBER(Data!A:XFD),6,2))*ROWS(Data!A:A)*COLUMNS(Data!A:XFD),6)'),
      formula('XFC1048576', 'ROUND(DEVSQ(IF(ISNUMBER(Data!A:XFD),6,2)),6)'),
      formula('XFD1048576', 'ROUND(STDEV(Strength),8)+MEDIAN(IF(ISNUMBER(Data!A:XFD),6,2))'))));
  const strength = [1345, 1301, 1368, 1322, 1310, 1370, 1318, 1350, 1303, 1299];
  const mixed = [cell('B1', 3), cell('B2', 1, 'b'), cell('B3', '9', 'str'), cell('C4', '1904-03-01', 'str')];
  zip.file('xl/worksheets/data.xml', sheet(...strength.map((number, index) => row(index + 1, cell(`A${index + 1}`, number), mixed[index] ?? ''))));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createPercentileWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><sheets><sheet name="Summary" sheetId="1" r:id="s1"/>
    <sheet name="Data" sheetId="2" r:id="s2"/></sheets><definedNames>
    <definedName name="Readings">Data!$A:$A</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships><Relationship Id="s1" Target="worksheets/summary.xml"/>
    <Relationship Id="s2" Target="worksheets/data.xml"/></Relationships>`);
  zip.file('xl/worksheets/summary.xml', sheet(
    row(1, formula('A1', '_xlfn.PERCENTILE.INC(Readings,0.3)'), formula('B1', '_xlfn.PERCENTILE.EXC(Readings,0.3)'),
      formula('C1', 'QUARTILE(Readings,3)'), formula('D1', '_xlfn.QUARTILE.EXC(Readings,1)')),
    row(2, formula('A2', 'PERCENTILE(Readings,1)'), formula('B2', '_xlfn.QUARTILE.INC(Readings,2.8)'),
      formula('C2', '_xlfn.PERCENTILE.EXC(Readings,0.1)'), formula('D2', '_xlfn.QUARTILE.INC(Readings,3)', 997)),
    row(3, formula('A3', 'PERCENTILE(Readings,"1900-01-01")'), formula('B3', '_xlfn.QUARTILE.EXC({#REF!,1},#DIV/0!)'),
      '<c r="C3"><f t="array" ref="C3:E3">_xlfn.PERCENTILE.INC({1,#REF!,3},{#N/A,0.5,#DIV/0!})</f></c>'),
    row(4, '<c r="A4"><f t="array" ref="A4:D4">LARGE(Readings,{1,2.2,0.9,4.1})</f></c>'),
    row(1048576, '<c r="XFA1048576"><f t="array" ref="XFA1048576:XFD1048576">'
      + '_xlfn.PERCENTILE.INC(IF(ISNUMBER(Data!A:XFD),Data!A:XFD,2),{0,0.25,0.75,1})</f></c>')));
  zip.file('xl/worksheets/data.xml', sheet(row(1, cell('A1', 1)), row(2, cell('A2', 3)), row(3, cell('A3', 2)),
    row(4, cell('A4', '100', 'str')), row(5, cell('A5', 1, 'b')), row(1048576, cell('A1048576', 4))));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createFrequencyWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><sheets><sheet name="Histogram" sheetId="1" r:id="s1"/>
    <sheet name="Data" sheetId="2" r:id="s2"/></sheets><definedNames>
    <definedName name="Readings">Data!$A:$A</definedName><definedName name="Bounds">Data!$B:$B</definedName>
    <definedName name="EmptyBounds">Data!$C:$XFD</definedName>
    </definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships><Relationship Id="s1" Target="worksheets/histogram.xml"/>
    <Relationship Id="s2" Target="worksheets/data.xml"/></Relationships>`);
  zip.file('xl/worksheets/histogram.xml', sheet(
    row(1, '<c r="A1"><f t="array" ref="A1:A5">FREQUENCY(Readings,Bounds)</f></c>',
      formula('B1', 'SUM(A1:A5)'),
      '<c r="XFC1"><f t="array" ref="XFC1:XFC1048576">FREQUENCY(Readings,SEQUENCE(1048575,1,3,0))</f></c>'),
    row(2, formula('B2', 'INDEX(FREQUENCY(IF(ISNUMBER(Data!A:XFD),6,2),{2;6}),1)')),
    row(3, formula('B3', 'SUM(XFC:XFC)')),
    row(4, formula('B4', 'FREQUENCY(Missing!A1,{2})', 997)),
    row(1048575, '<c r="XFD1048575"><f t="array" ref="XFD1048575:XFD1048576">FREQUENCY(Readings,EmptyBounds)</f></c>')));
  zip.file('xl/worksheets/data.xml', sheet(
    row(1, cell('A1', 1), cell('B1', 5)),
    row(2, cell('A2', 3), cell('B2', 3)),
    row(3, cell('A3', 3), cell('B3', 3)),
    row(4, cell('A4', '3', 'str'), cell('B4', '2', 'str')),
    row(5, cell('A5', 1, 'b')),
    row(6, cell('B6', 1)),
    row(1048576, cell('A1048576', 9))));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createModeWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><sheets><sheet name="Summary" sheetId="1" r:id="s1"/>
    <sheet name="Data" sheetId="2" r:id="s2"/></sheets><definedNames>
    <definedName name="Readings">Data!$A:$A</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships><Relationship Id="s1" Target="worksheets/summary.xml"/>
    <Relationship Id="s2" Target="worksheets/data.xml"/></Relationships>`);
  const wholeSheetModes = '_xlfn.MODE.MULT(IF(ISNUMBER(Data!A:XFD),6,2),IF(ISNUMBER(Data!A:XFD),6,4))';
  zip.file('xl/worksheets/summary.xml', sheet(
    row(1, formula('A1', 'MODE(Readings)'), formula('B1', '_xlfn.MODE.SNGL(Readings)'),
      '<c r="C1"><f t="array" ref="C1:C3">_xlfn.MODE.MULT(Readings)</f></c>',
      formula('D1', 'SUM(C1:C2)'), formula('E1', 'MODE(Missing!A1)', 997)),
    row(2, formula('A2', 'MODE(Data!A:A,Data!B1048576)'), formula('B2', 'MODE(IF(ISNUMBER(Data!A:XFD),6,2))')),
    row(3, formula('A3', 'TEXTJOIN("|",FALSE,_xlfn.MODE.MULT(Data!D1:F3))')),
    row(1048575, `<c r="XFD1048575"><f t="array" ref="XFD1048575:XFD1048576">${wholeSheetModes}</f></c>`),
    row(1048576, formula('XFC1048576', 'SUM(XFD1048575:XFD1048576)'))));
  zip.file('xl/worksheets/data.xml', sheet(row(1, cell('A1', 9), cell('E1', 5)),
    row(2, cell('A2', 3), cell('D2', 8), cell('E2', 5)), row(3, cell('A3', 3), cell('D3', 8)),
    row(4, cell('A4', '3', 'str')), row(5, cell('A5', 1, 'b')),
    row(1048576, cell('A1048576', 9), cell('B1048576', '#REF!', 'e'))));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createRankingWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><sheets><sheet name="Summary" sheetId="1" r:id="s1"/>
    <sheet name="Data" sheetId="2" r:id="s2"/></sheets><definedNames>
    <definedName name="Scores">Data!$A:$A</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships><Relationship Id="s1" Target="worksheets/summary.xml"/>
    <Relationship Id="s2" Target="worksheets/data.xml"/></Relationships>`);
  zip.file('xl/worksheets/summary.xml', sheet(
    row(1, formula('A1', 'RANK(9,Scores)'), formula('B1', '_xlfn.RANK.AVG(9,Scores)'),
      formula('C1', '_xlfn.RANK.EQ(3,Scores,1)'), formula('D1', '_xlfn.PERCENTRANK.INC(Scores,7)')),
    row(2, formula('A2', 'PERCENTRANK(Scores,9)'), formula('B2', '_xlfn.PERCENTRANK.EXC(Scores,9)'),
      formula('C2', 'RANK(3,(Data!A1,Data!A3,Data!A1048576))'), formula('D2', 'RANK(7,Scores)'),
      formula('E2', 'RANK(9,Scores)', 997)),
    row(3, formula('A3', '_xlfn.PERCENTRANK.EXC(IF(ISNUMBER(Data!A:XFD),6,2),6,8)'),
      formula('B3', 'RANK("1900-01-09",Scores)'), formula('C3', '_xlfn.RANK.EQ(NA(),{1,#REF!,2})'),
      formula('D3', '_xlfn.PERCENTRANK.INC(Scores,"1900-01-05")')),
    row(1048576, '<c r="XFA1048576"><f t="array" ref="XFA1048576:XFD1048576">'
      + '_xlfn.RANK.AVG({2,4,6,6},IF(ISNUMBER(Data!A:XFD),6,2),1)</f></c>')));
  zip.file('xl/worksheets/data.xml', sheet(row(1, cell('A1', 9)), row(2, cell('A2', 9)), row(3, cell('A3', 5)),
    row(4, cell('A4', '20', 'str')), row(5, cell('A5', 1, 'b')), row(1048576, cell('A1048576', 3))));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function createLinearRegressionWorkbook() {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', `<workbook><sheets><sheet name="Forecast" sheetId="1" r:id="s1"/>
    <sheet name="Training" sheetId="2" r:id="s2"/><sheet name="Operands" sheetId="3" r:id="s3"/></sheets><definedNames>
    <definedName name="TrainingX">Training!$A:$A</definedName>
    <definedName name="TrainingY">Training!$XFD:$XFD</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships><Relationship Id="s1" Target="worksheets/forecast.xml"/>
    <Relationship Id="s2" Target="worksheets/training.xml"/><Relationship Id="s3" Target="worksheets/operands.xml"/></Relationships>`);
  zip.file('xl/styles.xml', '<styleSheet><dxfs><dxf><fill><patternFill patternType="solid">'
    + '<fgColor rgb="FFDCFCE7"/></patternFill></fill></dxf></dxfs></styleSheet>');
  zip.file('xl/worksheets/forecast.xml', sheet(
    row(1, formula('A1', 'SLOPE(TrainingY,TrainingX)'), formula('B1', 'INTERCEPT(TrainingY,TrainingX)'),
      formula('C1', '_xlfn.FORECAST.LINEAR(8,TrainingY,TrainingX)'), formula('D1', 'ROUND(RSQ(TrainingX,TrainingY),12)'),
      formula('E1', 'ROUND(COVAR(TrainingX,TrainingY),8)'), formula('F1', '_xlfn.COVARIANCE.S(TrainingX,TrainingY)')),
    row(2, formula('A2', 'FORECAST(8,Missing!A1,TrainingX)', 997),
      formula('B2', 'FORECAST(12,IF(ISNUMBER(Training!A:XFD),7,3),IF(ISNUMBER(Training!A:XFD),5,1))')),
    row(3, formula('A3', 'SUMX2MY2(TrainingX,TrainingY)'), formula('B3', 'SUMX2PY2(TrainingX,TrainingY)'),
      formula('C3', 'SUMXMY2(TrainingX,TrainingY)'), formula('D3', 'STEYX(TrainingY,TrainingX)'),
      formula('E3', 'ROUND(STEYX({2,5,3},{1,2,3}),8)')),
    row(4, formula('A4', '+Operands!B1'), formula('B4', '+Operands!B2'), formula('C4', 'PEARSON({#NULL!,#NUM!},{#REF!,4})')),
    row(1048576, formula('XEZ1048576', 'SLOPE(Operands!D:D,Operands!E:E)'),
      formula('XFA1048576', 'SUMXMY2(Training!A:XFD+3,Training!A:XFD+2)'),
      '<c r="XFB1048576"><f t="array" ref="XFB1048576:XFD1048576">'
      + '_xlfn.FORECAST.LINEAR({0,9,50},TrainingY,TrainingX)</f></c>')).replace('</worksheet>',
    '<conditionalFormatting sqref="XFD1048576"><cfRule type="expression" priority="1" dxfId="0">'
    + '<formula>XFD1048576=102</formula></cfRule></conditionalFormatting></worksheet>'));
  zip.file('xl/worksheets/training.xml', sheet(
    row(1, cell('A1', 1), cell('XFD1', 4)),
    row(2, cell('A2', 2), cell('XFD2', '99', 'str')),
    row(3, cell('A3', 0), cell('XFD3', 2)),
    row(100000, cell('XFD100000', 3)),
    row(1048576, cell('A1048576', 5), cell('XFD1048576', 12))));
  zip.file('xl/worksheets/operands.xml', sheet(row(1, cell('B1', '001', 'str'), cell('D1', '#NULL!', 'e')),
    row(2, cell('B2', 1, 'b')), row(1048576, cell('D1048576', '#NUM!', 'e'))));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
