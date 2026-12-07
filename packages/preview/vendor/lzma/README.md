# Packed preview asset decoder

The standalone preview uses the public-domain LZMA and PPMd7 decoders from 7-Zip 26.05.
The upstream source revision, file digests, tool versions and WASM digest are
pinned in [build-info.json](build-info.json).

The 17,319-byte WASM exports linear memory, a buffer offset and a decode
function. The LZMA path uses the output buffer as its dictionary. PPMd can
reserve up to 4 MiB of model memory after the output. A property byte of
255 marks a PPMd payload, followed by the order, the little-endian model
size in KiB, and a reserved zero byte. Both paths verify input consumption,
output length, completion status and CRC-32 before exposing the assets.
The build uses `7z-wasm@1.2.0` and tries PPMd only on individually deferred
text resources of 100 KB or more. It compares orders 6, 7 and 10 with a
2 MiB model and order 7 with a 4 MiB model, and retains the smallest stream.
For WASM resources, the build compares the original stream, a four-byte XOR
filter over the data section, and the same filter over selected data segments.
A fast DEFLATE probe selects segments when filtering saves at least 512 bytes.
The build compares the actual LZMA streams with their range metadata and
stores the smallest option. The JavaScript reader validates each ordered,
nonoverlapping offset pair and reverses the filter in place before checking
the CRC-32 and publishing the WASM URL.

The packer also tests grouping similarly sized function bodies in large WASM
modules. The encoded function lengths stay in their original order, followed
by eight groups of bodies. The reader validates the offsets and consumes the
groups in the order specified by those lengths before checking the CRC-32.

To rebuild the pinned decoder, install the workspace dependencies and use Clang
and LLD 21.1.8 with `wasm-ld` on `PATH`. Pass the compiler path as the optional
argument. The script verifies each source digest and the compiled WASM digest
before writing the result.

```sh
node packages/preview/vendor/lzma/build.mjs /path/to/clang
```

Regular preview builds use the checked-in binary and verify its digest.
