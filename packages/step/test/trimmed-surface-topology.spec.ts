import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { createStepReader } from '../src';

const wasm = new Uint8Array(await readFile(new URL('../vendor/filens-step.wasm', import.meta.url)));
const occtFixture = async (name: string) =>
  new Uint8Array(await readFile(new URL(`../../model3d/test/fixtures/occt/${name}`, import.meta.url)));

function computeBounds(positions: Float32Array) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    dx: maxX - minX,
    dy: maxY - minY,
    dz: maxZ - minZ
  };
}

/**
 * Minimal valid ISO-10303-21 STEP AP214 wrapper for synthetic topology fixtures.
 */
function buildStepFile(entities: string[]): string {
  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('Filens trimmed-surface topology test'),'2;1');",
    "FILE_NAME('fixture.stp','2026-12-11T00:00:00',(''),(''),'','','');",
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    'ENDSEC;',
    'DATA;',
    ...entities,
    'ENDSEC;',
    'END-ISO-10303-21;'
  ].join('\n');
}

/**
 * External-reference STEP assembly with product nodes and coordinate system but no embedded solid shells
 * (mirrors the 11 external-reference assemblies noted in docs/upstream/truck/remaining-issues.md).
 */
const EXTERNAL_REF_ASSEMBLY_STEP = buildStepFile([
  "#10=APPLICATION_CONTEXT('automotive design');",
  "#11=APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#10);",
  "#12=PRODUCT_CONTEXT('',#10,'mechanical');",
  "#13=PRODUCT('EXT_ASSY','External Reference Assembly','',(#12));",
  "#14=PRODUCT_DEFINITION_FORMATION('','',#13);",
  "#15=PRODUCT_DEFINITION('design','',#14,#16);",
  "#16=PRODUCT_DEFINITION_CONTEXT('part definition',#10,'design');",
  "#17=PRODUCT_DEFINITION_SHAPE('','',#15);",
  "#20=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));",
  "#21=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));",
  "#22=(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT());",
  "#23=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#24))GLOBAL_UNIT_ASSIGNED_CONTEXT((#20,#21,#22))REPRESENTATION_CONTEXT('Context3D','3D Context'));",
  "#24=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),#20,'distance_accuracy_value','');",
  "#30=CARTESIAN_POINT('',(0.,0.,0.));",
  "#31=DIRECTION('',(0.,0.,1.));",
  "#32=DIRECTION('',(1.,0.,0.));",
  "#33=AXIS2_PLACEMENT_3D('',#30,#31,#32);",
  "#40=SHAPE_REPRESENTATION('EXT_ASSY',(#33),#23);",
  "#41=SHAPE_DEFINITION_REPRESENTATION(#17,#40);"
]);

/**
 * Valid closed planar box with an inner circular hole on its top face (FACE_OUTER_BOUND + FACE_BOUND)
 * AND a trimmed cylindrical surface (CYLINDRICAL_SURFACE) plus an auxiliary GEOMETRIC_CURVE_SET.
 */
