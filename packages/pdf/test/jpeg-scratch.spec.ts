// @vitest-environment node
import { beforeAll, expect, it } from 'vitest';
import { readPdfWorker } from '../../../scripts/pdf-worker-asset';
import { pdfDctJpeg } from './fixtures/document.mjs';

const encoded = Uint8Array.from(Buffer.from(pdfDctJpeg, 'hex'));
let createDecoder: (bytes: Uint8Array, sensitive: boolean, coefficients: Int16ArrayConstructor,
  pixels: Uint8ClampedArrayConstructor, imageDecoder?: unknown) => {
  decode(width: number, forceRGB?: boolean): Uint8ClampedArray;
  native(): Promise<unknown>;
};

beforeAll(async () => {
  const worker = (await readPdfWorker(false)).toString();
  const end = worker.indexOf('\nglobalThis.pdfjsWorker = {');
  expect(end).toBeGreaterThan(0);
  createDecoder = new Function('bytes', 'sensitive', 'Int16Array', 'Uint8ClampedArray', 'ImageDecoder',
    worker.slice(0, end).replaceAll('import.meta.url', 'undefined') + `
    const dict = new Dict({ filensDecodedBuffers: sensitive ? new PdfDecodedBuffers() : undefined });
    const decoder = new JpegStream(new Stream(bytes, 0, bytes.length, dict), bytes.length);
    return {
      decode(width, forceRGB = true) {
        decoder.drawWidth = width;
        decoder.drawHeight = 16;
        decoder.forceRGB = forceRGB;
        return decoder.decodeImage();
      },
      native() {
        JpegStream.setOptions({ isImageDecoderSupported: true });
        return decoder.getTransferableImage();
      }
    };
  `) as typeof createDecoder;
});

function capture<T extends Int16ArrayConstructor | Uint8ClampedArrayConstructor>(ArrayType: T, buffers: InstanceType<T>[]): T {
  return new Proxy(ArrayType, {
    construct(target, args) {
      const buffer = Reflect.construct(target, args) as InstanceType<T>;
      buffers.push(buffer);
      return buffer;
    }
  });
}

it.each([false, true])('clears JPEG scratch for protected input after decode failure=%s', fail => {
  const run = (sensitive: boolean) => {
    const coefficients: Int16Array[] = [], pixels: Uint8ClampedArray[] = [];
    const decoder = createDecoder(encoded.slice(), sensitive, capture(Int16Array, coefficients), capture(Uint8ClampedArray, pixels));
    coefficients.length = pixels.length = 0;
    if (fail) {
      expect(() => decoder.decode(-16)).toThrow(RangeError);
      return { coefficients, pixels };
    }
    const result = decoder.decode(16);
    return { coefficients, pixels: pixels.filter(buffer => buffer !== result), result };
  };
  const ordinary = run(false), sensitive = run(true);
  expect(ordinary.coefficients).toHaveLength(2);
  expect(ordinary.coefficients[0].some(value => value !== 0)).toBe(true);
  expect(sensitive.coefficients).toHaveLength(ordinary.coefficients.length);
  expect(sensitive.coefficients.every(buffer => buffer.every(value => value === 0))).toBe(true);
  if (!fail) {
    expect(ordinary.pixels[0].some(value => value !== 0)).toBe(true);
    expect(sensitive.pixels).toHaveLength(1);
    expect(sensitive.pixels[0].every(value => value === 0)).toBe(true);
    expect(sensitive.result).toEqual(ordinary.result);
    expect(sensitive.result?.[0]).toBe(45);
    expect(sensitive.result?.[45]).toBe(183);
  }
});

it('leaves a returned view of the linearized JPEG pixels available for painting', () => {
  const pixels: Uint8ClampedArray[] = [];
  const decoder = createDecoder(encoded.slice(), true, Int16Array, capture(Uint8ClampedArray, pixels));
  const result = decoder.decode(16, false);
  expect(result).toBe(pixels.at(-1));
  expect(result[0]).toBe(45);
  expect(result[15]).toBe(183);
});

it.each([false, true])('clears an owned native JPEG EXIF copy after decode failure=%s', async fail => {
  const bytes = encoded.slice();
  let copy: Uint8Array | undefined, closed = false;
  const image = {};
  class ImageDecoder {
    static async isTypeSupported() { return true; }
    constructor({ data }: { data: Uint8Array }) { copy = data; }
    async decode() {
      if (fail) throw new Error('JPEG decoder failed');
      return { image };
    }
    close() { closed = true; }
  }
  const decoder = createDecoder(bytes, true, Int16Array, Uint8ClampedArray, ImageDecoder);
  expect(await decoder.native()).toBe(fail ? null : image);
  expect(closed).toBe(true);
  expect(copy?.length).toBe(bytes.length);
  expect(copy?.buffer).not.toBe(bytes.buffer);
  expect(copy?.every(value => value === 0)).toBe(true);
  expect(bytes).toEqual(encoded);
});
