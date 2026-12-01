import { mkdir } from 'node:fs/promises';
import path from 'node:path';

export async function buildMotionPhotoWasm(root, run) {
  const crate = path.join(root, 'wasm/converter-core-rust');
  const dist = path.join(root, 'wasm/converter-core/dist');
  await mkdir(dist, { recursive: true });
  await run('cargo', ['build', '--locked', '--release', '--no-default-features',
    '--target', 'wasm32-unknown-unknown', '--example', 'motion-photo'], crate);
  await run(process.execPath, [path.join(root, 'node_modules/binaryen/bin/wasm-opt'),
    path.join(crate, 'target/wasm32-unknown-unknown/release/examples/motion_photo.wasm'),
    '-Oz', '--enable-bulk-memory', '--enable-nontrapping-float-to-int',
    '--strip-debug', '--strip-producers', '-o', path.join(dist, 'motion-photo.wasm')], root);
  console.log('Built Rust production WASM -> wasm/converter-core/dist/motion-photo.wasm');
}
