<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  useTemplateRef,
  watch,
  type CSSProperties,
} from 'vue'
import { t } from '../../i18n'
import { isCloseOf, isInnermost, isOutside } from '../../modal'
import WindowSizeButton from './WindowSizeButton.vue'

/**
 * A window that floats above the workbench without taking room from it: a modal dialog with a
 * title, a close button and the default slot as its content. Escape, the close button and a
 * click outside close it, and the focus returns to where it was. What runs below goes on.
 * The parent places it with `anchor` (fixed position) and unmounts it when `close` is emitted.
 *
 * A `pinnable` window has a pin in its head. Pinned, it is not modal: nothing is dimmed or
 * blocked, a click outside does nothing, and Escape closes it only with the focus inside. The
 * parent keeps the state (`pinned`) and hears `pin` when the pin is pressed.
 */
const props = defineProps<{
  title: string
  /** A muted line of text beside the title, such as a count. */
  subtitle?: string
  /** The `data-testid` of the dialog. */
  testid: string
  /** Where it sits: `left`, `right`, `top` and `bottom` in CSS pixels, as inline style. */
  anchor: CSSProperties
  /** Width in pixels; it never gets wider than the window. */
  width: number
  /** Height in pixels; without it the window is as high as its content, up to the window. */
  height?: number
  /** Whether a handle at the bottom right resizes it; `resized` tells the new size. */
  resizable?: boolean
  /** Whether the head has a pin that keeps the window open beside the work. */
  pinnable?: boolean
  /** Whether it is pinned; only counts for a `pinnable` window. */
  pinned?: boolean
}>()
const emit = defineEmits<{
  close: []
  resized: [width: number, height: number]
  /** The pin was pressed; `pinned` is the state it asks for. */
  pin: [pinned: boolean]
}>()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const pin = useTemplateRef<HTMLButtonElement>('pin')
/** Whether the window is open beside the work instead of as a modal dialog. */
const floating = computed(() => props.pinnable === true && props.pinned === true)
const titleId = `floating-window-${props.testid}`

let closed = false
/** Closes the window and gives the focus back; removing the dialog alone would not. */
function close(): void {
  if (closed) return
  closed = true
  dialog.value?.close()
  emit('close')
}
defineExpose({ close })

// Chromium reports a closed dialog a moment later.
function onClose(event: Event): void {
  if (isCloseOf(event.target, dialog.value)) close()
}

/**
 * A press on the backdrop has the dialog as its target, and so has one on the dialog's border
 * and on its resize handle. Only a press outside of the dialog's rectangle is a click outside.
 */
function onMouseDown(event: MouseEvent): void {
  const element = dialog.value
  if (event.target !== element || !element) return
  if (!isOutside(element.getBoundingClientRect(), event.clientX, event.clientY)) {
    // On the border, where the resize handle is: the size changes while the button is held.
    holding = true
    return
  }
  if (!floating.value) close()
}

// The size the user has set, told once: the browser also changes it when the window of the app
// shrinks (the dialog is clamped to it), and that is not what the user wants to keep (IDE-153).
let holding = false
let told: { width: number; height: number } | null = null
function reportSize(): void {
  const element = dialog.value
  if (!element || !told) return
  const now = element.getBoundingClientRect()
  if (Math.round(now.width) === Math.round(told.width) && Math.round(now.height) === Math.round(told.height)) {
    return
  }
  told = now
  emit('resized', Math.round(now.width), Math.round(now.height))
}
function onRelease(): void {
  if (!holding) return
  holding = false
  reportSize()
}

/**
 * A modal dialog answers to Escape with `cancel`. A pinned one is not modal and gets the key
 * only: it closes if the focus is in it, not in a dialog inside of it, and nobody used the key.
 */
function onEscape(event: KeyboardEvent): void {
  if (!floating.value || event.defaultPrevented || !isInnermost(event.target, dialog.value)) return
  event.preventDefault()
  close()
}

const present = (element: HTMLDialogElement): void =>
  floating.value ? element.show() : element.showModal()

// Modal and not modal are two ways to open the same dialog, so it is closed and opened again.
// Chromium reports that close a moment later, when the dialog is open again: `isCloseOf` knows
// that for old news, so neither `onClose` nor `close` hears of it and the parent does not unmount.
watch(floating, async () => {
  const element = dialog.value
  if (!element?.open) return
  const pressed = document.activeElement === pin.value
  element.close()
  present(element)
  // Pressing the pin must not cost the keyboard its place.
  if (pressed) {
    await nextTick()
    pin.value?.focus()
  }
})

