import { describe, expect, it } from 'vitest';
import { renderSlideToElement } from '@filens/pptx';
import { buildParsedDocument } from '../src/parser/semantic';
import type { IworkArchiveIndex, IworkArchiveRecord } from '../src/types';

function record(id: number, typeName: string, value: unknown, objectReferences: number[] = []): IworkArchiveRecord {
  return { id, archiveId: 1, messageIndex: id, typeId: id, typeName, value, objectReferences, dataReferences: [] };
}

describe('Keynote master inheritance, embedded media frames, and native TSCH chart rendering (Track C > I3)', () => {
  it('inherits master background/placeholders, preserves embedded video poster frames, and parses & renders TSCH charts to SVG', () => {
    const ref = (identifier: number) => ({ identifier });
    const archive: IworkArchiveIndex = {
      type: 'key',
      records: Object.fromEntries(
        [
          record(1, 'KN.DocumentArchive', {
            show: ref(2)
          }),
          record(2, 'KN.ShowArchive', {
            size: { width: 1024, height: 768 },
            slideTree: { slides: [ref(4)] }
          }),
          record(4, 'KN.SlideNodeArchive', {
            slide: ref(5)
          }),
          record(5, 'KN.SlideArchive', {
            templateSlide: ref(6),
            titlePlaceholder: ref(10),
            drawablesZOrder: [ref(20), ref(30), ref(40)]
          }),
          // Master / template slide supplies background fill
          record(6, 'KN.TemplateSlideArchive', {
            style: ref(7)
          }),
          record(7, 'KN.SlideStyleArchive', {
            slideProperties: {
              fill: { color: { r: 0.96, g: 0.97, b: 0.99, a: 1 } }
            }
          }),
          // Title placeholder
          record(10, 'KN.PlaceholderArchive', {
            super: {
              super: {
                super: {
                  geometry: { position: { x: 48, y: 24 }, size: { width: 928, height: 64 } }
                }
              },
              ownedStorage: ref(11)
            }
          }),
          record(11, 'TSWP.StorageArchive', { text: ['Q4 Executive Summary'] }),
          // Embedded video frame with poster image
          {
            ...record(20, 'TSD.MovieArchive', {
              super: {
                super: {
                  geometry: { position: { x: 48, y: 120 }, size: { width: 400, height: 240 } }
                }
              }
            }),
            dataReferences: [101, 102]
          },
          // Native Keynote column chart (TSCH.ChartDrawableArchive -> TSCH.ChartArchive)
          record(
            30,
            'TSCH.ChartDrawableArchive',
            {
              super: {
                geometry: { position: { x: 480, y: 120 }, size: { width: 480, height: 320 } }
              }
            },
            [31]
          ),
          record(31, 'TSCH.ChartArchive', {
            chartType: 0, // 2D column
            seriesDirection: 1, // series by column
            title: 'Regional Revenue',
            legendFrame: { origin: { x: 0, y: 0 }, size: { width: 200, height: 24 } },
            grid: {
              rowName: ['Q1', 'Q2', 'Q3'],
              columnName: ['North', 'South'],
              gridRow: [
                { value: [{ numericValue: 120 }, { numericValue: 95 }] },
                { value: [{ numericValue: 150 }, { numericValue: 110 }] },
                { value: [{ numericValue: 185 }, { numericValue: 140 }] }
              ]
            }
          }),
          // Native Keynote doughnut chart (series by row)
          record(
            40,
            'TSCH.ChartDrawableArchive',
            {
              super: {
                geometry: { position: { x: 48, y: 400 }, size: { width: 380, height: 280 } }
              },
              chart: ref(41)
            }
          ),
          record(41, 'TSCH.ChartArchive', {
            chartType: 20, // 2D doughnut
            seriesDirection: 0, // series by row
            title: 'Market Share',
            grid: {
              rowName: ['Share'],
              columnName: ['Direct', 'Partner', 'Online'],
              gridRow: [{ value: [{ numericValue: 45 }, { numericValue: 35 }, { numericValue: 20 }] }]
            }
          })
        ].map((r) => [String(r.id), r])
      ),
      references: { incoming: {}, outgoing: {} },
      dataEntries: {},
      warnings: []
    };

    const doc = buildParsedDocument({
      archive,
      media: {
        '101': { id: '101', path: 'Data/demo.mp4', contentType: 'video/mp4', role: 'video', data: new Uint8Array([0, 0, 0, 24]) },
        '102': { id: '102', path: 'Data/poster.png', contentType: 'image/png', role: 'image', data: new Uint8Array([137, 80, 78, 71]) }
      }
    });

    expect(doc.kind).toBe('key');
    if (doc.kind !== 'key') throw new Error('Expected Keynote document');
    expect(doc.presentation.slides).toHaveLength(1);

    const slide = doc.presentation.slides[0];
    // Master background inherited
    expect(slide.background).toMatchObject({ type: 'solid' });

    // Embedded video frame preserved with poster
    const mediaItem = slide.items.find((item) => item.kind === 'media');
    expect(mediaItem).toBeDefined();
    if (mediaItem?.kind === 'media') {
      expect(mediaItem.mediaType).toBe('video');
      expect(mediaItem.mediaId).toBe('101');
      expect(mediaItem.posterMediaId).toBe('102');
    }

    // Native TSCH charts parsed into ChartItem
    const charts = slide.items.filter((item) => item.kind === 'chart');
    expect(charts).toHaveLength(2);
    expect(charts[0]).toMatchObject({
      kind: 'chart',
      chartType: 'column',
      grouping: 'clustered',
      title: 'Regional Revenue',
      categories: ['Q1', 'Q2', 'Q3'],
      legendPosition: 'bottom'
    });
    expect(charts[0].kind === 'chart' ? charts[0].series.map((s) => ({ name: s.name, values: s.values })) : []).toEqual([
      { name: 'North', values: [120, 150, 185] },
      { name: 'South', values: [95, 110, 140] }
    ]);

    expect(charts[1]).toMatchObject({
      kind: 'chart',
      chartType: 'doughnut',
      holeSize: 50,
      title: 'Market Share',
      categories: ['Direct', 'Partner', 'Online']
    });

    // End-to-end SVG chart rendering parity through renderSlideToElement
    const rendered = renderSlideToElement(slide, doc.presentation);
    const svgs = rendered.querySelectorAll('svg');
    expect(svgs.length).toBeGreaterThanOrEqual(2);
    expect(rendered.textContent).toContain('Regional Revenue');
    expect(rendered.textContent).toContain('Market Share');
    expect(rendered.textContent).toContain('Q4 Executive Summary');
  });
});
