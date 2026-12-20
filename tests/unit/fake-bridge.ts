import { vi } from 'vitest'

/**
 * A stand-in for `window.endurance` that lets a store be made without knowing what it asks the
 * main process for: every call answers with a promise of nothing, and every `on…` registers
 * with `subscribed`, which is given the name and the function that stops listening.
 */
export function fakeBridge(subscribed: (name: string, unsubscribe: () => void) => void = () => {}): unknown {
  return new Proxy(
    {},
    {
      get: (_target, domain: string) =>
        new Proxy(
          {},
          {
            get: (_domain, name: string) => {
              if (!name.startsWith('on')) return vi.fn(async () => undefined)
              return vi.fn(() => {
                const unsubscribe = vi.fn<() => void>()
                subscribed(`${domain}.${name}`, unsubscribe)
                return unsubscribe
              })
            },
          },
        ),
    },
  )
}
