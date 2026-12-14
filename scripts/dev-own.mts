// `pnpm dev:own`: `pnpm dev` with a data folder of its own, so that it can run while the installed
// Endurance has the real one. A script, since `$HOME` in package.json is nothing to Windows.
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const electronVite = resolve(import.meta.dirname, '../node_modules/electron-vite/bin/electron-vite.js')
const { status } = spawnSync(process.execPath, [electronVite, 'dev'], {
  stdio: 'inherit',
  env: { ...process.env, ENDURANCE_USER_DATA: join(homedir(), '.endurance-dev') },
})
process.exitCode = status ?? 1
