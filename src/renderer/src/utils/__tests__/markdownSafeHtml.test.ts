import { describe, expect, it } from 'vitest'
import {
  renderFamiliarMarkdown,
  renderMarkdown,
  renderMarkdownPlain,
  renderWikiMarkdown
} from '../markdown'

describe('markdownSafeHtml — <details> / <summary>', () => {
  it('renders same-line <details> <summary> with a fenced code block inside', () => {
    const md = [
      '## Relevant Scrubbed Diagnostics',
      '',
      '<details> <summary>Relevant log excerpts (scrubbed)</summary>',
      '',
      '```json',
      '{"ts":"2026-12-21T15:03:58.638Z","level":"error"}',
      '```',
      '',
      '</details>'
    ].join('\n')

    const html = renderMarkdown(md)
    expect(html).toContain('<details>')
    expect(html).toContain('<summary>Relevant log excerpts (scrubbed)</summary>')
    expect(html).toContain('<pre data-lang="json">')
    expect(html).toContain('</details>')
    expect(html).not.toContain('&lt;details&gt;')
    expect(html).not.toContain('&lt;summary&gt;')
  })

  it('supports <details open> and inline markdown inside <summary>', () => {
    const md = [
      '<details open>',
      '<summary>Check <code>foo</code> and **bold**</summary>',
      '',
      '- item one',
      '- item two',
      '</details>'
    ].join('\n')

    const html = renderMarkdown(md)
    expect(html).toContain('<details open="">')
    expect(html).toContain(
      '<summary>Check &lt;code&gt;foo&lt;/code&gt; and <strong>bold</strong></summary>'
    )
    expect(html).toContain('<ul>')
    expect(html).toContain('<li>item one</li>')
  })

  it('supports single-line <details><summary>...</summary>...</details>', () => {
    const html = renderMarkdown('<details><summary>Quick</summary>Inline **text**</details>')
    expect(html).toContain('<details>')
    expect(html).toContain('<summary>Quick</summary>')
    expect(html).toContain('<p>Inline <strong>text</strong></p>')
    expect(html).toContain('</details>')
  })

  it('supports nested <details> blocks', () => {
    const md = [
      '<details>',
      '<summary>Outer</summary>',
      '',
      '<details>',
      '<summary>Inner</summary>',
      '',
      'Deep content',
      '</details>',
      '',
      '</details>'
    ].join('\n')

    const html = renderMarkdown(md)
    expect(html.match(/<details>/g)).toHaveLength(2)
    expect(html.match(/<\/details>/g)).toHaveLength(2)
    expect(html).toContain('<summary>Outer</summary>')
    expect(html).toContain('<summary>Inner</summary>')
    expect(html).toContain('<p>Deep content</p>')
  })

  it('does not let </details> inside a fenced code block close the outer <details>', () => {
    const md = [
      '<details>',
      '<summary>HTML example</summary>',
      '',
      '```html',
      '<details><summary>Inner</summary></details>',
      '```',
      '',
      'Still inside outer.',
      '</details>'
    ].join('\n')

    const html = renderMarkdown(md)
    expect(html.match(/<details>/g)).toHaveLength(1)
    expect(html.match(/<\/details>/g)).toHaveLength(1)
    expect(html).toContain('<p>Still inside outer.</p>')
    // The code block inside stayed escaped
    expect(html).toContain('&lt;details&gt;&lt;summary&gt;Inner&lt;/summary&gt;&lt;/details&gt;')
  })

  it('renders what follows </details> on the same line', () => {
    const one = '<details><summary>A</summary>B</details>'
    expect(renderMarkdown(`${one} See *below*`)).toMatch(
      /<\/details>\s*<p>See <em>below<\/em><\/p>/
    )
    expect(renderMarkdown(`${one} ${one}`).match(/<summary>A<\/summary>/g)).toHaveLength(2)
    const html = renderMarkdown('<details>\n\nbody\n\nend</details> See below')
    expect(html).toMatch(/<p>end<\/p>\s*<\/details>\s*<p>See below<\/p>/)
  })

  it('keeps the text of a <summary> that is never closed', () => {
    const html = renderMarkdown('<details><summary>Foo unclosed\n\nbody\n\n</details>')
    expect(html).toContain('<p>Foo unclosed</p>')
    expect(html).toContain('<p>body</p>')
  })

  it('renders <details> without <summary> and across wiki, familiar, and plain renderers', () => {
    const md = '<details>\n\nHidden note\n\n</details>'
    for (const render of [
      renderMarkdown,
      renderWikiMarkdown,
      renderFamiliarMarkdown,
      renderMarkdownPlain
    ]) {
      const html = render(md)
      expect(html).toContain('<details>')
      expect(html).toContain('<p>Hidden note</p>')
      expect(html).toContain('</details>')
    }
  })
})

