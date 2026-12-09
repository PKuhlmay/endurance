<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { useLayoutStore } from '../../stores/layout'
import EmptyPanel from './EmptyPanel.vue'
import PaneSeparator from './PaneSeparator.vue'

/** The window frame of the "Werkbank" design. Each area is a named slot. */
defineSlots<{
  'project-tabs'?(): unknown
  'title-search'?(): unknown
  'tool-rail'?(): unknown
  files?(): unknown
  changes?(): unknown
  editor?(): unknown
  terminal?(): unknown
  'git-log'?(): unknown
  claude?(): unknown
  'status-start'?(): unknown
  'status-end'?(): unknown
}>()

const layout = useLayoutStore()
const columns = useTemplateRef<HTMLElement>('columns')
let observer: ResizeObserver | undefined

onMounted(() => {
  const element = columns.value
  if (element === null) return
  const measure = (): void =>
    layout.setArea({ width: element.clientWidth, height: element.clientHeight })
  observer = new ResizeObserver(measure)
  observer.observe(element)
  measure()
})
onBeforeUnmount(() => observer?.disconnect())

const px = (size: number): string => `${size}px`
</script>

<template>
  <div class="workbench">
    <header class="title-bar" data-testid="area-title-bar">
      <div class="project-tabs" data-testid="area-project-tabs">
        <slot name="project-tabs">
          <span class="no-project">Noch kein Projekt geöffnet</span>
        </slot>
      </div>
      <div class="title-space" />
      <slot name="title-search" />
    </header>

    <div class="workspace">
      <nav class="tool-rail" aria-label="Werkzeuge" data-testid="area-tool-rail">
        <slot name="tool-rail" />
      </nav>

      <div ref="columns" class="columns">
        <aside
          id="pane-left"
          class="left"
          aria-label="Dateien und Änderungen"
          :style="{ width: px(layout.sizes.left) }"
        >
          <!-- File tree or project search; each brings its own name. -->
          <section class="area files" data-testid="area-files">
            <slot name="files">
              <EmptyPanel title="Dateien" hint="Noch kein Dateibaum." />
            </slot>
          </section>
          <section class="area changes" aria-label="Änderungen" data-testid="area-changes">
            <slot name="changes">
              <EmptyPanel title="Änderungen" hint="Noch keine Änderungen." />
            </slot>
          </section>
        </aside>

        <PaneSeparator pane="left" label="Breite der linken Spalte" controls="pane-left" />

        <main class="center">
          <section class="area editor" aria-label="Editor" data-testid="area-editor">
            <slot name="editor">
              <EmptyPanel header="bar" hint="Keine Datei geöffnet." />
            </slot>
          </section>

          <!-- Hidden, not removed, so that the shell below goes on running. -->
          <PaneSeparator
            v-show="layout.bottomVisible"
            pane="bottom"
            label="Höhe der unteren Fläche"
            controls="pane-bottom"
          />

          <div
            v-show="layout.bottomVisible"
            id="pane-bottom"
            class="bottom"
            :style="{ height: px(layout.sizes.bottom) }"
          >
            <section
              v-show="layout.bottomShown.terminal"
              class="area terminal"
              aria-label="Terminal"
              data-testid="area-terminal"
            >
              <slot name="terminal">
                <EmptyPanel title="Terminal" header="compact-bar" hint="Noch kein Terminal." />
              </slot>
            </section>
            <section
              v-show="layout.bottomShown.gitLog"
              class="area git-log"
              :class="{ 'git-log--alone': !layout.bottomShown.terminal }"
              aria-label="Git-Verlauf"
              data-testid="area-git-log"
            >
              <slot name="git-log">
                <EmptyPanel title="Git-Verlauf" header="compact-bar" hint="Noch kein Verlauf." />
              </slot>
            </section>
          </div>
        </main>

        <PaneSeparator pane="right" label="Breite der rechten Spalte" controls="pane-right" />

        <aside
          id="pane-right"
          class="area right"
          aria-label="Claude"
          :style="{ width: px(layout.sizes.right) }"
          data-testid="area-claude"
        >
          <slot name="claude">
            <EmptyPanel title="Claude" header="bar" hint="Noch keine Claude-Sitzung." />
          </slot>
        </aside>
      </div>
    </div>

    <footer class="status-bar" data-testid="area-status-bar">
      <slot name="status-start" />
      <span class="status-space" />
      <slot name="status-end" />
    </footer>
  </div>
</template>

<style scoped>
.workbench {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
}

/* Moves the window. Everything in it that can be operated has to opt out. */
.title-bar {
  display: flex;
  flex-shrink: 0;
  align-items: flex-end;
  gap: 4px;
  height: var(--titlebar-height);
  padding: 0 12px 0 var(--traffic-lights-space);
  background: var(--color-chrome);
  border-bottom: 1px solid var(--color-line);
  user-select: none;
  -webkit-app-region: drag;
}

.title-bar
  :deep(:is(a, button, input, select, textarea, [tabindex], [role='button'], [role='tab'])) {
  -webkit-app-region: no-drag;
}

/* Takes all the room the title bar has: the parked tabs sit at its right end (IDE-127). */
.project-tabs {
  display: flex;
  flex: 1 1 auto;
  align-items: flex-end;
  align-self: stretch;
  gap: 4px;
  min-width: 0;
}

.no-project {
  align-self: center;
  color: var(--color-text-muted);
  white-space: nowrap;
}

/* Never gone: however much the title bar holds, there is a place to drag the window by. */
.title-space {
  flex: 0 0 48px;
}

.workspace {
  display: flex;
  flex: 1;
  min-height: 0;
}

.tool-rail {
  display: flex;
  flex: 0 0 var(--rail-width);
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 10px 0;
  background: var(--color-rail);
  border-right: 1px solid var(--color-line);
}

.columns {
  display: flex;
  flex: 1;
  min-width: 0;
}

/* No content may push an area beyond its size. */
.area {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.left,
.right {
  display: flex;
  flex: none;
  flex-direction: column;
  background: var(--color-sidebar);
}

.files {
  display: flex;
  flex: 1;
  flex-direction: column;
}

/* As high as its content, but the file tree always keeps the larger part. A column, so that
   what is in it can scroll a part of its own. */
.changes {
  display: flex;
  flex: none;
  flex-direction: column;
  max-height: 60%;
  overflow: auto;
  background: var(--color-surface);
  border-top: 1px solid var(--color-line);
}

.center {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  background: var(--color-surface);
}

.editor {
  display: flex;
  flex: 1;
  flex-direction: column;
}

.bottom {
  display: flex;
  flex: none;
}

.terminal,
.git-log {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
}

.git-log {
  border-left: 1px solid var(--color-line);
}

.git-log--alone {
  border-left: 0;
}

.status-bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 18px;
  height: var(--statusbar-height);
  padding: 0 12px;
  overflow: hidden;
  background: var(--color-chrome);
  border-top: 1px solid var(--color-line);
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
  white-space: nowrap;
  user-select: none;
}

.status-space {
  flex: 1;
}
</style>
