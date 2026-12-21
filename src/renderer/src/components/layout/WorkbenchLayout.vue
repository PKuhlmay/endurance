<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { t } from '../../i18n'
import { centerMinWidth, useLayoutStore } from '../../stores/layout'
import EmptyPanel from './EmptyPanel.vue'
import PaneSeparator from './PaneSeparator.vue'
import { useColumnFold } from './use-column-fold'
import { useNavigation } from './use-navigation'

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
// F6, Ctrl+Tab and Ctrl+PageUp/PageDown (IDE-167).
useNavigation()
// The keys that fold a side column away (IDE-175).
useColumnFold()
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
          <span class="no-project">{{ t('layout.noProject') }}</span>
        </slot>
      </div>
      <div class="title-space" />
      <slot name="title-search" />
    </header>

    <div class="workspace">
      <!-- Tools, not links: a group of buttons, and no navigation landmark (IDE-176). -->
      <div
        class="tool-rail"
        role="group"
        :aria-label="t('layout.tools')"
        data-testid="area-tool-rail"
      >
        <slot name="tool-rail" />
      </div>

      <div ref="columns" class="columns">
        <!-- A folded column is hidden, not removed: what runs in it goes on running. -->
        <aside
          v-show="!layout.folded.left"
          id="pane-left"
          class="left"
          :aria-label="t('layout.left')"
          :style="{ width: px(layout.sizes.left) }"
        >
          <!-- File tree or project search; each brings its own name. -->
          <section class="area files" data-testid="area-files">
            <slot name="files">
              <EmptyPanel :title="t('layout.files.title')" :hint="t('layout.files.empty')" />
            </slot>
          </section>
          <section
            class="area changes"
            :aria-label="t('layout.changes.title')"
            data-testid="area-changes"
          >
            <slot name="changes">
              <EmptyPanel :title="t('layout.changes.title')" :hint="t('layout.changes.empty')" />
            </slot>
          </section>
        </aside>

        <PaneSeparator
          v-show="!layout.folded.left"
          pane="left"
          :label="t('layout.left.width')"
          controls="pane-left"
        />

        <main class="center" :style="{ minWidth: px(centerMinWidth) }">
          <section
            class="area editor"
            :aria-label="t('layout.editor.label')"
            data-testid="area-editor"
          >
            <slot name="editor">
              <EmptyPanel header="bar" :hint="t('layout.editor.empty')" />
            </slot>
          </section>

          <!-- Hidden, not removed, so that the shell below goes on running. -->
          <PaneSeparator
            v-show="layout.bottomVisible"
            pane="bottom"
            :label="t('layout.bottom.height')"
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
              :aria-label="t('layout.terminal.title')"
              data-testid="area-terminal"
            >
              <slot name="terminal">
                <EmptyPanel
                  :title="t('layout.terminal.title')"
                  header="compact-bar"
                  :hint="t('layout.terminal.empty')"
                />
              </slot>
            </section>
            <section
              v-show="layout.bottomShown.gitLog"
              class="area git-log"
              :class="{ 'git-log--alone': !layout.bottomShown.terminal }"
              :aria-label="t('layout.gitLog.title')"
              data-testid="area-git-log"
            >
              <slot name="git-log">
                <EmptyPanel
                  :title="t('layout.gitLog.title')"
                  header="compact-bar"
                  :hint="t('layout.gitLog.empty')"
                />
              </slot>
            </section>
          </div>
        </main>

        <PaneSeparator
          v-show="!layout.folded.right"
          pane="right"
          :label="t('layout.right.width')"
          controls="pane-right"
        />

        <aside
          v-show="!layout.folded.right"
          id="pane-right"
          class="area right"
          aria-label="Claude"
          :style="{ width: px(layout.sizes.right) }"
          data-testid="area-claude"
        >
          <slot name="claude">
            <EmptyPanel title="Claude" header="bar" :hint="t('layout.claude.empty')" />
          </slot>
        </aside>
      </div>
    </div>

    <footer class="status-bar" data-testid="area-status-bar">
      <div class="status-start"><slot name="status-start" /></div>
      <div class="status-end"><slot name="status-end" /></div>
    </footer>
  </div>
</template>

<style scoped>
.workbench {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

/* Moves the window. Everything in it that can be operated has to opt out. */
.title-bar {
  display: flex;
  flex-shrink: 0;
  align-items: flex-end;
  gap: var(--space-1);
  height: var(--titlebar-height);
  padding: 0 var(--space-3) 0 var(--traffic-lights-space);
  background: var(--color-chrome);
  border-bottom: 1px solid var(--color-line);
  user-select: none;
}

/* A handle only where the page draws the title bar; elsewhere the system's own is the handle (IDE-164). */
:root[data-platform='darwin'] .title-bar {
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
  gap: var(--space-1);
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
  gap: var(--space-15);
  padding: 10px 0;
  background: var(--color-rail);
  border-right: 1px solid var(--color-line);
  /* At a large zoom the window is low: the rail scrolls, so that no button is out of reach (IDE-175). */
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: thin;
}

/* Where the three columns do not fit even at their minimum (a large zoom in a small window), the
   row scrolls sideways instead of squeezing the editor column away (IDE-175). */
.columns {
  display: flex;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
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
  padding: 0 var(--space-3);
  overflow: hidden;
  background: var(--color-chrome);
  border-top: 1px solid var(--color-line);
  color: var(--color-text-secondary);
  font-size: var(--font-size-small);
  white-space: nowrap;
  user-select: none;
}

/* The left group gives way when the bar is full: its entries shorten, and what does not fit is
   cut at the group's edge. The right group (cursor, language, usage) always stays whole; only a
   notice in it, which can be a whole sentence, shortens and leaves the left group its room. */
.status-start,
.status-end {
  display: flex;
  align-items: center;
  gap: 18px;
  min-width: 0;
}

.status-start {
  flex: 1 1 0;
  /* Room at both ends for the padding that buttons take back by a negative margin, which the
     edge would cut off otherwise. */
  margin: 0 calc(-1 * var(--space-15));
  padding: 0 var(--space-15);
  overflow: hidden;
}

.status-end {
  flex: none;
}

.status-end:has(.notice--compact) {
  max-width: 60%;
}

.status-start > :slotted(*) {
  min-width: 0;
}
</style>
