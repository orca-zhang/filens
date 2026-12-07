import JSZip from 'jszip';
import { prefixXmlElements } from './worksheet-batches.mjs';

export async function createDataTableWorkbook({ streamed = false } = {}) {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Scenarios" sheetId="1" r:id="s1"/>'
    + '<sheet name="Model" sheetId="2" r:id="s2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="s1" Target="worksheets/s1.xml"/>'
    + '<Relationship Id="s2" Target="worksheets/s2.xml"/></Relationships>');
  zip.file('xl/worksheets/s2.xml', '<worksheet><sheetData><row r="1"><c r="A1">'
    + '<f>SUM(Scenarios!A1:B1)</f><v>2</v></c></row></sheetData></worksheet>');
  const row = (index, ...cells) => `<row r="${index}">${cells.join('')}</row>`;
  const number = (ref, value) => `<c r="${ref}"><v>${value}</v></c>`;
  const table = (ref, range, attributes) => `<c r="${ref}"><f t="dataTable" ref="${range}" ${attributes}/></c>`;
  const extra = streamed ? Array.from({ length: 14_000 }, (_, index) => row(index + 20, number(`A${index + 20}`, index))).join('') : '';
  const worksheet = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    + row(1, number('A1', 2), number('C1', 3))
    + row(2, '<c r="A2"><f>SUM(F5:G6)</f></c>')
    + row(3, '<c r="A3"><f>E4</f></c>')
    + row(4, '<c r="E4"><f>Model!A1+C1</f><v>5</v></c>', number('F4', 5), number('G4', 7),
      '<c r="XFD4"><f>E4</f><v>5</v></c>')
    + row(5, number('E5', 3), table('F5', 'F5:G6', 'dt2D="1" dtr="1" r1="A1" r2="B1"'), number('G5', 99),
      table('XFD5', 'XFD5:XFD1048576', 'r1="$A$1"'))
    + row(6, number('E6', 4))
    + row(8, '<c r="E8" t="str"><f>IF(A1&gt;0,"OK",NA())</f><v>OK</v></c>')
    + row(9, number('D9', -1), table('E9', 'E9:E10', 'r1="A1"')) + row(10, number('D10', 3))
    + row(12, number('D12', 1), table('E12', 'E12', 'del1="1"')) + extra
    + row(1048576, number('XFC1048576', 10))
    + '</sheetData></worksheet>';
  zip.file('xl/worksheets/s1.xml', streamed ? prefixXmlElements(worksheet) : worksheet);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
