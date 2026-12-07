import { getDocument as openDocument } from 'pdfjs-dist';
import type { DocumentInitParameters } from 'pdfjs-dist/types/src/display/api';

export {
  AbortException, AnnotationMode, GlobalWorkerOptions, normalizeUnicode, OPS,
  PagesMapper, PDFDataRangeTransport, PDFWorker, TextLayer
} from 'pdfjs-dist';

class PdfImageWasmFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    if (filename !== 'openjpeg.wasm' && filename !== 'jbig2.wasm') throw new Error('Unsupported PDF decoder asset.');
    const embedded = globalThis.document?.getElementById('filens-pdf-' + filename.slice(0, -5));
    const url = embedded ? 'data:application/wasm;base64,' + embedded.textContent
      : filename === 'openjpeg.wasm' ? new URL('pdfjs-dist/wasm/openjpeg.wasm', import.meta.url).href
      : new URL('pdfjs-dist/wasm/jbig2.wasm', import.meta.url).href;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`PDF decoder asset ${filename} is unavailable.`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

export function getDocument(options: DocumentInitParameters) {
  return openDocument({ ...options, WasmFactory: PdfImageWasmFactory });
}
