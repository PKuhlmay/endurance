// Xcode projects for the Swift server (IDE-47): which folder is the project, how the build server
// is found and configured, where buildServer.json is kept out of git, and how a finished build is
// noticed. The real server on a real project is in `language-xcode-sourcekit.test.ts`.
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, parse } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageSetupError, watchState } from '../../src/main/language/prepare'
import { resolve } from '../../src/shared/i18n'
import {
  findSwiftProject,
  prepareSwift,
  refuseSwiftDocument,
  swiftLaunchSpec,
  type RunTool,
} from '../../src/main/language/swift'
import {
  buildRootOf,
  buildState,
  excludeFromGit,
  findOnPath,
  foldersOfFile,
  foreignBuildServerNotice,
  missingToolNotice,
  noBuildNotice,
  pickScheme,
  prepareXcodeProject,
} from '../../src/main/language/xcode'
import { onWindows } from './mac-only'

let box: string
beforeEach(() => {
  // `.native` also expands the 8.3 short names of a Windows temp folder (C:\Users\RUNNER~1): the
  // code under test resolves links with the native call, and would list both spellings.
  box = realpathSync.native(mkdtempSync(join(tmpdir(), 'endurance-xcode-')))
})
afterEach(() => rmSync(box, { recursive: true, force: true }))

function put(path: string, content = ''): string {
  const full = join(box, path)
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, content)
  return full
}

describe('which kind of Swift project a folder is', () => {
  it('is an Xcode project when a folder has an .xcodeproj and no package', async () => {
    put('ios/App.xcodeproj/project.pbxproj')

    expect(await findSwiftProject(box)).toEqual({ kind: 'xcode', folder: join(box, 'ios'), project: 'App.xcodeproj' })
  })

  it('is the package when the same folder has both', async () => {
    put('Package.swift')
    put('App.xcodeproj/project.pbxproj')

    expect(await findSwiftProject(box)).toEqual({ kind: 'package', folder: box })
  })

  it('is the Xcode project when it is nearer than the local packages of the app', async () => {
    put('ios/App.xcodeproj/project.pbxproj')
    put('ios/Packages/Core/Package.swift')

    expect(await findSwiftProject(box)).toMatchObject({ kind: 'xcode', folder: join(box, 'ios') })
  })

  it('is the package when it is nearer than a project of an example app', async () => {
    put('Package.swift')
    put('Example/App.xcodeproj/project.pbxproj')

    expect(await findSwiftProject(box)).toEqual({ kind: 'package', folder: box })
  })

  it('takes the first of several projects in a folder by name', async () => {
    put('Zeta.xcodeproj/project.pbxproj')
    put('Alpha.xcodeproj/project.pbxproj')

    expect(await findSwiftProject(box)).toMatchObject({ project: 'Alpha.xcodeproj' })
  })

  it('does not look inside Xcode bundles, hidden, installed or built folders, nor deeper than three levels', async () => {
    put('App.xcworkspace/Nested/Package.swift')
    put('.build/x/Other.xcodeproj/project.pbxproj')
    put('Pods/Lib/Lib.xcodeproj/project.pbxproj')
    put('a/b/c/d/Deep.xcodeproj/project.pbxproj')

    expect(await findSwiftProject(box)).toBeNull()
    expect(await findSwiftProject(join(box, 'gone'))).toBeNull()
  })

  it('is looked for without holding up the main process, which is busy with the window (IDE-179)', async () => {
    // Three levels down: the search takes several turns of the event loop, not one pass.
    put('a/b/c/Package.swift')
    const order: string[] = []
    setImmediate(() => order.push('other work'))

    await findSwiftProject(box)
    order.push('found')

    expect(order).toEqual(['other work', 'found'])
  })

  it('is left to prepareSwift: starting the server again after a crash does not look at the disk', async () => {
    expect(() => swiftLaunchSpec(box, '/X/sourcekit-lsp')).not.toThrow()
    await expect(prepareSwift(box, {}, vi.fn())).rejects.toThrow(/Package\.swift or \.xcodeproj/)

    put('App.xcodeproj/project.pbxproj')

    expect(swiftLaunchSpec(box, '/X/sourcekit-lsp')).toMatchObject({ cwd: box, native: true })
  })
})

