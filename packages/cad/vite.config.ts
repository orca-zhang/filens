import { defineConfig } from 'vitest/config';
import { readFile } from 'node:fs/promises';
import { packageDeclarations } from '../../scripts/package-declarations';
import { packageExternals } from '../../scripts/package-externals';

export default defineConfig({
  base: './',
  build: {
    lib: {
      cssFileName: 'style',
      entry: { index: './src/index.ts', routes: './src/routes.ts' },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`
    },
    cssCodeSplit: false,
    sourcemap: 'hidden',
    rollupOptions: {
      external: packageExternals(import.meta.url)
    }
  },
  test: {
    environment: 'jsdom',
    globals: true
  },
  plugins: [
    { name: 'cad-fabrication-notices', async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'THIRD-PARTY-NOTICES.txt',
        source: await readFile(new URL('./vendor/gerber-to-svg/THIRD-PARTY-NOTICES.txt', import.meta.url)) });
    } },
    packageDeclarations({
      include: ['src/**/*.ts'],
      outDir: 'dist',
      entryRoot: 'src',
      compilerOptions: { declarationMap: false },
      insertTypesEntry: true
    })
  ]
});
