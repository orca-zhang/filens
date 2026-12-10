import { describe, expect, it } from 'vitest';
import { buildTextFrameFromStorage, pathSourceToGeometry, toAlpha, toCjkCounting, toRoman } from '../src/parser/helpers';
import type { IworkArchiveIndex, IworkArchiveRecord } from '../src/types';

function createArchive(records: IworkArchiveRecord[]): IworkArchiveIndex {
  return {
    type: 'pages',
    records: Object.fromEntries(records.map((record) => [String(record.id), record])),
    references: {
      outgoing: {},
      incoming: {}
    },
    dataEntries: {},
    warnings: []
  };
}

function createRecord(id: number, typeName: string, value: unknown): IworkArchiveRecord {
  return {
    id,
    archiveId: 1,
    messageIndex: id,
    typeId: id,
    typeName,
    value,
    objectReferences: [],
    dataReferences: []
  };
}

function buildStorage(text: string, attachmentIds: number[]) {
  const attachmentIndexes = Array.from(text.matchAll(/\uFFFC/g), (match) => match.index ?? -1);
  return {
    text: [text],
    tableAttachment: {
      entries: attachmentIndexes.map((characterIndex, index) => ({
        characterIndex,
        object: { identifier: attachmentIds[index] }
      }))
    }
  };
}

