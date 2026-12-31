/** What runs in the terminals, the scripts and the Claude sessions, and stopping it (IDE-206). */
import { app, shell, type MessageBoxOptions } from 'electron'
import { processesChannels, type RunningProcess } from '../../shared/processes'
import type { MainContext } from '../domain'
import { externalOpener } from '../files/system'
import { t } from '../i18n'
import { showQuestion } from '../native-dialog'
import { currentPlatform } from '../platform'
import type { TerminalHost } from '../terminal'
import { isHiddenTestRun } from '../window/test-run'
import { createProcessesService } from './service'
import { systemFor } from './system'

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isString = (value: unknown): value is string => typeof value === 'string'
const isPort = (value: unknown): value is number => Number.isInteger(value)

/** A native dialog grows with its text: so many are named, the others are counted. */
const namedProcesses = 10

/** The question before everything is stopped; the second button goes ahead. */
export function stopAllQuestion(
  running: readonly Pick<RunningProcess, 'name' | 'projectId'>[],
  projectName: (id: string) => string,
): MessageBoxOptions {
  const lines = running
    .slice(0, namedProcesses)
    .map(({ name, projectId }) => t('processes.main.named', { name, project: projectName(projectId) }))
  const more = running.length - namedProcesses
  if (more > 0) lines.push(t('processes.main.more', { count: more }))
  return {
    type: 'warning',
    message: t('processes.main.question', { count: running.length }),
    detail: lines.join('\n'),
    buttons: [t('common.cancel'), t('processes.stopAll')],
    defaultId: 0,
    cancelId: 0,
  }
}

export function registerProcessesIpc(
  { ipc, send, projects, window }: MainContext,
  terminals: Pick<TerminalHost, 'runningTerminals'>,
): void {
  const service = createProcessesService({
    ...systemFor(currentPlatform()),
    terminals: () => terminals.runningTerminals(),
    projects: () => projects.list().map((project) => project.id),
    publish: (processes) => send(processesChannels.changed, processes),
    ownPid: process.pid,
  })
  const openExternal = externalOpener(isHiddenTestRun(app, process.env), (url) =>
    shell.openExternal(url),
  )

  ipc.on(processesChannels.watch, [isBoolean], (active) => service.watch(active))
  ipc.on(processesChannels.detail, [isBoolean], (open) => service.detail(open))
  ipc.handle(processesChannels.stop, [isString, isBoolean], (id, force) => service.stop(id, force))
  ipc.handle(processesChannels.stopAll, [], async () => {
    const running = service.list().filter(({ state }) => state === 'running')
    const shown = window()
    if (running.length === 0 || !shown) return false
    const projectName = (id: string): string =>
      projects.list().find((project) => project.id === id)?.name ?? ''
    const { response } = await showQuestion(shown, stopAllQuestion(running, projectName))
    if (response !== 1) return false
    await Promise.all(running.map(({ id }) => service.stop(id, false)))
    return true
  })
  ipc.on(processesChannels.openPort, [isString, isPort], (id, port) => {
    const url = service.portUrl(id, port)
    if (url !== null) openExternal(url).catch((error: unknown) => console.error('[processes]', error))
  })
  app.on('will-quit', service.dispose)
}
