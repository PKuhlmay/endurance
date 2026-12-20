/** Interface of the "update" domain: the app looks for a new version of itself (IDE-188). */
import type { LocalizedText } from './i18n'

export const updateChannels = {
  /** Main to UI: what the dialog shows now; `null` means no dialog. */
  changed: 'update:changed',
  /** UI to main: what the dialog shows now, for a page that was loaded after the last change. */
  getState: 'update:get-state',
  /** UI to main: "Installieren und neu starten". */
  install: 'update:install',
  /** UI to main: "Später" and "OK": closes the dialog. */
  dismiss: 'update:dismiss',
  /** UI to main: "Diese Version überspringen". */
  skip: 'update:skip',
  /** UI to main: "Download-Seite öffnen". */
  openReleasePage: 'update:open-release-page',
} as const

/** What the offer is doing. `installing` ends with the app quitting. */
export type UpdatePhase = 'ready' | 'downloading' | 'installing'

/** A new version is available. */
export interface UpdateOffer {
  kind: 'offer'
  version: string
  /** The version that runs. */
  current: string
  /** Release notes as plain text; empty if the release has none. */
  notes: string
  /** Why this installation cannot install the update itself (the tooltip), or null if it can. */
  blockReason: LocalizedText | null
  phase: UpdatePhase
  /** The share of the download that is done, 0 to 1; null while the size is not known. */
  progress: number | null
  /** What went wrong when the user tried to install, or null. */
  error: LocalizedText | null
}

/** The result of a check that the user asked for, when there is no new version to offer. */
export interface UpdateNotice {
  kind: 'notice'
  text: LocalizedText
  /** The check failed; otherwise there is nothing new. */
  failed: boolean
}

export type UpdateDialog = UpdateOffer | UpdateNotice

export interface UpdateApi {
  /** The dialog as it is now, or null. */
  getState(): Promise<UpdateDialog | null>
  onChanged(listener: (state: UpdateDialog | null) => void): () => void
  /** Downloads the update, then installs it and restarts the app. */
  install(): void
  /** Closes the dialog. The next automatic check offers the version again. */
  dismiss(): void
  /** Closes the dialog; automatic checks stay quiet about this version and older ones. */
  skip(): void
  /** Opens the page of the releases in the default browser. */
  openReleasePage(): void
}
