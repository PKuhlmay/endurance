import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'electron-vite'

// Entry points are the electron-vite defaults: src/main, src/preload and src/renderer.
export default defineConfig({
  main: {},
  preload: {},
  renderer: { plugins: [vue()] },
})
