import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createIco } from '../../scripts/icon.mts'

let box: string
beforeEach(() => {
  box = mkdtempSync(join(tmpdir(), 'endurance-ico-'))
})
afterEach(() => rmSync(box, { recursive: true, force: true }))

describe('the icon for Windows', () => {
  it('is an .ico whose directory points at one PNG per size', () => {
    const file = join(box, 'icon.ico')

    createIco(resolve('resources/icon.svg'), file)

    const ico = readFileSync(file)
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2)]).toEqual([0, 1])
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, index) => {
      const entry = 6 + 16 * index
      const image = ico.subarray(ico.readUInt32LE(entry + 12)).subarray(0, ico.readUInt32LE(entry + 8))
      expect(image.subarray(1, 4).toString()).toBe('PNG')
      // The width in the PNG header is the one of the directory entry, where 0 stands for 256.
      expect(image.readUInt32BE(16) % 256).toBe(ico.readUInt8(entry))
      return image.readUInt32BE(16)
    })
    expect(sizes).toEqual([16, 24, 32, 48, 64, 128, 256])
  })
})
