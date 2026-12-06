<script setup lang="ts">
import { computed } from 'vue'
import type { RestartMode } from '../../../../shared/claude'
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
  const name = `„${props.title}“`
  switch (props.problem.kind) {
    case 'folder-gone':
      return (
        `Der Ordner von ${name} ist nicht mehr da: ${props.problem.folder}. Es wurde nichts gestartet.` +
        // What starting over would mean for somebody who counted on a copy.
        (props.lostCopy
          ? ' Das war eine eigene Kopie. Beginnst du im Projektordner neu, arbeitet Claude ' +
            'direkt an deinen Dateien dort.'
          : '')
      )
    case 'not-resumed':
      return (
        `${name} ließ sich nicht fortsetzen: Claude hat sich gleich wieder beendet, ` +
        'im Terminal steht, warum. Das passiert zum Beispiel, wenn die Sitzung noch keinen ' +
        'Prompt hatte oder ihre Unterhaltung gelöscht wurde.'
      )
    default:
      return `${name} ließ sich nicht fortsetzen: Claude konnte nicht gestartet werden.`
  }
})

// A new conversation gives up the old one, so it is not offered where trying again may still
// bring that back by itself.
const startOver = computed<{ mode: RestartMode; label: string } | null>(() => {
  if (props.problem.kind === 'not-resumed') return { mode: 'fresh', label: 'Neu beginnen' }
  if (props.problem.kind === 'folder-gone') {
    return { mode: 'fresh-in-project', label: 'Im Projektordner neu beginnen' }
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
      <button type="button" @click="emit('restart', 'resume')">Erneut versuchen</button>
      <button type="button" @click="emit('close')">Schließen</button>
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
