import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MenuItemConstructorOptions } from 'electron'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAppIpc } from '../../src/main/app'
import { applicationMenuTemplate } from '../../src/main/editor/menu'
import type { IpcRegistrar } from '../../src/main/ipc/handle'
import {
  readLanguageChoice,
  saveLanguageChoice,
  systemLanguagesOf,
} from '../../src/main/window/language-choice'
import { locale } from '../../src/renderer/src/i18n'
import { syncLocale } from '../../src/renderer/src/locale-sync'
import { appChannels } from '../../src/shared/app'
import { type Locale, locales } from '../../src/shared/i18n'
import {
  isLanguageChoice,
  languageChoices,
  languageNames,
  resolveLocale,
} from '../../src/shared/i18n/choice'

// The list of the languages once English is there: the resolution is tested against it, so that
// the test does not change when `Locale` is widened.
const de: Locale = 'de'
// Not a `Locale` before English exists; the cast keeps the test compiling until then.
const en = 'en' as unknown as Locale
const both: readonly Locale[] = [de, en]

describe('resolving the language choice', () => {
  it('uses a language that was chosen, whatever the system says', () => {
    expect(resolveLocale(de, ['en-US'], both)).toBe('de')
    expect(resolveLocale(en, ['de-DE'], both)).toBe('en')
  })

  it('follows a German system with German', () => {
    expect(resolveLocale('system', ['de-DE', 'en-US'], both)).toBe('de')
    expect(resolveLocale('system', ['de_AT'], both)).toBe('de')
    expect(resolveLocale('system', ['DE'], both)).toBe('de')
  })

  it('speaks English on any other system', () => {
    expect(resolveLocale('system', ['fr-FR'], both)).toBe('en')
    expect(resolveLocale('system', ['en-GB'], both)).toBe('en')
    expect(resolveLocale('system', [], both)).toBe('en')
  })

  it('takes the first of the preferred languages that the app has', () => {
    expect(resolveLocale('system', ['fr-FR', 'de-CH', 'en-US'], both)).toBe('de')
    expect(resolveLocale('system', ['en-US', 'de-DE'], both)).toBe('en')
  })

  it('falls back to what there is while English is missing', () => {
    expect(resolveLocale('system', ['en-US'], [de])).toBe('de')
    expect(resolveLocale(en, ['de-DE'], [de])).toBe('de')
  })

  it('always answers with one of the app languages', () => {
    for (const choice of languageChoices) {
      for (const system of [[], ['de-DE'], ['en-US'], ['ja-JP'], ['']]) {
        expect(locales).toContain(resolveLocale(choice, system))
      }
    }
  })

  it('knows the name of every language, written in itself', () => {
    expect(Object.keys(languageNames).sort()).toEqual([...locales].sort())
    expect(languageNames.de).toBe('Deutsch')
  })

  it('only accepts "system" and the languages there are', () => {
    expect(['system', ...locales].every(isLanguageChoice)).toBe(true)
    expect([undefined, null, '', 'System', 'fr', 'de-DE', 1].some(isLanguageChoice)).toBe(false)
  })
})

describe('the languages of the system', () => {
  it('are the preferred ones, in the system order', () => {
    expect(
      systemLanguagesOf({ getPreferredSystemLanguages: () => ['de-DE', 'en-US'], getLocale: () => 'en' }),
    ).toEqual(['de-DE', 'en-US'])
  })

  it('are the locale of the app when the system names none', () => {
    expect(systemLanguagesOf({ getPreferredSystemLanguages: () => [], getLocale: () => 'fr' })).toEqual(['fr'])
  })
})

describe('the saved language choice', () => {
  let folder: string
  let file: string

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'endurance-language-'))
    file = join(folder, 'language.json')
  })
  afterEach(() => {
    rmSync(folder, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('knows nothing before one was made', () => {
    expect(readLanguageChoice(file)).toBeNull()
  })

  it.each(languageChoices)('keeps "%s" for the next start', (choice) => {
    saveLanguageChoice(file, choice)
    expect(readLanguageChoice(file)).toBe(choice)
  })

  it('takes the last choice', () => {
    saveLanguageChoice(file, 'system')
    saveLanguageChoice(file, 'de')
    expect(readLanguageChoice(file)).toBe('de')
  })

  it.each([
    ['not JSON', 'de'],
    ['an unknown word', '{"language":"klingon"}'],
    ['the wrong type', '{"language":1}'],
    ['no field', '{}'],
    ['null', 'null'],
  ])('ignores a file with %s', (_name, content) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    writeFileSync(file, content)
    expect(readLanguageChoice(file)).toBeNull()
  })

  it('does not stop the app when the file cannot be written', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const blocker = join(folder, 'a-file')
    writeFileSync(blocker, '')
    // A folder cannot be made below a file.
    expect(() => saveLanguageChoice(join(blocker, 'language.json'), 'de')).not.toThrow()
    expect(console.error).toHaveBeenCalled()
  })

  it('writes plain JSON that can be read by hand', () => {
    saveLanguageChoice(file, 'de')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ language: 'de' })
  })
})

