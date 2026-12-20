<script setup lang="ts" generic="Action extends string">
import { onBeforeUnmount, onMounted, reactive, useTemplateRef } from 'vue'
import { stepAround } from '../../navigation-keys'

/** A menu at a point of the window, operated with the mouse or the keyboard. */
const props = defineProps<{
  label: string
  x: number
  y: number
  /** A disabled item is greyed out, and the keys skip it. */
  items: readonly {
    action: Action
    label: string
    key?: string
    disabled?: boolean
    /** Shown on hover; for a disabled item the reason. */
    title?: string
    /** What the item does, in a line under it: for an entry that nothing else explains (IDE-196). */
    hint?: string
    /** A line above the item (IDE-127). */
    separatorBefore?: boolean
  }[]
}>()
const emit = defineEmits<{
  choose: [action: Action]
  /** `back`: the focus should return to where it was. */
  close: [back: boolean]
}>()

const menu = useTemplateRef<HTMLElement>('menu')
const place = reactive({ left: props.x, top: props.y })
const buttons = (): HTMLElement[] => [
  ...(menu.value?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []),
]

const onOutside = (event: Event): void => {
  if (!(event.target instanceof Node) || !menu.value?.contains(event.target)) emit('close', false)
}
const onLost = (): void => emit('close', false)

onMounted(() => {
  const box = menu.value?.getBoundingClientRect()
  if (box) {
    place.left = Math.max(0, Math.min(props.x, window.innerWidth - box.width - 4))
    place.top = Math.max(0, Math.min(props.y, window.innerHeight - box.height - 4))
  }
  buttons()[0]?.focus()
  window.addEventListener('pointerdown', onOutside, true)
  window.addEventListener('wheel', onOutside, true)
  window.addEventListener('blur', onLost)
  window.addEventListener('resize', onLost)
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onOutside, true)
  window.removeEventListener('wheel', onOutside, true)
  window.removeEventListener('blur', onLost)
  window.removeEventListener('resize', onLost)
})

/** The pointer moves the focus along, so that one entry is highlighted and not two. */
function follow(event: PointerEvent): void {
  const target = event.currentTarget
  if (target instanceof HTMLButtonElement && !target.disabled) target.focus()
}

function onKeydown(event: KeyboardEvent): void {
  const all = buttons()
  const current = all.find((button) => button === document.activeElement) ?? null
  // Without a focused item, the way up starts at the last one.
  const targets: Partial<Record<string, HTMLElement | null>> = {
    ArrowDown: stepAround(all, current, 1),
    ArrowUp: stepAround(all, current, -1),
    Home: all[0],
    End: all.at(-1),
  }
  if (Object.hasOwn(targets, event.key)) {
    event.preventDefault()
    targets[event.key]?.focus()
  } else if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault()
    emit('close', true)
  }
}
</script>

<template>
  <div
    ref="menu"
    class="menu"
    role="menu"
    :aria-label="label"
    :style="{ left: `${place.left}px`, top: `${place.top}px` }"
    @keydown.stop="onKeydown"
    @contextmenu.prevent.stop
  >
    <template v-for="item in items" :key="item.action">
      <div v-if="item.separatorBefore" class="separator" role="separator" />
      <button
        type="button"
        role="menuitem"
        tabindex="-1"
        :disabled="item.disabled"
        :title="item.title"
        :aria-label="item.hint ? item.label : undefined"
        :aria-description="item.hint"
        @pointerenter="follow"
        @click="emit('choose', item.action)"
      >
        <span class="text">
          <span>{{ item.label }}</span>
          <span v-if="item.hint" class="hint" aria-hidden="true">{{ item.hint }}</span>
        </span>
        <span v-if="item.key" class="key" aria-hidden="true">{{ item.key }}</span>
      </button>
    </template>
  </div>
</template>

<style scoped>
.menu {
  position: fixed;
  z-index: var(--z-menu);
  display: flex;
  flex-direction: column;
  min-width: 220px;
  max-width: calc(100vw - 8px);
  max-height: calc(100vh - 8px);
  padding: var(--space-1);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: 8px;
  box-shadow: var(--shadow-menu);
  line-height: 1.4;
  overflow-y: auto;
  user-select: none;
  -webkit-app-region: no-drag;
}

button {
  display: flex;
  justify-content: space-between;
  gap: var(--space-6);
  flex: none;
  padding: 5px 10px;
  background: none;
  border: 0;
  border-radius: var(--radius);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

/* The entry under the pointer takes the focus (see `follow`), so the focus is the one highlight.
   The bar at the left is the second mark besides the colour. */
button:focus {
  background: var(--color-selection);
  box-shadow: var(--mark-chosen-bar);
  outline: none;
}

/* The system takes the background and the shadow: the focus is an outline (IDE-164). */
@media (forced-colors: active) {
  button:focus {
    outline: 2px solid Highlight;
    outline-offset: -2px;
  }
}

button:disabled {
  color: var(--color-text-muted);
  cursor: default;
}

.key {
  color: var(--color-text-muted);
}

.text {
  display: flex;
  flex-direction: column;
}

.hint {
  max-width: 260px;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  white-space: normal;
}

.separator {
  height: 1px;
  margin: var(--space-1) var(--space-05);
  background: var(--color-line);
}
</style>
