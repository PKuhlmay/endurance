import { describe, expect, it } from 'vitest'
import {
  dragThreshold,
  hasDragStarted,
  projectMenuItems,
  slotBefore,
} from '../../src/renderer/src/components/projects/tab-order'

describe('where a dragged project tab lands (IDE-127)', () => {
  const tabs = [
    { id: 'a', left: 0, right: 100 },
    { id: 'b', left: 104, right: 204 },
    { id: 'c', left: 208, right: 308 },
  ]

  it('goes before the first tab whose middle is still ahead of the pointer', () => {
    expect(slotBefore(tabs, -20)).toBe('a')
    expect(slotBefore(tabs, 49)).toBe('a')
    expect(slotBefore(tabs, 60)).toBe('b')
    expect(slotBefore(tabs, 160)).toBe('c')
  })

  it('goes to the end past the middle of the last tab, and into an empty group', () => {
    expect(slotBefore(tabs, 270)).toBeNull()
    expect(slotBefore(tabs, 900)).toBeNull()
    expect(slotBefore([], 10)).toBeNull()
  })
})

describe('when a press on a project tab becomes a drag (IDE-127)', () => {
  it('needs a move past the threshold in any direction', () => {
    expect(dragThreshold).toBe(4)
    expect(hasDragStarted({ x: 10, y: 10 }, { x: 12, y: 11 })).toBe(false)
    expect(hasDragStarted({ x: 10, y: 10 }, { x: 14, y: 10 })).toBe(true)
    expect(hasDragStarted({ x: 10, y: 10 }, { x: 10, y: 3 })).toBe(true)
    expect(hasDragStarted({ x: 10, y: 10 }, { x: 13, y: 13 })).toBe(true)
  })
})

describe('the context menu of a project tab (IDE-127)', () => {
  it('moves, parks and closes, with a line before parking and closing', () => {
    expect(projectMenuItems({ canLeft: true, canRight: true, parked: false })).toEqual([
      { action: 'left', label: 'Nach links verschieben', disabled: false },
      { action: 'right', label: 'Nach rechts verschieben', disabled: false },
      {
        action: 'park',
        label: 'Parken',
        disabled: false,
        separatorBefore: true,
        hint: expect.stringContaining('rechten Rand'),
      },
      { action: 'close', label: 'Schließen', disabled: false, separatorBefore: true },
    ])
  })

  // "Parken" is nowhere else explained (IDE-196): the entry says what it does, and what stays.
  it('explains parking where it is offered, and resuming where that is', () => {
    const park = projectMenuItems({ canLeft: true, canRight: true, parked: false })[2]
    const unpark = projectMenuItems({ canLeft: true, canRight: true, parked: true })[2]

    expect(park?.hint).toBe(
      'Schiebt das Projekt an den rechten Rand der Leiste. Es bleibt offen und läuft weiter, steht aber nicht mehr zwischen den aktiven.',
    )
    expect(unpark?.hint).toBe('Holt das Projekt zurück zu den aktiven Projekten.')
    expect(projectMenuItems({ canLeft: true, canRight: true, parked: false })[0]?.hint).toBeUndefined()
  })

  it('greys out the move that its group has no room for, and says why', () => {
    const items = projectMenuItems({ canLeft: false, canRight: true, parked: true })
    expect(items.map(({ action, disabled }) => [action, disabled])).toEqual([
      ['left', true],
      ['right', false],
      ['unpark', false],
      ['close', false],
    ])
    expect(items.map((item) => item.title)).toEqual([
      'Schon am Rand der Gruppe',
      undefined,
      undefined,
      undefined,
    ])
  })

  it('offers to resume a parked project instead of parking it', () => {
    const items = projectMenuItems({ canLeft: true, canRight: true, parked: true })
    expect(items[2]).toMatchObject({ action: 'unpark', label: 'Wieder aufnehmen' })
  })
})
