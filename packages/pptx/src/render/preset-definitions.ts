import type { InsetBox, LineCapType, LineJoinType, ShapeItem } from '@filens/core/presentation-support';
import type { GeometryGuide, GeometryPathCommand, GeometryPointSpec, GeometryValue } from './geometry';
import { absValue, add, at2, cos, div, gt, guide, ifElse, maxValue, minValue, modValue, mul, pin, sin, sqrtValue, sub } from './geometry';
import { createGear6Definition, createGear9Definition } from './gear-definitions';
import { createRibbon2Definition } from './ribbon-definitions';
import { createHorizontalScrollDefinition } from './scroll-definitions';
import { createVerticalScrollDefinition } from './vertical-scroll-definitions';
import { createEllipseRibbonDefinition } from './ellipse-ribbon-definitions';

export type PresetShapeType = Extract<
  ShapeItem['shapeType'],
  | 'snip1Rect'
  | 'snip2SameRect'
  | 'snip2DiagRect'
  | 'snipRoundRect'
  | 'round1Rect'
  | 'round2SameRect'
  | 'round2DiagRect'
  | 'cloud'
  | 'plaque'
  | 'can'
  | 'pie'
  | 'chord'
  | 'donut'
  | 'arc'
  | 'teardrop'
  | 'leftCircularArrow'
  | 'curvedRightArrow'
  | 'curvedLeftArrow'
  | 'curvedUpArrow'
  | 'curvedDownArrow'
  | 'smileyFace'
  | 'frame'
  | 'halfFrame'
  | 'corner'
  | 'diagStripe'
  | 'plus'
  | 'mathPlus'
  | 'mathMinus'
  | 'mathEqual'
  | 'mathDivide'
  | 'mathMultiply'
  | 'mathNotEqual'
  | 'flowChartProcess'
  | 'flowChartDecision'
  | 'flowChartConnector'
  | 'flowChartPreparation'
  | 'flowChartTerminator'
  | 'flowChartAlternateProcess'
  | 'flowChartInputOutput'
  | 'flowChartPredefinedProcess'
  | 'flowChartManualOperation'
  | 'flowChartDocument'
  | 'flowChartInternalStorage'
  | 'flowChartMultidocument'
  | 'flowChartDelay'
  | 'flowChartDisplay'
  | 'flowChartManualInput'
  | 'flowChartOffpageConnector'
  | 'flowChartSort'
  | 'flowChartSummingJunction'
  | 'flowChartExtract'
  | 'flowChartMerge'
  | 'flowChartOnlineStorage'
  | 'flowChartMagneticDisk'
  | 'flowChartPunchedTape'
  | 'flowChartPunchedCard'
  | 'flowChartCollate'
  | 'flowChartMagneticTape'
  | 'flowChartOfflineStorage'
  | 'flowChartMagneticDrum'
  | 'flowChartOr'
  | 'gear6'
  | 'gear9'
  | 'cross'
  | 'doubleWave'
  | 'ribbon'
  | 'ribbon2'
  | 'horizontalScroll'
  | 'verticalScroll'
  | 'ellipseRibbon'
  | 'ellipseRibbon2'
  | 'noSmoking'
  | 'cube'
  | 'bevel'
  | 'chevron'
  | 'parallelogram'
  | 'trapezoid'
  | 'hexagon'
  | 'heptagon'
  | 'triangle'
  | 'pentagon'
  | 'octagon'
  | 'decagon'
  | 'dodecagon'
  | 'diamond'
  | 'rtTriangle'
  | 'star4'
  | 'star5'
  | 'star6'
  | 'star7'
  | 'star8'
  | 'star10'
  | 'star12'
  | 'star16'
  | 'star24'
  | 'star32'
  | 'foldedCorner'
  | 'heart'
  | 'sun'
  | 'moon'
  | 'blockArc'
  | 'wave'
  | 'lightningBolt'
  | 'leftBrace'
  | 'rightBrace'
  | 'leftBracket'
  | 'rightBracket'
  | 'bracePair'
  | 'bracketPair'
  | 'homePlate'
  | 'rightArrow'
  | 'stripedRightArrow'
  | 'notchedRightArrow'
  | 'leftArrow'
  | 'leftRightArrow'
  | 'upArrow'
  | 'downArrow'
  | 'upDownArrow'
  | 'quadArrow'
  | 'leftRightUpArrow'
  | 'bentArrow'
  | 'uturnArrow'
  | 'leftUpArrow'
  | 'bentUpArrow'
  | 'rightArrowCallout'
  | 'leftRightArrowCallout'
  | 'quadArrowCallout'
  | 'leftArrowCallout'
  | 'upArrowCallout'
  | 'downArrowCallout'
  | 'upDownArrowCallout'
  | 'funnel'
  | 'wedgeRectCallout'
  | 'wedgeRoundRectCallout'
  | 'wedgeEllipseCallout'
  | 'accentBorderCallout1'
  | 'accentBorderCallout2'
  | 'accentBorderCallout3'
  | 'accentCallout1'
  | 'accentCallout2'
  | 'accentCallout3'
  | 'borderCallout1'
  | 'borderCallout2'
  | 'borderCallout3'
  | 'callout1'
  | 'callout2'
  | 'callout3'
  | 'lineInv'
  | 'bentConnector2'
  | 'bentConnector3'
  | 'bentConnector4'
  | 'bentConnector5'
  | 'curvedConnector2'
  | 'curvedConnector3'
  | 'curvedConnector4'
  | 'curvedConnector5'
  | 'irregularSeal1'
  | 'irregularSeal2'
  | 'actionButtonBlank'
  | 'actionButtonForwardNext'
  | 'actionButtonBackPrevious'
  | 'actionButtonBeginning'
  | 'actionButtonEnd'
  | 'actionButtonHome'
  | 'actionButtonDocument'
  | 'actionButtonReturn'
  | 'actionButtonSound'
  | 'actionButtonMovie'
  | 'actionButtonInformation'
  | 'actionButtonHelp'
  | 'cloudCallout'
  | 'swooshArrow'
  | 'circularArrow'
  | 'cornerTabs'
  | 'squareTabs'
  | 'plaqueTabs'
  | 'pieWedge'
  | 'chartPlus'
  | 'chartStar'
  | 'chartX'
  | 'nonIsoscelesTrapezoid'
  | 'leftRightCircularArrow'
  | 'leftRightRibbon'
>;

export type PresetPaint = 'fill' | 'stroke' | 'none' | string;

interface PresetElementBase {
  fill?: PresetPaint;
  stroke?: PresetPaint;
  strokeWidth?: GeometryValue;
  minStrokeWidth?: number;
  fillOpacity?: number;
  fillRule?: 'evenodd';
  clipRule?: 'evenodd';
  defaultJoin?: LineJoinType;
  lineCap?: LineCapType;
  lineJoin?: LineJoinType;
  coerceMiterJoin?: LineJoinType;
  applyLineStyles?: boolean;
  applyDashPattern?: boolean;
}

export interface PresetPathElement extends PresetElementBase {
  kind: 'path';
  commands: GeometryPathCommand[];
}

export interface PresetPolygonElement extends PresetElementBase {
  kind: 'polygon';
  points: GeometryPointSpec[];
}

export interface PresetEllipseElement extends PresetElementBase {
  kind: 'ellipse';
  cx: GeometryValue;
  cy: GeometryValue;
  rx: GeometryValue;
  ry: GeometryValue;
}

export interface PresetCircleElement extends PresetElementBase {
  kind: 'circle';
  cx: GeometryValue;
  cy: GeometryValue;
  r: GeometryValue;
}

export type PresetShapeElement =
  | PresetPathElement
  | PresetPolygonElement
  | PresetEllipseElement
  | PresetCircleElement;

export interface PresetShapeDefinition {
  guides?: GeometryGuide[];
  elements: PresetShapeElement[];
  textBounds?: {
    left: GeometryValue;
    top: GeometryValue;
    right: GeometryValue;
    bottom: GeometryValue;
  };
}

export interface PresetShapeAlias {
  base: PresetShapeType;
  swapAxes?: boolean;
  transform?: 'mirrorX' | 'mirrorY' | 'rotate90' | 'rotate-90';
}

const FULL_ROTATION = 21600000;
const MAX_ROTATION = FULL_ROTATION - 1;
const ANGLE_UNITS_PER_DEGREE = 60000;

function createEllipticalSweepGuides(defaultStartAngle: number, defaultEndAngle: number): GeometryGuide[] {
  return [
    guide('adj1', defaultStartAngle),
    guide('adj2', defaultEndAngle),
    guide('stAng', pin(0, 'adj1', MAX_ROTATION)),
    guide('enAng', pin(0, 'adj2', MAX_ROTATION)),
    guide('rawSwAng', sub('enAng', 'stAng')),
    guide('swAng', ifElse(gt('rawSwAng', 0), 'rawSwAng', add('rawSwAng', FULL_ROTATION))),
    guide('rx', div('w', 2)),
    guide('ry', div('h', 2)),
    guide('stDeg', div('stAng', ANGLE_UNITS_PER_DEGREE)),
    guide('enDeg', div('enAng', ANGLE_UNITS_PER_DEGREE)),
    guide('swDeg', div('swAng', ANGLE_UNITS_PER_DEGREE)),
    // DrawingML sweep angles describe the center ray, not the ellipse's
    // parametric angle. Resolve the ray/ellipse intersection so pie, chord,
    // and arc endpoints match the reference preview on non-circular bounds.
    guide('stDenX', cos('ry', 'stDeg')),
    guide('stDenY', sin('rx', 'stDeg')),
    guide('stRadius', div(mul('rx', 'ry'), modValue('stDenX', 'stDenY', 0))),
    guide('enDenX', cos('ry', 'enDeg')),
    guide('enDenY', sin('rx', 'enDeg')),
    guide('enRadius', div(mul('rx', 'ry'), modValue('enDenX', 'enDenY', 0))),
    guide('x1', add('cx', cos('stRadius', 'stDeg'))),
    guide('y1', add('cy', sin('stRadius', 'stDeg'))),
    guide('x2', add('cx', cos('enRadius', 'enDeg'))),
    guide('y2', add('cy', sin('enRadius', 'enDeg'))),
    guide('largeArcFlag', gt('swDeg', 180)),
    // DrawingML's arc text rectangle follows the extrema reached by the
    // authored sweep rather than the full ellipse box.
    guide('arcSweepFromStart', sub('swAng', sub(FULL_ROTATION, 'stAng'))),
    guide('arcRightEdge', ifElse('arcSweepFromStart', 'r', maxValue('x1', 'x2'))),
    guide('arcBottomSweep', sub('swAng', maxValue(sub('cd4', 'stAng'), sub(27000000, 'stAng')))),
    guide('arcBottomEdge', ifElse('arcBottomSweep', 'b', maxValue('y1', 'y2'))),
    guide('arcLeftSweep', sub('swAng', maxValue(sub('cd2', 'stAng'), sub(32400000, 'stAng')))),
    guide('arcLeftEdge', ifElse('arcLeftSweep', 'l', minValue('x1', 'x2'))),
    guide('arcTopSweep', sub('swAng', maxValue(sub('3cd4', 'stAng'), sub(37800000, 'stAng')))),
    guide('arcTopEdge', ifElse('arcTopSweep', 't', minValue('y1', 'y2')))
  ];
}

function createRegularPolygonPoints(sides: number, rotation = -90): GeometryPointSpec[] {
  return Array.from({ length: sides }, (_, index) => {
    const angle = rotation + (360 / sides) * index;
    return {
      x: add('cx', cos('cx', angle)),
      y: add('cy', sin('cy', angle))
    };
  });
}

function createRegularPolygonDefinition(sides: number, rotation = -90): PresetShapeDefinition {
  const textBounds = sides === 7
    ? { left: mul('w', 0.14), top: mul('h', 0.14), right: mul('w', 0.14), bottom: mul('h', 0.12) }
    : sides === 10 || sides === 12
      ? { left: mul('w', 0.16), top: mul('h', 0.12), right: mul('w', 0.16), bottom: mul('h', 0.12) }
      : { left: mul('w', 0.14), top: mul('h', 0.14), right: mul('w', 0.14), bottom: mul('h', 0.14) };
  return {
    textBounds,
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: createRegularPolygonPoints(sides, rotation)
      }
    ]
  };
}

function createStarDefinition(points: number, defaultAdjustment: number): PresetShapeDefinition {
  const vertices = Array.from({ length: points * 2 }, (_, index) => {
    const angle = -90 + (360 / (points * 2)) * index;
    const horizontalRadius = index % 2 === 0 ? 'cx' : 'innerRx';
    const verticalRadius = index % 2 === 0 ? 'cy' : 'innerRy';
    return {
      x: add('cx', cos(horizontalRadius, angle)),
      y: add('cy', sin(verticalRadius, angle))
    };
  });
  return {
    guides: [
      guide('adj', defaultAdjustment),
      guide('a', pin(0, 'adj', 50000)),
      guide('innerRx', div(mul('cx', 'a'), 50000)),
      guide('innerRy', div(mul('cy', 'a'), 50000))
    ],
    textBounds: { left: mul('w', 0.2), top: mul('h', 0.2), right: mul('w', 0.2), bottom: mul('h', 0.2) },
    elements: [{ kind: 'polygon', defaultJoin: 'round', points: vertices }]
  };
}

function createSunDefinition(): PresetShapeDefinition {
  const points = Array.from({ length: 32 }, (_, index) => {
    const angle = -90 + index * 11.25;
    const radius = index % 2 === 0 ? 1 : 0.76;
    return {
      x: add('cx', cos(mul('cx', radius), angle)),
      y: add('cy', sin(mul('cy', radius), angle))
    };
  });
  return {
    textBounds: { left: mul('w', 0.23), top: mul('h', 0.23), right: mul('w', 0.23), bottom: mul('h', 0.23) },
    elements: [{ kind: 'polygon', defaultJoin: 'round', points }]
  };
}

function createMoonDefinition(): PresetShapeDefinition {
  return {
    guides: [
      guide('adj', 50000),
      guide('a', pin(0, 'adj', 87500)),
      guide('g0', div(mul('ss', 'a'), 100000)),
      guide('g0w', div(mul('g0', 'w'), 'ss')),
      guide('g1', sub('ss', 'g0')),
      guide('g2', div(mul('g0', 'g0'), 'g1')),
      guide('g3', div(mul('ss', 'ss'), 'g1')),
      guide('g4', mul('g3', 2)),
      guide('g5', sub('g4', 'g2')),
      guide('g6', sub('g5', 'g0')),
      guide('g6w', div(mul('g6', 'w'), 'ss')),
      guide('g7', div('g5', 2)),
      guide('g8', sub('g7', 'g0')),
      guide('dy1', div(mul('g8', 'hd2'), 'ss')),
      guide('g10h', sub('vc', 'dy1')),
      guide('g11h', add('vc', 'dy1')),
      guide('g12', div(mul('g0', 9598), 32768)),
      guide('g12w', div(mul('g12', 'w'), 'ss')),
      guide('g13', sub('ss', 'g12')),
      guide('q1', mul('ss', 'ss')),
      guide('q2', mul('g13', 'g13')),
      guide('q3', sub('q1', 'q2')),
      guide('q4', sqrtValue('q3')),
      guide('dy4', div(mul('q4', 'hd2'), 'ss')),
      guide('g15h', sub('vc', 'dy4')),
      guide('g16h', add('vc', 'dy4')),
      guide('g17w', sub('g6w', 'g0w')),
      guide('g18w', div('g17w', 2)),
      guide('dx2p', sub(add('g0w', 'g18w'), 'w')),
      guide('dx2', sub(0, 'dx2p')),
      guide('dy2', sub(0, 'hd2')),
      guide('stAng1', at2('dx2', 'dy2')),
      guide('enAngp1', at2('dx2', 'hd2')),
      guide('enAng1', sub('enAngp1', 21600000)),
      guide('swAng1', sub('enAng1', 'stAng1'))
    ],
    textBounds: { left: 'g12w', top: 'g15h', right: sub('w', 'g0w'), bottom: sub('h', 'g16h') },
    elements: [{
      kind: 'path',
      commands: [
        { type: 'M', x: 'r', y: 'b' },
        { type: 'OA', rx: 'w', ry: 'hd2', startAngle: 'cd4', sweepAngle: 'cd2' },
        { type: 'OA', rx: 'g18w', ry: 'dy1', startAngle: 'stAng1', sweepAngle: 'swAng1' },
        { type: 'Z' }
      ]
    }]
  };
}

function createBlockArcDefinition(): PresetShapeDefinition {
  const outerStartLength = modValue('ht1', 'wt1', 0);
  const innerStartLength = modValue('ht2', 'wt2', 0);
  const outerEndLength = modValue('ht3', 'wt3', 0);
  const innerEndLength = modValue('ht4', 'wt4', 0);
  return {
    guides: [
      guide('adj1', 10800000),
      guide('adj2', 0),
      guide('adj3', 25000),
      guide('stAng', pin(0, 'adj1', 21599999)),
      guide('istAng', pin(0, 'adj2', 21599999)),
      guide('a3', pin(0, 'adj3', 50000)),
      guide('sw11', sub('istAng', 'stAng')),
      guide('sw12', add('sw11', FULL_ROTATION)),
      guide('swAng', ifElse('sw11', 'sw11', 'sw12')),
      guide('iswAng', sub(0, 'swAng')),
      guide('wt1', sin('wd2', div('stAng', ANGLE_UNITS_PER_DEGREE))),
      guide('ht1', cos('hd2', div('stAng', ANGLE_UNITS_PER_DEGREE))),
      guide('wt3', sin('wd2', div('istAng', ANGLE_UNITS_PER_DEGREE))),
      guide('ht3', cos('hd2', div('istAng', ANGLE_UNITS_PER_DEGREE))),
      guide('dx1', div(mul('wd2', 'ht1'), outerStartLength)),
      guide('dy1', div(mul('hd2', 'wt1'), outerStartLength)),
      guide('dx3', div(mul('wd2', 'ht3'), outerEndLength)),
      guide('dy3', div(mul('hd2', 'wt3'), outerEndLength)),
      guide('x1', sub('hc', 'dx1')),
      guide('y1', sub('vc', 'dy1')),
      guide('x3', sub('hc', 'dx3')),
      guide('y3', sub('vc', 'dy3')),
      guide('dr', div(mul('ss', 'a3'), 100000)),
      guide('iwd2', sub('wd2', 'dr')),
      guide('ihd2', sub('hd2', 'dr')),
      guide('wt2', sin('iwd2', div('istAng', ANGLE_UNITS_PER_DEGREE))),
      guide('ht2', cos('ihd2', div('istAng', ANGLE_UNITS_PER_DEGREE))),
      guide('wt4', sin('iwd2', div('stAng', ANGLE_UNITS_PER_DEGREE))),
      guide('ht4', cos('ihd2', div('stAng', ANGLE_UNITS_PER_DEGREE))),
      guide('dx2', div(mul('iwd2', 'ht2'), innerStartLength)),
      guide('dy2', div(mul('ihd2', 'wt2'), innerStartLength)),
      guide('dx4', div(mul('iwd2', 'ht4'), innerEndLength)),
      guide('dy4', div(mul('ihd2', 'wt4'), innerEndLength)),
      guide('x2', sub('hc', 'dx2')),
      guide('y2', sub('vc', 'dy2')),
      guide('x4', sub('hc', 'dx4')),
      guide('y4', sub('vc', 'dy4')),
      guide('sw0', sub(FULL_ROTATION, 'stAng')),
      guide('da1', sub('swAng', 'sw0')),
      guide('g1', maxValue('x1', 'x2')),
      guide('g2', maxValue('x3', 'x4')),
      guide('g3', maxValue('g1', 'g2')),
      guide('ir', ifElse('da1', 'r', 'g3')),
      guide('sw1', sub('cd4', 'stAng')),
      guide('sw2', sub(27000000, 'stAng')),
      guide('sw3', ifElse('sw1', 'sw1', 'sw2')),
      guide('da2', sub('swAng', 'sw3')),
      guide('g5', maxValue('y1', 'y2')),
      guide('g6', maxValue('y3', 'y4')),
      guide('g7', maxValue('g5', 'g6')),
      guide('ib', ifElse('da2', 'b', 'g7')),
      guide('sw4', sub('cd2', 'stAng')),
      guide('sw5', sub(32400000, 'stAng')),
      guide('sw6', ifElse('sw4', 'sw4', 'sw5')),
      guide('da3', sub('swAng', 'sw6')),
      guide('g9', minValue('x1', 'x2')),
      guide('g10', minValue('x3', 'x4')),
      guide('g11', minValue('g9', 'g10')),
      guide('il', ifElse('da3', 'l', 'g11')),
      guide('sw7', sub('3cd4', 'stAng')),
      guide('sw8', sub(37800000, 'stAng')),
      guide('sw9', ifElse('sw7', 'sw7', 'sw8')),
      guide('da4', sub('swAng', 'sw9')),
      guide('g13', minValue('y1', 'y2')),
      guide('g14', minValue('y3', 'y4')),
      guide('g15', minValue('g13', 'g14')),
      guide('it', ifElse('da4', 't', 'g15'))
    ],
    textBounds: { left: 'il', top: 'it', right: sub('w', 'ir'), bottom: sub('h', 'ib') },
    elements: [{
      kind: 'path',
      commands: [
        { type: 'M', x: 'x1', y: 'y1' },
        { type: 'OA', rx: 'wd2', ry: 'hd2', startAngle: 'stAng', sweepAngle: 'swAng' },
        { type: 'L', x: 'x2', y: 'y2' },
        { type: 'OA', rx: 'iwd2', ry: 'ihd2', startAngle: 'istAng', sweepAngle: 'iswAng' },
        { type: 'Z' }
      ]
    }]
  };
}

function createCurvedRightArrowGuides(): GeometryGuide[] {
  return [
    guide('adj1', 25000),
    guide('adj2', 50000),
    guide('adj3', 25000),
    guide('maxAdj2', div(mul(50000, 'h'), 'ss')),
    guide('a2', pin(0, 'adj2', 'maxAdj2')),
    guide('a1', pin(0, 'adj1', 'a2')),
    guide('th', div(mul('ss', 'a1'), 100000)),
    guide('aw', div(mul('ss', 'a2'), 100000)),
    guide('q1', div(add('th', 'aw'), 4)),
    guide('hR', sub('hd2', 'q1')),
    guide('q7', mul('hR', 2)),
    guide('q8', mul('q7', 'q7')),
    guide('q9', mul('th', 'th')),
    guide('q10', sub('q8', 'q9')),
    guide('q11', sqrtValue('q10')),
    guide('idx', div(mul('q11', 'w'), 'q7')),
    guide('maxAdj3', div(mul(100000, 'idx'), 'ss')),
    guide('a3', pin(0, 'adj3', 'maxAdj3')),
    guide('ah', div(mul('ss', 'a3'), 100000)),
    guide('y3', add('hR', 'th')),
    guide('q2', mul('w', 'w')),
    guide('q3', mul('ah', 'ah')),
    guide('q4', sub('q2', 'q3')),
    guide('q5', sqrtValue('q4')),
    guide('dy', div(mul('q5', 'hR'), 'w')),
    guide('y5', add('hR', 'dy')),
    guide('y7', add('y3', 'dy')),
    guide('q6', sub('aw', 'th')),
    guide('dh', div('q6', 2)),
    guide('y4', sub('y5', 'dh')),
    guide('y8', add('y7', 'dh')),
    guide('aw2', div('aw', 2)),
    guide('y6', sub('b', 'aw2')),
    guide('x1', sub('r', 'ah'))
  ];
}

function createCurvedLeftArrowGuides(): GeometryGuide[] {
  return [
    guide('adj1', 25000),
    guide('adj2', 50000),
    guide('adj3', 25000),
    guide('maxAdj2', div(mul(50000, 'h'), 'ss')),
    guide('a2', pin(0, 'adj2', 'maxAdj2')),
    guide('a1', pin(0, 'adj1', 'a2')),
    guide('th', div(mul('ss', 'a1'), 100000)),
    guide('aw', div(mul('ss', 'a2'), 100000)),
    guide('q1', div(add('th', 'aw'), 4)),
    guide('hR', sub('hd2', 'q1')),
    guide('q7', mul('hR', 2)),
    guide('q8', mul('q7', 'q7')),
    guide('q9', mul('th', 'th')),
    guide('q10', sub('q8', 'q9')),
    guide('q11', sqrtValue('q10')),
    guide('idx', div(mul('q11', 'w'), 'q7')),
    guide('maxAdj3', div(mul(100000, 'idx'), 'ss')),
    guide('a3', pin(0, 'adj3', 'maxAdj3')),
    guide('ah', div(mul('ss', 'a3'), 100000)),
    guide('y3', add('hR', 'th')),
    guide('q2', mul('w', 'w')),
    guide('q3', mul('ah', 'ah')),
    guide('q4', sub('q2', 'q3')),
    guide('q5', sqrtValue('q4')),
    guide('dy', div(mul('q5', 'hR'), 'w')),
    guide('y5', add('hR', 'dy')),
    guide('y7', add('y3', 'dy')),
    guide('q6', sub('aw', 'th')),
    guide('dh', div('q6', 2)),
    guide('y4', sub('y5', 'dh')),
    guide('y8', add('y7', 'dh')),
    guide('aw2', div('aw', 2)),
    guide('y6', sub('b', 'aw2')),
    guide('x1', add('l', 'ah')),
    guide('outerInset', mul('th', 0.42)),
    guide('outerX', sub('r', 'outerInset')),
    guide('innerY', sub('y3', mul('th', 0.38))),
    guide('curveEndX', add('x1', mul('th', 0.28))),
    guide('curveEndY', sub('y8', mul('th', 0.68))),
    guide('swAng', at2('ah', 'dy')),
    guide('ix', add('l', 'idx')),
    guide('iy', div(add('hR', 'y3'), 2)),
    guide('q12', div('th', 2)),
    guide('dang2', at2('idx', 'q12')),
    guide('swAng2', sub('dang2', 'swAng')),
    guide('swAng3', sub('swAng', 'dang2')),
    guide('stAng3', sub(0, 'dang2'))
  ];
}

