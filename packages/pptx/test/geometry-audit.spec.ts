import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { loadPptx } from '../src';
import { createPresetShapeNode } from '../src/render/preset-geometry';

const ECMA_376_PRESET_DEFINITION_SHAPES = [
  'lineInv', 'triangle', 'rtTriangle', 'diamond', 'parallelogram', 'trapezoid', 'nonIsoscelesTrapezoid',
  'pentagon', 'hexagon', 'heptagon', 'octagon', 'decagon', 'dodecagon',
  'star4', 'star5', 'star6', 'star7', 'star8', 'star10', 'star12', 'star16', 'star24', 'star32',
  'round1Rect', 'round2SameRect', 'round2DiagRect', 'snipRoundRect', 'snip1Rect', 'snip2SameRect', 'snip2DiagRect',
  'plaque', 'teardrop', 'homePlate', 'chevron', 'pieWedge', 'pie', 'blockArc', 'donut', 'noSmoking',
  'rightArrow', 'leftArrow', 'upArrow', 'downArrow', 'stripedRightArrow', 'notchedRightArrow', 'bentUpArrow',
  'leftRightArrow', 'upDownArrow', 'leftUpArrow', 'leftRightUpArrow', 'quadArrow',
  'leftArrowCallout', 'rightArrowCallout', 'upArrowCallout', 'downArrowCallout', 'leftRightArrowCallout',
  'upDownArrowCallout', 'quadArrowCallout', 'bentArrow', 'uturnArrow', 'circularArrow', 'leftCircularArrow',
  'leftRightCircularArrow', 'curvedRightArrow', 'curvedLeftArrow', 'curvedUpArrow', 'curvedDownArrow', 'swooshArrow',
  'cube', 'can', 'lightningBolt', 'heart', 'sun', 'moon', 'smileyFace', 'irregularSeal1', 'irregularSeal2',
  'foldedCorner', 'bevel', 'frame', 'halfFrame', 'corner', 'diagStripe', 'chord', 'arc',
  'leftBracket', 'rightBracket', 'leftBrace', 'rightBrace', 'bracketPair', 'bracePair',
  'bentConnector2', 'bentConnector3', 'bentConnector4', 'bentConnector5',
  'curvedConnector2', 'curvedConnector3', 'curvedConnector4', 'curvedConnector5',
  'callout1', 'callout2', 'callout3', 'accentCallout1', 'accentCallout2', 'accentCallout3',
  'borderCallout1', 'borderCallout2', 'borderCallout3', 'accentBorderCallout1', 'accentBorderCallout2',
  'accentBorderCallout3', 'wedgeRectCallout', 'wedgeRoundRectCallout', 'wedgeEllipseCallout', 'cloudCallout', 'cloud',
  'ribbon', 'ribbon2', 'ellipseRibbon', 'ellipseRibbon2', 'leftRightRibbon', 'verticalScroll', 'horizontalScroll',
  'wave', 'doubleWave', 'plus',
  'flowChartProcess', 'flowChartDecision', 'flowChartInputOutput', 'flowChartPredefinedProcess',
  'flowChartInternalStorage', 'flowChartDocument', 'flowChartMultidocument', 'flowChartTerminator',
  'flowChartPreparation', 'flowChartManualInput', 'flowChartManualOperation', 'flowChartConnector',
  'flowChartPunchedCard', 'flowChartPunchedTape', 'flowChartSummingJunction', 'flowChartOr', 'flowChartCollate',
  'flowChartSort', 'flowChartExtract', 'flowChartMerge', 'flowChartOfflineStorage', 'flowChartOnlineStorage',
  'flowChartMagneticTape', 'flowChartMagneticDisk', 'flowChartMagneticDrum', 'flowChartDisplay', 'flowChartDelay',
  'flowChartAlternateProcess', 'flowChartOffpageConnector',
  'actionButtonBlank', 'actionButtonHome', 'actionButtonHelp', 'actionButtonInformation', 'actionButtonForwardNext',
  'actionButtonBackPrevious', 'actionButtonEnd', 'actionButtonBeginning', 'actionButtonReturn', 'actionButtonDocument',
  'actionButtonSound', 'actionButtonMovie',
  'gear6', 'gear9', 'funnel', 'mathPlus', 'mathMinus', 'mathMultiply', 'mathDivide', 'mathEqual', 'mathNotEqual',
  'cornerTabs', 'squareTabs', 'plaqueTabs', 'chartX', 'chartStar', 'chartPlus'
] as const;

function renderPreset(shapeType: string, adjustments: Record<string, number> = {}, width = 200, height = 120) {
  return createPresetShapeNode(shapeType, {
    width,
    height,
    adjustments,
    fill: '#1e3a8a',
    stroke: '#0f172a',
    strokeWidth: 2,
    line: undefined,
    applyLineStyles() {},
    applyDashPattern() {}
  });
}

