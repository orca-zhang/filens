# v0.6.9 — Roadmap 100%, Faster CLI & CAD, Linked Revit, Native WPS/DPS Decryption, and Physical iOS/Android Verification

CLI **0.5.9** · preview **0.3.9** · iOS/Android source SDKs **0.1.10** · DSH plugin and File workspace **0.1.13** · `@filens/core` **0.1.6**.

Release date: **2026-12-11** (compared with **v0.6.8**, 2026-11-24).

This release completes **100% of `docs/roadmap.md`** (0 unchecked items remaining across all 1,535 lines), delivers **27%–36% faster Agent CLI extraction/PDFium layout**, **50×–500× fewer SVG DOM nodes on large CAD drawings**, **Revit linked-project GLB merging**, **native binary `.wps`/`.dps` decryption in Rust WASM**, **physical iOS (iPhone 11 Pro Max, iOS 15.5) and Android (Google Pixel 7 Pro, Android 16) verification**, and keeps all package size budgets comfortably below limits.

本次发布完成 **`docs/roadmap.md` 100% 全部目标（0 项剩余）**，带来 **Agent CLI 提取/PDFium 布局 27%–36% 提速**、**CAD 大图 SVG 节点最高 500× 缩减**、**Revit 联动项目 GLB 合并**、**纯 Rust WASM 原生 `.wps`/`.dps` 二进制解密**、以及 **iPhone 11 Pro Max（iOS 15.5）+ Google Pixel 7 Pro（Android 16）双端实体真机验证**，全部产物均通过体积与隐私门禁检查。

## Package Size & Budget Verification

| Artifact / Budget | Measured Size | Limit | Status |
| --- | ---: | ---: | --- |
| `filens-preview` `all-in-one` `filens.js.gz` (0.3.9) | **3,059,262 B** (2.92 MiB) | `< 4,000,000 B` | **PASS** (-941 KB headroom) |
| `filens-preview` `all-in-one` `filens.js.br` (0.3.9) | **2,860,760 B** (2.73 MiB) | `< 4,000,000 B` | **PASS** (-1.14 MB headroom) |
| `filens-preview@0.3.9` npm tarball (split + all-in-one) | **12.52 MiB** (13,131,928 B) | privacy checked | **PASS** (-35.8% vs pre-trim) |
| `filens-preview-split@0.3.9` npm tarball (split only) | **7.71 MiB** (8,087,973 B) | privacy checked | **PASS** (-31.4% vs pre-trim) |
| `dsh-filens@0.1.13` plugin tarball (469 extensions) | **7.82 MiB** (8,199,987 B) | privacy checked | **PASS** (-31.1% vs pre-trim) |
| `filens-vscode@0.1.3` Marketplace VSIX | **7.92 MiB** (8,303,783 B) | — | **PASS** (-30.9% vs pre-trim) |
| `filens-cli` 0.5.9 Windows x64 Lite ZIP estimate | **7.06 MiB** (7,398,576 B) | `< 10,000,000 B` | **PASS** (-2.60 MB headroom) |
| `converter-dgn.wasm` (standalone + `wasm-opt -Oz`) | **521,612 B** (down from 675,962 B) | — | **-22.8% (-154.4 KB)** |
| `converter-cad.wasm` (standalone + `wasm-opt -Oz`) | **781,633 B** (down from 948,736 B) | — | **-17.6% (-167.1 KB)** |
| `converter-revit.wasm` (optional BIM + `wasm-opt -Oz`) | **6,446,267 B** (down from 7,258,829 B) | opt-in (`FILENS_INCLUDE_BIM=1`) | **-11.2% (-812.6 KB)** |

> Note: Heavy BIM engines (`cad/converter-revit.wasm` and `ifc/web-ifc.wasm` + `ifc-worker`) are now excluded from default preview/DSH/VS Code packages (opt in with `FILENS_INCLUDE_BIM=1` at build time or pass `revitWasm` / `ifcAssets` at runtime, matching `occt-import-js`), all 9 Rust WASM modules are post-processed with native `wasm-opt -Oz --strip-debug --strip-producers`, and `filens-preview` explicitly excludes `dist/mobile`. Mobile source SDK 0.1.10 PAQ8L `< 3 MiB` ZIP archives require Rust 1.93.0 `rust-src` (`-Z build-std` + `wasm-opt -Oz`) and are packaged on macOS/CI runners via `npm run build:wasm:mobile && npm run package:sdk:mobile`.

