// Run by Electron as plain Node (no window, no app), with the Resources folder of the packaged
// app: reads the built main process and preload script from `app.asar`, and resolves every
// package they import the way the packaged app would. Exits with 1 and the names of those it
// does not find.
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { externalImports } from './packaged-imports.mts'

const resources = process.argv[2]
if (!resources) {
  console.error('No Resources folder given')
  process.exit(1)
}

const asar = join(resources, 'app.asar')
const wanted = new Map<string, string[]>()
for (const folder of ['main', 'preload']) {
  const directory = join(asar, 'out', folder)
  for (const file of readdirSync(directory).filter((name) => name.endsWith('.js'))) {
    for (const name of externalImports(readFileSync(join(directory, file), 'utf8'))) {
      wanted.set(name, [...(wanted.get(name) ?? []), `out/${folder}/${file}`])
    }
  }
}

const fromMain = createRequire(join(asar, 'out', 'main', 'index.js'))
const missing: string[] = []
for (const [name, users] of wanted) {
  try {
    fromMain.resolve(name)
  } catch {
    missing.push(`${name} (imported by ${users.join(', ')})`)
  }
}

if (missing.length > 0) {
  console.error(`The packaged app is missing what its code imports:\n  ${missing.join('\n  ')}`)
  process.exit(1)
}
console.log(`Every import of the main process and the preload script resolves: ${wanted.size} package(s).`)
