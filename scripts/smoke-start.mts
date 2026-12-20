// Starts a package that is about to be shipped, on a data folder of its own, and requires that it
// is still running after some seconds (IDE-200). A module missing from the package, a wrong
// integrity hash of app.asar or a signature the system rejects all end the program at the start,
// and only show here: the tests run against the unpackaged app.
// Usage: node scripts/smoke-start.mts <seconds> <program> [arguments…]
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface SmokeOptions {
  /** How long the program has to live. */
  seconds: number
}

/** Ends the program and what it started: a Windows process tree, a POSIX process group. */
function stop(pid: number): void {
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
    } else {
      process.kill(-pid, 'SIGKILL')
    }
  } catch {
    // Already gone.
  }
}

/** Resolves when the program lived `seconds`, rejects with its exit code and output if it did not. */
export async function smokeStart(command: string, args: string[], { seconds }: SmokeOptions): Promise<void> {
  const data = mkdtempSync(join(tmpdir(), 'endurance-smoke-'))
  let output = ''
  const child = spawn(command, args, {
    env: { ...process.env, ENDURANCE_USER_DATA: data },
    // A group of its own, so that the helpers of an Electron app go with it.
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const collect = (chunk: Buffer): void => {
    output = (output + chunk.toString()).slice(-4000)
  }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)

  try {
    await new Promise<void>((done, fail) => {
      const timer = setTimeout(done, seconds * 1000)
      child.once('error', (error) => {
        clearTimeout(timer)
        fail(error)
      })
      child.once('exit', (code, signal) => {
        clearTimeout(timer)
        fail(new Error(`${command} ended with code ${code ?? signal} within ${seconds} s. Output:\n${output}`))
      })
    })
  } finally {
    if (child.pid !== undefined) stop(child.pid)
    rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

if (import.meta.main) {
  const [seconds, command, ...args] = process.argv.slice(2)
  if (!seconds || !command || Number.isNaN(Number(seconds))) {
    console.error('Usage: node scripts/smoke-start.mts <seconds> <program> [arguments…]')
    process.exit(2)
  }
  try {
    await smokeStart(command, args, { seconds: Number(seconds) })
    console.log(`${command} was still running after ${seconds} s.`)
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
