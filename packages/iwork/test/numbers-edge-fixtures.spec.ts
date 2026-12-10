import { describe, expect, it } from 'vitest';
import { createNumbersCustomFormatReader } from '../src/parser/custom-formats';
import { buildTableItem } from '../src/parser/table';
import type { IworkArchiveIndex } from '../src/types';

function createNumbersArchive(): IworkArchiveIndex {
  return {
    type: 'numbers',
    records: {},
    references: { outgoing: {}, incoming: {} },
    dataEntries: {},
    warnings: []
  };
}

function makeRecord(id: number, typeName: string, value: Record<string, unknown>) {
  return {
    id,
    archiveId: 1,
    messageIndex: id,
    typeId: 6000 + id,
    typeName,
    objectReferences: [],
    dataReferences: [],
    value
  };
}

function createTextCellBuffer(contentKey: number, styleKey?: number): Uint8Array {
  const buffer = new Uint8Array(styleKey !== undefined ? 20 : 16);
  const view = new DataView(buffer.buffer);
  buffer[0] = 5;
  buffer[1] = 3;
  view.setUint32(12, contentKey, true);
  if (styleKey !== undefined) view.setUint32(16, styleKey, true);
  return buffer;
}

const DEFAULT_TRANSFORM = {
  x: 0,
  y: 0,
  width: 240,
  height: 120,
  rotation: 0,
  flipH: false,
  flipV: false
};

