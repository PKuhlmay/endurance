// A small Python project that the tests of the Python server (IDE-44) use, from the unit tests to
// the app: a real virtual environment (`python3 -m venv`, which needs no network) in `.venv`, with
// one "installed" package that only that environment knows.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const greeterPy = [
  'class Greeter:',
  '    """Says hello to someone."""',
  '',
  '    def __init__(self, name: str) -> None:',
  '        self.name = name',
  '',
  '    def greet(self) -> str:',
  '        return make_greeting(self.name)',
  '',
  '',
  'def make_greeting(name: str) -> str:',
  '    return f"Hello, {name}!"',
  '',
].join('\n')

export const mainPy = [
  'from fakelib import shout',
  '',
  'from app.greeter import Greeter, make_greeting',
  '',
  'greeter = Greeter("Ada")',
  'text = make_greeting("Grace")',
  'loud = shout(text)',
  'broken: int = greeter.greet()',
  'missing = undefined_name',
  'greeter.gr',
  '',
].join('\n')

/** The "installed" package: typed (`py.typed`), so pyright reads its source. */
export const fakelibPy = ['def shout(text: str) -> str:', '    return text.upper()', ''].join('\n')

/** `python3 -m venv .venv` in `root`; returns the folder that packages are installed into. */
export function makeVirtualEnvironment(root: string): string {
  execFileSync('python3', ['-m', 'venv', '--without-pip', join(root, '.venv')], { stdio: 'pipe' })
  return execFileSync(
    join(root, '.venv', 'bin', 'python'),
    ['-c', 'import sysconfig; print(sysconfig.get_paths()["purelib"])'],
    { encoding: 'utf8' },
  ).trim()
}

/** The project with its environment; `withEnvironment` false leaves the environment out. */
export function writePythonProject(root: string, withEnvironment = true): Record<string, string> {
  const files: Record<string, string> = {
    'app/__init__.py': '',
    'app/greeter.py': greeterPy,
    'app/main.py': mainPy,
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
  }
  if (withEnvironment) {
    const packages = makeVirtualEnvironment(root)
    mkdirSync(join(packages, 'fakelib'), { recursive: true })
    writeFileSync(join(packages, 'fakelib', '__init__.py'), fakelibPy)
    writeFileSync(join(packages, 'fakelib', 'py.typed'), '')
  }
  return files
}
