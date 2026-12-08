import { createIworkArchive } from './iwa-archive.mjs';
export { frameIwa } from './iwa-archive.mjs';

export function createNumbersTextTemplatesArchive({ rowCount = 300, repeated = false } = {}) {
  const ref = identifier => ({ identifier });
  const notes = (kind, row) => Array.from({ length: 8 }, (_, paragraph) =>
    `${kind} ${row + 1} – note ${paragraph + 1}. Confirm the customer request and record the follow-up in the original report.`).join('\n');
  const strings = [], rich = [], records = [], tiles = [];
  const keyCount = repeated ? Math.min(16, rowCount) : Math.max(1, rowCount - 2);
  for (let row = 0; row < keyCount; row++) {
    const key = row + 1, payload = 10_000 + row * 2, storage = payload + 1;
    strings.push({ key, refcount: 1, string: notes('Plain', row) });
    rich.push({ key, refcount: 1, richTextPayload: ref(payload) });
    records.push(
      [payload, 6218, 'TST.RichTextPayloadArchive', { storage: ref(storage), cellid: { packedData: row } }, [storage]],
      [storage, 2001, 'TSWP.StorageArchive', { text: [notes('Rich', row)] }, []]
    );
  }
  for (let first = 0; first < rowCount; first += 256) {
    const id = 100 + tiles.length;
    tiles.push({ tileid: tiles.length, tile: ref(id) });
    const rowInfos = Array.from({ length: Math.min(rowCount - first, 256) }, (_, tileRowIndex) => {
      const row = first + tileRowIndex;
      const key = row < 2 || row === rowCount - 1 ? 1 : (row - 1) % keyCount + 1;
      const cellOffsets = Buffer.alloc(4), cellStorageBuffer = Buffer.alloc(32);
      cellOffsets.writeUInt16LE(16, 2);
      cellStorageBuffer.set([5, 3]);
      cellStorageBuffer.set([5, 9], 16);
      cellStorageBuffer.writeUInt32LE(0x08, 8);
      cellStorageBuffer.writeUInt32LE(0x10, 24);
      cellStorageBuffer.writeUInt32LE(key, 12);
      cellStorageBuffer.writeUInt32LE(key, 28);
      return { tileRowIndex, cellCount: 2, storageVersion: 5, cellOffsets, cellStorageBuffer,
        cellOffsetsPreBnc: Buffer.alloc(0), cellStorageBufferPreBnc: Buffer.alloc(0) };
    });
    records.push([id, 6002, 'TST.Tile', { maxRow: rowInfos.length - 1, maxColumn: 1, numrows: rowInfos.length,
      numCells: rowInfos.length * 2, rowInfos }, []]);
  }
  return createIworkArchive([
    [1, 12002, 'TN.DocumentArchive', { super: {}, stylesheet: ref(0), sidebarOrder: ref(0), theme: ref(0), sheets: [ref(2)] }, [2]],
    [2, 2, 'TN.SheetArchive', { name: 'Notes', drawableInfos: [ref(3)] }, [3]],
    [3, 6000, 'TST.TableInfoArchive', { super: {}, tableModel: ref(4) }, [4]],
    [4, 6001, 'TST.TableModelArchive', { tableName: 'Reading notes', numberOfRows: rowCount, numberOfColumns: 2,
      defaultRowHeight: 80, defaultColumnWidth: 265, baseDataStore: { storageVersionPreBnc: 4,
        stringTable: ref(5), richTextTable: ref(6), tiles: { tileSize: 256, tiles } } }, [5, 6, ...tiles.map(({ tile }) => tile.identifier)]],
    [5, 6005, 'TST.TableDataList', { listType: 1, nextListID: strings.length + 1, entries: strings }, []],
    [6, 6005, 'TST.TableDataList', { listType: 8, nextListID: rich.length + 1, entries: rich },
      rich.map(({ richTextPayload }) => richTextPayload.identifier)],
    ...records
  ]);
}

export function createNumbersRichTextLinksArchive({ frozenMerge = false, capitalization = false } = {}) {
  const ref = identifier => ({ identifier });
  const columns = 128, rows = 100_000;
  const lastTile = Math.floor((rows - 1) / 256), lastTileRow = (rows - 1) % 256;
  const tile = (id, tileRowIndex, column, key) => {
    const cellOffsets = Buffer.alloc(columns * 2, 255), cellStorageBuffer = Buffer.alloc(16);
    cellOffsets.writeUInt16LE(0, column * 2);
    cellStorageBuffer[0] = 5;
    cellStorageBuffer[1] = 9;
    cellStorageBuffer.writeUInt32LE(16, 8);
    cellStorageBuffer.writeUInt32LE(key, 12);
    return [id, 6002, 'TST.Tile', { maxRow: tileRowIndex, maxColumn: columns - 1, numrows: tileRowIndex + 1, numCells: 1,
      rowInfos: [{ tileRowIndex, cellCount: 1, cellOffsets, cellStorageBuffer,
        cellOffsetsPreBnc: Buffer.alloc(0), cellStorageBufferPreBnc: Buffer.alloc(0) }] }, []];
  };
  const link = (characterIndex, id) => ({ characterIndex, ...(id ? { object: ref(id) } : {}) });
  const mergeRows = 4096;
  const stroke = (r, g, b, width) => ({ color: { model: 1, r: r / 255, g: g / 255, b: b / 255, a: 1 }, width });
  const strokeRun = (origin, length, line) => ({ origin, length, order: 1, stroke: line });
  return createIworkArchive([
    [1, 12002, 'TN.DocumentArchive', { super: {}, stylesheet: ref(0), sidebarOrder: ref(0), theme: ref(0), sheets: [ref(2)] }, [2]],
    [2, 2, 'TN.SheetArchive', { name: 'Links', drawableInfos: [ref(3)] }, [3]],
    [3, 6000, 'TST.TableInfoArchive', { super: {}, tableModel: ref(4) }, [4]],
    [4, 6001, 'TST.TableModelArchive', { tableName: 'Rich text links', numberOfRows: rows, numberOfColumns: columns,
      defaultRowHeight: 26, defaultColumnWidth: 160,
      ...(frozenMerge ? { numberOfHeaderRows: 2, numberOfHeaderColumns: 2, headerRowsFrozen: true, headerColumnsFrozen: true,
        strokeSidecar: ref(20) } : {}),
      baseDataStore: { richTextTable: ref(7), tiles: { tileSize: 256, tiles: [{ tileid: 0, tile: ref(5) }, { tileid: lastTile, tile: ref(6) }] },
        ...(frozenMerge ? { mergeRegionMap: ref(17), rowHeaders: { bucketHashFunction: 1, buckets: [ref(18)] },
          columnHeaders: ref(19) } : {}) } }, [5, 6, 7, ...(frozenMerge ? [17, 18, 19, 20] : [])]],
    tile(5, 0, 0, 1), tile(6, lastTileRow, columns - 1, 2),
    [7, 6005, 'TST.TableDataList', { listType: 8, nextListID: 3, entries: [1, 2].map((key, index) =>
      ({ key, refcount: 1, richTextPayload: ref(8 + index) })) }, [8, 9]],
    [8, 6218, 'TST.RichTextPayloadArchive', { storage: ref(10), cellid: { packedData: 0 } }, [10]],
    [9, 6218, 'TST.RichTextPayloadArchive', { storage: ref(11), cellid: { packedData: 0,
      expandedCoord: { row: rows - 1, column: columns - 1 } } }, [11]],
    [10, 2001, 'TSWP.StorageArchive', { text: ['Email or call. Blocked'], tableSmartfield: { entries: [
      link(0, 12), link(5), link(9, 13), link(13), link(15, 14)
    ] } }, [12, 13, 14]],
    [11, 2001, 'TSWP.StorageArchive', { text: ['🙂 Summary\r\nOpen report today'], tableSmartfield: { entries: [link(12, 15), link(23)] },
      tableParaStyle: { entries: [link(0, 24)] }, tableCharStyle: { entries: [link(12, 16), link(23, 25)] } }, [15, 16, 24, 25]],
    [12, 2032, 'TSWP.HyperlinkFieldArchive', { urlRef: 'mailto:help@example.invalid' }, []],
    [13, 2032, 'TSWP.HyperlinkFieldArchive', { urlRef: 'tel:+15550100' }, []],
    [14, 2032, 'TSWP.HyperlinkFieldArchive', { urlRef: 'javascript:0' }, []],
    [15, 2032, 'TSWP.HyperlinkFieldArchive', { urlRef: 'https://links.example.invalid/report?q=1#summary' }, []],
    [16, 2021, 'TSWP.CharacterStyleArchive', { super: {}, charProperties: {
      bold: true, backgroundColor: { model: 1, r: 0, g: 0.5, b: 1, a: 0.5, rgbspace: 2 },
      ...(capitalization ? { capitalization: 2 } : {}) } }, []],
    [23, 2022, 'TSWP.ParagraphStyleArchive', { super: {}, charProperties: { backgroundColorNull: true } }, []],
    [24, 2022, 'TSWP.ParagraphStyleArchive', { super: { parent: ref(23) },
      charProperties: { backgroundColor: { model: 3, w: 0.75, a: 1 }, ...(capitalization ? { capitalization: 1 } : {}) } }, [23]],
    [25, 2021, 'TSWP.CharacterStyleArchive', { super: { parent: ref(16) },
      charProperties: { bold: false, backgroundColorNull: true, ...(capitalization ? { capitalization: 0 } : {}) } }, [16]],
    ...(frozenMerge ? [
      [17, 6107, 'TST.MergeRegionMapArchive', { cellRange: [{ origin: { packedData: 0 },
        size: { packedData: 0, numRows: mergeRows, numColumns: columns } }] }, []],
      [18, 6006, 'TST.HeaderStorageBucket', { bucketHashFunction: 1,
        headers: [{ index: 0, size: 26, hidingState: 1, numberOfCells: 1 }] }, []],
      [19, 6006, 'TST.HeaderStorageBucket', { bucketHashFunction: 1,
        headers: [{ index: 0, size: 160, hidingState: 1, numberOfCells: 1 }] }, []],
      [20, 6305, 'TST.StrokeSidecarArchive', { rowCount: rows, columnCount: columns,
        topRowStrokeLayers: [ref(21)], rightColumnStrokeLayers: [ref(22)] }, [21, 22]],
      [21, 6306, 'TST.StrokeLayerArchive', { rowColumnIndex: 0, strokeRuns: [
        strokeRun(0, 1, stroke(170, 17, 34, 5)), strokeRun(1, 1, stroke(34, 85, 170, 3)),
        strokeRun(2, columns - 2, stroke(34, 136, 85, 2))
      ] }, []],
      [22, 6306, 'TST.StrokeLayerArchive', { rowColumnIndex: columns - 1, strokeRuns: [
        strokeRun(0, mergeRows, stroke(85, 34, 153, 3))
      ] }, []]
    ] : [])
  ]);
}

