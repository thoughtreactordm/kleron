import MarkdownIt from 'markdown-it'
import { describe, expect, it } from 'vitest'
import { fileRefPlugin } from './markdownFileRef'

const md = new MarkdownIt().use(fileRefPlugin)

describe('fileRefPlugin', () => {
  it('preserves line numbers on bare and code file references', () => {
    expect(md.renderInline('src/app.ts:42')).toContain('data-line="42"')
    expect(md.renderInline('`src/app.ts:42`')).toContain('data-line="42"')
  })
})
