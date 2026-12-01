# @filens/cad

Browser-native CAD preview driver for the filens multi-format preview runtime.

## Current Scope

The package currently parses supported DXF drawings directly in the browser and renders them as SVG. It covers common geometry, text, blocks, dimensions, fills, raster references, drawing bounds, layers, colors, line types, and line weights, with explicit warnings for unsupported or unresolved content.

This direct path does not require a desktop CAD application, native conversion process, or remote conversion server. The optional `converter-cad.wasm` reader decodes DWG directly into a drawing model consumed by the same SVG renderer, without generating or reparsing DXF. Configure `createWasmConverterClient({ wasm, cadWasm })`; the demo and bundled browser preview include it automatically. `graphicsWasm` remains a compatible combined-engine fallback. DWG provides a partial 2D preview; complex entities, proxy objects, xrefs and SHX fonts may be simplified or omitted.

The reader supports R14 through AC1032 (the 2018 DWG file format, also used by newer CAD applications). Tests cover 13 drawings across AC1014, AC1015, AC1018, AC1021, AC1024, AC1027 and AC1032. File-format versions describe the saved file, rather than the application's release year. R12 is unsupported and R13 is unverified on this reader. Repeated block definitions are cached; model/paper-space content, placed attributes, dimension blocks, layers, colors and common geometry are retained. Visible constant attributes are rendered; invisible metadata and variable attribute templates are omitted. RAY/XLINE geometry is recovered from the native reader's properties. Multi-leaders, CAD tables, ACIS solids and some proxy objects remain partial or unavailable, with diagnostics. See the [DWG audit](../../docs/dwg-preview-optimization.md).

See the root [support matrix](../../docs/support-matrix.md) for detailed coverage and limits.

Supply local `.shx` sidecars alongside a DXF or DWG using `resourceResolver`.
Supported horizontal glyphs from standard, Unicode, and Big Font files render as
SVG strokes. Explicit browser font aliases take precedence, and unavailable
glyphs retain readable browser text with diagnostics. [CAD font setup](../../docs/fonts.md#cad-shx-sidecars)

## DGN drawings

`.dgn` opens V7 and V8 drawings through the optional `converter-dgn.wasm`
worker. The shared SVG viewer displays supported geometry, text, cells and
levels in drawing units. Its layer menu controls level visibility. Palette
colors and matching outline/fill colors are preserved, with white foreground
mapped to a contrasting stroke on the preview background.

The preview shows the primary nonempty design model in 2D. Additional models,
some fills and extended V8 colors, source fonts and external references have
limited coverage. The parser is capped at 64 MiB of input, 128 MiB of decoded
data and 24 MiB of model output. Replacing the source cancels its conversion
worker. The compact mobile SDK excludes this engine.
[Browser regression](../../scripts/test-fabrication-preview.mjs) · [GDAL reference samples](test/fixtures/dgn/README.md)

## Gerber and Excellon fabrication drawings

Open an individual Gerber layer (`.gbr`, `.ger`, `.gtl`, `.gbl`, `.gts`,
`.gbs`, `.gto`, `.gbo`, `.gtp`, `.gbp`, `.gko`, `.gm1`) or Excellon drill file
(`.drl`, `.xln`) in the Vue or standalone preview. The same driver exposes
zoom, pan, fit and fullscreen. Files are drawn independently.

The driver starts the Tracespace 4.2.8 browser parser in a worker for each
fabrication drawing. Parser warnings appear in preview state. Input is capped
at 8 MiB, SVG text at 16 MiB and worker execution at 15 seconds. Closing or
replacing a preview cancels the worker. Deploy the generated
`assets/fabrication-worker-*.js` with the preview bundle. The CLI embeds this
worker when it exports offline HTML. [Third-party notices](vendor/gerber-to-svg/THIRD-PARTY-NOTICES.txt)

Verified coverage includes transparent Gerber clear polarity, Excellon tool
diameters and coordinates, and real ClockBlock copper and drill exports.
Other Gerber and Excellon variants can produce parser warnings or errors.
[Browser regression](../../scripts/test-fabrication-preview.mjs) · [Real fixtures](test/fixtures/fabrication/README.md)

## KiCad PCB boards

Open `.kicad_pcb` directly in the Vue or standalone preview or in CLI-generated
offline HTML. The CAD layer menu toggles populated layers independently,
including front, back and inner copper, silkscreen, board outline, mask and
paste openings, and a drill overlay. The same local worker reads the board and
keeps the layers aligned in board coordinates.

The renderer handles straight and curved tracks, legacy and current outline
arcs, footprint placement, common pad shapes, round and slotted drills, blind
via layer spans, and saved zone fills. Silkscreen falls back to browser
monospace text when no glyph outlines are saved. Advanced padstacks, pad
shapes and layer-specific clearances can be approximated. Unfilled zones,
dimensions, images and unsupported drawing objects can be omitted with
diagnostics. The worker uses the size and time limits above.

The Fomu four-layer board outline was compared with the Gerber profile from
the same hardware release. [Browser regression](../../scripts/test-fabrication-preview.mjs)
· [Fixture provenance](test/fixtures/fabrication/README.md)

## CAD Conversion Lineage

The CAD conversion work and SVG-first preview direction are derived from [`orcastor/cad2x-converter`](https://github.com/orcastor/cad2x-converter), an LGPL-2.1-licensed, compact DXF/DWG converter derived from LibreCAD. cad2x supports DXF/DWG input and DXF/PDF/PNG/SVG output, including practical handling for fonts, code pages, paper sizing, fitting, and scale.

filens builds on that experience with a separate pure-browser DXF parser and SVG renderer for supported drawings. The current DWG preview uses the MIT-licensed cadkit reader in the shared frontend WASM core. Explicit DWG-to-DXF export remains available through the same core; previews use the direct drawing model. A host can still add a cad2x-style route for print-oriented PDF output, PNG thumbnails or broader CAD compatibility.

## Architecture Boundary

- CAD parsing and rendering stay in the front-end package or front-end WASM modules.
- Backend wrappers may host the same conversion core, but must not introduce a separate format-specific conversion implementation.
- Unsupported content produces warnings or an explicit host fallback instead of silently pretending to render correctly.
