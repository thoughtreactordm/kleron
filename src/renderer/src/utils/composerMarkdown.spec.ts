import { describe, expect, it } from 'vitest'
import { composerSegments } from './composerMarkdown'

function styled(draft: string, style: string): string[] {
  return composerSegments(draft)
    .filter((part) => part.style.split(' ').includes(style))
    .map((part) => part.text)
}

describe('composerSegments', () => {
  it('preserves every draft prefix, including whitespace, unfinished markup and Unicode', () => {
    const draft =
      '  # Café 👋🏽\r\n> **one** ~~two~~\n- \t`<b>&`\n1. __three__\n\n```ts\n* literal\n```\n  '
    for (let i = 0; i <= draft.length; i++) {
      const prefix = draft.slice(0, i)
      expect(
        composerSegments(prefix)
          .map((part) => part.text)
          .join('')
      ).toBe(prefix)
    }
  })

  it('styles the contents and dims paired markers', () => {
    const draft = '**one** __two__ ~~three~~'
    expect(styled(draft, 'heavy')).toEqual(['one', 'two'])
    expect(styled(draft, 'strike')).toEqual(['three'])
    expect(styled(draft, 'mark')).toEqual(['**', '**', '__', '__', '~~', '~~'])
  })

  it('keeps bullets, ordered markers, headings and quoted text distinct', () => {
    expect(styled('- one\n+ two\n* three', 'bullet')).toEqual(['-', '+', '*'])
    expect(styled('1. one\n2. two', 'mark')).toEqual(['1.', '2.'])
    expect(styled('## Heading', 'heavy')).toEqual([' Heading'])
    expect(styled('> ~~note~~', 'muted')).toEqual([' ', 'note'])
    expect(styled('> ~~note~~', 'strike')).toEqual(['note'])
  })

  it('treats code as opaque even inside bold', () => {
    const draft = '**before `~~literal~~` after**\n\n```md\n# **literal**\n- test\n```'
    expect(styled(draft, 'code')).toEqual(['~~literal~~', 'md\n# **literal**\n- test\n'])
    expect(styled(draft, 'heavy')).toEqual(['before ', ' after'])
    expect(styled(draft, 'bullet')).toEqual([])
    expect(styled(draft, 'strike')).toEqual([])
  })

  it.each([
    '*italic* _plain_',
    '**unfinished',
    '~~unfinished',
    '`unfinished',
    '```',
    '```ts\n**unfinished**',
    '@__file__ /__task__ @foo**bar**',
    'src/**tests**/a __init__.py C:\\src\\**glob**',
    'foo_bar a*b*c'
  ])('keeps %s plain', (draft) => {
    expect(composerSegments(draft)).toEqual([{ text: draft, style: '' }])
  })

  it('does not suppress the rest of a command or mention line', () => {
    expect(styled('/test @__file__ **details**', 'heavy')).toEqual(['details'])
  })
})
