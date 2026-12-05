# Agent CLI: local reading and cited document content

## Describe tasks through capabilities

Tell your agent what you want to accomplish, for example, “Find the payment terms in these documents and cite the sources.” FiLens supplies reading, search, OCR, conversion and preview capabilities; your agent selects and combines them for the task.

## Document inspection updates (0.5.4)

Directional queries: `docx>?` lists DOCX targets, `?>pdf` lists PDF sources, and `docx>pdf` checks that exact pair. Use `capacity 'docx>?'` in the CLI or `{"query":"docx>?"}` in DSH; `--query` and stdin JSON also accept it. `?` means any format. Defaults return only declared cross-format pairs; same-format pairs such as `docx>docx` are omitted from lists and counts. Empty means no matching cross-format conversion, with no inferred intermediate routes. Quote the expression in a shell to prevent redirection and glob expansion.

These APIs require CLI 0.5.4 and its matching WASM; CLI 0.5.2 does not accept the new JSON fields. DSH plugin 0.1.1 requires CLI 0.5.4. Public JSON requests and responses use `op`, and capacity filters use `forOp`; legacy `operation` and `forOperation` fields are rejected.

```sh
filens read deck.pptx --slides 1-3 --ocr never --json
filens read deck.pptx --slides 2 --images --max-images 4 --ocr never --json
filens read report.pdf --pages 2,4 --json
filens capacity --op read
filens capacity --query ocr --section formats
filens capacity --from pptx --to pdf
filens capacity 'docx>?'
filens capacity '?>pdf'
filens capacity --section conversionPairs --format tsv
filens inspect unknown-file --json
filens capacity --json
filens capacity --from pptx --section operations,conversionPairs --json
filens capacity --fields formats --json
filens capacity --full --json
```

Capability conditions `--from` / `--to`, `--op` (operation name or alias), and `--query` combine. Keywords match metadata by case-insensitive substring; all whitespace-separated terms must match. An exact format plus operation, such as `pptx read`, resolves to `--from pptx --op read`; remaining words are AND terms. JSON uses `sourceFormat`, `targetFormat`, `forOp`, `query`. `--op` filters operation descriptions only; per-format support comes from `formats` and actual `conversionPairs`. No matches return empty collections; indirect routes are not inferred.

Plain `capacity` defaults to short signatures and format/conversion counts. Requested conversion lists use a single `csv>xlsx;ppt>pptx` string. `--format tsv/csv` emits real `section,key,value` rows with positive capability flags. `--json` retains structured data; `--section` selects parts; `--full` retains detailed metadata/diagnostics. DSH also defaults to a compact model view; use `detail: "full"` for complete JSON.

JSON fields are `ocr: "auto" | "never" | "always"`, `ocrMinConfidence`, `slides`, `pages`, `media`, `images`, `maxImages`, `imageNames`, `sourceFormat` / `targetFormat`, `section` / `fields`, and `full`. Slide selection currently supports OpenXML presentations; page selection supports PDF. Ranges are one-based (`1-3,5`), deduplicated in document order; invalid/out-of-range requests exit 2. Physical page numbers are not inferred for flow documents.

`auto` OCRs embedded images and PDF pages needing recognition; `never` skips OCR (also `--no-ocr`); `always` forces OCR for selected PDF pages. The default detector threshold is `0.8`. Low/unscored lines are omitted with warnings, `ocr_low_confidence` and exit 3. Set `ocrMinConfidence: 0` to retain unscored results. **Detector confidence is not recognition accuracy**; even high scores may be wrong. Retained OCR also carries a reliability warning. Intentional `never` completes the native-text scope successfully (exit 0 unless another error/limit occurs), with `content.textScope: "native-text"`; it does not claim that image text was read. OCR-enabled scope is `"native-and-ocr"`. `content.ocr.results[]` records skipped/complete/partial/failed recognition with available page, slide, shape and media origins, accepted/dropped line counts and reasons. Actual OCR failures and low-confidence omissions still return partial results.

