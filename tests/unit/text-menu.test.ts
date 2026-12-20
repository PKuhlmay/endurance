// The menu of text fields and of the editor (IDE-196): main process side.
import type { BrowserWindow, MenuItemConstructorOptions } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setMainLocale } from '../../src/main/i18n'
import type { IpcRegistrar } from '../../src/main/ipc/handle'
import {
  attachTextMenu,
  flagsOfRequest,
  registerTextMenu,
  textMenuTemplate,
  wantsTextMenu,
} from '../../src/main/window/text-menu'
import { isTextMenuRequest, menuChannels } from '../../src/shared/menu'

const electron = vi.hoisted(() => ({
  popup: vi.fn(),
  build: vi.fn(),
  // Electron's clipboard answers with a promise in the main process.
  text: vi.fn(async (): Promise<string> => 'copied'),
}))
vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (template: unknown) => {
      electron.build(template)
      return { popup: electron.popup }
    },
  },
  clipboard: { readText: electron.text },
}))

afterEach(() => {
  vi.clearAllMocks()
  setMainLocale('de')
})

const all = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true }
const none = { canCut: false, canCopy: false, canPaste: false, canSelectAll: false }
const labels = (template: MenuItemConstructorOptions[]): (string | undefined)[] =>
  template.map((item) => item.label)

describe('the menu of a text field', () => {
  it('has the four roles of the system, worded in the language of the app', () => {
    const template = textMenuTemplate(all, true)

    expect(template.map((item) => item.role ?? item.type)).toEqual([
      'cut',
      'copy',
      'paste',
      'separator',
      'selectAll',
    ])
    expect(labels(template)).toEqual(['Ausschneiden', 'Kopieren', 'Einfügen', undefined, 'Alles auswählen'])
    setMainLocale('en')
    expect(labels(textMenuTemplate(all, true))).toEqual(['Cut', 'Copy', 'Paste', undefined, 'Select All'])
  })

  it('enables each item as the flags of the place say', () => {
    const template = textMenuTemplate({ ...none, canPaste: true, canSelectAll: true }, true)

    expect(template.filter((item) => item.type !== 'separator').map((item) => [item.role, item.enabled])).toEqual([
      ['cut', false],
      ['copy', false],
      ['paste', true],
      ['selectAll', true],
    ])
  })

  it('offers only to copy text that cannot be changed', () => {
    expect(textMenuTemplate(all, false).map((item) => item.role)).toEqual(['copy'])
  })

  it('is for fields that can be changed and for selected text, and for nothing else', () => {
    expect(wantsTextMenu({ isEditable: true, selectionText: '' })).toBe(true)
    expect(wantsTextMenu({ isEditable: false, selectionText: 'text' })).toBe(true)
    expect(wantsTextMenu({ isEditable: false, selectionText: '  \n' })).toBe(false)
    expect(wantsTextMenu({ isEditable: false, selectionText: '' })).toBe(false)
  })
})

describe('the menu at a right click', () => {
  function listen() {
    let listener: (event: unknown, params: unknown) => void = () => {}
    const window = {
      webContents: { on: (_event: string, handler: typeof listener) => (listener = handler) },
    } as unknown as BrowserWindow
    attachTextMenu(window)
    return { window, click: (params: unknown) => listener({}, params) }
  }

  it('opens where the click was, with what Chromium says can be done there', () => {
    const { window, click } = listen()

    click({ isEditable: true, selectionText: 'a', x: 10.4, y: 20, editFlags: { ...all, canCut: false } })

    expect(electron.popup).toHaveBeenCalledWith({ window, x: 10, y: 20 })
    const [template] = electron.build.mock.calls[0] as [MenuItemConstructorOptions[]]
    expect(template.filter((item) => item.role).map((item) => [item.role, item.enabled])).toEqual([
      ['cut', false],
      ['copy', true],
      ['paste', true],
      ['selectAll', true],
    ])
  })

  it('stays away from a click on anything else', () => {
    const { click } = listen()

    click({ isEditable: false, selectionText: '', x: 1, y: 1, editFlags: all })

    expect(electron.popup).not.toHaveBeenCalled()
  })
})

describe('the menu key', () => {
  it('knows which flags a request gives: paste needs a field and text on the clipboard', () => {
    const field = { x: 0, y: 0, editable: true, hasSelection: false }

    expect(flagsOfRequest(field, true)).toEqual({ canCut: false, canCopy: false, canPaste: true, canSelectAll: true })
    expect(flagsOfRequest(field, false).canPaste).toBe(false)
    expect(flagsOfRequest({ ...field, hasSelection: true }, true)).toMatchObject({ canCut: true, canCopy: true })
    expect(flagsOfRequest({ ...field, editable: false, hasSelection: true }, true)).toMatchObject({
      canCut: false,
      canCopy: true,
      canPaste: false,
    })
  })

  function register(window: BrowserWindow | null) {
    const channels = new Map<string, { guards: ((value: unknown) => boolean)[]; listener: (request: unknown) => void }>()
    registerTextMenu(
      {
        on: (channel: string, guards: never, listener: never) => channels.set(channel, { guards, listener }),
      } as unknown as IpcRegistrar,
      () => window,
    )
    return channels.get(menuChannels.textMenu)
  }

  const request = { x: 100, y: 50, editable: true, hasSelection: true }

  const windowWith = (zoom: number, destroyed = false): BrowserWindow =>
    ({ isDestroyed: () => destroyed, webContents: { getZoomFactor: () => zoom } }) as unknown as BrowserWindow

  it('opens the menu at the place the page names, in the pixels of the window', async () => {
    const window = windowWith(1.5)

    register(window)?.listener(request)

    await vi.waitFor(() => expect(electron.popup).toHaveBeenCalledWith({ window, x: 150, y: 75 }))
  })

  it('does not paste with nothing on the clipboard, and does nothing without a window', async () => {
    electron.text.mockResolvedValue('')

    register(windowWith(1))?.listener(request)
    await vi.waitFor(() => expect(electron.build).toHaveBeenCalled())
    const [template] = electron.build.mock.calls[0] as [MenuItemConstructorOptions[]]
    expect(template.find((item) => item.role === 'paste')?.enabled).toBe(false)

    electron.popup.mockClear()
    register(null)?.listener(request)
    register(windowWith(1, true))?.listener(request)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(electron.popup).not.toHaveBeenCalled()
  })

  it('takes a place and two flags, and nothing else from the page', () => {
    const guard = register(null)?.guards[0]

    expect(guard?.(request)).toBe(true)
    for (const bad of [
      null,
      'text',
      {},
      { ...request, x: '1' },
      { ...request, y: Number.NaN },
      { ...request, x: Number.POSITIVE_INFINITY },
      { ...request, editable: 1 },
      { ...request, hasSelection: undefined },
    ]) {
      expect(isTextMenuRequest(bad), JSON.stringify(bad)).toBe(false)
    }
  })
})