export function createNumbersTableTitlesArchive() {
  const ref = identifier => ({ identifier });
  const color = { model: 1, r: 0.2, g: 0.4, b: 0.6, a: 1 };
  const table = (drawable, name, enabled, numberOfRows = 2, hideColumn = false) => [
    [drawable, 6000, 'TST.TableInfoArchive', { super: drawable === 20 ? {} : { caption: ref(34), captionHidden: !enabled },
      tableModel: ref(drawable + 1) }, drawable === 20 ? [drawable + 1] : [drawable + 1, 34]],
    [drawable + 1, 6001, 'TST.TableModelArchive', { tableName: name, tableNameEnabled: enabled, tableNameHeight: 38,
      tableNameBorderEnabled: true, tableNameStyle: ref(31), tableNameShapeStyle: ref(32),
      numberOfRows, numberOfColumns: 4, defaultColumnWidth: 90, defaultRowHeight: 24,
      ...(hideColumn ? { baseDataStore: { columnHeaders: ref(33) } } : {}) }, hideColumn ? [31,32,33] : [31,32]]
  ];
  return createIworkArchive([
    [1, 12002, 'TN.DocumentArchive', { super: {}, stylesheet: ref(0), sidebarOrder: ref(0), theme: ref(0), sheets: [ref(2),ref(3)] }, [2,3]],
    [2, 2, 'TN.SheetArchive', { name: 'Overview', drawableInfos: [ref(10),ref(12)] }, [10,12]],
    [3, 2, 'TN.SheetArchive', { name: 'Inventory', drawableInfos: [ref(20)] }, [20]],
    ...table(10, 'Quarterly plan', true, 1000, true),
    ...table(12, 'Hidden heading', false),
    ...table(20, 'Warehouse stock', true),
    [30, 2022, 'TSWP.ParagraphStyleArchive', { super: {}, charProperties: { fontName: 'Georgia', fontSize: 18, fontColor: color } }, []],
    [31, 2022, 'TSWP.ParagraphStyleArchive', { super: { parent: ref(30) }, charProperties: { italic: true },
      paraProperties: { alignment: 2 } }, [30]],
    [32, 2025, 'TSWP.ShapeStyleArchive', { super: { super: {}, shapeProperties: { stroke: { width: 2, color } } },
      shapeProperties: { verticalAlignment: 1, padding: { top: 3, right: 7, bottom: 5, left: 9 } } }, []],
    [33, 6006, 'TST.HeaderStorageBucket', { bucketHashFunction: 0,
      headers: [{ index: 1, size: 90, hidingState: 1, numberOfCells: 1 }] }, []],
    [34, 633, 'TSA.CaptionInfoArchive', { super: { super: { super: {}, style: ref(35) }, ownedStorage: ref(36) },
      placement: ref(39), childInfoKind: 1 }, [35, 36, 39]],
    [35, 2025, 'TSWP.ShapeStyleArchive', { super: { super: {} },
      shapeProperties: { paragraphStyle: ref(37), padding: { top: 2, right: 6, bottom: 4, left: 8 } } }, [37]],
    [36, 2001, 'TSWP.StorageArchive', { text: ['Verified totals\nPublished in December'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: ref(38) }, { characterIndex: 8 }] } }, [38]],
    [37, 2022, 'TSWP.ParagraphStyleArchive', { super: {}, paraProperties: { alignment: 2 },
      charProperties: { fontName: 'Verdana', fontSize: 14, fontColor: color } }, []],
    [38, 2021, 'TSWP.CharacterStyleArchive', { super: {}, charProperties: { bold: true } }, []],
    [39, 634, 'TSA.CaptionPlacementArchive', { captionAnchorLocation: 1, drawableAnchorLocation: 7 }, []]
  ]);
}

/** A serialized ZIP/IWA fixture exercises the real decoder, semantic builder and worker. */
export async function createLargeMergedNumbersArchive({ rowCount = 100_000, columnCount = 1024, emptyAnchor = false,
  hiddenTracks = false, styledBlanks = false, customStrokes = false, frozenHeaders = false } = {}) {
  const reference = identifier => ({ identifier });
  const text = (key, legacy = false, style) => {
    const bytes = new Uint8Array(legacy || style ? 20 : 16), view = new DataView(bytes.buffer);
    bytes[0] = legacy ? 4 : 5; bytes[1] = 3;
    if (legacy) view.setUint16(4, 3, true);
    view.setUint32(legacy ? 16 : 12, key, true);
    if (style && !legacy) view.setUint32(16, style, true);
    return bytes;
  };
  const row = (index, column, key, legacy = false, style) => {
    const offsets = new Uint8Array(columnCount * 2); offsets.fill(255);
    new DataView(offsets.buffer).setUint16(column * 2, 0, true);
    return { tileRowIndex: index % 256, cellCount: 1,
      cellOffsetsPreBnc: legacy ? offsets : new Uint8Array(), cellStorageBufferPreBnc: legacy ? text(key, true) : new Uint8Array(),
      ...(!legacy ? { cellOffsets: offsets, cellStorageBuffer: text(key, false, style) } : {}) };
  };
  const positions = [0, Math.floor(rowCount / 2), rowCount - 1];
  const tileIds = [5, 8, 9];
  const records = [
    [1, 12002, 'TN.DocumentArchive', { super: {}, stylesheet: reference(0), sidebarOrder: reference(0), theme: reference(0), sheets: [reference(2)] }, [2]],
    [2, 2, 'TN.SheetArchive', { name: 'Large merged archive', drawableInfos: [reference(3)] }, [3]],
    [3, 6000, 'TST.TableInfoArchive', { super: { geometry: { position: { x: 0, y: 0 }, size: { width: 800, height: 600 } } }, tableModel: reference(4) }, [4]],
    [4, 6001, 'TST.TableModelArchive', { tableName: 'Sparse merged table', numberOfRows: rowCount, numberOfColumns: columnCount,
      defaultRowHeight: 26, defaultColumnWidth: 96,
      ...(customStrokes ? { strokeSidecar: reference(20), mergeOwner: { ownerId: {}, formulaStore: { nextFormulaIndex: 1, formulas: [
        { formulaIndex: 0, formula: { ASTNodeArray: { ASTNode: [
          { ASTNodeType: 67, ASTColonTract: { absoluteRow: [{ rangeBegin: 0, rangeEnd: rowCount - 2 }],
            absoluteColumn: [{ rangeBegin: 0, rangeEnd: columnCount - 1 }] } },
          { ASTNodeType: 16, ASTFunctionNodeIndex: 168, ASTFunctionNodeNumArgs: 1 }
        ] } } }
      ] } } } : {}),
      ...(styledBlanks ? { numberOfHeaderRows: 1, numberOfHeaderColumns: 1, numberOfFooterRows: 1,
        tableStyle: reference(12), headerRowStyle: reference(13), headerColumnStyle: reference(14), footerRowStyle: reference(15) } : {}),
      ...(frozenHeaders ? { numberOfHeaderRows: 1, numberOfHeaderColumns: 1, headerRowsFrozen: true, headerColumnsFrozen: true } : {}),
      baseDataStore: { tiles: { tileSize: 256, tiles: positions.map((index, i) => ({ tileid: Math.floor(index / 256), tile: reference(tileIds[i]) })) },
        stringTable: reference(6), ...(customStrokes ? {} : { mergeRegionMap: reference(7) }), ...(hiddenTracks || styledBlanks ? {
          rowHeaders: { bucketHashFunction: 0, buckets: [reference(10)] }, columnHeaders: reference(11)
        } : {}), ...(styledBlanks ? { styleTable: reference(19) } : {}) } },
    [...tileIds, 6, customStrokes ? 20 : 7, ...(hiddenTracks || styledBlanks ? [10, 11] : []),
      ...(styledBlanks ? [12, 13, 14, 15, 19] : [])]],
    [6, 6005, 'TST.TableDataList', { listType: 1, nextListID: 4, entries: ['Large merge origin', 'Stored covered value', 'Last sparse cell']
      .map((string, i) => ({ key: i + 1, refcount: 1, string })) }, []],
    [7, 6107, 'TST.MergeRegionMapArchive', { cellRange: [{ origin: { packedData: 0 },
      size: { packedData: 0, numRows: styledBlanks ? 2 : rowCount - 1, numColumns: styledBlanks ? 2 : columnCount } }] }, []],
    ...positions.map((index, i) => [tileIds[i], 6002, 'TST.Tile', { maxRow: index % 256, maxColumn: columnCount - 1,
      numCells: emptyAnchor && i === 0 ? 0 : 1, numrows: index % 256 + 1,
      rowInfos: emptyAnchor && i === 0 ? [] : [row(index, i === 0 ? 0 : i === 1 ? Math.floor(columnCount / 2) : columnCount - 1,
        i + 1, i === 2 && !styledBlanks, i === 2 && styledBlanks ? 8 : undefined)] }, []])
  ];
  if (hiddenTracks || styledBlanks) {
    for (const [id, size, style, index] of [[10, 26, 16, 4], [11, 96, 17, 4]]) {
      const headers = hiddenTracks ? [{ index: 0, size, hidingState: 1, numberOfCells: 2 }] : [];
      if (styledBlanks) headers.push({ index, size, hidingState: 0, numberOfCells: 1, cellStyle: reference(style) });
      records.push([id, 6006, 'TST.HeaderStorageBucket', { bucketHashFunction: 0,
        headers }, styledBlanks ? [style] : []]);
    }
  }
  if (styledBlanks) {
    const color = (r, g, b) => ({ model: 1, r: r / 255, g: g / 255, b: b / 255, a: 1 });
    records.push([12, 6003, 'TST.TableStyleArchive', { tableProperties: {
      bandedRows: true, bandedFill: { color: color(204, 221, 255) }, vStrokesVisible: false,
      tableBodyHorizontalStroke: { color: color(51, 68, 85), width: 2 },
      headerRowSeparatorStroke: { color: color(51, 102, 153), width: 3 },
      footerRowSeparatorStroke: { color: color(0, 102, 51), width: 4 }
    } }, []]);
    const fills = [[153, 204, 255], [255, 204, 102], [204, 255, 204], [255, 204, 221], [204, 238, 204], [255, 230, 102]];
    fills.forEach((fill, i) => records.push([13 + i, 6004, 'TST.CellStyleArchive', { super: {},
      cellProperties: { cellFill: { color: color(...fill) }, ...(i === 4 ? {
        rightStroke: { color: color(153, 51, 102), width: 1 }
      } : {}) } }, []]));
    records.push([19, 6005, 'TST.TableDataList', { listType: 3, nextListID: 9,
      entries: [{ key: 8, refcount: 1, reference: reference(18) }] }, [18]]);
  }
  if (customStrokes) {
    const solid = (r, g, b, width) => ({ color: { model: 1, r: r / 255, g: g / 255, b: b / 255, a: 1 }, width });
    const layer = (id, rowColumnIndex, runs) => [id, 6306, 'TST.StrokeLayerArchive', { rowColumnIndex,
      strokeRuns: runs.map(([origin, length, order, stroke]) => ({ origin, length, order, stroke })) }, []];
    records.push([20, 6305, 'TST.StrokeSidecarArchive', { rowCount, columnCount,
      topRowStrokeLayers: [reference(21), reference(25)], rightColumnStrokeLayers: [reference(22)],
      bottomRowStrokeLayers: [reference(23)], leftColumnStrokeLayers: [reference(24)] }, [21, 22, 23, 24, 25]],
    layer(21, 0, [[0, columnCount, 1, solid(17, 34, 153, 3)], [1, 3, 2, solid(0, 136, 68, 4)],
      [5, 1, 3, { pattern: { type: 2 } }], [6, 1, 3, { color: { model: 1, r: 1, a: 0 }, width: 3 }],
      [columnCount + 1, 1000, 50, solid(0, 0, 0, 20)]]),
    layer(22, columnCount - 1, [[0, rowCount - 1, 1, solid(153, 85, 17, 3)]]),
    layer(23, rowCount - 2, [[0, columnCount, 1, solid(170, 34, 51, 4)]]),
    layer(24, 0, [[0, rowCount - 1, 1, solid(68, 85, 102, 3)]]),
    layer(25, rowCount - 1, [[columnCount - 1, 1, 4, solid(85, 34, 153, 5)]]));
  }
  return createIworkArchive(records);
}

