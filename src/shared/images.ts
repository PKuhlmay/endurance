/** The image formats the editor shows (IDE-91), by file extension. */
import { baseName } from './paths'

export interface ImageType {
  mime: string
  /** What the info line under an image calls the format. */
  label: string
}

const types: Record<string, ImageType> = {
  png: { mime: 'image/png', label: 'PNG' },
  jpg: { mime: 'image/jpeg', label: 'JPEG' },
  jpeg: { mime: 'image/jpeg', label: 'JPEG' },
  gif: { mime: 'image/gif', label: 'GIF' },
  webp: { mime: 'image/webp', label: 'WebP' },
  avif: { mime: 'image/avif', label: 'AVIF' },
  bmp: { mime: 'image/bmp', label: 'BMP' },
  ico: { mime: 'image/x-icon', label: 'ICO' },
  svg: { mime: 'image/svg+xml', label: 'SVG' },
}

/** Images larger than this are not loaded. */
export const maxImageBytes = 20 * 1024 * 1024

function extensionOf(path: string): string {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** The type of an image by the name of the file; null for anything else. */
export const imageTypeOf = (path: string): ImageType | null => types[extensionOf(path)] ?? null

/**
 * Whether the file opens as a picture, and not as text: every image format except SVG, which is
 * text and opens as such. An SVG shows as a picture through the switch in the header.
 */
export const isPicture = (path: string): boolean =>
  imageTypeOf(path) !== null && extensionOf(path) !== 'svg'

export const isSvg = (path: string): boolean => extensionOf(path) === 'svg'
