<script setup lang="ts">
import { computed } from 'vue'
import { languageServerNames, serverFor } from '../../../../shared/language'
import { languageOf } from '../../editor/languages'
import { show, t } from '../../i18n'
import { useEditorStore } from '../../stores/editor'
import { useLanguageStore } from '../../stores/language'
import { useProjectsStore } from '../../stores/projects'
import AppNotice from '../app/AppNotice.vue'
import type { NoticeKind } from '../app/notice'

/** Cursor position and language of the file in front, in the status bar. */
const editor = useEditorStore()
const projects = useProjectsStore()
const language = useLanguageStore()

const buffer = computed(() => {
  const project = projects.active
  const path = project ? editor.stateOf(project.id)?.activePath : null
  const found = project && path ? editor.bufferOf(project.id, path) : undefined
  return found?.status === 'ready' ? found : null
})

/**
 * What the user has to know about the server of the file in front: only when it is not there.
 * The notice says it to a screen reader, and in the status bar, which cuts it off, "…" opens the
 * whole text with a way to copy it (IDE-172).
 */
const serverNotice = computed((): { text: string; kind: NoticeKind } | null => {
  const shown = buffer.value
  const server = shown ? serverFor(shown.path) : null
  if (!shown || server === null) return null
  const view = language.viewOf(shown.projectId, server)
  const serverName = languageServerNames[server]
  if (view?.state === 'restarting') {
    return { text: t('editor.status.serverRestarting', { server: serverName }), kind: 'information' }
  }
  // The main process knows what the user can do about it ("brew install …", "Kein Build gefunden …").
  if (view?.state === 'failed') {
    return {
      kind: 'error',
      text: view.notice
        ? t('editor.status.serverUnavailableWith', { server: serverName, notice: show(view.notice) })
        : t('editor.status.serverUnavailable', { server: serverName }),
    }
  }
  return view?.state === 'running' && view.notice
    ? { text: show(view.notice), kind: 'warning' }
    : null
})
</script>

<template>
  <template v-if="buffer">
    <AppNotice
      v-if="serverNotice"
      :text="serverNotice.text"
      :kind="serverNotice.kind"
      compact
      :dismissible="false"
      data-testid="language-server"
    />
    <span data-testid="cursor-position">{{
      t('editor.status.cursor', { line: String(buffer.line), column: String(buffer.column) })
    }}</span>
    <span data-testid="file-language">{{ languageOf(buffer.path).name }}</span>
  </template>
</template>
