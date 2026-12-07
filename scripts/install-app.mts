// `pnpm install:app`: copies the app that `pnpm build` made to /Applications.
import { execFileSync } from 'node:child_process'
import { buildPlatform, builtApp, bundleName } from './app-bundle.mts'
import { installApp } from './install.mts'

// Installing into /Applications is a Mac feature. A Linux build is run from its AppImage.
if (buildPlatform !== 'darwin') {
  console.error('pnpm install:app only installs on a Mac. On Linux, make the AppImage with pnpm release and run that file.')
  process.exit(1)
}

const target = `/Applications/${bundleName}.app`

const runningExecutables = (): string[] =>
  execFileSync('/bin/ps', ['-axww', '-o', 'comm='], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  }).split('\n')

try {
  installApp({ source: builtApp, target, runningExecutables })
  console.log(`Installiert: ${target}`)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
