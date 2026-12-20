<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import type { LogCommit } from '../../../../shared/git-log'
import type { Project } from '../../../../shared/projects'
import {
  commitHint,
  commitLabel,
  pushWord,
  relativeTimeText,
  shortId,
  subjectOf,
  type LogInfo,
} from '../../git/log-text'
import { t } from '../../i18n'
import { useGitLogStore, type GitLogProjectState } from '../../stores/git-log'
import { buildGraph } from '../../git/log-graph'
import { rowHeights } from '../../row-heights'
import { everyWhileVisible } from '../../while-visible'
import RefLabels from './RefLabels.vue'

/**
 * The commits of one project. With many commits, only the rows in sight are drawn, and the one
 * with the focus. One row at a time is in the tab order: the arrows move, Enter and Space show
 * the commit's files. More commits are read when the end comes into sight.
 */
const props = defineProps<{
  project: Project
  state: GitLogProjectState
  commits: readonly LogCommit[]
  info: LogInfo
  hasMore: boolean
}>()

const log = useGitLogStore()

/** What "now" is for the times in the rows; it moves on while the list stays open. */
const now = ref(Date.now())
const stopClock = everyWhileVisible(() => {
  now.value = Date.now()
}, 30_000)
onBeforeUnmount(stopClock)

/** Matches the height of `.row` (`--row-height`, see row-heights.ts). */
const rowHeight = rowHeights.list
/** Ref labels in a row; further ones are "+N", so that the row stays one line. */
const maxRefLabels = 3
/** Rows drawn above and below those in sight. */
const overscan = 6
/** More commits are read when this many rows or fewer are left below the sight. */
const readAhead = 10

const viewport = useTemplateRef<HTMLElement>('viewport')
const scrollTop = ref(props.state.scrollTop)
const height = ref(0)
/** The row that is in the tab order. */
const current = ref<string | null>(props.state.detail?.commit ?? null)

const chosen = computed(() => props.state.detail?.commit ?? null)

const currentIndex = computed(() => {
  const index = props.commits.findIndex((commit) => commit.id === current.value)
  return Math.max(index, 0)
})

const drawn = computed(() => {
  const count = props.commits.length
  const first = Math.max(Math.floor(scrollTop.value / rowHeight) - overscan, 0)
  const end = Math.min(Math.ceil((scrollTop.value + height.value) / rowHeight) + overscan, count)
  const indexes: number[] = []
  for (let index = first; index < end; index++) indexes.push(index)
  const kept = currentIndex.value
  // In the order of the list, which is also the order for screen readers.
  if (kept < first) indexes.unshift(kept)
  else if (kept >= end && kept < count) indexes.push(kept)
  return indexes.flatMap((index) => {
    const commit = props.commits[index]
    return commit ? [{ index, commit }] : []
  })
})

function readMoreIfNeeded(): void {
  const below = props.commits.length * rowHeight - (scrollTop.value + height.value)
  if (props.hasMore && below <= readAhead * rowHeight) log.loadMore(props.project.id)
}

/**
 * The commit that was asked for to be in sight, and until when its place is kept. The detail below
 * the list takes its room a moment after the request; the list gets lower, and the row, centered
 * for the old height, may be out of sight then.
 */
let revealed: { commit: string; until: number } | null = null
const settleMs = 1500

/** Scrolls so that the commit is in the middle of what is in sight. */
function centerOn(commit: string): void {
  const element = viewport.value
  const index = props.commits.findIndex((each) => each.id === commit)
  if (!element || index < 0) return
  element.scrollTop = Math.max(index * rowHeight - (element.clientHeight - rowHeight) / 2, 0)
}

let observer: ResizeObserver | undefined
onMounted(() => {
  const element = viewport.value
  if (!element) return
  element.scrollTop = props.state.scrollTop
  observer = new ResizeObserver(() => {
    height.value = element.clientHeight
    if (revealed && Date.now() < revealed.until) centerOn(revealed.commit)
    readMoreIfNeeded()
  })
  observer.observe(element)
  height.value = element.clientHeight
  readMoreIfNeeded()
})
onBeforeUnmount(() => observer?.disconnect())

function onScroll(): void {
  scrollTop.value = viewport.value?.scrollTop ?? 0
  log.setScroll(props.project.id, scrollTop.value)
  readMoreIfNeeded()
}

const rowOf = (id: string): HTMLElement | undefined =>
  [...(viewport.value?.querySelectorAll<HTMLElement>('li') ?? [])].find(
    (row) => row.dataset.id === id,
  )

/** A row beyond what has been read, which the focus goes to when it has been. */
let wanted: number | null = null

