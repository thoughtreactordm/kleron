import { describe, expect, it } from 'vitest'
import MarkdownIt from 'markdown-it'
import { blockIdPlugin } from '../markdownBlockId'

const md = new MarkdownIt().use(blockIdPlugin)
const render = (src: string): string => md.render(src).trim()

describe('blockIdPlugin', () => {
  it('moves a heading id onto the heading', () => {
    expect(render('## Dark mode toggle ^dark-mode-toggle')).toBe(
      '<h2 data-block-id="dark-mode-toggle">Dark mode toggle</h2>'
    )
  })

  it('moves a paragraph id onto the paragraph', () => {
    expect(render('Rows stream to disk. ^retry-rule')).toBe(
      '<p data-block-id="retry-rule">Rows stream to disk.</p>'
    )
  })

  it("puts a tight list item's id on the item, not its hidden paragraph", () => {
    const html = render('- outer\n  - inner ^inner')
    expect(html).toContain('<li data-block-id="inner">inner</li>')
    expect(html).not.toContain('^inner')
  })

  it('drops an id on its own line and the break before it', () => {
    expect(render('A paragraph.\n^para')).toBe('<p data-block-id="para">A paragraph.</p>')
  })

  it('moves a table cell id onto the cell', () => {
    const html = render('| a | b |\n| - | - |\n| one ^cell | two |')
    expect(html).toContain('<td data-block-id="cell">one</td>')
  })

  it('leaves text that is not a trailing id alone', () => {
    expect(render('x^y and `code ^id`')).toBe('<p>x^y and <code>code ^id</code></p>')
    expect(render('```\nline ^id\n```')).toContain('line ^id')
  })
})
