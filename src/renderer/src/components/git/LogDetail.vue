<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { changeLetters, folderOf, nameOf, belowRoot } from '../../git/change-text'
import { fileWord, shortId, timeText } from '../../git/log-text'
import { maxCommitFiles, type CommitFile, type LogRef } from '../../../../shared/git-log'
import type { Project } from '../../../../shared/projects'
import { useGitDiffStore } from '../../stores/git-diff'
import type { LogDetail } from '../../stores/git-log'
import RefLabels from './RefLabels.vue'

/**
 * What a chosen commit changed: its message and its files. A click on a file, or Enter on it,
 * shows the comparison in the editor area. The arrows move between the files.
 */
const props = defineProps<{
  project: Project
  detail: LogDetail
  /** The refs at the commit, from the list. Empty if the commit is not in what was read. */
  refs: readonly LogRef[]
}>()
const emit = defineEmits<{ close: [] }>()

const diffs = useGitDiffStore()
const list = useTemplateRef<HTMLElement>('list')

const result = computed(() => props.detail.result)
const commit = computed(() => (result.value?.kind === 'commit' ? result.value : null))
/** The path of the file that is in the tab order. */
const current = ref<string | null>(null)

const currentIndex = computed(() => {
  const index = commit.value?.files.findIndex((file) => file.path === current.value) ?? -1
  return Math.max(index, 0)
})

const notes = computed(() => {
  const shown = commit.value
  if (!shown) return []
  const lines: string[] = []
  if (shown.parents.length === 0) lines.push('Erster Commit.')
  if (shown.parents.length > 1) {
    lines.push('Merge-Commit: Die Dateien sind gegenüber dem ersten Vorgänger verglichen.')
  }
  if (shown.parentMissing) {
    lines.push(
      'Der Vorgänger dieses Commits fehlt in diesem Repository, etwa in einem flachen Klon. Die Dateien lassen sich nicht auflisten.',
    )
  }
  if (shown.outside > 0) {
    const count = shown.outside === 1 ? 'Eine Datei liegt' : `${shown.outside} Dateien liegen`
    lines.push(`${count} außerhalb dieses Projektordners und wird nicht gezeigt.`)
  }
  if (shown.total - shown.outside > shown.files.length) {
    lines.push(`Nur die ersten ${maxCommitFiles} Dateien werden angezeigt.`)
  }
  return lines
})

const label = (file: CommitFile): string =>
  [nameOf(file.path), folderOf(props.project.root, file.path), fileWord(file.kind)]
    .filter(Boolean)
    .join(', ')

function hint(file: CommitFile): string {
  const path = belowRoot(props.project.root, file.path)
  const from =
    file.originalPath === null ? '' : `${belowRoot(props.project.root, file.originalPath)} → `
  return `${from}${path} (${fileWord(file.kind)})`
}

function show({ path, originalPath }: CommitFile): void {
  diffs.openDiff({
    kind: 'commit',
    projectId: props.project.id,
    commit: props.detail.commit,
    path,
    originalPath,
  })
}

async function focusFile(index: number): Promise<void> {
  const files = commit.value?.files ?? []
  const file = files[Math.min(Math.max(index, 0), files.length - 1)]
  if (!file) return
  current.value = file.path
  await nextTick()
  const button = [...(list.value?.querySelectorAll<HTMLElement>('button') ?? [])].find(
    (each) => each.dataset.path === file.path,
  )
  button?.scrollIntoView({ block: 'nearest' })
  button?.focus()
}

function onKeydown(event: KeyboardEvent, index: number): void {
  if (event.ctrlKey || event.altKey || event.metaKey) return
  switch (event.key) {
    case 'ArrowDown':
      void focusFile(index + 1)
      break
    case 'ArrowUp':
      void focusFile(index - 1)
      break
    case 'Home':
      void focusFile(0)
      break
    case 'End':
      void focusFile((commit.value?.files.length ?? 1) - 1)
      break
    case 'Escape':
      emit('close')
      break
    default:
      return
  }
  event.preventDefault()
}
</script>

