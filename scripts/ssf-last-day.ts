import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { normalizePath, type Plugin } from 'vite';

/** Keep SSF's date formatter available through 9999-12-31T23:59:59.999. */
export function ssfLastDay(emitLicense = false): Plugin {
  const source = new URL(import.meta.resolve('ssf'));
  const entry = normalizePath(fileURLToPath(source));
  const limit = 'if(v > 2958465 || v < 0) return null;';
  const commonjs = "if(typeof module !== 'undefined' && typeof DO_NOT_EXPORT_SSF === 'undefined') module.exports = SSF;";
  return {
    name: 'filens-ssf-last-day',
    enforce: 'pre',
    config: () => ({ optimizeDeps: { exclude: ['ssf'] }, ssr: { noExternal: ['ssf'] } }),
    resolveId(id) { if (id === 'ssf') return entry; },
    async load(id) {
      if (id !== entry) return;
      const code = await readFile(source, 'utf8');
      if (!code.includes(limit) || !code.includes(commonjs)) this.error('SSF source changed. Check the last-day date fix.');
      return '/*! FiLens extends the SSF 1900 date range to include times on the last day. */\n'
        + code.replace(limit, 'if(v >= 2958466 || v < 0) return null;').replace(commonjs, 'export default SSF;');
    },
    async generateBundle() {
      if (emitLicense) this.emitFile({ type: 'asset', fileName: 'SSF-LICENSE.txt', source: await readFile(new URL('LICENSE', source)) });
    }
  };
}
