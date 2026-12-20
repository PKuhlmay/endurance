import { describe, expect, it } from 'vitest'
import { checkIntervalMs } from '../../src/main/update/rules'
import type { UpdateSettings } from '../../src/main/update/settings'
import {
  createUpdater,
  type AvailableUpdate,
  type UpdaterDeps,
} from '../../src/main/update/controller'
import { resolve, type LocalizedText } from '../../src/shared/i18n'
import type { UpdateDialog, UpdateOffer } from '../../src/shared/update'

const now = 1_700_000_000_000

interface Calls {
  checks: number
  downloads: number
  installs: number
  confirms: number
  saved: UpdateSettings[]
  published: (UpdateDialog | null)[]
}

interface Options {
  offered?: string | null
  settings?: Partial<UpdateSettings>
  enabled?: boolean
  blockReason?: string | null
  failCheck?: boolean
  failInstall?: boolean
  confirm?: boolean
  progress?: (number | null)[]
  /** The download waits until the test calls `flags.finishDownload`. */
  slowDownload?: boolean
}

function setup(options: Options = {}) {
  const calls: Calls = { checks: 0, downloads: 0, installs: 0, confirms: 0, saved: [], published: [] }
  const flags = { confirm: options.confirm ?? true, finishDownload: (): void => {} }
  const offer = (version: string): AvailableUpdate => ({
    version,
    notes: `Notes of ${version}`,
    download: async (onProgress) => {
      calls.downloads++
      for (const step of options.progress ?? [0.5, 1]) onProgress(step)
      if (options.slowDownload) await new Promise<void>((resolve) => (flags.finishDownload = resolve))
    },
    install: async () => {
      calls.installs++
      if (options.failInstall) throw new Error('disk full')
    },
  })
  const deps: UpdaterDeps = {
    enabled: options.enabled ?? true,
    currentVersion: '1.8.0',
    blockReason: options.blockReason ?? null,
    check: async () => {
      calls.checks++
      if (options.failCheck) throw new Error('offline')
      return options.offered ? offer(options.offered) : null
    },
    confirmRestart: () => {
      calls.confirms++
      return flags.confirm
    },
    now: () => now,
    settings: { auto: true, lastCheck: null, skipped: null, ...options.settings },
    saveSettings: (settings) => calls.saved.push({ ...settings }),
    publish: (state) => calls.published.push(state),
  }
  return { updater: createUpdater(deps), calls, flags }
}

/** A text of the dialog as the German sentence the user reads. */
const german = (text: LocalizedText | null): string | null => (text === null ? null : resolve('de', text))

/** The dialog with its texts written out in German, to compare it with what the user reads. */
const inGerman = (state: UpdateDialog | null): unknown =>
  state?.kind === 'notice' ? { ...state, text: german(state.text) } : state

const offerOf = (state: UpdateDialog | null): UpdateOffer => {
  if (state?.kind !== 'offer') throw new Error(`No offer: ${JSON.stringify(state)}`)
  return state
}

describe('the check at the start', () => {
  it('looks for an update, remembers the time and shows what it finds', async () => {
    const { updater, calls } = setup({ offered: '1.9.0' })

    await updater.startCheck()

    expect(calls.checks).toBe(1)
    expect(calls.saved.at(-1)).toMatchObject({ lastCheck: now })
    expect(updater.state()).toEqual({
      kind: 'offer',
      version: '1.9.0',
      current: '1.8.0',
      notes: 'Notes of 1.9.0',
      blockReason: null,
      phase: 'ready',
      progress: null,
      error: null,
    })
    expect(calls.published.at(-1)).toEqual(updater.state())
  })

  it('does not look again within a day', async () => {
    const { updater, calls } = setup({ offered: '1.9.0', settings: { lastCheck: now - checkIntervalMs / 2 } })

    await updater.startCheck()

    expect(calls.checks).toBe(0)
    expect(updater.state()).toBeNull()
  })

  it('does not look at all when it is switched off', async () => {
    const { updater, calls } = setup({ offered: '1.9.0', settings: { auto: false } })

    await updater.startCheck()

    expect(calls.checks).toBe(0)
  })

  it('counts a failed attempt as the check of the day, and says nothing', async () => {
    const { updater, calls } = setup({ failCheck: true })

    await updater.startCheck()

    expect(calls.saved.at(-1)).toMatchObject({ lastCheck: now })
    expect(updater.state()).toBeNull()
    expect(calls.published).toEqual([])
  })

  it('says nothing when nothing is new', async () => {
    const { updater } = setup({ offered: null })

    await updater.startCheck()

    expect(updater.state()).toBeNull()
  })

  it('stays silent about a skipped version, and shows a newer one', async () => {
    const skipped = setup({ offered: '1.9.0', settings: { skipped: '1.9.0' } })
    await skipped.updater.startCheck()
    expect(skipped.updater.state()).toBeNull()

    const newer = setup({ offered: '1.9.1', settings: { skipped: '1.9.0' } })
    await newer.updater.startCheck()
    expect(offerOf(newer.updater.state()).version).toBe('1.9.1')
  })

  it('never contacts the feed of an app that is not installed', async () => {
    const { updater, calls } = setup({ offered: '1.9.0', enabled: false })

    await updater.startCheck()

    expect(calls.checks).toBe(0)
    expect(updater.state()).toBeNull()
  })
})

