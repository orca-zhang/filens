import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { loadPptx, renderSlideToElement } from '../src';

async function buildChartExDeck(charts: Array<{ id: string; filename: string; xml: string }>): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  ${charts.map((c) => `<Override PartName="/ppt/charts/${c.filename}" ContentType="application/vnd.ms-office.chartex+xml"/>`).join('\n  ')}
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
  ${charts.map((c) => `<Relationship Id="${c.id}" Type="http://schemas.microsoft.com/office/2014/relationships/chartEx" Target="../charts/${c.filename}"/>`).join('\n  ')}
</Relationships>`
  );
  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      ${charts
        .map(
          (c, i) => `<p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="${i + 2}" name="ChartEx ${i + 1}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="${457200 + i * 2743200}" y="914400"/><a:ext cx="2500000" cy="2200000"/></p:xfrm>
        <a:graphic>
          <a:graphicData uri="http://schemas.microsoft.com/office/drawing/2014/chartex">
            <cx:chart r:id="${c.id}"/>
          </a:graphicData>
        </a:graphic>
      </p:graphicFrame>`
        )
        .join('\n      ')}
    </p:spTree>
  </p:cSld>
</p:sld>`
  );

  for (const chart of charts) {
    zip.file(`ppt/charts/${chart.filename}`, chart.xml);
  }

  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
}

