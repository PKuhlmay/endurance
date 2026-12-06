<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import {
  countProblems,
  relativePath,
  summaryText,
  type FileReport,
  type Problem,
  type ProblemFilter,
  type Severity,
} from '../../problems/problems'
import { useEditorStore } from '../../stores/editor'
import { useProblemsStore } from '../../stores/problems'

/**
 * The errors and warnings that the language servers reported for one project, grouped by file.
 * It takes the place of the file tree in the left column. Arrow keys move between the entries,
 * a click or Enter jumps to the place in the editor.
 */
const props = defineProps<{ project: Project }>()

const problems = useProblemsStore()
const editor = useEditorStore()
const list = useTemplateRef<HTMLElement>('list')
const filterBar = useTemplateRef<HTMLElement>('filterBar')

const files = computed(() => problems.visibleFilesOf(props.project.id))
const filter = computed(() => problems.stateOf(props.project.id)?.filter ?? 'all')
const summary = computed(() => summaryText(countProblems(files.value), files.value.length))

const groups = computed(() => {
  let index = 0
  return files.value.map((file) => {
    const path = relativePath(props.project.root, file.path)
    const slash = path.lastIndexOf('/')
    return {
      file,
      name: path.slice(slash + 1),
      folder: path.slice(0, Math.max(slash, 0)),
      path,
      rows: file.problems.map((problem) => ({ problem, index: index++ })),
    }
  })
})
const total = computed(() => files.value.reduce((sum, { problems: each }) => sum + each.length, 0))

const filters: readonly { value: ProblemFilter; label: string }[] = [
  { value: 'all', label: 'Alle' },
  { value: 'errors', label: 'Nur Fehler' },
]

const severityWord: Record<Severity, string> = {
  error: 'Fehler',
  warning: 'Warnung',
  info: 'Hinweis',
}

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
  return `${severityWord[problem.severity]}, Zeile ${problem.line}, Spalte ${problem.column}: ${problem.message}${from ? ` (${from})` : ''}`
}
</script>

<template>
  <div class="panel-header">Probleme</div>
  <div class="problems" role="region" aria-label="Probleme im Projekt">
    <div ref="filterBar" class="filter" role="group" aria-label="Anzeige" @keydown="onFilterKeydown">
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
    <p v-if="files.length === 0" class="empty" data-testid="problem-empty">Keine Fehler gemeldet</p>
    <div ref="list" class="results" data-testid="problem-list">
      <section v-for="group in groups" :key="group.file.path" :aria-label="group.path">
        <h3 :title="group.path" data-testid="problem-file">
          <span class="name">{{ group.name }}</span>
          <span class="folder">{{ group.folder }}</span>
          <span
            v-if="!group.file.live"
            class="stale"
            title="Der Server hat die Datei losgelassen: Stand von zuletzt, als sie vorn lag."
            >zuletzt</span
          >
          <span class="count">{{ group.rows.length }}</span>
        </h3>
        <ul>
          <li v-for="{ problem, index } in group.rows" :key="`${problem.line}:${problem.column}:${index}`">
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
    <p class="hint">
      Nur Dateien, die geöffnet waren oder der Server kennt. Das Projekt wird nicht als Ganzes
      geprüft.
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
  gap: 4px;
  padding: 0 8px;
}

.filter button {
  height: 26px;
  padding: 0 10px;
  background: none;
  border: 1px solid var(--color-line-strong);
  border-radius: 6px;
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
  padding: 6px 12px 0;
  color: var(--color-text-muted);
}

.summary:empty {
  padding: 0;
}

.empty {
  padding-top: 12px;
  color: var(--color-text-secondary);
}

.hint {
  flex-shrink: 0;
  padding: 8px 12px;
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
  margin-top: 6px;
  overflow: auto;
}

h3 {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0;
  padding: 4px 12px;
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
  gap: 8px;
  align-items: flex-start;
  width: 100%;
  padding: 3px 12px 3px 20px;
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
  margin-top: 2px;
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
