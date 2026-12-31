<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch,
} from 'vue'
import { keepFocus } from '../../a11y/focus'
import { t } from '../../i18n'
import { useProcessesStore } from '../../stores/processes'

// Loaded when it is first opened, not before the first paint (IDE-186).
const ProcessPopover = defineAsyncComponent(() => import('./ProcessPopover.vue'))

/**
 * What runs in the project in front, in the title bar beside the search field, with a button that
 * stops it (IDE-206). A click on the name lists what runs in all open projects.
 */
const store = useProcessesStore()
onMounted(() => store.start())
onBeforeUnmount(() => store.end())

const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const open = ref(false)
const right = ref(0)
watch(open, (isOpen) => store.showDetail(isOpen))

const front = computed(() => store.front)
const name = computed(() =>
  front.value.kind === 'running'
    ? front.value.process.name
    : front.value.kind === 'crashed'
      ? front.value.script.name
      : null,
)
const more = computed(() =>
  front.value.kind === 'running' || front.value.kind === 'crashed' ? front.value.more : 0,
)
const processState = computed(() =>
  front.value.kind === 'running' ? front.value.process.state : null,
)

const label = computed(() => {
  switch (front.value.kind) {
    case 'none':
      return t('processes.none')
    case 'others':
      return t('processes.open.count', { count: front.value.count })
    case 'crashed':
      return t('processes.open.crashed', { name: front.value.script.name })
    case 'running':
      return front.value.more > 0
        ? t('processes.open.namedMore', { name: front.value.process.name, more: front.value.more })
        : t('processes.open.named', { name: front.value.process.name })
  }
  return ''
})
const stopLabel = computed(() =>
  t(processState.value === 'stuck' ? 'processes.force.named' : 'processes.stop.named', {
    name: name.value ?? '',
  }),
)

function show(): void {
  if (open.value) return
  const edge = trigger.value?.parentElement?.getBoundingClientRect().right ?? window.innerWidth
  right.value = Math.max(8, window.innerWidth - edge)
  open.value = true
}

function stop(): void {
  if (front.value.kind !== 'running' || processState.value === 'ending') return
  void store.stop(front.value.process, processState.value === 'stuck').then(() => {
    // Nobody sees the reason up here, but the list shows it.
    if (store.error !== null) show()
  })
}

function restart(): void {
  if (front.value.kind !== 'crashed') return
  const { projectId, terminalId } = front.value.script
  void store.restart(projectId, terminalId)
}

// The button beside the name goes with the process: the focus stays here.
watch(
  () => front.value.kind,
  () => keepFocus(() => trigger.value),
)

async function jump(projectId: string, terminalId: string): Promise<void> {
  // The list has given the focus back; the terminal takes it once the project is in front.
  await nextTick()
  store.jump(projectId, terminalId)
}
</script>

<template>
  <!-- Gives way before the project tabs do: it gets narrower until only the symbol is left. -->
  <div class="room" :class="{ 'room--named': name !== null }">
    <div class="processes" :class="`processes--${front.kind}`" data-testid="processes">
      <button
        ref="trigger"
        type="button"
        class="open"
        data-testid="processes-open"
        aria-haspopup="dialog"
        :aria-label="label"
        :title="label"
        @click="show"
      >
        <span
          v-if="name !== null"
          class="mark"
          :class="{ 'mark--crashed': front.kind === 'crashed', 'mark--ending': processState !== 'running' }"
        />
        <svg class="symbol" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M1.5 8.5h3l2-5.5 3 10 2-4.5h3" />
        </svg>
        <span v-if="name !== null" class="name" data-testid="processes-name">{{ name }}</span>
        <span v-if="more > 0" class="more">{{ t('processes.more', { count: more }) }}</span>
        <span v-if="store.count > 0" class="count" data-testid="processes-count">{{ store.count }}</span>
        <svg v-if="name !== null" class="chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
        </svg>
      </button>
      <button
        v-if="front.kind === 'running'"
        type="button"
        class="act act--stop"
        data-testid="processes-stop"
        :aria-label="stopLabel"
        :title="stopLabel"
        :aria-disabled="processState === 'ending'"
        @click="stop"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path v-if="processState === 'stuck'" d="m4 4 8 8m0-8-8 8" />
          <rect v-else class="solid" x="3.5" y="3.5" width="9" height="9" rx="1.5" />
        </svg>
      </button>
      <button
        v-else-if="front.kind === 'crashed'"
        type="button"
        class="act"
        data-testid="processes-restart"
        :aria-label="t('processes.restart.named', { name: name ?? '' })"
        :title="t('processes.restart.named', { name: name ?? '' })"
        @click="restart"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M13 8a5 5 0 1 1-1.6-3.7M13 2v3h-3" />
        </svg>
      </button>
    </div>
  </div>
  <Teleport to="body">
    <ProcessPopover v-if="open" :right="right" @close="open = false" @jump="jump" />
  </Teleport>
