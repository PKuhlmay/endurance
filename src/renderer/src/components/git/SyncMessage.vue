<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { announce } from '../../a11y/announcer'
import { keepFocus } from '../../a11y/focus'
import type { CommitFailure } from '../../stores/git-commit'
import CommitFeedback from './CommitFeedback.vue'

/**
 * What the last push or pull did, above the status bar: why it failed, with git's own words, or
 * that it worked. It is in the top layer, so that the status bar's edge does not cut it off,
 * and it never takes the focus. A notice goes by itself; a failure stays until it is closed.
 */
const props = defineProps<{ failure: CommitFailure | null; notice: string | null }>()
const emit = defineEmits<{ dismiss: [] }>()

const noticeSeconds = 6

const panel = useTemplateRef<HTMLElement>('panel')
let timer: ReturnType<typeof setTimeout> | undefined

/** Whether the pointer or the focus is in the message: it stays then, like any notice should. */
let held = false

function startTimer(): void {
  clearTimeout(timer)
  if (props.failure === null && props.notice !== null && !held) {
    timer = setTimeout(() => emit('dismiss'), noticeSeconds * 1000)
  }
}

function show(): void {
  clearTimeout(timer)
  const element = panel.value
  if (!element) return
  if (props.failure === null && props.notice === null) {
    if (element.matches(':popover-open')) element.hidePopover()
    // The pointer need not say that it left a message that is gone: the next one starts afresh.
    held = false
    return
  }
  if (!element.matches(':popover-open')) element.showPopover()
  startTimer()
}

/** The button that closes the message goes with it: the focus goes to the push or pull chip. */
function dismiss(): void {
  const had = panel.value?.contains(document.activeElement) ?? false
  emit('dismiss')
  if (had) {
    keepFocus(() =>
      document.querySelector<HTMLElement>('[data-testid="git-pull"], [data-testid="git-push"]'),
    )
  }
}

function hold(value: boolean): void {
  held = value
  startTimer()
}

watch(() => [props.failure, props.notice] as const, show, { flush: 'post' })
// The popover is hidden while it is empty, so it cannot be a live region: it is said instead.
watch(
  () => [props.failure, props.notice] as const,
  ([failure, notice]) => {
    if (failure) announce(failure.text, 'assertive')
    else if (notice) announce(notice)
  },
)
// A failure that is already there when the status bar is built again shows at once.
onMounted(show)
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div
    ref="panel"
    popover="manual"
    class="sync-message"
    data-testid="sync-message"
    @pointerenter="hold(true)"
    @pointerleave="hold(false)"
    @focusin="hold(true)"
    @focusout="hold(false)"
  >
    <CommitFeedback quiet :failure="failure" :notice="notice" @dismiss="dismiss" />
  </div>
</template>

<style scoped>
/* Above the status bar, at its left edge, where the buttons are. */
.sync-message {
  position: fixed;
  inset: auto auto calc(var(--statusbar-height) + 6px) 12px;
  box-sizing: border-box;
  width: 440px;
  max-width: calc(100vw - var(--dialog-inset-x));
  margin: 0;
  padding: 10px var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-large);
  box-shadow: var(--shadow-popup);
  color: var(--color-text);
  white-space: normal;
  -webkit-app-region: no-drag;
}
</style>
