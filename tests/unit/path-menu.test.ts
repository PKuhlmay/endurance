import { describe, expect, it } from 'vitest'
import {
  canOpenInBrowser,
  isCopyPathShortcut,
  pathKinds,
  pathMenuItems,
  pathTargetOf,
} from '../../src/renderer/src/components/files/path-menu'

const shortcut = {
  key: 'C',
  metaKey: true,
  shiftKey: true,
  ctrlKey: false,
  altKey: false,
}

describe('pathMenuItems', () => {
  it('offers both ways to copy for an entry, the relative one with its shortcut', () => {
    expect(pathMenuItems('entry').map(({ action, label, key }) => [action, label, key])).toEqual([
      ['copy-path', 'Pfad kopieren', '⇧⌘C'],
      ['copy-absolute-path', 'Absoluten Pfad kopieren', undefined],
    ])
  })

  it('offers only the absolute path for the project folder', () => {
    expect(pathMenuItems('project').map(({ action, label }) => [action, label])).toEqual([
      ['copy-absolute-path', 'Absoluten Pfad kopieren'],
    ])
  })
})

describe('the entry for HTML files', () => {
  it('adds "Im Browser öffnen" after the two copies, for an HTML file only', () => {
    expect(pathMenuItems('html-file').map(({ action, label }) => [action, label])).toEqual([
      ['copy-path', 'Pfad kopieren'],
      ['copy-absolute-path', 'Absoluten Pfad kopieren'],
      ['open-in-browser', 'Im Browser öffnen'],
    ])
    for (const target of ['entry', 'project'] as const) {
      expect(pathMenuItems(target).map(({ action }) => action)).not.toContain('open-in-browser')
    }
  })

  it('takes .html and .htm files, in any case, and nothing else', () => {
    const target = (name: string): string => pathTargetOf(true, name)
    expect(
      ['a.html', 'b.htm', 'C.HTML', 'd.Htm', 'a b.html', 'ä#?.html'].map(target),
    ).toEqual(Array.from({ length: 6 }, () => 'html-file'))
    expect(
      ['a.html.txt', 'html', '.html', 'a.xhtml', 'a.htmlx', 'readme.md', 'a.html~'].map(target),
    ).toEqual(Array.from({ length: 7 }, () => 'entry'))
  })

  it('does not take a folder that is called like a page, nor a comparison of one', () => {
    expect(pathTargetOf(false, 'report.html')).toBe('entry')
  })
})

describe('canOpenInBrowser', () => {
  it('is true for the .html and .htm file in front', () => {
    for (const path of ['/p/app/report.html', '/p/a b#1.htm', '/p/INDEX.HTML']) {
      expect(canOpenInBrowser(path), path).toBe(true)
    }
  })

  it('is false for other files, pictures and a comparison, where no file is in front', () => {
    for (const path of ['/p/a.ts', '/p/logo.svg', '/p/logo.png', '/p/a.html.txt', '/p/.html', null]) {
      expect(canOpenInBrowser(path), String(path)).toBe(false)
    }
  })
})

describe('pathKinds', () => {
  it('copies the relative path for "Pfad kopieren" and the full one for the other', () => {
    expect(pathKinds['copy-path']).toBe('relative')
    expect(pathKinds['copy-absolute-path']).toBe('absolute')
  })
})

describe('isCopyPathShortcut', () => {
  it('is ⇧⌘C, in either case of the letter', () => {
    expect(isCopyPathShortcut(shortcut)).toBe(true)
    expect(isCopyPathShortcut({ ...shortcut, key: 'c' })).toBe(true)
  })

  it('is not ⌘C, nor a chord with ⌃ or ⌥, nor another letter', () => {
    expect(isCopyPathShortcut({ ...shortcut, shiftKey: false })).toBe(false)
    expect(isCopyPathShortcut({ ...shortcut, metaKey: false })).toBe(false)
    expect(isCopyPathShortcut({ ...shortcut, ctrlKey: true })).toBe(false)
    expect(isCopyPathShortcut({ ...shortcut, altKey: true })).toBe(false)
    expect(isCopyPathShortcut({ ...shortcut, key: 'V' })).toBe(false)
  })
})
