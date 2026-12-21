import { describe, expect, it } from 'vitest'
import {
  closeInOrder,
  fileTabMenuItems,
  tabMenuItems,
  tabsToClose,
  type ClosableTab,
} from '../../src/renderer/src/components/editor/tab-menu'

const tabs = [{ id: 'file:a' }, { id: 'file:b' }, { id: 'diff:c' }]

describe('tabMenuItems', () => {
  it('offers the three actions in German', () => {
    expect(tabMenuItems(3).map(({ action, label }) => [action, label])).toEqual([
      ['close', 'Schließen'],
      ['close-others', 'Andere schließen'],
      ['close-all', 'Alle schließen'],
    ])
  })

  it('disables "Andere schließen" while only one tab is open', () => {
    const disabled = (count: number): string[] =>
      tabMenuItems(count)
        .filter((item) => item.disabled)
        .map((item) => item.action)
    expect(disabled(1)).toEqual(['close-others'])
    expect(disabled(2)).toEqual([])
  })
})

describe('fileTabMenuItems (IDE-176)', () => {
  /** The labels, with a line "—" where a separator is. */
  const outline = (items: { label: string; separatorBefore?: boolean }[]): string[] =>
    items.flatMap((item) => (item.separatorBefore ? ['—', item.label] : [item.label]))

  it('tells the closing, the blame and the path apart by lines', () => {
    expect(
      outline(fileTabMenuItems(3, { label: 'Blame anzeigen', disabled: false }, 'entry')),
    ).toEqual([
      'Schließen',
      'Andere schließen',
      'Alle schließen',
      '—',
      'Blame anzeigen',
      '—',
      'Pfad kopieren',
      'Absoluten Pfad kopieren',
    ])
  })

  it('has no line above the path where there is no blame item', () => {
    expect(outline(fileTabMenuItems(1, null, 'html-file')).filter((label) => label === '—')).toHaveLength(1)
  })
})

describe('tabsToClose', () => {
  const [a, b, c] = tabs as [(typeof tabs)[number], (typeof tabs)[number], (typeof tabs)[number]]

  it('takes the tab itself, the others, or all of them, files and comparisons alike', () => {
    expect(tabsToClose(tabs, b, 'close')).toEqual([b])
    expect(tabsToClose(tabs, c, 'close')).toEqual([c])
    expect(tabsToClose(tabs, b, 'close-others')).toEqual([a, c])
    expect(tabsToClose(tabs, c, 'close-others')).toEqual([a, b])
    expect(tabsToClose(tabs, b, 'close-all')).toEqual([a, b, c])
  })
})

describe('closeInOrder', () => {
  function tab(id: string, answer: boolean, log: string[]): ClosableTab {
    return {
      id,
      close: async () => {
        log.push(id)
        return answer
      },
    }
  }

  it('closes one after the other, so that only one question is open', async () => {
    const log: string[] = []
    let pending = 0
    let most = 0
    const slow = (id: string): ClosableTab => ({
      id,
      close: async () => {
        pending += 1
        most = Math.max(most, pending)
        await new Promise((resolve) => setTimeout(resolve, 5))
        log.push(id)
        pending -= 1
        return true
      },
    })
    await closeInOrder([slow('a'), slow('b'), slow('c')])
    expect(log).toEqual(['a', 'b', 'c'])
    expect(most).toBe(1)
  })

  it('stops when the user cancels one: the series ends there (IDE-192)', async () => {
    const log: string[] = []
    await closeInOrder([tab('a', true, log), tab('b', false, log), tab('c', true, log)])
    expect(log).toEqual(['a', 'b'])
  })
})
