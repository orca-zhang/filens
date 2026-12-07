import JSZip from 'jszip';

export async function buildTextColumnsFixture(base: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(base);
  const part = 'ppt/slides/slide1.xml';
  const xml = await zip.file(part)!.async('string');
  const shapes = [false, true].map((rtl, index) => {
    const label = rtl ? 'Right' : 'Left';
    const runs = Array.from({ length: 8 }, (_, line) =>
      `<a:r><a:rPr sz="1500"/><a:t>${label} ${line + 1}</a:t></a:r>`
    ).join('<a:br/>');
    return `<p:sp>
      <p:nvSpPr><p:cNvPr id="${40 + index}" name="${label} columns"/>
        <p:cNvSpPr${rtl ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="${(100 + index * 390) * 9525}" y="952500"/>
        <a:ext cx="2857500" cy="609600"/></a:xfrm>
        <a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/>
      </p:spPr>
      <p:txBody><a:bodyPr numCol="3" spcCol="95250" rtlCol="${+rtl}" vertOverflow="clip"
        lIns="95250" rIns="95250" tIns="95250" bIns="95250"/>
        <a:lstStyle/><a:p><a:pPr><a:lnSpc><a:spcPts val="1400"/></a:lnSpc></a:pPr>${runs}</a:p>
      </p:txBody>
    </p:sp>`;
  });
  zip.file(part, xml.replace(/<p:sp>[\s\S]*?<\/p:sp>/g, '').replace('</p:spTree>', shapes.join('') + '</p:spTree>'));
  return zip.generateAsync({ type: 'uint8array' });
}
