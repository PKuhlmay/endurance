/**
 * The user's environment on Windows (IDE-118): there is no login shell to ask, the variables are
 * in the registry. Read from there, so that a PATH that was changed after Endurance started
 * counts. Pure parts; the reading is in `windows-registry.ts`.
 */
import type { Env } from './shell-env'

export interface RegistryValue {
  name: string
  value: string
  /** REG_EXPAND_SZ: `%NAME%` in the value stands for that variable. */
  expand: boolean
}

/** A `"name"="text"` or `"name"=hex(2):..` line; other types of values are left out. */
const valueLine = /^"((?:\\.|[^"\\])*)"=(?:"((?:\\.|[^"\\])*)"|hex\(2\):([0-9a-f,]*))$/i

const unescape = (text: string): string => text.replace(/\\(.)/g, '$1')

/** What `reg export` wrote for one key; the values of its subkeys are not asked for. */
export function parseRegExport(text: string): RegistryValue[] {
  // Long hex values go on in the next line after a backslash.
  const lines = text.replace(/\\\r?\n\s*/g, '').split(/\r?\n/)
  const values: RegistryValue[] = []
  let section = 0
  for (const line of lines) {
    if (line.startsWith('[')) section += 1
    if (section > 1) break
    const match = valueLine.exec(line)
    if (match === null) continue
    const [, name = '', plain, hex] = match
    const value =
      plain !== undefined
        ? unescape(plain)
        : Buffer.from((hex ?? '').replaceAll(',', ''), 'hex')
            .toString('utf16le')
            .replace(/\0+$/, '')
    values.push({ name: unescape(name), value, expand: plain === undefined })
  }
  return values
}

/** The machine's key holds these for the system's own account. */
const notFromMachine = new Set(['username', 'temp', 'tmp'])

/**
 * What the app started with, updated from the registry: the machine's values, then the user's.
 * Windows does not care about the case of a name; the result has one entry per name, and the
 * search path under `PATH`, which is what the rest of the app reads. Its entries are the
 * system's, the user's and then those only the app's own start had.
 */
export function windowsEnv(
  base: Env,
  machine: readonly RegistryValue[],
  user: readonly RegistryValue[],
): Env {
  /** By lower-case name. */
  const entries = new Map<string, { name: string; value: string }>()
  const set = (name: string, value: string): void => {
    const key = name.toLowerCase()
    entries.set(key, { name: entries.get(key)?.name ?? name, value })
  }
  for (const [name, value] of Object.entries(base)) set(name, value)

  const expanded = ({ value, expand }: RegistryValue): string =>
    expand
      ? value.replace(/%([^%]+)%/g, (whole, name: string) => entries.get(name.toLowerCase())?.value ?? whole)
      : value

  const paths: string[] = []
  for (const [values, fromMachine] of [
    [machine, true],
    [user, false],
  ] as const) {
    for (const entry of values) {
      const key = entry.name.toLowerCase()
      if (key === 'path') paths.push(...expanded(entry).split(';'))
      else if (!(fromMachine && notFromMachine.has(key))) set(entry.name, expanded(entry))
    }
  }

  paths.push(...(entries.get('path')?.value ?? '').split(';'))
  const seen = new Set<string>()
  const path = paths.filter((folder) => {
    const key = folder.toLowerCase().replace(/\\+$/, '')
    if (folder === '' || seen.has(key)) return false
    seen.add(key)
    return true
  })
  entries.delete('path')

  const env: Env = {}
  for (const { name, value } of entries.values()) env[name] = value
  env['PATH'] = path.join(';')
  return env
}
