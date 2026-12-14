<script setup lang="ts">
import { computed } from 'vue'
import { baseName } from '../../../../shared/paths'
import { useEditorStore, type FileBuffer } from '../../stores/editor'
import { refusalMessages, saveFailureMessages } from './messages'
import { shortcutLabel } from '../../platform'

/** What the user has to know or decide about the file of a buffer. */
const props = defineProps<{ buffer: FileBuffer }>()
const editor = useEditorStore()

const name = computed(() => baseName(props.buffer.path))
const issue = computed(() => props.buffer.disk)

const message = computed(() => {
  const current = issue.value
  if (current === null) return null
  if (current.kind === 'changed') {
    return `„${name.value}“ wurde außerhalb von Endurance geändert, während hier ungespeicherte Änderungen waren. Welche Fassung soll gelten?`
  }
  if (current.kind === 'deleted') {
    return `„${name.value}“ wurde außerhalb gelöscht oder umbenannt. Dein Text bleibt hier erhalten.`
  }
  return `„${name.value}“ wurde außerhalb geändert und lässt sich nicht mehr anzeigen. ${refusalMessages[current.reason]} Dein Text bleibt hier erhalten.`
})

const canOverwrite = computed(() => {
  const current = issue.value
  return current?.kind === 'changed' || (current?.kind === 'unreadable' && current.version !== null)
})

const keepMine = (): void => void editor.keepMine(props.buffer.projectId, props.buffer.path)
const takeDisk = (): void => void editor.takeDisk(props.buffer.projectId, props.buffer.path)
</script>

<template>
  <div v-if="message" class="notice" role="alert" data-testid="disk-notice">
    <p>{{ message }}</p>
    <div class="actions">
      <button v-if="issue?.kind === 'deleted'" type="button" @click="keepMine">
        Datei neu anlegen
      </button>
      <button
        v-if="canOverwrite"
        type="button"
        title="Ersetzt die Datei durch den Text im Editor"
        @click="keepMine"
      >
        Meine Fassung speichern
      </button>
      <button
        v-if="issue?.kind === 'changed'"
        type="button"
        :title="shortcutLabel('Ersetzt den Text im Editor durch die Datei. ⌘Z holt deinen Text zurück.')"
        @click="takeDisk"
      >
        Fassung der Datei laden
      </button>
    </div>
  </div>
  <div v-if="buffer.saveFailure" class="notice notice--error" role="alert">
    <p>Speichern fehlgeschlagen. {{ saveFailureMessages[buffer.saveFailure] }}</p>
  </div>
</template>

<style scoped>
.notice {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 8px 16px;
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
  gap: 8px;
}

button {
  height: 28px;
  padding: 0 12px;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: 6px;
  color: var(--color-text);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}
</style>
