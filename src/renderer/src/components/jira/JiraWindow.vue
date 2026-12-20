<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch, type CSSProperties } from 'vue'
import { allFilterId, type JiraFilter } from '../../../../shared/jira'
import { countJiraTickets, jiraRows } from '../../../../shared/jira-tree'
import { locale, show, t } from '../../i18n'
import { useJiraStore } from '../../stores/jira'
import { keepFocus } from '../../a11y/focus'
import { announceHits } from '../../a11y/hits'
import { useSaidText } from '../../a11y/say-text'
import AppNotice from '../app/AppNotice.vue'
import { useProjectsStore } from '../../stores/projects'
import FloatingWindow from '../layout/FloatingWindow.vue'
import JiraFilterBar from './JiraFilterBar.vue'
import JiraFilterDialog from './JiraFilterDialog.vue'
import JiraTree from './JiraTree.vue'
import { secretStoreName } from '../../platform'

/**
 * The tickets of the Jira project of the project in front: sign-in with an API token, the key
 * of the Jira project, and the open tickets as a tree (epic, story, subtask) that saved filters
 * and a search box cut down. Read only.
 */
defineProps<{ anchor: CSSProperties }>()
const emit = defineEmits<{ close: [] }>()

const jira = useJiraStore()
const projects = useProjectsStore()

const projectId = computed(() => projects.activeId)
const site = ref('')
const email = ref('')
const token = ref('')
const keyText = ref('')

// The lines that come and go with a state are said through the announcer, not by a role.
useSaidText(() =>
  jira.status === null
    ? t('jira.window.loading')
    : jira.list.kind === 'loading'
      ? t('jira.window.loadingTickets')
      : jira.list.kind === 'ready' && jira.list.truncated
        ? t('jira.window.truncated')
        : null,
)

onMounted(() => {
  // The tickets of an earlier visit to this project are there at once and are fetched again.
  if (projectId.value) void jira.open(projectId.value)
})
// Another project in front shows its own tickets.
watch(projectId, (id) => {
  if (id) void jira.open(id)
})
watch(
  () => jira.projectKey,
  (key) => (keyText.value = key ?? ''),
  { immediate: true },
)

// --- A sign-in again, and signing out (IDE-194) ---------------------------------------------

const tokenField = useTemplateRef<HTMLInputElement>('tokenField')
// A new sign-in starts from the account that is known; the token is never kept.
watch(
  () => jira.signingAgain,
  async (again) => {
    if (!again) return
    site.value = jira.status?.signedIn ? jira.status.site : ''
    email.value = jira.status?.signedIn ? jira.status.email : ''
    token.value = ''
    await nextTick()
    tokenField.value?.focus()
  },
)

/** The time of the list that is shown, as the user's language writes it; empty without one. */
const loadedTime = computed(() =>
  jira.loadedAt === null
    ? ''
    : new Intl.DateTimeFormat(locale.value, { timeStyle: 'short' }).format(jira.loadedAt),
)

const confirmingSignOut = ref(false)
const signOutButton = useTemplateRef<HTMLButtonElement>('signOutButton')
const keepSignedIn = useTemplateRef<HTMLButtonElement>('keepSignedIn')

async function askSignOut(): Promise<void> {
  confirmingSignOut.value = true
  await nextTick()
  // The harmless answer has the cursor.
  keepSignedIn.value?.focus()
}

async function stayAsIs(): Promise<void> {
  confirmingSignOut.value = false
  await nextTick()
  signOutButton.value?.focus()
}

const siteField = useTemplateRef<HTMLInputElement>('siteField')
const keyField = useTemplateRef<HTMLInputElement>('keyField')

async function signOut(): Promise<void> {
  confirmingSignOut.value = false
  await jira.signOut()
  // The sign-in form takes the place of the list the buttons were in.
  keepFocus(() => siteField.value)
}

