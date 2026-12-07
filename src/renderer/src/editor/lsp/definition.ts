import { LSPPlugin } from '@codemirror/lsp-client'
import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import type { Location, LocationLink, Position, Range } from './types'
import { mainKey, mainKeyName } from '../../platform'

/** The place that a definition is at: where the name of it is, not the whole declaration. */
export interface Target {
  uri: string
  range: Range
}

/**
 * The answer to `textDocument/definition` as a list of places. The editor asks for links
 * (`linkSupport`), and a link has two ranges: `targetRange` is the whole declaration, which
 * would put the cursor at the start of `export function …`, and `targetSelectionRange` is the
 * name, which is where the cursor belongs. A plain `Location` is used as it is.
 */
export function targetsOf(answer: Location | Location[] | LocationLink[] | null): Target[] {
  if (!answer) return []
  const list: (Location | LocationLink)[] = Array.isArray(answer) ? answer : [answer]
  return list.map((entry) =>
    'targetUri' in entry
      ? { uri: entry.targetUri, range: entry.targetSelectionRange }
      : { uri: entry.uri, range: entry.range },
  )
}

type Ask = <Result>(method: string, params: object) => Promise<Result>

/**
 * A declaration file of the project itself, such as `.nuxt/types/imports.d.ts`: generated, so
 * nobody wants to land in it. A `.d.ts` of a package is what one asked for and stays.
 */
export const isProjectDeclaration = (uri: string): boolean =>
  uri.endsWith('.d.ts') && !uri.includes('/node_modules/')

/**
 * Where the symbol is defined. Generated declarations are dropped when a source is among the
 * answers. When every answer is one (a Nuxt auto-import is declared in
 * `.nuxt/types/imports.d.ts`), the TypeScript server is asked once more for the
 * source (`typescript.goToSourceDefinition`); its answer is used if it has a place that is not
 * itself such a declaration. Any other server, or a failed request, leaves the first answer.
 */
export async function definitionTargets(ask: Ask, uri: string, position: Position): Promise<Target[]> {
  const targets = targetsOf(
    await ask<Location | Location[] | LocationLink[] | null>('textDocument/definition', {
      textDocument: { uri },
      position,
    }),
  )
  const real = targets.filter((target) => !isProjectDeclaration(target.uri))
  // A source among the answers is the place; the generated declaration beside it is not.
  if (real.length > 0) return real
  if (targets.length === 0) return targets
  try {
    const sources = targetsOf(
      await ask<Location[] | null>('workspace/executeCommand', {
        command: 'typescript.goToSourceDefinition',
        arguments: [uri, position],
      }),
    ).filter((target) => !isProjectDeclaration(target.uri))
    return sources.length > 0 ? sources : targets
  } catch {
    return targets
  }
}

/** Asks the server where the symbol at `pos` is defined. */
export async function requestDefinition(view: EditorView, pos: number): Promise<Target[]> {
  const plugin = LSPPlugin.get(view)
  const capabilities = plugin?.client.serverCapabilities
  if (!plugin || (capabilities && !capabilities.definitionProvider)) return []
  plugin.client.sync()
  const client = plugin.client
  return definitionTargets(
    (method, params) => client.request(method, params),
    plugin.uri,
    plugin.toPosition(pos),
  )
}

interface Word {
  from: number
  to: number
}

const setLink = StateEffect.define<Word | null>()
const mark = Decoration.mark({ class: 'cm-definition-link' })

/** The word under the pointer while ⌘ is held, which a click goes to the definition of. */
const link = StateField.define<Word | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setLink)) return effect.value
    return value && transaction.docChanged ? null : value
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value): DecorationSet =>
      value ? Decoration.set([mark.range(value.from, value.to)]) : Decoration.none,
    ),
})

/**
 * ⌘-click goes to the definition, and holding ⌘ over a name underlines it so that one sees it
 * can be clicked. `go` is told where to look.
 */
export function definitionByClick(go: (view: EditorView, pos: number) => void): Extension {
  const pointers = new WeakMap<EditorView, { x: number; y: number }>()

  function show(view: EditorView, pointer: { x: number; y: number } | undefined): void {
    const pos = pointer ? view.posAtCoords(pointer, false) : null
    const word = pos === null ? null : view.state.wordAt(pos)
    const current = view.state.field(link)
    if (!word) {
      if (current) view.dispatch({ effects: setLink.of(null) })
      return
    }
    if (current?.from === word.from && current.to === word.to) return
    view.dispatch({ effects: setLink.of({ from: word.from, to: word.to }) })
  }

  const clear = (view: EditorView): void => show(view, undefined)

  return [
    link,
    EditorView.baseTheme({
      '.cm-definition-link': { textDecoration: 'underline', cursor: 'pointer' },
    }),
    EditorView.domEventHandlers({
      mousemove(event, view) {
        pointers.set(view, { x: event.clientX, y: event.clientY })
        if (mainKey(event)) show(view, pointers.get(view))
        else if (view.state.field(link)) clear(view)
      },
      mouseleave: (_event, view) => clear(view),
      keydown(event, view) {
        if (event.key === mainKeyName()) show(view, pointers.get(view))
      },
      keyup(event, view) {
        if (event.key === mainKeyName()) clear(view)
      },
      blur: (_event, view) => clear(view),
      mousedown(event, view) {
        if (event.button !== 0 || !mainKey(event) || event.shiftKey || event.altKey) return false
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
        if (pos === null || !view.state.wordAt(pos)) return false
        event.preventDefault()
        go(view, pos)
        return true
      },
    }),
  ]
}
