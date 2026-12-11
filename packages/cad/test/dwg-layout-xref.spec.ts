import { describe, expect, it } from 'vitest';
import { createCadPreviewDriver, loadCadDrawing } from '../src';
import type { CadModel, ModelEntity, ModelGeometry } from '../src/cad-model';

const pt = (x = 0, y = 0) => ({ x, y, z: 0 });
const makeEntity = (kind: ModelGeometry, layer = '0', props: Record<string, unknown> = {}): ModelEntity => ({
  kind,
  layer,
  color: { type: 'by_layer' },
  lineweight: { type: 'by_layer' },
  visible: true,
  props,
  attributes: []
});

function createMultiSpaceDwg(): CadModel {
  return {
    schema_version: 1,
    source: { format: 'dwg', version: 'AC1032' },
    units: { unit: 'millimeter' },
    layers: [
      { ...makeEntity({ type: 'point', position: pt() }), name: 'MODEL_WALLS', color: { type: 'aci', index: 3 }, frozen: false, locked: false },
      { ...makeEntity({ type: 'point', position: pt() }), name: 'TITLE_BLOCK', color: { type: 'aci', index: 7 }, frozen: false, locked: false },
      { ...makeEntity({ type: 'point', position: pt() }), name: 'VIEWPORTS', color: { type: 'aci', index: 5 }, frozen: false, locked: false }
    ],
    models: [
      {
        kind: 'model',
        name: 'Model',
        entities: [
          makeEntity({ type: 'line', start: pt(0, 0), end: pt(100, 0) }, 'MODEL_WALLS'),
          makeEntity({
            type: 'insert',
            block: 'XREF_SITE_PLAN',
            position: pt(10, 20),
            scale: { x: 1, y: 1, z: 1 },
            rotation: 0,
            columns: 1,
            rows: 1,
            column_spacing: 0,
            row_spacing: 0
          }, 'MODEL_WALLS'),
          // Second reference to same xref should be deduplicated in warnings
          makeEntity({
            type: 'insert',
            block: 'XREF_SITE_PLAN',
            position: pt(50, 20),
            scale: { x: 1, y: 1, z: 1 },
            rotation: 0,
            columns: 1,
            rows: 1,
            column_spacing: 0,
            row_spacing: 0
          }, 'MODEL_WALLS')
        ]
      },
      {
        kind: 'paper',
        name: 'Layout1',
        entities: [
          makeEntity({ type: 'viewport', center: pt(148.5, 105), width: 250, height: 180 }, 'VIEWPORTS'),
          makeEntity({
            type: 'text',
            position: pt(20, 10),
            value: 'SHEET A-101',
            height: 5,
            rotation: 0,
            width_factor: 1,
            oblique: 0,
            halign: 'left',
            valign: 'baseline',
            normal: { x: 0, y: 0, z: 1 }
          }, 'TITLE_BLOCK')
        ]
      },
      {
        kind: 'paper',
        name: 'Layout2',
        entities: [
          makeEntity({ type: 'viewport' }, 'VIEWPORTS'),
          makeEntity({ type: 'line', start: pt(0, 0), end: pt(297, 210) }, 'TITLE_BLOCK')
        ]
      }
    ],
    blocks: [
      {
        name: 'XREF_SITE_PLAN',
        base_point: pt(0, 0),
        entities: [],
        is_xref: true,
        xref_path: '../external/site-plan.dwg'
      }
    ],
    text_styles: [],
    linetypes: [],
    warnings: []
  };
}

