# Changelog

## 0.1.5 — 2026-12-14

- Updated bundled FiLens runtime to **preview 0.3.11** (`v0.6.9`).
- **PDF HTTP Range Fix**: Prefer `ETag` (RFC 9110, weak-ETag normalized) over `Last-Modified` for HTTP `206` byte-range revision validation, preventing false revision mismatches on edge CDNs.
- **Smoother PPTX Scrolling**: Removed `scroll-snap-type` / `scroll-snap-align` pull-back on slide viewports and thumbnail sidebars for smooth native wheel/trackpad scrolling.

## 0.1.4 — 2026-12-11

- Updated bundled FiLens runtime to **preview 0.3.10** (`v0.6.9`, **472** preview formats).
- **LaTeX & Mathematica / Mathics Visual Preview**: Added lazy-loaded `pdflatex`-aligned LaTeX (`.tex`/`.latex`/`.ltx`) typesetting with MathML, `xcolor`/`\rule` bar charts, `tikzpicture` SVG, `\begin{picture}` SVG, two-pass forward `\cite`/`\ref`, and same-origin `\input`/`\include` macro expansion; added `.nb` Notebook MathML + 2D/3D SVG renderer and sandboxed `.wl`/`.wls` SVG simulation plotter (`Plot`/`ParametricPlot`/`PolarPlot`/`Plot3D`/`ListPlot`/`BarChart`/`Export`), plus embedded TeX math in DOCX/PPTX.
- **Auto-Hiding Floating Zoom Pill**: Clean canvas with zero top toolbar, DSH-style bottom floating zoom pill (`− | 100% ▾ | + | Source/Rendered`) with 2.6s inactivity auto-hide and 28-locale i18n.
- **Cold-Start & Viewer Fixes**: Lazy-loaded PPTX `preset-geometry` (`dom` -135.5 kB), animations, comments, transitions, and `chart-ex-render`; packed 28 locales; fixed DOCX page number auto-increment and archive home label.

## 0.1.3 — 2026-12-11

- Updated bundled FiLens runtime to **preview 0.3.9** (`v0.6.9`).
- **Native WPS / DPS Decryption**: Pure-Rust WASM decryption for legacy binary `.wps` (RC4 v1.1) and `.dps` files, alongside OOXML/legacy Office password support.
- **CAD & BIM Upgrades**: Batched SVG stroke rendering for large CAD drawings (50×–500× fewer DOM nodes for lines, polylines, arcs, circles, ellipses, and splines), DGN multi-model & extended color tables, DWG paper-space layouts/xrefs, and Revit linked-project GLB merging.
- **Office & iWork Fidelity**: Added Office 2016+ `chartEx` (waterfall, funnel, box-and-whisker, treemap, sunburst), classic 2D/3D surface charts, SmartArt fallback synthesis, Numbers RPN formula evaluation (77 functions), and native iWork `TSCH` chart rendering.
- **Performance & Security**: Faster PDF resize relayout (4×) and wide XLSX first-screen rendering (9×); hardened decrypted-buffer zeroing across PDF and search paths; fixed WebKit multi-column alignment, DOCX non-breaking hyphens, and CAD `windows-1252` C1 euro-byte decoding.

## 0.1.2

- Initial public release of FiLens for VS Code with bundled local WASM preview runtime.
