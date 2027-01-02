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

  const cell = (text: string): string =>
    /<td[^]*<\/td>/.exec(renderMarkdown(`| A |\n| --- |\n| ${text} |`))?.[0] ?? ''

  it('lets a path wrap after its separators and nowhere else', () => {
    expect(cell('docs/storage/option-1.md')).toContain(
      '>docs/<wbr>storage/<wbr><span class="whitespace-nowrap">option-1.md</span><'
    )
    expect(cell('`src/main/a_b.ts`')).toContain('>src/<wbr>main/<wbr>a_<wbr>b.ts<')
    expect(cell('docs/storage/option-1.md')).toContain('data-path="docs/storage/option-1.md"')
    expect(cell('internationalization')).not.toContain('<wbr>')
  })

  it('keeps dates and file extensions whole', () => {
    expect(cell('2027-01-02')).toContain('<span class="whitespace-nowrap">2027-01-02</span>')
    const name = 'src/SomeQuiteLongServiceName.ts'
    expect(cell(name)).toContain('>src/<wbr>SomeQuiteLongServiceName.ts<')
  })

  it('splits a word too long for a column and keeps its characters', () => {
    const hash = 'a1b2c3d4'.repeat(8)
    const parts = (/<code>([^]*)<\/code>/.exec(cell(`\`${hash}\``))?.[1] ?? '').split('<wbr>')
    expect(parts.join('')).toBe(hash)
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(24)
    expect(cell(`\`${'x'.repeat(23)}&&y\``)).not.toMatch(/&a?m?p?<wbr>/)
  })

  it('marks only cells with enough text to need a wider column', () => {
    expect(cell('OK')).toContain('<td>')
    expect(cell('Keeps the board in the repo and syncs over git')).toContain('<td data-long>')
  })

  it('leaves text outside tables alone', () => {
    expect(renderMarkdown('docs/storage/option-1.md')).not.toContain('<wbr>')
  })
})
