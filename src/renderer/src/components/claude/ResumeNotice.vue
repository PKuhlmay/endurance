<script setup lang="ts">
import { computed } from 'vue'
import type { RestartMode } from '../../../../shared/claude'
import { t } from '../../i18n'
import type { SessionProblem } from '../../stores/claude'

/** Why a session from before does not run, and what the user can do about it. */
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
    default:
      return t('claude.resume.notStarted', { title })
  }
})

// A new conversation gives up the old one, so it is not offered where trying again may still
// bring that back by itself.
const startOver = computed<{ mode: RestartMode; label: string } | null>(() => {
  if (props.problem.kind === 'not-resumed') {
    return { mode: 'fresh', label: t('claude.resume.startOver') }
  }
  if (props.problem.kind === 'folder-gone') {
    return { mode: 'fresh-in-project', label: t('claude.resume.startOverInProject') }
  }
  return null
})
</script>

<template>
  <div class="resume-notice" role="alert">
    <p>{{ text }}</p>
    <div class="actions">
      <button v-if="startOver" type="button" @click="emit('restart', startOver.mode)">
        {{ startOver.label }}
      </button>
      <button type="button" @click="emit('restart', 'resume')">
        {{ t('claude.resume.retry') }}
      </button>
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
  margin: 0 0 8px;
  /* A long path must not widen the column. */
  overflow-wrap: anywhere;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

button {
  height: 28px;
  padding: 0 14px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: 6px;
  color: inherit;
  font: inherit;
  font-weight: 500;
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
