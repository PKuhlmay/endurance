<script setup lang="ts">
import { computed } from 'vue'
import { baseName } from '../../../../shared/paths'
import { useEditorStore, type FileBuffer } from '../../stores/editor'
import ImageView from './ImageView.vue'

/**
 * An SVG file as an image: what the tab holds, also unsaved. As the source of an `img` it runs
 * no script and loads nothing from the network.
 */
const props = defineProps<{ buffer: FileBuffer }>()
const editor = useEditorStore()

const text = computed(() => {
  // The text is not reactive; the revision says that it changed.
  void props.buffer.revision
  return editor.stateOfBuffer(props.buffer)?.doc.toString() ?? ''
})
const url = computed(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text.value)}`)
const bytes = computed(() => new TextEncoder().encode(text.value).length)
const file = computed(() => baseName(props.buffer.path))
</script>

<template>
  <ImageView :file="file" :url="url" :bytes="bytes" format="SVG" />
</template>
