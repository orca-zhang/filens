import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('.', import.meta.url));
const root = path.resolve(directory, '../../../..');
const { upstream, decoder } = JSON.parse(await readFile(path.join(directory, 'build-info.json'), 'utf8'));
const clang = process.argv[2] ?? 'clang';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const temporary = await mkdtemp(path.join(tmpdir(), 'filens-packed-decoder-'));

try {
  await Promise.all(Object.entries(upstream.files).map(async ([file, checksum]) => {
    const response = await fetch(`https://raw.githubusercontent.com/ip7z/7zip/${upstream.commit}/${file}`,
      { signal: AbortSignal.timeout(30_000) });
    assert(response.ok, `SDK source request failed for ${file} (${response.status})`);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(sha(bytes), checksum, `Unexpected SDK source ${file}`);
    await writeFile(path.join(temporary, path.basename(file)), bytes);
  }));
  // The freestanding target lowers these builtins to WASM bulk-memory instructions.
  await writeFile(path.join(temporary, 'errno.h'), '');
  await writeFile(path.join(temporary, 'string.h'),
    '#define memcpy __builtin_memcpy\n#define memset __builtin_memset\n');
  const raw = path.join(temporary, 'decoder-raw.wasm'), optimized = path.join(temporary, 'decoder.wasm');
  execFileSync(clang, ['--target=wasm32-unknown-unknown', '-Oz', '-flto', '-mbulk-memory', '-ffreestanding', '-nostdlib',
    '-I', temporary, '-Wl,--no-entry,--export=decode,--export=__heap_base,--export-memory,--strip-all',
    '-Wl,-z,stack-size=4096', path.join(directory, 'decoder.c'),
    ...['LzmaDec.c', 'Ppmd7.c', 'Ppmd7Dec.c'].map(file => path.join(temporary, file)), '-o', raw],
    { stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(root, 'node_modules/binaryen/bin/wasm-opt'), raw,
    '-Oz', '--converge', '--enable-bulk-memory', '--strip-debug', '--strip-producers', '-o', optimized], { stdio: 'inherit' });
  const bytes = await readFile(optimized);
  assert.equal(sha(bytes), decoder.sha256, 'Decoder differs from the pinned build');
  assert.equal(bytes.length, decoder.bytes);
  const module = new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  assert.deepEqual(WebAssembly.Module.exports(module).map(({ name }) => name), ['memory', 'decode', '__heap_base']);
  await writeFile(path.join(directory, 'decoder.wasm'), bytes);
  console.log(`Rebuilt the pinned ${bytes.length}-byte decoder`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
