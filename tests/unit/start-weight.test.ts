import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import config, { onlyWoff2 } from '../../electron.vite.config'

/*
 * What the page has to load and run before it can show the first window (IDE-186). The numbers
 * are in docs/architecture.md; these tests keep them from growing back unnoticed.
 */

const root = resolve(import.meta.dirname, '../..')
const renderer = join(root, 'src/renderer/src')

function filesBelow(folder: string, endings: string[]): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return filesBelow(path, endings)
    return endings.some((ending) => entry.name.endsWith(ending)) ? [path] : []
  })
}

/** The places that `import … from '…'` takes in, not `import type`, and not `import('…')`. */
function staticImports(file: string): string[] {
  const source = readFileSync(file, 'utf8')
  return [...source.matchAll(/^import\s+(type\s+)?[^'"]*?\s*from\s+['"]([^'"]+)['"]/gm)]
    .filter((match) => match[1] === undefined)
    .map((match) => match[2] ?? '')
}

describe('the script of the page', () => {
  it('is minified', () => {
    expect(typeof config).toBe('object')
    const { renderer: page } = config as { renderer?: { build?: { minify?: unknown } } }
    expect(page?.build?.minify).toBe(true)
  })

  /**
   * What the page needs for the first window is the only thing that goes into its script. Per
   * line: what is loaded on demand, how its import is spelled, and the files that are the
   * on-demand part themselves and may import it.
   */
  const loadedOnDemand = [
    ['the Jira window', /\/JiraWindow\.vue$/, []],
    ['the window of the worktrees', /\/WorktreesWindow\.vue$/, []],
    ['the window of the sessions', /\/SessionsWindow\.vue$/, []],
    ['the popover of the usage', /\/UsagePopover\.vue$/, []],
    ['the Markdown preview', /\/MarkdownPreview\.vue$/, []],
    ['the Markdown renderer', /\/editor\/markdown$/, ['components/editor/MarkdownPreview.vue']],
    ['markdown-it', /^markdown-it$/, ['editor/markdown.ts']],
    ['DOMPurify', /^dompurify$/, ['editor/markdown.ts']],
    ['the comparison view', /\/DiffEditors\.vue$/, []],
    ['the WebGL addon of the terminal', /^@xterm\/addon-webgl$/, []],
    // The packs of css, json and sass stay in: the theme scopes a color to them.
    [
      'the packs of the languages',
      /^@codemirror\/(lang-(html|javascript|markdown|python|vue)|legacy-modes\/.*)$/,
      [],
    ],
  ] as const

  it.each(loadedOnDemand)('does not hold %s', (_what, pattern, owners) => {
    const holders = filesBelow(renderer, ['.ts', '.vue'])
      .filter((file) => staticImports(file).some((target) => pattern.test(target)))
      .map((file) => relative(renderer, file).replaceAll('\\', '/'))
      .filter((file) => !owners.some((owner) => file === owner))
    expect(holders).toEqual([])
  })
})

describe('the fonts in the build', () => {
  it('are woff2 files only', () => {
    const files = readdirSync(join(renderer, 'assets/fonts'))
    expect(files.filter((name) => !name.endsWith('.woff2'))).toEqual([])
    expect(readFileSync(join(renderer, 'styles/fonts.css'), 'utf8')).not.toMatch(
      /url\([^)]*\.(ttf|woff)['"]?\)/,
    )
  })

  it('leave out the .woff that fontsource lists after every .woff2', () => {
    // As the package writes it.
    const both =
      "url(./files/ibm-plex-sans-latin-400-normal.woff2) format('woff2'), url(./files/ibm-plex-sans-latin-400-normal.woff) format('woff')"
    const only = "url(./files/ibm-plex-sans-latin-400-normal.woff2) format('woff2')"
    const fontFace = { type: 'atrule', name: 'font-face' }
    const read = (value: string, parent: { type: string; name?: string }): string => {
      const declaration = { value, parent }
      expect(onlyWoff2, 'the plugin exists').toBeDefined()
      onlyWoff2.Declaration.src(declaration)
      return declaration.value
    }

    expect(read(both, fontFace)).toBe(only)
    // A font that is only a .woff2 stays, and so does a `src` of another rule.
    expect(read(only, fontFace)).toBe(only)
    expect(read(both, { type: 'rule' })).toBe(both)
  })
})
