<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { useSaidText } from '../../a11y/say-text'
import { show, t } from '../../i18n'
import { useUpdateStore } from '../../stores/update'

/**
 * The dialog of a new version (IDE-188): what is new, then "Installieren und neu starten",
 * "Später" or "Diese Version überspringen". Also the compact answer of "Nach Updates suchen…"
 * when there is nothing to offer. The main process runs the flow; this only shows its state.
 * The release notes are plain text and never interpreted as HTML.
 */
const store = useUpdateStore()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')

onMounted(() => void store.start())
onBeforeUnmount(() => store.stop())

const offer = computed(() => (store.dialog?.kind === 'offer' ? store.dialog : null))
const notice = computed(() => (store.dialog?.kind === 'notice' ? store.dialog : null))
const working = computed(() => offer.value !== null && offer.value.phase !== 'ready')
const percent = computed(() =>
  offer.value?.progress == null ? null : Math.round(offer.value.progress * 100),
)
const progressText = computed(() => {
  if (offer.value?.phase === 'installing') return t('app.update.installing')
  return percent.value === null
    ? t('app.update.loading')
    : t('app.update.loadingPercent', { percent: percent.value })
})

// The progress is said at its start and at its end ("installing"), not at every percent: the
// bar and its text show the percent for those who look (IDE-172).
useSaidText(() =>
  offer.value?.phase === 'installing'
    ? t('app.update.installing')
    : working.value
      ? t('app.update.loading')
      : null,
)
useSaidText(() => (offer.value?.error ? show(offer.value.error) : null), 'assertive')

watch(
  () => store.dialog !== null,
  (open) => {
    if (open) {
      if (!dialog.value?.open) dialog.value?.showModal()
    } else dialog.value?.close()
  },
  { flush: 'post' },
)

// Escape means "Später", but not while the update is on its way.
function onCancel(): void {
  if (!working.value) store.dismiss()
}
</script>

<template>
  <dialog
    ref="dialog"
    class="update"
    aria-modal="true"
    :aria-labelledby="offer ? 'update-title' : 'update-notice'"
    data-testid="update-dialog"
    @cancel.prevent="onCancel"
  >
    <template v-if="offer">
      <h2 id="update-title">{{ t('app.update.title', { version: offer.version }) }}</h2>
      <p class="current">{{ t('app.update.current', { version: offer.current }) }}</p>

      <p class="caption">{{ t('app.update.whatsNew') }}</p>
      <div class="notes" tabindex="0" :aria-label="t('app.update.notes')">
        <template v-if="offer.notes !== ''">{{ offer.notes }}</template>
        <span v-else class="none">{{ t('app.update.noNotes') }}</span>
      </div>

      <div v-if="offer.blockReason !== null" class="hint" data-testid="update-blocked">
        <span>{{ show(offer.blockReason) }}</span>
        <button type="button" data-testid="update-open-page" @click="store.openReleasePage()">
          {{ t('app.update.openPage') }}
        </button>
      </div>
      <p v-if="offer.error !== null" class="hint failed" data-testid="update-error">
        {{ show(offer.error) }}
      </p>

      <div v-if="working" class="progress" data-testid="update-progress">
        <span>{{ progressText }}</span>
        <progress
          max="100"
          :value="offer.phase === 'installing' ? 100 : (percent ?? undefined)"
          :aria-label="progressText"
        />
      </div>

      <div class="actions">
        <button type="button" class="skip" :disabled="working" @click="store.skip()">
          {{ t('app.update.skip') }}
        </button>
        <button type="button" :disabled="working" :autofocus="offer.blockReason !== null" @click="store.dismiss()">
          {{ t('app.update.later') }}
        </button>
        <button
          type="button"
          class="primary"
          :disabled="working || offer.blockReason !== null"
          :title="offer.blockReason === null ? undefined : show(offer.blockReason)"
          :autofocus="offer.blockReason === null"
          data-testid="update-install"
          @click="store.install()"
        >
          {{ t('app.update.install') }}
        </button>
      </div>
    </template>

    <template v-else-if="notice">
      <p
        id="update-notice"
        class="message"
        :class="{ failed: notice.failed }"
        data-testid="update-notice"
      >
        {{ show(notice.text) }}
      </p>
      <div class="actions">
        <button type="button" class="primary" autofocus data-testid="update-ok" @click="store.dismiss()">
          {{ t('app.update.ok') }}
        </button>
      </div>
    </template>
  </dialog>
</template>

<style scoped>
.update {
  width: 460px;
  max-width: calc(100vw - var(--dialog-inset-x));
  padding: var(--space-5);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-large);
  background: var(--color-surface);
  color: var(--color-text);
  -webkit-app-region: no-drag;
}

.update::backdrop {
  background: var(--color-scrim);
}

h2 {
  margin: 0 0 var(--space-1);
  font-size: var(--font-size-heading);
  font-weight: 600;
  overflow-wrap: anywhere;
}

p {
  margin: 0;
}

.current,
.caption {
  color: var(--color-text-secondary);
}

.caption {
  margin-top: var(--space-3);
  margin-bottom: var(--space-1);
  font-size: var(--font-size-small);
}

.notes {
  max-height: 220px;
  min-height: 48px;
  padding: var(--space-2);
  overflow-y: auto;
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  background: var(--color-ground);
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.none {
  color: var(--color-text-muted);
}

.hint {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  margin-top: var(--space-3);
  padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
  border-left: 3px solid var(--color-accent);
  background: var(--color-hover);
  border-radius: var(--radius);
  font-size: var(--font-size-small);
  overflow-wrap: anywhere;
}

.hint.failed {
  border-left-color: var(--color-error);
  background: transparent;
  color: var(--color-error);
}

.progress {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin-top: var(--space-3);
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
}

progress {
  width: 100%;
  height: 6px;
  accent-color: var(--color-accent);
}

.message {
  overflow-wrap: anywhere;
}

.message.failed {
  color: var(--color-error);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-5);
}

.skip {
  margin-right: auto;
}

button {
  min-height: 30px;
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

button:disabled {
  color: var(--color-text-muted);
  cursor: default;
  opacity: 0.6;
}

.primary {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-on-accent);
  font-weight: 600;
}

.primary:disabled {
  background: transparent;
  color: var(--color-text-muted);
  border-color: var(--color-line);
}

button:focus-visible,
.notes:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
</style>
