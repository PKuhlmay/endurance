import { nextTick, ref, type Ref } from 'vue'

/** What `useInlineRename` needs of the strip it renames in. */
interface RenameStrip {
  strip: Ref<HTMLElement | null>
  focusTab: (index: number) => void
}

/**
 * Renaming a tab in place: the tab gives way to a field with the old name selected. Enter keeps
 * the new name, Escape drops it, and leaving the field keeps it. `commit` gets the name that is
 * kept.
 */
export function useInlineRename(tabs: RenameStrip, commit: (id: string, name: string) => void) {
  const renaming = ref<string | null>(null)
  const draft = ref('')

  async function begin(id: string, title: string): Promise<void> {
    renaming.value = id
    draft.value = title
    await nextTick()
    const field = tabs.strip.value?.querySelector('input')
    field?.focus()
    field?.select()
  }

  /** Takes the new name, or drops it. Whatever comes after the first call for a field is ignored. */
  function end(id: string, keep: boolean): boolean {
    // Removing the field takes its focus away, which would arrive here a second time.
    if (renaming.value !== id) return false
    renaming.value = null
    if (keep) commit(id, draft.value)
    return true
  }

  async function onFieldKeydown(event: KeyboardEvent, id: string, index: number): Promise<void> {
    if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
    event.preventDefault()
    if (!end(id, event.key === 'Enter')) return
    await nextTick()
    tabs.focusTab(index)
  }

  return { renaming, draft, begin, end, onFieldKeydown }
}
