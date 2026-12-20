<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, useTemplateRef, watch } from 'vue'
import type { Project } from '../../../../shared/projects'
import { breadcrumbs } from '../../../../shared/paths'
import { useSaidText } from '../../a11y/say-text'
import { insteadOfSides, noteText, sideTitles } from '../../git/diff-text'
import { t } from '../../i18n'
import { shortcutLabel } from '../../platform'
import { useGitDiffStore } from '../../stores/git-diff'
import { isUnsaved, useEditorStore } from '../../stores/editor'
import type DiffEditorsComponent from './DiffEditors.vue'

// The comparison editors (@codemirror/merge) load when the first comparison is opened (IDE-186).
const DiffEditors = defineAsyncComponent(() => import('./DiffEditors.vue'))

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
  const crumbs = (each: string): string => breadcrumbs(props.project.root, each).join(' › ')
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
// "Loading", "binary", "too large" instead of the two sides: said through the announcer, since
// the line is put in place together with its text (IDE-172).
useSaidText(() => (sides.value ? null : message.value))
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

const editors = useTemplateRef<InstanceType<typeof DiffEditorsComponent>>('editors')

/** Whether the unchanged lines are shown too (IDE-168); each comparison starts folded. */
const expanded = ref(false)
const collapsible = ref(false)
watch(
  () => tab.value?.key,
  () => {
    expanded.value = false
    announcement.value = ''
  },
)

/**
 * What the last jump to a change said. The region stays in the page; an equal text is cleared
 * first so that it is read again.
 */
const announcement = ref('')
async function announce(text: string): Promise<void> {
  announcement.value = ''
  await nextTick()
  announcement.value = text
}

const sideLabel = (side: 'before' | 'after', version: string): string =>
  t('git.diff.sideLabel', { side: t(side === 'before' ? 'git.diff.before' : 'git.diff.after'), version })

const canOpen = computed(() => result.value?.onDisk === true)
function openFile(): void {
  if (request.value) editor.showFile(props.project.id, request.value.path)
}

function scrolled(top: number): void {
  if (tab.value) tab.value.scrollTop = top
}
</script>

<template>
  <section v-if="tab && request" class="diff" data-testid="git-diff" :aria-label="t('git.diff.label')">
    <div class="bar">
      <span class="path" data-testid="git-diff-path" :title="path">{{ path }}</span>
      <template v-if="sides">
        <button
          type="button"
          :title="t('git.diff.previousHint', { shortcut: shortcutLabel('⇧F7') })"
          @click="editors?.go(-1)"
        >
          {{ t('git.diff.previous') }}
        </button>
        <button
          type="button"
          :title="t('git.diff.nextHint', { shortcut: shortcutLabel('F7') })"
          @click="editors?.go(1)"
        >
          {{ t('git.diff.next') }}
        </button>
        <button
          v-if="collapsible || expanded"
          type="button"
          :aria-pressed="expanded"
          :title="t('git.diff.expandHint')"
          data-testid="git-diff-expand"
          @click="expanded = !expanded"
        >
          {{ t('git.diff.expand') }}
        </button>
      </template>
      <button
        type="button"
        :disabled="!canOpen"
        :title="canOpen ? t('git.diff.openHint') : t('git.diff.openHintMissing')"
        @click="openFile"
      >
        {{ t('git.diff.open') }}
      </button>
    </div>
    <ul v-if="notes.length > 0 || unsaved || coarse" class="notes">
      <li v-for="note in notes" :key="note.kind">{{ noteText(note) }}</li>
      <li v-if="unsaved">{{ t('git.diff.unsaved') }}</li>
      <li v-if="coarse">{{ t('git.diff.coarse') }}</li>
    </ul>
    <div class="titles">
      <span data-testid="git-diff-before" :title="titles[0]">{{ titles[0] }}</span>
      <span data-testid="git-diff-after" :title="titles[1]">{{ titles[1] }}</span>
    </div>
    <DiffEditors
      v-if="sides"
      :key="tab.key"
      ref="editors"
      :before="sides.before"
      :after="sides.after"
      :before-path="renamedFrom ?? request.path"
      :after-path="request.path"
      :before-label="sideLabel('before', titles[0])"
      :after-label="sideLabel('after', titles[1])"
      :scroll-top="tab.scrollTop"
      :expanded="expanded"
      @scrolled="scrolled"
      @coarse="coarse = $event"
      @collapsible="collapsible = $event"
      @announce="announce"
    />
    <p v-else class="message" data-testid="git-diff-message">{{ message }}</p>
    <p class="visually-hidden" role="status" aria-live="polite" data-testid="git-diff-announce">
      {{ announcement }}
    </p>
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
  gap: var(--space-3);
  height: var(--breadcrumb-height);
  padding: 0 var(--space-2) 0 var(--space-4);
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
  min-height: 22px;
  padding: 0 10px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius);
  white-space: nowrap;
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
  padding: var(--space-15) var(--space-4);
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
  padding: var(--space-1) var(--space-3);
}

.titles span + span {
  border-left: 1px solid var(--color-line);
}

.message {
  margin: 0;
  padding: var(--space-3) var(--space-4);
  overflow: auto;
  color: var(--color-text-muted);
  white-space: pre-wrap;
}
</style>
