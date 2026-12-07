import JSZip from 'jszip';
import { prefixXmlElements } from './worksheet-batches.mjs';

const red = 'iVBORw0KGgoAAAANSUhEUgAAAB8AAAATCAIAAADnDkEVAAAALElEQVR4nGO8oBLKQDPARDujGUZNxw1Gwx0XGA0ZXGA0ZHCB0ZDBBYZyyAAAgUIBbw6eFAUAAAAASUVORK5CYII=';
const blue = 'iVBORw0KGgoAAAANSUhEUgAAAB8AAAATCAIAAADnDkEVAAAALElEQVR4nGPkaXvOQDPARDujGUZNxw1Gwx0XGA0ZXGA0ZHCB0ZDBBYZyyAAAznsBn0MyZ3MAAAAASUVORK5CYII=';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export async function createCellImageWorkbook({ ranged = false, large = false, prefixed = false } = {}) {
  const zip = new JSZip();
  const cell = (ref, index) => `<c r="${ref}" vm="${index}" t="e"><v>#VALUE!</v></c>`;
  const row = (index, content, tall = false) =>
    `<row r="${index}"${tall ? ' ht="58" customHeight="1"' : ''}>${content}</row>`;
  const filler = large ? Array.from({ length: 12_000 }, (_, index) =>
    row(index + 3, `<c r="A${index + 3}"><v>${index}</v></c>`)).join('') : '';
  const worksheet = '<worksheet><sheetFormatPr defaultRowHeight="15" defaultColWidth="14"/><sheetData>'
    + row(2, cell('B2', 1) + cell('C2', 2) + cell('D2', 3), true) + filler
    + row(1048576, cell('XFD1048576', 4), true) + '</sheetData></worksheet>';
  const part = (id, type, target) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`;
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Pictures" sheetId="1" r:id="sheet"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' + part('sheet', office + '/worksheet', 'worksheets/pictures.xml')
    + part('meta', office + '/sheetMetadata', 'metadata.xml')
    + part('structure', 'http://schemas.microsoft.com/office/2017/06/relationships/rdRichValueStructure', 'richData/struct.xml')
    + part('values', 'http://schemas.microsoft.com/office/2017/06/relationships/rdRichValue', 'richData/values.xml')
    + part('image', 'http://schemas.microsoft.com/office/2022/10/relationships/richValueRel', 'richData/relations.xml') + '</Relationships>');
  zip.file('xl/worksheets/pictures.xml', prefixed ? prefixXmlElements(worksheet) : worksheet);
  const metadata = '<metadata xmlns:d="http://schemas.microsoft.com/office/spreadsheetml/2017/richdata">'
    + '<metadataTypes><metadataType name="XLRICHVALUE"/></metadataTypes><futureMetadata name="XLRICHVALUE">'
    + [3, 2, 1, 0].map(index => `<bk><extLst><ext><d:rvb i="${index}"/></ext></extLst></bk>`).join('')
    + '</futureMetadata><valueMetadata>'
    + [3, 2, 1, 0].map(index => `<bk><rc t="1" v="${index}"/></bk>`).join('') + '</valueMetadata></metadata>';
  zip.file('xl/metadata.xml', metadata);
  zip.file('xl/richData/struct.xml', '<rvStructures><s t="_localImage"><k n="Text" t="s"/><k n="CalcOrigin" t="i"/>'
    + '<k n="_rvRel:LocalImageIdentifier" t="i"/></s></rvStructures>');
  zip.file('xl/richData/values.xml', '<rvData><rv s="0"><v>Red &amp; warm</v><v>5</v><v>1</v></rv>'
    + '<rv s="0"><v>Decorative duplicate</v><v>6</v><v>1</v></rv>'
    + '<rv s="0"><v>Unavailable</v><v>5</v><v>2</v></rv>'
    + '<rv s="0"><v>Far blue</v><v>5</v><v>0</v></rv></rvData>');
  zip.file('xl/richData/relations.xml', `<richValueRels xmlns="http://schemas.microsoft.com/office/spreadsheetml/2022/richvaluerel"
    xmlns:x="${office}"><rel x:id="far"/><rel x:id="near"/><rel x:id="external"/></richValueRels>`);
  zip.file('xl/richData/_rels/relations.xml.rels', '<Relationships>' + part('near', office + '/image', '../media/red.png')
    + part('far', office + '/image', '/xl/media/blue.png')
    + `<Relationship Id="external" Type="${office}/image" Target="https://example.test/image.png" TargetMode="External"/>`
    + '</Relationships>');
  zip.file('xl/media/red.png', red, { base64: true });
  if (ranged) {
    const image = new Uint8Array(2 * 1024 * 1024 + 1);
    image.set(Buffer.from(blue, 'base64'));
    zip.file('xl/media/blue.png', image, { compression: 'STORE' });
    zip.file('padding.bin', new Uint8Array(128 * 1024), { compression: 'STORE' });
  } else zip.file('xl/media/blue.png', blue, { base64: true });
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
