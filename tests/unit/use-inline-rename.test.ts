// @vitest-environment jsdom
// Renaming a tab in place, as the Claude sessions and the terminals do it (IDE-197).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { useInlineRename } from '../../src/renderer/src/composables/use-inline-rename'

let host: HTMLElement
const commit = vi.fn()
const focusTab = vi.fn()
let rename: ReturnType<typeof useInlineRename>

beforeEach(() => {
  commit.mockClear()
  focusTab.mockClear()
  host = document.createElement('div')
  document.body.append(host)
  const strip = ref<HTMLElement | null>(null)
  const Strip = defineComponent({
    setup() {
      rename = useInlineRename({ strip, focusTab }, commit)
      return () =>
        h(
          'div',
          { ref: strip },
          rename.renaming.value === null
            ? []
            : [
                h('input', {
                  value: rename.draft.value,
                  onInput: (event: Event) => (rename.draft.value = (event.target as HTMLInputElement).value),
                }),
              ],
        )
    },
  })
  createApp(Strip).mount(host)
})
afterEach(() => host.remove())

const keydown = (key: string, extra: Partial<KeyboardEventInit> = {}): KeyboardEvent =>
  new KeyboardEvent('keydown', { key, cancelable: true, ...extra })

describe('useInlineRename', () => {
  it('shows the field with the old name, selected and focused', async () => {
    await rename.begin('a', 'zsh')
    await nextTick()
    const field = host.querySelector('input')
    expect(rename.renaming.value).toBe('a')
    expect(field?.value).toBe('zsh')
    expect(document.activeElement).toBe(field)
    expect(field?.selectionStart).toBe(0)
    expect(field?.selectionEnd).toBe(3)
  })

  it('keeps the new name on Enter and gives the focus back to the tab', async () => {
    await rename.begin('a', 'zsh')
    rename.draft.value = 'build'
    const event = keydown('Enter')
    await rename.onFieldKeydown(event, 'a', 2)
    expect(event.defaultPrevented).toBe(true)
    expect(commit).toHaveBeenCalledExactlyOnceWith('a', 'build')
    expect(rename.renaming.value).toBeNull()
    expect(focusTab).toHaveBeenCalledWith(2)
  })

  it('drops the new name on Escape', async () => {
    await rename.begin('a', 'zsh')
    rename.draft.value = 'build'
    await rename.onFieldKeydown(keydown('Escape'), 'a', 0)
    expect(commit).not.toHaveBeenCalled()
    expect(rename.renaming.value).toBeNull()
    expect(focusTab).toHaveBeenCalledWith(0)
  })

  it('takes the name once: the blur that comes with removing the field is ignored', async () => {
    await rename.begin('a', 'zsh')
    rename.draft.value = 'build'
    expect(rename.end('a', true)).toBe(true)
    expect(rename.end('a', true)).toBe(false)
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('leaves the keys of an input method and the other keys alone', async () => {
    await rename.begin('a', 'zsh')
    await rename.onFieldKeydown(keydown('Enter', { isComposing: true }), 'a', 0)
    await rename.onFieldKeydown(keydown('x'), 'a', 0)
    expect(rename.renaming.value).toBe('a')
    expect(commit).not.toHaveBeenCalled()
  })
})
