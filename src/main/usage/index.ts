import { app } from 'electron'
import { usageChannels } from '../../shared/usage'
import type { RegisterDomain } from '../domain'
import { getUserEnvironment } from '../environment'
import { serverNamePrefix } from '../language/server-process'
import { createTreeSampler, systemSources } from './sample'
import { createUsageService } from './service'

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'

/** The running language servers by pid: utility processes with the name that `UtilityServer` gave them. */
function languageServers(): Map<number, string> {
  const servers = new Map<number, string>()
  for (const { pid, name } of app.getAppMetrics()) {
    if (name?.startsWith(serverNamePrefix)) servers.set(pid, name.slice(serverNamePrefix.length))
  }
  return servers
}

/**
 * Memory and CPU of the whole app: its process tree, sampled while the page is visible. With the
 * popover closed only the status bar reads it, and that needs less (IDE-181): a sample every five
 * seconds, and the footprints, which cost 15 ms of CPU per process, once a minute.
 */
export const registerUsageIpc: RegisterDomain = ({ ipc, send }) => {
  let sampler: ReturnType<typeof createTreeSampler> | null = null
  const service = createUsageService({
    sample: async (detailed) => {
      sampler ??= createTreeSampler(systemSources((await getUserEnvironment()).env, process.platform), {
        rootPid: process.pid,
        footprintEveryMs: 10_000,
        idleFootprintEveryMs: 60_000,
        servers: languageServers,
      })
      return sampler(detailed)
    },
    publish: (usage) => send(usageChannels.changed, usage),
    intervalMs: 2000,
    idleIntervalMs: 5000,
  })
  ipc.on(usageChannels.watch, [isBoolean], (active) => service.watch(active))
  ipc.on(usageChannels.detail, [isBoolean], (open) => service.detail(open))
  app.on('will-quit', service.dispose)
}
