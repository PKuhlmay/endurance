<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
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
    return
  }
  if (!element.matches(':popover-open')) element.showPopover()
  startTimer()
}

function hold(value: boolean): void {
  held = value
  startTimer()
}

watch(() => [props.failure, props.notice] as const, show, { flush: 'post' })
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
    <CommitFeedback :failure="failure" :notice="notice" @dismiss="emit('dismiss')" />
  </div>
</template>

<style scoped>
/* Above the status bar, at its left edge, where the buttons are. */
.sync-message {
  position: fixed;
  inset: auto auto calc(var(--statusbar-height) + 6px) 12px;
  box-sizing: border-box;
  width: 440px;
  max-width: calc(100vw - 24px);
  margin: 0;
  padding: 10px 12px;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: 10px;
  box-shadow: var(--shadow-popup);
  color: var(--color-text);
  white-space: normal;
  -webkit-app-region: no-drag;
}
</style>
