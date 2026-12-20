// The Electron side of the update run (scripts/update-run.mts): a main process without a window
// that asks the local feed the way the installed app asks GitHub, with the code of the app
// (src/main/update/updater.ts) and the real electron-updater, then downloads what the feed
// offers. It reports each step as a line `UPDATE-RUN {json}` on stdout. Never part of the app.
import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import { createReleaseChecker } from '../src/main/update/updater'

const report = (event: string, data: Record<string, unknown> = {}): void =>
  console.log(`UPDATE-RUN ${JSON.stringify({ event, ...data })}`)

const feed = process.env['UPDATE_RUN_FEED']
if (!feed) throw new Error('UPDATE_RUN_FEED names the feed to ask.')

// A dev app is not "packaged", and electron-updater then does nothing unless told to.
autoUpdater.forceDevUpdateConfig = true
// A Mac does not put the app in the Dock for this.
if (process.platform === 'darwin') app.dock?.hide()

void app.whenReady().then(async () => {
  let exitCode = 0
  try {
    const check = createReleaseChecker(() => report('restart-failed'), { provider: 'generic', url: feed })
    const found = await check()
    report('checked', { version: found?.version ?? null, notes: found?.notes ?? null })
    if (found !== null) {
      try {
        let last = -1
        await found.download((fraction) => {
          const percent = fraction === null ? -1 : Math.round(fraction * 100)
          if (percent !== last) report('progress', { percent })
          last = percent
        })
        report('downloaded')
      } catch (error) {
        const failure = error as Error & { code?: string }
        report('download-failed', { code: failure.code ?? null, message: failure.message })
      }
    }
  } catch (error) {
    report('check-failed', { message: error instanceof Error ? error.message : String(error) })
    exitCode = 1
  }
  app.exit(exitCode)
})