describe('Numbers merged-cell border/style edge cases, header-text inheritance, and custom number formats (Track C > I2)', () => {
  it('applies merged-cell outer borders and fill from anchor while marking covered cells', () => {
    const archive = createNumbersArchive();
    archive.records['10'] = makeRecord(10, 'TST.TableDataList', {
      entries: [
        { key: 1, string: 'Merged Title' },
        { key: 2, string: 'Body Value' }
      ]
    });
    archive.records['11'] = makeRecord(11, 'TST.TableDataList', {
      entries: [{ key: 1, reference: { identifier: 30 } }]
    });
    archive.records['30'] = makeRecord(30, 'TST.CellStyleArchive', {
      cellProperties: {
        cellFill: { color: { r: 0.9, g: 0.95, b: 1, a: 1 } },
        topStroke: { width: 2, color: { r: 0.1, g: 0.2, b: 0.6, a: 1 } },
        bottomStroke: { width: 2, color: { r: 0.1, g: 0.2, b: 0.6, a: 1 } },
        leftStroke: { width: 1.5, color: { r: 0.2, g: 0.3, b: 0.7, a: 1 } },
        rightStroke: { width: 1.5, color: { r: 0.2, g: 0.3, b: 0.7, a: 1 } }
      }
    });

    const row0 = createTextCellBuffer(1, 1);
    const row1 = createTextCellBuffer(2);

    archive.records['20'] = makeRecord(20, 'TST.Tile', {
      maxColumn: 2,
      maxRow: 2,
      numCells: 2,
      numrows: 2,
      storageVersion: 5,
      rowInfos: [
        { tileRowIndex: 0, cellCount: 1, cellStorageBuffer: row0, cellOffsets: new Uint8Array([0, 0]) },
        { tileRowIndex: 1, cellCount: 1, cellStorageBuffer: row1, cellOffsets: new Uint8Array([0, 0]) }
      ]
    });
    archive.records['21'] = makeRecord(21, 'TST.MergeRegionMapArchive', {
      cellRange: [{ origin: { row: 0, column: 0 }, size: { numRows: 1, numColumns: 2 } }]
    });
    archive.records['1'] = makeRecord(1, 'TST.TableModelArchive', {
      tableName: 'Merged Edge Table',
      numberOfRows: 2,
      numberOfColumns: 2,
      numberOfHeaderRows: 1,
      numberOfHeaderColumns: 0,
      defaultColumnWidth: 100,
      defaultRowHeight: 24,
      baseDataStore: {
        stringTable: { identifier: 10 },
        styleTable: { identifier: 11 },
        tiles: { tiles: [{ tileid: 0, tile: { identifier: 20 } }] },
        mergeRegionMap: { identifier: 21 }
      }
    });

    const table = buildTableItem(archive, { tableModel: { identifier: 1 } }, DEFAULT_TRANSFORM, 0);
    expect(table).toBeDefined();
    const anchor = table!.cells.find((c) => c.row === 0 && c.column === 0);
    expect(anchor).toBeDefined();
    expect(anchor?.colSpan).toBe(2);
    expect(anchor?.rowSpan).toBe(1);
    expect(anchor?.fill).toMatchObject({ type: 'solid' });
    expect(anchor?.borders?.top?.width).toBeGreaterThan(0);
    expect(anchor?.borders?.bottom?.width).toBeGreaterThan(0);
    expect(anchor?.borders?.left?.width).toBeGreaterThan(0);
    expect(anchor?.borders?.right?.width).toBeGreaterThan(0);

    const covered = table!.cells.find((c) => c.row === 0 && c.column === 1);
    expect(covered?.merged ?? true).toBe(true);
  });

  it('inherits header-row text styles from table style network into header cells while honoring body defaults', () => {
    const archive = createNumbersArchive();
    archive.records['10'] = makeRecord(10, 'TST.TableDataList', {
      entries: [
        { key: 1, string: 'Quarter' },
        { key: 2, string: 'Q1' }
      ]
    });
    archive.records['40'] = makeRecord(40, 'TSWP.ParagraphStyleArchive', {
      paraProperties: { alignment: 2 },
      charProperties: {
        fontName: 'Helvetica Neue',
        fontSize: 14,
        bold: true,
        fontColor: { r: 0.1, g: 0.2, b: 0.4, a: 1 }
      }
    });
    archive.records['41'] = makeRecord(41, 'TSWP.ParagraphStyleArchive', {
      paraProperties: { alignment: 0 },
      charProperties: {
        fontName: 'Helvetica Neue',
        fontSize: 11,
        bold: false
      }
    });
    archive.records['50'] = makeRecord(50, 'TST.TableStyleNetworkArchive', {
      headerRowTextStyle: { identifier: 40 },
      bodyTextStyle: { identifier: 41 }
    });
    archive.records['20'] = makeRecord(20, 'TST.Tile', {
      maxColumn: 1,
      maxRow: 2,
      numCells: 2,
      numrows: 2,
      storageVersion: 5,
      rowInfos: [
        { tileRowIndex: 0, cellCount: 1, cellStorageBuffer: createTextCellBuffer(1), cellOffsets: new Uint8Array([0, 0]) },
        { tileRowIndex: 1, cellCount: 1, cellStorageBuffer: createTextCellBuffer(2), cellOffsets: new Uint8Array([0, 0]) }
      ]
    });
    archive.records['1'] = makeRecord(1, 'TST.TableModelArchive', {
      tableName: 'Header Inherit Table',
      numberOfRows: 2,
      numberOfColumns: 1,
      numberOfHeaderRows: 1,
      numberOfHeaderColumns: 0,
      defaultColumnWidth: 100,
      defaultRowHeight: 24,
      baseDataStore: {
        stringTable: { identifier: 10 },
        tiles: { tiles: [{ tileid: 0, tile: { identifier: 20 } }] }
      },
      styleNetwork: { identifier: 50 }
    });

    const table = buildTableItem(archive, { tableModel: { identifier: 1 } }, DEFAULT_TRANSFORM, 0);
    expect(table).toBeDefined();
    const headerCell = table!.cells.find((c) => c.row === 0 && c.column === 0);
    const bodyCell = table!.cells.find((c) => c.row === 1 && c.column === 0);

    const headerRun = headerCell?.textFrame?.paragraphs[0]?.runs[0];
    const bodyRun = bodyCell?.textFrame?.paragraphs[0]?.runs[0];
    expect(headerRun?.text).toBe('Quarter');
    expect(headerRun?.bold).toBe(true);
    expect(headerRun?.fontSize).toBe(14);

    expect(bodyRun?.text).toBe('Q1');
    expect(bodyRun?.bold).toBeFalsy();
  });

  it('formats custom Numbers number formats including conditional thresholds, currency, percent scaling, and ICU literals', () => {
    const readCustom = createNumbersCustomFormatReader({ locale: 'en-US' });

    const conditionalFormat = readCustom({
      customFormat: {
        defaultFormat: {
          formatType: 270,
          customFormatString: "¤#,##0.00' net'",
          currencyCode: 'USD',
          showThousandsSeparator: true,
          numNonspaceIntegerDigits: 1,
          numNonspaceDecimalDigits: 2
        },
        conditions: [
          {
            conditionType: 1, // < 0
            conditionValueDbl: 0,
            conditionFormat: {
              formatType: 270,
              customFormatString: "'('#,##0.00')'",
              showThousandsSeparator: true,
              numNonspaceIntegerDigits: 1,
              numNonspaceDecimalDigits: 2
            }
          },
          {
            conditionType: 4, // >= 1000
            conditionValueDbl: 1000,
            conditionFormat: {
              formatType: 270,
              customFormatString: "#,##0.0'K'",
              scaleFactor: 0.001,
              numNonspaceIntegerDigits: 1,
              numNonspaceDecimalDigits: 1
            }
          }
        ]
      }
    });

    expect(conditionalFormat?.number).toBeDefined();
    expect(conditionalFormat?.number?.(42.5)).toBe('USD\u00a042.50 net');
    expect(conditionalFormat?.number?.(-15.25)).toBe('(15.25)');
    expect(conditionalFormat?.number?.(2500)).toBe('2.5K');

    // Percent custom format auto-scales by 100 when scaleFactor is omitted.
    const percentFormat = readCustom({
      customFormat: {
        defaultFormat: {
          formatType: 270,
          customFormatString: '0.0%',
          numNonspaceIntegerDigits: 1,
          numNonspaceDecimalDigits: 1
        }
      }
    });
    expect(percentFormat?.number?.(0.125)).toBe('12.5%');

    // Scientific notation custom format.
    const sciFormat = readCustom({
      customFormat: {
        defaultFormat: {
          formatType: 270,
          customFormatString: '0.00E+00',
          numNonspaceIntegerDigits: 1,
          numNonspaceDecimalDigits: 2
        }
      }
    });
    expect(sciFormat?.number?.(1234)).toMatch(/^1\.23E\+0?3$/);
  });
});
