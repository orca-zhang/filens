import JSZip from 'jszip';

export async function buildPlaceholderAutofitFixture(
  base: Uint8Array,
  slideFit = '<a:normAutofit fontScale="62500" lnSpcReduction="20000"/>',
  masterFit = ''
): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  for (const [part, fit] of [
    ['ppt/slides/slide1.xml', slideFit],
    ['ppt/slideMasters/slideMaster1.xml', masterFit]
  ]) {
    if (!fit) continue;
    const xml = await zip.file(part)!.async('string');
    zip.file(part, xml.replace(/<p:sp>[\s\S]*?<\/p:sp>/g, (shape) =>
      shape.includes('<p:ph type="body" idx="2"/>')
        ? shape.replace(/<a:bodyPr([^>]*)\/>/, `<a:bodyPr$1>${fit}</a:bodyPr>`)
        : shape
    ));
  }
  return zip.generateAsync({ type: 'uint8array' });
}
