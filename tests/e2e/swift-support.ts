// What the specs of the Swift server share (IDE-45, IDE-47): whether Xcode is there, driving the
// editor through the stores of the app, and finding the processes the app has started.
import type { Locator, Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Endurance } from './harness'

/**
 * Whether sourcekit-lsp of an installed Xcode can be found. The real server runs in these specs.
 * `ENDURANCE_SKIP_SWIFT=1` switches them off: on the CI runners the index of the server does not
 * come up, which is a matter of the machine (IDE-126).
 */
export const xcodeInstalled = ((): boolean => {
  if (process.env.ENDURANCE_SKIP_SWIFT) return false
  try {
    return existsSync(execFileSync('/usr/bin/xcrun', ['--find', 'sourcekit-lsp'], { encoding: 'utf8' }).trim())
  } catch {
    return false
  }
})()

interface StoresOfTheApp {
  get(name: 'projects'): { projects: { id: string; root: string }[] }
  get(name: 'editor'): {
    openFile(projectId: string, path: string): void
    showFile(
      projectId: string,
      path: string,
      position: { line: number; column: number; length: number },
    ): void
  }
}

export async function openFile(page: Page, root: string, name: string): Promise<void> {
  await page.evaluate(
    ([projectRoot, path]) => {
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: StoresOfTheApp } } } }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s
      const project = stores.get('projects').projects.find((each) => each.root === projectRoot)
      if (!project) throw new Error(`Not open: ${projectRoot}`)
      stores.get('editor').openFile(project.id, path)
    },
    [root, join(root, name)] as const,
  )
}

/** Puts the cursor at a place, the way the search does when a hit is chosen. Counted from 1. */
export async function goTo(page: Page, root: string, name: string, line: number, column: number): Promise<void> {
  await page.evaluate(
    ([projectRoot, path, place]) => {
      const host = document.querySelector('#app') as unknown as {
        __vue_app__: { config: { globalProperties: { $pinia: { _s: StoresOfTheApp } } } }
      }
      const stores = host.__vue_app__.config.globalProperties.$pinia._s
      const project = stores.get('projects').projects.find((each) => each.root === projectRoot)
      if (!project) throw new Error(`Not open: ${projectRoot}`)
      stores.get('editor').showFile(project.id, path, { line: place[0], column: place[1], length: 0 })
    },
    [root, join(root, name), [line, column]] as const,
  )
  await expect(page.getByTestId('cursor-position')).toHaveText(`Zeile ${line}, Spalte ${column}`)
}

export const code = (page: Page, name: string): Locator => page.getByRole('textbox', { name, exact: true })
export const errorsUnderlined = (page: Page, name: string): Locator =>
  code(page, name).locator('.cm-lintRange-error')
export const serverNotice = (page: Page): Locator => page.getByTestId('language-server')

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

/** The sourcekit-lsp processes of the app (not the compilers it starts to index). */
export const servers = (endurance: Endurance): Process[] =>
  descendants(endurance.app.process().pid ?? 0).filter(({ command }) => /\/sourcekit-lsp(\s|$)/.test(command))
