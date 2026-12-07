import { getDocument as openDocument } from 'pdfjs-dist';
import type { DocumentInitParameters } from 'pdfjs-dist/types/src/display/api';

export {
  AbortException, AnnotationMode, GlobalWorkerOptions, normalizeUnicode, OPS,
  PagesMapper, PDFDataRangeTransport, PDFWorker, TextLayer
} from 'pdfjs-dist';

class PdfImageWasmFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const embedded = globalThis.document?.getElementById('filens-pdf-' + filename.slice(0, -5));
    let source: () => string;
    switch (filename) {
      case 'openjpeg.wasm': source = () => new URL('pdfjs-dist/wasm/openjpeg.wasm', import.meta.url).href; break;
      case 'jbig2.wasm': source = () => new URL('pdfjs-dist/wasm/jbig2.wasm', import.meta.url).href; break;
      case 'qcms_bg.wasm': source = () => new URL('pdfjs-dist/wasm/qcms_bg.wasm', import.meta.url).href; break;
      default: throw new Error('Unsupported PDF decoder asset.');
    }
    const url = embedded ? 'data:application/wasm;base64,' + embedded.textContent : source();
    const response = await fetch(url);
    if (!response.ok) throw new Error(`PDF decoder asset ${filename} is unavailable.`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

export function getDocument(options: DocumentInitParameters) {
  return openDocument({ ...options, WasmFactory: PdfImageWasmFactory });
}
