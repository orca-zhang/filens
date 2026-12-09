import { describe, expect, it } from 'vitest';
import {
  absValue,
  add,
  at2,
  buildPath,
  buildPoints,
  cos,
  createGeometryContext,
  div,
  gt,
  guide,
  ifElse,
  maxValue,
  minValue,
  mul,
  pin,
  sin,
  sqrtValue,
  sub
} from '../src/render/geometry';
import { createPresetShapeNode, resolvePresetShapeTextBounds } from '../src/render/preset-geometry';

describe('geometry helpers', () => {
  it.each([
    ['upArrowCallout', 60, 0, '0,60 85,60 85,30 60,30 100,0 140,30 115,30 115,60 200,60 200,100 0,100'],
    ['downArrowCallout', 0, 60, '0,0 200,0 200,40 115,40 115,70 140,70 100,100 60,70 85,70 85,40 0,40']
  ] as const)('resolves adjusted %s outline and text box in shape coordinates', (type, top, bottom, points) => {
    const context = { width: 200, height: 100, adjustments: { adj1: 30000, adj2: 40000, adj3: 30000, adj4: 40000 } };
    expect(resolvePresetShapeTextBounds(type, context)).toEqual({ left: 0, right: 0, top, bottom });
    const node = createPresetShapeNode(type, { ...context, fill: '#000', stroke: 'none', strokeWidth: 0, line: undefined,
      applyLineStyles() {}, applyDashPattern() {} });
    expect(node?.getAttribute('points')).toBe(points);
    const clamped = resolvePresetShapeTextBounds(type, { width: 80, height: 120, adjustments: { adj3: 999999, adj4: 999999 } });
    expect(clamped?.top).toBeCloseTo(type === 'upArrowCallout' ? 120 : 0);
    expect(clamped?.bottom).toBeCloseTo(type === 'upArrowCallout' ? 0 : 120);
  });

  it.each([
    ['wedgeRectCallout', { adj1: 30000, adj2: -90000 }, 'L 160 -40', 0, 0, 0],
    ['wedgeRectCallout', { adj1: -80000, adj2: -10000 }, 'L -60 40', 0, 0, 0],
    ['wedgeRectCallout', {}, 'L 58.334 112.5', 0, 0, 0],
    ['wedgeRoundRectCallout', { adj1: 75000, adj2: 15000, adj3: 22000 }, 'L 250 65', 6.44358, 6.44358, 4],
    ['wedgeEllipseCallout', { adj1: -75000, adj2: -25000 }, 'M -50 25', 29.28932188, 14.64466094, 1]
  ] as const)('uses the saved pointer and DrawingML text insets for %s', (type, adjustments, tip, insetX, insetY, arcs) => {
    const context = { width: 200, height: 100, adjustments };
    const bounds = resolvePresetShapeTextBounds(type, context)!;
    expect(bounds?.left).toBeCloseTo(insetX, 5);
    expect(bounds?.right).toBeCloseTo(insetX, 5);
    expect(bounds?.top).toBeCloseTo(insetY, 5);
    expect(bounds?.bottom).toBeCloseTo(insetY, 5);
    const node = createPresetShapeNode(type, { ...context, fill: '#000', stroke: 'none', strokeWidth: 0, line: undefined,
      applyLineStyles() {}, applyDashPattern() {} });
    const path = node?.getAttribute('d') ?? '';
    expect(path).toContain(tip + ' ');
    expect(path.match(/\bA /g)?.length ?? 0).toBe(arcs);
  });

  it('resolves guide expressions against slide dimensions and builtins', () => {
    const context = createGeometryContext(200, 100, [
      guide('cap', mul('h', 0.16)),
      guide('bottom', sub('h', 'cap')),
      guide('centerX', div('w', 2)),
      guide('clamped', pin(10, sub('bottom', 90), 40)),
      guide('shortSide', minValue('w', 'h')),
      guide('longSide', maxValue('w', 'h'))
    ]);

    expect(context.get('cap')).toBe(16);
    expect(context.get('bottom')).toBe(84);
    expect(context.get('centerX')).toBe(100);
    expect(context.get('clamped')).toBe(10);
    expect(context.get('shortSide')).toBe(100);
    expect(context.get('longSide')).toBe(200);
  });

  it('supports trigonometric guide helpers for ellipse-aligned points', () => {
    const context = createGeometryContext(120, 80, [
      guide('rx', div('w', 2)),
      guide('ry', div('h', 2)),
      guide('rightX', add('cx', cos('rx', 0))),
      guide('bottomY', add('cy', sin('ry', 90)))
    ]);

    expect(context.get('rightX')).toBe(120);
    expect(context.get('bottomY')).toBe(80);
  });

  it('supports conditional helpers for OOXML-style sweep calculations', () => {
    const context = createGeometryContext(120, 80, [
      guide('stAng', 16200000),
      guide('enAng', 1200000),
      guide('rawSwAng', sub('enAng', 'stAng')),
      guide('swAng', ifElse(gt('rawSwAng', 0), 'rawSwAng', add('rawSwAng', 21600000))),
      guide('swDeg', div('swAng', 60000)),
      guide('largeArcFlag', gt('swDeg', 180))
    ]);

    expect(context.get('rawSwAng')).toBe(-15000000);
    expect(context.get('swAng')).toBe(6600000);
    expect(context.get('swDeg')).toBe(110);
    expect(context.get('largeArcFlag')).toBe(0);
  });

  it('supports OOXML atan2 and sqrt guide helpers', () => {
    const context = createGeometryContext(120, 80, [
      guide('hypSquared', add(mul(3, 3), mul(4, 4))),
      guide('hyp', sqrtValue('hypSquared')),
      guide('angle', at2(3, 4))
    ]);

    expect(context.get('hyp')).toBe(5);
    expect(context.get('angle')).toBeCloseTo(3187806.14, 1);
  });

  it('supports absolute-value guide helpers used by preset geometry', () => {
    const context = createGeometryContext(120, 80, [guide('negative', -24), guide('magnitude', absValue('negative'))]);
    expect(context.get('magnitude')).toBe(24);
  });

  it('builds SVG path strings from declarative commands', () => {
    const context = createGeometryContext(200, 100, [
      guide('cap', mul('h', 0.16)),
      guide('bottom', sub('h', 'cap'))
    ]);

    const d = buildPath(
      [
        {
          type: 'M',
          x: 0,
          y: 'cap'
        },
        {
          type: 'Q',
          x1: 0,
          y1: 0,
          x: 'cx',
          y: 0
        },
        {
          type: 'Q',
          x1: 'w',
          y1: 0,
          x: 'w',
          y: 'cap'
        },
        {
          type: 'L',
          x: 'w',
          y: 'bottom'
        },
        {
          type: 'Z'
        }
      ],
      context
    );

    expect(d).toBe('M 0 16 Q 0 0 100 0 Q 200 0 200 16 L 200 84 Z');
  });

  it('builds OOXML-style arc commands from start and sweep angles', () => {
    const context = createGeometryContext(100, 40);

    const d = buildPath(
      [
        {
          type: 'M',
          x: 0,
          y: 20
        },
        {
          type: 'OA',
          rx: 50,
          ry: 20,
          startAngle: 'cd2',
          sweepAngle: -10800000
        }
      ],
      context
    );

    expect(d).toBe('M 0 20 A 50 20 0 0 0 100 20');
  });

  it('uses polar angles for noncircular preset arcs and preserves full turns as two SVG arcs', () => {
    const context = createGeometryContext(120, 80);
    expect(buildPath([
      { type: 'M', x: 60, y: 40 },
      { type: 'OA', rx: 30, ry: 20, startAngle: 2700000, sweepAngle: 2700000 }
    ], context)).toBe('M 60 40 A 30 20 0 0 1 43.359 43.359');
    expect(buildPath([
      { type: 'M', x: 60, y: 40 },
      { type: 'OA', rx: 30, ry: 20, startAngle: 0, sweepAngle: 21600000 }
    ], context)).toBe('M 60 40 A 30 20 0 0 1 0 40 A 30 20 0 0 1 60 40');
  });

  it('builds point lists for polygon-style geometry', () => {
    const context = createGeometryContext(200, 120, [
      guide('depthX', mul('w', 0.2)),
      guide('depthY', mul('h', 0.18)),
      guide('frontRight', sub('w', 'depthX'))
    ]);

    const points = buildPoints(
      [
        {
          x: 0,
          y: 'depthY'
        },
        {
          x: 'depthX',
          y: 0
        },
        {
          x: 'w',
          y: 0
        },
        {
          x: 'frontRight',
          y: 'depthY'
        }
      ],
      context
    );

    expect(points).toBe('0,21.6 40,0 200,0 160,21.6');
  });

  it('renders common long-tail preset shapes with source text bounds', () => {
    const context = { width: 200, height: 120, adjustments: {} };
    const render = (shapeType: 'heart' | 'sun' | 'lightningBolt') => createPresetShapeNode(shapeType, {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });

    const heart = render('heart');
    expect(heart?.tagName.toLowerCase()).toBe('path');
    expect(heart?.getAttribute('d')).toMatch(/^M 100 120 C/);
    expect(resolvePresetShapeTextBounds('heart', context)).toMatchObject({ left: 32, right: 32, bottom: 24 });
    expect(resolvePresetShapeTextBounds('heart', context)?.top).toBeCloseTo(20.4);

    const sun = render('sun');
    expect(sun?.tagName.toLowerCase()).toBe('polygon');
    expect(sun?.getAttribute('points')?.split(' ')).toHaveLength(32);
    expect(resolvePresetShapeTextBounds('sun', context)).toMatchObject({ left: 46, right: 46, bottom: 27.6 });
    expect(resolvePresetShapeTextBounds('sun', context)?.top).toBeCloseTo(27.6);

    const lightning = render('lightningBolt');
    expect(lightning?.tagName.toLowerCase()).toBe('polygon');
    expect(lightning?.getAttribute('points')).toContain('112,0');
    expect(resolvePresetShapeTextBounds('lightningBolt', context)).toMatchObject({ left: 40, right: 40, bottom: 19.2 });
    expect(resolvePresetShapeTextBounds('lightningBolt', context)?.top).toBeCloseTo(19.2);
  });

  it('renders a six-point star preset with stable text bounds', () => {
    const context = { width: 240, height: 180, adjustments: {} };
    const node = createPresetShapeNode('star6', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('polygon');
    expect(node?.getAttribute('points')?.split(' ')).toHaveLength(12);
    expect(resolvePresetShapeTextBounds('star6', context)).toEqual({ left: 48, top: 36, right: 48, bottom: 36 });
  });

  it.each(['star7', 'star8'] as const)('renders the %s preset with an adjustment-aware outline', shapeType => {
    const context = { width: 240, height: 180, adjustments: { adj: 32000 } };
    const node = createPresetShapeNode(shapeType, {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('polygon');
    expect(node?.getAttribute('points')?.split(' ')).toHaveLength(shapeType === 'star7' ? 14 : 16);
    expect(resolvePresetShapeTextBounds(shapeType, context)).toEqual({ left: 48, top: 36, right: 48, bottom: 36 });
  });

  it.each([
    ['star10', 10, 42533], ['star12', 12, 37500], ['star16', 16, 37500],
    ['star24', 24, 37500], ['star32', 32, 37500]
  ] as const)('renders the %s long-tail star with its saved adjustment', (shapeType, points, adjustment) => {
    const context = { width: 240, height: 180, adjustments: {} };
    const node = createPresetShapeNode(shapeType, {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('polygon');
    expect(node?.getAttribute('points')?.split(' ')).toHaveLength(points * 2);
    expect(resolvePresetShapeTextBounds(shapeType, context)).toEqual({ left: 48, top: 36, right: 48, bottom: 36 });

    const adjusted = createPresetShapeNode(shapeType, {
      ...context,
      adjustments: { adj: adjustment / 2 },
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(adjusted?.getAttribute('points')).not.toBe(node?.getAttribute('points'));
  });

  it('renders the four-point star preset with its authored default adjustment', () => {
    const context = { width: 240, height: 180, adjustments: {} };
    const node = createPresetShapeNode('star4', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('polygon');
    expect(node?.getAttribute('points')?.split(' ')).toHaveLength(8);
    expect(resolvePresetShapeTextBounds('star4', context)).toEqual({ left: 48, top: 36, right: 48, bottom: 36 });
  });

  it('renders the folded-corner preset from its source adjustment guides', () => {
    const context = { width: 200, height: 120, adjustments: { adj: 25000 } };
    const node = createPresetShapeNode('foldedCorner', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('g');
    expect(node?.querySelectorAll('polygon')).toHaveLength(2);
    expect(node?.querySelector('polygon')?.getAttribute('points')).toContain('200,90');
    expect(node?.querySelector('polygon')?.getAttribute('points')).toContain('170,120');
    expect(node?.querySelector('path')?.getAttribute('d')).toContain('M 170 120 L 176 96 L 200 90');
    expect(resolvePresetShapeTextBounds('foldedCorner', context)).toEqual({ left: 16, top: 9.6, right: 16, bottom: 9.6 });
  });

  it('renders the wave preset with source adjustment guides and text bounds', () => {
    const context = { width: 200, height: 120, adjustments: {} };
    const node = createPresetShapeNode('wave', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('path');
    expect(node?.getAttribute('d')).toBe('M 0 15 C 66.667 -35, 133.333 65, 200 15 L 200 105 C 133.333 155, 66.667 55, 0 105 Z');
    expect(resolvePresetShapeTextBounds('wave', context)).toEqual({ left: 0, top: 30, right: 0, bottom: 30 });

    const shifted = createPresetShapeNode('wave', {
      ...context,
      adjustments: { adj1: 20000, adj2: 10000 },
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(shifted?.getAttribute('d')).toContain('M 0 24');
    expect(shifted?.getAttribute('d')).toContain('160 24');
  });

  it('renders the math-plus preset with its authored cross and text rectangle', () => {
    const context = { width: 200, height: 120, adjustments: {} };
    const node = createPresetShapeNode('mathPlus', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('path');
    expect(node?.getAttribute('d')).toBe('M 26.51 45.888 L 85.888 45.888 L 85.888 15.906 L 114.112 15.906 L 114.112 45.888 L 173.49 45.888 L 173.49 74.112 L 114.112 74.112 L 114.112 104.094 L 85.888 104.094 L 85.888 74.112 L 26.51 74.112 Z');
    const bounds = resolvePresetShapeTextBounds('mathPlus', context)!;
    expect(bounds.left).toBeCloseTo(26.51, 3);
    expect(bounds.top).toBeCloseTo(45.888, 3);
    expect(bounds.right).toBeCloseTo(26.51, 3);
    expect(bounds.bottom).toBeCloseTo(45.888, 3);

    const adjusted = createPresetShapeNode('mathPlus', {
      ...context,
      adjustments: { adj1: 60000 },
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(adjusted?.getAttribute('d')).not.toBe(node?.getAttribute('d'));
  });

  it('renders the moon preset with its outer and inner source arcs', () => {
    const context = { width: 200, height: 120, adjustments: {} };
    const node = createPresetShapeNode('moon', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('path');
    expect(node?.getAttribute('d')?.match(/\bA /g)?.length).toBeGreaterThanOrEqual(2);
    const bounds = resolvePresetShapeTextBounds('moon', context)!;
    expect(bounds.left).toBeGreaterThan(0);
    expect(bounds.top).toBeGreaterThan(0);
    expect(bounds.right).toBeGreaterThan(0);
    expect(bounds.bottom).toBeGreaterThan(0);
  });

  it.each([
    ['mathMinus', 1],
    ['mathEqual', 2]
  ] as const)('renders the %s preset from its source rectangular bars', (shapeType, subpaths) => {
    const context = { width: 200, height: 120, adjustments: {} };
    const node = createPresetShapeNode(shapeType, {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('path');
    expect(node?.getAttribute('d')?.match(/M /g)).toHaveLength(subpaths);
    const bounds = resolvePresetShapeTextBounds(shapeType, context)!;
    expect(bounds.left).toBeGreaterThan(0);
    expect(bounds.right).toBeGreaterThan(0);
    expect(bounds.top).toBeGreaterThan(0);
    expect(bounds.bottom).toBeGreaterThan(0);
  });

  it('renders the math-divide preset with two source dots and a bar', () => {
    const context = { width: 200, height: 120, adjustments: {} };
    const node = createPresetShapeNode('mathDivide', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('g');
    expect(node?.querySelectorAll('circle')).toHaveLength(2);
    expect(node?.querySelectorAll('path')).toHaveLength(1);
    const bounds = resolvePresetShapeTextBounds('mathDivide', context)!;
    expect(bounds.left).toBeGreaterThan(0);
    expect(bounds.right).toBeGreaterThan(0);
  });

  it('renders the math-multiply preset with a rotated cross outline', () => {
    const context = { width: 200, height: 120, adjustments: {} };
    const node = createPresetShapeNode('mathMultiply', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('path');
    expect(node?.getAttribute('d')?.match(/L /g)?.length).toBe(11);
    const bounds = resolvePresetShapeTextBounds('mathMultiply', context)!;
    expect(bounds.left).toBeGreaterThan(0);
    expect(bounds.right).toBeGreaterThan(0);
  });

  it('renders the math-not-equal preset with its diagonal source stroke', () => {
    const context = { width: 220, height: 140, adjustments: {} };
    const node = createPresetShapeNode('mathNotEqual', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('path');
    expect(node?.getAttribute('d')?.match(/L /g)?.length).toBe(19);
    const bounds = resolvePresetShapeTextBounds('mathNotEqual', context)!;
    expect(bounds.left).toBeGreaterThan(0);
    expect(bounds.right).toBeGreaterThan(0);
  });

  it.each([
    ['flowChartProcess', 'path'],
    ['flowChartDecision', 'polygon'],
    ['flowChartConnector', 'ellipse'],
    ['flowChartPreparation', 'polygon'],
    ['flowChartTerminator', 'path'],
    ['flowChartAlternateProcess', 'path'],
    ['flowChartInputOutput', 'polygon'],
    ['flowChartPredefinedProcess', 'g'],
    ['flowChartManualOperation', 'polygon'],
    ['flowChartDocument', 'path'],
    ['flowChartInternalStorage', 'g'],
    ['flowChartMultidocument', 'g'],
    ['flowChartDelay', 'path'],
    ['flowChartDisplay', 'path'],
    ['flowChartManualInput', 'polygon'],
    ['flowChartOffpageConnector', 'polygon'],
    ['flowChartSort', 'g'],
    ['flowChartSummingJunction', 'g'],
    ['flowChartExtract', 'polygon'],
    ['flowChartMerge', 'polygon'],
    ['flowChartOnlineStorage', 'path'],
    ['flowChartMagneticDisk', 'path'],
    ['flowChartPunchedTape', 'path']
    ,['flowChartPunchedCard', 'polygon']
    ,['flowChartCollate', 'path']
    ,['flowChartMagneticTape', 'path']
    ,['flowChartOfflineStorage', 'g']
    ,['flowChartMagneticDrum', 'path']
    ,['flowChartOr', 'g']
    ,['gear6', 'path']
    ,['gear9', 'path']
    ,['cross', 'polygon']
    ,['doubleWave', 'path']
    ,['ribbon', 'g']
    ,['ribbon2', 'g']
    ,['horizontalScroll', 'g']
    ,['verticalScroll', 'g']
    ,['ellipseRibbon', 'g']
  ] as const)('renders the %s flow-chart preset', (shapeType, child) => {
    const node = createPresetShapeNode(shapeType, {
      width: 160,
      height: 100,
      adjustments: {},
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe(child);
  });

  it('uses source adjustment guides for the double-wave and ribbon presets', () => {
    const options = {
      width: 200,
      height: 120,
      fill: '#000',
      stroke: 'none' as const,
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    };
    const doubleWave = createPresetShapeNode('doubleWave', { ...options, adjustments: { adj1: 9000, adj2: -5000 } });
    expect(doubleWave?.tagName.toLowerCase()).toBe('path');
    expect(doubleWave?.getAttribute('d')).toContain('C ');
    expect(resolvePresetShapeTextBounds('doubleWave', { width: 200, height: 120, adjustments: { adj1: 9000, adj2: -5000 } })?.left)
      .toBeGreaterThan(0);

    const ribbon = createPresetShapeNode('ribbon', { ...options, adjustments: { adj1: 22000, adj2: 65000 } });
    expect(ribbon?.tagName.toLowerCase()).toBe('g');
    expect(ribbon?.querySelectorAll('path')).toHaveLength(3);
    expect(ribbon?.querySelector('path[fill="none"]')).not.toBeNull();
    expect(resolvePresetShapeTextBounds('ribbon', { width: 200, height: 120, adjustments: { adj1: 22000, adj2: 65000 } }))
      .toMatchObject({ left: 35, right: 35, top: 26.4, bottom: 0 });
  });

  it('renders the reverse ribbon preset with source folds and shadow paths', () => {
    const context = { width: 200, height: 120, adjustments: { adj1: 22000, adj2: 65000 } };
    const node = createPresetShapeNode('ribbon2', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('g');
    expect(node?.querySelectorAll('path')).toHaveLength(3);
    expect(node?.querySelectorAll('path')[1]?.getAttribute('fill')).toBe('#000');
    const bounds = resolvePresetShapeTextBounds('ribbon2', context)!;
    expect(bounds).toMatchObject({ left: 35, right: 35, top: 0 });
    expect(bounds.bottom).toBeCloseTo(26.4);
  });

  it('renders the horizontal-scroll preset with source scroll ends', () => {
    const context = { width: 240, height: 160, adjustments: { adj: 18000 } };
    const node = createPresetShapeNode('horizontalScroll', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('g');
    expect(node?.querySelectorAll('path')).toHaveLength(3);
    expect(node?.querySelectorAll('path')[0]?.getAttribute('d')).toContain('M ');
    expect(resolvePresetShapeTextBounds('horizontalScroll', context)).toMatchObject({ left: 28.8, top: 28.8 });
  });

  it('renders the vertical-scroll preset with source scroll ends', () => {
    const context = { width: 240, height: 160, adjustments: { adj: 18000 } };
    const node = createPresetShapeNode('verticalScroll', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('g');
    expect(node?.querySelectorAll('path')).toHaveLength(3);
    expect(node?.querySelectorAll('path')[0]?.getAttribute('d')).toContain('M ');
    expect(resolvePresetShapeTextBounds('verticalScroll', context)).toMatchObject({ left: 28.8, top: 28.8 });
  });

  it('renders the ellipse-ribbon preset with source ellipse folds', () => {
    const context = { width: 240, height: 160, adjustments: { adj1: 25000, adj2: 50000, adj3: 12500 } };
    const node = createPresetShapeNode('ellipseRibbon', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('g');
    expect(node?.querySelectorAll('path')).toHaveLength(3);
    expect(node?.querySelectorAll('path')[0]?.getAttribute('d')).toContain('M ');
    expect(resolvePresetShapeTextBounds('ellipseRibbon', context)?.left).toBeGreaterThan(0);
  });

  it.each([
    ['gear6', 6, { adj1: 15000, adj2: 3526 }],
    ['gear9', 9, { adj1: 10000, adj2: 1763 }]
  ] as const)('renders %s with source tooth-root arcs', (shapeType, arcs, adjustments) => {
    const context = { width: 240, height: 180, adjustments };
    const node = createPresetShapeNode(shapeType, {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('path');
    expect(node?.getAttribute('d')?.match(/\bA /g)).toHaveLength(arcs);
    const adjusted = createPresetShapeNode(shapeType, {
      ...context,
      adjustments: { adj1: adjustments.adj1 / 2, adj2: adjustments.adj2 / 2 },
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(adjusted?.getAttribute('d')).not.toBe(node?.getAttribute('d'));
  });

  it('renders the block-arc preset with nested source arcs and adjusted text bounds', () => {
    const context = { width: 220, height: 140, adjustments: { adj1: 7200000, adj2: 1800000, adj3: 18000 } };
    const node = createPresetShapeNode('blockArc', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('path');
    const path = node?.getAttribute('d') ?? '';
    expect(path.match(/\bA /g)?.length).toBeGreaterThanOrEqual(2);
    expect(path).toContain('L ');
    const bounds = resolvePresetShapeTextBounds('blockArc', context)!;
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.top).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeGreaterThanOrEqual(0);
    expect(bounds.bottom).toBeGreaterThanOrEqual(0);
  });

  it('renders the up-down arrow callout with both source arrowheads', () => {
    const context = { width: 240, height: 180, adjustments: { adj1: 25000, adj2: 25000, adj3: 25000, adj4: 48123 } };
    const node = createPresetShapeNode('upDownArrowCallout', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('polygon');
    expect(node?.getAttribute('points')).toContain('120,0');
    expect(node?.getAttribute('points')).toContain('120,180');
    expect(resolvePresetShapeTextBounds('upDownArrowCallout', context)?.top).toBeGreaterThan(0);
    expect(resolvePresetShapeTextBounds('upDownArrowCallout', context)?.bottom).toBeGreaterThan(0);
  });

  it('renders the funnel preset with outer and inner arc subpaths', () => {
    const context = { width: 240, height: 180, adjustments: {} };
    const node = createPresetShapeNode('funnel', {
      ...context,
      fill: '#000',
      stroke: 'none',
      strokeWidth: 0,
      line: undefined,
      applyLineStyles() {},
      applyDashPattern() {}
    });
    expect(node?.tagName.toLowerCase()).toBe('path');
    expect(node?.getAttribute('d')).toContain('M ');
    expect(node?.getAttribute('d')).toContain('A ');
    expect(node?.getAttribute('d')?.match(/M /g)).toHaveLength(2);
  });

  it('renders mirrored brace presets with matching text bounds', () => {
    const context = { width: 100, height: 160, adjustments: {} };
    const render = (shapeType: 'leftBrace' | 'rightBrace') => createPresetShapeNode(shapeType, {
      ...context, fill: 'none', stroke: '#000', strokeWidth: 1, line: undefined,
      applyLineStyles() {}, applyDashPattern() {}
    });
    const left = render('leftBrace'), right = render('rightBrace');
    expect(left?.tagName.toLowerCase()).toBe('path');
    expect(right?.tagName.toLowerCase()).toBe('g');
    expect(right?.getAttribute('transform')).toContain('scale(-1 1)');
    expect(resolvePresetShapeTextBounds('leftBrace', context)).toMatchObject({ left: 16, right: 16, bottom: 12.8 });
    expect(resolvePresetShapeTextBounds('rightBrace', context)).toEqual(resolvePresetShapeTextBounds('leftBrace', context));
  });

  it('renders mirrored bracket presets with matching text bounds', () => {
    const context = { width: 100, height: 160, adjustments: {} };
    const render = (shapeType: 'leftBracket' | 'rightBracket') => createPresetShapeNode(shapeType, {
      ...context, fill: 'none', stroke: '#000', strokeWidth: 1, line: undefined,
      applyLineStyles() {}, applyDashPattern() {}
    });
    const left = render('leftBracket'), right = render('rightBracket');
    expect(left?.tagName.toLowerCase()).toBe('path');
    expect(right?.tagName.toLowerCase()).toBe('g');
    expect(right?.getAttribute('transform')).toContain('scale(-1 1)');
    expect(resolvePresetShapeTextBounds('leftBracket', context)).toMatchObject({ left: 18, right: 18, bottom: 12.8 });
    expect(resolvePresetShapeTextBounds('rightBracket', context)).toEqual(resolvePresetShapeTextBounds('leftBracket', context));
  });

  it('renders brace and bracket pairs as two balanced paths', () => {
    const context = { width: 200, height: 100, adjustments: {} };
    const render = (shapeType: 'bracePair' | 'bracketPair') => createPresetShapeNode(shapeType, {
      ...context, fill: 'none', stroke: '#000', strokeWidth: 1, line: undefined,
      applyLineStyles() {}, applyDashPattern() {}
    });
    expect(render('bracePair')?.querySelectorAll('path')).toHaveLength(2);
    expect(render('bracketPair')?.querySelectorAll('path')).toHaveLength(2);
    expect(resolvePresetShapeTextBounds('bracePair', context)).toMatchObject({ left: 48, right: 48 });
    expect(resolvePresetShapeTextBounds('bracketPair', context)).toMatchObject({ left: 44, right: 44 });
  });

  it('resolves definition-driven text bounds for adjusted preset shapes', () => {
    const arrowBounds = resolvePresetShapeTextBounds('rightArrow', {
      width: 200,
      height: 100,
      adjustments: {
        adj1: 42000,
        adj2: 52000
      }
    });
    const chevronBounds = resolvePresetShapeTextBounds('chevron', {
      width: 200,
      height: 100,
      adjustments: {
        adj: 32000
      }
    });
    const starBounds = resolvePresetShapeTextBounds('star5', {
      width: 200,
      height: 100,
      adjustments: {
        adj: 22000
      }
    });
    const bentArrowBounds = resolvePresetShapeTextBounds('bentArrow', {
      width: 200,
      height: 100,
      adjustments: {}
    });
    const leftArrowCalloutBounds = resolvePresetShapeTextBounds('leftArrowCallout', {
      width: 120,
      height: 88,
      adjustments: {}
    });
    const upArrowCalloutBounds = resolvePresetShapeTextBounds('upArrowCallout', {
      width: 118,
      height: 85,
      adjustments: {}
    });
    const snipSameBounds = resolvePresetShapeTextBounds('snip2SameRect', {
      width: 127,
      height: 83.82,
      adjustments: {
        adj1: 36364,
        adj2: 27273
      }
    });
    const snipDiagBounds = resolvePresetShapeTextBounds('snip2DiagRect', {
      width: 133.35,
      height: 85.09,
      adjustments: {
        adj1: 17910,
        adj2: 34578
      }
    });
    const snipRoundBounds = resolvePresetShapeTextBounds('snipRoundRect', {
      width: 118.11,
      height: 83.82,
      adjustments: {
        adj1: 50000,
        adj2: 34849
      }
    });
    const roundSameBounds = resolvePresetShapeTextBounds('round2SameRect', {
      width: 107.95,
      height: 92.71,
      adjustments: {
        adj1: 50000,
        adj2: 0
      }
    });
    const roundDiagBounds = resolvePresetShapeTextBounds('round2DiagRect', {
      width: 184.785,
      height: 101.6,
      adjustments: {
        adj1: 50000,
        adj2: 8750
      }
    });
    const pieBounds = resolvePresetShapeTextBounds('pie', {
      width: 175.42425196850394,
      height: 128,
      adjustments: {
        adj1: 1442868,
        adj2: 18776329
      }
    });
    const arcBounds = resolvePresetShapeTextBounds('arc', { width: 200, height: 100, adjustments: {} });
    const teardropBounds = resolvePresetShapeTextBounds('teardrop', {
      width: 131.85994750656167,
      height: 134.20577427821522,
      adjustments: {
        adj: 141918
      }
    });
    const heptagonBounds = resolvePresetShapeTextBounds('heptagon', { width: 200, height: 100, adjustments: {} });
    const decagonBounds = resolvePresetShapeTextBounds('decagon', { width: 200, height: 100, adjustments: {} });
    const dodecagonBounds = resolvePresetShapeTextBounds('dodecagon', { width: 200, height: 100, adjustments: {} });
    const frameBounds = resolvePresetShapeTextBounds('frame', { width: 200, height: 100, adjustments: {} });
    const halfFrameBounds = resolvePresetShapeTextBounds('halfFrame', { width: 200, height: 100, adjustments: {} });
    const plusBounds = resolvePresetShapeTextBounds('plus', { width: 200, height: 100, adjustments: {} });
    const cornerBounds = resolvePresetShapeTextBounds('corner', { width: 200, height: 100, adjustments: {} });
    const diagStripeBounds = resolvePresetShapeTextBounds('diagStripe', { width: 200, height: 100, adjustments: {} });
    const accentBorderBounds = resolvePresetShapeTextBounds('accentBorderCallout1', { width: 200, height: 100, adjustments: {} });
    const accentBorder2Bounds = resolvePresetShapeTextBounds('accentBorderCallout2', { width: 200, height: 100, adjustments: {} });
    const accentBorder3Bounds = resolvePresetShapeTextBounds('accentBorderCallout3', { width: 200, height: 100, adjustments: {} });
    const accentCalloutBounds = resolvePresetShapeTextBounds('accentCallout1', { width: 200, height: 100, adjustments: {} });
    const accentCallout2Bounds = resolvePresetShapeTextBounds('accentCallout2', { width: 200, height: 100, adjustments: {} });
    const accentCallout3Bounds = resolvePresetShapeTextBounds('accentCallout3', { width: 200, height: 100, adjustments: {} });

    expect(arrowBounds).toEqual({
      left: 16,
      top: 21,
      right: 50,
      bottom: 21
    });
    expect(chevronBounds).toEqual({
      left: 32,
      top: 12,
      right: 32,
      bottom: 12
    });
    expect(starBounds).toEqual({
      left: 48,
      top: 22,
      right: 48,
      bottom: 26
    });
    expect(bentArrowBounds).toEqual({
      left: 16,
      top: 18,
      right: 44,
      bottom: 18
    });
    expect(leftArrowCalloutBounds).toEqual({
      left: 42.028,
      top: 0,
      right: 0,
      bottom: 0
    });
    expect(upArrowCalloutBounds).toMatchObject({ left: 0, right: 0, bottom: 0 });
    expect(upArrowCalloutBounds?.top).toBeCloseTo(29.76955, 5);
    expect(snipSameBounds?.left).toBeCloseTo(0, 3);
    expect(snipSameBounds?.top).toBeCloseTo(0, 3);
    expect(snipSameBounds?.right).toBeCloseTo(0, 3);
    expect(snipSameBounds?.bottom).toBeCloseTo(0, 3);
    expect(snipDiagBounds?.left).toBeCloseTo(0, 3);
    expect(snipDiagBounds?.top).toBeCloseTo(0, 3);
    expect(snipDiagBounds?.right).toBeCloseTo(0, 3);
    expect(snipDiagBounds?.bottom).toBeCloseTo(0, 3);
    expect(snipRoundBounds?.left).toBeCloseTo(0, 3);
    expect(snipRoundBounds?.top).toBeCloseTo(0, 3);
    expect(snipRoundBounds?.right).toBeCloseTo(0, 3);
    expect(snipRoundBounds?.bottom).toBeCloseTo(0, 3);
    expect(roundSameBounds?.left).toBeCloseTo(0, 3);
    expect(roundSameBounds?.top).toBeCloseTo(0, 3);
    expect(roundSameBounds?.right).toBeCloseTo(0, 3);
    expect(roundSameBounds?.bottom).toBeCloseTo(0, 3);
    expect(roundDiagBounds?.left).toBeCloseTo(0, 3);
    expect(roundDiagBounds?.top).toBeCloseTo(0, 3);
    expect(roundDiagBounds?.right).toBeCloseTo(0, 3);
    expect(roundDiagBounds?.bottom).toBeCloseTo(0, 3);
    expect(pieBounds?.left).toBeCloseTo(25.690355, 3);
    expect(pieBounds?.top).toBeCloseTo(34, 3);
    expect(pieBounds?.right).toBeCloseTo(25.690355, 3);
    expect(pieBounds?.bottom).toBeCloseTo(34, 3);
    expect(arcBounds?.left).toBeCloseTo(100, 6);
    expect(arcBounds?.top).toBeCloseTo(0, 6);
    expect(arcBounds?.right).toBeCloseTo(0, 6);
    expect(arcBounds?.bottom).toBeCloseTo(50, 6);
    expect(teardropBounds?.left).toBeCloseTo(19.310494, 3);
    expect(teardropBounds?.top).toBeCloseTo(37.205598, 3);
    expect(teardropBounds?.right).toBeCloseTo(19.310494, 3);
    expect(teardropBounds?.bottom).toBeCloseTo(37.205598, 3);
    for (const bounds of [heptagonBounds, decagonBounds, dodecagonBounds]) {
      expect(bounds?.left).toBeCloseTo(bounds === heptagonBounds ? 28 : 32, 6);
      expect(bounds?.right).toBeCloseTo(bounds === heptagonBounds ? 28 : 32, 6);
      expect(bounds?.top).toBeCloseTo(bounds === heptagonBounds ? 14 : 12, 6);
      expect(bounds?.bottom).toBeCloseTo(12, 6);
    }
    expect(frameBounds).toMatchObject({ left: 12.5, top: 12.5, right: 12.5, bottom: 12.5 });
    expect(halfFrameBounds).toEqual({ left: 33.333, top: 33.333, right: 66.666, bottom: 16.6665 });
    expect(plusBounds).toMatchObject({ left: 25, top: 25, right: 25, bottom: 25 });
    expect(cornerBounds).toMatchObject({ left: 0, right: 0, bottom: 0 });
    expect(cornerBounds?.top).toBeCloseTo(66.162, 6);
    expect(diagStripeBounds?.left).toBeCloseTo(0, 6);
    expect(diagStripeBounds?.top).toBeCloseTo(0, 6);
    expect(diagStripeBounds?.right).toBeCloseTo(59.091, 3);
    expect(diagStripeBounds?.bottom).toBeCloseTo(29.5455, 3);
    expect(accentBorderBounds).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(accentBorder2Bounds).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(accentBorder3Bounds).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(accentCalloutBounds).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(accentCallout2Bounds).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(accentCallout3Bounds).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
  });
});
