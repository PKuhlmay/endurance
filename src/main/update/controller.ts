// The flow of the updater (IDE-188): the check at the start and from the menu, the dialog with
// its three answers, "Installieren und neu starten". What electron-updater, the clock, the
// settings file and the question before a restart do comes in through `UpdaterDeps`, so the flow
// is a unit test (tests/unit/update-controller.test.ts) and updater.ts supplies the real calls.
// The rules themselves are in rules.ts. Modelled on the updater of the Siderea apps.
import { message, type LocalizedText } from '../../shared/i18n'
import type { UpdateDialog, UpdateOffer } from '../../shared/update'
import {
  checkFailureText,
  checkOutcome,
  installFailureText,
  notInstalledText,
  shouldCheckAtStart,
  upToDateText,
  type CheckMode,
} from './rules'
import type { UpdateSettings } from './settings'

/** The new version as the feed describes it, with the two steps that fetch and install it. */
export interface AvailableUpdate {
  version: string
  /** The release notes as plain text; empty when the release has none. */
  notes: string
  /** Downloads the update. `onProgress` gets the share done (0 to 1), or null while the size is not known. */
  download(onProgress: (fraction: number | null) => void): Promise<void>
  /** Installs it and restarts the app. The app ends, so this only returns by rejecting. */
  install(): Promise<void>
}

export interface UpdaterDeps {
  /** False in an app that is not installed (dev, tests): the feed is never contacted. */
  enabled: boolean
  currentVersion: string
  /** Why this installation cannot replace itself, or null (`installBlock`). */
  blockReason: LocalizedText | null
  /** Asks the feed; null if this version is the newest. Rejects if the feed cannot be reached. */
  check(): Promise<AvailableUpdate | null>
  /** Asks the user if the restart ends something that runs. True means: go ahead. */
  confirmRestart(): boolean
  now(): number
  settings: UpdateSettings
  saveSettings(settings: UpdateSettings): void
  /** Tells the UI what the dialog shows now. */
  publish(state: UpdateDialog | null): void
}

export interface Updater {
  /** What the dialog shows now, or null. */
  state(): UpdateDialog | null
  /** Whether the app looks for updates at the start. */
  auto(): boolean
  /** The check at the start of the app: only if it is switched on and a day has passed. */
  startCheck(): Promise<void>
  /** "Nach Updates suchen…": asks at once and says the result. */
  checkNow(): Promise<void>
  install(): Promise<void>
  /** "Später" and "OK". */
  dismiss(): void
  /** "Diese Version überspringen". */
  skip(): void
  setAuto(on: boolean): void
  /** The restart did not happen although the update was started, because the page kept its window. */
  restartAborted(): void
}

export function createUpdater(deps: UpdaterDeps): Updater {
  const settings: UpdateSettings = { ...deps.settings }
  let dialog: UpdateDialog | null = null
  let pending: AvailableUpdate | null = null
  let downloaded = false
  let checking = false
  let lastPercent = -1

  const save = (): void => deps.saveSettings({ ...settings })

  function show(next: UpdateDialog | null): void {
    dialog = next
    deps.publish(next)
  }

  /** Changes the offer that is shown. */
  function change(changes: Partial<UpdateOffer>): void {
    if (dialog?.kind === 'offer') show({ ...dialog, ...changes })
  }

  /** The offer is busy: nothing may replace or close it. */
  const working = (): boolean => dialog?.kind === 'offer' && dialog.phase !== 'ready'

  async function check(mode: CheckMode): Promise<void> {
    if (checking || working()) return
    if (!deps.enabled) {
      if (mode === 'manual') show({ kind: 'notice', text: notInstalledText, failed: false })
      return
    }
    checking = true
    // The attempt counts as the day's check, so that a computer without a connection does not
    // ask at every start.
    settings.lastCheck = deps.now()
    save()
    try {
      const found = await deps.check()
      const outcome = checkOutcome(mode, found?.version ?? null, settings.skipped)
      if (outcome === 'upToDate') show({ kind: 'notice', text: upToDateText, failed: false })
      if (outcome === 'show' && found !== null) {
        pending = found
        downloaded = false
        show({
          kind: 'offer',
          version: found.version,
          current: deps.currentVersion,
          notes: found.notes,
          blockReason: deps.blockReason,
          phase: 'ready',
          progress: null,
          error: null,
        })
      }
    } catch (error) {
      // An automatic check that fails is not worth a word; a manual one says so.
      if (mode === 'manual') show({ kind: 'notice', text: checkFailureText(error), failed: true })
    } finally {
      checking = false
    }
  }

  async function install(): Promise<void> {
    if (pending === null || dialog?.kind !== 'offer' || dialog.phase !== 'ready') return
    if (dialog.blockReason !== null) return
    const update = pending
    try {
      if (!downloaded) {
        lastPercent = -1
        change({ phase: 'downloading', progress: null, error: null })
        await update.download((fraction) => {
          const percent = fraction === null ? -1 : Math.round(fraction * 100)
          if (percent === lastPercent) return
          lastPercent = percent
          change({ progress: fraction })
        })
        downloaded = true
      }
      // Only now, with the update on the disk: the question is about the restart. If the user
      // wants to finish something first, the update stays and the dialog offers it again.
      if (!deps.confirmRestart()) {
        change({ phase: 'ready', error: null })
        return
      }
      change({ phase: 'installing', progress: 1, error: null })
      await update.install()
    } catch (error) {
      change({ phase: 'ready', error: installFailureText(error) })
    }
  }

  return {
    state: () => dialog,
    auto: () => settings.auto,
    startCheck: async () => {
      if (shouldCheckAtStart(settings.auto, settings.lastCheck, deps.now())) await check('automatic')
    },
    checkNow: () => check('manual'),
    install,
    dismiss: () => {
      if (dialog === null || working()) return
      pending = null
      show(null)
    },
    skip: () => {
      if (dialog?.kind !== 'offer' || working()) return
      settings.skipped = dialog.version
      save()
      pending = null
      show(null)
    },
    setAuto: (on) => {
      settings.auto = on
      save()
    },
    restartAborted: () => {
      if (dialog?.kind !== 'offer' || dialog.phase !== 'installing') return
      change({
        phase: 'ready',
        blockReason: message('update.downloadedRestart'),
        error: message('update.restartCancelled'),
      })
    },
  }
}
