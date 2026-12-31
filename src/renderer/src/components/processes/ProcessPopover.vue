<script setup lang="ts">
import { onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import type { RunningProcess } from '../../../../shared/processes'
import { keepFocus } from '../../a11y/focus'
import { useSaidText } from '../../a11y/say-text'
import { useModalDialog } from '../../composables/use-modal-dialog'
import { t } from '../../i18n'
import { runTime } from '../../processes/format'
import { useProcessesStore } from '../../stores/processes'
import { everyWhileVisible } from '../../while-visible'

/**
 * What runs in all open projects, below the title bar: a modal dialog like the usage popover; Esc
 * and a click outside close it. A click on a row goes to the terminal or the Claude session.
 */
defineProps<{
  /** The distance from the right edge of the window, where the dialog ends. */
  right: number
}>()
const emit = defineEmits<{ close: []; jump: [projectId: string, terminalId: string] }>()

const store = useProcessesStore()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const heading = useTemplateRef<HTMLElement>('heading')

const now = ref(Date.now())
onBeforeUnmount(everyWhileVisible(() => (now.value = Date.now()), 1000))

useSaidText(() => store.error, 'assertive')

let closed = false
function close(): void {
  if (closed) return
  closed = true
  // Gives the focus back to where it was, which removing the dialog would not do.
  dialog.value?.close()
  emit('close')
}
const modal = useModalDialog(dialog, { close })

function jump(projectId: string, terminalId: string): void {
  close()
  emit('jump', projectId, terminalId)
}

// A row goes with its process, and the button that had the focus with it.
watch(
  () => store.count,
  () => keepFocus(() => heading.value),
)

/** Whether the script of this terminal can be run again; other commands are only stopped. */
const isScript = ({ source }: RunningProcess): boolean => source === 'script'
// As text: a port is not a quantity to group by thousands.
const address = (port: number): string => t('processes.port', { port: String(port) })
</script>

<template>
  <dialog
    ref="dialog"
    class="dialog dialog--popup process-popover"
    data-testid="process-popover"
    aria-labelledby="process-popover-title"
    :style="{ right: `${right}px` }"
    @cancel="modal.onCancel"
    @close="modal.onClose"
    @mousedown="modal.onMouseDown"
  >
    <div class="content">
      <header class="head">
        <h2 id="process-popover-title" ref="heading" tabindex="-1">{{ t('processes.title') }}</h2>
        <button type="button" class="button button--small" @click="close">{{ t('common.close') }}</button>
      </header>
      <p v-if="store.error" class="error">{{ store.error }}</p>
      <p v-if="store.count === 0" class="empty">{{ t('processes.empty') }}</p>

      <section v-for="group in store.groups" :key="group.project.id" :aria-label="group.project.name">
        <h3>
          {{ group.project.name }}
          <span v-if="group.current" class="current">{{ t('processes.current') }}</span>
        </h3>
        <ul>
          <li v-for="script in group.crashed" :key="script.terminalId" class="row" data-testid="process-row">
            <span class="mark mark--crashed" />
            <div class="text">
              <button type="button" class="name" @click="jump(group.project.id, script.terminalId)">
                {{ script.name }}
              </button>
              <span class="facts">
                <span>{{ store.originOf(group.project.id, script.terminalId, null) }}</span>
                <span class="failed">{{ t('processes.crashed', { code: String(script.exitCode ?? '') }) }}</span>
              </span>
            </div>
            <button
              type="button"
              class="icon-button act"
              :aria-label="t('processes.restart.named', { name: script.name })"
              :title="t('processes.restart')"
              @click="store.restart(group.project.id, script.terminalId)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2v3h-3" /></svg>
            </button>
          </li>
          <li v-for="process in group.running" :key="process.id" class="row" data-testid="process-row">
            <span class="mark" :class="{ 'mark--ending': process.state !== 'running' }" />
            <div class="text">
              <button type="button" class="name" @click="jump(group.project.id, process.terminalId)">
                {{ process.name }}
              </button>
              <span class="facts">
                <span>{{ store.originOf(group.project.id, process.terminalId, process.session) }}</span>
                <template v-if="process.state === 'running'">
                  <button
                    v-for="port in process.ports"
                    :key="port"
                    type="button"
                    class="port"
                    :title="t('processes.port.open', { port: String(port) })"
                    @click="store.openPort(process.id, port)"
                  >
                    {{ address(port) }}
                  </button>
                  <span>{{ runTime(now - process.startedAt) }}</span>
                </template>
                <span v-else-if="process.state === 'ending'">{{ t('processes.ending') }}</span>
                <span v-else class="failed">{{ t('processes.stuck') }}</span>
              </span>
            </div>
            <button
              v-if="process.state === 'stuck'"
              type="button"
              class="button button--small act"
              :aria-label="t('processes.force.named', { name: process.name })"
              @click="store.stop(process, true)"
            >
              {{ t('processes.force') }}
            </button>
            <template v-else>
              <button
                v-if="isScript(process)"
                type="button"
                class="icon-button act"
                :aria-label="t('processes.restart.named', { name: process.name })"
                :title="t('processes.restart')"
                :disabled="process.state === 'ending'"
                @click="store.restart(group.project.id, process.terminalId)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2v3h-3" /></svg>
              </button>
              <button
                type="button"
                class="icon-button act act--stop"
                :aria-label="t('processes.stop.named', { name: process.name })"
                :title="t('processes.stop')"
                :aria-disabled="process.state === 'ending'"
                @click="process.state === 'running' && store.stop(process)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <rect class="solid" x="3.5" y="3.5" width="9" height="9" rx="1.5" />
                </svg>
              </button>
            </template>
          </li>
        </ul>
      </section>

      <footer v-if="store.count > 1" class="foot">
        <button type="button" class="button button--small" @click="store.stopAll()">
          {{ t('processes.stopAll') }}
        </button>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
/* Below the title bar, ending where the item ends. */
.process-popover {
  position: fixed;
  top: calc(var(--titlebar-height) - 2px);
  bottom: auto;
  left: auto;
  width: 390px;
  max-width: calc(100vw - var(--dialog-inset-x));
  max-height: calc(100vh - var(--dialog-inset-y));
  margin: 0;
  overflow: auto;
  font-size: var(--font-size-ui);
}

.content {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) 0;
}

