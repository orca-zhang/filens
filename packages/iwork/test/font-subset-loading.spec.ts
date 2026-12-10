import { describe, expect, it } from 'vitest';
import { createIworkPreviewDriver } from '../src';
import type { SlideModel } from '@filens/core';

describe('iWork font-pack subset selection', () => {
  it('marks getFontReferences as textComplete when a Keynote or Pages document is loaded, and gates Numbers on full sheet load', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const session = createIworkPreviewDriver().createSession(host);
    try {
      const slide: SlideModel = {
        index: 0,
        width: 960,
        height: 540,
        items: [
          {
            id: 'shape-1',
            kind: 'shape',
            shapeType: 'rect',
            transform: { x: 40, y: 40, width: 400, height: 100, rotation: 0 },
            textFrame: {
              paragraphs: [
                {
                  runs: [{ text: '中文标题サンプル', fontFamily: 'PingFang SC', fontSize: 24 }]
                }
              ]
            }
          }
        ]
      };

      const internal = session as unknown as {
        fontDocument: { kind: 'keynote' | 'pages' | 'numbers'; sheets?: Array<{ loaded: boolean }> } | null;
        fontScenes: SlideModel[];
      };
      internal.fontScenes = [slide];

      // Keynote: complete document enables subset slicing.
      internal.fontDocument = { kind: 'keynote' };
      const keynoteRefs = session.getFontReferences!();
      expect(keynoteRefs).toHaveLength(1);
      expect(keynoteRefs[0]).toMatchObject({
        fontFamily: 'PingFang SC',
        text: '中文标题サンプル',
        textComplete: true
      });

      // Pages: complete document enables subset slicing.
      internal.fontDocument = { kind: 'pages' };
      expect(session.getFontReferences!()[0]?.textComplete).toBe(true);

      // Numbers with unloaded sheets: do NOT mark textComplete so subsets cannot drop glyphs on later sheets.
      internal.fontDocument = { kind: 'numbers', sheets: [{ loaded: true }, { loaded: false }] };
      expect(session.getFontReferences!()[0]?.textComplete).toBeUndefined();

      // Numbers with all sheets loaded: safe to enable subset slicing.
      internal.fontDocument = { kind: 'numbers', sheets: [{ loaded: true }, { loaded: true }] };
      expect(session.getFontReferences!()[0]?.textComplete).toBe(true);
    } finally {
      session.destroy();
      host.remove();
    }
  });
});
