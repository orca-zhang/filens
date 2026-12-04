import type { Plugin } from 'vite';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/** Share compression across formats, including copies hidden in vendor builds. */
export function sharedCompression({ readOnlyContainers = false } = {}): Plugin {
  const require = createRequire(import.meta.url);
  const jszipSource = require.resolve('jszip');
  const jszipObject = readOnlyContainers ? require.resolve('jszip/lib/object.js').replaceAll('\\', '/') : undefined;
  const cfbSource = readOnlyContainers ? require.resolve('cfb').replaceAll('\\', '/') : undefined;
  const jszipFlate = fileURLToPath(new URL('./jszip-flate.mjs', import.meta.url)).replaceAll('\\', '/');
  const zipjsInflate = fileURLToPath(new URL('./zipjs-inflate.mjs', import.meta.url));
  const zipjsKernel = readOnlyContainers ? fileURLToPath(new URL(
    './core/streams/zlib-js/zlib-streams.min.js', import.meta.resolve('@zip.js/zip.js/lib/zip-core-native.js')
  )).replaceAll('\\', '/') : undefined;
  let build = false;
  return {
    name: 'filens-shared-compression',
    enforce: 'pre',
    config() {
      return { resolve: { dedupe: ['jszip', 'fflate', 'pako', '@zip.js/zip.js'] } };
    },
    configResolved(config) {
      build = config.command === 'build';
    },
    async resolveId(id, importer) {
      const from = importer?.replaceAll('\\', '/');
      // Use JSZip's original modules so its DEFLATE encoder can reuse fflate.
      // In dev, let Vite prebundle CommonJS normally; source modules are for
      // production Rollup, which can share their transitive dependencies.
      if (build && id === 'jszip') return jszipSource;
      if (build && readOnlyContainers && id === 'filens:zipjs-inflate-kernel') return zipjsKernel;
      if (build && readOnlyContainers && id === 'pako/lib/inflate.js' && from === jszipFlate) return zipjsInflate;
      if (build && id === 'pako') {
        if (from?.endsWith('/jszip/lib/flate.js')) return jszipFlate;
        if (from?.endsWith('/utif/UTIF.js')) {
          return readOnlyContainers ? zipjsInflate : this.resolve('pako/lib/inflate.js', importer, { skipSelf: true });
        }
      }
      // Three 0.176 vendors fflate 0.8.2, also used by document/archive parsers.
      const direct = id === 'three/examples/jsm/libs/fflate.module.js';
      const fromThree = id === '../libs/fflate.module.js' &&
        importer?.replaceAll('\\', '/').includes('/three/examples/jsm/');
      if (direct || fromThree) return this.resolve('fflate', importer, { skipSelf: true });
    },
    transform(code, id) {
      if (!build) return;
      const file = id.replaceAll('\\', '/');
      if (file === zipjsKernel) {
        // Bind to the same inflate state as ZIP.js's public streaming adapter.
        if (!code.includes('Xt:()=>Qt(),$t:e=>en(e,t),en:_n,nn:tn')) this.error('ZIP.js inflate bindings changed.');
        return { code: code + '\nexport {Qt as createInflateState,en as initInflate,_n as inflateStep};', map: null };
      }
      if (readOnlyContainers && file.endsWith('/jszip/lib/flate.js')) {
        const output = '    this._pako.onData = function(data) {';
        if (!code.includes(output)) this.error('JSZip inflate callback changed.');
        return { code: code.replace(output, '    this._pako.onError = function(error) { self.error(error); };\n' + output), map: null };
      }
      if (readOnlyContainers && file.endsWith('/jszip/lib/stream/GenericWorker.js')) {
        // A decoder error can clear the upstream listeners during emit.
        const loop = 'i < this._listeners[name].length';
        if (!code.includes(loop)) this.error('JSZip stream listener loop changed.');
        return { code: code.replace(loop, 'this._listeners[name] && ' + loop), map: null };
      }
      if (readOnlyContainers && file.endsWith('/@zip.js/zip.js/lib/zip-module-native.js')) {
        // The preview uses ZipReader and still needs the JavaScript decompressor.
        const writer = 'CompressionStreamZlib as CompressionStreamFallback, ';
        const setting = '\tCompressionStreamFallback,\n';
        if (!code.includes(writer) || !code.includes(setting)) this.error('ZIP.js codec configuration changed. Verify the read-only bundle.');
        return { code: code.replace(writer, '').replace(setting, ''), map: null };
      }
      if (readOnlyContainers && file.endsWith('/utif/UTIF.js')) {
        // Embedded TIFFs use the byte decoder, without the writer or DOM image replacement.
        for (const [first, next] of [
          ['UTIF.encodeImage = function(', 'UTIF.decode = function('],
          ['UTIF.ttypes = {', 'UTIF._readIFD = function('],
          ['UTIF._writeIFD = function(', 'UTIF.toRGBA8 = function('],
          ['UTIF.replaceIMG = function(', 'UTIF._binBE ='],
          ['\n\twriteUshort:', '\n}\nUTIF._binBE.ui8']
        ]) {
          const start = code.indexOf(first);
          const end = code.indexOf(next, start + first.length);
          if (start < 0 || end < 0) this.error('UTIF decoder layout changed. Verify the read-only bundle.');
          code = code.slice(0, start) + code.slice(end);
        }
        return { code, map: null };
      }
      if (file === cfbSource) {
        // Office attachment extraction checks the compound-file signature before calling CFB.
        const start = code.indexOf('exports.parse = parse;\nexports.write = write;');
        const end = code.indexOf('return exports;\n})();', start);
        if (start < 0 || end < start) this.error('CFB export layout changed. Verify the read-only bundle.');
        code = code.slice(0, start) + code.slice(end);
        const archiveBranches = [
          'if(file[0] == 0x50 && file[1] == 0x4b) return parse_zip(file, options);\n',
          'if((file[0] | 0x20) == 0x6d && (file[1]|0x20) == 0x69) return parse_mad(file, options);\n',
          '\tcase 0: if(mv[1] == 0) return parse_zip(file, options);\n\t/* falls through */\n'
        ];
        for (const branch of archiveBranches) {
          if (!code.includes(branch)) this.error('CFB format detection changed. Verify the read-only bundle.');
          code = code.replace(branch, '');
        }
        return { code, map: null };
      }
      if (file !== jszipObject) return;
      // JSZip's compatibility loader only needs the file API. Its CommonJS
      // prototype otherwise keeps the archive writer reachable in the bundle.
      const importWriter = 'var generate = require("./generate");';
      const writer = code.indexOf('    generate: function() {');
      const start = code.lastIndexOf('    /**', writer);
      const end = code.indexOf('\n};\nmodule.exports = out;', writer);
      if (!code.includes(importWriter) || writer < 0 || start < 0 || end < 0 ||
          !code.slice(writer, end).includes('    generateNodeStream: function(')) {
        this.error('JSZip writer layout changed. Verify the read-only bundle.');
      }
      return { code: (code.slice(0, start) + code.slice(end)).replace(importWriter, ''), map: null };
    },
    generateBundle() {
      const modules = [...this.getModuleIds()].map(id => id.replaceAll('\\', '/'));
      if (modules.some(id => id.endsWith('/jszip/dist/jszip.min.js'))) {
        this.error('JSZip must use shared compression dependencies instead of its bundled browser copy.');
      }
      if (modules.some(id => /\/pako\/lib\/(?:zlib\/)?deflate\.js/.test(id))) {
        this.error('JSZip must reuse fflate instead of bundling a second DEFLATE encoder.');
      }
      if (readOnlyContainers && modules.some(id => id.includes('/jszip/lib/generate/'))) {
        this.error('The read-only preview includes the JSZip writer.');
      }
      if (readOnlyContainers && modules.some(id => /\/pako\/lib\/(?:zlib\/)?inflate\.js/.test(id))) {
        this.error('The read-only preview must share the ZIP.js inflate kernel.');
      }
    }
  };
}
