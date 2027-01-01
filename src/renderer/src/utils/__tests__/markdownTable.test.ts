import { describe, expect, it } from 'vitest'
import { renderFamiliarMarkdown, renderMarkdown } from '../markdown'

const TABLE_MD = [
  '| Col A | Col B | Col C |',
  '| --- | --- | --- |',
  '| Alpha | Beta | Gamma |'
].join('\n')

describe('markdown table wrapper', () => {
  it('wraps GFM tables in .chat-table-wrapper for horizontal scroll and rounded clipping', () => {
    const html = renderMarkdown(TABLE_MD)
    expect(html).toContain('<chat-table-clamp><div class="chat-table-wrapper"><table>')
    expect(html).toContain('</table></div></chat-table-clamp>')
  })

  it('wraps tables in Familiar markdown too', () => {
    const html = renderFamiliarMarkdown(TABLE_MD)
    expect(html).toContain('<chat-table-clamp><div class="chat-table-wrapper"><table>')
    expect(html).toContain('</table></div></chat-table-clamp>')
  })

  it('does not double-wrap escaped <table> tags inside code blocks', () => {
    const html = renderMarkdown('```html\n<table><tr><td>x</td></tr></table>\n```')
    expect(html).not.toContain('chat-table-wrapper')
  })
})
