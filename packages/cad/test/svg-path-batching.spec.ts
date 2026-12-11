import { describe, expect, it } from 'vitest';
import { createCadPreviewDriver } from '../src';

function buildMultiLayerLineDxf(linesPerLayer: number, layers: string[]): Uint8Array {
  const parts: string[] = [
    '0', 'SECTION',
    '2', 'HEADER',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES'
  ];
  for (let li = 0; li < layers.length; li++) {
    const layer = layers[li];
    const colorIndex = li + 1;
    for (let i = 0; i < linesPerLayer; i++) {
      const y = li * 1000 + i;
      parts.push(
        '0', 'LINE',
        '8', layer,
        '62', String(colorIndex),
        '10', '0',
        '20', String(y),
        '11', '100',
        '21', String(y)
      );
    }
  }
  parts.push('0', 'ENDSEC', '0', 'EOF', '');
  return new TextEncoder().encode(parts.join('\n'));
}

describe('CAD SVG stroke path batching', () => {
  it('batches 2,000 lines across 4 layers into 4 SVG paths while preserving layer toggles', async () => {
    const dxf = buildMultiLayerLineDxf(500, ['WALLS', 'GRID', 'MEP', 'DOORS']);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const driver = createCadPreviewDriver();
    const session = driver.createSession(host);
    try {
      const t0 = performance.now();
      await session.load(dxf, {
        descriptor: {
          source: dxf,
          format: 'dxf',
          name: 'large-floorplan.dxf'
        },
        route: {
          sourceFormat: 'dxf',
          targetFormat: 'dxf',
          family: 'cad',
          driverId: 'cad'
        }
      });
      const elapsedMs = performance.now() - t0;

      const svg = host.querySelector('svg.cadv-canvas');
      expect(svg).not.toBeNull();
      const batchedPaths = [...svg!.querySelectorAll('path[data-cad-batched="true"]')];
      expect(batchedPaths).toHaveLength(4);
      expect(svg!.querySelectorAll('line')).toHaveLength(0);

      for (const path of batchedPaths) {
        expect(path.getAttribute('data-cad-batch-count')).toBe('500');
      }

      session.toggleLayer('MEP', false);
      const mepPath = svg!.querySelector('path[data-layer="MEP"]');
      const wallsPath = svg!.querySelector('path[data-layer="WALLS"]');
      expect(mepPath?.getAttribute('display')).toBe('none');
      expect(mepPath?.getAttribute('data-layer-visible')).toBe('false');
      expect(wallsPath?.getAttribute('display')).toBeNull();
      expect(wallsPath?.getAttribute('data-layer-visible')).toBe('true');

      session.toggleLayer('MEP', true);
      expect(mepPath?.getAttribute('display')).toBeNull();
      expect(mepPath?.getAttribute('data-layer-visible')).toBe('true');

      // Sanity check: 2,000 lines batched should render well under 2 seconds even in jsdom.
      expect(elapsedMs).toBeLessThan(2000);
    } finally {
      session.destroy();
      host.remove();
    }
  });

  it('batches circles alongside lines on large drawings', async () => {
    const parts: string[] = [
      '0', 'SECTION', '2', 'HEADER', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES'
    ];
    for (let i = 0; i < 400; i++) {
      parts.push('0', 'CIRCLE', '8', 'VIAS', '62', '3', '10', String(i * 10), '20', '0', '40', '2');
    }
    parts.push('0', 'ENDSEC', '0', 'EOF', '');
    const dxf = new TextEncoder().encode(parts.join('\n'));
    const host = document.createElement('div');
    document.body.appendChild(host);
    const driver = createCadPreviewDriver();
    const session = driver.createSession(host);
    try {
      await session.load(dxf, {
        descriptor: { source: dxf, format: 'dxf', name: 'vias.dxf' },
        route: { sourceFormat: 'dxf', targetFormat: 'dxf', family: 'cad', driverId: 'cad' }
      });
      const svg = host.querySelector('svg.cadv-canvas');
      expect(svg?.querySelectorAll('circle')).toHaveLength(0);
      const batched = [...(svg?.querySelectorAll('path[data-cad-batched="true"]') ?? [])];
      expect(batched).toHaveLength(1);
      expect(batched[0].getAttribute('data-cad-batch-count')).toBe('400');
      expect(batched[0].getAttribute('data-layer')).toBe('VIAS');
    } finally {
      session.destroy();
      host.remove();
    }
  });

  it('keeps individual SVG line elements for small drawings below batch threshold', async () => {
    const dxf = buildMultiLayerLineDxf(5, ['WALLS', 'GRID']);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const driver = createCadPreviewDriver();
    const session = driver.createSession(host);
    try {
      await session.load(dxf, {
        descriptor: {
          source: dxf,
          format: 'dxf',
          name: 'small-sketch.dxf'
        },
        route: {
          sourceFormat: 'dxf',
          targetFormat: 'dxf',
          family: 'cad',
          driverId: 'cad'
        }
      });
      const svg = host.querySelector('svg.cadv-canvas');
      expect(svg?.querySelectorAll('line')).toHaveLength(10);
      expect(svg?.querySelectorAll('path[data-cad-batched="true"]')).toHaveLength(0);
    } finally {
      session.destroy();
      host.remove();
    }
  });
});