function createCurvedUpArrowGuides(): GeometryGuide[] {
  return [
    guide('adj1', 26000),
    guide('adj2', 50000),
    guide('maxAdj2', div(mul(50000, 'w'), 'ss')),
    guide('a2', pin(0, 'adj2', 'maxAdj2')),
    guide('a1', pin(0, 'adj1', 'a2')),
    guide('th', div(mul('ss', 'a1'), 100000)),
    guide('aw', div(mul('ss', 'a2'), 100000)),
    guide('arcX', sub('wd2', div(add('th', 'aw'), 4))),
    guide('bandX', add('arcX', 'th')),
    guide('headBaseX', sub('w', 'aw')),
    guide('headJoinX', sub('w', div(add('aw', 'th'), 2))),
    guide('headOuterX', sub('w', 'th')),
    guide('rightArcEndX', sub('w', div('th', 2))),
    guide('barY', sub('h', 'th'))
  ];
}

function createCurvedDownArrowGuides(): GeometryGuide[] {
  return [
    guide('adj1', 26000),
    guide('adj2', 50000),
    guide('maxAdj2', div(mul(50000, 'w'), 'ss')),
    guide('a2', pin(0, 'adj2', 'maxAdj2')),
    guide('a1', pin(0, 'adj1', 'a2')),
    guide('th', div(mul('ss', 'a1'), 100000)),
    guide('aw', div(mul('ss', 'a2'), 100000)),
    guide('arcX', sub('wd2', div(add('th', 'aw'), 4))),
    guide('bandX', add('arcX', 'th')),
    guide('headBaseX', sub('w', 'aw')),
    guide('headJoinX', sub('w', div(add('aw', 'th'), 2))),
    guide('headOuterX', sub('w', 'th')),
    guide('rightArcEndX', sub('w', div('th', 2))),
    guide('barY', sub('h', 'th'))
  ];
}

function createVerticalArrowCallout(down: boolean): PresetShapeDefinition {
  const arrow: GeometryPointSpec[] = [
    { x: 'shaftRight', y: 'bodyEdge' },
    { x: 'shaftRight', y: 'headBase' },
    { x: 'headRight', y: 'headBase' },
    { x: 'hc', y: down ? 'b' : 't' },
    { x: 'headLeft', y: 'headBase' },
    { x: 'shaftLeft', y: 'headBase' },
    { x: 'shaftLeft', y: 'bodyEdge' }
  ];
  const left = { x: 'l', y: 'bodyEdge' }, right = { x: 'r', y: 'bodyEdge' };
  return {
    guides: [
      guide('adj1', 25000), guide('adj2', 25000), guide('adj3', 25000), guide('adj4', 64977),
      guide('a2', pin(0, 'adj2', div(mul(50000, 'w'), 'ss'))),
      guide('a1', pin(0, 'adj1', mul('a2', 2))),
      guide('a3', pin(0, 'adj3', div(mul(100000, 'h'), 'ss'))),
      guide('headHeight', div(mul('ss', 'a3'), 100000)),
      guide('a4', pin(0, 'adj4', sub(100000, div(mul('ss', 'a3'), 'h')))),
      guide('bodyHeight', div(mul('h', 'a4'), 100000)),
      guide('halfHead', div(mul('ss', 'a2'), 100000)),
      guide('halfShaft', div(mul('ss', 'a1'), 200000)),
      guide('headLeft', sub('hc', 'halfHead')),
      guide('headRight', add('hc', 'halfHead')),
      guide('shaftLeft', sub('hc', 'halfShaft')),
      guide('shaftRight', add('hc', 'halfShaft')),
      guide('headBase', down ? sub('b', 'headHeight') : 'headHeight'),
      guide('bodyEdge', down ? 'bodyHeight' : sub('b', 'bodyHeight'))
    ],
    textBounds: { left: 0, right: 0, top: down ? 0 : 'bodyEdge', bottom: down ? sub('b', 'bodyEdge') : 0 },
    elements: [{
      kind: 'polygon',
      defaultJoin: 'round',
      coerceMiterJoin: 'round',
      points: down
        ? [{ x: 'l', y: 't' }, { x: 'r', y: 't' }, right, ...arrow, left]
        : [left, ...arrow.reverse(), right, { x: 'r', y: 'b' }, { x: 'l', y: 'b' }]
    }]
  };
}

function wedgeTipGuides(): GeometryGuide[] {
  return [
    guide('adj1', -20833), guide('adj2', 62500),
    guide('tipX', add('hc', div(mul('w', 'adj1'), 100000))),
    guide('tipY', add('vc', div(mul('h', 'adj2'), 100000)))
  ];
}

function createRectangularWedge(rounded: boolean): PresetShapeDefinition {
  const absolute = (name: string) => maxValue(name, sub(0, name));
  const positiveX = gt('adj1', 0), positiveY = gt('adj2', 0);
  const guides = [
    ...wedgeTipGuides(),
    // Compare the adjustments in normalized shape space to select the attachment edge.
    guide('vertical', gt(absolute('adj2'), absolute('adj1'))),
    guide('x1', div(mul('w', ifElse(positiveX, 7, 2)), 12)),
    guide('x2', div(mul('w', ifElse(positiveX, 10, 5)), 12)),
    guide('y1', div(mul('h', ifElse(positiveY, 7, 2)), 12)),
    guide('y2', div(mul('h', ifElse(positiveY, 10, 5)), 12))
  ];
  if (rounded) guides.push(
    guide('adj3', 16667), guide('radius', div(mul('ss', 'adj3'), 100000)),
    guide('inset', div(mul('radius', 29289), 100000))
  );
  const inset = rounded ? 'inset' : 0;
  const line = (x: GeometryValue, y: GeometryValue): GeometryPathCommand => ({ type: 'L', x, y });
  const tip = (condition: GeometryValue, x: string, y: string) => line(
    ifElse(condition, 'tipX', x), ifElse(condition, 'tipY', y));
  const arc = (startAngle: GeometryValue): GeometryPathCommand => ({
    type: 'OA', rx: 'radius', ry: 'radius', startAngle, sweepAngle: 'cd4'
  });
  return { guides, textBounds: { left: inset, top: inset, right: inset, bottom: inset }, elements: [{
    kind: 'path', commands: [
      { type: 'M', x: 'l', y: rounded ? 'radius' : 't' }, ...(rounded ? [arc('cd2')] : []),
      line('x1', 't'), tip(ifElse('vertical', ifElse(positiveY, 0, 1), 0), 'x1', 't'), line('x2', 't'),
      ...(rounded ? [line(sub('r', 'radius'), 't'), arc('3cd4')] : [line('r', 't')]),
      line('r', 'y1'), tip(ifElse('vertical', 0, positiveX), 'r', 'y1'), line('r', 'y2'),
      ...(rounded ? [line('r', sub('b', 'radius')), arc(0)] : [line('r', 'b')]),
      line('x2', 'b'), tip(ifElse('vertical', positiveY, 0), 'x1', 'b'), line('x1', 'b'),
      ...(rounded ? [line('radius', 'b'), arc('cd4')] : [line('l', 'b')]),
      line('l', 'y2'), tip(ifElse('vertical', 0, ifElse(positiveX, 0, 1)), 'l', 'y1'), line('l', 'y1'),
      { type: 'Z' }
    ]
  }] };
}

