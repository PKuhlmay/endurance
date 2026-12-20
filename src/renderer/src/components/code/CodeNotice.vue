<script setup lang="ts">
import { computed } from 'vue'
import type { Project } from '../../../../shared/projects'
import { useCodeStore } from '../../stores/code'
import AppNotice from '../app/AppNotice.vue'

/** What the last code feature (definition, rename) did or could not do, above the editor. */
const props = defineProps<{ project: Project }>()
const code = useCodeStore()
const notice = computed(() => code.stateOf(props.project.id)?.notice ?? null)

/** A note about what happened goes by itself; an error stays until it is dismissed. */
const noteMs = 10_000
</script>

<template>
  <AppNotice
    v-if="notice"
    :text="notice.text"
    :kind="notice.tone === 'error' ? 'error' : 'information'"
    :details="notice.details"
    :auto-dismiss-ms="notice.tone === 'error' ? 0 : noteMs"
    data-testid="code-notice"
    @dismiss="code.dismissNotice(project.id)"
  />
</template>
