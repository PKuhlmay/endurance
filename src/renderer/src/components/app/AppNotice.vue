<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { announce } from '../../a11y/announcer'
import { t } from '../../i18n'
import type { NoticeKind } from './notice'

/**
 * The one way to tell the user that something happened, next to what caused it (IDE-195): a text,
 * its kind, an optional "Details" with what git, Node or a language server said, an optional
 * action in the default slot, and a way out. Every message of the app that is not a dialog goes
 * through here, so that they look the same, are dismissed the same way and are read out once.
 */
const props = withDefaults(
  defineProps<{
    text: string
    kind?: NoticeKind
    /** The raw text of the tool behind the failure; selectable, behind "Details". */
    details?: string | null
    /** The details are open from the start: for what the user needs to read, a hook's output. */
    detailsOpen?: boolean
    /** The × that dismisses the notice; a notice that ends by itself or by what it asks for goes without. */
    dismissible?: boolean
    /** When dismissing does more than hide the notice, the button says what it does instead of ×. */
    dismissLabel?: string
    /** Says the text to a screen reader when it appears or changes: see `announce` and the architecture notes. */
    announced?: boolean
    /** One line for the status bar; the whole text opens on demand and can be copied. */
    compact?: boolean
    /** A notice that goes by itself, after this many ms, unless the pointer or the focus is on it. */
    autoDismissMs?: number
  }>(),
  {
    kind: 'information',
    details: null,
    detailsOpen: false,
    dismissible: true,
    dismissLabel: undefined,
    announced: true,
    compact: false,
    autoDismissMs: 0,
  },
)
const emit = defineEmits<{ dismiss: [] }>()

const root = useTemplateRef<HTMLElement>('root')
const kindLabel = computed(() => t(`common.notice.${props.kind}`))

/** Whether the element can be seen: a notice of a project behind the one in front stays silent. */
function isShown(element: HTMLElement): boolean {
  return typeof element.checkVisibility !== 'function' || element.checkVisibility()
}

function say(): void {
  if (!props.announced || props.text === '') return
  if (root.value && !isShown(root.value)) return
  announce(props.text, props.kind === 'error' ? 'assertive' : 'polite')
}
onMounted(say)
watch(() => [props.text, props.kind], say)

// A note that goes by itself waits while somebody looks at it or reaches for it.
let timer: ReturnType<typeof setTimeout> | undefined
const held = ref(false)
function arm(): void {
  clearTimeout(timer)
  if (props.autoDismissMs > 0 && !held.value) {
    timer = setTimeout(() => emit('dismiss'), props.autoDismissMs)
  }
}
function hold(on: boolean): void {
  held.value = on
  arm()
}
onMounted(arm)
watch(() => [props.text, props.autoDismissMs], arm)
onBeforeUnmount(() => clearTimeout(timer))

/** The whole text of a compact notice, opened over the status bar. */
const open = ref(false)
const copied = ref(false)
const more = useTemplateRef<HTMLButtonElement>('more')
const full = useTemplateRef<HTMLElement>('full')

/** Opens the text with the focus on it, or closes it with the focus back on the button. */
async function toggle(): Promise<void> {
  open.value = !open.value
  await nextTick()
  if (open.value) full.value?.querySelector<HTMLElement>('p')?.focus()
  else more.value?.focus()
}
async function copy(): Promise<void> {
  const text = props.details ? `${props.text}\n${props.details}` : props.text
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    announce(t('common.notice.copied'))
  } catch (error) {
    console.error(error)
  }
}
watch(
  () => props.text,
  () => {
    open.value = false
    copied.value = false
  },
)
</script>

