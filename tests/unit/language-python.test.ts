// How the app finds the interpreter that pyright has to use, and what it tells the server about
// it. Folders with empty `bin/python` files stand in for virtual environments here; the real
// server on a real environment is in `language-pyright.test.ts`.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  findInterpreter,
  isPythonPath,
  pyrightSettings,
  pythonWatchOptions,
} from '../../src/main/language/python'
import { createWatchedFilesForwarder, type WatchedFileChange } from '../../src/main/language/scss'
import { settingFor } from '../../src/main/language/servers'
import { onWindows } from './mac-only'

let box: string
let project: string
let home: string

/** A file at `path` below the box, with its folders. */
function file(path: string, content = ''): string {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  return path
}

beforeEach(() => {
  box = realpathSync(mkdtempSync(join(tmpdir(), 'endurance-python-')))
  project = join(box, 'work', 'demo')
  home = join(box, 'home')
  mkdirSync(project, { recursive: true })
  mkdirSync(home, { recursive: true })
})
afterEach(() => rmSync(box, { recursive: true, force: true }))

const poetryCache = (): string => join(home, 'Library/Caches/pypoetry/virtualenvs')

/** The name of the folder that Poetry makes for a project: name, hash of the path, version. */
function poetryEnvName(name: string, folder: string, version: string): string {
  const hash = createHash('sha256').update(realpathSync(folder)).digest('base64url').slice(0, 8)
  return `${name}-${hash}-py${version}`
}

