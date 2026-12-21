// Targets that can be clicked in the git views are at least 24 by 24 px (IDE-176, WCAG 2.5.8).
// Read from the source: jsdom does not lay out the scoped styles of a component.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const components = join(__dirname, '../../src/renderer/src/components/git')

/** The declarations of the first rule whose selector line is `selector`. */
function ruleOf(file: string, selector: string): string {
  const code = readFileSync(join(components, file), 'utf8')
  const start = code.indexOf(`\n${selector} {`)
  expect(start, `${selector} is not in ${file}`).toBeGreaterThanOrEqual(0)
  return code.slice(start, code.indexOf('\n}', start))
}

describe('the small buttons of the git views', () => {
  it.each([
    ['SyncControls.vue', '.chip'],
    ['WorktreeRow.vue', '.link,\n.actions button'],
  ])('%s gives %s a height of 24 px', (file, selector) => {
    expect(ruleOf(file, selector)).toMatch(/min-height: var\(--control-height-s\)/)
  })
})