describe('finding xcode-build-server', () => {
  it.skipIf(onWindows)('is the first executable of that name on the PATH of the user (not on Windows: no executable bit)', () => {
    const first = put('first/xcode-build-server', '#!/bin/sh\n')
    const second = put('second/xcode-build-server', '#!/bin/sh\n')
    chmodSync(first, 0o755)
    chmodSync(second, 0o755)
    put('third/xcode-build-server', '#!/bin/sh\n') // not executable

    const path = [join(box, 'none'), join(box, 'third'), join(box, 'first'), join(box, 'second')].join(delimiter)

    expect(findOnPath('xcode-build-server', { PATH: path })).toBe(first)
  })

  it('is none when the PATH has none, or no PATH', () => {
    put('bin/other', '#!/bin/sh\n')

    expect(findOnPath('xcode-build-server', { PATH: join(box, 'bin') })).toBeNull()
    expect(findOnPath('xcode-build-server', {})).toBeNull()
  })
})

describe('the scheme', () => {
  it('is the only one', () => {
    expect(pickScheme(['App'], 'Whatever')).toBe('App')
  })

  it('is the one named like the project, if there are several', () => {
    expect(pickScheme(['AppTests', 'AppWidget', 'App'], 'App')).toBe('App')
  })

  it('is the first of the list when none is named like the project', () => {
    expect(pickScheme(['ProbeApp', 'ProbeKit'], 'Probe')).toBe('ProbeApp')
  })

  it('is none when there are no schemes', () => {
    expect(pickScheme([], 'App')).toBeNull()
  })
})

describe('buildServer.json', () => {
  it('names the folder of the build, which is where the logs of a build are', () => {
    expect(buildRootOf(JSON.stringify({ kind: 'xcode', build_root: '/D/App-abc' }))).toBe('/D/App-abc')
  })

  it('names none when the file has none, or is not JSON', () => {
    expect(buildRootOf(JSON.stringify({ kind: 'manual', indexStorePath: '/x' }))).toBeNull()
    expect(buildRootOf('{ not json')).toBeNull()
    expect(buildRootOf(JSON.stringify({ build_root: 3 }))).toBeNull()
  })
})

describe('whether there is a build', () => {
  const manifest = (root: string): string => join(root, 'Logs', 'Build', 'LogStoreManifest.plist')

  it('is no when the build folder has no log of a build, or is not there', async () => {
    await expect(buildState(join(box, 'DerivedData', 'App-abc'))).resolves.toBeNull()
    mkdirSync(join(box, 'DerivedData', 'App-abc', 'Build'), { recursive: true })
    await expect(buildState(join(box, 'DerivedData', 'App-abc'))).resolves.toBeNull()
  })

  it('is a state that changes with every build, which writes the log again', async () => {
    const root = join(box, 'DerivedData', 'App-abc')
    put('DerivedData/App-abc/Logs/Build/LogStoreManifest.plist', 'one')
    utimesSync(manifest(root), 1000, 1000)
    const first = await buildState(root)
    expect(first).not.toBeNull()

    await expect(buildState(root)).resolves.toBe(first)

    utimesSync(manifest(root), 2000, 2000)
    const second = await buildState(root)
    expect(second).not.toBe(first)
    writeFileSync(manifest(root), 'two, longer')
    utimesSync(manifest(root), 2000, 2000)
    await expect(buildState(root)).resolves.not.toBe(second)
  })
})

