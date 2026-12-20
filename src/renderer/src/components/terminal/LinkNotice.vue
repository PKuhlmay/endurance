<script setup lang="ts">
import { useTerminalStore } from '../../stores/terminal'
import AppNotice from '../app/AppNotice.vue'

/** Why a click on a path to an HTML file in a terminal or Claude session opened nothing. */
const terminal = useTerminalStore()
</script>

<template>
  <AppNotice
    v-if="terminal.linkNotice"
    :text="terminal.linkNotice"
    kind="error"
    compact
    data-testid="link-notice"
    @dismiss="terminal.dismissLinkNotice()"
  />
</template>
