// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseKicadBoard } from '../src/kicad-sexpr';
import { renderKicadBoard } from '../src/kicad-preview';

const source = readFileSync(new URL('./fixtures/fabrication/layered.kicad_pcb', import.meta.url), 'utf8');

describe('KiCad PCB preview', () => {
  it('requires a single complete board and bounds nesting', () => {
    expect(parseKicadBoard('\uFEFF(kicad_pcb (text "quote \\"text\\" (a)"))')).toEqual(['kicad_pcb', ['text', 'quote "text" (a)']]);
    expect(() => parseKicadBoard(source.trim().slice(0, -1))).toThrow(/Unterminated expression/);
    expect(() => parseKicadBoard('(kicad_pcb (text "unterminated))')).toThrow(/Unterminated string/);
    expect(() => parseKicadBoard(source + '()')).toThrow(/Expected a KiCad PCB/);
    expect(() => parseKicadBoard('('.repeat(66) + ')'.repeat(66))).toThrow(/complexity/);
    expect(() => renderKicadBoard('(kicad_pcb (version 20241229) (layers (0 "F.Cu" signal)))')).toThrow(/no supported drawable geometry/);
  });

  it('uses footprint coordinates, absolute pad rotations and declared copper spans', () => {
    const drawing = renderKicadBoard(source);
    if (!('layers' in drawing)) throw new Error('Expected layered KiCad output');
    const layer = (id: string) => drawing.layers.find(entry => entry.id === id)!;
    expect(layer('Edge.Cuts').svg).toContain('M0 0L40 0L40 30L0 30Z');
    expect(layer('F.Cu').svg).toContain('M13 8A4 4 0 0 1 21 8');
    expect(layer('F.Cu').svg).toContain('width="3.7" height="1.1" rx="0.275" transform="translate(23 17)"');
    expect(layer('F.Mask').svg).toContain('width="3.9" height="1.3"');
    expect(layer('In1.Cu').name).toBe('Ground (In1.Cu)');
    expect(layer('In1.Cu').svg).toContain('cx="26" cy="8" r="1"');
    expect(layer('In2.Cu').svg).toContain('cx="26" cy="8" r="1"');
    expect(layer('B.Cu').svg).not.toContain('cx="26" cy="8"');
    expect(layer('B.Cu').svg).toContain('transform="translate(33 21) rotate(90)"');
    expect(layer('B.SilkS').svg).toContain('M32 21L27 21');
    expect(layer('Drill holes').svg).toContain('width="0.8" height="2" rx="0.4" transform="translate(26 19) rotate(-90)"');
    expect(layer('F.SilkS').svg).toContain('U&lt;&amp;&gt;');
    expect(layer('F.SilkS').svg).not.toContain('hidden');
    expect(drawing.warnings).toEqual(['KiCad objects omitted: dimension.']);
  });
});
