/*
 * Switches that open a door into the process: a program that can reach the debugging port, load
 * an extension or name the program that a helper starts runs code under the identity of the app,
 * with the privacy permissions that the user has given it. The fuses (`package-app.mts`) switch
 * off Node's own `--inspect` and `NODE_OPTIONS`; Chromium's switches are no fuse, so the app
 * refuses them itself (IDE-140).
 */

/** Lower case, without the dashes. */
const refusedNames: ReadonlySet<string> = new Set([
  // Remote debugging: drives the page and the main process.
  'remote-debugging-port',
  'remote-debugging-pipe',
  'remote-debugging-address',
  'remote-allow-origins',
  // Node's debugger and V8's flags (`--js-flags=--inspect`, natives syntax and the like).
  'inspect',
  'inspect-brk',
  'inspect-port',
  'inspect-publish-uid',
  'debug',
  'debug-brk',
  'debug-port',
  'js-flags',
  // Code that is loaded into the browser.
  'load-extension',
  'disable-extensions-except',
  // The program that Chromium puts in front of, or in place of, one of its helpers.
  'renderer-cmd-prefix',
  'utility-cmd-prefix',
  'zygote-cmd-prefix',
  'gpu-launcher',
  'ppapi-plugin-launcher',
  'browser-subprocess-path',
])

/**
 * The first switch of the command line that an installed app does not start with, as it was
 * written (without its value), or null. Chromium takes `--name`, `-name` and, on Windows,
 * `/name`, in any case, and stops reading switches at a bare `--`. The first entry is the program.
 * An app that is not packaged takes everything: `pnpm dev` and Playwright start it with the
 * inspect and remote debugging switches.
 */
export function refusedSwitch(argv: readonly string[], packaged: boolean, platform: NodeJS.Platform): string | null {
  if (!packaged) return null
  for (const argument of argv.slice(1)) {
    if (argument === '--') return null
    const dashes = /^--?/.exec(argument)?.[0] ?? (platform === 'win32' && argument.startsWith('/') ? '/' : '')
    if (dashes === '') continue
    const written = argument.split('=')[0] ?? ''
    if (refusedNames.has(written.slice(dashes.length).toLowerCase())) return written
  }
  return null
}
