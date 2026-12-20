// @vitest-environment jsdom
// Where ⇧⌘C is left to the element that has the focus (IDE-153).
import { describe, expect, it } from 'vitest'
import { typingTargets } from '../../src/renderer/src/components/files/path-menu'

const focused = (html: string): Element => {
  document.body.innerHTML = html
  const element = document.body.firstElementChild
  if (!element) throw new Error('no element')
  return element
}

describe('typingTargets', () => {
  it.each([
    ['a text field', '<input type="text">'],
    ['a field without a type', '<input>'],
    ['a search field', '<input type="search">'],
    ['a text area', '<textarea></textarea>'],
    ['a terminal', '<div class="xterm"><span>x</span></div>'],
  ])('catches %s', (_, html) => {
    expect(focused(html).closest(typingTargets)).not.toBeNull()
  })

  it.each([
    ['a check box', '<input type="checkbox">'],
    ['a radio button', '<input type="radio">'],
    ['a button', '<button>b</button>'],
  ])('lets %s through, as in the list of changes', (_, html) => {
    expect(focused(html).closest(typingTargets)).toBeNull()
  })
})
