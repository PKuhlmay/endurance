<script setup lang="ts">
// The two live regions for `announce` (IDE-172), mounted for good in App.vue.
import { computed } from 'vue'
import { liveHost, liveText } from './announcer'

// Teleported into the open modal dialog, if there is one: see `liveHost`.
const host = computed(() => liveHost.value ?? 'body')
</script>

<template>
  <Teleport :to="host">
    <div class="live-regions">
      <!-- No `role`: a status or alert role would count as one more message in every list of them. -->
      <div aria-live="polite" aria-atomic="true" data-testid="live-polite">
        {{ liveText.polite }}
      </div>
      <div aria-live="assertive" aria-atomic="true" data-testid="live-assertive">
        {{ liveText.assertive }}
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* Not on screen and not in the way of a click, but in the accessibility tree. */
.live-regions {
  position: fixed;
  top: 0;
  left: 0;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  pointer-events: none;
}
</style>
