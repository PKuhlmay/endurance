// Renders the SVG of the icon: into an .icns file with the tools that come with macOS, and into a
// PNG with resvg, which every other system uses.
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

/** The icon as a square PNG, `pixels` wide. Linux wants one of at least 512. */
export function createPng(svg: string, png: string, pixels: number): void {
  const image = new Resvg(readFileSync(svg), { fitTo: { mode: 'width', value: pixels } })
  writeFileSync(png, image.render().asPng())
}
