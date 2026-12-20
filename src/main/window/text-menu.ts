import {
  clipboard,
  Menu,
  type BrowserWindow,
  type ContextMenuParams,
  type MenuItemConstructorOptions,
} from 'electron'
import { isTextMenuRequest, menuChannels, type TextMenuRequest } from '../../shared/menu'
import { t } from '../i18n'
import type { IpcRegistrar } from '../ipc/handle'

/**
 * The menu of a text field and of selected text (IDE-196): Ausschneiden, Kopieren, Einfügen, Alles
 * auswählen, the roles of the system with the words of the app. Electron shows no menu by itself.
 * Where the page has its own menu it calls `preventDefault` on `contextmenu`, and this event does
 * not come; the terminals do so as well, because a menu that cuts from a shell makes no sense.
 */

/** What the menu may do, as Chromium reports it for the place of the click (`editFlags`). */
export type TextMenuFlags = Pick<
  ContextMenuParams['editFlags'],
  'canCut' | 'canCopy' | 'canPaste' | 'canSelectAll'
>

/** Whether the click is for this menu: a field that can be changed, or text that is selected. */
export const wantsTextMenu = (
  params: Pick<ContextMenuParams, 'isEditable' | 'selectionText'>,
): boolean => params.isEditable || params.selectionText.trim() !== ''

/** The items, each enabled as the flags say. Selected text that cannot be changed only offers to copy it. */
export function textMenuTemplate(flags: TextMenuFlags, editable: boolean): MenuItemConstructorOptions[] {
  const copy: MenuItemConstructorOptions = {
    role: 'copy',
    label: t('menu.edit.copy'),
    enabled: flags.canCopy,
  }
  if (!editable) return [copy]
  return [
    { role: 'cut', label: t('menu.edit.cut'), enabled: flags.canCut },
    copy,
    { role: 'paste', label: t('menu.edit.paste'), enabled: flags.canPaste },
    { type: 'separator' },
    { role: 'selectAll', label: t('menu.edit.selectAll'), enabled: flags.canSelectAll },
  ]
}

/** What a key press asks for: the page knows the selection, the clipboard is the main process's. */
export function flagsOfRequest(request: TextMenuRequest, clipboardHasText: boolean): TextMenuFlags {
  return {
    canCut: request.editable && request.hasSelection,
    canCopy: request.hasSelection,
    canPaste: request.editable && clipboardHasText,
    canSelectAll: true,
  }
}

function popUp(window: BrowserWindow, template: MenuItemConstructorOptions[], x: number, y: number): void {
  Menu.buildFromTemplate(template).popup({ window, x: Math.round(x), y: Math.round(y) })
}

/** Shows the menu where the user clicks in a text field or on selected text. */
export function attachTextMenu(window: BrowserWindow): void {
  window.webContents.on('context-menu', (_event, params) => {
    if (!wantsTextMenu(params)) return
    popUp(window, textMenuTemplate(params.editFlags, params.isEditable), params.x, params.y)
  })
}

/** The menu key and ⇧F10, which the page turns into a request: there is no click to place the menu by. */
export function registerTextMenu(ipc: IpcRegistrar, window: () => BrowserWindow | null): void {
  async function show(request: TextMenuRequest): Promise<void> {
    // The clipboard answers asynchronously; the window may be gone by then.
    const hasText = request.editable && (await clipboard.readText()) !== ''
    const target = window()
    if (!target || target.isDestroyed()) return
    // The page counts in CSS pixels, the window in device-independent ones.
    const zoom = target.webContents.getZoomFactor()
    popUp(target, textMenuTemplate(flagsOfRequest(request, hasText), request.editable), request.x * zoom, request.y * zoom)
  }
  ipc.on(menuChannels.textMenu, [isTextMenuRequest], (request) => {
    show(request).catch((error: unknown) => console.error(error))
  })
}
