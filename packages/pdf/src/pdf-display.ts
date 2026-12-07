import { getDocument as openDocument } from 'pdfjs-dist';
import type { DocumentInitParameters } from 'pdfjs-dist/types/src/display/api';

export {
  AbortException, AnnotationMode, GlobalWorkerOptions, normalizeUnicode, OPS,
  PagesMapper, PDFDataRangeTransport, PDFWorker, TextLayer
} from 'pdfjs-dist';

class PdfImageWasmFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    if (filename !== 'openjpeg.wasm') throw new Error('Unsupported PDF decoder asset.');
    const embedded = globalThis.document?.getElementById('filens-pdf-openjpeg');
    const url = embedded ? 'data:application/wasm;base64,' + embedded.textContent
      : new URL('pdfjs-dist/wasm/openjpeg.wasm', import.meta.url).href;
    const response = await fetch(url);
    if (!response.ok) throw new Error('OpenJPEG decoder asset is unavailable.');
    return new Uint8Array(await response.arrayBuffer());
  }
}

export function getDocument(options: DocumentInitParameters) {
  return openDocument({ ...options, WasmFactory: PdfImageWasmFactory });
}
