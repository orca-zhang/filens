# @filens/converter-client

Optional WASM, HTTP and mock conversion adapters for Filens. See the [project documentation](https://github.com/orca-zhang/filens) for conversion and preview APIs.

## CAD and raster engines

The browser bundle loads DWG and raster engines separately. Custom hosts can use
the same modules without downloading image decoders when opening a DWG:

```ts
import { createWasmConverterClient } from '@filens/converter-client';

const converter = createWasmConverterClient({
  wasm: '/wasm/converter-core.wasm',
  cadWasm: '/wasm/converter-cad.wasm',
  dgnWasm: '/wasm/converter-dgn.wasm',
  revitWasm: '/wasm/converter-revit.wasm',
  graphicsWasm: '/wasm/converter-raster.wasm'
});
```

DWG previews use the `cad-json` drawing model directly; explicit `dwg` → `dxf`
conversion is also supported. Existing hosts may continue supplying the combined
`converter-graphics.wasm` as `graphicsWasm` without `cadWasm`. The all-in-one bundle
uses a shared combined core and includes the CAD reader in its main JavaScript.
The DGN and Revit modules share a cancellable worker and load only when opened.
`revitWasm` produces a GLB model for the 3D preview driver.

## Optional vector and hybrid search

`@filens/converter-client/search` searches an extracted corpus through the
shared `converter-text.wasm`. Build the text WASM from this source tree with
`npm run build:search:wasm`. A host can supply its embedding provider through
the [core inference API](../core/README.md#optional-inference).

```ts
import { createInferenceClient } from '@filens/core/inference';
import { createWasmSearchClient } from '@filens/converter-client/search';

const client = createWasmSearchClient({
  wasm: '/wasm/converter-text.wasm',
  inference: createInferenceClient({ embedding: hostEmbeddingProvider })
});
const { results, truncated } = await client.search({
  query: 'How do sea turtles find their way?',
  mode: 'hybrid',
  files: [{ path: 'wildlife.txt', text: '海龟通过地球磁场辨别方向。', complete: true }],
  signal
});
```

`bm25` is the default. It, `exact`, `files` and `glob` work without a
provider. `vector` ranks positive cosine scores. `hybrid` combines the
BM25 and cosine rankings using reciprocal rank fusion with k=60. Both modes
use the same chunks as BM25 and return source paths, UTF-8 byte offsets in the
extracted text, and any layout or document blocks supplied with the source.
Set `textOnly` on a source to search its body and retain its path for citations.

Vector and hybrid search process up to 256 chunks by default, with a maximum
of 4,096. A chunk cap or an incomplete extracted source is reflected in
`truncated`. Each search opens one provider runtime and processes the query
and document batches within its limits. Vectors are scored and discarded per
batch. Corpus, vectors and scores are request-local. The entry ships without a
model or persistent index. Use `exact` for literal verification when a
similarity result would be insufficient.

The [E5 assessment](../../benchmarks/agent-search/embedding-e5-small.json)
records recall, latency, asset size and process memory for the Node host with a
local quantized multilingual E5 provider. The corpus contains 48 short
synthetic records and 48 labelled queries. The model returned candidates for
all 12 absent identifiers in both modeled modes. The test supplies evidence
about these queries and this provider only.

To reproduce, fetch `tokenizer.json` and `onnx/model_quantized.onnx` from
`Xenova/multilingual-e5-small` at revision
`761b726dd34fb83930e26aab4e9ac3899aa1fa78`. With the core and converter-client
packages built and Python NumPy, ONNX Runtime and Tokenizers available, run
`node scripts/benchmark-embedding-search.mjs --model-dir PATH --wasm PATH/TO/converter-text.wasm`
from the repository root. The script checks the asset hashes before starting.

## Search with optional SIMD128

Build the shared production text core in both variants with `npm run build:search:wasm`.
Host `wasm/converter-core/dist/converter-text.wasm` and `converter-text-simd.wasm`,
then provide both URLs to the public runner:

```ts
import { createWasmCoreRunner } from '@filens/converter-client';

const runSearch = createWasmCoreRunner({
  wasm: '/wasm/converter-text.wasm',
  simdWasm: '/wasm/converter-text-simd.wasm',
  imports: {
    filens_text: {
      host_call: () => { throw new Error('search-text does not request extraction capabilities'); }
    }
  }
});
```

Invoke `search-text` with the usual corpus JSON and WASI arguments; a complete
example and schema are in the [SIMD search report](../../docs/batch-matching-round9-performance.zh-CN.md).
The runner loads SIMD when supported and uses scalar when SIMD is unsupported or
its asset fails to load or compile. Execution errors propagate without repeating
the operation. Each call owns its WASI files and instance. Module loading is cached.

Set `sensitive: true` on a WASI invocation to clear its owned scratch files
and linear memory when it finishes, including after a trap or cancellation.
The runner returns separate copies of requested files. Office conversions
with a password use this cleanup automatically. With the optional Office module,
the client clears the intermediate plaintext after the conversion attempt and
passes the document to the normalizer without the password.
The text core's extraction capability import is unused by `search-text`.

`search-simd` accelerates ASCII normalization and word-boundary scanning. Unicode
normalization, term weights and scoring order are shared with scalar. Native CLI
search enables the same feature by default, using SSE2 on x86-64 and NEON on AArch64.
Its interpreter's bundled text WASM remains the portable variant.

## Sensitive conversion results

Protected WASM output and protected HTTP binary and inline JSON output use
byte arrays with `releaseSensitiveSource`. `createPreviewer()` calls it when
the preview closes, is replaced, or discards the result. Direct callers of
`convert()` should call it after their final read, including on failure after
the result has been returned. Release clears the adapter-owned output array.
Protected source downloads and conversion requests use `cache: 'no-store'`,
and their conversion results omit the service's cache key. Remote result URLs,
browser-managed request bodies, immutable strings, and downstream copies have
their own lifetimes.

## Content detection with optional SIMD128

The `@filens/converter-client/format-detector` entry provides standalone content detection using the shared Rust/WASM core. Its JavaScript and WASM files load separately from the conversion entry.

```ts
import { createAutoFormatDetector } from '@filens/converter-client/format-detector';

const detector = await createAutoFormatDetector();
const result = detector.detect(new Uint8Array(await file.arrayBuffer()));
console.log(result.format, result.container, result.evidence);
```

The factory checks SIMD128 support before loading either variant. On supported runtimes it loads only SIMD; otherwise it loads scalar. SIMD download, compilation or initialization failures also fall back to scalar. Errors during detection propagate to the caller. Providing only `scalar` skips feature detection. Loaders may return bytes or a precompiled `WebAssembly.Module`.

`detector.implementation` reports `scalar` or `simd128`; `memoryBytes` reports the current WASM memory size. Reuse one detector for sequential synchronous calls. Format evidence is a routing hint rather than validation of an entire file.

The package includes both WASM variants as separate files. Importing the entry does not download them; calling the factory downloads the selected variant. The package's build prepares both artifacts automatically.

For custom hosting, provide lazy loaders:

```ts
const loadWasm = (url: string) => async () => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`WASM download failed: ${response.status}`);
  return response.arrayBuffer();
};

const detector = await createAutoFormatDetector({
  scalar: loadWasm('/wasm/converter-detect-scalar.wasm'),
  simd: loadWasm('/wasm/converter-detect-simd.wasm')
});
```

From the Filens repository, build standalone assets with:

```sh
node scripts/build-format-detector.mjs --output public/wasm
```

Deploy the generated scalar/SIMD artifacts and notices at the URLs passed to the loaders. The build manifest records features, source hashes and artifact hashes. The default converter builds remain portable; optional detection does not change preview routing automatically.
