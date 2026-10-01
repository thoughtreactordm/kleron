import { describe, expect, it } from 'vitest'
import { markdownHeadings } from './markdownHeadings'

describe('markdownHeadings', () => {
  it('lists ATX and setext headings with 1-based lines', () => {
    const text = ['# Title', '', 'Intro', '', 'Setext', '------', '', '### Deep'].join('\n')
    expect(markdownHeadings(text)).toEqual([
      { text: 'Title', level: 1, line: 1 },
      { text: 'Setext', level: 2, line: 5 },
      { text: 'Deep', level: 3, line: 8 }
    ])
  })

  it('ignores # lines inside code fences', () => {
    const text = ['```sh', '# not a heading', '```', '## Real'].join('\n')
    expect(markdownHeadings(text)).toEqual([{ text: 'Real', level: 2, line: 4 }])
  })

  it('strips inline markup from heading text', () => {
    expect(markdownHeadings('## **Bold** and `code` [link](x)')[0].text).toBe('Bold and code link')
  })

  it('skips frontmatter and keeps line numbers file-relative', () => {
    const text = ['---', 'title: x', '---', '', '# After'].join('\n')
    expect(markdownHeadings(text)).toEqual([{ text: 'After', level: 1, line: 5 }])
  })
})
