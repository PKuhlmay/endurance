<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { t } from '../../i18n'
import { isCloseOf, isOutside } from '../../modal'
import { useUsageStore } from '../../stores/usage'
import {
  areaPaths,
  axisMax,
  linePaths,
  type ChartBox,
  type ChartScale,
  type ChartShape,
} from '../../usage/chart'
import { formatCpu, formatMemory, memoryFootnote } from '../../usage/format'
import { historyGapMs, historyWindowMs, type HistoryPoint } from '../../usage/history'
import UsageChart from './UsageChart.vue'

/**
 * Where the memory and the CPU of the app go: the last ten minutes as two charts, and the
 * biggest processes of the app's tree. A modal dialog above the status bar, like the branch
 * list; Esc and a click outside close it.
 */
defineProps<{
  /** The distance from the right edge of the window, where the dialog ends. */
  right: number
}>()
const emit = defineEmits<{ close: [] }>()

const store = useUsageStore()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')

const box: ChartBox = { width: 300, height: 64 }

const history = computed(() => store.history)
const scaleFor = (max: number): ChartScale => ({
  max,
  box,
  windowMs: historyWindowMs,
  endAt: history.value.at(-1)?.at ?? 0,
  gapMs: historyGapMs,
})

const memoryMax = computed(() => axisMax(history.value.map((point) => point.total), 1))
const cpuMax = computed(() => axisMax(history.value.map((point) => point.cpu), 1))

const stack: { tone: ChartShape['tone']; lower: (p: HistoryPoint) => number; upper: (p: HistoryPoint) => number }[] = [
  { tone: 'main', lower: () => 0, upper: (p) => p.main },
  { tone: 'electron', lower: (p) => p.main, upper: (p) => p.main + p.electron },
  { tone: 'programs', lower: (p) => p.main + p.electron, upper: (p) => p.main + p.electron + p.programs },
]

const memoryAreas = computed<ChartShape[]>(() =>
  stack.flatMap(({ tone, lower, upper }) =>
    areaPaths(history.value, lower, upper, scaleFor(memoryMax.value)).map((d) => ({ d, tone })),
  ),
)
const cpuAreas = computed<ChartShape[]>(() =>
  areaPaths(history.value, () => 0, (p) => p.cpu, scaleFor(cpuMax.value)).map((d) => ({
    d,
    tone: 'cpu',
  })),
)
const cpuLines = computed<ChartShape[]>(() =>
  linePaths(history.value, (p) => p.cpu, scaleFor(cpuMax.value)).map((d) => ({ d, tone: 'cpu' })),
)

const usage = computed(() => store.usage)
const groups = computed(() =>
  usage.value
    ? [
        { tone: 'main', name: t('usage.group.main'), part: usage.value.main },
        { tone: 'electron', name: t('usage.group.electron'), part: usage.value.electron },
        { tone: 'programs', name: t('usage.group.programs'), part: usage.value.programs },
      ]
    : [],
)

const memoryLabel = computed(() =>
  t('usage.popover.memoryChart', {
    now: formatMemory(usage.value?.total.memoryBytes ?? 0),
    max: formatMemory(memoryMax.value),
  }),
)
const cpuLabel = computed(() =>
  t('usage.popover.cpuChart', {
    now: formatCpu(usage.value?.total.cpuPercent ?? 0),
    max: formatCpu(cpuMax.value),
  }),
)

let closed = false
function close(): void {
  if (closed) return
  closed = true
  // Gives the focus back to where it was, which removing the dialog would not do.
  dialog.value?.close()
  emit('close')
}

/**
 * A press on the backdrop has the dialog as its target, and so has one on its scroll bar and its
 * border. Only a press outside of the dialog's rectangle is a click outside.
 */
function onMouseDown(event: MouseEvent): void {
  const element = dialog.value
  if (!element || event.target !== element) return
  if (isOutside(element.getBoundingClientRect(), event.clientX, event.clientY)) close()
}

// Chromium reports a closed dialog a moment later.
function onClose(event: Event): void {
  if (isCloseOf(event.target, dialog.value)) close()
}

onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog
    ref="dialog"
    class="usage-popover"
    data-testid="usage-popover"
    aria-labelledby="usage-popover-title"
    :style="{ right: `${right}px` }"
    @cancel.prevent="close"
    @close="onClose"
    @mousedown="onMouseDown"
  >
    <div class="content">
      <header class="head">
        <h2 id="usage-popover-title">{{ t('usage.popover.title') }}</h2>
        <button type="button" class="close" @click="close">{{ t('common.close') }}</button>
      </header>

      <template v-if="usage">
        <section class="block" aria-labelledby="usage-memory-title">
          <div class="line">
            <h3 id="usage-memory-title">{{ t('usage.popover.memory') }}</h3>
            <strong class="value" data-testid="usage-memory-now">{{ formatMemory(usage.total.memoryBytes) }}</strong>
          </div>
          <div class="chart-wrap">
            <UsageChart :box="box" :areas="memoryAreas" :lines="[]" :label="memoryLabel" data-testid="usage-memory-chart" />
            <span class="max">{{ t('usage.popover.max', { value: formatMemory(memoryMax) }) }}</span>
          </div>
          <div class="axis">
            <span>{{ t('usage.popover.tenMinutesAgo') }}</span><span>{{ t('usage.popover.now') }}</span>
          </div>
          <ul class="legend" :aria-label="t('usage.popover.split')">
            <li v-for="group in groups" :key="group.tone">
              <span :class="['swatch', group.tone]" aria-hidden="true"></span>
              <span class="name">{{ group.name }}</span>
              <span class="number">{{ formatMemory(group.part.memoryBytes) }}</span>
            </li>
          </ul>
        </section>

        <section class="block" aria-labelledby="usage-cpu-title">
          <div class="line">
            <h3 id="usage-cpu-title">{{ t('usage.popover.cpu') }}</h3>
            <strong class="value">{{ formatCpu(usage.total.cpuPercent) }}</strong>
          </div>
          <div class="chart-wrap">
            <UsageChart :box="box" :areas="cpuAreas" :lines="cpuLines" :label="cpuLabel" data-testid="usage-cpu-chart" />
            <span class="max">{{ t('usage.popover.max', { value: formatCpu(cpuMax) }) }}</span>
          </div>
          <div class="axis">
            <span>{{ t('usage.popover.tenMinutesAgo') }}</span><span>{{ t('usage.popover.now') }}</span>
          </div>
        </section>

        <section class="block" aria-labelledby="usage-processes-title">
          <h3 id="usage-processes-title">{{ t('usage.popover.biggest') }}</h3>
          <table class="processes" data-testid="usage-processes">
            <thead>
              <tr>
                <th scope="col">{{ t('usage.popover.process') }}</th>
                <th scope="col" class="number">{{ t('usage.popover.memory') }}</th>
                <th scope="col" class="number">{{ t('usage.popover.cpu') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="entry in usage.processes" :key="entry.pid" data-testid="usage-process">
                <td class="name" :title="`PID ${entry.pid}`">{{ entry.name }}</td>
                <td class="number">{{ formatMemory(entry.memoryBytes) }}</td>
                <td class="number">{{ formatCpu(entry.cpuPercent) }}</td>
              </tr>
              <tr v-if="usage.others.processes > 0" class="rest">
                <td class="name">{{ t('usage.othersProcesses', { count: usage.others.processes }) }}</td>
                <td class="number">{{ formatMemory(usage.others.memoryBytes) }}</td>
                <td class="number">{{ formatCpu(usage.others.cpuPercent) }}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <p class="note" data-testid="usage-note">{{ memoryFootnote(usage.memoryBasis) }}</p>
      </template>
      <p v-else class="note" role="status">{{ t('usage.popover.empty') }}</p>
    </div>
  </dialog>
</template>

<style scoped>
/* Above the status bar, ending where the usage item ends. */
.usage-popover {
  position: fixed;
  top: auto;
  bottom: calc(var(--statusbar-height) + 6px);
  left: auto;
  box-sizing: border-box;
  width: 440px;
  max-width: calc(100vw - var(--dialog-inset-x));
  max-height: calc(100vh - var(--dialog-inset-y));
  margin: 0;
  padding: 0;
  overflow: auto;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-large);
  box-shadow: var(--shadow-popup);
  color: var(--color-text);
  font-size: var(--font-size-ui);
  font-variant-numeric: tabular-nums;
  /* The status bar does not wrap; the dialog inherits that from it. */
  white-space: normal;
  -webkit-app-region: no-drag;
}

.usage-popover::backdrop {
  background: var(--color-scrim-soft);
}

.content {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: var(--space-3) var(--space-4) 14px;
}

.head,
.line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
}

h2,
h3 {
  margin: 0;
  font-size: var(--font-size-ui);
  font-weight: 600;
}

.value {
  font-size: var(--font-size-heading);
  font-weight: 600;
}

.block {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.chart-wrap {
  position: relative;
  margin-top: var(--space-05);
}

.max {
  position: absolute;
  top: 2px;
  left: 6px;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.axis {
  display: flex;
  justify-content: space-between;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.legend {
  display: flex;
  flex-direction: column;
  gap: var(--space-05);
  margin: var(--space-1) 0 0;
  padding: 0;
  list-style: none;
}

.legend li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.swatch {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 2px;
}

.swatch.main {
  background: var(--color-chart-1);
}

.swatch.electron {
  background: var(--color-chart-2);
}

.swatch.programs {
  background: var(--color-chart-3);
}

.name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.number {
  text-align: right;
  white-space: nowrap;
}

.processes {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}

.processes th {
  padding: var(--space-05) 0 var(--space-1);
  border-bottom: 1px solid var(--color-line);
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  font-weight: 500;
  text-align: left;
}

.processes th.number {
  text-align: right;
}

.processes td {
  height: var(--row-height);
  padding: 0;
}

.processes th:nth-child(2),
.processes td:nth-child(2) {
  width: 84px;
}

.processes th:nth-child(3),
.processes td:nth-child(3) {
  width: 56px;
}

.processes td.name {
  display: table-cell;
  max-width: 0;
}

.rest td {
  color: var(--color-text-muted);
}

.note {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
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

.close:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
</style>
