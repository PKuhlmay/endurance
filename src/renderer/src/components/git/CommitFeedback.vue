<script setup lang="ts">
import { show } from '../../i18n'
import type { CommitFailure } from '../../stores/git-commit'
import AppNotice from '../app/AppNotice.vue'

/**
 * What the last commit did: why it failed, with git's and the hook's own words under "Details",
 * or what it made. The notice says its own text to a screen reader (IDE-172).
 */
defineProps<{
  failure: CommitFailure | null
  notice: string | null
  /**
   * For a host that is hidden while it is empty, as a popover is: it says its text through
   * `announce` itself, since a notice that is not shown yet is silent.
   */
  quiet?: boolean
}>()
const emit = defineEmits<{ dismiss: [] }>()
</script>

<template>
  <AppNotice
    v-if="failure"
    class="feedback"
    :text="failure.text"
    :details="failure.detail ? show(failure.detail) : null"
    details-open
    kind="error"
    :announced="!quiet"
    data-testid="commit-failure"
    @dismiss="emit('dismiss')"
  />
  <AppNotice
    v-else-if="notice"
    class="feedback"
    :text="notice"
    :announced="!quiet"
    data-testid="commit-notice"
    @dismiss="emit('dismiss')"
  />
</template>

<style scoped>
/* A box in a form or a popover, not a strip above a pane. */
.feedback {
  border: 1px solid var(--color-line);
  border-radius: var(--radius);
  font-size: var(--font-size-small);
}
</style>
