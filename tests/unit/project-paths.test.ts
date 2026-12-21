import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  identify,
  resolveEntryInside,
  resolveInside,
  type FileIdentity,
} from '../../src/main/projects/paths'
import { onMac, onWindows } from './mac-only'

// Spelled out as escapes: an editor must not silently turn one form into the other.
const umlautComposed = 'Prüfung'
const umlautDecomposed = 'Prüfung'

let base: string
let root: string
let outside: string
let identity: FileIdentity

/**
 * base/
 *   bc/                 the project
 *     src/main.ts
 *     Pruefung/ (umlaut) Notiz.md
 *     link-in           -> src
 *     link-out          -> ../outside
 *     link-file-in      -> src/main.ts
 *     link-file-out     -> ../outside/secret.txt
 *     link-dangling-out -> ../outside/not-yet.txt
 *     link-dangling-in  -> src/not-yet.txt
 *     link-up           -> ..
 *     loop-a <-> loop-b
 *   b/                  a sibling whose name is a prefix
 *   bcd/                a sibling that has the project's name as a prefix
 *   outside/secret.txt
 *   alias               -> bc
 */
beforeAll(async () => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-paths-')))
  root = join(base, 'bc')
  outside = join(base, 'outside')
  mkdirSync(join(root, 'src'), { recursive: true })
  mkdirSync(join(root, umlautComposed))
  mkdirSync(outside)
  mkdirSync(join(base, 'b'))
  mkdirSync(join(base, 'bcd'))
  writeFileSync(join(root, 'src', 'main.ts'), '')
  writeFileSync(join(root, umlautComposed, 'Notiz.md'), '')
  writeFileSync(join(outside, 'secret.txt'), '')
  writeFileSync(join(base, 'b', 'file.txt'), '')
  writeFileSync(join(base, 'bcd', 'file.txt'), '')
  const link = (target: string, name: string): void => symlinkSync(target, join(root, name))
  link('src', 'link-in')
  link('../outside', 'link-out')
  link('src/main.ts', 'link-file-in')
  link('../outside/secret.txt', 'link-file-out')
  link('../outside/not-yet.txt', 'link-dangling-out')
  link('src/not-yet.txt', 'link-dangling-in')
  link('..', 'link-up')
  link('loop-b', 'loop-a')
  link('loop-a', 'loop-b')
  symlinkSync(root, join(base, 'alias'))
  identity = await identify(root)
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const within = (...parts: string[]): string => join(root, ...parts)
/** Without join(), which would tidy away what the test is about. */
const raw = (suffix: string): string => `${root}${suffix}`

/** The temp folder of this Mac is case-insensitive unless it was set up differently. */
const caseInsensitive = existsSync(tmpdir().toUpperCase())

describe('resolveInside: what is allowed', () => {
  it.each([
    ['the root itself', []],
    ['a folder', ['src']],
    ['a file', ['src', 'main.ts']],
  ])('%s', async (_label, parts) => {
    await expect(resolveInside(identity, within(...parts))).resolves.toBe(within(...parts))
  })

  it('a file that does not exist yet', async () => {
    await expect(resolveInside(identity, within('src', 'new.ts'))).resolves.toBe(
      within('src', 'new.ts'),
    )
  })

  it('a file in folders that do not exist yet', async () => {
    await expect(resolveInside(identity, within('a', 'b', 'new.ts'))).resolves.toBe(
      within('a', 'b', 'new.ts'),
    )
  })

  it('names that only look like a way up', async () => {
    // "..." is no name on Windows, which drops the dots at the end: there it is refused (below).
    const dots = onWindows ? '..more' : '...'
    await expect(resolveInside(identity, within('..data', dots))).resolves.toBe(
      within('..data', dots),
    )
  })

  it.runIf(onWindows)('a name of dots only is no name on Windows, which would drop them', async () => {
    await expect(resolveInside(identity, within('..data', '...'))).resolves.toBeNull()
  })

  it('a path through a link that stays inside, as the place it really is', async () => {
    await expect(resolveInside(identity, within('link-in', 'main.ts'))).resolves.toBe(
      within('src', 'main.ts'),
    )
    await expect(resolveInside(identity, within('link-file-in'))).resolves.toBe(
      within('src', 'main.ts'),
    )
    await expect(resolveInside(identity, within('link-in', 'new.ts'))).resolves.toBe(
      within('src', 'new.ts'),
    )
  })

  it('a path through a link from outside that leads into the project', async () => {
    await expect(resolveInside(identity, join(base, 'alias', 'src', 'main.ts'))).resolves.toBe(
      within('src', 'main.ts'),
    )
  })

  it.runIf(caseInsensitive)('another upper and lower case spelling of the same file', async () => {
    const spelled = join(base, 'BC', 'SRC', 'Main.TS')

    await expect(resolveInside(identity, spelled)).resolves.toBe(within('src', 'main.ts'))
  })

  it.runIf(caseInsensitive)('a new file below another case spelling of the root', async () => {
    await expect(resolveInside(identity, join(base, 'Bc', 'new.ts'))).resolves.toBe(
      within('new.ts'),
    )
  })

  it.skipIf(!onMac)('the other Unicode normalization form of the same name (macOS file system)', async () => {
    expect(umlautDecomposed).not.toBe(umlautComposed)

    await expect(resolveInside(identity, within(umlautDecomposed, 'Notiz.md'))).resolves.toBe(
      within(umlautComposed, 'Notiz.md'),
    )
  })

  it('everything below "/" when "/" is the project', async () => {
    // The root of the drive of the project: on Windows, "/" alone means the drive of the working folder.
    const top = parse(base).root
    await expect(resolveInside(await identify(top), within('src'))).resolves.toBe(within('src'))
  })
})

describe('resolveInside: what is denied', () => {
  it.each([
    ['the parent of the root', () => base],
    ['a file elsewhere', () => join(outside, 'secret.txt')],
    ['a new file elsewhere', () => join(outside, 'new.txt')],
    ['a sibling whose name is a prefix of the root', () => join(base, 'b', 'file.txt')],
    ['a sibling that starts with the name of the root', () => join(base, 'bcd', 'file.txt')],
    ['a new sibling that starts with the name of the root', () => `${root}-copy`],
    ['"..", even where it would stay inside', () => raw('/src/../src/main.ts')],
    ['".." that leaves the root', () => raw('/../outside/secret.txt')],
    ['".." behind a folder that does not exist', () => raw('/missing/../../outside/secret.txt')],
    ['"." segments', () => raw('/./src')],
    ['a doubled slash', () => raw('//src')],
    ['a trailing slash', () => raw('/src/')],
    ['a relative path', () => 'src/main.ts'],
    ['an empty path', () => ''],
    ['a NUL byte', () => raw('/src\0/../../outside')],
    ['a linked folder that leads out', () => within('link-out')],
    ['a file behind a linked folder that leads out', () => within('link-out', 'secret.txt')],
    ['a new file behind a linked folder that leads out', () => within('link-out', 'new.txt')],
    ['new folders behind a linked folder that leads out', () => within('link-out', 'a', 'b')],
    ['a linked file that leads out', () => within('link-file-out')],
    ['a link to the parent folder', () => within('link-up', 'outside', 'secret.txt')],
    // Writing there would create the target, wherever it is.
    ['a link to a file that does not exist outside', () => within('link-dangling-out')],
    ['a path behind a link that leads nowhere', () => within('link-dangling-out', 'x')],
    ['a link that leads nowhere, even inside', () => within('link-dangling-in')],
    ['a loop of links', () => within('loop-a')],
    ['a path below a file', () => within('src', 'main.ts', 'x')],
  ])('%s', async (_label, path) => {
    await expect(resolveInside(identity, path())).resolves.toBeNull()
  })

  it.skipIf(onWindows)('a name that is too long (not on Windows: it says "missing", not "name too long")', async () => {
    await expect(resolveInside(identity, within('x'.repeat(300)))).resolves.toBeNull()
  })

  it('everything, once another folder has taken the place of the root', async () => {
    const project = join(base, 'replaced')
    mkdirSync(project)
    writeFileSync(join(project, 'file.txt'), '')
    const opened = await identify(project)
    await expect(resolveInside(opened, join(project, 'file.txt'))).resolves.not.toBeNull()

    renameSync(project, join(base, 'replaced-before'))
    symlinkSync(outside, project)

    await expect(resolveInside(opened, join(project, 'secret.txt'))).resolves.toBeNull()
  })
})

describe('resolveEntryInside: the entry itself, to create, rename or delete it', () => {
  it.each([
    ['an existing file', ['src', 'main.ts']],
    ['a new file', ['src', 'new.ts']],
    ['a new file in new folders', ['a', 'new.ts']],
    // The link is what gets deleted or renamed, never what it points at.
    ['a link that leads out, as the link', ['link-out']],
    ['a link that leads nowhere, as the link', ['link-dangling-out']],
    ['a link that stays inside, as the link', ['link-file-in']],
    ['a loop of links, as the link', ['loop-a']],
  ])('allows %s', async (_label, parts) => {
    await expect(resolveEntryInside(identity, within(...parts))).resolves.toBe(within(...parts))
  })

  it('resolves the folders on the way', async () => {
    await expect(resolveEntryInside(identity, within('link-in', 'main.ts'))).resolves.toBe(
      within('src', 'main.ts'),
    )
  })

  it.each([
    ['the root itself', () => root],
    ['the root through a link from outside', () => join(base, 'alias')],
    ['the root through a link inside it', () => within('link-up', 'bc')],
    ['an entry elsewhere', () => join(outside, 'secret.txt')],
    ['an entry behind a link that leads out', () => within('link-out', 'secret.txt')],
    ['an entry behind a link that leads nowhere', () => within('link-dangling-out', 'x')],
    ['a sibling that starts with the name of the root', () => join(base, 'bcd', 'file.txt')],
    ['".." as the last segment', () => raw('/src/..')],
    ['a relative path', () => 'src'],
    ['"/"', () => '/'],
  ])('denies %s', async (_label, path) => {
    await expect(resolveEntryInside(identity, path())).resolves.toBeNull()
  })

  it.runIf(caseInsensitive)('denies the root in another spelling', async () => {
    await expect(resolveEntryInside(identity, join(base, 'BC'))).resolves.toBeNull()
  })
})
