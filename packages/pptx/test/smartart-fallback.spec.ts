import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { loadPptx, renderSlideToElement } from '../src';

async function buildSmartArtDeck(diagrams: Array<{ id: string; filename: string; dataXml: string }>): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  ${diagrams.map((d) => `<Override PartName="/ppt/diagrams/${d.filename}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml"/>`).join('\n  ')}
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
    'ppt/slides/_rels/slide1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${diagrams.map((d) => `<Relationship Id="${d.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="../diagrams/${d.filename}"/>`).join('\n  ')}
</Relationships>`
  );
  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      ${diagrams
        .map(
          (d, i) => `<p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="${i + 2}" name="SmartArt ${i + 1}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="457200" y="${457200 + i * 2000000}"/><a:ext cx="7620000" cy="1800000"/></p:xfrm>
        <a:graphic>
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram">
            <dgm:relIds r:dm="${d.id}"/>
          </a:graphicData>
        </a:graphic>
      </p:graphicFrame>`
        )
        .join('\n      ')}
    </p:spTree>
  </p:cSld>
</p:sld>`
  );

  for (const diagram of diagrams) {
    zip.file(`ppt/diagrams/${diagram.filename}`, diagram.dataXml);
  }

  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
}

describe('SmartArt data-model fallback layouts', () => {
  it('renders process, hierarchy and cycle SmartArt diagrams when drawing1.xml is absent', async () => {
    const processXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <dgm:ptLst>
    <dgm:pt modelId="doc" type="doc"><dgm:prSet loTypeId="urn:microsoft.com/office/officeart/2005/8/layout/process1"/></dgm:pt>
    <dgm:pt modelId="n1" type="node"><dgm:t><a:p><a:r><a:t>Ingest</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="n2" type="node"><dgm:t><a:p><a:r><a:t>Parse</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="n3" type="node"><dgm:t><a:p><a:r><a:t>Render</a:t></a:r></a:p></dgm:t></dgm:pt>
  </dgm:ptLst>
  <dgm:cxnLst>
    <dgm:cxn type="parOf" srcId="doc" destId="n1" srcOrd="0"/>
    <dgm:cxn type="parOf" srcId="doc" destId="n2" srcOrd="1"/>
    <dgm:cxn type="parOf" srcId="doc" destId="n3" srcOrd="2"/>
  </dgm:cxnLst>
</dgm:dataModel>`;

    const hierarchyXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <dgm:ptLst>
    <dgm:pt modelId="doc" type="doc"><dgm:prSet loTypeId="urn:microsoft.com/office/officeart/2005/8/layout/hierarchy1"/></dgm:pt>
    <dgm:pt modelId="root" type="node"><dgm:t><a:p><a:r><a:t>CEO</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="c1" type="node"><dgm:t><a:p><a:r><a:t>Eng</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="c2" type="node"><dgm:t><a:p><a:r><a:t>Design</a:t></a:r></a:p></dgm:t></dgm:pt>
  </dgm:ptLst>
  <dgm:cxnLst>
    <dgm:cxn type="parOf" srcId="doc" destId="root" srcOrd="0"/>
    <dgm:cxn type="parOf" srcId="root" destId="c1" srcOrd="0"/>
    <dgm:cxn type="parOf" srcId="root" destId="c2" srcOrd="1"/>
  </dgm:cxnLst>
</dgm:dataModel>`;

    const cycleXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <dgm:ptLst>
    <dgm:pt modelId="doc" type="doc"><dgm:prSet loTypeId="urn:microsoft.com/office/officeart/2005/8/layout/cycle1"/></dgm:pt>
    <dgm:pt modelId="s1" type="node"><dgm:t><a:p><a:r><a:t>Plan</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="s2" type="node"><dgm:t><a:p><a:r><a:t>Build</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="s3" type="node"><dgm:t><a:p><a:r><a:t>Verify</a:t></a:r></a:p></dgm:t></dgm:pt>
  </dgm:ptLst>
  <dgm:cxnLst>
    <dgm:cxn type="parOf" srcId="doc" destId="s1" srcOrd="0"/>
    <dgm:cxn type="parOf" srcId="doc" destId="s2" srcOrd="1"/>
    <dgm:cxn type="parOf" srcId="doc" destId="s3" srcOrd="2"/>
  </dgm:cxnLst>
</dgm:dataModel>`;

    const bytes = await buildSmartArtDeck([
      { id: 'rId1', filename: 'data1.xml', dataXml: processXml },
      { id: 'rId2', filename: 'data2.xml', dataXml: hierarchyXml },
      { id: 'rId3', filename: 'data3.xml', dataXml: cycleXml }
    ]);

    const presentation = await loadPptx(bytes);
    const slide = presentation.slides[0];
    expect(slide.items.some((item) => item.kind === 'unsupported')).toBe(false);

    const shapes = slide.items.filter((item) => item.kind === 'shape');
    expect(shapes.filter((s) => s.shapeType === 'rightArrow')).toHaveLength(2);
    expect(shapes.filter((s) => s.shapeType === 'ellipse')).toHaveLength(3);
    expect(shapes.filter((s) => s.shapeType === 'line')).toHaveLength(5);

    expect(slide.warnings.some((w) => w.includes('process data-model fallback layout'))).toBe(true);
    expect(slide.warnings.some((w) => w.includes('hierarchy data-model fallback layout'))).toBe(true);
    expect(slide.warnings.some((w) => w.includes('cycle data-model fallback layout'))).toBe(true);

    const rendered = renderSlideToElement(slide, presentation);
    const text = rendered.textContent ?? '';
    for (const label of ['Ingest', 'Parse', 'Render', 'CEO', 'Eng', 'Design', 'Plan', 'Build', 'Verify']) {
      expect(text).toContain(label);
    }
  });
});
