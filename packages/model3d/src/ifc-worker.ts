import { IfcAPI, IFCRELAGGREGATES, IFCRELCONTAINEDINSPATIALSTRUCTURE } from 'web-ifc';
import type { IfcRequest, IfcDrawing, IfcGeometryData, IfcProduct } from './ifc-types';

const MAX_GEOMETRY_BYTES = 128 * 1024 * 1024;
const MAX_PARTS = 30_000;
const MAX_RELATIONSHIPS = 250_000;
const MAX_DEPTH = 48;

async function wasmUrl(wasm: IfcRequest['wasm']): Promise<string> {
  if (typeof wasm === 'string') return wasm;
  const stream = new Response(wasm).body!.pipeThrough(new DecompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 16_384) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 16_384)));
  }
  // A data URL also works in WebKit's opaque-origin offline workers.
  return 'data:application/wasm;base64,' + btoa(chunks.join(''));
}

function parentRelationships(api: IfcAPI, model: number): Map<number, number> {
  const parents = new Map<number, number>();
  let count = 0;
  // Direct spatial containment takes precedence over an assembly relationship.
  for (const [type, parentKey, childrenKey] of [
    [IFCRELAGGREGATES, 'RelatingObject', 'RelatedObjects'],
    [IFCRELCONTAINEDINSPATIALSTRUCTURE, 'RelatingStructure', 'RelatedElements']
  ] as const) {
    const ids = api.GetLineIDsWithType(model, type);
    try {
      if (ids.size() > MAX_RELATIONSHIPS) throw new Error('IFC spatial structure exceeds the preview limit.');
      const length = ids.size();
      for (let i = 0; i < length; i++) {
        const relation = api.GetLine(model, ids.get(i));
        const parent = relation?.[parentKey]?.value;
        if (!Number.isInteger(parent) || parent <= 0) continue;
        for (const child of relation?.[childrenKey] ?? []) {
          if (++count > MAX_RELATIONSHIPS) throw new Error('IFC spatial structure exceeds the preview limit.');
          const id = child?.value;
          if (Number.isInteger(id) && id > 0 && id !== parent) parents.set(id, parent);
        }
      }
    } finally {
      (ids as typeof ids & { delete(): void }).delete();
    }
  }
  return parents;
}

function readIfcDrawing(api: IfcAPI, model: number): IfcDrawing {
  const geometry = new Map<number, IfcGeometryData>();
  const products = new Map<number, IfcProduct>();
  const parents = parentRelationships(api, model);
  const warnings: string[] = [];
  let geometryBytes = 0;
  let partCount = 0;
  let missing = 0;
  const makeProduct = (id: number): IfcProduct => {
    const line = api.GetLine(model, id);
    const type = line ? api.GetNameFromTypeCode(line.type) : 'IFC element';
    const label = line?.Name?.value;
    const name = typeof label === 'string' && label.trim() ? `${label.trim().slice(0, 240)} (${type})` : `${type} #${id}`;
    return { id, name, parts: [] };
  };

  api.StreamAllMeshes(model, mesh => {
    const parts: IfcProduct['parts'] = [];
    const placed = mesh.geometries;
    try {
      const length = placed.size();
      for (let i = 0; i < length; i++) {
        if (++partCount > MAX_PARTS) throw new Error('IFC mesh count exceeds the preview limit.');
        const item = placed.get(i);
        if (item.geomType !== 0 || item.flatTransformation.length !== 16 || !item.flatTransformation.every(Number.isFinite)) {
          missing++;
          continue;
        }
        const id = item.geometryExpressID;
        if (!geometry.has(id)) {
          const source = api.GetGeometry(model, id);
          try {
            const vertexLength = source.GetVertexDataSize(), indexLength = source.GetIndexDataSize();
            if (!vertexLength || vertexLength % 6 || !indexLength || indexLength % 3) {
              missing++;
              continue;
            }
            geometryBytes += (vertexLength + indexLength) * 4;
            if (geometryBytes > MAX_GEOMETRY_BYTES) throw new Error('IFC geometry exceeds the 128 MiB preview limit.');
            const vertices = api.GetVertexArray(source.GetVertexData(), vertexLength);
            const indices = api.GetIndexArray(source.GetIndexData(), indexLength);
            if (!vertices.every(Number.isFinite) || indices.some(index => index >= vertexLength / 6)) {
              missing++;
              continue;
            }
            geometry.set(id, { vertices, indices });
          } finally {
            source.delete();
          }
        }
        const { x, y, z, w } = item.color;
        const color: [number, number, number, number] = [x, y, z, w];
        parts.push({ geometry: id, matrix: item.flatTransformation, color: item.hasColor && color.every(Number.isFinite) ? color : undefined });
      }
    } finally {
      (placed as typeof placed & { delete(): void }).delete();
    }
    if (parts.length) products.set(mesh.expressID, { ...makeProduct(mesh.expressID), parts });
  });

  if (!products.size) throw new Error('IFC has no supported solid or surface geometry.');
  const completed = new Map<number, number>();
  let incompleteTree = false;
  for (const product of [...products.values()]) {
    const branch = new Set<number>();
    let id: number | undefined = product.id;
    while (id && !completed.has(id)) {
      if (branch.has(id) || branch.size >= MAX_DEPTH || (products.size >= 50_000 && !products.has(id))) {
        incompleteTree = true;
        id = undefined;
        break;
      }
      branch.add(id);
      if (!products.has(id)) products.set(id, makeProduct(id));
      id = parents.get(id);
    }
    let depth = id ? completed.get(id) ?? 0 : 0;
    for (const child of [...branch].reverse()) {
      if (depth >= MAX_DEPTH) {
        incompleteTree = true;
        id = undefined;
        depth = 0;
      }
      products.get(child)!.parent = id;
      completed.set(child, ++depth);
      id = child;
    }
  }
  if (missing) warnings.push(`IFC omitted ${missing} invalid or unsupported mesh parts.`);
  if (incompleteTree) warnings.push('Some IFC spatial relationships were truncated.');
  return { schema: api.GetModelSchema(model), geometry, products: [...products.values()], warnings };
}

self.onmessage = async ({ data }: MessageEvent<IfcRequest>) => {
  try {
    const source = new Uint8Array(data.source);
    if (!new TextDecoder().decode(source.subarray(0, 1024)).trimStart().startsWith('ISO-10303-21;')) {
      throw new Error('Expected an IFC STEP physical file.');
    }
    const api = new IfcAPI();
    const url = await wasmUrl(data.wasm);
    await api.Init(() => url, true);
    const model = api.OpenModel(source, {
      COORDINATE_TO_ORIGIN: true,
      ALLOW_INCOMPATIBLE_SCHEMA_ALIASES: false,
      MEMORY_LIMIT: 256 * 1024 * 1024
    });
    if (model < 0 || !api.IsModelOpen(model)) throw new Error('WebIFC could not open this file or schema.');
    try {
      const drawing = readIfcDrawing(api, model);
      const buffers = [...drawing.geometry.values()].flatMap(item => [item.vertices.buffer, item.indices.buffer]);
      self.postMessage({ drawing }, { transfer: buffers });
    } finally {
      api.CloseModel(model);
    }
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
