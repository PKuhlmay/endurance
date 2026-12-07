/** What push and pull tell the user, in German. git's own words go below, as it said them. */
import type { GitActivity } from '../../../shared/git-commit'
import type { SyncResult } from '../../../shared/git-sync'
import { secretStoreWord } from '../platform'

export type SyncAction = 'push' | 'pull'

export interface SyncMessage {
  /** What happened and what to do. */
  text: string
  /** What git said, as it said it. */
  detail: string | null
}

const names: Record<SyncAction, string> = { push: 'Push', pull: 'Pull' }

/** What is going on, and how the terminal ends it: the same words for push and pull. */
const activityText: Record<GitActivity, string> = {
  merge:
    'Ein Merge ist noch nicht abgeschlossen. Schließe ihn im Terminal ab („git commit“) oder brich ihn mit „git merge --abort“ ab.',
  rebase:
    'Ein Rebase ist noch nicht abgeschlossen. Führe ihn im Terminal mit „git rebase --continue“ zu Ende oder brich ihn mit „git rebase --abort“ ab.',
  'cherry-pick':
    'Ein Cherry-Pick ist noch nicht abgeschlossen. Führe ihn im Terminal mit „git cherry-pick --continue“ zu Ende oder brich ihn mit „git cherry-pick --abort“ ab.',
  revert:
    'Ein Revert ist noch nicht abgeschlossen. Führe ihn im Terminal mit „git revert --continue“ zu Ende oder brich ihn mit „git revert --abort“ ab.',
  am: '„git am“ ist noch nicht abgeschlossen. Führe es im Terminal mit „git am --continue“ zu Ende oder brich es mit „git am --abort“ ab.',
}

/** A branch name in the middle of a sentence: quoted, or "dieser Zweig" if it is not known. */
const branchIn = (branch: string | null): string =>
  branch === null ? 'Dieser Zweig' : `Der Zweig „${branch}“`

/**
 * What the user is told after a push or pull that worked. `created`: the push was the one that
 * creates the branch on the server, which is news even if no commit had to be sent.
 */
export function noticeOf(action: SyncAction, changed: boolean, created = false): string {
  if (action === 'push' && created) return 'Der Zweig ist jetzt auf dem Server.'
  if (action === 'push') return changed ? 'Push abgeschlossen.' : 'Es gab nichts zu pushen.'
  return changed ? 'Pull abgeschlossen.' : 'Schon auf dem neuesten Stand.'
}

/**
 * What the user is told after a push or pull that did not. `branch` is the one the user saw.
 * `created`: the push was the one that creates the branch on the server.
 */
export function failureOf(
  action: SyncAction,
  result: Extract<SyncResult, { ok: false }>,
  branch: string | null,
  created = false,
): SyncMessage {
  const name = names[action]
  const none = { detail: null }
  switch (result.reason) {
    case 'cancelled':
      return { text: `${name} wurde abgebrochen.`, ...none }
    case 'unavailable':
      return { text: `Das Repository ist gerade nicht erreichbar. ${name} wurde nicht gestartet.`, ...none }
    case 'head-moved':
      return {
        text: `Der Zweig hat sich inzwischen geändert. ${name} wurde nicht gestartet. Sieh dir den Stand an und versuche es dann erneut.`,
        ...none,
      }
    case 'detached':
      return {
        text: `Es ist kein Zweig ausgecheckt, darum gibt es nichts zu ${action === 'push' ? 'pushen' : 'pullen'}. Wechsle zuerst auf einen Zweig.`,
        ...none,
      }
    case 'in-progress':
      return { text: activityText[result.activity], ...none }
    case 'git':
      return gitFailure(action, result, branch, created)
  }
}

function gitFailure(
  action: SyncAction,
  { problem, detail, activity }: Extract<SyncResult, { reason: 'git' }>,
  branch: string | null,
  created: boolean,
): SyncMessage {
  const name = names[action]
  const say = (text: string): SyncMessage => ({ text, detail })
  switch (problem) {
    case 'rejected':
      // Without a counterpart, "Pull" is not there to be used: the server's branch is another one.
      return say(
        created
          ? `Auf dem Server gibt es schon einen Zweig${branch === null ? '' : ` „${branch}“`} mit anderem Inhalt als deinem. Hole ihn im Terminal zu dir (zum Beispiel mit „git pull --rebase origin ${branch ?? '<Zweig>'}“) oder gib deinem Zweig einen anderen Namen.`
          : 'Der Server hat den Push abgelehnt: Dort liegen Commits, die dir fehlen. Hole sie zuerst mit „Pull“ und pushe danach erneut.',
      )
    case 'refused':
      return say(
        'Der Server hat den Push abgelehnt, zum Beispiel wegen einer Regel für diesen Zweig oder eines Hooks auf dem Server. Was er dazu sagt, steht unten.',
      )
    case 'no-upstream':
      return say(
        `${branchIn(branch)} hat noch kein Gegenstück auf dem Server. Lege es mit „Auf dem Server anlegen“ an.`,
      )
    case 'no-remote':
      return say(
        'Dieses Projekt kennt noch keinen Server, auf den der Zweig gehen könnte. Richte einen im Terminal ein, zum Beispiel mit „git remote add origin <Adresse>“.',
      )
    case 'conflict':
      return say(
        `Beim Pull ist ein Konflikt entstanden. ${activity === null ? 'Löse ihn im Terminal.' : activityText[activity]} „git status“ zeigt dort die Dateien mit Konflikt.`,
      )
    case 'stash-conflict':
      return say(
        'Der Pull ist durch, aber deine nicht committeten Änderungen passen nicht auf den neuen Stand. Sie liegen sicher im Stash, und die betroffenen Dateien enthalten jetzt Konfliktmarkierungen. Löse sie im Terminal; der Stash bleibt, bis du ihn mit „git stash drop“ löschst.',
      )
    case 'authentication':
      return say(
        `Der Server verlangt eine Anmeldung, und Endurance kann sie nicht abfragen. Melde dich einmal im Terminal an (zum Beispiel mit „git fetch“) oder hinterlege den Schlüssel im ssh-agent beziehungsweise das Passwort im ${secretStoreWord()}. Danach klappt es hier.`,
      )
    case 'network':
      return say(`Der Server ist nicht erreichbar. Prüfe die Verbindung und versuche ${name} dann erneut.`)
    case 'other':
      return say(
        detail === null
          ? `${name} ist fehlgeschlagen, und git hat dazu nichts gesagt.`
          : `${name} ist fehlgeschlagen.`,
      )
  }
}