/** Draws the row, scrolls it into sight and gives it the focus. */
async function focusRow(index: number): Promise<void> {
  if (index >= props.commits.length && props.hasMore) {
    wanted = index
    log.loadMore(props.project.id)
  }
  const commit = props.commits[Math.min(Math.max(index, 0), props.commits.length - 1)]
  if (!commit) return
  current.value = commit.id
  await nextTick()
  const row = rowOf(commit.id)
  row?.scrollIntoView({ block: 'nearest' })
  row?.focus()
  readMoreIfNeeded()
}

/** New commits on top push the ones below down: what was in sight stays in sight. */
watch(
  () => props.commits,
  async (commits, before) => {
    const element = viewport.value
    const top = scrollTop.value
    if (!element || top === 0) return
    const anchor = before[Math.floor(top / rowHeight)]?.id
    const moved = anchor === undefined ? -1 : commits.findIndex((commit) => commit.id === anchor)
    await nextTick()
    if (moved >= 0) element.scrollTop = moved * rowHeight + (top % rowHeight)
    readMoreIfNeeded()
  },
  { flush: 'pre' },
)

// What has been read may not fill the area yet.
watch(
  () => props.commits.length,
  () => {
    if (wanted !== null && wanted < props.commits.length) {
      const index = wanted
      wanted = null
      void focusRow(index)
    }
    void nextTick(readMoreIfNeeded)
  },
)

/** The store asks for a commit to be in sight, for instance from the blame column (IDE-84). */
watch(
  () => props.state.scrollTo,
  async (target) => {
    if (!target) return
    await nextTick()
    if (!props.commits.some((commit) => commit.id === target.commit)) return
    current.value = target.commit
    revealed = { commit: target.commit, until: Date.now() + settleMs }
    centerOn(target.commit)
  },
)

function choose(commit: LogCommit): void {
  current.value = commit.id
  void log.choose(props.project.id, commit.id)
}

function onKeydown(event: KeyboardEvent, index: number, commit: LogCommit): void {
  if (event.ctrlKey || event.altKey || event.metaKey) return
  const page = Math.max(Math.floor(height.value / rowHeight) - 1, 1)
  switch (event.key) {
    case 'ArrowDown':
      void focusRow(index + 1)
      break
    case 'ArrowUp':
      void focusRow(index - 1)
      break
    case 'PageDown':
      void focusRow(index + page)
      break
    case 'PageUp':
      void focusRow(index - page)
      break
    case 'Home':
      void focusRow(0)
      break
    case 'End':
      void focusRow(props.commits.length - 1)
      break
    case 'Enter':
    case ' ':
      choose(commit)
      break
    case 'Escape':
      if (chosen.value === null) return
      void log.choose(props.project.id, null)
      break
    default:
      return
  }
  event.preventDefault()
}

/** Puts the focus back on the chosen commit, for the detail to hand it over. */
function focusChosen(): void {
  const id = chosen.value ?? current.value
  const index = props.commits.findIndex((commit) => commit.id === id)
  void focusRow(index)
}
defineExpose({ focusChosen })

const dotKind = (commit: LogCommit): 'unpushed' | 'pushed' | 'unknown' => {
  if (!props.info.marked) return 'unknown'
  return commit.unpushed ? 'unpushed' : 'pushed'
}

/** Width of one lane of the graph, and how many lanes are drawn; further ones share the last. */
const laneWidth = 12
const maxColumns = 8
/** Half the height of the dot, plus a gap: the lines stop this far from the dot's centre. */
const dotReach = 5
const colors = 6

const graph = computed(() => buildGraph(props.commits))
const graphWidth = computed(() => Math.min(graph.value.columns, maxColumns) * laneWidth)

const xOf = (column: number): number => Math.min(column, maxColumns - 1) * laneWidth + laneWidth / 2
const colorOf = (color: number): string => `var(--color-graph-${color % colors})`

/** The lines of one row, from the top edge to the bottom edge of it. */
function linesOf(index: number): { d: string; color: string }[] {
  const row = graph.value.rows[index]
  if (!row) return []
  const middle = rowHeight / 2
  const x = xOf(row.column)
  const above = middle - dotReach
  const below = middle + dotReach
  const lines = row.through.map((lane) => ({
    d: `M${xOf(lane.column)} 0V${rowHeight}`,
    color: colorOf(lane.color),
  }))
  if (row.incoming) lines.push({ d: `M${x} 0V${above}`, color: colorOf(row.color) })
  if (row.outgoing) lines.push({ d: `M${x} ${below}V${rowHeight}`, color: colorOf(row.color) })
  for (const lane of row.joins) {
    const from = xOf(lane.column)
    lines.push({ d: `M${from} 0C${from} 6 ${x} 3 ${x} ${above}`, color: colorOf(lane.color) })
  }
  for (const lane of row.forks) {
    const to = xOf(lane.column)
    lines.push({
      d: `M${x} ${below}C${x} ${below + 3} ${to} ${rowHeight - 6} ${to} ${rowHeight}`,
      color: colorOf(lane.color),
    })
  }
  return lines
}

