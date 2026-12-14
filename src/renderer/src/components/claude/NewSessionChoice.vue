<script setup lang="ts">
import { computed, onMounted, ref, useId, useTemplateRef } from 'vue'
import { copiesFolderOf, copyBranchOf, copyNameLimit } from '../../../../shared/claude'
import { separatorOf } from '../../../../shared/paths'
import type { Project } from '../../../../shared/projects'
import { useClaudeStore } from '../../stores/claude'

/**
 * The other way to start a session, beside the project folder, which stays the default: in a
 * copy of its own. The user gives it a name; the main process does the rest.
 */
const props = defineProps<{ project: Project }>()
const emit = defineEmits<{ created: []; cancel: [] }>()

const claude = useClaudeStore()
// Each project has its own form, and hidden ones stay in the page.
const titleId = useId()
const field = useTemplateRef<HTMLInputElement>('field')
const name = ref('')
const error = ref<string | null>(null)
const busy = ref(false)

const shownName = computed(() => name.value.trim() || '<Name>')
const folder = computed(
  () => `${copiesFolderOf(props.project.name)}${separatorOf(props.project.root)}${shownName.value}`,
)
const branch = computed(() => copyBranchOf(shownName.value))

onMounted(() => field.value?.focus())

async function submit(): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  error.value = await claude.createCopySession(props.project.id, name.value.trim())
  busy.value = false
  if (error.value === null) emit('created')
}

// While Git is at work there is nothing to cancel.
function cancel(): void {
  if (!busy.value) emit('cancel')
}

defineExpose({ cancel })
</script>

<template>
  <form
    class="choice"
    :aria-labelledby="titleId"
    @submit.prevent="submit"
    @keydown.esc.prevent="cancel"
  >
    <p :id="titleId" class="title">Neue Sitzung in eigener Kopie</p>
    <label>
      Name der Kopie
      <input
        ref="field"
        v-model="name"
        type="text"
        :maxlength="copyNameLimit"
        :readonly="busy"
        autocomplete="off"
        spellcheck="false"
      />
    </label>
    <p class="hint">
      Der Ordner {{ folder }} entsteht neben dem Projekt, auf dem neuen Zweig {{ branch }}. Die
      Kopie beginnt beim letzten Commit: Nicht Committetes und ignorierte Dateien wie .env oder
      node_modules fehlen darin.
    </p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="busy" class="hint" role="status">Kopie wird angelegt …</p>
    <div class="actions">
      <button type="submit" :aria-disabled="busy">Kopie anlegen und starten</button>
      <button type="button" :aria-disabled="busy" @click="cancel">Abbrechen</button>
    </div>
  </form>
</template>

<style scoped>
.choice {
  flex-shrink: 0;
  max-height: 70%;
  padding: 10px 14px;
  overflow: auto;
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

p {
  margin: 0 0 8px;
  /* A long name or path must not widen the column. */
  overflow-wrap: anywhere;
}

.title {
  font-weight: 600;
}

label {
  display: block;
  margin-bottom: 8px;
}

input {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 28px;
  margin-top: 4px;
  padding: 0 8px;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: 6px;
  color: var(--color-text);
  font: inherit;
}

.hint {
  color: var(--color-text-muted);
}

/* Git's own words come on lines of their own. */
.error {
  color: var(--color-error);
  white-space: pre-line;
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

button[aria-disabled='true'] {
  color: var(--color-text-muted);
  cursor: default;
}

button:focus-visible,
input:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}
</style>