export async function createWideSparseNumbersArchive({ rowCount = 4096, columnCount = 2048, frozenHeaders = false, overview = false } = {}) {
  const ref = identifier => ({ identifier });
  const v5 = key => {
    const bytes = Buffer.alloc(16);
    bytes[0] = 5; bytes[1] = 3;
    bytes.writeUInt32LE(8, 8);
    bytes.writeUInt32LE(key, 12);
    return bytes;
  };
  const legacy = Buffer.alloc(20), empty = new Uint8Array();
  legacy[0] = 4; legacy[1] = 3;
  legacy.writeUInt16LE(3, 4);
  legacy.writeUInt32LE(3, 16);
  const modernOffsets = Buffer.alloc(columnCount * 2, 255), legacyOffsets = Buffer.from(modernOffsets);
  modernOffsets.writeUInt16LE(0, 0);
  modernOffsets.writeUInt16LE(4, (columnCount - 1) * 2);
  legacyOffsets.writeUInt16LE(0, (columnCount - 1) * 2);
  const modern = Buffer.concat([v5(1), v5(2)]);
  const tiles = Array.from({ length: Math.ceil(rowCount / 256) }, (_, index) => ({ tileid: index, tile: ref(6 + index) }));
  const sheetIds = overview ? [tiles.length + 6, 2] : [2];
  return createIworkArchive([
    [1, 12002, 'TN.DocumentArchive', { super: {}, stylesheet: ref(0), sidebarOrder: ref(0), theme: ref(0), sheets: sheetIds.map(ref) }, sheetIds],
    [2, 2, 'TN.SheetArchive', { name: 'Wide sparse rows', drawableInfos: [ref(3)] }, [3]],
    [3, 6000, 'TST.TableInfoArchive', { super: { geometry: { position: { x: 0, y: 0 }, size: { width: 800, height: 600 } } }, tableModel: ref(4) }, [4]],
    [4, 6001, 'TST.TableModelArchive', { numberOfRows: rowCount, numberOfColumns: columnCount, numberOfHeaderRows: 1,
      ...(frozenHeaders ? { numberOfHeaderColumns: 1, headerRowsFrozen: true, headerColumnsFrozen: true } : {}),
      defaultRowHeight: 26, defaultColumnWidth: 96, baseDataStore: { tiles: { tileSize: 256, tiles }, stringTable: ref(5) } },
    [5, ...tiles.map(tile => tile.tile.identifier)]],
    [5, 6005, 'TST.TableDataList', { listType: 1, nextListID: 4, entries: ['Row start', 'Modern edge', 'Legacy edge']
      .map((string, i) => ({ key: i + 1, refcount: 1, string })) }, []],
    ...tiles.map(({ tileid, tile }) => {
      const numrows = Math.min(256, rowCount - tileid * 256);
      const rowInfos = Array.from({ length: numrows }, (_, tileRowIndex) => tileRowIndex % 2 === 0
        ? { tileRowIndex, cellCount: 2, hasWideOffsets: true, storageVersion: 5, cellStorageBuffer: modern, cellOffsets: modernOffsets,
          cellOffsetsPreBnc: empty, cellStorageBufferPreBnc: empty }
        : { tileRowIndex, cellCount: 1, cellOffsetsPreBnc: legacyOffsets, cellStorageBufferPreBnc: legacy });
      return [tile.identifier, 6002, 'TST.Tile', { maxRow: numrows - 1, maxColumn: columnCount - 1,
        numCells: numrows + Math.ceil(numrows / 2), numrows, rowInfos }, []];
    }),
    ...(overview ? [
      [sheetIds[0], 2, 'TN.SheetArchive', { name: 'Overview', drawableInfos: [ref(sheetIds[0] + 1)] }, [sheetIds[0] + 1]],
      [sheetIds[0] + 1, 6000, 'TST.TableInfoArchive', { super: { geometry: { size: { width: 400, height: 90 } } },
        tableModel: ref(sheetIds[0] + 2) }, [sheetIds[0] + 2]],
      [sheetIds[0] + 2, 6001, 'TST.TableModelArchive', { tableName: 'Overview table', numberOfRows: 2, numberOfColumns: 3,
        defaultRowHeight: 26, defaultColumnWidth: 96, baseDataStore: {} }, []]
    ] : [])
  ]);
}

export async function createNumbersTrackHeadersArchive({ rightIndent = false, fittingColumns, rowCount = 4096, capitalization = false } = {}) {
  const ref = identifier => ({ identifier });
  const columnCount = 128, lastTile = Math.floor((rowCount - 1) / 256), lastTileRows = (rowCount - 1) % 256 + 1;
  const fit = [78, 34.75, 18.25, 60, undefined];
  const layoutEngine = fittingColumns === undefined ? undefined : { widthHeightCache: {
    columnsCount: fittingColumns,
    rowsFittingEntries: Array.from({ length: rowCount }, (_, row) => ({ fittingIndex: 1,
      fittingSize: row < fit.length ? fit[row] : row === rowCount - 1 ? 120 : row === rowCount - 2 ? 73.5 : 18.25 }))
  } };
  const text = [rightIndent ? 'ABCD EFGH' : 'Row wins', 'Row only', 'Cell wins', 'Column only', 'Default', 'After hidden', 'Last cell'];
  const tileRow = (tileRowIndex, cells) => {
    const cellOffsets = Buffer.alloc(columnCount * 2, 255);
    let offset = 0;
    const records = cells.map(([column, key, localStyle]) => {
      const bytes = Buffer.alloc(localStyle ? 24 : 16);
      bytes[0] = 5; bytes[1] = 3;
      bytes.writeUInt32LE(localStyle ? 0x68 : 0x08, 8);
      bytes.writeUInt32LE(key, 12);
      if (localStyle) {
        bytes.writeUInt32LE(1, 16);
        bytes.writeUInt32LE(2, 20);
      }
      cellOffsets.writeUInt16LE(offset, column * 2);
      offset += bytes.length;
      return bytes;
    });
    return { tileRowIndex, cellCount: cells.length, storageVersion: 5, cellOffsets, cellStorageBuffer: Buffer.concat(records),
      cellOffsetsPreBnc: Buffer.alloc(0), cellStorageBufferPreBnc: Buffer.alloc(0) };
  };
  const track = (index, size, numberOfCells, hidingState, cellStyle, textStyle) => ({
    index, size, numberOfCells, hidingState, ...(cellStyle ? { cellStyle: ref(cellStyle), textStyle: ref(textStyle) } : {})
  });
  const tile = (id, numrows, numCells, rowInfos) =>
    [id, 6002, 'TST.Tile', { maxRow: numrows - 1, maxColumn: columnCount - 1, numrows, numCells, rowInfos }, []];
  const fill = (id, r, g, b) => [id, 6004, 'TST.CellStyleArchive', { super: {}, cellProperties: {
    cellFill: { color: { model: 1, r: r / 255, g: g / 255, b: b / 255, a: 1 } }
  } }, []];
  const caseStyles = { 12: 1, 14: 2, 16: 0, 17: 3 };
  const font = (id, fontSize, indent = 0, alignment = 0) => {
    const parent = capitalization && id === 16 ? ref(12) : undefined;
    return [id, 2022, 'TSWP.ParagraphStyleArchive', { super: { parent },
      charProperties: { fontSize, ...(rightIndent && id === 12 ? { fontName: 'Courier' } : {}),
        ...(capitalization ? { capitalization: caseStyles[id] } : {}) },
      ...(rightIndent ? { paraProperties: { rightIndent: indent, alignment } } : {}) }, parent ? [12] : []];
  };
  return createIworkArchive([
    [1, 12002, 'TN.DocumentArchive', { super: {}, stylesheet: ref(0), sidebarOrder: ref(0), theme: ref(0), sheets: [ref(2)] }, [2]],
    [2, 2, 'TN.SheetArchive', { name: 'Indexed tracks', drawableInfos: [ref(3)] }, [3]],
    [3, 6000, 'TST.TableInfoArchive', { super: { geometry: { position: { x: 0, y: 0 }, size: { width: 800, height: 600 } } },
      tableModel: ref(4), layoutEngine }, [4]],
    [4, 6001, 'TST.TableModelArchive', { numberOfRows: rowCount, numberOfColumns: columnCount, defaultRowHeight: 26, defaultColumnWidth: 96,
      ...(capitalization ? { bodyTextStyle: ref(17) } : {}),
      baseDataStore: { storageVersionPreBnc: 4, rowHeaders: { bucketHashFunction: 1, buckets: [ref(7)] }, columnHeaders: ref(8),
        tiles: { tileSize: 256, tiles: [{ tileid: 0, tile: ref(5) }, { tileid: lastTile, tile: ref(6) }] }, stringTable: ref(9), styleTable: ref(10) } },
      [5, 6, 7, 8, 9, 10, ...(capitalization ? [17] : [])]],
    tile(5, 5, 6, [tileRow(0, [[0, 1], [1, 2], [2, 3, true]]), tileRow(1, [[0, 4], [1, 5]]), tileRow(4, [[4, 6]])]),
    tile(6, lastTileRows, 1, [tileRow(lastTileRows - 1, [[columnCount - 1, 7, rightIndent]])]),
    [7, 6006, 'TST.HeaderStorageBucket', { bucketHashFunction: 1,
      headers: [track(0, 46, 3, 0, 11, 12), track(3, 24, 3, 1), track(rowCount - 1, 51, 1, 0)] }, [11, 12]],
    [8, 6006, 'TST.HeaderStorageBucket', { bucketHashFunction: 1,
      headers: [track(0, 124, 2, 0, 13, 14), track(3, 79, 3, 1), track(columnCount - 1, 144, 1, 0)] }, [13, 14]],
    [9, 6005, 'TST.TableDataList', { listType: 1, nextListID: text.length + 1,
      entries: text.map((string, index) => ({ key: index + 1, refcount: 1, string })) }, []],
    [10, 6005, 'TST.TableDataList', { listType: 3, nextListID: 3,
      entries: [15, 16].map((id, index) => ({ key: index + 1, refcount: 1, reference: ref(id) })) }, [15, 16]],
    fill(11, 153, 204, 255), font(12, 17, 44), fill(13, 204, 238, 204), font(14, 13), fill(15, 255, 230, 102), font(16, 21, 24, 1),
    ...(capitalization ? [font(17, 12)] : [])
  ]);
}

