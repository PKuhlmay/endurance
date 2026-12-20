<script setup lang="ts">
import { computed } from 'vue'
import type { RestartMode } from '../../../../shared/claude'
import { t } from '../../i18n'
import type { SessionProblem } from '../../stores/claude'

/** Why a session does not run, and what the user can do about it. */
const props = defineProps<{
  title: string
  problem: SessionProblem
  /** With `folder-gone`: the folder was a copy of the project. */
  lostCopy: boolean
}>()
const emit = defineEmits<{ restart: [mode: RestartMode]; close: [] }>()

const text = computed(() => {
  const { title } = props
  switch (props.problem.kind) {
    case 'folder-gone': {
      const values = { title, folder: props.problem.folder }
      // What starting over would mean for somebody who counted on a copy.
      return props.lostCopy
        ? t('claude.resume.folderGoneCopy', values)
        : t('claude.resume.folderGone', values)
    }
    case 'not-resumed':
      return t('claude.resume.notResumed', { title })
    case 'ended':
      return t('claude.resume.ended', { title })
    default:
      return t('claude.resume.notStarted', { title })
  }
})

// A new conversation is always the user's choice, never what happens by itself.
const startOver = computed<{ mode: RestartMode; label: string }>(() =>
  props.problem.kind === 'folder-gone'
    ? { mode: 'fresh-in-project', label: t('claude.resume.startOverInProject') }
    : { mode: 'fresh', label: t('claude.resume.startOver') },
)

/** What claude was doing is not lost: "continue" for a session that has simply ended. */
const retryLabel = computed(() =>
  props.problem.kind === 'ended' ? t('claude.resume.continue') : t('claude.resume.retry'),
)
</script>

<template>
  <div class="resume-notice" role="alert">
    <p>{{ text }}</p>
    <div class="actions">
      <!-- The way on first, so that it is where the keyboard arrives. -->
      <button type="button" @click="emit('restart', 'resume')">{{ retryLabel }}</button>
      <button type="button" @click="emit('restart', startOver.mode)">{{ startOver.label }}</button>
      <button type="button" @click="emit('close')">{{ t('claude.resume.close') }}</button>
    </div>
  </div>
</template>

<style scoped>
.resume-notice {
  flex-shrink: 0;
  padding: 10px 14px;
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

p {
  margin: 0 0 var(--space-2);
  /* A long path must not widen the column. */
  overflow-wrap: anywhere;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

button {
  min-height: var(--control-height);
  padding: 0 14px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

button:hover {
  background: var(--color-hover);
}

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}
</style>