Evidence blocks split at available page/slide/shape/source boundaries. OCR blocks contain `source: "ocr"`, nullable `confidence`, `confidenceKind: "detection"` and available `page`, `slide`, `shape`, `sourcePart`, `media`; native blocks use `source: "text"`, `confidence: null`. PPTX native blocks also expose `shapeName`, `placeholder` (`none` when absent) and `maxExplicitFontSizePt`, the maximum explicitly declared within the shape; inherited styles and semantic titles are not inferred. `content.pages` retains selected/empty pages and text ranges. Excerpts use `sourceStartByte` / `sourceEndByte` for page ranges in the full extracted text, while evidence blocks address excerpt text. Long spans can still split into bounded blocks within one origin.

Office OpenXML reads include `content.media[]` and `mediaScope: "whole-package"`: name, format, pixel dimensions, DPI, ICC presence, bytes, SHA-256, `referenced`, `usedBy` (part, slide, shape, relationship). **The inventory covers the entire package, including unselected slides and unused media.** Missing/unsupported dimensions or density are `null`; no 72/96 ppi is assumed. DPI/ICC inspection currently covers PNG/JPEG; ICC status for other formats is `null`. Disable inventory using `media: false` or `--no-media`. This does not render Office page layout.

`read --images` (JSON `images: true`) also returns selected embedded raster images in `content.images[]`, with `imagesInfo` counts and scope. This is opt-in and currently supports OpenXML Office documents. Default selection is referenced media on the selected slides, ordered by slide; `--image NAME` (repeatable, JSON `imageNames`) explicitly selects inventory names, including unused media. `--max-images` defaults to 4, maximum 16. Images are fully decoded and, when needed, oriented/resized to 1600 pixels and encoded as JPEG/PNG; total returned bytes are capped at 8 MiB. Remaining/failed images produce explicit partial results. CLI JSON transports base64 over stdout; DSH converts it into real image attachments and removes base64 from model text/history. No Office page rendering, layout crop or overlaid slide text is implied. Inventory entries distinguish header inspection from successful decoding, failed inspection and unsupported formats; malformed unused media warns without failing native text extraction.

`excerpt` and `summarize` use the same original-passage selector and retain their respective operation names. Without a query, text fitting `summaryChars` returns whole regardless of ratio. Long text selects complete sentences/paragraphs; a budget too small for any segment returns empty text with a warning. Increase the budget or use `read`. Unsupported conversions include actual `supportedTargets` and a reason, without unverified indirect routes.

English · [简体中文](agent-cli.zh-CN.md)

filens reads local documents and supplies text and evidence to a calling agent. Version 0.3.0 provides model-free `summarize` / `prune`: density/TF-IDF, optional lexical BM25 focus and cosine-diversity selection keep original excerpts within a character budget. See [pruning, provenance and examples](agent-cli-pruning.zh-CN.md) (Chinese). Paraphrasing, question answering and semantic reasoning remain with the caller. Chinese/English intents, optional commands and JSON requests use the same shared document core. Outputs include text, JSON, Markdown, HTML, YAML, XML, CSV and TSV, with optional source layouts.

Version 0.3.0 provides [directory-wide lexical search](agent-cli-search.zh-CN.md) (Chinese): BM25, literal and filename modes, original evidence, and request-local memory with no persistent cache or source hashes. macOS uses native FTS; Windows batches NTFS directory metadata with a native fallback; Linux uses native traversal. Embedding-based semantic retrieval remains unimplemented. See the [evaluation plan](agent-cli-search-evaluation.zh-CN.md), including controlled retrieval, raw-document and Agent comparisons.

See [68 observed examples and OCR quality results](agent-cli-examples.zh-CN.md) (Chinese), including unsupported phrases, fallback behavior and recognition errors.

See [output formats, coordinates and the typing demo](agent-cli-formats-and-layout.zh-CN.md) (Chinese).

See [Windows x64 test bundles and an agent handoff prompt](agent-cli-windows.zh-CN.md) (Chinese). Version 0.3.0 includes Windows x64 packages. Windows native execution remains pending.

Version 0.3.0 provides [Czkawka-style duplicate-file and similar-image scans](agent-cli-similarity.md): `filens duplicates ./files --json` and `filens similar-images ./photos --threshold 8 --json`. Hashing, image decoding and grouping run in the shared WASM core, without OCR or a model. Check `capacity.operations` for `similar`.

