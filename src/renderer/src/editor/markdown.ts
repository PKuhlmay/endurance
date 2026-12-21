import DOMPurify, { type Config } from 'dompurify'
import MarkdownIt, { type StateCore } from 'markdown-it'
import { imageTypeOf } from '../../../shared/images'
import { t } from '../i18n'
import {
  childPath,
  inRootSpelling,
  isAtOrBelowPath,
  isSamePath,
  isWindowsPath,
  parentPath,
} from '../../../shared/paths'

/**
 * Markdown to a document fragment for the preview (IDE-89): GitHub's flavor as far as the
 * preview shows it, with everything that is not text taken out. The result is made of DOM nodes
 * and put into the page as they are, never serialized and parsed again.
 */

/** Where a file is, and where its project is: links and images are relative to the file. */
export interface MarkdownContext {
  projectRoot: string
  /** Absolute path of the Markdown file. */
  filePath: string
}

/** What a click on a link does in the preview. */
export type LinkTarget =
  | { kind: 'external'; url: string }
  /** Scrolls to the element whose id was given (before the prefix that sanitizing adds). */
  | { kind: 'anchor'; id: string }
  | { kind: 'file'; path: string }
  | { kind: 'none' }

const hasScheme = /^[a-z][a-z0-9+.-]*:/i

/** Resolves `.` and `..`; null if the path leaves the project or is not usable. */
function resolveInProject(reference: string, { projectRoot, filePath }: MarkdownContext): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(reference)
  } catch {
    return null
  }
  if (decoded === '' || decoded.includes('\0')) return null
  // On Windows "\" separates too: it must not carry a ".." past the check.
  const target = isWindowsPath(projectRoot) ? decoded.replaceAll('\\', '/') : decoded
  let path = target.startsWith('/') ? projectRoot : parentPath(filePath)
  for (const part of target.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      const parent = parentPath(path)
      if (parent === path) return null
      path = parent
    } else path = childPath(path, part)
  }
  if (!isAtOrBelowPath(path, projectRoot) || isSamePath(path, projectRoot)) return null
  return inRootSpelling(projectRoot, path)
}