const rows = computed(() => jiraRows(jira.tree, new Set(jira.view.collapsed)))
/** The filter that cannot be deleted, under the name it has now (it may have been renamed). */
const allFilterName = computed(
  () => jira.view.filters.find((filter) => filter.id === allFilterId)?.name ?? '',
)
const shown = computed(() => countJiraTickets(jira.tree))
// How many tickets the search or the filter in use leaves, said once typing or clicking has
// paused (IDE-172). With no search and "Alle", the count is the whole list and not news.
watch(
  () => [jira.search.trim(), jira.activeFilter.id, shown.value] as const,
  ([text, id, count]) => announceHits(text === '' && id === allFilterId ? null : count),
)
onBeforeUnmount(() => announceHits(null))

/**
 * What a filter can be made of. Statuses: all of the Jira project, then any a loaded ticket has
 * that Jira did not list, then any a saved filter still names. Epics: those of the loaded tickets.
 */
const statuses = computed(() => [
  ...new Set([
    ...jira.projectStatuses,
    ...(jira.list.kind === 'ready' ? jira.list.issues.map(({ status }) => status) : []),
    ...jira.view.filters.flatMap((filter) => filter.statuses),
  ]),
])
const epics = computed(() =>
  jira.list.kind === 'ready'
    ? jira.list.issues
        .filter(({ kind }) => kind === 'epic')
        .map(({ key, summary }) => ({ key, summary }))
    : [],
)

/** The filter dialog that is open: a new filter, or one to change or rename. */
const editing = ref<{ mode: 'create' | 'edit' | 'rename'; filter: JiraFilter | null } | null>(null)

// The dialog was opened from a menu that is gone by then, so it has no opener to return to.
watch(editing, (now) => {
  if (now === null) {
    keepFocus(() =>
      document.querySelector<HTMLElement>('[data-testid="jira-window"] [data-testid="jira-filter"][aria-pressed="true"]'),
    )
  }
})

function edit(mode: 'edit' | 'rename', id: string): void {
  const filter = jira.view.filters.find((each) => each.id === id) ?? null
  if (filter) editing.value = { mode, filter }
}

function saveFilter(filter: JiraFilter): void {
  editing.value = null
  if (projectId.value) void jira.saveFilter(projectId.value, filter)
}

function useFilter(id: string): void {
  if (projectId.value) void jira.useFilter(projectId.value, id)
}

function removeFilter(id: string): void {
  if (projectId.value) void jira.deleteFilter(projectId.value, id)
}

function moveFilter(id: string, to: number): void {
  if (projectId.value) void jira.moveFilter(projectId.value, id, to)
}

function fold(id: string): void {
  if (projectId.value) void jira.toggleFold(projectId.value, id)
}

// The buttons that start something are `aria-disabled` while it runs, not `disabled`: a disabled
// button that has the focus drops it to the page (IDE-171). The handlers refuse the click.
async function signIn(): Promise<void> {
  if (!projectId.value || jira.signingIn) return
  try {
    await jira.signIn(projectId.value, site.value, email.value, token.value)
  } finally {
    // Failed or not: the secret does not stay in the page or in the field (IDE-142).
    token.value = ''
  }
  // The form is gone; the key of the Jira project is what comes next.
  if (jira.status?.signedIn) keepFocus(() => keyField.value)
}

function cancelSignInAgain(): void {
  jira.cancelSignInAgain()
  keepFocus(() => keyField.value)
}

// A saved account that cannot be used any more: the sign-in starts from what is still good of it.
watch(
  () => jira.status,
  (status) => {
    if (status === null || status.signedIn || !status.again) return
    if (site.value === '') site.value = status.again.site
    if (email.value === '') email.value = status.again.email
  },
  { immediate: true },
)

function saveKey(): void {
  if (projectId.value) void jira.setProjectKey(projectId.value, keyText.value)
}

function retry(): void {
  if (projectId.value) void jira.load(projectId.value)
}

