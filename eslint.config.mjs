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