describe('buildTextFrameFromStorage', () => {
  it('maps authored character tracking to run letter spacing', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: { fontSize: 12, tracking: 0.25 } })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['Tracked'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: { identifier: 1 } }] }
    });
    expect(frame?.paragraphs[0]?.runs[0]).toMatchObject({ text: 'Tracked', fontSize: 12, letterSpacing: 3 });
  });

  it('maps Numbers textBackground character styles to text highlighting', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: {
        textBackground: { model: 1, r: 0.25, g: 0.5, b: 1, a: 0.75 }
      } })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['Highlighted'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: { identifier: 1 } }] }
    });
    expect(frame?.paragraphs[0]?.runs[0]).toMatchObject({ highlightColor: '#4080ff', highlightAlpha: 0.75 });
  });

  it('maps authored kerning and ligature settings to CSS text-run properties', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: { kerning: 0, ligatures: 2 } }),
      createRecord(2, 'TSWP.CharacterStyleArchive', { charProperties: { kerning: 1, ligatures: 1 } })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['No kerning\nNormal kerning'],
      tableCharStyle: { entries: [
        { characterIndex: 0, object: { identifier: 1 } },
        { characterIndex: 11, object: { identifier: 2 } }
      ] }
    });
    expect(frame?.paragraphs[0]?.runs[0]).toMatchObject({
      fontKerning: 'none', fontVariantLigatures: 'common-ligatures discretionary-ligatures historical-ligatures contextual-ligatures'
    });
    expect(frame?.paragraphs[1]?.runs[0]).toMatchObject({ fontKerning: 'normal', fontVariantLigatures: 'common-ligatures' });
  });

  it('maps authored character shadows to text runs', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: {
        shadow: { color: { r: 0, g: 0, b: 0, a: 0.8 }, opacity: 0.5, angle: 30, offset: 4, radius: 2 }
      } })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['Shadowed'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: { identifier: 1 } }] }
    });
    expect(frame?.paragraphs[0]?.runs[0]?.shadow).toMatchObject({
      color: '#000000', alpha: 0.4, blur: 2, distance: 4, angle: 30, offsetX: 3.464, offsetY: 2
    });
  });

  it('maps authored character outlines to text runs', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: {
        outlineColor: { r: 1, g: 0, b: 0, a: 0.75 }, outline: 0.36
      } })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['Outlined'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: { identifier: 1 } }] }
    });
    expect(frame?.paragraphs[0]?.runs[0]).toMatchObject({ outlineColor: '#ff0000', outlineAlpha: 0.75, outlineWidth: 0.36 });
  });

  it('maps authored underline color and width to text runs', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: {
        underline: 1, underlineColor: { r: 0, g: 0.5, b: 1, a: 0.6 }, underlineWidth: 0.48
      } })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['Underlined'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: { identifier: 1 } }] }
    });
    expect(frame?.paragraphs[0]?.runs[0]).toMatchObject({
      underline: true, underlineColor: '#0080ff', underlineAlpha: 0.6, underlineWidth: 0.48
    });
  });

  it('maps authored strikethrough color and width to text runs', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: {
        strikethru: 1, strikethruColor: { r: 1, g: 0, b: 0, a: 0.5 }, strikethruWidth: 0.42
      } })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['Struck'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: { identifier: 1 } }] }
    });
    expect(frame?.paragraphs[0]?.runs[0]).toMatchObject({
      strike: true, strikeColor: '#ff0000', strikeAlpha: 0.5, strikeWidth: 0.42
    });
  });

  it('lets explicit decoration color resets clear inherited styles', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: {
        underline: 1, underlineColor: { r: 0, g: 0, b: 1, a: 1 }, underlineWidth: 0.4
      } }),
      createRecord(2, 'TSWP.CharacterStyleArchive', {
        super: { parent: { identifier: 1 } }, charProperties: {
          underlineColorNull: true, underlineWidth: 0.5
        }
      })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['Reset'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: { identifier: 2 } }] }
    });
    expect(frame?.paragraphs[0]?.runs[0]).toMatchObject({ underline: true });
    expect(frame?.paragraphs[0]?.runs[0]).not.toHaveProperty('underlineColor');
  });

  it('lets explicit shadow resets clear inherited character shadows', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: {
        shadow: { color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.5, angle: 30, offset: 4, radius: 2 }
      } }),
      createRecord(2, 'TSWP.CharacterStyleArchive', {
        super: { parent: { identifier: 1 } }, charProperties: { shadowNull: true }
      })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['No shadow'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: { identifier: 2 } }] }
    });
    expect(frame?.paragraphs[0]?.runs[0]).not.toHaveProperty('shadow');
  });

  it('lets explicit font-color resets clear inherited character colors', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: { fontColor: { r: 0, g: 0, b: 1, a: 1 } } }),
      createRecord(2, 'TSWP.CharacterStyleArchive', {
        super: { parent: { identifier: 1 } }, charProperties: { fontColorNull: true }
      })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['Default color'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: { identifier: 2 } }] }
    });
    expect(frame?.paragraphs[0]?.runs[0]?.color).toBe('#111827');
  });

  it('maps supported character emphasis marks to text runs', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: { emphasisMarks: 'filled' } })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['Marked'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: { identifier: 1 } }] }
    });
    expect(frame?.paragraphs[0]?.runs[0]).toMatchObject({ emphasisMark: 'dot' });
  });

  it('lets explicit font-name resets clear inherited character faces', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: { fontName: 'Inherited Face' } }),
      createRecord(2, 'TSWP.CharacterStyleArchive', {
        super: { parent: { identifier: 1 } }, charProperties: { fontNameNull: true }
      })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['Default face'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: { identifier: 2 } }] }
    });
    expect(frame?.paragraphs[0]?.runs[0]?.fontFamily).toBeUndefined();
  });

  it('preserves inherited right indents and lets paragraph styles reset them', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.ParagraphStyleArchive', { paraProperties: { leftIndent: 8, rightIndent: 18 } }),
      createRecord(2, 'TSWP.ParagraphStyleArchive', {
        super: { parent: { identifier: 1 } }, paraProperties: { firstLineIndent: 3 }
      }),
      createRecord(3, 'TSWP.ParagraphStyleArchive', {
        super: { parent: { identifier: 1 } }, paraProperties: { rightIndent: 0 }
      })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['First\nSecond'],
      tableParaStyle: { entries: [
        { characterIndex: 0, object: { identifier: 2 } }, { characterIndex: 6, object: { identifier: 3 } }
      ] }
    });
    expect(frame?.paragraphs.map(paragraph => [paragraph.marginLeft, paragraph.marginRight, paragraph.indent]))
      .toEqual([[8, 18, 3], [8, undefined, 0]]);
  });

  it('indexes unsorted style changes while preserving duplicate offsets and empty resets', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: { bold: true } }),
      createRecord(2, 'TSWP.CharacterStyleArchive', { charProperties: { italic: true } }),
      createRecord(3, 'TSWP.ParagraphStyleArchive', { charProperties: { fontSize: 12 }, paraProperties: { alignment: 2 } })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['abcd\nEFGH\nijkl'],
      tableParaStyle: { entries: [
        { characterIndex: 10 }, { characterIndex: 0, object: { identifier: 3 } }, { characterIndex: 5 }
      ] },
      tableCharStyle: { entries: [
        { characterIndex: 6, object: { identifier: 1 } },
        { characterIndex: 0, object: { identifier: 1 } },
        { characterIndex: 2, object: { identifier: 2 } },
        { characterIndex: 2 },
        { characterIndex: 5, object: { identifier: 2 } },
        { characterIndex: 10 }
      ] }
    });
    expect(frame?.paragraphs.map(paragraph => ({ align: paragraph.align, runs: paragraph.runs }))).toMatchObject([
      { align: 'center', runs: [{ text: 'ab', bold: true, fontSize: 12 }, { text: 'cd', bold: false, italic: false }] },
      { align: 'center', runs: [{ text: 'E', italic: true, bold: false }, { text: 'FGH', bold: true, italic: false }] },
      { align: 'center', runs: [{ text: 'ijkl', bold: false, italic: false, fontSize: 12 }] }
    ]);
  });

  it('preserves prefix lookup behavior for malformed style offsets', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.CharacterStyleArchive', { charProperties: { bold: true } }),
      createRecord(2, 'TSWP.CharacterStyleArchive', { charProperties: { italic: true } })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['abc\nxyz'],
      tableCharStyle: { entries: [
        { characterIndex: 0, object: { identifier: 1 } },
        { characterIndex: NaN, object: { identifier: 2 } },
        { characterIndex: 10, object: { identifier: 1 } }
      ] }
    });
    expect(frame?.paragraphs.map(paragraph => paragraph.runs)).toMatchObject([
      [{ text: 'abc', bold: false, italic: true }],
      [{ text: 'xyz', bold: false, italic: true }]
    ]);
  });

  it.each(['numbers', 'pages', 'key'] as const)('preserves %s smart-field link ranges across line breaks and character styles', type => {
    const archive = createArchive([
      createRecord(1, 'TSWP.HyperlinkFieldArchive', { urlRef: 'https://example.invalid/report' }),
      createRecord(2, 'TSWP.HyperlinkFieldArchive', { url_ref: 'tel:+15550100' }),
      createRecord(3, 'TSWP.CharacterStyleArchive', { charProperties: { italic: true } })
    ]);
    archive.type = type;
    const text = 'Lead\r\n🙂Click here and call.\rEnd';
    const frame = buildTextFrameFromStorage(archive, {
      text: [text],
      tableCharStyle: { entries: [{ characterIndex: text.indexOf('here'), object: { identifier: 3 } },
        { characterIndex: text.indexOf(' and') }] },
      tableSmartfield: { entries: [
        { characterIndex: text.indexOf('Click'), object: { identifier: 1 } },
        { characterIndex: text.indexOf(' and') },
        { characterIndex: text.indexOf('call'), object: { identifier: 2 } },
        { characterIndex: text.indexOf('.') }
      ] }
    });
    expect(frame?.paragraphs.map(paragraph => paragraph.runs.map(({ text, href, italic }) => [text, href, italic]))).toEqual([
      [['Lead', undefined, false]],
      [['🙂', undefined, false], ['Click ', 'https://example.invalid/report', false], ['here', 'https://example.invalid/report', true],
        [' and ', undefined, false], ['call', 'tel:+15550100', false], ['.', undefined, false]],
      [['End', undefined, false]]
    ]);
  });

  it('uses saved legacy web targets and leaves invalid link fields as readable text', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.UnsupportedHyperlinkFieldArchive', { urlOriginalRef: 'mailto:shop@example.invalid' }),
      createRecord(2, 'TSWP.HyperlinkFieldArchive', { urlRef: 'javascript:0' }),
      createRecord(3, 'TSWP.HyperlinkFieldArchive', { urlRef: 'https://[bad' }),
      createRecord(4, 'TSWP.BookmarkFieldArchive', { name: 'Not a link', urlRef: 'https://example.invalid/' })
    ]);
    const text = 'Email / Blocked malformed bookmark';
    const frame = buildTextFrameFromStorage(archive, {
      text: [text],
      table_smartfield: { entries: [
        { character_index: 0, object: { identifier: 1 } }, { character_index: 5 },
        { character_index: 8, object: { identifier: 2 } },
        { character_index: 16, object: { identifier: 3 } },
        { character_index: 26, object: { identifier: 4 } }
      ] }
    });
    expect(frame?.paragraphs[0].runs.map(({ text, href }) => [text, href])).toEqual([
      ['Email', 'mailto:shop@example.invalid'], [' / Blocked malformed bookmark', undefined]
    ]);
  });

  it('renders smart field attachments as visible text', () => {
    const text = 'Link: \uFFFC\nMerge: \uFFFC\nBookmark: \uFFFC\nTOC: \uFFFC';
    const archive = createArchive([
      createRecord(1, 'TSWP.HyperlinkFieldArchive', {
        super: {
          textAttributeUuidString: 'link-style'
        },
        urlRef: 'https://example.com'
      }),
      createRecord(2, 'TSWP.MergeSmartFieldArchive', {
        super: {
          super: {
            textAttributeUuidString: 'merge-style'
          },
          scriptTag: 'contact_name'
        },
        contactsLabel: 'Client Name'
      }),
      createRecord(3, 'TSWP.BookmarkFieldArchive', {
        super: {
          textAttributeUuidString: 'bookmark-style'
        },
        name: 'Chapter 1'
      }),
      createRecord(4, 'TSWP.TOCSmartFieldArchive', {
        super: {
          super: {
            textAttributeUuidString: 'toc-style'
          },
          scriptTag: 'table_of_contents'
        },
        tocEntries: [
          { bookmarkName: 'Intro' },
          { bookmarkName: 'Agenda' }
        ]
      })
    ]);

    const textFrame = buildTextFrameFromStorage(archive, buildStorage(text, [1, 2, 3, 4]));
    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'Link: https://example.com',
      'Merge: Client Name',
      'Bookmark: Chapter 1',
      'TOC: Intro, Agenda'
    ]);
  });

  it('renders snake_case smart field attachment properties as visible text', () => {
    const text = 'Link: \uFFFC\nLegacy link: \uFFFC\nMerge: \uFFFC\nRuby: \uFFFC';
    const archive = createArchive([
      createRecord(20, 'TSWP.HyperlinkFieldArchive', {
        url_ref: 'https://example.com/snake'
      }),
      createRecord(21, 'TSWP.UnsupportedHyperlinkFieldArchive', {
        url_original_ref: 'https://legacy.example.com/snake'
      }),
      createRecord(22, 'TSWP.MergeSmartFieldArchive', {
        contacts_label: 'Snake Client'
      }),
      createRecord(23, 'TSWP.RubyFieldArchive', {
        ruby_text: 'ふりがな'
      })
    ]);

    const textFrame = buildTextFrameFromStorage(archive, buildStorage(text, [20, 21, 22, 23]));
    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'Link: https://example.com/snake',
      'Legacy link: https://legacy.example.com/snake',
      'Merge: Snake Client',
      'Ruby: ふりがな'
    ]);
  });

  it('falls back through smart field super chains when direct display text is missing', () => {
    const text = 'File: \uFFFC\nLegacy link: \uFFFC';
    const archive = createArchive([
      createRecord(5, 'TSWP.FilenameSmartFieldArchive', {
        super: {
          super: {
            textAttributeUuidString: 'file-style'
          },
          scriptTag: 'document_name'
        }
      }),
      createRecord(6, 'TSWP.UnsupportedHyperlinkFieldArchive', {
        super: {
          super: {
            textAttributeUuidString: 'legacy-link-style'
          },
          scriptTag: 'legacy_link'
        },
        urlOriginalRef: 'https://legacy.example.com'
      })
    ]);

    const textFrame = buildTextFrameFromStorage(archive, buildStorage(text, [5, 6]));
    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'File: document_name',
      'Legacy link: https://legacy.example.com'
    ]);
  });

  it('falls back through snake_case old_super smart field chains when direct display text is missing', () => {
    const text = 'Legacy bookmark: \uFFFC';
    const archive = createArchive([
      createRecord(19, 'TSWP.BookmarkFieldArchive', {
        old_super: {
          name: 'Legacy Section Anchor'
        }
      })
    ]);

    const textFrame = buildTextFrameFromStorage(archive, buildStorage(text, [19]));
    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'Legacy bookmark: Legacy Section Anchor'
    ]);
  });

  it('prefers archive source name for filename smart fields', () => {
    const text = 'File: \uFFFC';
    const archive = createArchive([
      createRecord(18, 'TSWP.FilenameSmartFieldArchive', {
        super: {
          super: {
            textAttributeUuidString: 'file-style'
          },
          scriptTag: 'document_name'
        }
      })
    ]);
    archive.sourceName = 'Quarterly Report.pages';

    const textFrame = buildTextFrameFromStorage(archive, buildStorage(text, [18]));
    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'File: Quarterly Report'
    ]);
  });

  it('renders footnote, citation, bibliography, and ruby attachments as visible text', () => {
    const text = 'Footnote: \uFFFC\nCitation: \uFFFC\nBibliography: \uFFFC\nRuby: \uFFFC';
    const archive = createArchive([
      createRecord(7, 'TSWP.FootnoteReferenceAttachmentArchive', {
        super: {
          stringEquivalent: ''
        },
        customMarkString: '†'
      }),
      createRecord(8, 'TSWP.CitationRecordArchive', {
        authorsString: 'Ada Lovelace',
        year: '1843',
        title: 'Sketch of the Analytical Engine',
        pageRange: '12-18',
        prefix: 'see',
        suffix: 'n.1'
      }),
      createRecord(9, 'TSWP.CitationSmartFieldArchive', {
        citationRecords: [{ identifier: 8 }]
      }),
      createRecord(10, 'TSWP.CitationRecordArchive', {
        authorsString: 'Grace Hopper',
        year: '1952',
        title: 'The Education of a Computer'
      }),
      createRecord(11, 'TSWP.BibliographySmartFieldArchive', {
        citationRecords: [{ identifier: 10 }]
      }),
      createRecord(12, 'TSWP.RubyFieldArchive', {
        rubyText: 'ふりがな'
      })
    ]);

    const textFrame = buildTextFrameFromStorage(archive, buildStorage(text, [7, 9, 11, 12]));
    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'Footnote: †',
      'Citation: see Ada Lovelace, 1843, Sketch of the Analytical Engine, 12-18 n.1',
      'Bibliography: Grace Hopper, 1952, The Education of a Computer',
      'Ruby: ふりがな'
    ]);
  });

  it('formats DateTime smart fields with extended Apple-style date tokens', () => {
    const text = 'DateTime: \uFFFC';
    const archive = createArchive([
      createRecord(13, 'TSWP.DateTimeSmartFieldArchive', {
        format: "YYYY-'Q'Q LLLL dd EEEE DDD ww HH:mm:ss",
        localeIdentifier: 'en_US',
        date: {
          seconds: 731340429
        }
      })
    ]);

    const textFrame = buildTextFrameFromStorage(archive, buildStorage(text, [13]));
    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'DateTime: 2024-Q1 March 05 Tuesday 065 10 14:07:09'
    ]);
  });

  it('reads smart fields from parallel storage attribute tables instead of only tableAttachment', () => {
    const archive = createArchive([
      createRecord(14, 'TSWP.BookmarkFieldArchive', {
        name: 'Section Anchor'
      }),
      createRecord(15, 'TSWP.DateTimeSmartFieldArchive', {
        format: 'yyyy-MM-dd',
        date: {
          seconds: 731340429
        }
      }),
      createRecord(16, 'TSWP.FootnoteReferenceAttachmentArchive', {
        customMarkString: '‡'
      }),
      createRecord(17, 'TSWP.RubyFieldArchive', {
        rubyText: 'ルビ'
      })
    ]);

    const textFrame = buildTextFrameFromStorage(archive, {
      text: ['Bookmark \uFFFC Date \uFFFC Footnote \uFFFC Ruby \uFFFC'],
      tableBookmark: {
        entries: [
          {
            characterIndex: 9,
            object: { identifier: 14 }
          }
        ]
      },
      tableSmartfield: {
        entries: [
          {
            characterIndex: 16,
            object: { identifier: 15 }
          }
        ]
      },
      tableFootnote: {
        entries: [
          {
            characterIndex: 27,
            object: { identifier: 16 }
          }
        ]
      },
      tableRubyfield: {
        entries: [
          {
            characterIndex: 34,
            object: { identifier: 17 }
          }
        ]
      }
    });

    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'Bookmark Section Anchor Date 2024-03-05 Footnote ‡ Ruby ルビ'
    ]);
  });

  it('merges entries from multiple storage object tables in character order', () => {
    const archive = createArchive([
      createRecord(18, 'TSWP.BookmarkFieldArchive', {
        name: 'Bookmark'
      }),
      createRecord(19, 'TSWP.DateTimeSmartFieldArchive', {
        format: 'yyyy-MM-dd',
        date: {
          seconds: 731340429
        }
      }),
      createRecord(20, 'TSWP.FootnoteReferenceAttachmentArchive', {
        customMarkString: '*'
      })
    ]);

    const textFrame = buildTextFrameFromStorage(archive, {
      text: ['A \uFFFC B \uFFFC C \uFFFC'],
      tableFootnote: {
        entries: [
          {
            characterIndex: 10,
            object: { identifier: 20 }
          }
        ]
      },
      tableBookmark: {
        entries: [
          {
            characterIndex: 2,
            object: { identifier: 18 }
          }
        ]
      },
      tableSmartfield: {
        entries: [
          {
            characterIndex: 6,
            object: { identifier: 19 }
          }
        ]
      }
    });

    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'A Bookmark B 2024-03-05 C *'
    ]);
  });

  it('supports snake_case text style and attachment fields', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.BookmarkFieldArchive', {
        name: 'Snake Bookmark'
      }),
      createRecord(2, 'TSWP.ParagraphStyleArchive', {
        char_properties: {
          font_size: 18,
          font_name: 'Alias Font',
          font_color: { r: 1, g: 0, b: 0, a: 1 }
        },
        para_properties: {
          alignment: 2,
          outline_level: 1,
          left_indent: 11,
          right_indent: 9,
          first_line_indent: 5,
          space_before: 3,
          space_after: 4,
          list_style_null: true
        }
      }),
      createRecord(3, 'TSWP.CharacterStyleArchive', {
        char_properties: {
          italic: true,
          baseline_shift: 1,
          font_color: { r: 0, g: 0, b: 1, a: 1 }
        }
      })
    ]);

    const textFrame = buildTextFrameFromStorage(archive, {
      text: ['A \uFFFC styled'],
      table_attachment: {
        entries: [
          {
            character_index: 2,
            object: { identifier: 1 }
          }
        ]
      },
      table_para_style: {
        entries: [
          {
            character_index: 0,
            object: { identifier: 2 }
          }
        ]
      },
      table_char_style: {
        entries: [
          {
            character_index: 4,
            object: { identifier: 3 }
          }
        ]
      }
    });

    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs).toHaveLength(1);
    expect(textFrame?.paragraphs[0]).toMatchObject({
      align: 'center',
      level: 1,
      marginLeft: 11,
      marginRight: 9,
      indent: 5,
      spaceBefore: 3,
      spaceAfter: 4
    });
    expect(textFrame?.paragraphs[0]?.runs).toMatchObject([
      {
        text: 'A Snake Bookmark ',
        fontSize: 18,
        fontFamily: 'Alias Font',
        color: '#ff0000'
      },
      {
        text: 'styled',
        italic: true,
        baselineShift: 1,
        fontSize: 18,
        fontFamily: 'Alias Font',
        color: '#0000ff'
      }
    ]);
  });

  it('keeps the previous paragraph style across empty style entries', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.ParagraphStyleArchive', {
        charProperties: {
          fontSize: 12
        },
        paraProperties: {
          alignment: 2
        }
      }),
      createRecord(2, 'TSWP.CharacterStyleArchive', {
        charProperties: {
          bold: true
        }
      })
    ]);

    const textFrame = buildTextFrameFromStorage(archive, {
      text: ['First\nSecond'],
      tableParaStyle: {
        entries: [
          { characterIndex: 0, object: { identifier: 1 } },
          { characterIndex: 6 }
        ]
      },
      tableCharStyle: {
        entries: [
          { characterIndex: 0, object: { identifier: 2 } },
          { characterIndex: 6 }
        ]
      }
    });

    expect(textFrame?.paragraphs).toMatchObject([
      {
        align: 'center',
        runs: [{ text: 'First', bold: true, fontSize: 12 }]
      },
      {
        align: 'center',
        runs: [{ text: 'Second', bold: false, fontSize: 12 }]
      }
    ]);
  });

  it('treats Pages list styles without labels as implicit bullets', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.ParagraphStyleArchive', {
        paraProperties: {
          listStyle: { identifier: 2 }
        }
      }),
      createRecord(2, 'TSWP.ListStyleArchive', {
        labelTypes: []
      })
    ]);

    const textFrame = buildTextFrameFromStorage(archive, {
      text: ['First item\nSecond item'],
      tableParaStyle: {
        entries: [
          { characterIndex: 0, object: { identifier: 1 } },
          { characterIndex: 11, object: { identifier: 1 } }
        ]
      }
    });

    expect(textFrame?.paragraphs).toMatchObject([
      {
        bullet: { char: '•' },
        lineHeight: 1.2,
        lineHeightUnit: 'multiple',
        spaceAfter: 6
      },
      {
        bullet: { char: '•' },
        lineHeight: 1.2,
        lineHeightUnit: 'multiple',
        spaceAfter: 6
      }
    ]);
  });

  it('keeps Pages numbered-list ordinals when paragraphs are split into text blocks', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.ParagraphStyleArchive', { paraProperties: { listStyle: { identifier: 2 } } }),
      createRecord(2, 'TSWP.ListStyleArchive', { labelTypes: [3], numberTypes: [3], indents: [18], textIndents: [1] })
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['First\nSecond\nThird'],
      tableParaStyle: { entries: [
        { characterIndex: 0, object: { identifier: 1 } },
        { characterIndex: 6, object: { identifier: 1 } },
        { characterIndex: 13, object: { identifier: 1 } }
      ] }
    });
    expect(frame?.paragraphs.map(paragraph => paragraph.bullet)).toEqual([
      expect.objectContaining({ autoType: 'romanUcPeriod', startAt: 1, listId: '2:0' }),
      expect.objectContaining({ autoType: 'romanUcPeriod', startAt: 2, listId: '2:0' }),
      expect.objectContaining({ autoType: 'romanUcPeriod', startAt: 3, listId: '2:0' })
    ]);
  });

  it('restarts a Pages numbered list after an unlisted paragraph', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.ParagraphStyleArchive', { paraProperties: { listStyle: { identifier: 2 } } }),
      createRecord(2, 'TSWP.ListStyleArchive', { labelTypes: [3], numberTypes: [3] }),
      createRecord(3, 'TSWP.ParagraphStyleArchive', {})
    ]);
    const frame = buildTextFrameFromStorage(archive, {
      text: ['First\nSecond\nBreak\nRestart'],
      tableParaStyle: { entries: [
        { characterIndex: 0, object: { identifier: 1 } },
        { characterIndex: 6, object: { identifier: 1 } },
        { characterIndex: 13, object: { identifier: 3 } },
        { characterIndex: 19, object: { identifier: 1 } }
      ] }
    });
    expect(frame?.paragraphs.map(paragraph => paragraph.bullet?.startAt)).toEqual([1, 2, undefined, 1]);
    expect(frame?.paragraphs[3]?.bullet?.listId).toBe('2:1');
  });

  it('maps modern Pages East Asian list number types', () => {
    const types = [15, 16, 18, 21, 24, 27, 30, 31, 32];
    for (const [index, numberType] of types.entries()) {
      const archive = createArchive([
        createRecord(1, 'TSWP.ParagraphStyleArchive', { paraProperties: { listStyle: { identifier: 2 } } }),
        createRecord(2, 'TSWP.ListStyleArchive', { labelTypes: [3], numberTypes: [numberType] })
      ]);
      const frame = buildTextFrameFromStorage(archive, { text: ['Item'], tableParaStyle: {
        entries: [{ characterIndex: 0, object: { identifier: 1 } }]
      } });
      expect(frame?.paragraphs[0]?.bullet?.autoType, `number type ${numberType} at ${index}`).toBeTruthy();
    }
  });

  it('keeps the archived paragraph spacing on Numbers list items', () => {
    const archive = createArchive([
      createRecord(1, 'TSWP.ListStyleArchive', { labelTypes: [2], strings: ['•'] }),
      createRecord(2, 'TSWP.ParagraphStyleArchive', { paraProperties: { listStyle: { identifier: 1 } } }),
      createRecord(3, 'TSWP.ParagraphStyleArchive', { paraProperties: { listStyle: { identifier: 1 }, spaceAfter: 3 } })
    ]);
    archive.type = 'numbers';
    const frame = buildTextFrameFromStorage(archive, {
      text: ['One\nTwo'],
      tableParaStyle: { entries: [{ characterIndex: 0, object: { identifier: 2 } }, { characterIndex: 4, object: { identifier: 3 } }] }
    });
    expect(frame?.paragraphs).toMatchObject([
      { bullet: { char: '•' }, spaceAfter: 0 },
      { bullet: { char: '•' }, spaceAfter: 3 }
    ]);
  });

  it('supports snake_case smart field, attachment, and package metadata fields', () => {
    const text = 'Number: \uFFFC\nFootnote: \uFFFC\nTOC: \uFFFC\nDateTime: \uFFFC\nFile: \uFFFC';
    const archive = createArchive([
      createRecord(30, 'TSWP.NumberAttachmentArchive', {
        string_value: '42'
      }),
      createRecord(31, 'TSWP.FootnoteReferenceAttachmentArchive', {
        super: {
          string_equivalent: ''
        },
        custom_mark_string: '§'
      }),
      createRecord(32, 'TSWP.TOCSmartFieldArchive', {
        super: {
          script_tag: 'table_of_contents'
        },
        toc_entries: [
          { bookmark_name: 'Overview' },
          { bookmark_name: 'Results' }
        ]
      }),
      createRecord(33, 'TSWP.DateTimeSmartFieldArchive', {
        format: 'LLLL dd, YYYY',
        locale_identifier: 'en_US',
        date: {
          seconds: 731340429
        }
      }),
      createRecord(34, 'TSWP.FilenameSmartFieldArchive', {
        super: {
          script_tag: 'document_name'
        }
      })
    ]);
    archive.packageMetadata = {
      preferred_file_name: 'Snake Case Report.pages'
    };

    const textFrame = buildTextFrameFromStorage(archive, buildStorage(text, [30, 31, 32, 33, 34]));
    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'Number: 42',
      'Footnote: §',
      'TOC: Overview, Results',
      'DateTime: March 05, 2024',
      'File: Snake Case Report'
    ]);
  });

  it('falls back to snake_case document resource locator for filename smart fields', () => {
    const text = 'File: \uFFFC';
    const archive = createArchive([
      createRecord(40, 'TSWP.FilenameSmartFieldArchive', {
        super: {
          script_tag: 'document_name'
        }
      })
    ]);
    archive.packageMetadata = {
      datas: [
        {
          document_resource_locator: 'black/QuarterlySummary'
        }
      ]
    };

    const textFrame = buildTextFrameFromStorage(archive, buildStorage(text, [40]));
    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'File: QuarterlySummary'
    ]);
  });

  it('supports snake_case DateTime style fields and package display names', () => {
    const text = 'DateTime: \uFFFC\nFile: \uFFFC';
    const archive = createArchive([
      createRecord(41, 'TSWP.DateTimeSmartFieldArchive', {
        date_style: 2,
        locale_identifier: 'en_US',
        date: {
          seconds: 731340429
        }
      }),
      createRecord(42, 'TSWP.FilenameSmartFieldArchive', {
        super: {
          script_tag: 'document_name'
        }
      })
    ]);
    archive.packageMetadata = {
      display_name: 'Snake Display.pages'
    };

    const textFrame = buildTextFrameFromStorage(archive, buildStorage(text, [41, 42]));
    expect(textFrame).toBeTruthy();
    expect(textFrame?.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'DateTime: Mar 5, 2024',
      'File: Snake Display'
    ]);
  });

  it('maps text-frame layout hints from shape property aliases', () => {
    const archive = createArchive([]);
    const verticalFrame = buildTextFrameFromStorage(
      archive,
      {
        text: ['Vertical columns']
      },
      {
        shapeProperties: {
          shrink_to_fit: true,
          vertical_text: true,
          columns: {
            equal_columns: {
              count: 2
            }
          }
        }
      }
    );

    expect(verticalFrame).toMatchObject({
      direction: 'vertical',
      columns: 2,
      autofit: {
        type: 'normal'
      }
    });

    const rotatedFrame = buildTextFrameFromStorage(
      archive,
      {
        text: ['Rotated vertical']
      },
      {
        shapeProperties: {
          verticalText40: true
        }
      }
    );

    expect(rotatedFrame?.direction).toBe('vertical270');
  });

  it('supports snake_case bezier path sources', () => {
    const geometry = pathSourceToGeometry({
      bezier_path_source: {
        path: {
          elements: [
            {
              type: 1,
              points: [{ x: 0, y: 0 }]
            },
            {
              type: 2,
              points: [{ x: 100, y: 0 }]
            },
            {
              type: 2,
              points: [{ x: 100, y: 50 }]
            },
            {
              type: 5,
              points: []
            }
          ]
        },
        natural_size: {
          width: 100,
          height: 50
        }
      }
    }, 100, 50);

    expect(geometry).toMatchObject({
      type: 'custom',
      paths: [
        {
          width: 100,
          height: 50,
          commands: [
            { type: 'M', x: 0, y: 0 },
            { type: 'L', x: 100, y: 0 },
            { type: 'L', x: 100, y: 50 },
            { type: 'Z' }
          ]
        }
      ]
    });
  });

  it('supports snake_case editable bezier path source containers', () => {
    const geometry = pathSourceToGeometry({
      editable_bezier_path_source: {
        subpaths: [
          {
            closed: true,
            nodes: [
              {
                node_point: { x: 0, y: 0 },
                out_control_point: { x: 0, y: 0 }
              },
              {
                node_point: { x: 80, y: 40 },
                in_control_point: { x: 80, y: 40 }
              }
            ]
          }
        ]
      }
    }, 80, 40);

    expect(geometry).toMatchObject({
      type: 'custom',
      paths: [
        {
          width: 80,
          height: 40,
          commands: [
            { type: 'M', x: 0, y: 0 },
            { type: 'L', x: 80, y: 40 },
            { type: 'Z' }
          ]
        }
      ]
    });
  });

  it('preserves newer Keynote path strings and their natural size', () => {
    const geometry = pathSourceToGeometry({
      bezierPathSource: {
        pathString: 'M 0 0 C 20 4 40 6 80 40 Z',
        naturalSize: { width: 80, height: 40 }
      }
    }, 10, 10);

    expect(geometry).toMatchObject({
      type: 'custom',
      paths: [{
        width: 80,
        height: 40,
        commands: [
          { type: 'M', x: 0, y: 0 },
          { type: 'C', x1: 20, y1: 4, x2: 40, y2: 6, x: 80, y: 40 },
          { type: 'Z' }
        ]
      }]
    });
  });

  it('supports direct drawing paths used by pencil annotations', () => {
    const geometry = pathSourceToGeometry({
      path: {
        elements: [
          { type: 1, points: [{ x: 4, y: 8 }] },
          { type: 2, points: [{ x: 44, y: 28 }] }
        ]
      },
      naturalSize: { width: 40, height: 20 }
    }, 1, 1);

    expect(geometry).toMatchObject({
      type: 'custom',
      paths: [{
        width: 40,
        height: 20,
        commands: [
          { type: 'M', x: 4, y: 8 },
          { type: 'L', x: 44, y: 28 }
        ]
      }]
    });
  });

  it('keeps absolute and relative horizontal/vertical path segments anchored', () => {
    const geometry = pathSourceToGeometry({
      bezierPathSource: {
        pathString: 'M 10 20 h 30 v 10 H 5 V 2',
        naturalSize: { width: 40, height: 30 }
      }
    }, 1, 1);

    expect(geometry?.paths[0]?.commands).toEqual([
      { type: 'M', x: 10, y: 20 },
      { type: 'L', x: 40, y: 20 },
      { type: 'L', x: 40, y: 30 },
      { type: 'L', x: 5, y: 30 },
      { type: 'L', x: 5, y: 2 }
    ]);
  });

  it('formats CJK counting numerals across hundreds and thousands', () => {
    expect([1, 10, 11, 20, 25, 100, 101, 110, 115, 205, 1000, 1005, 1010, 2034, 9999].map(toCjkCounting)).toEqual([
      '一', '十', '十一', '二十', '二十五',
      '一百', '一百零一', '一百一十', '一百一十五', '二百零五',
      '一千', '一千零五', '一千零一十', '二千零三十四', '九千九百九十九'
    ]);
    expect([0, 1, 4, 3999, 4000].map(toRoman)).toEqual(['0', 'I', 'IV', 'MMMCMXCIX', '4000']);
    expect([0, 1, 26, 27].map(toAlpha)).toEqual(['0', 'A', 'Z', 'AA']);
  });

  it('expands smooth cubic (S/s) and smooth quadratic (T/t) SVG path commands', () => {
    const geometry = pathSourceToGeometry({
      bezierPathSource: {
        pathString: 'M 0 0 C 10 0 20 10 20 20 S 30 40 40 40 Q 50 40 60 30 T 80 20',
        naturalSize: { width: 100, height: 60 }
      }
    }, 1, 1);

    expect(geometry?.paths[0]?.commands).toEqual([
      { type: 'M', x: 0, y: 0 },
      { type: 'C', x1: 10, y1: 0, x2: 20, y2: 10, x: 20, y: 20 },
      { type: 'C', x1: 20, y1: 30, x2: 30, y2: 40, x: 40, y: 40 },
      { type: 'Q', x1: 50, y1: 40, x: 60, y: 30 },
      { type: 'Q', x1: 70, y1: 20, x: 80, y: 20 }
    ]);
  });

  it('converts SVG elliptical arc (A/a) commands to cubic Bezier segments', () => {
    const geometry = pathSourceToGeometry({
      bezierPathSource: {
        pathString: 'M 0 10 A 10 10 0 0 1 20 10',
        naturalSize: { width: 20, height: 20 }
      }
    }, 1, 1);

    const commands = geometry?.paths[0]?.commands ?? [];
    expect(commands[0]).toEqual({ type: 'M', x: 0, y: 10 });
    expect(commands.slice(1).every((cmd) => cmd.type === 'C')).toBe(true);
    expect(commands.length).toBe(3);
    const last = commands[commands.length - 1];
    if (last?.type === 'C') {
      expect(last.x).toBeCloseTo(20, 6);
      expect(last.y).toBeCloseTo(10, 6);
    }
  });
});