function refresh(): void {
  if (projectId.value && !jira.refreshing && jira.list.kind !== 'loading') {
    void jira.refresh(projectId.value)
  }
}
</script>

<template>
  <FloatingWindow
    title="Jira"
    testid="jira-window"
    :anchor="anchor"
    :width="jira.windowSize.width"
    :height="jira.windowSize.height"
    resizable
    pinnable
    :pinned="jira.windowPinned"
    @pin="(pinned) => (jira.windowPinned = pinned)"
    @close="emit('close')"
    @resized="(width, height) => (jira.windowSize = { width, height })"
  >
    <p v-if="jira.status === null" class="note loading-line">{{ t('jira.window.loading') }}</p>

    <form
      v-else-if="!jira.status.signedIn || jira.signingAgain"
      class="signin"
      @submit.prevent="signIn"
    >
      <div class="signin-head">
        <span class="signin-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
            <path d="M12 2 2 12l10 10 10-10L12 2Zm0 5.2L16.8 12 12 16.8 7.2 12 12 7.2Z" />
          </svg>
        </span>
        <h3>{{ jira.signingAgain ? t('jira.signIn.againTitle') : t('jira.signIn.title') }}</h3>
        <p>{{ jira.signingAgain ? t('jira.signIn.againIntro') : t('jira.signIn.intro') }}</p>
        <AppNotice
          v-if="!jira.status.signedIn && jira.status.again"
          :text="t('jira.signIn.unusable')"
          kind="error"
          :dismissible="false"
          data-testid="jira-unusable"
        />
      </div>

      <label>
        {{ t('jira.signIn.site') }}
        <input
          ref="siteField"
          v-model="site"
          type="text"
          :placeholder="t('jira.signIn.sitePlaceholder')"
          autocomplete="off"
          :aria-invalid="jira.signInError !== null"
          :aria-describedby="jira.signInError ? 'jira-sign-in-error' : undefined"
        />
      </label>
      <label>
        {{ t('jira.signIn.email') }}
        <input
          v-model="email"
          type="email"
          :placeholder="t('jira.signIn.emailPlaceholder')"
          autocomplete="off"
          :aria-invalid="jira.signInError !== null"
          :aria-describedby="jira.signInError ? 'jira-sign-in-error' : undefined"
        />
      </label>
      <label>
        {{ t('jira.signIn.token') }}
        <input
          ref="tokenField"
          v-model="token"
          type="password"
          autocomplete="off"
          :aria-invalid="jira.signInError !== null"
          :aria-describedby="jira.signInError ? 'jira-sign-in-error' : undefined"
        />
      </label>

      <AppNotice
        v-if="jira.signInError"
        id="jira-sign-in-error"
        :text="show(jira.signInError)"
        kind="error"
        :dismissible="false"
        data-testid="jira-sign-in-error"
      />
      <button type="submit" class="primary wide" :aria-disabled="jira.signingIn">
        {{ t('jira.signIn.submit') }}
      </button>
      <button v-if="jira.signingAgain" type="button" class="wide" @click="cancelSignInAgain">
        {{ t('jira.signIn.cancel') }}
      </button>

      <details class="help">
        <summary>{{ t('jira.signIn.help') }}</summary>
        <ol>
          <li>{{ t('jira.signIn.step1') }}</li>
          <li>{{ t('jira.signIn.step2') }}</li>
          <li>{{ t('jira.signIn.step3') }}</li>
        </ol>
      </details>
      <p class="safe">
        <span aria-hidden="true">🔒</span> {{ t('jira.signIn.safe', { store: secretStoreName() }) }}
      </p>
    </form>

    <template v-else>
      <div class="account">
        <span class="muted" :title="`${jira.status.email} · ${jira.status.site}`"
          >{{ jira.status.email }} · {{ jira.status.site }}</span
        >
        <span class="account-actions">
          <button
            type="button"
            data-testid="jira-refresh"
            :aria-disabled="jira.refreshing || jira.list.kind === 'loading'"
            @click="refresh"
          >
            {{ jira.refreshing ? t('jira.window.refreshing') : t('jira.window.refresh') }}
          </button>
          <button ref="signOutButton" type="button" @click="askSignOut">
            {{ t('jira.window.signOut') }}
          </button>
        </span>
      </div>
      <!-- Signing out deletes the token, which Atlassian never shows again (IDE-194). -->
      <div
        v-if="confirmingSignOut"
        class="confirm"
        role="group"
        :aria-label="t('jira.window.signOutAsk')"
        @keydown.esc.stop="stayAsIs"
      >
        <p>{{ t('jira.window.signOutWarning') }}</p>
        <span class="confirm-actions">
          <button ref="keepSignedIn" type="button" @click="stayAsIs">
            {{ t('jira.window.signOutCancel') }}
          </button>
          <button type="button" @click="signOut">{{ t('jira.window.signOutConfirm') }}</button>
        </span>
      </div>
      <p role="status" class="visually-hidden">
        {{ jira.refreshing ? t('jira.window.refreshingStatus') : '' }}
      </p>
      <!-- The list below is the one of the refresh before; this says so, and since when. -->
      <AppNotice
        v-if="jira.refreshError"
        :text="`${t('jira.window.refreshFailed', { time: loadedTime })} ${show(jira.refreshError.message)}`"
        kind="error"
        :dismissible="false"
        data-testid="jira-refresh-failed"
      >
        <button v-if="jira.refreshError.needsSignIn" type="button" @click="jira.beginSignInAgain()">
          {{ t('jira.window.signInAgain') }}
        </button>
        <button v-else type="button" :aria-disabled="jira.refreshing" @click="refresh">
          {{ t('jira.window.retry') }}
        </button>
      </AppNotice>

      <form class="key" @submit.prevent="saveKey">
        <label>
          {{ t('jira.window.projectKey') }}
          <input
            ref="keyField"
            v-model="keyText"
            type="text"
            :placeholder="t('jira.window.projectKeyPlaceholder')"
            autocomplete="off"
            :aria-invalid="jira.keyError !== null"
            :aria-describedby="jira.keyError ? 'jira-key-error' : undefined"
          />
        </label>
        <button type="submit">{{ t('jira.window.apply') }}</button>
      </form>
      <AppNotice
        v-if="jira.keyError"
        id="jira-key-error"
        :text="jira.keyError"
        kind="error"
        :dismissible="false"
        data-testid="jira-key-error"
      />

      <p v-if="jira.list.kind === 'loading'" class="note loading-line">
        {{ t('jira.window.loadingTickets') }}
      </p>
      <AppNotice
        v-else-if="jira.list.kind === 'problem'"
        :text="show(jira.list.message)"
        kind="error"
        :dismissible="false"
        data-testid="jira-list-problem"
      >
        <!-- A token that is not taken stays not taken: only a new sign-in helps (IDE-194). -->
        <button v-if="jira.list.needsSignIn" type="button" @click="jira.beginSignInAgain()">
          {{ t('jira.window.signInAgain') }}
        </button>
        <button v-else-if="!jira.list.needsKey" type="button" @click="retry">
          {{ t('jira.window.retry') }}
        </button>
      </AppNotice>
      <p v-else-if="jira.list.kind === 'ready' && jira.list.issues.length === 0" class="note">
        {{ t('jira.window.noOpenTickets', { project: jira.projectKey ?? '' }) }}
      </p>

      <template v-else-if="jira.list.kind === 'ready'">
        <p v-if="jira.list.truncated" class="note" data-testid="jira-truncated">
          {{ t('jira.window.truncated') }}
        </p>
        <JiraFilterBar
          v-model:search="jira.search"
          :filters="jira.view.filters"
          :active-id="jira.activeFilter.id"
          @use="useFilter"
          @create="editing = { mode: 'create', filter: null }"
          @edit="edit('edit', $event)"
          @rename="edit('rename', $event)"
          @remove="removeFilter"
          @move="moveFilter"
        />

        <div v-if="rows.length === 0" class="stack" data-testid="jira-no-match">
          <p class="note">{{ t('jira.window.noMatch') }}</p>
          <button type="button" @click="((jira.search = ''), useFilter(allFilterId))">
            {{ t('jira.window.backToAll', { name: allFilterName }) }}
          </button>
        </div>
        <JiraTree
          v-else
          :rows="rows"
          @fold="fold"
          @open="(key) => projectId && jira.openIssue(projectId, key)"
        />

        <JiraFilterDialog
          v-if="editing"
          :mode="editing.mode"
          :filter="editing.filter"
          :statuses="statuses"
          :epics="epics"
          @save="saveFilter"
          @cancel="editing = null"
        />
      </template>
    </template>

    <template v-if="jira.list.kind === 'ready' && jira.list.issues.length > 0" #footer>
      <p class="legend muted" data-testid="jira-legend">
        {{ t('jira.window.legendTickets', { count: shown }) }} · {{ t('jira.window.legendKinds') }}
        <template v-if="loadedTime"> · {{ t('jira.window.legendState', { time: loadedTime }) }}</template>
      </p>
    </template>
  </FloatingWindow>