<template>
  <section class="detail" aria-label="Änderungen des Commits" data-testid="git-log-detail">
    <div class="bar">
      <span class="id" data-testid="git-log-detail-id">{{ shortId(detail.commit) }}</span>
      <span v-if="commit" class="who">{{ commit.author }} · {{ timeText(commit.time) }}</span>
      <!-- On the same line as the author: a line of its own would leave the files too little room. -->
      <span
        v-if="refs.length > 0"
        class="ref-row"
        role="group"
        aria-label="Refs des Commits"
        data-testid="git-log-detail-refs"
      >
        <RefLabels :refs="refs" />
      </span>
    </div>

    <p v-if="result === null" class="hint" role="status">Wird gelesen …</p>
    <p v-else-if="result.kind === 'missing'" class="hint" role="alert">
      Diesen Commit gibt es nicht mehr.
    </p>
    <p v-else-if="result.kind === 'failed'" class="hint failure" role="alert">
      Der Commit konnte nicht gelesen werden.<br />{{ result.detail }}
    </p>
    <template v-else>
      <!-- The whole message, which may be long: it scrolls, and the keyboard can scroll it. -->
      <pre class="message" tabindex="0" aria-label="Commit-Nachricht" data-testid="git-log-message">{{
        result.message
      }}</pre>
      <p v-for="note in notes" :key="note" class="hint">{{ note }}</p>
      <p v-if="result.files.length === 0 && !result.parentMissing" class="hint">
        {{
          result.total === 0
            ? 'Dieser Commit ändert keine Dateien.'
            : 'Dieser Commit ändert keine Dateien in diesem Projekt.'
        }}
      </p>
      <ul
        v-else-if="result.files.length > 0"
        ref="list"
        class="files"
        aria-label="Geänderte Dateien des Commits"
        data-testid="git-log-files"
      >
        <li v-for="(file, index) in result.files" :key="file.path" :title="hint(file)">
          <button
            type="button"
            class="file"
            :data-path="file.path"
            :tabindex="index === currentIndex ? 0 : -1"
            :aria-label="label(file)"
            @focus="current = file.path"
            @click="show(file)"
            @keydown="onKeydown($event, index)"
          >
            <span class="name" data-name>{{ nameOf(file.path) }}</span>
            <span class="folder" data-folder>{{ folderOf(project.root, file.path) }}</span>
            <span class="letter" :class="`letter--${file.kind}`" aria-hidden="true" data-letter>{{
              changeLetters[file.kind]
            }}</span>
          </button>
        </li>
      </ul>
    </template>
    <!-- Last in the tab order, drawn in the corner. -->
    <button
      type="button"
      class="close"
      aria-label="Änderungen des Commits schließen"
      @click="emit('close')"
    >
      ×
    </button>
  </section>
</template>

<style scoped>
.detail {
  position: relative;
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  max-height: 60%;
  min-height: 0;
  border-top: 1px solid var(--color-line);
}

.bar {
  display: flex;
  flex: none;
  align-items: baseline;
  gap: 10px;
  padding: 4px 32px 2px 12px;
}

.id {
  color: var(--color-text-muted);
  font-family: var(--font-code);
  font-size: var(--font-size-small);
}

.who {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ref-row {
  display: flex;
  flex: 0 1 auto;
  align-self: center;
  min-width: 0;
  max-width: 60%;
}

.close {
  position: absolute;
  top: 2px;
  right: 6px;
  padding: 0 6px;
  background: none;
  border: 0;
  border-radius: 5px;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.message {
  flex: none;
  max-height: 4.2em;
  margin: 0;
  padding: 0 12px 4px;
  overflow: auto;
  font: inherit;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.hint {
  flex: none;
  margin: 0;
  padding: 0 12px 4px;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.failure {
  color: var(--color-error);
  white-space: pre-wrap;
}

.files {
  flex: 1 1 auto;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow: hidden auto;
  list-style: none;
}

.file {
  display: flex;
  align-items: baseline;
  gap: 6px;
  width: 100%;
  height: 24px;
  padding: 0 12px;
  background: none;
  border: 0;
  color: inherit;
  font: inherit;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.file:hover {
  background: var(--color-hover);
}

button:focus-visible,
.message:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.name,
.folder {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.name {
  flex: 0 1 auto;
}

.folder {
  flex: 1 1 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.letter {
  flex: none;
  width: 1ch;
  color: var(--color-git-modified);
  font-weight: 600;
  text-align: center;
}

.letter--added {
  color: var(--color-git-added);
}

.letter--deleted {
  color: var(--color-error);
}
</style>
