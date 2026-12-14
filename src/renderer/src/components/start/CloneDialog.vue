<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { childPath } from '../../../../shared/paths'
import type { StartFailure } from '../../../../shared/start'
import { useStartStore } from '../../stores/start'
import FailureMessage from './FailureMessage.vue'
import { folderNameFor } from './folder-name'
import './controls.css'

/** "Aus Git klonen …": asks for address and folder and shows the clone while it runs. */
const emit = defineEmits<{
  /** The clone is done and open as a project. */
  cloned: []
  close: []
}>()

const start = useStartStore()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')

const address = ref('')
const folderName = ref('')
/** Until the user types a name, it follows the address. */
const isNameTyped = ref(false)
/** The chosen folder, for display. The main process keeps the choice itself. */
const destination = ref<string | null>(null)
const failure = shallowRef<StartFailure | null>(null)

watch(address, (value) => {
  if (!isNameTyped.value) folderName.value = folderNameFor(value)
})

const canClone = computed(
  () =>
    !start.cloning &&
    address.value.trim() !== '' &&
    destination.value !== null &&
    folderName.value !== '',
)

const target = computed(() => {
  if (destination.value === null || folderName.value === '') return null
  return childPath(destination.value, folderName.value)
})

const status = computed(() => {
  if (!start.cloning) return ''
  const step = start.progress
  return step ? `${step.phase} · ${step.percent} %` : 'Verbindung wird aufgebaut …'
})

async function chooseDestination(): Promise<void> {
  try {
    destination.value = (await start.chooseCloneFolder()) ?? destination.value
  } catch (cause) {
    console.error(cause)
    failure.value = {
      status: 'failed',
      message: 'Der Ordner-Dialog konnte nicht geöffnet werden.',
      detail: null,
    }
  }
}

async function submit(): Promise<void> {
  if (!canClone.value) return
  failure.value = null
  const result = await start.clone(address.value.trim(), folderName.value)
  if (result.status === 'opened') emit('cloned')
  else if (result.status === 'failed') failure.value = result
}

/** While a clone runs, the button stops it and the dialog stays. */
function cancel(): void {
  if (start.cloning) void start.cancelClone()
  else dialog.value?.close()
}

/** However the dialog goes away, no clone goes on without it. */
function abandon(): void {
  if (start.cloning) void start.cancelClone()
}

onMounted(() => dialog.value?.showModal())
onBeforeUnmount(abandon)

function onClose(): void {
  abandon()
  emit('close')
}
</script>

<template>
  <dialog ref="dialog" class="clone" aria-labelledby="clone-title" @close="onClose">
    <form @submit.prevent="submit">
      <h2 id="clone-title">Aus Git klonen</h2>

      <label for="clone-address">Adresse</label>
      <input
        id="clone-address"
        v-model="address"
        class="start-field"
        placeholder="https://… oder git@server:projekt.git"
        autocomplete="off"
        spellcheck="false"
        :readonly="start.cloning"
        autofocus
      />

      <span class="label" aria-hidden="true">Zielordner</span>
      <div class="destination">
        <span
          class="chosen"
          :class="{ 'chosen--none': destination === null }"
          data-testid="clone-destination"
        >
          {{ destination ?? 'Noch nicht gewählt' }}
        </span>
        <button
          type="button"
          class="start-button"
          aria-label="Zielordner auswählen"
          :disabled="start.cloning"
          @click="chooseDestination"
        >
          Auswählen …
        </button>
      </div>

      <label for="clone-name">Ordnername</label>
      <input
        id="clone-name"
        v-model="folderName"
        class="start-field"
        autocomplete="off"
        spellcheck="false"
        :readonly="start.cloning"
        @input="isNameTyped = true"
      />
      <p v-if="target" class="target">Wird angelegt: {{ target }}</p>

      <!-- Always there, so that screen readers hear what appears in it. -->
      <p class="status" role="status">{{ status }}</p>
      <template v-if="start.cloning">
        <progress
          v-if="start.progress"
          max="100"
          :value="start.progress.percent"
          aria-label="Fortschritt"
        />
        <progress v-else aria-label="Fortschritt" />
      </template>
      <FailureMessage v-if="failure" class="clone-failure" :failure="failure" />

      <div class="buttons">
        <button type="button" class="start-button" @click="cancel">
          {{ start.cloning ? 'Klonen abbrechen' : 'Abbrechen' }}
        </button>
        <button type="submit" class="start-button start-button--primary" :disabled="!canClone">
          Klonen
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.clone {
  width: min(560px, calc(100% - 48px));
  padding: 20px 24px;
  border: 1px solid var(--color-line);
  border-radius: 10px;
  color: var(--color-text);
}

.clone::backdrop {
  background: var(--color-scrim);
}

form {
  display: flex;
  flex-direction: column;
}

h2 {
  margin: 0 0 4px;
  font-size: 17px;
  font-weight: 600;
}

label,
.label {
  margin: 12px 0 4px;
  font-weight: 500;
}

.destination {
  display: flex;
  align-items: center;
  gap: 10px;
}

.chosen {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-family: var(--font-code);
  font-size: var(--font-size-code);
}

.chosen--none {
  color: var(--color-text-muted);
  font-family: inherit;
  font-size: inherit;
}

.target {
  margin: 6px 0 0;
  overflow-wrap: anywhere;
  color: var(--color-text-muted);
  font-size: var(--font-size-ui);
}

.clone-failure {
  margin-top: 12px;
}

.status {
  margin: 12px 0 0;
}

.status:empty {
  margin: 0;
}

progress {
  width: 100%;
  margin-top: 6px;
  accent-color: var(--color-accent);
}

.buttons {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 20px;
}
</style>
