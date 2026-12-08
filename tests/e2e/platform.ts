// What the specs have to say differently on a system without a Mac: the keys that move through a
// text, and the words on screen. The words come from where the app takes them.
import { fileManagerName, shortcutLabel } from '../../src/renderer/src/platform'

export const onMac = process.platform === 'darwin'

export const documentStart = onMac ? 'Meta+ArrowUp' : 'Control+Home'
export const documentEnd = onMac ? 'Meta+ArrowDown' : 'Control+End'
export const wordLeft = onMac ? 'Alt+ArrowLeft' : 'Control+ArrowLeft'
export const wordRight = onMac ? 'Alt+ArrowRight' : 'Control+ArrowRight'

/** A shortcut as written on a Mac, in the words of this system. */
export const shortcut = (text: string): string => shortcutLabel(text, process.platform)

export const showInFileManager = `Im ${fileManagerName(process.platform)} zeigen`

/** A pattern that finds this text as it is. */
export const literally = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
