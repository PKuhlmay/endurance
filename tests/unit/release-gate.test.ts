import { describe, expect, it } from 'vitest'
import { ciVerdict, type CiRun } from '../../scripts/release-gate.mts'

const run = (patch: Partial<CiRun>): CiRun => ({
  databaseId: 1,
  status: 'completed',
  conclusion: 'success',
  event: 'push',
  createdAt: '2026-12-14T10:00:00Z',
  ...patch,
})

describe('the CI check before a release is built (IDE-199)', () => {
  it('stops when CI never ran for the commit', () => {
    const verdict = ciVerdict([])
    expect(verdict.ok).toBe(false)
    expect(verdict.reason).toMatch(/no run of ci\.yml/i)
  })

  it('goes on when the newest run of the commit succeeded', () => {
    expect(ciVerdict([run({})]).ok).toBe(true)
  })

  it('stops when the newest run failed, even if an older one succeeded', () => {
    const verdict = ciVerdict([
      run({ databaseId: 1, createdAt: '2026-12-14T10:00:00Z' }),
      run({ databaseId: 2, createdAt: '2026-12-14T11:00:00Z', conclusion: 'failure' }),
    ])
    expect(verdict.ok).toBe(false)
    expect(verdict.reason).toMatch(/failure/)
  })

  it('stops while CI of the commit is still running, which is how 1.8.0 was tagged', () => {
    const verdict = ciVerdict([run({ status: 'in_progress', conclusion: null })])
    expect(verdict.ok).toBe(false)
    expect(verdict.reason).toMatch(/still running/i)
  })

  it('stops for a run that was cancelled', () => {
    expect(ciVerdict([run({ conclusion: 'cancelled' })]).ok).toBe(false)
  })

  it('does not count a manual run, which may have run only some of the specs', () => {
    const verdict = ciVerdict([run({ event: 'workflow_dispatch' })])
    expect(verdict.ok).toBe(false)
    expect(verdict.reason).toMatch(/no run of ci\.yml/i)
  })
})
