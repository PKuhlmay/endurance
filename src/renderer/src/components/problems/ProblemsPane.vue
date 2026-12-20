<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { baseName, folderPart } from '../../../../shared/paths'
import type { Project } from '../../../../shared/projects'
import {
  countProblems,
  relativePath,
  rowKeys,
  summaryText,
  type FileReport,
  type Problem,
  type ProblemFilter,
  type Severity,
} from '../../problems/problems'
import { t } from '../../i18n'
import { useEditorStore } from '../../stores/editor'
import { useProblemsStore } from '../../stores/problems'
import { useProjectsStore } from '../../stores/projects'
import { useSearchStore } from '../../stores/search'

/**
 * The errors and warnings that the language servers reported for one project, grouped by file.
 * It takes the place of the file tree in the left column. Arrow keys move between the entries,
 * a click or Enter jumps to the place in the editor.
 */
const props = defineProps<{ project: Project }>()

/** No more entries than this are drawn (IDE-184); the summary counts all of them. */
const maxDrawn = 1000

const problems = useProblemsStore()
const editor = useEditorStore()
const projects = useProjectsStore()
const search = useSearchStore()
const list = useTemplateRef<HTMLElement>('list')
const filterBar = useTemplateRef<HTMLElement>('filterBar')

const files = computed(() => problems.visibleFilesOf(props.project.id))
const filter = computed(() => problems.stateOf(props.project.id)?.filter ?? 'all')
/** The pane stays mounted for every project: nothing is drawn while it cannot be seen. */
const shown = computed(
  () =>
    projects.activeId === props.project.id && search.stateOf(props.project.id)?.view === 'problems',
)
const summary = computed(() =>
  shown.value ? summaryText(countProblems(files.value), files.value.length) : '',
)

const drawn = computed(() => {
  let index = 0
  const groups = []
  if (shown.value) {
    for (const file of files.value) {
      if (index >= maxDrawn) break
      const path = relativePath(props.project.root, file.path)
      const problemsOfFile = file.problems.slice(0, maxDrawn - index)
      const keys = rowKeys(problemsOfFile)
      groups.push({
        file,
        name: baseName(path),
        folder: folderPart(path),
        path,
        // How many the file has, also when not all of them are drawn.
        count: file.problems.length,
        rows: problemsOfFile.map((problem, at) => ({
          problem,
          index: index++,
          key: keys[at] ?? String(index),
        })),
      })
    }
  }
  return { groups, count: index }
})
/** The entries that are drawn: what the keys move through. */
const total = computed(() => drawn.value.count)
const limited = computed(
  () => shown.value && files.value.reduce((sum, each) => sum + each.problems.length, 0) > maxDrawn,
)

const filters = computed((): readonly { value: ProblemFilter; label: string }[] => [
  { value: 'all', label: t('problems.filter.all') },
  { value: 'errors', label: t('problems.filter.errors') },
])

const severityWord = (severity: Severity): string => t(`problems.severity.${severity}`)

/** The one entry that Tab reaches; the arrow keys move from there. */
const current = ref(0)
watch(total, (count) => (current.value = Math.min(current.value, Math.max(count - 1, 0))))

const buttons = (): HTMLElement[] => [...(list.value?.querySelectorAll('button') ?? [])]

function focusEntry(index: number): void {
  const button = buttons()[index]
  if (!button) return
  current.value = index
  button.focus()
}

function focusFilter(): void {
  filterBar.value?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
}

function onFilterKeydown(event: KeyboardEvent): void {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key !== 'ArrowDown') return
  event.preventDefault()
  focusEntry(current.value)
}

function onEntryKeydown(event: KeyboardEvent, index: number): void {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key === 'Escape' || (event.key === 'ArrowUp' && index === 0)) focusFilter()
  else if (event.key === 'ArrowUp') focusEntry(index - 1)
  else if (event.key === 'ArrowDown') focusEntry(index + 1)
  else if (event.key === 'Home') focusEntry(0)
  else if (event.key === 'End') focusEntry(total.value - 1)
  else return
  event.preventDefault()
}

function jump(file: FileReport, { line, column, length }: Problem, index: number): void {
  current.value = index
  editor.showFile(props.project.id, file.path, { line, column, length })
}

const origin = ({ source, code }: Problem): string =>
  [source, code].filter((part) => part !== null).join(' ')

const label = (problem: Problem): string => {
  const from = origin(problem)
  const values = {
    severity: severityWord(problem.severity),
    line: String(problem.line),
    column: String(problem.column),
    message: problem.message,
  }
  return from
    ? t('problems.entry.labelFrom', { ...values, origin: from })
    : t('problems.entry.label', values)
}
</script>

