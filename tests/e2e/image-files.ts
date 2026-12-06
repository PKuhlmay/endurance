import { crc32, deflateSync } from 'node:zlib'

/** Image files for the specs of the image view and the Markdown preview. */

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

/**
 * A real PNG of one color, `width` × `height` pixels, with a transparent left half if `half`.
 * Small even when large: a flat color compresses to almost nothing.
 */
export function png(
  width: number,
  height: number,
  [red, green, blue]: [number, number, number] = [220, 60, 60],
  half = false,
): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6, 0, 0, 0], 8) // 8 bit, RGBA
  const row = Buffer.alloc(1 + width * 4)
  for (let x = 0; x < width; x++) {
    row.set([red, green, blue, half && x < width / 2 ? 0 : 255], 1 + x * 4)
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** An ICO with one 16 × 16 image, which is a PNG. */
export function ico(): Buffer {
  const image = png(16, 16)
  const directory = Buffer.alloc(22)
  directory.writeUInt16LE(1, 2) // type: icon
  directory.writeUInt16LE(1, 4) // one image
  directory.set([16, 16, 0, 0], 6)
  directory.writeUInt16LE(1, 10) // planes
  directory.writeUInt16LE(32, 12) // bits per pixel
  directory.writeUInt32LE(image.length, 14)
  directory.writeUInt32LE(22, 18)
  return Buffer.concat([directory, image])
}

/** 1 × 1 pixel. */
export const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

/** 1 × 1 pixel. */
export const webp = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64')
