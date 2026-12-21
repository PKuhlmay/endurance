<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { announce } from '../../a11y/announcer'
import { useSaidText } from '../../a11y/say-text'
import { belowRoot, changeLetter, fileLabel, folderOf, nameOf } from '../../git/change-text'
import { fileWord, shortId, timeText } from '../../git/log-text'
import { maxCommitFiles, type CommitFile, type LogRef } from '../../../../shared/git-log'
import type { Project } from '../../../../shared/projects'
import { show as showText, t } from '../../i18n'
import { useGitDiffStore } from '../../stores/git-diff'
import type { LogDetail } from '../../stores/git-log'
import AppNotice from '../app/AppNotice.vue'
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
useSaidText(() => (result.value === null ? t('git.status.loading') : null))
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
  if (shown.parents.length === 0) lines.push(t('git.logDetail.first'))
  if (shown.parents.length > 1) lines.push(t('git.logDetail.merge'))
  if (shown.parentMissing) lines.push(t('git.logDetail.parentMissing'))
  if (shown.outside > 0) lines.push(t('git.logDetail.outside', { count: shown.outside }))
  if (shown.total - shown.outside > shown.files.length) {
    lines.push(t('git.logDetail.truncated', { count: maxCommitFiles }))
  }
  return lines
})

/** Puts the full id on the clipboard, and says so: the button itself does not change. */
async function copyId(): Promise<void> {
  let copied = false
  try {
    copied = await window.endurance.git.copyCommitId(props.project.id, props.detail.commit)
  } catch (cause) {
    console.error(cause)
  }
  announce(
    copied
      ? t('git.logDetail.copied', { id: shortId(props.detail.commit) })
      : t('git.logDetail.copyFailed'),
  )
}

const label = (file: CommitFile): string =>
  fileLabel(props.project.root, file.path, file.originalPath, fileWord(file.kind))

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
    default:
      return
  }
  event.preventDefault()
}
</script>

<template>
  <!-- Escape closes it from every control in it: the file buttons, the message, the buttons. -->
  <section
    class="detail"
    :aria-label="t('git.logDetail.label')"
    data-testid="git-log-detail"
    @keydown.esc.prevent="emit('close')"
  >
    <div class="bar">
      <span class="id" data-testid="git-log-detail-id">{{ shortId(detail.commit) }}</span>
      <button
        type="button"
        class="button button--small copy"
        :aria-label="t('git.logDetail.copyId', { id: shortId(detail.commit) })"
        :title="t('git.logDetail.copyId', { id: shortId(detail.commit) })"
        data-testid="git-log-copy-id"
        @click="copyId"
      >
        {{ t('git.logDetail.copy') }}
      </button>
      <span v-if="commit" class="who">{{ commit.author }} · {{ timeText(commit.time) }}</span>
      <!-- On the same line as the author: a line of its own would leave the files too little room. -->
      <span
        v-if="refs.length > 0"
        class="ref-row"
        role="group"
        :aria-label="t('git.logDetail.refs')"
        data-testid="git-log-detail-refs"
      >
        <RefLabels :refs="refs" />
      </span>
    </div>

    <p v-if="result === null" class="hint">{{ t('git.status.loading') }}</p>
    <AppNotice
      v-else-if="result.kind === 'missing'"
      :text="t('git.logDetail.missing')"
      kind="warning"
      :dismissible="false"
      data-testid="git-log-detail-missing"
    />
    <AppNotice
      v-else-if="result.kind === 'failed'"
      :text="t('git.logDetail.failed')"
      :details="showText(result.detail)"
      kind="error"
      :dismissible="false"
      data-testid="git-log-detail-failed"
    />
    <template v-else>
      <!-- The whole message, which may be long: it scrolls, and the keyboard can scroll it. -->
      <pre
        class="message"
        role="region"
        tabindex="0"
        :aria-label="t('git.logDetail.message')"
        data-testid="git-log-message"
        >{{ result.message }}</pre
      >
      <p v-for="note in notes" :key="note" class="hint">{{ note }}</p>
      <p v-if="result.files.length === 0 && !result.parentMissing" class="hint">
        {{ result.total === 0 ? t('git.logDetail.noFiles') : t('git.logDetail.noFilesHere') }}
      </p>
      <ul
        v-else-if="result.files.length > 0"
        ref="list"
        class="files"
        :aria-label="t('git.logDetail.files')"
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
            <span
              class="letter"
              :class="`letter--${file.kind}`"
              :title="fileWord(file.kind)"
              aria-hidden="true"
              data-letter
              >{{
              changeLetter(file.kind)
            }}</span>
          </button>
        </li>
      </ul>
    </template>
    <!-- Last in the tab order, drawn in the corner. -->
    <button
      type="button"
      class="icon-button close"
      :aria-label="t('git.logDetail.close')"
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
  /* Room on the right for the close button, which stands in the corner above it. */
  padding: var(--space-1) calc(var(--control-height-s) + var(--space-2)) var(--space-05) var(--space-3);
}

.id {
  color: var(--color-text-muted);
  font-family: var(--font-code);
  font-size: var(--font-size-small);
}

/* Beside the id: a small button, so that it does not take the line from the author. */
.copy {
  align-self: center;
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
  top: var(--space-05);
  right: var(--space-1);
  font-size: var(--font-size-ui);
}

.message {
  flex: none;
  max-height: 4.2em;
  margin: 0;
  padding: 0 var(--space-3) var(--space-1);
  overflow: auto;
  font: inherit;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.hint {
  flex: none;
  margin: 0;
  padding: 0 var(--space-3) var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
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
  gap: var(--space-15);
  width: 100%;
  min-height: var(--row-height);
  padding: 0 var(--space-3);
  text-align: left;
  white-space: nowrap;
}

.file:hover {
  background: var(--color-hover);
}

button:focus-visible,
.message:focus-visible {
  outline-offset: var(--focus-offset-inset);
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