<template>
  <div class="panel-header">{{ t('problems.title') }}</div>
  <div class="problems" role="region" :aria-label="t('problems.region')">
    <div
      ref="filterBar"
      class="filter"
      role="group"
      :aria-label="t('problems.filter.label')"
      @keydown="onFilterKeydown"
    >
      <button
        v-for="option in filters"
        :key="option.value"
        type="button"
        :aria-pressed="filter === option.value"
        :data-testid="`problem-filter-${option.value}`"
        @click="problems.setFilter(project.id, option.value)"
      >
        {{ option.label }}
      </button>
    </div>
    <p class="summary" role="status" data-testid="problem-summary">{{ summary }}</p>
    <p v-if="files.length === 0" class="empty" data-testid="problem-empty">
      {{ t('problems.empty') }}
    </p>
    <div ref="list" class="results" data-testid="problem-list">
      <section v-for="group in drawn.groups" :key="group.file.path" :aria-label="group.path">
        <h3 :title="group.path" data-testid="problem-file">
          <span class="name">{{ group.name }}</span>
          <span class="folder">{{ group.folder }}</span>
          <span
            v-if="!group.file.live"
            class="stale"
            :title="t('problems.stale.hint')"
            >{{ t('problems.stale.label') }}</span
          >
          <span class="count">{{ group.count }}</span>
        </h3>
        <ul>
          <li v-for="{ problem, index, key } in group.rows" :key="key">
            <button
              type="button"
              class="problem"
              :class="{ 'problem--current': index === current }"
              :tabindex="index === current ? 0 : -1"
              :aria-label="label(problem)"
              :data-severity="problem.severity"
              data-testid="problem"
              @focus="current = index"
              @click="jump(group.file, problem, index)"
              @keydown="onEntryKeydown($event, index)"
            >
              <svg
                class="icon"
                :class="`icon--${problem.severity}`"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <template v-if="problem.severity === 'error'">
                  <circle cx="8" cy="8" r="6.5" />
                  <path d="m5.5 5.5 5 5m0-5-5 5" />
                </template>
                <template v-else-if="problem.severity === 'warning'">
                  <path d="M8 2 14.5 13.5h-13z" />
                  <path d="M8 6.5v3.2M8 11.6v.1" />
                </template>
                <template v-else>
                  <circle cx="8" cy="8" r="6.5" />
                  <path d="M8 7.2v4M8 4.7v.1" />
                </template>
              </svg>
              <span class="body">
                <span class="message">{{ problem.message }}</span>
                <span class="meta"
                  >{{ problem.line }}:{{ problem.column }}<template v-if="origin(problem)"> · {{ origin(problem) }}</template></span
                >
              </span>
            </button>
          </li>
        </ul>
      </section>
    </div>
    <p v-if="limited" class="limited" data-testid="problem-limited">
      {{ t('problems.limited', { count: maxDrawn }) }}
    </p>
    <p class="hint">
      {{ t('problems.hint') }}
    </p>
  </div>
</template>

<style scoped>
.problems {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

p {
  margin: 0;
}

.filter {
  display: flex;
  flex-shrink: 0;
  gap: var(--space-1);
  padding: 0 var(--space-2);
}

.filter button {
  min-height: 26px;
  white-space: nowrap;
  padding: 0 10px;
  background: none;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius);
  color: var(--color-text-secondary);
  font: inherit;
  cursor: pointer;
}

.filter button:hover {
  background: var(--color-hover);
}

.filter button[aria-pressed='true'] {
  background: var(--color-selection);
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.filter button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

.summary,
.empty {
  flex-shrink: 0;
  padding: var(--space-15) var(--space-3) 0;
  color: var(--color-text-muted);
}

.summary:empty {
  padding: 0;
}

.empty {
  padding-top: var(--space-3);
  color: var(--color-text-secondary);
}

.limited,
.hint {
  flex-shrink: 0;
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--color-line);
  color: var(--color-text-muted);
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.results {
  flex: 1;
  min-height: 0;
  margin-top: var(--space-15);
  overflow: auto;
}

h3 {
  display: flex;
  align-items: baseline;
  gap: var(--space-15);
  margin: 0;
  padding: var(--space-1) var(--space-3);
  font: inherit;
  white-space: nowrap;
}

.name {
  flex: none;
  max-width: 70%;
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
}

.folder {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-muted);
  text-overflow: ellipsis;
}

.stale,
.count {
  flex: none;
  color: var(--color-text-muted);
}

.stale {
  font-style: italic;
}

.problem {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  width: 100%;
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-5);
  background: none;
  border: 0;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.problem:hover {
  background: var(--color-rail);
}

.problem--current,
.problem--current:hover {
  background: var(--color-hover);
  box-shadow: var(--mark-chosen-bar);
}

.problem:focus-visible {
  background: var(--color-selection);
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

/* The shape says what the severity is; the colour only backs it up. */
.icon {
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: var(--space-05);
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.icon--error {
  color: var(--color-error);
}

.icon--warning {
  color: var(--color-waiting);
}

.icon--info {
  color: var(--color-accent);
}

.body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.message {
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.meta {
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}
</style>