export async function createNumbersCategoriesArchive({
  enabled = true, collapse, columnCount = 3, banded = false, clearGutterFill = false, omittedRows = 0, verticalMerge = false
} = {}) {
  const ref = identifier => ({ identifier });
  const uid = lower => ({ lower, upper: 1 });
  const color = (r, g, b) => ({ model: 1, r: r / 255, g: g / 255, b: b / 255, a: 1 });
  const row = (tileRowIndex, key, cellCount) => {
    const cellStorageBuffer = Buffer.alloc(16 * cellCount);
    const cellOffsets = Buffer.alloc(columnCount * 2, 255);
    for (let column = 0; column < cellCount; column++) {
      const offset = column * 16;
      cellOffsets.writeUInt16LE(offset, column * 2);
      cellStorageBuffer[offset] = 5;
      cellStorageBuffer[offset + 1] = 3;
      cellStorageBuffer.writeUInt32LE(8, offset + 8);
      cellStorageBuffer.writeUInt32LE(key, offset + 12);
    }
    return { tileRowIndex, cellCount, storageVersion: 5, cellStorageBuffer,
      cellOffsets, cellOffsetsPreBnc: Buffer.alloc(0), cellStorageBufferPreBnc: Buffer.alloc(0) };
  };
  const rowCount = 5 + omittedRows;
  const tileIds = Array.from({ length: Math.ceil(rowCount / 256) }, (_, index) => index === 0 ? 5 : 1000 + index);
  const extraUids = Array.from({ length: omittedRows }, (_, index) => uid(1_000_000 + index));
  const extraIndexes = extraUids.map((_, index) => index + 8);
  const columnUidForIndex = Array.from({ length: columnCount + 1 }, (_, column) => column);
  const view = rowUidForIndex => ({ sortedRowUids: [...[10, 11, 12, 13, 14, 20, 21, 22].map(uid), ...extraUids], rowUidForIndex,
    sortedColumnUids: columnUidForIndex.map(column => uid(50 + column)), columnUidForIndex });
  const state = (id, collapsedGroups) => ({ hiddenStatesUid: uid(id),
    rowHiddenStateExtent: { hiddenStateExtentUid: uid(id), rowOrColumnDirection: 1, collapsedGroupUids: collapsedGroups.map(uid) },
    columnHiddenStateExtent: { hiddenStateExtentUid: uid(id + 10), rowOrColumnDirection: 0 } });
  const heights = collapse === 'clipped' ? [26, 35, 37, 31, 34] : [26, 35, 42, 36, 29, 37, 31, 34];
  return createIworkArchive([
    [1, 12002, 'TN.DocumentArchive', { super: {}, stylesheet: ref(0), sidebarOrder: ref(0), theme: ref(0), sheets: [ref(2)] }, [2]],
    [2, 2, 'TN.SheetArchive', { name: 'Saved categories', drawableInfos: [ref(3)] }, [3]],
    [3, 6000, 'TST.TableInfoArchive', { super: { geometry: { size: { width: 400, height: 250 } } }, tableModel: ref(4),
      groupByUuid: uid(30), hiddenStatesUuid: uid(41), viewColumnRowUids: ref(9), categoryOrder: ref(10), summaryModel: ref(19),
      layoutEngine: { widthHeightCache: { rowsFittingEntries: heights.map(fittingSize => ({ fittingSize })) } } }, [4, 9, 10, 19]],
    [4, 6001, 'TST.TableModelArchive', { numberOfRows: rowCount, numberOfColumns: columnCount, defaultRowHeight: 26, defaultColumnWidth: 96,
      numberOfHeaderRows: 1, numberOfFooterRows: 1,
      hiddenStatesOwner: { ownerUid: uid(40), hiddenStates: [state(40, [22]), state(41, collapse === 'trailing' ? [22] : collapse ? [20] : [])] },
      categoryOwner: ref(7), categoryLevel_1Style: ref(14), categoryLevel_2Style: ref(14), headerColumnStyle: ref(21),
      ...(clearGutterFill ? { headerRowStyle: ref(18) } : {}), tableStyle: ref(22), strokeSidecar: ref(15),
      baseDataStore: { tiles: { tileSize: 256, tiles: tileIds.map((id, tileid) => ({ tileid, tile: ref(id) })) }, stringTable: ref(6),
        rowHeaders: { bucketHashFunction: 0, buckets: [ref(13)] }, mergeRegionMap: ref(17) } },
    [...tileIds, 6, 7, 13, 14, 15, 17, 21, 22, ...(clearGutterFill ? [18] : [])]],
    ...tileIds.map((id, tileIndex) => {
      const start = tileIndex * 256;
      const rowInfos = Array.from({ length: Math.min(256, rowCount - start) }, (_, local) => {
        const index = start + local;
        const hidden = index >= 4 && index < rowCount - 1;
        return row(local, index === rowCount - 1 ? 5 : Math.min(index + 1, 4), hidden ? Math.min(columnCount, 3) : 1);
      });
      return [id, 6002, 'TST.Tile', { maxRow: rowInfos.length - 1, maxColumn: columnCount - 1, numrows: rowInfos.length,
        numCells: rowInfos.reduce((sum, info) => sum + info.cellCount, 0), rowInfos }, []];
    }),
    [6, 6005, 'TST.TableDataList', { listType: 1, nextListID: 6, entries: ['Name', 'Last in view', 'First in view', 'Hidden in view', 'Footer']
      .map((string, index) => ({ key: index + 1, refcount: 1, string })) }, []],
    [7, 6372, 'TST.CategoryOwnerRefArchive', { groupBy: [ref(8)] }, [8]],
    [8, 6373, 'TST.GroupByArchive', { groupByUid: uid(30), isEnabled: enabled,
      rowUidLookup: { uuids: [...[10, 11, 12, 13].map(uid), ...extraUids, uid(14)] },
      groupNodeRoot: { groupUid: uid(30), child: [
        { groupUid: uid(20), childRef: [ref(12)], groupCellValue: { cellValueType: 2, booleanValue: { value: false } } },
        { groupUid: uid(22), groupCellValue: { cellValueType: 5, stringValue: { value: 'Other' } } }
      ] } }, [12]],
    [9, 6267, 'TST.ColumnRowUIDMapArchive', view(collapse === 'clipped' ? [0, 5, 7, 1, 4]
      : banded ? [0, 5, 6, 2, 7, 3, ...extraIndexes, 1, 4] : [0, 5, 6, 2, 3, ...extraIndexes, 7, 1, 4]), []],
    [10, 6318, 'TST.CategoryOrderArchive', { tableInfo: ref(3), uidMap: ref(11) }, [3, 11]],
    [11, 6267, 'TST.ColumnRowUIDMapArchive', view([0, 7, 1, 5, 6, 3, 2, ...extraIndexes, 4]), []],
    [12, 6383, 'TST.GroupByArchive.GroupNodeArchive', { groupUid: uid(21),
      groupCellValue: { cellValueType: 5, stringValue: { value: 'Fruit' } } }, []],
    [13, 6006, 'TST.HeaderStorageBucket', { bucketHashFunction: 0, headers: [
      { index: 2, size: 28, numberOfCells: 1, hidingState: 0, cellStyle: ref(18) },
      { index: 3, size: 26, numberOfCells: 1, hidingState: banded || verticalMerge ? 0 : 1 }] }, [18]],
    ...[[14, color(210, 210, 210)], [18, color(153, 204, 255)]].map(([id, fill]) =>
      [id, 6004, 'TST.CellStyleArchive', { super: {}, cellProperties: { cellFill: { color: fill } } }, []]),
    [21, 6004, 'TST.CellStyleArchive', { super: clearGutterFill ? { parent: ref(14), isVariation: true } : {},
      cellProperties: { cellFill: clearGutterFill ? {} : { color: color(220, 220, 220) } } }, clearGutterFill ? [14] : []],
    [15, 6305, 'TST.StrokeSidecarArchive', { rowCount, columnCount, leftColumnStrokeLayers: [ref(16)],
      topRowStrokeLayers: [ref(20)] }, [16, 20]],
    [16, 6306, 'TST.StrokeLayerArchive', { rowColumnIndex: 0, strokeRuns: [
      { origin: 2, length: 1, order: 1, stroke: { color: color(85, 34, 153), width: 3 } },
      ...(verticalMerge ? [{ origin: 3, length: 1, order: 2, stroke: { color: color(221, 119, 68), width: 2 } }] : [])
    ] }, []],
    [17, 6107, 'TST.MergeRegionMapArchive', { cellRange: [{ origin: { packedData: 2 },
      size: { packedData: 0, numRows: verticalMerge ? 2 : 1, numColumns: 2 } }] }, []],
    [19, 6316, 'TST.SummaryModelArchive', { tableInfo: ref(3), categoryColumnWidth: 44 }, [3]],
    [20, 6306, 'TST.StrokeLayerArchive', { rowColumnIndex: 2, strokeRuns: [
      { origin: 0, length: 1, order: 1, stroke: { color: color(0, 85, 80), width: 3 } },
      { origin: 1, length: 1, order: 2, stroke: { color: color(136, 85, 68), width: 3 } }
    ] }, []],
    [22, 6003, 'TST.TableStyleArchive', { tableProperties: {
      ...(banded ? { bandedRows: true, bandedFill: { color: color(234, 241, 255) } } : {}),
      tableBodyVerticalBorderStroke: { color: color(170, 136, 51), width: 1 },
      categoryLevel1TopStroke: { color: color(51, 34, 102), width: 2 },
      categoryLevel1BottomStroke: { color: color(34, 68, 102), width: 1 },
      categoryLevel1InteriorStroke: { color: color(136, 153, 170), width: 1 },
      categoryLevel2TopStroke: { color: color(0, 102, 68), width: 3 }
    } }, []]
  ]);
}

