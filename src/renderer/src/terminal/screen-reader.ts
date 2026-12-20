import { ref, type Ref } from 'vue'
import type { AppApi } from '../../../shared/app'

/**
 * Whether the terminals run in screen reader mode (IDE-166): the system reports a screen reader,
 * or the user chose it in the menu. The main process decides; this follows it. xterm.js then
 * keeps a text copy of the screen for screen readers, which its canvas cannot give them.
 */
const mode = ref(false)
let following = false

/** The current mode. The first call starts following the main process. */
export function screenReaderMode(
  bridge: Pick<AppApi, 'screenReader' | 'onScreenReaderChanged'> = window.endurance.app,
): Readonly<Ref<boolean>> {
  if (!following) {
    following = true
    // Subscribed first, so that a change during the request is not lost.
    bridge.onScreenReaderChanged((on) => (mode.value = on))
    bridge
      .screenReader()
      .then((on) => (mode.value = on))
      .catch((error: unknown) => console.error(error))
  }
  return mode
}
