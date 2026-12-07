import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { normalizePath, type Plugin } from 'vite';

/** Apply local SSF date and time fixes before bundling. */
export function ssfLastDay(emitLicense = false): Plugin {
  const source = new URL(import.meta.resolve('ssf'));
  const entry = normalizePath(fileURLToPath(source));
  const limit = 'if(v > 2958465 || v < 0) return null;';
  const unpaddedSecond = `if(fmt === 's') return ss === 0 ? "0" : ""+ss/tt;`;
  const rounding = '/* time rounding depends on presence of minute / second / usec fields */';
  const elapsedCarry = `
  // Round elapsed seconds at the displayed precision before writing the fields.
  if (bt === 3 && dt.S === 59) {
    var scale = Math.pow(10, ss0);
    if (Math.round(v * 86400 * scale) % (60 * scale) === 0
        && out.some(part => part.t === 'Z' && (part.v[1] === 'h' || part.v[1] === 'm'))
        && !out.some(part => /^[bdemgyXT]$/.test(part.t))) {
      dt.S = dt.u = 0;
      if (++dt.M === 60) {
        dt.M = 0;
        if (++dt.H === 24) {
          dt.H = 0;
          ++dt.D;
        }
      }
    }
  }
  `;
  const commonjs = "if(typeof module !== 'undefined' && typeof DO_NOT_EXPORT_SSF === 'undefined') module.exports = SSF;";
  return {
    name: 'filens-ssf-last-day',
    enforce: 'pre',
    config: () => ({ optimizeDeps: { exclude: ['ssf'] }, ssr: { noExternal: ['ssf'] } }),
    resolveId(id) { if (id === 'ssf') return entry; },
    async load(id) {
      if (id !== entry) return;
      const code = await readFile(source, 'utf8');
      if ([limit, unpaddedSecond, rounding, commonjs].some(fragment => !code.includes(fragment))) this.error('SSF source changed. Check the date and time fixes.');
      return '/*! FiLens extends the SSF 1900 date range and fixes elapsed carry and unpadded seconds. */\n'
        + code.replace(limit, 'if(v >= 2958466 || v < 0) return null;')
          .replace(unpaddedSecond, `if(fmt === 's') return String(Math.floor(ss/tt));`).replace(rounding, elapsedCarry + rounding)
          .replace(commonjs, 'export default SSF;');
    },
    async generateBundle() {
      if (emitLicense) this.emitFile({ type: 'asset', fileName: 'SSF-LICENSE.txt', source: await readFile(new URL('LICENSE', source)) });
    }
  };
}
