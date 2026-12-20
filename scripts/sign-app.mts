// The signing job of the release (IDE-141): takes the app that `pnpm build` made without a
// Developer ID (`dist/Endurance-darwin-arm64/Endurance.app`, unpacked from the artifact of the
// package workflow), signs it, sends it to Apple and staples the ticket. It uses nothing but
// Node's own modules and Apple's tools, so the job needs no `pnpm install`: the dependency tree
// never runs next to the certificate. Reads the signing settings from the environment
// (apple-settings.mts); `SIGNING_KEYCHAIN` names the keychain the certificate was imported to.
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { builtApp } from './app-bundle.mts'
import { appleSettings } from './apple-settings.mts'
import { notarize, signBundle } from './apple-signing.mts'
import { requireCleanTree } from './clean-tree.mts'

const apple = appleSettings(process.env)
if (!apple?.notary) {
  console.error('::error::A release is signed and notarized: APPLE_SIGNING_IDENTITY and the API key are needed.')
  process.exit(1)
}
if (!existsSync(builtApp)) {
  console.error(`::error::There is no app at ${builtApp}. Unpack the artifact of the package workflow there.`)
  process.exit(1)
}

requireCleanTree(resolve(import.meta.dirname, '..'), process.env)
signBundle(builtApp, apple, process.env['SIGNING_KEYCHAIN'])
notarize(builtApp, apple)
console.log(`\nSigned and notarized: ${builtApp}`)
