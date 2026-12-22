import type { Translated } from '../translation'
import type { git as german } from '../de/git'

/** English texts of the area "git". The same keys as the German file. */
export const git: Translated<typeof german> = {
  // --- Shared words -------------------------------------------------------------------------
  'git.andMore': '{list} and {count} more',
  'git.cancel': 'Cancel',
  'git.menuLabel': 'Actions for {name}',
  'git.quoted': '“{text}”',
  'git.retry': 'Try again',

  // --- State of the repository --------------------------------------------------------------
  'git.status.loading': 'Loading the status …',
  'git.status.noRepositoryNext':
    'Create one in the terminal (“git init”), and the changes and history appear here.',
  'git.status.noRepository':'Not a Git repository.',
  'git.status.gitMissing': 'git wasn’t found.',
  'git.status.error': 'Git couldn’t read the status.',
  'git.status.unreadable': 'The state of the repository couldn’t be read.',

  // --- What a change is ---------------------------------------------------------------------
  'git.change.modified': 'modified',
  'git.change.added': 'new',
  'git.change.deleted': 'deleted',
  'git.change.renamed': 'renamed',
  'git.change.conflicted': 'conflict',
  'git.change.nested': 'nested repository',
  'git.change.submodule': 'Submodule, {word}',
  'git.change.partlyStaged': 'partly staged',
  'git.change.partlyStagedMark': '◐',
  'git.change.letter.modified': 'M',
  'git.change.letter.added': 'N',
  'git.change.letter.deleted': 'D',
  'git.change.letter.renamed': 'R',
  'git.change.letter.conflicted': 'C',
  'git.change.renamedFrom': 'was {path}',

  // --- The list of changes ------------------------------------------------------------------
  'git.changes.title': 'Changes',
  'git.changes.selectAll': 'Select all changes',
  'git.changes.treeLabel': 'Changed files',
  'git.changes.empty': 'No changes.',
  'git.changes.none': 'No changes',
  'git.changes.count': { one: '{count} change', other: '{count} changes' },
  'git.changes.fileCount': { one: '{count} change', other: '{count} changes' },
  'git.changes.selected': {
    one: '{checked} of {count} change',
    other: '{checked} of {count} changes',
  },
  'git.changes.folderLabel': {
    one: 'Folder {name}, {count} change',
    other: 'Folder {name}, {count} changes',
  },
  'git.changes.truncated': 'Only the first {count} are shown.',
  'git.changes.discard': 'Discard …',
  'git.changes.ignore': 'Add to .gitignore',

  // --- Discarding a change ------------------------------------------------------------------
  'git.discard.gone': '“{name}” has no changes anymore.',
  'git.discard.changed': '“{name}” has changed in the meantime. Nothing was discarded.',
  'git.discard.inTheWay':
    '“{name}” wasn’t discarded: that would also overwrite another change, such as a new file under the old name. Discard that one first.',
  'git.discard.notPossible': '“{name}” can’t be discarded here.',
  'git.discard.busy': 'Another question about discarding is still open.',
  'git.discard.failed': '“{name}” couldn’t be discarded.',
  'git.discard.folder': 'Discard everything in this folder …',
  'git.discard.selected': 'Discard selected …',
  'git.discard.selection': 'Selection',
  'git.discard.manyNothing': 'There is nothing in “{name}” that could be discarded.',
  'git.discard.manyChanged': 'Something has changed in the meantime. Nothing was discarded.',
  'git.discard.manyFailed': {
    one: '{count} file was discarded, then it stopped. The rest is unchanged.',
    other: '{count} files were discarded, then it stopped. The rest is unchanged.',
  },
  'git.discard.manySkipped': {
    one: '{count} file was left out: it has no change anymore or can’t be discarded here.',
    other: '{count} files were left out: they have no change anymore or can’t be discarded here.',
  },
  'git.discard.trashed': 'The file is in the Trash.',

  // --- .gitignore ---------------------------------------------------------------------------
  'git.ignore.notUntracked': '“{name}” can’t be added: git tracks it or already ignores it.',
  'git.ignore.unusableName':
    '“{name}” contains a line break and can’t be added to the .gitignore.',
  'git.ignore.failed': 'The .gitignore couldn’t be changed.',
  'git.ignore.unsaved':
    'The .gitignore has unsaved changes. “{name}” wasn’t added. Save the file first.',
  'git.ignore.already': '“{name}” is already in the .gitignore.',

  // --- The branch in the status bar ---------------------------------------------------------
  'git.branchName.detached': 'No branch checked out, at commit {commit}',
  'git.branchName.noCommit': 'Branch {branch}, no commits yet',
  'git.branchName.noUpstream': 'Branch {branch}, no counterpart on the server',
  'git.branchName.upstreamGone': 'Branch {branch}, {upstream} no longer exists',
  'git.branchName.apart': 'Branch {branch}: {ahead} ahead, {behind} behind {upstream}',

  // --- Switching and creating branches ------------------------------------------------------
  'git.branch.dialog': 'Switch or create branch',
  'git.branch.search': 'Find branch',
  'git.branch.list': 'Branches',
  'git.branch.loading': 'Loading branches …',
  'git.branch.none': 'No branches.',
  'git.branch.noMatch':'No matching branch.',
  'git.branch.more': '{shown} of {total} branches. Type more to narrow down.',
  'git.branch.checkedOut': 'checked out',
  'git.branch.checkedOutIn': 'checked out in “{folder}”',
  'git.branch.createsLocal': 'creates local branch',
  'git.branch.serverOnly': 'on the server only',
  'git.branch.new': 'New branch',
  'git.branch.newName': 'Name of the new branch',
  'git.branch.create': 'Create branch',
  'git.branch.startsAtCommit': 'Starts at the current commit.',
  'git.branch.startsAtBranch': 'Starts at “{branch}” as it is now.',
  'git.branch.working': 'git is working …',
  'git.branch.exists': 'The branch “{name}” already exists.',
  'git.branch.gone': 'The branch “{target}” no longer exists, or it now has a local branch.',
  'git.branch.elsewhere':
    '“{target}” is checked out in another copy ({folder}) and can’t be switched to here.',
  'git.branch.cancelled': 'Switching was cancelled.',
  'git.branch.switchedButGit': 'Switched to “{target}”, but git reports:\n{detail}',
  'git.branch.switchFailed':
    'Did not switch to “{target}”. Changes are usually in the way: commit or discard them, then try again.\n\ngit reports:\n{detail}',
  'git.branch.createFailed':
    'The branch “{target}” was not created. Check the name, or commit or discard changes that are in the way, then try again.\n\ngit reports:\n{detail}',
  'git.branches.unreadable': 'The branches couldn’t be read.',
  'git.branches.requestFailed': 'The request to git failed.',

  // --- The question before a switch ---------------------------------------------------------
  'git.branchQuestion.title': 'Switch to “{branch}”?',
  'git.branchQuestion.unsavedLead': 'Unsaved text in the editor:',
  'git.branchQuestion.unsaved':
    '{files}. The text is kept. If the branch changes one of these files, the editor asks which version to keep.',
  'git.branchQuestion.uncommittedLead': 'Uncommitted changes:',
  'git.branchQuestion.uncommitted': {
    one: '{count} change. git takes it along as long as the branch doesn’t change the same files. Otherwise git aborts and leaves everything as it is.',
    other:
      '{count} changes. git takes them along as long as the branch doesn’t change the same files. Otherwise git aborts and leaves everything as it is.',
  },
  'git.branchQuestion.uncommittedUnknown':
    'git could not say whether there are any. git takes them along as long as the branch doesn’t change the same files. Otherwise git aborts and leaves everything as it is.',
  'git.branchQuestion.confirm': 'Switch anyway',

  // --- The commit form ----------------------------------------------------------------------
  'git.commitForm.template': 'Start the message with [TYPE] TICKET - ',
  'git.commitForm.type': 'Commit type',
  'git.commitForm.ticket': 'Ticket',
  'git.commitForm.messageLabel': 'Commit message',
  'git.commitForm.message': 'Message',
  'git.commitForm.detached': 'No branch checked out: the commit belongs to no branch.',
  'git.commitForm.hintCommitting': 'The commit is running …',
  'git.commitForm.hintSyncing': 'A push or pull is still running.',
  'git.commitForm.hintNoFiles': 'Select at least one file.',
  'git.commitForm.hintNoMessage': 'Write a message.',
  'git.commitForm.hintNothingToPush': 'No branch checked out: there is nothing to push.',
  'git.commitForm.hintCreates': 'Commits, then creates the branch on the server.',
  'git.commitForm.creating': 'Creating …',
  'git.commitForm.pushing': 'Pushing …',
  'git.commitForm.committing': 'Committing …',
  'git.commitForm.commit': 'Commit',
  'git.commitForm.commitSelected': 'Commit ({checked} of {count})',
  'git.commitForm.partlyStaged': {
    one: '{list} is partly staged: Only the staged part is committed, the rest stays in the file.',
    other:
      '{list} are partly staged: Only the staged part is committed, the rest stays in the files.',
  },
  'git.commitForm.commitAndCreate': 'Commit and create on server',
  'git.commitForm.commitAndPush': 'Commit and push',

  // --- The result of a commit ---------------------------------------------------------------
  'git.commit.activity.merge':
    'A merge is in progress. Individual files can’t be committed during a merge. Resolve the conflicts and mark the files as resolved in the menu of the list of changes, then “git commit” in the terminal finishes the merge. Or abort it with the button in the “Changes” area.',
  'git.commit.activity.rebase':
    'A rebase is in progress. Resolve the conflicts, mark the files as resolved in the menu of the list of changes and finish it in the terminal with “git rebase --continue”. Or abort it with the button in the “Changes” area.',
  'git.commit.activity.cherryPick':
    'A cherry-pick is in progress. Resolve the conflicts, mark the files as resolved in the menu of the list of changes and finish it in the terminal with “git cherry-pick --continue”. Or abort it with the button in the “Changes” area.',
  'git.commit.activity.revert':
    'A revert is in progress. Resolve the conflicts, mark the files as resolved in the menu of the list of changes and finish it in the terminal with “git revert --continue”. Or abort it with the button in the “Changes” area.',
  'git.commit.activity.am':
    '“git am” is in progress. Resolve the conflicts, mark the files as resolved in the menu of the list of changes and finish it in the terminal with “git am --continue”. Or abort it with the button in the “Changes” area.',
  'git.commit.emptyMessage': 'Write a commit message first.',
  'git.commit.nothingChecked': 'Select at least one file to commit.',
  'git.commit.nothingToCommit':
    'The selected files don’t differ from the last commit. Nothing was committed.',
  'git.commit.conflicts':
    'There are still unresolved conflicts. Resolve them in the files and mark each one as resolved in the menu of the list of changes, then you can commit.',
  'git.commit.headMoved':
    'The branch has changed in the meantime. Nothing was committed. Look at the current state, then commit again.',
  'git.commit.cancelled': 'The commit was cancelled. Your message is kept.',
  'git.commit.unavailable': 'The repository isn’t reachable right now. Nothing was committed.',
  'git.commit.changed': {
    one: '{list} has changed in the meantime. Nothing was committed. Check the selection, then commit again.',
    other:
      '{list} have changed in the meantime. Nothing was committed. Check the selection, then commit again.',
  },
  'git.commit.locked':
    'Another git operation is holding this repository locked. If none is running, delete the file {file} and try again.',
  'git.commit.failed': 'The commit failed. Your message is kept.',
  'git.commit.failedSilent':
    'The commit failed, and git didn’t say why. Usually a hook rejected it. Your message is kept.',
  'git.commit.created': 'Commit {id} created.',
  'git.commit.createdPlain': 'Commit created.',
  'git.commit.keptOnDisk': {
    one: '{list} is now removed from the repository but stays in the folder.',
    other: '{list} are now removed from the repository but stay in the folder.',
  },
  'git.commit.partlyStaged': {
    one: '{list} was partly staged: The commit holds only the staged part, the rest is still a change in the file.',
    other:
      '{list} were partly staged: The commit holds only the staged part, the rest is still a change in the files.',
  },
  'git.commit.addedByHooks': 'A hook also added to the commit: {list}.',
  'git.commit.indexProblem':
    'The commit was created, but the index couldn’t be updated. Check in the terminal.\n{problem}',

  // --- Conflicts ----------------------------------------------------------------------------
  'git.conflicts.banner': 'The {what} is not finished.',
  'git.conflicts.markResolved': 'Mark as resolved',
  'git.conflicts.gone': '“{name}” has no changes any more.',
  'git.conflicts.notConflicted': '“{name}” has no conflict any more.',
  'git.conflicts.unavailable': 'The repository can’t be reached right now. Nothing was changed.',
  'git.conflicts.resolveFailed': '“{name}” could not be marked as resolved.',
  'git.conflicts.nothing': 'Nothing is going on that could be aborted.',
  'git.conflicts.changed': 'The {what} is going on now, not what you saw. Nothing was aborted.',
  'git.conflicts.abortFailed': 'Aborting did not work. Everything is as it was.',

  // --- Push and pull ------------------------------------------------------------------------
  'git.sync.runningAnnounce': '{name} is running.',
  'git.sync.push': 'Push',
  'git.sync.pull': 'Pull',
  'git.sync.group': 'Pull and push',
  'git.sync.activity.merge':
    'A merge isn’t finished yet. Finish it in the terminal (“git commit”) or abort it with the button in the “Changes” area.',
  'git.sync.activity.rebase':
    'A rebase isn’t finished yet. Finish it in the terminal with “git rebase --continue” or abort it with the button in the “Changes” area.',
  'git.sync.activity.cherryPick':
    'A cherry-pick isn’t finished yet. Finish it in the terminal with “git cherry-pick --continue” or abort it with the button in the “Changes” area.',
  'git.sync.activity.revert':
    'A revert isn’t finished yet. Finish it in the terminal with “git revert --continue” or abort it with the button in the “Changes” area.',
  'git.sync.activity.am':
    '“git am” isn’t finished yet. Finish it in the terminal with “git am --continue” or abort it with the button in the “Changes” area.',
  'git.sync.branchThis': 'This branch',
  'git.sync.branchNamed': 'The branch “{branch}”',
  'git.sync.branchPlaceholder': '<branch>',
  'git.sync.notice.created': 'The branch is now on the server.',
  'git.sync.notice.pushed': 'Push finished.',
  'git.sync.notice.nothingToPush': 'There was nothing to push.',
  'git.sync.notice.pulled': 'Pull finished.',
  'git.sync.notice.upToDate': 'Already up to date.',
  'git.sync.cancelled': '{name} was cancelled.',
  'git.sync.cancelledHalfway': '{name} was cancelled after it had begun to change the files.',
  'git.sync.left.rebase': 'The rebase',
  'git.sync.left.merge': 'The merge',
  'git.sync.left.other': 'The operation',
  'git.sync.left.undone': '{what} was taken back: the branch and your files are as before.',
  'git.sync.left.open':
    '{what} is still going on and could not be taken back. “Cancel” in the “Changes” area tries again and brings your changes back.',
  'git.sync.left.stash':
    'The changes that the pull parked are still in the stash. “git stash pop” in the terminal brings them back.',
  'git.sync.cancel': 'Cancel',
  'git.sync.cancelLabel': 'Cancel: {name}',
  'git.sync.lastSync': 'Last in sync at {time}.',
  'git.sync.neverSynced': 'Not in sync yet since the start.',
  'git.sync.fetchFailed':
    'The last comparison with the server failed. Endurance does not know whether there is anything to pull.',
  'git.sync.clickPulls': 'A click pulls new commits.',
  'git.sync.unavailable': 'The repository isn’t reachable right now. {name} wasn’t started.',
  'git.sync.headMoved':
    'The branch has changed in the meantime. {name} wasn’t started. Look at the current state, then try again.',
  'git.sync.detachedPush':
    'No branch is checked out, so there is nothing to push. Switch to a branch first.',
  'git.sync.detachedPull':
    'No branch is checked out, so there is nothing to pull. Switch to a branch first.',
  'git.sync.rejected':
    'The server rejected the push: it has commits you don’t have. Fetch them first with “Pull”, then push again.',
  'git.sync.rejectedCreated':
    'The server already has a branch with different content than yours. Bring it in from the terminal (for example with “git pull --rebase origin {target}”) or give your branch another name.',
  'git.sync.rejectedCreatedNamed':
    'The server already has a branch “{branch}” with different content than yours. Bring it in from the terminal (for example with “git pull --rebase origin {target}”) or give your branch another name.',
  'git.sync.refused':
    'The server rejected the push, for example because of a rule for this branch or a hook on the server. What it says is shown below.',
  'git.sync.noUpstream':
    '{subject} has no counterpart on the server yet. Create it with “Create on server”.',
  'git.sync.noRemote':
    'This project has no server yet for the branch to go to. Set one up in the terminal, for example with “git remote add origin <address>”.',
  'git.sync.conflict':
    'The pull caused a conflict. The files with conflicts are in the “Changes” area. {how}',
  'git.sync.conflictSolve': 'Resolve them there and mark them as resolved in the menu of the list of changes.',
  'git.sync.stashConflict':
    'The pull went through, but your uncommitted changes don’t fit the new state. They are safe in the stash, and the affected files now contain conflict markers. Resolve them in the terminal; the stash stays until you delete it with “git stash drop”.',
  'git.sync.authentication':
    'The server requires you to sign in, and Endurance can’t ask for it. Sign in once in the terminal (for example with “git fetch”) or store the key in ssh-agent or the password in the {store}. After that it works here.',
  'git.sync.network':
    'The server isn’t reachable. Check the connection, then try {name} again.',
  'git.sync.otherSilent': '{name} failed, and git didn’t say why.',
  'git.sync.other': '{name} failed.',
  'git.sync.pushFailedAfterCommit': 'The commit was created, but the push failed. {text}',
  'git.sync.pushFailedAfterCommitId':
    'Commit {id} was created, but the push failed. {text}',
  'git.sync.pullNoUpstream': 'Pull: this branch has no counterpart on the server',
  'git.sync.pullGone': 'Pull: {upstream} no longer exists',
  'git.sync.pullNothing': 'Pull: nothing to fetch from {upstream}',
  'git.sync.pullCommits': {
    one: 'Pull: {count} commit to fetch from {upstream}',
    other: 'Pull: {count} commits to fetch from {upstream}',
  },
  'git.sync.pushNoUpstream':
    'This branch has no counterpart on the server yet. A click pushes it there, and it then follows the branch on the server',
  'git.sync.pushGone': 'Push: {upstream} no longer exists',
  'git.sync.pushNothing': 'Push: nothing to send to {upstream}',
  'git.sync.pushCommits': {
    one: 'Push: {count} commit to send to {upstream}',
    other: 'Push: {count} commits to send to {upstream}',
  },

  // --- The chips of the status bar ----------------------------------------------------------
  'git.chip.pulling': 'Pull …',
  'git.chip.behind': '{count} to pull',
  'git.chip.pushing': 'Push …',
  'git.chip.creating': 'Creating …',
  'git.chip.create': 'Create on server',
  'git.chip.push': 'Push',
  'git.chip.ahead': '{count} to push',
  'git.chip.synced': 'In sync',
  'git.chip.unsure': 'State unclear',

  // --- The comparison -----------------------------------------------------------------------
  'git.diff.label': 'Comparison',
  'git.diff.open': 'Open file',
  'git.diff.openHint': 'Open the file in the editor',
  'git.diff.openHintMissing': 'This file doesn’t exist on disk',
  'git.diff.unsaved':
    'This file has unsaved changes in the editor. Only what is saved is compared.',
  'git.diff.coarse':
    'So many individual spots differ that they are marked as one block.',
  'git.diff.before': 'Before',
  'git.diff.after': 'After',
  'git.diff.unchangedLines': '$ unchanged lines',
  'git.diff.sideLabel': '{side}: {version}',
  'git.diff.expand': 'Show all lines',
  'git.diff.expandHint': 'Show the unchanged lines too',
  'git.diff.next': 'Next change',
  'git.diff.nextHint': 'Jump to the next change ({shortcut})',
  'git.diff.previous': 'Previous change',
  'git.diff.previousHint': 'Jump to the previous change ({shortcut})',
  'git.diff.lineOne': 'Line {line}',
  'git.diff.lineRange': 'Lines {from}–{to}',
  'git.diff.announce.changed': 'Change {index} of {total}: {lines} changed',
  'git.diff.announce.added': 'Change {index} of {total}: {lines} added',
  'git.diff.announce.removed': 'Change {index} of {total}: {lines} removed, only in Before',
  'git.diff.unreadable': 'The comparison couldn’t be read.',
  'git.diff.lastCommit': 'Last commit',
  'git.diff.onDisk': 'On disk',
  'git.diff.inEditor': 'In the editor',
  'git.diff.unsavedClosed': 'The file is no longer open in the editor.',
  'git.diff.beforeCommit': 'Before commit {commit}',
  'git.diff.atCommit': 'Commit {commit}',
  'git.diff.sideMissing': '{title}: doesn’t exist',
  'git.diff.sideDeleted': '{title}: deleted',
  'git.diff.loading': 'Loading comparison …',
  'git.diff.unchangedByCommit': 'This commit didn’t change the file.',
  'git.diff.unchangedNow':
    'There is no change here anymore, for example after a commit or discard.',
  'git.diff.failed': 'The comparison isn’t possible.\n{detail}',
  'git.diff.neither': 'This file exists neither in the last commit nor on disk.',
  'git.diff.sameRenamed': 'No difference in content. The file was renamed.',
  'git.diff.same': 'No difference in content.',
  'git.diff.empty': 'The file is empty.',
  'git.diff.refusal.binary': 'This is a binary file. Endurance only compares text.',
  'git.diff.refusal.notUtf8':
    'One of the two versions isn’t saved as UTF-8. Endurance doesn’t show it so that nothing appears altered.',
  'git.diff.refusal.tooLarge':
    'This file is too large to compare: one version has more than {megabytes} MB or more than {lines} lines.',
  'git.diff.refusal.lfs': 'This file is in Git LFS. Endurance doesn’t compare its content.',
  'git.diff.refusal.submodule': 'This is a submodule. Endurance doesn’t compare its content.',
  'git.diff.refusal.nested':
    'This folder is its own Git repository. Its content isn’t compared here.',
  'git.diff.refusal.notAFile': 'This isn’t a regular file.',
  'git.diff.refusal.noAccess':
    'No access to this file: it isn’t readable or is outside the project.',
  'git.diff.lineEnding.mixed': 'mixed',
  'git.diff.note.conflict':
    'Unresolved conflict. On the left is the last commit, on the right the file as it is on disk now.',
  'git.diff.note.lineEndings': 'Line endings: before {before}, after {after}.',
  'git.diff.note.bomAdded': 'The file now starts with a byte order mark (BOM).',
  'git.diff.note.bomRemoved': 'The byte order mark (BOM) at the start of the file is gone.',
  'git.diff.note.executable': 'The file is now executable.',
  'git.diff.note.notExecutable': 'The file is no longer executable.',
  'git.diff.note.link': 'Symbolic link: what it points to is compared.',
  'git.diff.note.merge': 'Merge commit: compared with its first parent.',
  'git.diff.note.firstCommit': 'The first commit: there was nothing before it.',

  // --- The history --------------------------------------------------------------------------
  'git.log.title': 'Git history',
  'git.log.noProject': 'No project yet.',
  'git.log.noBranch': 'No branch',
  'git.log.headerEmpty': '{branch} · no commits yet',
  'git.log.failed': 'The history couldn’t be read.',
  'git.log.noCommits': 'No commits yet.',
  'git.log.noCommitsOnBranch': 'There are no commits on “{branch}” yet.',
  'git.log.loadingMore': 'Reading more commits …',
  'git.log.moreFailed': 'More commits couldn’t be read.',
  'git.log.commits': 'Commits',
  'git.log.merge': 'Merge',
  'git.log.unreadable': 'The history couldn’t be read.',
  'git.log.movedOn': 'The history has changed in the meantime.',
  'git.log.commitUnreadable': 'The commit couldn’t be read.',
  'git.log.justNow': 'just now',
  'git.log.noSubject': '(no description)',
  'git.log.notPushed': 'not pushed yet',
  'git.log.pushed': 'pushed',
  'git.log.mergeCommit': 'Merge commit',
  'git.log.headerDetached': 'No branch · {id}',
  'git.log.headerNoUpstream': '{branch} · no upstream',
  'git.log.headerUpstreamGone': '{branch} · {upstream} is missing',
  'git.log.headerNothingAhead': '{branch} · nothing ahead',
  'git.log.headerAhead': '{branch} · {ahead} ahead',
  'git.log.pushedUnknown': 'Whether commits are pushed can’t be determined.',
  'git.log.noteDetached': 'No branch checked out. {unknown}',
  'git.log.noteNoUpstream': 'This branch has no counterpart on the server. {unknown}',
  'git.log.noteUpstreamGone': '{upstream} no longer exists. {unknown}',
  'git.log.noteFilledDots': 'Filled dots are not pushed yet.',
  'git.log.noteTooMany': 'Too many commits are unpushed to mark each one.',
  'git.ref.tag': 'Tag {name}',
  'git.ref.remote': 'Remote branch {name}',
  'git.ref.detached': 'HEAD without a branch',
  'git.ref.currentBranch': 'Current branch {name}',
  'git.ref.branch': 'Branch {name}',

  // --- The files of a commit ----------------------------------------------------------------
  'git.logDetail.label': 'Commit changes',
  'git.logDetail.refs': 'Commit refs',
  'git.logDetail.message': 'Commit message',
  'git.logDetail.files': 'Files changed in the commit',
  'git.logDetail.copy': 'Copy',
  'git.logDetail.copyId': 'Copy commit id {id}',
  'git.logDetail.copied': 'Commit id {id} copied.',
  'git.logDetail.copyFailed': 'The commit id couldn’t be copied.',
  'git.logDetail.close':'Close commit changes',
  'git.logDetail.missing': 'This commit no longer exists.',
  'git.logDetail.failed': 'The commit couldn’t be read.',
  'git.logDetail.noFiles': 'This commit changes no files.',
  'git.logDetail.noFilesHere': 'This commit changes no files in this project.',
  'git.logDetail.first': 'First commit.',
  'git.logDetail.merge': 'Merge commit: the files are compared with the first parent.',
  'git.logDetail.parentMissing':
    'The parent of this commit is missing from this repository, for example in a shallow clone. The files can’t be listed.',
  'git.logDetail.outside': {
    one: 'One file is outside this project folder and isn’t shown.',
    other: '{count} files are outside this project folder and aren’t shown.',
  },
  'git.logDetail.truncated': 'Only the first {count} files are shown.',

  // --- Blame --------------------------------------------------------------------------------
  'git.blame.show': 'Show blame',
  'git.blame.hide': 'Hide blame',
  'git.blame.label': 'Blame: {author}, {time}, commit {id}: {summary}',

  // --- The window "Zweige und Kopien" -------------------------------------------------------
  'git.worktree.title': 'Branches and copies',
  'git.worktree.heading': 'Copies (worktrees)',
  'git.worktree.branches': 'Branches',
  'git.worktree.loading': 'Loading copies …',
  'git.worktree.listFailed': 'The copies could not be read.',
  'git.worktree.subtitle': '{copies} · {total}',
  'git.worktree.noCopies': 'no other copies',
  'git.worktree.copies': { one: '{count} copy', other: '{count} copies' },
  'git.worktree.moreCopies': '{count} more copies',
  'git.worktree.groupClaude': '{count} copies by Claude Code',
  'git.worktree.groupOther': '{count} more copies in {folder}',
  'git.worktree.changesUnknown': 'Changes unknown',
  'git.worktree.noChanges': 'no changes',
  'git.worktree.changes': { one: '{count} change', other: '{count} changes' },
  'git.worktree.blockedMissing': 'The folder is gone.',
  'git.worktree.blockedLocked': 'The copy is locked (git worktree lock).',
  'git.worktree.blockedOpen': 'It is still open as a project tab.',
  'git.worktree.blockedSession': 'A Claude session is still working in it.',
  'git.worktree.projectFolder': 'Project folder',
  'git.worktree.mainFolder': 'Main folder',
  'git.worktree.noBranch': 'on no branch',
  'git.worktree.here': 'opened here',
  'git.worktree.locked': 'locked',
  'git.worktree.lockedCount': '{count} locked',
  'git.worktree.folderMissing': 'Folder missing',
  'git.worktree.foreign': 'not created by Endurance',
  'git.worktree.foreignGroup': '{where} · not created by Endurance',
  'git.worktree.collapse': 'Collapse',
  'git.worktree.expand': 'Show individually',
  'git.worktree.actions': 'Actions',
  'git.worktree.openAsProject': 'Open as project',
  'git.worktree.reveal': 'Show in {fileManager}',
  'git.worktree.remove': 'Remove …',
  'git.worktree.unmeasured': ', not counting {count} unmeasured',
  'git.worktree.inMain': 'in the main folder',
  'git.worktree.inCopy': 'in copy “{name}”',
  'git.worktree.onlyCopies': 'Only copies created by Endurance can be removed here.',
  'git.worktree.newBranch': 'New branch …',
  'git.worktree.newCopy': 'New Claude session in a copy …',
  'git.worktree.remeasure': 'Measure again',
  'git.worktree.measuredAt': 'Sizes measured {age}',
  'git.worktree.openFailed': 'The copy couldn’t be opened as a project.',
  'git.worktree.revealFailed': 'The folder couldn’t be shown in the {fileManager}.',
  'git.worktree.removeFailed': 'The copy couldn’t be removed.',
  // What a removal says: the folder is in the Trash, and what became of the branch (IDE-194).
  'git.worktree.removed': 'Copy “{name}” is in the Trash.',
  'git.worktree.removedBranchDeleted': 'Copy “{name}” is in the Trash. Branch {branch} is deleted.',
  'git.worktree.removedBranchStays': 'Copy “{name}” is in the Trash. Branch {branch} stays.',

  // --- Disk space ---------------------------------------------------------------------------
  'git.size.pending': 'measuring …',
  'git.size.missing': 'not found',
  'git.size.timeout': 'too slow',
  'git.size.unavailable': 'du is missing',
  'git.size.unverified': 'not checked',
  'git.size.total': '{size} used',
  'git.size.totalWithout': {
    one: '{size} used (excluding {count} copy)',
    other: '{size} used (excluding {count} copies)',
  },
  'git.size.ageJustNow': 'just now',
  'git.size.ageMinutes': '{count} min ago',
  'git.size.ageHours': '{count} h ago',
  'git.size.ageDays': '{count} d ago',

  // --- Main process: what git did not say itself ---------------------------------------------
  'git.main.noRepository': 'There is no Git repository here.',
  'git.main.timeout': 'git didn’t respond in time.',
  'git.main.tooLarge': 'git produced more output than Endurance can process.',
  'git.main.exited': 'git exited with an error.',
  'git.main.killed': 'git was ended from outside, for example because the system ran out of memory.',
  'git.main.folderMismatch': 'The working directory of the repository doesn’t match the project folder.',
  'git.main.projectUnreachable': 'The project folder isn’t reachable.',
  'git.main.headUnreadable': 'HEAD couldn’t be read.',
  'git.main.discardCancelled': 'The operation was cancelled.',
  'git.main.indexCancelled': 'The operation was cancelled before the index was updated.',
  'git.main.indexNotReplaced': 'The index couldn’t be replaced.',
  'git.main.gitignoreNotFile': 'The .gitignore isn’t a regular file.',
  'git.main.commitMissing': 'This commit doesn’t exist.',
  'git.main.objectMissing': 'Git doesn’t have an object of this commit, for example in a partial clone.',
  'git.main.commitGone': 'This commit is gone.',
  'git.main.commitTooBig': 'This commit has too many changes to list them.',
  'git.main.parentMissing':
    'The parent of this commit is missing from this repository, for example in a shallow clone.',

  // The name of a new branch.
  'git.main.branch.empty': 'Please enter a name.',
  'git.main.branch.dash': 'Branch names can’t start with “-”.',
  'git.main.branch.control': 'The name contains characters that aren’t allowed.',
  'git.main.branch.impossible': 'This name isn’t possible.',
  'git.main.branch.unchecked': 'git couldn’t check the name.',
  'git.main.branch.invalid':
    'That isn’t a valid branch name. Not allowed are, among others, spaces, “..”, “~”, “^”, “:”, “?”, “*”, “[”, “\\” and a period or “.lock” at the end.',

  // The copies (worktrees) of a repository.
  'git.main.worktree.noRepository': 'The project has no Git repository.',
  'git.main.worktree.notListed': 'This copy isn’t (or is no longer) part of the project’s repository.',
  'git.main.worktree.alreadyOpen': 'The project is already open in this copy.',
  'git.main.worktree.folderGone': 'The folder {folder} is gone.',
  'git.main.worktree.notOpened': 'The folder {folder} couldn’t be opened.',
  'git.main.worktree.notVerified':
    'The folder {folder} is named in the project’s Git data but doesn’t point back to this repository. Open it with “Open folder” if you mean it.',

  // Merging the branch of a session's copy back (IDE-194).
  'git.main.copyMerge.noRepository': 'The project has no Git repository.',
  'git.main.copyMerge.unknownCopy': 'The copy “{name}” doesn’t belong to this project.',
  'git.main.copyMerge.noTarget':
    'Which branch the copy “{name}” was made from isn’t recorded. Merge its branch in the terminal.',
  'git.main.copyMerge.inProgress':
    'A merge, rebase or the like is going on in the project. End it first, in the change list or in the terminal.',
  'git.main.copyMerge.wrongBranch':
    '“{target}” isn’t checked out in the project. Switch to it to merge “{branch}”.',
  'git.main.copyMerge.alreadyMerged': 'Branch “{branch}” is in “{target}” already.',
  'git.main.copyMerge.branchGone': 'Branch “{branch}” or “{target}” is gone.',
  'git.main.copyMerge.failed':
    'git refused to merge “{branch}” into “{target}”; nothing was changed.\n{detail}',
  'git.main.copyMerge.unavailable': 'The project can’t be reached right now.',

  // The question before something is discarded (native dialog).
  'git.main.discard.confirm': 'Discard',
  'git.main.discard.cancel': 'Cancel',
  'git.main.discard.restore.title': 'Discard changes to “{name}”?',
  'git.main.discard.restore.detail':
    '{path}\n\nThe file as it is now goes to the Trash and can be taken back from there. Then it is reset to the state of the last commit. Anything that was only staged is lost, and that can’t be undone.',
  'git.main.discard.undelete.title': 'Discard deletion of “{name}”?',
  'git.main.discard.undelete.detail':
    '{path}\n\nThe file will be restored from the last commit. Staged changes to it will be lost.',
  'git.main.discard.replace.title': 'Discard changes to “{name}”?',
  'git.main.discard.replace.detail':
    '{path}\n\nThe file that is there now goes to the Trash. Then the state of the last commit is restored.',
  'git.main.discard.trash.title': 'Discard new file “{name}”?',
  'git.main.discard.trash.detail':
    '{path}\n\nThe file goes to the Trash and can be restored from there.',
  'git.main.discard.unstage.title': 'Discard staging of “{name}”?',
  'git.main.discard.unstage.detail':
    '{path}\n\nThe file was staged and then deleted. The staged content will be discarded. This can’t be undone.',
  'git.main.discard.rename.title': 'Discard rename to “{name}”?',
  'git.main.discard.rename.detail':
    '{originalPath} → {path}\n\n“{originalPath}” will be restored from the last commit. What is at the new name goes to the Trash with all its changes.',

  // Discarding a folder or a selection: one question for all of it (native dialog).
  'git.main.discardMany.title': { one: 'Discard {count} file?', other: 'Discard {count} files?' },
  'git.main.discardMany.more': 'and {count} more',
  'git.main.discardMany.trashed': {
    one: 'The changed content of {count} file goes to the Trash and can be taken back from there.',
    other: 'The changed content of {count} files goes to the Trash and can be taken back from there.',
  },
  'git.main.discardMany.lost': {
    one: '{count} file loses a state that the Trash does not take (such as a staged change without a file).',
    other:
      '{count} files lose a state that the Trash does not take (such as a staged change without a file).',
  },

  // Conflicts: marking a file as resolved, and ending a merge or rebase (native dialog).
  'git.main.activity.merge': 'merge',
  'git.main.activity.rebase': 'rebase',
  'git.main.activity.cherryPick': 'cherry-pick',
  'git.main.activity.revert': 'revert',
  'git.main.activity.am': 'git am',
  'git.main.conflict.resolve.title': 'Mark “{name}” as resolved?',
  'git.main.conflict.resolve.detail':
    '{path}\n\nThe file still has conflict markers (<<<<<<<, =======, >>>>>>>). If you mark it as resolved, they go into the next commit as they are.',
  'git.main.conflict.resolve.confirm': 'Mark as resolved anyway',
  'git.main.conflict.resolve.cancel': 'Cancel',
  'git.main.conflict.abort.title': 'Abort the {what}?',
  'git.main.conflict.abort.detail':
    'Everything that the {what} has done so far is lost, including the conflicts that you have resolved already. The branch is then as it was before the {what}; changes that were parked meanwhile come back. This can’t be undone.',
  'git.main.conflict.abort.confirm': 'Abort the {what}',
  'git.main.conflict.abort.keep': 'Keep going',
  'git.main.conflict.nothingToAbort': 'Nothing is going on that could be aborted.',
  'git.main.conflict.abortChanged':
    'Something else is going on now: the {what}. Nothing was aborted.',
}
