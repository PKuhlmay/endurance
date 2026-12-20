<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { sessionTitleLimit } from '../../../../shared/claude'
import { sessionMark } from '../../claude/status-summary'
import { claudeStatusText } from '../../claude/status-text'
import { t } from '../../i18n'
import { useClaudeStore, type ClaudeTab } from '../../stores/claude'

/** The tabs of the Claude sessions of one project: choose, rename and close. */
const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ close: [id: string] }>()

const claude = useClaudeStore()
const strip = useTemplateRef<HTMLElement>('strip')

const state = computed(() => claude.stateOf(props.projectId))
const tabs = computed(() => state.value?.tabs ?? [])

/** What a tab says about a claude that is not running. */
function ending({ status, exitCode, signal }: ClaudeTab): string | null {
  if (status === 'failed') return t('claude.tab.notStarted')
  if (status !== 'exited') return null
  // The numbers go in as text: an exit code is not a quantity to group by thousands.
  if (signal !== null) return t('claude.tab.endedWithSignal', { signal: String(signal) })
  return exitCode === 0 ? t('claude.tab.ended') : t('claude.tab.endedWithCode', { code: String(exitCode) })
}

/** The words for the mark: for screen readers, and on hover. */
const activityText = ({ status, activity }: ClaudeTab): string | undefined =>
  status === 'failed' ? undefined : claudeStatusText(activity)

function hoverText(tab: ClaudeTab): string {
  const hint = t('claude.tab.renameHint')
  const status = activityText(tab)
  return status === undefined ? hint : t('claude.tab.hover', { status, hint })
}

