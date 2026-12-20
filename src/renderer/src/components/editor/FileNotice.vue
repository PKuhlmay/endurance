<script setup lang="ts">
import { computed, ref } from 'vue'
import { baseName } from '../../../../shared/paths'
import { useEditorStore, type FileBuffer } from '../../stores/editor'
import { t } from '../../i18n'
import { refusalMessage, saveFailureMessage } from './messages'
import { shortcutLabel } from '../../platform'
import { keepFocus } from '../../a11y/focus'
import { focusTarget } from '../layout/area-focus'

/** What the user has to know or decide about the file of a buffer. */
const props = defineProps<{ buffer: FileBuffer }>()
const editor = useEditorStore()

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
const keepMine = (): Promise<void> => decide(editor.keepMine)
const takeDisk = (): Promise<void> => decide(editor.takeDisk)
</script>

<template>
  <div v-if="message" class="notice" role="alert" data-testid="disk-notice">
    <p>{{ message }}</p>
    <div class="actions">
      <button
        v-if="issue?.kind === 'deleted'"
        type="button"
        :aria-disabled="busy"
        @click="keepMine"
      >
        {{ t('editor.notice.recreate') }}
      </button>
      <button
        v-if="canOverwrite"
        type="button"
        :aria-disabled="busy"
        :title="t('editor.notice.keepMineHint')"
        @click="keepMine"
      >
        {{ t('editor.notice.keepMine') }}
      </button>
      <button
        v-if="issue?.kind === 'changed'"
        type="button"
        :aria-disabled="busy"
        :title="shortcutLabel(t('editor.notice.takeDiskHint'))"
        @click="takeDisk"
      >
        {{ t('editor.notice.takeDisk') }}
      </button>
    </div>
  </div>
  <div v-if="buffer.saveFailure" class="notice notice--error" role="alert">
    <p>{{ t('editor.notice.saveFailed', { reason: saveFailureMessage(buffer.saveFailure) }) }}</p>
    <div class="actions">
      <button type="button" :aria-disabled="busy" @click="retrySave">
        {{ t('editor.notice.retrySave') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.notice {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-2) var(--space-4);
  background: var(--color-waiting-surface);
  border-bottom: 1px solid var(--color-line);
  color: var(--color-waiting);
}

.notice--error {
  color: var(--color-error);
}

p {
  flex: 1 1 260px;
  margin: 0;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

button {
  min-height: var(--control-height);
  padding: 0 var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  color: var(--color-text);
  font: inherit;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}
</style>
