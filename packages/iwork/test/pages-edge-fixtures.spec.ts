import { describe, expect, it } from 'vitest';
import { buildParsedDocument } from '../src/parser/semantic';
import { buildTextFrameFromStorage } from '../src/parser/helpers';
import type { IworkArchiveIndex, IworkArchiveRecord } from '../src/types';

function record(id: number, typeName: string, value: unknown): IworkArchiveRecord {
  return { id, archiveId: 1, messageIndex: id, typeId: id, typeName, value, objectReferences: [], dataReferences: [] };
}

function makeArchive(records: IworkArchiveRecord[]): IworkArchiveIndex {
  return {
    type: 'pages',
    records: Object.fromEntries(records.map((r) => [String(r.id), r])),
    references: { incoming: {}, outgoing: {} },
    dataEntries: {},
    warnings: []
  };
}

function extractPageText(page: { canvas?: { slide?: { items: Array<{ kind: string; textFrame?: { paragraphs: Array<{ runs: Array<{ text: string }> }> } }> } } }): string[] {
  return (page.canvas?.slide?.items ?? [])
    .filter((item) => item.kind === 'text' || item.kind === 'shape')
    .flatMap((item) => item.textFrame?.paragraphs.map((p) => p.runs.map((r) => r.text).join('')) ?? []);
}

