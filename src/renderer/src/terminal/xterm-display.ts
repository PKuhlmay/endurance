import '@xterm/xterm/css/xterm.css'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import type { WebglAddon } from '@xterm/addon-webgl'
import { Terminal } from '@xterm/xterm'
import { computed, ref, watch } from 'vue'
import { t } from '../i18n'
import { columnKey } from '../column-keys'
import { navigationKey } from '../navigation-keys'
import { currentPlatform } from '../platform'
import { followReducedMotion } from '../reduced-motion'
import { useFontsStore } from '../stores/fonts'
import { defaultScrollbackLines, type TerminalDisplay, type TerminalDisplayOptions } from './display'
import { loadTerminalFonts, terminalFontFamily } from './fonts'
import { createHtmlLinkProvider, registerHtmlLinkSource } from './html-links'
import { clipboardKey, wordJump } from './keys'
import { screenReaderMode } from './screen-reader'
import { darkSchemeQuery, terminalThemeFor } from './theme'

/** The WebGL addon, once it is loaded; the same for every terminal (IDE-186). */
let webglPack: typeof import('@xterm/addon-webgl') | null = null
let webglPackLoading: Promise<void> | null = null

function loadWebglPack(): Promise<void> {
  webglPackLoading ??= import('@xterm/addon-webgl').then(
    (pack) => {
      webglPack = pack
    },
    (error: unknown) => {
      // Without the addon the terminals draw with the DOM.
      console.warn('No WebGL for the terminals', error)
    },
  )
  return webglPackLoading
}

