import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { transformWithEsbuild, type Plugin } from 'vite';

export function motionPhotoAsset(): Plugin {
  const id = '\0virtual:filens-motion-photo';
  const asset = 'media/motion-photo.js';
  const src = fileURLToPath(new URL('../packages/media/src/motion-photo.ts', import.meta.url));
  let building = false, base = '/';
  let bundle: Promise<string> | undefined;
  const loadBundle = () => bundle ??= Promise.all([
    readFile(src, 'utf8'),
    readFile(new URL('../wasm/converter-core/dist/motion-photo.wasm', import.meta.url))
  ]).then(async ([code, wasm]) => (await transformWithEsbuild(code, src, {
    minify: true, target: 'es2020', format: 'esm',
    define: { MOTION_PHOTO_WASM: JSON.stringify(wasm.toString('base64')) }
  })).code).catch(error => { bundle = undefined; throw error; });
  return {
    name: 'filens-motion-photo-asset',
    configResolved(config) { building = config.command === 'build'; base = config.base; },
    configureServer(server) {
      server.watcher.add(src);
      server.watcher.on('change', filename => { if (filename === src) bundle = undefined; });
      server.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] !== `${base}${asset}`) return next();
        void loadBundle().then(code => {
          response.setHeader('Content-Type', 'text/javascript');
          response.end(code);
        }, next);
      });
    },
    resolveId(source) { if (source === id.slice(1)) return id; },
    async load(source) {
      if (source !== id) return;
      const url = building
        ? `import.meta.ROLLUP_FILE_URL_${this.emitFile({ type: 'asset', fileName: asset, source: await loadBundle() })}`
        : JSON.stringify(base + asset);
      return `let load;
        export default (...args) => (load ??= (async () => {
          const content = document.getElementById('filens-motion-photo')?.textContent;
          const blob = content && URL.createObjectURL(new Blob([atob(content)], {type:'text/javascript'}));
          try {
            return await import(/* @vite-ignore */ (blob || ${url}));
          } finally {
            if (blob) URL.revokeObjectURL(blob);
          }
        })().catch(error => { load = undefined; throw error; })).then(module => module.default(...args));`;
    }
  };
}
