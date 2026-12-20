import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'electron-vite'
import { resolve } from 'node:path'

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
  renderer: { plugins: [vue()] },
})
