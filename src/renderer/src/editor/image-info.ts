import { locale, t } from '../i18n'
import type { Size } from './image-zoom'

/** The texts about an image (IDE-91). */

export function formatBytes(bytes: number): string {
  const number = new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 })
  // Whole pixel and byte counts are written without a group separator ("1024 B").
  if (bytes < 1024) return t('editor.image.bytes', { size: String(bytes) })
  if (bytes < 1024 * 1024) return t('editor.image.kilobytes', { size: number.format(bytes / 1024) })
  return t('editor.image.megabytes', { size: number.format(bytes / 1024 / 1024) })
}

/** The info line under an image: size in pixels, size of the file, format. */
export function infoLine(size: Size | null, bytes: number, format: string): string {
  const parts = [formatBytes(bytes), format]
  if (size) {
    parts.unshift(t('editor.image.pixels', { width: String(size.width), height: String(size.height) }))
  }
  return parts.join(' · ')
}

/** What a screen reader says for the image of a tab. */
export const imageName = (file: string, size: Size | null): string =>
  size
    ? t('editor.image.nameSized', { file, width: String(size.width), height: String(size.height) })
    : t('editor.image.name', { file })