async function buildCustomGeometryDeck(guideXml: string): Promise<Uint8Array> {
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
        <p:nvSpPr><p:cNvPr id="2" name="Custom Diag Shape"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="457200" y="457200"/><a:ext cx="1828800" cy="914400"/></a:xfrm>
          <a:custGeom>
            <a:avLst/>
            <a:gdLst>
              ${guideXml}
            </a:gdLst>
            <a:ahLst/>
            <a:cxnLst/>
            <a:rect l="0" t="0" r="100" b="100"/>
            <a:pathLst>
              <a:path w="100" h="100">
                <a:moveTo><a:pt x="badOp" y="0"/></a:moveTo>
                <a:lnTo><a:pt x="100" y="0"/></a:lnTo>
                <a:moveTo><a:pt x="badArity" y="0"/></a:moveTo>
                <a:lnTo><a:pt x="100" y="0"/></a:lnTo>
                <a:moveTo><a:pt x="missingRef" y="0"/></a:moveTo>
                <a:lnTo><a:pt x="100" y="0"/></a:lnTo>
                <a:moveTo><a:pt x="cycA" y="0"/></a:moveTo>
                <a:lnTo><a:pt x="100" y="0"/></a:lnTo>
                <a:moveTo><a:pt x="0" y="0"/></a:moveTo>
                <a:lnTo><a:pt x="100" y="0"/></a:lnTo>
                <a:lnTo><a:pt x="100" y="100"/></a:lnTo>
                <a:close/>
              </a:path>
            </a:pathLst>
          </a:custGeom>
        </p:spPr>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`
  );
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
}

describe('ECMA-376 long-tail preset shapes & custom guide diagnostics', () => {
  it('renders all 182 non-primitive ECMA-376 preset shapes with finite SVG geometry', () => {
    for (const preset of ECMA_376_PRESET_DEFINITION_SHAPES) {
      const node = renderPreset(preset);
      expect(node, `preset ${preset} should render`).toBeDefined();
      const serialized = node!.outerHTML;
      expect(serialized, `preset ${preset} should not contain NaN`).not.toContain('NaN');
      expect(serialized, `preset ${preset} should not contain Infinity`).not.toContain('Infinity');
    }
  });

  it('keeps mathDivide circles strictly inside bounds across default and extreme adjustments', () => {
    for (const adjustments of [
      {},
      { adj1: 36745, adj2: 100000, adj3: 36745 },
      { adj1: 0, adj2: -50000, adj3: 0 },
      { adj1: 23520, adj2: 5880, adj3: 11760 }
    ]) {
      const node = renderPreset('mathDivide', adjustments, 200, 100);
      expect(node).not.toBeNull();
      const circles = Array.from(node!.querySelectorAll('circle'));
      expect(circles).toHaveLength(2);
      for (const circle of circles) {
        const cy = Number(circle.getAttribute('cy'));
        const r = Number(circle.getAttribute('r'));
        expect(Number.isFinite(cy) && Number.isFinite(r)).toBe(true);
        expect(cy - r).toBeGreaterThanOrEqual(-0.01);
        expect(cy + r).toBeLessThanOrEqual(100.01);
      }
    }
  });

  it('handles edge adjustments cleanly for cloud variants, math*, and star* presets', () => {
    const edgeCases: Array<[string, Record<string, number>]> = [
      ['cloud', {}],
      ['cloudCallout', { adj1: -150000, adj2: 150000 }],
      ['mathPlus', { adj1: 0 }],
      ['mathPlus', { adj1: 100000 }],
      ['mathMinus', { adj1: 100000 }],
      ['mathEqual', { adj1: 50000, adj2: 100000 }],
      ['mathMultiply', { adj1: 100000 }],
      ['mathNotEqual', { adj1: 50000, adj2: 10000000, adj3: 100000 }],
      ['star4', { adj: 0 }],
      ['star5', { adj: 100000 }],
      ['star8', { adj: -5000 }],
      ['star32', { adj: 50000 }]
    ];
    for (const [preset, adjustments] of edgeCases) {
      const node = renderPreset(preset, adjustments, 200, 120);
      expect(node, `${preset} should render`).not.toBeNull();
      expect(node!.outerHTML).not.toContain('NaN');
      expect(node!.outerHTML).not.toContain('Infinity');
    }
  });

  it('emits explicit fallback diagnostics for unsupported, circular, missing-token, and malformed custom guide formulas', async () => {
    const deck = await buildCustomGeometryDeck(`
      <a:gd name="badOp" fmla="foobar 10 20"/>
      <a:gd name="badArity" fmla="*/ 10 20"/>
      <a:gd name="missingRef" fmla="+- nope 10 0"/>
      <a:gd name="cycA" fmla="+- cycB 1 0"/>
      <a:gd name="cycB" fmla="+- cycA 1 0"/>
    `);
    const presentation = await loadPptx(deck);
    const warnings = presentation.warnings;

    expect(warnings.some((w) => w.includes('unknown opcode "foobar"') && w.includes('"badOp"'))).toBe(true);
    expect(warnings.some((w) => w.includes('expected 3 argument(s), got 2') && w.includes('"badArity"'))).toBe(true);
    expect(warnings.some((w) => w.includes('unresolved token "nope"') && w.includes('"missingRef"'))).toBe(true);
    expect(warnings.some((w) => w.includes('circular reference via "cycA"') || w.includes('circular reference via "cycB"'))).toBe(true);
  });
});
