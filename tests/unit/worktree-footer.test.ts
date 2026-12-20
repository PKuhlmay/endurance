// @vitest-environment jsdom
// The foot of the window "Zweige und Kopien" (IDE-197): its buttons say what they want, the field
// of a new branch has the focus when it comes up and again when the window asks for it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, reactive, type App } from 'vue'
import WorktreeFooter from '../../src/renderer/src/components/git/WorktreeFooter.vue'

let app: App | null = null
let host: HTMLElement
const said: string[] = []

const props = reactive({
  creating: false,
  copying: false,
  busy: false,
  measuredText: null as string | null,
  measuring: false,
  nameFocusRequests: 0,
  newName: '',
})

function mount(): void {
  app = createApp({
    render: () =>
      h(WorktreeFooter, {
        project: null,
        creating: props.creating,
        copying: props.copying,
        busy: props.busy,
        measuredText: props.measuredText,
        measuring: props.measuring,
        nameFocusRequests: props.nameFocusRequests,
        newName: props.newName,
        'onUpdate:newName': (name: string) => (props.newName = name),
        onOpenCreating: () => said.push('open'),
        onCloseCreating: () => said.push('close'),
        onCreate: () => said.push('create'),
        onToggleCopy: () => said.push('copy'),
        onMeasureAgain: () => said.push('measure'),
      }),
  })
  app.mount(host)
}

const button = (name: string): HTMLButtonElement | undefined =>
  [...host.querySelectorAll('button')].find((each) => each.textContent?.includes(name))

beforeEach(() => {
  said.length = 0
  Object.assign(props, {
    creating: false,
    copying: false,
    busy: false,
    measuredText: null,
    measuring: false,
    nameFocusRequests: 0,
    newName: '',
  })
  host = document.createElement('div')
  document.body.append(host)
})
afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
})

describe('WorktreeFooter', () => {
  it('asks for a new branch, a new copy and a new measurement', () => {
    mount()
    button('Neuer Zweig')?.click()
    host.querySelector<HTMLButtonElement>('[data-testid="new-copy"]')?.click()
    host.querySelector<HTMLButtonElement>('[data-testid="sizes-remeasure"]')?.click()
    expect(said).toEqual(['open', 'copy', 'measure'])
  })

  it('shows the age of the measurement, and that one is running', () => {
    props.measuredText = 'vor 2 Min.'
    props.measuring = true
    mount()
    expect(host.querySelector('[data-testid="sizes-age"]')?.textContent).toBe('vor 2 Min.')
    expect(host.querySelector('[data-testid="sizes-measuring"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="sizes-remeasure"]')?.getAttribute('aria-disabled')).toBe('true')
  })

  it('puts the focus in the field of the new branch when it comes up', async () => {
    mount()
    expect(host.querySelector('form')).toBeNull()
    props.creating = true
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(host.querySelector('form input'))
  })

  it('puts it there again when the window asks for it, after a failure', async () => {
    props.creating = true
    mount()
    await nextTick()
    await nextTick()
    const field = host.querySelector<HTMLInputElement>('form input')
    host.querySelector<HTMLButtonElement>('form button[type="button"]')?.focus()
    expect(document.activeElement).not.toBe(field)
    props.nameFocusRequests++
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(field)
  })

  it('keeps the button of a new branch without a name inactive, and gives up with Escape', async () => {
    props.creating = true
    mount()
    await nextTick()
    const submit = host.querySelector<HTMLButtonElement>('form button[type="submit"]')
    expect(submit?.getAttribute('aria-disabled')).toBe('true')
    props.newName = 'topic'
    await nextTick()
    expect(submit?.getAttribute('aria-disabled')).toBeNull()
    host.querySelector('form')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(said).toEqual(['close'])
  })
})