## Key Performance Improvements

### Agent CLI 0.5.9 (`wasmi opt-level=3` + PDFium `LazyTranslation` + cached `Linker`s)
Measured on Windows x64 (`filens.exe` 4.69 MiB, median of 3 runs):

| Workload | Before (`v0.6.8`) | After (`0.5.9`) | Speedup |
| --- | ---: | ---: | ---: |
| `a.numbers` (222 KB text / 6,285 blocks) | 2,123.7 ms | **1,532.4 ms** | **-27.8% (1.39×)** |
| `filens-introduction.zh-CN.pptx` (3.1 MB) | 3,759.5 ms | **2,749.4 ms** | **-26.9% (1.37×)** |
| `legacy-project-workflow.doc` (binary Word) | 567.8 ms | **410.7 ms** | **-27.7% (1.38×)** |
| `filens-cosmic-atlas.pdf` (3-page PDFium layout) | 690.7 ms | **443.5 ms** | **-35.8% (1.56×)** |

### Browser Preview & WASM Core (`0.3.9` / 494 recorded benchmarks since `v0.6.8`)
- **CAD SVG stroke path batching**: Large drawings (`≥ 256` entities) merge same-style `line`, unfilled `polyline`, `arc`, `circle`, `ellipse`, and `spline` entities into batched `<path data-cad-batched="true">` elements while preserving exact z-order and instant layer toggling (**2,000 lines → 4 `<path>` nodes / 500× reduction**; **400 circles → 1 `<path>` node**).
- **Standalone WASM decoupling**: All 6 on-demand modules (`converter-revit`, `converter-dgn`, `converter-postscript`, `converter-cad`, `converter-raster`, `converter-graphics`) decoupled from monolithic `main.rs` via `standalone_contract.rs` with `--remap-path-prefix` privacy compliance.
- **Standalone HTML large PDF (60.7 MB / 3,600 pages)**: source decode **1,646.2 → 17.7 ms (93×)**, navigation to first page **2,060 → 412.7 ms (5.0×)**.
- **PDF 240-page resize relayout**: median resize **66.9 → 16.85 ms (4.0×)** with `0 px` scroll drift.
- **XLSX range-backed wide table first screen**: first visible cell **747.6 → 83.4 ms (9.0×)**; 1,048,576-row redundant height compression and streaming style parsing.
- **HEIF WASM pruning**: exported symbols **503 → 45**, raw WASM **1.46 → 1.23 MB (-15.4%)**.

## New Features & Bug Fixes

- **Revit Linked Projects & CAD/BIM Expansion**: `converter-revit.wasm` extracts `TransmissionData` external `.rvt` references and merges explicit/sibling linked `.rvt` projects into a single GLB under `RevitLink:<name>` transform nodes; DGN adds multi-model selection, extended color tables, and xref diagnostics; DWG adds paper-space layouts/viewports/xrefs; STEP adds trimmed-surface & topology checks.
- **Native Binary `.wps` / `.dps` Decryption & Zeroing Hardening**: Pure-Rust MS-OFFCRYPTO §2.3.6 RC4 v1.1 (`.wps`) decryption and `.dps` `Current User.headerToken` normalization in the shared WASM core, verified against real WPS Office encrypted `.wps`/`.et`/`.dps` fixtures. Hardened sensitive decrypted-buffer zeroing (`fill(0)` / `zeroize`) across PDF preview cache, search vectors, and Agent CLI PDFium bitmaps; added legacy iWork '09 and RAR5/7z header encryption detection.
- **Office / iWork / Media Fidelity**:
  - PPTX: Office 2016+ `chartEx` (waterfall, funnel, box-and-whisker, treemap, sunburst), classic 2D/3D surface charts, `dgm:dataModel` SmartArt synthesis, timed media/bookmark triggers, manual/vertical chart title reflow, and WebKit multi-column top-alignment fix (`1.629 pt → 0 pt`, 38/38 line-break parity across Chromium/Edge/Firefox/WebKit).
  - DOCX: `noBreakHyphen`/`softHyphen` normalized to `U+2011`/`U+00AD`; long-body (1.08M chars / 2,858 pages) incremental pagination verified across browsers.
  - XLSX: `fast-xml-parser` v4/v5 compatibility fix for Persian/Umm al-Qura/Reiwa (`formatCode16`) calendars and conditional formatting; LibreOffice/Excel dashed/dotted border alignment; embedded ODTTF font extraction.
  - iWork: Numbers `TSCE.FormulaArchive` RPN evaluator (77 functions), native `TSCH` chart SVG rendering, embedded font extraction (`fsType` enforcement), and real macOS Pages/Keynote regressions.
  - CAD & Media: WHATWG `windows-1252` C1 euro-byte fix + 17 OEM code pages & vertical SHX verified against `ezdxf 1.4.5`; HLS (`.m3u8`) and DASH (`.mpd`) manifest parsers; fisheye/equirectangular panorama calibration models.
