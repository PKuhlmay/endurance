/** What happens to the terminals, Claude sessions among them, when window or app go away. */
import type { App, BrowserWindow, MessageBoxOptions } from 'electron'
import type { TerminalHost } from './host'
import type { CloseAnswer } from '../../shared/terminal'
import {
  closeAnswerOf,
  closeQuestion,
  hasOpenWork,
  type OpenWork,
  type UnsavedAtRisk,
} from './questions'

/*
 * Two of the questions below are answered in the same turn: Electron wants `preventDefault` of
 * the window's `close` at once, and the caller of the update restart takes a boolean. So they
 * read the processes with `openWorkNow`; everything else that asks (`close`,
 * `confirmCloseProject`, the reload) waits for `openWork` instead of blocking (IDE-179).
 *
 * Windows reads the processes with PowerShell, about a second. So there the window's `close`
 * does not wait for it either: it holds the close back, asks when the answer is there, and
 * closes the window again after a yes (IDE-154).
 */

/**
 * Asks the user without giving control back, and tells the button they pressed. The question
 * before the window closes can have a third one, "Alle speichern und beenden" (IDE-192).
 */
export type AskNow = (question: MessageBoxOptions) => number

/** Asks the user while the app goes on, and tells the button. */
export type AskLater = (question: MessageBoxOptions) => Promise<number>

/**
 * What the window's close question needs from the page (IDE-192): its unsaved text, which it has
 * reported, and a way to save it. And what git does, which only the main process knows.
 */
export interface ClosingPage {
  unsaved(): readonly UnsavedAtRisk[]
  /** The names of the projects with a git operation under way. */
  gitProjects(): readonly string[]
  /** Asks the page to save everything. True if nothing is left unsaved. */
  saveAll(): Promise<boolean>
  /** The user chose to go on without saving: the page's own objection must not ask again. */
  discardApproved(): void
}

const noPage: ClosingPage = {
  unsaved: () => [],
  gitProjects: () => [],
  saveAll: () => Promise.resolve(true),
  discardApproved: () => {},
}

/** Asks the user without giving control back. True means: go ahead. */
export type ConfirmNow = (question: MessageBoxOptions) => boolean

/** Asks the user while the app goes on. True means: go ahead. */
export type ConfirmLater = (question: MessageBoxOptions) => Promise<boolean>

/** Whether the page may be reloaded, which ends all terminals. The app goes on while it asks. */
export async function mayReload(
  host: Pick<TerminalHost, 'openWork'>,
  confirm: ConfirmLater,
): Promise<boolean> {
  const work = await host.openWork()
  return !hasOpenWork(work) || confirm(closeQuestion({ what: 'reload' }, work))
}

/**
 * Whether the app may restart to install an update (IDE-188): it ends all terminals.
 * `restoresOnStart` says whether the next start reopens the projects, and with them the Claude
 * sessions (IDE-194); it is read when the question is asked.
 */
export function mayRestartForUpdate(
  host: Pick<TerminalHost, 'openWorkNow'>,
  confirm: ConfirmNow,
  restoresOnStart: () => boolean,
): boolean {
  const work = host.openWorkNow()
  return (
    !hasOpenWork(work) ||
    confirm(closeQuestion({ what: 'update', restoresOnStart: restoresOnStart() }, work))
  )
}

/**
 * Closing the window quits the app and ends the terminals, so it asks first while jobs or
 * Claude sessions run, unless the app quits to install an update (`restarting`): the question
 * for that came before. `restoresOnStart` is as for `mayRestartForUpdate`.
 * A page that has been loaded anew cannot reach the terminals of the old one: they end.
 *
 * With `confirmLater` (Windows) a window that has a terminal with a program of its own is not
 * closed at once: the close is held back, the processes are read without blocking, and after a
 * yes the window is closed again, which then passes. A window without such a terminal closes as
 * before, and so does everything on the other systems.
 */
export function guardWindow(
  window: Pick<BrowserWindow, 'on' | 'webContents' | 'close' | 'isDestroyed'>,
  host: Pick<TerminalHost, 'openWorkNow' | 'openWork' | 'hasPlainTerminals' | 'closeAll'>,
  confirm: AskNow,
  restoresOnStart: () => boolean,
  restarting: () => boolean = () => false,
  confirmLater?: AskLater,
  page: ClosingPage = noPage,
): void {
  /** The user has said yes: the next `close` goes through. */
  let approved = false
  let asking = false

  /** The processes, plus what the page holds that is not saved and what git does. */
  const withPage = (work: OpenWork): OpenWork => ({
    ...work,
    unsaved: page.unsaved(),
    git: page.gitProjects(),
  })

  /**
   * What the user chose. False: the window stays. "Alle speichern und beenden" saves first, and
   * the window stays if anything could not be saved (IDE-192).
   */
  async function mayClose(work: OpenWork, answer: CloseAnswer): Promise<boolean> {
    if (answer === 'cancel') return false
    if (answer === 'save' && !(await page.saveAll())) return false
    // Nothing is left to ask: the page must not object once more to what was chosen or saved.
    if (answer === 'close' && (work.unsaved?.length ?? 0) > 0) page.discardApproved()
    return true
  }

  async function askThenClose(): Promise<void> {
    try {
      const work = withPage(await host.openWork())
      const question = closeQuestion({ what: 'quit', restoresOnStart: restoresOnStart() }, work)
      const answer = hasOpenWork(work)
        ? closeAnswerOf((await confirmLater?.(question)) ?? 0)
        : 'close'
      if (!(await mayClose(work, answer))) return
      if (window.isDestroyed()) return
      approved = true
      window.close()
    } catch (error) {
      console.error(error)
    } finally {
      asking = false
    }
  }

  // Before the page is asked whether it may go. Nothing ends here, so it can still say no.
  window.on('close', (event) => {
    if (approved) {
      approved = false
      return
    }
    if (restarting()) return
    if (confirmLater && host.hasPlainTerminals()) {
      event.preventDefault()
      if (!asking) {
        asking = true
        void askThenClose()
      }
      return
    }
    const work = withPage(host.openWorkNow())
    if (!hasOpenWork(work)) return
    const question = closeQuestion({ what: 'quit', restoresOnStart: restoresOnStart() }, work)
    const answer = closeAnswerOf(confirm(question))
    if (answer === 'close') {
      if ((work.unsaved?.length ?? 0) > 0) page.discardApproved()
      return
    }
    event.preventDefault()
    // Saving takes a moment and the page has to do it: the window is closed again afterwards.
    if (answer === 'save' && !asking) {
      asking = true
      void mayClose(work, answer)
        .then((go) => {
          if (go && !window.isDestroyed()) {
            approved = true
            window.close()
          }
        })
        .catch((error: unknown) => console.error(error))
        .finally(() => {
          asking = false
        })
    }
  })
  const pageGone = (): void => void host.closeAll()
  window.webContents.on('did-navigate', pageGone)
  window.webContents.on('render-process-gone', pageGone)
}

/** Holds the app back until the processes of all terminals have ended. */
export function endTerminalsBeforeQuit(
  app: Pick<App, 'on' | 'quit'>,
  host: Pick<TerminalHost, 'isBusy' | 'shutDown'>,
): void {
  let finished = false
  app.on('will-quit', (event) => {
    if (finished || !host.isBusy()) return
    event.preventDefault()
    void host
      .shutDown()
      .catch((error: unknown) => console.error(error))
      .finally(() => {
        finished = true
        app.quit()
      })
  })
}
