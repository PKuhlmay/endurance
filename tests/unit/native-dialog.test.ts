import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  showMessageBox: vi.fn<(window: unknown, options: unknown) => Promise<{ response: number }>>(
    async () => ({ response: 1 }),
  ),
}))
vi.mock('electron', () => ({ dialog: { showMessageBox: electron.showMessageBox } }))

import { confirmTrash } from '../../src/main/files/dialog'

const window = {} as never

beforeEach(() => electron.showMessageBox.mockClear())

describe('the question before something goes to the Trash (IDE-176)', () => {
  it('has the safe answer as its default, so that Enter does not delete', async () => {
    await confirmTrash(window, { name: 'a.ts', kind: 'file', unsaved: [] })

    const options = electron.showMessageBox.mock.calls[0]?.[1] as {
      buttons: string[]
      defaultId: number
      cancelId: number
    }
    expect(options.buttons[options.defaultId]).toBe('Abbrechen')
    expect(options.cancelId).toBe(options.defaultId)
  })

  it('still trashes when the user chooses "In den Papierkorb"', async () => {
    electron.showMessageBox.mockResolvedValueOnce({ response: 0 })

    await expect(confirmTrash(window, { name: 'a.ts', kind: 'file', unsaved: [] })).resolves.toBe(true)
  })

  it('has a title, which Windows and Linux show and a screen reader reads first', async () => {
    await confirmTrash(window, { name: 'a.ts', kind: 'file', unsaved: [] })

    expect(electron.showMessageBox.mock.calls[0]?.[1]).toMatchObject({ title: 'Endurance' })
  })
})

describe('every native question', () => {
  /** The files of the main process, without the one place that may call Electron's dialog. */
  const sources = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name)
      return entry.isDirectory() ? sources(path) : path.endsWith('.ts') ? [path] : []
    })

  it('goes through native-dialog.ts, which gives it its title', () => {
    const direct = sources(join(__dirname, '../../src/main'))
      .filter((path) => !path.endsWith('native-dialog.ts'))
      .filter((path) => /dialog\.showMessageBox(Sync)?\(/.test(readFileSync(path, 'utf8')))

    expect(direct).toEqual([])
  })
})