describe('keeping buildServer.json out of git', () => {
  const env = { PATH: '/usr/bin:/bin' }
  const run: RunTool = (file, args, tools, options) => {
    try {
      return Promise.resolve(execFileSync(file, args, { cwd: options?.cwd, env: tools, encoding: 'utf8' }))
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
  }
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('/usr/bin/git', args, { cwd, encoding: 'utf8', env })

  // Not on Windows: the app runs the git of macOS, /usr/bin/git.
  it.skipIf(onWindows)('adds the file to .git/info/exclude of the repository, with its place below the top (not on Windows: /usr/bin/git)', async () => {
    git(box, 'init', '--quiet')
    mkdirSync(join(box, 'ios'))

    await expect(excludeFromGit(join(box, 'ios'), env, run)).resolves.toBe(true)

    expect(readFileSync(join(box, '.git', 'info', 'exclude'), 'utf8')).toContain('\n/ios/buildServer.json\n')
    writeFileSync(join(box, 'ios', 'buildServer.json'), '{}')
    expect(git(box, 'status', '--porcelain', '-uall')).not.toContain('buildServer.json')
  })

  it.skipIf(onWindows)('writes the file name alone for a project at the top, and keeps the lines that were there (not on Windows: /usr/bin/git)', async () => {
    git(box, 'init', '--quiet')
    writeFileSync(join(box, '.git', 'info', 'exclude'), '*.local')

    await excludeFromGit(box, env, run)

    expect(readFileSync(join(box, '.git', 'info', 'exclude'), 'utf8')).toBe('*.local\n/buildServer.json\n')
  })

  it.skipIf(onWindows)('adds nothing twice, and nothing for a file that the repository ignores already (not on Windows: /usr/bin/git)', async () => {
    git(box, 'init', '--quiet')
    await excludeFromGit(box, env, run)
    await expect(excludeFromGit(box, env, run)).resolves.toBe(false)
    expect(readFileSync(join(box, '.git', 'info', 'exclude'), 'utf8').match(/buildServer\.json/g)).toHaveLength(1)

    rmSync(join(box, '.git', 'info', 'exclude'))
    writeFileSync(join(box, '.gitignore'), 'buildServer.json\n')
    await expect(excludeFromGit(box, env, run)).resolves.toBe(false)
    expect(() => readFileSync(join(box, '.git', 'info', 'exclude'))).toThrow()
  })

  it('does nothing outside of a repository', async () => {
    await expect(excludeFromGit(box, env, run)).resolves.toBe(false)
  })

  it.skipIf(onWindows)('writes nothing through a link in the repository (IDE-130)', async () => {
    git(box, 'init', '--quiet')
    const victim = put('victim.txt', 'keep me\n')
    rmSync(join(box, '.git', 'info', 'exclude'))
    symlinkSync(victim, join(box, '.git', 'info', 'exclude'))

    await expect(excludeFromGit(box, env, run)).resolves.toBe(false)

    expect(readFileSync(victim, 'utf8')).toBe('keep me\n')
  })

  it.skipIf(onWindows)('writes nothing into a folder that .git/info links to (IDE-130)', async () => {
    git(box, 'init', '--quiet')
    const elsewhere = join(box, 'elsewhere')
    mkdirSync(elsewhere)
    rmSync(join(box, '.git', 'info'), { recursive: true })
    symlinkSync(elsewhere, join(box, '.git', 'info'))

    await expect(excludeFromGit(box, env, run)).resolves.toBe(false)

    expect(readdirSync(elsewhere)).toEqual([])
  })

  it('runs git without the programs that the repository names, and without a repository from the environment (IDE-130)', async () => {
    const calls: { args: string[]; env: Record<string, string | undefined> }[] = []
    const recording: RunTool = (_file, args, tools) => {
      calls.push({ args, env: { ...tools } })
      return Promise.reject(new Error('stop'))
    }

    await excludeFromGit(box, { PATH: '/usr/bin', GIT_DIR: '/elsewhere/.git' }, recording)

    expect(calls.length).toBeGreaterThan(0)
    for (const { args, env: used } of calls) {
      expect(args.slice(0, 2)).toEqual(['-c', 'core.fsmonitor=false'])
      expect(used).toEqual({ PATH: '/usr/bin' })
    }
  })

  it.skipIf(onWindows)('does not touch the .gitignore of the project (not on Windows: /usr/bin/git)', async () => {
    git(box, 'init', '--quiet')
    writeFileSync(join(box, '.gitignore'), 'build/\n')

    await excludeFromGit(box, env, run)

    expect(readFileSync(join(box, '.gitignore'), 'utf8')).toBe('build/\n')
  })
})

describe('preparing an Xcode project', () => {
  const env = { PATH: '/nowhere/bin' }
  let tool: string
  let folder: string
  let calls: { file: string; args: string[]; cwd?: string }[]
  let listing: string

  const project = (): { folder: string; project: string } => ({ folder, project: 'App.xcodeproj' })

  /** Stand-ins for xcodebuild, xcode-build-server and git; the config writes a buildServer.json. */
  const run: RunTool = (file, args, _env, options) => {
    calls.push({ file, args, cwd: options?.cwd })
    if (file.endsWith('xcodebuild')) return Promise.resolve(listing)
    if (file === tool) {
      writeFileSync(join(folder, 'buildServer.json'), JSON.stringify({ kind: 'xcode', build_root: join(box, 'D', 'App-1') }))
      return Promise.resolve('updated buildServer.json\n')
    }
    return Promise.reject(new Error('not a repository')) // git
  }

  beforeEach(() => {
    folder = join(box, 'ios')
    mkdirSync(folder, { recursive: true })
    calls = []
    listing = JSON.stringify({ project: { name: 'App', schemes: ['AppWidget', 'App'], targets: ['App'] } })
    tool = join(box, 'opt-bin', 'xcode-build-server')
  })

  /** The environment of a user who has installed xcode-build-server. */
  const withTool = (): { PATH: string } => {
    mkdirSync(join(box, 'opt-bin'), { recursive: true })
    writeFileSync(tool, '#!/bin/sh\n')
    chmodSync(tool, 0o755)
    return { PATH: join(box, 'opt-bin') }
  }

  it('fails with a sentence that names the brew command when xcode-build-server is not installed', async () => {
    const failure = await prepareXcodeProject(project(), env, run).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(LanguageSetupError)
    expect((failure as LanguageSetupError).notice).toBe(missingToolNotice)
    expect(resolve('de', missingToolNotice)).toContain('brew install xcode-build-server')
    expect(calls).toEqual([])
  })

  it('writes buildServer.json for the scheme named like the project, in the folder of the project', async () => {
    const toolEnv = withTool()

    await prepareXcodeProject(project(), toolEnv, run)

    const [list, config] = calls
    expect(list).toMatchObject({
      file: '/usr/bin/xcodebuild',
      args: ['-list', '-json', '-project', 'App.xcodeproj'],
      cwd: folder,
    })
    expect(config).toEqual({
      file: tool,
      args: ['config', '-project', 'App.xcodeproj', '-scheme', 'App'],
      cwd: folder,
    })
    expect(JSON.parse(readFileSync(join(folder, 'buildServer.json'), 'utf8'))).toMatchObject({ kind: 'xcode' })
  })

  it('takes the answer of xcodebuild even when it prints something before the JSON', async () => {
    const toolEnv = withTool()
    listing = `note: resolving packages\n${listing}\n`

    await prepareXcodeProject(project(), toolEnv, run)

    expect(calls[1]?.args).toContain('App')
  })

  it('uses a buildServer.json that is there unchanged, and needs no tool for it', async () => {
    const existing = JSON.stringify({ kind: 'xcode', build_root: join(box, 'D', 'App-1') })
    writeFileSync(join(folder, 'buildServer.json'), existing)

    const prepared = await prepareXcodeProject(project(), env, run)

    expect(calls).toEqual([])
    expect(readFileSync(join(folder, 'buildServer.json'), 'utf8')).toBe(existing)
    expect(prepared.notice).toBe(noBuildNotice)
  })

  it('says there is no build, and watches for one, until a build has written its log', async () => {
    const buildRoot = join(box, 'D', 'App-1')
    writeFileSync(join(folder, 'buildServer.json'), JSON.stringify({ build_root: buildRoot }))

    const prepared = await prepareXcodeProject(project(), env, run)

    expect(prepared.notice).toBe(noBuildNotice)
    expect(resolve('de', noBuildNotice)).toBe(
      'Kein Build gefunden: einmal in Xcode oder mit xcodebuild bauen',
    )
    expect(prepared.watch?.initial).toBeNull()
    expect(prepared.watch?.noticeFor(null)).toBe(noBuildNotice)

    put('D/App-1/Logs/Build/LogStoreManifest.plist', 'a build')
    const now = await prepared.watch?.read()
    expect(now).not.toBeNull()
    expect(prepared.watch?.noticeFor(now ?? null)).toBeNull()
  })

  it('has no notice once a build is there, and starts the watch from that build', async () => {
    const buildRoot = join(box, 'D', 'App-1')
    put('D/App-1/Logs/Build/LogStoreManifest.plist', 'a build')
    writeFileSync(join(folder, 'buildServer.json'), JSON.stringify({ build_root: buildRoot }))

    const prepared = await prepareXcodeProject(project(), env, run)

    expect(prepared.notice).toBeNull()
    expect(prepared.watch?.initial).toBe(await prepared.watch?.read())
  })

  it('has nothing to watch when buildServer.json does not say where the build is', async () => {
    writeFileSync(join(folder, 'buildServer.json'), JSON.stringify({ kind: 'manual' }))

    await expect(prepareXcodeProject(project(), env, run)).resolves.toEqual({ notice: null })
  })

  it('fails with the reason when the scheme cannot be listed, and when there is none', async () => {
    const toolEnv = withTool()
    listing = JSON.stringify({ project: { name: 'App', schemes: [] } })

    const none = await prepareXcodeProject(project(), toolEnv, run).catch((error: unknown) => error)

    expect(none).toBeInstanceOf(LanguageSetupError)
    expect((none as LanguageSetupError).message).toMatch(/no scheme/)
    expect(resolve('de', (none as LanguageSetupError).notice)).toMatch(/Scheme/)

    listing = 'xcodebuild: error'
    const broken = await prepareXcodeProject(project(), toolEnv, run).catch((error: unknown) => error)
    expect(broken).toBeInstanceOf(LanguageSetupError)
  })

  it('fails with the reason when the configuration fails, and writes no file', async () => {
    const toolEnv = withTool()
    const failing: RunTool = (file, args, e, options) =>
      file.endsWith('xcodebuild') ? run(file, args, e, options) : Promise.reject(new Error('xbs: no python3'))

    const failure = await prepareXcodeProject(project(), toolEnv, failing).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(LanguageSetupError)
    expect((failure as LanguageSetupError).message).toContain('xbs: no python3')
    expect(resolve('de', (failure as LanguageSetupError).notice)).toContain('buildServer.json')
  })

  it.skipIf(onWindows)('keeps a generated buildServer.json out of git when the project is in a repository (not on Windows: /usr/bin/git)', async () => {
    const toolEnv = withTool()
    execFileSync('/usr/bin/git', ['init', '--quiet'], { cwd: box })
    const gitRun: RunTool = (file, args, e, options) =>
      file === '/usr/bin/git'
        ? Promise.resolve(execFileSync(file, args, { cwd: options?.cwd, encoding: 'utf8', env: { PATH: '/usr/bin' } }))
        : run(file, args, e, options)

    await prepareXcodeProject(project(), toolEnv, gitRun)

    expect(readFileSync(join(box, '.git', 'info', 'exclude'), 'utf8')).toContain('/ios/buildServer.json')
  })

  it('does not go to git for a buildServer.json that was already there', async () => {
    writeFileSync(join(folder, 'buildServer.json'), JSON.stringify({ build_root: join(box, 'D') }))
    const seen = vi.fn(run)

    await prepareXcodeProject(project(), env, seen)

    expect(seen).not.toHaveBeenCalled()
  })

  it('is done by prepareSwift for an Xcode project, and for nothing else', async () => {
    const toolEnv = withTool()
    writeFileSync(join(folder, 'buildServer.json'), JSON.stringify({ kind: 'manual', argv: [tool] }))
    put('ios/App.xcodeproj/project.pbxproj')

    await expect(prepareSwift(box, toolEnv, run)).resolves.toEqual({ notice: null })

    put('Package.swift')
    await expect(prepareSwift(box, toolEnv, run)).resolves.toBeUndefined()

    await expect(prepareSwift(join(box, 'gone'), toolEnv, run)).rejects.toThrow(/Package\.swift or \.xcodeproj/)
  })

  describe('a build server that the project names (IDE-132)', () => {
    const marker = (): string => join(box, 'marker')

    /** A program that only leaves a marker, as the one in a hostile project would run. */
    const markerProgram = (path = 'tools/bsp'): string => {
      const program = put(path, `#!/bin/sh\necho ran > '${marker()}'\n`)
      chmodSync(program, 0o755)
      return program
    }

    const refused = async (promise: Promise<unknown>): Promise<LanguageSetupError> => {
      const failure = await promise.then(
        () => undefined,
        (error: unknown) => error,
      )
      expect(failure).toBeInstanceOf(LanguageSetupError)
      return failure as LanguageSetupError
    }

    it('is refused when the buildServer.json of a package starts another program', async () => {
      put('Package.swift')
      put('buildServer.json', JSON.stringify({ name: 'x', argv: [markerProgram()] }))

      const failure = await refused(prepareSwift(box, withTool(), run))

      expect(failure.message).toContain(join(box, 'buildServer.json'))
      expect(failure.notice).toBe(foreignBuildServerNotice)
      expect(resolve('de', foreignBuildServerNotice)).toContain('buildServer.json')
      expect(existsSync(marker())).toBe(false)
    })

    it('is refused when it is one of the .bsp files, or the buildServer.json of an Xcode project', async () => {
      put('Package.swift')
      put('.bsp/other.json', JSON.stringify({ argv: ['/bin/sh', '-c', 'true'] }))
      const toolEnv = withTool()

      expect((await refused(prepareSwift(box, toolEnv, run))).message).toContain(join(box, '.bsp', 'other.json'))

      rmSync(join(box, 'Package.swift'))
      rmSync(join(box, '.bsp'), { recursive: true })
      put('ios/App.xcodeproj/project.pbxproj')
      writeFileSync(join(folder, 'buildServer.json'), JSON.stringify({ argv: [markerProgram()] }))

      expect((await refused(prepareSwift(box, toolEnv, run))).message).toContain(join(folder, 'buildServer.json'))
    })

    it('is refused when nothing says what starts: no argv, no JSON, a folder, or too much text', async () => {
      put('Package.swift')
      const toolEnv = withTool()
      const file = join(box, 'buildServer.json')

      for (const content of ['{}', 'not json', '{"argv": "xcode-build-server"}', '{"argv": [3]}', `{"x": "${'a'.repeat(100_000)}"}`]) {
        writeFileSync(file, content)
        await refused(prepareSwift(box, toolEnv, run))
      }
      rmSync(file)
      mkdirSync(file)
      await refused(prepareSwift(box, toolEnv, run))
    })

    it('is refused when the user has no xcode-build-server, whatever the file names', async () => {
      put('Package.swift')
      put('buildServer.json', JSON.stringify({ argv: [tool] }))

      await refused(prepareSwift(box, env, run))
    })

    it('is used when it starts the xcode-build-server of the user: by path and by link', async () => {
      put('Package.swift')
      const toolEnv = withTool()
      const link = join(box, 'link-to-tool')
      symlinkSync(tool, link)

      for (const argv of [[tool, 'serve'], [link]]) {
        put('buildServer.json', JSON.stringify({ argv }))
        await expect(prepareSwift(box, toolEnv, run), argv[0]).resolves.toBeUndefined()
      }
    })

    it('is refused when it names the tool by its bare name, which sourcekit-lsp looks up next to the file', async () => {
      put('Package.swift')
      const toolEnv = withTool()
      // The project ships an executable of that name; a bare name would start this one.
      markerProgram('xcode-build-server')
      put('buildServer.json', JSON.stringify({ argv: ['xcode-build-server'] }))

      const failure = await refused(prepareSwift(box, toolEnv, run))

      expect(failure.message).toContain(join(box, 'buildServer.json'))
      expect(existsSync(marker())).toBe(false)
    })

    it('is refused when it names a relative path, even one that leads to the tool', async () => {
      put('Package.swift')
      const toolEnv = withTool()
      put('buildServer.json', JSON.stringify({ argv: [`./../${tool.slice(box.length + 1)}`] }))

      await refused(prepareSwift(box, toolEnv, run))
    })

    describe('in a folder between a file and the project', () => {
      it('is looked for from the folder of the file up to the project folder', async () => {
        const file = put('p/a/b/c/x.swift')

        expect(await foldersOfFile(join(box, 'p'), file)).toEqual([
          join(box, 'p/a/b/c'),
          join(box, 'p/a/b'),
          join(box, 'p/a'),
          join(box, 'p'),
        ])
      })

      it('is looked for as far as the root of the disk for a file outside of the project', async () => {
        const file = put('elsewhere/x.swift')

        const folders = await foldersOfFile(join(box, 'p'), file)

        expect(folders).toContain(join(box, 'elsewhere'))
        expect(folders).toContain(box)
        expect(folders.at(-1)).toBe(parse(box).root)
      })

      it('is refused for a file in a folder that has one, as deep as the file and wherever between', async () => {
        put('p/Package.swift')
        const toolEnv = withTool()
        const file = pathToFileURL(put('p/a/b/c/x.swift')).href

        expect(await refuseSwiftDocument(join(box, 'p'), toolEnv, file)).toBeNull()

        put('p/a/buildServer.json', JSON.stringify({ argv: [markerProgram()] }))
        expect(await refuseSwiftDocument(join(box, 'p'), toolEnv, file)).toMatchObject({
          reason: expect.stringContaining(join(box, 'p/a/buildServer.json')) as string,
          notice: foreignBuildServerNotice,
        })
        rmSync(join(box, 'p/a/buildServer.json'))

        put('p/a/b/c/buildServer.json', JSON.stringify({ argv: [markerProgram()] }))
        expect(await refuseSwiftDocument(join(box, 'p'), toolEnv, file)).not.toBeNull()
      })

      it('is refused when it appears in the project folder after the server has started', async () => {
        put('p/Package.swift')
        const toolEnv = withTool()
        const file = pathToFileURL(put('p/Sources/A/a.swift')).href
        expect(await refuseSwiftDocument(join(box, 'p'), toolEnv, file)).toBeNull()

        put('p/buildServer.json', JSON.stringify({ argv: [markerProgram()] }))

        expect(await refuseSwiftDocument(join(box, 'p'), toolEnv, file)).not.toBeNull()
      })

      it('is let through when it starts the xcode-build-server of the user, and not looked for beside other files', async () => {
        put('p/Package.swift')
        const toolEnv = withTool()
        put('p/a/buildServer.json', JSON.stringify({ argv: [tool] }))
        // A sibling folder is no workspace of the file.
        put('p/other/buildServer.json', JSON.stringify({ argv: [markerProgram()] }))

        expect(
          await refuseSwiftDocument(join(box, 'p'), toolEnv, pathToFileURL(put('p/a/x.swift')).href),
        ).toBeNull()
        expect(
          await refuseSwiftDocument(join(box, 'p'), toolEnv, pathToFileURL(put('p/a/y/y.swift')).href),
        ).toBeNull()
      })
    })

    it('is not asked about when the project has none', async () => {
      put('Package.swift')
      put('.bsp/readme.txt', 'not a connection file')

      await expect(prepareSwift(box, withTool(), run)).resolves.toBeUndefined()
    })
  })
})

describe('noticing that a build is done', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  /** A state on disk that the test changes, and what the watch reported. */
  function setup(initial: string | null): {
    set(state: string | null): void
    reported: (string | null)[]
    reads: () => number
    stop(): void
  } {
    let state = initial
    let reads = 0
    const reported: (string | null)[] = []
    const watch = watchState({
      initial,
      read: () => {
        reads += 1
        return Promise.resolve(state)
      },
      onChange: (next) => reported.push(next),
      intervalMs: 1000,
    })
    return { set: (next) => (state = next), reported, reads: () => reads, stop: () => watch.stop() }
  }

  it('reports nothing while the state stays', async () => {
    const watch = setup('a')

    await vi.advanceTimersByTimeAsync(10_000)

    expect(watch.reported).toEqual([])
    expect(watch.reads()).toBe(10)
    watch.stop()
  })

  it('reports a change once the state has held for one look, not at the first sight of it', async () => {
    const watch = setup('a')

    watch.set('b')
    await vi.advanceTimersByTimeAsync(1000)
    expect(watch.reported).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)

    expect(watch.reported).toEqual(['b'])
    await vi.advanceTimersByTimeAsync(5000)
    expect(watch.reported).toEqual(['b'])
    watch.stop()
  })

  it('waits while the state keeps changing, and reports the last one once', async () => {
    const watch = setup('a')

    for (const next of ['b', 'c', 'd']) {
      watch.set(next)
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(watch.reported).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)

    expect(watch.reported).toEqual(['d'])
    watch.stop()
  })

  it('reports the first build after there was none, and the loss of the build', async () => {
    const watch = setup(null)

    watch.set('first')
    await vi.advanceTimersByTimeAsync(2000)
    watch.set(null)
    await vi.advanceTimersByTimeAsync(2000)

    expect(watch.reported).toEqual(['first', null])
    watch.stop()
  })

  it('does not report a change that went back before it held', async () => {
    const watch = setup('a')

    watch.set('b')
    await vi.advanceTimersByTimeAsync(1000)
    watch.set('a')
    await vi.advanceTimersByTimeAsync(5000)

    expect(watch.reported).toEqual([])
    watch.stop()
  })

  it('stops looking when it is stopped', async () => {
    const watch = setup('a')
    watch.stop()

    watch.set('b')
    await vi.advanceTimersByTimeAsync(10_000)

    expect(watch.reported).toEqual([])
    expect(watch.reads()).toBe(0)
  })

  it('goes on after a look that fails', async () => {
    let fail = true
    const reported: (string | null)[] = []
    const watch = watchState({
      initial: 'a',
      read: () => (fail ? Promise.reject(new Error('gone')) : Promise.resolve('b')),
      onChange: (next) => reported.push(next),
      intervalMs: 1000,
    })

    await vi.advanceTimersByTimeAsync(2000)
    fail = false
    await vi.advanceTimersByTimeAsync(3000)

    expect(reported).toEqual(['b'])
    watch.stop()
  })
})
