import { reactive, shallowRef } from 'vue'

/** How urgent an announcement is: `polite` waits for the screen reader, `assertive` interrupts it. */
export type Urgency = 'polite' | 'assertive'

/**
 * What the two live regions of `LiveRegions.vue` say now. Regions that exist from the start and
 * whose text changes are read out reliably; a region that appears together with its text often
 * is not (IDE-172).
 */
export const liveText = reactive<Record<Urgency, string>>({ polite: '', assertive: '' })

/**
 * Where the regions are mounted: the modal dialog that is open, or `null` for the page. A modal
 * dialog makes the rest of the page inert, and an inert region is not in the accessibility tree,
 * so a region outside of the dialog would never be read while the dialog is open.
 */
export const liveHost = shallowRef<HTMLElement | null>(null)

/**
 * The gap between emptying a region and writing the new text. It is what makes the same text
 * twice in a row count as a change, and it gives a region that has just moved into a dialog the
 * time to be noticed.
 */
export const announceDelay = 120
/** How long a text stays in its region; a screen reader's virtual cursor would find it later. */
export const announceLifetime = 6000

const timers: Record<Urgency, { write?: ReturnType<typeof setTimeout>; clear?: ReturnType<typeof setTimeout> }> = {
  polite: {},
  assertive: {},
}

/** The modal dialog that is open now, the last one if there are several; `null` if there is none. */
export function openModal(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const modals = document.querySelectorAll<HTMLElement>('dialog:modal')
  return modals.item(modals.length - 1)
}

/**
 * Says `text` to a screen reader. The same text twice in a row is read twice. A text that
 * follows another of the same urgency within the delay replaces it.
 */
export function announce(text: string, urgency: Urgency = 'polite'): void {
  const timer = timers[urgency]
  clearTimeout(timer.write)
  clearTimeout(timer.clear)
  liveText[urgency] = ''
  if (text === '') return
  liveHost.value = openModal()
  timer.write = setTimeout(() => {
    liveText[urgency] = text
    timer.clear = setTimeout(() => {
      liveText[urgency] = ''
    }, announceLifetime)
  }, announceDelay)
}
