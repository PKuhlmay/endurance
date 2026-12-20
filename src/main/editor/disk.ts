import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { access, link, mkdir, open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  maxOpenBytes,
  type DiskFile,
  type FileText,
  type SaveFailure,
  type SaveResult,
} from '../../shared/editor'
import { currentPlatform } from '../platform'
import type { ProjectRegistry } from '../projects/registry'
import { decodeText, encodeText } from './codec'

/**
 * Beyond this a file is not read at all, and so cannot be compared. It is above the limit for
 * opening, so that a file that grew while it was edited can still be saved and recognized.
 */
const maxComparedBytes = 4 * maxOpenBytes

interface OnDisk {
  file: DiskFile
  /** Permission bits of the file; null if there is none to keep. */
  mode: number | null
}

const errorCode = (error: unknown): string =>
  error instanceof Error && 'code' in error ? String(error.code) : ''

/** What `link` says on a file system that cannot make hard links. */
const noHardLinks = new Set(['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP'])

/**
 * What Windows says when it cannot replace a file at the moment, because a program holds it open
 * (an indexer, a virus scanner, a preview). Mostly that ends within a moment.
 */
const heldCodes = new Set(['EPERM', 'EBUSY', 'EACCES'])
const moveTries = 5
const moveWaitMs = 50

/**
 * Moves the new file over the old one, trying again a few times if the file is held. Whoever
 * holds it may write into it meanwhile, so before each new try `look` compares it again; its
 * objection is the answer, and null means that the file is in place. On Windows the permission was
 * checked before, so a file that stays held is reported as busy (`EBUSY`), not as a missing
 * permission (IDE-154). Elsewhere those codes mean what they say (a locked file on the Mac).
 */
async function moveIntoPlace(
  from: string,
  to: string,
  look: () => Promise<SaveResult | null>,
): Promise<SaveResult | null> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to)
      return null
    } catch (error) {
      if (!heldCodes.has(errorCode(error))) throw error
      if (attempt >= moveTries) {
        if (currentPlatform() !== 'win32') throw error
        throw Object.assign(new Error('The file is held open', { cause: error }), { code: 'EBUSY' })
      }
      await new Promise((resolve) => setTimeout(resolve, moveWaitMs))
      const changed = await look()
      if (changed) return changed
    }
  }
}

const versionOfBytes = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')

/** `location` is a path that the registry has checked. */
async function readLocation(location: string): Promise<OnDisk> {
  const refused = (
    reason: 'not-a-file' | 'no-access',
    version: string | null = null,
  ): OnDisk => ({ file: { kind: 'refused', reason, version }, mode: null })
  let handle
  try {
    // Non-blocking, or opening a named pipe would wait for someone to write into it.
    handle = await open(location, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { file: { kind: 'missing' }, mode: null }
    return refused('no-access')
  }
  try {
    const stats = await handle.stat({ bigint: true })
    if (!stats.isFile()) return refused('not-a-file')
    const mode = Number(stats.mode & 0o7777n)
    if (stats.size > maxComparedBytes) {
      const version = `stat:${stats.size}:${stats.mtimeNs}:${stats.ino}`
      return { file: { kind: 'refused', reason: 'too-large', version }, mode }
    }
    const bytes = await handle.readFile()
    const version = versionOfBytes(bytes)
    if (bytes.length > maxOpenBytes) {
      return { file: { kind: 'refused', reason: 'too-large', version }, mode }
    }
    const content = decodeText(bytes)
    if (typeof content === 'string') {
      return { file: { kind: 'refused', reason: content, version }, mode }
    }
    return { file: { kind: 'text', version, ...content }, mode }
  } catch {
    return refused('no-access')
  } finally {
    await handle.close()
  }
}

export async function readProjectFile(
  projects: ProjectRegistry,
  projectId: string,
  path: string,
): Promise<DiskFile> {
  let location: string
  try {
    location = await projects.resolvePath(projectId, path)
  } catch (error) {
    console.error(error)
    return { kind: 'refused', reason: 'no-access', version: null }
  }
  return (await readLocation(location)).file
}

const failed = (reason: SaveFailure): SaveResult => ({ kind: 'failed', reason })

function failureOf(error: unknown): SaveFailure {
  switch (errorCode(error)) {
    case 'ENOSPC':
    case 'EDQUOT':
      return 'disk-full'
    case 'EBUSY':
      return 'busy'
    case 'EROFS':
      return 'read-only'
    case 'EACCES':
    case 'EPERM':
      return 'no-access'
    case 'EISDIR':
      return 'not-a-file'
    default:
      return 'unknown'
  }
}

/** Null if the file on disk is the expected one, otherwise the answer to give. */
function objection({ file }: OnDisk, expected: string | null): SaveResult | null {
  if (file.kind === 'missing') return expected === null ? null : { kind: 'conflict' }
  // What cannot be compared is never replaced.
  if (file.version === null) {
    return failed(file.kind === 'refused' && file.reason === 'not-a-file' ? 'not-a-file' : 'no-access')
  }
  return file.version === expected ? null : { kind: 'conflict' }
}

async function writeNewFile(path: string, bytes: Buffer, mode: number | null): Promise<void> {
  const handle = await open(path, 'wx')
  try {
    await handle.writeFile(bytes)
    // After writing, and not through `open`, which would apply the umask.
    if (mode !== null) await handle.chmod(mode)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/**
 * Replaces the file as a whole: the new content is written next to it and then moved into its
 * place. So nobody ever sees half a file, and a save that fails leaves the old one as it was.
 * A link inside the project is followed, and stays a link.
 */
export async function writeProjectFile(
  projects: ProjectRegistry,
  projectId: string,
  path: string,
  content: FileText,
  expected: string | null,
): Promise<SaveResult> {
  const bytes = encodeText(content)
  if (bytes === null) return failed('invalid-text')
  if (bytes.length > maxComparedBytes) return failed('too-large')

  let location: string
  try {
    location = await projects.resolvePath(projectId, path)
  } catch (error) {
    console.error(error)
    return failed('no-access')
  }

  const before = await readLocation(location)
  const early = objection(before, expected)
  if (early) return early

  let temporary: string | null = null
  try {
    if (before.mode !== null) {
      // Moving a file into place only needs the folder, so ask about the file itself.
      try {
        await access(location, constants.W_OK)
      } catch {
        return failed('read-only')
      }
    } else {
      await mkdir(dirname(location), { recursive: true })
    }
    temporary = join(dirname(location), `.endurance-save-${randomBytes(8).toString('hex')}`)
    await writeNewFile(temporary, bytes, before.mode)

    const look = async (): Promise<SaveResult | null> =>
      objection(await readLocation(location), expected)
    // Writing took a moment. Look again, right before replacing.
    const late = await look()
    if (late) return late
    if (expected === null) {
      // Unlike `rename`, this refuses to replace a file that has appeared meanwhile.
      try {
        await link(temporary, location)
      } catch (error) {
        if (!noHardLinks.has(errorCode(error))) throw error
        // exFAT and some network shares have no hard links: look once more, and move it.
        const again = (await look()) ?? (await moveIntoPlace(temporary, location, look))
        if (again) return again
      }
    } else {
      const changed = await moveIntoPlace(temporary, location, look)
      if (changed) return changed
    }
    return { kind: 'saved', version: versionOfBytes(bytes) }
  } catch (error) {
    if (expected === null && errorCode(error) === 'EEXIST') return { kind: 'conflict' }
    console.error(error)
    return failed(failureOf(error))
  } finally {
    if (temporary !== null) await rm(temporary, { force: true }).catch(() => undefined)
  }
}
