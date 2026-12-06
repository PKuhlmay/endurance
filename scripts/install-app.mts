// `pnpm install:app`: copies the app that `pnpm build` made to /Applications.
import { execFileSync } from 'node:child_process'
import { builtApp, bundleName } from './app-bundle.mts'
import { installApp } from './install.mts'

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
