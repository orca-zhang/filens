import { spawn } from 'node:child_process';
import { readdir, readFile, mkdir, writeFile, cp, rm } from 'node:fs/promises';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertReleaseDirectory } from './agent-release-privacy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.join(root, 'packages/preview');
const { version } = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'));
const measurements = {};
for (const mode of ['split', 'all-in-one']) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build'], {
      cwd: directory, env: { ...process.env, FILENS_PREVIEW_BUILD: mode }, stdio: 'inherit'
    });
    child.on('error', reject); child.on('exit', code => code ? reject(new Error(`preview ${mode} build failed`)) : resolve());
  });
  const dist = path.join(directory, 'dist', mode);
  await assertReleaseDirectory(dist);
  const runtime = await measure(dist);
  const archiveAssets = runtime.filter(file => file.file === 'archive/7zz.wasm' || /^assets\/archive-worker-[^/]+\.js$/.test(file.file));
  if (archiveAssets.length !== 2) throw new Error('Archive WASM and worker must remain separate runtime assets in every build.');
  const fabricationAssets = runtime.filter(file => /^assets\/fabrication-worker-[^/]+\.js$/.test(file.file));
  if (fabricationAssets.length !== 1) throw new Error('The fabrication worker must remain an on-demand asset.');
  const includeBim = process.env.FILENS_INCLUDE_BIM === '1';
  const ifcAssets = runtime.filter(file => file.file === 'ifc/web-ifc.wasm' || /^assets\/ifc-worker-[^/]+\.js$/.test(file.file));
  if (includeBim && ifcAssets.length !== 2) throw new Error('The IFC WASM and worker must remain on demand in BIM builds.');
  if (!includeBim && ifcAssets.length !== 0) throw new Error('Default preview excludes optional IFC BIM assets.');
  const cadWorker = runtime.filter(file => /^assets\/cad-worker-[^/]+\.js$/.test(file.file));
  const dgnAssets = runtime.filter(file => file.file === 'cad/converter-dgn.wasm');
  const revitAssets = runtime.filter(file => file.file === 'cad/converter-revit.wasm');
  if (cadWorker.length !== 1 || dgnAssets.length !== 1 || (includeBim ? revitAssets.length !== 1 : revitAssets.length !== 0)) {
    throw new Error('The CAD worker and DGN WASM must remain on demand; Revit WASM is optional (FILENS_INCLUDE_BIM=1).');
  }
  const regexAssets = runtime.filter(file => file.file === 'xlsx/pcre2.wasm');
  if (regexAssets.length !== 1) throw new Error('XLSX regex WASM must remain an on-demand asset.');
  const openJpeg = runtime.filter(file => file.file === 'pdf/openjpeg.wasm');
  const jbig2 = runtime.filter(file => file.file === 'pdf/jbig2.wasm');
  const qcms = runtime.filter(file => file.file === 'pdf/qcms_bg.wasm');
  if ([openJpeg, jbig2, qcms].some(assets => assets.length !== 1)) throw new Error('PDF image WASM must remain on demand.');
  const cmaps = runtime.filter(file => file.file.startsWith('pdf/cmaps/'));
  if (!cmaps.length) throw new Error('PDF character maps must remain available as separate assets.');
  const pdfStandardFonts = runtime.filter(file => file.file.startsWith('pdf/standard_fonts/'));
  if (pdfStandardFonts.length !== 2) throw new Error('PDF standard symbol fonts must remain available as separate assets.');
  const motionPhoto = runtime.filter(file => file.file === 'media/motion-photo.js');
  if (motionPhoto.length !== 1) throw new Error('The Motion Photo runtime must remain an on-demand asset.');
  const archiveMagic = (await readFile(path.join(dist, 'archive/7zz.wasm'))).subarray(0, 96).toString('base64');
  for (const file of runtime) {
    const code = /\.js$/.test(file.file) ? await readFile(path.join(dist, file.file), 'utf8') : '';
    if (/occt/i.test(file.file) || code.includes('occt-import-js')) {
      throw new Error(`Default preview must exclude OCCT: ${mode}/${file.file}`);
    }
    if (code.includes(archiveMagic) || [...code.matchAll(/["']([A-Za-z0-9+/=]{10000,})["']/g)].some(match =>
      Buffer.from(match[1], 'base64').toString().includes(archiveMagic))) {
      throw new Error(`Archive WASM must never be embedded: ${mode}/${file.file}`);
    }
  }
  const mainRuntime = runtime.filter(file => !archiveAssets.includes(file) && !regexAssets.includes(file)
    && !fabricationAssets.includes(file) && !ifcAssets.includes(file) && !dgnAssets.includes(file)
    && !revitAssets.includes(file) && !cadWorker.includes(file) && !motionPhoto.includes(file)
    && !openJpeg.includes(file) && !jbig2.includes(file) && !qcms.includes(file)
    && !cmaps.includes(file) && !pdfStandardFonts.includes(file));
  if (mode === 'all-in-one' && (mainRuntime.length !== 1 || mainRuntime[0].file !== 'filens.js')) {
    throw new Error('All-in-one build contains unexpected external runtime files');
  }
  const sum = group => Object.fromEntries(['raw', 'gzip', 'brotli'].map(key => [key, group.reduce((n, f) => n + f[key], 0)]));
  measurements[mode] = { files: runtime.filter(file => !cmaps.includes(file)), main: sum(mainRuntime), archive: sum(archiveAssets),
    fabrication: sum(fabricationAssets), ifc: sum(ifcAssets), dgn: sum(dgnAssets), revit: sum(revitAssets),
    cadWorker: sum(cadWorker), motionPhoto: sum(motionPhoto), xlsxRegex: sum(regexAssets),
    openJpeg: sum(openJpeg), jbig2: sum(jbig2), qcms: sum(qcms), cmaps: { count: cmaps.length, ...sum(cmaps) },
    standardFonts: sum(pdfStandardFonts), total: sum(runtime) };
  if (mode === 'all-in-one') {
    const packing = JSON.parse(await readFile(path.join(dist, 'asset-packing.json'), 'utf8'));
    measurements[mode].delivery = { raw: measurements[mode].main.raw,
      gzip: packing.delivery.gzip.bytes, brotli: packing.delivery.brotli.bytes,
      gzipEncoder: packing.delivery.gzip.encoder, brotliEncoder: packing.delivery.brotli.encoder,
      gzipFile: 'filens.js.gz', brotliFile: 'filens.js.br', limit: packing.delivery.limit };
  }
  await writeFile(path.join(dist, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>filens preview</title>
<style>html,body,#preview{height:100%;margin:0}body{font-family:system-ui}#picker{position:fixed;z-index:100;top:12px;right:16px;background:white;padding:8px;border:1px solid #ddd;border-radius:6px}#picker input{max-width:220px}</style>
<label id="picker">Open file(s) <input type="file" id="file" multiple><span id="source-error" role="alert" hidden></span></label><div id="preview"></div>
<script type="module">
import { createPreview, isArchiveVolumeName, selectArchiveVolumes, createFileSetResourceResolver } from './filens.js';
let preview;
const open = options => { document.body.dataset.state='loading'; delete document.body.dataset.error; preview?.destroy(); preview = createPreview('#preview', {
  ...options, onRendered: () => { document.body.dataset.state='ready'; },
  onError: error => { document.body.dataset.state='error'; document.body.dataset.error=error.message; }
}); };
document.querySelector('#file').onchange = event => {
  const files=Array.from(event.target.files);
  const drawing=files.some(part=>/\\.shx$/i.test(part.name))?files.find(part=>/\\.(dxf|dwg)$/i.test(part.name)):undefined;
  const file=files.find(part=>isArchiveVolumeName(part.name))??drawing??files[0];
  const error=document.querySelector('#source-error'); error.hidden=true;
  if(!file) return;
  try {
    const set=selectArchiveVolumes(file.name,files);
    open(set ? {src:{source:set.primary,archiveVolumes:set.files.slice(1).map(part=>({name:part.name,source:part}))},name:set.primary.name}
      : {src:file,name:file.name,resourceResolver:files.length>1?createFileSetResourceResolver(files):undefined});
  } catch (cause) { error.textContent=cause.message; error.hidden=false; }
};
// The CLI serves metadata and file bytes from its local, token-scoped HTTP server.
if (new URL(location.href).searchParams.has('cli')) {
  const response = await fetch('./source.json');
  if (!response.ok) throw new Error('Cannot open preview source');
  const source = await response.json(); open({src:source.url,name:source.name});
}
</script></html>\n`);
}
await rm(path.join(root, 'dist/preview'), { recursive: true, force: true });
await mkdir(path.join(root, 'dist/preview'), { recursive: true });
await cp(path.join(directory, 'dist/split'), path.join(root, 'dist/preview'), { recursive: true });
// The split tree supplies optional WASM engines beside the HTML-compatible runtime.
await cp(path.join(directory, 'dist/all-in-one/filens.js'), path.join(root, 'dist/preview/filens-all-in-one.js'));
await cp(path.join(directory, 'dist/all-in-one/asset-packing.json'), path.join(root, 'dist/preview/asset-packing.json'));
await cp(path.join(directory, 'dist/all-in-one/assets'), path.join(root, 'dist/preview/assets'), { recursive: true });
await cp(path.join(directory, 'src/public.d.ts'), path.join(directory, 'dist/index.d.ts'));
await cp(path.join(root, 'LICENSE'), path.join(directory, 'LICENSE'));
await writeFile(path.join(root, 'docs/preview-build-sizes.json'), `${JSON.stringify({ date: new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Shanghai'}).format(new Date()), version, unit:'bytes', scope:'Current source preview runtime build (can differ from the published archive with the same base version), including Vue, CSS, workers and document/image/truck STEP WASM. Archive and IFC worker/WASM, DGN and Revit WASM and their shared CAD worker, fabrication worker, Motion Photo runtime, PDF character maps and standard symbol fonts, PDF image decoder and ICC WASM, and XLSX regex WASM are recorded separately from the main runtime and included in the total. Excludes OCCT, HTML, notices, source maps and source files. MB = 1000000 bytes. Package version and registry verification are recorded separately.', builds:measurements }, null, 2)}\n`);

async function measure(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(path.join(directory, prefix), { withFileTypes: true })) {
    const file = path.join(prefix, entry.name);
    if (entry.isDirectory()) files.push(...await measure(directory, file));
    else if (/\.(js|mjs|wasm|bcmap|pfb)$/.test(file)) {
      const bytes = await readFile(path.join(directory, file));
      files.push({ file: file.replaceAll(path.sep, '/'), raw: bytes.length, gzip: gzipSync(bytes, { level:9 }).length,
        brotli: brotliCompressSync(bytes).length });
    }
  }
  return files;
}
