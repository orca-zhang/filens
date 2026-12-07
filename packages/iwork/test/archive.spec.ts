import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';
import type { IworkArchiveRecord } from '../src/types';
import { indexArchivePackage } from '../src/parser/archive';

function createRecord(id: number, typeName: string, value: unknown): IworkArchiveRecord {
  return {
    id,
    archiveId: 1,
    messageIndex: 0,
    typeId: id,
    typeName,
    value,
    objectReferences: [],
    dataReferences: []
  };
}

describe('archive data entry normalization', () => {
  it('resolves media paths from documentResourceLocator and metadata references', async () => {
    const { __private__ } = await import('../src/parser/archive');
    const records: Record<string, IworkArchiveRecord> = {
      '91': createRecord(91, 'TSP.DatabaseDataArchive', {
        appRelativePath: 'Metadata/DocumentStylesheet.iwa',
        displayName: 'DocumentStylesheet.iwa'
      }),
      '92': createRecord(92, 'TSP.DatabaseDataArchive', {
        appRelativePath: 'Data/texture.webp',
        displayName: 'texture.webp'
      })
    };

    const entries = __private__.normalizeDataEntries(
      {
        datas: [
          {
            identifier: 1,
            preferredFileName: 'fallback-name.png',
            documentResourceLocator: 'Data/image-001.png'
          },
          {
            identifier: 2,
            documentResourceLocator: 'texture-inline.webp'
          },
          {
            identifier: 3
          },
          {
            identifier: 4
          }
        ],
        dataMetadataMap: {
          dataMetadataEntries: [
            {
              dataIdentifier: 3,
              dataMetadata: {
                identifier: 91
              }
            },
            {
              dataIdentifier: 4,
              dataMetadata: {
                identifier: 92
              }
            }
          ]
        }
      },
      records
    );

    expect(entries['1']).toMatchObject({
      path: 'Data/fallback-name.png',
      contentType: 'image/png'
    });
    expect(entries['2']).toMatchObject({
      path: 'Data/texture-inline.webp',
      contentType: 'image/webp'
    });
    expect(entries['3']).toMatchObject({
      path: 'Metadata/DocumentStylesheet.iwa',
      contentType: 'application/octet-stream'
    });
    expect(entries['4']).toMatchObject({
      path: 'Data/texture.webp',
      fileName: 'texture.webp',
      contentType: 'image/webp'
    });
  });
});

async function numbersTileFixture() {
  const sample = await readFile(resolve(dirname(fileURLToPath(import.meta.url)), '../../../apps/demo/public/samples/a.numbers'));
  return unzipSync(sample);
}

function trackNumbersReads(files: Record<string, Uint8Array>) {
  const bytes = new Uint8Array(zipSync({ ...files, 'Unused/tail.bin': new Uint8Array(128 * 1024) }));
  const reads: Array<[number, number]> = [];
  const source = { size: bytes.length, arrayBuffer: async () => bytes.buffer,
    slice: (start: number, end: number) => ({ arrayBuffer: async () => {
      reads.push([start, end]);
      return bytes.slice(start, end).buffer;
    } }) };
  return { source, reads };
}

it('releases expanded Numbers tiles after a build and reuses their input for concurrent and later builds', async () => {
  const { source, reads } = trackNumbersReads(await numbersTileFixture());
  const { archive, withNumbersTiles } = await indexArchivePackage(source, 'numbers', { deferNumbersTiles: true });
  const tileId = 16153;
  const readRows = () => {
    expect(archive.records[tileId]?.typeName).toBe('TST.Tile');
    return (archive.records[tileId].value as { numrows: number }).numrows;
  };
  expect(archive.records[tileId]).toBeUndefined();
  const [a, b] = await Promise.all([withNumbersTiles!([tileId], readRows), withNumbersTiles!([tileId], readRows)]);
  expect(a).toBeGreaterThan(0);
  expect(b).toBe(a);
  expect(archive.records[tileId]).toBeUndefined();
  const completed = reads.length;
  await expect(withNumbersTiles!([tileId], () => { throw new Error('Build failed'); })).rejects.toThrow('Build failed');
  expect(archive.records[tileId]).toBeUndefined();
  expect(await withNumbersTiles!([tileId], readRows)).toBe(a);
  expect(reads).toHaveLength(completed);
});

it('falls back to the complete Numbers index when a tile contains another object', async () => {
  const files = await numbersTileFixture();
  const tile = 'Index/Tables/Tile-16153.iwa';
  const otherTile = 'Index/Tables/Tile-16131.iwa';
  files[tile] = Buffer.concat([files[tile], files[otherTile]]);
  delete files[otherTile];
  const { source } = trackNumbersReads(files);
  const { archive, withNumbersTiles } = await indexArchivePackage(source, 'numbers', { deferNumbersTiles: true });
  expect(archive.records[16153]).toBeUndefined();
  expect(archive.records[16131]).toBeUndefined();
  await withNumbersTiles!([16153], () => {});
  expect(archive.records[16153].typeName).toBe('TST.Tile');
  expect(archive.records[16131].typeName).toBe('TST.Tile');
  expect(archive.records[14205].typeName).toBe('TST.Tile');
});
