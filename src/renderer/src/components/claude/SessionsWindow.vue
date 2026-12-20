<script setup lang="ts">
import { onMounted, useTemplateRef, type CSSProperties } from 'vue'
import type { SessionGroup } from '../../claude/status-summary'
import { t } from '../../i18n'
import FloatingWindow from '../layout/FloatingWindow.vue'

/**
 * All running Claude sessions, grouped by project. A click on one jumps to it; arrow keys move
 * between the entries.
 */
defineProps<{ groups: readonly SessionGroup[]; anchor: CSSProperties }>()
const emit = defineEmits<{ close: []; jump: [projectId: string, sessionId: string] }>()

// Not called `window`: that would hide the global one in the template.
const floating = useTemplateRef<InstanceType<typeof FloatingWindow>>('floating')
const list = useTemplateRef<HTMLElement>('list')

const entries = (): HTMLButtonElement[] =>
  Array.from(list.value?.querySelectorAll<HTMLButtonElement>('button.entry') ?? [])

onMounted(() => entries()[0]?.focus())

function onKeydown(event: KeyboardEvent): void {
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  if (step === 0) return
  event.preventDefault()
  const all = entries()
  const active = document.activeElement
  const next = all[all.findIndex((entry) => entry === active) + step]
  next?.focus()
}

function jump(projectId: string, sessionId: string): void {
  // Closes first, so that the focus goes back before the jump moves it into the terminal.
  floating.value?.close()
  emit('jump', projectId, sessionId)
}
</script>

<template>
  <FloatingWindow
    ref="floating"
    :title="t('claude.sessions.title')"
    testid="sessions-window"
    :anchor="anchor"
    :width="420"
    @close="emit('close')"
  >
    <div ref="list" class="groups" @keydown="onKeydown">
      <p v-if="groups.length === 0" class="empty">{{ t('claude.sessions.none') }}</p>
      <section v-for="group in groups" :key="group.projectId" class="group">
        <h3>{{ group.projectName }}</h3>
        <ul>
          <li v-for="session in group.sessions" :key="session.id">
            <button
              type="button"
              class="entry"
              :class="{ 'entry--waiting': session.waiting }"
              data-testid="session-entry"
              @click="jump(group.projectId, session.id)"
            >
              <span class="title">{{ session.title }}</span>
              <span v-if="session.copy" class="copy" :title="t('claude.sessions.inCopy')">
                {{ t('claude.sessions.copy', { name: session.copy }) }}
              </span>
              <span class="state">{{ session.state }}</span>
            </button>
          </li>
        </ul>
      </section>
    </div>
  </FloatingWindow>
</template>

<style scoped>
.groups {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.group h3 {
  margin: 0 0 var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  font-weight: 600;
}

ul {
  display: flex;
  flex-direction: column;
  gap: var(--space-05);
  margin: 0;
  padding: 0;
  list-style: none;
}

.entry {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-15) var(--space-2);
  background: none;
  border: 0;
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.entry:hover {
  background: var(--color-selection);
}

.entry:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.copy {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.state {
  margin-left: auto;
  flex: none;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.entry--waiting .state {
  color: var(--color-text);
  font-weight: 600;
}

.empty {
  margin: 0;
  color: var(--color-text-muted);
}
</style>
