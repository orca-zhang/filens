import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const extension = fileURLToPath(new URL('.', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));
execFileSync(process.execPath, [
  root + 'node_modules/vite/bin/vite.js', 'build', '--outDir', extension + 'dist/runtime', '--emptyOutDir'
], {
  cwd: root + 'packages/preview',
  env: { ...process.env, FILENS_PREVIEW_BUILD: 'vscode' },
  stdio: 'inherit'
});
for (const filename of ['preview.mjs', 'preview.css']) {
  copyFileSync(join(extension, filename), join(extension, 'dist/runtime', filename));
}
copyFileSync(join(root, 'apps/demo/public/brand/filens-icon-180.png'), join(extension, 'dist/runtime/filens-icon.png'));
copyFileSync(root + 'LICENSE', extension + 'LICENSE');
const staging = mkdtempSync(join(tmpdir(), 'filens-vsix-'));
try {
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', [
    '--yes', '@vscode/vsce@3.6.0', 'package', '--no-dependencies', '--out', staging
  ], { cwd: extension, stdio: 'inherit', shell: process.platform === 'win32' });
  const [filename] = readdirSync(staging);
  copyFileSync(join(staging, filename), join(extension, 'dist', filename));
  console.log(join(extension, 'dist', filename));
} finally {
  rmSync(staging, { recursive: true, force: true });
}
