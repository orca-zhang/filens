import JSZip from 'jszip';

export async function buildParagraphSpacingFixture(
  base: Uint8Array,
  slideSpacing?: boolean,
  masterSpacing?: boolean
): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  const slide = 'ppt/slides/slide1.xml';
  const master = 'ppt/slideMasters/slideMaster1.xml';
  const bodySpacing = (value?: boolean) => value == null ? '' : ` spcFirstLastPara="${+value}"`;
  const masterXml = await zip.file(master)!.async('string');
  zip.file(master, masterXml.replace(/<p:sp>[\s\S]*?<\/p:sp>/g, shape =>
    shape.includes('<p:ph type="body" idx="2"/>')
      ? shape.replace('<a:bodyPr ', `<a:bodyPr${bodySpacing(masterSpacing)} `)
        .replace('<a:buChar ', '<a:spcBef><a:spcPts val="1000"/></a:spcBef><a:spcAft><a:spcPts val="600"/></a:spcAft><a:buChar ')
      : shape
  ));
  const slideXml = await zip.file(slide)!.async('string');
  zip.file(slide, slideXml.replace(/<p:sp>[\s\S]*?<\/p:sp>/g, shape =>
    shape.includes('<p:ph type="body" idx="2"/>')
      ? shape.replace(/<p:txBody>[\s\S]*?<\/p:txBody>/, `<p:txBody>
          <a:bodyPr anchor="t"${bodySpacing(slideSpacing)}><a:normAutofit fontScale="62500"/></a:bodyPr>
          <a:p><a:r><a:t>First spacing paragraph</a:t></a:r></a:p>
          <a:p><a:pPr><a:spcAft><a:spcPct val="50000"/></a:spcAft></a:pPr>
            <a:r><a:t>Middle spacing paragraph </a:t></a:r>
            <a:r><a:rPr sz="2400"/><a:t>large</a:t></a:r>
          </a:p>
          <a:p><a:pPr><a:spcBef><a:spcPct val="0"/></a:spcBef></a:pPr>
            <a:r><a:t>Last spacing paragraph</a:t></a:r>
          </a:p>
        </p:txBody>`)
      : shape
  ));
  return zip.generateAsync({ type: 'uint8array' });
}
