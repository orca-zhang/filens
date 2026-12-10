import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { loadPptx } from '../src';
import { playableSlideTransition, playSlideTransition } from '../src/render/slide-transition';

async function buildDeck({
  slideTimingXml = '',
  layoutTimingXml = '',
  layoutShapeXml = '',
  slideShapeXml = ''
}: {
  slideTimingXml?: string;
  layoutTimingXml?: string;
  layoutShapeXml?: string;
  slideShapeXml?: string;
}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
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
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`
  );
  zip.file(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`
  );
  zip.file(
    'ppt/slideMasters/slideMaster1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldMaster>`
  );
  zip.file(
    'ppt/slideLayouts/slideLayout1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      ${layoutShapeXml}
    </p:spTree>
  </p:cSld>
  ${layoutTimingXml}
</p:sldLayout>`
  );
  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      ${slideShapeXml}
    </p:spTree>
  </p:cSld>
  ${slideTimingXml}
</p:sld>`
  );
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
}

function shapeXml(id: string, name: string): string {
  return `<p:sp>
    <p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
    <p:spPr>
      <a:xfrm><a:off x="914400" y="914400"/><a:ext cx="1828800" cy="914400"/></a:xfrm>
      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    </p:spPr>
  </p:sp>`;
}

function motionTimingXml(spid: string, path: string, rAng: string): string {
  return `<p:timing>
    <p:tnLst>
      <p:par>
        <p:cTn id="1" dur="indefinite" nodeType="tmRoot">
          <p:childTnLst>
            <p:seq concurrent="1" nextAc="seek">
              <p:cTn id="2" dur="indefinite" nodeType="mainSeq">
                <p:childTnLst>
                  <p:par>
                    <p:cTn id="3" fill="hold">
                      <p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>
                      <p:childTnLst>
                        <p:par>
                          <p:cTn id="4" fill="hold">
                            <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                            <p:childTnLst>
                              <p:par>
                                <p:cTn id="5" presetID="42" presetClass="path" presetSubtype="0" fill="hold" nodeType="clickEffect">
                                  <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                                  <p:childTnLst>
                                    <p:animMotion origin="layout" path="${path}" rAng="${rAng}">
                                      <p:cBhvr>
                                        <p:cTn id="6" dur="1000" fill="hold"/>
                                        <p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>
                                      </p:cBhvr>
                                    </p:animMotion>
                                  </p:childTnLst>
                                </p:cTn>
                              </p:par>
                            </p:childTnLst>
                          </p:cTn>
                        </p:par>
                      </p:childTnLst>
                    </p:cTn>
                  </p:par>
                </p:childTnLst>
              </p:cTn>
            </p:seq>
          </p:childTnLst>
        </p:cTn>
      </p:par>
    </p:tnLst>
  </p:timing>`;
}

describe('PPTX motion-path relative angles, inherited timing, and extended transitions', () => {
  it('rotates motion-path line and cubic bezier commands by p:animMotion/@rAng', async () => {
    const deck = await buildDeck({
      slideShapeXml: shapeXml('5', 'Rotated Motion Shape'),
      slideTimingXml: motionTimingXml('5', 'M 0 0 L 0.5 0 E', '5400000')
    });
    const presentation = await loadPptx(deck);
    const step = presentation.slides[0]?.animations?.[0];
    expect(step).toBeDefined();
    const motion = step?.effects[0]?.motion;
    expect(motion?.commands).toHaveLength(2);
    expect(motion?.commands[0]).toMatchObject({ type: 'M', x: 0, y: 0 });
    const end = motion?.commands[1];
    expect(end?.type).toBe('L');
    if (end && end.type === 'L') {
      expect(end.x).toBeCloseTo(0, 5);
      expect(end.y).toBeCloseTo(0.5, 5);
    }

    const cubicDeck = await buildDeck({
      slideShapeXml: shapeXml('5', 'Cubic Rotated'),
      slideTimingXml: motionTimingXml('5', 'M 0 0 C 0.1 0.2 0.3 0.2 0.4 0 E', '10800000')
    });
    const cubicPresentation = await loadPptx(cubicDeck);
    const cubicCmd = cubicPresentation.slides[0]?.animations?.[0]?.effects[0]?.motion?.commands[1];
    expect(cubicCmd?.type).toBe('C');
    if (cubicCmd && cubicCmd.type === 'C') {
      expect(cubicCmd.x1).toBeCloseTo(-0.1, 5);
      expect(cubicCmd.y1).toBeCloseTo(-0.2, 5);
      expect(cubicCmd.x2).toBeCloseTo(-0.3, 5);
      expect(cubicCmd.y2).toBeCloseTo(-0.2, 5);
      expect(cubicCmd.x).toBeCloseTo(-0.4, 5);
      expect(cubicCmd.y).toBeCloseTo(0, 5);
    }
  });

  it('inherits p:timing animation steps from slideLayout when the slide defines no timing of its own', async () => {
    const deck = await buildDeck({
      layoutShapeXml: shapeXml('10', 'Layout Banner'),
      layoutTimingXml: motionTimingXml('10', 'M 0 0 L 0.25 0 E', '0')
    });
    const presentation = await loadPptx(deck);
    const animations = presentation.slides[0]?.animations;
    expect(animations).toHaveLength(1);
    expect(animations?.[0]?.effects[0]).toMatchObject({
      targetId: '10',
      effect: 'motion'
    });
    expect(animations?.[0]?.effects[0]?.itemIndexes.length).toBeGreaterThan(0);
  });

  it.each(['zoom', 'circle', 'diamond', 'plus', 'newsflash', 'dissolve'] as const)(
    'supports playable %s slide transition with clean animation lifecycle',
    (effect) => {
      expect(playableSlideTransition({ effect })).toEqual({ effect });

      const stage = document.createElement('div');
      stage.style.width = '960px';
      stage.style.height = '540px';
      const incoming = document.createElement('div');
      const outgoing = document.createElement('div');
      stage.appendChild(incoming);
      document.body.appendChild(stage);

      let finishHandler: (() => void) | undefined;
      const cancel = vi.fn();
      const mockAnimate = vi.fn(() => ({
        cancel,
        addEventListener: (_type: string, fn: () => void) => { finishHandler = fn; },
        removeEventListener: vi.fn()
      })) as unknown as HTMLElement['animate'];
      incoming.animate = mockAnimate;
      outgoing.animate = mockAnimate;
      HTMLElement.prototype.animate = mockAnimate;

      const onFinish = vi.fn();
      try {
        playSlideTransition(stage, incoming, outgoing, { effect, durationMs: 400 }, onFinish);
        expect(mockAnimate).toHaveBeenCalled();
        expect(stage.querySelector('.pptxv-slide-transition')).not.toBeNull();
        finishHandler?.();
        expect(onFinish).toHaveBeenCalledTimes(1);
        expect(stage.querySelector('.pptxv-slide-transition')).toBeNull();
      } finally {
        stage.remove();
      }
    }
  );
});
