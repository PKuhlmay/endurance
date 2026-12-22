<script setup lang="ts">
import { computed, ref } from 'vue'
import { baseName } from '../../../../shared/paths'
import { useEditorStore, type FileBuffer } from '../../stores/editor'
import { t } from '../../i18n'
import { refusalMessage, saveFailureMessage } from './messages'
import { shortcutLabel } from '../../platform'
import { keepFocus } from '../../a11y/focus'
import { useGitDiffStore } from '../../stores/git-diff'
import AppNotice from '../app/AppNotice.vue'
import { focusTarget } from '../layout/area-focus'

/** What the user has to know or decide about the file of a buffer. */
const props = defineProps<{ buffer: FileBuffer }>()
const editor = useEditorStore()
const diffs = useGitDiffStore()

const name = computed(() => baseName(props.buffer.path))
const issue = computed(() => props.buffer.disk)

const message = computed(() => {
  const current = issue.value
  if (current === null) return null
  if (current.kind === 'changed') return t('editor.notice.changed', { name: name.value })
  if (current.kind === 'deleted') {
    const key = props.buffer.trashed ? 'editor.notice.trashed' : 'editor.notice.deleted'
    return t(key, { name: name.value })
  }
  return t('editor.notice.unreadable', {
    name: name.value,
    reason: refusalMessage(current.reason),
  })
})

const canOverwrite = computed(() => {
  const current = issue.value
  return current?.kind === 'changed' || (current?.kind === 'unreadable' && current.version !== null)
})

/** While the choice is carried out, a second click would start it again. */
const busy = ref(false)

async function decide(decision: typeof editor.keepMine): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await decision(props.buffer.projectId, props.buffer.path)
  } finally {
    busy.value = false
    // The notice goes with the decision, and the button that had the focus with it (IDE-195).
    keepFocus(() => focusTarget('editor'))
  }
}

/** "Erneut versuchen" after a save that failed; the notice goes if it works. */
async function retrySave(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await editor.save(props.buffer.projectId, props.buffer.path)
  } finally {
    busy.value = false
    keepFocus(() => focusTarget('editor'))
  }
}
/** Shows the two versions side by side; the decision stays open, in the notice of the file. */
function showDiff(): void {
  diffs.openDiff({
    kind: 'unsaved',
    projectId: props.buffer.projectId,
    path: props.buffer.path,
    originalPath: null,
  })
  // The notice goes behind the comparison, and the button that had the focus with it.
  keepFocus(() => focusTarget('editor'))
}
const keepMine = (): Promise<void> => decide(editor.keepMine)
const takeDisk = (): Promise<void> => decide(editor.takeDisk)
</script>

<template>
  <AppNotice
    v-if="message"
    :text="message"
    :kind="issue?.kind === 'unreadable' ? 'error' : 'warning'"
    :dismissible="false"
    data-testid="disk-notice"
  >
    <button
      v-if="issue?.kind === 'deleted'"
      type="button"
      class="button"
      :aria-disabled="busy"
      @click="keepMine"
    >
      {{ t('editor.notice.recreate') }}
    </button>
    <button
      v-if="canOverwrite"
      type="button"
      class="button"
      :aria-disabled="busy"
      :title="t('editor.notice.keepMineHint')"
      @click="keepMine"
    >
      {{ t('editor.notice.keepMine') }}
    </button>
    <button
      v-if="issue?.kind === 'changed'"
      type="button"
      class="button"
      :title="t('editor.notice.showDiffHint')"
      data-testid="disk-notice-diff"
      @click="showDiff"
    >
      {{ t('editor.notice.showDiff') }}
    </button>
    <button
      v-if="issue?.kind === 'changed'"
      type="button"
      class="button"
      :aria-disabled="busy"
      :title="shortcutLabel(t('editor.notice.takeDiskHint'))"
      @click="takeDisk"
    >
      {{ t('editor.notice.takeDisk') }}
    </button>
  </AppNotice>
  <AppNotice
    v-if="buffer.saveFailure"
    :text="t('editor.notice.saveFailed', { reason: saveFailureMessage(buffer.saveFailure) })"
    kind="error"
    :dismissible="false"
    data-testid="save-notice"
  >
    <button type="button" class="button" :aria-disabled="busy" @click="retrySave">
      {{ t('editor.notice.retrySave') }}
    </button>
  </AppNotice>
</template>
