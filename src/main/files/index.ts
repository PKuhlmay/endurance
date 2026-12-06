import { app, clipboard, shell } from 'electron'
import type { RegisterDomain } from '../domain'
import { isHiddenTestRun } from '../window/test-run'
import { confirmTrash } from './dialog'
import { emitPathChange } from './path-events'
import { registerFileHandlers } from './service'
import { clipboardWriter, externalOpener } from './system'

/** The file tree: listing, watching, creating, renaming, deleting. */
export const registerFilesIpc: RegisterDomain = (context) => {
  const stopWatching = registerFileHandlers(
    context,
    {
      confirmTrash: (entry) => confirmTrash(context.window(), entry),
      trashItem: (path) => shell.trashItem(path),
      // A test run must not bring the Finder to the front.
      showInFinder: (path) => {
        if (!isHiddenTestRun(app, process.env)) shell.showItemInFolder(path)
      },
      copyText: clipboardWriter(isHiddenTestRun(app, process.env), (text) =>
        clipboard.writeText(text),
      ),
      openExternal: externalOpener(isHiddenTestRun(app, process.env), (url) =>
        shell.openExternal(url),
      ),
    },
    undefined,
    emitPathChange,
  )
  // Closing a project stops its watcher; quitting does not close projects.
  app.on('will-quit', stopWatching)
}
