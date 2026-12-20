import { message, type LocalizedText } from '../../shared/i18n'
import type { Platform } from '../platform'

/**
 * Why the token cannot be kept, as a sentence for the user, or null if it can. The token
 * only goes to the disk encrypted. On Linux Electron falls back to `basic_text` if neither the
 * GNOME keyring nor KWallet is there: that is not encryption, and it says "available" all the same.
 */
export function tokenStoreProblem(
  platform: Platform,
  encryptionAvailable: boolean,
  linuxBackend: string | null,
): LocalizedText | null {
  if (platform === 'linux' && (linuxBackend === 'basic_text' || linuxBackend === 'unknown')) {
    return message('jira.main.store.noKeyring')
  }
  if (!encryptionAvailable) {
    return message(
      platform === 'darwin' ? 'jira.main.store.noKeychainMac' : 'jira.main.store.noKeychain',
    )
  }
  return null
}
