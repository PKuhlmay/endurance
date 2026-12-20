<script setup lang="ts">
import { computed, onMounted, ref, useId, useTemplateRef } from 'vue'
import { copiesFolderOf, copyBranchOf, copyNameLimit } from '../../../../shared/claude'
import { separatorOf } from '../../../../shared/paths'
import type { Project } from '../../../../shared/projects'
import type { LocalizedText } from '../../../../shared/i18n'
import { show, t } from '../../i18n'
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
const error = ref<LocalizedText | null>(null)
const busy = ref(false)

const shownName = computed(() => name.value.trim() || t('claude.copyForm.namePlaceholder'))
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
    <p :id="titleId" class="title">{{ t('claude.copyForm.title') }}</p>
    <label>
      {{ t('claude.copyForm.name') }}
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
    <p class="hint">{{ t('claude.copyForm.hint', { folder, branch }) }}</p>
    <p v-if="error" class="error" role="alert">{{ show(error) }}</p>
    <p v-if="busy" class="hint" role="status">{{ t('claude.copyForm.busy') }}</p>
    <div class="actions">
      <button type="submit" :aria-disabled="busy">{{ t('claude.copyForm.submit') }}</button>
      <button type="button" :aria-disabled="busy" @click="cancel">
        {{ t('claude.copyForm.cancel') }}
      </button>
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
  margin: 0 0 var(--space-2);
  /* A long name or path must not widen the column. */
  overflow-wrap: anywhere;
}

.title {
  font-weight: 600;
}

label {
  display: block;
  margin-bottom: var(--space-2);
}

input {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-height: var(--control-height);
  margin-top: var(--space-1);
  padding: 0 var(--space-2);
  background: var(--color-surface);
  border: 1px solid var(--color-field-border);
  border-radius: var(--radius);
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
