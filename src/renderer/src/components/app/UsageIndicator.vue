<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch,
} from 'vue'
import { useUsageStore } from '../../stores/usage'
import { usageLabel, usageTooltip } from '../../usage/format'

// Loaded when it is first opened, not before the first paint (IDE-186).
const UsagePopover = defineAsyncComponent(() => import('./UsagePopover.vue'))

/**
 * Memory and CPU of the whole app, at the far right of the status bar. A click opens the
 * history and the biggest processes above it.
 */
const store = useUsageStore()
onMounted(() => store.start())
onBeforeUnmount(() => store.stop())

const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const open = ref(false)
const right = ref(0)
watch(open, (isOpen) => store.showDetail(isOpen))

const label = computed(() => (store.usage ? usageLabel(store.usage.total) : ''))
const tooltip = computed(() => (store.usage ? usageTooltip(store.usage) : ''))

function show(): void {
  if (!store.usage || open.value) return
  const edge = trigger.value?.getBoundingClientRect().right ?? window.innerWidth
  right.value = Math.max(8, window.innerWidth - edge)
  open.value = true
}
</script>

<template>
  <!-- Empty until the first sample, but with its width: the items beside it must not move. -->
  <button
    ref="trigger"
    type="button"
    class="usage"
    data-testid="usage"
    :title="tooltip"
    :disabled="!store.usage"
    aria-haspopup="dialog"
    @click="show"
  >
    {{ label }}
  </button>
  <UsagePopover v-if="open" :right="right" @close="open = false" />
</template>

<style scoped>
.usage {
  /* Wide enough for "1023 MB · 100 % CPU" and "12,0 GB · 100 % CPU". */
  min-width: calc(20ch + 12px);
  min-height: var(--control-height-xs);
  /* The padding is taken back, so that the text stays where it was. */
  margin: 0 -6px;
  padding: 0 var(--space-15);
  background: none;
  border: 0;
  border-radius: var(--radius-small);
  color: inherit;
  font: inherit;
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
  cursor: pointer;
}

.usage:disabled {
  cursor: default;
}

.usage:hover:not(:disabled) {
  background: var(--color-selection);
}

.usage:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}
</style>
