import type { Page } from '@playwright/test'
import {
  changes,
  checkbox,
  createRepository,
  expect,
  expectChanges,
  git,
  openFolders,
  test,
  write,
} from './git-fixtures'
import type { Endurance } from './harness'

const sample = {
  'a.txt': 'a\n',
  'b.txt': 'b\n',
  'sub/c.txt': 'c\n',
}

const pullButton = (page: Page) => page.getByTestId('git-pull')
const pushButton = (page: Page) => page.getByTestId('git-push')
const message = (page: Page) => page.getByTestId('sync-message')
const commitMessage = (page: Page) => page.getByRole('textbox', { name: 'Commit-Nachricht' })
const commitAndPushButton = (page: Page) =>
  changes(page).getByRole('button', { name: 'Commit und Push', exact: true })
const commitFailure = (page: Page) => changes(page).getByTestId('commit-failure')
const commitNotice = (page: Page) => changes(page).getByTestId('commit-notice')

/** A repository on `main` that follows a bare one, and a second clone where someone else works. */
function withRemote(endurance: Endurance, name = 'weather') {
  const root = createRepository(endurance, name, sample)
  const bare = endurance.createFolder(`${name}-origin.git`)
  git(bare, 'init', '--quiet', '--bare', '--initial-branch=main')
  git(root, 'remote', 'add', 'origin', bare)
  git(root, 'push', '--quiet', '--set-upstream', 'origin', 'main')
  git(root, 'config', 'pull.rebase', 'true')
  const clone = endurance.createFolder(`${name}-clone`)
  git(clone, 'clone', '--quiet', bare, '.')
  return {
    root,
    bare,
    /** Someone else commits to the server. */
    remoteCommit(path: string, content: string, subject = 'remote'): void {
      write(clone, path, content)
      git(clone, 'commit', '--quiet', '--all', '--message', subject)
      git(clone, 'push', '--quiet', 'origin', 'main')
    },
  }
}

function localCommit(root: string, path: string, content: string, subject = 'local'): void {
  write(root, path, content)
  git(root, 'commit', '--quiet', '--all', '--message', subject)
}

test('pushes the branch from the status bar and says so', async ({ endurance }) => {
  const { page, errors } = endurance
  const { root, bare } = withRemote(endurance)
  localCommit(root, 'a.txt', 'a pushed\n')
  await openFolders(endurance, root)

  await expect(pushButton(page)).toHaveText('1 zum Senden')
  await expect(pushButton(page)).toHaveAttribute('title', /1 Commit nach origin\/main/)
  await pushButton(page).click()

  await expect(message(page)).toContainText('Push abgeschlossen.')
  expect(git(bare, 'rev-parse', 'main')).toBe(git(root, 'rev-parse', 'HEAD'))
  // Nothing is left to send: the chip is gone, and "Synchron" stands in for it.
  await expect(pushButton(page)).toBeHidden()
  await expect(pullButton(page)).toHaveText('Synchron')
  expect(errors).toEqual([])
})

test('learns what is behind by itself, and pulls it with changes that are not committed', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const { root, remoteCommit } = withRemote(endurance)
  remoteCommit('b.txt', 'b remote\n')
  localCommit(root, 'sub/c.txt', 'c local\n')
  write(root, 'a.txt', 'a not committed\n')
  await openFolders(endurance, root)

  // Nobody has fetched: the quiet fetch at the start brings it in.
  await expect(pullButton(page)).toHaveText('1 zum Holen')
  await expectChanges(page, ['M a.txt'])
  await pullButton(page).click()

  await expect(message(page)).toContainText('Pull abgeschlossen.')
  // The commit that is still local remains to be pushed, so the push chip is there.
  await expect(pullButton(page)).toBeHidden()
  await expect(pushButton(page)).toHaveText('1 zum Senden')
  expect(git(root, 'log', '--format=%s', '-3')).toBe('local\nremote\ninit')
  // What was not committed is back, and still a change.
  await expectChanges(page, ['M a.txt'])
  expect(git(root, 'stash', 'list')).toBe('')
  expect(errors).toEqual([])
})

