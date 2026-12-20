// Checks that every package the built main process and preload script import is in the packaged
// app (IDE-200). Vite bundles most packages; the rest are in hand-kept lists (package-app.mts,
// language-servers.mts, updater-package.mts), and a package that is missing from them only shows
// when the app starts and reaches the import.
import { execFileSync } from 'node:child_process'
import { builtinModules, createRequire } from 'node:module'
import { resolve } from 'node:path'
import { nodeEnvironment, resourcesOf } from './app-bundle.mts'

const builtins = new Set(builtinModules)
// `require("x")` and `import("x")`; `import "x"`; `import … from "x"` and `export … from "x"`.
const specifier =
  /\b(?:require|import)\s*\(\s*(["'])([^"'\n]+)\1|\bimport\s*(["'])([^"'\n]+)\3|\b(?:import|export)\b[^;"'`]*?\bfrom\s*(["'])([^"'\n]+)\5/g

/** The packages that `source` loads by name, sorted: not Node's modules, Electron or relative files. */
export function externalImports(source: string): string[] {
  const found = new Set<string>()
  for (const match of source.matchAll(specifier)) {
    const name = match[2] ?? match[4] ?? match[6] ?? ''
    if (name.startsWith('.') || name.startsWith('/') || name.startsWith('node:')) continue
    if (name === 'electron' || builtins.has(name.split('/')[0] ?? '')) continue
    found.add(name)
  }
  return [...found].sort()
}

/** Throws unless every package that out/main and out/preload import resolves inside the app. */
export function verifyPackagedImports(bundle: string): void {
  // The Electron of this checkout stands in for the packaged app, as in verifyPackagedPty.
  const electron = createRequire(import.meta.url)('electron') as unknown as string
  execFileSync(electron, [resolve(import.meta.dirname, 'check-packaged-imports.mts'), resourcesOf(bundle)], {
    stdio: 'inherit',
    timeout: 30_000,
    env: nodeEnvironment(),
  })
}