export async function createNumbersConditionalHighlightArchive() {
  const ref = identifier => ({ identifier });
  const color = (r, g, b) => ({ model: 1, r: r / 255, g: g / 255, b: b / 255, a: 1 });
  const rowCount = 4096, columnCount = 128;
  const modern = [
    [3, 0x1e8, [1, 1, 2, 1, 0]],
    [3, 0x1e8, [1, 1, 2, 1, 15]],
    [9, 0x1f0, [1, 1, 2, 1, 1]],
    [0, 0x1a0, [1, 1, 1]],
    [3, 0x1e8, [1, 1, 2, 1, 3]]
  ];
  const offsets = Buffer.alloc(modern.length * 2);
  let offset = 0;
  const records = modern.map(([type, flags, keys], column) => {
    const bytes = Buffer.alloc(12 + keys.length * 4);
    bytes[0] = 5;
    bytes[1] = type;
    bytes.writeUInt32LE(flags, 8);
    keys.forEach((key, index) => bytes.writeUInt32LE(key, 12 + index * 4));
    offsets.writeUInt16LE(offset / 4, column * 2);
    offset += bytes.length;
    return bytes;
  });
  const legacy = Buffer.alloc(32), legacyOffsets = Buffer.alloc(columnCount * 2, 255);
  legacy[0] = 4;
  legacy[1] = 3;
  legacy.writeUInt16LE(0xc83, 4);
  [1, 2, 2, 0, 2].forEach((key, index) => legacy.writeUInt32LE(key, 12 + index * 4));
  legacyOffsets.writeUInt16LE(0, (columnCount - 1) * 2);
  const style = (cell, text) => ({ cellStyle: ref(cell), textStyle: ref(text) });
  const entry = (key, id) => ({ key, refcount: 1, reference: ref(id) });
  const predicate = { formula: {}, predicateType: 6, qualifier1: 0, qualifier2: 0, paramIndex0: 0, paramIndex1: 1, paramIndex2: -1 };
  const first = { tileRowIndex: 0, cellCount: modern.length, hasWideOffsets: true, storageVersion: 5,
    cellOffsets: offsets, cellStorageBuffer: Buffer.concat(records), cellOffsetsPreBnc: Buffer.alloc(0), cellStorageBufferPreBnc: Buffer.alloc(0) };
  const last = { tileRowIndex: 255, cellCount: 1, cellOffsetsPreBnc: legacyOffsets, cellStorageBufferPreBnc: legacy };
  return createIworkArchive([
    [1, 12002, 'TN.DocumentArchive', { super: {}, stylesheet: ref(0), sidebarOrder: ref(0), theme: ref(0), sheets: [ref(2)] }, [2]],
    [2, 2, 'TN.SheetArchive', { name: 'Saved highlighting', drawableInfos: [ref(3)] }, [3]],
    [3, 6000, 'TST.TableInfoArchive', { super: { geometry: { size: { width: 800, height: 600 } } }, tableModel: ref(4) }, [4]],
    [4, 6001, 'TST.TableModelArchive', { numberOfRows: rowCount, numberOfColumns: columnCount, defaultRowHeight: 34, defaultColumnWidth: 160,
      baseDataStore: { tiles: { tileSize: 256, tiles: [{ tileid: 0, tile: ref(5) }, { tileid: 15, tile: ref(6) }] },
        stringTable: ref(7), styleTable: ref(8), conditionalstyletable: ref(9), richTextTable: ref(18) } }, [5, 6, 7, 8, 9, 18]],
    [5, 6002, 'TST.Tile', { maxRow: 0, maxColumn: 4, numrows: 1, numCells: modern.length, rowInfos: [first] }, []],
    [6, 6002, 'TST.Tile', { maxRow: 255, maxColumn: columnCount - 1, numrows: 256, numCells: 1, rowInfos: [last] }, []],
    [7, 6005, 'TST.TableDataList', { listType: 1, nextListID: 3,
      entries: ['Same text', 'Legacy at the end'].map((string, index) => ({ key: index + 1, refcount: 1, string })) }, []],
    [8, 6005, 'TST.TableDataList', { listType: 4, nextListID: 3, entries: [entry(1, 13), entry(2, 14)] }, [13, 14]],
    [9, 6005, 'TST.TableDataList', { listType: 9, nextListID: 3, entries: [entry(1, 11)], segments: [ref(10)] }, [10, 11]],
    [10, 6005, 'TST.TableDataList', { listType: 9, nextListID: 3, entries: [entry(2, 12)] }, [12]],
    [11, 6010, 'TST.ConditionalStyleSetArchive', { ruleCount: 2, rules: { rule: [style(0, 15), style(16, 17)] } }, [15, 16, 17]],
    [12, 6010, 'TST.ConditionalStyleSetArchive', { ruleCount: 1, rulesPrepivot: [{ predicate, ...style(16, 17) }] }, [16, 17]],
    [13, 6004, 'TST.CellStyleArchive', { super: {}, cellProperties: { cellFill: { color: color(204, 221, 255) },
      bottomStroke: { color: color(32, 64, 80), width: 1 } } }, []],
    [14, 2022, 'TSWP.ParagraphStyleArchive', { super: {}, charProperties: { fontSize: 17, fontColor: color(32, 64, 80) } }, []],
    [15, 2022, 'TSWP.ParagraphStyleArchive', { super: {}, charProperties: { bold: true } }, []],
    [16, 6004, 'TST.CellStyleArchive', { super: {}, cellProperties: { cellFill: { color: color(255, 199, 206) } } }, []],
    [17, 2022, 'TSWP.ParagraphStyleArchive', { super: {}, charProperties: { fontColor: color(255, 255, 255),
      tsdFill: { color: color(156, 0, 6) }, underline: 1,
      underlineColor: color(156, 0, 6), underlineWidth: 0.5,
      kerning: 0, ligatures: 2,
      emphasisMarks: 'filled',
      shadow: { color: color(0, 0, 0), opacity: 0.5, angle: 30, offset: 4, radius: 2 },
      outlineColor: color(255, 0, 0), outline: 0.36 } }, []],
    [18, 6005, 'TST.TableDataList', { listType: 8, nextListID: 2, entries: [{ key: 1, refcount: 1, richTextPayload: ref(19) }] }, [19]],
    [19, 6218, 'TST.RichTextPayloadArchive', { storage: ref(20), cellid: { packedData: 2 << 16 } }, [20]],
    [20, 2001, 'TSWP.StorageArchive', { kind: 5, text: ['Rich text'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: ref(21) }, { characterIndex: 4 }] } }, [21]],
    [21, 2021, 'TSWP.CharacterStyleArchive', { super: {}, charProperties: { italic: true } }, []]
  ]);
}

export async function createNumbersPivotArchive({
  invalidView = false, hideTotalColumn = false, omitFilteredRow = false, aggregateHeader = false
} = {}) {
  const ref = identifier => ({ identifier });
  const uid = lower => ({ lower, upper: lower === 1 ? 0 : 1 });
  const map = (rows, columns, rowUidForIndex, columnUidForIndex) => ({
    sortedRowUids: rows.map(uid), sortedColumnUids: columns.map(uid), rowUidForIndex, columnUidForIndex
  });
  const row = (tileRowIndex, values) => {
    const offsets = Buffer.alloc(values.length * 2, 255);
    const records = [];
    let offset = 0;
    for (const [column, value] of values.entries()) {
      if (value == null) continue;
      const styled = aggregateHeader && value === 10;
      const record = Buffer.alloc(typeof value === 'string' ? 16 : styled ? 32 : 28);
      record[0] = 5;
      if (typeof value === 'string') {
        record[1] = 3;
        record.writeUInt32LE(8, 8);
        record.writeUInt32LE(Number(value), 12);
      } else {
        record[1] = 2;
        record.writeUInt32LE(styled ? 0x21 : 1, 8);
        record.writeBigUInt64LE(BigInt(Math.round(Math.abs(value) * 100)), 12);
        const sign = value < 0 ? 1n << 63n : 0n;
        record.writeBigUInt64LE(sign | (6174n << 49n), 20);
        if (styled) record.writeUInt32LE(1, 28);
      }
      offsets.writeUInt16LE(offset, column * 2);
      records.push(record);
      offset += record.length;
    }
    return { tileRowIndex, cellCount: records.length, cellOffsets: offsets, cellStorageBuffer: Buffer.concat(records),
      cellOffsetsPreBnc: Buffer.alloc(0), cellStorageBufferPreBnc: Buffer.alloc(0) };
  };
  const tile = (id, values) => [id, 6002, 'TST.Tile', { maxRow: values.length - 1, maxColumn: values.length - 1,
    numrows: values.length, numCells: values.flat().filter(value => value != null).length, rowInfos: values.map((cells, rowIndex) => row(rowIndex, cells)) }, []];
  const strings = (id, values) => [id, 6005, 'TST.TableDataList', { listType: 1, nextListID: values.length + 1,
    entries: values.map((string, index) => ({ key: index + 1, refcount: 1, string })) }, []];
  const totalRow = aggregateHeader ? 1 : 13, totalColumn = aggregateHeader ? 1 : 23;
  const fullRows = [10, 11, 12, totalRow], fullColumns = [20, 21, 22, totalColumn];
  const store = (tile, table) => ({ tiles: { tileSize: 256, tiles: [{ tileid: 0, tile: ref(tile) }] }, stringTable: ref(table) });
  const style = (id, r, g, b) => [id, 6004, 'TST.CellStyleArchive', { super: {},
    cellProperties: { cellFill: { color: { model: 1, r: r / 255, g: g / 255, b: b / 255, a: 1 } } } }, []];
  return createIworkArchive([
    [1, 12002, 'TN.DocumentArchive', { super: {}, stylesheet: ref(0), sidebarOrder: ref(0), theme: ref(0), sheets: [ref(2)] }, [2]],
    [2, 2, 'TN.SheetArchive', { name: 'Saved pivot', drawableInfos: [ref(3)] }, [3]],
    [3, 6000, 'TST.TableInfoArchive', { super: { geometry: { size: { width: 400, height: 140 } } }, tableModel: ref(4),
      summaryModel: ref(5), viewColumnRowUids: ref(7), isAPivotTable: true, hiddenStatesUuid: uid(30),
      layoutEngine: { widthHeightCache: { columnsCount: 4,
        rowsFittingEntries: [24, 34.5, 28.25, 80].map(fittingSize => ({ fittingSize })) } } }, [4, 5, 7]],
    [4, 6001, 'TST.TableModelArchive', { tableName: 'Pivot cache', numberOfRows: 3, numberOfColumns: 3, defaultRowHeight: 24,
      defaultColumnWidth: 80, numberOfHeaderRows: aggregateHeader ? 2 : 1, numberOfHeaderColumns: 1, baseColumnRowUids: ref(6),
      ...(aggregateHeader ? { headerRowStyle: ref(16), headerColumnStyle: ref(17), footerRowStyle: ref(18), pivotOwner: ref(15) } : {}),
      baseDataStore: { ...store(9, 11), ...(aggregateHeader ? { styleTable: ref(20) } : {}) },
      hiddenStatesOwner: { ownerUid: uid(30), hiddenStates: [{ hiddenStatesUid: uid(30),
        rowHiddenStateExtent: { hiddenStateExtentUid: uid(31), rowOrColumnDirection: 1,
          baseHiddenStates: omitFilteredRow ? [{ rowOrColumnUid: uid(11), filtered: true }] : [] },
        columnHiddenStateExtent: { hiddenStateExtentUid: uid(32), rowOrColumnDirection: 0,
          summaryHiddenStates: hideTotalColumn ? [{ rowOrColumnUid: uid(totalColumn), userHidden: true }] : [] }
      }] } }, [6, 9, 11, ...(aggregateHeader ? [15, 16, 17, 18, 20] : [])]],
    [5, 6316, 'TST.SummaryModelArchive', { tableInfo: ref(3), columnRowUids: ref(8), dataStore: { ...store(10, 12),
      rowHeaders: { bucketHashFunction: 1, buckets: [ref(13)] }, columnHeaders: ref(14) } }, [3, 8, 10, 12, 13, 14]],
    [6, 6267, 'TST.ColumnRowUIDMapArchive', map(fullRows.slice(0, 3), fullColumns.slice(0, 3), [0, 1, 2], [0, 1, 2]), []],
    [7, 6267, 'TST.ColumnRowUIDMapArchive', map(fullRows, fullColumns,
      invalidView ? [0, 2, 2, 3] : omitFilteredRow ? [0, 2, 3] : [0, 2, 1, 3], [0, 2, 1, 3]), []],
    [8, 6267, 'TST.ColumnRowUIDMapArchive', map(fullRows, fullColumns, [0, 1, 2, 3], [0, 1, 2, 3]), []],
    tile(9, [['1', '2', '3'], ['4', 10, 20], aggregateHeader ? ['1', null, '5'] : ['5', 30, 40]]),
    tile(10, [[null, null, null, '1'], [null, null, null, 30],
      aggregateHeader ? [null, null, null, null] : [null, 777, null, 70], ['1', 100, 200, -999.25]]),
    strings(11, ['Region', 'Q1', 'Q2', 'North', aggregateHeader ? 'Revenue (Sum)' : 'South']), strings(12, ['Grand Total']),
    [13, 6006, 'TST.HeaderStorageBucket', { bucketHashFunction: 1, headers: [{ index: 3, size: 37, numberOfCells: 4, hidingState: 0 }] }, []],
    [14, 6006, 'TST.HeaderStorageBucket', { bucketHashFunction: 1, headers: [{ index: 3, size: 121, numberOfCells: 4, hidingState: 0 }] }, []],
    ...(aggregateHeader ? [
      [15, 6370, 'TST.PivotOwnerArchive', { flatteningDimension: 1,
        groupingColumnsForColumns: { groupColumn: [{ columnUid: uid(42), groupingType: 0 }] },
        aggregateColumns: { aggregates: [{ columnUid: uid(43), level: 0, aggType: 2 }] } }, []],
      style(16, 190, 192, 191), style(17, 220, 220, 220), style(18, 245, 245, 245), style(19, 255, 204, 102),
      [20, 6005, 'TST.TableDataList', { listType: 3, nextListID: 2, entries: [{ key: 1, refcount: 1, reference: ref(19) }] }, [19]]
    ] : [])
  ]);
}