describe('DWG paper-space layouts, viewports, and external references (xref)', () => {
  it('reports multi-layout paper-space summary, viewport frames, and deduplicated xref diagnostics', () => {
    const json = JSON.stringify(createMultiSpaceDwg());
    const drawing = loadCadDrawing(json);

    // Model line + Layout1 viewport frame (polyline) + Layout1 title text + Layout2 line
    expect(drawing.entities.some((e) => e.type === 'polyline' && e.closed && e.points.length === 4)).toBe(true);
    expect(drawing.entities.some((e) => e.type === 'text' && e.value === 'SHEET A-101')).toBe(true);
    expect(drawing.warnings.filter((w) => w.includes('external reference (xref)')).length).toBe(1);
    expect(drawing.warnings.join('\n')).toContain('XREF_SITE_PLAN');
    expect(drawing.warnings.join('\n')).toContain('../external/site-plan.dwg');
    expect(drawing.warnings.join('\n')).toContain('2 paper-space layouts (Layout1, Layout2)');
    expect(drawing.warnings.join('\n')).toContain('Paper-space viewport clipping is approximated');
  });

  it('supports filtering model-space vs named paper-space layouts independently', () => {
    const json = JSON.stringify(createMultiSpaceDwg());
    const modelOnly = loadCadDrawing(json, { layout: 'model' });
    expect(modelOnly.entities).toHaveLength(1);
    expect(modelOnly.entities[0]).toMatchObject({ type: 'line', layer: 'MODEL_WALLS' });
    expect(modelOnly.warnings.some((w) => w.includes('paper-space layouts'))).toBe(false);

    const layout1 = loadCadDrawing(json, { layout: 'Layout1' });
    expect(layout1.entities).toHaveLength(2);
    expect(layout1.entities.some((e) => e.type === 'polyline' && e.layer === 'VIEWPORTS')).toBe(true);
    expect(layout1.entities.some((e) => e.type === 'text' && e.value === 'SHEET A-101')).toBe(true);

    const layout2 = loadCadDrawing(json, { layout: 'Layout2' });
    expect(layout2.entities).toHaveLength(1);
    expect(layout2.entities[0]).toMatchObject({ type: 'line', layer: 'TITLE_BLOCK' });
  });

  it('renders bound xref geometry when embedded and warns on entity-level xref_path when unembedded', () => {
    const boundModel = createMultiSpaceDwg();
    boundModel.blocks[0].entities = [makeEntity({ type: 'circle', center: pt(0, 0), radius: 15 }, 'MODEL_WALLS')];
    const boundDrawing = loadCadDrawing(JSON.stringify(boundModel), { layout: 'model' });
    expect(boundDrawing.entities.filter((e) => e.type === 'circle')).toHaveLength(2);
    expect(boundDrawing.warnings.some((w) => w.includes('external reference'))).toBe(false);

    const entityXref = createMultiSpaceDwg();
    entityXref.blocks = [];
    entityXref.models[0].entities = [
      makeEntity(
        {
          type: 'insert',
          block: 'EXT_ELEVATION',
          position: pt(0, 0),
          scale: { x: 1, y: 1, z: 1 },
          rotation: 0,
          columns: 1,
          rows: 1,
          column_spacing: 0,
          row_spacing: 0
        },
        'MODEL_WALLS',
        { 'dwg.xref_path': 'elevations/north.dwg' }
      )
    ];
    const unembedded = loadCadDrawing(JSON.stringify(entityXref), { layout: 'model' });
    expect(unembedded.warnings.join('\n')).toContain('EXT_ELEVATION');
    expect(unembedded.warnings.join('\n')).toContain('elevations/north.dwg');
  });

  it('surfaces paper-space and xref diagnostics through createCadPreviewDriver', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const session = createCadPreviewDriver().createSession(host);
    const bytes = new TextEncoder().encode(JSON.stringify(createMultiSpaceDwg()));
    try {
      await session.load(bytes, { descriptor: { source: bytes, extension: 'cad-json', name: 'multi-layout.dwg' } });
      expect(host.querySelector('svg')).not.toBeNull();
      const warnings = session.getState().warnings.join('\n');
      expect(warnings).toContain('XREF_SITE_PLAN');
      expect(warnings).toContain('Layout1, Layout2');
    } finally {
      session.destroy();
      host.remove();
    }
  });
});
