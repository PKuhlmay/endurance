import { isSvg } from '../../../shared/images'

/**
 * Files whose text can also be shown rendered. The header of the editor then offers a switch
 * between "Text" and this view (`ViewSwitch.vue`); the choice is `FileBuffer.rendered`.
 */
export interface RenderedView {
  kind: 'image' | 'markdown'
  /** The second half of the switch. */
  label: string
}

const markdownFile = /\.(?:md|markdown)$/i

export function renderedViewOf(path: string): RenderedView | null {
  if (isSvg(path)) return { kind: 'image', label: 'Bild' }
  if (markdownFile.test(path)) return { kind: 'markdown', label: 'Vorschau' }
  return null
}