let observer: ResizeObserver | undefined
onMounted(() => {
  const element = dialog.value
  if (!element) return
  present(element)
  if (!props.resizable) return
  // The size it was given is not news; only a change while the user holds the handle is told.
  told = element.getBoundingClientRect()
  observer = new ResizeObserver(() => {
    if (holding) reportSize()
  })
  observer.observe(element)
  window.addEventListener('mouseup', onRelease, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('mouseup', onRelease, true)
  observer?.disconnect()
  dialog.value?.close()
})
</script>

<template>
  <!-- In the body: a window that is not modal would sit in the stacking context of its parent. -->
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="floating-window"
      :class="{ 'floating-window--resizable': resizable }"
      :data-testid="testid"
      :aria-labelledby="titleId"
      :style="{ ...anchor, width: `${width}px`, ...(height ? { height: `${height}px` } : {}) }"
      @cancel.prevent="close"
      @close="onClose"
      @mousedown="onMouseDown"
      @keydown.esc="onEscape"
    >
      <header class="head">
        <h2 :id="titleId">{{ title }}</h2>
        <span v-if="subtitle" class="subtitle" data-testid="window-subtitle">{{ subtitle }}</span>
        <span class="actions">
          <WindowSizeButton v-if="resizable" :window="dialog" />
          <button
            v-if="pinnable"
            ref="pin"
            type="button"
            class="pin"
            :aria-label="t('layout.window.pin')"
            :title="floating ? t('layout.window.unpinTitle') : t('layout.window.pinTitle')"
            :aria-pressed="floating"
            @click="emit('pin', !floating)"
          >
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Z" />
              <path d="M12 14v7" />
            </svg>
          </button>
          <button type="button" class="close" @click="close">{{ t('common.close') }}</button>
        </span>
      </header>
      <div class="body">
        <slot />
      </div>
      <!-- Stays at the bottom while the body scrolls. -->
      <footer v-if="$slots.footer" class="foot">
        <slot name="footer" />
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped>
.floating-window {
  position: fixed;
  /* Over the areas of the workbench while the window is pinned; a modal one is in the top layer. */
  z-index: var(--z-floating);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  max-width: calc(100vw - var(--dialog-inset-x));
  max-height: calc(100vh - var(--dialog-inset-y));
  margin: 0;
  padding: 0;
  overflow: hidden;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-large);
  box-shadow: var(--shadow-popup);
  color: var(--color-text);
  font-size: var(--font-size-ui);
  /* The status bar does not wrap; the dialog would inherit that from it. */
  white-space: normal;
  -webkit-app-region: no-drag;
}

/* The browser draws the handle at the bottom right; `overflow` is hidden already. */
.floating-window--resizable {
  min-width: 360px;
  min-height: 240px;
  resize: both;
}

/* A dialog that is not open must not show, whatever `display` says. */
.floating-window:not([open]) {
  display: none;
}

.floating-window::backdrop {
  background: var(--color-scrim-soft);
}

.head {
  display: flex;
  flex: none;
  align-items: baseline;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4) var(--space-2);
}

.subtitle {
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

h2 {
  margin: 0;
  font-size: var(--font-size-ui);
  font-weight: 600;
}

.body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  /* Reserve the scrollbar's space up front, so content does not shift once it scrolls. */
  scrollbar-gutter: stable;
  padding: 0 var(--space-4) 14px;
}

.foot {
  flex: none;
  padding: var(--space-2) var(--space-4) 10px;
  background: var(--color-surface);
  border-top: 1px solid var(--color-line);
}

.close {
  min-height: 26px;
  padding: 0 10px;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
  font-size: var(--font-size-small);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.actions {
  display: flex;
  align-items: center;
  gap: var(--space-15);
  /* Pushes the buttons to the right edge, whatever is beside the title. */
  margin-left: auto;
}

.pin {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  color: var(--color-text-secondary);
  cursor: pointer;
}

.pin svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.pin[aria-pressed='true'] {
  background: var(--color-selection);
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.close:focus-visible,
.pin:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
</style>
