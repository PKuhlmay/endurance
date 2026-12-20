// The rules of the updater (IDE-188): when the app looks for a new version, which versions it
// reports, when it can install one. Nothing of Electron in here, so that each rule is a unit test;
// updater.ts connects them to electron-updater, controller.ts to the dialog.
import { message, type LocalizedText } from '../../shared/i18n'

/** The automatic check runs at most once in this time. */
export const checkIntervalMs = 24 * 60 * 60 * 1000

/** The GitHub repository whose releases are the feed (updater.ts), and the page for a manual download. */
export const releaseFeed = { owner: 'PKuhlmay', repo: 'endurance' } as const
export const releasesUrl = `https://github.com/${releaseFeed.owner}/${releaseFeed.repo}/releases`

export interface Version {
  major: number
  minor: number
  patch: number
  /** The dot-separated identifiers after the hyphen: `rc`, `1` for 1.0.0-rc.1. Empty for a release. */
  prerelease: string[]
}

const semver =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/

/** A semantic version with an optional leading "v"; build metadata is dropped. Null for anything else. */
export function parseVersion(text: string): Version | null {
  const match = semver.exec(text.trim())
  if (match === null) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  }
}

const isNumeric = (identifier: string): boolean => /^\d+$/.test(identifier)

/** Pre-release identifiers by the precedence of semver: numbers by value and before words, words by text. */
function comparePrerelease(a: string[], b: string[]): number {
  // A release is newer than any pre-release of the same numbers.
  if (a.length === 0 || b.length === 0) return a.length === b.length ? 0 : a.length === 0 ? 1 : -1
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const left = a[index] ?? ''
    const right = b[index] ?? ''
    if (left === right) continue
    if (isNumeric(left) && isNumeric(right)) return Number(left) - Number(right)
    if (isNumeric(left) !== isNumeric(right)) return isNumeric(left) ? -1 : 1
    return left < right ? -1 : 1
  }
  return a.length - b.length
}

const compareParsed = (a: Version, b: Version): number =>
  a.major - b.major ||
  a.minor - b.minor ||
  a.patch - b.patch ||
  comparePrerelease(a.prerelease, b.prerelease)

/** Negative if `a` is the older version, positive if it is the newer one, 0 if equal. Throws for a text that is no version. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (left === null || right === null) throw new Error(`Not a version: ${left === null ? a : b}`)
  return compareParsed(left, right)
}

/** Whether a day has passed since the last check (`null`: never). A time in the future counts as due: the clock was moved back. */
export const isCheckDue = (lastCheck: number | null, now: number): boolean =>
  lastCheck === null || lastCheck > now || now - lastCheck >= checkIntervalMs

/** Whether the check at the start of the app runs: it is switched on, and none ran today. */
export const shouldCheckAtStart = (enabled: boolean, lastCheck: number | null, now: number): boolean =>
  enabled && isCheckDue(lastCheck, now)

export type CheckMode = 'automatic' | 'manual'

/** What a finished check does: open the dialog, say that nothing is new, or do nothing. */
export type CheckOutcome = 'show' | 'upToDate' | 'silent'

/**
 * `available` is the version the feed offers (null: none newer than this one), `skipped` the
 * version of "Diese Version überspringen". A manual check always shows what it found; an
 * automatic one stays silent about the skipped version and anything older.
 */
export function checkOutcome(
  mode: CheckMode,
  available: string | null,
  skipped: string | null,
): CheckOutcome {
  if (available === null) return mode === 'manual' ? 'upToDate' : 'silent'
  if (mode === 'manual') return 'show'
  const found = parseVersion(available)
  const skip = skipped === null ? null : parseVersion(skipped)
  return found !== null && skip !== null && compareParsed(found, skip) <= 0 ? 'silent' : 'show'
}

/**
 * Whether an installed app replaces itself (IDE-201). Only a Mac does: Squirrel.Mac installs an
 * update only if it is signed with the identity of the running app, so a swapped file stops
 * there. The Windows installer and the AppImage are not signed, and electron-updater checks
 * nothing on them but a checksum that comes from the same release: whoever can publish a release
 * would reach every installed app. They are told that there is a new version and sent to the
 * download page. Signing the installer is what would make this `true` for Windows.
 */
export const updatesCanReplaceThemselves = (platform: string): boolean => platform === 'darwin'

/** Why "Installieren und neu starten" is not possible here (its tooltip), or null if it is. */
export const installBlock = (platform: string): LocalizedText | null =>
  updatesCanReplaceThemselves(platform) ? null : message('update.installBlocked')

/** The message of an error comes from the system or the feed, so it is a value of our sentence. */
const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export const checkFailureText = (error: unknown): LocalizedText =>
  message('update.checkFailed', { reason: errorMessage(error) })

export const installFailureText = (error: unknown): LocalizedText =>
  message('update.installFailed', { reason: errorMessage(error) })

export const upToDateText: LocalizedText = message('update.upToDate')

/** What the menu item says in a build that is not installed: there is no feed to compare it with. */
export const notInstalledText: LocalizedText = message('update.notInstalled')

const entities: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

const decodeEntities = (text: string): string =>
  text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, decimal, hex, name) => {
    if (typeof name === 'string') return entities[name.toLowerCase()] ?? whole
    const code = typeof decimal === 'string' ? Number(decimal) : parseInt(String(hex), 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })

/** What the feed says about the notes: GitHub's HTML, or a list with one text per version. */
export type ReleaseNotes =
  | string
  | readonly { readonly version: string; readonly note: string | null }[]
  | null
  | undefined

/**
 * The release notes as plain text. GitHub hands them over as the HTML of the release page; the
 * dialog shows text only, so the tags go before the entities are decoded, and a `&lt;script&gt;`
 * in a note ends up as those characters on screen and never as markup.
 */
export function releaseNotesText(notes: ReleaseNotes): string {
  const html =
    typeof notes === 'string'
      ? notes
      : (notes ?? []).map((entry) => entry.note ?? '').filter((note) => note.trim() !== '').join('\n\n')
  const text = html
    // The line breaks that GitHub puts between block tags are not part of the text.
    .replace(/(<\/?(?:p|h[1-6]|ul|ol|li|div|pre|blockquote)\b[^>]*>)\s+(?=<)/gi, '$1')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*li\b[^>]*>/gi, '- ')
    .replace(/<\s*\/\s*li\s*>/gi, '\n')
    .replace(/<\s*\/\s*(?:p|h[1-6]|ul|ol|div|pre|blockquote)\s*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
  return decodeEntities(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
