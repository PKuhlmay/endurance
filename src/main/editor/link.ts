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

/**
 * Opens a link of a Markdown preview in the default browser. Only http and https: the page
 * must not be able to make the system open anything else (`file:`, `ssh:`, other apps' schemes).
 */
export async function openWebAddress(value: string): Promise<boolean> {
  const address = webAddress(value)
  if (address === null) return false
  await shell.openExternal(address)
  return true
}