describe('Pages section header/footer inheritance, floating drawables, and modern IWA numbering (Track C > I1)', () => {
  it('inherits previous section header/footer when inheritPreviousHeaderFooter is true and switches when false', () => {
    const bodyText = 'Page One\nPage Two\nPage Three\n';
    const ref = (identifier: number) => ({ identifier });

    const archive = makeArchive([
      record(1, 'TP.DocumentArchive', {
        bodyStorage: ref(2),
        deprecatedLayoutState: ref(3),
        section: ref(10),
        pageWidth: 612,
        pageHeight: 792,
        leftMargin: 72,
        rightMargin: 72,
        topMargin: 72,
        bottomMargin: 72,
        headerMargin: 36,
        footerMargin: 36
      }),
      record(2, 'TSWP.StorageArchive', {
        text: [bodyText],
        tableSection: {
          entries: [
            { characterIndex: 0, object: ref(10) },
            { characterIndex: 9, object: ref(11) },
            { characterIndex: 18, object: ref(12) }
          ]
        }
      }),
      record(3, 'TP.LayoutStateArchive', {
        sectionHints: [
          {
            startPageIndex: 0,
            pageHints: [
              { targetHints: [{ range: { location: 0, length: 9 } }] },
              { targetHints: [{ range: { location: 9, length: 9 } }] },
              { targetHints: [{ range: { location: 18, length: 11 } }] }
            ]
          }
        ]
      }),
      // Section 1: explicit header & footer via SectionTemplateArchive
      record(10, 'TP.SectionArchive', {
        firstSectionTemplatePage: ref(15),
        oddSectionTemplatePage: ref(15),
        evenSectionTemplatePage: ref(15),
        inheritPreviousHeaderFooter: false
      }),
      record(15, 'TP.SectionTemplateArchive', {
        headers: [ref(20)],
        footers: [ref(21)]
      }),
      // Section 2: inherits Section 1 header/footer and restarts page numbering at 10
      record(11, 'TP.SectionArchive', {
        inheritPreviousHeaderFooter: true,
        sectionPageNumberKind: 1,
        sectionPageNumberStart: 10
      }),
      // Section 3: defines its own header & does NOT inherit
      record(12, 'TP.SectionArchive', {
        firstSectionTemplatePage: ref(16),
        oddSectionTemplatePage: ref(16),
        evenSectionTemplatePage: ref(16),
        inheritPreviousHeaderFooter: false
      }),
      record(16, 'TP.SectionTemplateArchive', {
        headers: [ref(22)]
      }),
      record(20, 'TSWP.StorageArchive', { text: ['Report Header S1'] }),
      record(21, 'TSWP.StorageArchive', { text: ['Footer S1'] }),
      record(22, 'TSWP.StorageArchive', { text: ['Appendix Header S3'] })
    ]);

    const doc = buildParsedDocument({ archive, media: {} });
    expect(doc.kind).toBe('pages');
    if (doc.kind !== 'pages') throw new Error('Expected Pages document');
    expect(doc.pages).toHaveLength(3);

    const p1Text = extractPageText(doc.pages[0]);
    const p2Text = extractPageText(doc.pages[1]);
    const p3Text = extractPageText(doc.pages[2]);

    expect(p1Text).toContain('Report Header S1');
    expect(p1Text).toContain('Footer S1');
    // Section 2 inherits Section 1 header & footer
    expect(p2Text).toContain('Report Header S1');
    expect(p2Text).toContain('Footer S1');
    // Section 3 overrides header and stops inheriting Section 1 header/footer
    expect(p3Text).toContain('Appendix Header S3');
    expect(p3Text).not.toContain('Report Header S1');
  });

  it('orders floating background, middle, and foreground drawables with preserved geometry and deduplication', () => {
    const ref = (identifier: number) => ({ identifier });
    const shapeRecord = (id: number, x: number, y: number, w: number, h: number, label: string, textId: number) => [
      record(id, 'TSWP.ShapeInfoArchive', {
        super: {
          super: {
            geometry: { position: { x, y }, size: { width: w, height: h } }
          }
        },
        ownedStorage: ref(textId)
      }),
      record(textId, 'TSWP.StorageArchive', { text: [label] })
    ];

    const archive = makeArchive([
      record(1, 'TP.DocumentArchive', {
        bodyStorage: ref(2),
        floatingDrawables: ref(30),
        pageWidth: 612,
        pageHeight: 792,
        leftMargin: 72,
        rightMargin: 72,
        topMargin: 72,
        bottomMargin: 72
      }),
      record(2, 'TSWP.StorageArchive', { text: ['Main Body Paragraph'] }),
      record(30, 'TP.FloatingDrawablesArchive', {
        pageGroups: [
          {
            pageIndex: 0,
            backgroundDrawables: [{ drawable: ref(40) }],
            drawables: [{ drawable: ref(41) }, { drawable: ref(41) }], // duplicate ref should be deduplicated
            foregroundDrawables: [{ drawable: ref(42) }]
          }
        ]
      }),
      ...shapeRecord(40, 20, 30, 120, 60, 'BG Layer', 50),
      ...shapeRecord(41, 160, 100, 180, 90, 'Mid Floating Box', 51),
      ...shapeRecord(42, 300, 200, 140, 50, 'FG Callout', 52)
    ]);

    const doc = buildParsedDocument({ archive, media: {} });
    expect(doc.kind).toBe('pages');
    if (doc.kind !== 'pages') throw new Error('Expected Pages document');

    const pageTexts = extractPageText(doc.pages[0]);
    const bgIdx = pageTexts.indexOf('BG Layer');
    const bodyIdx = pageTexts.indexOf('Main Body Paragraph');
    const midIdx = pageTexts.indexOf('Mid Floating Box');
    const fgIdx = pageTexts.indexOf('FG Callout');

    expect(bgIdx).toBeGreaterThanOrEqual(0);
    expect(bodyIdx).toBeGreaterThan(bgIdx);
    expect(midIdx).toBeGreaterThan(bgIdx);
    expect(fgIdx).toBeGreaterThan(midIdx);
    // Duplicate drawable ref 41 must appear only once
    expect(pageTexts.filter((t) => t === 'Mid Floating Box')).toHaveLength(1);
  });

  it('resolves modern Pages IWA nondecimal list numbering (Roman, alpha, CJK, Japanese kana)', () => {
    const ref = (identifier: number) => ({ identifier });
    const cases: Array<{ numberType: number; expectedAutoType: string }> = [
      { numberType: 0, expectedAutoType: 'arabicPeriod' },
      { numberType: 3, expectedAutoType: 'romanUcPeriod' },
      { numberType: 6, expectedAutoType: 'romanLcPeriod' },
      { numberType: 9, expectedAutoType: 'alphaUcPeriod' },
      { numberType: 12, expectedAutoType: 'alphaLcPeriod' },
      { numberType: 15, expectedAutoType: 'cjkPeriod' },
      { numberType: 42, expectedAutoType: 'cjkPeriod' }
    ];

    for (const { numberType, expectedAutoType } of cases) {
      const archive = makeArchive([
        record(10, 'TSWP.ListStyleArchive', {
          labelTypes: [3],
          numberTypes: [numberType]
        }),
        record(20, 'TSWP.StorageArchive', {
          text: ['Item One\nItem Two'],
          tableListStyle: {
            entries: [{ characterIndex: 0, object: ref(10) }]
          }
        })
      ]);
      const frame = buildTextFrameFromStorage(archive, archive.records['20'].value as Record<string, unknown>);
      expect(frame).toBeDefined();
      expect(frame?.paragraphs).toHaveLength(2);
      expect(frame?.paragraphs[0]?.bullet?.autoType).toBe(expectedAutoType);
      expect(frame?.paragraphs[1]?.bullet?.autoType).toBe(expectedAutoType);
    }
  });
});
