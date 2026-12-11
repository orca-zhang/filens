import { defineConfig, transformWithEsbuild } from 'vite';
import vue from '@vitejs/plugin-vue';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { minify } from 'terser';
import { sharedCompression } from '../../scripts/shared-compression';
import { docxPreviewZip } from '../../scripts/docx-preview-zip';
import { xmlParserOnly } from '../../scripts/xml-parser-plugin';
import { archiveEngineAssets } from '../../scripts/archive-engine-assets';
import { optionalEngineChunk } from '../../scripts/optional-engine-chunks';
import { deferredPreviewWorkers, packedPreviewAssets } from '../../scripts/preview-asset-packing.mjs';
import { isPdfWorker, pdfDocumentPages, pdfAssets, readPdfAssetNotices, readPdfWorker } from '../../scripts/pdf-worker-asset';
import { xlsxRegexAsset } from '../../scripts/xlsx-regex-asset';
import { ifcEngineAssets, readIfcEngineNotices } from '../../scripts/ifc-engine-assets';
import { cadEngineAssets } from '../../scripts/cad-engine-assets';
import { motionPhotoAsset } from '../../scripts/motion-photo-asset';
import { ssfLastDay } from '../../scripts/ssf-last-day';

const root = path.resolve(__dirname, '../..');
const single = process.env.FILENS_PREVIEW_BUILD === 'all-in-one';
const mobile = process.env.FILENS_PREVIEW_BUILD === 'mobile';
const packedLocales = new Set<string>();
// Embedded application hosts share a DOM and may serve modules across origins.
// Keep CSS separate for host-owned lifetime and use Blob workers in that case.
const embeddedHost = process.env.FILENS_PREVIEW_BUILD === 'embedded';
// VS Code webviews require Blob or data workers.
const inlineWorkers = embeddedHost || process.env.FILENS_PREVIEW_BUILD === 'vscode';
const packages = ['archive', 'cad', 'core', 'converter-client', 'design', 'diagram', 'docx',
  'ebook', 'iwork', 'media', 'mindmap', 'model3d', 'office', 'panorama', 'pdf', 'pptx', 'text', 'vue', 'xlsx'];
const alias = packages.flatMap(directory => {
  const name = directory === 'ebook' ? 'books' : directory;
  const entry = name === 'model3d' && !single ? 'preview-driver' : 'index';
  return [
    { find: `@filens/${name}/style.css`, replacement: path.join(root, `packages/${directory}/src/${['design', 'media', 'office', 'text', 'vue'].includes(name) ? 'style.css' : 'styles/index.css'}`) },
    ...(name === 'xlsx' ? [{ find: '@filens/xlsx/table', replacement: path.join(root, 'packages/xlsx/src/table.ts') }] : []),
    ...(name === 'text' ? [{ find: '@filens/text/scientific', replacement: path.join(root, 'packages/text/src/scientific.ts') }] : []),
    ...(name === 'media' ? [{ find: '@filens/media/codecs', replacement: path.join(root, 'packages/media/src/codec-preview-driver.ts') }] : []),
    ...(name === 'core' ? [{ find: '@filens/core/preview-runtime', replacement: path.join(root, 'packages/core/src/preview-runtime.ts') }] : []),
    ...(name === 'core' ? [{ find: '@filens/core/presentation-support', replacement: path.join(root, 'packages/core/src/presentation-support.ts') }] : []),
    ...(name === 'core' ? [{ find: '@filens/core/rendering', replacement: path.join(root, 'packages/core/src/rendering.ts') }] : []),
    ...(name === 'core' ? [{ find: '@filens/core/zip', replacement: path.join(root, 'packages/core/src/zip.ts') }] : []),
    ...(name === 'core' ? [{ find: '@filens/core/archive-volumes', replacement: path.join(root, 'packages/core/src/archive-volumes.ts') }] : []),
    ...(!['core', 'converter-client', 'pptx', 'vue'].includes(name) ? [{ find: `@filens/${name}/routes`, replacement: path.join(root, `packages/${directory}/src/routes.ts`) }] : []),
    { find: `@filens/${name}`, replacement: path.join(root, `packages/${directory}/src/${entry}.ts`) }
  ];
});
alias.push({ find: 'filens-step', replacement: path.join(root, 'packages/step/src/index.ts') });

