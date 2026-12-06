// What the specs of the Vue server share: a Vue project in a project tab, files opened and
// moved to through the stores of the page, and the processes of the app found through `ps`.
import type { Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeVueProject } from '../vue-project'
import { expect, type Endurance } from './harness'

interface StoresOfTheApp {
  get(name: 'projects'): { projects: { id: string; root: string }[] }
  get(name: 'editor'): {
    openFile(projectId: string, path: string): void
    showFile(
      projectId: string,
      path: string,
      position: { line: number; column: number; length: number },
    ): void
    bufferOf(projectId: string, path: string): object | undefined
    stateOfBuffer(buffer: object): { doc: { toString(): string } } | undefined
  }
}

/** Runs `action` in the page with the stores and the project that has this root. */
async function inStores<T>(
  page: Page,
  root: string,
  action: 'open' | 'show' | 'text',
  path: string,
  place: [number, number] = [1, 1],
): Promise<T> {
  return page.evaluate(
    ([projectRoot, kind, file, target]) => {
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: StoresOfTheApp } } } }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s
      const project = stores.get('projects').projects.find((each) => each.root === projectRoot)
      if (!project) throw new Error(`Not open: ${projectRoot}`)
      const editor = stores.get('editor')
      if (kind === 'open') editor.openFile(project.id, file)
      else if (kind === 'show') {
        editor.showFile(project.id, file, { line: target[0], column: target[1], length: 0 })
      } else {
        const buffer = editor.bufferOf(project.id, file)
        return buffer ? editor.stateOfBuffer(buffer)?.doc.toString() : undefined
      }
      return undefined
    },
    [root, action, join(root, path), place] as const,
  ) as Promise<T>
}

export async function openFile(page: Page, root: string, name: string): Promise<void> {
  await inStores<undefined>(page, root, 'open', name)
}

/** Puts the cursor at a place, the way the search does when a hit is chosen. Counted from 1. */
export async function goTo(
  page: Page,
  root: string,
  name: string,
  line: number,
  column: number,
): Promise<void> {
  await inStores<undefined>(page, root, 'show', name, [line, column])
  await expect(page.getByTestId('cursor-position')).toHaveText(`Zeile ${line}, Spalte ${column}`)
}

/** The text that the editor holds for an open file: not the file's, as long as it is unsaved. */
export const textInEditor = (page: Page, root: string, name: string): Promise<string | undefined> =>
  inStores<string | undefined>(page, root, 'text', name)

/** A project tab with the sample Vue project (`tests/vue-project.ts`) and the changes given. */
export async function vueProject(
  endurance: Endurance,
  files: Record<string, string> = {},
  name = 'demo',
): Promise<string> {
  const [root = ''] = await endurance.openProjects(name)
  writeVueProject(root, files)
  return root
}

/** A file of the project changed from outside; a file that is open and clean follows. */
export const writeOnDisk = (root: string, name: string, text: string): void =>
  writeFileSync(join(root, name), text)

export const code = (page: Page, name: string): Locator =>
  page.getByRole('textbox', { name, exact: true })
export const errorsUnderlined = (page: Page, name: string): Locator =>
  code(page, name).locator('.cm-lintRange-error')

export interface Process {
  pid: number
  command: string
}

/** What the app has started and not ended: its children, and theirs. */
export function descendants(rootPid: number): Process[] {
  const table = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .flatMap((line): { pid: number; ppid: number; command: string }[] => {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
      return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] ?? '' }] : []
    })
  const found: Process[] = []
  const queue = [rootPid]
  for (let parent = queue.shift(); parent !== undefined; parent = queue.shift()) {
    for (const child of table.filter(({ ppid }) => ppid === parent)) {
      found.push({ pid: child.pid, command: child.command })
      queue.push(child.pid)
    }
  }
  return found
}

export type Program = 'vtsls.js' | 'vue-language-server.js' | 'tsserver.js'

export const servers = (endurance: Endurance, program: Program): Process[] =>
  descendants(endurance.app.process().pid ?? 0).filter(({ command }) => command.includes(program))
