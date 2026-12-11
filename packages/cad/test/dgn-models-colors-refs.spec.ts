import { describe, expect, it } from 'vitest';
import { createCadPreviewDriver, loadCadDrawing } from '../src';
import type { CadModel, ModelEntity, ModelGeometry } from '../src/cad-model';

const pt = (x = 0, y = 0) => ({ x, y, z: 0 });
const makeEntity = (kind: ModelGeometry, layer = 'Level 1', props: Record<string, unknown> = {}): ModelEntity => ({
  kind,
  layer,
  color: { type: 'by_layer' },
  lineweight: { type: 'by_layer' },
  visible: true,
  props,
  attributes: []
});

function createDgnV8Model(): CadModel {
  return {
    schema_version: 1,
    source: { format: 'dgn_v8', version: 'V8' },
    units: { unit: 'meter' },
    color_table: {
      '12': [20, 140, 220],
      '300': [210, 60, 40],
      '512': [30, 180, 90]
    },
    layers: [
      { ...makeEntity({ type: 'point', position: pt() }), name: 'Level 1', color: { type: 'aci', index: 7 }, frozen: false, locked: false },
      { ...makeEntity({ type: 'point', position: pt() }), name: 'Level 2', color: { type: 'aci', index: 3 }, frozen: false, locked: false }
    ],
    models: [
      {
        kind: 'model',
        name: 'Default',
        entities: [
          // Extended DGN color index 300 resolved via color_table
          makeEntity({ type: 'line', start: pt(0, 0), end: pt(10, 0) }, 'Level 1', { 'dgn.color_index': 300 }),
          // Closed polygon whose fill_color (512) differs from stroke color_index (12) — both resolved via color_table
          makeEntity(
            {
              type: 'polyline',
              closed: true,
              normal: { x: 0, y: 0, z: 1 },
              vertices: [
                { position: pt(0, 0), bulge: 0, start_width: 0, end_width: 0 },
                { position: pt(10, 0), bulge: 0, start_width: 0, end_width: 0 },
                { position: pt(10, 5), bulge: 0, start_width: 0, end_width: 0 },
                { position: pt(0, 5), bulge: 0, start_width: 0, end_width: 0 }
              ]
            },
            'Level 1',
            { 'dgn.color_index': 12, 'dgn.fill_color': 512 }
          ),
          // External DGN reference attachment
          makeEntity({ type: 'unknown', type_name: 'dgn.REFERENCE' }, 'Level 1', {
            'dgn.logical_name': 'TOPO_BASE',
            'dgn.reference_path': '../survey/topo-base.dgn'
          })
        ]
      },
      {
        kind: 'model',
        name: 'Utilities_2D',
        entities: [
          // Extended true-color fallback via dgn.true_color without color_table entry
          makeEntity({ type: 'circle', center: pt(5, 5), radius: 2, normal: { x: 0, y: 0, z: 1 } }, 'Level 2', {
            'dgn.color_index': 4096,
            'dgn.true_color': 0x4488cc
          }),
          // Unmapped extended color index should still emit the fallback warning
          makeEntity({ type: 'line', start: pt(0, 10), end: pt(8, 10) }, 'Level 2', { 'dgn.color_index': 9999 })
        ]
      }
    ],
    blocks: [],
    text_styles: [],
    linetypes: [],
    warnings: []
  };
}

describe('DGN multi-model files, extended color tables, and external references', () => {
  it('resolves extended DGN stroke/fill colors from color_table and true_color, and reports multi-model & ref diagnostics', () => {
    const drawing = loadCadDrawing(JSON.stringify(createDgnV8Model()));

    const extendedLine = drawing.entities.find((e) => e.type === 'line' && e.start.y === 0);
    expect(extendedLine?.color).toBe('#d23c28');

    const filledPoly = drawing.entities.find((e) => e.type === 'polyline');
    expect(filledPoly?.color).toBe('#148cdc');
    expect(filledPoly?.type === 'polyline' && filledPoly.fillColor).toBe('#1eb45a');

    const trueColorCircle = drawing.entities.find((e) => e.type === 'circle');
    expect(trueColorCircle?.color).toBe('#4488cc');

    const joinedWarnings = drawing.warnings.join('\n');
    expect(joinedWarnings).toContain('DGN contains 2 design models (Default, Utilities_2D)');
    expect(joinedWarnings).toContain('DGN external reference "TOPO_BASE" (../survey/topo-base.dgn) is not embedded; skipped.');
    expect(joinedWarnings).toContain('Some extended DGN colors use their layer colors.');
    expect(joinedWarnings).not.toContain('Some DGN fill colors are unavailable.');
  });

  it('isolates individual named DGN design models cleanly via layout option', () => {
    const json = JSON.stringify(createDgnV8Model());
    const defaultOnly = loadCadDrawing(json, { layout: 'Default' });
    expect(defaultOnly.entities).toHaveLength(2);
    expect(defaultOnly.warnings.some((w) => w.includes('Some extended DGN colors'))).toBe(false);
    expect(defaultOnly.warnings.some((w) => w.includes('2 design models'))).toBe(false);

    const utilOnly = loadCadDrawing(json, { layout: 'Utilities_2D' });
    expect(utilOnly.entities).toHaveLength(2);
    expect(utilOnly.entities.some((e) => e.type === 'circle' && e.color === '#4488cc')).toBe(true);
  });

  it('renders extended DGN colors and surfaces reference warnings in createCadPreviewDriver', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const session = createCadPreviewDriver().createSession(host);
    const bytes = new TextEncoder().encode(JSON.stringify(createDgnV8Model()));
    try {
      await session.load(bytes, { descriptor: { source: bytes, extension: 'cad-json', name: 'multi-model.dgn' } });
      const svgHtml = host.querySelector('svg')?.outerHTML ?? '';
      expect(svgHtml).toContain('#d23c28');
      expect(svgHtml).toContain('#1eb45a');
      expect(session.getState().warnings.join('\n')).toContain('TOPO_BASE');
    } finally {
      session.destroy();
      host.remove();
    }
  });
});