</template>

<style scoped>
.signin {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  max-width: 360px;
  margin: var(--space-3) auto 0;
}

.signin-head {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  align-items: center;
  margin-bottom: var(--space-1);
  text-align: center;
}

.signin-head h3 {
  margin: var(--space-1) 0 0;
  font-size: var(--font-size-heading);
  font-weight: 600;
}

.signin-head p {
  margin: 0;
  color: var(--color-text-secondary);
}

.signin-icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  background: var(--color-selection);
  border-radius: 12px;
  color: var(--color-accent);
}

.signin label {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--font-size-small);
  font-weight: 500;
  color: var(--color-text-secondary);
}

.signin input {
  min-height: var(--control-height-l);
  padding: 0 10px;
  font-size: var(--font-size-ui);
}

.signin input::placeholder {
  color: var(--color-text-muted);
}

.signin .wide {
  width: 100%;
  min-height: var(--control-height-l);
  font-size: var(--font-size-ui);
  font-weight: 600;
}

.help {
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
}

.help summary {
  cursor: pointer;
}

.help summary:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
  border-radius: var(--radius-small);
}

.help ol {
  margin: var(--space-15) 0 0;
  padding-left: var(--space-5);
}

.safe {
  margin: 0;
  padding: var(--space-2) 10px;
  background: var(--color-ground);
  border-radius: var(--radius);
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: flex-start;
}

.form label,
.key label {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--font-size-small);
  color: var(--color-text-secondary);
}

.form label {
  align-self: stretch;
}

.key {
  display: flex;
  gap: var(--space-2);
  align-items: flex-end;
  margin: 10px 0;
}

.key label {
  flex: 1;
  min-width: 0;
}

input {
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

button {
  min-height: 26px;
  padding: 0 10px;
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

.account {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
}

.account-actions {
  display: flex;
  flex: none;
  gap: var(--space-15);
}

/* A long address is cut short; the buttons beside it stay whole. */
.account > .muted {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

button:disabled,
button[aria-disabled='true'] {
  cursor: default;
  opacity: 0.6;
}

.note,
.muted {
  color: var(--color-text-muted);
}

.note {
  margin: 0 0 var(--space-2);
}

.confirm {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: var(--space-2) 0;
  padding: var(--space-2) 10px;
  background: var(--color-ground);
  border-radius: var(--radius);
}

.confirm p {
  margin: 0;
}

.confirm-actions {
  display: flex;
  gap: var(--space-15);
}

.legend {
  margin: 0;
  font-size: var(--font-size-small);
}
</style>
