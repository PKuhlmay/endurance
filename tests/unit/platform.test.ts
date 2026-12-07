import { describe, expect, it } from 'vitest'
import { buildHookCommand } from '../../src/main/claude/status/hook-settings'
import { fallbackEnv } from '../../src/main/environment/shell-env'
import { textconvOverrides } from '../../src/main/git/blame'
import { defaultShell } from '../../src/main/platform'
import { parseSmapsRollup } from '../../src/main/usage/footprint'
import { processName } from '../../src/main/usage/names'
import { parseProcessTable, summarizeTree } from '../../src/main/usage/processes'

describe('the shell a user without one gets', () => {
  it('is zsh on a Mac and bash elsewhere', () => {
    expect(defaultShell('darwin')).toBe('/bin/zsh')
    expect(defaultShell('linux')).toBe('/bin/bash')
  })
})

describe('the fallback environment on Linux', () => {
  it('has no Homebrew folders', () => {
    const env = fallbackEnv({ PATH: '/usr/local/bin:/usr/bin' }, '/home/me', 'linux')
    expect(env.PATH).toBe('/home/me/.local/bin:/usr/local/bin:/usr/bin')
  })

  it('still adds them on a Mac', () => {
    const env = fallbackEnv({ PATH: '/usr/bin' }, '/Users/me', 'darwin')
    expect(env.PATH).toBe('/Users/me/.local/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin')
  })
})

describe('programs found by the PATH', () => {
  it('posts the hook with the curl of the PATH, not one at a fixed place', () => {
    expect(buildHookCommand('/tmp/a.curl').startsWith('curl -q --silent')).toBe(true)
  })

  it('reads blame through the cat of the PATH', () => {
    expect(textconvOverrides('diff.pdf.textconv\0')).toEqual([['diff.pdf.textconv', 'cat']])
  })
})

// `ps -ww -A -o pid=,ppid=,rss=,pcpu=,command=` of procps, as Linux prints it.
const linuxPs = `
    1     0  11520  0.0 /sbin/init
 5000  4990 151040  2.5 /opt/Endurance/endurance --no-sandbox
 5010  5000  60212  0.3 /opt/Endurance/endurance --type=zygote --no-zygote-sandbox
 5030  5000 121004  1.0 /opt/Endurance/endurance --type=renderer --lang=de-DE --enable-crash-reporter
 5040  5000  80000  0.0 /bin/bash -l -i
 5050  5000   3100  0.0 ps -ww -A -o pid=,ppid=,rss=,pcpu=,command=
`

describe('the process table of Linux', () => {
  it('reads every row, with the rss in KB', () => {
    const rows = parseProcessTable(linuxPs)
    expect(rows).toHaveLength(6)
    expect(rows[1]).toMatchObject({ pid: 5000, ppid: 4990, rssKb: 151040, cpuPercent: 2.5 })
  })

  it('tells Electron helpers from programs without an app bundle', () => {
    const usage = summarizeTree(parseProcessTable(linuxPs), 5000, 5050)
    expect(usage.main.processes).toBe(1)
    expect(usage.electron.processes).toBe(2)
    expect(usage.programs.processes).toBe(1)
    expect(usage.total.memoryBytes).toBe((151040 + 60212 + 121004 + 80000) * 1024)
    expect(usage.memoryBasis).toBe('rss')
  })

  it('names a helper by its type', () => {
    expect(processName('/opt/Endurance/endurance --type=renderer --lang=de-DE', false)).toBe(
      'Fenster (Renderer)',
    )
    expect(processName('/opt/Endurance/endurance --type=gpu-process', false)).toBe('Grafik (GPU)')
  })
})

describe('the memory of a process on Linux', () => {
  const rollup = [
    '55d1a8e00000-7ffd5b5ff000 ---p 00000000 00:00 0                          [rollup]',
    'Rss:               52428 kB',
    'Pss:               31000 kB',
    'Pss_Anon:          20000 kB',
    'Shared_Clean:      18000 kB',
  ].join('\n')

  it('is the proportional set size of smaps_rollup, in bytes', () => {
    expect(parseSmapsRollup(rollup)).toBe(31000 * 1024)
  })

  it('is unknown for a text without it', () => {
    expect(parseSmapsRollup('')).toBeNull()
    expect(parseSmapsRollup('Rss: 1 kB\n')).toBeNull()
  })
})
