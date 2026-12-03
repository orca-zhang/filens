import JSZip from 'jszip';

export async function buildDirectionalTableFixture(
  base: Uint8Array,
  rtl?: string,
  rowStyles = true
): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  const slidePath = 'ppt/slides/slide3.xml';
  const stylePath = 'ppt/tableStyles.xml';
  const slide = await zip.file(slidePath)!.async('text');
  const styles = await zip.file(stylePath)!.async('text');
  const fill = (color: string) => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;
  const part = (name: string, color: string) =>
    `<a:${name}><a:tcStyle><a:fill>${fill(color)}</a:fill></a:tcStyle></a:${name}>`;
  const edge = (name: string, color: string) =>
    `<a:${name}><a:ln w="19050">${fill(color)}</a:ln></a:${name}>`;
  const cell = (text: string, attributes = '', properties = '') => `<a:tc${attributes}>
    <a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></a:txBody>
    <a:tcPr>${properties}</a:tcPr></a:tc>`;
  const row = (...cells: string[]) => `<a:tr h="609600">${cells.join('')}</a:tr>`;
  const direction = rtl == null ? '' : ` rtl="${rtl}"`;
  const table = `<a:tbl>
    <a:tblPr${direction} firstRow="${Number(rowStyles)}" lastRow="${Number(rowStyles)}" firstCol="1" lastCol="1" bandCol="1">
      <a:tableStyleId>{11111111-1111-1111-1111-111111111111}</a:tableStyleId>
    </a:tblPr>
    <a:tblGrid>${[100, 160, 236, 320].map(width => `<a:gridCol w="${width * 9525}"/>`).join('')}</a:tblGrid>
    ${row(
      cell('Start (42)', '', `<a:lnR w="19050">${fill('BE123C')}</a:lnR>`),
      cell('Header 2'), cell('Header 3'), cell('End')
    )}
    ${row(cell('Vertical span', ' rowSpan="2"'), cell('Band 1'), cell('Band 2'), cell('Last'))}
    ${row(cell('', ' vMerge="true"'), cell('Footer 2'), cell('Horizontal span', ' gridSpan="2"'), cell('', ' hMerge="true"'))}
  </a:tbl>`;
  zip.file(slidePath, slide.replace(/<a:tbl>[\s\S]*?<\/a:tbl>/, table));
  zip.file(stylePath, styles.replace(/(<a:tblStyle\b[^>]*>)[\s\S]*?<\/a:tblStyle>/, `$1
    <a:wholeTbl><a:tcStyle><a:tcBdr>
      ${edge('left', '172554')}${edge('right', '7C2D12')}${edge('bottom', '365314')}
      ${edge('insideH', 'E2E8F0')}${edge('insideV', 'CBD5E1')}
    </a:tcBdr></a:tcStyle></a:wholeTbl>
    ${part('band1V', 'DCFCE7')}${part('band2V', 'DBEAFE')}
    ${part('lastCol', 'FFF0C2')}${part('firstCol', 'DECFFF')}
    ${part('lastRow', 'F1F5F9')}
    ${part('seCell', 'FCE7F3')}${part('swCell', 'CFFAFE')}
    ${part('firstRow', 'ECEFF4')}
    ${part('neCell', 'FED7AA')}${part('nwCell', 'FECACA')}
  </a:tblStyle>`));
  return zip.generateAsync({ type: 'uint8array' });
}
