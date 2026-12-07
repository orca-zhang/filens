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

const pdfCMapBase = () => new URL('pdfjs-dist/cmaps/LICENSE', import.meta.url).href;
const pdfStandardFontBase = () => new URL('pdfjs-dist/standard_fonts/LICENSE_FOXIT', import.meta.url).href;

async function readPdfFontAsset(id: string, source: () => URL, signal?: AbortSignal) {
  const embedded = globalThis.document?.getElementById('filens-pdf-' + id);
  const url = embedded ? 'data:application/octet-stream;base64,' + embedded.textContent : source();
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`PDF font asset ${id} is unavailable.`);
  return new Uint8Array(await response.arrayBuffer());
}

export function getDocument(options: DocumentInitParameters, signal?: AbortSignal) {
  class PdfCMapReaderFactory {
    async fetch({ name }: { name: string }) {
      if (!/^[a-z0-9-]+$/i.test(name)) throw new Error('Unsupported PDF character map.');
      const cMapData = await readPdfFontAsset('cmap-' + name, () => new URL(name + '.bcmap', pdfCMapBase()), signal);
      return { cMapData, isCompressed: true };
    }
  }
  class PdfStandardFontDataFactory {
    fetch({ filename }: { filename: string }) {
      if (!/^Foxit(?:Dingbats|Symbol)\.pfb$/.test(filename)) throw new Error('Unsupported PDF standard font.');
      return readPdfFontAsset('font-' + filename.slice(0, -4), () => new URL(filename, pdfStandardFontBase()), signal);
    }
  }
  return openDocument({ ...(pdfCMapBase && !options.cMapUrl && { CMapReaderFactory: PdfCMapReaderFactory }),
    ...(pdfStandardFontBase && !options.standardFontDataUrl && { StandardFontDataFactory: PdfStandardFontDataFactory }),
    ...options, WasmFactory: PdfImageWasmFactory });
}