export function createTerminalDisplay(options: TerminalDisplayOptions): TerminalDisplay {
  const scheme = window.matchMedia(darkSchemeQuery)
  const fonts = useFontsStore()
  const terminal = new Terminal({
    allowProposedApi: true, // for the Unicode addon
    fontFamily: terminalFontFamily,
    fontSize: fonts.sizes.terminal,
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: options.scrollback ?? defaultScrollbackLines,
    // Has to stay off: German keyboards need ⌥ for @ [ ] { } | \ ~
    macOptionIsMeta: false,
    // ConPTY redraws lines itself when the size changes; xterm.js must not wrap them again.
    ...(currentPlatform() === 'win32' ? { windowsPty: { backend: 'conpty' as const } } : {}),
    theme: terminalThemeFor(scheme.matches),
    // Links that programs mark up (OSC 8) do nothing: the app opens no pages. Only the paths to
    // HTML files that it finds itself open, through the link provider below.
    linkHandler: { activate: () => {} },
  })
  // xterm.js counts one cell for emoji by default, where shells count two.
  terminal.loadAddon(new Unicode11Addon())
  terminal.unicode.activeVersion = '11'
  const fitter = new FitAddon()
  terminal.loadAddon(fitter)
  // Paths to HTML files (a page that Claude has made) open in the browser on a click.
  terminal.registerLinkProvider(createHtmlLinkProvider(terminal, options.openHtml))
  // The same paths open from the keyboard too (F9, IDE-170).
  const stopHtmlSource = registerHtmlLinkSource({
    element: () => terminal.element ?? null,
    buffer: () => terminal.buffer.active,
    open: options.openHtml,
  })

  terminal.attachCustomKeyEventHandler((event) => {
    // Not while an input method is composing: Enter then confirms what it offers.
    if (event.isComposing) return true
    // The keys that move around the window are not the program's: without them nobody could
    // leave a terminal by keyboard (IDE-167). xterm.js leaves the event alone, the window takes it.
    // The keys that fold a column away are the window's too (IDE-175).
    if (navigationKey(event) !== null || columnKey(event) !== null) return false
    const clipboard = clipboardKey(event)
    if (clipboard !== null) {
      // Copy writes the selection; paste is left to the browser, whose paste event xterm.js handles.
      // Neither may reach the program as a control character.
      if (clipboard === 'copy') {
        event.preventDefault()
        const selection = terminal.getSelection()
        if (event.type === 'keydown' && selection !== '') void navigator.clipboard.writeText(selection)
      }
      return false
    }
    const sequence = options.keys?.(event) ?? wordJump(event)
    if (sequence === null) return true
    event.preventDefault()
    if (event.type === 'keydown') terminal.input(sequence)
    return false
  })
  // Light or dark may change while the terminal is open: with the system, or in the menu.
  const followScheme = (): void => {
    terminal.options.theme = terminalThemeFor(scheme.matches)
    noteTheme()
  }
  scheme.addEventListener('change', followScheme)
  // The cursor stands still when the system asks for less motion (IDE-164).
  const stopMotion = followReducedMotion((reduced) => {
    terminal.options.cursorBlink = !reduced
  })
  // A screen reader gets a text copy of the screen, and the input says which terminal it is.
  const screenReader = screenReaderMode()
  const stopScreenReader = watch(
    screenReader,
    (on) => {
      terminal.options.screenReaderMode = on
    },
    { immediate: true },
  )
  // A new size changes the size of a cell, so the terminal takes the room again and tells the
  // program its new number of columns and rows (`onResize` below) (IDE-175).
  const stopFontSize = watch(
    () => fonts.sizes.terminal,
    (size) => {
      terminal.options.fontSize = size
      fit()
    },
  )
  const title = ref(t('terminal.pane.title'))
  /** The name and description of the input; they follow the language and the title. */
  const names = computed(() => ({
    label: t('terminal.input.label', { title: title.value }),
    description: t('terminal.input.description'),
  }))
  function nameInput(): void {
    terminal.textarea?.setAttribute('aria-label', names.value.label)
    terminal.textarea?.setAttribute('aria-description', names.value.description)
  }
  const stopNames = watch(names, nameInput)
  // Includes what the terminal answers by itself, such as to questions about its abilities.
  terminal.onData(options.send)
  terminal.onResize(({ cols, rows }) => options.resize({ cols, rows }))
  options.extend?.({ terminal, send: options.send })

  let webgl: WebglAddon | null = null
  let shown = false
  let disposed = false
  /** Asked for before the terminal was on the page. */
  let wantsFocus = false

  /** The canvas cannot be read from a test, so the ground of the theme in use is noted. */
  function noteTheme(): void {
    if (terminal.element) terminal.element.dataset.ground = terminal.options.theme?.background ?? ''
  }

  function noteRenderer(): void {
    if (terminal.element) terminal.element.dataset.renderer = webgl ? 'webgl' : 'dom'
  }

  /**
   * Only for shown terminals: a page has few WebGL contexts to give. The addon is a chunk of its
   * own that loads when the first terminal is shown, not with the page (IDE-186). That first one
   * draws with the DOM until the chunk is there; after that every terminal gets its context at
   * once, before it is fitted, as the size depends on the cell that the renderer measures.
   */
  function startWebgl(): void {
    if (webgl) return
    if (!webglPack) {
      void loadWebglPack().then(() => {
        // The terminal may have been hidden or closed again meanwhile.
        if (disposed || !shown || !webglPack) return
        startWebgl()
        fit()
      })
      return
    }
    try {
      const addon = new webglPack.WebglAddon()
      // The browser may take a context back at any time. xterm.js then draws with the DOM.
      addon.onContextLoss(() => {
        if (webgl !== addon) return
        stopWebgl()
      })
      terminal.loadAddon(addon)
      webgl = addon
    } catch (error) {
      console.warn('No WebGL for this terminal', error)
    }
    noteRenderer()
  }

  function stopWebgl(): void {
    webgl?.dispose()
    webgl = null
    noteRenderer()
  }

  function fit(): void {
    const container = terminal.element?.parentElement
    // A hidden container has no size to measure. With no height, the terminal would shrink to one
    // row, and the program would draw its screen again for nothing.
    if (disposed || !shown || !container || container.clientWidth === 0 || container.clientHeight === 0) return
    fitter.fit()
  }

  return {
    terminal,
    get size() {
      return { cols: terminal.cols, rows: terminal.rows }
    },
    get focused() {
      return terminal.textarea === document.activeElement
    },
    receive: (data, processed) => terminal.write(data, processed),
    // Dim, on lines of its own, whatever colors the program left behind.
    notice: (text) => terminal.write(`\x1b[0m\r\n\x1b[2m[${text}]\x1b[0m\r\n`),
    async mount(container) {
      await loadTerminalFonts()
      if (disposed) return
      if (!terminal.element) {
        terminal.open(container)
        const input = terminal.textarea
        nameInput()
        // Tab belongs to the program. So tabbing through the window must not lead into a
        // terminal, which it could not leave; a click or its tab leads there.
        if (input) input.tabIndex = -1
        noteRenderer()
        noteTheme()
      } else if (terminal.element.parentElement !== container) {
        container.appendChild(terminal.element)
      }
      if (wantsFocus) terminal.focus()
      wantsFocus = false
    },
    setShown(next) {
      if (disposed) return
      shown = next
      if (!terminal.element) return
      if (shown) {
        void startWebgl()
        fit()
      } else {
        stopWebgl()
      }
    },
    fit,
    setTitle(next) {
      title.value = next
    },
    focus() {
      if (terminal.element) terminal.focus()
      else wantsFocus = true
    },
    dispose() {
      if (disposed) return
      disposed = true
      scheme.removeEventListener('change', followScheme)
      stopMotion()
      stopScreenReader()
      stopFontSize()
      stopNames()
      stopHtmlSource()
      stopWebgl()
      terminal.dispose()
    },
  }
}
