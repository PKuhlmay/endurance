/**
 * Makes the HTML that comes from a language server's Markdown safe to show. Servers can put raw
 * HTML into their documentation, and the page it lands in can write files through the bridge.
 *
 * It does not clean the input but builds new HTML from it: only the tags in `allowed` are written,
 * and of their attributes only a `class` of the code highlighting. Everything that is not a well-formed tag is text,
 * with `<` and `>` escaped. So nothing the server sends can become a script, a handler, an image
 * that loads from the net, a frame or a form. Links stay as text: a click on one must not
 * navigate the app.
 */

const allowed = new Set([
  'p', 'pre', 'code', 'em', 'strong', 'b', 'i', 'u', 's', 'del', 'ins', 'kbd', 'sub', 'sup',
  'ul', 'ol', 'li', 'br', 'hr', 'span', 'div', 'blockquote',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'dl', 'dt', 'dd',
]) // prettier-ignore

const voidTags = new Set(['br', 'hr'])

/** Tags whose content is no text for the reader: it goes with the tag. */
const withContent = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template', 'noscript',
  'textarea', 'title', 'head', 'select', 'button', 'audio', 'video', 'canvas', 'applet',
]) // prettier-ignore

const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/y
const classAttribute = /(?:^|\s)class\s*=\s*(?:"([^"]*)"|'([^']*)')/i
/**
 * The class names that the highlighting of code in documentation makes: the generated ones of
 * CodeMirror's styles (`ͼ1b`), `tok-*` and the language of a code block (`language-c++`). Any
 * other class could be one of the styles of the app, and a server could dress its text as part
 * of the app with it (IDE-149).
 */
const highlightClass = /^(?:ͼ[0-9a-z]{1,8}|tok-[a-z0-9-]{1,40}|language-[A-Za-z0-9_+#.-]{1,40})$/

const escapeText = (text: string): string => text.replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function sanitizeServerHtml(html: string): string {
  let output = ''
  const open: string[] = []
  let at = 0
  while (at < html.length) {
    const next = html.indexOf('<', at)
    if (next < 0) {
      output += escapeText(html.slice(at))
      break
    }
    output += escapeText(html.slice(at, next))
    at = next

    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 4)
      at = end < 0 ? html.length : end + 3
      continue
    }
    tag.lastIndex = at
    const match = tag.exec(html)
    if (!match) {
      // Not a tag we can read: it is text.
      output += '&lt;'
      at += 1
      continue
    }
    at = tag.lastIndex
    const [, slash, rawName = '', attributes = ''] = match
    const name = rawName.toLowerCase()
    const closing = slash === '/'

    if (withContent.has(name)) {
      if (!closing) {
        const end = html.toLowerCase().indexOf(`</${name}`, at)
        const close = end < 0 ? -1 : html.indexOf('>', end)
        at = close < 0 ? html.length : close + 1
      }
      continue
    }
    // A link keeps its words and loses its target.
    const written = name === 'a' ? 'span' : name
    if (!allowed.has(written)) continue

    if (closing) {
      const index = open.lastIndexOf(written)
      if (index < 0) continue
      // Close what was left open inside of it, so that the result stays nested.
      for (let level = open.length - 1; level >= index; level--) output += `</${open[level]}>`
      open.length = index
      continue
    }
    const given = classAttribute.exec(attributes)
    const classes = (given?.[1] ?? given?.[2] ?? '').split(/\s+/).filter((each) => highlightClass.test(each))
    const own = name === 'a' ? 'cm-lsp-link' : ''
    const all = [own, ...classes].filter(Boolean).join(' ')
    output += `<${written}${all ? ` class="${all}"` : ''}>`
    if (!voidTags.has(written)) open.push(written)
  }
  for (let level = open.length - 1; level >= 0; level--) output += `</${open[level]}>`
  return output
}
