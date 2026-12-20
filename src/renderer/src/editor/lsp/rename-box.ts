import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { showTooltip, type Command, type EditorView, type Tooltip } from '@codemirror/view'
import { t } from '../../i18n'

/** The word that a rename starts from, and its name. */
export interface RenameTarget {
  from: number
  to: number
  name: string
}

const open = StateEffect.define<RenameTarget>()
const close = StateEffect.define<null>()

/**
 * A small input at the word, filled with its name (⇧F6). Enter hands the new name to `submit`,
 * Escape and a click elsewhere close it. The word is not touched: the server decides what
 * changes, and where.
 */
export function renameBox(submit: (view: EditorView, target: RenameTarget, newName: string) => void): {
  command: Command
  extension: Extension
} {
  function tooltipFor(target: RenameTarget): Tooltip {
    return {
      pos: target.from,
      above: false,
      strictSide: true,
      arrow: false,
      create(view) {
        const dom = document.createElement('div')
        dom.className = 'cm-rename-box'
        const input = document.createElement('input')
        input.type = 'text'
        input.value = target.name
        input.spellcheck = false
        input.autocomplete = 'off'
        input.setAttribute('aria-label', t('code.renameBox.label'))
        input.title = t('code.renameBox.hint')
        let finished = false
        const finish = (): void => {
          if (finished) return
          finished = true
          view.dispatch({ effects: close.of(null) })
          view.focus()
        }
        input.addEventListener('keydown', (event) => {
          if (event.isComposing) return
          if (event.key === 'Enter') {
            event.preventDefault()
            const name = input.value.trim()
            finish()
            if (name !== '' && name !== target.name) submit(view, target, name)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            finish()
          }
          event.stopPropagation()
        })
        // A click elsewhere ends it; the editor has the focus again after Enter and Escape.
        input.addEventListener('blur', () => {
          if (finished) return
          finished = true
          // Also fires when the view takes the box away while it updates: not the time to dispatch.
          queueMicrotask(() => {
            if (view.dom.isConnected) view.dispatch({ effects: close.of(null) })
          })
        })
        dom.append(input)
        return {
          dom,
          mount() {
            input.focus()
            input.select()
          },
        }
      },
    }
  }

  const field = StateField.define<Tooltip | null>({
    create: () => null,
    update(value, transaction) {
      for (const effect of transaction.effects) {
        if (effect.is(open)) return tooltipFor(effect.value)
        if (effect.is(close)) return null
      }
      // The place that it is for has moved.
      return value && transaction.docChanged ? null : value
    },
    provide: (self) => showTooltip.from(self),
  })

  return {
    command: (view) => {
      const word = view.state.wordAt(view.state.selection.main.head)
      if (!word) return false
      view.dispatch({
        effects: open.of({
          from: word.from,
          to: word.to,
          name: view.state.sliceDoc(word.from, word.to),
        }),
      })
      return true
    },
    extension: field,
  }
}