export function classifyLink(href: string, context: MarkdownContext): LinkTarget {
  const target = href.trim()
  if (target === '') return { kind: 'none' }
  if (target.startsWith('#')) {
    try {
      return target.length > 1 ? { kind: 'anchor', id: decodeURIComponent(target.slice(1)) } : { kind: 'none' }
    } catch {
      return { kind: 'none' }
    }
  }
  if (target.startsWith('//') || hasScheme.test(target)) {
    try {
      const url = new URL(target.startsWith('//') ? `https:${target}` : target)
      return url.protocol === 'http:' || url.protocol === 'https:'
        ? { kind: 'external', url: url.href }
        : { kind: 'none' }
    } catch {
      return { kind: 'none' }
    }
  }
  const path = resolveInProject(target.replace(/[?#].*$/s, ''), context)
  return path === null ? { kind: 'none' } : { kind: 'file', path }
}

/** The data URLs of images that are shown as they are; they load nothing. */
const inlineImage = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon);base64,[a-z0-9+/=]*$/i

/**
 * What an image of the Markdown is: a file of the project, which the main process reads, a
 * data URL, or nothing the preview shows (anything from the network).
 */
export type ImageSource =
  | { kind: 'file'; path: string }
  | { kind: 'inline'; url: string }
  | { kind: 'none' }

export function classifyImage(src: string, context: MarkdownContext): ImageSource {
  const target = src.trim()
  if (inlineImage.test(target)) return { kind: 'inline', url: target }
  if (target === '' || target.startsWith('//') || hasScheme.test(target)) return { kind: 'none' }
  const path = resolveInProject(target.replace(/[?#].*$/s, ''), context)
  return path !== null && imageTypeOf(path) !== null ? { kind: 'file', path } : { kind: 'none' }
}

// --- Markdown ---------------------------------------------------------------------------

/** The slug GitHub gives a heading: lower case, letters and digits, spaces become hyphens. */
export const slugOf = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-')

/** Gives every heading an id, like GitHub does; the same text a second time gets "-1". */
function headingIds(state: StateCore): void {
  const counts = new Map<string, number>()
  const taken = new Set<string>()
  state.tokens.forEach((token, index) => {
    if (token.type !== 'heading_open') return
    const inline = state.tokens[index + 1]
    const slug = slugOf(inline?.children?.map((child) => child.content).join('') ?? '')
    if (slug === '') return
    // A heading named like a counted one ("Foo 1" after two "Foo") must not take its id (IDE-149).
    let id = slug
    let count = counts.get(slug) ?? 0
    while (taken.has(id)) id = `${slug}-${++count}`
    counts.set(slug, count)
    taken.add(id)
    token.attrSet('id', id)
  })
}

const taskMarker = /^\[([ xX])\][ \t]+/

/** "- [ ] item" and "- [x] item" become a list item with a checkbox. */
function taskLists(state: StateCore): void {
  const { tokens } = state
  for (let index = 2; index < tokens.length; index++) {
    const inline = tokens[index]
    const first = inline?.children?.[0]
    if (!inline || inline.type !== 'inline' || first?.type !== 'text') continue
    if (tokens[index - 1]?.type !== 'paragraph_open' || tokens[index - 2]?.type !== 'list_item_open') {
      continue
    }
    const marker = taskMarker.exec(first.content)
    if (!marker) continue
    first.content = first.content.slice(marker[0].length)
    const box = new state.Token('html_inline', '', 0)
    box.content = `<input type="checkbox" disabled${marker[1] === ' ' ? '' : ' checked'}> `
    inline.children?.unshift(box)
    tokens[index - 2]?.attrJoin('class', 'task-list-item')
  }
}

const columnAlignment = /text-align:\s*(left|right|center)/

/** Table alignment arrives as an inline style, which is not let through; it becomes data-align. */
function tableAlignment(state: StateCore): void {
  for (const token of state.tokens) {
    if (token.type !== 'th_open' && token.type !== 'td_open') continue
    const align = columnAlignment.exec(String(token.attrGet('style') ?? ''))?.[1]
    token.attrs = (token.attrs ?? []).filter(([name]) => name !== 'style')
    if (align) token.attrSet('data-align', align)
  }
}

const markdown = new MarkdownIt({ html: true, linkify: true, typographer: false })
markdown.core.ruler.push('heading_ids', headingIds)
markdown.core.ruler.push('task_lists', taskLists)
markdown.core.ruler.push('table_alignment', tableAlignment)

/** The YAML head at the very start of a file, which GitHub shows as a table and we as a block. */
const frontMatter = /^---[ \t]*\n([\s\S]*?\n)?---[ \t]*(?:\n|$)/

// --- Sanitizing -------------------------------------------------------------------------

const purifier: Config & { RETURN_DOM_FRAGMENT: true } = {
  RETURN_DOM_FRAGMENT: true,
  // The ids and names a document brings get a prefix, so that none of them can be taken for
  // something of the page (`user-content-`, as on GitHub).
  SANITIZE_NAMED_PROPS: true,
  // Everything that fetches a file of its own (IDE-137: media, SVG images and references, image
  // maps) or that opens a box over the page (dialog, popover) stays out. What is left that can
  // name a URL is `a` and `img`, and `finish` classifies those.
  FORBID_TAGS: [
    'style',
    'form',
    'button',
    'select',
    'textarea',
    'source',
    'link',
    'meta',
    'video',
    'audio',
    'track',
    'picture',
    'map',
    'area',
    'dialog',
    'image',
    'use',
    'feimage',
    'foreignobject',
  ],
  FORBID_ATTR: [
    'style',
    'srcset',
    'target',
    'formaction',
    'poster',
    'background',
    'ping',
    'popover',
    'popovertarget',
    'popovertargetaction',
  ],
}

/** Attributes that name something to load or to go to; only the classified `a` and `img` keep one. */
const urlAttributes = new Set([
  'src',
  'srcset',
  'poster',
  'href',
  'xlink:href',
  'background',
  'action',
  'formaction',
  'data',
  'ping',
])

/** The attributes by which `finish` marks what the preview acts on; a document may not bring them. */
const previewMarkers = ['data-link', 'data-target', 'data-local-src']

/** The classes that the preview itself makes (code blocks, task items); a document brings no others. */
const ownClass = /^(?:language-[\w+#.-]+|task-list-item|front-matter)$/

/** The one attribute that a classified element keeps. */
const keptUrlAttribute: Record<string, string> = { a: 'href', img: 'src' }

/** How the page names the id that a link to "#id" means. */
export const anchorPrefix = 'user-content-'

/** Marks what the preview has to act on, and takes out what it must not show. */
function finish(fragment: DocumentFragment, context: MarkdownContext): void {
  // Whatever could load a URL, except where the classification below decides about it, and
  // whatever could pass for the preview's own markers or for a part of the app.
  for (const element of fragment.querySelectorAll('*')) {
    const kept = keptUrlAttribute[element.localName]
    for (const { name, value } of [...element.attributes]) {
      const lower = name.toLowerCase()
      if (
        previewMarkers.includes(lower) ||
        (urlAttributes.has(lower) && lower !== kept) ||
        /url\s*\(/i.test(value)
      ) {
        element.removeAttribute(name)
      }
    }
    if (element.classList.length > 0) {
      const own = [...element.classList].filter((name) => ownClass.test(name))
      if (own.length > 0) element.setAttribute('class', own.join(' '))
      else element.removeAttribute('class')
    }
  }
  for (const input of fragment.querySelectorAll('input')) {
    if (input.type === 'checkbox') {
      input.disabled = true
      const name = itemText(input)
      if (name !== '' && !input.hasAttribute('aria-label')) input.setAttribute('aria-label', name)
    } else input.remove()
  }
  for (const link of fragment.querySelectorAll('a')) {
    const target = classifyLink(link.getAttribute('href') ?? '', context)
    if (target.kind === 'none') link.removeAttribute('href')
    link.dataset.link = target.kind
    // The real destination is what the tooltip shows, whatever the text or the title says.
    if (target.kind === 'external') {
      link.dataset.target = target.url
      link.title = target.url
    }
    if (target.kind === 'file') link.dataset.target = target.path
    if (target.kind === 'anchor') link.dataset.target = target.id
  }
  for (const image of fragment.querySelectorAll('img')) {
    const source = classifyImage(image.getAttribute('src') ?? '', context)
    if (source.kind === 'inline') continue
    image.removeAttribute('src')
    if (source.kind === 'file') {
      image.dataset.localSrc = source.path
      continue
    }
    // The network is not loaded. What stands there instead is the text of the image.
    image.replaceWith(imageText(image.ownerDocument, image.getAttribute('alt') ?? ''))
  }
}

/** What stands in place of an image that is not shown: its text, named as an image. */
export function imageText(owner: Document, alt: string): HTMLSpanElement {
  const text = owner.createElement('span')
  text.className = 'image-alt'
  text.textContent = alt
  if (alt !== '') {
    text.setAttribute('role', 'img')
    text.setAttribute('aria-label', t('editor.markdown.imageAlt', { alt }))
  }
  return text
}

/** The text of a list item without its nested lists: what a task checkbox is for. */
function itemText(box: HTMLInputElement): string {
  const item = box.closest('li')
  if (!item) return ''
  const copy = item.cloneNode(true) as HTMLElement
  for (const part of copy.querySelectorAll('ul, ol, input')) part.remove()
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * Brings the target of an anchor into view and gives it the focus, so that the next Tab key
 * goes on from there and a screen reader reads it. False if the document has no such id.
 */
export function showAnchor(root: ParentNode, id: string): boolean {
  const wanted = `${anchorPrefix}${id}`
  for (const element of root.querySelectorAll<HTMLElement>('[id]')) {
    if (element.id !== wanted) continue
    if (!element.hasAttribute('tabindex')) element.tabIndex = -1
    element.focus({ preventScroll: true })
    element.scrollIntoView({ block: 'start' })
    return true
  }
  return false
}

export function renderMarkdown(source: string, context: MarkdownContext): DocumentFragment {
  const head = frontMatter.exec(source)
  const html = markdown.render(head ? source.slice(head[0].length) : source)
  // Null if DOMPurify cannot work here (no window): nothing is shown rather than unclean HTML.
  const fragment = DOMPurify.sanitize(html, purifier) ?? document.createDocumentFragment()
  if (head) {
    const block = fragment.ownerDocument.createElement('pre')
    block.className = 'front-matter'
    block.textContent = (head[1] ?? '').trimEnd()
    fragment.prepend(block)
  }
  finish(fragment, context)
  return fragment
}