// Formatting metadata from the public issue-32 and issue-56 Numbers workbooks.
export const numbersEnglishGreece = { locale: 'en_GR', formattingSymbols: {
  decimalSeparator: ',', groupingSeparator: '.', currencyCode: 'EUR', currencyPattern: '#,##0.00\u00a0¤',
  currencySymbols: [{ code: 'EUR', symbol: '€' }, { code: 'GBP', symbol: '£' }, { code: 'USD', symbol: 'US$' }]
} };
export const numbersEnglishTurkey = { locale: 'en_TR', formattingSymbols: {
  decimalSeparator: ',', groupingSeparator: '.', percentPattern: '%#,##0', percentSymbol: '%'
} };
// Scientific symbols reported by macOS Foundation for Persian (Iran).
export const numbersPersian = { locale: 'fa_IR', formattingSymbols: {
  numberingSystem: 'arabext', decimalSeparator: '٫', exponentialSymbol: '×۱۰^', minusSign: '\u200e−', plusSign: '\u200e+'
} };
export const numbersFrenchCalendar = { locale: 'fr_FR', formattingSymbols: {
  shortQuarters: ['T1', 'T2', 'T3', 'T4'],
  quarters: ['1er trimestre', '2e trimestre', '3e trimestre', '4e trimestre']
} };

