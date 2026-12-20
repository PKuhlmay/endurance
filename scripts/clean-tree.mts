// A build that is signed with a Developer ID has to be the build of a commit (IDE-204): with a
// changed file in the checkout, nobody can say afterwards what was signed and sent to Apple.
// Untracked files do not count (the artifact folders of a CI job are untracked); a folder that
// is not a git checkout, or no git, has nothing to compare with and passes.
import { execFileSync } from 'node:child_process'

/** Throws, naming the files, if a file that git knows is changed or staged in `folder`. */
export function requireCleanTree(folder: string, env: NodeJS.ProcessEnv): void {
  let changed: string
  try {
    changed = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
      cwd: folder,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return
  }
  if (changed !== '') {
    throw new Error(
      `A build that is signed with a Developer ID has to come from a clean checkout, but git sees changes:\n${changed}\nCommit or discard them first.`,
    )
  }
}