describe('Office 2016+ chartEx (cx:chartSpace) charts', () => {
  it('parses and renders waterfall, funnel, and boxWhisker chartEx slides end-to-end', async () => {
    const waterfallXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <cx:chartData>
    <cx:data id="0">
      <cx:strDim type="cat"><cx:lvl ptCount="4"><cx:pt idx="0">Start</cx:pt><cx:pt idx="1">Sales</cx:pt><cx:pt idx="2">Costs</cx:pt><cx:pt idx="3">Total</cx:pt></cx:lvl></cx:strDim>
      <cx:numDim type="val"><cx:lvl ptCount="4" formatCode="$#,##0"><cx:pt idx="0">100</cx:pt><cx:pt idx="1">60</cx:pt><cx:pt idx="2">-35</cx:pt><cx:pt idx="3">125</cx:pt></cx:lvl></cx:numDim>
    </cx:data>
  </cx:chartData>
  <cx:chart>
    <cx:title><cx:tx><cx:txData><cx:v>Cash Bridge</cx:v></cx:txData></cx:tx></cx:title>
    <cx:plotArea>
      <cx:plotAreaRegion>
        <cx:series layoutId="waterfall">
          <cx:tx><cx:txData><cx:v>Cash</cx:v></cx:txData></cx:tx>
          <cx:dataId val="0"/>
          <cx:layoutPr>
            <cx:subtotals><cx:idx val="3"/></cx:subtotals>
            <cx:visibility connectorLines="1"/>
          </cx:layoutPr>
        </cx:series>
      </cx:plotAreaRegion>
    </cx:plotArea>
    <cx:legend pos="t"/>
  </cx:chart>
</cx:chartSpace>`;

    const funnelXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex">
  <cx:chartData>
    <cx:data id="0">
      <cx:strDim type="cat"><cx:lvl ptCount="3"><cx:pt idx="0">Visits</cx:pt><cx:pt idx="1">Trials</cx:pt><cx:pt idx="2">Paid</cx:pt></cx:lvl></cx:strDim>
      <cx:numDim type="val"><cx:lvl ptCount="3"><cx:pt idx="0">1000</cx:pt><cx:pt idx="1">400</cx:pt><cx:pt idx="2">120</cx:pt></cx:lvl></cx:numDim>
    </cx:data>
  </cx:chartData>
  <cx:chart>
    <cx:title><cx:tx><cx:txData><cx:v>Conversion Funnel</cx:v></cx:txData></cx:tx></cx:title>
    <cx:plotArea>
      <cx:plotAreaRegion>
        <cx:series layoutId="funnel">
          <cx:tx><cx:txData><cx:v>Users</cx:v></cx:txData></cx:tx>
          <cx:dataId val="0"/>
        </cx:series>
      </cx:plotAreaRegion>
    </cx:plotArea>
  </cx:chart>
</cx:chartSpace>`;

    const boxWhiskerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex">
  <cx:chartData>
    <cx:data id="0">
      <cx:strDim type="cat"><cx:lvl ptCount="10">
        <cx:pt idx="0">A</cx:pt><cx:pt idx="1">A</cx:pt><cx:pt idx="2">A</cx:pt><cx:pt idx="3">A</cx:pt><cx:pt idx="4">A</cx:pt>
        <cx:pt idx="5">B</cx:pt><cx:pt idx="6">B</cx:pt><cx:pt idx="7">B</cx:pt><cx:pt idx="8">B</cx:pt><cx:pt idx="9">B</cx:pt>
      </cx:lvl></cx:strDim>
      <cx:numDim type="val"><cx:lvl ptCount="10">
        <cx:pt idx="0">10</cx:pt><cx:pt idx="1">12</cx:pt><cx:pt idx="2">14</cx:pt><cx:pt idx="3">16</cx:pt><cx:pt idx="4">40</cx:pt>
        <cx:pt idx="5">20</cx:pt><cx:pt idx="6">22</cx:pt><cx:pt idx="7">25</cx:pt><cx:pt idx="8">28</cx:pt><cx:pt idx="9">30</cx:pt>
      </cx:lvl></cx:numDim>
    </cx:data>
  </cx:chartData>
  <cx:chart>
    <cx:title><cx:tx><cx:txData><cx:v>Latency Distribution</cx:v></cx:txData></cx:tx></cx:title>
    <cx:plotArea>
      <cx:plotAreaRegion>
        <cx:series layoutId="boxWhisker">
          <cx:tx><cx:txData><cx:v>Samples</cx:v></cx:txData></cx:tx>
          <cx:dataId val="0"/>
          <cx:layoutPr><cx:visibility meanMarker="1" outliers="1"/></cx:layoutPr>
        </cx:series>
      </cx:plotAreaRegion>
    </cx:plotArea>
  </cx:chart>
</cx:chartSpace>`;

    const bytes = await buildChartExDeck([
      { id: 'rId1', filename: 'chartEx1.xml', xml: waterfallXml },
      { id: 'rId2', filename: 'chartEx2.xml', xml: funnelXml },
      { id: 'rId3', filename: 'chartEx3.xml', xml: boxWhiskerXml }
    ]);

    const presentation = await loadPptx(bytes);
    const slide = presentation.slides[0];
    const charts = slide.items.filter((item) => item.kind === 'chart');
    expect(charts).toHaveLength(3);

    expect(charts[0]).toMatchObject({
      chartType: 'waterfall',
      title: 'Cash Bridge',
      categories: ['Start', 'Sales', 'Costs', 'Total'],
      waterfall: { subtotalIndices: [3], showConnectorLines: true }
    });
    expect(charts[1]).toMatchObject({
      chartType: 'funnel',
      title: 'Conversion Funnel',
      categories: ['Visits', 'Trials', 'Paid']
    });
    expect(charts[2]).toMatchObject({
      chartType: 'boxWhisker',
      title: 'Latency Distribution',
      categories: ['A', 'B']
    });
    expect(charts[2].series[0]?.boxStats?.[0]?.outliers).toEqual([40]);
    expect(charts[2].series[0]?.boxStats?.[1]?.median).toBe(25);

    const rendered = renderSlideToElement(slide, presentation);
    const waterfallGroup = rendered.querySelector('.pptxv-chart-waterfall');
    expect(waterfallGroup?.querySelectorAll('rect')).toHaveLength(4);
    expect(waterfallGroup?.querySelector('rect[data-waterfall-kind="decrease"]')).toBeTruthy();
    expect(waterfallGroup?.querySelector('rect[data-waterfall-kind="total"]')).toBeTruthy();
    expect(waterfallGroup?.querySelectorAll('line[stroke-dasharray="3 2"]')).toHaveLength(3);

    const funnelGroup = rendered.querySelector('.pptxv-chart-funnel');
    const funnelWidths = Array.from(funnelGroup?.querySelectorAll('rect') ?? []).map((r) => Number(r.getAttribute('width')));
    expect(funnelWidths).toHaveLength(3);
    expect(funnelWidths[0]).toBeGreaterThan(funnelWidths[1]);
    expect(funnelWidths[1]).toBeGreaterThan(funnelWidths[2]);

    const boxGroup = rendered.querySelector('.pptxv-chart-box-whisker');
    expect(boxGroup?.querySelectorAll('rect')).toHaveLength(2);
    expect(boxGroup?.querySelectorAll('path')).toHaveLength(2);
    expect(boxGroup?.querySelectorAll('circle')).toHaveLength(1);
  });

  it('parses and renders hierarchical treemap and sunburst chartEx slides', async () => {
    const hierarchyData = `
  <cx:chartData>
    <cx:data id="0">
      <cx:strDim type="cat">
        <cx:lvl ptCount="4"><cx:pt idx="0">Alpha</cx:pt><cx:pt idx="1">Beta</cx:pt><cx:pt idx="2">Gamma</cx:pt><cx:pt idx="3">Delta</cx:pt></cx:lvl>
        <cx:lvl ptCount="4"><cx:pt idx="0">North</cx:pt><cx:pt idx="2">South</cx:pt></cx:lvl>
      </cx:strDim>
      <cx:numDim type="val"><cx:lvl ptCount="4"><cx:pt idx="0">40</cx:pt><cx:pt idx="1">20</cx:pt><cx:pt idx="2">30</cx:pt><cx:pt idx="3">10</cx:pt></cx:lvl></cx:numDim>
    </cx:data>
  </cx:chartData>`;

    const treemapXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex">${hierarchyData}
  <cx:chart>
    <cx:title><cx:tx><cx:txData><cx:v>Revenue Treemap</cx:v></cx:txData></cx:tx></cx:title>
    <cx:plotArea><cx:plotAreaRegion><cx:series layoutId="treemap"><cx:dataId val="0"/></cx:series></cx:plotAreaRegion></cx:plotArea>
  </cx:chart>
</cx:chartSpace>`;

    const sunburstXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex">${hierarchyData}
  <cx:chart>
    <cx:title><cx:tx><cx:txData><cx:v>Revenue Sunburst</cx:v></cx:txData></cx:tx></cx:title>
    <cx:plotArea><cx:plotAreaRegion><cx:series layoutId="sunburst"><cx:dataId val="0"/></cx:series></cx:plotAreaRegion></cx:plotArea>
  </cx:chart>
</cx:chartSpace>`;

    const bytes = await buildChartExDeck([
      { id: 'rId1', filename: 'chartEx1.xml', xml: treemapXml },
      { id: 'rId2', filename: 'chartEx2.xml', xml: sunburstXml }
    ]);

    const presentation = await loadPptx(bytes);
    const slide = presentation.slides[0];
    const charts = slide.items.filter((item) => item.kind === 'chart');
    expect(charts).toHaveLength(2);
    expect(charts[0]).toMatchObject({ chartType: 'treemap', title: 'Revenue Treemap' });
    expect(charts[0].series[0]?.hierarchyLevels).toEqual([
      ['North', 'North', 'South', 'South'],
      ['Alpha', 'Beta', 'Gamma', 'Delta']
    ]);
    expect(charts[1]).toMatchObject({ chartType: 'sunburst', title: 'Revenue Sunburst' });

    const rendered = renderSlideToElement(slide, presentation);
    const treemapLeaves = rendered.querySelectorAll('.pptxv-chart-treemap rect[data-treemap-leaf]');
    expect(treemapLeaves).toHaveLength(4);

    const sunburstGroup = rendered.querySelector('.pptxv-chart-sunburst');
    expect(sunburstGroup?.querySelectorAll('path[data-sunburst-depth="0"]')).toHaveLength(2);
    expect(sunburstGroup?.querySelectorAll('path[data-sunburst-depth="1"]')).toHaveLength(4);
  });

  it('parses and renders classic c:surfaceChart and wireframe c:surface3DChart slides', async () => {
    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>
  <Override PartName="/ppt/charts/chart2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>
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
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart2.xml"/>
</Relationships>`
    );
    zip.file(
      'ppt/slides/slide1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="2" name="Contour Surface"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="457200" y="914400"/><a:ext cx="3657600" cy="2743200"/></p:xfrm>
        <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId1"/></a:graphicData></a:graphic>
      </p:graphicFrame>
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="3" name="Wireframe Surface"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="4572000" y="914400"/><a:ext cx="3657600" cy="2743200"/></p:xfrm>
        <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId2"/></a:graphicData></a:graphic>
      </p:graphicFrame>
    </p:spTree>
  </p:cSld>
</p:sld>`
    );

    const makeSurface = (tag: string, wireframe: boolean) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">
  <c:chart>
    <c:plotArea>
      <${tag}>
        <c:wireframe val="${wireframe ? 1 : 0}"/>
        <c:ser>
          <c:idx val="0"/><c:order val="0"/>
          <c:tx><c:v>Row 1</c:v></c:tx>
          <c:cat><c:strRef><c:strCache><c:ptCount val="3"/><c:pt idx="0"><c:v>X1</c:v></c:pt><c:pt idx="1"><c:v>X2</c:v></c:pt><c:pt idx="2"><c:v>X3</c:v></c:pt></c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache><c:ptCount val="3"/><c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="1"><c:v>25</c:v></c:pt><c:pt idx="2"><c:v>40</c:v></c:pt></c:numCache></c:numRef></c:val>
        </c:ser>
        <c:ser>
          <c:idx val="1"/><c:order val="1"/>
          <c:tx><c:v>Row 2</c:v></c:tx>
          <c:val><c:numRef><c:numCache><c:ptCount val="3"/><c:pt idx="0"><c:v>20</c:v></c:pt><c:pt idx="1"><c:v>35</c:v></c:pt><c:pt idx="2"><c:v>50</c:v></c:pt></c:numCache></c:numRef></c:val>
        </c:ser>
      </${tag}>
    </c:plotArea>
  </c:chart>
</c:chartSpace>`;

    zip.file('ppt/charts/chart1.xml', makeSurface('c:surfaceChart', false));
    zip.file('ppt/charts/chart2.xml', makeSurface('c:surface3DChart', true));

    const presentation = await loadPptx(new Uint8Array(await zip.generateAsync({ type: 'uint8array' })));
    const slide = presentation.slides[0];
    const charts = slide.items.filter((item) => item.kind === 'chart');
    expect(charts).toHaveLength(2);
    expect(charts[0]).toMatchObject({ chartType: 'surface', surface: { wireframe: false } });
    expect(charts[1]).toMatchObject({ chartType: 'surface', surface: { wireframe: true } });

    const rendered = renderSlideToElement(slide, presentation);
    const surfaces = rendered.querySelectorAll('.pptxv-chart-surface');
    expect(surfaces).toHaveLength(2);
    expect(surfaces[0]?.getAttribute('data-wireframe')).toBe('false');
    expect(surfaces[0]?.querySelectorAll('rect')).toHaveLength(6);
    expect(surfaces[1]?.getAttribute('data-wireframe')).toBe('true');
    expect(surfaces[1]?.querySelector('rect')?.getAttribute('fill')).toBe('none');
  });
});