export const presetShapeDefinitions: Partial<Record<PresetShapeType, PresetShapeDefinition>> = {
  snip1Rect: {
    guides: [guide('adj', 18000), guide('a', pin(0, 'adj', 50000)), guide('cut', div(mul('ss', 'a'), 100000))],
    textBounds: {
      left: 0,
      top: 0,
      right: 0,
      bottom: 0
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        lineJoin: 'round',
        commands: [
          { type: 'M', x: 0, y: 0 },
          { type: 'H', x: sub('w', 'cut') },
          { type: 'L', x: 'w', y: 'cut' },
          { type: 'V', y: 'h' },
          { type: 'H', x: 0 },
          { type: 'Z' }
        ]
      }
    ]
  },
  snip2SameRect: {
    guides: [
      guide('adj1', 18000),
      guide('adj2', 18000),
      guide('a1', pin(0, 'adj1', 50000)),
      guide('a2', pin(0, 'adj2', 50000)),
      guide('cutTop', div(mul('ss', 'a1'), 100000)),
      guide('cutBottom', div(mul('ss', 'a2'), 100000)),
      guide('maxCut', ifElse(gt('cutTop', 'cutBottom'), 'cutTop', 'cutBottom'))
    ],
    textBounds: {
      left: 0,
      top: 0,
      right: 0,
      bottom: 0
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'cutTop', y: 0 },
          { type: 'H', x: sub('w', 'cutTop') },
          { type: 'L', x: 'w', y: 'cutTop' },
          { type: 'V', y: sub('h', 'cutBottom') },
          { type: 'L', x: sub('w', 'cutBottom'), y: 'h' },
          { type: 'H', x: 'cutBottom' },
          { type: 'L', x: 0, y: sub('h', 'cutBottom') },
          { type: 'V', y: 'cutTop' },
          { type: 'Z' }
        ]
      }
    ]
  },
  snip2DiagRect: {
    guides: [
      guide('adj1', 18000),
      guide('adj2', 18000),
      guide('a1', pin(0, 'adj1', 50000)),
      guide('a2', pin(0, 'adj2', 50000)),
      guide('cutTop', div(mul('ss', 'a1'), 100000)),
      guide('cutBottom', div(mul('ss', 'a2'), 100000)),
      guide('maxCut', ifElse(gt('cutTop', 'cutBottom'), 'cutTop', 'cutBottom'))
    ],
    textBounds: {
      left: 0,
      top: 0,
      right: 0,
      bottom: 0
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'cutTop', y: 0 },
          { type: 'H', x: sub('w', 'cutBottom') },
          { type: 'L', x: 'w', y: 'cutBottom' },
          { type: 'V', y: sub('h', 'cutTop') },
          { type: 'L', x: sub('w', 'cutTop'), y: 'h' },
          { type: 'H', x: 'cutBottom' },
          { type: 'L', x: 0, y: sub('h', 'cutBottom') },
          { type: 'V', y: 'cutTop' },
          { type: 'Z' }
        ]
      }
    ]
  },
  snipRoundRect: {
    guides: [
      guide('adj1', 18000),
      guide('adj2', 18000),
      guide('a1', pin(0, 'adj1', 50000)),
      guide('a2', pin(0, 'adj2', 50000)),
      guide('radius', div(mul('ss', 'a1'), 100000)),
      guide('cut', div(mul('ss', 'a2'), 100000)),
      guide('curveInset', div(mul('radius', 29289), 100000))
    ],
    textBounds: {
      left: 0,
      top: 0,
      right: 0,
      bottom: 0
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'radius', y: 0 },
          { type: 'H', x: sub('w', 'cut') },
          { type: 'L', x: 'w', y: 'cut' },
          { type: 'V', y: 'h' },
          { type: 'H', x: 0 },
          { type: 'V', y: 'radius' },
          { type: 'A', rx: 'radius', ry: 'radius', sweep: true, x: 'radius', y: 0 },
          { type: 'Z' }
        ]
      }
    ]
  },
  round1Rect: {
    guides: [
      guide('adj', 18000),
      guide('a', pin(0, 'adj', 50000)),
      guide('radius', div(mul('ss', 'a'), 100000)),
      guide('curveInset', div(mul('radius', 29289), 100000))
    ],
    textBounds: {
      left: 0,
      top: 0,
      right: 0,
      bottom: 0
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 0, y: 0 },
          { type: 'H', x: sub('w', 'radius') },
          { type: 'A', rx: 'radius', ry: 'radius', sweep: true, x: 'w', y: 'radius' },
          { type: 'V', y: 'h' },
          { type: 'H', x: 0 },
          { type: 'Z' }
        ]
      }
    ]
  },
  round2SameRect: {
    guides: [
      guide('adj1', 18000),
      guide('adj2', 0),
      guide('a1', pin(0, 'adj1', 50000)),
      guide('a2', pin(0, 'adj2', 50000)),
      guide('radiusTop', div(mul('ss', 'a1'), 100000)),
      guide('radiusBottom', div(mul('ss', 'a2'), 100000)),
      guide('topCurveInset', div(mul('radiusTop', 29289), 100000)),
      guide('bottomCurveInset', div(mul('radiusBottom', 29289), 100000)),
      guide('maxCurveInset', ifElse(gt('radiusTop', 'radiusBottom'), 'topCurveInset', 'bottomCurveInset'))
    ],
    textBounds: {
      left: 0,
      top: 0,
      right: 0,
      bottom: 0
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'radiusTop', y: 0 },
          { type: 'H', x: sub('w', 'radiusTop') },
          { type: 'A', rx: 'radiusTop', ry: 'radiusTop', sweep: true, x: 'w', y: 'radiusTop' },
          { type: 'V', y: sub('h', 'radiusBottom') },
          {
            type: 'A',
            rx: 'radiusBottom',
            ry: 'radiusBottom',
            sweep: true,
            x: sub('w', 'radiusBottom'),
            y: 'h'
          },
          { type: 'H', x: 'radiusBottom' },
          { type: 'A', rx: 'radiusBottom', ry: 'radiusBottom', sweep: true, x: 0, y: sub('h', 'radiusBottom') },
          { type: 'V', y: 'radiusTop' },
          { type: 'A', rx: 'radiusTop', ry: 'radiusTop', sweep: true, x: 'radiusTop', y: 0 },
          { type: 'Z' }
        ]
      }
    ]
  },
  round2DiagRect: {
    guides: [
      guide('adj1', 18000),
      guide('adj2', 18000),
      guide('a1', pin(0, 'adj1', 50000)),
      guide('a2', pin(0, 'adj2', 50000)),
      guide('radiusTop', div(mul('ss', 'a1'), 100000)),
      guide('radiusBottom', div(mul('ss', 'a2'), 100000)),
      guide('topCurveInset', div(mul('radiusTop', 29289), 100000)),
      guide('bottomCurveInset', div(mul('radiusBottom', 29289), 100000)),
      guide('maxCurveInset', ifElse(gt('radiusTop', 'radiusBottom'), 'topCurveInset', 'bottomCurveInset'))
    ],
    textBounds: {
      left: 0,
      top: 0,
      right: 0,
      bottom: 0
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'radiusTop', y: 0 },
          { type: 'H', x: sub('w', 'radiusBottom') },
          { type: 'A', rx: 'radiusBottom', ry: 'radiusBottom', sweep: true, x: 'w', y: 'radiusBottom' },
          { type: 'V', y: sub('h', 'radiusTop') },
          { type: 'A', rx: 'radiusTop', ry: 'radiusTop', sweep: true, x: sub('w', 'radiusTop'), y: 'h' },
          { type: 'H', x: 'radiusBottom' },
          { type: 'A', rx: 'radiusBottom', ry: 'radiusBottom', sweep: true, x: 0, y: sub('h', 'radiusBottom') },
          { type: 'V', y: 'radiusTop' },
          { type: 'A', rx: 'radiusTop', ry: 'radiusTop', sweep: true, x: 'radiusTop', y: 0 },
          { type: 'Z' }
        ]
      }
    ]
  },
  cloud: {
    textBounds: {
      left: mul('w', 0.14),
      top: mul('h', 0.18),
      right: mul('w', 0.14),
      bottom: mul('h', 0.16)
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          {
            type: 'M',
            x: mul('w', 0.18),
            y: mul('h', 0.72)
          },
          {
            type: 'C',
            x1: mul('w', 0.08),
            y1: mul('h', 0.72),
            x2: 0,
            y2: mul('h', 0.63),
            x: 0,
            y: mul('h', 0.52)
          },
          {
            type: 'C',
            x1: 0,
            y1: mul('h', 0.4),
            x2: mul('w', 0.1),
            y2: mul('h', 0.31),
            x: mul('w', 0.22),
            y: mul('h', 0.33)
          },
          {
            type: 'C',
            x1: mul('w', 0.24),
            y1: mul('h', 0.18),
            x2: mul('w', 0.38),
            y2: mul('h', 0.06),
            x: mul('w', 0.53),
            y: mul('h', 0.08)
          },
          {
            type: 'C',
            x1: mul('w', 0.61),
            y1: mul('h', 0.01),
            x2: mul('w', 0.76),
            y2: mul('h', 0.04),
            x: mul('w', 0.82),
            y: mul('h', 0.15)
          },
          {
            type: 'C',
            x1: mul('w', 0.95),
            y1: mul('h', 0.14),
            x2: 'w',
            y2: mul('h', 0.26),
            x: mul('w', 0.97),
            y: mul('h', 0.37)
          },
          {
            type: 'C',
            x1: mul('w', 1.05),
            y1: mul('h', 0.43),
            x2: mul('w', 1.03),
            y2: mul('h', 0.58),
            x: mul('w', 0.91),
            y: mul('h', 0.63)
          },
          {
            type: 'C',
            x1: mul('w', 0.9),
            y1: mul('h', 0.76),
            x2: mul('w', 0.76),
            y2: mul('h', 0.85),
            x: mul('w', 0.62),
            y: mul('h', 0.8)
          },
          {
            type: 'C',
            x1: mul('w', 0.54),
            y1: mul('h', 0.91),
            x2: mul('w', 0.36),
            y2: mul('h', 0.93),
            x: mul('w', 0.28),
            y: mul('h', 0.83)
          },
          {
            type: 'C',
            x1: mul('w', 0.18),
            y1: mul('h', 0.86),
            x2: mul('w', 0.11),
            y2: mul('h', 0.81),
            x: mul('w', 0.18),
            y: mul('h', 0.72)
          },
          {
            type: 'Z'
          }
        ]
      }
    ]
  },
  plaque: {
    guides: [
      guide('left', mul('w', 0.18)),
      guide('right', mul('w', 0.82)),
      guide('topInset', mul('h', 0.14)),
      guide('sideInset', mul('w', 0.14)),
      guide('upper', mul('h', 0.32)),
      guide('lower', mul('h', 0.68)),
      guide('innerRight', sub('w', 'sideInset')),
      guide('bottomInset', sub('h', 'topInset'))
    ],
    textBounds: {
      left: 'sideInset',
      top: 'topInset',
      right: 'sideInset',
      bottom: 'topInset'
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          {
            type: 'M',
            x: 'left',
            y: 0
          },
          {
            type: 'Q',
            x1: 'cx',
            y1: 'topInset',
            x: 'right',
            y: 0
          },
          {
            type: 'Q',
            x1: 'w',
            y1: mul('h', 0.18),
            x: 'w',
            y: 'upper'
          },
          {
            type: 'Q',
            x1: 'innerRight',
            y1: 'cy',
            x: 'w',
            y: 'lower'
          },
          {
            type: 'Q',
            x1: 'w',
            y1: mul('h', 0.82),
            x: 'right',
            y: 'h'
          },
          {
            type: 'Q',
            x1: 'cx',
            y1: 'bottomInset',
            x: 'left',
            y: 'h'
          },
          {
            type: 'Q',
            x1: 0,
            y1: mul('h', 0.82),
            x: 0,
            y: 'lower'
          },
          {
            type: 'Q',
            x1: 'sideInset',
            y1: 'cy',
            x: 0,
            y: 'upper'
          },
          {
            type: 'Q',
            x1: 0,
            y1: mul('h', 0.18),
            x: 'left',
            y: 0
          },
          {
            type: 'Z'
          }
        ]
      }
    ]
  },
  can: {
    guides: [
      guide('adj', 25000),
      guide('maxAdj', div(mul(50000, 'h'), 'ss')),
      guide('a', pin(0, 'adj', 'maxAdj')),
      guide('y1', div(mul('ss', 'a'), 200000)),
      guide('y2', add('y1', 'y1')),
      guide('y3', sub('b', 'y1'))
    ],
    textBounds: {
      left: 'l',
      top: 'y2',
      right: 'l',
      bottom: sub('h', 'y3')
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'l', y: 'y1' },
          { type: 'L', x: 'l', y: 'y3' },
          { type: 'A', rx: 'wd2', ry: 'y1', rotation: 0, largeArc: false, sweep: false, x: 'r', y: 'y3' },
          { type: 'L', x: 'r', y: 'y1' },
          { type: 'A', rx: 'wd2', ry: 'y1', rotation: 0, largeArc: false, sweep: true, x: 'l', y: 'y1' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'ellipse',
        fill: 'lightenMore',
        cx: 'hc',
        cy: 'y1',
        rx: 'wd2',
        ry: 'y1',
        defaultJoin: 'round'
      }
    ]
  },
  pie: {
    guides: createEllipticalSweepGuides(0, 16200000),
    textBounds: {
      left: mul('w', 0.146447),
      top: mul('h', 0.265625),
      right: mul('w', 0.146447),
      bottom: mul('h', 0.265625)
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          {
            type: 'M',
            x: 'x1',
            y: 'y1'
          },
          {
            type: 'A',
            rx: 'rx',
            ry: 'ry',
            rotation: 0,
            largeArc: 'largeArcFlag',
            sweep: true,
            x: 'x2',
            y: 'y2'
          },
          {
            type: 'L',
            x: 'cx',
            y: 'cy'
          },
          {
            type: 'Z'
          }
        ]
      }
    ]
  },
  chord: {
    guides: createEllipticalSweepGuides(2700000, 16200000),
    textBounds: {
      left: mul('w', 0.146447),
      top: mul('h', 0.265625),
      right: mul('w', 0.146447),
      bottom: mul('h', 0.265625)
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          {
            type: 'M',
            x: 'x1',
            y: 'y1'
          },
          {
            type: 'A',
            rx: 'rx',
            ry: 'ry',
            rotation: 0,
            largeArc: 'largeArcFlag',
            sweep: true,
            x: 'x2',
            y: 'y2'
          },
          {
            type: 'Z'
          }
        ]
      }
    ]
  },
  donut: {
    guides: [
      guide('adj', 21000),
      guide('a', pin(0, 'adj', 50000)),
      guide('outerX', div('w', 2)),
      guide('outerY', div('h', 2)),
      guide('dr', div(mul('ss', 'a'), 100000)),
      guide('innerX', sub('outerX', 'dr')),
      guide('innerY', sub('outerY', 'dr')),
      guide('leftOuterX', sub('cx', 'outerX')),
      guide('rightOuterX', add('cx', 'outerX')),
      guide('leftInnerX', sub('cx', 'innerX')),
      guide('rightInnerX', add('cx', 'innerX'))
    ],
    textBounds: {
      left: mul('w', 0.18),
      top: mul('h', 0.18),
      right: mul('w', 0.18),
      bottom: mul('h', 0.18)
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        fillRule: 'evenodd',
        clipRule: 'evenodd',
        commands: [
          {
            type: 'M',
            x: 'rightOuterX',
            y: 'cy'
          },
          {
            type: 'A',
            rx: 'outerX',
            ry: 'outerY',
            rotation: 0,
            largeArc: true,
            sweep: true,
            x: 'leftOuterX',
            y: 'cy'
          },
          {
            type: 'A',
            rx: 'outerX',
            ry: 'outerY',
            rotation: 0,
            largeArc: true,
            sweep: true,
            x: 'rightOuterX',
            y: 'cy'
          },
          {
            type: 'Z'
          },
          {
            type: 'M',
            x: 'rightInnerX',
            y: 'cy'
          },
          {
            type: 'A',
            rx: 'innerX',
            ry: 'innerY',
            rotation: 0,
            largeArc: true,
            sweep: false,
            x: 'leftInnerX',
            y: 'cy'
          },
          {
            type: 'A',
            rx: 'innerX',
            ry: 'innerY',
            rotation: 0,
            largeArc: true,
            sweep: false,
            x: 'rightInnerX',
            y: 'cy'
          },
          {
            type: 'Z'
          }
        ]
      }
    ]
  },
  arc: {
    guides: createEllipticalSweepGuides(16200000, 0),
    textBounds: {
      left: 'arcLeftEdge',
      top: 'arcTopEdge',
      right: sub('w', 'arcRightEdge'),
      bottom: sub('h', 'arcBottomEdge')
    },
    elements: [
      {
        kind: 'path',
        fill: 'none',
        defaultJoin: 'round',
        commands: [
          {
            type: 'M',
            x: 'x1',
            y: 'y1'
          },
          {
            type: 'A',
            rx: 'rx',
            ry: 'ry',
            rotation: 0,
            largeArc: 'largeArcFlag',
            sweep: true,
            x: 'x2',
            y: 'y2'
          }
        ]
      }
    ]
  },
  leftCircularArrow: {
    guides: [
      guide('adj1', 21000),
      guide('adj2', -2400000),
      guide('adj3', 13200000),
      guide('adj4', 1200000),
      guide('adj5', 2000),
      guide('a1', pin(0, 'adj1', 25000)),
      guide('a5', pin(0, 'adj5', 25000)),
      guide('band', div(mul('ss', 'a1'), 100000)),
      guide('tipExtend', div(mul('ss', 'a5'), 100000)),
      guide('stAng', pin(0, 'adj4', MAX_ROTATION)),
      guide('enAng', pin(0, 'adj3', MAX_ROTATION)),
      guide('rawSwAng', sub('enAng', 'stAng')),
      guide('swAng', ifElse(gt('rawSwAng', 0), 'rawSwAng', add('rawSwAng', FULL_ROTATION))),
      guide('outerX', div('w', 2)),
      guide('outerY', div('h', 2)),
      guide('innerX', sub('outerX', 'band')),
      guide('innerY', sub('outerY', 'band')),
      guide('stDeg', div('stAng', ANGLE_UNITS_PER_DEGREE)),
      guide('enDeg', div('enAng', ANGLE_UNITS_PER_DEGREE)),
      guide('swDeg', div('swAng', ANGLE_UNITS_PER_DEGREE)),
      guide('largeArcFlag', gt('swDeg', 180)),
      guide('outerStartX', add('cx', cos('outerX', 'stDeg'))),
      guide('outerStartY', add('cy', sin('outerY', 'stDeg'))),
      guide('outerEndX', add('cx', cos('outerX', 'enDeg'))),
      guide('outerEndY', add('cy', sin('outerY', 'enDeg'))),
      guide('innerEndX', add('cx', cos('innerX', 'enDeg'))),
      guide('innerEndY', add('cy', sin('innerY', 'enDeg'))),
      guide('innerStartX', add('cx', cos('innerX', 'stDeg'))),
      guide('innerStartY', add('cy', sin('innerY', 'stDeg'))),
      guide('tipAng', add('enAng', 'adj2')),
      guide('tipDeg', div('tipAng', ANGLE_UNITS_PER_DEGREE)),
      guide('tipRx', add('outerX', 'tipExtend')),
      guide('tipRy', add('outerY', 'tipExtend')),
      guide('tipX', add('cx', cos('tipRx', 'tipDeg'))),
      guide('tipY', add('cy', sin('tipRy', 'tipDeg')))
    ],
    textBounds: {
      left: mul('w', 0.18),
      top: mul('h', 0.2),
      right: mul('w', 0.18),
      bottom: mul('h', 0.18)
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          {
            type: 'M',
            x: 'outerStartX',
            y: 'outerStartY'
          },
          {
            type: 'A',
            rx: 'outerX',
            ry: 'outerY',
            rotation: 0,
            largeArc: 'largeArcFlag',
            sweep: true,
            x: 'outerEndX',
            y: 'outerEndY'
          },
          {
            type: 'L',
            x: 'innerEndX',
            y: 'innerEndY'
          },
          {
            type: 'A',
            rx: 'innerX',
            ry: 'innerY',
            rotation: 0,
            largeArc: 'largeArcFlag',
            sweep: false,
            x: 'innerStartX',
            y: 'innerStartY'
          },
          {
            type: 'Z'
          }
        ]
      },
      {
        kind: 'polygon',
        defaultJoin: 'round',
        lineJoin: 'round',
        points: [
          {
            x: 'outerEndX',
            y: 'outerEndY'
          },
          {
            x: 'tipX',
            y: 'tipY'
          },
          {
            x: 'innerEndX',
            y: 'innerEndY'
          }
        ]
      }
    ]
  },
  curvedRightArrow: {
    guides: createCurvedRightArrowGuides(),
    elements: [
      {
        kind: 'path',
        fill: 'darkenLess',
        defaultJoin: 'round',
        lineJoin: 'round',
        stroke: 'none',
        applyLineStyles: false,
        commands: [
          { type: 'M', x: 'r', y: 't' },
          { type: 'A', rx: 'w', ry: 'hR', sweep: false, x: 'l', y: 'hR' },
          { type: 'L', x: 'l', y: 'y3' },
          { type: 'A', rx: 'w', ry: 'hR', sweep: true, x: 'r', y: 'th' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        defaultJoin: 'round',
        lineJoin: 'round',
        stroke: 'none',
        applyLineStyles: false,
        commands: [
          { type: 'M', x: 'l', y: 'hR' },
          { type: 'A', rx: 'w', ry: 'hR', sweep: false, x: 'x1', y: 'y5' },
          { type: 'L', x: 'x1', y: 'y4' },
          { type: 'L', x: 'r', y: 'y6' },
          { type: 'L', x: 'x1', y: 'b' },
          { type: 'L', x: 'x1', y: 'y8' },
          { type: 'A', rx: 'w', ry: 'hR', sweep: true, x: 'l', y: 'y3' },
          { type: 'Z' }
        ]
      }
    ]
  },
  curvedLeftArrow: {
    guides: createCurvedLeftArrowGuides(),
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        lineJoin: 'round',
        stroke: 'none',
        applyLineStyles: false,
        commands: [
          { type: 'M', x: 'l', y: 'y6' },
          { type: 'L', x: 'x1', y: 'y4' },
          { type: 'L', x: 'x1', y: 'y5' },
          { type: 'A', rx: 'w', ry: 'hR', sweep: false, x: 'outerX', y: 'hR' },
          { type: 'L', x: 'outerX', y: 'innerY' },
          { type: 'A', rx: 'w', ry: 'hR', sweep: true, x: 'curveEndX', y: 'curveEndY' },
          { type: 'L', x: 'x1', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'darkenLess',
        defaultJoin: 'round',
        lineJoin: 'round',
        stroke: 'none',
        applyLineStyles: false,
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'A', rx: 'w', ry: 'hR', sweep: true, x: 'outerX', y: 'hR' },
          { type: 'L', x: 'outerX', y: 'innerY' },
          { type: 'A', rx: 'w', ry: 'hR', sweep: false, x: 'l', y: 'th' },
          { type: 'Z' }
        ]
      }
    ]
  },
  curvedUpArrow: {
    guides: createCurvedUpArrowGuides(),
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        lineJoin: 'round',
        stroke: 'none',
        applyLineStyles: false,
        commands: [
          { type: 'M', x: 'headOuterX', y: 't' },
          { type: 'L', x: 'headBaseX', y: 'th' },
          { type: 'L', x: 'headJoinX', y: 'th' },
          { type: 'A', rx: 'arcX', ry: 'h', sweep: true, x: 'arcX', y: 'h' },
          { type: 'L', x: 'bandX', y: 'h' },
          { type: 'A', rx: 'arcX', ry: 'h', sweep: false, x: 'rightArcEndX', y: 'th' },
          { type: 'L', x: 'w', y: 'th' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'darkenLess',
        defaultJoin: 'round',
        lineJoin: 'round',
        stroke: 'none',
        applyLineStyles: false,
        commands: [
          { type: 'M', x: 'th', y: 't' },
          { type: 'L', x: 'l', y: 't' },
          { type: 'A', rx: 'arcX', ry: 'h', sweep: false, x: 'arcX', y: 'h' },
          { type: 'L', x: 'bandX', y: 'h' },
          { type: 'A', rx: 'arcX', ry: 'h', sweep: true, x: 'th', y: 't' },
          { type: 'Z' }
        ]
      }
    ]
  },
  curvedDownArrow: {
    guides: createCurvedDownArrowGuides(),
    elements: [
      {
        kind: 'path',
        fill: 'darkenLess',
        defaultJoin: 'round',
        lineJoin: 'round',
        stroke: 'none',
        applyLineStyles: false,
        commands: [
          { type: 'M', x: 'l', y: 'b' },
          { type: 'L', x: 'th', y: 'b' },
          { type: 'A', rx: 'arcX', ry: 'h', sweep: true, x: 'bandX', y: 't' },
          { type: 'L', x: 'arcX', y: 't' },
          { type: 'A', rx: 'arcX', ry: 'h', sweep: false, x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        defaultJoin: 'round',
        lineJoin: 'round',
        stroke: 'none',
        applyLineStyles: false,
        commands: [
          { type: 'M', x: 'headOuterX', y: 'b' },
          { type: 'L', x: 'headBaseX', y: 'barY' },
          { type: 'L', x: 'headJoinX', y: 'barY' },
          { type: 'A', rx: 'arcX', ry: 'h', sweep: false, x: 'arcX', y: 't' },
          { type: 'L', x: 'bandX', y: 't' },
          { type: 'A', rx: 'arcX', ry: 'h', sweep: true, x: 'rightArcEndX', y: 'barY' },
          { type: 'L', x: 'w', y: 'barY' },
          { type: 'Z' }
        ]
      }
    ]
  },
  smileyFace: {
    textBounds: {
      left: mul('w', 0.14),
      top: mul('h', 0.18),
      right: mul('w', 0.14),
      bottom: mul('h', 0.16)
    },
    guides: [
      guide('adj', 4653),
      guide('a', pin(-4653, 'adj', 4653)),
      guide('rx', div('w', 2)),
      guide('ry', div('h', 2)),
      guide('eyeRadius', mul('ss', 1125 / 21600)),
      guide('leftEyeX', mul('w', 6215 / 21600)),
      guide('rightEyeX', mul('w', 13135 / 21600)),
      guide('eyeY', mul('h', 7570 / 21600)),
      guide('smileStartX', mul('w', 4969 / 21699)),
      guide('smileBaseY', mul('h', 16515 / 21600)),
      guide('mouthOffset', div(mul('h', 'a'), 100000)),
      guide('smileStartY', sub('smileBaseY', 'mouthOffset')),
      guide('smileEndX', mul('w', 16640 / 21600)),
      guide('smileEndY', 'smileStartY'),
      guide('smileArcLift', div(mul('h', 'a'), 50000)),
      guide('smileControlX', div('w', 2)),
      guide('smileControlY', add(add('smileBaseY', 'mouthOffset'), 'smileArcLift'))
    ],
    elements: [
      {
        kind: 'ellipse',
        defaultJoin: 'round',
        cx: 'cx',
        cy: 'cy',
        rx: 'rx',
        ry: 'ry'
      },
      {
        kind: 'circle',
        fill: 'stroke',
        stroke: 'none',
        applyLineStyles: false,
        cx: 'leftEyeX',
        cy: 'eyeY',
        r: 'eyeRadius'
      },
      {
        kind: 'circle',
        fill: 'stroke',
        stroke: 'none',
        applyLineStyles: false,
        cx: 'rightEyeX',
        cy: 'eyeY',
        r: 'eyeRadius'
      },
      {
        kind: 'path',
        fill: 'none',
        minStrokeWidth: 2,
        lineCap: 'round',
        lineJoin: 'round',
        applyLineStyles: false,
        applyDashPattern: true,
        commands: [
          {
            type: 'M',
            x: 'smileStartX',
            y: 'smileStartY'
          },
          {
            type: 'Q',
            x1: 'smileControlX',
            y1: 'smileControlY',
            x: 'smileEndX',
            y: 'smileEndY'
          }
        ]
      }
    ]
  },
  frame: {
    guides: [
      guide('adj1', 12500),
      guide('a1', pin(0, 'adj1', 50000)),
      guide('x1', div(mul('ss', 'a1'), 100000)),
      guide('x4', sub('r', 'x1')),
      guide('y4', sub('b', 'x1'))
    ],
    textBounds: { left: 'x1', top: 'x1', right: 'x1', bottom: 'x1' },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        fillRule: 'evenodd',
        clipRule: 'evenodd',
        commands: [
          {
            type: 'M',
            x: 0,
            y: 0
          },
          {
            type: 'H',
            x: 'w'
          },
          {
            type: 'V',
            y: 'h'
          },
          {
            type: 'H',
            x: 0
          },
          {
            type: 'Z'
          },
          {
            type: 'M',
            x: 'x1',
            y: 'x1'
          },
          {
            type: 'V',
            y: 'y4'
          },
          {
            type: 'H',
            x: 'x4'
          },
          {
            type: 'V',
            y: 'x1'
          },
          {
            type: 'Z'
          }
        ]
      }
    ]
  },
  halfFrame: {
    guides: [
      guide('adj1', 33333),
      guide('adj2', 33333),
      guide('maxAdj2', div(mul(100000, 'w'), 'ss')),
      guide('a2', pin(0, 'adj2', 'maxAdj2')),
      guide('x1', div(mul('ss', 'a2'), 100000)),
      guide('g1', div(mul('h', 'x1'), 'w')),
      guide('g2', sub('h', 'g1')),
      guide('maxAdj1', div(mul(100000, 'g2'), 'ss')),
      guide('a1', pin(0, 'adj1', 'maxAdj1')),
      guide('y1', div(mul('ss', 'a1'), 100000)),
      guide('dx2', div(mul('y1', 'w'), 'h')),
      guide('x2', sub('r', 'dx2')),
      guide('dy2', div(mul('x1', 'h'), 'w')),
      guide('y2', sub('b', 'dy2'))
    ],
    textBounds: { left: 'x1', top: 'y1', right: sub('w', 'x2'), bottom: sub('h', 'y2') },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'x2', y: 'y1' },
          { type: 'L', x: 'x1', y: 'y1' },
          { type: 'L', x: 'x1', y: 'y2' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      }
    ]
  },
  corner: {
    guides: [guide('innerX', mul('w', 0.425834)), guide('innerY', mul('h', 0.66162))],
    textBounds: { left: 0, top: 'innerY', right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 0, y: 0 },
          { type: 'L', x: 'innerX', y: 0 },
          { type: 'L', x: 'innerX', y: 'innerY' },
          { type: 'L', x: 'w', y: 'innerY' },
          { type: 'L', x: 'w', y: 'h' },
          { type: 'L', x: 0, y: 'h' },
          { type: 'Z' }
        ]
      }
    ]
  },
  diagStripe: {
    guides: [
      guide('insetX', mul('w', 0.40909)),
      guide('insetY', mul('h', 0.40909)),
      guide('textRight', div(add('insetX', 'w'), 2)),
      guide('textBottom', div(add('insetY', 'h'), 2))
    ],
    textBounds: {
      left: 0,
      top: 0,
      right: sub('w', 'textRight'),
      bottom: sub('h', 'textBottom')
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'insetX', y: 0 },
          { type: 'L', x: 'w', y: 0 },
          { type: 'L', x: 0, y: 'h' },
          { type: 'L', x: 0, y: 'insetY' },
          { type: 'Z' }
        ]
      }
    ]
  },
  plus: {
    guides: [
      guide('adj', 25000),
      guide('a', pin(0, 'adj', 50000)),
      guide('armInset', div(mul('ss', 'a'), 100000)),
      guide('armX1', 'armInset'),
      guide('armX2', sub('w', 'armInset')),
      guide('armY1', 'armInset'),
      guide('armY2', sub('h', 'armInset'))
    ],
    textBounds: { left: 'armX1', top: 'armY1', right: 'armInset', bottom: 'armInset' },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'armX1', y: 0 },
          { type: 'L', x: 'armX2', y: 0 },
          { type: 'L', x: 'armX2', y: 'armY1' },
          { type: 'L', x: 'w', y: 'armY1' },
          { type: 'L', x: 'w', y: 'armY2' },
          { type: 'L', x: 'armX2', y: 'armY2' },
          { type: 'L', x: 'armX2', y: 'h' },
          { type: 'L', x: 'armX1', y: 'h' },
          { type: 'L', x: 'armX1', y: 'armY2' },
          { type: 'L', x: 0, y: 'armY2' },
          { type: 'L', x: 0, y: 'armY1' },
          { type: 'L', x: 'armX1', y: 'armY1' },
          { type: 'Z' }
        ]
      }
    ]
  },
  mathPlus: {
    guides: [
      guide('adj1', 23520),
      guide('a1', pin(0, 'adj1', 73490)),
      guide('dx1', div(mul('w', 73490), 200000)),
      guide('dy1', div(mul('h', 73490), 200000)),
      guide('dx2', div(mul('ss', 'a1'), 200000)),
      guide('x1', sub('hc', 'dx1')),
      guide('x2', sub('hc', 'dx2')),
      guide('x3', add('hc', 'dx2')),
      guide('x4', add('hc', 'dx1')),
      guide('y1', sub('vc', 'dy1')),
      guide('y2', sub('vc', 'dx2')),
      guide('y3', add('vc', 'dx2')),
      guide('y4', add('vc', 'dy1'))
    ],
    textBounds: { left: 'x1', top: 'y2', right: sub('w', 'x4'), bottom: sub('h', 'y3') },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 'x1', y: 'y2' },
        { type: 'L', x: 'x2', y: 'y2' },
        { type: 'L', x: 'x2', y: 'y1' },
        { type: 'L', x: 'x3', y: 'y1' },
        { type: 'L', x: 'x3', y: 'y2' },
        { type: 'L', x: 'x4', y: 'y2' },
        { type: 'L', x: 'x4', y: 'y3' },
        { type: 'L', x: 'x3', y: 'y3' },
        { type: 'L', x: 'x3', y: 'y4' },
        { type: 'L', x: 'x2', y: 'y4' },
        { type: 'L', x: 'x2', y: 'y3' },
        { type: 'L', x: 'x1', y: 'y3' },
        { type: 'Z' }
      ]
    }]
  },
  mathMinus: {
    guides: [
      guide('adj1', 23520),
      guide('a1', pin(0, 'adj1', 100000)),
      guide('dy1', div(mul('h', 'a1'), 200000)),
      guide('dx1', div(mul('w', 73490), 200000)),
      guide('y1', sub('vc', 'dy1')),
      guide('y2', add('vc', 'dy1')),
      guide('x1', sub('hc', 'dx1')),
      guide('x2', add('hc', 'dx1'))
    ],
    textBounds: { left: 'x1', top: 'y1', right: sub('w', 'x2'), bottom: sub('h', 'y2') },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 'x1', y: 'y1' },
        { type: 'L', x: 'x2', y: 'y1' },
        { type: 'L', x: 'x2', y: 'y2' },
        { type: 'L', x: 'x1', y: 'y2' },
        { type: 'Z' }
      ]
    }]
  },
  mathEqual: {
    guides: [
      guide('adj1', 23520),
      guide('adj2', 11760),
      guide('a1', pin(0, 'adj1', 36745)),
      guide('2a1', mul('a1', 2)),
      guide('mAdj2', sub(100000, '2a1')),
      guide('a2', pin(0, 'adj2', 'mAdj2')),
      guide('dy1', div(mul('h', 'a1'), 100000)),
      guide('dy2', div(mul('h', 'a2'), 200000)),
      guide('dx1', div(mul('w', 73490), 200000)),
      guide('y2', sub('vc', 'dy2')),
      guide('y3', add('vc', 'dy2')),
      guide('y1', sub('y2', 'dy1')),
      guide('y4', add('y3', 'dy1')),
      guide('x1', sub('hc', 'dx1')),
      guide('x2', add('hc', 'dx1'))
    ],
    textBounds: { left: 'x1', top: 'y1', right: sub('w', 'x2'), bottom: sub('h', 'y4') },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 'x1', y: 'y1' },
        { type: 'L', x: 'x2', y: 'y1' },
        { type: 'L', x: 'x2', y: 'y2' },
        { type: 'L', x: 'x1', y: 'y2' },
        { type: 'Z' },
        { type: 'M', x: 'x1', y: 'y3' },
        { type: 'L', x: 'x2', y: 'y3' },
        { type: 'L', x: 'x2', y: 'y4' },
        { type: 'L', x: 'x1', y: 'y4' },
        { type: 'Z' }
      ]
    }]
  },
  mathDivide: {
    guides: [
      guide('adj1', 23520),
      guide('adj2', 5880),
      guide('adj3', 11760),
      guide('a1', pin(1000, 'adj1', 36745)),
      guide('ma1', sub(0, 'a1')),
      guide('ma3h', div(add(73490, 'ma1'), 4)),
      guide('ma3w', div(mul(36745, 'w'), 'h')),
      guide('maxAdj3', minValue('ma3h', 'ma3w')),
      guide('a3', pin(1000, 'adj3', 'maxAdj3')),
      guide('m4a3', mul(-4, 'a3')),
      guide('maxAdj2', maxValue(0, add(sub(73490, 'a1'), 'm4a3'))),
      guide('a2', pin(0, 'adj2', 'maxAdj2')),
      guide('dy1', div(mul('h', 'a1'), 200000)),
      guide('yg', div(mul('h', 'a2'), 100000)),
      guide('rad', div(mul('h', 'a3'), 100000)),
      guide('dx1', div(mul('w', 73490), 200000)),
      guide('y3', sub('vc', 'dy1')),
      guide('y4', add('vc', 'dy1')),
      guide('a', add('yg', 'rad')),
      guide('y2', sub('y3', 'a')),
      guide('y1', sub('y2', 'rad')),
      guide('y5', sub('b', 'y2')),
      guide('x1', sub('hc', 'dx1')),
      guide('x3', add('hc', 'dx1')),
      guide('x2', sub('hc', 'rad'))
    ],
    textBounds: { left: 'x1', top: 'y3', right: sub('w', 'x3'), bottom: sub('h', 'y4') },
    elements: [
      { kind: 'circle', cx: 'hc', cy: 'y2', r: 'rad' },
      { kind: 'circle', cx: 'hc', cy: 'y5', r: 'rad' },
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'x1', y: 'y3' },
          { type: 'L', x: 'x3', y: 'y3' },
          { type: 'L', x: 'x3', y: 'y4' },
          { type: 'L', x: 'x1', y: 'y4' },
          { type: 'Z' }
        ]
      }
    ]
  },
  mathMultiply: {
    guides: [
      guide('adj1', 23520),
      guide('a1', pin(0, 'adj1', 51965)),
      guide('th', div(mul('ss', 'a1'), 100000)),
      guide('a', at2('w', 'h')),
      guide('sa', sin(1, div('a', ANGLE_UNITS_PER_DEGREE))),
      guide('ca', cos(1, div('a', ANGLE_UNITS_PER_DEGREE))),
      guide('ta', div('sa', 'ca')),
      guide('dl', modValue('w', 'h', 0)),
      guide('rw', div(mul('dl', 51965), 100000)),
      guide('lM', sub('dl', 'rw')),
      guide('xM', div(mul('ca', 'lM'), 2)),
      guide('yM', div(mul('sa', 'lM'), 2)),
      guide('dxAM', div(mul('sa', 'th'), 2)),
      guide('dyAM', div(mul('ca', 'th'), 2)),
      guide('xA', sub('xM', 'dxAM')),
      guide('yA', add('yM', 'dyAM')),
      guide('xB', add('xM', 'dxAM')),
      guide('yB', sub('yM', 'dyAM')),
      guide('xBC', sub('hc', 'xB')),
      guide('yBC', mul('xBC', 'ta')),
      guide('yC', add('yBC', 'yB')),
      guide('xD', sub('r', 'xB')),
      guide('xE', sub('r', 'xA')),
      guide('yFE', sub('vc', 'yA')),
      guide('xFE', div('yFE', 'ta')),
      guide('xF', sub('xE', 'xFE')),
      guide('xL', add('xA', 'xFE')),
      guide('yG', sub('b', 'yA')),
      guide('yH', sub('b', 'yB')),
      guide('yI', sub('b', 'yC')),
      guide('xC2', sub('r', 'xM')),
      guide('yC3', sub('b', 'yM'))
    ],
    textBounds: { left: 'xA', top: 'yB', right: sub('w', 'xE'), bottom: sub('h', 'yH') },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 'xA', y: 'yA' },
        { type: 'L', x: 'xB', y: 'yB' },
        { type: 'L', x: 'hc', y: 'yC' },
        { type: 'L', x: 'xD', y: 'yB' },
        { type: 'L', x: 'xE', y: 'yA' },
        { type: 'L', x: 'xF', y: 'vc' },
        { type: 'L', x: 'xE', y: 'yG' },
        { type: 'L', x: 'xD', y: 'yH' },
        { type: 'L', x: 'hc', y: 'yI' },
        { type: 'L', x: 'xB', y: 'yH' },
        { type: 'L', x: 'xA', y: 'yG' },
        { type: 'L', x: 'xL', y: 'vc' },
        { type: 'Z' }
      ]
    }]
  },
  mathNotEqual: {
    guides: (() => {
      const tanAngle = (angle: GeometryValue) => div(
        sin('hd2', div(angle, ANGLE_UNITS_PER_DEGREE)),
        cos('hd2', div(angle, ANGLE_UNITS_PER_DEGREE))
      );
      return [
        guide('adj1', 23520),
        guide('adj2', 6600000),
        guide('adj3', 11760),
        guide('a1', pin(0, 'adj1', 50000)),
        guide('crAng', pin(4200000, 'adj2', 6600000)),
        guide('2a1', mul('a1', 2)),
        guide('maxAdj3', sub(100000, '2a1')),
        guide('a3', pin(0, 'adj3', 'maxAdj3')),
        guide('dy1', div(mul('h', 'a1'), 100000)),
        guide('dy2', div(mul('h', 'a3'), 200000)),
        guide('dx1', div(mul('w', 73490), 200000)),
        guide('x1', sub('hc', 'dx1')),
        guide('x8', add('hc', 'dx1')),
        guide('y2', sub('vc', 'dy2')),
        guide('y3', add('vc', 'dy2')),
        guide('y1', sub('y2', 'dy1')),
        guide('y4', add('y3', 'dy1')),
        guide('cadj2', sub('crAng', 'cd4')),
        guide('xadj2', tanAngle('cadj2')),
        guide('len', modValue('xadj2', 'hd2', 0)),
        guide('bhw', div(mul('len', 'dy1'), 'hd2')),
        guide('bhw2', div('bhw', 2)),
        guide('x7', sub(add('hc', 'xadj2'), 'bhw2')),
        guide('dx67', div(mul('xadj2', 'y1'), 'hd2')),
        guide('x6', sub('x7', 'dx67')),
        guide('dx57', div(mul('xadj2', 'y2'), 'hd2')),
        guide('x5', sub('x7', 'dx57')),
        guide('dx47', div(mul('xadj2', 'y3'), 'hd2')),
        guide('x4', sub('x7', 'dx47')),
        guide('dx37', div(mul('xadj2', 'y4'), 'hd2')),
        guide('x3', sub('x7', 'dx37')),
        guide('dx27', mul('xadj2', 2)),
        guide('x2', sub('x7', 'dx27')),
        guide('rx7', add('x7', 'bhw')),
        guide('rx6', add('x6', 'bhw')),
        guide('rx5', add('x5', 'bhw')),
        guide('rx4', add('x4', 'bhw')),
        guide('rx3', add('x3', 'bhw')),
        guide('rx2', add('x2', 'bhw')),
        guide('dx7', div(mul('dy1', 'hd2'), 'len')),
        guide('rxt', sub('x7', 'dx7')),
        guide('lxt', sub('rx7', 'dx7')),
        guide('rx', ifElse('cadj2', 'rxt', 'rx7')),
        guide('lx', ifElse('cadj2', 'x7', 'lxt')),
        guide('dy3', div(mul('dy1', 'xadj2'), 'len')),
        guide('dy4', sub(0, 'dy3')),
        guide('ry', ifElse('cadj2', 'dy3', 't')),
        guide('ly', ifElse('cadj2', 't', 'dy4')),
        guide('dlx', sub('w', 'rx')),
        guide('drx', sub('w', 'lx')),
        guide('dly', sub('h', 'ry')),
        guide('dry', sub('h', 'ly')),
        guide('xC1', div(add('rx', 'lx'), 2)),
        guide('xC2', div(add('drx', 'dlx'), 2)),
        guide('yC1', div(add('ry', 'ly'), 2)),
        guide('yC2', div(add('y1', 'y2'), 2)),
        guide('yC3', div(add('y3', 'y4'), 2)),
        guide('yC4', div(add('dry', 'dly'), 2))
      ];
    })(),
    textBounds: { left: 'x1', top: 'y1', right: sub('w', 'x8'), bottom: sub('h', 'y4') },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 'x1', y: 'y1' },
        { type: 'L', x: 'x6', y: 'y1' },
        { type: 'L', x: 'lx', y: 'ly' },
        { type: 'L', x: 'rx', y: 'ry' },
        { type: 'L', x: 'rx6', y: 'y1' },
        { type: 'L', x: 'x8', y: 'y1' },
        { type: 'L', x: 'x8', y: 'y2' },
        { type: 'L', x: 'rx5', y: 'y2' },
        { type: 'L', x: 'rx4', y: 'y3' },
        { type: 'L', x: 'x8', y: 'y3' },
        { type: 'L', x: 'x8', y: 'y4' },
        { type: 'L', x: 'rx3', y: 'y4' },
        { type: 'L', x: 'drx', y: 'dry' },
        { type: 'L', x: 'dlx', y: 'dly' },
        { type: 'L', x: 'x3', y: 'y4' },
        { type: 'L', x: 'x1', y: 'y4' },
        { type: 'L', x: 'x1', y: 'y3' },
        { type: 'L', x: 'x4', y: 'y3' },
        { type: 'L', x: 'x5', y: 'y2' },
        { type: 'L', x: 'x1', y: 'y2' },
        { type: 'Z' }
      ]
    }]
  },
  flowChartProcess: {
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [{
      kind: 'path',
      commands: [
        { type: 'M', x: 0, y: 0 },
        { type: 'L', x: 'w', y: 0 },
        { type: 'L', x: 'w', y: 'h' },
        { type: 'L', x: 0, y: 'h' },
        { type: 'Z' }
      ]
    }]
  },
  flowChartDecision: {
    textBounds: { left: mul('w', 0.18), top: mul('h', 0.18), right: mul('w', 0.18), bottom: mul('h', 0.18) },
    elements: [{
      kind: 'polygon',
      defaultJoin: 'round',
      points: [
        { x: 'cx', y: 0 },
        { x: 'w', y: 'cy' },
        { x: 'cx', y: 'h' },
        { x: 0, y: 'cy' }
      ]
    }]
  },
  flowChartConnector: {
    textBounds: { left: mul('w', 0.2), top: mul('h', 0.2), right: mul('w', 0.2), bottom: mul('h', 0.2) },
    elements: [{
      kind: 'ellipse',
      cx: 'cx',
      cy: 'cy',
      rx: 'wd2',
      ry: 'hd2'
    }]
  },
  flowChartPreparation: {
    guides: [guide('x2', div(mul('w', 4), 5))],
    textBounds: { left: 'wd5', top: 0, right: sub('w', 'x2'), bottom: 0 },
    elements: [{
      kind: 'polygon',
      defaultJoin: 'round',
      points: [
        { x: 0, y: 'cy' },
        { x: div('w', 5), y: 0 },
        { x: 'x2', y: 0 },
        { x: 'w', y: 'cy' },
        { x: 'x2', y: 'h' },
        { x: div('w', 5), y: 'h' }
      ]
    }]
  },
  flowChartTerminator: {
    guides: [
      guide('left', mul('w', 3475 / 21600)),
      guide('right', mul('w', 18125 / 21600)),
      guide('rx', 'left'),
      guide('ry', 'hd2')
    ],
    textBounds: {
      left: mul('w', 1018 / 21600),
      top: mul('h', 3163 / 21600),
      right: mul('w', 1018 / 21600),
      bottom: mul('h', 3163 / 21600)
    },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 'left', y: 't' },
        { type: 'L', x: 'right', y: 't' },
        { type: 'A', rx: 'rx', ry: 'ry', largeArc: false, sweep: true, x: 'left', y: 'b' },
        { type: 'A', rx: 'rx', ry: 'ry', largeArc: false, sweep: true, x: 'right', y: 't' },
        { type: 'Z' }
      ]
    }]
  },
  flowChartAlternateProcess: {
    guides: [
      guide('x2', sub('r', 'ssd6')),
      guide('y2', sub('b', 'ssd6')),
      guide('il', div(mul('ssd6', 29289), 100000)),
      guide('ir', sub('r', 'il')),
      guide('ib', sub('b', 'il'))
    ],
    textBounds: { left: 'il', top: 'il', right: sub('w', 'ir'), bottom: sub('h', 'ib') },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 'l', y: 'ssd6' },
        { type: 'A', rx: 'ssd6', ry: 'ssd6', largeArc: false, sweep: true, x: 'x2', y: 't' },
        { type: 'A', rx: 'ssd6', ry: 'ssd6', largeArc: false, sweep: true, x: 'r', y: 'y2' },
        { type: 'A', rx: 'ssd6', ry: 'ssd6', largeArc: false, sweep: true, x: 'ssd6', y: 'b' },
        { type: 'A', rx: 'ssd6', ry: 'ssd6', largeArc: false, sweep: true, x: 'l', y: 'ssd6' },
        { type: 'Z' }
      ]
    }]
  },
  flowChartInputOutput: {
    textBounds: { left: mul('w', 0.2), top: 0, right: mul('w', 0.2), bottom: 0 },
    elements: [{
      kind: 'polygon',
      defaultJoin: 'round',
      points: [
        { x: 0, y: 'h' },
        { x: div('w', 5), y: 0 },
        { x: 'w', y: 0 },
        { x: mul('w', 0.8), y: 'h' }
      ]
    }]
  },
  flowChartManualOperation: {
    textBounds: { left: mul('w', 0.2), top: 0, right: mul('w', 0.2), bottom: 0 },
    elements: [{
      kind: 'polygon',
      defaultJoin: 'round',
      points: [
        { x: 0, y: 0 },
        { x: 'w', y: 0 },
        { x: mul('w', 0.9), y: 'h' },
        { x: mul('w', 0.2), y: 'h' }
      ]
    }]
  },
  flowChartPredefinedProcess: {
    guides: [guide('x2', div(mul('w', 7), 8))],
    textBounds: { left: div('w', 8), top: 0, right: sub('w', 'x2'), bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 0, y: 0 },
          { type: 'L', x: 'w', y: 0 },
          { type: 'L', x: 'w', y: 'h' },
          { type: 'L', x: 0, y: 'h' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'none',
        commands: [
          { type: 'M', x: div('w', 8), y: 0 },
          { type: 'L', x: div('w', 8), y: 'h' },
          { type: 'M', x: 'x2', y: 0 },
          { type: 'L', x: 'x2', y: 'h' }
        ]
      }
    ]
  },
  flowChartDocument: {
    guides: [guide('y1', mul('h', 17322 / 21600)), guide('y2', mul('h', 20172 / 21600))],
    textBounds: { left: 0, top: 0, right: 0, bottom: sub('h', 'y1') },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 0, y: 0 },
        { type: 'L', x: 'w', y: 0 },
        { type: 'L', x: 'w', y: 'y1' },
        { type: 'C', x1: mul('w', 0.5), y1: 'y1', x2: mul('w', 0.5), y2: mul('h', 23922 / 21600), x: 0, y: 'y2' },
        { type: 'Z' }
      ]
    }]
  },
  flowChartInternalStorage: {
    guides: [guide('x1', mul('w', 0.125)), guide('y1', mul('h', 0.125))],
    textBounds: { left: 'x1', top: 'y1', right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 0, y: 0 },
          { type: 'L', x: 'w', y: 0 },
          { type: 'L', x: 'w', y: 'h' },
          { type: 'L', x: 0, y: 'h' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'none',
        commands: [
          { type: 'M', x: 'x1', y: 0 },
          { type: 'L', x: 'x1', y: 'h' },
          { type: 'M', x: 0, y: 'y1' },
          { type: 'L', x: 'w', y: 'y1' }
        ]
      }
    ]
  },
  flowChartMultidocument: {
    guides: [guide('dx', mul('w', 0.1)), guide('dy', mul('h', 0.08)), guide('waveY', mul('h', 0.76))],
    textBounds: { left: mul('w', 0.16), top: mul('h', 0.12), right: mul('w', 0.08), bottom: mul('h', 0.2) },
    elements: [
      {
        kind: 'path',
        fill: 'lightenLess',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'dx', y: 'dy' },
          { type: 'L', x: 'w', y: 'dy' },
          { type: 'L', x: 'w', y: add('waveY', 'dy') },
          { type: 'C', x1: mul('w', 0.75), y1: mul('h', 0.92), x2: mul('w', 0.25), y2: mul('h', 0.6), x: 'dx', y: add('waveY', 'dy') },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'lighten',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 0, y: 'dy' },
          { type: 'L', x: sub('w', 'dx'), y: 'dy' },
          { type: 'L', x: sub('w', 'dx'), y: 'waveY' },
          { type: 'C', x1: mul('w', 0.7), y1: mul('h', 0.88), x2: mul('w', 0.2), y2: mul('h', 0.58), x: 0, y: 'waveY' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 0, y: 0 },
          { type: 'L', x: sub('w', 'dx'), y: 0 },
          { type: 'L', x: sub('w', 'dx'), y: sub('waveY', 'dy') },
          { type: 'C', x1: mul('w', 0.7), y1: mul('h', 0.8), x2: mul('w', 0.2), y2: mul('h', 0.52), x: 0, y: sub('waveY', 'dy') },
          { type: 'Z' }
        ]
      }
    ]
  },
  flowChartDelay: {
    textBounds: { left: mul('w', 0.08), top: mul('h', 0.12), right: mul('w', 0.18), bottom: mul('h', 0.12) },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 0, y: 0 },
        { type: 'L', x: mul('w', 0.68), y: 0 },
        { type: 'C', x1: 'w', y1: 0, x2: 'w', y2: 'h', x: mul('w', 0.68), y: 'h' },
        { type: 'L', x: 0, y: 'h' },
        { type: 'Z' }
      ]
    }]
  },
  flowChartDisplay: {
    guides: [guide('x1', div('w', 6)), guide('x2', div(mul('w', 5), 6))],
    textBounds: { left: 'x1', top: 0, right: sub('w', 'x2'), bottom: 0 },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 0, y: mul('h', 0.5) },
        { type: 'L', x: 'x1', y: 0 },
        { type: 'L', x: 'x2', y: 0 },
        { type: 'A', rx: 'x1', ry: div('h', 2), largeArc: false, sweep: true, x: 'x2', y: 'h' },
        { type: 'L', x: 'x1', y: 'h' },
        { type: 'Z' }
      ]
    }]
  },
  flowChartManualInput: {
    textBounds: { left: mul('w', 0.1), top: mul('h', 0.14), right: mul('w', 0.1), bottom: mul('h', 0.1) },
    elements: [{
      kind: 'polygon',
      defaultJoin: 'round',
      points: [
        { x: 0, y: mul('h', 0.2) },
        { x: 'w', y: 0 },
        { x: 'w', y: 'h' },
        { x: 0, y: 'h' }
      ]
    }]
  },
  flowChartOffpageConnector: {
    textBounds: { left: 0, top: 0, right: 0, bottom: mul('h', 0.2) },
    elements: [{
      kind: 'polygon',
      defaultJoin: 'round',
      points: [
        { x: 0, y: 0 },
        { x: 'w', y: 0 },
        { x: 'w', y: mul('h', 0.8) },
        { x: mul('w', 0.5), y: 'h' },
        { x: 0, y: mul('h', 0.8) }
      ]
    }]
  },
  flowChartSort: {
    guides: [guide('x1', mul('w', 0.25)), guide('y1', mul('h', 0.25)), guide('x2', mul('w', 0.75)), guide('y2', mul('h', 0.75))],
    textBounds: { left: 'x1', top: 'y1', right: sub('w', 'x2'), bottom: sub('h', 'y2') },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: [
          { x: 'x1', y: 'cy' },
          { x: 'cx', y: 'y1' },
          { x: 'x2', y: 'cy' },
          { x: 'cx', y: 'y2' }
        ]
      },
      {
        kind: 'path',
        fill: 'none',
        commands: [{ type: 'M', x: 'x1', y: 'cy' }, { type: 'L', x: 'x2', y: 'cy' }]
      }
    ]
  },
  flowChartSummingJunction: {
    guides: [
      guide('idx', sin('wd2', 45)),
      guide('idy', sin('hd2', 45)),
      guide('il', sub('hc', 'idx')),
      guide('ir', add('hc', 'idx')),
      guide('it', sub('vc', 'idy')),
      guide('ib', add('vc', 'idy'))
    ],
    textBounds: { left: sub('hc', 'idx'), top: sub('vc', 'idy'), right: sub('hc', 'idx'), bottom: sub('vc', 'idy') },
    elements: [
      {
        kind: 'ellipse',
        cx: 'cx',
        cy: 'cy',
        rx: 'idx',
        ry: 'idy'
      },
      {
        kind: 'path',
        fill: 'none',
        commands: [
          { type: 'M', x: 'il', y: 'it' },
          { type: 'L', x: 'ir', y: 'ib' },
          { type: 'M', x: 'ir', y: 'it' },
          { type: 'L', x: 'il', y: 'ib' }
        ]
      }
    ]
  },
  flowChartExtract: {
    guides: [guide('x2', mul('w', 0.75))],
    textBounds: { left: mul('w', 0.25), top: mul('h', 0.5), right: mul('w', 0.25), bottom: 0 },
    elements: [{
      kind: 'polygon',
      defaultJoin: 'round',
      points: [
        { x: 0, y: 'h' },
        { x: 'cx', y: 0 },
        { x: 'w', y: 'h' }
      ]
    }]
  },
  flowChartMerge: {
    guides: [guide('x2', mul('w', 0.75))],
    textBounds: { left: mul('w', 0.25), top: 0, right: mul('w', 0.25), bottom: mul('h', 0.5) },
    elements: [{
      kind: 'polygon',
      defaultJoin: 'round',
      points: [
        { x: 0, y: 0 },
        { x: 'w', y: 0 },
        { x: 'cx', y: 'h' }
      ]
    }]
  },
  flowChartOnlineStorage: {
    guides: [guide('x1', div('w', 6))],
    textBounds: { left: 'x1', top: 0, right: 'x1', bottom: 0 },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 'x1', y: 0 },
        { type: 'L', x: 'w', y: 0 },
        { type: 'A', rx: 'x1', ry: div('h', 2), largeArc: false, sweep: true, x: 'x1', y: 'h' },
        { type: 'L', x: 'x1', y: 0 },
        { type: 'Z' }
      ]
    }]
  },
  flowChartMagneticDisk: {
    guides: [guide('top', mul('h', 1 / 6)), guide('bottom', mul('h', 5 / 6)), guide('capY', mul('h', 1 / 6))],
    textBounds: { left: 0, top: 'top', right: 0, bottom: sub('h', 'bottom') },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 0, y: 'top' },
        { type: 'A', rx: div('w', 2), ry: 'capY', largeArc: false, sweep: true, x: 'w', y: 'top' },
        { type: 'L', x: 'w', y: 'bottom' },
        { type: 'A', rx: div('w', 2), ry: 'capY', largeArc: false, sweep: true, x: 0, y: 'top' },
        { type: 'Z' }
      ]
    }]
  },
  flowChartPunchedTape: {
    textBounds: { left: mul('w', 0.08), top: mul('h', 0.2), right: mul('w', 0.08), bottom: mul('h', 0.2) },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 0, y: mul('h', 0.1) },
        { type: 'C', x1: mul('w', 0.125), y1: 0, x2: mul('w', 0.375), y2: 0, x: mul('w', 0.5), y: mul('h', 0.1) },
        { type: 'C', x1: mul('w', 0.625), y1: mul('h', 0.2), x2: mul('w', 0.875), y2: mul('h', 0.2), x: 'w', y: mul('h', 0.1) },
        { type: 'L', x: 'w', y: mul('h', 0.9) },
        { type: 'C', x1: mul('w', 0.875), y1: 'h', x2: mul('w', 0.625), y2: 'h', x: mul('w', 0.5), y: mul('h', 0.9) },
        { type: 'C', x1: mul('w', 0.375), y1: mul('h', 0.8), x2: mul('w', 0.125), y2: mul('h', 0.8), x: 0, y: mul('h', 0.9) },
        { type: 'Z' }
      ]
    }]
  },
  flowChartPunchedCard: {
    textBounds: { left: mul('w', 0.08), top: mul('h', 0.2), right: mul('w', 0.08), bottom: mul('h', 0.08) },
    elements: [{ kind: 'polygon', defaultJoin: 'round', points: [
      { x: 0, y: mul('h', 0.2) }, { x: mul('w', 0.2), y: 0 }, { x: 'w', y: 0 },
      { x: 'w', y: 'h' }, { x: 0, y: 'h' }
    ] }]
  },
  flowChartCollate: {
    guides: [guide('x1', mul('w', 0.25)), guide('y1', mul('h', 0.25)), guide('x2', mul('w', 0.75)), guide('y2', mul('h', 0.75))],
    textBounds: { left: 'x1', top: 'y1', right: sub('w', 'x2'), bottom: sub('h', 'y2') },
    elements: [{ kind: 'path', defaultJoin: 'round', commands: [
      { type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y1' }, { type: 'L', x: 'cx', y: 'cy' },
      { type: 'L', x: 'x2', y: 'y2' }, { type: 'L', x: 'x1', y: 'y2' }, { type: 'L', x: 'cx', y: 'cy' }, { type: 'Z' }
    ] }]
  },
  flowChartMagneticTape: {
    guides: [guide('idx', sin('wd2', 45)), guide('idy', sin('hd2', 45))],
    textBounds: { left: sub('hc', 'idx'), top: sub('vc', 'idy'), right: sub('hc', 'idx'), bottom: sub('vc', 'idy') },
    elements: [{ kind: 'path', defaultJoin: 'round', commands: [
      { type: 'M', x: 'hc', y: 'b' },
      { type: 'A', rx: 'wd2', ry: 'hd2', largeArc: false, sweep: true, x: 0, y: 'vc' },
      { type: 'A', rx: 'wd2', ry: 'hd2', largeArc: false, sweep: true, x: 'hc', y: 't' },
      { type: 'A', rx: 'wd2', ry: 'hd2', largeArc: false, sweep: true, x: 'w', y: 'vc' },
      { type: 'L', x: 'w', y: 'b' }, { type: 'Z' }
    ] }]
  },
  flowChartOfflineStorage: {
    guides: [guide('x1', mul('w', 0.25)), guide('y1', mul('h', 0.5))],
    textBounds: { left: 'x1', top: mul('h', 0.12), right: mul('w', 0.08), bottom: mul('h', 0.12) },
    elements: [
      { kind: 'polygon', defaultJoin: 'round', points: [
        { x: 'x1', y: 0 }, { x: 'w', y: 0 }, { x: 'cx', y: 'y1' }, { x: 0, y: 'y1' }
      ] },
      { kind: 'path', fill: 'none', commands: [
        { type: 'M', x: mul('w', 0.4), y: 'y1' }, { type: 'L', x: mul('w', 0.6), y: 'y1' }
      ] },
      { kind: 'polygon', fill: 'none', points: [
        { x: 'x1', y: 'h' }, { x: 'w', y: 'h' }, { x: 'cx', y: 'y1' }, { x: 0, y: 'y1' }
      ] }
    ]
  },
  flowChartMagneticDrum: {
    guides: [guide('top', mul('h', 0.2)), guide('bottom', mul('h', 0.8))],
    textBounds: { left: mul('w', 0.08), top: 'top', right: mul('w', 0.08), bottom: sub('h', 'bottom') },
    elements: [{ kind: 'path', defaultJoin: 'round', commands: [
      { type: 'M', x: 0, y: 'top' },
      { type: 'A', rx: div('w', 2), ry: 'top', largeArc: false, sweep: true, x: 'w', y: 'top' },
      { type: 'L', x: 'w', y: 'bottom' },
      { type: 'A', rx: div('w', 2), ry: 'top', largeArc: false, sweep: true, x: 0, y: 'bottom' },
      { type: 'Z' }
    ] }]
  },
  flowChartOr: {
    guides: [guide('idx', sin('wd2', 45)), guide('idy', sin('hd2', 45)), guide('il', sub('hc', 'idx')), guide('ir', add('hc', 'idx')), guide('it', sub('vc', 'idy')), guide('ib', add('vc', 'idy'))],
    textBounds: { left: 'idx', top: 'idy', right: 'idx', bottom: 'idy' },
    elements: [
      { kind: 'ellipse', cx: 'cx', cy: 'cy', rx: 'idx', ry: 'idy' },
      { kind: 'path', fill: 'none', commands: [
        { type: 'M', x: 'l', y: 'vc' }, { type: 'A', rx: 'wd2', ry: 'hd2', largeArc: false, sweep: true, x: 'r', y: 'vc' },
        { type: 'M', x: 'hc', y: 't' }, { type: 'L', x: 'hc', y: 'b' }
      ] }
    ]
  },
  gear6: createGear6Definition(),
  gear9: createGear9Definition(),
  cross: {
    textBounds: { left: mul('w', 0.22), top: mul('h', 0.22), right: mul('w', 0.22), bottom: mul('h', 0.22) },
    elements: [{ kind: 'polygon', defaultJoin: 'round', points: [
      { x: mul('w', 0.34), y: 0 }, { x: mul('w', 0.66), y: 0 },
      { x: mul('w', 0.66), y: mul('h', 0.34) }, { x: 'w', y: mul('h', 0.34) },
      { x: 'w', y: mul('h', 0.66) }, { x: mul('w', 0.66), y: mul('h', 0.66) },
      { x: mul('w', 0.66), y: 'h' }, { x: mul('w', 0.34), y: 'h' },
      { x: mul('w', 0.34), y: mul('h', 0.66) }, { x: 0, y: mul('h', 0.66) },
      { x: 0, y: mul('h', 0.34) }, { x: mul('w', 0.34), y: mul('h', 0.34) }
    ] }]
  },
  doubleWave: {
    guides: [
      guide('adj1', 6250), guide('adj2', 0),
      guide('a1', pin(0, 'adj1', 12500)), guide('a2', pin(-10000, 'adj2', 10000)),
      guide('y1', div(mul('h', 'a1'), 100000)), guide('dy2', div(mul('y1', 10), 3)),
      guide('y2', sub('y1', 'dy2')), guide('y3', add('y1', 'dy2')),
      guide('y4', sub('b', 'y1')), guide('y5', sub('y4', 'dy2')), guide('y6', add('y4', 'dy2')),
      guide('dx1', div(mul('w', 'a2'), 100000)), guide('of2', div(mul('w', 'a2'), 50000)),
      guide('x1', absValue('dx1')),
      guide('dx2', ifElse('of2', 0, 'of2')), guide('x2', sub('l', 'dx2')),
      guide('dx8', ifElse('of2', 'of2', 0)), guide('x8', sub('r', 'dx8')),
      guide('dx3', div(add('dx2', 'x8'), 6)), guide('x3', add('x2', 'dx3')),
      guide('dx4', div(add('dx2', 'x8'), 3)), guide('x4', add('x2', 'dx4')),
      guide('x5', div(add('x2', 'x8'), 2)), guide('x6', sub('x5', 'dx3')), guide('x7', div(add('x6', 'x8'), 2)),
      guide('x9', add('l', 'dx8')), guide('x15', sub('r', 'dx2')),
      guide('x10', add('x9', 'dx3')), guide('x11', add('x9', 'dx4')), guide('x12', div(add('x9', 'x15'), 2)),
      guide('x13', add('x12', 'dx3')), guide('x14', div(add('x13', 'x15'), 2)), guide('x16', sub('r', 'x1')),
      guide('xAdj', add('hc', 'dx1')),
      guide('il', maxValue('x2', 'x9')), guide('ir', minValue('x8', 'x15')),
      guide('it', div(mul('h', 'a1'), 50000)), guide('ib', sub('b', 'it'))
    ],
    textBounds: { left: 'il', top: 'it', right: sub('w', 'ir'), bottom: sub('h', 'ib') },
    elements: [{ kind: 'path', defaultJoin: 'round', commands: [
      { type: 'M', x: 'x2', y: 'y1' },
      { type: 'C', x1: 'x3', y1: 'y2', x2: 'x4', y2: 'y3', x: 'x5', y: 'y1' },
      { type: 'C', x1: 'x6', y1: 'y2', x2: 'x7', y2: 'y3', x: 'x8', y: 'y1' },
      { type: 'L', x: 'x15', y: 'y4' },
      { type: 'C', x1: 'x14', y1: 'y6', x2: 'x13', y2: 'y5', x: 'x12', y: 'y4' },
      { type: 'C', x1: 'x11', y1: 'y6', x2: 'x10', y2: 'y5', x: 'x9', y: 'y4' },
      { type: 'Z' }
    ] }]
  },
  ribbon: {
    guides: [
      guide('adj1', 16667), guide('adj2', 50000), guide('a1', pin(0, 'adj1', 33333)), guide('a2', pin(25000, 'adj2', 75000)),
      guide('x10', sub('r', 'wd8')), guide('dx2', div(mul('w', 'a2'), 200000)), guide('x2', sub('hc', 'dx2')), guide('x9', add('hc', 'dx2')),
      guide('x3', sub('x2', 'wd32')), guide('x8', sub('x9', 'wd32')), guide('x5', sub('x2', 'wd8')), guide('x6', sub('x9', 'wd8')),
      guide('x4', sub('x5', 'wd32')), guide('x7', add('x6', 'wd32')), guide('y1', div(mul('h', 'a1'), 200000)),
      guide('y2', div(mul('h', 'a1'), 100000)), guide('y4', sub('b', 'y2')), guide('y3', div('y4', 2)), guide('hR', div(mul('h', 'a1'), 400000)),
      guide('y5', sub('b', 'hR')), guide('y6', sub('y2', 'hR'))
    ],
    textBounds: { left: 'x2', top: 'y2', right: sub('w', 'x9'), bottom: 0 },
    elements: [
      { kind: 'path', stroke: 'none', defaultJoin: 'round', commands: [
        { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'x4', y: 't' },
        { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: '3cd4', sweepAngle: 'cd2' }, { type: 'L', x: 'x3', y: 'y1' },
        { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: '3cd4', sweepAngle: -10800000 }, { type: 'L', x: 'x8', y: 'y2' },
        { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: 'cd4', sweepAngle: -10800000 }, { type: 'L', x: 'x7', y: 'y1' },
        { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: 'cd4', sweepAngle: 'cd2' }, { type: 'L', x: 'r', y: 't' },
        { type: 'L', x: 'x10', y: 'y3' }, { type: 'L', x: 'r', y: 'y4' }, { type: 'L', x: 'x9', y: 'y4' },
        { type: 'L', x: 'x9', y: 'y5' }, { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: 0, sweepAngle: 'cd4' },
        { type: 'L', x: 'x3', y: 'b' }, { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: 'cd4', sweepAngle: 'cd4' },
        { type: 'L', x: 'x2', y: 'y4' }, { type: 'L', x: 'l', y: 'y4' }, { type: 'L', x: 'wd8', y: 'y3' }, { type: 'Z' }
      ] },
      { kind: 'path', stroke: 'none', fill: 'darkenLess', defaultJoin: 'round', commands: [
        { type: 'M', x: 'x5', y: 'hR' }, { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: 0, sweepAngle: 'cd4' },
        { type: 'L', x: 'x3', y: 'y1' }, { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: '3cd4', sweepAngle: -10800000 },
        { type: 'L', x: 'x5', y: 'y2' }, { type: 'Z' },
        { type: 'M', x: 'x6', y: 'hR' }, { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: 'cd2', sweepAngle: -5400000 },
        { type: 'L', x: 'x8', y: 'y1' }, { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: '3cd4', sweepAngle: 'cd2' },
        { type: 'L', x: 'x6', y: 'y2' }, { type: 'Z' }
      ] },
      { kind: 'path', fill: 'none', defaultJoin: 'round', commands: [
        { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'x4', y: 't' },
        { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: '3cd4', sweepAngle: 'cd2' }, { type: 'L', x: 'x3', y: 'y1' },
        { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: '3cd4', sweepAngle: -10800000 }, { type: 'L', x: 'x8', y: 'y2' },
        { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: 'cd4', sweepAngle: -10800000 }, { type: 'L', x: 'x7', y: 'y1' },
        { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: 'cd4', sweepAngle: 'cd2' }, { type: 'L', x: 'r', y: 't' },
        { type: 'L', x: 'x10', y: 'y3' }, { type: 'L', x: 'r', y: 'y4' }, { type: 'L', x: 'x9', y: 'y4' },
        { type: 'L', x: 'x9', y: 'y5' }, { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: 0, sweepAngle: 'cd4' },
        { type: 'L', x: 'x3', y: 'b' }, { type: 'OA', rx: 'wd32', ry: 'hR', startAngle: 'cd4', sweepAngle: 'cd4' },
        { type: 'L', x: 'x2', y: 'y4' }, { type: 'L', x: 'l', y: 'y4' }, { type: 'L', x: 'wd8', y: 'y3' }, { type: 'Z' },
        { type: 'M', x: 'x5', y: 'hR' }, { type: 'L', x: 'x5', y: 'y2' }, { type: 'M', x: 'x6', y: 'y2' }, { type: 'L', x: 'x6', y: 'hR' },
        { type: 'M', x: 'x2', y: 'y4' }, { type: 'L', x: 'x2', y: 'y6' }, { type: 'M', x: 'x9', y: 'y6' }, { type: 'L', x: 'x9', y: 'y4' }
      ] }
    ]
  },
  ribbon2: createRibbon2Definition(),
  horizontalScroll: createHorizontalScrollDefinition(),
  verticalScroll: createVerticalScrollDefinition(),
  ellipseRibbon: createEllipseRibbonDefinition(),
  noSmoking: {
    guides: [
      guide('adj', 18750),
      guide('a', pin(0, 'adj', 50000)),
      guide('dr', div(mul('ss', 'a'), 100000)),
      guide('iwd2', sub('wd2', 'dr')),
      guide('ihd2', sub('hd2', 'dr')),
      guide('ang', at2('w', 'h')),
      guide('angDeg', div('ang', ANGLE_UNITS_PER_DEGREE)),
      guide('ct', cos('ihd2', 'angDeg')),
      guide('st', sin('iwd2', 'angDeg')),
      guide('m', modValue('ct', 'st', 0)),
      guide('n', div(mul('iwd2', 'ihd2'), 'm')),
      guide('drd2', div('dr', 2)),
      guide('dang', at2('n', 'drd2')),
      guide('2dang', add('dang', 'dang')),
      guide('swAng', add(sub(0, 'cd2'), '2dang')),
      guide('t3', at2('w', 'h')),
      guide('stAng1', sub('t3', 'dang')),
      guide('stAng2', sub('stAng1', 'cd2')),
      guide('stAng1Deg', div('stAng1', ANGLE_UNITS_PER_DEGREE)),
      guide('ct1', cos('ihd2', 'stAng1Deg')),
      guide('st1', sin('iwd2', 'stAng1Deg')),
      guide('m1', modValue('ct1', 'st1', 0)),
      guide('n1', div(mul('iwd2', 'ihd2'), 'm1')),
      guide('dx1', cos('n1', 'stAng1Deg')),
      guide('dy1', sin('n1', 'stAng1Deg')),
      guide('x1', add('hc', 'dx1')),
      guide('y1', add('vc', 'dy1')),
      guide('x2', sub('hc', 'dx1')),
      guide('y2', sub('vc', 'dy1')),
      guide('idx', cos('wd2', div(2700000, ANGLE_UNITS_PER_DEGREE))),
      guide('idy', sin('hd2', div(2700000, ANGLE_UNITS_PER_DEGREE))),
      guide('il', sub('hc', 'idx')),
      guide('ir', add('hc', 'idx')),
      guide('it', sub('vc', 'idy')),
      guide('ib', add('vc', 'idy'))
    ],
    textBounds: {
      left: 'il',
      top: 'it',
      right: sub('w', 'ir'),
      bottom: sub('h', 'ib')
    },
    elements: [
      {
        kind: 'path',
        fillRule: 'evenodd',
        clipRule: 'evenodd',
        commands: [
          { type: 'M', x: 'l', y: 'vc' },
          { type: 'OA', rx: 'wd2', ry: 'hd2', startAngle: 'cd2', sweepAngle: 'cd4' },
          { type: 'OA', rx: 'wd2', ry: 'hd2', startAngle: '3cd4', sweepAngle: 'cd4' },
          { type: 'OA', rx: 'wd2', ry: 'hd2', startAngle: 0, sweepAngle: 'cd4' },
          { type: 'OA', rx: 'wd2', ry: 'hd2', startAngle: 'cd4', sweepAngle: 'cd4' },
          { type: 'Z' },
          { type: 'M', x: 'x1', y: 'y1' },
          { type: 'OA', rx: 'iwd2', ry: 'ihd2', startAngle: 'stAng1', sweepAngle: 'swAng' },
          { type: 'Z' },
          { type: 'M', x: 'x2', y: 'y2' },
          { type: 'OA', rx: 'iwd2', ry: 'ihd2', startAngle: 'stAng2', sweepAngle: 'swAng' },
          { type: 'Z' }
        ]
      }
    ]
  },
  bevel: {
    guides: [
      guide('adj', 12500),
      guide('a', pin(0, 'adj', 50000)),
      guide('x1', div(mul('ss', 'a'), 100000)),
      guide('x2', sub('r', 'x1')),
      guide('y2', sub('b', 'x1'))
    ],
    textBounds: {
      left: 'x1',
      top: 'x1',
      right: 'x1',
      bottom: sub('h', 'y2')
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'x1', y: 'x1' },
          { type: 'L', x: 'x2', y: 'x1' },
          { type: 'L', x: 'x2', y: 'y2' },
          { type: 'L', x: 'x1', y: 'y2' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'lightenLess',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'x2', y: 'x1' },
          { type: 'L', x: 'x1', y: 'x1' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'darken',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'l', y: 'b' },
          { type: 'L', x: 'x1', y: 'y2' },
          { type: 'L', x: 'x2', y: 'y2' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'lighten',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'x1', y: 'x1' },
          { type: 'L', x: 'x1', y: 'y2' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'darken',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'r', y: 't' },
          { type: 'L', x: 'x2', y: 'x1' },
          { type: 'L', x: 'x2', y: 'y2' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'Z' }
        ]
      }
    ]
  },
  chevron: {
    guides: [
      guide('adj', 50000),
      guide('maxAdj', div(mul(100000, 'w'), 'ss')),
      guide('a', pin(0, 'adj', 'maxAdj')),
      guide('x1', div(mul('ss', 'a'), 100000)),
      guide('x2', sub('w', 'x1'))
    ],
    textBounds: {
      left: 'x1',
      top: mul('h', 0.12),
      right: sub('w', 'x2'),
      bottom: mul('h', 0.12)
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 0, y: 0 },
          { x: 'x2', y: 0 },
          { x: 'w', y: 'cy' },
          { x: 'x2', y: 'h' },
          { x: 0, y: 'h' },
          { x: 'x1', y: 'cy' }
        ]
      }
    ]
  },
  parallelogram: {
    guides: [
      guide('adj', 25000),
      guide('maxAdj', div(mul(100000, 'w'), 'ss')),
      guide('a', pin(0, 'adj', 'maxAdj')),
      guide('x2', div(mul('ss', 'a'), 100000)),
      guide('x5', sub('w', 'x2'))
    ],
    textBounds: {
      left: 'x2',
      top: mul('h', 0.12),
      right: 'x2',
      bottom: mul('h', 0.12)
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: [
          { x: 0, y: 'h' },
          { x: 'x2', y: 0 },
          { x: 'w', y: 0 },
          { x: 'x5', y: 'h' }
        ]
      }
    ]
  },
  trapezoid: {
    guides: [
      guide('adj', 25000),
      guide('maxAdj', div(mul(50000, 'w'), 'ss')),
      guide('a', pin(0, 'adj', 'maxAdj')),
      guide('x2', div(mul('ss', 'a'), 100000)),
      guide('x3', sub('w', 'x2'))
    ],
    textBounds: {
      left: 'x2',
      top: mul('h', 0.12),
      right: 'x2',
      bottom: mul('h', 0.12)
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: [
          { x: 0, y: 'h' },
          { x: 'x2', y: 0 },
          { x: 'x3', y: 0 },
          { x: 'w', y: 'h' }
        ]
      }
    ]
  },
  hexagon: {
    guides: [
      guide('adj', 25000),
      guide('vf', 115470),
      guide('maxAdj', div(mul(50000, 'w'), 'ss')),
      guide('a', pin(0, 'adj', 'maxAdj')),
      guide('x1', div(mul('ss', 'a'), 100000)),
      guide('x2', sub('w', 'x1')),
      guide('vr', div(mul('cy', 'vf'), 100000)),
      guide('yInset', sin('vr', 120)),
      guide('y1', sub('cy', 'yInset')),
      guide('y2', add('cy', 'yInset'))
    ],
    textBounds: {
      left: 'x1',
      top: 'y1',
      right: 'x1',
      bottom: sub('h', 'y2')
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: [
          { x: 0, y: 'cy' },
          { x: 'x1', y: 'y1' },
          { x: 'x2', y: 'y1' },
          { x: 'w', y: 'cy' },
          { x: 'x2', y: 'y2' },
          { x: 'x1', y: 'y2' }
        ]
      }
    ]
  },
  heptagon: createRegularPolygonDefinition(7, -90),
  triangle: {
    guides: [
      guide('adj', 50000),
      guide('a', pin(0, 'adj', 100000)),
      guide('x2', div(mul('w', 'a'), 100000))
    ],
    textBounds: {
      left: mul('w', 0.16),
      top: mul('h', 0.3),
      right: mul('w', 0.16),
      bottom: mul('h', 0.08)
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: [
          { x: 0, y: 'h' },
          { x: 'x2', y: 0 },
          { x: 'w', y: 'h' }
        ]
      }
    ]
  },
  pentagon: {
    guides: [
      guide('y1', mul('h', 0.3819660113)),
      guide('x2', mul('w', 0.1909830056)),
      guide('x3', mul('w', 0.8090169944))
    ],
    textBounds: {
      left: 'x2',
      top: 'y1',
      right: sub('w', 'x3'),
      bottom: mul('h', 0.08)
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: [
          { x: 0, y: 'y1' },
          { x: 'cx', y: 0 },
          { x: 'w', y: 'y1' },
          { x: 'x3', y: 'h' },
          { x: 'x2', y: 'h' }
        ]
      }
    ]
  },
  octagon: {
    guides: [
      guide('adj', 29289),
      guide('a', pin(0, 'adj', 50000)),
      guide('x1', div(mul('ss', 'a'), 100000)),
      guide('x2', sub('w', 'x1')),
      guide('y2', sub('h', 'x1'))
    ],
    textBounds: {
      // The reference preview keeps octagon labels noticeably wider than the
      // raw cut corner inset; using half the cut depth matches that behavior
      // more closely while still avoiding the clipped corners.
      left: div('x1', 2),
      top: div('x1', 2),
      right: div('x1', 2),
      bottom: div('x1', 2)
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: [
          { x: 0, y: 'x1' },
          { x: 'x1', y: 0 },
          { x: 'x2', y: 0 },
          { x: 'w', y: 'x1' },
          { x: 'w', y: 'y2' },
          { x: 'x2', y: 'h' },
          { x: 'x1', y: 'h' },
          { x: 0, y: 'y2' }
        ]
      }
    ]
  },
  decagon: createRegularPolygonDefinition(10, -90),
  dodecagon: createRegularPolygonDefinition(12, -90),
  diamond: {
    textBounds: {
      left: mul('w', 0.18),
      top: mul('h', 0.16),
      right: mul('w', 0.18),
      bottom: mul('h', 0.16)
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: [
          { x: 'cx', y: 0 },
          { x: 'w', y: 'cy' },
          { x: 'cx', y: 'h' },
          { x: 0, y: 'cy' }
        ]
      }
    ]
  },
  rtTriangle: {
    textBounds: {
      left: mul('w', 0.16),
      top: mul('h', 0.28),
      right: mul('w', 0.16),
      bottom: mul('h', 0.08)
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: [
          { x: 0, y: 0 },
          { x: 'w', y: 'h' },
          { x: 0, y: 'h' }
        ]
      }
    ]
  },
  star5: {
    guides: [
      guide('adj', 19098),
      guide('a', pin(0, 'adj', 50000)),
      guide('innerRx', div(mul('cx', 'a'), 50000)),
      guide('innerRy', div(mul('cy', 'a'), 50000))
    ],
    textBounds: {
      left: mul('w', 0.24),
      top: mul('h', 0.22),
      right: mul('w', 0.24),
      bottom: mul('h', 0.26)
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: [
          { x: add('cx', cos('cx', -90)), y: add('cy', sin('cy', -90)) },
          { x: add('cx', cos('innerRx', -54)), y: add('cy', sin('innerRy', -54)) },
          { x: add('cx', cos('cx', -18)), y: add('cy', sin('cy', -18)) },
          { x: add('cx', cos('innerRx', 18)), y: add('cy', sin('innerRy', 18)) },
          { x: add('cx', cos('cx', 54)), y: add('cy', sin('cy', 54)) },
          { x: add('cx', cos('innerRx', 90)), y: add('cy', sin('innerRy', 90)) },
          { x: add('cx', cos('cx', 126)), y: add('cy', sin('cy', 126)) },
          { x: add('cx', cos('innerRx', 162)), y: add('cy', sin('innerRy', 162)) },
          { x: add('cx', cos('cx', 198)), y: add('cy', sin('cy', 198)) },
          { x: add('cx', cos('innerRx', 234)), y: add('cy', sin('innerRy', 234)) }
        ]
      }
    ]
  },
  star4: createStarDefinition(4, 12500),
  star6: createStarDefinition(6, 28868),
  star7: createStarDefinition(7, 34601),
  star8: createStarDefinition(8, 41421),
  star10: createStarDefinition(10, 42533),
  star12: createStarDefinition(12, 37500),
  star16: createStarDefinition(16, 37500),
  star24: createStarDefinition(24, 37500),
  star32: createStarDefinition(32, 37500),
  wave: {
    guides: [
      guide('adj1', 12500),
      guide('adj2', 0),
      guide('a1', pin(0, 'adj1', 20000)),
      guide('a2', pin(-10000, 'adj2', 10000)),
      guide('y1', div(mul('h', 'a1'), 100000)),
      guide('dy2', div(mul('y1', 10), 3)),
      guide('y2', sub('y1', 'dy2')),
      guide('y3', add('y1', 'dy2')),
      guide('y4', sub('b', 'y1')),
      guide('y5', sub('y4', 'dy2')),
      guide('y6', add('y4', 'dy2')),
      guide('dx1', div(mul('w', 'a2'), 100000)),
      guide('of2', div(mul('w', 'a2'), 50000)),
      guide('x1', maxValue('dx1', sub(0, 'dx1'))),
      guide('dx2', ifElse(gt('of2', 0), 0, 'of2')),
      guide('x2', sub('l', 'dx2')),
      guide('dx5', ifElse(gt('of2', 0), 'of2', 0)),
      guide('x5', sub('r', 'dx5')),
      guide('dx3', div(add('dx2', 'x5'), 3)),
      guide('x3', add('x2', 'dx3')),
      guide('x4', div(add('x3', 'x5'), 2)),
      guide('x6', add('l', 'dx5')),
      guide('x10', add('r', 'dx2')),
      guide('x7', add('x6', 'dx3')),
      guide('x8', div(add('x7', 'x10'), 2)),
      guide('x9', sub('r', 'x1')),
      guide('xAdj', sub('hc', 'dx1')),
      guide('xAdj2', add('hc', 'dx1')),
      guide('il', maxValue('x2', 'x6')),
      guide('ir', minValue('x5', 'x10')),
      guide('it', div(mul('h', 'a1'), 50000)),
      guide('ib', sub('b', 'it'))
    ],
    textBounds: { left: 'il', top: 'it', right: sub('w', 'ir'), bottom: sub('h', 'ib') },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 'x2', y: 'y1' },
        { type: 'C', x1: 'x3', y1: 'y2', x2: 'x4', y2: 'y3', x: 'x5', y: 'y1' },
        { type: 'L', x: 'x10', y: 'y4' },
        { type: 'C', x1: 'x8', y1: 'y6', x2: 'x7', y2: 'y5', x: 'x6', y: 'y4' },
        { type: 'Z' }
      ]
    }]
  },
  moon: createMoonDefinition(),
  blockArc: createBlockArcDefinition(),
  foldedCorner: {
    guides: [
      guide('adj', 16667),
      guide('a', pin(0, 'adj', 50000)),
      guide('dy2', div(mul('ss', 'a'), 100000)),
      guide('dy1', div('dy2', 5)),
      guide('x1', sub('r', 'dy2')),
      guide('x2', add('x1', 'dy1')),
      guide('y2', sub('b', 'dy2')),
      guide('y1', add('y2', 'dy1'))
    ],
    textBounds: { left: mul('w', 0.08), top: mul('h', 0.08), right: mul('w', 0.08), bottom: mul('h', 0.08) },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        points: [
          { x: 0, y: 0 }, { x: 'w', y: 0 }, { x: 'w', y: 'y2' },
          { x: 'x1', y: 'h' }, { x: 0, y: 'h' }
        ]
      },
      {
        kind: 'polygon',
        fill: 'darkenLess',
        stroke: 'none',
        points: [{ x: 'x1', y: 'h' }, { x: 'x2', y: 'y1' }, { x: 'w', y: 'y2' }]
      },
      {
        kind: 'path',
        fill: 'none',
        commands: [
          { type: 'M', x: 'x1', y: 'h' },
          { type: 'L', x: 'x2', y: 'y1' },
          { type: 'L', x: 'w', y: 'y2' }
        ]
      }
    ]
  },
  heart: {
    textBounds: {
      left: mul('w', 0.16),
      top: mul('h', 0.17),
      right: mul('w', 0.16),
      bottom: mul('h', 0.2)
    },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 'hc', y: 'b' },
        { type: 'C', x1: mul('w', 0.34), y1: mul('h', 0.82), x2: 0, y2: mul('h', 0.62), x: 0, y: mul('h', 0.34) },
        { type: 'C', x1: 0, y1: mul('h', 0.12), x2: mul('w', 0.18), y2: 0, x: mul('w', 0.36), y: 0 },
        { type: 'C', x1: mul('w', 0.44), y1: 0, x2: mul('w', 0.49), y2: mul('h', 0.08), x: 'hc', y: mul('h', 0.17) },
        { type: 'C', x1: mul('w', 0.51), y1: mul('h', 0.08), x2: mul('w', 0.56), y2: 0, x: mul('w', 0.64), y: 0 },
        { type: 'C', x1: mul('w', 0.82), y1: 0, x2: 'w', y2: mul('h', 0.12), x: 'w', y: mul('h', 0.34) },
        { type: 'C', x1: 'w', y1: mul('h', 0.62), x2: mul('w', 0.66), y2: mul('h', 0.82), x: 'hc', y: 'b' },
        { type: 'Z' }
      ]
    }]
  },
  sun: createSunDefinition(),
  lightningBolt: {
    textBounds: { left: mul('w', 0.2), top: mul('h', 0.16), right: mul('w', 0.2), bottom: mul('h', 0.16) },
    elements: [{
      kind: 'polygon',
      defaultJoin: 'round',
      points: [
        { x: mul('w', 0.56), y: 0 },
        { x: mul('w', 0.18), y: mul('h', 0.56) },
        { x: mul('w', 0.43), y: mul('h', 0.56) },
        { x: mul('w', 0.3), y: 'h' },
        { x: mul('w', 0.82), y: mul('h', 0.34) },
        { x: mul('w', 0.54), y: mul('h', 0.34) }
      ]
    }]
  },
  leftBrace: {
    textBounds: { left: mul('w', 0.16), top: mul('h', 0.08), right: mul('w', 0.16), bottom: mul('h', 0.08) },
    elements: [{
      kind: 'path',
      defaultJoin: 'round',
      commands: [
        { type: 'M', x: 'r', y: 't' },
        { type: 'C', x1: mul('w', 0.68), y1: 't', x2: mul('w', 0.58), y2: mul('h', 0.1), x: mul('w', 0.58), y: mul('h', 0.25) },
        { type: 'C', x1: mul('w', 0.58), y1: mul('h', 0.38), x2: mul('w', 0.45), y2: mul('h', 0.43), x: mul('w', 0.45), y: 'vc' },
        { type: 'C', x1: mul('w', 0.45), y1: mul('h', 0.57), x2: mul('w', 0.58), y2: mul('h', 0.62), x: mul('w', 0.58), y: mul('h', 0.75) },
        { type: 'C', x1: mul('w', 0.58), y1: mul('h', 0.9), x2: mul('w', 0.68), y2: 'b', x: 'r', y: 'b' }
      ]
    }]
  },
  leftBracket: {
    textBounds: { left: mul('w', 0.18), top: mul('h', 0.08), right: mul('w', 0.18), bottom: mul('h', 0.08) },
    elements: [{ kind: 'path', defaultJoin: 'round', commands: [
      { type: 'M', x: 'r', y: 't' },
      { type: 'H', x: mul('w', 0.34) },
      { type: 'V', y: 'b' },
      { type: 'H', x: 'r' }
    ] }]
  },
  bracePair: {
    textBounds: { left: mul('w', 0.24), top: mul('h', 0.08), right: mul('w', 0.24), bottom: mul('h', 0.08) },
    elements: [
      { kind: 'path', defaultJoin: 'round', commands: [
        { type: 'M', x: mul('w', 0.48), y: 't' },
        { type: 'C', x1: mul('w', 0.4), y1: 't', x2: mul('w', 0.36), y2: mul('h', 0.1), x: mul('w', 0.36), y: mul('h', 0.25) },
        { type: 'C', x1: mul('w', 0.36), y1: mul('h', 0.38), x2: mul('w', 0.27), y2: mul('h', 0.43), x: mul('w', 0.27), y: 'vc' },
        { type: 'C', x1: mul('w', 0.27), y1: mul('h', 0.57), x2: mul('w', 0.36), y2: mul('h', 0.62), x: mul('w', 0.36), y: mul('h', 0.75) },
        { type: 'C', x1: mul('w', 0.36), y1: mul('h', 0.9), x2: mul('w', 0.4), y2: 'b', x: mul('w', 0.48), y: 'b' }
      ] },
      { kind: 'path', defaultJoin: 'round', commands: [
        { type: 'M', x: mul('w', 0.52), y: 't' },
        { type: 'C', x1: mul('w', 0.6), y1: 't', x2: mul('w', 0.64), y2: mul('h', 0.1), x: mul('w', 0.64), y: mul('h', 0.25) },
        { type: 'C', x1: mul('w', 0.64), y1: mul('h', 0.38), x2: mul('w', 0.73), y2: mul('h', 0.43), x: mul('w', 0.73), y: 'vc' },
        { type: 'C', x1: mul('w', 0.73), y1: mul('h', 0.57), x2: mul('w', 0.64), y2: mul('h', 0.62), x: mul('w', 0.64), y: mul('h', 0.75) },
        { type: 'C', x1: mul('w', 0.64), y1: mul('h', 0.9), x2: mul('w', 0.6), y2: 'b', x: mul('w', 0.52), y: 'b' }
      ] }
    ]
  },
  bracketPair: {
    textBounds: { left: mul('w', 0.22), top: mul('h', 0.08), right: mul('w', 0.22), bottom: mul('h', 0.08) },
    elements: [
      { kind: 'path', defaultJoin: 'round', commands: [
        { type: 'M', x: mul('w', 0.48), y: 't' }, { type: 'H', x: mul('w', 0.3) }, { type: 'V', y: 'b' }, { type: 'H', x: mul('w', 0.48) }
      ] },
      { kind: 'path', defaultJoin: 'round', commands: [
        { type: 'M', x: mul('w', 0.52), y: 't' }, { type: 'H', x: mul('w', 0.7) }, { type: 'V', y: 'b' }, { type: 'H', x: mul('w', 0.52) }
      ] }
    ]
  },
  teardrop: {
    guides: [
      guide('adj', 100000),
      guide('a', pin(0, 'adj', 200000)),
      guide('tipDx', div(mul('w', 'a'), 200000)),
      guide('tipDy', div(mul('h', 'a'), 200000)),
      guide('tipX', add('cx', 'tipDx')),
      guide('tipY', sub('cy', 'tipDy')),
      guide('topCtrlX', add('cx', div('tipDx', 2))),
      guide('rightCtrlY', sub('cy', div('tipDy', 2)))
    ],
    textBounds: {
      left: mul('w', 0.146447),
      top: mul('h', 0.277228),
      right: mul('w', 0.146447),
      bottom: mul('h', 0.277228)
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'w', y: 'cy' },
          {
            type: 'A',
            rx: 'cx',
            ry: 'cy',
            rotation: 0,
            largeArc: true,
            sweep: true,
            x: 'cx',
            y: 0
          },
          { type: 'Q', x1: 'topCtrlX', y1: 0, x: 'tipX', y: 'tipY' },
          { type: 'Q', x1: 'w', y1: 'rightCtrlY', x: 'w', y: 'cy' }
        ]
      }
    ]
  },
  homePlate: {
    guides: [
      guide('adj', 50000),
      guide('a', pin(0, 'adj', 100000)),
      guide('depth', div(mul('h', 'a'), 100000)),
      guide('x1', sub('w', 'depth'))
    ],
    textBounds: {
      left: mul('w', 0.08),
      top: mul('h', 0.12),
      right: sub('w', 'x1'),
      bottom: mul('h', 0.12)
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 0, y: 0 },
          { x: 'x1', y: 0 },
          { x: 'w', y: 'cy' },
          { x: 'x1', y: 'h' },
          { x: 0, y: 'h' }
        ]
      }
    ]
  },
  rightArrow: {
    guides: [
      guide('adj1', 47500),
      guide('adj2', 26000),
      guide('shaftInset', div(mul('h', pin(0, 'adj1', 100000)), 200000)),
      guide('headDepth', minValue(div(mul('w', pin(0, 'adj2', 100000)), 100000), 'hd2')),
      guide('headStart', sub('w', 'headDepth')),
      guide('y1', 'shaftInset'),
      guide('y2', sub('h', 'shaftInset'))
    ],
    textBounds: {
      left: mul('w', 0.08),
      top: 'y1',
      right: sub('w', 'headStart'),
      bottom: sub('h', 'y2')
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 0, y: 'y1' },
          { x: 'headStart', y: 'y1' },
          { x: 'headStart', y: 0 },
          { x: 'w', y: 'cy' },
          { x: 'headStart', y: 'h' },
          { x: 'headStart', y: 'y2' },
          { x: 0, y: 'y2' }
        ]
      }
    ]
  },
  notchedRightArrow: {
    guides: [
      guide('adj1', 50000),
      guide('adj2', 20000),
      guide('shaftInset', div(mul('h', pin(0, 'adj1', 100000)), 200000)),
      guide('headStart', sub('w', div(mul('w', pin(0, 'adj2', 100000)), 100000))),
      guide('notchX', minValue('shaftInset', sub('headStart', 1))),
      guide('y1', 'shaftInset'),
      guide('y2', sub('h', 'shaftInset'))
    ],
    textBounds: {
      left: mul('w', 0.08),
      top: 'y1',
      right: sub('w', 'headStart'),
      bottom: sub('h', 'y2')
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 0, y: 'y1' },
          { x: 'headStart', y: 'y1' },
          { x: 'headStart', y: 0 },
          { x: 'w', y: 'cy' },
          { x: 'headStart', y: 'h' },
          { x: 'headStart', y: 'y2' },
          { x: 0, y: 'y2' },
          { x: 'notchX', y: 'cy' }
        ]
      }
    ]
  },
  leftArrow: {
    guides: [
      guide('adj1', 50000),
      guide('adj2', 26000),
      guide('shaftInset', div(mul('h', pin(0, 'adj1', 100000)), 200000)),
      guide('headEnd', minValue(div(mul('w', pin(0, 'adj2', 100000)), 100000), 'hd2')),
      guide('y1', 'shaftInset'),
      guide('y2', sub('h', 'shaftInset'))
    ],
    textBounds: {
      left: 'headEnd',
      top: 'y1',
      right: mul('w', 0.08),
      bottom: sub('h', 'y2')
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 'w', y: 'y1' },
          { x: 'headEnd', y: 'y1' },
          { x: 'headEnd', y: 0 },
          { x: 0, y: 'cy' },
          { x: 'headEnd', y: 'h' },
          { x: 'headEnd', y: 'y2' },
          { x: 'w', y: 'y2' }
        ]
      }
    ]
  },
  leftRightArrow: {
    guides: [
      guide('adj1', 50000),
      guide('adj2', 24000),
      guide('shaftInset', div(mul('h', pin(0, 'adj1', 100000)), 200000)),
      guide('sideInsetRaw', div(mul('w', pin(0, 'adj2', 50000)), 100000)),
      guide('sideInset', minValue('sideInsetRaw', 'hd2')),
      guide('rightInset', sub('w', 'sideInset')),
      guide('y1', 'shaftInset'),
      guide('y2', sub('h', 'shaftInset'))
    ],
    textBounds: {
      left: 'sideInset',
      top: 'y1',
      right: 'sideInset',
      bottom: sub('h', 'y2')
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 'sideInset', y: 'y1' },
          { x: 'rightInset', y: 'y1' },
          { x: 'rightInset', y: 0 },
          { x: 'w', y: 'cy' },
          { x: 'rightInset', y: 'h' },
          { x: 'rightInset', y: 'y2' },
          { x: 'sideInset', y: 'y2' },
          { x: 'sideInset', y: 'h' },
          { x: 0, y: 'cy' },
          { x: 'sideInset', y: 0 }
        ]
      }
    ]
  },
  upArrow: {
    guides: [
      guide('adj1', 50000),
      guide('adj2', 25000),
      guide('shaftLeft', div(mul('w', pin(0, 'adj1', 100000)), 200000)),
      guide('shaftRight', sub('w', 'shaftLeft')),
      guide('headBaseYRaw', div(mul('h', pin(0, 'adj2', 100000)), 100000)),
      guide('headBaseY', minValue('headBaseYRaw', 'wd2'))
    ],
    textBounds: {
      left: 'shaftLeft',
      top: 'headBaseY',
      right: sub('w', 'shaftRight'),
      bottom: mul('h', 0.08)
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 'shaftLeft', y: 'headBaseY' },
          { x: 'shaftLeft', y: 'h' },
          { x: 'shaftRight', y: 'h' },
          { x: 'shaftRight', y: 'headBaseY' },
          { x: 'w', y: 'headBaseY' },
          { x: 'cx', y: 0 },
          { x: 0, y: 'headBaseY' }
        ]
      }
    ]
  },
  downArrow: {
    guides: [
      guide('adj1', 50000),
      guide('adj2', 75000),
      guide('shaftLeft', div(mul('w', pin(0, 'adj1', 100000)), 200000)),
      guide('shaftRight', sub('w', 'shaftLeft')),
      guide('headBaseYRaw', div(mul('h', pin(0, 'adj2', 100000)), 100000)),
      guide('headBaseY', minValue('headBaseYRaw', sub('h', 1)))
    ],
    textBounds: {
      left: 'shaftLeft',
      top: mul('h', 0.08),
      right: sub('w', 'shaftRight'),
      bottom: sub('h', 'headBaseY')
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 'shaftLeft', y: 0 },
          { x: 'shaftLeft', y: 'headBaseY' },
          { x: 0, y: 'headBaseY' },
          { x: 'cx', y: 'h' },
          { x: 'w', y: 'headBaseY' },
          { x: 'shaftRight', y: 'headBaseY' },
          { x: 'shaftRight', y: 0 }
        ]
      }
    ]
  },
  quadArrow: {
    guides: [
      guide('adj1', 22500),
      guide('adj2', 22500),
      guide('adj3', 22500),
      guide('shaftHalf', div(mul('ss', pin(0, 'adj2', 50000)), 100000)),
      guide('maxArmHalf', div(sub(100000, mul(pin(0, 'adj2', 50000), 2)), 2)),
      guide('armHalf', div(mul('ss', pin(0, 'adj1', add(pin(0, 'adj2', 50000), pin(0, 'adj2', 50000)))), 200000)),
      guide('headInset', div(mul('ss', pin(0, 'adj3', 'maxArmHalf')), 100000)),
      guide('armX1', sub('cx', 'armHalf')),
      guide('armX2', add('cx', 'armHalf')),
      guide('shaftX1', sub('cx', 'shaftHalf')),
      guide('shaftX2', add('cx', 'shaftHalf')),
      guide('armY1', sub('cy', 'armHalf')),
      guide('armY2', add('cy', 'armHalf')),
      guide('shaftY1', sub('cy', 'shaftHalf')),
      guide('shaftY2', add('cy', 'shaftHalf')),
      guide('headRightX', sub('w', 'headInset')),
      guide('headBottomY', sub('h', 'headInset')),
      guide('textInsetX', div(mul('armHalf', 'headInset'), maxValue('shaftHalf', 1)))
    ],
    textBounds: {
      left: 'textInsetX',
      top: 'armY1',
      right: sub('w', sub('w', 'textInsetX')),
      bottom: sub('h', 'armY2')
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 0, y: 'cy' },
          { x: 'headInset', y: 'shaftY1' },
          { x: 'headInset', y: 'armY1' },
          { x: 'armX1', y: 'armY1' },
          { x: 'armX1', y: 'headInset' },
          { x: 'shaftX1', y: 'headInset' },
          { x: 'cx', y: 0 },
          { x: 'shaftX2', y: 'headInset' },
          { x: 'armX2', y: 'headInset' },
          { x: 'armX2', y: 'armY1' },
          { x: 'headRightX', y: 'armY1' },
          { x: 'headRightX', y: 'shaftY1' },
          { x: 'w', y: 'cy' },
          { x: 'headRightX', y: 'shaftY2' },
          { x: 'headRightX', y: 'armY2' },
          { x: 'armX2', y: 'armY2' },
          { x: 'armX2', y: 'headBottomY' },
          { x: 'shaftX2', y: 'headBottomY' },
          { x: 'cx', y: 'h' },
          { x: 'shaftX1', y: 'headBottomY' },
          { x: 'armX1', y: 'headBottomY' },
          { x: 'armX1', y: 'armY2' },
          { x: 'headInset', y: 'armY2' },
          { x: 'headInset', y: 'shaftY2' }
        ]
      }
    ]
  },
  leftRightUpArrow: {
    guides: [
      guide('sideHeadInset', mul('w', 28.35 / 175)),
      guide('sideShoulderY', mul('h', 69.3 / 126)),
      guide('topHeadBaseY', mul('h', 28.35 / 126)),
      guide('topHeadInnerLeft', mul('w', 59.15 / 175)),
      guide('shaftLeft', mul('w', 73.325 / 175)),
      guide('shaftRight', mul('w', 101.675 / 175)),
      guide('topHeadInnerRight', mul('w', 115.85 / 175)),
      guide('barRight', mul('w', 146.65 / 175)),
      guide('barTop', mul('h', 83.475 / 126)),
      guide('barMid', mul('h', 97.65 / 126)),
      guide('barBottom', mul('h', 111.825 / 126))
    ],
    textBounds: {
      left: mul('w', 0.2),
      top: 'topHeadBaseY',
      right: mul('w', 0.2),
      bottom: sub('h', 'barBottom')
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        commands: [
          { type: 'M', x: 'l', y: 'barMid' },
          { type: 'L', x: 'sideHeadInset', y: 'sideShoulderY' },
          { type: 'L', x: 'sideHeadInset', y: 'barTop' },
          { type: 'L', x: 'shaftLeft', y: 'barTop' },
          { type: 'L', x: 'shaftLeft', y: 'topHeadBaseY' },
          { type: 'L', x: 'topHeadInnerLeft', y: 'topHeadBaseY' },
          { type: 'L', x: 'hc', y: 't' },
          { type: 'L', x: 'topHeadInnerRight', y: 'topHeadBaseY' },
          { type: 'L', x: 'shaftRight', y: 'topHeadBaseY' },
          { type: 'L', x: 'shaftRight', y: 'barTop' },
          { type: 'L', x: 'barRight', y: 'barTop' },
          { type: 'L', x: 'barRight', y: 'sideShoulderY' },
          { type: 'L', x: 'r', y: 'barMid' },
          { type: 'L', x: 'barRight', y: 'b' },
          { type: 'L', x: 'barRight', y: 'barBottom' },
          { type: 'L', x: 'sideHeadInset', y: 'barBottom' },
          { type: 'L', x: 'sideHeadInset', y: 'b' },
          { type: 'Z' }
        ]
      }
    ]
  },
  bentArrow: {
    guides: [
      guide('adj1', 26000),
      guide('adj2', 42000),
      guide('adj3', 18000),
      guide('a1', pin(12000, 'adj1', 38000)),
      guide('a2', pin(26000, 'adj2', 76000)),
      guide('a3', pin(16000, 'adj3', 42000)),
      guide('th', div(mul('ss', 'a1'), 100000)),
      guide('headLen', div(mul('ss', 'a3'), 100000)),
      guide('shaftEndX', maxValue(add('th', 1), sub('w', 'headLen'))),
      guide('bendRaw', div(mul('ss', 'a2'), 100000)),
      guide('bend', minValue('bendRaw', sub('shaftEndX', 1), sub('h', 1))),
      guide('topGap', maxValue(div('th', 2), mul('ss', 0.1))),
      guide('inner', maxValue(sub(sub('bend', 'th'), 'topGap'), 1)),
      guide('headH', maxValue(add('th', mul('th', 0.12)), mul('ss', 0.24))),
      guide('headHalf', div('headH', 2)),
      guide('headMid', add('topGap', 'headHalf')),
      guide('headBottom', add('topGap', 'headH')),
      guide('innerArcStartX', add('th', 'topGap'))
    ],
    textBounds: {
      left: mul('w', 0.08),
      top: mul('h', 0.18),
      right: mul('w', 0.22),
      bottom: mul('h', 0.18)
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        commands: [
          { type: 'M', x: 'w', y: 'headMid' },
          { type: 'L', x: 'shaftEndX', y: 'topGap' },
          { type: 'L', x: 'bend', y: 'topGap' },
          { type: 'OA', rx: sub('bend', 'topGap'), ry: sub('bend', 'topGap'), startAngle: '3cd4', sweepAngle: -5400000 },
          { type: 'L', x: 0, y: 'bend' },
          { type: 'L', x: 0, y: 'h' },
          { type: 'L', x: 'th', y: 'h' },
          { type: 'L', x: 'th', y: 'bend' },
          { type: 'L', x: 'innerArcStartX', y: 'bend' },
          { type: 'OA', rx: 'inner', ry: 'inner', startAngle: 'cd2', sweepAngle: 'cd4' },
          { type: 'L', x: 'shaftEndX', y: add('topGap', 'th') },
          { type: 'L', x: 'shaftEndX', y: 'headBottom' },
          { type: 'Z' }
        ]
      }
    ]
  },
  uturnArrow: {
    guides: [
      guide('adj1', 25000),
      guide('adj2', 25000),
      guide('adj3', 30000),
      guide('adj4', 45000),
      guide('adj5', 45000),
      guide('a2', pin(0, 'adj2', 25000)),
      guide('maxAdj1', mul('a2', 2)),
      guide('a1', pin(0, 'adj1', 'maxAdj1')),
      guide('q2', div(mul('a1', 'ss'), 'h')),
      guide('q3', sub(100000, 'q2')),
      guide('maxAdj3', div(mul('q3', 'h'), 'ss')),
      guide('a3', pin(0, 'adj3', 'maxAdj3')),
      guide('q1', add('a3', 'a1')),
      guide('minAdj5', div(mul('q1', 'ss'), 'h')),
      guide('a5', pin('minAdj5', 'adj5', 100000)),
      guide('th', div(mul('ss', 'a1'), 100000)),
      guide('aw2', div(mul('ss', 'a2'), 100000)),
      guide('th2', div('th', 2)),
      guide('dh2', sub('aw2', 'th2')),
      guide('y5', div(mul('h', 'a5'), 100000)),
      guide('ah', div(mul('ss', 'a3'), 100000)),
      guide('y4', sub('y5', 'ah')),
      guide('x9', sub('r', 'dh2')),
      guide('bw', div('x9', 2)),
      guide('bs', minValue('bw', 'y4')),
      guide('maxAdj4', div(mul('bs', 100000), 'ss')),
      guide('a4', pin(0, 'adj4', 'maxAdj4')),
      guide('bd', div(mul('ss', 'a4'), 100000)),
      guide('bd3', sub('bd', 'th')),
      guide('bd2', maxValue('bd3', 0)),
      guide('x3', add('th', 'bd2')),
      guide('x8', sub('r', 'aw2')),
      guide('x6', sub('x8', 'aw2')),
      guide('x7', add('x6', 'dh2')),
      guide('x4', sub('x9', 'bd')),
      guide('x5', sub('x7', 'bd2'))
    ],
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        commands: [
          { type: 'M', x: 'l', y: 'b' },
          { type: 'L', x: 'l', y: 'bd' },
          { type: 'OA', rx: 'bd', ry: 'bd', startAngle: 'cd2', sweepAngle: 'cd4' },
          { type: 'L', x: 'x4', y: 't' },
          { type: 'OA', rx: 'bd', ry: 'bd', startAngle: '3cd4', sweepAngle: 'cd4' },
          { type: 'L', x: 'x9', y: 'y4' },
          { type: 'L', x: 'r', y: 'y4' },
          { type: 'L', x: 'x8', y: 'y5' },
          { type: 'L', x: 'x6', y: 'y4' },
          { type: 'L', x: 'x7', y: 'y4' },
          { type: 'L', x: 'x7', y: 'x3' },
          { type: 'OA', rx: 'bd2', ry: 'bd2', startAngle: 0, sweepAngle: -5400000 },
          { type: 'L', x: 'x3', y: 'th' },
          { type: 'OA', rx: 'bd2', ry: 'bd2', startAngle: '3cd4', sweepAngle: -5400000 },
          { type: 'L', x: 'th', y: 'b' },
          { type: 'Z' }
        ]
      }
    ]
  },
  leftUpArrow: {
    guides: [
      guide('sideX', mul('w', 0.25)),
      guide('headBaseY', mul('h', 29.25 / 123)),
      guide('armY', mul('h', 64.5 / 123)),
      guide('barY', mul('h', 79.125 / 123)),
      guide('leftShoulderY', mul('h', 93.75 / 123)),
      guide('bodyBottomY', mul('h', 108.375 / 123)),
      guide('shaftLeft', mul('w', 0.625)),
      guide('headLeft', mul('w', 0.5)),
      guide('headTipX', mul('w', 0.75)),
      guide('shaftRight', mul('w', 0.875))
    ],
    textBounds: {
      left: 'sideX',
      top: 'barY',
      right: sub('w', 'shaftRight'),
      bottom: sub('h', 'bodyBottomY')
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 'l', y: 'leftShoulderY' },
          { x: 'sideX', y: 'armY' },
          { x: 'sideX', y: 'barY' },
          { x: 'shaftLeft', y: 'barY' },
          { x: 'shaftLeft', y: 'headBaseY' },
          { x: 'headLeft', y: 'headBaseY' },
          { x: 'headTipX', y: 't' },
          { x: 'r', y: 'headBaseY' },
          { x: 'shaftRight', y: 'headBaseY' },
          { x: 'shaftRight', y: 'bodyBottomY' },
          { x: 'sideX', y: 'bodyBottomY' },
          { x: 'sideX', y: 'b' }
        ]
      }
    ]
  },
  bentUpArrow: {
    guides: [
      guide('adj1', 25000),
      guide('adj2', 25000),
      guide('adj3', 25000),
      guide('a1', pin(0, 'adj1', 50000)),
      guide('a2', pin(0, 'adj2', 50000)),
      guide('a3', pin(0, 'adj3', 50000)),
      guide('y1', div(mul('ss', 'a3'), 100000)),
      guide('dx1', div(mul('ss', 'a2'), 50000)),
      guide('x1', sub('r', 'dx1')),
      guide('dx3', div(mul('ss', 'a2'), 100000)),
      guide('x3', sub('r', 'dx3')),
      guide('dx2', div(mul('ss', 'a1'), 200000)),
      guide('x2', sub('x3', 'dx2')),
      guide('x4', add('x3', 'dx2')),
      guide('dy2', div(mul('ss', 'a1'), 100000)),
      guide('y2', sub('b', 'dy2'))
    ],
    textBounds: {
      left: 'l',
      top: 'y2',
      right: sub('w', 'x4'),
      bottom: 't'
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 'l', y: 'y2' },
          { x: 'x2', y: 'y2' },
          { x: 'x2', y: 'y1' },
          { x: 'x1', y: 'y1' },
          { x: 'x3', y: 't' },
          { x: 'r', y: 'y1' },
          { x: 'x4', y: 'y1' },
          { x: 'x4', y: 'b' },
          { x: 'l', y: 'b' }
        ]
      }
    ]
  },
  accentBorderCallout1: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 112500), guide('adj4', -38333),
      guide('y1', div(mul('h', 'adj1'), 100000)),
      guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)),
      guide('x2', div(mul('w', 'adj4'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'x1', y: 't' }, { type: 'L', x: 'x1', y: 'b' }] },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' }] }
    ]
  },
  accentBorderCallout2: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 18750), guide('adj4', -16667),
      guide('adj5', 112500), guide('adj6', -46667),
      guide('y1', div(mul('h', 'adj1'), 100000)),
      guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)),
      guide('x2', div(mul('w', 'adj4'), 100000)),
      guide('y3', div(mul('h', 'adj5'), 100000)),
      guide('x3', div(mul('w', 'adj6'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'x1', y: 't' }, { type: 'L', x: 'x1', y: 'b' }] },
      { kind: 'path', fill: 'none', commands: [
        { type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' }, { type: 'L', x: 'x3', y: 'y3' }
      ] }
    ]
  },
  accentBorderCallout3: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 18750), guide('adj4', -16667),
      guide('adj5', 100000), guide('adj6', -16667), guide('adj7', 112963), guide('adj8', -8333),
      guide('y1', div(mul('h', 'adj1'), 100000)), guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)), guide('x2', div(mul('w', 'adj4'), 100000)),
      guide('y3', div(mul('h', 'adj5'), 100000)), guide('x3', div(mul('w', 'adj6'), 100000)),
      guide('y4', div(mul('h', 'adj7'), 100000)), guide('x4', div(mul('w', 'adj8'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'x1', y: 't' }, { type: 'L', x: 'x1', y: 'b' }] },
      { kind: 'path', fill: 'none', commands: [
        { type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' },
        { type: 'L', x: 'x3', y: 'y3' }, { type: 'L', x: 'x4', y: 'y4' }
      ] }
    ]
  },
  accentCallout1: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 112500), guide('adj4', -38333),
      guide('y1', div(mul('h', 'adj1'), 100000)), guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)), guide('x2', div(mul('w', 'adj4'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path', stroke: 'none', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'x1', y: 't' }, { type: 'L', x: 'x1', y: 'b' }] },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' }] }
    ]
  },
  accentCallout2: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 18750), guide('adj4', -16667),
      guide('adj5', 112500), guide('adj6', -46667),
      guide('y1', div(mul('h', 'adj1'), 100000)), guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)), guide('x2', div(mul('w', 'adj4'), 100000)),
      guide('y3', div(mul('h', 'adj5'), 100000)), guide('x3', div(mul('w', 'adj6'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path', stroke: 'none', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'x1', y: 't' }, { type: 'L', x: 'x1', y: 'b' }] },
      { kind: 'path', fill: 'none', commands: [
        { type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' }, { type: 'L', x: 'x3', y: 'y3' }
      ] }
    ]
  },
  accentCallout3: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 18750), guide('adj4', -16667),
      guide('adj5', 100000), guide('adj6', -16667), guide('adj7', 112963), guide('adj8', -8333),
      guide('y1', div(mul('h', 'adj1'), 100000)), guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)), guide('x2', div(mul('w', 'adj4'), 100000)),
      guide('y3', div(mul('h', 'adj5'), 100000)), guide('x3', div(mul('w', 'adj6'), 100000)),
      guide('y4', div(mul('h', 'adj7'), 100000)), guide('x4', div(mul('w', 'adj8'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path', stroke: 'none', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'x1', y: 't' }, { type: 'L', x: 'x1', y: 'b' }] },
      { kind: 'path', fill: 'none', commands: [
        { type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' },
        { type: 'L', x: 'x3', y: 'y3' }, { type: 'L', x: 'x4', y: 'y4' }
      ] }
    ]
  },
  borderCallout1: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 112500), guide('adj4', -38333),
      guide('y1', div(mul('h', 'adj1'), 100000)), guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)), guide('x2', div(mul('w', 'adj4'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' }] }
    ]
  },
  borderCallout2: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 18750), guide('adj4', -16667),
      guide('adj5', 112500), guide('adj6', -46667),
      guide('y1', div(mul('h', 'adj1'), 100000)), guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)), guide('x2', div(mul('w', 'adj4'), 100000)),
      guide('y3', div(mul('h', 'adj5'), 100000)), guide('x3', div(mul('w', 'adj6'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [
        { type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' }, { type: 'L', x: 'x3', y: 'y3' }
      ] }
    ]
  },
  borderCallout3: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 18750), guide('adj4', -16667),
      guide('adj5', 100000), guide('adj6', -16667), guide('adj7', 112963), guide('adj8', -8333),
      guide('y1', div(mul('h', 'adj1'), 100000)), guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)), guide('x2', div(mul('w', 'adj4'), 100000)),
      guide('y3', div(mul('h', 'adj5'), 100000)), guide('x3', div(mul('w', 'adj6'), 100000)),
      guide('y4', div(mul('h', 'adj7'), 100000)), guide('x4', div(mul('w', 'adj8'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [
        { type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' },
        { type: 'L', x: 'x3', y: 'y3' }, { type: 'L', x: 'x4', y: 'y4' }
      ] }
    ]
  },
  callout1: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 112500), guide('adj4', -38333),
      guide('y1', div(mul('h', 'adj1'), 100000)), guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)), guide('x2', div(mul('w', 'adj4'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path', stroke: 'none', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' }] }
    ]
  },
  callout2: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 18750), guide('adj4', -16667),
      guide('adj5', 112500), guide('adj6', -46667),
      guide('y1', div(mul('h', 'adj1'), 100000)), guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)), guide('x2', div(mul('w', 'adj4'), 100000)),
      guide('y3', div(mul('h', 'adj5'), 100000)), guide('x3', div(mul('w', 'adj6'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path', stroke: 'none', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [
        { type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' }, { type: 'L', x: 'x3', y: 'y3' }
      ] }
    ]
  },
  callout3: {
    guides: [
      guide('adj1', 18750), guide('adj2', -8333), guide('adj3', 18750), guide('adj4', -16667),
      guide('adj5', 100000), guide('adj6', -16667), guide('adj7', 112963), guide('adj8', -8333),
      guide('y1', div(mul('h', 'adj1'), 100000)), guide('x1', div(mul('w', 'adj2'), 100000)),
      guide('y2', div(mul('h', 'adj3'), 100000)), guide('x2', div(mul('w', 'adj4'), 100000)),
      guide('y3', div(mul('h', 'adj5'), 100000)), guide('x3', div(mul('w', 'adj6'), 100000)),
      guide('y4', div(mul('h', 'adj7'), 100000)), guide('x4', div(mul('w', 'adj8'), 100000))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path', stroke: 'none', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [
        { type: 'M', x: 'x1', y: 'y1' }, { type: 'L', x: 'x2', y: 'y2' },
        { type: 'L', x: 'x3', y: 'y3' }, { type: 'L', x: 'x4', y: 'y4' }
      ] }
    ]
  },
  lineInv: {
    elements: [
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'l', y: 'b' }, { type: 'L', x: 'r', y: 't' }] }
    ]
  },
  bentConnector2: {
    elements: [
      {
        kind: 'path', fill: 'none', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' }, { type: 'L', x: 'r', y: 'b' }
        ]
      }
    ]
  },
  bentConnector3: {
    guides: [
      guide('adj1', 50000),
      guide('x1', div(mul('w', 'adj1'), 100000))
    ],
    elements: [
      {
        kind: 'path', fill: 'none', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'x1', y: 't' },
          { type: 'L', x: 'x1', y: 'b' }, { type: 'L', x: 'r', y: 'b' }
        ]
      }
    ]
  },
  curvedConnector2: {
    elements: [
      {
        kind: 'path', fill: 'none', commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'Q', x1: 'r', y1: 't', x: 'r', y: 'b' }
        ]
      }
    ]
  },
  curvedConnector3: {
    guides: [
      guide('adj1', 50000),
      guide('x1', div(mul('w', 'adj1'), 100000))
    ],
    elements: [
      {
        kind: 'path', fill: 'none', commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'Q', x1: 'x1', y1: 't', x: 'x1', y: 'vc' },
          { type: 'Q', x1: 'x1', y1: 'b', x: 'r', y: 'b' }
        ]
      }
    ]
  },
  bentConnector4: {
    guides: [
      guide('adj1', 50000),
      guide('adj2', 50000),
      guide('x1', div(mul('w', 'adj1'), 100000)),
      guide('y2', div(mul('h', 'adj2'), 100000))
    ],
    elements: [
      {
        kind: 'path', fill: 'none', commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'x1', y: 't' },
          { type: 'L', x: 'x1', y: 'y2' },
          { type: 'L', x: 'r', y: 'y2' },
          { type: 'L', x: 'r', y: 'b' }
        ]
      }
    ]
  },
  bentConnector5: {
    guides: [
      guide('adj1', 50000),
      guide('adj2', 50000),
      guide('adj3', 50000),
      guide('x1', div(mul('w', 'adj1'), 100000)),
      guide('y2', div(mul('h', 'adj2'), 100000)),
      guide('x3', div(mul('w', 'adj3'), 100000))
    ],
    elements: [
      {
        kind: 'path', fill: 'none', commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'x1', y: 't' },
          { type: 'L', x: 'x1', y: 'y2' },
          { type: 'L', x: 'x3', y: 'y2' },
          { type: 'L', x: 'x3', y: 'b' },
          { type: 'L', x: 'r', y: 'b' }
        ]
      }
    ]
  },
  curvedConnector4: {
    guides: [
      guide('adj1', 50000),
      guide('adj2', 50000),
      guide('x1', div(mul('w', 'adj1'), 100000)),
      guide('x2', div(add('x1', 'r'), 2)),
      guide('y2', div(mul('h', 'adj2'), 100000)),
      guide('y1', div(add('t', 'y2'), 2))
    ],
    elements: [
      {
        kind: 'path', fill: 'none', commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'Q', x1: 'x1', y1: 't', x: 'x1', y: 'y1' },
          { type: 'Q', x1: 'x1', y1: 'y2', x: 'x2', y: 'y2' },
          { type: 'Q', x1: 'r', y1: 'y2', x: 'r', y: 'b' }
        ]
      }
    ]
  },
  curvedConnector5: {
    guides: [
      guide('adj1', 50000),
      guide('adj2', 50000),
      guide('adj3', 50000),
      guide('x1', div(mul('w', 'adj1'), 100000)),
      guide('x3', div(mul('w', 'adj3'), 100000)),
      guide('x2', div(add('x1', 'x3'), 2)),
      guide('y2', div(mul('h', 'adj2'), 100000)),
      guide('y1', div(add('t', 'y2'), 2)),
      guide('y3', div(add('y2', 'b'), 2))
    ],
    elements: [
      {
        kind: 'path', fill: 'none', commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'Q', x1: 'x1', y1: 't', x: 'x1', y: 'y1' },
          { type: 'Q', x1: 'x1', y1: 'y2', x: 'x2', y: 'y2' },
          { type: 'Q', x1: 'x3', y1: 'y2', x: 'x3', y: 'y3' },
          { type: 'Q', x1: 'x3', y1: 'b', x: 'r', y: 'b' }
        ]
      }
    ]
  },
  irregularSeal1: {
    textBounds: {
      left: mul('w', 4680 / 21600),
      top: mul('h', 6660 / 21600),
      right: mul('w', 5940 / 21600),
      bottom: mul('h', 6660 / 21600)
    },
    elements: [
      {
        kind: 'polygon',
        points: [
          { x: mul('w', 10800 / 21600), y: mul('h', 5940 / 21600) },
          { x: mul('w', 14760 / 21600), y: 0 },
          { x: mul('w', 14400 / 21600), y: mul('h', 5400 / 21600) },
          { x: mul('w', 19080 / 21600), y: mul('h', 4500 / 21600) },
          { x: mul('w', 17280 / 21600), y: mul('h', 7560 / 21600) },
          { x: 'r', y: mul('h', 8460 / 21600) },
          { x: mul('w', 18180 / 21600), y: mul('h', 10980 / 21600) },
          { x: 'r', y: mul('h', 14040 / 21600) },
          { x: mul('w', 17100 / 21600), y: mul('h', 13680 / 21600) },
          { x: mul('w', 18360 / 21600), y: mul('h', 18720 / 21600) },
          { x: mul('w', 14220 / 21600), y: mul('h', 15120 / 21600) },
          { x: mul('w', 13500 / 21600), y: mul('h', 20340 / 21600) },
          { x: mul('w', 10800 / 21600), y: mul('h', 15660 / 21600) },
          { x: mul('w', 8820 / 21600), y: 'b' },
          { x: mul('w', 8100 / 21600), y: mul('h', 16200 / 21600) },
          { x: mul('w', 4860 / 21600), y: mul('h', 18000 / 21600) },
          { x: mul('w', 5940 / 21600), y: mul('h', 14760 / 21600) },
          { x: 0, y: mul('h', 15300 / 21600) },
          { x: mul('w', 3780 / 21600), y: mul('h', 12420 / 21600) },
          { x: 0, y: mul('h', 9000 / 21600) },
          { x: mul('w', 4680 / 21600), y: mul('h', 8100 / 21600) },
          { x: 0, y: mul('h', 2700 / 21600) },
          { x: mul('w', 7740 / 21600), y: mul('h', 6840 / 21600) },
          { x: mul('w', 8820 / 21600), y: mul('h', 2700 / 21600) }
        ]
      }
    ]
  },
  irregularSeal2: {
    textBounds: {
      left: mul('w', 5580 / 21600),
      top: mul('h', 6300 / 21600),
      right: mul('w', 5400 / 21600),
      bottom: mul('h', 6660 / 21600)
    },
    elements: [
      {
        kind: 'polygon',
        points: [
          { x: mul('w', 11340 / 21600), y: mul('h', 4680 / 21600) },
          { x: mul('w', 14400 / 21600), y: 0 },
          { x: mul('w', 14040 / 21600), y: mul('h', 4320 / 21600) },
          { x: mul('w', 17640 / 21600), y: mul('h', 3600 / 21600) },
          { x: mul('w', 16200 / 21600), y: mul('h', 5940 / 21600) },
          { x: mul('w', 19980 / 21600), y: mul('h', 6660 / 21600) },
          { x: mul('w', 16920 / 21600), y: mul('h', 8640 / 21600) },
          { x: 'r', y: mul('h', 10980 / 21600) },
          { x: mul('w', 16380 / 21600), y: mul('h', 10800 / 21600) },
          { x: mul('w', 17820 / 21600), y: mul('h', 15120 / 21600) },
          { x: mul('w', 13320 / 21600), y: mul('h', 12060 / 21600) },
          { x: mul('w', 12420 / 21600), y: mul('h', 16560 / 21600) },
          { x: mul('w', 9540 / 21600), y: mul('h', 12420 / 21600) },
          { x: mul('w', 7200 / 21600), y: mul('h', 18180 / 21600) },
          { x: mul('w', 6300 / 21600), y: mul('h', 12960 / 21600) },
          { x: mul('w', 3060 / 21600), y: mul('h', 14760 / 21600) },
          { x: mul('w', 4140 / 21600), y: mul('h', 11520 / 21600) },
          { x: 0, y: mul('h', 12060 / 21600) },
          { x: mul('w', 2700 / 21600), y: mul('h', 9540 / 21600) },
          { x: 0, y: mul('h', 6660 / 21600) },
          { x: mul('w', 3420 / 21600), y: mul('h', 5760 / 21600) },
          { x: 0, y: mul('h', 1440 / 21600) },
          { x: mul('w', 6120 / 21600), y: mul('h', 4680 / 21600) },
          { x: mul('w', 7020 / 21600), y: mul('h', 1440 / 21600) },
          { x: mul('w', 9540 / 21600), y: mul('h', 4140 / 21600) },
          { x: mul('w', 11340 / 21600), y: 0 }
        ]
      }
    ]
  },
  actionButtonBlank: {
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      }
    ]
  },
  actionButtonForwardNext: {
    guides: [
      guide('g', mul('ss', 0.375)),
      guide('x1', sub('hc', 'g')),
      guide('x2', add('hc', 'g')),
      guide('y1', sub('vc', 'g')),
      guide('y2', add('vc', 'g'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'x1', y: 'y1' },
          { x: 'x2', y: 'vc' },
          { x: 'x1', y: 'y2' }
        ]
      }
    ]
  },
  actionButtonBackPrevious: {
    guides: [
      guide('g', mul('ss', 0.375)),
      guide('x1', sub('hc', 'g')),
      guide('x2', add('hc', 'g')),
      guide('y1', sub('vc', 'g')),
      guide('y2', add('vc', 'g'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'x2', y: 'y1' },
          { x: 'x1', y: 'vc' },
          { x: 'x2', y: 'y2' }
        ]
      }
    ]
  },
  actionButtonBeginning: {
    guides: [
      guide('g', mul('ss', 0.375)),
      guide('bar', mul('ss', 0.125)),
      guide('x1', sub('hc', 'g')),
      guide('x2', add('x1', 'bar')),
      guide('x3', add('x2', mul('ss', 0.0625))),
      guide('x4', add('hc', 'g')),
      guide('y1', sub('vc', 'g')),
      guide('y2', add('vc', 'g'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'x1', y: 'y1' },
          { x: 'x2', y: 'y1' },
          { x: 'x2', y: 'y2' },
          { x: 'x1', y: 'y2' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'x4', y: 'y1' },
          { x: 'x3', y: 'vc' },
          { x: 'x4', y: 'y2' }
        ]
      }
    ]
  },
  actionButtonEnd: {
    guides: [
      guide('g', mul('ss', 0.375)),
      guide('bar', mul('ss', 0.125)),
      guide('x1', sub('hc', 'g')),
      guide('x4', add('hc', 'g')),
      guide('x3', sub('x4', 'bar')),
      guide('x2', sub('x3', mul('ss', 0.0625))),
      guide('y1', sub('vc', 'g')),
      guide('y2', add('vc', 'g'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'x1', y: 'y1' },
          { x: 'x2', y: 'vc' },
          { x: 'x1', y: 'y2' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'x3', y: 'y1' },
          { x: 'x4', y: 'y1' },
          { x: 'x4', y: 'y2' },
          { x: 'x3', y: 'y2' }
        ]
      }
    ]
  },
  actionButtonHome: {
    guides: [
      guide('g', mul('ss', 0.375)),
      guide('x1', sub('hc', 'g')),
      guide('x2', add('hc', 'g')),
      guide('x3', sub('hc', mul('ss', 0.25))),
      guide('x4', add('hc', mul('ss', 0.25))),
      guide('y1', sub('vc', 'g')),
      guide('y2', 'vc'),
      guide('y3', add('vc', 'g'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'hc', y: 'y1' },
          { x: 'x2', y: 'y2' },
          { x: 'x1', y: 'y2' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'x3', y: 'y2' },
          { x: 'x4', y: 'y2' },
          { x: 'x4', y: 'y3' },
          { x: 'x3', y: 'y3' }
        ]
      }
    ]
  },
  actionButtonDocument: {
    guides: [
      guide('g', mul('ss', 0.375)),
      guide('x1', sub('hc', mul('ss', 0.28))),
      guide('x3', add('hc', mul('ss', 0.28))),
      guide('x2', sub('x3', mul('ss', 0.16))),
      guide('y1', sub('vc', 'g')),
      guide('y2', add('y1', mul('ss', 0.16))),
      guide('y3', add('vc', 'g'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'x1', y: 'y1' },
          { x: 'x2', y: 'y1' },
          { x: 'x3', y: 'y2' },
          { x: 'x3', y: 'y3' },
          { x: 'x1', y: 'y3' }
        ]
      }
    ]
  },
  actionButtonReturn: {
    guides: [
      guide('g', mul('ss', 0.375)),
      guide('x1', sub('hc', 'g')),
      guide('x2', add('hc', 'g')),
      guide('y1', sub('vc', 'g')),
      guide('y2', add('vc', 'g'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'none',
        commands: [
          { type: 'M', x: 'x2', y: 'y1' },
          { type: 'L', x: 'x2', y: 'vc' },
          { type: 'Q', x1: 'x2', y1: 'y2', x: 'hc', y: 'y2' },
          { type: 'Q', x1: 'x1', y1: 'y2', x: 'x1', y: 'vc' },
          { type: 'L', x: 'x1', y: 'y1' }
        ]
      }
    ]
  },
  actionButtonSound: {
    guides: [
      guide('g', mul('ss', 0.375)),
      guide('x1', sub('hc', 'g')),
      guide('x2', sub('hc', mul('ss', 0.125))),
      guide('x3', add('hc', mul('ss', 0.1875))),
      guide('y1', sub('vc', 'g')),
      guide('y2', sub('vc', mul('ss', 0.125))),
      guide('y3', add('vc', mul('ss', 0.125))),
      guide('y4', add('vc', 'g'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'x1', y: 'y2' },
          { x: 'x2', y: 'y2' },
          { x: 'x3', y: 'y1' },
          { x: 'x3', y: 'y4' },
          { x: 'x2', y: 'y3' },
          { x: 'x1', y: 'y3' }
        ]
      }
    ]
  },
  actionButtonMovie: {
    guides: [
      guide('g', mul('ss', 0.375)),
      guide('x1', sub('hc', 'g')),
      guide('x2', add('hc', mul('ss', 0.125))),
      guide('x3', add('hc', 'g')),
      guide('y1', sub('vc', mul('ss', 0.25))),
      guide('y2', add('vc', mul('ss', 0.25)))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'x1', y: 'y1' },
          { x: 'x2', y: 'y1' },
          { x: 'x2', y: 'y2' },
          { x: 'x1', y: 'y2' }
        ]
      },
      {
        kind: 'polygon',
        fillOpacity: 0.25,
        points: [
          { x: 'x2', y: 'vc' },
          { x: 'x3', y: 'y1' },
          { x: 'x3', y: 'y2' }
        ]
      }
    ]
  },
  actionButtonInformation: {
    guides: [
      guide('rIcon', mul('ss', 0.375))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      { kind: 'circle', fillOpacity: 0.25, cx: 'hc', cy: 'vc', r: 'rIcon' }
    ]
  },
  actionButtonHelp: {
    guides: [
      guide('rIcon', mul('ss', 0.375))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      { kind: 'circle', fillOpacity: 0.25, cx: 'hc', cy: 'vc', r: 'rIcon' }
    ]
  },
  cloudCallout: {
    guides: [
      guide('adj1', -20833),
      guide('adj2', 62500),
      guide('dxPos', div(mul('w', 'adj1'), 100000)),
      guide('dyPos', div(mul('h', 'adj2'), 100000)),
      guide('xPos', add('hc', 'dxPos')),
      guide('yPos', add('vc', 'dyPos')),
      guide('cx1', add('hc', mul('dxPos', 0.55))),
      guide('cy1', add('vc', mul('dyPos', 0.55))),
      guide('cx2', add('hc', mul('dxPos', 0.78))),
      guide('cy2', add('vc', mul('dyPos', 0.78))),
      guide('r1', mul('ss', 0.085)),
      guide('r2', mul('ss', 0.055)),
      guide('r3', mul('ss', 0.03))
    ],
    textBounds: {
      left: mul('w', 0.16),
      top: mul('h', 0.2),
      right: mul('w', 0.16),
      bottom: mul('h', 0.2)
    },
    elements: [
      {
        kind: 'ellipse',
        cx: 'hc',
        cy: 'vc',
        rx: mul('w', 0.48),
        ry: mul('h', 0.44)
      },
      { kind: 'circle', cx: 'cx1', cy: 'cy1', r: 'r1' },
      { kind: 'circle', cx: 'cx2', cy: 'cy2', r: 'r2' },
      { kind: 'circle', cx: 'xPos', cy: 'yPos', r: 'r3' }
    ]
  },
  swooshArrow: {
    guides: [
      guide('adj1', 25000),
      guide('adj2', 16667),
      guide('y1', div(mul('h', 'adj1'), 100000)),
      guide('x1', sub('r', div(mul('w', 'adj2'), 100000))),
      guide('y2', add('y1', mul('h', 0.22)))
    ],
    textBounds: {
      left: mul('w', 0.2),
      top: mul('h', 0.35),
      right: mul('w', 0.25),
      bottom: mul('h', 0.2)
    },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 'b' },
          { type: 'Q', x1: mul('w', 0.12), y1: 'y1', x: 'x1', y: 'y1' },
          { type: 'L', x: 'x1', y: 't' },
          { type: 'L', x: 'r', y: 'y2' },
          { type: 'L', x: 'x1', y: add('y2', mul('h', 0.22)) },
          { type: 'L', x: 'x1', y: add('y1', mul('h', 0.28)) },
          { type: 'Q', x1: mul('w', 0.28), y1: add('y1', mul('h', 0.28)), x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      }
    ]
  },
  cornerTabs: {
    guides: [
      guide('dx', mul('ss', 0.125)),
      guide('x1', add('l', 'dx')),
      guide('x2', sub('r', 'dx')),
      guide('y1', add('t', 'dx')),
      guide('y2', sub('b', 'dx'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      { kind: 'polygon', points: [{ x: 'l', y: 't' }, { x: 'x1', y: 't' }, { x: 'l', y: 'y1' }] },
      { kind: 'polygon', points: [{ x: 'r', y: 't' }, { x: 'r', y: 'y1' }, { x: 'x2', y: 't' }] },
      { kind: 'polygon', points: [{ x: 'r', y: 'b' }, { x: 'x2', y: 'b' }, { x: 'r', y: 'y2' }] },
      { kind: 'polygon', points: [{ x: 'l', y: 'b' }, { x: 'l', y: 'y2' }, { x: 'x1', y: 'b' }] }
    ]
  },
  squareTabs: {
    guides: [
      guide('dx', mul('ss', 0.125)),
      guide('x1', add('l', 'dx')),
      guide('x2', sub('r', 'dx')),
      guide('y1', add('t', 'dx')),
      guide('y2', sub('b', 'dx'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      { kind: 'polygon', points: [{ x: 'l', y: 't' }, { x: 'x1', y: 't' }, { x: 'x1', y: 'y1' }, { x: 'l', y: 'y1' }] },
      { kind: 'polygon', points: [{ x: 'x2', y: 't' }, { x: 'r', y: 't' }, { x: 'r', y: 'y1' }, { x: 'x2', y: 'y1' }] },
      { kind: 'polygon', points: [{ x: 'x2', y: 'y2' }, { x: 'r', y: 'y2' }, { x: 'r', y: 'b' }, { x: 'x2', y: 'b' }] },
      { kind: 'polygon', points: [{ x: 'l', y: 'y2' }, { x: 'x1', y: 'y2' }, { x: 'x1', y: 'b' }, { x: 'l', y: 'b' }] }
    ]
  },
  plaqueTabs: {
    guides: [
      guide('dx', mul('ss', 0.125)),
      guide('x1', add('l', 'dx')),
      guide('x2', sub('r', 'dx')),
      guide('y1', add('t', 'dx')),
      guide('y2', sub('b', 'dx'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      { kind: 'path', commands: [{ type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'x1', y: 't' }, { type: 'Q', x1: 'x1', y1: 'y1', x: 'l', y: 'y1' }, { type: 'Z' }] },
      { kind: 'path', commands: [{ type: 'M', x: 'r', y: 't' }, { type: 'L', x: 'r', y: 'y1' }, { type: 'Q', x1: 'x2', y1: 'y1', x: 'x2', y: 't' }, { type: 'Z' }] },
      { kind: 'path', commands: [{ type: 'M', x: 'r', y: 'b' }, { type: 'L', x: 'x2', y: 'b' }, { type: 'Q', x1: 'x2', y1: 'y2', x: 'r', y: 'y2' }, { type: 'Z' }] },
      { kind: 'path', commands: [{ type: 'M', x: 'l', y: 'b' }, { type: 'L', x: 'l', y: 'y2' }, { type: 'Q', x1: 'x1', y1: 'y2', x: 'x1', y: 'b' }, { type: 'Z' }] }
    ]
  },
  pieWedge: {
    textBounds: { left: mul('w', 0.45), top: mul('h', 0.45), right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 'b' },
          { type: 'A', rx: 'w', ry: 'h', rotation: 0, largeArc: 0, sweep: 1, x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' },
          { type: 'Z' }
        ]
      }
    ]
  },
  chartPlus: {
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'hc', y: 't' }, { type: 'L', x: 'hc', y: 'b' }] },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'l', y: 'vc' }, { type: 'L', x: 'r', y: 'vc' }] }
    ]
  },
  chartX: {
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 'b' }] },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'r', y: 't' }, { type: 'L', x: 'l', y: 'b' }] }
    ]
  },
  chartStar: {
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [
      {
        kind: 'path',
        commands: [
          { type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'b' }, { type: 'L', x: 'l', y: 'b' }, { type: 'Z' }
        ]
      },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'hc', y: 't' }, { type: 'L', x: 'hc', y: 'b' }] },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'l', y: 'vc' }, { type: 'L', x: 'r', y: 'vc' }] },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'l', y: 't' }, { type: 'L', x: 'r', y: 'b' }] },
      { kind: 'path', fill: 'none', commands: [{ type: 'M', x: 'r', y: 't' }, { type: 'L', x: 'l', y: 'b' }] }
    ]
  },
  nonIsoscelesTrapezoid: {
    guides: [
      guide('adj1', 25000),
      guide('adj2', 25000),
      guide('a1', pin(0, 'adj1', 50000)),
      guide('a2', pin(0, 'adj2', 50000)),
      guide('x1', div(mul('ss', 'a1'), 100000)),
      guide('dx2', div(mul('ss', 'a2'), 100000)),
      guide('x2', sub('r', 'dx2')),
      guide('il', div('x1', 2)),
      guide('ir', div('dx2', 2))
    ],
    textBounds: { left: 'il', top: 0, right: 'ir', bottom: 0 },
    elements: [
      {
        kind: 'polygon',
        points: [
          { x: 'l', y: 'b' },
          { x: 'x1', y: 't' },
          { x: 'x2', y: 't' },
          { x: 'r', y: 'b' }
        ]
      }
    ]
  },
  leftRightCircularArrow: {
    guides: [
      guide('rx', mul('w', 0.42)),
      guide('ry', mul('h', 0.42)),
      guide('x1', sub('hc', 'rx')),
      guide('x2', add('hc', 'rx')),
      guide('head', mul('ss', 0.14))
    ],
    textBounds: { left: mul('w', 0.25), top: mul('h', 0.25), right: mul('w', 0.25), bottom: mul('h', 0.25) },
    elements: [
      {
        kind: 'path',
        fill: 'none',
        commands: [
          { type: 'M', x: 'x1', y: 'vc' },
          { type: 'A', rx: 'rx', ry: 'ry', rotation: 0, largeArc: 1, sweep: 1, x: 'x2', y: 'vc' }
        ]
      },
      {
        kind: 'polygon',
        points: [
          { x: 'x1', y: add('vc', 'head') },
          { x: sub('x1', 'head'), y: 'vc' },
          { x: add('x1', 'head'), y: 'vc' }
        ]
      },
      {
        kind: 'polygon',
        points: [
          { x: 'x2', y: add('vc', 'head') },
          { x: sub('x2', 'head'), y: 'vc' },
          { x: add('x2', 'head'), y: 'vc' }
        ]
      }
    ]
  },
  leftRightRibbon: {
    guides: [
      guide('adj1', 50000),
      guide('adj2', 50000),
      guide('adj3', 16667),
      guide('y1', div(mul('h', 'adj1'), 100000)),
      guide('x1', div(mul('w', 'adj3'), 100000)),
      guide('x2', sub('r', 'x1')),
      guide('dy', div(mul('h', 'adj2'), 200000)),
      guide('y2', sub('vc', 'dy')),
      guide('y3', add('vc', 'dy'))
    ],
    textBounds: { left: 'x1', top: 'y2', right: 'x1', bottom: sub('b', 'y3') },
    elements: [
      {
        kind: 'polygon',
        points: [
          { x: 'l', y: 'vc' },
          { x: 'x1', y: 't' },
          { x: 'x1', y: 'y2' },
          { x: 'x2', y: 'y2' },
          { x: 'x2', y: 't' },
          { x: 'r', y: 'vc' },
          { x: 'x2', y: 'b' },
          { x: 'x2', y: 'y3' },
          { x: 'x1', y: 'y3' },
          { x: 'x1', y: 'b' }
        ]
      }
    ]
  },
  rightArrowCallout: {
    guides: [
      guide('adj1', 25000),
      guide('adj2', 25000),
      guide('adj3', 25000),
      guide('adj4', 64977),
      guide('maxAdj2', div(mul(50000, 'h'), 'ss')),
      guide('a2', pin(0, 'adj2', 'maxAdj2')),
      guide('maxAdj1', mul('a2', 2)),
      guide('a1', pin(0, 'adj1', 'maxAdj1')),
      guide('maxAdj3', div(mul(100000, 'w'), 'ss')),
      guide('a3', pin(0, 'adj3', 'maxAdj3')),
      guide('q2', div(mul('a3', 'ss'), 'w')),
      guide('maxAdj4', sub(100000, 'q2')),
      guide('a4', pin(0, 'adj4', 'maxAdj4')),
      guide('dy1', div(mul('ss', 'a2'), 100000)),
      guide('dy2', div(mul('ss', 'a1'), 200000)),
      guide('y1', sub('vc', 'dy1')),
      guide('y2', sub('vc', 'dy2')),
      guide('y3', add('vc', 'dy2')),
      guide('y4', add('vc', 'dy1')),
      guide('dx3', div(mul('ss', 'a3'), 100000)),
      guide('x3', sub('r', 'dx3')),
      guide('x2', div(mul('w', 'a4'), 100000)),
      guide('x1', div('x2', 2))
    ],
    textBounds: {
      left: 'l',
      top: 't',
      right: sub('w', 'x2'),
      bottom: 't'
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 'l', y: 't' },
          { x: 'x2', y: 't' },
          { x: 'x2', y: 'y2' },
          { x: 'x3', y: 'y2' },
          { x: 'x3', y: 'y1' },
          { x: 'r', y: 'vc' },
          { x: 'x3', y: 'y4' },
          { x: 'x3', y: 'y3' },
          { x: 'x2', y: 'y3' },
          { x: 'x2', y: 'b' },
          { x: 'l', y: 'b' }
        ]
      }
    ]
  },
  leftArrowCallout: {
    guides: [
      guide('headRight', mul('w', 22 / 120)),
      guide('bodyLeft', mul('w', 42.028 / 120)),
      guide('headTop', mul('h', 22 / 88)),
      guide('shaftTop', mul('h', 33 / 88)),
      guide('shaftBottom', mul('h', 55 / 88)),
      guide('headBottom', mul('h', 66 / 88))
    ],
    textBounds: {
      left: 'bodyLeft',
      top: 't',
      right: 'l',
      bottom: 't'
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 'l', y: 'vc' },
          { x: 'headRight', y: 'headTop' },
          { x: 'headRight', y: 'shaftTop' },
          { x: 'bodyLeft', y: 'shaftTop' },
          { x: 'bodyLeft', y: 0 },
          { x: 'r', y: 0 },
          { x: 'r', y: 'b' },
          { x: 'bodyLeft', y: 'b' },
          { x: 'bodyLeft', y: 'shaftBottom' },
          { x: 'headRight', y: 'shaftBottom' },
          { x: 'headRight', y: 'headBottom' }
        ]
      }
    ]
  },
  leftRightArrowCallout: {
    guides: [
      guide('adj1', 25000),
      guide('adj2', 25000),
      guide('adj3', 25000),
      guide('adj4', 48123),
      guide('maxAdj2', div(mul(50000, 'h'), 'ss')),
      guide('a2', pin(0, 'adj2', 'maxAdj2')),
      guide('maxAdj1', mul('a2', 2)),
      guide('a1', pin(0, 'adj1', 'maxAdj1')),
      guide('maxAdj3', div(mul(50000, 'w'), 'ss')),
      guide('a3', pin(0, 'adj3', 'maxAdj3')),
      guide('q2', div(mul('a3', 'ss'), 'wd2')),
      guide('maxAdj4', sub(100000, 'q2')),
      guide('a4', pin(0, 'adj4', 'maxAdj4')),
      guide('dy1', div(mul('ss', 'a2'), 100000)),
      guide('dy2', div(mul('ss', 'a1'), 200000)),
      guide('y1', sub('vc', 'dy1')),
      guide('y2', sub('vc', 'dy2')),
      guide('y3', add('vc', 'dy2')),
      guide('y4', add('vc', 'dy1')),
      guide('x1', div(mul('ss', 'a3'), 100000)),
      guide('x4', sub('r', 'x1')),
      guide('dx2', div(mul('w', 'a4'), 200000)),
      guide('x2', sub('hc', 'dx2')),
      guide('x3', add('hc', 'dx2'))
    ],
    textBounds: {
      left: 'x2',
      top: 't',
      right: sub('w', 'x3'),
      bottom: 't'
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 'l', y: 'vc' },
          { x: 'x1', y: 'y1' },
          { x: 'x1', y: 'y2' },
          { x: 'x2', y: 'y2' },
          { x: 'x2', y: 't' },
          { x: 'x3', y: 't' },
          { x: 'x3', y: 'y2' },
          { x: 'x4', y: 'y2' },
          { x: 'x4', y: 'y1' },
          { x: 'r', y: 'vc' },
          { x: 'x4', y: 'y4' },
          { x: 'x4', y: 'y3' },
          { x: 'x3', y: 'y3' },
          { x: 'x3', y: 'b' },
          { x: 'x2', y: 'b' },
          { x: 'x2', y: 'y3' },
          { x: 'x1', y: 'y3' },
          { x: 'x1', y: 'y4' }
        ]
      }
    ]
  },
  upArrowCallout: createVerticalArrowCallout(false),
  downArrowCallout: createVerticalArrowCallout(true),
  upDownArrowCallout: {
    guides: [
      guide('adj1', 25000), guide('adj2', 25000), guide('adj3', 25000), guide('adj4', 48123),
      guide('maxAdj2', div(mul(50000, 'w'), 'ss')), guide('a2', pin(0, 'adj2', 'maxAdj2')),
      guide('maxAdj1', mul('a2', 2)), guide('a1', pin(0, 'adj1', 'maxAdj1')),
      guide('maxAdj3', div(mul(50000, 'h'), 'ss')), guide('a3', pin(0, 'adj3', 'maxAdj3')),
      guide('q2', div(mul('a3', 'ss'), 'hd2')), guide('maxAdj4', sub(100000, 'q2')),
      guide('a4', pin(0, 'adj4', 'maxAdj4')), guide('dx1', div(mul('ss', 'a2'), 100000)),
      guide('dx2', div(mul('ss', 'a1'), 200000)), guide('x1', sub('hc', 'dx1')),
      guide('x2', sub('hc', 'dx2')), guide('x3', add('hc', 'dx2')), guide('x4', add('hc', 'dx1')),
      guide('y1', div(mul('ss', 'a3'), 100000)), guide('y4', sub('b', 'y1')),
      guide('dy2', div(mul('h', 'a4'), 200000)), guide('y2', sub('vc', 'dy2')), guide('y3', add('vc', 'dy2'))
    ],
    textBounds: { left: 'l', top: 'y2', right: 'l', bottom: 'y3' },
    elements: [{
      kind: 'polygon',
      defaultJoin: 'round',
      coerceMiterJoin: 'round',
      points: [
        { x: 'l', y: 'y2' }, { x: 'x2', y: 'y2' }, { x: 'x2', y: 'y1' }, { x: 'x1', y: 'y1' },
        { x: 'hc', y: 't' }, { x: 'x4', y: 'y1' }, { x: 'x3', y: 'y1' }, { x: 'x3', y: 'y2' },
        { x: 'r', y: 'y2' }, { x: 'r', y: 'y3' }, { x: 'x3', y: 'y3' }, { x: 'x3', y: 'y4' },
        { x: 'x4', y: 'y4' }, { x: 'hc', y: 'b' }, { x: 'x1', y: 'y4' }, { x: 'x2', y: 'y4' },
        { x: 'x2', y: 'y3' }, { x: 'l', y: 'y3' }
      ]
    }]
  },
  funnel: {
    guides: [
      guide('d', div('ss', 20)), guide('rw2', sub('wd2', 'd')), guide('rh2', sub('hd4', 'd')),
      guide('t1', cos('wd2', 480000)), guide('t2', sin('hd4', 480000)), guide('da', at2('t1', 't2')),
      guide('2da', mul('da', 2)), guide('stAng1', sub('cd2', 'da')), guide('swAng1', sub('cd2', '2da')),
      guide('swAng3', sub('cd2', '2da')), guide('rw3', div('wd2', 4)), guide('rh3', div('hd4', 4)),
      guide('ct1', cos('hd4', 'stAng1')), guide('st1', sin('wd2', 'stAng1')), guide('m1', modValue('ct1', 'st1', 0)),
      guide('n1', mul('wd2', div('hd4', 'm1'))), guide('dx1', cos('n1', 'stAng1')), guide('dy1', sin('n1', 'stAng1')),
      guide('x1', sub('hc', 'dx1')), guide('y1', sub('hd4', 'dy1')),
      guide('ct3', cos('rh3', 'da')), guide('st3', sin('rw3', 'da')), guide('m3', modValue('ct3', 'st3', 0)),
      guide('n3', mul('rw3', div('rh3', 'm3'))), guide('dx3', cos('n3', 'da')), guide('dy3', sin('n3', 'da')),
      guide('x2', sub('wd2', 'rw2')), guide('x3', sub('hc', 'dx3')), guide('vc3', sub('b', 'rh3')), guide('y2', sub('vc3', 'dy3'))
    ],
    textBounds: { left: 0, top: 0, right: 0, bottom: 0 },
    elements: [{ kind: 'path', commands: [
      { type: 'M', x: 'x1', y: 'y1' },
      { type: 'OA', rx: 'wd2', ry: 'hd4', startAngle: 'stAng1', sweepAngle: 'swAng1' },
      { type: 'L', x: 'x3', y: 'y2' },
      { type: 'OA', rx: 'rw3', ry: 'rh3', startAngle: 'da', sweepAngle: 'swAng3' },
      { type: 'Z' },
      { type: 'M', x: 'x2', y: 'hd4' },
      { type: 'OA', rx: 'rw2', ry: 'rh2', startAngle: 'cd2', sweepAngle: -21600000 },
      { type: 'Z' }
    ] }]
  },
  wedgeRectCallout: createRectangularWedge(false),
  wedgeRoundRectCallout: createRectangularWedge(true),
  wedgeEllipseCallout: {
    guides: [
      ...wedgeTipGuides(),
      guide('direction', div(at2('adj1', 'adj2'), ANGLE_UNITS_PER_DEGREE)),
      guide('start', add('direction', 11)), guide('end', sub('direction', 11)),
      guide('xStart', cos('wd2', 'start')), guide('yStart', sin('hd2', 'start')),
      guide('arcStart', at2('xStart', 'yStart')),
      guide('arcEnd', at2(cos('wd2', 'end'), sin('hd2', 'end'))),
      guide('sweep', sub('arcEnd', 'arcStart')),
      guide('insetX', sub('wd2', cos('wd2', 45))), guide('insetY', sub('hd2', sin('hd2', 45)))
    ],
    textBounds: { left: 'insetX', top: 'insetY', right: 'insetX', bottom: 'insetY' },
    elements: [{ kind: 'path', commands: [
      { type: 'M', x: 'tipX', y: 'tipY' },
      { type: 'L', x: add('hc', 'xStart'), y: add('vc', 'yStart') },
      { type: 'OA', rx: 'wd2', ry: 'hd2', startAngle: 'arcStart',
        sweepAngle: ifElse(gt('sweep', 0), 'sweep', add('sweep', FULL_ROTATION)) },
      { type: 'Z' }
    ] }]
  },
  quadArrowCallout: {
    guides: [
      guide('adj1', 18515),
      guide('adj2', 18515),
      guide('adj3', 18515),
      guide('adj4', 48123),
      guide('a2', pin(0, 'adj2', 50000)),
      guide('maxAdj1', mul('a2', 2)),
      guide('a1', pin(0, 'adj1', 'maxAdj1')),
      guide('maxAdj3', sub(50000, 'a2')),
      guide('a3', pin(0, 'adj3', 'maxAdj3')),
      guide('q2', mul('a3', 2)),
      guide('maxAdj4', sub(100000, 'q2')),
      guide('a4', pin('a1', 'adj4', 'maxAdj4')),
      guide('dx2', div(mul('ss', 'a2'), 100000)),
      guide('dx3', div(mul('ss', 'a1'), 200000)),
      guide('ah', div(mul('ss', 'a3'), 100000)),
      guide('dx1', div(mul('w', 'a4'), 200000)),
      guide('dy1', div(mul('h', 'a4'), 200000)),
      guide('x8', sub('r', 'ah')),
      guide('x2', sub('hc', 'dx1')),
      guide('x7', add('hc', 'dx1')),
      guide('x3', sub('hc', 'dx2')),
      guide('x6', add('hc', 'dx2')),
      guide('x4', sub('hc', 'dx3')),
      guide('x5', add('hc', 'dx3')),
      guide('y8', sub('b', 'ah')),
      guide('y2', sub('vc', 'dy1')),
      guide('y7', add('vc', 'dy1')),
      guide('y3', sub('vc', 'dx2')),
      guide('y6', add('vc', 'dx2')),
      guide('y4', sub('vc', 'dx3')),
      guide('y5', add('vc', 'dx3'))
    ],
    textBounds: {
      left: 'x2',
      top: 'y2',
      right: sub('w', 'x7'),
      bottom: sub('h', 'y7')
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 'l', y: 'vc' },
          { x: 'ah', y: 'y3' },
          { x: 'ah', y: 'y4' },
          { x: 'x2', y: 'y4' },
          { x: 'x2', y: 'y2' },
          { x: 'x4', y: 'y2' },
          { x: 'x4', y: 'ah' },
          { x: 'x3', y: 'ah' },
          { x: 'hc', y: 't' },
          { x: 'x6', y: 'ah' },
          { x: 'x5', y: 'ah' },
          { x: 'x5', y: 'y2' },
          { x: 'x7', y: 'y2' },
          { x: 'x7', y: 'y4' },
          { x: 'x8', y: 'y4' },
          { x: 'x8', y: 'y3' },
          { x: 'r', y: 'vc' },
          { x: 'x8', y: 'y6' },
          { x: 'x8', y: 'y5' },
          { x: 'x7', y: 'y5' },
          { x: 'x7', y: 'y7' },
          { x: 'x5', y: 'y7' },
          { x: 'x5', y: 'y8' },
          { x: 'x6', y: 'y8' },
          { x: 'hc', y: 'b' },
          { x: 'x3', y: 'y8' },
          { x: 'x4', y: 'y8' },
          { x: 'x4', y: 'y7' },
          { x: 'x2', y: 'y7' },
          { x: 'x2', y: 'y5' },
          { x: 'ah', y: 'y5' },
          { x: 'ah', y: 'y6' }
        ]
      }
    ]
  },
  stripedRightArrow: {
    guides: [
      guide('stripeWidth', mul('w', 1.9375 / 157)),
      guide('stripeGap', mul('w', 1.9375 / 157)),
      guide('stripeX1', 0),
      guide('stripeX2', mul('w', 3.875 / 157)),
      guide('bodyLeft', mul('w', 9.6875 / 157)),
      guide('headStart', mul('w', 126 / 157)),
      guide('shaftInset', mul('h', 0.25)),
      guide('y1', 'shaftInset'),
      guide('y2', sub('h', 'shaftInset'))
    ],
    textBounds: {
      left: 'bodyLeft',
      top: 'y1',
      right: sub('w', 'headStart'),
      bottom: sub('h', 'y2')
    },
    elements: [
      {
        kind: 'polygon',
        defaultJoin: 'round',
        coerceMiterJoin: 'round',
        points: [
          { x: 'bodyLeft', y: 'y1' },
          { x: 'headStart', y: 'y1' },
          { x: 'headStart', y: 0 },
          { x: 'w', y: 'cy' },
          { x: 'headStart', y: 'h' },
          { x: 'headStart', y: 'y2' },
          { x: 'bodyLeft', y: 'y2' }
        ]
      },
      {
        kind: 'polygon',
        fill: 'stroke',
        stroke: 'none',
        applyLineStyles: false,
        points: [
          { x: 'stripeX1', y: 'y1' },
          { x: add('stripeX1', 'stripeWidth'), y: 'y1' },
          { x: add('stripeX1', 'stripeWidth'), y: 'y2' },
          { x: 'stripeX1', y: 'y2' }
        ]
      },
      {
        kind: 'polygon',
        fill: 'stroke',
        stroke: 'none',
        applyLineStyles: false,
        points: [
          { x: 'stripeX2', y: 'y1' },
          { x: add('stripeX2', 'stripeWidth'), y: 'y1' },
          { x: add('stripeX2', 'stripeWidth'), y: 'y2' },
          { x: 'stripeX2', y: 'y2' }
        ]
      }
    ]
  },
  cube: {
    guides: [
      guide('adj', 25000),
      guide('a', pin(0, 'adj', 100000)),
      guide('y1', div(mul('ss', 'a'), 100000)),
      guide('y4', sub('b', 'y1')),
      guide('y2', div('y4', 2)),
      guide('y3', div(add('y1', 'b'), 2)),
      guide('x4', sub('r', 'y1')),
      guide('x2', div('x4', 2)),
      guide('x3', div(add('y1', 'r'), 2))
    ],
    textBounds: {
      left: 'l',
      top: 'y1',
      right: sub('w', 'x4'),
      bottom: 't'
    },
    elements: [
      {
        kind: 'path',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'l', y: 'y1' },
          { type: 'L', x: 'x4', y: 'y1' },
          { type: 'L', x: 'x4', y: 'b' },
          { type: 'L', x: 'l', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'darken',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'x4', y: 'y1' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'r', y: 'y4' },
          { type: 'L', x: 'x4', y: 'b' },
          { type: 'Z' }
        ]
      },
      {
        kind: 'path',
        fill: 'lightenLess',
        defaultJoin: 'round',
        commands: [
          { type: 'M', x: 'l', y: 'y1' },
          { type: 'L', x: 'y1', y: 't' },
          { type: 'L', x: 'r', y: 't' },
          { type: 'L', x: 'x4', y: 'y1' },
          { type: 'Z' }
        ]
      }
    ]
  }
};

export const defaultPresetTextBounds: InsetBox = {
  left: 0,
  top: 0,
  right: 0,
  bottom: 0
};

export const presetShapeAliases: Partial<Record<PresetShapeType, PresetShapeAlias>> = {
  rightBrace: {
    base: 'leftBrace',
    transform: 'mirrorX'
  },
  rightBracket: {
    base: 'leftBracket',
    transform: 'mirrorX'
  },
  upDownArrow: {
    base: 'leftRightArrow',
    swapAxes: true,
    transform: 'rotate90'
  },
  circularArrow: {
    base: 'leftCircularArrow',
    transform: 'mirrorX'
  },
  ellipseRibbon2: {
    base: 'ellipseRibbon',
    transform: 'mirrorY'
  },
};
