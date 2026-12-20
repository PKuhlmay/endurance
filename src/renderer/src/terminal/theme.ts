import type { ITheme } from '@xterm/xterm'

/*
 * xterm.js needs real color values, so those of styles/tokens.css are repeated here. The 16
 * ANSI colors are a light palette after the "Werkbank" design; each stays readable on white,
 * which is 4.5:1 at least (WCAG 1.4.3; tests/unit/accessibility.test.ts calculates it, IDE-166).
 */
export const lightTerminalTheme: ITheme = {
  background: '#FFFFFF',
  foreground: '#1B2130',
  cursor: '#1B2130',
  cursorAccent: '#FFFFFF',
  selectionBackground: '#C9D5FB',
  selectionInactiveBackground: '#DCE4FB',
  black: '#1B2130',
  red: '#B91C1C',
  green: '#166534',
  yellow: '#A16207',
  blue: '#1D4ED8',
  magenta: '#7B39EB',
  cyan: '#155E75',
  white: '#6B7280',
  brightBlack: '#586174',
  brightRed: '#DC2626',
  brightGreen: '#15803D',
  brightYellow: '#B45309',
  brightBlue: '#2B55E0',
  brightMagenta: '#9333EA',
  brightCyan: '#0E7490',
  brightWhite: '#3A4254',
}

/**
 * The dark palette of tokens.css: neutral gray, and each color stays readable on it, except
 * `black`: programs use it for what should hardly show (dimmed text) and as a cell background,
 * which a readable gray would spoil.
 */
export const darkTerminalTheme: ITheme = {
  background: '#1E1E1E',
  foreground: '#E8E8E8',
  cursor: '#E8E8E8',
  cursorAccent: '#1E1E1E',
  selectionBackground: '#3B4F7D',
  selectionInactiveBackground: '#2D3B5C',
  black: '#4D4D4D',
  red: '#F28B82',
  green: '#6FCF8E',
  yellow: '#E6B366',
  blue: '#7BA4F7',
  magenta: '#BB9AF7',
  cyan: '#5FC9D9',
  white: '#CBCBCB',
  brightBlack: '#8A8A8A',
  brightRed: '#FF9D94',
  brightGreen: '#8BE0A6',
  brightYellow: '#F2C97F',
  brightBlue: '#9BBCFF',
  brightMagenta: '#CDB3FF',
  brightCyan: '#85DBE8',
  brightWhite: '#F2F2F2',
}

/** The query that tells which one applies: it follows the system, or the menu's choice. */
export const darkSchemeQuery = '(prefers-color-scheme: dark)'

export const terminalThemeFor = (dark: boolean): ITheme =>
  dark ? darkTerminalTheme : lightTerminalTheme