describe('the interpreter of a project', () => {
  it('is the one of a .venv in the project, as uv and Poetry (with virtualenvs.in-project) make it', async () => {
    const python = file(join(project, '.venv/bin/python'))

    expect(await findInterpreter(project, { home })).toEqual({ path: python, source: 'venv' })
  })

  it('is looked for in .venv, venv, env and .env, in that order', async () => {
    const dotEnv = file(join(project, '.env/bin/python'))
    expect((await findInterpreter(project, { home }))?.path).toBe(dotEnv)
    const env = file(join(project, 'env/bin/python'))
    expect((await findInterpreter(project, { home }))?.path).toBe(env)
    const venv = file(join(project, 'venv/bin/python'))
    expect((await findInterpreter(project, { home }))?.path).toBe(venv)
    const dotVenv = file(join(project, '.venv/bin/python'))
    expect((await findInterpreter(project, { home }))?.path).toBe(dotVenv)
  })

  it('skips a folder of that name that is no environment, such as a .env of variables', async () => {
    file(join(project, '.env'), 'SECRET=1\n')
    mkdirSync(join(project, 'venv/lib'), { recursive: true })
    const python = file(join(project, 'env/bin/python3'))

    expect((await findInterpreter(project, { home }))?.path).toBe(python)
  })

  it('is the one that the editor settings of the project name, ahead of any environment folder', async () => {
    file(join(project, '.venv/bin/python'))
    const chosen = file(join(box, 'elsewhere/bin/python'))
    file(
      join(project, '.vscode/settings.json'),
      // Comments and trailing commas are what these files usually have.
      `{\n  // the interpreter\n  "python.defaultInterpreterPath": ${JSON.stringify(chosen)}, /* really */\n}\n`,
    )

    expect(await findInterpreter(project, { home })).toEqual({ path: chosen, source: 'settings' })
  })

  it('leaves a comma inside of a string alone, also in front of a closing brace (IDE-147)', async () => {
    file(join(project, '.venv/bin/python'))
    const chosen = file(join(box, 'odd,} folder/bin/python'))
    file(join(project, '.vscode/settings.json'), `{\n  "python.defaultInterpreterPath": ${JSON.stringify(chosen)},\n}\n`)

    expect(await findInterpreter(project, { home })).toEqual({ path: chosen, source: 'settings' })
  })

  it('takes python.pythonPath too, with ${workspaceFolder}, ~ and relative paths', async () => {
    const inside = file(join(project, 'tools/py/bin/python'))
    const homeBound = file(join(home, 'envs/a/bin/python'))
    const settings = join(project, '.vscode/settings.json')

    file(settings, JSON.stringify({ 'python.pythonPath': '${workspaceFolder}/tools/py/bin/python' }))
    expect((await findInterpreter(project, { home }))?.path).toBe(inside)
    file(settings, JSON.stringify({ 'python.pythonPath': './tools/py/bin/python' }))
    expect((await findInterpreter(project, { home }))?.path).toBe(inside)
    file(settings, JSON.stringify({ 'python.pythonPath': '~/envs/a/bin/python' }))
    expect((await findInterpreter(project, { home }))?.path).toBe(homeBound)
  })

  it('does not take a setting that names no file, or only a program name', async () => {
    const venv = file(join(project, '.venv/bin/python'))
    const settings = join(project, '.vscode/settings.json')

    file(settings, JSON.stringify({ 'python.defaultInterpreterPath': 'python3' }))
    expect((await findInterpreter(project, { home }))?.path).toBe(venv)
    file(settings, JSON.stringify({ 'python.defaultInterpreterPath': '${workspaceFolder}/gone/bin/python' }))
    expect((await findInterpreter(project, { home }))?.path).toBe(venv)
    file(settings, '{ this is not json')
    expect((await findInterpreter(project, { home }))?.path).toBe(venv)
  })

  it('is the environment that Poetry made for this folder in its cache', async () => {
    file(join(project, 'pyproject.toml'), '[tool.poetry]\nname = "My App"\nversion = "0.1.0"\n')
    const cache = poetryCache()
    mkdirSync(join(box, 'work', 'other'))
    file(join(cache, poetryEnvName('my_app', join(box, 'work', 'other'), '3.12'), 'bin/python'))
    file(join(cache, poetryEnvName('my_app', project, '3.9'), 'bin/python'))
    const newest = file(join(cache, poetryEnvName('my_app', project, '3.12'), 'bin/python'))

    expect(await findInterpreter(project, { home })).toEqual({ path: newest, source: 'poetry' })
  })

  it('finds the Poetry environment of a project that is a link, and of one named in [project]', async () => {
    const real = join(box, 'real')
    mkdirSync(real)
    symlinkSync(real, join(box, 'link'))
    file(join(real, 'pyproject.toml'), '[project]\nname = "tool"\n\n[tool.poetry]\npackages = []\n')
    const python = file(join(poetryCache(), poetryEnvName('tool', real, '3.11'), 'bin/python'))

    expect((await findInterpreter(join(box, 'link'), { home }))?.path).toBe(python)
  })

  it('looks into the cache of another place when that is where Poetry works', async () => {
    file(join(project, 'pyproject.toml'), '[tool.poetry]\nname = "demo"\n')
    const python = file(join(home, '.cache/pypoetry/virtualenvs', poetryEnvName('demo', project, '3.12'), 'bin/python'))

    expect(
      (
        await findInterpreter(project, {
          home,
          poetryCaches: [poetryCache(), join(home, '.cache/pypoetry/virtualenvs')],
        })
      )?.path,
    ).toBe(python)
  })

  describe('named by a configuration file that is not a small regular file (IDE-131)', () => {
    const settingsFile = (): string => join(project, '.vscode/settings.json')

    it('is not read from a settings file that is far larger than any real one', async () => {
      const python = file(join(project, 'tools/python'))
      const padding = ' '.repeat(300 * 1024)
      // JSON.stringify: a Windows path holds backslashes, which a JSON string has to escape.
      file(settingsFile(), `{ "python.defaultInterpreterPath": ${JSON.stringify(python)}${padding} }`)

      expect(await findInterpreter(project, { home })).toBeNull()
    })

    it('is read from one of ordinary size', async () => {
      const python = file(join(project, 'tools/python'))
      file(settingsFile(), `{ "python.defaultInterpreterPath": ${JSON.stringify(python)} }`)

      expect(await findInterpreter(project, { home })).toEqual({ path: python, source: 'settings' })
    })

    it.skipIf(onWindows)(
      'is not waited for when the file is a FIFO, which a reader would block on for good',
      async () => {
        mkdirSync(join(project, '.vscode'))
        execFileSync('mkfifo', [settingsFile()])
        execFileSync('mkfifo', [join(project, 'pyproject.toml')])

        expect(await findInterpreter(project, { home })).toBeNull()
      },
    )

    it('is not taken from a folder that has the name of the file', async () => {
      mkdirSync(settingsFile(), { recursive: true })

      expect(await findInterpreter(project, { home })).toBeNull()
    })
  })

  it('is nothing for a project without any of this', async () => {
    file(join(project, 'pyproject.toml'), '[project]\nname = "demo"\n')

    expect(await findInterpreter(project, { home })).toBeNull()
  })
})

