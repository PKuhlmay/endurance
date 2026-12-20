<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import { allShortcuts, keysOn, type ShortcutGroup } from '../../../../shared/shortcuts'
import { t } from '../../i18n'
import { keyboardOverviewOpen } from '../../menu-commands'
import { currentPlatform, keysLabel } from '../../platform'

/**
 * The keyboard overview (IDE-170): every function of `shared/shortcuts.ts` with its keys on this
 * platform, in the sections of the list. The menu "Hilfe" opens it. It is built from the same
 * list as the application menu, so it names exactly the keys that the menu shows.
 */
const dialog = useTemplateRef<HTMLDialogElement>('dialog')

const groups: readonly ShortcutGroup[] = ['general', 'areas', 'view', 'code', 'git', 'terminal']

const sections = computed(() =>
  groups.map((group) => ({
    group,
    title: t(`keyboard.group.${group}`),
    rows: allShortcuts
      .filter((shortcut) => shortcut.group === group)
      .map((shortcut) => ({
        id: shortcut.id,
        label: t(`keyboard.shortcut.${shortcut.id}`),
        keys: shortcut.howto === undefined ? keysLabel(keysOn(shortcut, currentPlatform())) : '',
        howto: shortcut.howto === undefined ? '' : t(shortcut.howto),
        where: t(`keyboard.scope.${shortcut.scope}`),
      })),
  })),
)

watch(
  keyboardOverviewOpen,
  (open) => {
    if (open) {
      if (!dialog.value?.open) dialog.value?.showModal()
    } else dialog.value?.close()
  },
  { flush: 'post' },
)
</script>

<template>
  <dialog
    ref="dialog"
    class="overview"
    aria-labelledby="keyboard-overview-title"
    data-testid="keyboard-overview"
    @close="keyboardOverviewOpen = false"
  >
    <h2 id="keyboard-overview-title">{{ t('keyboard.overview.title') }}</h2>
    <p class="intro">{{ t('keyboard.overview.intro') }}</p>
    <div class="body" tabindex="0" :aria-label="t('keyboard.overview.title')">
      <section v-for="section in sections" :key="section.group" :aria-labelledby="`keyboard-${section.group}`">
        <h3 :id="`keyboard-${section.group}`">{{ section.title }}</h3>
        <table>
          <thead>
            <tr>
              <th scope="col">{{ t('keyboard.overview.function') }}</th>
              <th scope="col">{{ t('keyboard.overview.keys') }}</th>
              <th scope="col">{{ t('keyboard.overview.where') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in section.rows" :key="row.id" :data-shortcut="row.id">
              <th scope="row">{{ row.label }}</th>
              <td>
                <kbd v-if="row.keys !== ''">{{ row.keys }}</kbd>
                <span v-else>{{ row.howto }}</span>
              </td>
              <td class="where">{{ row.where }}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>
    <div class="actions">
      <button type="button" class="primary" autofocus @click="keyboardOverviewOpen = false">
        {{ t('keyboard.overview.close') }}
      </button>
    </div>
  </dialog>
</template>

<style scoped>
.overview {
  width: 720px;
  max-width: calc(100vw - var(--dialog-inset-x));
  max-height: calc(100vh - var(--dialog-inset-y));
  padding: var(--space-5);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-large);
  background: var(--color-surface);
  color: var(--color-text);
  -webkit-app-region: no-drag;
}

/* A dialog is `display: none` while it is closed; `flex` only while it is open. */
.overview[open] {
  display: flex;
  flex-direction: column;
}

.overview::backdrop {
  background: var(--color-scrim);
}

h2 {
  margin: 0 0 var(--space-1);
  font-size: var(--font-size-heading);
  font-weight: 600;
}

h3 {
  margin: var(--space-4) 0 var(--space-1);
  font-size: var(--font-size-ui);
  font-weight: 600;
}

.intro {
  margin: 0 0 var(--space-3);
  color: var(--color-text-secondary);
}

.body {
  min-height: 0;
  overflow-y: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
}

th,
td {
  padding: var(--space-1) var(--space-2) var(--space-1) 0;
  text-align: left;
  vertical-align: top;
}

thead th {
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  font-weight: 500;
}

tbody th {
  font-weight: 400;
}

tbody tr {
  border-top: 1px solid var(--color-line);
}

kbd {
  display: inline-block;
  padding: 0 var(--space-15);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-small);
  background: var(--color-ground);
  font: inherit;
  font-weight: 600;
  white-space: nowrap;
}

.where {
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
}

.actions {
  display: flex;
  justify-content: flex-end;
  margin-top: var(--space-4);
}

button {
  min-height: var(--control-height-l);
  padding: 0 var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}

.primary {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-on-accent);
  font-weight: 600;
}
</style>
