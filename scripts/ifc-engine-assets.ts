import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Plugin } from 'vite';

const require = createRequire(new URL('../packages/model3d/package.json', import.meta.url));

export async function readIfcEngineNotices(): Promise<string> {
  const directory = path.dirname(require.resolve('web-ifc/web-ifc.wasm'));
  const license = await readFile(path.join(directory, 'LICENSE.md'), 'utf8');
  return 'WebIFC 0.0.81 (MPL-2.0)\nComplete corresponding source:'
    + ' https://github.com/ThatOpen/engine_web-ifc/tree/43189a7d65cd6e471d3fb674939dd1844ee46ac6'
    + '\nFiLens remaps two absolute CI paths in the WASM diagnostic strings at build time.\n\n' + license;
}

export function ifcEngineAssets(enabled = true): Plugin {
  const query = '?ifc-url';
  let build = false;
  let base = '/';
  return {
    name: 'filens-ifc-assets',
    enforce: 'pre',
    configResolved(config) {
      build = config.command === 'build';
      base = config.base;
    },
    async load(id) {
      const name = id.replace(/\\/g, '/');
      if (!enabled && name.endsWith('/model3d/src/ifc-client.ts')) {
        return 'export async function loadIfcObject() { throw new Error("IFC preview is unavailable in this build."); }';
      }
      if (!name.endsWith(`/web-ifc.wasm${query}`)) return;
      const file = id.slice(0, -query.length);
      if (!build) return `export default () => new URL(${JSON.stringify(`${base}@fs/${file}`)}, globalThis.location.href).href;`;
      const wasm = await readFile(file);
      const prefix = '/home/runner/work/engine_web-ifc/engine_web-ifc/';
      let paths = 0;
      for (let at = wasm.indexOf(prefix); at >= 0; at = wasm.indexOf(prefix, at + prefix.length)) {
        // Keep string offsets and every WASM section length unchanged.
        wasm.write('/work/', at, 'ascii');
        paths++;
      }
      if (paths !== 2 || !WebAssembly.validate(wasm)) this.error('Review the pinned WebIFC WASM diagnostic path remapping.');
      const asset = this.emitFile({ type: 'asset', fileName: 'ifc/web-ifc.wasm', source: wasm });
      // Other formats can open from an offline blob without resolving IFC assets.
      return `export default () => import.meta.ROLLUP_FILE_URL_${asset};`;
    },
    async generateBundle() {
      if (enabled) this.emitFile({ type: 'asset', fileName: 'ifc/NOTICE.txt', source: await readIfcEngineNotices() });
    }
  };
}