test('keeps a file unchecked that was unchecked before the pull', async ({ endurance }) => {
  const { page, errors } = endurance
  const { root, remoteCommit } = withRemote(endurance)
  remoteCommit('b.txt', 'b remote\n')
  write(root, 'a.txt', 'a edited\n')
  write(root, 'sub/c.txt', 'c edited\n')
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt', 'M c.txt sub'])
  await checkbox(page, 'a.txt').uncheck()
  await expectChanges(page, ['-M a.txt', 'M c.txt sub'])
  await expect(pullButton(page)).toHaveText('1 zum Holen')

  await pullButton(page).click()
  await expect(message(page)).toContainText('Pull abgeschlossen.')

  await expectChanges(page, ['-M a.txt', 'M c.txt sub'])
  expect(errors).toEqual([])
})

test('shows git\'s words when the server rejects the push, and changes nothing', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const { root, bare, remoteCommit } = withRemote(endurance)
  remoteCommit('b.txt', 'b remote\n')
  localCommit(root, 'a.txt', 'a local\n')
  const remote = git(bare, 'rev-parse', 'main')
  const local = git(root, 'rev-parse', 'HEAD')
  await openFolders(endurance, root)
  await expect(pullButton(page)).toHaveText('1 zum Holen')

  await pushButton(page).click()

  // The popover is hidden while it is empty, so it says its text through the announcer.
  const alert = message(page).getByTestId('commit-failure')
  await expect(alert).toContainText('Der Server hat den Push abgelehnt')
  await expect(alert).toContainText('„Pull“')
  await expect(message(page).getByTestId('notice-details')).toContainText('rejected')
  expect(git(bare, 'rev-parse', 'main')).toBe(remote)
  expect(git(root, 'rev-parse', 'HEAD')).toBe(local)
  // It stays until it is closed.
  await message(page).getByRole('button', { name: 'Hinweis ausblenden' }).click()
  await expect(message(page)).toBeHidden()
  expect(errors).toEqual([])
})

test('says clearly when a pull ends in a conflict, and leaves it to the terminal', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const { root, remoteCommit } = withRemote(endurance)
  remoteCommit('a.txt', 'a remote\n')
  localCommit(root, 'a.txt', 'a local\n')
  write(root, 'b.txt', 'b not committed\n')
  const local = git(root, 'rev-parse', 'HEAD')
  await openFolders(endurance, root)
  await expect(pullButton(page)).toHaveText('1 zum Holen')

  await pullButton(page).click()

  const alert = message(page).getByTestId('commit-failure')
  await expect(alert).toContainText('Konflikt')
  await expect(alert).toContainText('git rebase --continue')
  await expect(alert).toContainText('Knopf im Bereich „Änderungen“')
  await expect(message(page).getByTestId('notice-details')).toContainText('CONFLICT')

  // The terminal does the rest, and everything is as before.
  git(root, 'rebase', '--abort')
  expect(git(root, 'rev-parse', 'HEAD')).toBe(local)
  expect(git(root, 'status', '--porcelain')).toBe(' M b.txt')
  expect(git(root, 'stash', 'list')).toBe('')
  expect(errors).toEqual([])
})

test('creates a new branch on the server from the status bar, and follows it from then on', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const { root, bare } = withRemote(endurance)
  git(root, 'switch', '--quiet', '--create', 'feature/ide-56-new')
  localCommit(root, 'a.txt', 'a on the branch\n')
  await openFolders(endurance, root)

  await expect(pushButton(page)).toHaveText('Auf dem Server anlegen')
  await expect(pushButton(page)).toHaveAttribute('title', /Gegenstück auf dem Server/)
  // There is nothing on the server to pull from yet.
  await expect(pullButton(page)).toBeHidden()
  await pushButton(page).click()

  await expect(message(page)).toContainText('Der Zweig ist jetzt auf dem Server.')
  expect(git(bare, 'rev-parse', 'feature/ide-56-new')).toBe(git(root, 'rev-parse', 'HEAD'))
  expect(git(root, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe('origin/feature/ide-56-new')
  // Like any other branch with a counterpart now.
  await expect(pushButton(page)).toBeHidden()
  await expect(pullButton(page)).toHaveText('Synchron')
  await expect(pullButton(page)).toHaveAttribute('title', /von origin\/feature\/ide-56-new/)
  await expect(pullButton(page)).toBeEnabled()
  expect(errors).toEqual([])
})

test('creates the branch on the server after the commit, with "Commit und anlegen"', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const { root, bare } = withRemote(endurance)
  git(root, 'switch', '--quiet', '--create', 'feature/ide-56-new')
  write(root, 'a.txt', 'a edited\n')
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt'])

  await commitMessage(page).fill('Create it')
  await changes(page)
    .getByRole('button', { name: 'Commit und auf dem Server anlegen', exact: true })
    .click()

  await expect(commitNotice(page)).toContainText('Der Zweig ist jetzt auf dem Server.')
  expect(git(bare, 'log', '-1', '--format=%s', 'feature/ide-56-new')).toBe(
    'Create it',
  )
  await expect(pullButton(page)).toHaveText('Synchron')
  expect(errors).toEqual([])
})

