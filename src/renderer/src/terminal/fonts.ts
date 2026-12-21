/*
 * The fonts of the terminal, bundled with the app. xterm.js measures a character cell when a
 * terminal opens, and its WebGL renderer keeps every glyph it has drawn: both go wrong with a
 * font that is still loading, so they are loaded before a terminal opens.
 */

/**
 * Per character: icons that the text font lacks come from the symbol font. The rest is the list of
 * `--font-code` (styles/tokens.css), so that editor and terminal never differ.
 */
export const terminalFontFamily =
  "'IBM Plex Mono', 'Symbols Nerd Font Mono', Menlo, Consolas, 'DejaVu Sans Mono', monospace"

const bundled = ['IBM Plex Mono', 'Symbols Nerd Font Mono']

let pending: Promise<void> | null = null

async function loadAll(): Promise<void> {
  // Every face by itself: IBM Plex comes in one file per script, and `document.fonts.load`
  // only loads those for the text it is given.
  const faces = [...document.fonts].filter((face) =>
    bundled.includes(face.family.replace(/^["']|["']$/g, '')),
  )
  const results = await Promise.allSettled(faces.map((face) => face.load()))
  for (const result of results) {
    if (result.status === 'rejected') console.error(result.reason)
  }
}

/** Resolves once the fonts are there, or have failed: a terminal must open either way. */
export function loadTerminalFonts(): Promise<void> {
  pending ??= loadAll()
  return pending
}