describe('markdownSafeHtml — common safe inline and void tags', () => {
  it('renders <br> inside GFM table cells and prose', () => {
    const md = [
      '| Action | Keys |',
      '| --- | --- |',
      '| Save | <kbd>Ctrl</kbd>+<kbd>S</kbd><br>or <kbd>Cmd</kbd>+<kbd>S</kbd> |'
    ].join('\n')
    const html = renderMarkdown(md)
    expect(html).toContain('<kbd>Ctrl</kbd>+<kbd>S</kbd><br>\nor <kbd>Cmd</kbd>+<kbd>S</kbd>')
  })

  it('renders paired inline formatting tags and <abbr title="...">', () => {
    const md =
      'H<sub>2</sub>O, 2<sup>10</sup>, <mark>hi</mark>, <u>u</u>, <ins>add</ins>, <del>rm</del>, <s>old</s>, <b>b</b>, <strong>st</strong>, <i>i</i>, <em>em</em>, <small>sm</small>, <abbr title="HyperText Markup Language">HTML</abbr>'
    const html = renderMarkdown(md)
    expect(html).toContain('H<sub>2</sub>O')
    expect(html).toContain('2<sup>10</sup>')
    expect(html).toContain('<mark>hi</mark>')
    expect(html).toContain('<u>u</u>')
    expect(html).toContain('<ins>add</ins>')
    expect(html).toContain('<del>rm</del>')
    expect(html).toContain('<s>old</s>')
    expect(html).toContain('<b>b</b>')
    expect(html).toContain('<strong>st</strong>')
    expect(html).toContain('<i>i</i>')
    expect(html).toContain('<em>em</em>')
    expect(html).toContain('<small>sm</small>')
    expect(html).toContain('<abbr title="HyperText Markup Language">HTML</abbr>')
  })

  it('renders standalone <hr> and <hr />', () => {
    expect(renderMarkdown('Above\n\n<hr />\n\nBelow')).toContain('<hr>')
  })

  it('keeps unmatched or unclosed inline tags escaped as literal text', () => {
    expect(renderMarkdown('Unclosed <mark>text')).toContain('&lt;mark&gt;text')
    expect(renderMarkdown('Stray </kbd> tag')).toContain('&lt;/kbd&gt;')
    const misnested = renderMarkdown('<b>bold <i>oops</b>')
    expect(misnested).toContain('<b>bold &lt;i&gt;oops</b>')
  })

  it('leaves inline code spans untouched', () => {
    const html = renderMarkdown('Use `<kbd>Ctrl</kbd>` and `<details>` in docs.')
    expect(html).toContain('<code>&lt;kbd&gt;Ctrl&lt;/kbd&gt;</code>')
    expect(html).toContain('<code>&lt;details&gt;</code>')
  })
})

describe('markdownSafeHtml — XSS & unknown tag safety', () => {
  it('escapes dangerous tags and attributes', () => {
    const samples = [
      '<script>alert(1)</script>',
      '<img src="x" onerror="alert(1)">',
      '<iframe src="javascript:alert(1)"></iframe>',
      '<details onclick="alert(1)"><summary>Click</summary>Body</details>',
      '<kbd onclick="alert(1)">Ctrl</kbd>',
      '<abbr title="ok" onmouseover="alert(1)">X</abbr>'
    ]
    for (const sample of samples) {
      const html = renderMarkdown(sample)
      expect(html).not.toMatch(/<(?:script|img|iframe|details|kbd|abbr)\b/i)
      expect(html).toContain('&lt;')
    }
  })

  it('escapes <abbr> title attribute values safely', () => {
    const html = renderMarkdown('<abbr title=\'a "quoted" & <tag>\'>X</abbr>')
    expect(html).toContain('<abbr title="a &quot;quoted&quot; &amp; &lt;tag&gt;">X</abbr>')
  })

  it('preserves unbackticked type parameters and placeholder tags as visible escaped text', () => {
    const html = renderMarkdown('Pass Array<string> or <user-id> to the helper.')
    expect(html).toContain('Array&lt;string&gt;')
    expect(html).toContain('&lt;user-id&gt;')
  })
})
