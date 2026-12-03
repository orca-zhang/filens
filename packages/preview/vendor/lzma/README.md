# Packed preview asset decoder

The standalone preview uses the public-domain LZMA decoder from 7-Zip 26.05.
The upstream source revision, file digests, tool versions and WASM digest are
pinned in [build-info.json](build-info.json).

The 10,201-byte WASM exports linear memory, a buffer offset and a decode
function. The reader writes the compressed bytes into linear memory and uses
the output buffer as the LZMA dictionary. The decoder reserves space for the
probability table after the output. The reader verifies input consumption,
output length, completion status and CRC-32 before exposing the assets.
Packaging uses the pinned `7z-wasm@1.2.0` encoder to create LZMA streams.
The encoder runs only during the build.

To rebuild the pinned decoder, install the workspace dependencies and use Clang
and LLD 21.1.8 with `wasm-ld` on `PATH`. Pass the compiler path as the optional
argument. The script verifies each source digest and the compiled WASM digest
before writing the result.

```sh
node packages/preview/vendor/lzma/build.mjs /path/to/clang
```

Regular preview builds use the checked-in binary and verify its digest.