.head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 0 var(--space-4);
}

h2,
h3 {
  margin: 0;
  font-size: var(--font-size-ui);
  font-weight: 600;
}

h3 {
  padding: var(--space-1) var(--space-4);
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
}

.current {
  margin-left: var(--space-1);
  color: var(--color-text-muted);
  font-weight: 400;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-15) var(--space-4);
}

.row:hover {
  background: var(--color-hover);
}

.mark {
  flex: none;
  width: 8px;
  height: 8px;
  background: var(--color-run);
  border-radius: 50%;
}

.mark--ending {
  background: var(--color-text-muted);
}

/* Another shape too: the colour alone does not say it. */
.mark--crashed {
  background: var(--color-error);
  border-radius: 1px;
}

.text {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
}

.name {
  max-width: 100%;
  overflow: hidden;
  font-family: var(--font-code);
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The whole row is the target; what else can be pressed in it lies above. */
.name::after {
  position: absolute;
  inset: 0;
  content: '';
}

.name:focus-visible {
  outline: none;
}

.name:focus-visible::after {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset-inset);
}

.act,
.port {
  position: relative;
  z-index: var(--z-raised);
}

.facts {
  display: flex;
  flex-wrap: wrap;
  max-width: 100%;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
}

.facts > :not(:first-child)::before {
  margin: 0 var(--space-1);
  color: var(--color-text-muted);
  content: '·';
}

.port {
  color: var(--color-accent);
}

.port:hover {
  text-decoration: underline;
}

.failed,
.error {
  color: var(--color-error);
}

.act--stop {
  color: var(--color-error);
}

.solid {
  fill: currentColor;
  stroke: none;
}

.empty,
.error {
  margin: 0;
  padding: var(--space-1) var(--space-4);
}

.empty {
  color: var(--color-text-muted);
}

.foot {
  display: flex;
  justify-content: flex-end;
  padding: var(--space-2) var(--space-4) 0;
  border-top: 1px solid var(--color-line);
}
</style>
