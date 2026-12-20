// What of a server's documentation reaches the page: formatting and code, nothing that runs,
// loads or navigates.
import { describe, expect, it } from 'vitest'
import { sanitizeServerHtml } from '../../src/renderer/src/editor/lsp/sanitize'

const clean = sanitizeServerHtml

describe('server documentation', () => {
  it('keeps the formatting that Markdown makes, and the classes of highlighted code', () => {
    const html =
      '<p>A <strong>bold</strong> and <em>soft</em> word, <code>x</code></p>' +
      '<pre><code class="language-typescript"><span class="ͼ1b">const</span> a</code></pre>' +
      '<ul><li>one</li><li>two<br>lines</li></ul>'

    expect(clean(html)).toBe(html)
  })

  it('removes scripts with what is inside, handlers, styles and frames', () => {
    expect(clean('a<script>alert(1)</script>b')).toBe('ab')
    expect(clean('<p onclick="alert(1)" style="x:y" id="z">t</p>')).toBe('<p>t</p>')
    expect(clean('<style>p{display:none}</style><iframe src="https://x.y"></iframe>t')).toBe('t')
    expect(clean('<svg onload="alert(1)"><circle/></svg>t')).toBe('t')
    expect(clean('<SCRIPT >alert(1)</SCRIPT>t')).toBe('t')
    expect(clean('<script>never closed')).toBe('')
  })

  it('shows no image that would load from the net', () => {
    expect(clean('<img src="https://x.y/a.png" alt="a"> text')).toBe(' text')
    expect(clean('<p><img src=x onerror=alert(1)></p>')).toBe('<p></p>')
  })

  it('shows a link as text with its words, that cannot be clicked', () => {
    const html = clean('<a href="javascript:alert(1)">docs</a> and <a href="https://x.y">more</a>')

    expect(html).toBe('<span class="cm-lsp-link">docs</span> and <span class="cm-lsp-link">more</span>')
    expect(html).not.toContain('href')
  })

  it('writes only a class of the highlighting, and no other attribute', () => {
    expect(clean('<span class="ͼ1b ͼ2" data-x="1" title="t">x</span>')).toBe('<span class="ͼ1b ͼ2">x</span>')
    expect(clean('<code class="language-c++">x</code>')).toBe('<code class="language-c++">x</code>')
    expect(clean('<span class="a&quot; onmouseover=&quot;x">x</span>')).toBe('<span>x</span>')
    expect(clean('<span class=\'"><script>\'>x</span>')).toBe('<span>x</span>')
  })

  it('drops a class that the styles of the app know, so that a server cannot dress its text as part of the app (IDE-149)', () => {
    expect(clean('<div class="modal-backdrop">x</div>')).toBe('<div>x</div>')
    expect(clean('<span class="ͼ1b modal-backdrop">x</span>')).toBe('<span class="ͼ1b">x</span>')
    expect(clean('<span class="cm-lsp-link">x</span>')).toBe('<span>x</span>')
  })

  it('turns everything that is no tag into text, and closes what was left open', () => {
    expect(clean('1 < 2 and 3 > 2')).toBe('1 &lt; 2 and 3 &gt; 2')
    expect(clean('<p>open <b>bold')).toBe('<p>open <b>bold</b></p>')
    expect(clean('<b><i>x</b>y')).toBe('<b><i>x</i></b>y')
    expect(clean('a <b')).toBe('a &lt;b')
    expect(clean('<!-- hidden --><p>x</p>')).toBe('<p>x</p>')
    // Entities are text for the browser, whatever they spell.
    expect(clean('&lt;script&gt;')).toBe('&lt;script&gt;')
  })
})
