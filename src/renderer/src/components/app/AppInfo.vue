<script setup lang="ts">
import { onMounted } from 'vue'
import { t } from '../../i18n'
import { useAppStore } from '../../stores/app'

const store = useAppStore()
onMounted(() => store.load())
</script>

<template>
  <p v-if="store.info" class="app-info" data-testid="app-info">
    {{ t('app.info', { name: store.info.name, version: store.info.version }) }}
  </p>
  <p v-else-if="store.failed" class="app-info" role="alert">
    {{ t('app.info.failed') }}
  </p>
</template>

<style scoped>
.app-info {
  margin: 0;
}
</style>
