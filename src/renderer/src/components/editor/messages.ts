import { maxOpenBytes, type RefusalReason, type SaveFailure } from '../../../../shared/editor'
import { isPicture, maxImageBytes } from '../../../../shared/images'

const megabytes = maxOpenBytes / 1024 / 1024

/** Why a file is not shown. */
export const refusalMessages: Record<RefusalReason | 'missing', string> = {
  binary: 'Das ist eine Binärdatei. Endurance kann sie nicht bearbeiten.',
  'not-utf8':
    'Diese Datei ist nicht in UTF-8 gespeichert. Endurance öffnet sie nicht, damit beim Speichern nichts verfälscht wird.',
  'too-large': `Diese Datei ist größer als ${megabytes} MB und wird nicht geöffnet.`,
  'not-a-file': 'Das ist keine normale Datei.',
  'no-access':
    'Kein Zugriff auf diese Datei: Sie ist nicht lesbar, liegt außerhalb des Projekts oder ist ein Verweis, der ins Leere führt.',
  missing: 'Diese Datei gibt es nicht (mehr).',
}

const imageMegabytes = maxImageBytes / 1024 / 1024

/** Why a file is not shown; for a picture, the limit is the one of images. */
export function refusalMessageOf(path: string, reason: RefusalReason | 'missing'): string {
  if (reason === 'too-large' && isPicture(path)) {
    return `Dieses Bild ist größer als ${imageMegabytes} MB und wird nicht geladen.`
  }
  return refusalMessages[reason]
}

export const saveFailureMessages: Record<SaveFailure, string> = {
  'read-only': 'Die Datei ist schreibgeschützt.',
  'no-access':
    'Keine Berechtigung, oder die Datei liegt nicht (mehr) erreichbar innerhalb des Projekts.',
  'not-a-file': 'An diesem Pfad liegt keine normale Datei.',
  'disk-full': 'Auf dem Datenträger ist kein Platz mehr.',
  'too-large': 'Der Text ist zu groß, um ihn sicher zu speichern.',
  'invalid-text':
    'Der Text enthält ein ungültiges Zeichen (ein halbes Zeichenpaar) und lässt sich nicht als UTF-8 speichern.',
  unknown: 'Unbekannter Fehler.',
}
