import { readFileSync } from 'node:fs'
import { writeFileAtomically } from '../atomic-write'

/**
 * Light or dark. `system` follows macOS; the other two are what the menu "Darstellung" sets.
 * The page does not get the choice: Electron's `nativeTheme.themeSource` makes
 * `prefers-color-scheme` say it, and styles/tokens.css and the terminal follow that.
 */
export type Appearance = 'system' | 'light' | 'dark'

export const appearances: readonly Appearance[] = ['system', 'light', 'dark']

export const isAppearance = (value: unknown): value is Appearance =>
  appearances.some((appearance) => appearance === value)

/** The window's own color, which shows before the page has drawn: `--color-ground`. */
export const windowBackground = (dark: boolean): string => (dark ? '#262626' : '#F4F5F8')

/** The choice that was saved, or null: no file yet, or nothing usable in it. */
export function readAppearance(file: string): Appearance | null {
  let content: unknown
  try {
    content = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    // No file yet is the normal first start.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(error)
    return null
  }
  const found =
    typeof content === 'object' && content !== null
      ? (content as { appearance?: unknown }).appearance
      : undefined
  return isAppearance(found) ? found : null
}

export function saveAppearance(file: string, appearance: Appearance): void {
  try {
    writeFileAtomically(file, `${JSON.stringify({ appearance }, null, 2)}\n`)
  } catch (error) {
    // The choice then holds until the app quits; nothing else depends on the file.
    console.error(error)
  }
}
