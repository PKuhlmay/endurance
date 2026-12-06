<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import { belowRoot } from '../../git/change-text'
import { insteadOfSides, noteText, sideTitles } from '../../git/diff-text'
import { useGitDiffStore } from '../../stores/git-diff'
import { isUnsaved, useEditorStore } from '../../stores/editor'
import DiffEditors from './DiffEditors.vue'

/**
 * The side-by-side view of one project, in the "editor" area: the comparison whose tab is in
 * front. It draws nothing while a file is in front. It is only for reading; a button leads to
 * the file in the editor. It compares what is saved, as a commit would take it, so text that
 * the editor has not saved is not part of it.
 */
const props = defineProps<{
  project: Project
  /** Whether this project is in front. */
  active: boolean
}>()

const diffs = useGitDiffStore()
const editor = useEditorStore()

const tab = computed(() => diffs.frontOf(props.project.id))
const request = computed(() => tab.value?.request)
const result = computed(() => tab.value?.result ?? null)

const renamedFrom = computed(() => {
  const current = request.value
  if (!current || current.originalPath === current.path) return null
  return current.originalPath
})

/** The way from the project's folder to the file, with the old one in front after a rename. */
const path = computed(() => {
  const current = request.value
  if (!current) return ''
  const crumbs = (each: string): string => belowRoot(props.project.root, each).split('/').join(' › ')
  const from = renamedFrom.value
  return from === null ? crumbs(current.path) : `${crumbs(from)} → ${crumbs(current.path)}`
})

const titles = computed(() =>
  request.value ? sideTitles(request.value, result.value) : (['', ''] as const),
)
const message = computed(() =>
  request.value ? insteadOfSides(request.value, result.value, renamedFrom.value !== null) : null,
)
const sides = computed(() =>
  message.value === null && result.value?.kind === 'compared' ? result.value : null,
)
const notes = computed(() => {
  const current = result.value
  return current?.kind === 'compared' || current?.kind === 'refused' ? current.notes : []
})

/** Only the file on disk can be compared with text that is not saved yet. */
const unsaved = computed(() => {
  const current = request.value
  if (current?.kind !== 'working-tree') return false
  const buffer = editor.bufferOf(props.project.id, current.path)
  return buffer !== undefined && isUnsaved(buffer)
})

const coarse = ref(false)
watch([() => tab.value?.key, sides], () => {
  if (sides.value === null) coarse.value = false
})

const canOpen = computed(() => result.value?.onDisk === true)
function openFile(): void {
  if (request.value) editor.showFile(props.project.id, request.value.path)
}

function scrolled(top: number): void {
  if (tab.value) tab.value.scrollTop = top
}
</script>

<template>
  <section v-if="tab && request" class="diff" data-testid="git-diff" aria-label="Vergleich">
    <div class="bar">
      <span class="path" data-testid="git-diff-path" :title="path">{{ path }}</span>
      <button
        type="button"
        :disabled="!canOpen"
        :title="canOpen ? 'Die Datei im Editor öffnen' : 'Diese Datei gibt es nicht auf der Platte'"
        @click="openFile"
      >
        Datei öffnen
      </button>
    </div>
    <ul v-if="notes.length > 0 || unsaved || coarse" class="notes" role="status">
      <li v-for="note in notes" :key="note.kind">{{ noteText(note) }}</li>
      <li v-if="unsaved">
        Im Editor gibt es ungespeicherte Änderungen an dieser Datei. Verglichen wird nur, was
        gespeichert ist.
      </li>
      <li v-if="coarse">
        Es unterscheiden sich so viele einzelne Stellen, dass sie als ein Block markiert sind.
      </li>
    </ul>
    <div class="titles">
      <span data-testid="git-diff-before" :title="titles[0]">{{ titles[0] }}</span>
      <span data-testid="git-diff-after" :title="titles[1]">{{ titles[1] }}</span>
    </div>
    <DiffEditors
      v-if="sides"
      :key="tab.key"
      :before="sides.before"
      :after="sides.after"
      :before-path="renamedFrom ?? request.path"
      :after-path="request.path"
      :scroll-top="tab.scrollTop"
      @scrolled="scrolled"
      @coarse="coarse = $event"
    />
    <p v-else class="message" role="status">{{ message }}</p>
  </section>
</template>

<style scoped>
.diff {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 12px;
  height: var(--breadcrumb-height);
  padding: 0 8px 0 16px;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.path,
.titles span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.path {
  flex: 1;
  min-width: 0;
}

button {
  flex: none;
  height: 22px;
  padding: 0 10px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: 6px;
  color: var(--color-text);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

button:disabled {
  opacity: 0.5;
  cursor: default;
}

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

.notes {
  flex-shrink: 0;
  max-height: 30%;
  margin: 0;
  padding: 6px 16px;
  overflow-y: auto;
  background: var(--color-waiting-surface);
  border-top: 1px solid var(--color-line);
  color: var(--color-waiting);
  list-style: none;
}

.titles {
  display: grid;
  flex-shrink: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  background: var(--color-ground);
  border-block: 1px solid var(--color-line);
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
  font-weight: 500;
  user-select: none;
}

.titles span {
  padding: 3px 12px;
}

.titles span + span {
  border-left: 1px solid var(--color-line);
}

.message {
  margin: 0;
  padding: 12px 16px;
  overflow: auto;
  color: var(--color-text-muted);
  white-space: pre-wrap;
}
</style>
