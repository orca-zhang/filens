# Conversion manifest

This directory retains the public conversion manifest shared by the Rust WASM core and TypeScript clients.

All parsing, conversion, and OpenXML generation live in `../converter-core-rust`.

- `manifest/conversions.json`: shared source-to-target policy

EPS/PS and legacy PostScript AI use the on-demand `converter-postscript.wasm`
module, built from the same Rust core and WASI protocol. It emits vector PDF,
preserves EPS bounding boxes and PS pages, and excludes resident font outlines.
The production build enforces a 1 MB compressed download cap for both gzip and
Brotli. See [design preview details](../../docs/design-preview.md) and
[dependency notices](THIRD-PARTY-NOTICES.txt). Distribute the notices with the WASM.

Build and test the production WASI core from the repository root:

```sh
npm run build:wasm
npm run test:wasm
npm run test:wasm-smoke
```

TIFF (`tif`, `tiff`), TGA, PGM/PBM/PNM, DDS, Radiance HDR, DIB, CUR, PCX,
OpenEXR, JPEG XL, QOI and Farbfeld (`ff`) convert to PNG in
`converter-raster.wasm`; DWG is read directly into a drawing model by
`converter-cad.wasm`, without a DXF preview round trip. Explicit DWG-to-DXF export
is retained. CAD supports R14 through AC1032 (2018-format files, including files
saved in that format by newer CAD applications).
The module uses the `graphics-preview` feature and is loaded only when needed.
Browser hosts configure `createWasmConverterClient({ wasm, graphicsWasm: rasterWasm, cadWasm })`.
`converter-graphics.wasm` remains a compatible combined CAD/raster engine for
existing hosts configured with `graphicsWasm`.
The optional `converter-dgn.wasm` uses the `dgn-preview` feature to emit a
versioned `cad-json` model for DGN V7 and V8. Browser hosts enable the separate
worker with `createWasmConverterClient({ wasm, dgnWasm })`. [DGN coverage and limits](../../packages/cad/README.md#dgn-drawings)

The optional `converter-revit.wasm` uses the `revit-preview` feature to
recover 3D geometry from Revit 2023–2025 projects for the shared GLB viewer.
Browser hosts configure `createWasmConverterClient({ wasm, revitWasm })`.
[Revit fixtures and reference geometry](../../examples/converter/fixtures/graphics/revit.md)

The small `motion-photo.wasm` browser module reads JPEG XMP and Samsung SEF
metadata to locate embedded MP4 bytes. The desktop and mobile build scripts
build the same Rust module, and browser distributions include it in the
on-demand `media/motion-photo.js` asset.
[Motion Photo fixtures and limits](../../docs/browser-media-engine.md#jpeg-motion-photos)

The combined `converter-core-full.wasm` includes it. TIFF shows only the first
image, DDS only the first surface, JPEG XL only the first frame, and CUR only
the largest image without its hotspot. OpenEXR uses the default image and color
channels. HDR/EXR linear samples are converted to sRGB; raster output is 8-bit RGBA
and does not preserve full HDR range or print profiles. Input is
limited to 64 MiB, raster dimensions to 32768 per side / 32 megapixels, and
decoded raster or DWG section data to 256 MiB. No server-side format parser is used.
