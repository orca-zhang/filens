import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

export function cadEngineAssets(enabled: boolean | { dgn?: boolean; revit?: boolean } = true): Plugin {
  const dgnEnabled = typeof enabled === 'boolean' ? enabled : Boolean(enabled.dgn);
  const revitEnabled = typeof enabled === 'boolean' ? enabled : Boolean(enabled.revit);
  const anyEnabled = dgnEnabled || revitEnabled;
  const virtualId = /^virtual:filens-(dgn|revit)-wasm$/;
  let build: boolean;
  let base: string;
  return {
    name: 'filens-cad-engine-assets',
    configResolved(config) {
      build = config.command === 'build';
      base = config.base;
    },
    resolveId(id) { if (virtualId.test(id)) return '\0' + id; },
    async load(id) {
      const engine = id.startsWith('\0') ? virtualId.exec(id.slice(1))?.[1] : undefined;
      if (engine) {
        const engineEnabled = engine === 'dgn' ? dgnEnabled : revitEnabled;
        if (!engineEnabled) return 'export default undefined;';
        const fileName = `converter-${engine}.wasm`;
        const file = fileURLToPath(new URL(`../wasm/converter-core/dist/${fileName}`, import.meta.url));
        if (!build) return `export default ${JSON.stringify(`${base}@fs/${file}`)};`;
        const asset = this.emitFile({ type: 'asset', fileName: `cad/${fileName}`, source: await readFile(file) });
        return `export default () => {
          const embedded = globalThis.document?.getElementById('filens-${engine}-wasm-gzip')?.textContent;
          if (embedded) return fetch('data:application/octet-stream;base64,' + embedded).then(response =>
            new Response(response.body.pipeThrough(new DecompressionStream('gzip')), {
              headers: { 'Content-Type': 'application/wasm' }
            })
          );
          if (/^(blob|data):/.test(import.meta.url)) {
            throw new Error('CAD preview needs its WASM asset. Use filens preview FILE --mode serve or deploy the complete preview assets.');
          }
          return import.meta.ROLLUP_FILE_URL_${asset};
        };`;
      }
      if (!anyEnabled && id.replace(/\\/g, '/').endsWith('/converter-client/src/cad-runtime.ts')) {
        return 'export function runCadWorker() { throw new Error("The CAD worker is unavailable in this build."); }';
      }
    }
  };
}
