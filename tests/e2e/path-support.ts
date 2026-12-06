// What the specs of "copy path" and "open in the browser" share: stand-ins for the clipboard and
// for the default browser, so that a test never touches what somebody works with on this Mac.
import type { ElectronApplication } from '@playwright/test'

declare global {
  // In the main process of the app under test.
  var copiedTexts: string[]
  var openedUrls: string[]
}

/**
 * A hidden test run never writes to the real clipboard (main/files/system.ts); it hands the
 * text to `testClipboard`, which collects it here.
 */
export const stubClipboard = (app: ElectronApplication): Promise<void> =>
  app.evaluate(() => {
    globalThis.copiedTexts = []
    globalThis.testClipboard = (text) => {
      globalThis.copiedTexts.push(text)
    }
  })

/** Everything that was copied since `stubClipboard`, the oldest first. */
export const copiedTexts = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() => [...globalThis.copiedTexts])

/**
 * A hidden test run never opens an address in the real browser (main/files/system.ts); it
 * hands the address to `testOpenExternal`, which collects it here.
 */
export const stubOpenExternal = (app: ElectronApplication): Promise<void> =>
  app.evaluate(() => {
    globalThis.openedUrls = []
    globalThis.testOpenExternal = (url) => {
      globalThis.openedUrls.push(url)
    }
  })

/** Every address that was opened since `stubOpenExternal`, the oldest first. */
export const openedUrls = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() => [...globalThis.openedUrls])
