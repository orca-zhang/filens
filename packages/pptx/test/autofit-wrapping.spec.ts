import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { loadPptx, renderSlideToElement } from '../src';

async function buildAutofitDeck(bodyPrAttrs: string, normAutofitAttrs: string, paragraphsXml: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  );
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
  <p:sldSz cx="9144000" cy="6858000"/>
</p:presentation>`
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
</Relationships>`
  );
  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Autofit Text Box"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="457200" y="457200"/><a:ext cx="6858000" cy="3657600"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
        <p:txBody>
          <a:bodyPr ${bodyPrAttrs}>
            ${normAutofitAttrs ? `<a:normAutofit ${normAutofitAttrs}/>` : ''}
          </a:bodyPr>
          <a:lstStyle/>
          ${paragraphsXml}
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`
  );
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
}

describe('PPTX autofit scaling and mixed Latin/CJK wrapping (Track A > P2)', () => {
  it('scales mixed Latin/CJK run fontSize, letterSpacing, and paragraph spacing under explicit normAutofit', async () => {
    const deck = await buildAutofitDeck(
      'wrap="square"',
      'fontScale="75000" lnSpcReduction="20000"',
      `<a:p>
        <a:pPr marL="228600" indent="-114300">
          <a:lnSpc><a:spcPct val="120000"/></a:lnSpc>
          <a:spcAft><a:spcPts val="800"/></a:spcAft>
          <a:buChar char="•"/>
        </a:pPr>
        <a:r>
          <a:rPr lang="en-US" sz="2000" spc="200">
            <a:latin typeface="Calibri"/>
            <a:ea typeface="Microsoft YaHei"/>
          </a:rPr>
          <a:t>Quarterly Report </a:t>
        </a:r>
        <a:r>
          <a:rPr lang="zh-CN" sz="2000" spc="100">
            <a:latin typeface="Calibri"/>
            <a:ea typeface="Microsoft YaHei"/>
          </a:rPr>
          <a:t>季度财务与业务增长总结</a:t>
        </a:r>
      </a:p>
      <a:p>
        <a:pPr>
          <a:spcBef><a:spcPct val="50000"/></a:spcBef>
        </a:pPr>
        <a:r><a:rPr sz="2000"/><a:t>Second paragraph</a:t></a:r>
      </a:p>`
    );

    const presentation = await loadPptx(deck);
    const item = presentation.slides[0].items[0];
    expect(item.kind === 'text' || item.kind === 'shape').toBe(true);
    if (item.kind !== 'text' && item.kind !== 'shape') return;

    const para1 = item.textFrame!.paragraphs[0];
    const para2 = item.textFrame!.paragraphs[1];
    // 20pt * 96/72 = 26.667px; * 0.75 = 20px
    expect(para1.runs[0].fontSize).toBeCloseTo(20, 1);
    expect(para1.runs[1].fontSize).toBeCloseTo(20, 1);
    // letterSpacing scaled by 0.75: 2pt (2.667px) -> 2px
    expect(para1.runs[0].letterSpacing).toBeCloseTo(2, 1);
    // Fixed point spacing (spcPts 8pt = 10.667px) stays fixed; relative spcPct (50% of fitted 20px) scales to 10px
    expect(para1.spaceAfter).toBeCloseTo(10.667, 1);
    expect(para2.spaceBefore).toBeCloseTo(10, 1);
    // lineHeight 1.2 - 0.2 = 1.0
    expect(para1.lineHeight).toBeCloseTo(1.0, 2);

    const rendered = renderSlideToElement(presentation.slides[0], presentation);
    expect(rendered.textContent).toContain('Quarterly Report');
    expect(rendered.textContent).toContain('季度财务与业务增长总结');
  });

  it('applies multi-column flow styling for 3-column text frames', async () => {
    const deck = await buildAutofitDeck(
      'wrap="square" numCol="3" spcCol="228600"',
      '',
      `<a:p><a:r><a:rPr sz="1400"/><a:t>Column one text content with mixed 中文排版换行测试</a:t></a:r></a:p>
       <a:p><a:r><a:rPr sz="1400"/><a:t>Column two continuation paragraph</a:t></a:r></a:p>`
    );

    const presentation = await loadPptx(deck);
    const rendered = renderSlideToElement(presentation.slides[0], presentation);
    const colEl = rendered.querySelector<HTMLElement>('.pptxv-text-columns');
    expect(colEl).not.toBeNull();
    expect(colEl?.style.columnCount).toBe('3');
    expect(parseFloat(colEl?.style.columnGap ?? '0')).toBeGreaterThan(0);
  });
});
