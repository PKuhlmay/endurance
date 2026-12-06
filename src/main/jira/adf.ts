/** Atlassian Document Format, the description of a ticket, as plain text. */
interface AdfNode {
  type?: unknown
  text?: unknown
  attrs?: { text?: unknown; url?: unknown }
  content?: unknown
}

const isNode = (value: unknown): value is AdfNode => typeof value === 'object' && value !== null

const children = (node: AdfNode): AdfNode[] =>
  Array.isArray(node.content) ? node.content.filter(isNode) : []

/** The text inside a node that holds only inline content. */
function inline(node: AdfNode): string {
  if (node.type === 'text') return typeof node.text === 'string' ? node.text : ''
  if (node.type === 'hardBreak') return '\n'
  if (node.type === 'mention' || node.type === 'emoji') {
    return typeof node.attrs?.text === 'string' ? node.attrs.text : ''
  }
  if (node.type === 'inlineCard') {
    return typeof node.attrs?.url === 'string' ? node.attrs.url : ''
  }
  return children(node).map(inline).join('')
}

/** The blocks of a node, one string each: a paragraph, a list entry, a code block. */
function blocks(node: AdfNode): string[] {
  if (node.type === 'bulletList' || node.type === 'orderedList') {
    return children(node).map((item, index) => {
      const marker = node.type === 'bulletList' ? '•' : `${index + 1}.`
      return `${marker} ${blocks(item).join('\n')}`
    })
  }
  if (node.type === 'listItem' || node.type === 'blockquote' || node.type === 'panel') {
    return children(node).flatMap(blocks)
  }
  if (node.type === 'table' || node.type === 'tableRow' || node.type === 'tableCell') {
    return children(node).flatMap(blocks)
  }
  const text = inline(node)
  return text === '' ? [] : [text]
}

export function adfToText(doc: unknown): string {
  if (!isNode(doc) || doc.type !== 'doc') return ''
  return children(doc)
    .flatMap((node) => {
      const parts = blocks(node)
      // The entries of a list stay together; everything else is a paragraph of its own.
      return node.type === 'bulletList' || node.type === 'orderedList'
        ? [parts.join('\n')]
        : parts
    })
    .join('\n\n')
}
