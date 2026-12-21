<script setup lang="ts">
import type { StartFailure } from '../../../../shared/start'
import { show } from '../../i18n'
import AppNotice from '../app/AppNotice.vue'

/** Why a clone or a new project failed, with what git said under "Details". */
defineProps<{ failure: StartFailure; dismissible?: boolean }>()
const emit = defineEmits<{ dismiss: [] }>()
</script>

<template>
  <AppNotice
    :text="show(failure.message)"
    kind="error"
    :details="failure.detail"
    :dismissible="dismissible ?? false"
    data-testid="start-failure"
    @dismiss="emit('dismiss')"
  />
</template>