async function minifyWorker(code: string, module: boolean) {
  // The embedded worker sources are compressed again by the asset packer.
  const compress = single ? { passes: 3, inline: 1 as const, sequences: false as const } : { passes: 3 };
  return (await minify(code, {
    module, ecma: 2020, compress, mangle: true,
    format: { comments: /@license|@licstart|@preserve|^!|pdfjsVersion/ }
  })).code!;
}

function previewWebGlRenderer() {
  return {
    name: 'filens-preview-webgl-renderer',
    transform(code: string, id: string) {
      if (!id.replaceAll('\\', '/').endsWith('/three/build/three.module.js')) return;
      // Model and panorama previews use ordinary canvas rendering. Three.js still
      // consults the renderer's inactive XR state during rendering and disposal.
      const manager = 'const xr = new WebXRManager( _this, _gl );';
      if (!code.includes(manager)) throw new Error('Three.js WebXR manager initialization changed.');
      return code.replace(manager, `const xr = Object.assign( new EventDispatcher(), {
        enabled: false, isPresenting: false, getEnvironmentBlendMode() {}, setAnimationLoop() {}, dispose() {}
      } );`);
    }
  };
}

function embeddedAssets() {
  return {
    name: 'filens-preview-assets', enforce: 'pre' as const,
    async load(id: string) {
      const query = id.endsWith('/metafile.wasm?url&inline') ? '?url&inline' : '?url';
      if (!id.endsWith(query)) return;
      const file = path.normalize(id.slice(0, -query.length));
      if (!/\.(wasm|mjs)$/.test(file)) return;
      // Offline mobile bundles and single-file builds share one complete core
      // to avoid shipping duplicate WASI/CFB and conversion code.
      const converterDir = path.join(root, 'wasm/converter-core/dist');
      if ((single || mobile) && ['converter-office.wasm', 'converter-postscript.wasm', 'converter-graphics.wasm', 'converter-cad.wasm', 'converter-raster.wasm'].some(name => file === path.join(converterDir, name))) {
        return 'export default undefined;';
      }
      let asset = single && file === path.join(converterDir, 'converter-core.wasm')
        ? path.join(converterDir, 'converter-core-full.wasm') : file;
      if (mobile && file === path.join(converterDir, 'converter-core.wasm')) asset = path.join(converterDir, 'converter-core-mobile.wasm');
      if (mobile && file === path.join(root, 'wasm/converter-image/dist/converter-image.wasm')) asset = path.join(root, 'wasm/converter-image/dist/converter-image-mobile.wasm');
      let bytes = isPdfWorker(asset) ? await readPdfWorker(!single && !mobile, { readOnly: single || mobile }) : await readFile(asset);
      if ((single || mobile) && file.endsWith(path.join('vendor', 'libheif', 'libheif.wasm'))) {
        const { default: binaryen } = await import('binaryen');
        const api = await readFile(path.join(root, 'packages/converter-client/src/heif-decoder.ts'), 'utf8');
        const glue = await readFile(path.join(root, 'packages/converter-client/vendor/libheif/libheif.js'), 'utf8');
        const required = new Set([...api.matchAll(/\b(_heif_\w+)\(/g)].map(match => match[1]));
        const mappings = [...glue.matchAll(/Module\["(_(?:heif|de265)_\w+)"\]=wasmExports\["([^"]+)"\]/g)];
        if (required.size < 20 || [...required].some(name => !mappings.some(match => match[1] === name))) {
          throw new Error('HEIF C ABI changed; verify mobile export pruning.');
        }
        const module = binaryen.readBinary(bytes);
        try {
          const live = new Set(mappings.filter(([, name]) => required.has(name)).map(([, , symbol]) => symbol));
          for (const symbol of new Set(mappings.map(([, , symbol]) => symbol))) {
            if (!live.has(symbol)) module.removeExport(symbol);
          }
          // Preserve the decoder's baseline WebAssembly features.
          module.setFeatures(binaryen.Features.MutableGlobals | binaryen.Features.SignExt);
          module.runPasses(['remove-unused-module-elements', 'remove-unused-types', 'vacuum']);
          // Improve compression of the pruned HEIF module.
          module.optimize();
          module.runPasses(['reorder-functions', 'reorder-locals']);
          if (!module.validate()) throw new Error('Invalid mobile HEIF decoder');
          bytes = Buffer.from(module.emitBinary());
        } finally { module.dispose(); }
      }
      if ((single || mobile) && file.endsWith('.mjs')) bytes = Buffer.from(await minifyWorker(bytes.toString(), true));
      if (single) {
        const mime = file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript';
        // Compress before base64 to avoid its large transfer and parse overhead.
        // The shared WASM loader inflates lazily, retaining offline HTML support.
        return file.endsWith('.wasm')
          ? `export default () => ${JSON.stringify(`data:application/wasm+gzip;base64,${gzipSync(bytes, { level: 9 }).toString('base64')}`)};`
          : `let url; export default () => url ??= URL.createObjectURL(new Blob([${JSON.stringify(bytes.toString())}], {type:${JSON.stringify(mime)}}));`;
      }
      const reference = this.emitFile({ type: 'asset', name: path.basename(file), source: bytes });
      return `export default import.meta.ROLLUP_FILE_URL_${reference};`;
    },
    transform(code: string, id: string) {
      if ((single || inlineWorkers) && id.endsWith('/iwork/src/worker/client.ts')) {
        return `import EmbeddedIworkWorker from './iwork-worker.ts?worker&inline';\n${code.replace(
          /new Worker\(new URL\('\.\/iwork-worker\.ts', import\.meta\.url\),\s*\{\s*type: 'module'\s*\}\)/,
          'new EmbeddedIworkWorker()'
        )}`;
      }
      if (inlineWorkers && id.endsWith('/archive/src/sevenzip/client.ts')) {
        return code.replace("'./archive-worker.ts?worker'", "'./archive-worker.ts?worker&inline'");
      }
      if (inlineWorkers && id.endsWith('/cad/src/fabrication-client.ts')) {
        return code.replace("'./fabrication-worker.ts?worker'", "'./fabrication-worker.ts?worker&inline'");
      }
      if (inlineWorkers && id.endsWith('/model3d/src/ifc-client.ts')) {
        return code.replace("'./ifc-worker.ts?worker'", "'./ifc-worker.ts?worker&inline'");
      }
      if (inlineWorkers && id.endsWith('/converter-client/src/cad-runtime.ts')) {
        return code.replace("'./cad-worker.ts?worker'", "'./cad-worker.ts?worker&inline'");
      }
    },
    async generateBundle() {
      const notices = ['LICENSE', 'packages/step/vendor/THIRD-PARTY-NOTICES.txt', 'packages/archive/THIRD-PARTY-NOTICES.txt',
        'packages/cad/vendor/gerber-to-svg/THIRD-PARTY-NOTICES.txt',
        'packages/pptx/vendor/libeot/NOTICE.txt', 'packages/xlsx/vendor/pcre2/NOTICE.txt', 'packages/xlsx/vendor/pcre2/LICENCE.md',
        'packages/xlsx/vendor/poi/NOTICE.txt',
        'packages/core/vendor/metafile/NOTICE.txt',
        'wasm/converter-core/THIRD-PARTY-NOTICES.txt',
        'wasm/converter-image/THIRD-PARTY-NOTICES.txt', 'packages/media/src/engine-snapshot/MP4Box-LICENSE.txt',
        'packages/converter-client/vendor/libheif/NOTICE.txt', 'packages/converter-client/vendor/libheif/COPYING.libheif',
        'packages/converter-client/vendor/libheif/COPYING.libde265'];
      const texts = await Promise.all(notices.map(file => readFile(path.join(root, file), 'utf8')));
      texts.push(await readPdfAssetNotices(!mobile));
      if (!mobile && process.env.FILENS_INCLUDE_BIM === '1') texts.push(await readIfcEngineNotices());
      if (single) {
        const decoderNotices = ['THIRD_PARTY_NOTICES.md', 'LZMA-SDK.txt'];
        texts.push('Packed asset decoders: LZMA and PPMd7 from 7-Zip 26.05\n\n' + (await Promise.all(
          decoderNotices.map(file => readFile(path.join(root, 'packages/preview/vendor/lzma', file), 'utf8'))
        )).join('\n\n'));
      }
      // Worker-only dependencies are absent from the main Rollup module graph.
      const dependencyRoots = new Set<string>();
      for (const id of this.getModuleIds()) {
        const offset = id.lastIndexOf('/node_modules/');
        if (offset < 0 || id.startsWith('\0')) continue;
        const segments = id.slice(offset + 14).split('/');
        dependencyRoots.add(id.slice(0, offset + 14) + segments.slice(0, segments[0].startsWith('@') ? 2 : 1).join('/'));
      }
      for (const dependency of [...dependencyRoots].sort()) {
        const metadata = JSON.parse(await readFile(path.join(dependency, 'package.json'), 'utf8'));
        const licenses = (await readdir(dependency)).filter(file => /^(licen[cs]e|notice)([.-]|$)/i.test(file));
        texts.push(`${metadata.name}@${metadata.version} (${metadata.license ?? 'see upstream'})\n\n` +
          (await Promise.all(licenses.map(file => readFile(path.join(dependency, file), 'utf8')))).join('\n\n'));
      }
      this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY-NOTICES.txt', source: texts.join('\n\n') });
    }
  };
}

function embeddedStyles() {
  return {
    name: 'filens-preview-styles', enforce: 'post' as const,
    generateBundle(_options: unknown, bundle: Record<string, any>) {
      if (embeddedHost) return;
      const css = Object.values(bundle).filter((item: any) => item.type === 'asset' && item.fileName.endsWith('.css'));
      const entry: any = Object.values(bundle).find((item: any) => item.type === 'chunk' && item.isEntry);
      if (entry && css.length) {
        entry.code = `if(typeof document!=="undefined"){const s=document.createElement("style");s.textContent=${JSON.stringify(css.map((item: any) => String(item.source)).join('\n'))};document.head.append(s);}\n${entry.code}`;
        for (const item of css) delete bundle[item.fileName];
      }
    }
  };
}

function minifiedRuntime() {
  return {
    name: 'filens-preview-minify',
    // Vite preserves ES library whitespace for downstream tree shaking. This
    // complete runtime is ready to serve; compact it after Vite's own transform.
    renderChunk: { order: 'post' as const, async handler(code: string, chunk: { fileName: string }) {
      if (mobile) return { code: (await minify(code, {
        module: true, ecma: 2020, compress: { passes: 3 }, mangle: true, format: { comments: /@license|@preserve|^!/ }
      })).code!, map: null };
      return transformWithEsbuild(code, chunk.fileName, { loader: 'js', minifyWhitespace: true, legalComments: 'eof' });
    } }
  };
}

function packedLocaleDictionaries() {
  const directory = path.join(root, 'packages/vue/src/locales');
  const id = 'virtual:filens-preview-locale-dictionary';
  let english: Promise<string[]> | undefined;
  const keys = () => english ??= readFile(path.join(directory, 'en_US.json'), 'utf8').then(text => Object.keys(JSON.parse(text)));
  return {
    name: 'filens-packed-locale-dictionaries', enforce: 'post' as const, apply: 'build' as const,
    resolveId(source: string) { if (source === id) return `\0${id}`; },
    async load(source: string) {
      if (source === `\0${id}`) return `const keys=${JSON.stringify(await keys())};
        export default values => Object.fromEntries(keys.flatMap((key, index) => {
          const value = values[index];
          return value === null ? [] : [[key, value === 0 ? key : value]];
        }));`;
    },
    async transform(_code: string, source: string) {
      if (!source.endsWith('.json') || path.dirname(path.resolve(source)) !== directory) return;
      const dictionary = JSON.parse(await readFile(source, 'utf8'));
      const expected = await keys();
      const actual = Object.keys(dictionary);
      const aligned = expected.filter(key => Object.hasOwn(dictionary, key));
      const sharedKeys = actual.length === aligned.length
        && actual.every((key, index) => key === aligned[index] && typeof dictionary[key] === 'string');
      // Zero reuses the key as its translation. Null preserves the host fallback for an absent entry.
      const payload = JSON.stringify(sharedKeys
        ? expected.map(key => dictionary[key] === key ? 0 : dictionary[key] ?? null) : dictionary);
      if (single) packedLocales.add(payload);
      const data = JSON.stringify(payload);
      // Keep locale data as strings for lossless compression by the all-in-one asset packer.
      const code = sharedKeys
        ? `import dictionary from ${JSON.stringify(id)}; export default dictionary(JSON.parse(${data}));`
        : `export default JSON.parse(${data});`;
      return { code, map: null };
    }
  };
}

export default defineConfig({
  base: './',
  worker: { plugins: () => [archiveEngineAssets(), ...(single || mobile ? [{
    name: 'filens-preview-worker-minify',
    renderChunk: {
      // Embedded workers compress better with LZMA when Terser runs last.
      order: single ? 'post' as const : null,
      async handler(code: string, chunk: { facadeModuleId: string | null }) {
        const entry = chunk.facadeModuleId?.replaceAll('\\', '/') ?? '';
        if (entry.endsWith('/ifc-worker.ts') || (single && /\/(?:archive|fabrication|cad)-worker\.ts$/.test(entry))) return;
        return { code: await minifyWorker(code, false), map: null };
      }
    }
  }] : [])], rollupOptions: { output: { inlineDynamicImports: true } } },
  plugins: [archiveEngineAssets(), ifcEngineAssets(!mobile && process.env.FILENS_INCLUDE_BIM === '1'), cadEngineAssets(mobile ? false : { dgn: true, revit: process.env.FILENS_INCLUDE_BIM === '1' }), motionPhotoAsset(),
    sharedCompression({ readOnlyContainers: single || mobile }), docxPreviewZip(), xmlParserOnly(), ssfLastDay(), xlsxRegexAsset(),
    pdfDocumentPages({ browserOnly: single || mobile }), pdfAssets({ includeFontAssets: !mobile }), embeddedAssets(), vue(), embeddedStyles(), minifiedRuntime(),
    packedLocaleDictionaries(),
    ...(single || mobile ? [previewWebGlRenderer()] : []),
    ...(single ? [deferredPreviewWorkers(), packedPreviewAssets(packedLocales)] : [])],
  resolve: { alias, preserveSymlinks: true },
  // The standalone mount and bundled components use Vue's Composition API.
  define: { 'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: 'false', __FILENS_IFC_ENABLED__: JSON.stringify(!mobile && process.env.FILENS_INCLUDE_BIM === '1'),
    __FILENS_CAD_ENGINES_ENABLED__: JSON.stringify(!mobile), __FILENS_BROWSER_MEDIA_ENABLED__: JSON.stringify(!mobile) },
  build: {
    outDir: `dist/${mobile ? 'mobile' : single ? 'all-in-one' : 'split'}`,
    lib: { entry: './src/index.ts', formats: ['es'], fileName: () => 'filens.js' },
    minify: 'esbuild', cssCodeSplit: false,
    rollupOptions: { output: single ? { inlineDynamicImports: true } : {
      chunkFileNames(chunk) {
        const id = chunk.facadeModuleId?.replaceAll('\\', '/');
        const format = id?.endsWith('/model3d/src/preview-driver.ts') ? 'model3d' : id?.match(/\/packages\/([^/]+)\/src\/index\.ts$/)?.[1];
        return `chunks/${format ? `${format}-driver` : '[name]'}-[hash].js`;
      },
      manualChunks(id) {
        // JSZip also uses fflate. Give shared compression its own boundary so
        // the optional ZIP compatibility engine cannot absorb it into startup.
        if (id.includes('/node_modules/fflate/')) return 'compression';
        if (id.includes('/node_modules/pdfjs-dist/') || id.endsWith('/packages/pdf/src/pdf-display.ts')) return 'pdf';
        const optional = optionalEngineChunk(id);
        if (optional) return optional;
        // Keep framework code shared without merging unrelated format engines.
        if (/\/node_modules\/(?:@vue\/|vue\/)/.test(id)) return 'vue';
        if (id.includes('/node_modules/three/')) return 'three';
        // Let Rollup derive the remaining boundaries from the actual import graph.
        // Grouping whole workspace packages would merge their lightweight routes
        // and heavyweight renderers, making the dynamic imports eager again.
      }
    } }
  }
});
