<script setup lang="ts">
import { announce } from '../../a11y/announcer'
import { t } from '../../i18n'
import { resizedBy } from './window-size'

/**
 * The way to change the size of a floating window without dragging its corner (IDE-170): a
 * button in its head whose arrow keys move the corner. The window keeps the size as it does after
 * a drag, so whoever listens to its size hears this too.
 */
const props = defineProps<{ window: HTMLElement | null }>()

function onKeydown(event: KeyboardEvent): void {
  const element = props.window
  if (!element || event.altKey || event.ctrlKey || event.metaKey) return
  const box = element.getBoundingClientRect()
  const style = getComputedStyle(element)
  const next = resizedBy(
    event.key,
    event.shiftKey,
    { width: box.width, height: box.height },
    {
      min: { width: parseFloat(style.minWidth) || 0, height: parseFloat(style.minHeight) || 0 },
      max: {
        width: parseFloat(style.maxWidth) || box.width,
        height: parseFloat(style.maxHeight) || box.height,
      },
    },
  )
  // The arrow keys belong to this button either way: they must not scroll the window behind.
  if (event.key.startsWith('Arrow')) event.preventDefault()
  if (next === null) return
  element.style.width = `${Math.round(next.width)}px`
  element.style.height = `${Math.round(next.height)}px`
  announce(t('layout.window.sizeNow', { width: Math.round(next.width), height: Math.round(next.height) }))
}
</script>

<template>
  <button
    type="button"
    class="size"
    data-testid="window-size"
    :aria-label="t('layout.window.size')"
    :aria-description="t('layout.window.sizeHint')"
    :title="t('layout.window.sizeHint')"
    @keydown="onKeydown"
  >
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
      <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />
    </svg>
  </button>
</template>

<style scoped>
.size {
  display: grid;
  place-items: center;
  width: var(--control-height-s);
  height: var(--control-height-s);
  padding: 0;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.size svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.size:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
</style>
