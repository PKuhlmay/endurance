import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../..')
const read = (path: string): string => readFileSync(join(root, path), 'utf8')

// IDE-201: with the hardened runtime, a program in a terminal of the app that asks for the
// microphone, the camera or AppleScript is refused without a question unless the app has the
// entitlement and the text for the dialog. One without the other does not work.
describe('what a program in a terminal may ask macOS for', () => {
  const plist = read('resources/entitlements.mac.plist')
  const packaging = read('scripts/package-app.mts')
  const pairs = [
    ['com.apple.security.device.audio-input', 'NSMicrophoneUsageDescription'],
    ['com.apple.security.device.camera', 'NSCameraUsageDescription'],
    ['com.apple.security.automation.apple-events', 'NSAppleEventsUsageDescription'],
  ] as const

  it.each(pairs)('has the entitlement %s and the text %s together', (entitlement, description) => {
    expect(plist).toContain(`<key>${entitlement}</key>\n  <true/>`)
    expect(packaging).toMatch(new RegExp(`${description}: '[^']+'`))
  })
})