<template>
  <div
    ref="root"
    class="notice"
    :class="[`notice--${kind}`, { 'notice--compact': compact }]"
    data-testid="notice"
    :data-notice="kind"
    @pointerenter="hold(true)"
    @pointerleave="hold(false)"
    @focusin="hold(true)"
    @focusout="hold(false)"
  >
    <div class="main">
      <!-- The kind goes into the text, not into a name of the box: `aria-describedby` on a field that points here reads it too. -->
      <span class="visually-hidden">{{ kindLabel }}: </span>
      <p class="text" :title="compact ? text : undefined">{{ text }}</p>
      <details v-if="details && !compact" class="details" :open="detailsOpen">
        <summary>{{ t('common.details') }}</summary>
        <pre tabindex="0" data-testid="notice-details">{{ details }}</pre>
      </details>
    </div>
    <div v-if="$slots.default" class="actions"><slot /></div>
    <button
      v-if="compact"
      ref="more"
      type="button"
      class="plain"
      :aria-expanded="open"
      :aria-label="t('common.notice.showAll')"
      :title="t('common.notice.showAll')"
      @click="toggle"
    >
      …
    </button>
    <!-- Out of the status bar, which cuts off whatever is larger than itself. -->
    <Teleport v-if="compact && open" to="body">
      <div
        ref="full"
        class="full"
        role="group"
        :aria-label="kindLabel"
        data-testid="notice-full"
        @keydown.esc.stop="toggle"
      >
        <p tabindex="0">{{ text }}</p>
        <pre v-if="details" tabindex="0">{{ details }}</pre>
        <div class="full-actions">
          <button type="button" class="push" @click="copy">
            {{ copied ? t('common.notice.copied') : t('common.copy') }}
          </button>
          <button type="button" class="push" @click="toggle">{{ t('common.close') }}</button>
        </div>
      </div>
    </Teleport>
    <button
      v-if="dismissible"
      type="button"
      :class="dismissLabel ? 'push' : 'plain'"
      :aria-label="dismissLabel ?? t('common.notice.dismiss')"
      :title="dismissLabel ?? t('common.notice.dismiss')"
      data-testid="notice-dismiss"
      @click="emit('dismiss')"
    >
      {{ dismissLabel ?? '×' }}
    </button>
  </div>
</template>

<style scoped>
.notice {
  position: relative;
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-2) var(--space-3);
  background: var(--color-info-surface);
  border-bottom: 1px solid var(--color-line);
  color: var(--color-info);
  user-select: text;
}

.notice--warning {
  background: var(--color-waiting-surface);
  color: var(--color-waiting);
}

.notice--error {
  background: var(--color-error-surface);
  color: var(--color-error);
}

.main {
  /* Small, so that the × stays beside the text in a narrow column and only the actions wrap. */
  flex: 1 1 8em;
  min-width: 0;
}

.text {
  margin: 0;
  /* A long path or a pasted error must not widen the column. */
  overflow-wrap: anywhere;
  /* A text of several lines (what a copy kept, what a push said) keeps them. */
  white-space: pre-line;
}

.details {
  margin-top: var(--space-1);
}

summary {
  cursor: pointer;
}

summary:focus-visible,
pre:focus-visible,
p:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

pre {
  max-height: 9em;
  margin: var(--space-1) 0 0;
  overflow: auto;
  font-family: var(--font-code);
  font-size: var(--font-size-small);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

button,
.actions :slotted(button) {
  flex: none;
  font: inherit;
  cursor: pointer;
}

button:focus-visible,
.actions :slotted(button:focus-visible) {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

/* The × and the three dots: no frame, the color of the text. */
.plain {
  min-width: var(--control-height-s);
  min-height: var(--control-height-s);
  padding: 0 var(--space-1);
  background: none;
  border: 0;
  border-radius: var(--radius-small);
  color: inherit;
}

.plain:hover {
  background: var(--color-hover);
}

/* A button with a word on it, in the ground color of the app so that it stays readable. */
.push,
.actions :slotted(button) {
  min-height: var(--control-height);
  padding: 0 var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  color: var(--color-text);
  font-weight: 500;
  white-space: nowrap;
}

/* In the status bar: one line, no frame; the whole text is one click away. */
.notice--compact {
  flex-wrap: nowrap;
  gap: var(--space-1);
  min-width: 0;
  padding: 0;
  background: none;
  border: 0;
}

.notice--compact .main {
  flex: 0 1 auto;
}

.notice--compact .text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Above the status bar, which is where a compact notice lives. */
.full {
  position: fixed;
  right: var(--space-3);
  bottom: calc(var(--statusbar-height) + var(--space-1));
  z-index: var(--z-floating);
  user-select: text;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  width: max-content;
  max-width: min(480px, 90vw);
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius);
  color: var(--color-text);
  box-shadow: var(--shadow-popup);
}

.full p {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

.full-actions {
  display: flex;
  gap: var(--space-2);
}
</style>
