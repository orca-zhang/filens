import { packageExternals } from '../../scripts/package-externals';
import { defineConfig } from 'vitest/config';
import { packageDeclarations } from '../../scripts/package-declarations';
import { xlsxRegexAsset } from '../../scripts/xlsx-regex-asset';
import { ssfLastDay } from '../../scripts/ssf-last-day';

export default defineConfig({
  base: './',
  build: {
    lib: {
      cssFileName: 'style',
      entry: { index: './src/index.ts', routes: './src/routes.ts', table: './src/table.ts' },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`
    },
    cssCodeSplit: false,
    // Keep local debugging maps without shipping their source in npm packages.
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
    ssfLastDay(true),
    xlsxRegexAsset(),
    packageDeclarations({
      include: ['src/**/*.ts'],
      outDir: 'dist',
      entryRoot: 'src',
      compilerOptions: { declarationMap: false },
      insertTypesEntry: true
    })
  ]
});
