import type { Platform } from '../platform'

/**
 * Why the token cannot be kept, as a sentence for the user (German), or null if it can. The token
 * only goes to the disk encrypted. On Linux Electron falls back to `basic_text` if neither the
 * GNOME keyring nor KWallet is there: that is not encryption, and it says "available" all the same.
 */
export function tokenStoreProblem(
  platform: Platform,
  encryptionAvailable: boolean,
  linuxBackend: string | null,
): string | null {
  if (platform === 'linux' && (linuxBackend === 'basic_text' || linuxBackend === 'unknown')) {
    return 'Das System hat keinen Schlüsselspeicher (GNOME-Schlüsselbund oder KWallet); der Token würde unverschlüsselt liegen und wird deshalb nicht gespeichert.'
  }
  if (!encryptionAvailable) {
    return platform === 'darwin'
      ? 'Der Schlüsselbund ist nicht verfügbar; der Token wird nicht gespeichert.'
      : 'Der Schlüsselspeicher des Systems ist nicht verfügbar; der Token wird nicht gespeichert.'
  }
  return null
}
