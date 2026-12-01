export const MAX_IFC_BYTES = 96 * 1024 * 1024;

export interface IfcRequest {
  source: ArrayBuffer;
  wasm: string | Uint8Array<ArrayBuffer>;
}

export interface IfcGeometryData {
  vertices: Float32Array;
  indices: Uint32Array;
}

export interface IfcProduct {
  id: number;
  name: string;
  parent?: number;
  parts: {
    geometry: number;
    matrix: number[];
    color?: [number, number, number, number];
  }[];
}

export interface IfcDrawing {
  schema: string;
  geometry: Map<number, IfcGeometryData>;
  products: IfcProduct[];
  warnings: string[];
}
