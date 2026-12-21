<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { placeTip, tipTextOf, type TipPlace } from './focus-tip'

/**
 * The tooltip of the keyboard (IDE-176). A `title` shows to the mouse only: the name of a button
 * that is a symbol, the full path of a cut-off one. When the keyboard moves the focus to an
 * element with a title, this shows the same text, and takes it away with the focus or Escape.
 * Screen readers have the title already, as name or description: the tip is for the eye.
 */
const tip = ref<{ text: string; place: TipPlace } | null>(null)
const element = useTemplateRef<HTMLElement>('tip')

function hide(): void {
  if (tip.value === null) return
  element.value?.hidePopover()
  tip.value = null
}

function onFocusIn(event: FocusEvent): void {
  hide()
  const target = event.target
  if (!(target instanceof HTMLElement) || !target.matches(':focus-visible')) return
  const text = tipTextOf(target)
  if (text === null) return
  tip.value = {
    text,
    place: placeTip(target.getBoundingClientRect(), {
      width: window.innerWidth,
      height: window.innerHeight,
    }),
  }
  // In the top layer, so that a modal dialog does not cover it.
  void nextTick(() => element.value?.showPopover())
}

/**
 * Escape takes the tip away (WCAG 1.4.13) and is passed on: the window or dialog around the
 * focused button still closes with it, as it did before there was a tip.
 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') hide()
}

onMounted(() => {
  document.addEventListener('focusin', onFocusIn)
  document.addEventListener('focusout', hide)
  document.addEventListener('keydown', onKeydown, true)
  document.addEventListener('pointerdown', hide, true)
  window.addEventListener('resize', hide)
})
onBeforeUnmount(() => {
  document.removeEventListener('focusin', onFocusIn)
  document.removeEventListener('focusout', hide)
  document.removeEventListener('keydown', onKeydown, true)
  document.removeEventListener('pointerdown', hide, true)
  window.removeEventListener('resize', hide)
})
</script>

<template>
  <div
    v-if="tip"
    ref="tip"
    class="focus-tip"
    popover="manual"
    aria-hidden="true"
    data-testid="focus-tip"
    :style="{
      left: `${tip.place.left}px`,
      top: tip.place.top === undefined ? 'auto' : `${tip.place.top}px`,
      bottom: tip.place.bottom === undefined ? 'auto' : `${tip.place.bottom}px`,
    }"
  >
    {{ tip.text }}
  </div>
</template>

<style scoped>
.focus-tip {
  position: fixed;
  inset: auto;
  max-width: 360px;
  margin: 0;
  padding: var(--space-1) var(--space-2);
  overflow: hidden;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius);
  box-shadow: var(--shadow-tooltip);
  color: var(--color-text);
  font-size: var(--font-size-small);
  overflow-wrap: anywhere;
  pointer-events: none;
}
</style>
