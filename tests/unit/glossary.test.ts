import { describe, expect, it } from 'vitest'
import { de as deTexts } from '../../src/shared/i18n/de'
import { en as enTexts } from '../../src/shared/i18n/en'

/**
 * The rules of docs/glossar.md that a machine can read in the dictionary (IDE-198). The words
 * of the glossary are chosen in the dictionary once; this test keeps the next text honest.
 */

type Message = string | Record<string, string>

const flatten = (texts: object): [string, string][] =>
  Object.entries(texts as Record<string, Message>).flatMap(([key, message]) =>
    typeof message === 'string'
      ? [[key, message] as [string, string]]
      : Object.entries(message).map(([form, text]): [string, string] => [`${key}.${form}`, text]),
  )

const de = flatten(deTexts)
const en = flatten(enTexts)
const keyOf = (formKey: string): string => formKey.replace(/\.(one|other)$/, '')
const lastPart = (formKey: string): string => keyOf(formKey).split('.').at(-1) ?? ''
const bad = (entries: [string, string][], matches: (key: string, text: string) => boolean): string[] =>
  entries.filter(([key, text]) => matches(key, text)).map(([key, text]) => `${key}: ${text}`)

describe('the terms of the glossary', () => {
  it('says "Zweig", never "Branch"', () => {
    expect(bad(de, (_key, text) => /\bBranch/.test(text))).toEqual([])
  })

  it('says "Kopie" for a worktree and names "Worktree" only where the heading explains it', () => {
    expect(bad(de, (_key, text) => /Arbeitskopie/.test(text))).toEqual([])
    expect(
      bad(de, (key, text) => /Worktree/.test(text) && keyOf(key) !== 'git.worktree.heading'),
    ).toEqual([])
  })

  it('counts the rows of the list of changes as "Änderungen", not as "Dateien"', () => {
    const keys = ['git.changes.fileCount', 'git.changes.selected', 'git.changes.folderLabel']
    expect(bad(de, (key, text) => keys.includes(keyOf(key)) && /Datei/.test(text))).toEqual([])
    expect(
      bad(
        de,
        (key, text) => keyOf(key) === 'git.branchQuestion.uncommitted' && /^\{count\} Datei/.test(text),
      ),
    ).toEqual([])
  })
})

describe('the way the glossary writes', () => {
  const loading = [
    'common.loading',
    'jira.window.loading',
    'jira.window.refreshing',
    'jira.window.refreshingStatus',
    'jira.window.loadingTickets',
    'git.status.loading',
    'git.branch.loading',
    'git.worktree.loading',
    'git.commitForm.creating',
    'git.commitForm.pushing',
    'git.commitForm.committing',
    'search.quickOpen.loading',
    'search.pane.searching',
    'code.usages.searching',
    'editor.pane.loading',
    'app.update.installing',
    'app.update.loading',
    'app.update.loadingPercent',
  ]

  it('writes a loading text as "<what> wird geladen …": passive, with a space before the ellipsis', () => {
    const own = de.filter(([key]) => loading.includes(keyOf(key)))
    expect(own).toHaveLength(loading.length)
    expect(
      bad(own, (_key, text) => !/(wird|werden|läuft) .*…/i.test(text) || /gelesen/.test(text)),
    ).toEqual([])
  })

  it('puts a space before every ellipsis, except in the menu and the names of its functions', () => {
    const menu = (key: string): boolean => /^(menu|keyboard\.shortcut)\./.test(key)
    // "https://…" stands for an address.
    const tight = (text: string): boolean => /[^\s/{[]…/.test(text)
    expect(bad(de, (key, text) => !menu(key) && tight(text))).toEqual([])
    expect(bad(en, (key, text) => !menu(key) && tight(text))).toEqual([])
  })

  it('ends the empty state of a pane with a full stop', () => {
    const states = new Set(['empty', 'emptyNoServer', 'noFile', 'noFiles', 'noMatch', 'noMatches'])
    const own = de.filter(([key]) => states.has(lastPart(key)))
    expect(own.length).toBeGreaterThan(8)
    expect(bad(own, (_key, text) => !text.endsWith('.'))).toEqual([])
  })

  it('addresses the user with "du" and the imperative, not with "Bitte" and an infinitive', () => {
    expect(bad(de, (_key, text) => /Bitte (einen|eine|die|den|das) /.test(text))).toEqual([])
    expect(bad(de, (_key, text) => /(^|\. )Erst (speichern|im Editor)/.test(text))).toEqual([])
    expect(bad(de, (_key, text) => /Zum (Speichern|Verlassen)/.test(text))).toEqual([])
  })

  it('takes the keys of a function from the list of keys, not from the text', () => {
    // These two are a click with a key and an undo, which the list has no function for.
    const allowed = ['start.recent.hint', 'editor.notice.takeDiskHint']
    expect(
      bad(de, (key, text) => /[⌘⌥⇧⌃]/.test(text) && !allowed.includes(keyOf(key))),
    ).toEqual([])
  })
})