describe('which changes matter to the Python server', () => {
  it('are Python files and stubs, but not what an environment, a cache or a hidden folder holds', () => {
    for (const path of ['a.py', 'app/b.PY', 'stubs/c.pyi']) expect(isPythonPath(path), path).toBe(true)
    for (const path of [
      'a.ts',
      'notes.md',
      '.venv/lib/python3.12/site-packages/x.py',
      'venv/lib/python3.12/site-packages/x.py',
      'app/__pycache__/a.py',
      'node_modules/p/a.py',
      '.git/hooks/a.py',
      'x/.tox/a.py',
    ]) {
      expect(isPythonPath(path), path).toBe(false)
    }
  })
})

describe('the forwarder of file changes, set up for Python', () => {
  // A project that does not exist; on Windows a path needs a drive.
  const root = onWindows ? 'C:\\p\\demo' : '/p/demo'
  const uri = (name: string): string => pathToFileURL(join(root, name)).href
  let sent: WatchedFileChange[][]
  let open: Set<string>

  beforeEach(() => {
    vi.useFakeTimers()
    sent = []
    open = new Set()
  })
  afterEach(() => vi.useRealTimers())

  const forwarder = (files: string[]) =>
    createWatchedFilesForwarder({
      ...pythonWatchOptions,
      isActive: () => true,
      projectRoot: () => root,
      isOpen: (_projectId, each) => open.has(each),
      send: (_projectId, changes) => sent.push(changes),
      isFile: (path) => Promise.resolve(files.map((name) => join(root, name)).includes(path)),
    })

  it('says "created" for a file that is there, which is what makes pyright read it again', async () => {
    forwarder(['a.py']).onPath('p', 'a.py')
    await vi.advanceTimersByTimeAsync(200)

    // For a changed file as for a new one: "changed" alone leaves a new module unresolved.
    expect(sent).toEqual([[{ uri: uri('a.py'), type: 1 }]])
  })

  it('says "deleted" for a file that is gone, and "changed" for one that the editor has open', async () => {
    open.add(uri('open.py'))
    const events = forwarder(['open.py'])
    events.onPath('p', 'gone.py')
    events.onPath('p', 'open.py')
    events.onPath('p', 'a.scss')
    await vi.advanceTimersByTimeAsync(200)

    expect(sent).toEqual([
      [
        { uri: uri('gone.py'), type: 3 },
        { uri: uri('open.py'), type: 2 },
      ],
    ])
  })
})

describe('the settings of the Python server', () => {
  it('name the interpreter, and let pyright look at the files that are open', async () => {
    const python = file(join(project, '.venv/bin/python'))

    const settings = await pyrightSettings(project, { home })

    expect(settingFor(settings, 'python.pythonPath')).toBe(python)
    expect(settingFor(settings, 'python.analysis')).toMatchObject({ diagnosticMode: 'openFilesOnly' })
  })

  it('leave the interpreter out when none is found, so that pyright asks the python on the PATH', async () => {
    const settings = await pyrightSettings(project, { home })

    expect(settingFor(settings, 'python.pythonPath')).toBeNull()
    expect(settingFor(settings, 'python.analysis')).toMatchObject({ autoSearchPaths: true })
  })

  it('answer the other section that pyright asks for with an object', async () => {
    expect(settingFor(await pyrightSettings(project, { home }), 'pyright')).toEqual({})
  })
})
