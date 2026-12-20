<script setup lang="ts">
import { onBeforeUnmount, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { jiraKinds, type JiraFilter, type JiraKind } from '../../../../shared/jira'
import { t } from '../../i18n'
import { isOutside } from '../../modal'
import AppNotice from '../app/AppNotice.vue'

/**
 * A small dialog to make a filter, change its criteria, or only rename it. A criterion left
 * empty means "all".
 */
const props = defineProps<{
  /** `rename` asks for the name only. */
  mode: 'create' | 'edit' | 'rename'
  /** The filter to change; without one, a new filter starts empty. */
  filter: JiraFilter | null
  /** The statuses and epics of the Jira project, as far as they are loaded. */
  statuses: string[]
  epics: { key: string; summary: string }[]
}>()
const emit = defineEmits<{ save: [filter: JiraFilter]; cancel: [] }>()

const kindName = (kind: JiraKind): string => t(`jira.kind.${kind}`)

const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const nameField = useTemplateRef<HTMLInputElement>('nameField')
const name = ref(props.filter?.name ?? '')
const kinds = ref<JiraKind[]>([...(props.filter?.kinds ?? [])])
const excludeKinds = ref(props.filter?.excludeKinds ?? false)
const statuses = ref<string[]>([...(props.filter?.statuses ?? [])])
const excludeStatuses = ref(props.filter?.excludeStatuses ?? false)
const epics = ref<string[]>([...(props.filter?.epics ?? [])])
const withoutEpic = ref(props.filter?.withoutEpic ?? false)
const excludeEpics = ref(props.filter?.excludeEpics ?? false)
const problem = ref<string | null>(null)

onMounted(() => dialog.value?.showModal())
// The parent removes the dialog. Closing it first lets the browser put the focus back; the
// opener gets it by hand once the dialog is gone, for the case that the focus had left the dialog.
const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
onBeforeUnmount(() => dialog.value?.close())
onUnmounted(() => {
  if (opener?.isConnected) opener.focus()
})

/**
 * A press on the backdrop has the dialog as its target, and so has one on its padding. Only a
 * press outside of the dialog's rectangle is a click outside.
 */
function onMouseDown(event: MouseEvent): void {
  const element = dialog.value
  if (!element || event.target !== element) return
  if (!isOutside(element.getBoundingClientRect(), event.clientX, event.clientY)) return
  // The press would move the focus to the window behind, after the focus went back to the opener.
  event.preventDefault()
  emit('cancel')
}

function save(): void {
  const trimmed = name.value.trim()
  if (trimmed === '') {
    problem.value = t('jira.dialog.nameMissing')
    // The field the error is about gets the focus back, so that typing fixes it.
    nameField.value?.focus()
    return
  }
  emit('save', {
    id: props.filter?.id ?? crypto.randomUUID(),
    name: trimmed,
    kinds: jiraKinds.filter((kind) => kinds.value.includes(kind)),
    excludeKinds: excludeKinds.value,
    statuses: statuses.value,
    excludeStatuses: excludeStatuses.value,
    epics: epics.value,
    withoutEpic: withoutEpic.value,
    excludeEpics: excludeEpics.value,
  })
}

const title = (mode: 'create' | 'edit' | 'rename'): string =>
  mode === 'create'
    ? t('jira.dialog.titleCreate')
    : mode === 'edit'
      ? t('jira.dialog.titleEdit')
      : t('jira.dialog.titleRename')
</script>

<template>
  <dialog
    ref="dialog"
    class="filter-dialog"
    data-testid="jira-filter-dialog"
    aria-labelledby="jira-filter-title"
    @cancel.prevent="emit('cancel')"
    @mousedown="onMouseDown"
  >
    <form @submit.prevent="save">
      <h3 id="jira-filter-title">{{ title(mode) }}</h3>
      <label class="field">
        {{ t('jira.dialog.name') }}
        <input
          ref="nameField"
          v-model="name"
          type="text"
          autocomplete="off"
          autofocus
          :aria-invalid="problem !== null"
          :aria-describedby="problem === null ? undefined : 'jira-filter-problem'"
        />
      </label>

      <template v-if="mode !== 'rename'">
        <fieldset data-testid="jira-filter-kinds">
          <legend>
            {{ t('jira.dialog.kinds') }} <span class="hint">{{ t('jira.dialog.hint') }}</span>
          </legend>
          <div
            class="mode"
            role="radiogroup"
            :aria-label="t('jira.dialog.modeLabel', { criterion: t('jira.dialog.kinds') })"
          >
            <label class="check">
              <input v-model="excludeKinds" type="radio" name="mode-kinds" :value="false" />
              {{ t('jira.dialog.include') }}
            </label>
            <label class="check">
              <input v-model="excludeKinds" type="radio" name="mode-kinds" :value="true" />
              {{ t('jira.dialog.exclude') }}
            </label>
          </div>
          <label v-for="kind in jiraKinds" :key="kind" class="check">
            <input v-model="kinds" type="checkbox" :value="kind" />
            {{ kindName(kind) }}
          </label>
        </fieldset>

        <fieldset data-testid="jira-filter-statuses">
          <legend>
            {{ t('jira.dialog.statuses') }} <span class="hint">{{ t('jira.dialog.hint') }}</span>
          </legend>
          <div
            class="mode"
            role="radiogroup"
            :aria-label="t('jira.dialog.modeLabel', { criterion: t('jira.dialog.statuses') })"
          >
            <label class="check">
              <input v-model="excludeStatuses" type="radio" name="mode-statuses" :value="false" />
              {{ t('jira.dialog.include') }}
            </label>
            <label class="check">
              <input v-model="excludeStatuses" type="radio" name="mode-statuses" :value="true" />
              {{ t('jira.dialog.exclude') }}
            </label>
          </div>
          <label v-for="status in props.statuses" :key="status" class="check">
            <input v-model="statuses" type="checkbox" :value="status" />
            {{ status }}
          </label>
        </fieldset>

        <fieldset data-testid="jira-filter-epics">
          <legend>
            {{ t('jira.dialog.epics') }} <span class="hint">{{ t('jira.dialog.hint') }}</span>
          </legend>
          <div
            class="mode"
            role="radiogroup"
            :aria-label="t('jira.dialog.modeLabel', { criterion: t('jira.dialog.epics') })"
          >
            <label class="check">
              <input v-model="excludeEpics" type="radio" name="mode-epics" :value="false" />
              {{ t('jira.dialog.include') }}
            </label>
            <label class="check">
              <input v-model="excludeEpics" type="radio" name="mode-epics" :value="true" />
              {{ t('jira.dialog.exclude') }}
            </label>
          </div>
          <label class="check">
            <input v-model="withoutEpic" type="checkbox" />
            {{ t('jira.withoutEpic') }}
          </label>
          <label v-for="epic in props.epics" :key="epic.key" class="check">
            <input v-model="epics" type="checkbox" :value="epic.key" />
            {{ epic.key }} {{ epic.summary }}
          </label>
        </fieldset>
      </template>

      <AppNotice
        v-if="problem"
        id="jira-filter-problem"
        :text="problem"
        kind="error"
        :dismissible="false"
        data-testid="jira-filter-problem"
      />
      <div class="actions">
        <button type="button" @click="emit('cancel')">{{ t('jira.dialog.cancel') }}</button>
        <button type="submit" class="primary">{{ t('jira.dialog.save') }}</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.filter-dialog {
  box-sizing: border-box;
  width: min(420px, calc(100vw - var(--dialog-inset-x)));
  max-height: calc(100vh - var(--dialog-inset-y));
  padding: var(--space-4);
  /* The one place that scrolls, with many statuses and epics. */
  overflow: auto;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-large);
  box-shadow: var(--shadow-popup);
  color: var(--color-text);
  font-size: var(--font-size-ui);
  white-space: normal;
}

.filter-dialog:not([open]) {
  display: none;
}

.filter-dialog::backdrop {
  background: var(--color-scrim-soft);
}

form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

h3 {
  margin: 0;
  font-size: var(--font-size-ui);
}

.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--font-size-small);
  color: var(--color-text-secondary);
}

input[type='text'] {
  min-height: var(--control-height);
  padding: 0 var(--space-2);
  background: var(--color-surface);
  border: 1px solid var(--color-field-border);
  border-radius: var(--radius);
  color: var(--color-text);
  font: inherit;
}

input:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -1px;
}

fieldset {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  margin: 0;
  padding: var(--space-15) 10px var(--space-2);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
}

legend {
  padding: 0 var(--space-1);
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
}

.hint {
  color: var(--color-text-muted);
}

.check {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}

.mode {
  display: flex;
  gap: var(--space-4);
  padding-bottom: var(--space-1);
  color: var(--color-text-secondary);
}

.actions {
  display: flex;
  gap: var(--space-2);
  justify-content: flex-end;
}

button {
  min-height: 26px;
  padding: 0 var(--space-3);
  white-space: nowrap;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
  font-size: var(--font-size-small);
  cursor: pointer;
}

button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.primary {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-on-accent);
}
</style>
