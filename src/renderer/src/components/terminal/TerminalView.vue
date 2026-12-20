<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import type { TerminalDisplay } from '../../terminal/display'

/**
 * Puts one terminal on the page and keeps its size that of this box. Fills the next positioned
 * ancestor. `shown` says whether the user can see it: only then it is fitted and uses WebGL. A right
 * click does nothing here: the menu of text fields (IDE-196) would cut from a shell.
 */
const props = defineProps<{
  display: TerminalDisplay
  shown: boolean
}>()

const host = useTemplateRef<HTMLElement>('host')
let observer: ResizeObserver | undefined
let frame = 0
let gone = false

async function update(): Promise<void> {
  if (!props.shown) {
    props.display.setShown(false)
    return
  }
  // The box is only displayed, and can only be measured, from the next tick on.
  await nextTick()
  const container = host.value
  if (gone || !props.shown || !container) return
  // Waits for the fonts the first time.
  await props.display.mount(container)
  if (!gone && props.shown) props.display.setShown(true)
}
watch(
  () => props.shown,
  () => void update(),
)

onMounted(() => {
  observer = new ResizeObserver(() => {
    // Not within the notification, which a resize of the terminal would feed again.
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => props.display.fit())
  })
  if (host.value) observer.observe(host.value)
  void update()
})
onBeforeUnmount(() => {
  gone = true
  observer?.disconnect()
  cancelAnimationFrame(frame)
  props.display.setShown(false)
})
</script>

<template>
  <div v-show="shown" class="terminal-view" @contextmenu.prevent>
    <!-- No padding here: the terminal takes its size from this box. -->
    <div ref="host" class="terminal-host" />
  </div>
</template>

<style scoped>
.terminal-view {
  position: absolute;
  inset: 0;
  padding: var(--space-15) 0 var(--space-1) 14px;
  background: var(--color-surface);
}

/* A frame on top of the terminal says which area has the keys (IDE-174). */
.terminal-view:focus-within::after {
  position: absolute;
  inset: 0;
  z-index: var(--z-raised);
  border: 2px solid var(--color-accent);
  content: '';
  pointer-events: none;
}

.terminal-host {
  width: 100%;
  height: 100%;
  overflow: hidden;
}
</style>