describe('the check from the menu', () => {
  it('checks at once, even right after another check, and says when the app is up to date', async () => {
    const { updater, calls } = setup({ offered: null, settings: { lastCheck: now - 1000, auto: false } })

    await updater.checkNow()

    expect(calls.checks).toBe(1)
    expect(inGerman(updater.state())).toEqual({
      kind: 'notice',
      text: 'Endurance ist auf dem neuesten Stand',
      failed: false,
    })
  })

  it('shows the skipped version again', async () => {
    const { updater } = setup({ offered: '1.9.0', settings: { skipped: '1.9.0' } })

    await updater.checkNow()

    expect(offerOf(updater.state()).version).toBe('1.9.0')
  })

  it('tells that the check failed, and why', async () => {
    const { updater } = setup({ failCheck: true })

    await updater.checkNow()

    expect(inGerman(updater.state())).toEqual({
      kind: 'notice',
      text: 'Suche nach Updates fehlgeschlagen: offline',
      failed: true,
    })
  })

  it('starts no second check while one runs', async () => {
    const { updater, calls } = setup({ offered: null })

    await Promise.all([updater.checkNow(), updater.checkNow()])

    expect(calls.checks).toBe(1)
  })

  it('says that there are updates only in the installed app, and does not look', async () => {
    const { updater, calls } = setup({ offered: '1.9.0', enabled: false })

    await updater.checkNow()

    expect(calls.checks).toBe(0)
    expect(inGerman(updater.state())).toEqual({
      kind: 'notice',
      text: 'Updates gibt es nur in der installierten App.',
      failed: false,
    })
  })

  it('is closed with OK', async () => {
    const { updater, calls } = setup({ offered: null })
    await updater.checkNow()

    updater.dismiss()

    expect(updater.state()).toBeNull()
    expect(calls.published.at(-1)).toBeNull()
  })
})

describe('the dialog', () => {
  it('closes on Später and does not skip the version', async () => {
    const { updater, calls } = setup({ offered: '1.9.0' })
    await updater.startCheck()

    updater.dismiss()

    expect(updater.state()).toBeNull()
    expect(calls.saved.at(-1)?.skipped).toBeNull()
  })

  it('stores the version on "Diese Version überspringen" and closes', async () => {
    const { updater, calls } = setup({ offered: '1.9.0' })
    await updater.startCheck()

    updater.skip()

    expect(updater.state()).toBeNull()
    expect(calls.saved.at(-1)?.skipped).toBe('1.9.0')
  })

  it('does not skip anything while a notice is shown', async () => {
    const { updater, calls } = setup({ offered: null })
    await updater.checkNow()
    const saved = calls.saved.length

    updater.skip()

    expect(calls.saved).toHaveLength(saved)
    expect(updater.state()?.kind).toBe('notice')
  })
})

describe('Installieren und neu starten', () => {
  it('downloads, asks, installs, and shows the progress on the way', async () => {
    const { updater, calls } = setup({ offered: '1.9.0', progress: [0, 0.5, 1] })
    await updater.checkNow()

    await updater.install()

    expect([calls.downloads, calls.confirms, calls.installs]).toEqual([1, 1, 1])
    const phases = calls.published.slice(1).map((state) => {
      const shown = offerOf(state)
      return [shown.phase, shown.progress]
    })
    expect(phases).toEqual([
      ['downloading', null],
      ['downloading', 0],
      ['downloading', 0.5],
      ['downloading', 1],
      ['installing', 1],
    ])
  })

  it('does nothing for an installation that cannot replace itself', async () => {
    const { updater, calls } = setup({ offered: '1.9.0', blockReason: 'Nicht möglich' })
    await updater.checkNow()

    await updater.install()

    expect(offerOf(updater.state()).blockReason).toBe('Nicht möglich')
    expect(calls.downloads).toBe(0)
  })

  it('keeps the downloaded update when the user does not want the restart now', async () => {
    const { updater, calls, flags } = setup({ offered: '1.9.0', confirm: false })
    await updater.checkNow()

    await updater.install()

    expect(calls.installs).toBe(0)
    expect(offerOf(updater.state())).toMatchObject({ phase: 'ready', error: null })

    flags.confirm = true
    await updater.install()

    // Offered again, installed without another download.
    expect([calls.downloads, calls.confirms, calls.installs]).toEqual([1, 2, 1])
  })

  it('shows a failure in the dialog and lets the user try again', async () => {
    const { updater } = setup({ offered: '1.9.0', failInstall: true })
    await updater.checkNow()

    await updater.install()

    const shown = offerOf(updater.state())
    expect(shown.phase).toBe('ready')
    expect(german(shown.error)).toBe('Update konnte nicht installiert werden: disk full')
  })

  it('cannot be closed, skipped or started again while it works', async () => {
    const { updater, calls, flags } = setup({ offered: '1.9.0', slowDownload: true })
    await updater.checkNow()

    const running = updater.install()
    updater.dismiss()
    updater.skip()
    void updater.install()

    expect(offerOf(updater.state()).phase).toBe('downloading')
    expect(calls.saved.at(-1)?.skipped).toBeNull()
    flags.finishDownload()
    await running
    expect([calls.downloads, calls.installs]).toEqual([1, 1])
  })

  it('is open again, without a way to install, when the restart was called off by the page', async () => {
    const { updater } = setup({ offered: '1.9.0' })
    await updater.checkNow()
    await updater.install()

    updater.restartAborted()

    const shown = offerOf(updater.state())
    expect(shown.phase).toBe('ready')
    expect(german(shown.error)).toMatch(/Neustart wurde abgebrochen/)
    expect(german(shown.blockReason)).toMatch(/Das Update ist geladen/)
  })
})

describe('the switch for the automatic check', () => {
  it('is remembered', () => {
    const { updater, calls } = setup()
    expect(updater.auto()).toBe(true)

    updater.setAuto(false)

    expect(updater.auto()).toBe(false)
    expect(calls.saved.at(-1)?.auto).toBe(false)
    updater.setAuto(true)
    expect(calls.saved.at(-1)?.auto).toBe(true)
  })
})
