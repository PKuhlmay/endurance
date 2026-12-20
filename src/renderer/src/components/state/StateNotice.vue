<script setup lang="ts">
import { computed } from 'vue'
import { show } from '../../i18n'
import { useStateStore } from '../../stores/state'
import AppNotice from '../app/AppNotice.vue'

/** What could not be restored or saved; in the status bar (`compact`) and on the start screen. */
defineProps<{ compact?: boolean }>()
const state = useStateStore()
// The notices are kept as they came and written here, so a change of language rewrites them.
const text = computed(() => state.notices.map(show).join(' '))
</script>

<template>
  <AppNotice
    v-if="state.notices.length > 0"
    :text="text"
    kind="error"
    :compact="compact"
    data-testid="state-notice"
    @dismiss="state.dismissNotice()"
  />
</template>
