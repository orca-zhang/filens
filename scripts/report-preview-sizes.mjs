import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = async file => JSON.parse(await readFile(path.join(root, file), 'utf8'));
const build = await read('docs/preview-build-sizes.json');
const { version } = await read('packages/preview/package.json');
if (build.version !== version) throw new Error('Rebuild preview runtimes before reporting sizes');
const mb = bytes => (bytes / 1000000).toFixed(2);
const mib = bytes => (bytes / 1048576).toFixed(2);
const split = build.builds.split, recordedSingle = build.builds['all-in-one'];
const delivered = recordedSingle.delivery ?? recordedSingle.main;
const single = { ...recordedSingle, main: delivered, total: { ...recordedSingle.total,
  gzip: recordedSingle.total.gzip - recordedSingle.main.gzip + delivered.gzip,
  brotli: recordedSingle.total.brotli - recordedSingle.main.brotli + delivered.brotli } };
const table = [
  '| Runtime | Raw MB | gzip MB | Brotli MB |', '| --- | ---: | ---: | ---: |',
  ...[['Split main runtime', split.main], ['All-in-one main JS (precompressed)', single.main],
    ['Optional archive WASM + worker (either build)', split.archive],
    ...(split.fabrication ? [['On-demand fabrication worker (either build)', split.fabrication]] : []),
    ...(split.ifc ? [['On-demand IFC WASM + worker (either build)', split.ifc]] : []),
    ...(split.dgn ? [['On-demand DGN WASM (either build)', split.dgn]] : []),
    ...(split.revit ? [['On-demand Revit WASM (either build)', split.revit]] : []),
    ...(split.motionPhoto ? [['On-demand Motion Photo runtime (either build)', split.motionPhoto]] : []),
    ...(split.cadWorker ? [['On-demand shared CAD worker (either build)', split.cadWorker]] : []),
    ...(split.openJpeg ? [['On-demand PDF OpenJPEG WASM (either build)', split.openJpeg]] : []),
    ...(split.jbig2 ? [['On-demand PDF JBIG2 WASM (either build)', split.jbig2]] : []),
    ...(split.qcms ? [['On-demand PDF ICC WASM (either build)', split.qcms]] : []),
    ...(split.cmaps ? [['On-demand PDF character maps (either build)', split.cmaps]] : []),
    ...(split.standardFonts ? [['On-demand PDF standard symbol fonts (either build)', split.standardFonts]] : []),
    ['On-demand XLSX regex WASM (either build)', split.xlsxRegex],
    ['Split with on-demand assets', split.total], ['All-in-one with on-demand assets', single.total]]
    .map(([label, sizes]) => `| ${label} | ${mb(sizes.raw)} | ${mb(sizes.gzip)} | ${mb(sizes.brotli)} |`)
].join('\n');
const previewPath = path.join(root, 'packages/preview/README.md');
let preview = await readFile(previewPath, 'utf8');
const start = '<!-- preview-runtime-sizes:start -->', end = '<!-- preview-runtime-sizes:end -->';
const a = preview.indexOf(start), b = preview.indexOf(end);
if (a < 0 || b < a) throw new Error('Missing runtime size table markers');
preview = preview.slice(0, a) + `${start}\n${table}\n${end}` + preview.slice(b + end.length);
await writeFile(previewPath, preview);

let report = `# Preview ${version} runtime and package sizes\n\nSource runtimes measured ${build.date}; these include current preview changes and can differ from the published package with the same base version. Runtime rows use **MB = 1,000,000 bytes**. All-in-one rows use the supplied Zopfli gzip and Brotli quality 11 files; other rows use gzip level 9 and Brotli quality 11. Serve the precompressed files with Content-Encoding to obtain these transfer sizes. Main runtimes include Vue, styles, workers and document/image/STEP WASM. Archive and IFC worker/WASM, DGN and Revit WASM and their shared CAD worker, fabrication worker, Motion Photo runtime, PDF character maps and standard symbol fonts, PDF image decoder and ICC WASM, and XLSX regex WASM load on demand. Runtime rows exclude HTML, types, README and notices.\n\n${table}\n\n[Exact runtime bytes](preview-build-sizes.json).\n`;
const packed = await read('docs/preview-package-sizes.json');
if (packed.version === version) {
  report += `\n## Measured npm pack artifact\n\n| Package | Compressed download | Installed file bytes |\n| --- | ---: | ---: |\n| filens-preview ${version} | ${mib(packed.bytes)} MiB | ${mib(packed.unpackedBytes)} MiB |\n\nThis local npm pack receipt does not establish registry publication. The npm package includes **both** complete runtime directories, on-demand assets, types, documentation and license notices. MiB = 1,048,576 bytes; excludes the npm cache and filesystem allocation overhead. [Exact package bytes and SHA-256](preview-package-sizes.json).\n`;
}
try {
  const splitPackage = await read('docs/preview-split-package-sizes.json');
  if (splitPackage.version === version) {
    report += `\n## Split-only npm pack artifact\n\n| Package | Compressed download | Installed file bytes |\n| --- | ---: | ---: |\n| filens-preview-split ${version} | ${mib(splitPackage.bytes)} MiB | ${mib(splitPackage.unpackedBytes)} MiB |\n\nThis package omits the all-in-one build. It is a local npm pack receipt; registry publication is recorded separately. [Exact package bytes and SHA-256](preview-split-package-sizes.json).\n`;
  }
} catch (error) { if (error.code !== 'ENOENT') throw error; }
try {
  const sdk = await read('docs/mobile-sdk-sizes.json');
  if (sdk.previewVersion === version) {
    report += `\n## Published mobile source SDKs ${sdk.version}\n\nThese release snapshots are measured separately from the current source build above. Each SDK includes the complete offline split runtime ${version}; these are source SDK ZIPs rather than precompiled AAR/XCFramework files.\n\n| SDK | ZIP download | Extracted file bytes |\n| --- | ---: | ---: |\n${sdk.packages.map(item => `| ${item.platform === 'ios' ? 'iOS / Swift Package' : 'Android / Java Library'} | ${mib(item.bytes)} MiB | ${mib(item.unpackedBytes)} MiB |`).join('\n')}\n\nExcludes build tools, build caches and filesystem allocation overhead. [Exact SDK bytes and SHA-256](mobile-sdk-sizes.json).\n`;
  }
} catch (error) { if (error.code !== 'ENOENT') throw error; }
report += '\nCLI measurements are recorded separately in [the npm artifact report](agent-cli-npm-release.json).\n\nRefresh source runtime measurements: `npm run build:preview && npm run report:preview-sizes`. Package and SDK rows use the existing release receipts; measure new release archives separately when preparing a new version.\n';
await writeFile(path.join(root, 'docs/preview-sizes.md'), report);
console.log(`Updated preview ${version} runtime table and docs/preview-sizes.md`);
