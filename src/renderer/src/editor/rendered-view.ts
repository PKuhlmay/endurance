import { isSvg } from '../../../shared/images'
import { t } from '../i18n'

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
  if (isSvg(path)) return { kind: 'image', label: t('editor.view.image') }
  if (markdownFile.test(path)) return { kind: 'markdown', label: t('editor.view.preview') }
  return null
}
