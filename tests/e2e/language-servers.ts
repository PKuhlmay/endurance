import type { ElectronApplication } from '@playwright/test'

/** The language servers that run in a utility process of the app, by their label (IDE-140). */
export type ServerName = 'typescript' | 'vue' | 'scss' | 'python'

const serverNames: readonly ServerName[] = ['typescript', 'vue', 'scss', 'python']

export interface RunningServer {
  name: ServerName
  pid: number
}

/**
 * The language servers that run now, from the app's own list of its processes. The process table
 * of the system does not tell them apart: their command line does not name the script, and on
 * Linux, where Chromium forks them from a process that waits for it, `ps` shows no environment
 * of theirs either.
 */
export async function runningServers(app: ElectronApplication): Promise<RunningServer[]> {
  const processes = await app.evaluate(({ app }) => app.getAppMetrics().map(({ name, pid }) => ({ name, pid })))
  return processes.flatMap(({ name, pid }) => {
    // The name that `UtilityServer` gives the process (`serverNamePrefix`).
    const server = serverNames.find((each) => name === `Endurance ${each}`)
    return server === undefined ? [] : [{ name: server, pid }]
  })
}

/** The process ids of one server: one per project that has it. */
export const serverPids = async (app: ElectronApplication, name: ServerName): Promise<number[]> =>
  (await runningServers(app)).filter((server) => server.name === name).map(({ pid }) => pid)

/** How many of one server run. */
export const serverCount = async (app: ElectronApplication, name: ServerName): Promise<number> =>
  (await serverPids(app, name)).length

/**
 * Ends a server the hard way, as a crash would, and tells which process it was. Without one it
 * throws: a signal to a process id of 0 would end the test run itself.
 */
export async function crashServer(app: ElectronApplication, name: ServerName): Promise<number> {
  const [pid] = await serverPids(app, name)
  if (pid === undefined) throw new Error(`No ${name} server runs.`)
  process.kill(pid, 'SIGKILL')
  return pid
}
