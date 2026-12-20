/** The hooks of each session: its endpoint, and the files that claude and curl read. */
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { currentPlatform } from '../../platform'
import type { HookReceiver } from './hook-receiver'
import { buildCurlConfig, buildHookSettings } from './hook-settings'

export interface SessionHooks {
  /** For `claude --settings`. */
  settingsFile: string
  /** Once claude has ended: removes the files and the endpoint. */
  release(): void
}

export interface HookService {
  /** Rejects if the endpoint or the files cannot be set up. */
  open(onPayload: (payload: unknown) => void): Promise<SessionHooks>
  /** Removes all files and stops listening, as far as that works without waiting. */
  dispose(): void
}

/** The folder of one run of the app: its process, and a part that no earlier run had. */
const runFolderName = /^(\d+)-[0-9a-f]{8}$/

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // There is such a process, of another user.
    return error instanceof Error && (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function remove(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true })
  } catch (error) {
    console.error(error)
  }
}

/** A folder that only the user can enter, also one that was there already. */
function privateFolder(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  chmodSync(path, 0o700)
}

/**
 * `folder` is for these files alone. It may be shared with other runs on the same data.
 * `findCurl` names the curl of the user's PATH by its place; the bare name if there is none.
 */
export function createHookService(
  folder: string,
  receiver: HookReceiver,
  findCurl: () => Promise<string> = async () => 'curl',
): HookService {
  let run: string | null = null

  function runFolder(): string {
    if (run === null) {
      privateFolder(folder)
      // What a run that crashed has left.
      for (const name of readdirSync(folder)) {
        const pid = runFolderName.exec(name)?.[1]
        if (pid !== undefined && !isRunning(Number(pid))) remove(join(folder, name))
      }
      run = join(folder, `${process.pid}-${randomBytes(4).toString('hex')}`)
    }
    privateFolder(run)
    return run
  }

  return {
    async open(onPayload) {
      const endpoint = await receiver.open(onPayload)
      const files: string[] = []
      const release = (): void => {
        endpoint.release()
        for (const file of files) remove(file)
      }
      try {
        const base = join(runFolder(), randomBytes(8).toString('hex'))
        const curlConfig = `${base}.curl`
        const settingsFile = `${base}.json`
        const write = (file: string, content: string): void => {
          files.push(file)
          writeFileSync(file, content, { mode: 0o600, flag: 'wx' })
        }
        write(curlConfig, buildCurlConfig(endpoint.url))
        const settings = buildHookSettings(
          curlConfig,
          currentPlatform(),
          process.env['SystemRoot'],
          await findCurl(),
        )
        write(settingsFile, JSON.stringify(settings))
        return { settingsFile, release }
      } catch (error) {
        release()
        throw error
      }
    },
    dispose() {
      if (run !== null) remove(run)
      run = null
      void receiver.close()
    },
  }
}
