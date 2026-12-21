<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import { message } from '../../../../shared/i18n'
import { childPath } from '../../../../shared/paths'
import type { StartFailure } from '../../../../shared/start'
import { announce } from '../../a11y/announcer'
import { show, t } from '../../i18n'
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
    folderName.value.trim() !== '',
)

const target = computed(() => {
  if (destination.value === null || folderName.value.trim() === '') return null
  return childPath(destination.value, folderName.value.trim())
})

const status = computed(() => {
  if (!start.cloning) return ''
  const step = start.progress
  return step
    ? t('start.clone.status', { phase: show(step.phase), percent: step.percent })
    : t('start.clone.connecting')
})

// The buttons are `aria-disabled` while a clone runs and not `disabled`: one that has the focus
// would drop it to the page (IDE-171).
async function chooseDestination(): Promise<void> {
  if (start.cloning) return
  try {
    destination.value = (await start.chooseCloneFolder()) ?? destination.value
  } catch (cause) {
    console.error(cause)
    failure.value = {
      status: 'failed',
      message: message('common.folderDialogFailed'),
      detail: null,
    }
  }
}

async function submit(): Promise<void> {
  if (!canClone.value) return
  failure.value = null
  announce(t('start.clone.connecting'))
  const result = await start.clone(address.value.trim(), folderName.value.trim())
  // The start and the end are said, not each percent in between (IDE-172). A failure says itself.
  if (result.status === 'opened') {
    announce(t('start.clone.done'))
    emit('cloned')
  } else if (result.status === 'cancelled') announce(t('start.clone.cancelled'))
  else if (result.status === 'failed') failure.value = result
}

/** While a clone runs, the button stops it and the dialog stays. */
function cancel(): void {
  if (start.cloning) void start.cancelClone()
  else dialog.value?.close()
}

/** The question that Escape asks while a clone runs (IDE-192). */
const askingAbort = ref(false)
const keepButton = useTemplateRef<HTMLButtonElement>('keepButton')

watch(
  () => start.cloning,
  (running) => {
    if (!running) askingAbort.value = false
  },
)

// Escape would close the dialog and end the clone with it, without a word: ask first.
function onCancelKey(event: Event): void {
  if (!start.cloning) return
  event.preventDefault()
  askingAbort.value = true
  announce(t('start.clone.abortQuestion'), 'assertive')
  void nextTick(() => keepButton.value?.focus())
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
  <dialog
    ref="dialog"
    class="dialog clone"
    aria-labelledby="clone-title"
    @cancel="onCancelKey"
    @close="onClose"
  >
    <form @submit.prevent="submit">
      <h2 id="clone-title">{{ t('start.clone.title') }}</h2>

      <label for="clone-address">{{ t('start.clone.address') }}</label>
      <input
        id="clone-address"
        v-model="address"
        class="field field--large start-field"
        :placeholder="t('start.clone.addressPlaceholder')"
        autocomplete="off"
        spellcheck="false"
        :readonly="start.cloning"
        aria-required="true"
        :aria-invalid="failure !== null"
        :aria-describedby="failure ? 'clone-failure' : undefined"
        autofocus
      />

      <span id="clone-destination-label" class="label">{{ t('start.clone.destination') }}</span>
      <div class="destination" role="group" aria-labelledby="clone-destination-label">
        <span
          id="clone-destination"
          class="chosen"
          :class="{ 'chosen--none': destination === null }"
          data-testid="clone-destination"
        >
          {{ destination ?? t('start.clone.destinationNone') }}
        </span>
        <!-- The folder that is chosen is read with the button, as its description. -->
        <button
          type="button"
          class="button button--large"
          aria-describedby="clone-destination"
          :aria-label="t('start.clone.chooseLabel')"
          :aria-disabled="start.cloning"
          @click="chooseDestination"
        >
          {{ t('start.clone.choose') }}
        </button>
      </div>

      <label for="clone-name">{{ t('start.clone.folderName') }}</label>
      <input
        id="clone-name"
        v-model="folderName"
        class="field field--large start-field"
        autocomplete="off"
        spellcheck="false"
        :readonly="start.cloning"
        aria-required="true"
        @input="isNameTyped = true"
      />
      <p v-if="target" class="target">{{ t('start.clone.target', { target }) }}</p>

      <!-- What git reports changes with every percent: it is shown, and not read out each time. -->
      <p class="status" data-testid="clone-status">{{ status }}</p>
      <template v-if="start.cloning">
        <progress
          v-if="start.progress"
          max="100"
          :value="start.progress.percent"
          :aria-label="t('start.clone.progress')"
        />
        <progress v-else :aria-label="t('start.clone.progress')" />
      </template>
      <FailureMessage v-if="failure" id="clone-failure" class="clone-failure" :failure="failure" />
      <div v-if="askingAbort" class="abort-question" data-testid="clone-abort-question">
        <p>{{ t('start.clone.abortQuestion') }}</p>
        <button
          ref="keepButton"
          type="button"
          class="button button--large"
          @click="askingAbort = false"
        >
          {{ t('start.clone.keepCloning') }}
        </button>
        <button type="button" class="button button--large" @click="cancel">
          {{ t('start.clone.abortYes') }}
        </button>
      </div>

      <div class="buttons">
        <button type="button" class="button button--large" @click="cancel">
          {{ start.cloning ? t('start.clone.abort') : t('common.cancel') }}
        </button>
        <button type="submit" class="button button--large button--primary" :aria-disabled="!canClone">
          {{ t('start.clone.submit') }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.clone {
  width: min(560px, calc(100% - 48px));
  padding: var(--space-5) var(--space-6);
}

form {
  display: flex;
  flex-direction: column;
}

h2 {
  margin: 0 0 var(--space-1);
  font-size: var(--font-size-title);
  font-weight: 600;
}

label,
.label {
  margin: var(--space-3) 0 var(--space-1);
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
  margin: var(--space-15) 0 0;
  overflow-wrap: anywhere;
  color: var(--color-text-muted);
  font-size: var(--font-size-ui);
}

.clone-failure {
  margin-top: var(--space-3);
}

.abort-question {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.abort-question p {
  flex: 1 0 100%;
  margin: 0;
}

.status {
  margin: var(--space-3) 0 0;
}

.status:empty {
  margin: 0;
}

progress {
  width: 100%;
  margin-top: var(--space-15);
  accent-color: var(--color-accent);
}

.buttons {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-5);
}
</style>
