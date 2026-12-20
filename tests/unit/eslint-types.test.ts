import { ESLint } from 'eslint'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../..')

/** The rules that report for `code`, as if it were the file `path` (which has to exist). */
async function reported(path: string, code: string): Promise<string[]> {
  const eslint = new ESLint({ cwd: root })
  const [result] = await eslint.lintText(code, { filePath: resolve(root, path) })
  return (result?.messages ?? []).map((message) => message.ruleId ?? 'parse error')
}

// Loading the type information of the whole program takes a few seconds.
describe('lint rules that need types (IDE-202)', () => {
  it('reports a promise that nobody awaits in the main process', { timeout: 120_000 }, async () => {
    const code = 'async function save(): Promise<void> {}\nexport function run(): void {\n  save()\n}\n'
    expect(await reported('src/main/user-data.ts', code)).toContain('@typescript-eslint/no-floating-promises')
  })

  it('reports an async function where a callback has to return nothing', { timeout: 120_000 }, async () => {
    const code = "export function run(): void {\n  [1].forEach(async () => {})\n  setTimeout(async () => {}, 1)\n}\n"
    expect(await reported('src/main/user-data.ts', code)).toContain('@typescript-eslint/no-misused-promises')
  })

  it('lets a promise that is awaited or marked with void pass', { timeout: 120_000 }, async () => {
    const code = 'async function save(): Promise<void> {}\nexport async function run(): Promise<void> {\n  await save()\n  void save()\n}\n'
    expect(await reported('src/main/user-data.ts', code)).toEqual([])
  })
})
