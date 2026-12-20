<script setup lang="ts">
import { computed } from 'vue'
import type { RestartMode } from '../../../../shared/claude'
import { t } from '../../i18n'
import type { SessionProblem } from '../../stores/claude'
import AppNotice from '../app/AppNotice.vue'

/** Why a session does not run, and what the user can do about it. */
const props = defineProps<{
  title: string
  problem: SessionProblem
  /** With `folder-gone`: the folder was a copy of the project. */
  lostCopy: boolean
}>()
const emit = defineEmits<{ restart: [mode: RestartMode]; close: [] }>()

const text = computed(() => {
  const { title } = props
  switch (props.problem.kind) {
    case 'folder-gone': {
      const values = { title, folder: props.problem.folder }
      // What starting over would mean for somebody who counted on a copy.
      return props.lostCopy
        ? t('claude.resume.folderGoneCopy', values)
        : t('claude.resume.folderGone', values)
    }
    case 'not-resumed':
      return t('claude.resume.notResumed', { title })
    case 'ended':
      return t('claude.resume.ended', { title })
    default:
      return t('claude.resume.notStarted', { title })
  }
})

// A new conversation is always the user's choice, never what happens by itself.
const startOver = computed<{ mode: RestartMode; label: string }>(() =>
  props.problem.kind === 'folder-gone'
    ? { mode: 'fresh-in-project', label: t('claude.resume.startOverInProject') }
    : { mode: 'fresh', label: t('claude.resume.startOver') },
)

/** What claude was doing is not lost: "continue" for a session that has simply ended. */
const retryLabel = computed(() =>
  props.problem.kind === 'ended' ? t('claude.resume.continue') : t('claude.resume.retry'),
)
</script>

<template>
  <!-- The last button forgets the session, so it says so instead of "×" (IDE-195). -->
  <AppNotice
    :text="text"
    kind="warning"
    :dismiss-label="t('claude.resume.close')"
    data-testid="resume-notice"
    @dismiss="emit('close')"
  >
    <!-- The way on first, so that it is where the keyboard arrives. -->
    <button type="button" class="button" @click="emit('restart', 'resume')">{{ retryLabel }}</button>
    <button type="button" class="button" @click="emit('restart', startOver.mode)">
      {{ startOver.label }}
    </button>
  </AppNotice>
</template>
