/**
 * What a server may need done before its process starts, and while it runs, that the process
 * cannot do itself: the Swift server for an Xcode project (`xcode.ts`).
 */
import type { LocalizedText } from '../../shared/i18n'

/** What `prepare` found out; the manager keeps it for the life of the server. */
export interface Prepared {
  /** A sentence for the user while the server runs but cannot do everything; null if all is well. */
  notice: LocalizedText | null
  /** Set if the server has to start again when something on disk changes. */
  watch?: {
    /** The state on disk the server was started with. */
    initial: string | null
    /** The state on disk now. */
    read(): Promise<string | null>
    /** The notice that fits a state. */
    noticeFor(state: string | null): LocalizedText | null
  }
}

/** A start that cannot work here, with the sentence for the user next to the log text. */
export class LanguageSetupError extends Error {
  constructor(
    message: string,
    readonly notice: LocalizedText,
  ) {
    super(message)
    this.name = 'LanguageSetupError'
  }
}

export interface StateWatch {
  stop(): void
}

export interface StateWatchOptions {
  initial: string | null
  read(): Promise<string | null>
  /** Called once per change, after the state has held still for one `intervalMs`. */
  onChange(state: string | null): void
  intervalMs: number
}

/**
 * Looks at a state on disk every `intervalMs` and reports a change once the state has stopped
 * changing: the next look finds what the last one found. A build that is still writing is not
 * reported half way.
 */
export function watchState(options: StateWatchOptions): StateWatch {
  const { read, onChange, intervalMs } = options
  /** What the owner of the watch knows. */
  let reported = options.initial
  /** What the last look found. */
  let last = options.initial
  let looking = false
  const timer = setInterval(() => {
    if (looking) return
    looking = true
    read()
      .then((state) => {
        if (state !== last) {
          last = state
          return
        }
        if (state !== reported) {
          reported = state
          onChange(state)
        }
      })
      .catch(() => undefined)
      .finally(() => {
        looking = false
      })
  }, intervalMs)
  timer.unref()
  return { stop: () => clearInterval(timer) }
}
