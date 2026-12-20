import { shell } from 'electron'

/** The address as the browser gets it, if it is an http or https address; otherwise null. */
export function webAddress(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Longer than any link a person follows; room for a file in the query is not. */
export const maxAddressLength = 2048

/** The page opens a few links a minute at most, which is more than anybody follows (IDE-142). */
export const openLimit = { count: 10, windowMs: 60_000 } as const

/**
 * Opens a link of a Markdown preview in the default browser. Only http and https: the page
 * must not be able to make the system open anything else (`file:`, `ssh:`, other apps' schemes).
 * A page that is taken over could also carry what it has read out in the address of a link, so
 * the length is bounded and so is how often it may ask. Asking the user each time was left out:
 * a link of a README is followed all day, and the question would be answered without a look.
 */
export function createExternalOpener(
  open: (address: string) => Promise<void>,
  now: () => number = Date.now,
): (value: string) => Promise<boolean> {
  let opened: number[] = []
  return async (value) => {
    const address = webAddress(value)
    if (address === null || address.length > maxAddressLength) return false
    const time = now()
    opened = opened.filter((at) => time - at < openLimit.windowMs)
    if (opened.length >= openLimit.count) return false
    opened.push(time)
    await open(address)
    return true
  }
}

export const openWebAddress = createExternalOpener((address) => shell.openExternal(address))
