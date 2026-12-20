import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { smokeStart } from '../../scripts/smoke-start.mts'

// A plain Node process stands in for the packaged app.
describe('starting a package and letting it live (IDE-200)', () => {
  let work = ''
  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'endurance-smoke-'))
  })
  afterEach(() => rmSync(work, { recursive: true, force: true }))

  it('passes when the program is still running after the time', async () => {
    await expect(
      smokeStart(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { seconds: 1 }),
    ).resolves.toBeUndefined()
  })

  it('fails with the exit code and the output when the program ends early', async () => {
    const crash = 'console.error("Error: Cannot find module x"); process.exit(3)'
    await expect(smokeStart(process.execPath, ['-e', crash], { seconds: 5 })).rejects.toThrow(
      /ended with code 3 .*Cannot find module x/s,
    )
  })

  it('runs the program on a data folder of its own that is gone afterwards', async () => {
    const report = join(work, 'folder.txt')
    const program = `require('fs').writeFileSync(${JSON.stringify(report)}, process.env.ENDURANCE_USER_DATA ?? ''); setInterval(() => {}, 1000)`
    await smokeStart(process.execPath, ['-e', program], { seconds: 1 })
    const folder = readFileSync(report, 'utf8')
    expect(folder).not.toBe('')
    expect(isAbsolute(folder)).toBe(true)
    expect(existsSync(folder)).toBe(false)
  })

  it('stops the program after the check', async () => {
    const pidFile = join(work, 'pid.txt')
    const program = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`
    await smokeStart(process.execPath, ['-e', program], { seconds: 1 })
    const pid = Number(readFileSync(pidFile, 'utf8'))
    await new Promise((done) => setTimeout(done, 300))
    expect(() => process.kill(pid, 0)).toThrow()
  })

})
