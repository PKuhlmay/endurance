// The first step of a release (IDE-199): the commit that a tag names has to have a green run of
// ci.yml. Run by the `check` job of release.yml with a token that may read workflow runs; it
// asks GitHub for the runs of the commit and exits with 1 and a message unless the newest one
// succeeded. A tag that is set while CI of the commit is still going stops here too: run the
// release again once CI is green.
import { execFileSync } from 'node:child_process'

export interface CiRun {
  databaseId: number
  /** `queued`, `in_progress` or `completed`. */
  status: string
  /** Set once the run is completed: `success`, `failure`, `cancelled`, … */
  conclusion: string | null
  event: string
  createdAt: string
}

/** A manual run may be a filtered one (`e2e_filter`), so it says nothing about the commit. */
const countsForRelease = (run: CiRun): boolean => run.event !== 'workflow_dispatch'

export function ciVerdict(runs: CiRun[]): { ok: boolean; reason: string } {
  const newest = runs
    .filter(countsForRelease)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  if (!newest) {
    return { ok: false, reason: 'There is no run of ci.yml for this commit. Push it to main and wait for CI.' }
  }
  if (newest.status !== 'completed') {
    return { ok: false, reason: `CI of this commit is still running (run ${newest.databaseId}). Release again once it is green.` }
  }
  if (newest.conclusion !== 'success') {
    return { ok: false, reason: `CI of this commit ended with ${newest.conclusion ?? 'no result'} (run ${newest.databaseId}).` }
  }
  return { ok: true, reason: `CI is green for this commit (run ${newest.databaseId}).` }
}

function fetchRuns(repository: string, sha: string): CiRun[] {
  const output = execFileSync(
    'gh',
    [
      'run', 'list',
      '--repo', repository,
      '--workflow', 'ci.yml',
      '--commit', sha,
      '--limit', '50',
      '--json', 'databaseId,status,conclusion,event,createdAt',
    ],
    { encoding: 'utf8' },
  )
  return JSON.parse(output) as CiRun[]
}

if (import.meta.main) {
  const repository = process.env['GITHUB_REPOSITORY']
  const sha = process.env['GITHUB_SHA']
  if (!repository || !sha) {
    console.error('::error::GITHUB_REPOSITORY and GITHUB_SHA are needed.')
    process.exit(1)
  }
  const verdict = ciVerdict(fetchRuns(repository, sha))
  if (!verdict.ok) {
    console.error(`::error::${verdict.reason}`)
    process.exit(1)
  }
  console.log(verdict.reason)
}
