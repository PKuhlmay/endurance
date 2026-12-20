/**
 * Switching to a branch and starting a new one, as the branch list of the status bar and the
 * window "Zweige und Kopien" both do it: the question before a switch that may cost something,
 * git's answer, and what is said when it fails. The lists and the way they look are the
 * component's business; it tells here what to do when the switch is over.
 */
import { nextTick, ref } from 'vue'
import { message, type LocalizedText } from '../../../shared/i18n'
import { useGitBranchesStore, type SwitchWarning } from '../stores/git-branches'
import { failureText, type BranchEntry } from './branch-list'

export interface BranchSwitchHooks {
  /** The switch or the new branch is made. */
  done(): void
  /** The list may be what has gone wrong, or HEAD may have moved nevertheless: read it again. */
  refresh(): void
  /** The user picked the branch that is checked out. */
  current(): void
  /** After a failure and after the question was answered with "Abbrechen": back to the list. */
  backToList(): void
  /** After a failed new branch: back to its field. */
  backToNewName(): void
  /** The question is on screen; its "Abbrechen" is to have the focus. */
  asking(): void
}

export function useBranchSwitch(projectId: () => string, hooks: BranchSwitchHooks) {
  const branches = useGitBranchesStore()

  /** What went wrong, in the user's words or in git's. */
  const failure = ref<LocalizedText | null>(null)
  const busy = ref(false)
  /**
   * The switch that waits for the user's yes. It keeps the project it was asked about: another
   * may be in front by the time of the yes, and the warning is that project's.
   */
  const pending = ref<{ projectId: string; entry: BranchEntry; warning: SwitchWarning } | null>(
    null,
  )

  /** Back from the question to the list. */
  function dismissQuestion(): void {
    pending.value = null
    hooks.backToList()
  }

  async function carryOut(id: string, entry: BranchEntry): Promise<void> {
    pending.value = null
    busy.value = true
    const result = await branches.switchTo(id, entry.choice)
    busy.value = false
    if (result.ok) {
      hooks.done()
      return
    }
    failure.value = failureText(result, entry.label)
    hooks.refresh()
    hooks.backToList()
  }

  function confirm(): void {
    if (pending.value) void carryOut(pending.value.projectId, pending.value.entry)
  }

  async function pick(entry: BranchEntry): Promise<void> {
    if (busy.value) return
    failure.value = null
    if (entry.current) {
      hooks.current()
      return
    }
    if (entry.elsewhere !== null) {
      failure.value = failureText(
        { ok: false, reason: 'elsewhere', folder: entry.elsewhere },
        entry.label,
      )
      return
    }
    busy.value = true
    const id = projectId()
    const warning = await branches.warningFor(id)
    if (warning.unsaved.length === 0 && warning.uncommitted === 0) {
      await carryOut(id, entry)
      return
    }
    busy.value = false
    pending.value = { projectId: id, entry, warning }
    await nextTick()
    hooks.asking()
  }

  /** `exists` says whether a local branch has the name already. */
  async function create(name: string, exists: (name: string) => boolean): Promise<void> {
    if (busy.value || name === '') return
    if (exists(name)) {
      failure.value = message('git.branch.exists', { name })
      return
    }
    failure.value = null
    busy.value = true
    const result = await branches.create(projectId(), name)
    busy.value = false
    if (result.ok) {
      hooks.done()
      return
    }
    failure.value = failureText(result, name, 'create')
    hooks.refresh()
    hooks.backToNewName()
  }

  return { failure, busy, pending, pick, confirm, dismissQuestion, create }
}