</template>

<style scoped>
/*
 * The room the title bar gives. Its shrink factor makes it give way before the search field and
 * the project tabs, and what is in it follows its width.
 */
.room {
  container-type: inline-size;
  display: flex;
  flex: 0 1000 60px;
  align-items: center;
  align-self: center;
  justify-content: flex-end;
  min-width: 60px;
  height: var(--control-height);
}

.room--named {
  flex-basis: 240px;
}

.processes {
  display: flex;
  min-width: 0;
  max-width: 100%;
  height: var(--control-height);
  border: 1px solid transparent;
  border-radius: var(--radius);
}

.processes--running,
.processes--crashed,
.processes--others {
  background: var(--color-surface);
  border-color: var(--color-line-strong);
}

.open {
  display: flex;
  align-items: center;
  gap: var(--space-15);
  min-width: 0;
  padding: 0 var(--space-2);
  border-radius: calc(var(--radius) - 1px);
  white-space: nowrap;
}

.open:hover,
.act:hover:not([aria-disabled='true']) {
  background: var(--color-hover);
}

.open:focus-visible,
.act:focus-visible {
  outline-offset: var(--focus-offset-inset);
}

.mark {
  flex: none;
  width: 8px;
  height: 8px;
  background: var(--color-run);
  border-radius: 50%;
}

.mark--ending {
  background: var(--color-text-muted);
}

/* Another shape too: the colour alone does not say it. */
.mark--crashed {
  background: var(--color-error);
  border-radius: 1px;
}

svg {
  flex: none;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.symbol {
  color: var(--color-text-muted);
}

.processes--others .symbol {
  color: var(--color-run);
}

.name {
  min-width: 0;
  overflow: hidden;
  font-family: var(--font-code);
  font-size: var(--font-size-small);
  text-overflow: ellipsis;
}

.more,
.count {
  flex: none;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  font-variant-numeric: tabular-nums;
}

.chevron {
  width: 10px;
  height: 10px;
  color: var(--color-text-muted);
}

.act {
  display: grid;
  flex: none;
  place-items: center;
  width: 28px;
  border-left: 1px solid var(--color-line);
  border-radius: 0 calc(var(--radius) - 1px) calc(var(--radius) - 1px) 0;
}

.act--stop {
  color: var(--color-error);
}

.act[aria-disabled='true'] {
  opacity: 0.4;
  cursor: default;
}

.solid {
  fill: currentColor;
  stroke: none;
}

/* With the name there, the mark says that something runs, and the number is behind it. */
.room--named .symbol,
.room--named .count {
  display: none;
}

/* Too narrow for a name: the symbol and the number. */
@container (width < 130px) {
  .room--named :is(.symbol, .count) {
    display: block;
  }

  .room--named :is(.mark, .name, .more, .chevron, .act) {
    display: none;
  }

  .processes--running .symbol {
    color: var(--color-run);
  }

  .processes--crashed .symbol {
    color: var(--color-error);
  }
}
</style>
