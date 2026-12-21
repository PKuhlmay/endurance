/**
 * What the editor does with the answers of a language server beyond errors: completion, info
 * on hover, go to definition (⌘B, ⌘-click), find usages (⌥F7) and rename (⇧F6). The keys are
 * those of WebStorm; what the mouse shows on hover is also reachable by key: F1 shows the info at
 * the cursor, F8 / ⇧F8 go to the next / previous problem and show its text (IDE-170). The list of
 * all keys is `shared/shortcuts.ts`. Everything that reaches outside of the editor view (other files, the
 * sidebar, writing files) is `CodeActions`, which the store of the project provides.
 */
import type { Language } from '@codemirror/language'
import { hoverTooltips, type LSPClientExtension } from '@codemirror/lsp-client'
import { Prec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { serverCompletions } from './completion'
import { closeInfo, nextProblem, previousProblem, showInfoAtCursor } from './cursor-info'
import { definitionByClick } from './definition'
import { renameBox, type RenameTarget } from './rename-box'

export interface CodeActions {
  /** Goes to where the name at `pos` is defined, in this or another file. */
  goToDefinition(view: EditorView, pos: number): void
  /** Returns to where the last jump to a definition started (IDE-196). */
  goBack(): void
  /** Lists where the name at the cursor is used, in the sidebar. */
  findUsages(view: EditorView): void
  /** Renames what `target` is the name of, in all files. */
  rename(view: EditorView, target: RenameTarget, newName: string): void
}

/** Tooltips and the list of completions are set in the size of the code, not smaller. */
const tooltipTheme = EditorView.theme({
  '.cm-tooltip': {
    fontFamily: 'var(--font-ui)',
    fontSize: 'var(--font-size-editor)',
    backgroundColor: 'var(--color-surface)',
    color: 'var(--color-text)',
    border: '1px solid var(--color-line-strong)',
    borderRadius: 'var(--radius)',
    boxShadow: 'var(--shadow-tooltip)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    fontFamily: 'var(--font-code)',
    fontSize: 'var(--font-size-editor)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--color-selection)',
    color: 'var(--color-text)',
  },
  '.cm-completionDetail': { color: 'var(--color-text-muted)', fontStyle: 'normal' },
  '.cm-completionInfo': { fontSize: 'var(--font-size-editor)', maxWidth: '40em' },
  '.cm-lsp-documentation': { padding: '4px 8px', lineHeight: '1.45' },
  '.cm-lsp-documentation pre': {
    margin: '2px 0',
    fontFamily: 'var(--font-code)',
    fontSize: 'var(--font-size-editor)',
    whiteSpace: 'pre-wrap',
  },
  '.cm-lsp-documentation code': { fontFamily: 'var(--font-code)' },
  '.cm-lsp-hover-tooltip': { maxWidth: '50em', maxHeight: '24em', overflow: 'auto' },
  '.cm-lsp-link': { color: 'var(--color-accent)' },
  '.cm-rename-box': { padding: '4px' },
  '.cm-rename-box input': {
    width: '16em',
    minHeight: 'var(--control-height)',
    padding: '0 var(--space-2)',
    border: '1px solid var(--color-line-strong)',
    borderRadius: 'var(--radius-small)',
    fontFamily: 'var(--font-code)',
    fontSize: 'var(--font-size-editor)',
    color: 'inherit',
    backgroundColor: 'var(--color-surface)',
  },
  '.cm-rename-box input:focus-visible': {
    outline: '2px solid var(--color-accent)',
    outlineOffset: '-1px',
  },
})

/**
 * The pack of JavaScript and TypeScript, once it is there. It is no part of the page that is shown
 * first (IDE-186): the first file in one of these languages loads it, and the docs of a server
 * are looked at after that. Asked for before, the first doc shows its code unhighlighted.
 */
let javascriptPack: typeof import('@codemirror/lang-javascript') | null = null

/** The languages that code in the docs of a server is highlighted as. */
export function highlightLanguage(name: string): Language | null {
  if (!javascriptPack) {
    import('@codemirror/lang-javascript').then(
      (pack) => (javascriptPack = pack),
      (cause: unknown) => console.error(cause),
    )
    return null
  }
  switch (name.toLowerCase()) {
    case 'ts':
    case 'typescript':
      return javascriptPack.typescriptLanguage
    case 'js':
    case 'javascript':
      return javascriptPack.javascriptLanguage
    default:
      return null
  }
}

/** The extensions for the client of a server, which the editor gets with every file it takes. */
export function codeFeatures(actions: CodeActions): LSPClientExtension[] {
  const rename = renameBox((view, target, newName) => actions.rename(view, target, newName))
  return [
    serverCompletions(),
    {
      // Links tell the range of the name, not only that of the whole declaration.
      clientCapabilities: { textDocument: { definition: { linkSupport: true } } },
      editorExtension: [
        tooltipTheme,
        hoverTooltips(),
        rename.extension,
        definitionByClick((view, pos) => actions.goToDefinition(view, pos)),
        // ⌥⌘← on a Mac, Alt+← elsewhere. There it is the cursor's move by syntax in the default
        // keys, so this binding goes before them (IDE-196).
        Prec.high(
          keymap.of([
            {
              key: 'Mod-Alt-ArrowLeft',
              win: 'Alt-ArrowLeft',
              linux: 'Alt-ArrowLeft',
              preventDefault: true,
              run: () => {
                actions.goBack()
                return true
              },
            },
          ]),
        ),
        keymap.of([
          {
            key: 'Mod-b',
            preventDefault: true,
            run: (view) => {
              actions.goToDefinition(view, view.state.selection.main.head)
              return true
            },
          },
          {
            key: 'Alt-F7',
            preventDefault: true,
            run: (view) => {
              actions.findUsages(view)
              return true
            },
          },
          { key: 'Shift-F6', preventDefault: true, run: rename.command },
          // What only the mouse showed (IDE-170): info at the cursor, and the problems one by one.
          { key: 'F1', preventDefault: true, run: showInfoAtCursor },
          { key: 'F8', run: nextProblem },
          { key: 'Shift-F8', run: previousProblem },
          { key: 'Escape', run: closeInfo },
        ]),
      ],
    },
  ]
}