watch(
  () => state.value?.activeId,
  () =>
    strip.value
      ?.querySelector('.tab--active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
  { flush: 'post' },
)

const buttons = (): HTMLElement[] => [
  ...(strip.value?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []),
]

// --- Renaming ------------------------------------------------------------------------------

const renaming = ref<string | null>(null)
const draft = ref('')

async function beginRename({ id, title }: ClaudeTab): Promise<void> {
  renaming.value = id
  draft.value = title
  await nextTick()
  const field = strip.value?.querySelector('input')
  field?.focus()
  field?.select()
}

/** Takes the new name, or drops it. Whatever comes after the first call for a field is ignored. */
function endRename(id: string, keep: boolean): boolean {
  // Removing the field takes its focus away, which would arrive here a second time.
  if (renaming.value !== id) return false
  renaming.value = null
  if (keep) void claude.rename(props.projectId, id, draft.value)
  return true
}

async function onFieldKeydown(event: KeyboardEvent, id: string, index: number): Promise<void> {
  if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
  event.preventDefault()
  if (!endRename(id, event.key === 'Enter')) return
  await nextTick()
  buttons()[index]?.focus()
}

// --- Keys ----------------------------------------------------------------------------------

/** The keys of a tab list: arrows, Home and End choose, Delete closes, F2 renames. */
function onKeydown(event: KeyboardEvent, index: number, tab: ClaudeTab): void {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (event.key === 'F2') {
    event.preventDefault()
    void beginRename(tab)
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    emit('close', tab.id)
    return
  }
  const count = tabs.value.length
  const targets: Partial<Record<string, number>> = {
    ArrowLeft: (index - 1 + count) % count,
    ArrowRight: (index + 1) % count,
    Home: 0,
    End: count - 1,
  }
  const targetIndex = targets[event.key] ?? -1
  const target = tabs.value[targetIndex]
  if (!target) return
  event.preventDefault()
  // The cursor stays on the tabs, so that the keys go on working.
  claude.activate(props.projectId, target.id, { focus: false })
  buttons()[targetIndex]?.focus()
}
</script>

<template>
  <div ref="strip" class="strip" role="tablist" :aria-label="t('claude.tabs.label')">
    <div
      v-for="(tab, index) in tabs"
      :key="tab.id"
      class="tab"
      :class="{ 'tab--active': tab.id === state?.activeId, 'tab--ended': ending(tab) !== null }"
      role="presentation"
    >
      <input
        v-if="renaming === tab.id"
        v-model="draft"
        type="text"
        class="field"
        :aria-label="t('claude.tab.nameField')"
        :maxlength="sessionTitleLimit"
        autocomplete="off"
        spellcheck="false"
        @keydown="onFieldKeydown($event, tab.id, index)"
        @blur="endRename(tab.id, true)"
      />
      <template v-else>
        <button
          type="button"
          class="select"
          role="tab"
          :aria-selected="tab.id === state?.activeId"
          :aria-description="activityText(tab)"
          :data-phase="tab.activity.phase"
          :tabindex="tab.id === state?.activeId ? 0 : -1"
          :title="hoverText(tab)"
          aria-keyshortcuts="F2"
          @click="claude.activate(projectId, tab.id)"
          @dblclick="beginRename(tab)"
          @keydown="onKeydown($event, index, tab)"
        >
          <!-- The shape tells the status, the color only helps. -->
          <span
            v-if="sessionMark(tab)"
            class="mark"
            :data-mark="sessionMark(tab)"
            aria-hidden="true"
          /><span class="name">{{ tab.title }}</span
          ><span v-if="ending(tab)" class="ending"> · {{ ending(tab) }}</span>
        </button>
        <!-- For the mouse. The keyboard and screen readers close with Delete on the tab,
             because a tab list may only contain tabs. -->
        <button
          type="button"
          class="close"
          tabindex="-1"
          aria-hidden="true"
          :title="t('claude.tab.close', { title: tab.title })"
          @mousedown.prevent
          @click="emit('close', tab.id)"
        >
          ×
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.strip {
  display: flex;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.tab {
  display: flex;
  flex: none;
  align-items: center;
  border-right: 1px solid var(--color-line);
  color: var(--color-text-secondary);
  font-weight: 400;
}

.tab:first-child {
  border-left: 1px solid var(--color-line);
}

.tab--active {
  background: var(--color-sidebar);
  box-shadow: inset 0 2px 0 var(--color-accent);
  color: var(--color-text);
  font-weight: 500;
}

button {
  padding: 0;
  background: none;
  border: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.select {
  display: flex;
  align-items: center;
  align-self: stretch;
  padding: 0 var(--space-1) 0 var(--space-3);
  white-space: pre;
}

.name {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Working is a dot and waiting a square, as in the design. The others have shapes of their
   own, so that no two differ in color alone. */
.mark {
  flex: none;
  width: 8px;
  height: 8px;
  margin-right: var(--space-15);
}

.mark[data-mark='working'] {
  border-radius: 50%;
  background: var(--color-working-mark);
}

.mark[data-mark='waiting'] {
  border-radius: 2px;
  background: var(--color-waiting-mark);
}

/* A ring: ready for a prompt. */
.mark[data-mark='idle'] {
  border: 1.5px solid var(--color-text-muted);
  border-radius: 50%;
}

/* A check mark. */
.mark[data-mark='done'] {
  width: 10px;
  height: 10px;
  background: var(--color-accent);
  clip-path: polygon(0 55%, 16% 39%, 38% 61%, 84% 12%, 100% 28%, 38% 93%);
}

/* A triangle. */
.mark[data-mark='error'] {
  width: 10px;
  height: 9px;
  background: var(--color-error);
  clip-path: polygon(50% 0, 100% 100%, 0 100%);
}

/* A flat bar. */
.mark[data-mark='ended'] {
  height: 2px;
  background: var(--color-text-muted);
}

.ending {
  color: var(--color-text-muted);
  font-weight: 400;
}

.close {
  width: 16px;
  height: 16px;
  margin-right: var(--space-15);
  border-radius: var(--radius-small);
  color: var(--color-text-muted);
  line-height: 1;
}

.close:hover {
  background: var(--color-rail);
}

.field {
  width: 140px;
  min-height: var(--control-height-s);
  margin: 0 var(--space-15);
  padding: 0 var(--space-15);
  background: var(--color-surface);
  border: 1px solid var(--color-field-border);
  border-radius: var(--radius);
  color: var(--color-text);
  font: inherit;
}

button:focus-visible,
.field:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}
</style>
