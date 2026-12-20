import { onBeforeUnmount, onMounted, type Ref } from 'vue'
import { isCloseOf, isOutside } from '../modal'

interface ModalDialogOptions {
  /** Ends the dialog: the browser reported it closed. */
  close: () => void
  /** Asks to end it: Escape, a click outside. Defaults to `close`. */
  cancel?: () => void
  /** Whether the dialog opens when it is mounted, and closes when it is unmounted. Default: yes. */
  mounted?: boolean
}

/**
 * What the modal dialogs of the app have in common: they open as modal when they are mounted,
 * Escape and a click on the backdrop ask to end them, and the close that the browser reports a
 * moment late must not end a dialog that is open again.
 */
export function useModalDialog(dialog: Ref<HTMLDialogElement | null>, options: ModalDialogOptions) {
  const cancel = options.cancel ?? options.close

  if (options.mounted !== false) {
    onMounted(() => dialog.value?.showModal())
    onBeforeUnmount(() => dialog.value?.close())
  }

  /**
   * Whether a press is on the backdrop. A press on the backdrop has the dialog as its target, and
   * so has one on its border, its scroll bar and its resize handle: only the position tells.
   */
  function pressedOutside(event: MouseEvent): boolean {
    const element = dialog.value
    if (!element || event.target !== element) return false
    return isOutside(element.getBoundingClientRect(), event.clientX, event.clientY)
  }

  function onMouseDown(event: MouseEvent): void {
    if (pressedOutside(event)) cancel()
  }

  // Chromium reports a closed dialog a moment later.
  function onClose(event: Event): void {
    if (isCloseOf(event.target, dialog.value)) options.close()
  }

  // Escape: the dialog is not closed by the browser, so that the caller decides.
  function onCancel(event: Event): void {
    event.preventDefault()
    cancel()
  }

  return { pressedOutside, onMouseDown, onClose, onCancel }
}
