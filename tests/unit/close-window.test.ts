import { describe, expect, it, vi } from 'vitest'
import { setMainLocale } from '../../src/main/i18n'
import {
  guardWindow,
  type AskLater,
  type AskNow,
  type ClosingPage,
} from '../../src/main/terminal/lifecycle'
import { closeAnswerOf, closeQuestion, hasOpenWork } from '../../src/main/terminal/questions'

// The question before the window closes or the app quits, with unsaved text in it (IDE-192).

const noJobs = { jobs: [], claude: [] }
const unsaved = [{ project: 'weather', files: ['src/a.ts', 'b.md'] }]

describe('the question for quitting', () => {
  it('has a third button that saves first, and names the files and the project', () => {
    const question = closeQuestion(
      { what: 'quit', restoresOnStart: true },
      { ...noJobs, unsaved },
    )

    expect(question.buttons).toEqual([
      'Abbrechen',
      'Ohne Speichern beenden',
      'Alle speichern und beenden',
    ])
    expect(question.detail).toContain('src/a.ts (weather), b.md (weather)')
    expect(question.cancelId).toBe(0)
  })

  it('names ten files at most, and says how many more there are', () => {
    const files = Array.from({ length: 13 }, (_, index) => `f${index}.ts`)
    const { detail } = closeQuestion(
      { what: 'project', name: 'weather' },
      { ...noJobs, unsaved: [{ project: 'weather', files }] },
    )

    expect(detail).toContain('13 Dateien')
    expect(detail).toContain('f9.ts und 3 weitere')
    expect(detail).not.toContain('f10.ts')
  })

  it('puts the projects with git work in the quotation marks of the language', () => {
    setMainLocale('en')
    try {
      const { detail } = closeQuestion(
        { what: 'quit', restoresOnStart: true },
        { ...noJobs, git: ['weather'] },
      )
      expect(detail).toContain('“weather”')
    } finally {
      setMainLocale('de')
    }
  })

  it('stays a question of two buttons without unsaved text', () => {
    const question = closeQuestion(
      { what: 'quit', restoresOnStart: true },
      { jobs: ['pnpm'], claude: [] },
    )

    expect(question.buttons).toHaveLength(2)
  })

  it('counts unsaved text and a git operation as something that is lost', () => {
    expect(hasOpenWork({ ...noJobs, unsaved })).toBe(true)
    expect(hasOpenWork({ ...noJobs, git: ['weather'] })).toBe(true)
    expect(hasOpenWork(noJobs)).toBe(false)
  })

  it.each([
    [0, 'cancel'],
    [1, 'close'],
    [2, 'save'],
    [-1, 'cancel'],
  ])('reads button %s as %s', (response, answer) => {
    expect(closeAnswerOf(response)).toBe(answer)
  })
})

describe('closing the window with unsaved text', () => {
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

  function window(button: number, page: Partial<ClosingPage> = {}) {
    const listeners = new Map<string, (event: { preventDefault(): void }) => void>()
    const on = (name: string, listener: (event: { preventDefault(): void }) => void): void => {
      listeners.set(name, listener)
    }
    const host = {
      openWorkNow: vi.fn(() => noJobs),
      openWork: vi.fn(async () => noJobs),
      hasPlainTerminals: vi.fn(() => false),
      closeAll: vi.fn(async () => {}),
    }
    const ask = vi.fn<AskNow>(() => button)
    const close = vi.fn()
    const closing: ClosingPage = {
      unsaved: () => unsaved,
      gitProjects: () => [],
      saveAll: vi.fn(async () => true),
      discardApproved: vi.fn(),
      ...page,
    }
    guardWindow(
      { on, webContents: { on }, close, isDestroyed: () => false } as unknown as Parameters<
        typeof guardWindow
      >[0],
      host,
      ask,
      () => true,
      () => false,
      undefined,
      closing,
    )
    const preventDefault = vi.fn()
    const fire = (name: string): void => listeners.get(name)?.({ preventDefault })
    return { fire, ask, close, preventDefault, closing, host, listeners, on }
  }

  it('asks although no job runs, and keeps the window after "Abbrechen"', () => {
    const { fire, ask, preventDefault, close, closing } = window(0)

    fire('close')

    expect(ask).toHaveBeenCalledOnce()
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(close).not.toHaveBeenCalled()
    expect(closing.saveAll).not.toHaveBeenCalled()
  })

  it('lets the window go after "Ohne Speichern", and tells the page not to ask again', () => {
    const { fire, preventDefault, closing } = window(1)

    fire('close')

    expect(preventDefault).not.toHaveBeenCalled()
    expect(closing.discardApproved).toHaveBeenCalledOnce()
    expect(closing.saveAll).not.toHaveBeenCalled()
  })

  it('saves first after "Alle speichern", then closes the window again', async () => {
    const { fire, preventDefault, close, closing } = window(2)

    fire('close')
    expect(preventDefault).toHaveBeenCalledOnce()
    await settle()

    expect(closing.saveAll).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    // The close that follows passes without a second question.
    fire('close')
    expect(preventDefault).toHaveBeenCalledOnce()
  })

  it('keeps the window open if a file could not be saved', async () => {
    const { fire, close } = window(2, { saveAll: vi.fn(async () => false) })

    fire('close')
    await settle()

    expect(close).not.toHaveBeenCalled()
  })

  it('asks on Windows without blocking, and saves there, too', async () => {
    const listeners = new Map<string, (event: { preventDefault(): void }) => void>()
    const on = (name: string, listener: (event: { preventDefault(): void }) => void): void => {
      listeners.set(name, listener)
    }
    const close = vi.fn()
    const saveAll = vi.fn(async () => true)
    const later = vi.fn<AskLater>(async () => 2)
    guardWindow(
      { on, webContents: { on }, close, isDestroyed: () => false } as unknown as Parameters<
        typeof guardWindow
      >[0],
      {
        openWorkNow: vi.fn(() => noJobs),
        openWork: vi.fn(async () => ({ jobs: ['pnpm'], claude: [] })),
        hasPlainTerminals: () => true,
        closeAll: vi.fn(async () => {}),
      },
      () => 0,
      () => true,
      () => false,
      later,
      { unsaved: () => unsaved, gitProjects: () => [], saveAll, discardApproved: vi.fn() },
    )

    listeners.get('close')?.({ preventDefault: vi.fn() })
    await settle()

    expect(later.mock.calls[0]?.[0].buttons).toHaveLength(3)
    expect(saveAll).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
  })
})