export async function createModernNumbersArchive({
  locale, formattingSymbols, decimalPrecision = false, signedCurrency = false, automaticAlignment = false, calendarTokens = false
} = {}) {
  const ref = identifier => ({ identifier });
  const rowCount = 100_000, columnCount = 2048;
  const key = value => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
  };
  const float = value => {
    const bytes = Buffer.alloc(8);
    bytes.writeDoubleLE(value);
    return bytes;
  };
  const decimal = (coefficient, exponent) => {
    const bytes = Buffer.alloc(16);
    const magnitude = coefficient < 0n ? -coefficient : coefficient;
    bytes.writeBigUInt64LE(BigInt.asUintN(64, magnitude));
    bytes.writeBigUInt64LE((magnitude >> 64n) | (BigInt(exponent + 6176) << 49n)
      | (coefficient < 0n ? 1n << 63n : 0n), 8);
    return bytes;
  };
  const cell = (type, fields, ...data) => {
    const header = Buffer.alloc(12);
    header[0] = 5;
    header[1] = type;
    header.writeUInt32LE(fields, 8);
    return Buffer.concat([header, ...data]);
  };
  const row = (index, cells) => {
    const offsets = Buffer.alloc(cells.length * 2);
    let offset = 0;
    cells.forEach((bytes, column) => {
      offsets.writeUInt16LE(offset / 4, column * 2);
      offset += bytes.length;
    });
    return { tileRowIndex: index % 256, cellCount: cells.length, hasWideOffsets: true, storageVersion: 5,
      cellStorageBufferPreBnc: new Uint8Array(), cellOffsetsPreBnc: new Uint8Array(),
      cellStorageBuffer: Buffer.concat(cells), cellOffsets: offsets };
  };
  const tile = (...rowInfos) => ({
    maxRow: rowInfos.at(-1).tileRowIndex, maxColumn: Math.max(...rowInfos.map(row => row.cellCount)) - 1,
    numCells: rowInfos.reduce((sum, row) => sum + row.cellCount, 0), numrows: rowInfos.at(-1).tileRowIndex + 1, rowInfos
  });
  const dateSeconds = (Date.UTC(1999, 11, 31, 23, 59, 59) - Date.UTC(2001, 0, 1)) / 1000;
  const first = [
    cell(2, 0x3061, decimal(-125n, -3), key(1), key(automaticAlignment ? 2 : 1), key(1), key(1)),
    cell(5, 0xb004, float(dateSeconds), key(3), key(1), key(2)),
    cell(7, 0x11002, float(129_600), key(4), key(3)),
    cell(6, 0x41002, float(1), key(6), key(4)),
    cell(3, 0x48, key(1), key(2)),
    cell(10, 0x5001, decimal(12345n, -2), key(2), key(5)),
    cell(8, 0),
    cell(2, 1, key(42)), // Short decimal, followed by a separate cell.
    cell(2, 1, decimal(1n, -10))
  ];
  if (automaticAlignment) first.push(cell(3, 8, key(3)));
  const last = cell(10, 0x5001, decimal(4250n, -2), key(2), key(5));
  const duration = (seconds, format) => cell(7, 0x11002, float(seconds), key(4), key(format));
  const checkbox = checked => cell(6, 0x40002, float(Number(checked)), key(35));
  const number = (coefficient, exponent, format) => cell(2, 0x3001, decimal(coefficient, exponent), key(1), key(format));
  const currency = (coefficient, exponent, format) => cell(10, 0x5001, decimal(coefficient, exponent), key(2), key(format));
  const date = (seconds, format) => cell(5, 0x9004, float(seconds), key(3), key(format));
  const durationRow = row(1, [
    duration(129659.75, 6), duration(-3661.125, 7), duration(0, 8), duration(61.001, 9),
    duration(1468800, 10), duration(0.001, 11)
  ]);
  const numberRow = row(2, [
    number(-12345n, -9, 12), number(314159265359n, -11, 13), number(-15n, -1, 14),
    number(-255n, 0, 15), number(-255n, 0, 16), number(25n, -2, 17), number(0n, 0, 18)
  ]);
  const decimalRow = row(3, [
    number(25n, -1, 19), number(-123456789n, -3, 20), number(-12345n, -5, 21), number(12345n, -5, 21),
    currency(-9876543215n, -3, 22), currency(-123456n, -2, 23), number(0n, 0, 20)
  ]);
  const precisionRow = decimalPrecision ? [row(7, [
    number(100499999999999999999n, -20, 20), number(1005n, -3, 20),
    currency(-100499999999999999999n, -20, 23),
    number(100499999999999999999n, -22, 21), number(100499999999999999999n, -21, 39),
    number(9007199254740993n, 0, 20),
    currency(100500000000000000001n, -20, 30), number(125000000000000000001n, -22, 31)
  ]), row(8, [
    number(999500000000000000001n, -20, 12), number(123456789012345678901n, -20, 18),
    number(-112500000000000001n, -17, 14), number(9007199254740993125n, -3, 13),
    number(9007199254740993n, 0, 16), number(-500000000000000001n, -18, 16),
    number(112500000000000001n, -17, 32), number(1n, -400, 18)
  ])] : [];
  const roundedZeroRow = decimalPrecision ? row(10, [
    number(-40n, -4, 20), currency(-40n, -4, 23), currency(-499999999999999999n, -20, 23)
  ]) : undefined;
  const dateAt = (year, month, day, hour = 0, minute = 0, second = 0) =>
    (Date.UTC(year, month - 1, day, hour, minute, second) - Date.UTC(2001, 0, 1)) / 1000;
  const dateRow = row(4, [
    date(dateAt(2024, 2, 29, 13, 4, 5) + .123456, 24), date(dateAt(2026, 5, 17), 25),
    date(0, 26), date(dateAt(2026, 5, 17), 27)
  ]);
  const calendarFormat = 39 + Number(decimalPrecision);
  const calendarRow = calendarTokens ? row(9, [
    date(dateAt(2021, 1, 1), calendarFormat), date(dateAt(2020, 12, 31), calendarFormat),
    date(dateAt(2021, 1, 4), calendarFormat), date(dateAt(2021, 1, 1), calendarFormat + 1),
    date(dateAt(2024, 5, 13), calendarFormat + 2)
  ]) : undefined;
  const customRow = row(5, [
    number(-123456n, -2, 28), number(0n, 0, 28), number(123456n, -2, 28),
    cell(3, 0x20008, key(2), key(29)), cell(9, 0x20050, key(1), key(2), key(29)),
    currency(4245n, -2, 30), number(125n, -3, 31),
    number(234n, -2, 32), number(12345n, -9, 33), number(-42125n, -3, 34)
  ]);
  const controlRow = row(6, [checkbox(false), checkbox(true), ...[0n, 3n, 5n].map(stars => number(stars, 0, 36))]);
  const addLegacyNumber = (row, type, value, format) => {
    const bytes = Buffer.alloc(40);
    bytes[0] = 4;
    bytes[1] = type;
    bytes.writeUInt16LE(type === 5 ? 0xce : 0xae, 4); // Cell style, paragraph style, format, formula and a stored value.
    bytes.writeUInt32LE(1, 12);
    bytes.writeUInt32LE(automaticAlignment ? 0 : 2, 16);
    bytes.writeUInt32LE(format, 20);
    bytes.writeDoubleLE(value, 28);
    bytes.writeUInt32LE(format, 36);
    const offsets = Buffer.alloc((row.cellCount + 1) * 2, 255);
    offsets.set(row.cellOffsetsPreBnc);
    offsets.writeUInt16LE(row.cellStorageBufferPreBnc.length, row.cellCount * 2);
    row.cellOffsetsPreBnc = offsets;
    row.cellStorageBufferPreBnc = Buffer.concat([row.cellStorageBufferPreBnc, bytes]);
    row.cellCount += 1;
  };
  addLegacyNumber(durationRow, 7, 129600, 6);
  addLegacyNumber(numberRow, 2, 1234.5, 12);
  addLegacyNumber(decimalRow, 2, 2.5, 19);
  addLegacyNumber(dateRow, 5, dateAt(1999, 12, 31, 23, 59, 59), 24);
  addLegacyNumber(customRow, 2, -2.5, 28);
  addLegacyNumber(controlRow, 6, 0, 35);
  addLegacyNumber(controlRow, 2, 2, 36);
  if (calendarRow) addLegacyNumber(calendarRow, 5, dateAt(2021, 1, 1), calendarFormat);
  if (roundedZeroRow) addLegacyNumber(roundedZeroRow, 2, 0, 20);
  const popupRow = row(rowCount - 2, [
    cell(8, 0x840, key(2), key(1)),
    cell(8, 0x800, key(99)),
    cell(3, 8, key(1))
  ]);
  addLegacyNumber(popupRow, 2, 1, 37);
  addLegacyNumber(popupRow, 2, 1, 38);
  addLegacyNumber(popupRow, 2, 2, 37);
  addLegacyNumber(popupRow, 2, 2, 38);
  addLegacyNumber(popupRow, 2, 0, 38);
  const lastRow = Array(columnCount).fill(last);
  lastRow[columnCount - 8] = checkbox(true);
  lastRow[columnCount - 7] = number(3n, 0, 36);
  lastRow[columnCount - 6] = number(-123456n, -2, 28);
  lastRow[columnCount - 5] = date(0, 26);
  lastRow[columnCount - 4] = currency(-123456n, -2, 23);
  lastRow[columnCount - 3] = number(9999n, -3, 12);
  lastRow[columnCount - 2] = duration(90_000, 8);
  lastRow[columnCount - 1] = cell(10, 0x5041, decimal(signedCurrency ? -4250n : 4250n, -2),
    key(automaticAlignment ? 0 : 2), key(2), key(5));
  if (decimalPrecision) {
    lastRow[columnCount - 3] = currency(-40n, -4, 23);
    lastRow[columnCount - 2] = number(-9007199254740993n, 0, 15);
    lastRow[columnCount - 1] = cell(10, 0x5041, decimal(9007199254740993995n, -3), key(2), key(2), key(5));
  }
  if (calendarTokens) lastRow[columnCount - 1] = date(dateAt(2021, 1, 1), calendarFormat);
  const firstDate = { lower: { high: -1, low: -1 }, upper: 7 };
  const secondDate = { lower: { high: -1, low: -2 }, upper: 7 };
  const customNumber = { lower: { high: -1, low: -3 }, upper: 7 };
  const customText = { lower: { high: -1, low: -4 }, upper: 7 };
  const customFormat = (name, formatType, customFormatString, options = {}) => ({
    name, formatTypePreBnc: formatType, formatType, defaultFormat: { formatType, customFormatString, ...options }
  });
  const formats = [
    { formatType: 258, decimalPlaces: 2 },
    { formatType: 261, dateTimeFormat: 'yyyy-MM-dd HH:mm:ss' },
    { formatType: 268, dateTimeFormat: '[h]:mm:ss' },
    { boolTrueString: 'Available', boolFalseString: 'Unavailable' },
    { formatType: 257, currencyCode: 'EUR', decimalPlaces: 2 },
    { formatType: 268, durationStyle: 0, durationUnitLargest: 4, durationUnitSmallest: 8 },
    { formatType: 268, durationStyle: 1, useAutomaticDurationUnits: true },
    { formatType: 268, durationStyle: 2, useAutomaticDurationUnits: true },
    { formatType: 268, durationStyle: 0, useAutomaticDurationUnits: true },
    { formatType: 268, durationStyle: 2, durationUnitLargest: 1, durationUnitSmallest: 2 },
    { formatType: 268, durationStyle: 1, durationUnitLargest: 16, durationUnitSmallest: 4 },
    { formatType: 259, decimalPlaces: 2 },
    { formatType: 262, fractionAccuracy: 0xfffffffd },
    { formatType: 262, fractionAccuracy: 4 },
    { formatType: 269, base: 16, basePlaces: 4, baseUseMinusSign: false },
    { formatType: 269, base: 16, basePlaces: 4, baseUseMinusSign: true },
    { formatType: 262, fractionAccuracy: 2 },
    { formatType: 259, decimalPlaces: 253 },
    { formatType: 256, decimalPlaces: 0, showThousandsSeparator: true },
    { formatType: 256, decimalPlaces: 2, showThousandsSeparator: true, negativeStyle: 2 },
    { formatType: 258, decimalPlaces: 2, negativeStyle: 1 },
    { formatType: 257, currencyCode: 'GBP', decimalPlaces: 2, showThousandsSeparator: true, negativeStyle: 3 },
    { formatType: 257, currencyCode: 'USD', decimalPlaces: 2, showThousandsSeparator: true, useAccountingStyle: true },
    { formatType: 261, dateTimeFormat: 'EEEE, d MMMM y h:mm:ss.SSSSS a G' },
    { formatType: 272, customUid: firstDate },
    { formatType: 272, customUid: secondDate },
    { formatType: 261, dateTimeFormat: 'DDDwwWF' },
    { formatType: 270, customUid: customNumber },
    { formatType: 271, customUid: customText },
    { formatType: 274, customFormat: customFormat('Custom currency', 274, "¤#,###.00' paid'", {
      currencyCode: 'CHF', showThousandsSeparator: true, numNonspaceDecimalDigits: 2
    }) },
    { formatType: 270, customFormat: customFormat('Custom percent', 270, "'5% of '0.0%", {
      scaleFactor: 100, numNonspaceIntegerDigits: 1, numNonspaceDecimalDigits: 1
    }) },
    { formatType: 270, customFormat: customFormat('Custom fraction', 270, '\uE420', {
      requiresFractionReplacement: true, fractionAccuracy: 4
    }) },
    { formatType: 270, customFormat: customFormat('Custom scientific', 270, '0.##E+00') },
    { formatType: 270, customFormat: customFormat('Custom padding', 270, '000,000.00') },
    { formatType: 263 },
    { formatType: 267 },
    { formatType: 266, multipleChoiceListId: 2 },
    { formatType: 266, multipleChoiceListId: 9 }
  ];
  if (decimalPrecision) formats.push({ formatType: 258, decimalPlaces: 2, scaleFactor: 10 });
  if (calendarTokens) formats.push(
    { formatType: 261, dateTimeFormat: "yyyy-MM-dd 'week' YYYY-'W'ww-e" },
    { formatType: 261, dateTimeFormat: "Y YY y 'day' e ee c cc eee eeee eeeee ccc cccc ccccc" },
    { formatType: 261, dateTimeFormat: 'Q QQ QQQ QQQQ QQQQQ q qq qqq qqqq qqqqq' }
  );
  const legacyFormats = [6, 12, 19, ...(decimalPrecision ? [20] : []), 24, 28, 35, 36, 37, 38];
  if (calendarTokens) legacyFormats.push(calendarFormat);
  return createIworkArchive([
    [1, 12002, 'TN.DocumentArchive', { super: { super: { localeIdentifier: locale, formattingSymbols }, customFormatList: ref(12) },
      stylesheet: ref(0), sidebarOrder: ref(0), theme: ref(0), sheets: [ref(2)] }, [2, 12]],
    [2, 2, 'TN.SheetArchive', { name: 'Modern values', drawableInfos: [ref(3)] }, [3]],
    [3, 6000, 'TST.TableInfoArchive', { super: { geometry: { position: { x: 0, y: 0 }, size: { width: 800, height: 600 } } }, tableModel: ref(4) }, [4]],
    [4, 6001, 'TST.TableModelArchive', { tableName: 'Wide records', numberOfRows: rowCount, numberOfColumns: columnCount,
      numberOfHeaderRows: 1, headerRowTextStyle: ref(17), ...(automaticAlignment ? { bodyTextStyle: ref(17) } : {}),
      defaultRowHeight: 26, defaultColumnWidth: 152, baseDataStore: {
        tiles: { tileSize: 256, tiles: [{ tileid: 0, tile: ref(5) }, { tileid: Math.floor((rowCount - 1) / 256), tile: ref(6) }] },
        stringTable: ref(7), formatTable: ref(8), styleTable: ref(9), formatTablePreBnc: ref(11), richTextTable: ref(13),
        multipleChoiceListFormatTable: ref(19), formulaErrorTable: ref(22)
      } }, [5, 6, 7, 8, 9, 11, 13, 17, 19, 22]],
    [5, 6002, 'TST.Tile', tile(row(0, first), durationRow, numberRow, decimalRow, dateRow, customRow, controlRow,
      ...precisionRow, ...(calendarRow ? [calendarRow] : []), ...(roundedZeroRow ? [roundedZeroRow] : [])), []],
    [6, 6002, 'TST.Tile', tile(popupRow, row(rowCount - 1, lastRow)), []],
    [7, 6005, 'TST.TableDataList', { listType: 1, nextListID: 4, entries: [
      { key: 1, refcount: 1, string: 'Modern text' }, { key: 2, refcount: 1, string: 'A&B' },
      { key: 3, refcount: 1, string: '123' }
    ] }, []],
    [8, 6005, 'TST.TableDataList', { listType: 2, nextListID: formats.length + 1,
      entries: formats.map((format, index) => ({ key: index + 1, refcount: 1, format })) }, []],
    [9, 6005, 'TST.TableDataList', { listType: 4, nextListID: 3, entries: [
      { key: 1, refcount: 1, reference: ref(10) }, { key: 2, refcount: 1, reference: ref(18) }
    ] }, [10, 18]],
    [10, 6004, 'TST.CellStyleArchive', { super: {}, cellProperties: { cellFill: { color: { model: 1, r: 0, g: 1, b: 0, a: 1 } } } }, []],
    [11, 6005, 'TST.TableDataList', { listType: 2, nextListID: legacyFormats.at(-1) + 1,
      entries: legacyFormats.map(key => ({ key, refcount: 1, format: formats[key - 1] })) }, []],
    [12, 222, 'TSK.CustomFormatListArchive', {
      uuids: [secondDate, firstDate, customNumber, customText],
      customFormats: [
        customFormat('Epoch', 272, "'Epoch' yyyy/MM/dd kk:mm K"),
        customFormat('Adjacent date fields', 272, 'EEEMdyyyyG'),
        { ...customFormat('Conditional number', 270, "'Ref 007%: '#,###.##", { showThousandsSeparator: true }),
          conditions: [
            { conditionType: 2, conditionValueDbl: 0, conditionFormat: { formatType: 270, customFormatString: "'Zero or below '#,###.##",
              showThousandsSeparator: true } },
            { conditionType: 1, conditionValue: 1, conditionFormat: { formatType: 270, customFormatString: "'Below one'" } }
          ] },
        customFormat('Custom text', 271, 'Tag [\uE421]')
      ]
    }, []],
    [13, 6005, 'TST.TableDataList', { listType: 8, nextListID: 2, entries: [{ key: 1, refcount: 1, richTextPayload: ref(14) }] }, [14]],
    [14, 6218, 'TST.RichTextPayloadArchive', { storage: ref(15), cellid: { packedData: (5 << 16) | 4 } }, [15]],
    [15, 2001, 'TSWP.StorageArchive', { kind: 5, text: ['Styled text'],
      tableCharStyle: { entries: [{ characterIndex: 0, object: ref(16) }, { characterIndex: 6 }] } }, [16]],
    [16, 2021, 'TSWP.CharacterStyleArchive', { super: {}, charProperties: { bold: true } }, []],
    [17, 2022, 'TSWP.ParagraphStyleArchive', { super: {}, charProperties: { bold: true, fontName: 'HelveticaNeue-Bold', fontSize: 16 },
      ...(automaticAlignment ? { paraProperties: { alignment: 4 } } : {}) }, []],
    [18, 2022, 'TSWP.ParagraphStyleArchive', { super: { parent: ref(17) }, paraProperties: { alignment: 2 },
      charProperties: { bold: false, italic: true, fontColor: { model: 1, r: .8, g: 0, b: .4, a: 1 } } }, [17]],
    [19, 6005, 'TST.TableDataList', { listType: 7, nextListID: 10, entries: [
      { key: 2, refcount: 1, reference: ref(20) }, { key: 9, refcount: 1, reference: ref(21) }
    ] }, [20, 21]],
    [20, 6206, 'TST.PopUpMenuModel', { item: [
      { cellValueType: 5, stringValue: { value: '  Draft  ' } },
      { cellValueType: 3, dateValue: { value: 0, format: { dateTimeFormat: 'yyyy-MM-dd' } } }
    ] }, []],
    [21, 6206, 'TST.PopUpMenuModel', { tsceItem: [
      { cellValueType: 1 },
      { cellValueType: 4, numberValue: { value: 1200, format: { formatType: 257, currencyCode: 'EUR',
        decimalPlaces: 2, showThousandsSeparator: true } } },
      { cellValueType: 2, booleanValue: { value: true, format: { boolTrueString: 'Open' } } }
    ] }, []],
    [22, 6005, 'TST.TableDataList', { listType: 5, nextListID: 2, entries: [{ key: 1, refcount: 1, reference: ref(23) }] }, [23]],
    [23, 2001, 'TSWP.StorageArchive', { text: ['IF(A1<3, "<Example>", "No"))'] }, []]
  ]);
}

