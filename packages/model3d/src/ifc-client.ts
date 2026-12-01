/// <reference types="vite/client" />
import type { PreviewSource } from '@filens/core';
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Group, InterleavedBuffer,
  InterleavedBufferAttribute, Matrix4, Mesh, MeshStandardMaterial, MathUtils
} from 'three';
import IfcWorker from './ifc-worker.ts?worker';
import getIfcWasmUrl from 'web-ifc/web-ifc.wasm?ifc-url';
import { MAX_IFC_BYTES, type IfcDrawing, type IfcRequest } from './ifc-types';

function embeddedGzip(owner: Document, id: string): Uint8Array<ArrayBuffer> | undefined {
  const data = owner.getElementById(id)?.textContent;
  if (!data) return;
  const text = atob(data);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

function checkSize(bytes: number): void {
  if (bytes > MAX_IFC_BYTES) throw new Error('IFC exceeds the 96 MiB preview input limit.');
}

async function readSource(source: PreviewSource, owner: Document, signal: AbortSignal): Promise<ArrayBuffer> {
  if (typeof source === 'string') {
    const response = await fetch(new URL(source, owner.baseURI), { signal });
    try {
      if (!response.ok || !response.body) throw new Error(`Failed to load IFC source (${response.status}).`);
      checkSize(Number(response.headers.get('content-length')));
      const chunks: Uint8Array[] = [];
      let length = 0;
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          length += value.byteLength;
          checkSize(length);
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const result = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return result.buffer;
    } finally {
      void response.body?.cancel().catch(() => {});
    }
  }
  if (source instanceof Blob) {
    checkSize(source.size);
    return source.arrayBuffer();
  }
  checkSize(source.byteLength);
  return ArrayBuffer.isView(source) ? source.slice().buffer : source.slice(0);
}

async function loadDrawing(source: PreviewSource, owner: Document, signal: AbortSignal): Promise<IfcDrawing> {
  signal.throwIfAborted();
  const bytes = await readSource(source, owner, signal);
  signal.throwIfAborted();
  let workerUrl: string | undefined;
  try {
    const workerGzip = embeddedGzip(owner, 'filens-ifc-worker-gzip');
    const wasmGzip = embeddedGzip(owner, 'filens-ifc-wasm-gzip');
    if ((!workerGzip || !wasmGzip) && (/^(blob|data):/.test(import.meta.url) || owner.location?.protocol === 'file:')) {
      throw new Error('IFC preview needs its worker and WASM assets. Use filens preview FILE --mode serve or deploy the preview assets over HTTP(S).');
    }
    if (workerGzip) {
      const stream = new Response(workerGzip).body!.pipeThrough(new DecompressionStream('gzip'));
      const script = await new Response(stream, { headers: { 'Content-Type': 'text/javascript' } }).blob();
      signal.throwIfAborted();
      workerUrl = URL.createObjectURL(script);
    }
    const request: IfcRequest = {
      source: bytes,
      wasm: wasmGzip ?? getIfcWasmUrl()
    };
    return await new Promise<IfcDrawing>((resolve, reject) => {
      const worker = workerUrl ? new Worker(workerUrl) : new IfcWorker();
      const finish = (drawing?: IfcDrawing, error?: unknown) => {
        signal.removeEventListener('abort', abort);
        clearTimeout(timer);
        worker.terminate();
        if (drawing) resolve(drawing);
        else reject(error);
      };
      const abort = () => finish(undefined, signal.reason);
      const timer = setTimeout(() => finish(undefined, new Error('IFC rendering exceeded its preview time limit.')), 60_000);
      signal.addEventListener('abort', abort, { once: true });
      worker.onmessage = ({ data }) => finish(data.drawing, new Error(data.error || 'Invalid IFC worker reply.'));
      worker.onerror = () => finish(undefined, new Error('The IFC preview worker could not be loaded or stopped unexpectedly.'));
      worker.onmessageerror = () => finish(undefined, new Error('The IFC preview worker returned an invalid response.'));
      try { worker.postMessage(request, wasmGzip ? [bytes, wasmGzip.buffer] : [bytes]); }
      catch (error) { finish(undefined, error); }
    });
  } finally {
    if (workerUrl) URL.revokeObjectURL(workerUrl);
  }
}

export async function loadIfcObject(source: PreviewSource, owner: Document, signal: AbortSignal) {
  const drawing = await loadDrawing(source, owner, signal);
  signal.throwIfAborted();
  const root = new Group();
  root.name = drawing.schema;
  const geometry = new Map<number, BufferGeometry>();
  const materials = new Map<string, MeshStandardMaterial>();
  const groups = new Map(drawing.products.map(product => [product.id, new Group()]));
  const transform = new Matrix4();
  for (const product of drawing.products) {
    const group = groups.get(product.id)!;
    group.name = product.name;
    const parent = product.parent === undefined ? root : groups.get(product.parent)!;
    parent.add(group);
    for (const part of product.parts) {
      let meshGeometry = geometry.get(part.geometry);
      if (!meshGeometry) {
        const shape = drawing.geometry.get(part.geometry)!;
        const interleaved = new InterleavedBuffer(shape.vertices, 6);
        meshGeometry = new BufferGeometry();
        meshGeometry.setAttribute('position', new InterleavedBufferAttribute(interleaved, 3, 0));
        meshGeometry.setAttribute('normal', new InterleavedBufferAttribute(interleaved, 3, 3));
        meshGeometry.setIndex(new BufferAttribute(shape.indices, 1));
        geometry.set(part.geometry, meshGeometry);
      }
      const [r, g, b, a] = part.color ?? [0.62, 0.69, 0.75, 1];
      const opacity = MathUtils.clamp(a, 0, 1);
      const key = [r, g, b, opacity].join(',');
      let material = materials.get(key);
      if (!material) {
        material = new MeshStandardMaterial({ color: new Color(r, g, b), opacity,
          transparent: opacity < 1, depthWrite: opacity === 1, side: DoubleSide });
        materials.set(key, material);
      }
      const mesh = new Mesh(meshGeometry, material);
      mesh.applyMatrix4(transform.fromArray(part.matrix));
      group.add(mesh);
    }
  }
  return { object: root, warnings: drawing.warnings };
}
