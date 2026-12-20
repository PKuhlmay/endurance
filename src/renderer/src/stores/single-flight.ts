/**
 * For something that is asked while it is still under way, such as closing a tab with a
 * question (IDE-197): the one who asks again gets the answer of the first, and nothing starts
 * twice. Once the answer is there, the next call starts anew.
 */
export function singleFlight<K, T>(): (key: K, start: () => Promise<T>) => Promise<T> {
  const running = new Map<K, Promise<T>>()
  return (key, start) => {
    let pending = running.get(key)
    if (!pending) {
      pending = start().finally(() => running.delete(key))
      running.set(key, pending)
    }
    return pending
  }
}
