# Preview 0.3.8 runtime and package sizes

Source runtimes measured 2026-12-08; these include current preview changes and can differ from the published package with the same base version. Runtime rows use **MB = 1,000,000 bytes**. All-in-one rows use the supplied Zopfli gzip and Brotli quality 11 files; other rows use gzip level 9 and Brotli quality 11. Serve the precompressed files with Content-Encoding to obtain these transfer sizes. Main runtimes include Vue, styles, workers and document/image/STEP WASM. Archive and IFC worker/WASM, DGN and Revit WASM and their shared CAD worker, fabrication worker, Motion Photo runtime, PDF character maps and standard symbol fonts, PDF image decoder and ICC WASM, and XLSX regex WASM load on demand. Runtime rows exclude HTML, types, README and notices.

| Runtime | Raw MB | gzip MB | Brotli MB |
| --- | ---: | ---: | ---: |
| Split main runtime | 17.32 | 5.98 | 4.72 |
| All-in-one main JS (precompressed) | 7.79 | 4.00 | 3.81 |
| Optional archive WASM + worker (either build) | 1.17 | 0.46 | 0.36 |
| On-demand fabrication worker (either build) | 0.19 | 0.04 | 0.04 |
| On-demand IFC WASM + worker (either build) | 5.44 | 1.07 | 0.71 |
| On-demand DGN WASM (either build) | 0.68 | 0.36 | 0.30 |
| On-demand Revit WASM (either build) | 6.47 | 2.44 | 1.56 |
| On-demand Motion Photo runtime (either build) | 0.06 | 0.03 | 0.02 |
| On-demand shared CAD worker (either build) | 0.02 | 0.01 | 0.01 |
| On-demand PDF OpenJPEG WASM (either build) | 0.25 | 0.08 | 0.07 |
| On-demand PDF JBIG2 WASM (either build) | 0.11 | 0.04 | 0.03 |
| On-demand PDF ICC WASM (either build) | 0.09 | 0.03 | 0.03 |
| On-demand PDF character maps (either build) | 1.17 | 0.98 | 0.85 |
| On-demand PDF standard symbol fonts (either build) | 0.05 | 0.04 | 0.04 |
| On-demand XLSX regex WASM (either build) | 0.28 | 0.08 | 0.07 |
| Split with on-demand assets | 33.29 | 11.63 | 8.79 |
| All-in-one with on-demand assets | 23.75 | 9.65 | 7.88 |

[Exact runtime bytes](preview-build-sizes.json).

## Measured npm pack artifact

| Package | Compressed download | Installed file bytes |
| --- | ---: | ---: |
| filens-preview 0.3.8 | 9.76 MiB | 25.50 MiB |

This local npm pack receipt does not establish registry publication. The npm package includes **both** complete runtime directories, on-demand assets, types, documentation and license notices. MiB = 1,048,576 bytes; excludes the npm cache and filesystem allocation overhead. [Exact package bytes and SHA-256](preview-package-sizes.json).

## Split-only npm pack artifact

| Package | Compressed download | Installed file bytes |
| --- | ---: | ---: |
| filens-preview-split 0.3.8 | 5.64 MiB | 17.03 MiB |

This package omits the all-in-one build. It is a local npm pack receipt; registry publication is recorded separately. [Exact package bytes and SHA-256](preview-split-package-sizes.json).

## Published mobile source SDKs 0.1.9

These release snapshots are measured separately from the current source build above. Each SDK includes the complete offline split runtime 0.3.8; these are source SDK ZIPs rather than precompiled AAR/XCFramework files.

| SDK | ZIP download | Extracted file bytes |
| --- | ---: | ---: |
| iOS / Swift Package | 2.97 MiB | 3.08 MiB |
| Android / Java Library | 2.97 MiB | 3.08 MiB |

Excludes build tools, build caches and filesystem allocation overhead. [Exact SDK bytes and SHA-256](mobile-sdk-sizes.json).

CLI measurements are recorded separately in [the npm artifact report](agent-cli-npm-release.json).

Refresh source runtime measurements: `npm run build:preview && npm run report:preview-sizes`. Package and SDK rows use the existing release receipts; measure new release archives separately when preparing a new version.
