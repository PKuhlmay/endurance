import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import pluginVue from 'eslint-plugin-vue'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import vueParser from 'vue-eslint-parser'

export default defineConfig(
  // Local scratch probes in spikes/, audits in tickets/ and the tooling in .claude/ are not part of the repo.
  globalIgnores(['out/', 'dist/', 'spikes/', 'tickets/', 'docs/', '.claude/', 'test-results/', 'playwright-report/']),
  js.configs.recommended,
  tseslint.configs.strict,
  pluginVue.configs['flat/essential'],
  {
    // Rules that need the types of the program (IDE-202). The typecheck configs are the source of
    // the types: `tsconfig.json` only points to them, and the type service follows it.
    files: ['**/*.{ts,mts,vue}'],
    languageOptions: {
      parserOptions: {
        // Files that no tsconfig lists: this config and the two programs the unit tests start.
        projectService: { allowDefaultProject: ['*.mjs', 'tests/unit/fake-*.mts'] },
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: ['.vue'],
      },
    },
    rules: {
      // IPC handlers and event callbacks are async: a promise nobody awaits loses its error.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },
  {
    // Five places that break these rules today, in files that other changes are working on; each
    // is a one-line fix (`void`, or a `.catch`). Remove this block when they are fixed.
    files: [
      'src/main/files/index.ts',
      'tests/unit/claude-resume.test.ts',
      'tests/unit/claude-store.test.ts',
    ],
    rules: {
      '@typescript-eslint/no-floating-promises': 'off',
      '@typescript-eslint/no-misused-promises': 'off',
    },
  },
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: { parser: tseslint.parser },
      globals: globals.browser,
    },
    // TypeScript already reports unknown names, and knows the types ESLint does not.
    rules: { 'no-undef': 'off' },
  },
  {
    // Visible text comes from the dictionary in src/shared/i18n (IDE-123): `t('area.key')`.
    files: ['src/renderer/**/*.vue'],
    rules: {
      'vue/no-bare-strings-in-template': [
        'error',
        {
          allowlist: [
            '(', ')', ',', '.', '&', '+', '-', '=', '*', '/', '#', '%', '!', '?', ':', '[', ']',
            '{', '}', '<', '>', '·', '•', '|', '—', '–', '−', '…', '×', '→', '←', '↑', '↓', '↗', '✎', '⑂', '🔒',
            '⌘', '⌥', '⇧', '⌃',
            // Product names and an example key are not translated.
            'Claude', 'Jira', 'IDE',
          ],
          attributes: { '/.+/': ['title', 'aria-label', 'aria-description', 'placeholder', 'alt'] },
          directives: ['v-text'],
        },
      ],
    },
  },
  {
    files: ['src/renderer/**/*.{ts,vue}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['electron', 'node:*', '**/main/**', '**/preload/**'],
              message: 'The UI has no direct system access. Use window.endurance.<domain>.',
            },
          ],
        },
      ],
    },
  },
)
