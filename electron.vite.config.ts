import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'electron-vite'
import { resolve } from 'node:path'

/**
 * Fontsource lists every face twice, `url(….woff2) format('woff2'), url(….woff) format('woff')`,
 * and Vite bundles both files. Chromium reads woff2 and never asks for the other, so the .woff
 * half of the build was dead weight: 38 files (IDE-186). This leaves the woff2 source in.
 */
export const onlyWoff2 = {
  postcssPlugin: 'endurance-only-woff2',
  Declaration: {
    src(declaration: { value: string; parent?: { type: string; name?: string } }): void {
      if (declaration.parent?.type !== 'atrule' || declaration.parent.name !== 'font-face') return
      declaration.value = declaration.value
        .split(/,(?![^(]*\))/)
        .filter((source) => !/format\(\s*["']?woff["']?\s*\)/.test(source))
        .join(',')
    },
  },
}

// Entry points are the electron-vite defaults: src/main, src/preload and src/renderer. The main
// process has a second one: the program that the language servers run through in a utility
// process (`out/main/server-host.js`, IDE-140).
export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/main/index.ts'),
          'server-host': resolve(import.meta.dirname, 'src/main/language/server-host.ts'),
        },
      },
    },
  },
  preload: {},
  renderer: {
    plugins: [vue()],
    css: { postcss: { plugins: [onlyWoff2] } },
    // Minified: the script was 3.5 MB of source text before (IDE-186).
    build: { minify: true },
  },
})
