declare global {
  // Set by an end-to-end test, in the main process of the app under test.
  var testClipboard: ((text: string) => void) | undefined
  var testOpenExternal: ((url: string) => void) | undefined
  var testShowInFinder: ((path: string) => void) | undefined
}

/**
 * Where a folder for the Finder goes. A hidden test run never brings the Finder to the front: it
 * only passes the path on to what its test puts in place.
 */
export const finderShower = (
  hiddenTestRun: boolean,
  native: (path: string) => void,
): ((path: string) => void) =>
  hiddenTestRun ? (path) => globalThis.testShowInFinder?.(path) : native

/**
 * Where text for the clipboard goes. A hidden test run never touches the clipboard of this Mac,
 * where somebody may be working: it only passes the text on to what its test puts in place.
 */
export const clipboardWriter = (
  hiddenTestRun: boolean,
  native: (text: string) => void,
): ((text: string) => void) =>
  hiddenTestRun ? (text) => globalThis.testClipboard?.(text) : native

/**
 * Where addresses for the default browser go. A hidden test run never opens one: it only
 * passes the address on to what its test puts in place.
 */
export const externalOpener = (
  hiddenTestRun: boolean,
  native: (url: string) => Promise<void>,
): ((url: string) => Promise<void>) =>
  hiddenTestRun
    ? async (url) => {
        globalThis.testOpenExternal?.(url)
      }
    : native
