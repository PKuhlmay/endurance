import { describe, expect, it } from 'vitest'
import { foregroundJob } from '../../src/main/terminal/processes'
import { parseWindowsProcesses } from '../../src/main/terminal/windows-processes'

/** `Get-CimInstance Win32_Process` as JSON, cut down to a terminal with a job and an idle one. */
const listed = JSON.stringify([
  { ProcessId: 100, ParentProcessId: 4, Name: 'pwsh.exe' },
  { ProcessId: 101, ParentProcessId: 100, Name: 'conhost.exe' },
  { ProcessId: 102, ParentProcessId: 100, Name: 'node.exe' },
  { ProcessId: 200, ParentProcessId: 4, Name: 'powershell.exe' },
  { ProcessId: 201, ParentProcessId: 200, Name: 'conhost.exe' },
])

describe('the processes of a terminal on Windows', () => {
  it('name the program that the shell runs, not the console host', () => {
    const rows = parseWindowsProcesses(listed)

    expect(foregroundJob(rows, 100)).toBe('node')
    expect(foregroundJob(rows, 200)).toBeNull()
  })

  it('read a single process, which is not wrapped in a list, and nothing from other text', () => {
    expect(parseWindowsProcesses(JSON.stringify({ ProcessId: 7, ParentProcessId: 1, Name: 'a.exe' }))).toHaveLength(1)
    expect(parseWindowsProcesses('Get-CimInstance : denied')).toEqual([])
  })
})
