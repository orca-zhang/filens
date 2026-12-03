import JSZip from 'jszip';

export async function rewriteTableStyle(
  base: Uint8Array,
  storage: 'id' | 'clear' | 'inline' | 'related' | 'embedded',
  options: { slide?: number; accent?: number; styleId?: string; definition?: string } = {}
): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  const slidePath = `ppt/slides/slide${options.slide ?? 1}.xml`;
  const stylesPath = 'ppt/tableStyles.xml';
  let slide = await zip.file(slidePath)!.async('text');
  let styles = await zip.file(stylesPath)!.async('text');
  if (options.styleId) {
    const original = slide.match(/<a:tableStyleId>([^<]+)<\/a:tableStyleId>/)![1];
    slide = slide.replace(original, options.styleId.toLowerCase());
    styles = styles.replaceAll(original, options.styleId);
  }
  if (options.definition) styles = styles.replace(/(<a:tblStyle\b[^>]*>)[\s\S]*?(<\/a:tblStyle>)/, `$1${options.definition}$2`);
  if (options.accent) styles = styles.replaceAll('val="accent1"', `val="accent${options.accent}"`);

  if (storage === 'inline' || storage === 'related') {
    // Give the authored definition a distinctive first-row fill to prove precedence.
    styles = styles.replace(/(<a:firstRow>[\s\S]*?<a:solidFill>)<a:schemeClr val="accent1"\/>/, '$1<a:srgbClr val="FF0088"/>');
  }
  if (storage === 'inline') {
    const definition = styles.match(/<a:tblStyle\b[\s\S]*?<\/a:tblStyle>/)![0].replaceAll('a:tblStyle', 'a:tableStyle');
    slide = slide.replace(/<a:tableStyleId>[^<]*<\/a:tableStyleId>/, definition);
  }
  if (storage === 'clear') {
    slide = slide.replace(/<a:tableStyleId>[^<]*<\/a:tableStyleId>/, '');
  }
  if (storage === 'id' || storage === 'inline') {
    styles = styles.replace(/<a:tblStyle\b[\s\S]*?<\/a:tblStyle>/g, '');
  }
  if (storage === 'related') {
    const relationships = 'ppt/_rels/presentation.xml.rels';
    const types = '[Content_Types].xml';
    zip.file(relationships, (await zip.file(relationships)!.async('text')).replace(
      'Target="tableStyles.xml"', 'Target="custom/slide-tables.xml"'
    ));
    zip.file(types, (await zip.file(types)!.async('text')).replace('/ppt/tableStyles.xml', '/ppt/custom/slide-tables.xml'));
    zip.remove(stylesPath);
    zip.file('ppt/custom/slide-tables.xml', styles);
  } else {
    zip.file(stylesPath, styles);
  }
  zip.file(slidePath, slide);
  return zip.generateAsync({ type: 'uint8array' });
}

// Light Style 2 from the Office-saved table-with-theme.pptx in Apache POI.
export function lightTableStyleDefinition(): string {
  const color = '<a:schemeClr val="accent1"/>';
  const ref = `<a:lnRef idx="1">${color}</a:lnRef>`;
  const topBottom = `<a:top>${ref}</a:top><a:bottom>${ref}</a:bottom>`;
  const leftRight = `<a:left>${ref}</a:left><a:right>${ref}</a:right>`;
  const borders = (items: string) => `<a:tcStyle><a:tcBdr>${items}</a:tcBdr></a:tcStyle>`;
  return `<a:wholeTbl><a:tcTxStyle><a:fontRef idx="minor"/><a:schemeClr val="tx1"/></a:tcTxStyle><a:tcStyle>
    <a:tcBdr>${leftRight}${topBottom}<a:insideH><a:ln><a:noFill/></a:ln></a:insideH>
    <a:insideV><a:ln><a:noFill/></a:ln></a:insideV></a:tcBdr><a:fill><a:noFill/></a:fill></a:tcStyle></a:wholeTbl>
    <a:band1H>${borders(topBottom)}</a:band1H><a:band1V>${borders(leftRight)}</a:band1V><a:band2V>${borders(leftRight)}</a:band2V>
    <a:firstCol><a:tcTxStyle b="on"/></a:firstCol><a:lastCol><a:tcTxStyle b="on"/></a:lastCol>
    <a:firstRow><a:tcTxStyle b="on"><a:fontRef idx="minor"/><a:schemeClr val="bg1"/></a:tcTxStyle>
    <a:tcStyle><a:fillRef idx="1">${color}</a:fillRef></a:tcStyle></a:firstRow>
    <a:lastRow><a:tcTxStyle b="on"/>${borders(`<a:top><a:ln w="50800" cmpd="dbl"><a:solidFill>${color}</a:solidFill></a:ln></a:top>`)}</a:lastRow>`;
}
