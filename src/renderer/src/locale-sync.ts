import type { AppApi } from '../../shared/app'
import type { Locale } from '../../shared/i18n'
import { locale } from './i18n'

/**
 * Makes the UI speak the language the main process has chosen (IDE-125): the one it has now, and
 * every one it changes to later. It is called before the first render, so that the page never
 * shows a language that is then replaced. A failed request leaves the language the page has.
 */
export async function syncLocale(
  bridge: Pick<AppApi, 'locale' | 'onLocaleChanged'>,
  page: { documentElement: { lang: string } } = document,
): Promise<void> {
  const use = (next: Locale): void => {
    locale.value = next
    page.documentElement.lang = next
  }
  // Subscribed first, so that a change during the request is not lost.
  bridge.onLocaleChanged(use)
  try {
    use(await bridge.locale())
  } catch (error) {
    console.error(error)
  }
}