const TRIMMED_CYLINDER_STEP = buildStepFile([
  "#10=APPLICATION_CONTEXT('automotive design');",
  "#11=APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#10);",
  "#12=PRODUCT_CONTEXT('',#10,'mechanical');",
  "#13=PRODUCT('TRIMMED_CYL','Trimmed Cylinder','',(#12));",
  "#14=PRODUCT_DEFINITION_FORMATION('','',#13);",
  "#15=PRODUCT_DEFINITION('design','',#14,#16);",
  "#16=PRODUCT_DEFINITION_CONTEXT('part definition',#10,'design');",
  "#17=PRODUCT_DEFINITION_SHAPE('','',#15);",
  "#20=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));",
  "#21=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));",
  "#22=(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT());",
  "#23=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#24))GLOBAL_UNIT_ASSIGNED_CONTEXT((#20,#21,#22))REPRESENTATION_CONTEXT('Context3D','3D Context'));",
  "#24=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),#20,'distance_accuracy_value','');",
  // Origin & axes
  "#30=CARTESIAN_POINT('',(0.,0.,0.));",
  "#31=CARTESIAN_POINT('',(0.,0.,20.));",
  "#32=DIRECTION('',(0.,0.,1.));",
  "#33=DIRECTION('',(1.,0.,0.));",
  "#34=DIRECTION('',(0.,0.,-1.));",
  "#35=AXIS2_PLACEMENT_3D('',#30,#32,#33);",
  "#36=AXIS2_PLACEMENT_3D('',#31,#32,#33);",
  "#37=AXIS2_PLACEMENT_3D('',#30,#34,#33);",
  // Vertices on seam at x=10, y=0
  "#40=CARTESIAN_POINT('',(10.,0.,0.));",
  "#41=CARTESIAN_POINT('',(10.,0.,20.));",
  "#42=VERTEX_POINT('',#40);",
  "#43=VERTEX_POINT('',#41);",
  // Curves: bottom circle, top circle, vertical seam line
  "#50=CIRCLE('',#35,10.);",
  "#51=CIRCLE('',#36,10.);",
  "#52=VECTOR('',#32,1.);",
  "#53=LINE('',#40,#52);",
  "#54=EDGE_CURVE('',#42,#42,#50,.T.);",
  "#55=EDGE_CURVE('',#43,#43,#51,.T.);",
  "#56=EDGE_CURVE('',#42,#43,#53,.T.);",
  // Cylindrical wall face (trimmed by bottom circle, seam+, top circle-, seam-)
  "#60=CYLINDRICAL_SURFACE('',#35,10.);",
  "#61=ORIENTED_EDGE('',*,*,#54,.T.);",
  "#62=ORIENTED_EDGE('',*,*,#56,.T.);",
  "#63=ORIENTED_EDGE('',*,*,#55,.F.);",
  "#64=ORIENTED_EDGE('',*,*,#56,.F.);",
  "#65=EDGE_LOOP('',(#61,#62,#63,#64));",
  "#66=FACE_OUTER_BOUND('',#65,.T.);",
  "#67=ADVANCED_FACE('',(#66),#60,.T.);",
  // Top planar cap
  "#70=PLANE('',#36);",
  "#71=ORIENTED_EDGE('',*,*,#55,.T.);",
  "#72=EDGE_LOOP('',(#71));",
  "#73=FACE_OUTER_BOUND('',#72,.T.);",
  "#74=ADVANCED_FACE('',(#73),#70,.T.);",
  // Bottom planar cap
  "#80=PLANE('',#37);",
  "#81=ORIENTED_EDGE('',*,*,#54,.F.);",
  "#82=EDGE_LOOP('',(#81));",
  "#83=FACE_OUTER_BOUND('',#82,.T.);",
  "#84=ADVANCED_FACE('',(#83),#80,.T.);",
  // Closed shell + manifold solid brep
  "#90=CLOSED_SHELL('',(#67,#74,#84));",
  "#91=MANIFOLD_SOLID_BREP('Cylinder',#90);",
  // Related representation (untransformed SHAPE_REPRESENTATION_RELATIONSHIP) + auxiliary GEOMETRIC_CURVE_SET
  "#92=GEOMETRIC_CURVE_SET('WireRef',(#53));",
  "#93=ADVANCED_BREP_SHAPE_REPRESENTATION('CylSolid',(#35,#91),#23);",
  "#94=SHAPE_REPRESENTATION('RootRep',(#35,#92),#23);",
  "#95=SHAPE_REPRESENTATION_RELATIONSHIP('','',#94,#93);",
  "#96=SHAPE_DEFINITION_REPRESENTATION(#17,#94);"
]);

/**
 * Malformed length-unit context (missing LENGTH_UNIT) to verify explicit rejection.
 */
const MISSING_UNIT_STEP = buildStepFile([
  "#10=APPLICATION_CONTEXT('automotive design');",
  "#12=PRODUCT_CONTEXT('',#10,'mechanical');",
  "#13=PRODUCT('NO_UNIT','No Unit','',(#12));",
  "#14=PRODUCT_DEFINITION_FORMATION('','',#13);",
  "#15=PRODUCT_DEFINITION('design','',#14,#16);",
  "#16=PRODUCT_DEFINITION_CONTEXT('part definition',#10,'design');",
  "#17=PRODUCT_DEFINITION_SHAPE('','',#15);",
  "#23=(GEOMETRIC_REPRESENTATION_CONTEXT(3)REPRESENTATION_CONTEXT('Context3D','3D Context'));",
  "#30=CARTESIAN_POINT('',(0.,0.,0.));",
  "#31=DIRECTION('',(0.,0.,1.));",
  "#32=DIRECTION('',(1.,0.,0.));",
  "#33=AXIS2_PLACEMENT_3D('',#30,#31,#32);",
  "#40=SHAPE_REPRESENTATION('NO_UNIT',(#33),#23);",
  "#41=SHAPE_DEFINITION_REPRESENTATION(#17,#40);"
]);

