import { execFileSync } from 'node:child_process'

export interface TableRow {
  pid: number
  ppid: number
  command: string
}

/**
 * Every process with its command, and the environment after it. The language servers run in
 * utility processes (IDE-140), whose command line does not name the script; what does is the
 * variable `ENDURANCE_LANGUAGE_SERVER` of their environment, which `ps` lists on a Mac (`-E`) and
 * on Linux (`e`).
 */
export function processTable(): TableRow[] {
  const flags = process.platform === 'darwin' ? '-axEww' : 'axeww'
  return execFileSync('ps', [flags, '-o', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .flatMap((line): TableRow[] => {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
      return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] ?? '' }] : []
    })
}
