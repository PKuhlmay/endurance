<script setup lang="ts">
import { computed } from 'vue'
import { languageServerNames, serverFor } from '../../../../shared/language'
import { languageOf } from '../../editor/languages'
import { show, t } from '../../i18n'
import { useEditorStore } from '../../stores/editor'
import { useLanguageStore } from '../../stores/language'
import { useProjectsStore } from '../../stores/projects'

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

/** What the user has to know about the server of the file in front: only when it is not there. */
const serverNotice = computed(() => {
  const shown = buffer.value
  const server = shown ? serverFor(shown.path) : null
  if (!shown || server === null) return null
  const view = language.viewOf(shown.projectId, server)
  const serverName = languageServerNames[server]
  if (view?.state === 'restarting') return t('editor.status.serverRestarting', { server: serverName })
  // The main process knows what the user can do about it ("brew install …", "Kein Build gefunden …").
  if (view?.state === 'failed') {
    return view.notice
      ? t('editor.status.serverUnavailableWith', { server: serverName, notice: show(view.notice) })
      : t('editor.status.serverUnavailable', { server: serverName })
  }
  return view?.state === 'running' && view.notice ? show(view.notice) : null
})
</script>

<template>
  <template v-if="buffer">
    <span v-if="serverNotice" data-testid="language-server">{{ serverNotice }}</span>
    <span data-testid="cursor-position">{{
      t('editor.status.cursor', { line: String(buffer.line), column: String(buffer.column) })
    }}</span>
    <span data-testid="file-language">{{ languageOf(buffer.path).name }}</span>
  </template>
</template>