describe('STEP trimmed-surface and topology regression fixtures', () => {
  const reader = createStepReader({ wasm });

  it('meshes periodic PCurve trimmed faces in rounded-cube.step cleanly across tolerances', async () => {
    const bytes = await occtFixture('rounded-cube.step');
    const coarse = await reader.read(bytes, { tolerance: 0.5 });
    const fine = await reader.read(bytes, { tolerance: 0.05 });

    for (const res of [coarse, fine]) {
      expect(res.triangleCount).toBeGreaterThan(0);
      expect(res.metadata.missingFaces).toBe(0);
      expect(res.metadata.faces).toBeGreaterThanOrEqual(7);
      expect(res.positions.every(Number.isFinite)).toBe(true);
      expect(res.normals.every(Number.isFinite)).toBe(true);
    }

    const coarseBounds = computeBounds(coarse.positions);
    const fineBounds = computeBounds(fine.positions);
    expect(fine.triangleCount).toBeGreaterThanOrEqual(coarse.triangleCount);
    expect(Math.abs(fineBounds.dx - coarseBounds.dx)).toBeLessThan(2);
    expect(Math.abs(fineBounds.dy - coarseBounds.dy)).toBeLessThan(2);
    expect(Math.abs(fineBounds.dz - coarseBounds.dz)).toBeLessThan(2);
  });

  it('recovers trimmed cylindrical solid through untransformed SHAPE_REPRESENTATION_RELATIONSHIP while omitting auxiliary wire curves', async () => {
    const res = await reader.read(TRIMMED_CYLINDER_STEP, { tolerance: 0.25 });
    expect(res.triangleCount).toBeGreaterThan(20);
    expect(res.metadata.faces).toBe(3);
    expect(res.metadata.missingFaces).toBe(0);
    expect(res.positions.every(Number.isFinite)).toBe(true);
    expect(res.normals.every(Number.isFinite)).toBe(true);

    const bounds = computeBounds(res.positions);
    // Cylinder radius 10 (diameter 20) and height 20 mm
    expect(bounds.dx).toBeGreaterThan(19);
    expect(bounds.dx).toBeLessThan(21);
    expect(bounds.dy).toBeGreaterThan(19);
    expect(bounds.dy).toBeLessThan(21);
    expect(bounds.dz).toBeGreaterThan(19);
    expect(bounds.dz).toBeLessThan(21);
  });

  it('rejects external-reference STEP assemblies without embedded solid shells with a structured StepReadError', async () => {
    await expect(reader.read(EXTERNAL_REF_ASSEMBLY_STEP)).rejects.toMatchObject({
      name: 'StepReadError'
    });
  });

  it('rejects STEP files with missing unit contexts explicitly', async () => {
    await expect(reader.read(MISSING_UNIT_STEP)).rejects.toMatchObject({
      name: 'StepReadError'
    });
  });

  it('converts CONICAL_SURFACE semi_angle using DEGREE PLANE_ANGLE_UNIT', async () => {
    const r0 = 10;
    const h = 10;
    const r1 = r0 + h * Math.tan(Math.PI / 6); // 30 degrees
    const coneStep = buildStepFile([
      "#10=APPLICATION_CONTEXT('automotive design');",
      "#11=APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#10);",
      "#12=PRODUCT_CONTEXT('',#10,'mechanical');",
      "#13=PRODUCT('DEGREE_CONE','Degree Cone','',(#12));",
      "#14=PRODUCT_DEFINITION_FORMATION('','',#13);",
      "#15=PRODUCT_DEFINITION('design','',#14,#16);",
      "#16=PRODUCT_DEFINITION_CONTEXT('part definition',#10,'design');",
      "#17=PRODUCT_DEFINITION_SHAPE('','',#15);",
      "#20=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));",
      "#21=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));",
      "#22=PLANE_ANGLE_MEASURE_WITH_UNIT(PLANE_ANGLE_MEASURE(1.7453292519943295E-2),#21);",
      "#23=(CONVERSION_BASED_UNIT('DEGREE',#22)NAMED_UNIT(*)PLANE_ANGLE_UNIT());",
      "#24=(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT());",
      "#25=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNIT_ASSIGNED_CONTEXT((#20,#23,#24))REPRESENTATION_CONTEXT('Context3D','3D Context'));",
      "#30=CARTESIAN_POINT('',(0.,0.,0.));",
      `#31=CARTESIAN_POINT('',(0.,0.,${h}));`,
      "#32=DIRECTION('',(0.,0.,1.));",
      "#33=DIRECTION('',(1.,0.,0.));",
      "#34=DIRECTION('',(0.,0.,-1.));",
      "#35=AXIS2_PLACEMENT_3D('',#30,#32,#33);",
      "#36=AXIS2_PLACEMENT_3D('',#31,#32,#33);",
      "#37=AXIS2_PLACEMENT_3D('',#30,#34,#33);",
      `#40=CARTESIAN_POINT('',(${r0},0.,0.));`,
      `#41=CARTESIAN_POINT('',(${r1},0.,${h}));`,
      "#42=VERTEX_POINT('',#40);",
      "#43=VERTEX_POINT('',#41);",
      `#50=CIRCLE('',#35,${r0});`,
      `#51=CIRCLE('',#36,${r1});`,
      `#52=LINE('',#40,#53);`,
      `#53=VECTOR('',#54,1.);`,
      `#54=DIRECTION('',(${Math.sin(Math.PI / 6)},0.,${Math.cos(Math.PI / 6)}));`,
      "#60=EDGE_CURVE('',#42,#42,#50,.T.);",
      "#61=EDGE_CURVE('',#43,#43,#51,.T.);",
      "#62=EDGE_CURVE('',#42,#43,#52,.T.);",
      "#70=ORIENTED_EDGE('',*,*,#60,.T.);",
      "#71=ORIENTED_EDGE('',*,*,#62,.T.);",
      "#72=ORIENTED_EDGE('',*,*,#61,.F.);",
      "#73=ORIENTED_EDGE('',*,*,#62,.F.);",
      "#74=ORIENTED_EDGE('',*,*,#60,.F.);",
      "#75=ORIENTED_EDGE('',*,*,#61,.T.);",
      "#80=EDGE_LOOP('',(#70,#71,#72,#73));",
      "#81=EDGE_LOOP('',(#74));",
      "#82=EDGE_LOOP('',(#75));",
      "#90=FACE_OUTER_BOUND('',#80,.T.);",
      "#91=FACE_OUTER_BOUND('',#81,.T.);",
      "#92=FACE_OUTER_BOUND('',#82,.T.);",
      `#100=CONICAL_SURFACE('',#35,${r0},30.);`,
      "#101=PLANE('',#37);",
      "#102=PLANE('',#36);",
      "#110=ADVANCED_FACE('',(#90),#100,.T.);",
      "#111=ADVANCED_FACE('',(#91),#101,.T.);",
      "#112=ADVANCED_FACE('',(#92),#102,.T.);",
      "#120=CLOSED_SHELL('',(#110,#111,#112));",
      "#121=MANIFOLD_SOLID_BREP('',#120);",
      "#130=ADVANCED_BREP_SHAPE_REPRESENTATION('DEGREE_CONE',(#121),#25);",
      "#131=SHAPE_DEFINITION_REPRESENTATION(#17,#130);"
    ]);

    const res = await reader.read(coneStep, { tolerance: 0.25 });
    expect(res.triangleCount).toBeGreaterThan(20);
    expect(res.metadata.missingFaces).toBe(0);
    expect(res.metadata.preparation.convertedConeAngles).toBe(1);
    const bounds = computeBounds(res.positions);
    expect(bounds.dx).toBeGreaterThan(2 * r1 - 1);
    expect(bounds.dx).toBeLessThan(2 * r1 + 1);
    expect(bounds.dy).toBeGreaterThan(2 * r1 - 1);
    expect(bounds.dy).toBeLessThan(2 * r1 + 1);
    expect(bounds.dz).toBeGreaterThan(h - 0.5);
    expect(bounds.dz).toBeLessThan(h + 0.5);
  });
});
