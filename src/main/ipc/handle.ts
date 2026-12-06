import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent } from 'electron'

export type Guard<T> = (value: unknown) => value is T
/** One guard per argument. */
export type Guards<Args extends unknown[]> = { [K in keyof Args]: Guard<Args[K]> }

export interface IpcRegistrar {
  /**
   * Registers a request/response channel. The handler only runs for a trusted sender and for
   * exactly as many arguments as there are guards, each accepted by its guard. Otherwise the
   * call rejects in the renderer.
   */
  handle<Args extends unknown[], Result>(
    channel: string,
    guards: [...Guards<Args>],
    handler: (...args: Args) => Result | Promise<Result>,
  ): void
  /**
   * Registers a one-way message from the UI, with the same checks of sender and arguments.
   * There is no answer: a message that fails them is dropped and logged.
   */
  on<Args extends unknown[]>(
    channel: string,
    guards: [...Guards<Args>],
    listener: (...args: Args) => void,
  ): void
}

/** Narrows the arguments to what the guards accept: exactly one per guard. */
function argumentCheck<Args extends unknown[]>(
  guards: [...Guards<Args>],
): (args: unknown[]) => args is Args {
  const checks = guards as readonly Guard<unknown>[]
  return (args: unknown[]): args is Args =>
    args.length === checks.length && checks.every((guard, index) => guard(args[index]))
}

export function createIpcRegistrar(
  ipcMain: Pick<IpcMain, 'handle' | 'on'>,
  isTrusted: (event: IpcMainInvokeEvent | IpcMainEvent) => boolean,
): IpcRegistrar {
  return {
    handle<Args extends unknown[], Result>(
      channel: string,
      guards: [...Guards<Args>],
      handler: (...args: Args) => Result | Promise<Result>,
    ): void {
      const isValid = argumentCheck<Args>(guards)
      ipcMain.handle(channel, (event, ...args: unknown[]) => {
        if (!isTrusted(event)) throw new Error(`Blocked IPC call ${channel}: untrusted sender`)
        if (!isValid(args)) throw new Error(`Blocked IPC call ${channel}: invalid arguments`)
        return handler(...args)
      })
    },
    on<Args extends unknown[]>(
      channel: string,
      guards: [...Guards<Args>],
      listener: (...args: Args) => void,
    ): void {
      const isValid = argumentCheck<Args>(guards)
      ipcMain.on(channel, (event, ...args: unknown[]) => {
        if (!isTrusted(event)) console.warn(`Blocked IPC message ${channel}: untrusted sender`)
        else if (!isValid(args)) console.warn(`Blocked IPC message ${channel}: invalid arguments`)
        else listener(...args)
      })
    },
  }
}