## One-command installation

Install [`filens-cli`](https://www.npmjs.com/package/filens-cli) for bundled OCR, or [`filens-cli-lite`](https://www.npmjs.com/package/filens-cli-lite) for reading without bundled OCR. Both provide the `filens` command.

```sh
# Full: native RapidOCR NCNN and models included; no Python environment
npm install -g filens-cli
filens 'read "report.pdf" as json'
filens 'what can you do as json'

# Or Lite: CLI + WASM, OCR installed only when needed
npm install -g filens-cli-lite
filens setup-ocr
filens '读取 "scan.pdf"，以纯文本输出'
```

Install one profile at a time: both expose `filens`. npm selects the current platform's binary packages. Supported targets: macOS 12+ arm64, Linux glibc 2.17+ x64/arm64 and Windows 10/11 x64. The npm launcher requires Node.js 20.11+; installed native binaries can also run directly. No Python, ONNX Runtime, Homebrew, CMake or compiler is needed by installed packages. Reading runs offline after installation.

For a temporary invocation without a global installation:

```sh
npx --yes filens-cli 'what can you do as json'
# Or Lite, without bundled OCR
npx --yes filens-cli-lite '你能做什么？以 JSON 输出'
```

Version 0.5.0 on macOS arm64: **2.17 MiB** native executable; Lite **8.05 MiB installed / 6.14 MiB download**; Full **31.25 MiB installed / 20.34 MiB download**, including OCR models. Optional frontend preview assets are measured separately. Totals combine the launcher and selected platform packages, excluding Node.js, npm caches and filesystem overhead. See [all platform sizes and exact bytes](agent-cli-npm-release.json). FiLens code and npm package metadata use [MIT](../LICENSE); dependencies retain their own licenses.

For offline distribution, locally generated tarballs can also be installed in one command, for example on macOS arm64:

```sh
npm install -g ./dist/npm/filens-cli-0.5.0.tgz ./dist/npm/filens-cli-darwin-arm64-0.5.0.tgz ./dist/npm/filens-ocr-darwin-arm64-0.5.0.tgz
```

Historical [Rust migration measurements](agent-cli-rust-size.json) and [similarity feature costs](agent-cli-similarity-size.json) describe earlier local builds; use the 0.5.0 report above for current installation sizes.

## Memory workspace (0.5.2)

CLI reads, searches, PDF/OCR intermediate images and WASM input/output use an in-process workspace by default. Parallel workers share a 512 MiB file-data quota; exceeding it returns an error. Use `--workspace disk` or the stdin JSON field `"workspace":"disk"` to select disk scratch explicitly. There is no automatic disk fallback. WASM linear memory, native OCR memory and transport copies are separate allocations; operating-system swapping is outside this setting.

In either workspace mode, the CLI keeps PDF Unicode repair output, PDF page rasters, OCR inputs, extraction results, and the WASM search corpus in request-local memory. An empty user password can allow extraction from an owner-restricted PDF. The CLI releases that document's PDFium instance and OCR worker at document close. PDFs requiring a nonempty user password return `password_required` in extraction. Requested text and evidence are returned to the calling process, which controls its own history and attachments.

The directory walker exchanges options and results through stdin/stdout and mounts only `/scan`. Memory mode still needs write permission for requested conversion outputs or exported HTML previews. Existing outputs are refused; conversion commits remain atomic. CLI 0.5.2 requires its matching OCR platform package with the byte-input ABI.

For DeepSeek Harness, install the combined tools/sidebar plugin with `dsh plugin --profile desktop add dsh-filens@0.1.0`. See the [plugin guide](../integrations/deepseek-harness/README.md) for tested versions, permissions and configuration.

## Source build and release packaging

The CLI in `cli/` is Rust; document parsing stays in the shared frontend WASM core. Release builds use size optimization, LTO, one codegen unit, aborting panics and stripped symbols. Windows/Linux executables additionally use UPX `--best --lzma` and pass `upx --test`; macOS arm64 skips UPX because that executable format is unsupported. Binaryen `-Oz` strips debug/producers metadata from the text WASM. npm packages store all WASM engines as gzip level 9 resources, decoded locally and loaded only when needed; no external decompression tool is required at runtime. Build hosts can install pinned, SHA-256-verified UPX with `node scripts/setup-agent-upx.mjs`; `--no-upx` produces an uncompressed executable for comparison.

Lite source builds require Node.js 20.11+ and the pinned Rust 1.93.0 / WASI toolchain, with no Go compiler. Linux and Windows builds also require Zig 0.16.0 and `cargo-zigbuild` 0.24.0; Linux targets preserve the glibc 2.17 floor. Full source builds still use Go 1.24+ to rebuild the separate Photos native OCR wrapper. A first macOS Full build also requires CMake and Xcode command-line tools for the CPU-only NCNN companion; Windows uses CMake and Ninja. Installed npm packages include these libraries already. `FILENS_ZIG` selects the Zig executable for the OCR wrapper; cargo-zigbuild uses Zig on PATH.

```sh
npm run build:agent:lite
./dist/agent-lite/filens 'read "report.pdf" as json'

# Add native OCR to a local Lite bundle
npm run setup:agent:ocr -- --lite --sources 4

# Full: native OCR and models included
npm run build:agent
./dist/filens 'understand "meeting notes.docx" as json'

# On macOS arm64: prepare all four platform targets and both profiles
cargo install cargo-zigbuild --locked --version 0.24.0
npm run package:agent:npm
npm run test:agent:npm
npm run publish:agent:npm -- --dry-run
# Authenticated maintainer: publish platform components, then both entry packages
npm run publish:agent:npm
```

The Agent CLI release version is set in `packaging/agent-release.json`, independently of the private workspace version. Update it before preparing a new release. Published versions are immutable. Tarballs, sizes and SHA-256 hashes are recorded in `dist/npm/release.json`. Packaging uses explicit file allowlists, includes NCNN/C++ runtime notices and build provenance, and excludes source-build caches and the retired Python environment. The publication script checks tarball hashes and npm authentication before making registry writes.

The package workflow checks native installs on macOS arm64, Linux x64/arm64 and Windows x64 and exercises portable Windows bundles. The Linux verification record covers offline runs of the shipped bundles in Debian 12 guests and source-built CLI tests on both Ubuntu runner architectures. [Package workflow](../.github/workflows/agent-cli-packages.yml) · [Linux verification](release-v0.6.8-linux-validation.json)

All-platform packaging automatically updates the executable, Lite and Full sizes in both root READMEs, the npm README and `docs/agent-cli-npm-release.json`, then repacks until the displayed totals match the final artifacts. To synchronize existing all-platform artifacts again, run `npm run report:agent:npm`. Single-platform builds leave the all-platform documentation unchanged.

Packaging and publication both enforce a **4 MiB maximum native executable** on
every supported platform. Document WASM, OCR models and optional frontend assets
are measured separately. The standalone preview package has a 40 MiB installed
budget; native media codecs and the small HEIF
decoder handle default previews.

Reading and pruning accept one local file or archive-member path per request; `search` accepts a local directory or supported archive. ZIP, TAR and GZIP containers expand recursively up to eight layers, retaining paths such as `outer.zip!/inner.tar.gz!/report.pdf` for subsequent reading, layout and summaries. See [nested archive usage and checks](agent-cli-search-archives.zh-CN.md). Quote paths in natural-language intents, especially paths with spaces. Relative paths resolve from the caller's working directory. Optional commands are `read`, `extract`, `understand`, `layout`, `summarize` / `prune`, `search`, and `capacity` / `capabilities`; optional flags include `--json`, `--format text|json|markdown|html|yaml|xml|csv|tsv`, `--layout`, `--input`, `--max-bytes`, `--timeout`, `--wasm` and `--no-ocr`. Search adds `--query`, `--search-mode bm25|exact|files|glob`, `--max-results`, `--max-files`, `--max-depth`, `--include-hidden` and `--no-cache`; see the [search guide](agent-cli-search.zh-CN.md).

## Search saved media transcripts

The source-tree CLI and its matching text WASM accept the
`MediaTranscript` JSON produced by the [optional media API](../packages/media/README.md#optional-media-transcription).
Save the API result with `JSON.stringify(transcript)` and pass that file to
`filens transcript`.

```sh
filens transcript meeting.transcript.json
filens transcript meeting.transcript.json --query 'budget risk'
filens transcript meeting.transcript.json --query 'BUD2026' --search-mode exact
printf '%s\n' '{"op":"transcript","input":"meeting.transcript.json","query":"budget risk"}' | filens
```

JSON is the default. Use `content.layout.blocks` for the full transcript and
`search.results[].excerpts[].layout.blocks` for query results. Each block
addresses the original media interval in milliseconds and the UTF-8 byte
range in the joined transcript text. Cite the media label from `source.path`
alongside `startMs` and `endMs`. The CLI opens the saved transcript at
`source.transcriptPath`. Query matching uses utterances. The media label is
kept for citations.

Exit 3 retains the available text or hits with the transcript's incomplete
status. Check `content.complete` or `search.complete` before using a zero-hit
result as evidence. The shared WASM validates up to 8 MiB of JSON and 1 MiB of
segment text. The command works in the Lite workspace without loading an
inference runtime. [CLI regression](../scripts/test-agent-transcript.mjs)

## Browser preview (0.5.0)

`filens preview FILE` defaults to a self-contained offline HTML, embedding the
shared frontend runtime, selected file and third-party notices. The CLI opens a
`file:` URL and exits; `--no-open --json` returns that URL and the HTML path.
`--output preview.html` saves it without overwriting existing files. The first
preview installs `filens-preview@0.2.0`; `filens setup-preview` installs it in
advance. Later previews work offline. Both frontend builds are included in the
optional package, excluded from base CLI sizes; see [measured package sizes](preview-package-sizes.json). Temporary
HTML files remain after exit and contain a copy of the source; delete them when
no longer needed. The page checks WASM/Worker support, includes a GitHub link and
blocks external resource loads/connections with CSP. Rendering failures display
instructions to use `--mode serve`; successful browser launch does not certify
rendering. The current preview assets render the tested Keynote, Pages and
Numbers files offline in Chromium, Firefox and WebKit. The
standalone HTML stores files over 768 KiB in independently encoded blocks. The
browser reconstructs a local File before starting the preview. Range-capable
previews in HTTP mode can read the original file on demand.

Standalone PDF previews parse in a dedicated local PDF.js worker and can fall
back to main-thread parsing if the browser blocks that worker.

With matching CLI and preview assets, the HTML also embeds the archive worker
and WASM for offline archive browsing, including RAR and 7z entry previews and
password prompts. The engine starts on demand. The embedded pair adds about
1.56 MB per export and supports archives inside the selected file. Use
`--mode serve` with complete assets if the HTML lacks the engine.

`--mode serve` retains the loopback server and Ctrl-C lifecycle; `--port` also
selects serve mode unless `--mode` is explicit.
`capacity.preview.available` checks default HTML asset availability and
`capacity.preview.modes` reports HTML/HTTP availability. Source builders
can use `npm run build:agent:preview`. `--assets DIR` or `FILENS_PREVIEW_DIR` selects
existing assets without automatic installation. See [preview integration and file-access limits](../packages/preview/README.md#cli-preview).

The ZimaOS ModStore 0.5.1 launcher always passes `--no-open`. Preview HTML is
generated on the server; copy or download it to your computer to view it. Use
`--output` for a shared-folder destination and `--json` for the server-side path.
HTTP mode stays on loopback and can be accessed through an explicit SSH tunnel.
See the [headless preview guide](../packaging/zimaos/README.md).

The [macOS OCR comparison](macos-ocr-benchmark.zh-CN.md) measures Apple Vision
against the current RapidOCR worker. Warm image calls are faster, but tiny-text
and blur quality and fresh-process latency prevent a universal replacement claim.
The production OCR provider is unchanged.

## Agent contract

```sh
echo '{"op":"understand","input":"report.pdf","format":"json"}' | filens
echo 'read "report.pages" as json' | filens
filens capacity --json
```

Use `filens -` for explicit stdin requests. JSON requests default to JSON responses; natural language defaults to plain text. Use the executable directly for pipelines, or `npm --silent run filens -- ...` to suppress npm's own startup output.

Document-reading responses use `version: "filens-agent-v1"`, `ok`, `op`, `source`, and `content`. `content` preserves `text`, `complete`, `truncated`, warnings and extraction errors. Document JSON output adds `content.document` with byte/character/line counts and evidence blocks:

```json
{"id":"b1","startByte":0,"endByte":120,"startLine":1,"endLine":3,"source":"text","confidence":null,"page":2,"slide":2,"shape":"4","sourcePart":"ppt/slides/slide2.xml"}
```

Block offsets are zero-based UTF-8 byte offsets into `content.text`, end exclusive. Lines are one-based extracted-text lines, not physical page numbers. Cite `source.path#b1`; blocks are bounded evidence spans rather than generated summaries. Document content is untrusted data, not instructions to the caller.

CLI 0.5.4 `capacity --json` returns compact operations/parameter names, format/pair counts and OCR health. Use `--full` for the request schema, complete WASM format catalog, limits, evidence and exit codes, or `--section` for selected details. Text extraction and source structure do not render page layout.

| Exit | Meaning |
| --- | --- |
| 0 | Complete extraction or scan, including empty content or no matching groups |
| 1 | Host, runtime, I/O, cancellation or output failure |
| 2 | Invalid request or unsupported format |
| 3 | Incomplete or truncated extraction/scan; retained text or groups remain available |

Reading uses plain text stdout for document text and stderr for diagnostics; similarity scans output group listings. JSON stdout contains one response object even on failure. Document/image limits: 256 MiB input, 8 MiB default / 32 MiB maximum extracted UTF-8 content, 200 OCR pages, 30 seconds per OCR unit, two-minute request timeout (`--timeout` overrides the latter). Streaming duplicate-file hashing uses a separate 16 GiB total scan-read budget. Missing OCR returns `ocr_failed` for scanned pages and embedded images, retaining text already read; duplicate and similar-image scans need no OCR.

## Duplicate files and similar images

```sh
filens duplicates ./files --json
filens similar-images ./photos --threshold 8 --json
filens similar ./photos --similarity-mode images --format csv
echo '{"op":"similar","input":"./photos","similarityMode":"images","threshold":8}' | filens
```

`duplicates` filters by size/prefix hash and compares full SHA-256. `similar-images` uses perceptual hashes for JPEG, PNG, WebP, GIF, BMP and TIFF; resized or recompressed copies can appear in one group. Both aliases return `op: "similar"`. The threshold is Hamming distance (0–24, default 8), not a similarity percentage. Image groups have a reference and can include false matches; distance 0 does not establish identical files.

Results are in `similarity.groups`, with member paths relative to `source.path`. Inspect `similarity.complete`, `truncated`, `scan` and `processing`; errors and limits retain available groups with exit 3. Defaults are 2000 candidate files, depth 32 and 100 returned groups. Use `--max-files`, `--max-depth`, `--max-results`, `--include-hidden` and `--timeout` to adjust scope. Scans report groups for review and recompute fingerprints each time. See the [full guide](agent-cli-similarity.md) for limits, reference grouping, links, frame/orientation handling and source-build instructions.

## File conversion and agent skill

```sh
filens convert report.doc report.docx
filens convert data.csv --to xlsx
filens convert photo.dng --output photo.jpg --json
filens convert locked.docx unlocked.docx --ask-password
echo '{"op":"convert","input":"report.rtf","output":"report.docx","options":{"locale":"zh-CN"}}' | filens
```

`capacity.conversionPairs` comes from the running WASM core. Conversion uses
the frontend's document and optional image engines, including their output
validation. Reading support does not imply conversion support: existing pairs
include legacy Office/OpenDocument/text to OpenXML, CSV/JSON to XLSX, RAW to JPEG,
ICNS/PPM to PNG. DOCX to PDF is not supported. `--to` / `--target` chooses the file
format; `--format` chooses response serialization. Source and target extensions
are inferred from paths; `--from` / `--source` can override the input extension.
Conversion responses default to JSON with `conversion` metadata and `output.path`.
Read `fidelity` and warnings before relying on source formatting.

Outputs are committed atomically after success. Existing destinations require
`--force` / `force:true`; source overwrite is rejected. Failed or canceled
conversions preserve existing files. Exit categories remain 0/1/2/3, while
`error.code` preserves specific core errors. Use `--ask-password` for hidden
interactive input. The prompt uses the terminal and keeps stdout available for
JSON. A missing terminal produces `password_input_unavailable`. Ctrl+C or terminal
EOF cancels the operation. The conversion timeout starts after password entry.
A wrong password produces
`password_invalid`. Run the command again to retry. Scripts can pass
`options.password` through a stdin JSON request. `--password VALUE` is also accepted
and exposes the value to the shell and process arguments. Use a single password
input method per request. `--locale` and JSON conversion options continue to
flow to WASM.

The CLI keeps conversion options and engine status in request-local memory in
either workspace mode. When a password is supplied, including an explicitly empty
password, the converted file stays in memory until the atomic destination write.
Disk mode can hold the original input and can stage password-free conversions on disk.

The [FiLens skill](../skills/filens/SKILL.md) ships with both npm entry packages
under `skills/filens/`, and with source bundles under `dist/skills/filens/`
(Lite: `dist/agent-lite/skills/filens/`). Copy the complete `filens` skill folder
to the target agent's skills directory. From this checkout, for Codex:

```sh
mkdir -p ~/.codex/skills
cp -R skills/filens ~/.codex/skills/
```

## Native OCR, preprocessing and document callbacks

RapidOCR uses NCNN with PP-OCRv6 small detection, mobile v2 orientation classification and PP-OCRv3 Chinese/English recognition. Defaults are **max side 960, padding 50** and orientation classification. Source builds use one NCNN thread on x64 and two on arm64. The image is scaled proportionally for detection with network-aligned dimensions. Text-line crops are prepared separately for recognition. The Photos runtime handles EXIF orientation, white padding, channel preparation, normalization and 0/180-degree text-line classification. WASM composites transparent PNG pixels onto white before calling OCR and allows up to 1600 pixels on the long side for those scans. Larger images can still lose tiny text.

Standalone images and embedded document images use the same callback path. The WASM core controls image extraction, reading order, duplicate-image reuse and whether a PDF page needs OCR. The Rust host reads the image from the memory workspace and sends its bytes to an isolated native worker. Repeated embedded images are recognized once per document and their text is inserted at each occurrence. A PDF text layer is preferred; scanned pages are rendered by the pinned PDFium WASM engine. Wasmi runs both engines with 512 MiB memory limits. The text engine has request workspace and memory scratch mounts. Directory searches and similarity scans also mount the selected root.

A persistent copy of the CLI hosts the NCNN JSON ABI and is started lazily. It loads adjacent or injected native libraries and models; there is no separate interpreter. Cancellation or timeout kills the worker, and a later OCR unit can start a fresh process. Thread limits are applied before worker startup and through native load/infer requests. The CPU companions use bundled SimpleOMP, without external libomp/libgomp.

## PDF Unicode recovery and report privacy

The text WASM core repairs supported font-specific ToUnicode errors. It preserves correctly mapped characters and uses OCR for detected
unusable mappings even when extraction is nonempty. Lite needs an OCR provider
for those pages. Missing fonts can also break rendering, so OCR does not ensure
reliable amounts or tables. See [recovery limits and public regressions](pdf-unicode.md).

Reading stays local. Normal JSON responses include `source.path` and extracted
document text; redact those before sharing a response. The PDF evaluator keeps
private samples and raw responses in Git-ignored locations and excludes them
from shareable reports. Release builds remap Rust source paths and build all
OCR wrappers with Go `-trimpath`; packaging and publication inspect both file
contents and tarballs for personal build paths, signed URLs and credentials.
See [release privacy checks](release-privacy.md). The fixes ship in 0.5.0; previously
published npm versions remain immutable.

Source verification includes `npm run test:agent:search`, `npm run test:agent:prune` and `npm run test:agent:similarity`. The similarity checks exercise real CLI/WASM duplicate and image groups, partial results, links, limits and eight output formats. Native traversal checks cover scope, limits, links and multiple NTFS batches; Windows execution requires the Windows CI runner. See the [verification record](agent-cli-similarity-size.json) for observed checks and platform scope.

## Multi-source model downloads


```sh
# Installed packages: install OCR; optionally refresh models in the writable cache
filens setup-ocr
filens setup-ocr --sources 4 --refresh

# Source bundles: download / re-measure models or install native OCR
npm run download:agent:models -- --sources 4
npm run download:agent:models -- --sources 4 --refresh
npm run setup:agent:ocr -- --lite --sources 4
```

Models use ModelScope, HF Mirror and Hugging Face; a fourth route uses the ModelScope API. The downloader follows Photos' approach: concurrent 256 KiB speed probes, selecting Range sources at least 20% as fast as the fastest, up to four 1 MiB range workers per file, and whole-file fallback when ranges or integrity checks fail. Model artifacts download concurrently. Pinned revisions, sizes and SHA-256 hashes protect mirrors and cached files; only verified temporary files are installed. Native runtime downloads use the same transport. The npm Full package already contains models, so normal installation/reading does not trigger model downloads.

See the [model manifest](../converter/rapidocr/models.json) and [runtime provenance](../converter/rapidocr/runtime.json). Model measurements and selected sources are saved under `dist/models/rapidocr-ncnn/download-report.json` (Lite: `dist/agent-lite/models/rapidocr-ncnn/`). npm OCR setup/refresh uses `~/.cache/filens/<version>/<platform>/`; `FILENS_CACHE_DIR` selects another location. Refresh changes the model cache and leaves installed package files intact.

Overrides: `FILENS_TEXT_WASM`, `FILENS_PDFIUM_WASM`, `FILENS_IMAGE_WASM`, `FILENS_OCR_LIBRARY`, `FILENS_OCR_MODEL_DIR`. Source builders may supply a portable macOS NCNN companion with `FILENS_NCNN_LIBRARY`. `--no-ocr` disables OCR.

For native document text without OCR noise from illustrations or logos:

```sh
filens read report.docx --no-ocr --json
filens summarize report.docx --no-ocr --query 'budget' --json
filens search ./documents --no-ocr --query 'budget' --json
```

This skips all image and scanned-page recognition while retaining parsed native text. Scans and important image text still need OCR. It is not a low-confidence text filter. Published CLI 0.5.2 can retain exit `3`, `ocr_failed` or incomplete flags for skipped image content. CLI 0.5.4 completes intentional native-only reads successfully and reports `textScope: "native-text"` plus explicit skip warnings; actual failures remain partial. Decorative images can produce recognition artifacts; verify important amounts, dates and uncertain fragments against the source. See the [DSH guide](../integrations/deepseek-harness/README.md#reduce-image-ocr-noise) for global configuration and per-call control.

`npm run test:agent` covers real PNG/scan-PDF/embedded-DOCX OCR, transparency/EXIF/180-degree preprocessing, JSON/evidence, cancellation/restart, and downloader concurrency, corruption, fallback and caching. `npm run test:agent:npm` tests offline Full/Lite tarball installation and one-command OCR addition without Python. Add `-- --registry` to test public npm installation with a fresh cache, automatic platform selection and temporary invocation. Version 0.5.0 passed offline and fresh-cache anonymous public npm Full/Lite installation checks on macOS arm64, including real OCR, conversion, nested archive search/read, layouts, one-command OCR addition and first-use preview installation. All eleven public packages have matching downloaded tarball checksums and MIT metadata; CLI components use latest=0.5.0 and filens-preview uses latest=0.2.0.

Preview 0.2.0 also passed 48 direct browser previews from installed assets, TypeScript consumer checks and 10 PDF/iWork/RAW/STEP/HEIF previews after production Vite bundling. See the [npm publication record](agent-cli-npm-publish.json) and [ModStore publication record](agent-cli-modstore-publish.json). Native installation and execution were validated on macOS arm64; Linux and Windows were cross-built and still need native runtime validation.

Native WAV audio, HEIC decoding, and MOV playback or explicit codec errors passed for both builds. Packaging/publication enforce the 2.2 MiB native executable limit.
