/** Runs tasks with at most `max` of them at a time; the others wait in the order they came. */
export function createLimit(max: number): <Result>(task: () => Promise<Result>) => Promise<Result> {
  let running = 0
  const waiting: (() => void)[] = []

  return async (task) => {
    if (running >= max) {
      // The slot of the task that ends is handed over, so `running` stays where it is.
      await new Promise<void>((resolve) => waiting.push(resolve))
    } else {
      running++
    }
    try {
      return await task()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}
