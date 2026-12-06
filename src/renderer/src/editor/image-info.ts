import type { Size } from './image-zoom'

/** The texts about an image (IDE-91). */

const number = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 })

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${number.format(bytes / 1024)} KB`
  return `${number.format(bytes / 1024 / 1024)} MB`
}

/** The info line under an image: size in pixels, size of the file, format. */
export function infoLine(size: Size | null, bytes: number, format: string): string {
  const parts = [formatBytes(bytes), format]
  if (size) parts.unshift(`${size.width} × ${size.height} px`)
  return parts.join(' · ')
}

/** What a screen reader says for the image of a tab. */
export const imageName = (file: string, size: Size | null): string =>
  size ? `Bild ${file}, ${size.width} × ${size.height} Pixel` : `Bild ${file}`
