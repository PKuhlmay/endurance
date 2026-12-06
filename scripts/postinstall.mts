// Runs after `pnpm install`, next to the download of the Electron binary.
import { dirname } from 'node:path'
import { createRequire } from 'node:module'
import { makeSpawnHelperExecutable } from './node-pty.mts'

const require = createRequire(import.meta.url)
makeSpawnHelperExecutable(dirname(require.resolve('node-pty/package.json')))
