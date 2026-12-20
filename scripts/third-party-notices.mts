// `pnpm notices`: writes the license texts of all production dependencies into one file that
// ships inside the app (src/renderer/public/licenses/). Vite bundles most of these packages into
// the renderer and main files, so their LICENSE files would not travel with the app otherwise.
// Run it after changing dependencies and commit the result.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

interface Listed {
  name: string
  versions: string[]
  paths: string[]
  license: string
}

const root = resolve(import.meta.dirname, '..')
const output = join(root, 'src', 'renderer', 'public', 'licenses', 'THIRD-PARTY-NOTICES.txt')

const listed = JSON.parse(
  // pnpm is `pnpm.cmd` on Windows, which Node only starts through a shell (fixed arguments).
  execFileSync('pnpm', ['licenses', 'list', '--prod', '--json'], {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  }),
) as Record<string, Listed[]>

/** The text of the first LICENSE-like file in a package folder, or null. */
function licenseTextOf(folder: string): string | null {
  const file = readdirSync(folder).find((name) => /^(licen[cs]e|copying)(\.[a-z]+)?$/i.test(name))
  return file && existsSync(join(folder, file)) ? readFileSync(join(folder, file), 'utf8').trim() : null
}

// Packages with the same text share one entry.
const byText = new Map<string, string[]>()
const missing: string[] = []
for (const packages of Object.values(listed)) {
  for (const { name, versions, paths, license } of packages) {
    const text = paths.map(licenseTextOf).find((found) => found !== null) ?? null
    if (text === null) {
      missing.push(`${name} (${license})`)
      continue
    }
    byText.set(text, [...(byText.get(text) ?? []), `${name} ${versions.join(', ')} (${license})`])
  }
}

const rule = '='.repeat(78)
const sections = [...byText.entries()]
  .sort(([, a], [, b]) => (a[0] ?? '').localeCompare(b[0] ?? ''))
  .map(([text, names]) => `${rule}\n${names.sort().join('\n')}\n${rule}\n\n${text}\n`)

const head =
  'Endurance is licensed under the GNU General Public License v3.0 or later (see LICENSE).\n' +
  'It contains the following third-party software, each under its own license:\n\n'
const tail = missing.length
  ? `\n${rule}\nNo license file ships with these packages; the license named is the one in\ntheir package.json:\n${missing.sort().join('\n')}\n`
  : ''
writeFileSync(output, head + sections.join('\n') + tail)
console.log(`${byText.size} license texts for ${[...byText.values()].flat().length} packages, ${missing.length} without a file`)
