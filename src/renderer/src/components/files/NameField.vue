<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId, useTemplateRef } from 'vue'
import { useSaidText } from '../../a11y/say-text'

/** The field in the tree for the name of a new or renamed entry. */
const props = defineProps<{
  label: string
  /** What the field starts with. */
  initial: string
  /** Preselects the name without its extension. */
  keepsExtension: boolean
  error: string | null
}>()
const emit = defineEmits<{ submit: [name: string]; cancel: [] }>()

const value = ref(props.initial)
const input = useTemplateRef<HTMLInputElement>('input')
const errorId = useId()
// The field points at its error (`aria-describedby`), and the error is said when it comes: the
// span is put in place together with its text, which a role would not reliably read (IDE-172).
useSaidText(() => props.error, 'assertive')

onMounted(() => {
  const field = input.value
  if (field === null) return
  field.focus()
  const dot = props.keepsExtension ? props.initial.lastIndexOf('.') : -1
  field.setSelectionRange(0, dot > 0 ? dot : props.initial.length)
})

let leaving: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(leaving))

/**
 * Going elsewhere takes over what was typed, as Enter would (IDE-192); a name that is empty or
 * the one it started with gives up, and Escape always does. A name that does not fit keeps the
 * field open with its message, as Enter does. Decided a moment later: switching to another app
 * leaves the field focused in the page, and the tree gives the focus back if it only moved the
 * row.
 */
function onBlur(): void {
  // Only the newest blur counts; an earlier one must not act during a later grace period.
  clearTimeout(leaving)
  leaving = setTimeout(() => {
    if (document.activeElement === input.value) return
    const typed = value.value.trim()
    if (typed === '' || typed === props.initial) emit('cancel')
    else emit('submit', value.value)
  })
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    emit('submit', value.value)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
  }
}
</script>

<template>
  <span class="name-field" @click.stop @contextmenu.stop>
    <input
      ref="input"
      v-model="value"
      type="text"
      spellcheck="false"
      autocomplete="off"
      :aria-label="label"
      :aria-invalid="error !== null"
      :aria-describedby="error === null ? undefined : errorId"
      @keydown.stop="onKeydown"
      @blur="onBlur"
    />
    <span v-if="error !== null" :id="errorId" class="error" data-testid="name-error">{{
      error
    }}</span>
  </span>
</template>

<style scoped>
.name-field {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

input {
  width: 100%;
  min-height: 22px;
  margin: var(--space-05) 0;
  padding: 0 var(--space-1);
  background: var(--color-surface);
  border: 1px solid var(--color-accent);
  border-radius: var(--radius-small);
  color: var(--color-text);
  font: inherit;
}

/* Not the default ring: it has the accent color of the system and hides the red border. */
input:focus-visible {
  outline: 1px solid var(--color-accent);
  outline-offset: 0;
}

input[aria-invalid='true'] {
  border-color: var(--color-error);
  outline-color: var(--color-error);
}

/* Below the field, over the rows under it: the rows of the tree have a fixed height. */
.error {
  position: absolute;
  top: 100%;
  right: 0;
  left: 0;
  z-index: var(--z-raised);
  padding: var(--space-05) var(--space-1) var(--space-1);
  background: var(--color-surface);
  color: var(--color-error);
  font-size: var(--font-size-small);
  line-height: 1.35;
  white-space: normal;
}
</style>
