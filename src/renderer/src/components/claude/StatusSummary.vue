<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  ref,
  useTemplateRef,
  type CSSProperties,
} from 'vue'
import { runningSessionGroups, totalSummaryText } from '../../claude/status-summary'
import { useClaudeStore } from '../../stores/claude'
import { useProjectsStore } from '../../stores/projects'

// Loaded when it is first opened, not before the first paint (IDE-186).
const SessionsWindow = defineAsyncComponent(() => import('./SessionsWindow.vue'))

/** The Claude sessions of all projects, in the status bar. A click lists them. */
const claude = useClaudeStore()
const projects = useProjectsStore()

const text = computed(() =>
  totalSummaryText(
    projects.projects.map(({ id, name }) => ({ name, tabs: claude.stateOf(id)?.tabs ?? [] })),
  ),
)
const groups = computed(() =>
  runningSessionGroups(
    projects.projects.map(({ id, name }) => ({
      id,
      name,
      tabs: claude.stateOf(id)?.tabs ?? [],
      copies: claude.stateOf(id)?.copies.sessions ?? {},
    })),
  ),
)

const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const open = ref(false)
const anchor = ref<CSSProperties>({})

function show(): void {
  // A click on the item while the window is open lands on the dialog's backdrop and closes it.
  if (open.value) return
  const left = trigger.value?.getBoundingClientRect().left ?? 8
  anchor.value = { left: `${Math.max(8, left)}px`, bottom: 'calc(var(--statusbar-height) + 6px)' }
  open.value = true
}

async function jump(projectId: string, sessionId: string): Promise<void> {
  // The window has given the focus back; the terminal takes it once the project is in front.
  await nextTick()
  projects.activate(projectId)
  claude.activate(projectId, sessionId)
}
</script>

<template>
  <!-- Always there: screen readers only announce changes of a live region that they know. -->
  <span
    class="claude-summary"
    :class="{ 'visually-hidden': text === '' }"
    role="status"
    data-testid="claude-summary"
  >
    <button
      v-if="text !== ''"
      ref="trigger"
      type="button"
      class="trigger"
      :title="text"
      aria-haspopup="dialog"
      @click="show"
    >
      {{ text }}
    </button>
  </span>
  <SessionsWindow
    v-if="open"
    :groups="groups"
    :anchor="anchor"
    @close="open = false"
    @jump="jump"
  />
</template>

<style scoped>
/* With many projects it gives way, and says the rest on hover. */
.claude-summary {
  min-width: 0;
  /* The trigger's padding is taken back here, so that the text stays where it was. A negative
     margin on the trigger itself would make the wrapper narrower than the trigger, and the
     trigger's max-width would then cut its own text. */
  margin: 0 -6px;
  overflow: hidden;
}

.claude-summary.visually-hidden {
  margin: 0;
}

.trigger {
  display: block;
  max-width: 100%;
  min-height: var(--control-height-xs);
  padding: 0 var(--space-15);
  overflow: hidden;
  background: none;
  border: 0;
  border-radius: var(--radius-small);
  color: inherit;
  font: inherit;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.trigger:hover {
  background: var(--color-selection);
}

.trigger:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}
</style>