describe('the menu "Sprache"', () => {
  const items = (template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
    template.flatMap((item) => (Array.isArray(item.submenu) ? [item, ...items(item.submenu)] : [item]))
  const build = (language?: Parameters<typeof applicationMenuTemplate>[6]) =>
    applicationMenuTemplate(
      () => {},
      () => {},
      { current: 'system', choose: () => {} },
      undefined,
      undefined,
      undefined,
      language,
    )

  it('sits in "Darstellung", after the appearance', () => {
    const view = build().find((item) => item.label === 'Darstellung')
    const labels = (view?.submenu as MenuItemConstructorOptions[]).map((item) => item.label)
    expect(labels.slice(0, 2)).toEqual(['Erscheinungsbild', 'Sprache'])
  })

  it('offers the system and every language, each in its own', () => {
    const radios = items(build()).filter((item) => item.id?.startsWith('language-'))
    expect(radios.map((item) => item.id)).toEqual(
      ['system', ...locales].map((choice) => `language-${choice}`),
    )
    expect(radios[0]?.label).toBe('Automatisch (wie das System)')
    expect(radios.find((item) => item.id === 'language-de')?.label).toBe('Deutsch')
    expect(radios.every((item) => item.type === 'radio')).toBe(true)
  })

  it('checks what is chosen and passes on a click', () => {
    const choose = vi.fn()
    const radios = items(build({ current: 'de', choose })).filter((item) =>
      item.id?.startsWith('language-'),
    )
    expect(radios.map((item) => [item.id, item.checked])).toEqual(
      languageChoices.map((choice) => [`language-${choice}`, choice === 'de']),
    )
    for (const item of radios) (item.click as () => void)()
    expect(choose.mock.calls).toEqual(languageChoices.map((choice) => [choice]))
  })

  it('checks "system" when nothing was chosen', () => {
    const checked = items(build()).filter((item) => item.id?.startsWith('language-') && item.checked)
    expect(checked.map((item) => item.id)).toEqual(['language-system'])
  })
})

describe('the language over the bridge, main process', () => {
  const handlers = new Map<string, () => unknown>()
  const ipc: IpcRegistrar = {
    on: () => {},
    handle: (channel, _guards, handler) => {
      handlers.set(channel, handler as () => unknown)
    },
  }

  it('answers with the language that is active when asked', async () => {
    let active: Locale = 'de'
    registerAppIpc(ipc, { getName: () => 'Endurance', getVersion: () => '1' }, () => active)
    expect(await handlers.get(appChannels.locale)?.()).toBe('de')
    active = en
    expect(await handlers.get(appChannels.locale)?.()).toBe('en')
  })
})

describe('the language over the bridge, UI', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    locale.value = 'de'
  })
  afterEach(() => vi.restoreAllMocks())

  const page = () => ({ documentElement: { lang: '' } })

  it('takes the language of the main process and writes it on the page', async () => {
    const target = page()
    await syncLocale({ locale: async () => en, onLocaleChanged: () => () => {} }, target)
    expect(locale.value).toBe('en')
    expect(target.documentElement.lang).toBe('en')
  })

  it('follows every change that comes after', async () => {
    const target = page()
    let emit: (next: Locale) => void = () => {}
    await syncLocale(
      {
        locale: async () => 'de',
        onLocaleChanged: (listener) => {
          emit = listener
          return () => {}
        },
      },
      target,
    )
    emit(en)
    expect(locale.value).toBe('en')
    expect(target.documentElement.lang).toBe('en')
  })

  it('keeps the language of the page when the main process does not answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const target = page()
    await syncLocale(
      {
        locale: async () => {
          throw new Error('blocked')
        },
        onLocaleChanged: () => () => {},
      },
      target,
    )
    expect(locale.value).toBe('de')
    expect(console.error).toHaveBeenCalled()
  })
})
