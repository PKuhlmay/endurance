// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import {
  anchorPrefix,
  classifyImage,
  classifyLink,
  renderMarkdown,
  showAnchor,
  slugOf,
  type MarkdownContext,
} from '../../src/renderer/src/editor/markdown'

const context: MarkdownContext = {
  projectRoot: '/work/demo',
  filePath: '/work/demo/docs/guide/intro.md',
}

/** The rendered fragment as HTML, for looking at it. */
function html(source: string, where: MarkdownContext = context): string {
  const box = document.createElement('div')
  box.append(renderMarkdown(source, where))
  return box.innerHTML
}

function render(source: string): HTMLElement {
  const box = document.createElement('div')
  box.append(renderMarkdown(source, context))
  return box
}

describe('what the preview shows', () => {
  it('shows headings, paragraphs, emphasis, quotes and rules', () => {
    const box = render('# Title\n\nSome *text* with **weight** and ~~strike~~.\n\n> quoted\n\n---\n\n###### small')

    expect(box.querySelector('h1')?.textContent).toBe('Title')
    expect(box.querySelector('p em')?.textContent).toBe('text')
    expect(box.querySelector('p strong')?.textContent).toBe('weight')
    expect(box.querySelector('p s')?.textContent).toBe('strike')
    expect(box.querySelector('blockquote')?.textContent?.trim()).toBe('quoted')
    expect(box.querySelector('hr')).not.toBeNull()
    expect(box.querySelector('h6')?.textContent).toBe('small')
  })

  it('shows lists, nested lists and task lists with checkboxes that cannot be changed', () => {
    const box = render('- one\n  - nested\n- two\n\n1. first\n2. second\n\n- [ ] open\n- [x] done\n- [X] also done\n')

    expect(box.querySelectorAll('ul > li').length).toBeGreaterThanOrEqual(5)
    expect(box.querySelector('ul ul li')?.textContent).toBe('nested')
    expect(box.querySelectorAll('ol > li')).toHaveLength(2)
    const boxes = [...box.querySelectorAll<HTMLInputElement>('li.task-list-item > input[type="checkbox"]')]
    expect(boxes.map((each) => each.checked)).toEqual([false, true, true])
    expect(boxes.every((each) => each.disabled)).toBe(true)
    expect(box.querySelector('li.task-list-item')?.textContent?.trim()).toBe('open')
    expect(html('- [ ]no space\n'), 'a marker needs a space after it').not.toContain('<input')
  })

  it('shows tables with their alignment', () => {
    const box = render('| a | b |\n|:--|--:|\n| 1 | 2 |\n')

    expect([...box.querySelectorAll('th')].map((cell) => cell.textContent)).toEqual(['a', 'b'])
    expect([...box.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual(['1', '2'])
    expect([...box.querySelectorAll('th')].map((cell) => cell.dataset.align)).toEqual(['left', 'right'])
    expect(html('| a |\n|---|\n| 1 |\n')).not.toContain('data-align')
  })

  it('shows code blocks with their language, and inline code', () => {
    const box = render('Use `pnpm test` here.\n\n```ts\nconst a = 1 < 2\n```\n')

    expect(box.querySelector('p code')?.textContent).toBe('pnpm test')
    expect(box.querySelector('pre code.language-ts')?.textContent).toBe('const a = 1 < 2\n')
  })

  it('links bare addresses, like GitHub', () => {
    expect(render('see https://example.com/x for more').querySelector('a')?.textContent).toBe(
      'https://example.com/x',
    )
  })

  it('shows a YAML head as a block of its own, and not as text', () => {
    const box = render('---\ntitle: Plan\ntags: [a, b]\n---\n\n# Heading\n')

    expect(box.querySelector('pre.front-matter')?.textContent).toBe('title: Plan\ntags: [a, b]')
    expect(box.querySelector('h1')?.textContent).toBe('Heading')
    expect(box.querySelector('hr'), 'no rule from the dashes').toBeNull()
    expect(render('Text\n\n---\n\nmore\n').querySelector('pre.front-matter'), 'only at the start').toBeNull()
  })

  it('gives headings ids like GitHub does, behind a prefix that the page cannot clash with', () => {
    const box = render('# Hello, World!\n\n## Hello, World!\n\n## Zwei Wörter\n')

    expect([...box.querySelectorAll('h1, h2')].map((heading) => heading.id)).toEqual([
      'user-content-hello-world',
      'user-content-hello-world-1',
      'user-content-zwei-wörter',
    ])
    expect(slugOf('  A_b - C?  ')).toBe('a_b---c')
  })

  it('never gives two headings the same id, also when a heading is named like a counted one (IDE-149)', () => {
    const box = render('# Foo\n\n# Foo\n\n# Foo 1\n\n# Foo\n\n# Foo 1\n')

    const ids = [...box.querySelectorAll('h1')].map((heading) => heading.id)
    expect(ids).toEqual([
      'user-content-foo',
      'user-content-foo-1',
      'user-content-foo-1-1',
      'user-content-foo-2',
      'user-content-foo-1-2',
    ])
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('what the preview does not show', () => {
  it('removes scripts, event attributes, iframes and the like', () => {
    const text = html(
      [
        '<script>window.hacked = 1</script>',
        '<img src="x.png" onerror="window.hacked = 1" alt="a">',
        '<p onclick="window.hacked = 1" style="position: fixed">click</p>',
        '<iframe src="https://example.com"></iframe>',
        '<object data="x"></object><embed src="x">',
        '<style>body { display: none }</style>',
        '<form action="https://example.com"><button>go</button></form>',
        '<a href="javascript:window.hacked=1">js</a>',
        '<svg onload="window.hacked = 1"><script>window.hacked = 1</script></svg>',
        '<picture><source srcset="https://example.com/a.png"><img src="b.png" alt="b"></picture>',
      ].join('\n\n'),
    )

    expect(text).not.toMatch(/<script|onerror|onclick|onload|<iframe|<object|<embed|<style|<form|<button|javascript:|srcset|<source|style=/i)
    expect(text).toContain('click')
    expect(text).toContain('js')
  })

  it('has no inputs but disabled checkboxes', () => {
    const box = render('<input type="text" value="x"><input type="checkbox">\n')

    const inputs = [...box.querySelectorAll('input')]
    expect(inputs.map((input) => input.type)).toEqual(['checkbox'])
    expect(inputs[0]?.disabled).toBe(true)
  })

  it('prefixes the ids and names of raw HTML, so that none can be taken for the page', () => {
    const box = render('<div id="app">x</div><a name="top">t</a>\n')

    expect(box.querySelector('div')?.id).toBe('user-content-app')
    expect(box.querySelector('a')?.getAttribute('name')).toBe('user-content-top')
  })
})

describe('links', () => {
  const go = (href: string) => classifyLink(href, context)

  it('stay inside of a project with Windows paths, and are spelled like it (IDE-117)', () => {
    const windows = {
      projectRoot: 'C:\\work\\demo',
      filePath: 'C:\\work\\demo\\docs\\guide\\intro.md',
    }
    const to = (href: string) => classifyLink(href, windows)

    expect(to('../api.md')).toEqual({ kind: 'file', path: 'C:\\work\\demo\\docs\\api.md' })
    expect(to('/src/a.ts')).toEqual({ kind: 'file', path: 'C:\\work\\demo\\src\\a.ts' })
    // A link may spell the project folder in another case; one file still has one path.
    expect(to('../../../DEMO/docs/x.md')).toEqual({ kind: 'file', path: 'C:\\work\\demo\\docs\\x.md' })
    expect(to('img/a%20b.png')).toEqual({
      kind: 'file',
      path: 'C:\\work\\demo\\docs\\guide\\img\\a b.png',
    })
    expect(to('..%5C..%5C..%5Coutside.md')).toEqual({ kind: 'none' })
    expect(to('../../../outside.md')).toEqual({ kind: 'none' })
  })

  it('opens http and https in the browser, and nothing else with a scheme', () => {
    expect(go('https://example.com/a?b=1#c')).toEqual({ kind: 'external', url: 'https://example.com/a?b=1#c' })
    expect(go('http://example.com')).toEqual({ kind: 'external', url: 'http://example.com/' })
    expect(go('//example.com/x')).toEqual({ kind: 'external', url: 'https://example.com/x' })
    for (const href of ['javascript:alert(1)', 'mailto:a@b.de', 'file:///etc/passwd', 'data:text/html,x', 'ftp://x']) {
      expect(go(href), href).toEqual({ kind: 'none' })
    }
  })

  it('jumps to an anchor in the preview', () => {
    expect(go('#install')).toEqual({ kind: 'anchor', id: 'install' })
    expect(go('#zwei-w%C3%B6rter')).toEqual({ kind: 'anchor', id: 'zwei-wörter' })
    expect(go('#')).toEqual({ kind: 'none' })
  })

  it('resolves a relative link against the file, inside the project', () => {
    expect(go('other.md')).toEqual({ kind: 'file', path: '/work/demo/docs/guide/other.md' })
    expect(go('./other.md#part')).toEqual({ kind: 'file', path: '/work/demo/docs/guide/other.md' })
    expect(go('../plan.md?x=1')).toEqual({ kind: 'file', path: '/work/demo/docs/plan.md' })
    expect(go('../../src/a%20b.ts')).toEqual({ kind: 'file', path: '/work/demo/src/a b.ts' })
    expect(go('/README.md'), 'from the root of the project').toEqual({
      kind: 'file',
      path: '/work/demo/README.md',
    })
  })

  it('does not follow what leaves the project', () => {
    expect(go('../../../outside.md')).toEqual({ kind: 'none' })
    expect(go('../../../../../etc/passwd')).toEqual({ kind: 'none' })
    expect(go('/../outside')).toEqual({ kind: 'none' })
    expect(go('../..')).toEqual({ kind: 'none' })
    expect(go('%zz')).toEqual({ kind: 'none' })
    expect(go('')).toEqual({ kind: 'none' })
  })

  it('marks every link of the preview with what a click does', () => {
    const box = render('[web](https://example.com) [file](../plan.md) [here](#top) [mail](mailto:a@b.de) [bad](javascript:x)')

    const links = [...box.querySelectorAll('a')].map((link) => [link.dataset.link, link.dataset.target])
    expect(links).toEqual([
      ['external', 'https://example.com/'],
      ['file', '/work/demo/docs/plan.md'],
      ['anchor', 'top'],
      ['none', undefined],
    ])
    expect([...box.querySelectorAll('a')].map((link) => link.hasAttribute('href'))).toEqual([
      true,
      true,
      true,
      false,
    ])
    expect(box.textContent, 'a javascript: link is no link at all').toContain('[bad](javascript:x)')
  })
})

describe('images', () => {
  const picture = (src: string) => classifyImage(src, context)

  it('reads a relative path inside the project through the main process', () => {
    expect(picture('shot.png')).toEqual({ kind: 'file', path: '/work/demo/docs/guide/shot.png' })
    expect(picture('../img/a%20b.JPG')).toEqual({ kind: 'file', path: '/work/demo/docs/img/a b.JPG' })
    expect(picture('/art/logo.svg')).toEqual({ kind: 'file', path: '/work/demo/art/logo.svg' })
  })

  it('does not load anything from the network, or from outside, or what is no image', () => {
    for (const src of [
      'https://example.com/a.png',
      'http://example.com/a.png',
      '//example.com/a.png',
      'file:///etc/passwd',
      '../../../../outside.png',
      'notes.txt',
      '',
      'data:text/html;base64,AAAA',
    ]) {
      expect(picture(src), src).toEqual({ kind: 'none' })
    }
  })

  it('keeps small inline images', () => {
    const url = 'data:image/png;base64,iVBORw0KGgo='
    expect(picture(url)).toEqual({ kind: 'inline', url })
    expect(render(`![dot](${url})`).querySelector('img')?.getAttribute('src')).toBe(url)
  })

  it('shows the alt text in place of an image from the network', () => {
    const box = render('![A chart of the year](https://example.com/chart.png)')

    expect(box.querySelector('img')).toBeNull()
    expect(box.querySelector('span.image-alt')?.textContent).toBe('A chart of the year')
  })

  it('leaves a local image without a source until the preview has loaded it', () => {
    const image = render('![shot](shot.png)').querySelector('img')

    expect(image?.hasAttribute('src')).toBe(false)
    expect(image?.dataset.localSrc).toBe('/work/demo/docs/guide/shot.png')
    expect(image?.alt).toBe('shot')
  })

  it('treats an image written as raw HTML the same way', () => {
    const box = render('<img src="https://example.com/a.png" alt="remote"> <img src="local.png" alt="local">')

    expect(box.querySelector('span.image-alt')?.textContent).toBe('remote')
    expect(box.querySelector('img')?.dataset.localSrc).toBe('/work/demo/docs/guide/local.png')
  })
})

describe('what raw HTML may make the preview load (IDE-137)', () => {
  /** A reserved name: a request to it would never leave the machine, and it names no real host. */
  const probe = '//audit-probe.invalid/share/x.png'
  const loading = [
    `<video id="v1" poster="${probe}" src="${probe}" width="40" height="40"></video>`,
    `<video><source src="${probe}"><track src="${probe}"></video>`,
    `<audio id="a1" src="/outside/secret.png"></audio>`,
    `<svg width="20" height="20"><image href="/outside/secret.png" width="20" height="20"/></svg>`,
    `<svg><image xlink:href="${probe}"/></svg>`,
    `<svg><use href="${probe}#a"/></svg>`,
    `<svg><filter id="f"><feImage href="${probe}"/></filter></svg>`,
    `<svg><a xlink:href="${probe}"><text>x</text></a></svg>`,
    `<svg><rect fill="url(${probe}#a)" filter="url(${probe}#b)" width="4" height="4"/></svg>`,
    `<picture><source srcset="${probe}"><img srcset="${probe} 2x" src="a.png" alt="a"></picture>`,
    `<map name="m"><area id="ar" href="https://example.com/x" shape="rect" coords="0,0,9,9"></map>`,
    `<table background="${probe}"><tr><td background="${probe}">cell</td></tr></table>`,
    `<div style="background: url(${probe})">styled</div>`,
    `<input type="image" src="${probe}">`,
    `<object data="${probe}"></object><embed src="${probe}">`,
    `<div ping="${probe}" poster="${probe}" data="${probe}" background="${probe}">attrs</div>`,
  ].join('\n\n')

  /** Every attribute of a node and its descendants that names the probe or a path outside. */
  function loadingAttributes(box: HTMLElement): string[] {
    const found: string[] = []
    for (const element of box.querySelectorAll('*')) {
      for (const attribute of element.attributes) {
        if (/audit-probe|outside|url\(/i.test(attribute.value)) {
          found.push(`${element.localName}[${attribute.name}]`)
        }
      }
    }
    return found
  }

  it('takes out every element and attribute that can load a URL', () => {
    const box = render(loading)

    expect(loadingAttributes(box)).toEqual([])
    expect(box.innerHTML).not.toMatch(
      /<(video|audio|track|picture|map|area|image|use|feimage|object|embed|source)\b|poster=|xlink:href|srcset=|background=|ping=|style=/i,
    )
  })

  it('takes out popovers and dialogs, which can show a box over the page', () => {
    const box = render(
      [
        '<dialog open id="d1">dialog text</dialog>',
        '<div popover id="p1">pop</div>',
        '<p><span popovertarget="p1" popovertargetaction="show">x</span></p>',
        '<details open><summary>more</summary>kept</details>',
      ].join('\n\n'),
    )

    expect(box.querySelector('dialog')).toBeNull()
    expect(box.innerHTML).not.toMatch(/popover/i)
    expect(box.querySelector('details')?.textContent).toContain('kept')
  })

  it('shows where an external link leads, whatever the author wrote as its title', () => {
    const link = render('[docs](https://example.com/docs "Harmless")').querySelector('a')

    expect(link?.title).toBe('https://example.com/docs')
  })

  it('does not trust the markers of the preview that a document brings along', () => {
    const box = render(
      '<img src="data:image/png;base64,iVBORw0KGgo=" data-local-src="/work/demo/other.png" alt="x">\n\n' +
        '<a href="#top" data-link="external" data-target="https://example.com/">anchor</a>\n',
    )

    expect(box.querySelector('img')?.hasAttribute('data-local-src')).toBe(false)
    const link = box.querySelector('a')
    expect(link?.dataset.link).toBe('anchor')
    expect(link?.dataset.target).toBe('top')
  })

  it('keeps only the classes that the preview itself makes', () => {
    const box = render(
      '<p class="tab selected language-x task-list-item">a</p>\n\n```ts\nx\n```\n\n- [ ] task\n',
    )

    expect(box.querySelector('p')?.className).toBe('language-x task-list-item')
    expect(box.querySelector('code')?.className).toBe('language-ts')
    expect(box.querySelector('li')?.className).toBe('task-list-item')
  })
})

describe('what a screen reader gets from the preview (IDE-176)', () => {
  it('names a task checkbox by the text of its item, without the nested list', () => {
    const box = render('- [ ] open **task**\n- [x] done\n  - [ ] nested\n')

    const names = [...box.querySelectorAll('input')].map((input) => input.getAttribute('aria-label'))
    expect(names).toEqual(['open task', 'done', 'nested'])
  })

  it('names the text that stands in place of an image from the network', () => {
    const image = render('![A chart of the year](https://example.com/chart.png)').querySelector(
      'span.image-alt',
    )

    expect(image?.getAttribute('role')).toBe('img')
    expect(image?.getAttribute('aria-label')).toContain('A chart of the year')
    expect(image?.textContent).toBe('A chart of the year')
  })

  it('moves the focus to the target of an anchor, and scrolls to it', () => {
    const box = render('# Top\n\n[down](#end)\n\n## End\n')
    document.body.append(box)
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled

    expect(showAnchor(box, 'end')).toBe(true)

    expect(document.activeElement?.id).toBe(`${anchorPrefix}end`)
    expect(scrolled).toHaveBeenCalledOnce()
    expect(showAnchor(box, 'missing')).toBe(false)
    box.remove()
  })
})