function dotStyle(index: number): Record<string, string> {
  const row = graph.value.rows[index]
  return {
    left: `${xOf(row?.column ?? 0)}px`,
    '--lane': colorOf(row?.color ?? 0),
  }
}
</script>

<template>
  <div
    ref="viewport"
    class="viewport"
    data-testid="git-log-viewport"
    @scroll.passive="onScroll"
  >
    <ul
      class="rows"
      role="listbox"
      :aria-label="t('git.log.commits')"
      :style="{ height: `${commits.length * rowHeight}px` }"
    >
      <li
        v-for="{ index, commit } in drawn"
        :key="commit.id"
        class="row"
        role="option"
        :class="{ 'row--chosen': commit.id === chosen }"
        :style="{ top: `${index * rowHeight}px` }"
        :data-id="commit.id"
        :data-pushed="pushWord(commit, info) ?? 'unknown'"
        :tabindex="index === currentIndex ? 0 : -1"
        :aria-selected="commit.id === chosen"
        :aria-label="commitLabel(commit, info)"
        :aria-posinset="index + 1"
        :aria-setsize="hasMore ? -1 : commits.length"
        :title="commitHint(commit)"
        @focus="current = commit.id"
        @click="choose(commit)"
        @keydown="onKeydown($event, index, commit)"
      >
        <span class="graph" :style="{ width: `${graphWidth}px` }" aria-hidden="true">
          <svg :width="graphWidth" :height="rowHeight">
            <path v-for="(line, at) in linesOf(index)" :key="at" :d="line.d" :stroke="line.color" />
          </svg>
          <span class="dot" :class="`dot--${dotKind(commit)}`" :style="dotStyle(index)" />
        </span>
        <!-- Said by the name of the row for screen readers; the tooltip lists all refs. -->
        <RefLabels
          v-if="commit.refs.length > 0"
          class="row-refs"
          :refs="commit.refs"
          :limit="maxRefLabels"
          aria-hidden="true"
        />
        <span class="subject" data-subject>{{ subjectOf(commit) }}</span>
        <span v-if="commit.parents > 1" class="merge" aria-hidden="true">{{
          t('git.log.merge')
        }}</span>
        <span class="time" aria-hidden="true" data-time-text>{{
          relativeTimeText(commit.time, now)
        }}</span>
        <span class="id" aria-hidden="true" data-id-text>{{ shortId(commit.id) }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.viewport {
  flex: 1 1 0;
  min-height: 56px;
  overflow: hidden auto;
}

.rows {
  position: relative;
  margin: 0;
  padding: 0;
  list-style: none;
  user-select: none;
}

.row {
  position: absolute;
  right: 0;
  left: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  height: var(--row-height);
  padding: 0 var(--space-3);
  /* Cut, not run into the next row, if a style sheet of the user asks for more line height (IDE-175). */
  overflow: hidden;
  white-space: nowrap;
  cursor: pointer;
}

.row:hover {
  background: var(--color-hover);
}

.row--chosen {
  background: var(--color-selection);
  box-shadow: var(--mark-chosen-bar);
}

.row:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

/* The lines of the history in front of the subject; the dot stands on its lane. */
.graph {
  position: relative;
  flex: none;
  height: var(--row-height);
}

.graph svg {
  display: block;
}

.graph path {
  fill: none;
  stroke-width: 1.6;
}

/* Filled: not pushed yet. A ring: pushed. A short bar: not known. */
.dot {
  position: absolute;
  top: 50%;
  box-sizing: border-box;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  transform: translate(-50%, -50%);
}

.dot--unpushed {
  background: var(--color-accent);
}

.dot--pushed {
  border: 2px solid var(--lane);
}

.dot--unknown {
  height: 2px;
  border-radius: 1px;
  background: var(--color-text-muted);
  opacity: 0.6;
}

.row-refs {
  max-width: 60%;
}

.subject {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.merge {
  flex: none;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.time {
  flex: none;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.id {
  flex: none;
  color: var(--color-text-muted);
  font-family: var(--font-code);
  font-size: var(--font-size-small);
}
</style>
