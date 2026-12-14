// Renders the SVG of the icon: into an .icns file with the tools that come with macOS, and with
// resvg into a PNG (Linux) or an .ico (Windows).
import { Resvg } from '@resvg/resvg-js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The sizes iconutil expects, in points; each also in double resolution. */
const sizes = [16, 32, 128, 256, 512]

/** `workFolder` is used for the single images and removed again. */
export function createIcns(svg: string, icns: string, workFolder: string): void {
  const iconset = join(workFolder, 'icon.iconset')
  rmSync(iconset, { recursive: true, force: true })
  mkdirSync(iconset, { recursive: true })
  for (const size of sizes) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale)
      const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`
      execFileSync(
        '/usr/bin/sips',
        ['-s', 'format', 'png', '-z', pixels, pixels, svg, '--out', join(iconset, name)],
        { stdio: 'ignore' },
      )
    }
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', icns])
  rmSync(iconset, { recursive: true })
}

/** The sizes Windows picks from, in pixels; 256 is the largest an .ico holds. */
const icoSizes = [16, 24, 32, 48, 64, 128, 256]

/**
 * The icon as an .ico file, which Windows wants: a header, one directory entry of 16 bytes per
 * size, then the images, each of them a PNG as it is.
 */
export function createIco(svg: string, ico: string): void {
  const images = icoSizes.map((size) => ({ size, png: renderPng(svg, size) }))
  const directory = Buffer.alloc(6 + 16 * images.length)
  directory.writeUInt16LE(1, 2) // an icon, not a cursor
  directory.writeUInt16LE(images.length, 4)
  let offset = directory.length
  images.forEach(({ size, png }, index) => {
    const entry = 6 + 16 * index
    directory.writeUInt8(size % 256, entry) // 0 stands for 256
    directory.writeUInt8(size % 256, entry + 1)
    directory.writeUInt16LE(1, entry + 4) // colour planes
    directory.writeUInt16LE(32, entry + 6) // bits per pixel
    directory.writeUInt32LE(png.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  writeFileSync(ico, Buffer.concat([directory, ...images.map((image) => image.png)]))
}

function renderPng(svg: string, pixels: number): Buffer {
  return new Resvg(readFileSync(svg), {
    fitTo: { mode: 'width', value: pixels },
    // The icon has no text. Looking through the system's fonts takes seconds per image.
    font: { loadSystemFonts: false },
  })
    .render()
    .asPng()
}

/** The icon as a square PNG, `pixels` wide. Linux wants one of at least 512. */
export function createPng(svg: string, png: string, pixels: number): void {
  writeFileSync(png, renderPng(svg, pixels))
}
