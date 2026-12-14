import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { minify } from 'terser';
import type { Plugin } from 'vite';

const workerEntry = 'pdfjs-dist/build/pdf.worker.min.mjs';
const workerName = 'pdf.worker.min.mjs';
const developmentName = 'filens-pdf.worker.mjs';
const require = createRequire(import.meta.url);

export function isPdfWorker(file: string): boolean {
  return file.replaceAll('\\', '/').endsWith('/' + workerEntry);
}

export async function readPdfWorker(minified: boolean, { readOnly = false } = {}): Promise<Buffer> {
  const [upstream, storage, rangeRequests, pageRefs, xrefEntries] = await Promise.all([
    readFile(require.resolve('pdfjs-dist/build/pdf.worker.mjs'), 'utf8'),
    readFile(new URL('../packages/pdf/src/range-bytes.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../packages/pdf/src/range-requests.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../packages/pdf/src/page-refs.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../packages/pdf/src/xref-entries.mjs', import.meta.url), 'utf8')
  ]);
  let source = patchRangeStorage(patchStreamCancellation(upstream), storage);
  source = patchContentStreams(source);
  source = patchRangeRequests(source, rangeRequests);
  source = replace(source, '    this._reader.cancel(reason);', '    this._reader.cancel(reason).catch(() => {});', 2);
  source = patchTextRanges(source, pageRefs);
  source = patchPageLookupRanges(source);
  source = patchPageFontRanges(source);
  source = patchTextResourceRanges(source);
  source = patchPaintResourceRanges(source);
  source = patchColorSpaceRanges(source);
  source = patchNavigationRanges(source);
  source = patchOptionalContentRanges(source);
  source = patchOperatorRanges(source);
  source = patchGlobalImageCache(source);
  source = patchAnnotationRanges(source);
  source = patchAttachments(source);
  source = patchObjectStreamRanges(source);
  source = patchXRefEntries(source, xrefEntries);
  source = patchEncryptionDiagnostics(source);
  source = patchEncryptionScratch(source);
  source = patchDecodedStorage(source);
  source = patchWorkerMeshStorage(source);
  source = patchProtectedWorkerInput(source);
  source = patchImageCodecLoading(source);
  source = patchIccLoading(source);
  source = patchStandardSymbolFonts(source);
  source = replace(source, '        fingerprints,\n        htmlForXfa\n',
    '        fingerprints,\n        filensEncrypted: Boolean(pdfManager.pdfDocument.xref.encrypt),\n        filensOpenAction: pdfManager.pdfDocument.catalog.hasFilensOpenAction,\n        filensPageLabels: pdfManager.pdfDocument.catalog.hasFilensPageLabels,\n        htmlForXfa\n');
  if (readOnly) {
    // The standalone preview reads PDFs and attachments without generating edited PDFs.
    const start = source.indexOf('    handler.on("ExtractPages",');
    const end = source.indexOf('    handler.on("GetOperatorList",', start);
    const handlers = [...source.slice(start, end).matchAll(/^    handler\.on\("([^"]+)"/gm)].map(match => match[1]);
    if (start < 0 || end < 0 || handlers.join(',') !== 'ExtractPages,SaveDocument') {
      throw new Error('PDF.js changed its document editing handlers.');
    }
    source = source.slice(0, start) + source.slice(end);
  }
  if (!minified) return Buffer.from(source);
  const { code } = await minify(source, {
    module: true, ecma: 2020, format: { comments: /@license|@licstart|@preserve|^!|pdfjsVersion/ }
  });
  return Buffer.from(code!);
}

function patchStandardSymbolFonts(source: string): string {
  source = replace(source, '    this.psName = null;', '    this.psName = null;\n    this.isInternalFont = properties.isInternalFont === true;');
  source = replace(source, '    const fontData = this.font.exportData();', `    const fontData = this.font.exportData();
    if (this.font.isInternalFont) (fontData.extra ??= {}).isInternalFont = true;`);
  return replace(source, `    const glyphsUnicodeMap = getGlyphsUnicode();
    for (const charcode in encoding) {
      let glyphName = encoding[charcode];
      if (glyphName === "") {
        continue;
      }
      let unicode = glyphsUnicodeMap[glyphName];`, `    const glyphsUnicodeMap = getGlyphsUnicode();
    const dingbats = properties.defaultEncoding === ZapfDingbatsEncoding || getStandardFontName(properties.name) === "ZapfDingbats"
      ? getDingbatsGlyphsUnicode() : null;
    for (const charcode in encoding) {
      let glyphName = encoding[charcode];
      if (glyphName === "") {
        continue;
      }
      let unicode = dingbats?.[glyphName] ?? glyphsUnicodeMap[glyphName];`);
}

function patchStreamCancellation(source: string): string {
  // A close or error can already be in flight when the reader cancels.
  source = replace(source, `      case StreamKind.CANCEL:
        if (!streamSink) {
          break;
        }
        const dataReason = wrapReason(data.reason);
        Promise.try(streamSink.onCancel || onFn, dataReason)`, `      case StreamKind.CANCEL:
        const dataReason = wrapReason(data.reason);
        Promise.try(streamSink?.onCancel || onFn, dataReason)`);
  return replace(source, '        streamSink.sinkCapability.reject(dataReason);',
    '        if (!streamSink) break;\n        streamSink.sinkCapability.reject(dataReason);');
}

function patchGlobalImageCache(source: string): string {
  const start = source.indexOf('class GlobalImageCache {');
  const end = source.indexOf('\n}\n', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its shared image cache.');
  const original = source.slice(start, end + 2);
  const size = original.indexOf('  get #byteSize() {');
  const sizeEnd = original.indexOf('  get #cacheLimitReached() {', size);
  const admission = original.indexOf('  shouldCache(ref, pageIndex) {');
  const admissionEnd = original.indexOf('  addDecodeFailed(ref) {', admission);
  const lookup = original.indexOf('  getData(ref, pageIndex) {', admissionEnd);
  const lookupEnd = original.indexOf('  setData(ref, data) {', lookup);
  if (size < 0 || sizeEnd < 0 || admission < 0 || admissionEnd < 0 || lookup < 0 || lookupEnd < 0) {
    throw new Error('PDF.js changed its shared image cache.');
  }
  let cache = replace(original, original.slice(lookup, lookupEnd), `  getData(ref) {
    return this._refCache.get(ref) === -1 ? this._imageCache.get(ref) ?? null : null;
  }
`);
  cache = replace(cache, original.slice(admission, admissionEnd), `  shouldCache(ref, pageIndex) {
    const firstPage = this._refCache.get(ref);
    if (firstPage === undefined) {
      this._refCache.put(ref, pageIndex);
      return false;
    }
    if (firstPage === pageIndex) return false;
    // A second distinct page permanently qualifies this reference for sharing.
    if (firstPage !== -1) this._refCache.put(ref, -1);
    return this._imageCache.has(ref) || !this.#cacheLimitReached;
  }
`);
  cache = replace(cache, '  static NUM_PAGES_THRESHOLD = 2;\n', '');
  // Decodes and local image copies both publish their size through addByteSize.
  cache = replace(cache, original.slice(size, sizeEnd), '  #byteSize = 0;\n');
  cache = replace(cache, '    imageData.byteSize = byteSize;',
    '    imageData.byteSize = byteSize;\n    this.#byteSize += byteSize;');
  cache = replace(cache, '    this._imageCache.put(ref, data);',
    '    this._imageCache.put(ref, data);\n    this.#byteSize += data.byteSize;');
  cache = replace(cache, '    this._imageCache.clear();', '    this._imageCache.clear();\n    this.#byteSize = 0;');
  source = replace(source, original, cache);
  return replace(source, 'self.globalImageCache.getData(xobj, self.pageIndex)', 'self.globalImageCache.getData(xobj)', 2);
}

function patchEncryptionDiagnostics(source: string): string {
  source = replace(source, `    if (!isName(filter, "Standard")) {
      throw new FormatError("unknown encryption method");
    }`, `    if (!(filter instanceof Name)) {
      throw new InvalidPDFException("The PDF encryption metadata is damaged.");
    }
    if (filter.name === "Adobe.PubSec") {
      throw new FormatError("This PDF uses certificate-based encryption and requires the recipient's private key.");
    }
    if (filter.name === "EBX_HANDLER") {
      throw new FormatError("This PDF uses digital rights management and requires an authorized PDF application.");
    }
    if (filter.name !== "Standard") {
      throw new FormatError("This PDF uses an unsupported security handler.");
    }`);
  source = replace(source, `    if (!Number.isInteger(algorithm) || algorithm !== 1 && algorithm !== 2 && algorithm !== 4 && algorithm !== 5) {
      throw new FormatError("unsupported encryption algorithm");
    }`, `    if (!Number.isInteger(algorithm)) {
      throw new InvalidPDFException("The PDF encryption metadata is damaged.");
    }
    if (algorithm !== 1 && algorithm !== 2 && algorithm !== 4 && algorithm !== 5) {
      throw new FormatError("This PDF uses an unsupported encryption algorithm.");
    }`);
  return replace(source, `    const ownerBytes = stringToBytes(dict.get("O")),
      userBytes = stringToBytes(dict.get("U"));`, `    const owner = dict.get("O"), user = dict.get("U");
    const ownerLength = algorithm === 5 ? 48 : 32;
    const userLength = algorithm === 5 ? 48 : dict.get("R") >= 3 ? 16 : 32;
    if (typeof owner !== "string" || owner.length < ownerLength ||
        typeof user !== "string" || user.length < userLength) {
      throw new InvalidPDFException("The PDF encryption metadata is damaged.");
    }
    const ownerBytes = stringToBytes(owner), userBytes = stringToBytes(user);`);
}

function patchEncryptionScratch(source: string): string {
  source = patchSharedPdfCipherTables(source);
  source = replace(source, 'class ARCFourCipher {', `function clearPdfCryptoBytes(bytes) {
  if (bytes) new Uint8Array(bytes.buffer).fill(0);
}
function clearPdfCipher(cipher) {
  cipher._key?.fill(0);
  cipher.s?.fill(0);
}
class ARCFourCipher {`);
  source = replace(source, '    chunk = decrypt(chunk, !hasMoreData);', `    const input = chunk;
    chunk = decrypt(input, !hasMoreData);`);
  source = replace(source, '    buffer.set(chunk, bufferLength);\n    this.bufferLength = newLength;\n  }\n  getOriginalStream()', `    buffer.set(chunk, bufferLength);
    // Identity filters return the borrowed source view.
    if (chunk !== input) chunk.fill(0);
    this.bufferLength = newLength;
  }
  getOriginalStream()`);
  source = replace(source, '      output.set(result[i], j);\n    }\n    return output;\n  }\n  decryptBlock(data, finalize, iv', `      output.set(result[i], j);
      clearPdfCryptoBytes(result[i]);
    }
    return output;
  }
  decryptBlock(data, finalize, iv`);
  source = replace(source, `      return cipher.decryptBlock(data, finalize);
    });
  }
  decryptString(s) {
    const cipher = new this.StringCipherConstructor();
    let data = stringToBytes(s);
    data = cipher.decryptBlock(data, true);
    return bytesToString(data);`, `      try {
        return cipher.decryptBlock(data, finalize);
      } finally {
        if (finalize) clearPdfCipher(cipher);
      }
    });
  }
  decryptString(s) {
    const cipher = new this.StringCipherConstructor();
    const input = stringToBytes(s);
    let data;
    try {
      data = cipher.decryptBlock(input, true);
      return bytesToString(data);
    } finally {
      input.fill(0);
      data?.fill(0);
      clearPdfCipher(cipher);
    }`);

  for (const [password, context] of [['owner', 'userBytes'], ['user', '[]']]) {
    source = replace(source, `    const result = this._hash(password, hashData, ${context});
    return isArrayEqual(result, ${password}Password);`, `    let result;
    try {
      result = this._hash(password, hashData, ${context});
      return isArrayEqual(result, ${password}Password);
    } finally {
      hashData.fill(0);
      clearPdfCryptoBytes(result);
    }`);
    source = replace(source, `    const key = this._hash(password, hashData, ${context});
    const cipher = new AES256Cipher(key);
    return cipher.decryptBlock(${password}Encryption, false, new Uint8Array(16));`, `    let key, cipher;
    try {
      key = this._hash(password, hashData, ${context});
      cipher = new AES256Cipher(key);
      return cipher.decryptBlock(${password}Encryption, false, new Uint8Array(16));
    } finally {
      hashData.fill(0);
      clearPdfCryptoBytes(key);
      if (cipher) clearPdfCipher(cipher);
    }`);
  }
  source = replace(source, '    let e = [0];\n    let i = 0;', '    let e = new Uint8Array(1);\n    let i = 0;');
  source = replace(source, `      const cipher = new AES128Cipher(k.subarray(0, 16));
      e = cipher.encrypt(k1, k.subarray(16, 32));
      const remainder = Math.sumPrecise(e.slice(0, 16)) % 3;`, `      combinedArray.fill(0);
      const cipher = new AES128Cipher(k.subarray(0, 16));
      e.fill(0);
      try {
        e = cipher.encrypt(k1, k.subarray(16, 32));
      } finally {
        k.fill(0);
        k1.fill(0);
        clearPdfCipher(cipher);
      }
      const remainder = Math.sumPrecise(e.subarray(0, 16)) % 3;`);
  source = replace(source, '    return k.subarray(0, 32);', '    e.fill(0);\n    return k.subarray(0, 32);');
  source = replace(source, '    let hash = calculateMD5(hashData, 0, i);',
    '    let hash = calculateMD5(hashData, 0, i);\n    hashData.fill(0);', 2);
  for (const length of ['keyLengthInBytes', 'hash.length']) {
    source = replace(source, `        hash = calculateMD5(hash, 0, ${length});`, `        const next = calculateMD5(hash, 0, ${length});
        hash.fill(0);
        hash = next;`);
  }
  source = replace(source, '      checkData = cipher.encryptBlock(calculateMD5(hashData, 0, i));',
    '      checkData = cipher.encryptBlock(calculateMD5(hashData, 0, i));\n      clearPdfCipher(cipher);');
  source = replace(source, `        checkData = cipher.encryptBlock(checkData);
      }`, `        const next = cipher.encryptBlock(checkData);
        checkData.fill(0);
        checkData = next;
        clearPdfCipher(cipher);
      }
      derivedKey.fill(0);`);
  source = replace(source, `      checkData = cipher.encryptBlock(CipherTransformFactory._defaultPasswordBytes);
    }
    return checkData.every((data, k) => userPassword[k] === data) ? encryptionKey : null;`, `      checkData = cipher.encryptBlock(CipherTransformFactory._defaultPasswordBytes);
      clearPdfCipher(cipher);
    }
    const valid = checkData.every((data, k) => userPassword[k] === data);
    checkData.fill(0);
    if (!valid) hash.fill(0);
    return valid ? encryptionKey : null;`);
  source = replace(source, `        userPassword = cipher.encryptBlock(userPassword);
      }
    } else {
      cipher = new ARCFourCipher(hash.subarray(0, keyLengthInBytes));
      userPassword = cipher.encryptBlock(ownerPassword);
    }
    return userPassword;`, `        const next = cipher.encryptBlock(userPassword);
        if (userPassword !== ownerPassword) userPassword.fill(0);
        userPassword = next;
        clearPdfCipher(cipher);
      }
      derivedKey.fill(0);
    } else {
      cipher = new ARCFourCipher(hash.subarray(0, keyLengthInBytes));
      userPassword = cipher.encryptBlock(ownerPassword);
      clearPdfCipher(cipher);
    }
    hash.fill(0);
    return userPassword;`);
  source = replace(source, '    const hash = calculateMD5(key, 0, i);',
    '    const hash = calculateMD5(key, 0, i);\n    key.fill(0);');
  source = replace(source, '      this.encryptionKey.set(encryptionKey);',
    '      this.encryptionKey.set(encryptionKey);\n      clearPdfCryptoBytes(encryptionKey);');
  source = replace(source, `      const decodedPassword = this.#decodeUserPassword(passwordBytes, ownerPassword, revision, keyLength);
      encryptionKey = this.#prepareKeyData(fileIdBytes, decodedPassword, ownerPassword, userPassword, flags, revision, keyLength, encryptMetadata);`, `      const decodedPassword = this.#decodeUserPassword(passwordBytes, ownerPassword, revision, keyLength);
      try {
        encryptionKey = this.#prepareKeyData(fileIdBytes, decodedPassword, ownerPassword, userPassword, flags, revision, keyLength, encryptMetadata);
      } finally {
        decodedPassword.fill(0);
      }`);
  const derivation = /    let encryptionKey;\n(    if \(algorithm !== 5\) \{[\s\S]+?)\n    if \(algorithm === 4 && encryptionKey.length < 16\) \{/.exec(source);
  if (!derivation) throw new Error('PDF.js changed its document key derivation.');
  source = replace(source, derivation[1], `    try {
${derivation[1].replace(/^/gm, '  ')}
    } finally {
      passwordBytes?.fill(0);
    }`);
  const key = /    if \(algorithm === 4 && encryptionKey.length < 16\) \{[\s\S]+?\n    \}/.exec(source)?.[0];
  const filters = /    if \(algorithm >= 4\) \{\n      const cf = dict.get\("CF"\);[\s\S]+?\n    \}/.exec(source)?.[0];
  if (!key || !filters) throw new Error('PDF.js changed its encryption key initialization.');
  // The crypt filter dictionary can need another range even after the password validates.
  source = replace(source, key + ' else {\n      this.encryptionKey = encryptionKey;\n    }\n' + filters, `    try {
${filters.replace(/^/gm, '  ')}
    } catch (error) {
      clearPdfCryptoBytes(encryptionKey);
      throw error;
    }
${key} else {
      this.encryptionKey = encryptionKey;
    }`);
  source = patchPdfHashScratch(source);
  return replace(source, '      this.encrypt = new CipherTransformFactory(encrypt, fileId, this.pdfManager.password);', `      const factory = new CipherTransformFactory(encrypt, fileId, this.pdfManager.password);
      clearPdfCryptoBytes(this.encrypt?.encryptionKey);
      this.encrypt = factory;`);
}

function patchPdfHashScratch(source: string): string {
  source = replace(source, 'function calculateMD5(data, offset, length) {',
    'function calculateMD5(data, offset, length, sensitive) {');
  source = replace(source, '  return new Uint8Array([h0 & 0xFF, h0 >> 8', `  if (sensitive) {
    padded.fill(0);
    w.fill(0);
  }
  return new Uint8Array([h0 & 0xFF, h0 >> 8`);
  const start = source.indexOf('class CipherTransformFactory {'), end = source.indexOf('class XRef {', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its MD5 password operations.');
  const crypto = source.slice(start, end);
  const sensitive = crypto.replaceAll(/\bcalculateMD5\([^()\n]+\)/g, call => call.slice(0, -1) + ', true)');
  source = replace(source, crypto, sensitive);
  source = replace(source, '  return new Uint8Array([h0 >> 24 & 0xFF, h0 >> 16', `  padded.fill(0);
  w.fill(0);
  return new Uint8Array([h0 >> 24 & 0xFF, h0 >> 16`);
  return replace(source, '  return result;\n}\nfunction calculateSHA384(', `  padded.fill(0);
  for (const word of w) word.high = word.low = 0;
  return result;
}
function calculateSHA384(`);
}

function patchSharedPdfCipherTables(source: string): string {
  const start = source.indexOf('class AESBaseCipher {'), end = source.indexOf('class PDFBase {', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its AES classes.');
  const classes = source.slice(start, end);
  const inverse = /^  _inv_s = new Uint8Array\(.+\);$/m.exec(classes)?.[0];
  const mix = /^  _mix = new Uint32Array\(.+\);$/m.exec(classes)?.[0];
  const rounds = /^  _rcon = new Uint8Array\(\[([^\]]+)\]\);$/m.exec(classes);
  if (!inverse || !mix || !rounds) throw new Error('PDF.js changed its AES tables.');
  let shared = replace(classes, inverse, `  static _inv_s = new Uint8Array(256);
  static {
    this._s.forEach((value, index) => { this._inv_s[value] = index; });
  }`);
  // Build the inverse MixColumns table from multiplication by 2 in GF(2^8).
  shared = replace(shared, mix + '\n  _mixCol = new Uint8Array(256).map((_, i) => i < 128 ? i << 1 : i << 1 ^ 0x1b);',
    `  static _mixCol = new Uint8Array(256).map((_, i) => i < 128 ? i << 1 : i << 1 ^ 0x1b);
  static _mix = new Uint32Array(256).map((_, i) => {
    const x = this._mixCol[i], y = this._mixCol[x], z = this._mixCol[y];
    return (x ^ y ^ z) << 24 | (i ^ z) << 16 | (i ^ y ^ z) << 8 | (i ^ x ^ z);
  });`);
  shared = replace(shared, '  _s = new Uint8Array(', '  static _s = new Uint8Array(');
  shared = replace(shared, rounds[0], `  static _rcon = new Uint8Array([${rounds[1].split(',').slice(0, 11).join(',')}]);`);
  shared = replace(shared, '    const rcon = this._rcon;', '    const rcon = AES128Cipher._rcon;');
  shared = shared.replaceAll(/\bthis\.(_s|_inv_s|_mix|_mixCol)\b/g, 'AESBaseCipher.$1');
  return source.slice(0, start) + shared + source.slice(end);
}

export function pdfWorkerAsset(): Plugin {
  let developmentUrl = '';
  let source: Promise<Buffer> | undefined;
  return {
    name: 'filens-pdf-worker',
    enforce: 'pre',
    configureServer(server) {
      developmentUrl = server.config.base + developmentName;
      server.middlewares.use(async (request, response, next) => {
        if (request.url?.split('?', 1)[0] !== developmentUrl) return next();
        try {
          const bytes = await (source ??= readPdfWorker(false));
          response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
          response.end(bytes);
        } catch (error) { next(error); }
      });
    },
    async load(id) {
      if (!id.endsWith('?url') || !isPdfWorker(id.slice(0, -4))) return;
      if (developmentUrl) return `export default ${JSON.stringify(developmentUrl)};`;
      const reference = this.emitFile({ type: 'asset', name: workerName, source: await (source ??= readPdfWorker(true)) });
      return `export default import.meta.ROLLUP_FILE_URL_${reference};`;
    }
  };
}

export async function readPdfAssetNotices(includeFontAssets = true): Promise<string> {
  const files = ['LICENSE_OPENJPEG', 'LICENSE_PDFJS_OPENJPEG', 'LICENSE_JBIG2', 'LICENSE_PDFJS_JBIG2',
    'LICENSE_QCMS', 'LICENSE_PDFJS_QCMS'].map(name => `pdfjs-dist/wasm/${name}`);
  if (includeFontAssets) files.push('pdfjs-dist/cmaps/LICENSE', 'pdfjs-dist/standard_fonts/LICENSE_FOXIT');
  const notices = await Promise.all(files.map(name => readFile(require.resolve(name), 'utf8')));
  return notices.join('\n\n');
}

export function pdfAssets({ includeFontAssets = true } = {}): Plugin {
  return {
    name: 'filens-pdf-assets', enforce: 'pre', apply: 'build',
    async transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith('/pdf/src/pdf-display.ts')) return;
      for (const file of ['openjpeg.wasm', 'jbig2.wasm', 'qcms_bg.wasm']) {
        const resource = `pdfjs-dist/wasm/${file}`;
        const bytes = await readFile(require.resolve(resource));
        const reference = this.emitFile({ type: 'asset', fileName: `pdf/${file}`, source: bytes });
        code = replace(code, `new URL('${resource}', import.meta.url).href`, `import.meta.ROLLUP_FILE_URL_${reference}`);
      }
      const mapLicense = 'pdfjs-dist/cmaps/LICENSE';
      const mapUrl = `new URL('${mapLicense}', import.meta.url).href`;
      const fontLicense = 'pdfjs-dist/standard_fonts/LICENSE_FOXIT';
      const fontUrl = `new URL('${fontLicense}', import.meta.url).href`;
      if (includeFontAssets) {
        const licensePath = require.resolve(mapLicense);
        const directory = dirname(licensePath);
        for (const file of (await readdir(directory)).sort()) {
          if (/^[a-z0-9-]+\.bcmap$/i.test(file)) {
            this.emitFile({ type: 'asset', fileName: `pdf/cmaps/${file}`, source: await readFile(join(directory, file)) });
          }
        }
        const license = this.emitFile({ type: 'asset', fileName: 'pdf/cmaps/LICENSE', source: await readFile(licensePath) });
        code = replace(code, mapUrl, `import.meta.ROLLUP_FILE_URL_${license}`);
        for (const file of ['FoxitDingbats.pfb', 'FoxitSymbol.pfb', 'LICENSE_FOXIT']) {
          const reference = this.emitFile({ type: 'asset', fileName: `pdf/standard_fonts/${file}`,
            source: await readFile(require.resolve(`pdfjs-dist/standard_fonts/${file}`)) });
          if (file === 'LICENSE_FOXIT') code = replace(code, fontUrl, `import.meta.ROLLUP_FILE_URL_${reference}`);
        }
      } else {
        // The offline mobile SDKs have a separate compressed-size ceiling.
        code = replace(code, '() => ' + mapUrl, 'undefined');
        code = replace(code, '() => ' + fontUrl, 'undefined');
      }
      this.emitFile({ type: 'asset', fileName: 'pdf/THIRD-PARTY-NOTICES.txt', source: await readPdfAssetNotices(includeFontAssets) });
      return { code, map: null };
    }
  };
}

export function pdfDocumentPages({ browserOnly = false } = {}): Plugin {
  return {
    name: 'filens-pdf-document-pages',
    enforce: 'pre',
    config: () => ({ optimizeDeps: { exclude: ['pdfjs-dist'] } }),
    transform(code, id) {
      if (!id.split('?')[0].replaceAll('\\', '/').endsWith('/pdfjs-dist/build/pdf.mjs')) return;
      if (browserOnly) {
        // The browser bundle can discard PDF.js's Node stream and factory implementations.
        code = replace(code, 'const isNodeJS = typeof process === "object" && process + "" === "[object process]" && !process.versions.nw && !(process.versions.electron && process.type && process.type !== "browser");',
          'const isNodeJS = false;');
      }
      // The display module is imported privately by the preview and uses ES exports.
      const globals = /\{\n  globalThis\._pdfjsTestingUtils = \{[\s\S]*?\n\}\nglobalThis\.pdfjsLib = \{[\s\S]*?\n\};/.exec(code)?.[0];
      if (!globals) throw new Error('PDF.js changed its display globals.');
      code = replace(code, globals, '');
      const mapper = /class PagesMapper \{[\s\S]*?\n\}/.exec(code)?.[0];
      if (!mapper) throw new Error('PDF.js changed its page mapper.');
      // Each transport owns its page count, mapping and cache listener.
      let source = replace(code, mapper, mapper.replace(/^  static (#\w+)/gm, '  $1').replaceAll('PagesMapper.#', 'this.#'));
      source = replace(source, '  const docParams = {\n    docId,',
        '  const docParams = {\n    docId,\n    filensSensitive: src.filensSensitive === true,');
      // Transfer the snapshot once the display has a transport that can terminate the document.
      source = replace(source, '    data,\n    password,\n    disableAutoFetch,', '    password,\n    disableAutoFetch,');
      source = replace(source, 'sendWithPromise("GetDocRequest", docParams, data ? [data.buffer] : null)',
        'sendWithPromise("GetDocRequest", docParams)');
      source = replace(source, 'messageHandler.send("Ready", null);',
        'messageHandler.send("Ready", data, data ? [data.buffer] : undefined);');
      source = replace(source, '  #pagesMapper = PagesMapper.instance;\n  constructor(pageIndex,',
        '  get #pagesMapper() { return this._transport.pagesMapper; }\n  constructor(pageIndex,');
      source = replace(source, '  #pagesMapper = PagesMapper.instance;\n  constructor(messageHandler,',
        '  #pagesMapper = new PagesMapper();\n  get pagesMapper() { return this.#pagesMapper; }\n  constructor(messageHandler,');
      source = patchStreamCancellation(source);
      source = patchDisplayOptionalContent(source);
      source = patchDisplayRenderCleanup(source);
      source = patchDisplayTeardown(source);
      return '/*! FiLens modification: document-local page state, offscreen proxy release and range cleanup. */\n'
        + patchSoftMasks(patchPageProxies(patchHttpRangeResponses(patchDisplayRangeCleanup(source))));
    }
  };
}

const pdfMeshStorage = `function clearPdfBuffer(buffer) {
  if (buffer?.byteLength) new Uint8Array(buffer).fill(0);
}
function pdfMeshBuffers(mesh) {
  const buffers = new Set([mesh[2].buffer, mesh[3].buffer]);
  for (const { coords, colors } of mesh[4]) {
    buffers.add(coords.buffer);
    buffers.add(colors.buffer);
  }
  if (mesh[7]) buffers.add(mesh[7].buffer);
  return buffers;
}
`;

function patchDisplayRenderCleanup(source: string): string {
  source = replace(source, '  const transportParams = {\n    ownerDocument,',
    '  const transportParams = {\n    filensSensitive: docParams.filensSensitive || password != null,\n    ownerDocument,');
  source = replace(source, '      this.#pagesMapper.pagesNumber = pdfInfo.numPages;',
    '      this._params.filensSensitive ||= pdfInfo.filensEncrypted;\n      this.#pagesMapper.pagesNumber = pdfInfo.numPages;');
  source = replace(source, 'class PDFObjects {', pdfMeshStorage + `const sensitivePdfMeshes = new WeakSet();
function retainPdfPattern(pattern, sensitive) {
  if (sensitive && pattern[0] === "Mesh") sensitivePdfMeshes.add(pattern);
  return pattern;
}
function releasePdfRenderObject(data, sensitive) {
  if (sensitive) {
    if (data?.[0] === "Mesh") {
      for (const buffer of pdfMeshBuffers(data)) clearPdfBuffer(buffer);
    } else if (data?.dataLen) clearPdfBuffer(data.data?.buffer);
  }
  data?.bitmap?.close();
}
class PDFObjects {`);
  source = replace(source, '  clear() {\n    for (const objId in this.#objs) {',
    '  clear(sensitive) {\n    for (const objId in this.#objs) {');
  source = replace(source, '      data?.bitmap?.close();', '      releasePdfRenderObject(data, sensitive);');
  source = replace(source, '    this.objs.clear();', '    this.objs.clear(this._transport._params.filensSensitive);', 2);
  source = replace(source, 'this.commonObjs.clear();', 'this.commonObjs.clear(this._params.filensSensitive);', 2);
  source = replace(source, `      if (this.destroyed) {
        return null;
      }
      if (this.commonObjs.has(id)) {
        return null;
      }`, `      if (this.destroyed || this.commonObjs.has(id)) {
        if (type === "Image") releasePdfRenderObject(exportedData, this._params.filensSensitive);
        if (type === "Pattern" && this._params.filensSensitive) clearPdfBuffer(exportedData);
        return null;
      }`);
  source = replace(source, `          const pattern = new PatternInfo(exportedData);
          this.commonObjs.resolve(id, pattern.getIR());`, `          const sensitive = this._params.filensSensitive;
          let pattern;
          try {
            pattern = new PatternInfo(exportedData).getIR();
          } finally {
            // The mesh views use this buffer until document cleanup. Gradients copy their data.
            if (sensitive && pattern?.[0] !== "Mesh") clearPdfBuffer(exportedData);
          }
          this.commonObjs.resolve(id, retainPdfPattern(pattern, sensitive));`);
  source = replace(source, `        case "Image":
        case "Pattern":
          pageProxy.objs.resolve(id, imageData);
          break;`, `        case "Image":
          pageProxy.objs.resolve(id, imageData);
          break;
        case "Pattern":
          pageProxy.objs.resolve(id, retainPdfPattern(imageData, this._params.filensSensitive));
          break;`);
  source = replace(source, '    this._coords = IR[2];', '    this.filensSensitive = sensitivePdfMeshes.has(IR);\n    this._coords = IR[2];');
  const paint = /    if \(backgroundColor\) \{[\s\S]*?    tmpCtx\.putImageData\(data, BORDER_SIZE, BORDER_SIZE\);/.exec(source)?.[0];
  if (!paint) throw new Error('PDF.js changed its mesh rasterization.');
  return replace(source, paint, `    try {
${paint.replace(/^/gm, '  ')}
    } finally {
      if (this.filensSensitive) data.data.fill(0);
    }`);
}

function patchDisplayTeardown(source: string): string {
  source = replace(source, `      await this._transport?.destroy();
    } catch (ex) {
      if (this._worker?.port) {
        delete this._worker._pendingDestroy;
      }
      throw ex;
    }
    this._transport = null;
    this._worker?.destroy();
    this._worker = null;`, `      await this._transport?.destroy();
    } finally {
      const worker = this._worker;
      this._transport = null;
      this._worker = null;
      worker?.destroy();
    }`);
  source = replace(source, `    const terminated = this.messageHandler.sendWithPromise("Terminate", null);
    waitOn.push(terminated);
    Promise.all(waitOn).then(() => {
      this.commonObjs.clear(this._params.filensSensitive);
      this.fontLoader.clear();
      this.#methodPromises.clear();
      this.filterFactory.destroy();
      TextLayer.cleanup();
      this.#networkStream?.cancelAllRequests(new AbortException("Worker was terminated."));
      this.messageHandler?.destroy();
      this.messageHandler = null;
      this.destroyCapability.resolve();
    }, this.destroyCapability.reject);`, `    const terminated = this.messageHandler.sendWithPromise("Terminate", null);
    // Page rendering has been cancelled. Release display-owned data even if the worker cannot acknowledge.
    waitOn.push(terminated, Promise.try(() => {
      this.commonObjs.clear(this._params.filensSensitive);
      this.fontLoader.clear();
      this.#methodPromises.clear();
      this.filterFactory.destroy();
      TextLayer.cleanup();
      this.#networkStream?.cancelAllRequests(new AbortException("Worker was terminated."));
    }));
    Promise.all(waitOn).finally(() => {
      this.messageHandler?.destroy();
      this.messageHandler = null;
    }).then(this.destroyCapability.resolve, this.destroyCapability.reject);`);
  source = replace(source, '        if (type === "Pattern" && this._params.filensSensitive) clearPdfBuffer(exportedData);',
    `        if (this._params.filensSensitive) {
          if (type === "Pattern") clearPdfBuffer(exportedData);
          if (type === "Font") clearPdfBuffer(exportedData?.data);
        }`);
  return replace(source, `          this.fontLoader.bind(font).catch(() => messageHandler.sendWithPromise("FontFallback", {
            id
          })).finally(() => {
            if (!font.fontExtraProperties && font.data) {
              font.clearData();
            }
            this.commonObjs.resolve(id, font);
          });`, `          this.fontLoader.bind(font).catch(() => {
            if (!this.destroyed) return messageHandler.sendWithPromise("FontFallback", { id });
          }).finally(() => {
            if ((this.destroyed || !font.fontExtraProperties) && font.data) font.clearData();
            if (!this.destroyed) this.commonObjs.resolve(id, font);
          });`);
}

const optionalContentOperator = `function usesOptionalContent(fn, args) {
  if (fn === OPS.beginMarkedContentProps) return args[0] === "OC" && Boolean(args[1]);
  if (fn === OPS.showText) return args[1] === true;
  if ((fn === OPS.setFillColorN || fn === OPS.setStrokeColorN) && args[0] === "TilingPattern") {
    const { fnArray, argsArray } = args[2];
    return fnArray.some((op, index) => usesOptionalContent(op, argsArray[index]));
  }
  return false;
}
`;

function patchDisplayOptionalContent(source: string): string {
  source = replace(source, 'class InternalRenderTask {', optionalContentOperator + 'class InternalRenderTask {');
  source = replace(source, '    optionalContentConfigPromise ||= this._transport.getOptionalContentConfig(renderingIntent);', `    const lazyConfig = !optionalContentConfigPromise && this._transport.filensDeferOptionalContent;
    optionalContentConfigPromise ||= lazyConfig ? new OptionalContentConfig(null, renderingIntent)
      : this._transport.getOptionalContentConfig(renderingIntent);`);
  source = replace(source, '    (intentState.renderTasks ||= new Set()).add(internalRenderTask);', `    if (lazyConfig) {
      internalRenderTask.loadOptionalContent = signal => this._transport.readFilensOptionalContent(renderingIntent, signal);
    }
    (intentState.renderTasks ||= new Set()).add(internalRenderTask);`);
  source = replace(source, '  getOptionalContentConfig(renderingIntent) {', `  #filensOptionalContent;
  async readFilensOptionalContent(renderingIntent, signal) {
    if (this.#filensOptionalContent === undefined) {
      const reader = this.messageHandler.sendWithStream("GetOptionalContentConfig", null).getReader();
      const abort = () => void reader.cancel(new AbortException("PDF page drawing cancelled.")).catch(() => {});
      signal.addEventListener("abort", abort, { once: true });
      try {
        const { value } = await reader.read();
        signal.throwIfAborted();
        this.#filensOptionalContent = value;
      } finally {
        signal.removeEventListener("abort", abort);
        reader.releaseLock();
      }
    }
    return new OptionalContentConfig(this.#filensOptionalContent, renderingIntent);
  }
  getOptionalContentConfig(renderingIntent) {`);
  source = replace(source, '  cancel(error = null, extraDelay = 0) {\n    this.running = false;',
    '  cancel(error = null, extraDelay = 0) {\n    this.optionalContentRequest?.abort();\n    this.running = false;');
  return replace(source, '    this.operatorListIdx = this.gfx.executeOperatorList(this.operatorList,', `    if (this.loadOptionalContent) {
      const { fnArray, argsArray } = this.operatorList;
      for (let i = this.optionalContentChecked ?? 0; i < fnArray.length; i++) {
        this.optionalContentChecked = i + 1;
        if (!usesOptionalContent(fnArray[i], argsArray[i])) continue;
        const request = this.optionalContentRequest = new AbortController();
        try {
          const config = await this.loadOptionalContent(request.signal);
          if (this.cancelled) return;
          this.gfx.optionalContentConfig = config;
          this.loadOptionalContent = null;
        } catch (error) {
          if (this.cancelled) return;
          throw error;
        } finally {
          this.optionalContentRequest = null;
        }
        break;
      }
    }
    this.operatorListIdx = this.gfx.executeOperatorList(this.operatorList,`);
}

function patchSoftMasks(source: string): string {
  const start = source.indexOf('  genericComposeSMask('), end = source.indexOf('  save(opIdx) {', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its soft-mask compositor.');
  const original = source.slice(start, end);
  let compositor = replace(original, '    if (subtype === "Alpha" && transferMap) {', `    // PDF.js assigns ctx.filter even in engines where it is only an expando.
    const nativeFilter = "filter" in Object.getPrototypeOf(layerCtx);
    if (nativeFilter && subtype === "Alpha" && transferMap) {`);
  compositor = replace(compositor, '    } else if (subtype === "Luminosity") {',
    '    } else if (nativeFilter && subtype === "Luminosity") {');
  compositor = replace(compositor,
    '    layerCtx.drawImage(maskCanvas, maskX, maskY, width, height, layerOffsetX, layerOffsetY, width, height);',
    `    const luminosity = subtype === "Luminosity";
    if (nativeFilter || (!luminosity && !(subtype === "Alpha" && transferMap))) {
      layerCtx.drawImage(maskCanvas, maskX, maskY, width, height, layerOffsetX, layerOffsetY, width, height);
    } else {
      // Match drawImage's source clipping and read at most 64 Ki pixels at a time.
      const left = Math.max(0, maskX), top = Math.max(0, maskY);
      const columns = Math.min(maskCanvas.width, maskX + width) - left;
      const bottom = Math.min(maskCanvas.height, maskY + height);
      if (columns > 0 && top < bottom) {
        const rows = Math.min(bottom - top, Math.max(1, Math.floor(65536 / columns)));
        const scratch = this.cachedCanvases.getCanvas("maskPixels", columns, rows);
        const mask = maskCanvas.getContext("2d");
        const x = layerOffsetX + left - maskX;
        for (let row = top; row < bottom; row += rows) {
          const count = Math.min(rows, bottom - row), y = layerOffsetY + row - maskY;
          const pixels = mask.getImageData(left, row, columns, count), { data } = pixels;
          for (let i = 0; i < data.length; i += 4) {
            const alpha = luminosity ? Math.round(.3 * data[i] + .59 * data[i + 1] + .11 * data[i + 2]) : data[i + 3];
            data[i + 3] = transferMap ? transferMap[alpha] : alpha;
          }
          scratch.context.putImageData(pixels, 0, 0);
          layerCtx.save();
          const stripe = new Path2D();
          stripe.rect(x, y, columns, count);
          layerCtx.clip(stripe);
          layerCtx.drawImage(scratch.canvas, 0, 0, columns, count, x, y, columns, count);
          layerCtx.restore();
        }
      }
    }`);
  return replace(source, original, compositor);
}

function patchDisplayRangeCleanup(source: string): string {
  // A fetch reader can already be errored when the transport cancels it.
  source = replace(source, `    this._reader?.cancel(reason);
    this._abortController.abort();`, `    this._reader?.cancel(reason).catch(() => {});
    this._abortController.abort();`, 2);
  source = replace(source, `        isRangeSupported,
        contentLength
      };`, `        isRangeSupported,
        contentLength,
        filensBlobRanges: Boolean(this.#networkStream._source.pdfDataRangeTransport?.openBlobRange)
      };`);
  source = replace(source, `  getRangeReader(begin, end) {
    const reader = super.getRangeReader(begin, end);
    if (reader) {
      reader.onDone = () => this._rangeReaders.delete(reader);`, `  getRangeReader(begin, end) {
    const transport = this._source.pdfDataRangeTransport;
    if (transport.openBlobRange) {
      const reader = transport.openBlobRange(begin, end);
      this._rangeReaders.add(reader);
      return reader;
    }
    const reader = super.getRangeReader(begin, end);
    if (reader) {
      reader.onDone = () => this._rangeReaders.delete(reader);`);
  const start = source.indexOf('    messageHandler.on("GetRangeReader",'), end = source.indexOf('    messageHandler.on("GetDoc",', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its range reader handler.');
  const original = source.slice(start, end);
  let handler = replace(original, '      const rangeReader = this.#networkStream.getRangeReader(data.begin, data.end);',
    `      const stream = this.#networkStream;
      const rangeReader = stream.getRangeReader(data.begin, data.end);`);
  handler = replace(handler, '        rangeReader.read().then(function ({', '        return rangeReader.read().then(function ({');
  handler = replace(handler, '          if (done) {\n            sink.close();',
    '          if (done) {\n            stream._rangeReaders.delete(rangeReader);\n            sink.close();');
  handler = replace(handler, '        }).catch(reason => {\n          sink.error(reason);',
    '        }).catch(reason => {\n          stream._rangeReaders.delete(rangeReader);\n          sink.error(reason);');
  handler = replace(handler, `        rangeReader.cancel(reason);
        sink.ready.catch(readyReason => {
          if (this.destroyed) {
            return;
          }
          throw readyReason;
        });`, `        stream._rangeReaders.delete(rangeReader);
        rangeReader.cancel(reason);
        // The worker intentionally rejects backpressure when it cancels this stream.
        sink.ready.catch(() => {});`);
  return replace(source, original, handler);
}

function patchHttpRangeResponses(source: string): string {
  source = replace(source, '      this._filename = extractFilenameFromHeader(responseHeaders);',
    `      this._filename = extractFilenameFromHeader(responseHeaders);
      if (allowRangeRequests) {
        const etag = responseHeaders.get("ETag");
        const lastModified = responseHeaders.get("Last-Modified");
        // RFC 9110: prefer ETag as the primary revision validator; only fall back to Last-Modified when ETag is absent.
        stream._rangeValidators = etag ? [["ETag", etag]] : lastModified ? [["Last-Modified", lastModified]] : [];
      }`);
  const start = source.indexOf('class PDFFetchStreamRangeReader extends'), end = source.indexOf(';// ./src/display/network.js', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its HTTP range reader.');
  const original = source.slice(start, end);
  let reader = replace(original, '    super(stream, begin, end);',
    `    super(stream, begin, end);
    this._remaining = end - begin;
    // The response can fail before the worker asks the reader for its first chunk.
    this._readCapability.promise.catch(() => {});`);
  reader = replace(reader, '      ensureResponseStatus(response.status, url);',
    String.raw`      ensureResponseStatus(response.status, url);
      const contentRange = response.headers.get("Content-Range");
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(contentRange ?? "");
      // A CORS response can hide Content-Range; status and length still apply.
      const matches = contentRange === null && response.type === "cors" || range &&
        Number(range[1]) === begin && Number(range[2]) === end - 1 && Number(range[3]) === stream._fullReader.contentLength;
      const length = response.headers.get("Content-Length");
      const encoding = response.headers.get("Content-Encoding");
      if (response.status !== 206 || !matches || length !== null && Number(length) !== this._remaining ||
          encoding && encoding.toLowerCase() !== "identity") {
        throw new Error("Invalid PDF byte range response.");
      }
      const normalizeEtag = value => value ? value.trim().replace(/^W\//i, "") : value;
      if (stream._rangeValidators?.some(([name, value]) => {
        if (!value) return false;
        const current = response.headers.get(name);
        if (current === null) return false;
        return name === "ETag" ? normalizeEtag(current) !== normalizeEtag(value) : current !== value;
      })) {
        throw new Error("PDF byte range belongs to a different document revision.");
      }`);
  reader = replace(reader, '    }).catch(this._readCapability.reject);', `    }).catch(reason => {
      this.cancel(reason);
      this._readCapability.reject(reason);
    });`);
  reader = replace(reader, '    if (done) {', `    this._remaining -= value?.byteLength ?? 0;
    if (!this._abortController.signal.aborted && (this._remaining < 0 || done && this._remaining !== 0)) {
      const error = new Error("Invalid PDF byte range response length.");
      this.cancel(error);
      throw error;
    }
    if (done) {`);
  return replace(source, original, reader);
}

function patchPageProxies(source: string): string {
  source = replace(source, '  #pagePromises = new Map();', '  #pagePromises = new Map();\n  #pageMetadata = new Map();\n  #nextPageId = 0;');
  source = replace(source, '    this.#pageRefCache.clear();', '    this.#pageRefCache.clear();\n    this.#pageMetadata.clear();');
  source = replace(source, `    const promise = this.messageHandler.sendWithPromise("GetPage", {
      pageIndex: newPageIndex
    }).then(pageInfo => {`, `    const metadata = this.#pageMetadata.get(newPageIndex);
    const promise = (metadata ? Promise.resolve(metadata) : this.messageHandler.sendWithPromise("GetPage", {
      pageIndex: newPageIndex
    })).then(pageInfo => {`);
  source = replace(source, '      this.#pageCache.set(pageIndex, page);',
    '      this.#pageMetadata.delete(newPageIndex);\n      page.filensPage = ++this.#nextPageId;\n      this.#pageCache.set(pageIndex, page);');
  source = replace(source, '      return page;\n    });\n    this.#pagePromises.set(pageIndex, promise);',
    '      return page;\n    }).catch(error => {\n      this.#pagePromises.delete(pageIndex);\n      throw error;\n    });\n    this.#pagePromises.set(pageIndex, promise);');
  source = replace(source, '  async getPageIndex(ref) {', `  hasFilensPage(pageNumber, pageIndex) {
    return this.#pageCache.has(pageNumber - 1) || this.#pageMetadata.has(pageIndex);
  }
  releasePage(page) {
    const index = page.pageNumber - 1;
    if (this.destroyed || this.#pageCache.get(index) !== page) return;
    const pageIndex = this.#pagesMapper.getPageId(index + 1) - 1;
    this.#pageMetadata.delete(pageIndex);
    this.#pageMetadata.set(pageIndex, page._pageInfo);
    // The layout retains measured heights independently of this proxy cache.
    if (this.#pageMetadata.size > 256) {
      const oldest = this.#pageMetadata.keys().next().value;
      const { refStr } = this.#pageMetadata.get(oldest);
      if (this.#pageRefCache.get(refStr) === oldest) this.#pageRefCache.delete(refStr);
      this.#pageMetadata.delete(oldest);
    }
    this.#pageCache.delete(index);
    this.#pagePromises.delete(index);
    void page._destroy();
    page._intentStates.clear();
    this.messageHandler.send("ReleasePage", { pageIndex, ref: page.ref });
  }
  async getPageIndex(ref) {`);
  source = replace(source, '      intent: renderingIntent,\n      cacheKey,',
    '      intent: renderingIntent,\n      cacheKey,\n      filensPage: this.filensPage,');
  source = replace(source, `    isEditing = false
  } = {}) {
    function operatorListChanged() {`, `    isEditing = false,
    filensSkipImages = false
  } = {}) {
    function operatorListChanged() {`);
  source = replace(source, 'getRenderingIntent(intent, annotationMode, printAnnotationStorage, isEditing, true);',
    `getRenderingIntent(intent, annotationMode, printAnnotationStorage, isEditing, true);
    if (filensSkipImages) {
      intentArgs.cacheKey += "_fonts";
      intentArgs.filensSkipImages = true;
    }`);
  source = replace(source, '      page._startRenderPage(data.transparency, data.cacheKey);',
    '      if (page && page.filensPage === data.filensPage) page._startRenderPage(data.transparency, data.cacheKey);');
  source = replace(source, `      this._abortOperatorList({
        intentState,
        reason: new Error("Page was destroyed."),
        force: true
      });
      if (intentState.opListReadCapability) {
        continue;`, `      const reason = new AbortException("Page was destroyed.");
      this._abortOperatorList({ intentState, reason, force: true });
      if (intentState.opListReadCapability) {
        intentState.opListReadCapability.reject(reason);
        continue;`);
  source = replace(source, `    messageHandler.on("obj", ([id, pageIndex, type, imageData]) => {
      if (this.destroyed) {
        return;
      }
      const pageProxy = this.#pageCache.get(pageIndex);
      if (pageProxy.objs.has(id)) {
        return;
      }
      if (pageProxy._intentStates.size === 0) {
        imageData?.bitmap?.close();
        return;
      }`, `    messageHandler.on("obj", ([id, pageIndex, type, imageData, filensPage]) => {
      const pageProxy = this.#pageCache.get(pageIndex);
      if (!pageProxy || pageProxy.filensPage !== filensPage || !pageProxy._intentStates.size || pageProxy.objs.has(id)) {
        releasePdfRenderObject(imageData, this._params.filensSensitive);
        return;
      }`);
  const start = source.indexOf('  _pumpOperatorList({'), end = source.indexOf('  _abortOperatorList({', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its operator-list reader.');
  const pump = source.slice(start, end);
  let patched = replace(pump, '    modifiedIds\n  }) {', '    modifiedIds,\n    filensSkipImages\n  }) {');
  patched = replace(patched, '      filensPage: this.filensPage,', '      filensPage: this.filensPage,\n      filensSkipImages,');
  patched = replace(patched, 'if (this._transport.destroyed) {', 'if (this.destroyed || this._transport.destroyed) {', 2);
  patched = replace(patched, `        if (intentState.operatorList) {
          intentState.operatorList.lastChunk = true;
          for (const internalRenderTask of intentState.renderTasks) {
            internalRenderTask.operatorListChanged();
          }
          this.#tryCleanup();
        }`, `        intentState.renderError = reason;
        if (intentState.operatorList) {
          intentState.operatorList.lastChunk = true;
          for (const internalRenderTask of intentState.renderTasks) {
            if (internalRenderTask.graphicsReady) internalRenderTask.cancel(reason);
          }
          this.#tryCleanup();
        }`);
  patched = replace(patched, '          intentState.opListReadCapability.reject(reason);',
    '          intentState.renderTasks.clear();\n          intentState.opListReadCapability.reject(reason);');
  source = replace(source, pump, patched);
  return replace(source, '      internalRenderTask.initializeGraphics({',
    '      if (intentState.renderError) throw intentState.renderError;\n      internalRenderTask.initializeGraphics({');
}

function patchRangeStorage(upstream: string, storage: string): string {
  const start = 'class ChunkedStream extends Stream {';
  const end = 'class ChunkedStreamManager {';
  const first = upstream.indexOf(start), last = upstream.indexOf(end);
  if (first < 0 || last <= first) throw new Error('PDF.js changed its range stream.');
  let stream = upstream.slice(first, last);
  // Keep the original fast contiguous storage for smaller files.
  stream = replace(stream, 'super(new Uint8Array(length), 0, length, null);', `const sparse = length > 16 * 1024 * 1024;
    super(new Uint8Array(sparse ? 0 : length), 0, length, null);
    if (sparse) this.bytes = new PdfRangeBytes(length, chunkSize);`);
  stream = replace(stream, '    this.bytes.set(new Uint8Array(chunk), begin);',
    `    if (chunk instanceof PdfContentBytes) this.bytes = chunk;
    else if (chunk instanceof PdfRangeBytes) this.bytes.commitRange(chunk, begin, this.manager?.pdfStream?.filensSensitive);
    else {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      this.bytes.set(bytes, begin);
      if (this.manager?.pdfStream?.filensSensitive) bytes.fill(0);
    }`);
  stream = replace(stream, 'return this.bytes[this.pos++];',
    'return this.bytes instanceof Uint8Array ? this.bytes[this.pos++] : this.bytes.byteAt(this.pos++);');
  stream = replace(stream, '  getByteRange(begin, end) {', '  getByteRange(begin, end, copy = false) {');
  stream = replace(stream, '    return this.bytes.subarray(begin, end);',
    '    return copy ? this.bytes.slice(begin, end) : this.bytes.subarray(begin, end);');
  stream = replace(stream, '  makeSubStream(start, length, dict = null) {',
    '  makeSubStream(start, length, dict = null, deferred = false) {');
  stream = replace(stream, '      if (start + length > this.progressiveDataLength) {',
    '      if (!deferred && start + length > this.progressiveDataLength) {');
  stream = replace(stream, '  getBaseStreams() {', `  clone() {
    if (this.bytes instanceof Uint8Array) return super.clone();
    return new Stream(this.getByteRange(this.start, this.end, true), 0, this.length, this.dict.clone());
  }
  getBaseStreams() {`);
  let source = upstream.slice(0, first) + '/*! FiLens modification: allocate PDF range storage by received chunk. */\n'
    + storage.replaceAll(/^export /gm, '') + '\n' + stream + upstream.slice(last);
  source = replace(source, 'new Uint8Array(stream.bytes.buffer, stream.start, stream.end - stream.start)',
    'stream.getByteRange(stream.start, stream.end)');
  source = replace(source, 'length: stream.bytes.byteLength', 'length: stream.end');
  source = replace(source, 'then(stream => stream.bytes)', `then(stream => {
        // Chunked storage assembles an owned result. The source chunks stay with the document.
        return stream.bytes instanceof Uint8Array ? stream.getByteRange(0, stream.end)
          : new PdfTransferBytes(stream.getByteRange(0, stream.end, true));
      })`);
  source = replace(source, 'class MessageHandler {', `class PdfTransferBytes {
  constructor(bytes) { this.bytes = bytes; }
}
class MessageHandler {`);
  source = replace(source, '      Promise.try(action, data.data).then(function (result) {',
    '      Promise.try(action, data.data).then(function (result) {\n        const transfer = result instanceof PdfTransferBytes;');
  source = replace(source, '          data: result\n        });',
    '          data: transfer ? result.bytes : result\n        }, transfer ? [result.bytes.buffer] : undefined);');
  source = replace(source, 'return stream.bytes;', 'return stream.getByteRange(0, stream.end);', 2);
  source = replace(source, 'originalData: stream.bytes,', 'originalData: stream.getByteRange(0, stream.end),');
  source = replace(source, 'const stream = new Stream(args.source);',
    'const stream = args.source instanceof ChunkedStream ? args.source : new Stream(args.source);');
  return replace(source, `                const pdfFile = arrayBuffersToBytes(cachedChunks);
                cachedChunks = [];
                if (length && pdfFile.length !== length) {
                  warn("reported HTTP length is different from actual");
                }
                pdfManagerArgs.source = pdfFile;`, `                if (loaded > 16 * 1024 * 1024 && cachedChunks.length > 1) {
                  // The display reader already transferred ownership of the response buffers.
                  const fullBytes = new PdfContentBytes();
                  for (const chunk of cachedChunks) fullBytes.append(new Uint8Array(chunk));
                  const stream = new ChunkedStream(loaded, rangeChunkSize, null);
                  stream.onReceiveData(0, fullBytes);
                  pdfManagerArgs.source = stream;
                } else {
                  pdfManagerArgs.source = arrayBuffersToBytes(cachedChunks);
                }
                if (length && loaded !== length) warn("reported HTTP length is different from actual");
                cachedChunks = [];`).replace(/^\/\/# sourceMappingURL=.*$/m, '');
}

function replace(source: string, original: string, replacement: string, count = 1): string {
  const parts = source.split(original);
  if (parts.length !== count + 1) throw new Error(`PDF.js source changed near "${original}".`);
  return parts.join(replacement);
}

function patchContentStreams(source: string): string {
  source = replace(source, `    const stream = streams.shift();
    let chunk;
    try {
      chunk = stream.getBytes();`, `    const stream = streams.shift();
    const segmented = this.buffer instanceof PdfContentBytes;
    let chunk;
    try {
      if (segmented && stream instanceof ChunkedStream && !(stream.bytes instanceof Uint8Array)) {
        stream.ensureRange(stream.pos, stream.end);
        chunk = stream.bytes.views(stream.pos, stream.end);
      } else {
        const bytes = stream.getBytes();
        chunk = segmented ? [bytes] : bytes;
      }`);
  source = replace(source, '    const newLength = bufferLength + chunk.length;', `    if (segmented) {
      for (const bytes of chunk) this.buffer.append(bytes);
      this.bufferLength = this.buffer.length;
      return;
    }
    const newLength = bufferLength + chunk.length;`);
  source = replace(source, 'class ColorSpaceUtils {', `class PdfContentSequence extends StreamsSequenceStream {
  constructor(streams, onError, decodedBuffers) {
    super(streams, onError);
    this.buffer = new PdfContentBytes(decodedBuffers);
  }
  ensureBuffer() {
    return this.buffer;
  }
  getByte() {
    while (this.bufferLength <= this.pos) {
      if (this.eof) return -1;
      this.readBlock();
    }
    return this.buffer.byteAt(this.pos++);
  }
  makeSubStream(start, length, dict = null) {
    const end = length === undefined ? Infinity : start + length;
    while (this.bufferLength < end && !this.eof) this.readBlock();
    const bytes = this.buffer.subarray(start, end);
    return new Stream(bytes, 0, bytes.length, dict);
  }
}
class ColorSpaceUtils {`);
  return replace(source, '      return new StreamsSequenceStream(content, this.#onSubStreamError.bind(this));',
    `      const Sequence = this.xref.stream instanceof ChunkedStream && !(this.xref.stream.bytes instanceof Uint8Array)
        ? PdfContentSequence : StreamsSequenceStream;
      return new Sequence(content, this.#onSubStreamError.bind(this), this.xref.filensDecodedBuffers);`);
}

function patchRangeRequests(source: string, requests: string): string {
  source = replace(source, 'class ChunkedStreamManager {', requests.replace('export class', 'class') + `
class ChunkedStreamManager {
  #rangeRequests = new PdfRangeRequests(this);`);
  const start = source.indexOf('  sendRequest(begin, end) {');
  const end = source.indexOf('  requestAllChunks(', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its range request manager.');
  source = replace(source, source.slice(start, end), `  async sendRequest(begin, end, rangeReader, signal) {
    const chunkSize = this.stream.bytes instanceof PdfRangeBytes ? this.chunkSize : 0;
    const sensitive = this.pdfStream.filensSensitive;
    try {
      const chunk = await PdfRangeBytes.read(rangeReader, end - begin, chunkSize, signal, sensitive);
      if (!this.aborted && !signal?.aborted) this.onReceiveData({ chunk, begin });
      else if (sensitive) clearPdfWorkerBytes(chunk);
    } finally {
      this.pdfStream._rangeReaders.delete(rangeReader);
    }
  }
`);
  source = replace(source, `    if (!noFetch) {
      const missingChunks = this.stream.getMissingChunks();
      this._requestChunks(missingChunks);
    }
    return this._loadedStreamCapability.promise;`, `    if (noFetch) return this._loadedStreamCapability.promise;
    // Scope transfer failures to this call so a later read can fetch the missing bytes.
    return this.#rangeRequests.readAll().then(() => {
      if (this.aborted) throw new AbortException("PDF byte range reads cancelled.");
      return this.stream;
    });`);
  source = replace(source, '        this._requestChunks([nextEmptyChunk]);',
    '        void this._requestChunks([nextEmptyChunk]).catch(() => {});');
  source = replace(source, '      this._contentLength = data.contentLength;',
    '      this._contentLength = data.contentLength;\n      stream.filensBlobRanges = data.filensBlobRanges;');
  source = replace(source, '  _requestChunks(chunks) {', `  _requestChunks(chunks, signal, canCancel) {
    signal?.throwIfAborted();
    if (this.aborted) return Promise.reject(new AbortException("PDF byte range reads cancelled."));
    if (backgroundPdfRanges.has(signal) || this.#rangeRequests.shouldQueue(chunks)) {
      return this.#rangeRequests.readChunks(chunks, signal);
    }`);
  source = replace(source, '    if (chunksNeeded.size === 0) {\n      return Promise.resolve();',
    '    if (chunksNeeded.size === 0) {\n      this._chunksNeededByRequest.delete(requestId);\n      return Promise.resolve();');
  source = replace(source, '        this.sendRequest(begin, end).catch(capability.reject);',
    '        void this.#rangeRequests.send(begin, end, Boolean(signal && canCancel));');
  source = replace(source, '    return capability.promise.catch(reason => {\n      if (this.aborted) {', `    let ready = capability.promise;
    if (signal) {
      const abort = () => this.#rangeRequests.removeWaiter(requestId, signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      ready = ready.finally(() => signal.removeEventListener("abort", abort));
    }
    return ready.catch(reason => {
      if (this.aborted && !signal) {`);
  source = replace(source, '  requestRange(begin, end) {\n    end = Math.min', '  requestRange(begin, end, signal, canCancel) {\n    end = Math.min');
  source = replace(source, 'return this._requestChunks(chunks);\n  }\n  requestRanges', 'return this._requestChunks(chunks, signal, canCancel);\n  }\n  requestRanges');
  source = replace(source, `  requestRanges(ranges = []) {
    const chunksToRequest = [];`, `  requestRanges(ranges = [], signal, canCancel) {
    const chunksToRequest = new Set();`);
  source = replace(source, `        if (!chunksToRequest.includes(chunk)) {
          chunksToRequest.push(chunk);
        }`, '        chunksToRequest.add(chunk);');
  source = replace(source, `    chunksToRequest.sort((a, b) => a - b);
    return this._requestChunks(chunksToRequest);`,
    '    return this._requestChunks([...chunksToRequest].sort((a, b) => a - b), signal, canCancel);');
  source = replace(source, '            loadDocument(true).then(onSuccess, onFailure);\n          });',
    `            loadDocument(true).then(onSuccess, onFailure);
          }, error => {
            if (!terminated) onFailure(error);
          });`);
  return replace(source, '    for (const requestId of loadedRequests) {', '    for (const requestId of loadedRequests) {\n      this._chunksNeededByRequest.delete(requestId);');
}

function patchDecodedStorage(source: string): string {
  source = replace(source, 'class XRef {', `class XRef {
  get filensDecodedBuffers() {
    if (this.encrypt || this.pdfManager?.filensSensitive) {
      return this._filensDecodedBuffers ??= new PdfDecodedBuffers(this._filensDecodedClosed);
    }
  }
  closeFilensDecodedBuffers() {
    this._filensDecodedClosed = true;
    this._filensDecodedBuffers?.close();
  }`);
  source = replace(source, 'class DecodeStream extends BaseStream {', `class DecodeStream extends BaseStream {
  get filensDecodedBuffers() {
    return this._filensDecodedBuffers ?? this.dict?.xref?.filensDecodedBuffers;
  }
  trackPdfDecoded(bytes) {
    this.filensDecodedBuffers?.add(bytes);
    return bytes;
  }`);
  source = replace(source, '    return this.buffer = buffer2;',
    '    return this.buffer = this.trackPdfDecoded(buffer2);');
  source = replace(source, '  constructor(streams, onError = null) {',
    '  constructor(streams, onError = null, decodedBuffers) {');
  source = replace(source, '    this.streams = streams;\n    this._onError = onError;',
    '    this.streams = streams;\n    this._onError = onError;\n    this._filensDecodedBuffers = decodedBuffers;');
  source = replace(source, '    this.buffer = data;\n    this.bufferLength = data.length;\n    this.eof = true;',
    '    this.buffer = this.trackPdfDecoded(data);\n    this.bufferLength = data.length;\n    this.eof = true;');
  source = replace(source, '    this.buffer = data;\n    this.bufferLength = dataLength;',
    '    this.buffer = this.trackPdfDecoded(data);\n    this.bufferLength = dataLength;');
  for (const decode of [
    'JBig2WasmImage.decode(bytes, this.dict.get("Width"), this.dict.get("Height"), globals)',
    'JpxImage.decode(bytes, decoderOptions)'
  ]) {
    source = replace(source, `this.buffer = await ${decode};`, `this.buffer = this.trackPdfDecoded(await ${decode});`);
  }

  const flate = /class FlateStream extends DecodeStream \{[\s\S]+?  get isAsync\(\) \{/.exec(source)?.[0];
  if (!flate) throw new Error('PDF.js changed its asynchronous Flate decoder.');
  let amended = replace(flate, '    try {\n      const {\n        readable,', '    const chunks = [];\n    try {\n      const {\n        readable,');
  amended = replace(amended, '      const chunks = [];\n      let totalLength = 0;', '      let totalLength = 0;');
  amended = replace(amended, '      return data;\n    } catch {', '      return this.trackPdfDecoded(data);\n    } catch {');
  amended = replace(amended, '      return null;\n    }\n  }\n  get isAsync()', `      return null;
    } finally {
      if (this.filensDecodedBuffers) for (const chunk of chunks) chunk.fill(0);
    }
  }
  get isAsync()`);
  source = replace(source, flate, amended);

  source = replace(source, '    const cipher = new this.StreamCipherConstructor();',
    '    const cipher = new this.StreamCipherConstructor();\n    stream.dict?.xref?.filensDecodedBuffers?.add(cipher._key ?? cipher.s);');
  source = replace(source, '  constructor(stringCipherConstructor, streamCipherConstructor) {',
    '  constructor(stringCipherConstructor, streamCipherConstructor, ownedKey) {\n    this.ownedKey = ownedKey;');
  source = replace(source, 'return new CipherTransform(cipherConstructor, cipherConstructor);',
    'return new CipherTransform(cipherConstructor, cipherConstructor, key);');
  source = replace(source, '  #buildCipherConstructor(cf, name, num, gen, key) {', `  #createObjectCipher(Cipher, num, gen, key) {
    const objectKey = this.#buildObjectKey(num, gen, key, Cipher === AES128Cipher);
    try {
      return new Cipher(objectKey);
    } finally {
      clearPdfCryptoBytes(objectKey);
    }
  }
  #buildCipherConstructor(cf, name, num, gen, key) {`);
  source = replace(source, 'new ARCFourCipher(self.#buildObjectKey(num, gen, key, false))',
    'self.#createObjectCipher(ARCFourCipher, num, gen, key)');
  source = replace(source, 'new AES128Cipher(self.#buildObjectKey(num, gen, key, true))',
    'self.#createObjectCipher(AES128Cipher, num, gen, key)');
  source = replace(source, '    xrefEntry = this.encrypt && !suppressEncryption ? parser.getObj(this.encrypt.createCipherTransform(num, gen)) : parser.getObj();',
    `    const transform = !suppressEncryption ? this.encrypt?.createCipherTransform(num, gen) : undefined;
    try {
      xrefEntry = parser.getObj(transform);
    } finally {
      clearPdfCryptoBytes(transform?.ownedKey);
    }`);
  return replace(source, '  await writeValue(obj, buffer, transform);\n  buffer.push("\\nendobj\\n");', `  try {
    await writeValue(obj, buffer, transform);
  } finally {
    clearPdfCryptoBytes(transform?.ownedKey);
  }
  buffer.push("\\nendobj\\n");`);
}

function patchWorkerMeshStorage(source: string): string {
  source = replace(source, 'class MeshShading extends BaseShading {', pdfMeshStorage + 'class MeshShading extends BaseShading {');
  return replace(source, `    if (this.parsingType3Font) {
      const transfers = [];
      const patternBuffer = PatternInfo.write(patternIR);
      transfers.push(patternBuffer);
      this.handler.send("commonobj", [id, "Pattern", patternBuffer], transfers);
    } else {
      this.handler.send("obj", [id, this.pageIndex, "Pattern", patternIR]);
    }`, `    const sensitive = this.xref.encrypt || this.xref.pdfManager?.filensSensitive;
    const buffers = sensitive && patternIR[0] === "Mesh" ? [...pdfMeshBuffers(patternIR)] : undefined;
    let packed;
    try {
      if (this.parsingType3Font) {
        packed = PatternInfo.write(patternIR);
        this.handler.send("commonobj", [id, "Pattern", packed], [packed]);
      } else {
        this.handler.send("obj", [id, this.pageIndex, "Pattern", patternIR], buffers);
      }
    } finally {
      // Successful transfers detach their buffers. Copies and failed transfers stay worker-owned.
      if (sensitive) {
        clearPdfBuffer(packed);
        if (buffers) for (const buffer of buffers) clearPdfBuffer(buffer);
      }
    }`);
}

function patchImageCodecLoading(source: string): string {
  source = patchJpegScratch(source);
  for (const { name, filename, signature, decode, wasmExport } of [
    { name: 'JpxImage', filename: 'openjpeg.wasm', signature: '  } = {})',
      decode: 'bytes, decoderOptions', wasmExport: '_jp2_decode' },
    { name: 'JBig2WasmImage', filename: 'jbig2.wasm', signature: '  static async decode(bytes, width, height, globals)',
      decode: 'bytes, this.dict.get("Width"), this.dict.get("Height"), globals', wasmExport: '_jbig2_decode' }
  ]) {
    source = patchImageCodec(source, name, filename, signature, decode, wasmExport);
  }
  source = replace(source, 'globalsStream.getBytes()', 'globalsStream.peekBytes()', 2);
  source = replace(source, '    this.filensSensitive = filensSensitive;',
    '    this.filensSensitive = filensSensitive;\n    this.filensImageHandler = handler;');
  source = replace(source, '    } catch {\n      warn("Jbig2Stream: Falling back to JS JBIG2 decoder.");',
    '    } catch (reason) {\n      if (reason instanceof AbortException) throw reason;\n      warn("Jbig2Stream: Falling back to JS JBIG2 decoder.");');
  return replace(source, '    return this.pdfDocument.cleanup(manuallyTriggered);', `    if (!manuallyTriggered) {
      this.filensImageClosed = true;
      if (this.filensIcc) this.filensIcc.clear();
      this.filensIcc = null;
    }
    const clear = this.filensSensitive || this.pdfDocument.xref.encrypt;
    JpxImage.cleanup(this, clear);
    JBig2WasmImage.cleanup(this, clear);
    return this.pdfDocument.cleanup(manuallyTriggered);`);
}

function patchJpegScratch(source: string): string {
  source = replace(source, 'function prepareComponents(frame) {', 'function prepareComponents(frame, scratch) {');
  source = replace(source, '    component.blockData = new Int16Array(blocksBufferSize);',
    '    component.blockData = new Int16Array(blocksBufferSize);\n    scratch?.push(component.blockData);');
  source = replace(source, 'function buildComponentData(frame, component) {', 'function buildComponentData(frame, component, scratch) {');
  source = replace(source, '  const computationBuffer = new Int16Array(64);',
    '  const computationBuffer = new Int16Array(64);\n  scratch?.push(computationBuffer);');
  source = replace(source, '  } = {}) {\n    this._decodeTransform = decodeTransform;',
    '  } = {}, scratch) {\n    this.filensScratch = scratch;\n    this._decodeTransform = decodeTransform;');
  source = replace(source, '          prepareComponents(frame);', '          prepareComponents(frame, this.filensScratch);');
  source = replace(source, '        output: buildComponentData(frame, component),',
    '        output: buildComponentData(frame, component, this.filensScratch),');
  source = replace(source, '    const data = new Uint8ClampedArray(dataLength);\n    const xScaleBlockOffset',
    '    const data = new Uint8ClampedArray(dataLength);\n    this.filensScratch?.push(data);\n    const xScaleBlockOffset');
  source = replace(source, `    const jpegImage = new JpegImage(this.jpegOptions);
    jpegImage.parse(bytes);
    const data = jpegImage.getData({
      width: this.drawWidth,
      height: this.drawHeight,
      forceRGBA: this.forceRGBA,
      forceRGB: this.forceRGB,
      isSourcePDF: true
    });`, `    const scratch = this.filensDecodedBuffers ? [] : undefined;
    const jpegImage = new JpegImage(this.jpegOptions, scratch);
    let data;
    try {
      jpegImage.parse(bytes);
      data = jpegImage.getData({
        width: this.drawWidth,
        height: this.drawHeight,
        forceRGBA: this.forceRGBA,
        forceRGB: this.forceRGB,
        isSourcePDF: true
      });
    } finally {
      if (scratch) for (const temporary of scratch) {
        // A converted CMYK image can return a shorter view of the linearized pixels.
        if (temporary.buffer === data?.buffer) temporary.fill(0, data.byteLength);
        else temporary.fill(0);
      }
    }`);
  source = replace(source, '    let decoder;\n    try {\n      const bytes = this.canAsyncDecodeImageFromBuffer',
    '    let decoder, ownedExifCopy;\n    try {\n      const bytes = this.canAsyncDecodeImageFromBuffer');
  source = replace(source, '        data.fill(0x00, useImageDecoder.exifStart, useImageDecoder.exifEnd);',
    '        if (this.filensDecodedBuffers) ownedExifCopy = data;\n        data.fill(0x00, useImageDecoder.exifStart, useImageDecoder.exifEnd);');
  return replace(source, '      decoder?.close();\n    }\n  }\n  get isImageStream()', `      try {
        decoder?.close();
      } finally {
        ownedExifCopy?.fill(0);
      }
    }
  }
  get isImageStream()`);
}

function patchImageCodec(source: string, name: string, filename: string, signature: string, decode: string,
  wasmExport: string): string {
  const start = source.indexOf(`class ${name} {`);
  const end = source.indexOf('\n}', start);
  if (start < 0 || end < 0) throw new Error(`PDF.js changed its ${name} decoder.`);
  let codec = replace(source.slice(start, end), '  static #buffer = null;\n  static #handler = null;\n  static #modulePromise = null;',
    '  static #modulePromises = new WeakMap();');
  codec = replace(codec, '    handler,\n    useWasm,', '    useWasm,');
  codec = replace(codec, '    if (!useWorkerFetch) {\n      this.#handler = handler;\n    }\n', '');
  codec = replace(codec, `  static async #instantiateWasm(fallbackCallback, imports, successCallback) {
    const filename = "${filename}";
    try {
      if (!this.#buffer) {
        if (this.#useWorkerFetch) {
          this.#buffer = await fetchBinaryData(\`\${this.#wasmUrl}\${filename}\`);
        } else {
          this.#buffer = await this.#handler.sendWithPromise("FetchBinaryData", {
            type: "wasmFactory",
            filename
          });
        }
      }
      const results = await WebAssembly.instantiate(this.#buffer, imports);`, `  static async #instantiateWasm(handler, fallbackCallback, imports, successCallback) {
    const filename = "${filename}";
    try {
      const bytes = await (this.#useWorkerFetch ? fetchBinaryData(\`\${this.#wasmUrl}\${filename}\`)
        : handler.sendWithPromise("FetchBinaryData", { type: "wasmFactory", filename }));
      const results = await WebAssembly.instantiate(bytes, imports);`);
  codec = replace(codec, '    } finally {\n      this.#handler = null;\n    }', '    }');
  codec = replace(codec, `${signature} {\n    if (!this.#modulePromise) {`, `${signature.slice(0, -1)}, manager) {
    // PDF.js's main-thread fallback shares this class across documents.
    if (manager?.filensImageClosed) throw new AbortException("PDF image decoder closed");
    const key = manager ?? this;
    let modulePromise = this.#modulePromises.get(key);
    if (!modulePromise) {`);
  codec = replace(codec, 'instantiateWasm: this.#instantiateWasm.bind(this, resolve)',
    'instantiateWasm: this.#instantiateWasm.bind(this, manager?.filensImageHandler, resolve)');
  codec = replace(codec, `      this.#modulePromise = Promise.race(promises);
    }
    const module = await this.#modulePromise;
    if (!module) {`, `      modulePromise = Promise.race(promises);
      this.#modulePromises.set(key, modulePromise);
    }
    const module = await modulePromise;
    if (manager?.filensImageClosed) throw new AbortException("PDF image decoder closed");
    if (!module) {
      if (this.#modulePromises.get(key) === modulePromise) this.#modulePromises.delete(key);`);
  codec = replace(codec, '      if (ptr) {\n        module._free(ptr);',
    '      if (ptr) {\n        module.clearImageMemory?.(ptr, bytes.length);\n        module._free(ptr);');
  codec = replace(codec, '  static cleanup() {\n    this.#modulePromise = null;', `  static cleanup(manager, clear) {
    const key = manager ?? this;
    if (clear) this.#modulePromises.get(key)?.then(module => {
      module?.clearImageMemory?.();
    }, () => {});
    this.#modulePromises.delete(key);`);
  if (name === 'JBig2WasmImage') {
    codec = replace(codec, '      if (globalsPtr) {\n        module._free(globalsPtr);',
      '      if (globalsPtr) {\n        module.clearImageMemory(globalsPtr, globals.length);\n        module._free(globalsPtr);');
  }
  source = source.slice(0, start) + codec + source.slice(end);
  source = replace(source, `  var _malloc, _free, ${wasmExport},`, `  Module["clearImageMemory"] = (pointer = 0, length = HEAPU8.length) => {
    HEAPU8.fill(0, pointer, pointer + length);
  };
  var _malloc, _free, ${wasmExport},`);
  return replace(source, `${name}.decode(${decode})`,
    `${name}.decode(${decode}, this.dict?.xref?.pdfManager)`);
}

function patchIccLoading(source: string): string {
  const glueStart = source.indexOf('class QCMS {');
  const asyncLoader = source.indexOf('async function __wbg_load(', glueStart);
  const importsStart = source.indexOf('function __wbg_get_imports()', asyncLoader);
  const importsEnd = source.indexOf('function __wbg_init_memory(', importsStart);
  const glueEnd = source.indexOf(';// ./src/core/colorspace.js', importsEnd);
  const colorStart = source.indexOf('class IccColorSpace extends ColorSpace {', glueEnd);
  const optionsStart = source.indexOf('  static setOptions({', colorStart);
  const end = source.indexOf('\nclass CmykICCBasedCS', optionsStart);
  if ([glueStart, asyncLoader, importsStart, importsEnd, glueEnd, colorStart, optionsStart, end].includes(-1)) {
    throw new Error('PDF.js changed its ICC color space loader.');
  }
  const glue = replace(source.slice(glueStart, asyncLoader) + source.slice(importsStart, importsEnd),
    '  static _makeHexColor = null;', `  static clear() {
    new Uint8Array(this._memory.buffer).fill(0);
    this.#memoryArray = this._memory = this._destBuffer = null;
    this._cssColor = "";
  }`).replace('QCMS._makeHexColor(', 'Util.makeHexColor(');
  let color = source.slice(colorStart, optionsStart);
  color = replace(color, '  static #useWasm = true;\n  static #wasmUrl = null;\n', '');
  color = replace(color, '    if (!IccColorSpace.isUsable) {\n      throw new Error("No ICC color space support");\n    }\n', '');
  color = replace(color, '      qcms_drop_transformer(transformer);', '      if (wasm) qcms_drop_transformer(transformer);');
  color = replace(color, `    this.#convertPixel(src, srcOffset, true);
    return QCMS._cssColor;`, `    try {
      this.#convertPixel(src, srcOffset, true);
      return QCMS._cssColor;
    } finally {
      QCMS._cssColor = "";
    }`);
  color = replace(color, `    this.#convertPixel(src, srcOffset, false);
    QCMS._destBuffer = null;`, `    try {
      this.#convertPixel(src, srcOffset, false);
    } finally {
      QCMS._destBuffer = null;
    }`);
  color = replace(color, `    qcms_convert_array(this.#transformer, src);
    QCMS._mustAddAlpha = false;
    QCMS._destBuffer = null;`, `    try {
      qcms_convert_array(this.#transformer, src);
    } finally {
      QCMS._mustAddAlpha = false;
      QCMS._destBuffer = null;
    }`);
  for (const method of ['getRgbHex(src, srcOffset)', 'getRgbItem(src, srcOffset, dest, destOffset)',
    'getRgbBuffer(src, srcOffset, count, dest, destOffset, bits, alpha01)']) {
    color = replace(color, `  ${method} {`, `  ${method} {
    if (!wasm) throw new AbortException("PDF ICC converter closed");`);
  }
  // Bind the upstream converters and their callbacks to one memory. Only unprotected documents share an instance.
  source = source.slice(0, glueStart) + source.slice(glueEnd, colorStart) + `function createPdfIcc(module) {
${glue}
  wasm = new WebAssembly.Instance(module, __wbg_get_imports()).exports;
  wasm.__wbindgen_start();
  QCMS._memory = wasm.memory;
${color}}
  return { ColorSpace: IccColorSpace, clear() {
    QCMS.clear();
    cachedUint8ArrayMemory0 = wasm = null;
  } };
}
class PdfIcc {
  static #module;
  static #shared;
  static #requests = new WeakMap();
  static get isUsable() {
    return !!this.#module;
  }
  static get shared() {
    return this.#shared ??= this.#create();
  }
  static #create() {
    try {
      return createPdfIcc(this.#module);
    } catch (error) {
      warn(\`ICCBased color space: "\${error}".\`);
      return false;
    }
  }
  static getColorSpace(manager) {
    const handler = manager?.filensImageHandler;
    if (!handler || manager.filensImageClosed || !manager.evaluatorOptions.useWasm) return;
    if (this.#module) {
      const decoder = manager.filensSensitive || manager.pdfDocument.xref.encrypt
        ? (manager.filensIcc ??= this.#create()) : this.shared;
      return decoder?.ColorSpace;
    }
    let request = this.#requests.get(handler);
    if (!request) {
      request = { ready: Promise.withResolvers(), pending: true };
      this.#requests.set(handler, request);
      const filename = "qcms_bg.wasm";
      const { useWorkerFetch, wasmUrl } = manager.evaluatorOptions;
      const bytes = useWorkerFetch && wasmUrl ? fetchBinaryData(wasmUrl + filename)
        : handler.sendWithPromise("FetchBinaryData", { type: "wasmFactory", filename });
      bytes.then(data => request.pending && !this.#module ? WebAssembly.compile(data) : null).then(module => {
        if (module && request.pending) this.#module ??= module;
      }).catch(error => {
        if (request.pending && !this.#module) warn(\`ICCBased color space: "\${error}".\`);
      }).finally(() => this.finishLoad(handler));
    }
    if (request.pending) throw new PdfIccPending(request.ready.promise);
  }
  static finishLoad(handler) {
    const request = this.#requests.get(handler);
    if (request?.pending) {
      request.pending = false;
      request.ready.resolve();
    }
  }
}
class PdfIccPending extends Error {
  constructor(ready) {
    super("Loading the PDF ICC color converter");
    this.ready = ready;
  }
}` + source.slice(end);
  source = replace(source, 'class CmykICCBasedCS extends IccColorSpace {', 'class CmykICCBasedCS {');
  source = replace(source, '    super(iccProfile, "DeviceCMYK", 4);', '    return new PdfIcc.shared.ColorSpace(iccProfile, "DeviceCMYK", 4);');
  source = replace(source, '    if (IccColorSpace.isUsable) {\n      if (this.#iccUrl)', '    if (PdfIcc.isUsable) {\n      if (this.#iccUrl)');
  source = replace(source, '    IccColorSpace.setOptions(options);\n', '');
  source = replace(source, `          if (IccColorSpace.isUsable) {
            try {
              const iccCS = new IccColorSpace(`, `          const IccCS = PdfIcc.getColorSpace(xref.pdfManager);
          if (IccCS) {
            try {
              const iccCS = new IccCS(`);
  source = replace(source, `if (asyncIfNotCached && !(ex instanceof MissingDataException)) {`,
    `if (asyncIfNotCached && !(ex instanceof MissingDataException || ex instanceof PdfIccPending)) {`);
  source = replace(source, `      if (ex instanceof MissingDataException) {
        throw ex;
      }
      warn(ex);
      return new DummyShading();`, `      if (ex instanceof MissingDataException || ex instanceof PdfIccPending) {
        throw ex;
      }
      warn(ex);
      return new DummyShading();`);
  source = replace(source, '        return new FreeTextAnnotation(parameters);',
    '        return ObjectLoader.withUsedRanges(xref, null, () => new FreeTextAnnotation(parameters));');
  source = replace(source, '      warn(`parseAppearanceStream - ignoring errors: "${reason}".`);',
    `      if (reason instanceof PdfIccPending) {
        this.stream.reset();
        throw reason;
      }
      warn(\`parseAppearanceStream - ignoring errors: "\${reason}".\`);`);
  return replace(source, '      pdfManager?.updatePassword(null);\n      terminated = true;',
    '      pdfManager?.updatePassword(null);\n      PdfIcc.finishLoad(handler);\n      terminated = true;');
}

function patchProtectedWorkerInput(source: string): string {
  source = replace(source, '  static createDocumentHandler(docParams, port) {', `  static createDocumentHandler(docParams, port) {
    const sensitive = docParams.filensSensitive || docParams.password != null;`);
  source = replace(source, '      const pdfManagerArgs = {\n        source: null,',
    '      const pdfManagerArgs = {\n        source: null,\n        filensSensitive: sensitive,');
  source = replace(source, 'class BasePdfManager {\n  constructor({\n    docBaseUrl,',
    'class BasePdfManager {\n  constructor({\n    filensSensitive,\n    docBaseUrl,');
  source = replace(source, '    this._docBaseUrl = parseDocBaseUrl(docBaseUrl);',
    '    this.filensSensitive = filensSensitive;\n    this._docBaseUrl = parseDocBaseUrl(docBaseUrl);');
  source = replace(source, '        fullReader = pdfStream.getFullReader();', `        fullReader = pdfStream.getFullReader();
      pdfStream.filensSensitive = sensitive;`);
  source = replace(source, '        loaded = 0;\n      fullReader.headersReady', `        loaded = 0;
      const discardChunks = () => {
        if (sensitive) for (const bytes of cachedChunks) new Uint8Array(bytes).fill(0);
        cachedChunks = [];
      };
      fullReader.headersReady`);
  source = replace(source, '        if (!fullReader.isRangeSupported) {', '        if (terminated || !fullReader.isRangeSupported) {');
  source = replace(source, '                  pdfManagerArgs.source = arrayBuffersToBytes(cachedChunks);',
    `                  pdfManagerArgs.source = arrayBuffersToBytes(cachedChunks);
                  if (cachedChunks.length > 1) discardChunks();`);
  source = replace(source, '            ensureNotTerminated();\n            if (done) {', `            if (terminated && sensitive && value) new Uint8Array(value).fill(0);
            ensureNotTerminated();
            if (done) {`);
  source = replace(source, '        pdfManagerCapability.reject(reason);\n        cancelXHRs = null;',
    '        discardChunks();\n        pdfStream.cancelAllRequests(reason);\n        pdfManagerCapability.reject(reason);\n        cancelXHRs = null;');
  source = replace(source, '        pdfManagerCapability.reject(e);\n        cancelXHRs = null;',
    '        discardChunks();\n        pdfManagerCapability.reject(e);\n        cancelXHRs = null;');
  source = replace(source, '      cancelXHRs = reason => {\n        pdfStream.cancelAllRequests(reason);',
    '      cancelXHRs = reason => {\n        discardChunks();\n        pdfStream.cancelAllRequests(reason);');
  source = replace(source, '      stream.onReceiveProgressiveData(chunk);', `      try {
        if (!this.aborted) stream.onReceiveProgressiveData(chunk);
      } finally {
        if (this.pdfStream.filensSensitive) new Uint8Array(chunk).fill(0);
      }
      if (this.aborted) return;`);
  source = replace(source, '      function onFailure(ex) {\n        ensureNotTerminated();',
    '      function onFailure(ex) {\n        if (terminated) return;');
  source = replace(source, '      function pdfManagerReady() {\n        ensureNotTerminated();',
    '      function pdfManagerReady() {\n        if (terminated) return;');
  source = replace(source, '      function onSuccess(doc) {\n        ensureNotTerminated();',
    '      function onSuccess(doc) {\n        if (terminated) return;\n        pdfManager.updatePassword(null);');
  source = replace(source, 'loadDocument(false).then(onSuccess, function (reason) {\n          ensureNotTerminated();',
    'loadDocument(false).then(onSuccess, function (reason) {\n          if (terminated) return;');
  source = replace(source, 'pdfManager.requestLoadedStream().then(function () {\n            ensureNotTerminated();',
    'pdfManager.requestLoadedStream().then(function () {\n            if (terminated) return;');
  source = replace(source, '        if (terminated) {\n          newPdfManager.terminate(new AbortException("Worker was terminated."));\n          throw new Error("Worker was terminated");',
    `        if (terminated) {
          newPdfManager.terminate(new AbortException("Worker was terminated."));
          if (sensitive) clearPdfWorkerBytes(newPdfManager.pdfDocument.stream.bytes);
          newPdfManager.pdfDocument.xref.closeFilensDecodedBuffers();
          return;`);
  source = replace(source, '    handler.on("Terminate", function (data) {\n      terminated = true;',
    `    handler.on("Terminate", function (data) {
      const input = sensitive ? pdfManager?.pdfDocument.stream.bytes ?? docParams?.data : undefined;
      const xref = pdfManager?.pdfDocument.xref;
      const key = xref?.encrypt?.encryptionKey;
      pdfManager?.updatePassword(null);
      terminated = true;`);
  source = replace(source, `      return Promise.all(waitOn).then(function () {
        handler.destroy();
        handler = null;
      });`, `      return Promise.allSettled(waitOn).then(results => {
        clearPdfWorkerBytes(input);
        clearPdfCryptoBytes(key);
        xref?.closeFilensDecodedBuffers();
        handler.destroy();
        handler = null;
        const failure = results.find(result => result.status === "rejected");
        if (failure) throw failure.reason;
      });`);
  return replace(source, '      setupDoc(docParams);\n      docParams = null;',
    '      if (data) docParams.data = data;\n      setupDoc(docParams);\n      docParams = null;');
}

function patchTextRanges(source: string, pageRefs: string): string {
  // A signal belongs to one text stream, including when another reader needs the same range.
  source = replace(source, '  async ensure(obj, prop, args) {\n    try {',
    '  async ensure(obj, prop, args, signal) {\n    signal?.throwIfAborted();\n    try {');
  source = replace(source, '      await this.requestRange(ex.begin, ex.end);\n      return this.ensure(obj, prop, args);',
    '      await this.streamManager.requestRange(ex.begin, ex.end, signal, true);\n      return this.ensure(obj, prop, args, signal);');
  source = replace(source, '  ensureCatalog(prop, args) {\n    return this.ensure(this.pdfDocument.catalog, prop, args);',
    '  ensureCatalog(prop, args, signal) {\n    return this.ensure(this.pdfDocument.catalog, prop, args, signal);');
  source = replace(source, '  ensureDoc(prop, args) {\n    return this.ensure(this.pdfDocument, prop, args);',
    '  ensureDoc(prop, args, signal) {\n    return this.ensure(this.pdfDocument, prop, args, signal);');
  source = replace(source, '  async getContentStream() {\n    const content = await this.pdfManager.ensure(this, "content");',
    `  async getContentStream(signal) {
    const manager = this.pdfManager.streamManager;
    let content;
    if (signal && manager?.disableAutoFetch && !manager.pdfStream.filensBlobRanges && !this.xref.stream.isDataLoaded) {
      content = await this.pageDict.getAsync("Contents", undefined, undefined, signal);
      if (Array.isArray(content)) {
        content = content.slice();
        const refs = [];
        for (let index = 0; index < content.length; index++) if (content[index] instanceof Ref) refs.push(index);
        // Queue independent reads together while preserving content and graphics state in array order.
        for (let pending = refs; pending.length;) {
          signal.throwIfAborted();
          const missing = [];
          pending = pending.filter(index => {
            try { content[index] = this.xref.fetch(content[index], this.pageDict.suppressEncryption); }
            catch (error) {
              if (!(error instanceof MissingDataException)) throw error;
              missing.push(error);
              return true;
            }
            return false;
          });
          if (missing.length) await manager.requestRanges(missing, signal, true);
        }
      }
    } else content = await this.pdfManager.ensure(this, "content", undefined, signal);`);
  source = replace(source, `  async loadResources(keys) {
    await (this.#resourcesPromise ??= this.pdfManager.ensure(this, "resources"));
    await ObjectLoader.load(this.resources, keys, this.xref);
  }
  async #getMergedResources(streamDict, keys) {`, `  async loadResources(keys, signal) {
    // Only requests without a cancellation signal reuse the document-lifetime promise.
    if (signal) await this.pdfManager.ensure(this, "resources", undefined, signal);
    else await (this.#resourcesPromise ??= this.pdfManager.ensure(this, "resources"));
    await ObjectLoader.load(this.resources, keys, this.xref, signal);
  }
  async #getMergedResources(streamDict, keys, signal) {`);
  source = replace(source, 'await ObjectLoader.load(localResources, keys, this.xref);',
    'await ObjectLoader.load(localResources, keys, this.xref, signal);');
  source = replace(source, '  async #getMergedResources(streamDict, keys, signal) {\n    const localResources',
    '  async #getMergedResources(streamDict, keys, signal) {\n    signal?.throwIfAborted();\n    const localResources');
  source = replace(source, '    this.xref = xref;\n  }\n  async load() {\n    const {\n      keys,\n      dict',
    '    this.xref = xref;\n  }\n  async load(signal) {\n    const {\n      keys,\n      dict');
  source = replace(source, 'await this.#walk(nodesToVisit);', 'await this.#walk(nodesToVisit, signal);');
  source = replace(source, '  async #walk(nodesToVisit) {', '  async #walk(nodesToVisit, signal) {\n    signal?.throwIfAborted();');
  source = replace(source, '            warn(`ObjectLoader.#walk - requesting all data: "${ex}".`);\n            await this.xref.stream.manager.requestAllChunks();', `            const manager = this.xref.stream.manager;
            if (manager.disableAutoFetch) {
              // The evaluator still resolves resources it uses. More bytes cannot repair this reference.
              warn("ObjectLoader.#walk - could not prefetch " + currentNode + ": " + ex);
              continue;
            }
            warn("ObjectLoader.#walk - requesting all data: " + ex);
            if (signal) await manager.requestRange(0, manager.length, signal, true);
            else await manager.requestAllChunks();`);
  source = replace(source, 'await this.xref.stream.manager.requestRanges(pendingRequests);',
    'await this.xref.stream.manager.requestRanges(pendingRequests, signal, true);');
  source = replace(source, 'await this.#walk(nodesToRevisit);', 'await this.#walk(nodesToRevisit, signal);');
  source = replace(source, '  static async load(obj, keys, xref) {', '  static async load(obj, keys, xref, signal) {');
  source = replace(source, 'await objLoader.load();', 'await objLoader.load(signal);');
  source = replace(source, `    intersector = null
  }) {
    const contentStreamPromise = this.getContentStream();
    const resourcesPromise = this.loadResources(RESOURCES_KEYS_TEXT_CONTENT);
    const langPromise = this.pdfManager.ensureCatalog("lang");
    const [contentStream,, lang] = await Promise.all([contentStreamPromise, resourcesPromise, langPromise]);
    const resources = await this.#getMergedResources(contentStream.dict, RESOURCES_KEYS_TEXT_CONTENT);`,
    `    intersector = null,
    signal
  }) {
    const contentStreamPromise = this.getContentStream(signal);
    const resourcesPromise = this.loadResources(RESOURCES_KEYS_TEXT_CONTENT, signal);
    const langPromise = this.pdfManager.ensureCatalog("lang", undefined, signal);
    const [contentStream,, lang] = await Promise.all([contentStreamPromise, resourcesPromise, langPromise]);
    signal?.throwIfAborted();
    const resources = await this.#getMergedResources(contentStream.dict, RESOURCES_KEYS_TEXT_CONTENT, signal);`);
  source = replace(source, '  getPage(pageIndex) {\n    const cachedPromise = this.#pagePromises.get(pageIndex);',
    '  getPage(pageIndex, cache = true, signal) {\n    signal?.throwIfAborted();\n    const cachedPromise = this.#pagePromises.get(pageIndex);');
  source = replace(source, 'class PDFDocument {', pageRefs.replace('export class', 'class') + '\nclass PDFDocument {');
  source = replace(source, '  #pagePromises = new Map();', '  #pagePromises = new Map();\n  #searchPageRefs = new PdfPageRefs(Ref.get);');
  source = replace(source, '    let promise;\n    if (xfaFactory) {\n      promise = Promise.resolve([Dict.empty, null]);',
    `    let promise;
    const searchRef = this.#searchPageRefs.get(pageIndex);
    if (searchRef) {
      promise = this.xref.fetchAsync(searchRef, undefined, signal).then(dict => [dict, searchRef]);
    } else if (xfaFactory) {
      promise = Promise.resolve([Dict.empty, null]);`);
  source = replace(source, '    promise = promise.then(([pageDict, ref]) => new Page({',
    `    const createPage = ([pageDict, ref]) => new Page({`);
  source = replace(source, '    }));\n    this.#pagePromises.set(pageIndex, promise);\n    return promise;\n  }\n  async checkFirstPage',
    `    });
    promise = promise.then(entry => {
      signal?.throwIfAborted();
      const existing = this.#pagePromises.get(pageIndex);
      if (signal && existing) return existing;
      const ref = entry[1];
      if (!cache && ref && !existing) this.#searchPageRefs.set(pageIndex, ref);
      const page = createPage(entry);
      if (signal && cache) {
        this.#searchPageRefs.delete(pageIndex);
        this.#pagePromises.set(pageIndex, Promise.resolve(page));
      }
      return page;
    });
    // A cancelled lookup is safe to retry because the worker caches only its completed page.
    if (cache && !signal) {
      this.#searchPageRefs.delete(pageIndex);
      this.#pagePromises.set(pageIndex, promise);
    }
    return promise;
  }
  async checkFirstPage`);
  source = replace(source, '  getPage(pageIndex) {\n    return this.pdfDocument.getPage(pageIndex);',
    '  getPage(pageIndex, cache, signal) {\n    return this.pdfDocument.getPage(pageIndex, cache, signal);');
  source = replace(source, `      pdfManager.getPage(pageId).then(function (page) {
        const task = new WorkerTask("GetTextContent: page " + pageIndex);
        startWorkerTask(task);
        const start = verbosity >= VerbosityLevel.INFOS ? Date.now() : 0;
        page.extractTextContent({
          handler,
          task,
          sink,
          includeMarkedContent,
          disableNormalization
        }).then(function () {
          finishWorkerTask(task);
          if (start) {
            info(\`page=\${pageIndex + 1} - getTextContent: time=\` + \`\${Date.now() - start}ms\`);
          }
          sink.close();
        }, function (reason) {
          finishWorkerTask(task);
          if (task.terminated) {
            return;
          }
          sink.error(reason);
        });
      });`, `      const controller = data.filensCancelRanges ? new AbortController() : undefined;
      if (data.filensSearch && controller) backgroundPdfRanges.add(controller.signal);
      let task;
      sink.onCancel = () => {
        task?.terminate();
        controller?.abort(new AbortException("PDF text read cancelled."));
      };
      // Reuse a page the renderer already opened. A search alone need not keep it.
      void pdfManager.getPage(pageId, false, controller?.signal).then(async page => {
        if (sink.isCancelled || terminated) return;
        task = new WorkerTask("GetTextContent: page " + pageIndex);
        task.rangeSignal = controller?.signal;
        startWorkerTask(task);
        const start = verbosity >= VerbosityLevel.INFOS ? Date.now() : 0;
        await page.extractTextContent({
          handler,
          task,
          sink,
          includeMarkedContent,
          disableNormalization,
          signal: controller?.signal
        });
        if (task.terminated) return;
        if (task.rangeError) throw task.rangeError;
        if (start) info("page=" + (pageIndex + 1) + " - getTextContent: time=" + (Date.now() - start) + "ms");
        sink.close();
      }).catch(reason => {
        if (!sink.isCancelled && !task?.terminated && !terminated) sink.error(reason);
      }).finally(() => {
        controller?.abort();
        if (task) finishWorkerTask(task);
      });`);
  source = replace(source, '      if (this.options.ignoreErrors) {\n        warn(`getTextContent - ignoring errors during',
    '      if (task.terminated) return;\n      if (this.options.ignoreErrors) {\n        warn(`getTextContent - ignoring errors during');
  return source;
}

function patchPageLookupRanges(source: string): string {
  source = replace(source, '  async fetchAsync(ref, suppressEncryption) {\n    try {',
    '  async fetchAsync(ref, suppressEncryption, signal) {\n    signal?.throwIfAborted();\n    try {');
  source = replace(source, '      await this.pdfManager.requestRange(ex.begin, ex.end);\n      return this.fetchAsync(ref, suppressEncryption);',
    `      if (signal && this.pdfManager.streamManager) await this.pdfManager.streamManager.requestRange(ex.begin, ex.end, signal, true);
      else await this.pdfManager.requestRange(ex.begin, ex.end);
      return this.fetchAsync(ref, suppressEncryption, signal);`);
  const start = source.indexOf('  async getPageDict(pageIndex) {');
  const end = source.indexOf('  async getAllPageDicts(', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its page tree lookup.');
  const original = source.slice(start, end);
  let lookup = replace(original, '  async getPageDict(pageIndex) {', `  #filensFlatPages;
  #filensPagePrefixes = new WeakMap();
  async #getFilensLastPageDict(pageIndex) {
    const root = this.toplevelPagesDict, parent = this.#catDict.getRaw("Pages");
    const kids = await this.pdfManager.ensure(root, "get", ["Kids"]);
    if (!(parent instanceof Ref) || !Array.isArray(kids) || kids.length !== pageIndex + 1) return;
    const descending = kids[0]?.num > kids.at(-1)?.num;
    let ordered = true, previous = descending ? Infinity : -Infinity;
    for (const ref of kids) {
      if (!(ref instanceof Ref) || ref.num === parent.num || ref.num === previous) return;
      const entry = this.xref.getEntry(ref.num);
      if (!entry || ref.gen !== (entry.uncompressed ? entry.gen : 0)) return;
      ordered &&= descending ? ref.num < previous : ref.num > previous;
      previous = ref.num;
    }
    if (!ordered) {
      // Monotonic object numbers already prove that the children are distinct.
      const numbers = new Set();
      for (const ref of kids) {
        if (numbers.has(ref.num)) return;
        numbers.add(ref.num);
      }
    }
    const leaf = dict => {
      if (!(dict instanceof Dict) || dict.has("Kids") || !isName(dict.getRaw("Type"), "Page")) return false;
      const ref = dict.getRaw("Parent");
      return ref instanceof Ref && ref.num === parent.num && ref.gen === parent.gen;
    };
    // The first dictionary is already open. Check the opposite endpoint without reading intermediate siblings.
    if (!leaf(await this.xref.fetchAsync(kids[0]))) return;
    const ref = kids.at(-1), last = await this.xref.fetchAsync(ref);
    if (!leaf(last)) return;
    this.pageKidsCountCache.put(ref, 1);
    this.#filensFlatPages = { kids, leaf, ordered, descending, prefix: 1, suffix: pageIndex };
    return [last, ref];
  }
  async #getFilensFlatPageDict(pageIndex, signal) {
    const tree = this.#filensFlatPages;
    const needsCheck = () => pageIndex >= tree.prefix && pageIndex < tree.suffix;
    if (needsCheck()) {
      signal?.throwIfAborted();
      const fromEnd = pageIndex >= Math.floor(tree.kids.length / 2);
      const controller = new AbortController();
      const abort = () => controller.abort(signal.reason);
      signal?.addEventListener("abort", abort, { once: true });
      const parallel = this.pdfManager.streamManager.pdfStream.filensBlobRanges ? 1 : MAX_PARALLEL_RANGES;
      const checkpoint = this.#filensScanCheckpoint(controller.signal);
      try {
        while (this.#filensFlatPages === tree && needsCheck()) {
          const pause = checkpoint();
          if (pause) {
            await pause;
            continue;
          }
          const first = fromEnd ? Math.max(pageIndex, tree.suffix - parallel) : tree.prefix;
          const end = fromEnd ? tree.suffix : Math.min(pageIndex + 1, first + parallel);
          const refs = tree.kids.slice(first, end);
          await Promise.all(refs.map(async ref => {
            const dict = await this.xref.fetchAsync(ref, undefined, controller.signal);
            if (!tree.leaf(dict)) throw new FormatError("Invalid leaf in flat PDF page tree.");
          }));
          controller.signal.throwIfAborted();
          for (const ref of refs) this.pageKidsCountCache.put(ref, 1);
          // A concurrent page lookup may already have extended the checked interval.
          if (fromEnd) tree.suffix = Math.min(tree.suffix, first);
          else tree.prefix = Math.max(tree.prefix, end);
        }
      } catch (error) {
        signal?.throwIfAborted();
        if (!(error instanceof XRefEntryException || error instanceof FormatError)) throw error;
        if (this.#filensFlatPages === tree) this.#filensFlatPages = undefined;
      } finally {
        controller.abort();
        signal?.removeEventListener("abort", abort);
      }
    }
    if (this.#filensFlatPages !== tree) return;
    const ref = tree.kids[pageIndex];
    if (ref) return [await this.xref.fetchAsync(ref, undefined, signal), ref];
  }
  async getPageDict(pageIndex, signal, checkLastPage) {
    signal?.throwIfAborted();
    const endpoint = checkLastPage && this.pdfManager.streamManager?.disableAutoFetch;
    if (endpoint || this.#filensFlatPages) {
      const match = endpoint ? await this.#getFilensLastPageDict(pageIndex) : await this.#getFilensFlatPageDict(pageIndex, signal);
      if (match) return match;
    }`);
  for (const reference of ['currentNode', 'type', 'count', 'kids']) lookup = replace(lookup,
    `xref.fetchAsync(${reference})`, `xref.fetchAsync(${reference}, undefined, signal)`, reference === 'type' ? 2 : 1);
  lookup = replace(lookup, '    const nodesToVisit = [this.toplevelPagesDict];',
    '    const checkpoint = this.#filensScanCheckpoint(signal);\n    const nodesToVisit = [{ kids: [this.toplevelPagesDict], next: 0 }];');
  lookup = replace(lookup, '      const currentNode = nodesToVisit.pop();', `      const frame = nodesToVisit.at(-1);
      const pause = checkpoint?.();
      if (pause) await pause;
      if (frame.next === frame.kids.length) {
        nodesToVisit.pop();
        continue;
      }
      let currentNode = frame.kids[frame.next++];`);
  lookup = replace(lookup, '        nodesToVisit.push(obj);\n        continue;', `        // A branch or invalid child found by the regular walk invalidates the flat-tree shortcut.
        this.#filensFlatPages = undefined;
        currentNode = obj;`);
  lookup = replace(lookup, `      for (let last = kids.length - 1; last >= 0; last--) {
        const lastKid = kids[last];
        nodesToVisit.push(lastKid);
        if (currentNode === this.toplevelPagesDict && lastKid instanceof Ref && !pageDictCache.has(lastKid)) {
          pageDictCache.put(lastKid, xref.fetchAsync(lastKid));
        }
      }`, `      if (!signal && !this.pdfManager.streamManager?.disableAutoFetch && currentNode === this.toplevelPagesDict) {
        for (let last = kids.length - 1; last >= 0; last--) {
          const kid = kids[last];
          if (kid instanceof Ref && !pageDictCache.has(kid)) pageDictCache.put(kid, xref.fetchAsync(kid));
        }
      }
      const target = pageIndex - currentPageIndex;
      const prefix = this.#filensPagePrefixes.get(kids);
      let next = 0, skipped = 0;
      if (prefix && prefix.skipped <= target) ({ next, skipped } = prefix);
      // Keep the latest checked position so sequential lookups can resume after a backward jump.
      for (; next < kids.length; next++) {
        const pause = checkpoint?.();
        if (pause) await pause;
        const kid = kids[next];
        const count = kid instanceof Ref ? pageKidsCountCache.get(kid) : undefined;
        if (!(count >= 0 && skipped + count <= target)) break;
        skipped += count;
      }
      if (next !== (prefix?.next ?? 0)) this.#filensPagePrefixes.set(kids, { next, skipped });
      currentPageIndex += skipped;
      nodesToVisit.push({ kids, next });`);
  source = replace(source, original, lookup);
  source = replace(source, '    this.pageKidsCountCache.clear();',
    '    this.pageKidsCountCache.clear();\n    this.#filensPagePrefixes = new WeakMap();');
  source = replace(source, '    this.#actualNumPages = num;',
    '    this.#actualNumPages = num;\n    this.#filensFlatPages = undefined;\n    this.#filensPagePrefixes = new WeakMap();');
  source = replace(source, '  getPage(pageIndex, cache = true, signal) {', '  getPage(pageIndex, cache = true, signal, checkLastPage) {');
  source = replace(source, 'await this.getPage(numPages - 1);', 'await this.getPage(numPages - 1, true, undefined, !recoveryMode && !this.linearization);');
  source = replace(source, 'async #getLinearizationPage(pageIndex) {', 'async #getLinearizationPage(pageIndex, signal) {');
  source = replace(source, '      const obj = await xref.fetchAsync(ref);\n      if (obj instanceof Dict) {\n        let type = obj.getRaw("Type");\n        if (type instanceof Ref) {\n          type = await xref.fetchAsync(type);',
    '      const obj = await xref.fetchAsync(ref, undefined, signal);\n      if (obj instanceof Dict) {\n        let type = obj.getRaw("Type");\n        if (type instanceof Ref) {\n          type = await xref.fetchAsync(type, undefined, signal);');
  source = replace(source, '      warn(`_getLinearizationPage: "${reason.message}".`);\n      return catalog.getPageDict(pageIndex);',
    '      signal?.throwIfAborted();\n      warn(`_getLinearizationPage: "${reason.message}".`);\n      return catalog.getPageDict(pageIndex, signal);');
  source = replace(source, 'promise = this.#getLinearizationPage(pageIndex);', 'promise = this.#getLinearizationPage(pageIndex, signal);');
  source = replace(source, 'promise = catalog.getPageDict(pageIndex);', 'promise = catalog.getPageDict(pageIndex, signal, checkLastPage);');
  return replace(source, `    handler.on("GetPage", function (data) {
      return pdfManager.getPage(data.pageIndex).then(function (page) {
        return Promise.all([pdfManager.ensure(page, "rotate"), pdfManager.ensure(page, "ref"), pdfManager.ensure(page, "userUnit"), pdfManager.ensure(page, "view")]).then(function ([rotate, ref, userUnit, view]) {
          return {
            rotate,
            ref,
            refStr: ref?.toString() ?? null,
            userUnit,
            view
          };
        });
      });
    });`, `    handler.on("GetPage", function (data, sink) {
      const read = async signal => {
        const page = await pdfManager.getPage(data.pageIndex, !signal, signal);
        const [rotate, ref, userUnit, view] = await Promise.all(
          ["rotate", "ref", "userUnit", "view"].map(key => pdfManager.ensure(page, key, undefined, signal)));
        return { rotate, ref, refStr: ref?.toString() ?? null, userUnit, view };
      };
      if (!sink) return read();
      const controller = new AbortController();
      sink.onCancel = () => controller.abort(new AbortException("PDF page lookup cancelled."));
      void read(controller.signal).then(info => {
        if (sink.isCancelled || terminated) return;
        sink.enqueue(info);
        sink.close();
      }, reason => {
        if (!sink.isCancelled && !terminated) sink.error(reason);
      }).finally(() => controller.abort());
    });
    handler.on("ReleasePage", ({ pageIndex, ref }) => pdfManager.pdfDocument.releasePage(pageIndex, ref));`);
}

function patchNavigationRanges(source: string): string {
  // Name trees are ordered by stored bytes. Decoded names alone can force a full scan.
  source = replace(source, '        resultObj.dest = stringToPDFString(dest, true);', `        resultObj.dest = stringToPDFString(dest, true);
        if (dest !== resultObj.dest) resultObj.filensDestinationKey = dest;`);
  source = replace(source, '    let kidsOrEntries = xref.fetchIfRef(this.root);', `    let kidsOrEntries = xref.fetchIfRef(this.root);
    if (!(kidsOrEntries instanceof Dict)) return null;`);
  source = replace(source, '        const limits = kid.get("Limits");', `        const limits = kid instanceof Dict ? kid.get("Limits") : null;
        if (!Array.isArray(limits) || limits.length !== 2) return null;`);
  source = replace(source, `  getDestination(id) {
    if (this.hasOwnProperty("destinations")) {
      return this.destinations[id] ?? null;
    }
    const rawDests = this.#readDests();
    for (const obj of rawDests) {
      if (obj instanceof NameTree || obj instanceof Dict) {
        const dest = fetchDest(obj.get(id));
        if (dest) {
          return dest;
        }
      }
    }
    if (rawDests.length) {
      const dest = this.destinations[id];
      if (dest) {
        return dest;
      }
    }
    return null;
  }`, `  getDestination(id, key, signal) {
    if (key === undefined && Object.hasOwn(this, "destinations")) return this.destinations[id] ?? null;
    const scopes = this.#readDests().filter(obj => obj instanceof NameTree || obj instanceof Dict);
    return this.findFilensDestination(scopes, key ?? id, id, signal);
  }
  async findFilensDestination(scopes, rawKey, id, signal) {
    const { pdfManager } = this;
    const read = raw => pdfManager.ensure(this, "readFilensDestination", [raw], signal);
    for (const obj of scopes) {
      const exact = await read(await pdfManager.ensure(obj, "getRaw", [rawKey], signal));
      if (exact) return exact;
    }
    const aliases = [];
    const checkpoint = this.#filensScanCheckpoint(signal);
    for (const obj of scopes) {
      if (obj instanceof NameTree) {
        const result = await this.findFilensNameTreeEntry(obj, rawKey, id, read, signal, checkpoint);
        if (result.exact) return result.exact;
        aliases.push(result.aliases);
      } else {
        const matches = [];
        for (const [name, value] of obj.getRawEntries()) {
          const pause = checkpoint?.();
          if (pause) await pause;
          if (name !== rawKey && stringToPDFString(name, true) === id) matches.push(value);
        }
        aliases.push(matches);
      }
    }
    for (const matches of aliases) for (const value of matches) {
      const dest = await read(value);
      if (dest) return dest;
    }
    return null;
  }
  readFilensDestination(raw) {
    return fetchDest(this.xref.fetchIfRef(raw));
  }
  #filensScanCheckpoint(signal) {
    if (!signal) return;
    let start = performance.now(), inspected = 0;
    // Cached reads resolve in microtasks. Yield so worker cancellation messages can run.
    return () => {
      if (++inspected & 127) return;
      signal.throwIfAborted();
      if (performance.now() - start < 16) return;
      return new Promise(resolve => setTimeout(resolve, 0)).then(() => {
        signal.throwIfAborted();
        start = performance.now();
      });
    };
  }
  async *readFilensTreeEntries(tree, signal, width = 1, checkpoint = this.#filensScanCheckpoint(signal)) {
    const { pdfManager, xref } = this;
    const queue = [tree.root], seen = new Set();
    const read = async ref => {
      const key = ref instanceof Ref ? ref.toString() : ref;
      if (seen.has(key)) throw new FormatError("Duplicate entry in PDF tree.");
      seen.add(key);
      const dict = ref instanceof Ref ? await xref.fetchAsync(ref, undefined, signal) : ref;
      if (!(dict instanceof Dict)) return;
      const branch = dict.has("Kids");
      const entries = await pdfManager.ensure(dict, "get", [branch ? "Kids" : tree._type], signal);
      if (Array.isArray(entries)) return { branch, entries };
    };
    for (let index = 0; index < queue.length;) {
      signal?.throwIfAborted();
      const pause = checkpoint?.();
      if (pause) await pause;
      const nodes = await Promise.all(queue.slice(index, index + width).map(read));
      index += nodes.length;
      for (const node of nodes) {
        if (!node) continue;
        if (node.branch) {
          for (const kid of node.entries) queue.push(kid);
        } else yield node.entries;
      }
    }
  }
  async findFilensNameTreeEntry(tree, rawKey, id, read, signal, checkpoint = this.#filensScanCheckpoint(signal)) {
    const { xref } = this;
    const aliases = new Map();
    for await (const entries of this.readFilensTreeEntries(tree, signal, 1, checkpoint)) {
      for (let i = 0; i < entries.length; i += 2) {
        const pause = checkpoint?.();
        if (pause) await pause;
        const raw = entries[i], value = entries[i + 1];
        const name = raw instanceof Ref ? await xref.fetchAsync(raw, undefined, signal) : raw;
        if (name === rawKey) {
          const exact = await read(value);
          if (exact) return { exact };
        } else if (typeof name === "string" && stringToPDFString(name, true) === id) {
          aliases.set(name, value);
        }
      }
    }
    // Match the decoded name's precedence in the complete map.
    return { aliases: [...aliases.values()].reverse() };
  }`);
  source = replace(source, '  get documentOutline() {', `  get hasFilensOpenAction() {
    return this.#catDict.has("OpenAction");
  }
  get filensOpenDestination() {
    const action = this.#catDict.get("OpenAction");
    if (!(action instanceof Dict)) return action;
    return isName(action.get("S"), "GoTo") ? action.get("D") : null;
  }
  get hasFilensPageLabels() {
    return this.#catDict.has("PageLabels");
  }
  readFilensLabelRange(root, page) {
    const { xref } = this;
    let node = root, bounds;
    for (let depth = 0; depth <= 10 && node instanceof Dict; depth++) {
      if (!node.has("Kids")) {
        if (!bounds) return;
        const entries = node.get("Nums");
        if (!Array.isArray(entries) || entries.length < 2 || entries.length % 2 ||
          xref.fetchIfRef(entries[0]) !== bounds[0] || xref.fetchIfRef(entries.at(-2)) !== bounds[1]) return;
        return this.#findFilensLabelRange(entries, page, bounds[0], bounds[1]);
      }
      const kids = node.get("Kids");
      if (!Array.isArray(kids) || !kids.length) return;
      let low = 0, high = kids.length, [min, max] = bounds ?? [0, this.numPages - 1];
      // Probe the first child for early pages and the last child at the document end.
      let index = page >= max ? high - 1 : 0;
      node = undefined;
      while (low < high) {
        const child = xref.fetchIfRef(kids[index]);
        const limits = child instanceof Dict && child.getArray("Limits");
        if (!Array.isArray(limits) || limits.length !== 2) return;
        const [start, end] = limits;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > max || start > end) return;
        if (page < start) {
          high = index;
          max = start - 1;
        } else {
          node = child;
          bounds = limits;
          if (page <= end) break;
          low = index + 1;
          min = end + 1;
        }
        index = low + high - 1 >>> 1;
      }
    }
  }
  #findFilensLabelRange(entries, page, min, max) {
    let low = 0, high = entries.length / 2, result;
    while (low < high) {
      const mid = low + high >>> 1, start = this.xref.fetchIfRef(entries[2 * mid]);
      if (!Number.isInteger(start) || start < min || start > max) return;
      if (start <= page) {
        result = [start, entries[2 * mid + 1]];
        if (start === page) break;
        low = mid + 1;
        min = start + 1;
      } else {
        high = mid;
        max = start - 1;
      }
    }
    return result;
  }
  async #validateFilensFlatLabels(entries, checkpoint) {
    if (!Array.isArray(entries) || entries.length % 2) return false;
    let previous = -1;
    for (let i = 0; i < entries.length; i += 2) {
      const pause = checkpoint?.();
      if (pause) await pause;
      const start = entries[i];
      if (!Number.isInteger(start) || start <= previous) return false;
      previous = start;
    }
    return true;
  }
  async #loadFilensLabelRules(tree, checkpoint, signal) {
    const starts = new Map();
    for await (const entries of this.readFilensTreeEntries(tree, signal, 1, checkpoint)) {
      for (let i = 0; i + 1 < entries.length; i += 2) {
        const pause = checkpoint?.();
        if (pause) await pause;
        const raw = entries[i];
        const start = raw instanceof Ref ? await this.xref.fetchAsync(raw, undefined, signal) : raw;
        if (Number.isInteger(start) && start >= 0) starts.set(start, entries[i + 1]);
      }
    }
    return this._filensPageLabelRules = [...starts].sort((a, b) => a[0] - b[0]);
  }
  async getFilensPageLabel(page, signal) {
    const { pdfManager, xref } = this;
    let flat = this._filensFlatLabelEntries, rules = this._filensPageLabelRules;
    if (!flat && !rules) {
      const tree = new NumberTree(this.#catDict.getRaw("PageLabels"), xref);
      const root = tree.root instanceof Ref ? await xref.fetchAsync(tree.root, undefined, signal) : tree.root;
      const checkpoint = this.#filensScanCheckpoint(signal);
      if (root instanceof Dict && !root.has("Kids")) {
        const entries = await pdfManager.ensure(root, "get", ["Nums"], signal);
        // The ordered root leaf already stores the keys and rules needed by a binary search.
        if (await this.#validateFilensFlatLabels(entries, checkpoint)) flat = this._filensFlatLabelEntries = entries;
      } else {
        const selected = await pdfManager.ensure(this, "readFilensLabelRange", [root, page], signal);
        if (selected) return pdfManager.ensure(this, "readPageLabels", [page, selected], signal);
      }
      if (!flat) rules = await this.#loadFilensLabelRules(tree, checkpoint, signal);
    }
    if (flat) {
      const selected = this.#findFilensLabelRange(flat, page, 0, Infinity);
      return selected ? pdfManager.ensure(this, "readPageLabels", [page, selected], signal) : null;
    }
    let low = 0, high = rules.length;
    while (low < high) {
      const mid = low + high >>> 1;
      if (rules[mid][0] <= page) low = mid + 1;
      else high = mid;
    }
    return low ? pdfManager.ensure(this, "readPageLabels", [page, rules[low - 1]], signal) : null;
  }
  async findFilensPageLabel(label, signal) {
    if (typeof label !== "string" || !label || label.length > 1024 || !this.hasFilensPageLabels) return null;
    const { pdfManager, xref, numPages } = this;
    const checkpoint = this.#filensScanCheckpoint(signal);
    let flat = this._filensFlatLabelEntries, rules = this._filensPageLabelRules;
    if (!flat && !rules) {
      const tree = new NumberTree(this.#catDict.getRaw("PageLabels"), xref);
      const root = tree.root instanceof Ref ? await xref.fetchAsync(tree.root, undefined, signal) : tree.root;
      if (root instanceof Dict && !root.has("Kids")) {
        const entries = await pdfManager.ensure(root, "get", ["Nums"], signal);
        if (await this.#validateFilensFlatLabels(entries, checkpoint)) flat = this._filensFlatLabelEntries = entries;
      }
      if (!flat) rules = await this.#loadFilensLabelRules(tree, checkpoint, signal);
    }
    const count = flat ? flat.length / 2 : rules.length;
    for (let i = 0; i < count; i++) {
      signal?.throwIfAborted();
      const pause = checkpoint?.();
      if (pause) await pause;
      const start = flat ? flat[i * 2] : rules[i][0];
      if (start >= numPages) break;
      const stop = Math.min(numPages, (flat ? flat[i * 2 + 2] : rules[i + 1]?.[0]) ?? numPages);
      const range = flat ? [start, flat[i * 2 + 1]] : rules[i];
      const page = await pdfManager.ensure(this, "matchFilensPageLabelRange", [label, range, stop], signal);
      if (page !== null) return page;
    }
    return null;
  }
  matchFilensPageLabelRange(label, range, stop) {
    const [start, rule] = range;
    try {
      const { prefix, style, currentIndex } = this.#readFilensLabelRule(this.xref.fetchIfRef(rule));
      if (!label.startsWith(prefix)) return null;
      const suffix = label.slice(prefix.length);
      if (!style) return suffix === "" ? start : null;
      let number;
      if (style === "D") {
        if (!/^[1-9][0-9]*$/.test(suffix)) return null;
        number = Number(suffix);
      } else if (style === "A" || style === "a") {
        const base = style === "A" ? 65 : 97, letter = suffix.charCodeAt(0) - base;
        if (!(letter >= 0 && letter < 26) || suffix !== suffix[0].repeat(suffix.length)) return null;
        number = (suffix.length - 1) * 26 + letter + 1;
      } else if (style === "R" || style === "r") {
        const digits = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
        let previous = 0;
        number = 0;
        for (let i = suffix.length - 1; i >= 0; i--) {
          const digit = digits[suffix[i].toUpperCase()];
          if (!digit) return null;
          number += digit < previous ? -digit : digit;
          previous = digit;
        }
      } else return null;
      if (!Number.isSafeInteger(number)) return null;
      const page = start + (number - currentIndex);
      return page >= start && page < stop && this.readPageLabels(page, range) === label ? page : null;
    } catch (error) {
      if (!(error instanceof FormatError)) throw error;
      return null;
    }
  }
  async getFilensOutlineBatch(start, signal, sink) {
    const { pdfManager, xref } = this;
    const manager = pdfManager.streamManager;
    const width = signal && manager?.disableAutoFetch && !manager.pdfStream.filensBlobRanges ? MAX_PARALLEL_RANGES : 1;
    let ref;
    if (start) ref = Ref.fromString(start);
    else {
      const outline = await pdfManager.ensure(this.#catDict, "get", ["Outlines"], signal);
      ref = outline instanceof Dict ? outline.getRaw("First") : null;
    }
    const seen = new RefSet(), { promise, resolve, reject } = Promise.withResolvers();
    const readSiblings = async () => {
      const pending = [];
      let published = Promise.resolve(), count = 0;
      while (ref instanceof Ref && !seen.has(ref) && count < 100) {
        signal.throwIfAborted();
        seen.put(ref);
        const dict = await xref.fetchAsync(ref, undefined, signal);
        if (!(dict instanceof Dict)) {
          ref = null;
          break;
        }
        const item = pdfManager.ensure(this, "readFilensOutlineItem", [dict, ref], signal);
        // Send resolved siblings in order while reading later titles and actions independently.
        item.catch(reject);
        published = published.then(async () => {
          const outlineItem = await item;
          await sink.ready;
          signal.throwIfAborted();
          sink.enqueue({ outlineItem });
        });
        published.catch(reject);
        pending.push(published);
        count++;
        ref = dict.getRaw("Next");
        if (pending.length === width) await pending.shift();
      }
      await published;
      return { items: [], next: ref instanceof Ref && !seen.has(ref) ? ref.toString() : undefined };
    };
    readSiblings().then(resolve, reject);
    return promise;
  }
  readFilensOutlineItem(dict, ref) {
    const data = { dest: null, url: null };
    Catalog.parseDestDictionary({ destDict: dict, resultObj: data, docBaseUrl: this.baseUrl, deferAttachment: true });
    const title = dict.get("Title"), flags = dict.get("F") || 0, child = dict.getRaw("First");
    return { ref: ref.toString(), child: child instanceof Ref ? child.toString() : undefined,
      title: typeof title === "string" ? stringToPDFString(title) : "", dest: data.dest, destKey: data.filensDestinationKey, url: data.url,
      attachment: data.filensAttachment, action: data.action,
      bold: !!(flags & 2), italic: !!(flags & 1) };
  }
  get documentOutline() {`);
  source = replace(source, 'obj = this.#readPageLabels();', 'obj = this.readPageLabels();');
  source = replace(source, `  #readPageLabels() {
    const nums = this.rawPageLabels;
    if (!nums) {
      return null;
    }
    const pageLabels = new Array(this.numPages);`, `  readPageLabels(page, range) {
    const nums = range ? null : this.rawPageLabels;
    if (!range && !nums) return null;
    const pageLabels = range ? null : new Array(this.numPages), start = range?.[0] ?? 0;`);
  source = replace(source, '    for (let i = 0, ii = this.numPages; i < ii; i++) {\n      const labelDict = nums.get(i);',
    '    for (let i = start, ii = range ? start + 1 : this.numPages; i < ii; i++) {\n      const labelDict = range ? this.xref.fetchIfRef(range[1]) : nums.get(i);');
  const labelStart = source.indexOf('        if (!(labelDict instanceof Dict)) {', source.indexOf('  readPageLabels(page, range) {'));
  const labelEnd = source.indexOf('\n      }\n      switch (style) {', labelStart);
  if (labelStart < 0 || labelEnd < 0) throw new Error('PDF.js changed its page label rules.');
  const labelRule = source.slice(labelStart, labelEnd);
  source = replace(source, labelRule, '        ({ style, prefix, currentIndex } = this.#readFilensLabelRule(labelDict));');
  source = replace(source, '  readPageLabels(page, range) {', `  #readFilensLabelRule(labelDict) {
    let style, prefix, currentIndex;
${labelRule.replace(/^ {4}/gm, '')}
    return { style, prefix, currentIndex };
  }
  readPageLabels(page, range) {`);
  source = replace(source, '      switch (style) {\n        case "D":', `      if (range) {
        currentIndex += page - start;
        if (prefix.length > 1024 || style && style !== "D" && currentIndex > (style.toUpperCase() === "A" ? 26624 : 1024000)) return null;
      }
      switch (style) {
        case "D":`);
  source = replace(source, '      pageLabels[i] = prefix + currentLabel;',
    '      const label = prefix + currentLabel;\n      if (range) return label.slice(0, 1024);\n      pageLabels[i] = label;');
  const start = source.indexOf('  getPageIndex(pageRef) {'), end = source.indexOf('  get baseUrl() {', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its outline page lookup.');
  const original = source.slice(start, end);
  let lookup = replace(original, 'getPageIndex(pageRef) {', 'async getPageIndex(pageRef, signal) {\n    signal?.throwIfAborted();');
  lookup = replace(lookup, '    const xref = this.xref;', `    const checkpoint = this.#filensScanCheckpoint(signal);
    const tree = this.#filensFlatPages;
    if (tree) {
      let index = -1;
      if (tree.ordered) {
        let low = 0, high = tree.kids.length;
        while (low < high) {
          const mid = low + high >>> 1, num = tree.kids[mid].num;
          if (tree.descending ? num > pageRef.num : num < pageRef.num) low = mid + 1;
          else high = mid;
        }
        if (low < tree.kids.length && isRefsEqual(tree.kids[low], pageRef)) index = low;
      } else {
        for (let i = 0; i < tree.kids.length && this.#filensFlatPages === tree; i++) {
          const pause = checkpoint?.();
          if (pause) await pause;
          if (isRefsEqual(tree.kids[i], pageRef)) { index = i; break; }
        }
      }
      if (this.#filensFlatPages === tree && index >= 0 && (index < tree.prefix || index >= tree.suffix ||
          await this.#getFilensFlatPageDict(index, signal))) return index;
    }
    const { xref, pdfManager, pageKidsCountCache } = this;
    const readAhead = signal && pdfManager.streamManager?.disableAutoFetch ? 8 : Infinity;`);
  lookup = replace(lookup, 'xref.fetchAsync(kidRef)', 'xref.fetchAsync(kidRef, undefined, signal)');
  lookup = replace(lookup, 'return node.getAsync("Parent");', 'return pdfManager.ensure(node, "get", ["Parent"], signal);');
  lookup = replace(lookup, 'return parent.getAsync("Kids");', 'return pdfManager.ensure(parent, "get", ["Kids"], signal);');
  const siblingStart = lookup.indexOf('        const kidPromises = [];');
  const siblingEnd = lookup.indexOf('\n      });', siblingStart);
  if (siblingStart < 0 || siblingEnd < 0) throw new Error('PDF.js changed its page-reference sibling lookup.');
  lookup = replace(lookup, lookup.slice(siblingStart, siblingEnd), `        const { promise, resolve, reject } = Promise.withResolvers();
        const readSiblings = async () => {
          const pending = [];
          for (const kid of kids) {
            const pause = checkpoint?.();
            if (pause) await pause;
            if (!(kid instanceof Ref)) throw new FormatError("Kid must be a reference.");
            if (isRefsEqual(kid, kidRef)) {
              await Promise.all(pending);
              return [total, parentRef];
            }
            const cachedCount = pageKidsCountCache.get(kid);
            if (cachedCount >= 0) {
              total += cachedCount;
              continue;
            }
            const read = xref.fetchAsync(kid, undefined, signal).then(async obj => {
              if (!(obj instanceof Dict)) throw new FormatError("Kid node must be a dictionary.");
              const count = obj.has("Count") ? await pdfManager.ensure(obj, "get", ["Count"], signal) : 1;
              total += count;
            });
            // A later failure must settle the lookup even when the oldest range is still held.
            read.catch(reject);
            pending.push(read);
            if (pending.length === readAhead) {
              await pending.shift();
              signal.throwIfAborted();
            }
          }
          throw new FormatError("Kid reference not found in parent's kids.");
        };
        readSiblings().then(resolve, reject);
        return promise;`);
  lookup = replace(lookup, '    const next = ref => pagesBeforeRef(ref).then(args => {', `    const visited = new RefSet();
    const next = ref => {
      signal?.throwIfAborted();
      if (!(ref instanceof Ref) || visited.has(ref)) throw new FormatError("Invalid bookmark page tree.");
      visited.put(ref);
      return pagesBeforeRef(ref).then(args => {`);
  lookup = replace(lookup, '      return next(parentRef);\n    });', '        return next(parentRef);\n      });\n    };');
  source = replace(source, original, lookup);
  return replace(source, '    handler.on("GetOptionalContentConfig", function (data) {', `    handler.on("GetFilensNavigation", function ({ destination, destKey, pageIndex, outlineStart, openAction, labelPage, pageLabel }, sink) {
      const controller = new AbortController(), signal = controller.signal;
      const task = new WorkerTask("PDF navigation");
      startWorkerTask(task);
      sink.onCancel = reason => controller.abort(reason);
      const read = async () => {
        if (pageLabel !== undefined) {
          backgroundPdfRanges.add(signal);
          return pdfManager.ensureCatalog("findFilensPageLabel", [pageLabel, signal], signal);
        }
        if (labelPage !== undefined) {
          backgroundPdfRanges.add(signal);
          return pdfManager.ensureCatalog("getFilensPageLabel", [labelPage, signal], signal);
        }
        if (pageIndex !== undefined) {
          const page = await pdfManager.getPage(pageIndex, false, signal);
          const annotations = await page._loadParsedAnnotations(signal);
          return annotations.flatMap(annotation => {
            const { data } = annotation;
            if ((data.filensFileIndex === undefined && data.subtype !== "Link") || !annotation.mustBeViewed()) return [];
            if (data.filensFileIndex !== undefined) return [{
              rect: data.rect, label: data.contentsObj?.str,
              attachment: { target: { page: pageIndex, annotation: data.filensFileIndex }, label: "" },
              attachmentIcon: data.hasAppearance || data.fillAlpha === 0 ? undefined : /paperclip/i.test(data.name) ? "paperclip" : "pushpin",
              attachmentOpacity: data.fillAlpha ?? undefined
            }];
            if (!(data.dest || data.url || data.filensAttachment || data.action)) return [];
            return [{ rect: data.rect, quadPoints: data.quadPoints, dest: data.dest, destKey: data.filensDestinationKey, url: data.url,
              label: data.contentsObj?.str, attachment: data.filensAttachment, action: data.action }];
          });
        }
        if (openAction) {
          destination = await pdfManager.ensureCatalog("filensOpenDestination", [], signal);
          if (destination instanceof Name) destination = destination.name;
          if (typeof destination === "string") {
            destKey = destination;
            destination = stringToPDFString(destination, true);
          } else if (!isValidExplicitDest(destination)) return null;
        } else if (destination === undefined) {
          backgroundPdfRanges.add(signal);
          return pdfManager.ensureCatalog("getFilensOutlineBatch", [outlineStart, signal, sink], signal);
        }
        const dest = typeof destination === "string" ? await pdfManager.ensureCatalog("getDestination", [destination, destKey ?? destination, signal], signal) : destination;
        if (!Array.isArray(dest)) return null;
        const target = dest[0];
        const index = Number.isInteger(target) ? target : target && Number.isInteger(target.num) && Number.isInteger(target.gen)
          ? await pdfManager.ensureCatalog("getPageIndex", [Ref.get(target.num, target.gen), signal], signal) : -1;
        return index < 0 ? null : { index, dest };
      };
      void read().then(result => {
        if (sink.isCancelled || terminated) return;
        sink.enqueue(result);
        sink.close();
      }, reason => {
        if (!sink.isCancelled && !terminated) sink.error(reason);
      }).finally(() => {
        controller.abort();
        finishWorkerTask(task);
      });
    });
    handler.on("GetOptionalContentConfig", function (data) {`);
}

function patchPageFontRanges(source: string): string {
  source = replace(source, 'class ObjectLoader {', `class ObjectLoader {
  static async loadUsedRanges(resources, keys, xref, signal, task, mode) {
    try {
      await this.load(resources, keys, xref, signal, false, mode);
    } catch (error) {
      // Evaluator recovery can ignore resource errors. Failed transfers must still be retryable.
      task.rangeError ??= error;
      throw error;
    }
  }`);
  source = replace(source, 'await ObjectLoader.load(this.resources, keys, this.xref, signal);',
    'await ObjectLoader.load(this.resources, keys, this.xref, signal, true);');
  source = replace(source, 'await ObjectLoader.load(localResources, keys, this.xref, signal);',
    'await ObjectLoader.load(localResources, keys, this.xref, signal, true);');
  source = replace(source, 'static async load(obj, keys, xref, signal) {\n    if (xref.stream.isDataLoaded)',
    'static async load(obj, keys, xref, signal, pageResources = false, mode) {\n    if (xref.stream.isDataLoaded)');
  source = replace(source, '    const objLoader = new ObjectLoader(obj, keys, xref);', `    if (pageResources && signal && xref.stream.manager?.disableAutoFetch && keys.includes("Font")) {
      // The evaluator still needs the dictionary itself for synchronous lookups.
      const fonts = obj.getRaw("Font");
      if (fonts instanceof Ref) {
        try { await xref.fetchAsync(fonts, obj.suppressEncryption, signal); }
        catch (error) {
          if (!(error instanceof XRefEntryException || error instanceof FormatError)) throw error;
        }
      }
      keys = keys.filter(key => key !== "Font");
    }
    const objLoader = new ObjectLoader(obj, keys, xref);`);
  source = replace(source, '  loadFont(fontName, font, resources, task, fallbackFontDict = null, cssFontInfo = null) {', `  async loadFont(fontName, font, resources, task, fallbackFontDict, cssFontInfo) {
    const translated = await this.getTranslatedFont(fontName, font, resources, task, fallbackFontDict, cssFontInfo);
    if (!translated.font.isType3Font || translated.font.charProcOperatorList) return translated;
    try {
      await translated.loadType3Data(this, resources, task);
      return translated;
    } catch (reason) {
      task.rangeSignal?.throwIfAborted();
      if (task.rangeError) throw task.rangeError;
      warn("Type3 font load error: " + reason);
      return new TranslatedFont({ loadedName: translated.loadedName, font: new ErrorFont(reason?.message), dict: translated.dict });
    }
  }
  async getTranslatedFont(fontName, font, resources, task, fallbackFontDict = null, cssFontInfo = null) {`);
  source = replace(source, '    let fontRef;\n    if (font) {', `    const signal = this.xref.stream.manager?.disableAutoFetch ? task.rangeSignal : undefined;
    let fontRef, fontRes;
    if (font) {`);
  source = replace(source, '      const fontRes = resources.get("Font");',
    '      fontRes = signal ? await ObjectLoader.getUsedDictionary(resources, "Font", signal, task) : resources.get("Font");');
  source = replace(source, '      try {\n        font = this.xref.fetchIfRef(fontRef);', `      if (signal && fontRes instanceof Dict) {
        await ObjectLoader.loadUsedRanges(fontRes, [fontName], this.xref, signal, task);
      }
      try {
        font = this.xref.fetchIfRef(fontRef);`);
  source = replace(source, '    if (font.cacheKey && this.fontCache.has(font.cacheKey)) {', `    signal?.throwIfAborted();
    if (signal && fontRef instanceof Ref && this.fontCache.has(fontRef)) return this.fontCache.get(fontRef);
    if (font.cacheKey && this.fontCache.has(font.cacheKey)) {`);
  source = replace(source, '    this.translateFont(preEvaluatedFont).then(async translatedFont => {',
    '    this.translateFont(preEvaluatedFont).then(translatedFont => {');
  source = replace(source, `      if (translatedFont.isType3Font) {
        try {
          await translated.loadType3Data(this, resources, task);
        } catch (reason) {
          throw new Error(\`Type3 font load error: \${reason}\`);
        }
      }
`, '');
  source = replace(source, `  loadType3Data(evaluator, resources, task) {
    if (this.#type3Loaded) {
      return this.#type3Loaded;
    }`, `  async loadType3Data(evaluator, resources, task) {
    // Range readers need independent signals and priority. They share the transferred bytes.
    if (task.rangeSignal) return this.#compileType3Glyphs(evaluator, resources, task);
    return this.#type3Loaded ??= this.#compileType3Glyphs(evaluator, resources, task);
  }
  async #compileType3Glyphs(evaluator, resources, task) {
    task.rangeSignal?.throwIfAborted();
    if (this.font.charProcOperatorList) return;`);
  source = replace(source, `    const {
      font,
      type3Dependencies
    } = this;`, `    const { font } = this;
    const type3Dependencies = new Set();
    const metrics = {};`);
  source = replace(source, '        const glyphStream = charProcs.get(key);', `        task.rangeSignal?.throwIfAborted();
        if (font.charProcOperatorList) return;
        const glyphStream = charProcs.get(key);`);
  source = replace(source, 'this.#removeType3ColorOperators(operatorList, fontBBoxSize);',
    'this.#removeType3ColorOperators(operatorList, fontBBoxSize, metrics);');
  source = replace(source, 'this.#guessType3FontBBox(operatorList);', 'this.#guessType3FontBBox(operatorList, metrics);');
  source = replace(source, '          warn(`Type3 font resource "${key}" is not available.`);', `          task.rangeSignal?.throwIfAborted();
          if (task.rangeError) throw task.rangeError;
          warn(\`Type3 font resource "\${key}" is not available.\`);`);
  source = replace(source, `    this.#type3Loaded = loadCharProcsPromise.then(() => {
      font.charProcOperatorList = charProcOperatorList;
      if (this._bbox) {
        font.isCharBBox = true;
        font.bbox = this._bbox;
      }
    });
    return this.#type3Loaded;`, `    await loadCharProcsPromise;
    task.rangeSignal?.throwIfAborted();
    if (task.rangeError) throw task.rangeError;
    if (font.charProcOperatorList) return;
    this.type3Dependencies = type3Dependencies;
    font.charProcOperatorList = charProcOperatorList;
    if (metrics.bbox) {
      font.isCharBBox = true;
      font.bbox = metrics.bbox;
    }`);
  source = replace(source, '#removeType3ColorOperators(operatorList, fontBBoxSize = NaN) {',
    '#removeType3ColorOperators(operatorList, fontBBoxSize, metrics) {');
  source = replace(source, '#guessType3FontBBox(operatorList) {', '#guessType3FontBBox(operatorList, metrics) {');
  source = replace(source, 'this._bbox ??= [Infinity, Infinity, -Infinity, -Infinity];',
    'metrics.bbox ??= [Infinity, Infinity, -Infinity, -Infinity];', 2);
  source = replace(source, ', this._bbox);', ', metrics.bbox);', 2);
  source = replace(source, '      return opList;\n    });\n    let [pageOpList, annotations, newAnnotations]',
    '      if (task.rangeError) throw task.rangeError;\n      return opList;\n    });\n    let [pageOpList, annotations, newAnnotations]');
  return source;
}

function patchTextResourceRanges(source: string): string {
  source = replace(source, '  fetch(ref, suppressEncryption = false) {', '  fetch(ref, suppressEncryption = false, objectMetadata) {');
  source = replace(source, 'this.fetchUncompressed(ref, xrefEntry, suppressEncryption)',
    'this.fetchUncompressed(ref, xrefEntry, suppressEncryption, objectMetadata)');
  source = replace(source, '  fetchUncompressed(ref, xrefEntry, suppressEncryption = false) {',
    '  fetchUncompressed(ref, xrefEntry, suppressEncryption = false, objectMetadata) {');
  source = replace(source, 'this.fetchUncompressed(Ref.get(num, xrefEntry.gen), xrefEntry, suppressEncryption)',
    'this.fetchUncompressed(Ref.get(num, xrefEntry.gen), xrefEntry, suppressEncryption, objectMetadata)');
  source = replace(source, '      allowStreams: true\n    });\n    const obj1 = parser.getObj();',
    '      allowStreams: true\n    });\n    parser.objectMetadata = objectMetadata;\n    const obj1 = parser.getObj();');
  source = replace(source, '  makeStream(dict, cipherTransform) {', `  makeStream(dict, cipherTransform) {
    const kind = this.objectMetadata;
    if (kind === "XObject" || kind === "Image") {
      const subtype = dict.get("Subtype");
      if (isName(subtype, "Image") || (kind === "XObject" && isName(subtype, "Form"))) {
        // Keep the dictionary without caching a replacement for the real stream.
        const metadata = new NullStream();
        metadata.dict = dict;
        return metadata;
      }
    }`);
  source = replace(source, '      const fonts = obj.getRaw("Font");\n      if (fonts instanceof Ref) {',
    `      const deferred = keys === RESOURCES_KEYS_TEXT_CONTENT ? ["Font", "XObject", "ExtGState"] : ["Font"];
      for (const key of deferred) {
        const dictionary = obj.getRaw(key);
        if (!(dictionary instanceof Ref)) continue;`);
  source = replace(source, 'await xref.fetchAsync(fonts, obj.suppressEncryption, signal);',
    'await xref.fetchAsync(dictionary, obj.suppressEncryption, signal);');
  source = replace(source, 'keys = keys.filter(key => key !== "Font");', 'keys = keys.filter(key => key !== "Properties" && !deferred.includes(key));');
  const start = source.indexOf('    function applyInverseRotation(');
  const end = source.indexOf('  async extractDataStructures(', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its text evaluator.');
  const evaluator = source.slice(start, end);
  let text = replace(evaluator, '            next(new Promise(function (resolveXObject, rejectXObject) {',
    '            next((async () => {\n              const signal = xref.stream.manager?.disableAutoFetch ? task.rangeSignal : undefined;');
  text = replace(text, '                  resolveXObject();\n                  return;', '                  return;', 2);
  text = replace(text, '                xobj = xref.fetch(xobj);', `                if (signal) {
                  try { xobj = await xref.pdfManager.ensure(xref, "fetch", [xobj, undefined, "Image"], signal); }
                  catch (error) {
                    if (!(error instanceof XRefEntryException || error instanceof FormatError)) task.rangeError ??= error;
                    throw error;
                  }
                } else xobj = xref.fetch(xobj);`);
  text = replace(text, '                resolveXObject();\n                return;', '                return;');
  text = replace(text, '              const matrix = lookupMatrix(dict.getArray("Matrix"), null);', `              let matrixData, localResources;
              if (signal) {
                try {
                  matrixData = await xref.pdfManager.ensure(dict, "getArray", ["Matrix"], signal);
                  localResources = await xref.pdfManager.ensure(dict, "get", ["Resources"], signal);
                  if (localResources instanceof Dict) {
                    await ObjectLoader.load(localResources, RESOURCES_KEYS_TEXT_CONTENT, xref, signal, true);
                  }
                } catch (error) {
                  if (!(error instanceof XRefEntryException || error instanceof FormatError)) task.rangeError ??= error;
                  throw error;
                }
              } else {
                matrixData = dict.getArray("Matrix");
                localResources = dict.get("Resources");
              }
              const matrix = lookupMatrix(matrixData, null);`);
  text = replace(text, '              const localResources = dict.get("Resources");\n', '');
  text = replace(text, '              self.getTextContent({', '              await self.getTextContent({');
  text = replace(text, `              }).then(function () {
                if (!sinkWrapper.enqueueInvoked) {
                  emptyXObjectCache.set(name, dict.objId, true);
                }
                resolveXObject();
              }, rejectXObject);
            }).catch(function (reason) {`, `              });
              if (!sinkWrapper.enqueueInvoked) emptyXObjectCache.set(name, dict.objId, true);
            })().catch(function (reason) {`);
  text = replace(text, '            next(new Promise(function (resolveGState, rejectGState) {',
    '            next((async () => {\n              const signal = xref.stream.manager?.disableAutoFetch ? task.rangeSignal : undefined;');
  text = replace(text, '              const gState = extGState.get(name);', `              let gState;
              try {
                gState = signal ? await xref.pdfManager.ensure(extGState, "get", [name], signal) : extGState.get(name);
              } catch (error) {
                if (!(error instanceof XRefEntryException || error instanceof FormatError)) task.rangeError ??= error;
                throw error;
              }`);
  text = replace(text, '              const gStateFont = gState.get("Font");', `              if (signal && gState.has("Font")) {
                // Text uses the font in a graphics state. Painting loads its masks and other resources separately.
                await ObjectLoader.loadUsedRanges(gState, ["Font"], xref, signal, task);
              }
              const gStateFont = gState.get("Font");`);
  text = replace(text, '                resolveGState();\n                return;', '                return;');
  text = replace(text, `              handleSetFont(null, gStateFont[0]).then(resolveGState, rejectGState);
            }).catch(function (reason) {`, `              await handleSetFont(null, gStateFont[0]);
            })().catch(function (reason) {
              if (task.rangeError) throw task.rangeError;`);
  return replace(source, evaluator, text);
}

function patchPaintResourceRanges(source: string): string {
  source = replace(source, '  static async loadUsedRanges(', `  static deferredStates = new WeakSet();
  static async getUsedDictionary(resources, key, signal, task) {
    try {
      return await resources.getAsync(key, undefined, undefined, signal);
    } catch (error) {
      if (!(error instanceof XRefEntryException || error instanceof FormatError)) task.rangeError ??= error;
      throw error;
    }
  }
  static async loadUsedRanges(`);
  source = replace(source, '    if (pageResources && signal && xref.stream.manager?.disableAutoFetch && keys.includes("Font")) {',
    `    const deferPaint = pageResources && signal && xref.stream.manager?.disableAutoFetch && keys === RESOURCES_KEYS_OPERATOR_LIST;
    if (pageResources && signal && xref.stream.manager?.disableAutoFetch && keys.includes("Font")) {`);
  source = replace(source, '    const objLoader = new ObjectLoader(obj, keys, xref);', `    const objLoader = new ObjectLoader(obj,
      deferPaint ? keys.filter(key => key !== "Shading" && key !== "Pattern" && key !== "ColorSpace") : keys, xref);
    objLoader.streamOnly = mode === "stream";
    if (deferPaint || mode === "pattern") {
      objLoader.paintResources = new Set();
      objLoader.fontDictionaries = new Set();
      objLoader.xObjectDictionaries = new Set();
      objLoader.stateDictionaries = new Set();
      const [states, xObjects] = deferPaint
        ? await Promise.all(["ExtGState", "XObject"].map(key => xref.pdfManager.ensure(obj, "get", [key], signal))) : [];
      objLoader.deferredStates = new Set(states instanceof Dict ? states.getRawValues() : []);
      objLoader.deferredXObjects = new Set(xObjects instanceof Dict ? xObjects.getRawValues() : []);
    }`);
  source = replace(source, '      let currentNode = nodesToVisit.pop();',
    `      let currentNode = nodesToVisit.pop();
      const deferState = this.deferredStates?.has(currentNode);
      const deferPaintResources = this.paintResources?.has(currentNode);
      const deferFonts = this.fontDictionaries?.has(currentNode);
      const scanStates = this.stateDictionaries?.has(currentNode);
      const scanXObjects = this.xObjectDictionaries?.has(currentNode);`);
  source = replace(source, '          currentNode = this.xref.fetch(currentNode);', `          const deferXObject = this.deferredXObjects?.has(currentNode);
          const object = this.xref.fetch(currentNode, false, deferXObject ? "XObject" : undefined);
          if (deferXObject && object instanceof NullStream) {
            const subtype = object.dict?.get("Subtype");
            if (isName(subtype, "Image")) {
              (this.xref.filensDeferredImages ??= new RefSet()).put(currentNode);
              continue;
            }
            if (isName(subtype, "Form")) (this.xref.filensDeferredForms ??= new RefSet()).put(currentNode);
          }
          currentNode = object;`);
  source = replace(source, '          if (processed.has(xObject)) {',
    '          if (processed.has(xObject) || xref.filensDeferredImages?.has(xObject)) {');
  source = replace(source, '            xObject = xref.fetch(xObject);',
    '            xObject = xref.fetch(xObject, false, xref.filensDeferredForms?.has(xObject) ? "XObject" : undefined);');
  source = replace(source, '            next(new Promise(function (resolveXObject, rejectXObject) {', '            next((async () => {');
  source = replace(source, '                  resolveXObject();\n                  return;', '                  return;');
  source = replace(source, '                xobj = xref.fetch(xobj);', `                const signal = xref.stream.manager?.disableAutoFetch ? task.rangeSignal : undefined;
                const deferredForm = signal && xref.filensDeferredForms?.has(xobj);
                if (signal && (deferredForm || xref.filensDeferredImages?.has(xobj))) {
                  // Prepared form dictionaries already visited their dependencies.
                  await ObjectLoader.loadUsedRanges(xobjs, [name], xref, signal, task, deferredForm ? "stream" : undefined);
                  if (deferredForm) xref.filensDeferredForms.remove(xobj);
                  else xref.filensDeferredImages.remove(xobj);
                }
                xobj = xref.fetch(xobj);`);
  source = replace(source, '                self.buildFormXObject(resources, xobj,', '                await self.buildFormXObject(resources, xobj,');
  source = replace(source, `                }), localColorSpaceCache, seenRefs).then(function () {
                  stateManager.restore();
                  resolveXObject();
                }, rejectXObject);`, `                }), localColorSpaceCache, seenRefs);
                stateManager.restore();`);
  source = replace(source, '                self.buildPaintImageXObject({', `                // Type 3 glyph programs can be shared with later paints.
                if (task.filensSkipImages && !self.parsingType3Font) return;
                await self.buildPaintImageXObject({`);
  source = replace(source, '                }).then(resolveXObject, rejectXObject);', '                });');
  source = replace(source, '              resolveXObject();\n            }).catch(function (reason) {',
    '            })().catch(function (reason) {');
  source = replace(source, '      addChildren(currentNode, nodesToVisit);', `      if (this.streamOnly || deferFonts && currentNode instanceof Dict) continue;
      if (scanXObjects && currentNode instanceof Dict) {
        for (const ref of currentNode.getRawValues()) this.deferredXObjects.add(ref);
      }
      if (scanStates && currentNode instanceof Dict) {
        for (const ref of currentNode.getRawValues()) this.deferredStates.add(ref);
      }
      if (this.paintResources && currentNode instanceof BaseStream && (isName(currentNode.dict.getRaw("Subtype"), "Form")
          || currentNode.dict.getRaw("PatternType") === PatternType.TILING)) {
        const resources = currentNode.dict.getRaw("Resources");
        if (resources instanceof Ref || resources instanceof Dict) this.paintResources.add(resources);
        // A draw resolves optional-content membership when it actually paints this form.
        for (const [key, value] of currentNode.dict.getRawEntries()) {
          if (key !== "Metadata" && key !== "PieceInfo" && key !== "OC" && mayHaveChildren(value)) nodesToVisit.push(value);
        }
        continue;
      }
      if ((deferState || deferPaintResources) && currentNode instanceof Dict) {
        const xObjects = deferPaintResources && currentNode.getRaw("XObject");
        if (xObjects instanceof Ref || xObjects instanceof Dict) this.xObjectDictionaries.add(xObjects);
        const states = deferPaintResources && currentNode.getRaw("ExtGState");
        if (states instanceof Ref || states instanceof Dict) this.stateDictionaries.add(states);
        // hasBlendModes needs BM before drawing. The gs operator loads the other entries.
        for (const [key, value] of currentNode.getRawEntries()) {
          if (!mayHaveChildren(value) || (deferPaintResources && (key === "Shading" || key === "Pattern" || key === "ColorSpace" || key === "Properties"))) continue;
          if (deferPaintResources && key === "Font") {
            // Load an indirect dictionary for lookup. Font operators load its entries on demand.
            if (!(value instanceof Ref)) continue;
            this.fontDictionaries.add(value);
          }
          if (deferState && key !== "BM") ObjectLoader.deferredStates.add(currentNode);
          else nodesToVisit.push(value);
        }
      } else addChildren(currentNode, nodesToVisit);`);
  source = replace(source, '  async parseMarkedContentProps(contentProperties, resources) {', `  async parseMarkedContentProps(readProperties, resources, task) {
    return ObjectLoader.withUsedRanges(this.xref, task, () => this._parseMarkedContentProps(readProperties(), resources));
  }
  _parseMarkedContentProps(contentProperties, resources) {`);
  source = replace(source, 'this.parseMarkedContentProps(dict.get("OC"), resources)',
    'this.parseMarkedContentProps(() => dict.get("OC"), resources, task)', 2);
  source = replace(source, 'self.parseMarkedContentProps(args[1], resources)', 'self.parseMarkedContentProps(() => args[1], resources, task)');
  source = replace(source, 'evaluator.parseMarkedContentProps(this.oc, null)', 'evaluator.parseMarkedContentProps(() => this.oc, null, task)', 2);
  source = replace(source, '            next(new Promise(function (resolveGState, rejectGState) {', '            next((async () => {');
  source = replace(source, '              self.setGState({\n                resources,', `              const signal = xref.stream.manager?.disableAutoFetch ? task.rangeSignal : undefined;
              if (signal && ObjectLoader.deferredStates.has(gState)) {
                await ObjectLoader.loadUsedRanges(gState, gState.getKeys(), xref, signal, task);
                ObjectLoader.deferredStates.delete(gState);
              }
              await self.setGState({
                resources,`);
  source = replace(source, '      let stop, i, ii, cs, name, isValidName;', `      // Stop on the first failed lazy transfer, even if the prior operator recovered.
      if (task.rangeError) throw task.rangeError;
      let stop, i, ii, cs, name, isValidName;`);
  source = replace(source, '    const patterns = resources.get("Pattern") || Dict.empty;\n', '');
  source = replace(source, '  handleColorN(operatorList, fn, args, cs, patterns, resources, task,',
    '  async handleColorN(operatorList, fn, args, cs, resources, task,');
  source = replace(source, 'args, cs, patterns, resources, task, localColorSpaceCache',
    'args, cs, resources, task, localColorSpaceCache', 2);
  source = replace(source, '      const rawPattern = patterns.getRaw(patternName.name);', `      const xref = this.xref;
      const signal = xref.stream.manager?.disableAutoFetch && !xref.stream.isDataLoaded ? task.rangeSignal : undefined;
      const patterns = (signal ? await ObjectLoader.getUsedDictionary(resources, "Pattern", signal, task)
        : resources.get("Pattern")) || Dict.empty;
      const rawPattern = patterns.getRaw(patternName.name);`);
  source = replace(source, '      const pattern = this.xref.fetchIfRef(rawPattern);', `      if (signal) await ObjectLoader.loadUsedRanges(patterns, [patternName.name], xref, signal, task, "pattern");
      const pattern = xref.fetchIfRef(rawPattern);`);
  source = replace(source, '    function closePendingRestoreOPS(argument) {', `    function paintShading(name) {
      let shading;
      try {
        const dictionary = resources.get("Shading");
        if (!dictionary) throw new FormatError("No shading resource found");
        shading = dictionary.get(name);
        if (!shading) throw new FormatError("No shading object found");
      } catch (reason) {
        if (reason instanceof AbortException) return;
        if (!self.options.ignoreErrors) throw reason;
        warn('getOperatorList - ignoring Shading: "' + reason + '".');
        return;
      }
      const patternId = self.parseShading({ shading, resources, localColorSpaceCache, localShadingPatternCache });
      if (patternId) operatorList.addOp(OPS.shadingFill, [patternId]);
    }
    function closePendingRestoreOPS(argument) {`);
  const shading = source.indexOf('          case OPS.shadingFill:\n            let shading;');
  const nextOperator = source.indexOf('          case OPS.setGState:', shading);
  if (shading < 0 || nextOperator < 0) throw new Error('PDF.js changed its shading fill operator.');
  source = replace(source, source.slice(shading, nextOperator), `          case OPS.shadingFill: {
            const signal = xref.stream.manager?.disableAutoFetch && !xref.stream.isDataLoaded ? task.rangeSignal : undefined;
            const shadingName = args[0]?.name;
            if (!signal) {
              paintShading(shadingName);
              continue;
            }
            next((async () => {
              try {
                const dictionary = await ObjectLoader.getUsedDictionary(resources, "Shading", signal, task);
                if (dictionary instanceof Dict) await ObjectLoader.loadUsedRanges(dictionary, [shadingName], xref, signal, task);
              } catch {
                if (task.rangeError) throw task.rangeError;
              }
              paintShading(shadingName);
            })());
            return;
          }
`);
  return replace(source, '              }).then(resolveGState, rejectGState);\n            }).catch(function (reason) {',
    '              });\n            })().catch(function (reason) {');
}

function patchOptionalContentRanges(source: string): string {
  source = replace(source, 'class OperatorList {', optionalContentOperator
    + 'const layeredType3Programs = new WeakSet();\nclass OperatorList {');
  source = replace(source, '          charProcOperatorList[key] = operatorList.getIR();', `          const program = charProcOperatorList[key] = operatorList.getIR();
          if (program.fnArray.some((op, index) => usesOptionalContent(op, program.argsArray[index]))) {
            layeredType3Programs.add(program);
          }`);
  source = replace(source, '        operatorList.addOp(fn, args);\n      }\n      if (stop) {', `        if (fn === OPS.showText) {
          // The canvas runs Type 3 glyph programs synchronously inside showText.
          const programs = stateManager.state.font?.charProcOperatorList;
          if (programs && args[0].some(glyph => layeredType3Programs.has(programs[glyph.operatorListId]))) {
            args[1] = true;
          }
        }
        operatorList.addOp(fn, args);
      }
      if (stop) {`);
  source = replace(source, '  get optionalContentConfig() {', `  async getFilensOptionalContentConfig(signal) {
    const { pdfManager } = this;
    const manager = pdfManager.streamManager;
    if (!manager?.disableAutoFetch || this.xref.stream.isDataLoaded) {
      return pdfManager.ensure(this, "readFilensOptionalContentConfig", undefined, signal);
    }
    const ranges = [];
    for (;;) {
      const config = await pdfManager.ensure(this, "readFilensOptionalContentConfig", [ranges], signal);
      if (!ranges.length) return config;
      await manager.requestRanges(ranges, signal, true);
    }
  }
  readFilensOptionalContentConfig(ranges) {
    if (ranges) ranges.length = 0;`);
  source = replace(source, '        return shadow(this, "optionalContentConfig", null);', '        return null;', 3);
  source = replace(source, '        groupRefCache.put(groupRef, this.#readOptionalContentGroup(groupRef));', `        try {
          groupRefCache.put(groupRef, this.#readOptionalContentGroup(groupRef));
        } catch (error) {
          if (!ranges || !(error instanceof MissingDataException)) throw error;
          ranges.push(error);
        }`);
  source = replace(source, '      config = this.#readOptionalContentConfig(defaultConfig, groupRefCache);', `      if (ranges?.length) return null;
      config = this.#readOptionalContentConfig(defaultConfig, groupRefCache);`);
  source = replace(source, '      warn(`Unable to read optional content config: ${ex}`);', `      if (ranges) ranges.length = 0;
      warn(\`Unable to read optional content config: \${ex}\`);`);
  source = replace(source, '    return shadow(this, "optionalContentConfig", config);', '    return config;');
  return replace(source, `    handler.on("GetOptionalContentConfig", function (data) {
      return pdfManager.ensureCatalog("optionalContentConfig");
    });`, `    handler.on("GetOptionalContentConfig", function (data, sink) {
      if (!sink) return pdfManager.ensureCatalog("getFilensOptionalContentConfig");
      const controller = new AbortController();
      const signal = controller.signal;
      const task = new WorkerTask("PDF optional content");
      startWorkerTask(task);
      sink.onCancel = reason => controller.abort(reason);
      void pdfManager.ensureCatalog("getFilensOptionalContentConfig", [signal], signal).then(config => {
        if (sink.isCancelled || terminated) return;
        sink.enqueue(config);
        sink.close();
      }, reason => {
        if (!sink.isCancelled && !terminated) sink.error(reason);
      }).finally(() => {
        controller.abort();
        finishWorkerTask(task);
      });
    });`);
}

function patchColorSpaceRanges(source: string): string {
  source = replace(source, '  static async loadUsedRanges(', `  static withUsedRanges(xref, task, read) {
    const manager = xref.stream.manager;
    const cancel = task?.rangeSignal;
    const signal = manager?.disableAutoFetch && !xref.stream.isDataLoaded ? cancel : undefined;
    function retry() {
      cancel?.throwIfAborted();
      try {
        return read();
      } catch (error) {
        if (error instanceof PdfIccPending) {
          const resume = () => {
            task?.ensureNotTerminated();
            return retry();
          };
          if (!cancel) return error.ready.then(resume);
          const { promise, reject } = Promise.withResolvers();
          const abort = () => reject(cancel.reason);
          cancel.addEventListener("abort", abort, { once: true });
          return Promise.race([error.ready, promise]).finally(() => cancel.removeEventListener("abort", abort)).then(resume);
        }
        if (!signal || !(error instanceof MissingDataException)) throw error;
        return manager.requestRange(error.begin, error.end, signal, true).then(retry, reason => {
          task.rangeError ??= reason;
          throw reason;
        });
      }
    }
    return retry();
  }
  static async loadUsedRanges(`);
  source = replace(source, '  _getColorSpace(cs, resources, localColorSpaceCache) {\n    return ColorSpaceUtils.parse({',
    '  _getColorSpace(cs, resources, localColorSpaceCache, task) {\n    return ObjectLoader.withUsedRanges(this.xref, task, () => ColorSpaceUtils.parse({');
  source = replace(source, '      asyncIfNotCached: true\n    });\n  }\n  async _handleColorSpace',
    '      asyncIfNotCached: true\n    }));\n  }\n  async _handleColorSpace');
  source = replace(source, '_getColorSpace(group.getRaw("CS"), resources, localColorSpaceCache)',
    '_getColorSpace(group.getRaw("CS"), resources, localColorSpaceCache, task)');
  source = replace(source, '_getColorSpace(args[0], resources, localColorSpaceCache)',
    '_getColorSpace(args[0], resources, localColorSpaceCache, task)', 2);

  source = replace(source, '  parseShading({\n    shading,\n    resources,\n    localColorSpaceCache,\n    localShadingPatternCache',
    '  async parseShading({\n    shading,\n    resources,\n    localColorSpaceCache,\n    localShadingPatternCache,\n    task');
  source = replace(source, `      const shadingFill = Pattern.parseShading(shading, this.xref, resources, this._pdfFunctionFactory, this.globalColorSpaceCache, localColorSpaceCache);
      patternIR = shadingFill.getIR();`, `      patternIR = await ObjectLoader.withUsedRanges(this.xref, task, () => Pattern.parseShading(
        shading, this.xref, resources, this._pdfFunctionFactory, this.globalColorSpaceCache, localColorSpaceCache).getIR());`);
  source = replace(source, '          const objId = this.parseShading({\n            shading,\n            resources,\n            localColorSpaceCache,\n            localShadingPatternCache',
    '          const objId = await this.parseShading({\n            shading,\n            resources,\n            localColorSpaceCache,\n            localShadingPatternCache,\n            task');
  source = replace(source, '    function paintShading(name) {', '    async function paintShading(name) {');
  source = replace(source, '      const patternId = self.parseShading({ shading, resources, localColorSpaceCache, localShadingPatternCache });',
    '      const patternId = await self.parseShading({ shading, resources, localColorSpaceCache, localShadingPatternCache, task });');
  source = replace(source, '              paintShading(shadingName);\n              continue;',
    '              next(paintShading(shadingName));\n              return;');
  source = replace(source, '              paintShading(shadingName);\n            })());',
    '              await paintShading(shadingName);\n            })());');

  source = replace(source, '              image: args[0],\n              isInline: true,',
    '              image: args[0],\n              isInline: true,\n              task,');
  source = replace(source, '          case OPS.endInlineImage:\n            const cacheKey = args[0].cacheKey;',
    '          case OPS.endInlineImage:\n            if (task.filensSkipImages && !self.parsingType3Font) continue;\n            const cacheKey = args[0].cacheKey;');
  source = replace(source, '  async buildPaintImageXObject({\n    resources,\n    image,\n    isInline = false,',
    '  async buildPaintImageXObject({\n    resources,\n    image,\n    isInline = false,\n    task,');
  source = replace(source, '        const imageObj = new PDFImage({',
    '        const imageObj = await ObjectLoader.withUsedRanges(this.xref, task, () => new PDFImage({');
  source = replace(source, '          localColorSpaceCache\n        });\n        imgData = await imageObj.createImageData',
    '          localColorSpaceCache\n        }));\n        imgData = await imageObj.createImageData');
  source = replace(source, '  static async buildImage({\n    xref,\n    res,\n    image,\n    isInline = false,',
    '  static async buildImage({\n    xref,\n    res,\n    image,\n    isInline = false,\n    task,');
  source = replace(source, '    return new PDFImage({\n      xref,\n      res,\n      image: imageData,',
    '    return ObjectLoader.withUsedRanges(xref, task, () => new PDFImage({\n      xref,\n      res,\n      image: imageData,');
  source = replace(source, '      localColorSpaceCache\n    });\n  }\n  static async createMask',
    '      localColorSpaceCache\n    }));\n  }\n  static async createMask');
  source = replace(source, '    PDFImage.buildImage({\n      xref: this.xref,\n      res: resources,\n      image,\n      isInline,',
    '    const preparedImage = PDFImage.buildImage({\n      xref: this.xref,\n      res: resources,\n      image,\n      isInline,\n      task,');
  source = replace(source, '      localColorSpaceCache\n    }).then(async imageObj => {',
    '      localColorSpaceCache\n    });\n    preparedImage.then(async imageObj => {');
  return replace(source, '      return this._sendImgData(objId, null, cacheGlobally);\n    });\n    if (cacheKey) {',
    `      return this._sendImgData(objId, null, cacheGlobally);
    });
    // Inline images can name a deferred page color space. Report a failed read before finalizing the display list.
    if (task?.rangeSignal) await preparedImage.catch(() => {
      if (task.rangeError) throw task.rangeError;
    });
    if (cacheKey) {`);
}

function patchOperatorRanges(source: string): string {
  source = replace(source, '  async checkFirstPage(recoveryMode = false) {', `  releasePage(pageIndex, ref) {
    this.#pagePromises.delete(pageIndex);
    if (ref) this.#searchPageRefs.set(pageIndex, Ref.get(ref.num, ref.gen));
  }
  async checkFirstPage(recoveryMode = false) {`);
  source = replace(source, `    modifiedIds = null
  }) {
    const contentStreamPromise = this.getContentStream();
    const resourcesPromise = this.loadResources(RESOURCES_KEYS_OPERATOR_LIST);`, `    modifiedIds = null,
    signal
  }) {
    const contentStreamPromise = this.getContentStream(signal);
    const resourcesPromise = this.loadResources(RESOURCES_KEYS_OPERATOR_LIST, signal);`);
  source = replace(source, 'const resources = await this.#getMergedResources(contentStream.dict, RESOURCES_KEYS_OPERATOR_LIST);',
    'const resources = await this.#getMergedResources(contentStream.dict, RESOURCES_KEYS_OPERATOR_LIST, signal);\n      signal?.throwIfAborted();');
  return replace(source, `      pdfManager.getPage(pageId).then(function (page) {
        const task = new WorkerTask(\`GetOperatorList: page \${pageIndex}\`);
        startWorkerTask(task);
        const start = verbosity >= VerbosityLevel.INFOS ? Date.now() : 0;
        page.getOperatorList({
          handler,
          sink,
          task,
          intent: data.intent,
          cacheKey: data.cacheKey,
          annotationStorage: data.annotationStorage,
          modifiedIds: data.modifiedIds,
          pageIndex
        }).then(function (operatorListInfo) {
          finishWorkerTask(task);
          if (start) {
            info(\`page=\${pageIndex + 1} - getOperatorList: time=\` + \`\${Date.now() - start}ms, len=\${operatorListInfo.length}\`);
          }
          sink.close();
        }, function (reason) {
          finishWorkerTask(task);
          if (task.terminated) {
            return;
          }
          sink.error(reason);
        });
      });`, `      const controller = data.filensCancelRanges ? new AbortController() : undefined;
      let task;
      // The evaluator can hold shared work, such as a cached Type 3 font promise.
      if (controller) sink.onCancel = () => controller.abort(new AbortException("PDF page drawing cancelled."));
      void pdfManager.getPage(pageId).then(async page => {
        if (sink.isCancelled || terminated) return;
        task = new WorkerTask("GetOperatorList: page " + pageIndex);
        task.rangeSignal = controller?.signal;
        task.filensSkipImages = data.filensSkipImages;
        startWorkerTask(task);
        const start = verbosity >= VerbosityLevel.INFOS ? Date.now() : 0;
        const pageHandler = data.filensPage === undefined ? handler : {
          send(action, value, transfers) {
            // Image decoding can finish after the document worker handler has closed.
            if (terminated) {
              for (const transfer of transfers ?? []) {
                transfer.close?.();
                if (transfer instanceof ArrayBuffer && transfer.byteLength && (sensitive || pdfManager.pdfDocument.xref.encrypt)) {
                  new Uint8Array(transfer).fill(0);
                }
              }
              return;
            }
            if (action === "StartRenderPage") value.filensPage = data.filensPage;
            if (action === "obj") value.push(data.filensPage);
            return handler.send(action, value, transfers);
          },
          sendWithPromise: handler.sendWithPromise.bind(handler)
        };
        const operators = await page.getOperatorList({
          handler: pageHandler,
          sink,
          task,
          intent: data.intent,
          cacheKey: data.cacheKey,
          annotationStorage: data.annotationStorage,
          modifiedIds: data.modifiedIds,
          pageIndex,
          signal: controller?.signal
        });
        if (sink.isCancelled || task.terminated) return;
        if (start) info("page=" + (pageIndex + 1) + " - getOperatorList: time=" + (Date.now() - start) + "ms, len=" + operators.length);
        sink.close();
      }).catch(reason => {
        if (!sink.isCancelled && !task?.terminated && !terminated) sink.error(reason);
      }).finally(() => {
        controller?.abort();
        if (task) finishWorkerTask(task);
      });`);
}

function patchAnnotationRanges(source: string): string {
  source = replace(source, '  get annotationGlobals() {', `  get filensPageAnnotationGlobals() {
    const document = this, { catalog, pdfManager } = this;
    // AnnotationFactory constructs each annotation inside ensure(), with its own range signal.
    return shadow(this, "filensPageAnnotationGlobals", {
      pdfManager,
      get acroForm() { return catalog.acroForm ?? Dict.empty; },
      get xfaDatasets() { return document.xfaDatasets; },
      get structTreeRoot() { return catalog.structTreeRoot; },
      get baseUrl() { return catalog.baseUrl; },
      globalColorSpaceCache: catalog.globalColorSpaceCache
    });
  }
  get annotationGlobals() {`);
  source = replace(source, `    const {
      acroForm,
      pdfManager
    } = annotationGlobals;`, '    const { pdfManager } = annotationGlobals;');
  source = replace(source, 'needAppearances: !collectFields && acroForm.get("NeedAppearances") === true,',
    'needAppearances: subtype === "Widget" && !collectFields && annotationGlobals.acroForm.get("NeedAppearances") === true,');
  source = replace(source, '    if (annotationGlobals.structTreeRoot) {',
    '    const structTree = dict.has("StructParent") ? annotationGlobals.structTreeRoot : null;\n    if (structTree) {');
  source = replace(source, 'annotationGlobals.structTreeRoot.addAnnotationIdToPage(params.pageRef, structParent);',
    'structTree.addAnnotationIdToPage(params.pageRef, structParent);');
  source = replace(source, `    if (fieldValue === undefined && annotationGlobals.xfaDatasets) {
      const path = this._title.str;
      if (path) {
        this._hasValueFromXFA = true;
        data.fieldValue = fieldValue = annotationGlobals.xfaDatasets.getValue(path);
      }
    }`, `    if (fieldValue === undefined && this._title.str) {
      const datasets = annotationGlobals.xfaDatasets;
      if (datasets) {
        this._hasValueFromXFA = true;
        data.fieldValue = fieldValue = datasets.getValue(this._title.str);
      }
    }`);
  source = replace(source, '  static _create(xref, ref, annotationGlobals,', `  static needsFilensOrphanParent(xref, ref) {
    const dict = xref.fetch(ref);
    return dict instanceof Dict && !dict.has("Parent") && isName(dict.get("Subtype"), "Widget");
  }
  static _create(xref, ref, annotationGlobals,`);
  source = replace(source, '  get fieldObjects() {', `  get filensFieldRoots() {
    const fields = this.catalog.acroForm?.get("Fields");
    if (!Array.isArray(fields) || !fields.length) return shadow(this, "filensFieldRoots", null);
    const roots = new RefSet();
    for (const ref of fields) if (ref instanceof Ref) roots.put(ref);
    return shadow(this, "filensFieldRoots", roots);
  }
  get fieldObjects() {`);
  source = replace(source, 'static async create(xref, ref, annotationGlobals, idFactory, collectFields, orphanFields, collectByType, pageRef) {',
    'static async create(xref, ref, annotationGlobals, idFactory, collectFields, orphanFields, collectByType, pageRef, signal) {');
  source = replace(source, 'annotationGlobals.pdfManager.ensure(this, "_create", [xref, ref, annotationGlobals, idFactory, collectFields, orphanFields, collectByType, pageIndex, pageRef]);',
    'annotationGlobals.pdfManager.ensure(this, "_create", [xref, ref, annotationGlobals, idFactory, collectFields, orphanFields, collectByType, pageIndex, pageRef], signal);');
  source = replace(source, '  #areAnnotationsCached = false;', '  #areAnnotationsCached = false;\n  #filensPendingAnnotations;');
  source = replace(source, `  get _parsedAnnotations() {
    const promise = this.pdfManager.ensure(this, "annotations").then(async annots => {`, `  get _parsedAnnotations() {
    return this._loadParsedAnnotations();
  }
  #readFilensAnnotations(items, read, signal) {
    const limit = 8;
    if (items.length <= limit || !this.pdfManager.streamManager?.disableAutoFetch) return Promise.all(items.map(read));
    // Bound in-flight ranges while keeping the source order for drawing.
    const results = new Array(items.length);
    let next = 0;
    return Promise.all(Array.from({ length: limit }, async () => {
      while (next < items.length) {
        signal?.throwIfAborted();
        const index = next++;
        results[index] = await read(items[index]);
      }
    })).then(() => results);
  }
  _loadParsedAnnotations(signal) {
    if (this.#areAnnotationsCached) return this._parsedAnnotations;
    if (this.#filensPendingAnnotations) return this.#filensPendingAnnotations;
    const shared = !signal;
    const controller = shared && this.pdfManager.streamManager?.disableAutoFetch ? new AbortController() : null;
    signal ??= controller?.signal;
    const promise = this.pdfManager.ensure(this, "annotations", undefined, signal).then(async annots => {`);
  source = replace(source, `      const [annotationGlobals, fieldObjects] = await Promise.all([this.pdfManager.ensureDoc("annotationGlobals"), this.pdfManager.ensureDoc("fieldObjects")]);
      if (!annotationGlobals) {
        return [];
      }
      const orphanFields = fieldObjects?.orphanFields;
      const annotationPromises = [];
      for (const annotationRef of annots) {
        annotationPromises.push(AnnotationFactory.create(this.xref, annotationRef, annotationGlobals, this._localIdFactory, false, orphanFields, null, this.ref).catch(function (reason) {`, `      const annotationGlobals = this.pdfManager.pdfDocument.filensPageAnnotationGlobals;
      signal?.throwIfAborted();
      // The field tree is needed only to repair a widget missing its parent.
      const readAnnotation = async ref => {
        let orphanFields;
        if (ref instanceof Ref &&
            await this.pdfManager.ensure(AnnotationFactory, "needsFilensOrphanParent", [this.xref, ref], signal)) {
          const roots = await this.pdfManager.ensureDoc("filensFieldRoots", undefined, signal);
          if (roots && !roots.has(ref)) orphanFields = (await this.pdfManager.ensureDoc("fieldObjects"))?.orphanFields;
        }
        signal?.throwIfAborted();
        return AnnotationFactory.create(this.xref, ref, annotationGlobals, this._localIdFactory, false, orphanFields, null, this.ref, signal);
      };
      const annotations = await this.#readFilensAnnotations(annots, ref => readAnnotation(ref).catch(function (reason) {
        signal?.throwIfAborted();
        if (PdfRangeRequests.isTransferFailure(reason)) throw reason;`);
  source = replace(source, `          warn(\`_parsedAnnotations: "\${reason}".\`);
          return null;
        }));
      }
      const sortedAnnotations = [];
      let popupAnnotations, widgetAnnotations;
      for (const annotation of await Promise.all(annotationPromises)) {`, `        warn(\`_parsedAnnotations: "\${reason}".\`);
        return null;
      }), signal);
      const sortedAnnotations = [];
      let popupAnnotations, widgetAnnotations;
      for (const annotation of annotations) {`);
  source = replace(source, `    this.#areAnnotationsCached = true;
    return shadow(this, "_parsedAnnotations", promise);`, `    const ready = promise.then(annotations => {
      signal?.throwIfAborted();
      if (this.#areAnnotationsCached) return this._parsedAnnotations;
      this.#areAnnotationsCached = true;
      return shadow(this, "_parsedAnnotations", Promise.resolve(annotations));
    });
    if (!shared) return ready;
    // Explicit queries share in-flight work and release any sibling reads after a failed transfer.
    return this.#filensPendingAnnotations = ready.finally(() => {
      controller?.abort();
      this.#filensPendingAnnotations = undefined;
    });`);
  source = replace(source, 'await Promise.all([pageListPromise, this._parsedAnnotations, newAnnotationsPromise]);',
    'await Promise.all([pageListPromise, this._loadParsedAnnotations(signal), newAnnotationsPromise]);\n    signal?.throwIfAborted();');
  source = replace(source, `    const opListPromises = [];
    for (const annotation of annotations) {
      if (intentAny || intentDisplay && annotation.mustBeViewed(annotationStorage, renderForms) && annotation.mustBeViewedWhenEditing(isEditing, modifiedIds) || intentPrint && annotation.mustBePrinted(annotationStorage)) {
        opListPromises.push(annotation.getOperatorList(partialEvaluator, task, intent, annotationStorage).catch(function (reason) {
          warn("getOperatorList - ignoring annotation data during " + \`"\${task.name}" task: "\${reason}".\`);
          return {
            opList: null,
            separateForm: false,
            separateCanvas: false
          };
        }));
      }
    }
    const opLists = await Promise.all(opListPromises);`, `    const renderableAnnotations = annotations.filter(annotation => intentAny ||
      intentDisplay && annotation.mustBeViewed(annotationStorage, renderForms) && annotation.mustBeViewedWhenEditing(isEditing, modifiedIds) ||
      intentPrint && annotation.mustBePrinted(annotationStorage));
    const opLists = await this.#readFilensAnnotations(renderableAnnotations,
      annotation => annotation.getOperatorList(partialEvaluator, task, intent, annotationStorage).catch(reason => {
        signal?.throwIfAborted();
        if (task.rangeError) throw task.rangeError;
        if (PdfRangeRequests.isTransferFailure(reason)) throw reason;
        warn("getOperatorList - ignoring annotation data during " + \`"\${task.name}" task: "\${reason}".\`);
        return { opList: null, separateForm: false, separateCanvas: false };
      }), signal);
    signal?.throwIfAborted();
    if (task.rangeError) throw task.rangeError;`);
  source = replace(source, '  async getAsync(key1, key2, key3) {', '  async getAsync(key1, key2, key3, signal) {');
  source = replace(source, 'return this.xref.fetchAsync(value, this.suppressEncryption);',
    'return this.xref.fetchAsync(value, this.suppressEncryption, signal);');
  source = replace(source, `  async loadResources(keys, appearance) {
    const resources = await appearance.dict.getAsync("Resources");
    if (resources) {
      await ObjectLoader.load(resources, keys, resources.xref);`, `  async loadResources(keys, appearance, signal) {
    const resources = await appearance.dict.getAsync("Resources", undefined, undefined, signal);
    if (resources) {
      await ObjectLoader.load(resources, keys, resources.xref, signal, true);`);
  return replace(source, '    const resources = await this.loadResources(RESOURCES_KEYS_OPERATOR_LIST, appearance);',
    '    const resources = await this.loadResources(RESOURCES_KEYS_OPERATOR_LIST, appearance, task.rangeSignal);\n    task.rangeSignal?.throwIfAborted();');
}

function patchAttachments(source: string): string {
  source = replace(source, '  getAll(isRaw = false) {', '  getAll(isRaw = false, maxEntries = Infinity) {');
  source = replace(source, '        map.set(xref.fetchIfRef(entries[i]), isRaw ? entries[i + 1] : xref.fetchIfRef(entries[i + 1]));', `
        const key = xref.fetchIfRef(entries[i]);
        if (map.size >= maxEntries && !map.has(key)) throw new FormatError("PDF contains too many attachments.");
        map.set(key, isRaw ? entries[i + 1] : xref.fetchIfRef(entries[i + 1]));`);
  source = replace(source, `  get attachments() {
    const obj = this.#catDict.get("Names");
    let attachments = null;
    if (obj instanceof Dict && obj.has("EmbeddedFiles")) {
      const nameTree = new NameTree(obj.getRaw("EmbeddedFiles"), this.xref);
      for (const [key, value] of nameTree.getAll()) {`, `
  /*! FiLens modification: resolve named attachment payloads on demand. */
  get filensAttachmentTree() {
    const names = this.#catDict.get("Names");
    const root = names instanceof Dict ? names.getRaw("EmbeddedFiles") : null;
    return shadow(this, "filensAttachmentTree", root ? new NameTree(root, this.xref) : null);
  }
  get hasFilensAttachments() {
    return this.#catDict.has("AF") || !!this.filensAttachmentTree;
  }
  appendFilensAssociatedFiles(sources, limit) {
    const associated = this.#catDict.get("AF");
    if (!Array.isArray(associated)) return;
    const listed = new Set();
    for (const [id, raw] of sources) if (typeof id === "string") listed.add(raw);
    let serial = 0;
    for (const raw of associated) {
      if (!(raw instanceof Ref || raw instanceof Dict) || listed.has(raw)) continue;
      if (sources.size >= limit) throw new FormatError("PDF contains too many attachments.");
      let id;
      do { id = "AF:" + serial++; } while (sources.has(id));
      sources.set(id, raw);
      listed.add(raw);
    }
  }
  get attachmentSpecs() {
    return this.readFilensAttachmentSpecs();
  }
  readFilensAttachmentSpecs(limit) {
    if (Object.hasOwn(this, "attachmentSpecs")) return this.attachmentSpecs;
    const sources = this.filensAttachmentTree?.getAll(true, limit) ?? new Map();
    this.appendFilensAssociatedFiles(sources, limit);
    let attachments = null;
    for (const [key, raw] of sources) {
      if (typeof key !== "string") continue;`);
  source = replace(source, `        const fs = new FileSpec(value);
        attachments ??= Object.create(null);
        attachments[stringToPDFString(key, true)] = fs.serializable;
      }
    }`, `      const fs = this.readFilensFileSpec(raw);
      if (fs) (attachments ??= new Map()).set(key, fs);
    }`);
  source = replace(source, '    return shadow(this, "attachments", attachments);\n  }', `    return shadow(this, "attachmentSpecs", attachments);
  }
  get attachments() {
    const specs = this.attachmentSpecs;
    const attachments = specs && Object.create(null);
    if (specs) {
      for (const [key, spec] of specs) attachments[stringToPDFString(key, true)] = spec;
      for (const id of Object.keys(attachments)) attachments[id] = attachments[id].serializable;
    }
    return shadow(this, "attachments", attachments);
  }
  async readFilensAttachmentList(limit, signal, sink) {
    const { pdfManager, xref } = this;
    if (Object.hasOwn(this, "attachmentSpecs") || !pdfManager.streamManager?.disableAutoFetch) {
      const specs = this.readFilensAttachmentSpecs(limit);
      if (specs?.size > limit) throw new FormatError("PDF contains too many attachments.");
      return { entries: Array.from(specs ?? [], ([id, spec]) => ({ id, filename: stripPath(spec.filename) || "unnamed" })) };
    }
    const tree = await pdfManager.ensure(this, "filensAttachmentTree", undefined, signal);
    const sources = new Map(), specs = new Map(), entries = [];
    const width = 8;
    if (tree) for await (const leaf of this.readFilensTreeEntries(tree, signal, width)) {
      for (let index = 0; index < leaf.length; index += 2) {
        const raw = leaf[index];
        const id = raw instanceof Ref ? await xref.fetchAsync(raw, undefined, signal) : raw;
        if (sources.size >= limit && !sources.has(id)) throw new FormatError("PDF contains too many attachments.");
        sources.set(id, leaf[index + 1]);
      }
    }
    await pdfManager.ensure(this, "appendFilensAssociatedFiles", [sources, limit], signal);
    const pending = [...sources];
    const ready = sink && (this._filensListedAttachmentSpecs ??= new Map());
    // Keep source order even when a later attachment's metadata arrives first.
    for (let index = 0; index < pending.length; index += width) {
      const batch = pending.slice(index, index + width).map(async ([id, raw]) => {
        if (typeof id !== "string") return;
        const spec = ready?.get(id) ?? await pdfManager.ensure(this, "readFilensFileSpec", [raw], signal);
        if (!spec) return;
        const filename = await pdfManager.ensure(spec, "filename", undefined, signal);
        return { id, spec, filename: stripPath(filename) || "unnamed" };
      });
      const publish = async () => {
        for (const promise of batch) {
          const item = await promise;
          if (!item) continue;
          signal?.throwIfAborted();
          const { id, filename, spec } = item;
          specs.set(id, spec);
          if (!sink) {
            entries.push({ id, filename });
            continue;
          }
          await sink.ready;
          signal.throwIfAborted();
          ready.set(id, spec);
          sink.enqueue({ id, filename });
        }
      };
      // Surface a failed metadata read even if an earlier entry is still waiting.
      await Promise.all([Promise.all(batch), publish()]);
    }
    signal?.throwIfAborted();
    if (!Object.hasOwn(this, "attachmentSpecs")) shadow(this, "attachmentSpecs", specs.size ? specs : null);
    this._filensListedAttachmentSpecs = undefined;
    return { entries };
  }
  readFilensFileSpec(raw) {
    const value = this.xref.fetchIfRef(raw);
    return value instanceof Dict ? new FileSpec(value) : undefined;
  }
  readFilensIndexedFileSpec(tree, name) {
    try {
      return this.readFilensFileSpec(tree.getRaw(name));
    } catch (error) {
      if (error instanceof MissingDataException) throw error;
    }
  }
  async readFilensAttachmentSpec(name, signal) {
    const { pdfManager } = this;
    const tree = await pdfManager.ensure(this, "filensAttachmentTree", undefined, signal);
    if (!tree) return undefined;
    const indexed = await pdfManager.ensure(this, "readFilensIndexedFileSpec", [tree, name], signal);
    if (indexed) return indexed;
    const read = raw => pdfManager.ensure(this, "readFilensFileSpec", [raw], signal);
    const { exact, aliases } = await this.findFilensNameTreeEntry(tree, name, stringToPDFString(name, true), read, signal);
    if (exact) return exact;
    for (const raw of aliases) {
      const spec = await read(raw);
      if (spec) return spec;
    }
    return undefined;
  }
  async readFilensAnnotationSpec({ page, annotation }, signal) {
    const { pdfManager, xref } = this;
    let index = page;
    if (typeof page === "string") {
      const destination = await pdfManager.ensureCatalog("getDestination", [stringToPDFString(page, true), page, signal], signal);
      const ref = destination?.[0];
      index = ref instanceof Ref ? await this.getPageIndex(ref, signal) : ref;
    }
    if (!Number.isInteger(index) || index < 0) return null;
    const source = await pdfManager.getPage(index, false, signal);
    const annots = await pdfManager.ensure(source, "annotations", undefined, signal);
    const named = typeof annotation === "string";
    const name = named ? stringToPDFString(annotation, true) : null;
    for (const ref of named ? annots : [annots[annotation]]) {
      signal?.throwIfAborted();
      const dict = ref instanceof Ref ? await xref.fetchAsync(ref, undefined, signal) : ref;
      if (!(dict instanceof Dict) || !isName(await pdfManager.ensure(dict, "get", ["Subtype"], signal), "FileAttachment")) continue;
      if (named) {
        const id = await pdfManager.ensure(dict, "get", ["NM"], signal);
        if (typeof id !== "string" || stringToPDFString(id, true) !== name) continue;
      }
      const spec = await pdfManager.ensure(dict, "get", ["FS"], signal);
      return pdfManager.ensure(this, "readFilensFileSpec", [spec], signal);
    }
    return null;
  }
  readFilensLinkSpec({ key, target }, signal) {
    return target ? this.readFilensAnnotationSpec(target, signal) : this.readFilensAttachmentSpec(key, signal);
  }
  async readFilensLinkedAttachment(link) {
    const spec = await this.readFilensLinkSpec(link);
    return spec ? this.pdfManager.ensure(spec, "serializable") : undefined;
  }
  async readFilensAttachment(id, limit, spec, signal) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("Invalid PDF attachment size limit.");
    if (!spec) {
      const listed = this._filensListedAttachmentSpecs?.get(id) ?? this.attachmentSpecs?.get(id);
      return await listed?.readContent(limit, signal) ?? null;
    }
    const filename = stripPath(spec.filename) || "unnamed";
    const bytes = await spec.readContent(limit, signal);
    return bytes ? { bytes, filename } : null;
  }`);
  source = replace(source, '  get content() {\n    if (!this.#contentAvailable)', `  get content() {
    return this.readContent();
  }
  readContent(limit, signal) {
    if (!this.#contentAvailable)`);
  source = replace(source, '    if (ef instanceof BaseStream) {\n      return ef.getBytes();\n    }', `    if (ef instanceof BaseStream) {
      if (limit === undefined || ef instanceof Stream) {
        if (limit !== undefined && ef.length > limit) throw filensAttachmentSizeError();
        return ef instanceof ChunkedStream ? ef.getByteRange(ef.pos, ef.end, true) : ef.getBytes().slice();
      }
      if (ef instanceof FlateStream) return readFilensFlateAttachment(ef, limit, signal);
      let size = 0;
      for (;;) {
        const length = Math.min(65536, limit - size + 1);
        const bytes = ef.getBytes(length);
        size += bytes.byteLength;
        if (size > limit) throw filensAttachmentSizeError();
        if (bytes.byteLength < length) break;
      }
      ef.reset();
      return size ? ef.getBytes(size).slice() : new Uint8Array(0);
    }`);
  source = patchFlateAttachments(source);
  // Page paint and link geometry need no attachment bytes. Explicit annotation requests still resolve the GoToE target.
  // Resolve file specifications after the legacy outline walk completes.
  source = replace(source, 'docAttachments: this.attachments', 'outlineAttachments: true');
  source = replace(source, `handler.on("GetOutline", function (data) {
      return pdfManager.ensureCatalog("documentOutline");
    });`, `handler.on("GetOutline", async function () {
      const outline = await pdfManager.ensureCatalog("documentOutline");
      const pending = outline?.slice() ?? [];
      while (pending.length) {
        const item = pending.pop();
        if (item.attachment?.key !== undefined) {
          item.attachment = await pdfManager.ensureCatalog("readFilensLinkedAttachment", [item.attachment]);
        }
        for (const child of item.items) pending.push(child);
      }
      return outline;
    });`);
  source = replace(source, 'pdfManager.ensureCatalog("attachments"), ', '');
  source = replace(source, ', baseUrl, attachments, globalColorSpaceCache])', ', baseUrl, globalColorSpaceCache])');
  source = replace(source, '      attachments,\n      globalColorSpaceCache', '      globalColorSpaceCache');
  source = replace(source, 'docAttachments: annotationGlobals.attachments', 'deferAttachment: true', 2);
  source = replace(source, '    docAttachments = null\n  }) {', '    outlineAttachments = false,\n    deferAttachment = false\n  }) {');
  source = replace(source, `          if (docAttachments && target instanceof Dict) {
            const relationship = target.get("R");
            const name = target.get("N");
            if (isName(relationship, "C") && typeof name === "string") {
              attachment = docAttachments[stringToPDFString(name, true)];
            }
          }`, `          if ((outlineAttachments || deferAttachment) && target instanceof Dict && isName(target.get("R"), "C")) {
            const name = target.get("N");
            if (deferAttachment) {
              if (!action.has("F") && !target.has("T")) {
                let location;
                if (typeof name === "string") location = { key: name, label: stringToPDFString(name, true) };
                else {
                  const page = target.get("P"), annotation = target.get("A");
                  if ((typeof page === "string" || Number.isInteger(page) && page >= 0) &&
                    (typeof annotation === "string" || Number.isInteger(annotation) && annotation >= 0)) {
                    location = { target: { page, annotation }, label: "" };
                  }
                }
                if (location) {
                  const raw = action.get("D");
                  const key = raw instanceof Name ? raw.name : raw;
                  const destination = typeof key === "string" ? { destination: stringToPDFString(key, true), destKey: key }
                    : isValidExplicitDest(key) && Number.isInteger(key[0]) ? { destination: key } : undefined;
                  resultObj.filensAttachment = { ...location, destination };
                }
              }
            } else if (typeof name === "string") attachment = { key: name };
          }`);
  source = replace(source, '          if (attachment) {\n            resultObj.attachment = attachment;', `
          if (attachment || resultObj.filensAttachment) {
            if (attachment) resultObj.attachment = attachment;`);
  // Drawing needs only the annotation and its appearance. The explicit PDF.js annotation API still returns content.
  source = replace(source, '    const file = new FileSpec(dict.get("FS"));', '    const file = dict.getRaw("FS");');
  source = replace(source, '    this.data.file = file.serializable;', '    this.filensFileDict = dict;\n    this.hasFilensFile = file instanceof Ref || file instanceof Dict;');
  source = replace(source, `    this.data.fillAlpha = typeof fillAlpha === "number" && fillAlpha >= 0 && fillAlpha <= 1 ? fillAlpha : null;
  }
}`, `    this.data.fillAlpha = typeof fillAlpha === "number" && fillAlpha >= 0 && fillAlpha <= 1 ? fillAlpha : null;
  }
  getFilensFileData() {
    const { filensFileIndex, ...data } = this.data;
    return { ...data, file: new FileSpec(this.filensFileDict.get("FS")).serializable };
  }
}`);
  source = replace(source, '      for (const annotation of annotations) {',
    '      for (const [index, annotation] of annotations.entries()) {\n        if (annotation?.hasFilensFile) annotation.data.filensFileIndex = index;');
  source = replace(source, '        annotationsData.push(annotation.data);', `        annotationsData.push(annotation instanceof FileAttachmentAnnotation
          ? await this.pdfManager.ensure(annotation, "getFilensFileData") : annotation.data);`);
  source = replace(source, `      for (const {
        data
      } of cachedAnnotations) {
        if (!types || types.has(data.annotationType)) {
          data.pageIndex = pageIndex;
          promises.push(Promise.resolve(data));`, `      for (const annotation of cachedAnnotations) {
        const { data } = annotation;
        if (!types || types.has(data.annotationType)) {
          data.pageIndex = pageIndex;
          promises.push(annotation instanceof FileAttachmentAnnotation
            ? this.pdfManager.ensure(annotation, "getFilensFileData") : Promise.resolve(data));`);
  source = replace(source, '        return annotation.data;\n      }).catch(function (reason) {\n        warn(`collectAnnotationsByType:',
    '        return annotation instanceof FileAttachmentAnnotation ? await this.pdfManager.ensure(annotation, "getFilensFileData") : annotation.data;\n      }).catch(function (reason) {\n        warn(`collectAnnotationsByType:');
  source = replace(source, '    return annotationsData;\n  }\n  get annotations() {', `
    return Promise.all(annotationsData.map(async data => {
      if (!data.filensAttachment) return data;
      const { filensAttachment, ...properties } = data;
      try {
        const attachment = await this.pdfManager.ensureCatalog("readFilensLinkedAttachment", [filensAttachment]);
        if (attachment) return { ...properties, attachment };
      } catch (error) {
        task.ensureNotTerminated();
        warn("Could not read the linked PDF attachment.");
      }
      return properties;
    }));
  }
  get annotations() {`);
  return replace(source, 'handler.on("GetAttachments", function (data) {', `handler.on("GetAttachments", function (data, sink) {
      if (data?.filens === "has") return pdfManager.ensureCatalog("hasFilensAttachments");
      if (data?.filens === "list") {
        const controller = new AbortController();
        backgroundPdfRanges.add(controller.signal);
        if (sink) sink.onCancel = reason => controller.abort(reason);
        const read = pdfManager.ensureCatalog("readFilensAttachmentList",
          [data.limit, controller.signal, data.progressive ? sink : undefined], controller.signal)
          .finally(() => controller.abort());
        if (!sink) return read;
        void read.then(list => {
          if (sink.isCancelled || terminated) return;
          sink.enqueue(list);
          sink.close();
        }, error => {
          if (!sink.isCancelled && !terminated) sink.error(error);
        });
        return;
      }
      if (data?.filens === "read") {
        const controller = new AbortController();
        backgroundPdfRanges.add(controller.signal);
        if (sink) sink.onCancel = reason => controller.abort(reason);
        const read = async () => {
          const signal = controller.signal, manager = pdfManager.streamManager;
          const catalog = pdfManager.pdfDocument.catalog;
          const linked = data.target || data.key !== undefined;
          const spec = linked ? await catalog.readFilensLinkSpec(data, signal) : undefined;
          if (linked && !spec) return null;
          for (;;) {
            signal?.throwIfAborted();
            try {
              return await catalog.readFilensAttachment(data.id, data.limit, spec, signal);
            } catch (error) {
              if (!(error instanceof MissingDataException) || !manager || manager.aborted) throw error;
              await manager.requestRange(error.begin, error.end, signal, data.cancelRanges);
            }
          }
        };
        if (!sink) return read();
        void read().then(result => {
          if (result) {
            const bytes = result.bytes ?? result;
            if (controller.signal.aborted || sink.isCancelled || terminated) {
              bytes.fill(0);
              return;
            }
            sink.enqueue(result, 0, [bytes.buffer]);
          }
          sink.close();
        }, error => {
          if (!sink.isCancelled && !terminated) sink.error(error);
        });
        return;
      }`);
}

function patchFlateAttachments(source: string): string {
  source = replace(source, 'function pickPlatformItem(dict) {', 'function pickPlatformItem(dict, objectMetadata) {');
  source = replace(source, '        return dict.get(key);', `        const value = dict.getRaw(key);
        return value instanceof Ref && dict.xref ? dict.xref.fetch(value, dict.suppressEncryption, objectMetadata) : value;`);
  source = replace(source, '    const ef = pickPlatformItem(this.root?.get("EF"));',
    '    const ef = pickPlatformItem(this.root?.get("EF"), limit === undefined ? undefined : "FlateAttachment");');
  source = replace(source, '    stream = stream.makeSubStream(startPos, length, dict);', `    const filter = this.objectMetadata === "FlateAttachment" && !cipherTransform &&
      stream instanceof ChunkedStream && stream.manager.disableAutoFetch && typeof DecompressionStream === "function" &&
      dict.get("F", "Filter");
    const single = Array.isArray(filter) ? filter.length === 1 && this.xref.fetchIfRef(filter[0]) : filter;
    let deferred = false;
    if (isName(single, "FlateDecode") || isName(single, "Fl")) {
      const params = dict.get("DP", "DecodeParms");
      deferred = !(Array.isArray(filter) && Array.isArray(params) ? this.xref.fetchIfRef(params[0]) : params);
    }
    stream = stream.makeSubStream(startPos, length, dict, deferred);`);
  source = replace(source, '  ensureBuffer(requested) {\n    const buffer = this.buffer;', `  ensureBuffer(requested) {
    if (requested > this.filensAttachmentLimit) throw filensAttachmentSizeError();
    const buffer = this.buffer;`);
  source = replace(source, '    const buffer2 = new Uint8Array(size);\n    buffer2.set(buffer);',
    '    const buffer2 = new Uint8Array(Math.min(size, this.filensAttachmentLimit ?? size));\n    buffer2.set(buffer);');
  return replace(source, 'class FileSpec {', `function filensAttachmentSizeError() {
  return new Error("Attachment exceeds the expanded preview size limit.");
}
async function readFilensFlateAttachment(decoder, limit, signal) {
  signal?.throwIfAborted();
  const input = decoder.stream;
  if (input instanceof Stream && typeof DecompressionStream === "function") {
    const controller = new AbortController();
    const rangeSignal = controller.signal;
    const abort = () => controller.abort(signal.reason);
    backgroundPdfRanges.add(rangeSignal);
    let position = input.start, length = 0;
    const reader = new ReadableStream({
      async pull(output) {
        rangeSignal.throwIfAborted();
        if (position === input.end) { output.close(); return; }
        const end = Math.min(position + 16384, input.end);
        let bytes;
        try {
          bytes = input.getByteRange(position, end);
        } catch (error) {
          if (!(error instanceof MissingDataException) || !(input instanceof ChunkedStream)) throw error;
          const width = input.manager.pdfStream.filensBlobRanges ? 1 : MAX_PARALLEL_RANGES;
          const { chunkSize } = input;
          const remaining = Math.min(limit - length, width * MAX_RANGE_BYTES);
          const chunks = Math.max(1, Math.floor(remaining / chunkSize));
          const boundary = (Math.floor(position / chunkSize) + chunks) * chunkSize;
          await input.manager.requestRange(error.begin, Math.min(input.end, Math.max(boundary, end)), rangeSignal, true);
          rangeSignal.throwIfAborted();
          bytes = input.getByteRange(position, end);
        }
        output.enqueue(bytes);
        position = end;
      }
    }).pipeThrough(new DecompressionStream("deflate"), { signal: rangeSignal }).getReader();
    signal?.addEventListener("abort", abort, { once: true });
    const chunks = [];
    let complete = false, lastYield = performance.now();
    try {
      for (;;) {
        let next;
        try { next = await reader.read(); }
        catch (error) {
          signal?.throwIfAborted();
          if (error instanceof MissingDataException || PdfRangeRequests.isTransferFailure(error)) throw error;
          // PDF.js can recover some streams that fail the native zlib checks.
          break;
        }
        signal?.throwIfAborted();
        if (next.done) { complete = true; break; }
        length += next.value.length;
        if (length > limit) throw filensAttachmentSizeError();
        chunks.push(next.value);
        if (performance.now() - lastYield >= 16) {
          await new Promise(resolve => setTimeout(resolve, 0));
          lastYield = performance.now();
        }
      }
    } finally {
      signal?.removeEventListener("abort", abort);
      if (!complete) {
        controller.abort();
        await reader.cancel().catch(() => {});
      }
      reader.releaseLock();
    }
    if (complete) {
      const first = chunks[0];
      if (chunks.length === 1 && first.buffer.byteLength === length) return first;
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      return bytes;
    }
    if (input instanceof ChunkedStream) await input.manager.requestRange(input.start, input.end, signal, true);
  }
  decoder.filensAttachmentLimit = limit;
  try { return decoder.getBytes().slice(); }
  finally { delete decoder.filensAttachmentLimit; }
}
class FileSpec {`);
}

function patchObjectStreamRanges(source: string): string {
  source = replace(source, '    stream = stream.makeSubStream(startPos, length, dict, deferred);', `    const partialObjects = this.objectMetadata === "ObjectStream" && !cipherTransform &&
      stream instanceof ChunkedStream && stream.manager?.disableAutoFetch && length > stream.chunkSize &&
      isName(dict.get("Type"), "ObjStm");
    const objectFilter = partialObjects && dict.get("F", "Filter");
    const singleFilter = Array.isArray(objectFilter)
      ? objectFilter.length === 1 && this.xref.fetchIfRef(objectFilter[0]) : objectFilter;
    let partialFlate = false;
    if (isName(singleFilter, "FlateDecode") || isName(singleFilter, "Fl")) {
      const params = dict.get("DP", "DecodeParms");
      partialFlate = !(Array.isArray(objectFilter) && Array.isArray(params) ? this.xref.fetchIfRef(params[0]) : params);
    }
    const partialStored = partialObjects && !objectFilter;
    stream = stream.makeSubStream(startPos, length, dict, deferred || partialStored || partialFlate);
    if (partialStored) stream.filensPartialObjects = true;
    if (partialFlate) stream.filensPartialFlateObjects = true;`);
  source = patchResumableObjectStreamFlate(source);
  source = replace(source, '    this._cacheMap.clear();', '    this._cacheMap.clear();\n    this.#filensObjectStream = undefined;');
  return replace(source, `  fetchCompressed(ref, xrefEntry, suppressEncryption = false) {
    const tableOffset = xrefEntry.offset;
    const stream = this.fetch(Ref.get(tableOffset, 0));`, `  #filensObjectStream;
  #fetchFilensObject(ref, entry, stream) {
    const id = entry.offset, flate = stream instanceof FlateStream;
    let index = this.#filensObjectStream;
    if (index?.id !== id) index = this.#filensObjectStream = { id, stream };
    if (!index.nums) {
      const first = stream.dict.get("First"), count = stream.dict.get("N");
      const base = stream.start ?? 0, limit = stream.end ?? Infinity;
      if (!Number.isSafeInteger(first) || first <= 0 || base + first >= limit ||
          !Number.isInteger(count) || count <= 0 || count > first / 3) return;
      const start = base + first;
      // The regular parse caches small groups of objects together.
      const minFlateLength = 65536;
      const header = stream.makeSubStream(base, flate ? Math.max(first, minFlateLength + 1) : first);
      if (flate) {
        if (stream.bufferLength <= minFlateLength || first >= stream.bufferLength) return;
        header.end = first;
      }
      const lexer = new Lexer(header);
      const nums = [], offsets = [];
      for (let i = 0; i < count; i++) {
        const num = lexer.getObj(), offset = lexer.getObj();
        if (!Number.isInteger(num) || !Number.isSafeInteger(offset) || offset <= (offsets[i - 1] ?? -1) ||
            !Number.isSafeInteger(start + offset) || start + offset >= limit) return;
        nums.push(num);
        offsets.push(offset);
      }
      for (let i = 0; i < nums.length; i++) {
        const candidate = this.getEntry(nums[i]);
        if (candidate?.offset === id) candidate.gen = i;
      }
      // Nearby objects reuse the last header without retaining an index for every stream.
      Object.assign(index, { start, nums, offsets });
    }
    const ordinal = entry.gen;
    if (index.nums[ordinal] !== ref.num) return;
    const start = index.start + index.offsets[ordinal];
    const end = ordinal + 1 < index.offsets.length ? index.start + index.offsets[ordinal + 1] : stream.end;
    const part = stream.makeSubStream(start, end === undefined ? undefined : end - start, stream.dict);
    if (flate) {
      if (start >= stream.bufferLength || (end !== undefined && end > stream.bufferLength)) return;
      part.end = Math.min(part.end, stream.bufferLength);
    }
    const parser = new Parser({ lexer: new Lexer(part), xref: this, allowStreams: true });
    const object = parser.getObj();
    if (!(object instanceof BaseStream)) this._cacheMap.set(ref.num, object);
    return object;
  }
  fetchCompressed(ref, xrefEntry, suppressEncryption = false) {
    const tableOffset = xrefEntry.offset;
    const memo = this.#filensObjectStream;
    const stream = memo?.id === tableOffset ? memo.stream : this.fetch(Ref.get(tableOffset, 0), false, "ObjectStream");
    if (stream?.filensPartialObjects || (!this.encrypt && !this.trailer?.has("Encrypt") &&
        stream instanceof FlateStream && stream.stream instanceof Stream && isName(stream.dict.get("Type"), "ObjStm"))) {
      const object = this.#fetchFilensObject(ref, xrefEntry, stream);
      if (object !== undefined) return object;
      if (this.#filensObjectStream?.id === tableOffset) this.#filensObjectStream = undefined;
      if (stream.filensPartialObjects) stream.ensureRange(stream.start, stream.end);
      stream.reset();
    }`);
}

function patchResumableObjectStreamFlate(source: string): string {
  const start = source.indexOf('class FlateStream extends DecodeStream {');
  const end = source.indexOf(';// ./src/core/arithmetic_decoder.js', start);
  if (start < 0 || end < 0) throw new Error('PDF.js changed its Flate decoder.');
  let flate = source.slice(start, end);
  const tables = `    let litCodeTable;
    let distCodeTable;
`;
  flate = replace(flate, tables, '');
  flate = replace(flate, `  readBlock() {
    let buffer, hdr, len;
    const str = this.stream;
`, `  #filensBlock;
  readBlock() {
    const input = this.stream;
    if (!input.filensPartialFlateObjects) return this.#readBlock(Infinity);
    const { codeSize, codeBuf, bufferLength, eof } = this;
    const position = input.pos;
    try {
      this.#readBlock(bufferLength + 65536);
    } catch (error) {
      // Replaying a missing range can revisit at most one output segment.
      if (error instanceof MissingDataException) {
        input.pos = position;
        Object.assign(this, { codeSize, codeBuf, bufferLength, eof });
      }
      throw error;
    }
  }
  #readBlock(outputEnd) {
    let buffer, hdr, len;
    const str = this.stream;
${tables}    if (this.#filensBlock) {
      ({ litCodeTable, distCodeTable, eof: this.eof } = this.#filensBlock);
    } else {
`);
  flate = replace(flate, '      this.#endsStreamOnError(ex.message);', `      if (ex instanceof MissingDataException) throw ex;
      this.#endsStreamOnError(ex.message);`);
  flate = replace(flate, '    buffer = this.buffer;\n    let limit', '    }\n    buffer = this.buffer;\n    let limit');
  flate = replace(flate, '    while (true) {\n      let code1', '    while (pos < outputEnd) {\n      let code1');
  flate = replace(flate, '      if (code1 === 256) {\n        this.bufferLength = pos;', `      if (code1 === 256) {
        this.#filensBlock = undefined;
        this.bufferLength = pos;`);
  flate = replace(flate, `        buffer[pos] = buffer[pos - dist];
      }
    }
`, `        buffer[pos] = buffer[pos - dist];
      }
    }
    this.bufferLength = pos;
    this.#filensBlock = { litCodeTable, distCodeTable, eof: this.eof };
    this.eof = false;
`);
  return source.slice(0, start) + flate + source.slice(end);
}

function patchXRefEntries(source: string, storage: string): string {
  source = replace(source, 'class XRef {', storage.replace('export class', 'class') + '\nclass XRef {');
  source = replace(source, '    this.entries = [];', '    this.entries = new PdfXRefEntries();');
  source = replace(source, `        const entry = {};
        entry.offset = parser.getObj();
        entry.gen = parser.getObj();
        const type = parser.getObj();
        if (type instanceof Cmd) {
          switch (type.cmd) {
            case "f":
              entry.free = true;
              break;
            case "n":
              entry.uncompressed = true;
              break;
          }
        }
        if (!Number.isInteger(entry.offset) || !Number.isInteger(entry.gen) || !(entry.free || entry.uncompressed)) {
          throw new FormatError(\`Invalid entry in XRef subsection: \${first}, \${count}\`);
        }
        if (i === 0 && entry.free && first === 1) {
          first = 0;
        }
        if (!this.entries[i + first]) {
          this.entries[i + first] = entry;
        }`, `        const offset = parser.getObj(), gen = parser.getObj(), flag = parser.getObj();
        const type = isCmd(flag, "f") ? 0 : isCmd(flag, "n") ? 1 : -1;
        if (!Number.isInteger(offset) || !Number.isInteger(gen) || type < 0) {
          throw new FormatError(\`Invalid entry in XRef subsection: \${first}, \${count}\`);
        }
        if (i === 0 && type === 0 && first === 1) first = 0;
        this.entries.set(i + first, offset, gen, type, true);`);
  source = replace(source, '    if (this.entries[0] && !this.entries[0].free) {',
    '    const firstEntry = this.entries.get(0);\n    if (firstEntry && !firstEntry.free) {');
  source = replace(source, `        const entry = {};
        entry.offset = offset;
        entry.gen = generation;
        switch (type) {
          case 0:
            entry.free = true;
            break;
          case 1:
            entry.uncompressed = true;
            break;
          case 2:
            break;
          default:
            throw new FormatError(\`Invalid XRef entry type: \${type}\`);
        }
        if (!this.entries[first + i]) {
          this.entries[first + i] = entry;
        }`, `        if (type < 0 || type > 2) throw new FormatError(\`Invalid XRef entry type: \${type}\`);
        this.entries.set(first + i, offset, generation, type, true);`);
  source = replace(source, '    this.entries.length = 0;', '    this.entries.clear();');
  source = replace(source, `        let contentLength,
          updateEntries = false;
        if (!this.entries[num]) {
          updateEntries = true;
        } else if (this.entries[num].gen === gen) {`, `        const entry = this.entries.get(num);
        let contentLength, updateEntries = false;
        if (!entry) {
          updateEntries = true;
        } else if (entry.gen === gen) {`);
  source = replace(source, `          this.entries[num] = {
            offset: position - stream.start,
            gen,
            uncompressed: true
          };`, '          this.entries.set(num, position - stream.start, gen, 1);');
  source = replace(source, `      for (const num in this.entries) {
        if (!Object.hasOwn(this.entries, num)) {
          continue;
        }
        const entry = this.entries[num];`, `      for (const num of this.entries.keys()) {
        const entry = this.entries.get(num);`);
  source = replace(source, '    const xrefEntry = this.entries[i];', '    const xrefEntry = this.entries.get(i);');
  source = replace(source, '        entry = this.entries[num];', '        entry = this.entries.get(num);');
  source = replace(source, '        entry.gen = i;', '        this.entries.set(num, entry.offset, i, entry.type);');
  source = replace(source, '    xrefEntry = entries[xrefEntry.gen];',
    '    xrefEntry = entries[this.entries.get(ref.num).gen];');
  source = replace(source, '        if (candidate?.offset === id) candidate.gen = i;',
    '        if (candidate?.offset === id && candidate.gen !== i) this.entries.set(nums[i], id, i, candidate.type);');
  return replace(source, '    const ordinal = entry.gen;', '    const ordinal = this.entries.get(ref.num).gen;');
}