test('explains that there is no server to create the branch on', async ({ endurance }) => {
  const { page, errors } = endurance
  const root = createRepository(endurance, 'weather', sample)
  await openFolders(endurance, root)

  await expect(pushButton(page)).toHaveText('Auf dem Server anlegen')
  await pushButton(page).click()

  await expect(message(page)).toContainText('noch keinen Server')
  await expect(pushButton(page)).toHaveText('Auf dem Server anlegen')
  expect(errors).toEqual([])
})

test('commits and pushes in one go', async ({ endurance }) => {
  const { page, errors } = endurance
  const { root, bare } = withRemote(endurance)
  git(root, 'switch', '--quiet', '--create', 'feature/ide-35-sync')
  git(root, 'push', '--quiet', '--set-upstream', 'origin', 'feature/ide-35-sync')
  write(root, 'a.txt', 'a edited\n')
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt'])

  await expect(commitAndPushButton(page)).toBeDisabled()
  await commitMessage(page).fill('Sync it')
  await expect(commitAndPushButton(page)).toBeEnabled()
  await commitAndPushButton(page).click()

  await expect(commitNotice(page)).toContainText('Push abgeschlossen.')
  await expect(commitNotice(page)).toContainText('erstellt')
  expect(git(bare, 'log', '-1', '--format=%s', 'feature/ide-35-sync')).toBe(
    'Sync it',
  )
  expect(git(root, 'status', '--porcelain')).toBe('')
  await expect(commitMessage(page)).toHaveValue('')
  expect(errors).toEqual([])
})

test('keeps the commit when the push fails, and says which of the two it was', async ({
  endurance,
}) => {
  const { page, errors } = endurance
  const { root, bare } = withRemote(endurance)
  // Nothing listens there: no network is used, and git fails at once.
  git(root, 'remote', 'set-url', 'origin', 'http://127.0.0.1:1/repo.git')
  write(root, 'a.txt', 'a edited\n')
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt'])
  // The quiet fetch of the start failed, and nobody was told.
  await expect(message(page)).toBeHidden()

  await commitMessage(page).fill('Sync it')
  await commitAndPushButton(page).click()

  await expect(commitFailure(page)).toContainText('Der Commit')
  await expect(commitFailure(page)).toContainText('ist da, aber der Push hat nicht geklappt')
  await expect(commitFailure(page)).toContainText('nicht erreichbar')
  await expect(commitMessage(page)).toHaveValue('')
  expect(git(root, 'log', '-1', '--format=%s')).toBe('Sync it')
  expect(git(bare, 'log', '-1', '--format=%s', 'main')).toBe('init')
  await expectChanges(page, [])
  // The commit stands, and the status bar says nothing a second time.
  await expect(message(page)).toBeHidden()
  expect(errors).toEqual([])
})

test('has nothing to push while no branch is checked out', async ({ endurance }) => {
  const { page, errors } = endurance
  const { root } = withRemote(endurance)
  git(root, 'switch', '--quiet', '--detach')
  write(root, 'a.txt', 'a edited\n')
  await openFolders(endurance, root)
  await expectChanges(page, ['M a.txt'])

  await expect(pushButton(page)).toBeHidden()
  await expect(pullButton(page)).toBeHidden()
  await commitMessage(page).fill('Detached')
  await expect(commitAndPushButton(page)).toBeDisabled()
  await expect(changes(page).getByTestId('commit-reason')).toHaveText(/nichts zu pushen/)
  expect(errors).toEqual([])
})
