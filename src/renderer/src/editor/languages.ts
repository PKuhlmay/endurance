import type { Extension } from '@codemirror/state'
import { baseName } from '../../../shared/paths'
import { t } from '../i18n'

/*
 * The language packs are no part of the page that is shown first: each is a chunk of its own that
 * loads when the first file of that language is opened (IDE-186).
 */

export interface FileLanguage {
  /** Shown in the status bar. */
  name: string
  /** The syntax of the language, once its pack is there. */
  load: () => Promise<Extension>
  /** Spaces per level, for a file that does not show how it is indented. */
  indent: number
}

const language = (name: string, load: () => Promise<Extension>, indent = 2): FileLanguage => ({
  name,
  load,
  indent,
})

const typeScript = language('TypeScript', async () =>
  (await import('@codemirror/lang-javascript')).javascript({ typescript: true }),
)
const javaScript = language('JavaScript', async () =>
  (await import('@codemirror/lang-javascript')).javascript(),
)
const vueFile = language('Vue', async () => {
  const [{ vue }, { html }, { sassLanguage }] = await Promise.all([
    import('@codemirror/lang-vue'),
    import('@codemirror/lang-html'),
    import('@codemirror/lang-sass'),
  ])
  // Without this, `<style lang="scss">` would be read as plain CSS.
  return vue({
    base: html({
      nestedLanguages: [
        {
          tag: 'style',
          attrs: (attributes) => attributes.lang === 'scss',
          parser: sassLanguage.parser,
        },
      ],
    }),
  })
})
const jsonFile = language('JSON', async () => (await import('@codemirror/lang-json')).json())
const markdownFile = language('Markdown', async () =>
  (await import('@codemirror/lang-markdown')).markdown(),
)
const pythonFile = language('Python', async () => (await import('@codemirror/lang-python')).python(), 4)
// The one name that is a word and not a proper name: it is read when it is shown.
const plainText: FileLanguage = {
  get name() {
    return t('editor.language.plainText')
  },
  load: async () => [],
  indent: 2,
}

/** By the ending of the file name, in lower case. */
const byEnding = new Map<string, FileLanguage>([
  ['ts', typeScript],
  ['mts', typeScript],
  ['cts', typeScript],
  [
    'tsx',
    language('TypeScript', async () =>
      (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true }),
    ),
  ],
  ['js', javaScript],
  ['mjs', javaScript],
  ['cjs', javaScript],
  [
    'jsx',
    language('JavaScript', async () =>
      (await import('@codemirror/lang-javascript')).javascript({ jsx: true }),
    ),
  ],
  ['vue', vueFile],
  ['scss', language('SCSS', async () => (await import('@codemirror/lang-sass')).sass())],
  ['css', language('CSS', async () => (await import('@codemirror/lang-css')).css())],
  ['html', language('HTML', async () => (await import('@codemirror/lang-html')).html())],
  ['py', pythonFile],
  ['pyi', pythonFile],
  [
    'swift',
    language(
      'Swift',
      async () => {
        const [{ LanguageSupport, StreamLanguage }, { swift }] = await Promise.all([
          import('@codemirror/language'),
          import('@codemirror/legacy-modes/mode/swift'),
        ])
        return new LanguageSupport(StreamLanguage.define(swift))
      },
      4,
    ),
  ],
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

/** The syntax of the languages whose pack has been loaded. Plain text has none to load. */
const loaded = new WeakMap<FileLanguage, Extension>([[plainText, []]])
const loading = new WeakMap<FileLanguage, Promise<Extension>>()

/** The syntax of the file if its pack is there already, else nothing yet (`loadSyntax`). */
export const syntaxOf = (path: string): Extension => loaded.get(languageOf(path)) ?? []

export const isSyntaxLoaded = (path: string): boolean => loaded.has(languageOf(path))

/** Loads the pack of the language of the file once, however many files ask for it. */
export function loadSyntax(path: string): Promise<Extension> {
  const language = languageOf(path)
  const there = loaded.get(language)
  if (there) return Promise.resolve(there)
  let pending = loading.get(language)
  if (!pending) {
    pending = language.load().then(
      (extension) => {
        loaded.set(language, extension)
        return extension
      },
      (error: unknown) => {
        // A pack that did not load may be asked for again.
        loading.delete(language)
        throw error
      },
    )
    loading.set(language, pending)
  }
  return pending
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