- **Mobile Viewport & Touch Scroll Fix**: Locked mobile viewport width (`noRootHorizontalOverflow: true`), switched `touchstart` to `passive: true` with 6px tap threshold and link/button passthrough.
- **Agent CLI Native Windows OCR & Evidence Suite**: Built Windows x64 RapidOCR NCNN runtime and added 16 real multi-format document fixtures + 5 real OCR fixtures with byte-exact UTF-8 evidence verification (`docs/agent-cli-real-evidence.json`).

## Physical Device & Cross-Browser Validation

- **Physical iOS Device**: Apple **iPhone 11 Pro Max** (`iPhone12,5`, **iOS 15.5**, `arm64e`, Mobile Safari 15.5, `dpr=3`, `414×719`) — PPTX, CAD, Keynote (Web Worker), Pages (Web Worker), and `noRootHorizontalOverflow: true` passed with 0 errors.
- **Physical Android Device**: Google **Pixel 7 Pro** (**Android 16 / SDK 36**, `arm64-v8a`, Chrome 158 Mobile, `dpr=2.975`, `484×920`) — PPTX, CAD, Keynote, Pages, and `noRootHorizontalOverflow: true` passed with 0 errors. [Device matrix](mobile-device-matrix.json).
- **Desktop 4-Browser Matrix**: Chromium, Edge, Firefox, and WebKit verified across PPTX, DOCX, iWork, CAD, XLSX, and legacy Office visual/layout harnesses.
- **Agent CLI**: 64/64 Rust unit tests, 28/28 workspace zeroing/OCR checks, 21/21 document inspection groups, 19/19 layout checks, 13/13 mixed-format OCR search checks, and 22/22 real-file extraction & OCR evidence checks passed on Windows x64.

## Install

```sh
npm install -g filens-cli@0.5.9
# Or Lite: npm install -g filens-cli-lite@0.5.9

dsh plugin --profile desktop add dsh-filens@0.1.13

npm install filens-preview@0.3.9
# Split runtime only: npm install filens-preview-split@0.3.9
```

For mainland China, add `--registry=https://registry.npmmirror.com` once published. See the [English README](../README.md), [中文 README](../README.zh-CN.md), [preview integration](../packages/preview/README.md) and [DSH setup](../integrations/deepseek-harness/README.md).

## Use FiLens on ZimaOS

<p align="center"><a href="https://www.zimaspace.com/en/zimaos?utm_source=github&amp;utm_medium=referral&amp;utm_campaign=filens_zimaos&amp;utm_content=release_banner_en"><img src="https://raw.githubusercontent.com/orca-zhang/filens/v0.6.9/docs/assets/readme/zimaos-banner.en.png" alt="ZimaOS: a personal cloud with FiLens integration" width="640" /></a></p>

```sh
sudo zpkg update
sudo zpkg install filens
# Upgrade an existing installation:
sudo zpkg upgrade filens
```
