/**
 * Why a copy is not removed. The same reason is told bare, as the answer to "remove this copy",
 * and inside the notice that follows the end of a session; a text of the dictionary cannot hold
 * another one, so each reason has both.
 */
import { message, type LocalizedText } from '../../shared/i18n'

export type KeepReason =
  /** The folder, or one below it, is a project tab. */
  | { kind: 'projectTab' }
  /** Another session works in the folder. */
  | { kind: 'sessionUses'; title: string }
  /** The claude of the session has not ended in time. */
  | { kind: 'notEnded' }
  /** The copy is not what the question described any more. */
  | { kind: 'changed' }
  | { kind: 'notListed' }
  | { kind: 'locked' }
  | { kind: 'nested'; folder: string }
  /** A Git operation is under way. */
  | { kind: 'operation' }
  | { kind: 'submodules' }
  /** Its commit is in no branch. */
  | { kind: 'detached' }
  /** Its state could not be read. */
  | { kind: 'unknown' }

/** The reason as a sentence of its own. */
export function reasonText(reason: KeepReason): LocalizedText {
  switch (reason.kind) {
    case 'projectTab':
      return message('claude.main.reason.projectTab')
    case 'sessionUses':
      return message('claude.main.reason.sessionUses', { title: reason.title })
    case 'notEnded':
      return message('claude.main.reason.notEnded')
    case 'changed':
      return message('claude.main.reason.changed')
    case 'notListed':
      return message('claude.main.reason.notListed')
    case 'locked':
      return message('claude.main.reason.locked')
    case 'nested':
      return message('claude.main.reason.nested', { nested: reason.folder })
    case 'operation':
      return message('claude.main.reason.operation')
    case 'submodules':
      return message('claude.main.reason.submodules')
    case 'detached':
      return message('claude.main.reason.detached')
    case 'unknown':
      return message('claude.main.reason.unknown')
  }
}

/** The notice that the copy `name` in `folder` stays, and why. */
export function keptText(reason: KeepReason, name: string, folder: string): LocalizedText {
  switch (reason.kind) {
    case 'projectTab':
      return message('claude.main.kept.projectTab', { name, folder })
    case 'sessionUses':
      return message('claude.main.kept.sessionUses', { name, folder, title: reason.title })
    case 'notEnded':
      return message('claude.main.kept.notEnded', { name, folder })
    case 'changed':
      return message('claude.main.kept.changed', { name, folder })
    case 'notListed':
      return message('claude.main.kept.notListed', { name, folder })
    case 'locked':
      return message('claude.main.kept.locked', { name, folder })
    case 'nested':
      return message('claude.main.kept.nested', { name, folder, nested: reason.folder })
    case 'operation':
      return message('claude.main.kept.operation', { name, folder })
    case 'submodules':
      return message('claude.main.kept.submodules', { name, folder })
    case 'detached':
      return message('claude.main.kept.detached', { name, folder })
    case 'unknown':
      return message('claude.main.kept.unknown', { name, folder })
  }
}
