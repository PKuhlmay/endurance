/** Output on its way to the UI: collected into larger pieces, and held back if the UI lags. */

export interface FlowLimits {
  /** Characters that may be unprocessed before the program is paused. */
  pauseAbove: number
  /** The program goes on once fewer than these are unprocessed. */
  resumeBelow: number
  /** A piece of this size is sent at once. */
  pieceSize: number
  /** How long smaller output waits for more. */
  delayMs: number
}

export const flowLimits: FlowLimits = {
  pauseAbove: 256 * 1024,
  resumeBelow: 64 * 1024,
  pieceSize: 64 * 1024,
  delayMs: 4,
}

export interface OutputTarget {
  send(data: string): void
  pause(): void
  resume(): void
}

export interface OutputPipe {
  push(data: string): void
  /** The UI has processed this many characters. */
  acknowledge(length: number): void
  /** Sends what is waiting. */
  flush(): void
  /** Drops what is waiting; nothing is sent any more. */
  dispose(): void
}

export function createOutputPipe(target: OutputTarget, limits: FlowLimits = flowLimits): OutputPipe {
  let waiting = ''
  /** Sent, and not yet processed by the UI. */
  let unprocessed = 0
  let paused = false
  let disposed = false
  let timer: NodeJS.Timeout | null = null

  function stopTimer(): void {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  function flush(): void {
    stopTimer()
    if (disposed || waiting === '') return
    const piece = waiting
    waiting = ''
    unprocessed += piece.length
    target.send(piece)
  }

  return {
    push(data) {
      if (disposed) return
      waiting += data
      if (!paused && unprocessed + waiting.length > limits.pauseAbove) {
        paused = true
        target.pause()
      }
      if (waiting.length >= limits.pieceSize) flush()
      else timer ??= setTimeout(flush, limits.delayMs)
    },
    acknowledge(length) {
      unprocessed = Math.max(0, unprocessed - length)
      if (!disposed && paused && unprocessed + waiting.length < limits.resumeBelow) {
        paused = false
        target.resume()
      }
    },
    flush,
    dispose() {
      disposed = true
      waiting = ''
      stopTimer()
    },
  }
}
