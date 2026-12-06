<script setup lang="ts">
import { onMounted } from 'vue'
import { useAppStore } from '../../stores/app'

const store = useAppStore()
onMounted(() => store.load())
</script>

<template>
  <p v-if="store.info" class="app-info" data-testid="app-info">
    {{ store.info.name }} · Version {{ store.info.version }}
  </p>
  <p v-else-if="store.failed" class="app-info" role="alert">
    App-Informationen konnten nicht geladen werden.
  </p>
</template>

<style scoped>
.app-info {
  margin: 0;
}
</style>