export async function createNumbersMediaArchive(padding = 0) {
  const ref = identifier => ({ identifier });
  const superImage = { geometry: { position: { x: 32, y: 32 }, size: { width: 160, height: 90 } } };
  const picture = (marker, width, comment = 0) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="48"><title>${marker}</title><rect width="100%" height="100%" fill="teal"/><!--${'x'.repeat(comment)}--></svg>`;
  const images = [
    ['First.svg', picture('numbers-first-image', 32)],
    ['Later.svg', picture('numbers-large-image', 96, padding)],
    ['Blank.svg', picture('numbers-blank-fill', 48)],
    ['Unused.svg', picture('numbers-unreferenced-image', 64, Math.floor(padding / 2))]
  ];
  return createIworkArchive([
    [1, 12002, 'TN.DocumentArchive', { super: {}, stylesheet: ref(0), sidebarOrder: ref(0), theme: ref(0),
      sheets: [ref(2), ref(3), ref(4)] }, [2, 3, 4]],
    [2, 2, 'TN.SheetArchive', { name: 'Start', drawableInfos: [ref(5)] }, [5]],
    [3, 2, 'TN.SheetArchive', { name: 'Pictures', drawableInfos: [ref(6), ref(7)] }, [6, 7]],
    [4, 2, 'TN.SheetArchive', { name: 'Shared picture', drawableInfos: [ref(6)] }, [6]],
    [5, 3005, 'TSD.ImageArchive', { super: superImage, data: ref(101) }, []],
    [6, 3005, 'TSD.ImageArchive', { super: superImage, data: ref(102) }, []],
    [7, 6000, 'TST.TableInfoArchive', { super: superImage, tableModel: ref(8) }, [8]],
    [8, 6001, 'TST.TableModelArchive', { numberOfRows: 4, numberOfColumns: 3, defaultRowHeight: 26, defaultColumnWidth: 96,
      bodyCellStyle: ref(9), baseDataStore: {} }, [9]],
    [9, 6004, 'TST.CellStyleArchive', { super: {}, cellProperties: { cellFill: { image: { imagedata: ref(103) } } } }, []],
    [10, 11006, 'TSP.PackageMetadata', { lastObjectIdentifier: 10, datas: images.map(([fileName], index) => ({
      identifier: 101 + index, digest: new Uint8Array(), preferredFileName: fileName, fileName
    })) }, []]
  ], Object.fromEntries(images.map(([name, bytes]) => [`Data/${name}`, bytes])));
}

export async function createNumbersPictureFillArchive({ tinted = false } = {}) {
  const ref = identifier => ({ identifier });
  const rowCount = 140, columnCount = 56;
  const styles = [0, 1, 2, 3, 4].map(technique => [10 + technique, 6004, 'TST.CellStyleArchive', { super: {},
    cellProperties: { cellFill: { image: { imagedata: ref(100), technique, fillsize: { width: 36, height: 18 },
      ...(tinted ? { tint: { model: 1, r: 0, g: 0, b: 1, a: .5 } } : {}) } } }
  }, []]);
  const row = (tileRowIndex, entries) => {
    const offsets = Buffer.alloc(columnCount * 2, 255);
    const values = entries.map(([column, style], index) => {
      offsets.writeUInt16LE(index * 20, column * 2);
      const value = Buffer.alloc(20);
      value[0] = 5;
      value[1] = 3;
      value.writeUInt32LE(0x28, 8);
      value.writeUInt32LE(1, 12);
      value.writeUInt32LE(style, 16);
      return value;
    });
    return { tileRowIndex, cellCount: entries.length, cellOffsets: offsets, cellStorageBuffer: Buffer.concat(values),
      cellOffsetsPreBnc: new Uint8Array(), cellStorageBufferPreBnc: new Uint8Array() };
  };
  const geometry = { geometry: { position: { x: 0, y: 0 }, size: { width: 6700, height: 12_000 } } };
  const stripeImage = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60">'
    + '<path fill="#e61e1e" d="M0 0h40v60H0z"/>'
    + (tinted ? '<path fill="#209048" fill-opacity=".5" d="M40 0h40v60H40z"/>'
      : '<path fill="#209048" d="M40 0h40v60H40z"/><path fill="#2255dd" d="M80 0h40v60H80z"/><path fill="#ffcb27" d="M0 46h120v14H0z"/>')
    + '</svg>';
  return createIworkArchive([
    [1, 12002, 'TN.DocumentArchive', { super: {}, stylesheet: ref(0), sidebarOrder: ref(0), theme: ref(0), sheets: [ref(2)] }, [2]],
    [2, 2, 'TN.SheetArchive', { name: 'Picture fills', drawableInfos: [ref(3)] }, [3]],
    [3, 6000, 'TST.TableInfoArchive', { super: geometry, tableModel: ref(4) }, [4]],
    [4, 6001, 'TST.TableModelArchive', { tableName: 'Image modes', numberOfRows: rowCount, numberOfColumns: columnCount,
      defaultRowHeight: 82, defaultColumnWidth: 112, baseDataStore: { tiles: { tiles: [{ tileid: 0, tile: ref(5) }] },
        stringTable: ref(6), styleTable: ref(7), columnHeaders: ref(8), mergeRegionMap: ref(9) } }, [5, 6, 7, 8, 9]],
    [5, 6002, 'TST.Tile', { maxRow: 2, maxColumn: 5, numCells: 7, numrows: 3,
      rowInfos: [row(0, styles.map((_, index) => [index, index + 1])), row(1, [[5, 4]]), row(2, [[5, 3]])] }, []],
    [6, 6005, 'TST.TableDataList', { listType: 1, nextListID: 2, entries: [{ key: 1, refcount: 7, string: 'Picture' }] }, []],
    [7, 6005, 'TST.TableDataList', { listType: 4, nextListID: 6, entries: styles.map(([id], index) => ({ key: index + 1,
      refcount: 1, reference: ref(id) })) }, styles.map(([id]) => id)],
    [8, 6006, 'TST.HeaderStorageBucket', { bucketHashFunction: 0, headers: styles.map(([id], index) => ({ index,
      numberOfCells: rowCount, size: 112, hidingState: 0, cellStyle: ref(id) })) }, styles.map(([id]) => id)],
    [9, 6107, 'TST.MergeRegionMapArchive', { cellRange: [[1, 1, 5], [2, 120, 50]].map(([row, numRows, numColumns]) => ({
      origin: { packedData: (5 << 16) | row }, size: { packedData: 0, numRows, numColumns }
    })) }, []],
    ...styles,
    [15, 11006, 'TSP.PackageMetadata', { lastObjectIdentifier: 15, datas: [{ identifier: 100, digest: new Uint8Array(),
      preferredFileName: 'Stripes.svg', fileName: 'Stripes.svg' }] }, []]
  ], { 'Data/Stripes.svg': stripeImage });
}
