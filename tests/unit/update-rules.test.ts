import { describe, expect, it } from 'vitest'
import { resolve } from '../../src/shared/i18n'
import {
  checkFailureText,
  checkIntervalMs,
  checkOutcome,
  compareVersions,
  installBlock,
  isCheckDue,
  parseVersion,
  releaseNotesText,
  releasesUrl,
  shouldCheckAtStart,
  updatesCanReplaceThemselves,
} from '../../src/main/update/rules'

const sign = (n: number): number => Math.sign(n)

describe('parseVersion', () => {
  it('reads major, minor, patch and the pre-release identifiers', () => {
    expect(parseVersion('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: [] })
    expect(parseVersion('1.0.0-rc.1')).toEqual({ major: 1, minor: 0, patch: 0, prerelease: ['rc', '1'] })
  })

  it('accepts a leading v and ignores build metadata', () => {
    expect(parseVersion('v1.8.0')).toEqual({ major: 1, minor: 8, patch: 0, prerelease: [] })
    expect(parseVersion('1.0.0+abc123')).toEqual({ major: 1, minor: 0, patch: 0, prerelease: [] })
  })

  it('rejects anything that is not a version', () => {
    expect(parseVersion('')).toBeNull()
    expect(parseVersion('1.2')).toBeNull()
    expect(parseVersion('latest')).toBeNull()
    expect(parseVersion('1.2.3-')).toBeNull()
  })
})

describe('compareVersions', () => {
  it('compares the numbers as numbers, not as text', () => {
    expect(sign(compareVersions('1.8.0', '1.8.0'))).toBe(0)
    expect(sign(compareVersions('1.10.0', '1.9.0'))).toBe(1)
    expect(sign(compareVersions('1.0.0', '2.0.0'))).toBe(-1)
    expect(sign(compareVersions('1.2.10', '1.2.9'))).toBe(1)
  })

  it('puts a pre-release before its release: rc.1 < rc.2 < 1.0.0', () => {
    expect(sign(compareVersions('1.0.0-rc.1', '1.0.0-rc.2'))).toBe(-1)
    expect(sign(compareVersions('1.0.0-rc.2', '1.0.0'))).toBe(-1)
    expect(sign(compareVersions('1.0.0', '1.0.0-rc.2'))).toBe(1)
    expect(sign(compareVersions('1.0.0-rc.10', '1.0.0-rc.9'))).toBe(1)
  })

  it('follows the pre-release order of semver', () => {
    const ordered = [
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-rc.1',
      '1.0.0',
    ]
    for (let i = 1; i < ordered.length; i++) {
      expect(sign(compareVersions(ordered[i - 1] ?? '', ordered[i] ?? ''))).toBe(-1)
    }
  })

  it('does not let build metadata change the order', () => {
    expect(sign(compareVersions('1.0.0+1', '1.0.0+2'))).toBe(0)
  })

  it('throws on a text that is not a version', () => {
    expect(() => compareVersions('1.0', '1.0.0')).toThrow()
  })
})

describe('isCheckDue', () => {
  const now = 1_700_000_000_000

  it('is due when there was no check yet', () => {
    expect(isCheckDue(null, now)).toBe(true)
  })

  it('is not due within a day of the last check and due from a day on', () => {
    expect(isCheckDue(now - 60_000, now)).toBe(false)
    expect(isCheckDue(now - checkIntervalMs + 1, now)).toBe(false)
    expect(isCheckDue(now - checkIntervalMs, now)).toBe(true)
  })

  it('checks when the last check lies in the future, as after a clock change', () => {
    expect(isCheckDue(now + 60_000, now)).toBe(true)
  })
})

describe('shouldCheckAtStart', () => {
  const now = 1_700_000_000_000

  it('never checks when the automatic check is off', () => {
    expect(shouldCheckAtStart(false, null, now)).toBe(false)
    expect(shouldCheckAtStart(false, now - 2 * checkIntervalMs, now)).toBe(false)
  })

  it('checks when it is on and a day has passed', () => {
    expect(shouldCheckAtStart(true, null, now)).toBe(true)
    expect(shouldCheckAtStart(true, now - 2 * checkIntervalMs, now)).toBe(true)
    expect(shouldCheckAtStart(true, now - 1000, now)).toBe(false)
  })
})

describe('checkOutcome', () => {
  it('tells a manual check that nothing is new, and an automatic one nothing at all', () => {
    expect(checkOutcome('manual', null, null)).toBe('upToDate')
    expect(checkOutcome('automatic', null, null)).toBe('silent')
  })

  it('shows a new version to both kinds of check when none was skipped', () => {
    expect(checkOutcome('manual', '1.9.0', null)).toBe('show')
    expect(checkOutcome('automatic', '1.9.0', null)).toBe('show')
  })

  it('does not report a skipped version again to an automatic check, but still to a manual one', () => {
    expect(checkOutcome('automatic', '1.9.0', '1.9.0')).toBe('silent')
    expect(checkOutcome('manual', '1.9.0', '1.9.0')).toBe('show')
  })

  it('reports a version newer than the skipped one to an automatic check', () => {
    expect(checkOutcome('automatic', '1.9.1', '1.9.0')).toBe('show')
    expect(checkOutcome('automatic', '1.0.0', '1.0.0-rc.2')).toBe('show')
    expect(checkOutcome('automatic', '1.0.0-rc.2', '1.0.0-rc.1')).toBe('show')
  })

  it('keeps quiet about an older version than the skipped one', () => {
    expect(checkOutcome('automatic', '1.0.0-rc.1', '1.0.0-rc.2')).toBe('silent')
    expect(checkOutcome('automatic', '1.0.0-rc.2', '1.0.0')).toBe('silent')
  })

  it('ignores a stored skip that is not a version', () => {
    expect(checkOutcome('automatic', '1.9.0', 'garbage')).toBe('show')
  })
})

describe('what can install an update by itself', () => {
  // IDE-201: Squirrel.Mac refuses an update that is not signed like the running app. The Windows
  // installer and the AppImage are not signed, so the one check there is a checksum from the same
  // release: whoever could publish a release would reach every installed app.
  it('is the installed Mac app only, whatever a Linux app says about being an AppImage', () => {
    expect(updatesCanReplaceThemselves('darwin')).toBe(true)
    expect(updatesCanReplaceThemselves('win32')).toBe(false)
    expect(updatesCanReplaceThemselves('linux')).toBe(false)
  })

  it('says why not, and points to the page of the releases', () => {
    expect(installBlock('darwin')).toBeNull()
    for (const platform of ['win32', 'linux']) {
      expect(resolve('de', installBlock(platform) ?? '')).toMatch(/nicht signiert.*Download-Seite/)
      expect(resolve('en', installBlock(platform) ?? '')).toMatch(/not signed.*download page/)
    }
    expect(releasesUrl).toBe('https://github.com/PKuhlmay/endurance/releases')
  })
})

describe('checkFailureText', () => {
  it('names the failure and keeps the message of the error', () => {
    expect(resolve('de', checkFailureText(new Error('net::ERR_INTERNET_DISCONNECTED')))).toBe(
      'Suche nach Updates fehlgeschlagen: net::ERR_INTERNET_DISCONNECTED',
    )
    expect(resolve('de', checkFailureText('offline'))).toBe('Suche nach Updates fehlgeschlagen: offline')
  })
})

describe('releaseNotesText', () => {
  it('turns the HTML of a GitHub release into plain text', () => {
    const html =
      '<h3>English</h3>\n<ul>\n<li>Adds <code>auto-update</code> &amp; more</li>\n<li>Second</li>\n</ul>\n' +
      '<h3>Deutsch</h3>\n<p>Neu: Updates</p>'
    expect(releaseNotesText(html)).toBe(
      'English\n\n- Adds auto-update & more\n- Second\n\nDeutsch\n\nNeu: Updates',
    )
  })

  it('keeps text that is not HTML, and never lets an entity become a tag', () => {
    expect(releaseNotesText('Just text\nin two lines')).toBe('Just text\nin two lines')
    expect(releaseNotesText('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('<script>alert(1)</script>')
  })

  it('takes the notes of every version when the feed lists several', () => {
    expect(
      releaseNotesText([
        { version: '1.9.0', note: '<p>Nine</p>' },
        { version: '1.8.0', note: null },
        { version: '1.7.0', note: '<p>Seven</p>' },
      ]),
    ).toBe('Nine\n\nSeven')
  })

  it('is empty when there are no notes', () => {
    expect(releaseNotesText(null)).toBe('')
    expect(releaseNotesText(undefined)).toBe('')
    expect(releaseNotesText('  \n ')).toBe('')
  })
})
