import gerberToSvg from '../vendor/gerber-to-svg/browser.js';
import { renderKicadBoard } from './kicad-preview';
import type { FabricationFiletype } from './routes';

export type FabricationDrawing = {
  width: number;
  height: number;
  units: 'mm' | 'in';
  warnings: string[];
} & ({ svg: string } | {
  origin: [number, number];
  layers: Array<{ id: string; name: string; color: string; visible: boolean; svg: string }>;
});

type FabricationRequest = { text: string; filetype: FabricationFiletype };

self.onmessage = ({ data }: MessageEvent<FabricationRequest>) => {
  const fail = (message: string) => self.postMessage({ error: message });
  try {
    const { text, filetype } = data;
    if (filetype === 'kicad') {
      if (!text || text.includes('\0')) throw new Error('Expected a text KiCad PCB board.');
      self.postMessage({ drawing: renderKicadBoard(text) });
      return;
    }
    if (!text || text.includes('\0')) throw new Error('Expected a text Gerber or Excellon drawing.');
    if (filetype === 'gerber' && !/M0?2\s*\*/i.test(text)) throw new Error('Gerber drawing is missing its M02 end command.');
    if (filetype === 'drill' && !/^\s*(?:M30|M00)\b/im.test(text)) throw new Error('Excellon drawing is missing its end command.');
    for (const [, x, y] of text.matchAll(/%SRX(\d+)Y(\d+)/gi)) {
      if (Number(x) * Number(y) > 4096) throw new Error('Gerber step repeats exceed the preview limit.');
    }
    const warnings: string[] = [];
    const converter = gerberToSvg(text, { id: 'filens', filetype, attributes: { color: '#223245' } }, (error, svg) => {
      if (error) return fail(error.message);
      const [, , width, height] = converter.viewBox;
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0
          || (converter.units !== 'mm' && converter.units !== 'in') || !svg || svg.length > 16 * 1024 * 1024) {
        return fail('Fabrication output is empty, invalid or exceeds the preview limit.');
      }
      self.postMessage({ drawing: { svg, width, height, units: converter.units, warnings } satisfies FabricationDrawing });
    });
    converter.on('warning', warning => {
      if (warnings.length < 24) warnings.push(`Line ${warning.line}: ${warning.message.slice(0, 300)}`);
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
};
