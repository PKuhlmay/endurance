<script setup lang="ts">
import type { StartFailure } from '../../../../shared/start'
import { show } from '../../i18n'

/** Why a clone or a new project failed, with what git said. */
defineProps<{ failure: StartFailure }>()
</script>

<template>
  <div class="failure" role="alert">
    <p>{{ show(failure.message) }}</p>
    <pre v-if="failure.detail">{{ failure.detail }}</pre>
  </div>
</template>

<style scoped>
.failure {
  color: var(--color-error);
  overflow-wrap: anywhere;
}

p {
  margin: 0;
}

pre {
  max-height: 9em;
  margin: var(--space-15) 0 0;
  overflow: auto;
  font-family: var(--font-code);
  font-size: var(--font-size-small);
  white-space: pre-wrap;
  user-select: text;
}
</style>
