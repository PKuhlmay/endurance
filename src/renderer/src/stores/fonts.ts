import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { fontSizeLimits, type SavedFontSizes } from '../../../shared/state'

/** What a font size can be set for: the editor, and every terminal and Claude session. */
export type FontTarget = 'editor' | 'terminal'

const clamp = (size: number): number =>
  Math.min(Math.max(Math.round(size), fontSizeLimits.min), fontSizeLimits.max)

/**
 * The font sizes of the editor and of the terminals (IDE-175), in CSS pixels. State to keep
 * across restarts (`fonts` in `state.json`). The editor follows `--font-size-editor`, which this
 * store sets on the page; a terminal reads `sizes.terminal` itself (`terminal/xterm-display.ts`).
 */
export const useFontsStore = defineStore('fonts', () => {
  const sizes = ref<SavedFontSizes>({
    editor: fontSizeLimits.default,
    terminal: fontSizeLimits.default,
  })

  /** Steps of one pixel, from the current size and within the limits. Returns the new size. */
  function change(target: FontTarget, steps: number): number {
    sizes.value = { ...sizes.value, [target]: clamp(sizes.value[target] + steps) }
    return sizes.value[target]
  }

  function reset(target: FontTarget): number {
    sizes.value = { ...sizes.value, [target]: fontSizeLimits.default }
    return fontSizeLimits.default
  }

  /** Takes over what was saved. A value that is not a number is left at the default. */
  function take(saved: SavedFontSizes): void {
    const size = (value: number): number =>
      Number.isFinite(value) ? clamp(value) : fontSizeLimits.default
    sizes.value = { editor: size(saved.editor), terminal: size(saved.terminal) }
  }

  // The editor's size is a custom property: the theme, the line height and the popups follow it.
  watch(
    () => sizes.value.editor,
    (size) => {
      // The unit tests run without a page, or with a stand-in for one.
      if (typeof document !== 'undefined') {
        document.documentElement?.style.setProperty('--font-size-editor', `${size}px`)
      }
    },
    { immediate: true },
  )

  return { sizes: computed(() => sizes.value), change, reset, take }
})
