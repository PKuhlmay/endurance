import { app } from 'electron'
import { usageChannels } from '../../shared/usage'
import type { RegisterDomain } from '../domain'
import { getUserEnvironment } from '../environment'
import { createTreeSampler, systemSources } from './sample'
import { createUsageService } from './service'

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'

/** Memory and CPU of the whole app: its process tree, sampled while the page is visible. */
export const registerUsageIpc: RegisterDomain = ({ ipc, send }) => {
  let sampler: ReturnType<typeof createTreeSampler> | null = null
  const service = createUsageService({
    sample: async () => {
      sampler ??= createTreeSampler(systemSources((await getUserEnvironment()).env, process.platform), {
        rootPid: process.pid,
        footprintEveryMs: 10_000,
      })
      return sampler()
    },
    publish: (usage) => send(usageChannels.changed, usage),
    intervalMs: 2000,
  })
  ipc.on(usageChannels.watch, [isBoolean], (active) => service.watch(active))
  app.on('will-quit', service.dispose)
}
