import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { sass, sassLanguage } from '@codemirror/lang-sass'
import { vue } from '@codemirror/lang-vue'
import { LanguageSupport, StreamLanguage } from '@codemirror/language'
import { swift } from '@codemirror/legacy-modes/mode/swift'
import type { Extension } from '@codemirror/state'
import { baseName } from '../../../shared/paths'
import { t } from '../i18n'

export interface FileLanguage {
  /** Shown in the status bar. */
  name: string
  extension: () => Extension
  /** Spaces per level, for a file that does not show how it is indented. */
  indent: number
}

const language = (name: string, extension: () => Extension, indent = 2): FileLanguage => ({
  name,
  extension,
  indent,
})

const typeScript = language('TypeScript', () => javascript({ typescript: true }))
const javaScript = language('JavaScript', () => javascript())
const vueFile = language('Vue', () =>
  // Without this, `<style lang="scss">` would be read as plain CSS.
  vue({
    base: html({
      nestedLanguages: [
        {
          tag: 'style',
          attrs: (attributes) => attributes.lang === 'scss',
          parser: sassLanguage.parser,
        },
      ],
    }),
  }),
)
const jsonFile = language('JSON', () => json())
const markdownFile = language('Markdown', () => markdown())
const pythonFile = language('Python', () => python(), 4)
// The one name that is a word and not a proper name: it is read when it is shown.
const plainText: FileLanguage = {
  get name() {
    return t('editor.language.plainText')
  },
  extension: () => [],
  indent: 2,
}

/** By the ending of the file name, in lower case. */
const byEnding = new Map<string, FileLanguage>([
  ['ts', typeScript],
  ['mts', typeScript],
  ['cts', typeScript],
  ['tsx', language('TypeScript', () => javascript({ typescript: true, jsx: true }))],
  ['js', javaScript],
  ['mjs', javaScript],
  ['cjs', javaScript],
  ['jsx', language('JavaScript', () => javascript({ jsx: true }))],
  ['vue', vueFile],
  ['scss', language('SCSS', () => sass())],
  ['css', language('CSS', () => css())],
  ['html', language('HTML', () => html())],
  ['py', pythonFile],
  ['pyi', pythonFile],
  ['swift', language('Swift', () => new LanguageSupport(StreamLanguage.define(swift)), 4)],
  ['json', jsonFile],
  ['jsonc', jsonFile],
  ['md', markdownFile],
  ['markdown', markdownFile],
])

export function languageOf(path: string): FileLanguage {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  return (dot < 0 ? undefined : byEnding.get(name.slice(dot + 1).toLowerCase())) ?? plainText
}

/**
 * One level of indentation as the file does it, so that new lines match the old ones: a tab, or
 * the smallest step of spaces that occurs. `fallback` spaces if no line is indented.
 */
export function detectIndent(text: string, fallback: number): string {
  let tabs = 0
  let spaces = 0
  let smallest = Infinity
  for (const [, indent = ''] of text.matchAll(/^([ \t]+)(?=[^ \t\r\n*])/gm)) {
    if (indent.startsWith('\t')) {
      tabs++
    } else if (indent.length > 1) {
      spaces++
      smallest = Math.min(smallest, indent.length)
    }
  }
  if (tabs > spaces) return '\t'
  return ' '.repeat(spaces > 0 ? Math.min(smallest, 8) : fallback)
}
